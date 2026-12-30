import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { HttpError, unauthorized } from '../lib/errors.js';
import { API_KEY_PREFIX, hashApiKey, looksLikeApiKey } from '../security/apiKeys.js';

/** Load a key by its plaintext or, for a signed-in member, its id. Throws unless it is active. */
export async function loadActiveApiKey(ref: { plaintext: string } | { id: string }) {
  if ('plaintext' in ref && !looksLikeApiKey(ref.plaintext)) {
    throw unauthorized(
      ref.plaintext.startsWith(API_KEY_PREFIX)
        ? 'This is not a complete API key. The full key is shown only once, when you create it; the API keys page lists a shortened version. Create a new key if you did not save it.'
        : 'Invalid API key.',
      'invalid_api_key',
    );
  }
  const key = await prisma.apiKey.findUnique({
    where: 'plaintext' in ref ? { keyHash: hashApiKey(ref.plaintext) } : { id: ref.id },
    select: { id: true, orgId: true, projectId: true, spendLimitMicros: true, spentMicros: true, rpmLimit: true, revokedAt: true, expiresAt: true },
  });
  if (!key) throw unauthorized('Invalid API key.', 'invalid_api_key');
  if (key.revokedAt) throw new HttpError(401, 'api_key_revoked', 'This API key has been revoked.');
  if (key.expiresAt && key.expiresAt < new Date()) throw new HttpError(401, 'api_key_expired', 'This API key has expired.');
  const { revokedAt: _r, expiresAt: _e, ...rest } = key;
  return rest;
}

/** Authenticates `Authorization: Bearer nxv_...` for the /v1 API. */
export async function apiKeyAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.get('authorization') ?? '';
  const match = header.match(/^Bearer\s+(\S+)$/i);
  if (!match) return next(unauthorized('Missing API key. Send "Authorization: Bearer nxv_...".', 'missing_api_key'));
  req.apiKeyAuth = await loadActiveApiKey({ plaintext: match[1]! });
  next();
}
