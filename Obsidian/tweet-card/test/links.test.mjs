import assert from "node:assert/strict";
import test from "node:test";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import { createSandbox } from "../../orbit-testkit/loader.cjs";

const apply = (text, change) => (change ? text.slice(0, change.from) + change.insert + text.slice(change.to) : null);

test("post links on X, Twitter and the embed mirrors yield the post ID", () => {
  const { source } = createSandbox({});
  const { postIdOf } = source("tweet-card/src/links.js");
  const cases = {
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
  for (const [url, id] of Object.entries(cases)) assert.equal(postIdOf(url), id, url);
});

test("look-alike hosts, other paths and non-ASCII digits are not post links", () => {
  const { source } = createSandbox({});
  const { postIdOf } = source("tweet-card/src/links.js");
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

test("a line becomes a card only when the link stands alone", () => {
  const { source } = createSandbox({});
  const { matchLinkLine } = source("tweet-card/src/links.js");
  const cases = [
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
    const match = matchLinkLine(line);
    assert.ok(match, line);
    assert.deepEqual({ id: match.id, start: match.start, end: match.end }, { id: "1", start, end }, line);
  }
  for (const line of [
    "see https://x.com/a/status/1",
    "https://x.com/a/status/1 nice",
    "[text](https://x.com/a/status/1)",
    "<https://x.com/a/status/1",
    "https://x.com/a/status/1>",
    "![](https://x.com/a/status/1)",
    "# https://x.com/a/status/1",
    "`https://x.com/a/status/1`",
    "https://example.com/status/1",
  ]) {
    assert.equal(matchLinkLine(line), null, line);
  }
});

test("a card's own width is the |pixels at the end of its link text, and the title stays \"card\"", () => {
  const { source } = createSandbox({});
  const { matchLinkLine, splitWidth, parseLinkLine, escapeLabel } = source("tweet-card/src/links.js");
  const line = '- [acme/widgets#3|480](https://github.com/acme/widgets/issues/3 "card")';
  const match = matchLinkLine(line, false);
  assert.deepEqual({ name: match.name, width: match.width, title: match.title }, { name: "acme/widgets#3", width: 480, title: "card" });
  for (const [label, width] of [["a|480", 480], ["|480", 480], ["a\\|480", null], ["a|5", null], ["a|48000", null], ["Q3 | 2026", null], ["a|480 ", null]]) {
    assert.equal(splitWidth(label).width, width, label);
  }
  assert.equal(parseLinkLine("https://x.com/a/status/1").width, null, "a bare link has none");
  assert.equal(splitWidth(escapeLabel("example.com › a|480")).width, null, "a pipe in a short text is escaped, never a width");
});

test("resizing rewrites only the link text, in one edit", () => {
  const { source } = createSandbox({});
  const { resizeLink } = source("tweet-card/src/links.js");
  const { shortText } = source("tweet-card/src/registry.js");
  const card = '[acme/widgets#3](https://github.com/acme/widgets/issues/3 "card")';
  assert.equal(apply(card, resizeLink(card, 360, shortText)), '[acme/widgets#3|360](https://github.com/acme/widgets/issues/3 "card")');
  const sized = "> - [Guide|360](<https://example.com/a(b)> 'card')";
  assert.equal(apply(sized, resizeLink(sized, 520, shortText)), "> - [Guide|520](<https://example.com/a(b)> 'card')", "the URL and the title stay as written");
  assert.equal(apply(sized, resizeLink(sized, null, shortText)), "> - [Guide](<https://example.com/a(b)> 'card')", "no width: the default width");
  const bare = "  https://x.com/sample/status/2061747648764530968";
  assert.equal(apply(bare, resizeLink(bare, 420, shortText)), '  [X @sample|420](https://x.com/sample/status/2061747648764530968 "card")',
    "a bare post link becomes a titled link with its short text");
  assert.equal(resizeLink("see https://x.com/a/status/1", 400, shortText), null);
});

test("switching a card to a link drops its width; switching a link to a card keeps one", () => {
  const { source } = createSandbox({});
  const { switchLink } = source("tweet-card/src/links.js");
  const { shortText } = source("tweet-card/src/registry.js");
  const sized = '[acme/widgets#3|480](https://github.com/acme/widgets/issues/3 "card")';
  assert.equal(apply(sized, switchLink(sized, false, false, shortText)), "[acme/widgets#3](https://github.com/acme/widgets/issues/3)");
  const plain = "[acme/widgets#3|480](https://github.com/acme/widgets/issues/3)";
  assert.equal(apply(plain, switchLink(plain, true, false, shortText)), sized);
});

test("only http(s) links and allow-listed media hosts survive", () => {
  const { source } = createSandbox({});
  const { safeUrl } = source("tweet-card/src/links.js");
  assert.equal(safeUrl("javascript:alert(1)"), null);
  assert.equal(safeUrl("https://example.com/a"), "https://example.com/a");
  assert.equal(safeUrl("https://evil.example/a.jpg", ["pbs.twimg.com"]), null);
  assert.equal(safeUrl("http://pbs.twimg.com/a.jpg", ["pbs.twimg.com"]), null);
  assert.equal(safeUrl("https://pbs.twimg.com/a.jpg", ["pbs.twimg.com"]), "https://pbs.twimg.com/a.jpg");
});

test("the syndication token matches X's embed derivation", () => {
  const { source } = createSandbox({});
  const { syndicationToken } = source("tweet-card/src/providers/x.js");
  assert.equal(syndicationToken("2061747648764530968"), "4zx65ymnem5");
});

test("removing a width never turns a numeric label ending into another width or drops it on a later switch", () => {
  const { source } = createSandbox({});
  const { resizeLink, switchLink, parseLinkLine } = source("tweet-card/src/links.js");
  const { shortText } = source("tweet-card/src/registry.js");
  for (const [label, escaped] of [
    ["Report|2026", "Report\\|2026"], ["Q|03", "Q\\|03"], ["A|77|000", "A|77\\|000"],
    ["Odd\\|123", "Odd\\|123"], ["Even\\\\|123", "Even\\\\\\|123"], ["Long|12345", "Long|12345"],
  ]) {
    const card = '[' + label + '|480](https://example.com/report "card")';
    const plain = "[" + escaped + "](https://example.com/report)";
    const reset = apply(card, resizeLink(card, null, shortText));
    assert.equal(parseLinkLine(reset).width, null, label);
    assert.equal(parseLinkLine(reset).name, escaped);
    assert.equal(apply(reset, switchLink(reset, false, false, shortText)), plain);
    assert.equal(apply(card, switchLink(card, false, false, shortText)), plain);
    assert.equal(apply(plain, switchLink(plain, true, false, shortText)), reset);
    assert.equal(apply(card, resizeLink(card, 640, shortText)), card.replace("|480", "|640"));
  }
});

test("balanced [bracket] labels, (paren) URLs, and even/odd backslash \\| width parity", () => {
  const { splitWidth, parseLinkLine } = createSandbox({}).source("tweet-card/src/links.js");
  assert.deepEqual(splitWidth("hello\\|480"), { name: "hello\\|480", width: null });
  assert.deepEqual(splitWidth("hello\\\\|480"), { name: "hello\\\\", width: 480 });

  const nested = parseLinkLine(
    '[feat: [v2] parse (test)](https://en.wikipedia.org/wiki/C_(programming_language) "Wiki")'
  );
  assert.equal(nested?.url, "https://en.wikipedia.org/wiki/C_(programming_language)");
  assert.equal(nested?.label, "feat: [v2] parse (test)");

  const escapedPipe = parseLinkLine(
    "[Pipe \\|480](https://example.com)"
  );
  assert.equal(escapedPipe?.width, null, "escaped \\|480 must NOT be parsed as width");
  assert.equal(escapedPipe?.name, "Pipe \\|480");

  const doubledPipe = parseLinkLine(
    "[Pipe \\\\|480](https://example.com)"
  );
  assert.equal(doubledPipe?.width, 480, "doubled backslash before |480 IS a width");
});

test("insideBlock honors CommonMark fence length, char type, info strings, and blockquote prefix", () => {
  const { insideBlock } = createSandbox({}).source("tweet-card/src/links.js");
  const editor = lines => createEditor({ text: lines.join("\n") });

  const nestedDoc = editor([
    "````markdown",
    "```js",
    "https://x.com/a/status/1",
    "```",
    "https://x.com/a/status/2",
    "````",
    "https://x.com/a/status/3",
  ]);
  assert.equal(insideBlock(nestedDoc, 2), true, "inside inner fence");
  assert.equal(insideBlock(nestedDoc, 4), true, "after inner fence closing ``` but still inside ````markdown");
  assert.equal(insideBlock(nestedDoc, 6), false, "after outer ```` close");

  const quotedDoc = editor([
    "> ```",
    "> ~~~",
    "> ```text",
    "> https://x.com/a/status/4",
    "> ```",
    "> https://x.com/a/status/5",
  ]);
  assert.equal(insideBlock(quotedDoc, 3), true, "tilde and closing fence with info string do not close blockquote fence");
  assert.equal(insideBlock(quotedDoc, 5), false, "valid blockquote closing fence closes it");
});
