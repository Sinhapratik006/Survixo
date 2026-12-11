/**
 * Purchased API keys are used through the AI Playground only.
 *
 * A buyer never receives the seller's raw key. They get a playground key
 * (`atx_pk_<orderId>_<signature>`): an HMAC over the order id with the server's
 * pepper, so it can't be forged or guessed. It works only in the Playground,
 * for a signed-in member of the organization that bought it, and only while
 * the order is paid. The server then calls the provider with the seller's key,
 * which never leaves the server.
 */
import { createHmac } from 'node:crypto';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { store } from '../lib/store.js';
import { safeEqual } from '../security/crypto.js';
import { openOrderKey } from './orderFulfilment.js';
import { checkListingKey } from './listingKeyHealth.js';
import { getByokProvider, openAiCompatibleAt, type ByokProvider } from './byok/providers.js';

const PREFIX = 'atx_pk_';
const TOKEN = /^atx_pk_([a-z0-9]{10,40})_([A-Za-z0-9_-]{32})$/;

function signature(orderId: string): string {
  return createHmac('sha256', env.API_KEY_PEPPER).update(`playground:${orderId}`).digest('base64url').slice(0, 32);
}

/** The playground key shown to the buyer for a paid order. */
export function playgroundKeyFor(orderId: string): string {
  return `${PREFIX}${orderId}_${signature(orderId)}`;
}

/**
 * Whether a buyer receives the seller's real key. Only a verified provider's
 * keys are handed over; every other seller's key stays on the server and the
 * buyer gets a playground key instead.
 */
export function buyerGetsRealKey(sellerOrg: { verifiedProvider?: boolean | null } | null | undefined): boolean {
  return Boolean(sellerOrg?.verifiedProvider);
}

export function looksLikePlaygroundKey(value: string): boolean {
  return TOKEN.test(value.trim());
}

/** Listing title ("OpenAI API Key") → the playground adapter for that provider. */
const TITLE_PROVIDER: Record<string, string> = {
  OpenAI: 'openai',
  Anthropic: 'anthropic',
  Google: 'gemini',
  'Google Gemini': 'gemini',
  Groq: 'groq',
  DeepSeek: 'deepseek',
  Mistral: 'mistral',
  xAI: 'xai',
  OpenRouter: 'openrouter',
};

export interface PurchasedAccess {
  orderId: string;
  label: string;
  apiKey: string;
  adapter: ByokProvider;
}

export class PlaygroundKeyError extends Error {
  constructor(public code: 'invalid_playground_key' | 'not_available' | 'provider_unknown', message: string) {
    super(message);
  }
}

async function adapterFor(orderId: string, title: string, apiKey: string, savedBaseUrl: string | null): Promise<ByokProvider> {
  const known = TITLE_PROVIDER[title.replace(/ API Key$/, '').trim()];
  const byok = known ? getByokProvider(known) : undefined;
  if (byok) return byok;

  // Other providers: the address the key was verified against when it was listed.
  if (savedBaseUrl) return openAiCompatibleAt(savedBaseUrl, title);

  // Listings from before that address was saved: find which OpenAI-compatible
  // API the key belongs to once, then remember it (recognised by prefix where possible).
  const cacheKey = `purchased-baseurl:${orderId}`;
  let baseUrl = await store.get(cacheKey);
  if (!baseUrl) {
    const health = await checkListingKey({ apiKey });
    if (!health.ok || !health.baseUrl) {
      throw new PlaygroundKeyError('provider_unknown', 'We could not reach the provider for this key right now. Try again later.');
    }
    baseUrl = health.baseUrl;
    await store.set(cacheKey, baseUrl, 7 * 86_400);
  }
  return openAiCompatibleAt(baseUrl, title);
}

/** Organizations the user belongs to: a purchase made by any of them is theirs to use. */
async function userOrgIds(userId: string): Promise<string[]> {
  const rows = await prisma.membership.findMany({ where: { userId }, select: { orgId: true } });
  return rows.map((r) => r.orgId);
}

/** Resolve a playground key for this user, or throw PlaygroundKeyError. */
export async function resolvePlaygroundKey(token: string, userId: string): Promise<PurchasedAccess> {
  const m = TOKEN.exec(token.trim());
  if (!m || !safeEqual(m[2]!, signature(m[1]!))) {
    throw new PlaygroundKeyError('invalid_playground_key', 'This is not a valid ApiTradeX playground key.');
  }
  const orderId = m[1]!;
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, status: true, buyerOrgId: true, apiKeyDelivered: true, listing: { select: { title: true, baseUrl: true } } },
  });
  // Same answer whether the order is someone else's or missing: never confirm another buyer's purchase exists.
  if (!order || !(await userOrgIds(userId)).includes(order.buyerOrgId)) {
    throw new PlaygroundKeyError('invalid_playground_key', 'This playground key does not belong to your account.');
  }
  const apiKey = order.status === 'PAID' ? openOrderKey(order.id, order.apiKeyDelivered) : null;
  if (!apiKey) throw new PlaygroundKeyError('not_available', 'This purchase is not paid, or its key is not available any more.');
  return { orderId: order.id, label: order.listing.title, apiKey, adapter: await adapterFor(order.id, order.listing.title, apiKey, order.listing.baseUrl) };
}

/** The user's usable purchased keys, for the Playground's list. */
export async function listPlaygroundKeys(userId: string) {
  const orders = await prisma.order.findMany({
    where: { buyerOrgId: { in: await userOrgIds(userId) }, status: 'PAID', apiKeyDelivered: { not: null } },
    orderBy: { apiKeyDeliveredAt: 'desc' },
    take: 100,
    select: { id: true, apiKeyDeliveredAt: true, listing: { select: { title: true, apiKeyPrefix: true } } },
  });
  return orders.map((o) => {
    const key = playgroundKeyFor(o.id);
    return { id: o.id, label: o.listing.title, hint: `${key.slice(0, 13)}…${key.slice(-4)}`, deliveredAt: o.apiKeyDeliveredAt };
  });
}
