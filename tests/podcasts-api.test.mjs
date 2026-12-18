import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearPodcastCache,
  handlePodcastsRequest,
  parseDurationToSeconds,
  parsePodcastFeedXml,
  stripHtmlToText
} from '../functions/_shared/podcasts.js';

const SAMPLE_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title><![CDATA[Omnira Test Show &amp; More]]></title>
    <link>https://podcast.example.org/</link>
    <language>en-US</language>
    <itunes:author>Test Host</itunes:author>
    <itunes:category text="Science" />
    <itunes:image href="https://cdn.example.org/cover.jpg" />
    <description><![CDATA[<p>Hello <b>world</b>!</p><script>alert(1)</script>]]></description>
    <item>
      <title>Older Episode</title>
      <guid>ep-old</guid>
      <pubDate>Mon, 01 Jan 2024 10:00:00 GMT</pubDate>
      <itunes:duration>12:34</itunes:duration>
      <description><![CDATA[<p>First &lt;script&gt;bad()&lt;/script&gt; episode</p>]]></description>
      <enclosure url="https://cdn.example.org/old.mp3" type="audio/mpeg" length="12345" />
    </item>
    <item>
      <title>Newest Episode</title>
      <guid>ep-new</guid>
      <pubDate>Wed, 10 Jan 2024 12:00:00 GMT</pubDate>
      <itunes:duration>01:02:03</itunes:duration>
      <enclosure url="https://cdn.example.org/new.mp3" type="audio/mpeg" length="54321" />
    </item>
    <item>
      <title>Duplicate Episode</title>
      <guid>ep-new</guid>
      <pubDate>Wed, 10 Jan 2024 12:00:00 GMT</pubDate>
      <enclosure url="https://cdn.example.org/new.mp3" type="audio/mpeg" />
    </item>
    <item>
      <title>Unsafe Audio Episode</title>
      <guid>ep-unsafe</guid>
      <pubDate>Thu, 11 Jan 2024 12:00:00 GMT</pubDate>
      <enclosure url="javascript:alert(1)" type="audio/mpeg" />
    </item>
    <item>
      <title>HTTP Image Stripped Episode</title>
      <guid>ep-http-img</guid>
      <pubDate>Tue, 05 Jan 2024 12:00:00 GMT</pubDate>
      <itunes:duration>90</itunes:duration>
      <itunes:image href="http://insecure.example.org/art.jpg" />
      <enclosure url="https://cdn.example.org/mid.mp3" type="audio/mpeg" />
    </item>
  </channel>
</rss>`;

const SAMPLE_ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom Science Feed</title>
  <subtitle>Weekly science notes</subtitle>
  <author><name>Dr. Example</name></author>
  <link rel="alternate" href="https://atom.example.org/" />
  <entry>
    <id>urn:ep:1</id>
    <title>Atom Episode One</title>
    <updated>2025-02-01T08:00:00Z</updated>
    <summary type="html">&lt;p&gt;Atom &lt;strong&gt;summary&lt;/strong&gt;&lt;/p&gt;</summary>
    <link rel="enclosure" href="https://atom.example.org/ep1.m4a" type="audio/mp4" length="999" />
  </entry>
</feed>`;

test('parses RSS 2.0 feed, strips HTML, deduplicates episodes, and sorts newest first', () => {
  const podcast = parsePodcastFeedXml(SAMPLE_RSS, 'https://podcast.example.org/feed.xml');
  assert.ok(podcast);
  assert.equal(podcast.title, 'Omnira Test Show & More');
  assert.equal(podcast.author, 'Test Host');
  assert.equal(podcast.category, 'Science');
  assert.equal(podcast.imageUrl, 'https://cdn.example.org/cover.jpg');
  assert.equal(podcast.description.includes('<script>'), false);
  assert.equal(podcast.description.includes('Hello world !') || podcast.description.includes('Hello world!'), true);

  // Deduplicated and unsafe javascript: audio removed
  assert.equal(podcast.episodes.length, 3);
  assert.equal(podcast.episodes[0].title, 'Newest Episode');
  assert.equal(podcast.episodes[0].durationSec, 3723);
  assert.equal(podcast.episodes[1].title, 'HTTP Image Stripped Episode');
  assert.equal(podcast.episodes[1].durationSec, 90);
  // HTTP episode artwork falls back to HTTPS channel artwork
  assert.equal(podcast.episodes[1].imageUrl, 'https://cdn.example.org/cover.jpg');
  assert.equal(podcast.episodes[2].title, 'Older Episode');
  assert.equal(podcast.episodes[2].durationSec, 754);
  assert.equal(podcast.episodes[2].description.includes('script'), false);
});

