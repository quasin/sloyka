import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeArticleWithAi,
  buildAnalyzePrompt,
  buildTranslateBlocksPrompt,
  buildTranslatePrompt,
  fetchDeepSeekBalance,
  generateDigestWithAi,
  isRussianArticle,
  isRussianText,
  localAnalyze,
  localDigest,
  normalizeAnalysis,
  rankArticlesWithAi,
  testDeepSeekConnection,
  translateArticleWithAi,
  translateTextBlocksWithAi,
} from '../src/main/ai';
import { balanceEndpoint, chatEndpoint, deepseekChat, parseJsonLoose } from '../src/main/deepseek';
import { articleIdFor } from '../src/main/store';
import type { Article, Settings } from '../src/shared/types';
import type { DeepSeekConfig } from '../src/main/deepseek';

const settings: Settings = {
  deepseekApiKey: 'sk-test-key',
  mcpApiKey: '',
  model: 'deepseek-chat',
  baseUrl: 'https://api.deepseek.com',
  interests: 'Artificial intelligence, TypeScript, startups',
  language: 'en',
  uiLanguage: 'en',
  refreshMinutes: 30,
  autoSummarize: true,
};

const chatCfg: DeepSeekConfig = {
  apiKey: settings.deepseekApiKey,
  baseUrl: settings.baseUrl,
  model: settings.model,
};

function makeArticle(n: number, overrides: Partial<Article> = {}): Article {
  const title = overrides.title ?? `Story number ${n} about AI`;
  const link = overrides.link ?? `https://example.com/story-${n}`;
  return {
    id: overrides.id ?? articleIdFor(link, title),
    sourceId: 'src_1',
    sourceName: overrides.sourceName ?? 'Example News',
    title,
    link,
    publishedAt: 1_700_000_000_000 + n * 60_000,
    fetchedAt: 1_700_000_000_000,
    content:
      overrides.content ??
      `DeepSeek released a new model for developers. The TypeScript SDK is faster and cheaper. Startups are adopting it quickly.`,
    read: false,
    starred: false,
    aiStatus: 'idle',
    ...overrides,
  };
}

interface Captured {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  attempt: number;
}

function completion(content: string, status = 200): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content } }],
    }),
    { status, headers: { 'Content-Type': 'application/json' } },
  );
}

function captureFetch(responder: (req: Captured) => Response | Promise<Response>) {
  const calls: Captured[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const req: Captured = {
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body,
      attempt: calls.length + 1,
    };
    calls.push(req);
    return responder(req);
  }) as unknown as typeof fetch;
  return { impl, calls };
}

test('chatEndpoint normalizes base URLs', () => {
  assert.equal(chatEndpoint('https://api.deepseek.com'), 'https://api.deepseek.com/chat/completions');
  assert.equal(chatEndpoint('https://api.deepseek.com/'), 'https://api.deepseek.com/chat/completions');
  assert.equal(chatEndpoint('https://proxy.example/v1'), 'https://proxy.example/v1/chat/completions');
  assert.equal(
    chatEndpoint('https://proxy.example/v1/chat/completions'),
    'https://proxy.example/v1/chat/completions',
  );
});

test('parseJsonLoose handles plain, fenced and prose-wrapped JSON', () => {
  assert.deepEqual(parseJsonLoose('{"a":1}'), { a: 1 });
  assert.deepEqual(parseJsonLoose('```json\n{"a":2}\n```'), { a: 2 });
  assert.deepEqual(parseJsonLoose('Sure! Here you go: {"a":3} hope that helps'), { a: 3 });
  assert.throws(() => parseJsonLoose('no json here'));
});

test('deepseekChat sends auth, JSON mode and returns content', async () => {
  const { impl, calls } = captureFetch(() => completion('{"pong":true}'));
  const text = await deepseekChat({
    ...chatCfg,
    system: 'sys',
    user: 'usr',
    json: true,
    maxTokens: 123,
    temperature: 0.1,
    fetchImpl: impl,
  });
  assert.equal(text, '{"pong":true}');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.deepseek.com/chat/completions');
  assert.equal(calls[0].headers.Authorization, 'Bearer sk-test-key');
  assert.equal(calls[0].body.model, 'deepseek-chat');
  assert.deepEqual(calls[0].body.response_format, { type: 'json_object' });
  assert.equal(calls[0].body.max_tokens, 123);
  assert.equal((calls[0].body.messages as unknown[]).length, 2);
});

