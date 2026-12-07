import { createHmac } from 'node:crypto';
import type { Request, Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { badRequest } from '../lib/errors.js';
import { parse } from '../middleware/error.js';
import { rateLimit, userKey } from '../middleware/rateLimit.js';
import { safeEqual } from '../security/crypto.js';
import { deadline } from '../security/ssrf.js';
import { ByokError, type ByokProvider, type MediaSupport } from '../services/byok/providers.js';

/**
 * Image and video generation in the AI Playground, for both the user's own
 * keys and purchased keys. Each router supplies how a request finds its
 * provider adapter and key; everything else is shared.
 *
 *   POST <base>/media/models   - { …ref }                      → { image, video }
 *   POST <base>/image          - { …ref, model, prompt, aspect }
 *   POST <base>/video          - { …ref, model, prompt, aspect, seconds }
 *   POST <base>/video/status   - { …ref, job }
 *   POST <base>/video/content  - { …ref, job }                 → video bytes
 *
 * Video jobs are handed to the browser as a signed token bound to the user and
 * the key, so a job id can't be replayed by someone else or with another key.
 */

export interface MediaAccess {
  adapter: ByokProvider;
  apiKey: string;
  /** Identifies the key the job belongs to (e.g. `byok:openai`, `order:<id>`). */
  scope: string;
}

type Resolve = (req: Request, body: Record<string, unknown>) => Promise<MediaAccess>;

const modelsLimiter = rateLimit({ name: 'pg-media-models', windowSeconds: 60, max: 20, key: userKey });
const imageLimiter = rateLimit({ name: 'pg-image', windowSeconds: 60, max: 10, key: userKey });
const videoLimiter = rateLimit({ name: 'pg-video', windowSeconds: 60, max: 4, key: userKey });
const statusLimiter = rateLimit({ name: 'pg-video-status', windowSeconds: 60, max: 60, key: userKey });
const contentLimiter = rateLimit({ name: 'pg-video-content', windowSeconds: 60, max: 10, key: userKey });

const aspect = z.enum(['square', 'landscape', 'portrait']).default('square');
const prompt = z.string().trim().min(1, 'Write a prompt first').max(4000);
const model = z.string().trim().min(1).max(200);

function errorBody(err: unknown) {
  if (err instanceof ByokError) return { code: err.kind, message: err.message, upstreamStatus: err.upstreamStatus ?? null };
  return { code: 'internal_error', message: 'The request could not be completed.', upstreamStatus: null };
}

function sign(userId: string, scope: string, jobId: string): string {
  return createHmac('sha256', env.API_KEY_PEPPER).update(`media-job:${userId}:${scope}:${jobId}`).digest('base64url').slice(0, 32);
}

const jobToken = (userId: string, scope: string, jobId: string) => `${Buffer.from(jobId).toString('base64url')}.${sign(userId, scope, jobId)}`;

function openJob(token: string, userId: string, scope: string): string {
  const [enc, sig] = token.split('.');
  const jobId = enc ? Buffer.from(enc, 'base64url').toString('utf8') : '';
  if (!jobId || !sig || !safeEqual(sig, sign(userId, scope, jobId))) throw badRequest('This video job does not belong to this key.', undefined, 'invalid_job');
  return jobId;
}

function need<K extends keyof MediaSupport>(a: MediaAccess, what: K, noun: string): NonNullable<MediaSupport[K]> {
  const fn = a.adapter.media?.[what];
  if (!fn) throw badRequest(`${a.adapter.label} keys can't make ${noun} here.`, undefined, 'unsupported');
  return fn.bind(a.adapter.media) as NonNullable<MediaSupport[K]>;
}

/**
 * Mount the media routes on `router`. `ref` is the zod shape that names the
 * key (provider id, or purchased key/id); `resolve` turns it into an adapter.
 */
export function mountMediaRoutes(router: Router, ref: z.ZodRawShape, resolve: Resolve) {
  const refSchema = z.object(ref);
  /** Parse the key reference and the route's own fields separately, so the fields keep their types. */
  const read = async <T extends z.ZodRawShape>(req: Request, shape: T) => {
    const fields = parse(z.object(shape), req.body);
    const access = await resolve(req, parse(refSchema, req.body) as Record<string, unknown>);
    return { body: fields, a: access };
  };

  router.post('/media/models', modelsLimiter, async (req, res) => {
    const { a } = await read(req, {});
    if (!a.adapter.media) {
      res.json({ valid: true, models: { image: [], video: [] } });
      return;
    }
    const t = deadline(20_000);
    try {
      const models = await a.adapter.media.listModels(a.apiKey, t.signal);
      res.json({
        valid: true,
        models: {
          image: a.adapter.media.image ? models.image : [],
          video: a.adapter.media.startVideo ? models.video : [],
        },
      });
    } catch (err) {
      res.json({ valid: false, error: errorBody(err) });
    } finally {
      t.clear();
    }
  });

  router.post('/image', imageLimiter, async (req, res) => {
    const { body, a } = await read(req, { model, prompt, aspect });
    const generate = need(a, 'image', 'images');
    const t = deadline(180_000);
    const started = Date.now();
    try {
      const images = await generate(a.apiKey, { model: body.model, prompt: body.prompt, aspect: body.aspect }, t.signal);
      res.json({ ok: true, model: body.model, latencyMs: Date.now() - started, images: images.slice(0, 4) });
    } catch (err) {
      res.json({ ok: false, model: body.model, latencyMs: Date.now() - started, error: errorBody(err) });
    } finally {
      t.clear();
    }
  });

  router.post('/video', videoLimiter, async (req, res) => {
    const { body, a } = await read(req, { model, prompt, aspect, seconds: z.number().int().min(1).max(20).optional() });
    const start = need(a, 'startVideo', 'videos');
    const t = deadline(60_000);
    try {
      const job = await start(a.apiKey, { model: body.model, prompt: body.prompt, aspect: body.aspect, seconds: body.seconds }, t.signal);
      res.json({ ok: true, model: body.model, job: { ...job, id: jobToken(req.auth!.user.id, a.scope, job.id) } });
    } catch (err) {
      res.json({ ok: false, model: body.model, error: errorBody(err) });
    } finally {
      t.clear();
    }
  });

  const jobShape = { job: z.string().trim().min(10).max(600) };

  router.post('/video/status', statusLimiter, async (req, res) => {
    const { body, a } = await read(req, jobShape);
    const status = need(a, 'videoStatus', 'videos');
    const jobId = openJob(body.job, req.auth!.user.id, a.scope);
    const t = deadline(20_000);
    try {
      const job = await status(a.apiKey, jobId, t.signal);
      res.json({ ok: true, job: { ...job, id: body.job } });
    } catch (err) {
      res.json({ ok: false, error: errorBody(err) });
    } finally {
      t.clear();
    }
  });

  router.post('/video/content', contentLimiter, async (req, res) => {
    const { body, a } = await read(req, jobShape);
    const content = need(a, 'videoContent', 'videos');
    const jobId = openJob(body.job, req.auth!.user.id, a.scope);
    const t = deadline(120_000);
    try {
      const video = await content(a.apiKey, jobId, t.signal);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', /^video\/[\w.+-]+$/.test(video.mime) ? video.mime : 'video/mp4');
      res.setHeader('Content-Disposition', 'inline; filename="playground-video.mp4"');
      res.send(video.body);
    } catch (err) {
      res.status(502).json({ error: errorBody(err) });
    } finally {
      t.clear();
    }
  });
}
