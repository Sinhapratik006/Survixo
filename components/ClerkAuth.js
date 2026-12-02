import { useEffect, useRef, useState } from 'react';
import { SignIn, SignUp, useAuth, useClerk } from '@clerk/nextjs';
import { api } from '../lib/api.js';

/** Clerk only renders when the publishable key was set at build time. */
export const clerkEnabled = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

/** Dark styling to match the site (used by <ClerkProvider> in _app). */
export const clerkAppearance = {
  variables: {
    colorPrimary: '#e5e5e5',
    colorBackground: '#0b0b0b',
    colorText: '#f5f5f5',
    colorTextSecondary: '#a3a3a3',
    colorInputBackground: '#070707',
    colorInputText: '#f5f5f5',
    colorDanger: '#f43f5e',
    borderRadius: '0px',
    fontFamily: 'Geist, ui-sans-serif, system-ui, sans-serif',
  },
};

/** Same-origin relative paths only, so `?next=` can't become an open redirect. */
export function safeNextPath(next, fallback = '/marketplace') {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\')
    ? next
    : fallback;
}

/** Calls the right Clerk method when signing out, if Clerk loaded on this page. */
export async function clerkSignOut() {
  try {
    if (typeof window !== 'undefined' && window.Clerk?.signOut) await window.Clerk.signOut();
  } catch {
    /* app session is already gone; nothing else to do */
  }
}

/**
 * Clerk sign-in / sign-up panel. Once Clerk reports a signed-in user, the
 * Clerk session token is exchanged for the app's own session cookie
 * (POST /api/auth/clerk) and the visitor is sent on to `next`.
 */
export default function ClerkAuth({ mode = 'signIn', next }) {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { signOut } = useClerk();
  const [error, setError] = useState(null);
  const exchanging = useRef(false);
  const target = safeNextPath(next);

  useEffect(() => {
    if (!isLoaded || !isSignedIn || exchanging.current) return;
    exchanging.current = true;
    (async () => {
      try {
        const token = await getToken();
        if (!token) throw new Error('No Clerk session token.');
        await api.post('/api/auth/clerk', { token });
        window.location.href = target;
      } catch (err) {
        setError(err?.message || 'Sign-in failed. Please try again.');
        // Drop the Clerk session so the form shows again for a retry.
        await signOut().catch(() => undefined);
        exchanging.current = false;
      }
    })();
  }, [isLoaded, isSignedIn, getToken, signOut, target]);

  // Clerk returns here after sign-in (and after Google/other SSO redirects),
  // which lets the effect above run the exchange.
  const self = `${mode === 'signUp' ? '/signup' : '/login'}?next=${encodeURIComponent(target)}`;

  return (
    <div>
      {error && (
        <div role="alert" className="mb-5 p-3 rounded-xl border border-rose-900/30 bg-rose-900/10 text-sm text-rose-400">
          {error}
        </div>
      )}
      {isLoaded && isSignedIn && !error ? (
        <p className="text-center font-mono text-xs uppercase tracking-[0.08em] text-ink-muted">Signing you in…</p>
      ) : (
        <div className="flex justify-center">
          {mode === 'signUp' ? (
            <SignUp routing="hash" signInUrl={`/login?next=${encodeURIComponent(target)}`} forceRedirectUrl={self} />
          ) : (
            <SignIn routing="hash" signUpUrl={`/signup?next=${encodeURIComponent(target)}`} forceRedirectUrl={self} />
          )}
        </div>
      )}
    </div>
  );
}
