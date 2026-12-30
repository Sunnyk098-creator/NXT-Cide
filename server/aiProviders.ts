import { GoogleGenAI } from '@google/genai';
import type { ProviderId } from './store.ts';
import { validateExternalAiUrl } from './security.ts';

export interface ProviderMeta {
  id: ProviderId;
  name: string;
  requiresBaseUrl: boolean;
  defaultBaseUrl: string;
  defaultModel: string;
  models: Array<{ id: string; label: string }>;
  notes: string;
}

export const PROVIDER_CATALOG: ProviderMeta[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    requiresBaseUrl: false,
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    defaultModel: '',
    models: [{ id: '', label: 'Fetch current models with your API key' }],
    notes: 'Uses the official @google/genai SDK Interactions API with stateless store: false.',
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    requiresBaseUrl: false,
    defaultBaseUrl: 'https://api.anthropic.com',
    defaultModel: '',
    models: [{ id: '', label: 'Fetch current models with your API key' }],
    notes: 'Calls Anthropic Messages API via authenticated backend proxy.',
  },
  {
    id: 'openai',
    name: 'OpenAI ChatGPT',
    requiresBaseUrl: false,
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: '',
    models: [{ id: '', label: 'Fetch current models with your API key' }],
    notes: 'Calls OpenAI Chat Completions API via authenticated backend proxy.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    requiresBaseUrl: false,
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: '',
    models: [{ id: '', label: 'Fetch current models with your API key' }],
    notes: 'Supports live model catalog refresh using your OpenRouter API key.',
  },
  {
    id: 'openai_compat',
    name: 'OpenAI-Compatible API',
    requiresBaseUrl: true,
    defaultBaseUrl: '',
    defaultModel: '',
    models: [{ id: '', label: 'Fetch models or enter a model ID manually' }],
    notes: 'Connect any HTTPS OpenAI-style /chat/completions provider (Together, Groq, Fireworks, etc.).',
  },
  {
    id: 'custom',
    name: 'Custom HTTPS Endpoint',
    requiresBaseUrl: true,
    defaultBaseUrl: '',
    defaultModel: '',
    models: [{ id: '', label: 'Enter the model ID manually' }],
    notes: 'Sends standard chat JSON to your own public HTTPS AI endpoint with Bearer auth.',
  },
];

export interface ChatMessageInput {
  role: 'user' | 'assistant';
  content: string;
}

export interface AdapterConfig {
  providerId: ProviderId;
  apiKey: string;
  model: string;
  baseUrl?: string;
  systemInstruction: string;
  messages: ChatMessageInput[];
  signal: AbortSignal;
}

function getSafeErrorText(err: unknown, apiKey: string): string {
  const raw = err instanceof Error ? err.message : String(err || 'Upstream AI request failed.');
  const redacted = apiKey && apiKey.length >= 6 ? raw.split(apiKey).join('[REDACTED]') : raw;
  return redacted.slice(0, 400);
}

function resolveBaseUrl(providerId: ProviderId, customBaseUrl?: string): string {
  const meta = PROVIDER_CATALOG.find((p) => p.id === providerId);
  if (providerId === 'openai_compat' || providerId === 'custom') {
    if (!customBaseUrl || !customBaseUrl.trim()) {
      throw new Error('A valid public HTTPS base URL is required for this provider.');
    }
    return validateExternalAiUrl(customBaseUrl);
  }
  if (customBaseUrl && customBaseUrl.trim()) {
    return validateExternalAiUrl(customBaseUrl);
  }
  return meta?.defaultBaseUrl || '';
}

/* ---------- Connection Test (Never fakes connected state) ---------- */

