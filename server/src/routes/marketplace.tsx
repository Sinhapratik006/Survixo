/**
 * Seller payout details, and the Dodo webhook for card top-ups.
 *
 * API key resale was permanently removed: every other /api/marketplace path
 * answers 410 (see keyResaleGone). These routes keep their old addresses
 * because the webhook URL is registered with Dodo.
 *
 *   GET    /api/marketplace/payout-summary    - Balance, earnings and next payout date
 *   GET    /api/marketplace/payout-account    - Seller's crypto wallet
 *   POST   /api/marketplace/payout-account    - Set seller's crypto wallet
 *   POST   /api/marketplace/webhooks/dodo     - Dodo webhook (signature-verified, raw body)
 */

import express, { Router } from 'express';
import { z } from 'zod';
import { PayoutNetwork } from '@prisma/client';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { parse } from '../middleware/error.js';
import { keyResaleGone } from '../middleware/gone.js';
import { requireOrg, requirePermission } from '../middleware/org.js';
import { handleDodoWebhook, verifyDodoSignature } from '../services/dodoPayments.js';
import { logger } from '../lib/logger.js';
import { audit } from '../services/audit.js';
import { clientIp } from '../services/sessions.js';
import { microsToUsd } from '../lib/money.js';

export const marketplaceRouter = Router();

// ───────────── Seller: Payout summary ─────────────

const MIN_PAYOUT_USD = 25;

/** Date of the next weekly settlement run (every Friday, UTC). */
function nextWeeklyPayoutDate(): Date {
  const now = new Date();
  const daysUntilFriday = (5 - now.getUTCDay() + 7) % 7;
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysUntilFriday));
  return next;
}

marketplaceRouter.get('/payout-summary', requireOrg(), requirePermission('seller:view'), async (req, res) => {
  const orgId = req.org!.id;
  const sevenDaysAgo = new Date(Date.now() - 7 * 86_400_000);

  const [org, pending, inference, inference7] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: orgId },
      select: { sellerBalanceMicros: true },
    }),
    prisma.payout.aggregate({
      where: { orgId, status: { in: ['REQUESTED', 'PROCESSING'] } },
      _sum: { amountMicros: true },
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
  res.json({
    availableBalanceUsd: microsToUsd(org.sellerBalanceMicros),
    pendingPayoutUsd: microsToUsd(pending._sum.amountMicros),
    pendingPayoutCount: pending._count._all,
    lifetimeEarningsUsd: microsToUsd(inference._sum.sellerEarningMicros),
    inferenceRequestCount: inference._count._all,
    last7DaysEarningsUsd: microsToUsd(inference7._sum.sellerEarningMicros),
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

marketplaceRouter.get('/payout-account', requireOrg(), requirePermission('seller:view'), async (req, res) => {
  const account = await prisma.cryptoPayoutAccount.findUnique({
    where: { orgId: req.org!.id },
  });
  res.json({ account: account ? { ...account, walletAddress: `••••${account.walletAddress.slice(-4)}` } : null });
});

marketplaceRouter.post('/payout-account', requireOrg(), requirePermission('seller:manage'), async (req, res) => {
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

// Listings, checkout, orders, key pools: gone.
marketplaceRouter.use(keyResaleGone);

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
