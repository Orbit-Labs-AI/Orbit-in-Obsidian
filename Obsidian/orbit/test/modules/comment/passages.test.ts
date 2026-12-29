import assert from "node:assert/strict";
import test from "node:test";
import { moveAnchor, passages } from "../../../src/contracts/anchor.ts";
import {
  addPassage, commentModule, commentOf, comments, createComment, deleteComment, deleteThread, replyTo, restoreThread, resolveThread, threads,
  type NotePassage, type ThreadKey,
} from "../../../src/contracts/comment.ts";
import { selectionsFor, type Selections } from "../../../src/modules/comment/selections.ts";
import { fakeKeep } from "../../ui/fakes.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { waitingThreads } from "../../../src/modules/comment/waiting.ts";
import { watchPassages } from "../../../src/modules/comment/passages.ts";
import { collection, contract, implement, key, maybe, flag, operation, shape, text, writes, type By, type Key, type Module, type Operation, type Options } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { anchorStand, engine, NOTE, read, shownFor, SINCE, watched } from "./anchor-stand.ts";

const OTHER: Key<"file"> = "file:p9x4m2q7kd", PRIVATE: Key<"file"> = "file:secret9999", ALIAS: Key<"file"> = "file:k7older001";
const AGENT: By = { person: "me", agent: { id: "alphaino" } };
class Harbour extends Device {
  override setup() { return { ...super.setup(), workspace: { kind: "solo" as const, name: "Harbour" } }; }
}
async function start(count = 1, withAnchors = true, reader = engine) {
  const world = new World(11), hub = new Hub(world);
  const all = await Promise.all(Array.from({ length: count }, async () => {
    const same = (one: Key, other: Key) => one === other || [one, other].every(key => key === NOTE || key === ALIAS);
    const keep = fakeKeep(), privacy = (target: Key) => target === PRIVATE ? "private" as const : "shared" as const;
    let picks: Selections;
    const comment: Module = { of: commentModule, load: async () => ({ default: createCommentModule({
      privacy, chosen: selection => picks.get(selection), same, ...withAnchors ? { anchors: () => reader } : {},
    }) }) };
    const modules = withAnchors ? [anchorStand, comment] : [comment], device = new Harbour(world, modules, "me");
    const open = async () => { await device.open(); picks = selectionsFor(keep, device.orbit.me, privacy, same); for (const { of } of modules) await world.finish(device.orbit.part(of.id).start()); };
    await open();
    const call = <I, O>(operation: Operation<I, O, any>, input: I, options: Options = {}) => world.finish(device.orbit.me.call(operation, input, options));
    const asAgent = <I, O>(operation: Operation<I, O, any>, input: I, options: Options = {}) => world.finish(device.orbit.as(AGENT, "agent").call(operation, input, options));
    return { device, open, call, asAgent, same, keep, get picks() { return picks; }, thread: (key: ThreadKey) => device.orbit.me.get(threads, key)!, words: (key: ThreadKey) => device.orbit.me.get(threads, key)!.anchors.map(anchor => device.orbit.me.get(passages, anchor)?.read?.words) };
  }));
  const meet = async () => { for (let round = 0; round < 2; round++) for (const { device } of all) { await world.finish(hub.meet(device, "git")); await world.run(); } };
  return { world, all, meet, one: all[0]!, two: all[1]! };
}
const refused = (code: string) => (error: unknown) => { assert.equal((error as { code?: string }).code, code); return true; };
const place = (from: number, at: string = NOTE) => ({ at, since: SINCE, span: { from, to: from + 5 } });

test("a comment on three passages is one act, keeps their order, and stands the same after a restart", { tags: ["comment.exact-selection"] }, async () => {
  const { one } = await start();
  const selection = one.picks.set({ file: NOTE, reads: [read("zebra", 40), read("fee", 9), read("mast", 70)] });
  const { thread, comment } = (await one.call(createComment, { on: { selection }, text: "These three", comment: commentOf("s1") }, { key: "s1" })).out;
  assert.deepEqual(one.words(thread), ["zebra", "fee", "mast"]);
  assert.equal(one.thread(thread).on, NOTE);
  assert.equal(one.device.orbit.me.get(comments, comment)!.$.made.act, one.device.orbit.me.get(passages, one.thread(thread).anchors[0]!)!.$.made.act);
  await one.open();
  assert.deepEqual(one.words(thread), ["zebra", "fee", "mast"]);
  assert.equal(one.picks.get(selection)!.reads.length, 3);
});

