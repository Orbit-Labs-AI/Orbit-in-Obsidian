import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { accessModule } from "../../../../src/contracts/access.ts";
import {
  conflictAuthority, conflictCollections, keepConflictReceipt, listConflicts, oldConflictWriter, recordConflict,
  type ConflictIssue, type ConflictLedger,
} from "../../../../src/contracts/conflict.ts";
import { ensureFile, registeredFiles } from "../../../../src/contracts/document.ts";
import { guardModule, livePrivacy, privateFolder, transferGuard, type Guard } from "../../../../src/contracts/guard.ts";
import { transport, type Transport } from "../../../../src/contracts/sync.ts";
import { contract, implement, offer, updateSettings, type Key, type Module, type Orbit, type Setup } from "../../../../src/kernel/index.ts";
import { GitCarrier } from "../../../../src/platform/desktop/git-carrier/index.ts";
import { records, conflictRule } from "../../../../src/modules/sync/conflict/records.ts";
import { World } from "../../../kit/world/world.ts";
import { VaultDevice } from "../../../modules/document/harness.ts";
import { unconfirmedList } from "../../../modules/guard/unconfirmed.ts";
import { clock, shared } from "./two.ts";
import { simpleGuard } from "./simple-guard.ts";

const sampleIssue = (): ConflictIssue => ({
  file: null, kind: "text", base: "base", anchor: null,
  first: { words: "ours", sum: "A", copy: null, by: { person: "ada", device: "a", at: null } },
  second: { words: "theirs", sum: "B", copy: null, by: { person: "ben", device: "b", at: null } },
});

function pickRealGit(binDir: string): string {
  for (const dir of (process.env.PATH ?? "").split(delimiter).filter(Boolean)) {
    if (dir === binDir || process.platform === "darwin" && dir === "/usr/bin") continue;
    const candidate = join(dir, "git");
    if (existsSync(candidate)) return candidate;
  }
  return "/usr/bin/git";
}

function countLines(file: string): number {
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).length : 0;
}

function installGitWrapper(home: string) {
  const binDir = join(home, "gate-bin"), stateDir = join(home, "gate-state");
  mkdirSync(binDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  const countFile = join(stateDir, "check-ignore-count");
  writeFileSync(countFile, "");
  const realGit = pickRealGit(binDir);
  const lines = [
    "#!/bin/sh",
    "is_ignore=0",
    'for arg in "$@"; do',
    '  if [ "$arg" = "check-ignore" ]; then is_ignore=1; fi',
    "done",
    'if [ "$is_ignore" -ne 1 ]; then',
    '  exec "' + realGit + '" "$@"',
    "fi",
    'tmp="' + stateDir + '/in.$$"',
    'out="' + stateDir + '/out.$$"',
    'cat > "$tmp"',
    "code=0",
    '"' + realGit + '" "$@" < "$tmp" > "$out" || code=$?',
    "printf 'x\\n' >> '" + countFile + "'",
    'if [ -f "' + stateDir + '/hold" ] && tr \'\\000\' \'\\n\' < "$tmp" | grep -q "Secret/Plan.md"; then',
    '  touch "' + stateDir + '/started"',
    "  n=0",
    '  while [ ! -f "' + stateDir + '/release" ] && [ "$n" -lt 500 ]; do',
    "    sleep 0.02",
    "    n=$((n+1))",
    "  done",
    "fi",
    'if [ -f "' + stateDir + '/hold-all" ]; then',
    '  touch "' + stateDir + '/started-all"',
    "  m=0",
    '  while [ ! -f "' + stateDir + '/release-all" ] && [ "$m" -lt 500 ]; do',
    "    sleep 0.02",
    "    m=$((m+1))",
    "  done",
    "fi",
    'cat "$out"',
    'rm -f "$tmp" "$out"',
    'exit "$code"',
  ];
  const gitPath = join(binDir, "git");
  writeFileSync(gitPath, lines.join("\n") + "\n");
  chmodSync(gitPath, 0o755);
  const oldPath = process.env.PATH ?? "";
  process.env.PATH = binDir + delimiter + oldPath;
  const releaseAll = () => {
    if (!existsSync(stateDir)) return;
    for (const flag of ["release", "release-all"]) writeFileSync(join(stateDir, flag), "1");
  };
  return {
    stateDir,
    spawns: () => countLines(countFile),
    releaseAll,
    restorePath: () => { process.env.PATH = oldPath; },
  };
}

async function waitForFile(path: string, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!existsSync(path)) {
    if (Date.now() > end) throw new Error("timed out waiting for " + path);
    await delay(10);
  }
}

