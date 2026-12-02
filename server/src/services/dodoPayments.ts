/**
 * Dodo Payments — buyer checkout for the API key marketplace.
 *
 * Flow:
 *  1. Buyer starts checkout → we create a PENDING order and a Dodo checkout
 *     session for exactly the listing's price, then redirect to Dodo.
 *  2. Dodo calls our webhook (signature-verified, Standard Webhooks spec).
 *     We never trust the webhook body for money: the payment is re-fetched
 *     from the Dodo API and must be `succeeded` and bound to this order.
 *  3. The order is marked PAID exactly once, the seller is credited and the
 *     decrypted API key is stored for the buyer to reveal.
 *  4. When the buyer returns from Dodo, `syncDodoOrder` runs the same check,
 *     so delivery doesn't depend on webhook timing.
 *
 * If a payment succeeds but the key can't be delivered (listing deleted,
 * sold out, paused), the payment is refunded automatically.
 *
 * Env: DODO_PAYMENTS_BASE_URL, DODO_PAYMENTS_API_KEY,
 *      DODO_PAYMENTS_WEBHOOK_KEY, DODO_PAYMENTS_PRODUCT_ID, APP_URL
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { usdToMicros } from '../lib/money.js';
import { platformFeeCentsFromPrice, sellerEarningCentsFromPrice } from '../lib/pricing.js';
import { decryptSecret } from '../security/crypto.js';
import { logger } from '../lib/logger.js';
import { audit } from './audit.js';
import { emitEvent } from './events.js';

const BASE_URL = env.DODO_PAYMENTS_BASE_URL.replace(/\/+$/, '');
const WEBHOOK_TOLERANCE_SECONDS = 300;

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

async function dodoFetch<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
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

// ───────────── Webhook signature (Standard Webhooks) ─────────────

/**
 * HMAC-SHA256 over "{webhook-id}.{webhook-timestamp}.{rawBody}" with the
 * base64-decoded secret (after stripping "whsec_"); the header may hold
 * several space-separated "v1,<sig>" entries.
 */
