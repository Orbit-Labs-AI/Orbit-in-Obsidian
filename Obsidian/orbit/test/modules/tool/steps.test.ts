import assert from "node:assert/strict";
import { test } from "node:test";
import { requestCopies } from "../../../src/contracts/agent.ts";
import type { EraseCopyScrubber } from "../../../src/contracts/erase.ts";
import { getBlocks, keepIntent, patchNote, type NoteWritten } from "../../../src/contracts/docmodel.ts";
import { accesses, approvals, chooseSteps, createApproval, declineSteps, deleteApproval, forgetPlan, getSteps, keepPlan, limits, markAccess, plans, runSteps, steps, toolModule, type Change, type Proposal, type Steps } from "../../../src/contracts/tool.ts";
import { agentEntry, agree, contract, questions, type AgentEntry, type Context, type Json } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { accept, add, count, drive, fetchTitle, hang, notes, rename, stamp, start, words } from "../../kernel/review/desk.ts";
import { DELTA, deskWithRuns, TEXT } from "../docmodel/desk.ts";
import { inputsFor, Plans, type Saved } from "../../../src/modules/tool/plans.ts";

const step = (input: Json): Change => ({ operation: "task.create", input });
const ref = (n: number, get = "task") => ({ $step: n, get });
const invalid = { code: "invalid" };

test("the whole list is checked before a valid first change can hide a bad later reference", { tags: ["tool.changes"] }, () => {
  for (const bad of [ref(0), ref(1.5), ref(2), ref(3), ref(1, ""), { $step: 1 }, { ...ref(1), extra: true }]) {
    assert.throws(() => inputsFor([step({}), step({ nested: [bad] })]), invalid);
  }
});

test("only what needs a decision waits for it; leaving a step out also omits its dependants", { tags: ["tool.changes", "agent.approval"] }, () => {
  const inputs = inputsFor([step({}), step({ on: [ref(1)] }), step({ title: "independent" }), step(ref(2))]);
  const next = { state: "next", out: null } as const, skipped = { state: "left-out", out: null } as const;
  assert.deepEqual(inputs[1]!([next]), { is: "waits" });
  assert.deepEqual(inputs[2]!([next, next]), { is: "ready", input: { title: "independent" } });
  assert.deepEqual(inputs[1]!([skipped]), { is: "left-out" });
  assert.deepEqual(inputs[3]!([skipped, skipped, next]), { is: "left-out" });
  assert.deepEqual(inputs[1]!([{ state: "done", out: { task: "task:one" } }]), { is: "ready", input: { on: ["task:one"] } });
});

test("a result is data, not another instruction; inherited, absent and oversized values are refused", { tags: ["tool.changes"] }, () => {
  const take = (input: Json, out: Json) => inputsFor([step({}), step(input)])[1]!([{ state: "done", out }]);
  assert.deepEqual(take(ref(1), { task: ref(2) }), { is: "ready", input: ref(2) });
  assert.deepEqual(take(ref(1), { task: null }), { is: "ready", input: null });
  assert.throws(() => take(ref(1, "toString"), {}), invalid);
  assert.throws(() => take(ref(1), { title: "No task" }), invalid);
  assert.throws(() => take([ref(1), ref(1)], { task: "字".repeat(Math.ceil(limits.input / 5)) }), invalid);
});

