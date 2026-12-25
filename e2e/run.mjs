import http from 'node:http';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright-core';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const artifacts = join(root, 'e2e/artifacts');
mkdirSync(artifacts, { recursive: true });

const now = Date.now();
const rfc = (offsetMinutes) => new Date(now - offsetMinutes * 60_000).toUTCString();

function rssFeed() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Local Tech Feed</title>
  <link>http://localhost/</link>
  <item>
    <title>DeepSeek ships a faster TypeScript SDK</title>
    <link>https://news.example/deepseek-typescript-sdk</link>
    <pubDate>${rfc(5)}</pubDate>
    <description><![CDATA[<p>DeepSeek released a new <b>TypeScript</b> SDK for its AI models. Early users report faster responses and lower prices.</p><p>Startups are already migrating their production workloads.</p>]]></description>
  </item>
  <item>
    <title>Bakery opens on Main Street</title>
    <link>https://news.example/bakery-main-street</link>
    <pubDate>${rfc(40)}</pubDate>
    <description><![CDATA[<p>A local bakery opened its doors this week, serving sourdough and pastries to a long line of customers.</p>]]></description>
  </item>
  <item>
    <title>Startups race to adopt AI agents</title>
    <link>https://news.example/startups-ai-agents</link>
    <pubDate>${rfc(90)}</pubDate>
    <description><![CDATA[<p>Investors say AI agents are the hottest category of the year. Startups are building tools that automate office work.</p>]]></description>
  </item>
</channel></rss>`;
}

function atomFeed() {
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Local Atom Feed</title>
  <entry>
    <title>TypeScript 6 release notes</title>
    <link rel="alternate" href="https://news.example/typescript-6" />
    <id>tag:news.example,2026:typescript-6</id>
    <published>${new Date(now - 15 * 60_000).toISOString()}</published>
    <author><name>Anders Hejlsberg</name></author>
    <summary type="html">&lt;p&gt;TypeScript 6 brings faster type checking and a smaller compiler footprint.&lt;/p&gt;</summary>
  </entry>
  <entry>
    <title>AI regulation roundup</title>
    <link rel="alternate" href="https://news.example/ai-regulation" />
    <id>tag:news.example,2026:ai-regulation</id>
    <updated>${new Date(now - 55 * 60_000).toISOString()}</updated>
    <content type="html"><![CDATA[<p>Lawmakers in several countries proposed new rules for AI systems and data centers.</p>]]></content>
  </entry>
</feed>`;
}

// ---------------------------------------------------------------------------
// Local feed server
// ---------------------------------------------------------------------------

const feedHits = { '/feed-a.xml': 0, '/feed-b.xml': 0 };

