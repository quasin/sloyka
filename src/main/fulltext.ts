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
  initTimeoutMs?: number;
  initRetries?: number;
  retryDelayMs?: number;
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

const CLEAN_STYLE =
  '<style id="sloyka-clean">' +
  '#cookieConsent,[id*="cookie" i],[class*="cookie-consent" i],[class*="cookie-banner" i],[class*="cookie-notice" i],' +
  '#onetrust-consent-sdk,#didomi-host,.qc-cmp2-container,.cc-window,.cc-banner,' +
  '[id*="gdpr" i],[class*="gdpr-banner" i],[class*="popup" i],[class*="lightbox" i],' +
  '[id*="adfox" i],[class*="ad-zone" i],[class*="ad-slot" i],.adsbygoogle' +
  '{display:none !important;visibility:hidden !important}' +
  '</style>';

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

// The hosted 2Captcha MCP server sleeps when idle: its first request after a
// pause can take over a minute (and its origin occasionally answers a
// transient Cloudflare 5xx). Give the initialize handshake a long timeout and
// retry it on transient failures instead of failing the whole article fetch.
const MCP_INIT_TIMEOUT_MS = 120_000;
const MCP_INIT_RETRIES = 1;
const MCP_INIT_RETRY_DELAY_MS = 2_000;

class McpTransientError extends FullTextError {}

interface McpClientOptions {
  initTimeoutMs: number;
  initRetries: number;
  retryDelayMs: number;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

class McpClient {
  private nextId = 1;
  private sessionId: string | null = null;

  constructor(
    private readonly endpoint: string,
    private readonly apiKey: string,
    private readonly fetchImpl: FetchLike,
    private readonly options: McpClientOptions,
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
      throw new McpTransientError(`2Captcha MCP request failed: ${msg}`);
    }
    let raw: string;
    try {
      raw = await res.text();
    } catch (err) {
      const msg = (err as Error).message || 'network error';
      throw new McpTransientError(`2Captcha MCP response failed: ${msg}`);
    }
    if (!res.ok) {
      const message = `2Captcha MCP HTTP ${res.status}: ${summarize(raw)}`;
      if (res.status >= 500 || res.status === 429 || res.status === 408) {
        throw new McpTransientError(message);
      }
      throw new FullTextError(message);
    }
    let msg: McpJsonRpcResponse | null;
    try {
      msg = parseMcpBody(raw);
    } catch {
      throw new FullTextError('2Captcha MCP returned an invalid JSON response');
    }
    if (!msg) throw new McpTransientError('2Captcha MCP returned an empty response');
    if (msg.error) throw new FullTextError(msg.error.message || '2Captcha MCP request failed');
    return msg;
  }