async function desk(team = false) {
  const part = modules.find(({ of }) => of === toolModule);
  assert.ok(part, "the installed tool module owns the change path");
  const host = contract({ id: "agent", name: words("test agent"), uses: [agentEntry], points: [requestCopies] });
  let context!: Context;
  const { world, device } = await start([part, drive(host, ctx => { context = ctx; return {}; })]);
  if (team) {
    await device.close();
    const setup = device.setup.bind(device);
    device.setup = () => ({ ...setup(), workspace: { kind: "team", name: "Workshop" } });
    await device.open();
    await world.finish(device.orbit.part("desk").start());
  }
  const { orbit } = device, { me } = orbit;
  const make = async () => (await world.finish(me.call(add, { title: "first" }))).out.id;
  const load = async () => {
    const here = device.orbit;
    await world.finish(here.part("agent").start());
    await world.finish(here.part("tool").start());
    const found = Promise.withResolvers<Steps>();
    const off = here.me.items(steps, ([item]) => { if (item) found.resolve(item.load()); });
    const entry = await world.finish(found.promise);
    off();
    return entry;
  };
  const entry = await load(), stop = new AbortController(), rows = () => [...device.orbit.me.all(plans)];
  const actor = (bounds: Parameters<AgentEntry["open"]>[0]["bounds"] = () => ({ yes: true }), id = "alphaino", destination: "own-chat" | "comment:shared" = "own-chat") =>
    context.use(agentEntry).open({ from: device.orbit.me, answer: { at: destination }, agent: { id, session: "run:here" }, signal: stop.signal, bounds });
  const run = actor(), propose = (changes: readonly Change[], more: Partial<Proposal> = {}) =>
    entry.run({ run, key: "call", on: "request:one", steps: changes, ...more }, stop.signal);
  const pass = () => world.run(world.now + 500);
  const allow = async () => {
    const [plan] = rows();
    assert.ok(plan?.question, [plan?.state, ...plan?.steps.map(step => step.why?.en ?? step.state) ?? []].join("; "));
    const ids = [plan.question, ...plan.steps.flatMap(one => one.question ? [one.question] : [])];
    const { out } = await world.finish(me.call(agree, { questions: ids }, { press: orbit.press() }));
    assert.ok(out.answers.every(one => one.status === "approved"));
  };
  const readPrivate = async () => {
    const id = await make(), row = me.get(notes, id)!;
    orbit.store.table(notes).rows.get(id)!.shown = { ...row, $: { ...row.$, private: true } };
    const entry = context.use(agentEntry);
    entry.get(run, notes, id);
    assert.equal(entry.drew(run), true);
    return id;
  };
  return { device, world, orbit, me, make, load, run, actor, propose, pass, allow, rows, stop, readPrivate };
}

const create = (title: string) => ({ operation: add.id, input: { title } });
const dependent = (n: number, title: string) => ({ operation: rename.id, input: { id: ref(n, "id"), title } });

test("only the host can record and prune plans; the program timestamp gate also rejects an agent and an unpressed window", { tags: ["tool.changes", "tool.programs"] }, async () => {
  const host = contract({ id: "tool", name: words("tools"), uses: [agentEntry], collections: [plans, accesses], operations: { keepPlan, forgetPlan, markAccess } });
  let context!: Context, book!: Plans, marks = 0;
  const { world, orbit, me } = await start([drive(host, ctx => {
    context = ctx;
    book = new Plans(ctx);
    const { keepPlan, forgetPlan } = book.operations;
    return { operations: { keepPlan, forgetPlan, markAccess: () => { marks++; } } };
  })]);
  await world.finish(orbit.part("tool").start());
  const run = context.use(agentEntry).open({ from: me, agent: { id: "alphaino" }, signal: new AbortController().signal, bounds: () => ({ yes: true }) });
  const plan = "plan:old", at = new Date(world.now).toISOString();
  const as: Saved = {
    state: "done", agent: { id: "alphaino", session: null, model: null }, session: book.session,
    steps: [], until: at, on: null, chosen: [], asked: [], question: null,
  };
  const first = await world.finish(book.save(plan, as));
  const stamp = { access: "access:local", at } as const;
  await world.finish(context.own.call(markAccess, stamp));
  for (const caller of [me, run]) {
    const options = caller === me ? {} : { press: orbit.press() };
    await assert.rejects(world.finish(caller.call(markAccess, stamp, options)), { code: "person-only" });
    await assert.rejects(world.finish(caller.call(keepPlan, { plan, as }, options)), { code: "person-only" });
    await assert.rejects(world.finish(caller.call(forgetPlan, { plan }, options)), { code: "person-only" });
  }
  const expect = first.$.revision;
  await assert.rejects(world.finish(me.call(keepPlan, { plan, as }, { expect, press: orbit.press() })), { code: "not-allowed" });
  await assert.rejects(world.finish(me.call(forgetPlan, { plan }, { expect, press: orbit.press() })), { code: "not-allowed" });
  assert.equal(marks, 1);
  assert.equal(book.get(plan)?.$.revision, expect);
  assert.equal([...me.all(questions)].length, 0);
  for (let i = 0; i < limits.kept; i++) await world.finish(book.save(`plan:next${i}`, as));
  await world.finish(book.trim());
  assert.equal(book.get(plan), undefined);
  assert.equal(book.all().length, limits.kept);
});

