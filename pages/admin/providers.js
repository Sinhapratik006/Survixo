import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { Loader2, Search } from 'lucide-react';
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

/** Admin: sellers, and the platform fee agreed with each of them. */
export default function AdminProvidersPage() {
  const router = useRouter();
  const [allowed, setAllowed] = useState(null);
  const [q, setQ] = useState('');
  const [rows, setRows] = useState([]);
  const [defaultFeeBps, setDefaultFeeBps] = useState(null);
  const [loading, setLoading] = useState(false);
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
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Sellers</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Organizations that serve models from their own hardware, and the platform fee agreed with each.
        </p>

        <form onSubmit={search} className="mt-5 flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Organization name, slug or owner email (empty = all sellers)"
              className="w-full rounded-xl border border-slate-200 dark:border-navy-600 bg-white dark:bg-navy-900/40 py-2 pl-9 pr-3 text-sm text-slate-900 dark:text-white"
            />
          </div>
          <Button type="submit" disabled={loading}>{loading ? 'Searching…' : 'Search'}</Button>
        </form>
        {error && <p className="mt-3 text-sm text-rose-600">{error}</p>}

        <div className="mt-5 divide-y divide-slate-200 dark:divide-navy-700 rounded-xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-800/50">
          {!rows.length && !loading && <p className="p-4 text-sm text-slate-500">No organizations found.</p>}
          {rows.map((o) => (
            <div key={o.id} className="p-4">
              <div className="min-w-0">
                <p className="font-medium text-slate-900 dark:text-white">{o.name}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {o.ownerName ? `${o.ownerName} · ` : ''}
                  {o.ownerEmail || 'no owner'} · {o.endpointCount} server{o.endpointCount === 1 ? '' : 's'} · {o.slug}
                </p>
                <FeeEditor
                  org={o}
                  defaultFeeBps={defaultFeeBps}
                  onSaved={(platformFeeBps) => setRows((list) => list.map((x) => (x.id === o.id ? { ...x, platformFeeBps } : x)))}
                />
              </div>
            </div>
          ))}
        </div>
      </main>
      <Footer />
    </div>
  );
}