  async initialize(): Promise<void> {
    const retries = Math.max(0, Math.floor(this.options.initRetries));
    for (let attempt = 0; ; attempt++) {
      this.sessionId = null;
      try {
        await this.request(
          'initialize',
          {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'sloyka', version: '0.1' },
          },
          this.options.initTimeoutMs,
        );
        break;
      } catch (err) {
        if (!(err instanceof McpTransientError) || attempt >= retries) throw err;
        await delay(this.options.retryDelayMs * (attempt + 1));
      }
    }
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
  const client = new McpClient(endpoint, key, fetchImpl, {
    initTimeoutMs: options.initTimeoutMs ?? MCP_INIT_TIMEOUT_MS,
    initRetries: options.initRetries ?? MCP_INIT_RETRIES,
    retryDelayMs: options.retryDelayMs ?? MCP_INIT_RETRY_DELAY_MS,
  });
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
// Lightweight HTML tree: builds a static DOM-like tree from rendered HTML so
// popups, cookie banners and ad containers can be removed as whole elements
// (instead of fragile regexes) and translated text can be put back in place.
// ---------------------------------------------------------------------------

type HtmlNodeType = 'root' | 'element' | 'text' | 'comment' | 'raw';

interface HtmlNode {
  type: HtmlNodeType;
  name?: string;
  rawOpen?: string;
  selfClosing?: boolean;
  text?: string;
  children: HtmlNode[];
}

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title']);

function findTagEnd(html: string, from: number): number {
  let quote = '';
  for (let i = from; i < html.length; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

function parseHtmlTree(html: string): HtmlNode {
  const root: HtmlNode = { type: 'root', children: [] };
  const stack: HtmlNode[] = [root];
  const pushText = (text: string): void => {
    if (!text) return;
    const parent = stack[stack.length - 1];
    const last = parent.children[parent.children.length - 1];
    if (last && last.type === 'text') last.text = (last.text ?? '') + text;
    else parent.children.push({ type: 'text', text, children: [] });
  };

  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      pushText(html.slice(i));
      break;
    }
    if (lt > i) pushText(html.slice(i, lt));
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      if (end < 0) {
        pushText(html.slice(lt));
        break;
      }
      stack[stack.length - 1].children.push({ type: 'comment', text: html.slice(lt + 4, end), children: [] });
      i = end + 3;
      continue;
    }
    if (html.startsWith('<![CDATA[', lt)) {
      const end = html.indexOf(']]>', lt + 9);
      if (end < 0) {
        pushText(html.slice(lt));
        break;
      }
      pushText(html.slice(lt + 9, end));
      i = end + 3;
      continue;
    }
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const end = findTagEnd(html, lt + 2);
      if (end < 0) {
        pushText(html.slice(lt));
        break;
      }
      stack[stack.length - 1].children.push({ type: 'raw', text: html.slice(lt, end + 1), children: [] });
      i = end + 1;
      continue;
    }
    if (html[lt + 1] === '/') {
      const end = findTagEnd(html, lt + 2);
      if (end < 0) {
        pushText(html.slice(lt));
        break;
      }
      const match = /^<\/\s*([a-zA-Z][^\s/>]*)/.exec(html.slice(lt, end + 1));
      const name = (match?.[1] ?? '').toLowerCase();
      if (name) {
        for (let s = stack.length - 1; s >= 1; s--) {
          if (stack[s].name === name) {
            stack.length = s;
            break;
          }
        }
      }
      i = end + 1;
      continue;
    }
    const end = findTagEnd(html, lt + 1);
    if (end < 0) {
      pushText(html.slice(lt));
      break;
    }
    const rawOpen = html.slice(lt, end + 1);
    const match = /^<\s*([a-zA-Z][^\s/>]*)/.exec(rawOpen);
    if (!match) {
      pushText('<');
      i = lt + 1;
      continue;
    }
    const name = match[1].toLowerCase();
    const selfClosing = /\/\s*>$/.test(rawOpen) || VOID_TAGS.has(name);
    const node: HtmlNode = { type: 'element', name, rawOpen, selfClosing, children: [] };
    stack[stack.length - 1].children.push(node);
    i = end + 1;
    if (selfClosing) continue;
    if (RAW_TEXT_TAGS.has(name)) {
      const rest = html.slice(i);
      const closeMatch = new RegExp(`</${name}\\s*>`, 'i').exec(rest);
      if (closeMatch) {
        const content = rest.slice(0, closeMatch.index);
        if (content) node.children.push({ type: 'raw', text: content, children: [] });
        i += closeMatch.index + closeMatch[0].length;
      } else {
        if (rest) node.children.push({ type: 'raw', text: rest, children: [] });
        i = html.length;
      }
    } else {
      stack.push(node);
    }
  }
  return root;
}

function serializeHtmlTree(node: HtmlNode): string {
  if (node.type === 'root') return node.children.map(serializeHtmlTree).join('');
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'comment') return `<!--${node.text ?? ''}-->`;
  if (node.type === 'raw') return node.text ?? '';
  const open = node.rawOpen ?? `<${node.name}>`;
  if (node.selfClosing || (node.name && VOID_TAGS.has(node.name))) return open;
  return `${open}${node.children.map(serializeHtmlTree).join('')}</${node.name}>`;
}

