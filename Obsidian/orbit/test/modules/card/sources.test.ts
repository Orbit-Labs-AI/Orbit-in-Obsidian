import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { Refusal } from "../../../src/kernel/index.ts";
import {
  fetchGitHub,
  fetchWeb,
  fetchX,
  ghItem,
  ghLocalLookup,
  parseWebHead,
  prunePost,
  resolveCard,
  syndicationToken,
} from "../../../src/modules/card/sources.ts";
import type { GitHubCardData, GitHubSource, WebCardData, XCardData, XSegment } from "../../../src/contracts/card.ts";
import * as fixtures from "./fixtures.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const jsonRes = (body: unknown, status = 200, headers: Record<string, string> = {}) => ({
  status,
  headers: { "content-type": "application/json", ...headers },
  body: enc(JSON.stringify(body)),
});
const plain = (segments: readonly XSegment[]) => segments.map(s => s.href ? `[${s.text}](${s.href})` : s.text).join("");

test("a long flag in a page tag cannot stall card metadata parsing", { tags: ["card.web", "card.safe-fetch"] }, () => {
  const html = `<meta ${"z".repeat(65_000)} property="og:title" content="Still here">`;
  const start = performance.now();
  assert.equal(parseWebHead(html, "https://news.example/item").title, "Still here");
  assert.ok(performance.now() - start < 500, "attribute matching must not retry each suffix");
});

