import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert";
import { test } from "node:test";
import { cards, fetchCard } from "../kit/world/contracts/cards.ts";
import { commentToTask, comments, postComment } from "../kit/world/contracts/comments.ts";
import { acceptTask, changeTask, createTask, deleteTask, findTasks, moveBranch, showDone, tasks } from "../kit/world/contracts/tasks.ts";
import { checked, collection, contract, implement, key, maybe, operation, Refusal, resolveConflict, updateSettings, shape, switchModule, text, undo, whole, writes, type Module, type Orbit } from "../../src/kernel/index.ts";
import { modules } from "../kit/world/modules/index.ts";
import { serve, type Answer, type Port } from "../kit/world/platform/port.ts";
import { toolsOf } from "../kit/world/platform/tools.ts";
import { Hub } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";
import { GONE } from "../../src/kernel/store/table.ts";
import { called } from "../kit/world/contracts/called.ts";

const reason = (wanted: string) => (error: unknown): boolean => { strictEqual((error as Refusal).reason, wanted, String(error)); return true; };
const start = async (seed: number, more: readonly Module[] = []): Promise<{ world: World; mac: Device; orbit: Orbit }> => {
  const world = new World(seed), mac = new Device(world, [...modules, ...more], "ada");
  return { world, mac, orbit: await mac.open() };
};
function line(orbit: Orbit, via: string): { ask(message: object): void; answers: Answer[] } {
  const answers: Answer[] = [], port: Port = { onmessage: null, postMessage: message => { answers.push(structuredClone(message) as Answer); } };
  serve(orbit, orbit.as({ person: "ada" }, via), port);
  return { ask: message => port.onmessage!({ data: structuredClone(message) }), answers };
}

test("solo creation uses its invoked writer ahead of equally permitted alternatives, but never outranks may with asks", async () => {
  const name = { en: "Review", zh: "审阅" }, fields = { title: text(40) };
  const rows = collection({ id: "job.rows", feature: "job.add", key: { id: text(40) }, fields });
  const base = { feature: "job.add", name, what: name, says: () => "review", does: "write", input: shape(fields),
    writes: [writes(rows, { create: true, fields: ["title"] })] } as const;
  const team = operation({ ...base, id: "job.give-back", agent: "may", when: { workspace: "team" } });
  const guarded = operation({ ...base, id: "job.publish", agent: "may" });
  const submit = operation({ ...base, id: "job.submit", agent: "may" });
  const request = operation({ ...base, id: "job.request", agent: "asks" });
  const of = contract({ id: "job", collections: [rows], operations: { team, guarded, submit, request } });
  const access = contract({ id: "access", name, guards: true });
  const { world, orbit } = await start(106, [
    { of, load: async () => ({ default: implement(of, () => ({ operations: {
      team() {}, guarded() {}, submit(tx, input) { tx.create(rows, input); }, request(tx, input) { tx.create(rows, input); },
    } })) }) },
    { of: access, load: async () => ({ default: implement(access, () => ({ guard: {
      sees: () => true,
      may: ({ operation }) => operation === guarded ? { yes: false, code: "not-allowed", says: name } : { yes: true },
    } })) }) },
  ]);
  const agent = orbit.as({ person: "ada", agent: { id: "alphaino", model: "opus" } }, "agent");
  await rejects(world.finish(agent.call(team, { title: "Return" })), { code: "off" });
  await rejects(world.finish(agent.call(request, { title: "Request" })), { code: "not-allowed" });
  await world.finish(agent.call(submit, { title: "Submit" }));
  deepStrictEqual([...orbit.me.all(rows)].map(row => row.title), ["Submit"]);
});

test("the window, the command line and an agent's tool come through one gate and leave the same act", async () => {
  const { world, orbit } = await start(1);
  const input = { title: "Write the plan", due: "2027-01-15" };
  await world.finish(orbit.me.call(createTask, input));
  const cli = line(orbit, "cli");
  cli.ask({ id: 1, call: "tasks.create", input });
  await world.run();
  const agent = orbit.as({ person: "ada", agent: { id: "alphaino", model: "opus" } }, "agent"), tool = toolsOf(orbit, agent).find(one => one.name === "tasks_create")!;
  await world.finish(tool.execute("call-1", input));
  const acts = (await world.finish(collect(orbit))).filter(act => act.op === "tasks.create");
  strictEqual(acts.length, 3);
  const core = acts.map(act => act.do.map(change => [change.in, change.set]));
  deepStrictEqual(core[1], core[0]); deepStrictEqual(core[2], core[0]);
  deepStrictEqual(acts.map(act => [act.via, act.by.agent?.id]), [["window", undefined], ["cli", undefined], ["agent", "alphaino"]]);

  for (const wrong of [{ title: 7 }, { titel: "x" }, {}, { title: "x", due: "tomorrow" }]) {
    await rejects(world.finish(orbit.me.call(createTask, wrong as any)), reason("invalid"));
    cli.ask({ id: 2, call: "tasks.create", input: wrong });
    await world.run();
    const said = cli.answers.at(-1) as any;
    strictEqual(said.refused.reason, "invalid");
    const told = await world.finish(tool.execute(`bad-${JSON.stringify(wrong)}`, wrong));
    strictEqual(told.text, `invalid: ${said.refused.message}`, "all of them hear the same sentence");
  }
});

