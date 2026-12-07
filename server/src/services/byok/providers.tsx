import { readCapped, safeFetch, SsrfError } from '../../security/ssrf.js';
import { sanitizeUpstreamError } from '../../security/redact.js';

/**
 * Bring-your-own-key playground adapters. Each provider is called through its
 * own native API (Anthropic Messages, Gemini generateContent, OpenAI Chat
 * Completions…) so a model behaves exactly as it does with that provider.
 * Keys are passed in per call and never logged or returned.
 */

export interface ByokModel {
  id: string;
  name: string;
  contextWindow?: number | null;
  ownedBy?: string | null;
}

export interface ByokMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ByokChatRequest {
  model: string;
  messages: ByokMessage[];
  system?: string;
  maxTokens: number;
  temperature?: number;
}

export interface ByokChatResult {
  content: string;
  reasoning?: string | null;
  model: string;
  finishReason: string | null;
  usage: { inputTokens: number; outputTokens: number; totalTokens: number; reasoningTokens?: number | null } | null;
}

export type ByokErrorKind = 'invalid_key' | 'forbidden' | 'rate_limited' | 'bad_request' | 'not_found' | 'upstream' | 'timeout' | 'network';

export class ByokError extends Error {
  constructor(
    public kind: ByokErrorKind,
    message: string,
    public upstreamStatus?: number,
  ) {
    super(message);
  }
}

export interface ByokProvider {
  id: string;
  label: string;
  keyPlaceholder: string;
  keysUrl: string;
  listModels(apiKey: string, signal: AbortSignal): Promise<ByokModel[]>;
  chat(apiKey: string, req: ByokChatRequest, signal: AbortSignal): Promise<ByokChatResult>;
}

const MAX_BYTES = 8 * 1024 * 1024;

function kindForStatus(status: number): ByokErrorKind {
  if (status === 401) return 'invalid_key';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'upstream';
  return 'bad_request';
}

/** JSON request to a fixed provider host; upstream errors are sanitized so a key can never be echoed back. */
async function requestJson(url: string, init: { method?: string; headers: Record<string, string>; body?: unknown }, signal: AbortSignal): Promise<any> {
  let res;
  try {
    res = await safeFetch(url, {
      method: init.method ?? 'GET',
      headers: { accept: 'application/json', 'user-agent': 'apitradex-playground/1.0', ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}), ...init.headers },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal,
    });
  } catch (err) {
    if (signal.aborted) throw new ByokError('timeout', 'The provider did not respond in time.');
    if (err instanceof SsrfError) throw new ByokError('network', 'The provider endpoint could not be reached.');
    throw new ByokError('network', `Could not reach the provider: ${sanitizeUpstreamError(err instanceof Error ? err.message : String(err))}`);
  }
  let text = '';
  try {
    text = await readCapped(res, MAX_BYTES);
  } catch {
    if (signal.aborted) throw new ByokError('timeout', 'The provider did not respond in time.');
    throw new ByokError('upstream', 'The provider response was too large or interrupted.');
  }
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) {
    const e = Array.isArray(json) ? json[0]?.error : json?.error;
    const detail = typeof e === 'string' ? e : (e?.message ?? json?.message ?? json?.detail ?? text ?? res.statusText);
    throw new ByokError(kindForStatus(res.status), `${res.status}: ${sanitizeUpstreamError(String(detail || res.statusText))}`, res.status);
  }
  if (json === null) throw new ByokError('upstream', 'The provider returned a response that is not JSON.');
  return json;
}

const byName = (a: ByokModel, b: ByokModel) => a.id.localeCompare(b.id);

// ───────────── OpenAI-compatible (OpenAI, Groq, DeepSeek, Mistral, xAI, OpenRouter) ─────────────

