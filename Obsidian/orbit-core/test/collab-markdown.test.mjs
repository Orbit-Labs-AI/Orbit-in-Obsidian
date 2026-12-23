import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import loader from "../../orbit-testkit/loader.cjs";
import { countWork, countingCrypto } from "./helpers/count-work.mjs";

const require = createRequire(import.meta.url);
const md = require("../collab/markdown.js");
const fm = require("../markdown/frontmatter.js");
const placement = require("../collab/placement.js");
const personalTasks = require("../collab/personal-tasks.js");

const members = [
  { id: "alice", label: "Alice" },
  { id: "bob", label: "Bob" },
];

describe("finding the tasks and mentions of a note and writing to them", () => {
  it("a byte order mark, line endings, final blank lines and changed properties leave the body of a note the same", () => {
    const a = "\uFEFF---\r\nupdated: 2026-11-14\r\n---\r\n# Hello\r\n\r\nBody\r\n\r\n";
    const b = "---\nupdated: 2026-11-15\n---\n# Hello\n\nBody\n";
    assert.equal(fm.bodyEquivalent(a, b), true);
  });

  it("deep quotes keep their first-line assignment, exact task anchor and following tasks", () => {
    const prefix = "> ".repeat(10000), id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const task = prefix + "- [ ] Send @alice ^orbit-" + id;
    const raw = task + "\n- [ ] Outside\n";
    const items = md.scanMarkdown("Notes/quotes.md", raw, null, members);
    assert.deepEqual(items.map(item => item.source.structure), ["blockquote", "list", "list"]);
    const [quote, inside, outside] = items;
    assert.deepEqual(quote.assignees, ["alice"]);
    assert.equal(inside.parentId, quote.id);
    assert.equal(inside.id, id);
    assert.equal(inside.source.text, task);
    assert.equal(outside.parentId, "");
    assert.deepEqual(outside.assignees, []);
    assert.equal(md.patchBlock(raw, inside, { status: "done" }), raw.replace("[ ]", "[x]"));
  });

  it("same-line nested quotes keep the duplicate ordinals of later assignments and the callout's owner", () => {
    const path = "Notes/quotes.md", title = "Review @alice", other = "> " + title;
    const raw = ["> >>  " + other, "break", "> " + other, "break", "> " + title, "break", "> [!note] Assign @bob", "> > > - [ ] Send", "- [ ] Outside"].join("\n");
    const rows = md.scanMarkdown(path, raw, null, members);
    assert.deepEqual(rows.map(row => row.source.line), [0, 2, 4, 6, 7, 8]);
    assert.equal(rows[1].id, md.stableId([path, other, "1"].join("\0")));
    assert.equal(rows[2].id, md.stableId([path, title, "4"].join("\0")));
    assert.deepEqual(rows[4].assignees, ["bob"]);
    assert.equal(rows[4].parentId, rows[3].id);
    assert.equal(rows[5].parentId, "");
  });

  it("editing an item preserves every existing line ending, including when the editor changed just the endings", () => {
    const raw = "\uFEFFIntro\r\n\n- [ ] Send\n  by Friday\r\n  - [ ] Child\nTail\r\n";
    const scan = text => md.scanMarkdown("Notes/mixed.md", text, null, members);
    for (const version of [raw, raw.replace(/\r\n/g, "\n").slice(1)]) {
      const [task] = scan(version);
      const changed = md.patchBlock(raw, task, { status: "done", title: "Check" });
      assert.equal(changed, raw.replace("[ ] Send", "[x] Check").replace("Friday", "Friday ^orbit-" + task.id));
      assert.equal(md.patchBlock(changed, scan(changed)[0], {}), changed);
    }
  });

  it("new anchor lines follow the local line ending without changing a heading body, table or callout", () => {
    const prefix = "\uFEFFStart\r\nOther\n\n";
    for (const [body, tail, inserted] of [
      ["## Plan @alice", "\nContent\r\nMore\n", "\n^orbit-ID\n"],
      ["| Owner |\n| --- |\r\n| @alice |", "\nTail\r\n", "\n\n^orbit-ID\n"],
      ["> [!tip] Plan @alice", "", "\n> <!-- orbit-container-id:ID -->"],
      ["| Owner |\n| --- |\n| @alice |\n\n^existing", "\r\n\nTail\n", "\r\n\r\n<!-- orbit-id:ID -->"],
    ]) {
      const raw = prefix + body + tail;
      const [task] = md.scanMarkdown("Notes/mixed.md", raw, null, members);
      assert.equal(md.patchBlock(raw, task, {}), prefix + body + inserted.replace("ID", task.id) + tail);
    }
  });

  it("pinning preserves standalone block links across repeat pins and edits", () => {
    for (const body of ["Please check @alice", "- [ ] Review @alice", "| Item | Who |\n| --- | --- |\n| Ship | @alice |", "## Plan @alice"]) {
      for (const gap of body.startsWith("- [ ]") ? ["\n"] : ["\n", "\n\n"]) {
        const raw = body + gap + "^numbers\n\n- [ ] Other ^other\n";
        const scan = text => md.scanMarkdown("Notes/a.md", text, null, members);
        const [record] = scan(raw);
        const pinned = md.patchBlock(raw, record, {}), marker = "<!-- orbit-id:" + record.id + " -->", apart = /^[|#]/.test(body);
        assert.equal(pinned, body + (apart ? "" : " " + marker) + gap + "^numbers\n\n" + (apart ? marker + "\n\n" : "") + "- [ ] Other ^other\n");
        const [again, other] = scan(pinned);
        assert.equal(again.id, record.id);
        assert.equal(again.source.blockId, "numbers");
        assert.equal(again.source.stable, true);
        assert.equal(other.source.blockId, "other");
        assert.equal(other.source.stable, false);
        assert.equal(md.patchBlock(pinned, again, {}), pinned);
        if (again.nativeKind === "todo") assert.equal(scan(md.patchBlock(pinned, again, { status: "done" }))[0].id, record.id);
      }
    }
  });

  it("a mention in a quoted table is marked inside its quote, and every ID the quote had still opens it", () => {
    const table = "> | Item | Who |\n> | --- | --- |\n> | Ship | @alice |", id = "ID", own = "> ^orbit-ID", marker = "> <!-- orbit-id:ID -->";
    const scan = text => md.scanMarkdown("Notes/a.md", text, null, members).filter(item => item.source.structure === "table");
    for (const [before, after, inserted, link] of [
      ["", "\n", own, ""], ["> [!info] Budget\n", "\n>\n> By Friday\n", own, ""], ["> [!info] Budget\n", "\n>\n> ^numbers\n", marker, "numbers"],
      ["> [!info] Budget\n", "\n\n^numbers\n", marker, "numbers"], ["> Intro ^numbers\n>\n", "\n", marker, "numbers"], ["", "\n> - after\n", `${own}\n>`, ""],
    ]) for (const eol of ["\n", "\r\n"]) {
      const raw = (before + table + after).replace(/\n/g, eol), [record] = scan(raw), changed = md.patchBlock(raw, record, {}, false, members);
      assert.equal(changed, (before + table + "\n>\n" + inserted + after).replace(/\n/g, eol).replace(id, record.id));
      const [again] = scan(changed);
      assert.deepEqual([again.id, again.source.stable, again.source.linkId, again.source.blockId], [record.id, true, link || `orbit-${record.id}`, link ? "" : `orbit-${record.id}`]);
      assert.equal(md.patchBlock(changed, again, {}, false, members), changed);
    }
    const nested = table.replace(/^/gm, "> ") + "\n", [deep] = scan(nested);
    assert.equal(md.patchBlock(nested, deep, {}, false, members), `${nested}> >\n> > ^orbit-${deep.id}\n`);
  });

  it("an ID in a row of a table still opens it after the table, or the item around it, got a mark of its own", () => {
    const scan = text => md.scanMarkdown("Notes/a.md", text, null, members), rows = (...list) => ["| Item | Who |", "| --- | --- |", ...list].join("\n"), marked = (marks, text) => text.replace(/^(?=.)/gm, marks);
    const behind = rows("| Ship | @alice | ^numbers"), sums = rows("| Ship | 3 | ^numbers", "| Send | 4 | ^later"), below = (text, marks = "") => `${text}\n${marks.trimEnd()}\n${marks}<!-- orbit-id:ID -->`;
    for (const [raw, changed, link = "numbers"] of [
      [behind, below(behind)],
      ...[rows("| Ship | @alice ^numbers |"), rows("| Ship ^numbers | @alice |"), "| Item | Who ^numbers |\n| --- | --- |\n| Ship | @alice |", "Item | Who\n--- | ---\nShip | @alice ^numbers", rows("| Ship | @alice \\| ^numbers")].map(text => [text, below(text)]),
      [rows("| Ship | @alice | ^first", "| Send | x | ^second"), below(rows("| Ship | @alice | ^first", "| Send | x | ^second")), "second"],
      [marked("> ", behind), below(marked("> ", behind), "> ")],
      [`> [!note] Plan\n${marked("> ", behind)}`, below(`> [!note] Plan\n${marked("> ", behind)}`, "> ")],
      [`- Plan\n\n${marked("  ", behind)}`, below(`- Plan\n\n${marked("  ", behind)}`, "  ")],
      [`- Plan @alice\n\n${marked("  ", sums)}`, `- Plan @alice <!-- orbit-id:ID -->\n\n${marked("  ", sums)}`],
      [`- [ ] Plan\n\n${marked("  ", sums)}`, `- [ ] Plan <!-- orbit-id:ID -->\n\n${marked("  ", sums)}`],
      [`- [ ] Plan\n${marked("> ", sums)}`, `- [ ] Plan <!-- orbit-id:ID -->\n${marked("> ", sums)}`],
      [`> [!info] Old\n>\n> ^old\n\n> [!note] Plan\n${marked("> ", sums)}\n>\n> - [ ] Ship`, `> [!info] Old\n>\n> ^old\n\n> [!note] Plan\n${marked("> ", sums)}\n>\n> - [ ] Ship <!-- orbit-id:ID -->`, "later"],
      [`${behind}\n\n^below`, below(`${behind}\n\n^below`), "below"],
    ]) for (const [end, eol] of [["\n", "\n"], ["\n\nLater\n", "\r\n"]]) {
      const text = (raw + end).replace(/\n/g, eol), record = scan(text)[0], next = md.patchBlock(text, record, {}, false, members), again = scan(next).find(item => item.id === record.id);
      assert.equal(record.source.linkId, link, raw);
      assert.equal(next, (changed + end).replace(/\n/g, eol).replace("ID", record.id));
      assert.deepEqual([again?.source.stable, again?.source.linkId, again?.values.title, scan(next).length], [true, link, record.values.title, 1], raw);
      assert.equal(md.patchBlock(next, again, {}, false, members), next);
    }
    for (const row of ["| Ship | `a | ^numbers` @alice |", "| Ship | @alice^numbers |", "| Ship | @alice ^numbers now |", "| Ship | @alice [[a#^numbers]] |"]) {
      const [record] = scan(rows(row));
      assert.equal(md.patchBlock(rows(row), record, {}, false, members), `${rows(row)}\n\n^orbit-${record.id}`, `${row} holds no ID`);
    }
    for (const [above, marks] of [["Costs:\n", ""], ["> Costs:\n", "> "], ["- Costs:\n", ""]]) {
      const textOf = row => above + marked(marks, rows(row)), inCell = textOf("| Ship | @alice ^numbers |"), atEnd = textOf("| Ship | @alice | ^numbers"), [first] = scan(inCell), [second] = scan(atEnd);
      assert.deepEqual([md.patchBlock(inCell, first, {}, false, members), first.source.linkId], [`${inCell}\n${marks.trimEnd()}\n${marks}^orbit-${first.id}`, ""], "directly below text the table is text to Obsidian, and only an ID at its end counts");
      assert.deepEqual([md.patchBlock(atEnd, second, {}, false, members), second.source.linkId], [below(atEnd, marks).replace("ID", second.id), "numbers"]);
    }
  });

  it("the ID that dev.22 wrote below a quoted table or below the list around a table still names that table alone", () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000001", quoted = "> | Item | Who |\n> | --- | --- |\n> | Ship | @alice |", listed = "- [ ] Plan\n  | Item | Who |\n  | --- | --- |\n  | Ship | @alice |";
    for (const [raw, others] of [[`${quoted}\n\n^orbit-${id}\n`, 0], [`> [!info] Plan\n${quoted}\n\n^orbit-${id}\n\n>\n> Later\n`, 0], [`${listed}\n\n^orbit-${id}\n\n- [ ] Next\n`, 2]]) {
      const rows = md.scanMarkdown("Notes/a.md", raw, null, members), table = rows.find(item => item.source.structure === "table"), rest = rows.filter(item => item !== table);
      assert.deepEqual([table.id, table.source.stable, table.source.linkId], [id, true, `orbit-${id}`]);
      assert.deepEqual([rest.length, rest.filter(item => item.source.stable).length], [others, 0]);
      assert.equal(md.patchBlock(raw, table, {}, false, members), raw);
    }
  });

  it("a table inside a list item is marked inside that item, so the item keeps its own ID and its later items stay in it", () => {
    const table = "    | Item | Who |\n    | --- | --- |\n    | Ship | @alice |", raw = `- [ ] Plan\n  - [ ] Draft\n\n${table}\n  - [ ] Review\n`;
    const scan = text => md.scanMarkdown("Notes/a.md", text, null, members), at = (text, title) => scan(text).find(item => item.values.title.startsWith(title));
    const shown = scan(raw).find(item => item.source.structure === "table"), marked = md.patchBlock(raw, shown, {}, false, members);
    assert.equal(marked, raw.replace(table, `${table}\n\n    <!-- orbit-id:${shown.id} -->\n`));
    const draft = at(marked, "Draft"), both = md.patchBlock(marked, draft, { status: "done" }, false, members);
    assert.equal(both, marked.replace("[ ] Draft", `[x] Draft ^orbit-${draft.id}`));
    const rows = scan(both), plan = at(both, "Plan");
    assert.deepEqual(rows.filter(item => item.source.stable).map(item => item.id).sort(), [draft.id, shown.id].sort());
    assert.deepEqual([at(both, "Draft").parentId, at(both, "Review").parentId], [plan.id, plan.id]);
    assert.equal(rows.find(item => item.id === shown.id).source.linkId, `orbit-${draft.id}`);
  });

  it("marking a paragraph or a heading in a callout keeps the callout in one piece and its ID working", () => {
    const scan = text => md.scanMarkdown("Notes/a.md", text, null, members);
    for (const [body, structure, change] of [
      ["> @alice check\n> ^numbers\n> - after\n", "paragraph", (text, marker) => text.replace("check", `check ${marker}`)],
      ["> ## Plan @alice ^numbers\n> text\n", "heading", (text, marker) => text.replace("^numbers", `${marker} ^numbers`)],
      ["> ## Plan @alice\n> text ^numbers\n", "heading", (text, marker) => text.replace("@alice", `@alice ${marker}`)],
      ["> @alice check\n>\n> text ^numbers\n", "paragraph", (text, marker) => text.replace("check", `check ${marker}`)],
      ["> @alice check\n\n^numbers\n", "paragraph", (text, marker) => text.replace("check", `check ${marker}`)],
    ]) {
      const raw = "> [!info] Release\n" + body, record = scan(raw).find(item => item.source.structure === structure), changed = md.patchBlock(raw, record, {}, false, members);
      assert.equal(changed, change(raw, `<!-- orbit-id:${record.id} -->`));
      const again = scan(changed).find(item => item.id === record.id);
      assert.deepEqual([again?.source.stable, again?.source.linkId], [true, "numbers"]);
      assert.equal(md.patchBlock(changed, again, {}, false, members), changed);
    }
  });

  it("the marker of a whole quote leaves the ID, the table or the code in it working", () => {
    const scan = text => md.scanMarkdown("Notes/a.md", text, null, members)[0], marker = "<!-- orbit-container-id:ID -->";
    for (const [raw, marked] of [
      ["> [!info] Release @alice\n> Ship it ^numbers\n", `> [!info] Release @alice\n> Ship it ${marker} ^numbers\n`],
      ["> Release @alice ^numbers\n", `> Release @alice ${marker} ^numbers\n`],
      ["> [!info] Release @alice\n> ^numbers\n>\n> Ship it\n", `> [!info] Release @alice\n> ${marker}\n>\n> ^numbers\n>\n> Ship it\n`],
      ["> [!info] Release @alice\n> | a | b |\n> | --- | --- |\n> | x | y |\n", `> [!info] Release @alice\n> ${marker}\n>\n> | a | b |\n> | --- | --- |\n> | x | y |\n`],
      ["> [!info] Release @alice\n> ~~~mermaid\n> graph TD\n> ~~~\n", `> [!info] Release @alice\n> ${marker}\n>\n> ~~~mermaid\n> graph TD\n> ~~~\n`],
      ["> [!info] Release @alice\n> > as agreed\n", `> [!info] Release @alice\n> ${marker}\n>\n> > as agreed\n`],
      ["> [!info] Release @alice\n> - [ ] ^numbers\n", `> [!info] Release @alice\n> ${marker}\n>\n> - [ ] ^numbers\n`],
      ["> | a @alice | b |\n> | --- | --- |\n> | x | y |\n", `> | a @alice | b |\n> | --- | --- |\n> | x | y |\n>\n> ${marker}\n`],
    ]) {
      const record = scan(raw), changed = md.patchBlock(raw, record, {}, false, members);
      assert.equal(record.source.structure, "blockquote");
      assert.equal(changed, marked.replace("ID", record.id));
      assert.deepEqual([scan(changed).id, scan(changed).source.stable, scan(changed).source.linkId], [record.id, true, raw.includes("^numbers") ? "numbers" : ""]);
    }
  });

  it("a marker names the innermost quote around it, never the quote above, below or outside", () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000001", marker = `<!-- orbit-container-id:${id} -->`;
    for (const [raw, line, others] of [
      [`- item\n  > Plan @alice\n> Draft @bob ${marker}\n`, 2, [1]], [`- item\n  > [!note] Plan @alice\n> [!note] Draft @bob\n> body ${marker}\n`, 2, [1]],
      [`> Plan @alice\n> > Draft @bob ${marker}\n`, 1, [0]], [`> Plan @alice\n>\n> > [!note] Draft @bob\n> > ${marker}\n>\n> more\n`, 2, [0]],
      [`> [!note] Plan @alice\n> ${marker}\n>\n> > Draft\n`, 0, []], [`- item\n  > [!note] Plan @alice\n  > ${marker}\n- [ ] Next\n`, 1, [3]],
      [`> Plan @alice ${marker}\n<!-- later -->\n> Draft @bob\n`, 0, [2]],
    ]) {
      const rows = md.scanMarkdown("Notes/a.md", raw, null, members);
      assert.deepEqual(rows.filter(item => item.source.stable).map(item => [item.source.line, item.id]), [[line, id]], raw);
      assert.deepEqual(rows.filter(item => !item.source.stable).map(item => item.source.line), others, raw);
      const own = rows.find(item => item.id === id).source;
      assert.ok(own.text.includes(marker), "the history compares the text, so a marker on a line of its own belongs to it");
    }
  });

  it("an ID that dev.22 wrote after a comment, or below the bullets of an empty to-do, still names the same item", () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000001", scan = text => md.scanMarkdown("Notes/a.md", text, null, members).map(item => [item.source.structure, item.source.stable && item.id]);
    assert.deepEqual(scan(`Ask @bob\n%% soon %% ^orbit-${id}\n`), [["paragraph", id]]);
    assert.deepEqual(scan(`> <!-- remark -->\n> Ask @bob ^orbit-${id}\n`), [["paragraph", id]]);
    assert.deepEqual(scan(`- [ ] \n  - plain\n  ^orbit-${id}\n`), [["list", id]]);
  });

  it("each quote inside a quote keeps its own marker, and a marker below a callout's title is read back", () => {
    const scan = text => md.scanMarkdown("Notes/a.md", text, null, members), pinned = (text, line) => { const record = scan(text).find(item => item.source.line === line); return [record.id, md.patchBlock(text, record, {}, false, members)]; };
    const raw = "> Topics\n>\n> > Plan @alice\n>\n> then\n>\n> > Draft @bob\n", [draft, once] = pinned(raw, 6), [plan, twice] = pinned(once, 2);
    assert.deepEqual(scan(once).map(item => [item.source.line, item.source.stable && item.id]), [[2, false], [6, draft]]);
    assert.deepEqual(scan(twice).map(item => [item.source.line, item.source.stable && item.id]), [[2, plan], [6, draft]]);
    const [title, marked] = pinned("> [!note] Ready @alice?\n\nNext\n", 0);
    assert.equal(marked, `> [!note] Ready @alice?\n> <!-- orbit-container-id:${title} -->\n\nNext\n`);
    assert.deepEqual(scan(marked).map(item => [item.id, item.source.stable]), [[title, true]]);
    assert.equal(md.patchBlock(marked, scan(marked)[0], {}, false, members), marked);
  });

  it("a heading inside a list item is marked in its line, so the item stays whole and keeps its own ID", () => {
    const raw = "- [ ] Plan\n  ## Ship @alice\n  - [ ] Draft\n", scan = text => md.scanMarkdown("Notes/a.md", text, null, members);
    const heading = scan(raw).find(item => item.source.structure === "heading"), marked = md.patchBlock(raw, heading, {}, false, members);
    assert.equal(marked, raw.replace("@alice", `@alice <!-- orbit-id:${heading.id} -->`));
    const [plan] = scan(marked), both = md.patchBlock(marked, plan, { status: "done" }, false, members);
    assert.equal(both, marked.replace("[ ] Plan", `[x] Plan ^orbit-${plan.id}`));
    assert.deepEqual(scan(both).map(item => [item.source.structure, item.source.stable, item.parentId === plan.id]), [["list", true, false], ["heading", true, true], ["list", false, false]]);
  });

  it("a heading keeps its title and gains a separate anchor before the section body", () => {
    for (const heading of ["## Ship @alice", "Ship @alice\n==="]) {
      const raw = heading + "\nNext paragraph\n\n- [ ] Next ^own\n";
      const scan = text => md.scanMarkdown("Notes/h.md", text, null, members);
      const [record] = scan(raw);
      const pinned = md.patchBlock(raw, record, {});
      assert.equal(pinned, heading + "\n^orbit-" + record.id + "\n\nNext paragraph\n\n- [ ] Next ^own\n");
      const [again] = scan(pinned);
      assert.equal(again.source.headingLink, "Ship @alice");
      assert.equal(again.source.blockId, "orbit-" + record.id);
      assert.equal(again.source.stable, true);
      assert.equal(md.patchBlock(pinned, again, {}), pinned);
    }
  });

  it("an item anchor ends its first own paragraph, not a nested block, second paragraph or code", () => {
    for (const tail of ["\n  - child", "\n\n  Second", "\n  > quote", "\n  ```\n  code\n  ```"]) {
      const lead = "- @alice please review\n  before Friday";
      const raw = lead + tail;
      const [record] = md.scanMarkdown("Notes/l.md", raw, null, members);
      const pinned = md.patchBlock(raw, record, {});
      assert.equal(pinned, lead + " ^orbit-" + record.id + tail);
      assert.equal(md.scanMarkdown("Notes/l.md", pinned, null, members)[0].id, record.id);
    }
  });

  it("a paragraph of its own gets its ID at the end of its last line", () => {
    const raw = "# Unlisted\n\nLine one\nLine two @bob\nLine three\n";
    const records = md.scanMarkdown("Notes/p.md", raw, null, members);
    const para = records.find(r => r.source.structure === "paragraph");
    assert.ok(para, "expected standalone paragraph item for @bob");
    assert.equal(para.source.anchorLine, para.source.endLine);

    const patched = md.patchBlock(raw, para, { title: "Line one" }, false, members);
    const patchedLines = patched.split("\n");
    assert.match(patchedLines[para.source.endLine], new RegExp(`\\^orbit-${para.id}$`));
  });

  it("a mention in a table is found, and its ID goes below the table, never into a row or onto a code fence", () => {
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

    const fencedPara = "Intro @alice\n```js\nconsole.log(1);\n```\n";
    const fenceRecords = md.scanMarkdown("Notes/fence.md", fencedPara, null, members);
    assert.equal(fenceRecords.length, 1);
    const patchedFence = md.patchBlock(fencedPara, fenceRecords[0], { title: "Intro @alice" }, false, members);
    assert.ok(!patchedFence.includes("```js ^orbit-"));
  });

  it("a callout keeps its type and fold mark, and its ID goes below its title", () => {
    const raw = "> [!warning]+ Check deploy @alice\n> Verify rollback plan\n";
    const records = md.scanMarkdown("Notes/callout.md", raw, null, members);
    assert.equal(records.length, 1);
    assert.equal(records[0].source.structure, "blockquote");

    const updated = md.patchBlock(raw, records[0], {}, false, members);
    const lines = updated.split("\n");
    assert.match(lines[0], /^> \[!warning\]\+ Check deploy @alice$/);
    assert.ok(!lines[0].includes("orbit-container-id:"), "container id belongs on callout body quote line");
    assert.match(lines[1], new RegExp(`^> Verify rollback plan <!-- orbit-container-id:${records[0].id} -->$`));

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

  it("a callout that holds only its title keeps the ID on the line below it, and that line stays part of its recorded text", () => {
    const scan = text => md.scanMarkdown("Notes/callout.md", text, null, members);
    for (const tail of ["", "\n", "\n\nNext\n", "\n>\n\nNext\n", "\n> <!-- remark -->\nNext\n", "\n\n\n> [!tip] Another\n"]) for (const eol of ["\n", "\r\n"]) {
      const raw = `> [!question] Ready? @bob${tail}`.replaceAll("\n", eol), [mention] = scan(raw);
      const pinned = md.patchBlock(raw, mention, {}, false, members), [again] = scan(pinned);
      assert.equal(again.source.stable, true, JSON.stringify(pinned));
      assert.ok(again.source.text.endsWith(`<!-- orbit-container-id:${mention.id} -->`), JSON.stringify(again.source.text));
      assert.equal(md.patchBlock(pinned, again, {}, false, members), pinned);
      assert.equal(scan(pinned.replace("Ready?", "Ready on Friday?"))[0].id, mention.id);
    }
  });

  it("an empty checkbox keeps its own ID and an empty name when it is checked, and the item inside it stays another task", () => {
    const raw = "- [ ] \n  - [ ] Deliver @alice\n", [parent, child] = md.scanMarkdown("Notes/empty.md", raw, null, members), next = md.patchBlock(raw, parent, { status: "done" }, false, members);
    assert.equal(next, `- [x] ^orbit-${parent.id}\n  - [ ] Deliver @alice\n`);
    const [after, inner] = md.scanMarkdown("Notes/empty.md", next, null, members);
    assert.deepEqual([after.id, after.values.title, after.values.status, after.source.stable], [parent.id, parent.values.title, "done", true]);
    assert.deepEqual([inner.id, inner.values.title, inner.values.status, inner.parentId], [child.id, child.values.title, "todo", parent.id]);
  });

  it("a list item that begins with a code fence gets its ID below the fence and is found once when the note is read again", () => {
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

  it("placing a vote does not load the task scanner", () => {
    const sandbox = loader.createSandbox({});
    const { placeBlock } = sandbox.source("orbit-core/collab/placement.js");
    assert.equal(placeBlock("Intro\n", {}, { block: "Vote" }).text, "Intro\n\nVote\n");
    assert.ok(!sandbox.loaded().some(file => /[\\/]markdown[\\/]markdown\.js$/.test(file)));
  });

  it("a byte order mark does not hide the opening fence or heading from vote placement", () => {
    const vote = { block: "Vote" };
    for (const marker of ["```", "~~~"]) {
      const open = "\uFEFF" + marker + "js\r\nExample\r\n", closed = open + marker + "\r\n";
      assert.throws(() => placement.placeBlock(open, {}, vote), err => err.code === "invalid" && err.values.line === 1);
      assert.deepEqual(placement.placeBlock(closed, {}, vote), { text: closed + "\r\nVote\r\n", line: 5 });
      assert.equal(placement.blockedAt(open), true);
      assert.equal(placement.blockedAt(closed), false);
    }
    const start = "\uFEFF# Plan\r\n";
    assert.equal(placement.placeBlock(start, { heading: "Plan" }, vote).text, start + "\r\nVote\r\n");
  });

  it("placing a vote keeps mixed line endings on both sides and at the start or end of a note", () => {
    const raw = "\uFEFFIntro\r\nPlan\nTail", vote = { block: "~~~orbit-decision\nid\n~~~" };
    assert.deepEqual(placement.placeBlock(raw, { line: 2 }, vote), { text: "\uFEFFIntro\r\nPlan\n\n" + vote.block + "\n\nTail", line: 4 });
    assert.equal(placement.placeBlock(raw, { line: 0 }, vote).text, "\uFEFF" + vote.block.replace(/\n/g, "\r\n") + "\r\n\r\n" + raw.slice(1));
    assert.equal(placement.placeBlock(raw, {}, vote).text, raw + "\n\n" + vote.block);
    assert.equal(placement.placeBlock("", {}, vote).text, vote.block + "\n");
  });

  it("nothing is placed in the properties or in code, and a block placed in a callout keeps the callout's quote marks", () => {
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

function memberTaskFile(tasks) {
  let raw = `---\norbit_kind: personal-tasks\n---\n\n${personalTasks.emptyRegion("\n")}`;
  for (let index = 0; index < tasks; index++) {
    const id = `${(index + 0x10000000).toString(16)}-0000-4000-8000-000000000000`;
    raw = personalTasks.appendTask(raw, { version: 1, id, status: "todo", owner: "alice", title: `Task ${index}`, assignees: ["alice"], editors: [], permission: "team", priority: "none" }, `Description ${index}`);
  }
  return raw;
}

const MEMBER_TASK_PATH = "Team/Alice (@alice)/任务与待办.md";

describe("conflicts, protected text, the @ completion and the work of one scan", () => {
  it("a setext heading underlined with seven = is no Git conflict; the three markers in order are", () => {
    assert.equal(md.hasConflictMarkers("Project title\n=======\n\n- [ ] Ship it @bob\n"), false);
    assert.equal(md.hasConflictMarkers(">>>>>>> a seven-level quote\n"), false);
    assert.equal(md.hasConflictMarkers("=======\n<<<<<<< ours\n>>>>>>> theirs\n"), false);
    assert.equal(md.hasConflictMarkers("<<<<<<< ours\nmine\n=======\ntheirs\n>>>>>>> theirs\n"), true);
    assert.equal(md.hasConflictMarkers("<<<<<<< HEAD\r\na\r\n=======\r\nb\r\n>>>>>>> branch\r\n"), true);
    assert.deepEqual(md.scanMarkdown("Notes/s.md", "Project title\n=======\n\n- [ ] Ship it @bob\n", null, members).map(record => record.assignees), [["bob"]]);
    assert.throws(() => md.scanMarkdown("Notes/c.md", "<<<<<<< ours\n- [ ] a @bob\n=======\n- [ ] b\n>>>>>>> theirs\n", null, members), /conflict markers/);
  });

  it("task, link, mention and vote readers agree when code, math and comments leave a quote or list", () => {
    const { parseDocument } = require("../markdown/doc-ast");
    const { scanLineProtection } = require("../markdown/fences");
    const { scanContainerProtection } = require("../markdown/markdown");
    const cases = [
      ["> ```", "> "], ["> $$", "> "], ["> %%", "> "], ["> <!--", "> "],
      ["- ~~~", "  "], ["- step\n  ```js", "  "], ["1. $$", "   "], ["- %%", "  "], ["- <!--", "  "],
    ];
    for (const [start, prefix] of cases) {
      const text = start + "\n" + prefix + "- [ ] hidden @alice [[Hidden]]\n# Live\n- [ ] shown @bob [[Shown]]";
      const lines = text.split("\n"), at = lines.length - 3;
      const ast = parseDocument(text);
      assert.deepEqual(ast.links.map(link => link.target), ["Shown"], start);
      assert.deepEqual(ast.headings.map(h => h.text), ["Live"], start);
      assert.deepEqual(md.mentions(text, members), ["bob"], start);
      assert.deepEqual(md.scanMarkdown("Notes/literal.md", text, null, members).map(r => r.assignees), [["bob"]], start);
      for (const flags of [scanLineProtection(lines), scanContainerProtection(lines)]) {
        assert.deepEqual(flags.slice(at).map(f => f.protected), [true, false, false], start);
      }
      assert.deepEqual(placement.layout(lines).blocked.slice(at), [true, false, false], start);
    }
  });

  it("an inline comment ends at a paragraph break, while one on a line of its own stays open", () => {
    for (const marker of ["%%", "<!--"]) for (const before of ["Text ", ""]) {
      const raw = before + marker + " hidden\n\n- [ ] Live @bob [[Visible]]";
      assert.deepEqual(md.mentions(raw, members), before ? ["bob"] : []);
      assert.deepEqual(md.scanMarkdown("Notes/a.md", raw, null, members).map(r => r.nativeKind), before ? ["todo"] : []);
      assert.deepEqual(require("../markdown/doc-ast").extractLinks(raw).map(l => l.target), before ? ["Visible"] : []);
      assert.equal(placement.blockedAt(raw), !before);
    }
  });

  it("a new code or math block ends an unfinished inline aside, not the other way round", () => {
    for (const marker of ["~~~md", "```js", "$$", "<!--", "%% private"]) {
      const raw = "Intro %% unfinished\n" + marker + "\n\n- [ ] hidden @alice [[Hidden]]";
      assert.equal(placement.blockedAt(raw), true, marker);
      assert.deepEqual(md.mentions(raw, members), [], marker);
      assert.deepEqual(require("../markdown/doc-ast").extractLinks(raw), [], marker);
      assert.deepEqual(md.scanMarkdown("Notes/a.md", raw, null, members).map(r => r.nativeKind), [], marker);
    }
  });

  it("text after a display formula still respects literal comments", () => {
    for (const raw of ["$$x$$ %% @alice %% @bob", "$$\nx$$ <!-- @alice --> @bob"]) {
      assert.deepEqual(md.mentions(raw, members), ["bob"]);
    }
  });

  it("a standalone math opener after prose starts its own block even if the prose also contains dollars", () => {
    const raw = "Plan $$ text\n$$\n\n- [ ] hidden @alice";
    assert.deepEqual(md.mentions(raw, members), []);
    assert.equal(placement.blockedAt(raw), true);
  });

  it("inline code cannot start a hidden section, and only a live link on a mixed line is indexed", () => {
    const text = "Use `%%` and `<!--`\n<!--\n[[Hidden]]\n-->\n[[One]] <!-- [[Two]] --> %% [[Three]] %% [[Four]]";
    const ast = require("../markdown/doc-ast").parseDocument(text);
    assert.deepEqual(ast.links.map(link => link.target), ["One", "Four"]);
    assert.deepEqual(require("../markdown/doc-ast").extractLinks("%% [[Hidden]] %% [[Shown]]").map(l => l.target), ["Shown"]);
    assert.deepEqual(placement.layout(text.split("\n")).blocked, [false, true, true, false, false]);
    assert.equal(placement.blockedAt("$$\nx = 1"), true);
    assert.equal(placement.blockedAt("$$\nx = 1$$"), false);
  });

  it("the @ completion context ignores comment openers inside fences and follows Obsidian comments and display math", () => {
    assert.deepEqual(md.lineContext("```html\n<!-- x\n```\nnow"), { fence: null, yaml: false, comment: false });
    assert.deepEqual(md.lineContext("<!-- a\nb --> c <!-- d\nnow"), { fence: null, yaml: false, comment: true });
    assert.deepEqual(md.lineContext("<!-- a -->\nnow"), { fence: null, yaml: false, comment: false });
    assert.deepEqual(md.lineContext("%%\nhidden\nnow"), { fence: null, yaml: false, comment: true });
    assert.deepEqual(md.lineContext("%% done %%\nnow"), { fence: null, yaml: false, comment: false });
    assert.deepEqual(md.lineContext("$$\nx = 1\nnow"), { fence: "$$", yaml: false, comment: false });
    assert.deepEqual(md.lineContext("- ```js\n  code"), { fence: "```", yaml: false, comment: false });
    assert.deepEqual(md.lineContext("---\ntitle: x\nnow"), { fence: null, yaml: true, comment: false });
    assert.deepEqual(md.lineContext("---\ntitle: x\n---\n```\nnow"), { fence: "```", yaml: false, comment: false });
  });

  it("nested quotes do not rescan assignments or hash every suffix of the same line", () => {
    const work = depth => {
      let keys = 0;
      class CountingMap extends Map {
        set(key, value) {
          if (typeof key === "string") keys += key.length;
          return super.set(key, value);
        }
      }
      const { scanMarkdown } = loader.createSandbox({}, { globals: { Map: CountingMap } }).source("orbit-core/collab/markdown.js");
      const raw = "> > >>".repeat(depth) + " - [ ] Send @alice";
      const assignments = countWork(String.prototype, "includes", () => { scanMarkdown("Notes/quote.md", raw, null, members); }, (text, [found]) => (found === "@" ? text.length : 0));
      return { assignments, keys };
    };
    const small = work(100), large = work(200);
    for (const key of ["assignments", "keys"]) assert.ok(small[key] > 0 && large[key] <= small[key] * 2.5, `${key}: ${small[key]} to ${large[key]} characters`);
  });

  it("member task line numbers come from one line index, so their cost grows with the file, not with tasks times the file", () => {
    for (const tasks of [100, 200]) {
      const raw = memberTaskFile(tasks);
      let records = [];
      const splitChars = countWork(String.prototype, "split", () => {
        records = md.scanMarkdown(MEMBER_TASK_PATH, raw, () => ({ orbit_kind: "personal-tasks" }), members);
      }, (text, [separator]) => (separator === "\n" ? text.length : 0));
      assert.equal(records.length, tasks);
      assert.ok(splitChars <= 2 * raw.length, `split read ${splitChars} characters for a ${raw.length}-character file`);
    }
    const raw = memberTaskFile(3);
    const lines = raw.split("\n");
    for (const record of md.scanMarkdown(MEMBER_TASK_PATH, raw, () => ({ orbit_kind: "personal-tasks" }), members)) {
      assert.match(lines[record.source.primaryLine], /^- \[ \] Task \d/);
      assert.ok(record.source.line <= record.source.primaryLine && record.source.primaryLine <= record.source.endLine);
      assert.equal(lines.slice(record.source.line, record.source.endLine + 1).join("\n"), record.source.text);
    }
  });

  it("a scan hashes a note without CRLF or byte order mark once, and uses the hashes its caller already holds", () => {
    const raw = `# Title\n\n${"Plain words ".repeat(400)}\n\n- [ ] Ship @bob\n`;
    const documentHash = md.digest(raw);
    const scan = (text, known) => {
      const { hashed, builtins } = countingCrypto();
      const [{ source }] = loader.createSandbox({}, { builtins }).source("orbit-core/collab/markdown.js").scanMarkdown("Notes/h.md", text, null, members, known);
      return { source, wholeNotes: hashed.filter(data => data.length > 2000).length };
    };
    assert.equal(scan(raw).wholeNotes, 1);
    assert.equal(scan(raw.replace(/\n/g, "\r\n")).wholeNotes, 2);
    const { source, wholeNotes } = scan(raw, { documentHash, editorHash: documentHash });
    assert.deepEqual([source.documentHash, source.editorHash, wholeNotes], [documentHash, documentHash, 0]);
    assert.equal(md.scanMarkdown("Notes/h.md", raw, null, members, { documentHash: "not a hash" })[0].source.documentHash, documentHash);
  });

  it("a mention inside display math or an Obsidian comment never assigns the task that holds it", () => {
    const records = md.scanMarkdown("Notes/m.md", "Intro\n\n%%\n- [ ] hidden task @bob\n%%\n\n- [ ] visible @bob\n\n- [ ] $$x @alice$$ maths\n", null, members);
    assert.deepEqual(records.filter(record => record.values.title !== "hidden task").map(record => [record.values.title, record.assignees]), [["visible", ["bob"]], ["$$x @alice$$ maths", []]]);
    assert.ok(records.every(record => !record.assignees.includes("bob") || record.values.title === "visible"));
  });

  it("tasks and mentions after display math closed after content on its line stay in the index", () => {
    for (const raw of ["$$\na = b\nc = d$$\n\n- [ ] Ship @bob\n", "$$a = b\nc = d$$\n\n- [ ] Ship @bob\n", "$$E=mc^2$$ is famous\n\n- [ ] Ship @bob\n"]) {
      assert.deepEqual(md.scanMarkdown("Notes/m.md", raw, null, members).map(record => [record.nativeKind, record.assignees]), [["todo", ["bob"]]]);
    }
  });

  it("a task inside an Obsidian %% comment block is not a task", () => {
    const records = md.scanMarkdown("Notes/m.md", "Intro\n\n%%\n- [ ] hidden task @bob\n%%\n\n- [ ] visible @bob\n", null, members);
    assert.deepEqual(records.map(record => record.values.title), ["visible"]);
  });

  it("a decision block put in at the cursor reads its line up to the cursor column, never the column as text", () => {
    const lines = ["Intro", "```js", "code", "```", "<!-- c", "x", "-->", "%%", "y", "%%", "end"];
    const byLine = { getLine: index => lines[index] };
    const byRange = { getRange: (from, to) => lines.slice(0, to.line).concat(lines[to.line].slice(0, to.ch)).join("\n") };
    for (const [line, blocked] of [[1, true], [3, false], [4, true], [6, false], [7, true], [9, false], [10, false]]) {
      assert.equal(placement.blockedAtLine(byLine, line, lines[line].length), blocked, `getLine, line ${line}`);
      assert.equal(placement.blockedAtLine(byRange, line, lines[line].length), blocked, `getRange, line ${line}`);
      assert.equal(placement.blockedAtLine(byLine, line, lines[line]), blocked, `text before the cursor, line ${line}`);
    }
    assert.equal(placement.blockedAtLine(byLine, 1, 2), false);
  });
});
