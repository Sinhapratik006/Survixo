/**
 * Per-route <head> metadata (title, description, robots) used by
 * `components/Seo.js`, which `_app.js` renders on every page — including while
 * the session gate is still showing its spinner, so crawlers and link
 * previews always get real metadata in the static HTML.
 *
 * Keep `public/sitemap.xml` and `public/robots.txt` in sync with this file:
 * every `index: true` route belongs in the sitemap, every private route is
 * disallowed in robots.txt.
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.apitradex.com').replace(/\/$/, '');
export const SITE_NAME = 'ApiTradeX';
export const DEFAULT_IMAGE = `${SITE_URL}/logo.png`;
/** Bump when page content changes meaningfully; feeds dateModified in JSON-LD. */
export const LAST_UPDATED = '2026-12-07';

const DEFAULT_DESCRIPTION =
  'ApiTradeX is a marketplace to buy and sell AI model API keys, and to call open-weights models like Llama, Mistral, Qwen and DeepSeek served by independent GPU owners through one OpenAI-compatible API.';

export const ROUTES = {
  '/': {
    title: 'ApiTradeX | API Key Marketplace and Open-Weights Inference',
    description:
      'Buy and sell AI model API keys below face value, and call open-weights models like Llama, Mistral and DeepSeek served by independent GPU owners through one OpenAI-compatible API.',
    index: true,
  },
  '/models': {
    title: 'AI Model Prices & Offers | ApiTradeX',
    description:
      'Compare live per-million-token prices for Llama, Mistral, Qwen, DeepSeek, Gemma and other open-weights models, served by independent GPU owners. Filter by provider, context window and capability.',
    index: true,
  },
  '/marketplace': {
    title: 'API Key Marketplace | ApiTradeX',
    description:
      'Browse API keys for AI models listed below face value. Each key is checked live before listing, sells to one buyer and unlocks once payment is verified.',
    index: true,
  },
  '/docs': {
    title: 'API Documentation | ApiTradeX',
    description:
      'Guides for the ApiTradeX inference API: quickstart, authentication, routing policies, budget guards, error codes and selling inference from your own hardware.',
    index: true,
  },
  '/sell-inference': {
    title: 'Sell Your GPU Time: Host Open Models | ApiTradeX',
    description:
      'Run an open-weights model on vLLM, Ollama or llama.cpp, connect it to ApiTradeX, set your price per token and get paid in USDT. Step-by-step setup guide.',
    index: true,
  },
  '/legal': {
    title: 'Terms of Service | ApiTradeX',
    description:
      'Read the ApiTradeX terms of service covering accounts, API usage, prepaid billing, marketplace purchases and seller payouts.',
    index: true,
  },
  '/privacy': {
    title: 'Privacy Policy | ApiTradeX',
    description:
      'What ApiTradeX collects, how prompts, API keys and payments are handled, which services process your data, and how to request a copy or deletion.',
    index: true,
  },
  '/forgot-password': { title: 'Reset your password | ApiTradeX', description: DEFAULT_DESCRIPTION, index: false },
  '/reset-password': { title: 'Choose a new password | ApiTradeX', description: DEFAULT_DESCRIPTION, index: false },
  '/login': { title: 'Sign in | ApiTradeX', description: DEFAULT_DESCRIPTION, index: false },
  '/signup': { title: 'Create an account | ApiTradeX', description: DEFAULT_DESCRIPTION, index: false },
  '/market/[id]': { title: 'Model details | ApiTradeX', description: DEFAULT_DESCRIPTION, index: true },
  // Listings come and go as keys sell, so they stay out of search.
  '/marketplace/[id]': { title: 'API key listing | ApiTradeX', index: false },
  // Signed-in app screens: useful titles in the tab, but kept out of search.
  '/app/keys': { title: 'API keys | ApiTradeX', index: false },
  '/app/billing': { title: 'Add funds | ApiTradeX', index: false },
  '/app/usage': { title: 'Usage | ApiTradeX', index: false },
  '/dashboard': { title: 'Dashboard | ApiTradeX', index: false },
  '/profile': { title: 'Profile | ApiTradeX', index: false },
  '/messages': { title: 'Messages | ApiTradeX', index: false },
  '/buyer/marketplace': { title: 'Buyer | ApiTradeX', index: false },
  '/seller/dashboard': { title: 'Seller | ApiTradeX', index: false },
  '/seller/create': { title: 'Create listing | ApiTradeX', index: false },
  '/seller/listing/[id]': { title: 'Listing | ApiTradeX', index: false },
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
