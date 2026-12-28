import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanArticleHtml,
  fetchFullTextSingleHtml,
  inlineHtml,
  translateArticleHtml,
} from '../src/main/fulltext';
import { createEmptyState, DEFAULT_SETTINGS, sanitizeSettings, serializeState } from '../src/main/store';

const PNG_BYTES = new Uint8Array([1, 2, 3]);
const PNG_DATA = 'data:image/png;base64,AQID';

interface FakeRoute {
  body: string | Uint8Array;
  type: string;
}

function makeFetch(routes: Record<string, FakeRoute>, calls?: Array<{ url: string; init?: RequestInit }>) {
  return async (input: string, init?: RequestInit): Promise<Response> => {
    calls?.push({ url: input, init });
    const route = routes[input];
    if (!route) return new Response('not found', { status: 404 });
    return new Response(typeof route.body === 'string' ? route.body : Buffer.from(route.body), {
      status: 200,
      headers: { 'content-type': route.type },
    });
  };
}

test('inlineHtml inlines stylesheets, CSS urls and images into one static HTML file', async () => {
  const routes: Record<string, FakeRoute> = {
    'https://news.test/css/site.css': {
      type: 'text/css',
      body: '@import url("/css/extra.css"); body{color:red;background:url(../img/bg.png)}',
    },
    'https://news.test/css/extra.css': { type: 'text/css', body: '.x{background:url("/img/extra.webp")}' },
    'https://news.test/img/bg.png': { type: 'image/png', body: PNG_BYTES },
    'https://news.test/img/bg2.png': { type: 'image/png', body: PNG_BYTES },
    'https://news.test/img/extra.webp': { type: 'image/webp', body: PNG_BYTES },
    'https://news.test/img/a.jpg': { type: 'image/jpeg', body: PNG_BYTES },
    'https://news.test/img/lazy.png': { type: 'image/png', body: PNG_BYTES },
    'https://news.test/img/p.jpg': { type: 'image/jpeg', body: PNG_BYTES },
  };
  const html = `<!doctype html><html><head><title>T</title>
<link rel="stylesheet" href="/css/site.css">
<link rel="icon" href="/favicon.ico">
<script src="/x.js"></script>
<style>.hero{background:url('/img/bg.png')}</style>
</head><body><noscript>enable js</noscript>
<div style="background-image:url('img/bg2.png')">hi</div>
<img src="/img/a.jpg" srcset="/img/a.jpg 1x, /img/a2.jpg 2x">
<img data-src="/img/lazy.png" src="data:image/gif;base64,AAAA">
<video poster="/img/p.jpg"></video>
<script>alert(1)</script>
</body></html>`;

  const res = await inlineHtml(html, 'https://news.test/story', { fetchImpl: makeFetch(routes) });
  const out = res.html;

  assert.match(out, /^<!doctype html>/i);
  assert.ok(out.includes('data:image/png;base64,AQID'));
  assert.ok(out.includes('data:image/jpeg;base64,AQID'));
  assert.ok(out.includes('data:image/webp;base64,AQID'));
  assert.ok(out.includes('body{color:red'));
  assert.ok(out.includes('.x{background:url("data:image/webp;base64,AQID")}'));
  assert.ok(!out.includes('<script'));
  assert.ok(!out.includes('alert(1)'));
  assert.ok(!out.includes('<noscript'));
  assert.ok(!out.includes('<link'));
  assert.ok(!out.includes('srcset'));
  assert.ok(!out.includes('data-src'));
  assert.ok(!out.includes('/img/a.jpg'));
  assert.ok(out.includes('<base href="https://news.test/story">'));
  assert.ok(out.includes("Content-Security-Policy"));
  assert.ok(out.includes('sloyka-clean'));
  assert.equal(res.stats.stylesheets, 1);
  assert.equal(res.stats.inlineStylesheets, 1);
  assert.equal(res.stats.images, 2);
  assert.equal(res.stats.inlineImages, 2);
});

test('cleanArticleHtml removes cookie banners, popups and ads but keeps article content', () => {
  const html = `<!doctype html><html><head><title>Story</title></head><body>
  <div id="cookieConsent" class="cookie-consent"><p>Сайт 3DNews использует файлы cookie и сервисы аналитики.</p><button>Принять</button></div>
  <div class="modal-popup" role="dialog" aria-modal="true"><p>Subscribe to our newsletter!</p><button>Close</button></div>
  <div class="nomargins ad _revsingle" id="ad-zone"><img src="https://ads.test/banner.png"></div>
  <div class="content-ads"><div data-placement="menu" class="ad-zone czone_216" data-zone-id="216">Ad slot</div></div>
  <ins class="adsbygoogle" data-ad-client="ca-pub-1"></ins>
  <iframe id="google_ads_iframe_1" src="https://googleads.g.doubleclick.net/pagead/ads"></iframe>
  <iframe class="youtube-player" src="https://www.youtube.com/embed/abc"></iframe>
  <article>
    <h1>Real headline</h1>
    <p>Real article text that must stay intact.</p>
    <figure><img src="https://news.test/img/pic.jpg"></figure>
  </article>
  </body></html>`;

  const out = cleanArticleHtml(html);
  assert.ok(out.includes('Real headline'));
  assert.ok(out.includes('Real article text that must stay intact.'));
  assert.ok(out.includes('https://news.test/img/pic.jpg'));
  assert.ok(!out.includes('cookieConsent'));
  assert.ok(!out.includes('использует файлы cookie'));
  assert.ok(!out.includes('Subscribe to our newsletter'));
  assert.ok(!out.includes('ad-zone'));
  assert.ok(!out.includes('adsbygoogle'));
  assert.ok(!out.includes('google_ads_iframe'));
  assert.ok(!out.includes('https://ads.test/banner.png'));
  assert.ok(out.includes('youtube.com/embed/abc'));
});

