/**
 * Marketplace routes for buying and selling API keys, paid through Dodo Payments.
 *
 * Routes:
 *   GET    /api/marketplace/listings          - Browse active listings (public)
 *   GET    /api/marketplace/listings/:id      - Get a listing (public)
 *   POST   /api/marketplace/listings          - Create a listing (seller)
 *   PATCH  /api/marketplace/listings/:id      - Update a listing (seller)
 *   DELETE /api/marketplace/listings/:id      - Archive a listing (seller)
 *   POST   /api/marketplace/verify-key        - Probe an API key's health (seller)
 *   POST   /api/marketplace/checkout          - Start a checkout: Dodo card or USDC on Base (buyer)
 *   POST   /api/marketplace/orders/:id/sync   - Re-check an order's payment; optional { txHash } for USDC (buyer)
 *   POST   /api/marketplace/webhooks/dodo     - Dodo webhook (signature-verified, raw body)
 *   GET    /api/marketplace/orders            - Buyer's orders (authenticated)
 *   GET    /api/marketplace/orders/:id/api-key - Reveal purchased key (buyer, PAID only)
 *   GET    /api/marketplace/my-listings       - Seller's listings (authenticated)
 *   GET    /api/marketplace/my-listings/:id   - One listing, owner only (authenticated)
 *   GET    /api/marketplace/my-listings/:id/api-key - Reveal own listing's key (seller, owner only)
 *   GET    /api/marketplace/my-sold-keys      - Seller's listings that have been bought (authenticated)
 *   GET    /api/marketplace/payout-account    - Seller's crypto wallet (authenticated)
 *   POST   /api/marketplace/payout-account    - Set seller's crypto wallet (authenticated)
 *   GET    /api/marketplace/seller-orders     - Seller's orders (authenticated)
 *   GET    /api/marketplace/payment-config    - Payment provider status (public)
 *
 * Key pools (verified providers only; see the section near the end):
 *   GET    /api/marketplace/provider-status
 *   POST   /api/marketplace/pool-listings
 *   GET    /api/marketplace/listings/:id/pool-keys
 *   POST   /api/marketplace/listings/:id/pool-keys
 *   POST   /api/marketplace/listings/:id/pool-keys/:keyId/revoke
 */

import express, { Router, type Request, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { PayoutNetwork } from '@prisma/client';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { HttpError, badRequest, forbidden, notFound, unauthorized } from '../lib/errors.js';
import { parse } from '../middleware/error.js';
import { requireOrg, requirePermission } from '../middleware/org.js';
import { rateLimit, userKey } from '../middleware/rateLimit.js';
import {
  CheckoutRejected,
  createDodoCheckout,
  dodoConfigured,
  getDodoConfig,
  handleDodoWebhook,
  syncDodoOrder,
  verifyDodoSignature,
} from '../services/dodoPayments.js';
import {
  createCryptoCheckout,
  cryptoConfigured,
  cryptoPaymentInstructions,
  getCryptoConfig,
  PAYMENT_METHOD_USDC,
  syncCryptoOrder,
} from '../services/cryptoPayments.js';
import { decryptSecret, encryptSecret, hmacHex } from '../security/crypto.js';
import { logger } from '../lib/logger.js';
import { audit } from '../services/audit.js';
import { messageAllAdmins } from '../services/adminNotify.js';
import { emitEvent } from '../services/events.js';
import { clientIp } from '../services/sessions.js';
import { buyerPriceCents, creditValueCentsFromPrice } from '../lib/pricing.js';
import { microsToUsd } from '../lib/money.js';
import { checkListingKey } from '../services/listingKeyHealth.js';
import { isListingSold, openOrderKey } from '../services/orderFulfilment.js';
import { buyerGetsRealKey, playgroundKeyFor } from '../services/playgroundAccess.js';

export const marketplaceRouter = Router();


/**
 * Status to show for a listing. A bought key reads SOLD even when the row still
 * says ACTIVE (listings sold before single-sale listings were never updated).
 */
function displayStatus(l: { status: string; isSold: boolean; buyerCount: number; isPool: boolean }): string {
  return l.status !== 'ARCHIVED' && isListingSold(l) ? 'SOLD' : l.status;
}

/** Face value of the credits a listing represents, as a USD string. */
function creditValueUsd(priceCents: number): string {
  return (creditValueCentsFromPrice(priceCents) / 100).toFixed(2);
}

// ───────────── Public: Browse listings ─────────────

const listQuery = z.object({
  search: z.string().max(100).optional(),
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
  // The storefront sends price-low / price-high; 'price' is kept for older clients.
  sort: z.enum(['price', 'price-low', 'price-high', 'newest', 'popular']).default('newest'),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
});

marketplaceRouter.get('/listings', async (req, res) => {
  const q = parse(listQuery, req.query);
  // Sold keys never appear for sale. buyerCount: 0 also hides listings that
  // sold before single-sale listings, whose status was left ACTIVE.
  // Key pools stay on sale while they have keys left (isSold flips when empty).
  const where: Record<string, unknown> = {
    status: 'ACTIVE',
    isSold: false,
    AND: [{ OR: [{ buyerCount: 0 }, { isPool: true }] }],
  };

  if (q.search) {
    where.OR = [
      { title: { contains: q.search, mode: 'insensitive' } },
      { description: { contains: q.search, mode: 'insensitive' } },
    ];
  }
  // minPrice / maxPrice are in USD, as typed into the storefront filters.
  if (q.minPrice !== undefined || q.maxPrice !== undefined) {
    where.priceCents = {
      ...(q.minPrice !== undefined ? { gte: Math.round(q.minPrice * 100) } : {}),
      ...(q.maxPrice !== undefined ? { lte: Math.round(q.maxPrice * 100) } : {}),
    };
  }

  const orderBy: Record<string, string> = {};
  switch (q.sort) {
    case 'price':
    case 'price-low': orderBy.priceCents = 'asc'; break;
    case 'price-high': orderBy.priceCents = 'desc'; break;
    case 'newest': orderBy.createdAt = 'desc'; break;
    case 'popular': orderBy.buyerCount = 'desc'; break;
  }

  const [listings, total] = await Promise.all([
    prisma.marketplaceListing.findMany({
      where,
      orderBy,
      take: q.limit + 1,
      cursor: q.cursor ? { id: q.cursor } : undefined,
      select: {
        id: true, title: true, description: true, priceCents: true, currency: true,
        apiKeyPrefix: true, models: true, buyerCount: true, maxBuyers: true, isSold: true,
        isPool: true, status: true, createdAt: true,
        sellerOrg: { select: sellerOrgSelect },
      },
    }),
    prisma.marketplaceListing.count({ where }),
  ]);


  const hasMore = listings.length > q.limit;
  const data = hasMore ? listings.slice(0, -1) : listings;
  const nextCursor = hasMore ? data[data.length - 1]!.id : null;
  const left = await poolKeysLeft(data.filter((l) => l.isPool).map((l) => l.id));

  res.json({
    data: data.map((l) => ({
      ...l,
      keysLeft: l.isPool ? (left.get(l.id) ?? 0) : null,
      verifiedProvider: Boolean(l.sellerOrg?.verifiedProvider),
      deliverRawKey: buyerGetsRealKey(l.sellerOrg),
      sellerOrg: publicSellerOrg(l.sellerOrg),
      priceUsd: (l.priceCents / 100).toFixed(2),
      creditValueUsd: creditValueUsd(l.priceCents),
      isSoldOut: isListingSold(l),
      sellerName: sellerDisplayName(l.sellerOrg),
    })),
    total,
    nextCursor,
  });
});

marketplaceRouter.get('/listings/:id', async (req, res) => {
  const listing = await prisma.marketplaceListing.findUnique({
    where: { id: String(req.params.id) },
    include: { sellerOrg: { select: sellerOrgSelect } },
  });
  if (!listing) throw notFound('Listing not found');
  const left = listing.isPool ? await poolKeysLeft([listing.id]) : null;

  res.json({
    listing: {
      ...listing,
      keysLeft: left ? (left.get(listing.id) ?? 0) : null,
      verifiedProvider: Boolean(listing.sellerOrg?.verifiedProvider),
      deliverRawKey: buyerGetsRealKey(listing.sellerOrg),
      sellerOrg: publicSellerOrg(listing.sellerOrg),
      sellerName: sellerDisplayName(listing.sellerOrg),
      priceUsd: (listing.priceCents / 100).toFixed(2),
      creditValueUsd: creditValueUsd(listing.priceCents),
      isSoldOut: isListingSold(listing),
      status: displayStatus(listing),
      apiKeyEncrypted: undefined,
      // The seller's API address (possibly a private server) is not public.
      baseUrl: undefined,
    },
  });
});

// ───────────── Payment provider status for frontend (public) ─────────────

marketplaceRouter.get('/payment-config', async (_req, res) => {
  // Top-level fields kept for older clients (Dodo card checkout).
  res.json({ ...getDodoConfig(), methods: { card: getDodoConfig(), usdc: getCryptoConfig() } });
});

// ───────────── Auth + Org required middleware for all routes below ─────────────

marketplaceRouter.use(requireOrg());

// ───────────── Seller: Create/manage listings ─────────────

/**
 * A listing is priced from the face value of the API credits being sold:
 * the platform buys at 32% of that value and lists at 45% (see lib/pricing).
 * `priceUsd` is accepted as a legacy alias for `creditValueUsd`.
 */
const creditValueField = z.coerce.number().min(0.01).max(100_000);

/**
 * Sellers type base URLs in every shape: full addresses, bare hosts copied
 * from provider docs (`api.openai.com/v1`), protocol-relative `//host`, and
 * wrapped pastes with stray whitespace. Normalise first so a usable value is
 * never bounced back as a validation error; only genuinely unusable input
 * fails validation.
 */
function normalizeBaseUrl(raw: string): string {
  // Line breaks/tabs come from wrapped pastes and are never valid in a URL;
  // other inner whitespace is kept so "not a url" still fails validation.
  // Line breaks/tabs and trailing dots, slashes or spaces never belong in the address.
  const v = raw.replace(/[\t\r\n]+/g, '').trim().replace(/[.\/\s]+$/, '');
  if (!v) return v;
  // An explicit scheme is kept exactly as typed (validated below).
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) return v;
  const bare = v.replace(/^\/+/, '');
  // Local targets are http in dev setups; anything else defaults to https.
  const loopback = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::|\/|$)/i.test(bare);
  return `${loopback ? 'http://' : 'https://'}${bare}`;
}