async function collect(orbit: Orbit) { const acts = []; for await (const some of orbit.store.log.all()) acts.push(...some); return acts.sort((a, b) => a.n - b.n); }

test("a copy of a registered operation is unknown, not a request to switch its module on", { tags: ["ops.check-access"] }, async () => {
  const { world, orbit } = await start(13), copy = { ...createTask };
  ok(orbit.me.may(createTask).yes);
  const may = orbit.me.may(copy);
  ok(!may.yes);
  strictEqual(may.code, "unknown");
  strictEqual(may.module, undefined);
  await rejects(world.finish(orbit.me.call(copy, { title: "no" })), reason("unknown"));
  await world.finish(orbit.me.call(switchModule, { module: "tasks", on: false, for: "person" }, { press: orbit.press() }));
  const off = orbit.me.may(createTask);
  ok(!off.yes);
  deepStrictEqual([off.code, off.module], ["off", "tasks"]);
});

test("only the person in the window does what only a person may do", async () => {
  const { world, orbit } = await start(2), agent = orbit.as({ person: "ada", agent: { id: "alphaino" } }, "agent");
  const { out: { id } } = await world.finish(agent.call(createTask, { title: "Work" }));
  await world.finish(agent.call(changeTask, { id, status: "done" }));
  for (const other of [agent, orbit.as({ person: "ada" }, "cli"), orbit.as({ person: "ada" }, "follow:x.y"), orbit.as({ person: "ada", agent: { id: "x" } }, "window")]) await rejects(world.finish(other.call(acceptTask, { id })), reason("person-only"));
  ok(!toolsOf(orbit, agent).some(tool => tool.name === "tasks_accept"), "it is not even offered");
  await world.finish(orbit.me.call(acceptTask, { id }, { press: orbit.press() }));
  strictEqual(orbit.store.table(tasks).get(id)?.accepted, "ada");
});

test("two confirmations of one creation in flight get the same act and answer, not two creations", { tags: ["ops.dispatch"] }, async () => {
  const { world, orbit } = await start(31), input = { title: "Once" };
  const { plan } = await world.finish(orbit.me.call(createTask, input, { dry: true }));
  const confirm = (title = input.title, person = "ada") => orbit.as({ person }, "window").call(createTask, { title }, { plan: plan!.seal });
  const [first, second, changed, other] = await world.finish(Promise.allSettled([confirm(), confirm(), confirm("Other"), confirm(input.title, "bob")]));
  ok(first.status === "fulfilled" && second.status === "fulfilled");
  ok(first.value.act);
  deepStrictEqual(second.value, first.value);
  for (const attempt of [changed, other]) ok(attempt.status === "rejected" && attempt.reason.code === "plan-changed");
  strictEqual((await world.finish(collect(orbit))).filter(act => act.op === createTask.id).length, 1);
  await rejects(world.finish(confirm()), reason("conflict"));
});

test("simultaneous confirmations share a refusal, but a later attempt is checked anew", { tags: ["ops.dispatch"] }, async () => {
  const send = operation({ id: "post.send", feature: "post.send", name: { en: "Send", zh: "发送" }, what: { en: "Send", zh: "发送" },
    does: "reach", agent: "may", input: shape({}), says: () => "send" });
  const of = contract({ id: "post", operations: { send } });
  let runs = 0;
  const { world, orbit } = await start(32, [{ of, load: async () => ({ default: implement(of, () => ({ operations: {
    send: { async run() { if (++runs === 1) throw new Refusal("busy", "not now"); } },
  } })) }) }]);
  const { plan } = await world.finish(orbit.me.call(send, {}, { dry: true }));
  const confirm = () => orbit.me.call(send, {}, { plan: plan!.seal });
  const both = await world.finish(Promise.allSettled([confirm(), confirm()]));
  deepStrictEqual(both.map(one => one.status === "rejected" && one.reason.code), ["busy", "busy"]);
  strictEqual(runs, 1);
  await world.finish(confirm());
  strictEqual(runs, 2);
});

test("a repeated call does nothing twice: at once, later, after a restart, and on a second device", async () => {
  const { world, mac, orbit } = await start(3), call = { title: "Once" }, key = "k1";
  const [first, second] = await world.finish(Promise.all([orbit.me.call(createTask, call, { key }), orbit.me.call(createTask, call, { key })]));
  deepStrictEqual([first!.out, second!.again], [second!.out, true]);
  const third = await world.finish(orbit.me.call(createTask, call, { key }));
  deepStrictEqual([third.out, third.act, third.again], [first!.out, first!.act, true]);
  await rejects(world.finish(orbit.me.call(createTask, { title: "Other" }, { key })), reason("reused"));
  mac.cut("power");
  await mac.open();
  strictEqual((await world.finish(mac.orbit.me.call(createTask, call, { key }))).act, first!.act);
  strictEqual((await world.finish(mac.orbit.as({ person: "ada", agent: { id: "a" } }, "agent").call(createTask, call, { key }))).again, undefined, "a key belongs to its caller");

  const mini = new Device(world, modules, "ada"), hub = new Hub(world);
  await mini.open();
  strictEqual((await world.finish(mini.orbit.me.call(createTask, call, { key }))).out.id, first!.out.id, "the same key makes the same record while the devices are apart");
  for (const device of [mac, mini, mac, mini]) { await world.finish(hub.meet(device, "sync")); await world.finish(device.orbit.still()); }
  for (const { orbit: { store } } of [mac, mini]) {
    strictEqual([...store.table(tasks).all()].filter(task => task.id === first!.out.id).length, 1);
    deepStrictEqual(store.table(tasks).rivals(first!.out.id), [], "equal values are no conflict");
  }
});

