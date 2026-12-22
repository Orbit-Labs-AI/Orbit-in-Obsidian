import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const tasks = require("../../orbit-core/collab/personal-tasks.js");
const { mergeFile } = require("../src/merge.js");
const { rejoinMovedTasks } = require("../src/moved-tasks.js");

const OLD = "团队/成员与分工/Bob B (@bob)/任务与待办.md", NEW = "Notes/发版任务.md", PLAN = "团队/成员与分工/Bob B (@bob)/计划.md";
const id = index => `0000000${index}-0000-4000-8000-000000000000`;
const note = (path, ...list) => list.reduce((raw, [index, patch = {}]) => tasks.appendTask(raw, {
  version: 1, id: id(index), owner: "bob", title: `Task ${index}`, status: "todo", assignees: ["bob"], editors: [], permission: "team", priority: "none", due: "", createdAt: "2026-12-22T09:00:00.000Z", updatedAt: "2026-12-22T09:00:00.000Z", updatedBy: "bob", ...patch,
}, "", { path }), "---\nOwner: bob\n---\n\n# Tasks\n");
const change = (raw, index, patch, path = OLD) => tasks.updatePersonalTask(raw, id(index), patch, { path });
const own = raw => new Map(tasks.parsePersonalTasks(raw).tasks.map(item => [item.data.id, item]));
const bytes = text => (text === null ? null : Buffer.from(text));

async function rejoin({ base, ours, theirs, result = theirs, moved, at = NEW, records = [] }) {
  const files = new Map([[OLD, bytes(result)], [at, bytes(moved)]]), asked = [];
  await rejoinMovedTasks([{ path: OLD, base: bytes(base), ours: bytes(ours), theirs: bytes(theirs) }], {
    records, read: async path => files.get(path) ?? null, put: async (path, content) => { files.set(path, content); }, drop: async path => { files.delete(path); },
    changed: async side => (side === "ours" ? [OLD, at, "Notes/other.md", "data.json"] : [OLD]), blobs: async (side, names) => new Map(names.filter(name => files.has(name)).map(name => [name, files.get(name)])),
    settle: async (path, conflicts, other, names) => { asked.push([path, conflicts.map(({ pointer, theirs: value }) => [pointer[1], value]), names]); },
  });
  return { old: files.has(OLD) ? String(files.get(OLD)) : null, moved: String(files.get(at)), asked: asked.filter(([, conflicts]) => conflicts.length) };
}

