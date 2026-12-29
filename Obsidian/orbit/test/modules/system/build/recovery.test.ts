import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { beginBuild, BuildMemory, markAttempt, type BuildStorage } from "../../../../src/platform/services/system-build.ts";
import type { Release, BuildFile } from "../../../../src/contracts/system-build.ts";
import { MemoryDisk, World } from "../../../kit/world/world.ts";

function build(version: string) {
  const manifest = { id: "orbit", name: "Orbit in Obsidian", version, minAppVersion: "1.15.0" };
  const contents = { "main.js": "registered " + version, "manifest.json": JSON.stringify(manifest), "styles.css": "style " + version };
  const files = Object.fromEntries(Object.entries(contents).map(([name, value]) => [name, {
    size: Buffer.byteLength(value), sha256: createHash("sha256").update(value).digest("hex"),
  }])) as Release["files"];
  return { contents, receipt: { version, minAppVersion: manifest.minAppVersion, files } };
}
const good = build("0.1.0-dev.24"), bad = build("0.1.0-dev.25");
const files = Object.keys(good.contents) as BuildFile[];

test("two consecutive failures are counted by version; host sleep and stale callbacks cannot fake an attachment", {
  tags: ["system.build-rollback"],
}, () => {
  const device = new Map<string, unknown>();
  const app = {
    loadLocalStorage(key: string) { return device.get(key); },
    saveLocalStorage(key: string, value: unknown) { device.set(key, value); },
  };
  const first = markAttempt(app, "0.1.0-dev.25");
  equal(first.failures, 0);
  const sleeping = markAttempt(app, "0.1.0-dev.25");
  sleeping.settle(true);
  const second = markAttempt(app, "0.1.0-dev.25");
  equal(second.failures, 1);
  first.settle(false);
  const third = markAttempt(app, "0.1.0-dev.25");
  equal(third.failures, 2);
  third.settle(false);
  equal(markAttempt(app, "0.1.0-dev.25").failures, 0);
  equal(markAttempt(app, "0.1.0-dev.26").failures, 0);
});

async function setup() {
  const world = new World(), disk = new MemoryDisk(world);
  const install = (set: typeof good) => { for (const key of files) disk.put(key, set.contents[key]); };
  install(good);
  let record: Awaited<ReturnType<BuildStorage["load"]>>, cut = -1, moved = 0;
  const storage: BuildStorage = {
    async load() { return structuredClone(record); },
    async save(value) { record = structuredClone(value); },
    async read(name) { return disk.peek(name)!; },
    async change(name, before, after) {
      if (moved++ === cut) throw new Error("power");
      if (disk.peek(name) !== before) throw new Error("newer");
      disk.put(name, after);
    },
    supports: v => v === "1.15.0",
  };
  const owner = () => new BuildMemory(storage);
  const active = owner();
  await active.confirm(good.receipt, good.receipt.version);
  install(bad);
  await active.stage(bad.receipt, good.receipt.version);
  return { disk, owner, storage, install, interrupt: (at: number) => { moved = 0; cut = at; } };
}

test("launch never waits for a stale restore marker or broken profile", { tags: ["system.build-rollback"] }, async () => {
  const app = {
    vault: { configDir: ".obsidian", adapter: {}, getName: () => "test" }, workspace: {},
    loadLocalStorage: () => { throw Error("unavailable profile"); }, saveLocalStorage() {},
  } as unknown as Parameters<typeof beginBuild>[0];
  const boot = beginBuild(app, bad.receipt.version, () => true, true, new AbortController().signal);
  equal(boot.entry[1].version, bad.receipt.version);
  await boot.attached(false);
});

test("saving skips deferred tabs and saves loaded notes before the layout", { tags: ["system.deferred-reload"] }, async () => {
  const calls: string[] = [];
  const app = {
    vault: { configDir: ".obsidian", adapter: {}, getName: () => "test" },
    workspace: {
      getLeavesOfType: () => [{ isDeferred: true, view: {} }, { view: { save() { calls.push("note"); } } }],
      requestSaveLayout: () => ({ run() { calls.push("layout"); } }),
    },
    loadLocalStorage() {}, saveLocalStorage() {},
  } as unknown as Parameters<typeof beginBuild>[0];
  const boot = beginBuild(app, good.receipt.version, () => true, false, new AbortController().signal);
  await boot.entry[1].save();
  deepStrictEqual(calls, ["note", "layout"]);
});

