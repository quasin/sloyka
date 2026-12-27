import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, net, protocol, shell, Tray } from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  analyzeArticleWithAi,
  fetchDeepSeekBalance,
  generateDigestWithAi,
  isRussianArticle,
  localAnalyze,
  localDigest,
  rankArticlesWithAi,
  testDeepSeekConnection,
  translateArticleWithAi,
  translateTextBlocksWithAi,
} from './ai';
import { DeepSeekError } from './deepseek';
import { fetchFeed, parseOpml } from './feeds';
import { cleanArticleHtml, fetchFullTextSingleHtml, translateArticleHtml } from './fulltext';
import { articleIdFor, serializeState, Store } from './store';
import { checkForUpdates, getUpdateStatus, initUpdater, installUpdate, stopUpdater, updatesSupported } from './updater';
import { resolveUiLanguage, t, type UiLang } from '../shared/i18n';
import {
  IPC,
  type AppEvent,
  type AppInfo,
  type Article,
  type BalanceResult,
  type ConnectionResult,
  type Digest,
  type FetchResult,
  type SerializedState,
  type Settings,
  type Source,
  type SourceInput,
  type StorageInfo,
} from '../shared/types';

let mainWindow: BrowserWindow | null = null;
let store: Store;
let dataDir = '';
let refreshing: Promise<FetchResult> | null = null;
let digesting = false;
let refreshTimer: NodeJS.Timeout | null = null;
let tray: Tray | null = null;

const summarizeInFlight = new Map<string, Promise<Article>>();
const fullTextInFlight = new Map<string, Promise<Article>>();
const fullTextTranslationInFlight = new Map<string, Promise<void>>();
const translationInFlight = new Map<string, Promise<void>>();
const aiPending = new Set<string>();
let aiBatchTotal = 0;
let aiBatchDone = 0;
let postAiRunning = false;
let postAiQueued = false;

const RANK_BATCH_SIZE = 50;
const AI_SUMMARY_CONCURRENCY = 3;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function broadcast(event: AppEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('app:event', event);
  }
}

function toast(kind: 'info' | 'success' | 'error', message: string): void {
  broadcast({ type: 'toast', kind, message });
}

function uiLang(): UiLang {
  return resolveUiLanguage(store.state.settings.uiLanguage, app.getLocale());
}

function effectiveSettings(): Settings {
  const s = store.state.settings;
  return {
    ...s,
    deepseekApiKey: s.deepseekApiKey || process.env.DEEPSEEK_API_KEY || '',
    mcpApiKey: s.mcpApiKey || process.env.SLOYKA_MCP_API_KEY || '',
    baseUrl: process.env.SLOYKA_DEEPSEEK_BASE_URL || s.baseUrl,
    // Russian interface means Russian AI output and Russian article translations.
    language: uiLang() === 'ru' ? 'ru' : s.language,
  };
}

function serialize(): SerializedState {
  const out = serializeState(store.state);
  const effective = effectiveSettings();
  out.settings.hasApiKey = effective.deepseekApiKey.length > 0;
  out.settings.hasMcpKey = effective.mcpApiKey.length > 0;
  return out;
}

function emitStateChanged(): void {
  broadcast({ type: 'state-changed' });
}

function emitArticle(article: Article): void {
  broadcast({ type: 'article-updated', article });
}

function requireArticle(id: string): Article {
  const article = store.getArticle(id);
  if (!article) throw new Error('Article not found');
  return article;
}

/** Resolve a file from the repo `assets/` folder in dev, or `resources/assets` when packaged. */
function assetPath(name: string): string {
  const base = app.isPackaged ? join(process.resourcesPath, 'assets') : join(__dirname, '../../assets');
  return join(base, name);
}

function openExternalSafe(rawUrl: string): void {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only http(s) links can be opened');
  }
  void shell.openExternal(url.toString());
}

