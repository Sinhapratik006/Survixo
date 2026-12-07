/**
 * One-time cleanup of API keys stored in plain text before they were protected:
 *   1. Encrypts every Order.apiKeyDelivered that still holds a plain key.
 *   2. Removes plain keys from old "marketplace.listing.updated" audit entries.
 *
 * Safe to run more than once: already-encrypted orders and clean audit entries
 * are skipped. Usage: npm run keys:seal
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { store } from '../lib/store.js';
import { sealOrderKey } from '../services/orderFulfilment.js';

function isEncrypted(stored: string): boolean {
  try {
    const v = JSON.parse(stored) as Record<string, unknown>;
    return !!v && typeof v === 'object' && typeof v.ciphertext === 'string' && typeof v.wrappedKey === 'string';
  } catch {
    return false;
  }
}

async function main() {
  const orders = await prisma.order.findMany({
    where: { apiKeyDelivered: { not: null } },
    select: { id: true, apiKeyDelivered: true },
  });
  let sealed = 0;
  for (const o of orders) {
    if (!o.apiKeyDelivered || isEncrypted(o.apiKeyDelivered)) continue;
    // Conditional on the value being unchanged, so a concurrent write is never overwritten.
    const { count } = await prisma.order.updateMany({
      where: { id: o.id, apiKeyDelivered: o.apiKeyDelivered },
      data: { apiKeyDelivered: sealOrderKey(o.id, o.apiKeyDelivered) },
    });
    sealed += count;
  }
  console.log(`Orders: ${orders.length} with a delivered key, ${sealed} encrypted now.`);

  const entries = await prisma.auditLog.findMany({
    where: { action: 'marketplace.listing.updated' },
    select: { id: true, metadata: true },
  });
  let scrubbed = 0;
  for (const e of entries) {
    const meta = e.metadata as Record<string, unknown> | null;
    if (!meta || typeof meta !== 'object' || typeof meta.apiKey !== 'string' || meta.apiKey === '[rotated]') continue;
    await prisma.auditLog.update({
      where: { id: e.id },
      data: { metadata: { ...meta, apiKey: '[rotated]' } as Prisma.InputJsonValue },
    });
    scrubbed++;
  }
  console.log(`Audit log: ${scrubbed} entries had a plain key removed.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await store.close();
  });