for (const removal of ["undo", "delete"]) test(`restore and edit in one act after ${removal} preserves untouched fields, checks writes and replays undo`,
  { tags: ["store.atomic-staging", "ops.check-access"] }, async () => {
  const rows = collection({ id: "pin.rows", feature: "pin.edit", key: { id: text(40) },
    fields: { label: text(40), note: maybe(text(40)), owner: text(40) } });
  const name = { en: "Pin", zh: "固定" };
  const op = { feature: "pin.edit", name, what: name, does: "write", agent: "may", input: shape({}), says: () => name.en } as const;
  const add = operation({ ...op, id: "pin.add", writes: [writes(rows, { create: true, restore: true, fields: ["label"] })] });
  const drop = operation({ ...op, id: "pin.drop", writes: [writes(rows, { delete: true })] });
  const revive = operation({ ...op, id: "pin.revive", writes: [writes(rows, { restore: true, fields: ["label", "note"] })] });
  const of = contract({ id: "pin", collections: [rows], operations: { add, revive, ...(removal === "delete" && { drop }) } });
  let forbidden = true, erase = false;
  const mod: Module = { of, load: async () => ({ default: implement(of, () => ({ operations: {
    add(tx) {
      if (erase) tx.delete(rows, "one");
      else if (tx.get(rows, "one")) tx.change(rows, "one", { label: "updated" });
      else tx.create(rows, { label: "old", owner: "ada" }, { key: "one" });
    },
    ...(removal === "delete" && { drop(tx) { tx.delete(rows, "one"); } }),
    revive(tx) {
      tx.restore(rows, "one");
      tx.change(rows, "one", { label: "new", note: "first", ...(forbidden && { owner: "eve" }) });
    },
  } })) }) };
  const { world, mac, orbit } = await start(603, [mod]), call = orbit.me.call;
  const other = new Device(world, [...modules, mod], "ben"), second = await other.open(), hub = new Hub(world);
  await world.finish(second.part("pin").start());
  const made = await world.finish(call(add, {}));
  erase = true;
  await rejects(world.finish(call(add, {})), { code: "forbidden" });
  erase = false;
  if (removal === "undo") await world.finish(call(undo, { act: made.act! }));
  else {
    await world.finish(call(add, {}));
    strictEqual(orbit.me.get(rows, "one")?.label, "updated");
    await world.finish(call(drop, {}, { expect: orbit.me.get(rows, "one")!.$.revision }));
  }
  const removed = orbit.store.lookUp.deleted(rows, "one")!.$;
  const restore = () => world.finish(call(revive, {}, { expect: removed.revision }));
  await rejects(restore(), { code: "forbidden" });
  strictEqual(orbit.store.lookUp.deleted(rows, "one")?.$.last.act, removed.last.act);
  forbidden = false;
  await rejects(world.finish(call(revive, {})), { code: "unseen" });
  const done = await restore();
  const replay = async (visible: boolean) => {
    for (const d of [mac, other]) await world.finish(hub.meet(d, "git"));
    for (const reader of [orbit.me, second.me]) {
      const row = reader.get(rows, "one");
      strictEqual(!!row, visible);
      if (visible) {
        deepStrictEqual([row?.label, row?.note, row?.owner, row?.$.open.length], ["new", "first", "ada", 0]);
        strictEqual(reader.wrote(rows, "one", "owner")?.act, made.act);
      }
    }
  };
  await replay(true);
  const edits = (await world.finish(orbit.store.log.find(done.act!)))!.do;
  deepStrictEqual(edits.map(c => Object.keys(c.set)), [["$gone"], ["label", "note"]]);
  strictEqual(orbit.me.get(rows, "one")?.$.last.act, done.act);
  const back = await world.finish(call(undo, { act: done.act! }));
  deepStrictEqual(back.out.kept, []);
  await replay(false);
  await world.finish(call(undo, { act: back.act! }));
  await replay(true);
});

