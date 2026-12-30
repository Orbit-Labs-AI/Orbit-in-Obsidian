import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { listChanges, type Act as Edit, type Seen } from "../../../src/contracts/detail.ts";
import { createTask, getDescription, getTask, submitTask, taskItem, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import { agentEntry, contract, implement, resolveConflict, undo, type Act, type AgentEntry, type Stay } from "../../../src/kernel/index.ts";
import { encode } from "../../kernel/store/adapter.ts";
import { World } from "../../kit/world/world.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { Device, only, proofSeat, taskModules, two } from "./fixture.ts";

async function pair(t: TestContext, first = {}) {
  const scene = await two(first);
  t.after(() => scene.alice.device.close());
  t.after(() => scene.bob.device.close());
  return scene;
}

test("a shared answer and a different person cannot distinguish a private return from no such task", async t => {
  const world = new World(42);
  let entry!: AgentEntry;
  const of = contract({ id: "agent", name: { en: "Agent", zh: "智能体" }, uses: [agentEntry] });
  const agent = { of, load: async () => ({ default: implement(of, context => { entry = context.use(agentEntry); return {}; }) }) };
  const device = new Device(world, [...taskModules, agent], "gh-alice", { privacy: { tell() {} } });
  const orbit = await device.open(), { me } = orbit;
  t.after(() => device.close());
  await world.finish(orbit.part("agent").start());
  const shared = (await world.finish(me.call(createTask, { title: "Issue notes" }))).out.tasks[0]!;
  const run = entry.open({ from: me, agent: { id: "alphaino" }, answer: { at: shared }, signal: me.signal, bounds: () => ({ yes: true }) });
  const readers = [run, orbit.as({ person: "gh-bob" }, "window"), orbit.as({ person: "gh-bob", agent: { id: "alphaino" } }, "agent")].map(who => orbit.stay(who, me.signal));
  const front = (eye: Stay) => world.finish(eye.past({ most: 1 }));
  const before = await front(readers[0]!);
  const draft = await world.finish(me.call(createTask, { title: "Staff medicals" }, { dry: true }));
  const mine = draft.out.tasks[0]!, absent = "task:doesnotexist" as const;
  await world.finish(orbit.store.commit({ by: me.by, via: me.via, op: createTask.id, do: draft.would! }, undefined, undefined, true));
  await world.finish(me.call(submitTask, { tasks: [mine], report: "Blood test" }));
  await world.finish(me.call(updateTask, { tasks: [mine], status: "todo", reason: "Repeat fasting" }, { expect: me.get(tasks, mine)!.$.revision }));
  assert.equal((await world.finish(me.call(getTask, { task: mine }))).out.said?.words, "Repeat fasting");
  assert.match(JSON.stringify((await world.finish(me.call(listChanges, { item: mine }))).out), /Blood test/);
  assert.deepEqual(await front(readers[0]!), before);
  for (const eye of readers) {
    const past = (task: TaskKey) => world.finish(eye.past({ records: [task], most: 1 }));
    assert.deepEqual(await past(mine), await past(absent));
    assert.deepEqual(await world.finish(eye.said(tasks, mine, "status")), await world.finish(eye.said(tasks, absent, "status")));
    for (const task of [mine, absent]) {
      await assert.rejects(world.finish(eye.call(getTask, { task })), only("missing"));
      await assert.rejects(world.finish(eye.call(listChanges, { item: task })), only("missing"));
    }
    const page = await front(eye);
    assert.equal(page.acts.length, 1);
    assert.equal(page.next, null);
    assert.doesNotMatch(JSON.stringify(page), /Staff medicals|Blood test|Repeat fasting/);
  }
});

test("losing access to one task redacts an existing batch without losing the other change or creating a page gap", async t => {
  const world = new World(22), hidden = new Set<string>();
  const of = contract({ id: "access", words: { en: "Access", zh: "权限" }, guards: true });
  const guard = { of, load: async () => ({ default: implement(of, () => ({ guard: {
    sees: (by, _, id) => by.person !== "gh-bob" || !hidden.has(id), may: () => ({ yes: true }),
  } })) }) };
  const device = new Device(world, [...taskModules.filter(m => m.of.id !== "access"), guard], "gh-alice");
  const orbit = await device.open(), { me } = orbit;
  t.after(() => device.close());
  const bob = orbit.stay(orbit.as({ person: "gh-bob", agent: { id: "alphaino" } }, "agent"), me.signal);
  const create = async (title: string) => (await world.finish(me.call(createTask, { title }))).out.tasks[0]!;
  const kept = await create("Public release"), other = await create("Embargoed");
  const { act } = await world.finish(me.call(submitTask, { tasks: [kept, other], report: "Embargo ends Friday" }, { key: "batch-report" }));
  const read = () => world.finish(bob.past({ records: [kept], most: 1 }));
  assert.match(JSON.stringify(await read()), /Embargo ends Friday/);
  assert.equal((await world.finish(bob.call(getTask, { task: kept }))).out.said?.words, "Embargo ends Friday");
  hidden.add(other);
  orbit.rightsChanged();
  await world.finish(me.call(updateTask, { tasks: [other], status: "todo", reason: "Embargo extended" }, { expect: me.get(tasks, other)!.$.revision }));
  const page = await read(), batch = page.acts[0]!.act;
  assert.equal(batch.act, act);
  assert.deepEqual(batch.do.map(change => change.id), [kept]);
  assert.ok(!batch.words && batch.out == null);
  const said = await world.finish(bob.said(tasks, kept, "status"));
  const profile = (await world.finish(bob.call(getTask, { task: kept }))).out;
  const changes = (await world.finish(bob.call(listChanges, { item: kept, limit: 1 }))).out;
  assert.equal(changes.changes[0]?.act, act);
  assert.ok(changes.changes[0]?.fields.some(field => field.field === "status" && field.to === "in-review"));
  const all = await world.finish(bob.past({ most: 2 }));
  assert.deepEqual(all.acts.map(one => one.act.op), [submitTask.id, createTask.id]);
  assert.equal(all.next, null);
  const body = JSON.stringify([page, all, said, profile, changes]);
  assert.doesNotMatch(body, /Embargo/);
  assert.ok(!body.includes(other));
  assert.ok(page.next);
  const next = await world.finish(bob.past({ most: 1, records: [kept], before: page.next }));
  assert.equal(next.acts[0]?.act.op, createTask.id);
  assert.equal(next.next, null);
});

test("undoing a third return restores that submission and its agent on both devices after restart", async t => {
  const { alice, bob, key, world, meet } = await pair(t);
  for (let cycle = 1; cycle <= 3; cycle++) {
    await bob.agent(submitTask, { tasks: [key], report: "Proof " + cycle }, { expect: bob.get(key).$.revision });
    await meet();
    assert.equal((await alice.me(getTask, { task: key })).out.said?.words, "Proof " + cycle);
    const { act } = await alice.me(updateTask, { tasks: [key], status: "in-progress", reason: "Fix " + cycle }, { expect: alice.get(key).$.revision });
    await meet();
    assert.equal((await bob.agent(getTask, { task: key })).out.said?.words, "Fix " + cycle);
    if (cycle === 3) await alice.me(undo, { act }, { press: alice.orbit.press(), expect: alice.get(key).$.revision });
  }
  await meet();
  await bob.device.close();
  const restarted = await bob.device.open();
  for (const eye of [alice.orbit.me, restarted.me] as Stay[]) {
    const profile = (await world.finish(eye.call(getTask, { task: key }))).out;
    assert.equal(profile.fields?.status, "in-review");
    assert.equal(profile.said?.words, "Proof 3");
    assert.equal(profile.said?.did, submitTask.id);
    assert.equal(profile.said?.by?.person, "gh-bob");
    assert.match(JSON.stringify(profile.said?.by), /alphaino/);
    assert.match(JSON.stringify(await world.finish(eye.said(tasks, key, "status"))), /Proof 3/);
  }
});

test("choosing the submission in an offline status conflict preserves the submitted report, not the resolver's words", async t => {
  const { alice, bob, key, meet } = await pair(t);
  await alice.me(updateTask, { tasks: [key], status: "in-progress", reason: "Still editing" });
  const { act } = await bob.agent(submitTask, { tasks: [key], report: "Print proof" }, { expect: bob.get(key).$.revision });
  await meet();
  assert.ok(alice.open(key).some(one => one.field === "status"));
  const take = alice.get(key).status === "in-review" ? "shown" : act;
  await alice.me(resolveConflict, { of: tasks.id, key, field: "status", take }, { expect: alice.get(key).$.revision, press: alice.orbit.press() });
  await meet();
  for (const reader of [alice, bob]) {
    assert.equal(reader.get(key).status, "in-review");
    const { out } = await reader.agent(getTask, { task: key });
    assert.equal(out.said?.words, "Print proof");
    assert.equal(out.said?.by?.person, "gh-bob");
  }
});

test("an imported task without an author is not credited to the importer, and a known author survives unless the import is forged", async t => {
  let why: "old" | "unsigned" = "old";
  const world = new World(35), device = new Device(world, [...taskModules, proofSeat("gh-importer", proofStandIn(() => ({ state: "unproven", why })))], "gh-importer");
  const orbit = await device.open(), { me, store } = orbit;
  t.after(() => device.close());
  await world.finish(orbit.part("task").start());
  for (const known of [false, true]) {
    const item: TaskKey = known ? "task:knownauthor1" : "task:unknownauthor";
    const set = { title: "Draft", status: "in-review", priority: "none", rank: "m", archived: false };
    const place = item.slice(5) + ".md", by = known ? { person: "gh-alice" } : undefined;
    const at = known ? new Date(device.clock.now() - 86400000).toISOString() : undefined;
    const sum = await store.hash([place, by ?? null, at ?? null, null, set]);
    const { act } = await world.finish(store.commit({
      by: me.by, via: "window", op: createTask.id,
      do: [{ in: tasks.id, id: item, seen: [], made: true, set, old: { from: "dev23", place, sum, ...(by && at && { by, at }) } }],
    }));
    for (const [reason, author] of [["old", by?.person ?? null], ["unsigned", null]] as const) {
      why = reason;
      const { out } = await world.finish(me.call(listChanges, { item }));
      assert.equal(out.changes.length, 1);
      assert.equal(out.changes[0]?.act, act);
      assert.equal(out.changes[0]?.by?.person ?? null, author);
      assert.equal(out.changes[0]?.at, at ?? null);
    }
    assert.equal((await world.finish(me.call(getTask, { task: item }))).out.said, null);
  }
});

test("the history of a much-edited task credits each superseded edit by its own stamp, without rereading the log", async t => {
  const world = new World(36), forged = new Set<string>();
  const device = new Device(world, [...taskModules, proofSeat("ada", proofStandIn(wrote => forged.has(wrote.act!) ? { state: "unproven", why: "mismatch" } : undefined))], "ada");
  const orbit = await device.open(), { me, store } = orbit;
  t.after(() => device.close());
  await world.finish(orbit.part("task").start());
  const asOf = t.mock.method(store.archive, "asOf"), acts: string[] = [];
  const [item] = (await world.finish(me.call(createTask, { title: "Draft 0" }))).out.tasks as [TaskKey];
  for (const title of ["Draft 1", "Draft 2", "Draft 3"]) acts.push((await world.finish(me.call(updateTask, { tasks: [item], set: { title } }))).act!);
  forged.add(acts[1]!);
  const { out } = await world.finish(me.call(listChanges, { item }));
  assert.deepEqual(acts.map(act => out.changes.find(one => one.act === act)?.by?.person ?? null), ["ada", null, "ada"]);
  assert.equal(asOf.mock.callCount(), 0);
});

function take(field: "title" | "description", shown: Seen, before: unknown) {
  const write = taskItem.fields[field]!.write as (item: Seen, value: unknown) => Edit;
  const edit = write(shown, before);
  assert.equal(edit.by.id, updateTask.id);
  assert.deepEqual(edit.expect, [shown.revision]);
  return edit;
}

test("taking a previous title uses the displayed revision and cannot turn a reader into an editor", async t => {
  const { alice, bob, key, meet, world } = await pair(t, { editing: "asker" });
  const change = async (title: string) => alice.me(updateTask, { tasks: [key], set: { title } });
  const { act } = await change("Second");
  await meet();
  const { out } = await world.finish((bob.orbit.me as Stay).call(listChanges, { item: key, limit: 1 }));
  assert.equal(out.changes[0]?.act, act);
  const previous = out.changes[0]?.fields.find(one => one.field === "title")?.from;
  assert.equal(previous, "Print the book");
  const edit = take("title", { key, title: "Second", revision: bob.get(key).$.revision }, previous);
  await assert.rejects(bob.me(edit.by, edit.input, { expect: edit.expect }), only("not-allowed"));
  const stale = take("title", { key, title: "Second", revision: alice.get(key).$.revision }, previous);
  await change("Third");
  await assert.rejects(alice.me(stale.by, stale.input, { expect: stale.expect }), only("changed"));
  assert.equal(alice.get(key).title, "Third");
  const fresh = take("title", { key, title: "Third", revision: alice.get(key).$.revision }, previous);
  const saved = await alice.me(fresh.by, fresh.input, { expect: fresh.expect });
  assert.notEqual(saved.act, act);
  await meet();
  assert.equal(bob.get(key).title, "Print the book");
  const latest = (await bob.me(listChanges, { item: key, limit: 1 })).out.changes[0];
  assert.equal(latest.act, saved.act);
  assert.equal(latest.did, updateTask.id);
});

test("a restored long description retains the unpreviewed suffix and checks the digest of what it replaces", async t => {
  const first = "证".repeat(4100) + "旧稿", second = "证".repeat(4100) + "新稿";
  const { alice, bob, key, meet, world } = await pair(t, { description: first });
  const original = (await alice.me(getDescription, { task: key })).out;
  await alice.me(updateTask, { tasks: [key], set: { description: second }, descriptionDigest: original.digest }, { expect: original.revision });
  await meet();
  const eye: Stay = bob.orbit.me;
  const current = (await world.finish(eye.call(getDescription, { task: key }))).out;
  const history = (await world.finish(eye.call(listChanges, { item: key, limit: 1 }))).out;
  const before = history.changes[0]?.fields.find(one => one.field === "description")?.from;
  assert.ok(before === first, "history must retain the text after the preview");
  const shown = { key, title: bob.get(key).title, revision: current.revision };
  const stale = take("description", { ...shown, was: first }, before);
  await assert.rejects(bob.me(stale.by, stale.input, { expect: stale.expect }), only("changed"));
  const fresh = take("description", { ...shown, was: current.text }, before);
  assert.equal((fresh.input as { descriptionDigest: string }).descriptionDigest, current.digest);
  await bob.me(fresh.by, fresh.input, { expect: fresh.expect });
  await meet();
  assert.ok((await alice.agent(getDescription, { task: key })).out.text === first);
});

test("one old task skips unrelated local directory pages after restart; foreign private logs are not gaps", async t => {
  const world = new World(19), device = new Device(world, taskModules, "gh-bob", { privacy: { tell() {} } });
  const old = "task:oldrelease01", writer = "archivewriter";
  const line = (n: number): Act => ({
    v: 1, act: writer + "." + n, n, at: new Date(device.clock.now() - 10000 + n).toISOString(),
    by: { person: "gh-alice" }, device: "import", via: "window", op: n <= 2 ? createTask.id : updateTask.id,
    do: [{ in: tasks.id, id: n === 1 ? old : "task:dailyupdates", seen: n <= 2 ? [] : [writer + "." + (n - 1)],
      ...(n <= 2 ? { made: true, set: { title: "Edition " + n, status: "todo", priority: "none", archived: false, rank: "m" } } : { set: { title: "Edition " + n } }) }],
  });
  for (let start = 1; start <= 8000; start += 500) {
    device.disk.put(...encode(Array.from({ length: 500 }, (_, i) => line(start + i)), "log/import/" + writer + "-" + start + "-" + (start + 499)));
  }
  const hidden = { ...line(1), act: "privateother.1", do: [{ ...line(1).do[0]!, id: "task:foreignnotes" }] };
  device.disk.put(...encode([hidden], "private/log/import/privateother-1-1"));
  const first = await device.open();
  t.after(() => device.close());
  await world.finish(first.part("task").start());
  await world.finish(first.me.past({ most: 1 }));
  await device.close();
  const orbit = await device.open();
  await world.finish(orbit.part("task").start());
  const pages = device.local.names("kernel/past.").filter(name => name.endsWith(".json"));
  assert.ok(pages.length >= 3, "fixture needs several persisted directory pages");
  const reads = new Set<string>(), read = device.local.read.bind(device.local);
  device.local.read = path => { if (pages.includes(path)) reads.add(path); return read(path); };
  const page = await world.finish(orbit.me.past({ records: [old], most: 1 }));
  assert.deepEqual(page.acts.map(one => one.act.act), [writer + ".1"]);
  assert.equal(page.next, null);
  assert.equal(page.since, null);
  assert.ok(reads.size < pages.length, "reading a single old record scanned every directory page");
});
