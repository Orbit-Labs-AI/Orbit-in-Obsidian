import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { beginBuild, saveTabs } from "../../../../src/platform/services/system-build.ts";
import { BuildMemory, observeLaunch, type BuildStorage, type Restoring, type Starts, type Snapshot } from "../../../../src/platform/services/build-memory.ts";
import type { Release, BuildFile } from "../../../../src/contracts/system-build.ts";
import { MemoryDisk, World } from "../../../kit/world/world.ts";

function build(version: string, styles = "style " + version) {
  const manifest = { id: "orbit", name: "Orbit in Obsidian", version, minAppVersion: "1.15.0" };
  const contents = { "main.js": "registered " + version, "manifest.json": JSON.stringify(manifest), "styles.css": styles };
  const files = Object.fromEntries(Object.entries(contents).map(([name, value]) => [name, {
    size: Buffer.byteLength(value), sha256: createHash("sha256").update(value).digest("hex"),
  }])) as Release["files"];
  return { contents, receipt: { version, minAppVersion: manifest.minAppVersion, files } };
}
const good = build("0.1.0-dev.24"), bad = build("0.1.0-dev.25");
const files = Object.keys(good.contents) as BuildFile[];

function setup() {
  const world = new World(), disk = new MemoryDisk(world);
  const install = (set: Snapshot) => { for (const name of files) disk.put(name, set.contents[name]); };
  install(good);
  let saved: Snapshot | undefined, restoring: Restoring | undefined, mark: ReturnType<Starts["read"]>, serial = Promise.resolve(), io = Promise.resolve();
  const starts: Starts = {
    read: () => mark, write: value => { mark = value; },
    serial(run) {
      const done = serial.then(run);
      serial = done.then(() => {}, () => {});
      return done;
    },
    io(run) {
      const done = io.then(run);
      io = done.then(() => {}, () => {});
      return done;
    },
  };
  const moved: BuildFile[] = [], waits: number[] = [];
  const storage: BuildStorage = {
    load: async () => structuredClone(saved),
    async save(value) { saved = structuredClone(value); },
    read: async name => disk.peek(name)!,
    async stage(name, content) {
      const part = name + ".part";
      if (disk.peek(part) !== undefined) throw Object.assign(Error("stale"), { code: "stale" });
      await world.finish(disk.write(part, content));
    },
    async commit(name, before, after) {
      const part = name + ".part";
      if (disk.peek(part) !== after) throw Error("staged changed");
      if (disk.peek(name) !== before) throw Error("file changed");
      await world.finish(disk.rename(part, name));
      moved.push(name);
    },
    async discard(name) {
      const part = name + ".part";
      if (disk.peek(part) !== undefined) await world.finish(disk.remove(part));
    },
    loadRestoring: async () => structuredClone(restoring),
    async saveRestoring(value) { restoring = value === undefined ? undefined : structuredClone(value); },
    supports: version => version === "1.15.0",
    async wait(ms) { waits.push(ms); await world.run(world.now + ms); },
  };
  const memory = new BuildMemory(storage);
  const offers: (() => Promise<void>)[] = [], faults: unknown[] = [];
  const start = (version = good.receipt.version) => {
    const boot = observeLaunch(memory, version, starts, restore => offers.push(restore), error => faults.push(error));
    const attach = () => boot.attached((ms, done) => world.later(ms, done));
    return { ...boot, attach };
  };
  return { world, disk, install, memory, storage, moved, waits, offers, faults, start, starts };
}

test("launch never waits for a stale restore marker or broken profile", { tags: ["system.build-rollback"] }, async () => {
  const app = {
    vault: { configDir: ".obsidian", adapter: {} }, workspace: {},
    loadLocalStorage: () => { throw Error("unavailable profile"); },
  } as unknown as Parameters<typeof beginBuild>[0];
  const badProfile = Promise.withResolvers<unknown>();
  const boot = beginBuild(app, bad.receipt.version, () => true, true, new AbortController().signal, {
    problem: badProfile.resolve, offer() { throw Error("must not restore"); }, async flush() {},
  });
  ok(await badProfile.promise);
  boot.close();
});

test("saving skips deferred tabs and saves loaded notes before the layout", { tags: ["system.deferred-reload"] }, async () => {
  const calls: string[] = [];
  await saveTabs({ workspace: {
    getLeavesOfType: () => [{ isDeferred: true, view: {} }, { view: { save() { calls.push("note"); } } }],
    requestSaveLayout: () => ({ run() { calls.push("layout"); } }),
  } } as unknown as Parameters<typeof saveTabs>[0]);
  deepStrictEqual(calls, ["note", "layout"]);
});