describe("a task that one side moved to another note while the other side changed it in the old one", () => {
  const base = note(OLD, [2], [1]), without = (raw, ...indexes) => tasks.removeBlocks(raw, indexes.map(id)).raw;

  it("takes the change with it, in the form of the note where it now stands, and leaves the old note", async () => {
    const theirs = change(base, 1, { due: "2026-12-31", links: [PLAN] }), windows = raw => `\uFEFF${raw.replace(/\n/g, "\r\n")}`;
    const { old, moved, asked } = await rejoin({ base, ours: without(base, 1), theirs, moved: windows(note(NEW, [1], [5])) }), task = own(moved.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n")).get(id(1));
    assert.deepEqual([[...own(old).keys()], asked], [[id(2)], []]);
    assert.deepEqual([task.data.due, task.data.links], ["2026-12-31", [PLAN]]);
    assert.ok(moved.startsWith("\uFEFF---\r\n") && !/[^\r]\n/.test(moved));
    assert.match(task.text, /文档：\[计划\]\(<\.\.\/团队\/成员与分工\/Bob B \(@bob\)\/计划\.md>\)/);
  });

  it("asks at the new place when both changed the same part, and names both notes for the authors", async () => {
    const { asked, moved } = await rejoin({ base, ours: without(base, 1), theirs: change(base, 1, { due: "2026-12-31" }), moved: note(NEW, [1, { due: "2026-12-30" }]) });
    assert.deepEqual(asked, [[NEW, [["due", '"due":"2026-12-31"']], { oursPath: NEW, theirsPath: OLD }]]);
    assert.equal(own(moved).get(id(1)).data.due, "2026-12-30");
  });

  it("the other records of the old note still name their places after the task has left", async () => {
    const start = note(OLD, [2], [1]), ours = without(change(start, 2, { title: "Mine" }), 1), theirs = change(change(start, 2, { title: "Theirs" }), 1, { due: "2026-12-31" });
    const merged = mergeFile({ path: OLD, base: bytes(start), ours: bytes(ours), theirs: bytes(theirs) }), records = merged.conflicts.map(entry => ({ path: OLD, ...entry }));
    assert.deepEqual(records.map(({ quote }) => quote), ['"title":"Mine"']);
    const { old } = await rejoin({ base: start, ours, theirs, result: String(merged.content), moved: note(NEW, [1]), records }), [{ from, to, quote, prefix, suffix, line }] = records;
    assert.deepEqual([old.slice(from, to), old.startsWith(prefix + quote + suffix, from - prefix.length), old.slice(0, from).split("\n").length - 1], [quote, true, line]);
  });

  it("stays in the old note when the new one cannot be read or does not hold it after the merge", async () => {
    const theirs = change(base, 1, { due: "2026-12-31" });
    for (const moved of [note(NEW, [1]).replace("<!-- orbit-tasks:end -->", ""), note(NEW, [5]), "# Nothing\n"]) {
      const result = await rejoin({ base, ours: without(base, 1), theirs, moved });
      assert.deepEqual([result.old, result.moved, result.asked], [theirs, moved, []]);
    }
    const copy = await rejoin({ base, ours: without(base, 1), theirs, moved: note(NEW, [1]), at: OLD.replace(".md", " (conflict alice 2026-12-22 0900).md") });
    assert.equal(copy.old, theirs, "a conflict copy is no place where tasks live");
  });

  describe("while a code block is still open in one of the notes", () => {
    const typing = (raw, index) => raw.replace(new RegExp(`(orbit-content:begin -->\\n)(\\n<!-- orbit-content:end -->\\n<!-- orbit-task:end ${id(index)})`), "$1~~~js\nrun()$2");
    const beside = (raw, index) => raw.replace(`<!-- orbit-task:end ${id(index)} -->\n`, "$&\nAsk Lin first.\n");

    it("the change follows its task when the new note can still be read with it", async () => {
      const { old, moved, asked } = await rejoin({ base, ours: without(base, 1), theirs: typing(base, 1), moved: note(NEW, [1], [5]) });
      assert.deepEqual([[...own(old).keys()], own(moved).get(id(1)).description, asked], [[id(2)], "~~~js\nrun()", []]);
    });

    for (const [where, { start = base, theirs, moved }] of Object.entries({
      "a line of text below its new place would end up in the code": { theirs: typing(base, 1), moved: beside(note(NEW, [1]), 1) },
      "its new status would take it from between such a block and a line of text": { theirs: change(base, 1, { status: "done" }), moved: beside(typing(note(NEW, [1], [5]), 5), 1) },
      "it stands between such a block and a line of text in the old note": { start: beside(note(OLD, [1], [2]), 1), theirs: change(typing(beside(note(OLD, [1], [2]), 1), 2), 1, { due: "2026-12-31" }), moved: note(NEW, [1]) },
    })) it(`the task stays in both notes, and both can be read, when ${where}`, async () => {
      assert.ok(own(theirs).has(id(1)) && own(moved).has(id(1)), "both notes can be read before the merge");
      assert.deepEqual(await rejoin({ base: start, ours: without(start, 1), theirs, moved }), { old: theirs, moved, asked: [] });
    });
  });

  it("a task that was only deleted, or that is new in the old note, is not looked for elsewhere", async () => {
    const theirs = change(note(OLD, [2], [1], [7]), 1, { due: "2026-12-31" }), { old } = await rejoin({ base, ours: without(base, 1), theirs, moved: note(NEW, [7]) });
    assert.deepEqual([...own(old).keys()].sort(), [id(1), id(2), id(7)]);
  });
});
