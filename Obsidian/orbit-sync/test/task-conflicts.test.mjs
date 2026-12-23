import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const require = createRequire(import.meta.url);
const tasks = require("../../orbit-core/collab/personal-tasks.js");
const { mergeFile } = require("../src/merge.js");
const { SyncEngine } = require("../src/engine.js");
const { describeConflict } = require("../src/conflict-description.js");

const PATH = "团队/成员与分工/Alice A (@alice)/任务与待办.md", FOLDER = "collaboration/state/conflicts";
const id = index => `${String(index).padStart(8, "0")}-0000-4000-8000-${String(index).padStart(12, "0")}`;
const task = (index, extra = {}) => ({
  version: 1, id: id(index), owner: "alice", title: `Task ${index}`, status: "todo", assignees: ["alice"], editors: [], permission: "team", priority: "none", parentId: "", due: "",
  rank: index, createdAt: "2026-12-22T09:00:00.000Z", createdBy: "alice", updatedAt: "2026-12-22T09:00:00.000Z", updatedBy: "alice", ...extra,
});
const note = (...list) => list.reduce((raw, { description = "", ...data }) => tasks.appendTask(raw, data, description, { path: PATH }), `---\nOwner: alice\n---\n\n# Tasks\n\n${tasks.emptyRegion()}`);
const edit = (index, patch) => raw => tasks.updatePersonalTask(raw, id(index), patch, { path: PATH });
const inLine = (index, words) => raw => raw.replace(new RegExp(`^(- \\[.\\] ).*( \\^orbit-${id(index)})$`, "m"), `$1${words}$2`);
const both = (...edits) => raw => edits.reduce((text, change) => change(text), raw);
const elsewhere = (index, values) => ({ id: id(index), kind: "task", assignees: [], conflicts: {}, values: { title: `Task ${index}`, owner: "carol", permission: "team", ...values } });

async function renamed(host, from, to) {
  const { PathMoves } = host.sandbox().source("orbit-collab-core/path-moves.js"), sha = "1".repeat(40), added = { sha, login: "alice", at: 0, changes: [{ status: "A", path: from, newBlob: "2".repeat(40) }] };
  const moves = new PathMoves({ app: host.app, index: null, git: { available: async () => true, head: async () => sha, isAncestor: async () => true, changes: async old => (old ? [] : [added]), graph: async () => [[sha]] } });
  await moves.refresh();
  await host.vault.rename(host.vault.getAbstractFileByPath(from), to);
  moves.noteRename(from, to);
  return { trail: (path, record) => moves.trail(path, record), resolve: (path, options) => moves.resolve(path, options), current: () => moves.current(), ready: path => moves.isRead(path) };
}

async function open(t, { base, ours, theirs, actor = "bob", admins = [], others = [], later = raw => raw, away = false, now = "" }) {
  const merged = mergeFile({ path: PATH, base: Buffer.from(base), ours: Buffer.from(ours(base)), theirs: Buffer.from(theirs(base)), theirsLogin: "alice" });
  const records = merged.conflicts.map((entry, index) => ({ schema: 1, id: id(index + 90), path: PATH, at: 1, oursLogin: "alice", theirsLogin: "alice", ...entry }));
  assert.equal(records.length, 1);
  const other = Buffer.from(theirs(base)), copy = new SyncEngine({}).capConflictItem(records[0], other, Date.UTC(2026, 11, 22)) ? { [records[0].copyPath]: String(other) } : {};
  const host = createObsidian({ files: { ...(away ? {} : { [PATH]: later(String(merged.content)) }), ...copy, [`${FOLDER}/${records[0].id}.json`]: JSON.stringify(records[0]) } });
  t.after(() => host.dispose());
  await host.vault.load();
  const identity = { version: 1, access: { can: () => ({ ok: true }) }, isAdmin: login => admins.includes(login), list: () => others, get: (kind, key) => others.find(item => item.kind === kind && item.id === key) || null };
  if (now) identity.moves = await renamed(host, PATH, now);
  host.app.plugins = { plugins: { "orbit-identity": { api: identity } }, enabledPlugins: new Set(["orbit-identity"]) };
  const { ConflictStore } = host.sandbox().source("orbit-sync/src/conflicts.js");
  const store = new ConflictStore({ app: host.app, engine: { changedSince: async () => false }, selfLogin: () => actor, conflictFolder: () => FOLDER, conflictFolders: () => [FOLDER] });
  await store.load();
  const [record] = store.list(), text = () => host.disk.text(now || PATH);
  return {
    record, text, copy: () => host.disk.text(record.copyPath), switchTo: login => { actor = login; }, whyNot: () => store.whyNot(record), choose: choice => store.resolve(record.id, choice), write: next => host.disk.outside.write(PATH, next),
    task: index => tasks.parsePersonalTasks(text()).tasks.find(item => item.data.id === id(index)), closed: () => store.list().length === 0,
  };
}

