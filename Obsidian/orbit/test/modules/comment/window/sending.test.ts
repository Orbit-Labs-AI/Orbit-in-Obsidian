import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { commentOf, comments, commentModule, reopenThread, resolveThread, threads, type ThreadKey } from "../../../../src/contracts/comment.ts";
import type { Key } from "../../../../src/kernel/index.ts";
import { createCommentModule } from "../../../../src/modules/comment/index.ts";
import { replyIn, startOn } from "../../../../src/modules/comment/window/sending.ts";
import type { Picked, Sending } from "../../../../src/ui/rich-field/index.ts";
import { Device, World } from "../../../kit/world/world.ts";

const comment = { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) };
const HARBOUR = "file:k7m2q9xd4p" as Key, TIDE = "file:t1d3tab1es" as Key;
const sending = (key: string, picks: readonly Picked[] = []): Sending => ({ key, picks, base: undefined, action: "send", question: "none" });
const open = async (world: World, device: Device) => { await device.open(); await world.finish(device.orbit.part("comment").start()); };
const opened = async (seed: number) => { const world = new World(seed), device = new Device(world, [comment]); await open(world, device); return { world, device }; };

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
  deepStrictEqual([...me.all(threads)].map(row => [row.on, row.anchor, row.resolved]), [[HARBOUR, null, null]]);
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