test("two offline creations with one key and different inputs never show a mixture of the two", { tags: ["store.field-merge"] }, async () => {
  const { world, mac } = await start(33), mini = new Device(world, modules, "ada"), hub = new Hub(world);
  await mini.open();
  const key = "ticket", a = { title: "Family", due: "2027-05-01", people: ["ann"], body: "Home words" };
  const b = { title: "Work", people: ["bob"], body: "Office words" };
  const family = await world.finish(mac.orbit.me.call(createTask, a, { key }));
  const work = await world.finish(mini.orbit.me.call(createTask, b, { key }));
  strictEqual(family.out.id, work.out.id);
  for (const device of [mac, mini, mac, mini]) { await world.finish(hub.meet(device, "sync")); await world.finish(device.orbit.still()); }
  const id = family.out.id, first = mac.orbit.me.get(tasks, id)!.title;
  await mini.close();
  await mini.open();
  await world.finish(mini.orbit.store.load(tasks));
  for (const { orbit } of [mac, mini]) {
    const now = orbit.me.get(tasks, id)!, other = first === a.title ? work.act : family.act;
    const { text: shown, clashes } = await world.finish(orbit.me.text(tasks, id, "body"));
    const winning = first === a.title ? a : b;
    deepStrictEqual([now.title, now.due, now.people, shown], [first, first === a.title ? a.due : null, winning.people, winning.body]);
    deepStrictEqual(clashes.map(c => [c.theirs, c.wrote.act]), [[first === a.title ? b.body : a.body, other]]);
    const rivals = now.$.open.flatMap(o => o.is === "other-value" && o.wrote.act === other ? [o.field] : []);
    deepStrictEqual(rivals.sort(), ["body", "due", "people/ann", "people/bob", "title"]);
    await rejects(world.finish(orbit.me.call(createTask, b, { key })), reason("reused"));
  }
  const { me } = mac.orbit;
  for (const field of ["title", "due", "body"]) {
    await world.finish(me.call(resolveConflict, { of: tasks.id, key: id, field, take: work.act! }, { expect: me.get(tasks, id)!.$.revision }));
  }
  deepStrictEqual([me.get(tasks, id)!.title, me.get(tasks, id)!.due, (await world.finish(me.text(tasks, id, "body"))).text], [b.title, null, b.body]);
});

test("a dry run shows what would change and changes nothing", async () => {
  const { world, orbit } = await start(4), { out: { id } } = await world.finish(orbit.me.call(createTask, { title: "Root" }));
  for (let i = 0; i < 30; i++) await world.finish(orbit.me.call(createTask, { title: `Leaf ${i}`, parent: id }));
  const before = orbit.store.state(), files = [...orbit.store.log.files.keys()].length;
  const { would, act, out } = await world.finish(orbit.me.call(moveBranch, { id, due: "2027-05-01" }, { dry: true }));
  deepStrictEqual([would?.length, act, out.moved], [31, undefined, 31]);
  deepStrictEqual([orbit.store.state(), orbit.store.log.files.size], [before, files]);

  const { act: moved } = await world.finish(orbit.me.call(moveBranch, { id, due: "2027-05-01" }));
  const wrote = (await world.finish(collect(orbit))).find(one => one.act === moved)!;
  deepStrictEqual(wrote.do, would, "the dry run told the truth, and thirty-one records are one act");
  await world.finish(orbit.me.call(undo, { act: moved! }));
  strictEqual(orbit.store.state().length > 0 && [...orbit.store.table(tasks).all()].every(task => task.due === null), true, "one step takes all of it back");
});

test("a change names what the person saw; only that is compared", { tags: ["store.atomic-staging"] }, async () => {
  const { world, orbit } = await start(5), { out: { id } } = await world.finish(orbit.me.call(createTask, { title: "Seen" }));
  const ben = orbit.as({ person: "ben" }, "window");
  await world.finish(ben.call(changeTask, { id, title: "Changed by Ben" }));
  await rejects(world.finish(orbit.me.call(changeTask, { id, title: "Mine" }, { expect: { [`tasks/${id}`]: { title: "Seen" } } })), error => {
    const [change] = (error as Refusal).detail as any[];
    deepStrictEqual([change.field, change.saw, change.now, change.by.person], ["title", "Seen", "Changed by Ben", "ben"]);
    return reason("stale")(error);
  });
  await world.finish(orbit.me.call(changeTask, { id, status: "doing" }, { expect: { [`tasks/${id}`]: { status: "open" } } }));
  strictEqual(orbit.store.table(tasks).get(id)?.status, "doing");
});

