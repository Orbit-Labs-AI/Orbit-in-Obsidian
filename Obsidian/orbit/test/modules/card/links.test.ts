import assert from "node:assert/strict";
import { test } from "node:test";
import {
  escapeLabel,
  fetchable,
  findCardLinks,
  formatPastedUrl,
  insideBlock,
  isSafeExternalUrl,
  matchLinkLine,
  parseLinkLine,
  postIdOf,
  resizeLink,
  safeUrl,
  shortText,
  shouldSkipPath,
  splitWidth,
  strictHttpsHost,
  switchLink,
} from "../../../src/modules/card/links.ts";

const apply = (text: string, change: { from: number; to: number; insert: string } | null) =>
  change ? text.slice(0, change.from) + change.insert + text.slice(change.to) : null;

test("post links on X, Twitter and embed mirrors yield the post ID and reject look-alikes", { tags: ["card.link-rule"] }, () => {
  const valid: Record<string, string> = {
    "https://x.com/sample/status/2061747648764530968": "2061747648764530968",
    "https://twitter.com/jack/status/20": "20",
    "http://www.twitter.com/jack/statuses/20": "20",
    "https://mobile.x.com/i/web/status/2107041207159595268": "2107041207159595268",
    "https://x.com/i/status/1924875946374361261": "1924875946374361261",
    "https://x.com/sample/status/2105796949571969079/video/1": "2105796949571969079",
    "https://x.com/sample/status/2106822318479839280?s=20&t=abc": "2106822318479839280",
    "https://fxtwitter.com/a/status/123": "123",
    "https://vxtwitter.com/a/status/123#m": "123",
    "https://fixupx.com/a/status/123/photo/1": "123",
    "https://X.COM/User_1/Status/5": "5",
    "https://twitter.com/#!/jack/status/20": "20",
  };
  for (const [url, id] of Object.entries(valid)) assert.equal(postIdOf(url), id, url);

  for (const url of [
    "https://evilx.com/a/status/20",
    "https://x.com.evil.com/a/status/20",
    "https://nottwitter.com/a/status/20",
    "https://x.com/a/status/",
    "https://x.com/a/status/１２３",
    "https://x.com/a/likes",
    "ftp://x.com/a/status/1",
    "https://x.com/a/status/20.",
    "https://x.com/a/status/20 extra",
    "https://x.com/a/b/status/1",
    "https://x.com/a/status/123abc",
  ]) {
    assert.equal(postIdOf(url), null, url);
  }
});

test("a line becomes a card only when the link stands alone and respects card, nocard and namedLinks", { tags: ["card.link-rule"] }, () => {
  const cases: readonly [string, number, number][] = [
    ["https://x.com/a/status/1", 0, 24],
    ["  https://x.com/a/status/1  ", 2, 26],
    ["- https://x.com/a/status/1", 2, 26],
    ["\t- https://x.com/a/status/1", 3, 27],
    ["  * [ ] https://x.com/a/status/1", 8, 32],
    ["12. https://x.com/a/status/1", 4, 28],
    ["> > https://x.com/a/status/1", 4, 28],
    ["> - [x] https://x.com/a/status/1", 8, 32],
    ["<https://x.com/a/status/1>", 0, 26],
  ];
  for (const [line, start, end] of cases) {
    const match = matchLinkLine(line, false);
    assert.ok(match, line);
    assert.deepEqual({ id: match.id, start: match.start, end: match.end }, { id: "1", start, end }, line);
  }
  for (const line of [
    "see https://x.com/a/status/1",
    "https://x.com/a/status/1 nice",
    "[text](https://x.com/a/status/1)",
    '[text](https://x.com/a/status/1 "nocard")',
    "<https://x.com/a/status/1",
    "https://x.com/a/status/1>",
    "![](https://x.com/a/status/1)",
    "# https://x.com/a/status/1",
    "`https://x.com/a/status/1`",
    "https://example.com/status/1",
  ]) {
    assert.equal(matchLinkLine(line, false), null, line);
  }
  assert.ok(matchLinkLine("[text](https://x.com/a/status/1)", true));
  assert.equal(matchLinkLine('[text](https://x.com/a/status/1 "nocard")', true), null);
  assert.ok(matchLinkLine('[Guide](https://example.com/guide "card")', false));
});

