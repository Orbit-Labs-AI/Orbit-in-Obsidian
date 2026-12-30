import { equal, ok, rejects } from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { eraseNow, eraseStatus, previewErase } from "../../src/contracts/erase.ts";
import { storeModule } from "../../src/contracts/store.ts";
import { gitCarries } from "../../src/contracts/sync.ts";
import { tasks } from "../../src/contracts/task.ts";
import {
  Orbit, contract, implement, updateSettings, type Disk as KernelDisk, type Host, type Module,
} from "../../src/kernel/index.ts";
import { computer } from "../../src/platform/desktop/disk.ts";
import { GitCarrier } from "../../src/platform/desktop/git-carrier/index.ts";
import { hash as sha256 } from "../../src/platform/host/device.ts";
import { forRecords } from "../../src/platform/host/records.ts";
import type { Disk as HostDisk } from "../../src/platform/host/disk.ts";
import { offline } from "../../src/platform/host/storage.ts";
import { createObsidianSyncAdapter } from "../../src/platform/obsidian-sync/adapter.ts";
import { orbitFolder } from "../../src/shared/orbit-root.ts";
import { keysOf, newKeys } from "../kernel/store/adapter.ts";
import { Disk, random, Time } from "../kernel/store/disk.ts";
import { lab } from "./desktop/git/lab.ts";
import { simpleGuard } from "./desktop/git-carrier/simple-guard.ts";
import { clock as realClock, shared } from "./desktop/git-carrier/two.ts";
import { createFakeClock, createFakeObsidianSyncApp, type FakeSyncOptions } from "./obsidian-sync/fake-app.ts";

const exec = promisify(execFile);

const recordsContract = contract({
  id: "records",
  name: { en: "Records", zh: "记录" },
  what: { en: "Shared records", zh: "共享记录" },
  collections: [tasks],
});

const syncSettingContract = contract({
  id: "sync",
  name: { en: "Sync", zh: "同步" },
  what: { en: "Sync settings", zh: "同步设置" },
  settings: [gitCarries],
});

const testModules: readonly Module[] = [
  { of: recordsContract, load: async () => ({ default: implement(recordsContract, () => ({})) }) },
  { of: syncSettingContract, load: async () => ({ default: implement(syncSettingContract, () => ({})) }) },
  { of: storeModule, load: () => import("../../src/modules/store/index.ts") },
];

const taskDefaults = { status: "todo", priority: "none", rank: "", archived: false } as const;

function fsDisk(vaultRoot: string): KernelDisk {
  const storage = computer(vaultRoot);
  return {
    get keeps() { return storage.keeps; },
    list: async folder => (await storage.list(folder)).map(entry => entry.path),
    read: path => storage.read(path),
    write: (path, text) => storage.write(path, text),
    writeWhole: (path, text) => storage.write(path, text),
    flush: async () => {},
    rename: async () => { throw new Error("fsDisk uses writeWhole"); },
    remove: path => storage.remove(path),
    watch() {},
  };
}

async function filesContaining(root: string, needle: string): Promise<string[]> {
  const hits: string[] = [];
  const visit = async (rel: string): Promise<void> => {
    for (const entry of await readdir(join(root, rel || "."), { withFileTypes: true }).catch(() => [])) {
      const path = rel ? rel + "/" + entry.name : entry.name;
      if (path === ".git" || path === ".obsidian") continue;
      if (entry.isDirectory()) { await visit(path); continue; }
      const text = await readFile(join(root, path), "utf8").catch(() => "");
      if (text.includes(needle)) hits.push(path);
    }
  };
  await visit("");
  return hits;
}

const memHas = (disk: Disk, needle: string) => [...disk.data.values()].some(v => v.includes(needle));

async function seedPair(orbit: Orbit, secret: string, sibling: string, targetId = "task:target", siblingId = "task:keep") {
  await orbit.store.load(tasks);
  const table = orbit.store.table(tasks);
  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "task.create",
    do: [
      table.change(targetId, { ...taskDefaults, title: "Target " + secret, description: secret }, true),
      table.change(siblingId, { ...taskDefaults, title: "Keep " + sibling, description: sibling }, true),
    ],
  });
  return { targetId, siblingId };
}

async function eraseTask(orbit: Orbit, id = "task:target") {
  const { out: preview } = await orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: id }] });
  const target = preview.items.find(item => item.key === id)!;
  return (await orbit.me.call(eraseNow, {
    scope: preview.scope,
    targets: [{ of: target.of, key: target.key, revision: target.revision }],
  }, { press: orbit.press() })).out;
}

