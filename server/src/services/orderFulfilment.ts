/**
 * Payment-method-independent order fulfilment for the marketplace.
 *
 * Every payment rail (Dodo card checkout, on-chain USDC) verifies money with
 * its own provider, then calls `deliverOrder` to release the key and credit
 * the seller exactly once. What to do when delivery is impossible (refund via
 * Dodo, flag a manual on-chain refund, …) stays with the caller.
 */

import type { MarketplaceListing, Order, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { usdToMicros } from '../lib/money.js';
import { decryptSecret } from '../security/crypto.js';
import { logger } from '../lib/logger.js';
import { emitEvent } from './events.js';

export class CheckoutRejected extends Error {}

/** Load a listing a given buyer org may start a checkout for, or throw CheckoutRejected. */
export async function loadPurchasableListing(listingId: string, buyerOrgId: string): Promise<MarketplaceListing> {
  const listing = await prisma.marketplaceListing.findUnique({ where: { id: listingId } });
  if (!listing || listing.status !== 'ACTIVE') throw new CheckoutRejected('This listing is not available.');
  if (listing.maxBuyers !== null && listing.buyerCount >= listing.maxBuyers)
    throw new CheckoutRejected('This listing is sold out.');
  if (listing.sellerOrgId === buyerOrgId) throw new CheckoutRejected('You cannot buy your own listing.');
  return listing;
}

/**
 * - paid:          key delivered, seller credited (this call did it)
 * - already_paid:  another call got there first
 * - unavailable:   listing gone / paused / sold out — caller must refund
 * - undeliverable: key could not be decrypted — caller must refund
 */
export type DeliverResult = 'paid' | 'already_paid' | 'unavailable' | 'undeliverable';

export async function deliverOrder(
  order: Pick<Order, 'id' | 'listingId' | 'amountCents' | 'sellerEarningCents'>,
  payment: { ref: string; fields: Prisma.OrderUpdateManyMutationInput },
): Promise<DeliverResult> {
  const listing = await prisma.marketplaceListing.findUnique({ where: { id: order.listingId } });
  const soldOut = listing && listing.maxBuyers !== null && listing.buyerCount >= listing.maxBuyers;
  if (!listing || listing.status !== 'ACTIVE' || soldOut) return 'unavailable';

  let apiKey: string | null = null;
  try {
    apiKey = decryptSecret(JSON.parse(listing.apiKeyEncrypted), `listing:${listing.id}`);
  } catch (err) {
    logger.error({ err, listingId: listing.id }, 'failed to decrypt seller API key');
  }
  if (!apiKey) return 'undeliverable';

  const fulfilled = await prisma.$transaction(async (tx) => {
    // Conditional transition = exactly-once even with concurrent webhook + sync.
    const claimed = await tx.order.updateMany({
      where: { id: order.id, status: { in: ['PENDING', 'FAILED', 'CANCELLED'] } },
      data: {
        ...payment.fields,
        status: 'PAID',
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
        paymentRef: payment.ref,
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
  logger.info({ orderId: order.id, listingId: listing.id, paymentRef: payment.ref }, 'marketplace order fulfilled');
  return 'paid';
}