test("undo takes back exactly one act, also over two modules, also a deletion, and leaves what others changed since", { tags: ["ops.undo", "store.deletion-receipts"] }, async () => {
  const { world, orbit } = await start(6), { me } = orbit, say = <T>(work: PromiseLike<T>): Promise<T> => world.finish(work);
  const { out: { id } } = await say(me.call(postComment, { on: "page:x", text: "Fix it" }));
  const { act, out: { task } } = await say(me.call(commentToTask, { id }));
  await say(me.call(undo, { act: act! }));
  deepStrictEqual([orbit.store.table(tasks).get(task), orbit.store.table(comments).get(id)?.task], [undefined, null]);

  const { out: { id: one } } = await say(me.call(createTask, { title: "A", body: "Long text", people: ["ben"] }));
  const { act: changed } = await say(me.call(changeTask, { id: one, title: "B", people: ["cy"], due: "2027-01-01" }));
  await say(me.call(changeTask, { id: one, title: "C" }));
  deepStrictEqual((await say(me.call(undo, { act: changed! }))).out, { undone: 3, kept: [`tasks/${one}/title`] });
  const now = orbit.store.table(tasks).get(one)!;
  deepStrictEqual([now.title, now.people, now.due], ["C", ["ben"], null]);
  strictEqual((await say(me.call(undo, { act: changed! }))).out.undone, 0);

  const before = JSON.stringify([now.title, now.people, now.status]);
  const { act: gone } = await say(me.call(deleteTask, { id: one }, { expect: me.get(tasks, one)!.$.revision }));
  strictEqual(orbit.store.table(tasks).fate(one), "deleted");
  const { act: back } = await say(me.call(undo, { act: gone! }));
  const again = orbit.store.table(tasks).get(one)!;
  strictEqual(JSON.stringify([again.title, again.people, again.status]), before);
  strictEqual((await say(orbit.store.archive.text(tasks, one, "body"))).text, "Long text");
  ok(back);
});

test("a call can be watched and stopped; stopped before its decision it leaves nothing", async () => {
  const { world, mac, orbit } = await start(7), text = `<title>Plain</title><meta property="og:title" content="A &amp; B"><meta name="description" content='It says "hello"'>`;
  mac.web = async (_, signal) => { await world.pause(50); signal.throwIfAborted(); return text; };
  {
    const steps: string[] = [], call = orbit.me.call(fetchCard, { url: "https://example.org/a" });
    void (async () => { for await (const step of call) steps.push(step); })();
    const { out: { id } } = await world.finish(call);
    deepStrictEqual(steps, ["asking", "reading"]);
    const card = orbit.store.table(cards).get(id)!;
    deepStrictEqual([card.title, card.about], ["A & B", "It says \"hello\""]);

    const files = orbit.store.log.files.size;
    for (const how of ["signal", "cancel", "switch"] as const) {
      const stop = new AbortController(), other = orbit.me.call(fetchCard, { url: `https://example.org/${how}` }, { signal: stop.signal });
      const ended = other.then(() => "done", error => (error as Refusal).reason);
      await world.run(world.now + 10);
      if (how === "signal") stop.abort(); else if (how === "cancel") other.cancel(); else void orbit.me.call(switchModule, { module: "cards", on: false, for: "person" }, { press: orbit.press() }).then(() => undefined, () => undefined);
      strictEqual(await world.finish(ended), how === "switch" ? "off" : "cancelled");
    }
    strictEqual(orbit.store.log.files.size, files + 1, "only the switch itself was written");
  }
});

for (const place of ["device", "space"] as const) test(`saved callbacks for ${place} run once in order after a real commit and before immediate readers`, { tags: ["ops.request-errors"] }, async t => {
  const rows = collection({ id: "marks", feature: "marks.add", place, key: { id: text(40) }, fields: { name: text(20) } });
  const add = operation({
    id: "marks.add", feature: "marks.add", does: "write", agent: "may", name: { en: "Add", zh: "添加" }, what: { en: "Adds a mark.", zh: "添加一个记号。" },
    input: shape({ name: text(20) }), writes: [writes(rows, { create: true })], says: ({ name }) => name,
  });
  const part = contract({ id: "marks", name: { en: "Marks", zh: "记号" }, collections: [rows], operations: { add } });
  const seen: string[] = [], broken = new Error("listener failed");
  const marks: Module = { of: part, load: async () => ({ default: implement(part, () => ({ operations: {
    add(tx, { name }) {
      tx.onSaved(() => { seen.push(name); });
      tx.onSaved(() => { throw broken; });
      tx.onSaved(() => { seen.push("last"); });
      if (name === "refuse") throw new Refusal("invalid", "not a mark");
      if (name !== "nothing") tx.create(rows, { name });
    },
  } })) }) };
  const world = new World(23), mac = new Device(world, [...modules, marks], "ada"), host = mac.host.bind(mac);
  mac.host = () => ({ ...host(), clock: { ...mac.clock, frame: async () => {} } });
  const orbit = await mac.open();
  t.after(() => mac.close());
  const stop = orbit.me.live(rows, {}, values => { if (values.length) seen.push("live"); });
  const input = { name: "chosen" };
  await world.finish(orbit.me.call(add, input, { dry: true }));
  await world.finish(orbit.me.call(add, { name: "nothing" }));
  await rejects(world.finish(orbit.me.call(add, { name: "refuse" })), reason("invalid"));
  (place === "device" ? mac.local : mac.disk).fails = 1;
  await rejects(world.finish(orbit.me.call(add, { name: "no space" })));
  await world.run();
  deepStrictEqual(seen, []);
  const options = { key: "once" };
  await world.finish(orbit.me.call(add, input, options));
  await world.run();
  await world.finish(orbit.me.call(add, input, options));
  await world.run();
  stop();
  deepStrictEqual(seen, ["chosen", "last", "live"]);
  strictEqual(orbit.problems.filter(({ error }) => error === broken).length, 1);
});

