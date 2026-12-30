import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as kernel from "../../src/kernel/index.ts";
import { accept, add, added, base, deskModule, drive, erase, fetchTitle, given, hang, id, notes, rename, send, settle, split, stamp, start, title, trash, words } from "./review/desk.ts";
import { Hub } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";

const { agentEntry, contract, operation, switchModule, undo } = kernel;
const agent = { id: "assistant", session: "first", model: "local" };
const allow = () => ({ yes: true } as const);
const over = { code: "over" };
type Bounds = Parameters<kernel.AgentEntry["open"]>[0]["bounds"];

function client(id = "agent", declared = true) {
  const of = contract({ id, name: words(id), ...(declared && { uses: [agentEntry] }) });
  let context: kernel.Context;
  return {
    module: drive(of, ctx => { context = ctx; return {}; }),
    async load(orbit: kernel.Orbit, world: World) {
      await world.finish(orbit.part(id).start());
      return context;
    },
  };
}

const ownChat = { at: "own-chat" } as const;
async function setup(more: kernel.Module[] = [], bounds: Bounds = allow, answer?: typeof ownChat) {
  const host = client();
  const desk = await start([host.module, ...more]);
  const context = await host.load(desk.orbit, desk.world);
  const entry = context.use(agentEntry), stop = new AbortController();
  const run = entry.open({ from: desk.me, agent, bounds, signal: stop.signal, ...(answer && { answer }) });
  return { ...desk, context, entry, run, stop, host };
}

test("only the owning module can attach an unfiltered index, and only at startup", { tags: ["ops.check-access"] }, async () => {
  const rows = kernel.collection({ id: "local.rows", feature: "local.read", key: { id }, fields: { title: kernel.text(200) } });
  const local = contract({ id: "local", name: words("local"), collections: [rows], reads: [notes] });
  let loaded!: kernel.Context;
  const reject = () => assert.fail("the caller obtained the unfiltered index");
  const module = drive(local, context => {
    assert.throws(() => context.index(notes, reject, reject), { code: "not-allowed" });
    loaded = context;
    return {};
  });
  const { world, orbit } = await setup([module]);
  await world.finish(orbit.part("local").start());
  assert.throws(() => loaded.index(rows, reject, reject), { code: "not-allowed" });
});

test("a live entry reads a row now, never a deleted row or an expired or unknown run", { tags: ["ops.check-access"] }, async () => {
  const { make, run, entry, stop, me, world } = await setup();
  const kept = await make(), gone = await make("gone");
  assert.equal(entry.get(run, notes, kept)?.title, "first");
  assert.equal(entry.get(run, notes, gone)?.title, "gone");
  await world.finish(me.call(erase, { id: gone }, { expect: me.get(notes, gone)!.$.revision }));
  assert.equal(entry.get(run, notes, gone), undefined);
  assert.equal(entry.get(me, notes, kept), undefined);
  assert.equal(entry.get({ ...run }, notes, kept), undefined);
  stop.abort();
  assert.equal(entry.get(run, notes, kept), undefined);
  assert.equal(me.get(notes, kept)?.title, "first");
});

test("every run consults the collection's own guard; before start and after switch-off it reports unavailable", { tags: ["ops.check-access"] }, async () => {
  const rows = kernel.collection({ id: "local.rows", feature: "local.read", key: { id }, fields: { title: kernel.text(200) } });
  const save = operation({ ...base("save"), id: "local.save", does: "write", agent: "may", says: () => "save", input: given, writes: [kernel.writes(rows, { create: true })] });
  const book = contract({ id: "local", name: words("local"), guards: "shared", collections: [rows], operations: { save } });
  let calls = 0;
  const local = drive(book, () => ({
    guard: { may: allow, sees: (_by: kernel.By, _of: kernel.AnyCollection, _id: string, row: kernel.Rec<typeof rows>) => {
      calls++;
      return row.title !== "mine";
    } },
    operations: { save: (tx: kernel.Tx, { id }: { id: string }) => { tx.create(rows, { title: id }, { key: id }); } },
  }));
  const { orbit, world, me, run, entry } = await setup([local]);
  const unavailable = { code: "off", message: "Orbit cannot check what may be shared yet." };
  assert.throws(() => entry.get(run, rows, "mine"), unavailable);
  assert.throws(() => [...orbit.stay(run, run.signal).all(rows, "shared")], unavailable);
  await world.finish(me.call(save, { id: "mine" }));
  await world.finish(me.call(save, { id: "ours" }));
  const own = entry.open({ from: me, agent, answer: ownChat, bounds: allow, signal: new AbortController().signal });
  assert.equal(me.get(rows, "mine")?.title, "mine");
  assert.equal(entry.get(own, rows, "mine")?.title, "mine");
  assert.equal(entry.drew(own), true);
  await assert.rejects(world.finish(own.call(save, { id: "copy" })), { code: "private" });
  assert.equal(calls, 1);
  assert.equal(entry.get(run, rows, "mine"), undefined);
  assert.equal(entry.get(run, rows, "ours")?.title, "ours");
  assert.equal(calls, 3);
  const limited = entry.open({ from: me, agent, answer: ownChat, bounds: allow, signal: new AbortController().signal });
  const stay = orbit.stay(limited, limited.signal);
  assert.deepEqual([...stay.all(rows, "shared")].map(row => row.id), ["ours"]);
  assert.equal(entry.drew(limited), false);
  await world.finish(limited.call(save, { id: "followup" }));
  assert.equal(stay.get(rows, "mine")?.title, "mine");
  await assert.rejects(world.finish(limited.call(save, { id: "tainted" })), { code: "private" });
  await world.finish(me.call(switchModule, { module: "local", on: false, for: "person" }, { press: orbit.press() }));
  assert.throws(() => entry.get(run, rows, "ours"), unavailable);
  assert.throws(() => [...orbit.stay(run, run.signal).all(rows)], unavailable);
  assert.throws(() => [...orbit.stay(run, run.signal).all(rows, "shared")], unavailable);
});

test("a private setting is hidden from shared runs and counts as a private read in an owner's chat", { tags: ["ops.check-access"] }, async () => {
  const note = kernel.setting({ id: "personal.note", feature: "personal.note", agent: "may", name: words("Note"), what: words("Note"), for: "person", private: true, level: "main", type: kernel.text(100), normal: "" });
  const part = contract({ id: "personal", settings: [note] });
  const { run, entry, orbit, me, world } = await setup([drive(part, () => ({}))], allow, ownChat);
  await world.finish(me.call(kernel.updateSettings, { for: "person", set: { [note.id]: "My note" } }));
  const shared = entry.open({ from: me, agent, bounds: allow, signal: me.signal });
  assert.equal(orbit.stay(shared, me.signal).setting(note), "");
  assert.equal(entry.drew(shared), false);
  assert.equal(orbit.stay(run, me.signal).setting(note), "My note");
  assert.equal(entry.drew(run), true);
  await assert.rejects(world.finish(run.call(add, { title: "copy" })), { code: "private" });
});

test("an immediate private read counts against the whole run", { tags: ["ops.check-access"] }, async () => {
  const { make, run, entry, orbit, me, world } = await setup([], allow, ownChat);
  const shared = entry.open({ from: me, agent, bounds: allow, signal: new AbortController().signal });
  const id = await make("mine"), row = me.get(notes, id)!;
  orbit.store.table(notes).rows.get(id)!.shown = { ...row, $: { ...row.$, private: true } };
  assert.equal(entry.get(shared, notes, id), undefined);
  assert.equal(entry.drew(shared), false);
  assert.equal(entry.get(run, notes, id)?.title, "mine");
  assert.equal(entry.drew(run), true);
  await assert.rejects(world.finish(run.call(add, { title: "copy" })), { code: "private" });
});

test("a module sees records in the speaker's view, never through a borrowed or expired voice", { tags: ["ops.check-access"] }, async () => {
  const { make, run, entry, orbit, me, context, stop } = await setup();
  const mine = await make("mine"), ours = await make("ours"), row = me.get(notes, mine)!;
  orbit.store.table(notes).rows.get(mine)!.shown = { ...row, $: { ...row.$, private: true } };
  const own = entry.open({ from: me, agent, answer: ownChat, bounds: allow, signal: new AbortController().signal });
  assert.equal(context.look(me).get(notes, mine)?.title, "mine");
  assert.equal(context.look(own).get(notes, mine)?.title, "mine");
  assert.equal(entry.drew(own), true);
  const shared = context.look(run);
  assert.equal(shared.get(notes, mine), undefined);
  assert.deepEqual([...shared.all(notes)].map(one => one.title), ["ours"]);
  assert.equal(entry.drew(run), false);
  assert.deepEqual([...shared.all({ ...notes })], []);
  assert.throws(() => context.look({ ...run }), over);
  assert.throws(() => context.look(context.own), { code: "not-allowed" });
  stop.abort();
  assert.throws(() => context.look(run), over);
  assert.equal(shared.get(notes, ours), undefined);
  assert.deepEqual([...shared.all(notes)], []);
});

