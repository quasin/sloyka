import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeEntities, decodeFeedBytes, fetchFeed, parseFeed, parseOpml, stripHtml } from '../src/main/feeds';

const RSS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>Example News</title>
    <link>https://example.com</link>
    <item>
      <title><![CDATA[AI &amp; TypeScript: what&#39;s next]]></title>
      <link>https://example.com/ai-typescript</link>
      <pubDate>Mon, 01 Jan 2024 10:00:00 GMT</pubDate>
      <dc:creator>Jane Doe</dc:creator>
      <description><![CDATA[<p>First paragraph about <b>DeepSeek</b>.</p><p>Second &amp; final.</p>]]></description>
      <media:content url="https://example.com/img.jpg" medium="image" />
    </item>
    <item>
      <title>Older story</title>
      <link>https://example.com/older</link>
      <pubDate>Sun, 31 Dec 2023 10:00:00 GMT</pubDate>
      <content:encoded><![CDATA[<div>Full body with <script>alert(1)</script> script.</div>]]></content:encoded>
    </item>
    <item>
      <title>Bad date</title>
      <guid>https://example.com/bad-date</guid>
      <pubDate>not a date</pubDate>
      <description>No link, uses guid.</description>
    </item>
  </channel>
</rss>`;

const ATOM_XML = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom Feed</title>
  <entry>
    <title>Atom entry one</title>
    <link rel="alternate" href="https://atom.example/one" />
    <link rel="self" href="https://atom.example/self" />
    <id>tag:atom.example,2024:1</id>
    <published>2024-02-03T12:30:00Z</published>
    <author><name>Ada Lovelace</name></author>
    <summary type="html">&lt;p&gt;Hello &lt;em&gt;world&lt;/em&gt;.&lt;/p&gt;</summary>
  </entry>
  <entry>
    <title>Atom entry two</title>
    <link href="https://atom.example/two" />
    <id>tag:atom.example,2024:2</id>
    <updated>2024-02-01T08:00:00Z</updated>
    <content type="html"><![CDATA[<p>Body two with <img src="https://atom.example/pic.png"/> image.</p>]]></content>
  </entry>
</feed>`;

const OPML_XML = `<?xml version="1.0"?>
<opml version="2.0"><head><title>Subs</title></head><body>
  <outline text="Tech">
    <outline type="rss" text="Hacker News" xmlUrl="https://hnrss.org/frontpage" htmlUrl="https://news.ycombinator.com" />
    <outline type="rss" text="The Verge" xmlUrl="https://www.theverge.com/rss/index.xml" />
  </outline>
  <outline type="rss" text="BBC" xmlUrl="https://feeds.bbci.co.uk/news/rss.xml" />
</body></opml>`;

test('stripHtml cleans markup, scripts and entities', () => {
  const html = '<p>Hello&nbsp;<b>world</b> &amp; friends</p><script>evil()</script><p>Line two &#8212; ok</p>';
  const text = stripHtml(html);
  assert.equal(text.includes('evil'), false);
  assert.equal(text.includes('<'), false);
  assert.match(text, /Hello world & friends/);
  assert.match(text, /Line two — ok/);
  assert.equal(stripHtml('a\n\n\n\nb'), 'a\n\nb');
  assert.ok(stripHtml('x'.repeat(100), 20).length <= 21);
});

test('decodeEntities handles named, decimal and hex entities', () => {
  assert.equal(decodeEntities('&amp;&lt;&gt;&quot;&#39;'), `&<>"'`);
  assert.equal(decodeEntities('&#8212;&#x2014;'), '——');
  assert.equal(decodeEntities('&unknown;'), '&unknown;');
});

test('parseFeed parses RSS 2.0 with namespaces, sorting newest first', () => {
  const now = 0;
  const feed = parseFeed(RSS_XML, now);
  assert.equal(feed.title, 'Example News');
  assert.equal(feed.items.length, 3);

  const first = feed.items[0];
  assert.equal(first.title, `AI & TypeScript: what's next`);
  assert.equal(first.link, 'https://example.com/ai-typescript');
  assert.equal(first.author, 'Jane Doe');
  assert.equal(first.publishedAt, Date.parse('Mon, 01 Jan 2024 10:00:00 GMT'));
  assert.equal(first.content, 'First paragraph about DeepSeek.\nSecond & final.');
  assert.equal(first.imageUrl, 'https://example.com/img.jpg');

  const second = feed.items[1];
  assert.equal(second.link, 'https://example.com/older');
  assert.equal(second.content, 'Full body with script.');
  assert.equal(second.content.includes('alert'), false);

  const third = feed.items[2];
  assert.equal(third.link, 'https://example.com/bad-date');
  assert.equal(third.publishedAt, now);
});

test('parseFeed parses Atom feeds', () => {
  const feed = parseFeed(ATOM_XML, 0);
  assert.equal(feed.title, 'Atom Feed');
  assert.equal(feed.items.length, 2);
  const one = feed.items.find((i) => i.title === 'Atom entry one')!;
  assert.equal(one.link, 'https://atom.example/one');
  assert.equal(one.author, 'Ada Lovelace');
  assert.equal(one.publishedAt, Date.parse('2024-02-03T12:30:00Z'));
  assert.equal(one.content, 'Hello world.');
  const two = feed.items.find((i) => i.title === 'Atom entry two')!;
  assert.equal(two.link, 'https://atom.example/two');
  assert.equal(two.publishedAt, Date.parse('2024-02-01T08:00:00Z'));
  assert.equal(two.imageUrl, 'https://atom.example/pic.png');
});

test('parseFeed rejects malformed or unsupported documents', () => {
  assert.throws(() => parseFeed(''), /Empty feed/);
  assert.throws(() => parseFeed('<html><body>nope</body></html>'), /Unsupported feed format/);
  assert.throws(() => parseFeed('<rss><channel><title>Empty</title></channel></rss>'), /no items/);
});

test('parseOpml extracts nested feed outlines with categories', () => {
  const outlines = parseOpml(OPML_XML);
  assert.equal(outlines.length, 3);
  assert.deepEqual(
    outlines.map((o) => [o.name, o.category]),
    [
      ['Hacker News', 'Tech'],
      ['The Verge', 'Tech'],
      ['BBC', 'Imported'],
    ],
  );
  assert.equal(outlines[0].url, 'https://hnrss.org/frontpage');
});

test('fetchFeed sends headers, checks status, respects maxItems', async () => {
  let seenUrl = '';
  let seenHeaders: Record<string, string> = {};
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    seenUrl = String(url);
    seenHeaders = (init?.headers ?? {}) as Record<string, string>;
    return new Response(RSS_XML, { status: 200 });
  }) as unknown as typeof fetch;

  const feed = await fetchFeed('https://example.com/rss', { fetchImpl, maxItems: 2 });
  assert.equal(seenUrl, 'https://example.com/rss');
  assert.match(seenHeaders['User-Agent'], /Sloyka/);
  assert.equal(feed.items.length, 2);

  const all = await fetchFeed('https://example.com/rss', { fetchImpl });
  assert.equal(all.items.length, 3);

  const notFound = (async () => new Response('nope', { status: 404, statusText: 'Not Found' })) as unknown as typeof fetch;
  await assert.rejects(fetchFeed('https://example.com/rss', { fetchImpl: notFound }), /HTTP 404 Not Found/);

  const networkFail = (async () => {
    throw new TypeError('fetch failed');
  }) as unknown as typeof fetch;
  await assert.rejects(fetchFeed('https://example.com/rss', { fetchImpl: networkFail }), /Network error: fetch failed/);
});

