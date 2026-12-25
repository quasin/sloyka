import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, statSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  articleIdFor,
  clampNumber,
  createEmptyState,
  DEFAULT_SETTINGS,
  PRESET_SOURCES,
  sanitizeSettings,
  serializeState,
  sourceIdFor,
  Store,
} from '../src/main/store';
import type { Article } from '../src/shared/types';

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'sloyka-test-'));
}

function sampleArticle(overrides: Partial<Article> = {}): Article {
  const title = overrides.title ?? 'DeepSeek releases a new model';
  const link = overrides.link ?? 'https://example.com/news/1';
  return {
    id: overrides.id ?? articleIdFor(link, title),
    sourceId: 'src_1',
    sourceName: 'Example',
    title,
    link,
    publishedAt: 1_700_000_000_000,
    fetchedAt: 1_700_000_000_000,
    content: 'Some content about AI and TypeScript.',
    read: false,
    starred: false,
    aiStatus: 'idle',
    ...overrides,
  };
}

test('empty state seeds preset sources and defaults', () => {
  const state = createEmptyState(1000);
  assert.equal(state.sources.length, PRESET_SOURCES.length);
  assert.ok(state.sources.every((s) => s.enabled && s.addedAt === 1000));
  assert.equal(state.settings.model, 'deepseek-chat');
  assert.equal(state.articles.length, 0);
  assert.equal(state.digests.length, 0);
});

test('source and article ids are deterministic and URL-normalized', () => {
  assert.equal(sourceIdFor('https://example.com/rss'), sourceIdFor('  https://EXAMPLE.com/rss '));
  assert.equal(articleIdFor('https://example.com/a?utm=1#top', 'x'), articleIdFor('https://example.com/a', 'y'));
  // Identity query params keep different links distinct (e.g. forum topics ?t=123).
  assert.notEqual(
    articleIdFor('https://nnmclub.to/forum/viewtopic.php?t=1906493', 'a'),
    articleIdFor('https://nnmclub.to/forum/viewtopic.php?t=1906473', 'b'),
  );
  assert.equal(
    articleIdFor('https://nnmclub.to/forum/viewtopic.php?t=1906493&utm_source=rss', 'a'),
    articleIdFor('https://nnmclub.to/forum/viewtopic.php?t=1906493', 'b'),
  );
});

test('addSource validates URLs, rejects duplicates and derives a name', () => {
  const store = new Store(tempDir());
  const src = store.addSource({ url: 'https://www.example.com/feed.xml' });
  assert.equal(src.name, 'example.com');
  assert.equal(src.category, 'General');
  assert.throws(() => store.addSource({ url: 'https://www.example.com/feed.xml' }), /already exists/);
  assert.throws(() => store.addSource({ url: 'ftp://example.com/feed' }), /http\(s\)/);
  assert.throws(() => store.addSource({ url: 'not a url' }), /valid URL/);
});

test('upsertArticles dedupes, preserves user/AI state and reports newly added', () => {
  const store = new Store(tempDir());
  const a = sampleArticle();
  const added1 = store.upsertArticles([a]);
  assert.equal(added1.length, 1);
  assert.equal(added1[0].starred, false);
  assert.equal(added1[0].read, false);

  store.patchArticle(a.id, { read: true, starred: true, aiStatus: 'done', summary: ['AI summary'] });
  const updatedFeed = sampleArticle({ title: 'Updated title', content: 'Updated content' });
  const added2 = store.upsertArticles([updatedFeed]);
  assert.equal(added2.length, 0);

  const stored = store.getArticle(a.id)!;
  assert.equal(stored.title, 'Updated title');
  assert.equal(stored.content, 'Updated content');
  assert.equal(stored.read, true);
  assert.equal(stored.starred, true);
  assert.equal(stored.aiStatus, 'done');
  assert.deepEqual(stored.summary, ['AI summary']);
});

test('upsertArticles keeps every article (no storage cap)', () => {
  const store = new Store(tempDir());
  const batch: Article[] = [];
  for (let i = 0; i < 1600; i++) {
    batch.push(sampleArticle({ id: `art_${i}`, link: `https://example.com/news/${i}`, title: `Story ${i}` }));
  }
  store.upsertArticles(batch);
  assert.equal(store.state.articles.length, 1600);
});

test('storageInfo reports state file sizes and ignores unrelated files', () => {
  const dir = tempDir();
  const store = new Store(dir);
  store.addSource({ name: 'Mine', url: 'https://mine.example/rss' });
  store.flush();
  writeFileSync(join(dir, 'state.json.corrupt-123'), 'x'.repeat(100));
  writeFileSync(join(dir, 'unrelated.txt'), 'y'.repeat(50));
  const info = store.storageInfo();
  assert.equal(info.files, 2);
  assert.equal(info.bytes, statSync(join(dir, 'state.json')).size + 100);
});

