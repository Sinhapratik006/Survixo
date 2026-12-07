import React, { useCallback, useEffect, useRef, useState } from 'react';
import Button from './Button';
import { api, formatUsd } from '../lib/api.js';
import { Check, Copy, KeyRound, Lock, Loader2, ShieldCheck, AlertTriangle, X } from 'lucide-react';

const POLL_MS = 10000;

const MSG_VERIFYING = 'Verification in progress. This usually takes about 10 minutes.';
const MSG_MISMATCH = 'Order number could not be verified. Please check and resubmit.';
const MSG_AWAITING_KEY = 'Payment verified. The seller’s key will appear here shortly.';
const CONTACT_EMAIL = 'founders@apitradex.com';

// Where buyers send payment. The QR image encodes the same wallet address.
const PAY_ASSET = 'USDT';
const PAY_NETWORK = 'Solana';
const PAY_ADDRESS = '5KTG3LaK18hv9u1qgvchhidnbtaHhBDGopyA6oDW4Sme';
const PAY_QR_SRC = '/apitradex_qr.png';

function PaymentDetails({ amountUsd, compact = false }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(PAY_ADDRESS);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable */ }
  };
  return (
    <div className="rounded-lg border border-slate-200 dark:border-navy-700 p-3 space-y-3">
      <div className="grid grid-cols-2 gap-2 text-sm">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">Asset</p>
          <p className="font-semibold text-slate-900 dark:text-white">{PAY_ASSET}</p>
        </div>
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">Network</p>
          <p className="font-semibold text-slate-900 dark:text-white">{PAY_NETWORK}</p>
        </div>
        {amountUsd != null && (
          <div className="col-span-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">Amount</p>
            <p className="font-semibold text-slate-900 dark:text-white">{formatUsd(amountUsd)} in {PAY_ASSET}</p>
          </div>
        )}
      </div>
      <div>
        <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">Wallet address</p>
        <div className="flex items-center gap-2 rounded border border-slate-200 dark:border-navy-700 bg-slate-50 dark:bg-navy-900/60 px-2 py-1.5">
          <code className="flex-1 min-w-0 break-all font-mono text-xs text-slate-900 dark:text-white">{PAY_ADDRESS}</code>
          <button
            type="button"
            onClick={copy}
            className="shrink-0 inline-flex items-center gap-1 text-xs text-brand-600 dark:text-brand-400 hover:underline"
            aria-label="Copy wallet address"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={PAY_QR_SRC}
        alt={`QR code for the ${PAY_ASSET} (${PAY_NETWORK}) wallet address`}
        className={`mx-auto rounded-lg ${compact ? 'w-36' : 'w-48'} h-auto`}
      />
      <p className="text-xs text-amber-700 dark:text-amber-300">
        Send only {PAY_ASSET} on the {PAY_NETWORK} network. Other tokens or networks can&rsquo;t be recovered.
      </p>
    </div>
  );
}

/**
 * Buying a seller's listing with manual payment verification (Order No.).
 * `buyListing` is the listing the buyer chose to buy (opens Confirm Payment);
 * once verified the buyer gets that seller's real key. The server never sends
 * a key before then, so a locked row only shows a masked placeholder.
 */
