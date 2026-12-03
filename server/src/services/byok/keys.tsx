import { store } from '../../lib/store.js';
import { decryptSecret, encryptSecret, secretHint, type EncryptedSecret } from '../../security/crypto.js';

/**
 * Playground provider keys, kept server-side only. Each key is envelope
 * encrypted (AES-256-GCM, see security/crypto) with the user and provider
 * bound as authenticated data, so a ciphertext cannot be replayed for another
 * user. Keys expire after a period of inactivity; every use extends them.
 */
const TTL_SECONDS = 24 * 60 * 60;

interface StoredKey {
  enc: EncryptedSecret;
  hint: string;
  connectedAt: string;
}

const storeKey = (userId: string, provider: string) => `byok:key:${userId}:${provider}`;
const aad = (userId: string, provider: string) => `byok-playground:${userId}:${provider}`;

export async function saveByokKey(userId: string, provider: string, apiKey: string) {
  const record: StoredKey = { enc: encryptSecret(apiKey, aad(userId, provider)), hint: secretHint(apiKey), connectedAt: new Date().toISOString() };
  await store.set(storeKey(userId, provider), JSON.stringify(record), TTL_SECONDS);
  return { hint: record.hint, connectedAt: record.connectedAt };
}

async function readRecord(userId: string, provider: string): Promise<StoredKey | null> {
  const raw = await store.get(storeKey(userId, provider));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredKey;
  } catch {
    return null;
  }
}

/** Public metadata only: never the key. */
export async function getByokKeyInfo(userId: string, provider: string) {
  const r = await readRecord(userId, provider);
  return r ? { hint: r.hint, connectedAt: r.connectedAt } : null;
}

/** Decrypt for an outbound provider call. Never log or return the result. */
export async function loadByokKey(userId: string, provider: string): Promise<string | null> {
  const raw = await store.get(storeKey(userId, provider));
  if (!raw) return null;
  try {
    const r = JSON.parse(raw) as StoredKey;
    const key = decryptSecret(r.enc, aad(userId, provider));
    await store.set(storeKey(userId, provider), raw, TTL_SECONDS); // sliding expiry
    return key;
  } catch {
    await store.del(storeKey(userId, provider));
    return null;
  }
}

export async function deleteByokKey(userId: string, provider: string) {
  await store.del(storeKey(userId, provider));
}