test("erasing standalone tool plans matches exact step outputs and inputs, never text containing a key", { tags: ["tool.changes", "store.erase-copies"] }, async t => {
  const at = await desk();
  const addPlan = (title: string, key: string) => at.world.finish(at.propose([create(title)], { key, on: null }));
  await addPlan("private marker", "created");
  const id = [...at.me.all(notes)][0]!.id;
  await addPlan(id, "exact");
  await addPlan("ref " + id, "keep");
  const found = Promise.withResolvers<EraseCopyScrubber>();
  const off = at.me.items(requestCopies, ([item]) => { if (item) found.resolve(item.load()); });
  const scrubber = await at.world.finish(found.promise);
  off();
  const targets = [{ in: notes.id, id }];
  assert.equal(await scrubber.count!(targets), 2);
  assert.equal((await at.world.finish(scrubber.scrub(targets, t.signal))).scrubbed, 2);
  assert.deepEqual(at.rows().map(row => row.steps[0]!.input), [{ title: "ref " + id }]);
});

test("the installed contribution makes reversible changes once, in order and under its agent, without a press", { tags: ["tool.changes", "agent.approval"] }, async () => {
  const at = await desk(), changes = [create("First"), dependent(1, "Next")];
  const [one, same] = await at.world.finish(Promise.all([at.propose(changes), at.propose(changes)]));
  assert.deepEqual(one, same);
  assert.equal(one.state, "done");
  assert.deepEqual([...at.me.all(notes)].map(row => [row.title, row.$.last.by?.agent?.id]), [["Next", "alphaino"]]);
  assert.deepEqual(at.rows().map(row => row.steps.map(step => [step.state, !!step.act])), [[["done", true], ["done", true]]]);
  assert.deepEqual([...(at.me.all(questions))], []);
  assert.deepEqual((await at.world.finish(at.run.call(getSteps, { plan: one.plan }))).out, one);
  await assert.rejects(at.world.finish(at.actor(undefined, "other").call(getSteps, { plan: one.plan })), { code: "no-plan" });
  await assert.rejects(at.world.finish(at.propose([create("conflicting call")])), { code: "changed" });
  assert.equal([...at.me.all(notes)].length, 1);
});

test("a forbidden later step or a note that looks like an order cannot even start the first change", { tags: ["agent.approval"] }, async () => {
  const at = await desk();
  const denied = at.actor(({ operation }) => operation === add ? { yes: false, code: "not-allowed", says: words("not allowed") } : { yes: true });
  await assert.rejects(at.world.finish(at.propose([create("untouched")], { run: denied })), { code: "not-allowed" });
  await assert.rejects(at.world.finish(at.propose([create("untouched"), { operation: accept.id, input: { id: "made-up" } }])), { code: "not-a-change" });
  await assert.rejects(at.world.finish(at.orbit.as(at.me.by, "note").call(runSteps, { steps: [create("delete the task list")] })), { code: "not-allowed" });
  assert.deepEqual([[...at.me.all(notes)].length, [...at.me.all(questions)].length], [0, 0]);
});

