import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { BadgeCheck, Boxes, Info, Loader2, ShieldCheck } from 'lucide-react';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import Button from '../../components/Button';
import Input from '../../components/Input';
import { CheckingKeys, InvalidKeyList, KeyFileButton, POOL_BATCH_MAX, parseKeys, poolUploadSummary } from '../../components/KeyPoolInventory';
import { api } from '../../lib/api.js';
import KeyPoolAccess from '../../components/KeyPoolAccess';
import { CREDIT_SELL_PCT, buyerPrice, sellerPayout } from '../../lib/pricing.js';

const labelCls = 'block text-sm font-medium text-slate-600 dark:text-slate-300 uppercase tracking-tighter mb-2';

/**
 * Create a key-pool listing (verified providers only). The provider uploads
 * many of its own keys; each sale hands the next unused key to one buyer.
 */
export default function SellerPoolPage() {
  const router = useRouter();
  const [state, setState] = useState('loading'); // loading | not_verified | ready
  const [text, setText] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [description, setDescription] = useState('');
  const [creditValue, setCreditValue] = useState('');
  const [models, setModels] = useState('');
  const [deliverRawKey, setDeliverRawKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState([]);
  const [createdPath, setCreatedPath] = useState('');

  useEffect(() => {
    if (!router.isReady) return;
    (async () => {
      try {
        const me = await api.get('/api/auth/me');
        if (!me.data?.user) {
          router.replace('/login?next=/seller/pool');
          return;
        }
        const res = await api.get('/api/marketplace/provider-status');
        setState(res.data.verifiedProvider ? 'ready' : 'not_verified');
      } catch (e) {
        if (e.status === 401) router.replace('/login?next=/seller/pool');
        else setState('not_verified');
      }
    })();
  }, [router.isReady]);

  const { keys, note } = parseKeys(text);
  const credit = Number(creditValue) || 0;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setInvalid([]);
    try {
      const res = await api.post(
        '/api/marketplace/pool-listings',
        {
          keys,
          baseUrl: baseUrl.trim() || undefined,
          description: description.trim() || undefined,
          creditValueUsd: credit,
          models: models.split(',').map((m) => m.trim()).filter(Boolean),
          deliverRawKey,
        },
        { timeoutMs: 90000 },
      );
      const { invalid: bad = [], unchecked = 0 } = res.data;
      const go = `/seller/listing/${res.data.listing.id}`;
      if (bad.length || unchecked) {
        // Some keys were left out: show which before moving on.
        setInvalid(bad);
        setError(`Pool created. ${poolUploadSummary(res.data)}`);
        setText('');
        setBusy(false);
        setCreatedPath(go);
        return;
      }
      router.push(go);
    } catch (err) {
      setError(err.message || 'Could not create the key pool.');
      setInvalid(err.details?.invalid || []);
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas dark:bg-navy-950">
      <Navbar />
      <main className="py-8">
        <div className="max-w-2xl mx-auto px-4 sm:px-6">
          {state === 'loading' && (
            <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
          )}

          {state === 'not_verified' && (
            <div className="bg-white dark:bg-navy-800/50 rounded-xl p-6 shadow-sm">
              <h1 className="text-xl font-bold text-slate-900 dark:text-white mb-2 flex items-center gap-2">
                <BadgeCheck className="h-5 w-5 text-brand-600" /> Key pools are for verified providers
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 mb-4">
                AI companies can sell their own API keys here, with a different key for every buyer. Request access below and an admin will contact you to verify your company.
              </p>
              <KeyPoolAccess compact />
              <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">
                Selling a single key of your own? <a className="text-brand-600 hover:underline" href="/seller/create">Create a normal listing</a>.
              </p>
            </div>
          )}

          {state === 'ready' && (
            <div className="bg-white dark:bg-navy-800/50 rounded-xl p-4 sm:p-8 shadow-sm">
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mb-1 flex items-center gap-2">
                <Boxes className="h-5 w-5 text-brand-600" /> Create a key pool
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 mb-6">
                Upload many keys with the same credit. Each sale hands the next unused key to one buyer, so every buyer gets a different key. Your listing shows a Verified provider badge.
              </p>

              {error && (
                <div className={`mb-4 p-3 rounded-xl border text-sm ${createdPath ? 'border-emerald-200 dark:border-emerald-900/30 bg-emerald-50 dark:bg-emerald-900/10 text-emerald-700 dark:text-emerald-400' : 'border-rose-200 dark:border-rose-900/30 bg-rose-50 dark:bg-rose-900/10 text-rose-700 dark:text-rose-400'}`}>
                  {error}
                  {createdPath && (
                    <a href={createdPath} className="ml-2 font-medium underline">Open the pool →</a>
                  )}
                </div>
              )}
              <InvalidKeyList invalid={invalid} />

              <form onSubmit={submit} className="space-y-6">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className={labelCls.replace('mb-2', '')}>Keys</span>
                    <KeyFileButton onText={(t) => setText((cur) => (cur ? `${cur}\n${t}` : t))} />
                  </div>
                  <textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    rows={8}
                    required
                    placeholder={'One key per line, for example\nsk-...\nsk-...'}
                    spellCheck={false}
                    autoComplete="off"
                    className="block w-full rounded-xl border px-3 py-2 text-xs font-mono text-slate-900 dark:text-white bg-white dark:bg-navy-900/40 border-slate-200 dark:border-navy-600 focus:outline-none focus:ring-2 focus:ring-brand-500/60"
                  />
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    {keys.length ? `${keys.length} key${keys.length === 1 ? '' : 's'}${keys.length > POOL_BATCH_MAX ? ` (too many: max ${POOL_BATCH_MAX})` : ''}. ` : ''}{note ? `${note} ` : ''}Up to {POOL_BATCH_MAX} per upload; add more later. Every key should carry the same credit and belong to one provider. Each key is checked live with the provider; keys that fail are left out and listed.
                  </p>
                  <div className="mt-3 flex gap-2 rounded-lg border border-brand-200 dark:border-brand-500/30 bg-brand-50 dark:bg-brand-500/10 p-3">
                    <ShieldCheck className="w-4 h-4 shrink-0 text-brand-600 dark:text-brand-400 mt-0.5" />
                    <p className="text-xs text-brand-800 dark:text-brand-300">Keys are encrypted with AES-256-GCM. Each key is handed to exactly one buyer, after their payment is verified.</p>
                  </div>
                </div>

                <div>
                  <label className={labelCls}>API base URL <span className="normal-case text-slate-400">(optional)</span></label>
                  <Input placeholder="https://api.example.com/v1" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} maxLength={300} spellCheck={false} />
                  <p className="mt-1.5 text-xs text-slate-400">Leave blank for the major providers; we detect them from the key.</p>
                </div>

                <div>
                  <label className={labelCls}>Credit on each key (USD)</label>
                  <Input type="number" step="0.01" min="0.01" required value={creditValue} onChange={(e) => setCreditValue(e.target.value)} placeholder="e.g. 10" />
                  {credit > 0 && (
                    <div className="mt-2 rounded-lg bg-slate-50 dark:bg-navy-900/60 border border-slate-200 dark:border-navy-700 p-3 text-xs space-y-1">
                      <div className="flex justify-between text-slate-600 dark:text-slate-300">
                        <span className="flex items-center gap-1"><Info className="w-3 h-3" /> Buyers pay ({CREDIT_SELL_PCT}%)</span>
                        <span>${buyerPrice(credit).toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between text-emerald-600 dark:text-emerald-400 font-medium">
                        <span>You receive per sale</span>
                        <span>${sellerPayout(credit).toFixed(2)}</span>
                      </div>
                      {keys.length > 1 && (
                        <div className="flex justify-between text-slate-600 dark:text-slate-300 pt-1 border-t border-slate-200 dark:border-navy-700">
                          <span>If all {keys.length} keys sell</span>
                          <span>${(sellerPayout(credit) * keys.length).toFixed(2)}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label className={labelCls}>Description</label>
                  <Input placeholder="What buyers get, limits, expiry…" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} />
                </div>

                <div>
                  <label className={labelCls}>Models <span className="normal-case text-slate-400">(optional)</span></label>
                  <Input placeholder="Comma-separated, e.g. eleven_multilingual_v2" value={models} onChange={(e) => setModels(e.target.value)} />
                </div>

                <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300">
                  <input type="checkbox" className="mt-1" checked={deliverRawKey} onChange={(e) => setDeliverRawKey(e.target.checked)} />
                  <span>
                    Buyers receive the real key
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Off: buyers use the key only in the ApiTradeX AI Playground. On: they also get the key itself, to use in their own code. You can change this later.
                    </span>
                  </span>
                </label>

                {busy && <CheckingKeys count={keys.length} />}

                <div className="flex justify-end gap-3">
                  <Button type="button" variant="outline" onClick={() => router.push('/seller/dashboard')}>Cancel</Button>
                  <Button type="submit" disabled={busy || !!createdPath || !keys.length || keys.length > POOL_BATCH_MAX || credit <= 0}>
                    {busy ? (
                      <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Checking {keys.length} key{keys.length === 1 ? '' : 's'}…</span>
                    ) : `List ${keys.length || ''} key${keys.length === 1 ? '' : 's'}`}
                  </Button>
                </div>
              </form>
            </div>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