test("the running bytes are archived offline without a check for updates", { tags: ["system.build-rollback"] }, async () => {
  const { owner, storage, install } = await setup();
  install(good);
  await storage.save(undefined!);
  const memory = owner();
  await memory.started(good.receipt.version);
  equal((await storage.load())?.good.contents["main.js"], good.contents["main.js"]);
});

test("mere attachment cannot promote a build that breaks ten seconds later", { tags: ["system.build-rollback"] }, async () => {
  const { owner, storage } = await setup();
  await owner().started(bad.receipt.version);
  equal((await storage.load())?.good.receipt.version, good.receipt.version);
});

test("only the set which reached ready is kept; one failure or a sleeping takeover is not a rollback", {
  tags: ["system.build-rollback", "system.verified-build-delivery"],
}, async () => {
  const { owner, storage } = await setup();
  const memory = owner();
  equal(await memory.recoverable(bad.receipt.version, 1), false);
  equal(await memory.recoverable(bad.receipt.version, 2), true);
  equal(await memory.recoverable(good.receipt.version, 2), false);
  equal((await storage.load())?.good.receipt.version, good.receipt.version);
  await memory.started(bad.receipt.version);
  equal((await storage.load())?.good.receipt.version, bad.receipt.version);
  equal(await memory.recoverable(bad.receipt.version, 2), false);
});

test("each interrupted authorized swap resumes from device memory; no other bytes are replaced", {
  tags: ["system.build-rollback"],
}, async () => {
  for (const cut of [0, 1, 2]) {
    const { owner, disk, interrupt } = await setup();
    interrupt(cut);
    await rejects(owner().restore(bad.receipt.version, 2), /power/);
    interrupt(-1);
    await owner().resume();
    deepStrictEqual(files.map(name => disk.peek(name)), files.map(name => good.contents[name]));
    equal(await owner().recoverable(bad.receipt.version, 3), false);
  }
  const { owner, disk, interrupt } = await setup();
  interrupt(1);
  await rejects(owner().restore(bad.receipt.version, 2), /power/);
  disk.put("main.js", "newer edit");
  await rejects(owner().resume());
  equal(disk.peek("main.js"), "newer edit");
});

test("a partial, incompatible, altered or late delivery and unapproved restore never qualify", {
  tags: ["system.build-rollback", "system.verified-build-delivery"],
}, async () => {
  const { owner, disk, storage } = await setup();
  const m = owner();
  await rejects(m.restore(bad.receipt.version, 1));
  await rejects(m.stage({ ...bad.receipt, minAppVersion: "9.0.0" }, good.receipt.version));
  await rejects(m.stage(good.receipt, bad.receipt.version));
  for (const name of files) {
    disk.put(name, "x".repeat(bad.contents[name].length));
    await rejects(m.stage(bad.receipt, good.receipt.version));
    await rejects(m.started(bad.receipt.version));
    disk.put(name, bad.contents[name]);
  }
  const record = await storage.load();
  ok(record);
  await storage.save({ ...record, good: { ...record.good, contents: { ...record.good.contents, "main.js": "bad" } } });
  await rejects(m.restore(bad.receipt.version, 2));
  equal(disk.peek("main.js"), bad.contents["main.js"]);
});

test("an edit arriving while the restart receipt is persisted invalidates the candidate", {
  tags: ["system.verified-build-delivery"],
}, async () => {
  const { storage, disk } = await setup();
  const owner = new BuildMemory({ ...storage, async save(record) {
    await storage.save(record);
    disk.put("styles.css", "someone changed this");
  } });
  await rejects(owner.stage(bad.receipt, good.receipt.version), { code: "stale" });
  equal(disk.peek("styles.css"), "someone changed this");
});
