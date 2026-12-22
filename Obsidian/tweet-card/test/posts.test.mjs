import assert from "node:assert/strict";
import test from "node:test";
import * as fixtures from "./fixtures.mjs";
import { once } from "node:events";
import { Worker } from "node:worker_threads";
import { createSandbox } from "../../orbit-testkit/loader.cjs";
import { cards } from "./cards.mjs";

const posts = () => createSandbox({}).source("tweet-card/src/providers/x.js");
const plain = (segments) => segments.map((s) => (s.href ? `[${s.text}](${s.href})` : s.text)).join("");

test("text keeps emoji, decodes entities and links mentions, hashtags, cashtags and URLs", () => {
  const { prunePost } = posts();
  const post = prunePost(fixtures.entities);
  assert.equal(
    plain(post.segments),
    "Ship it 🚀 & read the notes [@Sample_Dev](https://x.com/sample_dev) [#Release](https://x.com/hashtag/Release) "
      + "[#Выпуск](https://x.com/hashtag/%D0%92%D1%8B%D0%BF%D1%83%D1%81%D0%BA) [$TSLA](https://x.com/search?q=%24TSLA) "
      + "[example.com/notes?x=1](https://example.com/notes?x=1)",
  );
  assert.equal(post.url, "https://x.com/sample/status/1001");
  assert.deepEqual({ ...post.user }, {
    name: "Sample Author", handle: "sample", square: false, badge: "blue",
    avatar: "https://pbs.twimg.com/profile_images/1/sample_normal.jpg",
  });
  assert.equal(post.likes, 3105);
  assert.equal(post.replies, 461);
  assert.equal(post.media.length, 1);
  assert.equal(post.media[0].alt, "A sample chart");
});

test("replies list who they answer and drop the leading mentions", () => {
  const { prunePost } = posts();
  const post = prunePost(fixtures.reply);
  assert.deepEqual([...post.replyTo], ["alice", "bob"]);
  assert.equal(plain(post.segments), "Thanks, both!");
});

test("a link shown as a preview card leaves the text only while the preview is shown", () => {
  const { prunePost, visibleSegments } = posts();
  const post = prunePost(fixtures.linkCard);
  assert.equal(plain(visibleSegments(post.segments, { card: true })), "Release notes are out");
  assert.equal(plain(visibleSegments(post.segments, { card: false })),
    "Release notes are out [example.com/blog/release](https://example.com/blog/release)");
  assert.equal(post.card.kind, "large");
  assert.equal(post.card.href, "https://example.com/blog/release");
  assert.equal(post.card.domain, "example.com");
});

test("polls keep every choice and whether the counts are final", () => {
  const { prunePost } = posts();
  const { card } = prunePost(fixtures.poll);
  assert.equal(card.kind, "poll");
  assert.deepEqual(card.choices.map((c) => [c.label, c.votes]), [["Red", 41476], ["Blue", 57063], ["Green", 0]]);
  assert.equal(card.final, true);
});

test("quoted posts carry their own author, decoded text and media", () => {
  const { prunePost } = posts();
  const { quote } = prunePost(fixtures.quote);
  assert.equal(quote.user.badge, "gold");
  assert.equal(quote.user.square, true);
  assert.equal(plain(quote.segments), "Charts & notes inside");
  assert.equal(quote.media.length, 2);
  assert.equal(quote.quote, null, "quotes do not nest");
});

test("videos pick an MP4 at or below 2.5 Mbps; foreign media hosts are dropped", () => {
  const { prunePost } = posts();
  const { media } = prunePost(fixtures.media);
  assert.equal(media.length, 2);
  assert.equal(media[0].video, "https://video.twimg.com/vid/720x1280/v.mp4");
  assert.deepEqual([media[0].w, media[0].h], [9, 16], "aspect ratio fills missing dimensions");
  assert.equal(media[1].kind, "gif");
  assert.equal(media[1].video, "https://video.twimg.com/tweet_video/G.mp4");
});

test("long posts are flagged for Show more", () => {
  const { prunePost } = posts();
  assert.equal(prunePost(fixtures.note).note, true);
});

test("fetchPost maps X's answers to ok, gone or error", async (t) => {
  const { source, network } = cards(t);
  const { fetchPost } = source("providers/x");
  const syndication = reply => network.route("GET", url => url.hostname.includes("syndication"), reply, { times: 1 });
  const fallback = url => url.hostname === "publish.x.com";
  network.route("GET", () => true, { status: 500, text: "down" });
  network.route("GET", fallback, { status: 404 });
  network.route("GET", url => url.searchParams.get("id") === "1001", { json: fixtures.entities });
  assert.equal((await fetchPost("1001")).state, "ok");
  syndication({ status: 404, text: "<html>" });
  assert.equal((await fetchPost("1")).state, "gone");
  syndication({ json: fixtures.tombstone });
  assert.equal((await fetchPost("2")).state, "gone");
  syndication({ json: fixtures.wrapped });
  assert.equal((await fetchPost("1009")).post.id, "1009");
  syndication({ status: 429, text: "slow down" });
  assert.equal((await fetchPost("3")).state, "gone", "rate limits fall back to oEmbed");
  syndication({ json: {} });
  network.route("GET", fallback, { status: 500, text: "down" });
  await assert.rejects(fetchPost("4"), /HTTP 200/, "an empty answer with no oEmbed is an error");
});

test("post durations, counts, dates and language tags use the expected formats", () => {
  const { source } = createSandbox({});
  const { formatDuration, langAttr } = source("tweet-card/src/providers/x.js");
  const { formatTime, formatCount } = source("tweet-card/src/render.js");
  assert.equal(formatDuration(25710), "0:26");
  assert.equal(formatDuration(3725000), "1:02:05");
  assert.equal(formatCount(29873), "29.9K");
  assert.match(formatTime("2026-10-04T15:43:23.000Z"), /2026/);
  assert.equal(langAttr("zh"), "zh");
  assert.equal(langAttr("und"), null);
  assert.equal(langAttr("qme"), null);
});

