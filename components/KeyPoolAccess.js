import React, { useEffect, useState } from 'react';
import { BadgeCheck, Boxes, CheckCircle2, Loader2, Lock } from 'lucide-react';
import Button from './Button';
import { api } from '../lib/api.js';

const inputCls =
  'block w-full rounded-lg border border-slate-200 dark:border-navy-600 bg-white dark:bg-navy-900/40 px-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500/60';

/**
 * Key pools in the seller section. Locked until the organization is a
 * verified provider: tapping it asks for access, which messages every admin.
 * An admin then contacts the person, checks they own the keys, and grants the
 * badge by hand in /admin/providers, after which this card unlocks.
 */
export default function KeyPoolAccess({ compact = false }) {
  const [status, setStatus] = useState(null); // { verifiedProvider, requestedAt }
  const [email, setEmail] = useState('');
  const [open, setOpen] = useState(false);
  const [company, setCompany] = useState('');
  const [website, setWebsite] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.get('/api/marketplace/provider-status'), api.get('/api/auth/me').catch(() => null)])
      .then(([s, me]) => {
        if (cancelled) return;
        setStatus(s.data);
        setEmail(me?.data?.user?.email || '');
      })
      .catch(() => !cancelled && setStatus({ verifiedProvider: false, requestedAt: null }));
    return () => {
      cancelled = true;
    };
  }, []);

  const send = async (e) => {
    e.preventDefault();
    setSending(true);
    setError('');
    try {
      const res = await api.post('/api/marketplace/provider-request', {
        company: company.trim() || undefined,
        website: website.trim() || undefined,
        note: note.trim() || undefined,
      });
      setStatus((s) => ({ ...s, requestedAt: res.data.requestedAt }));
      setOpen(false);
    } catch (err) {
      setError(err.message || 'Could not send the request.');
    } finally {
      setSending(false);
    }
  };

  const shell = `rounded-xl border p-5 ${compact ? '' : 'mb-8'} `;

  if (!status) {
    return (
      <div className={`${shell}border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-800/50 flex items-center gap-2 text-sm text-slate-500`}>
        <Loader2 className="h-4 w-4 animate-spin" /> Loading key pools…
      </div>
    );
  }

  // Unlocked.
  if (status.verifiedProvider) {
    return (
      <a
        href="/seller/pool"
        className={`${shell}block border-brand-200 dark:border-brand-500/30 bg-brand-50 dark:bg-brand-500/10 hover:border-brand-400 transition-colors`}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Boxes className="h-6 w-6 shrink-0 text-brand-600 dark:text-brand-400" />
            <div>
              <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                Key pools <BadgeCheck className="h-4 w-4 text-brand-600" />
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-300">Sell many keys at once, a different key for every buyer.</p>
            </div>
          </div>
          <span className="text-sm font-medium text-brand-700 dark:text-brand-300 whitespace-nowrap">Create a key pool →</span>
        </div>
      </a>
    );
  }

  // Locked, request already sent.
  if (status.requestedAt) {
    return (
      <div className={`${shell}border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-800/50`}>
        <div className="flex items-start gap-3">
          <Lock className="h-6 w-6 shrink-0 text-slate-400" />
          <div>
            <p className="font-semibold text-slate-900 dark:text-white">Key pools · locked</p>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" /> Access requested on {new Date(status.requestedAt).toLocaleDateString()}
            </p>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              An admin will contact you in <a href="/messages" className="text-brand-600 hover:underline">Messages</a>
              {email ? <> or at <span className="font-medium">{email}</span></> : null} to verify your company. Key pools unlock here once you're verified.
            </p>
            {Date.now() - new Date(status.requestedAt).getTime() > 24 * 3600 * 1000 && (
              <button
                type="button"
                onClick={() => {
                  setStatus((s) => ({ ...s, requestedAt: null }));
                  setOpen(true);
                }}
                className="mt-2 text-xs font-medium text-brand-600 hover:underline"
              >
                No reply yet? Send the request again
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Locked: tap to request.
  return (
    <div className={`${shell}border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-800/50`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full text-left flex items-center justify-between gap-3"
        aria-expanded={open}
      >
        <div className="flex items-start gap-3">
          <Lock className="h-6 w-6 shrink-0 text-slate-400" />
          <div>
            <p className="font-semibold text-slate-900 dark:text-white">Key pools · locked</p>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              For AI companies selling many of their own keys, one per buyer. Tap to request access.
            </p>
          </div>
        </div>
        <span className="text-sm font-medium text-brand-700 dark:text-brand-300 whitespace-nowrap">{open ? 'Close' : 'Unlock →'}</span>
      </button>

      {open && (
        <form onSubmit={send} className="mt-4 space-y-3 border-t border-slate-200 dark:border-navy-700 pt-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Your request goes to the ApiTradeX admins. They will message you{email ? ` (${email})` : ''} to confirm your company owns the keys, then unlock key pools for you.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <input className={inputCls} placeholder="Company name (optional)" value={company} onChange={(e) => setCompany(e.target.value)} maxLength={200} />
            <input className={inputCls} placeholder="Company website (optional)" value={website} onChange={(e) => setWebsite(e.target.value)} maxLength={300} />
          </div>
          <textarea
            className={inputCls}
            rows={3}
            placeholder="Anything the admins should know: which provider, how many keys, credit per key… (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={1000}
          />
          {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <div className="flex justify-end">
            <Button type="submit" disabled={sending}>
              {sending ? (
                <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Sending…</span>
              ) : (
                'Request access'
              )}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
