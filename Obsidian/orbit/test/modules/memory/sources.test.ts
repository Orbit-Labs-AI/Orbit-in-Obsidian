import assert from "node:assert/strict";
import { test } from "node:test";
import { chats, createQuestion, deleteChat } from "../../../src/contracts/alphaino.ts";
import { comments, createComment, deleteComment, threads, updateComment } from "../../../src/contracts/comment.ts";
import { createDecision } from "../../../src/contracts/decision.ts";
import { ensureFile, registeredFiles } from "../../../src/contracts/document.ts";
import { confirmEntries, entries, getEntry, looks, setLook, type EntryShown } from "../../../src/contracts/memory.ts";
import { createTask, deleteTask, tasks } from "../../../src/contracts/task.ts";
import { agentEntry, contract, implement, offer, pages, type AgentEntry, type Origin, type PageNow, type Setup, type Values } from "../../../src/kernel/index.ts";
import { createPlaces } from "../../../src/modules/memory/places.ts";
import { modules } from "../../../src/modules/index.ts";
import { World } from "../../kit/world/world.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { VaultDevice } from "../document/harness.ts";
import { around, desk, filling, memory, refused } from "./fixture.ts";

const states = (row: EntryShown) => row.sources.map(one => one.state);

test("quoted words are checked at their own place, without following links or recursively reading another memory's sources", { tags: ["memory.sources"] }, async () => {
  const { write, read, correct, list, subjects, close, revision, call, undo, merge } = await desk();
  try {
    const first = await write({ text: "Meeting", details: "Every Monday" });
    const other = await write({ text: "Notes", sources: [
      { at: first, title: "Meeting", words: "Every Monday" },
      { at: first, title: "Meeting", words: "Tuesday" },
      { at: "https://example.org", title: "Website", words: "Not fetched" },
      { at: "message:unsent", title: "Message" },
    ] });
    assert.deepEqual(states(await read(other)), ["same", "changed", "same", "unchecked"]);
    assert.deepEqual((await list({ only: "look" })).map(one => one.entry), [other]);
    assert.equal((await subjects()).look, 1);
    const { act } = await call(confirmEntries, { entries: [other] }, { expect: revision(other) });
    const confirmed = await read(other);
    assert.equal(confirmed.look, false);
    assert.match(confirmed.sources[1]!.words!, /Every Monday/);
    await undo(act!);
    assert.equal((await read(other)).sources[1]!.words, "Tuesday");
    await correct(first, { sources: { add: [{ at: other, title: "Notes", words: "Notes" }] } });
    assert.equal((await subjects()).look, 1);
    const keep = await write("Schedule");
    await merge([keep, first], { text: "New meeting" });
    assert.deepEqual(states(await read(other)), ["same", "changed", "same", "unchecked"]);
  } finally { await close(); }
});

class Notes extends VaultDevice {
  readonly editor = new MemoryPages();
  peak = 0;
  active = 0;
  override setup(): Setup {
    const base = super.setup(), editor = this.editor;
    const turn = async <T>(path: string, origin: Origin, work: (now: PageNow) => { readonly write: string | null; then(saved: boolean): T }, signal: AbortSignal) => {
      if (!editor.panes(path).length) {
        this.peak = Math.max(this.peak, ++this.active);
        try { editor.files.set(path, await this.vault.service.read(path)); }
        finally { this.active--; }
      }
      return editor.turn(path, origin, work, signal);
    };
    return { ...base, services: [...base.services ?? [], offer(pages, { panes: path => editor.panes(path), turn })] };
  }
  openMemory() { return desk({ world: this.world, device: this }); }
  still() { return this.world.finish(this.orbit.still()); }
}

const documents = modules.filter(({ of }) => of.id === "docmodel");

