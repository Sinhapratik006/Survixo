import { microsToUsd } from '../lib/money.js';
import { estimateCostMicros } from '../lib/modelPrices.js';

/** Estimated cost of one request, for showing next to a reply. */
export function requestCost(model: string, usage: { inputTokens: number; outputTokens: number } | null | undefined) {
  if (!usage) return null;
  const micros = estimateCostMicros(model, usage.inputTokens, usage.outputTokens);
  return { usd: micros === null ? null : microsToUsd(micros), estimated: true as const };
}
