import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { HttpError, badRequest, forbidden } from '../lib/errors.js';
import { microsToUsd, nullableMicrosToUsd } from '../lib/money.js';
import { prisma } from '../lib/prisma.js';
import { loadActiveApiKey } from '../middleware/apiKeyAuth.js';
import { parse } from '../middleware/error.js';
import { can } from '../middleware/org.js';
import { maskKey } from '../security/apiKeys.js';
import { rateLimit, userKey } from '../middleware/rateLimit.js';
import { deadline } from '../security/ssrf.js';
import { ByokError } from '../services/byok/providers.js';
import { respondWithChat } from './playground.js';
import { mountMediaRoutes } from './playgroundMedia.js';
import { listPlaygroundKeys, playgroundKeyFor, PlaygroundKeyError, resolvePlaygroundKey } from '../services/playgroundAccess.js';
import { getKeyUsage, recordKeyUsage, requestCost } from '../services/playgroundUsage.js';

/**
 * AI Playground with a purchased API key. The buyer identifies the purchase by
 * its playground key (`atx_pk_…`) or, from their own list, by its id; the
 * server calls the provider with the seller's key, which is never sent to the
 * browser. Session-only (cookie + CSRF), so the key can't be used from code.
 *
 *   GET  /api/playground/purchased/keys     - the user's purchased keys
 *   POST /api/playground/purchased/models   - { key | id }
 *   POST /api/playground/purchased/chat     - { key | id, model, messages, … }
 *   POST /api/playground/purchased/usage    - { key | id }: tokens, $ and % of the credit used
 *
 * The user's own ApiTradeX keys (`nxv_…`) work here too. They call ApiTradeX
 * models and are paid from the workspace balance, exactly as on /v1:
 *   POST /api/playground/purchased/api-key          - { key | id }: check a key
 *   POST /api/playground/purchased/api-key/:id/chat - chat completion body
 */
export const purchasedPlaygroundRouter = Router();

const listLimiter = rateLimit({ name: 'purchased-models', windowSeconds: 60, max: 20, key: userKey });
const chatLimiter = rateLimit({ name: 'purchased-chat', windowSeconds: 60, max: 30, key: userKey });

const ref = { key: z.string().trim().max(120).optional(), id: z.string().trim().max(40).optional() };
const refSchema = z.object(ref).refine((v) => v.key || v.id, 'Choose a purchased key');

async function access(body: { key?: string; id?: string }, userId: string) {
  try {
    return await resolvePlaygroundKey(body.key || playgroundKeyFor(body.id!), userId);
  } catch (err) {
    if (err instanceof PlaygroundKeyError) {
      throw new HttpError(err.code === 'provider_unknown' ? 502 : 403, err.code, err.message);
    }
    throw err;
  }
}

function errorBody(err: unknown) {
  if (err instanceof ByokError) return { code: err.kind, message: err.message, upstreamStatus: err.upstreamStatus ?? null };
  return { code: 'internal_error', message: 'The request could not be completed.', upstreamStatus: null };
}

purchasedPlaygroundRouter.get('/keys', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ data: await listPlaygroundKeys(req.auth!.user.id) });
});

purchasedPlaygroundRouter.post('/models', listLimiter, async (req, res) => {
  const body = parse(refSchema, req.body);
  const a = await access(body, req.auth!.user.id);
  const t = deadline(20_000);
  try {
    const [models, keyUsage] = await Promise.all([a.adapter.listModels(a.apiKey, t.signal), getKeyUsage(a.orderId)]);
    res.json({ valid: true, id: a.orderId, label: a.label, models, keyUsage });
  } catch (err) {
    res.json({ valid: false, id: a.orderId, label: a.label, error: errorBody(err) });
  } finally {
    t.clear();
  }
});

purchasedPlaygroundRouter.post('/usage', listLimiter, async (req, res) => {
  const body = parse(refSchema, req.body);
  const a = await access(body, req.auth!.user.id);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ id: a.orderId, keyUsage: await getKeyUsage(a.orderId) });
});