for (const at of ["own-chat", "comment:shared"] as const) for (const does of ["read", "reach"] as const) test(`whoever is named is answered in his own name while a ${does} for ${at} is at work in the module`, { tags: ["ops.check-access"] }, async () => {
  const what = { ...base("wait"), id: "agent.wait", agent: "may", input: given } as const;
  const wait = does === "read" ? operation({ ...what, does }) : operation({ ...what, does, says: () => "wait" });
  const host = contract({ id: "agent", name: words("agent"), uses: [agentEntry], operations: { wait } });
  const hold = Promise.withResolvers<void>();
  let context!: kernel.Context, isWaiting = false, hasOmitted = false;
  const run = async () => { isWaiting = true; await hold.promise; };
  const { world, me, make, orbit } = await start([drive(host, ctx => {
    context = ctx;
    return { operations: { wait: does === "reach" ? { run } : run } };
  })]);
  await world.finish(orbit.part("agent").start());
  const id = await make("secret"), row = me.get(notes, id)!;
  orbit.store.table(notes).rows.get(id)!.shown = { ...row, $: { ...row.$, private: true } };
  const entry = context.use(agentEntry), options = { from: me, agent, signal: new AbortController().signal, bounds: allow };
  const own = entry.open({ ...options, answer: ownChat }), team = entry.open({ ...options, answer: { at: "comment:shared" } });
  const other = entry.open({ ...options, answer: { at, asked: [id], omitted: () => { hasOmitted = true; } } });
  const pending = Promise.resolve(other.call(wait, { id: "waiting" })).then(() => "done", error => error.code);
  await world.run(world.now + 25);
  try {
    assert.equal(isWaiting, true);
    for (const [speaker, titles] of [[me, ["secret"]], [own, ["secret"]], [team, []]] as const) {
      const eye = context.look(speaker);
      assert.deepEqual([[...eye.all(notes)].map(one => one.title), eye.get(notes, id)?.title], [titles, titles[0]]);
    }
    assert.equal(entry.get(own, notes, id)?.title, "secret");
    assert.deepEqual([entry.drew(own), entry.drew(team), entry.drew(other), hasOmitted], [true, false, false, false]);
  } finally { hold.resolve(); await world.run(world.now + 25); }
  assert.equal(await world.finish(pending), "done");
});

function receipts(wait?: Promise<void>) {
  const rows = kernel.collection({ id: "mail.receipts", feature: "mail.receipts", place: "device", key: { id }, fields: { note: id } });
  const shared = kernel.collection({ id: "mail.letters", feature: "mail.letters", key: { id }, fields: { note: id } });
  const save = operation({ ...base("save"), id: "mail.save", does: "write", silent: true, agent: "may", input: given, writes: [kernel.writes(rows, { create: true })] });
  const publish = operation({ ...base("publish"), id: "mail.publish", does: "write", agent: "may", input: given, says: () => "publish", writes: [kernel.writes(shared, { create: true })] });
  const deliver = operation({ ...base("deliver"), id: "mail.deliver", does: "reach", agent: "may", input: given, says: () => "deliver" });
  const states = kernel.collection({ id: "mail.states", feature: "mail.receipts", place: "device", personOnly: true, key: { id }, fields: { note: id } });
  const keep = operation({ ...base("keep"), id: "mail.keep", does: "write", silent: true, agent: "never", input: given, writes: [kernel.writes(states, { create: true, fields: ["note"] })] });
  const saved = kernel.signal<string>("mail.saved");
  const peek = operation({ ...base("peek"), id: "mail.peek", does: "read", agent: "may", input: given, output: kernel.text(300) });
  const of = contract({ id: "mail", collections: [rows, shared, states], reads: [notes], operations: { save, publish, deliver, peek, keep } });
  let context: kernel.Context;
  const module: kernel.Module = { of, load: async () => ({ default: kernel.implement(of, ctx => {
    context = ctx;
    return { operations: {
      save(tx, { id }) {
        const note = id === "copy" ? [...tx.all(notes)][0]!.title : id;
        tx.create(rows, { note }, { key: id });
      },
      keep(tx, { id }) {
        if (tx.get(states, "state")) tx.change(states, "state", { note: id });
        else tx.create(states, { note: id }, { key: "state" });
      },
      peek: ({ id }) => id === "all" ? [...ctx.own.all(rows)].map(row => row.note).sort().join(",") : ctx.own.get(rows, id)?.note ?? "",
      publish(tx, { id }) { tx.create(shared, { note: id }); },
      deliver: { async run({ id }, sender) {
        await ctx.work.run({ lane: "now", from: ctx.own }, async turn => {
          await turn.call(id === "publish" ? publish : save, { id });
          if (id === "notify") {
            ctx.emit(saved, "explicit", sender);
            ctx.emit(saved, "before");
            await wait;
            ctx.emit(saved, "after");
          }
        });
      } },
    } };
  }) }) };
  return { module, rows, states, shared, save, publish, deliver, saved, peek, keep, get context() { return context; } };
}

test("an agent can cause a device receipt, not a shared write, a reach or another module's operation in the module's name", { tags: ["ops.operator-attribution"] }, async () => {
  const mail = receipts(), { world, me, orbit, run, entry, context: agentModule } = await setup([mail.module]);
  await world.finish(run.call(mail.deliver, { id: "first" }));
  const context = mail.context, own = context.own, denied = { code: "not-allowed" };
  assert.equal(own.get(mail.rows, "first")?.note, "first");
  await assert.rejects(world.finish(run.call(mail.deliver, { id: "publish" })), denied);
  assert.equal(own.may(mail.publish).yes, false);
  assert.equal(own.may(kernel.updateSettings).yes, false);
  assert.throws(() => agentModule.use(agentEntry, own), denied);
  await assert.rejects(world.finish(agentModule.own.call(mail.save, { id: "other" })), denied);
  await assert.rejects(world.finish(own.call(mail.save, { id: "key" }, { key: "personal" })), denied);
  await assert.rejects(world.finish(own.call(mail.deliver, { id: "nested" })), denied);
  await assert.rejects(world.finish(own.call(add, { title: "wrong" })), denied);
  await assert.rejects(world.finish(own.became(add, "key")), denied);
  assert.throws(() => entry.open({ from: own, agent, signal: own.signal, bounds: allow }), denied);
  context.work.after(1, "later", async turn => {
    await turn.call(mail.save, { id: "later" });
    await turn.call(mail.publish, { id: "later" });
  }, own);
  await world.run();
  assert.deepEqual([...own.all(mail.rows)].map(row => row.note).sort(), ["first", "later"]);
  assert.equal((orbit.problems.at(-1)?.error as kernel.Refusal).code, "not-allowed");
  assert.equal([...me.all(mail.shared)].length, 0);
  await world.finish(me.call(switchModule, { module: "mail", on: false, for: "person" }, { press: orbit.press() }));
  assert.ok(own.signal.aborted);
  await assert.rejects(world.finish(own.call(mail.save, { id: "late" })), over);
  assert.equal(own.get(mail.rows, "first"), undefined);
});

test("a module can create and update its own hidden receipt without a person's press", { tags: ["ops.operator-attribution"] }, async () => {
  const mail = receipts(), { world, orbit } = await setup([mail.module]);
  await world.finish(orbit.part("mail").start());
  const { own, work } = mail.context;
  assert.equal(own.may(mail.keep).yes, true);
  await world.finish(own.call(mail.keep, { id: "pending" }));
  await world.finish(work.run({ from: own }, by => by.call(mail.keep, { id: "done" })));
  assert.equal(own.get(mail.states, "state")?.note, "done");
});

test("a person-only device collection is invisible to an agent even in the owner's chat", { tags: ["ops.check-access"] }, async () => {
  const mail = receipts(), { world, orbit, me, run, entry, context, stop } = await setup([mail.module]);
  await world.finish(orbit.part("mail").start());
  await world.finish(mail.context.own.call(mail.keep, { id: "pending" }));
  await world.finish(mail.context.own.call(mail.save, { id: "receipt" }));
  assert.equal(me.get(mail.states, "state")?.note, "pending");
  const own = entry.open({ from: me, agent, answer: ownChat, bounds: allow, signal: stop.signal });
  for (const caller of [run, own]) {
    assert.equal(entry.get(caller, mail.states, "state"), undefined);
    assert.deepEqual([...context.look(caller).all(mail.states)], []);
    assert.equal(entry.get(caller, mail.rows, "receipt")?.note, "receipt");
  }
  stop.abort();
});

test("hidden receipts are not tools and neither an agent nor another module can write them", { tags: ["ops.check-access"] }, async () => {
  const mail = receipts(), { world, orbit, run, context, me } = await setup([mail.module]);
  await world.finish(orbit.part("mail").start());
  const tools = orbit.offered(run.by, run.via).map(op => op.id);
  assert.ok(tools.includes(mail.save.id) && !tools.includes(mail.keep.id));
  assert.equal(run.may(mail.keep).yes, false);
  await assert.rejects(world.finish(run.call(mail.keep, { id: "agent" })), { code: "person-only" });
  await assert.rejects(world.finish(context.own.call(mail.keep, { id: "other" })), { code: "not-allowed" });
  assert.equal(me.get(mail.states, "state"), undefined);
});