test('cleanArticleHtml removes generic cookie banners detected by text', () => {
  const html = `<html><body>
  <div class="notice-box"><p>We use cookies to improve this site. Accept all cookies?</p><button>Accept</button></div>
  <article><p>Article body stays readable.</p></article>
  </body></html>`;
  const out = cleanArticleHtml(html);
  assert.ok(!out.includes('Accept all cookies'));
  assert.ok(out.includes('Article body stays readable.'));
});

test('translateArticleHtml replaces English blocks, keeps media and skips Russian blocks', async () => {
  const html =
    '<!doctype html><html lang="en"><head><title>T</title></head><body><article>' +
    '<h1>Hello headline</h1>' +
    '<p>Some English paragraph with <a href="/x">a link</a>.</p>' +
    '<p>Русский текст без перевода.</p>' +
    '<figure><img src="data:image/png;base64,AQID"></figure>' +
    '</article></body></html>';
  const calls: string[][] = [];
  const res = await translateArticleHtml(html, {
    translate: async (texts) => {
      calls.push(texts);
      return texts.map((t) => `RU: ${t}`);
    },
  });
  assert.equal(res.translated, true);
  assert.ok(res.html.includes('RU: Hello headline'));
  assert.ok(res.html.includes('RU: Some English paragraph'));
  assert.ok(!calls.flat().some((t) => /Русский/.test(t)));
  assert.ok(res.html.includes('data:image/png;base64,AQID'));
  assert.match(res.html, /<html[^>]*lang="ru"/);
});

test('translateArticleHtml leaves already-Russian HTML unchanged', async () => {
  const html = '<html><body><article><h1>Русский заголовок</h1><p>Русский текст новости.</p></article></body></html>';
  let called = false;
  const res = await translateArticleHtml(html, {
    translate: async (texts) => {
      called = true;
      return texts;
    },
  });
  assert.equal(called, false);
  assert.equal(res.translated, false);
  assert.equal(res.html, html);
});

test('fetchFullTextSingleHtml drives browser tools over MCP and returns single-file HTML', async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const pageHtml =
    '<html><head><title>Story</title></head><body><p>Full JS rendered text</p><img src="/pic.png"></body></html>';

  const fetchImpl = async (input: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url: input, init });
    if (input === 'https://news.test/pic.png') {
      return new Response(Buffer.from(PNG_BYTES), { status: 200, headers: { 'content-type': 'image/png' } });
    }
    if (input === 'https://mcp.test/mcp') {
      const payload = JSON.parse(String(init?.body ?? '{}')) as { method?: string; params?: { name?: string } };
      if (payload.method === 'initialize') {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'mock' } } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (payload.method === 'notifications/initialized') {
        return new Response('', { status: 202 });
      }
      if (payload.method === 'tools/call') {
        let text = '';
        if (payload.params?.name === 'browser_navigate') {
          text = JSON.stringify({ url: 'https://news.test/story', status: 200, title: 'Story', blocked: false });
        } else if (payload.params?.name === 'browser_scroll') {
          text = JSON.stringify({ scrolled: true });
        } else if (payload.params?.name === 'browser_get_html') {
          text = pageHtml;
        }
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text }], isError: false } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
    }
    return new Response('not found', { status: 404 });
  };

  const result = await fetchFullTextSingleHtml('https://news.test/story', 'test-key', {
    endpoint: 'https://mcp.test/mcp',
    fetchImpl,
  });

  assert.equal(result.finalUrl, 'https://news.test/story');
  assert.ok(result.html.includes('Full JS rendered text'));
  assert.ok(result.html.includes(PNG_DATA));
  assert.equal(result.stats.inlineImages, 1);

  const mcpCalls = calls.filter((c) => c.url === 'https://mcp.test/mcp');
  assert.ok(mcpCalls.length >= 4);
  for (const call of mcpCalls) {
    const headers = call.init?.headers as Record<string, string>;
    assert.equal(headers.authorization, 'Bearer test-key');
  }
  const navCall = mcpCalls.find((c) => String(c.init?.body).includes('browser_navigate'));
  assert.ok(navCall);
  assert.ok(String(navCall?.init?.body).includes('https://news.test/story'));
});