test("X Articles become an article card and their link leaves the text", () => {
  const { prunePost, visibleSegments } = posts();
  const post = prunePost(fixtures.article);
  assert.equal(plain(visibleSegments(post.segments, { article: true })), "Our long read");
  assert.equal(plain(visibleSegments(post.segments, { article: false })),
    "Our long read [x.com/i/article/2100…](http://x.com/i/article/2100217797129240576)", "the link returns when articles are hidden");
  assert.deepEqual({ ...post.article }, {
    id: "2100217797129240576", title: "Introducing the Sample Institute", text: "We are on the cusp of something new.",
    image: "https://pbs.twimg.com/media/COVER.png", w: 1343, h: 537,
  });
});

test("Community Notes keep their text and link the marked range, counted either way", () => {
  const { prunePost } = posts();
  for (const pointIndices of [false, true]) {
    const note = prunePost(fixtures.communityNote(pointIndices)).communityNote;
    assert.equal(note.title, "Readers added context");
    assert.equal(note.href, "https://twitter.com/i/birdwatch/n/2107916161027555782");
    assert.equal(plain(note.segments), "Context 🔎 matters. See [x.com/sample/s…](https://t.co/notelink01) for the source.");
  }
});

test("an unavailable quoted post is shown as such", () => {
  const { prunePost } = posts();
  assert.deepEqual({ ...prunePost(fixtures.quoteGone).quote }, { unavailable: true });
});

test("an outdated edit points to the newest version", () => {
  const { prunePost } = posts();
  const post = prunePost(fixtures.staleEdit);
  assert.equal(post.edited, true);
  assert.equal(post.latest, "1015");
  assert.equal(prunePost({ ...fixtures.staleEdit, isStaleEdit: false }).latest, null);
});

test("player cards keep their image proportions and say they play video", () => {
  const { prunePost } = posts();
  const { card } = prunePost(fixtures.player);
  assert.deepEqual([card.kind, card.player, card.w, card.h], ["large", true, 1280, 720]);
  assert.equal(card.href, "https://www.youtube.com/watch?v=abc");
});

test("a quoted post's trailing permalink returns when quotes are hidden", () => {
  const { prunePost, visibleSegments } = posts();
  const post = prunePost(fixtures.quoteLink);
  assert.equal(plain(visibleSegments(post.segments, { quote: true })), "Worth a read");
  assert.equal(plain(visibleSegments(post.segments, { quote: false })),
    "Worth a read [x.com/quoted/status/1006](https://x.com/quoted/status/1006)");
});

test("Community Note links keep exact boundaries next to emoji and punctuation", () => {
  const { prunePost } = posts();
  for (const [text, link] of [
    ["这张图是合成的🤖。来源：https://example.com/report", "https://example.com/report"],
    ["Fake 🤖 (source:https://example.com/a/b)", "https://example.com/a/b"],
  ]) {
    const units = text.indexOf(link);
    const points = Array.from(text.slice(0, units)).length;
    for (const from of [units, points]) {
      const raw = fixtures.noteWith(text, from, from + link.length);
      const note = prunePost(raw).communityNote;
      const linked = note.segments.filter((segment) => segment.href).map((segment) => segment.text);
      assert.deepEqual(linked, [link], `${text} (${from === units ? "UTF-16" : "code points"})`);
      assert.equal(note.segments.map((segment) => segment.text).join(""), text);
    }
  }
});

test("quoted posts wrapped like top-level posts are unwrapped", () => {
  const { prunePost } = posts();
  const wrapped = { ...fixtures.quote, quoted_tweet: { __typename: "TweetWithVisibilityResults", tweet: fixtures.quote.quoted_tweet } };
  const { quote } = prunePost(wrapped);
  assert.equal(quote.unavailable, undefined);
  assert.equal(quote.user.handle, "quoted");
});

test("posts are normalised without Array.prototype.at, which iOS 15.0 to 15.3 lack", async (t) => {
  const worker = new Worker(new URL("./posts-before-array-at.mjs", import.meta.url), { execArgv: [] });
  t.after(() => worker.terminate());
  const [code] = await once(worker, "exit");
  assert.equal(code, 0);
});

test("X rejects invalid handles and removes direction and control characters from names, articles and Community Notes", () => {
  const { provider: xProvider, prunePost } = posts();

  assert.equal(xProvider.shortText("123", "https://x.com/alice_dev/status/123"), "X @alice_dev");
  assert.equal(xProvider.shortText("123", "https://x.com/bad..handle!/status/123"), "");

  const post = prunePost({
    id_str: "1850000000000000001",
    text: "Hello world",
    user: {
      name: "Alice\u202E\u0007Admin",
      screen_name: "invalid/handle",
      profile_image_url_https: "https://pbs.twimg.com/profile_images/1/a_normal.jpg",
    },
    article: {
      title: "Deep\u202ADive",
      preview_text: "Preview\u2066Body",
    },
    birdwatch_pivot: {
      title: "Readers\u202E context",
      subtitle: { text: "Verified note", entities: [] },
    },
  });

  assert.equal(post.user.handle, "");
  assert.equal(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(post.user.name), false);
  assert.equal(/[\u202a-\u202e\u2066-\u2069]/.test(post.article.title), false);
  assert.equal(/[\u202a-\u202e\u2066-\u2069]/.test(post.article.text), false);
  assert.equal(/[\u202a-\u202e\u2066-\u2069]/.test(post.communityNote.title), false);
});