export async function testProviderConnection(params: {
  providerId: ProviderId;
  apiKey: string;
  model: string;
  baseUrl?: string;
  signal: AbortSignal;
}): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
  const { providerId, apiKey, model, baseUrl, signal } = params;
  if (!apiKey || apiKey.trim().length < 8) {
    return { ok: false, error: 'Please provide a valid API key.' };
  }
  if (!model?.trim()) {
    return { ok: false, error: 'Fetch the current model list and select a model ID first.' };
  }
  try {
    if (providerId === 'gemini') {
      const ai = new GoogleGenAI({
        apiKey: apiKey.trim(),
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const res = await ai.interactions.create({
        model,
        input: 'Reply with exactly OK',
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });
      const txt = (res.output_text || '').trim();
      return { ok: true, detail: `Verified Gemini (${model})${txt ? ` · replied "${txt.slice(0, 24)}"` : ''}` };
    }

    if (providerId === 'anthropic') {
      const url = `${resolveBaseUrl('anthropic', baseUrl)}/v1/messages`;
      const resp = await fetch(url, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey.trim(),
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 16,
          messages: [{ role: 'user', content: 'Reply with OK' }],
        }),
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        return { ok: false, error: `Anthropic ${resp.status}: ${getSafeErrorText(body || resp.statusText, apiKey)}` };
      }
      return { ok: true, detail: `Verified Anthropic (${model})` };
    }

    if (providerId === 'openai' || providerId === 'openrouter' || providerId === 'openai_compat') {
      const base = resolveBaseUrl(providerId, baseUrl);
      const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`,
      };
      if (providerId === 'openrouter') {
        headers['HTTP-Referer'] = process.env.APP_URL || 'https://nxt-code.local';
        headers['X-Title'] = 'NXT Code IDE';
      }
      const resp = await fetch(endpoint, {
        method: 'POST',
        signal,
        headers,
        body: JSON.stringify({
          model,
          max_tokens: 16,
          messages: [{ role: 'user', content: 'Reply with OK' }],
        }),
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        return { ok: false, error: `HTTP ${resp.status}: ${getSafeErrorText(body || resp.statusText, apiKey)}` };
      }
      return { ok: true, detail: `Verified ${providerId} (${model})` };
    }

    // Custom HTTPS endpoint
    const endpoint = resolveBaseUrl('custom', baseUrl);
    const resp = await fetch(endpoint, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: model || 'default',
        messages: [{ role: 'user', content: 'Reply with OK' }],
        stream: false,
      }),
    });
    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      return { ok: false, error: `Custom endpoint ${resp.status}: ${getSafeErrorText(body || resp.statusText, apiKey)}` };
    }
    return { ok: true, detail: 'Verified custom HTTPS endpoint.' };
  } catch (err) {
    return { ok: false, error: getSafeErrorText(err, apiKey) };
  }
}

/* ---------- Fetch Live Models (OpenRouter / OpenAI-compatible) ---------- */

export async function fetchProviderModels(params: {
  providerId: ProviderId;
  apiKey: string;
  baseUrl?: string;
  signal: AbortSignal;
}): Promise<Array<{ id: string; label: string }>> {
  const { providerId, apiKey, baseUrl, signal } = params;
  const meta = PROVIDER_CATALOG.find((p) => p.id === providerId);
  if (!apiKey?.trim()) throw new Error('An API key is required to fetch models.');
  if (providerId === 'custom') {
    return [{ id: '', label: 'Enter the model ID manually' }];
  }

  const base = resolveBaseUrl(providerId, baseUrl).replace(/\/+$/, '');
  let endpoint: string;
  const headers: Record<string, string> = {};

  if (providerId === 'gemini') {
    endpoint = `${base}/v1beta/models`;
    headers['x-goog-api-key'] = apiKey.trim();
  } else if (providerId === 'anthropic') {
    endpoint = `${base}/v1/models?limit=1000`;
    headers['x-api-key'] = apiKey.trim();
    headers['anthropic-version'] = '2023-06-01';
  } else {
    endpoint = `${base.replace(/\/chat\/completions$/i, '')}/models`;
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }

  const resp = await fetch(endpoint, { method: 'GET', signal, headers });
  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    throw new Error(`Could not load ${providerId} models (${resp.status}): ${getSafeErrorText(body || resp.statusText, apiKey)}`);
  }

  const data = await resp.json() as {
    data?: Array<{ id?: string; name?: string; display_name?: string }>;
    models?: Array<{ name?: string; displayName?: string; supportedGenerationMethods?: string[] }>;
  };
  const source = providerId === 'gemini'
    ? (Array.isArray(data.models) ? data.models : [])
    : (Array.isArray(data.data) ? data.data : []);

  const models = source.map((item) => {
    const rawId = String(('name' in item ? item.name : '') || ('id' in item ? item.id : '') || '').trim();
    const id = providerId === 'gemini' ? rawId.replace(/^models\//, '') : rawId;
    const label = String(('displayName' in item ? item.displayName : '') || ('display_name' in item ? item.display_name : '') || ('name' in item ? item.name : '') || id).replace(/^models\//, '');
    const supported = 'supportedGenerationMethods' in item ? item.supportedGenerationMethods : undefined;
    return { id, label: label || id, supported };
  }).filter((item) => item.id && (
    providerId !== 'gemini' ||
    !Array.isArray(item.supported) ||
    item.supported.includes('generateContent')
  ));

  return Array.from(new Map(models.map((item) => [item.id, { id: item.id, label: item.label }])).values())
    .slice(0, 300)
    .sort((a, b) => a.label.localeCompare(b.label));
}

/* ---------- Streaming Chat Adapter ---------- */

export async function streamChatCompletion(
  cfg: AdapterConfig,
  onDelta: (textChunk: string) => void
): Promise<string> {
  const { providerId, apiKey, model, baseUrl, systemInstruction, messages, signal } = cfg;
  if (!model?.trim()) throw new Error('Select a model ID from the provider catalogue before sending a request.');
  let fullText = '';
  const emit = (chunk: string) => {
    if (!chunk) return;
    fullText += chunk;
    onDelta(chunk);
  };

  if (providerId === 'gemini') {
    const ai = new GoogleGenAI({
      apiKey: apiKey.trim(),
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const transcriptInput = messages.map((m) => ({
      type: m.role === 'user' ? ('user_input' as const) : ('model_output' as const),
      content: [{ type: 'text' as const, text: m.content }],
    }));
    const stream = await ai.interactions.create({
      model,
      input: transcriptInput,
      system_instruction: systemInstruction,
      stream: true,
      store: false,
    });
    for await (const event of stream) {
      if (signal.aborted) break;
      if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
        emit(event.delta.text);
      }
    }
    return fullText;
  }

  if (providerId === 'anthropic') {
    const url = `${resolveBaseUrl('anthropic', baseUrl)}/v1/messages`;
    const resp = await fetch(url, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey.trim(),
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        stream: true,
        system: systemInstruction,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
      }),
    });
    if (!resp.ok || !resp.body) {
      const body = await resp.text().catch(() => '');
      throw new Error(`Anthropic ${resp.status}: ${getSafeErrorText(body || resp.statusText, apiKey)}`);
    }
    await consumeSseStream(resp.body, signal, (dataLine) => {
      if (dataLine === '[DONE]') return;
      try {
        const parsed = JSON.parse(dataLine) as {
          type?: string;
          delta?: { type?: string; text?: string };
        };
        if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
          emit(parsed.delta.text);
        }
      } catch {
        // Ignore non-JSON keepalive
      }
    });
    return fullText;
  }

  // OpenAI, OpenRouter, OpenAI-Compatible, or Custom
  const base = resolveBaseUrl(providerId, baseUrl);
  const endpoint =
    providerId === 'custom'
      ? base
      : base.endsWith('/chat/completions')
      ? base
      : `${base}/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey.trim()}`,
  };
  if (providerId === 'openrouter') {
    headers['HTTP-Referer'] = process.env.APP_URL || 'https://nxt-code.local';
    headers['X-Title'] = 'NXT Code IDE';
  }
  const resp = await fetch(endpoint, {
    method: 'POST',
    signal,
    headers,
    body: JSON.stringify({
      model,
      stream: true,
      messages: [
        { role: 'system', content: systemInstruction },
        ...messages.map((m) => ({ role: m.role, content: m.content })),
      ],
    }),
  });
  if (!resp.ok || !resp.body) {
    const body = await resp.text().catch(() => '');
    throw new Error(`Upstream ${resp.status}: ${getSafeErrorText(body || resp.statusText, apiKey)}`);
  }

  const contentType = resp.headers.get('content-type') || '';
  if (contentType.includes('text/event-stream')) {
    await consumeSseStream(resp.body, signal, (dataLine) => {
      if (dataLine === '[DONE]') return;
      try {
        const parsed = JSON.parse(dataLine) as {
          choices?: Array<{ delta?: { content?: string }; text?: string }>;
          output_text?: string;
          text?: string;
        };
        const chunk =
          parsed.choices?.[0]?.delta?.content ??
          parsed.choices?.[0]?.text ??
          parsed.output_text ??
          parsed.text ??
          '';
        if (chunk) emit(chunk);
      } catch {
        // Ignore partial frames
      }
    });
  } else {
    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      output_text?: string;
      text?: string;
      content?: string;
    };
    const txt = data.choices?.[0]?.message?.content ?? data.output_text ?? data.text ?? data.content ?? '';
    emit(txt);
  }
  return fullText;
}

/* ---------- Surgical Non-Streaming Patch Request ---------- */

export async function generateSurgicalText(cfg: AdapterConfig): Promise<string> {
  const { providerId, apiKey, model, baseUrl, systemInstruction, messages, signal } = cfg;
  if (!model?.trim()) throw new Error('Select a model ID from the provider catalogue before requesting a code fix.');

  if (providerId === 'gemini') {
    const ai = new GoogleGenAI({
      apiKey: apiKey.trim(),
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const res = await ai.interactions.create({
      model,
      input: messages[messages.length - 1]?.content || '',
      system_instruction: systemInstruction,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            confident: { type: 'boolean' },
            explanation: { type: 'string' },
            startLine: { type: 'integer' },
            endLine: { type: 'integer' },
            originalSnippet: { type: 'string' },
            replacementSnippet: { type: 'string' },
          },
          required: ['confident', 'explanation', 'startLine', 'endLine', 'originalSnippet', 'replacementSnippet'],
        },
      },
      store: false,
    });
    return (res.output_text || '').trim();
  }

  let acc = '';
  await streamChatCompletion({ ...cfg, signal }, (chunk) => {
    acc += chunk;
  });
  return acc.trim();
}

async function consumeSseStream(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  onData: (dataLine: string) => void
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('data:')) {
          onData(line.slice(5).trim());
        }
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore already closed stream
    }
  }
}
