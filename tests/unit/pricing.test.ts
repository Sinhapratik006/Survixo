import { describe, expect, it } from 'vitest';
import {
  CREDIT_BUY_PCT,
  CREDIT_PLATFORM_MARGIN_PCT,
  CREDIT_SELL_PCT,
  buyerPrice,
  creditValueFromBuyerPrice,
  platformMargin,
  sellerPayout,
  sellerPayoutFromBuyerPrice,
} from '../../lib/pricing';

describe('marketplace credit pricing (web)', () => {
  it('buys at 32% and sells at 45% of face value', () => {
    // $100 of credits → the seller receives $32, buyers pay $45, we keep $13.
    expect(CREDIT_BUY_PCT).toBe(32);
    expect(CREDIT_SELL_PCT).toBe(45);
    expect(CREDIT_PLATFORM_MARGIN_PCT).toBe(13);
    expect(sellerPayout(100)).toBeCloseTo(32, 10);
    expect(buyerPrice(100)).toBeCloseTo(45, 10);
    expect(platformMargin(100)).toBeCloseTo(13, 10);
    expect(sellerPayout(100) + platformMargin(100)).toBeCloseTo(buyerPrice(100), 10);
  });

  it('derives the seller payout from the buyer price the API reports', () => {
    expect(sellerPayoutFromBuyerPrice(45)).toBeCloseTo(32, 10);
    expect(creditValueFromBuyerPrice(45)).toBeCloseTo(100, 10);
    // The API returns prices as strings.
    expect(sellerPayoutFromBuyerPrice('45.00')).toBeCloseTo(32, 10);
    expect(creditValueFromBuyerPrice('45.00')).toBeCloseTo(100, 10);
  });

  it('handles fractional and empty input safely', () => {
    expect(sellerPayout(0.01)).toBeCloseTo(0.0032, 10);
    expect(sellerPayout('')).toBe(0);
    expect(buyerPrice(undefined)).toBe(0);
  });
});
