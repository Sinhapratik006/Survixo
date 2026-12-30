import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { HttpError, forbidden } from '../lib/errors.js';
import { microsToUsd, nullableMicrosToUsd } from '../lib/money.js';
import { prisma } from '../lib/prisma.js';
import { loadActiveApiKey } from '../middleware/apiKeyAuth.js';
import { parse } from '../middleware/error.js';
import { can } from '../middleware/org.js';
import { maskKey } from '../security/apiKeys.js';
import { rateLimit, userKey } from '../middleware/rateLimit.js';
import { respondWithChat } from './playground.js';

/**
 * AI Playground with the user's own ApiTradeX keys (`nxv_…`). They call
 * ApiTradeX models and are paid from the workspace balance, exactly as on /v1.
 *
 *   POST /api/playground/api-key          - { key | id }: check a key
 *   POST /api/playground/api-key/:id/chat - chat completion body
 */
export const apiKeyPlaygroundRouter = Router();

const listLimiter = rateLimit({ name: 'playground-key-check', windowSeconds: 60, max: 20, key: userKey });
const chatLimiter = rateLimit({ name: 'playground-key-chat', windowSeconds: 60, max: 30, key: userKey });

const refSchema = z
  .object({ key: z.string().trim().max(120).optional(), id: z.string().trim().max(40).optional() })
  .refine((v) => v.key || v.id, 'Choose an API key');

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

apiKeyPlaygroundRouter.post('/', listLimiter, async (req, res) => {
  const body = parse(refSchema, req.body);
  const { id } = await ownApiKey(body.key ? { plaintext: body.key } : { id: body.id! }, req.auth!.user.id);
  const k = await prisma.apiKey.findUniqueOrThrow({ where: { id }, select: { name: true, prefix: true, last4: true, spentMicros: true, spendLimitMicros: true } });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ id, label: k.name, hint: maskKey(k.prefix, k.last4), spentUsd: microsToUsd(k.spentMicros), spendLimitUsd: nullableMicrosToUsd(k.spendLimitMicros) });
});

apiKeyPlaygroundRouter.post(
  '/:id/chat',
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
