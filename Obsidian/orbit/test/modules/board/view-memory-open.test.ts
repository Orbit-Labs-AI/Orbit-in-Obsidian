import assert from "node:assert/strict";
import { test } from "node:test";
import { boardLink, boardMain, boardModule, createView, openBoard } from "../../../src/contracts/board.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import { offer, Orbit, ways, type Json, type Module } from "../../../src/kernel/index.ts";
import { Opened } from "../../../src/modules/board/view/opened.ts";
import { folding } from "../../../src/ui/folds.ts";
import { screens, state, linkAddress, readLink } from "../../../src/ui/index.ts";
import { goes, type Offers } from "../../../src/ui/shell/ways.ts";
import { World, Device } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { boardOn } from "./stand.ts";

const mods: readonly Module[] = [
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: boardModule, load: () => import("../../../src/modules/board/index.ts") },
];

async function rig() {
  const world = new World(17), dom = domHost(), opened: { id: string; input: unknown }[] = [], wayItems: Parameters<typeof goes>[1][] = [];
  let orbit!: Orbit;
  const device = new Device(world, mods, "ada");
  const base = device.setup();
  device.setup = () => ({
    ...base,
    workspace: { kind: "solo", name: "Spring Vault" },
    services: [...(base.services ?? []), offer(screens, {
      host: dom.host, here: dom.ground, note: state(null),
      notes: { picked: () => null, cursor: () => null, text: async () => null, show: async () => "shown" },
      open: async (what: { id: string }, input?: Json) => { opened.push({ id: what.id, input }); },
      lines: () => [], stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal), again() {}, pressed: () => orbit.press(),
    } as never)],
  });
  orbit = await world.finish(Orbit.open(device.host(), device.modules, device.setup()));
  orbit.me.items(ways, all => { wayItems.splice(0, wayItems.length, ...all); });
  for (const name of ["project", "task", "detail", "board"]) await world.finish(orbit.part(name).start());
  const drive = async <T>(work: PromiseLike<T>): Promise<T> => {
    let done = false, out!: T, err: unknown;
    Promise.resolve(work).then(value => { done = true; out = value; }, error => { done = true; err = error; });
    for (let i = 0; i < 300 && !done; i++) {
      for (let j = 0; j < 12; j++) await Promise.resolve();
      if (done) break;
      dom.clock.pass(30); dom.flushFrames();
      await new Promise(resolve => setImmediate(resolve));
      if (done) break;
      await world.run(world.now + 8);
    }
    if (!done) throw new Error("board step did not finish");
    if (err) throw err;
    return out;
  };
  const offers: Offers = { orbit, dialogs: [], open: async () => {} };
  const pressWay = (way: Parameters<typeof goes>[1], about?: Json) => {
    const go = goes(offers, way, about);
    assert.equal(typeof go, "function");
    return drive((go as (press: ReturnType<Orbit["press"]>) => Promise<unknown>)(orbit.press()));
  };
  return { world, dom, orbit, opened, wayItems, drive, offers, pressWay };
}