test('deepseekChat retries 429 then succeeds; 401 fails fast', async () => {
  const { impl, calls } = captureFetch((req) => {
    if (req.attempt === 1) return new Response('{}', { status: 429, headers: { 'retry-after': '0' } });
    return completion('ok');
  });
  const text = await deepseekChat({ ...chatCfg, system: 's', user: 'u', retries: 1, fetchImpl: impl });
  assert.equal(text, 'ok');
  assert.equal(calls.length, 2);

  const fail = captureFetch(() => new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 }));
  await assert.rejects(
    deepseekChat({ ...chatCfg, system: 's', user: 'u', fetchImpl: fail.impl }),
    /API key is invalid or missing \(401\)/,
  );
  assert.equal(fail.calls.length, 1);
});

test('deepseekChat requires key and model', async () => {
  await assert.rejects(deepseekChat({ ...chatCfg, apiKey: '', system: 's', user: 'u' }), /No DeepSeek API key/);
  await assert.rejects(deepseekChat({ ...chatCfg, model: '', system: 's', user: 'u' }), /No DeepSeek model/);
});

test('buildAnalyzePrompt includes interests, content and JSON schema', () => {
  const prompt = buildAnalyzePrompt(makeArticle(1), settings);
  assert.match(prompt, /Artificial intelligence, TypeScript, startups/);
  assert.match(prompt, /DeepSeek released a new model/);
  assert.match(prompt, /"relevance"/);
  assert.match(prompt, /English/);
  const ru = buildAnalyzePrompt(makeArticle(1), { ...settings, language: 'ru' });
  assert.match(ru, /Russian/);
});

test('analyzeArticleWithAi parses and normalizes model JSON', async () => {
  const { impl } = captureFetch(() =>
    completion(
      JSON.stringify({
        summary: ['DeepSeek shipped a new model.', 'The SDK is faster.'],
        keyPoints: ['Faster inference', 'Cheaper API'],
        tags: ['AI', 'DeepSeek', 'ai'],
        relevance: 140,
        whyItMatters: 'Directly matches your AI interest.',
        sentiment: 'positive',
        category: 'Technology',
      }),
    ),
  );
  const article = makeArticle(2);
  const analysis = await analyzeArticleWithAi(article, settings, { fetchImpl: impl });
  assert.deepEqual(analysis.summary, ['DeepSeek shipped a new model.', 'The SDK is faster.']);
  assert.deepEqual(analysis.keyPoints, ['Faster inference', 'Cheaper API']);
  assert.deepEqual(analysis.tags, ['ai', 'deepseek', 'ai']);
  assert.equal(analysis.relevance, 100);
  assert.equal(analysis.sentiment, 'positive');
  assert.equal(analysis.category, 'Technology');
  assert.equal(analysis.aiModel, 'deepseek-chat');
});

test('normalizeAnalysis fills gaps from fallback and clamps values', () => {
  const fallback = localAnalyze(makeArticle(3), settings);
  const normalized = normalizeAnalysis(
    { summary: 'single string', relevance: -20, sentiment: 'weird', whyItMatters: '', tags: [] },
    fallback,
  );
  assert.deepEqual(normalized.summary, ['single string']);
  assert.equal(normalized.relevance, 0);
  assert.equal(normalized.sentiment, 'neutral');
  assert.equal(normalized.whyItMatters, fallback.whyItMatters);
  assert.deepEqual(normalized.tags, fallback.tags);
});

test('localAnalyze scores interest-matched articles higher', () => {
  const relevant = makeArticle(4, { title: 'New DeepSeek AI model for TypeScript developers' });
  const irrelevant = makeArticle(5, {
    title: 'Local bakery wins award',
    content: 'A bakery won a prize for its sourdough bread. The owner was happy.',
  });
  const a = localAnalyze(relevant, settings);
  const b = localAnalyze(irrelevant, settings);
  assert.ok(a.relevance > b.relevance, `${a.relevance} should exceed ${b.relevance}`);
  assert.ok(a.summary.length > 0 && a.summary.length <= 3);
  assert.ok(a.tags.length > 0);
  assert.equal(a.aiModel, 'local-extractive');
  assert.match(a.whyItMatters, /Matched with your interests/);
  assert.match(b.whyItMatters, /Recent story from/);
});