test("a note follows its key through moves and renames; a block is checked at that block even when the old words remain elsewhere", { tags: ["memory.sources"] }, async () => {
  const device = new Notes(new World(121), [...around, ...documents, memory]), { vault } = device;
  const path = "First.md", moved = "Notes/Moved.md", original = "Monday ^when\n\nMonday";
  vault.seed(path, original);
  const { call, read, write, row, undo, list, revision, close } = await device.openMemory();
  try {
    const { out: { file } } = await call(ensureFile, { path });
    const entry = await write({ text: "Monday meeting", sources: [
      { at: file, title: "First", words: "Monday" },
      { at: file + "/^when", title: "First", words: "Monday" },
      { at: file + "/^never", title: "First", words: "Monday" },
    ] });
    assert.equal(vault.counts.reads, 0);
    assert.deepEqual(states(await read(entry)), ["same", "same", "gone"]);
    assert.equal(vault.counts.reads, 1);
    vault.rename(path, moved);
    await device.still();
    assert.deepEqual(states(await read(entry)), ["same", "same", "gone"]);
    const before = vault.counts.reads;
    vault.edit(moved, "Tuesday ^when\n\nMonday");
    await device.still();
    assert.equal(vault.counts.reads, before);
    assert.deepEqual(states(await read(entry)), ["same", "changed", "gone"]);
    assert.equal(vault.counts.reads, before + 1);
    const done = await call(confirmEntries, { entries: [entry] }, { expect: revision(entry) });
    assert.equal((await list({ only: "look" })).length, 0);
    assert.equal(row(entry)!.sources[1]!.title, "Moved");
    assert.match(row(entry)!.sources[1]!.words!, /^Tuesday/);
    assert.equal(row(entry)!.sources[2]!.gone, true);
    await undo(done.act!);
    assert.deepEqual(states(await read(entry)), ["same", "changed", "gone"]);
    vault.edit(moved, "Wednesday");
    await device.still();
    assert.deepEqual(states(await read(entry)), ["changed", "gone", "gone"]);
    vault.remove(moved);
    await device.still();
    assert.deepEqual(states(await read(entry)), ["gone", "gone", "gone"]);
  } finally { await close(); }
});

test("a note still on its way is not gone; a changed editor counts before saving to disk", { tags: ["memory.sources"] }, async () => {
  const device = new Notes(new World(122), [...around, ...documents, memory]), { vault } = device, path = "On the way.md";
  vault.seed(path, "Monday");
  const { call, read, write, revision, close, row } = await device.openMemory();
  try {
    const { out: { file } } = await call(ensureFile, { path });
    const entry = await write({ text: "Weekly meeting", sources: [{ at: file, title: "On the way", words: "Monday" }] });
    vault.removeSilent(path);
    assert.deepEqual(states(await read(entry)), ["not-here"]);
    await call(confirmEntries, { entries: [entry] }, { expect: revision(entry) });
    assert.ok(!row(entry)!.sources[0]!.gone);
    vault.create(path, "Monday", { is: "carrier" });
    await device.still();
    assert.deepEqual(states(await read(entry)), ["same"]);
    const pane = device.editor.open(path);
    pane.dispatch({ changes: { from: 0, to: 6, insert: "Tuesday" } });
    assert.deepEqual(states(await read(entry)), ["changed"]);
    pane.dispatch({ changes: { from: 0, to: 7, insert: "Monday" } });
    assert.deepEqual(states(await read(entry)), ["same"]);
  } finally { await close(); }
});