test("the exact running bytes are archived offline after 30 seconds even if an update arrives in between", { tags: ["system.build-rollback"] }, async () => {
  const { start, world, storage, install, starts, faults } = setup();
  const boot = start();
  await boot.snapshot();
  boot.attach();
  install(bad);
  await world.run(world.now + 29_999);
  equal(await storage.load(), undefined);
  equal(starts.read()?.tries, 1);
  await world.run(world.now + 1);
  await boot.done;
  deepStrictEqual(await storage.load(), good);
  equal(starts.read(), undefined);
  deepStrictEqual(faults, []);
});

test("two windows, sleep and clean early close do not count as failed starts", { tags: ["system.build-rollback"] }, async () => {
  const { start, world, storage, starts, offers, faults } = setup();
  const first = start(), other = start();
  await Promise.all([first.snapshot(), other.snapshot()]);
  equal(starts.read()?.tries, 1);
  first.attach();
  other.attach();
  await world.run(world.now + 10_000);
  first.close();
  await first.done;
  other.close();
  await other.done;
  equal(starts.read(), undefined);
  equal(await storage.load(), undefined);
  const asleep = start();
  asleep.close();
  await asleep.done;
  equal(starts.read(), undefined);
  equal(offers.length, 0);
  deepStrictEqual(faults, []);
});

test("a failure ten seconds after attachment leaves the working build intact; only a second failure and a press restore it", {
  tags: ["system.build-rollback", "system.verified-build-delivery"],
}, async () => {
  const { start, world, storage, install, disk, moved, offers, faults } = setup();
  await storage.save(good);
  install(bad);
  for (let i = 0; i < 2; i++) {
    const boot = start(bad.receipt.version);
    boot.attach();
    await world.run(world.now + 10_000);
    boot.failed();
    await boot.done;
    deepStrictEqual(await storage.load(), good);
    equal(offers.length, i);
    equal(disk.peek("main.js"), bad.contents["main.js"]);
  }
  await offers[0]!();
  equal(disk.peek("main.js"), good.contents["main.js"]);
  deepStrictEqual(moved, ["main.js", "manifest.json", "styles.css"]);
  deepStrictEqual(faults, []);
});

test("a restore whose second file fails rolls back to the whole build that was there, never two versions", {
  tags: ["system.build-rollback"],
}, async () => {
  for (const kind of ["stage", "commit"] as const) {
    const { disk, memory, storage, install } = setup();
    await storage.save(good);
    install(bad);
    if (kind === "stage") {
      const stage = storage.stage;
      let calls = 0;
      storage.stage = async (name, content) => {
        if (calls++ === 1) throw Object.assign(Error("ENOSPC"), { code: "ENOSPC" });
        await stage(name, content);
      };
    } else {
      const commit = storage.commit;
      let calls = 0;
      storage.commit = async (name, before, after) => {
        if (calls++ === 1) throw Object.assign(Error("ENOSPC"), { code: "ENOSPC" });
        await commit(name, before, after);
      };
    }
    await rejects(memory.restore(bad, 2), { code: "ENOSPC" });
    for (const name of files) {
      equal(disk.peek(name), bad.contents[name], name + " must stay the version that was there");
      equal(disk.peek(name + ".part"), undefined, name + " must leave no staged file");
    }
    equal(await storage.loadRestoring(), undefined);
  }
});

test("a restore stopped at every file leaves one whole build, and the next start finishes an interrupted swap", {
  tags: ["system.build-rollback"],
}, async () => {
  for (const cut of [0, 1, 2]) {
    const { disk, memory, storage, install, moved } = setup();
    await storage.save(good);
    install(bad);
    const commit = storage.commit;
    let failed = false;
    storage.commit = async (name, before, after) => {
      if (!failed && moved.length === cut) { failed = true; throw Error("power"); }
      await commit(name, before, after);
    };
    await rejects(memory.restore(bad, 2), /power/);
    for (const name of files) equal(disk.peek(name), bad.contents[name]);
    equal(await storage.loadRestoring(), undefined);
  }
  const order: BuildFile[] = ["main.js", "manifest.json", "styles.css"];
  for (const cut of [0, 1, 2]) {
    const { disk, memory, storage, install } = setup();
    await storage.save(good);
    install(bad);
    for (const name of order.slice(0, cut)) disk.put(name, good.contents[name]);
    await storage.saveRestoring({ failed: bad.receipt, good });
    if (cut === 0) {
      equal(await memory.recover(), undefined);
      for (const name of files) equal(disk.peek(name), bad.contents[name]);
      equal(await storage.loadRestoring(), undefined);
      continue;
    }
    deepStrictEqual(await memory.recover(), good);
    for (const name of files) equal(disk.peek(name), good.contents[name]);
    equal(await storage.loadRestoring(), undefined);
    deepStrictEqual(await memory.capture(good.receipt.version), good);
  }
  {
    const { disk, memory, storage, install } = setup();
    await storage.save(good);
    install(good);
    await storage.saveRestoring({ failed: bad.receipt, good });
    deepStrictEqual(await memory.recover(), good);
    equal(await storage.loadRestoring(), undefined);
  }
  {
    const { disk, memory, storage, install } = setup();
    await storage.save(good);
    install(bad);
    disk.put("main.js", good.contents["main.js"]);
    await storage.saveRestoring({ failed: bad.receipt, good });
    const later = build("0.1.0-dev.26");
    install(later);
    equal(await memory.recover(), undefined);
    for (const name of files) equal(disk.peek(name), later.contents[name]);
    equal(await storage.loadRestoring(), undefined);
    await rejects(memory.restore(bad, 2), { code: "stale" });
    deepStrictEqual(await memory.capture(later.receipt.version), later);
  }
});

