import { describe, expect, it } from 'vitest';
import { estimateCostMicros, modelPrice } from '../../src/lib/modelPrices.js';

describe('playground model prices', () => {
  it('matches dated and vendor-prefixed ids to the longest known prefix', () => {
    expect(modelPrice('gpt-4o-2024-08-06')).toEqual({ inputPerM: 2.5, outputPerM: 10 });
    expect(modelPrice('gpt-4o-mini-2024-07-18')).toEqual({ inputPerM: 0.15, outputPerM: 0.6 });
    expect(modelPrice('gpt-4.1-mini')).toEqual({ inputPerM: 0.4, outputPerM: 1.6 });
    expect(modelPrice('openai/gpt-4o')).toEqual({ inputPerM: 2.5, outputPerM: 10 });
    expect(modelPrice('models/gemini-2.5-flash')).toEqual({ inputPerM: 0.3, outputPerM: 2.5 });
    expect(modelPrice('claude-opus-4-5-20251101')).toEqual({ inputPerM: 5, outputPerM: 25 });
    expect(modelPrice('claude-opus-4-1-20250805')).toEqual({ inputPerM: 15, outputPerM: 75 });
  });

  it('does not guess a price for unknown models', () => {
    expect(modelPrice('some-new-model')).toBeNull();
    expect(modelPrice('o1x')).toBeNull();
    expect(estimateCostMicros('some-new-model', 1000, 1000)).toBeNull();
  });

  it('estimates cost in micro-USD, rounded up', () => {
    // gpt-4o: 1M in × $2.50 + 100k out × $10 = $3.50
    expect(estimateCostMicros('gpt-4o', 1_000_000, 100_000)).toBe(3_500_000n);
    // A single token is never free.
    expect(estimateCostMicros('gpt-4o-mini', 1, 0)).toBe(1n);
  });
});