async function assertRefused(card, choices, reason) {
  const before = card.text();
  for (const choice of choices) await assert.rejects(card.choose(choice), reason, choice);
  assert.equal(card.text(), before);
  assert.equal(card.closed(), false);
}

describe("a conflict card changes a task only as its member may change it on Board", () => {
  const dates = { ours: edit(1, { due: "2026-12-30" }), theirs: edit(1, { due: "2026-12-31" }) };

  it("a member who may not edit the task settles none of its conflicts, and the card names who can", async t => {
    for (const [extra, names] of [[{ permission: "owner" }, /@alice/], [{ permission: "participants", assignees: ["carol"], editors: ["dave"] }, /@alice、@carol、@dave/]]) {
      const card = await open(t, { base: note(task(1, extra), task(2)), ...dates });
      await assertRefused(card, ["keep", "theirs"], names);
      assert.match(await card.whyNot(), names);
    }
  });

  it("the owner, a named editor and an admin may choose, and the task then carries their name", async t => {
    for (const [actor, extra, admins] of [["alice", { permission: "owner" }, []], ["bob", { permission: "participants", editors: ["bob"] }, []], ["bob", { permission: "owner" }, ["bob"]], ["bob", {}, []]]) {
      const card = await open(t, { base: note(task(1, extra), task(2)), ...dates, actor, admins });
      assert.equal(await card.whyNot(), "");
      card.switchTo("");
      await assertRefused(card, ["keep", "theirs"], /GitHub/);
      card.switchTo(actor);
      await card.choose("theirs");
      assert.deepEqual([card.task(1).data.due, card.task(1).data.updatedBy, card.closed()], ["2026-12-31", actor, true]);
    }
  });

  it("what counts is the permission that the task has when the member chooses", async t => {
    const card = await open(t, { base: note(task(1), task(2)), ...dates, later: edit(1, { permission: "owner" }) });
    await assertRefused(card, ["keep", "theirs"], /@alice/);
    card.write(edit(1, { permission: "team" })(card.text()));
    await card.choose("theirs");
    assert.equal(card.task(1).data.due, "2026-12-31");
  });

  it("the words of its description belong to the task too", async t => {
    const words = text => edit(1, { description: text }), conflict = { ours: words("Mine."), theirs: words("Theirs."), base: note(task(1, { permission: "owner", description: "Old." }), task(2)) };
    await assertRefused(await open(t, conflict), ["keep", "theirs", "both"], /@alice/);
    const card = await open(t, { ...conflict, actor: "alice" });
    await card.choose("theirs");
    assert.equal(card.task(1).description, "Theirs.");
  });

  it("a conflict stays with the task it names when the passage, the task or the whole note is no longer where the record says", async t => {
    const words = text => edit(1, { description: text }), base = extra => note(task(1, { permission: "owner", ...extra }), task(2)), long = first => `${first}${"文".repeat(7200)}`;
    const mine = elsewhere(1, { owner: "alice", permission: "owner" });
    for (const [label, conflict] of [
      ["the due date before an emptied description changed", { base: base({ due: "2026-12-29", description: "第一段。" }), ours: words(""), theirs: words("第一段，改过。"), later: edit(1, { due: "2026-12-30" }) }],
      ["the owner went on writing in the passage", { base: base({ description: "原文。" }), ours: words("甲。"), theirs: words("乙。"), later: words("甲，还要补充。") }],
      ["the versions are too long for the record and lie in a copy", { base: base({ description: long("原") }), ours: words(long("甲")), theirs: words(long("乙")) }],
      ["the task moved to another note", { base: base(), ...dates, later: raw => tasks.removeBlocks(raw, [id(1)]).raw, others: [mine] }],
      ["the note has another name by now", { base: base(), ...dates, away: true, others: [mine] }],
    ]) {
      const card = await open(t, conflict);
      await assert.rejects(card.choose("keep"), /@alice/, label);
      assert.equal(card.closed(), false, label);
      if (card.record.copyPath) assert.ok(card.copy(), label);
      card.switchTo("alice");
      await card.choose("keep");
      assert.equal(card.closed(), true, label);
    }
  });

  it("a task note that was renamed keeps its conflict: its owner takes the other version there, and nobody without the right closes it", async t => {
    const now = "团队/成员与分工/Alice A (@alice)/十二月任务.md", words = text => edit(1, { description: text });
    for (const conflict of [dates, { ours: words("Mine."), theirs: words("Theirs.") }, { ours: inLine(1, "Task 1，等小林"), theirs: inLine(1, "Task 1，周五前") }]) {
      const card = await open(t, { base: note(task(1, { permission: "owner", description: "Old." }), task(2)), ...conflict, now });
      await assertRefused(card, ["keep", "theirs"], /@alice/);
      card.switchTo("alice");
      await card.choose("theirs");
      const [chosen] = tasks.parsePersonalTasks(conflict.theirs(note(task(1, { permission: "owner", description: "Old." }), task(2)))).tasks.filter(item => item.data.id === id(1));
      assert.deepEqual([card.task(1).data.due, card.task(1).shown, card.task(1).description, card.closed()], [chosen.data.due, chosen.shown, chosen.description, true]);
    }
  });

  it("who may edit a task is settled by its owner or an admin alone", async t => {
    const conflict = { base: note(task(1, { assignees: ["bob"] }), task(2)), ours: edit(1, { permission: "participants" }), theirs: edit(1, { permission: "owner" }) };
    const torn = raw => raw.replace(/<!-- orbit-content:begin -->\n[\s\S]*?<!-- orbit-content:end -->\n/g, "");
    await assertRefused(await open(t, { base: torn(conflict.base), ours: inLine(1, "甲"), theirs: both(inLine(1, "乙"), edit(1, { permission: "owner" })), later: inLine(1, "丙") }), ["keep"], /@alice/);
    await assertRefused(await open(t, conflict), ["keep", "theirs"], /@alice/);
    for (const who of [{ actor: "alice" }, { actor: "bob", admins: ["bob"] }]) {
      const card = await open(t, { ...conflict, ...who });
      await card.choose("theirs");
      assert.equal(card.task(1).data.permission, "owner");
    }
  });
});

