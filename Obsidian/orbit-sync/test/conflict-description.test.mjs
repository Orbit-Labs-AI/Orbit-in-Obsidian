import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const tasks = require("../../orbit-core/collab/personal-tasks.js");
const { mergeNote, mergeFile } = require("../src/merge.js");
const { describeConflict } = require("../src/conflict-description.js");

const PATH = "团队/成员与分工/Bob B (@bob)/任务与待办.md";
const id = index => `0000000${index}-0000-4000-8000-000000000000`;
const record = fields => ({ kind: "text", quote: "", theirs: "", ours: "", prefix: "", suffix: "", from: 0, to: 0, copyPath: "", pointer: null, ...fields });
const recordsOf = conflicts => conflicts.map(({ ours, ...entry }) => record({ quote: ours, ours, ...entry }));
const note = (...list) => list.reduce((raw, [index, patch]) => tasks.appendTask(raw, {
  version: 1, id: id(index), owner: "bob", title: `Task ${index}`, status: "todo", assignees: ["bob"], editors: [], permission: "team", priority: "none", due: "", createdAt: "2026-12-22T09:00:00.000Z", updatedAt: "2026-12-22T09:00:00.000Z", updatedBy: "bob", ...patch,
}, "", { path: PATH }), "---\nOwner: bob\n---\n\n# Tasks\n");
const change = (raw, index, patch) => tasks.updatePersonalTask(raw, id(index), patch, { path: PATH });
const field = (key, value) => JSON.stringify({ [key]: value }).slice(1, -1);
const sides = (told, keys = ["kept", "other"]) => keys.map(key => told[key]);

