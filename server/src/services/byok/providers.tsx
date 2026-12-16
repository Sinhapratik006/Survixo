import { readCapped, readCappedBytes, safeFetch, safeFetchFollow, SsrfError } from '../../security/ssrf.js';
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
  topP?: number;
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
  /** Image and video generation, where the provider offers it. */
  media?: MediaSupport;
}

export type Aspect = 'square' | 'landscape' | 'portrait';

export interface MediaModels {
  image: ByokModel[];
  video: ByokModel[];
}

/** A generated image: inline bytes (base64) or a link the provider hosts. */
export interface GeneratedImage {
  mime?: string;
  b64?: string;
  url?: string;
}

export interface VideoJob {
  id: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  progress?: number | null;
  error?: string | null;
}

export interface MediaSupport {
  listModels(apiKey: string, signal: AbortSignal): Promise<MediaModels>;
  image?(apiKey: string, req: { model: string; prompt: string; aspect: Aspect }, signal: AbortSignal): Promise<GeneratedImage[]>;
  startVideo?(apiKey: string, req: { model: string; prompt: string; aspect: Aspect; seconds?: number }, signal: AbortSignal): Promise<VideoJob>;
  videoStatus?(apiKey: string, jobId: string, signal: AbortSignal): Promise<VideoJob>;
  videoContent?(apiKey: string, jobId: string, signal: AbortSignal): Promise<{ mime: string; body: Buffer }>;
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
  /** Image and video support; defaults to `/images/generations` for models whose id looks like an image model. */
  media?: (o: OpenAiCompatOptions) => MediaSupport | undefined;
}

/** OpenAI-style sampling parameters; anything the user left alone is not sent. */
const sampling = (req: ByokChatRequest) => ({
  ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
  ...(req.topP !== undefined ? { top_p: req.topP } : {}),
});