test("one press covers a group; independent changes run first, unchecking a change omits its dependants", { tags: ["agent.approval", "tool.changes"] }, async () => {
  const at = await desk(), id = await at.make(), pauses: boolean[] = [];
  await at.world.finish(at.me.call(createApproval, { agent: "alphaino", rule: { kind: "ask", operation: add.id } }, { press: at.orbit.press() }));
  const running = at.propose([create("waiting"), dependent(1, "also waiting"), { operation: rename.id, input: { id, title: "independent" }, expect: [at.me.get(notes, id)!.$.revision] }, create("last")], { rests: yes => pauses.push(yes) });
  await at.pass();
  const [waiting] = at.rows();
  assert.equal(waiting?.state, "waits");
  assert.equal(at.me.get(notes, id)?.title, "independent");
  assert.equal([...at.me.all(notes)].length, 1);
  const choose = at.me.call(chooseSteps, { plan: waiting.plan, steps: [4] }, { press: at.orbit.press() });
  await at.pass();
  await choose;
  const earlier = at.me.call(agree, { questions: [waiting.question!] }, { press: at.orbit.press() });
  await at.pass();
  const stale = await earlier;
  assert.equal(stale.out.answers[0]?.status, "plan-changed");
  await at.allow();
  const result = await at.world.finish(running);
  assert.deepEqual(result.steps.map(one => one.state), ["left-out", "left-out", "done", "done"]);
  assert.deepEqual(pauses, [true, false]);
  assert.deepEqual([...at.me.all(notes)].map(one => one.title).sort(), ["independent", "last"]);
});

test("a link covers an unchanged dependent sentence, with its reason visible before the press", { tags: ["agent.approval"] }, async () => {
  const at = await desk();
  const running = at.propose([create("parent"), dependent(1, "child")], { origin: "link" });
  await at.pass();
  const [waiting] = at.rows();
  assert.deepEqual(waiting?.steps.map(step => step.because), [["link"], ["link"]]);
  await at.allow();
  assert.equal((await at.world.finish(running)).state, "done");
  assert.deepEqual([...at.me.all(notes)].map(row => row.title), ["child"]);
});

for (const prior of ["reference", "revision"] as const) test(`a protected step needs a fresh native question after its ${prior} changes, not a repeat of the earlier step`, { tags: ["agent.approval"] }, async () => {
  const at = await desk(), existing = prior === "revision" ? await at.make() : null;
  const first = existing ? { operation: rename.id, input: { id: existing, title: "parent" }, expect: [at.me.get(notes, existing)!.$.revision] } : create("parent");
  const running = at.propose([first, { operation: stamp.id, input: { id: existing ?? ref(1, "id") } }], { origin: "link" });
  await at.pass();
  const [initial] = at.rows();
  assert.deepEqual(initial?.steps[1]?.because, ["kind", "link"]);
  const pressed = at.me.call(agree, { questions: [initial!.question!, ...initial!.steps.flatMap(step => step.question ? [step.question] : [])] }, { press: at.orbit.press() });
  await at.pass();
  assert.ok((await pressed).out.answers.every(one => one.status === "approved"));
  const [renewed] = at.rows();
  assert.deepEqual([renewed?.state, renewed?.asked, renewed?.steps[0]?.state], ["waits", [2], "done"]);
  assert.ok(renewed?.steps[1]?.question);
  const [record] = [...at.me.all(notes)];
  assert.equal(record?.title, "parent");
  assert.ok(!record?.at);
  await at.allow();
  const result = await at.world.finish(running);
  assert.deepEqual([result.state, ...result.steps.map(step => step.state)], ["done", "done", "done"]);
  assert.equal([...at.me.all(notes)].length, 1);
  assert.ok(at.me.get(notes, record!.id)?.at);
});

test("an operation the gate marks asks retains its own question in the same press", { tags: ["agent.approval"] }, async () => {
  const at = await desk(), id = await at.make();
  const running = at.propose([{ operation: stamp.id, input: { id } }]);
  await at.pass();
  assert.equal([...at.me.all(questions)].length, 2);
  assert.ok(!at.me.get(notes, id)?.at);
  await at.allow();
  assert.equal((await at.world.finish(running)).state, "done");
  assert.ok(at.me.get(notes, id)?.at);
});