export const optionalBaseUrl = z.preprocess(
  (v) => (typeof v === 'string' ? normalizeBaseUrl(v) : v),
  z
    .string()
    .max(300)
    .refine(
      (v) => {
        if (v === '') return true;
        try {
          const u = new URL(v);
          return u.protocol === 'http:' || u.protocol === 'https:';
        } catch {
          return false;
        }
      },
      { message: 'Use a valid http:// or https:// URL, e.g. api.openai.com/v1' },
    )
    .optional()
    .transform((v) => (v ? v.replace(/\/+$/, '') : undefined)),
);

/** Known API hosts → provider names, for keys verified against a custom base URL. */
const PROVIDER_HOSTS: Array<[RegExp, string]> = [
  [/(^|\.)anthropic\.com$/i, 'Anthropic'],
  [/(^|\.)openai\.com$/i, 'OpenAI'],
  [/(^|\.)openrouter\.ai$/i, 'OpenRouter'],
  [/(^|\.)groq\.com$/i, 'Groq'],
  [/(^|\.)together\.(xyz|ai)$/i, 'Together'],
  [/(^|\.)mistral\.ai$/i, 'Mistral'],
  [/(^|\.)deepseek\.com$/i, 'DeepSeek'],
  [/(^|\.)x\.ai$/i, 'xAI'],
  [/(^|\.)nvidia\.com$/i, 'NVIDIA'],
  [/(^|\.)googleapis\.com$/i, 'Google'],
];

/**
 * The listing title is derived from the provider the key actually verified
 * against (e.g. "Anthropic API Key") — sellers cannot set or change it, so a
 * listing can never claim to be a different provider than the key behind it.
 */
export function listingTitleFor(health: { provider: string | null; baseUrl: string | null }): string {
  let name = health.provider || '';
  if (health.baseUrl) {
    try {
      const host = new URL(health.baseUrl).hostname;
      const known = PROVIDER_HOSTS.find(([re]) => re.test(host));
      if (known) name = known[1];
    } catch {
      /* keep the probe name */
    }
  }
  return `${name || 'Custom'} API Key`.slice(0, 120);
}

/** Seller org → the owner's own name (falls back to the org name). */
const sellerOrgSelect = {
  id: true,
  name: true,
  slug: true,
  verifiedProvider: true,
  members: {
    where: { role: 'OWNER' as const },
    orderBy: { createdAt: 'asc' as const },
    take: 1,
    select: { user: { select: { name: true } } },
  },
};

function sellerDisplayName(org: { name: string; members?: Array<{ user: { name: string | null } }> } | null | undefined): string {
  return org?.members?.[0]?.user?.name?.trim() || org?.name || 'Unknown';
}

/** Strip the owner lookup before sending the org to clients. */
function publicSellerOrg(org: { id: string; name: string; slug: string; verifiedProvider?: boolean } | null | undefined) {
  return org ? { id: org.id, name: org.name, slug: org.slug, verifiedProvider: Boolean(org.verifiedProvider) } : org;
}

/** Unused keys left in each key-pool listing. */
async function poolKeysLeft(listingIds: string[]): Promise<Map<string, number>> {
  if (!listingIds.length) return new Map();
  const rows = await prisma.poolKey.groupBy({
    by: ['listingId'],
    where: { listingId: { in: listingIds }, status: 'AVAILABLE' },
    _count: { _all: true },
  });
  return new Map(rows.map((r) => [r.listingId, r._count._all]));
}

const listingSchema = z
  .object({
    // Ignored: the title is set from the verified provider (see listingTitleFor).
    title: z.string().trim().max(120).optional(),
    description: z.string().trim().max(1000).optional(),
    creditValueUsd: creditValueField.optional(),
    priceUsd: creditValueField.optional(),
    apiKey: z.string().min(1).max(2000),
    baseUrl: optionalBaseUrl,
    models: z.array(z.string().min(1).max(200)).default([]),
    maxBuyers: z.coerce.number().int().min(1).max(10_000).optional(),
  })
  .refine((v) => v.creditValueUsd !== undefined || v.priceUsd !== undefined, {
    message: 'Credit value is required',
    path: ['creditValueUsd'],
  });

// ───────────── Seller: Verify an API key's health (used by the listing forms) ─────────────

const verifyKeySchema = z.object({
  apiKey: z.string().min(1).max(2000),
  baseUrl: optionalBaseUrl,
  models: z.array(z.string().min(1).max(200)).optional(),
});


