import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { commentOf, commentRefusals, comments, commentModule, createComment, draftOf, reopenThread, resolveThread, threads, type ThreadKey } from "../../../../src/contracts/comment.ts";
import { createTask } from "../../../../src/contracts/task.ts";
import { taskModules } from "../../task/fixture.ts";
import { parts } from "../../../../src/contracts/detail.ts";
import { drafts, editorModule, setDraft, type PickedItem, type Sending } from "../../../../src/contracts/editor.ts";
import type { Draw, Key } from "../../../../src/kernel/index.ts";
import { createCommentModule } from "../../../../src/modules/comment/index.ts";
import { draftedOn, replyIn, startOn } from "../../../../src/modules/comment/window/sending.ts";
import { Device, World } from "../../../kit/world/world.ts";

let privacy: "shared" | "private" | "unknown" = "shared";
const comment = { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => privacy }) }) };
const editor = { of: editorModule, load: () => import("../../../../src/modules/editor/index.ts") };
const HARBOUR = "file:k7m2q9xd4p" as Key, TIDE = "file:t1d3tab1es" as Key;
const sending = (key: string, picks: readonly PickedItem[] = [], lapsed: readonly PickedItem[] = []): Sending => ({ key, picks, lapsed, base: undefined, action: "send", question: "none" });
const open = async (world: World, device: Device) => { await device.open(); await world.finish(device.orbit.part("comment").start()); };
const opened = async (seed: number) => { privacy = "shared"; const world = new World(seed), device = new Device(world, [editor, comment]); await open(world, device); return { world, device }; };

test("the folded line of a task says how many comments it has, and invites the first one", { tags: ["comment.in-item"] }, async () => {
  privacy = "shared";
  const world = new World(2), device = new Device(world, [...taskModules, comment]);
  await open(world, device);
  const { me } = device.orbit, said: string[] = [];
  const item = (await world.finish(me.call(createTask, { title: "Bridge" }))).out.tasks[0]!;
  const other = (await world.finish(me.call(createTask, { title: "Other" }))).out.tasks[0]!;
  const stop = me.items(parts, all => { all.find(one => one.id === "comments")?.code?.says?.(item, me, words => { if (words && words.en !== said.at(-1)) said.push(words.en); }); });
  await world.run();
  const { out: { thread } } = await world.finish(me.call(createComment, { on: { item }, text: "Where?" }));
  await world.finish(me.call(createComment, { on: { item: other }, text: "Elsewhere" }));
  await world.finish(replyIn(me, thread).send("Here", sending("answer")));
  await world.finish(me.call(resolveThread, { thread }, { expect: me.get(threads, thread)!.$.revision }));
  await world.run();
  stop();
  deepStrictEqual(said, ["Write a comment", "1 comment", "2 comments", "2 comments, resolved"]);
  await device.close();
});

test("the comments part opens at a reply only on the task that owns it", { tags: ["comment.in-item"] }, async () => {
  const world = new World(), inputs: unknown[] = [];
  const draw: Draw = screen => { inputs.push(screen.input); };
  const device = new Device(world, [...taskModules, { of: commentModule, load: async () => ({ default: createCommentModule({ draw, privacy: () => "shared" }) }) }]);
  await open(world, device);
  try {
    const { me } = device.orbit;
    const item = (await world.finish(me.call(createTask, { title: "Bridge" }))).out.tasks[0]!;
    const { out: { thread } } = await world.finish(me.call(createComment, { on: { item }, text: "Where?" }));
    await world.finish(replyIn(me, thread).send("Here", sending("answer")));
    const comment = commentOf("answer"), at = "comments/" + comment;
    let show: Draw | undefined;
    const stop = me.items(parts, all => { show = all.find(one => one.id === "comments")?.code?.draw; });
    await world.run();
    stop();
    ok(show, "the task takes a comments part");
    for (const task of [item, "task:other"]) await show({ input: { item: task, at } } as Parameters<Draw>[0], me);
    deepStrictEqual(inputs, [{ on: item, thread, comment, embedded: true }, { on: "task:other", embedded: true, missingComment: true }]);
  } finally {
    await device.close();
  }
});

