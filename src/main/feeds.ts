import { XMLParser } from 'fast-xml-parser';

export interface FeedItem {
  title: string;
  link: string;
  author?: string;
  publishedAt: number;
  content: string;
  imageUrl?: string;
}

export interface ParsedFeed {
  title: string;
  items: FeedItem[];
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: true,
  htmlEntities: false,
  ignoreDeclaration: true,
  ignorePiTags: true,
  cdataPropName: '#cdata',
});

const NAMED_ENTITIES: Record<string, string> = {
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
  euro: '€',
  pound: '£',
  yen: '¥',
  middot: '·',
  bull: '•',
  times: '×',
};

export function decodeEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => safeFromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec: string) => safeFromCodePoint(parseInt(dec, 10)))
    .replace(/&([a-z][a-z0-9]+);/gi, (m, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? m);
}

function safeFromCodePoint(code: number): string {
  if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '';
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

/** Convert an HTML fragment into readable plain text. */
export function stripHtml(input: string, maxChars = 6000): string {
  if (!input) return '';
  let text = String(input);
  // Unwrap CDATA wrappers if present.
  text = text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  // Remove scripts/styles entirely.
  text = text.replace(/<(script|style|noscript|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  // Inline emphasis/link tags disappear without adding whitespace gaps.
  text = text.replace(
    /<\/?(a|abbr|b|bdi|bdo|cite|code|em|i|kbd|mark|q|s|small|span|strong|sub|sup|u|var|wbr)\b[^>]*>/gi,
    '',
  );
  // Preserve paragraph/line breaks as newlines.
  text = text.replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n');
  // Drop all remaining tags.
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeEntities(text);
  // Normalize whitespace per line.
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((line, idx, arr) => line.length > 0 || (idx > 0 && arr[idx - 1].length > 0))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (maxChars > 0 && text.length > maxChars) {
    const cut = text.slice(0, maxChars);
    const lastBreak = cut.lastIndexOf('\n');
    text = (lastBreak > maxChars * 0.6 ? cut.slice(0, lastBreak) : cut).trimEnd() + '…';
  }
  return text;
}

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

/** Extract plain text from a fast-xml-parser node (string, number, object with #text, cdata, or array). */
export function nodeText(node: unknown): string {
  if (node === undefined || node === null) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (Array.isArray(node)) {
    return node.map(nodeText).filter(Boolean).join(' ');
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (typeof obj['#cdata'] === 'string') return obj['#cdata'];
    if (typeof obj['#text'] === 'string') return obj['#text'];
    if (typeof obj['@_href'] === 'string') return obj['@_href'];
    if (typeof obj['@_url'] === 'string') return obj['@_url'];
    if (typeof obj['@_term'] === 'string') return obj['@_term'];
    if (typeof obj['@_name'] === 'string') return obj['@_name'];
    if (obj.name !== undefined) return nodeText(obj.name);
  }
  return '';
}

function parseDate(value: unknown, fallback: number): number {
  const raw = nodeText(value).trim();
  if (!raw) return fallback;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : fallback;
}

function extractLink(entry: Record<string, unknown>): string {
  const links = asArray(entry.link as unknown);
  let fallback = '';
  for (const l of links) {
    if (typeof l === 'string') {
      const v = l.trim();
      if (v) return v;
      continue;
    }
    if (l && typeof l === 'object') {
      const obj = l as Record<string, unknown>;
      const href = typeof obj['@_href'] === 'string' ? obj['@_href'] : '';
      const rel = typeof obj['@_rel'] === 'string' ? obj['@_rel'] : 'alternate';
      if (href && rel === 'alternate') return href.trim();
      if (href && !fallback) fallback = href.trim();
    }
  }
  if (fallback) return fallback;
  const id = nodeText(entry.id ?? entry.guid).trim();
  if (/^https?:\/\//i.test(id)) return id;
  return '';
}

function extractImage(entry: Record<string, unknown>, rawContent: string): string | undefined {
  const candidates: unknown[] = [];
  for (const enc of asArray(entry.enclosure as unknown)) candidates.push(enc);
  for (const m of asArray(entry['media:content'] as unknown)) candidates.push(m);
  for (const m of asArray(entry['media:thumbnail'] as unknown)) candidates.push(m);
  candidates.push(entry['itunes:image']);
  for (const c of candidates) {
    if (c && typeof c === 'object') {
      const obj = c as Record<string, unknown>;
      const type = typeof obj['@_type'] === 'string' ? obj['@_type'] : '';
      const medium = typeof obj['@_medium'] === 'string' ? obj['@_medium'] : '';
      const url = typeof obj['@_url'] === 'string' ? obj['@_url'] : typeof obj['@_href'] === 'string' ? (obj['@_href'] as string) : '';
      if (!url) continue;
      if (type && !type.startsWith('image') && medium !== 'image') continue;
      if (medium === 'video' || medium === 'audio') continue;
      if (/^https?:\/\//i.test(url)) return url;
    }
  }
  const imgMatch = rawContent.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgMatch && /^https?:\/\//i.test(imgMatch[1])) return imgMatch[1];
  return undefined;
}

function itemFromEntry(entry: Record<string, unknown>, now: number): FeedItem | null {
  const title = stripHtml(nodeText(entry.title), 300).replace(/\s+/g, ' ').trim();
  const link = extractLink(entry);
  if (!title && !link) return null;
  const dateNode = entry.pubDate ?? entry.published ?? entry.updated ?? entry['dc:date'] ?? entry.date;
  const publishedAt = parseDate(dateNode, now);
  const rawContent = nodeText(
    entry['content:encoded'] ?? entry.content ?? entry.description ?? entry.summary ?? '',
  );
  const content = stripHtml(rawContent, 6000);
  const authorRaw =
    nodeText(entry['dc:creator']) ||
    nodeText(entry.author) ||
    nodeText(entry['itunes:author']) ||
    nodeText(entry.creator) ||
    '';
  const author = authorRaw.trim().slice(0, 120) || undefined;
  return {
    title: title || link,
    link,
    author,
    publishedAt,
    content: content || title,
    imageUrl: extractImage(entry, rawContent),
  };
}

/** Parse RSS 2.0, RSS 1.0 (RDF) or Atom feeds from XML text. */
export function parseFeed(xml: string, now = Date.now()): ParsedFeed {
  if (!xml || !xml.trim()) throw new Error('Empty feed document');
  let doc: Record<string, unknown>;
  try {
    doc = xmlParser.parse(xml) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`Invalid XML: ${(err as Error).message}`);
  }

  let feedTitle = '';
  let entries: Record<string, unknown>[] = [];

  const rss = doc.rss as Record<string, unknown> | undefined;
  const rdf = doc['rdf:RDF'] as Record<string, unknown> | undefined;
  const atom = doc.feed as Record<string, unknown> | undefined;

  if (rss && rss.channel) {
    const channel = rss.channel as Record<string, unknown>;
    feedTitle = stripHtml(nodeText(channel.title), 120).trim();
    entries = asArray(channel.item as unknown) as Record<string, unknown>[];
  } else if (rdf) {
    const channel = (rdf.channel ?? {}) as Record<string, unknown>;
    feedTitle = stripHtml(nodeText(channel.title), 120).trim();
    entries = asArray(rdf.item as unknown) as Record<string, unknown>[];
  } else if (atom) {
    feedTitle = stripHtml(nodeText(atom.title), 120).trim();
    entries = asArray(atom.entry as unknown) as Record<string, unknown>[];
  } else if (doc.channel && (doc.channel as Record<string, unknown>).item) {
    // Some feeds omit the <rss> wrapper.
    const channel = doc.channel as Record<string, unknown>;
    feedTitle = stripHtml(nodeText(channel.title), 120).trim();
    entries = asArray(channel.item as unknown) as Record<string, unknown>[];
  } else {
    throw new Error('Unsupported feed format: expected RSS or Atom');
  }

  const items: FeedItem[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const item = itemFromEntry(entry, now);
    if (item) items.push(item);
  }
  if (items.length === 0) throw new Error('Feed contains no items');
  items.sort((a, b) => b.publishedAt - a.publishedAt);
  return { title: feedTitle || 'Untitled feed', items };
}

export interface FetchFeedOptions {
  timeoutMs?: number;
  maxItems?: number;
  fetchImpl?: typeof fetch;
}

function charsetFromContentType(contentType: string | null | undefined): string | undefined {
  if (!contentType) return undefined;
  const m = /charset\s*=\s*["']?([^"';\s]+)/i.exec(contentType);
  return m ? m[1].trim() : undefined;
}

function charsetFromXmlDeclaration(bytes: Uint8Array): string | undefined {
  const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, 1024));
  const m = /^\s*<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)["']/i.exec(head);
  return m ? m[1].trim() : undefined;
}

function isUtf8Label(label: string): boolean {
  const l = label.trim().toLowerCase();
  return l === 'utf-8' || l === 'utf8' || l === 'unicode-1-1-utf-8';
}

function tryDecode(bytes: Uint8Array, label: string, fatal: boolean): string | null {
  try {
    return new TextDecoder(label, { fatal }).decode(bytes);
  } catch {
    return null;
  }
}

function hasNonAscii(bytes: Uint8Array): boolean {
  for (const b of bytes) {
    if (b >= 0x80) return true;
  }
  return false;
}

/**
 * Decode raw feed bytes to a UTF-8 JavaScript string.
 * Honours BOM, HTTP charset and the XML declaration; prefers UTF-8 when the
 * payload is valid UTF-8 even if a server mislabels it as a legacy charset;
 * falls back to windows-1251 for undeclared Russian feeds.
 */
export function decodeFeedBytes(bytes: Uint8Array, contentType?: string | null): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }

  const validUtf8 = tryDecode(bytes, 'utf-8', true) !== null;
  const declared = charsetFromContentType(contentType) ?? charsetFromXmlDeclaration(bytes);

  if (declared && isUtf8Label(declared)) {
    if (validUtf8) return new TextDecoder('utf-8').decode(bytes);
  } else if (declared) {
    // A payload that is entirely valid UTF-8 (with multibyte sequences) despite
    // a legacy charset label is almost always mislabeled UTF-8.
    if (validUtf8 && hasNonAscii(bytes)) return new TextDecoder('utf-8').decode(bytes);
    const decoded = tryDecode(bytes, declared, false);
    if (decoded !== null && !decoded.includes('\uFFFD')) return decoded;
  }

  if (validUtf8) return new TextDecoder('utf-8').decode(bytes);
  const cp1251 = tryDecode(bytes, 'windows-1251', false);
  if (cp1251 !== null) return cp1251;
  return new TextDecoder('utf-8').decode(bytes);
}

export async function fetchFeed(url: string, opts: FetchFeedOptions = {}): Promise<ParsedFeed> {
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20000;
  let res: Response;
  try {
    res = await doFetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': 'Sloyka/0.1 (Personal news AI aggregator; +https://github.com/quasin/sloyka)',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
        'Accept-Language': 'en,ru;q=0.8',
      },
    });
  } catch (err) {
    const e = err as Error;
    if (e.name === 'TimeoutError' || e.name === 'AbortError') {
      throw new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw new Error(`Network error: ${e.message}`);
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`.trim());
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > 5_000_000) throw new Error('Feed too large');
  const xml = decodeFeedBytes(bytes, res.headers.get('content-type'));
  const parsed = parseFeed(xml);
  const maxItems = opts.maxItems ?? 0;
  if (maxItems > 0) parsed.items = parsed.items.slice(0, maxItems);
  return parsed;
}

export interface OpmlOutline {
  name: string;
  url: string;
  category?: string;
}

/** Extract feed outlines from an OPML document. */
export function parseOpml(xml: string): OpmlOutline[] {
  const doc = xmlParser.parse(xml) as Record<string, unknown>;
  const out: OpmlOutline[] = [];
  const visit = (node: unknown, category?: string) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child, category);
      return;
    }
    const obj = node as Record<string, unknown>;
    const xmlUrl = typeof obj['@_xmlUrl'] === 'string' ? obj['@_xmlUrl'] : '';
    const text = typeof obj['@_text'] === 'string' ? obj['@_text'] : typeof obj['@_title'] === 'string' ? (obj['@_title'] as string) : '';
    if (xmlUrl) {
      out.push({ name: text || xmlUrl, url: xmlUrl, category: category || 'Imported' });
    }
    if (obj.outline) visit(obj.outline, text || category);
  };
  const body = doc.opml && typeof doc.opml === 'object' ? (doc.opml as Record<string, unknown>).body : undefined;
  if (body) visit(body);
  return out;
}