test("1,000 entries from 300 notes: no startup reads, one per note, none next time or on restart, one after one edit", { tags: ["memory.sources"], timeout: 60_000 }, async () => {
  const rows: Values<typeof entries>[] = [], device = new Notes(new World(123), [...around, ...documents, filling(rows)]);
  const { vault } = device;
  for (let i = 0; i < 300; i++) vault.seed(i + ".md", "Today Tomorrow Later Again");
  const before = await device.openMemory();
  for (let i = 0; i < 300; i++) {
    const { out: { file } } = await before.call(ensureFile, { path: i + ".md" });
    for (const words of ["Today", "Tomorrow", "Later", "Again"].slice(0, i < 100 ? 4 : 3)) {
      rows.push({ text: i + " " + words, sources: [{ at: file, title: String(i), words }], always: false, lent: false });
    }
  }
  const fill = Object.values(device.modules.find(one => one.of.id === "memory")!.of.operations!)[0]!;
  await before.call(fill, {});
  await before.close();
  Object.assign(device, { modules: device.modules.map(one => one.of.id === "memory" ? memory : one) });
  const first = await device.openMemory();
  try {
    assert.equal(vault.counts.reads, 0);
    assert.equal((await first.subjects()).look, 0);
    assert.equal(vault.counts.reads, 300);
    assert.ok(device.peak <= 20);
    assert.equal([...first.me.all(looks)].length, 1_000);
    assert.equal((await first.list({ only: "look" })).length, 0);
    assert.equal(vault.counts.reads, 300);
  } finally { await first.close(); }
  const next = await device.openMemory();
  try {
    assert.equal((await next.subjects()).look, 0);
    assert.equal(vault.counts.reads, 300);
    const last = vault.service.get("0.md")!.changed;
    vault.edit("0.md", "Today Tomorrow Later After", { is: "typed" }, last);
    await device.still();
    assert.equal(vault.counts.reads, 300);
    const changed = [...next.me.all(entries)].find(row => row.text === "0 Again")!;
    assert.deepEqual(states(await next.read(changed.key)), ["changed"]);
    assert.equal((await next.subjects()).look, 1);
    assert.equal((await next.list({ only: "look" }))[0]?.text, "0 Again");
    assert.equal(vault.counts.reads, 301);
  } finally { await next.close(); }
});

test("task titles and full descriptions, edited comments and decisions are live: a deletion marks the source", { tags: ["memory.sources"] }, async () => {
  const extra = modules.filter(({ of }) => ["comment", "task", "decision"].includes(of.id));
  const device = new Notes(new World(124), [...around, ...extra, ...documents, memory]);
  const { call, read, write, me, close } = await device.openMemory();
  try {
    const task = (await call(createTask, { title: "Mail invitations", description: "Details ".repeat(600) + "to Terry" })).out.tasks[0]!;
    const { comment, thread } = (await call(createComment, { on: { item: task }, text: "Only by post" })).out;
    const decision = (await call(createDecision, { question: "Who sends?", options: [{ words: "Alice" }, { words: "Bob" }] })).out.decisions[0]!;
    const entry = await write({ text: "Party invitations", sources: [
      { at: task, title: "Mail", words: "Mail invitations" }, { at: task, title: "Mail", words: "to Terry" },
      { at: comment, title: "Comment", words: "Only by post" }, { at: decision, title: "Who sends?", words: "Bob" },
    ] });
    assert.deepEqual(states(await read(entry)), ["same", "same", "same", "same"]);
    const made = me.get(comments, comment)!.$.made.act;
    await device.world.finish(device.orbit.store.commit({
      by: me.by, via: "test", op: updateComment.id,
      do: [{ in: comments.id, id: comment, set: { said: { text: "By email", names: [] } }, over: { said: [made] }, seen: [made] }],
    }, me.signal));
    assert.deepEqual(states(await read(entry)), ["same", "same", "changed", "same"]);
    await call(deleteComment, { comment }, { expect: [me.get(comments, comment)!.$.revision, me.get(threads, thread)!.$.revision] });
    await call(deleteTask, { tasks: [task], reason: "Cancelled" }, { expect: me.get(tasks, task)!.$.revision });
    assert.deepEqual(states(await read(entry)), ["gone", "gone", "gone", "same"]);
  } finally { await close(); }
});

test("an agent cannot write the device's source checks", { tags: ["memory.sources"] }, async () => {
  const { agent, close } = await desk();
  try {
    await assert.rejects(agent()(setLook, { looks: [{ look: "look:invented", read: 10, is: "same" }] }), refused("not-allowed"));
  } finally { await close(); }
});

