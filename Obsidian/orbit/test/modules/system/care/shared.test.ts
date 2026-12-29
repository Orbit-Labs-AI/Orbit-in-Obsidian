import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { mkdir, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { careContract, cleanDevice, cleanShared, deviceIndexes, inspectShared } from "../../../../src/contracts/system-care.ts";
import { diagnostic, systemModule } from "../../../../src/contracts/system.ts";
import { syncRelease, syncStatus, transport, type Transport } from "../../../../src/contracts/sync.ts";
import { oldVersion, start, transferHost } from "../../../../src/contracts/transfer.ts";
import { agentEntry, contract, implement, offer, settingsParts, updateSettings, type AgentEntry } from "../../../../src/kernel/index.ts";
import { modules } from "../../../../src/modules/index.ts";
import { careHandlers } from "../../../../src/modules/system/care/index.ts";
import { sharedCare } from "../../../../src/platform/services/system-care.ts";
import { blobId } from "../../../../src/platform/desktop/git/index.ts";
import { Folder } from "../../../../src/platform/desktop/git-carrier/folder.ts";
import { neverMoves } from "../../../../src/platform/desktop/git-carrier/left-out.ts";
import { retiredBlobs } from "../../../../src/platform/desktop/git-carrier/outgoing.ts";
import type { DeviceInfo, DeviceSummary } from "../../../../src/contracts/transfer.ts";
import { reviewCleanup, type CleanupSource } from "../../../../src/platform/services/obsolete.ts";
import { Device, World } from "../../../kit/world/world.ts";

const root = "Collaboration/state/";
const silent = "d42c1267-349d-42af-8bea-afb079f95f63";
const live = "9b559c72-332d-48be-aeb7-25cc2392217b";
const marker = root + "devices/ada--" + silent + ".json";
const snapshot = root + "index/ada.json";

function workspace() {
  const world = new World(), { disk, clock } = new Device(world, [], "gh-ada");
  const past = clock.now() - 181 * 86_400_000, seen = new Date(past).toISOString();
  const old: DeviceInfo = { device: silent, person: "ada", build: "0.1.0-dev.23", is: "silent", here: false,
    seen, old: [], recent: false, readsStore: true, decisionFormat: 2 };
  const moved: DeviceInfo = { ...old, device: live, is: "moved", here: true, recent: true, build: "0.1.0-dev.24" };
  const devices: DeviceSummary = {
    devices: [old, moved], problems: [], waiting: [], storeWaiting: [],
    team: { tieBreaker: "", decisionFormat: 2, decisionFormatBy: "", decisionFormatAt: null, changedBy: "", changedAt: null, maintainers: [], decisionWaiting: [] },
  };
  const report = { schema: 1, login: "ada", device: silent, at: seen, build: old.build, decisionFormat: 2 };
  const index = { schema: 1, observer: "ada", observedAt: seen, items: [],
    scope: { version: 1, rosterSource: "", watchedFolders: [""], excludedFolders: ["Collaboration"], maxFiles: 5000, maxFileBytes: 1048576 } };
  disk.put(marker, JSON.stringify(report));
  disk.put(snapshot, JSON.stringify(index));
  disk.put(root + "devices/ada--" + live + ".json", JSON.stringify({ ...report, device: live }));
  disk.put(root + "index/bob.json", JSON.stringify({ ...index, observer: "bob", note: "keep" }));
  disk.put(root + "index/data.json", "{}");
  disk.put(root + "index/README.md", "a note");
  disk.put("Notes/ada.json", JSON.stringify(index));
  disk.put(root + "accounts/ada/identity--" + silent + ".json", '{"entries":{"onboarding.v1":[true,1]}}');
  disk.put("Orbit-Ob/log/pending.json", JSON.stringify(report));
  const state = { generation: "first", stamp: 1, linked: false, modified: past, interrupt: false, locked: false, delay: 0 };
  const commits: string[][] = [];
  const source: CleanupSource = {
    async read() {
      return { generation: state.generation, files: disk.names().map(path => ({
        path, version: path + ":" + disk.peek(path), identity: String(state.stamp), modified: state.modified, text: disk.peek(path)!,
        bytes: new TextEncoder().encode(disk.peek(path)).length, linked: state.linked,
      })) };
    },
    async commit(generation, selected, approve, signal) {
      if (state.locked || generation !== state.generation) return false;
      state.locked = true;
      try {
        if (state.delay) await new Promise<void>(resolve => {
          const cancel = world.later(state.delay, resolve);
          signal.addEventListener("abort", () => { cancel(); resolve(); }, { once: true });
        });
        signal.throwIfAborted();
        if (state.interrupt) throw new Error("interrupted");
        if (!await approve() || signal.aborted || generation !== state.generation) return false;
        commits.push(selected.map(file => file.path));
        return true;
      } finally { state.locked = false; }
    },
  };
  const signal = new AbortController().signal;
  const review = (view = devices) => reviewCleanup(source, view, clock.now(), signal);
  return { disk, old, moved, state, devices, commits, review, signal, clock, source, world };
}

test("only a recognized retired index and a genuinely silent device marker qualify, never a profile, note or pending record", { tags: ["system.clean-shared"] }, async () => {
  const { disk, review, old, moved, devices, state, clock, commits } = workspace();
  const before = disk.names();
  const preview = await review();
  deepStrictEqual(preview.files.map(({ path, bytes }) => [path, bytes]), [marker, snapshot].map(path => [path, disk.peek(path)!.length]));
  equal(commits.length, 0);
  deepStrictEqual(disk.names(), before);
  for (const view of [
    { ...devices, team: null }, { ...devices, devices: [] }, { ...devices, problems: [marker] },
    { ...devices, devices: [moved, { ...old, is: "old" as const, recent: true }] },
    { ...devices, waiting: ["ada"] }, { ...devices, storeWaiting: ["ada"] },
  ]) equal((await review(view)).files.length, 0);
  const active = await review({ ...devices, devices: [old, { ...moved, old: [silent] }] });
  deepStrictEqual(active.files.map(row => row.path), [snapshot]);
  state.modified = clock.now();
  ok(!(await review()).files.some(row => row.path === marker));
  state.linked = true;
  equal((await review()).files.length, 0);
});

test("one immutable set is approved under the lock; replacement, revocation, interruption and competing writers publish nothing", { tags: ["system.clean-shared"] }, async () => {
  const { disk, review, state, commits, signal } = workspace();
  const yes = async () => { ok(state.locked); return true; };
  for (const change of [
    () => { state.stamp++; },
    () => { state.generation = "second"; },
    () => { disk.put(marker, disk.peek(marker)!.replace("dev.23", "dev.22")); },
    () => { state.locked = true; },
  ]) {
    const plan = await review();
    change();
    equal(await plan.commit(yes, signal), false);
  }
  state.locked = false;
  equal(await (await review()).commit(async () => false, signal), false);
  state.interrupt = true;
  await rejects((await review()).commit(yes, signal), /interrupted/);
  equal(state.locked, false);
  equal(commits.length, 0);
  state.interrupt = false;
  equal(await (await review()).commit(yes, signal), true);
  deepStrictEqual(commits, [[snapshot]]);
});

test("the approved legacy paths are read from the Git tip even though ordinary sync excludes Collaboration", { tags: ["system.clean-shared"] }, async () => {
  const { source, devices, clock, signal } = workspace();
  equal(neverMoves(marker), "excluded");
  equal(neverMoves(snapshot), "excluded");
  const plan = await reviewCleanup({
    ...source,
    async read(stop, names) {
      ok(names?.has(marker) && names.has(snapshot), "cleanup must select the two Git paths independently of normal sync");
      ok(!names.has("Notes/ada.json"));
      const all = await source.read(stop, names);
      const blobs = await retiredBlobs({
        async *tree(tip, _signal, paths) {
          equal(tip, all.generation);
          ok(paths?.includes(marker) && paths.includes(snapshot));
          for (const file of all.files) yield { path: file.path, mode: "100644", type: "blob", oid: file.version };
          yield { path: "Collaboration/index/ada.json", mode: "120000", type: "blob", oid: "link" };
        },
      }, all.generation, names, stop);
      deepStrictEqual([...blobs.keys()], [marker, snapshot]);
      return { ...all, files: all.files.filter(file => blobs.get(file.path) === file.version) };
    },
  }, devices, clock.now(), signal);
  deepStrictEqual(plan.files.map(file => file.path), [marker, snapshot]);
});

test("only excluded Collaboration layouts can be cleaned; Agent/collaboration still travels through ordinary sync", { tags: ["system.clean-shared"] }, async () => {
  const { disk, review, signal, commits } = workspace();
  const first = "Collaboration/index/ada.json", travelling = "Agent/collaboration/index/ada.json";
  const device = "Agent/collaboration/devices/ada--" + silent + ".json";
  disk.put(first, disk.peek(snapshot)!);
  disk.put(travelling, disk.peek(snapshot)!);
  disk.put(device, disk.peek(marker)!);
  equal(neverMoves(travelling), null);
  const plan = await review();
  deepStrictEqual(plan.files.map(file => file.path), [first, marker, snapshot]);
  ok(await plan.commit(async () => true, signal));
  deepStrictEqual(commits, [[first, marker, snapshot]]);
});

test("the final identity check refuses a still-open excluded index without a normal carrier entry", {
  tags: ["system.clean-shared"], skip: process.platform === "win32",
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-retired-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, snapshot), bytes = Buffer.from(workspace().disk.peek(snapshot)!);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
  const folder = new Folder(dir, "sha1", join(dir, ".git"), join(dir, ".git"));
  const selected = await folder.retired(new AbortController().signal, new Map([[snapshot, blobId("sha1", bytes)]]));
  equal(selected.length, 1);
  equal(folder.files.has(snapshot), false);
  const handle = await open(path, "r");
  try {
    equal(await folder.stillRetired(selected), false);
  } finally { await handle.close(); }
  equal(await folder.stillRetired(selected), true);
});

