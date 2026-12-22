import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createRandom, shrinkSequence } from "../../orbit-testkit/random.mjs";

const require = createRequire(import.meta.url);
const tasks = require("../collab/personal-tasks.js");
const { mergeTaskNotes, recordedTask, readableTaskNote } = require("../collab/task-note-merge.js");
const { mergeNote, mergeText, matches } = require("../../orbit-sync/src/merge.js");

const PATH = "团队/成员与分工/Bob B (@bob)/任务与待办.md";
const id = index => `${String(index).padStart(8, "0")}-0000-4000-8000-${String(index).padStart(12, "0")}`;
const at = seconds => `2026-12-22T09:00:${String(seconds).padStart(2, "0")}.000Z`;
const task = (index, extra = {}) => ({
  version: 1, id: id(index), owner: "bob", title: `Task ${index}`, status: "todo", assignees: ["bob"], editors: [], permission: "team", priority: "none",
  labels: [], blockedBy: [], parentId: "", due: "", rank: index, createdAt: at(0), createdBy: "bob", updatedAt: at(0), updatedBy: "bob", ...extra,
});
const HEAD = "---\nadded: 2026-12-01\nupdated: 2026-12-01\nOwner: bob\n---\n\n> [!info] 由 Orbit 自动维护，请在看板中编辑任务。\n\n# Tasks\n\n";
function note(list, { head = HEAD, tail = "" } = {}) {
  let raw = head + tasks.emptyRegion();
  for (const { description = "", ...data } of list) raw = tasks.appendTask(raw, data, description, { path: PATH });
  return raw + tail;
}
const by = (login, seconds) => ({ updatedBy: login, updatedAt: at(seconds) });
const change = (raw, index, patch, login = "bob", seconds = 1) => tasks.updatePersonalTask(raw, id(index), { ...patch, ...by(login, seconds) }, { path: PATH });
const add = (raw, index, extra = {}, description = "") => tasks.appendTask(raw, task(index, extra), description, { path: PATH });
const comment = (index, owner, text) => ({ id: id(index), conflicts: {}, values: { taskId: id(1), owner, text }, history: [{ id: "e", at: at(index % 60), parents: [] }] });
const tick = (raw, index) => raw.replace(new RegExp(`^- \\[[ x]\\] (.* \\^orbit-${id(index)})$`, "m"), (line, rest) => `- [${line.startsWith("- [x]") ? " " : "x"}] ${rest}`);
const merge = (base, ours, theirs) => mergeTaskNotes(base, ours, theirs, { path: PATH, mergeNote, mergeText, matches });
const read = raw => new Map(tasks.parsePersonalTasks(raw).tasks.map(item => [item.data.id, item]));
const stateOf = item => ({ status: item.data.status, box: item.checkbox, section: item.section });
const titles = raw => tasks.parsePersonalTasks(raw).tasks.map(item => item.data.title);

