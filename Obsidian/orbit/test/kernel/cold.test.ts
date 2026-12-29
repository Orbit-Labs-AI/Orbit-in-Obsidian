import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assertLocalBudget } from "../kit/timing.ts";
import { changeTask, createTask, tasks } from "../kit/world/contracts/tasks.ts";
import { digest, Orbit, type Disk } from "../../src/kernel/index.ts";
import { modules } from "../kit/world/modules/index.ts";
import { host, setup } from "../kit/world/platform/desktop/node.ts";

const COUNT = 10_000;
const counted = (disk: Disk): Disk & { readonly reads: string[]; characters: number } => {
  const watched = { ...disk, reads: [] as string[], characters: 0, read: async (path: string) => { watched.reads.push(path); const text = await disk.read(path); watched.characters += text?.length ?? 0; return text; } };
  return watched;
};
const middle = (times: number[]): number => times.sort((a, b) => a - b)[times.length >> 1]!;

test("ten thousand tasks: a cold start reads the local image and only what is new; every click is cheap", { tags: ["store.parsed-index", "store.device-caches", "store.view-snapshots", "store.task-history-pack"] }, async context => {
  const root = await mkdtemp(join(tmpdir(), "orbit-cold-")), open = new Set<Orbit>();
  const rows = ({ store }: Orbit): string => digest(JSON.stringify([...store.table(tasks).all()].sort((a, b) => a.id < b.id ? -1 : 1)));
  try {
    const opened = async (local = "local"): Promise<{ orbit: Orbit; disk: ReturnType<typeof counted>; own: ReturnType<typeof counted>; ms: number; all: number }> => {
      const real = host(join(root, "vault"), join(root, local)), disk = counted(real.disk), own = counted(real.local), start = performance.now();
      const orbit = await Orbit.open({ ...real, disk, local: own }, modules, setup(join(root, "vault")));
      open.add(orbit);
      await orbit.part("tasks").start();
      const first = [...orbit.store.table(tasks).all()].length, ms = performance.now() - start;
      await orbit.caughtUp();
      return { orbit, disk, own, ms, all: first + [...orbit.store.table(tasks).all()].length && performance.now() - start };
    };
    const first = await opened();
    const made = await Promise.all(Array.from({ length: COUNT }, (_, i) => first.orbit.me.call(createTask, { title: `Task number ${i}`, due: `2027-0${1 + i % 9}-1${i % 10}`, people: [`person${i % 7}`], body: `Text of task ${i}. `.repeat(20) })));
    const { me } = first.orbit, clicks: number[] = [];
    for (let i = 0; i < 2000; i++) { const start = performance.now(); void me.call(changeTask, { id: made[i * 3]!.out.id, status: i % 2 ? "doing" : "done" }); clicks.push(performance.now() - start); }
    await first.orbit.still();
    const state = rows(first.orbit);
    await first.orbit.close();

    const again = await opened();
    deepStrictEqual(again.disk.reads, [], "nothing new, so no file of the vault is read");
    const receipts = again.own.reads.filter(path => path === "kernel/delivered.json");
    ok(receipts.length <= 1 && again.own.reads.length - receipts.length <= 3, again.own.reads.join());
    strictEqual(rows(again.orbit), state);
    const scans: number[] = [];
    for (let i = 0; i < 21; i++) { const start = performance.now(); [...again.orbit.store.table(tasks).all()].filter(task => task.status !== "done" && task.people.includes("person3")).sort((a, b) => a.due! < b.due! ? -1 : 1).slice(0, 100); scans.push(performance.now() - start); }
    for (let i = 0; i < 5; i++) await again.orbit.me.call(createTask, { title: `New ${i}` });

    const other = await opened("another device");
    strictEqual([...other.orbit.store.table(tasks).all()].length, COUNT + 5);
    await again.orbit.close();
    await other.orbit.me.call(createTask, { title: "From elsewhere" });
    const later = await opened();
    deepStrictEqual([later.disk.reads.length, [...later.orbit.store.table(tasks).all()].length], [1, COUNT + 6], "one new file, one read");

    const heap = process.memoryUsage().heapUsed / 2 ** 20;
    assertLocalBudget(context, middle(clicks), 1, "click through the gate");
    assertLocalBudget(context, middle(scans), 16, "filter and sort 10,000 tasks");
    context.diagnostic(`first rows after ${again.ms.toFixed(0)} ms with the image, ${other.all.toFixed(0)} ms from the files alone; one click ${(middle(clicks) * 1000).toFixed(0)} µs; filter and sort ${middle(scans).toFixed(1)} ms; image ${(again.own.characters / 2 ** 20).toFixed(1)} MB, log ${(other.disk.characters / 2 ** 20).toFixed(1)} MB; heap ${heap.toFixed(0)} MB`);
  } finally {
    for (const orbit of open) await orbit.close();
    await rm(root, { recursive: true, force: true });
  }
});
