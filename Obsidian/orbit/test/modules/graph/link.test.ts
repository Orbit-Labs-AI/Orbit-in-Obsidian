import { ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { createTask, tasks, type TaskKey } from "../../../src/contracts/task.ts";
import { makeTies } from "../../../src/modules/graph/link.ts";
import { holds } from "../../../src/modules/graph/ties.ts";
import type { Seat } from "../../../src/modules/graph/seat.ts";
import { state, type Entries } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { index, taskModules } from "../task/fixture.ts";

test("makeTies validates cycles, rights and duplicates, and writes/removes relations via seat.does", { tags: ["graph.connect-by-line", "graph.remove-line"] }, async () => {
  const world = new World(7);
  const orbit = await new Device(world, [...taskModules], "ada").open();
  await world.finish(orbit.part("task").start());
  const { me } = orbit;
  const make = async (title: string, more: object = {}) =>
    (await world.finish(me.call(createTask, { title, ...more }))).out.tasks[0] as TaskKey;

  const a = await make("Alpha");
  const b = await make("Beta");
  const readSig = state(index(me));
  const refresh = () => { readSig.value = index(me); };
  const rowsSig = state({ rows: [], id: (r: unknown) => String(r), name: (r: unknown) => String(r), label: ["任务", "Tasks"], empty: ["空", "Empty"] } as unknown as Entries<unknown>);
  const seat: Seat = {
    rows: rowsSig,
    read: readSig,
    async does(_about, what) {
      await world.finish(me.call(what.by, what.input, { expect: what.expect }));
      refresh();
      return true;
    },
  };

  const stay = { may: me.may.bind(me), workspace: me.workspace } as unknown as Parameters<typeof makeTies>[1];
  const ties = makeTies(seat, stay);
  strictEqual(ties.kinds.length, 3);
  strictEqual(ties.may({ kind: "blocks", from: a, to: b }), true);

  const drew = await ties.draw({ kind: "blocks", from: a, to: b }, new Event("click"));
  strictEqual(drew, true);
  ok(me.get(tasks, b)!.prerequisites.includes(a), "A->B Finish this first makes B wait for A");
  strictEqual(holds({ kind: "blocks", from: a, to: b }, readSig.peek()), true);

  const dup = ties.may({ kind: "blocks", from: a, to: b });
  ok(dup !== true, "existing relation is refused");

  const cycle = ties.may({ kind: "blocks", from: b, to: a });
  ok(cycle !== true && cycle[1].includes("Alpha") && cycle[1].includes("Beta"), "cycle names titles");

  strictEqual(ties.mayRemove({ kind: "blocks", from: a, to: b }), true);
  const removed = await ties.remove({ kind: "blocks", from: a, to: b }, new Event("click"));
  strictEqual(removed, true);
  strictEqual(holds({ kind: "blocks", from: a, to: b }, readSig.peek()), false);
});