test("width syntax, escaping, balanced brackets/parens, resizeLink and switchLink preserve exact Markdown", { tags: ["card.width", "card.link-rule"] }, () => {
  const line = '- [acme/widgets#3|480](https://github.com/acme/widgets/issues/3 "card")';
  const match = matchLinkLine(line, false);
  assert.ok(match);
  assert.deepEqual({ name: match.name, width: match.width, title: match.title }, { name: "acme/widgets#3", width: 480, title: "card" });

  for (const [label, width] of [
    ["a|480", 480], ["|480", 480], ["a\\|480", null], ["a\\\\|480", 480],
    ["a|5", null], ["a|48000", null], ["Q3 | 2026", null], ["a|480 ", null],
  ] as const) {
    assert.equal(splitWidth(label).width, width, label);
  }
  assert.equal(parseLinkLine("https://x.com/a/status/1")?.width, null);
  assert.equal(splitWidth(escapeLabel("example.com · a|480")).width, null);

  const nested = parseLinkLine('[feat: [v2] parse (test)](https://en.wikipedia.org/wiki/C_(programming_language) "Wiki")');
  assert.equal(nested?.url, "https://en.wikipedia.org/wiki/C_(programming_language)");
  assert.equal(nested?.label, "feat: [v2] parse (test)");

  const card = '[acme/widgets#3](https://github.com/acme/widgets/issues/3 "card")';
  assert.equal(apply(card, resizeLink(card, 360, shortText)), '[acme/widgets#3|360](https://github.com/acme/widgets/issues/3 "card")');
  const sized = "> - [Guide|360](<https://example.com/a(b)> 'card')";
  assert.equal(apply(sized, resizeLink(sized, 520, shortText)), "> - [Guide|520](<https://example.com/a(b)> 'card')");
  assert.equal(apply(sized, resizeLink(sized, null, shortText)), "> - [Guide](<https://example.com/a(b)> 'card')");
  const bare = "  https://x.com/sample/status/2061747648764530968";
  assert.equal(apply(bare, resizeLink(bare, 420, shortText)), '  [X @sample|420](https://x.com/sample/status/2061747648764530968 "card")');
  assert.equal(resizeLink("see https://x.com/a/status/1", 400, shortText), null);

  const sizedCard = '[acme/widgets#3|480](https://github.com/acme/widgets/issues/3 "card")';
  assert.equal(apply(sizedCard, switchLink(sizedCard, false, false, shortText)), "[acme/widgets#3](https://github.com/acme/widgets/issues/3)");
  const plain = "[acme/widgets#3|480](https://github.com/acme/widgets/issues/3)";
  assert.equal(apply(plain, switchLink(plain, true, false, shortText)), sizedCard);

  for (const [label, escaped] of [
    ["Report|2026", "Report\\|2026"], ["Q|03", "Q\\|03"], ["A|77|000", "A|77\\|000"],
    ["Odd\\|123", "Odd\\|123"], ["Even\\\\|123", "Even\\\\\\|123"], ["Long|12345", "Long|12345"],
  ] as const) {
    const c = `[${label}|480](https://example.com/report "card")`;
    const p = `[${escaped}](https://example.com/report)`;
    const reset = apply(c, resizeLink(c, null, shortText))!;
    assert.equal(parseLinkLine(reset)?.width, null, label);
    assert.equal(parseLinkLine(reset)?.name, escaped);
    assert.equal(apply(reset, switchLink(reset, false, false, shortText)), p);
    assert.equal(apply(c, switchLink(c, false, false, shortText)), p);
    assert.equal(apply(p, switchLink(p, true, false, shortText)), reset);
    assert.equal(apply(c, resizeLink(c, 640, shortText)), c.replace("|480", "|640"));
  }
});

test("literal regions come from the shared Markdown parser including BOM, CR-only and CRLF lines", { tags: ["card.link-rule"] }, () => {
  const nestedDoc = [
    "````markdown",
    "```js",
    "https://x.com/a/status/1",
    "```",
    "https://x.com/a/status/2",
    "````",
    "https://x.com/a/status/3",
  ].join("\n");
  assert.equal(insideBlock(nestedDoc, 2), true);
  assert.equal(insideBlock(nestedDoc, 4), true);
  assert.equal(insideBlock(nestedDoc, 6), false);

  const quotedDoc = [
    "> ```",
    "> ~~~",
    "> ```text",
    "> https://x.com/a/status/4",
    "> ```",
    "> https://x.com/a/status/5",
  ].join("\n");
  assert.equal(insideBlock(quotedDoc, 3), true);
  assert.equal(insideBlock(quotedDoc, 5), false);

  const fullDoc = [
    "---",
    "source: https://x.com/a/status/10",
    "---",
    "%%",
    "https://x.com/a/status/11",
    "%%",
    "$$",
    "https://x.com/a/status/12",
    "$$",
    "hello %%",
    "https://x.com/a/status/13",
    "world %%",
    "<pre>",
    "https://x.com/a/status/15",
    "</pre>",
    "",
    "<code>",
    "https://x.com/a/status/16",
    "</code>",
    "",
    '[Guide](https://example.com/guide "card")',
    "https://x.com/a/status/14",
  ].join("\n");
  const found = findCardLinks(fullDoc);
  assert.deepEqual(found.map(f => f.link.url), ["https://example.com/guide", "https://x.com/a/status/14"]);
  assert.deepEqual(found.map(f => f.line), [20, 21]);

  for (const eol of ["\n", "\r\n", "\r"]) {
    const bomDoc = "\uFEFF" + ["~~~", '[Skip](https://example.com/skip "card")', "~~~", "", '[Keep](https://example.com/keep "card")'].join(eol);
    const hits = findCardLinks(bomDoc);
    assert.deepEqual(hits.map(h => h.link.url), ["https://example.com/keep"], JSON.stringify(eol));
    assert.deepEqual(hits.map(h => h.line), [4], JSON.stringify(eol));
  }
});

