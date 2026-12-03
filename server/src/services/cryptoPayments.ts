/**
 * On-chain USDC checkout on Base — marketplace payments without a card processor.
 *
 * Flow:
 *  1. Buyer picks "Pay with USDC" → we create a PENDING order whose amount is
 *     the listing price plus a random sub-cent tag (e.g. $38.00 → 38.004217
 *     USDC). The tag makes the amount unique among open orders, so a transfer
 *     of exactly that amount to our wallet can only belong to this order.
 *  2. Buyer pays from any wallet or exchange (or one click with a browser
 *     wallet). Nothing about the payer is trusted.
 *  3. We find the transfer ourselves over JSON-RPC — either by scanning USDC
 *     Transfer logs into our wallet (background worker + buyer "check" button)
 *     or from a tx hash the buyer pastes. Either way the receipt must show a
 *     successful USDC Transfer of the exact amount to our wallet, inside this
 *     order's block window, with enough confirmations.
 *  4. The order is settled once via `deliverOrder`; a tx hash can pay at most
 *     one order (unique column).
 *
 * We hold no private keys: refunds for a paid-but-undeliverable order are
 * flagged for an operator (order → FAILED with the tx recorded).
 *
 * Env: CRYPTO_PAYMENTS_RECEIVER, CRYPTO_PAYMENTS_NETWORK, CRYPTO_PAYMENTS_RPC_URL,
 *      CRYPTO_PAYMENTS_CONFIRMATIONS, CRYPTO_PAYMENTS_QUOTE_MINUTES
 */

import { randomInt } from 'node:crypto';
import type { Order } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { platformFeeCentsFromPrice, sellerEarningCentsFromPrice } from '../lib/pricing.js';
import { audit } from './audit.js';
import { deliverOrder, loadPurchasableListing } from './orderFulfilment.js';

export const PAYMENT_METHOD_USDC = 'usdc_base';

export const NETWORKS = {
  base: {
    key: 'base',
    name: 'Base',
    chainId: 8453,
    usdc: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
    publicRpc: 'https://mainnet.base.org',
    explorer: 'https://basescan.org',
  },
  'base-sepolia': {
    key: 'base-sepolia',
    name: 'Base Sepolia (testnet)',
    chainId: 84532,
    usdc: '0x036cbd53842c5426634e7929541ec2318f3dcf7e',
    publicRpc: 'https://sepolia.base.org',
    explorer: 'https://sepolia.basescan.org',
  },
} as const;
export type NetworkKey = keyof typeof NETWORKS;

const USDC_DECIMALS = 6;
/** USDC base units per US cent (10^6 / 100). */
const UNITS_PER_CENT = 10_000n;
/** keccak256("Transfer(address,address,uint256)") */
export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
/** Base produces a block every ~2s. */
const BLOCK_TIME_SECONDS = 2;
/** A transfer this long after order creation is still accepted (late payers paste a tx hash). */
const LATE_PAYMENT_WINDOW_SECONDS = 7 * 86_400;
const LATE_PAYMENT_WINDOW_BLOCKS = Math.ceil(LATE_PAYMENT_WINDOW_SECONDS / BLOCK_TIME_SECONDS);
/** Background scanning continues this long past the quote expiry before the order is cancelled. */
const SCAN_GRACE_MS = 30 * 60_000;
/** Max blocks per eth_getLogs call; public RPCs cap the range. */
const MAX_LOG_RANGE = 1000;
/** Start scanning a few blocks before "now" to absorb RPC node lag. */
const START_BLOCK_SLACK = 5;

// ───────────── Config ─────────────

export function cryptoConfigured(): boolean {
  return Boolean(env.CRYPTO_PAYMENTS_RECEIVER);
}

function network() {
  return NETWORKS[env.CRYPTO_PAYMENTS_NETWORK];
}

function receiver(): string {
  if (!env.CRYPTO_PAYMENTS_RECEIVER) throw new Error('USDC payments are not configured');
  return env.CRYPTO_PAYMENTS_RECEIVER.toLowerCase();
}

/** Public, safe to expose: never includes the (possibly keyed) RPC URL. */
export function getCryptoConfig() {
  const net = network();
  return {
    configured: cryptoConfigured(),
    token: 'USDC',
    network: net.key,
    networkName: net.name,
    chainId: net.chainId,
    confirmations: env.CRYPTO_PAYMENTS_CONFIRMATIONS,
    mode: net.key === 'base' ? 'live' : 'test',
  };
}

// ───────────── Pure helpers (unit-tested) ─────────────

