import { createClerkClient, verifyToken } from '@clerk/backend';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../lib/errors.js';
import { createUserWithWorkspace, normalizeEmail } from './users.js';
import { revokeAllSessions } from './sessions.js';
import { audit } from './audit.js';

/**
 * Clerk sign-in bridge.
 *
 * Clerk owns the sign-in/sign-up UI and the identity. The browser hands us a
 * short-lived Clerk session token once; we verify it, map the Clerk user onto
 * a local User (linked via OAuthAccount provider "clerk"), and then issue the
 * normal nx_session cookie. Everything downstream (CSRF, orgs, API keys)
 * keeps using the existing session system.
 */

export interface ClerkIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
}

/** Network-facing part of the Clerk flow; replaceable in tests. */
export interface ClerkGateway {
  verify(sessionToken: string): Promise<ClerkIdentity>;
}

const defaultGateway: ClerkGateway = {
  async verify(sessionToken) {
    const secretKey = env.CLERK_SECRET_KEY;
    if (!secretKey) throw new HttpError(503, 'clerk_not_configured', 'Clerk sign-in is not set up on this server.');

    let userId: string;
    try {
      // Verifies signature (Clerk JWKS), expiry and, when set, the issuing origin.
      const claims = await verifyToken(sessionToken, {
        secretKey,
        ...(env.allowedOrigins.length ? { authorizedParties: env.allowedOrigins } : {}),
      });
      userId = claims.sub;
    } catch {
      throw new HttpError(401, 'clerk_invalid_token', 'Your sign-in could not be verified. Please try again.');
    }

    const clerk = createClerkClient({ secretKey });
    const user = await clerk.users.getUser(userId);
    const primary = user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId) ?? user.emailAddresses[0];
    if (!primary) throw new HttpError(403, 'clerk_no_email', 'Your account has no email address.');
    const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || user.username || undefined;
    return {
      sub: user.id,
      email: primary.emailAddress,
      emailVerified: primary.verification?.status === 'verified',
      name,
      picture: user.hasImage ? user.imageUrl : undefined,
    };
  },
};

let gateway: ClerkGateway = defaultGateway;
export function setClerkGateway(g: ClerkGateway | null) {
  gateway = g ?? defaultGateway;
}
export function getClerkGateway() {
  return gateway;
}

/**
 * Map a verified Clerk identity to a local user id. Same rules as Google:
 * - Existing Clerk link → that user.
 * - Matching email → link to that user. An account whose email was never
 *   verified has its password and sessions revoked first (pre-account takeover).
 * - Otherwise → create a new user and personal workspace.
 */
export async function resolveClerkUser(identity: ClerkIdentity, opts: { ip?: string | null }): Promise<string> {
  if (!identity.emailVerified) throw new HttpError(403, 'clerk_email_unverified', 'Please verify your email address first.');
  const email = normalizeEmail(identity.email);

  const linked = await prisma.oAuthAccount.findUnique({
    where: { provider_providerAccountId: { provider: 'clerk', providerAccountId: identity.sub } },
    include: { user: { select: { id: true, deletedAt: true } } },
  });
  if (linked) {
    if (linked.user.deletedAt) throw new HttpError(403, 'account_deleted', 'This account has been deleted.');
    return linked.userId;
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.deletedAt) throw new HttpError(403, 'account_deleted', 'This account has been deleted.');
    if (!existing.emailVerified) {
      await revokeAllSessions(existing.id);
      await prisma.user.update({ where: { id: existing.id }, data: { passwordHash: null, emailVerified: true } });
      await audit({ actorUserId: existing.id, action: 'auth.clerk.claimed_unverified_account', ip: opts.ip });
    }
    await prisma.oAuthAccount.create({ data: { userId: existing.id, provider: 'clerk', providerAccountId: identity.sub, email } });
    await prisma.user.update({
      where: { id: existing.id },
      data: { ...(existing.name ? {} : { name: identity.name }), ...(existing.avatarUrl ? {} : { avatarUrl: identity.picture }) },
    });
    await audit({ actorUserId: existing.id, action: 'auth.clerk.linked', ip: opts.ip });
    return existing.id;
  }

  const user = await createUserWithWorkspace({ email, name: identity.name, emailVerified: true, avatarUrl: identity.picture });
  await prisma.oAuthAccount.create({ data: { userId: user.id, provider: 'clerk', providerAccountId: identity.sub, email } });
  await audit({ actorUserId: user.id, action: 'auth.signup.clerk', ip: opts.ip });
  return user.id;
}
