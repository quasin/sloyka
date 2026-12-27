import type {
  Article,
  BalanceResult,
  ConnectionResult,
  Digest,
  DigestItem,
  DigestSection,
  Sentiment,
  Settings,
} from '../shared/types';
import { t, type UiLang } from '../shared/i18n';
import {
  balanceEndpoint,
  deepseekChat,
  errorMessageForStatus,
  parseJsonLoose,
  type ChatRequest,
} from './deepseek';

export interface ArticleAnalysis {
  summary: string[];
  keyPoints: string[];
  tags: string[];
  relevance: number;
  whyItMatters: string;
  sentiment: Sentiment;
  category: string;
  aiModel: string;
}

export interface RankResult {
  relevance: number;
  tags: string[];
  category?: string;
}

export interface AiDeps {
  fetchImpl?: typeof fetch;
}

export interface TranslationResult {
  title: string;
  content: string;
}

const CYRILLIC_RE = /[\u0400-\u04FF]/;

/** True when the text is predominantly written in Cyrillic (Russian-language news). */
export function isRussianText(text: string): boolean {
  const letters = (text ?? '').match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return false;
  const cyrillic = letters.filter((ch) => CYRILLIC_RE.test(ch)).length;
  return cyrillic / letters.length >= 0.3;
}

/** True when the article's title or body is already in Russian. */
export function isRussianArticle(article: Pick<Article, 'title' | 'content'>): boolean {
  return isRussianText(article.title) || isRussianText(article.content);
}

function aiLang(settings: Settings): UiLang {
  return settings.language === 'ru' ? 'ru' : 'en';
}

function languageRule(settings: Settings, mode: 'article' | 'digest'): string {
  if (settings.language === 'en') return 'Write all natural-language fields in English.';
  if (settings.language === 'ru') {
    return (
      'Write all natural-language fields in Russian (русский язык). ' +
      'If the source material is in another language, translate its meaning accurately into Russian.'
    );
  }
  return mode === 'article'
    ? "Write natural-language fields in the same language as the article's title."
    : 'Write natural-language fields in the dominant language of the provided articles.';
}

function truncate(text: string, max: number): string {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

const STOPWORDS = new Set(
  (
    'the and for that with this from have has had are was were will would could should about into over after before ' +
    'their there they them then than when what which while where who whom why how not but you your our its it is are ' +
    'been being also more most other some such only just very can may might must new news said says say one two ' +
    'это как для что его она они было были есть или уже еще ещё при над под без между после перед также только ' +
    'когда который которая которые будет могут может очень более менее года году лет всё все этот эта эти того ' +
    'чтобы так там тут чем тем них ним ней нём нас вам вам они без'
  ).split(/\s+/),
);

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !STOPWORDS.has(w));
}

export function extractKeywords(text: string, limit = 6): string[] {
  const counts = new Map<string, number>();
  for (const word of tokenize(text)) {
    if (word.length < 4) continue;
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, limit)
    .map(([w]) => w);
}

export function splitSentences(text: string): string[] {
  const cleaned = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  return cleaned
    .split(/(?<=[.!?…。！？])\s+|(?<=[.!?…])(?=[A-ZА-ЯЁ])/u)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25);
}

function clampScore(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(0, Math.round(n)));
}

function stringArray(value: unknown, maxItems: number, maxLen = 400): string[] {
  const arr = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return arr
    .map((v) => String(v ?? '').replace(/\s+/g, ' ').trim())
    .filter((v) => v.length > 0)
    .map((v) => (v.length > maxLen ? v.slice(0, maxLen - 1) + '…' : v))
    .slice(0, maxItems);
}

function normalizeSentiment(value: unknown): Sentiment {
  return value === 'positive' || value === 'negative' || value === 'neutral' || value === 'mixed'
    ? value
    : 'neutral';
}