test("private passages are refused before reading any text, checking a version or keeping evidence", { tags: ["comment.write", "comment.drafts"] }, async () => {
  const seen: string[] = [];
  const { one } = await start(1, true, { ...engine, read: (at, since, span) => {
    seen.push(at);
    return engine.read(at, since, span);
  } });
  const { thread } = (await one.call(createComment, { on: { item: NOTE }, text: "A public thread" })).out;
  for (const passages of [[place(1, PRIVATE)], [place(1), place(4, PRIVATE)], [{ at: PRIVATE + "/p/abc", since: "stale" }]]) {
    await assert.rejects(one.asAgent(createComment, { on: { passages }, text: "No quote" }), refused("private"));
    await assert.rejects(one.call(addPassage, { thread, on: { passages } }), refused("private"));
  }
  assert.deepEqual(seen, []);
  assert.throws(() => one.picks.set({ file: PRIVATE, reads: [read("Not for the record")] }), refused("private"));
  assert.equal(one.picks.rows.peek().length, 0);
  assert.equal([...one.device.orbit.me.all(passages)].length, 0);
});

test("a selection grows and shrinks while one writes, and never takes a passage of another note", async () => {
  const { one } = await start();
  const selection = one.picks.set({ file: NOTE, reads: [read("fee")] });
  assert.equal(one.picks.set({ selection, file: ALIAS, reads: [read("fee"), read("mast", 9)] }), selection);
  assert.throws(() => one.picks.set({ selection, file: OTHER, reads: [read("fee")] }), refused("other-note"));
  await assert.rejects(one.asAgent(createComment, { on: { selection }, text: "Not my choice" }), refused("no-passage"));
  assert.deepEqual(one.picks.get(selection)!.reads.map(({ words }) => words), ["fee", "mast"]);
  assert.equal(one.picks.get(selection)!.file, NOTE);
  one.picks.set({ selection, file: NOTE, reads: [read("fee")] });
  assert.equal(one.picks.get(selection)!.reads.length, 1);
  one.picks.release(selection);
  assert.equal(one.keep.size, 0);
});

test("only the person who made a selection may change it and it always has words", async () => {
  const { one, world } = await start();
  const wanted = { file: NOTE, reads: [read("fee")] };
  const selection = one.picks.set(wanted);
  const other = one.device.orbit.as({ person: "someone-else" }, "window");
  await assert.rejects(world.finish(other.call(createComment, { on: { selection }, text: "Not theirs" })), refused("no-passage"));
  assert.throws(() => one.picks.set({ file: NOTE, reads: [] }), refused("no-passage"));
  assert.throws(() => one.picks.set({ selection, file: NOTE, reads: [] }), refused("no-passage"));
  one.keep.full = true;
  assert.throws(() => one.picks.set({ selection, file: NOTE, reads: [read("other")] }), refused("failed"));
  assert.equal(one.picks.get(selection)!.reads[0]!.words, "fee");
});

test("several passages added together stay in the order in which they were picked", async () => {
  const { one } = await start();
  const { thread } = (await one.call(createComment, { on: { passages: [place(1)] }, text: "one" })).out;
  const before = one.thread(thread).anchors;
  const added = await one.call(addPassage, { thread, on: { passages: [place(21), place(15), place(9), place(30)] } });
  assert.deepEqual(one.thread(thread).anchors, [...before, ...added.out.anchors]);
});

test("sent again it is one comment; with another passage, or none, the draft is refused and nothing is widened", async () => {
  const { one } = await start();
  const on = { passages: [place(1), place(9)] }, said = { text: "Check", comment: commentOf("s1") };
  const first = (await one.asAgent(createComment, { on, ...said })).out;
  assert.deepEqual((await one.asAgent(createComment, { on, ...said })).out, first);
  await one.asAgent(addPassage, { thread: first.thread, on: { passages: [place(30)] } });
  assert.deepEqual((await one.asAgent(createComment, { on, ...said })).out, first);
  await assert.rejects(one.asAgent(createComment, { on: { passages: [place(1)] }, ...said }), refused("taken"));
  await assert.rejects(one.asAgent(createComment, { on: { item: NOTE }, ...said }), refused("taken"));
  await assert.rejects(one.call(createComment, { on: { selection: "selection:gone" }, text: "Check" }), refused("no-passage"));
  await assert.rejects(one.call(createComment, { on: { passages: [] }, text: "Check" }), refused("no-passage"));
  await assert.rejects(one.asAgent(createComment, { on: { passages: [{ at: NOTE, since: "v0" }] }, text: "Check" }), refused("stale"));
  await assert.rejects(one.asAgent(createComment, { on: { passages: [place(1), place(1, OTHER)] }, text: "Check" }), refused("other-note"));
  await assert.rejects(one.asAgent(createComment, { on: { passages: [place(1, PRIVATE)] }, text: "Check" }), refused("private"));
  assert.equal([...one.device.orbit.me.all(threads)].length, 1);
  assert.equal([...one.device.orbit.me.all(passages)].length, 3);
});