const FULLTEXT_SCHEME = 'sloyka-fulltext';
protocol.registerSchemesAsPrivileged([
  {
    scheme: FULLTEXT_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

function fullTextDirPath(): string {
  return join(dataDir, 'fulltext');
}

function isSafeArticleFileId(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,80}$/.test(id);
}

function fullTextFilePath(id: string): string {
  if (!isSafeArticleFileId(id)) throw new Error('Invalid article id');
  return join(fullTextDirPath(), `${id}.html`);
}

function fullTextRuFilePath(id: string): string {
  if (!isSafeArticleFileId(id)) throw new Error('Invalid article id');
  return join(fullTextDirPath(), `${id}.ru.html`);
}

async function saveFullTextHtml(id: string, html: string): Promise<number> {
  const file = fullTextFilePath(id);
  await mkdir(fullTextDirPath(), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, html, 'utf8');
  await rename(tmp, file);
  return Date.now();
}

async function saveFullTextRuHtml(id: string, html: string): Promise<number> {
  const file = fullTextRuFilePath(id);
  await mkdir(fullTextDirPath(), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, html, 'utf8');
  await rename(tmp, file);
  return Date.now();
}

function registerFullTextProtocol(): void {
  const csp =
    "default-src 'none'; img-src data: blob: https: http:; style-src 'unsafe-inline' data:; font-src data: https: http:; media-src data: https: http:;";
  protocol.handle(FULLTEXT_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      const id = url.hostname === 'article' ? url.pathname.replace(/^\/+/, '') : '';
      if (!isSafeArticleFileId(id)) return new Response('Not found', { status: 404 });
      const wantRu = url.searchParams.get('lang') === 'ru';
      const ruFile = join(fullTextDirPath(), `${id}.ru.html`);
      const file = wantRu && existsSync(ruFile) ? ruFile : join(fullTextDirPath(), `${id}.html`);
      if (!existsSync(file)) return new Response('Not found', { status: 404 });
      const html = await readFile(file, 'utf8');
      return new Response(html, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': csp,
          'cache-control': 'no-store',
        },
      });
    } catch (err) {
      console.error('[fulltext] failed to serve saved article:', err);
      return new Response('Failed to load saved article', { status: 500 });
    }
  });
}

// ---------------------------------------------------------------------------
// Refresh & AI orchestration
// ---------------------------------------------------------------------------