describe("two versions of one member task note merge task by task", () => {
  const base = note([task(1, { description: "Notes of the release." }), task(2), task(3, { status: "in-progress" })]);

  it("two members who each finish a different task keep both tasks, each once and both done", () => {
    const { text, conflicts } = merge(base, change(base, 1, { status: "done" }, "alice", 1), change(base, 2, { status: "done" }, "bob", 2));
    assert.deepEqual([...read(text).values()].map(item => [item.data.title, item.data.status, item.data.updatedBy]).sort(), [["Task 1", "done", "alice"], ["Task 2", "done", "bob"], ["Task 3", "in-progress", "bob"]]);
    assert.deepEqual(conflicts, []);
  });

  it("two members who finish the same task leave it once, done, with the later stamp and no record", () => {
    const { text, conflicts } = merge(base, change(base, 1, { status: "done" }, "alice", 1), change(base, 1, { status: "done" }, "bob", 2));
    const done = read(text).get(id(1));
    assert.deepEqual(stateOf(done), { status: "done", box: "x", section: "done" });
    assert.deepEqual([done.data.updatedAt, done.data.updatedBy], [at(2), "bob"]);
    assert.equal(done.description, "Notes of the release.");
    assert.deepEqual(conflicts, []);
  });

  it("every pair of ordinary edits leaves a readable note with every task once, whoever merges, and loses no edit", () => {
    const edits = {
      "status done": [raw => change(raw, 1, { status: "done" }), item => item.get(id(1)).data.status === "done"],
      "status in progress": [raw => change(raw, 1, { status: "in-progress" }), item => item.get(id(1)).data.status === "in-progress"],
      title: [(raw, who) => change(raw, 1, { title: `Title by ${who}` }, who), (item, who) => item.get(id(1)).data.title === `Title by ${who}`],
      due: [(raw, who) => change(raw, 1, { due: who === "alice" ? "2026-12-30" : "2026-12-31" }), (item, who) => item.get(id(1)).data.due === (who === "alice" ? "2026-12-30" : "2026-12-31")],
      assignee: [(raw, who) => change(raw, 1, { assignees: ["bob", who === "alice" ? "carol" : "dave"] }), (item, who) => item.get(id(1)).data.assignees.includes(who === "alice" ? "carol" : "dave")],
      description: [(raw, who) => change(raw, 1, { description: `Notes of the release.\nWords by ${who}.` }), (item, who) => item.get(id(1)).description.includes(`Words by ${who}.`)],
      "other task done": [raw => change(raw, 2, { status: "done" }), item => item.get(id(2)).data.status === "done"],
      "other task due": [raw => change(raw, 2, { due: "2026-12-29" }), item => item.get(id(2)).data.due === "2026-12-29"],
      "new task": [(raw, who) => add(raw, who === "alice" ? 11 : 12, { title: `New by ${who}` }), (item, who) => item.has(id(who === "alice" ? 11 : 12))],
      comment: [(raw, who) => tasks.syncComments(raw, id(1), [comment(who === "alice" ? 21 : 22, who, `Comment by ${who}`)]), null],
      "box ticked by hand": [raw => tick(raw, 1), item => item.get(id(1)).checkbox === "x"],
    };
    const recorded = ({ conflicts }, key) => conflicts.some(entry => entry.pointer?.[1] === key);
    const disputed = { "status done": "status", "status in progress": "status", "box ticked by hand": "status", title: "title", due: "due" };
    for (const [mine, [editMine, keptMine]] of Object.entries(edits)) for (const [other, [editOther, keptOther]] of Object.entries(edits)) {
      const pair = `alice: ${mine}, bob: ${other}`, ours = editMine(base, "alice"), theirs = editOther(base, "bob");
      const merged = merge(base, ours, theirs), found = read(merged.text);
      assert.ok(found.size >= 3, pair);
      assert.ok(found.get(id(1)).section === found.get(id(1)).data.status, `${pair}: the task stands in the section of its status`);
      if (keptMine) assert.ok(keptMine(found, "alice"), `${pair}: ours is lost`);
      if (keptOther) assert.ok(keptOther(found, "bob") || recorded(merged, disputed[other]), `${pair}: theirs is neither in the note nor in a record`);
      assert.equal(merge(base, merged.text, theirs).text, merged.text, `${pair}: merging the same version again changes nothing`);
    }
  });

  it("a task that one side created stays when the other side changes the note around it", () => {
    for (const [ours, theirs] of [[add(base, 11), add(change(base, 2, { due: "2026-12-30" }), 12)], [add(base, 11), change(base, 2, { status: "done" })], [change(base, 2, { status: "canceled" }), add(base, 12)]]) {
      const { text, conflicts } = merge(base, ours, theirs), found = read(text);
      for (const side of [ours, theirs]) for (const key of read(side).keys()) assert.ok(found.has(key));
      assert.deepEqual(conflicts, []);
    }
  });

  it("a field that both sides set differently stays ours, and its record names the task, the field and both values", () => {
    const { text, conflicts } = merge(base, change(base, 1, { due: "2026-12-30", priority: "high" }, "alice", 1), change(base, 1, { due: "2026-12-31", title: "Ship it" }, "bob", 2));
    const { data } = read(text).get(id(1));
    assert.deepEqual([data.due, data.priority, data.title], ["2026-12-30", "high", "Ship it"]);
    assert.match(text, /^负责：@bob · 优先级：高 · 截止：2026-12-30 <!-- orbit-meta -->$/m);
    assert.equal(conflicts.length, 1);
    const [record] = conflicts;
    assert.equal(record.kind, "frontmatter");
    assert.deepEqual(record.pointer, [{ id: id(1), title: "Ship it" }, "due"]);
    assert.deepEqual([record.base, record.ours, record.theirs], ['"due":""', '"due":"2026-12-30"', '"due":"2026-12-31"']);
    assert.equal(text.slice(record.from, record.to), record.ours);
  });

  it("lists take both sides' additions and either side's removals", () => {
    const start = note([task(1, { assignees: ["bob", "carol"], labels: ["a"] })]);
    const { text, conflicts } = merge(start, change(start, 1, { assignees: ["bob", "alice"], labels: ["a", "b"] }), change(start, 1, { assignees: ["bob", "carol", "dave"], labels: [] }));
    const { data } = read(text).get(id(1));
    assert.deepEqual([data.assignees, data.labels, conflicts], [["bob", "alice", "dave"], ["b"], []]);
  });

  it("two descriptions merge like any text: separate lines both stay, one line written twice keeps ours with a record of its own", () => {
    const start = note([task(1, { description: "First line.\n\nMiddle.\n\nLast line." })]);
    const both = merge(start, change(start, 1, { description: "First line by alice.\n\nMiddle.\n\nLast line." }), change(start, 1, { description: "First line.\n\nMiddle.\n\nLast line by bob." }));
    assert.equal(read(both.text).get(id(1)).description, "First line by alice.\n\nMiddle.\n\nLast line by bob.");
    assert.deepEqual(both.conflicts, []);
    const same = merge(start, change(start, 1, { description: "First line.\n\nThe middle of alice.\n\nLast line." }), change(start, 1, { description: "First line.\n\nSomething else by bob.\n\nLast line." }));
    assert.equal(read(same.text).get(id(1)).description, "First line.\n\nThe middle of alice.\n\nLast line.");
    assert.deepEqual(same.conflicts.map(entry => [entry.kind, same.text.slice(entry.from, entry.to), entry.theirs]), [["text", "The middle of alice.\n", "Something else by bob.\n"]]);
  });
});

