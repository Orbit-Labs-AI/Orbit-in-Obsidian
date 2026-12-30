import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { agentEntry, collection, contract, flag, give, implement, key, maybe, operation, shape, switchModule, text, updateSettings, writes, type Context, type Module } from "../../../src/kernel/index.ts";
import { commentModule, createComment } from "../../../src/contracts/comment.ts";
import { archiveDecision, conclude, createDecision, decisionModule, getDecision } from "../../../src/contracts/decision.ts";
import { documentModule, ensureFile, registeredFiles } from "../../../src/contracts/document.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { createProject, updateProject } from "../../../src/contracts/project.ts";
import { find, itemSource, itemSources, limits, type Answer, type ItemSource } from "../../../src/contracts/search.ts";
import { archiveTask, createTask, deleteTask, finishSeen, finishTask, moveTask, tasks } from "../../../src/contracts/task.ts";
import { wireCommentModule } from "../../../src/modules/comment/wire.ts";
import { SearchItems } from "../../../src/modules/search/items.ts";
import { readQuestion } from "../../../src/shared/search/words.ts";
import type { ToIndex } from "../../../src/shared/search/types.ts";
import { createIndex } from "../../../src/workers/index/held.ts";
import { createTestServices } from "../../kit/services/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";
import { noVectors, VectorDisk } from "../../kit/vectors.ts";