test("X post normalization keeps emoji, entities, replies, polls, quotes, videos, articles, community notes and sanitizes hostile text", { tags: ["card.x-post", "card.x-article"] }, () => {
  assert.equal(syndicationToken("2061747648764530968"), "4zx65ymnem5");

  const malformed = prunePost({ text: "Keep this", entities: { media: {}, user_mentions: false, urls: [null] } });
  assert.deepEqual(malformed.segments, [{ text: "Keep this" }]);
  const post = prunePost(fixtures.entities);
  assert.equal(
    plain(post.segments),
    "Ship it 🚀 & read the notes [@Sample_Dev](https://x.com/sample_dev) [#Release](https://x.com/hashtag/Release) "
      + "[#Выпуск](https://x.com/hashtag/%D0%92%D1%8B%D0%BF%D1%83%D1%81%D0%BA) [$TSLA](https://x.com/search?q=%24TSLA) "
      + "[example.com/notes?x=1](https://example.com/notes?x=1)",
  );
  assert.equal(post.site, "X");
  assert.equal(post.author, "@sample");
  assert.equal(post.date, "2026-10-04T15:43:23.000Z");
  assert.equal(post.picture, "https://pbs.twimg.com/media/SAMPLE1.jpg");
  assert.equal(post.icon, "https://pbs.twimg.com/profile_images/1/sample_normal.jpg");
  assert.equal(post.likes, 3105);
  assert.equal(post.replies, 461);

  const reply = prunePost(fixtures.reply);
  assert.deepEqual([...reply.replyTo], ["alice", "bob"]);
  assert.equal(plain(reply.segments), "Thanks, both!");

  const linkCard = prunePost(fixtures.linkCard);
  assert.equal(plain(linkCard.segments), "Release notes are out [example.com/blog/release](https://example.com/blog/release)");
  assert.equal(linkCard.segments.at(-1)?.shownAs, "card");
  assert.equal(linkCard.card?.kind, "large");

  const poll = prunePost(fixtures.poll);
  assert.equal(poll.card?.kind, "poll");
  if (poll.card?.kind === "poll") {
    assert.deepEqual(poll.card.choices.map(c => [c.label, c.votes]), [["Red", 41476], ["Blue", 57063], ["Green", 0]]);
    assert.equal(poll.card.final, true);
  }

  const quote = prunePost(fixtures.quote);
  assert.ok(quote.quote && !("unavailable" in quote.quote));
  if (quote.quote && !("unavailable" in quote.quote)) {
    assert.equal(quote.quote.user.badge, "gold");
    assert.equal(quote.quote.user.square, true);
    assert.equal(plain(quote.quote.segments), "Charts & notes inside");
    assert.equal(quote.quote.media.length, 2);
    assert.equal(quote.quote.quote, null);
  }
  assert.deepEqual(prunePost(fixtures.quoteGone).quote, { unavailable: true });

  const wrappedQuote = prunePost({
    ...fixtures.quote,
    quoted_tweet: { __typename: "TweetWithVisibilityResults", tweet: fixtures.quote.quoted_tweet },
  });
  assert.ok(wrappedQuote.quote && !("unavailable" in wrappedQuote.quote) && wrappedQuote.quote.user.handle === "quoted");

  const quoteLink = prunePost(fixtures.quoteLink);
  assert.equal(plain(quoteLink.segments), "Worth a read [x.com/quoted/status/1006](https://x.com/quoted/status/1006)");
  assert.equal(quoteLink.segments.at(-1)?.shownAs, "quote");

  const mediaPost = prunePost(fixtures.media);
  assert.equal(mediaPost.media.length, 2);
  assert.equal(mediaPost.media[0]?.video, "https://video.twimg.com/vid/720x1280/v.mp4");
  assert.deepEqual([mediaPost.media[0]?.w, mediaPost.media[0]?.h], [9, 16]);
  assert.equal(mediaPost.media[1]?.kind, "gif");

  assert.equal(prunePost(fixtures.note).note, true);

  const artPost = prunePost(fixtures.article);
  assert.equal(plain(artPost.segments), "Our long read [x.com/i/article/2100…](http://x.com/i/article/2100217797129240576)");
  assert.equal(artPost.segments.at(-1)?.shownAs, "article");
  assert.deepEqual(artPost.article, {
    id: "2100217797129240576",
    title: "Introducing the Sample Institute",
    text: "We are on the cusp of something new.",
    image: "https://pbs.twimg.com/media/COVER.png",
    w: 1343,
    h: 537,
  });

  for (const pointIndices of [false, true]) {
    const cn = prunePost(fixtures.communityNote(pointIndices)).communityNote;
    assert.equal(cn?.title, "Readers added context");
    assert.equal(cn?.href, "https://twitter.com/i/birdwatch/n/2107916161027555782");
    assert.equal(plain(cn?.segments ?? []), "Context 🔎 matters. See [x.com/sample/s…](https://t.co/notelink01) for the source.");
  }

  for (const [text, link] of [
    ["这张图是合成的🤖。来源：https://example.com/report", "https://example.com/report"],
    ["Fake 🤖 (source:https://example.com/a/b)", "https://example.com/a/b"],
  ] as const) {
    const units = text.indexOf(link);
    const points = Array.from(text.slice(0, units)).length;
    for (const from of [units, points]) {
      const cn = prunePost(fixtures.noteWith(text, from, from + link.length)).communityNote!;
      assert.deepEqual(cn.segments.filter(s => s.href).map(s => s.text), [link]);
      assert.equal(cn.segments.map(s => s.text).join(""), text);
    }
  }

  const stale = prunePost(fixtures.staleEdit);
  assert.equal(stale.edited, true);
  assert.equal(stale.latest, "1015");
  assert.equal(prunePost({ ...fixtures.staleEdit, isStaleEdit: false }).latest, null);

  const player = prunePost(fixtures.player);
  assert.ok(player.card && player.card.kind !== "poll" && player.card.player === true && player.card.w === 1280);

  const hostile = prunePost({
    id_str: "1850000000000000001",
    text: "Hello world",
    user: { name: "Alice\u202E\u0007Admin", screen_name: "invalid/handle", profile_image_url_https: "https://pbs.twimg.com/a.jpg" },
    article: { title: "Deep\u202ADive", preview_text: "Preview\u2066Body" },
    birdwatch_pivot: { title: "Readers\u202E context", subtitle: { text: "Verified note", entities: [] } },
  });
  assert.equal(hostile.user.handle, "");
  assert.equal(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(hostile.user.name), false);
  assert.equal(/[\u202a-\u202e\u2066-\u2069]/.test(hostile.article?.title ?? ""), false);
  assert.equal(/[\u202a-\u202e\u2066-\u2069]/.test(hostile.communityNote?.title ?? ""), false);
});

