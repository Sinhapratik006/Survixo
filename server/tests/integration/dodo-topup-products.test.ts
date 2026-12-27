/** Card top-ups with one fixed-price Dodo product per amount and no "Pay What You Want" product. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.DODO_PAYMENTS_BASE_URL = 'https://live.dodopayments.com';
  process.env.DODO_PAYMENTS_API_KEY = 'fake-key';
  process.env.DODO_PAYMENTS_WEBHOOK_KEY = 'whsec_ZmFrZQ==';
  process.env.DODO_PAYMENTS_PRODUCT_ID = '';
  for (const n of [10, 25, 50, 100]) process.env[`DODO_PAYMENTS_PRODUCT_ID_${n}`] = `pdt_${n}`;
});

import { prisma, resetDatabase, signUp, type Client } from './helpers.js';

const carts: unknown[] = [];
vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
  if (input !== 'https://live.dodopayments.com/checkouts') throw new Error(`unexpected request to ${input}`);
  carts.push(JSON.parse(String(init.body)).product_cart);
  return new Response(JSON.stringify({ session_id: `cks_${carts.length}`, checkout_url: 'https://checkout.example/x' }));
});
afterAll(() => vi.unstubAllGlobals());

let client: Client;
beforeAll(async () => {
  await resetDatabase();
  client = await signUp();
});

it('charges each amount with its own product', async () => {
  expect((await client.get('/api/billing/overview')).body.topUps.card).toBe(true);
  for (const amountUsd of [10, 25, 50, 100]) {
    expect((await client.post('/api/billing/topups', { amountUsd, method: 'card' })).status).toBe(201);
  }
  expect(carts).toEqual([10, 25, 50, 100].map((n) => [{ product_id: `pdt_${n}`, quantity: 1 }]));
});

it('refuses an amount that has no product, and leaves no top-up behind', async () => {
  const before = await prisma.topUp.count();
  const res = await client.post('/api/billing/topups', { amountUsd: 30, method: 'card' });
  expect(res.status).toBe(400);
  expect(res.body.error.code).toBe('amount_not_available');
  expect(await prisma.topUp.count()).toBe(before);
});