export default function ApiKeyPurchases({ buyListing = null, onCloseBuy = () => {}, onKeyDelivered = () => {} }) {
  const [purchases, setPurchases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/api/purchases');
      setPurchases(res.data.data || []);
    } catch {
      /* keep what we have */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const bought = purchases.filter((p) => p.status === 'verified' && p.apiKey);
  const pending = purchases.filter((p) => !(p.status === 'verified' && p.apiKey));

  // A key just unlocked: its listing is now sold, so the page refreshes the
  // marketplace list to drop it.
  const boughtCount = useRef(null);
  useEffect(() => {
    if (loading) return;
    if (boughtCount.current !== null && bought.length > boughtCount.current) onKeyDelivered();
    boughtCount.current = bought.length;
  }, [loading, bought.length, onKeyDelivered]);

  // Poll while a submitted order number is waiting on the team, so the key
  // unlocks without a reload. A mismatch is polled too: the team may correct
  // their side. Paused while the tab is hidden.
  const waiting = purchases.some((p) => p.status === 'verifying' || p.status === 'mismatch' || p.status === 'awaiting_key');
  useEffect(() => {
    if (!waiting) return;
    const tick = () => { if (document.visibilityState === 'visible') load(); };
    const id = setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [waiting, load]);

  useEffect(() => { setCreateError(''); }, [buyListing]);
  const sectionRef = useRef(null);

  const confirmPurchase = async () => {
    setCreating(true);
    setCreateError('');
    try {
      const res = await api.post('/api/purchases', { listingId: buyListing.id });
      setPurchases((list) => [res.data.data, ...list]);
      onCloseBuy();
      sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      setCreateError(err.message || 'Could not create the purchase. Please try again.');
    } finally {
      setCreating(false);
    }
  };

  const replace = (updated) => setPurchases((list) => list.map((p) => (p.id === updated.id ? updated : p)));

  return (
    <div ref={sectionRef} className="mb-8 bg-white dark:bg-navy-800/50 rounded-xl p-6 shadow-sm scroll-mt-24">
      <div className="flex items-center gap-2">
        <KeyRound className="w-4 h-4 text-brand-600 dark:text-brand-400" />
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">Bought</h2>
      </div>
      <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 mb-3">
        API keys you have bought. Pick a listing below and choose Buy Now; once we have verified your payment you get
        a playground key here that works in the AI Playground.
      </p>
      {loading ? (
        <p className="py-4 text-sm text-slate-600 dark:text-slate-300">Loading your purchases…</p>
      ) : (
        <>
          {bought.length === 0 ? (
            <p className="py-4 text-sm text-slate-600 dark:text-slate-300">No API keys bought yet.</p>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-navy-700">
              {bought.map((p) => <PurchaseRow key={p.id} purchase={p} onUpdated={replace} />)}
            </ul>
          )}

          {pending.length > 0 && (
            <>
              <h3 className="mt-6 mb-1 text-sm font-semibold text-slate-900 dark:text-white">Awaiting verification</h3>
              <ul className="divide-y divide-slate-200 dark:divide-navy-700">
                {pending.map((p) => <PurchaseRow key={p.id} purchase={p} onUpdated={replace} />)}
              </ul>
            </>
          )}
        </>
      )}

      {buyListing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="confirm-payment-title">
          <div className="w-full max-w-sm max-h-[90vh] overflow-y-auto rounded-xl bg-white dark:bg-navy-800 border border-slate-200 dark:border-navy-700 shadow-xl p-5">
            <div className="flex items-start justify-between gap-3 mb-3">
              <h2 id="confirm-payment-title" className="text-lg font-semibold text-slate-900 dark:text-white">Confirm Payment</h2>
              <button type="button" onClick={onCloseBuy} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-navy-700 p-3 flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 truncate text-slate-700 dark:text-slate-200">{buyListing.title}</span>
              <span className="shrink-0 font-semibold text-slate-900 dark:text-white">{formatUsd(buyListing.priceUsd)}</span>
            </div>
            <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">
              Pay to the wallet below, then confirm. The seller&rsquo;s API key is added to Purchases, locked; enter
              the Order No. from your payment to unlock it.
            </p>
            <div className="mt-3">
              <PaymentDetails amountUsd={buyListing.priceUsd} />
            </div>
            {createError && <p className="mt-3 text-sm text-rose-600 dark:text-rose-400">{createError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={onCloseBuy} disabled={creating}>Cancel</Button>
              <Button onClick={confirmPurchase} disabled={creating}>{creating ? 'Confirming…' : 'Confirm Payment'}</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PurchaseRow({ purchase: p, onUpdated }) {
  const [orderNo, setOrderNo] = useState('');
  const [editing, setEditing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef(null);
  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const verified = p.status === 'verified' && p.apiKey;
  const soldOut = p.status === 'sold_out';
  const showForm = !soldOut && (p.status === 'awaiting_order_no' || p.status === 'mismatch' || editing);

  const submit = async (e) => {
    e.preventDefault();
    const value = orderNo.trim();
    if (!value) { setError('Enter your Order No.'); return; }
    setSubmitting(true);
    setError('');
    try {
      const res = await api.post(`/api/purchases/${encodeURIComponent(p.id)}/order-no`, { orderNo: value });
      onUpdated(res.data.data);
      setOrderNo('');
      setEditing(false);
    } catch (err) {
      setError(err.message || 'Could not submit the order number.');
    } finally {
      setSubmitting(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(p.apiKey);
      setCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard unavailable */ }
  };

  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{p.listingTitle || 'API Key'} · {formatUsd(p.amountUsd)}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Purchased {new Date(p.createdAt).toLocaleString()}
            {p.orderNo ? ` · Order No. ${p.orderNo}` : ''}
          </p>
        </div>
        {verified ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <ShieldCheck className="w-3.5 h-3.5" /> Unlocked
          </span>
        ) : soldOut ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400">
            <Lock className="w-3.5 h-3.5" /> Sold to another buyer
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400">
            <Lock className="w-3.5 h-3.5" /> Locked
          </span>
        )}
      </div>

      {verified && (
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          {p.playgroundOnly === false
            ? 'This is the real API key from a verified provider: use it in your own code, or in the AI Playground. Keep it secret.'
            : 'This key works only in the AI Playground, while you are signed in. The seller’s real API key is never shown.'}
        </p>
      )}
      {verified ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-3">
          <code className="flex-1 min-w-0 break-all font-mono text-xs text-emerald-900 dark:text-emerald-200">{p.apiKey}</code>
          <button
            type="button"
            onClick={copy}
            className="shrink-0 inline-flex items-center gap-1 rounded-md border border-emerald-300 dark:border-emerald-500/40 px-2 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 transition-colors"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
          {p.orderId && (
            <a
              href={`/app/playground?purchase=${encodeURIComponent(p.orderId)}`}
              className="shrink-0 inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 text-xs font-medium text-white hover:bg-emerald-500 transition-colors"
            >
              Open in Playground
            </a>
          )}
        </div>
      ) : (
        <>
          <div className="mt-3 rounded-lg border border-slate-200 dark:border-navy-700 bg-slate-50 dark:bg-navy-900/40 p-3 font-mono text-xs text-slate-400 select-none" aria-label="API key locked">
            {p.keyPrefix || ''}••••••••••••••••••••••••••••••••
          </div>

          {soldOut && (
            <p className="mt-3 flex items-start gap-2 text-sm text-rose-600 dark:text-rose-400" role="alert">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                This API key was sold to another buyer before your payment was verified.
                {p.paymentVerified || p.orderNo ? ' ' : ' Please do not pay for it. '}
                If you have already paid, email{' '}
                <a href={`mailto:${CONTACT_EMAIL}`} className="underline">{CONTACT_EMAIL}</a>
                {p.orderNo ? ` with Order No. ${p.orderNo}` : ' with your Order No.'} for a refund.
              </span>
            </p>
          )}

          {p.status === 'awaiting_key' && (
            <p className="mt-3 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200" role="status" aria-live="polite">
              <Loader2 className="w-4 h-4 animate-spin text-brand-600 dark:text-brand-400" /> {MSG_AWAITING_KEY}
            </p>
          )}

          {p.status === 'verifying' && !editing && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2" role="status" aria-live="polite">
              <p className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                <Loader2 className="w-4 h-4 animate-spin text-brand-600 dark:text-brand-400" /> {MSG_VERIFYING}
              </p>
              <button type="button" onClick={() => { setOrderNo(p.orderNo || ''); setEditing(true); }} className="text-xs text-brand-600 dark:text-brand-400 hover:underline">
                Change order number
              </button>
            </div>
          )}

          {p.status === 'mismatch' && (
            <p className="mt-3 flex items-center gap-2 text-sm text-rose-600 dark:text-rose-400" role="alert">
              <AlertTriangle className="w-4 h-4 shrink-0" /> {MSG_MISMATCH}
            </p>
          )}

          {p.status === 'awaiting_order_no' && (
            <div className="mt-3">
              <PaymentDetails amountUsd={p.amountUsd} compact />
            </div>
          )}

          {showForm && (
            <form onSubmit={submit} className="mt-3 flex flex-wrap items-start gap-2">
              <label htmlFor={`order-no-${p.id}`} className="sr-only">Order No.</label>
              <input
                id={`order-no-${p.id}`}
                type="text"
                value={orderNo}
                onChange={(e) => setOrderNo(e.target.value)}
                placeholder="Enter your Order No."
                maxLength={64}
                autoComplete="off"
                className="flex-1 min-w-[12rem] rounded border border-slate-300 dark:border-navy-600 px-3 py-2 text-sm focus:outline-none focus:border-brand-500 dark:bg-navy-700/50"
              />
              <Button type="submit" size="sm" disabled={submitting}>
                {submitting ? 'Submitting…' : p.status === 'awaiting_order_no' ? 'Submit' : 'Resubmit'}
              </Button>
              {editing && (
                <Button type="button" variant="outline" size="sm" onClick={() => { setEditing(false); setError(''); }} disabled={submitting}>
                  Cancel
                </Button>
              )}
              {error && <p className="w-full text-xs text-rose-600 dark:text-rose-400">{error}</p>}
            </form>
          )}
        </>
      )}
    </li>
  );
}
