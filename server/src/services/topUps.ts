/**
 * Top-ups: a buyer pays by card (Dodo) or in USDT on Solana, and the amount is
 * added to their API balance.
 *
 * Card:
 *  1. We create a PENDING top-up and a Dodo checkout for exactly that amount.
 *  2. The webhook, or the buyer returning, makes us re-fetch the payment from
 *     Dodo. Only a succeeded payment made on that checkout is credited, once.
 *  3. A full refund or a lost card dispute takes the amount back out, even if
 *     that leaves the balance negative (the buyer then can't send requests).
 *
 * USDT: each top-up asks for a slightly different amount ($25 -> 25.004217).
 * Transaction IDs are public, so the exact amount, plus a transfer made after
 * the top-up was opened, is what proves the transfer belongs to this buyer.
 */
import { randomInt } from 'node:crypto';
import type { TopUp } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { env } from '../config/env.js';
import { HttpError, badRequest } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { applyCredit } from '../billing/ledger.js';
import { audit } from './audit.js';
import { DodoError, dodoFetch, getDodoConfig, refundDodoPayment, type DodoPayment } from './dodoClient.js';
import { fetchSolanaTransaction, recentUsdtTransactions, SOLANA_TX_ID, usdtReceived } from './solanaUsdt.js';

export const TOP_UP_MIN_USD = 5;
export const TOP_UP_MAX_USD = 500;

const centsToMicros = (cents: number) => BigInt(cents) * 10_000n;

/** Fixed-price Dodo products for the amounts on the Add funds page (PRESETS in components/AddFunds.js), by cents. */
const TOP_UP_PRODUCTS: Record<number, string | undefined> = {
  1000: env.DODO_PAYMENTS_PRODUCT_ID_10,
  2500: env.DODO_PAYMENTS_PRODUCT_ID_25,
  5000: env.DODO_PAYMENTS_PRODUCT_ID_50,
  10000: env.DODO_PAYMENTS_PRODUCT_ID_100,
};

/** What to put in the Dodo cart for this amount, or null when no product covers it. */
function topUpCartItem(amountCents: number) {
  const fixed = TOP_UP_PRODUCTS[amountCents];
  if (fixed) return { product_id: fixed, quantity: 1 };
  // The "Pay What You Want" product of key checkout; the amount is fixed here, server-side.
  if (env.DODO_PAYMENTS_PRODUCT_ID) return { product_id: env.DODO_PAYMENTS_PRODUCT_ID, quantity: 1, amount: amountCents };
  return null;
}

/** Card payments are offered only when every amount on the page can be paid. */
function cardTopUpsConfigured(): boolean {
  return Boolean(env.DODO_PAYMENTS_API_KEY && env.DODO_PAYMENTS_WEBHOOK_KEY) && Object.keys(TOP_UP_PRODUCTS).every((cents) => topUpCartItem(Number(cents)));
}

export function topUpConfig() {
  return { card: cardTopUpsConfigured(), cardMode: getDodoConfig().mode, crypto: true, minUsd: TOP_UP_MIN_USD, maxUsd: TOP_UP_MAX_USD };
}

export function serializeTopUp(t: TopUp) {
  return { id: t.id, amountUsd: t.amountCents / 100, status: t.status, isTest: t.isTest, createdAt: t.createdAt, paidAt: t.paidAt };
}

export async function createTopUp(input: {
  orgId: string;
  amountCents: number;
  user: { id: string; email: string; name: string | null };
}): Promise<{ topUpId: string; checkoutUrl: string }> {
  const item = topUpCartItem(input.amountCents);
  if (!item) throw badRequest('This amount is not available by card. Choose one of the listed amounts.', undefined, 'amount_not_available');
  const topUp = await prisma.topUp.create({
    data: { orgId: input.orgId, userId: input.user.id, name: input.user.name, email: input.user.email, amountCents: input.amountCents, isTest: getDodoConfig().mode !== 'live' },
  });
  try {
    const session = await dodoFetch<{ session_id: string; checkout_url: string | null }>('/checkouts', {
      method: 'POST',
      body: {
        product_cart: [item],
        customer: { email: input.user.email, ...(input.user.name ? { name: input.user.name } : {}) },
        // A discount would credit more than was paid.
        feature_flags: { allow_discount_code: false },
        return_url: `${env.APP_URL}/app/billing?topup=${encodeURIComponent(topUp.id)}`,
        metadata: { topup_id: topUp.id, org_id: input.orgId },
      },
    });
    if (!session.session_id || !session.checkout_url) throw new DodoError('Dodo did not return a checkout URL');
    await prisma.topUp.update({ where: { id: topUp.id }, data: { dodoCheckoutId: session.session_id } });
    return { topUpId: topUp.id, checkoutUrl: session.checkout_url };
  } catch (err) {
    // The buyer never received a checkout link, so nobody can have paid.
    await prisma.topUp.delete({ where: { id: topUp.id } }).catch(() => {});
    throw err;
  }
}

