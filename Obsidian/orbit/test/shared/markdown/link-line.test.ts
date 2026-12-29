import assert from "node:assert/strict";
import { test } from "node:test";
import { insideBlock, mayBeLinkLine, parseLinkLine, protectedLines, splitWidth } from "../../../src/shared/markdown/link-line.ts";

test("parseLinkLine recognizes bare addresses, markdown links and wikilinks alone on a line and skips prose fast", { tags: ["card.link-rule"] }, () => {
  assert.equal(mayBeLinkLine("Just an ordinary sentence with no links."), false);
  assert.equal(parseLinkLine("Just an ordinary sentence with no links."), null);

  const bare = parseLinkLine("  - https://example.com/guide  ");
  assert.deepEqual(bare, { to: "https://example.com/guide", isNote: false, start: 4, end: 29, bare: true, label: null, name: null, width: null, title: null });

  const titled = parseLinkLine('> [Guide|480](https://example.com/guide "card")');
  assert.deepEqual(titled, { to: "https://example.com/guide", isNote: false, start: 2, end: 47, bare: false, label: "Guide|480", name: "Guide", width: 480, title: "card" });

  const wiki = parseLinkLine("[[Tasks/T-1#Summary|Task 1|400]]");
  assert.deepEqual(wiki, { to: "Tasks/T-1#Summary", isNote: true, start: 0, end: 32, bare: false, label: "Task 1|400", name: "Task 1", width: 400, title: null });

  const bareWiki = parseLinkLine("- [[Note#^b1]]");
  assert.deepEqual(bareWiki, { to: "Note#^b1", isNote: true, start: 2, end: 14, bare: true, label: null, name: null, width: null, title: null });

  assert.equal(parseLinkLine("![[Embedded]]"), null);
  assert.equal(parseLinkLine("![](https://example.com/a.png)"), null);
  assert.equal(parseLinkLine("see [[Note]]"), null);
  assert.deepEqual(splitWidth("a\\|480"), { name: "a\\|480", width: null });
});

test("protectedLines marks code, formulas, comments and properties without flagging bare links", { tags: ["card.link-rule"] }, () => {
  const note = [
    "---",
    "url: https://example.com/front",
    "---",
    "https://example.com/ok",
    "```",
    "https://example.com/code",
    "```",
    "$$",
    "https://example.com/math",
    "$$",
    "%%",
    "https://example.com/comment",
    "%%",
  ].join("\n");
  const blocked = protectedLines(note);
  assert.equal(blocked[1], 1);
  assert.equal(blocked[3], 0);
  assert.equal(blocked[5], 1);
  assert.equal(blocked[8], 1);
  assert.equal(blocked[11], 1);
  assert.equal(insideBlock(note, 3), false);
  assert.equal(insideBlock(note, 5), true);
});
