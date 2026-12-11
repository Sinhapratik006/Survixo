/**
 * Marketplace purchases paid outside the site, verified by order number.
 *
 *   GET  /api/purchases                 - The caller's purchases (key included only once delivered)
 *   POST /api/purchases                 - Confirm payment for a listing { listingId }: creates a LOCKED purchase
 *   POST /api/purchases/:id/order-no    - Submit / resubmit the order number { orderNo }
 *
 * The buyer gets a Playground-only key, or the real key when the seller is a
 * verified provider. Confirming creates a PENDING marketplace
 * Order (paymentMethod "manual") alongside the purchase. Once verified, the
 * Order is fulfilled through the same `deliverOrder` path as card and USDC
 * payments: the seller's key is released exactly once, the seller is credited
 * and the listing's buyer count goes up. The key is then copied, encrypted,
 * into purchases.api_key.
 *
 * Verification: the team checks the payment and types the order number into
 * purchases.order_no_admin directly in the database. Nothing runs when they do,
 * so the server compares the two numbers whenever it reads a purchase (every
 * status poll) and sets payment_verified itself on a match. The team may also
 * set payment_verified = true by hand; that is honoured as is.
 *
 * The full key leaves the server only after delivery. Before that the response
 * carries at most the listing's public prefix.
 */
import { Router } from 'express';
import { z } from 'zod';
import type { MarketplaceListing, Purchase } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { parse } from '../middleware/error.js';
import { requireOrg } from '../middleware/org.js';
import { rateLimit, userKey } from '../middleware/rateLimit.js';
import { decryptSecret, encryptSecret } from '../security/crypto.js';
import { audit } from '../services/audit.js';
import { clientIp } from '../services/sessions.js';
import { CheckoutRejected, deliverOrder, isListingSold, loadPurchasableListing, openOrderKey } from '../services/orderFulfilment.js';
import { platformFeeCentsFromPrice, sellerEarningCentsFromPrice } from '../lib/pricing.js';
import { buyerGetsRealKey, playgroundKeyFor } from '../services/playgroundAccess.js';
import { logger } from '../lib/logger.js';

export const purchasesRouter = Router();
purchasesRouter.use(requireOrg());

export const PAYMENT_METHOD_MANUAL = 'manual';
/** Purchases a user may hold that are not yet verified, so the table can't be spammed. */
const MAX_UNVERIFIED = 5;

/** Order-number state of a purchase. */
export type PurchaseStatus = 'awaiting_order_no' | 'verifying' | 'mismatch' | 'verified';

/** Order numbers match ignoring surrounding spaces and letter case. */
export function normalizeOrderNo(value: string): string {
  return value.trim().toUpperCase();
}

export function purchaseStatus(p: Pick<Purchase, 'paymentVerified' | 'orderNoUser' | 'orderNoAdmin'>): PurchaseStatus {
  if (p.paymentVerified) return 'verified';
  if (!p.orderNoUser) return 'awaiting_order_no';
  if (!p.orderNoAdmin || !p.orderNoAdmin.trim()) return 'verifying';
  return normalizeOrderNo(p.orderNoUser) === normalizeOrderNo(p.orderNoAdmin) ? 'verified' : 'mismatch';
}

const withListing = {
  listing: { select: { title: true, apiKeyPrefix: true, isSold: true, buyerCount: true, isPool: true, sellerOrg: { select: { verifiedProvider: true } } } },
  order: { select: { status: true } },
} as const;
type PurchaseRow = Purchase & {
  listing: { title: string; apiKeyPrefix: string | null; isSold: boolean; buyerCount: number; isPool: boolean; sellerOrg: { verifiedProvider: boolean } | null } | null;
  order: { status: string } | null;
};

const keyContext = (id: string) => `purchase:${id}:api_key`;

function sealKey(id: string, plaintext: string): string {
  return JSON.stringify(encryptSecret(plaintext, keyContext(id)));
}

function openKey(id: string, stored: string | null): string | null {
  if (!stored) return null;
  try {
    return decryptSecret(JSON.parse(stored), keyContext(id));
  } catch (err) {
    logger.error({ err, purchaseId: id }, 'could not decrypt purchased key');
    return null;
  }
}

function manualOrderData(listing: MarketplaceListing, buyerOrgId: string) {
  return {
    buyerOrgId,
    listingId: listing.id,
    amountCents: listing.priceCents,
    currency: listing.currency,
    paymentMethod: PAYMENT_METHOD_MANUAL,
    platformFeeCents: platformFeeCentsFromPrice(listing.priceCents),
    sellerEarningCents: sellerEarningCentsFromPrice(listing.priceCents),
  };
}