test("board.open opens from command, ribbon and links including earlier board links, starts with Today and returns as left", { tags: ["board.open"] }, async () => {
  const { world, dom, orbit, opened, wayItems, drive, pressWay } = await rig();
  try {
    const cmd = wayItems.find(w => w.module === "board" && w.id === openBoard.id && w.data.kind === "command")!;
    const ribbon = wayItems.find(w => w.id === "board.ribbon")!;
    const linkWay = wayItems.find(w => w.id === boardLink.id)!;
    assert.ok(cmd && ribbon && linkWay);

    await pressWay(cmd);
    assert.equal(opened.at(-1)?.id, boardMain.id);
    await pressWay(ribbon);
    assert.equal(opened.at(-1)?.id, boardMain.id);

    const direct = await drive(orbit.me.call(openBoard, { start: "all", view: { layout: "table" } }));
    assert.equal(direct.out.shown, "here");
    assert.deepEqual(opened.at(-1), { id: boardMain.id, input: { start: "all", view: { layout: "table" } } });

    const addr = linkAddress(boardLink, { start: "all", view: { layout: "list", filters: { priority: ["high"] } } }, orbit.me.workspace.name);
    const parsed = readLink(boardLink, addr);
    assert.deepEqual(parsed, { start: "all", view: { layout: "list", filters: { priority: ["high"] } } });
    await pressWay(linkWay, parsed as Json);
    assert.equal(opened.at(-1)?.id, boardMain.id);
    assert.deepEqual(opened.at(-1)?.input, { start: "all", view: { layout: "list", filters: { priority: ["high"] } } });

    const oldTasks = boardLink.data.readOld!({ panel: "tasks" }, "solo")!;
    assert.deepEqual(oldTasks, { open: "board" });
    const oldBoardLinkInput = readLink(boardLink, { ...oldTasks, vault: orbit.me.workspace.name });
    assert.deepEqual(oldBoardLinkInput, {});
    const beforeOld = opened.length;
    await pressWay(linkWay, oldBoardLinkInput as Json);
    assert.equal(opened.length, beforeOld + 1);
    assert.equal(opened.at(-1)?.id, boardMain.id);
    assert.deepEqual(boardLink.data.readOld!({ task: "abc123" }, "solo"), { open: "item", item: "task:abc123" });
    assert.deepEqual(boardLink.data.readOld!({ review: "Notes/Plan.md" }, "solo"), { open: "review", path: "Notes/Plan.md" });
    assert.equal(boardLink.data.readOld!({ unknown: "1" }, "solo"), null);
    assert.equal(boardLink.data.readOld!({ member: "bad<name>" }, "team"), null);

    const fresh = () => {
      const ctrl = new AbortController();
      const lifeObj = dom.life.child();
      const call = async () => { throw new Error("unused"); };
      const openedTab = new Opened(orbit.stay(orbit.me, ctrl.signal), lifeObj, call as never, orbit.store.device, undefined, undefined);
      return { openedTab, close: () => { ctrl.abort(); lifeObj.end(); } };
    };
    const first = fresh();
    assert.equal(first.openedTab.today.peek(), true, "first open with nothing left starts with Today");
    first.openedTab.select("all");
    first.openedTab.view.value = { layout: "table", group: "project", filters: { priority: ["high"] } };
    await drive(first.openedTab.keep());
    first.close();

    const again = fresh();
    assert.equal(again.openedTab.today.peek(), false);
    assert.equal(again.openedTab.start.peek(), "all");
    assert.equal(again.openedTab.view.peek().layout, "table");
    assert.deepEqual(again.openedTab.view.peek().filters?.priority, ["high"]);
    again.close();

    const agent = orbit.as({ person: "ada", agent: { id: "alphaino" } }, "agent");
    const beforeAgent = opened.length;
    const offered = await drive(agent.call(openBoard, {}));
    assert.equal(offered.out.shown, "offered");
    assert.equal(opened.length, beforeAgent, "an agent openBoard only offers and never opens the board itself");
  } finally {
    dom.life.end();
  }
});

test("board.device-view keeps layout, fields, grouping, order, search, filters, widths and collapsed groups on this device for each view", { tags: ["board.device-view"] }, async () => {
  const world = new World(31), device = new Device(world, mods, "ada");
  const orbit = await device.open(), { me } = orbit;
  for (const name of ["project", "task", "detail", "board"]) await world.finish(orbit.part(name).start());
  const kept = new Map<string, unknown>();
  const host = { keep: { read: (k: string) => kept.get(k) ?? null, write: (k: string, v: unknown) => { kept.set(k, v); return true; } } } as never;

  const openBoardOn = (input?: object) => {
    const ctrl = new AbortController(), stops: (() => void)[] = [];
    const board = boardOn(orbit, me, ctrl.signal, stops, input, kept);
    return { board, close: () => { ctrl.abort(); for (const stop of stops) stop(); } };
  };
  const first = openBoardOn();
  await world.run();
  first.board.show("table");
  first.board.set({ group: "priority", fields: ["status", "priority"], order: [{ field: "title", direction: "desc" }], filters: { priority: ["high"] }, search: "plates" });
  first.board.widths.value = { title: 320, status: 110 };
  const place = first.board.place("list");
  folding(host, place).set("group\npriority:high", false);
  await world.finish(first.board.opened.keep());
  await world.run();
  first.close();

  const again = openBoardOn();
  await world.run();
  const view = again.board.opened.view.peek();
  assert.deepEqual([view.layout, view.group, view.fields, view.order, view.filters?.priority, view.search], ["table", "priority", ["status", "priority"], [{ field: "title", direction: "desc" }], ["high"], "plates"]);
  assert.deepEqual(again.board.widths.peek(), { title: 320, status: 110 });
  assert.equal(folding(host, again.board.place("list")).folds.peek().get("group\npriority:high"), false);
  again.close();

  const { out: { view: viewKey } } = await world.finish(me.call(createView, { name: "Second view", view: { layout: "list" } }));
  const otherView = openBoardOn({ start: viewKey });
  await world.run();
  assert.notEqual(otherView.board.opened.start.peek(), "all");
  assert.deepEqual(otherView.board.widths.peek(), {}, "widths are kept per view on this device");
  assert.equal(folding(host, otherView.board.place("list")).folds.peek().get("group\npriority:high"), undefined);
  otherView.close();

  const otherPerson = boardOn(orbit, orbit.as({ person: "bob" }, "window"), new AbortController().signal, [], undefined, kept);
  await world.run();
  assert.deepEqual(otherPerson.widths.peek(), {}, "widths are kept per person on this device");
});
