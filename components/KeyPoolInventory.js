import React, { useCallback, useEffect, useState } from 'react';
import { Boxes, Loader2, Upload, XCircle } from 'lucide-react';
import Button from './Button';
import { api } from '../lib/api.js';

/** Most keys a single upload may hold (every key is checked live). Matches the server's POOL_BATCH_MAX. */
export const POOL_BATCH_MAX = 200;

/** Column names in a CSV header that hold the key. */
const KEY_HEADERS = new Set(['key', 'keys', 'apikey', 'apikeys', 'secret', 'secretkey', 'token', 'apitoken', 'accesstoken']);
const headerName = (cell) => cell.toLowerCase().replace(/[^a-z]/g, '');
/** Looks like a key rather than a label: long, no spaces, has a digit. */
const keyLike = (cell) => /^\S{16,}$/.test(cell) && /\d/.test(cell);
const unquote = (cell) => cell.trim().replace(/^["']|["']$/g, '').trim();

/**
 * Read keys from pasted text, a .txt file (one per line) or a .csv file.
 * In a CSV, a header row is skipped and only the key column is used: the
 * column named key / api_key / token / secret…, or, without such a header,
 * the column whose cells look most like keys.
 */
export function splitKeys(text) {
  return parseKeys(text).keys;
}

export function parseKeys(text) {
  const rows = text
    .split(/\r?\n/)
    .map((line) => line.split(/[,;\t]/).map(unquote))
    .filter((cells) => cells.some(Boolean));
  if (!rows.length) return { keys: [], note: '' };

  const width = Math.max(...rows.map((r) => r.length));
  const headerCol = rows[0].findIndex((c) => KEY_HEADERS.has(headerName(c)));

  // Keys simply separated by commas or semicolons (no table): take every cell.
  if (headerCol < 0 && width > 1 && rows.every((r) => r.every((c) => !c || keyLike(c)))) {
    return { keys: rows.flat().filter(Boolean), note: '' };
  }

  let col = headerCol;
  let body = rows;
  let note = '';
  if (headerCol >= 0) {
    body = rows.slice(1);
    note = `Using the "${rows[0][headerCol]}" column; header row skipped.`;
  } else if (width > 1) {
    // No named key column: take the column with the most key-like cells.
    let best = -1;
    for (let c = 0; c < width; c++) {
      const n = rows.filter((r) => keyLike(r[c] || '')).length;
      if (n > best) {
        best = n;
        col = c;
      }
    }
    note = `Using column ${col + 1} of ${width}.`;
  } else {
    col = 0;
  }

  // A header we didn't recognise: drop a first row that isn't key-like when the rest are.
  if (headerCol < 0 && body.length > 1 && !keyLike(body[0][col] || '') && keyLike(body[1][col] || '')) {
    body = body.slice(1);
    note = `${note ? `${note} ` : ''}First row looks like a header; skipped.`;
  }

  const keys = body.map((r) => r[col] || '').filter(Boolean);
  return { keys, note: width > 1 || headerCol >= 0 || note ? note : '' };
}

/** Summary line for an upload result: added, duplicates, failed and unchecked keys. */
export function poolUploadSummary(data) {
  const parts = [`Added ${data.added} key${data.added === 1 ? '' : 's'}`];
  if (data.duplicates) parts.push(`${data.duplicates} already listed, skipped`);
  if (data.invalid?.length) parts.push(`${data.invalid.length} failed the live check, not added`);
  if (data.unchecked) parts.push(`${data.unchecked} not checked in time, not added: upload them again`);
  return `${parts.join(' · ')}.`;
}

/** List of keys that failed the live check, by their last four characters. */
export function InvalidKeyList({ invalid }) {
  if (!invalid?.length) return null;
  return (
    <div className="mb-3 rounded-xl border border-amber-200 dark:border-amber-900/30 bg-amber-50 dark:bg-amber-900/10 p-3 text-xs text-amber-800 dark:text-amber-300">
      <p className="font-medium mb-1">{invalid.length} key{invalid.length === 1 ? '' : 's'} failed the live check and {invalid.length === 1 ? 'was' : 'were'} not added:</p>
      <ul className="max-h-40 overflow-y-auto space-y-0.5">
        {invalid.map((k, i) => (
          <li key={i}>
            <span className="font-mono">••••{k.hint}</span>: {k.reason}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Shown while keys are being checked live with the provider: a spinner, how
 * many keys, and a seconds counter so a long check never looks frozen.
 */
export function CheckingKeys({ count }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div role="status" aria-live="polite" className="flex items-start gap-3 rounded-xl border border-brand-200 dark:border-brand-500/30 bg-brand-50 dark:bg-brand-500/10 p-3 text-sm text-brand-800 dark:text-brand-300">
      <Loader2 className="h-5 w-5 shrink-0 animate-spin text-brand-600 dark:text-brand-400" />
      <div>
        <p className="font-medium">
          Checking {count} key{count === 1 ? '' : 's'} live with the provider… {seconds}s
        </p>
        <p className="text-xs opacity-80">This can take up to a minute for a big batch. Keep this page open.</p>
      </div>
    </div>
  );
}

/** Read a .txt / .csv file of keys into the textarea. */
export function KeyFileButton({ onText }) {
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState('');
  return (
    <span className="inline-flex items-center gap-2">
      {problem && <span className="text-xs text-rose-600 dark:text-rose-400">{problem}</span>}
      <label className={`inline-flex items-center gap-1.5 text-xs font-medium text-brand-600 dark:text-brand-400 ${reading ? 'cursor-wait opacity-70' : 'cursor-pointer hover:underline'}`}>
        {reading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
        {reading ? 'Reading file…' : 'Upload .txt or .csv'}
        <input
          type="file"
          accept=".txt,.csv,text/plain,text/csv"
          className="hidden"
          disabled={reading}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            setProblem('');
            if (!file) return;
            if (file.size > 2 * 1024 * 1024) {
              setProblem('File is over 2 MB.');
              return;
            }
            setReading(true);
            try {
              const text = await file.text();
              if (!parseKeys(text).keys.length) setProblem('No keys found in this file.');
              else onText(text);
            } catch {
              setProblem('Could not read this file.');
            } finally {
              setReading(false);
            }
          }}
        />
      </label>
    </span>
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
  const [invalid, setInvalid] = useState([]);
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

  const { keys, note } = parseKeys(text);

  const add = async (e) => {
    e.preventDefault();
    if (!keys.length) return;
    setAdding(true);
    setMsg('');
    setInvalid([]);
    setError('');
    try {
      const res = await api.post(`/api/marketplace/listings/${listingId}/pool-keys`, { keys }, { timeoutMs: 90000 });
      setMsg(poolUploadSummary(res.data));
      setInvalid(res.data.invalid || []);
      setText('');
      await load();
      onChange?.();
    } catch (err) {
      setError(err.message || 'Could not add these keys.');
      setInvalid(err.details?.invalid || []);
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
      <InvalidKeyList invalid={invalid} />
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
          <span className={`text-xs ${keys.length > POOL_BATCH_MAX ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
            {keys.length ? `${keys.length} key${keys.length === 1 ? '' : 's'}${keys.length > POOL_BATCH_MAX ? ` (max ${POOL_BATCH_MAX} at a time)` : ''}${note ? `. ${note}` : ''}` : `Up to ${POOL_BATCH_MAX} at a time; each is checked live`}
          </span>
          <Button type="submit" variant="outline" size="sm" disabled={adding || !keys.length || keys.length > POOL_BATCH_MAX}>
            {adding ? (
              <span className="inline-flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking…</span>
            ) : (
              'Add keys'
            )}
          </Button>
        </div>
      </form>
      {adding && (
        <div className="mt-3">
          <CheckingKeys count={keys.length} />
        </div>
      )}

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
