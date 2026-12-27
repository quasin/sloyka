/**
 * Full-article extraction through the hosted 2Captcha MCP server (browser tools)
 * and conversion of the rendered DOM into a single self-contained HTML file:
 * external stylesheets become <style> blocks, CSS url() assets and <img> sources
 * become data: URLs, and scripts are stripped so the saved file is static and safe.
 */

export const DEFAULT_MCP_ENDPOINT = 'https://mcp.2captcha.com/mcp?groups=parsing,batch,captcha,browser_full';

export class FullTextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FullTextError';
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface FullTextOptions {
  fetchImpl?: FetchLike;
  endpoint?: string;
  timeoutMs?: number;
  resourceTimeoutMs?: number;
}

export interface InlineOptions {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  maxResourceBytes?: number;
  maxTotalBytes?: number;
}

export interface InlineStats {
  images: number;
  inlineImages: number;
  stylesheets: number;
  inlineStylesheets: number;
  bytes: number;
}

export interface SingleFileResult {
  html: string;
  finalUrl: string;
  stats: InlineStats;
}

interface McpJsonRpcResponse {
  jsonrpc?: string;
  id?: number;
  result?: {
    content?: Array<{ type?: string; text?: string }>;
    isError?: boolean;
  };
  error?: { code?: number; message?: string };
}

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CSP_META =
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob: https: http:; style-src \'unsafe-inline\' data:; font-src data: https: http:; media-src data: https: http:;">';

function summarize(text: string, max = 400): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max) + '…' : clean;
}

function parseMcpBody(raw: string): McpJsonRpcResponse | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed) as McpJsonRpcResponse | McpJsonRpcResponse[];
    if (Array.isArray(parsed)) {
      return parsed.find((item) => item && item.id !== undefined) ?? parsed[parsed.length - 1] ?? null;
    }
    return parsed;
  }
  // Streamable HTTP can answer as Server-Sent Events.
  let last: McpJsonRpcResponse | null = null;
  for (const line of trimmed.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') continue;
    try {
      const parsed = JSON.parse(data) as McpJsonRpcResponse | McpJsonRpcResponse[];
      if (Array.isArray(parsed)) {
        last = parsed.find((item) => item && item.id !== undefined) ?? parsed[parsed.length - 1] ?? last;
      } else {
        last = parsed;
      }
    } catch {
      /* ignore malformed SSE chunks */
    }
  }
  return last;
}

class McpClient {
  private nextId = 1;
  private sessionId: string | null = null;

  constructor(
    private readonly endpoint: string,
    private readonly apiKey: string,
    private readonly fetchImpl: FetchLike,
  ) {}

