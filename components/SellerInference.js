import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Button from './Button';
import Input from './Input';
import Badge from './ui/badge';
import { Server, Cpu, RefreshCw, Trash2, KeyRound, Play, Pause, CheckCircle2, XCircle } from 'lucide-react';
import { api, formatUsd } from '../lib/api.js';

/**
 * Sell inference from your own hardware: connect an OpenAI-compatible server
 * (vLLM, Ollama, llama.cpp, TGI, LM Studio…), map the open-weights models it
 * serves to catalog models, set prices per million tokens, test, and go live.
 * The router sends paying traffic to the cheapest healthy offer.
 */

const card = 'bg-white dark:bg-navy-800/50 rounded-xl p-6 shadow-sm';
const selectCls =
  'block w-full h-[42px] border px-3 text-sm text-ink bg-[#070707] border-line-2 focus:outline-none focus:border-ink-2';

function Stat({ label, value, sub }) {
  return (
    <div className="border border-line px-4 py-3">
      <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-ink-muted">{label}</p>
      <p className="mt-1 font-mono text-xl font-semibold text-ink">{value}</p>
      {sub && <p className="text-xs text-ink-faint mt-0.5">{sub}</p>}
    </div>
  );
}

function StatusBadge({ status }) {
  const good = status === 'VERIFIED' || status === 'ACTIVE' || status === 'HEALTHY';
  const bad = status === 'FAILED' || status === 'SUSPENDED' || status === 'UNHEALTHY';
  return (
    <Badge variant={good ? 'default' : bad ? 'destructive' : 'secondary'} className={good ? 'text-emerald-400 border-emerald-500/50' : undefined}>
      {String(status).toLowerCase()}
    </Badge>
  );
}

function ConnectServer({ onConnected }) {
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/api/sellers/endpoints', {
        name: name.trim(),
        adapter: 'openai_compatible',
        baseUrl: baseUrl.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      setName('');
      setBaseUrl('');
      setApiKey('');
      onConnected(res.data.endpoint);
    } catch (err) {
      setError(err.message || 'Could not connect this server.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        <Input label="Name" placeholder="e.g. Home rig (2× RTX 4090)" value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} />
        <Input label="Base URL" placeholder="https://gpu.example.com/v1" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} required />
        <Input
          label="API key (optional)"
          type="password"
          placeholder="Only if your server requires one"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          autoComplete="off"
        />
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        Any OpenAI-compatible server works: vLLM, Ollama (<code>/v1</code>), llama.cpp server, TGI or LM Studio. It must be
        reachable from the internet over HTTPS. A key, if you give one, is stored encrypted and only sent to your server.
      </p>
      {error && <p className="text-sm text-rose-500" role="alert">{error}</p>}
      <Button type="submit" disabled={busy}>
        <Server className="w-4 h-4" /> {busy ? 'Connecting and checking…' : 'Connect server'}
      </Button>
    </form>
  );
}

/** Swap the key stored for a server, for example after it expired or was revoked. */
function ReplaceKey({ endpoint, onReplaced, onCancel }) {
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.patch(`/api/sellers/endpoints/${endpoint.id}`, { apiKey: apiKey.trim() }, { timeoutMs: 30000 });
      await onReplaced(res.data.endpoint);
    } catch (err) {
      setError(err.message || 'Could not replace this key.');
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="w-full space-y-3">
      <Input label="New API key" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" maxLength={500} required />
      <p className="text-xs text-slate-500 dark:text-slate-400">
        This pauses the server&rsquo;s offers. Test each one again below, then go live.
      </p>
      {error && <p className="text-sm text-rose-500" role="alert">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy || !apiKey.trim()}>{busy ? 'Checking…' : 'Save key'}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
      </div>
    </form>
  );
}

