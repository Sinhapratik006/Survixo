/** API key resale is gone for good: old endpoints answer 410, stored keys can be erased, and GPU sellers keep working. */
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { eraseResaleKeys } from '../../src/scripts/eraseResaleKeys.js';
import { getApp, prisma, resetDatabase, signUp, type Client } from './helpers.js';

let user: Client;
let sellerOrgId: string;

beforeAll(async () => {
  await resetDatabase();
  user = await signUp();
  sellerOrgId = (await prisma.organization.create({ data: { name: 'Old seller', slug: 'old-seller' } })).id;
});

const GONE: Array<['get' | 'post' | 'patch' | 'del', string]> = [
  ['get', '/api/marketplace/listings'],
  ['get', '/api/marketplace/listings/abc'],
  ['post', '/api/marketplace/listings'],
  ['patch', '/api/marketplace/listings/abc'],
  ['del', '/api/marketplace/listings/abc'],
  ['post', '/api/marketplace/verify-key'],
  ['get', '/api/marketplace/payment-config'],
  ['post', '/api/marketplace/checkout'],
  ['get', '/api/marketplace/orders'],
  ['post', '/api/marketplace/orders/abc/sync'],
  ['get', '/api/marketplace/orders/abc/api-key'],
  ['get', '/api/marketplace/my-listings'],
  ['get', '/api/marketplace/my-listings/abc/api-key'],
  ['get', '/api/marketplace/my-sold-keys'],
  ['get', '/api/marketplace/seller-orders'],
  ['get', '/api/marketplace/provider-status'],
  ['post', '/api/marketplace/provider-request'],
  ['post', '/api/marketplace/pool-listings'],
  ['get', '/api/marketplace/listings/abc/pool-keys'],
  ['post', '/api/marketplace/listings/abc/pool-keys/def/revoke'],
  ['get', '/api/purchases'],
  ['post', '/api/purchases'],
  ['post', '/api/purchases/abc/order-no'],
  ['get', '/api/playground/purchased/keys'],
  ['post', '/api/playground/purchased/models'],
  ['post', '/api/playground/purchased/usage'],
  ['post', '/api/playground/purchased/chat'],
  ['post', '/api/playground/purchased/image'],
  ['post', '/api/playground/purchased/video'],
  ['post', '/api/playground/purchased/media/models'],
];

describe('key resale endpoints', () => {
  it.each(GONE)('%s %s answers 410', async (method, path) => {
    const res = await user[method](path);
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('key_resale_removed');
  });

  it('answers 410 to signed-out visitors too', async () => {
    expect((await request(getApp()).get('/api/marketplace/listings')).status).toBe(410);
  });

  it('refuses a resold playground key as an ApiTradeX key', async () => {
    const res = await user.post('/api/playground/api-key', { key: `atx_pk_${'a'.repeat(24)}_${'b'.repeat(32)}` });
    expect(res.status).toBe(403);
  });
});

describe('what stays', () => {
  it('keeps payout wallet and summary for GPU sellers, and only for signed-in users', async () => {
    expect((await request(getApp()).get('/api/marketplace/payout-summary')).status).toBe(401);
    const saved = await user.post('/api/marketplace/payout-account', { walletAddress: '5KTG3LaK18hv9u1qgvchhidnbtaHhBDGopyA6oDW4Sme', network: 'SOLANA' });
    expect(saved.status).toBe(200);
    expect((await user.get('/api/marketplace/payout-account')).body.account.walletAddress).toBe('••••4Sme');

    await prisma.organization.update({ where: { id: user.orgId }, data: { sellerBalanceMicros: 40_000_000n } });
    const summary = await user.get('/api/marketplace/payout-summary');
    expect(summary.body).toMatchObject({ availableBalanceUsd: 40, pendingPayoutCount: 0, minPayoutUsd: 25 });

    // Unverified wallet first, then a paid-out request once the team approves it.
    expect((await user.post('/api/sellers/payouts', { amountUsd: 30 })).body.error.code).toBe('payout_wallet_unverified');
    await prisma.cryptoPayoutAccount.update({ where: { orgId: user.orgId }, data: { isVerified: true } });
    expect((await user.post('/api/sellers/payouts', { amountUsd: 30 })).status).toBe(201);
    expect((await user.get('/api/marketplace/payout-summary')).body).toMatchObject({ availableBalanceUsd: 10, pendingPayoutUsd: 30 });
  });

  it("does not let a seller connect another provider's API", async () => {
    for (const baseUrl of ['https://api.openai.com/v1', 'https://api.anthropic.com/v1', 'https://generativelanguage.googleapis.com/v1beta/openai']) {
      const res = await user.post('/api/sellers/endpoints', { name: 'x', adapter: 'openai_compatible', baseUrl, apiKey: 'sk-test' });
      expect(res.status).toBe(400);
      // Offline machines cannot resolve the name, which is refused as unsafe_url.
      expect(['provider_api_not_allowed', 'unsafe_url']).toContain(res.body.error.code);
    }
    expect(await prisma.sellerEndpoint.count()).toBe(0);
  });
});

describe('erasing stored keys', () => {
  it('removes every key but keeps the orders, and does nothing without confirmation', async () => {
    const listing = await prisma.marketplaceListing.create({ data: { sellerOrgId, title: 'OpenAI', priceCents: 4500, apiKeyEncrypted: 'secret-1', apiKeyPrefix: 'sk-12345', status: 'ACTIVE' } });
    const order = await prisma.order.create({ data: { buyerOrgId: user.orgId, listingId: listing.id, amountCents: 4500, status: 'PAID', apiKeyDelivered: 'secret-2' } });
    const pool = await prisma.poolKey.create({ data: { listingId: listing.id, keyEncrypted: 'secret-3', keyHint: 'abcd', keyHash: 'h1' } });
    const me = await prisma.user.findUniqueOrThrow({ where: { email: user.email } });
    const purchase = await prisma.purchase.create({ data: { userId: me.id, userEmail: user.email, listingId: listing.id, orderId: order.id, apiKey: 'secret-4', amountCents: 4500 } });
    const log = await prisma.auditLog.create({ data: { action: 'marketplace.listing.updated', metadata: { apiKey: 'secret-5', title: 'OpenAI' } } });

    const expected = { listings: 1, poolKeys: 1, orders: 1, purchases: 1, auditEntries: 1 };
    expect(await eraseResaleKeys(false)).toEqual(expected);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).apiKeyDelivered).toBe('secret-2');

    expect(await eraseResaleKeys(true)).toEqual(expected);
    expect(await prisma.marketplaceListing.findUniqueOrThrow({ where: { id: listing.id } })).toMatchObject({ apiKeyEncrypted: '', apiKeyPrefix: null, status: 'ARCHIVED', priceCents: 4500 });
    expect(await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ apiKeyDelivered: null, status: 'PAID', amountCents: 4500 });
    expect(await prisma.poolKey.findUniqueOrThrow({ where: { id: pool.id } })).toMatchObject({ keyEncrypted: '', keyHint: '', status: 'REVOKED' });
    expect(await prisma.purchase.findUniqueOrThrow({ where: { id: purchase.id } })).toMatchObject({ apiKey: null, amountCents: 4500 });
    expect((await prisma.auditLog.findUniqueOrThrow({ where: { id: log.id } })).metadata).toEqual({ title: 'OpenAI' });
    expect(await eraseResaleKeys(false)).toEqual({ listings: 0, poolKeys: 0, orders: 0, purchases: 0, auditEntries: 0 });
  });
});