test("a passage comes later, on two devices apart: both stay, each chosen anew for itself", async () => {
  const { one, two, meet } = await start(2);
  const { thread } = (await one.call(createComment, { on: { passages: [place(1)] }, text: "Look" })).out;
  await meet();
  const [mine] = (await one.call(addPassage, { thread, on: { passages: [place(20)] } })).out.anchors;
  const [theirs] = (await two.call(addPassage, { thread, on: { passages: [place(30)] } })).out.anchors;
  await meet();
  assert.deepEqual(one.thread(thread).anchors, two.thread(thread).anchors);
  assert.deepEqual([...one.words(thread)].sort(), ["words 1", "words 20", "words 30"]);
  assert.equal(one.words(thread)[0], "words 1");
  assert.deepEqual(one.thread(thread).$.open, []);
  await one.call(moveAnchor, { anchor: mine!, to: place(50) });
  assert.equal(one.device.orbit.me.get(passages, mine!)!.chosen?.words, "words 50");
  assert.equal(one.device.orbit.me.get(passages, theirs!)!.chosen, null);
  await assert.rejects(one.call(addPassage, { thread, on: { passages: [place(1, OTHER)] } }), refused("other-note"));
  const full = Array.from({ length: 18 }, (_, at) => place(100 + at));
  await assert.rejects(one.call(addPassage, { thread, on: { passages: full } }), refused("too-many"));
  assert.equal(one.thread(thread).anchors.length, 3);
});

test("a reply names a passage of its thread and no other", { tags: ["comment.reply"] }, async () => {
  const { one } = await start();
  const { thread } = (await one.call(createComment, { on: { passages: [place(1), place(9)] }, text: "Look" })).out;
  const other = (await one.call(createComment, { on: { passages: [place(40)] }, text: "Else" })).out.thread;
  const about = one.thread(thread).anchors[1]!;
  const { comment } = (await one.call(replyTo, { thread, about, text: "The second" })).out;
  assert.equal(one.device.orbit.me.get(comments, comment)!.about, about);
  await assert.rejects(one.call(replyTo, { thread, about: one.thread(other).anchors[0]!, text: "No" }), refused("other-passage"));
});

test("without anchor a passage is refused before any write, and the note can still be discussed", async () => {
  const { one } = await start(1, false);
  await assert.rejects(one.call(createComment, { on: { passages: [place(1)] }, text: "Look" }), refused("off"));
  const { thread } = (await one.call(createComment, { on: { item: NOTE }, text: "Look" })).out;
  assert.deepEqual(one.thread(thread).anchors, []);
});

