import React, { useEffect, useMemo, useRef, useState } from 'react';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import Button from '../../components/Button';
import { cn } from '../../components/lib/cn.js';
import { Eye, EyeOff, KeyRound, Send, Boxes, Trash2, RefreshCw, CheckCircle2, XCircle, Loader2, ExternalLink, Unplug, ShoppingBag, MessageSquare, Image as ImageIcon, Clapperboard, History, Plus, X } from 'lucide-react';
import { chatTitle, deleteAllChats, deleteChat, fromStorage, getChat, getLastChatId, listChats, newId, saveChat, setLastChatId } from '../../lib/chatHistory.js';
import { CopyButton, ImageResult, MessageContent, PreviewModal, VideoResult } from '../../components/PlaygroundContent.js';

import { api, formatTokens } from '../../lib/api.js';
import { readChatStream } from '../../lib/chatStream.js';
import { numberOrDefault } from '../../lib/chatStats.js';
import { ParametersPanel, PerformancePanel } from '../../components/PlaygroundPanels.js';

/** Purchased marketplace keys appear as providers with this id prefix. */
const PURCHASED = 'purchased:';

/** The user's own ApiTradeX keys (nxv_…), used in the Purchased tab, have this id prefix. */
const API_KEY = 'nxv:';
const API_KEY_CODES = ['invalid_api_key', 'api_key_revoked', 'api_key_expired'];