export function verifyDodoSignature(
  rawBody: string,
  headers: { id?: string; timestamp?: string; signature?: string },
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || !secret) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowSeconds - ts) > WEBHOOK_TOLERANCE_SECONDS) return false;

  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = Buffer.from(createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`).digest('base64'));

  return signature.split(' ').some((entry) => {
    const [version, received] = entry.split(',');
    if (version !== 'v1' || !received) return false;
    const got = Buffer.from(received);
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

// ───────────── Checkout ─────────────

interface DodoCheckoutSession {
  session_id: string;
  checkout_url: string | null;
}

export class CheckoutRejected extends Error {}

export async function createDodoCheckout({
  listingId,
  buyerOrgId,
  buyer,
}: {
  listingId: string;
  buyerOrgId: string;
  buyer: { email: string; name?: string | null };
}): Promise<{ orderId: string; checkoutUrl: string; amountCents: number }> {
  if (!dodoConfigured()) throw new DodoError('Dodo Payments is not configured');

  const listing = await prisma.marketplaceListing.findUnique({ where: { id: listingId } });
  if (!listing || listing.status !== 'ACTIVE') throw new CheckoutRejected('This listing is not available.');
  if (listing.maxBuyers !== null && listing.buyerCount >= listing.maxBuyers)
    throw new CheckoutRejected('This listing is sold out.');
  if (listing.sellerOrgId === buyerOrgId) throw new CheckoutRejected('You cannot buy your own listing.');

  const amountCents = listing.priceCents;
  const order = await prisma.order.create({
    data: {
      buyerOrgId,
      listingId,
      amountCents,
      currency: 'usd',
      platformFeeCents: platformFeeCentsFromPrice(amountCents),
      sellerEarningCents: sellerEarningCentsFromPrice(amountCents),
      status: 'PENDING',
    },
  });

  let session: DodoCheckoutSession;
  try {
    session = await dodoFetch<DodoCheckoutSession>('/checkouts', {
      method: 'POST',
      body: {
        // One "Pay What You Want" product; the amount (cents) is set here,
        // server-side, so the buyer cannot change what they pay.
        product_cart: [{ product_id: env.DODO_PAYMENTS_PRODUCT_ID, quantity: 1, amount: amountCents }],
        customer: { email: buyer.email, ...(buyer.name ? { name: buyer.name } : {}) },
        return_url: `${env.APP_URL}/buyer/marketplace?order=${encodeURIComponent(order.id)}`,
        metadata: { order_id: order.id, listing_id: listing.id, buyer_org_id: buyerOrgId },
      },
    });
    if (!session.session_id || !session.checkout_url) throw new DodoError('Dodo did not return a checkout URL');
  } catch (err) {
    // Never leave an orphaned PENDING order behind a checkout that doesn't exist.
    await prisma.order.delete({ where: { id: order.id } }).catch(() => {});
    throw err;
  }

  await prisma.order.update({ where: { id: order.id }, data: { dodoCheckoutId: session.session_id } });

  await audit({
    orgId: buyerOrgId,
    action: 'marketplace.checkout.created',
    targetType: 'order',
    targetId: order.id,
    ip: 'system',
    metadata: { listingId, amountCents, dodoCheckoutId: session.session_id },
  });

  return { orderId: order.id, checkoutUrl: session.checkout_url, amountCents };
}

// ───────────── Payment verification + fulfilment ─────────────

interface DodoPayment {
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

async function refundDodoPayment(paymentId: string, reason: string): Promise<void> {
  try {
    await dodoFetch('/refunds', { method: 'POST', body: { payment_id: paymentId, reason } });
    logger.warn({ paymentId, reason }, 'dodo payment auto-refunded');
  } catch (err) {
    // Money taken, nothing delivered, refund failed: needs a human.
    logger.error({ err, paymentId, reason }, 'DODO AUTO-REFUND FAILED — refund manually in the Dodo dashboard');
  }
}

/** Find our order for a Dodo payment using only server-controlled bindings. */
async function orderForPayment(payment: DodoPayment) {
  const metaOrderId = typeof payment.metadata?.order_id === 'string' ? payment.metadata.order_id : null;
  const bySession = payment.checkout_session_id
    ? await prisma.order.findUnique({ where: { dodoCheckoutId: payment.checkout_session_id } })
    : null;
  if (bySession) return bySession;
  if (!metaOrderId) return null;
  const byMeta = await prisma.order.findUnique({ where: { id: metaOrderId } });
  // Metadata alone is only accepted when it matches a checkout we created.
  return byMeta && byMeta.dodoCheckoutId ? byMeta : null;
}

export type FulfilResult = 'paid' | 'already_paid' | 'not_succeeded' | 'refunded' | 'unknown_order';

/**
 * Verify a payment with Dodo and fulfil its order exactly once.
 * Safe to call repeatedly (webhook retries, buyer return, manual sync).
 */
export async function fulfilDodoPayment(paymentId: string): Promise<FulfilResult> {
  const payment = await fetchDodoPayment(paymentId);
  if (payment.status !== 'succeeded') return 'not_succeeded';

  const order = await orderForPayment(payment);
  if (!order) {
    logger.error({ paymentId }, 'dodo payment succeeded for an unknown order');
    await refundDodoPayment(paymentId, 'Order no longer exists');
    return 'unknown_order';
  }
  if (order.status === 'PAID' || order.status === 'REFUNDED') {
    if (order.dodoPaymentId && order.dodoPaymentId !== paymentId) {
      // A second, different payment for an order that's already settled.
      await refundDodoPayment(paymentId, 'Duplicate payment for an order that was already settled');
      return 'refunded';
    }
    return 'already_paid';
  }

  // Defence in depth: the amount was fixed server-side on the session.
  if (payment.currency?.toUpperCase() === 'USD' && payment.total_amount < order.amountCents) {
    logger.error({ paymentId, orderId: order.id, paid: payment.total_amount, due: order.amountCents }, 'dodo underpayment');
    await refundDodoPayment(paymentId, 'Amount paid does not match the listing price');
    return 'refunded';
  }

  const listing = await prisma.marketplaceListing.findUnique({ where: { id: order.listingId } });
  const soldOut = listing && listing.maxBuyers !== null && listing.buyerCount >= listing.maxBuyers;
  if (!listing || listing.status !== 'ACTIVE' || soldOut) {
    await prisma.order.updateMany({ where: { id: order.id, status: { not: 'PAID' } }, data: { status: 'REFUNDED', dodoPaymentId: paymentId } });
    await refundDodoPayment(paymentId, 'Listing is no longer available');
    return 'refunded';
  }

  let apiKey: string | null = null;
  try {
    apiKey = decryptSecret(JSON.parse(listing.apiKeyEncrypted), `listing:${listing.id}`);
  } catch (err) {
    logger.error({ err, listingId: listing.id }, 'failed to decrypt seller API key');
  }
  if (!apiKey) {
    await prisma.order.updateMany({ where: { id: order.id, status: { not: 'PAID' } }, data: { status: 'REFUNDED', dodoPaymentId: paymentId } });
    await refundDodoPayment(paymentId, 'API key could not be delivered');
    return 'refunded';
  }

  const fulfilled = await prisma.$transaction(async (tx) => {
    // Conditional transition = exactly-once even with concurrent webhook + sync.
    const claimed = await tx.order.updateMany({
      where: { id: order.id, status: { in: ['PENDING', 'FAILED', 'CANCELLED'] } },
      data: {
        status: 'PAID',
        dodoPaymentId: paymentId,
        apiKeyDelivered: apiKey,
        apiKeyDeliveredAt: new Date(),
      },
    });
    if (claimed.count === 0) return false;

    const updatedListing = await tx.marketplaceListing.update({
      where: { id: listing.id },
      data: { buyerCount: { increment: 1 } },
    });
    if (updatedListing.maxBuyers !== null && updatedListing.buyerCount >= updatedListing.maxBuyers) {
      await tx.marketplaceListing.update({ where: { id: listing.id }, data: { status: 'SOLD', isSold: true } });
    }

    const sellerEarningMicros = usdToMicros(order.sellerEarningCents / 100);
    const [seller] = await tx.$queryRaw<Array<{ sellerBalanceMicros: bigint }>>`
      UPDATE "Organization" SET "sellerBalanceMicros" = "sellerBalanceMicros" + ${sellerEarningMicros}
      WHERE id = ${listing.sellerOrgId} RETURNING "sellerBalanceMicros"`;
    await tx.billingTransaction.create({
      data: {
        orgId: listing.sellerOrgId,
        type: 'SELLER_EARNING',
        account: 'SELLER',
        status: 'COMPLETED',
        amountMicros: sellerEarningMicros,
        balanceAfterMicros: seller?.sellerBalanceMicros ?? null,
        paymentRef: `dodo:${paymentId}`,
        description: `Marketplace sale: ${listing.title} (order ${order.id})`,
      },
    });
    return true;
  });
  if (!fulfilled) return 'already_paid';

  await emitEvent({
    orgId: listing.sellerOrgId,
    type: 'order.paid',
    title: `Order paid: ${listing.title}`,
    body: `A buyer purchased your API key listing for $${(order.amountCents / 100).toFixed(2)}`,
    data: { orderId: order.id, listingId: listing.id, amountCents: order.amountCents },
  });
  logger.info({ orderId: order.id, listingId: listing.id, paymentId }, 'dodo payment fulfilled');
  return 'paid';
}

/** Buyer returned from checkout: ask Dodo where the session stands. */
export async function syncDodoOrder(orderId: string): Promise<void> {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order || order.status !== 'PENDING' || !order.dodoCheckoutId) return;
  const session = await dodoFetch<{ payment_id?: string | null; payment_status?: string | null }>(
    `/checkouts/${encodeURIComponent(order.dodoCheckoutId)}`,
  );
  if (session.payment_id) await fulfilDodoPayment(session.payment_id);
}

// ───────────── Webhook events ─────────────

export interface DodoWebhookEvent {
  type: string;
  timestamp?: string;
  data?: Record<string, unknown>;
}

export async function handleDodoWebhook(event: DodoWebhookEvent): Promise<void> {
  const data = event.data ?? {};
  const paymentId = typeof data.payment_id === 'string' ? data.payment_id : null;

  switch (event.type) {
    case 'payment.succeeded':
      if (paymentId) await fulfilDodoPayment(paymentId);
      return;

    case 'payment.failed':
    case 'payment.cancelled': {
      if (!paymentId) return;
      // Re-fetch so a forged/stale status can't cancel a paid order.
      const payment = await fetchDodoPayment(paymentId);
      const order = await orderForPayment(payment);
      if (!order) return;
      await prisma.order.updateMany({
        where: { id: order.id, status: 'PENDING' },
        data: { status: event.type === 'payment.failed' ? 'FAILED' : 'CANCELLED' },
      });
      return;
    }

    case 'refund.succeeded': {
      if (!paymentId) return;
      const order = await prisma.order.findUnique({ where: { dodoPaymentId: paymentId } });
      if (!order || order.status !== 'PAID') return;
      if (data.is_partial === true) {
        logger.warn({ orderId: order.id, paymentId }, 'partial dodo refund — seller balance not adjusted automatically');
        return;
      }
      const listing = await prisma.marketplaceListing.findUnique({ where: { id: order.listingId }, select: { sellerOrgId: true, title: true } });
      if (!listing) return;
      await prisma.$transaction(async (tx) => {
        const claimed = await tx.order.updateMany({
          where: { id: order.id, status: 'PAID' },
          data: { status: 'REFUNDED', apiKeyDelivered: null },
        });
        if (claimed.count === 0) return;
        const reverseMicros = usdToMicros(order.sellerEarningCents / 100);
        const [seller] = await tx.$queryRaw<Array<{ sellerBalanceMicros: bigint }>>`
          UPDATE "Organization" SET "sellerBalanceMicros" = "sellerBalanceMicros" - ${reverseMicros}
          WHERE id = ${listing.sellerOrgId} RETURNING "sellerBalanceMicros"`;
        await tx.billingTransaction.create({
          data: {
            orgId: listing.sellerOrgId,
            type: 'REFUND',
            account: 'SELLER',
            status: 'COMPLETED',
            amountMicros: -reverseMicros,
            balanceAfterMicros: seller?.sellerBalanceMicros ?? null,
            paymentRef: `dodo-refund:${paymentId}`,
            description: `Refund: ${listing.title} (order ${order.id})`,
          },
        });
      });
      logger.info({ orderId: order.id, paymentId }, 'dodo refund applied');
      return;
    }

    default:
      return; // Acknowledge everything else.
  }
}