function refreshFeeds(): Promise<FetchResult> {
  if (refreshing) return refreshing;
  refreshing = doRefreshFeeds().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function fetchIntoStore(source: Source): Promise<{ added: number; error?: string }> {
  let added = 0;
  let error: string | undefined;
  try {
    const feed = await fetchFeed(source.url);
    const now = Date.now();
    const articles: Article[] = feed.items.map((item) => {
      const link = item.link || source.url;
      return {
        id: articleIdFor(link, item.title),
        sourceId: source.id,
        sourceName: source.name,
        title: item.title,
        link,
        author: item.author,
        publishedAt: item.publishedAt,
        fetchedAt: now,
        content: item.content,
        imageUrl: item.imageUrl,
        read: false,
        starred: false,
        aiStatus: 'idle',
      };
    });
    added = store.upsertArticles(articles).length;
  } catch (err) {
    error = (err as Error).message;
  }
  store.markSourceFetched(source.id, error, added);
  return { added, error };
}

async function doRefreshFeeds(): Promise<FetchResult> {
  const sources = store.state.sources.filter((s) => s.enabled);
  const result: FetchResult = { added: 0, errors: 0, perSource: [] };
  if (sources.length === 0) {
    toast('info', t(uiLang(), 'main.noEnabledSources'));
    return result;
  }

  broadcast({ type: 'refresh-start', sources: sources.length });
  let done = 0;
  await Promise.all(
    sources.map(async (source) => {
      const { added, error } = await fetchIntoStore(source);
      if (error) result.errors++;
      result.added += added;
      result.perSource.push({ sourceId: source.id, name: source.name, added, error });
      done++;
      broadcast({
        type: 'refresh-progress',
        sourceName: source.name,
        added,
        error,
        done,
        total: sources.length,
      });
    }),
  );

  store.flush();
  broadcast({ type: 'refresh-done', added: result.added, errors: result.errors });
  emitStateChanged();

  // Kick off background AI work (not awaited so the UI updates immediately).
  void postRefreshAi();
  return result;
}

/** Refresh one channel's feed on demand (clicking its icon in the sidebar). */
async function refreshSingleSource(sourceId: string): Promise<FetchResult> {
  const source = store.state.sources.find((s) => s.id === sourceId);
  if (!source) throw new Error('Source not found');
  if (refreshing) {
    const full = await refreshing;
    const own = full.perSource.find((p) => p.sourceId === sourceId);
    return {
      added: own?.added ?? 0,
      errors: own?.error ? 1 : 0,
      perSource: own ? [own] : [],
    };
  }

  const result: FetchResult = { added: 0, errors: 0, perSource: [] };
  broadcast({ type: 'refresh-start', sources: 1 });
  const { added, error } = await fetchIntoStore(source);
  if (error) result.errors++;
  result.added = added;
  result.perSource.push({ sourceId: source.id, name: source.name, added, error });
  store.flush();
  broadcast({
    type: 'refresh-progress',
    sourceName: source.name,
    added,
    error,
    done: 1,
    total: 1,
  });
  broadcast({ type: 'refresh-done', added: result.added, errors: result.errors });
  emitStateChanged();
  void postRefreshAi();
  return result;
}

async function postRefreshAi(): Promise<void> {
  if (postAiRunning) {
    postAiQueued = true;
    return;
  }
  postAiRunning = true;
  try {
    do {
      postAiQueued = false;
      await runPostRefreshAi();
    } while (postAiQueued);
  } finally {
    postAiRunning = false;
  }
}

async function runPostRefreshAi(): Promise<void> {
  const settings = effectiveSettings();
  const hasKey = settings.deepseekApiKey.length > 0;

  // Score every unranked story so all cards show a relevance value.
  if (hasKey) {
    const unranked = [...store.state.articles]
      .filter((a) => typeof a.relevance !== 'number')
      .sort((a, b) => b.publishedAt - a.publishedAt)
      .map((a) => a.id);
    for (let i = 0; i < unranked.length; i += RANK_BATCH_SIZE) {
      try {
        await rankArticles(unranked.slice(i, i + RANK_BATCH_SIZE), false);
      } catch (err) {
        console.error('[ai] auto-rank failed:', (err as Error).message);
        break;
      }
    }
  } else {
    // Local mode: estimate relevance from the interest profile without an API call.
    let changed = false;
    for (const art of store.state.articles) {
      if (typeof art.relevance !== 'number') {
        art.relevance = localAnalyze(art, settings).relevance;
        changed = true;
      }
    }
    if (changed) {
      store.scheduleSave();
      emitStateChanged();
    }
  }

  if (hasKey && uiLang() === 'ru') {
    translateRecentMissing(12);
  }

  // Summarize every story that has not been analyzed yet, newest first, a few at a time.
  if (settings.autoSummarize) {
    const queue = [...store.state.articles]
      .filter((a) => a.aiStatus === 'idle')
      .sort((a, b) => b.publishedAt - a.publishedAt);
    const worker = async (): Promise<void> => {
      for (let art = queue.shift(); art; art = queue.shift()) {
        if (!effectiveSettings().autoSummarize) return;
        await scheduleSummarize(art.id, false);
      }
    };
    const workers = Math.min(AI_SUMMARY_CONCURRENCY, queue.length);
    await Promise.all(Array.from({ length: workers }, () => worker()));
  }
}

function scheduleSummarize(id: string, force: boolean): Promise<Article> {
  const existing = summarizeInFlight.get(id);
  if (existing) return existing;
  const article = requireArticle(id);
  if (!force && article.aiStatus === 'done') return Promise.resolve(article);

  aiPending.add(id);
  aiBatchTotal = Math.max(aiBatchTotal, aiBatchDone + aiPending.size);
  broadcast({ type: 'ai-progress', pending: aiPending.size, done: aiBatchDone, total: aiBatchTotal });

  const task = (async () => {
    const pending = store.patchArticle(id, { aiStatus: 'pending', aiError: undefined });
    if (pending) emitArticle(pending);

    const settings = effectiveSettings();
    if (settings.deepseekApiKey && uiLang() === 'ru') void ensureTranslation(id);
    let patch: Partial<Article>;
    try {
      if (!settings.deepseekApiKey) {
        patch = { ...localAnalyze(article, settings), aiStatus: 'done', aiError: undefined };
      } else {
        try {
          const analysis = await analyzeArticleWithAi(article, settings);
          patch = {
            ...analysis,
            aiStatus: 'done',
            aiError: undefined,
            summaryLang: settings.language === 'ru' ? 'ru' : 'auto',
          };
        } catch (err) {
          const message = (err as Error).message || 'AI request failed';
          patch = {
            ...localAnalyze(article, settings),
            aiStatus: 'error',
            aiError: message,
          };
        }
      }
    } catch (err) {
      patch = { aiStatus: 'error', aiError: (err as Error).message || 'Summarization failed' };
    }

    const updated = store.patchArticle(id, patch) ?? article;
    store.scheduleSave();
    emitArticle(updated);
    return updated;
  })();

  summarizeInFlight.set(id, task);
  void task.finally(() => {
    summarizeInFlight.delete(id);
    aiPending.delete(id);
    aiBatchDone++;
    if (aiPending.size === 0) {
      broadcast({ type: 'ai-progress', pending: 0, done: aiBatchDone, total: aiBatchTotal });
      aiBatchTotal = 0;
      aiBatchDone = 0;
    } else {
      broadcast({ type: 'ai-progress', pending: aiPending.size, done: aiBatchDone, total: aiBatchTotal });
    }
  });
  return task;
}

/** Patches the article to pending, starts translating the saved HTML tree into Russian in the background. */
function startFullTextTranslation(id: string, force = false): Article {
  const article = requireArticle(id);
  const settings = effectiveSettings();
  const origFile = fullTextFilePath(id);
  const ruFile = fullTextRuFilePath(id);
  if (!existsSync(origFile)) return article;
  if (!settings.deepseekApiKey) return article;

  if (!force) {
    if (existsSync(ruFile)) {
      if (article.fullTextRuStatus === 'done' && article.fullTextRuTranslated) return article;
      const updated =
        store.patchArticle(id, {
          fullTextRuStatus: 'done',
          fullTextRuError: undefined,
          fullTextRuSavedAt: article.fullTextRuSavedAt ?? Date.now(),
          fullTextRuTranslated: true,
        }) ?? article;
      store.scheduleSave();
      emitArticle(updated);
      return updated;
    }
    if (article.fullTextRuStatus === 'done' && article.fullTextRuTranslated === false) return article;
  }
  if (fullTextTranslationInFlight.has(id)) return store.getArticle(id) ?? article;

  const pending =
    store.patchArticle(id, { fullTextRuStatus: 'pending', fullTextRuError: undefined }) ?? article;
  store.scheduleSave();
  emitArticle(pending);

  const task = (async () => {
    try {
      const html = await readFile(origFile, 'utf8');
      const result = await translateArticleHtml(html, {
        translate: (blocks) =>
          translateTextBlocksWithAi(blocks, settings, {
            fetchImpl: ((input: string | URL | Request, init?: RequestInit) =>
              net.fetch(input instanceof URL ? input.toString() : input, init)) as typeof fetch,
          }),
      });
      let savedAt: number;
      if (result.translated) {
        savedAt = await saveFullTextRuHtml(id, result.html);
      } else {
        savedAt = Date.now();
        // Already Russian (or nothing translatable): keep serving the original file.
        try {
          await unlink(ruFile);
        } catch {
          /* no stale translation file to remove */
        }
      }
      const updated =
        store.patchArticle(id, {
          fullTextRuStatus: 'done',
          fullTextRuError: undefined,
          fullTextRuSavedAt: savedAt,
          fullTextRuTranslated: result.translated,
        }) ?? pending;
      store.scheduleSave();
      emitArticle(updated);
    } catch (err) {
      const message = (err as Error).message || 'Full article translation failed';
      const failed =
        store.patchArticle(id, { fullTextRuStatus: 'error', fullTextRuError: message }) ?? pending;
      store.scheduleSave();
      emitArticle(failed);
    }
  })();
  fullTextTranslationInFlight.set(id, task);
  void task.finally(() => fullTextTranslationInFlight.delete(id));
  return pending;
}

function fetchFullArticle(id: string, force = false): Promise<Article> {
  const article = requireArticle(id);
  const file = fullTextFilePath(id);
  if (!force && existsSync(file)) {
    return (async () => {
      let updated = article;
      let savedAt = article.fullTextSavedAt;
      // Files saved by older versions lack the cleaning pass (and its marker): clean them in place once.
      try {
        const existingHtml = await readFile(file, 'utf8');
        if (!existingHtml.includes('id="sloyka-clean"')) {
          const cleaned = cleanArticleHtml(existingHtml);
          const marker = '<style id="sloyka-clean"></style>';
          const marked = /<\/head>/i.test(cleaned)
            ? cleaned.replace(/<\/head>/i, `${marker}</head>`)
            : marker + cleaned;
          if (marked !== existingHtml) {
            savedAt = await saveFullTextHtml(id, marked);
          }
        }
      } catch (err) {
        console.error('[fulltext] failed to migrate saved article:', (err as Error).message);
      }
      if (article.fullTextStatus !== 'done' || updated.fullTextSavedAt !== savedAt) {
        updated =
          store.patchArticle(id, {
            fullTextStatus: 'done',
            fullTextError: undefined,
            fullTextSavedAt: savedAt ?? article.fullTextSavedAt ?? Date.now(),
          }) ?? article;
        store.scheduleSave();
        emitArticle(updated);
      }
      const settings = effectiveSettings();
      if (
        uiLang() === 'ru' &&
        settings.deepseekApiKey &&
        updated.fullTextRuStatus !== 'done' &&
        updated.fullTextRuStatus !== 'pending' &&
        updated.fullTextRuStatus !== 'error'
      ) {
        updated = startFullTextTranslation(id, false);
      }
      return updated;
    })();
  }
  const existing = fullTextInFlight.get(id);
  if (existing) return existing;

  const task = (async () => {
    const settings = effectiveSettings();
    if (!settings.mcpApiKey) {
      const message = t(uiLang(), 'fulltext.noKey');
      const failed = store.patchArticle(id, { fullTextStatus: 'error', fullTextError: message }) ?? article;
      store.scheduleSave();
      emitArticle(failed);
      throw new Error(message);
    }
    const pending = store.patchArticle(id, { fullTextStatus: 'pending', fullTextError: undefined });
    if (pending) emitArticle(pending);
    try {
      const result = await fetchFullTextSingleHtml(article.link, settings.mcpApiKey, {
        fetchImpl: (input, init) => net.fetch(input, init),
      });
      const savedAt = await saveFullTextHtml(id, result.html);
      const updated =
        store.patchArticle(id, {
          fullTextStatus: 'done',
          fullTextError: undefined,
          fullTextSavedAt: savedAt,
        }) ?? article;
      store.scheduleSave();
      emitArticle(updated);
      if (uiLang() === 'ru' && effectiveSettings().deepseekApiKey) {
        return startFullTextTranslation(id, true);
      }
      return updated;
    } catch (err) {
      const message = (err as Error).message || 'Full article fetch failed';
      const failed = store.patchArticle(id, { fullTextStatus: 'error', fullTextError: message }) ?? article;
      store.scheduleSave();
      emitArticle(failed);
      throw new Error(message);
    }
  })();
  fullTextInFlight.set(id, task);
  task.then(
    () => fullTextInFlight.delete(id),
    () => fullTextInFlight.delete(id),
  );
  return task;
}

function ensureTranslation(id: string): Promise<void> {
  const existing = translationInFlight.get(id);
  if (existing) return existing;
  const settings = effectiveSettings();
  const article = store.getArticle(id);
  if (!article || !settings.deepseekApiKey || uiLang() !== 'ru') return Promise.resolve();
  if (isRussianArticle(article)) return Promise.resolve();
  if (article.translationStatus === 'done' && article.ruTitle) return Promise.resolve();

  const task = (async () => {
    const pending = store.patchArticle(id, { translationStatus: 'pending', translationError: undefined });
    if (pending) emitArticle(pending);
    try {
      const result = await translateArticleWithAi(article, settings);
      const updated = store.patchArticle(id, {
        ruTitle: result.title,
        ruContent: result.content,
        translationStatus: 'done',
        translationError: undefined,
      });
      if (updated) emitArticle(updated);
    } catch (err) {
      const failed = store.patchArticle(id, {
        translationStatus: 'error',
        translationError: (err as Error).message || 'Translation failed',
      });
      if (failed) emitArticle(failed);
    }
    store.scheduleSave();
  })();

  translationInFlight.set(id, task);
  void task.finally(() => translationInFlight.delete(id));
  return task;
}

/** Re-run AI summaries in Russian for stories whose existing summary was produced with another language rule. */
function refreshRussianSummaries(limit = 12): void {
  const settings = effectiveSettings();
  if (uiLang() !== 'ru' || !settings.deepseekApiKey) return;
  const candidates = [...store.state.articles]
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .filter((a) => a.aiStatus === 'done' && a.summaryLang !== 'ru')
    .slice(0, limit);
  for (const art of candidates) scheduleSummarize(art.id, true);
}

/** Queue Russian translations for the newest full articles that do not have one yet. */
function translateRecentFullTexts(limit = 6): void {
  const settings = effectiveSettings();
  if (uiLang() !== 'ru' || !settings.deepseekApiKey) return;
  const candidates = [...store.state.articles]
    .filter(
      (a) =>
        a.fullTextStatus === 'done' &&
        a.fullTextRuStatus !== 'done' &&
        a.fullTextRuStatus !== 'pending' &&
        a.fullTextRuStatus !== 'error' &&
        existsSync(fullTextFilePath(a.id)),
    )
    .sort((a, b) => (b.fullTextSavedAt ?? 0) - (a.fullTextSavedAt ?? 0))
    .slice(0, limit);
  for (const art of candidates) startFullTextTranslation(art.id, false);
}

/** Queue Russian translations for the newest articles that do not have one yet. */
function translateRecentMissing(limit = 12): void {
  const settings = effectiveSettings();
  if (uiLang() !== 'ru' || !settings.deepseekApiKey) return;
  const candidates = [...store.state.articles]
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .filter(
      (a) =>
        !isRussianArticle(a) &&
        a.translationStatus !== 'pending' &&
        !(a.translationStatus === 'done' && a.ruTitle),
    )
    .slice(0, limit);
  for (const art of candidates) void ensureTranslation(art.id);
}

async function summarizeArticle(id: string, force: boolean): Promise<Article> {
  const article = requireArticle(id);
  if (!force && article.aiStatus === 'done') return article;
  return scheduleSummarize(id, true);
}

async function rankArticles(ids: string[], onlyUnranked: boolean): Promise<{ updated: number }> {
  const settings = effectiveSettings();
  if (!settings.deepseekApiKey) throw new Error(t(uiLang(), 'main.rankNoKey'));
  const targets = ids
    .map((id) => store.getArticle(id))
    .filter((a): a is Article => !!a)
    .filter((a) => !onlyUnranked || typeof a.relevance !== 'number')
    .slice(0, 50);
  if (targets.length === 0) return { updated: 0 };

  const scores = await rankArticlesWithAi(targets, settings);
  let updated = 0;
  for (const [id, score] of scores) {
    const art = store.getArticle(id);
    if (!art) continue;
    art.relevance = score.relevance;
    if (score.tags.length) art.tags = score.tags;
    if (score.category) art.category = score.category;
    updated++;
  }
  store.scheduleSave();
  emitStateChanged();
  return { updated };
}

async function generateDigest(): Promise<Digest> {
  if (digesting) throw new Error(t(uiLang(), 'main.digestBusy'));
  const articles = [...store.state.articles];
  if (articles.length === 0) throw new Error(t(uiLang(), 'main.noArticlesForDigest'));
  const settings = effectiveSettings();
  const ranked = articles
    .sort((a, b) => (b.relevance ?? 0) - (a.relevance ?? 0) || b.publishedAt - a.publishedAt)
    .slice(0, 25);

  digesting = true;
  broadcast({ type: 'ai-progress', pending: 1, done: 0, total: 1 });
  try {
    const now = Date.now();
    let digest: Digest;
    if (settings.deepseekApiKey) {
      digest = await generateDigestWithAi(ranked, settings, {}, now);
    } else {
      digest = localDigest(ranked, settings, now);
    }
    store.addDigest(digest);
    store.flush();
    broadcast({ type: 'digest-updated', digest });
    emitStateChanged();
    return digest;
  } finally {
    digesting = false;
    broadcast({ type: 'ai-progress', pending: 0, done: 1, total: 1 });
  }
}

// ---------------------------------------------------------------------------
// Scheduler
// ---------------------------------------------------------------------------

function restartScheduler(): void {
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  const minutes = store.state.settings.refreshMinutes;
  const anyEnabled = store.state.sources.some((s) => s.enabled);
  if (!minutes || minutes <= 0 || !anyEnabled) return;

  // Anchor the schedule to the last fetch time instead of the app launch time, so a
  // restart doesn't push the next automatic refresh a full interval into the future.
  const latest = Math.max(0, ...store.state.sources.map((s) => s.lastFetchedAt ?? 0));
  const due = latest > 0 ? latest + minutes * 60_000 : Date.now() + 1200;
  const delay = Math.max(500, due - Date.now());

  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    void refreshFeeds()
      .catch((err) => console.error('[refresh] scheduled refresh failed:', err))
      .finally(() => restartScheduler());
  }, delay);
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

