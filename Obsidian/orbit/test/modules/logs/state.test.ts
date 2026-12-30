import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  getState, incidentDays, listEntries, logLimits, logsModule, stateChanged, stateSources, type StateEntry, type StateSource,
} from "../../../src/contracts/logs.ts";
import { storeDiagnostics, storeInspection, storeModule, type StoreInspection } from "../../../src/contracts/store.ts";
import { recordHealth, systemModule } from "../../../src/contracts/system.ts";
import {
  agentEntry, collection, contract, give, implement, key, offer, operation, Refusal, shape, signal, text, writes,
  type AgentEntry, type Contract, type Health, type Module, type Setup,
} from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const FEATURE = { tags: ["logs.state"] };
const logs: Module = { of: logsModule, load: () => import("../../../src/modules/logs/index.ts") };
const store: Module = { of: storeModule, load: () => import("../../../src/modules/store/index.ts") };
const healthy: Health = { aside: [], missing: [], held: [], unwritten: 0 };

const entry = (id: string, bucket: StateEntry["bucket"], more: Partial<StateEntry> = {}): StateEntry => ({
  id, bucket, module: "demo", title: { zh: "测试事项 " + id, en: "Demo matter " + id }, reason: { zh: "测试原因", en: "Demo reason" }, since: null, item: null, private: false, action: null, ...more,
});
const shifted = signal<null>({ id: "demo.shifted", feature: "demo.source", name: { zh: "测试变化", en: "Demo change" } });
const source = (id: string, code: StateSource, more: Partial<Contract> = {}): Module => {
  const of = contract({
    id, name: { zh: "模块" + id, en: "Module " + id }, signals: id === "demo" ? [shifted] : [],
    gives: [give(stateSources, { id: id + ".state", feature: "demo.source", data: id === "demo" ? { changes: [shifted] } : {} })], ...more,
  });
  return { of, load: async () => ({ default: implement(of, () => ({ gives: { [id + ".state"]: code } }) as never) }) };
};

async function desk(t: TestContext, modules: readonly Module[], { health = healthy, language = "en", services = [] }: { health?: Health; language?: "zh" | "en"; services?: readonly (readonly [unknown, unknown])[] } = {}) {
  const world = new World(3);
  const now = { health };
  const inspection: StoreInspection = {
    health: async () => now.health, logStats: () => ({ files: 1, totalBytes: 10, largestBytes: 10, limitBytes: 1_000, carrierKind: "none" }),
    collections: () => [], legacyFolders: async () => [], readReadme: async () => undefined, writeReadme: async () => undefined,
  };
  class Desk extends Device {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, language, services: [...base.services ?? [], offer(storeInspection, inspection), ...services as never] };
    }
  }
  const device = new Desk(world, [logs, store, ...modules], "ada");
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("logs").start());
  const read = async (input: { bucket?: StateEntry["bucket"]; module?: string } = {}) => (await world.finish(orbit.me.call(getState, input))).out;
  return { world, orbit, now, read };
}

test("what stands still comes first, then what waits, syncs and runs, the longest first, each with its reason and one step", FEATURE, async t => {
  const action = { label: { zh: "停止", en: "Stop" }, kind: "call", target: "demo.stop", input: { run: "r1" } } as const;
  const { read } = await desk(t, [source("demo", { read: () => [
    entry("run", "running", { action }), entry("sync", "syncing"), entry("young", "blocked", { since: "2026-12-28T10:00:00.000Z" as never }),
    entry("wait", "waiting"), entry("old", "blocked", { since: "2026-12-27T10:00:00.000Z" as never }),
  ] })]);
  const state = await read();
  assert.deepEqual(state.items.map(one => one.id), ["old", "young", "wait", "sync", "run"].map(id => "demo.state/" + id));
  assert.deepEqual(state.counts, { blocked: 2, waiting: 1, syncing: 1, running: 1 });
  assert.deepEqual(state.items.at(-1)!.action, action);
  assert.deepEqual(state.missing, []);
  assert.deepEqual((await read({ bucket: "syncing" })).items.map(one => one.id), ["demo.state/sync"]);
  assert.deepEqual((await read({ bucket: "syncing" })).counts, state.counts);
  assert.deepEqual((await read({ module: "store" })).items, []);
});