const feedServer = http.createServer((req, res) => {
  const url = req.url ?? '/';
  if (url === '/feed-a.xml') {
    feedHits['/feed-a.xml']++;
    res.writeHead(200, { 'Content-Type': 'application/rss+xml' });
    res.end(rssFeed());
  } else if (url === '/feed-b.xml') {
    feedHits['/feed-b.xml']++;
    res.writeHead(200, { 'Content-Type': 'application/atom+xml' });
    res.end(atomFeed());
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
});
await new Promise((resolve) => feedServer.listen(0, '127.0.0.1', resolve));
const feedPort = feedServer.address().port;
const feedBase = `http://127.0.0.1:${feedPort}`;

// ---------------------------------------------------------------------------
// Mock DeepSeek server
// ---------------------------------------------------------------------------

const deepseekRequests = [];

function titlesToScore(title) {
  const t = title.toLowerCase();
  if (t.includes('typescript') || t.includes('deepseek')) return 92;
  if (/\b(ai|startups?|agents?)\b/.test(t)) return 76;
  return 24;
}

function mockReply(userPrompt) {
  if (/pong/i.test(userPrompt)) {
    return '{"pong": true}';
  }
  const russianRule = /Write all natural-language fields in Russian/.test(userPrompt);
  if (/Translate the following news article into Russian/.test(userPrompt)) {
    const titleMatch = userPrompt.match(/ORIGINAL TITLE:\n(.+)\n/);
    const textMatch = userPrompt.match(/ORIGINAL TEXT:\n([\s\S]*)$/);
    const originalTitle = titleMatch ? titleMatch[1].trim() : 'Untitled story';
    const originalText = textMatch ? textMatch[1].trim() : originalTitle;
    return JSON.stringify({
      title: `Перевод: ${originalTitle}`,
      content: `Переведённый текст: ${originalText}`,
    });
  }
  const headlinesMatch = userPrompt.match(/HEADLINES \(JSON\):\n(\[[\s\S]*?\])\n/);
  if (headlinesMatch) {
    const items = JSON.parse(headlinesMatch[1]);
    return JSON.stringify({
      scores: items.map((it) => ({
        id: it.id,
        relevance: titlesToScore(it.title),
        tags: it.title.toLowerCase().includes('typescript') ? ['typescript', 'ai'] : ['ai', 'news'],
        category: russianRule ? 'Технологии' : 'Technology',
      })),
    });
  }
  const articlesMatch = userPrompt.match(/ARTICLES \(JSON\):\n(\[[\s\S]*?\])\n/);
  if (articlesMatch) {
    const items = JSON.parse(articlesMatch[1]);
    const top = items.slice(0, 3);
    const rest = items.slice(3, 5);
    const sections = [
      {
        heading: russianRule ? 'Главное для вас' : 'Top stories for you',
        items: top.map((it) => ({
          title: russianRule ? `Обзор: ${it.title}` : it.title,
          summary: russianRule
            ? `Почему это важно: ${it.title} — совпадает с вашими интересами.`
            : `Why it matters: ${it.title} — matched to your interests.`,
          articleIds: [it.id],
        })),
      },
    ];
    if (rest.length) {
      sections.push({
        heading: russianRule ? 'Ещё стоит прочитать' : 'Also worth reading',
        items: rest.map((it) => ({ title: it.title, summary: it.brief.slice(0, 120), articleIds: [it.id] })),
      });
    }
    return JSON.stringify({
      title: russianRule ? 'Ваш ежедневный AI-дайджест' : 'Your daily AI briefing',
      intro: russianRule
        ? 'DeepSeek и TypeScript стали главными темами дня.'
        : 'DeepSeek and TypeScript dominated today, with a lighter local story on the side.',
      sections,
    });
  }
  const titleMatch = userPrompt.match(/^Title: (.+)$/m);
  const title = titleMatch ? titleMatch[1].trim() : 'Untitled story';
  const score = titlesToScore(title);
  return JSON.stringify({
    summary: russianRule
      ? [
          `Кратко: ${title}.`,
          'Второй тезис из текста статьи.',
          'Третий вывод для читателя.',
        ]
      : [
          `Mock summary one for "${title}".`,
          'A second concise bullet drawn from the article body.',
          'A third takeaway to round out the briefing.',
        ],
    keyPoints: russianRule ? ['Ключевой факт от модели', 'Второй ключевой факт'] : ['Key fact from the mock model', 'Second key point'],
    tags: ['ai', 'typescript', 'mock'],
    relevance: score,
    whyItMatters: russianRule
      ? 'Эта новость совпадает с вашими интересами в AI и TypeScript.'
      : 'This story matches your stated interests in AI and TypeScript.',
    sentiment: 'positive',
    category: russianRule ? 'Технологии' : 'Technology',
  });
}

const deepseekServer = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    let body = {};
    try {
      body = JSON.parse(raw || '{}');
    } catch {
      /* ignore */
    }
    deepseekRequests.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
    if (req.url !== '/chat/completions') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Unknown path' } }));
      return;
    }
    if (req.headers.authorization !== 'Bearer sk-e2e-key') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Invalid API key' } }));
      return;
    }
    const messages = body.messages ?? [];
    const userPrompt = messages.find((m) => m.role === 'user')?.content ?? '';
    const content = mockReply(userPrompt);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        id: 'chatcmpl-e2e',
        object: 'chat.completion',
        model: body.model,
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
      }),
    );
  });
});
await new Promise((resolve) => deepseekServer.listen(0, '127.0.0.1', resolve));
const deepseekBase = `http://127.0.0.1:${deepseekServer.address().port}`;