describe("the box and the status of a task merge as one state", () => {
  const base = note([task(1), task(2)]);

  it("a box ticked by hand stays as it is when the other side changed something else", () => {
    for (const other of [change(base, 1, { due: "2026-12-30" }), change(base, 1, { title: "Renamed" }), change(base, 2, { status: "done" })]) {
      const { text, conflicts } = merge(base, tick(base, 1), other);
      assert.deepEqual(stateOf(read(text).get(id(1))), { status: "todo", box: "x", section: "todo" });
      assert.deepEqual(conflicts, []);
    }
    assert.match(merge(base, tick(base, 1), change(base, 1, { title: "Renamed" })).text, /^- \[x\] Renamed \^orbit-/m);
  });

  it("a tick by hand and the same task finished on the board are one finished task", () => {
    const board = change(base, 1, { status: "done" }, "alice");
    for (const [ours, theirs] of [[tick(base, 1), board], [board, tick(base, 1)]]) {
      const { text, conflicts } = merge(base, ours, theirs);
      assert.deepEqual(stateOf(read(text).get(id(1))), { status: "done", box: "x", section: "done" });
      assert.deepEqual(conflicts, []);
    }
  });

  it("a tick by hand against another status never leaves a box that contradicts the status, and the other choice is on record", () => {
    const board = change(base, 1, { status: "in-review" }, "alice");
    const mine = merge(base, tick(base, 1), board), theirs = merge(base, board, tick(base, 1));
    assert.deepEqual(stateOf(read(mine.text).get(id(1))), { status: "done", box: "x", section: "done" });
    assert.deepEqual(stateOf(read(theirs.text).get(id(1))), { status: "in-review", box: " ", section: "in-review" });
    assert.deepEqual([mine.conflicts, theirs.conflicts].map(([entry]) => [entry.pointer[1], entry.theirs]), [["status", '"status":"in-review"'], ["status", '"status":"done"']]);
  });
});

