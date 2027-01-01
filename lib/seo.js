/**
 * Per-route <head> metadata (title, description, robots) used by
 * `components/Seo.js`, which `_app.js` renders on every page — including while
 * the session gate is still showing its spinner, so crawlers and link
 * previews always get real metadata in the static HTML.
 *
 * `npm run sitemap` rebuilds public/sitemap.xml from this file (Vercel does it on
 * every build). Every private route must be disallowed in public/robots.txt.
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.apitradex.com').replace(/\/$/, '');
export const SITE_NAME = 'ApiTradeX';
export const DEFAULT_IMAGE = `${SITE_URL}/logo.png`;
/** Bump when page content changes meaningfully; feeds dateModified in JSON-LD. */
export const LAST_UPDATED = '2027-01-01';

const DEFAULT_DESCRIPTION =
  'ApiTradeX is a marketplace for AI inference: call open-weights models served by independent sellers through one OpenAI-compatible API, and pay per token.';

export const ROUTES = {
  '/': {
    title: 'ApiTradeX | OpenAI-Compatible API for Open-Source LLMs',
    description:
      'Call open-source LLMs served by independent GPU owners through one OpenAI-compatible API. Prepaid, billed per token, and failed requests are free.',
    index: true,
  },
  '/models': {
    title: 'Open-Source LLM API Pricing per 1M Tokens | ApiTradeX',
    description:
      'See the open-weights models available on ApiTradeX, with input and output prices per million tokens, context window and number of seller offers.',
    index: true,
  },
  '/docs': {
    title: 'API Docs: Use the OpenAI SDK With Open Models | ApiTradeX',
    description:
      'Call open-weights models with the OpenAI SDK. Quickstart code for Python, Node.js and curl, plus the base URL, authentication, spend limits and error codes.',
    index: true,
  },
  '/sell-inference': {
    title: 'Earn Money With Your GPU: Sell AI Inference | ApiTradeX',
    description:
      'Run an open-weights model with vLLM, Ollama or llama.cpp, set your price per token and keep 90% of each request. Step-by-step setup guide.',
    index: true,
  },
  '/faq': {
    title: 'LLM API FAQ: Tokens, Pricing and GPUs | ApiTradeX',
    description:
      'Clear answers to common questions: what an OpenAI-compatible API is, how token pricing works, how much VRAM an LLM needs and how to earn from your GPU.',
    index: true,
  },
  '/legal': {
    title: 'Terms of Service | ApiTradeX',
    description:
      'Read the ApiTradeX terms of service covering accounts, API usage, prepaid billing and seller payouts.',
    index: true,
    updated: '2026-12-30',
  },
  '/privacy': {
    title: 'Privacy Policy | ApiTradeX',
    description:
      'What ApiTradeX collects, how prompts, API keys and payments are handled, which services process your data, and how to request a copy or deletion.',
    index: true,
    updated: '2026-12-30',
  },
  '/forgot-password': { title: 'Reset your password | ApiTradeX', description: DEFAULT_DESCRIPTION, index: false },
  '/reset-password': { title: 'Choose a new password | ApiTradeX', description: DEFAULT_DESCRIPTION, index: false },
  '/login': { title: 'Sign in | ApiTradeX', description: DEFAULT_DESCRIPTION, index: false },
  '/signup': { title: 'Create an account | ApiTradeX', description: DEFAULT_DESCRIPTION, index: false },
  // Prerendered model pages turn indexing on themselves (lib/modelSeo.js).
  '/market/[id]': { title: 'Model details | ApiTradeX', index: false },
  // Stand-in for models added since the last build, and for ids that do not exist.
  '/market/view': { title: 'Model details | ApiTradeX', index: false },
  // Signed-in app screens: useful titles in the tab, but kept out of search.
  '/app/keys': { title: 'API keys | ApiTradeX', index: false },
  '/app/billing': { title: 'Add funds | ApiTradeX', index: false },
  '/app/usage': { title: 'Usage | ApiTradeX', index: false },
  '/dashboard': { title: 'Dashboard | ApiTradeX', index: false },
  '/profile': { title: 'Profile | ApiTradeX', index: false },
  '/messages': { title: 'Messages | ApiTradeX', index: false },
  '/buyer': { title: 'Buyer | ApiTradeX', index: false },
  '/seller/dashboard': { title: 'Seller | ApiTradeX', index: false },
  '/seller/payouts': { title: 'Payouts | ApiTradeX', index: false },
  '/admin/messages': { title: 'Admin messages | ApiTradeX', index: false },
};

/** Metadata for a Next.js route pattern (router.pathname). Unknown routes are noindex. */
export function routeMeta(pathname) {
  const meta = ROUTES[pathname] || { title: SITE_NAME, index: false };
  return { description: DEFAULT_DESCRIPTION, ...meta };
}

export const X_PROFILE_URL = 'https://x.com/APITradex';
export const X_HANDLE = '@APITradex';

export const ORGANIZATION_LD = {
  '@type': 'Organization',
  '@id': `${SITE_URL}/#organization`,
  name: SITE_NAME,
  url: SITE_URL,
  logo: DEFAULT_IMAGE,
  sameAs: [X_PROFILE_URL],
};

/** schema.org breadcrumb: Home, then each [name, path]. */
export function breadcrumbLd(trail) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: [['Home', '/'], ...trail].map(([name, path], i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name,
      item: `${SITE_URL}${path}`,
    })),
  };
}