test("a module can compose its silent writes, not a look or a write with a wider scope", { tags: ["ops.check-access"] }, async () => {
  const rows = kernel.collection({ id: "receipts.local", feature: "receipts.keep", place: "device", key: { id }, fields: { note: id } });
  const local = (verb: string, ...steps: kernel.Operation[]) => operation({ ...base(verb), id: "receipts." + verb, does: "write", silent: true, agent: "may", input: given, with: steps, writes: [kernel.writes(rows, { create: true })] });
  const save = local("save"), pair = local("pair", save), inspect = local("inspect"), withLook = local("with-look", inspect);
  const mixed = local("mixed", save, add), nested = local("nested", mixed);
  const peek = operation({ ...base("peek"), id: "receipts.peek", does: "read", agent: "may", input: given });
  const of = contract({ id: "receipts", collections: [rows], operations: { save, pair, inspect, withLook, mixed, nested, peek } });
  let context!: kernel.Context, looked = false;
  const module: kernel.Module = { of, load: async () => ({ default: kernel.implement(of, ctx => {
    context = ctx;
    return { operations: {
      save(tx, { id }) { tx.create(rows, { note: id }, { key: id }); },
      pair(tx, input) { tx.do(save, input); tx.do(save, { id: input.id + "-second" }); },
      inspect: { async look() { looked = true; }, do() {} },
      withLook() {}, mixed() {}, nested() {},
      async peek(input) { await ctx.work.run({ from: ctx.own, lane: "now" }, turn => turn.call(inspect, input)); },
    } };
  }) }) };
  const { world, orbit, run, me } = await setup([module]);
  await world.finish(orbit.part(of.id).start());
  const { own } = context;
  assert.equal(await settle(world, run.call(peek, { id: "look" }), 100), "not-allowed");
  assert.equal(looked, false);
  for (const op of [inspect, withLook, mixed, nested]) {
    assert.equal(own.may(op).yes, false, op.id);
    await assert.rejects(world.finish(own.call(op, { id: "denied" })), { code: "not-allowed" });
  }
  assert.equal(own.may(pair).yes, true);
  const result = await world.finish(own.call(pair, { id: "one" }));
  assert.equal(result.act, undefined);
  assert.deepEqual([...me.all(rows)].map(row => row.note).sort(), ["one", "one-second"]);
});

test("a nested write consumes only its own inspection once and never sees a different input", { tags: ["ops.check-access"] }, async () => {
  const write = (verb: string, ...steps: kernel.Operation[]) => operation({ ...base(verb), id: "batch." + verb, agent: "may", does: "write", says: () => verb, writes: [], input: given, with: steps });
  const inner = write("inner"), outer = write("outer", inner), absent = write("absent");
  const of = contract({ id: "batch", operations: { inner, outer, absent } });
  const seen: string[] = [];
  const group = {
    prepare: (input: { id: string }) => ({ operation: inner, input }),
    async look() {},
    do(tx: kernel.Tx, input: { id: string }) {
      tx.do(inner, input.id === "changed" ? { id: "other" } : input);
      if (input.id === "twice") tx.do(inner, input);
    },
  };
  const { me, world } = await setup([drive(of, () => ({ operations: {
    inner: {
      async look({ id }: { id: string }) { return "checked " + id; },
      do(_: kernel.Tx, _input: unknown, check: string) { seen.push(check); },
    },
    outer: group, absent: group,
  } }))]);
  await assert.rejects(world.finish(me.call(absent, { id: "missing" })), { code: "failed" });
  await assert.rejects(world.finish(me.call(outer, { id: "changed" })), { code: "failed" });
  await assert.rejects(world.finish(me.call(outer, { id: "twice" })), { code: "failed" });
  await world.finish(me.call(outer, { id: "once" }));
  assert.deepEqual(seen, ["checked twice", "checked once"]);
});

async function preparedWrites(t: TestContext, agent: "may" | "never" = "may") {
  const inner = operation({ ...base("inner"), id: "writer.inner", does: "write", agent, input: given, writes: [], says: () => "inner" });
  const outer = operation({ ...base("outer"), id: "batch.outer", does: "write", agent: "may", input: given, writes: [], with: [inner], says: () => "outer" });
  const release = Promise.withResolvers<void>();
  const looks: string[] = [], checks: string[] = [], decisions: string[] = [];
  let permitted = true, reads = 0, held: AbortSignal | undefined;
  const writer = drive(contract({ id: "writer", operations: { inner } }), () => ({ operations: { inner: {
    async look({ id }: { id: string }, eye: kernel.Eye) {
      looks.push(id);
      if (id === "hold") {
        held = eye.signal;
        await release.promise;
      }
      return id;
    },
    do(_tx: kernel.Tx, _input: unknown, checked: string) { decisions.push(checked); },
  } } }));
  const batch = drive(contract({ id: "batch", operations: { outer } }), () => ({ operations: { outer: {
    async look() {},
    prepare(input: { id: string }) {
      if (input.id === "broken") throw new Error("cannot prepare");
      return { get operation() { reads++; return inner; }, input };
    },
    do(tx: kernel.Tx, input: { id: string }) { tx.do(inner, input); },
  } } }));
  const guard = drive(contract({ id: "access", guards: true }), () => ({ guard: {
    sees: () => true,
    may({ operation, input }: kernel.Asked) {
      if (operation !== inner || !input) return allow();
      checks.push((input as { id: string }).id);
      return permitted ? allow() : { yes: false, code: "not-allowed", says: words("withdrawn") };
    },
  } }));
  const desk = await start([writer, batch, guard]);
  t.after(async () => { release.resolve(); await desk.device.close(); });
  return { ...desk, inner, outer, looks, checks, decisions, held: () => held, release: release.resolve, revoke: () => { permitted = false; }, reads: () => reads };
}

test("a prepared dry run loses the outer instance when its module restarts during the inner inspection", { tags: ["ops.check-access"] }, async t => {
  const { world, orbit, me, outer, release, looks, decisions, held } = await preparedWrites(t);
  const preview = me.call(outer, { id: "hold" }, { dry: true });
  assert.equal(await settle(world, preview), "pending");
  assert.deepEqual(looks, ["hold"]);
  for (const on of [false, true]) {
    assert.equal(await settle(world, me.call(switchModule, { module: "batch", on, for: "person" }, { press: orbit.press() })), "done");
  }
  assert.equal(await settle(world, orbit.part("batch").start()), "done");
  assert.equal(held()?.aborted, true);
  release();
  await assert.rejects(world.finish(preview), { code: "off" });
  assert.deepEqual(decisions, []);
});

test("a prepared inspection rechecks the inner permission after waiting for a reader", { tags: ["ops.check-access"] }, async t => {
  const { world, orbit, me, inner, outer, checks, looks, release, revoke } = await preparedWrites(t);
  const reading = orbit.as({ person: "bea" }, "window").call(inner, { id: "hold" });
  assert.equal(await settle(world, reading), "pending");
  const writing = me.call(outer, { id: "waiting" });
  assert.equal(await settle(world, writing), "pending");
  assert.ok(checks.includes("waiting"));
  assert.deepEqual(looks, ["hold"]);
  revoke();
  release();
  await assert.rejects(world.finish(reading), { code: "not-allowed" });
  await assert.rejects(world.finish(writing), { code: "not-allowed" });
  assert.deepEqual(looks, ["hold"]);
});

test("a prepared person-only write must have a press before its inspection, except for previews", { tags: ["ops.check-access"] }, async t => {
  const { world, orbit, me, outer, looks } = await preparedWrites(t, "never");
  await assert.rejects(world.finish(me.call(outer, { id: "no-press" })), { code: "person-only" });
  await world.finish(me.call(outer, { id: "preview" }, { dry: true }));
  await world.finish(me.call(outer, { id: "pressed" }, { press: orbit.press() }));
  assert.deepEqual(looks, ["preview", "pressed"]);
});

test("a prepared write reports preparation errors like decision errors", { tags: ["ops.check-access"] }, async t => {
  const { world, orbit, me, outer, looks } = await preparedWrites(t);
  await assert.rejects(world.finish(me.call(outer, { id: "broken" })), { code: "failed" });
  assert.deepEqual(looks, []);
  assert.deepEqual(orbit.problems.map(problem => String(problem.error)), ["Error: cannot prepare"]);
});

test("a prepared write reads the requested operation only once", { tags: ["ops.check-access"] }, async t => {
  const { world, me, outer, reads, decisions } = await preparedWrites(t);
  await world.finish(me.call(outer, { id: "checked" }));
  assert.deepEqual(decisions, ["checked"]);
  assert.equal(reads(), 1);
});

test("the module's voice cannot pass a private record on through a silent transaction or a job", { tags: ["ops.check-access"] }, async () => {
  const mail = receipts(), { world, orbit, run, me } = await setup([mail.module]);
  await world.finish(orbit.part("mail").start());
  const { own, work } = mail.context;
  const key = (await world.finish(me.call(add, { title: "private" }))).out.id;
  const row = me.get(notes, key)!;
  orbit.store.table(notes).rows.get(key)!.shown = { ...row, $: { ...row.$, private: true } };
  const denied = { code: "not-allowed" };
  assert.throws(() => own.get(notes, key), denied);
  await assert.rejects(world.finish(work.run({ from: own }, turn => turn.call(mail.save, { id: "copy" }))), denied);
  await assert.rejects(world.finish(run.call(mail.deliver, { id: "copy" })), denied);
  assert.equal([...me.all(mail.rows)].length, 0);
});