const name = { en: "Search", zh: "搜索" };
const search = contract({ id: "search", name, operations: { find }, points: [itemSources] });
const agent = contract({ id: "agent", name, uses: [agentEntry] });
const comments: Module[] = [
  { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  { of: commentModule, load: async () => ({ default: wireCommentModule }) },
];

function extra(id: string, entries?: ItemSource["entries"]): Module {
  const key = id + ".found";
  const of = contract({ id, name, gives: [give(itemSources, { id: key, feature: "search.items", data: { kind: id, name: { en: id, zh: id }, icon: "check" } })] });
  return { of, load: async () => {
    if (!entries) throw new Error("load failed");
    return { default: implement(of, () => ({ gives: { [key]: { tables: [], entries, watch: () => () => {} } } })) };
  } };
}

async function setup(t: TestContext, more: Module[] = [], frame = 1, options: { cold?: boolean; disk?: VectorDisk; missing?: string; privateLeft?: boolean } = {}) {
  const world = new World();
  const packets: Extract<ToIndex, { do: "items" }>[] = [];
  const answers = new Map<number, (answer: Answer) => void>();
  const queried: number[] = [];
  let ask = 0, changes = 0, items!: SearchItems, agents!: Context;
  const wanted: string[] = [], post = createIndex({ store: options.disk?.store() ?? noVectors(),
    readQuestion, nameFit: () => null, scoreOf: () => 0, placesOf: () => ({ version: "first", places: [] }),
    sheetOf: (path, text) => ({
      path, text, title: path, aliases: [], properties: {}, links: [], tags: [],
      blocks: { from: new Uint32Array([0]), to: new Uint32Array([text.length]), level: new Uint8Array(1), kind: new Uint8Array([2]) },
    }),
    now: () => world.now, later: (ms, run) => world.later(ms, run),
    send(event) {
      if (event.is === "passages") {
        wanted.push(...event.passages.map(({ words }) => words));
        post({ do: "vectors", made: event.passages.map(({ digest }) => [digest, Int8Array.of(127, 1)] as const), refused: [] });
        post({ do: "lacking", most: 64, characters: 48_000 });
      }
      if (event.is === "found" && event.last) {
        answers.get(event.ask)!(event.answer);
        answers.delete(event.ask);
      }
    },
  });
  if (options.disk) { post({ do: "meaning", home: "home", by: { fingerprint: "one", most: 400 } }); post({ do: "lacking", most: 64, characters: 48_000 }); }
  post({ do: "hold", room: 40000, ahead: false });
  const note = { path: "Field.md", bytes: 5, changed: 1, created: null };
  post({ do: "files", files: [note], gone: [] });
  post({ do: "text", ...note, text: "Delta" });
  class SearchDevice extends Device {
    override get clock() { return { ...super.clock, frame: () => world.pause(frame) }; }
    readonly kit = createTestServices({ clock: this.clock, omit: ["net"] });
    override setup() { return this.kit.setup({ ...super.setup(), language: "en" }); }
  }
  const modules: Module[] = [
    ...taskModules, ...more,
    { of: agent, load: async () => ({ default: implement(agent, context => { agents = context; return {}; }) }) },
    { of: search, load: async () => ({ default: implement(search, context => {
      items = new SearchItems(context, {
        sendItems(message) {
          if (options.cold && !packets.length) items.reset();
          packets.push(message);
          post(message);
        },
        closed: () => false, isMeant: () => !!options.disk, changed() { changes++; },
      });
      return { operations: { find: (input, eye) => items.find(input, options.missing ? {
        ...eye, texts: (of, keys, field) => field === options.missing ? Promise.resolve(new Map()) : eye.texts(of, keys, field),
      } : eye, async function* (set): AsyncGenerator<Answer, Answer> {
        queried.push(world.now);
        const answer = await new Promise<Answer>(resolve => {
          answers.set(++ask, resolve);
          post({ do: "ask", input, today: "2026-12-29", ask, set, limits });
        });
        return options.privateLeft ? { ...answer, left: [{ why: "private", count: null, what: null }] } : answer;
      }) } };
    }) }) },
  ];
  const device = new SearchDevice(world, modules, "ada");
  modules.push(...device.kit.modules);
  const orbit = await device.open(), { me } = orbit;
  await world.finish(device.kit.attach(orbit));
  t.after(async () => { await device.close(); await device.kit.dispose(); });
  for (const id of ["agent", "search", "task"]) await world.finish(orbit.part(id).start());
  const own = () => agents.use(agentEntry).open({
    from: me, agent: { id: "assistant", session: "first", model: "local" }, bounds: () => ({ yes: true }),
    signal: new AbortController().signal, answer: { at: "own-chat" },
  });
  const open = () => {
    const view = new AbortController();
    items.open(view.signal, orbit.stay(me, view.signal));
    t.after(() => view.abort());
    return view;
  };
  const query = async (words: string) => (await world.finish(me.call(find, { words }))).out;
  return { world, device, orbit, me, own, open, query, packets, queried, wanted, files: device.kit.files, get changes() { return changes; } };
}

for (const mode of ["load", "iterate", "timeout"]) {
  test("a source failure cannot withhold notes or tasks: " + mode, async t => {
    const v = await setup(t, [extra("broken", mode === "load" ? undefined : async function* (eye) {
      if (mode === "timeout") await new Promise<void>(resolve => eye.signal.addEventListener("abort", () => resolve(), { once: true }));
      throw new Error("iteration failed");
    })]);
    await v.world.finish(v.me.call(createTask, { title: "Delta task" }));
    const start = v.world.now;
    const call = v.me.call(find, { words: "Delta" });
    const progress: Answer[] = [];
    const { out: answer } = await v.world.finish(call);
    for await (const snapshot of call) progress.push(snapshot);
    if (mode === "timeout") {
      assert.equal(progress[0]?.complete, false);
      assert.deepEqual(progress[0]?.found.map(hit => hit.kind).sort(), ["note", "task"]);
    }
    assert.ok(v.queried[0]! - start < 250);
    assert.ok(v.world.now - start < 5000);
    assert.equal(v.orbit.count().timers, 0);
    assert.deepEqual(answer.found.map(hit => hit.kind).sort(), ["note", "task"]);
    assert.deepEqual(answer.left.filter(entry => entry.why === "off"), [{ why: "off", count: null, what: "broken" }]);
    assert.equal(answer.complete, true);
  });
}

test("a late source joins the final snapshot after the note-only progress page", async t => {
  const v = await setup(t, [extra("late", async function* (eye) {
    await v.world.pause(300);
    for (const task of eye.all(tasks, "shared")) yield { item: task.key, title: task.title };
  })]);
  await v.world.finish(v.me.call(createTask, { title: "Delta task" }));
  const call = v.me.call(find, { words: "Delta", kinds: ["text", "late"] });
  const { out } = await v.world.finish(call);
  const progress: Answer[] = [];
  for await (const snapshot of call) progress.push(snapshot);
  assert.equal(progress[0]?.complete, false);
  assert.deepEqual(progress[0]?.found.map(hit => hit.kind), ["note"]);
  assert.deepEqual(out.found.map(hit => hit.kind).sort(), ["late", "note"]);
  assert.equal(out.complete, true);
  assert.ok(!out.left.some(entry => entry.why === "off"));
});

test("first shared search awaits the lazy document guard without losing comments", async t => {
  const v = await setup(t, comments);
  await v.world.finish(v.me.call(createTask, { title: "harbour task" }));
  const answer = (await v.world.finish(v.own().call(find, { words: "harbour" }))).out;
  assert.deepEqual(answer.found.map(hit => hit.kind), ["task"]);
  assert.ok(!answer.left.some(entry => entry.why === "off"));
});

for (const move of [false, true]) {
  test("shared search keeps own chat able to write after " + (move ? "a private note becomes shared" : "a registered folder becomes private"), async t => {
    const v = await setup(t, comments);
    const { world, me, files } = v;
    const path = move ? "Private/Temp.md" : "VaultSecret/Diary.md";
    files.put(path, "diary");
    files.put("Notes/Public.md", "tidal");
    files.flush();
    for (const id of ["guard", "document", "comment"]) await world.finish(v.orbit.part(id).start());
    const ensure = async (path: string) => (await world.finish(me.call(ensureFile, { path }))).out.file;
    const first = await ensure(path);
    if (move) {
      files.rename(path, "Notes/Temp.md", { is: "other" });
      files.flush();
      await world.run();
      const moved = await ensure("Notes/Temp.md");
      assert.notEqual(first, moved);
      assert.ok(me.get(registeredFiles, first)?.$.private);
      assert.equal(me.get(registeredFiles, first)?.path, "Notes/Temp.md");
    } else {
      await world.finish(me.call(createComment, { on: { item: first }, text: "harbour secret" }));
      await world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "VaultSecret" } }));
    }
    const item = await ensure(move ? "Notes/Temp.md" : "Notes/Public.md");
    await world.finish(me.call(createComment, { on: { item }, text: "harbour light" }));
    const run = v.own();
    const answer = (await world.finish(run.call(find, { words: "harbour" }))).out;
    assert.deepEqual(answer.found.map(hit => hit.title), ["harbour light"]);
    assert.equal(answer.all.found, 1);
    assert.ok(!JSON.stringify(v.packets).includes(first));
    assert.ok(!JSON.stringify(v.packets).includes("harbour secret"));
    assert.deepEqual(answer.left.filter(entry => entry.why === "private"), [{ why: "private", what: null, count: null }]);
    assert.ok(!answer.left.some(entry => entry.why === "off"));
    await world.finish(run.call(createTask, { title: "Shared follow-up" }));
  });
}

