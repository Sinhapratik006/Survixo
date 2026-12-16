import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { BadgeCheck, Clock, Loader2, Mail, MessageSquare, Search } from 'lucide-react';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import Button from '../../components/Button';
import { api } from '../../lib/api.js';

/** The seller's platform fee on inference sales. Empty = the platform default. */
function FeeEditor({ org, defaultFeeBps, onSaved }) {
  const [value, setValue] = useState(org.platformFeeBps === null ? '' : String(org.platformFeeBps / 100));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setMessage('');
    try {
      const feeBps = value.trim() === '' ? null : Math.round(Number(value) * 100);
      const res = await api.post(`/api/admin/orgs/${org.id}/platform-fee`, { feeBps });
      onSaved(res.data.org.platformFeeBps);
      setMessage('Saved');
    } catch (err) {
      setMessage(err.message || 'Could not save the fee');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
      <label className="flex items-center gap-2">
        Inference fee %
        <input
          type="number"
          min="0"
          max="50"
          step="0.01"
          value={value}
          onChange={(e) => { setValue(e.target.value); setMessage(''); }}
          placeholder={defaultFeeBps === null ? 'Default' : `${defaultFeeBps / 100} (default)`}
          className="w-28 rounded-lg border border-slate-200 dark:border-navy-600 bg-white dark:bg-navy-900/40 px-2 py-1 text-slate-900 dark:text-white"
        />
      </label>
      <Button type="submit" size="sm" variant="outline" disabled={saving}>{saving ? 'Saving…' : 'Save fee'}</Button>
      {message && <span role="status">{message}</span>}
    </form>
  );
}

/**
 * Admin: grant or remove the Verified provider badge. Verified providers can
 * create key-pool listings (many keys, one per buyer). Removing the badge
 * pauses their active pools. Also sets a seller's agreed inference fee.
 */
export default function AdminProvidersPage() {
  const router = useRouter();
  const [allowed, setAllowed] = useState(null);
  const [q, setQ] = useState('');
  const [rows, setRows] = useState([]);
  const [defaultFeeBps, setDefaultFeeBps] = useState(null);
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
      setDefaultFeeBps(res.data.defaultFeeBps ?? null);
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
      setRows((list) => list.map((o) => (o.id === org.id ? { ...o, verifiedProvider: verified, request: verified ? null : o.request } : o)));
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
              placeholder="Organization name, slug or owner email (empty = requests, verified + custom fees)"
              className="w-full rounded-xl border border-slate-200 dark:border-navy-600 bg-white dark:bg-navy-900/40 py-2 pl-9 pr-3 text-sm text-slate-900 dark:text-white"
            />
          </div>
          <Button type="submit" disabled={loading}>{loading ? 'Searching…' : 'Search'}</Button>
        </form>
        {error && <p className="mt-3 text-sm text-rose-600">{error}</p>}

        {!q.trim() && rows.some((o) => o.request) && (
          <h2 className="mt-6 text-sm font-semibold uppercase tracking-tighter text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
            <Clock className="h-4 w-4" /> Waiting for verification: {rows.filter((o) => o.request).length}
          </h2>
        )}

        <div className="mt-5 divide-y divide-slate-200 dark:divide-navy-700 rounded-xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-800/50">
          {!rows.length && !loading && <p className="p-4 text-sm text-slate-500">No organizations found.</p>}
          {[...rows].sort((a, b) => (b.request ? 1 : 0) - (a.request ? 1 : 0)).map((o) => (
            <div key={o.id} className={`flex flex-wrap items-center justify-between gap-3 p-4 ${o.request ? 'bg-amber-50/60 dark:bg-amber-900/10' : ''}`}>
              <div className="min-w-0">
                <p className="font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                  {o.name}
                  {o.verifiedProvider && <BadgeCheck className="h-4 w-4 text-brand-600" />}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {o.ownerName ? `${o.ownerName} · ` : ''}
                  {o.ownerEmail || 'no owner'} · {o.listingCount} listing{o.listingCount === 1 ? '' : 's'} · {o.slug}
                </p>
                <FeeEditor
                  org={o}
                  defaultFeeBps={defaultFeeBps}
                  onSaved={(platformFeeBps) => setRows((list) => list.map((x) => (x.id === o.id ? { ...x, platformFeeBps } : x)))}
                />
                {o.request && (
                  <div className="mt-2 rounded-lg border border-amber-200 dark:border-amber-900/30 bg-white/70 dark:bg-navy-900/40 p-2.5 text-xs text-slate-700 dark:text-slate-300 space-y-0.5">
                    <p className="font-medium text-amber-700 dark:text-amber-400">
                      Requested key pool access · {new Date(o.request.requestedAt).toLocaleString()}
                    </p>
                    <p>By {o.request.name ? `${o.request.name} · ` : ''}{o.request.email}</p>
                    {o.request.company && <p>Company: {o.request.company}</p>}
                    {o.request.website && <p>Website: {o.request.website}</p>}
                    {o.request.note && <p className="whitespace-pre-wrap">Note: {o.request.note}</p>}
                    <p className="flex flex-wrap gap-3 pt-1">
                      <a href="/admin/messages" className="inline-flex items-center gap-1 text-brand-600 hover:underline">
                        <MessageSquare className="h-3.5 w-3.5" /> Reply in Messages
                      </a>
                      {o.request.email && (
                        <a
                          href={`mailto:${o.request.email}?subject=${encodeURIComponent('Your key pool access request')}`}
                          className="inline-flex items-center gap-1 text-brand-600 hover:underline"
                        >
                          <Mail className="h-3.5 w-3.5" /> Email {o.request.email}
                        </a>
                      )}
                    </p>
                  </div>
                )}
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
