import assert from "node:assert/strict";
import test from "node:test";
import { loadPlugin } from "./load-plugin.mjs";

const { postIdOf, matchLinkLine, safeUrl, syndicationToken } = loadPlugin(["postIdOf", "matchLinkLine", "safeUrl", "syndicationToken"]);

test("post links on X, Twitter and the embed mirrors yield the post ID", () => {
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

test("only http(s) links and allow-listed media hosts survive", () => {
  assert.equal(safeUrl("javascript:alert(1)"), null);
  assert.equal(safeUrl("https://example.com/a"), "https://example.com/a");
  assert.equal(safeUrl("https://evil.example/a.jpg", ["pbs.twimg.com"]), null);
  assert.equal(safeUrl("http://pbs.twimg.com/a.jpg", ["pbs.twimg.com"]), null);
  assert.equal(safeUrl("https://pbs.twimg.com/a.jpg", ["pbs.twimg.com"]), "https://pbs.twimg.com/a.jpg");
});

test("the syndication token matches X's embed derivation", () => {
  assert.equal(syndicationToken("2061747648764530968"), "4zx65ymnem5");
});
