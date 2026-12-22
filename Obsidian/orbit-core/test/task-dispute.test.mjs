import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const tasks = require("../collab/personal-tasks.js");
const { mergeTaskNotes } = require("../collab/task-note-merge.js");
const { disputeOf } = require("../collab/task-dispute.js");
const { mergeNote, mergeText, matches } = require("../../orbit-sync/src/merge.js");

const PATH = "团队/成员与分工/Bob B (@bob)/任务与待办.md";
const id = index => `${String(index).padStart(8, "0")}-0000-4000-8000-${String(index).padStart(12, "0")}`;
const task = (index, extra = {}) => ({
  version: 1, id: id(index), owner: "bob", title: `Task ${index}`, status: "todo", assignees: ["bob"], editors: [], permission: "team", priority: "none",
  parentId: "", due: "", rank: index, createdAt: "2026-12-22T09:00:00.000Z", createdBy: "bob", updatedAt: "2026-12-22T09:00:00.000Z", updatedBy: "bob", ...extra,
});
const note = (...list) => list.reduce((raw, { description = "", ...data }) => tasks.appendTask(raw, data, description, { path: PATH }), `---\nOwner: bob\n---\n\n# Tasks\n\n${tasks.emptyRegion()}`);
const change = (raw, index, patch) => tasks.updatePersonalTask(raw, id(index), patch, { path: PATH });
const line = (raw, index, words) => raw.replace(new RegExp(`^(- \\[.\\] ).*( \\^orbit-${id(index)})$`, "m"), `$1${words}$2`);
const read = raw => new Map(tasks.parsePersonalTasks(raw).tasks.map(item => [item.data.id, item]));
const stateOf = item => ({ status: item.data.status, box: item.checkbox, section: item.section });
const stamp = { updatedAt: "2026-12-22T09:00:09.000Z", updatedBy: "alice" }, options = { path: PATH, stamp };
const withoutRegion = raw => raw.replace(/<!-- orbit-content:begin -->\n[\s\S]*?<!-- orbit-content:end -->\n/, "");

function conflictOf(base, ours, theirs) {
  const { text, conflicts } = mergeTaskNotes(base, ours, theirs, { path: PATH, mergeNote, mergeText, matches });
  assert.equal(conflicts.length, 1);
  return { text, record: conflicts[0], dispute: disputeOf(conflicts[0]) };
}

