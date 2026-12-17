/**
 * Reads USDT transfers to the platform wallet from the Solana blockchain.
 * Read-only: the server never holds a private key.
 */
import { env } from '../config/env.js';

/** Official USDT token on Solana. Any other token, whatever its name, is ignored. */
export const USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
/** A transaction ID: a 64-byte signature in base58. */
export const SOLANA_TX_ID = /^[1-9A-HJ-NP-Za-km-z]{80,90}$/;

interface TokenBalance {
  mint: string;
  owner?: string;
  uiTokenAmount: { amount: string };
}
export interface SolanaTransaction {
  blockTime: number | null;
  meta: { err: unknown; preTokenBalances?: TokenBalance[] | null; postTokenBalances?: TokenBalance[] | null } | null;
}

/** USDT (6-decimal base units) the wallet gained in a transaction; 0 if it failed or paid something else. */
export function usdtReceived(tx: SolanaTransaction, wallet: string): bigint {
  if (!tx.meta || tx.meta.err) return 0n;
  const total = (rows: TokenBalance[] | null | undefined) =>
    (rows ?? []).filter((b) => b.mint === USDT_MINT && b.owner === wallet).reduce((sum, b) => sum + BigInt(b.uiTokenAmount.amount), 0n);
  const gained = total(tx.meta.postTokenBalances) - total(tx.meta.preTokenBalances);
  return gained > 0n ? gained : 0n;
}

class RpcError extends Error {
  constructor(public code: number, message: string) {
    super(`Solana RPC error ${code}: ${message}`);
  }
}

async function rpc<T>(method: string, params: unknown[]): Promise<T | null> {
  const res = await fetch(env.SOLANA_RPC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Solana RPC answered HTTP ${res.status}`);
  const body = (await res.json()) as { result?: T | null; error?: { code: number; message: string } };
  if (body.error) throw new RpcError(body.error.code, body.error.message);
  return body.result ?? null;
}

/** Looks up a finalized transaction. Null when the network doesn't know it (yet). */
export async function fetchSolanaTransaction(txId: string): Promise<SolanaTransaction | null> {
  try {
    return await rpc<SolanaTransaction>('getTransaction', [txId, { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 0 }]);
  } catch (err) {
    // -32602: the ID has the right characters but isn't a valid signature.
    if (err instanceof RpcError && err.code === -32602) return null;
    throw err;
  }
}

export interface SignatureInfo {
  signature: string;
  blockTime: number | null;
  err: unknown;
}

/**
 * Recent finalized transactions that moved USDT in or out of the wallet, newest
 * first. USDT sits in separate token accounts owned by the wallet, so those are
 * what is searched.
 */
export async function recentUsdtTransactions(wallet: string, limit = 100): Promise<SignatureInfo[]> {
  const accounts = await rpc<{ value: Array<{ pubkey: string }> }>('getTokenAccountsByOwner', [
    wallet,
    { mint: USDT_MINT },
    { encoding: 'jsonParsed', commitment: 'finalized' },
  ]);
  const all: SignatureInfo[] = [];
  for (const { pubkey } of accounts?.value ?? []) {
    all.push(...((await rpc<SignatureInfo[]>('getSignaturesForAddress', [pubkey, { limit, commitment: 'finalized' }])) ?? []));
  }
  return all.sort((a, b) => (b.blockTime ?? 0) - (a.blockTime ?? 0));
}
