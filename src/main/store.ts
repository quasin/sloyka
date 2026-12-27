import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type {
  Article,
  Digest,
  Language,
  SerializedState,
  Settings,
  Source,
  SourceInput,
  State,
  StorageInfo,
} from '../shared/types';

export const DEFAULT_SETTINGS: Settings = {
  deepseekApiKey: '',
  mcpApiKey: '',
  model: 'deepseek-chat',
  baseUrl: 'https://api.deepseek.com',
  interests:
    'Artificial intelligence, software engineering, startups, technology, world news, science',
  language: 'auto',
  uiLanguage: 'auto',
  refreshMinutes: 30,
  autoSummarize: true,
};

interface PresetSource {
  name: string;
  url: string;
  category: string;
}

export const PRESET_SOURCES: PresetSource[] = [
  { name: 'Hacker News', url: 'https://hnrss.org/frontpage', category: 'Tech' },
  { name: 'BBC World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', category: 'World' },
  { name: 'The Verge', url: 'https://www.theverge.com/rss/index.xml', category: 'Tech' },
  { name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/index', category: 'Tech' },
  { name: 'TechCrunch', url: 'https://techcrunch.com/feed/', category: 'Startups' },
  { name: 'Meduza', url: 'https://meduza.io/rss/all', category: 'World' },
];

export const MAX_DIGESTS = 30;

export function sourceIdFor(url: string): string {
  return 'src_' + createHash('sha1').update(url.trim().toLowerCase()).digest('hex').slice(0, 10);
}

const TRACKING_QUERY_PARAM = /^(utm$|utm_.*|fbclid|gclid|yclid|ysclid|mc_cid|mc_eid|_hsenc|_hsmi|ref|ref_src|ref_url|igshid|spm)$/i;

export function articleIdFor(link: string, title: string): string {
  const raw = link.trim();
  let key: string;
  if (!raw) {
    key = title.trim().toLowerCase();
  } else {
    try {
      const url = new URL(raw);
      url.hash = '';
      // Drop only tracking parameters; identity params (e.g. ?t=123 on forums) must stay.
      for (const name of [...url.searchParams.keys()]) {
        if (TRACKING_QUERY_PARAM.test(name)) url.searchParams.delete(name);
      }
      key = url.toString().toLowerCase();
    } catch {
      key = raw.replace(/#.*$/, '').toLowerCase();
    }
  }
  return 'art_' + createHash('sha1').update(key).digest('hex').slice(0, 16);
}

export function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error('Not a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only http(s) feed URLs are supported');
  }
  if (!url.hostname || !url.hostname.includes('.')) {
    throw new Error('Feed URL must contain a valid host');
  }
  url.hash = '';
  return url.toString();
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function sanitizeSettings(base: Settings, patch: Partial<Settings>): Settings {
  const next: Settings = { ...base };
  if (typeof patch.deepseekApiKey === 'string') next.deepseekApiKey = patch.deepseekApiKey.trim();
  if (typeof patch.mcpApiKey === 'string') next.mcpApiKey = patch.mcpApiKey.trim();
  if (typeof patch.model === 'string' && patch.model.trim()) next.model = patch.model.trim();
  if (typeof patch.baseUrl === 'string' && patch.baseUrl.trim()) {
    try {
      const u = new URL(patch.baseUrl.trim());
      if (u.protocol === 'http:' || u.protocol === 'https:') next.baseUrl = patch.baseUrl.trim().replace(/\/+$/, '');
    } catch {
      /* keep previous */
    }
  }
  if (typeof patch.interests === 'string') next.interests = patch.interests.trim().slice(0, 4000);
  if (patch.language === 'en' || patch.language === 'ru' || patch.language === 'auto') {
    next.language = patch.language as Language;
  }
  if (patch.uiLanguage === 'en' || patch.uiLanguage === 'ru' || patch.uiLanguage === 'auto') {
    next.uiLanguage = patch.uiLanguage;
  }
  if (patch.refreshMinutes !== undefined) {
    next.refreshMinutes = clampNumber(patch.refreshMinutes, 0, 1440, base.refreshMinutes);
  }
  if (patch.autoSummarize !== undefined) next.autoSummarize = Boolean(patch.autoSummarize);
  return next;
}

export function serializeState(state: State): SerializedState {
  return {
    settings: {
      ...state.settings,
      deepseekApiKey: '',
      hasApiKey: state.settings.deepseekApiKey.length > 0,
      mcpApiKey: '',
      hasMcpKey: state.settings.mcpApiKey.length > 0,
    },
    sources: state.sources,
    articles: state.articles,
    digests: state.digests,
  };
}

function presetSources(now: number): Source[] {
  return PRESET_SOURCES.map((p) => ({
    id: sourceIdFor(p.url),
    name: p.name,
    url: p.url,
    category: p.category,
    enabled: true,
    addedAt: now,
  }));
}

export function createEmptyState(now = Date.now()): State {
  return {
    settings: { ...DEFAULT_SETTINGS },
    sources: presetSources(now),
    articles: [],
    digests: [],
  };
}

export class Store {
  readonly filePath: string;
  state: State;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(dataDir: string) {
    this.filePath = join(dataDir, 'state.json');
    mkdirSync(dirname(this.filePath), { recursive: true });
    this.state = this.load();
  }

  private load(): State {
    if (!existsSync(this.filePath)) {
      return createEmptyState();
    }
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<State>;
      const base = createEmptyState();
      return {
        settings: sanitizeSettings(base.settings, raw.settings ?? {}),
        sources: Array.isArray(raw.sources) ? raw.sources.filter(isSource).map((s) => ({ ...s })) : base.sources,
        articles: Array.isArray(raw.articles) ? raw.articles.filter(isArticle).map(normalizeArticle) : [],
        digests: Array.isArray(raw.digests) ? raw.digests.filter(isDigest).slice(0, MAX_DIGESTS) : [],
      };
    } catch (err) {
      console.error('[store] failed to read state, starting fresh:', err);
      const backup = this.filePath + '.corrupt-' + Date.now();
      try {
        renameSync(this.filePath, backup);
      } catch {
        /* ignore */
      }
      return createEmptyState();
    }
  }

  save(): void {
    const payload = JSON.stringify(this.state, null, 2);
    const tmp = this.filePath + '.tmp';
    writeFileSync(tmp, payload, 'utf8');
    try {
      chmodSync(tmp, 0o600);
    } catch {
      /* ignore */
    }
    renameSync(tmp, this.filePath);
  }

  scheduleSave(delayMs = 250): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        this.save();
      } catch (err) {
        console.error('[store] save failed:', err);
      }
    }, delayMs);
  }

  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.save();
  }

  updateSettings(patch: Partial<Settings>): Settings {
    this.state.settings = sanitizeSettings(this.state.settings, patch);
    this.scheduleSave();
    return this.state.settings;
  }

  addSource(input: SourceInput): Source {
    const url = normalizeUrl(input.url);
    const existing = this.state.sources.find((s) => s.url.toLowerCase() === url.toLowerCase());
    if (existing) throw new Error(`Source already exists: ${existing.name}`);
    let name = (input.name ?? '').trim();
    if (!name) {
      try {
        name = new URL(url).hostname.replace(/^www\./, '');
      } catch {
        name = url;
      }
    }
    const source: Source = {
      id: sourceIdFor(url),
      name: name.slice(0, 80),
      url,
      category: (input.category ?? 'General').trim().slice(0, 40) || 'General',
      enabled: true,
      addedAt: Date.now(),
    };
    this.state.sources.push(source);
    this.scheduleSave();
    return source;
  }

  renameSource(id: string, name: string): void {
    const src = this.state.sources.find((s) => s.id === id);
    if (!src) return;
    if (name.trim()) src.name = name.trim().slice(0, 80);
    this.scheduleSave();
  }

  removeSource(id: string): void {
    const idx = this.state.sources.findIndex((s) => s.id === id);
    if (idx < 0) return;
    this.state.sources.splice(idx, 1);
    this.state.articles = this.state.articles.filter((a) => a.sourceId !== id || a.starred);
    this.scheduleSave();
  }

  toggleSource(id: string, enabled?: boolean): Source {
    const src = this.state.sources.find((s) => s.id === id);
    if (!src) throw new Error('Source not found');
    src.enabled = enabled ?? !src.enabled;
    this.scheduleSave();
    return src;
  }

  markSourceFetched(id: string, error?: string, added = 0): void {
    const src = this.state.sources.find((s) => s.id === id);
    if (!src) return;
    src.lastFetchedAt = Date.now();
    src.lastError = error;
    if (added > 0) {
      src.lastFetchedAt = Date.now();
    }
    this.scheduleSave();
  }

  /** Insert new articles (deduped by id). Returns the newly added articles. */
  upsertArticles(incoming: Article[]): Article[] {
    const byId = new Map(this.state.articles.map((a) => [a.id, a]));
    const added: Article[] = [];
    for (const art of incoming) {
      const existing = byId.get(art.id);
      if (existing) {
        // Refresh mutable feed fields but keep user/AI state.
        existing.title = art.title || existing.title;
        existing.content = art.content || existing.content;
        existing.publishedAt = art.publishedAt || existing.publishedAt;
        existing.author = art.author ?? existing.author;
        existing.imageUrl = art.imageUrl ?? existing.imageUrl;
        existing.sourceName = art.sourceName || existing.sourceName;
        continue;
      }
      const fresh: Article = { ...art, read: false, starred: false, aiStatus: 'idle' };
      byId.set(fresh.id, fresh);
      this.state.articles.push(fresh);
      added.push(fresh);
    }
    if (added.length) this.scheduleSave();
    return added;
  }

  /** Total size/count of the app's state files (main state plus corrupt backups). */
  storageInfo(): StorageInfo {
    const dir = dirname(this.filePath);
    const prefix = basename(this.filePath);
    let bytes = 0;
    let files = 0;
    try {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.startsWith(prefix)) continue;
        try {
          const st = statSync(join(dir, entry.name));
          if (st.isFile()) {
            bytes += st.size;
            files++;
          }
        } catch {
          /* skip unreadable/vanished file */
        }
      }
    } catch {
      /* directory unreadable */
    }
    return { bytes, files };
  }

  getArticle(id: string): Article | undefined {
    return this.state.articles.find((a) => a.id === id);
  }

  patchArticle(id: string, patch: Partial<Article>): Article | undefined {
    const art = this.getArticle(id);
    if (!art) return undefined;
    Object.assign(art, patch);
    this.scheduleSave();
    return art;
  }

  markAllRead(): number {
    let n = 0;
    for (const a of this.state.articles) {
      if (!a.read) {
        a.read = true;
        n++;
      }
    }
    this.scheduleSave();
    return n;
  }

  addDigest(digest: Digest): void {
    this.state.digests.unshift(digest);
    this.state.digests = this.state.digests.slice(0, MAX_DIGESTS);
    this.scheduleSave();
  }

  deleteDigest(id: string): void {
    this.state.digests = this.state.digests.filter((d) => d.id !== id);
    this.scheduleSave();
  }
}

function isSource(v: unknown): v is Source {
  const s = v as Source;
  return !!s && typeof s.id === 'string' && typeof s.url === 'string' && typeof s.name === 'string';
}

function isArticle(v: unknown): v is Article {
  const a = v as Article;
  return !!a && typeof a.id === 'string' && typeof a.title === 'string' && typeof a.link === 'string';
}

function isDigest(v: unknown): v is Digest {
  const d = v as Digest;
  return !!d && typeof d.id === 'string' && Array.isArray(d.sections);
}

function normalizeArticle(a: Article): Article {
  return {
    ...a,
    read: Boolean(a.read),
    starred: Boolean(a.starred),
    aiStatus: a.aiStatus ?? 'idle',
    content: a.content ?? '',
    fetchedAt: a.fetchedAt ?? Date.now(),
    publishedAt: a.publishedAt ?? Date.now(),
  };
}