test("watched reads through the module voice follow one device record or the whole collection", { tags: ["ops.dispatch"] }, async () => {
  const mail = receipts(), { me, world } = await setup([mail.module]);
  const row: string[] = [], all: string[] = [];
  me.answer(mail.peek, { id: "a" }, answer => row.push(answer));
  await world.run();
  await world.finish(mail.context.own.call(mail.save, { id: "b" }));
  await world.run();
  assert.deepEqual(row, [""]);
  me.answer(mail.peek, { id: "all" }, answer => all.push(answer));
  await world.run();
  await world.finish(mail.context.own.call(mail.save, { id: "a" }));
  await world.run();
  assert.deepEqual(row, ["", "a"]);
  assert.deepEqual(all, ["b", "a,b"]);
});

test("a pending module receipt does not change the caller of a separate save or bind its services", { tags: ["ops.operator-attribution"] }, async () => {
  const { context, world, me } = await setup(), hold = Promise.withResolvers<void>();
  const waiting = context.work.run({ lane: "now", from: context.own }, () => hold.promise);
  await world.run(world.now + 1);
  try {
    const [key] = await Promise.all([
      context.work.run({ lane: "now" }, async caller => (await caller.call(add, { title: "saved" })).out.id),
      world.run(world.now + 50),
    ]);
    assert.equal(me.get(notes, key)?.title, "saved");
    assert.ok(context.use(agentEntry));
  } finally {
    hold.resolve();
    await world.finish(waiting);
  }
});

test("a receipt job notifies in the module voice even after the run stops, unless it names a caller", { tags: ["ops.operator-attribution"] }, async () => {
  const hold = Promise.withResolvers<void>(), mail = receipts(hold.promise);
  const { world, orbit, run, stop, me } = await setup([mail.module]);
  await world.finish(orbit.part("mail").start());
  const heard: string[] = [];
  mail.context.hear(mail.saved, async (id, by) => {
    heard.push([id, by.via, by.by.agent?.id, by.may(mail.save).yes, by.may(mail.publish).yes].join(":"));
    if (id !== "explicit") {
      await by.call(mail.save, { id: "heard-" + id });
      await by.call(mail.publish, { id }).then(() => heard.push("published"), error => heard.push((error as kernel.Refusal).code));
    }
  });
  const views: boolean[] = [];
  me.on(mail.saved, (_, by) => views.push(by.may(mail.publish).yes));
  const pending = run.call(mail.deliver, { id: "notify" });
  await world.run(world.now + 100);
  stop.abort();
  hold.resolve();
  await settle(world, pending);
  assert.deepEqual(heard, [
    "explicit:automatic:assistant:true:true", "before:module::true:false", "not-allowed",
    "after:module::true:false", "not-allowed",
  ]);
  assert.deepEqual(views, [true, false, false]);
  assert.ok(me.get(mail.rows, "heard-after"));
  assert.equal([...me.all(mail.shared)].length, 0);
  assert.throws(() => mail.context.emit(mail.saved, "wrong", mail.context.own), { code: "not-allowed" });
});

test("the receiving module can keep a device receipt, not borrow the writer's authority", { tags: ["ops.operator-attribution"] }, async () => {
  const mail = receipts(), local = kernel.collection({ id: "seen.local", feature: "seen.receipts", place: "device", key: { id }, fields: { note: id } });
  const mark = operation({ ...base("mark"), id: "seen.mark", does: "write", silent: true, agent: "may", input: given, writes: [kernel.writes(local, { create: true })] });
  const of = contract({ id: "seen", collections: [local], reads: [mail.rows], operations: { mark } });
  const heard: string[] = [];
  const observer: kernel.Module = { of, load: async () => ({ default: kernel.implement(of, ctx => {
    const remember = (id: string, caller: kernel.Speaker) => {
      heard.push([id, caller.via, caller.may(mark).yes, caller.may(mail.save).yes, caller.may(add).yes].join(":"));
      void ctx.work.run({ lane: "now", from: caller }, async turn => {
        await turn.call(mark, { id });
        await turn.call(add, { title: id }).then(() => heard.push("published"), error => heard.push(id + ":" + (error as kernel.Refusal).code));
      });
    };
    ctx.live(mail.rows, {}, (rows, _, by) => { if (rows.length) remember("watch", by); });
    ctx.hear(mail.saved, (id, by) => remember(id, by));
    return { operations: { mark(tx, { id }) { tx.create(local, { note: id }, { key: id }); } } };
  }) }) };
  const { world, orbit, run, me, stop } = await setup([mail.module, observer]);
  await world.finish(orbit.part("seen").start());
  await world.run();
  await world.finish(run.call(mail.deliver, { id: "row" }));
  stop.abort();
  await world.finish(mail.context.work.run({ from: mail.context.own }, () => mail.context.emit(mail.saved, "event")));
  await world.run();
  assert.deepEqual(heard.sort(), ["event:module:true:false:false", "event:not-allowed", "watch:module:true:false:false", "watch:not-allowed"]);
  assert.deepEqual([...me.all(local)].map(row => row.note).sort(), ["event", "watch"]);
  assert.equal(me.get(mail.rows, "row")?.$.made.by, undefined);
  assert.equal([...me.all(notes)].length, 0);
});

test("a receipt watcher can send a device write during its turn but cannot keep the caller", { tags: ["ops.operator-attribution"] }, async () => {
  const mail = receipts(), { world, orbit, me } = await setup([mail.module]);
  await world.finish(orbit.part("mail").start());
  let sent: PromiseLike<unknown> | undefined, saved: kernel.Speaker | undefined;
  mail.context.live(mail.rows, {}, (rows, _, by) => {
    if (rows.length !== 1) return;
    saved = by;
    sent = by.call(mail.save, { id: "heard" });
  });
  await world.finish(mail.context.own.call(mail.save, { id: "first" }));
  await world.run();
  assert.ok(sent && saved);
  await sent;
  assert.ok(me.get(mail.rows, "heard"));
  await assert.rejects(world.finish(saved.call(mail.save, { id: "late" })), over);
});

test("a person's save in the same frame cannot widen a receipt watcher or a watched answer", { tags: ["ops.operator-attribution"] }, async () => {
  const mail = receipts(), { world, orbit, me } = await setup([mail.module]);
  await world.finish(orbit.part("mail").start());
  const drawn: string[] = [], ctx = mail.context;
  ctx.live(mail.rows, {}, (rows, _, by) => { if (rows.length) drawn.push("live:" + rows.length + ":" + by.may(mail.publish).yes); });
  ctx.answer(mail.peek, { id: "all" }, (text, by) => { if (text) drawn.push("answer:" + text + ":" + by.may(mail.publish).yes); });
  await world.run();
  const frame = Promise.withResolvers<void>(), resume = orbit.host.clock.frame;
  orbit.host.clock.frame = () => frame.promise;
  try {
    await world.finish(ctx.own.call(mail.save, { id: "a" }));
    await world.finish(me.call(mail.save, { id: "b" }));
  } finally {
    orbit.host.clock.frame = resume;
    frame.resolve();
  }
  await world.run();
  assert.deepEqual(drawn.sort(), ["answer:a,b:false", "live:2:false"]);
});

test("a watcher writing through the module counts the same automatic steps as an ordinary watcher", { tags: ["ops.dispatch"] }, async () => {
  const writes = async (voice: boolean) => {
    const mail = receipts(), { world, orbit, me } = await setup([mail.module]);
    await world.finish(orbit.part("mail").start());
    let n = 0;
    const errors: string[] = [], ctx = mail.context;
    ctx.live(mail.rows, {}, () => {
      if (++n > 20) return;
      void ctx.work.run({ lane: "now", ...(voice && { from: ctx.own }) }, turn => turn.call(mail.save, { id: "r" + n }))
        .catch(error => errors.push(error.code));
    });
    await world.run();
    assert.deepEqual(errors, ["loop"]);
    return [...me.all(mail.rows)].length;
  };
  assert.equal(await writes(true), await writes(false));
});

test("only agent and tool can obtain the declared entry, and only a live caller of this Orbit can launch it", { tags: ["ops.operator-attribution"] }, async () => {
  assert.equal(agentEntry?.id, "agentEntry");
  for (const [id, declared, allowed] of [["tool", true, true], ["agent", false, false], ["other", true, false]] as const) {
    const host = client(id, declared);
    const { world, orbit } = await start([host.module]);
    const context = await host.load(orbit, world);
    assert.equal(context.has(agentEntry), allowed);
    if (!allowed) assert.throws(() => context.use(agentEntry), { code: "off" });
    else {
      const entry = context.use(agentEntry), signal = new AbortController().signal;
      const open = (from: kernel.Caller) => entry.open({ from, agent, signal, bounds: allow });
      assert.throws(() => open({ ...orbit.me }), over);
      assert.throws(() => open(orbit.as({ person: "ada" }, "window", AbortSignal.abort())), over);
      assert.throws(() => entry.open({ from: orbit.me, agent: { id: " " }, signal, bounds: allow }), { code: "invalid" });
      const by = open(orbit.as({ person: "another" }, "automatic")).by;
      assert.deepEqual(by, { person: "ada", agent });
    }
  }
});