test("X fetch uses public web without headers, sends workspace language, falls back to oEmbed and shares a 15 s budget", { tags: ["card.x-fetch"] }, async t => {
  const life = new AbortController();
  t.after(() => life.abort());
  const clock = fixtures.makeFakeClock();
  const fake = fixtures.createFakeWeb();
  const ref = (id: string) => resolveCard(`https://x.com/sample/status/${id}`, false)!;

  fake.setHandler(async req => {
    assert.deepEqual(Object.keys(req).sort(), ["kind", "most", "url"]);
    assert.equal(req.kind, "page");
    const u = new URL(req.url);
    if (u.hostname === "cdn.syndication.twimg.com") {
      const id = u.searchParams.get("id");
      if (id === "1001") return jsonRes(fixtures.entities);
      if (id === "1") return { status: 404, headers: {}, body: enc("<html>") };
      if (id === "2") return jsonRes(fixtures.tombstone);
      if (id === "1009") return jsonRes(fixtures.wrapped);
      if (id === "3") return { status: 429, headers: {}, body: enc("slow down") };
      return jsonRes({});
    }
    if (u.hostname === "publish.x.com") {
      if (u.searchParams.get("url")?.includes("/3")) {
        return jsonRes({
          url: "https://x.com/sample/status/3",
          author_name: "Sample Author",
          author_url: "https://x.com/sample",
          html: '<blockquote class="twitter-tweet"><p lang="en">Hello &amp; welcome!<br>Second line <a href="https://t.co/x">pic.twitter.com/abc</a></p>&mdash; Sample (<a href="https://x.com/sample/status/3">October 4, 2026</a>)</blockquote>',
        });
      }
      return { status: 500, headers: {}, body: enc("down") };
    }
    return { status: 500, headers: {}, body: enc("unexpected") };
  });

  const okZh = await fetchX(ref("1001"), { web: fake.service, clock, signal: life.signal, language: "zh" });
  assert.equal(okZh.state, "ok");
  assert.equal(new URL(fake.requests[0]!.url).searchParams.get("lang"), "zh");

  const okEn = await fetchX(ref("1001"), { web: fake.service, clock, signal: life.signal, language: "en" });
  assert.equal(okEn.state, "ok");
  assert.equal(new URL(fake.requests[1]!.url).searchParams.get("lang"), "en");

  assert.equal((await fetchX(ref("1"), { web: fake.service, clock, signal: life.signal })).state, "gone");
  assert.equal((await fetchX(ref("2"), { web: fake.service, clock, signal: life.signal })).state, "gone");
  const wr = await fetchX(ref("1009"), { web: fake.service, clock, signal: life.signal });
  assert.equal(wr.state, "ok");
  if (wr.state === "ok") assert.equal((wr.data as XCardData).id, "1009");

  const oembed = await fetchX(ref("3"), { web: fake.service, clock, signal: life.signal });
  assert.equal(oembed.state, "ok");
  if (oembed.state === "ok") {
    assert.equal(oembed.partial, true);
    const xd = oembed.data as XCardData;
    assert.equal(xd.user.handle, "sample");
    assert.equal(xd.created, "2026-10-04");
    assert.equal(xd.segments[0]?.text, "Hello & welcome!\nSecond line");
  }

  await assert.rejects(() => fetchX(ref("4"), { web: fake.service, clock, signal: life.signal }), /syndication HTTP 200/);

  const late = Promise.withResolvers<{ status: number; headers: Record<string, string>; body: Uint8Array }>();
  fake.setHandler(async (req, signal) => {
    const u = new URL(req.url);
    if (u.hostname === "cdn.syndication.twimg.com") {
      await new Promise<void>(resolve => clock.after(14_990, resolve));
      return { status: 429, headers: {}, body: enc("slow") };
    }
    return await new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Refusal("stopped", { en: "stopped", zh: "已中止" })), { once: true });
      void late.promise.then(resolve, reject);
    });
  });

  let settled: string | null = null;
  const p = fetchX(ref("5"), { web: fake.service, clock, signal: life.signal }).then(
    () => { settled = "ok"; },
    err => { settled = String(err); },
  );
  await clock.advance(14_990);
  assert.equal(settled, null);
  await clock.advance(10);
  await p;
  assert.notEqual(settled, null);
  assert.notEqual(settled, "ok");
  late.resolve({ status: 404, headers: {}, body: enc("") });
});

