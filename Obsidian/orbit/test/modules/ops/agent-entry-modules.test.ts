import { test } from "node:test";
import assert from "node:assert/strict";
import * as kernel from "../../../src/kernel/index.ts";
import { commentModule, comments, createComment, replyTo } from "../../../src/contracts/comment.ts";
import { taskModules } from "../task/fixture.ts";
import { createTask, splitTask, taskModule, tasks } from "../../../src/contracts/task.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { add, added, base, desk, deskModule, drive, hang, notes, rename, send, settle, words } from "../../kernel/review/desk.ts";

const { agentEntry, collection, contract, operation, shape, signal, text, writes } = kernel;
const agent = { id: "alphaino", session: "s1", model: "m" };
const yes = () => ({ yes: true } as const), refuse = { yes: false, code: "not-allowed", says: words("no") } as const;
type Bounds = Parameters<kernel.AgentEntry["open"]>[0]["bounds"];

async function start(modules: readonly kernel.Module[], idle: readonly string[] = [], seed = 5) {
  let context!: kernel.Context;
  const host = drive(contract({ id: "agent", name: words("agent"), uses: [agentEntry] }), ctx => { context = ctx; return {}; });
  const world = new World(seed), device = new Device(world, [...modules, host], "me");
  const open = async () => {
    const orbit = await device.open();
    for (const { of } of [...modules, host]) if (!idle.includes(of.id)) await world.finish(orbit.part(of.id).start());
    return orbit;
  };
  await open();
  const run = (bounds: Bounds = yes, stop = new AbortController(), at?: "own-chat") =>
    context.use(agentEntry).open({ from: device.orbit.me, agent, bounds, signal: stop.signal, ...(at && { answer: { at } }) });
  return { world, device, open, run, entry: context.use(agentEntry) };
}

test("a run rechecks comment visibility after the rule commits, before the next frame", { tags: ["ops.check-access"] }, async t => {
  let rule = "";
  const of = contract({ id: "access", name: words("access"), reads: [notes], guards: true });
  const access = drive(of, context => ({ guard: {
    may: yes,
    sees: (by: kernel.By, table: kernel.AnyCollection) =>
      table !== comments || !by.agent || context.get(notes, rule)?.title === "visible",
  } }));
  const comment = { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) };
  const { world, device, run, entry } = await start([deskModule, access, comment]);
  t.after(() => device.close());
  const { me } = device.orbit, speaker = run();
  rule = (await world.finish(me.call(add, { title: "visible" }))).out.id;
  const { out: { comment: key } } = await world.finish(me.call(createComment, { on: { item: "file:k7m2q9xd4p" }, text: "Please check" }));
  const revision = me.get(comments, key)!.$.revision;
  assert.equal(entry.get(speaker, comments, key)?.$.revision, revision);
  await world.finish(me.call(rename, { id: rule, title: "hidden" }).then(() => {
    assert.equal(entry.get(speaker, comments, key), undefined);
    assert.equal(me.get(comments, key)?.$.revision, revision);
  }));
});

test("a run whose limits name one operation can carry out that operation", { tags: ["ops.check-access"] }, async () => {
  const comment = { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) };
  const { world, device, run } = await start([comment, ...taskModules] as unknown as kernel.Module[]);
  const { me } = device.orbit, on = { item: "file:k7m2q9xd4p" as kernel.Key<"file"> };
  const { out: { thread } } = await world.finish(me.call(createComment, { on, text: "@agent help" }));
  const { out: { tasks: [parent] } } = await world.finish(me.call(createTask, { title: "Parent" }));
  const refused: string[] = [];
  const attempt = async <I, O>(only: kernel.Operation<I, O, any>, input: I, options: kernel.Options = {}) => {
    await world.finish(run(({ operation }) => operation === only as unknown ? yes() : refuse).call(only, input, options)).catch(error => { refused.push(only.id + ": " + error.code); });
  };
  await attempt(replyTo, { thread, text: "answer" });
  await attempt(createComment, { on, text: "a remark" });
  await attempt(createTask, { title: "A task" });
  await attempt(splitTask, { task: parent!, into: [{ title: "A part" }] }, { expect: me.get(tasks, parent!)!.$.revision });
  assert.deepEqual(refused, []);
  assert.equal([...me.all(comments)].length, 3);
});