describe("a choice never breaks what the tasks of a note are to each other", () => {
  const loop = { base: note(task(1), task(2), task(3)), ours: edit(1, { parentId: id(2) }), theirs: edit(2, { parentId: id(1) }) };

  it("a parent that would close a loop is refused and stays on record until the other task has moved away", async t => {
    const card = await open(t, loop);
    await assertRefused(card, ["theirs"], /cycle|循环/);
    card.write(edit(1, { parentId: "" })(card.text()));
    await card.choose("theirs");
    assert.deepEqual([card.task(1).data.parentId, card.task(2).data.parentId, card.closed()], ["", id(1), true]);
  });

  it("a loop through a colleague's note counts as well, and so does the colleague's say over subtasks", async t => {
    const conflict = { base: note(task(1), task(2)), ours: edit(1, { parentId: id(2) }), theirs: edit(1, { parentId: id(7) }) };
    await assertRefused(await open(t, { ...conflict, others: [elsewhere(7, { parentId: id(1) })] }), ["theirs"], /cycle|循环/);
    await assertRefused(await open(t, { ...conflict, others: [elsewhere(7, { permission: "owner" })] }), ["theirs"], /Task 7/);
    const card = await open(t, { ...conflict, others: [elsewhere(7)] });
    await card.choose("theirs");
    assert.equal(card.task(1).data.parentId, id(7));
  });

  it("a version of a passage that would leave the task list unreadable is refused", async t => {
    const words = text => edit(1, { description: text }), code = body => `\`\`\`\n${body}\n\nEnd\n\`\`\``;
    const card = await open(t, { base: note(task(1, { description: code("Text") }), task(2)), ours: words("Mine\n\nEnd"), theirs: words(code("Theirs")), actor: "alice" });
    assert.equal(card.record.kind, "text");
    await assertRefused(card, ["theirs"], /break the task list|任务列表/);
  });

  it("a whole task of any length is taken while it is unchanged, never beside the one that is there", async t => {
    const beside = `Words beside it. ${"长".repeat(4200)}\n`, base = note(task(2), task(1)).replace(/<!-- orbit-content:begin -->\n[\s\S]*?<!-- orbit-content:end -->\n/, beside), conflict = { base, ours: inLine(1, "原文"), theirs: inLine(1, "新文") };
    await assertRefused(await open(t, conflict), ["both"], /./);
    const card = await open(t, conflict);
    await card.choose("theirs");
    assert.deepEqual([card.task(1).shown, card.task(1).text.includes(beside), card.closed()], ["新文", true, true]);
    await assertRefused(await open(t, { ...conflict, later: inLine(1, "原文，周五前") }), ["theirs"], /./);
  });

  it("a choice about one task never writes into another task that holds the same words", async t => {
    const words = text => edit(1, { description: text }), conflict = { base: note(task(1, { description: "待补充。" }), task(2, { description: "见会议纪要。" })), ours: words("见会议纪要。"), theirs: words("见周报。"), actor: "alice" };
    await assertRefused(await open(t, { ...conflict, later: words("见会议纪要，第三节。") }), ["theirs"], /./);
    const card = await open(t, conflict);
    await card.choose("theirs");
    assert.deepEqual([card.task(1).description, card.task(2).description], ["见周报。", "见会议纪要。"]);
  });
});

