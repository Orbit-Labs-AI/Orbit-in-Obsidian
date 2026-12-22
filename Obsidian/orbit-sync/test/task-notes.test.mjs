import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createTeam } from "../../orbit-testkit/devices.mjs";

const require = createRequire(import.meta.url);
const tasks = require("../../orbit-core/collab/personal-tasks.js");
const { mergeFile } = require("../src/merge.js");

const PATH = "团队/成员与分工/Bob B (@bob)/任务与待办.md";
const id = index => `${String(index).padStart(8, "0")}-0000-4000-8000-${String(index).padStart(12, "0")}`;
const at = seconds => `2026-12-22T09:00:0${seconds}.000Z`;
const task = (index, extra = {}) => ({
  version: 1, id: id(index), owner: "bob", title: `Task ${index}`, status: "todo", assignees: ["bob"], editors: [], permission: "team", priority: "none",
  parentId: "", due: "", rank: index, createdAt: at(0), createdBy: "bob", updatedAt: at(0), updatedBy: "bob", ...extra,
});
function note(list) {
  let raw = `---\nadded: 2026-12-01\nOwner: bob\n---\n\n# Tasks\n\n${tasks.emptyRegion()}`;
  for (const { description = "", ...data } of list) raw = tasks.appendTask(raw, data, description, { path: PATH });
  return raw;
}
const change = (index, patch, login, seconds) => raw => tasks.updatePersonalTask(raw, id(index), { ...patch, updatedBy: login, updatedAt: at(seconds) }, { path: PATH });
const add = (index, extra = {}) => raw => tasks.appendTask(raw, task(index, extra), "", { path: PATH });
const states = raw => tasks.parsePersonalTasks(raw).tasks.map(({ data, checkbox, section }) => [data.title, data.status, checkbox, section]).sort();
const merge = (base, ours, theirs, path = PATH) => mergeFile({ path, base: Buffer.from(base), ours: Buffer.from(ours), theirs: Buffer.from(theirs), theirsLogin: "alice" });

