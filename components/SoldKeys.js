import React, { useEffect, useRef, useState } from 'react';
import Button from './Button';
import { api, formatUsd } from '../lib/api.js';
import { Check, Copy, Eye, EyeOff, KeyRound } from 'lucide-react';

const METHOD_LABEL = { manual: 'Order No.', dodo: 'Card', usdc_base: 'USDC' };

/**
 * Seller dashboard: the seller's API keys that buyers have bought. The key is
 * fetched only when the seller asks to reveal it.
 */
export default function SoldKeys() {
  const [sold, setSold] = useState([]);
  const [loading, setLoading] = useState(true);
  const [revealed, setRevealed] = useState({}); // listingId -> key
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(null);
  const copyTimer = useRef(null);

  useEffect(() => {
    let cancelled = false;
    api.get('/api/marketplace/my-sold-keys')
      .then((res) => { if (!cancelled) setSold(res.data.data || []); })
      .catch(() => { if (!cancelled) setSold([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; clearTimeout(copyTimer.current); };
  }, []);

  const toggle = async (listingId) => {
    if (revealed[listingId]) {
      setRevealed((r) => { const n = { ...r }; delete n[listingId]; return n; });
      return;
    }
    setBusy(listingId);
    setError('');
    try {
      const res = await api.get(`/api/marketplace/my-listings/${encodeURIComponent(listingId)}/api-key`);
      setRevealed((r) => ({ ...r, [listingId]: res.data.apiKey }));
    } catch (err) {
      setError(err.message || 'Could not reveal the key.');
    } finally {
      setBusy(null);
    }
  };

  const copy = async (listingId, value) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(listingId);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(null), 2000);
    } catch { /* clipboard unavailable */ }
  };

  return (
    <div className="bg-white dark:bg-navy-800/50 rounded-xl p-6 mb-8 shadow-sm">
      <div className="flex items-center gap-2">
        <KeyRound className="w-4 h-4 text-brand-600 dark:text-brand-400" />
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">Sold keys</h2>
      </div>
      <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 mb-3">
        Your API keys that buyers have bought. They are no longer listed in the marketplace.
      </p>
      {error && <p className="mb-2 text-sm text-rose-600 dark:text-rose-400">{error}</p>}
      {loading ? (
        <p className="py-4 text-sm text-slate-600 dark:text-slate-300">Loading…</p>
      ) : sold.length === 0 ? (
        <p className="py-4 text-sm text-slate-600 dark:text-slate-300">None of your keys have been bought yet.</p>
      ) : (
        <ul className="divide-y divide-slate-200 dark:divide-navy-700">
          {sold.map((s) => {
            const key = revealed[s.listingId];
            return (
              <li key={s.listingId} className="py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{s.title}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Sold {new Date(s.soldAt).toLocaleString()} for {formatUsd(s.amountUsd)} · you earn{' '}
                      {formatUsd(s.sellerEarningUsd)} · {METHOD_LABEL[s.paymentMethod] || s.paymentMethod}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => toggle(s.listingId)} disabled={busy === s.listingId}>
                    {busy === s.listingId ? 'Revealing…' : key ? (
                      <span className="flex items-center gap-1"><EyeOff className="w-3.5 h-3.5" /> Hide</span>
                    ) : (
                      <span className="flex items-center gap-1"><Eye className="w-3.5 h-3.5" /> Reveal key</span>
                    )}
                  </Button>
                </div>
                <div className="mt-3 flex items-center gap-2 rounded-lg border border-slate-200 dark:border-navy-700 bg-slate-50 dark:bg-navy-900/40 p-3">
                  <code className="flex-1 min-w-0 break-all font-mono text-xs text-slate-700 dark:text-slate-200">
                    {key || `${s.apiKeyPrefix || ''}••••••••••••••••••••••••`}
                  </code>
                  {key && (
                    <button
                      type="button"
                      onClick={() => copy(s.listingId, key)}
                      className="shrink-0 inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-navy-600 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-navy-700 transition-colors"
                    >
                      {copied === s.listingId ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied === s.listingId ? 'Copied' : 'Copy'}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