const care = contract({ id: "system", name: systemModule.name, signals: [diagnostic], ...careContract });
async function team(t: TestContext, kind: "solo" | "team" = "team", supported = true) {
  const { world, disk, state, commits, source } = workspace();
  const agent = contract({ id: "agent", uses: [agentEntry] });
  let entry!: AgentEntry;
  const device = new Device(world, [
    { of: agent, load: async () => ({ default: implement(agent, context => { entry = context.use(agentEntry); return {}; }) }) },
    ...modules.filter(({ of }) => ["docmodel", "guard", "sync", "transfer"].includes(of.id)),
    { of: care, load: async () => ({ default: implement(care, careHandlers) }) },
  ], "gh-ada");
  const local = { old: false, held: false, apart: null as Transport["state"]["says"], during: () => {}, rebuild: async () => 0 };
  const road: Transport = {
    get state() { return { phase: "settled" as const, waiting: 0, since: null, apart: !!local.apart, says: local.apart, cause: null }; },
    watch: () => () => {}, held: () => [], choices: () => null, place: () => null,
    choose: async () => false, keepBranch: async () => false, followAgain: async () => false,
    use() {}, nudge() {}, async now() {}, suspend(on) { local.held = on; }, async drained() { local.during(); },
  };
  const paths = [snapshot, marker];
  const host = sharedCare({
    ready: () => !local.held, watch: road.watch,
    review: (view, signal) => reviewCleanup(source, view, world.now, signal),
  });
  device.setup = () => ({
    person: device.person, workspace: { kind, name: "Local test" },
    environment: { carrier: "git", device: "computer", role: "maintainer" },
    services: [offer(transport, road), offer(deviceIndexes, { rebuild: () => local.rebuild() }), ...supported ? [host] : [],
      offer(transferHost, { open() {}, inspect: async () => ({ installed: [], carrierRunning: false }),
        versions: { build: "0.1.0-dev.24", local: () => null,
          list: async folder => paths.filter(p => p.slice(0, p.lastIndexOf("/")) === folder),
          read: async path => disk.peek(path) ?? null } }),
      offer(oldVersion, {
        read: async path => disk.peek(path) ?? null, devices: async () => [],
        records: async () => !local.old ? null : { store: "team", host: { paths: () => paths, roster: [], read: async path => disk.peek(path) } },
      }),
    ],
  });
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.still());
  await world.finish(orbit.part("system").start());
  let visible = false;
  const life = new AbortController(), stay = orbit.stay(orbit.me, life.signal);
  t.after(() => life.abort());
  stay.items(settingsParts, items => {
    const stop = items.find(item => item.id === "system.care")!.code!(stay, lines => {
      visible = lines.some(line => line.id === "system.obsolete");
    });
    if (stop) stay.leaving(stop);
  });
  const preview = async () => (await world.finish(orbit.me.call(inspectShared, {}, { press: orbit.press() }))).out;
  const accept = (id: string, confirm = true) => world.finish(orbit.me.call(cleanShared, { preview: id, confirm }, { press: orbit.press() }));
  const migrate = () => world.finish(orbit.me.call(start, {}, { press: orbit.press() }));
  const openAgent = async (restricted = false) => {
    await world.finish(orbit.part("agent").start());
    return entry.open({ from: orbit.me, agent: { id: "helper" }, signal: life.signal,
      bounds: ({ operation }) => restricted && operation === syncRelease
        ? { yes: false, code: "not-allowed", says: syncRelease.name } : { yes: true },
    });
  };
  return { world, orbit, local, state, preview, accept, migrate, commits, openAgent, visible: () => visible };
}