test("the run stops with its signal or module, even after an operation began looking", { tags: ["ops.operator-attribution"] }, async () => {
  for (const closing of ["signal", "module"]) {
    const { world, orbit, me, run, stop, make, entry } = await setup();
    const id = await make();
    const pending = Promise.withResolvers<string>();
    let looked = false;
    hang.look = () => { looked = true; return pending.promise; };
    try {
      const write = run.call(fetchTitle, { id }, { key: "fetch", expect: me.get(notes, id)!.$.revision });
      const denied = assert.rejects(Promise.resolve(write), over);
      await world.run(world.now + 30);
      assert.ok(looked);
      assert.equal((await run.became(fetchTitle, "fetch")).is, "uncertain");
      if (closing === "signal") stop.abort();
      else await world.finish(me.call(switchModule, { module: "agent", on: false, for: "person" }, { press: orbit.press() }));
      pending.resolve("too late");
      await world.finish(denied);
      assert.ok(run.signal.aborted);
      assert.equal(entry.drew(run), true);
      assert.equal(run.may(add).yes, false);
      await assert.rejects(world.finish(run.call(add, { title: "late" })), over);
      await assert.rejects(world.finish(run.became(add, "key")), over);
      if (closing === "module") assert.throws(() => entry.open({ agent, from: me, signal: stop.signal, bounds: allow }), over);
      assert.equal(title(orbit, id), "first");
    } finally { hang.look = undefined; }
  }
});

test("bounds run after access, before reading, and with the actual proposal; errors and changes of mind can only refuse", { tags: ["ops.check-access"] }, async () => {
  let access = false, decision = "yes";
  const denied = { yes: false, code: "not-allowed", says: words("no") } as const;
  const guard = contract({ id: "access", name: words("access"), guards: true });
  const trace: string[] = [];
  const { world, orbit, run, entry } = await setup([drive(guard, () => ({ guard: {
    may: () => { trace.push("access"); return access ? allow() : denied; }, sees: () => true,
  } }))], ({ input, changes }) => {
    trace.push(changes ? "after" : "before");
    if (decision === "error") throw new Error("rule failed");
    if (decision === "before" || decision === "after" && changes?.some(change => change.set.title === "proposal")) return denied;
    if (input) assert.ok(Object.isFrozen(input));
    return allow();
  });
  const input = { title: "proposal" }, no = { code: "not-allowed" };
  trace.length = 0;
  await assert.rejects(world.finish(run.call(add, input)), no);
  assert.deepEqual(trace, ["access"]);
  access = true;
  for (decision of ["error", "before", "after"]) await assert.rejects(world.finish(run.call(add, input)), no);
  assert.deepEqual(trace.slice(-2), ["access", "after"]);
  assert.equal([...orbit.me.all(notes)].length, 0);
  decision = "yes";
  const key = "bound";
  await world.finish(run.call(add, input, { key }));
  decision = "before";
  assert.equal(run.may(add, input).yes, false);
  await assert.rejects(world.finish(run.call(add, input, { key })), no);
  await assert.rejects(world.finish(run.became(add, key)), no);
  const child = entry.open({ from: run, agent: { id: "child" }, signal: new AbortController().signal, bounds: allow });
  await assert.rejects(world.finish(child.call(add, input)), no);
});

test("the record, event and log name the agent; the owner takes it back, never the other way round", { tags: ["ops.operator-attribution", "ops.undo", "ops.audit-writes"] }, async () => {
  const witness = contract({ id: "witness", name: words("witness"), follows: { added: { event: added, runs: "once", feature: "witness.added" } } });
  const events: kernel.By[] = [];
  const { run, world, me, orbit } = await setup([drive(witness, () => ({ follows: {
    added(event: kernel.Happened) { events.push(event.by); },
  } }))]);
  const first = await world.finish(run.call(add, { title: "comment" }));
  await world.run(world.now + 50);
  const by = { person: "ada", agent };
  assert.deepEqual(me.get(notes, first.out.id)?.$.made.by, by);
  assert.deepEqual(events, [by]);
  assert.deepEqual((await world.finish(orbit.store.log.find(first.act!)))?.by, by);
  const back = await world.finish(me.call(undo, { act: first.act! }));
  assert.equal(back.out.undone, 1);
  assert.equal(me.get(notes, first.out.id), undefined);
  const history = await world.finish(orbit.store.log.find(back.act!));
  assert.deepEqual(history?.by, me.by);
  assert.equal(history?.undoes, first.act);
  const person = await world.finish(me.call(add, { title: "person" }));
  await assert.rejects(world.finish(run.call(undo, { act: person.act! }, { dry: true })), { code: "person-only" });
  assert.equal(title(orbit, person.out.id), "person");
});

test("a restart recovers only this agent's answer, distinguishes an interrupted reach and never runs it again", { tags: ["ops.dispatch"] }, async () => {
  const { device, world, host, run } = await setup();
  const first = await world.finish(run.call(add, { title: "answer" }, { key: "answer" }));
  let sent = 0;
  hang.send = () => { sent++; return new Promise(() => {}); };
  try {
    void run.call(send, first.out, { key: "send" });
    await world.run(world.now + 50);
    device.cut("power");
    const again = await device.open();
    const entry = (await host.load(again, world)).use(agentEntry);
    const open = (id: string) => entry.open({ from: again.me, agent: { id, session: "second" }, signal: new AbortController().signal, bounds: allow });
    const same = open(agent.id);
    assert.deepEqual(await world.finish(same.became(add, "answer")), { is: "done", out: first.out, act: first.act });
    assert.deepEqual(await world.finish(same.became(send, "send")), { is: "uncertain" });
    assert.deepEqual(await world.finish(open("other").became(add, "answer")), { is: "never" });
    assert.equal(again.part("desk").state, "idle");
    assert.equal(sent, 1);
  } finally { hang.send = undefined; }
});

test("an agent's pending reach blocks neither its owner nor another run in the same module", { tags: ["ops.dispatch"] }, async () => {
  const { entry, run, world, me, make } = await setup();
  const id = await make(), wait = Promise.withResolvers<string>();
  const other = entry.open({ from: me, agent, signal: new AbortController().signal, bounds: allow });
  hang.send = () => wait.promise;
  try {
    const sending = run.call(send, { id });
    await world.run(world.now + 25);
    const reads = await settle(world, Promise.all([me.call(trash, {}), other.call(trash, {})]));
    wait.resolve("sent");
    assert.equal((await world.finish(sending)).out, "sent");
    assert.equal(reads, "done");
  } finally { hang.send = undefined; }
});

test("a launch from a reach preserves its caller, count and every parent restriction", { tags: ["ops.check-access"] }, async () => {
  const startRun = operation({ ...base("launch"), id: "tool.launch", does: "reach", agent: "may", input: given, uses: [agentEntry], says: () => "launch" });
  const status = operation({ ...base("status"), id: "tool.status", does: "read", agent: "may", input: given });
  const of = contract({ id: "tool", name: words("tool"), operations: { startRun, status } });
  const signal = new AbortController().signal;
  let child: kernel.Caller | undefined;
  const tool = drive(of, ctx => ({ operations: { status: async () => {}, startRun: { async run(_: unknown, from: kernel.Caller) {
    child = ctx.use(agentEntry).open({ from, agent: { id: "child" }, signal, bounds: allow });
    await child.call(status, { id: "one" });
  } } } }));
  const { run, world, entry, stop } = await setup([tool], ({ operation }) => operation === add ? { yes: false, code: "not-allowed", says: words("no") } : allow());
  await world.finish(run.call(startRun, { id: "one" }));
  assert.ok(child);
  await assert.rejects(world.finish(child.call(add, { title: "forbidden" })), { code: "not-allowed" });
  let next = child;
  for (let i = 0; i < 5; i++) next = entry.open({ from: next, agent, signal, bounds: allow });
  await assert.rejects(world.finish(next.call(startRun, { id: "two" })), { code: "loop" });
  stop.abort();
  assert.equal(child.signal.aborted, true);
});

test("closing a run while its act is being signed prevents even the queued write, without cancelling its neighbour", { tags: ["ops.operator-attribution"] }, async () => {
  const world = new World(), host = client(), stop = new AbortController(), wait = Promise.withResolvers<string>();
  let signing = false;
  const device = new Device(world, [deskModule, host.module], "ada", { keys: {
    id: "ada", check: async () => true, sign: async line => {
      if (!line.includes('"agent":')) return "signed";
      signing = true;
      return wait.promise;
    },
  } });
  const orbit = await device.open();
  const entry = (await host.load(orbit, world)).use(agentEntry);
  const run = entry.open({ from: orbit.me, signal: stop.signal, agent, bounds: allow });
  const attempt = assert.rejects(Promise.resolve(run.call(add, { title: "cancelled" })), { code: /^(cancelled|over)$/ });
  await world.run(world.now + 30);
  assert.ok(signing);
  const person = orbit.me.call(add, { title: "kept" });
  stop.abort();
  wait.resolve("signed");
  await world.finish(Promise.all([attempt, person]));
  assert.deepEqual([...orbit.me.all(notes)].map(row => row.title), ["kept"]);
});

