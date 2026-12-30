/**
 * Permanently erases every third-party API key stored for key resale, and takes
 * all key listings off sale. Orders, purchases, payouts and ledger rows stay:
 * only the key material in them is removed. GPU sellers' server credentials are
 * not touched.
 *
 *   npm run keys:erase              - show what would be erased
 *   npm run keys:erase -- --confirm - erase it (cannot be undone)
 *
 * Database backups keep old copies until they expire.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { store } from '../lib/store.js';

const hasListingKey = { OR: [{ apiKeyEncrypted: { not: '' } }, { apiKeyPrefix: { not: null } }, { status: { not: 'ARCHIVED' as const } }] };
const hasPoolKey = { keyEncrypted: { not: '' } };

/** Plain keys that early versions wrote into the audit log. */
async function auditEntriesWithKeys() {
  const rows = await prisma.auditLog.findMany({ where: { action: { startsWith: 'marketplace.listing.' } }, select: { id: true, metadata: true } });
  return rows.filter((r) => r.metadata && typeof r.metadata === 'object' && 'apiKey' in r.metadata);
}

export async function eraseResaleKeys(confirm: boolean) {
  const audits = await auditEntriesWithKeys();
  if (!confirm) {
    const [listings, poolKeys, orders, purchases] = await Promise.all([
      prisma.marketplaceListing.count({ where: hasListingKey }),
      prisma.poolKey.count({ where: hasPoolKey }),
      prisma.order.count({ where: { apiKeyDelivered: { not: null } } }),
      prisma.purchase.count({ where: { apiKey: { not: null } } }),
    ]);
    return { listings, poolKeys, orders, purchases, auditEntries: audits.length };
  }
  return prisma.$transaction(async (tx) => {
    const listings = await tx.marketplaceListing.updateMany({ where: hasListingKey, data: { apiKeyEncrypted: '', apiKeyPrefix: null, status: 'ARCHIVED' } });
    const poolKeys = await tx.$executeRaw`UPDATE "PoolKey" SET "keyEncrypted" = '', "keyHint" = '', "keyHash" = 'erased:' || id, status = 'REVOKED' WHERE "keyEncrypted" <> ''`;
    const orders = await tx.order.updateMany({ where: { apiKeyDelivered: { not: null } }, data: { apiKeyDelivered: null } });
    const purchases = await tx.purchase.updateMany({ where: { apiKey: { not: null } }, data: { apiKey: null } });
    for (const a of audits) {
      const { apiKey: _erased, ...rest } = a.metadata as Prisma.JsonObject;
      await tx.auditLog.update({ where: { id: a.id }, data: { metadata: rest as Prisma.InputJsonObject } });
    }
    return { listings: listings.count, poolKeys, orders: orders.count, purchases: purchases.count, auditEntries: audits.length };
  });
}

// Run only as a command, not when a test imports the function.
if (process.argv[1]?.includes('eraseResaleKeys')) {
  const confirm = process.argv.includes('--confirm');
  eraseResaleKeys(confirm)
    .then((counts) => console.log(confirm ? 'Erased:' : 'Would erase (add --confirm to do it):', counts))
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
      await store.close();
    });
}