async function pumpUntil<T>(world: World, work: PromiseLike<T>, wallMs = 15_000): Promise<T> {
  const promise = Promise.resolve(work);
  let done = false, value: T | undefined, failure: unknown, failed = false;
  void promise.then(v => { done = true; value = v; }, e => { done = true; failed = true; failure = e; });
  const end = Date.now() + wallMs;
  while (!done && Date.now() < end) {
    await world.run(world.now + 5);
    if (!done) await delay(5);
  }
  if (!done) throw new Error("work did not finish within wall budget");
  if (failed) throw failure;
  return value as T;
}

function teamDevice(world: World, extraModules: readonly Module[], services: Setup["services"]): VaultDevice {
  const device = new VaultDevice(world, extraModules, "ada");
  const baseSetup = device.setup.bind(device), baseHost = device.host.bind(device);
  device.host = () => ({ ...baseHost(), privacy: { tell() {} } });
  device.setup = () => {
    const base = baseSetup();
    return {
      ...base,
      workspace: { kind: "team", name: "Harbour" },
      environment: { role: "maintainer" },
      services: [...base.services ?? [], ...services ?? []],
    };
  };
  return device;
}

async function guardOf(world: World, orbit: Orbit): Promise<Guard> {
  let found: Guard | undefined;
  const stop = orbit.me.items(transferGuard, items => { found = items.find(item => item.module === "guard")?.code; });
  await world.finish(orbit.still());
  stop();
  assert.ok(found);
  return found;
}

const logOnDisk = (device: VaultDevice) => device.disk.names("log/").map(name => device.disk.peek(name)).join("");