async function checkoutPaymentId(checkoutId: string): Promise<string | null> {
  const session = await dodoFetch<{ payment_id?: string | null }>(`/checkouts/${encodeURIComponent(checkoutId)}`);
  return session.payment_id ?? null;
}

/**
 * The top-up a payment belongs to. Anyone can set metadata through a payment
 * link, so on its own it is only a hint: the checkout we created must name
 * this payment.
 */
export async function findTopUpForPayment(payment: DodoPayment): Promise<TopUp | null> {
  if (payment.checkout_session_id) return prisma.topUp.findUnique({ where: { dodoCheckoutId: payment.checkout_session_id } });
  const id = payment.metadata?.topup_id;
  const topUp = typeof id === 'string' ? await prisma.topUp.findUnique({ where: { id } }) : null;
  if (!topUp?.dodoCheckoutId) return null;
  return (await checkoutPaymentId(topUp.dodoCheckoutId)) === payment.payment_id ? topUp : null;
}

/**
 * Mark a top-up paid and add it to the balance, in one transaction. Returns
 * false when it was already settled.
 */
async function settleTopUp(
  topUp: TopUp,
  payment: { data: Prisma.TopUpUpdateManyMutationInput; ref: string; description: string },
): Promise<boolean> {
  const credited = await prisma.$transaction(async (tx) => {
    const claimed = await tx.topUp.updateMany({
      where: { id: topUp.id, status: { notIn: ['PAID', 'REFUNDED'] } },
      data: { ...payment.data, status: 'PAID', paidAt: new Date() },
    });
    if (claimed.count === 0) return false;
    await applyCredit(tx, {
      orgId: topUp.orgId,
      amountMicros: centsToMicros(topUp.amountCents),
      // Test-mode payments are not money: they must never become seller earnings.
      type: topUp.isTest ? 'DEMO_CREDIT' : 'CREDIT_PURCHASE',
      paymentRef: payment.ref,
      description: payment.description,
    });
    return true;
  });
  if (credited)
    await audit({
      orgId: topUp.orgId,
      actorUserId: topUp.userId,
      action: 'billing.topup.paid',
      targetType: 'topup',
      targetId: topUp.id,
      ip: 'system',
      metadata: { method: topUp.method, amountCents: topUp.amountCents, ref: payment.ref, isTest: topUp.isTest },
    });
  return credited;
}

/** Credit a succeeded payment exactly once. Safe to call repeatedly and concurrently. */
export async function creditTopUpPayment(topUp: TopUp, payment: DodoPayment): Promise<'paid' | 'already_paid' | 'refunded'> {
  const paymentId = payment.payment_id;
  if (payment.currency?.toUpperCase() === 'USD' && payment.total_amount < topUp.amountCents) {
    logger.error({ paymentId, topUpId: topUp.id, paid: payment.total_amount, due: topUp.amountCents }, 'dodo top-up underpayment');
    await refundDodoPayment(paymentId, 'Amount paid does not match the top-up');
    return 'refunded';
  }

  const credited = await settleTopUp(topUp, {
    data: { dodoPaymentId: paymentId },
    ref: `dodo:${paymentId}`,
    description: topUp.isTest ? 'Test card top-up (not real money)' : 'Card top-up',
  });

  if (!credited) {
    const current = await prisma.topUp.findUnique({ where: { id: topUp.id }, select: { dodoPaymentId: true } });
    if (current?.dodoPaymentId === paymentId) return 'already_paid';
    await refundDodoPayment(paymentId, 'Duplicate payment for a top-up that was already settled');
    return 'refunded';
  }
  return 'paid';
}

/** The payment attempt failed. A later successful attempt on the same checkout is still credited. */
export async function markTopUpUnpaid(id: string, status: 'FAILED' | 'CANCELLED'): Promise<void> {
  await prisma.topUp.updateMany({ where: { id, status: 'PENDING' }, data: { status } });
}