function decodeHtmlEntities(input: string): string {
  const named: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    ndash: '–',
    mdash: '—',
    hellip: '…',
    laquo: '«',
    raquo: '»',
    rsquo: '’',
    lsquo: '‘',
    ldquo: '“',
    rdquo: '”',
    copy: '©',
    reg: '®',
    trade: '™',
  };
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-z][a-z0-9]+);/gi, (m, name: string) => named[name.toLowerCase()] ?? m);
}

function parseTagAttributes(rawOpen: string | undefined): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (!rawOpen) return attrs;
  const inner = rawOpen.replace(/^<\s*[^\s/>]+/, '').replace(/\/?\s*>$/, '');
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(inner)) !== null) {
    attrs[match[1].toLowerCase()] = decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

function nodePlainText(node: HtmlNode): string {
  if (node.type === 'text' || node.type === 'raw') {
    return node.type === 'raw' ? '' : decodeHtmlEntities(node.text ?? '');
  }
  if (node.type === 'comment') return '';
  if (node.type === 'element' && (node.name === 'script' || node.name === 'style' || node.name === 'noscript')) {
    return '';
  }
  return node.children.map(nodePlainText).join(' ');
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function normalizeSpace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function hasCyrillicMajority(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return false;
  const cyrillic = letters.filter((ch) => /[\u0400-\u04FF]/.test(ch)).length;
  return cyrillic / letters.length >= 0.3;
}

function computeVisibleTextLengths(root: HtmlNode, cap = 6000): Map<HtmlNode, number> {
  const lengths = new Map<HtmlNode, number>();
  const visit = (node: HtmlNode): number => {
    if (node.type === 'text') {
      const len = (node.text ?? '').length;
      lengths.set(node, len);
      return len;
    }
    if (node.type === 'comment' || node.type === 'raw') {
      lengths.set(node, 0);
      return 0;
    }
    if (node.type === 'element' && (node.name === 'script' || node.name === 'style' || node.name === 'noscript')) {
      lengths.set(node, 0);
      return 0;
    }
    let total = 0;
    for (const child of node.children) {
      const childLen = visit(child);
      if (total < cap) total = Math.min(cap, total + childLen);
    }
    lengths.set(node, total);
    return total;
  };
  visit(root);
  return lengths;
}

function findContentRoot(root: HtmlNode, lengths: Map<HtmlNode, number>): HtmlNode | null {
  const preferred: HtmlNode[] = [];
  const candidates: HtmlNode[] = [];
  const visit = (node: HtmlNode): void => {
    if (node.type !== 'element') {
      for (const child of node.children) visit(child);
      return;
    }
    const attrs = parseTagAttributes(node.rawOpen);
    const itemprop = (attrs.itemprop ?? '').toLowerCase();
    if (
      node.name === 'article' ||
      node.name === 'main' ||
      attrs.role === 'main' ||
      itemprop.includes('articlebody')
    ) {
      preferred.push(node);
    }
    if (['article', 'main', 'section', 'div', 'body'].includes(node.name ?? '')) candidates.push(node);
    for (const child of node.children) visit(child);
  };
  visit(root);
  let best: HtmlNode | null = null;
  let bestScore = 0;
  for (const node of preferred) {
    const score = lengths.get(node) ?? 0;
    if (score > bestScore) {
      best = node;
      bestScore = score;
    }
  }
  if (best && bestScore >= 120) return best;
  for (const node of candidates) {
    const score = lengths.get(node) ?? 0;
    if (score > bestScore) {
      best = node;
      bestScore = score;
    }
  }
  return best;
}

const COOKIE_ATTR_RE =
  /(?:^|[^a-z0-9])(cookie|cookies|cookieconsent|cookiebanner|cookie-bar|cookie-notice|cookie-notification|cookie-law|cookie-law-info|cookielaw|cookie-policy-notice|consent|consent-banner|gdpr|gdpr-banner|ccpa|cmp|cmp-container|didomi|onetrust|onetrust-consent-sdk|cookiebot|cybotcookiebotdialog|usercentrics|quantcast|qc-cmp2-container|truste|osano|iubenda|klaro|borlabs|sp-message-container|cc-window|cc-banner|litecookie|moove_gdpr)(?:$|[^a-z0-9])/i;

const POPUP_ATTR_RE =
  /(?:^|[^a-z0-9])(popup|pop-up|popupelement|modal|modalbox|modal-backdrop|overlay|lightbox|interstitial|dialog|alertdialog|paywall|regwall|subscribe-popup|newsletter-popup|notification|push-notification|pushprompt|social-popup|age-gate)(?:$|[^a-z0-9])/i;

const AD_ATTR_RE =
  /(?:^|[^a-z0-9])(ad|ads|adv|advert|adverts|advertisement|advertising|adfox|adfox[_-]?[a-z0-9]+|adriver|adsbygoogle|adsense|adslot|ad[_-]?slot|adzone|ad[_-]?zone|admenu|ad[_-]?menu|adwrapper|ad[_-]?wrapper|adcontainer|ad[_-]?container|adspinner|sponsor|sponsored|sponsorship|sponsorblock|promo|promoblock|promo[_-]?(?:block|banner|box)|ad[_-]?banner|banner-ad|banner_ad|adbanner|dfp|gpt|gpt-ad|google-ad|googleads|content-ads|aio_banner|aio[_-]?native|sqdad|sqdon|typrstrip|typstrip|typbranding|div-gpt-ad[a-z0-9_-]*|google_ads[a-z0-9_-]*|aswift|zone-\d+)(?:$|[^a-z0-9])/i;

const COOKIE_TEXT_RE = /(cookie|куки|файл(?:ов|ы)?\s+cookie)/i;
const CONSENT_TEXT_RE =
  /(использ(?:ует|уем|уются|ует\s+файлы)|мы используем|сайт использует|this (?:web)?site uses|we use|uses cookies|использует\s+(?:файлы|cookies)|применяет\s+cookie)/i;
const CONSENT_ACTION_RE =
  /(принять|принимаю|согласен|соглашаюсь|разрешить|accept|i agree|agree|allow all|got it|понятно|закрыть|close)/i;

function hasDescendantAction(node: HtmlNode): boolean {
  if (node.type === 'element') {
    const attrs = parseTagAttributes(node.rawOpen);
    const role = (attrs.role ?? '').toLowerCase();
    if (node.name === 'button' || role === 'button') return true;
    if (node.name === 'a' && CONSENT_ACTION_RE.test(nodePlainText(node))) return true;
  }
  return node.children.some(hasDescendantAction);
}

function looksLikeCookieBanner(node: HtmlNode, text: string, attrs: Record<string, string>): boolean {
  const tag = node.name ?? '';
  if (!['div', 'section', 'aside', 'dialog', 'form', 'header', 'footer'].includes(tag)) return false;
  if (text.length === 0 || text.length > 2600) return false;
  const role = (attrs.role ?? '').toLowerCase();
  if (role === 'dialog' || role === 'alertdialog' || attrs['aria-modal'] === 'true') return true;
  if (!COOKIE_TEXT_RE.test(text)) return false;
  if (!CONSENT_ACTION_RE.test(text)) return false;
  return CONSENT_TEXT_RE.test(text) || (/cookie|куки/i.test(text) && hasDescendantAction(node));
}

function looksLikeAdIframe(attrs: Record<string, string>, rawOpen: string): boolean {
  const src = attrs.src ?? attrs['data-src'] ?? '';
  const meta = [attrs.id, attrs.name, attrs.title, attrs.class].filter(Boolean).join(' ');
  const adSrc =
    /(doubleclick|googlesyndication|googleads|googletag|adfox|adriver|yandex\.(?:ru|com)\/ads|an\.yandex|ads\.yandex|taboola|outbrain|criteo|pubmatic|casalemedia|rubiconproject|onetag-sys|adnxs|adsystem|amazon-adsystem|recaptcha|swg\/ui|facebook\.com\/plugins|addtoany)/i;
  if (adSrc.test(src) || adSrc.test(meta)) return true;
  if (/adsbygoogle|google_ads|googlefc|tcfapi|uspapi|gpplocator|aswift|adg-/i.test(`${meta} ${src}`)) return true;
  if (attrs.width === '0' || attrs.width === '1' || attrs.height === '0' || attrs.height === '1') return true;
  if (/(?:display\s*:\s*none|visibility\s*:\s*hidden|width\s*:\s*[01]px|height\s*:\s*[01]px)/i.test(rawOpen)) return true;
  return false;
}

/**
 * Remove cookie/consent banners, popups and ad containers from rendered HTML.
 * Element-level (balanced tag tree), keeps the main article and its assets.
 */
export function cleanArticleHtml(html: string): string {
  const root = parseHtmlTree(html);
  const lengths = computeVisibleTextLengths(root);
  const contentRoot = findContentRoot(root, lengths);

  const protectedNodes = new Set<HtmlNode>();
  const visitProtect = (node: HtmlNode): void => {
    if (node.type === 'element' && ['html', 'head', 'body'].includes(node.name ?? '')) protectedNodes.add(node);
    for (const child of node.children) visitProtect(child);
  };
  visitProtect(root);
  if (contentRoot) {
    const parentMap = new Map<HtmlNode, HtmlNode>();
    const buildParents = (node: HtmlNode): void => {
      for (const child of node.children) {
        parentMap.set(child, node);
        buildParents(child);
      }
    };
    buildParents(root);
    let cur: HtmlNode | undefined = contentRoot;
    while (cur && cur.type !== 'root') {
      protectedNodes.add(cur);
      cur = parentMap.get(cur);
    }
  }

  const shouldRemove = (node: HtmlNode): boolean => {
    if (node.type !== 'element') return false;
    if (protectedNodes.has(node)) return false;
    const tag = node.name ?? '';
    const attrs = parseTagAttributes(node.rawOpen);
    const cls = [attrs.class, attrs.id, attrs.role, attrs['aria-label']].filter(Boolean).join(' ');
    const textLen = lengths.get(node) ?? 0;

    if (tag === 'script' || tag === 'noscript' || tag === 'template') return true;
    if (tag === 'iframe') return looksLikeAdIframe(attrs, node.rawOpen ?? '');

    // Tracking/ad attributes common to ad slots.
    for (const [name, value] of Object.entries(attrs)) {
      if (/^data-ad(?:s|-|$)|^data-google-query-id$|^data-ad-slot$|^data-ad-client$/i.test(name)) return true;
      if (name === 'data-ek' && /(sponsor|advert|banner|promo)/i.test(value)) return true;
    }
    if (tag === 'ins' && /adsbygoogle/i.test(attrs.class ?? '')) return true;

    if (COOKIE_ATTR_RE.test(cls)) {
      // Allow a wrapper whose class contains a cookie-ish word only if it clearly holds the article.
      if (textLen < 4000 || !protectedNodes.has(node)) return true;
    }
    const role = (attrs.role ?? '').toLowerCase();
    if (role === 'dialog' || role === 'alertdialog' || attrs['aria-modal'] === 'true') {
      if (textLen < 5000) return true;
    }
    if (AD_ATTR_RE.test(cls)) {
      if (textLen < 6000) return true;
    }
    if (POPUP_ATTR_RE.test(cls)) {
      if (textLen < 2200) return true;
    }
    if (!['article', 'main', 'body', 'html'].includes(tag)) {
      const text = normalizeSpace(nodePlainText(node));
      if (looksLikeCookieBanner(node, text, attrs)) return true;
    }
    return false;
  };

  const prune = (node: HtmlNode): void => {
    const kept: HtmlNode[] = [];
    for (const child of node.children) {
      if (child.type === 'element' && shouldRemove(child)) continue;
      prune(child);
      kept.push(child);
    }
    node.children = kept;
  };
  prune(root);
  return serializeHtmlTree(root);
}

// ---------------------------------------------------------------------------
// Full-article translation (replace text blocks in the cleaned HTML tree)
// ---------------------------------------------------------------------------

const TRANSLATABLE_BLOCK_TAGS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'blockquote',
  'figcaption',
  'td',
  'th',
  'dd',
  'dt',
  'summary',
]);