test("a module that could not start stands still together with those that need it, and one press starts them again", FEATURE, async t => {
  let sound = false, told = 0;
  const poke = (id: string) => operation({
    id: id + ".poke", feature: "demo.source", does: "read", agent: "may", name: { zh: "触发", en: "Poke" }, what: { zh: "测试用。", en: "For the test." }, input: shape({}), output: shape({}),
  });
  const base = contract({ id: "base", name: { zh: "任务", en: "Tasks" }, operations: { poke: poke("base") } });
  const top = contract({ id: "top", name: { zh: "审阅", en: "Review" }, needs: [base], operations: { poke: poke("top") } });
  const started = (of: Contract): Module => ({ of, load: async () => {
    if (!sound && of === base) throw new Error("no table /Users/ada/secret.md");
    return { default: implement(of, () => ({ operations: { poke: () => ({}) } }) as never) };
  } });
  const { world, orbit, read } = await desk(t, [started(base), started(top)]);
  orbit.me.on(stateChanged, () => { told++; });
  await assert.rejects(world.finish(orbit.me.call(top.operations!.poke!, {})), Refusal);
  await world.run();
  assert.equal(told > 0, true);
  const [one, ...rest] = (await read()).items;
  assert.equal(rest.length, 0);
  assert.deepEqual([one!.id, one!.bucket, one!.module, one!.title], ["orbit.modules/base", "blocked", "base", { zh: "任务", en: "Tasks" }]);
  assert.deepEqual(one!.reason, { zh: "没能启动，它的功能现在用不了。“审阅”也因此停着。", en: "It could not start, so it can't be used now. Review stands still with it." });
  assert.deepEqual(one!.action, { label: { zh: "再试一次", en: "Try again" }, kind: "retry-module", target: "base" });
  assert.equal(JSON.stringify(one).includes("secret"), false);
  sound = true;
  told = 0;
  orbit.retry("base");
  await world.finish(orbit.me.call(top.operations!.poke!, {}));
  assert.deepEqual([(await read()).items, told > 0], [[], true]);
});

test("records that can't be read stand still, and those whose earlier step is on its way are syncing", FEATURE, async t => {
  const says = { zh: "日志文件超过同步上限。", en: "A log file is larger than the carrier takes." };
  const { now, read } = await desk(t, [], { health: {
    ...healthy, held: [{ path: "Orbit-Ob/log/a.jsonl", why: "too-large", says }],
    missing: [{ act: "a1" as never, device: "d2", waiting: 2, since: "2026-12-28T09:00:00.000Z" }, { act: "a2" as never, device: "d3", waiting: 1, since: "2026-12-27T09:00:00.000Z" }],
  } });
  const [stuck, coming, ...rest] = (await read()).items;
  assert.deepEqual([stuck!.id, coming!.id, rest.length], ["store.state-source/stuck", "store.state-source/missing", 0]);
  assert.deepEqual([stuck!.bucket, stuck!.title, stuck!.reason, stuck!.action!.target], ["blocked", storeModule.name, says, storeDiagnostics.id]);
  assert.deepEqual([coming!.bucket, coming!.since, coming!.reason], ["syncing", "2026-12-27T09:00:00.000Z", {
    zh: "有 3 处修改在等它们的上一步，到了会自动继续。", en: "3 changes wait for the step before. It goes on by itself once that has arrived.",
  }]);
  now.health = { ...healthy, held: [1, 2, 3].map(n => ({ path: `Orbit-Ob/log/${n}.jsonl`, why: "too-large", says })) };
  assert.deepEqual((await read()).items.map(one => one.reason), [{ zh: says.zh + "另有 2 项。", en: says.en + " And 2 more." }]);
  now.health = healthy;
  assert.deepEqual((await read()).items, []);
});