/** Validate/normalize the model's JSON analysis, filling gaps from local heuristics. */
export function normalizeAnalysis(raw: unknown, fallback: ArticleAnalysis): ArticleAnalysis {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const summary = stringArray(obj.summary, 5, 400);
  const keyPoints = stringArray(obj.keyPoints, 4, 300);
  const tags = stringArray(obj.tags, 6, 40).map((t) => t.toLowerCase());
  const relevance = obj.relevance !== undefined ? clampScore(obj.relevance, fallback.relevance ?? 50) : fallback.relevance ?? 50;
  return {
    summary: summary.length ? summary : fallback.summary,
    keyPoints: keyPoints.length ? keyPoints : fallback.keyPoints,
    tags: tags.length ? tags : fallback.tags,
    relevance,
    whyItMatters: stringArray(obj.whyItMatters, 1, 300)[0] ?? fallback.whyItMatters,
    sentiment: normalizeSentiment(obj.sentiment),
    category: stringArray(obj.category, 1, 40)[0] ?? fallback.category,
    aiModel: fallback.aiModel,
  };
}

const ANALYZE_SYSTEM =
  'You are Sloyka, a sharp personal news analyst. You read one news article and return a structured analysis. ' +
  'Reply with a single valid JSON object and nothing else. Never invent facts that are not in the article.';

export function buildAnalyzePrompt(article: Article, settings: Settings): string {
  const content = truncate(article.content || article.title, 5000);
  return [
    'USER INTERESTS (the reader\'s personal profile):',
    settings.interests || 'General world and technology news.',
    '',
    'ARTICLE',
    `Title: ${truncate(article.title, 300)}`,
    `Source: ${article.sourceName}`,
    article.author ? `Author: ${truncate(article.author, 120)}` : '',
    `Published: ${new Date(article.publishedAt).toISOString()}`,
    'Content:',
    content,
    '',
    'Task: summarize this article for the reader and score how relevant it is for their interests.',
    'relevance: integer 0-100 (0 = irrelevant noise, 50 = moderately interesting, 85+ = must-read for this reader).',
    'Return ONLY JSON with this exact shape:',
    '{',
    '  "summary": ["3-5 concise bullet points, each at most 30 words"],',
    '  "keyPoints": ["2-4 key facts, numbers or takeaways"],',
    '  "tags": ["3-6 short lowercase topical tags"],',
    '  "relevance": 0,',
    '  "whyItMatters": "one sentence explaining why this reader should care",',
    '  "sentiment": "positive" | "negative" | "neutral" | "mixed",',
    '  "category": "one short category such as Technology, World, Business, Science, Health, Culture"',
    '}',
    languageRule(settings, 'article'),
  ]
    .filter((line) => line !== '')
    .join('\n');
}

export async function analyzeArticleWithAi(
  article: Article,
  settings: Settings,
  deps: AiDeps = {},
): Promise<ArticleAnalysis> {
  const fallback = localAnalyze(article, settings);
  const req: ChatRequest = {
    apiKey: settings.deepseekApiKey,
    baseUrl: settings.baseUrl,
    model: settings.model,
    system: ANALYZE_SYSTEM,
    user: buildAnalyzePrompt(article, settings),
    temperature: 0.2,
    maxTokens: 900,
    json: true,
    fetchImpl: deps.fetchImpl,
    lang: aiLang(settings),
  };
  const text = await deepseekChat(req);
  const parsed = parseJsonLoose<Record<string, unknown>>(text, aiLang(settings));
  return normalizeAnalysis(parsed, { ...fallback, aiModel: settings.model });
}

