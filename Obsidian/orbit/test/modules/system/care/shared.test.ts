import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import type { DeviceInfo, DeviceSummary } from "../../../../src/contracts/transfer.ts";
import { reviewCleanup, type CleanupSource } from "../../../../src/platform/services/obsolete.ts";
import { Device, World } from "../../../kit/world/world.ts";

const tags = ["system.clean-shared"];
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
  const state = { generation: "first", stamp: 1, linked: false, modified: past, interrupt: false, locked: false };
  const commits: string[][] = [];
  const source: CleanupSource = {
    async read() {
      return { generation: state.generation, files: disk.names().map(path => ({
        path, identity: String(state.stamp), modified: state.modified, text: disk.peek(path)!,
        bytes: new TextEncoder().encode(disk.peek(path)).length, linked: state.linked,
      })) };
    },
    async commit(generation, paths, approve, signal) {
      if (state.locked || generation !== state.generation) return false;
      state.locked = true;
      try {
        if (state.interrupt) throw new Error("interrupted");
        if (!await approve() || signal.aborted || generation !== state.generation) return false;
        commits.push([...paths]);
        return true;
      } finally { state.locked = false; }
    },
  };
  const signal = new AbortController().signal;
  const review = (view = devices) => reviewCleanup(source, view, clock.now(), signal);
  return { disk, old, moved, state, devices, commits, review, signal, clock };
}

test("only a recognized retired index and a genuinely silent device marker qualify, never a profile, note or pending record", { tags }, async () => {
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

test("one immutable set is approved under the lock; replacement, revocation, interruption and competing writers publish nothing", { tags }, async () => {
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
