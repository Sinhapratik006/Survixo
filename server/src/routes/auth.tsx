import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { HttpError, conflict, unauthorized } from '../lib/errors.js';
import { parse } from '../middleware/error.js';
import { rateLimit, ipKey } from '../middleware/rateLimit.js';
import { permissionsFor } from '../middleware/org.js';
import { getDummyHash, hashPassword, verifyPassword } from '../security/password.js';
import { createSession, clearSessionCookies, clientIp } from '../services/sessions.js';
import { createUserWithWorkspace, normalizeEmail } from '../services/users.js';
import { OAUTH_COOKIE, beginGoogleFlow, decodeState, getGoogleGateway, resolveGoogleUser } from '../services/google.js';
import { audit } from '../services/audit.js';
import { safeEqual, sha256Hex } from '../security/crypto.js';
import { randomBytes } from 'node:crypto';
import { store } from '../lib/store.js';
import { mailConfigured, sendMail } from '../services/mailer.js';
import { revokeAllSessions } from '../services/sessions.js';
import { loginThrottle, recordLoginSuccess } from '../security/loginThrottle.js';
import { logger } from '../lib/logger.js';

export const authRouter = Router();

const password = z.string().min(10, 'Password must be at least 10 characters').max(128);
// Account-recovery answers: date of birth (YYYY-MM-DD) and favourite animal.
const dateOfBirth = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter your date of birth')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && d.getUTCFullYear() >= 1900 && d.getTime() < Date.now();
  }, 'Enter a valid date of birth');
const favouriteAnimal = z.string().trim().min(2, 'Enter your favourite animal').max(40, 'Keep the animal name under 40 characters');

/** Both answers in one canonical string, so they are hashed together and checked together. */
export function recoveryAnswer(dob: string, animal: string): string {
  return `${dob.trim()}|${animal.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()}`;
}

const signupSchema = z.object({
  email: z.string().trim().email().max(254),
  password,
  name: z.string().trim().min(1).max(100).optional(),
  dateOfBirth,
  favouriteAnimal,
});
const loginSchema = z.object({ email: z.string().trim().email().max(254), password: z.string().min(1).max(128) });

// Per-IP request caps. Password sign-in/sign-up and the Google OAuth redirects
// use separate buckets so a round-trip through Google (start + callback = 2
// requests) never eats into the password-login budget, and vice versa.
const authLimiter = rateLimit({ name: 'auth', windowSeconds: 60, max: env.AUTH_RATE_LIMIT_PER_MINUTE, key: ipKey });
const authHourlyLimiter = rateLimit({ name: 'auth-hour', windowSeconds: 3600, max: env.AUTH_RATE_LIMIT_PER_MINUTE * 10, key: ipKey });
const oauthLimiter = rateLimit({ name: 'oauth', windowSeconds: 60, max: Math.max(20, env.AUTH_RATE_LIMIT_PER_MINUTE * 2), key: ipKey });

// Brute-force lockout: counts failed logins only, per email and per IP.
const loginEmail = (req: { body?: { email?: unknown } }) =>
  typeof req.body?.email === 'string' && req.body.email.trim() ? normalizeEmail(req.body.email) : null;
const loginGuard = loginThrottle(loginEmail);

authRouter.get('/providers', (_req, res) => {
  res.json({ password: true, google: env.googleEnabled });
});

authRouter.get('/me', async (req, res) => {
  if (!req.auth) return res.json({ user: null, memberships: [] });
  const [memberships, accounts, user] = await Promise.all([
    prisma.membership.findMany({
      where: { userId: req.auth.user.id },
      include: { org: { select: { id: true, name: true, slug: true, personal: true } } },
      orderBy: [{ org: { personal: 'desc' } }, { createdAt: 'asc' }],
    }),
    prisma.oAuthAccount.findMany({ where: { userId: req.auth.user.id }, select: { provider: true, email: true, createdAt: true } }),
    prisma.user.findUnique({ where: { id: req.auth.user.id }, select: { passwordHash: true, theme: true, createdAt: true } }),
  ]);
  res.json({
    user: {
      ...req.auth.user,
      hasPassword: Boolean(user?.passwordHash),
      theme: user?.theme ?? 'system',
      createdAt: user?.createdAt,
      linkedAccounts: accounts,
    },
    memberships: memberships.map((m) => ({ ...m.org, role: m.role, permissions: permissionsFor(m.role) })),
  });
});

authRouter.post('/signup', authLimiter, authHourlyLimiter, async (req, res) => {
  const body = parse(signupSchema, req.body);
  const email = normalizeEmail(body.email);
  if (await prisma.user.findUnique({ where: { email }, select: { id: true } }))
    throw conflict('An account with this email already exists. Sign in instead.', 'email_taken');
  const user = await createUserWithWorkspace({ email, name: body.name, passwordHash: await hashPassword(body.password), emailVerified: false });
  await prisma.user.update({
    where: { id: user.id },
    data: { recoveryHash: await hashPassword(recoveryAnswer(body.dateOfBirth, body.favouriteAnimal)) },
  });
  await createSession(res, req, user.id);
  await audit({ actorUserId: user.id, action: 'auth.signup.password', ip: clientIp(req) });
  res.status(201).json({ ok: true });
});

