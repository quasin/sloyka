import type {
  AppEvent,
  AppInfo,
  Article,
  Digest,
  Language,
  SerializedState,
  Settings,
  SloykaApi,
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
  model: string;
  baseUrl: string;
  interests: string;
  language: Language;
  refreshMinutes: string;
  maxPerFeed: string;
  autoSummarize: boolean;
  summarizeLimit: string;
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

const EMPTY_SETTINGS: Settings & { hasApiKey: boolean } = {
  deepseekApiKey: '',
  model: 'deepseek-chat',
  baseUrl: 'https://api.deepseek.com',
  interests: '',
  language: 'auto',
  refreshMinutes: 30,
  maxPerFeed: 25,
  autoSummarize: true,
  summarizeLimit: 8,
  hasApiKey: false,
};

let state: SerializedState = {
  settings: EMPTY_SETTINGS,
  sources: [],
  articles: [],
  digests: [],
};
let appInfo: AppInfo | null = null;
let view: View = 'for-you';
let sortMode: SortMode = 'for-you';
let selectedId: string | null = null;
let previousSelectedId: string | null = null;
let search = '';
let unreadOnly = false;
let refreshing = false;
let refreshProgress: { done: number; total: number; sourceName: string } | null = null;
let aiProgress: { pending: number; done: number; total: number } | null = null;
let selectedDigestId: string | null = null;
let digestBusy = false;
let rankingBusy = false;
let settingsDraft: SettingsDraft | null = null;
let confirmHandler: (() => void | Promise<void>) | null = null;
let reloading = false;
let reloadQueued = false;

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
const viewTitleEl = byId<HTMLHeadingElement>('view-title');
const viewSubEl = byId<HTMLParagraphElement>('view-sub');
const searchEl = byId<HTMLInputElement>('search');
const sortSegEl = byId<HTMLDivElement>('sort-seg');
const unreadToggleEl = byId<HTMLLabelElement>('unread-toggle');
const unreadOnlyEl = byId<HTMLInputElement>('unread-only');
const refreshBtn = byId<HTMLButtonElement>('btn-refresh');
const refreshLabelEl = byId<HTMLSpanElement>('btn-refresh-label');
const statusStripEl = byId<HTMLDivElement>('status-strip');
const listViewEl = byId<HTMLElement>('list-view');
const digestViewEl = byId<HTMLElement>('digest-view');
const articleListEl = byId<HTMLDivElement>('article-list');
const detailEl = byId<HTMLElement>('detail');
const detailBackdropEl = byId<HTMLDivElement>('detail-backdrop');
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
  const t = text ?? '';
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  if (!Number.isFinite(diff)) return '';
  const sec = Math.max(0, Math.round(diff / 1000));
  if (sec < 60) return 'just now';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 14) return `${days}d ago`;
  return formatDate(ts);
}

function formatDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return '';
  }
}

function formatDateTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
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

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function scoreLabel(score: number): string {
  if (score >= 80) return 'Must-read';
  if (score >= 60) return 'Relevant';
  if (score >= 40) return 'Interesting';
  return 'Low signal';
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

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------

function navItems(): { id: View; label: string; icon: string; count: number }[] {
  const unread = state.articles.filter((a) => !a.read).length;
  const starred = state.articles.filter((a) => a.starred).length;
  return [
    { id: 'for-you', label: 'For You', icon: icons.sparkles, count: unread },
    { id: 'all', label: 'All Articles', icon: icons.layers, count: state.articles.length },
    { id: 'starred', label: 'Starred', icon: icons.star, count: starred },
    { id: 'digest', label: 'AI Digest', icon: icons.digest, count: state.digests.length },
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

function renderSources(): void {
  if (state.sources.length === 0) {
    sourceListEl.innerHTML = `<div class="about-line" style="padding: 8px 12px">No sources yet. Add an RSS feed or import an OPML file.</div>`;
    return;
  }
  sourceListEl.innerHTML = state.sources
    .map((src) => {
      const count = state.articles.filter((a) => a.sourceId === src.id).length;
      const initial = (src.name.trim()[0] ?? '?').toUpperCase();
      let meta: string;
      let metaClass = '';
      if (src.lastError) {
        meta = `Error: ${truncate(src.lastError, 46)}`;
        metaClass = 'error';
      } else if (src.lastFetchedAt) {
        meta = `${plural(count, 'story', 'stories')} · ${timeAgo(src.lastFetchedAt)}`;
      } else {
        meta = `${plural(count, 'story', 'stories')} · not fetched`;
      }
      return `
      <div class="source-row ${src.enabled ? '' : 'disabled'}">
        <div class="source-dot">${esc(initial)}</div>
        <div class="source-info">
          <div class="source-name" title="${esc(src.url)}">${esc(src.name)}</div>
          <div class="source-meta ${metaClass}" title="${src.lastError ? esc(src.lastError) : esc(src.url)}">${esc(meta)}</div>
        </div>
        <div class="source-actions">
          <button class="switch ${src.enabled ? 'on' : ''}" data-action="toggle-source" data-id="${esc(src.id)}" title="${src.enabled ? 'Enabled — click to pause' : 'Disabled — click to enable'}"></button>
          <button class="source-remove" data-action="remove-source" data-id="${esc(src.id)}" title="Remove source">
            <svg viewBox="0 0 24 24" width="13" height="13"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </div>
      </div>`;
    })
    .join('');
}

function renderSidebarFooter(): void {
  const s = state.settings;
  const aiBusy = refreshing || (aiProgress !== null && aiProgress.pending > 0);
  let modeClass = s.hasApiKey ? 'online' : '';
  let modeText = s.hasApiKey ? `DeepSeek · ${s.model}` : 'Local mode · add a key';
  if (refreshing && refreshProgress) {
    modeClass += ' busy';
    modeText = refreshProgress.sourceName
      ? `Fetching ${refreshProgress.sourceName}…`
      : 'Refreshing feeds…';
  } else if (aiBusy && aiProgress && aiProgress.pending > 0) {
    modeClass += ' busy';
    modeText = `AI reading ${plural(aiProgress.pending, 'story', 'stories')}…`;
  }
  footerEl.innerHTML = `
    <div class="ai-mode ${modeClass}">
      <span class="dot"></span>
      <span>${esc(modeText)}</span>
    </div>
    <div style="display:flex;gap:8px">
      <button class="btn btn-sm" style="flex:1;justify-content:center" data-action="rank" ${!s.hasApiKey || rankingBusy ? 'disabled' : ''} title="${s.hasApiKey ? 'Score all stories against your interests with DeepSeek' : 'Add a DeepSeek API key to rank with AI'}">
        ${icons.bolt} ${rankingBusy ? 'Ranking…' : 'AI Rank'}
      </button>
      <button class="btn btn-sm" style="flex:1;justify-content:center" data-action="settings" title="Settings">
        ${icons.settings} Settings
      </button>
    </div>`;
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
  const unread = state.articles.filter((a) => !a.read).length;
  const latestFetch = Math.max(0, ...state.sources.map((s) => s.lastFetchedAt ?? 0));
  const updated = latestFetch ? `updated ${timeAgo(latestFetch)}` : 'not refreshed yet';
  switch (view) {
    case 'for-you':
      return {
        title: 'For You',
        sub: `${plural(unread, 'unread story', 'unread stories')} of ${state.articles.length} · ranked for your interests · ${updated}`,
      };
    case 'all':
      return { title: 'All Articles', sub: `${plural(state.articles.length, 'story', 'stories')} from ${plural(state.sources.length, 'source', 'sources')} · ${updated}` };
    case 'starred': {
      const starred = state.articles.filter((a) => a.starred).length;
      return { title: 'Starred', sub: `${plural(starred, 'saved story', 'saved stories')}` };
    }
    case 'digest':
      return { title: 'AI Digest', sub: `${plural(state.digests.length, 'briefing', 'briefings')} generated by ${state.settings.hasApiKey ? 'DeepSeek' : 'local summarizer'}` };
  }
}

function renderTopbar(): void {
  const meta = viewMeta();
  viewTitleEl.textContent = meta.title;
  viewSubEl.textContent = meta.sub;

  const isDigest = view === 'digest';
  sortSegEl.classList.toggle('hidden', isDigest);
  unreadToggleEl.classList.toggle('hidden', isDigest);
  sortSegEl.innerHTML = (
    [
      { id: 'for-you', label: 'Best' },
      { id: 'newest', label: 'Newest' },
    ] as { id: SortMode; label: string }[]
  )
    .map(
      (o) =>
        `<button class="${sortMode === o.id ? 'active' : ''}" data-action="sort" data-sort="${o.id}">${o.label}</button>`,
    )
    .join('');
  unreadOnlyEl.checked = unreadOnly;

  refreshBtn.disabled = refreshing;
  refreshBtn.classList.toggle('spinning', refreshing);
  refreshLabelEl.textContent = refreshing ? 'Refreshing…' : 'Refresh';
}

function renderStatusStrip(): void {
  const parts: string[] = [];
  if (refreshing && refreshProgress) {
    const pct = refreshProgress.total ? Math.round((refreshProgress.done / refreshProgress.total) * 100) : 0;
    parts.push(`
      <span class="spinner"></span>
      <span>${refreshProgress.sourceName ? `Fetching ${esc(refreshProgress.sourceName)}…` : 'Refreshing feeds…'}</span>
      <span class="bar"><i style="width:${pct}%"></i></span>
      <span>${refreshProgress.done}/${refreshProgress.total} sources</span>`);
  } else if (aiProgress && aiProgress.pending > 0) {
    const total = Math.max(aiProgress.total, aiProgress.done + aiProgress.pending, 1);
    const pct = Math.min(100, Math.round((aiProgress.done / total) * 100));
    parts.push(`
      <span class="spinner"></span>
      <span>AI is reading ${plural(aiProgress.pending, 'story', 'stories')}…</span>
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
    article.sourceName,
    article.content,
    article.category ?? '',
    article.whyItMatters ?? '',
    ...(article.tags ?? []),
    ...(article.summary ?? []),
  ]
    .join(' ')
    .toLowerCase();
  const tokens = q.split(/\s+/).filter(Boolean);
  return tokens.every((t) => haystack.includes(t));
}

function visibleArticles(): Article[] {
  let list = [...state.articles];
  if (view === 'starred') list = list.filter((a) => a.starred);
  if (unreadOnly) list = list.filter((a) => !a.read);
  const q = search.trim().toLowerCase();
  if (q) list = list.filter((a) => matchesSearch(a, q));

  const mode: SortMode = view === 'for-you' ? sortMode : sortMode;
  if (view === 'starred' && sortMode === 'for-you') {
    list.sort((a, b) => Number(b.starred) - Number(a.starred) || b.publishedAt - a.publishedAt);
  } else if (mode === 'for-you' && view !== 'all') {
    list.sort((a, b) => effectiveScore(b) - effectiveScore(a) || b.publishedAt - a.publishedAt);
  } else if (mode === 'for-you') {
    list.sort((a, b) => effectiveScore(b) - effectiveScore(a) || b.publishedAt - a.publishedAt);
  } else {
    list.sort((a, b) => b.publishedAt - a.publishedAt);
  }
  return list;
}

function aiRowHtml(a: Article): string {
  const chips: string[] = [];
  if (a.aiStatus === 'pending') {
    chips.push('<span class="chip pending"><span class="pulse-dot"></span>AI reading…</span>');
  } else if (a.aiStatus === 'error') {
    chips.push(`<span class="chip error" title="${esc(a.aiError ?? 'AI request failed')}">AI failed · local summary</span>`);
  } else if (a.aiStatus === 'done') {
    if (a.aiModel && a.aiModel !== 'local-extractive') {
      chips.push(`<span class="chip ai" title="Summarized with ${esc(a.aiModel)}">${icons.sparkles} AI summary</span>`);
    } else {
      chips.push('<span class="chip local" title="Extractive summary generated on this device">Local summary</span>');
    }
    if (a.sentiment && a.sentiment !== 'neutral' && a.aiStatus === 'done' && a.aiModel !== 'local-extractive') {
      chips.push(`<span class="chip">${esc(a.sentiment)}</span>`);
    }
  }
  if (a.aiStatus === 'idle') {
    chips.push(
      `<button class="btn btn-sm btn-ghost" data-action="summarize" data-id="${esc(a.id)}" title="Summarize this story with AI">${icons.sparkles} Summarize</button>`,
    );
  }
  return chips.join('');
}

function cardHtml(a: Article): string {
  const score = typeof a.relevance === 'number' ? a.relevance : null;
  const scoreClass = score === null ? '' : score >= 70 ? 'high' : score >= 45 ? 'mid' : '';
  const snippetSource = a.summary && a.summary.length > 0 ? a.summary[0] : a.content;
  const snippet = truncate(snippetSource.replace(/\s+/g, ' ').trim(), 230);
  const tags = (a.tags ?? []).slice(0, 4);
  const metaCategory = a.category && a.category !== 'General' ? a.category : '';
  const aiRow = aiRowHtml(a);
  return `
  <article class="card ${a.read ? 'read' : 'unread'} ${selectedId === a.id ? 'selected' : ''}" data-card-id="${esc(a.id)}" data-action="open-article" data-id="${esc(a.id)}">
    <div class="card-main">
      <div class="card-meta">
        <span class="card-source"><span class="mini-dot"></span>${esc(a.sourceName)}</span>
        <span class="meta-sep">·</span>
        <span title="${esc(formatDateTime(a.publishedAt))}">${esc(timeAgo(a.publishedAt))}</span>
        ${metaCategory ? `<span class="meta-sep">·</span><span>${esc(metaCategory)}</span>` : ''}
        ${a.starred ? `<span class="meta-sep">·</span><span title="Starred">★ Starred</span>` : ''}
      </div>
      <h3 class="card-title">${esc(a.title)}</h3>
      <p class="card-snippet ${a.summary ? 'ai' : ''}">${esc(snippet)}</p>
      ${tags.length ? `<div class="card-tags">${tags.map((t) => `<span class="tag">#${esc(t)}</span>`).join('')}</div>` : ''}
      ${aiRow ? `<div class="card-ai-row">${aiRow}</div>` : ''}
    </div>
    <aside class="card-side">
      ${
        score !== null
          ? `<div class="score ${scoreClass}" title="Relevance to your interests: ${score}/100 — ${scoreLabel(score)}"><b>${score}</b><span>${score >= 80 ? 'top' : score >= 60 ? 'high' : score >= 40 ? 'mid' : 'low'}</span></div>`
          : '<div></div>'
      }
      <button class="star-btn ${a.starred ? 'starred' : ''}" data-action="star" data-id="${esc(a.id)}" title="${a.starred ? 'Remove star' : 'Star this story'}">${icons.star}</button>
    </aside>
  </article>`;
}

function emptyStateHtml(): string {
  if (state.sources.length === 0) {
    return `
    <div class="empty">
      <div class="empty-mark">${icons.inbox}</div>
      <h2>No sources yet</h2>
      <p>Add RSS or Atom feeds to start building your personal front page. You can also import an existing OPML subscription list.</p>
      <div class="btn-row">
        <button class="btn btn-primary" data-action="add-source">${icons.plus} Add a source</button>
        <button class="btn" data-action="import-opml">${icons.upload} Import OPML</button>
      </div>
    </div>`;
  }
  if (state.articles.length === 0) {
    return `
    <div class="empty">
      <div class="empty-mark">${icons.sparkles}</div>
      <h2>Your front page is waiting</h2>
      <p>Pull the freshest stories from your ${plural(state.sources.length, 'source', 'sources')}. Sloyka will fetch them, then summarize and rank the newest ones for your interests.</p>
      <div class="btn-row">
        <button class="btn btn-primary" data-action="refresh">${icons.refresh} Fetch stories</button>
        <button class="btn" data-action="settings">${icons.settings} Tune interests</button>
      </div>
    </div>`;
  }
  return `
    <div class="empty">
      <div class="empty-mark">${icons.search}</div>
      <h2>Nothing matches</h2>
      <p>No stories match your current search and filters. Try a different query or clear the filters.</p>
      <div class="btn-row">
        <button class="btn" data-action="clear-filters">Clear filters</button>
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
      ? `<div class="about-line" style="text-align:center;padding:10px">Showing ${shown.length} of ${list.length} stories — narrow the list with search or Unread.</div>`
      : '');
}

// ---------------------------------------------------------------------------
// Detail drawer
// ---------------------------------------------------------------------------

function detailAiPanel(a: Article): string {
  if (a.aiStatus === 'pending') {
    return `
      <div class="panel ai-panel">
        <div class="panel-head"><div class="panel-title">${icons.sparkles} AI briefing</div></div>
        <div class="skeleton" aria-label="AI is reading"><span></span><span></span><span></span></div>
        <p class="about-line" style="margin-top:10px">Sloyka is reading this story…</p>
      </div>`;
  }
  if (a.aiStatus === 'idle') {
    return `
      <div class="panel">
        <div class="panel-title" style="margin-bottom:8px">${icons.sparkles} AI briefing</div>
        <p class="about-line" style="margin-bottom:12px">This story has not been summarized yet. ${
          state.settings.hasApiKey ? 'Let DeepSeek read it and score it for your interests.' : 'No API key is configured, so Sloyka will make a local extractive summary.'
        }</p>
        <button class="btn btn-primary btn-sm" data-action="summarize" data-id="${esc(a.id)}">${icons.sparkles} Summarize with AI</button>
      </div>`;
  }
  if (a.aiStatus === 'error' && !(a.summary && a.summary.length)) {
    return `
      <div class="panel ai-panel">
        <div class="panel-head"><div class="panel-title">${icons.sparkles} AI briefing</div></div>
        <div class="alert">${esc(a.aiError ?? 'AI request failed')}</div>
        <button class="btn btn-sm" data-action="summarize" data-id="${esc(a.id)}" data-force="1">Try again</button>
      </div>`;
  }
  const isAi = a.aiModel !== 'local-extractive';
  const score = typeof a.relevance === 'number' ? a.relevance : null;
  return `
    <div class="panel ai-panel">
      <div class="panel-head">
        <div class="panel-title">${icons.sparkles} AI briefing</div>
        <span class="chip ${isAi ? 'ai' : 'local'}">${isAi ? esc(a.aiModel ?? 'DeepSeek') : 'Local summary'}</span>
      </div>
      ${a.aiStatus === 'error' ? `<div class="alert" style="margin-bottom:12px">${esc(a.aiError ?? 'AI request failed')} — showing a local summary instead.</div>` : ''}
      ${
        a.summary && a.summary.length
          ? `<ul class="summary-list">${a.summary.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`
          : ''
      }
      ${
        a.keyPoints && a.keyPoints.length
          ? `<div class="panel-label" style="margin-top:16px">Key points</div><ul class="keypoints">${a.keyPoints.map((k) => `<li>${esc(k)}</li>`).join('')}</ul>`
          : ''
      }
      ${a.whyItMatters ? `<p class="why">Why it matters: ${esc(a.whyItMatters)}</p>` : ''}
      ${
        score !== null
          ? `<div class="relevance-row">
              <span style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:var(--dim)">Relevance</span>
              <span class="relevance-bar"><i style="width:${Math.max(2, Math.min(100, score))}%"></i></span>
              <span class="relevance-num">${score}/100 · ${scoreLabel(score)}</span>
            </div>`
          : ''
      }
      ${a.tags && a.tags.length ? `<div class="card-tags" style="margin-top:14px">${a.tags.map((t) => `<span class="tag">#${esc(t)}</span>`).join('')}</div>` : ''}
    </div>`;
}

function renderDetail(): void {
  const a = selectedId ? state.articles.find((x) => x.id === selectedId) : undefined;
  if (!a) {
    selectedId = null;
    detailEl.classList.add('hidden');
    detailBackdropEl.classList.add('hidden');
    return;
  }
  const url = safeUrl(a.link);
  const image = safeUrl(a.imageUrl);
  const prevScroll = detailEl.querySelector('.detail-body')?.scrollTop ?? 0;
  detailEl.classList.remove('hidden');
  detailBackdropEl.classList.remove('hidden');
  detailEl.innerHTML = `
    <div class="detail-head">
      <div class="meta">
        <span class="card-source"><span class="mini-dot"></span>${esc(a.sourceName)}</span>
        <span class="meta-sep">·</span>
        <span title="${esc(formatDateTime(a.publishedAt))}">${esc(timeAgo(a.publishedAt))}</span>
        ${a.category && a.category !== 'General' ? `<span class="meta-sep">·</span><span>${esc(a.category)}</span>` : ''}
      </div>
      <button class="icon-btn" data-action="close-detail" title="Close (Esc)">${icons.x}</button>
    </div>
    <div class="detail-body">
      <h2 class="detail-title">${esc(a.title)}</h2>
      <div class="detail-byline">
        ${a.author ? `By ${esc(a.author)} · ` : ''}${esc(formatDateTime(a.publishedAt))}
      </div>
      <div class="detail-actions">
        ${url ? `<button class="btn btn-primary btn-sm" data-action="open-original" data-url="${esc(url)}">${icons.external} Open original</button>` : ''}
        <button class="btn btn-sm ${a.starred ? 'starred' : ''}" data-action="star" data-id="${esc(a.id)}">${icons.star} ${a.starred ? 'Starred' : 'Star'}</button>
        ${
          a.aiStatus !== 'pending'
            ? `<button class="btn btn-sm" data-action="summarize" data-id="${esc(a.id)}" data-force="1">${icons.sparkles} ${a.aiStatus === 'done' ? 'Re-summarize' : 'Summarize with AI'}</button>`
            : ''
        }
      </div>
      ${image ? `<img class="detail-hero-img" src="${esc(image)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : ''}
      ${detailAiPanel(a)}
      <div class="panel">
        <div class="panel-label">Article text</div>
        <div class="excerpt">${esc(a.content || a.title)}</div>
      </div>
      ${
        url
          ? `<button class="btn btn-sm btn-ghost" data-action="open-original" data-url="${esc(url)}">${icons.external} Read on ${esc(a.sourceName)}</button>`
          : ''
      }
    </div>`;
  if (previousSelectedId !== selectedId) {
    const body = detailEl.querySelector('.detail-body');
    if (body) body.scrollTop = 0;
  } else {
    const body = detailEl.querySelector('.detail-body');
    if (body && prevScroll > 0) body.scrollTop = prevScroll;
  }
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
  const isAi = d.model !== 'local-extractive';
  return `
  <article class="digest-card">
    <h2 class="digest-title">${esc(d.title)}</h2>
    <div class="digest-meta">
      <span class="chip ${isAi ? 'ai' : 'local'}">${isAi ? `${icons.sparkles} ${esc(d.model)}` : 'Local digest'}</span>
      <span>${esc(formatDateTime(d.createdAt))}</span>
      <span class="meta-sep">·</span>
      <span>${plural(d.articleIds.length, 'story', 'stories')}</span>
      <button class="btn btn-sm btn-ghost" style="margin-left:auto" data-action="delete-digest" data-id="${esc(d.id)}" title="Delete digest">${icons.trash} Delete</button>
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
                  const art = state.articles.find((a) => a.id === id);
                  if (!art) return '';
                  return `<button class="source-chip" data-action="open-article" data-id="${esc(art.id)}" title="${esc(art.title)}">${esc(art.sourceName)} · ${esc(timeAgo(art.publishedAt))}</button>`;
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
  const active = activeDigest();
  const canGenerate = state.articles.length > 0 && !digestBusy;
  const tabs =
    state.digests.length > 1
      ? `<div class="digest-tabs">${state.digests
          .map(
            (d) =>
              `<button class="digest-tab ${active && d.id === active.id ? 'active' : ''}" data-action="select-digest" data-id="${esc(d.id)}">${esc(truncate(d.title, 44))}<span class="about-line">${esc(timeAgo(d.createdAt))}</span></button>`,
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
        <h2>No stories to digest yet</h2>
        <p>Refresh your feeds first. Once Sloyka has stories, it can write a personal briefing grouped by theme.</p>
        <div class="btn-row"><button class="btn btn-primary" data-action="refresh">${icons.refresh} Fetch stories</button></div>
      </div>`;
  } else {
    bodyHtml = `
      <div class="empty">
        <div class="empty-mark">${icons.sparkles}</div>
        <h2>No digests yet</h2>
        <p>Sloyka can read your top ${Math.min(25, state.articles.length)} stories and write a personal briefing — grouped by theme, with links back to every source.</p>
        <div class="btn-row"><button class="btn btn-primary" data-action="generate-digest" ${digestBusy ? 'disabled' : ''}>${icons.sparkles} ${digestBusy ? 'Writing digest…' : 'Generate digest'}</button></div>
      </div>`;
  }

  digestViewEl.innerHTML = `
    <div class="digest-wrap">
      <div class="digest-hero">
        <div>
          <h2>Your personal briefing</h2>
          <p>${
            state.settings.hasApiKey
              ? `DeepSeek (${esc(state.settings.model)}) reads your top stories and writes a briefing shaped by your interests.`
              : 'No DeepSeek key yet — Sloyka builds a local digest grouped by source. Add a key in Settings for AI-written briefings.'
          }</p>
        </div>
        <button class="btn btn-primary" data-action="generate-digest" ${canGenerate ? '' : 'disabled'}>${icons.sparkles} ${digestBusy ? 'Writing digest…' : active ? 'New digest' : 'Generate digest'}</button>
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
    model: s.model,
    baseUrl: s.baseUrl,
    interests: s.interests,
    language: s.language,
    refreshMinutes: String(s.refreshMinutes),
    maxPerFeed: String(s.maxPerFeed),
    autoSummarize: s.autoSummarize,
    summarizeLimit: String(s.summarizeLimit),
  };
  confirmHandler = null;
  modalRootEl.innerHTML = settingsHtml();
  (modalRootEl.querySelector('#set-model') as HTMLInputElement | null)?.focus();
}

function settingsHtml(): string {
  const s = state.settings;
  const d = settingsDraft;
  if (!d) return '';
  const keyPlaceholder = s.hasApiKey ? 'Saved key •••••••• (leave blank to keep)' : 'sk-… from platform.deepseek.com';
  const keyHint = s.hasApiKey
    ? 'A DeepSeek API key is stored locally. Enter a new key to replace it, or clear it to run in local mode.'
    : appInfo?.hasEnvKey
      ? 'Using DEEPSEEK_API_KEY from the environment. Enter a key here to store one in Settings instead.'
      : 'Get a key at platform.deepseek.com. It is stored locally in your Sloyka data folder (file mode 600) and sent only to the API base URL below.';
  const about = `Sloyka ${appInfo?.version ?? ''} · Data: ${appInfo?.dataDir ?? ''}`;
  return `
  <div class="modal-backdrop" data-action="dismiss-modal">
    <div class="modal" role="dialog" aria-modal="true" aria-label="Settings">
      <div class="modal-head">
        <div>
          <h2>Settings</h2>
          <p>Connect DeepSeek and tune how Sloyka curates your news.</p>
        </div>
        <button class="icon-btn" data-action="close-modal" title="Close">${icons.x}</button>
      </div>
      <div class="modal-body">
        <div class="settings-section-title">DeepSeek AI</div>
        <div class="field">
          <label for="set-api-key">API key</label>
          <div class="key-row">
            <input id="set-api-key" data-draft="apiKey" type="password" autocomplete="off" spellcheck="false" placeholder="${esc(keyPlaceholder)}" />
            ${s.hasApiKey ? '<button class="btn btn-sm btn-danger" type="button" data-action="clear-key">Clear</button>' : ''}
          </div>
          <span class="hint">${esc(keyHint)}</span>
        </div>
        <div class="field-row">
          <div class="field">
            <label for="set-model">Model</label>
            <input id="set-model" data-draft="model" type="text" list="sloyka-models" value="${esc(d.model)}" spellcheck="false" />
            <datalist id="sloyka-models">
              <option value="deepseek-chat"></option>
              <option value="deepseek-reasoner"></option>
            </datalist>
          </div>
          <div class="field">
            <label for="set-language">Summary language</label>
            <select id="set-language" data-draft="language">
              <option value="auto" ${d.language === 'auto' ? 'selected' : ''}>Match article language</option>
              <option value="en" ${d.language === 'en' ? 'selected' : ''}>English</option>
              <option value="ru" ${d.language === 'ru' ? 'selected' : ''}>Русский</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label for="set-interests">Your interests</label>
          <textarea id="set-interests" data-draft="interests" rows="4" placeholder="e.g. AI research, TypeScript, open source, startups, world politics">${esc(d.interests)}</textarea>
          <span class="hint">Used to rank stories, explain why they matter and shape your digest. Write in plain language.</span>
        </div>
        <details class="advanced">
          <summary>Advanced</summary>
          <div class="advanced-body">
            <div class="field">
              <label for="set-base-url">API base URL</label>
              <input id="set-base-url" data-draft="baseUrl" type="url" value="${esc(d.baseUrl)}" spellcheck="false" />
              <span class="hint">OpenAI-compatible endpoint. Default: https://api.deepseek.com</span>
            </div>
          </div>
        </details>

        <div class="settings-section-title">Refreshing &amp; automation</div>
        <div class="field-row-3">
          <div class="field">
            <label for="set-refresh">Refresh every (min)</label>
            <input id="set-refresh" data-draft="refreshMinutes" type="number" min="0" max="1440" value="${esc(d.refreshMinutes)}" />
            <span class="hint">0 disables auto-refresh</span>
          </div>
          <div class="field">
            <label for="set-max">Stories per feed</label>
            <input id="set-max" data-draft="maxPerFeed" type="number" min="3" max="100" value="${esc(d.maxPerFeed)}" />
          </div>
          <div class="field">
            <label for="set-limit">Auto-summaries</label>
            <input id="set-limit" data-draft="summarizeLimit" type="number" min="1" max="50" value="${esc(d.summarizeLimit)}" />
            <span class="hint">Per refresh</span>
          </div>
        </div>
        <label class="check">
          <input type="checkbox" data-draft="autoSummarize" ${d.autoSummarize ? 'checked' : ''} />
          <span class="check-text">
            <span class="check-title">Summarize new stories automatically</span>
            <span class="check-desc">After each refresh Sloyka reads the newest stories. Without an API key it uses a local extractive summary; with a key, DeepSeek writes the briefing and relevance score.</span>
          </span>
        </label>
        <div class="test-result" id="test-result"></div>
        <div class="about-line" style="margin-top:12px">${esc(about)}</div>
      </div>
      <div class="modal-foot">
        <button class="btn" type="button" data-action="test-connection">Test connection</button>
        <div class="right">
          <button class="btn" type="button" data-action="close-modal">Cancel</button>
          <button class="btn btn-primary" type="button" data-action="save-settings">Save settings</button>
        </div>
      </div>
    </div>
  </div>`;
}

function openAddSource(): void {
  settingsDraft = null;
  confirmHandler = null;
  modalRootEl.innerHTML = `
  <div class="modal-backdrop" data-action="dismiss-modal">
    <div class="modal narrow" role="dialog" aria-modal="true" aria-label="Add a source">
      <div class="modal-head">
        <div>
          <h2>Add a source</h2>
          <p>Paste any RSS or Atom feed URL. Sloyka verifies it before adding.</p>
        </div>
        <button class="icon-btn" data-action="close-modal" title="Close">${icons.x}</button>
      </div>
      <form id="add-source-form" novalidate>
        <div class="modal-body">
          <div class="field">
            <label for="src-url">Feed URL</label>
            <input id="src-url" name="url" type="url" placeholder="https://example.com/rss.xml" required autocomplete="off" spellcheck="false" />
          </div>
          <div class="field">
            <label for="src-name">Name <span style="color:var(--dim);font-weight:400">(optional)</span></label>
            <input id="src-name" name="name" type="text" placeholder="Detected from the feed title" autocomplete="off" />
          </div>
          <div class="field">
            <label for="src-cat">Category <span style="color:var(--dim);font-weight:400">(optional)</span></label>
            <input id="src-cat" name="category" type="text" placeholder="Tech, World, Business…" autocomplete="off" />
          </div>
          <div id="add-source-error" class="alert hidden"></div>
        </div>
        <div class="modal-foot">
          <div class="right">
            <button class="btn" type="button" data-action="close-modal">Cancel</button>
            <button class="btn btn-primary" type="submit" id="add-source-submit">Add source</button>
          </div>
        </div>
      </form>
    </div>
  </div>`;
  (modalRootEl.querySelector('#src-url') as HTMLInputElement | null)?.focus();
}

function openConfirm(title: string, message: string, confirmLabel: string, danger: boolean, onConfirm: () => void | Promise<void>): void {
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
        <button class="icon-btn" data-action="close-modal" title="Close">${icons.x}</button>
      </div>
      <div class="modal-foot">
        <div class="right">
          <button class="btn" type="button" data-action="close-modal">Cancel</button>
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

async function refreshNow(): Promise<void> {
  if (refreshing) return;
  try {
    await api.fetchFeeds();
  } catch (err) {
    showToast('error', cleanError(err));
  }
}

async function selectArticle(id: string): Promise<void> {
  const article = state.articles.find((a) => a.id === id);
  if (!article) return;
  if (view === 'digest') view = 'all';
  selectedId = id;
  renderList();
  renderDetail();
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
  if (selectedId === updated.id) renderDetail();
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
    language: d.language,
    refreshMinutes: Number(d.refreshMinutes),
    maxPerFeed: Number(d.maxPerFeed),
    summarizeLimit: Number(d.summarizeLimit),
    autoSummarize: d.autoSummarize,
  };
  if (d.apiKey.trim()) patch.deepseekApiKey = d.apiKey.trim();
  try {
    state = await api.updateSettings(patch);
    closeModal();
    renderAll();
    showToast('success', 'Settings saved');
  } catch (err) {
    showToast('error', cleanError(err));
  }
}

async function testConnection(): Promise<void> {
  const d = settingsDraft;
  const resultEl = modalRootEl.querySelector('#test-result') as HTMLDivElement | null;
  if (!d || !resultEl) return;
  resultEl.className = 'test-result';
  resultEl.textContent = 'Testing DeepSeek connection…';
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
    if (settingsDraft) settingsDraft.apiKey = '';
    modalRootEl.innerHTML = settingsHtml();
    renderAll();
    const resultEl = modalRootEl.querySelector('#test-result') as HTMLDivElement | null;
    if (resultEl) {
      resultEl.className = 'test-result ok';
      resultEl.textContent = 'Saved API key cleared — running in local mode.';
    }
    showToast('info', 'API key cleared');
  } catch (err) {
    showToast('error', cleanError(err));
  }
}

async function submitAddSource(): Promise<void> {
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
    errorEl.textContent = 'Please enter a feed URL.';
    errorEl.classList.remove('hidden');
    urlInput.focus();
    return;
  }
  submitBtn.disabled = true;
  submitBtn.textContent = 'Verifying feed…';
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
    submitBtn.textContent = 'Add source';
  }
}

async function removeSource(id: string): Promise<void> {
  const src = state.sources.find((s) => s.id === id);
  if (!src) return;
  openConfirm(
    'Remove source?',
    `“${src.name}” and its unstarred stories will be removed from Sloyka. You can add the feed again later.`,
    'Remove source',
    true,
    async () => {
      try {
        await api.removeSource(id);
        await reloadState();
        showToast('info', `Removed ${src.name}`);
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
    if (!state.digests.some((d) => d.id === selectedDigestId)) {
      selectedDigestId = state.digests[0]?.id ?? null;
    }
    renderAll();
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
  renderSidebar();
  renderTopbar();
  renderStatusStrip();
  renderList();
  renderDetail();
}

function handleEvent(ev: AppEvent): void {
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
      if (ev.errors > 0 && ev.added === 0) {
        showToast('error', `Refresh finished with ${plural(ev.errors, 'error', 'errors')} — check the source list.`);
      } else if (ev.errors > 0) {
        showToast('info', `${plural(ev.added, 'new story', 'new stories')} · ${plural(ev.errors, 'source', 'sources')} failed`);
      } else if (ev.added > 0) {
        showToast('success', `${plural(ev.added, 'new story', 'new stories')} fetched`);
      } else {
        showToast('info', 'Feeds are up to date — no new stories');
      }
      break;
    case 'ai-progress':
      aiProgress = { pending: ev.pending, done: ev.done, total: ev.total };
      renderStatusStrip();
      renderSidebarFooter();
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
      if (next && next !== view) {
        view = next;
        closeDetailSilently();
        renderAll();
      }
      break;
    }
    case 'sort': {
      const next = el.dataset.sort as SortMode | undefined;
      if (next) {
        sortMode = next;
        renderTopbar();
        renderList();
      }
      break;
    }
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
      openConfirm('Delete digest?', `“${d.title}” will be removed. Your stories stay untouched.`, 'Delete', true, () => deleteDigest(id));
      break;
    }
    case 'clear-filters':
      search = '';
      searchEl.value = '';
      unreadOnly = false;
      unreadOnlyEl.checked = false;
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
    const target = e.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    syncDraft(target);
  });
  modalRootEl.addEventListener('change', (e) => {
    const target = e.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    syncDraft(target);
  });

  document.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement | null;
    const typing =
      !!target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
    if (e.key === 'Escape') {
      if (modalRootEl.innerHTML.trim()) {
        closeModal();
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

async function init(): Promise<void> {
  bindEvents();
  try {
    const [loadedState, info] = await Promise.all([api.getState(), api.getAppInfo()]);
    state = loadedState;
    appInfo = info;
    selectedDigestId = state.digests[0]?.id ?? null;
    renderAll();
  } catch (err) {
    showToast('error', `Could not load Sloyka state: ${cleanError(err)}`);
  }
}

void init();