test("private reads restrict the whole run, including children, receipts, direct transaction reads and reaches", { tags: ["ops.check-access"] }, async () => {
  const inspect = operation({ ...base("inspect"), id: "inspect.title", does: "read", agent: "may", input: given, output: kernel.text(300) });
  const show = contract({ id: "inspect", name: words("inspect"), operations: { inspect } });
  const pending = Promise.withResolvers<void>();
  const { orbit, me, world, entry, run } = await setup([drive(show, () => ({ operations: {
    inspect: async ({ id }: { id: string }, eye: kernel.Eye) => {
      if (id === "delayed") await pending.promise;
      return id === "delayed" ? [...eye.all(notes)][0]!.title : eye.get(notes, id)?.title;
    },
  } }))], allow, ownChat);
  const open = (from: kernel.Caller) => entry.open({ answer: ownChat, agent, from, bounds: allow, signal: new AbortController().signal });
  const { out: { id } } = await world.finish(run.call(add, { title: "private" }, { key: "mine" }));
  const row = me.get(notes, id)!;
  orbit.store.table(notes).rows.get(id)!.shown = { ...row, $: { ...row.$, private: true } };
  assert.equal(me.get(notes, id)?.$.private, true);
  assert.equal(entry.drew(me), true);
  assert.equal(entry.drew({ ...run }), true);
  assert.equal(entry.drew(run), false);
  assert.equal((await world.finish(open(run).call(inspect, { id }))).out, "private");
  assert.equal(entry.drew(run), true);
  assert.equal(entry.drew(open(me)), false);
  const denied = { code: "private" };
  const write = (who: kernel.Caller) => world.finish(who.call(add, { title: "copy" }));
  await assert.rejects(write(run), denied);
  await assert.rejects(write(open(run)), denied);
  await assert.rejects(world.finish(run.call(send, { id: "copy" })), denied);
  const sameKey = open(me);
  const delayed = { id: "delayed" };
  const first = open(me).call(inspect, delayed, { key: "same" });
  const second = sameKey.call(inspect, delayed, { key: "same" });
  await world.run(world.now + 20);
  pending.resolve();
  const result = await world.finish(Promise.all([first, second]));
  assert.equal(result[1].out, "private");
  await assert.rejects(write(sameKey), denied);
  const later = open(me);
  assert.equal((await world.finish(later.became(add, "mine"))).is, "done");
  await assert.rejects(write(later), denied);
  await assert.rejects(world.finish(open(me).call(split, { id })), denied);
  const stale = open(me);
  await assert.rejects(world.finish(stale.call(add, { title: "not saved" }, { expect: { [notes.id + "/" + id]: { title: "old" } } })), {
    code: "stale",
  });
  await assert.rejects(write(stale), denied);
  assert.equal([...me.all(notes)].length, 1);
  await write(open(me));
});

test("bounds allow a composed operation but access checks every nested input and its effects", { tags: ["ops.check-access"] }, async () => {
  const both = operation({ ...base("both"), id: "pair.both", does: "write", says: () => "both", agent: "may", writes: [],
    input: kernel.shape({ left: id, right: id }), with: [rename] });
  const of = contract({ id: "pair", name: words("pair"), operations: { both } });
  const pair = drive(of, () => ({ operations: {
    both(tx: kernel.Tx, { left, right }: { left: string; right: string }) {
      tx.do(rename, { id: left, title: "blocked" });
      tx.do(rename, { id: right, title: "allowed" });
    },
  } }));
  const access = contract({ id: "access", name: words("access"), guards: true });
  let blocked = true;
  const no = { yes: false, code: "not-allowed", says: words("blocked") } as const;
  const { world, orbit, run, entry, me } = await setup([pair, drive(access, () => ({ guard: {
    sees: () => true,
    may: ({ operation, input, changes }: kernel.Asked) =>
      blocked && operation === rename && (input as { title: string }).title === "blocked" && changes?.length === 2 ? no : allow(),
  } }))]);
  const make = async (title: string) => (await world.finish(run.call(add, { title }))).out.id;
  const left = await make("left"), right = await make("right");
  const onlyBoth = entry.open({ from: me, agent, signal: new AbortController().signal, bounds: ({ operation }) => operation === both ? allow() : no });
  await assert.rejects(world.finish(onlyBoth.call(both, { left, right })), { code: "not-allowed" });
  assert.deepEqual([title(orbit, left), title(orbit, right)], ["left", "right"]);
  blocked = false;
  await world.finish(onlyBoth.call(both, { left, right }));
  assert.deepEqual([title(orbit, left), title(orbit, right)], ["blocked", "allowed"]);
});

test("a note names the entry, not its internal calls, and only that press gets the person's rights", { tags: ["ops.check-access"] }, async () => {
  const button = operation({ ...base("press"), id: "button.press", does: "reach", agent: "may", inNotes: true, input: given, says: () => "press" });
  const change = operation({ ...base("change"), id: "button.change", does: "write", agent: "may", input: given, writes: [], with: [rename], says: () => "change" });
  const of = contract({ id: "button", operations: { button, change }, reads: [notes] });
  const later: string[] = [];
  let blocked = true, act: string | undefined;
  const follow = (who: string, caller: kernel.Speaker) => { later.push([who, caller.via, caller.may(accept).yes].join(":")); };
  const press = drive(of, context => ({ operations: {
    button: { async run(input: { id: string }, turn: kernel.Speaker) {
      assert.equal(turn.may(trash).yes, true);
      assert.equal(turn.may(accept).yes, true);
      await turn.call(trash, {});
      act = (await turn.call(change, input)).act;
      context.work.after(1, "later", timer => follow("timer", timer), turn);
      context.live(notes, {}, (_, _d, caller) => follow("watch", caller));
    } },
    change(tx: kernel.Tx, { id }: { id: string }) { tx.do(rename, { id, title: "changed" }); },
  } }));
  const guard = drive(contract({ id: "access", guards: true }), () => ({ guard: {
    sees: () => true,
    may: (asked: kernel.Asked) => blocked && asked.operation === rename && asked.changes?.length
      ? { yes: false, code: "forbidden", says: words("no change") } : allow(),
  } }));
  const { world, orbit, make } = await start([press, guard]);
  const note = orbit.as({ person: "ada" }, "note"), input = { id: await make() };
  const click = () => world.finish(note.call(button, input, { press: orbit.press() }));
  assert.equal(note.may(change).yes, false);
  await assert.rejects(click(), { code: "forbidden" });
  assert.equal(title(orbit, input.id), "first");
  blocked = false;
  await click();
  assert.equal(title(orbit, input.id), "changed");
  assert.equal((await world.finish(orbit.store.log.find(act!)))?.via, "note");
  await world.run(world.now + 100);
  assert.deepEqual(later.sort(), ["timer:automatic:false", "watch:automatic:false"]);
  assert.equal(note.may(change).yes, false);
});

test("a signal emitted from a read keeps the run after an await and cannot turn into a person's automatic action", { tags: ["ops.check-access"] }, async () => {
  const ping = kernel.signal<string>("relay.ping");
  const read = operation({ ...base("read"), id: "relay.read", does: "read", agent: "may", input: given });
  const of = contract({ id: "relay", name: words("relay"), operations: { read } });
  const results: string[] = [];
  const relay = drive(of, context => {
    context.hear(ping, async (id, caller) => {
      results.push(caller.by.agent?.id ?? "person");
      for (const attempt of [caller.call(add, { title: "forbidden" }), caller.call(accept, { id }, { dry: true })]) {
        await attempt.then(() => results.push("wrote"), error => results.push((error as kernel.Refusal).code));
      }
    });
    return { operations: { async read({ id }: { id: string }) { await Promise.resolve(); context.emit(ping, id); } } };
  });
  const { world, run, make, orbit } = await setup([relay], ({ operation }) => operation === add ? { yes: false, code: "not-allowed", says: words("no") } : allow());
  const view = orbit.stay(orbit.me, new AbortController().signal);
  let reaction = "";
  view.on(ping, () => view.call(add, { title: "automatic" }).then(() => { reaction = "wrote"; }, error => { reaction = (error as kernel.Refusal).code; }));
  await world.finish(run.call(read, { id: await make() }));
  await world.run(world.now + 50);
  assert.equal(reaction, "not-allowed");
  assert.deepEqual(results, [agent.id, "not-allowed", "person-only"]);
  assert.equal([...orbit.me.all(notes)].length, 1);
});

test("a read learns what its caller may do now, within the bounds of its run, and nothing about a record", { tags: ["ops.check-access"] }, async () => {
  const others = [add, rename, accept, send], denied = { yes: false, code: "not-allowed", says: words("no") } as const;
  const tell = operation({ ...base("tell"), id: "help.tell", does: "read", agent: "may", input: kernel.shape({}), output: kernel.list(kernel.text(40), 10) });
  const help = drive(contract({ id: "help", name: words("help"), operations: { tell } }), () => ({ operations: {
    tell: (_: unknown, eye: kernel.Eye) => others.map(other => {
      const may = (eye.may as (of: kernel.Operation, input?: unknown) => kernel.May)(other, { id: "secret", title: "secret" });
      return may.yes ? "yes" : may.code;
    }),
  } }));
  let closed: kernel.Operation | undefined;
  const inputs: unknown[] = [], guard = drive(contract({ id: "access", name: words("access"), guards: true }), () => ({ guard: {
    may: ({ operation: of, input }: kernel.Asked) => { if (others.includes(of as never)) inputs.push(input); return of === closed ? denied : allow(); }, sees: () => true,
  } }));
  const { world, me, run, orbit } = await setup([help, guard], ({ operation: of }) => of === rename ? denied : allow());
  const told = async (who: kernel.Speaker) => (await world.finish(who.call(tell, {}))).out;
  assert.deepEqual(await told(me), ["yes", "yes", "yes", "yes"]);
  assert.deepEqual(await told(run), ["yes", "not-allowed", "person-only", "yes"]);
  closed = send;
  assert.deepEqual(await told(run), ["yes", "not-allowed", "person-only", "not-allowed"]);
  assert.ok(inputs.length && inputs.every(input => input === undefined), "a guard was given the input of a question that has none");
  await world.finish(me.call(switchModule, { module: "desk", on: false, for: "device" }, { press: orbit.press() }));
  assert.deepEqual(await told(run), ["off", "off", "off", "off"]);
});