  private async post(payload: unknown, timeoutMs: number): Promise<Response> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${this.apiKey}`,
    };
    if (this.sessionId) headers['mcp-session-id'] = this.sessionId;
    const res = await this.fetchImpl(this.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const sid = res.headers.get('mcp-session-id');
    if (sid) this.sessionId = sid;
    return res;
  }

  private async request(method: string, params: Record<string, unknown>, timeoutMs: number): Promise<McpJsonRpcResponse> {
    const id = this.nextId++;
    let res: Response;
    try {
      res = await this.post({ jsonrpc: '2.0', id, method, params }, timeoutMs);
    } catch (err) {
      const msg = (err as Error).message || 'network error';
      throw new FullTextError(`2Captcha MCP request failed: ${msg}`);
    }
    const raw = await res.text();
    if (!res.ok) {
      throw new FullTextError(`2Captcha MCP HTTP ${res.status}: ${summarize(raw)}`);
    }
    let msg: McpJsonRpcResponse | null;
    try {
      msg = parseMcpBody(raw);
    } catch {
      throw new FullTextError('2Captcha MCP returned an invalid JSON response');
    }
    if (!msg) throw new FullTextError('2Captcha MCP returned an empty response');
    if (msg.error) throw new FullTextError(msg.error.message || '2Captcha MCP request failed');
    return msg;
  }

  async initialize(): Promise<void> {
    await this.request(
      'initialize',
      {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'sloyka', version: '0.1' },
      },
      30000,
    );
    try {
      const res = await this.post({ jsonrpc: '2.0', method: 'notifications/initialized' }, 15000);
      await res.text();
    } catch {
      /* notification errors are non-fatal */
    }
  }

  async callTool(name: string, args: Record<string, unknown>, timeoutMs: number): Promise<string> {
    const msg = await this.request('tools/call', { name, arguments: args }, timeoutMs);
    const content = msg.result?.content;
    let text = '';
    if (Array.isArray(content)) {
      for (const part of content) {
        if (part && typeof part.text === 'string') text += part.text;
      }
    }
    if (msg.result?.isError) {
      throw new FullTextError(text ? summarize(text) : `2Captcha MCP tool ${name} failed`);
    }
    return text;
  }
}

function parseLooseObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Fetch a rendered page through 2Captcha MCP and return one self-contained HTML file. */
export async function fetchFullTextSingleHtml(
  url: string,
  apiKey: string,
  options: FullTextOptions = {},
): Promise<SingleFileResult> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new FullTextError('Article URL is invalid');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new FullTextError('Only http(s) article URLs are supported');
  }
  const key = apiKey.trim();
  if (!key) throw new FullTextError('No 2Captcha MCP key configured');

  const endpoint = options.endpoint || process.env.SLOYKA_MCP_URL || DEFAULT_MCP_ENDPOINT;
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? 120_000;
  const client = new McpClient(endpoint, key, fetchImpl);
  await client.initialize();

  let finalUrl = parsed.toString();
  const navText = await client.callTool(
    'browser_navigate',
    { url: parsed.toString(), wait_until: 'load', timeout_ms: Math.min(timeoutMs, 60_000) },
    timeoutMs + 30_000,
  );
  const navInfo = parseLooseObject(navText);
  if (navInfo) {
    if (typeof navInfo.url === 'string' && navInfo.url) finalUrl = navInfo.url;
    if (navInfo.blocked === true) {
      const title = typeof navInfo.title === 'string' && navInfo.title ? ` (${navInfo.title})` : '';
      throw new FullTextError(`The page is blocked or requires a CAPTCHA${title}`);
    }
  }

  // Trigger lazy images/content; a failed scroll is not fatal.
  try {
    await client.callTool('browser_scroll', { settle_ms: 1500 }, 60_000);
  } catch {
    /* ignore */
  }

  const html = (await client.callTool('browser_get_html', { wait_for_content: true, timeout_ms: 15_000 }, timeoutMs + 30_000)).trim();
  if (!html || html.length < 80) {
    throw new FullTextError('2Captcha MCP returned an empty page');
  }

  const inlined = await inlineHtml(html, finalUrl, {
    fetchImpl,
    timeoutMs: options.resourceTimeoutMs,
  });
  return { html: inlined.html, finalUrl, stats: inlined.stats };
}

// ---------------------------------------------------------------------------
// Single-file HTML conversion
// ---------------------------------------------------------------------------

function decodeBasicEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function resolveUrl(raw: string | undefined, baseUrl: string): string | null {
  if (!raw) return null;
  const value = decodeBasicEntities(raw.trim());
  if (!value || /^(data:|blob:|about:|javascript:|mailto:|tel:|#)/i.test(value)) return null;
  try {
    const url = new URL(value, baseUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

function getAttr(tag: string, name: string): string | undefined {
  const re = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = tag.match(re);
  if (!match) return undefined;
  return match[1] ?? match[2] ?? match[3];
}

function setAttr(tag: string, name: string, value: string): string {
  const re = new RegExp(`(\\s${name}\\s*=\\s*)(?:"[^"]*"|'[^']*'|[^\\s>]+)`, 'i');
  if (re.test(tag)) return tag.replace(re, (_match, prefix: string) => `${prefix}"${escapeAttr(value)}"`);
  const closing = tag.endsWith('/>') ? tag.lastIndexOf('/>') : tag.lastIndexOf('>');
  if (closing < 0) return tag;
  return tag.slice(0, closing) + ` ${name}="${escapeAttr(value)}"` + tag.slice(closing);
}

function removeAttr(tag: string, name: string): string {
  const re = new RegExp(`\\s${name}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)`, 'i');
  return tag.replace(re, '');
}

function mimeFromUrl(url: string): string | null {
  let pathname: string;
  try {
    pathname = new URL(url).pathname.toLowerCase();
  } catch {
    pathname = url.toLowerCase();
  }
  const ext = pathname.includes('.') ? pathname.slice(pathname.lastIndexOf('.') + 1) : '';
  const map: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    otf: 'font/otf',
    eot: 'application/vnd.ms-fontobject',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mp3: 'audio/mpeg',
    ogg: 'audio/ogg',
    wav: 'audio/wav',
    css: 'text/css',
  };
  return map[ext] ?? null;
}

function chooseMime(contentType: string, url: string): string {
  const clean = contentType.split(';')[0].trim().toLowerCase();
  if (clean && clean !== 'application/octet-stream' && clean !== 'binary/octet-stream') return clean;
  return mimeFromUrl(url) ?? clean ?? 'application/octet-stream';
}

