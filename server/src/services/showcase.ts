/**
 * Which catalog models the site shows.
 *
 * ApiTradeX showcases open-weights models served by independent GPU owners.
 * Closed models (OpenAI, Anthropic, Gemini) can still be routed and called
 * through /v1 by their exact model id, but they are never listed: not in the
 * public catalog, model pages, providers list, benchmarks, recommendations or
 * the /v1/models listing. Only platform admins can create offers for them.
 */

const HIDDEN_PROVIDER_IDS = new Set(['openai', 'anthropic']);
/** Closed model families, matched on the model id, whatever provider row they sit under. */
const HIDDEN_MODEL_ID = /^(gpt|chatgpt|o[1-9]|claude|gemini)([-.]|$)/i;

export function isShowcasedModel(m: { id: string; providerId?: string | null; provider?: { id: string } | null }): boolean {
  const providerId = (m.providerId ?? m.provider?.id ?? '').toLowerCase();
  if (HIDDEN_PROVIDER_IDS.has(providerId)) return false;
  return !HIDDEN_MODEL_ID.test(m.id);
}

export function isShowcasedProvider(providerId: string): boolean {
  return !HIDDEN_PROVIDER_IDS.has(providerId.toLowerCase());
}