marketplaceRouter.post(
  '/verify-key',
  requirePermission('seller:manage'),
  rateLimit({ name: 'key-verify', windowSeconds: 60, max: 15, key: userKey }),
  async (req, res) => {
    const body = parse(verifyKeySchema, req.body);
    const result = await checkListingKey({ apiKey: body.apiKey, baseUrl: body.baseUrl, models: body.models });
    // The exact (locked) title the listing will get, so the form can preview it.
    res.json({ ...result, listingTitle: result.ok ? listingTitleFor(result) : null });
  },
);

marketplaceRouter.post('/listings', requirePermission('seller:manage'), async (req, res) => {
  const body = parse(listingSchema, req.body);
  const orgId = req.org!.id;

  const creditCents = Math.round((body.creditValueUsd ?? body.priceUsd!) * 100);
  // What buyers pay: 45% of the credits' face value.
  const amountCents = buyerPriceCents(creditCents);

  // Gate on key health first — a listing is only as good as the credential
  // behind it, and nothing else downstream ever re-checks it.
  const health = await checkListingKey({ apiKey: body.apiKey, baseUrl: body.baseUrl, models: body.models });
  if (!health.ok) throw badRequest(health.detail, undefined, 'invalid_api_key');

  const title = listingTitleFor(health);

  // Masked hint only — never expose more than the last 4 characters.
  const apiKeyPrefix = body.apiKey.length > 8 ? `••••${body.apiKey.slice(-4)}` : '••••';

  // The listing id must exist before we can encrypt, because the encryption
  // context (`listing:<id>`) is bound as AAD and is the same context the
  // payment confirmation uses when delivering the key to a paying buyer.
  const listing = await prisma.$transaction(async (tx) => {
    const created = await tx.marketplaceListing.create({
      data: {
        sellerOrgId: orgId,
        title,
        description: body.description,
        priceCents: amountCents,
        currency: 'usd',
        apiKeyEncrypted: '',
        apiKeyPrefix,
        baseUrl: health.baseUrl ?? null,
        models: body.models,
        status: 'ACTIVE',
        maxBuyers: body.maxBuyers ?? null,
        buyerCount: 0,
      },
    });
    const encrypted = encryptSecret(body.apiKey, `listing:${created.id}`);
    return tx.marketplaceListing.update({
      where: { id: created.id },
      data: { apiKeyEncrypted: JSON.stringify(encrypted) },
    });
  });

  await audit({
    orgId,
    actorUserId: req.auth!.user.id,
    action: 'marketplace.listing.created',
    targetType: 'listing',
    targetId: listing.id,
    ip: clientIp(req),
    metadata: { title, creditValueUsd: creditValueUsd(amountCents), priceUsd: (amountCents / 100).toFixed(2) },
  });

  await emitEvent({
    orgId,
    type: 'listing.created',
    title: 'Listing created',
    body: `Your API key listing "${title}" is now live on the marketplace`,
    data: { listingId: listing.id, priceUsd: (amountCents / 100).toFixed(2) },
  });

  res.status(201).json({
    listing: {
      id: listing.id,
      title: listing.title,
      description: listing.description,
      priceUsd: (listing.priceCents / 100).toFixed(2),
      creditValueUsd: creditValueUsd(listing.priceCents),
      status: listing.status,
      apiKeyPrefix: listing.apiKeyPrefix,
      models: listing.models,
      createdAt: listing.createdAt,
    },
  });
});

const listingUpdateSchema = z.object({
  // Ignored: the title is locked to the verified provider (see listingTitleFor).
  title: z.string().trim().max(120).optional(),
  description: z.string().trim().max(1000).optional(),
  creditValueUsd: creditValueField.optional(),
  priceUsd: creditValueField.optional(),
  apiKey: z.string().min(1).max(2000).optional(),
  baseUrl: optionalBaseUrl,
  models: z.array(z.string().min(1).max(200)).optional(),
  maxBuyers: z.coerce.number().int().min(1).max(10_000).nullish(),
  status: z.enum(['ACTIVE', 'PAUSED', 'ARCHIVED']).optional(),
  /** Key pools only. */
  deliverRawKey: z.boolean().optional(),
});

/**
 * Order No. purchases are paid outside the site, so the buyer may already have
 * sent money. Counts those with an order number waiting for the team, or
 * confirmed recently enough that the buyer may still be paying.
 */
const MANUAL_PAYMENT_WINDOW_MS = 24 * 60 * 60 * 1000;
function manualPurchasesInFlight(listingId: string) {
  return prisma.purchase.count({
    where: {
      listingId,
      paymentVerified: false,
      keyDeliveredAt: null,
      OR: [
        { orderNoUser: { not: null } },
        { createdAt: { gte: new Date(Date.now() - MANUAL_PAYMENT_WINDOW_MS) } },
      ],
    },
  });
}

async function ownedListing(req: Request, id: string) {
  const l = await prisma.marketplaceListing.findFirst({
    where: { id, sellerOrgId: req.org!.id },
  });
  if (!l) throw notFound('Listing not found');
  return l;
}

marketplaceRouter.patch('/listings/:id', requirePermission('seller:manage'), async (req, res) => {
  const body = parse(listingUpdateSchema, req.body);
  const listing = await ownedListing(req, String(req.params.id));
  if (listing.isPool) {
    if (body.apiKey !== undefined) throw badRequest('A key pool has no single key to replace. Add or revoke keys in its inventory instead.', undefined, 'pool_listing');
    if (listing.status === 'ARCHIVED') throw badRequest('This listing is archived.', undefined, 'listing_archived');
    // Pools are paused when a company loses its badge; only a verified provider can put one back on sale.
    if (body.status === 'ACTIVE') await requireVerifiedProvider(req);
  } else if (isListingSold(listing)) {
    // The key now belongs to its buyer: no re-listing, pausing, re-pricing or rotating.
    throw badRequest('This API key has been sold, so the listing can no longer be changed.', undefined, 'listing_sold');
  }

  // Pausing or archiving would stop delivery to a buyer who may already have paid.
  if (body.status !== undefined && body.status !== 'ACTIVE' && (await manualPurchasesInFlight(listing.id)) > 0) {
    throw badRequest(
      'A buyer has confirmed a purchase of this key and may already have paid. It cannot be paused until our team has settled that purchase.',
      undefined,
      'pending_manual_purchase',
    );
  }

  // A rotated key must pass the same health gate as a brand-new listing,
  // otherwise a seller could swap in garbage after the fact.
  // A rotated key also re-derives the locked title, so it always names the
  // provider of the key buyers will actually receive.
  let rotatedTitle: string | undefined;
  let rotatedBaseUrl: string | null | undefined;
  if (body.apiKey !== undefined) {
    const health = await checkListingKey({
      apiKey: body.apiKey,
      baseUrl: body.baseUrl,
      models: body.models ?? listing.models,
    });
    if (!health.ok) throw badRequest(health.detail, undefined, 'invalid_api_key');
    rotatedTitle = listingTitleFor(health);
    rotatedBaseUrl = health.baseUrl ?? null;
  }

  const updateData: Record<string, unknown> = {};
  if (rotatedTitle !== undefined) updateData.title = rotatedTitle;
  if (rotatedBaseUrl !== undefined) updateData.baseUrl = rotatedBaseUrl;
  if (body.description !== undefined) updateData.description = body.description;
  const newCreditValueUsd = body.creditValueUsd ?? body.priceUsd;
  if (newCreditValueUsd !== undefined) updateData.priceCents = buyerPriceCents(Math.round(newCreditValueUsd * 100));
  if (body.models !== undefined) updateData.models = body.models;
  if (body.maxBuyers !== undefined) updateData.maxBuyers = body.maxBuyers;
  if (body.status !== undefined) updateData.status = body.status;
  if (body.deliverRawKey !== undefined && listing.isPool) updateData.deliverRawKey = body.deliverRawKey;
  if (body.apiKey !== undefined) {
    const encrypted = encryptSecret(body.apiKey, `listing:${listing.id}`);
    updateData.apiKeyEncrypted = JSON.stringify(encrypted);
    updateData.apiKeyPrefix = body.apiKey.length > 8 ? `••••${body.apiKey.slice(-4)}` : '••••';
  }

  const updated = await prisma.marketplaceListing.update({
    where: { id: listing.id },
    data: updateData,
  });

  await audit({
    orgId: req.org!.id,
    actorUserId: req.auth!.user.id,
    action: 'marketplace.listing.updated',
    targetType: 'listing',
    targetId: listing.id,
    ip: clientIp(req),
    // Never log the key itself: only that it was rotated.
    metadata: { ...body, apiKey: body.apiKey !== undefined ? '[rotated]' : undefined } as never,
  });

  res.json({
    listing: {
      id: updated.id,
      title: updated.title,
      priceUsd: (updated.priceCents / 100).toFixed(2),
      creditValueUsd: creditValueUsd(updated.priceCents),
      status: updated.status,
      apiKeyPrefix: updated.apiKeyPrefix,
    },
  });
});