test("personal vaults and unsupported transports have no shared action even for a maintainer", { tags: ["system.clean-shared"] }, async t => {
  for (const [kind, supported] of [["solo", true], ["team", false]] as const) {
    const { orbit, preview, commits, visible } = await team(t, kind, supported);
    equal(visible(), false);
    equal(orbit.me.may(inspectShared, {}).yes, false);
    await rejects(preview());
    equal(commits.length, 0);
  }
});

test("shared cleanup refuses a settled branch that is apart, even after preview", { tags: ["system.clean-shared"] }, async t => {
  const { world, orbit, local, preview, migrate, accept, commits } = await team(t);
  await world.finish(orbit.part("sync").start());
  await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  local.old = true;
  await migrate();
  const id = (await preview()).preview!;
  const says = { en: "Incoming changes are pending.", zh: "有收到的修改尚待处理。" };
  local.apart = says;
  await rejects(accept(id), { code: "busy" });
  equal(local.held, false);
  await rejects(preview(), { code: "busy", says });
  equal(commits.length, 0);
});

test("a concurrent agent rebuild cannot take over the maintainer's sync release after cleanup commits", { tags: ["system.clean-shared"] }, async t => {
  const { world, orbit, local, preview, migrate, commits, openAgent } = await team(t);
  await world.finish(orbit.part("sync").start());
  await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  local.old = true;
  await migrate();
  const id = (await preview()).preview!, agent = await openAgent();
  const started = Promise.withResolvers<void>(), finished = Promise.withResolvers<void>();
  local.rebuild = async () => {
    started.resolve();
    await finished.promise;
    return 1;
  };
  const cleanup = started.promise.then(() =>
    orbit.me.call(cleanShared, { preview: id, confirm: true }, { press: orbit.press() })).finally(finished.resolve);
  const [removed, rebuilt] = await world.finish(Promise.allSettled([cleanup, agent.call(cleanDevice, {})]));
  deepStrictEqual(commits, [[marker, snapshot]]);
  const { out } = await world.finish(orbit.me.call(syncStatus, {}));
  equal(out.phase, "settled");
  equal(out.holds, undefined);
  equal(local.held, false);
  ok(removed.status === "fulfilled" && removed.value.out.removed === 2);
  ok(rebuilt.status === "fulfilled" && rebuilt.value.out.read === 1);
});