interface OpenAiCompatOptions {
  id: string;
  label: string;
  baseUrl: string;
  keyPlaceholder: string;
  keysUrl: string;
  /** Keep only models usable with Chat Completions. */
  filter?: (m: any) => boolean;
  /** Some providers expose a public model list, so the key must be checked separately. */
  validateKey?: (apiKey: string, signal: AbortSignal) => Promise<void>;
  /** Shape provider-specific request parameters (token limit name, sampling support). */
  body?: (req: ByokChatRequest) => Record<string, unknown>;
}

function openAiCompatible(o: OpenAiCompatOptions): ByokProvider {
  const auth = (apiKey: string) => ({ authorization: `Bearer ${apiKey}` });
  return {
    id: o.id,
    label: o.label,
    keyPlaceholder: o.keyPlaceholder,
    keysUrl: o.keysUrl,
    async listModels(apiKey, signal) {
      if (o.validateKey) await o.validateKey(apiKey, signal);
      const json = await requestJson(`${o.baseUrl}/models`, { headers: auth(apiKey) }, signal);
      const list: any[] = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : [];
      return list
        .filter((m) => typeof m?.id === 'string' && (o.filter ? o.filter(m) : true))
        .map((m) => ({
          id: m.id as string,
          name: (m.name as string) || (m.id as string),
          contextWindow: (m.context_window ?? m.context_length ?? m.max_context_length ?? null) as number | null,
          ownedBy: (m.owned_by as string) ?? null,
        }))
        .sort(byName)
        .slice(0, 1000);
    },
    async chat(apiKey, req, signal) {
      const messages = [...(req.system ? [{ role: 'system', content: req.system }] : []), ...req.messages];
      const extra = o.body ? o.body(req) : { max_tokens: req.maxTokens, ...(req.temperature !== undefined ? { temperature: req.temperature } : {}) };
      const json = await requestJson(`${o.baseUrl}/chat/completions`, { method: 'POST', headers: auth(apiKey), body: { model: req.model, messages, stream: false, ...extra } }, signal);
      const choice = json?.choices?.[0];
      if (!choice) throw new ByokError('upstream', 'The provider returned no completion.');
      const content = choice.message?.content;
      const u = json.usage;
      return {
        content: typeof content === 'string' ? content : Array.isArray(content) ? content.map((p: any) => p?.text ?? '').join('') : '',
        reasoning: choice.message?.reasoning_content ?? choice.message?.reasoning ?? null,
        model: json.model ?? req.model,
        finishReason: choice.finish_reason ?? null,
        usage: u
          ? {
              inputTokens: u.prompt_tokens ?? 0,
              outputTokens: u.completion_tokens ?? 0,
              totalTokens: u.total_tokens ?? (u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0),
              reasoningTokens: u.completion_tokens_details?.reasoning_tokens ?? null,
            }
          : null,
      };
    },
  };
}

/** OpenAI reasoning models (o-series, gpt-5) take max_completion_tokens and reject custom temperature. */
const isOpenAiReasoning = (model: string) => /^(o\d|gpt-5)/.test(model);
const OPENAI_NON_CHAT = /(embedding|tts|whisper|dall-e|realtime|audio|transcribe|image|moderation|search|instruct|codex|computer-use|deep-research|-pro\b|davinci|babbage)/;

const openai = openAiCompatible({
  id: 'openai',
  label: 'OpenAI',
  baseUrl: 'https://api.openai.com/v1',
  keyPlaceholder: 'sk-...',
  keysUrl: 'https://platform.openai.com/api-keys',
  filter: (m) => /^(gpt-|o\d|chatgpt-)/.test(m.id) && !OPENAI_NON_CHAT.test(m.id),
  body: (req) => ({
    max_completion_tokens: req.maxTokens,
    ...(req.temperature !== undefined && !isOpenAiReasoning(req.model) ? { temperature: req.temperature } : {}),
  }),
});

