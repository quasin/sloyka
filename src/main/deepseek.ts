import { t, type UiLang } from '../shared/i18n';

export interface DeepSeekConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface ChatRequest extends DeepSeekConfig {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
  timeoutMs?: number;
  retries?: number;
  fetchImpl?: typeof fetch;
  lang?: UiLang;
}

export class DeepSeekError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'DeepSeekError';
    this.status = status;
  }
}

export function chatEndpoint(baseUrl: string): string {
  const trimmed = (baseUrl || 'https://api.deepseek.com').trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

export function balanceEndpoint(baseUrl: string): string {
  const trimmed = (baseUrl || 'https://api.deepseek.com')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '');
  return `${trimmed}/user/balance`;
}

interface ChatCompletionResponse {
  choices?: { message?: { content?: string }; finish_reason?: string }[];
  error?: { message?: string };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function errorMessageForStatus(status: number, detail: string, lang: UiLang = 'en'): string {
  switch (status) {
    case 400:
      return t(lang, 'err.400', { detail });
    case 401:
      return t(lang, 'err.401');
    case 402:
      return t(lang, 'err.402');
    case 422:
      return t(lang, 'err.422', { detail });
    case 429:
      return t(lang, 'err.429');
    case 500:
    case 502:
    case 503:
    case 504:
      return t(lang, 'err.5xx', { status });
    default:
      return t(lang, 'err.other', { status, detail });
  }
}

/** Call DeepSeek's OpenAI-compatible chat completions endpoint and return the message text. */
export async function deepseekChat(req: ChatRequest): Promise<string> {
  const lang: UiLang = req.lang ?? 'en';
  if (!req.apiKey) throw new DeepSeekError(t(lang, 'err.noKey'));
  if (!req.model) throw new DeepSeekError(t(lang, 'err.noModel'));

  const doFetch = req.fetchImpl ?? fetch;
  const maxAttempts = 1 + Math.max(0, req.retries ?? 2);
  const body: Record<string, unknown> = {
    model: req.model,
    messages: [
      { role: 'system', content: req.system },
      { role: 'user', content: req.user },
    ],
    temperature: req.temperature ?? 0.3,
    max_tokens: req.maxTokens ?? 1200,
    stream: false,
  };
  if (req.json) body.response_format = { type: 'json_object' };

  let lastError: DeepSeekError | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res: Response;
    try {
      res = await doFetch(chatEndpoint(req.baseUrl), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${req.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(req.timeoutMs ?? 60000),
      });
    } catch (err) {
      const e = err as Error;
      const msg =
        e.name === 'TimeoutError' || e.name === 'AbortError'
          ? t(lang, 'err.timeout')
          : t(lang, 'err.network', { message: e.message });
      lastError = new DeepSeekError(msg);
      if (attempt < maxAttempts) {
        await sleep(500 * attempt);
        continue;
      }
      throw lastError;
    }

    const raw = await res.text();
    if (!res.ok) {
      let detail = '';
      try {
        const parsed = JSON.parse(raw) as ChatCompletionResponse;
        detail = parsed.error?.message ?? '';
      } catch {
        detail = raw.slice(0, 200);
      }
      const retryable = res.status === 429 || res.status >= 500;
      lastError = new DeepSeekError(errorMessageForStatus(res.status, detail, lang), res.status);
      if (retryable && attempt < maxAttempts) {
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 5000) : 1000 * attempt);
        continue;
      }
      throw lastError;
    }

    let data: ChatCompletionResponse;
    try {
      data = JSON.parse(raw) as ChatCompletionResponse;
    } catch {
      throw new DeepSeekError(t(lang, 'err.badJson'));
    }
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new DeepSeekError(t(lang, 'err.empty'));
    }
    return content;
  }
  throw lastError ?? new DeepSeekError(t(lang, 'err.requestFailed'));
}

/** Parse JSON from a model response, tolerating markdown fences and leading/trailing prose. */
export function parseJsonLoose<T = unknown>(text: string, lang: UiLang = 'en'): T {
  let cleaned = (text ?? '').trim();
  const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) cleaned = fence[1].trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    /* fall through to bracket extraction */
  }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    } catch {
      /* fall through */
    }
  }
  throw new DeepSeekError(t(lang, 'err.unparseable'));
}
