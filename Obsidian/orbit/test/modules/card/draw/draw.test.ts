import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { GitHubCardData, WebCardData, XCardData } from "../../../../src/contracts/card.ts";
import { prunePost } from "../../../../src/modules/card/sources.ts";
import { picturesOf } from "../../../../src/modules/card/draw/media.ts";
import { visibleSegments } from "../../../../src/modules/card/draw/post.ts";
import { formatCount, formatDate, formatDuration, formatNumber, httpsUrl, langAttr, safePictureSrc, videoUrl } from "../../../../src/modules/card/draw/when.ts";
import { problemMessage, WORDS } from "../../../../src/modules/card/draw/words.ts";
import * as fixtures from "../fixtures.ts";

describe("card draw helpers, pictures, language and refusal words", () => {
  test("picturesOf orders unique https images for X, Web and GitHub cards and drops unsafe URLs", { tags: ["card.x-post", "card.x-article", "card.web", "card.github"] }, () => {
    const quoted = prunePost(fixtures.quote);
    const articlePost = prunePost(fixtures.article);
    const pollPost = prunePost(fixtures.poll);
    const rich: XCardData = {
      ...quoted,
      article: articlePost.article,
      card: {
        kind: "poll",
        final: true,
        choices: [
          { label: "A", votes: 10, image: "https://pbs.twimg.com/poll/a.jpg" },
          { label: "B", votes: 5, image: "http://192.168.1.1/bad.jpg" },
          ...pollPost.card && pollPost.card.kind === "poll" ? pollPost.card.choices : [],
        ],
      },
      media: [
        { kind: "photo", src: "https://pbs.twimg.com/media/MAIN1.jpg", href: null, alt: "", w: 800, h: 600 },
        { kind: "photo", src: "https://pbs.twimg.com/media/MAIN1.jpg", href: null, alt: "dup", w: 800, h: 600 },
        { kind: "photo", src: "javascript:alert(1)", href: null, alt: "", w: 100, h: 100 },
      ],
    };
    assert.deepEqual(picturesOf(rich), [
      "https://pbs.twimg.com/profile_images/1/sample_normal.jpg",
      "https://pbs.twimg.com/media/MAIN1.jpg",
      "https://pbs.twimg.com/poll/a.jpg",
      "https://pbs.twimg.com/media/COVER.png",
      "https://pbs.twimg.com/media/Q1.jpg",
      "https://pbs.twimg.com/media/Q2.jpg",
    ]);

    const web: WebCardData = {
      kind: "web",
      v: 1,
      url: "https://example.org/whales",
      site: "Example",
      title: "Whales",
      description: "Sleep",
      picture: "https://example.org/cover.jpg",
      icon: "https://example.org/favicon.png",
      author: "Ada",
      date: "2026-12-11",
    };
    assert.deepEqual(picturesOf(web), [
      "https://example.org/cover.jpg",
      "https://example.org/favicon.png",
    ]);

    const unsafeWeb: WebCardData = { ...web, picture: "http://example.org/cover.jpg", icon: "data:image/png;base64,AA==" };
    assert.deepEqual(picturesOf(unsafeWeb), []);

    const gh: GitHubCardData = {
      kind: "github",
      v: 1,
      itemKind: "repo",
      repo: "Orbit-Labs-AI/orbit",
      url: "https://github.com/Orbit-Labs-AI/orbit",
      site: "GitHub · Orbit-Labs-AI/orbit",
      title: "Orbit-Labs-AI/orbit",
      description: "Unified plugin",
      picture: "",
      icon: "",
      author: "Orbit-Labs-AI",
      date: "2026-12-11",
    };
    assert.deepEqual(picturesOf(gh), []);
  });

  test("visibleSegments hides trailing attachment links only while that attachment is shown", { tags: ["card.x-post", "card.x-article"] }, () => {
    const plain = (segs: readonly { text: string; href?: string }[]) => segs.map(s => (s.href ? `[${s.text}](${s.href})` : s.text)).join("");

    const linkPost = prunePost(fixtures.linkCard);
    assert.equal(plain(visibleSegments(linkPost.segments, { card: true })), "Release notes are out");
    assert.equal(
      plain(visibleSegments(linkPost.segments, { card: false })),
      "Release notes are out [example.com/blog/release](https://example.com/blog/release)",
    );

    const quotePost = prunePost(fixtures.quoteLink);
    assert.equal(plain(visibleSegments(quotePost.segments, { quote: true })), "Worth a read");
    assert.equal(
      plain(visibleSegments(quotePost.segments, { quote: false })),
      "Worth a read [x.com/quoted/status/1006](https://x.com/quoted/status/1006)",
    );

    const artPost = prunePost(fixtures.article);
    assert.equal(plain(visibleSegments(artPost.segments, { article: true })), "Our long read");
    assert.equal(
      plain(visibleSegments(artPost.segments, { article: false })),
      "Our long read [x.com/i/article/2100…](http://x.com/i/article/2100217797129240576)",
    );
  });

  test("httpsUrl, videoUrl and safePictureSrc block non-https links, foreign video hosts and raw remote img sources", { tags: ["card.x-post", "card.web"] }, () => {
    assert.equal(httpsUrl("https://example.org/a?b=1"), "https://example.org/a?b=1");
    assert.equal(httpsUrl("http://example.org/a"), null);
    assert.equal(httpsUrl("javascript:alert(1)"), null);
    assert.equal(httpsUrl("data:text/html,<script>alert(1)</script>"), null);
    assert.equal(httpsUrl("obsidian://open?vault=x"), null);
    assert.equal(httpsUrl("https://user:pass@example.org/"), null);

    assert.equal(videoUrl("https://video.twimg.com/vid/720x1280/v.mp4"), "https://video.twimg.com/vid/720x1280/v.mp4");
    assert.equal(videoUrl("http://video.twimg.com/vid/v.mp4"), null);
    assert.equal(videoUrl("https://evil.example/v.mp4"), null);
    assert.equal(videoUrl("https://video.twimg.com:8443/v.mp4"), null);

    assert.equal(safePictureSrc("blob:app://obsidian.md/1234"), "blob:app://obsidian.md/1234");
    assert.equal(safePictureSrc("data:image/png;base64,iVBORw0KGgo="), "data:image/png;base64,iVBORw0KGgo=");
    assert.equal(safePictureSrc("https://pbs.twimg.com/media/1.jpg"), null);
    assert.equal(safePictureSrc("http://127.0.0.1/x.png"), null);
    assert.equal(safePictureSrc("javascript:alert(1)"), null);
    assert.equal(safePictureSrc("data:text/html,hi"), null);
  });

  test("durations, counts, dates and language tags follow Orbit language and dateFormat", { tags: ["card.x-post", "card.language"] }, () => {
    assert.equal(formatDuration(44033), "0:44");
    assert.equal(formatDuration(3909000), "1:05:09");
    assert.equal(formatDuration(0), "0:00");

    assert.equal(formatNumber(41476, "en"), "41,476");
    assert.match(formatCount(3105, "en"), /3.1K/i);
    assert.ok(formatCount(31050, "zh").length > 0);

    const dtEn = formatDate("2026-10-04T15:43:23.000Z", "datetime", "en");
    const dayEn = formatDate("2026-10-04T15:43:23.000Z", "date", "en");
    const dtZh = formatDate("2026-10-04T15:43:23.000Z", "datetime", "zh");
    const dayZh = formatDate("2026-10-04T15:43:23.000Z", "date", "zh");
    assert.notEqual(dtEn, dayEn);
    assert.notEqual(dtZh, dayZh);
    assert.notEqual(dayZh, dayEn);
    assert.equal(formatDate("2024-02-13", "date", "zh"), "2024年2月13日");
    assert.match(dayZh, /10月[45]日$/);
    assert.equal(formatDate("2024-02-13", "date", "en"), "13 Feb 2024");
    assert.match(formatDate("2024-02-13", "datetime", "en"), /2024/);
    assert.equal(formatDate("not-a-date", "datetime", "en"), "");

    assert.equal(langAttr("en"), "en");
    assert.equal(langAttr("zh-Hans"), "zh-Hans");
    assert.equal(langAttr("und"), null);
    assert.equal(langAttr("zxx"), null);
    assert.equal(langAttr("qme"), null);
    assert.equal(langAttr("bad lang"), null);
  });

  test("every problem and refusal reason has plain bilingual guidance explaining what happened and what to do", { tags: ["card.refused-reason", "card.language"] }, () => {
    const reasons = ["gone", "connect", "offline", "error", "blocked-url", "blocked-address", "blocked-redirect", "excluded-note"] as const;
    const seenEn = new Set<string>();
    const seenZh = new Set<string>();
    for (const why of reasons) {
      const [zh, en] = problemMessage(why, { provider: "web", canConnect: true });
      assert.ok(/\p{Script=Han}/u.test(zh), `${why} zh missing Han: ${zh}`);
      assert.ok(en.trim().length > 20 && !/\p{Script=Han}/u.test(en), `${why} en invalid: ${en}`);
      seenZh.add(zh);
      seenEn.add(en);
    }
    assert.equal(seenZh.size, reasons.length);
    assert.equal(seenEn.size, reasons.length);

    const [zhMob, enMob] = problemMessage("connect", { provider: "github", canConnect: false });
    const [zhDesk, enDesk] = problemMessage("connect", { provider: "github", canConnect: true });
    assert.notEqual(zhMob, zhDesk);
    assert.notEqual(enMob, enDesk);
    assert.match(enMob, /computer/i);
    assert.match(zhMob, /电脑/);

    const [zhGoneX, enGoneX] = problemMessage("gone", { provider: "x", canConnect: false });
    const [zhGoneWeb, enGoneWeb] = problemMessage("gone", { provider: "web", canConnect: false });
    assert.notEqual(zhGoneX, zhGoneWeb);
    assert.notEqual(enGoneX, enGoneWeb);

    for (const [key, pair] of Object.entries(WORDS)) {
      if (key === "gif" || key === "ghIssue" || key === "ghPull") continue;
      assert.ok(/\p{Script=Han}/u.test(pair[0]), `WORDS.${key}[0] missing Han: ${pair[0]}`);
      assert.ok(pair[1].trim().length > 0 && !/\p{Script=Han}/u.test(pair[1]), `WORDS.${key}[1] invalid: ${pair[1]}`);
    }
  });
});