function registerIpc(): void {
  ipcMain.handle(IPC.getState, () => serialize());

  ipcMain.handle(IPC.updateSettings, (_e, patch: Partial<Settings>) => {
    const before = store.state.settings.refreshMinutes;
    store.updateSettings(patch ?? {});
    if (store.state.settings.refreshMinutes !== before) restartScheduler();
    store.flush();
    refreshTrayMenu();
    emitStateChanged();
    // Switching to (or saving with) the Russian interface: translate recent stories when a key exists.
    const settings = effectiveSettings();
    if (uiLang() === 'ru' && settings.deepseekApiKey) {
      translateRecentMissing(15);
      refreshRussianSummaries(12);
      translateRecentFullTexts(6);
    }
    // Apply saved key / interests / auto-summarize to stories that are still unranked or unsummarized.
    void postRefreshAi();
    return serialize();
  });

  ipcMain.handle(IPC.testConnection, async (_e, draft?: Partial<Settings>): Promise<ConnectionResult> => {
    const base = effectiveSettings();
    const merged: Settings = {
      ...base,
      ...(draft ?? {}),
      deepseekApiKey:
        (draft && typeof draft.deepseekApiKey === 'string' && draft.deepseekApiKey.trim()) || base.deepseekApiKey,
    };
    return testDeepSeekConnection(merged);
  });

  ipcMain.handle(IPC.getBalance, (): Promise<BalanceResult> => {
    const settings = effectiveSettings();
    if (!settings.deepseekApiKey) return Promise.resolve({ ok: false, message: t(uiLang(), 'err.noKey') });
    return fetchDeepSeekBalance(settings);
  });

  ipcMain.handle(IPC.addSource, async (_e, input: SourceInput): Promise<Source> => {
    if (!input || typeof input.url !== 'string' || !input.url.trim()) {
      throw new Error(t(uiLang(), 'addSource.urlRequired'));
    }
    const source = store.addSource(input);
    try {
      const feed = await fetchFeed(source.url, { maxItems: 1, timeoutMs: 15000 });
      if (!input.name || !input.name.trim()) store.renameSource(source.id, feed.title);
      const fresh = store.state.sources.find((s) => s.id === source.id) ?? source;
      fresh.lastFetchedAt = Date.now();
      fresh.lastError = undefined;
      store.flush();
      restartScheduler();
      emitStateChanged();
      toast('success', t(uiLang(), 'main.sourceAdded', { name: fresh.name }));
      return fresh;
    } catch (err) {
      store.removeSource(source.id);
      store.flush();
      const message = (err as Error).message;
      emitStateChanged();
      throw new Error(t(uiLang(), 'main.addSourceFailed', { error: message }));
    }
  });

  ipcMain.handle(IPC.removeSource, (_e, id: string) => {
    store.removeSource(id);
    store.flush();
    restartScheduler();
    emitStateChanged();
  });

  ipcMain.handle(IPC.toggleSource, (_e, id: string, enabled?: boolean) => {
    const src = store.toggleSource(id, enabled);
    store.flush();
    restartScheduler();
    emitStateChanged();
    return src;
  });

  ipcMain.handle(IPC.pickOpml, async (): Promise<{ imported: number } | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow;
    const options: Electron.OpenDialogOptions = {
      title: 'Import OPML subscriptions',
      properties: ['openFile'],
      filters: [{ name: 'OPML', extensions: ['opml', 'xml'] }],
    };
    const chosen = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (chosen.canceled || chosen.filePaths.length === 0) return null;
    const xml = await readFile(chosen.filePaths[0], 'utf8');
    const outlines = parseOpml(xml);
    let imported = 0;
    for (const o of outlines) {
      try {
        store.addSource({ name: o.name, url: o.url, category: o.category });
        imported++;
      } catch {
        /* skip duplicates / invalid */
      }
    }
    store.flush();
    emitStateChanged();
    const lang = uiLang();
    toast(
      imported ? 'success' : 'info',
      imported ? t(lang, 'main.opmlImported', { count: imported }) : t(lang, 'main.opmlNone'),
    );
    return { imported };
  });

  ipcMain.handle(IPC.fetchFeeds, () => refreshFeeds());
  ipcMain.handle(IPC.refreshSource, (_e, id: string) => refreshSingleSource(id));

  ipcMain.handle(IPC.summarizeArticle, (_e, id: string, force?: boolean) => summarizeArticle(id, Boolean(force)));
  ipcMain.handle(IPC.fetchFullArticle, (_e, id: string, force?: boolean) => fetchFullArticle(id, Boolean(force)));
  ipcMain.handle(IPC.translateFullArticle, (_e, id: string, force?: boolean) => {
    const article = startFullTextTranslation(id, Boolean(force));
    store.flush();
    return article;
  });

  ipcMain.handle(IPC.rankArticles, async () => {
    const ids = [...store.state.articles]
      .sort((a, b) => b.publishedAt - a.publishedAt)
      .slice(0, 50)
      .map((a) => a.id);
    const res = await rankArticles(ids, false);
    if (res.updated === 0) throw new Error(t(uiLang(), 'main.rankNoScores'));
    toast('success', t(uiLang(), 'main.ranked', { count: res.updated }));
    return res;
  });

  ipcMain.handle(IPC.generateDigest, () => generateDigest());

  ipcMain.handle(IPC.deleteDigest, (_e, id: string) => {
    store.deleteDigest(id);
    store.flush();
    emitStateChanged();
  });

  ipcMain.handle(IPC.updateArticle, (_e, id: string, patch: { read?: boolean; starred?: boolean }) => {
    const clean: Partial<Article> = {};
    if (typeof patch?.read === 'boolean') clean.read = patch.read;
    if (typeof patch?.starred === 'boolean') clean.starred = patch.starred;
    const updated = store.patchArticle(id, clean);
    if (!updated) throw new Error('Article not found');
    store.scheduleSave();
    emitArticle(updated);
    return updated;
  });

  ipcMain.handle(IPC.markAllRead, () => {
    const n = store.markAllRead();
    store.flush();
    emitStateChanged();
    return n;
  });

  ipcMain.handle(IPC.openExternal, (_e, url: string) => {
    openExternalSafe(url);
  });

  ipcMain.handle(IPC.getAppInfo, (): AppInfo => {
    return {
      version: app.getVersion(),
      dataDir,
      hasEnvKey: Boolean(process.env.DEEPSEEK_API_KEY),
      platform: process.platform,
      updatesSupported: updatesSupported(),
    };
  });

  ipcMain.handle(IPC.getUpdateStatus, () => getUpdateStatus());
  ipcMain.handle(IPC.checkUpdates, () => checkForUpdates());
  ipcMain.handle(IPC.installUpdate, () => installUpdate());
  ipcMain.handle(IPC.getStorageInfo, (): StorageInfo => store.storageInfo());
}

