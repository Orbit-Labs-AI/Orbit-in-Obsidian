import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const require = createRequire(import.meta.url);
const tasks = require("../../orbit-core/collab/personal-tasks.js");
const { mergeFile } = require("../src/merge.js");

const PATH = "团队/成员与分工/Alice A (@alice)/任务与待办.md", FOLDER = "collaboration/state/conflicts";
const id = index => `${String(index).padStart(8, "0")}-0000-4000-8000-${String(index).padStart(12, "0")}`;
const task = (index, extra = {}) => ({
  version: 1, id: id(index), owner: "alice", title: `Task ${index}`, status: "todo", assignees: ["alice"], editors: [], permission: "team", priority: "none", parentId: "", due: "",
  rank: index, createdAt: "2026-12-22T09:00:00.000Z", createdBy: "alice", updatedAt: "2026-12-22T09:00:00.000Z", updatedBy: "alice", ...extra,
});
const note = (...list) => list.reduce((raw, { description = "", ...data }) => tasks.appendTask(raw, data, description, { path: PATH }), `---\nOwner: alice\n---\n\n# Tasks\n\n${tasks.emptyRegion()}`);
const edit = (index, patch) => raw => tasks.updatePersonalTask(raw, id(index), patch, { path: PATH });

async function open(t, { base, ours, theirs, actor = "bob", admins = [], others = [], later = raw => raw }) {
  const merged = mergeFile({ path: PATH, base: Buffer.from(base), ours: Buffer.from(ours(base)), theirs: Buffer.from(theirs(base)), theirsLogin: "alice" });
  const records = merged.conflicts.map((entry, index) => ({ schema: 1, id: id(index + 90), path: PATH, at: 1, oursLogin: "alice", theirsLogin: "alice", ...entry }));
  assert.equal(records.length, 1);
  const host = createObsidian({ files: { [PATH]: later(String(merged.content)), [`${FOLDER}/${records[0].id}.json`]: JSON.stringify(records[0]) } });
  t.after(() => host.dispose());
  await host.vault.load();
  const identity = { version: 1, access: { can: () => ({ ok: true }) }, isAdmin: login => admins.includes(login), list: () => others };
  host.app.plugins = { plugins: { "orbit-identity": { api: identity } }, enabledPlugins: new Set(["orbit-identity"]) };
  const { ConflictStore } = host.sandbox().source("orbit-sync/src/conflicts.js");
  const store = new ConflictStore({ app: host.app, engine: { changedSince: async () => false }, selfLogin: () => actor, conflictFolder: () => FOLDER, conflictFolders: () => [FOLDER] });
  await store.load();
  const [record] = store.list(), text = () => host.disk.text(PATH);
  return {
    record, text, switchTo: login => { actor = login; }, whyNot: () => store.whyNot(record), choose: choice => store.resolve(record.id, choice), write: next => host.disk.outside.write(PATH, next),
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

  it("who may edit a task is settled by its owner or an admin alone", async t => {
    const conflict = { base: note(task(1, { assignees: ["bob"] }), task(2)), ours: edit(1, { permission: "participants" }), theirs: edit(1, { permission: "owner" }) };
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
    const elsewhere = (index, values) => ({ id: id(index), kind: "task", assignees: [], conflicts: {}, values: { title: `Task ${index}`, owner: "carol", permission: "team", ...values } });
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
    const retyped = words => raw => raw.replace("Task 1 ^", `${words} ^`), conflict = { base: note(task(1, { description: "长".repeat(4200) }), task(2)), ours: retyped("原文"), theirs: retyped("新文") };
    await assertRefused(await open(t, conflict), ["both"], /./);
    const card = await open(t, conflict);
    await card.choose("theirs");
    assert.deepEqual([card.task(1).shown, card.closed()], ["新文", true]);
    await assertRefused(await open(t, { ...conflict, later: raw => raw.replace("原文 ^", "原文，周五前 ^") }), ["theirs"], /./);
  });
});
