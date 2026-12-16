import { expect, it } from 'vitest';
import { chatPerformance, numberOrDefault, replySpeed } from '../../lib/chatStats.js';

const reply = (latencyMs: number, outputTokens: number) => ({ role: 'assistant', latencyMs, usage: { inputTokens: 1, outputTokens } });

it('works out speed, averages and failures, ignoring media and unfinished replies', () => {
  const last = reply(4000, 100);
  const p = chatPerformance([
    { role: 'user' }, reply(2000, 100), { role: 'assistant', error: { message: 'x' } }, last,
    { role: 'assistant', kind: 'image', latencyMs: 9000 }, { role: 'assistant', content: 'still writ' },
  ]);
  expect(p).toEqual({ last, replies: 2, failed: 1, avgLatencyMs: 3000, avgSpeed: 37.5 });
  expect(chatPerformance([])).toEqual({ last: null, replies: 0, failed: 0, avgLatencyMs: null, avgSpeed: null });
});

it('gives no speed without tokens or time', () => {
  expect(replySpeed({ latencyMs: 100 })).toBeNull();
  expect(replySpeed(reply(0, 10))).toBeNull();
});

it('keeps parameters in range and leaves empty ones out', () => {
  expect(['', 'abc', '0', '5', '-1', '0.7'].map((v) => numberOrDefault(v, 0, 2))).toEqual([undefined, undefined, 0, 2, 0, 0.7]);
});
