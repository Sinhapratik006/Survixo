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
import { checkListingKey } from './listingKeyHealth.js';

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

export function isListingSold(l: Pick<MarketplaceListing, 'isSold' | 'buyerCount' | 'isPool'>): boolean {
  // A key pool sells many times; it is sold out only once its last key is gone.
  return l.isSold || (!l.isPool && l.buyerCount > 0);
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

/** Thrown inside a pool sale when the pooled key can't be decrypted; that key is then taken out of the pool. */
class PoolKeyUnreadable extends Error {
  constructor(public keyId: string) {
    super('pool key unreadable');
  }
}

/** How many pooled keys one sale may test, and for how long, before handing over the next key untested. */
const SALE_CHECK_MAX_KEYS = 3;
const SALE_CHECK_BUDGET_MS = 10_000;

/**
 * Before a pool sale, test the next unused keys live. A key the provider now
 * refuses (revoked, out of credit, deleted) is taken out of the pool so no
 * buyer receives it. A timeout or outage proves nothing, so that key stays.
 * Returns the id of a key that passed, or null to fall back to the oldest one.
 */
async function pickLivePoolKey(listing: Pick<MarketplaceListing, 'id' | 'baseUrl'>): Promise<string | null> {
  const started = Date.now();
  const tried: string[] = [];
  while (tried.length < SALE_CHECK_MAX_KEYS && Date.now() - started < SALE_CHECK_BUDGET_MS) {
    const row = await prisma.poolKey.findFirst({
      where: { listingId: listing.id, status: 'AVAILABLE', id: { notIn: tried } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, keyEncrypted: true },
    });
    if (!row) break;
    tried.push(row.id);
    let key: string;
    try {
      key = decryptSecret(JSON.parse(row.keyEncrypted), `pool:${listing.id}`);
    } catch {
      continue; // The sale itself takes unreadable keys out.
    }
    let health;
    try {
      health = await checkListingKey({ apiKey: key, baseUrl: listing.baseUrl ?? undefined });
    } catch (err) {
      logger.warn({ err, listingId: listing.id }, 'pool key sale-time check failed to run');
      return row.id;
    }
    if (health.ok) return row.id;
    if (!health.rejected) return row.id;
    logger.warn({ listingId: listing.id, poolKeyId: row.id, detail: health.detail }, 'pool key refused by provider at sale time; revoked');
    await prisma.poolKey.updateMany({ where: { id: row.id, status: 'AVAILABLE' }, data: { status: 'REVOKED' } });
  }
  const left = await prisma.poolKey.count({ where: { listingId: listing.id, status: 'AVAILABLE' } });
  if (left === 0) await prisma.marketplaceListing.updateMany({ where: { id: listing.id, isPool: true }, data: { isSold: true } });
  return null;
}

export async function deliverOrder(
  order: Pick<Order, 'id' | 'listingId' | 'amountCents' | 'sellerEarningCents'>,
  payment: { ref: string; fields: Prisma.OrderUpdateManyMutationInput },
): Promise<DeliverResult> {
  const listing = await prisma.marketplaceListing.findUnique({ where: { id: order.listingId } });
  if (!listing || listing.status !== 'ACTIVE' || isListingSold(listing)) return 'unavailable';

  // Pool sale: test the key before it is handed over (skipped when this order was already fulfilled).
  let preferredKeyId: string | null = null;
  if (listing.isPool) {
    const pending = await prisma.order.count({ where: { id: order.id, status: { in: ['PENDING', 'FAILED', 'CANCELLED'] } } });
    if (pending) preferredKeyId = await pickLivePoolKey(listing);
  }

  // Single-key listing: the seller's one key, decrypted up front.
  let apiKey: string | null = null;
  if (!listing.isPool) {
    try {
      apiKey = decryptSecret(JSON.parse(listing.apiKeyEncrypted), `listing:${listing.id}`);
    } catch (err) {
      logger.error({ err, listingId: listing.id }, 'failed to decrypt seller API key');
    }
    if (!apiKey) return 'undeliverable';
  }

  const fulfilled: boolean | 'sold' | 'broken' = await prisma.$transaction(async (tx) => {
    // Conditional transition = exactly-once even with concurrent webhook + sync.
    const claimed = await tx.order.updateMany({
      where: { id: order.id, status: { in: ['PENDING', 'FAILED', 'CANCELLED'] } },
      data: { ...payment.fields, status: 'PAID', apiKeyDeliveredAt: new Date() },
    });
    if (claimed.count === 0) return false;

    let delivered: string;
    if (listing.isPool) {
      // Take the key that just passed the live check, or else the oldest
      // unused one. SKIP LOCKED lets concurrent sales each take a different
      // key instead of waiting on (or sharing) the same one.
      const preferred = preferredKeyId ?? '';
      const [row] = await tx.$queryRaw<Array<{ id: string; keyEncrypted: string }>>`
        SELECT id, "keyEncrypted" FROM "PoolKey"
        WHERE "listingId" = ${listing.id} AND status = 'AVAILABLE'
        ORDER BY (id = ${preferred}) DESC, "createdAt" ASC, id ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED`;
      if (!row) throw new ListingAlreadySold();
      try {
        delivered = decryptSecret(JSON.parse(row.keyEncrypted), `pool:${listing.id}`);
      } catch {
        throw new PoolKeyUnreadable(row.id);
      }
      await tx.poolKey.update({ where: { id: row.id }, data: { status: 'ASSIGNED', orderId: order.id, assignedAt: new Date() } });
      const left = await tx.poolKey.count({ where: { listingId: listing.id, status: 'AVAILABLE' } });
      await tx.marketplaceListing.update({
        where: { id: listing.id },
        data: { buyerCount: { increment: 1 }, ...(left === 0 ? { isSold: true } : {}) },
      });
    } else {
      // Single sale: claim the listing itself, conditionally, so two buyers
      // paying at the same moment can't both receive the key. The loser's
      // transaction rolls back and their order stays unpaid for a refund.
      const sold = await tx.marketplaceListing.updateMany({
        where: { id: listing.id, status: 'ACTIVE', isSold: false, buyerCount: 0 },
        data: { buyerCount: { increment: 1 }, status: 'SOLD', isSold: true },
      });
      if (sold.count === 0) throw new ListingAlreadySold();
      delivered = apiKey!;
    }
    await tx.order.update({ where: { id: order.id }, data: { apiKeyDelivered: sealOrderKey(order.id, delivered) } });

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
  }).catch(async (err) => {
    if (err instanceof ListingAlreadySold) return 'sold' as const;
    if (err instanceof PoolKeyUnreadable) {
      // Take the broken key out so the next attempt uses another one.
      logger.error({ listingId: listing.id, poolKeyId: err.keyId }, 'pool key could not be decrypted; revoked');
      await prisma.poolKey.updateMany({ where: { id: err.keyId, status: 'AVAILABLE' }, data: { status: 'REVOKED' } });
      return 'broken' as const;
    }
    throw err;
  });
  if (fulfilled === 'broken') return 'undeliverable';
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