/** Take a refunded or disputed top-up back out of the balance, once. Returns false when the payment isn't a top-up. */
export async function reverseTopUp(paymentId: string, reason: string, partial = false): Promise<boolean> {
  const topUp = await prisma.topUp.findUnique({ where: { dodoPaymentId: paymentId } });
  if (!topUp) return false;
  if (partial) {
    logger.error({ paymentId, topUpId: topUp.id }, 'PARTIAL TOP-UP REFUND - the buyer balance was not changed; adjust it by hand');
    return true;
  }
  const reversed = await prisma.$transaction(async (tx) => {
    const claimed = await tx.topUp.updateMany({ where: { id: topUp.id, status: 'PAID' }, data: { status: 'REFUNDED' } });
    if (claimed.count === 0) return false;
    await applyCredit(
      tx,
      {
        orgId: topUp.orgId,
        amountMicros: -centsToMicros(topUp.amountCents),
        type: 'REFUND',
        paymentRef: `dodo-refund:${paymentId}`,
        description: `${reason}: card top-up`,
      },
      topUp.isTest,
    );
    return true;
  });
  if (reversed)
    await audit({ orgId: topUp.orgId, action: 'billing.topup.reversed', targetType: 'topup', targetId: topUp.id, ip: 'system', metadata: { reason, paymentId } });
  return true;
}

/** Buyer returned from checkout: ask Dodo which payment, if any, the checkout has. */
export async function topUpPaymentId(topUp: TopUp): Promise<string | null> {
  if (!topUp.dodoCheckoutId || topUp.status === 'PAID' || topUp.status === 'REFUNDED') return null;
  return checkoutPaymentId(topUp.dodoCheckoutId);
}

// ───────────── USDT on Solana ─────────────

const METHOD_USDT = 'usdt_solana';
/** USDT base units (6 decimals) in one cent: the range of the identifying digits. */
const UNITS_PER_CENT = 10_000;
/** Allowance for our clock running ahead of the blockchain's. */
const CLOCK_SKEW_MS = 2 * 60_000;
const CRYPTO_OPEN_DAYS = 7;
const DEFAULT_RECEIVER = '5KTG3LaK18hv9u1qgvchhidnbtaHhBDGopyA6oDW4Sme';

const formatUsdt = (units: bigint) => `${units / 1_000_000n}.${String(units % 1_000_000n).padStart(6, '0')}`;

function paymentInstructions(t: TopUp) {
  return {
    asset: 'USDT',
    network: 'Solana',
    address: env.SOLANA_USDT_RECEIVER,
    // The picture only encodes the default wallet.
    qr: env.SOLANA_USDT_RECEIVER === DEFAULT_RECEIVER ? '/apitradex_qr.png' : null,
    amount: formatUsdt(t.cryptoAmountUnits!),
    creditUsd: t.amountCents / 100,
  };
}

export async function createCryptoTopUp(input: { orgId: string; user: { id: string; email: string; name: string | null }; amountCents: number }) {
  // Another open top-up may hold the same amount: pick different last digits.
  for (let attempt = 0; attempt < 10; attempt++) {
    const units = BigInt(input.amountCents) * BigInt(UNITS_PER_CENT) + BigInt(randomInt(1, UNITS_PER_CENT));
    if (await prisma.topUp.findFirst({ where: { cryptoAmountUnits: units, status: 'PENDING' }, select: { id: true } })) continue;
    const topUp = await prisma.topUp.create({
      data: { orgId: input.orgId, userId: input.user.id, name: input.user.name, email: input.user.email, amountCents: input.amountCents, isTest: false, method: METHOD_USDT, cryptoAmountUnits: units },
    });
    return { topUpId: topUp.id, payment: paymentInstructions(topUp) };
  }
  throw new HttpError(503, 'try_again', 'Please choose a slightly different amount.');
}

/** The newest unpaid crypto top-up, so a buyer who leaves the page still finds the exact amount. */
export async function openCryptoTopUp(orgId: string) {
  const topUp = await prisma.topUp.findFirst({
    where: { orgId, method: METHOD_USDT, createdAt: { gte: new Date(Date.now() - CRYPTO_OPEN_DAYS * 86_400_000) } },
    orderBy: { createdAt: 'desc' },
  });
  return topUp?.status === 'PENDING' ? paymentInstructions(topUp) : null;
}

/** Most recent transfers checked when the buyer gives an exchange order ID instead of a transaction ID. */
const SEARCH_MAX_TRANSACTIONS = 25;

const blockchainDown = () =>
  new HttpError(503, 'blockchain_unavailable', 'We could not reach the Solana network. Your transfer is safe; please try again in a minute.');

/**
 * Credit a crypto top-up. `reference` is what the buyer pasted: a Solana
 * transaction ID is checked directly; anything else (an exchange's order or
 * withdrawal ID, which only the exchange knows) is kept for support, and the
 * wallet's recent transfers are searched for the buyer's exact amount instead.
 */
