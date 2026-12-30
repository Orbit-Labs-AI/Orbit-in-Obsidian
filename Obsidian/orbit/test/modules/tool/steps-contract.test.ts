import assert from "node:assert/strict";
import { test } from "node:test";
import { getBlocks, keepIntent, patchNote, type NoteWritten } from "../../../src/contracts/docmodel.ts";
import { allowSteps, createApproval, declineSteps, plans, steps, toolModule, undoSteps, type Became, type Change, type Proposal, type Steps } from "../../../src/contracts/tool.ts";
import {
  agentEntry, agree, collection, contract, implement, key, maybe, operation, questions, shape, text, undo, writes, type AgentEntry, type Context, type Json, type Module,
} from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { add, count, deskModule, drive, fetchTitle, finish, hang, notes, rename, stamp, words } from "../../kernel/review/desk.ts";
import { DELTA, TEXT, deskWithRuns } from "../docmodel/desk.ts";

const part = modules.find(({ of }) => of === toolModule)!;
const own = collection({ id: "mine.notes", feature: "desk.notes", name: words("mine"), key: { note: key("mine") }, fields: { title: text(80), priority: text(12) }, shownAs: "title" });
const about = (verb: string) => ({ id: "mine." + verb, feature: "desk.notes" as const, name: words(verb), what: words(verb), does: "write" as const, agent: "may" as const, says: () => verb });
const save = operation({ ...about("save"), input: shape({ title: text(80) }), output: key("mine"), writes: [writes(own, { create: true })] });
const retitle = operation({ ...about("retitle"), input: shape({ note: key("mine"), title: text(80), priority: maybe(text(12)) }), output: shape({ old: text(80) }), writes: [writes(own, { fields: ["title", "priority"] })] });
const mine = contract({ id: "mine", name: words("mine"), collections: [own], operations: { save, retitle } });
const mineModule: Module = { of: mine, load: async () => ({ default: implement(mine, () => ({ operations: {
  save: (tx, { title }) => tx.create(own, { title, priority: "low" }, { private: true }),
  retitle: (tx, { note, title, priority }) => {
    const old = tx.need(own, note).title;
    tx.change(own, note, { title, ...priority && { priority } });
    return { old };
  },
} })) }) };
const host = contract({ id: "agent", name: words("test agent"), uses: [agentEntry] });

async function table(team = false, seed = 1) {
  let context!: Context;
  const world = new World(seed);
  const device = new Device(world, [deskModule, mineModule, part, drive(host, ctx => { context = ctx; return {}; })], "ada", { privacy: { tell() {} } });
  if (team) {
    const setup = device.setup.bind(device);
    device.setup = () => ({ ...setup(), workspace: { kind: "team", name: "Workshop" } });
  }
  const open = async (): Promise<Steps> => {
    const orbit = await device.open();
    for (const id of ["desk", "mine", "agent", "tool"]) await world.finish(orbit.part(id).start());
    const found = Promise.withResolvers<Steps>(), off = orbit.me.items(steps, ([item]) => { if (item) found.resolve(item.load()); });
    const entry = await world.finish(found.promise);
    off();
    return entry;
  };
  let entry = await open();
  const stop = new AbortController(), me = () => device.orbit.me;
  const actor = (bounds: Parameters<AgentEntry["open"]>[0]["bounds"] = () => ({ yes: true }), id = "alphaino") =>
    context.use(agentEntry).open({ from: me(), answer: { at: "own-chat" }, agent: { id, session: "run:here" }, signal: new AbortController().signal, bounds });
  let run = actor();
  const propose = (changes: readonly Change[], more: Partial<Proposal> = {}, signal = stop.signal) => entry.run({ run, key: "call", on: "request:one", steps: changes, ...more }, signal);
  const pass = (ms = 500) => world.run(world.now + ms);
  const rows = () => [...me().all(plans)];
  const press = async (plan = rows().find(row => row.state === "waits")) => {
    assert.ok(plan?.question, "nothing asks: " + JSON.stringify(rows().map(row => [row.state, row.steps.map(one => one.why?.en ?? one.state)])));
    const asked = [plan.question, ...plan.steps.flatMap(one => one.question ? [one.question] : [])];
    const pressing = me().call(agree, { questions: asked }, { press: device.orbit.press() });
    await pass();
    return (await pressing).out.answers.map(one => one.status);
  };
  const make = async (title: string) => (await world.finish(me().call(add, { title }))).out.id;
  const titles = () => [...me().all(notes)].map(row => row.title).sort();
  const again = async () => { entry = await open(); run = actor(); };
  return { world, device, stop, me, actor, run: () => run, propose, pass, rows, press, make, titles, again, entry: () => context.use(agentEntry) };
}