/** Local heuristic analysis used when no API key is available or the AI call fails. */
export function localAnalyze(article: Article, settings: Settings): ArticleAnalysis {
  const body = article.content || article.title;
  const sentences = splitSentences(body);
  const summarySource = sentences.length ? sentences : [truncate(article.title, 240)];
  const summary = summarySource.slice(0, 3).map((s) => truncate(s, 240));

  const interestTokens = [...new Set(tokenize(settings.interests))];
  const titleLower = article.title.toLowerCase();
  const bodyLower = body.toLowerCase();
  let titleHits = 0;
  let bodyHits = 0;
  const matched: string[] = [];
  for (const token of interestTokens) {
    const stem = token.slice(0, 5);
    if (titleLower.includes(stem)) {
      titleHits++;
      matched.push(token);
    } else if (bodyLower.includes(stem)) {
      bodyHits++;
      matched.push(token);
    }
  }
  const relevance = interestTokens.length === 0 ? 40 : Math.min(95, 20 + titleHits * 18 + Math.min(bodyHits, 4) * 8);

  const scored = sentences
    .map((s) => ({ s, score: tokenize(s).length && /\d/.test(s) ? 2 : 1 }))
    .slice(0, 12);
  const keyPoints = scored
    .slice(1)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map((x) => truncate(x.s, 200));
  const tags = [...new Set([...extractKeywords(article.title + ' ' + body, 5)])];

  const lang = aiLang(settings);
  const why = matched.length
    ? t(lang, 'local.whyMatched', { topics: [...new Set(matched)].slice(0, 4).join(', ') })
    : t(lang, 'local.whySource', { source: article.sourceName });

  return {
    summary,
    keyPoints: keyPoints.length ? keyPoints : summary.slice(0, 1),
    tags,
    relevance,
    whyItMatters: why,
    sentiment: 'neutral',
    category: 'General',
    aiModel: 'local-extractive',
  };
}

const RANK_SYSTEM =
  'You are Sloyka, a news relevance ranker. You score headlines against a reader\'s interest profile. ' +
  'Reply with a single valid JSON object and nothing else.';

export function buildRankPrompt(articles: Article[], settings: Settings): string {
  const payload = articles.map((a) => ({
    id: a.id,
    title: truncate(a.title, 180),
    source: a.sourceName,
    snippet: truncate(a.content, 240),
  }));
  return [
    'USER INTERESTS:',
    settings.interests || 'General world and technology news.',
    '',
    'HEADLINES (JSON):',
    JSON.stringify(payload),
    '',
    'Score every headline for relevance to the reader\'s interests.',
    'Return ONLY JSON: {"scores":[{"id":"<same id>","relevance":0-100,"tags":["2-4 short lowercase tags"],"category":"one short category"}]}',
    'Include every id exactly once. Be discriminating: 80+ only for stories this reader would really want to read.',
    languageRule(settings, 'article'),
  ].join('\n');
}

/** Batch-score articles by relevance to the user's interests with one API call. */
export async function rankArticlesWithAi(
  articles: Article[],
  settings: Settings,
  deps: AiDeps = {},
): Promise<Map<string, RankResult>> {
  const result = new Map<string, RankResult>();
  if (articles.length === 0) return result;
  const req: ChatRequest = {
    apiKey: settings.deepseekApiKey,
    baseUrl: settings.baseUrl,
    model: settings.model,
    system: RANK_SYSTEM,
    user: buildRankPrompt(articles, settings),
    temperature: 0.1,
    maxTokens: 1800,
    json: true,
    fetchImpl: deps.fetchImpl,
    lang: aiLang(settings),
  };
  const text = await deepseekChat(req);
  const parsed = parseJsonLoose<{ scores?: unknown }>(text, aiLang(settings));
  const scores = Array.isArray(parsed.scores) ? parsed.scores : [];
  const validIds = new Set(articles.map((a) => a.id));
  for (const item of scores) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id : '';
    if (!validIds.has(id)) continue;
    result.set(id, {
      relevance: clampScore(obj.relevance, 50),
      tags: stringArray(obj.tags, 4, 30).map((t) => t.toLowerCase()),
      category: stringArray(obj.category, 1, 40)[0],
    });
  }
  return result;
}

const DIGEST_SYSTEM =
  'You are Sloyka, an editor building a personal daily news digest for one reader. ' +
  'You synthesize multiple articles into a briefing. Reply with a single valid JSON object and nothing else. ' +
  'Never invent facts; every claim must come from the provided articles.';