describe("Orbit Sync merges a member task note task by task", () => {
  const base = note([task(1), task(2), task(3)]);

  it("two finished tasks stay two finished tasks, with the line ends and the byte order mark of this device", () => {
    const ours = `\uFEFF${change(1, { status: "done" }, "bob", 1)(base)}`.replace(/\n/g, "\r\n"), result = merge(base, ours, change(2, { status: "done" }, "alice", 2)(base)), text = String(result.content);
    assert.ok(text.startsWith("\uFEFF---\r\n"));
    assert.doesNotMatch(text, /[^\r]\n/);
    assert.deepEqual(states(text), [["Task 1", "done", "x", "done"], ["Task 2", "done", "x", "done"], ["Task 3", "todo", " ", "todo"]]);
    assert.deepEqual(result.conflicts, []);
  });

  it("a disputed field is one small record that every build can place and choose from", () => {
    const { content, conflicts } = merge(base, change(1, { title: "Ship it" }, "bob", 1)(base), change(1, { title: "Ship the release" }, "alice", 2)(base));
    const [record] = conflicts, text = String(content);
    assert.equal(conflicts.length, 1);
    assert.deepEqual([record.kind, record.quote, record.theirs, record.pointer], ["frontmatter", '"title":"Ship it"', '"title":"Ship the release"', [{ id: id(1), title: "Ship it" }, "title"]]);
    assert.equal(text.slice(record.from, record.to), record.quote);
    assert.ok(text.includes(record.prefix + record.quote + record.suffix));
    assert.deepEqual(states(text.replace(record.quote, record.theirs)).map(([title]) => title), ["Ship the release", "Task 2", "Task 3"]);
  });

  it("when the tasks cannot be put together, one side's note stays whole and readable and the other is on record", () => {
    const headings = words => raw => raw.replace(/## 待处理 (<!-- .* -->)\n/, `## ${words} $1\n`).replace(/\n\n## 进行中 (<!-- .* -->)\n/, `\n${words}\n## ${words} $1\n`);
    const ours = headings("Mine")(base), theirs = headings("Theirs")(change(2, { status: "in-progress" }, "alice", 2)(base)), { content, conflicts } = merge(base, ours, theirs);
    assert.equal(states(String(content)).length, 3);
    assert.ok(conflicts.length > 0);
    assert.ok(conflicts.every(entry => entry.kind !== "text" || !`${entry.ours}${entry.theirs}`.includes("<!-- orbit-")), "a record that offers to keep both never holds a marker");
  });

  it("a task region selects the task merge even in a renamed note; a name alone does not", () => {
    assert.equal(String(merge("# A\n\nold\n", "# A\n\nold\nmine\n", "# B\n\nold\n").content), "# B\n\nold\nmine\n");
    const moved = merge(base, change(1, { status: "done" }, "bob", 1)(base), change(2, { status: "done" }, "alice", 2)(base), "Notes/copy.md");
    assert.deepEqual(states(String(moved.content)).map(([title, status]) => [title, status]), [["Task 1", "done"], ["Task 2", "done"], ["Task 3", "todo"]]);
    assert.equal(moved.conflicts.length, 0);
    const retitled = merge(base, change(1, { title: "Print" }, "bob", 1)(base), base.replace("Task 1 ^", "Task 1 周五前 ^"), "Notes/copy.md");
    assert.match(String(retitled.content), /^- \[ \] Print 周五前 \^orbit-/m);
    assert.equal(String(merge(base, change(1, { due: "2026-12-30" }, "bob", 1)(base), `${base}\nBelow.\n`, "Notes/copy.md").content), `${change(1, { due: "2026-12-30" }, "bob", 1)(base)}\nBelow.\n`);
  });
});

describe("devices that change one task note at the same time", () => {
  const ELSEWHERE = "Notes/发版任务.md";
  const race = async (t, onAlice, onBob, { path = PATH, movedTo = "", order = ["alice", "bob", "alice"] } = {}) => {
    const team = await createTeam(t, { devices: ["alice", "bob"], files: { "README.md": "init\n", [path]: note([task(1), task(2), task(3), task(4)]) } }), [alice, bob] = team.devices;
    await team.run(["alice", "bob"]);
    alice.edit(path, onAlice);
    if (movedTo) alice.rename(path, movedTo);
    bob.edit(path, onBob);
    await team.run(order);
    await team.converged();
    return { text: alice.text(movedTo || path), records: team.lab.remotePaths().filter(name => name.includes("/conflicts/")).length };
  };

  it("each finishes another task: both tasks are done on both devices, and nobody is asked anything", async t => {
    const { text, records } = await race(t, change(1, { status: "done" }, "alice", 1), change(2, { status: "done" }, "bob", 2));
    assert.deepEqual(states(text), [["Task 1", "done", "x", "done"], ["Task 2", "done", "x", "done"], ["Task 3", "todo", " ", "todo"], ["Task 4", "todo", " ", "todo"]]);
    assert.equal(records, 0);
  });

  it("one finishes the task that the other cancels: it stands in the note once, also when Git finds no conflict", async t => {
    const { text, records } = await race(t, change(3, { status: "done" }, "alice", 1), change(3, { status: "canceled" }, "bob", 2));
    assert.deepEqual(states(text), [["Task 1", "todo", " ", "todo"], ["Task 2", "todo", " ", "todo"], ["Task 3", "canceled", " ", "canceled"], ["Task 4", "todo", " ", "todo"]]);
    assert.equal(records, 1);
  });

  it("two new tasks and a change to the old task immediately below both insertions all survive", async t => {
    const { text, records } = await race(t, raw => add(11)(raw.replace("Task 4 ^", "Task 4，找小林 ^")), raw => add(12)(change(4, { title: "Task 4 revised", due: "2026-12-30" }, "bob", 2)(raw)));
    assert.match(text, /^- \[ \] Task 4 revised，找小林 \^orbit-/m);
    assert.equal(tasks.parsePersonalTasks(text).tasks.find(item => item.data.id === id(4)).data.due, "2026-12-30");
    assert.deepEqual(states(text).map(([title]) => title), ["Task 1", "Task 11", "Task 12", "Task 2", "Task 3", "Task 4 revised"]);
    assert.equal(records, 0);
  });

  it("the name of the note makes no difference: one finishes the task that the other cancels in a list that lies in another folder", async t => {
    const { text, records } = await race(t, change(3, { status: "done" }, "alice", 1), change(3, { status: "canceled" }, "bob", 2), { path: ELSEWHERE });
    assert.deepEqual(states(text), [["Task 1", "todo", " ", "todo"], ["Task 2", "todo", " ", "todo"], ["Task 3", "canceled", " ", "canceled"], ["Task 4", "todo", " ", "todo"]]);
    assert.equal(records, 1);
  });

  for (const [who, order] of [["the member who moved it", ["bob", "alice", "bob"]], ["the other member", ["alice", "bob", "alice"]]]) {
    it(`a list that one member moves while both change it is still merged task by task, when ${who} merges`, async t => {
      const { text, records } = await race(t, change(3, { status: "done" }, "alice", 1), change(3, { status: "canceled" }, "bob", 2), { movedTo: ELSEWHERE, order });
      assert.deepEqual(states(text).map(([title, status]) => [title, status]), [["Task 1", "todo"], ["Task 2", "todo"], ["Task 3", order[0] === "bob" ? "done" : "canceled"], ["Task 4", "todo"]]);
      assert.equal(records, 1);
    });
  }

  it("two tasks that become each other's parent at the same time never lock the note", async t => {
    const { text, records } = await race(t, change(1, { parentId: id(4) }, "alice", 1), change(4, { parentId: id(1) }, "bob", 2));
    const parents = new Map(tasks.parsePersonalTasks(text).tasks.map(({ data }) => [data.title, data.parentId]));
    assert.deepEqual([parents.get("Task 1"), parents.get("Task 4")], ["", id(1)]);
    assert.equal(records, 1);
  });
});