test('parses Atom podcast feeds with enclosure links', () => {
  const podcast = parsePodcastFeedXml(SAMPLE_ATOM, 'https://atom.example.org/feed.xml');
  assert.ok(podcast);
  assert.equal(podcast.feedType, 'atom');
  assert.equal(podcast.title, 'Atom Science Feed');
  assert.equal(podcast.author, 'Dr. Example');
  assert.equal(podcast.episodes.length, 1);
  assert.equal(podcast.episodes[0].audioUrl, 'https://atom.example.org/ep1.m4a');
  assert.equal(podcast.episodes[0].description, 'Atom summary');
});

test('duration and HTML text helpers handle edge cases safely', () => {
  assert.equal(parseDurationToSeconds('01:05:10'), 3910);
  assert.equal(parseDurationToSeconds('09:30'), 570);
  assert.equal(parseDurationToSeconds('245'), 245);
  assert.equal(parseDurationToSeconds('invalid'), 0);
  assert.equal(stripHtmlToText('<div>A<script>x()</script><b>B</b></div>', 100), 'A B');
});

test('rejects private, local, metadata, and non-HTTP URLs', async () => {
  clearPodcastCache();
  for (const url of [
    'http://127.0.0.1/feed.xml',
    'http://localhost/rss',
    'http://10.0.0.5/rss.xml',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/feed.xml',
    'javascript:alert(1)'
  ]) {
    const res = await handlePodcastsRequest(
      new Request('http://localhost/api/podcasts?url=' + encodeURIComponent(url)),
      { fetch: async () => { throw new Error('must not fetch'); } }
    );
    assert.equal(res.status, 400, `Expected 400 for ${url}`);
  }
});

test('blocks redirect to private host and prevents HTTPS downgrade', async () => {
  clearPodcastCache();
  const resPrivate = await handlePodcastsRequest(
    new Request('http://localhost/api/podcasts?url=' + encodeURIComponent('https://public.example.org/rss.xml')),
    {
      fetch: async () => new Response('', {
        status: 302,
        headers: { Location: 'http://127.0.0.1:8080/internal.xml' }
      })
    }
  );
  assert.equal(resPrivate.status, 502);

  const resDowngrade = await handlePodcastsRequest(
    new Request('http://localhost/api/podcasts?url=' + encodeURIComponent('https://public.example.org/rss.xml')),
    {
      fetch: async () => new Response('', {
        status: 302,
        headers: { Location: 'http://public.example.org/rss.xml' }
      })
    }
  );
  assert.equal(resDowngrade.status, 502);
});

test('caches valid feeds and rejects malformed XML responses', async () => {
  clearPodcastCache();
  let calls = 0;
  const mockFetch = async () => {
    calls++;
    return new Response(SAMPLE_RSS, {
      status: 200,
      headers: { 'Content-Type': 'application/rss+xml' }
    });
  };
  const req = () => new Request('http://localhost/api/podcasts?url=' + encodeURIComponent('https://podcast.example.org/feed.xml'));
  const first = await handlePodcastsRequest(req(), { fetch: mockFetch });
  assert.equal(first.status, 200);
  const body = await first.json();
  assert.equal(body.podcast.episodes.length, 3);

  const second = await handlePodcastsRequest(req(), { fetch: mockFetch });
  assert.equal(second.status, 200);
  assert.equal(calls, 1);

  const badRes = await handlePodcastsRequest(
    new Request('http://localhost/api/podcasts?url=' + encodeURIComponent('https://broken.example.org/not-rss.xml')),
    { fetch: async () => new Response('<html><body>not a feed</body></html>', { status: 200 }) }
  );
  assert.equal(badRes.status, 422);
});