test('removeSource drops unstarred articles but keeps starred ones', () => {
  const store = new Store(tempDir());
  const src = store.addSource({ name: 'Mine', url: 'https://mine.example/rss' });
  const keep = sampleArticle({ id: 'art_keep', link: 'https://x/1', sourceId: src.id });
  const drop = sampleArticle({ id: 'art_drop', link: 'https://x/2', sourceId: src.id });
  store.upsertArticles([keep, drop]);
  store.patchArticle('art_keep', { starred: true });
  store.removeSource(src.id);
  assert.equal(store.getArticle('art_keep')?.starred, true);
  assert.equal(store.getArticle('art_drop'), undefined);
  assert.equal(store.state.sources.some((s) => s.id === src.id), false);
});

test('settings are sanitized and clamped', () => {
  const base = { ...DEFAULT_SETTINGS };
  const next = sanitizeSettings(base, {
    refreshMinutes: 99999,
    baseUrl: 'javascript:alert(1)',
    language: 'ru',
    interests: 'x'.repeat(9000),
    deepseekApiKey: '  sk-test  ',
  });
  assert.equal(next.refreshMinutes, 1440);
  assert.equal(next.baseUrl, base.baseUrl);
  assert.equal(next.language, 'ru');
  assert.equal(next.uiLanguage, 'auto');
  assert.equal(next.interests.length, 4000);
  assert.equal(next.deepseekApiKey, 'sk-test');
  assert.equal(clampNumber('abc', 0, 10, 7), 7);
  assert.equal(clampNumber(0, 0, 1440, 30), 0);
  assert.ok(sanitizeSettings(base, { baseUrl: 'https://proxy.example.com/v1/' }).baseUrl === 'https://proxy.example.com/v1');
  assert.equal(sanitizeSettings(base, { uiLanguage: 'ru' }).uiLanguage, 'ru');
  assert.equal(sanitizeSettings(base, { uiLanguage: 'de' as never }).uiLanguage, 'auto');
  assert.equal(DEFAULT_SETTINGS.uiLanguage, 'auto');
});

test('state persists to disk with key hidden from serialized snapshot', () => {
  const dir = tempDir();
  const store = new Store(dir);
  store.updateSettings({ deepseekApiKey: 'sk-secret', interests: 'AI' });
  const src = store.addSource({ url: 'https://persist.example/rss' });
  store.upsertArticles([sampleArticle({ id: 'art_persist', sourceId: src.id })]);
  store.flush();

  assert.ok(existsSync(join(dir, 'state.json')));
  assert.equal(statSync(join(dir, 'state.json')).mode & 0o777, 0o600);

  const serialized = serializeState(store.state);
  assert.equal(serialized.settings.deepseekApiKey, '');
  assert.equal(serialized.settings.hasApiKey, true);

  const raw = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
  assert.equal(raw.settings.deepseekApiKey, 'sk-secret');

  const reopened = new Store(dir);
  assert.equal(reopened.state.settings.deepseekApiKey, 'sk-secret');
  assert.equal(reopened.state.sources.some((s) => s.url === 'https://persist.example/rss'), true);
  assert.ok(reopened.getArticle('art_persist'));
});

test('corrupt state file is backed up and replaced with defaults', () => {
  const dir = tempDir();
  const store = new Store(dir);
  store.flush();
  writeFileSync(join(dir, 'state.json'), '{not json');
  const recovered = new Store(dir);
  assert.equal(recovered.state.sources.length, PRESET_SOURCES.length);
  const files = readdirSync(dir);
  assert.ok(files.some((f) => f.startsWith('state.json.corrupt-')));
});

test('digests are added newest-first, capped and deletable', () => {
  const store = new Store(tempDir());
  for (let i = 0; i < 35; i++) {
    store.addDigest({
      id: `dig_${i}`,
      createdAt: i,
      title: `Digest ${i}`,
      intro: '',
      sections: [],
      articleIds: [],
      model: 'deepseek-chat',
    });
  }
  assert.equal(store.state.digests.length, 30);
  assert.equal(store.state.digests[0].id, 'dig_34');
  store.deleteDigest('dig_34');
  assert.equal(store.state.digests[0].id, 'dig_33');
});

test('markAllRead marks every article read and persists', () => {
  const dir = tempDir();
  const store = new Store(dir);
  store.upsertArticles([sampleArticle({ id: 'art_1' }), sampleArticle({ id: 'art_2', link: 'https://x/2' })]);
  assert.equal(store.markAllRead(), 2);
  store.flush();
  const reopened = new Store(dir);
  assert.ok(reopened.state.articles.every((a) => a.read));
});