export function buildDigestPrompt(articles: Article[], settings: Settings, now: number): string {
  const payload = articles.map((a) => ({
    id: a.id,
    title: truncate(a.title, 200),
    source: a.sourceName,
    published: new Date(a.publishedAt).toISOString(),
    relevance: a.relevance,
    brief: truncate((a.summary ?? []).join(' ') || a.content, 600),
  }));
  return [
    `DATE: ${new Date(now).toISOString().slice(0, 10)}`,
    'USER INTERESTS:',
    settings.interests || 'General world and technology news.',
    '',
    'ARTICLES (JSON):',
    JSON.stringify(payload),
    '',
    'Build a personal news digest: 2-4 thematic sections, 2-4 items per section, ordered by importance to this reader.',
    'Use the exact article ids in articleIds. Drop anything irrelevant or duplicated.',
    'Return ONLY JSON with this exact shape:',
    '{',
    '  "title": "short digest headline",',
    '  "intro": "2-3 sentence overview of what matters today",',
    '  "sections": [',
    '    {"heading": "theme", "items": [{"title": "item headline", "summary": "1-2 sentence insight", "articleIds": ["<id>"]}]}',
    '  ]',
    '}',
    languageRule(settings, 'digest'),
  ].join('\n');
}

export async function generateDigestWithAi(
  articles: Article[],
  settings: Settings,
  deps: AiDeps = {},
  now = Date.now(),
): Promise<Digest> {
  const req: ChatRequest = {
    apiKey: settings.deepseekApiKey,
    baseUrl: settings.baseUrl,
    model: settings.model,
    system: DIGEST_SYSTEM,
    user: buildDigestPrompt(articles, settings, now),
    temperature: 0.35,
    maxTokens: 2400,
    json: true,
    fetchImpl: deps.fetchImpl,
    lang: aiLang(settings),
  };
  const text = await deepseekChat(req);
  const parsed = parseJsonLoose<Record<string, unknown>>(text, aiLang(settings));
  const validIds = new Set(articles.map((a) => a.id));
  const sections: DigestSection[] = [];
  for (const sec of Array.isArray(parsed.sections) ? parsed.sections : []) {
    if (!sec || typeof sec !== 'object') continue;
    const secObj = sec as Record<string, unknown>;
    const heading = stringArray(secObj.heading, 1, 80)[0];
    const items: DigestItem[] = [];
    for (const it of Array.isArray(secObj.items) ? secObj.items : []) {
      if (!it || typeof it !== 'object') continue;
      const itObj = it as Record<string, unknown>;
      const title = stringArray(itObj.title, 1, 200)[0];
      const summary = stringArray(itObj.summary, 1, 500)[0];
      const ids = stringArray(itObj.articleIds, 5, 64).filter((id) => validIds.has(id));
      if (!title || !summary || ids.length === 0) continue;
      items.push({ title, summary, articleIds: ids });
    }
    if (heading && items.length) sections.push({ heading, items });
  }
  const usedIds = [...new Set(sections.flatMap((s) => s.items.flatMap((i) => i.articleIds)))];
  if (sections.length === 0) throw new Error(t(aiLang(settings), 'main.emptyDigest'));
  return {
    id: 'dig_' + now.toString(36) + Math.random().toString(36).slice(2, 6),
    createdAt: now,
    title: stringArray(parsed.title, 1, 140)[0] ?? `News digest — ${new Date(now).toISOString().slice(0, 10)}`,
    intro: stringArray(parsed.intro, 1, 700)[0] ?? '',
    sections,
    articleIds: usedIds,
    model: settings.model,
  };
}