authRouter.post('/login', authLimiter, authHourlyLimiter, loginGuard, async (req, res) => {
  const body = parse(loginSchema, req.body);
  const email = normalizeEmail(body.email);
  const user = await prisma.user.findUnique({ where: { email } });
  // Always run a hash comparison to keep timing similar for unknown accounts.
  const ok = user?.passwordHash ? await verifyPassword(body.password, user.passwordHash) : (await verifyPassword(body.password, await getDummyHash()), false);
  if (!user || !ok || user.deletedAt) {
    throw unauthorized('Incorrect email or password.', 'invalid_credentials');
  }
  await recordLoginSuccess(email, req);
  await createSession(res, req, user.id);
  await audit({ actorUserId: user.id, action: 'auth.login.password', ip: clientIp(req) });
  res.json({ ok: true });
});

authRouter.post('/logout', async (req, res) => {
  if (req.auth) await prisma.session.deleteMany({ where: { id: req.auth.sessionId } });
  clearSessionCookies(res);
  res.json({ ok: true });
});

// ───────────── Google OAuth 2.0 / OpenID Connect (authorization code + PKCE) ─────────────

authRouter.get('/google/start', oauthLimiter, (req, res) => {
  if (!env.googleEnabled) return res.redirect(303, `${env.APP_URL}/login?error=google_not_configured`);
  const mode = req.query.mode === 'link' && req.auth ? 'link' : 'login';
  const flow = beginGoogleFlow(req.query.redirect, mode);
  res.cookie(OAUTH_COOKIE, flow.cookie, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProd || env.APP_URL.startsWith('https://'),
    path: '/api/auth/google',
    maxAge: flow.ttlMs,
  });
  res.redirect(302, flow.url);
});

authRouter.get('/google/callback', oauthLimiter, async (req, res) => {
  const fail = (code: string) => {
    res.clearCookie(OAUTH_COOKIE, { path: '/api/auth/google' });
    res.redirect(303, `${env.APP_URL}/login?error=${encodeURIComponent(code)}`);
  };
  if (!env.googleEnabled) return fail('google_not_configured');
  if (typeof req.query.error === 'string') return fail(req.query.error === 'access_denied' ? 'google_cancelled' : 'google_error');

  const state = decodeState(req.cookies?.[OAUTH_COOKIE]);
  const code = typeof req.query.code === 'string' ? req.query.code : null;
  const returnedState = typeof req.query.state === 'string' ? req.query.state : '';
  if (!state || !code || !safeEqual(returnedState, state.state)) return fail('google_state_mismatch');

  try {
    const identity = await getGoogleGateway().exchangeAndVerify(code, state.verifier, state.nonce);
    const userId = await resolveGoogleUser(identity, { mode: state.mode, currentUserId: req.auth?.user.id, ip: clientIp(req) });
    res.clearCookie(OAUTH_COOKIE, { path: '/api/auth/google' });
    if (state.mode === 'login') {
      if (req.auth) await prisma.session.deleteMany({ where: { id: req.auth.sessionId } });
      await createSession(res, req, userId);
      await audit({ actorUserId: userId, action: 'auth.login.google', ip: clientIp(req) });
    }
    res.redirect(303, `${env.APP_URL}${state.redirect}`);
  } catch (err) {
    if (err instanceof HttpError) return fail(err.code);
    logger.error({ err }, 'google sign-in failed');
    return fail('google_error');
  }
});

// ───────────── Password reset by email ─────────────
//
// POST /api/auth/password/forgot { email }  -> emails a one-time link (valid 1 hour)
// POST /api/auth/password/reset  { token, password }
//
// The forgot endpoint answers the same way whether or not the account exists,
// and sends mail in the background so response time does not reveal it either.
// Only a SHA-256 of the token is stored; using it deletes it, sets the new
// password and signs the account out everywhere.

const RESET_TTL_SECONDS = 60 * 60;
const resetKey = (token: string) => `pwreset:${sha256Hex(token)}`;
const forgotLimiter = rateLimit({ name: 'pw-forgot', windowSeconds: 900, max: 5, key: ipKey });
const FORGOT_REPLY = {
  ok: true,
  message: 'If an account exists for that email, we have sent a link to reset its password. It expires in 1 hour.',
};

const forgotSchema = z.object({ email: z.string().trim().email().max(254) });
const resetSchema = z.object({ token: z.string().min(20).max(200), password });