test("a sending makes one thread on its note, and pressed again or sent again after a restart it is still one", async () => {
  const { world, device } = await opened(3), begun: ThreadKey[] = [], text = "The **fee** is\n\n- 40 crowns";
  const first = startOn(device.orbit.me, HARBOUR, thread => begun.push(thread));
  const [once, twice] = await world.finish(Promise.all([first.send(text, sending("k1")), first.send(text, sending("k1"))]));
  deepStrictEqual(once, { done: true, made: commentOf("k1") });
  deepStrictEqual(twice, once);
  await device.close();
  await open(world, device);
  deepStrictEqual(await world.finish(startOn(device.orbit.me, HARBOUR, thread => begun.push(thread)).send(text, sending("k1"))), once);
  const { me } = device.orbit, rows = [...me.all(comments)];
  strictEqual(new Set(begun).size, 1);
  deepStrictEqual(rows.map(row => [row.thread, row.said.text]), [[begun[0], text]]);
  deepStrictEqual([...me.all(threads)].map(row => [row.on, row.anchors.length, row.resolved]), [[HARBOUR, 0, null]]);
});

test("the same sending with other words or about another note says so and keeps what was said first", async () => {
  const { world, device } = await opened(4), { me } = device.orbit, begun: ThreadKey[] = [];
  await world.finish(startOn(me, HARBOUR, () => {}).send("40 crowns", sending("k1")));
  for (const [on, text] of [[HARBOUR, "50 crowns"], [TIDE, "40 crowns"]] as const) {
    const again = await world.finish(startOn(me, on, thread => begun.push(thread)).send(text, sending("k1")));
    ok("failed" in again! && again.failed.length > 0);
  }
  deepStrictEqual(begun, []);
  deepStrictEqual([...device.orbit.me.all(comments)].map(row => row.said.text), ["40 crowns"]);
});

test("a comment that stands already under the key of a sending is never taken for it, and what was written goes out once it has a new key", async () => {
  const { world, device } = await opened(8), { me } = device.orbit, begun: ThreadKey[] = [];
  await world.finish(me.call(createComment, { on: { item: HARBOUR }, text: "40 crowns", comment: commentOf("k1") }));
  const { send } = startOn(me, HARBOUR, thread => begun.push(thread));
  deepStrictEqual(await world.finish(send("50 crowns", sending("k1"))), { failed: me.say(commentRefusals.taken) });
  deepStrictEqual(await world.finish(replyIn(me, [...me.all(threads)][0]!.thread).send("50 crowns", sending("k1"))), { failed: me.say(commentRefusals.taken) });
  deepStrictEqual([begun, [...me.all(comments)].map(row => row.said.text)], [[], ["40 crowns"]]);
  deepStrictEqual(await world.finish(send("50 crowns", sending("k2"))), { done: true, made: commentOf("k2") });
});

test("an unclassified note keeps the failed sending, which goes out once the note is shared", async () => {
  const { world, device } = await opened(9), { me } = device.orbit, begun: ThreadKey[] = [];
  await world.finish(startOn(me, HARBOUR, thread => begun.push(thread)).send("How much?", sending("k1")));
  const start = startOn(me, HARBOUR, thread => begun.push(thread)), reply = replyIn(me, begun[0]!), said = () => [...me.all(comments)].map(row => row.said.text).sort();
  privacy = "unknown";
  for (const { send } of [start, reply]) deepStrictEqual(await world.finish(send("40 crowns", sending("k2"))), { failed: me.say(commentRefusals.private) });
  deepStrictEqual([begun.length, said()], [1, ["How much?"]]);
  privacy = "shared";
  deepStrictEqual(await world.finish(reply.send("40 crowns", sending("k2"))), { done: true, made: commentOf("k2") });
  deepStrictEqual(said(), ["40 crowns", "How much?"]);
});

test("a pick that names nobody and nothing stays plain text and never stops a sending", async () => {
  const { world, device } = await opened(10), { me } = device.orbit, target = { to: "note", file: TIDE };
  const values = ["notes/harbour.md", '{"tag":"urgent"}', "null", '{"target":"Tide"}', JSON.stringify({ target })];
  const picks = values.map((value, at) => ({ id: `p${at}`, trigger: at < 4 ? "tag" : "mention", value, text: "word", from: at * 5, to: at * 5 + 4 }));
  deepStrictEqual(await world.finish(startOn(me, HARBOUR, () => {}).send("word word word word word", sending("k1", picks))), { done: true, made: commentOf("k1") });
  deepStrictEqual(me.get(comments, commentOf("k1"))!.said.names, [{ from: 20, to: 24, target }]);
});