const refetch = (id: string) =>
  prisma.purchase.findUniqueOrThrow({ where: { id }, include: withListing }) as Promise<PurchaseRow>;

/**
 * Sets payment_verified when the team's order number matches the buyer's.
 * The update is conditional on both numbers being unchanged, so a resubmission
 * racing with it can't be verified by a stale comparison.
 */
async function reconcile(p: PurchaseRow): Promise<PurchaseRow> {
  if (p.paymentVerified || purchaseStatus(p) !== 'verified') return p;
  const { count } = await prisma.purchase.updateMany({
    where: { id: p.id, paymentVerified: false, orderNoUser: p.orderNoUser, orderNoAdmin: p.orderNoAdmin },
    data: { paymentVerified: true, verifiedAt: new Date() },
  });
  if (count > 0) {
    await audit({ actorUserId: p.userId, action: 'purchase.verified', targetType: 'purchase', targetId: p.id });
  }
  return refetch(p.id);
}

/**
 * For a verified purchase, fulfils its marketplace Order (releasing the
 * seller's key and crediting the seller exactly once) and copies the key onto
 * the purchase. Safe to call repeatedly; a purchase whose listing is gone,
 * paused or sold out simply stays waiting for the team.
 */
async function deliverKey(p: PurchaseRow, buyerOrgId: string): Promise<PurchaseRow> {
  if (!p.paymentVerified || p.keyDeliveredAt || !p.listingId) return p;

  let orderId = p.orderId;
  if (!orderId) {
    // Listing linked by the team by hand: open the order now.
    const listing = await prisma.marketplaceListing.findUnique({ where: { id: p.listingId } });
    if (!listing) return p;
    const order = await prisma.order.create({ data: manualOrderData(listing, buyerOrgId) });
    const { count } = await prisma.purchase.updateMany({ where: { id: p.id, orderId: null }, data: { orderId: order.id } });
    if (count === 0) {
      // Another request linked one first; use theirs.
      await prisma.order.delete({ where: { id: order.id } });
      orderId = (await refetch(p.id)).orderId;
      if (!orderId) return p;
    } else {
      orderId = order.id;
    }
  }

  let order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return p;
  if (order.status !== 'PAID') {
    const result = await deliverOrder(order, {
      ref: `manual:${p.id}`,
      fields: { paymentConfirmed: true, paymentConfirmedAt: new Date() },
    });
    if (result === 'unavailable' || result === 'undeliverable') {
      logger.warn({ purchaseId: p.id, orderId, result }, 'verified manual purchase could not be fulfilled');
      return p;
    }
    order = await prisma.order.findUnique({ where: { id: orderId } });
  }
  if (!order || order.status !== 'PAID' || !order.apiKeyDelivered) return p;
  const deliveredKey = openOrderKey(order.id, order.apiKeyDelivered);
  if (!deliveredKey) return p;

  await prisma.purchase.updateMany({
    where: { id: p.id, keyDeliveredAt: null },
    data: { apiKey: sealKey(p.id, deliveredKey), keyDeliveredAt: new Date() },
  });
  await audit({ actorUserId: p.userId, action: 'purchase.key_delivered', targetType: 'purchase', targetId: p.id });
  return refetch(p.id);
}

async function settle(p: PurchaseRow, buyerOrgId: string) {
  return deliverKey(await reconcile(p), buyerOrgId);
}

/**
 * What the buyer gets once delivered. A verified provider's real key (it is the
 * provider's own key to give); for every other seller, a key that works only in
 * the AI Playground, never the seller's raw key.
 */
function deliveredKeys(p: PurchaseRow, delivered: boolean) {
  const playgroundKey = delivered && p.orderId ? playgroundKeyFor(p.orderId) : null;
  const raw = delivered && buyerGetsRealKey(p.listing?.sellerOrg) ? openKey(p.id, p.apiKey) : null;
  return { apiKey: raw ?? playgroundKey, playgroundKey, playgroundOnly: !raw };
}

