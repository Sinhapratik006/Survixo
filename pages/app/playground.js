import React, { useEffect, useMemo, useRef, useState } from 'react';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import Button from '../../components/Button';
import { cn } from '../../components/lib/cn.js';
import { Eye, EyeOff, KeyRound, Send, Trash2, RefreshCw, CheckCircle2, XCircle, Loader2, ExternalLink, Settings2, Unplug, ShoppingBag } from 'lucide-react';

/** Purchased marketplace keys appear as providers with this id prefix. */
const PURCHASED = 'purchased:';
import { api, formatTokens } from '../../lib/api.js';

const label = 'block font-mono text-[11px] uppercase tracking-[0.08em] text-ink-muted';
const field = 'block w-full min-w-0 border px-3 text-sm text-ink placeholder:text-ink-faint bg-[#070707] border-line-2 hover:border-ink-faint focus:outline-none focus:border-ink-2 transition-colors';

function StatusBadge({ status }) {
  if (!status) return null;
  const map = {
    checking: ['text-ink-2 border-line-2', <Loader2 key="i" className="h-3 w-3 animate-spin" />, 'Checking'],
    valid: ['text-emerald-400 border-emerald-500/40', <CheckCircle2 key="i" className="h-3 w-3" />, 'Valid'],
    invalid: ['text-rose-400 border-rose-500/40', <XCircle key="i" className="h-3 w-3" />, 'Invalid'],
  };
  const [cls, icon, text] = map[status];
  return <span className={cn('inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.06em]', cls)}>{icon}{text}</span>;
}

function Meta({ m }) {
  const items = [
    m.model && ['Model', m.model],
    m.latencyMs != null && ['Time', m.latencyMs >= 1000 ? `${(m.latencyMs / 1000).toFixed(2)}s` : `${m.latencyMs}ms`],
    m.usage && ['Tokens', `${formatTokens(m.usage.inputTokens)} in · ${formatTokens(m.usage.outputTokens)} out`],
    m.usage?.reasoningTokens && ['Reasoning', formatTokens(m.usage.reasoningTokens)],
    m.finishReason && ['Stop', m.finishReason],
  ].filter(Boolean);
  return (
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10.5px] text-ink-faint">
      <span className="uppercase">{m.providerLabel}</span>
      {items.map(([k, v]) => (
        <span key={k}>
          {k}: <span className="text-ink-muted">{v}</span>
        </span>
      ))}
    </div>
  );
}