/** Local fallback digest grouped by source, used without an API key. */
export function localDigest(articles: Article[], settings: Settings, now = Date.now()): Digest {
  const ranked = [...articles].sort(
    (a, b) => (b.relevance ?? localAnalyze(b, settings).relevance) - (a.relevance ?? localAnalyze(a, settings).relevance) || b.publishedAt - a.publishedAt,
  );
  const top = ranked.slice(0, 12);
  const groups = new Map<string, Article[]>();
  for (const a of top) {
    const key = a.category && a.category !== 'General' ? a.category : a.sourceName;
    const list = groups.get(key) ?? [];
    list.push(a);
    groups.set(key, list);
  }
  const sections: DigestSection[] = [...groups.entries()].map(([heading, list]) => ({
    heading,
    items: list.slice(0, 4).map((a) => {
      const brief = (a.summary?.[0] ?? a.content).replace(/\s+/g, ' ').trim();
      return {
        title: truncate(a.title, 200),
        summary: truncate(brief || a.title, 300),
        articleIds: [a.id],
      };
    }),
  }));
  const usedIds = top.map((a) => a.id);
  const lang = aiLang(settings);
  const date = new Date(now).toISOString().slice(0, 10);
  return {
    id: 'dig_' + now.toString(36) + Math.random().toString(36).slice(2, 6),
    createdAt: now,
    title: t(lang, 'digest.localTitle', { date }),
    intro: t(lang, 'digest.localIntro', { count: top.length, topics: groups.size }),
    sections,
    articleIds: usedIds,
    model: 'local-extractive',
  };
}

const TRANSLATE_SYSTEM =
  'You are Sloyka, a precise news translator. You translate news articles into Russian without adding commentary. ' +
  'Reply with a single valid JSON object and nothing else.';

export function buildTranslatePrompt(article: Article): string {
  return [
    'Translate the following news article into Russian (русский язык).',
    'Keep all facts, names, numbers and quotes accurate. Preserve paragraph breaks as \\n. Do not add commentary, summaries or opinions.',
    'If the text is already Russian, return it unchanged.',
    'Return ONLY JSON: {"title": "<translated title>", "content": "<translated article text>"}',
    '',
    'ORIGINAL TITLE:',
    truncate(article.title, 300),
    '',
    'ORIGINAL TEXT:',
    truncate(article.content || article.title, 3500),
  ].join('\n');
}

/** Translate an article's title and text into Russian with DeepSeek. */
export async function translateArticleWithAi(
  article: Article,
  settings: Settings,
  deps: AiDeps = {},
): Promise<TranslationResult> {
  // Russian-language news are already in the target language — never spend a translation call on them.
  if (isRussianArticle(article)) {
    return { title: article.title, content: article.content || article.title };
  }
  const lang = aiLang(settings);
  const req: ChatRequest = {
    apiKey: settings.deepseekApiKey,
    baseUrl: settings.baseUrl,
    model: settings.model,
    system: TRANSLATE_SYSTEM,
    user: buildTranslatePrompt(article),
    temperature: 0.1,
    maxTokens: 2200,
    json: true,
    fetchImpl: deps.fetchImpl,
    lang,
  };
  const text = await deepseekChat(req);
  const parsed = parseJsonLoose<Record<string, unknown>>(text, lang);
  const title = typeof parsed.title === 'string' ? parsed.title.replace(/\s+/g, ' ').trim() : '';
  let content = typeof parsed.content === 'string' ? parsed.content.trim() : '';
  if (!title) throw new Error(t(lang, 'err.translateEmpty'));
  if (!content) content = title;
  if (content.length > 6000) content = content.slice(0, 6000).trimEnd() + '…';
  return { title: title.slice(0, 400), content };
}

const TRANSLATE_BLOCKS_SYSTEM =
  'You are Sloyka, a precise news translator. You translate news article text blocks into Russian without adding commentary. ' +
  'Reply with a single valid JSON object and nothing else.';

export function buildTranslateBlocksPrompt(blocks: string[]): string {
  return [
    'Translate every text block of this news article into Russian (русский язык).',
    'Keep all facts, names, numbers and quotes accurate. Do not add commentary, summaries or opinions.',
    'If a block is already Russian, return it unchanged.',
    'Return ONLY JSON: {"translations": [{"i": 0, "text": "<translated block>"}, ...]} with exactly one entry per input index.',
    '',
    'BLOCKS (JSON):',
    JSON.stringify(blocks.map((text, i) => ({ i, text: truncate(text, 4000) }))),
  ].join('\n');
}