// ---------------------------------------------------------------------------
// Tray (minimize to tray)
// ---------------------------------------------------------------------------

function trayImage(): Electron.NativeImage | null {
  const onMac = process.platform === 'darwin';
  const file = onMac ? 'trayTemplate.png' : 'tray.png';
  const full = assetPath(file);
  if (!existsSync(full)) return null;
  const image = nativeImage.createFromPath(full);
  if (image.isEmpty()) return null;
  if (onMac) image.setTemplateImage(true);
  return image;
}

function buildTrayMenu(): Electron.Menu {
  const lang = uiLang();
  return Menu.buildFromTemplate([
    { label: t(lang, 'tray.show'), click: () => showMainWindow() },
    { label: t(lang, 'tray.hide'), click: () => hideMainWindow() },
    { type: 'separator' },
    { label: t(lang, 'tray.refresh'), click: () => void refreshFeeds().catch((err) => console.error('[refresh] tray refresh failed:', err)) },
    { type: 'separator' },
    { label: t(lang, 'tray.quit'), click: () => app.quit() },
  ]);
}

function refreshTrayMenu(): void {
  if (tray && !tray.isDestroyed()) tray.setContextMenu(buildTrayMenu());
}

function ensureTray(): boolean {
  if (tray && !tray.isDestroyed()) {
    refreshTrayMenu();
    return true;
  }
  const image = trayImage();
  if (!image) return false;
  try {
    tray = new Tray(image);
  } catch (err) {
    console.error('[tray] could not create tray icon:', (err as Error).message);
    tray = null;
    return false;
  }
  tray.setToolTip(t(uiLang(), 'app.name'));
  refreshTrayMenu();
  tray.on('click', () => showMainWindow());
  tray.on('double-click', () => showMainWindow());
  return true;
}