marketplaceRouter.delete('/listings/:id', requirePermission('seller:manage'), async (req, res) => {
  const listing = await ownedListing(req, String(req.params.id));

  // Only a checkout the buyer is actively inside protects them. If we deleted
  // the listing now, a payment could still come in and we'd have no listing
  // to deliver a key from — paid-but-delivered-nothing.
  //
  // Failed attempts (no Dodo checkout was ever created) and checkouts
  // abandoned past the grace window must NOT block: nothing ever expires a
  // PENDING order, so otherwise a single aborted attempt would make the listing
  // permanently undeletable.
  const CHECKOUT_GRACE_MS = 60 * 60 * 1000;
  const inFlight = await prisma.order.count({
    where: {
      listingId: listing.id,
      status: 'PENDING',
      OR: [
        { dodoCheckoutId: { not: null }, createdAt: { gte: new Date(Date.now() - CHECKOUT_GRACE_MS) } },
        // A USDC quote is live until it expires (+ the scanner's grace period).
        { paymentMethod: PAYMENT_METHOD_USDC, cryptoExpiresAt: { gte: new Date(Date.now() - 30 * 60 * 1000) } },
      ],
    },
  });
  if (inFlight > 0) {
    throw badRequest(
      'A buyer is part-way through checkout on this listing. Give it a few minutes to complete or expire, then try again.',
      undefined,
      'pending_orders',
    );
  }

  const manualInFlight = await manualPurchasesInFlight(listing.id);
  if (manualInFlight > 0) {
    throw badRequest(
      'A buyer has confirmed a purchase of this key and may already have paid. It cannot be deleted until our team has settled that purchase.',
      undefined,
      'pending_manual_purchase',
    );
  }

  // Everything else still PENDING is abandoned or was a failed attempt. Cancel
  // it explicitly rather than letting the FK cascade quietly remove the row.
  await prisma.order.updateMany({
    where: { listingId: listing.id, status: 'PENDING' },
    data: { status: 'CANCELLED' },
  });

  // Only real money survives as a reason to keep the row: buyers hold delivered
  // keys and the payout/fee records must stay. Cancelled/failed attempts don't.
  const paidOrders = await prisma.order.count({
    where: { listingId: listing.id, status: { in: ['PAID', 'REFUNDED'] } },
  });

  if (paidOrders > 0) {
    await prisma.marketplaceListing.update({
      where: { id: listing.id },
      data: { status: 'ARCHIVED', isSold: true },
    });
    // Unsold keys in an archived pool can never be sold: retire them.
    if (listing.isPool) await prisma.poolKey.updateMany({ where: { listingId: listing.id, status: 'AVAILABLE' }, data: { status: 'REVOKED' } });

    await audit({
      orgId: req.org!.id,
      actorUserId: req.auth!.user.id,
      action: 'marketplace.listing.archived',
      targetType: 'listing',
      targetId: listing.id,
      ip: clientIp(req),
      metadata: { orderCount: paidOrders },
    });

    return res.json({ ok: true, deleted: false, archived: true, orderCount: paidOrders });
  }

  // No paid orders — remove it for real so it leaves the dashboard.
  await prisma.marketplaceListing.delete({ where: { id: listing.id } });

  await audit({
    orgId: req.org!.id,
    actorUserId: req.auth!.user.id,
    action: 'marketplace.listing.deleted',
    targetType: 'listing',
    targetId: listing.id,
    ip: clientIp(req),
  });

  res.json({ ok: true, deleted: true, archived: false, orderCount: 0 });
});

// ───────────── Buyer: Start a checkout (Dodo card or USDC on Base) ─────────────

const checkoutSchema = z.object({
  listingId: z.string().min(1),
  method: z.enum(['card', 'usdc']).default('card'),
});


marketplaceRouter.post(
  '/checkout',
  requirePermission('inference:use'),
  rateLimit({ name: 'checkout', windowSeconds: 60, max: 10, key: userKey }),
  async (req, res) => {
    const body = parse(checkoutSchema, req.body);
    if (body.method === 'usdc') {
      if (!cryptoConfigured()) {
        throw new HttpError(503, 'payment_not_configured', 'USDC payments are not configured on this server yet.');
      }
      try {
        const payment = await createCryptoCheckout({ listingId: body.listingId, buyerOrgId: req.org!.id });
        return res.status(201).json({ orderId: payment.orderId, method: 'usdc', payment });
      } catch (err) {
        if (err instanceof CheckoutRejected) throw badRequest(err.message, undefined, 'checkout_rejected');
        logger.error({ err, listingId: body.listingId }, 'usdc checkout failed');
        throw new HttpError(502, 'payment_gateway_error', 'Could not start a USDC checkout. Please try again.');
      }
    }
    if (!dodoConfigured()) {
      throw new HttpError(503, 'payment_not_configured', 'Payments are not configured on this server yet.');
    }
    try {
      const result = await createDodoCheckout({
        listingId: body.listingId,
        buyerOrgId: req.org!.id,
        buyer: { email: req.auth!.user.email, name: req.auth!.user.name },
      });
      res.status(201).json({ ...result, method: 'card' });
    } catch (err) {
      if (err instanceof CheckoutRejected) throw badRequest(err.message, undefined, 'checkout_rejected');
      logger.error({ err, listingId: body.listingId }, 'dodo checkout failed');
      throw new HttpError(502, 'payment_gateway_error', 'Could not start checkout with Dodo Payments. Please try again.');
    }
  },
);

// Buyer came back from Dodo (or is waiting on a USDC transfer): confirm with
// the payment rail directly instead of waiting for the webhook / worker. Only
// the buyer org that owns the order may trigger it.
const syncSchema = z.object({ txHash: z.string().trim().max(100).optional() });