test("a decision that waits, writes another part's records or throws is refused as a defect and changes nothing", { tags: ["ops.request-errors"] }, async () => {
  const things = collection({ id: "things", feature: "things.add", key: { id: text(40) }, fields: { name: text(20) } }), bad = (name: string) => operation({ id: `things.${name}`, does: "write", agent: "may", feature: "things.add", ...called(name, name), writes: [writes(things, { create: true })], input: shape({}) });
  const reads = operation({ id: "things.reads", does: "read", agent: "may", feature: "things.add", ...called("reads", "reads"), input: shape({}) });
  const operations = { waits: bad("waits"), steals: bad("steals"), throws: bad("throws"), reads, keeps: bad("keeps") };
  const part = contract({ id: "things", name: { en: "Things", zh: "东西" }, collections: [things], reads: [tasks], operations });
  let kept: any;
  const { world, orbit } = await start(8, [{ of: part, load: async () => ({ default: implement(part, () => ({ operations: {
    waits: (async (tx: any) => { tx.create(things, { name: "a" }); }) as any,
    steals: tx => { tx.create(tasks, { title: "x", status: "open", people: [], waitsFor: [] }); },
    throws: tx => { tx.create(things, { name: "b" }); throw new TypeError("oops"); },
    reads: { do: (tx: any) => { tx.create(things, { name: "c" }); } } as never,
    keeps: tx => { kept = tx; },
  } })) }) }]);
  for (const one of [operations.waits, operations.steals, operations.throws, operations.reads]) await rejects(world.finish(orbit.me.call(one, {})), reason("failed"));
  await world.finish(orbit.me.call(operations.keeps, {}));
  let refused: unknown;
  try { kept.create(things, { name: "late" }); } catch (error) { refused = error; }
  strictEqual((refused as Refusal).reason, "failed");
  strictEqual([...orbit.store.table(things).all()].length, 0);
  strictEqual(orbit.store.log.files.size, 0);
});

test("rights are asked before every act with what it would change, and if they cannot be asked nothing is written", async () => {
  const asked: string[] = [], guard = contract({ id: "access", name: { en: "Rights", zh: "权限" }, guards: true, reads: [tasks] });
  let broken = false;
  const { world, orbit } = await start(9, [{ of: guard, load: async () => { if (broken) throw new Error("rules cannot be read"); return { default: implement(guard, () => ({ guard: { sees: () => true, may: ({ by, operation: { id: name }, changes }) => {
    asked.push(`${name}:${changes?.length ?? "?"}`);
    if (by.person !== "ada" && changes?.some(change => change.in === "tasks" && "title" in change.set)) throw new Refusal("forbidden", "only Ada names tasks");
    return { yes: true };
  } } })) }; } }]);
  const ben = orbit.as({ person: "ben" }, "window");
  const { out: { id }, act } = await world.finish(orbit.me.call(createTask, { title: "Hers" }));
  await world.finish(ben.call(changeTask, { id, status: "doing" }));
  await rejects(world.finish(ben.call(changeTask, { id, title: "His" })), reason("forbidden"));
  await rejects(world.finish(ben.call(postComment, { on: "x", text: "y" }).then(({ out }) => ben.call(commentToTask, out))), reason("forbidden"), "also inside another operation");
  await world.finish(orbit.me.call(changeTask, { id, title: "Second name" }));
  strictEqual(orbit.store.table(tasks).get(id)?.title, "Second name");
  ok(asked.includes("tasks.change:1") && act);

  broken = true;
  const other = await start(10, [{ of: guard, load: async () => { throw new Error("rules cannot be read"); } }]);
  await rejects(other.world.finish(other.orbit.me.call(createTask, { title: "x" })), reason("forbidden"));
  await other.world.finish(other.orbit.me.call(switchModule, { module: "access", on: false, for: "person" }, { press: other.orbit.press() }));
  await other.world.finish(other.orbit.still());
  await other.world.finish(other.orbit.me.call(createTask, { title: "x" }));
});

test("a setting is checked by its declaration, travels as a record and has a normal value", async () => {
  const { world, orbit } = await start(11), end = new AbortController(), stay = orbit.stay(orbit.me, end.signal);
  const { out: { id } } = await world.finish(orbit.me.call(createTask, { title: "Finished" }));
  await world.finish(orbit.me.call(changeTask, { id, status: "done" }));
  await rejects(world.finish(orbit.me.call(updateSettings, { set: { "tasks.showDone": "maybe" }, for: "person" })), reason("invalid"));
  strictEqual(stay.setting(showDone), "no");
  await world.finish(orbit.me.call(updateSettings, { set: { "tasks.showDone": "yes" }, for: "person" }));
  strictEqual(stay.setting(showDone), "yes");
  end.abort();
  deepStrictEqual((await world.finish(orbit.me.call(findTasks, { words: "FIN" }))).out, { found: [id] });
});

