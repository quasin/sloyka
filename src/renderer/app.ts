import {
  digestsLabel,
  errorsLabel,
  resolveUiLanguage,
  sourcesLabel,
  storiesLabel,
  t,
  type MessageKey,
  type UiLang,
  type UiLanguageSetting,
} from '../shared/i18n';
import type {
  AppEvent,
  AppInfo,
  Article,
  BalanceResult,
  Digest,
  SerializedState,
  Settings,
  SloykaApi,
  Source,
  StorageInfo,
  UpdateStatus,
} from '../shared/types';

declare global {
  interface Window {
    sloyka: SloykaApi;
  }
}

const api = window.sloyka;

type View = 'for-you' | 'all' | 'starred' | 'digest';
type SortMode = 'for-you' | 'newest';

interface SettingsDraft {
  apiKey: string;
  mcpKey: string;
  model: string;
  baseUrl: string;
  interests: string;
  uiLanguage: UiLanguageSetting;
  refreshMinutes: string;
  autoSummarize: boolean;
}

// ---------------------------------------------------------------------------
// Icons (inline SVG)
// ---------------------------------------------------------------------------

const icons = {
  sparkles:
    '<svg viewBox="0 0 24 24"><path d="M12 3l1.8 4.9L18.7 9.7l-4.9 1.8L12 16.4l-1.8-4.9L5.3 9.7l4.9-1.8L12 3z"/><path d="M19 15l.9 2.4 2.4.9-2.4.9L19 21.6l-.9-2.4-2.4-.9 2.4-.9L19 15z"/></svg>',
  layers:
    '<svg viewBox="0 0 24 24"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 3.4l2.6 5.3 5.9.9-4.2 4.1 1 5.8L12 16.8l-5.3 2.7 1-5.8L3.5 9.6l5.9-.9L12 3.4z"/></svg>',
  digest:
    '<svg viewBox="0 0 24 24"><path d="M5 4h14v16H5z"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M20 11a8 8 0 10-2.3 5.7M20 5v6h-6"/></svg>',
  x: '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M15 5l-7 7 7 7"/></svg>',
  external:
    '<svg viewBox="0 0 24 24" width="14" height="14"><path d="M14 4h6v6M20 4l-9 9M18 14v5H5V6h5"/></svg>',
  trash:
    '<svg viewBox="0 0 24 24" width="14" height="14"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  inbox:
    '<svg viewBox="0 0 24 24"><path d="M4 13l2.5-8h11L20 13v6H4v-6z"/><path d="M4 13h5l1 2h4l1-2h5"/></svg>',
  search:
    '<svg viewBox="0 0 24 24" width="18" height="18"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  bolt: '<svg viewBox="0 0 24 24" width="14" height="14"><path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z"/></svg>',
  settings:
    '<svg viewBox="0 0 24 24" width="15" height="15"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 00.3 1.9l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.9-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.2a1.7 1.7 0 00-1-1.5 1.7 1.7 0 00-1.9.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.9 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.2a1.7 1.7 0 001.5-1 1.7 1.7 0 00-.3-1.9l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.9.3h.1a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.2a1.7 1.7 0 001 1.5 1.7 1.7 0 001.9-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.9v.1a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.2a1.7 1.7 0 00-1.5 1z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M12 5v14M5 12h14"/></svg>',
  upload:
    '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M12 3v11m0 0l-4-4m4 4l4-4M4 17v3h16v-3"/></svg>',
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const EMPTY_SETTINGS: Settings & { hasApiKey: boolean; hasMcpKey: boolean } = {
  deepseekApiKey: '',
  mcpApiKey: '',
  model: 'deepseek-chat',
  baseUrl: 'https://api.deepseek.com',
  interests: '',
  language: 'auto',
  uiLanguage: 'auto',
  refreshMinutes: 30,
  autoSummarize: true,
  hasApiKey: false,
  hasMcpKey: false,
};

let state: SerializedState = {
  settings: EMPTY_SETTINGS,
  sources: [],
  articles: [],
  digests: [],
};
let appInfo: AppInfo | null = null;
let updateStatus: UpdateStatus = { state: 'idle', currentVersion: '' };
let view: View = 'for-you';
let sortMode: SortMode = 'for-you';
let selectedId: string | null = null;
let previousSelectedId: string | null = null;
let search = '';
let unreadOnly = false;
let sourceFilter: string | null = null;
const sourceRefreshing = new Set<string>();
const fullTextInFlight = new Set<string>();
const fullTextTranslateInFlight = new Set<string>();
let readerId: string | null = null;
let refreshing = false;
let refreshProgress: { done: number; total: number; sourceName: string } | null = null;
let aiProgress: { pending: number; done: number; total: number } | null = null;
let selectedDigestId: string | null = null;
let digestBusy = false;
let rankingBusy = false;
let balance: BalanceResult | null = null;
let storageInfo: StorageInfo | null = null;
let settingsDraft: SettingsDraft | null = null;
let confirmHandler: (() => void | Promise<void>) | null = null;
let reloading = false;
let reloadQueued = false;

const COLLAPSED_CATEGORIES_KEY = 'sloyka.collapsedSourceCategories';
const collapsedCategories = loadCollapsedCategories();

function loadCollapsedCategories(): Set<string> {
  try {
    const raw = localStorage.getItem(COLLAPSED_CATEGORIES_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

function saveCollapsedCategories(): void {
  try {
    localStorage.setItem(COLLAPSED_CATEGORIES_KEY, JSON.stringify([...collapsedCategories]));
  } catch {
    /* ignore storage failures */
  }
}

// ---------------------------------------------------------------------------
// i18n helpers
// ---------------------------------------------------------------------------

function currentLang(): UiLang {
  return resolveUiLanguage(state.settings.uiLanguage, navigator.language);
}

function tr(key: MessageKey, params?: Record<string, string | number>): string {
  return t(currentLang(), key, params);
}

// ---------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el as T;
}

const navEl = byId<HTMLDivElement>('nav');
const sourceListEl = byId<HTMLDivElement>('source-list');
const footerEl = byId<HTMLDivElement>('sidebar-footer');
const sourcesLabelEl = byId<HTMLSpanElement>('sources-label');
const brandSubEl = byId<HTMLDivElement>('brand-sub');
const viewTitleEl = byId<HTMLHeadingElement>('view-title');
const viewSubEl = byId<HTMLParagraphElement>('view-sub');
const searchEl = byId<HTMLInputElement>('search');
const sortSegEl = byId<HTMLDivElement>('sort-seg');
const unreadToggleEl = byId<HTMLLabelElement>('unread-toggle');
const unreadOnlyEl = byId<HTMLInputElement>('unread-only');
const markAllReadBtn = byId<HTMLButtonElement>('btn-mark-all-read');
const markAllReadLabelEl = byId<HTMLSpanElement>('btn-mark-all-read-label');
const refreshBtn = byId<HTMLButtonElement>('btn-refresh');
const refreshLabelEl = byId<HTMLSpanElement>('btn-refresh-label');
const statusStripEl = byId<HTMLDivElement>('status-strip');
const listViewEl = byId<HTMLElement>('list-view');
const digestViewEl = byId<HTMLElement>('digest-view');
const articleListEl = byId<HTMLDivElement>('article-list');
const detailEl = byId<HTMLElement>('detail');
const detailBackdropEl = byId<HTMLDivElement>('detail-backdrop');
const readerViewEl = byId<HTMLElement>('reader-view');
const modalRootEl = byId<HTMLDivElement>('modal-root');
const toastsEl = byId<HTMLDivElement>('toasts');

// ---------------------------------------------------------------------------
// Formatting utilities
// ---------------------------------------------------------------------------

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function safeUrl(value: unknown): string | null {
  try {
    const url = new URL(String(value));
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.toString();
  } catch {
    /* ignore */
  }
  return null;
}

function truncate(text: string, max: number): string {
  const s = text ?? '';
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  if (!Number.isFinite(diff)) return '';
  const sec = Math.max(0, Math.round(diff / 1000));
  if (sec < 60) return tr('time.justNow');
  const min = Math.round(sec / 60);
  if (min < 60) return tr('time.min', { n: min });
  const hours = Math.round(min / 60);
  if (hours < 24) return tr('time.hour', { n: hours });
  const days = Math.round(hours / 24);
  if (days < 14) return tr('time.day', { n: days });
  return formatDate(ts);
}

function dateLocale(): string {
  return currentLang() === 'ru' ? 'ru-RU' : 'en-US';
}

function formatDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString(dateLocale(), { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return '';
  }
}

function formatDateTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString(dateLocale(), {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function cleanError(err: unknown): string {
  let msg = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  msg = msg.replace(/^Error invoking remote method '[^']+':\s*/i, '').replace(/^Error:\s*/i, '');
  return msg;
}

function displayTitle(a: Article): string {
  return currentLang() === 'ru' && a.ruTitle ? a.ruTitle : a.title;
}

function displayBody(a: Article): string {
  return currentLang() === 'ru' && a.ruContent ? a.ruContent : a.content;
}

function scoreLabel(score: number): string {
  if (score >= 80) return tr('score.mustRead');
  if (score >= 60) return tr('score.relevant');
  if (score >= 40) return tr('score.interesting');
  return tr('score.lowSignal');
}

function scoreShort(score: number): string {
  if (score >= 80) return tr('card.score.top');
  if (score >= 60) return tr('card.score.high');
  if (score >= 40) return tr('card.score.mid');
  return tr('card.score.low');
}

function sentimentLabel(value: string): string {
  if (value === 'positive') return tr('sentiment.positive');
  if (value === 'negative') return tr('sentiment.negative');
  if (value === 'mixed') return tr('sentiment.mixed');
  return tr('sentiment.neutral');
}

function showToast(kind: 'info' | 'success' | 'error', message: string): void {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `<span class="toast-dot"></span><span>${esc(message)}</span>`;
  el.addEventListener('click', () => el.remove());
  toastsEl.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 220);
  }, 4200);
}

function applyStaticLabels(): void {
  const lang = currentLang();
  document.documentElement.lang = lang;
  document.title = t(lang, 'app.name');
  brandSubEl.textContent = t(lang, 'app.brandSub');
  sourcesLabelEl.textContent = t(lang, 'sources.title');
  searchEl.placeholder = t(lang, 'topbar.searchPlaceholder');
  unreadToggleEl.title = t(lang, 'topbar.unreadTitle');
  refreshBtn.title = t(lang, 'topbar.refreshTitle');
  navEl.setAttribute('aria-label', lang === 'ru' ? 'Разделы' : 'Views');
  const addBtn = document.querySelector<HTMLButtonElement>('[data-action="add-source"]');
  if (addBtn) addBtn.title = t(lang, 'sources.addTitle');
  const opmlBtn = document.querySelector<HTMLButtonElement>('[data-action="import-opml"]');
  if (opmlBtn) opmlBtn.title = t(lang, 'sources.opmlTitle');
}

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------

function navItems(): { id: View; label: string; icon: string; count: number }[] {
  const unread = state.articles.filter((a) => !a.read).length;
  const starred = state.articles.filter((a) => a.starred).length;
  return [
    { id: 'for-you', label: tr('nav.forYou'), icon: icons.sparkles, count: unread },
    { id: 'all', label: tr('nav.all'), icon: icons.layers, count: state.articles.length },
    { id: 'starred', label: tr('nav.starred'), icon: icons.star, count: starred },
    { id: 'digest', label: tr('nav.digest'), icon: icons.digest, count: state.digests.length },
  ];
}

function renderNav(): void {
  navEl.innerHTML = navItems()
    .map(
      (item) => `
      <button class="nav-item ${view === item.id ? 'active' : ''}" data-action="nav" data-view="${item.id}">
        ${item.icon}
        <span>${esc(item.label)}</span>
        <span class="nav-count">${item.count}</span>
      </button>`,
    )
    .join('');
}

function renderSourceRow(src: Source): string {
  const lang = currentLang();
  const count = state.articles.filter((a) => a.sourceId === src.id).length;
  const initial = (src.name.trim()[0] ?? '?').toUpperCase();
  let meta: string;
  let metaClass = '';
  if (src.lastError) {
    meta = t(lang, 'sources.errorPrefix', { message: truncate(src.lastError, 46) });
    metaClass = 'error';
  } else if (src.lastFetchedAt) {
    meta = `${storiesLabel(lang, count)} · ${timeAgo(src.lastFetchedAt)}`;
  } else {
    meta = `${storiesLabel(lang, count)} · ${t(lang, 'sources.notFetched')}`;
  }
  const active = sourceFilter === src.id;
  const busy = sourceRefreshing.has(src.id);
  return `
      <div class="source-row ${src.enabled ? '' : 'disabled'} ${active ? 'active' : ''}">
        <button class="source-dot ${busy ? 'busy' : ''}" data-action="refresh-source" data-id="${esc(src.id)}" title="${esc(t(lang, 'sources.refreshTitle'))}" aria-label="${esc(t(lang, 'sources.refreshTitle'))}">${esc(initial)}</button>
        <button class="source-info" data-action="filter-source" data-id="${esc(src.id)}" title="${esc(active ? t(lang, 'sources.filterClearTitle') : t(lang, 'sources.filterTitle'))}">
          <div class="source-name" title="${esc(src.url)}">${esc(src.name)}</div>
          <div class="source-meta ${metaClass}" title="${src.lastError ? esc(src.lastError) : esc(src.url)}">${esc(meta)}</div>
        </button>
        <div class="source-actions">
          <button class="switch ${src.enabled ? 'on' : ''}" data-action="toggle-source" data-id="${esc(src.id)}" title="${esc(src.enabled ? t(lang, 'sources.enabledTitle') : t(lang, 'sources.disabledTitle'))}"></button>
          <button class="source-remove" data-action="remove-source" data-id="${esc(src.id)}" title="${esc(t(lang, 'sources.removeTitle'))}">
            <svg viewBox="0 0 24 24" width="13" height="13"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </div>
      </div>`;
}

function renderSources(): void {
  if (state.sources.length === 0) {
    sourceListEl.innerHTML = `<div class="about-line" style="padding: 8px 12px">${esc(tr('sources.empty'))}</div>`;
    return;
  }
  const groups = new Map<string, Source[]>();
  for (const src of state.sources) {
    const category = (src.category ?? '').trim() || 'General';
    const list = groups.get(category);
    if (list) list.push(src);
    else groups.set(category, [src]);
  }
  sourceListEl.innerHTML = [...groups.entries()]
    .map(([category, sources]) => {
      const collapsed = collapsedCategories.has(category);
      const toggleTitle = collapsed ? tr('sources.expandCategory') : tr('sources.collapseCategory');
      return `
      <div class="source-group ${collapsed ? 'collapsed' : ''}" data-category="${esc(category)}">
        <button class="source-group-head" data-action="toggle-category" data-category="${esc(category)}" title="${esc(toggleTitle)}" aria-expanded="${collapsed ? 'false' : 'true'}">
          <svg class="source-group-chevron" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
          <span class="source-group-name">${esc(category)}</span>
          <span class="source-group-count">${sources.length}</span>
        </button>
        <div class="source-group-items">
          ${sources.map((src) => renderSourceRow(src)).join('')}
        </div>
      </div>`;
    })
    .join('');
}

function formatBalance(total: string, currency?: string): string {
  const cur = (currency || '').toUpperCase();
  if (cur === 'CNY') return `¥${total}`;
  if (cur === 'USD') return `$${total}`;
  return cur ? `${total} ${cur}` : total;
}

async function refreshBalance(): Promise<void> {
  if (!state.settings.hasApiKey) {
    balance = null;
    renderSidebarFooter();
    return;
  }
  try {
    balance = await api.getBalance();
  } catch {
    balance = null;
  }
  renderSidebarFooter();
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 MiB';
  const units = ['MiB', 'GiB', 'TiB'];
  let value = bytes / 1024 / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const text = value >= 100 ? String(Math.round(value)) : value >= 10 ? value.toFixed(1).replace(/\.0$/, '') : value.toFixed(2).replace(/0$/, '').replace(/\.0$/, '');
  return `${text} ${units[unit]}`;
}

async function refreshStorageInfo(): Promise<void> {
  try {
    const info = await api.getStorageInfo();
    if (info.bytes !== storageInfo?.bytes || info.files !== storageInfo?.files) {
      storageInfo = info;
      renderSidebarFooter();
    }
  } catch {
    /* keep the previous value */
  }
}

function updateStatusText(lang: UiLang): string {
  const u = updateStatus;
  switch (u.state) {
    case 'checking':
      return t(lang, 'update.checking');
    case 'up-to-date':
      return t(lang, 'update.upToDate');
    case 'available':
      return t(lang, 'update.available', { version: u.version ?? '' });
    case 'downloading':
      return t(lang, 'update.downloading', { version: u.version ?? '', percent: u.percent ?? 0 });
    case 'downloaded':
      return t(lang, 'update.downloaded', { version: u.version ?? '' });
    case 'unsupported':
      return t(lang, 'update.unsupported');
    case 'error':
      return t(lang, 'update.error', { error: u.message ?? '' });
    default:
      return '';
  }
}

function updateFooterHtml(lang: UiLang): string {
  const u = updateStatus;
  if (u.state === 'downloaded' && u.version) {
    return `<button class="btn btn-sm btn-primary update-btn" data-action="install-update">${icons.refresh} ${esc(t(lang, 'update.restart', { version: u.version }))}</button>`;
  }
  if (u.state === 'available' || u.state === 'downloading') {
    return `<div class="update-line"><span class="dot"></span><span>${esc(updateStatusText(lang))}</span></div>`;
  }
  return '';
}

function refreshUpdateSettingsUi(): void {
  const lang = currentLang();
  const line = document.getElementById('update-status-line');
  if (line) line.textContent = updateStatusText(lang) || t(lang, 'update.sectionHint');
  const btn = document.getElementById('btn-check-updates') as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = updateStatus.state === 'checking' || updateStatus.state === 'downloading';
    btn.textContent = updateStatus.state === 'checking' ? t(lang, 'update.checking') : t(lang, 'update.check');
  }
}

function toastUpdateResult(res: UpdateStatus): void {
  const lang = currentLang();
  switch (res.state) {
    case 'up-to-date':
      showToast('info', t(lang, 'update.upToDate'));
      break;
    case 'available':
    case 'downloading':
    case 'downloaded':
      showToast('info', updateStatusText(lang));
      break;
    case 'unsupported':
      showToast('info', t(lang, 'update.unsupported'));
      break;
    case 'error':
      showToast('error', t(lang, 'update.error', { error: res.message ?? '' }));
      break;
    default:
      break;
  }
}

async function checkUpdatesManually(): Promise<void> {
  try {
    const res = await api.checkForUpdates();
    updateStatus = res;
    refreshUpdateSettingsUi();
    renderSidebarFooter();
    toastUpdateResult(res);
  } catch (err) {
    showToast('error', cleanError(err));
  }
}

function renderSidebarFooter(): void {
  const lang = currentLang();
  const s = state.settings;
  const aiBusy = refreshing || (aiProgress !== null && aiProgress.pending > 0);
  let modeClass = s.hasApiKey ? 'online' : '';
  let modeText = s.hasApiKey
    ? balance?.ok && balance.total
      ? `DeepSeek · ${formatBalance(balance.total, balance.currency)}`
      : 'DeepSeek'
    : t(lang, 'mode.local');
  if (refreshing && refreshProgress) {
    modeClass += ' busy';
    modeText = refreshProgress.sourceName
      ? t(lang, 'mode.fetching', { source: refreshProgress.sourceName })
      : t(lang, 'mode.refreshing');
  } else if (aiBusy && aiProgress && aiProgress.pending > 0) {
    modeClass += ' busy';
    modeText = t(lang, 'mode.aiReading', { stories: storiesLabel(lang, aiProgress.pending) });
  }
  const rankTitle = s.hasApiKey ? t(lang, 'mode.aiRankTitleWithKey') : t(lang, 'mode.aiRankTitleNoKey');
  const modeTitle = s.hasApiKey ? s.model : rankTitle;
  const updateRow = updateFooterHtml(lang);
  const storageSize = storageInfo ? formatBytes(storageInfo.bytes) : '…';
  const storageText = `${appInfo?.version ? `Sloyka ${appInfo.version} · ` : ''}${t(lang, 'footer.storage', { size: storageSize })}`;
  const storageTitle = t(lang, 'footer.storageTitle', {
    dir: appInfo?.dataDir ?? '',
    files: storageInfo?.files ?? 0,
  });
  footerEl.innerHTML = `
    <div class="footer-top">
      <div class="ai-mode ${modeClass}" title="${esc(modeTitle)}">
        <span class="dot"></span>
        <span class="ai-mode-text">${esc(modeText)}</span>
      </div>
      <div class="lang-switch" role="group" aria-label="${esc(t(lang, 'lang.title'))}">
        <button class="${lang === 'en' ? 'active' : ''}" data-action="set-ui-lang" data-lang="en" title="English interface">EN</button>
        <button class="${lang === 'ru' ? 'active' : ''}" data-action="set-ui-lang" data-lang="ru" title="Русский интерфейс">RU</button>
      </div>
    </div>
    ${updateRow}
    <div style="display:flex;gap:8px">
      <button class="btn btn-sm" style="flex:1;justify-content:center" data-action="rank" ${!s.hasApiKey || rankingBusy ? 'disabled' : ''} title="${esc(rankTitle)}">
        ${icons.bolt} ${rankingBusy ? esc(t(lang, 'mode.ranking')) : esc(t(lang, 'mode.aiRank'))}
      </button>
      <button class="btn btn-sm" style="flex:1;justify-content:center" data-action="settings" title="${esc(t(lang, 'mode.settingsTitle'))}">
        ${icons.settings} ${esc(t(lang, 'mode.settings'))}
      </button>
    </div>
    <div class="storage-line" title="${esc(storageTitle)}">${esc(storageText)}</div>`;
}

function renderSidebar(): void {
  renderNav();
  renderSources();
  renderSidebarFooter();
}

// ---------------------------------------------------------------------------
// Topbar & status strip
// ---------------------------------------------------------------------------

function viewMeta(): { title: string; sub: string } {
  const lang = currentLang();
  if (sourceFilter && view !== 'digest') {
    const src = state.sources.find((s) => s.id === sourceFilter);
    if (src) {
      const count = state.articles.filter((a) => a.sourceId === src.id).length;
      const updated = src.lastFetchedAt
        ? t(lang, 'updated.at', { time: timeAgo(src.lastFetchedAt) })
        : t(lang, 'updated.never');
      return {
        title: src.name,
        sub: src.lastError
          ? `${storiesLabel(lang, count)} · ${t(lang, 'sources.errorPrefix', { message: truncate(src.lastError, 60) })}`
          : `${storiesLabel(lang, count)} · ${updated}`,
      };
    }
  }
  const unread = state.articles.filter((a) => !a.read).length;
  const latestFetch = Math.max(0, ...state.sources.map((s) => s.lastFetchedAt ?? 0));
  const updated = latestFetch
    ? t(lang, 'updated.at', { time: timeAgo(latestFetch) })
    : t(lang, 'updated.never');
  switch (view) {
    case 'for-you':
      return {
        title: t(lang, 'nav.forYou'),
        sub: t(lang, 'sub.forYou', { unread, total: state.articles.length, updated }),
      };
    case 'all':
      return {
        title: t(lang, 'nav.all'),
        sub: t(lang, 'sub.all', {
          stories: storiesLabel(lang, state.articles.length),
          sources: sourcesLabel(lang, state.sources.length),
          updated,
        }),
      };
    case 'starred': {
      const starred = state.articles.filter((a) => a.starred).length;
      return { title: t(lang, 'nav.starred'), sub: t(lang, 'sub.starred', { count: starred }) };
    }
    case 'digest':
      return {
        title: t(lang, 'nav.digest'),
        sub: t(lang, 'sub.digest', {
          count: digestsLabel(lang, state.digests.length),
          engine: state.settings.hasApiKey ? t(lang, 'engine.deepseek') : t(lang, 'engine.local'),
        }),
      };
  }
}

function renderTopbar(): void {
  const lang = currentLang();
  const meta = viewMeta();
  viewTitleEl.textContent = meta.title;
  viewSubEl.textContent = meta.sub;

  const isDigest = view === 'digest';
  sortSegEl.classList.toggle('hidden', isDigest);
  unreadToggleEl.classList.toggle('hidden', isDigest);
  markAllReadBtn.classList.toggle('hidden', isDigest);
  markAllReadLabelEl.textContent = t(lang, 'topbar.markAllRead');
  markAllReadBtn.title = t(lang, 'topbar.markAllReadTitle');
  markAllReadBtn.disabled = !state.articles.some((a) => !a.read);
  sortSegEl.innerHTML = (
    [
      { id: 'for-you', label: t(lang, 'topbar.best') },
      { id: 'newest', label: t(lang, 'topbar.newest') },
    ] as { id: SortMode; label: string }[]
  )
    .map(
      (o) =>
        `<button class="${sortMode === o.id ? 'active' : ''}" data-action="sort" data-sort="${o.id}">${esc(o.label)}</button>`,
    )
    .join('');
  unreadOnlyEl.checked = unreadOnly;

  const unreadLabel = unreadToggleEl.querySelector('span');
  if (unreadLabel) unreadLabel.textContent = t(lang, 'topbar.unread');

  refreshBtn.disabled = refreshing;
  refreshBtn.classList.toggle('spinning', refreshing);
  refreshLabelEl.textContent = refreshing ? t(lang, 'topbar.refreshing') : t(lang, 'topbar.refresh');
}

function renderStatusStrip(): void {
  const lang = currentLang();
  const parts: string[] = [];
  if (refreshing && refreshProgress) {
    const pct = refreshProgress.total ? Math.round((refreshProgress.done / refreshProgress.total) * 100) : 0;
    parts.push(`
      <span class="spinner"></span>
      <span>${esc(
        refreshProgress.sourceName
          ? t(lang, 'status.fetching', { source: refreshProgress.sourceName })
          : t(lang, 'status.refreshing'),
      )}</span>
      <span class="bar"><i style="width:${pct}%"></i></span>
      <span>${esc(t(lang, 'status.sources', { done: refreshProgress.done, total: refreshProgress.total }))}</span>`);
  } else if (aiProgress && aiProgress.pending > 0) {
    const total = Math.max(aiProgress.total, aiProgress.done + aiProgress.pending, 1);
    const pct = Math.min(100, Math.round((aiProgress.done / total) * 100));
    parts.push(`
      <span class="spinner"></span>
      <span>${esc(t(lang, 'status.aiReading', { stories: storiesLabel(lang, aiProgress.pending) }))}</span>
      <span class="bar"><i style="width:${pct}%"></i></span>
      <span>${aiProgress.done}/${total}</span>`);
  }
  if (parts.length === 0) {
    statusStripEl.classList.add('hidden');
    statusStripEl.innerHTML = '';
    return;
  }
  statusStripEl.classList.remove('hidden');
  statusStripEl.innerHTML = parts.join('');
}

// ---------------------------------------------------------------------------
// Article list
// ---------------------------------------------------------------------------

function effectiveScore(article: Article): number {
  return typeof article.relevance === 'number' ? article.relevance : 35;
}

function matchesSearch(article: Article, q: string): boolean {
  if (!q) return true;
  const haystack = [
    article.title,
    article.ruTitle ?? '',
    article.sourceName,
    article.content,
    article.ruContent ?? '',
    article.category ?? '',
    article.whyItMatters ?? '',
    ...(article.tags ?? []),
    ...(article.summary ?? []),
  ]
    .join(' ')
    .toLowerCase();
  const tokens = q.split(/\s+/).filter(Boolean);
  return tokens.every((tok) => haystack.includes(tok));
}

function visibleArticles(): Article[] {
  let list = [...state.articles];
  if (sourceFilter) list = list.filter((a) => a.sourceId === sourceFilter);
  if (view === 'starred') list = list.filter((a) => a.starred);
  if (unreadOnly) list = list.filter((a) => !a.read);
  const q = search.trim().toLowerCase();
  if (q) list = list.filter((a) => matchesSearch(a, q));

  if (view === 'starred' && sortMode === 'for-you') {
    list.sort((a, b) => Number(b.starred) - Number(a.starred) || b.publishedAt - a.publishedAt);
  } else if (sortMode === 'for-you') {
    list.sort((a, b) => effectiveScore(b) - effectiveScore(a) || b.publishedAt - a.publishedAt);
  } else {
    list.sort((a, b) => b.publishedAt - a.publishedAt);
  }
  return list;
}

function aiRowHtml(a: Article): string {
  const lang = currentLang();
  const chips: string[] = [];
  if (lang === 'ru' && a.translationStatus === 'pending' && !a.ruContent) {
    chips.push(`<span class="chip translation pending">${esc(t(lang, 'tr.pending'))}</span>`);
  }
  if (a.aiStatus === 'pending') {
    chips.push(`<span class="chip pending"><span class="pulse-dot"></span>${esc(t(lang, 'card.aiReading'))}</span>`);
  } else if (a.aiStatus === 'error') {
    chips.push(
      `<span class="chip error" title="${esc(a.aiError ?? t(lang, 'detail.aiFailed'))}">${esc(t(lang, 'card.aiFailedLocal'))}</span>`,
    );
  } else if (a.aiStatus === 'done') {
    if (a.aiModel && a.aiModel !== 'local-extractive') {
      chips.push(
        `<span class="chip ai" title="${esc(t(lang, 'card.aiSummaryTitle', { model: a.aiModel }))}">${icons.sparkles} ${esc(t(lang, 'card.aiSummary'))}</span>`,
      );
    } else {
      chips.push(
        `<span class="chip local" title="${esc(t(lang, 'card.localSummaryTitle'))}">${esc(t(lang, 'card.localSummary'))}</span>`,
      );
    }
    if (a.sentiment && a.sentiment !== 'neutral' && a.aiModel !== 'local-extractive') {
      chips.push(`<span class="chip">${esc(sentimentLabel(a.sentiment))}</span>`);
    }
  }
  if (a.aiStatus === 'idle') {
    chips.push(
      `<button class="btn btn-sm btn-ghost" data-action="summarize" data-id="${esc(a.id)}" title="${esc(t(lang, 'card.summarizeTitle'))}">${icons.sparkles} ${esc(t(lang, 'card.summarize'))}</button>`,
    );
  }
  return chips.join('');
}

function cardHtml(a: Article): string {
  const lang = currentLang();
  const score = typeof a.relevance === 'number' ? a.relevance : null;
  const scoreClass = score === null ? '' : score >= 70 ? 'high' : score >= 45 ? 'mid' : '';
  const snippetSource = a.summary && a.summary.length > 0 ? a.summary[0] : displayBody(a);
  const snippet = truncate(snippetSource.replace(/\s+/g, ' ').trim(), 230);
  const tags = (a.tags ?? []).slice(0, 4);
  const metaCategory = a.category && a.category !== 'General' ? a.category : '';
  const aiRow = aiRowHtml(a);
  const title = displayTitle(a);
  const starTitle = a.starred ? t(lang, 'card.unstar') : t(lang, 'card.star');
  return `
  <article class="card ${a.read ? 'read' : 'unread'} ${selectedId === a.id ? 'selected' : ''}" data-card-id="${esc(a.id)}" data-action="open-article" data-id="${esc(a.id)}">
    <div class="card-main">
      <div class="card-meta">
        <span class="card-source"><span class="mini-dot"></span>${esc(a.sourceName)}</span>
        <span class="meta-sep">·</span>
        <span data-rel-time="${a.publishedAt}" title="${esc(formatDateTime(a.publishedAt))}">${esc(timeAgo(a.publishedAt))}</span>
        ${metaCategory ? `<span class="meta-sep">·</span><span>${esc(metaCategory)}</span>` : ''}
        ${a.starred ? `<span class="meta-sep">·</span><span title="${esc(t(lang, 'card.starred'))}">${esc(t(lang, 'card.starred'))}</span>` : ''}
      </div>
      <h3 class="card-title">${esc(title)}</h3>
      <p class="card-snippet ${a.summary ? 'ai' : ''}">${esc(snippet)}</p>
      ${tags.length ? `<div class="card-tags">${tags.map((tag) => `<span class="tag">#${esc(tag)}</span>`).join('')}</div>` : ''}
      ${aiRow ? `<div class="card-ai-row">${aiRow}</div>` : ''}
    </div>
    <aside class="card-side">
      ${
        score !== null
          ? `<div class="score ${scoreClass}" title="${esc(t(lang, 'card.scoreTitle', { score, label: scoreLabel(score) }))}"><b>${score}</b><span>${esc(scoreShort(score))}</span></div>`
          : '<div></div>'
      }
      <button class="star-btn ${a.starred ? 'starred' : ''}" data-action="star" data-id="${esc(a.id)}" title="${esc(starTitle)}">${icons.star}</button>
    </aside>
  </article>`;
}

function emptyStateHtml(): string {
  const lang = currentLang();
  if (state.sources.length === 0) {
    return `
    <div class="empty">
      <div class="empty-mark">${icons.inbox}</div>
      <h2>${esc(t(lang, 'empty.noSources.title'))}</h2>
      <p>${esc(t(lang, 'empty.noSources.text'))}</p>
      <div class="btn-row">
        <button class="btn btn-primary" data-action="add-source">${icons.plus} ${esc(t(lang, 'empty.addSource'))}</button>
        <button class="btn" data-action="import-opml">${icons.upload} ${esc(t(lang, 'empty.importOpml'))}</button>
      </div>
    </div>`;
  }
  if (state.articles.length === 0) {
    return `
    <div class="empty">
      <div class="empty-mark">${icons.sparkles}</div>
      <h2>${esc(t(lang, 'empty.noArticles.title'))}</h2>
      <p>${esc(t(lang, 'empty.noArticles.text', { sources: sourcesLabel(lang, state.sources.length) }))}</p>
      <div class="btn-row">
        <button class="btn btn-primary" data-action="refresh">${icons.refresh} ${esc(t(lang, 'empty.fetchStories'))}</button>
        <button class="btn" data-action="settings">${icons.settings} ${esc(t(lang, 'empty.tuneInterests'))}</button>
      </div>
    </div>`;
  }
  return `
    <div class="empty">
      <div class="empty-mark">${icons.search}</div>
      <h2>${esc(t(lang, 'empty.noMatch.title'))}</h2>
      <p>${esc(t(lang, 'empty.noMatch.text'))}</p>
      <div class="btn-row">
        <button class="btn" data-action="clear-filters">${esc(t(lang, 'empty.clearFilters'))}</button>
      </div>
    </div>`;
}

function renderList(): void {
  const isDigest = view === 'digest';
  listViewEl.classList.toggle('hidden', isDigest);
  digestViewEl.classList.toggle('hidden', !isDigest);
  if (isDigest) {
    renderDigestView();
    return;
  }
  if (state.articles.length === 0 || state.sources.length === 0) {
    articleListEl.innerHTML = emptyStateHtml();
    return;
  }
  const list = visibleArticles();
  if (list.length === 0) {
    articleListEl.innerHTML = emptyStateHtml();
    return;
  }
  const shown = list.slice(0, 300);
  articleListEl.innerHTML =
    shown.map((a) => cardHtml(a)).join('') +
    (list.length > shown.length
      ? `<div class="about-line" style="text-align:center;padding:10px">${esc(
          tr('list.showing', { shown: shown.length, total: list.length }),
        )}</div>`
      : '');
}

// ---------------------------------------------------------------------------
// Detail drawer
// ---------------------------------------------------------------------------

function detailAiPanel(a: Article): string {
  const lang = currentLang();
  if (a.aiStatus === 'pending') {
    return `
      <div class="panel ai-panel">
        <div class="panel-head"><div class="panel-title">${icons.sparkles} ${esc(t(lang, 'detail.aiBriefing'))}</div></div>
        <div class="skeleton" aria-label="${esc(t(lang, 'detail.reading'))}"><span></span><span></span><span></span></div>
        <p class="about-line" style="margin-top:10px">${esc(t(lang, 'detail.reading'))}</p>
      </div>`;
  }
  if (a.aiStatus === 'idle') {
    return `
      <div class="panel">
        <div class="panel-title" style="margin-bottom:8px">${icons.sparkles} ${esc(t(lang, 'detail.aiBriefing'))}</div>
        <p class="about-line" style="margin-bottom:12px">${esc(
          state.settings.hasApiKey ? t(lang, 'detail.notSummarizedWithKey') : t(lang, 'detail.notSummarizedNoKey'),
        )}</p>
        <button class="btn btn-primary btn-sm" data-action="summarize" data-id="${esc(a.id)}">${icons.sparkles} ${esc(t(lang, 'detail.summarizeWithAi'))}</button>
      </div>`;
  }
  if (a.aiStatus === 'error' && !(a.summary && a.summary.length)) {
    return `
      <div class="panel ai-panel">
        <div class="panel-head"><div class="panel-title">${icons.sparkles} ${esc(t(lang, 'detail.aiBriefing'))}</div></div>
        <div class="alert">${esc(a.aiError ?? t(lang, 'detail.aiFailed'))}</div>
        <button class="btn btn-sm" data-action="summarize" data-id="${esc(a.id)}" data-force="1">${esc(t(lang, 'detail.tryAgain'))}</button>
      </div>`;
  }
  const isAi = a.aiModel !== 'local-extractive';
  const score = typeof a.relevance === 'number' ? a.relevance : null;
  return `
    <div class="panel ai-panel">
      <div class="panel-head">
        <div class="panel-title">${icons.sparkles} ${esc(t(lang, 'detail.aiBriefing'))}</div>
        <span class="chip ${isAi ? 'ai' : 'local'}">${isAi ? esc(a.aiModel ?? 'DeepSeek') : esc(t(lang, 'card.localSummary'))}</span>
      </div>
      ${a.aiStatus === 'error' ? `<div class="alert" style="margin-bottom:12px">${esc(t(lang, 'detail.errorLocal', { error: a.aiError ?? t(lang, 'detail.aiFailed') }))}</div>` : ''}
      ${
        a.summary && a.summary.length
          ? `<ul class="summary-list">${a.summary.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`
          : ''
      }
      ${
        a.keyPoints && a.keyPoints.length
          ? `<div class="panel-label" style="margin-top:16px">${esc(t(lang, 'detail.keyPoints'))}</div><ul class="keypoints">${a.keyPoints.map((k) => `<li>${esc(k)}</li>`).join('')}</ul>`
          : ''
      }
      ${a.whyItMatters ? `<p class="why">${esc(t(lang, 'detail.whyItMatters', { text: a.whyItMatters }))}</p>` : ''}
      ${
        score !== null
          ? `<div class="relevance-row">
              <span style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:var(--dim)">${esc(t(lang, 'detail.relevance'))}</span>
              <span class="relevance-bar"><i style="width:${Math.max(2, Math.min(100, score))}%"></i></span>
              <span class="relevance-num">${esc(t(lang, 'detail.relevanceValue', { score, label: scoreLabel(score) }))}</span>
            </div>`
          : ''
      }
      ${a.tags && a.tags.length ? `<div class="card-tags" style="margin-top:14px">${a.tags.map((tag) => `<span class="tag">#${esc(tag)}</span>`).join('')}</div>` : ''}
    </div>`;
}

function fullTextFrameUrl(a: Article): string {
  const useRu = currentLang() === 'ru' && a.fullTextRuStatus === 'done';
  const version = useRu ? (a.fullTextRuSavedAt ?? a.fullTextSavedAt ?? 0) : (a.fullTextSavedAt ?? 0);
  return `sloyka-fulltext://article/${encodeURIComponent(a.id)}?lang=${useRu ? 'ru' : 'orig'}&v=${version}`;
}

function fullTextTranslationChip(a: Article): string {
  const lang = currentLang();
  if (lang !== 'ru') return '';
  if (a.fullTextRuStatus === 'pending' || fullTextTranslateInFlight.has(a.id)) {
    return `<span class="chip translation pending">${esc(t(lang, 'tr.pending'))}</span>`;
  }
  if (a.fullTextRuStatus === 'done' && a.fullTextRuTranslated) {
    return `<span class="chip translation">${esc(t(lang, 'tr.chip'))}</span>`;
  }
  return '';
}

function fullTextTranslationErrorHtml(a: Article): string {
  const lang = currentLang();
  if (lang !== 'ru' || a.fullTextRuStatus !== 'error') return '';
  return `<div class="alert" style="margin-bottom:10px">${esc(t(lang, 'fulltext.translateFailed', { error: a.fullTextRuError ?? '' }))}</div><button class="btn btn-sm" data-action="translate-fulltext" data-id="${esc(a.id)}">${esc(t(lang, 'fulltext.translateRetry'))}</button>`;
}

function detailFullTextPanel(a: Article): string {
  const lang = currentLang();
  const status = a.fullTextStatus;
  const busy = fullTextInFlight.has(a.id);
  let body: string;
  if (status === 'done') {
    const saved = a.fullTextSavedAt ? formatDateTime(a.fullTextSavedAt) : '—';
    const transError = fullTextTranslationErrorHtml(a);
    body = `
      <div class="fulltext-toolbar">
        <span class="about-line">${esc(t(lang, 'fulltext.savedNote', { time: saved }))}</span>
        <span class="fulltext-toolbar-actions">
          <button class="btn btn-sm btn-primary" data-action="open-reader" data-id="${esc(a.id)}">${icons.layers} ${esc(t(lang, 'fulltext.readInWindow'))}</button>
          <button class="btn btn-sm btn-ghost" data-action="refresh-fulltext" data-id="${esc(a.id)}" ${busy ? 'disabled' : ''}>${icons.refresh} ${esc(t(lang, 'fulltext.refresh'))}</button>
        </span>
      </div>
      ${transError}
      <iframe class="fulltext-frame" sandbox="" loading="eager" referrerpolicy="no-referrer" src="${esc(fullTextFrameUrl(a))}" title="${esc(t(lang, 'fulltext.title'))}"></iframe>`;
  } else if (status === 'error' && !busy) {
    body = `<div class="alert">${esc(t(lang, 'fulltext.failed', { error: a.fullTextError ?? '' }))}</div><button class="btn btn-sm" data-action="refresh-fulltext" data-id="${esc(a.id)}">${esc(t(lang, 'fulltext.retry'))}</button>`;
  } else if (status === 'pending' || busy) {
    body = `<div class="fulltext-loading"><div class="skeleton"><span></span><span></span><span></span></div><p class="about-line">${esc(t(lang, 'fulltext.loading'))}</p></div>`;
  } else if (!state.settings.hasMcpKey) {
    body = `<p class="about-line">${esc(t(lang, 'fulltext.noKeyHint'))}</p><button class="btn btn-sm" data-action="settings">${esc(t(lang, 'fulltext.openSettings'))}</button>`;
  } else {
    body = `<p class="about-line">${esc(t(lang, 'fulltext.loading'))}</p>`;
  }
  return `
    <div class="panel fulltext-panel">
      <div class="panel-head">
        <div class="panel-title">${icons.layers} ${esc(t(lang, 'fulltext.title'))}</div>
        ${fullTextTranslationChip(a)}
      </div>
      ${body}
    </div>`;
}

async function requestFullText(id: string, force = false): Promise<void> {
  if (fullTextInFlight.has(id)) return;
  fullTextInFlight.add(id);
  if (selectedId === id) renderDetail();
  if (readerId === id) renderReader();
  try {
    const updated = await api.fetchFullArticle(id, force);
    applyLocalArticle(updated);
    maybeTranslateFullText(updated);
  } catch (err) {
    const failed = state.articles.find((a) => a.id === id);
    if (failed?.fullTextStatus === 'error') applyLocalArticle(failed);
    else showToast('error', cleanError(err));
  } finally {
    fullTextInFlight.delete(id);
    if (selectedId === id) renderDetail();
    if (readerId === id) renderReader();
  }
}

function maybeLoadFullText(a: Article): void {
  if (a.fullTextStatus === 'done' || a.fullTextStatus === 'pending' || a.fullTextStatus === 'error') return;
  if (!state.settings.hasMcpKey) return;
  if (fullTextInFlight.has(a.id)) return;
  void requestFullText(a.id, false);
}

async function requestFullTextTranslation(id: string, force = false): Promise<void> {
  if (fullTextTranslateInFlight.has(id)) return;
  fullTextTranslateInFlight.add(id);
  if (selectedId === id) renderDetail();
  if (readerId === id) renderReader();
  try {
    const updated = await api.translateFullArticle(id, force);
    applyLocalArticle(updated);
  } catch (err) {
    showToast('error', cleanError(err));
  } finally {
    fullTextTranslateInFlight.delete(id);
    if (selectedId === id) renderDetail();
    if (readerId === id) renderReader();
  }
}

function maybeTranslateFullText(a: Article): void {
  if (currentLang() !== 'ru') return;
  if (!state.settings.hasApiKey) return;
  if (a.fullTextStatus !== 'done') return;
  if (a.fullTextRuStatus === 'done' || a.fullTextRuStatus === 'pending' || a.fullTextRuStatus === 'error') return;
  if (fullTextTranslateInFlight.has(a.id)) return;
  void requestFullTextTranslation(a.id, false);
}

// ---------------------------------------------------------------------------
// Full-article reader inside the main window
// ---------------------------------------------------------------------------

function readerFullTextBody(a: Article): string {
  const lang = currentLang();
  const busy = fullTextInFlight.has(a.id);
  if (a.fullTextStatus === 'done') {
    const transError = fullTextTranslationErrorHtml(a);
    return `${transError}<iframe class="reader-frame" sandbox="" loading="eager" referrerpolicy="no-referrer" src="${esc(fullTextFrameUrl(a))}" title="${esc(displayTitle(a))}"></iframe>`;
  }
  if (a.fullTextStatus === 'error' && !busy) {
    return `<div class="reader-status"><div class="alert">${esc(t(lang, 'fulltext.failed', { error: a.fullTextError ?? '' }))}</div><button class="btn btn-sm" data-action="refresh-fulltext" data-id="${esc(a.id)}">${esc(t(lang, 'fulltext.retry'))}</button></div>`;
  }
  if (a.fullTextStatus === 'pending' || busy) {
    return `<div class="reader-status"><div class="skeleton"><span></span><span></span><span></span></div><p class="about-line">${esc(t(lang, 'fulltext.loading'))}</p></div>`;
  }
  if (!state.settings.hasMcpKey) {
    return `<div class="reader-status"><p class="about-line">${esc(t(lang, 'fulltext.noKeyHint'))}</p><button class="btn btn-sm" data-action="settings">${esc(t(lang, 'fulltext.openSettings'))}</button></div>`;
  }
  return `<div class="reader-status"><p class="about-line">${esc(t(lang, 'fulltext.loading'))}</p></div>`;
}

function renderReader(): void {
  if (!readerId) {
    readerViewEl.classList.add('hidden');
    readerViewEl.innerHTML = '';
    return;
  }
  const a = state.articles.find((x) => x.id === readerId);
  if (!a) {
    readerId = null;
    renderReader();
    return;
  }
  const lang = currentLang();
  const url = safeUrl(a.link);
  const busy = fullTextInFlight.has(a.id);
  readerViewEl.classList.remove('hidden');
  readerViewEl.innerHTML = `
    <div class="reader-head">
      <div class="reader-head-main">
        <button class="icon-btn" data-action="close-reader" title="${esc(t(lang, 'fulltext.back'))}">${icons.back}</button>
        <div class="reader-head-text">
          <div class="reader-title">${esc(displayTitle(a))}</div>
          <div class="meta reader-meta">
            <span class="card-source"><span class="mini-dot"></span>${esc(a.sourceName)}</span>
            <span class="meta-sep">·</span>
            <span>${esc(formatDateTime(a.publishedAt))}</span>
            ${fullTextTranslationChip(a)}
          </div>
        </div>
      </div>
      <div class="reader-actions">
        <button class="btn btn-sm btn-ghost" data-action="refresh-fulltext" data-id="${esc(a.id)}" ${busy ? 'disabled' : ''}>${icons.refresh} ${esc(t(lang, 'fulltext.refresh'))}</button>
        ${
          url
            ? `<button class="btn btn-sm btn-ghost" data-action="open-original" data-url="${esc(url)}">${icons.external} ${esc(t(lang, 'detail.openOriginal'))}</button>`
            : ''
        }
      </div>
    </div>
    <div class="reader-body">${readerFullTextBody(a)}</div>`;
}

function openReader(id: string): void {
  const article = state.articles.find((a) => a.id === id);
  if (!article) return;
  readerId = id;
  renderReader();
  maybeLoadFullText(article);
  maybeTranslateFullText(article);
}

function closeReader(): void {
  readerId = null;
  renderReader();
}

function renderDetail(): void {
  const a = selectedId ? state.articles.find((x) => x.id === selectedId) : undefined;
  if (!a) {
    selectedId = null;
    detailEl.classList.add('hidden');
    detailBackdropEl.classList.add('hidden');
    return;
  }
  const lang = currentLang();
  const uiRu = lang === 'ru';
  const url = safeUrl(a.link);
  const image = safeUrl(a.imageUrl);
  const prevScroll = detailEl.querySelector('.detail-body')?.scrollTop ?? 0;
  const title = displayTitle(a);
  const body = displayBody(a);
  const translated = uiRu && !!a.ruContent;
  const showOriginal = translated && a.content !== a.ruContent;
  const titleTranslated = uiRu && !!a.ruTitle && a.ruTitle !== a.title;

  let transChip = '';
  if (a.translationStatus === 'pending' && !a.ruContent) {
    transChip = `<span class="chip translation pending">${esc(t(lang, 'tr.pending'))}</span>`;
  } else if (translated) {
    transChip = `<span class="chip translation">${esc(t(lang, 'tr.chip'))}</span>`;
  }
  const transError =
    uiRu && a.translationStatus === 'error' && a.translationError
      ? `<div class="alert" style="margin-bottom:12px">${esc(t(lang, 'tr.failed', { error: a.translationError }))}</div>`
      : '';

  detailEl.classList.remove('hidden');
  detailBackdropEl.classList.remove('hidden');
  detailEl.innerHTML = `
    <div class="detail-head">
      <div class="meta">
        <span class="card-source"><span class="mini-dot"></span>${esc(a.sourceName)}</span>
        <span class="meta-sep">·</span>
        <span data-rel-time="${a.publishedAt}" title="${esc(formatDateTime(a.publishedAt))}">${esc(timeAgo(a.publishedAt))}</span>
        ${a.category && a.category !== 'General' ? `<span class="meta-sep">·</span><span>${esc(a.category)}</span>` : ''}
      </div>
      <button class="icon-btn" data-action="close-detail" title="${esc(t(lang, 'detail.closeTitle'))}">${icons.x}</button>
    </div>
    <div class="detail-body">
      <h2 class="detail-title">${esc(title)}</h2>
      ${titleTranslated ? `<div class="detail-orig-title" title="${esc(t(lang, 'tr.originalTitle'))}">${esc(a.title)}</div>` : ''}
      <div class="detail-byline">
        ${a.author ? `${esc(t(lang, 'detail.by', { author: a.author }))} · ` : ''}${esc(formatDateTime(a.publishedAt))}
      </div>
      <div class="detail-actions">
        ${url ? `<button class="btn btn-primary btn-sm" data-action="open-original" data-url="${esc(url)}">${icons.external} ${esc(t(lang, 'detail.openOriginal'))}</button>` : ''}
        <button class="btn btn-sm" data-action="open-reader" data-id="${esc(a.id)}">${icons.layers} ${esc(t(lang, 'fulltext.openInWindow'))}</button>
        <button class="btn btn-sm ${a.starred ? 'starred' : ''}" data-action="star" data-id="${esc(a.id)}">${icons.star} ${esc(a.starred ? t(lang, 'detail.starred') : t(lang, 'detail.star'))}</button>
        ${
          a.aiStatus !== 'pending'
            ? `<button class="btn btn-sm" data-action="summarize" data-id="${esc(a.id)}" data-force="1">${icons.sparkles} ${esc(a.aiStatus === 'done' ? t(lang, 'detail.resummarize') : t(lang, 'detail.summarizeWithAi'))}</button>`
            : ''
        }
      </div>
      ${image ? `<img class="detail-hero-img" src="${esc(image)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : ''}
      ${transError}
      ${detailAiPanel(a)}
      ${detailFullTextPanel(a)}
      <div class="panel">
        <div class="panel-head">
          <div class="panel-label" style="margin-bottom:0">${esc(t(lang, 'detail.articleText'))}</div>
          ${transChip}
        </div>
        <div class="excerpt">${esc(body)}</div>
        ${
          showOriginal
            ? `<details class="original-text"><summary>${esc(t(lang, 'tr.original'))}</summary><div class="excerpt">${esc(a.content)}</div></details>`
            : ''
        }
      </div>
      ${
        url
          ? `<button class="btn btn-sm btn-ghost" data-action="open-original" data-url="${esc(url)}">${icons.external} ${esc(t(lang, 'detail.readOn', { source: a.sourceName }))}</button>`
          : ''
      }
    </div>`;
  const bodyEl = detailEl.querySelector('.detail-body');
  if (bodyEl) bodyEl.scrollTop = previousSelectedId === selectedId ? prevScroll : 0;
  previousSelectedId = selectedId;
}

function closeDetail(): void {
  selectedId = null;
  previousSelectedId = null;
  detailEl.classList.add('hidden');
  detailBackdropEl.classList.add('hidden');
  detailEl.innerHTML = '';
  if (view !== 'digest') renderList();
}

// ---------------------------------------------------------------------------
// Digest view
// ---------------------------------------------------------------------------

function activeDigest(): Digest | null {
  if (state.digests.length === 0) return null;
  return state.digests.find((d) => d.id === selectedDigestId) ?? state.digests[0];
}

function digestCardHtml(d: Digest): string {
  const lang = currentLang();
  const isAi = d.model !== 'local-extractive';
  return `
  <article class="digest-card">
    <h2 class="digest-title">${esc(d.title)}</h2>
    <div class="digest-meta">
      <span class="chip ${isAi ? 'ai' : 'local'}">${isAi ? `${icons.sparkles} ${esc(d.model)}` : esc(t(lang, 'digest.localChip'))}</span>
      <span>${esc(formatDateTime(d.createdAt))}</span>
      <span class="meta-sep">·</span>
      <span>${esc(storiesLabel(lang, d.articleIds.length))}</span>
      <button class="btn btn-sm btn-ghost" style="margin-left:auto" data-action="delete-digest" data-id="${esc(d.id)}" title="${esc(t(lang, 'digest.deleteTitle'))}">${icons.trash} ${esc(t(lang, 'digest.delete'))}</button>
    </div>
    ${d.intro ? `<p class="digest-intro">${esc(d.intro)}</p>` : ''}
    ${d.sections
      .map(
        (sec) => `
      <section class="digest-section">
        <h3>${esc(sec.heading)}</h3>
        ${sec.items
          .map(
            (item) => `
          <div class="digest-item">
            <h4>${esc(item.title)}</h4>
            <p>${esc(item.summary)}</p>
            <div class="digest-sources">
              ${item.articleIds
                .map((id) => {
                  const art = state.articles.find((x) => x.id === id);
                  if (!art) return '';
                  return `<button class="source-chip" data-action="open-article" data-id="${esc(art.id)}" title="${esc(displayTitle(art))}">${esc(art.sourceName)} · <span data-rel-time="${art.publishedAt}">${esc(timeAgo(art.publishedAt))}</span></button>`;
                })
                .join('')}
            </div>
          </div>`,
          )
          .join('')}
      </section>`,
      )
      .join('')}
  </article>`;
}

function renderDigestView(): void {
  const lang = currentLang();
  const active = activeDigest();
  const canGenerate = state.articles.length > 0 && !digestBusy;
  const tabs =
    state.digests.length > 1
      ? `<div class="digest-tabs">${state.digests
          .map(
            (d) =>
              `<button class="digest-tab ${active && d.id === active.id ? 'active' : ''}" data-action="select-digest" data-id="${esc(d.id)}">${esc(truncate(d.title, 44))}<span class="about-line" data-rel-time="${d.createdAt}">${esc(timeAgo(d.createdAt))}</span></button>`,
          )
          .join('')}</div>`
      : '';

  let bodyHtml: string;
  if (active) {
    bodyHtml = digestCardHtml(active);
  } else if (state.articles.length === 0) {
    bodyHtml = `
      <div class="empty">
        <div class="empty-mark">${icons.sparkles}</div>
        <h2>${esc(t(lang, 'digest.noStories.title'))}</h2>
        <p>${esc(t(lang, 'digest.noStories.text'))}</p>
        <div class="btn-row"><button class="btn btn-primary" data-action="refresh">${icons.refresh} ${esc(t(lang, 'empty.fetchStories'))}</button></div>
      </div>`;
  } else {
    bodyHtml = `
      <div class="empty">
        <div class="empty-mark">${icons.sparkles}</div>
        <h2>${esc(t(lang, 'digest.empty.title'))}</h2>
        <p>${esc(t(lang, 'digest.empty.text', { count: Math.min(25, state.articles.length) }))}</p>
        <div class="btn-row"><button class="btn btn-primary" data-action="generate-digest" ${digestBusy ? 'disabled' : ''}>${icons.sparkles} ${esc(digestBusy ? t(lang, 'digest.writing') : t(lang, 'digest.generate'))}</button></div>
      </div>`;
  }

  const heroDesc = state.settings.hasApiKey
    ? t(lang, 'digest.heroDescAi', { model: state.settings.model })
    : t(lang, 'digest.heroDescLocal');
  const generateLabel = digestBusy
    ? t(lang, 'digest.writing')
    : active
      ? t(lang, 'digest.newDigest')
      : t(lang, 'digest.generate');

  digestViewEl.innerHTML = `
    <div class="digest-wrap">
      <div class="digest-hero">
        <div>
          <h2>${esc(t(lang, 'digest.heroTitle'))}</h2>
          <p>${esc(heroDesc)}</p>
        </div>
        <button class="btn btn-primary" data-action="generate-digest" ${canGenerate ? '' : 'disabled'}>${icons.sparkles} ${esc(generateLabel)}</button>
      </div>
      ${tabs}
      ${bodyHtml}
    </div>`;
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------

function closeModal(): void {
  modalRootEl.innerHTML = '';
  settingsDraft = null;
  confirmHandler = null;
}

function openSettings(): void {
  const s = state.settings;
  settingsDraft = {
    apiKey: '',
    mcpKey: '',
    model: s.model,
    baseUrl: s.baseUrl,
    interests: s.interests,
    uiLanguage: s.uiLanguage,
    refreshMinutes: String(s.refreshMinutes),
    autoSummarize: s.autoSummarize,
  };
  confirmHandler = null;
  modalRootEl.innerHTML = settingsHtml();
  (modalRootEl.querySelector('#set-model') as HTMLInputElement | null)?.focus();
}

function settingsHtml(): string {
  const lang = currentLang();
  const s = state.settings;
  const d = settingsDraft;
  if (!d) return '';
  const keyPlaceholder = s.hasApiKey
    ? t(lang, 'settings.apiKeyPlaceholderSaved')
    : t(lang, 'settings.apiKeyPlaceholderNew');
  const keyHint = s.hasApiKey
    ? t(lang, 'settings.hintSavedKey')
    : appInfo?.hasEnvKey
      ? t(lang, 'settings.hintEnvKey')
      : t(lang, 'settings.hintNoKey');
  const mcpKeyPlaceholder = s.hasMcpKey
    ? t(lang, 'settings.mcpKeyPlaceholderSaved')
    : t(lang, 'settings.mcpKeyPlaceholderNew');
  const mcpKeyHint = s.hasMcpKey ? t(lang, 'settings.mcpKeyHintSaved') : t(lang, 'settings.mcpKeyHint');
  const about = t(lang, 'settings.dataDir', { dir: appInfo?.dataDir ?? '' });
  return `
  <div class="modal-backdrop" data-action="dismiss-modal">
    <div class="modal" role="dialog" aria-modal="true" aria-label="${esc(t(lang, 'settings.title'))}">
      <div class="modal-head">
        <div>
          <h2>${esc(t(lang, 'settings.title'))}</h2>
          <p>${esc(t(lang, 'settings.subtitle'))}</p>
        </div>
        <button class="icon-btn" data-action="close-modal" title="${esc(t(lang, 'detail.closeTitle'))}">${icons.x}</button>
      </div>
      <div class="modal-body">
        <div class="settings-section-title">${esc(t(lang, 'settings.sectionAi'))}</div>
        <div class="field">
          <label for="set-api-key">${esc(t(lang, 'settings.apiKey'))}</label>
          <div class="key-row">
            <input id="set-api-key" data-draft="apiKey" type="password" autocomplete="off" spellcheck="false" placeholder="${esc(keyPlaceholder)}" />
            ${s.hasApiKey ? `<button class="btn btn-sm btn-danger" type="button" data-action="clear-key">${esc(t(lang, 'settings.clear'))}</button>` : ''}
          </div>
          <span class="hint">${esc(keyHint)}</span>
        </div>
        <div class="field-row">
          <div class="field">
            <label for="set-model">${esc(t(lang, 'settings.model'))}</label>
            <input id="set-model" data-draft="model" type="text" list="sloyka-models" value="${esc(d.model)}" spellcheck="false" />
            <datalist id="sloyka-models">
              <option value="deepseek-chat"></option>
              <option value="deepseek-reasoner"></option>
            </datalist>
          </div>
          <div class="field">
            <label for="set-ui-language">${esc(t(lang, 'settings.interfaceLanguage'))}</label>
            <select id="set-ui-language" data-draft="uiLanguage">
              <option value="auto" ${d.uiLanguage === 'auto' ? 'selected' : ''}>${esc(t(lang, 'settings.langAuto'))}</option>
              <option value="en" ${d.uiLanguage === 'en' ? 'selected' : ''}>${esc(t(lang, 'settings.langEn'))}</option>
              <option value="ru" ${d.uiLanguage === 'ru' ? 'selected' : ''}>${esc(t(lang, 'settings.langRu'))}</option>
            </select>
            <span class="hint">${esc(t(lang, 'settings.langHint'))}</span>
          </div>
        </div>
        <div class="field">
          <label for="set-interests">${esc(t(lang, 'settings.interests'))}</label>
          <textarea id="set-interests" data-draft="interests" rows="4" placeholder="${esc(t(lang, 'settings.interestsPlaceholder'))}">${esc(d.interests)}</textarea>
          <span class="hint">${esc(t(lang, 'settings.interestsHint'))}</span>
        </div>
        <details class="advanced">
          <summary>${esc(t(lang, 'settings.advanced'))}</summary>
          <div class="advanced-body">
            <div class="field">
              <label for="set-base-url">${esc(t(lang, 'settings.baseUrl'))}</label>
              <input id="set-base-url" data-draft="baseUrl" type="url" value="${esc(d.baseUrl)}" spellcheck="false" />
              <span class="hint">${esc(t(lang, 'settings.baseUrlHint'))}</span>
            </div>
          </div>
        </details>

        <div class="settings-section-title" style="margin-top:18px">${esc(t(lang, 'settings.sectionMcp'))}</div>
        <div class="field">
          <label for="set-mcp-key">${esc(t(lang, 'settings.mcpKey'))}</label>
          <div class="key-row">
            <input id="set-mcp-key" data-draft="mcpKey" type="password" autocomplete="off" spellcheck="false" placeholder="${esc(mcpKeyPlaceholder)}" />
            ${s.hasMcpKey ? `<button class="btn btn-sm btn-danger" type="button" data-action="clear-mcp-key">${esc(t(lang, 'settings.clear'))}</button>` : ''}
          </div>
          <span class="hint">${esc(mcpKeyHint)}</span>
        </div>

        <div class="settings-section-title">${esc(t(lang, 'settings.sectionRefresh'))}</div>
        <div class="field">
          <label for="set-refresh">${esc(t(lang, 'settings.refreshEvery'))}</label>
          <input id="set-refresh" data-draft="refreshMinutes" type="number" min="0" max="1440" value="${esc(d.refreshMinutes)}" />
          <span class="hint">${esc(t(lang, 'settings.refreshHint'))}</span>
        </div>
        <label class="check">
          <input type="checkbox" data-draft="autoSummarize" ${d.autoSummarize ? 'checked' : ''} />
          <span class="check-text">
            <span class="check-title">${esc(t(lang, 'settings.autoSummarize'))}</span>
            <span class="check-desc">${esc(t(lang, 'settings.autoSummarizeDesc'))}</span>
          </span>
        </label>
        <div class="test-result" id="test-result"></div>
        <div class="settings-section-title" style="margin-top:18px">${esc(t(lang, 'settings.sectionUpdates'))}</div>
        <div class="field">
          <div class="update-settings-row">
            <div>
              <span class="hint" id="update-status-line">${esc(updateStatusText(lang) || t(lang, 'update.sectionHint'))}</span>
            </div>
            <button class="btn btn-sm" type="button" id="btn-check-updates" data-action="check-updates" ${updateStatus.state === 'checking' || updateStatus.state === 'downloading' ? 'disabled' : ''}>${esc(updateStatus.state === 'checking' ? t(lang, 'update.checking') : t(lang, 'update.check'))}</button>
          </div>
        </div>
        <div class="about-line" style="margin-top:12px">${esc(about)}</div>
      </div>
      <div class="modal-foot">
        <button class="btn" type="button" data-action="test-connection">${esc(t(lang, 'settings.test'))}</button>
        <div class="right">
          <button class="btn" type="button" data-action="close-modal">${esc(t(lang, 'settings.cancel'))}</button>
          <button class="btn btn-primary" type="button" data-action="save-settings">${esc(t(lang, 'settings.save'))}</button>
        </div>
      </div>
    </div>
  </div>`;
}

function openAddSource(): void {
  const lang = currentLang();
  settingsDraft = null;
  confirmHandler = null;
  modalRootEl.innerHTML = `
  <div class="modal-backdrop" data-action="dismiss-modal">
    <div class="modal narrow add-source-modal" role="dialog" aria-modal="true" aria-label="${esc(t(lang, 'addSource.title'))}">
      <div class="modal-head">
        <div>
          <h2>${esc(t(lang, 'addSource.title'))}</h2>
          <p>${esc(t(lang, 'addSource.subtitle'))}</p>
        </div>
        <button class="icon-btn" data-action="close-modal" title="${esc(t(lang, 'detail.closeTitle'))}">${icons.x}</button>
      </div>
      <form id="add-source-form" novalidate>
        <div class="modal-body">
          <div class="field">
            <label for="src-url">${esc(t(lang, 'addSource.url'))}</label>
            <input id="src-url" name="url" type="url" placeholder="https://example.com/rss.xml" required autocomplete="off" spellcheck="false" />
          </div>
          <div class="field">
            <label for="src-name">${esc(t(lang, 'addSource.name'))} <span style="color:var(--dim);font-weight:400">${esc(t(lang, 'addSource.optional'))}</span></label>
            <input id="src-name" name="name" type="text" placeholder="${esc(t(lang, 'addSource.namePlaceholder'))}" autocomplete="off" />
          </div>
          <div class="field">
            <label for="src-cat">${esc(t(lang, 'addSource.category'))} <span style="color:var(--dim);font-weight:400">${esc(t(lang, 'addSource.optional'))}</span></label>
            <div class="combo-wrap">
              <input id="src-cat" name="category" type="text" placeholder="${esc(t(lang, 'addSource.categoryPlaceholder'))}" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="src-cat-suggestions" />
              <div id="src-cat-suggestions" class="combo-suggestions hidden" role="listbox" aria-label="${esc(t(lang, 'addSource.categorySuggestions'))}"></div>
            </div>
          </div>
          <div id="add-source-error" class="alert hidden"></div>
        </div>
        <div class="modal-foot">
          <div class="right">
            <button class="btn" type="button" data-action="close-modal">${esc(t(lang, 'settings.cancel'))}</button>
            <button class="btn btn-primary" type="submit" id="add-source-submit">${esc(t(lang, 'addSource.add'))}</button>
          </div>
        </div>
      </form>
    </div>
  </div>`;
  (modalRootEl.querySelector('#src-url') as HTMLInputElement | null)?.focus();
  setupCategorySuggestions();
}

function existingCategoryNames(): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const src of state.sources) {
    const name = (src.category ?? '').trim() || 'General';
    const key = name.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  const locale = currentLang() === 'ru' ? 'ru' : 'en';
  names.sort((a, b) => a.localeCompare(b, locale, { sensitivity: 'base' }));
  return names;
}

function setupCategorySuggestions(): void {
  const input = modalRootEl.querySelector('#src-cat') as HTMLInputElement | null;
  const list = modalRootEl.querySelector('#src-cat-suggestions') as HTMLDivElement | null;
  if (!input || !list) return;
  const all = existingCategoryNames();
  let items: string[] = [];
  let active = -1;

  const closeList = (): void => {
    list.classList.add('hidden');
    list.innerHTML = '';
    items = [];
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };

  const renderList = (query: string): void => {
    list.innerHTML = items
      .map((name, index) => {
        const isActive = index === active;
        const body =
          query.length > 0
            ? `<span class="combo-prefix">${esc(name.slice(0, query.length))}</span><span class="combo-rest">${esc(name.slice(query.length))}</span>`
            : `<span>${esc(name)}</span>`;
        return `<div class="combo-item ${isActive ? 'active' : ''}" role="option" id="src-cat-option-${index}" data-index="${index}" aria-selected="${isActive ? 'true' : 'false'}">${body}</div>`;
      })
      .join('');
    list.classList.remove('hidden');
    input.setAttribute('aria-expanded', 'true');
    if (active >= 0) input.setAttribute('aria-activedescendant', `src-cat-option-${active}`);
    else input.removeAttribute('aria-activedescendant');
  };

  const openList = (): void => {
    const raw = input.value;
    const trimmed = raw.trimStart();
    const query = trimmed.toLocaleLowerCase();
    if (!all.length) {
      closeList();
      return;
    }
    const next = all.filter((name) => name.toLocaleLowerCase().startsWith(query));
    if (!next.length || (query.length > 0 && next.length === 1 && next[0].toLocaleLowerCase() === query)) {
      closeList();
      return;
    }
    items = next;
    active = 0;
    renderList(trimmed);
  };

  const choose = (index: number): void => {
    const value = items[index];
    if (!value) return;
    input.value = value;
    input.setSelectionRange(value.length, value.length);
    closeList();
  };

  input.addEventListener('input', openList);
  input.addEventListener('focus', openList);
  input.addEventListener('blur', () => {
    // Let a click on a suggestion land before hiding the list.
    setTimeout(() => {
      if (document.activeElement !== input) closeList();
    }, 0);
  });

  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const open = !list.classList.contains('hidden') && items.length > 0;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        openList();
        return;
      }
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      active = (active + delta + items.length) % items.length;
      renderList(input.value.trimStart());
      return;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      if (!open) return;
      e.preventDefault();
      e.stopPropagation();
      choose(active >= 0 ? active : 0);
      return;
    }
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      closeList();
    }
  });

  list.addEventListener('mousedown', (e) => {
    e.preventDefault();
  });
  list.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('.combo-item');
    if (!target) return;
    const index = Number(target.dataset.index);
    if (Number.isInteger(index)) choose(index);
  });
}

function openConfirm(title: string, message: string, confirmLabel: string, danger: boolean, onConfirm: () => void | Promise<void>): void {
  const lang = currentLang();
  confirmHandler = onConfirm;
  settingsDraft = null;
  modalRootEl.innerHTML = `
  <div class="modal-backdrop" data-action="dismiss-modal">
    <div class="modal narrow" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head">
        <div>
          <h2>${esc(title)}</h2>
          <p>${esc(message)}</p>
        </div>
        <button class="icon-btn" data-action="close-modal" title="${esc(t(lang, 'detail.closeTitle'))}">${icons.x}</button>
      </div>
      <div class="modal-foot">
        <div class="right">
          <button class="btn" type="button" data-action="close-modal">${esc(t(lang, 'settings.cancel'))}</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" type="button" data-action="confirm-ok">${esc(confirmLabel)}</button>
        </div>
      </div>
    </div>
  </div>`;
  (modalRootEl.querySelector('[data-action="confirm-ok"]') as HTMLButtonElement | null)?.focus();
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

async function markAllAsRead(): Promise<void> {
  if (!state.articles.some((a) => !a.read)) return;
  try {
    const marked = await api.markAllRead();
    await reloadState();
    if (marked > 0) showToast('success', tr('toast.markedAllRead', { count: marked }));
  } catch (err) {
    showToast('error', cleanError(err));
  }
}

async function refreshNow(): Promise<void> {
  if (refreshing) return;
  try {
    await api.fetchFeeds();
  } catch (err) {
    showToast('error', cleanError(err));
  }
}

async function refreshSourceNow(id: string): Promise<void> {
  if (sourceRefreshing.has(id)) return;
  sourceRefreshing.add(id);
  renderSources();
  try {
    await api.refreshSource(id);
  } catch (err) {
    showToast('error', cleanError(err));
  } finally {
    sourceRefreshing.delete(id);
    renderSources();
  }
}

function toggleSourceFilter(id: string): void {
  if (!state.sources.some((s) => s.id === id)) return;
  if (sourceFilter === id) {
    sourceFilter = null;
  } else {
    sourceFilter = id;
    view = 'all';
    closeDetailSilently();
  }
  renderAll();
}

async function selectArticle(id: string): Promise<void> {
  const article = state.articles.find((a) => a.id === id);
  if (!article) return;
  if (view === 'digest') view = 'all';
  selectedId = id;
  renderList();
  renderDetail();
  maybeLoadFullText(article);
  maybeTranslateFullText(article);
  if (!article.read) {
    try {
      const updated = await api.updateArticle(id, { read: true });
      applyLocalArticle(updated);
    } catch (err) {
      showToast('error', cleanError(err));
    }
  }
}

function applyLocalArticle(updated: Article): void {
  const idx = state.articles.findIndex((a) => a.id === updated.id);
  if (idx >= 0) state.articles[idx] = updated;
  renderNav();
  renderTopbar();
  if (selectedId === updated.id) {
    renderDetail();
    maybeTranslateFullText(updated);
  }
  if (readerId === updated.id) {
    renderReader();
    maybeTranslateFullText(updated);
  }
  if (view === 'digest') {
    renderDigestView();
  } else {
    const existing = articleListEl.querySelector(`[data-card-id="${cssEscape(updated.id)}"]`);
    const fresh = cardHtml(updated);
    if (existing) {
      existing.outerHTML = fresh;
    } else {
      renderList();
    }
  }
}

function cssEscape(value: string): string {
  return value.replace(/["\\]/g, '\\$&');
}

async function toggleStar(id: string): Promise<void> {
  const article = state.articles.find((a) => a.id === id);
  if (!article) return;
  try {
    const updated = await api.updateArticle(id, { starred: !article.starred });
    applyLocalArticle(updated);
    if (view === 'starred') renderList();
  } catch (err) {
    showToast('error', cleanError(err));
  }
}

async function summarize(id: string, force: boolean): Promise<void> {
  try {
    await api.summarizeArticle(id, force);
  } catch (err) {
    showToast('error', cleanError(err));
  }
}

async function rankNow(): Promise<void> {
  if (rankingBusy) return;
  rankingBusy = true;
  renderSidebarFooter();
  try {
    await api.rankArticles();
  } catch (err) {
    showToast('error', cleanError(err));
  } finally {
    rankingBusy = false;
    renderSidebarFooter();
  }
}

async function generateDigest(): Promise<void> {
  if (digestBusy) return;
  digestBusy = true;
  renderDigestView();
  renderSidebarFooter();
  try {
    const digest = await api.generateDigest();
    selectedDigestId = digest.id;
  } catch (err) {
    showToast('error', cleanError(err));
  } finally {
    digestBusy = false;
    renderAll();
  }
}

async function deleteDigest(id: string): Promise<void> {
  try {
    await api.deleteDigest(id);
    state = await api.getState();
    if (selectedDigestId === id) selectedDigestId = state.digests[0]?.id ?? null;
    renderAll();
  } catch (err) {
    showToast('error', cleanError(err));
  }
}

async function saveSettings(): Promise<void> {
  const d = settingsDraft;
  if (!d) return;
  const patch: Partial<Settings> = {
    model: d.model,
    baseUrl: d.baseUrl,
    interests: d.interests,
    uiLanguage: d.uiLanguage,
    refreshMinutes: Number(d.refreshMinutes),
    autoSummarize: d.autoSummarize,
  };
  if (d.apiKey.trim()) patch.deepseekApiKey = d.apiKey.trim();
  if (d.mcpKey.trim()) patch.mcpApiKey = d.mcpKey.trim();
  try {
    state = await api.updateSettings(patch);
    closeModal();
    renderAll();
    void refreshBalance();
    const selected = selectedId ? state.articles.find((a) => a.id === selectedId) : undefined;
    if (selected) maybeLoadFullText(selected);
    showToast('success', tr('toast.settingsSaved'));
  } catch (err) {
    showToast('error', cleanError(err));
  }
}

async function testConnection(): Promise<void> {
  const d = settingsDraft;
  const resultEl = modalRootEl.querySelector('#test-result') as HTMLDivElement | null;
  if (!d || !resultEl) return;
  resultEl.className = 'test-result';
  resultEl.textContent = tr('settings.testing');
  const draft: Partial<Settings> = { model: d.model, baseUrl: d.baseUrl };
  if (d.apiKey.trim()) draft.deepseekApiKey = d.apiKey.trim();
  try {
    const res = await api.testConnection(draft);
    resultEl.className = `test-result ${res.ok ? 'ok' : 'fail'}`;
    resultEl.textContent = res.ok ? `✓ ${res.message}` : `✗ ${res.message}`;
  } catch (err) {
    resultEl.className = 'test-result fail';
    resultEl.textContent = `✗ ${cleanError(err)}`;
  }
}

async function clearApiKey(): Promise<void> {
  try {
    state = await api.updateSettings({ deepseekApiKey: '' });
    balance = null;
    if (settingsDraft) settingsDraft.apiKey = '';
    modalRootEl.innerHTML = settingsHtml();
    renderAll();
    const resultEl = modalRootEl.querySelector('#test-result') as HTMLDivElement | null;
    if (resultEl) {
      resultEl.className = 'test-result ok';
      resultEl.textContent = tr('settings.clearedResult');
    }
    showToast('info', tr('toast.keyCleared'));
  } catch (err) {
    showToast('error', cleanError(err));
  }
}

async function clearMcpKey(): Promise<void> {
  try {
    state = await api.updateSettings({ mcpApiKey: '' });
    if (settingsDraft) settingsDraft.mcpKey = '';
    modalRootEl.innerHTML = settingsHtml();
    renderAll();
    showToast('info', tr('toast.mcpKeyCleared'));
  } catch (err) {
    showToast('error', cleanError(err));
  }
}

async function switchUiLanguage(lang: UiLang): Promise<void> {
  if (currentLang() === lang && state.settings.uiLanguage === lang) return;
  try {
    state = await api.updateSettings({ uiLanguage: lang });
    renderAll();
    if (lang === 'ru' && !state.settings.hasApiKey) {
      showToast('info', tr('toast.ruNoKey'));
    }
  } catch (err) {
    showToast('error', cleanError(err));
  }
}

async function submitAddSource(): Promise<void> {
  const lang = currentLang();
  const form = modalRootEl.querySelector('#add-source-form') as HTMLFormElement | null;
  const errorEl = modalRootEl.querySelector('#add-source-error') as HTMLDivElement | null;
  if (!form || !errorEl) return;
  const urlInput = form.querySelector('#src-url') as HTMLInputElement;
  const nameInput = form.querySelector('#src-name') as HTMLInputElement;
  const catInput = form.querySelector('#src-cat') as HTMLInputElement;
  const submitBtn = form.querySelector('#add-source-submit') as HTMLButtonElement;
  const url = urlInput.value.trim();
  errorEl.classList.add('hidden');
  if (!url) {
    errorEl.textContent = t(lang, 'addSource.urlRequired');
    errorEl.classList.remove('hidden');
    urlInput.focus();
    return;
  }
  submitBtn.disabled = true;
  submitBtn.textContent = t(lang, 'addSource.verifying');
  try {
    await api.addSource({
      url,
      name: nameInput.value.trim() || undefined,
      category: catInput.value.trim() || undefined,
    });
    closeModal();
    await reloadState();
  } catch (err) {
    errorEl.textContent = cleanError(err);
    errorEl.classList.remove('hidden');
    submitBtn.disabled = false;
    submitBtn.textContent = t(currentLang(), 'addSource.add');
  }
}

async function removeSource(id: string): Promise<void> {
  const lang = currentLang();
  const src = state.sources.find((s) => s.id === id);
  if (!src) return;
  openConfirm(
    t(lang, 'confirm.removeSource.title'),
    t(lang, 'confirm.removeSource.message', { name: src.name }),
    t(lang, 'confirm.removeSource.ok'),
    true,
    async () => {
      try {
        await api.removeSource(id);
        await reloadState();
        showToast('info', tr('toast.sourceRemoved', { name: src.name }));
      } catch (err) {
        showToast('error', cleanError(err));
      }
    },
  );
}

// ---------------------------------------------------------------------------
// Event handling
// ---------------------------------------------------------------------------

async function reloadState(): Promise<void> {
  if (reloading) {
    reloadQueued = true;
    return;
  }
  reloading = true;
  try {
    state = await api.getState();
    if (sourceFilter && !state.sources.some((s) => s.id === sourceFilter)) {
      sourceFilter = null;
    }
    if (!state.digests.some((d) => d.id === selectedDigestId)) {
      selectedDigestId = state.digests[0]?.id ?? null;
    }
    renderAll();
    void refreshStorageInfo();
  } catch (err) {
    showToast('error', cleanError(err));
  } finally {
    reloading = false;
    if (reloadQueued) {
      reloadQueued = false;
      void reloadState();
    }
  }
}

function renderAll(): void {
  applyStaticLabels();
  renderSidebar();
  renderTopbar();
  renderStatusStrip();
  renderList();
  renderDetail();
  renderReader();
}

function handleEvent(ev: AppEvent): void {
  const lang = currentLang();
  switch (ev.type) {
    case 'state-changed':
      void reloadState();
      break;
    case 'article-updated':
      applyLocalArticle(ev.article);
      break;
    case 'refresh-start':
      refreshing = true;
      refreshProgress = { done: 0, total: ev.sources, sourceName: '' };
      renderTopbar();
      renderStatusStrip();
      renderSidebarFooter();
      break;
    case 'refresh-progress':
      refreshProgress = { done: ev.done, total: ev.total, sourceName: ev.sourceName };
      renderStatusStrip();
      renderSidebarFooter();
      break;
    case 'refresh-done':
      refreshing = false;
      refreshProgress = null;
      renderTopbar();
      renderStatusStrip();
      renderSidebarFooter();
      void refreshBalance();
      if (ev.errors > 0 && ev.added === 0) {
        showToast('error', t(lang, 'toast.refreshErrorsOnly', { errors: errorsLabel(lang, ev.errors) }));
      } else if (ev.errors > 0) {
        showToast(
          'info',
          t(lang, 'toast.refreshPartial', {
            added: storiesLabel(lang, ev.added),
            errors: sourcesLabel(lang, ev.errors),
          }),
        );
      } else if (ev.added > 0) {
        showToast('success', t(lang, 'toast.refreshAdded', { added: storiesLabel(lang, ev.added) }));
      } else {
        showToast('info', t(lang, 'toast.refreshUpToDate'));
      }
      break;
    case 'ai-progress':
      aiProgress = { pending: ev.pending, done: ev.done, total: ev.total };
      renderStatusStrip();
      renderSidebarFooter();
      if (ev.pending === 0) void refreshBalance();
      break;
    case 'digest-updated': {
      state.digests = [ev.digest, ...state.digests.filter((d) => d.id !== ev.digest.id)];
      selectedDigestId = ev.digest.id;
      view = 'digest';
      renderAll();
      break;
    }
    case 'toast':
      showToast(ev.kind, ev.message);
      break;
    case 'update-status': {
      const prev = updateStatus.state;
      updateStatus = ev.update;
      renderSidebarFooter();
      refreshUpdateSettingsUi();
      if (updateStatus.state === 'downloaded' && prev !== 'downloaded' && updateStatus.version) {
        showToast('success', t(lang, 'update.readyToast', { version: updateStatus.version }));
      }
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// Event wiring
// ---------------------------------------------------------------------------

function handleAction(action: string, el: HTMLElement, event: Event): void {
  const id = el.dataset.id ?? '';
  switch (action) {
    case 'nav': {
      const next = el.dataset.view as View | undefined;
      if (next && (next !== view || sourceFilter !== null)) {
        view = next;
        sourceFilter = null;
        closeReader();
        closeDetailSilently();
        renderAll();
      }
      break;
    }
    case 'filter-source':
      toggleSourceFilter(id);
      break;
    case 'toggle-category': {
      const category = el.dataset.category ?? '';
      if (!category) break;
      if (collapsedCategories.has(category)) collapsedCategories.delete(category);
      else collapsedCategories.add(category);
      saveCollapsedCategories();
      renderSources();
      break;
    }
    case 'refresh-source':
      void refreshSourceNow(id);
      break;
    case 'sort': {
      const next = el.dataset.sort as SortMode | undefined;
      if (next) {
        sortMode = next;
        renderTopbar();
        renderList();
      }
      break;
    }
    case 'set-ui-lang': {
      const lang = el.dataset.lang;
      if (lang === 'en' || lang === 'ru') void switchUiLanguage(lang);
      break;
    }
    case 'mark-all-read':
      void markAllAsRead();
      break;
    case 'refresh':
      void refreshNow();
      break;
    case 'settings':
      openSettings();
      break;
    case 'add-source':
      openAddSource();
      break;
    case 'import-opml':
      void api.importOpml().catch((err) => showToast('error', cleanError(err)));
      break;
    case 'toggle-source':
      void api.toggleSource(id).catch((err) => showToast('error', cleanError(err)));
      break;
    case 'remove-source':
      void removeSource(id);
      break;
    case 'open-article':
      if (el.classList.contains('card') || el.dataset.cardId || el.classList.contains('source-chip')) {
        void selectArticle(id);
      }
      break;
    case 'close-detail':
      closeDetail();
      break;
    case 'open-reader':
      openReader(id);
      break;
    case 'close-reader':
      closeReader();
      break;
    case 'translate-fulltext':
      void requestFullTextTranslation(id, true);
      break;
    case 'star':
      event.stopPropagation();
      void toggleStar(id);
      break;
    case 'open-original': {
      const url = el.dataset.url;
      if (url) void api.openExternal(url).catch((err) => showToast('error', cleanError(err)));
      break;
    }
    case 'summarize':
      void summarize(id, el.dataset.force === '1');
      break;
    case 'refresh-fulltext':
      void requestFullText(id, true);
      break;
    case 'clear-mcp-key':
      void clearMcpKey();
      break;
    case 'rank':
      void rankNow();
      break;
    case 'generate-digest':
      void generateDigest();
      break;
    case 'select-digest':
      selectedDigestId = id;
      renderDigestView();
      break;
    case 'delete-digest': {
      const d = state.digests.find((x) => x.id === id);
      if (!d) break;
      const lang = currentLang();
      openConfirm(
        t(lang, 'confirm.deleteDigest.title'),
        t(lang, 'confirm.deleteDigest.message', { title: d.title }),
        t(lang, 'confirm.deleteDigest.ok'),
        true,
        () => deleteDigest(id),
      );
      break;
    }
    case 'clear-filters':
      search = '';
      searchEl.value = '';
      unreadOnly = false;
      unreadOnlyEl.checked = false;
      sourceFilter = null;
      renderSidebar();
      renderTopbar();
      renderList();
      break;
    case 'dismiss-modal':
      if (!(event.target as HTMLElement).closest('.modal')) closeModal();
      break;
    case 'close-modal':
      closeModal();
      break;
    case 'save-settings':
      void saveSettings();
      break;
    case 'test-connection':
      void testConnection();
      break;
    case 'check-updates':
      void checkUpdatesManually();
      break;
    case 'install-update':
      void api
        .installUpdate()
        .then(() => showToast('info', tr('update.installing')))
        .catch((err) => showToast('error', cleanError(err)));
      break;
    case 'clear-key':
      void clearApiKey();
      break;
    case 'confirm-ok': {
      const fn = confirmHandler;
      closeModal();
      if (fn) void fn();
      break;
    }
  }
}

function closeDetailSilently(): void {
  selectedId = null;
  previousSelectedId = null;
  detailEl.classList.add('hidden');
  detailBackdropEl.classList.add('hidden');
  detailEl.innerHTML = '';
}

function bindEvents(): void {
  api.onEvent(handleEvent);

  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const el = target.closest('[data-action]') as HTMLElement | null;
    if (!el) return;
    const action = el.dataset.action;
    if (!action) return;
    handleAction(action, el, e);
  });

  document.addEventListener('submit', (e) => {
    const form = e.target as HTMLFormElement;
    if (form && form.id === 'add-source-form') {
      e.preventDefault();
      void submitAddSource();
    }
  });

  searchEl.addEventListener('input', () => {
    search = searchEl.value;
    renderList();
  });

  unreadOnlyEl.addEventListener('change', () => {
    unreadOnly = unreadOnlyEl.checked;
    renderList();
  });

  detailBackdropEl.addEventListener('click', closeDetail);

  modalRootEl.addEventListener('input', (e) => {
    syncDraft(e.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement);
  });
  modalRootEl.addEventListener('change', (e) => {
    syncDraft(e.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement);
  });

  document.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement | null;
    const typing =
      !!target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
    if (e.key === 'Escape') {
      if (modalRootEl.innerHTML.trim()) {
        closeModal();
      } else if (readerId) {
        closeReader();
      } else if (selectedId) {
        closeDetail();
      }
      return;
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '/') {
      e.preventDefault();
      searchEl.focus();
      searchEl.select();
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      void refreshNow();
    }
  });
}

function syncDraft(target: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): void {
  const draft = settingsDraft;
  if (!draft) return;
  const field = (target as HTMLElement).dataset.draft as keyof SettingsDraft | undefined;
  if (!field) return;
  if (target instanceof HTMLInputElement && target.type === 'checkbox') {
    (draft as unknown as Record<string, unknown>)[field] = target.checked;
  } else {
    (draft as unknown as Record<string, unknown>)[field] = target.value;
  }
}

function refreshRelativeTimes(): void {
  renderTopbar();
  renderSources();
  void refreshStorageInfo();
  document.querySelectorAll<HTMLElement>('[data-rel-time]').forEach((el) => {
    const ts = Number(el.dataset.relTime);
    if (Number.isFinite(ts)) el.textContent = timeAgo(ts);
  });
}

async function init(): Promise<void> {
  bindEvents();
  try {
    const [loadedState, info, upd] = await Promise.all([api.getState(), api.getAppInfo(), api.getUpdateStatus()]);
    state = loadedState;
    appInfo = info;
    updateStatus = upd;
    selectedDigestId = state.digests[0]?.id ?? null;
    renderAll();
    void refreshBalance();
    void refreshStorageInfo();
    setInterval(refreshRelativeTimes, 30_000);
  } catch (err) {
    showToast('error', tr('app.loadError', { error: cleanError(err) }));
  }
}

void init();
