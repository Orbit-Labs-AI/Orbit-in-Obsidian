import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { Store, type Place, type Surroundings } from "../../../server/telemetry/store.ts";
import { builds } from "../../shared/usage/examples.ts";

export const tags = ["telemetry.send"];
/** The folder itself, wherever it lies. Only the check with a disk image has a disk to look for. */
export const pin = async (folder: string): Promise<string> => folder;
export const map = JSON.stringify({ version: 3, sources: ["../src/task.ts"], sourcesContent: ["throw new Error(title);"], names: [], mappings: ";AAAA" });

export async function scratch(t: TestContext): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "orbit-pulse-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}
export async function newStore(t: TestContext, more: Surroundings = {}): Promise<{ store: Store; place: Place; again: () => Store }> {
  const place = { folder: join(await scratch(t), "orbit-pulse"), store: "4f2d", spare: 0 };
  await Store.create(place, { pin });
  const again = (): Store => new Store(place, { pin, ...more }), store = again();
  for (const build of Object.values(builds)) {
    await store.addBuild(JSON.stringify(build), map);
    if (build.ended) await store.endBuild(build.version);
  }
  return { store, place, again };
}
/** Every line of every day, as it lies on the disk. */
export async function linesOf(folder: string): Promise<string[]> {
  const files = await Promise.all((await readdir(folder + "/raw")).sort().map(name => readFile(folder + "/raw/" + name, "utf8")));
  return files.flatMap(text => text.split("\n")).filter(line => line !== "");
}
let count = 0;
export const newId = (): string => (++count).toString(16).padStart(32, "0");
export const at = (day: string, time = "12:00:00"): number => Date.parse(day + "T" + time + "Z");
export async function all<T>(from: AsyncIterable<T>): Promise<T[]> {
  const found: T[] = [];
  for await (const one of from) found.push(one);
  return found;
}
