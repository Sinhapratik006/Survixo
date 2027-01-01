/**
 * Model data for prerendered pages. robots.txt keeps crawlers out of /api, so
 * without this they only ever see "Loading models…".
 *
 * Runs at build time (or in `next dev`), never in the browser. Only the fields
 * below go into the HTML; seller names stay out of it on purpose.
 */
const TIMEOUT_MS = 12_000;
const ATTEMPTS = 2;

function apiOrigins() {
  if (process.env.NODE_ENV === 'development') return [process.env.API_ORIGIN || 'http://localhost:8787'];
  const origins = [
    process.env.NEXT_PUBLIC_API_ORIGIN || 'https://api.apitradex.com',
    'https://survixo-1.onrender.com',
  ];
  return [...new Set(origins.map((o) => o.replace(/\/+$/, '')))];
}

export function toPublicModel(m) {
  return {
    id: m.id,
    name: m.name,
    provider: { id: m.provider.id, name: m.provider.name },
    description: m.description ?? null,
    contextWindow: m.contextWindow ?? null,
    maxOutputTokens: m.maxOutputTokens ?? null,
    capabilities: (m.capabilities ?? []).map((c) => ({ capability: c.capability })),
    baseline: m.baseline ? { inputPerM: m.baseline.inputPerM, outputPerM: m.baseline.outputPerM } : null,
    bestOffer: m.bestOffer ? { inputPerM: m.bestOffer.inputPerM, outputPerM: m.bestOffer.outputPerM } : null,
    offerCount: m.offerCount ?? 0,
  };
}

async function load() {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    for (const origin of apiOrigins()) {
      try {
        const res = await fetch(`${origin}/api/models?limit=100`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.json();
        return {
          models: body.data.filter((m) => !m.isDemo).map(toPublicModel),
          asOf: String(body.generatedAt ?? new Date().toISOString()).slice(0, 10),
        };
      } catch (err) {
        console.warn(`[models] ${origin} did not answer (attempt ${attempt}): ${err.message}`);
      }
    }
  }
  // The API being down must not stop a deploy: pages load their data in the browser instead.
  console.warn('[models] No model data: pages are built without models or prices.');
  return { models: [], asOf: null };
}

let cached = null;

/** { models, asOf: 'YYYY-MM-DD' | null }. One build worker asks the API once. */
export function getPublicModels() {
  if (process.env.NODE_ENV === 'development') return load();
  const now = Date.now();
  if (!cached || now - cached.at > 60_000) cached = { at: now, promise: load() };
  return cached.promise;
}

/** Static export cannot refresh pages by itself; a normal Next server can. */
export const IS_EXPORT = process.env.NEXT_OUTPUT_EXPORT === 'true';
export const REVALIDATE = IS_EXPORT ? {} : { revalidate: 300 };