export async function confirmCryptoTopUp(orgId: string, reference: string, userId?: string | null): Promise<TopUp> {
  if (SOLANA_TX_ID.test(reference)) return confirmByTransaction(orgId, reference);
  const topUp = await findTransferForOpenTopUp(orgId);
  await audit({ orgId, actorUserId: userId ?? null, action: 'billing.topup.reference', targetType: 'topup', targetId: topUp.id, ip: 'user', metadata: { reference } });
  return topUp;
}

/** Search the wallet's recent USDT transfers for the exact amount of one of this buyer's open top-ups. */
async function findTransferForOpenTopUp(orgId: string): Promise<TopUp> {
  const open = await prisma.topUp.findMany({
    where: { orgId, method: METHOD_USDT, status: 'PENDING', createdAt: { gte: new Date(Date.now() - CRYPTO_OPEN_DAYS * 86_400_000) } },
    orderBy: { createdAt: 'desc' },
  });
  if (!open.length) throw badRequest('You have no crypto top-up waiting. Choose an amount and press Pay with crypto first.', undefined, 'no_open_topup');
  const since = Math.min(...open.map((t) => t.createdAt.getTime())) - CLOCK_SKEW_MS;

  try {
    const recent = (await recentUsdtTransactions(env.SOLANA_USDT_RECEIVER))
      .filter((s) => !s.err && s.blockTime && s.blockTime * 1000 >= since)
      .slice(0, SEARCH_MAX_TRANSACTIONS);
    const used = new Set(
      (await prisma.topUp.findMany({ where: { cryptoTxId: { in: recent.map((s) => s.signature) } }, select: { cryptoTxId: true } })).map((t) => t.cryptoTxId),
    );
    for (const s of recent) {
      if (used.has(s.signature)) continue;
      const tx = await fetchSolanaTransaction(s.signature);
      if (!tx?.blockTime) continue;
      const units = usdtReceived(tx, env.SOLANA_USDT_RECEIVER);
      const match = open.find((t) => t.cryptoAmountUnits === units && t.createdAt.getTime() <= tx.blockTime! * 1000 + CLOCK_SKEW_MS);
      if (match) return confirmByTransaction(orgId, s.signature);
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    logger.warn({ err }, 'solana search failed');
    throw blockchainDown();
  }
  throw badRequest(
    `We can’t see a payment of exactly ${formatUsdt(open[0]!.cryptoAmountUnits!)} USDT to our wallet yet. Exchanges can take a few minutes to send it, so please try again shortly. If it still doesn’t show, email binaryfounders@gmail.com with your order ID.`,
    undefined,
    'payment_not_found',
  );
}

/** Check a transfer on the blockchain and credit the top-up it pays. */
async function confirmByTransaction(orgId: string, txId: string): Promise<TopUp> {
  const used = await prisma.topUp.findUnique({ where: { cryptoTxId: txId } });
  if (used?.orgId === orgId) return used; // Double click: already credited.
  if (used) throw badRequest('This transaction has already been used.', undefined, 'transaction_used');

  let tx;
  try {
    tx = await fetchSolanaTransaction(txId);
  } catch (err) {
    logger.warn({ err }, 'solana lookup failed');
    throw blockchainDown();
  }
  if (!tx) throw badRequest('We can’t find this transaction yet. Transfers take about a minute to become final; check the ID and try again.', undefined, 'transaction_not_found');

  const units = usdtReceived(tx, env.SOLANA_USDT_RECEIVER);
  if (units === 0n || !tx.blockTime) throw badRequest('This transaction did not send USDT to our wallet.', undefined, 'wrong_transfer');

  const topUp = await prisma.topUp.findFirst({
    where: {
      orgId,
      method: METHOD_USDT,
      status: 'PENDING',
      cryptoAmountUnits: units,
      createdAt: { lte: new Date(tx.blockTime * 1000 + CLOCK_SKEW_MS) },
    },
    orderBy: { createdAt: 'desc' },
  });
  if (!topUp) {
    logger.warn({ orgId, txId, units: units.toString() }, 'usdt transfer does not match an open top-up');
    throw badRequest(
      `This transfer of ${formatUsdt(units)} USDT doesn’t match the exact amount of your top-up. Email binaryfounders@gmail.com with the transaction ID and we will sort it out.`,
      undefined,
      'amount_mismatch',
    );
  }
  try {
    await settleTopUp(topUp, { data: { cryptoTxId: txId }, ref: `solana:${txId}`, description: 'USDT top-up' });
  } catch (err) {
    // The same transaction was confirmed at the same moment.
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
    throw badRequest('This transaction has already been used.', undefined, 'transaction_used');
  }
  return prisma.topUp.findUniqueOrThrow({ where: { id: topUp.id } });
}