test("a competing deletion during a chunked creation undo retries before staging stale deletes", { tags: ["ops.undo"] }, async t => {
  const name = { en: "Batch", zh: "批量" };
  const rows = collection({ id: "batch.rows", feature: "batch.edit", key: { key: key("row") }, fields: { title: text(40) } });
  const edit = operation({ id: "batch.edit", feature: "batch.edit", does: "write", agent: "may", name, what: name,
    input: shape({ count: whole(1, 300) }), writes: [writes(rows, { create: true })], says: () => "batch" });
  const batch = contract({ id: "batch", name, collections: [rows], operations: { edit } });
  const module: Module = { of: batch, load: async () => ({ default: implement(batch, () => ({ operations: {
    edit(tx, { count }) {
      for (let i = 0; i < count; i++) tx.create(rows, { title: "First" }, { key: `row:${i}` });
    },
  } })) }) };
  const { world, orbit } = await start(116, [module]);
  const created = await world.finish(orbit.me.call(edit, { count: 300 }));
  const table = orbit.store.table(rows), lastChanges = table.lastChanges.bind(table);
  strictEqual(orbit.me.get(rows, "row:0")?.title, "First");
  let checks = 0, removed = false;
  t.mock.method(table, "lastChanges", (id: string) => {
    if (id === "row:0") checks++;
    return lastChanges(id);
  });
  t.mock.method(orbit.work, "breathe", async () => {
    if (checks < 2 || removed) return;
    removed = true;
    await orbit.store.commit({ by: orbit.me.by, op: "batch.remove", via: "window", do: [table.change("row:0", { [GONE]: true })] });
  });
  const { out } = await world.finish(orbit.me.call(undo, { act: created.act! }));
  strictEqual(removed, true);
  strictEqual(orbit.me.get(rows, "row:0"), undefined);
  strictEqual(out.undone, 0);
  strictEqual(out.kept.length, 300);
  strictEqual(orbit.me.get(rows, "row:299")?.title, "First");
});

test("undo of a 10,000-change update act completes in one act, reports kept records, and can be undone again in one step", { tags: ["ops.undo"] }, async () => {
  const title = text(100);
  let validating: (() => void) | undefined;
  const rows = collection({ id: "bulk.rows", feature: "bulk.edit", key: { key: key("row") }, fields: {
    title: { ...title, ...checked(title.json, (value, path) => {
      if (value === "v0") validating?.();
      return title.check(value, path);
    }) },
  } });
  const name = { en: "Bulk", zh: "批量" };
  const bulkCreate = operation({ id: "bulk.create", feature: "bulk.edit", does: "write", agent: "may", name, what: name, input: shape({ count: whole(1, 20_000) }), writes: [writes(rows, { create: true })], says: () => "create" });
  const bulkUpdate = operation({ id: "bulk.update", feature: "bulk.edit", does: "write", agent: "may", name, what: name, input: shape({ count: whole(1, 20_000), title: text(100) }), writes: [writes(rows, { fields: ["title"] })], says: () => "update" });
  const editOne = operation({ id: "bulk.one", feature: "bulk.edit", does: "write", agent: "may", name, what: name, input: shape({ id: key("row"), title: text(100) }), writes: [writes(rows, { fields: ["title"] })], says: () => "one" });
  const bulkContract = contract({ id: "bulk", name, collections: [rows], operations: { bulkCreate, bulkUpdate, editOne } });
  const bulkMod: Module = {
    of: bulkContract,
    load: async () => ({
      default: implement(bulkContract, () => ({
        operations: {
          bulkCreate(tx, { count }) { for (let i = 0; i < count; i++) tx.create(rows, { title: "v0" }, { key: `row:${i}` }); },
          bulkUpdate(tx, { count, title }) { for (let i = 0; i < count; i++) tx.change(rows, `row:${i}`, { title }); },
          editOne(tx, { id, title }) { tx.change(rows, id, { title }); },
        },
      })),
    }),
  };
  const { world, mac, orbit } = await start(74, [bulkMod]);
  mac.disk.slow = mac.local.slow = 0;
  await world.finish(orbit.me.call(bulkCreate, { count: 10_000 }));
  const updated = await world.finish(orbit.me.call(bulkUpdate, { count: 10_000, title: "v1" }));
  let checks = 0, delay = Infinity, rival: PromiseLike<unknown> | undefined;
  validating = () => {
    if (!checks) {
      const began = world.now;
      world.later(1, () => {
        delay = world.now - began;
        validating = undefined;
        rival = orbit.me.call(editOne, { id: "row:0", title: "v2" });
      });
    }
    if (++checks % 20 === 0) world.now++;
  };
  const undone = await world.finish(orbit.me.call(undo, { act: updated.act! }));
  ok(delay <= 100, `the window waited ${delay} ms during undo`);
  ok(rival);
  await world.finish(rival);
  strictEqual(undone.out.undone, 9_999);
  deepStrictEqual(undone.out.kept, ["bulk.rows/row:0/title"]);
  strictEqual(orbit.me.get(rows, "row:5000")?.title, "v0");
  strictEqual(orbit.me.get(rows, "row:0")?.title, "v2");
  strictEqual(orbit.me.get(rows, "row:9999")?.title, "v0");
  const history = await world.finish(collect(orbit));
  const undoActs = history.filter(a => a.undoes === updated.act);
  strictEqual(undoActs.length, 1);
  strictEqual(undoActs[0]!.do.length, 9_999);
  const redone = await world.finish(orbit.me.call(undo, { act: undone.act! }));
  strictEqual(redone.out.undone, 9_999);
  deepStrictEqual(redone.out.kept, []);
  strictEqual(orbit.me.get(rows, "row:5000")?.title, "v1");
  strictEqual(orbit.me.get(rows, "row:0")?.title, "v2");
  strictEqual(orbit.me.get(rows, "row:9999")?.title, "v1");
});