const SKIP_TEXT_TAGS = new Set(['nav', 'aside', 'button', 'select', 'textarea', 'label', 'pre', 'code', 'svg', 'canvas']);
const MEDIA_TAGS = new Set(['img', 'picture', 'video', 'audio']);

function collectMediaNodes(node: HtmlNode, out: string[]): void {
  for (const child of node.children) {
    if (child.type === 'element' && MEDIA_TAGS.has(child.name ?? '')) {
      out.push(serializeHtmlTree(child));
      continue;
    }
    collectMediaNodes(child, out);
  }
}

function collectTranslatableNodes(contentRoot: HtmlNode): Array<{ node: HtmlNode; text: string }> {
  const collected: Array<{ node: HtmlNode; text: string }> = [];
  const walk = (node: HtmlNode): boolean => {
    if (node.type !== 'element') return false;
    if (SKIP_TEXT_TAGS.has(node.name ?? '')) return false;
    let childCollected = false;
    for (const child of node.children) {
      if (walk(child)) childCollected = true;
    }
    if (childCollected) return true;
    const text = normalizeSpace(nodePlainText(node));
    if (text.length < 12 || !/\p{L}/u.test(text)) return false;
    if (hasCyrillicMajority(text)) return false;
    const isBlockTag = TRANSLATABLE_BLOCK_TAGS.has(node.name ?? '');
    const isLeafDiv =
      ['div', 'section'].includes(node.name ?? '') &&
      !node.children.some((c) => c.type === 'element' && TRANSLATABLE_BLOCK_TAGS.has(c.name ?? '')) &&
      text.length >= 40;
    if (isBlockTag || isLeafDiv) {
      collected.push({ node, text });
      return true;
    }
    return false;
  };
  walk(contentRoot);
  return collected;
}