test("GitHub fetch uses public web without headers, preserves issue description, enforces rate limits and separates private repos", { tags: ["card.github", "card.github-private"] }, async t => {
  const life = new AbortController();
  t.after(() => life.abort());
  const clock = fixtures.makeFakeClock();
  const fake = fixtures.createFakeWeb();
  const rateLimits = new WeakMap<object, { until: number }>();
  const scopeKey = {};

  fake.setHandler(async req => {
    assert.deepEqual(Object.keys(req).sort(), ["kind", "most", "url"]);
    assert.equal(new URL(req.url).hostname, "api.github.com");
    if (req.url === "https://api.github.com/repos/Orbit-Labs-AI/orbit-tools") {
      return jsonRes({
        full_name: "Orbit-Labs-AI/orbit-tools",
        description: "Orbit Obsidian plugins",
        stargazers_count: 42,
        language: "TypeScript",
        updated_at: "2026-11-14T10:00:00Z",
        owner: { login: "Orbit-Labs-AI" },
      });
    }
    if (req.url === "https://api.github.com/repos/private-org/secret-repo") return jsonRes({ message: "Not Found" }, 404);
    if (req.url === "https://api.github.com/repos/rate/limited") return jsonRes({ message: "API rate limit exceeded" }, 403);
    if (req.url === "https://api.github.com/repos/Orbit-Labs-AI/orbit-tools/issues/8") {
      return jsonRes({
        title: "Public Issue 8",
        body: "deadline",
        number: 8,
        state: "open",
        user: { login: "bob" },
        updated_at: "2026-11-14T10:00:00Z",
      });
    }
    return jsonRes({ message: "Server Error" }, 500);
  });

  const repoRef = resolveCard("https://github.com/Orbit-Labs-AI/orbit-tools", true)!;
  const pub = await fetchGitHub(repoRef, { web: fake.service, clock, signal: life.signal, rateLimits, scopeKey });
  assert.equal(pub.state, "ok");
  assert.equal(pub.public, true);
  if (pub.state === "ok") {
    const gd = pub.data as GitHubCardData;
    assert.equal(gd.stars, 42);
    assert.equal(gd.site, "GitHub · Orbit-Labs-AI/orbit-tools");
  }

  const issueRef = resolveCard("https://github.com/Orbit-Labs-AI/orbit-tools/issues/8", true)!;
  const issueRes = await fetchGitHub(issueRef, { web: fake.service, clock, signal: life.signal, rateLimits, scopeKey });
  assert.equal(issueRes.state, "ok");
  if (issueRes.state === "ok") {
    assert.equal(issueRes.data.description, "deadline");
    assert.equal((issueRes.data as GitHubCardData).itemKind, "issue");
  }

  const fromLookup = ghItem(
    { kind: "issue", owner: "Book", repo: "Test", number: 7 },
    { repo: "Book/Test", itemKind: "issue", number: 7, title: "Late", description: "deadline", state: "open", handle: "Author", updatedAt: "2024-02-13" },
    false,
  );
  assert.equal(fromLookup.description, "deadline");
  assert.equal(fromLookup.author, "Author");
  assert.equal(fromLookup.date, "2024-02-13");

  const disconnected: GitHubSource = { connected: () => false, lookup: () => null, fetchCard: async () => null };
  const secretRef = resolveCard("https://github.com/private-org/secret-repo", true)!;
  assert.equal((await fetchGitHub(secretRef, { web: fake.service, clock, signal: life.signal, githubSource: disconnected, rateLimits, scopeKey })).state, "connect");
  const rateRef = resolveCard("https://github.com/rate/limited", true)!;
  assert.equal((await fetchGitHub(rateRef, { web: fake.service, clock, signal: life.signal, githubSource: disconnected, rateLimits, scopeKey })).state, "connect");
  await assert.rejects(() => fetchGitHub(rateRef, { web: fake.service, clock, signal: life.signal, rateLimits, scopeKey }), /HTTP 403/);

  const calls: { url: string; opts?: unknown }[] = [];
  const fetchedAt = clock.now();
  const connected: GitHubSource = {
    connected: () => true,
    lookup: url => url.endsWith("/pull/42")
      ? { kind: "pull", repo: "Orbit-Labs-AI/orbit-tools", number: 42, title: "Merged PR", state: "closed", merged: true, author: "alice", fetchedAt }
      : null,
    fetchCard: async (url, opts) => {
      calls.push({ url, opts });
      if (url.endsWith("/issues/9")) return { state: "gone", status: 404 };
      if (url.endsWith("/issues/8")) return { state: "mismatch" };
      return { repo: "Orbit-Labs-AI/orbit-tools", kind: "issue", number: 7, title: "Private fix", body: "internal detail", state: "open", author: "alice" };
    },
  };

  const prRef = resolveCard("https://github.com/Orbit-Labs-AI/orbit-tools/pull/42", true)!;
  const local = ghLocalLookup(prRef, connected, clock.now());
  assert.equal(local?.state, "ok");
  assert.equal(local?.stale, false);
  if (local?.state === "ok") assert.equal((local.data as GitHubCardData).state, "merged");
  clock.shiftWallClock(-3_600_000);
  const shifted = ghLocalLookup(prRef, connected, clock.now());
  assert.equal(shifted?.state === "ok" && shifted.stale, true);

  const privIssue = resolveCard("https://github.com/Orbit-Labs-AI/orbit-tools/issues/7", true)!;
  const privRes = await fetchGitHub(privIssue, { web: fake.service, clock, signal: life.signal, githubSource: connected, force: true, rateLimits, scopeKey });
  assert.equal(privRes.state, "ok");
  assert.equal(privRes.public, undefined);
  if (privRes.state === "ok") assert.equal(privRes.data.description, "internal detail");
  assert.deepEqual(calls[0]?.opts, { force: true, status: true });

  const goneIssue = resolveCard("https://github.com/Orbit-Labs-AI/orbit-tools/issues/9", true)!;
  assert.equal((await fetchGitHub(goneIssue, { web: fake.service, clock, signal: life.signal, githubSource: connected, rateLimits, scopeKey })).state, "gone");

  const mismatchIssue = resolveCard("https://github.com/Orbit-Labs-AI/orbit-tools/issues/8", true)!;
  const mmRes = await fetchGitHub(mismatchIssue, { web: fake.service, clock, signal: life.signal, githubSource: connected, rateLimits, scopeKey });
  assert.equal(mmRes.state, "ok");
  assert.equal(mmRes.public, true);
  if (mmRes.state === "ok") assert.equal(mmRes.data.author, "bob");
});

