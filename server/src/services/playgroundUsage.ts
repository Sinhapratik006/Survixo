/**
 * How much of a purchased key the buyer has used in the AI Playground: tokens,
 * estimated dollars, and the share of the credit's face value that represents.
 * Dollars are estimates from public list prices (see lib/modelPrices).
 */
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { microsToUsd } from '../lib/money.js';
import { estimateCostMicros } from '../lib/modelPrices.js';
import { orderCreditValueCents } from '../lib/pricing.js';

export interface KeyUsage {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Estimated spend so far, USD. */
  spentUsd: number;
  /** Face value of the credit bought, USD. */
  creditUsd: number;
  /** Estimated credit left, USD (never below zero). */
  remainingUsd: number;
  /** spentUsd as a percentage of creditUsd, 0–100+ (can pass 100 if the estimate runs over). */
  percentUsed: number;
  /** Requests whose model had no known price: their tokens count, their cost does not. */
  unpricedRequests: number;
}

/** Estimated cost of one request, for showing next to a reply. */
export function requestCost(model: string, usage: { inputTokens: number; outputTokens: number } | null | undefined) {
  if (!usage) return null;
  const micros = estimateCostMicros(model, usage.inputTokens, usage.outputTokens);
  return { usd: micros === null ? null : microsToUsd(micros), estimated: true as const };
}

function toUsage(row: { requests: number; unpricedRequests: number; inputTokens: bigint; outputTokens: bigint; costMicros: bigint } | null, creditCents: number): KeyUsage {
  const inputTokens = Number(row?.inputTokens ?? 0n);
  const outputTokens = Number(row?.outputTokens ?? 0n);
  const spentUsd = microsToUsd(row?.costMicros ?? 0n);
  const creditUsd = creditCents / 100;
  return {
    requests: row?.requests ?? 0,
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    spentUsd,
    creditUsd,
    remainingUsd: Math.max(0, creditUsd - spentUsd),
    percentUsed: creditUsd > 0 ? (spentUsd / creditUsd) * 100 : 0,
    unpricedRequests: row?.unpricedRequests ?? 0,
  };
}

async function creditCentsFor(orderId: string): Promise<number> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { amountCents: true, sellerEarningCents: true } });
  return order ? orderCreditValueCents(order) : 0;
}

/** Usage so far for one purchased key. Returns zeros if usage can't be read (e.g. before the migration runs). */
export async function getKeyUsage(orderId: string): Promise<KeyUsage> {
  const creditCents = await creditCentsFor(orderId);
  try {
    return toUsage(await prisma.playgroundUsage.findUnique({ where: { orderId } }), creditCents);
  } catch (err) {
    logger.warn({ err, orderId }, 'playground usage unavailable');
    return toUsage(null, creditCents);
  }
}

/** Add one chat request to a purchased key's running total and return the new total. */
export async function recordKeyUsage(
  orderId: string,
  model: string,
  usage: { inputTokens: number; outputTokens: number } | null | undefined,
): Promise<KeyUsage> {
  const input = Math.max(0, Math.trunc(usage?.inputTokens ?? 0));
  const output = Math.max(0, Math.trunc(usage?.outputTokens ?? 0));
  const cost = estimateCostMicros(model, input, output);
  const creditCents = await creditCentsFor(orderId);
  try {
    const row = await prisma.playgroundUsage.upsert({
      where: { orderId },
      create: { orderId, requests: 1, unpricedRequests: cost === null ? 1 : 0, inputTokens: BigInt(input), outputTokens: BigInt(output), costMicros: cost ?? 0n },
      update: {
        requests: { increment: 1 },
        unpricedRequests: { increment: cost === null ? 1 : 0 },
        inputTokens: { increment: BigInt(input) },
        outputTokens: { increment: BigInt(output) },
        costMicros: { increment: cost ?? 0n },
      },
    });
    return toUsage(row, creditCents);
  } catch (err) {
    // Never fail a chat reply because the usage total could not be saved.
    logger.warn({ err, orderId }, 'playground usage not recorded');
    return getKeyUsage(orderId);
  }
}
