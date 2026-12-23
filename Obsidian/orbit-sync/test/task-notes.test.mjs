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

  const PAGE = PATH.replace("任务与待办", "已完成任务 2026 Q4"), own = raw => tasks.parsePersonalTasks(raw).tasks;
  const apart = async (t, { files = {}, onAlice, onBob, order, records = 0 }) => {
    const team = await createTeam(t, { devices: ["alice", "bob"], files: { "README.md": "init\n", [PATH]: note([task(1), task(2), task(3), task(4)]), ...files } }), [alice, bob] = team.devices;
    await team.run(["alice", "bob"]);
    onAlice(alice);
    onBob(bob);
    await team.run(order);
    await team.converged();
    const names = team.lab.remotePaths(), notes = names.filter(name => /\.md$/.test(name) && alice.text(name)?.includes("<!-- orbit-tasks:")), all = notes.flatMap(name => own(alice.text(name)).map(({ data }) => data.id));
    assert.deepEqual(all.sort(), [...new Set(all)].sort(), "no task stands in two notes");
    assert.equal(names.filter(name => name.includes("/conflicts/")).length, records);
    return { team, notes, read: name => own(alice.text(name)).map(({ data, checkbox, section }) => [data.title, data.status, data.due || "", checkbox, section]).sort() };
  };
  const moveAndStartAgain = bob => { bob.rename(PATH, ELSEWHERE); bob.write(PATH, note([task(9)])); }, finished = title => [title, "done", "", "x", "done"], open = (title, due = "") => [title, "todo", due, " ", "todo"];
  const rewritten = raw => [1, 2, 3, 4].reduce((text, index) => change(index, { due: `2026-12-3${index % 2}`, title: `Release step number ${index} of the plan` }, "bob", 2)(text), raw).replace("# Tasks", "# The list of the release, rewritten from the ground up for the last week of the year");
  const moveRewritten = bob => { bob.edit(PATH, rewritten); bob.rename(PATH, ELSEWHERE); };
  for (const order of [["bob", "alice", "bob"], ["alice", "bob", "alice"]]) {
    it(`a list that one member moves away and starts anew: what the other finished in the old list is finished where the tasks are now, ${order[1]} merging`, async t => {
      const { notes, read } = await apart(t, { order, onAlice: alice => alice.edit(PATH, change(3, { status: "done" }, "alice", 1)), onBob: moveAndStartAgain });
      assert.deepEqual([notes.length, read(PATH), read(ELSEWHERE)], [2, [open("Task 9")], [open("Task 1"), open("Task 2"), finished("Task 3"), open("Task 4")]]);
    });

    it(`a list that is moved after every task in it changed, so that Git sees no rename: the tasks live on in the new place only, with both members' changes, ${order[1]} merging`, async t => {
      const { notes, read } = await apart(t, { order, onAlice: alice => alice.edit(PATH, change(3, { status: "done" }, "alice", 1)), onBob: moveRewritten });
      assert.deepEqual(notes, [ELSEWHERE]);
      assert.deepEqual(read(ELSEWHERE), [1, 2, 3, 4].map(index => { const title = `Release step number ${index} of the plan`, due = `2026-12-3${index % 2}`; return index === 3 ? [title, "done", due, "x", "done"] : open(title, due); }));
    });

    it(`finished work that moves to its period page while a colleague opens it again stands on that page alone, and what clashes is asked there, ${order[1]} merging`, async t => {
      const done = index => change(index, { status: "done" }, "bob", 1), base = done(1)(done(2)(note([task(1), task(2), task(3), task(4)]))), page = note([task(8, { status: "done" })]);
      const roll = bob => { const { raw, blocks } = tasks.removeBlocks(bob.text(PATH), [id(1), id(2)]); bob.write(PATH, raw); bob.write(PAGE, change(1, { due: "2026-12-30" }, "bob", 3)(tasks.insertBlocks(bob.text(PAGE), blocks))); };
      const { team, read } = await apart(t, { order, records: 1, files: { [PATH]: base, [PAGE]: page }, onAlice: alice => alice.edit(PATH, raw => change(1, { status: "in-progress", due: "2026-12-31" }, "alice", 4)(raw)), onBob: roll });
      assert.deepEqual(read(PATH), [open("Task 3"), open("Task 4")]);
      assert.deepEqual(read(PAGE).map(([title, status]) => [title, status]), [["Task 1", "in-progress"], ["Task 2", "done"], ["Task 8", "done"]]);
      const record = JSON.parse(team.lab.remoteText(team.lab.remotePaths().find(name => name.includes("/conflicts/"))));
      assert.deepEqual([record.path, record.pointer, record.quote], [PAGE, [{ id: id(1), title: "Task 1" }, "due"], order[1] === "alice" ? '"due":"2026-12-31"' : '"due":"2026-12-30"']);
      assert.equal(team.lab.remoteText(PAGE).slice(record.from, record.to), record.quote);
    });
  }

  it("a list that two members move to different names keeps its tasks under one of them, with both members' changes; the other note keeps its text, and the card names both", async t => {
    const OTHER = "Notes/十二月.md", move = (to, change) => device => { device.edit(PATH, change); device.rename(PATH, to); };
    const { team, notes, read } = await apart(t, { records: 1, order: ["bob", "alice", "bob"], onAlice: move(OTHER, change(3, { status: "done" }, "alice", 1)), onBob: move(ELSEWHERE, raw => change(1, { due: "2026-12-30" }, "bob", 2)(raw).replace("# Tasks\n", "# Tasks of the release\n")) });
    assert.deepEqual([notes.sort(), read(OTHER), read(ELSEWHERE)], [[OTHER, ELSEWHERE].sort(), [open("Task 1", "2026-12-30"), open("Task 2"), finished("Task 3"), open("Task 4")], []]);
    assert.match(team.lab.remoteText(ELSEWHERE), /^# Tasks of the release$/m);
    const { kind, ours, theirs } = JSON.parse(team.lab.remoteText(team.lab.remotePaths().find(name => name.includes("/conflicts/"))));
    assert.deepEqual([kind, ours, theirs], ["special", OTHER, ELSEWHERE]);
  });

  it("words that a member wrote around the tasks of a list that has moved stay in the old note, and its deletion is asked about", async t => {
    const { team, read } = await apart(t, { records: 1, order: ["bob", "alice", "bob"], onAlice: alice => alice.edit(PATH, raw => `${change(3, { status: "done" }, "alice", 1)(raw)}\nCall Lin first.\n`), onBob: moveRewritten });
    assert.deepEqual(read(PATH), []);
    assert.match(team.lab.remoteText(PATH), /\nCall Lin first\.\n$/);
    assert.deepEqual(read(ELSEWHERE).map(([title, status]) => [title, status]), [1, 2, 3, 4].map(index => [`Release step number ${index} of the plan`, index === 3 ? "done" : "todo"]));
  });

  it("two tasks that become each other's parent at the same time never lock the note", async t => {
    const { text, records } = await race(t, change(1, { parentId: id(4) }, "alice", 1), change(4, { parentId: id(1) }, "bob", 2));
    const parents = new Map(tasks.parsePersonalTasks(text).tasks.map(({ data }) => [data.title, data.parentId]));
    assert.deepEqual([parents.get("Task 1"), parents.get("Task 4")], ["", id(1)]);
    assert.equal(records, 1);
  });
});
