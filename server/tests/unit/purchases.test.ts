/**
 * Manual payment verification: a purchase unlocks only when the order number the
 * buyer typed matches the one the team entered in the database.
 */
import { describe, expect, it } from 'vitest';

const { purchaseStatus, normalizeOrderNo } = await import('../../src/routes/purchases.js');

const row = (orderNoUser: string | null, orderNoAdmin: string | null, paymentVerified = false) => ({
  orderNoUser,
  orderNoAdmin,
  paymentVerified,
});

describe('purchaseStatus', () => {
  it('waits for the buyer to enter an order number', () => {
    expect(purchaseStatus(row(null, null))).toBe('awaiting_order_no');
    expect(purchaseStatus(row(null, 'ORD-1'))).toBe('awaiting_order_no');
  });

  it('is verifying until the team fills order_no_admin', () => {
    expect(purchaseStatus(row('ORD-1', null))).toBe('verifying');
    expect(purchaseStatus(row('ORD-1', '   '))).toBe('verifying');
  });

  it('verifies on a match, ignoring case and surrounding spaces', () => {
    expect(purchaseStatus(row('ORD-1', 'ORD-1'))).toBe('verified');
    expect(purchaseStatus(row('ord-1', ' ORD-1 '))).toBe('verified');
  });

  it('reports a mismatch without unlocking', () => {
    expect(purchaseStatus(row('ORD-1', 'ORD-2'))).toBe('mismatch');
  });

  it('honours payment_verified set by hand', () => {
    expect(purchaseStatus(row(null, null, true))).toBe('verified');
  });
});

describe('normalizeOrderNo', () => {
  it('trims and upper-cases', () => {
    expect(normalizeOrderNo('  abc-123 ')).toBe('ABC-123');
  });
});