test("threads that noon's package wrote with one empty anchor read as threads on the whole note", async () => {
  const noonThreads = collection({
    id: "comment.threads", feature: "comment.write", name: { zh: "讨论", en: "Threads" }, key: { thread: key("thread") },
    fields: { on: text<Key>(400), anchor: maybe(key("anchor")), resolved: maybe(flag()), last: maybe(key("comment")) }, countsFor: { resolved: ["last"] }, quiet: ["last"],
  });
  const write = operation({
    id: "comment.create", feature: "comment.write", does: "write", agent: "may", name: { zh: "写", en: "Write" }, what: { zh: "写", en: "Write" },
    input: shape({ thread: key("thread") }), writes: [writes(noonThreads, { create: true })], says: () => "Write",
  });
  const noon = contract({ id: "comment", name: { zh: "评论", en: "Comments" }, what: { zh: "评论", en: "Comments" }, collections: [noonThreads], operations: { write } });
  const world = new World(11);
  const before = new Harbour(world, [{ of: noon, load: async () => ({ default: implement(noon, () => ({ operations: { write: (tx, { thread }) => { tx.create(noonThreads, { on: NOTE, anchor: null }, { key: thread }); } } })) }) }], "me");
  await before.open();
  await world.finish(before.orbit.me.call(write, { thread: "thread:noon1" }));
  await before.close();
  const now: Module = { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared", anchors: () => engine }) }) };
  const after = new Harbour(world, [anchorStand, now], "me", { disk: before.disk, local: before.local });
  await after.open();
  for (const { of } of [anchorStand, now]) await world.finish(after.orbit.part(of.id).start());
  const row = () => after.orbit.me.get(threads, "thread:noon1")!;
  assert.deepEqual([row().on, row().anchors, row().resolved], [NOTE, [], null]);
  await world.finish(after.orbit.me.call(replyTo, { thread: "thread:noon1", text: "Still here" }));
  await world.finish(after.orbit.me.call(addPassage, { thread: "thread:noon1", on: { passages: [place(1)] } }));
  await world.finish(after.orbit.me.call(resolveThread, { thread: "thread:noon1" }, { expect: row().$.revision }));
  assert.deepEqual([row().anchors.length, row().resolved], [1, true]);
});

test("the read for marks names every passage of a note once, follows threads and places, and asks nothing for a note without any", { tags: ["comment.marks"] }, async () => {
  const { one, world } = await start();
  watched.clear();
  let told: readonly NotePassage[] = [], times = 0;
  const stop = watchPassages(one.device.orbit.me, engine, one.same, ALIAS, all => { told = all; times += 1; });
  await world.run();
  assert.equal(watched.get(ALIAS)?.size ?? 0, 0);
  await one.call(createComment, { on: { item: NOTE }, text: "Whole" });
  const { thread } = (await one.call(createComment, { on: { passages: [place(1), place(9)] }, text: "Look" })).out;
  await one.call(createComment, { on: { passages: [place(1, OTHER)] }, text: "Elsewhere" });
  await world.run();
  assert.equal(watched.get(ALIAS)!.size, 1);
  const [first, second] = one.thread(thread).anchors;
  for (const show of watched.get(ALIAS)!) show(new Map([[first!, shownFor("words 1")], [second!, shownFor("words 9")]]));
  assert.deepEqual(told.map(({ anchor, nth, of, resolved }) => [anchor, nth, of, resolved]), [[first, 1, 2, false], [second, 2, 2, false]]);
  await one.call(resolveThread, { thread }, { expect: one.thread(thread).$.revision });
  await world.run();
  assert.equal(told.every(({ resolved }) => resolved), true);
  stop();
  const before = times;
  assert.equal(watched.get(ALIAS)!.size, 0);
  await one.call(createComment, { on: { passages: [place(3)] }, text: "Later" });
  await world.run();
  assert.equal(times, before);
});

test("a hidden thread stops marking its passages and cannot acquire a new one until restored", { tags: ["comment.delete", "comment.marks"] }, async () => {
  const { one, world } = await start();
  const { thread } = (await one.call(createComment, { on: { passages: [place(1)] }, text: "Look" })).out;
  const anchor = one.thread(thread).anchors[0]!;
  let marks: readonly NotePassage[] = [];
  const stop = watchPassages(one.device.orbit.me, engine, one.same, NOTE, rows => { marks = rows; });
  const point = () => { for (const show of watched.get(NOTE) ?? []) show(new Map([[anchor, shownFor("words 1")]])); };
  await world.run();
  point();
  assert.equal(marks.length, 1);
  await one.call(deleteThread, { thread }, { expect: one.thread(thread).$.revision });
  await world.run();
  assert.equal(marks.length, 0);
  await assert.rejects(one.call(addPassage, { thread, on: { passages: [place(9)] } }), refused("missing"));
  await one.call(restoreThread, { thread }, { expect: one.thread(thread).$.revision });
  await world.run();
  point();
  assert.equal(marks.length, 1);
  stop();
});

test("a deleted comment or thread never supplies words to the inbox", { tags: ["comment.delete", "inbox.comment-relevance"] }, async () => {
  const { one } = await start();
  const me = one.device.orbit.me, inbox = waitingThreads(me);
  const titles = async () => (await inbox.read(me)).entries.map(row => row.title);
  const { thread } = (await one.call(createComment, { on: { passages: [place(1)] }, text: "Question" })).out;
  const { comment } = (await one.asAgent(replyTo, { thread, text: "Private after removal" })).out;
  assert.deepEqual(await titles(), ["Private after removal"]);
  await one.call(deleteThread, { thread }, { expect: one.thread(thread).$.revision });
  assert.deepEqual(await titles(), []);
  await one.call(restoreThread, { thread }, { expect: one.thread(thread).$.revision });
  assert.deepEqual(await titles(), ["Private after removal"]);
  await one.call(deleteComment, { comment }, { expect: [me.get(comments, comment)!.$.revision, one.thread(thread).$.revision] });
  assert.deepEqual(await titles(), []);
});