marketplaceRouter.post(
  '/orders/:id/sync',
  rateLimit({ name: 'order-sync', windowSeconds: 60, max: 30, key: userKey }),
  async (req, res) => {
    const body = parse(syncSchema, req.body ?? {});
    const order = await prisma.order.findFirst({
      where: { id: String(req.params.id), buyerOrgId: req.org!.id },
      select: { id: true, paymentMethod: true },
    });
    if (!order) throw notFound('Order not found');
    let paymentMessage: string | undefined;
    if (order.paymentMethod === PAYMENT_METHOD_USDC) {
      try {
        paymentMessage = (await syncCryptoOrder(order.id, body.txHash || undefined)).message;
      } catch (err) {
        logger.warn({ err, orderId: order.id }, 'usdc order sync failed');
        paymentMessage = 'Could not reach the blockchain right now. Try again in a moment.';
      }
    } else if (order.paymentMethod !== 'manual' && dodoConfigured()) {
      try {
        await syncDodoOrder(order.id);
      } catch (err) {
        logger.warn({ err, orderId: order.id }, 'dodo order sync failed');
      }
    }
    const fresh = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { listing: { select: { id: true, title: true } } },
    });
    res.json({
      id: fresh.id,
      status: fresh.status,
      listingId: fresh.listing.id,
      listingTitle: fresh.listing.title,
      amountUsd: (fresh.amountCents / 100).toFixed(2),
      apiKeyDelivered: Boolean(fresh.apiKeyDelivered),
      paymentMethod: fresh.paymentMethod,
      payment: cryptoPaymentInstructions(fresh),
      paymentMessage,
    });
  },
);

// ───────────── Buyer/Seller: Orders ─────────────

marketplaceRouter.get('/orders', async (req, res) => {
  const orders = await prisma.order.findMany({
    // Order-No. (manual) purchases are listed by /api/purchases instead.
    where: { buyerOrgId: req.org!.id, paymentMethod: { not: 'manual' } },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: {
      listing: {
        select: { id: true, title: true, priceCents: true, currency: true, apiKeyPrefix: true },
      },
    },
  });
  res.json({
    data: orders.map((o) => ({
      id: o.id,
      listingTitle: o.listing.title,
      listingPrefix: o.listing.apiKeyPrefix,
      amountUsd: (o.amountCents / 100).toFixed(2),
      status: o.status,
      paymentMethod: o.paymentMethod,
      payment: cryptoPaymentInstructions(o),
      apiKeyDelivered: o.apiKeyDelivered ? 'delivered' : null,
      apiKeyDeliveredAt: o.apiKeyDeliveredAt,
      createdAt: o.createdAt,
    })),
  });
});

// ───────────── Buyer: Reveal purchased API key (only after payment) ─────────────
// The key is never returned by any public or listing endpoint. It is only
// released here, to the buyer org that owns a PAID order.

marketplaceRouter.get('/orders/:id/api-key', async (req, res) => {
  const order = await prisma.order.findFirst({
    where: { id: String(req.params.id), buyerOrgId: req.org!.id },
    include: {
      listing: {
        select: {
          id: true,
          title: true,
          apiKeyPrefix: true,
          isPool: true,
          sellerOrg: { select: sellerOrgSelect },
        },
      },
    },
  });
  if (!order) throw notFound('Order not found');
  if (order.status !== 'PAID') {
    throw badRequest('API key is only available after payment succeeds');
  }
  const deliveredKey = openOrderKey(order.id, order.apiKeyDelivered);
  if (!deliveredKey) {
    throw badRequest('API key has not been delivered for this order yet');
  }

  res.json({
    orderId: order.id,
    listingId: order.listing.id,
    listingTitle: order.listing.title,
    seller: sellerDisplayName(order.listing.sellerOrg),
    apiKeyPrefix: order.listing.apiKeyPrefix,
    // A verified provider's real key; for any other seller, never the raw key,
    // only a key that works in the AI Playground.
    ...(buyerGetsRealKey(order.listing.sellerOrg)
      ? { apiKey: deliveredKey, playgroundKey: playgroundKeyFor(order.id), playgroundOnly: false }
      : { apiKey: playgroundKeyFor(order.id), playgroundKey: playgroundKeyFor(order.id), playgroundOnly: true }),
    deliveredAt: order.apiKeyDeliveredAt,
  });
});

// ───────────── Seller: My listings ─────────────

marketplaceRouter.get('/my-listings', async (req, res) => {
  const listings = await prisma.marketplaceListing.findMany({
    where: { sellerOrgId: req.org!.id },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: {
      _count: { select: { orders: true } },
      sellerOrg: { select: sellerOrgSelect },
    },
  });
  const left = await poolKeysLeft(listings.filter((l) => l.isPool).map((l) => l.id));
  res.json({
    data: listings.map((l) => ({
      id: l.id,
      title: l.title,
      isPool: l.isPool,
      keysLeft: l.isPool ? (left.get(l.id) ?? 0) : null,
      priceUsd: (l.priceCents / 100).toFixed(2),
      creditValueUsd: creditValueUsd(l.priceCents),
      status: displayStatus(l),
      isSold: isListingSold(l),
      buyerCount: l.buyerCount,
      maxBuyers: l.maxBuyers,
      orderCount: l._count.orders,
      createdAt: l.createdAt,
      sellerName: sellerDisplayName(l.sellerOrg),
    })),
  });
});

// Owner-only detail for the manage page. Returns everything the seller may
// see (including description/models/orderCount) but never the ciphertext —
// and 404s for listings belonging to another org.
marketplaceRouter.get('/my-listings/:id', async (req, res) => {
  const listing = await prisma.marketplaceListing.findFirst({
    where: { id: String(req.params.id), sellerOrgId: req.org!.id },
    include: { _count: { select: { orders: true } } },
  });
  if (!listing) throw notFound('Listing not found');

  const { _count, ...rest } = listing;
  res.json({
    listing: {
      ...rest,
      priceUsd: (listing.priceCents / 100).toFixed(2),
      creditValueUsd: creditValueUsd(listing.priceCents),
      apiKeyEncrypted: undefined,
      orderCount: _count.orders,
      isSoldOut: isListingSold(listing),
      status: displayStatus(listing),
      isSold: isListingSold(listing),
    },
  });
});

// ───────────── Seller: Keys that have been bought ─────────────

/** The seller's listings that a buyer has paid for, with the sale details. */
marketplaceRouter.get('/my-sold-keys', requirePermission('seller:view'), async (req, res) => {
  const listings = await prisma.marketplaceListing.findMany({
    where: { sellerOrgId: req.org!.id, orders: { some: { status: 'PAID' } } },
    orderBy: { updatedAt: 'desc' },
    take: 100,
    select: {
      id: true,
      title: true,
      apiKeyPrefix: true,
      orders: {
        where: { status: 'PAID' },
        orderBy: { apiKeyDeliveredAt: 'desc' },
        select: { id: true, amountCents: true, sellerEarningCents: true, paymentMethod: true, apiKeyDeliveredAt: true, createdAt: true },
      },
    },
  });
  res.json({
    data: listings.map((l) => {
      const sale = l.orders[0]!;
      return {
        listingId: l.id,
        title: l.title,
        apiKeyPrefix: l.apiKeyPrefix,
        soldAt: sale.apiKeyDeliveredAt ?? sale.createdAt,
        amountUsd: (sale.amountCents / 100).toFixed(2),
        sellerEarningUsd: (sale.sellerEarningCents / 100).toFixed(2),
        paymentMethod: sale.paymentMethod,
        salesCount: l.orders.length,
      };
    }),
  });
});

