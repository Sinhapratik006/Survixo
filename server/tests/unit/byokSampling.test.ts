import { beforeEach, expect, it, vi } from 'vitest';

const sent: any[] = [];
vi.mock('../../src/security/ssrf.js', async (original) => ({
  ...(await original<object>()),
  safeFetch: async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: 'hi' } }], content: [], candidates: [] }));
  },
  readCapped: (res: Response) => res.text(),
}));
const { getByokProvider } = await import('../../src/services/byok/providers.js');

const body = async (provider: string, extra: object, model = 'm') => {
  await getByokProvider(provider)!.chat('key', { model, messages: [{ role: 'user', content: 'hi' }], maxTokens: 50, ...extra }, new AbortController().signal);
  return sent.at(-1);
};
beforeEach(() => void (sent.length = 0));

it('sends temperature and top P in each provider’s own format', async () => {
  const both = { temperature: 0.3, topP: 0.8 };
  expect(await body('groq', both)).toMatchObject({ max_tokens: 50, temperature: 0.3, top_p: 0.8 });
  expect(await body('openai', both, 'gpt-4o')).toMatchObject({ max_completion_tokens: 50, temperature: 0.3, top_p: 0.8 });
  expect((await body('gemini', both)).generationConfig).toEqual({ maxOutputTokens: 50, temperature: 0.3, topP: 0.8 });
});

it('leaves out what a model refuses', async () => {
  const reasoning = await body('openai', { temperature: 0.3, topP: 0.8 }, 'gpt-5');
  expect(reasoning).not.toHaveProperty('temperature');
  expect(reasoning).not.toHaveProperty('top_p');
  const claude = await body('anthropic', { temperature: 0.3, topP: 0.8 });
  expect(claude).toMatchObject({ temperature: 0.3 });
  expect(claude).not.toHaveProperty('top_p');
  expect(await body('anthropic', { topP: 0.8 })).toMatchObject({ top_p: 0.8 });
});

it('sends neither when the user left both alone', async () => {
  for (const p of ['groq', 'openai', 'anthropic']) {
    const b = await body(p, {});
    expect(b).not.toHaveProperty('temperature');
    expect(b).not.toHaveProperty('top_p');
  }
});