const chatSchema = z
  .object({
    ...ref,
    model: z.string().trim().min(1).max(200),
    system: z.string().max(8000).optional(),
    messages: z
      .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(32_000) }))
      .min(1)
      .max(60)
      .refine((m) => m[m.length - 1]!.role === 'user', 'The last message must be from the user'),
    maxTokens: z.number().int().min(1).max(32_000).default(1024),
    temperature: z.number().min(0).max(2).optional(),
    topP: z.number().min(0).max(1).optional(),
  })
  .refine((v) => v.key || v.id, 'Choose a purchased key');

purchasedPlaygroundRouter.post('/chat', chatLimiter, async (req, res) => {
  const body = parse(chatSchema, req.body);
  if (body.messages.reduce((n, m) => n + m.content.length, 0) > 200_000) throw badRequest('Conversation is too long. Start a new chat.');
  const a = await access(body, req.auth!.user.id);
  const t = deadline(120_000);
  const started = Date.now();
  try {
    const result = await a.adapter.chat(
      a.apiKey,
      { model: body.model, messages: body.messages, system: body.system?.trim() || undefined, maxTokens: body.maxTokens, temperature: body.temperature, topP: body.topP },
      t.signal,
    );
    const latencyMs = Date.now() - started;
    const used = result.model || body.model;
    const keyUsage = await recordKeyUsage(a.orderId, used, result.usage);
    res.json({ ok: true, id: a.orderId, requestedModel: body.model, latencyMs, ...result, cost: requestCost(used, result.usage), keyUsage });
  } catch (err) {
    res.json({ ok: false, id: a.orderId, requestedModel: body.model, latencyMs: Date.now() - started, error: errorBody(err) });
  } finally {
    t.clear();
  }
});

// ───────────── The user's own ApiTradeX keys (nxv_…) ─────────────

/** An active key of a workspace where this user may run inference. */
async function ownApiKey(target: { plaintext: string } | { id: string }, userId: string) {
  const key = await loadActiveApiKey(target).catch((err: unknown) => {
    // The session is fine, only the key is not: a 401 would read as "signed out".
    if (err instanceof HttpError && err.status === 401) throw new HttpError(403, err.code, err.message);
    throw err;
  });
  const member = await prisma.membership.findUnique({ where: { orgId_userId: { orgId: key.orgId, userId } }, select: { role: true } });
  // Same answer as for a key that does not exist: never confirm someone else's key.
  if (!member) throw forbidden('Invalid API key.', 'invalid_api_key');
  if (!can(member.role, 'inference:use')) throw forbidden(`Your role (${member.role}) cannot perform this action`);
  return key;
}

purchasedPlaygroundRouter.post('/api-key', listLimiter, async (req, res) => {
  const body = parse(refSchema, req.body);
  const { id } = await ownApiKey(body.key ? { plaintext: body.key } : { id: body.id! }, req.auth!.user.id);
  const k = await prisma.apiKey.findUniqueOrThrow({ where: { id }, select: { name: true, prefix: true, last4: true, spentMicros: true, spendLimitMicros: true } });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ id, label: k.name, hint: maskKey(k.prefix, k.last4), spentUsd: microsToUsd(k.spentMicros), spendLimitUsd: nullableMicrosToUsd(k.spendLimitMicros) });
});

purchasedPlaygroundRouter.post(
  '/api-key/:id/chat',
  chatLimiter,
  async (req: Request, _res: Response, next: NextFunction) => {
    req.apiKeyAuth = await ownApiKey({ id: String(req.params.id) }, req.auth!.user.id);
    next();
  },
  // Same counter as /v1, so the key's own limit covers both.
  rateLimit({ name: 'v1-key', windowSeconds: 60, max: (req) => req.apiKeyAuth?.rpmLimit ?? 600, key: (req) => req.apiKeyAuth?.id ?? null }),
  (req, res) => {
    const apiKey = req.apiKeyAuth!;
    return respondWithChat({ orgId: apiKey.orgId, userId: req.auth!.user.id, apiKey, source: 'PLAYGROUND' }, req, res);
  },
);

/** Image and video generation with a purchased key (the seller's key stays on the server). */
mountMediaRoutes(purchasedPlaygroundRouter, ref, async (req, body) => {
  const b = body as { key?: string; id?: string };
  if (!b.key && !b.id) throw badRequest('Choose a purchased key');
  const a = await access(b, req.auth!.user.id);
  return { adapter: a.adapter, apiKey: a.apiKey, scope: `order:${a.orderId}` };
});
