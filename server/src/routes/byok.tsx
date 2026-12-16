import { Router } from 'express';
import { z } from 'zod';
import { badRequest, notFound } from '../lib/errors.js';
import { parse } from '../middleware/error.js';
import { rateLimit, userKey } from '../middleware/rateLimit.js';
import { deadline } from '../security/ssrf.js';
import { BYOK_PROVIDERS, ByokError, getByokProvider } from '../services/byok/providers.js';
import { deleteByokKey, getByokKeyInfo, loadByokKey, saveByokKey } from '../services/byok/keys.js';
import { mountMediaRoutes } from './playgroundMedia.js';
import { requestCost } from '../services/playgroundUsage.js';

/**
 * Bring-your-own-key playground: users connect their own provider API key and
 * chat with that provider's models directly. Requests go to the provider and
 * are not routed, billed or recorded by the marketplace. Keys stay on the
 * server (encrypted); responses only ever carry a masked hint.
 */
export const byokRouter = Router();

const connectLimiter = rateLimit({ name: 'byok-connect', windowSeconds: 60, max: 20, key: userKey });
const chatLimiter = rateLimit({ name: 'byok-chat', windowSeconds: 60, max: 30, key: userKey });

const providerId = z.enum(BYOK_PROVIDERS.map((p) => p.id) as [string, ...string[]]);

function provider(id: unknown) {
  const p = getByokProvider(parse(providerId, id));
  if (!p) throw notFound('Unknown provider');
  return p;
}

/** A key the provider itself rejected: report it as invalid rather than as a server failure. */
const isKeyRejection = (e: ByokError) => e.kind === 'invalid_key' || e.kind === 'forbidden' || (e.kind === 'bad_request' && /api.?key|unauthori|credential/i.test(e.message));

function errorBody(err: unknown) {
  if (err instanceof ByokError) return { code: err.kind, message: err.message, upstreamStatus: err.upstreamStatus ?? null };
  return { code: 'internal_error', message: 'The request could not be completed.', upstreamStatus: null };
}

byokRouter.get('/providers', async (req, res) => {
  const userId = req.auth!.user.id;
  const data = await Promise.all(
    BYOK_PROVIDERS.map(async (p) => ({ id: p.id, label: p.label, keyPlaceholder: p.keyPlaceholder, keysUrl: p.keysUrl, connected: await getByokKeyInfo(userId, p.id) })),
  );
  res.json({ data });
});

const connectSchema = z.object({ provider: providerId, apiKey: z.string().trim().min(8, 'API key is too short').max(500) });

/** Validate a key with a real call to the provider's model list; store it only if the provider accepts it. */
byokRouter.post('/keys', connectLimiter, async (req, res) => {
  const body = parse(connectSchema, req.body);
  if (/\s/.test(body.apiKey)) throw badRequest('API key must not contain spaces', undefined, 'invalid_key_format');
  const p = provider(body.provider);
  const t = deadline(20_000);
  const started = Date.now();
  try {
    const models = await p.listModels(body.apiKey, t.signal);
    const info = await saveByokKey(req.auth!.user.id, p.id, body.apiKey);
    res.json({ valid: true, provider: p.id, ...info, models, latencyMs: Date.now() - started });
  } catch (err) {
    if (err instanceof ByokError && isKeyRejection(err)) {
      res.json({ valid: false, provider: p.id, error: errorBody(err), latencyMs: Date.now() - started });
      return;
    }
    res.status(502).json({ error: { ...errorBody(err), message: `Could not validate the key: ${errorBody(err).message}` } });
  } finally {
    t.clear();
  }
});

byokRouter.get('/:provider/models', connectLimiter, async (req, res) => {
  const p = provider(req.params.provider);
  const userId = req.auth!.user.id;
  const apiKey = await loadByokKey(userId, p.id);
  if (!apiKey) throw notFound(`No ${p.label} key connected`, 'key_not_connected');
  const t = deadline(20_000);
  try {
    res.json({ valid: true, provider: p.id, models: await p.listModels(apiKey, t.signal) });
  } catch (err) {
    if (err instanceof ByokError && isKeyRejection(err)) {
      await deleteByokKey(userId, p.id);
      res.json({ valid: false, provider: p.id, error: errorBody(err) });
      return;
    }
    res.status(502).json({ error: errorBody(err) });
  } finally {
    t.clear();
  }
});

byokRouter.delete('/keys/:provider', async (req, res) => {
  const p = provider(req.params.provider);
  await deleteByokKey(req.auth!.user.id, p.id);
  res.json({ ok: true });
});

const chatSchema = z.object({
  provider: providerId,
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
});

/** One chat turn, sent straight to the provider with the user's own key. */
byokRouter.post('/chat', chatLimiter, async (req, res) => {
  const body = parse(chatSchema, req.body);
  if (body.messages.reduce((n, m) => n + m.content.length, 0) > 200_000) throw badRequest('Conversation is too long. Start a new chat.');
  const p = provider(body.provider);
  const apiKey = await loadByokKey(req.auth!.user.id, p.id);
  if (!apiKey) throw notFound(`No ${p.label} key connected. Add your key first.`, 'key_not_connected');

  const t = deadline(120_000);
  const started = Date.now();
  try {
    const result = await p.chat(apiKey, { model: body.model, messages: body.messages, system: body.system?.trim() || undefined, maxTokens: body.maxTokens, temperature: body.temperature, topP: body.topP }, t.signal);
    res.json({ ok: true, provider: p.id, requestedModel: body.model, latencyMs: Date.now() - started, ...result, cost: requestCost(result.model || body.model, result.usage) });
  } catch (err) {
    res.json({ ok: false, provider: p.id, requestedModel: body.model, latencyMs: Date.now() - started, error: errorBody(err) });
  } finally {
    t.clear();
  }
});

/** Image and video generation with the user's own key. */
mountMediaRoutes(byokRouter, { provider: providerId }, async (req, body) => {
  const p = provider(body.provider);
  const apiKey = await loadByokKey(req.auth!.user.id, p.id);
  if (!apiKey) throw notFound(`No ${p.label} key connected. Add your key first.`, 'key_not_connected');
  return { adapter: p, apiKey, scope: `byok:${p.id}` };
});
