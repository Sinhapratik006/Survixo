/**
 * Adds real (non-demo) open-weights models to the catalog so sellers can offer
 * them. Unlike db:seed it creates no demo data, and models already in the
 * catalog are left unchanged.  Usage: npm run catalog:add
 */
import { prisma } from '../lib/prisma.js';

const PROVIDER = { id: 'alibaba', name: 'Alibaba Cloud (Qwen)', website: 'https://qwenlm.github.io' };

const MODEL = {
  id: 'qwen3.6-35b-a3b',
  name: 'Qwen3.6 35B A3B',
  providerId: PROVIDER.id,
  family: 'qwen-3.6',
  description: 'Open-weight mixture-of-experts chat model. The context limit shown is shared between input and output.',
  // What the first seller serves, not the model's own maximum: the router checks requests against this.
  contextWindow: 65_536,
  maxOutputTokens: 32_768,
  inputModalities: ['text'],
  outputModalities: ['text'],
  apiSupported: true,
  baselinePriceIsDemo: false,
  isDemo: false,
  aliases: ['qwen/qwen3.6-35b-a3b'],
};

// Add tools, json_mode or vision once they are tested against a live endpoint.
const CAPABILITIES = ['chat', 'streaming'];

async function main() {
  if (await prisma.model.findUnique({ where: { id: MODEL.id }, select: { id: true } })) {
    console.log(`- ${MODEL.id} is already in the catalog - left unchanged`);
    return;
  }
  await prisma.provider.upsert({ where: { id: PROVIDER.id }, create: PROVIDER, update: {} });
  await prisma.model.create({
    data: {
      ...MODEL,
      capabilities: { create: CAPABILITIES.map((capability) => ({ capability, status: 'declared' as const, source: 'Declared by ApiTradeX - not yet verified' })) },
    },
  });
  console.log(`[ok] Added ${MODEL.id} to the catalog`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