test("a restricted agent cannot inherit sync release when the maintainer's cleanup expires", { tags: ["system.clean-shared"] }, async t => {
  const { world, orbit, local, state, preview, migrate, commits, openAgent } = await team(t);
  await world.finish(orbit.part("sync").start());
  await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  local.old = true;
  await migrate();
  const id = (await preview()).preview!, agent = await openAgent(true);
  state.delay = 65_000;
  const finished = Promise.withResolvers<void>();
  local.rebuild = async () => { await finished.promise; return 1; };
  const cleanup = Promise.resolve(orbit.me.call(cleanShared, { preview: id, confirm: true }, { press: orbit.press() }));
  const rebuild = world.pause(5_000).then(() => agent.call(cleanDevice, {}));
  const [result, other] = await world.finish(Promise.allSettled([cleanup.finally(() => world.pause(1_000).then(finished.resolve)), rebuild]));
  equal(result.status, "rejected");
  equal(other.status, "fulfilled");
  equal(commits.length, 0);
  const { out } = await world.finish(orbit.me.call(syncStatus, {}));
  equal(out.phase, "settled");
  equal(out.holds, undefined);
  equal(local.held, false);
});

test("a commit stalled past the job deadline releases its own sync hold and lets the next cleanup run", { tags: ["system.clean-shared"] }, async t => {
  const { world, orbit, local, state, preview, accept, migrate, commits } = await team(t);
  await world.finish(orbit.part("sync").start());
  await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  local.old = true;
  await migrate();
  state.delay = 65_000;
  await rejects(accept((await preview()).preview!));
  equal(commits.length, 0);
  equal(state.locked, false);
  const { out } = await world.finish(orbit.me.call(syncStatus, {}));
  equal(out.phase, "settled");
  equal(out.holds, undefined);
  equal(local.held, false);
  state.delay = 0;
  equal((await accept((await preview()).preview!)).out.removed, 2);
  deepStrictEqual(commits, [[marker, snapshot]]);
});

