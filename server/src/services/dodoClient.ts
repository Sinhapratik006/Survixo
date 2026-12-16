/** Dodo Payments API client, shared by key checkout (dodoPayments) and balance top-ups (topUps). */
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

const BASE_URL = env.DODO_PAYMENTS_BASE_URL.replace(/\/+$/, '');

export class DodoError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export function dodoConfigured(): boolean {
  return Boolean(env.DODO_PAYMENTS_API_KEY && env.DODO_PAYMENTS_PRODUCT_ID && env.DODO_PAYMENTS_WEBHOOK_KEY);
}

export function getDodoConfig() {
  return {
    provider: 'dodo',
    configured: dodoConfigured(),
    mode: /live\./.test(BASE_URL) ? 'live' : 'test',
  };
}

export async function dodoFetch<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  if (!env.DODO_PAYMENTS_API_KEY) throw new DodoError('Dodo Payments is not configured');
  const res = await fetch(`${BASE_URL}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${env.DODO_PAYMENTS_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    logger.error({ path, status: res.status, body: text.slice(0, 500) }, 'dodo api error');
    throw new DodoError(`Dodo API ${path} failed with HTTP ${res.status}`, res.status);
  }
  return (await res.json()) as T;
}

// ───────────── Payments ─────────────

export interface DodoPayment {
  payment_id: string;
  status: string | null;
  total_amount: number;
  currency: string;
  checkout_session_id?: string | null;
  metadata?: Record<string, unknown> | null;
}

export function fetchDodoPayment(paymentId: string): Promise<DodoPayment> {
  return dodoFetch<DodoPayment>(`/payments/${encodeURIComponent(paymentId)}`);
}

export async function refundDodoPayment(paymentId: string, reason: string): Promise<void> {
  try {
    await dodoFetch('/refunds', { method: 'POST', body: { payment_id: paymentId, reason } });
    logger.warn({ paymentId, reason }, 'dodo payment auto-refunded');
  } catch (err) {
    // Money taken, nothing delivered, refund failed: needs a human.
    logger.error({ err, paymentId, reason }, 'DODO AUTO-REFUND FAILED — refund manually in the Dodo dashboard');
  }
}