describe("one description of a conflict, from which the card is drawn", () => {
  it("every field of a task reads as words: names of tasks, pages and people, never data or IDs", () => {
    const titles = { [id(2)]: "Design", [id(3)]: "Print", [id(4)]: "Which printer?" }, titleOf = key => titles[key] || "";
    for (const [key, mine, other, expected] of [
      ["blockedBy", [id(2)], [id(2), id(3)], ["Design", "Design、Print"]], ["related", [], [id(3)], ["", "Print"]], ["decisionId", "", id(4), ["", "Which printer?"]],
      ["assignees", ["bob"], ["bob", "carol"], ["@bob", "@bob、@carol"]], ["editors", ["dave"], [], ["@dave", ""]], ["owner", "bob", "carol", ["@bob", "@carol"]],
      ["links", ["Notes/Plan.md"], ["Notes/Budget.md"], ["Plan", "Budget"]], ["labels", ["a", "b"], ["c"], ["a、b", "c"]], ["archived", false, true, ["No", "Yes"]], ["due", "2026-12-30", "", ["2026-12-30", ""]],
      ["permission", "team", "owner", ["Team", "Owner only"]], ["later", "one", "two", ["one", "two"]], ["later", { a: 1 }, "two", ["(cannot be shown here)", "two"]],
    ]) {
      const told = describeConflict(record({ kind: "frontmatter", pointer: [{ id: id(1), title: "Ship" }, key], ours: field(key, mine), quote: field(key, mine), theirs: field(key, other) }), { titleOf });
      assert.deepEqual(sides(told), expected, key);
      assert.deepEqual([told.choices, told.note], [["keep", "theirs"], ""], key);
    }
  });

  it("what an earlier build recorded about the managed lines of a task reads as words too, and both versions at once are not on offer", () => {
    const base = note([2], [1]), [data, readable] = recordsOf(mergeNote(base, change(base, 1, { due: "2026-12-30", updatedAt: "2026-12-22T10:00:00.000Z" }), change(base, 1, { due: "2026-12-31", updatedAt: "2026-12-22T11:00:00.000Z" })).conflicts).map(entry => describeConflict(entry));
    assert.deepEqual([data.about, ...sides(data), data.choices], ["Task · Task 1", "Due date: 2026-12-30", "Due date: 2026-12-31", ["keep", "theirs"]]);
    assert.deepEqual([readable.about, ...sides(readable), readable.choices], ["Task list", "负责：@bob · 截止：2026-12-30", "负责：@bob · 截止：2026-12-31", ["keep", "theirs"]]);
    const stamps = recordsOf(mergeNote(base, change(base, 1, { updatedAt: "2026-12-22T10:00:00.000Z" }), change(base, 1, { updatedAt: "2026-12-22T11:00:00.000Z" })).conflicts).map(entry => describeConflict(entry));
    for (const told of stamps) assert.match(told.note, /read the same|cannot be shown/);
  });

  it("a side that holds nothing but marks of Orbit is neither called removed nor offered", () => {
    const mark = "<!-- orbit-content:begin -->\n", told = (mine, other) => describeConflict(record({ kind: "frontmatter", ours: mine, quote: mine, theirs: other }));
    assert.deepEqual([...sides(told(mark, "Words.\n")), told(mark, "Words.\n").choices], ["(cannot be shown here)", "Words.", ["keep", "theirs"]]);
    assert.deepEqual([...sides(told("Words.\n", mark)), told("Words.\n", mark).choices], [null, null, ["keep"]]);
    assert.deepEqual(sides(told(`${mark}Words.\n`, "")), ["Words.", ""]);
  });

  it("the heading of a section and the words around the tasks are told without their marks", () => {
    const base = note([1]), renamed = words => base.replace("## 待处理 <!--", `## ${words} <!--`);
    const [told] = recordsOf(mergeFile({ path: PATH, base: Buffer.from(base), ours: Buffer.from(renamed("今天")), theirs: Buffer.from(change(renamed("本周"), 1, { due: "2026-12-31" })), theirsLogin: "alice" }).conflicts).map(entry => describeConflict(entry));
    assert.deepEqual([told.about, ...sides(told), told.choices], ["Task list", "## 今天", "## 本周", ["keep", "theirs"]]);
  });

  it("the lines beside a passage are words that somebody wrote, never a mark of Orbit", () => {
    const plain = describeConflict(record({ quote: "Mine.\n", theirs: "Theirs.\n", prefix: "# Plan\n\n", suffix: "\n- next\n" }));
    assert.deepEqual([...sides(plain, ["before", "after"]), plain.about, plain.effect], ["Plan", "next", "", ""]);
    const base = tasks.updatePersonalTask(note([2], [1]), id(1), { description: "First.\n\nMiddle.\n\nLast." }, { path: PATH }), around = (mine, other) => {
      const { conflicts } = mergeFile({ path: PATH, base: Buffer.from(base), ours: Buffer.from(mine(base)), theirs: Buffer.from(other(base)), theirsLogin: "alice" });
      return recordsOf(conflicts).map(entry => sides(describeConflict(entry), ["before", "after"]));
    };
    const words = text => raw => change(raw, 1, { description: text }), beside = text => raw => raw.replace(`^orbit-${id(1)}\n`, `^orbit-${id(1)}\n${text}\n`);
    assert.deepEqual(around(words("First by bob.\n\nMiddle.\n\nLast."), words("First by alice.\n\nMiddle.\n\nLast.")), [["", "Middle."]]);
    assert.deepEqual(around(words("First.\n\nMiddle.\n\nLast by bob."), words("First.\n\nMiddle.\n\nLast by alice.")), [["Middle.", ""]]);
    const [told] = recordsOf(mergeFile({ path: PATH, base: Buffer.from(beside("Ask.")(base)), ours: Buffer.from(beside("Ask Lin.")(base)), theirs: Buffer.from(beside("Ask Wang.")(base)), theirsLogin: "alice" }).conflicts).map(entry => describeConflict(entry));
    assert.deepEqual([told.about, ...sides(told, ["before", "after"])], ["Task · Task 1 · Text beside the task", "", ""]);
  });

  it("a version that is too long for the record is never called removed, whichever side it is", () => {
    const copyPath = "a (conflict alice 2026-12-22 0900).md";
    for (const fields of [{ quote: "Mine.\n", theirs: "" }, { quote: "", from: 40, to: 30000, theirs: "Theirs.\n" }]) {
      const told = describeConflict(record({ ...fields, copyPath }));
      assert.deepEqual([...sides(told), told.choices, told.copy], [null, null, ["keep"], true]);
      assert.match(told.note, /saved as a copy/);
    }
    assert.deepEqual(sides(describeConflict(record({ quote: "", from: 40, to: 40, theirs: "Theirs.\n" }))), ["", "Theirs.\n"]);
  });

  it("a setting offers its other value only when the record says where it stands", () => {
    const setting = fields => describeConflict(record({ kind: "json", ours: "14", quote: "14", theirs: "16", ...fields }));
    assert.deepEqual([...sides(setting({ pointer: ["size"] })), setting({ pointer: ["size"] }).choices, setting({}).choices], ["14", "16", ["keep", "theirs"], ["keep"]]);
    const structure = setting({ pointer: ["layout"], ours: '{"a":1}', theirs: '{"a":2}' });
    assert.deepEqual([...sides(structure), structure.choices], [null, null, ["keep", "theirs"]]);
    assert.match(structure.note, /structured value/);
  });
});
