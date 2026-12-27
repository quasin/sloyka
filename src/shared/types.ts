import type { UiLanguageSetting } from './i18n';

export type AiStatus = 'idle' | 'pending' | 'done' | 'error';
export type Sentiment = 'positive' | 'negative' | 'neutral' | 'mixed';
export type Language = 'en' | 'ru' | 'auto';

export interface Source {
  id: string;
  name: string;
  url: string;
  category: string;
  enabled: boolean;
  addedAt: number;
  lastFetchedAt?: number;
  lastError?: string;
}

export interface Article {
  id: string;
  sourceId: string;
  sourceName: string;
  title: string;
  link: string;
  author?: string;
  publishedAt: number;
  fetchedAt: number;
  content: string;
  imageUrl?: string;
  read: boolean;
  starred: boolean;
  aiStatus: AiStatus;
  aiError?: string;
  ruTitle?: string;
  ruContent?: string;
  translationStatus?: AiStatus;
  translationError?: string;
  summary?: string[];
  keyPoints?: string[];
  tags?: string[];
  relevance?: number;
  whyItMatters?: string;
  sentiment?: Sentiment;
  category?: string;
  aiModel?: string;
  /** Language rule used for the AI summary ('ru' = Russian output, 'auto' = match article). */
  summaryLang?: string;
  /** Status of the saved single-file full article HTML (fetched via 2Captcha MCP). */
  fullTextStatus?: FullTextStatus;
  fullTextError?: string;
  fullTextSavedAt?: number;
  /** Status of the Russian translation of the saved full article HTML. */
  fullTextRuStatus?: FullTextStatus;
  fullTextRuError?: string;
  fullTextRuSavedAt?: number;
  /** True when the Russian full-article file was produced by translation (not an already-Russian page). */
  fullTextRuTranslated?: boolean;
}

export type FullTextStatus = 'pending' | 'done' | 'error';

export interface Settings {
  deepseekApiKey: string;
  /** 2Captcha MCP API key used to render full articles into single-file HTML. */
  mcpApiKey: string;
  model: string;
  baseUrl: string;
  interests: string;
  language: Language;
  uiLanguage: UiLanguageSetting;
  refreshMinutes: number;
  autoSummarize: boolean;
}

export interface DigestItem {
  title: string;
  summary: string;
  articleIds: string[];
}

export interface DigestSection {
  heading: string;
  items: DigestItem[];
}

export interface Digest {
  id: string;
  createdAt: number;
  title: string;
  intro: string;
  sections: DigestSection[];
  articleIds: string[];
  model: string;
}

export interface State {
  settings: Settings;
  sources: Source[];
  articles: Article[];
  digests: Digest[];
}

export interface SerializedState {
  settings: Settings & { hasApiKey: boolean; hasMcpKey: boolean };
  sources: Source[];
  articles: Article[];
  digests: Digest[];
}

export type SourceInput = { name?: string; url: string; category?: string };

export type AppEvent =
  | { type: 'state-changed' }
  | { type: 'refresh-start'; sources: number }
  | { type: 'refresh-progress'; sourceName: string; added: number; error?: string; done: number; total: number }
  | { type: 'refresh-done'; added: number; errors: number }
  | { type: 'article-updated'; article: Article }
  | { type: 'digest-updated'; digest: Digest }
  | { type: 'ai-progress'; pending: number; done: number; total: number }
  | { type: 'update-status'; update: UpdateStatus }
  | { type: 'toast'; kind: 'info' | 'success' | 'error'; message: string };

export interface FetchResult {
  added: number;
  errors: number;
  perSource: { sourceId: string; name: string; added: number; error?: string }[];
}

export interface ConnectionResult {
  ok: boolean;
  message: string;
  model?: string;
}

export interface BalanceResult {
  ok: boolean;
  total?: string;
  currency?: string;
  message?: string;
}

export interface StorageInfo {
  bytes: number;
  files: number;
}

export const IPC = {
  getState: 'state:get',
  updateSettings: 'settings:update',
  testConnection: 'settings:test',
  getBalance: 'ai:balance',
  getStorageInfo: 'storage:info',
  addSource: 'sources:add',
  removeSource: 'sources:remove',
  toggleSource: 'sources:toggle',
  fetchFeeds: 'feeds:fetch',
  refreshSource: 'feeds:refresh-source',
  summarizeArticle: 'ai:summarize',
  fetchFullArticle: 'fulltext:fetch',
  translateFullArticle: 'fulltext:translate',
  rankArticles: 'ai:rank',
  generateDigest: 'ai:digest',
  deleteDigest: 'digest:delete',
  updateArticle: 'article:update',
  markAllRead: 'articles:mark-all-read',
  openExternal: 'app:open-external',
  getAppInfo: 'app:info',
  pickOpml: 'sources:import-opml',
  getUpdateStatus: 'updates:status',
  checkUpdates: 'updates:check',
  installUpdate: 'updates:install',
} as const;

export type UpdateState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'up-to-date'
  | 'unsupported'
  | 'error';

export interface UpdateStatus {
  state: UpdateState;
  currentVersion: string;
  version?: string;
  percent?: number;
  message?: string;
}

export interface AppInfo {
  version: string;
  dataDir: string;
  hasEnvKey: boolean;
  platform: string;
  updatesSupported: boolean;
}

export interface SloykaApi {
  getState(): Promise<SerializedState>;
  updateSettings(patch: Partial<Settings>): Promise<SerializedState>;
  testConnection(draft?: Partial<Settings>): Promise<ConnectionResult>;
  getBalance(): Promise<BalanceResult>;
  getStorageInfo(): Promise<StorageInfo>;
  addSource(input: SourceInput): Promise<Source>;
  removeSource(id: string): Promise<void>;
  toggleSource(id: string, enabled?: boolean): Promise<Source>;
  importOpml(): Promise<{ imported: number } | null>;
  fetchFeeds(): Promise<FetchResult>;
  refreshSource(id: string): Promise<FetchResult>;
  summarizeArticle(id: string, force?: boolean): Promise<Article>;
  fetchFullArticle(id: string, force?: boolean): Promise<Article>;
  translateFullArticle(id: string, force?: boolean): Promise<Article>;
  rankArticles(): Promise<{ updated: number }>;
  generateDigest(): Promise<Digest>;
  deleteDigest(id: string): Promise<void>;
  updateArticle(id: string, patch: { read?: boolean; starred?: boolean }): Promise<Article>;
  markAllRead(): Promise<number>;
  openExternal(url: string): Promise<void>;
  getAppInfo(): Promise<AppInfo>;
  getUpdateStatus(): Promise<UpdateStatus>;
  checkForUpdates(): Promise<UpdateStatus>;
  installUpdate(): Promise<void>;
  onEvent(callback: (event: AppEvent) => void): () => void;
}