/** Reveal the seller's own key for one of their listings (owner org only). */
marketplaceRouter.get(
  '/my-listings/:id/api-key',
  requirePermission('seller:manage'),
  rateLimit({ name: 'seller-key-reveal', windowSeconds: 60, max: 20, key: userKey }),
  async (req, res) => {
    const listing = await prisma.marketplaceListing.findFirst({
      where: { id: String(req.params.id), sellerOrgId: req.org!.id },
      select: { id: true, apiKeyEncrypted: true, isPool: true },
    });
    if (!listing) throw notFound('Listing not found');
    if (listing.isPool) throw badRequest('A key pool has many keys; see its inventory.', undefined, 'pool_listing');
    let apiKey: string;
    try {
      apiKey = decryptSecret(JSON.parse(listing.apiKeyEncrypted), `listing:${listing.id}`);
    } catch (err) {
      logger.error({ err, listingId: listing.id }, 'failed to decrypt seller API key for reveal');
      throw new HttpError(500, 'key_unreadable', 'This API key could not be decrypted.');
    }
    await audit({
      orgId: req.org!.id,
      actorUserId: req.auth!.user.id,
      action: 'marketplace.listing.key_revealed',
      targetType: 'listing',
      targetId: listing.id,
      ip: clientIp(req),
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ listingId: listing.id, apiKey });
  },
);

// ───────────── Verified providers: key pools ─────────────
//
// An AI company the ApiTradeX team has verified (Organization.verifiedProvider)
// can list a pool of its own keys. Each sale takes the next unused key, so
// every buyer gets a different key. Delivery happens in deliverOrder.

// Every key is checked live, so a batch is kept small enough to finish in about a minute.
const POOL_BATCH_MAX = 200;
const poolKeysField = z
  .array(z.string().trim().min(8, 'A key is too short').max(500, 'A key is too long'))
  .min(1, 'Add at least one key')
  .max(POOL_BATCH_MAX, `Add at most ${POOL_BATCH_MAX} keys at a time`);

async function requireVerifiedProvider(req: Request) {
  const org = await prisma.organization.findUnique({ where: { id: req.org!.id }, select: { verifiedProvider: true } });
  if (!org?.verifiedProvider) {
    throw forbidden('Key pools are for verified providers. Contact the ApiTradeX team to get your company verified.', 'not_verified_provider');
  }
}

const poolKeyHash = (key: string) => hmacHex(env.API_KEY_PEPPER, `poolkey:${key}`);

/** Keys checked live at the same time, and how long one upload may spend checking. */
const POOL_CHECK_CONCURRENCY = 10;
const POOL_CHECK_BUDGET_MS = 60_000;

type InvalidPoolKey = { hint: string; reason: string };

/**
 * Clean a batch of keys: drop duplicates (in the batch and already stored),
 * then check every remaining key live with the provider. Keys that fail are
 * left out and reported back; the rest must all reach one provider. The
 * first key that passes fixes the provider (unless the pool already has
 * one), so later keys need only one probe each.
 */
async function preparePoolKeys(raw: string[], opts: { baseUrl?: string; models: string[]; expectBaseUrl?: string | null }) {
  const unique = [...new Set(raw.map((k) => k.trim()))];
  const spaced = unique.find((k) => /\s/.test(k));
  if (spaced) throw badRequest(`A key contains spaces (…${spaced.slice(-4)}). Put one key per line.`, undefined, 'invalid_key_format');

  const hashed = unique.map((key) => ({ key, hash: poolKeyHash(key) }));
  const existing = await prisma.poolKey.findMany({ where: { keyHash: { in: hashed.map((h) => h.hash) } }, select: { keyHash: true } });
  const taken = new Set(existing.map((e) => e.keyHash));
  const candidates = hashed.filter((h) => !taken.has(h.hash));
  const duplicates = raw.length - candidates.length;
  const invalid: InvalidPoolKey[] = [];
  let unchecked = 0;
  if (!candidates.length) return { fresh: candidates, duplicates, invalid, unchecked, health: null };

  let health: Awaited<ReturnType<typeof checkListingKey>> | null = null;
  let providerBase: string | undefined = opts.baseUrl ?? opts.expectBaseUrl ?? undefined;
  const fresh: typeof candidates = [];
  const started = Date.now();

  for (let i = 0; i < candidates.length; i += POOL_CHECK_CONCURRENCY) {
    if (Date.now() - started > POOL_CHECK_BUDGET_MS) {
      unchecked = candidates.length - i;
      break;
    }
    const chunk = candidates.slice(i, i + POOL_CHECK_CONCURRENCY);
    const base = providerBase;
    const results = await Promise.all(chunk.map((c) => checkListingKey({ apiKey: c.key, baseUrl: base, models: opts.models })));
    chunk.forEach((c, j) => {
      const r = results[j]!;
      if (!r.ok) {
        invalid.push({ hint: c.key.slice(-4), reason: r.detail });
        return;
      }
      if (!providerBase) providerBase = r.baseUrl ?? undefined;
      if (r.baseUrl !== providerBase) {
        invalid.push({ hint: c.key.slice(-4), reason: 'This key is for a different provider than the other keys in this pool.' });
        return;
      }
      health ??= r;
      fresh.push(c);
    });
  }

  if (!fresh.length) {
    const first = invalid[0];
    const why = first ? ` Key …${first.hint}: ${first.reason}` : '';
    throw badRequest(
      unchecked
        ? `None of the checked keys passed, and ${unchecked} could not be checked in time.${why}`
        : `None of these ${candidates.length} key${candidates.length === 1 ? '' : 's'} passed the live check.${why}`,
      { invalid: invalid.slice(0, 100) },
      'invalid_api_key',
    );
  }
  return { fresh, duplicates, invalid, unchecked, health: health as Awaited<ReturnType<typeof checkListingKey>> | null };
}

function poolKeyRows(listingId: string, fresh: Array<{ key: string; hash: string }>) {
  return fresh.map(({ key, hash }) => ({
    listingId,
    keyEncrypted: JSON.stringify(encryptSecret(key, `pool:${listingId}`)),
    keyHint: key.slice(-4),
    keyHash: hash,
  }));
}

const PROVIDER_REQUESTED = 'marketplace.provider.requested';

/** When this organization last asked to be verified, if it is still waiting. */
async function lastProviderRequest(orgId: string): Promise<Date | null> {
  const row = await prisma.auditLog.findFirst({
    where: { orgId, action: PROVIDER_REQUESTED },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return row?.createdAt ?? null;
}

marketplaceRouter.get('/provider-status', async (req, res) => {
  const org = await prisma.organization.findUnique({ where: { id: req.org!.id }, select: { verifiedProvider: true } });
  const verifiedProvider = Boolean(org?.verifiedProvider);
  const requestedAt = verifiedProvider ? null : await lastProviderRequest(req.org!.id);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ verifiedProvider, requestedAt, poolBatchMax: POOL_BATCH_MAX });
});

/**
 * Ask to unlock key pools. Every platform admin gets a message in
 * /admin/messages with who is asking; an admin then talks to them there (or
 * by email), checks they own the keys, and grants the badge by hand in
 * /admin/providers. One request per organization per day.
 */