test("crash recovery removes stale staged files before completing an interrupted swap", {
  tags: ["system.build-rollback"],
}, async () => {
  const order: BuildFile[] = ["main.js", "manifest.json", "styles.css"];
  for (const cut of [1, 2]) {
    const { disk, memory, storage, install } = setup();
    await storage.save(good);
    install(bad);
    for (const name of order.slice(0, cut)) disk.put(name, good.contents[name]);
    for (const name of files) disk.put(name + ".part", good.contents[name]);
    await storage.saveRestoring({ failed: bad.receipt, good });
    deepStrictEqual(await memory.recover(), good);
    for (const name of files) {
      equal(disk.peek(name), good.contents[name]);
      equal(disk.peek(name + ".part"), undefined);
    }
    equal(await storage.loadRestoring(), undefined);
  }
});

test("startup without a restoring journal removes orphaned staged files before a restore", {
  tags: ["system.build-rollback"],
}, async () => {
  const { disk, memory, storage, install } = setup();
  await storage.save(good);
  install(bad);
  disk.put("main.js.part", "orphan");
  disk.put("styles.css.part", "orphan");
  equal(await memory.recover(), undefined);
  equal(disk.peek("main.js.part"), undefined);
  equal(disk.peek("styles.css.part"), undefined);
  await memory.restore(bad, 2);
  for (const name of files) {
    equal(disk.peek(name), good.contents[name]);
    equal(disk.peek(name + ".part"), undefined);
  }
  equal(await storage.loadRestoring(), undefined);
});

test("a shared file between the two builds is never mistaken for a mixed restore", {
  tags: ["system.build-rollback"],
}, async () => {
  const goodShared = build("0.1.0-dev.24", "/* shared css */");
  const badShared = build("0.1.0-dev.25", "/* shared css */");
  {
    const { disk, memory, storage, install } = setup();
    await storage.save(goodShared);
    install(badShared);
    await storage.saveRestoring({ failed: badShared.receipt, good: goodShared });
    equal(await memory.recover(), undefined);
    for (const name of files) equal(disk.peek(name), badShared.contents[name]);
    equal(await storage.loadRestoring(), undefined);
  }
  {
    const { disk, memory, storage, install } = setup();
    await storage.save(goodShared);
    install(badShared);
    disk.put("main.js", goodShared.contents["main.js"]);
    await storage.saveRestoring({ failed: badShared.receipt, good: goodShared });
    deepStrictEqual(await memory.recover(), goodShared);
    for (const name of files) equal(disk.peek(name), goodShared.contents[name]);
    equal(await storage.loadRestoring(), undefined);
  }
  {
    const { disk, memory, storage, install } = setup();
    await storage.save(goodShared);
    install(goodShared);
    await storage.saveRestoring({ failed: badShared.receipt, good: goodShared });
    deepStrictEqual(await memory.recover(), goodShared);
    equal(await storage.loadRestoring(), undefined);
  }
  {
    const { disk, memory, storage, install } = setup();
    await storage.save(goodShared);
    install(badShared);
    const commit = storage.commit;
    let calls = 0;
    storage.commit = async (name, before, after) => {
      if (calls++ === 1) throw Object.assign(Error("ENOSPC"), { code: "ENOSPC" });
      await commit(name, before, after);
    };
    await rejects(memory.restore(badShared, 2), { code: "ENOSPC" });
    for (const name of files) equal(disk.peek(name), badShared.contents[name]);
    equal(await storage.loadRestoring(), undefined);
  }
});