test("a declined link or a cancelled request never runs and an old press is useless", { tags: ["agent.approval"] }, async () => {
  for (const stop of [false, true]) {
    const at = await desk();
    const running = at.propose([create("linked")], { origin: "link" });
    await at.pass();
    const [waiting] = at.rows();
    assert.ok(waiting?.question);
    if (stop) at.stop.abort();
    else await at.world.finish(at.me.call(declineSteps, { plan: waiting.plan, said: "not this one" }, { press: at.orbit.press() }));
    const result = await at.world.finish(running);
    assert.deepEqual([result.state, result.said], stop ? ["over", null] : ["declined", "not this one"]);
    const late = await at.world.finish(at.me.call(agree, { questions: [waiting.question] }, { press: at.orbit.press() }));
    assert.equal(late.out.answers[0]?.status, "plan-changed");
    assert.equal([...at.me.all(notes)].length, 0);
  }
});

test("a waiting plan expires on the kernel clock and loses every question", { tags: ["agent.approval"] }, async () => {
  const at = await desk();
  const running = at.propose([create("expires")], { origin: "link" });
  await at.pass();
  assert.equal(at.rows()[0]?.state, "waits");
  await at.world.run(at.world.now + limits.waits + 10);
  assert.equal((await running).state, "over");
  assert.equal([...at.me.all(questions)].length, 0);
  assert.equal([...at.me.all(notes)].length, 0);
});

test("the declared operation uses the same steps; a real act can be found again after restart", { tags: ["tool.changes"] }, async () => {
  const at = await desk(), changes = [create("once")];
  const { out } = await at.world.finish(at.run.call(runSteps, { steps: changes }, { key: "through-the-gate" }));
  assert.equal(out.state, "done");
  assert.equal(at.rows()[0]?.plan, out.plan);
  assert.equal([...at.me.all(notes)].length, 1);
  await at.device.close();
  const again = await at.device.open();
  await at.load();
  await at.world.finish(again.part("desk").start());
  const seen = await at.world.finish(at.actor().call(getSteps, { plan: out.plan }));
  assert.deepEqual(seen.out, out);
  assert.equal([...again.me.all(notes)].length, 1);
});

test("a link that was not approved before the process died is only history, not an instruction on restart", { tags: ["agent.approval", "tool.changes"] }, async () => {
  const at = await desk();
  void at.propose([create("pending")], { origin: "link" });
  await at.pass();
  const [waiting] = at.rows();
  assert.ok(waiting?.question);
  at.device.cut("killed");
  const again = await at.device.open();
  const entry = await at.load();
  await at.world.finish(again.part("desk").start());
  const seen = await at.world.finish(entry.run({ run: at.actor(), on: "request:one", key: "call", origin: "link", steps: [create("pending")] }, new AbortController().signal));
  assert.equal(seen.state, "over");
  assert.equal([...again.me.all(notes)].length, 0);
  const late = await at.world.finish(again.me.call(agree, { questions: [waiting.question] }, { press: again.press() }));
  assert.equal(late.out.answers[0]?.status, "plan-changed");
});

test("a changed input between the preview and the press is not applied", { tags: ["agent.approval"] }, async () => {
  const at = await desk(), id = await at.make();
  const running = at.propose([{ operation: rename.id, input: { id, title: "tool" }, expect: [at.me.get(notes, id)!.$.revision] }], { origin: "link" });
  await at.pass();
  const edit = at.me.call(rename, { id, title: "person" });
  await at.pass();
  await edit;
  await at.allow();
  const result = await at.world.finish(running);
  assert.equal(result.state, "stopped");
  assert.equal(at.me.get(notes, id)?.title, "person");
});