function openAiCompatible(o: OpenAiCompatOptions): ByokProvider {
  const auth = (apiKey: string) => ({ authorization: `Bearer ${apiKey}` });
  return {
    id: o.id,
    label: o.label,
    keyPlaceholder: o.keyPlaceholder,
    keysUrl: o.keysUrl,
    media: o.media ? o.media(o) : openAiMedia(o),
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
      const extra = o.body ? o.body(req) : { max_tokens: req.maxTokens, ...sampling(req) };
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

// ───────────── Image & video generation ─────────────

const IMAGE_MODEL = /(gpt-image|dall-e|imagen|flux|sdxl|stable-diffusion|playground-v|recraft|ideogram|(^|[-_/])image($|[-_]))/i;
const VIDEO_MODEL = /(^|\/)sora/i;
const MAX_VIDEO_BYTES = 64 * 1024 * 1024;

const toModel = (m: any): ByokModel => ({ id: m.id as string, name: (m.name as string) || (m.id as string), ownedBy: (m.owned_by as string) ?? null });

/** `data:image/png;base64,...` → { mime, b64 }; anything else is kept as a link. */
function imageFromUrl(url: string): GeneratedImage | null {
  const m = /^data:([\w/+.-]+);base64,(.+)$/s.exec(url);
  if (m) return { mime: m[1], b64: m[2] };
  return /^https:\/\//.test(url) ? { url } : null;
}

function imagesFromOpenAi(json: any): GeneratedImage[] {
  const out: GeneratedImage[] = [];
  for (const d of Array.isArray(json?.data) ? json.data : []) {
    if (typeof d?.b64_json === 'string') out.push({ mime: 'image/png', b64: d.b64_json });
    else if (typeof d?.url === 'string') {
      const img = imageFromUrl(d.url);
      if (img) out.push(img);
    }
  }
  if (!out.length) throw new ByokError('upstream', 'The provider returned no image.');
  return out;
}

/** OpenAI image sizes per model family. */
function openAiImageSize(model: string, aspect: Aspect): string {
  if (/^dall-e-2/.test(model)) return '1024x1024';
  if (/^dall-e-3/.test(model)) return aspect === 'landscape' ? '1792x1024' : aspect === 'portrait' ? '1024x1792' : '1024x1024';
  return aspect === 'landscape' ? '1536x1024' : aspect === 'portrait' ? '1024x1536' : '1024x1024';
}

const videoState = (s: unknown): VideoJob['status'] => (s === 'completed' ? 'done' : s === 'failed' || s === 'cancelled' ? 'failed' : s === 'queued' ? 'queued' : 'running');

/** Generic OpenAI-shaped media: `/images/generations`, plus Sora-style `/videos` where such models exist. */
function openAiMedia(o: OpenAiCompatOptions, extra: { imageBody?: (model: string, aspect: Aspect) => Record<string, unknown> } = {}): MediaSupport {
  const auth = (apiKey: string) => ({ authorization: `Bearer ${apiKey}` });
  const jobId = (id: string) => {
    if (!/^[\w-]{1,120}$/.test(id)) throw new ByokError('bad_request', 'Unknown video job.');
    return id;
  };
  return {
    async listModels(apiKey, signal) {
      const json = await requestJson(`${o.baseUrl}/models`, { headers: auth(apiKey) }, signal);
      const list: any[] = (Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : []).filter((m: any) => typeof m?.id === 'string');
      return {
        image: list.filter((m) => IMAGE_MODEL.test(m.id) && !/(vision|embed|edit|variation)/i.test(m.id)).map(toModel).sort(byName),
        video: list.filter((m) => VIDEO_MODEL.test(m.id)).map(toModel).sort(byName),
      };
    },
    async image(apiKey, req, signal) {
      const body = { model: req.model, prompt: req.prompt, n: 1, ...(extra.imageBody ? extra.imageBody(req.model, req.aspect) : {}) };
      return imagesFromOpenAi(await requestJson(`${o.baseUrl}/images/generations`, { method: 'POST', headers: auth(apiKey), body }, signal));
    },
    async startVideo(apiKey, req, signal) {
      const size = req.aspect === 'portrait' ? '720x1280' : '1280x720';
      const seconds = String(req.seconds && [4, 8, 12].includes(req.seconds) ? req.seconds : 4);
      const json = await requestJson(`${o.baseUrl}/videos`, { method: 'POST', headers: auth(apiKey), body: { model: req.model, prompt: req.prompt, size, seconds } }, signal);
      if (typeof json?.id !== 'string') throw new ByokError('upstream', 'The provider did not start a video job.');
      return { id: json.id, status: videoState(json.status), progress: json.progress ?? null };
    },
    async videoStatus(apiKey, id, signal) {
      const json = await requestJson(`${o.baseUrl}/videos/${jobId(id)}`, { headers: auth(apiKey) }, signal);
      return { id, status: videoState(json?.status), progress: json?.progress ?? null, error: json?.error?.message ?? null };
    },
    async videoContent(apiKey, id, signal) {
      return downloadVideo(`${o.baseUrl}/videos/${jobId(id)}/content`, auth(apiKey), signal);
    },
  };
}

async function downloadVideo(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<{ mime: string; body: Buffer }> {
  let res;
  try {
    res = await safeFetchFollow(url, { headers, signal });
  } catch (err) {
    if (signal.aborted) throw new ByokError('timeout', 'The provider did not respond in time.');
    throw new ByokError('network', 'The video could not be downloaded.');
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new ByokError(kindForStatus(res.status), `${res.status}: the video is not available.`, res.status);
  }
  try {
    const body = await readCappedBytes(res, MAX_VIDEO_BYTES);
    return { mime: res.headers.get('content-type')?.split(';')[0] || 'video/mp4', body };
  } catch {
    throw new ByokError('upstream', 'The video is too large to show here.');
  }
}

/** OpenAI reasoning models (o-series, gpt-5) take max_completion_tokens and reject custom temperature and top_p. */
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
    ...(isOpenAiReasoning(req.model) ? {} : sampling(req)),
  }),
  media: (o) =>
    openAiMedia(o, {
      // gpt-image models always return base64 and reject response_format.
      imageBody: (model, aspect) => ({ size: openAiImageSize(model, aspect), ...(/^dall-e/.test(model) ? { response_format: 'b64_json' } : {}) }),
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
  media: (o) => openAiMedia(o, { imageBody: () => ({ response_format: 'b64_json' }) }),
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
  media: (o) => ({
    async listModels(apiKey, signal) {
      await requestJson('https://openrouter.ai/api/v1/key', { headers: { authorization: `Bearer ${apiKey}` } }, signal);
      const json = await requestJson(`${o.baseUrl}/models`, { headers: { authorization: `Bearer ${apiKey}` } }, signal);
      const list: any[] = Array.isArray(json?.data) ? json.data : [];
      return { image: list.filter((m) => m.architecture?.output_modalities?.includes('image')).map(toModel).sort(byName), video: [] };
    },
    // OpenRouter makes images through Chat Completions with an image modality.
    async image(apiKey, req, signal) {
      const json = await requestJson(
        `${o.baseUrl}/chat/completions`,
        { method: 'POST', headers: { authorization: `Bearer ${apiKey}` }, body: { model: req.model, messages: [{ role: 'user', content: req.prompt }], modalities: ['image', 'text'] } },
        signal,
      );
      const images = (json?.choices?.[0]?.message?.images ?? []).map((i: any) => imageFromUrl(String(i?.image_url?.url ?? ''))).filter(Boolean) as GeneratedImage[];
      if (!images.length) throw new ByokError('upstream', 'The model returned no image. Try another prompt or model.');
      return images;
    },
  }),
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
          // Newer Claude models refuse temperature and top_p together: temperature wins.
          ...(req.temperature !== undefined ? { temperature: Math.min(1, req.temperature) } : req.topP !== undefined ? { top_p: req.topP } : {}),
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

async function geminiOperation(apiKey: string, id: string, signal: AbortSignal): Promise<any> {
  if (!/^models\/[\w.-]+\/operations\/[\w.-]+$/.test(id)) throw new ByokError('bad_request', 'Unknown video job.');
  return requestJson(`${GEMINI}/${id}`, { headers: geminiHeaders(apiKey) }, signal);
}

const geminiVideoUri = (op: any): string | null => op?.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri ?? null;

const gemini: ByokProvider = {
  id: 'gemini',
  label: 'Google Gemini',
  keyPlaceholder: 'AIza...',
  keysUrl: 'https://aistudio.google.com/apikey',
  media: {
    async listModels(apiKey, signal) {
      const image: ByokModel[] = [];
      const video: ByokModel[] = [];
      const json = await requestJson(`${GEMINI}/models?pageSize=1000`, { headers: geminiHeaders(apiKey) }, signal);
      for (const m of json?.models ?? []) {
        const id = String(m?.name ?? '').replace(/^models\//, '');
        const methods: string[] = m?.supportedGenerationMethods ?? [];
        const model = { id, name: m.displayName || id, ownedBy: 'google' };
        if (/veo/i.test(id) && methods.includes('predictLongRunning')) video.push(model);
        else if (/imagen/i.test(id) && methods.includes('predict')) image.push(model);
        else if (/image/i.test(id) && !/embedding/i.test(id) && methods.includes('generateContent')) image.push(model);
      }
      return { image: image.sort(byName), video: video.sort(byName) };
    },
    async image(apiKey, req, signal) {
      const ratio = req.aspect === 'landscape' ? '16:9' : req.aspect === 'portrait' ? '9:16' : '1:1';
      if (/imagen/i.test(req.model)) {
        const json = await requestJson(
          `${GEMINI}/models/${encodeURIComponent(req.model)}:predict`,
          { method: 'POST', headers: geminiHeaders(apiKey), body: { instances: [{ prompt: req.prompt }], parameters: { sampleCount: 1, aspectRatio: ratio } } },
          signal,
        );
        const out = (json?.predictions ?? []).filter((p: any) => p?.bytesBase64Encoded).map((p: any) => ({ mime: p.mimeType || 'image/png', b64: p.bytesBase64Encoded }));
        if (!out.length) throw new ByokError('upstream', 'Imagen returned no image (the prompt may have been filtered).');
        return out;
      }
      const json = await requestJson(
        `${GEMINI}/models/${encodeURIComponent(req.model)}:generateContent`,
        {
          method: 'POST',
          headers: geminiHeaders(apiKey),
          body: { contents: [{ role: 'user', parts: [{ text: req.prompt }] }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: ratio } } },
        },
        signal,
      );
      const parts: any[] = json?.candidates?.[0]?.content?.parts ?? [];
      const out = parts.filter((p) => p?.inlineData?.data).map((p) => ({ mime: p.inlineData.mimeType || 'image/png', b64: p.inlineData.data }));
      if (!out.length) throw new ByokError('upstream', 'The model returned no image. Try another prompt.');
      return out;
    },
    async startVideo(apiKey, req, signal) {
      const json = await requestJson(
        `${GEMINI}/models/${encodeURIComponent(req.model)}:predictLongRunning`,
        { method: 'POST', headers: geminiHeaders(apiKey), body: { instances: [{ prompt: req.prompt }], parameters: { aspectRatio: req.aspect === 'portrait' ? '9:16' : '16:9' } } },
        signal,
      );
      if (typeof json?.name !== 'string') throw new ByokError('upstream', 'Gemini did not start a video job.');
      return { id: json.name, status: json.done ? 'done' : 'running' };
    },
    async videoStatus(apiKey, id, signal) {
      const op = await geminiOperation(apiKey, id, signal);
      if (!op.done) return { id, status: 'running' };
      if (op.error) return { id, status: 'failed', error: String(op.error.message ?? 'Video generation failed.') };
      if (!geminiVideoUri(op)) return { id, status: 'failed', error: 'No video was produced (the prompt may have been filtered).' };
      return { id, status: 'done', progress: 100 };
    },
    async videoContent(apiKey, id, signal) {
      const uri = geminiVideoUri(await geminiOperation(apiKey, id, signal));
      if (!uri || !uri.startsWith('https://generativelanguage.googleapis.com/')) throw new ByokError('not_found', 'The video is not ready.');
      return downloadVideo(uri, geminiHeaders(apiKey), signal);
    },
  },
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
          generationConfig: { maxOutputTokens: req.maxTokens, ...(req.temperature !== undefined ? { temperature: req.temperature } : {}), ...(req.topP !== undefined ? { topP: req.topP } : {}) },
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