async function openVault(options: {
  seed: number;
  disk: KernelDisk;
  local: Disk;
  carrier: NonNullable<Host["carrier"]>;
  keys: Awaited<ReturnType<typeof newKeys>>;
  workspace?: "solo" | "team";
  device?: "computer" | "phone";
}) {
  const pick = random(options.seed);
  const rawKeys = keysOf(options.keys, (id, act) =>
    id === options.keys.id && act.by.person === "ann" ? { open: options.keys.open } : undefined,
  );
  const host: Host = {
    disk: options.disk,
    local: options.local,
    clock: new Time(),
    keys: rawKeys,
    carrier: options.carrier,
    hash: s => sha256(s),
    random: n => Array.from({ length: n }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
  };
  const orbit = await Orbit.open(host, [...testModules], {
    workspace: { kind: options.workspace ?? "solo", name: "Vault" },
    person: "ann",
    environment: { device: options.device ?? "computer" },
  });
  await orbit.caughtUp();
  await orbit.still();
  return orbit;
}

test("real GitCarrier with Git off and Obsidian Sync off removes the old log file immediately, preserves siblings, and stays clean on restart", { tags: ["store.erase-shared", "store.erase-status"] }, async (t: TestContext) => {
  for (const syncCase of [
    { label: "Sync plugin disabled", opts: { enabled: false } as FakeSyncOptions },
    { label: "Sync plugin disconnected", opts: { enabled: true, initialized: true, vaultId: null } as FakeSyncOptions },
  ]) {
    const { home } = await lab(t);
    const vaultRoot = join(home, "vault");
    const deviceDir = join(home, "device");
    await mkdir(vaultRoot, { recursive: true });
    await mkdir(deviceDir, { recursive: true });

    const pair = await newKeys();
    const local = new Disk();
    const git = new GitCarrier({ root: vaultRoot, configDir: ".obsidian", deviceDir: async () => deviceDir, clock: realClock() });
    equal(git.kind, "folder");
    const fakeSync = createFakeObsidianSyncApp(syncCase.opts);
    const sync = createObsidianSyncAdapter({ app: fakeSync.app, clock: createFakeClock() });
    t.after(() => sync.dispose());

    const secret = "SECRET-OFF-" + syncCase.label.replace(/\s+/g, "-");
    const sibling = "KEEP-SIBLING-INTACT";
    const orbit = await openVault({
      seed: 601,
      disk: fsDisk(vaultRoot),
      local,
      carrier: forRecords(git, sync),
      keys: pair,
    });
    try {
      await seedPair(orbit, secret, sibling);
      const before = await filesContaining(vaultRoot, secret);
      ok(before.length > 0, syncCase.label + ": positive control phrase in Orbit-Ob/log before erase");

      const done = await eraseTask(orbit);
      equal(done.rewrittenFiles, 1, syncCase.label);
      equal(done.pendingRemovals, 0, syncCase.label + ": no pending removals when Git and Sync are off");

      const status = (await orbit.me.call(eraseStatus, {})).out;
      equal(status.pendingOwnRemovals, 0, syncCase.label);
      equal(status.says, null, syncCase.label);
      equal(await filesContaining(vaultRoot, secret).then(x => x.length), 0, syncCase.label + ": erased phrase gone from every file on disk");
      equal(orbit.store.table(tasks).get("task:target"), undefined);
      equal(orbit.store.table(tasks).get("task:keep")?.title, "Keep " + sibling);
    } finally {
      await orbit.close();
    }

    const git2 = new GitCarrier({ root: vaultRoot, configDir: ".obsidian", deviceDir: async () => deviceDir, clock: realClock() });
    const reopened = await openVault({
      seed: 602,
      disk: fsDisk(vaultRoot),
      local: local.fork(),
      carrier: forRecords(git2, sync),
      keys: pair,
    });
    try {
      await reopened.store.load(tasks);
      equal(reopened.store.log.unread.size, 0, syncCase.label + ": zero unread warnings on restart");
      equal(await filesContaining(vaultRoot, secret).then(x => x.length), 0, syncCase.label + ": still zero occurrences after restart");
      equal(reopened.store.table(tasks).get("task:target"), undefined);
      equal(reopened.store.table(tasks).get("task:keep")?.title, "Keep " + sibling);
    } finally {
      await reopened.close();
    }
  }
});

test("Git switched on but not yet started at startup keeps yesterday's pending removal even though GitCarrier.kind is folder", { tags: ["store.erase-shared", "store.erase-status"] }, async (t: TestContext) => {
  const { home } = await lab(t);
  const vaultRoot = join(home, "vault");
  const deviceDir = join(home, "device");
  await mkdir(vaultRoot, { recursive: true });
  await mkdir(deviceDir, { recursive: true });

  const pair = await newKeys();
  const local = new Disk();
  const fakeSync = createFakeObsidianSyncApp({ enabled: false });
  const sync = createObsidianSyncAdapter({ app: fakeSync.app, clock: createFakeClock() });
  t.after(() => sync.dispose());

  const secret = "GIT-NOT-STARTED-YET-9102";
  const sibling = "KEEP-WITH-GIT-ON";

  const git1 = new GitCarrier({ root: vaultRoot, configDir: ".obsidian", deviceDir: async () => deviceDir, clock: realClock() });
  const orbit1 = await openVault({
    seed: 610,
    disk: fsDisk(vaultRoot),
    local,
    carrier: forRecords(git1, sync),
    keys: pair,
  });
  try {
    await orbit1.me.call(updateSettings, { for: "device", set: { [gitCarries.id]: true } });
    await seedPair(orbit1, secret, sibling);
    const done = await eraseTask(orbit1);
    equal(done.rewrittenFiles, 1);
    equal(done.pendingRemovals, 1, "must wait while sync.git is true even before Git starts");
    const status = (await orbit1.me.call(eraseStatus, {})).out;
    equal(status.pendingOwnRemovals, 1);
    ok(status.says !== null, "eraseStatus must tell the person an old log file is waiting");
  } finally {
    await orbit1.close();
  }

  const git2 = new GitCarrier({ root: vaultRoot, configDir: ".obsidian", deviceDir: async () => deviceDir, clock: realClock() });
  equal(git2.kind, "folder", "before modules/sync starts, GitCarrier.kind is folder");
  const local2 = local.fork();
  const orbit2 = await openVault({
    seed: 611,
    disk: fsDisk(vaultRoot),
    local: local2,
    carrier: forRecords(git2, sync),
    keys: pair,
  });
  try {
    const hits = await filesContaining(vaultRoot, secret);
    equal(hits.length, 1, "startup caughtUp/redactOwn must NOT remove yesterday's pending old file while sync.git is on");
    const status = (await orbit2.me.call(eraseStatus, {})).out;
    equal(status.pendingOwnRemovals, 1);
    ok(status.says !== null);
    await orbit2.me.call(updateSettings, { for: "device", set: { [gitCarries.id]: false } });
    const cleared = await orbit2.store.redactOwn();
    equal(cleared.removedFiles, 1, "once Git is switched off, the waiting old file is removed at the next run");
    equal(cleared.pendingRemovals, 0);
    equal((await filesContaining(vaultRoot, secret)).length, 0);
    await orbit2.store.load(tasks);
    equal(orbit2.store.table(tasks).get("task:keep")?.title, "Keep " + sibling);
  } finally {
    await orbit2.close();
  }
});

test("Git on while offline or paused keeps the old log file waiting, then removes it once Git pushes", { tags: ["store.erase-shared", "store.erase-status"] }, async (t: TestContext) => {
  const world = await shared(t, { "Notes/Keep.md": "# Keep\n" });
  const side = await world.add("Alice");
  const pair = await newKeys();
  const local = new Disk();
  const fakeSync = createFakeObsidianSyncApp({ enabled: false });
  const sync = createObsidianSyncAdapter({ app: fakeSync.app, clock: createFakeClock() });
  t.after(() => sync.dispose());

  const secret = "GIT-OFFLINE-WAIT-7731";
  const sibling = "SIBLING-OFFLINE";

  const orbit = await openVault({
    seed: 620,
    disk: fsDisk(side.root),
    local,
    carrier: forRecords(side.carrier, sync),
    keys: pair,
  });
  try {
    await orbit.me.call(updateSettings, { for: "device", set: { [gitCarries.id]: true } });
    side.carrier.suspend(true);
    await seedPair(orbit, secret, sibling);
    const done = await eraseTask(orbit);
    equal(done.rewrittenFiles, 1);
    equal(done.pendingRemovals, 1, "paused Git must wait");
    equal((await filesContaining(side.root, secret)).length, 1);

    side.carrier.suspend(false);
    await world.road.close("Alice");
    await side.now();
    equal(side.carrier.state.phase, "offline");
    const stillOffline = await orbit.store.redactOwn();
    equal(stillOffline.removedFiles, 0, "offline Git must still wait");
    equal(stillOffline.pendingRemovals, 1);
    equal((await orbit.me.call(eraseStatus, {})).out.pendingOwnRemovals, 1);

    await world.road.reopen("Alice");
    const pushed = await side.now();
    equal(pushed.phase, "settled");
    const retired = await orbit.store.redactOwn();
    equal(retired.removedFiles, 1, "after Git push confirms arrival, old file is removed");
    equal(retired.pendingRemovals, 0);
    equal((await filesContaining(side.root, secret)).length, 0);
  } finally {
    await orbit.close();
  }
});

test("Git off with Obsidian Sync on or unknown waits for Sync confirmation even when carrier.kind is folder", { tags: ["store.erase-shared", "store.erase-status"] }, async (t: TestContext) => {
  const { home } = await lab(t);
  const vaultRoot = join(home, "vault-sync");
  const deviceDir = join(home, "device-sync");
  await mkdir(vaultRoot, { recursive: true });
  await mkdir(deviceDir, { recursive: true });
  const pair = await newKeys();

  const git = new GitCarrier({ root: vaultRoot, configDir: ".obsidian", deviceDir: async () => deviceDir, clock: realClock() });
  const fakeSync = createFakeObsidianSyncApp({ allowTypes: ["unsupported"], vaultId: "remote-v1" });
  const sync = createObsidianSyncAdapter({ app: fakeSync.app, clock: createFakeClock() });
  t.after(() => sync.dispose());

  const disk = new Disk();
  const orbit = await openVault({
    seed: 630,
    disk,
    local: new Disk(),
    carrier: forRecords(git, sync),
    keys: pair,
  });
  try {
    const secret = "SYNC-ON-WAIT-4411";
    await seedPair(orbit, secret, "KEEP-SYNC");
    const done = await eraseTask(orbit);
    equal(done.rewrittenFiles, 1);
    equal(done.pendingRemovals, 1, "Obsidian Sync on must wait until replacement and erase marker reach server");
    ok(memHas(disk, secret));

    for (const [path, text] of disk.data) {
      if (path.startsWith("log/") && !text.includes(secret)) fakeSync.pushServerFile(orbitFolder + path, text);
    }
    const retired = await orbit.store.redactOwn();
    equal(retired.removedFiles, 1);
    equal(retired.pendingRemovals, 0);
    equal(memHas(disk, secret), false);
  } finally {
    await orbit.close();
  }

  for (const unknownCase of [
    { label: "Sync still initializing", app: createFakeObsidianSyncApp({ enabled: true, initialized: false, vaultId: "v1" }).app },
    { label: "Sync API unreadable", app: {} },
  ]) {
    const syncUnknown = createObsidianSyncAdapter({ app: unknownCase.app, clock: createFakeClock() });
    t.after(() => syncUnknown.dispose());
    const carrier = forRecords(git, syncUnknown);
    equal(carrier.kind, "folder", unknownCase.label + ": carrier.kind falls back to folder");
    const diskU = new Disk();
    const orbitU = await openVault({ seed: 631, disk: diskU, local: new Disk(), carrier, keys: pair });
    try {
      const secret = "SYNC-UNKNOWN-8822";
      await seedPair(orbitU, secret, "KEEP-UNKNOWN");
      const done = await eraseTask(orbitU);
      equal(done.pendingRemovals, 1, unknownCase.label + ": must wait when Orbit cannot tell Sync state");
      ok(memHas(diskU, secret));
      const status = (await orbitU.me.call(eraseStatus, {})).out;
      equal(status.pendingOwnRemovals, 1);
      ok(status.says !== null);
    } finally {
      await orbitU.close();
    }
  }

  const teamCarrier = forRecords(git, sync, { syncCarries: false });
  equal(teamCarrier.kind, "folder", "when syncCarries is false, carrier.kind is folder even though Sync is active");
  equal(teamCarrier.configured, true, "configured still sees Obsidian Sync is active");
  const diskTeam = new Disk();
  const orbitTeam = await openVault({ seed: 632, disk: diskTeam, local: new Disk(), carrier: teamCarrier, keys: pair });
  try {
    const secret = "SYNC-TEAM-FOLDER-8823";
    await seedPair(orbitTeam, secret, "KEEP-TEAM-FOLDER");
    const done = await eraseTask(orbitTeam);
    equal(done.pendingRemovals, 1, "must wait even when carrier.kind is folder if Sync is active");
    ok(memHas(diskTeam, secret));
  } finally {
    await orbitTeam.close();
  }
});

test("phone without Obsidian Sync removes old log file after verification; phone with Sync waits", { tags: ["store.erase-shared"] }, async (t: TestContext) => {
  const pair = await newKeys();

  const hostDiskOf = (disk: Disk): HostDisk => ({
    keeps: "app",
    list: async folder => (await disk.list(folder)).map(path => ({ path, bytes: (disk.data.get(path) ?? "").length, changed: 0 })),
    read: path => disk.read(path),
    write: (path, text) => disk.write(path, text),
    remove: path => disk.remove(path),
    watch: (cb, signal) => disk.watch(cb, signal),
  });
  const syncOff = createObsidianSyncAdapter({ app: createFakeObsidianSyncApp({ enabled: false }).app, clock: createFakeClock() });
  t.after(() => syncOff.dispose());
  const diskOff = new Disk();
  const phoneOff = await openVault({
    seed: 640,
    disk: diskOff,
    local: new Disk(),
    carrier: forRecords(offline(hostDiskOf(diskOff)).carrier, syncOff),
    keys: pair,
    device: "phone",
  });
  try {
    const secret = "PHONE-NO-SYNC-5501";
    await seedPair(phoneOff, secret, "PHONE-KEEP");
    const done = await eraseTask(phoneOff);
    equal(done.pendingRemovals, 0, "phone without Sync must not wait forever");
    equal(memHas(diskOff, secret), false);
    equal(phoneOff.store.table(tasks).get("task:keep")?.title, "Keep PHONE-KEEP");
  } finally {
    await phoneOff.close();
  }

  const syncOn = createObsidianSyncAdapter({ app: createFakeObsidianSyncApp({ allowTypes: ["unsupported"], vaultId: "v-phone" }).app, clock: createFakeClock() });
  t.after(() => syncOn.dispose());
  const diskOn = new Disk();
  const phoneOn = await openVault({
    seed: 641,
    disk: diskOn,
    local: new Disk(),
    carrier: forRecords(offline(hostDiskOf(diskOn)).carrier, syncOn),
    keys: pair,
    device: "phone",
  });
  try {
    const secret = "PHONE-WITH-SYNC-5502";
    await seedPair(phoneOn, secret, "PHONE-KEEP");
    const done = await eraseTask(phoneOn);
    equal(done.pendingRemovals, 1, "phone with Sync must wait");
    ok(memHas(diskOn, secret));
  } finally {
    await phoneOn.close();
  }
});

test("crash between writing replacement and removing old file leaves both intact, and next start clears the old file and earlier waiting removals", { tags: ["store.erase-shared"] }, async (t: TestContext) => {
  const { home } = await lab(t);
  const vaultRoot = join(home, "vault-crash");
  const deviceDir = join(home, "device-crash");
  await mkdir(vaultRoot, { recursive: true });
  await mkdir(deviceDir, { recursive: true });

  const pair = await newKeys();
  const git = new GitCarrier({ root: vaultRoot, configDir: ".obsidian", deviceDir: async () => deviceDir, clock: realClock() });
  const sync = createObsidianSyncAdapter({ app: createFakeObsidianSyncApp({ enabled: false }).app, clock: createFakeClock() });
  t.after(() => sync.dispose());

  const disk = new Disk();
  const local = new Disk();
  const secret = "CRASH-BETWEEN-WRITE-REMOVE-6123";
  const sibling = "SIBLING-SURVIVES-CRASH";

  const orbit = await openVault({ seed: 650, disk, local, carrier: forRecords(git, sync), keys: pair });
  let crashedDisk!: Disk;
  let crashedLocal!: Disk;
  try {
    await seedPair(orbit, secret, sibling);
    disk.hook = (kind, file) => {
      if (kind === "remove" && file.startsWith("log/")) {
        crashedDisk = disk.fork();
        crashedLocal = local.fork();
        throw new Error("CRASH_BEFORE_REMOVE");
      }
    };
    await rejects(eraseTask(orbit), /CRASH_BEFORE_REMOVE/);
    delete disk.hook;
  } finally {
    delete disk.hook;
    await orbit.close();
  }

  const logFilesAtCrash = [...crashedDisk.data.entries()].filter(([p]) => p.startsWith("log/") && p.endsWith(".jsonl"));
  ok(logFilesAtCrash.some(([, text]) => text.includes(secret)), "old file still present at crash");
  ok(logFilesAtCrash.some(([, text]) => !text.includes(secret) && text.includes(sibling)), "verified replacement with sibling already on disk before remove was attempted");

  const recovered = await openVault({
    seed: 651,
    disk: crashedDisk,
    local: crashedLocal,
    carrier: forRecords(git, sync),
    keys: pair,
  });
  try {
    await recovered.store.load(tasks);
    equal(recovered.store.log.unread.size, 0);
    equal(memHas(crashedDisk, secret), false, "next start finishes removing the waiting old file");
    equal(recovered.store.table(tasks).get("task:target"), undefined);
    equal(recovered.store.table(tasks).get("task:keep")?.title, "Keep " + sibling);
    equal((await recovered.me.call(eraseStatus, {})).out.pendingOwnRemovals, 0);
  } finally {
    await recovered.close();
  }
});

test("switching Git on after erasing with Git off sends no old file and keeps erased words out of Git history and restored backups", { tags: ["store.erase-shared"] }, async (t: TestContext) => {
  const world = await shared(t, { "Notes/Keep.md": "# Keep\n" });
  const { root, device } = await world.folder("Alice");

  const pair = await newKeys();
  const local = new Disk();
  const sync = createObsidianSyncAdapter({ app: createFakeObsidianSyncApp({ enabled: false }).app, clock: createFakeClock() });
  t.after(() => sync.dispose());

  const secret = "NEVER-IN-GIT-8942";
  const sibling = "SHIPPED-TO-GIT-SIBLING";
  let savedOldPath = "";
  let savedOldBody = "";

  const gitOff = new GitCarrier({ root, configDir: ".obsidian", deviceDir: async () => device, clock: realClock() });
  const orbit1 = await openVault({
    seed: 660,
    disk: fsDisk(root),
    local,
    carrier: forRecords(gitOff, sync),
    keys: pair,
  });
  try {
    await seedPair(orbit1, secret, sibling);
    const [hit] = await filesContaining(root, secret);
    ok(hit, "positive control: old file holds secret before erase");
    savedOldPath = hit!;
    savedOldBody = await readFile(join(root, hit!), "utf8");

    const done = await eraseTask(orbit1);
    equal(done.pendingRemovals, 0);
    equal((await filesContaining(root, secret)).length, 0, "old file gone before Git is ever switched on");
  } finally {
    await orbit1.close();
  }

  const side = await world.open("Alice");
  const orbit2 = await openVault({
    seed: 661,
    disk: fsDisk(root),
    local: local.fork(),
    carrier: forRecords(side.carrier, sync),
    keys: pair,
  });
  try {
    await orbit2.me.call(updateSettings, { for: "device", set: { [gitCarries.id]: true } });
    const state = await side.now();
    equal(state.phase, "settled");
    const { stdout: historyHits } = await exec("git", ["-C", world.server, "log", "--all", "-S", secret, "--format=%H"]);
    equal(historyHits.trim(), "", "erased phrase must never enter remote Git history");
    const { stdout: siblingHits } = await exec("git", ["-C", world.server, "log", "--all", "-S", sibling, "--format=%H"]);
    ok(siblingHits.trim().length > 0, "sibling record must arrive in remote Git");
    equal((await filesContaining(root, secret)).length, 0, "erased words must not come back after Git sync");
  } finally {
    await orbit2.close();
  }

  await writeFile(join(root, savedOldPath), savedOldBody, "utf8");
  const gitOffAgain = new GitCarrier({ root, configDir: ".obsidian", deviceDir: async () => device, clock: realClock() });
  const orbit3 = await openVault({
    seed: 662,
    disk: fsDisk(root),
    local: local.fork(),
    carrier: forRecords(gitOffAgain, sync),
    keys: pair,
  });
  try {
    await orbit3.store.load(tasks);
    equal(orbit3.store.table(tasks).get("task:target"), undefined, "restored old file must not revive erased record");
    equal(orbit3.store.table(tasks).get("task:keep")?.title, "Keep " + sibling);
    equal((await filesContaining(root, secret)).length, 0, "restored own old file is scrubbed again when Git is off");
  } finally {
    await orbit3.close();
    await rm(join(root, "Orbit-Ob"), { recursive: true, force: true }).catch(() => {});
  }
});