describe("what people wrote around the managed lines survives the merge", () => {
  it("prose outside the tasks merges as text, front matter key by key, and every task keeps its place", () => {
    const base = note([task(1), task(2)], { tail: "\n## Notes\n\nFirst.\n" });
    const ours = change(base, 1, { status: "done" }).replace("First.\n", "First.\nBy alice.\n");
    const theirs = change(base, 2, { due: "2026-12-30" }).replace("updated: 2026-12-01", "updated: 2026-12-22").replace("# Tasks\n", "# Tasks of bob\n");
    const { text, conflicts } = merge(base, ours, theirs);
    assert.ok(text.startsWith("---\nadded: 2026-12-01\nupdated: 2026-12-22\nOwner: bob\n---\n"));
    assert.ok(text.includes("# Tasks of bob\n") && text.endsWith("## Notes\n\nFirst.\nBy alice.\n"));
    assert.deepEqual(titles(text), ["Task 2", "Task 1"]);
    assert.deepEqual(conflicts, []);
  });

  it("words between two tasks stay between them, also when the other side writes above", () => {
    const start = note([task(2), task(1)]), mark = `<!-- orbit-task:end ${id(1)} -->\n\n`;
    const base = start.replace(mark, `${mark}Between the two.\n\n`);
    const theirs = base.replace("orbit-status-section:todo -->\n", "orbit-status-section:todo -->\n\nAbove both.\n");
    const { text, conflicts } = merge(base, change(base, 2, { due: "2026-12-30" }), theirs);
    const order = ["Above both.", "Task 1 ^", "Between the two.", "Task 2 ^"].map(words => text.indexOf(words));
    assert.ok(order.every((place, index) => place > (order[index - 1] ?? 0)), text);
    assert.deepEqual(conflicts, []);
  });

  it("a checklist and words written inside a task block stay in it, and so do words typed into the box's line when the other side gives the task a new title", () => {
    const base = note([task(1)]), line = `- [ ] Task 1 ^orbit-${id(1)}\n`;
    const ours = base.replace(line, `${line}  - [ ] first step\n`), theirs = change(base, 1, { status: "in-progress" });
    assert.match(merge(base, ours, theirs).text, /^- \[ \] Task 1 \^orbit-.*\n {2}- \[ \] first step$/m);
    const typed = base.replace(line, line.replace("Task 1", "Task 1 with more words"));
    for (const [ours, theirs] of [[typed, change(base, 1, { title: "Board title" })], [change(base, 1, { title: "Board title" }), typed]]) assert.match(merge(base, ours, theirs).text, /^- \[ \] Board title with more words \^orbit-/m);
    const reworded = base.replace(line, line.replace("Task 1", "Call the printer"));
    assert.match(merge(base, reworded, change(base, 1, { title: "Board title" })).text, /^- \[ \] Call the printer \^orbit-/m);
  });

  it("comments edited by hand win over projected ones, and two hand edits of them keep ours with the whole other block on record", () => {
    const base = tasks.syncComments(note([task(1)]), id(1), [comment(21, "bob", "Original")]);
    const typed = words => base.replace("Original", words), projected = tasks.syncComments(base, id(1), [comment(21, "bob", "Original"), comment(22, "alice", "New")]);
    for (const [ours, theirs] of [[typed("By hand"), projected], [projected, typed("By hand")]]) {
      const { text, conflicts } = merge(base, ours, theirs);
      assert.ok(text.includes("：By hand\n"));
      assert.deepEqual(conflicts, []);
    }
    const { text, conflicts } = merge(base, typed("By hand"), typed("Other words"));
    assert.ok(text.includes("：By hand\n"));
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].kind, "frontmatter");
    assert.ok(conflicts[0].theirs.includes("：Other words\n"));
  });
});