test("an ignore rule arriving during initial fetch never leaves a stale shared answer that writes the ignored note into log/", async t => {
  const s = await shared(t, { "Notes/Base.md": "base\n", ".gitignore": "*.tmp\n" });
  const { root, device: deviceDir } = await s.folder("Ada");
  writeFileSync(join(s.seed, ".gitignore"), "*.tmp\nSecret/\n");
  await s.at(s.seed, "add", ".gitignore");
  await s.at(s.seed, "commit", "-qm", "ignore secret folder");
  await s.at(s.seed, "push", "-q", "origin", "main");

  const wrapper = installGitWrapper(s.home);
  const world = new World(169);
  let onPassed: (step: string) => Promise<void> = async () => {};
  const carrier = new GitCarrier({
    root, configDir: ".obsidian", deviceDir: async () => deviceDir, clock: clock(),
    passed: async step => { await onPassed(step); },
  });
  const device = teamDevice(world, [{ of: guardModule, load: () => import("../../../../src/modules/guard/index.ts") }], [offer(transport, carrier)]);
  const life = new AbortController();
  let ended: Promise<void> = Promise.resolve();
  const fetched1 = Promise.withResolvers<void>(), releaseFetched = Promise.withResolvers<void>();
  try {
    const orbit = await device.open();
    await unconfirmedList(world, orbit);
    await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }, { press: orbit.press() }));
    const guard = await guardOf(world, orbit);

    let paused = false;
    onPassed = async step => {
      if (step === "fetched" && !paused) {
        paused = true;
        fetched1.resolve();
        await releaseFetched.promise;
      }
    };
    writeFileSync(join(wrapper.stateDir, "hold"), "1");
    ended = carrier.start({ brought() {} }, life.signal);
    carrier.use(true, guard);
    const roundOne = carrier.now(life.signal);

    await Promise.race([fetched1.promise, delay(20_000).then(() => { throw new Error("initial fetch hook not reached"); })]);
    assert.equal(guard.privacy("Secret/Plan.md"), "unknown", "lookup is bound and has not scanned Secret/Plan.md");
    const duringLive = livePrivacy(guard, "Secret/Plan.md");
    await waitForFile(join(wrapper.stateDir, "started"));
    rmSync(join(wrapper.stateDir, "hold"), { force: true });
    releaseFetched.resolve();
    await roundOne;
    writeFileSync(join(wrapper.stateDir, "release"), "1");

    const askedDuringFetch = await duringLive;
    const afterSync = guard.privacy("Secret/Plan.md");
    device.vault.seed("Secret/Plan.md", "secret plan body");
    const key = (await pumpUntil(world, orbit.me.call(ensureFile, { path: "Secret/Plan.md" }))).out.file;
    const isPrivate = orbit.me.get(registeredFiles, key)?.$.private;
    const sharedAfter = logOnDisk(device);
    const leakedPath = sharedAfter.includes("Secret/Plan.md"), leakedKey = sharedAfter.includes(key);
    t.diagnostic("askedDuringFetch=" + askedDuringFetch + " afterSync=" + afterSync + " keyPrivate=" + isPrivate + " logHasPath=" + leakedPath + " logHasKey=" + leakedKey);

    assert.notEqual(askedDuringFetch, "shared", "an answer from before the ignore rule change is not returned as shared");
    assert.notEqual(afterSync, "shared", "after sync finishes the ignored note is not shared");
    assert.equal(guard.privacy("Secret/Plan.md"), "private");
    assert.equal(isPrivate, true, "ignored note gets a private key, never a shared one");
    assert.ok(!leakedPath, "Secret/Plan.md path is absent from shared log/");
    assert.ok(!leakedKey, "ignored note key is absent from shared log/");

    const controlPath = "Notes/FreshShared.md";
    device.vault.seed(controlPath, "fresh body");
    const controlKey = (await pumpUntil(world, orbit.me.call(ensureFile, { path: controlPath }))).out.file;
    assert.equal(orbit.me.get(registeredFiles, controlKey)?.$.private, false);
    assert.ok(logOnDisk(device).includes(controlKey), "positive control shared key appears in log/");
  } finally {
    wrapper.releaseAll();
    releaseFetched.resolve();
    life.abort();
    await ended.catch(() => {});
    await device.close();
    wrapper.restorePath();
  }
});

const rights = contract({ id: "rights", name: { en: "Rights", zh: "权限" }, guards: true });
const syncContract = contract({
  id: "sync", name: { en: "Sync", zh: "同步" }, needs: [accessModule, guardModule],
  collections: conflictCollections, gives: [conflictAuthority],
  operations: { listConflicts, recordConflict, keepConflictReceipt, importTeamConflicts: oldConflictWriter.team, importSoloConflicts: oldConflictWriter.solo },
});

