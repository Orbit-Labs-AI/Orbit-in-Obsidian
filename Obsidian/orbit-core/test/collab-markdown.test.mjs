import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const md = require("../collab/markdown.js");
const fm = require("../markdown/frontmatter.js");
const placement = require("../collab/placement.js");

const members = [
  { id: "alice", label: "Alice" },
  { id: "bob", label: "Bob" },
];

describe("collab markdown scanner & patchBlock (S4-01, V3-16, V3-30, V2-ARCH-07)", () => {
  it("parses frontmatter and checks bodyEquivalence across BOM/CRLF/trailing lines", () => {
    const a = "\uFEFF---\r\nupdated: 2026-11-14\r\n---\r\n# Hello\r\n\r\nBody\r\n\r\n";
    const b = "---\nupdated: 2026-11-15\n---\n# Hello\n\nBody\n";
    assert.equal(fm.bodyEquivalent(a, b), true);
  });

  it("sets paragraph anchorLine unconditionally to ownEnd (V3-16)", () => {
    const raw = "# Unlisted\n\nLine one\nLine two @bob\nLine three\n";
    const records = md.scanMarkdown("Notes/p.md", raw, null, members);
    const para = records.find(r => r.source.structure === "paragraph");
    assert.ok(para, "expected standalone paragraph item for @bob");
    assert.equal(para.source.anchorLine, para.source.endLine);

    const patched = md.patchBlock(raw, para, { title: "Line one" }, false, members);
    const patchedLines = patched.split("\n");
    assert.match(patchedLines[para.source.endLine], new RegExp(`\\^orbit-${para.id}$`));
  });

  it("handles GFM table cells and avoids attaching block anchors to pipe rows or fences (S4-01)", () => {
    const tableRaw = [
      "| Task | Owner |",
      "| --- | --- |",
      "| Ship release | @alice |",
      "",
      "After table",
    ].join("\n");
    const records = md.scanMarkdown("Notes/table.md", tableRaw, null, members);
    assert.equal(records.length, 1);
    assert.equal(records[0].source.structure, "table");
    assert.deepEqual(records[0].assignees, ["alice"]);

    const patchedTable = md.patchBlock(tableRaw, records[0], {}, false, members);
    const outLines = patchedTable.split("\n");
    assert.ok(!outLines[2].includes("^orbit-"), "must not corrupt GFM table cell syntax");
    assert.ok(outLines.includes(`^orbit-${records[0].id}`));

    // Fence opener inside paragraph must never receive trailing ^orbit anchor
    const fencedPara = "Intro @alice\n```js\nconsole.log(1);\n```\n";
    const fenceRecords = md.scanMarkdown("Notes/fence.md", fencedPara, null, members);
    assert.equal(fenceRecords.length, 1);
    const patchedFence = md.patchBlock(fencedPara, fenceRecords[0], { title: "Intro @alice" }, false, members);
    assert.ok(!patchedFence.includes("```js ^orbit-"));
  });

  it("preserves callout [!type][+-]? markers and avoids placing block ID on callout header (S4-01, V3-30)", () => {
    const raw = "> [!warning]+ Check deploy @alice\n> Verify rollback plan\n";
    const records = md.scanMarkdown("Notes/callout.md", raw, null, members);
    assert.equal(records.length, 1);
    assert.equal(records[0].source.structure, "blockquote");

    const updated = md.patchBlock(raw, records[0], {}, false, members);
    const lines = updated.split("\n");
    assert.match(lines[0], /^> \[!warning\]\+ Check deploy @alice$/);
    assert.ok(!lines[0].includes("orbit-container-id:"), "container id belongs on callout body quote line");
    assert.match(lines[1], new RegExp(`^> Verify rollback plan <!-- orbit-container-id:${records[0].id} -->$`));

    // Also verify patchBlock title updates preserve > [!type][+-]? marker prefix (V3-30)
    const quotedTaskRaw = "> [!tip]- Prepare\n> - [ ] Verify steps @alice\n";
    const taskRecords = md.scanMarkdown("Notes/callout-task.md", quotedTaskRaw, null, members);
    const taskRec = taskRecords.find(r => r.nativeKind === "todo");
    assert.ok(taskRec);
    const updatedTask = md.patchBlock(quotedTaskRaw, taskRec, { title: "Verify updated steps" }, false, members);
    assert.match(updatedTask, /^> \[!tip\]- Prepare\n> - \[ \] Verify updated steps/m);

    const syntheticCalloutLine = "> [!note]+ Original @alice\n";
    const digest = md.digest(syntheticCalloutLine);
    const patchedPrefix = md.patchBlock(syntheticCalloutLine, {
      id: "11111111-1111-4111-8111-111111111111",
      source: {
        line: 0,
        endLine: 0,
        primaryLine: 0,
        anchorLine: 0,
        structure: "paragraph",
        text: "> [!note]+ Original @alice",
        hash: md.digest("> [!note]+ Original @alice"),
        documentHash: digest,
      },
    }, { title: "Edited" }, false, members);
    assert.match(patchedPrefix, /^> \[!note\]\+ Edited/);
  });

  it("handles list-wrapped code fences (- ```js and - [ ] ```js) with safe anchors and zero duplicates on re-scan (S4-01)", () => {
    const todoFence = [
      "- [ ] ```js",
      "  console.log(1);",
      "  ```",
    ].join("\n");
    const first = md.scanMarkdown("Notes/list-fence.md", todoFence, null, members);
    assert.equal(first.length, 1);
    assert.equal(first[0].nativeKind, "todo");
    assert.equal(first[0].source.anchorLine, 2);

    const pinned = md.patchBlock(todoFence, first[0], {}, false, members);
    const lines = pinned.split("\n");
    assert.equal(lines[0], "- [ ] ```js");
    assert.equal(lines[1], "  console.log(1);");
    assert.equal(lines[2], "  ```");
    assert.equal(lines[3], `  ^orbit-${first[0].id}`);

    const rescan = md.scanMarkdown("Notes/list-fence.md", pinned, null, members);
    assert.equal(rescan.length, 1);
    assert.equal(rescan[0].id, first[0].id);
    assert.equal(rescan[0].source.stable, true);
    assert.equal(rescan[0].source.blockId, `orbit-${first[0].id}`);
    assert.equal(md.patchBlock(pinned, rescan[0], {}, false, members), pinned);

    const bulletFenceWithProse = [
      "- ```js",
      "  @alice ignored-inside-fence",
      "  ```",
      "  @alice check outside fence",
    ].join("\n");
    const second = md.scanMarkdown("Notes/bullet-fence.md", bulletFenceWithProse, null, members);
    assert.equal(second.length, 1);
    assert.equal(second[0].nativeKind, "mention");
    assert.equal(second[0].source.anchorLine, 3);
    const pinnedProse = md.patchBlock(bulletFenceWithProse, second[0], {}, false, members);
    assert.ok(pinnedProse.includes(`  @alice check outside fence ^orbit-${second[0].id}`));
    const secondRescan = md.scanMarkdown("Notes/bullet-fence.md", pinnedProse, null, members);
    assert.equal(secondRescan.length, 1);
    assert.equal(secondRescan[0].id, second[0].id);
    assert.equal(secondRescan[0].source.stable, true);
  });

  it("exposes shared placement layout, blocked line detection, headings, and callout/quote prefix placement (V2-ARCH-02)", () => {
    const sample = [
      "---",
      "title: Spec",
      "---",
      "# Overview",
      "",
      "```md",
      "# Inside fence should be ignored",
      "<!-- block-end -->",
      "```",
      "",
      "> [!tip]+ Review item",
      "> Check deployment details",
      "",
      "## Next Steps",
      "- Item one",
    ].join("\n");
    const lines = sample.split("\n");
    const map = placement.layout(lines);
    assert.equal(map.body, 3);
    assert.equal(map.blocked[0], true);
    assert.equal(map.blocked[6], true);
    assert.equal(map.blocked[8], false);
    assert.deepEqual(placement.headingOf("## Next Steps"), { level: 2, text: "Next Steps" });
    assert.equal(placement.headingOf("Not a heading"), null);
    assert.equal(placement.blockedAt(lines.slice(0, 7).join("\n")), true);
    assert.equal(placement.blockedAtLine({ getLine: (idx) => lines[idx] }, 6), true);
    assert.equal(placement.blockedAtLine({ getLine: (idx) => lines[idx] }, 4), false);

    const placed = placement.placeBlock(sample, { line: 12 }, { block: "```orbit-decision\n{}\n```", mention: "@alice" });
    assert.ok(placed.text.includes("> @alice\n> ```orbit-decision"));
    assert.ok(placed.line >= 12);
  });
});