const create = (title: Json): Change => ({ operation: add.id, input: { title } });
const states = ({ state, steps }: Became) => [state, ...steps.map(one => one.state)];
const settled = async (at: Awaited<ReturnType<typeof table>>, work: Promise<Became>) => {
  let result: Became | string | undefined;
  work.then(value => { result = value; }, (error: { code?: string }) => { result = "refused: " + (error.code ?? String(error)); });
  await at.pass();
  return () => result;
};

test("a partial undo from history still reports fields changed later", { tags: ["tool.changes", "alphaino.undo-run"] }, async () => {
  const at = await table(), { out: note } = await at.world.finish(at.me().call(save, { title: "Initial" }));
  at.entry().get(at.run(), own, note);
  const expect = [at.me().get(own, note)!.$.revision];
  const result = await at.world.finish(at.propose([
    { operation: retitle.id, input: { note, title: "Agent", priority: "high" }, expect },
  ]));
  assert.equal(result.state, "done");
  await at.world.finish(at.me().call(retitle, { note, title: "Edited later" }));
  const act = at.rows()[0]!.steps[0]!.act!;
  const partial = await at.world.finish(at.me().call(undo, { act }, { press: at.device.orbit.press() }));
  assert.equal(partial.out.undone, 1);
  assert.equal(partial.out.kept.length, 1);
  const all = await at.world.finish(at.me().call(undoSteps, { plan: result.plan }, { press: at.device.orbit.press() }));
  assert.equal(all.out.back, 0);
  assert.deepEqual(all.out.stayed.map(({ step, why }) => [step, why]), [[1, "changed"]]);
  const row = at.me().get(own, note)!;
  assert.deepEqual([row.title, row.priority], ["Edited later", "low"]);
});

test("changes of one answer to the same record are all made, in their order and with a receipt each, at once or under one press", { tags: ["tool.changes", "agent.approval"] }, async () => {
  for (const origin of [undefined, "link"] as const) {
    const at = await table(), id = await at.make("first"), expect = [at.me().get(notes, id)!.$.revision];
    const seen = await settled(at, at.propose([
      { operation: rename.id, input: { id, title: "renamed" }, expect }, { operation: count.id, input: { id }, expect }, { operation: finish.id, input: { id }, expect },
    ], origin && { origin }));
    if (origin) await at.press();
    const result = seen() as Became, row = at.me().get(notes, id)!;
    assert.deepEqual([states(result), result.steps.map(one => one.why)], [["done", "done", "done", "done"], [null, null, null]], origin ?? "at once");
    assert.deepEqual([row.title, row.count, row.status], ["renamed", 1, "done"]);
    assert.ok(at.rows()[0]!.steps.every(one => one.act));
  }
});

test("two edits of one answer in the same note are both made and each keeps its way back", { tags: ["tool.changes", "docmodel.patch"] }, async () => {
  const { one, run } = await deskWithRuns(undefined, [part]);
  const { speaker, stop } = run("alphaino", [getBlocks, patchNote, keepIntent]), view = await one.read({ file: DELTA });
  const block = (words: string) => view.blocks.find(block => block.text.includes(words))!.at;
  const got = Promise.withResolvers<Steps>(), off = one.orbit.me.items(steps, ([item]) => { if (item) got.resolve(item.load()); });
  const entry = await one.world.finish(got.promise);
  off();
  const edit = (find: string, text: string): Change => ({ operation: patchNote.id, input: { file: DELTA, since: view.version, edits: [{ do: "words", at: block(find), find, text }] } });
  const result = await one.world.finish(entry.run({ run: speaker, on: "request:one", key: "both", steps: [edit("120 million", "123 million"), edit("Nobody has paid", "Anna has paid")] }, stop.signal));
  assert.deepEqual([states(result), result.steps.map(one => one.why)], [["done", "done", "done"], [null, null]]);
  assert.ok(result.steps.every(one => (one.out as unknown as NoteWritten).back.length));
});