test("a maintainer reviews after takeover; cancel, expiry and an agent cannot use the review, and sync resumes on every exit", { tags: ["system.clean-shared"] }, async t => {
  const { world, orbit, local, state, preview, accept, migrate, commits, visible } = await team(t);
  await world.finish(orbit.part("sync").start());
  await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  deepStrictEqual(await preview(), { preview: null, files: [] });
  local.old = true;
  await rejects(preview(), { code: "busy" });
  await migrate();
  equal(visible(), true);
  const first = await preview();
  deepStrictEqual(first.files.map(row => row.path), [marker, snapshot]);
  const id = first.preview!;
  equal(cleanShared.input.check({ preview: id, confirm: true, path: "Notes/ada.json" }).ok, false);
  const input = { preview: id, confirm: true };
  const agent = orbit.as({ person: "gh-ada", agent: { id: "helper" } }, "agent");
  await rejects(world.finish(agent.call(cleanShared, input)), { code: "person-only" });
  await rejects(world.finish(orbit.me.call(cleanShared, input)), { code: "person-only" });
  equal((await accept(id, false)).out.removed, 0);
  await rejects(accept(id), { code: "stale" });
  const expired = (await preview()).preview!;
  world.now += 120_001;
  await rejects(accept(expired), { code: "stale" });
  const changed = (await preview()).preview!;
  local.during = () => { state.stamp++; };
  await rejects(accept(changed), { code: "stale" });
  equal(local.held, false);
  local.during = () => orbit.setRole(undefined);
  await rejects(accept((await preview()).preview!));
  equal(local.held, false);
  equal(orbit.me.may(inspectShared, {}).yes, false);
  equal(visible(), false);
  orbit.setRole("maintainer");
  local.during = () => { ok(local.held); };
  state.interrupt = true;
  await rejects(accept((await preview()).preview!), { code: "failed" });
  equal(local.held, false);
  equal(commits.length, 0);
  state.interrupt = false;
  const approved = (await preview()).preview!;
  equal((await accept(approved)).out.removed, 2);
  await rejects(accept(approved), { code: "stale" });
  equal(local.held, false);
  deepStrictEqual(commits, [[marker, snapshot]]);
});
