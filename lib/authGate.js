/**
 * Route policy for the session gate in `pages/_app.js`.
 *
 * Everything not listed here requires a signed-in session: the gate verifies
 * `/api/auth/me` and bounces signed-out visitors to `/login?next=<page>` so
 * they come straight back after signing in. The APIs themselves are the real
 * boundary (`requireOrg()` on every user-scoped router) — this only makes the
 * UI stop pretending a signed-out visitor can use the app.
 *
 * `/market` is a prefix for `/market/[id]` (public model detail).
 */
export const PUBLIC_PATHS = [
  '/',
  '/login',
  '/signup',
  '/docs',
  '/faq',
  '/sell-inference',
  '/legal',
  '/privacy',
  '/forgot-password',
  '/reset-password',
  '/models',
  '/market',
];

/** True when the route renders without a session. */
export function isPublicPath(pathname) {
  return PUBLIC_PATHS.some((p) => pathname === p || (p !== '/' && pathname.startsWith(`${p}/`)));
}
