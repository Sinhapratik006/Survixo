/**
 * Public list prices for chat models, in USD per 1M tokens, used to estimate
 * what a Playground request costs. These are estimates: the provider's own
 * bill is the authority (cached input, batch and regional prices differ).
 *
 * A model id is matched to the longest prefix below, after removing any
 * vendor prefix ("openai/gpt-4o" → "gpt-4o", "models/gemini-…" → "gemini-…"),
 * so dated ids such as "gpt-4o-2024-08-06" use the "gpt-4o" price. Order does
 * not matter: the longest match wins, so "gpt-4o-mini" beats "gpt-4o".
 * Update this table when providers change their prices.
 */
const PRICES: Record<string, [input: number, output: number]> = {
  // OpenAI
  'gpt-5': [1.25, 10],
  'gpt-5-mini': [0.25, 2],
  'gpt-5-nano': [0.05, 0.4],
  'gpt-4.1': [2, 8],
  'gpt-4.1-mini': [0.4, 1.6],
  'gpt-4.1-nano': [0.1, 0.4],
  'gpt-4o': [2.5, 10],
  'gpt-4o-mini': [0.15, 0.6],
  'gpt-4-turbo': [10, 30],
  'gpt-4': [30, 60],
  'gpt-3.5-turbo': [0.5, 1.5],
  o1: [15, 60],
  'o1-mini': [1.1, 4.4],
  o3: [2, 8],
  'o3-mini': [1.1, 4.4],
  'o4-mini': [1.1, 4.4],
  // Anthropic
  'claude-opus-4': [15, 75],
  'claude-opus-4-5': [5, 25],
  'claude-sonnet-4': [3, 15],
  'claude-haiku-4-5': [1, 5],
  'claude-3-7-sonnet': [3, 15],
  'claude-3-5-sonnet': [3, 15],
  'claude-3-5-haiku': [0.8, 4],
  'claude-3-opus': [15, 75],
  'claude-3-haiku': [0.25, 1.25],
  // Google
  'gemini-2.5-pro': [1.25, 10],
  'gemini-2.5-flash': [0.3, 2.5],
  'gemini-2.5-flash-lite': [0.1, 0.4],
  'gemini-2.0-flash': [0.1, 0.4],
  'gemini-2.0-flash-lite': [0.075, 0.3],
  'gemini-1.5-pro': [1.25, 5],
  'gemini-1.5-flash': [0.075, 0.3],
  // xAI
  'grok-4': [3, 15],
  'grok-3': [3, 15],
  'grok-3-mini': [0.3, 0.5],
  // DeepSeek
  'deepseek-chat': [0.27, 1.1],
  'deepseek-reasoner': [0.55, 2.19],
  // Mistral
  'mistral-large': [2, 6],
  'mistral-medium': [0.4, 2],
  'mistral-small': [0.1, 0.3],
  codestral: [0.3, 0.9],
  // Groq-hosted open models
  'llama-3.3-70b': [0.59, 0.79],
  'llama-3.1-8b': [0.05, 0.08],
};

/** Strip vendor prefixes and casing so provider ids match the table. */
function normalize(modelId: string): string {
  let id = modelId.trim().toLowerCase();
  if (id.startsWith('models/')) id = id.slice('models/'.length);
  const slash = id.lastIndexOf('/');
  if (slash >= 0) id = id.slice(slash + 1);
  return id;
}

/** USD per 1M tokens for a model, or null when its price is not known. */
export function modelPrice(modelId: string): { inputPerM: number; outputPerM: number } | null {
  const id = normalize(modelId);
  let best: string | null = null;
  for (const key of Object.keys(PRICES)) {
    // A prefix must end at a boundary: "o1" matches "o1-2024-12-17" but not "o1x".
    if ((id === key || id.startsWith(`${key}-`) || id.startsWith(`${key}.`) || id.startsWith(`${key}:`)) && (!best || key.length > best.length)) best = key;
  }
  if (!best) return null;
  const [inputPerM, outputPerM] = PRICES[best]!;
  return { inputPerM, outputPerM };
}

/** Estimated cost of one request in micro-USD, or null when the model's price is not known. */
export function estimateCostMicros(modelId: string, inputTokens: number, outputTokens: number): bigint | null {
  const price = modelPrice(modelId);
  if (!price) return null;
  const usd = (Math.max(0, inputTokens) * price.inputPerM + Math.max(0, outputTokens) * price.outputPerM) / 1_000_000;
  return BigInt(Math.ceil(usd * 1_000_000));
}