test("a change that needs an allowed one is made with it, or asked again; a press is never spent on a failure", { tags: ["agent.approval"] }, async () => {
  const at = await table();
  await at.world.finish(at.me().call(createApproval, { agent: "alphaino", rule: { kind: "ask", operation: add.id } }, { press: at.device.orbit.press() }));
  const seen = await settled(at, at.propose([create("parent"), create({ $step: 1, get: "id" })]));
  assert.deepEqual(at.rows()[0]!.asked, [1, 2]);
  assert.deepEqual(await at.press(), ["approved"]);
  if (!seen()) await at.press();
  await at.pass();
  assert.deepEqual([states(seen() as Became), (seen() as Became).steps.map(one => one.why)], [["done", "done", "done"], [null, null]]);
});

test("private and shared changes of one answer are both made: alone at once, in a team after one yes", { tags: ["agent.approval"] }, async () => {
  for (const team of [false, true]) {
    const at = await table(team), secret = await at.world.finish(at.me().call(save, { title: "salary" }));
    at.entry().get(at.run(), own, secret.out);
    assert.equal(at.entry().drew(at.run()), true);
    const seen = await settled(at, at.propose([
      { operation: retitle.id, input: { note: secret.out, title: "pay" }, expect: [at.me().get(own, secret.out)!.$.revision] }, create("shared"),
    ], { conversation: "chat:one" }));
    if (team) {
      assert.equal(seen(), undefined, JSON.stringify(seen()));
      assert.deepEqual(at.rows()[0]!.steps.map(one => one.because), [[], ["private"]]);
      assert.deepEqual(at.titles(), []);
      await at.press();
    }
    assert.deepEqual(typeof seen() === "string" ? seen() : states(seen() as Became), ["done", "done", "done"], team ? "team" : "alone");
  }
});

test("what a private record gives back never reaches a shared one without a yes, in the same call or the next", { tags: ["agent.approval"] }, async () => {
  for (const together of [true, false]) {
    const at = await table(true), secret = await at.world.finish(at.me().call(save, { title: "salary" }));
    const change: Change = { operation: retitle.id, input: { note: secret.out, title: "pay" }, expect: [at.me().get(own, secret.out)!.$.revision] };
    if (together) await settled(at, at.propose([change, create({ $step: 1, get: "old" })], { conversation: "chat:one" }));
    else {
      const first = await at.world.finish(at.propose([change], { conversation: "chat:one" }));
      assert.deepEqual(first.steps[0]!.out, { old: "salary" });
      await settled(at, at.propose([create("salary")], { key: "next", conversation: "chat:one" }));
    }
    assert.deepEqual(at.titles(), [], together ? "same call" : "next call");
  }
});

test("Stop at any moment leaves a record that says what really happened, with the receipt of what was made", { tags: ["tool.changes", "docmodel.patch"] }, async () => {
  const kinds = new Set<string>();
  for (let quarter = 0; quarter < 160; quarter++) {
    const at = await table(false, 3);
    at.device.disk.slow = at.device.local.slow = 4;
    at.propose([create("one"), create("two"), create("three")]).catch(() => undefined);
    at.world.later(quarter / 2, () => at.stop.abort());
    await at.world.run();
    const row = at.rows()[0], made = at.titles();
    for (const [n, title] of ["one", "two", "three"].entries()) {
      const one = row?.steps[n];
      assert.equal(one?.state === "done" && !!one.act, made.includes(title), title + " after " + quarter);
    }
    kinds.add((row?.state ?? "none") + made.length);
  }
  assert.ok(["stopped0", "stopped1", "stopped2"].every(kind => kinds.has(kind)), [...kinds].join());
  const lost = new Map<string, number>();
  for (let half = 0; half < 60; half++) {
    const { one, run } = await deskWithRuns(undefined, [part]), stop = new AbortController();
    const { speaker } = run("alphaino", [getBlocks, patchNote, keepIntent]), view = await one.read({ file: DELTA });
    const at = view.blocks.find(block => block.text.includes("120 million"))!.at;
    const got = Promise.withResolvers<Steps>(), off = one.orbit.me.items(steps, ([item]) => { if (item) got.resolve(item.load()); });
    const entry = await one.world.finish(got.promise);
    off();
    one.disk.slow = one.local.slow = 2;
    entry.run({ run: speaker, on: "request:one", key: "edit", steps: [{ operation: patchNote.id, input: { file: DELTA, since: view.version, edits: [{ do: "words", at, find: "120 million", text: "123 million" }] } }] }, stop.signal).catch(() => undefined);
    one.world.later(half / 2, () => stop.abort());
    await one.world.run();
    const step = [...one.orbit.me.all(plans)][0]?.steps[0], changed = one.pages.files.get(DELTA) !== TEXT;
    if (changed && !(step?.out as unknown as NoteWritten | null)?.back.length) lost.set(step?.state ?? "no record", (lost.get(step?.state ?? "no record") ?? 0) + 1);
  }
  assert.deepEqual([...lost], [], "the note was changed and nothing can take it back");
});