/** Encode a Russian string into windows-1251 bytes (test helper). */
function encodeCp1251(text: string): Uint8Array {
  const out: number[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) out.push(cp);
    else if (cp >= 0x410 && cp <= 0x42f) out.push(0xc0 + (cp - 0x410));
    else if (cp >= 0x430 && cp <= 0x44f) out.push(0xe0 + (cp - 0x430));
    else if (cp === 0x401) out.push(0xa8);
    else if (cp === 0x451) out.push(0xb8);
    else out.push(0x3f);
  }
  return new Uint8Array(out);
}

const CP1251_TITLE = 'Привет, мир: новости';
const CP1251_BODY = 'Смоделирована временная петля в ранней Вселенной';
const CP1251_XML = encodeCp1251(
  `<?xml version="1.0" encoding="windows-1251"?>\n<rss version="2.0"><channel><title>Лента</title><item><title>${CP1251_TITLE}</title><link>https://example.com/1</link><description>${CP1251_BODY}</description></item></channel></rss>`,
);

test('decodeFeedBytes decodes windows-1251 feeds (header and XML declaration)', () => {
  const xml = decodeFeedBytes(CP1251_XML, 'text/xml; charset=windows-1251');
  const feed = parseFeed(xml, 0);
  assert.equal(feed.title, 'Лента');
  assert.equal(feed.items[0].title, CP1251_TITLE);
  assert.equal(feed.items[0].content, CP1251_BODY);

  // Without content-type the XML declaration still drives decoding.
  const xmlFromDecl = decodeFeedBytes(CP1251_XML, null);
  assert.equal(parseFeed(xmlFromDecl, 0).items[0].title, CP1251_TITLE);
});

test('decodeFeedBytes prefers real UTF-8 even when mislabeled, and sniffs undeclared UTF-8', () => {
  const utf8 = new TextEncoder().encode('<?xml version="1.0" encoding="windows-1251"?><rss><channel><title>Привет</title></channel></rss>');
  assert.match(decodeFeedBytes(utf8, 'text/xml; charset=windows-1251'), /Привет/);
  assert.match(decodeFeedBytes(utf8, null), /Привет/);

  const noDecl = encodeCp1251('<rss version="2.0"><channel><title>Привет</title></channel></rss>');
  assert.match(decodeFeedBytes(noDecl, null), /Привет/);
});

test('fetchFeed returns correctly decoded text from a windows-1251 response', async () => {
  const fetchImpl = (async () =>
    new Response(CP1251_XML as unknown as BodyInit, {
      status: 200,
      headers: { 'content-type': 'text/xml; charset=windows-1251' },
    })) as unknown as typeof fetch;
  const feed = await fetchFeed('https://nnmclub.to/forum/rssp.xml', { fetchImpl });
  assert.equal(feed.title, 'Лента');
  assert.equal(feed.items[0].title, CP1251_TITLE);
  assert.equal(feed.items[0].content, CP1251_BODY);
});