export default function PlaygroundPage() {
  const [providers, setProviders] = useState([]);
  const [purchased, setPurchased] = useState([]); // [{ id, label, hint }]
  const [pasteKey, setPasteKey] = useState('');
  const [pasteError, setPasteError] = useState('');
  const [providerId, setProviderId] = useState('');
  const [mode, setMode] = useState('own'); // 'own' | 'purchased'
  const [keyInput, setKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [keyStatus, setKeyStatus] = useState({}); // providerId -> { status, error }
  const [models, setModels] = useState({}); // providerId -> ByokModel[]
  const [selectedModel, setSelectedModel] = useState({}); // providerId -> model id
  const [modelFilter, setModelFilter] = useState('');
  const [loadingModels, setLoadingModels] = useState(false);
  const [system, setSystem] = useState('');
  const [maxTokens, setMaxTokens] = useState(1024);
  const [temperature, setTemperature] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [pageError, setPageError] = useState('');
  const chatRef = useRef(null);

  const isPurchased = providerId.startsWith(PURCHASED);
  const purchasedEntry = isPurchased ? purchased.find((x) => PURCHASED + x.id === providerId) : null;
  const provider = purchasedEntry
    ? { id: providerId, label: purchasedEntry.label, purchased: true, connected: { hint: purchasedEntry.hint } }
    : providers.find((p) => p.id === providerId);
  const connected = provider?.connected;
  const status = keyStatus[providerId]?.status ?? (connected ? 'valid' : null);
  const providerModels = models[providerId] ?? [];
  const model = selectedModel[providerId] ?? '';
  const filteredModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    return q ? providerModels.filter((m) => `${m.id} ${m.name}`.toLowerCase().includes(q)) : providerModels;
  }, [providerModels, modelFilter]);
  const modelInfo = providerModels.find((m) => m.id === model);

  const loadProviders = async () => {
    try {
      const res = await api.get('/api/playground/byok/providers');
      setProviders(res.data.data);
      return res.data.data;
    } catch (e) {
      setPageError(e.message || 'Could not load providers');
      return [];
    }
  };

  const applyModels = (id, list) => {
    setModels((s) => ({ ...s, [id]: list }));
    setSelectedModel((s) => (s[id] && list.some((m) => m.id === s[id]) ? s : { ...s, [id]: list[0]?.id ?? '' }));
  };

  const refreshModels = async (id) => {
    setLoadingModels(true);
    setKeyStatus((s) => ({ ...s, [id]: { status: 'checking' } }));
    try {
      const res = id.startsWith(PURCHASED)
        ? await api.post('/api/playground/purchased/models', { id: id.slice(PURCHASED.length) }, { timeoutMs: 30000 })
        : await api.get(`/api/playground/byok/${id}/models`, { timeoutMs: 30000 });
      if (res.data.valid) {
        applyModels(id, res.data.models);
        setKeyStatus((s) => ({ ...s, [id]: { status: 'valid' } }));
      } else {
        setKeyStatus((s) => ({ ...s, [id]: { status: 'invalid', error: res.data.error?.message } }));
        if (!id.startsWith(PURCHASED)) await loadProviders();
      }
    } catch (e) {
      setKeyStatus((s) => ({ ...s, [id]: { status: 'valid', error: e.message } }));
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('purchase');
    void Promise.all([
      loadProviders(),
      api.get('/api/playground/purchased/keys').then((r) => r.data.data || []).catch(() => []),
    ]).then(([list, bought]) => {
      setPurchased(bought);
      if (wanted && bought.some((b) => b.id === wanted)) {
        setMode('purchased');
        setProviderId(PURCHASED + wanted);
        return;
      }
      if (!list?.length) return;
      const first = list.find((p) => p.connected) ?? list[0];
      if (first) setProviderId(first.id);
    });
  }, []);

  const switchMode = (next) => {
    if (next === mode) return;
    setMode(next);
    if (next === 'own') {
      const first = providers.find((p) => p.connected) ?? providers[0];
      setProviderId(first ? first.id : '');
    } else {
      setProviderId(purchased[0] ? PURCHASED + purchased[0].id : '');
    }
  };

  /** Paste a playground key (atx_pk_…) bought on the marketplace. */
  const submitPastedKey = async (e) => {
    e.preventDefault();
    const key = pasteKey.trim();
    if (!key) return;
    setPasteError('');
    try {
      const res = await api.post('/api/playground/purchased/models', { key }, { timeoutMs: 30000 });
      const id = res.data.id;
      setPurchased((list) => (list.some((x) => x.id === id) ? list : [{ id, label: res.data.label, hint: `${key.slice(0, 13)}…${key.slice(-4)}` }, ...list]));
      if (res.data.valid) applyModels(PURCHASED + id, res.data.models);
      setKeyStatus((st) => ({ ...st, [PURCHASED + id]: res.data.valid ? { status: 'valid' } : { status: 'invalid', error: res.data.error?.message } }));
      setMode('purchased');
      setProviderId(PURCHASED + id);
      setPasteKey('');
    } catch (err) {
      setPasteError(err.message || 'This key could not be used.');
    }
  };

  // Load the model list the first time a connected provider is opened. Keyed on
  // a boolean, not the `connected` object: a purchased key's object is rebuilt
  // on every render, which re-ran this effect and reloaded models in a loop.
  const isConnected = Boolean(connected);
  useEffect(() => {
    setModelFilter('');
    setKeyInput('');
    setShowKey(false);
    if (isConnected && !models[providerId]) void refreshModels(providerId);
  }, [providerId, isConnected]);

  // Keep the newest message in view by scrolling the chat box only, never the
  // whole page (scrollIntoView also moved the window).
  useEffect(() => {
    const box = chatRef.current;
    if (box) box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
  }, [messages, sending]);

  const connect = async (e) => {
    e.preventDefault();
    const apiKey = keyInput.trim();
    if (!apiKey) return;
    setKeyStatus((s) => ({ ...s, [providerId]: { status: 'checking' } }));
    try {
      const res = await api.post('/api/playground/byok/keys', { provider: providerId, apiKey }, { timeoutMs: 30000 });
      if (res.data.valid) {
        setKeyInput('');
        setShowKey(false);
        applyModels(providerId, res.data.models);
        setKeyStatus((s) => ({ ...s, [providerId]: { status: 'valid' } }));
        await loadProviders();
      } else {
        setKeyStatus((s) => ({ ...s, [providerId]: { status: 'invalid', error: res.data.error?.message } }));
      }
    } catch (err) {
      setKeyStatus((s) => ({ ...s, [providerId]: { status: null, error: err.message } }));
    }
  };

  const disconnect = async () => {
    try {
      await api.delete(`/api/playground/byok/keys/${providerId}`);
    } catch {
      /* already gone */
    }
    setModels((s) => ({ ...s, [providerId]: undefined }));
    setKeyStatus((s) => ({ ...s, [providerId]: undefined }));
    await loadProviders();
  };

  const send = async (e) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || !model || sending) return;
    const history = [...messages.filter((m) => !m.error).map((m) => ({ role: m.role, content: m.content })), { role: 'user', content: text }];
    setMessages((m) => [...m, { role: 'user', content: text }]);
    setDraft('');
    setSending(true);
    const t = Number(temperature);
    try {
      const res = await api.post(
        isPurchased ? '/api/playground/purchased/chat' : '/api/playground/byok/chat',
        {
          ...(isPurchased ? { id: providerId.slice(PURCHASED.length) } : { provider: providerId }),
          model,
          messages: history,
          ...(system.trim() ? { system } : {}),
          maxTokens: Number(maxTokens) || 1024,
          ...(temperature !== '' && Number.isFinite(t) ? { temperature: t } : {}),
        },
        { timeoutMs: 130000 },
      );
      const d = res.data;
      const base = { providerLabel: provider?.label, model: d.model || d.requestedModel, latencyMs: d.latencyMs };
      if (d.ok) setMessages((m) => [...m, { role: 'assistant', content: d.content || '(empty response)', reasoning: d.reasoning, usage: d.usage, finishReason: d.finishReason, ...base }]);
      else {
        setMessages((m) => [...m, { role: 'assistant', error: d.error, content: d.error?.message, ...base }]);
        if (d.error?.code === 'invalid_key') setKeyStatus((s) => ({ ...s, [providerId]: { status: 'invalid', error: d.error.message } }));
      }
    } catch (err) {
      setMessages((m) => [...m, { role: 'assistant', error: { code: err.code, message: err.message }, content: err.message, providerLabel: provider?.label, model }]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="min-h-screen text-ink">
      <Navbar />
      <main className="container-page py-8">
        <div className="mb-6">
          <h1 className="text-[28px] font-bold tracking-[-0.03em]">AI API Playground</h1>
          <p className="mt-1 text-sm text-ink-muted">Chat with a key you bought on the marketplace, or bring your own provider key. Bought keys work only here; the seller&rsquo;s real key never reaches your browser.</p>
          {pageError && <p className="mt-2 font-mono text-xs text-rose-400">{pageError}</p>}
        </div>

        <div className="grid lg:grid-cols-[340px_1fr] gap-5">
          {/* ── Setup panel ── */}
          <aside className="border border-line-2 bg-[#0a0a0a] p-5 space-y-5 self-start">
            <div className="grid grid-cols-2 border border-line-2" role="tablist" aria-label="Key type">
              {[
                ['own', 'Your own key', KeyRound],
                ['purchased', 'Purchased key', ShoppingBag],
              ].map(([id, text, Icon]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={mode === id}
                  onClick={() => switchMode(id)}
                  className={cn(
                    'flex items-center justify-center gap-1.5 px-2 py-2 font-mono text-[11px] uppercase tracking-[0.06em] transition-colors',
                    mode === id ? 'bg-ink text-[#0a0a0a]' : 'text-ink-muted hover:text-ink',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" /> {text}
                </button>
              ))}
            </div>

            {mode === 'purchased' && (
            <div>
              <span className={cn(label, 'flex items-center gap-1.5')}><ShoppingBag className="h-3.5 w-3.5" /> Purchased keys</span>
              {purchased.length === 0 && (
                <p className="mt-2 text-xs text-ink-faint">No purchased keys yet. Buy one on the marketplace, or paste a playground key below.</p>
              )}
              {purchased.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  {purchased.map((x) => (
                    <button
                      key={x.id}
                      type="button"
                      onClick={() => setProviderId(PURCHASED + x.id)}
                      className={cn(
                        'w-full flex items-center gap-2 border px-2.5 py-2 text-left text-[13px] transition-colors',
                        PURCHASED + x.id === providerId ? 'border-ink-2 text-ink bg-[#111]' : 'border-line-2 text-ink-2 hover:border-ink-faint',
                      )}
                    >
                      <span className="h-1.5 w-1.5 shrink-0 bg-emerald-400" />
                      <span className="truncate">{x.label}</span>
                      <span className="ml-auto font-mono text-[10.5px] text-ink-faint">{x.hint.slice(-4)}</span>
                    </button>
                  ))}
                </div>
              )}
              <form onSubmit={submitPastedKey} className="mt-2 flex gap-1.5">
                <input
                  value={pasteKey}
                  onChange={(e) => setPasteKey(e.target.value)}
                  placeholder="Paste a key (atx_pk_…)"
                  autoComplete="off"
                  spellCheck={false}
                  className={cn(field, 'h-[34px] text-xs font-mono')}
                />
                <Button type="submit" size="sm" variant="outline" disabled={!pasteKey.trim()}>Use</Button>
              </form>
              {pasteError && <p className="mt-1.5 font-mono text-[11px] leading-snug text-rose-400">{pasteError}</p>}
            </div>
            )}

            {mode === 'own' && (
            <div>
              <span className={label}>Provider</span>
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                {providers.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setProviderId(p.id)}
                    className={cn(
                      'flex items-center gap-2 border px-2.5 py-2 text-left text-[13px] transition-colors',
                      p.id === providerId ? 'border-ink-2 text-ink bg-[#111]' : 'border-line-2 text-ink-2 hover:border-ink-faint',
                    )}
                  >
                    <span className={cn('h-1.5 w-1.5 shrink-0', p.connected ? 'bg-emerald-400' : 'bg-line-2')} />
                    <span className="truncate">{p.label}</span>
                  </button>
                ))}
              </div>
            </div>
            )}

            {provider && (
            <div>
              <div className="flex items-center justify-between">
                <span className={label}>{provider.purchased ? 'Purchased key' : 'API key'}</span>
                <StatusBadge status={status} />
              </div>
              {connected ? (
                <div className="mt-2 flex items-center justify-between gap-2 border border-line-2 bg-[#070707] px-3 h-[42px]">
                  <span className="flex items-center gap-2 font-mono text-xs text-ink-2">
                    <KeyRound className="h-3.5 w-3.5 text-ink-faint" />
                    {connected.hint}
                  </span>
                  {!provider?.purchased && (
                    <button type="button" onClick={disconnect} className="flex items-center gap-1 font-mono text-[11px] uppercase text-ink-faint hover:text-rose-400" title="Remove this key from the server">
                      <Unplug className="h-3.5 w-3.5" /> Remove
                    </button>
                  )}
                </div>
              ) : (
                <form onSubmit={connect} className="mt-2 space-y-2">
                  <div className="relative">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={keyInput}
                      onChange={(e) => setKeyInput(e.target.value)}
                      placeholder={provider?.keyPlaceholder || 'Paste your API key'}
                      autoComplete="off"
                      spellCheck={false}
                      className={cn(field, 'h-[42px] pr-10 font-mono')}
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink"
                      aria-label={showKey ? 'Hide API key' : 'Show API key'}
                    >
                      {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <Button type="submit" size="sm" className="w-full" disabled={!keyInput.trim() || status === 'checking'}>
                    {status === 'checking' ? 'Validating…' : 'Validate & connect'}
                  </Button>
                </form>
              )}
              {keyStatus[providerId]?.error && <p className="mt-2 font-mono text-[11px] leading-snug text-rose-400">{keyStatus[providerId].error}</p>}
              <p className="mt-2 font-mono text-[10.5px] leading-snug text-ink-faint">
                {provider?.purchased
                  ? 'Bought on the marketplace. It works only here, and the seller’s real key stays on our server.'
                  : 'Encrypted on our server and never sent back to your browser. Removed after 24h of inactivity.'}{' '}
                {provider?.keysUrl && (
                  <a href={provider.keysUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-ink-muted hover:text-ink">
                    Get a key <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                )}
              </p>
            </div>
            )}

            {connected && (
              <div>
                <div className="flex items-center justify-between">
                  <span className={label}>Model {providerModels.length ? `(${providerModels.length})` : ''}</span>
                  <button type="button" onClick={() => refreshModels(providerId)} className="text-ink-faint hover:text-ink" aria-label="Refresh models" disabled={loadingModels}>
                    <RefreshCw className={cn('h-3.5 w-3.5', loadingModels && 'animate-spin')} />
                  </button>
                </div>
                {providerModels.length > 12 && (
                  <input value={modelFilter} onChange={(e) => setModelFilter(e.target.value)} placeholder="Filter models…" className={cn(field, 'mt-2 h-[34px] text-xs')} />
                )}
                <select
                  value={model}
                  onChange={(e) => setSelectedModel((s) => ({ ...s, [providerId]: e.target.value }))}
                  className={cn(field, 'mt-2 h-[42px] font-mono text-xs')}
                  disabled={!providerModels.length}
                >
                  {!providerModels.length && <option>{loadingModels ? 'Loading models…' : 'No chat models found'}</option>}
                  {filteredModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id}
                    </option>
                  ))}
                </select>
                {modelInfo && (
                  <div className="mt-2 font-mono text-[10.5px] text-ink-faint space-y-0.5">
                    {modelInfo.name !== modelInfo.id && <div>Name: <span className="text-ink-muted">{modelInfo.name}</span></div>}
                    {modelInfo.contextWindow && <div>Context: <span className="text-ink-muted">{formatTokens(modelInfo.contextWindow)} tokens</span></div>}
                    {modelInfo.ownedBy && <div>Owner: <span className="text-ink-muted">{modelInfo.ownedBy}</span></div>}
                  </div>
                )}
              </div>
            )}

            <div>
              <button type="button" onClick={() => setShowSettings((v) => !v)} className={cn(label, 'flex items-center gap-1.5 hover:text-ink')}>
                <Settings2 className="h-3.5 w-3.5" /> Settings {showSettings ? '−' : '+'}
              </button>
              {showSettings && (
                <div className="mt-3 space-y-3">
                  <div>
                    <span className={label}>System prompt</span>
                    <textarea value={system} onChange={(e) => setSystem(e.target.value)} rows={3} maxLength={8000} placeholder="Optional" className={cn(field, 'mt-1.5 py-2 text-xs resize-y')} />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label>
                      <span className={label}>Max tokens</span>
                      <input type="number" min={1} max={32000} value={maxTokens} onChange={(e) => setMaxTokens(e.target.value)} className={cn(field, 'mt-1.5 h-[34px] text-xs')} />
                    </label>
                    <label>
                      <span className={label}>Temperature</span>
                      <input type="number" min={0} max={2} step={0.1} value={temperature} onChange={(e) => setTemperature(e.target.value)} placeholder="Default" className={cn(field, 'mt-1.5 h-[34px] text-xs')} />
                    </label>
                  </div>
                </div>
              )}
            </div>
          </aside>

          {/* ── Chat ── */}
          <section className="border border-line-2 bg-[#0a0a0a] flex flex-col h-[calc(100vh-220px)] min-h-[480px]">
            <div className="flex items-center justify-between border-b border-line-2 px-4 py-2.5">
              <span className="font-mono text-xs text-ink-muted truncate">{model ? `${provider?.label} / ${model}` : 'Connect a key and pick a model'}</span>
              <Button variant="ghost" size="sm" onClick={() => setMessages([])} disabled={!messages.length || sending}>
                <Trash2 className="h-3.5 w-3.5" /> Clear
              </Button>
            </div>

            <div ref={chatRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
              {!messages.length && (
                <div className="h-full flex items-center justify-center text-center text-sm text-ink-faint">
                  {model ? 'Ask anything. Responses come live from the selected model.' : 'Add an API key on the left to start chatting.'}
                </div>
              )}
              {messages.map((m, i) =>
                m.role === 'user' ? (
                  <div key={i} className="flex justify-end">
                    <div className="max-w-[85%] border border-line-2 bg-[#141414] px-3.5 py-2.5 text-sm whitespace-pre-wrap break-words">{m.content}</div>
                  </div>
                ) : (
                  <div key={i} className="max-w-[92%]">
                    {m.error ? (
                      <div className="border border-rose-500/40 bg-rose-500/5 px-3.5 py-2.5">
                        <div className="font-mono text-[11px] uppercase tracking-[0.06em] text-rose-400">API error{m.error.code ? ` · ${m.error.code}` : ''}</div>
                        <div className="mt-1 text-sm text-rose-200 break-words">{m.error.message}</div>
                      </div>
                    ) : (
                      <>
                        {m.reasoning && (
                          <details className="mb-2 border border-line px-3 py-1.5 text-xs text-ink-muted">
                            <summary className="cursor-pointer font-mono uppercase text-[10.5px] text-ink-faint">Reasoning</summary>
                            <div className="mt-1.5 whitespace-pre-wrap">{m.reasoning}</div>
                          </details>
                        )}
                        <div className="text-sm leading-relaxed text-ink-2 whitespace-pre-wrap break-words">{m.content}</div>
                      </>
                    )}
                    <Meta m={m} />
                  </div>
                ),
              )}
              {sending && (
                <div className="flex items-center gap-2 font-mono text-xs text-ink-faint">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Waiting for {model}…
                </div>
              )}
            </div>

            <form onSubmit={send} className="border-t border-line-2 p-3 flex gap-2 items-end">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
                rows={2}
                placeholder={model ? 'Message… (Enter to send, Shift+Enter for a new line)' : 'Select a model first'}
                disabled={!model}
                className={cn(field, 'py-2 resize-none flex-1')}
              />
              <Button type="submit" disabled={!model || !draft.trim() || sending} className="h-[58px]">
                <Send className="h-4 w-4" />
              </Button>
            </form>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