test("listing 300 unknown conflict paths batches git check-ignore instead of flooding the queue or starving privacyLive", async t => {
  const s = await shared(t, { "Notes/Base.md": "base\n", ".gitignore": "*.tmp\n" });
  const { root, device: deviceDir } = await s.folder("AdaFlood");
  const wrapper = installGitWrapper(s.home);
  const world = new World(169);
  const carrier = new GitCarrier({ root, configDir: ".obsidian", deviceDir: async () => deviceDir, clock: clock() });
  let ledger!: ConflictLedger;
  const modules: Module[] = [
    { of: accessModule, load: () => import("../../../../src/modules/access/index.ts") },
    { of: guardModule, load: () => import("../../../../src/modules/guard/index.ts") },
    { of: rights, load: async () => ({ default: implement(rights, () => ({ guard: { may: () => ({ yes: true }), sees: () => true } })) }) },
    { of: syncContract, load: async () => ({ default: implement(syncContract, context => {
      const part = records(context, undefined);
      ledger = part.ledger;
      return { operations: part.operations, gives: { "sync.conflicts": conflictRule } };
    }) }) },
  ];
  const device = teamDevice(world, modules, [offer(transport, carrier as Transport)]);
  const life = new AbortController();
  let ended: Promise<void> = Promise.resolve();
  try {
    const orbit = await device.open();
    await world.finish(orbit.part("sync").start());
    await unconfirmedList(world, orbit);
    await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }, { press: orbit.press() }));
    const guard = await guardOf(world, orbit);

    ended = carrier.start({ brought() {} }, life.signal);
    carrier.use(true, guard);
    const signal = life.signal;
    await carrier.now(AbortSignal.timeout(20_000));

    guard.ignoresChanged(() => false);
    for (let i = 0; i < 300; i++) {
      await world.finish(ledger.save({ conflict: ("conflict:b" + i) as Key<"conflict">, path: "Notes/c" + i + ".md", issue: sampleIssue() }, orbit.me));
    }
    carrier.touched(".gitignore");
    assert.equal(guard.privacy("Notes/c0.md"), "unknown", "seeded conflict paths are unscanned before list");

    const baseStart = performance.now();
    assert.equal(await livePrivacy(guard, "Notes/UrgentBaseline.md"), "shared");
    const baselineMs = performance.now() - baseStart;

    const spawnsBefore = wrapper.spawns(), processesBefore = carrier.processes;
    const listStart = performance.now();
    const listing = ledger.list({}, orbit.me, false).then(out => ({ out, ms: performance.now() - listStart }));
    await delay(5);
    const urgentStart = performance.now();
    const urgent = livePrivacy(guard, "Notes/Urgent.md").then(scope => ({ scope, ms: performance.now() - urgentStart }));
    const [listed, urgentOut] = await Promise.all([listing, urgent]);
    const spawns = wrapper.spawns() - spawnsBefore, gitProcesses = carrier.processes - processesBefore;
    console.log("flood-proof checkIgnoreSpawns=" + spawns + " gitProcesses=" + gitProcesses + " totalEntries=" + listed.out.total + " listMs=" + Math.round(listed.ms) + " baselineMs=" + Math.round(baselineMs) + " urgentMs=" + Math.round(urgentOut.ms) + " urgentScope=" + urgentOut.scope);

    assert.equal(listed.out.total, 300, "all 300 shared conflict entries survive the live check");
    assert.ok(spawns <= 12, "expected O(1) check-ignore processes for 300 paths, spawned " + spawns);
    assert.equal(urgentOut.scope, "shared");
    assert.ok(urgentOut.ms < 2_000, "concurrent privacyLive must resolve well under 2s, took " + Math.round(urgentOut.ms) + " ms");
  } finally {
    wrapper.releaseAll();
    life.abort();
    await ended.catch(() => {});
    await device.close();
    wrapper.restorePath();
  }
});

test("concurrent Exchange.ask calls coalesce into one batched lookup with per-caller abort", async t => {
  const s = await shared(t, { "Notes/Base.md": "base\n", ".gitignore": "*.tmp\n" });
  const { root, device: deviceDir } = await s.folder("AdaBatch");
  const wrapper = installGitWrapper(s.home);
  const carrier = new GitCarrier({ root, configDir: ".obsidian", deviceDir: async () => deviceDir, clock: clock() });
  const stop = new AbortController();
  const ended = carrier.start({ brought() {} }, stop.signal);
  carrier.use(true, simpleGuard);
  try {
    await carrier.now(AbortSignal.timeout(20_000));
    writeFileSync(join(wrapper.stateDir, "hold-all"), "1");
    const controllers = Array.from({ length: 25 }, () => new AbortController());
    const before = wrapper.spawns();
    const calls = controllers.map((c, i) => carrier.ignored(i < 20 ? "Notes/BatchPath.md" : "Notes/BatchOther.md", c.signal));
    await waitForFile(join(wrapper.stateDir, "started-all"));
    controllers[2]!.abort();
    const abortedResult = await Promise.race([calls[2]!, delay(3_000).then(() => "hung")]);
    rmSync(join(wrapper.stateDir, "hold-all"), { force: true });
    writeFileSync(join(wrapper.stateDir, "release-all"), "1");
    const rest = await Promise.all(calls);
    const spawns = wrapper.spawns() - before;
    t.diagnostic("batch check-ignore spawns=" + spawns + " for 25 concurrent asks on 2 distinct paths; aborted caller=" + JSON.stringify(abortedResult));
    assert.equal(abortedResult, null, "aborted caller gets null promptly");
    for (let i = 0; i < rest.length; i++) if (i !== 2) assert.equal(rest[i], false, "caller " + i + " still gets its answer");
    assert.ok(spawns <= 2, "expected one batched check-ignore spawn, got " + spawns);
  } finally {
    wrapper.releaseAll();
    stop.abort();
    await ended.catch(() => {});
    wrapper.restorePath();
  }
});