describe("what a card shows on each side is what the choice leaves in the note", () => {
  const TITLES = { [id(2)]: "Task 2", [id(3)]: "Task 3" }, titleOf = key => TITLES[key] || "", told = record => describeConflict(record, { titleOf });
  const words = text => edit(1, { description: text }), beside = text => raw => raw.replace(/Note beside it\.\n/, `${text}\n`), list = login => Array.from({ length: 60 }, (_, index) => `${login}${index}`);
  const base = note(task(3), task(2), task(1, { description: "Intro.\n\nEnd." })).replace("<!-- orbit-content:begin -->", "Note beside it.\n<!-- orbit-content:begin -->");
  const field = (key, mine, other, shown, read) => [key, { ours: edit(1, { [key]: mine }), theirs: edit(1, { [key]: other }) }, shown, read];
  const CASES = [
    field("title", "发布", "上线", "Title", item => item.data.title), field("status", "in-review", "done", "Status", item => item.data.status), field("priority", "low", "urgent", "Priority", item => item.data.priority),
    field("due", "2026-12-30", "2026-12-31", "Due date", item => item.data.due), field("project", "Orbit", "Rex", "Project", item => item.data.project), field("parentId", id(2), id(3), "Parent task", item => TITLES[item.data.parentId]),
    field("permission", "participants", "owner", "Permissions", item => ({ participants: "Participants", owner: "Owner only" })[item.data.permission]), field("labels", list("a"), list("b"), "Labels", item => item.data.labels.join("、")),
    ["the line", { ours: inLine(1, "Task 1，等小林"), theirs: inLine(1, "Task 1，周五前") }, "Line in the note", item => item.shown],
    ["a passage of the description", { ours: words("Mine.\n\nEnd."), theirs: words("Theirs.\n\nEnd.") }, "Description", item => `${item.description.split("\n")[0]}\n`],
    ["words beside the task", { ours: beside("Mine."), theirs: beside("Theirs.") }, "Text beside the task", item => `${/^(?:Mine|Theirs)\.$/m.exec(item.text)[0]}\n`],
  ];

  for (const [name, conflict, part, read] of CASES) it(`${name}: the card names the task and the part, and each choice leaves what its side shows`, async t => {
    for (const choice of ["keep", "theirs"]) {
      const card = await open(t, { base, ...conflict, actor: "alice" }), { about, kept, other, choices } = told(card.record), before = card.text();
      assert.equal(about, `Task · ${name === "title" ? "发布" : "Task 1"} · ${part}`);
      assert.deepEqual([read(card.task(1)), choices.slice(0, 2)], [kept, ["keep", "theirs"]]);
      assert.notEqual(kept, other);
      await card.choose(choice);
      assert.equal(read(card.task(1)), choice === "keep" ? kept : other);
      if (choice === "keep") assert.equal(card.text(), before);
      assert.deepEqual([2, 3].map(index => card.task(index).text), [2, 3].map(index => tasks.parsePersonalTasks(before).tasks.find(item => item.data.id === id(index)).text));
    }
  });

  it("a whole task that cannot be merged part by part: both versions are there to read, and taking one leaves all of it", async t => {
    const torn = base.replace("<!-- orbit-content:begin -->\n", "").replace("<!-- orbit-content:end -->\n", ""), theirs = both(inLine(1, "Task 1，周五前"), edit(1, { due: "2026-12-31", status: "done" }));
    const card = await open(t, { base: torn, ours: inLine(1, "Task 1，等小林"), theirs, actor: "alice" }), shown = told(card.record);
    assert.deepEqual([shown.about, shown.kept, shown.other], ["Task · Task 1 · Whole task", "☐ Task 1，等小林\nDue date: None\nStatus: todo\nNote beside it.\nIntro.\n\nEnd.", "☑ Task 1，周五前\nDue date: 2026-12-31\nStatus: done\nNote beside it.\nIntro.\n\nEnd."]);
    await card.choose("theirs");
    assert.equal(told({ ...card.record, quote: card.task(1).text, ours: card.task(1).text, theirs: card.record.ours }).kept, shown.other);
  });

  it("a reference to a task that this device does not know is never offered: nobody could see what it leaves", async t => {
    const card = await open(t, { base, ours: edit(1, { parentId: id(2) }), theirs: edit(1, { parentId: id(8) }), actor: "alice" }), { kept, other, choices, note: reason } = told(card.record);
    assert.deepEqual([kept, other, choices], [null, null, ["keep"]]);
    assert.match(reason, /cannot be shown here/);
  });
});

