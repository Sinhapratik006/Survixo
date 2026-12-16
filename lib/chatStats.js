/** Output tokens per second over the whole response time, or null when it can't be worked out. */
export function replySpeed(m) {
  const tokens = m?.usage?.outputTokens;
  return tokens > 0 && m.latencyMs > 0 ? tokens / (m.latencyMs / 1000) : null;
}

const average = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);

/** How the chat replies in this conversation performed. Images and videos are left out. */
export function chatPerformance(messages) {
  const replies = messages.filter((m) => m.role === 'assistant' && !m.kind);
  // A reply still being written has no response time yet.
  const good = replies.filter((m) => !m.error && m.latencyMs != null);
  return {
    last: good[good.length - 1] ?? null,
    replies: good.length,
    failed: replies.filter((m) => m.error).length,
    avgLatencyMs: average(good.map((m) => m.latencyMs)),
    avgSpeed: average(good.map(replySpeed).filter((v) => v != null)),
  };
}

/** A number typed by the user, kept within limits; undefined when left empty. */
export function numberOrDefault(value, min, max) {
  if (value === '' || value == null) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined;
}