/** Keys pasted before, per user. Only the id, name and masked hint are kept, never the key. */
const apiKeyStore = (uid) => `atx-playground-api-keys:${uid}`;
const readApiKeys = (uid) => {
  try {
    const list = JSON.parse(localStorage.getItem(apiKeyStore(uid)));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

/** ApiTradeX's own models, served by sellers and paid from the workspace balance. */
const CATALOG = 'catalog';

/** A catalog model in the shape the model picker uses. */
const fromCatalog = (m) => ({
  id: m.id,
  name: m.name,
  contextWindow: m.contextWindow,
  ownedBy: m.provider?.name,
  live: m.healthyOfferCount > 0,
  price: m.bestOffer ? { input: m.bestOffer.inputPerM, output: m.bestOffer.outputPerM } : null,
});

/** What the prompt box makes: a chat reply, an image or a video. */
const KINDS = [
  ['chat', 'Chat', MessageSquare],
  ['image', 'Image', ImageIcon],
  ['video', 'Video', Clapperboard],
];

/** Empty means the model's own default. */
const DEFAULT_PARAMS = { system: '', temperature: '', topP: '', maxTokens: '1024' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Dollars, with enough decimals that a fraction of a cent still shows. */
function formatUsd(usd) {
  const n = Number(usd) || 0;
  if (n === 0) return '$0.00';
  if (n < 0.0001) return '<$0.0001';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatPct(pct) {
  const n = Number(pct) || 0;
  if (n > 0 && n < 0.01) return '<0.01%';
  return `${n < 10 ? n.toFixed(2) : n.toFixed(1)}%`;
}

/** Tokens and estimated dollars for the chat replies in this conversation. */
function chatTotals(messages) {
  let input = 0;
  let output = 0;
  let usd = 0;
  let unpriced = 0;
  for (const m of messages) {
    if (m.role !== 'assistant' || !m.usage) continue;
    input += m.usage.inputTokens || 0;
    output += m.usage.outputTokens || 0;
    // Replies saved before costs were shown have no `cost` at all: count their tokens only.
    if (!m.cost) continue;
    if (m.cost.usd == null) unpriced++;
    else usd += m.cost.usd;
  }
  return { input, output, usd, unpriced, any: input + output > 0 };
}

/** What a purchased key has used so far: dollars, percentage of its credit and tokens. */
function KeyUsagePanel({ usage, loading, onRefresh }) {
  if (!usage) return null;
  const pct = Math.min(100, Math.max(0, usage.percentUsed));
  const bar = usage.percentUsed >= 90 ? 'bg-rose-400' : usage.percentUsed >= 70 ? 'bg-amber-400' : 'bg-emerald-400';
  return (
    <div>
      <div className="flex items-center justify-between">
        <span className={label}>Credit used</span>
        <button type="button" onClick={onRefresh} className="text-ink-faint hover:text-ink" aria-label="Refresh usage" disabled={loading}>
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
        </button>
      </div>
      <div className="mt-2 border border-line-2 bg-[#070707] p-3">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-mono text-lg font-semibold text-ink">{formatUsd(usage.spentUsd)}</span>
          <span className="font-mono text-xs text-ink-muted">of {formatUsd(usage.creditUsd)}</span>
        </div>
        <div className="mt-2 h-1.5 w-full bg-line-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label="Credit used">
          <div className={cn('h-full transition-all', bar)} style={{ width: `${usage.percentUsed > 0 ? Math.max(pct, 1) : 0}%` }} />
        </div>
        <div className="mt-2 flex justify-between font-mono text-[11px] text-ink-muted">
          <span>{formatPct(usage.percentUsed)} used</span>
          <span>{formatUsd(usage.remainingUsd)} left</span>
        </div>
        <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-2.5 font-mono text-[10.5px]">
          <div>
            <dt className="uppercase text-ink-faint">Input</dt>
            <dd className="mt-0.5 text-ink-2">{formatTokens(usage.inputTokens)}</dd>
          </div>
          <div>
            <dt className="uppercase text-ink-faint">Output</dt>
            <dd className="mt-0.5 text-ink-2">{formatTokens(usage.outputTokens)}</dd>
          </div>
          <div>
            <dt className="uppercase text-ink-faint">Requests</dt>
            <dd className="mt-0.5 text-ink-2">{usage.requests.toLocaleString()}</dd>
          </div>
        </dl>
      </div>
      <p className="mt-1.5 font-mono text-[10.5px] leading-snug text-ink-faint">
        Estimated from the provider&rsquo;s list prices for chat in this Playground. Images and videos are not counted.
        {usage.unpricedRequests > 0 && ` ${usage.unpricedRequests} request${usage.unpricedRequests === 1 ? '' : 's'} used a model with no known price and count tokens only.`}
      </p>
    </div>
  );
}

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
    m.usage && m.cost && ['Cost', m.cost.usd == null ? 'price unknown' : `~${formatUsd(m.cost.usd)}`],
    m.usage?.reasoningTokens && ['Reasoning', formatTokens(m.usage.reasoningTokens)],
    m.finishReason && ['Stop', m.finishReason],
    m.params?.temperature != null && ['Temp', m.params.temperature],
    m.params?.topP != null && ['Top P', m.params.topP],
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
  const [apiKeys, setApiKeys] = useState([]); // own nxv_ keys: [{ id, label, hint, spentUsd, spendLimitUsd }]
  const [pasteKey, setPasteKey] = useState('');
  const [pasteError, setPasteError] = useState('');
  const [providerId, setProviderId] = useState('');
  const [mode, setMode] = useState('own'); // 'catalog' | 'own' | 'purchased'
  const [keyInput, setKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [keyStatus, setKeyStatus] = useState({}); // providerId -> { status, error }
  const [models, setModels] = useState({}); // providerId -> ByokModel[]
  const [selectedModel, setSelectedModel] = useState({}); // providerId -> model id
  const [modelFilter, setModelFilter] = useState('');
  const [loadingModels, setLoadingModels] = useState(false);
  const [params, setParams] = useState(DEFAULT_PARAMS);
  const [showParams, setShowParams] = useState(true);
  // On a phone the setup panel sits above the chat, so start with it short.
  useEffect(() => {
    if (window.innerWidth < 1024) setShowParams(false);
  }, []);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [pageError, setPageError] = useState('');
  const [kind, setKind] = useState('chat'); // 'chat' | 'image' | 'video'
  const [mediaModels, setMediaModels] = useState({}); // providerId -> { image, video }
  const [mediaError, setMediaError] = useState({}); // providerId -> message
  const [mediaPick, setMediaPick] = useState({}); // `${providerId}:${kind}` -> model id
  const [loadingMedia, setLoadingMedia] = useState(false);
  const [aspect, setAspect] = useState('square');
  const [seconds, setSeconds] = useState(4);
  const [preview, setPreview] = useState(null); // HTML document shown in the preview frame
  const [keyUsage, setKeyUsage] = useState({}); // purchased providerId -> usage totals
  const [loadingUsage, setLoadingUsage] = useState(false);
  const chatRef = useRef(null);
  const alive = useRef(true);
  useEffect(() => () => {
    alive.current = false;
  }, []);

  // ── Saved chats (kept in this browser, per signed-in user) ──
  const [userId, setUserId] = useState(null);
  const [chatId, setChatId] = useState(() => newId());
  const [chats, setChats] = useState([]);
  const [showHistory, setShowHistory] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;
  const createdAt = useRef(Date.now());
  const loadedMessages = useRef(messages); // what was last loaded, so opening a chat doesn't re-save it
  const following = useRef(new Set()); // video messages already being polled

  const isPurchased = providerId.startsWith(PURCHASED);
  const purchasedEntry = isPurchased ? purchased.find((x) => PURCHASED + x.id === providerId) : null;
  const apiKeyEntry = providerId.startsWith(API_KEY) ? apiKeys.find((x) => API_KEY + x.id === providerId) : null;
  // ApiTradeX models, paid from the balance directly or through one of the user's nxv_ keys.
  const isCatalog = providerId === CATALOG || Boolean(apiKeyEntry);
  const provider = apiKeyEntry
    ? { id: providerId, label: apiKeyEntry.label, apiKey: true, connected: { hint: apiKeyEntry.hint } }
    : isCatalog
    ? { id: CATALOG, label: 'ApiTradeX', catalog: true, connected: {} }
    : purchasedEntry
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
  const kindModels = kind === 'chat' ? providerModels : (mediaModels[providerId]?.[kind] ?? []);
  const mediaModel = kind === 'chat' ? '' : (mediaPick[`${providerId}:${kind}`] ?? kindModels[0]?.id ?? '');
  const activeModel = kind === 'chat' ? model : mediaModel;
  const apiBase = isPurchased ? '/api/playground/purchased' : '/api/playground/byok';
  const totals = useMemo(() => chatTotals(messages), [messages]);
  const keyRef = () => (isPurchased ? { id: providerId.slice(PURCHASED.length) } : { provider: providerId });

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

  /** Check one of the user's nxv_ keys, by its plaintext or id, and remember it. */
  const checkApiKey = async (ref) => {
    const { data } = await api.post('/api/playground/purchased/api-key', ref);
    setApiKeys((list) => (list.some((x) => x.id === data.id) ? list.map((x) => (x.id === data.id ? data : x)) : [data, ...list]));
    return data;
  };

  const forgetApiKey = (id) => {
    setApiKeys((list) => list.filter((x) => x.id !== id));
    if (providerId === API_KEY + id) setProviderId(purchased[0] ? PURCHASED + purchased[0].id : '');
  };

  const refreshModels = async (id) => {
    setLoadingModels(true);
    setKeyStatus((s) => ({ ...s, [id]: { status: 'checking' } }));
    try {
      if (id === CATALOG || id.startsWith(API_KEY)) {
        if (id !== CATALOG) await checkApiKey({ id: id.slice(API_KEY.length) });
        const list = (await api.get('/api/models')).data.data.filter((m) => m.apiSupported).map(fromCatalog);
        // Models someone is serving right now come first.
        applyModels(id, list.sort((a, b) => Number(b.live) - Number(a.live)));
        setKeyStatus((s) => ({ ...s, [id]: { status: 'valid' } }));
        return;
      }
      const res = id.startsWith(PURCHASED)
        ? await api.post('/api/playground/purchased/models', { id: id.slice(PURCHASED.length) }, { timeoutMs: 30000 })
        : await api.get(`/api/playground/byok/${id}/models`, { timeoutMs: 30000 });
      if (res.data.valid) {
        applyModels(id, res.data.models);
        if (res.data.keyUsage) setKeyUsage((s) => ({ ...s, [id]: res.data.keyUsage }));
        setKeyStatus((s) => ({ ...s, [id]: { status: 'valid' } }));
      } else {
        setKeyStatus((s) => ({ ...s, [id]: { status: 'invalid', error: res.data.error?.message } }));
        if (!id.startsWith(PURCHASED)) await loadProviders();
      }
    } catch (e) {
      setKeyStatus((s) => ({ ...s, [id]: { status: API_KEY_CODES.includes(e.code) ? 'invalid' : 'valid', error: e.message } }));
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
      // A reopened chat may already have chosen its provider.
      if (first) setProviderId((cur) => cur || first.id);
    });
  }, []);

  const switchMode = (next) => {
    if (next === mode) return;
    setMode(next);
    if (next === 'catalog') {
      setKind('chat'); // catalog models only chat
      setProviderId(CATALOG);
    } else if (next === 'own') {
      const first = providers.find((p) => p.connected) ?? providers[0];
      setProviderId(first ? first.id : '');
    } else {
      setProviderId(purchased[0] ? PURCHASED + purchased[0].id : apiKeys[0] ? API_KEY + apiKeys[0].id : '');
    }
  };

  /** Paste a playground key (atx_pk_…) bought on the marketplace, or the user's own nxv_ key. */
  const submitPastedKey = async (e) => {
    e.preventDefault();
    const key = pasteKey.trim();
    if (!key) return;
    setPasteError('');
    try {
      if (key.startsWith('nxv_')) {
        const { id } = await checkApiKey({ key });
        setProviderId(API_KEY + id);
        setPasteKey('');
        return;
      }
      const res = await api.post('/api/playground/purchased/models', { key }, { timeoutMs: 30000 });
      const id = res.data.id;
      setPurchased((list) => (list.some((x) => x.id === id) ? list : [{ id, label: res.data.label, hint: `${key.slice(0, 13)}…${key.slice(-4)}` }, ...list]));
      if (res.data.valid) applyModels(PURCHASED + id, res.data.models);
      if (res.data.keyUsage) setKeyUsage((s) => ({ ...s, [PURCHASED + id]: res.data.keyUsage }));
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

  // While nobody seems to serve the chosen catalog model, keep checking: a seller
  // may come online, and the server's model list can be up to 20 seconds old.
  const waitingForSeller = isCatalog && Boolean(modelInfo) && !(modelInfo.live && modelInfo.price);
  useEffect(() => {
    if (!waitingForSeller) return undefined;
    const t = setInterval(() => {
      if (!document.hidden) void refreshModels(providerId);
    }, 20000);
    return () => clearInterval(t);
  }, [waitingForSeller, providerId]);

  // ApiTradeX models only chat.
  useEffect(() => {
    if (isCatalog) setKind('chat');
  }, [isCatalog]);

  useEffect(() => {
    if (!userId) return;
    try {
      localStorage.setItem(apiKeyStore(userId), JSON.stringify(apiKeys.map(({ id, label, hint }) => ({ id, label, hint }))));
    } catch {
      /* storage unavailable: the keys last until the page is closed */
    }
  }, [apiKeys, userId]);

  // Image and video models are listed the first time Image or Video is chosen for a key.
  const loadMedia = async (id, force = false) => {
    if (!force && mediaModels[id]) return;
    setLoadingMedia(true);
    setMediaError((s) => ({ ...s, [id]: '' }));
    try {
      const ref = id.startsWith(PURCHASED) ? { id: id.slice(PURCHASED.length) } : { provider: id };
      const res = await api.post(`${id.startsWith(PURCHASED) ? '/api/playground/purchased' : '/api/playground/byok'}/media/models`, ref, { timeoutMs: 30000 });
      if (res.data.valid) setMediaModels((s) => ({ ...s, [id]: res.data.models }));
      else setMediaError((s) => ({ ...s, [id]: res.data.error?.message || 'Could not list image and video models.' }));
    } catch (e) {
      setMediaError((s) => ({ ...s, [id]: e.message || 'Could not list image and video models.' }));
    } finally {
      setLoadingMedia(false);
    }
  };

  useEffect(() => {
    if (kind !== 'chat' && isConnected && providerId && !isCatalog) void loadMedia(providerId);
  }, [kind, providerId, isConnected]);

  // Keep the newest message in view by scrolling the chat box only, never the
  // whole page (scrollIntoView also moved the window).
  useEffect(() => {
    const box = chatRef.current;
    if (box) box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
  }, [messages, sending]);

  /** Refresh a purchased key's usage totals. */
  const loadUsage = async (id) => {
    if (!id.startsWith(PURCHASED)) return;
    setLoadingUsage(true);
    try {
      const res = await api.post('/api/playground/purchased/usage', { id: id.slice(PURCHASED.length) });
      setKeyUsage((s) => ({ ...s, [id]: res.data.keyUsage }));
    } catch {
      /* keep the last known totals */
    } finally {
      setLoadingUsage(false);
    }
  };

  // Show the latest totals whenever a purchased key whose models are already loaded is opened again.
  useEffect(() => {
    if (isPurchased && models[providerId]) void loadUsage(providerId);
  }, [providerId]);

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
    if (!text || !activeModel || sending) return;
    if (kind !== 'chat') return generateMedia(text);
    // Only chat turns go back to the model; images and videos are not part of the conversation.
    const history = [...messages.filter((m) => !m.error && !m.kind).map((m) => ({ role: m.role, content: m.content })), { role: 'user', content: text }];
    setMessages((m) => [...m, { id: newId(), role: 'user', content: text }]);
    setDraft('');
    setSending(true);
    const sent = {
      temperature: numberOrDefault(params.temperature, 0, 2),
      topP: numberOrDefault(params.topP, 0.05, 1),
      maxTokens: Math.round(numberOrDefault(params.maxTokens, 1, 32000) ?? 1024),
    };
    const system = params.system.trim();
    if (isCatalog) {
      await sendToCatalog(history, system, sent);
      setSending(false);
      return;
    }
    try {
      const res = await api.post(
        isPurchased ? '/api/playground/purchased/chat' : '/api/playground/byok/chat',
        {
          ...(isPurchased ? { id: providerId.slice(PURCHASED.length) } : { provider: providerId }),
          model,
          messages: history,
          ...(system ? { system } : {}),
          ...sent,
        },
        { timeoutMs: 130000 },
      );
      const d = res.data;
      const base = { providerLabel: provider?.label, model: d.model || d.requestedModel, latencyMs: d.latencyMs, params: sent };
      if (d.keyUsage) setKeyUsage((s) => ({ ...s, [providerId]: d.keyUsage }));
      if (d.ok) setMessages((m) => [...m, { id: newId(), role: 'assistant', content: d.content || '(empty response)', reasoning: d.reasoning, usage: d.usage, cost: d.cost, finishReason: d.finishReason, ...base }]);
      else {
        setMessages((m) => [...m, { id: newId(), role: 'assistant', error: d.error, content: d.error?.message, ...base }]);
        if (d.error?.code === 'invalid_key') setKeyStatus((s) => ({ ...s, [providerId]: { status: 'invalid', error: d.error.message } }));
      }
    } catch (err) {
      setMessages((m) => [...m, { id: newId(), role: 'assistant', error: { code: err.code, message: err.message }, content: err.message, providerLabel: provider?.label, model }]);
    } finally {
      setSending(false);
    }
  };

  /** Chat with a catalog model. The reply is shown as it arrives. */
  const sendToCatalog = async (history, system, sent) => {
    const id = newId();
    const started = Date.now();
    const base = { providerLabel: provider?.label, model, params: sent };
    let ttftMs = null;
    const show = (patch) =>
      setMessages((list) =>
        list.some((m) => m.id === id) ? list.map((m) => (m.id === id ? { ...m, ...patch } : m)) : [...list, { id, role: 'assistant', ...base, ...patch }],
      );
    try {
      const url = apiKeyEntry ? `/api/playground/purchased/api-key/${apiKeyEntry.id}/chat` : '/api/playground/chat';
      const body = {
        model,
        messages: [...(system ? [{ role: 'system', content: system }] : []), ...history],
        max_tokens: sent.maxTokens,
        temperature: sent.temperature,
        top_p: sent.topP,
      };
      // Longer than the server's own limit, so the server's explanation is what the user sees.
      const timeoutMs = 310000;
      let r;
      try {
        const res = await api.post(url, { ...body, stream: true }, { responseType: 'stream', timeoutMs });
        r = await readChatStream(res.data, (content) => {
          ttftMs ??= Date.now() - started;
          show({ content });
        });
      } catch (err) {
        // The only sellers of this model can't stream. Nothing ran or was charged: ask for the whole reply at once.
        if (err.code !== 'no_eligible_offer' || !/streaming/i.test(err.message)) throw err;
        const { data } = await api.post(url, body, { timeoutMs });
        const choice = data.choices?.[0];
        r = { content: choice?.message?.content ?? '', finishReason: choice?.finish_reason, usage: data.usage, meta: data.apitradex, error: null };
      }
      if (r.error && !r.content) {
        show({ error: r.error, content: r.error.message });
        return;
      }
      // A reply proves someone is serving the model, whatever the list said.
      setModels((s) => ({ ...s, [providerId]: s[providerId]?.map((m) => (m.id === model ? { ...m, live: true } : m)) }));
      show({
        content: r.content || '(empty response)',
        finishReason: r.error ? 'interrupted, the reply is incomplete' : r.finishReason,
        // Timed here, like the first word, so it is what the user actually waited.
        latencyMs: Date.now() - started,
        ttftMs,
        ...(r.usage ? { usage: { inputTokens: r.usage.prompt_tokens, outputTokens: r.usage.completion_tokens } } : {}),
        ...(r.meta ? { cost: { usd: r.meta.cost_usd } } : {}),
      });
      // Show what the key has spent now; the reply is already on screen if this fails.
      if (apiKeyEntry) void checkApiKey({ id: apiKeyEntry.id }).catch(() => undefined);
    } catch (err) {
      if (apiKeyEntry && API_KEY_CODES.includes(err.code)) setKeyStatus((s) => ({ ...s, [providerId]: { status: 'invalid', error: err.message } }));
      show({ error: { code: err.code, message: err.message }, content: err.message });
    }
  };

  /** Change one message, in the open chat or (if the user has moved on) in its saved copy. */
  const updateMessage = async (chatOf, id, patch) => {
    if (chatIdRef.current === chatOf) {
      setMessages((list) => list.map((m) => (m.id === id ? { ...m, ...patch } : m)));
      return;
    }
    if (!userId) return;
    try {
      const saved = await getChat(userId, chatOf);
      if (saved) await saveChat({ ...saved, messages: saved.messages.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
      setChats(await listChats(userId));
    } catch {
      /* history unavailable */
    }
  };

  const refreshChats = async (uid = userId) => {
    if (!uid) return;
    try {
      setChats(await listChats(uid));
    } catch (e) {
      setHistoryError(e.message || 'Chat history is not available in this browser.');
    }
  };

  /** Pick up polling for videos that were still being made when the chat was saved. */
  const resumeVideos = (chatOf, list) => {
    for (const m of list) {
      if (m.kind === 'video' && m.video?.id && !m.video.blob && !m.error && m.follow) {
        void followVideo(chatOf, m.id, m.follow.base, m.follow.ref, m.video, m.providerLabel, m.model, Date.now());
      }
    }
  };

  const showChat = (id, list, created = Date.now()) => {
    for (const m of messages) if (m.video?.url) URL.revokeObjectURL(m.video.url);
    loadedMessages.current = list;
    createdAt.current = created;
    chatIdRef.current = id;
    setChatId(id);
    setMessages(list);
  };

  const openChat = async (id, uid = userId) => {
    if (sending || !uid) return;
    try {
      const saved = await getChat(uid, id);
      if (!saved) return;
      const list = fromStorage(saved.messages);
      showChat(saved.id, list, saved.createdAt);
      setLastChatId(uid, saved.id);
      if (saved.mode) setMode(saved.mode);
      if (saved.providerId) setProviderId(saved.providerId);
      if (saved.kind) setKind(saved.kind);
      setShowHistory(false);
      resumeVideos(saved.id, list);
    } catch (e) {
      setHistoryError(e.message || 'Could not open this chat.');
    }
  };

  const newChat = () => {
    if (sending) return;
    showChat(newId(), []);
    if (userId) setLastChatId(userId, null);
    setShowHistory(false);
  };

  const removeChat = async (id) => {
    if (!userId) return;
    await deleteChat(userId, id).catch(() => undefined);
    if (id === chatId) newChat();
    await refreshChats();
  };

  const removeAllChats = async () => {
    if (!userId || !window.confirm('Delete all saved chats in this browser?')) return;
    await deleteAllChats(userId).catch(() => undefined);
    newChat();
    await refreshChats();
  };

  // Find out who is signed in, then reopen their last chat.
  useEffect(() => {
    const fromMarketplace = new URLSearchParams(window.location.search).get('purchase');
    api
      .get('/api/auth/me')
      .then(async (r) => {
        const uid = r.data?.user?.id;
        if (!uid) return;
        setApiKeys((list) => [...list, ...readApiKeys(uid).filter((k) => !list.some((x) => x.id === k.id))]);
        setUserId(uid);
        await refreshChats(uid);
        const last = getLastChatId(uid);
        if (last && !fromMarketplace) await openChat(last, uid);
      })
      .catch(() => undefined);
  }, []);

  // Save the open chat whenever it changes.
  useEffect(() => {
    if (!userId || !messages.length || messages === loadedMessages.current) return undefined;
    const t = setTimeout(async () => {
      try {
        await saveChat({
          id: chatId,
          userId,
          title: chatTitle(messages),
          providerId,
          mode,
          kind,
          createdAt: createdAt.current,
          updatedAt: Date.now(),
          messages,
        });
        setLastChatId(userId, chatId);
        setChats(await listChats(userId));
        setHistoryError('');
      } catch (e) {
        setHistoryError(e?.name === 'QuotaExceededError' ? 'Browser storage is full. Delete some old chats.' : 'This chat could not be saved.');
      }
    }, 400);
    return () => clearTimeout(t);
  }, [messages, userId, chatId]);

  /** Make an image, or start a video and follow it until it is ready. */
  const generateMedia = async (text) => {
    const base = apiBase;
    const ref = keyRef();
    const what = kind;
    const used = mediaModel;
    const label = provider?.label;
    const chatOf = chatIdRef.current;
    setMessages((m) => [...m, { id: newId(), role: 'user', content: text, kind: what }]);
    setDraft('');
    setSending(true);
    const started = Date.now();
    try {
      if (what === 'image') {
        const res = await api.post(`${base}/image`, { ...ref, model: used, prompt: text, aspect }, { timeoutMs: 190000 });
        const d = res.data;
        const meta = { providerLabel: label, model: used, latencyMs: d.latencyMs };
        setMessages((m) => [
          ...m,
          d.ok
            ? { id: newId(), role: 'assistant', kind: 'image', images: d.images, ...meta }
            : { id: newId(), role: 'assistant', kind: 'image', error: d.error, content: d.error?.message, ...meta },
        ]);
        return;
      }
      const res = await api.post(`${base}/video`, { ...ref, model: used, prompt: text, aspect, seconds: Number(seconds) || undefined }, { timeoutMs: 70000 });
      const d = res.data;
      const id = newId();
      if (!d.ok) {
        setMessages((m) => [...m, { id, role: 'assistant', kind: 'video', error: d.error, content: d.error?.message, providerLabel: label, model: used }]);
        return;
      }
      // `follow` lets a reopened chat resume checking on the video.
      setMessages((m) => [...m, { id, role: 'assistant', kind: 'video', video: d.job, follow: { base, ref }, providerLabel: label, model: used }]);
      setSending(false);
      void followVideo(chatOf, id, base, ref, d.job, label, used, started);
    } catch (err) {
      setMessages((m) => [...m, { id: newId(), role: 'assistant', kind: what, error: { code: err.code, message: err.message }, content: err.message, providerLabel: label, model: used }]);
    } finally {
      setSending(false);
    }
  };

  const followVideo = async (chatOf, id, base, ref, job, label, used, started) => {
    if (following.current.has(id)) return;
    following.current.add(id);
    try {
      await pollVideo(chatOf, id, base, ref, job, label, used, started);
    } finally {
      following.current.delete(id);
    }
  };

  const pollVideo = async (chatOf, id, base, ref, job, label, used, started) => {
    let current = job;
    // Poll for up to 15 minutes.
    for (let i = 0; i < 180 && alive.current && current.status !== 'done' && current.status !== 'failed'; i++) {
      await sleep(5000);
      try {
        const res = await api.post(`${base}/video/status`, { ...ref, job: job.id });
        if (res.data.ok) {
          current = res.data.job;
          await updateMessage(chatOf, id, { video: current });
        }
      } catch {
        /* transient: try again */
      }
    }
    if (!alive.current) return;
    const fail = (message) => updateMessage(chatOf, id, { error: { code: 'video_failed', message }, content: message, follow: undefined });
    if (current.status === 'failed') return fail(current.error || 'Video generation failed.');
    if (current.status !== 'done') return fail('The video is taking too long. Try again later.');
    try {
      const res = await api.post(`${base}/video/content`, { ...ref, job: job.id }, { responseType: 'blob', timeoutMs: 130000 });
      const blob = res.data;
      const open = chatIdRef.current === chatOf;
      await updateMessage(chatOf, id, { video: { ...current, blob, url: open ? URL.createObjectURL(blob) : undefined }, follow: undefined, latencyMs: Date.now() - started, providerLabel: label, model: used });
    } catch (err) {
      fail(err.message || 'The video could not be downloaded.');
    }
  };


  return (
    <div className="min-h-screen text-ink">
      <Navbar />
      <main className="playground container-page py-5 sm:py-8">
        <div className="mb-6">
          <h1 className="text-[22px] sm:text-[28px] font-bold tracking-[-0.03em]">AI API Playground</h1>
          <p className="mt-1 text-sm text-ink-muted">Chat, make images and videos, and preview websites with ApiTradeX models, a key you bought on the marketplace or your own provider key. Keys from regular sellers work only here, and their real key never reaches your browser; verified providers give you the real key.</p>
          {pageError && <p className="mt-2 font-mono text-xs text-rose-400">{pageError}</p>}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-5">
          {/* ── Setup panel ── */}
          {/* On desktop the setup panel is as tall as the chat and scrolls on its own, so the chat never moves. */}
          <aside className="min-w-0 border border-line-2 bg-[#0a0a0a] p-4 sm:p-5 space-y-5 self-start lg:self-stretch lg:h-[calc(100vh-220px)] lg:min-h-[480px] lg:overflow-y-auto lg:overscroll-contain">
            <div className="grid grid-cols-3 border border-line-2" role="tablist" aria-label="Key type">
              {[
                ['catalog', 'ApiTradeX', Boxes],
                ['own', 'Own key', KeyRound],
                ['purchased', 'Purchased', ShoppingBag],
              ].map(([id, text, Icon]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={mode === id}
                  onClick={() => switchMode(id)}
                  className={cn(
                    'flex items-center justify-center gap-1.5 px-1 py-2 font-mono text-[11px] uppercase tracking-[0.06em] transition-colors',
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
              {purchased.length + apiKeys.length === 0 && (
                <p className="mt-2 text-xs text-ink-faint">No keys yet. Buy one on the marketplace, or paste a playground key or your own ApiTradeX key below.</p>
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
              {apiKeys.length > 0 && (
                <div className="mt-3">
                  <span className={label}>Your ApiTradeX keys</span>
                  <div className="mt-2 space-y-1.5">
                    {apiKeys.map((x) => (
                      <div
                        key={x.id}
                        className={cn(
                          'flex items-center border text-[13px] transition-colors',
                          API_KEY + x.id === providerId ? 'border-ink-2 text-ink bg-[#111]' : 'border-line-2 text-ink-2 hover:border-ink-faint',
                        )}
                      >
                        <button type="button" onClick={() => setProviderId(API_KEY + x.id)} className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left">
                          <span className={cn('h-1.5 w-1.5 shrink-0', keyStatus[API_KEY + x.id]?.status === 'invalid' ? 'bg-rose-400' : 'bg-emerald-400')} />
                          <span className="truncate">{x.label}</span>
                          <span className="ml-auto font-mono text-[10.5px] text-ink-faint">{x.hint.slice(-4)}</span>
                        </button>
                        <button type="button" onClick={() => forgetApiKey(x.id)} className="px-2 py-2 text-ink-faint hover:text-rose-400" aria-label={`Remove ${x.label} from this list`} title="Remove from this list. The key itself is not revoked.">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <form onSubmit={submitPastedKey} className="mt-2 flex gap-1.5">
                <input
                  value={pasteKey}
                  onChange={(e) => setPasteKey(e.target.value)}
                  placeholder="Paste a key (atx_pk_… or nxv_…)"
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

            {providerId === CATALOG && (
              <div>
                <p className="text-xs leading-relaxed text-ink-muted">
                  Models served by ApiTradeX sellers. No key needed: each reply is paid from your{' '}
                  balance.{' '}
                  <a href="/app/billing" className="underline hover:text-ink">Add funds</a>
                </p>
                {keyStatus[CATALOG]?.error && <p className="mt-2 font-mono text-[11px] leading-snug text-rose-400">{keyStatus[CATALOG].error}</p>}
              </div>
            )}

            {provider && !provider.catalog && (
            <div>
              <div className="flex items-center justify-between">
                <span className={label}>{provider.purchased ? 'Purchased key' : provider.apiKey ? 'ApiTradeX key' : 'API key'}</span>
                <StatusBadge status={status} />
              </div>
              {connected ? (
                <div className="mt-2 flex items-center justify-between gap-2 border border-line-2 bg-[#070707] px-3 h-[42px]">
                  <span className="flex items-center gap-2 font-mono text-xs text-ink-2">
                    <KeyRound className="h-3.5 w-3.5 text-ink-faint" />
                    {connected.hint}
                  </span>
                  {!provider?.purchased && !provider?.apiKey && (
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
                  ? 'Bought on the marketplace. Used here, the seller’s key stays on our server.'
                  : provider?.apiKey
                    ? `Calls ApiTradeX models and is paid from your balance.${apiKeyEntry.spentUsd != null ? ` Spent ${formatUsd(apiKeyEntry.spentUsd)}${apiKeyEntry.spendLimitUsd != null ? ` of its ${formatUsd(apiKeyEntry.spendLimitUsd)} cap` : ''}.` : ''}`
                    : 'Removed after 24h of inactivity.'}{' '}
                {provider?.keysUrl && (
                  <a href={provider.keysUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-ink-muted hover:text-ink">
                    Get a key <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                )}
              </p>
            </div>
            )}

            {provider?.purchased && connected && (
              <KeyUsagePanel usage={keyUsage[providerId]} loading={loadingUsage} onRefresh={() => loadUsage(providerId)} />
            )}

            {connected && kind !== 'chat' && (
              <div>
                <div className="flex items-center justify-between">
                  <span className={label}>{kind === 'image' ? 'Image model' : 'Video model'} {kindModels.length ? `(${kindModels.length})` : ''}</span>
                  <button type="button" onClick={() => loadMedia(providerId, true)} className="text-ink-faint hover:text-ink" aria-label="Refresh models" disabled={loadingMedia}>
                    <RefreshCw className={cn('h-3.5 w-3.5', loadingMedia && 'animate-spin')} />
                  </button>
                </div>
                <select
                  value={mediaModel}
                  onChange={(e) => setMediaPick((s) => ({ ...s, [`${providerId}:${kind}`]: e.target.value }))}
                  className={cn(field, 'mt-2 h-[42px] font-mono text-xs')}
                  disabled={!kindModels.length}
                >
                  {!kindModels.length && <option>{loadingMedia ? 'Loading models…' : `No ${kind} models for this key`}</option>}
                  {kindModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id}
                    </option>
                  ))}
                </select>
                {mediaError[providerId] && <p className="mt-2 font-mono text-[11px] leading-snug text-rose-400">{mediaError[providerId]}</p>}
                {!loadingMedia && !mediaError[providerId] && mediaModels[providerId] && !kindModels.length && (
                  <p className="mt-2 font-mono text-[10.5px] leading-snug text-ink-faint">
                    {kind === 'image'
                      ? 'This key has no image models. OpenAI (gpt-image, DALL·E), Google Gemini (Imagen, Gemini image), xAI and OpenRouter keys can make images.'
                      : 'This key has no video models. OpenAI (Sora) and Google Gemini (Veo) keys can make videos.'}
                  </p>
                )}
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <label>
                    <span className={label}>Shape</span>
                    <select value={aspect} onChange={(e) => setAspect(e.target.value)} className={cn(field, 'mt-1.5 h-[34px] text-xs')}>
                      <option value="square">{kind === 'video' ? 'Landscape' : 'Square'}</option>
                      <option value="landscape">Landscape</option>
                      <option value="portrait">Portrait</option>
                    </select>
                  </label>
                  {kind === 'video' && (
                    <label>
                      <span className={label}>Seconds</span>
                      <select value={seconds} onChange={(e) => setSeconds(e.target.value)} className={cn(field, 'mt-1.5 h-[34px] text-xs')}>
                        {[4, 8, 12].map((n) => (
                          <option key={n} value={n}>{n}s</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              </div>
            )}

            {connected && kind === 'chat' && (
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
                    {modelInfo.price && <div>Price per 1M tokens: <span className="text-ink-muted">${modelInfo.price.input} in · ${modelInfo.price.output} out</span></div>}
                  </div>
                )}
                {isCatalog && modelInfo && !modelInfo.live && (
                  <p className="mt-2 text-xs leading-snug text-amber-400">No seller is serving this model right now, so messages will fail. Refresh the list to check again.</p>
                )}
              </div>
            )}

            {kind === 'chat' && (
              <>
                <ParametersPanel
                  params={params}
                  onChange={setParams}
                  onReset={() => setParams(DEFAULT_PARAMS)}
                  changed={Object.keys(DEFAULT_PARAMS).some((k) => params[k] !== DEFAULT_PARAMS[k])}
                  open={showParams}
                  onToggle={() => setShowParams((v) => !v)}
                />
                <PerformancePanel messages={messages} formatUsd={formatUsd} />
              </>
            )}
          </aside>

          {/* ── Chat ── */}
          <section className="min-w-0 border border-line-2 bg-[#0a0a0a] flex flex-col h-[calc(100dvh-96px)] min-h-[420px] lg:h-[calc(100vh-220px)] lg:min-h-[480px]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line-2 px-3 sm:px-4 py-2.5">
                <div className="flex shrink-0 border border-line-2" role="tablist" aria-label="Output">
                  {KINDS.map(([id, text, Icon]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={kind === id}
                      onClick={() => setKind(id)}
                      disabled={isCatalog && id !== 'chat'}
                      title={isCatalog && id !== 'chat' ? 'ApiTradeX models only chat' : undefined}
                      className={cn(
                        'disabled:opacity-40 disabled:pointer-events-none',
                        'flex items-center gap-1.5 px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.06em] transition-colors',
                        kind === id ? 'bg-ink text-[#0a0a0a]' : 'text-ink-muted hover:text-ink',
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" /> {text}
                    </button>
                  ))}
                </div>
                <span className="order-last w-full min-w-0 truncate font-mono text-xs text-ink-muted sm:order-none sm:w-auto sm:flex-1">{activeModel ? `${provider?.label} / ${activeModel}` : isCatalog ? 'Pick a model' : 'Connect a key and pick a model'}</span>
                <div className="ml-auto flex shrink-0 items-center gap-1">
                  <Button variant="ghost" size="sm" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory} disabled={!userId} aria-label="Saved chats">
                    <History className="h-3.5 w-3.5" /> <span className="hidden sm:inline">History</span>{chats.length ? ` (${chats.length})` : ''}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={newChat} disabled={!messages.length || sending} aria-label="New chat">
                    <Plus className="h-3.5 w-3.5" /> <span className="hidden sm:inline">New chat</span>
                  </Button>
                </div>
            </div>

            {historyError && <p className="border-b border-line-2 px-4 py-1.5 font-mono text-[11px] text-rose-400">{historyError}</p>}
            <div className="relative flex-1 min-h-0 min-w-0 flex flex-col">
            {showHistory && (
              <div className="absolute inset-y-0 right-0 z-10 flex w-full max-w-[340px] flex-col border-l border-line-2 bg-[#0a0a0a] shadow-2xl">
                <div className="flex items-center justify-between border-b border-line-2 px-3 py-2">
                  <span className={label}>Saved chats</span>
                  <button type="button" onClick={() => setShowHistory(false)} className="text-ink-faint hover:text-ink" aria-label="Close history">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto">
                  {!chats.length && <p className="px-3 py-4 text-xs text-ink-faint">No saved chats yet. Chats are saved automatically as you go.</p>}
                  {chats.map((c) => (
                    <div key={c.id} className={cn('group flex items-start gap-2 border-b border-line px-3 py-2.5', c.id === chatId ? 'bg-[#141414]' : 'hover:bg-[#111]')}>
                      <button type="button" onClick={() => openChat(c.id)} disabled={sending} className="min-w-0 flex-1 text-left">
                        <div className="truncate text-[13px] text-ink-2">{c.title}</div>
                        <div className="mt-0.5 font-mono text-[10.5px] text-ink-faint">
                          {new Date(c.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · {c.count} msg
                        </div>
                      </button>
                      <button type="button" onClick={() => removeChat(c.id)} className="mt-0.5 text-ink-faint hover:text-rose-400" aria-label={`Delete chat ${c.title}`}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="border-t border-line-2 px-3 py-2 font-mono text-[10.5px] leading-snug text-ink-faint">
                  Saved in this browser only, for your account.
                  {chats.length > 0 && (
                    <button type="button" onClick={removeAllChats} className="ml-2 uppercase text-ink-muted hover:text-rose-400">
                      Delete all
                    </button>
                  )}
                </div>
              </div>
            )}
            <div ref={chatRef} className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain px-3 sm:px-4 py-4 space-y-4">
              {!messages.length && (
                <div className="h-full flex items-center justify-center text-center text-sm text-ink-faint">
                  {!activeModel
                    ? isCatalog
                      ? loadingModels ? 'Loading models…' : 'No models are available right now.'
                      : kind === 'chat'
                      ? 'Add an API key in the setup panel to start chatting.'
                      : `Pick a ${kind} model in the setup panel. Not every key can make ${kind === 'image' ? 'images' : 'videos'}.`
                    : kind === 'image'
                      ? 'Describe the image you want.'
                      : kind === 'video'
                        ? 'Describe the video you want. It can take a few minutes.'
                        : 'Ask anything. Ask for a website and press Preview on the code to see it.'}
                </div>
              )}
              {messages.map((m, i) =>
                m.role === 'user' ? (
                  <div key={m.id ?? i} className="flex flex-col items-end">
                    <div className="max-w-[85%] border border-line-2 bg-[#141414] px-3.5 py-2.5 text-sm whitespace-pre-wrap break-words">
                      {m.kind && <span className="mr-2 font-mono text-[10px] uppercase text-ink-faint">{m.kind}</span>}
                      {m.content}
                    </div>
                    <CopyButton text={m.content} className="mt-1" />
                  </div>
                ) : (
                  <div key={m.id ?? i} className="min-w-0 max-w-[92%]">
                    {m.error ? (
                      <div className="border border-rose-500/40 bg-rose-500/5 px-3.5 py-2.5">
                        <div className="font-mono text-[11px] uppercase tracking-[0.06em] text-rose-400">API error{m.error.code ? ` · ${m.error.code}` : ''}</div>
                        <div className="mt-1 text-sm text-rose-200 break-words">{m.error.message}</div>
                        {m.error.code === 'insufficient_balance' && <a href="/app/billing" className="mt-1.5 inline-block text-sm underline hover:text-ink">Add funds</a>}
                      </div>
                    ) : (
                      <>
                        {m.reasoning && (
                          <details className="mb-2 border border-line px-3 py-1.5 text-xs text-ink-muted">
                            <summary className="cursor-pointer font-mono uppercase text-[10.5px] text-ink-faint">Reasoning</summary>
                            <div className="mt-1.5 whitespace-pre-wrap">{m.reasoning}</div>
                          </details>
                        )}
                        {m.kind === 'image' ? (
                          <ImageResult images={m.images || []} />
                        ) : m.kind === 'video' ? (
                          <VideoResult video={m.video || {}} />
                        ) : (
                          <MessageContent text={m.content} onPreview={setPreview} />
                        )}
                      </>
                    )}
                    <div className="flex min-w-0 items-end justify-between gap-3">
                      <Meta m={m} />
                      {!m.kind && !m.error && <CopyButton text={m.content} label="Copy reply" className="shrink-0" />}
                    </div>
                  </div>
                ),
              )}
              {sending && (
                <div className="flex items-center gap-2 font-mono text-xs text-ink-faint">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> {kind === 'image' ? `Making an image with ${activeModel}…` : kind === 'video' ? `Starting a video with ${activeModel}…` : `Waiting for ${activeModel}…`}
                </div>
              )}
            </div>

            </div>

            {totals.any && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line-2 px-4 py-1.5 font-mono text-[10.5px] text-ink-faint">
                <span className="uppercase">This chat</span>
                <span>
                  Tokens: <span className="text-ink-muted">{formatTokens(totals.input)} in · {formatTokens(totals.output)} out · {formatTokens(totals.input + totals.output)} total</span>
                </span>
                <span>
                  Cost: <span className="text-ink-muted">~{formatUsd(totals.usd)}{totals.unpriced ? ` (+${totals.unpriced} unpriced)` : ''}</span>
                </span>
                {isPurchased && keyUsage[providerId]?.creditUsd > 0 && (
                  <span>
                    Of credit: <span className="text-ink-muted">{formatPct((totals.usd / keyUsage[providerId].creditUsd) * 100)}</span>
                  </span>
                )}
              </div>
            )}
            <form onSubmit={send} className="border-t border-line-2 p-2 sm:p-3 flex gap-2 items-end">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
                  if (e.key === 'Enter' && !e.shiftKey && !touch && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send();
                  }
                }}
                rows={2}
                enterKeyHint="enter"
                placeholder={
                  !activeModel
                    ? 'Select a model first'
                    : kind === 'image'
                      ? 'Describe an image…'
                      : kind === 'video'
                        ? 'Describe a video…'
                        : 'Message…'
                }
                disabled={!activeModel}
                className={cn(field, 'py-2 resize-none flex-1')}
              />
              <Button type="submit" disabled={!activeModel || !draft.trim() || sending} className="h-[58px] shrink-0" aria-label="Send">
                <Send className="h-4 w-4" />
              </Button>
            </form>
          </section>
        </div>
      </main>
      {preview && <PreviewModal doc={preview} onClose={() => setPreview(null)} />}
      <Footer />
    </div>
  );
}