const groq = openAiCompatible({
  id: 'groq',
  label: 'Groq',
  baseUrl: 'https://api.groq.com/openai/v1',
  keyPlaceholder: 'gsk_...',
  keysUrl: 'https://console.groq.com/keys',
  filter: (m) => m.active !== false && !/(whisper|tts|playai|guard|orpheus)/i.test(m.id),
});

const deepseek = openAiCompatible({
  id: 'deepseek',
  label: 'DeepSeek',
  baseUrl: 'https://api.deepseek.com',
  keyPlaceholder: 'sk-...',
  keysUrl: 'https://platform.deepseek.com/api_keys',
});

const mistral = openAiCompatible({
  id: 'mistral',
  label: 'Mistral',
  baseUrl: 'https://api.mistral.ai/v1',
  keyPlaceholder: 'Mistral API key',
  keysUrl: 'https://console.mistral.ai/api-keys',
  filter: (m) => m.capabilities?.completion_chat !== false && !/(embed|moderation|ocr)/i.test(m.id),
});

const xai = openAiCompatible({
  id: 'xai',
  label: 'xAI (Grok)',
  baseUrl: 'https://api.x.ai/v1',
  keyPlaceholder: 'xai-...',
  keysUrl: 'https://console.x.ai',
  filter: (m) => !/(image|imagine|vision-beta)/i.test(m.id),
});

const openrouter = openAiCompatible({
  id: 'openrouter',
  label: 'OpenRouter',
  baseUrl: 'https://openrouter.ai/api/v1',
  keyPlaceholder: 'sk-or-...',
  keysUrl: 'https://openrouter.ai/keys',
  // OpenRouter's model list is public, so check the key against /key first.
  validateKey: async (apiKey, signal) => {
    await requestJson('https://openrouter.ai/api/v1/key', { headers: { authorization: `Bearer ${apiKey}` } }, signal);
  },
  filter: (m) => !m.architecture?.output_modalities || m.architecture.output_modalities.includes('text'),
});

// ───────────── Anthropic (Messages API) ─────────────