test("a live ask after an aborted caller gets the real answer instead of the aborted batch's null", async t => {
  const s = await shared(t, { "Notes/Base.md": "base\n", ".gitignore": "*.tmp\n" });
  const { root, device: deviceDir } = await s.folder("AdaAbortBatch");
  const wrapper = installGitWrapper(s.home);
  const carrier = new GitCarrier({ root, configDir: ".obsidian", deviceDir: async () => deviceDir, clock: clock() });
  const stop = new AbortController();
  const ended = carrier.start({ brought() {} }, stop.signal);
  carrier.use(true, simpleGuard);
  try {
    await carrier.now(AbortSignal.timeout(20_000));
    writeFileSync(join(wrapper.stateDir, "hold-all"), "1");
    const first = new AbortController(), live = new AbortController();
    const aborted = carrier.ignored("Notes/AfterAbort.md", first.signal);
    await waitForFile(join(wrapper.stateDir, "started-all"));
    first.abort();
    const liveCall = carrier.ignored("Notes/AfterAbort.md", live.signal);
    rmSync(join(wrapper.stateDir, "hold-all"), { force: true });
    writeFileSync(join(wrapper.stateDir, "release-all"), "1");
    const [abortedResult, liveResult] = await Promise.all([aborted, liveCall]);
    t.diagnostic("aborted caller=" + JSON.stringify(abortedResult) + " live caller=" + JSON.stringify(liveResult));
    assert.equal(abortedResult, null, "the aborted caller gets null");
    assert.equal(liveResult, false, "the live caller gets the real answer, not the aborted batch's null");
  } finally {
    wrapper.releaseAll();
    stop.abort();
    await ended.catch(() => {});
    wrapper.restorePath();
  }
});

test("a guard rule change landing with an ignore invalidation after judging prevents the judged batch from being pushed", async t => {
  const s = await shared(t, { "Plan.md": "old\n", ".gitignore": "*.secret\n" });
  let generation = 0, judged = 0;
  const privatePaths = new Set<string>();
  const guard: Guard = {
    ...simpleGuard,
    get generation() { return generation; },
    ignoresChanged() { generation++; },
    privacy: (path, ignored) => privatePaths.has(path) ? "private" : simpleGuard.privacy(path, ignored),
    going: async (files, signal, logs) => {
      if (files.some(file => file.path === "Plan.md" && !file.gone)) judged++;
      return simpleGuard.going(files, signal, logs);
    },
  };
  let leave = false, invalidate = () => {};
  const a = await s.add("A", { guard, passed(step) {
    if (!leave || step !== "built") return;
    leave = false;
    privatePaths.add("Plan.md");
    generation++;
    invalidate();
  } });
  invalidate = () => a.carrier.touched(".gitignore");
  await a.now();
  await a.write("Plan.md", "pending\n");
  leave = true;
  await a.now();
  assert.equal(judged, 1);
  assert.equal(await s.there("Plan.md"), "old", "the judged batch is not pushed after the rule change");
  assert.equal(a.carrier.state.phase, "paused");
  assert.equal(a.carrier.state.says?.en, "Sync protection changed. Orbit will check the files again");
  a.carrier.online();
  await a.now();
  assert.equal(judged, 2, "the batch is judged again under the new rule");
  assert.equal(await s.there("Plan.md"), "old", "the newly private file stays off the remote");
  assert.equal(a.carrier.place("Plan.md")?.why, "unknown");
});