test('rankArticlesWithAi maps scores and ignores unknown ids', async () => {
  const articles = [makeArticle(6), makeArticle(7)];
  const { impl, calls } = captureFetch(() =>
    completion(
      JSON.stringify({
        scores: [
          { id: articles[0].id, relevance: 87, tags: ['AI', 'DeepSeek'], category: 'Technology' },
          { id: articles[1].id, relevance: '55', tags: [], category: '' },
          { id: 'art_unknown', relevance: 99, tags: ['x'] },
        ],
      }),
    ),
  );
  const scores = await rankArticlesWithAi(articles, settings, { fetchImpl: impl });
  assert.equal(scores.size, 2);
  assert.deepEqual(scores.get(articles[0].id), { relevance: 87, tags: ['ai', 'deepseek'], category: 'Technology' });
  assert.deepEqual(scores.get(articles[1].id), { relevance: 55, tags: [], category: undefined });
  assert.equal(scores.has('art_unknown'), false);
  assert.equal(calls[0].body.response_format !== undefined, true);
});

test('generateDigestWithAi validates article ids and sections', async () => {
  const articles = [makeArticle(8), makeArticle(9)];
  const { impl } = captureFetch(() =>
    completion(
      JSON.stringify({
        title: 'AI Digest',
        intro: 'Top stories today.',
        sections: [
          {
            heading: 'AI',
            items: [
              { title: 'DeepSeek news', summary: 'A new model.', articleIds: [articles[0].id, 'art_nope'] },
              { title: 'Bad item', summary: 'No valid ids', articleIds: ['art_nope'] },
              { title: '', summary: 'No title', articleIds: [articles[1].id] },
            ],
          },
          { heading: 'Empty', items: [] },
        ],
      }),
    ),
  );
  const now = Date.parse('2026-12-25T00:00:00Z');
  const digest = await generateDigestWithAi(articles, settings, { fetchImpl: impl }, now);
  assert.equal(digest.title, 'AI Digest');
  assert.equal(digest.intro, 'Top stories today.');
  assert.equal(digest.sections.length, 1);
  assert.equal(digest.sections[0].items.length, 1);
  assert.deepEqual(digest.sections[0].items[0].articleIds, [articles[0].id]);
  assert.deepEqual(digest.articleIds, [articles[0].id]);
  assert.equal(digest.model, 'deepseek-chat');
  assert.equal(digest.createdAt, now);
});

test('generateDigestWithAi throws when the model returns an empty digest', async () => {
  const { impl } = captureFetch(() => completion(JSON.stringify({ title: 'x', intro: '', sections: [] })));
  await assert.rejects(generateDigestWithAi([makeArticle(10)], settings, { fetchImpl: impl }), /empty digest/);
});

test('localDigest groups top stories and is usable without an API key', () => {
  const articles = [
    makeArticle(11, { title: 'AI startup raises funds', category: 'Technology' }),
    makeArticle(12, { title: 'Bakery news', content: 'Bread is good.', category: 'General' }),
    makeArticle(13, { title: 'AI regulation update' }),
  ];
  const digest = localDigest(articles, { ...settings, deepseekApiKey: '' }, 12345);
  assert.equal(digest.createdAt, 12345);
  assert.equal(digest.model, 'local-extractive');
  assert.ok(digest.sections.length >= 1);
  assert.ok(digest.sections.every((s) => s.items.length > 0));
  assert.equal(digest.articleIds.length, 3);
  assert.match(digest.intro, /Local digest/);
});

test('testDeepSeekConnection reports success and failures', async () => {
  const ok = captureFetch(() => completion('{"pong": true}'));
  const success = await testDeepSeekConnection(settings, { fetchImpl: ok.impl });
  assert.equal(success.ok, true);
  assert.match(success.message, /Connected to deepseek-chat/);

  const unauthorized = captureFetch(() => new Response('{}', { status: 401 }));
  const failure = await testDeepSeekConnection(settings, { fetchImpl: unauthorized.impl });
  assert.equal(failure.ok, false);
  assert.match(failure.message, /401/);

  const noKey = await testDeepSeekConnection({ ...settings, deepseekApiKey: '' });
  assert.equal(noKey.ok, false);
});