describe("tasks that one side removed or both sides created", () => {
  const base = note([task(1), task(2), task(3, { status: "done" })]);
  const without = (raw, ...indexes) => tasks.removeBlocks(raw, indexes.map(id)).raw;

  it("a task removed on one side is gone when the other side did not touch it, and stays when the other side changed it", () => {
    assert.deepEqual(titles(merge(base, without(base, 3), change(base, 1, { due: "2026-12-30" })).text).sort(), ["Task 1", "Task 2"]);
    const { text, conflicts } = merge(base, without(base, 1), change(base, 1, { due: "2026-12-30" }));
    assert.equal(read(text).get(id(1)).data.due, "2026-12-30");
    assert.deepEqual(conflicts, []);
  });

  it("only the projected comments or the readable line of a removed task changed: it stays removed", () => {
    const projected = tasks.syncComments(base, id(3), [{ ...comment(21, "bob", "Late"), values: { taskId: id(3), owner: "bob", text: "Late" } }]);
    assert.deepEqual(titles(merge(base, without(base, 3), projected).text).sort(), ["Task 1", "Task 2"]);
  });

  it("one mention accepted by two members is one task with the first one's creation and both descriptions", () => {
    const start = note([]), mine = add(start, 5, { createdAt: at(9), createdBy: "alice", owner: "alice", assignees: ["alice"] }, "Copy of the mention.");
    const other = add(start, 5, { createdAt: at(4), createdBy: "bob", owner: "bob", assignees: ["bob"] }, "Copy of the mention.");
    const { text } = merge(start, mine, other), [only] = [...read(text).values()];
    assert.equal(read(text).size, 1);
    assert.deepEqual([only.data.createdAt, only.data.createdBy, only.data.owner, only.data.assignees, only.description], [at(4), "bob", "bob", ["alice", "bob"], "Copy of the mention."]);
  });

  it("a note that both sides created keeps the tasks of both", () => {
    const { text, conflicts } = merge(null, note([task(1)]), note([task(2)]));
    assert.deepEqual(titles(text).sort(), ["Task 1", "Task 2"]);
    assert.deepEqual(conflicts, []);
  });

  it("two moves that would make two tasks each other's parent keep ours, with the other parent on record", () => {
    const { text, conflicts } = merge(base, change(base, 1, { parentId: id(2) }), change(base, 2, { parentId: id(1) }));
    assert.deepEqual([read(text).get(id(1)).data.parentId, read(text).get(id(2)).data.parentId], [id(2), ""]);
    assert.deepEqual(conflicts.map(entry => [entry.pointer[0].id, entry.pointer[1], entry.theirs]), [[id(2), "parentId", `"parentId":"${id(1)}"`]]);
  });
});