class ResourceCache {
  private readonly dataPromises = new Map<string, Promise<string | null>>();
  private readonly textPromises = new Map<string, Promise<string | null>>();
  private totalBytes = 0;
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(
    private readonly fetchImpl: FetchLike,
    private readonly pageUrl: string,
    private readonly timeoutMs: number,
    private readonly maxResourceBytes: number,
    private readonly maxTotalBytes: number,
    private readonly maxConcurrency = 6,
  ) {}

  private async acquire(): Promise<void> {
    if (this.active < this.maxConcurrency) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.queue.push(resolve));
  }

  private release(): void {
    const next = this.queue.shift();
    if (next) next();
    else this.active--;
  }

  private async fetchResource(
    url: string,
    kind: 'binary' | 'text',
  ): Promise<{ bytes: Uint8Array; contentType: string } | null> {
    await this.acquire();
    try {
      const res = await this.fetchImpl(url, {
        headers: {
          'user-agent': BROWSER_UA,
          accept: kind === 'text' ? 'text/css,text/plain,*/*' : 'image/avif,image/webp,image/png,image/svg+xml,image/*,*/*;q=0.8',
          referer: this.pageUrl,
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) return null;
      const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (contentType === 'text/html' || contentType === 'application/xhtml+xml') return null;
      if (kind === 'text' && contentType && !contentType.startsWith('text/') && !contentType.includes('css')) return null;
      const declared = Number(res.headers.get('content-length') || 0);
      if (declared > this.maxResourceBytes) return null;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > this.maxResourceBytes) return null;
      if (this.totalBytes + bytes.byteLength > this.maxTotalBytes) return null;
      this.totalBytes += bytes.byteLength;
      return { bytes, contentType };
    } catch {
      return null;
    } finally {
      this.release();
    }
  }

  dataUrl(url: string): Promise<string | null> {
    const cached = this.dataPromises.get(url);
    if (cached) return cached;
    const promise = (async () => {
      const got = await this.fetchResource(url, 'binary');
      if (!got) return null;
      const mime = chooseMime(got.contentType, url);
      return `data:${mime};base64,${Buffer.from(got.bytes).toString('base64')}`;
    })();
    this.dataPromises.set(url, promise);
    return promise;
  }

  text(url: string): Promise<string | null> {
    const cached = this.textPromises.get(url);
    if (cached) return cached;
    const promise = (async () => {
      const got = await this.fetchResource(url, 'text');
      if (!got) return null;
      return new TextDecoder('utf-8').decode(got.bytes);
    })();
    this.textPromises.set(url, promise);
    return promise;
  }
}

async function replaceAsync(
  input: string,
  re: RegExp,
  replacer: (...args: any[]) => Promise<string>,
): Promise<string> {
  const matches: Array<{ index: number; length: number; args: any[] }> = [];
  re.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(input)) !== null) {
    matches.push({ index: match.index, length: match[0].length, args: [...match] });
    if (match[0].length === 0) re.lastIndex++;
  }
  if (matches.length === 0) return input;
  const replacements = await Promise.all(matches.map((item) => replacer(...item.args)));
  let out = '';
  let last = 0;
  matches.forEach((item, i) => {
    out += input.slice(last, item.index) + replacements[i];
    last = item.index + item.length;
  });
  return out + input.slice(last);
}

