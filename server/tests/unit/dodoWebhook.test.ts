/**
 * Dodo webhooks release paid API keys, so the signature check is the gate
 * between "anyone can POST" and "money moved". Standard Webhooks spec:
 * HMAC-SHA256 over "{id}.{timestamp}.{body}" with the base64 secret.
 */
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

const { verifyDodoSignature } = await import('../../src/services/dodoPayments.js');

const rawSecret = Buffer.alloc(24, 9);
const secret = `whsec_${rawSecret.toString('base64')}`;
const body = JSON.stringify({ type: 'payment.succeeded', data: { payment_id: 'pay_123' } });
const now = 1_800_000_000;

function sign(id: string, ts: number, payload: string, key = rawSecret) {
  return createHmac('sha256', key).update(`${id}.${ts}.${payload}`).digest('base64');
}

describe('verifyDodoSignature', () => {
  const id = 'msg_abc';
  const timestamp = String(now);

  it('accepts a valid v1 signature', () => {
    const signature = `v1,${sign(id, now, body)}`;
    expect(verifyDodoSignature(body, { id, timestamp, signature }, secret, now)).toBe(true);
  });

  it('accepts when any of several space-separated signatures matches', () => {
    const signature = `v1,${sign(id, now, body, Buffer.alloc(24, 1))} v1,${sign(id, now, body)}`;
    expect(verifyDodoSignature(body, { id, timestamp, signature }, secret, now)).toBe(true);
  });

  it('rejects a tampered body', () => {
    const signature = `v1,${sign(id, now, body)}`;
    const tampered = body.replace('pay_123', 'pay_999');
    expect(verifyDodoSignature(tampered, { id, timestamp, signature }, secret, now)).toBe(false);
  });

  it('rejects a signature made with a different secret', () => {
    const signature = `v1,${sign(id, now, body, Buffer.alloc(24, 1))}`;
    expect(verifyDodoSignature(body, { id, timestamp, signature }, secret, now)).toBe(false);
  });

  it('rejects stale or future timestamps (replay protection)', () => {
    const old = now - 301;
    const signature = `v1,${sign(id, old, body)}`;
    expect(verifyDodoSignature(body, { id, timestamp: String(old), signature }, secret, now)).toBe(false);
  });

  it('rejects missing headers and unknown versions', () => {
    const sig = sign(id, now, body);
    expect(verifyDodoSignature(body, { id, timestamp }, secret, now)).toBe(false);
    expect(verifyDodoSignature(body, { timestamp, signature: `v1,${sig}` }, secret, now)).toBe(false);
    expect(verifyDodoSignature(body, { id, timestamp, signature: `v2,${sig}` }, secret, now)).toBe(false);
  });
});