test("a dead record of the store appears on a state page held open and goes once it can be read again", FEATURE, async t => {
  const world = new World(3), now = { health: healthy };
  let publish: ((count: number, newer?: boolean) => void) | undefined;
  const inspection: StoreInspection = {
    health: async () => now.health, logStats: () => ({ files: 1, totalBytes: 10, largestBytes: 10, limitBytes: 1_000, carrierKind: "none" }),
    collections: () => [], legacyFolders: async () => [], readReadme: async () => undefined, writeReadme: async () => undefined,
  };
  class Desk extends Device {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, language: "en", services: [...base.services ?? [], offer(storeInspection, inspection), offer(recordHealth, {
        version: "0.1.0-dev.24", watch(show) { publish = show; show(0); return () => { publish = undefined; }; },
      })] };
    }
  }
  const device = new Desk(world, [logs, store, { of: systemModule, load: () => import("../../../src/modules/system/index.ts") }], "ada");
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("logs").start());
  await world.finish(orbit.part("system").start());
  const shown: string[][] = [];
  let stop = orbit.me.answer(getState, {}, state => { shown.push(state.items.map(one => one.id)); });
  orbit.me.on(stateChanged, () => { stop(); stop = orbit.me.answer(getState, {}, state => { shown.push(state.items.map(one => one.id)); }); });
  t.after(() => stop());
  await world.run();
  assert.deepEqual(shown.at(-1), []);
  now.health = { ...healthy, aside: [{ path: "log/stranger/joined.jsonl", why: "altered", says: { zh: "记录已损坏", en: "Altered record" } }] };
  publish?.(1, false);
  await world.run();
  assert.deepEqual(shown.at(-1), ["store.state-source/stuck"]);
  now.health = healthy;
  publish?.(0, false);
  await world.run();
  assert.deepEqual(shown.at(-1), []);
  assert.equal(shown.length >= 3, true);
});

test("a source that throws or gives something else is named and written down once; the others still answer", FEATURE, async t => {
  let sound = false;
  const { world, orbit, read } = await desk(t, [
    source("angry", { read: () => { if (sound) return []; throw new Error("cannot open /Users/ada/Private/plan.md"); } }),
    source("odd", { read: () => [entry("x", "asleep" as never)] }),
    source("closed", { read: async () => { throw new Refusal("off", { zh: "它已关闭。", en: "It is switched off." }); } }),
    source("demo", { read: () => [entry("run", "running")] }),
  ]);
  const state = await read();
  assert.deepEqual(state.items.map(one => one.id), ["demo.state/run"]);
  assert.deepEqual(state.missing, [
    { source: "angry.state", why: "Its state can't be read right now." }, { source: "closed.state", why: "It is switched off." }, { source: "odd.state", why: "Its state can't be read right now." },
  ]);
  await read();
  await world.run();
  const written = () => [...orbit.me.all(incidentDays)].flatMap(day => Object.values(day.entries)).map(one => [one.where, one.code]).sort();
  assert.deepEqual(written(), [["angry.state", "state-unread"], ["odd.state", "state-unread"]]);
  sound = true;
  assert.equal((await read()).missing.length, 2);
  sound = false;
  await read();
  await world.run();
  assert.equal(written().length, 3);
});

test("in Chinese the reason why a source is missing is Chinese", FEATURE, async t => {
  const { read } = await desk(t, [source("angry", { read: () => { throw new Error("no"); } })], { language: "zh" });
  assert.deepEqual((await read()).missing, [{ source: "angry.state", why: "暂时无法读取它的状态。" }]);
});