marketplaceRouter.post(
  '/provider-request',
  requirePermission('seller:manage'),
  rateLimit({ name: 'provider-request', windowSeconds: 3600, max: 5, key: userKey }),
  async (req, res) => {
    const body = parse(
      z.object({
        company: z.string().trim().max(200).optional(),
        website: z.string().trim().max(300).optional(),
        note: z.string().trim().max(1000).optional(),
      }),
      req.body ?? {},
    );
    const orgId = req.org!.id;
    const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, slug: true, verifiedProvider: true } });
    if (!org) throw notFound('Organization not found');
    if (org.verifiedProvider) throw badRequest('Your organization is already a verified provider.', undefined, 'already_verified');

    const last = await lastProviderRequest(orgId);
    if (last && Date.now() - last.getTime() < 24 * 3600_000) {
      res.json({ requestedAt: last, alreadyRequested: true });
      return;
    }

    const user = req.auth!.user;
    const lines = [
      `🔒 Key pool access request`,
      `From: ${user.name ? `${user.name} <${user.email}>` : user.email}`,
      `Organization: ${org.name} (${org.slug})`,
      body.company ? `Company: ${body.company}` : null,
      body.website ? `Website: ${body.website}` : null,
      body.note ? `Note: ${body.note}` : null,
      ``,
      `Reply here or email them to verify they own the keys, then grant the badge in /admin/providers.`,
    ].filter((l) => l !== null);
    const notified = await messageAllAdmins(user.id, lines.join('\n'));

    await audit({
      orgId,
      actorUserId: user.id,
      action: PROVIDER_REQUESTED,
      targetType: 'organization',
      targetId: orgId,
      ip: clientIp(req),
      metadata: { company: body.company ?? null, website: body.website ?? null, note: body.note ?? null, adminsNotified: notified },
    });
    res.status(201).json({ requestedAt: new Date(), alreadyRequested: false });
  },
);

const poolListingSchema = z.object({
  description: z.string().trim().max(1000).optional(),
  creditValueUsd: creditValueField,
  keys: poolKeysField,
  baseUrl: optionalBaseUrl,
  models: z.array(z.string().min(1).max(200)).default([]),
  deliverRawKey: z.boolean().default(false),
});

marketplaceRouter.post(
  '/pool-listings',
  requirePermission('seller:manage'),
  rateLimit({ name: 'pool-create', windowSeconds: 3600, max: 10, key: userKey }),
  async (req, res) => {
    const body = parse(poolListingSchema, req.body);
    await requireVerifiedProvider(req);
    const orgId = req.org!.id;
    const { fresh, duplicates, invalid, unchecked, health } = await preparePoolKeys(body.keys, { baseUrl: body.baseUrl, models: body.models });
    if (!fresh.length || !health) throw badRequest('All of these keys are already listed.', undefined, 'duplicate_keys');

    const amountCents = buyerPriceCents(Math.round(body.creditValueUsd * 100));
    const title = listingTitleFor(health);
    const { listing, added } = await prisma.$transaction(async (tx) => {
      const created = await tx.marketplaceListing.create({
        data: {
          sellerOrgId: orgId,
          title,
          description: body.description,
          priceCents: amountCents,
          currency: 'usd',
          apiKeyEncrypted: '',
          apiKeyPrefix: null,
          baseUrl: health.baseUrl ?? null,
          models: body.models,
          status: 'ACTIVE',
          isPool: true,
          deliverRawKey: body.deliverRawKey,
        },
      });
      const r = await tx.poolKey.createMany({ data: poolKeyRows(created.id, fresh), skipDuplicates: true });
      return { listing: created, added: r.count };
    });

    await audit({
      orgId,
      actorUserId: req.auth!.user.id,
      action: 'marketplace.pool.created',
      targetType: 'listing',
      targetId: listing.id,
      ip: clientIp(req),
      metadata: { title, keysAdded: added, duplicates, invalid: invalid.length, unchecked, priceUsd: (amountCents / 100).toFixed(2), deliverRawKey: body.deliverRawKey },
    });
    res.status(201).json({
      listing: { id: listing.id, title: listing.title, priceUsd: (listing.priceCents / 100).toFixed(2), creditValueUsd: creditValueUsd(listing.priceCents), status: listing.status },
      added,
      duplicates,
      invalid,
      unchecked,
    });
  },
);

async function ownedPool(req: Request) {
  const listing = await ownedListing(req, String(req.params.id));
  if (!listing.isPool) throw badRequest('This listing is not a key pool.', undefined, 'not_pool');
  return listing;
}

marketplaceRouter.get('/listings/:id/pool-keys', requirePermission('seller:view'), async (req, res) => {
  const listing = await ownedPool(req);
  const [counts, keys] = await Promise.all([
    prisma.poolKey.groupBy({ by: ['status'], where: { listingId: listing.id }, _count: { _all: true } }),
    prisma.poolKey.findMany({
      where: { listingId: listing.id },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 300,
      select: { id: true, keyHint: true, status: true, assignedAt: true, createdAt: true },
    }),
  ]);
  const count = (st: string) => counts.find((c) => c.status === st)?._count._all ?? 0;
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    counts: { available: count('AVAILABLE'), assigned: count('ASSIGNED'), revoked: count('REVOKED') },
    deliverRawKey: listing.deliverRawKey,
    keys,
  });
});

marketplaceRouter.post(
  '/listings/:id/pool-keys',
  requirePermission('seller:manage'),
  rateLimit({ name: 'pool-add', windowSeconds: 3600, max: 30, key: userKey }),
  async (req, res) => {
    const body = parse(z.object({ keys: poolKeysField }), req.body);
    await requireVerifiedProvider(req);
    const listing = await ownedPool(req);
    if (listing.status === 'ARCHIVED') throw badRequest('This listing is archived.', undefined, 'listing_archived');
    const { fresh, duplicates, invalid, unchecked } = await preparePoolKeys(body.keys, { baseUrl: listing.baseUrl ?? undefined, models: listing.models, expectBaseUrl: listing.baseUrl });
    const added = fresh.length ? (await prisma.poolKey.createMany({ data: poolKeyRows(listing.id, fresh), skipDuplicates: true })).count : 0;
    // Restocked: back on sale.
    if (added > 0 && listing.isSold) await prisma.marketplaceListing.update({ where: { id: listing.id }, data: { isSold: false } });
    await audit({
      orgId: req.org!.id,
      actorUserId: req.auth!.user.id,
      action: 'marketplace.pool.keys_added',
      targetType: 'listing',
      targetId: listing.id,
      ip: clientIp(req),
      metadata: { added, duplicates, invalid: invalid.length, unchecked },
    });
    res.json({ added, duplicates, invalid, unchecked });
  },
);

marketplaceRouter.post('/listings/:id/pool-keys/:keyId/revoke', requirePermission('seller:manage'), async (req, res) => {
  const listing = await ownedPool(req);
  const { count } = await prisma.poolKey.updateMany({
    where: { id: String(req.params.keyId), listingId: listing.id, status: 'AVAILABLE' },
    data: { status: 'REVOKED' },
  });
  if (count === 0) throw badRequest('Only unsold keys can be removed.', undefined, 'not_available');
  const left = await prisma.poolKey.count({ where: { listingId: listing.id, status: 'AVAILABLE' } });
  if (left === 0) await prisma.marketplaceListing.update({ where: { id: listing.id }, data: { isSold: true } });
  await audit({
    orgId: req.org!.id,
    actorUserId: req.auth!.user.id,
    action: 'marketplace.pool.key_revoked',
    targetType: 'listing',
    targetId: listing.id,
    ip: clientIp(req),
    metadata: { keyId: String(req.params.keyId) },
  });
  res.json({ ok: true, keysLeft: left });
});

// ───────────── Seller: Payout summary ─────────────

export const MIN_PAYOUT_USD = 25;

/** Date of the next weekly settlement run (every Friday, UTC). */
function nextWeeklyPayoutDate(): Date {
  const now = new Date();
  const daysUntilFriday = (5 - now.getUTCDay() + 7) % 7;
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysUntilFriday));
  return next;
}