function destroyTray(): void {
  if (tray && !tray.isDestroyed()) tray.destroy();
  tray = null;
}

/** Hide the main window to the tray (keeps the tray icon visible). */
function hideMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!ensureTray()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.hide();
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
  }
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
}

// ---------------------------------------------------------------------------
// Window & lifecycle
// ---------------------------------------------------------------------------

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    backgroundColor: '#12100e',
    title: 'Sloyka — Fresh News',
    autoHideMenuBar: true,
    icon: process.platform === 'linux' ? assetPath('icon.png') : undefined,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('minimize', () => {
    // Minimizing hides the window to the tray; if the tray is unavailable (no icon/unsupported DE)
    // the window just minimizes normally.
    if (!ensureTray()) return;
    setImmediate(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.restore();
      mainWindow.hide();
    });
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      openExternalSafe(url);
    } catch {
      /* ignore */
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-frame-navigate', (details) => {
    if (details.url.startsWith(`${FULLTEXT_SCHEME}://`) || details.url === 'about:blank') return;
    details.preventDefault();
    try {
      openExternalSafe(details.url);
    } catch {
      /* ignore */
    }
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow?.webContents.getURL() ?? '';
    if (url !== current) {
      event.preventDefault();
      try {
        openExternalSafe(url);
      } catch {
        /* ignore */
      }
    }
  });

  void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  if (process.env.SLOYKA_DEVTOOLS === '1') {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
}

function buildMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About Sloyka',
          click: () => {
            void dialog.showMessageBox({
              type: 'info',
              title: 'Sloyka — Fresh News',
              message: 'Sloyka — Fresh News',
              detail: 'Personal news AI aggregator\nElectron + TypeScript + DeepSeek\n\nData folder: ' + dataDir,
            });
          },
        },
        {
          label: 'Check for Updates…',
          click: () => {
            void checkForUpdates().then((res) => {
              const lang = uiLang();
              let detail = '';
              if (res.state === 'up-to-date') detail = t(lang, 'update.upToDate');
              else if (res.state === 'available' || res.state === 'downloading' || res.state === 'downloaded') {
                detail = t(lang, 'update.downloaded', { version: res.version ?? '' });
              } else if (res.state === 'unsupported') detail = t(lang, 'update.unsupported');
              else if (res.state === 'error') detail = t(lang, 'update.error', { error: res.message ?? '' });
              else detail = t(lang, 'update.checking');
              void dialog.showMessageBox({
                type: res.state === 'error' ? 'error' : 'info',
                title: t(lang, 'update.check'),
                message: 'Sloyka — Fresh News',
                detail,
              });
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });

  app.whenReady().then(() => {
    dataDir = process.env.SLOYKA_DATA_DIR || app.getPath('userData');
    store = new Store(dataDir);
    registerFullTextProtocol();
    registerIpc();
    initUpdater((update) => broadcast({ type: 'update-status', update }));
    buildMenu();
    ensureTray();
    createWindow();
    restartScheduler();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showMainWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    try {
      store?.flush();
    } catch {
      /* ignore */
    }
    destroyTray();
    stopUpdater();
  });
}

// Keep linter aware DeepSeekError is part of the public surface for error typing.
export { DeepSeekError };