// ---------------------------------------------------------------------------
// Seed state
// ---------------------------------------------------------------------------

const dataDir = mkdtempSync(join(tmpdir(), 'sloyka-e2e-'));
const seedState = {
  settings: {
    deepseekApiKey: '',
    model: 'deepseek-chat',
    baseUrl: deepseekBase,
    interests: 'AI, TypeScript, startups',
    language: 'en',
    uiLanguage: 'en',
    refreshMinutes: 30,
    maxPerFeed: 10,
    autoSummarize: true,
    summarizeLimit: 5,
  },
  sources: [
    {
      id: 'src_local_a',
      name: 'Local Tech Feed',
      url: `${feedBase}/feed-a.xml`,
      category: 'Tech',
      enabled: true,
      addedAt: Date.now(),
    },
  ],
  articles: [],
  digests: [],
};
writeFileSync(join(dataDir, 'state.json'), JSON.stringify(seedState, null, 2));

// ---------------------------------------------------------------------------
// Launch Electron
// ---------------------------------------------------------------------------

const electronPath = require('electron');
const errors = [];
const results = { steps: [], screenshots: [] };

function step(name, detail = '') {
  results.steps.push({ name, detail });
  console.log(`✓ ${name}${detail ? ' — ' + detail : ''}`);
}

