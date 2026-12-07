import React, { useCallback, useEffect, useState } from 'react';
import { Boxes, Loader2, Upload, XCircle } from 'lucide-react';
import Button from './Button';
import { api } from '../lib/api.js';

/** One key per line; commas, semicolons and quotes (from a CSV export) are tolerated. */
export function splitKeys(text) {
  return text
    .split(/[\r\n,;]+/)
    .map((k) => k.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}

/** Read a .txt / .csv file of keys into the textarea. */
export function KeyFileButton({ onText }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-brand-600 dark:text-brand-400 hover:underline">
      <Upload className="h-3.5 w-3.5" /> Upload .txt or .csv
      <input
        type="file"
        accept=".txt,.csv,text/plain,text/csv"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file && file.size <= 2 * 1024 * 1024) onText(await file.text());
        }}
      />
    </label>
  );
}

const statusCls = {
  AVAILABLE: 'text-emerald-600 dark:text-emerald-400',
  ASSIGNED: 'text-slate-500 dark:text-slate-400',
  REVOKED: 'text-rose-500 dark:text-rose-400',
};
const statusText = { AVAILABLE: 'Unsold', ASSIGNED: 'Sold', REVOKED: 'Removed' };

/**
 * Inventory of a verified provider's key pool: counts, adding more keys,
 * removing unsold ones, and whether buyers may receive the real key.
 */
export default function KeyPoolInventory({ listingId, onChange }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState('');
  const [busyKey, setBusyKey] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get(`/api/marketplace/listings/${listingId}/pool-keys`);
      setData(res.data);
      setError('');
    } catch (e) {
      setError(e.message || 'Could not load the key inventory.');
    }
  }, [listingId]);

  useEffect(() => {
    if (listingId) void load();
  }, [listingId, load]);

  const keys = splitKeys(text);

  const add = async (e) => {
    e.preventDefault();
    if (!keys.length) return;
    setAdding(true);
    setMsg('');
    setError('');
    try {
      const res = await api.post(`/api/marketplace/listings/${listingId}/pool-keys`, { keys }, { timeoutMs: 90000 });
      setMsg(`Added ${res.data.added} key${res.data.added === 1 ? '' : 's'}${res.data.duplicates ? ` · ${res.data.duplicates} already listed, skipped` : ''}.`);
      setText('');
      await load();
      onChange?.();
    } catch (err) {
      setError(err.message || 'Could not add these keys.');
    } finally {
      setAdding(false);
    }
  };

  const revoke = async (keyId) => {
    setBusyKey(keyId);
    setError('');
    try {
      await api.post(`/api/marketplace/listings/${listingId}/pool-keys/${keyId}/revoke`);
      await load();
      onChange?.();
    } catch (err) {
      setError(err.message || 'Could not remove this key.');
    } finally {
      setBusyKey('');
    }
  };

  const setRaw = async (value) => {
    setError('');
    try {
      await api.patch(`/api/marketplace/listings/${listingId}`, { deliverRawKey: value });
      await load();
    } catch (err) {
      setError(err.message || 'Could not change this setting.');
    }
  };

  return (
    <div className="bg-white dark:bg-navy-800/50 rounded-xl p-6 shadow-sm">
      <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-1 flex items-center gap-2">
        <Boxes className="w-4 h-4 text-brand-600 dark:text-brand-400" /> Key inventory
      </h2>
      <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">
        Each sale takes the next unsold key, so every buyer gets a different key. The listing goes off sale when the last key is sold and comes back when you add more.
      </p>

      {!data && !error && (
        <p className="flex items-center gap-1.5 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
      )}
      {error && <div className="mb-3 p-3 rounded-xl border border-rose-200 dark:border-rose-900/30 bg-rose-50 dark:bg-rose-900/10 text-sm text-rose-700 dark:text-rose-400">{error}</div>}
      {msg && <div className="mb-3 p-3 rounded-xl border border-emerald-200 dark:border-emerald-900/30 bg-emerald-50 dark:bg-emerald-900/10 text-sm text-emerald-700 dark:text-emerald-400">{msg}</div>}

      {data && (
        <>
          <div className="grid grid-cols-3 gap-3 mb-4">
            {[
              ['Unsold', data.counts.available, 'text-emerald-600 dark:text-emerald-400'],
              ['Sold', data.counts.assigned, 'text-slate-900 dark:text-white'],
              ['Removed', data.counts.revoked, 'text-slate-400'],
            ].map(([label, n, cls]) => (
              <div key={label} className="rounded-lg border border-slate-200 dark:border-navy-700 p-3">
                <p className="text-xs uppercase tracking-tighter text-slate-500 dark:text-slate-400">{label}</p>
                <p className={`text-xl font-semibold ${cls}`}>{n}</p>
              </div>
            ))}
          </div>

          <label className="mb-4 flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300">
            <input type="checkbox" className="mt-1" checked={Boolean(data.deliverRawKey)} onChange={(e) => setRaw(e.target.checked)} />
            <span>
              Buyers receive the real key
              <span className="block text-xs text-slate-500 dark:text-slate-400">
                Off: buyers can use the key only in the ApiTradeX AI Playground. On: they also get the key itself, to use in their own code.
              </span>
            </span>
          </label>
        </>
      )}

      <form onSubmit={add} className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium text-slate-600 dark:text-slate-300">Add keys</span>
          <KeyFileButton onText={(t) => setText((cur) => (cur ? `${cur}\n${t}` : t))} />
        </div>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          placeholder="One key per line"
          spellCheck={false}
          autoComplete="off"
          className="block w-full rounded-xl border px-3 py-2 text-xs font-mono text-slate-900 dark:text-white bg-white dark:bg-navy-900/40 border-slate-200 dark:border-navy-600 focus:outline-none focus:ring-2 focus:ring-brand-500/60"
        />
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500 dark:text-slate-400">{keys.length ? `${keys.length} key${keys.length === 1 ? '' : 's'}` : 'Up to 1,000 at a time'}</span>
          <Button type="submit" variant="outline" size="sm" disabled={adding || !keys.length || keys.length > 1000}>
            {adding ? 'Checking & adding…' : 'Add keys'}
          </Button>
        </div>
      </form>

      {data?.keys?.length > 0 && (
        <div className="mt-5 max-h-72 overflow-y-auto border-t border-slate-200 dark:border-navy-700">
          {data.keys.map((k) => (
            <div key={k.id} className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-navy-800 py-2 text-xs">
              <span className="font-mono text-slate-700 dark:text-slate-300">••••{k.keyHint}</span>
              <span className={statusCls[k.status]}>
                {statusText[k.status]}
                {k.assignedAt ? ` · ${new Date(k.assignedAt).toLocaleDateString()}` : ''}
              </span>
              {k.status === 'AVAILABLE' ? (
                <button type="button" onClick={() => revoke(k.id)} disabled={busyKey === k.id} className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-500" title="Remove this unsold key">
                  <XCircle className="h-3.5 w-3.5" /> Remove
                </button>
              ) : (
                <span className="w-[62px]" />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
