/**
 * Card top-ups end to end: checkout -> signed webhook / buyer return -> balance.
 * Dodo is faked at `fetch`, so nothing leaves the machine. The live base URL is
 * used on purpose: test-mode payments are credited as demo credit, not money.
 */
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { secretBytes } = vi.hoisted(() => {
  const secretBytes = Buffer.alloc(24, 9);
  process.env.DODO_PAYMENTS_BASE_URL = 'https://live.dodopayments.com';
  process.env.DODO_PAYMENTS_API_KEY = 'fake-key';
  process.env.DODO_PAYMENTS_PRODUCT_ID = 'pdt_fake';
  // Empty, not deleted: real product ids in a local .env would fill them in again.
  for (const n of [10, 25, 50, 100]) process.env[`DODO_PAYMENTS_PRODUCT_ID_${n}`] = '';
  process.env.DODO_PAYMENTS_WEBHOOK_KEY = `whsec_${secretBytes.toString('base64')}`;
  return { secretBytes };
});

import { getApp, ledgerConsistent, prisma, resetDatabase, signUp, type Client } from './helpers.js';

interface FakePayment { payment_id: string; status: string; total_amount: number; currency: string; checkout_session_id: string }
let checkouts: Array<Record<string, any>> = [];
let payments: Record<string, FakePayment> = {};
let refunds: string[] = [];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
  const { origin, pathname } = new URL(input);
  if (origin !== 'https://live.dodopayments.com') throw new Error(`unexpected request to ${input}`);
  if (init.method === 'POST' && pathname === '/checkouts') {
    checkouts.push(JSON.parse(String(init.body)));
    const id = `cks_${checkouts.length}`;
    return json({ session_id: id, checkout_url: `https://checkout.example/${id}` });
  }
  if (init.method === 'POST' && pathname === '/refunds') {
    refunds.push(JSON.parse(String(init.body)).payment_id);
    return json({});
  }
  const [, kind, id] = pathname.split('/');
  if (kind === 'payments' && payments[id!]) return json(payments[id!]);
  if (kind === 'checkouts') return json({ payment_id: Object.values(payments).find((p) => p.checkout_session_id === id)?.payment_id ?? null });
  return json({}, 404);
});
afterAll(() => vi.unstubAllGlobals());

function pay(id: string, session: string, cents: number, status = 'succeeded') {
  payments[id] = { payment_id: id, status, total_amount: cents, currency: 'USD', checkout_session_id: session };
}

function webhook(type: string, data: object, key = secretBytes) {
  const body = JSON.stringify({ type, data });
  const ts = String(Math.floor(Date.now() / 1000));
  const signature = `v1,${createHmac('sha256', key).update(`msg_1.${ts}.${body}`).digest('base64')}`;
  return request(getApp())
    .post('/api/marketplace/webhooks/dodo')
    .set({ 'content-type': 'application/json', 'webhook-id': 'msg_1', 'webhook-timestamp': ts, 'webhook-signature': signature })
    .send(body);
}

const balance = async (c: Client) => (await c.get('/api/billing/overview')).body.balanceUsd as number;

describe('card top-ups', () => {
  let client: Client;
  let start: number;
  let topUpId: string;

  beforeEach(async () => {
    await resetDatabase();
    checkouts = [];
    payments = {};
    refunds = [];
    client = await signUp();
    start = await balance(client);
    const res = await client.post('/api/billing/topups', { amountUsd: 25, method: 'card' });
    expect(res.status).toBe(201);
    expect(res.body.checkoutUrl).toBe('https://checkout.example/cks_1');
    topUpId = res.body.topUpId;
  });

  it('fixes the amount and return page server-side', () => {
    expect(checkouts[0]).toMatchObject({
      product_cart: [{ product_id: 'pdt_fake', quantity: 1, amount: 2500 }],
      return_url: `http://localhost:5173/app/billing?topup=${topUpId}`,
      feature_flags: { allow_discount_code: false },
    });
  });

  it('credits once across repeated webhooks and the buyer returning', async () => {
    pay('pay_1', 'cks_1', 2500);
    const results = await Promise.all([
      webhook('payment.succeeded', { payment_id: 'pay_1' }),
      webhook('payment.succeeded', { payment_id: 'pay_1' }),
      client.post(`/api/billing/topups/${topUpId}/sync`),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await balance(client)).toBe(start + 25);
    expect(refunds).toEqual([]);
    expect(await ledgerConsistent(client.orgId)).toBe(true);
  });

  it('credits on return even if the webhook never arrives', async () => {
    pay('pay_1', 'cks_1', 2500);
    const res = await client.post(`/api/billing/topups/${topUpId}/sync`);
    expect(res.body.topUp).toMatchObject({ status: 'PAID', amountUsd: 25, isTest: false });
    expect(await balance(client)).toBe(start + 25);
  });

  it('ignores a badly signed webhook and one whose payment has not succeeded', async () => {
    pay('pay_1', 'cks_1', 2500);
    const forged = await webhook('payment.succeeded', { payment_id: 'pay_1' }, Buffer.alloc(24, 1));
    expect(forged.status).toBeGreaterThanOrEqual(400);
    pay('pay_1', 'cks_1', 2500, 'processing');
    await webhook('payment.succeeded', { payment_id: 'pay_1' });
    expect(await balance(client)).toBe(start);
  });

  it('refunds an underpayment instead of crediting it', async () => {
    pay('pay_1', 'cks_1', 100);
    await webhook('payment.succeeded', { payment_id: 'pay_1' });
    expect(refunds).toEqual(['pay_1']);
    expect(await balance(client)).toBe(start);
  });

  it('still credits a retry that succeeds after a failed attempt', async () => {
    pay('pay_1', 'cks_1', 2500, 'failed');
    await webhook('payment.failed', { payment_id: 'pay_1' });
    expect((await prisma.topUp.findUniqueOrThrow({ where: { id: topUpId } })).status).toBe('FAILED');
    pay('pay_2', 'cks_1', 2500);
    await webhook('payment.succeeded', { payment_id: 'pay_2' });
    expect(await balance(client)).toBe(start + 25);
  });

  it('takes a refunded top-up back out once', async () => {
    pay('pay_1', 'cks_1', 2500);
    await webhook('payment.succeeded', { payment_id: 'pay_1' });
    await webhook('refund.succeeded', { payment_id: 'pay_1', is_partial: false });
    await webhook('refund.succeeded', { payment_id: 'pay_1', is_partial: false });
    expect(await balance(client)).toBe(start);
    expect(await ledgerConsistent(client.orgId)).toBe(true);
  });

  it("does not let another workspace see or sync someone else's top-up", async () => {
    const other = await signUp();
    expect((await other.post(`/api/billing/topups/${topUpId}/sync`)).status).toBe(404);
  });
});
