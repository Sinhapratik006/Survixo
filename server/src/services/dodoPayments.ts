/**
 * Dodo Payments — buyer checkout for the API key marketplace, and the webhook
 * for both key orders and balance top-ups (see topUps.ts).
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
import { logger } from '../lib/logger.js';
import { audit } from './audit.js';
import { DodoError, dodoConfigured, dodoFetch, fetchDodoPayment, getDodoConfig, refundDodoPayment, type DodoPayment } from './dodoClient.js';
import { creditTopUpPayment, findTopUpForPayment, markTopUpUnpaid, reverseTopUp } from './topUps.js';
import { CheckoutRejected, deliverOrder, loadPurchasableListing } from './orderFulfilment.js';

const WEBHOOK_TOLERANCE_SECONDS = 300;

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

export { CheckoutRejected, dodoConfigured, getDodoConfig };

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

  const listing = await loadPurchasableListing(listingId, buyerOrgId);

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

  const topUp = await findTopUpForPayment(payment);
  if (topUp) return creditTopUpPayment(topUp, payment);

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

  const result = await deliverOrder(order, { ref: `dodo:${paymentId}`, fields: { dodoPaymentId: paymentId } });
  if (result === 'unavailable' || result === 'undeliverable') {
    await prisma.order.updateMany({ where: { id: order.id, status: { not: 'PAID' } }, data: { status: 'REFUNDED', dodoPaymentId: paymentId } });
    await refundDodoPayment(paymentId, result === 'unavailable' ? 'Listing is no longer available' : 'API key could not be delivered');
    return 'refunded';
  }
  return result;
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
      const topUp = await findTopUpForPayment(payment);
      if (topUp) return markTopUpUnpaid(topUp.id, event.type === 'payment.failed' ? 'FAILED' : 'CANCELLED');
      const order = await orderForPayment(payment);
      if (!order) return;
      await prisma.order.updateMany({
        where: { id: order.id, status: 'PENDING' },
        data: { status: event.type === 'payment.failed' ? 'FAILED' : 'CANCELLED' },
      });
      return;
    }

    // The cardholder got their money back through their bank. Key orders are handled by hand.
    case 'dispute.accepted':
    case 'dispute.lost':
      if (paymentId) await reverseTopUp(paymentId, 'Card dispute');
      return;

    case 'refund.succeeded': {
      if (!paymentId) return;
      if (await reverseTopUp(paymentId, 'Refund', data.is_partial === true)) return;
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