/** Translate an array of full-article text blocks into Russian, preserving order. */
export async function translateTextBlocksWithAi(
  blocks: string[],
  settings: Settings,
  deps: AiDeps = {},
): Promise<string[]> {
  if (blocks.length === 0) return [];
  const lang = aiLang(settings);
  const totalChars = blocks.reduce((sum, b) => sum + b.length, 0);
  const req: ChatRequest = {
    apiKey: settings.deepseekApiKey,
    baseUrl: settings.baseUrl,
    model: settings.model,
    system: TRANSLATE_BLOCKS_SYSTEM,
    user: buildTranslateBlocksPrompt(blocks),
    temperature: 0.1,
    maxTokens: Math.min(4096, Math.max(1024, Math.ceil(totalChars * 0.9))),
    json: true,
    fetchImpl: deps.fetchImpl,
    lang,
  };
  const text = await deepseekChat(req);
  const parsed = parseJsonLoose<{ translations?: unknown }>(text, lang);
  const items = Array.isArray(parsed.translations) ? parsed.translations : [];
  const map = new Map<number, string>();
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const index = Number(obj.i);
    if (!Number.isInteger(index) || index < 0 || index >= blocks.length) continue;
    const translated = typeof obj.text === 'string' ? obj.text.replace(/\s+/g, ' ').trim() : '';
    if (translated) map.set(index, translated);
  }
  if (map.size === 0) throw new Error(t(lang, 'err.translateBlocksEmpty'));
  return blocks.map((original, index) => map.get(index) ?? original);
}

export async function testDeepSeekConnection(
  settings: Settings,
  deps: AiDeps = {},
  lang: UiLang = aiLang(settings),
): Promise<ConnectionResult> {
  const started = Date.now();
  try {
    const text = await deepseekChat({
      apiKey: settings.deepseekApiKey,
      baseUrl: settings.baseUrl,
      model: settings.model,
      system: 'You are a connectivity probe. Answer with JSON only.',
      user: 'Reply with exactly: {"pong": true}',
      temperature: 0,
      maxTokens: 20,
      json: true,
      timeoutMs: 20000,
      retries: 0,
      fetchImpl: deps.fetchImpl,
      lang,
    });
    const ok = /pong/i.test(text);
    return {
      ok,
      model: settings.model,
      message: ok
        ? t(lang, 'conn.connected', { model: settings.model, ms: Date.now() - started })
        : t(lang, 'conn.unexpected', { model: settings.model, text: truncate(text, 80) }),
    };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

interface BalanceApiResponse {
  is_available?: boolean;
  balance_infos?: { currency?: string; total_balance?: string }[];
}

/** Read the remaining DeepSeek account balance (GET /user/balance). */
export async function fetchDeepSeekBalance(
  settings: Settings,
  deps: AiDeps = {},
  lang: UiLang = aiLang(settings),
): Promise<BalanceResult> {
  if (!settings.deepseekApiKey) return { ok: false, message: t(lang, 'err.noKey') };
  const doFetch = deps.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(balanceEndpoint(settings.baseUrl), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${settings.deepseekApiKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    const e = err as Error;
    const msg =
      e.name === 'TimeoutError' || e.name === 'AbortError'
        ? t(lang, 'err.timeout')
        : t(lang, 'err.network', { message: e.message });
    return { ok: false, message: msg };
  }
  const raw = await res.text();
  if (!res.ok) {
    let detail = '';
    try {
      detail = (JSON.parse(raw) as { error?: { message?: string } }).error?.message ?? '';
    } catch {
      detail = raw.slice(0, 200);
    }
    return { ok: false, message: errorMessageForStatus(res.status, detail, lang) };
  }
  try {
    const data = JSON.parse(raw) as BalanceApiResponse;
    const info = data.balance_infos?.[0];
    if (!info || typeof info.total_balance !== 'string') {
      return { ok: false, message: t(lang, 'err.badJson') };
    }
    return { ok: true, total: info.total_balance, currency: info.currency || 'CNY' };
  } catch {
    return { ok: false, message: t(lang, 'err.badJson') };
  }
}
