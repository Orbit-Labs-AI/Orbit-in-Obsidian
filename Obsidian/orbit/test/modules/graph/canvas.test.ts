import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { boardModule } from "../../../src/contracts/board.ts";
import { createCanvas, graphModule } from "../../../src/contracts/graph.ts";
import { createTask, tasks, type TaskKey } from "../../../src/contracts/task.ts";
import { files, offer, Refusal, type FileInfo, type Files, type Module, type Setup } from "../../../src/kernel/index.ts";
import { canvasOf } from "../../../src/modules/graph/canvas/build.ts";
import { portableFileName } from "../../../src/shared/path.ts";
import { Device as SoloDevice, World } from "../../kit/world/world.ts";
import { Device as TeamDevice, taskModules } from "../task/fixture.ts";

const modules: readonly Module[] = [
  ...taskModules,
  { of: boardModule, load: () => import("../../../src/modules/board/index.ts") },
  { of: graphModule, load: () => import("../../../src/modules/graph/index.ts") },
];

function memoryFiles(initial: Record<string, string> = {}, raceOnce?: Set<string>): Files & { readonly data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial));
  const infoOf = (path: string): FileInfo => ({ path, folder: false, bytes: data.get(path)?.length ?? 0, changed: 1 });
  return {
    data,
    all: () => [...data.keys()].map(infoOf),
    get: path => data.has(path) ? infoOf(path) : undefined,
    read: async path => data.get(path) ?? "",
    bytes: async path => new TextEncoder().encode(data.get(path) ?? ""),
    async write(path, seen, text) {
      if (raceOnce?.has(path)) { raceOnce.delete(path); data.set(path, "raced"); return false; }
      if (seen === null && data.has(path)) return false;
      data.set(path, text);
      return true;
    },
    move: async () => false,
    trash: async () => {},
  };
}

test("createCanvas excludes private tasks and edges, refuses all-private, sanitizes Windows names, and never overwrites", { tags: ["graph.canvas-export"] }, async () => {
  const world = new World(17);
  const vault = memoryFiles({ "Plan.canvas": "existing" }, new Set(["_CON.canvas"]));
  class CanvasTeamDevice extends TeamDevice {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, privacy: { git: true, tell: true }, services: [...(base.services ?? []), offer(files, vault)] };
    }
  }
  const orbit = await new CanvasTeamDevice(world, [...modules], "ada").open();
  await world.finish(orbit.part("graph").start());

  const a = (await world.finish(orbit.me.call(createTask, { title: "Design *v1*", assignees: [{ to: "person", person: "ada" }] }))).out.tasks[0] as TaskKey;
  const secret = (await world.finish(orbit.me.call(createTask, { title: "Top secret" }))).out.tasks[0] as TaskKey;
  const b = (await world.finish(orbit.me.call(createTask, { title: "Ship", prerequisites: [a, secret] }))).out.tasks[0] as TaskKey;
  const secEntry = orbit.store.table(tasks).rows.get(secret)!;
  secEntry.shown = { ...secEntry.shown!, $: { ...secEntry.shown!.$, private: true } };

  await rejects(() => world.finish(orbit.me.call(createCanvas, { items: [], name: "Empty" })), (e: unknown) => e instanceof Refusal && e.code === "nothing");
  await rejects(() => world.finish(orbit.me.call(createCanvas, { items: [a], name: "   " })), (e: unknown) => e instanceof Refusal && e.code === "unnamed");
  await rejects(() => world.finish(orbit.me.call(createCanvas, { items: [secret], name: "Only private" })), (e: unknown) => e instanceof Refusal && e.code === "private");

  const res = await world.finish(orbit.me.call(createCanvas, { items: [a, secret, b], name: "plan" }));
  strictEqual(res.out.path, "plan 2.canvas", "case-insensitive clash picks numbered name");
  deepStrictEqual(res.out.left, [secret]);
  const parsed = JSON.parse(vault.data.get("plan 2.canvas")!);
  ok(parsed.nodes.some((n: { text?: string }) => n.text?.includes("Snapshot by @ada")));
  ok(parsed.nodes.some((n: { text?: string }) => n.text?.includes("Design \\*v1\\*")));
  ok(!JSON.stringify(parsed).includes("Top secret"), "private title never leaks");
  ok(!JSON.stringify(parsed).includes(secret), "private key never leaks in edges");
  strictEqual(parsed.edges.length, 1);
  strictEqual(parsed.edges[0].toEnd, "arrow");

  const winRes = await world.finish(orbit.me.call(createCanvas, { items: [a], name: "CON" }));
  strictEqual(winRes.out.path, "_CON 2.canvas", "concurrent write collision retries to numbered file without overwriting");
  strictEqual(vault.data.get("_CON.canvas"), "raced");
  strictEqual(portableFileName("NUL"), "_NUL");
  strictEqual(portableFileName("a<b>:c. "), "a_b__c");
});

test("solo canvas export omits logins, assignee captions and Unassigned, and handles up to 200 items", { tags: ["graph.canvas-export"] }, async () => {
  const world = new World(19);
  const vault = memoryFiles();
  class CanvasSoloDevice extends SoloDevice {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, services: [...(base.services ?? []), offer(files, vault)] };
    }
  }
  const orbit = await new CanvasSoloDevice(world, [...modules], "me").open();
  await world.finish(orbit.part("graph").start());
  const t = (await world.finish(orbit.me.call(createTask, { title: "Solo note" }))).out.tasks[0] as TaskKey;
  const res = await world.finish(orbit.me.call(createCanvas, { items: [t], name: "My Board" }));
  const raw = vault.data.get(res.out.path)!;
  ok(!raw.includes("Unassigned") && !raw.includes("@me"), "solo omits login and Unassigned");

  const many = Array.from({ length: 200 }, (_, i) => ({ key: "task:" + i, kind: "task", title: "Task " + i, status: "todo", assignees: [], prerequisites: [] }));
  const doc = canvasOf(many, { title: "Full 200", solo: true });
  ok(doc.nodes.length >= 201);
});