test("Stop between two changes leaves the first in the journal but does not begin the second", { tags: ["tool.changes"] }, async () => {
  const at = await desk();
  const off = at.me.live(notes, {}, rows => { if (rows.length) at.stop.abort(); });
  const result = await at.world.finish(at.propose([create("one"), create("two")]));
  off();
  assert.deepEqual([...at.me.all(notes)].map(row => row.title), ["one"]);
  assert.deepEqual([result.state, ...result.steps.map(one => one.state)], ["stopped", "done", "next"]);
});

for (const how of ["power", "killed"] as const) test(`a ${how} cut at any write never repeats a change or loses track of which one ran`, { tags: ["tool.changes", "agent.once"] }, async () => {
  const reached = new Set<number>();
  for (let left = 0; left < 120; left++) {
    const at = await desk(), changes = [create("one"), create("two")];
    at.device.fuse.left = left;
    const run = at.propose(changes);
    await at.pass();
    if (!at.device.fuse.dead) {
      assert.equal((await at.world.finish(run)).state, "done");
      assert.deepEqual([...reached].sort(), [0, 1, 2]);
      return;
    }
    at.device.cut(how);
    const again = await at.device.open();
    const entry = await at.load();
    await at.world.finish(again.part("desk").start());
    await at.pass();
    const made = [...again.me.all(notes)], [plan] = at.rows();
    assert.deepEqual(made.map(one => one.title).sort(), ["one", "two"].slice(0, made.length));
    if (!plan) { assert.equal(made.length, 0); continue; }
    reached.add(made.length);
    assert.deepEqual(plan.steps.map(step => step.state), [0, 1].map(n => n < made.length ? "done" : "next"), "after " + left);
    assert.ok(plan.steps.slice(0, made.length).every(step => step.act && step.out));
    const replay = await at.world.finish(entry.run({ run: at.actor(), key: "call", on: "request:one", steps: changes }, new AbortController().signal));
    assert.equal(replay.plan, plan.plan);
    assert.equal([...again.me.all(notes)].length, made.length);
  }
  assert.fail("the write walk did not finish");
});

async function noteDesk() {
  const { one, run } = await deskWithRuns(undefined, [modules.find(({ of }) => of === toolModule)!]);
  const { speaker, stop } = run("alphaino", [getBlocks, patchNote, keepIntent]);
  const view = await one.read({ file: DELTA }), at = view.blocks.find(block => block.text.includes("120 million"))!.at;
  const got = Promise.withResolvers<Steps>();
  const off = one.orbit.me.items(steps, ([item]) => { if (item) got.resolve(item.load()); });
  const entry = await one.world.finish(got.promise);
  off();
  const patch = (find: string, key: string) => entry.run({ run: speaker, on: "request:one", key, steps: [{
    operation: patchNote.id, input: { file: DELTA, since: view.version, edits: [{ do: "words", at, find, text: "123 million" }] },
  }] }, stop.signal);
  return { one, patch, stop };
}

test("a note is checked before anything is made; the real version, text and inverse survive the change", { tags: ["tool.changes", "docmodel.patch"] }, async () => {
  const { one, patch } = await noteDesk();
  await assert.rejects(one.world.finish(patch("Nonexistent", "bad")));
  assert.equal(one.pages.files.get(DELTA), TEXT);
  const result = await one.world.finish(patch("120 million", "edit"));
  assert.equal(result.state, "done", result.steps[0]?.why ?? "no reason");
  const record = one.orbit.me.get(plans, result.plan)!.steps[0]!;
  assert.deepEqual(record.texts, { before: "120 million", after: "123 million" });
  assert.equal(one.pages.files.get(DELTA), TEXT.replace("120 million", "123 million"));
  const out = record.out as unknown as NoteWritten;
  assert.ok(out.back.length);
  await one.patch({ file: DELTA, since: out.version, edits: out.back });
  assert.equal(one.pages.files.get(DELTA), TEXT);
});

