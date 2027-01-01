import './globals.css';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { Analytics } from '@vercel/analytics/next';
import { api } from '../lib/api.js';
import { isPublicPath } from '../lib/authGate.js';
import Seo from '../components/Seo.js';

function GateSpinner() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-canvas dark:bg-navy-950">
      <div className="flex items-center gap-3 font-mono text-xs uppercase tracking-[0.08em] text-ink-muted">
        <span className="live-dot" style={{ background: 'var(--acc)' }} /> Loading
      </div>
    </div>
  );
}

export default function MyApp({ Component, pageProps }) {
  const router = useRouter();
  // null = session not confirmed yet (gate pending), true/false = confirmed.
  const [authed, setAuthed] = useState(null);
  const needsGate = !isPublicPath(router.pathname);

  // The design is dark-only; _document.js sets the class server-side too.
  useEffect(() => {
    document.documentElement.classList.add('dark');
  }, []);

  // Session gate: every gated route verifies the session first and sends
  // signed-out visitors to /login?next=<page>, which returns them here after
  // signing in. Checked again on each navigation so an expired session falls
  // back to the login page instead of a screen full of failed requests.
  useEffect(() => {
    if (!needsGate) return;
    let cancelled = false;
    api.get('/api/auth/me')
      .then((res) => {
        if (cancelled) return;
        const ok = !!(res.data && res.data.user);
        setAuthed(ok);
        if (!ok) router.replace(`/login?next=${encodeURIComponent(router.asPath)}`);
      })
      .catch(() => {
        // A network blip must not lock anyone out — render the page and let
        // its own requests surface the problem.
        if (!cancelled) setAuthed(true);
      });
    return () => { cancelled = true; };
  }, [needsGate, router.pathname, router.asPath, router]);

  // <Seo> renders even while the gate spinner shows, so every page's static
  // HTML carries its title/description/robots tags.
  return (
    <>
      <Seo jsonLd={pageProps.jsonLd ?? Component.jsonLd} page={pageProps.seo} />
      {needsGate && authed !== true ? <GateSpinner /> : <Component {...pageProps} />}
      <Analytics />
    </>
  );
}