export function formatUnits(units: bigint, decimals = USDC_DECIMALS): string {
  const base = 10n ** BigInt(decimals);
  const whole = units / base;
  const frac = (units % base).toString().padStart(decimals, '0');
  return `${whole}.${frac}`;
}

/** Listing price in cents + sub-cent tag (1…9999 base units) → exact USDC amount due. */
export function taggedAmountUnits(priceCents: number, tag: number): bigint {
  if (!Number.isInteger(priceCents) || priceCents <= 0) throw new Error('Invalid price');
  if (!Number.isInteger(tag) || tag < 1 || tag >= Number(UNITS_PER_CENT)) throw new Error('Invalid tag');
  return BigInt(priceCents) * UNITS_PER_CENT + BigInt(tag);
}

export function addressTopic(address: string): string {
  return `0x${address.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
}

export function isTxHash(value: string): boolean {
  return /^0x[0-9a-fA-F]{64}$/.test(value);
}

export interface RpcLog {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  transactionHash: string;
  removed?: boolean;
}

/** The USDC Transfer log paying exactly `amountUnits` to `to`, if any. */
export function findPaymentLog(logs: RpcLog[], want: { token: string; to: string; amountUnits: bigint }): RpcLog | null {
  const toTopic = addressTopic(want.to);
  for (const log of logs) {
    if (log.removed) continue;
    if (log.address?.toLowerCase() !== want.token.toLowerCase()) continue;
    if (log.topics?.length !== 3 || log.topics[0]?.toLowerCase() !== TRANSFER_TOPIC) continue;
    if (log.topics[2]?.toLowerCase() !== toTopic) continue;
    let value: bigint;
    try {
      value = BigInt(log.data);
    } catch {
      continue;
    }
    if (value === want.amountUnits) return log;
  }
  return null;
}

// ───────────── JSON-RPC ─────────────

class RpcError extends Error {}

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const url = env.CRYPTO_PAYMENTS_RPC_URL ?? network().publicRpc;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new RpcError(`RPC ${method} failed with HTTP ${res.status}`);
  const body = (await res.json()) as { result?: T; error?: { message?: string } };
  if (body.error) throw new RpcError(`RPC ${method}: ${body.error.message ?? 'error'}`);
  return body.result as T;
}

async function latestBlock(): Promise<number> {
  return Number(BigInt(await rpc<string>('eth_blockNumber', [])));
}

const hex = (n: number) => `0x${n.toString(16)}`;

// ───────────── Checkout ─────────────

export interface CryptoPaymentInstructions {
  orderId: string;
  status: Order['status'];
  token: 'USDC';
  tokenAddress: string;
  tokenDecimals: number;
  network: string;
  networkName: string;
  chainId: number;
  /** Public RPC (for a wallet's "add network" prompt) — never the server's keyed RPC. */
  publicRpcUrl: string;
  explorerUrl: string;
  receiver: string;
  amount: string;
  amountUnits: string;
  expiresAt: string | null;
  txHash: string | null;
  txUrl: string | null;
  confirmations: number;
}

export function cryptoPaymentInstructions(order: Order): CryptoPaymentInstructions | null {
  if (order.paymentMethod !== PAYMENT_METHOD_USDC || !order.cryptoAmountUnits || !order.cryptoReceiver) return null;
  const net = Object.values(NETWORKS).find((n) => n.chainId === order.cryptoChainId) ?? network();
  return {
    orderId: order.id,
    status: order.status,
    token: 'USDC',
    tokenAddress: net.usdc,
    tokenDecimals: USDC_DECIMALS,
    network: net.key,
    networkName: net.name,
    chainId: net.chainId,
    publicRpcUrl: net.publicRpc,
    explorerUrl: net.explorer,
    receiver: order.cryptoReceiver,
    amount: formatUnits(BigInt(order.cryptoAmountUnits)),
    amountUnits: order.cryptoAmountUnits,
    expiresAt: order.cryptoExpiresAt?.toISOString() ?? null,
    txHash: order.onchainTxHash,
    txUrl: order.onchainTxHash ? `${net.explorer}/tx/${order.onchainTxHash}` : null,
    confirmations: env.CRYPTO_PAYMENTS_CONFIRMATIONS,
  };
}

/**
 * Pick an amount no other open USDC order (including recently cancelled ones a
 * late payer could still settle) is waiting for.
 */
async function pickUniqueAmount(priceCents: number): Promise<bigint> {
  const since = new Date(Date.now() - LATE_PAYMENT_WINDOW_SECONDS * 1000);
  for (let attempt = 0; attempt < 25; attempt++) {
    const amount = taggedAmountUnits(priceCents, randomInt(1, Number(UNITS_PER_CENT)));
    const clash = await prisma.order.findFirst({
      where: {
        paymentMethod: PAYMENT_METHOD_USDC,
        cryptoAmountUnits: amount.toString(),
        status: { in: ['PENDING', 'CANCELLED', 'FAILED'] },
        createdAt: { gte: since },
      },
      select: { id: true },
    });
    if (!clash) return amount;
  }
  throw new Error('Could not allocate a unique USDC amount');
}

export async function createCryptoCheckout({
  listingId,
  buyerOrgId,
}: {
  listingId: string;
  buyerOrgId: string;
}): Promise<CryptoPaymentInstructions> {
  const to = receiver();
  const net = network();
  const listing = await loadPurchasableListing(listingId, buyerOrgId);

  const head = await latestBlock();
  const amountUnits = await pickUniqueAmount(listing.priceCents);
  const startBlock = Math.max(0, head - START_BLOCK_SLACK);

  const order = await prisma.order.create({
    data: {
      buyerOrgId,
      listingId,
      amountCents: listing.priceCents,
      currency: 'usd',
      platformFeeCents: platformFeeCentsFromPrice(listing.priceCents),
      sellerEarningCents: sellerEarningCentsFromPrice(listing.priceCents),
      status: 'PENDING',
      paymentMethod: PAYMENT_METHOD_USDC,
      cryptoAmountUnits: amountUnits.toString(),
      cryptoReceiver: to,
      cryptoChainId: net.chainId,
      cryptoStartBlock: startBlock,
      cryptoScannedTo: startBlock - 1,
      cryptoExpiresAt: new Date(Date.now() + env.CRYPTO_PAYMENTS_QUOTE_MINUTES * 60_000),
      paymentNetwork: net.key,
      paymentToken: 'USDC',
    },
  });

  await audit({
    orgId: buyerOrgId,
    action: 'marketplace.checkout.created',
    targetType: 'order',
    targetId: order.id,
    ip: 'system',
    metadata: { listingId, amountCents: listing.priceCents, method: PAYMENT_METHOD_USDC, amountUnits: amountUnits.toString() },
  });

  return cryptoPaymentInstructions(order)!;
}

// ───────────── Verification + settlement ─────────────

export interface CryptoSyncResult {
  /** Shown to the buyer when a pasted tx hash can't (yet) settle the order. */
  message?: string;
}

const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

async function settle(order: Order, txHash: string): Promise<CryptoSyncResult> {
  const hash = txHash.toLowerCase();
  const fields = {
    onchainTxHash: hash,
    paymentTxHash: hash,
    paymentConfirmed: true,
    paymentConfirmedAt: new Date(),
  };
  let result;
  try {
    result = await deliverOrder(order, { ref: `usdc-base:${hash}`, fields });
  } catch (err) {
    if (isUniqueViolation(err)) return { message: 'This transaction has already been used to pay another order.' };
    throw err;
  }
  if (result === 'paid' || result === 'already_paid') return {};

  // Money arrived, nothing to deliver. We hold no keys, so an operator refunds.
  await prisma.order
    .updateMany({ where: { id: order.id, status: { not: 'PAID' } }, data: { ...fields, status: 'FAILED' } })
    .catch((err) => logger.error({ err, orderId: order.id }, 'could not record undeliverable USDC payment'));
  logger.error(
    { orderId: order.id, txHash: hash, amountUnits: order.cryptoAmountUnits, reason: result },
    'USDC PAYMENT RECEIVED BUT ORDER UNDELIVERABLE — refund the buyer manually',
  );
  await audit({
    orgId: order.buyerOrgId,
    action: 'marketplace.order.refund_required',
    targetType: 'order',
    targetId: order.id,
    ip: 'system',
    metadata: { txHash: hash, reason: result },
  });
  return { message: 'Your payment arrived, but this listing can no longer be delivered. Our team will refund you in USDC.' };
}

/** Verify a buyer-supplied tx hash against an order and settle it. */
async function verifyTxForOrder(order: Order, txHash: string): Promise<CryptoSyncResult> {
  if (!isTxHash(txHash)) return { message: 'That is not a valid transaction hash (0x followed by 64 hex characters).' };
  const hash = txHash.toLowerCase();

  const usedBy = await prisma.order.findFirst({ where: { onchainTxHash: hash, NOT: { id: order.id } }, select: { id: true } });
  if (usedBy) return { message: 'This transaction has already been used to pay another order.' };

  const receipt = await rpc<{ status: string; blockNumber: string; logs: RpcLog[] } | null>('eth_getTransactionReceipt', [hash]);
  if (!receipt) return { message: 'Transaction not found yet. If you just sent it, wait a minute and try again.' };
  if (receipt.status !== '0x1') return { message: 'This transaction failed on-chain, so no USDC was transferred.' };

  const net = Object.values(NETWORKS).find((n) => n.chainId === order.cryptoChainId) ?? network();
  const amountUnits = BigInt(order.cryptoAmountUnits!);
  const log = findPaymentLog(receipt.logs, { token: net.usdc, to: order.cryptoReceiver!, amountUnits });
  if (!log) {
    return { message: `This transaction does not send exactly ${formatUnits(amountUnits)} USDC on ${net.name} to the payment address.` };
  }

  const block = Number(BigInt(receipt.blockNumber));
  const start = order.cryptoStartBlock ?? 0;
  if (block < start) return { message: 'This transfer was made before the order was created.' };
  if (block > start + LATE_PAYMENT_WINDOW_BLOCKS) return { message: 'This transfer is too long after the order was created. Contact support.' };

  const confirmations = (await latestBlock()) - block + 1;
  if (confirmations < env.CRYPTO_PAYMENTS_CONFIRMATIONS) {
    return { message: `Payment found. Waiting for confirmations (${Math.max(confirmations, 0)}/${env.CRYPTO_PAYMENTS_CONFIRMATIONS})…` };
  }
  return settle(order, hash);
}

/**
 * Scan the next chunk of confirmed blocks for this order's payment.
 * Cancels the order once its quote (plus grace) has lapsed and the scan has
 * caught up; a late payer can still settle it by pasting the tx hash.
 */
async function scanOrder(order: Order, head: number): Promise<void> {
  const net = Object.values(NETWORKS).find((n) => n.chainId === order.cryptoChainId) ?? network();
  const start = order.cryptoStartBlock ?? 0;
  const confirmedHead = head - env.CRYPTO_PAYMENTS_CONFIRMATIONS + 1;
  const from = Math.max(start, (order.cryptoScannedTo ?? start - 1) + 1);
  const lapsed = order.cryptoExpiresAt !== null && Date.now() > order.cryptoExpiresAt.getTime() + SCAN_GRACE_MS;

  if (from <= confirmedHead) {
    const to = Math.min(confirmedHead, from + MAX_LOG_RANGE - 1);
    const logs = await rpc<RpcLog[]>('eth_getLogs', [
      {
        fromBlock: hex(from),
        toBlock: hex(to),
        address: net.usdc,
        topics: [TRANSFER_TOPIC, null, addressTopic(order.cryptoReceiver!)],
      },
    ]);
    const match = findPaymentLog(logs, { token: net.usdc, to: order.cryptoReceiver!, amountUnits: BigInt(order.cryptoAmountUnits!) });
    if (match) {
      const usedBy = await prisma.order.findFirst({ where: { onchainTxHash: match.transactionHash.toLowerCase() }, select: { id: true } });
      if (!usedBy) {
        await settle(order, match.transactionHash);
        return;
      }
    }
    await prisma.order.updateMany({ where: { id: order.id, status: 'PENDING' }, data: { cryptoScannedTo: to } });
    if (to < confirmedHead) return; // more to scan next round
  }

  if (lapsed) {
    await prisma.order.updateMany({ where: { id: order.id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
  }
}

/**
 * Buyer-triggered check: with a tx hash, verify that transaction; without one,
 * scan for the payment. Safe to call repeatedly.
 */
export async function syncCryptoOrder(orderId: string, txHash?: string): Promise<CryptoSyncResult> {
  if (!cryptoConfigured()) return {};
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order || order.paymentMethod !== PAYMENT_METHOD_USDC) return {};
  if (order.status === 'PAID' || order.status === 'REFUNDED') return {};
  if (txHash) return verifyTxForOrder(order, txHash.trim());
  if (order.status === 'PENDING') await scanOrder(order, await latestBlock());
  return {};
}

/** Background worker: look for payments on every open USDC order. */
export async function scanPendingCryptoOrders(): Promise<number> {
  if (!cryptoConfigured()) return 0;
  const orders = await prisma.order.findMany({
    where: { paymentMethod: PAYMENT_METHOD_USDC, status: 'PENDING' },
    orderBy: { createdAt: 'asc' },
    take: 50,
  });
  if (!orders.length) return 0;
  const head = await latestBlock();
  for (const order of orders) {
    await scanOrder(order, head).catch((err) => logger.warn({ err, orderId: order.id }, 'usdc payment scan failed'));
  }
  return orders.length;
}