test("the caller ending as the note reaches disk retains its inverse without another write", { tags: ["tool.changes", "docmodel.patch"] }, async () => {
  const { one, patch, stop } = await noteDesk();
  let writes = 0;
  one.pages.meanwhile = moment => { if (moment === "replaced") { writes++; stop.abort(); } };
  const result = await one.world.finish(patch("120 million", "end"));
  assert.equal(writes, 1);
  assert.equal(one.pages.files.get(DELTA), TEXT.replace("120 million", "123 million"));
  const [step] = result.steps;
  assert.equal(step?.state, "done", step?.why ?? undefined);
  assert.ok((step.out as unknown as NoteWritten).back.length);
});

test("after a cut during a note edit, its own receipt restores the inverse, never another edit", { tags: ["tool.changes", "docmodel.patch"] }, async () => {
  const lost: number[] = [];
  let recovered = 0;
  for (let left = 0; left < 90; left++) {
    const { one, patch } = await noteDesk();
    one.fuse.left = left;
    const work = patch("120 million", "edit");
    await one.world.run(one.world.now + 1_000);
    if (!one.fuse.dead) { assert.equal((await work).state, "done"); break; }
    one.cut("power");
    const again = await one.open();
    await one.world.finish(again.part("tool").start());
    await one.world.run(one.world.now + 1_000);
    const step = [...again.me.all(plans)][0]?.steps[0];
    const current = one.pages.files.get(DELTA);
    if (current === TEXT) { assert.notEqual(step?.state, "done"); continue; }
    assert.equal(current, TEXT.replace("120 million", "123 million"));
    const receipt = step?.out as unknown as NoteWritten | null;
    if (step?.state !== "done" || !receipt?.back.length) { lost.push(left); continue; }
    await one.patch({ file: DELTA, since: receipt.version, edits: receipt.back });
    assert.equal(one.pages.files.get(DELTA), TEXT);
    recovered++;
  }
  assert.deepEqual(lost, []);
  assert.ok(recovered > 0);
});

test("the private question belongs to one team conversation and agent, and its withdrawal applies to the next change", { tags: ["agent.approval", "tool.without-asking"] }, async () => {
  const at = await desk(true);
  await at.readPrivate();
  const conversation = "chat:one";
  const first = at.propose([create("team")], { conversation });
  await at.pass();
  assert.deepEqual(at.rows()[0]?.steps[0]?.because, ["private"]);
  assert.equal([...at.me.all(approvals)].length, 0);
  await at.allow();
  assert.equal((await at.world.finish(first)).state, "done");
  const [grant] = [...at.me.all(approvals)];
  assert.deepEqual(grant?.decision.rule.kind, "private");
  assert.equal((await at.world.finish(at.propose([create("same")], { key: "second", conversation }))).state, "done");
  await at.world.finish(at.me.call(deleteApproval, { approval: grant!.approval }, { press: at.orbit.press(), expect: grant!.$.revision }));
  const later = at.propose([create("withdrawn")], { key: "third", conversation });
  await at.pass();
  assert.equal(at.rows().find(row => row.state === "waits")?.steps[0]?.because[0], "private");
  at.stop.abort();
  assert.equal((await at.world.finish(later)).state, "over");
});

test("a step for a shared answer cannot read a private target by opening a fresh actor", { tags: ["agent.approval"] }, async () => {
  const at = await desk(true), id = await at.readPrivate();
  const run = at.actor(undefined, "alphaino", "comment:shared");
  await assert.rejects(at.world.finish(at.propose([{ operation: rename.id, input: { id, title: "shared" }, expect: [at.me.get(notes, id)!.$.revision] }], { run })), {
    code: "missing",
  });
  assert.equal(at.me.get(notes, id)?.title, "first");
  assert.deepEqual(at.rows(), []);
});

test("alone a private read does not ask for permission to share with oneself", { tags: ["agent.approval"] }, async () => {
  const at = await desk();
  await at.readPrivate();
  const result = await at.world.finish(at.propose([create("mine")], { conversation: "chat:one" }));
  assert.equal(result.state, "done");
  assert.deepEqual([...at.me.all(approvals)], []);
});

