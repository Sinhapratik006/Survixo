import { beforeAll, describe, expect, it } from 'vitest';
import { createApiKey, createDemoSeller, prisma, resetDatabase, seedModels, signUp, v1, type Client } from './helpers.js';

const MODEL = 'llama-3.1-8b-instruct';
const CHECK = '/api/playground/api-key';
const chat = { model: MODEL, messages: [{ role: 'user', content: 'Hello' }], max_tokens: 32 };
let user: Client;
let stranger: Client;

beforeAll(async () => {
  await resetDatabase();
  await seedModels();
  await createDemoSeller({ slug: 'seller', models: [MODEL], inputPriceUsd: 0.05, outputPriceUsd: 0.08 });
  user = await signUp();
  stranger = await signUp();
});

describe('own nxv_ keys in the Playground', () => {
  it('accepts a pasted key, then chats by id and records the spend on that key', async () => {
    const key = await createApiKey(user);
    const checked = await user.post(CHECK, { key: key.secret });
    expect(checked.status).toBe(200);
    expect(checked.body).toMatchObject({ id: key.id, label: 'test key', spentUsd: 0 });
    expect(JSON.stringify(checked.body)).not.toContain(key.secret);

    const res = await user.post(`${CHECK}/${key.id}/chat`, chat);
    expect(res.status).toBe(200);
    const row = await prisma.inferenceRequest.findUniqueOrThrow({ where: { id: res.body.apitradex.request_id } });
    expect(row).toMatchObject({ apiKeyId: key.id, orgId: user.orgId, source: 'PLAYGROUND', status: 'SUCCESS' });
    expect((await prisma.apiKey.findUniqueOrThrow({ where: { id: key.id } })).spentMicros).toBe(row.costMicros);

    const streamed = await user.post(`${CHECK}/${key.id}/chat`, { ...chat, stream: true });
    expect(streamed.headers['content-type']).toMatch(/text\/event-stream/);
  });

  it('says when a seller cannot stream, and still answers without streaming', async () => {
    const key = await createApiKey(user);
    await prisma.offer.updateMany({ data: { verifiedCapabilities: ['chat'] } });
    try {
      const streamed = await user.post(`${CHECK}/${key.id}/chat`, { ...chat, stream: true });
      expect(streamed.body.error.code).toBe('no_eligible_offer');
      // The Playground page looks for this word before it retries.
      expect(streamed.body.error.message).toMatch(/streaming/i);
      const whole = await user.post(`${CHECK}/${key.id}/chat`, chat);
      expect(whole.status).toBe(200);
      expect(whole.body.choices[0].message.content).toBeTruthy();
      expect(whole.body.apitradex.cost_usd).toBeGreaterThan(0);
    } finally {
      await prisma.offer.updateMany({ data: { verifiedCapabilities: ['chat', 'streaming'] } });
    }
  });

  it("rejects another account's key, by plaintext and by id", async () => {
    const key = await createApiKey(user);
    for (const res of [
      await stranger.post(CHECK, { key: key.secret }),
      await stranger.post(CHECK, { id: key.id }),
      await stranger.post(`${CHECK}/${key.id}/chat`, chat),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('invalid_api_key');
    }
  });

  it('explains that the shortened key from the keys page cannot be used', async () => {
    const key = await createApiKey(user);
    const res = await user.post(CHECK, { key: `${key.secret.slice(0, 10)}…${key.secret.slice(-4)}` });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/not a complete API key/);
  });

  it('shows the usage of one key, for /v1 and the Playground together', async () => {
    const key = await createApiKey(user, { name: 'measured' });
    expect((await v1(key.secret).post('/v1/chat/completions', chat)).status).toBe(200);
    expect((await user.post(`${CHECK}/${key.id}/chat`, chat)).status).toBe(200);
    const summary = (await user.get(`/api/usage/summary?days=30&apiKeyId=${key.id}`)).body;
    expect(summary.totals).toMatchObject({ requests: 2, failures: 0 });
    expect(summary.totals.costUsd).toBeGreaterThan(0);
    expect(summary.byKey).toMatchObject([{ apiKeyId: key.id, name: 'measured', requests: 2 }]);
    const list = (await user.get(`/api/usage/requests?apiKeyId=${key.id}`)).body.data;
    expect(list.map((r: { source: string }) => r.source).sort()).toEqual(['API', 'PLAYGROUND']);
  });

  it('stops working once the key is revoked', async () => {
    const key = await createApiKey(user);
    await prisma.apiKey.update({ where: { id: key.id }, data: { revokedAt: new Date() } });
    const res = await user.post(`${CHECK}/${key.id}/chat`, chat);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('api_key_revoked');
    expect((await v1(key.secret).get('/v1/models')).status).toBe(401);
  });

  it("applies the key's spend cap and its rate limit, shared with /v1", async () => {
    const capped = await createApiKey(user, { name: 'capped', spendLimitUsd: 0.000001 });
    expect((await user.post(`${CHECK}/${capped.id}/chat`, chat)).status).toBe(402);

    const slow = await createApiKey(user, { name: 'slow', rpmLimit: 1 });
    // Use up the limit on /v1; a second /v1 call covers a minute boundary in between.
    await v1(slow.secret).get('/v1/models');
    await v1(slow.secret).get('/v1/models');
    expect((await user.post(`${CHECK}/${slow.id}/chat`, chat)).status).toBe(429);
  });
});
