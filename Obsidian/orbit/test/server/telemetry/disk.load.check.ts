import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { serve } from "../../../server/telemetry/server.ts";
import { pinned, Refusal, Store, Unavailable } from "../../../server/telemetry/store.ts";
import { run } from "../../../server/telemetry/pulse.ts";
import { builds } from "../../shared/usage/examples.ts";
import { ask, full, portOf, send, signIn, text, words } from "./http.ts";
import { lock } from "../../../server/telemetry/settings.ts";
import { linesOf, map } from "./kit.ts";

/** Real APFS images of 40 MB, mounted in a folder of the test. No other volume is touched. Needs macOS. */
const hdiutil = async (...args: string[]): Promise<string> => (await promisify(execFile)("hdiutil", args)).stdout;
interface Disk { attach(): Promise<void>; detach(): Promise<void> }
async function image(folder: string, name: string, mount: string): Promise<Disk> {
  const file = folder + "/" + name + ".dmg";
  let device: string | undefined;
  await hdiutil("create", "-quiet", "-size", "40m", "-fs", "APFS", "-volname", "orbit-pulse-" + name, file);
  return {
    async attach() {
      const said = await hdiutil("attach", file, "-nobrowse", "-noautofsck", "-noverify", "-mountpoint", mount);
      device = /^\/dev\/disk\d+/m.exec(said)![0];
    },
    async detach() { if (device) await hdiutil("detach", device, "-force", "-quiet"); device = undefined; },
  };
}
const usable = (folder: string): Promise<string[]> => readdir(folder, { recursive: true }).then(names => names.sort());
const day = new Date().toISOString().slice(0, 10);

test("a disk that is torn out while messages come, exchanged or full never costs a confirmed message or writes beside it", { tags: ["telemetry.send"], timeout: 120_000 }, async t => {
  const scratched = await mkdtemp(join(tmpdir(), "orbit-pulse-disk-")), mount = scratched + "/Data", folder = mount + "/orbit-pulse", settings = scratched + "/settings.json", said: string[] = [];
  await mkdir(mount);
  const own = await image(scratched, "own", mount), other = await image(scratched, "other", mount);
  let server: Server | undefined;
  // In one step, because the folder can only go after the disks, whatever went wrong.
  t.after(async () => {
    server?.closeAllConnections();
    server?.close();
    for (const disk of [own, other]) await disk.detach();
    await rm(scratched, { recursive: true, force: true });
  });
  const pulse = (...args: string[]): ReturnType<typeof run> => run([...args, "--settings", settings], line => said.push(line));
  await rejects(pulse("init", folder, "--spare", "0"), Refusal);
  deepStrictEqual(await readdir(mount), []);

  await own.attach();
  await pulse("init", folder, "--spare", "0");
  const place = JSON.parse(await readFile(settings, "utf8")) as { folder: string; store: string; spare: number }, store = new Store(place);
  await store.addBuild(JSON.stringify(builds[full.version]), map);
  await cp(folder, scratched + "/copy", { recursive: true });
  await own.detach();

  // What a disk of the same name can leave behind, down to the right number. It lies under the mount and is there the moment the disk is gone.
  await cp(scratched + "/copy", folder, { recursive: true });
  const left = await usable(folder);
  await own.attach();

  // The worst moment: the disk goes after the store has looked at it and before it writes.
  const late = new Store(place, { pin: async at => { const path = await pinned(at); await own.detach(); return path; } });
  await rejects(late.take(text({ day })), Unavailable);
  deepStrictEqual(await usable(folder), left);
  await own.attach();

  let clock = 0;
  const phrase = await lock(words), log: string[] = [];
  server = serve({ store, phrase: async () => phrase, log: line => log.push(line), now: () => clock += 200 }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = portOf(server), taken: string[] = [], waiting: string[] = [];
  let going = true, later = 0;
  const senders = Array.from({ length: 12 }, async () => {
    while (going) {
      const body = waiting.pop() ?? text({ day }), { status } = await send(port, body);
      if (status === 204) taken.push(body); else { strictEqual(status, 503); waiting.push(body); later++; }
    }
  });
  const until = async (holds: () => boolean): Promise<void> => {
    for (let i = 0; !holds(); i++) { ok(i < 1_000, "It did not happen within ten seconds: " + log.join(", ")); await new Promise(resolve => { setTimeout(resolve, 10); }); }
  };
  for (let round = 0; round < 4; round++) {
    const before = taken.length;
    await until(() => taken.length > before + 40);
    await own.detach();
    const missed = later;
    await until(() => later > missed + 20);
    deepStrictEqual(await usable(folder), left);
    strictEqual((await ask(port, "GET", "/health")).status, 503);
    await own.attach();
  }
  const last = taken.length;
  await until(() => taken.length > last + 40);
  going = false;
  await Promise.all(senders);
  for (const body of waiting.splice(0)) { strictEqual((await send(port, body)).status, 204); taken.push(body); }
  deepStrictEqual((await linesOf(folder)).filter(line => line.endsWith("}")).sort(), taken.sort());

  await own.detach();
  await other.attach();
  await Store.create({ ...place, store: "another" });
  const strange = await usable(folder);
  for (let i = 0; i < 5; i++) strictEqual((await send(port, text({ day }))).status, 503);
  deepStrictEqual(await usable(folder), strange);
  await other.detach();
  deepStrictEqual(await usable(folder), left);

  await own.attach();
  await store.refresh();
  const { cookie } = await signIn(port), sums = folder + "/sums/" + day + ".json", good = await readFile(sums, "utf8");
  await assertFills(mount + "/filler");
  const cut = text({ day }), statuses = [];
  for (let i = 0; i < 40 && statuses.at(-1) !== 503; i++) statuses.push((await send(port, i ? text({ day, uses: full.uses }) : cut)).status);
  strictEqual(statuses.at(-1), 503);
  await ask(port, "GET", "/", { headers: { cookie } });
  await store.refresh().catch((error: unknown) => ok(error instanceof Error && !(error instanceof Unavailable && error.why === "missing")));
  deepStrictEqual((await readdir(folder + "/sums")), [day + ".json"]);
  strictEqual(typeof JSON.parse(await readFile(sums, "utf8")).versions, "object");
  ok(good.length > 100);
  await rm(mount + "/filler");
  strictEqual((await send(port, cut)).status, 204);
  await store.refresh();
  const lines = await linesOf(folder);
  strictEqual(lines.filter(line => line === cut).length, 1);
  console.log("confirmed", taken.length, "sent later", later, "torn lines", store.broken.get(day) ?? 0, "log:", log.join(", "));
});

/** Until not even a small file fits. */
async function assertFills(file: string): Promise<void> {
  for (const size of [1 << 20, 1 << 14, 1 << 9]) {
    try { for (;;) await writeFile(file, Buffer.alloc(size, 1), { flag: "a", flush: true }); } catch (error) { strictEqual((error as NodeJS.ErrnoException).code, "ENOSPC"); }
  }
}