test("web page parsing extracts metadata, handles BOM/GB2312/hostile boundaries, maps web refusals and bounds canonical IDs", { tags: ["card.web", "card.refused-reason", "card.safe-fetch"] }, async t => {
  const life = new AbortController();
  t.after(() => life.abort());
  const fake = fixtures.createFakeWeb();

  const longUrl = `https://example.com/${"a".repeat(3_900)}`;
  const longRef = resolveCard(longUrl, true);
  assert.ok(longRef);
  assert.ok(longRef.id.startsWith("web:"));
  assert.ok(longRef.id.length <= 64);
  assert.equal(longRef.url, longUrl);
  assert.equal(resolveCard(`https://example.com/${"a".repeat(4_001)}`, true), null);

  const html = [
    "<!doctype html><html><head>",
    '<meta property="og:site_name" content="Example&#x20;News\u202E">',
    '<meta property="OG:TITLE" content="">',
    '<meta name="TWITTER:TITLE" content="Hello &amp; <b>World</b>">',
    '<meta property="og:description" content="Summary text">',
    '<meta property="og:image" content="/covers/hero.jpg">',
    '<meta name="author" content="Ada Lovelace">',
    '<meta property="article:published_time" content="2026-12-01T08:00:00Z">',
    '<link rel="icon" href="/favicon.ico">',
    '</head><body><meta property="og:title" content="Body Poison"></body></html>',
  ].join("");

  const parsed = parseWebHead(html, "https://example.com/posts/1");
  assert.equal(parsed.site, "Example News");
  assert.equal(parsed.title, "Hello & <b>World</b>");
  assert.equal(parsed.description, "Summary text");
  assert.equal(parsed.picture, "https://example.com/covers/hero.jpg");
  assert.equal(parsed.icon, "https://example.com/favicon.ico");
  assert.equal(parsed.author, "Ada Lovelace");
  assert.equal(parsed.date, "2026-12-01T08:00:00Z");

  const hostileMedia = parseWebHead(
    '<head><meta property="og:image" content="javascript:alert(1)"><link rel="icon" href="data:image/png;base64,abc"><title>Safe</title></head>',
    "https://example.com/p",
  );
  assert.equal(hostileMedia.picture, "");
  assert.equal(hostileMedia.icon, "");
  assert.equal(hostileMedia.title, "Safe");

  const hostileBoundaries = [
    "<!-- <body> -->",
    "<title>Why <body> matters</title>",
    '<base data-tip = "> </head>">',
    "<style>p::after {content: '<body>'}</style>",
    "<script>let s = '</head>'</script>",
    "<meta name='description' content='It's here'>",
    '<meta name="description" content="A 27" screen">',
    '<link rel="stylesheet" href="a.css"">',
    "<meta name=author content=O'Brien>",
    '<link href=page?a="x>',
    "<!-->", "<!--->", "<!-- x --!>", "<!--!> <body> -->",
  ];
  for (const tag of hostileBoundaries) {
    const page = `<head>${tag}<meta property="og:title" content="Wanted"></head><body><meta property="og:title" content="Not wanted"></body>`;
    fake.setHandler(async req => {
      assert.equal(req.kind, "head");
      assert.equal(req.most, 512 * 1024);
      return { status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: enc(page) };
    });
    const ref = resolveCard("https://example.com/report", true)!;
    const res = await fetchWeb(ref, { web: fake.service, signal: life.signal });
    assert.equal(res.state, "ok", tag);
    if (res.state === "ok") assert.equal(res.data.title, "Wanted", tag);
  }

  const bomHtml = "\uFEFF<head><title>测试</title></head>";
  const utf16le = Buffer.from(bomHtml, "utf16le");
  const utf16be = Buffer.from(bomHtml, "utf16le").swap16();
  for (const body of [Buffer.from(bomHtml), utf16le, utf16be]) {
    fake.setHandler(async () => ({
      status: 200,
      headers: { "content-type": "text/html; charset=windows-1252" },
      body: new Uint8Array(body),
    }));
    const res = await fetchWeb(resolveCard("https://example.com/bom", true)!, { web: fake.service, signal: life.signal });
    assert.equal(res.state, "ok");
    if (res.state === "ok") assert.equal(res.data.title, "测试");
  }

  const gbHead = "<head><script>" + "x".repeat(2000) + '</script><meta charset="gb2312"><title>';
  const gbBody = Buffer.concat([Buffer.from(gbHead), Buffer.from("b2e2cad4", "hex"), Buffer.from("</title></head>")]);
  fake.setHandler(async () => ({ status: 200, headers: { "content-type": "text/html" }, body: new Uint8Array(gbBody) }));
  const gbRes = await fetchWeb(resolveCard("https://example.com/gb", true)!, { web: fake.service, signal: life.signal });
  assert.equal(gbRes.state, "ok");
  if (gbRes.state === "ok") assert.equal(gbRes.data.title, "测试");

  fake.setHandler(async () => ({ status: 200, headers: { "content-type": "application/pdf" }, body: enc("%PDF-1.7") }));
  const nonHtml = await fetchWeb(resolveCard("https://example.com/doc.pdf", true)!, { web: fake.service, signal: life.signal });
  assert.equal(nonHtml.state, "ok");
  if (nonHtml.state === "ok") assert.equal((nonHtml.data as WebCardData).title, "");

  fake.requests.length = 0;
  const badUrl = await fetchWeb({ id: "web:bad", provider: "web", key: "http://example.com/p", url: "http://example.com/p" }, { web: fake.service, signal: life.signal });
  assert.equal(badUrl.state, "refused");
  if (badUrl.state === "refused") assert.equal(badUrl.reason, "blocked-url");
  assert.equal(fake.requests.length, 0);

  for (const [code, expectedState, expectedReason] of [
    ["blocked-address", "refused", "blocked-address"],
    ["blocked-redirect", "refused", "blocked-redirect"],
    ["refused", "refused", "blocked-address"],
    ["off", "offline", undefined],
  ] as const) {
    fake.setHandler(async () => { throw new Refusal(code, { en: code, zh: code }); });
    const res = await fetchWeb(resolveCard("https://example.com/proxy", true)!, { web: fake.service, signal: life.signal });
    assert.equal(res.state, expectedState, code);
    if (res.state === "refused") assert.equal(res.reason, expectedReason, code);
  }
});
