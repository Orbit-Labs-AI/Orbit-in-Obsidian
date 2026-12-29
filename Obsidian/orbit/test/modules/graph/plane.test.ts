import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { boardModule } from "../../../src/contracts/board.ts";
import { cardOf, graphModule, listPlaces, moveCards, places } from "../../../src/contracts/graph.ts";
import { createTask, tasks, type TaskKey } from "../../../src/contracts/task.ts";
import { Refusal, type Module } from "../../../src/kernel/index.ts";
import { clampZoom, fitTransform, snapToGrid, visibleCardIds } from "../../../src/ui/parts/plane/plane.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { Device as TeamDevice, taskModules } from "../task/fixture.ts";

class PrivateTeamDevice extends TeamDevice {
  override host() {
    return { ...super.host(), privacy: { git: async () => "excluded" as const, tell: () => {} } };
  }
}

const modules: readonly Module[] = [
  ...taskModules,
  { of: boardModule, load: () => import("../../../src/modules/board/index.ts") },
  { of: graphModule, load: () => import("../../../src/modules/graph/index.ts") },
];

test("moveCards shares positions across two devices, keeps newer team moves on conflict, and isolates private tasks", { tags: ["graph.positions", "graph.whiteboard"] }, async () => {
  const world = new World(11);
  const hub = new Hub(world);
  const adaDev = new PrivateTeamDevice(world, [...modules], "ada");
  const benDev = new PrivateTeamDevice(world, [...modules], "ben");
  const ada = await adaDev.open();
  const ben = await benDev.open();
  await world.finish(ada.part("graph").start());
  await world.finish(ben.part("graph").start());
  const sync = async () => {
    for (let r = 0; r < 2; r += 1) {
      await world.finish(hub.meet(adaDev, "git"));
      await world.run();
      await world.finish(hub.meet(benDev, "git"));
      await world.run();
    }
  };

  const t1 = (await world.finish(ada.me.call(createTask, { title: "One" }))).out.tasks[0] as TaskKey;
  const t2 = (await world.finish(ada.me.call(createTask, { title: "Two" }))).out.tasks[0] as TaskKey;
  const secret = (await world.finish(ada.me.call(createTask, { title: "Secret" }))).out.tasks[0] as TaskKey;
  await sync();
  const secRow = ada.me.get(tasks, secret)!;
  ada.store.table(tasks).rows.get(secret)!.shown = { ...secRow, $: { ...secRow.$, private: true } };

  const m1 = await world.finish(ada.me.call(moveCards, { cards: [{ task: t1, to: { x: 80, y: 120 }, seen: null }] }));
  deepStrictEqual(m1.out, { moved: 1, kept: [] });
  const m2 = await world.finish(ben.me.call(moveCards, { cards: [{ task: t2, to: { x: 400, y: 200 }, seen: null }] }));
  deepStrictEqual(m2.out, { moved: 1, kept: [] });
  await sync();

  const bothOnAda = (await world.finish(ada.me.call(listPlaces, {}))).out.cards;
  strictEqual(bothOnAda.length, 2);

  const conflict = await world.finish(ben.me.call(moveCards, { cards: [{ task: t1, to: { x: 999, y: 999 }, seen: null }] }));
  deepStrictEqual(conflict.out, { moved: 0, kept: [t1] });
  deepStrictEqual(ben.me.get(places, cardOf(t1))?.at, { x: 80, y: 120 });

  await rejects(() => world.finish(ada.me.call(moveCards, {
    cards: [{ task: t1, to: { x: 16, y: 16 }, seen: { x: 80, y: 120 } }, { task: secret, to: { x: 32, y: 32 }, seen: null }],
  })), (err: unknown) => err instanceof Refusal && err.code === "private");

  const privMove = await world.finish(ada.me.call(moveCards, { cards: [{ task: secret, to: { x: 64, y: 96 }, seen: null }] }));
  deepStrictEqual(privMove.out, { moved: 1, kept: [] });
  strictEqual(ada.me.get(places, cardOf(secret))?.$.private, true);
  await sync();
  strictEqual(ben.me.get(places, cardOf(secret)), undefined);
});

test("plane math snaps to 8px, clamps zoom 25%-200%, fits bounds, and culls 2,000 cards to viewport", { tags: ["graph.whiteboard"] }, () => {
  strictEqual(snapToGrid(13), 16);
  strictEqual(clampZoom(0.1), 0.25);
  strictEqual(clampZoom(3.5), 2);
  const positions = new Map<string, { x: number; y: number }>();
  const ids: string[] = [];
  for (let i = 0; i < 2000; i += 1) {
    const id = "t" + i;
    ids.push(id);
    positions.set(id, { x: (i % 50) * 300, y: Math.floor(i / 50) * 140 });
  }
  const visible = visibleCardIds(ids, positions, { x: 0, y: 0 }, 1, { width: 1000, height: 600 });
  ok(visible.length > 0 && visible.length < 100, "culls 2,000 cards to small visible slice");
  const fit = fitTransform([{ x: 0, y: 0 }, { x: 1000, y: 500 }], { width: 800, height: 600 });
  ok(fit.scale >= 0.25 && fit.scale <= 1);
});