async function waitFor(predicate, timeoutMs = 15_000, label = 'condition') {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function shot(page, name) {
  const file = join(artifacts, `${name}.png`);
  await page.screenshot({ path: file });
  results.screenshots.push(file);
  return file;
}

async function launch(opts = {}) {
  // Isolate Electron's userData so its single-instance lock does not collide with a running installed app.
  const userDataDir = mkdtempSync(join(tmpdir(), 'sloyka-e2e-userdata-'));
  const app = await electron.launch({
    executablePath: electronPath,
    args: ['.', '--no-sandbox', `--user-data-dir=${userDataDir}`],
    cwd: root,
    env: {
      ...process.env,
      SLOYKA_DATA_DIR: opts.dataDir ?? dataDir,
      DEEPSEEK_API_KEY: 'sk-e2e-key',
      SLOYKA_DEEPSEEK_BASE_URL: deepseekBase,
      ...(opts.env ?? {}),
    },
    timeout: 30_000,
  });
  const page = await app.firstWindow({ timeout: 30_000 });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  await page.waitForSelector('.brand-name', { timeout: 15_000 });
  return { app, page };
}

let app;
let page;
try {
  ({ app, page } = await launch());
  step('app launched');

  // 1. Initial auto-refresh of the seeded local feed (starts ~1.2s after ready).
  await page.waitForSelector('.article-list .card', { timeout: 20_000 });
  const initialCards = await page.locator('.article-list .card').count();
  assert.equal(initialCards, 3, 'expected 3 stories from seeded RSS feed');
  assert.equal(await page.locator('#view-title').textContent(), 'For You');
  step('initial refresh loaded seeded feed', `${initialCards} cards`);

  // 2. Auto-rank all new stories, then auto-summarize only stories scored above 69.
  await page.waitForFunction(
    () => document.querySelectorAll('.article-list .card .chip.ai').length >= 2,
    null,
    { timeout: 20_000 },
  );
  await page.waitForSelector('.article-list .card .score', { timeout: 20_000 });
  const scores = await page.locator('.article-list .card .score b').allTextContents();
  assert.ok(scores.some((s) => s === '92'), `expected a 92 relevance score, got ${scores.join(',')}`);
  assert.ok(scores.some((s) => s === '24'), `expected a low relevance score, got ${scores.join(',')}`);
  const aiChips = await page.locator('.article-list .card .chip.ai').count();
  assert.equal(aiChips, 2, `expected only the two stories above 69 to be auto-summarized, got ${aiChips}`);
  const bakeryCard = page.locator('.article-list .card', { hasText: 'Bakery' }).first();
  assert.equal(await bakeryCard.locator('.chip.ai').count(), 0, 'low-score story must not get an auto-summary');

  const analyzeCalls = deepseekRequests.filter((r) => /ARTICLE[\s\S]*Task: summarize/.test(r.body?.messages?.[1]?.content ?? ''));
  assert.ok(analyzeCalls.length >= 2, 'expected >=2 summarize calls');
  assert.ok(analyzeCalls.every((r) => r.auth === 'Bearer sk-e2e-key'), 'auth header must carry the key');
  assert.ok(analyzeCalls.every((r) => r.body.response_format?.type === 'json_object'), 'JSON mode must be requested');
  assert.ok(analyzeCalls.every((r) => r.body.model === 'deepseek-chat'));
  const rankCalls = deepseekRequests.filter((r) => r.body?.messages?.[1]?.content?.includes('HEADLINES (JSON)'));
  assert.ok(rankCalls.length >= 1, 'expected an auto-rank call');
  step('auto-summarize + auto-rank used DeepSeek API', `${analyzeCalls.length} summaries, ${rankCalls.length} rank calls`);

  // For You should sort the 92-score story first.
  const firstTitle = await page.locator('.article-list .card .card-title').first().textContent();
  assert.equal(firstTitle, 'DeepSeek ships a faster TypeScript SDK');
  await shot(page, '01-for-you');

  // 3. Open a story in the detail drawer.
  await page.locator('.article-list .card', { hasText: 'DeepSeek ships' }).first().click();
  await page.waitForSelector('#detail:not(.hidden) .detail-title', { timeout: 10_000 });
  assert.equal(
    await page.locator('#detail .detail-title').textContent(),
    'DeepSeek ships a faster TypeScript SDK',
  );
  await page.waitForSelector('#detail .summary-list li', { timeout: 10_000 });
  const bullets = await page.locator('#detail .summary-list li').count();
  assert.ok(bullets >= 3, `expected summary bullets, got ${bullets}`);
  assert.match(await page.locator('#detail .why').textContent(), /Why it matters/);
  assert.match(await page.locator('#detail .ai-panel').textContent(), /deepseek-chat/);
  step('detail drawer shows AI briefing', `${bullets} bullets`);
  await shot(page, '02-detail');

  // 4. Star from the detail drawer → Starred count updates.
  await page.locator('#detail .detail-actions [data-action="star"]').click();
  await page.waitForFunction(
    () => document.querySelector('.nav-item[data-view="starred"] .nav-count')?.textContent === '1',
    null,
    { timeout: 5000 },
  );
  step('starred article from detail');

  // 5. Close drawer with Escape, then check the unread state.
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('detail')?.classList.contains('hidden'), null, { timeout: 5000 });
  const unreadCount = await page.locator('.nav-item[data-view="for-you"] .nav-count').textContent();
  assert.equal(unreadCount, '2', 'opened story should be marked read');
  step('Escape closes drawer; opened story marked read', `unread=${unreadCount}`);

  // 6. Starred view.
  await page.locator('.nav-item[data-view="starred"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.article-list .card').length === 1);
  step('starred view lists 1 story');

  // 7. Search filter in All Articles.
  await page.locator('.nav-item[data-view="all"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.article-list .card').length === 3);
  await page.fill('#search', 'bakery');
  await page.waitForFunction(() => document.querySelectorAll('.article-list .card').length === 1);
  assert.match(await page.locator('.article-list .card .card-title').textContent(), /Bakery/);
  await page.fill('#search', 'zzzznothing');
  await page.waitForSelector('.empty', { timeout: 5000 });
  await page.locator('[data-action="clear-filters"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.article-list .card').length === 3);
  step('search + clear filters');

  // 8. Unread-only toggle.
  await page.locator('#unread-only').check();
  await page.waitForFunction(() => document.querySelectorAll('.article-list .card').length === 2);
  await page.locator('#unread-only').uncheck();
  await page.waitForFunction(() => document.querySelectorAll('.article-list .card').length === 3);
  step('unread-only filter');

  // 9. AI Digest generation.
  await page.locator('.nav-item[data-view="digest"]').click();
  await page.waitForSelector('.digest-view:not(.hidden) .empty', { timeout: 5000 });
  await page.locator('[data-action="generate-digest"]').first().click();
  await page.waitForSelector('.digest-card', { timeout: 15_000 });
  assert.equal(await page.locator('.digest-title').textContent(), 'Your daily AI briefing');
  const digestItems = await page.locator('.digest-item').count();
  assert.ok(digestItems >= 3, `expected >=3 digest items, got ${digestItems}`);
  const digestCalls = deepseekRequests.filter((r) => r.body?.messages?.[1]?.content?.includes('Build a personal news digest'));
  assert.equal(digestCalls.length, 1, 'expected one digest request');
  await shot(page, '03-digest');
  step('AI digest generated from DeepSeek', `${digestItems} items`);

  // 10. Settings modal: test connection + saving interests.
  await page.locator('[data-action="settings"]').first().click();
  await page.waitForSelector('.modal #set-api-key', { timeout: 5000 });
  assert.match(await page.locator('.modal').textContent(), /API key is stored locally/);
  await page.fill('#set-interests', 'AI, TypeScript, startups, robotics');
  await page.locator('[data-action="test-connection"]').click();
  await page.waitForFunction(
    () => document.querySelector('#test-result')?.textContent?.includes('Connected to deepseek-chat'),
    null,
    { timeout: 10_000 },
  );
  await shot(page, '04-settings');
  await page.locator('[data-action="save-settings"]').click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 5000 });
  const savedState = JSON.parse(readFileSync(join(dataDir, 'state.json'), 'utf8'));
  assert.equal(savedState.settings.interests, 'AI, TypeScript, startups, robotics');
  step('settings: test connection + save');

  // 11. Add a source via UI: first a bad URL (404), then the Atom feed.
  await page.locator('[data-action="add-source"]').first().click();
  await page.waitForSelector('#add-source-form', { timeout: 5000 });
  await page.fill('#src-url', `${feedBase}/missing.xml`);
  await page.locator('#add-source-submit').click();
  await page.waitForSelector('#add-source-error:not(.hidden)', { timeout: 10_000 });
  assert.match(await page.locator('#add-source-error').textContent(), /Could not add feed/);
  step('adding a broken feed shows an inline error');

  await page.fill('#src-url', `${feedBase}/feed-b.xml`);
  await page.fill('#src-cat', 'World');
  await page.locator('#add-source-submit').click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 15_000 });
  await page.waitForFunction(
    () => [...document.querySelectorAll('.source-name')].some((el) => el.textContent === 'Local Atom Feed'),
    null,
    { timeout: 10_000 },
  );
  assert.equal(await page.locator('.source-row').count(), 2);
  step('added Atom feed via UI (name detected from feed title)');

  // Refresh to pull stories from the new feed.
  await page.locator('.nav-item[data-view="all"]').click();
  await page.locator('#btn-refresh').click();
  await page.waitForFunction(() => document.querySelectorAll('.article-list .card').length === 5, null, {
    timeout: 20_000,
  });
  await shot(page, '05-after-add-source');
  step('refresh pulled 2 more stories from the new Atom feed');

  // 12. Toggle a source off/on.
  await page.locator('.source-row', { hasText: 'Local Atom Feed' }).locator('.switch').click();
  await page.waitForSelector('.source-row.disabled', { timeout: 5000 });
  await page.locator('.source-row', { hasText: 'Local Atom Feed' }).locator('.switch').click();
  await page.waitForFunction(() => document.querySelectorAll('.source-row.disabled').length === 0);
  step('source enable/disable toggle');

  // 12b. Click a channel name to filter the list; click its icon to refresh just that feed.
  const atomRow = page.locator('.source-row', { hasText: 'Local Atom Feed' });
  await atomRow.locator('.source-info').click();
  await page.waitForFunction(() => document.querySelectorAll('.article-list .card').length === 2, null, {
    timeout: 5000,
  });
  assert.equal(await page.locator('#view-title').textContent(), 'Local Atom Feed');
  assert.equal(await atomRow.locator('.source-info').getAttribute('title'), 'Showing only this channel — click to show all');
  await shot(page, '07-channel-filter');
  step('clicking a channel name filters to its stories only');

  const hitsA = feedHits['/feed-a.xml'];
  const hitsB = feedHits['/feed-b.xml'];
  await atomRow.locator('.source-dot').click();
  await waitFor(() => feedHits['/feed-b.xml'] > hitsB, 10_000, 'single-source refresh request');
  await page.waitForFunction(() => document.querySelectorAll('.article-list .card').length === 2, null, {
    timeout: 10_000,
  });
  assert.equal(feedHits['/feed-a.xml'], hitsA, 'refreshing one channel must not fetch the others');
  // The filtered list still shows the same channel's stories after the refresh.
  assert.equal(await page.locator('#view-title').textContent(), 'Local Atom Feed');
  step('clicking a channel icon refreshes only that feed from the network');

  await atomRow.locator('.source-info').click();
  await page.waitForFunction(() => document.querySelectorAll('.article-list .card').length === 5, null, {
    timeout: 5000,
  });
  assert.equal(await page.locator('#view-title').textContent(), 'All Articles');
  step('clicking the active channel name again clears the filter');

  // 13. Re-summarize button works on an idle story.
  await page.locator('.article-list .card', { hasText: 'TypeScript 6 release notes' }).first().click();
  await page.waitForSelector('#detail:not(.hidden) .detail-title', { timeout: 10_000 });
  await page.waitForSelector('#detail .summary-list li', { timeout: 20_000 });
  await shot(page, '06-atom-story-detail');
  await page.keyboard.press('Escape');
  step('new Atom story summarized and opened in detail');

  // 14. Persistence across restart.
  await app.close();
  ({ app, page } = await launch());
  await page.waitForSelector('.article-list .card', { timeout: 15_000 });
  const cardsAfterRestart = await page.locator('.article-list .card').count();
  assert.equal(cardsAfterRestart, 5, 'all 5 stories should persist');
  const starredAfterRestart = await page.locator('.nav-item[data-view="starred"] .nav-count').textContent();
  assert.equal(starredAfterRestart, '1');
  const digestCountAfterRestart = await page.locator('.nav-item[data-view="digest"] .nav-count').textContent();
  assert.equal(digestCountAfterRestart, '1');
  assert.equal(await page.locator('.source-row').count(), 2);
  await page.locator('.nav-item[data-view="digest"]').click();
  await page.waitForSelector('.digest-card', { timeout: 5000 });
  step('state persisted across app restart', `${cardsAfterRestart} cards, 1 starred, 1 digest`);

  // 15. Russian interface: switch via sidebar toggle, news + digests translated into Russian.
  const callsBeforeRu = deepseekRequests.length;
  await page.locator('.lang-switch [data-action="set-ui-lang"][data-lang="ru"]').click();
  await page.waitForFunction(
    () => document.querySelector('.nav-item[data-view="for-you"] span')?.textContent === 'Для вас',
    null,
    { timeout: 8000 },
  );
  assert.equal(await page.locator('#view-title').textContent(), 'AI-дайджест');
  assert.equal(await page.locator('#btn-refresh-label').textContent(), 'Обновить');
  assert.match(await page.locator('.sidebar-footer').textContent(), /Настройки/);
  await page.locator('.nav-item[data-view="all"]').click();
  await page.waitForFunction(
    () => {
      const titles = [...document.querySelectorAll('.article-list .card .card-title')].map((el) => el.textContent || '');
      return titles.length === 5 && titles.every((title) => title.startsWith('Перевод: '));
    },
    null,
    { timeout: 25_000 },
  );
  // Existing English summaries are re-written in Russian too.
  await page.waitForFunction(
    () => {
      const snippets = [...document.querySelectorAll('.article-list .card .card-snippet')].map((el) => el.textContent || '');
      return snippets.length === 5 && snippets.some((text) => text.startsWith('Кратко:'));
    },
    null,
    { timeout: 25_000 },
  );
  const translateCalls = deepseekRequests
    .slice(callsBeforeRu)
    .filter((r) => /Translate the following news article into Russian/.test(r.body?.messages?.[1]?.content ?? ''));
  assert.ok(translateCalls.length >= 5, `expected translations for 5 stories, got ${translateCalls.length}`);
  assert.ok(translateCalls.every((r) => r.auth === 'Bearer sk-e2e-key'), 'translation calls must carry the key');
  const ruResummaries = deepseekRequests
    .slice(callsBeforeRu)
    .filter(
      (r) =>
        /Task: summarize/.test(r.body?.messages?.[1]?.content ?? '') &&
        /Write all natural-language fields in Russian/.test(r.body?.messages?.[1]?.content ?? ''),
    );
  assert.ok(ruResummaries.length >= 1, 'expected existing summaries to be regenerated in Russian');
  await shot(page, '09-russian-list');
  step('Russian UI: chrome translated, 5 stories translated via DeepSeek', `${translateCalls.length} translation calls`);

  await page.locator('.article-list .card', { hasText: 'Перевод: DeepSeek ships' }).first().click();
  await page.waitForSelector('#detail:not(.hidden) .detail-title', { timeout: 10_000 });
  assert.equal(
    await page.locator('#detail .detail-title').textContent(),
    'Перевод: DeepSeek ships a faster TypeScript SDK',
  );
  assert.match(await page.locator('#detail .detail-orig-title').textContent(), /^DeepSeek ships a faster TypeScript SDK$/);
  assert.match(await page.locator('#detail .excerpt').first().textContent(), /Переведённый текст:/);
  assert.match(await page.locator('#detail .ai-panel').textContent(), /AI-сводка/);
  assert.match(await page.locator('#detail .panel .chip.translation').first().textContent(), /Перевод DeepSeek/);
  assert.equal(await page.locator('#detail details.original-text summary').textContent(), 'Оригинал');
  await shot(page, '10-russian-detail');

  const beforeResum = deepseekRequests.length;
  await page.locator('#detail .detail-actions [data-action="summarize"]').click();
  await waitFor(
    () =>
      deepseekRequests
        .slice(beforeResum)
        .some((r) => /ARTICLE[\s\S]*Task: summarize/.test(r.body?.messages?.[1]?.content ?? '')),
    15_000,
    'manual re-summarize request',
  );
  const resummon = deepseekRequests
    .slice(beforeResum)
    .find((r) => /ARTICLE[\s\S]*Task: summarize/.test(r.body?.messages?.[1]?.content ?? ''));
  assert.ok(resummon, 're-summarize should call the analyze endpoint');
  assert.match(resummon.body.messages[1].content, /Write all natural-language fields in Russian/);
  await page.waitForFunction(
    () => /Кратко:/.test(document.querySelector('#detail .ai-panel')?.textContent ?? ''),
    null,
    { timeout: 20_000 },
  );
  await page.keyboard.press('Escape');
  step('Russian detail: translated title/text + original toggle + Russian summary prompt');

  await page.locator('.nav-item[data-view="digest"]').click();
  await page.waitForSelector('.digest-view:not(.hidden)');
  await page.locator('.digest-hero [data-action="generate-digest"]').click();
  await page.waitForFunction(
    () => document.querySelector('.digest-title')?.textContent === 'Ваш ежедневный AI-дайджест',
    null,
    { timeout: 20_000 },
  );
  const digestText = await page.locator('.digest-view').textContent();
  assert.match(digestText, /Ваш персональный дайджест/);
  assert.match(digestText, /Почему это важно/);
  assert.match(digestText, /Главное для вас/);
  await shot(page, '11-russian-digest');

  await page.locator('.sidebar-footer [data-action="settings"]').click();
  await page.waitForSelector('.modal #set-ui-language', { timeout: 5000 });
  assert.match(await page.locator('.modal').textContent(), /Настройки/);
  assert.equal(await page.locator('#set-ui-language').inputValue(), 'ru');
  await page.waitForTimeout(300);
  await shot(page, '12-russian-settings');
  await page.locator('.modal [data-action="close-modal"]').first().click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 5000 });
  step('Russian digest + Russian settings modal');

  await page.locator('.lang-switch [data-action="set-ui-lang"][data-lang="en"]').click();
  await page.waitForFunction(
    () => document.querySelector('.nav-item[data-view="for-you"] span')?.textContent === 'For You',
    null,
    { timeout: 8000 },
  );
  await page.locator('.nav-item[data-view="all"]').click();
  await page.waitForFunction(
    () => {
      const titles = [...document.querySelectorAll('.article-list .card .card-title')].map((el) => el.textContent || '');
      return titles.length === 5 && titles.some((title) => title === 'DeepSeek ships a faster TypeScript SDK');
    },
    null,
    { timeout: 10_000 },
  );
  const savedRuState = JSON.parse(readFileSync(join(dataDir, 'state.json'), 'utf8'));
  assert.equal(savedRuState.settings.uiLanguage, 'en');
  const translatedArticle = savedRuState.articles.find((a) => a.title === 'DeepSeek ships a faster TypeScript SDK');
  assert.ok(translatedArticle?.ruTitle?.startsWith('Перевод: '), 'Russian translation must be persisted');
  assert.ok(translatedArticle?.ruContent?.startsWith('Переведённый текст: '));
  step('switching back to English restores original titles; translations kept in state');

  // 16. Local mode: no API key at all → local extractive summaries + local digest, no DeepSeek calls.
  await app.close();
  {
    const localDir = mkdtempSync(join(tmpdir(), 'sloyka-e2e-local-'));
    writeFileSync(join(localDir, 'state.json'), JSON.stringify(seedState, null, 2));
    const callsBefore = deepseekRequests.length;
    const local = await launch({ dataDir: localDir, env: { DEEPSEEK_API_KEY: '' } });
    const lpage = local.page;
    await lpage.waitForSelector('.article-list .card', { timeout: 20_000 });
    await lpage.waitForFunction(
      () => document.querySelectorAll('.article-list .card .chip.local').length >= 3,
      null,
      { timeout: 20_000 },
    );
    assert.equal(await lpage.locator('.article-list .card .score').count(), 3, 'local heuristic scores are shown');
    assert.equal(await lpage.locator('.sidebar-footer [data-action="rank"]').isDisabled(), true);
    await lpage.locator('.article-list .card').first().click();
    await lpage.waitForSelector('#detail:not(.hidden) .summary-list li', { timeout: 10_000 });
    assert.match(await lpage.locator('#detail .ai-panel').textContent(), /Local summary/);
    await shot(lpage, '07-local-mode');
    await lpage.keyboard.press('Escape');
    await lpage.locator('.nav-item[data-view="digest"]').click();
    await lpage.locator('[data-action="generate-digest"]').first().click();
    await lpage.waitForSelector('.digest-card', { timeout: 15_000 });
    assert.match(await lpage.locator('.digest-title').textContent(), /^News digest/);
    assert.match(await lpage.locator('.digest-meta').textContent(), /Local digest/);
    assert.equal(deepseekRequests.length, callsBefore, 'local mode must not call DeepSeek');
    await shot(lpage, '08-local-digest');
    await local.app.close();
    app = null;
    step('local mode without API key: local summaries + local digest, zero API calls');
  }

  // 17. No renderer errors during the whole run.
  assert.deepEqual(errors, [], `renderer errors: ${errors.join(' | ')}`);
  step('no renderer console/page errors');

  results.ok = true;
  console.log('\nE2E PASSED');
} catch (err) {
  results.ok = false;
  results.error = err?.stack ?? String(err);
  console.error('\nE2E FAILED:', err);
  try {
    if (page) await shot(page, '99-failure');
  } catch {
    /* ignore */
  }
  process.exitCode = 1;
} finally {
  try {
    if (app) await app.close();
  } catch {
    /* ignore */
  }
  feedServer.close();
  deepseekServer.close();
  writeFileSync(join(artifacts, 'report.json'), JSON.stringify({ ...results, deepseekCalls: deepseekRequests.length, errors }, null, 2));
  console.log(`Report: ${join(artifacts, 'report.json')}`);
}
