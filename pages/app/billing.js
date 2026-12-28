import { useCallback, useEffect, useState } from 'react';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import AddFunds from '../../components/AddFunds';
import { api, formatBalance, formatUsd } from '../../lib/api.js';

const TYPE_LABEL = {
  CREDIT_PURCHASE: 'Top-up',
  DEMO_CREDIT: 'Demo credit',
  USAGE_DEBIT: 'Model usage',
  REFUND: 'Refund',
  ADJUSTMENT: 'Adjustment',
};

/** Signed dollars. Model usage is often a fraction of a cent, so small amounts keep more decimals. */
function signedUsd(value) {
  const n = Number(value) || 0;
  const abs = Math.abs(n);
  return `${n < 0 ? '−' : '+'}${abs > 0 && abs < 0.01 ? `$${abs.toFixed(6)}` : formatUsd(abs)}`;
}

export default function BillingPage() {
  const [overview, setOverview] = useState(null);
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api.get('/api/billing/overview')
      .then((res) => { setOverview(res.data); setError(''); })
      .catch((err) => setError(err.status === 403 ? 'Your role in this workspace can’t view or add funds. Ask the workspace owner.' : err.message || 'Could not load your balance.'));
    api.get('/api/billing/transactions', { query: { account: 'BUYER', limit: 20 } })
      .then((res) => setHistory(res.data.data || []))
      .catch(() => setHistory(null));
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="min-h-screen text-ink">
      <Navbar />
      <main className="container-page max-w-3xl py-8">
        <h1 className="text-[22px] sm:text-[28px] font-bold tracking-[-0.03em]">Add funds</h1>
        <p className="mt-1 text-sm text-ink-muted">Your balance pays for models you call through the API or the Playground.</p>
        {error && <p className="mt-4 text-sm text-rose-400" role="alert">{error}</p>}

        {!overview && !error && <p className="mt-6 text-sm text-ink-muted">Loading…</p>}
        {overview && (
          <>
            <div className="mt-6 border border-line p-4">
              <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-ink-muted">Balance</p>
              <p className="mt-1 font-mono text-3xl font-semibold">{formatBalance(overview.balanceUsd)}</p>
              {overview.demoBalanceUsd > 0 && <p className="mt-1 text-xs text-ink-muted">Includes {formatBalance(overview.demoBalanceUsd)} demo credit, spent first</p>}
              {overview.heldUsd > 0 && <p className="mt-1 text-xs text-ink-muted">{formatBalance(overview.heldUsd)} held for requests in progress</p>}
            </div>
            {overview.topUps
              ? <AddFunds config={overview.topUps} onPaid={load} />
              : <p className="mt-6 text-sm text-ink-muted">Adding funds isn’t available right now. Please try again later.</p>}
          </>
        )}

        {history && (
          <section className="mt-8">
            <h2 className="text-sm font-semibold">Recent activity</h2>
            {history.length === 0 ? (
              <p className="mt-2 text-sm text-ink-muted">Nothing yet. Top-ups and model usage will show here.</p>
            ) : (
              <ul className="mt-3 border border-line">
                {history.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-4 border-b border-line px-4 py-3 last:border-b-0">
                    <div className="min-w-0">
                      <p className="text-sm">{TYPE_LABEL[t.type] || t.type}</p>
                      <p className="text-xs text-ink-muted">
                        {new Date(t.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                        {t.status !== 'COMPLETED' && ` · ${t.status.toLowerCase()}`}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-sm">{signedUsd(t.amountUsd)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </main>
      <Footer />
    </div>
  );
}