describe("a conflict record tells which task and which part it is about, and what stands on each side", () => {
  const base = note(task(2), task(1, { description: "First.\n\nSecond." }));

  it("a field, words in the line, a passage of the description and words beside the task each name their task and their part", () => {
    const beside = words => base.replace("<!-- orbit-content:begin -->", `${words}\n<!-- orbit-content:begin -->`);
    for (const [ours, theirs, part, sides] of [
      [change(base, 1, { due: "2026-12-30" }), change(base, 1, { due: "2026-12-31" }), "field", [[{ field: "due", value: "2026-12-30" }], [{ field: "due", value: "2026-12-31" }]]],
      [line(base, 1, "Task 1 today"), line(base, 1, "Task 1 tomorrow"), "line", [[{ text: "Task 1 today" }], [{ text: "Task 1 tomorrow" }]]],
      [change(base, 1, { description: "First.\n\nMine." }), change(base, 1, { description: "First.\n\nTheirs." }), "description", [[{ text: "Mine.\n" }], [{ text: "Theirs.\n" }]]],
      [beside("Ask Lin."), beside("Ask Lin today.").replace("Ask Lin today.", "Call Wang."), "beside", null],
    ]) {
      if (!sides) { assert.deepEqual(mergeTaskNotes(base, ours, theirs, { path: PATH, mergeNote, mergeText, matches }).conflicts, []); continue; }
      const { dispute } = conflictOf(base, ours, theirs);
      assert.deepEqual([dispute.id, dispute.title, dispute.part, dispute.sides], [id(1), "Task 1", part, sides]);
    }
    const written = beside("Ask Lin."), { dispute } = conflictOf(written, written.replace("Ask Lin.", "Ask Wang."), written.replace("Ask Lin.", "Ask Zhou."));
    assert.deepEqual([dispute.id, dispute.part, dispute.sides.map(([piece]) => piece.text.trim())], [id(1), "beside", ["Ask Wang.", "Ask Zhou."]]);
  });

  it("a whole task shows its line, the fields that differ and its text, without the marks and the data that Orbit keeps in the note", () => {
    const torn = withoutRegion(base), { record, dispute } = conflictOf(torn, line(torn, 1, "Task 1 today"), line(change(torn, 1, { due: "2026-12-31", status: "done" }), 1, "Task 1 tomorrow"));
    assert.deepEqual(record.pointer, [{ id: id(1), title: "Task 1" }]);
    assert.deepEqual([dispute.id, dispute.part, dispute.keys.sort()], [id(1), "task", ["due", "status"]]);
    assert.deepEqual(dispute.sides, [
      [{ text: "- [ ] Task 1 today" }, { field: "due", value: "" }, { field: "status", value: "todo" }],
      [{ text: "- [x] Task 1 tomorrow" }, { field: "due", value: "2026-12-31" }, { field: "status", value: "done" }],
    ]);
  });

  it("a record of the whole list shows only the tasks that differ and the text around them when that differs", () => {
    const ours = change(base, 1, { due: "2026-12-30" }), theirs = change(base, 1, { due: "2026-12-31" }), { part, id: named, sides } = disputeOf({ kind: "frontmatter", ours, theirs });
    assert.deepEqual([part, named], ["list", ""]);
    assert.deepEqual(sides.map(pieces => pieces.filter(piece => piece.field)), [[{ field: "due", value: "2026-12-30" }], [{ field: "due", value: "2026-12-31" }]]);
    assert.doesNotMatch(JSON.stringify(sides), /Task 2|orbit-|# Tasks/);
    assert.match(JSON.stringify(disputeOf({ kind: "frontmatter", ours, theirs: theirs.replace("# Tasks", "# Work") }).sides), /# Tasks.*# Work/);
  });

  it("a record that an earlier build wrote about the managed lines of a task is read the same way", () => {
    const ours = change(change(base, 1, { due: "2026-12-30" }), 2, { priority: "low" }), theirs = change(base, 1, { due: "2026-12-31", updatedAt: "2026-12-23T09:00:00.000Z" });
    const [data, readable] = mergeNote(base, ours, theirs).conflicts.map(disputeOf);
    assert.deepEqual([data.id, data.title, data.part, data.keys, data.sides], [id(1), "Task 1", "passage", ["due"], [[{ field: "due", value: "2026-12-30" }], [{ field: "due", value: "2026-12-31" }]]]);
    assert.deepEqual([readable.id, readable.sides.map(([piece]) => piece.text)], ["", ["负责：@bob · 截止：2026-12-30", "负责：@bob · 截止：2026-12-31"]]);
    assert.equal(data.choose, undefined);
  });

  it("other records are no record of a task", () => {
    for (const record of [{ kind: "frontmatter", ours: "status: draft", theirs: "status: done" }, { kind: "text", ours: "one", theirs: "two" }, { kind: "json", pointer: [{ id: "n1" }, "text"], ours: "\"a\"", theirs: "\"b\"" }, { kind: "deleted" }]) {
      assert.equal(disputeOf({ quote: "", ...record }), null);
    }
  });

  it("a damaged record offers nothing to take and never throws", () => {
    for (const record of [{ pointer: [{ id: id(1) }, "due"], ours: "\"due\":", theirs: "}{" }, { pointer: [{ id: id(1) }, { text: 5 }], ours: "a", theirs: "b" }, { pointer: ["x"], ours: "<!-- orbit-task:{ -->", theirs: "" }, { pointer: [null, null], ours: "", theirs: "" }]) {
      assert.equal(disputeOf({ kind: "frontmatter", ...record })?.choose, undefined);
    }
  });
});

describe("taking the other version of a disputed field", () => {
  const base = note(task(1), task(2));

  it("changes the field, the box, the section and the readable line together", () => {
    const ours = change(base, 1, { status: "in-progress", due: "2026-12-30" }), other = (patch, from = base) => conflictOf(from, change(from, 1, { status: "in-progress", due: "2026-12-30" }), change(from, 1, patch));
    const finished = other({ status: "done", due: "2026-12-30" }), chosen = read(finished.dispute.choose(finished.text, options)).get(id(1));
    assert.deepEqual([stateOf(chosen), chosen.data.updatedBy], [{ status: "done", box: "x", section: "done" }, "alice"]);
    const dated = other({ status: "in-progress", due: "2026-12-31" });
    assert.match(dated.dispute.choose(dated.text, options), /截止：2026-12-31 <!-- orbit-meta -->/);
    assert.equal(dated.dispute.choose(change(ours, 1, { due: "2027-01-05" }), options), null, "the field changed since");
    assert.equal(dated.dispute.choose(tasks.removeBlocks(ours, [id(1)]).raw, options), null, "the task left the note");
  });

  it("the other title never takes away words that were typed into the task's line after the conflict", () => {
    const { text, dispute } = conflictOf(base, change(base, 1, { title: "Mine" }), change(base, 1, { title: "Theirs" })), chosen = read(dispute.choose(line(text, 1, "Mine 下午请联系林老师"), options)).get(id(1));
    assert.deepEqual([chosen.data.title, chosen.shown], ["Theirs", "Theirs 下午请联系林老师"]);
  });
});

describe("taking the other words of a task's line", () => {
  const base = note(task(1, { due: "2026-12-30" }), task(2)), { text, dispute } = conflictOf(base, line(base, 1, "Task 1，等小林"), line(base, 1, "Task 1，周五前"));

  it("leaves exactly the words that the record shows, under the title that the task has by then, and touches nothing else", () => {
    const next = dispute.choose(text, options), chosen = read(next).get(id(1));
    assert.deepEqual([chosen.shown, next], ["Task 1，周五前", text.replace("Task 1，等小林", "Task 1，周五前")]);
    const later = change(change(text, 1, { title: "发布", status: "done" }), 2, { due: "2026-12-31" });
    assert.deepEqual([read(dispute.choose(later, options)).get(id(1))].map(item => [item.shown, item.data.status, item.data.due]), [["发布，周五前", "done", "2026-12-30"]]);
    assert.equal(dispute.choose(next, options), next, "the same choice on a second device is no change since the conflict");
  });

  it("is refused once somebody has typed on in the line", () => assert.equal(dispute.choose(line(text, 1, "Task 1，等小林和小王"), options), null));
});

describe("taking the other side's whole task", () => {
  const conflict = (base, onTheirs = raw => raw) => conflictOf(withoutRegion(base), line(withoutRegion(base), 1, "原文"), onTheirs(line(withoutRegion(base), 1, "新文")));
  const beside = "Words beside the task.\n", written = raw => raw.replace(/(^负责：@bob.*<!-- orbit-meta -->\n)/m, `$1\n${beside}`);

  it("takes a task of any length, with its status and its place, while nobody has changed it", () => {
    for (const size of [10, 5000]) {
      const base = note(task(2), task(1)).replace(/(^负责：@bob.*<!-- orbit-meta -->\n)/m, `$1\n${"长".repeat(size)}\n`), { text, dispute } = conflict(base, raw => change(raw, 1, { status: "in-review", due: "2026-12-31" })), next = dispute.choose(text, options), chosen = read(next).get(id(1));
      assert.deepEqual([chosen.shown, stateOf(chosen), chosen.data.due, chosen.data.updatedBy, chosen.text.includes("长".repeat(size))], ["新文", { status: "in-review", box: " ", section: "in-review" }, "2026-12-31", "alice", true]);
      assert.deepEqual([...read(next).values()].map(item => item.data.title).sort(), ["Task 1", "Task 2"]);
      assert.ok(dispute.choose(next, options), "the same choice on a second device is no change since the conflict");
    }
  });

  it("does not mind what Orbit writes into the block by itself, and refuses once a person has changed the task or taken it away", () => {
    const { text, dispute } = conflict(written(note(task(2), task(1, { due: "2026-12-30" }))));
    assert.ok(dispute.choose(text.replace("截止：2026-12-30 <!--", "截止：2026-12-30 · 负责：@bob <!--"), options));
    for (const later of [change(text, 1, { priority: "high" }), line(text, 1, "原文，周五前"), text.replace(beside, "Other words.\n"), tasks.removeBlocks(text, [id(1)]).raw]) assert.equal(dispute.choose(later, options), null);
  });

  it("refuses when a member has only split a paragraph of the description since: a blank line is something they wrote", () => {
    const base = note(task(1, { description: "Intro\nEnd" }), task(2)), [ours, theirs] = ["原文", "新文"].map(words => read(line(base, 1, words)).get(id(1)).text), text = line(base, 1, "原文");
    const dispute = disputeOf({ kind: "frontmatter", pointer: [{ id: id(1), title: "Task 1" }], ours, theirs });
    assert.equal(read(dispute.choose(text, options)).get(id(1)).shown, "新文");
    assert.equal(dispute.choose(text.replace("Intro\nEnd", "Intro\n\nEnd"), options), null);
  });
});