describe("the readable line of a merged task", () => {
  it("is written from the merged fields and keeps the link to a parent in another note", () => {
    const parent = { title: "Parent task", path: "团队/成员与分工/Alice A (@alice)/任务与待办.md", blockId: `orbit-${id(9)}` };
    const start = tasks.appendTask(note([]), task(1, { parentId: id(9) }), "", { path: PATH, parent });
    const edit = patch => tasks.updatePersonalTask(start, id(1), patch, { path: PATH, parent });
    const { text } = merge(start, edit({ due: "2026-12-30" }), edit({ priority: "high" }));
    assert.match(text, /^↳ 父任务：\[Parent task\]\(<\.\.\/Alice A \(@alice\)\/任务与待办\.md#\^orbit-[0-9a-f-]{36}>\) · 负责：@bob · 优先级：高 · 截止：2026-12-30 <!-- orbit-meta -->$/m);
  });
});

describe("random work of two members on one task note", () => {
  const TRIALS = 500, STATUSES = tasks.STATUSES;
  const spliceAt = (raw, place, text) => raw.slice(0, place) + text + raw.slice(place);
  const inside = (raw, index, marker) => { const item = read(raw).get(id(index)); return item ? item.start + item.text.indexOf(marker) : -1; };
  const WORK = {
    status: (raw, { index, choice }) => change(raw, index, { status: STATUSES[choice % 6] }),
    title: (raw, { index, word }) => change(raw, index, { title: `Title ${word}` }),
    due: (raw, { index, choice }) => change(raw, index, { due: `2027-01-${10 + (choice % 20)}` }),
    priority: (raw, { index, choice }) => change(raw, index, { priority: ["low", "high", "urgent"][choice % 3] }),
    parent: (raw, { index, choice }) => change(raw, index, { parentId: choice % 4 ? id(1 + (choice % 5)) : "" }),
    describe: (raw, { index, word }) => change(raw, index, { description: `${read(raw).get(id(index)).description}\n\nWords ${word}` }),
    rewrite: (raw, { index, word }) => change(raw, index, { description: `Rewritten ${word}` }),
    tick: (raw, { index }) => tick(raw, index),
    typeTitle: (raw, { index, word }) => raw.replace(new RegExp(` \\^orbit-${id(index)}$`, "m"), ` ${word} ^orbit-${id(index)}`),
    typeInside: (raw, { index, word }) => spliceAt(raw, inside(raw, index, "<!-- orbit-content:begin -->") + 29, `Typed ${word}\n`),
    typeChecklist: (raw, { index, word }) => spliceAt(raw, inside(raw, index, "<!-- orbit-content:begin -->"), `  - [ ] step ${word}\n`),
    typeAfter: (raw, { index, word }) => spliceAt(raw, read(raw).get(id(index)).end, `\nProse ${word}\n`),
    typeUnderHeading: (raw, { choice, word }) => raw.replace(`orbit-status-section:${STATUSES[choice % 6]} -->\n`, line => `${line}\nUnder the heading ${word}\n`),
    typeOutside: (raw, { choice, word }) => (choice % 2 ? `${raw}\nBelow ${word}\n` : raw.replace("# Tasks\n", `# Tasks\n\nAbove ${word}\n`)),
    create: (raw, { word, choice }) => add(raw, 100 + Number(word.slice(1)), { title: `New ${word}`, status: STATUSES[choice % 6] }, choice % 2 ? `About ${word}` : ""),
    remove: (raw, { index }) => tasks.removeBlocks(raw, [id(index)]).raw,
    project: (raw, { index, choice }) => tasks.syncComments(raw, id(index), [{ ...comment(200 + (choice % 9), "alice", `Comment ${choice}`), values: { taskId: id(index), owner: "alice", text: `Comment ${choice}` } }]),
  };
  const NEEDS_TASK = new Set(Object.keys(WORK).filter(name => !["typeUnderHeading", "typeOutside", "create"].includes(name)));
  const start = note([task(1, { description: "First." }), task(2, { status: "in-progress", due: "2026-12-30" }), task(3, { status: "done" }), task(4), task(5, { parentId: id(4) })]);
  const wordsIn = text => new Set(text.match(/\bw\d+\b/g) || []);

  function play(commands) {
    const sides = { alice: start, bob: start };
    for (const command of commands) if (!NEEDS_TASK.has(command.name) || read(sides[command.side]).has(id(command.index))) sides[command.side] = WORK[command.name](sides[command.side], command);
    const { alice: ours, bob: theirs } = sides, merged = ours === theirs ? { text: ours, conflicts: [] } : merge(start, ours, theirs), found = read(merged.text);
    const kept = wordsIn([merged.text, ...merged.conflicts.flatMap(entry => [entry.ours, entry.theirs])].join("\n"));
    for (const [side, raw] of Object.entries(sides)) for (const word of wordsIn(raw)) assert.ok(kept.has(word), `${side} wrote ${word}; it is neither in the note nor in a record`);
    for (const { from, to, ours: quoted } of merged.conflicts) assert.equal(merged.text.slice(from, to), quoted, "a record names another place");
    const contradicts = (item, known) => Boolean(item && known) && /x/i.test(item.checkbox) !== (item.data.status === "done") && item.checkbox !== known.checkbox && item.data.status !== known.data.status;
    for (const [key, item] of found) {
      const [first, mine, other] = [start, ours, theirs].map(raw => read(raw).get(key));
      if (![mine, other].some(side => contradicts(side, first))) for (const known of [first, mine, other]) assert.ok(!contradicts(item, known), `${key}: the merge set box and status against each other`);
    }
    for (const key of read(start).keys()) for (const [mine, other] of [[ours, theirs], [theirs, ours]]) {
      if (!read(mine).has(key) && tasks.sameTaskBlock(read(other).get(key) || read(start).get(key), read(start).get(key))) assert.ok(!found.has(key), `${key} was removed and came back`);
      else if (read(mine).has(key) && read(other).has(key)) assert.ok(found.has(key), `${key} is gone`);
    }
    const placed = raw => [...read(raw).values()].map(item => [item.data, stateOf(item)]);
    if (ours !== theirs) assert.deepEqual(placed(merge(start, merged.text, theirs).text), placed(merged.text), "merging the same version again changes or moves a task");
  }

  it("loses no word that somebody wrote, never sets a box against its status, and leaves every task as it is when the same version is merged again", async () => {
    for (let trial = 0; trial < TRIALS; trial += 1) {
      const random = createRandom(20261222 + trial);
      const commands = Array.from({ length: random.int(2, 9) }, (_, serial) => ({ side: random.pick(["alice", "bob"]), name: random.pick(Object.keys(WORK)), index: random.int(1, 5), choice: random.int(0, 99), word: `w${serial}` }));
      const failing = async list => { try { play(list); return false; } catch { return true; } };
      if (!(await failing(commands))) continue;
      const shortest = await shrinkSequence(commands, failing);
      try { play(shortest); } catch (error) { assert.fail(`trial ${trial}: ${String(error.message).slice(0, 600)}\n${shortest.map(command => JSON.stringify(command)).join("\n")}`); }
    }
  });
});

describe("notes the task merge does not take", () => {
  it("a merge never writes a new unfinished example but preserves a member's existing one during unrelated edits", () => {
    const base = note([task(1, { description: "Example" }), task(2)]);
    const unfinished = base.replace("Example", "~~~js\nExample");
    const mine = change(base, 2, { due: "2026-12-30" });
    const result = merge(base, mine, unfinished);
    assert.equal(result.text, mine);
    assert.equal(result.conflicts.length, 1);
    assert.equal(result.conflicts[0].theirs, unfinished);
    const kept = merge(base, unfinished, mine);
    assert.equal(read(kept.text).get(id(1)).description, "~~~js\nExample");
    assert.equal(read(kept.text).get(id(2)).data.due, "2026-12-30");
    assert.deepEqual(kept.conflicts, []);
  });

  it("a note without a task region and a side that cannot be read are left to the text merge", () => {
    const base = note([task(1)]), broken = base.replace("<!-- orbit-tasks:end -->", "");
    assert.equal(merge("# A\n", "# A\n\none\n", "# A\n\ntwo\n"), null);
    assert.equal(merge(base, broken, change(base, 1, { due: "2026-12-30" })), null);
    assert.equal(merge(base, change(base, 1, { due: "2026-12-30" }), broken), null);
    assert.deepEqual([base, broken, "# A\n"].map(readableTaskNote), [true, false, false]);
  });

  it("a damaged common version costs nothing: both sides' tasks stay and differing fields are on record", () => {
    const good = note([task(1), task(2)]), broken = good.replace("<!-- orbit-tasks:end -->", "");
    const { text, conflicts } = merge(broken, change(good, 1, { due: "2026-12-30" }), change(good, 2, { status: "done" }));
    assert.equal(read(text).size, 2);
    assert.deepEqual(conflicts.map(entry => entry.pointer[1]).sort(), ["due", "status"]);
  });
});

describe("choosing the other value of a recorded field", () => {
  const base = note([task(1), task(2)]), member = (key, value) => JSON.stringify({ [key]: value }).slice(1, -1);
  const chooseTaskField = (raw, task, key, { from, to }, options) => recordedTask({ kind: "frontmatter", pointer: [{ id: task, title: "Task" }, key], ours: member(key, from), theirs: member(key, to) }).choose(raw, options);

  it("changes the field, the box, the section and the readable line together", () => {
    const ours = change(base, 1, { status: "in-progress", due: "2026-12-30" }), stamp = by("alice", 9);
    const chosen = read(chooseTaskField(ours, id(1), "status", { from: "in-progress", to: "done" }, { path: PATH, stamp })).get(id(1));
    assert.deepEqual([stateOf(chosen), chosen.data.updatedBy], [{ status: "done", box: "x", section: "done" }, "alice"]);
    const dated = chooseTaskField(ours, id(1), "due", { from: "2026-12-30", to: "2026-12-31" }, { path: PATH, stamp });
    assert.match(dated, /截止：2026-12-31 <!-- orbit-meta -->/);
    assert.match(chooseTaskField(ours, id(1), "title", { from: "Task 1", to: "Other" }, { path: PATH, stamp }), /^- \[ \] Other \^orbit-/m);
  });

  it("the other title never takes away words that were typed into the task's line after the conflict", () => {
    const typed = base.replace("Task 1 ^", "Task 1 下午请联系林老师 ^"), chosen = chooseTaskField(typed, id(1), "title", { from: "Task 1", to: "Other" }, { path: PATH });
    assert.match(chosen, /^- \[ \] Other 下午请联系林老师 \^orbit-/m);
    assert.equal(read(chosen).get(id(1)).data.title, "Other");
  });

  it("is refused when the field changed since or the task left the note", () => {
    assert.equal(chooseTaskField(base, id(1), "due", { from: "2026-12-30", to: "2026-12-31" }, { path: PATH }), null);
    assert.equal(chooseTaskField(base, id(8), "due", { from: "", to: "2026-12-31" }, { path: PATH }), null);
  });
});

describe("choosing the other side's whole task", () => {
  const retyped = words => raw => raw.replace("Task 1 ^", `${words} ^`), options = { path: PATH, stamp: by("alice", 9) };
  const conflictOf = (base, onTheirs = raw => raw) => { const { text, conflicts } = merge(base, retyped("原文")(base), onTheirs(retyped("新文")(base))); assert.equal(conflicts.length, 1); return { text, record: recordedTask(conflicts[0]) }; };

  it("takes a task of any length, with its status and its place, while nobody has changed it", () => {
    for (const size of [10, 5000]) {
      const { text, record } = conflictOf(note([task(1, { description: "长".repeat(size) }), task(2)]), raw => change(raw, 1, { status: "in-review", due: "2026-12-31" })), next = record.choose(text, options), chosen = read(next).get(id(1));
      assert.equal(record.id, id(1));
      assert.deepEqual([chosen.shown, stateOf(chosen), chosen.data.due, chosen.data.updatedBy, chosen.description.length], ["新文", { status: "in-review", box: " ", section: "in-review" }, "2026-12-31", "alice", size]);
      assert.deepEqual(titles(next).sort(), ["Task 1", "Task 2"]);
      assert.ok(record.choose(next, options), "the same choice on a second device is no change since the conflict");
    }
  });

  it("does not mind what Orbit writes into the block by itself, and refuses once a person has changed the task or taken it away", () => {
    const { text, record } = conflictOf(note([task(1, { due: "2026-12-30" }), task(2)]));
    assert.ok(record.choose(text.replace("截止：2026-12-30 <!--", "截止：2026-12-30 · 负责：@bob <!--"), options));
    assert.equal(record.choose(change(text, 1, { priority: "high" }), options), null);
    assert.equal(record.choose(text.replace("原文 ^", "原文，周五前 ^"), options), null);
    assert.equal(record.choose(tasks.removeBlocks(text, [id(1)]).raw, options), null);
  });

  it("other records are no record of a task", () => {
    assert.equal(recordedTask({ kind: "frontmatter", ours: "status: draft", theirs: "status: done" }), null);
    assert.equal(recordedTask({ kind: "text", ours: "one", theirs: "two" }), null);
  });
});