test("a press covers only its own plan and rights, and what fails under it ends the plan with a reason", { tags: ["agent.approval"] }, async () => {
  const at = await table(), id = await at.make("first");
  let allowed = true;
  const bounded = at.actor(({ operation }) => operation !== stamp || allowed ? { yes: true } : { yes: false, code: "not-allowed", says: words("withdrawn") });
  const one = await settled(at, at.propose([{ operation: stamp.id, input: { id } }, create("after")], { run: bounded, key: "one" }));
  const two = await settled(at, at.propose([create("linked")], { origin: "link", key: "two" }));
  const [first, second] = [at.rows().find(row => row.steps.length === 2)!, at.rows().find(row => row.steps.length === 1)!];
  assert.deepEqual([first.state, second.state, at.titles()], ["waits", "waits", ["after", "first"]]);
  const forged = at.run().call(agree, { questions: [second.question!] }), direct = at.run().call(allowSteps, { plan: second.plan, steps: [1], of: "x" }, { key: "x" });
  for (const attempt of [forged, direct]) {
    const refused = assert.rejects(Promise.resolve(attempt));
    await at.pass();
    await refused;
  }
  allowed = false;
  await at.press(first);
  assert.ok(!at.me().get(notes, id)!.at);
  assert.deepEqual([states(one() as Became), two()], [["stopped", "failed", "done"], undefined]);
  await at.world.finish(at.me().call(declineSteps, { plan: second.plan }, { press: at.device.orbit.press() }));
  assert.deepEqual([states(two() as Became), at.titles()], [["declined", "next"], ["after", "first"]]);
  hang.look = async () => { throw new Error("the disk is gone"); };
  try {
    const expect = [at.me().get(notes, id)!.$.revision];
    const broken = await settled(at, at.propose([create("before"), { operation: fetchTitle.id, input: { id }, expect }, create("later")], { key: "three" }));
    assert.equal(broken(), "refused: failed");
    assert.deepEqual(at.titles(), ["after", "first"]);
    assert.ok(at.rows().every(row => row.state !== "working"));
  } finally { hang.look = undefined; }
});

for (const how of ["power", "killed"] as const) test(`a ${how} cut after the press makes nothing twice, asks nothing again and answers the repeated call`, { tags: ["tool.changes", "agent.approval"] }, async () => {
  const seen = new Set<string>();
  for (let left = 0; left < 140; left++) {
    const at = await table(), id = await at.make("first"), more = { origin: "link" as const };
    const changes: Change[] = [{ operation: add.id, input: { title: "one", count: 3 } }, { operation: stamp.id, input: { id } }, { operation: add.id, input: { count: 4, title: "two" } }];
    const work = at.propose(changes, more);
    work.catch(() => undefined);
    await at.pass();
    at.device.fuse.left = left;
    const plan = at.rows()[0]!, asked = [plan.question!, ...plan.steps.flatMap(one => one.question ? [one.question] : [])];
    at.me().call(agree, { questions: asked }, { press: at.device.orbit.press() }).then(() => undefined, () => undefined);
    await at.pass();
    const whole = !at.device.fuse.dead;
    at.device.cut(how);
    await at.again();
    await at.pass();
    const row = at.rows()[0]!, made = at.titles().filter(title => title !== "first");
    assert.deepEqual(made, ["one", "two"].slice(0, made.length), "after " + left);
    assert.deepEqual(row.steps.map(one => one.state === "done"), [made.length > 0, !!at.me().get(notes, id)!.at, made.length > 1], "after " + left + " " + JSON.stringify(row.steps.map(one => one.state)));
    assert.ok(row.steps.every(one => one.state !== "done" || one.act), "a receipt is missing after " + left);
    assert.ok(row.state !== "working" && row.state !== "waits");
    assert.equal([...at.me().all(questions)].length, 0, "a question is left after " + left);
    const replay = await at.world.finish(at.propose(changes, more, new AbortController().signal));
    assert.deepEqual(states(replay), [row.state, ...row.steps.map(one => one.state)]);
    assert.deepEqual(at.titles().filter(title => title !== "first"), made);
    seen.add(row.state + made.length);
    if (whole) { assert.ok(seen.size >= 3, [...seen].join()); return; }
  }
  assert.fail("the walk did not finish");
});
