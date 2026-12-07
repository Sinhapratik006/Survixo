import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { store } from '../lib/store.js';
import { tooManyRequests } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { clientIp } from './clientIp.js';

/**
 * Brute-force protection for password sign-in.
 *
 * Unlike the plain request limiters, this only counts FAILED attempts, so a
 * user who signs in and out repeatedly is never locked out. A successful login
 * clears the per-email counter. Two independent buckets:
 *
 * - per email: stops guessing one account's password from many IPs
 * - per IP:    stops one IP spraying passwords across many accounts
 *
 * Each bucket expires `AUTH_LOGIN_LOCKOUT_SECONDS` after its first failure.
 */
const WINDOW = () => env.AUTH_LOGIN_LOCKOUT_SECONDS;
const emailKey = (email: string) => `lf:email:${email}`;
const ipKey = (ip: string) => `lf:ip:${ip}`;

/**
 * Middleware: counts this attempt in both buckets before the password is
 * checked, and rejects once either is over its limit. Counting first means a
 * burst of parallel requests can't all slip in under the limit. A successful
 * sign-in hands its attempt back (see recordLoginSuccess), so only failures
 * stay counted.
 */
export function loginThrottle(getEmail: (req: Request) => string | null) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const email = getEmail(req);
    const ip = clientIp(req) ?? 'unknown';
    try {
      const [byEmail, byIp] = await Promise.all([
        email ? store.incr(emailKey(email), WINDOW()) : Promise.resolve(0),
        store.incr(ipKey(ip), WINDOW()),
      ]);
      if (byEmail > env.AUTH_LOGIN_MAX_FAILURES_PER_EMAIL || byIp > env.AUTH_LOGIN_MAX_FAILURES_PER_IP) {
        // The store does not expose TTLs; the full window is a safe upper bound.
        const retry = WINDOW();
        res.setHeader('Retry-After', String(retry));
        return next(
          tooManyRequests(`Too many failed sign-in attempts. Try again in ${Math.ceil(retry / 60)} minutes.`, {
            window_seconds: WINDOW(),
          }),
        );
      }
    } catch (err) {
      // Fail open on store outage, same as the request limiters.
      logger.error({ err }, 'login throttle store unavailable');
    }
    next();
  };
}

/**
 * A successful sign-in (or password recovery): clears the account's failure
 * count and, with the request, returns this attempt to the IP's bucket.
 */
export async function recordLoginSuccess(email: string, req?: Request) {
  try {
    await store.del(emailKey(email));
    if (req) await store.decr(ipKey(clientIp(req) ?? 'unknown'));
  } catch (err) {
    logger.error({ err }, 'login throttle store unavailable');
  }
}
