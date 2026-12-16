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

/** Looks up a finalized transaction. Null when the network doesn't know it (yet). */
export async function fetchSolanaTransaction(txId: string): Promise<SolanaTransaction | null> {
  const res = await fetch(env.SOLANA_RPC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'getTransaction',
      params: [txId, { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 0 }],
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Solana RPC answered HTTP ${res.status}`);
  const body = (await res.json()) as { result?: SolanaTransaction | null; error?: { code: number; message: string } };
  // -32602: the ID has the right characters but isn't a valid signature.
  if (body.error?.code === -32602) return null;
  if (body.error) throw new Error(`Solana RPC error ${body.error.code}: ${body.error.message}`);
  return body.result ?? null;
}