// ---------------------------------------------------------------------------
// Russian interface / translation
// ---------------------------------------------------------------------------

test('buildTranslatePrompt asks for Russian JSON translation of title and text', () => {
  const article = makeArticle(20, { title: 'AI startup raises funds', content: 'Line one.\nLine two.' });
  const prompt = buildTranslatePrompt(article);
  assert.match(prompt, /Translate the following news article into Russian/);
  assert.match(prompt, /ORIGINAL TITLE:\nAI startup raises funds/);
  assert.match(prompt, /ORIGINAL TEXT:\nLine one\. Line two\./);
  assert.match(prompt, /"title"/);
  assert.match(prompt, /"content"/);
});

test('isRussianArticle detects Russian news and leaves other languages alone', () => {
  assert.equal(isRussianText('Новая модель DeepSeek для TypeScript'), true);
  assert.equal(isRussianText('AI startup raises funds for TypeScript tools'), false);
  assert.equal(isRussianText(''), false);
  assert.equal(isRussianArticle(makeArticle(30, { title: 'Новая модель DeepSeek', content: 'English body' })), true);
  assert.equal(isRussianArticle(makeArticle(31, { title: 'DeepSeek ships SDK', content: 'Компания выпустила новую модель для разработчиков.' })), true);
  assert.equal(isRussianArticle(makeArticle(32, { title: 'DeepSeek ships SDK', content: 'Startups adopt it.' })), false);
});

test('translateArticleWithAi skips Russian news without calling the API', async () => {
  const article = makeArticle(33, {
    title: 'Новая модель DeepSeek для TypeScript',
    content: 'Компания выпустила новую модель для разработчиков.',
  });
  const { impl, calls } = captureFetch(() => {
    throw new Error('API must not be called for Russian news');
  });
  const result = await translateArticleWithAi(article, { ...settings, language: 'ru' as const }, { fetchImpl: impl });
  assert.deepEqual(result, { title: article.title, content: article.content });
  assert.equal(calls.length, 0);
});

test('translateArticleWithAi returns translated title and content', async () => {
  const article = makeArticle(21, { title: 'AI startup raises funds', content: 'Body text here.' });
  const { impl, calls } = captureFetch(() =>
    completion(JSON.stringify({ title: 'AI-стартап привлёк инвестиции', content: 'Текст статьи.' })),
  );
  const ruSettings = { ...settings, language: 'ru' as const };
  const result = await translateArticleWithAi(article, ruSettings, { fetchImpl: impl });
  assert.deepEqual(result, { title: 'AI-стартап привлёк инвестиции', content: 'Текст статьи.' });
  assert.equal(calls[0].body.response_format !== undefined, true);
  assert.match((calls[0].body.messages as { content: string }[])[1].content, /ORIGINAL TITLE:/);
  assert.equal(calls[0].headers.Authorization, 'Bearer sk-test-key');
});

test('translateArticleWithAi falls back content to title and rejects empty title', async () => {
  const article = makeArticle(22);
  const titleOnly = captureFetch(() => completion(JSON.stringify({ title: 'Переведённый заголовок', content: '' })));
  const res = await translateArticleWithAi(article, { ...settings, language: 'ru' as const }, { fetchImpl: titleOnly.impl });
  assert.equal(res.content, 'Переведённый заголовок');

  const empty = captureFetch(() => completion(JSON.stringify({ title: '', content: 'x' })));
  await assert.rejects(
    translateArticleWithAi(article, { ...settings, language: 'ru' as const }, { fetchImpl: empty.impl }),
    /AI не вернул перевод заголовка/,
  );
});

test('translateTextBlocksWithAi translates full-article blocks and preserves order', async () => {
  const { impl, calls } = captureFetch(() =>
    completion(JSON.stringify({ translations: [{ i: 1, text: 'Второй абзац' }, { i: 0, text: 'Первый абзац' }] })),
  );
  const prompt = buildTranslateBlocksPrompt(['First paragraph', 'Second paragraph']);
  assert.match(prompt, /BLOCKS \(JSON\)/);
  assert.match(prompt, /"i":0/);
  const res = await translateTextBlocksWithAi(['First paragraph', 'Second paragraph', 'Third stays'], { ...settings, language: 'ru' }, { fetchImpl: impl });
  assert.deepEqual(res, ['Первый абзац', 'Второй абзац', 'Third stays']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.response_format !== undefined, true);
});