test("pasted URLs format as a card on an empty line or a short link inline with zero network calls", { tags: ["card.paste"] }, () => {
  assert.equal(
    formatPastedUrl("https://github.com/acme/widgets/issues/7", { emptyLine: true }),
    '[acme/widgets#7](https://github.com/acme/widgets/issues/7 "card")',
  );
  assert.equal(
    formatPastedUrl("https://github.com/acme/widgets/issues/7", { emptyLine: false }),
    "[acme/widgets#7](https://github.com/acme/widgets/issues/7)",
  );
  assert.equal(formatPastedUrl("not a url", { emptyLine: true }), null);
  assert.equal(formatPastedUrl("javascript:alert(1)", { emptyLine: true }), null);
});

test("archived paths at any depth and vault exclusions are skipped consistently", { tags: ["card.skip-archive"] }, () => {
  assert.equal(shouldSkipPath("Archive/2025/old.md", { skipArchive: true }), true);
  assert.equal(shouldSkipPath("Projects/Archive/report.md", { skipArchive: true }), true);
  assert.equal(shouldSkipPath("团队/归档/2026/旧笔记.md", { skipArchive: true }), true);
  assert.equal(shouldSkipPath("Notes/active.md", { skipArchive: true }), false);
  assert.equal(shouldSkipPath("Projects/Archive/report.md", { skipArchive: false }), false);
  assert.equal(shouldSkipPath("Private/secret.md", { skipArchive: false, excludedFolders: ["Private"] }), true);
  assert.equal(shouldSkipPath("Daily/2025-secret.md", { skipArchive: false, excludedFolders: ["/secret\.md$/"] }), true);
  assert.equal(shouldSkipPath("Ignored/note.md", { skipArchive: false, isIgnored: p => p.startsWith("Ignored/") }), true);

  const md = "https://x.com/a/status/1";
  assert.deepEqual(findCardLinks(md, { path: "Projects/Archive/old.md", skipArchive: true }), []);
  assert.equal(findCardLinks(md, { path: "Projects/Archive/old.md", skipArchive: false }).length, 1);
  assert.deepEqual(findCardLinks(md, { path: "Ignored/old.md", skipArchive: false, isIgnored: p => p.startsWith("Ignored/") }), []);
});

test("URL syntax rules require clean HTTPS without credentials or custom ports while leaving IP policy to web service", { tags: ["card.safe-fetch"] }, () => {
  assert.equal(safeUrl("javascript:alert(1)"), null);
  assert.equal(safeUrl("https://example.com/a"), "https://example.com/a");
  assert.equal(safeUrl("https://evil.example/a.jpg", ["pbs.twimg.com"]), null);
  assert.equal(safeUrl("http://pbs.twimg.com/a.jpg", ["pbs.twimg.com"]), null);
  assert.equal(safeUrl("https://pbs.twimg.com/a.jpg", ["pbs.twimg.com"]), "https://pbs.twimg.com/a.jpg");

  assert.equal(strictHttpsHost("https://Example.COM./guide"), "example.com");
  assert.equal(strictHttpsHost("http://example.com/guide"), "");
  assert.equal(strictHttpsHost("https://user:pass@example.com/"), "");
  assert.equal(strictHttpsHost("https://example.com:8443/"), "");

  assert.equal(fetchable("https://example.com/guide"), true);
  for (const bad of [
    "http://example.com/guide",
    "https://user:pass@example.com/",
    "https://example.com:8443/",
    "javascript:alert(1)",
    "not-a-url",
  ]) {
    assert.equal(fetchable(bad), false, bad);
  }

  assert.equal(isSafeExternalUrl("/img/og.png", "https://example.com/post"), "https://example.com/img/og.png");
  assert.equal(isSafeExternalUrl("javascript:alert(1)", "https://example.com/post"), "");
  assert.equal(isSafeExternalUrl("data:text/html,<script>", "https://example.com/post"), "");
  assert.equal(isSafeExternalUrl("https://user:pass@example.com/x.png", "https://example.com/post"), "");
});
