/**
 * USDC-on-Base checkout: an incoming transfer releases a paid API key, so the
 * log matcher is the gate between "someone sent something" and "this order
 * is paid". Pure helpers only — no RPC, no database.
 */
import { describe, expect, it } from 'vitest';

const { addressTopic, findPaymentLog, formatUnits, isTxHash, NETWORKS, taggedAmountUnits, TRANSFER_TOPIC } = await import(
  '../../src/services/cryptoPayments.js'
);

const usdc = NETWORKS.base.usdc;
const receiver = '0x1111111111111111111111111111111111111111';
const other = '0x2222222222222222222222222222222222222222';
const amount = 38_004_217n; // 38.004217 USDC

const word = (n: bigint) => `0x${n.toString(16).padStart(64, '0')}`;
const transfer = (over: Partial<{ address: string; to: string; value: bigint; topics: string[]; removed: boolean }> = {}) => ({
  address: over.address ?? usdc,
  topics: over.topics ?? [TRANSFER_TOPIC, addressTopic(other), addressTopic(over.to ?? receiver)],
  data: word(over.value ?? amount),
  blockNumber: '0x10',
  transactionHash: `0x${'ab'.repeat(32)}`,
  removed: over.removed,
});
const want = { token: usdc, to: receiver, amountUnits: amount };

describe('taggedAmountUnits / formatUnits', () => {
  it('adds a sub-cent tag to the listing price', () => {
    expect(taggedAmountUnits(3800, 4217)).toBe(38_004_217n);
    expect(formatUnits(taggedAmountUnits(3800, 4217))).toBe('38.004217');
    expect(formatUnits(taggedAmountUnits(1, 1))).toBe('0.010001');
  });

  it('keeps the tag below one cent so the buyer never pays an extra cent', () => {
    expect(() => taggedAmountUnits(3800, 0)).toThrow();
    expect(() => taggedAmountUnits(3800, 10_000)).toThrow();
    expect(() => taggedAmountUnits(0, 5)).toThrow();
  });
});

describe('findPaymentLog', () => {
  it('matches an exact USDC transfer to the receiver', () => {
    expect(findPaymentLog([transfer()], want)).not.toBeNull();
  });

  it('is case-insensitive on addresses', () => {
    expect(findPaymentLog([transfer({ address: usdc.toUpperCase().replace('0X', '0x') })], { ...want, to: receiver.toUpperCase().replace('0X', '0x') })).not.toBeNull();
  });

  it('rejects a different token contract (fake USDC)', () => {
    expect(findPaymentLog([transfer({ address: other })], want)).toBeNull();
  });

  it('rejects a transfer to someone else', () => {
    expect(findPaymentLog([transfer({ to: other })], want)).toBeNull();
  });

  it('rejects underpayment and overpayment (amount is the order tag)', () => {
    expect(findPaymentLog([transfer({ value: amount - 1n })], want)).toBeNull();
    expect(findPaymentLog([transfer({ value: amount + 1n })], want)).toBeNull();
  });

  it('rejects non-Transfer events and reorged (removed) logs', () => {
    expect(findPaymentLog([transfer({ topics: [`0x${'00'.repeat(32)}`, addressTopic(other), addressTopic(receiver)] })], want)).toBeNull();
    expect(findPaymentLog([transfer({ removed: true })], want)).toBeNull();
  });

  it('finds the matching log among unrelated ones', () => {
    const logs = [transfer({ to: other }), transfer({ value: 1n }), transfer()];
    expect(findPaymentLog(logs, want)).toBe(logs[2]);
  });
});

describe('isTxHash', () => {
  it('accepts 32-byte hex hashes only', () => {
    expect(isTxHash(`0x${'a'.repeat(64)}`)).toBe(true);
    expect(isTxHash(`0x${'a'.repeat(63)}`)).toBe(false);
    expect(isTxHash('a'.repeat(64))).toBe(false);
    expect(isTxHash(`0x${'g'.repeat(64)}`)).toBe(false);
  });
});