async function inlineCss(css: string, baseUrl: string, cache: ResourceCache, depth: number): Promise<string> {
  let out = css;
  if (depth < 3) {
    out = await replaceAsync(
      out,
      /@import\s+(?:url\(\s*(['"]?)([^'")\s]+)\1\s*\)|(['"])([^'"]+)\3)\s*[^;]*;/gi,
      async (_match, _q1, url1: string | undefined, _q2, url2: string | undefined) => {
        const resolved = resolveUrl(url1 ?? url2, baseUrl);
        if (!resolved) return '';
        const imported = await cache.text(resolved);
        if (imported == null) return '';
        return inlineCss(imported, resolved, cache, depth + 1);
      },
    );
  }
  out = await replaceAsync(
    out,
    /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
    async (match, _quote, rawUrl: string) => {
      const resolved = resolveUrl(rawUrl, baseUrl);
      if (!resolved) return match;
      const data = await cache.dataUrl(resolved);
      return data ? `url("${data}")` : match;
    },
  );
  return out;
}

/** Convert rendered HTML into one static HTML document with inline CSS and data: images. */
export async function inlineHtml(
  html: string,
  baseUrl: string,
  options: InlineOptions = {},
): Promise<{ html: string; stats: InlineStats }> {
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const cache = new ResourceCache(
    fetchImpl,
    baseUrl,
    options.timeoutMs ?? 15_000,
    options.maxResourceBytes ?? 10 * 1024 * 1024,
    options.maxTotalBytes ?? 96 * 1024 * 1024,
  );
  const stats: InlineStats = { images: 0, inlineImages: 0, stylesheets: 0, inlineStylesheets: 0, bytes: 0 };
  let out = html;

  // Static, script-free single file.
  out = out.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
  out = out.replace(/<script\b[^>]*\/>/gi, '');
  out = out.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript\s*>/gi, '');
  out = out.replace(/<meta\b[^>]*http-equiv\s*=\s*['"]?(?:content-security-policy|refresh)['"]?[^>]*>/gi, '');
  out = out.replace(/<base\b[^>]*>/gi, '');
  out = out.replace(/<source\b[^>]*\bsrcset\s*=[^>]*>/gi, '');

  // <link rel="stylesheet"> -> inline <style>
  out = await replaceAsync(out, /<link\b[^>]*>/gi, async (tag: string) => {
    const rel = (getAttr(tag, 'rel') || '').toLowerCase();
    const href = getAttr(tag, 'href');
    if (!href || !rel.split(/\s+/).includes('stylesheet')) return '';
    stats.stylesheets++;
    const resolved = resolveUrl(href, baseUrl);
    if (!resolved) return '';
    const css = await cache.text(resolved);
    if (css == null) return '';
    const inlined = await inlineCss(css, resolved, cache, 0);
    stats.inlineStylesheets++;
    const media = getAttr(tag, 'media');
    const mediaAttr = media ? ` media="${escapeAttr(media)}"` : '';
    return `<style${mediaAttr}>\n${inlined}\n</style>`;
  });

  // <style> blocks
  out = await replaceAsync(out, /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi, async (match: string, attrs?: string, css?: string) => {
    if (attrs === undefined && css === undefined) {
      const open = match.indexOf('>');
      attrs = open >= 0 ? match.slice(6, open) : '';
      css = '';
    }
    const inlined = await inlineCss(css ?? '', baseUrl, cache, 0);
    return `<style${attrs ?? ''}>${inlined}</style>`;
  });

  // inline style="..."
  out = await replaceAsync(out, /\sstyle\s*=\s*("([^"]*)"|'([^']*)')/gi, async (_match: string, _all: string, dq?: string, sq?: string) => {
    const inlined = await inlineCss(dq ?? sq ?? '', baseUrl, cache, 0);
    return ` style="${escapeAttr(inlined)}"`;
  });

  // <img> src / lazy src -> data: URL
  out = await replaceAsync(out, /<img\b[^>]*>/gi, async (tag: string) => {
    stats.images++;
    const src = getAttr(tag, 'src');
    const dataSrc =
      getAttr(tag, 'data-src') ||
      getAttr(tag, 'data-original') ||
      getAttr(tag, 'data-lazy-src') ||
      getAttr(tag, 'data-actualsrc');
    const ordered =
      dataSrc && (!src || src.trim().startsWith('data:')) ? [dataSrc, src] : [src, dataSrc];
    let data: string | null = null;
    for (const candidate of ordered) {
      if (!candidate) continue;
      const resolved = resolveUrl(candidate, baseUrl);
      if (!resolved) continue;
      const got = await cache.dataUrl(resolved);
      if (got) {
        data = got;
        break;
      }
    }
    if (!data) return tag;
    stats.inlineImages++;
    let updated = setAttr(tag, 'src', data);
    updated = removeAttr(updated, 'srcset');
    updated = removeAttr(updated, 'data-srcset');
    for (const attr of ['data-src', 'data-original', 'data-lazy-src', 'data-actualsrc']) {
      updated = removeAttr(updated, attr);
    }
    return updated;
  });

  // <video poster="...">
  out = await replaceAsync(out, /<video\b[^>]*>/gi, async (tag: string) => {
    const poster = getAttr(tag, 'poster');
    if (!poster) return tag;
    const resolved = resolveUrl(poster, baseUrl);
    if (!resolved) return tag;
    const data = await cache.dataUrl(resolved);
    if (!data) return tag;
    return setAttr(tag, 'poster', data);
  });

  const headInject = `<meta charset="utf-8"><base href="${escapeAttr(baseUrl)}">${CSP_META}`;
  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (match) => match + headInject);
  } else if (/<html\b[^>]*>/i.test(out)) {
    out = out.replace(/<html\b[^>]*>/i, (match) => `${match}<head>${headInject}</head>`);
  } else {
    out = `<head>${headInject}</head>${out}`;
  }
  if (!/^\s*<!doctype/i.test(out)) out = `<!DOCTYPE html>\n${out}`;

  stats.bytes = Buffer.byteLength(out, 'utf8');
  return { html: out, stats };
}
