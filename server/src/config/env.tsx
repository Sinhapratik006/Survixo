import 'dotenv/config';
import { z } from 'zod';

const bool = (def: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => (v === undefined ? def : v === 'true' || v === '1'));

const csv = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const stripTrailingSlash = (url: string) => url.replace(/\/+$/, '');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(8787),
    // Trailing slashes are stripped: code builds URLs as `${APP_URL}/path`, and
    // "https://site.com//login" is read by browsers as a different host.
    APP_URL: z.string().url().default('http://localhost:5173').transform(stripTrailingSlash),
    API_PUBLIC_URL: z.string().url().optional().transform((v) => (v ? stripTrailingSlash(v) : v)),
    // Set when the SPA calls the API on a sibling subdomain (www.example.com ->
    // api.example.com): cookies are scoped to the parent (".example.com") so the
    // SPA can read the CSRF cookie and both hosts share the session.
    COOKIE_DOMAIN: z.string().optional(),
    // Additional browser origins allowed for CORS + CSRF (e.g. the apex domain).
    EXTRA_ORIGINS: csv,
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    REDIS_URL: z.string().optional(),
    TRUST_PROXY: bool(false),

    SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
    API_KEY_PEPPER: z.string().min(32, 'API_KEY_PEPPER must be at least 32 characters'),
    ENCRYPTION_MASTER_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'ENCRYPTION_MASTER_KEY must be 32 bytes, base64-encoded'),
    ENCRYPTION_KEY_VERSION: z.coerce.number().int().positive().default(1),
    SESSION_TTL_DAYS: z.coerce.number().int().positive().default(14),

    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    GOOGLE_REDIRECT_URI: z.string().url().optional(),

    DEMO_MODE: bool(true),
    // demo = labelled, non-monetary credits (development only); off = no balance top-ups.
    // 'stripe' is accepted as 'off' so older deployments still boot after Stripe was removed.
    BILLING_MODE: z.preprocess((v) => (v === 'stripe' ? 'off' : v), z.enum(['demo', 'off']).default('demo')),
    // Inference revenue share for offer sellers (not marketplace listings —
    // those use the fixed 32/45 credit split in lib/pricing.tsx).
    PLATFORM_FEE_BPS: z.coerce.number().int().min(0).max(5000).default(500),
    SIGNUP_DEMO_CREDIT_USD: z.coerce.number().min(0).max(100).default(5),

    ALLOW_INSECURE_ENDPOINTS: bool(false),
    PRIVATE_ENDPOINT_ALLOWLIST: csv,
    ADMIN_EMAILS: csv,

    // Outgoing email (password resets). SMTP works with any provider, e.g.
    // Zoho Mail: SMTP_HOST=smtp.zoho.com SMTP_PORT=465 with an app password.
    SMTP_HOST: z.string().trim().optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(465),
    SMTP_USER: z.string().trim().optional(),
    SMTP_PASS: z.string().optional(),
    EMAIL_FROM: z.string().trim().optional(),

    // Per-IP request cap on sign-in/sign-up endpoints (all attempts, success or not).
    AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(10_000).default(20),
    // Brute-force lockout: only FAILED password logins count; success resets the email bucket.
    AUTH_LOGIN_MAX_FAILURES_PER_EMAIL: z.coerce.number().int().min(1).max(10_000).default(10),
    AUTH_LOGIN_MAX_FAILURES_PER_IP: z.coerce.number().int().min(1).max(100_000).default(50),
    AUTH_LOGIN_LOCKOUT_SECONDS: z.coerce.number().int().min(10).max(86_400).default(900),
    RUN_WORKERS: bool(true),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

    // Dodo Payments — buyer checkout for marketplace listings.
    // DODO_PAYMENTS_PRODUCT_ID is a one-time "Pay What You Want" product; each
    // checkout passes the listing's own price as the amount.
    DODO_PAYMENTS_BASE_URL: z.string().url().default('https://test.dodopayments.com'),
    DODO_PAYMENTS_API_KEY: z.string().optional(),
    DODO_PAYMENTS_WEBHOOK_KEY: z.string().optional(),
    DODO_PAYMENTS_PRODUCT_ID: z.string().optional(),
    // Fixed-price products for the Add funds amounts. An amount without one uses DODO_PAYMENTS_PRODUCT_ID.
    DODO_PAYMENTS_PRODUCT_ID_10: z.string().optional(),
    DODO_PAYMENTS_PRODUCT_ID_25: z.string().optional(),
    DODO_PAYMENTS_PRODUCT_ID_50: z.string().optional(),
    DODO_PAYMENTS_PRODUCT_ID_100: z.string().optional(),

    // On-chain USDC checkout (Base). Buyers pay the platform wallet directly;
    // the server verifies the transfer over JSON-RPC. No private key is held.
    CRYPTO_PAYMENTS_RECEIVER: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'CRYPTO_PAYMENTS_RECEIVER must be a 0x… EVM address').optional(),
    ),
    CRYPTO_PAYMENTS_NETWORK: z.enum(['base', 'base-sepolia']).default('base-sepolia'),
    CRYPTO_PAYMENTS_RPC_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
    CRYPTO_PAYMENTS_CONFIRMATIONS: z.coerce.number().int().min(1).max(200).default(5),
    // USDT on Solana, for API balance top-ups. Same wallet as components/ApiKeyPurchases.js.
    SOLANA_USDT_RECEIVER: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/).default('5KTG3LaK18hv9u1qgvchhidnbtaHhBDGopyA6oDW4Sme'),
    SOLANA_RPC_URL: z.string().url().default('https://api.mainnet-beta.solana.com'),
    CRYPTO_PAYMENTS_QUOTE_MINUTES: z.coerce.number().int().min(5).max(240).default(60),
  })
  .superRefine((v, ctx) => {
    if (v.NODE_ENV === 'production') {
      if (v.BILLING_MODE === 'demo')
        ctx.addIssue({ code: 'custom', path: ['BILLING_MODE'], message: 'Demo billing cannot run in production; set BILLING_MODE=off' });
      if (v.DEMO_MODE)
        ctx.addIssue({ code: 'custom', path: ['DEMO_MODE'], message: 'DEMO_MODE must be false in production' });
      if (!v.REDIS_URL)
        ctx.addIssue({ code: 'custom', path: ['REDIS_URL'], message: 'REDIS_URL is required in production' });
      if (v.ALLOW_INSECURE_ENDPOINTS)
        ctx.addIssue({ code: 'custom', path: ['ALLOW_INSECURE_ENDPOINTS'], message: 'Insecure endpoints are not allowed in production' });
    }
    const topUpProducts = v.DODO_PAYMENTS_PRODUCT_ID_10 && v.DODO_PAYMENTS_PRODUCT_ID_25 && v.DODO_PAYMENTS_PRODUCT_ID_50 && v.DODO_PAYMENTS_PRODUCT_ID_100;
    if (v.DODO_PAYMENTS_API_KEY && (!v.DODO_PAYMENTS_WEBHOOK_KEY || !(v.DODO_PAYMENTS_PRODUCT_ID || topUpProducts)))
      ctx.addIssue({ code: 'custom', path: ['DODO_PAYMENTS_API_KEY'], message: 'Dodo Payments also requires DODO_PAYMENTS_WEBHOOK_KEY, and either DODO_PAYMENTS_PRODUCT_ID or all of DODO_PAYMENTS_PRODUCT_ID_10, _25, _50 and _100' });
    if (Boolean(v.GOOGLE_CLIENT_ID) !== Boolean(v.GOOGLE_CLIENT_SECRET))
      ctx.addIssue({ code: 'custom', path: ['GOOGLE_CLIENT_ID'], message: 'Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither' });
  });

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // eslint-disable-next-line no-console
  console.error(`Invalid environment configuration:\n${lines}\nSee .env.example.`);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  isProd: parsed.data.NODE_ENV === 'production',
  isTest: parsed.data.NODE_ENV === 'test',
  apiPublicUrl: parsed.data.API_PUBLIC_URL ?? parsed.data.APP_URL,
  /** Browser origins trusted for credentialed CORS and the CSRF Origin check. */
  allowedOrigins: [
    ...new Set(
      [parsed.data.APP_URL, parsed.data.API_PUBLIC_URL ?? parsed.data.APP_URL, ...parsed.data.EXTRA_ORIGINS].map((u) => new URL(u).origin),
    ),
  ],
  googleEnabled: Boolean(parsed.data.GOOGLE_CLIENT_ID && parsed.data.GOOGLE_CLIENT_SECRET),
  googleRedirectUri:
    parsed.data.GOOGLE_REDIRECT_URI ?? `${parsed.data.APP_URL.replace(/\/$/, '')}/api/auth/google/callback`,
};

export type Env = typeof env;