for (const end of ["run", "session"]) test("a question disappears and refuses approval after its " + end + " ends", { tags: ["ops.dispatch"] }, async () => {
  const { run, world, me, make, stop, device, orbit } = await setup();
  const id = await make(), counts: number[] = [];
  me.live(kernel.questions, {}, rows => counts.push(rows.length));
  await assert.rejects(world.finish(run.call(stamp, { id }, { key: "stamp" })), { code: "ask-first" });
  const question = [...me.all(kernel.questions)][0]!.key;
  assert.equal(counts.at(-1), 1);
  if (end === "run") {
    stop.abort();
    await world.run(world.now + 100);
    assert.equal(counts.at(-1), 0);
  } else device.cut("killed");
  const current = end === "run" ? orbit : await device.open();
  assert.equal([...current.me.all(kernel.questions)].length, 0);
  assert.equal((await world.finish(current.me.call(kernel.agree, { questions: [question] }, { press: current.press() }))).out.answers[0]!.status, "plan-changed");
});

test("an authorized act’s follower finishes independently of the run, in the agent’s name", { tags: ["ops.check-access"] }, async () => {
  const witness = contract({ id: "witness", name: words("witness"), follows: { added: { event: added, runs: "once", feature: "witness.added" } } });
  const wait = Promise.withResolvers<void>();
  let outcome = "pending", unlocked = true;
  const { run, world, orbit } = await setup([drive(witness, () => ({ follows: {
    async added(event: kernel.Happened, caller: kernel.Caller) {
      await wait.promise;
      await assert.rejects(Promise.resolve(caller.call(stamp, { id: event.record })), { code: "ask-first" });
      await caller.call(rename, { id: event.record, title: "indirect" }).then(() => { outcome = "wrote"; }, error => { outcome = (error as kernel.Refusal).code; });
    },
  } }))], ({ operation }) => !unlocked && operation === rename ? { yes: false, code: "not-allowed", says: words("no") } : allow());
  const made = run.call(add, { title: "original" });
  await world.run(world.now + 30);
  unlocked = false;
  wait.resolve();
  await world.run(world.now + 50);
  const { out } = await world.finish(made);
  assert.equal(outcome, "wrote");
  assert.equal([...orbit.me.all(kernel.questions)].length, 0);
  assert.equal(title(orbit, out.id), "indirect");
  assert.deepEqual(orbit.me.get(notes, out.id)!.$.last.by, run.by);
});

test("the agent's follower on the owner's second device still asks and produces only one shared record", { tags: ["ops.operator-attribution"] }, async () => {
  const world = new World(5), hub = new Hub(world), asked: string[] = [];
  const witness = contract({ id: "witness", name: words("witness"), follows: { added: { event: added, runs: "everywhere", feature: "witness.added" } } });
  const after = drive(witness, () => ({ follows: {
    async added(event: kernel.Happened<typeof notes>, caller: kernel.Caller) {
      if (event.set.title !== "go") return;
      await caller.call(add, { title: "banner" });
      if (!event.here) await caller.call(stamp, { id: event.record }).then(() => asked.push("done"), error => asked.push((error as kernel.Refusal).code));
    },
  } }));
  const host = client(), first = await start([host.module, after], "ada", world), second = await start([after], "ada", world);
  const entry = (await host.load(first.orbit, world)).use(agentEntry);
  const run = entry.open({ from: first.me, agent, bounds: allow, signal: new AbortController().signal });
  await world.finish(run.call(add, { title: "go" }));
  for (let i = 0; i < 4; i++) for (const { device, orbit } of [first, second]) {
    await world.finish(orbit.store.log.settle());
    await world.finish(hub.meet(device, "git"));
    await world.finish(orbit.store.look());
    await world.run(world.now + 200);
  }
  assert.deepEqual(asked, ["ask-first"]);
  for (const { me } of [first, second]) assert.deepEqual([...me.all(notes)].map(row => row.title).sort(), ["banner", "go"]);
});

for (const way of ["rights", "answer", "read"]) test("the automatic step limit survives " + way, { tags: ["ops.dispatch"] }, async () => {
  const ping = kernel.signal<string>("chain.ping");
  const titles = operation({ ...base("titles"), id: "chain.titles", does: "read", agent: "may", input: kernel.shape({}), output: kernel.text(100) });
  const guard = drive(contract({ id: "access", name: words("access"), guards: true, reads: [notes] }), () => ({ guard: { may: allow, sees: () => true } }));
  const of = contract({ id: "chain", name: words("chain"), reads: [notes], operations: { titles } });
  let steps = 0;
  const more = async (caller: kernel.Caller) => { await caller.call(add, { title: "more" }); };
  const chain = drive(of, ctx => {
    const emit = () => { if (++steps < 100) ctx.emit(ping, "more"); };
    ctx.hear(ping, async (_, caller) => { await more(caller); });
    if (way === "rights") ctx.rights(emit);
    else ctx.answer(titles, {}, () => { if (way === "answer") emit(); });
    return { operations: {
      titles: async (_: unknown, eye: kernel.Eye) => {
        const count = String([...eye.all(notes)].length);
        if (way === "read") emit();
        return count;
      },
    } };
  });
  const { world, me, orbit } = await start([guard, chain]);
  await world.finish(orbit.part("chain").start());
  await world.finish(me.call(add, { title: "start" }));
  await world.run(world.now + 100_000);
  const count = [...me.all(notes)].length;
  assert.ok(steps < 100 && count > 1 && count < 40, steps + " steps and " + count + " records");
  assert.ok(orbit.problems.some(p => p.error instanceof kernel.Refusal && p.error.code === "loop"));
});

test("overlapping agent callbacks cannot borrow one another's implicit caller", { tags: ["ops.check-access"] }, async () => {
  const ping = kernel.signal<string>("relay.ping");
  const read = operation({ ...base("read"), id: "relay.read", does: "read", agent: "may", input: given });
  const of = contract({ id: "relay", name: words("relay"), operations: { read } });
  const wait = Promise.withResolvers<void>();
  const speakers: string[] = [];
  const relay = drive(of, context => {
    context.hear(ping, async (title, caller) => {
      speakers.push(caller.by.agent!.id);
      await assert.rejects(Promise.resolve(caller.call(add, { title })), { code: "not-allowed" });
    });
    return { operations: { async read({ id }: { id: string }) {
      if (id === "wait") return wait.promise;
      context.emit(ping, "forbidden");
    } } };
  });
  const { entry, me, run, world, orbit } = await setup([relay]);
  const other = entry.open({ from: me, agent: { id: "other" }, signal: new AbortController().signal,
    bounds: ({ operation }) => operation === add ? { yes: false, code: "not-allowed", says: words("no") } : allow() });
  const pending = run.call(read, { id: "wait" });
  await world.run(world.now + 25);
  const second = other.call(read, { id: "emit" });
  await world.run(world.now + 25);
  wait.resolve();
  await world.finish(Promise.all([pending, second]));
  await world.run(world.now + 25);
  assert.deepEqual(speakers, ["other"]);
  assert.equal([...orbit.me.all(notes)].length, 0);
});

test("a marked step inside another operation must be shown and its terms stay sealed; a wrapper cannot make a personal step available", { tags: ["ops.dispatch", "ops.check-access"] }, async () => {
  let terms = "free", asked = 0;
  const steps: { time: string; id: string; preview: boolean }[] = [];
  const choose = operation({ ...base("choose"), id: "batch.choose", agent: "may", shown: true, does: "write", says: () => terms, writes: [], input: given });
  const bundle = operation({ ...base("bundle"), id: "batch.bundle", agent: "may", does: "write", says: () => "bundle", writes: [], input: given, with: [choose] });
  const confirm = operation({ ...base("confirm"), id: "batch.confirm", agent: "may", does: "write", says: () => "confirm", writes: [], input: given, with: [accept] });
  const of = contract({ id: "batch", name: words("batch"), operations: { choose, bundle, confirm } });
  const { run, me, make, orbit, world } = await setup([drive(of, () => ({ operations: {
    choose(tx: kernel.Tx) {
      asked++;
      assert.ok(tx.shown);
      steps.push({ time: tx.now, ...tx.shown });
    },
    bundle(tx: kernel.Tx, value: { id: string }) {
      assert.equal(tx.shown, undefined);
      tx.do(choose, value);
      assert.equal(tx.shown, undefined);
    },
    confirm(tx: kernel.Tx, value: { id: string }) { tx.do(accept, value); },
  } }))]);
  const value = { id: await make() }, changed = { code: "plan-changed" };
  await assert.rejects(world.finish(run.call(confirm, value, { press: orbit.press() })), { code: "person-only" });
  await assert.rejects(world.finish(me.call(bundle, value)), changed);
  assert.equal(asked, 0);
  const [first, second] = await world.finish(Promise.all([me.call(bundle, value, { dry: true }), me.call(bundle, value, { dry: true })]));
  const preview = second.plan!;
  assert.match(preview.says.en, /free/);
  assert.notEqual(first.plan!.seal, preview.seal);
  await world.finish(me.call(bundle, value, { plan: preview.seal }));
  assert.equal(steps[0]!.time, steps[1]!.time);
  assert.notEqual(steps[0]!.id, steps[1]!.id);
  assert.equal(steps[2]!.id, steps[1]!.id);
  assert.deepEqual(steps.map(step => step.preview), [true, true, false]);
  terms = "paid";
  await assert.rejects(world.finish(me.call(bundle, value, { plan: preview.seal })), changed);
});