test('translateTextBlocksWithAi rejects an empty model translation', async () => {
  const { impl } = captureFetch(() => completion(JSON.stringify({ translations: [] })));
  await assert.rejects(
    translateTextBlocksWithAi(['Block'], { ...settings, language: 'ru' }, { fetchImpl: impl }),
    /не вернул переведённый текст/,
  );
});

test('Russian language rule asks the model to translate into Russian', () => {
  const ruSettings = { ...settings, language: 'ru' as const };
  const prompt = buildAnalyzePrompt(makeArticle(23), ruSettings);
  assert.match(prompt, /Write all natural-language fields in Russian/);
  assert.match(prompt, /translate its meaning accurately into Russian/);

  const local = localAnalyze(makeArticle(24, { title: 'Новая модель DeepSeek для TypeScript' }), ruSettings);
  assert.match(local.whyItMatters, /Совпало с вашими интересами/);
  assert.match(local.whyItMatters, /ai|typescript/i);

  const digest = localDigest([makeArticle(25)], { ...ruSettings, deepseekApiKey: '' }, 1000);
  assert.match(digest.title, /^Дайджест новостей — /);
  assert.match(digest.intro, /Локальный дайджест/);
});

test('errors and connection messages are localized for Russian UI', async () => {
  const unauthorized = captureFetch(() => new Response('{}', { status: 401 }));
  await assert.rejects(
    deepseekChat({ ...chatCfg, system: 's', user: 'u', lang: 'ru', fetchImpl: unauthorized.impl }),
    /API-ключ DeepSeek недействителен или отсутствует \(401\)/,
  );

  const ok = captureFetch(() => completion('{"pong": true}'));
  const result = await testDeepSeekConnection({ ...settings, language: 'ru' }, { fetchImpl: ok.impl });
  assert.equal(result.ok, true);
  assert.match(result.message, /Подключение к deepseek-chat успешно/);
});

test('balanceEndpoint derives the balance URL from the chat base URL', () => {
  assert.equal(balanceEndpoint('https://api.deepseek.com'), 'https://api.deepseek.com/user/balance');
  assert.equal(balanceEndpoint('https://api.deepseek.com/'), 'https://api.deepseek.com/user/balance');
  assert.equal(balanceEndpoint('https://proxy.example/v1'), 'https://proxy.example/v1/user/balance');
  assert.equal(
    balanceEndpoint('https://api.deepseek.com/chat/completions'),
    'https://api.deepseek.com/user/balance',
  );
});

test('fetchDeepSeekBalance reads total balance and reports failures', async () => {
  const ok = captureFetch(
    () =>
      new Response(
        JSON.stringify({
          is_available: true,
          balance_infos: [{ currency: 'CNY', total_balance: '110.50', granted_balance: '0.00', topped_up_balance: '110.50' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
  );
  const success = await fetchDeepSeekBalance(settings, { fetchImpl: ok.impl });
  assert.equal(success.ok, true);
  assert.equal(success.total, '110.50');
  assert.equal(success.currency, 'CNY');
  assert.equal(ok.calls[0].url, 'https://api.deepseek.com/user/balance');
  assert.equal(ok.calls[0].headers.Authorization, 'Bearer sk-test-key');

  const unauthorized = captureFetch(() => new Response('{}', { status: 401 }));
  const failure = await fetchDeepSeekBalance(settings, { fetchImpl: unauthorized.impl });
  assert.equal(failure.ok, false);
  assert.match(failure.message ?? '', /401/);

  const badJson = captureFetch(() => new Response('not json', { status: 200 }));
  const broken = await fetchDeepSeekBalance(settings, { fetchImpl: badJson.impl });
  assert.equal(broken.ok, false);

  const noKey = await fetchDeepSeekBalance({ ...settings, deepseekApiKey: '' });
  assert.equal(noKey.ok, false);
});