test("a quote from a chat is gone with the chat, even though its turns are still stored", { tags: ["memory.sources"] }, async () => {
  const { call, write, read, me, close } = await desk({ of: [memory, ...modules.filter(({ of }) => of.id === "alphaino")] });
  try {
    const { chat, turn } = (await call(createQuestion, { words: "Could Terry come tomorrow?" })).out;
    const entry = await write({ text: "Invite Terry", sources: [{ at: turn, title: "Chat", words: "Terry" }] });
    assert.deepEqual(states(await read(entry)), ["same"]);
    await call(deleteChat, { chat }, { expect: me.get(chats, chat)!.$.revision });
    assert.deepEqual(states(await read(entry)), ["gone"]);
  } finally { await close(); }
});

test("only the caller's own chat may check a private place, even after this device remembered the answer", { tags: ["memory.sources"] }, async () => {
  let agents!: AgentEntry, places!: ReturnType<typeof createPlaces>;
  const of = contract({ id: "agent", uses: [agentEntry], reads: [registeredFiles], name: { en: "Agent", zh: "智能体" } });
  const world = new World(125), device = new Notes(world, [...around, ...documents, memory, {
    of, load: async () => ({ default: implement(of, context => {
      agents = context.use(agentEntry);
      places = createPlaces(context);
      return {};
    }) }),
  }]);
  const path = "Private/Letters.md";
  device.vault.seed(path, "To Terry");
  const { orbit, call, write, read, me, close } = await device.openMemory();
  try {
    await world.finish(orbit.part("agent").start());
    const run = (at: "own-chat" | "comment:shared") => agents.open({
      from: me, agent: { id: "writer" }, signal: new AbortController().signal, bounds: () => ({ yes: true }), answer: { at },
    });
    const { out: { file } } = await call(ensureFile, { path });
    const entry = await write({ text: "Recipient", sources: [{ at: file, title: "Letters", words: "Terry" }] });
    assert.deepEqual(states(await read(entry)), ["same"]);
    const own = run("own-chat"), shared = run("comment:shared");
    assert.deepEqual(states((await world.finish(own.call(getEntry, { entry }))).out), ["same"]);
    assert.ok(agents.drew(own));
    assert.equal(await world.finish(places.placeNow(shared, file)), "gone");
    assert.ok(!agents.drew(shared));
    assert.equal(device.vault.counts.reads, 1);
    const current = await world.finish(places.placeNow(own, file));
    assert.ok(typeof current === "object" && current.words === "To Terry");
    assert.equal(await world.finish(places.placeNow(own, file + "/^invented")), "gone");
    assert.deepEqual(states(await read(entry)), ["same"]);
  } finally { await close(); }
});

test("confirmation merges coinciding quotes without splitting a character or copying a secret; Undo restores both", { tags: ["memory.sources"] }, async () => {
  const device = new Notes(new World(126), [...around, ...documents, memory]), path = "Project.md";
  device.vault.seed(path, "A".repeat(399) + "😀 goes last");
  const { call, write, read, row, revision, undo, close } = await device.openMemory();
  try {
    const { out: { file } } = await call(ensureFile, { path });
    const entry = await write({ text: "Plan", sources: ["before", "after"].map(words => ({ at: file, title: "Project", words })) });
    const confirm = () => call(confirmEntries, { entries: [entry] }, { expect: revision(entry) });
    const { act } = await confirm();
    assert.deepEqual(states(await read(entry)), ["same"]);
    assert.equal(row(entry)!.sources[0]!.words, "A".repeat(399));
    const reads = device.vault.counts.reads;
    await undo(act!);
    assert.deepEqual(row(entry)!.sources.map(one => one.words), ["before", "after"]);
    assert.equal(device.vault.counts.reads, reads);
    device.vault.edit(path, "sk-ant-" + "sample0001notakey".repeat(2));
    await device.still();
    await assert.rejects(confirm(), refused("secret"));
    assert.deepEqual(row(entry)!.sources.map(one => one.words), ["before", "after"]);
  } finally { await close(); }
});