test("after a crash at any write, an external step that has run is never called never", { tags: ["ops.dispatch"] }, async () => {
  const wrong: number[] = [];
  for (let cut = 0; cut < 20; cut++) {
    const { world, device, open, run } = await start([deskModule], [], cut + 1);
    const { out } = await world.finish(device.orbit.me.call(add, { title: "note" }));
    await world.run();
    let ran = false;
    hang.send = async () => { ran = true; return "sent"; };
    try {
      device.fuse.left = cut;
      void run().call(send, { id: out.id }, { key: "request" }).then(undefined, () => {});
      await world.run(world.now + 5000);
      device.cut("killed");
      await open();
      const { is } = await world.finish(run().became(send, "request"));
      if (ran && is === "never") wrong.push(cut);
    } finally { hang.send = undefined; }
  }
  assert.deepEqual(wrong, []);
});

test("what follows from an agent's act still happens when the run closes after its last write, without the run’s limits", { tags: ["ops.check-access"] }, async () => {
  for (const allowed of [true, false]) {
    const after = contract({ id: "after", name: words("after"), needs: [desk], follows: { made: { event: added, runs: "once", feature: "desk.notes" } } });
    const follower = drive(after, () => ({ follows: { async made(event: kernel.Happened, caller: kernel.Caller) { await caller.call(rename, { id: event.record, title: "followed" }); } } }));
    const { world, device, run } = await start([deskModule, follower]);
    const stop = new AbortController();
    const caller = run(({ operation }) => allowed || operation !== rename as unknown ? yes() : refuse, stop);
    void caller.call(add, { title: "answer" }).then(() => stop.abort());
    await world.run(world.now + 1_000_000);
    const [row] = [...device.orbit.me.all(notes)];
    assert.equal(row!.title, "followed");
    assert.deepEqual(row!.$.last.by, { person: "me", agent });
    assert.deepEqual(row!.$.made.by, { person: "me", agent });
    await assert.rejects(world.finish(caller.call(add, { title: "late" })), { code: "over" });
  }
});

test("a click in a view that still handles an agent's signal is the person's", { tags: ["ops.operator-attribution"] }, async () => {
  const pinged = signal<string>("tool.pinged"), ping = operation({ ...base("ping"), id: "tool.ping", does: "read", agent: "may", input: shape({}) });
  const tool = drive(contract({ id: "tool", name: words("tool"), operations: { ping } }), context => ({ operations: { ping: async () => { context.emit(pinged, "x"); } } }));
  const { world, device, run } = await start([deskModule, tool]);
  const view = device.orbit.stay(device.orbit.me, new AbortController().signal), wait = Promise.withResolvers<void>();
  view.on(pinged, () => wait.promise);
  await settle(world, run(({ operation }) => operation === add as unknown ? refuse : yes()).call(ping, {}), 20);
  assert.equal(await settle(world, view.call(add, { title: "mine" })), "done");
  wait.resolve();
  assert.deepEqual([...device.orbit.me.all(notes)].map(row => row.$.made.by), [{ person: "me" }]);
});

test("a private word cannot wait in a device record for the agent's next run", { tags: ["ops.check-access"] }, async () => {
  const key = text(200), pad = collection({ id: "pad.slips", feature: "desk.notes", place: "device", key: { id: key }, fields: { title: text(300) } });
  const read = operation({ ...base("read"), id: "pad.read", does: "read", agent: "may", input: shape({ id: key }), output: text(300) });
  const save = operation({ ...base("save"), id: "pad.save", does: "write", agent: "may", says: () => "save", input: shape({ id: key, title: text(300) }), writes: [writes(pad, { create: true })] });
  const of = contract({ id: "pad", name: words("pad"), needs: [desk], collections: [pad], reads: [notes], operations: { read, save } });
  const slips = drive(of, () => ({ operations: {
    read: async ({ id }: { id: string }, eye: kernel.Eye) => eye.get(notes, id)?.title ?? eye.get(pad, id)?.title,
    save: (tx: kernel.Tx, { id, title }: { id: string; title: string }) => { tx.create(pad, { title }, { key: id }); },
  } }));
  const { world, device, run } = await start([deskModule, slips]), { me, store } = device.orbit;
  const { out: { id } } = await world.finish(me.call(add, { title: "secret" })), row = me.get(notes, id)!;
  store.table(notes).rows.get(id)!.shown = { ...row, $: { ...row.$, private: true } };
  const first = run(yes, new AbortController(), "own-chat"), { out: title } = await world.finish(first.call(read, { id }));
  assert.equal(title, "secret");
  const kept = await world.finish(first.call(save, { id: "slip", title })).then(() => true, () => false);
  const second = run();
  if (kept) await world.finish(second.call(add, { title: (await world.finish(second.call(read, { id: "slip" }))).out }));
  assert.equal([...me.all(notes)].length, 1);
});