describe("several conflicts about one task", () => {
  const written = (title, due, person) => both(edit(1, { title, due, description: `Goal by ${person}.\n\nSteps.` }), inLine(1, `${title}, ask ${person}`));
  const { content, conflicts } = (base => mergeFile({ path: PATH, base: Buffer.from(base), ours: Buffer.from(written("Mine", "2026-12-30", "Lin")(base)), theirs: Buffer.from(written("Theirs", "2026-12-31", "Wang")(base)), theirsLogin: "alice" }))(note(task(1, { description: "Goal.\n\nSteps." }), task(2)));
  const records = conflicts.map((entry, index) => ({ schema: 1, id: id(index + 90), path: PATH, at: 1, oursLogin: "bob", theirsLogin: "alice", ...entry }));
  const orders = [records, records.toReversed()].flatMap(list => list.map((record, at) => [...list.slice(at), ...list.slice(0, at)]));
  const stateOf = raw => { const { data, shown, description } = tasks.parsePersonalTasks(raw).tasks.find(item => item.data.id === id(1)); return [data.title, shown, data.due, description]; };

  async function settled(t, order) {
    const host = createObsidian({ files: { [PATH]: String(content), ...Object.fromEntries(records.map(record => [`${FOLDER}/${record.id}.json`, JSON.stringify(record)])) } });
    t.after(() => host.dispose());
    await host.vault.load();
    host.app.plugins = { plugins: {}, enabledPlugins: new Set() };
    const { ConflictStore } = host.sandbox().source("orbit-sync/src/conflicts.js"), store = new ConflictStore({ app: host.app, engine: { changedSince: async () => false }, selfLogin: () => "bob", conflictFolder: () => FOLDER, conflictFolders: () => [FOLDER] });
    await store.load();
    for (const record of order) await store.resolve(record.id, "theirs");
    assert.equal(store.list().length, records.length - order.length);
    return host.disk.text(PATH);
  }

  it("can be settled in any order, or half on each of two devices, and leave every chosen version in the note", async t => {
    const chosen = ["Theirs", "Theirs, ask Wang", "2026-12-31", "Goal by Wang.\n\nSteps."];
    assert.deepEqual([records.length, stateOf(String(content))], [4, ["Mine", "Mine, ask Lin", "2026-12-30", "Goal by Lin.\n\nSteps."]]);
    for (const order of orders) {
      assert.deepEqual(stateOf(await settled(t, order)), chosen);
      const [here, there] = await Promise.all([order.slice(0, 2), order.slice(2)].map(half => settled(t, half)));
      const joined = mergeFile({ path: PATH, base: content, ours: Buffer.from(here), theirs: Buffer.from(there), theirsLogin: "alice" });
      assert.deepEqual([joined.conflicts, stateOf(String(joined.content))], [[], chosen]);
    }
  });

  async function cards(t, { base, ours, theirs }) {
    const merged = mergeFile({ path: PATH, base: Buffer.from(base), ours: Buffer.from(ours(base)), theirs: Buffer.from(theirs(base)), theirsLogin: "alice" });
    const list = merged.conflicts.map((entry, index) => ({ schema: 1, id: id(index + 90), path: PATH, at: 1, oursLogin: "bob", theirsLogin: "alice", ...entry }));
    const host = createObsidian({ files: { [PATH]: String(merged.content), ...Object.fromEntries(list.map(record => [`${FOLDER}/${record.id}.json`, JSON.stringify(record)])) } });
    t.after(() => host.dispose());
    await host.vault.load();
    host.app.plugins = { plugins: {}, enabledPlugins: new Set() };
    const { ConflictStore } = host.sandbox().source("orbit-sync/src/conflicts.js");
    const start = async () => { const store = new ConflictStore({ app: host.app, engine: { changedSince: async () => false }, selfLogin: () => "bob", conflictFolder: () => FOLDER, conflictFolders: () => [FOLDER] }); await store.load(); return store; };
    return { list, start, text: () => host.disk.text(PATH), write: (next, path = PATH) => host.disk.outside.write(path, next) };
  }
  const isAbout = part => ({ pointer }) => (pointer?.[1]?.text ?? pointer?.[1]) === part, words = text => edit(1, { description: text });

  for (const [first, mine, other] of [["due", "2026-12-30", "2026-12-31"], ["status", "in-review", "done"], ["title", "发布", "上线"]]) it(`a passage that ours emptied takes the other version after the choice about the ${first}, in the same window, after a restart or on another computer`, async t => {
    for (const [before, emptied, changed] of [["Goal.", "", "Goal: print."], ["Intro.\n\nGoal.\n\nEnd.", "Intro.\n\nEnd.", "Intro.\n\nGoal: print.\n\nEnd."]]) {
      const conflict = { base: note(task(2), task(1, { description: before })), ours: both(edit(1, { [first]: mine }), words(emptied)), theirs: both(edit(1, { [first]: other }), words(changed)) };
      for (const again of [false, true]) {
        const { list, start, text } = await cards(t, conflict), chosen = [first, "description"].map(part => list.find(isAbout(part)));
        assert.equal(list.length, 2);
        let store = await start();
        await store.resolve(chosen[0].id, "theirs");
        if (again) store = await start();
        await store.resolve(chosen[1].id, "theirs");
        const { data, description } = tasks.parsePersonalTasks(text()).tasks.find(item => item.data.id === id(1));
        assert.deepEqual([data[first], description.trim(), store.list().length], [other, changed, 0]);
      }
    }
  });

  it("a passage that ours emptied is not filled any more once somebody wrote there", async t => {
    const conflict = { base: note(task(1, { description: "Goal." }), task(2)), ours: both(edit(1, { due: "2026-12-30" }), words("")), theirs: both(edit(1, { due: "2026-12-31" }), words("Goal: print.")) };
    const { list, start, text, write } = await cards(t, conflict), store = await start();
    await store.resolve(list.find(isAbout("due")).id, "theirs");
    write(words("Something new.")(text()));
    const before = text();
    await assert.rejects(store.resolve(list.find(isAbout("description")).id, "theirs"), /changed since the conflict|改动/);
    assert.deepEqual([text(), store.list().length], [before, 1]);
  });

  it("after a choice about a field, a repeated line below the tasks is still found at its place", async t => {
    const repeated = "- 待定\n", below = line => raw => `${raw}\n${repeated.repeat(2)}${line}${repeated.repeat(2)}`, base = below(repeated)(note(task(1), task(2)));
    const { list, start, text, write } = await cards(t, { base, ours: edit(1, { due: "2026-12-30" }), theirs: edit(1, { due: "2026-12-31" }) }), at = text().indexOf(repeated.repeat(5)) + repeated.length * 2;
    const record = { ...list[0], id: id(95), kind: "text", pointer: undefined, from: at, to: at + repeated.length, quote: repeated, prefix: text().slice(at - 64, at), suffix: text().slice(at + repeated.length).slice(0, 64), base: "- 旧\n", ours: repeated, theirs: "- 周五\n" };
    write(JSON.stringify(record), `${FOLDER}/${record.id}.json`);
    const store = await start();
    for (const chosen of [list[0], record]) await store.resolve(chosen.id, "theirs");
    assert.ok(text().endsWith(`\n${repeated.repeat(2)}- 周五\n${repeated.repeat(2)}`), text().slice(-60));
  });
});