test("deleting a task before live's first frame invalidates the open view", async t => {
  const v = await setup(t, [], 50);
  const { world, me } = v;
  const task = (await world.finish(me.call(createTask, { title: "quick" }))).out.tasks[0]!;
  await world.finish(v.orbit.part("project").start());
  v.open();
  const start = world.now;
  const first = me.call(find, { words: "quick" }).then(async ({ out }) => {
    assert.equal(out.found[0]?.item, task);
    await me.call(deleteTask, { tasks: [task] }, { expect: me.get(tasks, task)!.$.revision });
    assert.ok(world.now - start < 50);
  });
  await world.finish(first);
  assert.ok(!me.get(tasks, task));
  assert.ok(v.changes > 0);
  assert.equal((await v.query("quick")).found.length, 0);
});

test("lazy project startup does not detach a task watch before colleague sync", async t => {
  const v = await setup(t);
  const { world, me } = v;
  const colleague = new Device(world, [...taskModules], "bea"), hub = new Hub(world);
  const other = await colleague.open();
  t.after(() => colleague.close());
  await world.finish(other.part("task").start());
  const task = (await world.finish(me.call(createTask, { title: "sync" }))).out.tasks[0]!;
  await world.finish(hub.meet(v.device, "git"));
  await world.finish(hub.meet(colleague, "git"));
  v.open();
  assert.equal((await v.query("sync")).found[0]?.state?.en, "Todo");
  const before = v.changes;
  const seen = finishSeen([other.me.get(tasks, task)!]);
  await world.finish(other.me.call(finishTask, seen.input, { ...seen.options, press: other.press() }));
  await world.finish(hub.meet(colleague, "git"));
  await world.finish(hub.meet(v.device, "git"));
  assert.equal(me.get(tasks, task)?.status, "done");
  assert.ok(v.changes > before);
  assert.equal((await v.query("sync")).found[0]?.state?.en, "Done");
});

