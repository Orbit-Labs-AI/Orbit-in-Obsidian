import assert from "node:assert/strict";
import test from "node:test";
import * as fixtures from "./fixtures.mjs";
import { loadPlugin, network, response } from "./load-plugin.mjs";

const { prunePost, visibleSegments, fetchPost, formatDuration, formatTime, formatCount, langAttr } = loadPlugin([
  "prunePost", "visibleSegments", "fetchPost", "formatDuration", "formatTime", "formatCount", "langAttr",
]);

const plain = (segments) => segments.map((s) => (s.href ? `[${s.text}](${s.href})` : s.text)).join("");

test("text keeps emoji, decodes entities and links mentions, hashtags, cashtags and URLs", () => {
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
  const post = prunePost(fixtures.reply);
  assert.deepEqual([...post.replyTo], ["alice", "bob"]);
  assert.equal(plain(post.segments), "Thanks, both!");
});

test("a link shown as a preview card leaves the text only while the preview is shown", () => {
  const post = prunePost(fixtures.linkCard);
  assert.equal(plain(visibleSegments(post.segments, { card: true })), "Release notes are out");
  assert.equal(plain(visibleSegments(post.segments, { card: false })),
    "Release notes are out [example.com/blog/release](https://example.com/blog/release)");
  assert.equal(post.card.kind, "large");
  assert.equal(post.card.href, "https://example.com/blog/release");
  assert.equal(post.card.domain, "example.com");
});

test("polls keep every choice and whether the counts are final", () => {
  const { card } = prunePost(fixtures.poll);
  assert.equal(card.kind, "poll");
  assert.deepEqual(card.choices.map((c) => [c.label, c.votes]), [["Red", 41476], ["Blue", 57063], ["Green", 0]]);
  assert.equal(card.final, true);
});

test("quoted posts carry their own author, decoded text and media", () => {
  const { quote } = prunePost(fixtures.quote);
  assert.equal(quote.user.badge, "gold");
  assert.equal(quote.user.square, true);
  assert.equal(plain(quote.segments), "Charts & notes inside");
  assert.equal(quote.media.length, 2);
  assert.equal(quote.quote, null, "quotes do not nest");
});

test("videos pick an MP4 at or below 2.5 Mbps; foreign media hosts are dropped", () => {
  const { media } = prunePost(fixtures.media);
  assert.equal(media.length, 2);
  assert.equal(media[0].video, "https://video.twimg.com/vid/720x1280/v.mp4");
  assert.deepEqual([media[0].w, media[0].h], [9, 16], "aspect ratio fills missing dimensions");
  assert.equal(media[1].kind, "gif");
  assert.equal(media[1].video, "https://video.twimg.com/tweet_video/G.mp4");
});

test("long posts are flagged for Show more", () => {
  assert.equal(prunePost(fixtures.note).note, true);
});

test("fetchPost maps X's answers to ok, gone or error", async () => {
  const route = (map) => async ({ url }) => {
    for (const [needle, value] of map) if (url.includes(needle)) return value;
    return response(500, "down");
  };
  network.handler = route([["id=1001", response(200, fixtures.entities)], ["publish.x.com", response(404, "")]]);
  assert.equal((await fetchPost("1001")).state, "ok");
  network.handler = route([["syndication", response(404, "<html>")]]);
  assert.equal((await fetchPost("1")).state, "gone");
  network.handler = route([["syndication", response(200, fixtures.tombstone)]]);
  assert.equal((await fetchPost("2")).state, "gone");
  network.handler = route([["syndication", response(200, fixtures.wrapped)]]);
  assert.equal((await fetchPost("1009")).post.id, "1009");
  network.handler = route([["syndication", response(429, "slow down")], ["publish.x.com", response(404, "")]]);
  assert.equal((await fetchPost("3")).state, "gone", "rate limits fall back to oEmbed");
  network.handler = route([["syndication", response(200, {})]]);
  await assert.rejects(fetchPost("4"), /HTTP 200/, "an empty answer with no oEmbed is an error");
});

test("formatting helpers", () => {
  assert.equal(formatDuration(25710), "0:26");
  assert.equal(formatDuration(3725000), "1:02:05");
  assert.equal(formatCount(29873), "29.9K");
  assert.match(formatTime("2026-10-04T15:43:23.000Z"), /2026/);
  assert.equal(langAttr("zh"), "zh");
  assert.equal(langAttr("und"), null);
  assert.equal(langAttr("qme"), null);
});

test("X Articles become an article card and their link leaves the text", () => {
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
  for (const pointIndices of [false, true]) {
    const note = prunePost(fixtures.communityNote(pointIndices)).communityNote;
    assert.equal(note.title, "Readers added context");
    assert.equal(note.href, "https://twitter.com/i/birdwatch/n/2107916161027555782");
    assert.equal(plain(note.segments), "Context 🔎 matters. See [x.com/sample/s…](https://t.co/notelink01) for the source.");
  }
});

test("an unavailable quoted post is shown as such", () => {
  assert.deepEqual({ ...prunePost(fixtures.quoteGone).quote }, { unavailable: true });
});

test("an outdated edit points to the newest version", () => {
  const post = prunePost(fixtures.staleEdit);
  assert.equal(post.edited, true);
  assert.equal(post.latest, "1015");
  assert.equal(prunePost({ ...fixtures.staleEdit, isStaleEdit: false }).latest, null);
});

test("player cards keep their image proportions and say they play video", () => {
  const { card } = prunePost(fixtures.player);
  assert.deepEqual([card.kind, card.player, card.w, card.h], ["large", true, 1280, 720]);
  assert.equal(card.href, "https://www.youtube.com/watch?v=abc");
});

test("a quoted post's trailing permalink returns when quotes are hidden", () => {
  const post = prunePost(fixtures.quoteLink);
  assert.equal(plain(visibleSegments(post.segments, { quote: true })), "Worth a read");
  assert.equal(plain(visibleSegments(post.segments, { quote: false })),
    "Worth a read [x.com/quoted/status/1006](https://x.com/quoted/status/1006)");
});

test("Community Note links keep exact boundaries next to emoji and punctuation", () => {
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
  const wrapped = { ...fixtures.quote, quoted_tweet: { __typename: "TweetWithVisibilityResults", tweet: fixtures.quote.quoted_tweet } };
  const { quote } = prunePost(wrapped);
  assert.equal(quote.unavailable, undefined);
  assert.equal(quote.user.handle, "quoted");
});

test("posts are normalised without Array.prototype.at, which iOS 15.0 to 15.3 lack", () => {
  const at = Object.getOwnPropertyDescriptor(Array.prototype, "at");
  delete Array.prototype.at;
  try {
    const posts = [fixtures.entities, fixtures.reply, fixtures.linkCard, fixtures.poll, fixtures.quote, fixtures.media, fixtures.article, fixtures.player, fixtures.quoteLink, fixtures.wrapped];
    for (const post of posts) assert.ok(prunePost(post));
    assert.deepEqual(visibleSegments([], {}), []);
  } finally {
    Object.defineProperty(Array.prototype, "at", at);
  }
});