test('fetchFullTextSingleHtml surfaces blocked pages as errors', async () => {
  const fetchImpl = async (input: string, init?: RequestInit): Promise<Response> => {
    const payload = JSON.parse(String(init?.body ?? '{}')) as { method?: string };
    if (payload.method === 'initialize') {
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }), { status: 200 });
    }
    if (payload.method === 'notifications/initialized') return new Response('', { status: 202 });
    if (input === 'https://mcp.test/mcp') {
      const text = JSON.stringify({ url: 'https://blocked.test/a', status: 403, title: 'Just a moment', blocked: true });
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text }] } }), {
        status: 200,
      });
    }
    return new Response('no', { status: 404 });
  };
  await assert.rejects(
    fetchFullTextSingleHtml('https://blocked.test/a', 'test-key', { endpoint: 'https://mcp.test/mcp', fetchImpl }),
    /blocked|CAPTCHA/i,
  );
});

test('fetchFullTextSingleHtml retries a transient cold-start initialize failure', async () => {
  let initAttempts = 0;
  const pageHtml =
    '<html><head><title>Story</title></head><body><article><p>Recovered after cold start with enough content.</p></article></body></html>';
  const fetchImpl = async (_input: string, init?: RequestInit): Promise<Response> => {
    const payload = JSON.parse(String(init?.body ?? '{}')) as { method?: string; params?: { name?: string } };
    if (payload.method === 'initialize') {
      initAttempts++;
      if (initAttempts === 1) throw new Error('The operation was aborted due to timeout');
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'mock' } } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (payload.method === 'notifications/initialized') return new Response('', { status: 202 });
    if (payload.method === 'tools/call') {
      let text = '';
      if (payload.params?.name === 'browser_navigate') {
        text = JSON.stringify({ url: 'https://news.test/story', status: 200, blocked: false });
      } else if (payload.params?.name === 'browser_scroll') {
        text = JSON.stringify({ scrolled: true });
      } else if (payload.params?.name === 'browser_get_html') {
        text = pageHtml;
      }
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text }], isError: false } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response('not found', { status: 404 });
  };

  const result = await fetchFullTextSingleHtml('https://news.test/story', 'test-key', {
    endpoint: 'https://mcp.test/mcp',
    fetchImpl,
    initRetries: 1,
    retryDelayMs: 0,
  });
  assert.equal(initAttempts, 2);
  assert.ok(result.html.includes('Recovered after cold start'));
});

test('fetchFullTextSingleHtml retries a transient Cloudflare 5xx initialize response', async () => {
  let initAttempts = 0;
  const fetchImpl = async (_input: string, init?: RequestInit): Promise<Response> => {
    const payload = JSON.parse(String(init?.body ?? '{}')) as { method?: string; params?: { name?: string } };
    if (payload.method === 'initialize') {
      initAttempts++;
      if (initAttempts === 1) return new Response('Web server is down', { status: 521 });
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }), { status: 200 });
    }
    if (payload.method === 'notifications/initialized') return new Response('', { status: 202 });
    if (payload.method === 'tools/call') {
      const text =
        payload.params?.name === 'browser_get_html'
          ? '<html><head><title>Story</title></head><body><article><p>Warm server response with enough content.</p></article></body></html>'
          : JSON.stringify({ url: 'https://news.test/story', blocked: false });
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text }] } }),
        { status: 200 },
      );
    }
    return new Response('not found', { status: 404 });
  };

  const result = await fetchFullTextSingleHtml('https://news.test/story', 'test-key', {
    endpoint: 'https://mcp.test/mcp',
    fetchImpl,
    initRetries: 1,
    retryDelayMs: 0,
  });
  assert.equal(initAttempts, 2);
  assert.ok(result.html.includes('Warm server response'));
});

test('fetchFullTextSingleHtml does not retry non-transient MCP errors', async () => {
  let initAttempts = 0;
  const fetchImpl = async (_input: string, init?: RequestInit): Promise<Response> => {
    const payload = JSON.parse(String(init?.body ?? '{}')) as { method?: string };
    if (payload.method === 'initialize') {
      initAttempts++;
      return new Response('unauthorized', { status: 401 });
    }
    return new Response('', { status: 202 });
  };

  await assert.rejects(
    fetchFullTextSingleHtml('https://news.test/story', 'test-key', {
      endpoint: 'https://mcp.test/mcp',
      fetchImpl,
      initRetries: 2,
      retryDelayMs: 0,
    }),
    /HTTP 401/,
  );
  assert.equal(initAttempts, 1);
});

test('MCP key setting is sanitized, hidden from serialized state and reported as hasMcpKey', () => {
  const base = { ...DEFAULT_SETTINGS };
  const next = sanitizeSettings(base, { mcpApiKey: '  mcp-token  ' });
  assert.equal(next.mcpApiKey, 'mcp-token');
  assert.equal(DEFAULT_SETTINGS.mcpApiKey, '');

  const state = createEmptyState();
  state.settings.mcpApiKey = 'mcp-token';
  const serialized = serializeState(state);
  assert.equal(serialized.settings.mcpApiKey, '');
  assert.equal(serialized.settings.hasMcpKey, true);
});
