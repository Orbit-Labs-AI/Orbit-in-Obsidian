import assert from "node:assert/strict";
import { test } from "node:test";
import { collection, contract, implement, key, operation, Orbit, shape, switchModule, text, view, views, writes, type Contract, type Module, type Setup, type Stay } from "../../../src/kernel/index.ts";
import { state } from "../../../src/ui/component.ts";
import { giftKey, stage, type Declared, type Kernel } from "../../../src/ui/shell/stage.ts";
import { createTask, taskBoard, taskPart } from "../../kit/world/contracts/tasks.ts";
import { modules } from "../../kit/world/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../dom-host.ts";

const named = (en: string, zh: string) => ({ name: { en, zh }, what: { en, zh } });
const maintainer = { workspace: "team", role: "maintainer" } as const;
const inTeam: Setup = { workspace: { kind: "team", name: "Studio" }, environment: { role: "maintainer" } };

/** What the shell does between a running kernel and the places where its pages stand. */
async function open(all: readonly Module[], setup?: Setup) {
  const world = new World(101), mac = new Device(world, all), ui = domHost(), closing = new AbortController();
  const orbit = await world.finish(Orbit.open(mac.host(), all, { ...mac.setup(), ...setup }));
  const given = state<ReadonlySet<string> | null>(null), turn = state(0), shell = orbit.stay(orbit.me, closing.signal);
  shell.items(views, items => { given.value = new Set(items.map(({ id }) => giftKey({ kind: "view", id }))); });
  shell.rights(() => { turn.value += 1; });
  const kernel: Kernel = { orbit: state(orbit), given, broken: state(new Set<string>()), turn, belongs: () => true, front: () => undefined, go: async () => {} };
  return {
    world, orbit,
    show(of: Contract, what: Declared["what"], input?: unknown) {
      const place = ui.win.document.createElement("div"), tab = new AbortController();
      stage(ui.host, kernel, () => orbit.press(), place, { module: of.id, what }, { signal: tab.signal, input, title() {}, close() {}, draw: (code, screen, stay) => code(screen, stay) });
      return { place, close: () => { tab.abort(); } };
    },
    async still() { await world.finish(orbit.still()); await world.run(world.now + 100); assert.deepEqual(ui.errors, []); },
    async close() { closing.abort(); ui.dispose(); await world.finish(orbit.close()); },
  };
}

function page() {
  const seen: string[] = [];
  return { seen, draw: (_: unknown, stay: Stay) => {
    seen.push("opens");
    stay.leaving(() => { seen.push("leaves"); });
    stay.signal.addEventListener("abort", () => { seen.push("ends"); }, { once: true });
  } };
}

test("a page whose role is taken away leaves, ends and says why, and is back by itself with the role", async () => {
  const drafts = collection({ id: "office.drafts", feature: "office.desk", place: "device", key: { id: key("draft") }, fields: { body: text(200) } });
  const keep = operation({
    id: "office.keep", feature: "office.desk", does: "write", agent: "may", silent: true, ...named("Keep a draft", "保存草稿"),
    input: shape({ body: text(200) }), output: shape({ id: key("draft") }), writes: [writes(drafts, { create: true })],
  });
  const desk = view({ id: "office.desk", feature: "office.desk", icon: "shield", place: "main", name: { en: "Desk", zh: "工作台" } });
  const sign = view({ id: "hall.sign", feature: "hall.sign", icon: "key", place: "main", when: maintainer, name: { en: "Sign", zh: "告示" } });
  const office = contract({ id: "office", when: maintainer, ...named("Office", "办公室"), collections: [drafts], operations: { keep }, gives: [desk] });
  const hall = contract({ id: "hall", fixed: true, ...named("Hall", "大厅"), gives: [sign] });
  const atDesk = page(), atSign = page();
  let stopped = 0;
  const { world, orbit, show, still, close } = await open([
    { of: office, load: async () => ({ default: implement(office, context => {
      context.defer(() => { stopped += 1; });
      return { operations: { keep: (tx, { body }) => ({ id: tx.create(drafts, { body }) }) }, gives: { "office.desk": atDesk.draw } };
    }) }) },
    { of: hall, load: async () => ({ default: implement(hall, () => ({ gives: { "hall.sign": atSign.draw } })) }) },
  ], inTeam);
  const first = show(office, desk), second = show(hall, sign);
  await still();
  const { out: { id } } = await world.finish(orbit.me.call(keep, { body: "not sent yet" }));
  assert.deepEqual([atDesk.seen, atSign.seen, stopped], [["opens"], ["opens"], 0]);

  orbit.setRole(undefined);
  await still();
  assert.deepEqual([atDesk.seen, atSign.seen, stopped], [["opens", "leaves", "ends"], ["opens", "leaves", "ends"], 1]);
  assert.deepEqual([first.place.textContent, second.place.textContent], ["Desk is not available here.", "Sign is not available here."]);
  await assert.rejects(world.finish(orbit.me.call(keep, { body: "too late" })), { code: "off" });

  orbit.setRole("maintainer");
  await still();
  assert.deepEqual([atDesk.seen.slice(3), atSign.seen.slice(3)], [["opens"], ["opens"]]);
  assert.deepEqual([first.place.textContent, second.place.textContent, orbit.me.get(drafts, id)?.body], ["", "", "not sent yet"]);
  first.close();
  second.close();
  await still();
  assert.deepEqual([atDesk.seen.slice(3), atSign.seen.slice(3)], [["opens", "leaves", "ends"], ["opens", "leaves", "ends"]]);
  await close();
});

test("a page is never drawn when its role is taken away while its module still loads", async () => {
  const slow = view({ id: "slow.page", feature: "slow.page", icon: "key", place: "main", when: maintainer, name: { en: "Slow page", zh: "慢页面" } });
  const of = contract({ id: "slow", fixed: true, ...named("Slow", "延迟"), gives: [slow] }), loaded = Promise.withResolvers<void>(), at = page();
  const { orbit, show, still, close } = await open([{ of, load: async () => { await loaded.promise; return { default: implement(of, () => ({ gives: { "slow.page": at.draw } })) }; } }], inTeam);
  const { place } = show(of, slow);
  await Promise.resolve();
  assert.equal(orbit.part("slow").state, "starting");
  orbit.setRole(undefined);
  loaded.resolve();
  await still();
  assert.deepEqual([orbit.part("slow").state, at.seen, place.textContent], ["running", [], "Slow page is not available here."]);
  await close();
});

test("a page that is opened ten times, while its module is switched off and on, leaves no watches or scheduled work", async () => {
  const { world, orbit, show, still, close } = await open(modules), drawn: number[] = [];
  await world.finish(orbit.part("tasks").start());
  await still();
  const before = orbit.count();
  for (let i = 0; i < 10; i++) {
    const { place, close: shut } = show(taskPart, taskBoard, { show: (rows: readonly unknown[]) => { drawn.push(rows.length); } });
    await still();
    await world.finish(orbit.me.call(createTask, { title: "Cycle " + i }));
    await still();
    assert.equal(drawn.at(-1), i + 1);
    for (const on of [false, true]) {
      await world.finish(orbit.me.call(switchModule, { module: "tasks", on, for: "person" }, { press: orbit.press() }));
      await still();
      assert.equal(place.textContent!.includes("Tasks is switched off."), !on);
    }
    shut();
  }
  await still();
  const after = orbit.count();
  for (const what of ["jobs", "timers", "frames", "lives", "hears", "watching"]) assert.equal(after[what], before[what], what);
  await close();
});