/** How much traffic an offer takes: parallel requests, and how long one request may run. */
function LimitFields({ concurrency, timeout, onConcurrency, onTimeout }) {
  return (
    <>
      <Input
        label="Requests at once"
        type="number" min="1" max="1000" step="1"
        value={concurrency}
        onChange={(e) => onConcurrency(e.target.value)}
        helper="Requests over this limit go to another seller, or are refused if there is none."
        required
      />
      <Input
        label="Time limit (seconds)"
        type="number" min="1" max="300" step="1"
        value={timeout}
        onChange={(e) => onTimeout(e.target.value)}
        helper="Longest one whole reply may take. A buyer's own limit can be shorter."
        required
      />
    </>
  );
}

function AddOffer({ endpoints, models, feeBps, onCreated }) {
  const verified = endpoints.filter((e) => e.status === 'VERIFIED');
  const [endpointId, setEndpointId] = useState('');
  const [modelId, setModelId] = useState('');
  const [upstreamModel, setUpstreamModel] = useState('');
  const [inputPrice, setInputPrice] = useState('');
  const [outputPrice, setOutputPrice] = useState('');
  const [concurrency, setConcurrency] = useState('8');
  const [timeout, setTimeoutSeconds] = useState('30');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const endpoint = verified.find((e) => e.id === endpointId) || verified[0];
  const discovered = endpoint?.discoveredModels || [];
  const model = models.find((m) => m.id === modelId);
  const keepPct = 100 - (feeBps ?? 0) / 100;

  useEffect(() => {
    if (!endpointId && verified[0]) setEndpointId(verified[0].id);
  }, [endpointId, verified]);

  if (!verified.length) {
    return <p className="text-sm text-slate-600 dark:text-slate-300">Connect a server above and let it pass the check first.</p>;
  }

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/api/sellers/offers', {
        endpointId: endpoint.id,
        modelId,
        upstreamModel,
        inputPriceUsd: Number(inputPrice),
        outputPriceUsd: Number(outputPrice),
        maxConcurrency: Number(concurrency),
        timeoutMs: Number(timeout) * 1000,
      });
      setModelId('');
      setUpstreamModel('');
      setInputPrice('');
      setOutputPrice('');
      setConcurrency('8');
      setTimeoutSeconds('30');
      onCreated(res.data.offer);
    } catch (err) {
      setError(err.message || 'Could not create this offer.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        <label className="space-y-1.5">
          <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-ink-muted">Server</span>
          <select className={selectCls} value={endpoint?.id || ''} onChange={(e) => { setEndpointId(e.target.value); setUpstreamModel(''); }}>
            {verified.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </label>
        <label className="space-y-1.5">
          <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-ink-muted">Model buyers ask for</span>
          <select className={selectCls} value={modelId} onChange={(e) => setModelId(e.target.value)} required>
            <option value="">Choose an open-weights model…</option>
            {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        <label className="space-y-1.5">
          <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-ink-muted">Model name on your server</span>
          <select className={selectCls} value={upstreamModel} onChange={(e) => setUpstreamModel(e.target.value)} required>
            <option value="">{discovered.length ? 'Choose what your server runs…' : 'Your server reported no models'}</option>
            {discovered.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Input label="Input price ($ / 1M tokens)" type="number" min="0.01" step="0.01" value={inputPrice} onChange={(e) => setInputPrice(e.target.value)} required />
        <Input label="Output price ($ / 1M tokens)" type="number" min="0.01" step="0.01" value={outputPrice} onChange={(e) => setOutputPrice(e.target.value)} required />
        <div className="text-xs text-slate-500 dark:text-slate-400 self-end pb-1">
          {model?.baseline ? (
            <>Provider list price: {formatUsd(model.baseline.inputPerM)} in / {formatUsd(model.baseline.outputPerM)} out.<br /></>
          ) : null}
          {model?.bestOffer ? <>Cheapest live offer: {formatUsd(model.bestOffer.inputPerM)} / {formatUsd(model.bestOffer.outputPerM)}.<br /></> : null}
          You keep {keepPct}% of what buyers pay.
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <LimitFields concurrency={concurrency} timeout={timeout} onConcurrency={setConcurrency} onTimeout={setTimeoutSeconds} />
      </div>
      {error && <p className="text-sm text-rose-500" role="alert">{error}</p>}
      <Button type="submit" disabled={busy}>
        <Cpu className="w-4 h-4" /> {busy ? 'Saving…' : 'Add offer'}
      </Button>
    </form>
  );
}

function OfferRow({ offer, onChanged, onRemoved }) {
  const [busy, setBusy] = useState('');
  const [steps, setSteps] = useState(null);
  const [limits, setLimits] = useState(null); // { concurrency, timeout } while editing
  const [error, setError] = useState('');

  const run = async (what, fn) => {
    setBusy(what);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(err.message || 'Something went wrong.');
    } finally {
      setBusy('');
    }
  };

  const validate = () =>
    run('validate', async () => {
      const res = await api.post(`/api/sellers/offers/${offer.id}/validate`);
      setSteps(res.data.steps || []);
      onChanged(res.data.offer);
    });
  const activate = () => run('activate', async () => onChanged((await api.post(`/api/sellers/offers/${offer.id}/activate`)).data.offer));
  const pause = () => run('pause', async () => onChanged((await api.post(`/api/sellers/offers/${offer.id}/pause`)).data.offer));
  const saveLimits = (e) => {
    e.preventDefault();
    return run('limits', async () => {
      const res = await api.patch(`/api/sellers/offers/${offer.id}`, {
        maxConcurrency: Number(limits.concurrency),
        timeoutMs: Number(limits.timeout) * 1000,
      });
      onChanged(res.data.offer);
      setLimits(null);
    });
  };
  const remove = () =>
    run('remove', async () => {
      await api.delete(`/api/sellers/offers/${offer.id}`);
      onRemoved(offer.id);
    });

  return (
    <li className="py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-900 dark:text-white">
            {offer.modelName || offer.modelId} <span className="text-slate-500 dark:text-slate-400 font-normal">on {offer.endpointName}</span>
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Serves <code>{offer.upstreamModel}</code> · {formatUsd(offer.inputPriceUsd)} in / {formatUsd(offer.outputPriceUsd)} out per 1M tokens
            {' · '}{offer.maxConcurrency} at once · {offer.timeoutMs / 1000}s limit
            {offer.stats?.requests ? ` · ${offer.stats.requests} requests` : ''}
          </p>
          {offer.validationError && <p className="text-xs text-rose-500 mt-1">{offer.validationError}</p>}
          {offer.lastFailureReason && offer.healthStatus !== 'HEALTHY' && (
            <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">Last failure: {offer.lastFailureReason}</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge status={offer.status} />
          {offer.status === 'ACTIVE' && <StatusBadge status={offer.healthStatus} />}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={validate} disabled={!!busy}>
          <RefreshCw className="w-3.5 h-3.5" /> {busy === 'validate' ? 'Testing…' : 'Test'}
        </Button>
        {offer.status === 'ACTIVE' ? (
          <Button size="sm" variant="outline" onClick={pause} disabled={!!busy}>
            <Pause className="w-3.5 h-3.5" /> Pause
          </Button>
        ) : (
          <Button size="sm" onClick={activate} disabled={!!busy || !offer.validatedAt} title={offer.validatedAt ? '' : 'Pass the test first'}>
            <Play className="w-3.5 h-3.5" /> Go live
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() => setLimits(limits ? null : { concurrency: String(offer.maxConcurrency), timeout: String(offer.timeoutMs / 1000) })}
          disabled={!!busy}
        >
          {limits ? 'Cancel' : 'Edit limits'}
        </Button>
        <Button size="sm" variant="danger" onClick={remove} disabled={!!busy}>
          <Trash2 className="w-3.5 h-3.5" /> Remove
        </Button>
      </div>
      {limits && (
        <form onSubmit={saveLimits} className="mt-3 grid gap-4 md:grid-cols-3">
          <LimitFields
            concurrency={limits.concurrency}
            timeout={limits.timeout}
            onConcurrency={(concurrency) => setLimits((l) => ({ ...l, concurrency }))}
            onTimeout={(timeout) => setLimits((l) => ({ ...l, timeout }))}
          />
          <div className="md:pt-5">
            <Button type="submit" size="sm" disabled={!!busy}>{busy === 'limits' ? 'Saving…' : 'Save limits'}</Button>
          </div>
        </form>
      )}
      {error && <p className="mt-2 text-sm text-rose-500" role="alert">{error}</p>}
      {steps && (
        <ul className="mt-3 space-y-1">
          {steps.map((s) => (
            <li key={s.name} className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300">
              {s.ok ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" /> : <XCircle className="w-3.5 h-3.5 text-rose-500 mt-0.5 shrink-0" />}
              <span><strong>{s.name}</strong>{s.detail ? ` — ${s.detail}` : ''}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export default function SellerInference() {
  const [overview, setOverview] = useState(null);
  const [endpoints, setEndpoints] = useState([]);
  const [offers, setOffers] = useState([]);
  const [models, setModels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [endpointBusy, setEndpointBusy] = useState('');
  const [endpointMsg, setEndpointMsg] = useState('');
  const [replacingKey, setReplacingKey] = useState(''); // endpoint id

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const [o, e, f, m] = await Promise.all([
        api.get('/api/sellers/overview'),
        api.get('/api/sellers/endpoints'),
        api.get('/api/sellers/offers'),
        api.get('/api/models', { query: { sort: 'name' } }),
      ]);
      setOverview(o.data);
      setEndpoints(e.data.data || []);
      setOffers(f.data.data || []);
      setModels((m.data.data || []).filter((x) => x.apiSupported));
    } catch (err) {
      setLoadError(err.message || 'Could not load your seller dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const replaceOffer = (o) => setOffers((list) => list.map((x) => (x.id === o.id ? { ...x, ...o } : x)));
  const liveCount = useMemo(() => offers.filter((o) => o.status === 'ACTIVE').length, [offers]);

  const recheck = async (ep) => {
    setEndpointBusy(ep.id);
    setEndpointMsg('');
    try {
      const res = await api.post(`/api/sellers/endpoints/${ep.id}/verify`);
      setEndpoints((list) => list.map((x) => (x.id === ep.id ? res.data.endpoint : x)));
    } catch (err) {
      setEndpointMsg(err.message || 'Could not check this server.');
    } finally {
      setEndpointBusy('');
    }
  };

  const removeEndpoint = async (ep) => {
    if (!window.confirm(`Disconnect “${ep.name}”? Its offers stop receiving traffic and its stored key is deleted.`)) return;
    setEndpointBusy(ep.id);
    setEndpointMsg('');
    try {
      await api.delete(`/api/sellers/endpoints/${ep.id}`);
      setEndpoints((list) => list.filter((x) => x.id !== ep.id));
      setOffers((list) => list.filter((o) => o.endpointId !== ep.id));
    } catch (err) {
      setEndpointMsg(err.message || 'Could not disconnect this server.');
    } finally {
      setEndpointBusy('');
    }
  };

  return (
    <div className="space-y-8">
          <div className={card}>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Sell inference</h2>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 max-w-2xl">
                  Run open-weights models like Llama, Mistral, Qwen or DeepSeek on your own GPUs and get paid for every
                  request. You own the hardware and set your price; buyers&rsquo; requests are routed to the cheapest
                  healthy offer.
                </p>
              </div>
            </div>
            {overview && (
              <div className="mt-6 grid grid-cols-2 md:grid-cols-4 gap-3">
                <Stat label="Balance" value={formatUsd(overview.sellerBalanceUsd)} sub={overview.pendingPayoutsUsd ? `${formatUsd(overview.pendingPayoutsUsd)} in payouts` : null} />
                <Stat label="Earned, 30 days" value={formatUsd(overview.last30d.earningsUsd)} sub={`${overview.last30d.requests} requests`} />
                <Stat label="Live offers" value={liveCount} sub={`${endpoints.length} server${endpoints.length === 1 ? '' : 's'}`} />
                <Stat label="You keep" value={`${100 - overview.platformFeeBps / 100}%`} sub="of each request's price" />
              </div>
            )}
          </div>

          {loadError && <p className="text-sm text-rose-500" role="alert">{loadError}</p>}
          {loading ? (
            <p className="text-sm text-slate-600 dark:text-slate-300">Loading…</p>
          ) : (
            <>
              <section className={card}>
                <h3 className="text-lg font-semibold text-slate-900 dark:text-white">1. Your servers</h3>
                {endpoints.length > 0 && (
                  <ul className="mt-3 divide-y divide-slate-200 dark:divide-navy-700">
                    {endpoints.map((ep) => (
                      <li key={ep.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-white">{ep.name}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 break-all">
                            {ep.baseUrl} · {ep.discoveredModelCount} model{ep.discoveredModelCount === 1 ? '' : 's'} found
                            {ep.credentialHint ? ` · key ${ep.credentialHint}` : ' · no key'}
                          </p>
                          {ep.status !== 'VERIFIED' && ep.statusMessage && <p className="text-xs text-rose-500 mt-0.5">{ep.statusMessage}</p>}
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusBadge status={ep.status} />
                          <Button size="sm" variant="outline" onClick={() => recheck(ep)} disabled={endpointBusy === ep.id}>
                            <RefreshCw className="w-3.5 h-3.5" /> {endpointBusy === ep.id ? 'Checking…' : 'Re-check'}
                          </Button>
                          {ep.adapter !== 'demo' && (
                            <Button size="sm" variant="outline" onClick={() => setReplacingKey((id) => (id === ep.id ? '' : ep.id))} disabled={endpointBusy === ep.id}>
                              <KeyRound className="w-3.5 h-3.5" /> {ep.credentialHint ? 'Replace key' : 'Add key'}
                            </Button>
                          )}
                          <Button size="sm" variant="danger" onClick={() => removeEndpoint(ep)} disabled={endpointBusy === ep.id}>
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                        {replacingKey === ep.id && (
                          <ReplaceKey
                            endpoint={ep}
                            onCancel={() => setReplacingKey('')}
                            onReplaced={async (updated) => {
                              setEndpoints((list) => list.map((x) => (x.id === updated.id ? { ...x, ...updated } : x)));
                              await load(); // its offers are paused now
                              setReplacingKey('');
                            }}
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {endpointMsg && <p className="mt-2 text-sm text-rose-500" role="alert">{endpointMsg}</p>}
                <div className="mt-5">
                  <ConnectServer onConnected={(ep) => setEndpoints((list) => [ep, ...list])} />
                </div>
              </section>

              <section className={card}>
                <h3 className="text-lg font-semibold text-slate-900 dark:text-white">2. Offers</h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                  An offer says which catalog model your server answers for, and at what price. Test it, then go live.
                </p>
                {offers.length > 0 ? (
                  <ul className="mt-3 divide-y divide-slate-200 dark:divide-navy-700">
                    {offers.map((o) => (
                      <OfferRow
                        key={o.id}
                        offer={o}
                        onChanged={replaceOffer}
                        onRemoved={(id) => setOffers((list) => list.filter((x) => x.id !== id))}
                      />
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">No offers yet.</p>
                )}
                <div className="mt-5">
                  <AddOffer
                    endpoints={endpoints}
                    models={models}
                    feeBps={overview?.platformFeeBps}
                    onCreated={(o) => setOffers((list) => [o, ...list])}
                  />
                </div>
              </section>
            </>
          )}
    </div>
  );
}