test("a draft begun under an earlier key of the note is found again and goes out under that key", async () => {
  const { world, device } = await opened(11), { me } = device.orbit, EARLIER = "file:earl1erkey" as Key, same = (one: Key, other: Key) => one === other || [one, other].every(key => key === HARBOUR || key === EARLIER);
  const keep = async (...parts: readonly string[]) => { await world.finish(me.call(setDraft, { draft: JSON.stringify(parts), module: parts[0]!, parts: [...parts], preview: "40", text: "40 crowns", sending: "k1" })); };
  await keep(...draftOf(me.me, { on: TIDE }));
  await keep(...draftOf("somebody-else", { on: EARLIER }));
  await keep(...draftOf(me.me, { new: "selection:1" }));
  strictEqual(draftedOn(me, HARBOUR, same), HARBOUR);
  await keep(...draftOf(me.me, { on: EARLIER }));
  strictEqual(draftedOn(me, HARBOUR, same), EARLIER);
  let thread!: ThreadKey;
  const again = startOn(me, draftedOn(me, HARBOUR, same), made => { thread = made; });
  ok(me.get(drafts, JSON.stringify(again.draft)));
  deepStrictEqual(await world.finish(again.send("40 crowns", sending("k1"))), { done: true, made: commentOf("k1") });
  strictEqual(me.get(threads, thread)!.on, EARLIER);
  await keep(...draftOf(me.me, { on: HARBOUR }));
  strictEqual(draftedOn(me, HARBOUR, same), HARBOUR);
});

test("a reply opens the thread again, and only what was picked becomes a name", async () => {
  const { world, device } = await opened(5), { me } = device.orbit;
  let thread!: ThreadKey;
  await world.finish(startOn(me, HARBOUR, made => { thread = made; }).send("How much?", sending("k1")));
  await world.finish(me.call(resolveThread, { thread }, { expect: me.get(threads, thread)!.$.revision }));
  const target = { to: "note", file: TIDE };
  const picks = [{ id: "p1", trigger: "mention", value: JSON.stringify({ target }), text: "Tide", from: 4, to: 8 }];
  const { send } = replyIn(me, thread);
  deepStrictEqual(await world.finish(send("See Tide, @harbour-master", sending("k2", picks))), { done: true, made: commentOf("k2") });
  strictEqual(me.get(threads, thread)!.resolved, null);
  deepStrictEqual(await world.finish(send("See Tide, @harbour-master", sending("k2", picks))), { done: true, made: commentOf("k2") });
  deepStrictEqual(me.get(comments, commentOf("k2"))!.said.names, [{ from: 4, to: 8, target }]);
  await world.finish(me.call(resolveThread, { thread }, { expect: me.get(threads, thread)!.$.revision }));
  await world.finish(me.call(reopenThread, { thread }, { expect: me.get(threads, thread)!.$.revision }));
  strictEqual([...me.all(comments)].length, 2);
});

test("a sending that is under way when the window closes is written before the window has ended", async () => {
  const { world, device } = await opened(6), end = new AbortController(), stay = device.orbit.stay(device.orbit.me, end.signal);
  const sent = startOn(stay, HARBOUR, () => {}).send("Written in the last moment", sending("k1"));
  end.abort();
  deepStrictEqual(await world.finish(sent), { done: true, made: commentOf("k1") });
  const late = await world.finish(startOn(stay, HARBOUR, () => {}).send("Too late", sending("k2")));
  ok("failed" in late!);
  strictEqual([...device.orbit.me.all(comments)].length, 1);
});

test("drafts belong to a person and to one note or thread", async () => {
  const { device } = await opened(7), { me } = device.orbit, thread = "thread:abcdefghij" as ThreadKey;
  const keys = [startOn(me, HARBOUR, () => {}), startOn(me, TIDE, () => {}), replyIn(me, thread)].map(({ draft }) => JSON.stringify(draft));
  strictEqual(new Set(keys).size, 3);
  ok(keys.every(key => (JSON.parse(key) as string[])[1] === me.me));
});