marketplaceRouter.get('/payout-summary', requirePermission('seller:view'), async (req, res) => {
  const orgId = req.org!.id;
  const sevenDaysAgo = new Date(Date.now() - 7 * 86_400_000);

  const [org, pending, paid, last7, inference, inference7] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: orgId },
      select: { sellerBalanceMicros: true },
    }),
    prisma.payout.aggregate({
      where: { orgId, status: { in: ['REQUESTED', 'PROCESSING'] } },
      _sum: { amountMicros: true },
      _count: { _all: true },
    }),
    prisma.order.aggregate({
      where: { listing: { sellerOrgId: orgId }, status: 'PAID' },
      _sum: { sellerEarningCents: true, amountCents: true },
      _count: { _all: true },
    }),
    prisma.order.aggregate({
      where: { listing: { sellerOrgId: orgId }, status: 'PAID', createdAt: { gte: sevenDaysAgo } },
      _sum: { sellerEarningCents: true },
      _count: { _all: true },
    }),
    // Earnings from serving inference on the seller's own hardware.
    prisma.inferenceRequest.aggregate({
      where: { sellerOrgId: orgId, status: 'SUCCESS' },
      _sum: { sellerEarningMicros: true },
      _count: { _all: true },
    }),
    prisma.inferenceRequest.aggregate({
      where: { sellerOrgId: orgId, status: 'SUCCESS', createdAt: { gte: sevenDaysAgo } },
      _sum: { sellerEarningMicros: true },
      _count: { _all: true },
    }),
  ]);
  const keySales = (paid._sum.sellerEarningCents ?? 0) / 100;
  const keySales7 = (last7._sum.sellerEarningCents ?? 0) / 100;

  res.json({
    availableBalanceUsd: microsToUsd(org.sellerBalanceMicros),
    pendingPayoutUsd: microsToUsd(pending._sum.amountMicros),
    pendingPayoutCount: pending._count._all,
    lifetimeEarningsUsd: keySales + microsToUsd(inference._sum.sellerEarningMicros),
    inferenceEarningsUsd: microsToUsd(inference._sum.sellerEarningMicros),
    inferenceRequestCount: inference._count._all,
    keySalesEarningsUsd: keySales,
    grossSalesUsd: (paid._sum.amountCents ?? 0) / 100,
    paidSalesCount: paid._count._all,
    last7DaysEarningsUsd: keySales7 + microsToUsd(inference7._sum.sellerEarningMicros),
    last7DaysSalesCount: last7._count._all,
    last7DaysInferenceRequests: inference7._count._all,
    minPayoutUsd: MIN_PAYOUT_USD,
    schedule: 'weekly',
    payoutDay: 'Friday',
    nextPayoutDate: nextWeeklyPayoutDate().toISOString(),
    // No automated on-chain disbursement provider is wired up yet: payouts are
    // recorded and funds reserved, then settled manually in the weekly batch.
    payoutProviderConfigured: false,
  });
});

// ───────────── Seller: Crypto payout account ─────────────

// Per-network address format checks. These validate shape only — ownership is
// proven during the manual ops review before a verified payout account is
// allowed to receive funds, so accepting a well-formed-but-wrong address is
// caught downstream rather than silently paid.
const WALLET_PATTERNS = {
  [PayoutNetwork.ETHEREUM]: /^0x[a-fA-F0-9]{40}$/,
  [PayoutNetwork.POLYGON]: /^0x[a-fA-F0-9]{40}$/,
  [PayoutNetwork.ARBITRUM]: /^0x[a-fA-F0-9]{40}$/,
  [PayoutNetwork.SOLANA]: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  [PayoutNetwork.BITCOIN]: /^(bc1[02-9ac-hj-np-z]{11,71}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/,
} as const satisfies Record<PayoutNetwork, RegExp>;

const payoutAccountSchema = z
  .object({
    walletAddress: z.string().trim().min(8).max(100),
    network: z.nativeEnum(PayoutNetwork).default(PayoutNetwork.ETHEREUM),
  })
  .superRefine((value, ctx) => {
    const pattern = WALLET_PATTERNS[value.network];
    if (!pattern.test(value.walletAddress)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['walletAddress'],
        message: `That doesn't look like a valid ${value.network} wallet address`,
      });
    }
  });

marketplaceRouter.get('/payout-account', requirePermission('seller:view'), async (req, res) => {
  const account = await prisma.cryptoPayoutAccount.findUnique({
    where: { orgId: req.org!.id },
  });
  res.json({ account: account ? { ...account, walletAddress: `••••${account.walletAddress.slice(-4)}` } : null });
});

marketplaceRouter.post('/payout-account', requirePermission('seller:manage'), async (req, res) => {
  const body = parse(payoutAccountSchema, req.body);

  const user = req.auth?.user;
  const account = await prisma.cryptoPayoutAccount.upsert({
    where: { orgId: req.org!.id },
    update: {
      walletAddress: body.walletAddress,
      network: body.network,
      isVerified: false,
      userId: user?.id,
      name: user?.name,
      email: user?.email,
    },
    create: {
      orgId: req.org!.id,
      walletAddress: body.walletAddress,
      network: body.network,
      userId: user?.id,
      name: user?.name,
      email: user?.email,
    },
  });

  await audit({
    orgId: req.org!.id,
    actorUserId: req.auth!.user.id,
    action: 'marketplace.payout_account.updated',
    targetType: 'payout_account',
    targetId: account.id,
    ip: clientIp(req),
    metadata: { network: body.network },
  });

  res.json({ account: { ...account, walletAddress: `••••${account.walletAddress.slice(-4)}` } });
});

// ───────────── Seller: Orders of their listings ─────────────

marketplaceRouter.get('/seller-orders', async (req, res) => {
  const orders = await prisma.order.findMany({
    where: { listing: { sellerOrgId: req.org!.id } },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: {
      listing: { select: { id: true, title: true } },
      buyerOrg: { select: { id: true, name: true, slug: true } },
    },
  });
  res.json({
    data: orders.map((o) => ({
      id: o.id,
      listingId: o.listing.id,
      listingTitle: o.listing.title,
      buyerOrg: o.buyerOrg.name,
      amountUsd: (o.amountCents / 100).toFixed(2),
      sellerEarningUsd: (o.sellerEarningCents / 100).toFixed(2),
      status: o.status,
      apiKeyDelivered: o.apiKeyDelivered ? 'delivered' : null,
      createdAt: o.createdAt,
    })),
  });
});

// ───────────── End of marketplace routes ─────────────

// ───────────── Dodo webhook (mounted before JSON parsing — needs the raw body) ─────────────

export const dodoWebhookRouter = Router();
dodoWebhookRouter.post('/', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  if (!env.DODO_PAYMENTS_WEBHOOK_KEY) {
    return res.status(404).json({ error: { code: 'not_found', message: 'Dodo Payments is not enabled' } });
  }
  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  const ok = verifyDodoSignature(
    raw,
    {
      id: req.get('webhook-id'),
      timestamp: req.get('webhook-timestamp'),
      signature: req.get('webhook-signature'),
    },
    env.DODO_PAYMENTS_WEBHOOK_KEY,
  );
  if (!ok) return res.status(401).json({ error: { code: 'invalid_signature', message: 'Invalid signature' } });

  try {
    await handleDodoWebhook(JSON.parse(raw));
    res.json({ received: true });
  } catch (err) {
    // 5xx makes Dodo retry; every handler path is idempotent.
    logger.error({ err, webhookId: req.get('webhook-id') }, 'dodo webhook handling failed');
    res.status(500).json({ error: { code: 'internal_error', message: 'Webhook handling failed' } });
  }
});
