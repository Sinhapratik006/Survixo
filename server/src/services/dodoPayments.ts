/**
 * Dodo Payments webhook for card top-ups of the API balance (see topUps.ts).
 *
 * The webhook body is never trusted for money: the payment is re-fetched from
 * the Dodo API and must be `succeeded` and bound to a top-up we created.
 *
 * API key resale was removed. Old key orders are records only: a late payment
 * for one is refunded, and refunding a paid one still reverses the seller's
 * earning.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { usdToMicros } from '../lib/money.js';
import { logger } from '../lib/logger.js';
import { fetchDodoPayment, refundDodoPayment } from './dodoClient.js';
import { creditTopUpPayment, findTopUpForPayment, markTopUpUnpaid, reverseTopUp } from './topUps.js';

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

// ───────────── Payment verification ─────────────

export type FulfilResult = 'paid' | 'already_paid' | 'not_succeeded' | 'refunded';

/**
 * Verify a payment with Dodo and credit its top-up exactly once.
 * Safe to call repeatedly (webhook retries, buyer return, manual sync).
 */
export async function fulfilDodoPayment(paymentId: string): Promise<FulfilResult> {
  const payment = await fetchDodoPayment(paymentId);
  if (payment.status !== 'succeeded') return 'not_succeeded';

  const topUp = await findTopUpForPayment(payment);
  if (topUp) return creditTopUpPayment(topUp, payment);

  // A key order settled before resale was removed: a repeated webhook must not refund it.
  if (await prisma.order.findUnique({ where: { dodoPaymentId: paymentId }, select: { id: true } })) return 'already_paid';

  logger.error({ paymentId }, 'dodo payment succeeded but belongs to no top-up; refunding');
  await refundDodoPayment(paymentId, 'This purchase is no longer available');
  return 'refunded';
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