const anthropicHeaders = (apiKey: string) => ({ 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' });

/** Anthropic requires alternating turns that start with the user. */
function anthropicMessages(messages: ByokMessage[]) {
  const out: ByokMessage[] = [];
  for (const m of messages) {
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += `\n\n${m.content}`;
    else out.push({ ...m });
  }
  while (out[0]?.role === 'assistant') out.shift();
  return out;
}

const anthropic: ByokProvider = {
  id: 'anthropic',
  label: 'Anthropic',
  keyPlaceholder: 'sk-ant-...',
  keysUrl: 'https://console.anthropic.com/settings/keys',
  async listModels(apiKey, signal) {
    const models: ByokModel[] = [];
    let after: string | undefined;
    for (let page = 0; page < 5; page++) {
      const qs = new URLSearchParams({ limit: '1000', ...(after ? { after_id: after } : {}) });
      const json = await requestJson(`https://api.anthropic.com/v1/models?${qs}`, { headers: anthropicHeaders(apiKey) }, signal);
      for (const m of json?.data ?? []) if (typeof m?.id === 'string') models.push({ id: m.id, name: m.display_name || m.id, ownedBy: 'anthropic' });
      if (!json?.has_more || !json?.last_id) break;
      after = json.last_id;
    }
    return models;
  },
  async chat(apiKey, req, signal) {
    const json = await requestJson(
      'https://api.anthropic.com/v1/messages',
      {
        method: 'POST',
        headers: anthropicHeaders(apiKey),
        body: {
          model: req.model,
          max_tokens: req.maxTokens,
          messages: anthropicMessages(req.messages),
          ...(req.system ? { system: req.system } : {}),
          ...(req.temperature !== undefined ? { temperature: Math.min(1, req.temperature) } : {}),
        },
      },
      signal,
    );
    const blocks: any[] = Array.isArray(json?.content) ? json.content : [];
    const u = json?.usage;
    const input = (u?.input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0);
    return {
      content: blocks.filter((b) => b?.type === 'text').map((b) => b.text).join(''),
      reasoning: blocks.filter((b) => b?.type === 'thinking').map((b) => b.thinking).join('\n') || null,
      model: json?.model ?? req.model,
      finishReason: json?.stop_reason ?? null,
      usage: u ? { inputTokens: input, outputTokens: u.output_tokens ?? 0, totalTokens: input + (u.output_tokens ?? 0) } : null,
    };
  },
};

// ───────────── Google Gemini (generateContent) ─────────────

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const geminiHeaders = (apiKey: string) => ({ 'x-goog-api-key': apiKey });

const gemini: ByokProvider = {
  id: 'gemini',
  label: 'Google Gemini',
  keyPlaceholder: 'AIza...',
  keysUrl: 'https://aistudio.google.com/apikey',
  async listModels(apiKey, signal) {
    const models: ByokModel[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 5; page++) {
      const qs = new URLSearchParams({ pageSize: '1000', ...(pageToken ? { pageToken } : {}) });
      const json = await requestJson(`${GEMINI}/models?${qs}`, { headers: geminiHeaders(apiKey) }, signal);
      for (const m of json?.models ?? []) {
        if (!m?.supportedGenerationMethods?.includes('generateContent')) continue;
        if (/(embedding|aqa|imagen|veo|tts|image-generation|native-audio)/i.test(m.name)) continue;
        const id = String(m.name).replace(/^models\//, '');
        models.push({ id, name: m.displayName || id, contextWindow: m.inputTokenLimit ?? null, ownedBy: 'google' });
      }
      if (!json?.nextPageToken) break;
      pageToken = json.nextPageToken;
    }
    return models.sort(byName);
  },
  async chat(apiKey, req, signal) {
    const json = await requestJson(
      `${GEMINI}/models/${encodeURIComponent(req.model)}:generateContent`,
      {
        method: 'POST',
        headers: geminiHeaders(apiKey),
        body: {
          contents: req.messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
          ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
          generationConfig: { maxOutputTokens: req.maxTokens, ...(req.temperature !== undefined ? { temperature: req.temperature } : {}) },
        },
      },
      signal,
    );
    if (json?.promptFeedback?.blockReason && !json?.candidates?.length) {
      throw new ByokError('bad_request', `Gemini blocked the prompt (${json.promptFeedback.blockReason}).`);
    }
    const cand = json?.candidates?.[0];
    const parts: any[] = cand?.content?.parts ?? [];
    const u = json?.usageMetadata;
    const thoughts = u?.thoughtsTokenCount ?? 0;
    return {
      content: parts.filter((p) => !p.thought).map((p) => p.text ?? '').join(''),
      reasoning: parts.filter((p) => p.thought).map((p) => p.text ?? '').join('\n') || null,
      model: json?.modelVersion ?? req.model,
      finishReason: cand?.finishReason ?? null,
      usage: u
        ? {
            inputTokens: u.promptTokenCount ?? 0,
            outputTokens: (u.candidatesTokenCount ?? 0) + thoughts,
            totalTokens: u.totalTokenCount ?? (u.promptTokenCount ?? 0) + (u.candidatesTokenCount ?? 0) + thoughts,
            reasoningTokens: thoughts || null,
          }
        : null,
    };
  },
};

export const BYOK_PROVIDERS: ByokProvider[] = [openai, anthropic, gemini, groq, deepseek, mistral, xai, openrouter];

/** An adapter for any OpenAI-compatible API at `baseUrl` (used for purchased keys from other providers). */
export function openAiCompatibleAt(baseUrl: string, label: string): ByokProvider {
  return openAiCompatible({ id: 'custom', label, baseUrl: baseUrl.replace(/\/+$/, ''), keyPlaceholder: '', keysUrl: '' });
}

export function getByokProvider(id: string): ByokProvider | undefined {
  return BYOK_PROVIDERS.find((p) => p.id === id);
}
