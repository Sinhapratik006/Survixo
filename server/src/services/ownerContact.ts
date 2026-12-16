import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';

/**
 * Organization and SellerEndpoint keep a copy of the owner's name and email so
 * the tables can be read on their own. Memberships remain the source of truth:
 * call this after an owner changes. With several owners, the longest-standing
 * one is used.
 */
export async function syncOwnerContact(orgId: string, db: Prisma.TransactionClient = prisma): Promise<void> {
  const owner = await db.membership.findFirst({
    where: { orgId, role: 'OWNER' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { user: { select: { name: true, email: true } } },
  });
  const data = { ownerName: owner?.user.name ?? null, ownerEmail: owner?.user.email ?? null };
  await db.organization.updateMany({ where: { id: orgId }, data });
  await db.sellerEndpoint.updateMany({ where: { orgId }, data });
}

/** Refresh every copy of a user's name after they change it. */
export async function syncUserContact(user: { id: string; name: string | null; email: string }): Promise<void> {
  const owned = await prisma.membership.findMany({ where: { userId: user.id, role: 'OWNER' }, select: { orgId: true } });
  for (const { orgId } of owned) await syncOwnerContact(orgId);
  await prisma.providerCredential.updateMany({ where: { email: user.email }, data: { name: user.name } });
}