function serialize(p: PurchaseRow) {
  const orderState = purchaseStatus(p);
  const delivered = p.paymentVerified && Boolean(p.keyDeliveredAt);
  // Someone else bought this key first (listings sell once).
  const soldToOther = !delivered && p.order?.status !== 'PAID' && Boolean(p.listing && isListingSold(p.listing));
  return {
    id: p.id,
    listingId: p.listingId,
    listingTitle: p.listing?.title ?? null,
    keyPrefix: p.listing?.apiKeyPrefix ?? null,
    amountUsd: (p.amountCents / 100).toFixed(2),
    // "awaiting_key": payment verified, seller key not released yet.
    // "sold_out": the key was sold to another buyer; the team refunds.
    status: soldToOther ? 'sold_out' : orderState === 'verified' && !delivered ? 'awaiting_key' : orderState,
    paymentVerified: p.paymentVerified,
    orderNo: p.orderNoUser,
    createdAt: p.createdAt,
    orderNoSubmittedAt: p.orderNoSubmittedAt,
    verifiedAt: p.verifiedAt,
    ...deliveredKeys(p, delivered),
    verifiedProvider: buyerGetsRealKey(p.listing?.sellerOrg),
    orderId: p.orderId,
  };
}

async function ownPurchase(userId: string, id: string) {
  const p = await prisma.purchase.findFirst({ where: { id, userId }, include: withListing });
  if (!p) throw notFound('Purchase not found');
  return p as PurchaseRow;
}

purchasesRouter.get('/', async (req, res) => {
  const rows = (await prisma.purchase.findMany({
    where: { userId: req.auth!.user.id },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: withListing,
  })) as PurchaseRow[];
  const data = await Promise.all(rows.map((p) => settle(p, req.org!.id)));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ data: data.map(serialize) });
});

const createSchema = z.object({ listingId: z.string().trim().min(1).max(64) });

purchasesRouter.post(
  '/',
  rateLimit({ name: 'purchase-create', windowSeconds: 3600, max: 10, key: userKey }),
  async (req, res) => {
    const { listingId } = parse(createSchema, req.body);
    const user = req.auth!.user;
    const buyerOrgId = req.org!.id;
    // Purchases whose key sold to someone else (or whose listing is gone) can
    // never be verified, so they don't count against the limit.
    const unverified = await prisma.purchase.count({
      where: { userId: user.id, paymentVerified: false, listing: { is: { isSold: false, OR: [{ buyerCount: 0 }, { isPool: true }] } } },
    });
    if (unverified >= MAX_UNVERIFIED) {
      throw conflict(
        `You already have ${unverified} purchases waiting for verification. Submit their order numbers before buying another key.`,
        'too_many_unverified',
      );
    }
    let listing: MarketplaceListing;
    try {
      listing = await loadPurchasableListing(listingId, buyerOrgId);
    } catch (err) {
      if (err instanceof CheckoutRejected) throw badRequest(err.message, undefined, 'checkout_rejected');
      throw err;
    }

    const purchase = await prisma.$transaction(async (tx) => {
      const order = await tx.order.create({ data: manualOrderData(listing, buyerOrgId) });
      return tx.purchase.create({
        data: {
          userId: user.id,
          userName: user.name ?? null,
          userEmail: user.email,
          listingId: listing.id,
          orderId: order.id,
          amountCents: listing.priceCents,
        },
        include: withListing,
      });
    });
    await audit({
      orgId: buyerOrgId,
      actorUserId: user.id,
      action: 'purchase.created',
      targetType: 'purchase',
      targetId: purchase.id,
      ip: clientIp(req),
      metadata: { listingId: listing.id, orderId: purchase.orderId, amountCents: listing.priceCents },
    });
    res.status(201).json({ data: serialize(purchase as PurchaseRow) });
  },
);

const orderNoSchema = z.object({
  orderNo: z
    .string()
    .trim()
    .min(3, 'Order number is too short')
    .max(64, 'Order number is too long')
    .regex(/^[A-Za-z0-9#._\/-]+$/, 'Order number may contain only letters, digits and - _ . / #'),
});

// Tight limit: each mismatch answer tells the caller their guess was wrong.
purchasesRouter.post(
  '/:id/order-no',
  rateLimit({ name: 'purchase-order-no', windowSeconds: 600, max: 8, key: userKey }),
  async (req, res) => {
    const { orderNo } = parse(orderNoSchema, req.body);
    const p = await ownPurchase(req.auth!.user.id, String(req.params.id));
    if (p.paymentVerified) throw badRequest('This purchase is already verified.', undefined, 'already_verified');

    // Conditional on still being unverified, so a verification landing in
    // between is never undone by a late resubmission.
    const { count } = await prisma.purchase.updateMany({
      where: { id: p.id, paymentVerified: false },
      data: { orderNoUser: orderNo, orderNoSubmittedAt: new Date() },
    });
    if (count > 0) {
      await audit({
        actorUserId: p.userId,
        action: 'purchase.order_no_submitted',
        targetType: 'purchase',
        targetId: p.id,
        ip: clientIp(req),
      });
    }
    res.json({ data: serialize(await settle(await refetch(p.id), req.org!.id)) });
  },
);
