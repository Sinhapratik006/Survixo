import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { BadgeCheck, Loader2, Search } from 'lucide-react';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import Button from '../../components/Button';
import { api } from '../../lib/api.js';

/**
 * Admin: grant or remove the Verified provider badge. Verified providers can
 * create key-pool listings (many keys, one per buyer). Removing the badge
 * pauses their active pools.
 */
export default function AdminProvidersPage() {
  const router = useRouter();
  const [allowed, setAllowed] = useState(null);
  const [q, setQ] = useState('');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get('/api/auth/me')
      .then((r) => {
        if (r.data?.user?.role === 'ADMIN') setAllowed(true);
        else router.replace('/');
      })
      .catch(() => router.replace('/login?next=/admin/providers'));
  }, []);

  const search = async (e) => {
    e?.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/api/admin/providers', { query: { q: q.trim() || undefined } });
      setRows(res.data.data);
    } catch (err) {
      setError(err.message || 'Search failed');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (allowed) void search();
  }, [allowed]);

  const toggle = async (org) => {
    const verified = !org.verifiedProvider;
    if (!verified && !window.confirm(`Remove the badge from ${org.name}? Their active key pools will be paused.`)) return;
    setBusy(org.id);
    try {
      await api.post(`/api/admin/orgs/${org.id}/verified-provider`, { verified });
      setRows((list) => list.map((o) => (o.id === org.id ? { ...o, verifiedProvider: verified } : o)));
    } catch (err) {
      setError(err.message || 'Could not update');
    } finally {
      setBusy('');
    }
  };

  if (!allowed) {
    return (
      <div className="min-h-screen bg-canvas dark:bg-navy-950 flex items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas dark:bg-navy-950">
      <Navbar />
      <main className="container-page py-8 max-w-4xl">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <BadgeCheck className="h-6 w-6 text-brand-600" /> Verified providers
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Verified providers can list key pools: many of their own keys, each sold to one buyer. Only verify a company after confirming it owns the keys (for example, a signed reseller agreement and a reply from its company email).
        </p>

        <form onSubmit={search} className="mt-5 flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Organization name, slug or owner email (empty = verified only)"
              className="w-full rounded-xl border border-slate-200 dark:border-navy-600 bg-white dark:bg-navy-900/40 py-2 pl-9 pr-3 text-sm text-slate-900 dark:text-white"
            />
          </div>
          <Button type="submit" disabled={loading}>{loading ? 'Searching…' : 'Search'}</Button>
        </form>
        {error && <p className="mt-3 text-sm text-rose-600">{error}</p>}

        <div className="mt-5 divide-y divide-slate-200 dark:divide-navy-700 rounded-xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-800/50">
          {!rows.length && !loading && <p className="p-4 text-sm text-slate-500">No organizations found.</p>}
          {rows.map((o) => (
            <div key={o.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                  {o.name}
                  {o.verifiedProvider && <BadgeCheck className="h-4 w-4 text-brand-600" />}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {o.ownerName ? `${o.ownerName} · ` : ''}
                  {o.ownerEmail || 'no owner'} · {o.listingCount} listing{o.listingCount === 1 ? '' : 's'} · {o.slug}
                </p>
              </div>
              <Button size="sm" variant={o.verifiedProvider ? 'outline' : 'primary'} disabled={busy === o.id} onClick={() => toggle(o)}>
                {busy === o.id ? 'Saving…' : o.verifiedProvider ? 'Remove badge' : 'Verify provider'}
              </Button>
            </div>
          ))}
        </div>
      </main>
      <Footer />
    </div>
  );
}