test("a person's sealed preview and its keyed replay end with the Orbit session", { tags: ["ops.dispatch"] }, async () => {
  const { me, world, device } = await setup();
  const input = { title: "first" }, key = "one";
  const plan = (await world.finish(me.call(add, input, { key, dry: true }))).plan!.seal;
  const another = (await world.finish(me.call(add, input, { dry: true }))).plan!.seal;
  await world.finish(me.call(add, input, { key, plan }));
  await device.close();
  const again = await device.open();
  for (const options of [{ key, plan }, { plan: another }]) {
    await assert.rejects(world.finish(again.me.call(add, input, options)), { code: "plan-changed" });
  }
});

test("two runs of the same agent with the same key get separate reads", { tags: ["ops.dispatch"] }, async () => {
  const read = operation({ ...base("which"), id: "which.read", does: "read", agent: "may", input: given, output: kernel.text(100) });
  const which = contract({ id: "which", name: words("which"), operations: { read } });
  const wait = Promise.withResolvers<void>();
  const { me, run, world, entry } = await setup([drive(which, () => ({ operations: {
    async read(_: unknown, eye: kernel.Eye) { await wait.promise; return eye.by.agent!.session!; },
  } }))]);
  const other = entry.open({ from: me, agent: { ...agent, session: "another" }, signal: new AbortController().signal, bounds: allow });
  const first = run.call(read, { id: "one" }, { key: "request" });
  const second = other.call(read, { id: "one" }, { key: "request" });
  await world.run(world.now + 20);
  wait.resolve();
  assert.deepEqual((await world.finish(Promise.all([first, second]))).map(result => result.out), ["first", "another"]);
});

test("a module context reading a private record marks all overlapping reaches before it refuses", { tags: ["ops.check-access"] }, async () => {
  const share = operation({ ...base("share"), id: "sender.share", does: "reach", agent: "may", input: given, says: () => "share" });
  const sender = contract({ id: "sender", name: words("sender"), reads: [notes], operations: { share } });
  const wait = Promise.withResolvers<void>();
  const { entry, run, world, me, make, orbit } = await setup([drive(sender, ctx => ({ operations: {
    share: { async run({ id }: { id: string }) {
      if (id === "waiting") await wait.promise;
      else ctx.get(notes, id);
    } },
  } }))], allow, ownChat);
  const id = await make(), row = me.get(notes, id)!;
  orbit.store.table(notes).rows.get(id)!.shown = { ...row, $: { ...row.$, private: true } };
  const other = entry.open({ answer: ownChat, from: me, agent, bounds: allow, signal: new AbortController().signal });
  const first = run.call(share, { id: "waiting" });
  await world.run(world.now + 25);
  const pending = Promise.allSettled([first, other.call(share, { id })]);
  await world.run(world.now + 25);
  wait.resolve();
  const results = await world.finish(pending);
  assert.deepEqual(results.map(result => result.status === "rejected" && result.reason.code), ["private", "private"]);
  assert.equal(entry.drew(other), true);
});

test("a private context read ends an overlapping reach before its result can be published", { tags: ["ops.check-access"] }, async () => {
  const read = operation({ ...base("peek"), id: "reader.peek", does: "read", agent: "may", input: given, output: kernel.text(100) });
  const readModule = contract({ id: "reader", name: words("reader"), reads: [notes], operations: { read } });
  const transmit = operation({ ...base("share"), id: "outgoing.share", does: "reach", agent: "may", input: given, says: () => "share" });
  const sender = contract({ id: "outgoing", name: words("outgoing"), operations: { transmit } });
  const hold = Promise.withResolvers<void>();
  let active: AbortSignal | undefined;
  const { world, me, make, orbit, run } = await setup([
    drive(readModule, ctx => ({ operations: { read: ({ id }: { id: string }) => ctx.get(notes, id)?.title } })),
    drive(sender, () => ({ operations: { transmit: { async run(_: unknown, turn: kernel.Caller) { active = turn.signal; await hold.promise; } } } })),
  ], allow, ownChat);
  const key = await make("secret"), row = me.get(notes, key)!;
  orbit.store.table(notes).rows.get(key)!.shown = { ...row, $: { ...row.$, private: true } };
  const pending = Promise.resolve(run.call(transmit, { id: "message" })).then(() => "sent", error => error.code);
  await world.run(world.now + 25);
  assert.equal(active?.aborted, false);
  const content = Promise.resolve(run.call(read, { id: key }));
  await world.run(world.now + 25);
  assert.equal((await content).out, "secret");
  hold.resolve();
  assert.equal(await world.finish(pending), "private");
  assert.equal(active?.aborted, true);
});

test("an alarm and its one-of-mine receipt name the agent that set it", { tags: ["ops.operator-attribution"] }, async () => {
  const schedule = operation({ ...base("signal"), id: "alarms.set", does: "read", agent: "may", input: given });
  const alarms = contract({ id: "alarms", name: words("alarms"), operations: { schedule } });
  const heard: kernel.By[] = [];
  const { run, world, orbit, stop } = await setup([drive(alarms, ctx => ({ operations: {
    schedule: ({ id }: { id: string }) => ctx.work.at(new Date(ctx.now() + 100).toISOString(), id, async caller => { heard.push(caller.by); }, "one-of-mine"),
  } }))]);
  await world.finish(run.call(schedule, { id: "remind" }));
  const second = run.call(schedule, { id: "cancelled" });
  await world.run(world.now + 25);
  await second;
  stop.abort();
  await world.run(world.now + 500);
  assert.deepEqual(heard, [run.by]);
  const receipts = await world.finish((async () => {
    const found: kernel.By[] = [];
    for await (const acts of orbit.store.log.all()) for (const act of acts) if (act.op === "runtime.rang") found.push(act.by);
    return found;
  })());
  assert.deepEqual(receipts, heard);
});

test("a denied read or decision cannot filter the module’s shared index through the agent’s view", { tags: ["ops.check-access"] }, async () => {
  const peek = operation({ ...base("peek"), id: "catalog.peek", does: "read", agent: "may", input: given });
  const edit = operation({ ...base("edit"), id: "catalog.edit", does: "write", agent: "may", input: given, says: () => "edit", writes: [] });
  const catalog = contract({ id: "catalog", name: words("catalog"), reads: [notes], operations: { peek, edit } });
  const access = contract({ id: "access", name: words("access"), guards: true });
  let ownerOnly = "", hidden = "";
  const snapshots: string[][] = [];
  const { world, run, me, make } = await setup([
    drive(access, () => ({ guard: {
      may: allow,
      sees: (by: kernel.By, of: kernel.AnyCollection, key: string) => of !== notes || key !== hidden && (!by.agent || key !== ownerOnly),
    } })),
    drive(catalog, context => {
      const lookup = (id: string, visible: kernel.Look) => {
        snapshots.push([...context.all(notes)].map(row => row.title), [context.get(notes, id)?.title ?? "missing"]);
        if (!visible.get(notes, id)) throw new kernel.Refusal("missing", words("missing"));
      };
      return { operations: {
        peek: ({ id }: { id: string }, eye: kernel.Eye) => lookup(id, eye),
        edit: (tx: kernel.Tx, { id }: { id: string }) => lookup(id, tx.visible),
      } };
    }),
  ]);
  ownerOnly = await make("mine");
  hidden = await make("hidden from both");
  for (const op of [peek, edit]) {
    await assert.rejects(world.finish(run.call(op, { id: ownerOnly })), { code: "missing" });
    await world.finish(me.call(op, { id: ownerOnly }));
  }
  assert.deepEqual(snapshots, Array.from({ length: 8 }, () => ["mine"]));
});

test("a module action shared across overlapping runs refuses as busy instead of not-allowed", { tags: ["ops.dispatch"] }, async () => {
  const peek = operation({ ...base("peek"), id: "shared.peek", does: "read", agent: "may", input: given });
  const ping = kernel.signal<string>({ id: "shared.ping", feature: "desk.read", name: words("ping") });
  const shared = contract({ id: "shared", name: words("shared"), operations: { peek }, emits: [ping] });
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let startJob!: () => Promise<void>;
  const { orbit, world, run } = await setup([drive(shared, context => {
    startJob = () => context.work.run({ lane: "now" }, async () => {
      entered.resolve();
      await release.promise;
    });
    return { operations: { peek: () => { context.emit(ping, "hi"); } } };
  })]);
  await world.finish(orbit.part("shared").start());
  const job = startJob();
  await world.run(world.now + 25);
  await entered.promise;
  try {
    const attempt = assert.rejects(Promise.resolve(run.call(peek, { id: "one" })), { code: "busy" });
    await world.run(world.now + 25);
    await attempt;
  } finally {
    release.resolve();
    await world.finish(job);
  }
});
