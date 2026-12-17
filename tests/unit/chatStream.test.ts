import { expect, it } from 'vitest';
import { readChatStream } from '../../lib/chatStream.js';

/** A stream that delivers `text` in pieces of `size` bytes, then ends or fails. */
function streamOf(text: string, size = 7, fail = false) {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  return new ReadableStream({
    pull(c) {
      if (at < bytes.length) c.enqueue(bytes.slice(at, (at += size)));
      else if (fail) c.error(new Error('network'));
      else c.close();
    },
  });
}
const event = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
const text = (content: string) => event({ choices: [{ delta: { content }, finish_reason: null }] });

it('joins pieces split anywhere, even inside a character', async () => {
  const seen: string[] = [];
  const all =
    text('Héllo ') + text('世界 👋') + event({ choices: [{ delta: {}, finish_reason: 'stop' }] }) +
    event({ choices: [], usage: { prompt_tokens: 3, completion_tokens: 5 }, apitradex: { cost_usd: 0.01 } }) + 'data: [DONE]\n\n';
  for (const size of [1, 7, 10_000]) {
    const r = await readChatStream(streamOf(all, size), (s: string) => seen.push(s));
    expect(r).toEqual({ content: 'Héllo 世界 👋', finishReason: 'stop', usage: { prompt_tokens: 3, completion_tokens: 5 }, meta: { cost_usd: 0.01 }, error: null });
  }
  expect(seen).toContain('Héllo ');
});

it('keeps the partial reply when the server reports an interruption', async () => {
  const r = await readChatStream(streamOf(text('part') + event({ error: { code: 'x', message: 'cut' } }) + 'data: [DONE]\n\n'));
  expect(r.content).toBe('part');
  expect(r.error).toEqual({ code: 'x', message: 'cut' });
});

it('reports a dropped connection, whether it ends early or fails', async () => {
  for (const fail of [false, true]) {
    const r = await readChatStream(streamOf(text('part'), 7, fail));
    expect(r.content).toBe('part');
    expect(r.error?.code).toBe('stream_interrupted');
  }
});