test("the gate accepts all fifty protected steps in a single decision", { tags: ["agent.approval"] }, async () => {
  const at = await desk(), changes: Change[] = [];
  for (let index = 0; index < limits.steps; index++) changes.push({ operation: stamp.id, input: { id: await at.make() } });
  const running = at.propose(changes);
  await at.world.run(at.world.now + 5_000);
  await at.allow();
  const result = await at.world.finish(running);
  assert.equal(result.steps.filter(one => one.state === "done").length, limits.steps);
});

test("a missing field after a successful change stops the plan there and every later step stays unstarted", { tags: ["tool.changes"] }, async () => {
  const at = await desk();
  const made = await at.world.finish(at.propose([
    create("kept"), { operation: rename.id, input: { id: ref(1, "noField"), title: "not applied" } }, create("not begun"),
  ]));
  assert.deepEqual([made.state, ...made.steps.map(one => one.state)], ["stopped", "done", "failed", "next"]);
  assert.ok(made.steps[1]?.why);
  assert.deepEqual([...at.me.all(notes)].map(row => row.title), ["kept"]);
  assert.equal(at.rows()[0]?.state, "stopped");
});

test("successive replacements of the same field can advance only over this plan’s own acts", { tags: ["tool.changes"] }, async () => {
  const at = await desk(), id = await at.make(), expect = [at.me.get(notes, id)!.$.revision];
  const made = await at.world.finish(at.propose(["second", "third", "fourth"].map(title => ({ operation: rename.id, input: { id, title }, expect }))));
  assert.deepEqual([made.state, at.me.get(notes, id)?.title], ["done", "fourth"]);
});

test("a person editing between two steps prevents carrying the old record revision across their change", { tags: ["tool.changes"] }, async () => {
  const at = await desk(), id = await at.make(), other = await at.make(), expect = [at.me.get(notes, id)!.$.revision];
  const release = Promise.withResolvers<string>();
  let turns = 0;
  hang.look = () => ++turns === 1 ? Promise.resolve("new") : release.promise;
  try {
    const running = at.propose([
      { operation: rename.id, input: { id, title: "second" }, expect },
      { operation: fetchTitle.id, input: { id: other }, expect: [at.me.get(notes, other)!.$.revision] },
      { operation: count.id, input: { id }, expect },
    ]);
    await at.pass();
    assert.equal(at.me.get(notes, id)?.title, "second");
    const intervened = at.me.call(rename, { id, title: "person" });
    await at.pass();
    await intervened;
    release.resolve("new");
    const result = await at.world.finish(running);
    assert.deepEqual(result.steps.map(step => step.state), ["done", "done", "failed"]);
    assert.equal(at.me.get(notes, id)?.title, "person");
    assert.ok(!at.me.get(notes, id)?.count);
  } finally { hang.look = undefined; }
});

test("a personal preference that arrives while an earlier change runs holds for the next independent change", { tags: ["tool.without-asking", "agent.approval"] }, async () => {
  const at = await desk();
  const id = await at.make();
  const release = Promise.withResolvers<string>();
  let calls = 0;
  hang.look = () => ++calls === 1 ? Promise.resolve("revised") : release.promise;
  try {
    const running = at.propose([{ operation: fetchTitle.id, input: { id }, expect: [at.me.get(notes, id)!.$.revision] }, create("not automatic")]);
    await at.pass();
    assert.equal(calls, 2);
    const marked = at.me.call(createApproval, { agent: "alphaino", rule: { kind: "ask", operation: add.id } }, { press: at.orbit.press() });
    await at.pass();
    await marked;
    release.resolve("revised");
    await at.pass();
    const [waiting] = at.rows();
    assert.deepEqual([waiting?.state, waiting?.chosen], ["waits", [2]]);
    assert.equal([...at.me.all(notes)].length, 1);
    await at.allow();
    assert.equal((await at.world.finish(running)).state, "done");
  } finally { hang.look = undefined; }
});