test("undo pressed twice walks back through prior undo acts on fields and restored creations, while keeping rivals intact", { tags: ["ops.undo"] }, async () => {
  const { world, orbit } = await start(111), { me } = orbit, say = <T>(work: PromiseLike<T>): Promise<T> => world.finish(work);
  const { out: { id } } = await say(me.call(createTask, { title: "One." }));
  const second = await say(me.call(changeTask, { id, title: "Two." }));
  const third = await say(me.call(changeTask, { id, title: "Three." }));
  const fourth = await say(me.call(changeTask, { id, title: "Four." }));

  const u4 = await say(me.call(undo, { act: fourth.act! }));
  deepStrictEqual([orbit.store.table(tasks).get(id)?.title, u4.out], ["Three.", { undone: 1, kept: [] }]);
  const u3 = await say(me.call(undo, { act: third.act! }));
  deepStrictEqual([orbit.store.table(tasks).get(id)?.title, u3.out], ["Two.", { undone: 1, kept: [] }]);
  const u2 = await say(me.call(undo, { act: second.act! }));
  deepStrictEqual([orbit.store.table(tasks).get(id)?.title, u2.out], ["One.", { undone: 1, kept: [] }]);

  const redo2 = await say(me.call(undo, { act: u2.act! }));
  deepStrictEqual([orbit.store.table(tasks).get(id)?.title, redo2.out], ["Two.", { undone: 1, kept: [] }]);
  const backAgain = await say(me.call(undo, { act: second.act! }));
  deepStrictEqual([orbit.store.table(tasks).get(id)?.title, backAgain.out], ["One.", { undone: 1, kept: [] }]);

  const created1 = await say(me.call(createTask, { title: "Fresh" }));
  const del1 = await say(me.call(deleteTask, { id: created1.out.id }, { expect: me.get(tasks, created1.out.id)!.$.revision }));
  await say(me.call(undo, { act: del1.act! }));
  strictEqual(orbit.store.table(tasks).get(created1.out.id)?.title, "Fresh");
  const undoCreateAfterDel = await say(me.call(undo, { act: created1.act! }));
  deepStrictEqual([orbit.store.table(tasks).get(created1.out.id), undoCreateAfterDel.out], [undefined, { undone: 1, kept: [] }]);

  const created2 = await say(me.call(createTask, { title: "Draft" }));
  const edit2 = await say(me.call(changeTask, { id: created2.out.id, title: "Edited", due: "2027-06-01" }));
  await say(me.call(undo, { act: edit2.act! }));
  const undoCreateAfterEdit = await say(me.call(undo, { act: created2.act! }));
  deepStrictEqual([orbit.store.table(tasks).get(created2.out.id), undoCreateAfterEdit.out], [undefined, { undone: 1, kept: [] }]);

  const created3 = await say(me.call(createTask, { title: "Safe", body: "Keep" }));
  const editTitle = await say(me.call(changeTask, { id: created3.out.id, title: "Tmp" }));
  await say(me.call(changeTask, { id: created3.out.id, body: "Changed" }));
  await say(me.call(undo, { act: editTitle.act! }));
  const keptCreate = await say(me.call(undo, { act: created3.act! }));
  strictEqual(keptCreate.out.undone, 0);
  strictEqual((await say(orbit.store.archive.text(tasks, created3.out.id, "body"))).text, "Changed");

  const world2 = new World(112), hub = new Hub(world2);
  const a = new Device(world2, modules, "ada"), b = new Device(world2, modules, "ben");
  const syncAll = async () => {
    for (const dev of [a, b, a, b]) {
      await world2.finish(hub.meet(dev, "sync"));
      await world2.finish(dev.orbit.still());
    }
  };
  const oa = await a.open(), ob = await b.open();
  const base = await world2.finish(oa.me.call(createTask, { title: "Start" }));
  await syncAll();
  const stepA = await world2.finish(oa.me.call(changeTask, { id: base.out.id, title: "Ada-1" }));
  const stepA2 = await world2.finish(oa.me.call(changeTask, { id: base.out.id, title: "Ada-2" }));
  await world2.finish(oa.me.call(undo, { act: stepA2.act! }));
  await world2.finish(ob.me.call(changeTask, { id: base.out.id, title: "Ben-rival" }));
  await syncAll();
  const rivalResult = await world2.finish(oa.me.call(undo, { act: stepA.act! }));
  deepStrictEqual(rivalResult.out, { undone: 0, kept: [`tasks/${base.out.id}/title`] });
  await a.close(); await b.close();
});