test("task search follows moves, inherited projects, project renames and archival", async t => {
  const v = await setup(t);
  const { world, me } = v;
  const project = async (name: string) => (await world.finish(me.call(createProject, { name }))).out.project;
  const alpha = await project("Alpha"), beta = await project("Beta");
  const parent = (await world.finish(me.call(createTask, { title: "Core Sample", project: alpha }))).out.tasks[0]!;
  const child = (await world.finish(me.call(createTask, { title: "Core Part", parent }))).out.tasks[0]!;
  v.open();
  assert.deepEqual((await v.query("Core")).found.map(hit => hit.where), ["Alpha", "Alpha"]);
  await world.finish(me.call(moveTask, { tasks: [parent], project: beta }));
  assert.deepEqual((await v.query("[project:Beta]")).found.map(hit => hit.item).sort(), [parent, child].sort());
  await world.finish(me.call(updateProject, { project: beta, set: { name: "Gamma" } }));
  assert.deepEqual((await v.query("Core")).found.map(hit => hit.where), ["Gamma", "Gamma"]);
  await world.finish(me.call(archiveTask, { tasks: [child] }, { press: v.orbit.press() }));
  assert.equal((await v.query("Part")).found[0]?.state?.en, "Archived");
});

test("the words of a decision and its archived state are searchable", async t => {
  const v = await setup(t, [{ of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") }]);
  const { world, me } = v;
  const decision = (await world.finish(me.call(createDecision, { question: "Which sky?" }))).out.decisions[0]!;
  const { wording } = (await world.finish(me.call(getDecision, { decision }))).out;
  await world.finish(me.call(conclude, { decision, wording, words: "Aurora Borealis" }, { press: v.orbit.press() }));
  assert.equal((await v.query("Aurora")).found[0]?.item, decision);
  await world.finish(me.call(archiveDecision, { decisions: [decision] }, { press: v.orbit.press() }));
  assert.equal((await v.query("Aurora")).found[0]?.state?.en, "Archived");
});

test("cold worker startup does not repeat an upload or its private notice", async t => {
  const v = await setup(t, [], 1, { cold: true, privateLeft: true });
  await v.world.finish(v.me.call(createTask, { title: "cold" }));
  v.open();
  const result = await v.query("cold");
  assert.equal(result.found.length, 1);
  assert.equal(v.packets.filter(packet => packet.items && packet.begins).length, 1);
  assert.equal(result.left.filter(entry => entry.why === "private").length, 1);
});

test("the next keystroke joins the open view upload when its first caller stops", async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let reads = 0;
  const v = await setup(t, [extra("slow", async function* (eye) {
    reads++;
    entered.resolve();
    await release.promise;
    for (const row of eye.all(tasks, "shared")) yield { item: row.key, title: row.title };
  })]);
  await v.world.finish(v.me.call(createTask, { title: "keystroke" }));
  v.open();
  const start = new AbortController();
  const first = v.me.call(find, { words: "k", kinds: ["slow"] }, { signal: start.signal });
  const stopped = assert.rejects(Promise.resolve(first), { code: "cancelled" });
  const next = entered.promise.then(async () => {
    start.abort();
    const second = v.me.call(find, { words: "key", kinds: ["slow"] });
    v.world.later(10, release.resolve);
    return second;
  });
  const { out } = await v.world.finish(next);
  await stopped;
  assert.equal(out.found[0]?.title, "keystroke");
  assert.equal(reads, 1);
  assert.equal(v.packets.filter(packet => packet.items).length, 1);
});

test("unknown kinds and disabled modules cannot reuse cached data", async t => {
  const v = await setup(t);
  v.open();
  await v.world.finish(v.me.call(createProject, { name: "Orchid" }));
  const ask = (kind: string) => v.world.finish(v.me.call(find, { words: "Orchid", kinds: [kind] }));
  assert.equal((await ask("project")).out.found.length, 1);
  await assert.rejects(ask("mystery"), { code: "unknown-kind" });
  await v.world.finish(v.me.call(switchModule, { module: "project", on: false, for: "person" }, { press: v.orbit.press() }));
  await assert.rejects(ask("project"), { code: "unknown-kind" });
});

test("rights revoked in an open view remove cached matches", async t => {
  let allowed = true;
  const access = contract({ id: "search-test-rights", name, guards: true });
  const v = await setup(t, [{ of: access, load: async () => ({ default: implement(access, () => ({
    guard: { may: () => ({ yes: true }), sees: (_, of) => of !== tasks || allowed },
  })) }) }]);
  await v.world.finish(v.me.call(createTask, { title: "visible" }));
  v.open();
  assert.equal((await v.query("visible")).found.length, 1);
  const before = v.changes;
  allowed = false;
  v.orbit.rightsChanged();
  await v.world.run(v.world.now);
  assert.ok(v.changes > before);
  assert.equal((await v.query("visible")).found.length, 0);
});

for (const missing of ["description", "about", "background", "reason"]) {
  test("missing " + missing + " omits the entire item, not just the long field", async t => {
    const v = await setup(t, [{ of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") }], 1, { missing });
    const { world, me } = v;
    if (missing === "description") await world.finish(me.call(createTask, { title: "incomplete", description: "body" }));
    else if (missing === "about") await world.finish(me.call(createProject, { name: "incomplete", about: "body" }));
    else {
      const decision = (await world.finish(me.call(createDecision, { question: "incomplete", background: "body" }))).out.decisions[0]!;
      const { wording } = (await world.finish(me.call(getDecision, { decision }))).out;
      await world.finish(me.call(conclude, { decision, wording, words: "yes", reason: "reason" }, { press: v.orbit.press() }));
    }
    const result = await v.query("incomplete");
    assert.ok(!result.left.some(entry => entry.why === "off"));
    assert.equal(result.found.length, 0);
  });
}

test("while a person searches, vectors are made of shared items only, go with the item, and no view of an agent takes any away", { tags: ["search.meaning", "search.items"] }, async t => {
  const secretRows = collection({ id: "secret.rows", feature: "search.items", name, key: { key: key("secret") }, fields: { title: text(200) } });
  const addSecret = operation({ id: "secret.add", feature: "search.items", does: "write", agent: "never", name, what: name, input: shape({ title: text(200), private: maybe(flag()) }), output: shape({ item: key("secret") }), writes: [writes(secretRows, { create: true })], says: () => "add" });
  const secretOf = contract({ id: "secret", name, collections: [secretRows], operations: { addSecret }, gives: [give(itemSources, { id: "secret.found", feature: "search.items", data: { kind: "secret", name, icon: "lock" } })] });
  const secretModule: Module = { of: secretOf, load: async () => ({ default: implement(secretOf, context => ({
    operations: { addSecret: (tx, { title, private: isPrivate }) => ({ item: tx.create(secretRows, { title }, { private: !!isPrivate }) }) },
    gives: { "secret.found": itemSource(context, [secretRows], async function* (eye, scope) {
      for (const row of eye.all(secretRows, scope === "shared" ? scope : undefined)) yield { item: row.key, title: row.title };
    }) },
  })) }) };
  const disk = new VectorDisk(), v = await setup(t, [secretModule], 1, { disk }), kept = () => disk.size("items");
  const first = (await v.world.finish(v.me.call(createTask, { title: "Delta task" }))).out.tasks[0]!;
  await v.world.finish(v.me.call(createTask, { title: "Second task" }));
  await v.world.finish(v.me.call(addSecret, { title: "Delta secret", private: true }, { press: v.orbit.press() }));
  const view = v.open(), rest = () => v.world.run(v.world.now + 500);
  for (let turn = 0; turn < 3; turn++) { await v.query("Delta"); await rest(); }
  await v.world.finish(v.me.call(find, { words: "Delta", private: true }));
  await rest();
  assert.deepEqual(v.wanted.filter(words => /task|secret/.test(words)).toSorted(), ["Delta task", "Second task"]);
  assert.equal(kept(), 2);
  await v.world.finish(v.own().call(find, { words: "Delta", kinds: ["task"] }));
  await rest();
  assert.equal(kept(), 2);
  await v.world.finish(v.me.call(deleteTask, { tasks: [first] }, { press: v.orbit.press(), expect: v.me.get(tasks, first)!.$.revision }));
  await v.query("Delta");
  await rest();
  assert.equal(kept(), 1);
  const asked = v.wanted.length;
  view.abort();
  v.open();
  await v.query("Delta");
  await rest();
  assert.deepEqual([kept(), v.wanted.length], [1, asked]);
});