async function sendResetEmail(email: string) {
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, name: true, deletedAt: true } });
  if (!user || user.deletedAt) return;
  // At most 3 reset emails per address per hour, so the form can't be used to flood an inbox.
  const sent = await store.incr(`pwreset-mail:${sha256Hex(email)}`, 3600);
  if (sent > 3) return;

  const token = randomBytes(32).toString('base64url');
  await store.set(resetKey(token), user.id, RESET_TTL_SECONDS);
  const link = `${env.APP_URL}/reset-password?token=${encodeURIComponent(token)}`;
  const hello = user.name ? `Hi ${user.name},` : 'Hi,';
  await sendMail({
    to: email,
    subject: 'Reset your ApiTradeX password',
    text: [
      hello,
      '',
      'Someone asked to reset the password for your ApiTradeX account. Open this link to choose a new one:',
      link,
      '',
      'The link works once and expires in 1 hour. If you did not ask for this, ignore this email: your password stays the same.',
    ].join('\n'),
  });
  await audit({ actorUserId: user.id, action: 'auth.password_reset.requested' });
}

authRouter.post('/password/forgot', forgotLimiter, async (req, res) => {
  const { email } = parse(forgotSchema, req.body);
  if (!mailConfigured()) {
    throw new HttpError(
      503,
      'email_not_configured',
      'Password reset by email is not available yet. Email binaryfounders@gmail.com from your account address and we will help you in.',
    );
  }
  void sendResetEmail(normalizeEmail(email)).catch((err) => logger.error({ err }, 'password reset email failed'));
  res.json(FORGOT_REPLY);
});

authRouter.post('/password/reset', authLimiter, async (req, res) => {
  const body = parse(resetSchema, req.body);
  const key = resetKey(body.token);
  // Taken atomically: two simultaneous requests can't both use one link.
  const userId = await store.take(key);
  if (!userId) throw new HttpError(400, 'invalid_reset_token', 'This reset link is invalid or has expired. Request a new one.');

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, deletedAt: true } });
  if (!user || user.deletedAt) throw new HttpError(400, 'invalid_reset_token', 'This reset link is invalid or has expired. Request a new one.');

  // Reaching this link proves control of the inbox, so the address counts as verified.
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(body.password), emailVerified: true },
  });
  const signedOut = await revokeAllSessions(user.id);
  clearSessionCookies(res);
  await audit({ actorUserId: user.id, action: 'auth.password_reset.completed', ip: clientIp(req), metadata: { sessionsRevoked: signedOut } });
  res.json({ ok: true });
});

// ───────────── Backup reset: date of birth + favourite animal ─────────────
//
// POST /api/auth/password/recover { email, dateOfBirth, favouriteAnimal, password }
//
// Only available while email is not configured: the emailed link stays the
// main way to reset. The answers are easy for others to find or guess, so the
// endpoint is tightly limited: 5 attempts per IP per 15 minutes, and an
// account locks for an hour after 5 wrong answers. Every failure gives the
// same reply, whether or not the account exists.

const RECOVER_MAX_FAILURES = 5;
const RECOVER_LOCK_SECONDS = 3600;
const recoverLimiter = rateLimit({ name: 'pw-recover', windowSeconds: 900, max: 5, key: ipKey });
const recoverFailKey = (email: string) => `pwrecover-fail:${sha256Hex(email)}`;
const recoverSchema = z.object({ email: z.string().trim().email().max(254), dateOfBirth, favouriteAnimal, password });
const RECOVER_MISMATCH = 'These details do not match our records. Check your email, date of birth and favourite animal.';

authRouter.post('/password/recover', recoverLimiter, async (req, res) => {
  if (mailConfigured()) {
    throw new HttpError(403, 'recovery_unavailable', 'Use the reset link we email you instead.');
  }
  const body = parse(recoverSchema, req.body);
  const email = normalizeEmail(body.email);
  const failKey = recoverFailKey(email);
  // Count the attempt before checking the answers, so a burst of parallel
  // requests can't all slip in under the limit; a correct answer clears it.
  if ((await store.incr(failKey, RECOVER_LOCK_SECONDS)) > RECOVER_MAX_FAILURES) {
    throw new HttpError(429, 'recovery_locked', 'Too many wrong answers for this account. Try again in an hour, or email binaryfounders@gmail.com.');
  }

  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, recoveryHash: true, deletedAt: true } });
  const answer = recoveryAnswer(body.dateOfBirth, body.favouriteAnimal);
  // Always run a hash comparison so response time doesn't reveal whether the account exists.
  const ok = user?.recoveryHash ? await verifyPassword(answer, user.recoveryHash) : (await verifyPassword(answer, await getDummyHash()), false);
  if (!user || user.deletedAt || !ok) {
    if (user) await audit({ actorUserId: user.id, action: 'auth.password_recover.failed', ip: clientIp(req) });
    throw new HttpError(400, 'recovery_mismatch', RECOVER_MISMATCH);
  }

  await store.del(failKey);
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.password) } });
  await recordLoginSuccess(email);
  const signedOut = await revokeAllSessions(user.id);
  clearSessionCookies(res);
  await audit({ actorUserId: user.id, action: 'auth.password_recover.completed', ip: clientIp(req), metadata: { sessionsRevoked: signedOut } });
  res.json({ ok: true });
});