export interface TranslateHtmlOptions {
  translate: (texts: string[]) => Promise<string[]>;
  maxBatchChars?: number;
  maxBatchBlocks?: number;
}

/**
 * Translate the readable text blocks of a cleaned full-article HTML document
 * into Russian, preserving the page markup, styles and embedded images.
 */
export async function translateArticleHtml(
  html: string,
  options: TranslateHtmlOptions,
): Promise<{ html: string; translated: boolean; blocks: number }> {
  const root = parseHtmlTree(html);
  const lengths = computeVisibleTextLengths(root);
  const contentRoot = findContentRoot(root, lengths) ?? root;
  const collected = collectTranslatableNodes(contentRoot);
  if (collected.length === 0) return { html, translated: false, blocks: 0 };

  const maxBatchChars = options.maxBatchChars ?? 3500;
  const maxBatchBlocks = options.maxBatchBlocks ?? 24;
  const replacements: string[] = [];
  let cursor = 0;
  while (cursor < collected.length) {
    let end = cursor;
    let chars = 0;
    while (end < collected.length && end - cursor < maxBatchBlocks) {
      const len = collected[end].text.length;
      if (end > cursor && chars + len > maxBatchChars) break;
      chars += len;
      end++;
    }
    const batch = collected.slice(cursor, end);
    const translated = await options.translate(batch.map((item) => item.text));
    if (!Array.isArray(translated) || translated.length !== batch.length) {
      throw new FullTextError('Translation block count mismatch');
    }
    replacements.push(...translated);
    cursor = end;
  }

  let changed = false;
  collected.forEach((item, index) => {
    const nextText = normalizeSpace(replacements[index] ?? '');
    if (!nextText || nextText === item.text) return;
    const media: string[] = [];
    collectMediaNodes(item.node, media);
    const children: HtmlNode[] = [{ type: 'text', text: escapeHtmlText(nextText), children: [] }];
    for (const raw of media) children.push({ type: 'raw', text: raw, children: [] });
    item.node.children = children;
    changed = true;
  });

  if (!changed) return { html, translated: false, blocks: collected.length };
  let out = serializeHtmlTree(root);
  out = out.replace(/<html\b[^>]*>/i, (tag) => setAttr(tag, 'lang', 'ru'));
  return { html: out, translated: true, blocks: collected.length };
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
  let out = cleanArticleHtml(html);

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

  const headInject = `<meta charset="utf-8"><base href="${escapeAttr(baseUrl)}">${CSP_META}${CLEAN_STYLE}`;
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