test("a second window opening during restore waits and never removes staged files or the journal", {
  tags: ["system.build-rollback"],
}, async () => {
  const { start, world, storage, install, disk, moved, offers, faults } = setup();
  await storage.save(good);
  install(bad);
  for (let i = 0; i < 2; i++) {
    const boot = start(bad.receipt.version);
    boot.attach();
    await world.run(world.now + 10_000);
    boot.failed();
    await boot.done;
  }
  const gate = Promise.withResolvers<void>(), entered = Promise.withResolvers<void>();
  const commit = storage.commit;
  let paused = false;
  storage.commit = async (name, before, after) => {
    if (!paused) { paused = true; entered.resolve(); await gate.promise; }
    await commit(name, before, after);
  };
  const restoring = offers[0]!();
  await entered.promise;
  equal(disk.peek("manifest.json.part"), good.contents["manifest.json"]);
  equal(disk.peek("styles.css.part"), good.contents["styles.css"]);
  equal((await storage.loadRestoring())?.failed.version, bad.receipt.version);
  const second = start(bad.receipt.version);
  const secondSnapshot = second.snapshot();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  equal(disk.peek("manifest.json.part"), good.contents["manifest.json"]);
  equal(disk.peek("styles.css.part"), good.contents["styles.css"]);
  ok(await storage.loadRestoring());
  gate.resolve();
  await restoring;
  for (const name of files) equal(disk.peek(name), good.contents[name]);
  equal(await storage.loadRestoring(), undefined);
  deepStrictEqual(moved, ["main.js", "manifest.json", "styles.css"]);
  await rejects(secondSnapshot, { code: "stale" });
  second.close();
  await second.done;
  equal(faults.length, 1);
  equal((faults[0] as { code?: string }).code, "stale");
});

test("a launch that finishes an interrupted restore adopts the restored version and asks for a reload", {
  tags: ["system.build-rollback"],
}, async () => {
  const { disk, memory, storage, install, starts, faults } = setup();
  await storage.save(good);
  install(bad);
  disk.put("main.js", good.contents["main.js"]);
  await storage.saveRestoring({ failed: bad.receipt, good });
  const adopted: string[] = [];
  const boot = observeLaunch(memory, bad.receipt.version, starts, () => { throw Error("must not offer"); }, error => faults.push(error), version => adopted.push(version));
  deepStrictEqual(await boot.snapshot(), good);
  deepStrictEqual(adopted, [good.receipt.version]);
  for (const name of files) equal(disk.peek(name), good.contents[name]);
  deepStrictEqual(faults, []);
  boot.close();
  await boot.done;
});

test("a full disk and a file held by Windows leave the target whole; a short hold retries", { tags: ["system.build-rollback"] }, async () => {
  for (const code of ["ENOSPC", "EPERM", "EBUSY"]) {
    const { memory, disk, storage, waits, install } = setup();
    await storage.save(good);
    install(bad);
    const commit = storage.commit;
    storage.commit = async (name, before, after) => {
      if (name === "main.js" && (code !== "EBUSY" || waits.length < 2)) throw Object.assign(Error(code), { code });
      await commit(name, before, after);
    };
    if (code === "EBUSY") await memory.restore(bad, 2);
    else await rejects(memory.restore(bad, 2), { code });
    for (const name of files) equal(disk.peek(name), (code === "EBUSY" ? good : bad).contents[name]);
    deepStrictEqual(waits, code === "ENOSPC" ? [] : code === "EBUSY" ? [50, 100] : [50, 100, 200]);
    equal(await storage.loadRestoring(), undefined);
  }
});

test("a partial, incompatible or altered build, corrupt backup, and unapproved restore never qualify", {
  tags: ["system.build-rollback", "system.verified-build-delivery"],
}, async () => {
  const { disk, storage, memory, install } = setup();
  await storage.save(good);
  install(bad);
  await rejects(memory.restore(bad, 1));
  await rejects(memory.check({ ...bad.receipt, minAppVersion: "9.0.0" }));
  for (const name of files) {
    disk.put(name, "x".repeat(bad.contents[name].length));
    await rejects(memory.check(bad.receipt));
    await rejects(memory.restore(bad, 2));
    disk.put(name, bad.contents[name]);
  }
  await storage.save({ ...good, contents: { ...good.contents, "main.js": "bad" } });
  await rejects(memory.restore(bad, 2));
  equal(disk.peek("main.js"), bad.contents["main.js"]);
});

test("a later edit before the final rename survives", { tags: ["system.verified-build-delivery"] }, async () => {
  const { storage, disk, install, memory } = setup();
  await storage.save(good);
  install(bad);
  const commit = storage.commit;
  storage.commit = async (name, before, after) => {
    if (name === "main.js") disk.put(name, "someone changed this");
    await commit(name, before, after);
  };
  await rejects(memory.restore(bad, 2), /file changed/);
  equal(disk.peek("main.js"), "someone changed this");
  equal(await storage.loadRestoring(), undefined);
});
