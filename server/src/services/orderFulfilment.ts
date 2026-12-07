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
import { decryptSecret, encryptSecret, type EncryptedSecret } from '../security/crypto.js';
import { logger } from '../lib/logger.js';
import { emitEvent } from './events.js';

export class CheckoutRejected extends Error {}

const orderKeyContext = (orderId: string) => `order:${orderId}:api_key`;

/** Encrypts a delivered key for Order.apiKeyDelivered. */
export function sealOrderKey(orderId: string, plaintext: string): string {
  return JSON.stringify(encryptSecret(plaintext, orderKeyContext(orderId)));
}

function isEncryptedSecret(v: unknown): v is EncryptedSecret {
  return !!v && typeof v === 'object' && typeof (v as EncryptedSecret).ciphertext === 'string' && typeof (v as EncryptedSecret).wrappedKey === 'string';
}

/**
 * Reads Order.apiKeyDelivered. Rows written before keys were encrypted hold
 * the plain key; those are returned as-is until the backfill script seals them.
 */
export function openOrderKey(orderId: string, stored: string | null): string | null {
  if (!stored) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return stored;
  }
  if (!isEncryptedSecret(parsed)) return stored;
  try {
    return decryptSecret(parsed, orderKeyContext(orderId));
  } catch (err) {
    logger.error({ err, orderId }, 'could not decrypt delivered api key');
    return null;
  }
}
/** Thrown inside the fulfilment transaction when another sale claimed the listing first. */
class ListingAlreadySold extends Error {}

/**
 * A listing is one seller's API key, so it sells to exactly one buyer. Once a
 * sale is fulfilled the listing is SOLD and leaves the marketplace.
 * `buyerCount > 0` also covers listings sold before this rule, whose status
 * was left ACTIVE.
 */

export function isListingSold(l: Pick<MarketplaceListing, 'isSold' | 'buyerCount'>): boolean {
  return l.isSold || l.buyerCount > 0;
}

/** Load a listing a given buyer org may start a checkout for, or throw CheckoutRejected. */
export async function loadPurchasableListing(listingId: string, buyerOrgId: string): Promise<MarketplaceListing> {
  const listing = await prisma.marketplaceListing.findUnique({ where: { id: listingId } });
  if (!listing || listing.status !== 'ACTIVE') throw new CheckoutRejected('This listing is not available.');
  if (isListingSold(listing)) throw new CheckoutRejected('This API key has already been sold.');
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
  if (!listing || listing.status !== 'ACTIVE' || isListingSold(listing)) return 'unavailable';

  let apiKey: string | null = null;
  try {
    apiKey = decryptSecret(JSON.parse(listing.apiKeyEncrypted), `listing:${listing.id}`);
  } catch (err) {
    logger.error({ err, listingId: listing.id }, 'failed to decrypt seller API key');
  }
  if (!apiKey) return 'undeliverable';

  const fulfilled: boolean | 'sold' = await prisma.$transaction(async (tx) => {
    // Conditional transition = exactly-once even with concurrent webhook + sync.
    const claimed = await tx.order.updateMany({
      where: { id: order.id, status: { in: ['PENDING', 'FAILED', 'CANCELLED'] } },
      data: {
        ...payment.fields,
        status: 'PAID',
        apiKeyDelivered: sealOrderKey(order.id, apiKey),
        apiKeyDeliveredAt: new Date(),
      },
    });
    if (claimed.count === 0) return false;

    // Single sale: claim the listing itself, conditionally, so two buyers
    // paying at the same moment can't both receive the key. The loser's
    // transaction rolls back and their order stays unpaid for a refund.
    const sold = await tx.marketplaceListing.updateMany({
      where: { id: listing.id, status: 'ACTIVE', isSold: false, buyerCount: 0 },
      data: { buyerCount: { increment: 1 }, status: 'SOLD', isSold: true },
    });
    if (sold.count === 0) throw new ListingAlreadySold();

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
  }).catch((err) => {
    if (err instanceof ListingAlreadySold) return 'sold' as const;
    throw err;
  });
  if (fulfilled === 'sold') return 'unavailable';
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
