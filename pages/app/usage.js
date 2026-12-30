import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/router';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import Button from '../../components/Button';
import Card from '../../components/Card';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { Clock, Download } from 'lucide-react';
import { api, formatBalance, formatTokens, formatPct } from '../../lib/api.js';
import { cn } from '../../components/lib/cn.js';

export default function UsagePage() {
  const [days, setDays] = useState(30);
  const [summary, setSummary] = useState(null);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const router = useRouter();
  // ?key=<id> shows one API key; without it, everything in the workspace.
  const keyId = typeof router.query.key === 'string' ? router.query.key : '';

  useEffect(() => {
    if (!router.isReady) return undefined;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError('');
      try {
        const [sRes, rRes] = await Promise.all([
          api.get('/api/usage/summary', { query: { days, ...(keyId ? { apiKeyId: keyId } : {}) } }),
          api.get('/api/usage/requests', { query: { limit: 25, ...(keyId ? { apiKeyId: keyId } : {}) } }),
        ]);
        if (!cancelled) {
          setSummary(sRes.data);
          setRequests(rRes.data.data || []);
        }
      } catch (e) {
        if (!cancelled) setError(e.message || 'Could not load your usage.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [days, keyId, router.isReady, reload]);

  if (loading) {
    return (
      <div className="min-h-screen bg-canvas dark:bg-navy-950">
        <Navbar />
        <section className="py-10"><div className="container-page"><h1 className="text-h1 text-slate-900 dark:text-white">Usage</h1><p className="text-slate-600 dark:text-slate-300">Loading…</p></div></section>
        <Footer />
      </div>
    );
  }

  const totals = summary?.totals || {};
  const tokens = (totals.inputTokens ?? 0) + (totals.outputTokens ?? 0);
  const saved = totals.baselineUsd > totals.costUsd ? totals.baselineUsd - totals.costUsd : 0;
  const keyName = summary?.byKey?.find((k) => k.apiKeyId === keyId)?.name ?? requests[0]?.apiKeyName;
  const showKey = (id) => router.push(id ? { pathname: '/app/usage', query: { key: id } } : '/app/usage', undefined, { shallow: true });
  const statusColor = (status) => {
    switch (status) {
      case 'SUCCESS': return 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/10';
      case 'FAILED': return 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-900/10';
      case 'REJECTED': return 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/10';
      default: return 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-navy-800/50';
    }
  };

  return (
    <div className="min-h-screen bg-canvas dark:bg-navy-950">
      <Navbar />

      <div className="border-b border-slate-200/60 dark:border-navy-700/30 bg-white/60 dark:bg-navy-950/60 backdrop-blur-md sticky top-0 z-20">
        <div className="container-page py-4">
          <h1 className="text-h1 text-slate-900 dark:text-white">Usage</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{keyId ? `Requests, tokens and cost of the API key “${keyName ?? 'selected key'}”.` : 'Requests, tokens and cost of your API keys and the Playground.'}</p>
        </div>
      </div>

      <div className="container-page py-10">
        {error && (
          <div className="mb-6 flex items-center gap-3" role="alert">
            <p className="text-sm text-rose-500">{error}</p>
            <Button variant="outline" size="sm" onClick={() => setReload((n) => n + 1)}>Try again</Button>
          </div>
        )}

        {/* Period selector */}
        <div className="flex flex-wrap items-center gap-3 mb-8">
          {keyId && (
            <Button variant="outline" size="sm" onClick={() => showKey('')}>← All usage</Button>
          )}
          {[7, 30, 90].map((d) => (
            <Button
              key={d}
              variant={days === d ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setDays(d)}
            >
              {d}D
            </Button>
          ))}
          <Button variant="outline" size="sm" onClick={() => {
            window.open('/api/usage/export.csv?days=' + days, '_blank');
          }}>
            <Download className="mr-2 h-3 w-3" /> Export CSV
          </Button>
        </div>

        {/* Totals */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 mb-8">
          <Card className="p-6">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300 uppercase tracking-tighter mb-2">Last {days}d spend</p>
            <div className="flex items-baseline gap-1">
              <span className="text-3xl font-bold text-slate-900 dark:text-white">{formatBalance(totals.costUsd)}</span>
              {saved > 0 && (
                <span className="text-sm font-medium text-emerald-600 dark:text-emerald-400 ml-1">
                  −{formatPct((saved / totals.baselineUsd) * 100)}
                </span>
              )}
            </div>
          </Card>
          <Card className="p-6">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300 uppercase tracking-tighter mb-2">Failed requests</p>
            <div className="flex items-baseline gap-1">
              <span className="text-3xl font-bold text-slate-900 dark:text-white">{(totals.failures ?? 0).toLocaleString()}</span>
            </div>
          </Card>
          <Card className="p-6">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300 uppercase tracking-tighter mb-2">Requests</p>
            <div className="flex items-baseline gap-1">
              <span className="text-3xl font-bold text-slate-900 dark:text-white">{(totals.requests ?? 0).toLocaleString()}</span>
            </div>
          </Card>
          <Card className="p-6">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300 uppercase tracking-tighter mb-2">Tokens</p>
            <div className="flex items-baseline gap-1">
              <span className="text-3xl font-bold text-slate-900 dark:text-white">{formatTokens(tokens)}</span>
            </div>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Spend chart */}
          <div className="lg:col-span-7">
            <Card className="p-0">
              <div className="p-6 border-b border-slate-100 dark:border-navy-800/30">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Spend over time</h3>
              </div>
              <div className="p-6">
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={summary?.series || []}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#232323" />
                      <XAxis stroke="#333333" dataKey="day" tick={{ fontSize: 11, fill: '#8B8B87', fontFamily: '"Geist Mono", monospace' }} interval="preserveStartEnd" />
                      <YAxis stroke="#333333" width={80} tickFormatter={(v) => formatBalance(v)} tick={{ fontSize: 11, fill: '#8B8B87', fontFamily: '"Geist Mono", monospace' }} />
                      <Tooltip formatter={(v) => [formatBalance(v), 'Spend']} contentStyle={{ background: '#0a0a0a', border: '1px solid #333', borderRadius: 0, fontFamily: '"Geist Mono", monospace', fontSize: 12 }} labelStyle={{ color: '#8B8B87' }} itemStyle={{ color: '#F5F5F4' }} cursor={{ fill: '#ffffff08', stroke: '#333' }} />
                      <Bar dataKey="costUsd" fill="#3B82F6" radius={0} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </Card>
          </div>

          {/* Recent requests */}
          <div className="lg:col-span-5">
            <Card className="p-0">
              <div className="p-6 border-b border-slate-100 dark:border-navy-800/30">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                  Recent requests
                </h3>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-navy-800/30">
                {requests.length ? (
                  requests.map((r) => (
                    <div key={r.id} className="p-4 hover:bg-slate-50/50 dark:hover:bg-navy-700/30 transition-colors">
                      <div className="flex justify-between items-start mb-2">
                        <div className="flex items-center gap-2">
                          <div className="h-6 w-6 rounded-lg bg-brand-100 dark:bg-brand-900/20 flex items-center justify-center text-brand-600 dark:text-brand-400 text-xs">
                            {r.requestedModel.charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{r.requestedModel}</p>
                            <p className="text-xs text-slate-600 dark:text-slate-300">{r.apiKeyName ? `Key: ${r.apiKeyName}` : r.source === 'API' ? 'API' : 'Playground'} • {new Date(r.createdAt).toLocaleString()}</p>
                          </div>
                        </div>
                        <div className="text-right">
                          <span className="text-xs font-medium text-slate-900 dark:text-white">{formatBalance(r.costUsd)}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                        <span className={cn('px-2 py-0.5 rounded text-[10px] font-medium', statusColor(r.status))}>
                          {r.status}
                        </span>
                        <span>•</span>
                        <span>{r.inputTokens} in · {r.outputTokens} out</span>
                        <span>•</span>
                        <span>{r.latencyMs ? r.latencyMs + 'ms' : '—'}</span>
                      </div>
                      {r.errorMessage && <p className="mt-2 text-xs text-rose-500 break-words">{r.errorMessage}</p>}
                    </div>
                  ))
                ) : (
                  <div className="p-6 text-center text-slate-600 dark:text-slate-300 text-sm">No recent requests.</div>
                )}
              </div>
            </Card>
          </div>
        </div>

        {/* By API key */}
        {!keyId && (
          <Card className="mt-8 overflow-hidden">
            <div className="p-6 border-b border-slate-100 dark:border-navy-800/30">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Usage by API key</h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">Last {days} days</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-navy-700 text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">
                    <th className="px-6 py-3 text-left">Key</th>
                    <th className="px-6 py-3 text-right">Spend</th>
                    <th className="px-6 py-3 text-right">Requests</th>
                    <th className="px-6 py-3 text-right">Failed</th>
                    <th className="px-6 py-3 text-right">Tokens</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-navy-700">
                  {(summary?.byKey || []).map((k) => (
                    <tr key={k.apiKeyId ?? 'dashboard'}>
                      <td className="px-6 py-3 font-medium text-slate-900 dark:text-white">
                        {k.apiKeyId ? <button type="button" className="underline" onClick={() => showKey(k.apiKeyId)}>{k.name}</button> : 'Playground, without a key'}
                      </td>
                      <td className="px-6 py-3 text-right text-slate-900 dark:text-white">{formatBalance(k.costUsd)}</td>
                      <td className="px-6 py-3 text-right text-slate-600 dark:text-slate-300">{k.requests}</td>
                      <td className="px-6 py-3 text-right text-slate-600 dark:text-slate-300">{k.failures}</td>
                      <td className="px-6 py-3 text-right text-slate-600 dark:text-slate-300 font-mono">{formatTokens(k.tokens)}</td>
                    </tr>
                  ))}
                  {!summary?.byKey?.length && (
                    <tr><td colSpan={5} className="px-6 py-6 text-center text-slate-600 dark:text-slate-300">No usage in this period.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {/* By model table */}
        <Card className="mt-8 overflow-hidden">
          <div className="p-6 border-b border-slate-100 dark:border-navy-800/30">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Spend by model</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">Last {days} days</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-slate-100 dark:border-navy-700">
                  <th className="px-6 py-3 text-left text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">Model</th>
                  <th className="px-6 py-3 text-right text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">Spend</th>
                  <th className="px-6 py-3 text-right text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">Baseline</th>
                  <th className="px-6 py-3 text-right text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">Savings</th>
                  <th className="px-6 py-3 text-right text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">Requests</th>
                  <th className="px-6 py-3 text-right text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">Tokens</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-navy-700">
                {(summary?.byModel || []).map((m) => {
                  // Not every model has a list price to compare with.
                  const savings = m.baselineUsd > 0 ? m.baselineUsd - m.costUsd : null;
                  return (
                    <tr key={m.modelId} className="hover:bg-slate-50/50 dark:hover:bg-navy-700/30 transition-colors">
                      <td className="px-6 py-3">
                        <div className="text-sm font-medium text-slate-900 dark:text-white truncate">{m.modelId}</div>
                      </td>
                      <td className="px-6 py-3 text-right text-sm font-medium text-slate-900 dark:text-white">{formatBalance(m.costUsd)}</td>
                      <td className="px-6 py-3 text-right text-sm text-slate-600 dark:text-slate-300">{m.baselineUsd > 0 ? formatBalance(m.baselineUsd) : '—'}</td>
                      <td className="px-6 py-3 text-right text-sm font-medium text-emerald-600 dark:text-emerald-400">{savings === null ? '—' : formatBalance(savings)}</td>
                      <td className="px-6 py-3 text-right text-sm text-slate-600 dark:text-slate-300">{m.requests}</td>
                      <td className="px-6 py-3 text-right text-sm text-slate-600 dark:text-slate-300 font-mono">{formatTokens(m.tokens)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <Footer />
    </div>
  );
}