test("something private reaches the person and his own chat, not an answer that others read", FEATURE, async t => {
  let entrance!: AgentEntry;
  const agent = contract({ id: "agent", name: { zh: "Agent", en: "Agents" }, uses: [agentEntry] });
  const { world, orbit, read } = await desk(t, [
    { of: agent, load: async () => ({ default: implement(agent, context => { entrance = context.use(agentEntry); return {}; }) }) },
    source("demo", { read: () => [entry("open", "running"), entry("mine", "blocked", { private: true })] }),
    source("angry", { read: () => { throw new Error("Private meeting with Terry"); } }),
  ]);
  await world.finish(orbit.part("agent").start());
  const run = (at: "own-chat" | `comment:${string}`) => entrance.open({ from: orbit.me, agent: { id: "alphaino" }, signal: new AbortController().signal, bounds: () => ({ yes: true }), answer: { at } });
  const seen = async (at: "own-chat" | `comment:${string}`) => { const { out } = await world.finish(run(at).call(getState, {})); return [out.items.map(one => one.id), out.counts.blocked]; };
  assert.deepEqual((await read()).items.map(one => one.id), ["demo.state/mine", "demo.state/open"]);
  assert.deepEqual(await seen("own-chat"), [["demo.state/mine", "demo.state/open"], 1]);
  assert.deepEqual(await seen("comment:shared"), [["demo.state/open"], 0]);
  const failures = [...orbit.me.all(incidentDays)].flatMap(day => Object.values(day.entries)).filter(one => one.code === "state-unread");
  assert.deepEqual(failures.map(one => [one.private, one.message]), [[true, "Its state can't be read right now."]]);
  const { out } = await world.finish(run("comment:shared").call(listEntries, { kind: "failed" }));
  assert.equal(out.entries.length, 0);
});

test("the state is told anew when a source says so or a record that it read changes, and nothing waits on a clock", FEATURE, async t => {
  const notes = collection({ id: "demo.notes", feature: "demo.source", name: { zh: "记录", en: "Notes" }, key: { id: key("note") }, fields: { title: text(80) } });
  const add = operation({
    id: "demo.add", feature: "demo.source", does: "write", agent: "may", name: { zh: "新建", en: "Add" }, what: { zh: "测试用。", en: "For the test." },
    input: shape({}), writes: [writes(notes, { create: true })], says: () => "demo",
  });
  const move = operation({
    id: "demo.move", feature: "demo.source", does: "read", agent: "may", name: { zh: "触发", en: "Move" }, what: { zh: "测试用。", en: "For the test." }, input: shape({}), output: shape({}),
  });
  const of = contract({
    id: "demo", name: { zh: "测试", en: "Demo" }, collections: [notes], operations: { add, move }, signals: [shifted],
    gives: [give(stateSources, { id: "demo.state", feature: "demo.source", data: { changes: [shifted] } })],
  });
  let phase = "one";
  const { world, orbit } = await desk(t, [{ of, load: async () => ({ default: implement(of, context => ({
    operations: { add(tx) { tx.create(notes, { title: "A" }); }, move: () => { context.emit(shifted, null); return {}; } },
    gives: { "demo.state": { read: eye => [entry(phase, "running"), ...[...eye.all(notes)].map(one => entry(one.id, "waiting"))] } },
  })) }) }]);
  const shown: number[] = [];
  let told = 0;
  orbit.me.on(stateChanged, () => { told++; });
  const stop = orbit.me.answer(getState, {}, state => { shown.push(state.items.length); });
  await world.run();
  assert.deepEqual([shown, told], [[1], 0]);
  await world.finish(orbit.me.call(add, {}));
  assert.deepEqual([shown, told], [[1, 2], 0]);
  phase = "two";
  await world.finish(orbit.me.call(move, {}));
  assert.deepEqual([told, orbit.count().timers], [1, 0]);
  stop();
});

test("a long list is cut at its limit and still counted whole", FEATURE, async t => {
  const { read } = await desk(t, [source("demo", { read: () => Array.from({ length: logLimits.stateItems + 5 }, (_, n) => entry("n" + n, "running")) })]);
  const state = await read();
  assert.deepEqual([state.items.length, state.counts.running], [logLimits.stateItems, logLimits.stateItems + 5]);
});
