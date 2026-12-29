import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, it, type TestContext } from "node:test";
import type { App, MarkdownView, Plugin, TFile } from "obsidian";
import { guardModule, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import {
  applyTeamLayout, layoutHost, layoutModule, listDeviceTabs, openDeviceTabs,
  publishTeamLayout, restorePreviousSidebars, saveTabHandoff, tabHandoff, type SidebarSnapshot,
} from "../../../src/contracts/layout.ts";
import { offer, Orbit, Refusal, updateSettings, type Host, type Module } from "../../../src/kernel/index.ts";
import guardImpl from "../../../src/modules/guard/index.ts";
import layoutImpl from "../../../src/modules/layout/index.ts";
import { notesOf, type Naming } from "../../../src/modules/layout/panels.ts";
import { carrier, Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";

const hook = registerHooks({
  resolve(specifier, context, next) {
    return specifier === "obsidian"
      ? { shortCircuit: true, url: "data:text/javascript,export class MarkdownView {} export class TFile {} export class TFolder {} export function setIcon() {}" }
      : next(specifier, context);
  },
});
const [obs, { createObsidianLayoutHost }] = await Promise.all([
  import("obsidian"),
  import("../../../src/platform/services/layout-host.ts"),
]).finally(() => hook.deregister());

const makeFile = (path: string): TFile => Object.assign(Object.create(obs.TFile.prototype) as TFile, { path, extension: "md" });

interface SyntheticLeaf {
  view: MarkdownView & { file?: TFile; save?: () => Promise<void> };
  detached: boolean;
  detach(): void;
  openFile(file: TFile, state?: { active?: boolean }): Promise<void>;
}

function createSyntheticObsidian(options: {
  files?: readonly string[];
  initialLeaves?: readonly { path: string; save?: () => Promise<void> }[];
  onOpenFile?: (file: TFile, leaf: SyntheticLeaf, index: number) => Promise<void> | void;
} = {}) {
  const vaultFiles = new Map<string, TFile>();
  for (const path of options.files ?? []) vaultFiles.set(path, makeFile(path));

  const leaves: SyntheticLeaf[] = [];
  const openedFiles: string[] = [];
  const focusedPaths: string[] = [];
  let layout: Record<string, unknown> = {
    left: { id: "left-split", type: "split", width: 260, children: [{ id: "l1", type: "tabs", children: [{ id: "fe", type: "leaf", state: { type: "file-explorer" } }] }] },
    right: { id: "right-split", type: "split", width: 300, children: [{ id: "r1", type: "tabs", children: [{ id: "s1", type: "leaf", state: { type: "search" } }] }] },
    "left-ribbon": { hiddenItems: {} },
  };
  let openCount = 0;

  const makeLeaf = (initial?: { path: string; save?: () => Promise<void> }): SyntheticLeaf => {
    const file = initial ? (vaultFiles.get(initial.path) ?? makeFile(initial.path)) : undefined;
    const view = Object.assign(Object.create(obs.MarkdownView.prototype) as MarkdownView & { file?: TFile; save?: () => Promise<void> }, {
      ...(file ? { file } : {}),
      ...(initial?.save ? { save: initial.save } : {}),
    });
    const leaf: SyntheticLeaf = {
      view,
      detached: false,
      detach() {
        leaf.detached = true;
        const idx = leaves.indexOf(leaf);
        if (idx >= 0) leaves.splice(idx, 1);
      },
      async openFile(nextFile: TFile) {
        const idx = openCount++;
        if (options.onOpenFile) await options.onOpenFile(nextFile, leaf, idx);
        leaf.view.file = nextFile;
        openedFiles.push(nextFile.path);
      },
    };
    leaves.push(leaf);
    return leaf;
  };

  for (const initial of options.initialLeaves ?? []) makeLeaf(initial);

  const app = {
    vault: {
      getAbstractFileByPath(path: string) { return vaultFiles.get(path) ?? null; },
      adapter: { exists: async () => true },
      configDir: ".obsidian",
    },
    workspace: {
      getLeavesOfType(type: string) { return type === "markdown" ? [...leaves] : []; },
      getLeaf() { return makeLeaf(); },
      setActiveLeaf(leaf: SyntheticLeaf) { focusedPaths.push(leaf.view.file?.path ?? ""); },
      iterateAllLeaves(fn: (leaf: SyntheticLeaf) => void) { for (const leaf of [...leaves]) fn(leaf); },
      getActiveFile() { return leaves[0]?.view.file ?? null; },
      getLayout() { return JSON.parse(JSON.stringify(layout)) as Record<string, unknown>; },
      async changeLayout(next: Record<string, unknown>) { layout = JSON.parse(JSON.stringify(next)) as Record<string, unknown>; },
      on() { return {}; },
      offref() {},
    },
    metadataCache: {
      on() { return {}; },
      offref() {},
    },
  };
  const plugin = { register() {} };
  const host = createObsidianLayoutHost(plugin as unknown as Plugin, app as unknown as App, { desktop: true });

  return {
    host,
    vaultFiles,
    leaves,
    openedFiles,
    focusedPaths,
    getLayout: () => layout,
    moveFile(from: string, to: string) {
      vaultFiles.delete(from);
      vaultFiles.set(to, makeFile(to));
    },
  };
}

const fullModules: readonly Module[] = [
  { of: guardModule, load: async () => ({ default: guardImpl }) },
  { of: layoutModule, load: async () => ({ default: layoutImpl }) },
];
const layoutOnlyModules: readonly Module[] = [
  { of: layoutModule, load: async () => ({ default: layoutImpl }) },
];

async function bootReal(t: TestContext, world: World, obsHost: ReturnType<typeof createSyntheticObsidian>, options: {
  device?: Device;
  withGuard?: boolean;
  workspace?: { kind: "solo" | "team"; name: string };
  role?: "member" | "maintainer";
  carrier?: Host["carrier"] | "none" | "absent";
} = {}) {
  const withGuard = options.withGuard ?? true;
  const mods = withGuard ? fullModules : layoutOnlyModules;
  const resolvedCarrier: Host["carrier"] | undefined =
    options.carrier === "absent" ? undefined
    : options.carrier === "none" ? { ...carrier(() => false), kind: "none" }
    : options.carrier ?? { ...carrier(() => false), kind: "obsidian-sync" };
  const dev = options.device ?? new Device(world, mods, "me", resolvedCarrier ? { carrier: resolvedCarrier } : {});
  const { carrier: _prevCarrier, ...baseHost } = dev.host();
  const hostEnv: Host = {
    ...baseHost,
    ...(resolvedCarrier ? { carrier: resolvedCarrier } : {}),
    privacy: { tell() {} },
  };
  const orbit = await world.finish(Orbit.open(hostEnv, mods, {
    ...dev.setup(),
    ...(options.workspace ? { workspace: options.workspace } : {}),
    environment: { device: "computer", ...(options.role === "maintainer" ? { role: "maintainer" as const } : {}) },
    services: [...(dev.setup().services ?? []), offer(layoutHost, obsHost.host)],
  }));
  t.after(async () => { await world.finish(orbit.close()); obsHost.host.dispose(); });
  if (withGuard) await world.finish(orbit.part("guard").start());
  await world.finish(orbit.part("layout").start());
  await world.finish(orbit.still());
  let guard: Guard | undefined;
  if (withGuard) orbit.me.items(transferGuard, items => { guard = items.find(one => one.module === "guard")?.code; });
  return { dev, orbit, guard };
}

async function seedRemoteHandoff(world: World, orbit: Orbit, paths: readonly string[], active: string | null, opts: {
  device?: string;
  savedAt?: string;
} = {}) {
  const remote = opts.device ?? "remote-laptop";
  const key = `${orbit.person}--${remote}`;
  await world.finish(orbit.store.commit({
    by: { person: orbit.person },
    via: "sync",
    op: saveTabHandoff.id,
    do: [{
      in: tabHandoff.id,
      id: key,
      made: true,
      seen: [],
      set: {
        key,
        person: orbit.person,
        device: remote,
        deviceName: "Studio Mac",
        form: "computer",
        paths: [...paths],
        active,
        savedAt: opts.savedAt ?? new Date(world.now + 5_000).toISOString(),
      },
    }],
  }, undefined, undefined, true));
  return key;
}

describe("tab handoff security and data safety on the real Obsidian host and guard", { tags: ["layout.account-tabs", "layout.team-sidebars"] }, () => {
  it("Objection 1: re-checks live privacy immediately before every open and focus when privacy changes mid-open", async t => {
    const world = new World(201);
    let guardRef: Guard | undefined;
    const obsHost = createSyntheticObsidian({
      files: ["Notes/All.md", "Finance/Payroll.md"],
      onOpenFile: (file, _leaf, idx) => {
        if (idx === 0 && file.path === "Notes/All.md") {
          guardRef!.ignoresChanged(path => path === "Finance/Payroll.md");
        }
      },
    });
    const { orbit, guard } = await bootReal(t, world, obsHost);
    guardRef = guard;
    assert.ok(guard);
    const key = await seedRemoteHandoff(world, orbit, ["Notes/All.md", "Finance/Payroll.md"], "Finance/Payroll.md");

    const out = (await world.finish(orbit.me.call(openDeviceTabs, { snapshotKey: key, mode: "append" }, { press: orbit.press() }))).out;
    assert.deepEqual(out, { opened: 1, skippedMissing: 1 });
    assert.deepEqual(obsHost.openedFiles, ["Notes/All.md"]);
    assert.equal(obsHost.focusedPaths.includes("Finance/Payroll.md"), false);

    const world2 = new World(202);
    let guardRef2: Guard | undefined;
    const obsHost2 = createSyntheticObsidian({
      files: ["Notes/All.md", "Notes/Second.md"],
      onOpenFile: (file) => {
        if (file.path === "Notes/Second.md") {
          guardRef2!.ignoresChanged(path => path === "Notes/All.md");
        }
      },
    });
    const run2 = await bootReal(t, world2, obsHost2);
    guardRef2 = run2.guard;
    const key2 = await seedRemoteHandoff(world2, run2.orbit, ["Notes/All.md", "Notes/Second.md"], "Notes/All.md");
    const out2 = (await world2.finish(run2.orbit.me.call(openDeviceTabs, { snapshotKey: key2, mode: "append" }, { press: run2.orbit.press() }))).out;
    assert.deepEqual(out2, { opened: 2, skippedMissing: 0 });
    assert.equal(obsHost2.focusedPaths.includes("Notes/All.md"), false);
  });

  it("Objection 2: without the guard module nothing counts as shared for save, list, or open", async t => {
    const world = new World(203);
    const obsHost1 = createSyntheticObsidian({ files: ["Finance/Payroll.md", "Notes/All.md"] });
    const first = await bootReal(t, world, obsHost1, { withGuard: true });
    await world.finish(first.orbit.me.call(updateSettings, { set: { "guard.private-folder": "Finance" }, for: "device" }));
    const key = await seedRemoteHandoff(world, first.orbit, ["Finance/Payroll.md"], "Finance/Payroll.md");
    assert.deepEqual((await world.finish(first.orbit.me.call(listDeviceTabs, {}))).out.snapshots, []);
    await world.finish(first.orbit.close());

    const obsHost2 = createSyntheticObsidian({ files: ["Finance/Payroll.md", "Notes/All.md"] });
    const withoutGuard = await bootReal(t, world, obsHost2, { device: first.dev, withGuard: false });
    assert.deepEqual((await world.finish(withoutGuard.orbit.me.call(listDeviceTabs, {}))).out.snapshots, []);
    const opened = (await world.finish(withoutGuard.orbit.me.call(openDeviceTabs, { snapshotKey: key }, { press: withoutGuard.orbit.press() }))).out;
    assert.deepEqual(opened, { opened: 0, skippedMissing: 1 });
    assert.deepEqual(obsHost2.openedFiles, []);

    const saved = (await world.finish(withoutGuard.orbit.me.call(saveTabHandoff, {
      deviceName: "Desk", form: "computer", paths: ["Finance/Payroll.md", "Notes/All.md"], active: "Notes/All.md",
    }, { press: withoutGuard.orbit.press() }))).out;
    assert.equal(saved.saved, false);
    assert.equal(withoutGuard.orbit.me.get(tabHandoff, `${withoutGuard.orbit.person}--${withoutGuard.orbit.store.device}`), undefined);
  });

  it("Objection 3: hides moved/missing targets, keeps current tabs on empty replace, and leaves handoff pending when zero open", async t => {
    const world = new World(204);
    const obsHost = createSyntheticObsidian({
      files: ["Notes/Current.md", "Finance/Payroll.md"],
      initialLeaves: [{ path: "Notes/Current.md" }],
    });
    const { orbit, guard } = await bootReal(t, world, obsHost);
    assert.ok(guard);
    const initialLeaf = obsHost.leaves[0]!;
    const key = await seedRemoteHandoff(world, orbit, ["Finance/Payroll.md"], "Finance/Payroll.md");

    obsHost.moveFile("Finance/Payroll.md", "Private/Payroll.md");
    assert.deepEqual((await world.finish(orbit.me.call(listDeviceTabs, {}))).out.snapshots, []);

    const previewNaming: Naming = { own: new Map(), called: () => null, has: path => obsHost.host.hasNote!(path) };
    const preview = notesOf(["Finance/Payroll.md", "Notes/Current.md"], new Set(), previewNaming);
    assert.equal(preview.some(one => one.name[0].includes("Payroll") || one.name[1].includes("Payroll")), false);

    const movedReplace = (await world.finish(orbit.me.call(openDeviceTabs, { snapshotKey: key, mode: "replace" }, { press: orbit.press() }))).out;
    assert.deepEqual(movedReplace, { opened: 0, skippedMissing: 1 });
    assert.equal(initialLeaf.detached, false);
    assert.equal(obsHost.leaves.length, 1);

    const key2 = await seedRemoteHandoff(world, orbit, ["Notes/Current.md"], "Notes/Current.md", {
      device: "remote-2",
      savedAt: new Date(world.now + 10_000).toISOString(),
    });
    guard.ignoresChanged(() => null);
    const undecided = (await world.finish(orbit.me.call(openDeviceTabs, { snapshotKey: key2, mode: "replace" }, { press: orbit.press() }))).out;
    assert.deepEqual(undecided, { opened: 0, skippedMissing: 1 });
    assert.equal(initialLeaf.detached, false);

    guard.ignoresChanged(() => false);
    const stillWaiting = (await world.finish(orbit.me.call(listDeviceTabs, {}))).out.snapshots;
    assert.equal(stillWaiting.length, 1);
    assert.deepEqual(stillWaiting[0]!.paths, ["Notes/Current.md"]);

    const world3 = new World(2040);
    let guard3: Guard | undefined;
    const obs3 = createSyntheticObsidian({
      files: ["Notes/Current.md", "Notes/Target.md"],
      initialLeaves: [{ path: "Notes/Current.md", save: async () => { guard3!.ignoresChanged(() => null); } }],
    });
    const run3 = await bootReal(t, world3, obs3);
    guard3 = run3.guard;
    const leaf3 = obs3.leaves[0]!;
    const key3 = await seedRemoteHandoff(world3, run3.orbit, ["Notes/Target.md"], "Notes/Target.md");
    const midUndecided = (await world3.finish(run3.orbit.me.call(openDeviceTabs, { snapshotKey: key3, mode: "replace" }, { press: run3.orbit.press() }))).out;
    assert.deepEqual(midUndecided, { opened: 0, skippedMissing: 1 });
    assert.equal(leaf3.detached, false);
    guard3!.ignoresChanged(() => false);
    assert.equal((await world3.finish(run3.orbit.me.call(listDeviceTabs, {}))).out.snapshots.length, 1);
  });

  it("Objection 4: failed save aborts replace and team layout apply without losing tabs, and host errors never leak paths", async t => {
    const world = new World(205);
    const obsHost = createSyntheticObsidian({
      files: ["Notes/Draft.md", "Notes/All.md"],
      initialLeaves: [{
        path: "Notes/Draft.md",
        save: async () => { throw new Error("ENOSPC: disk full while saving Notes/Draft.md"); },
      }],
    });
    const { orbit } = await bootReal(t, world, obsHost);
    const existingLeaf = obsHost.leaves[0]!;
    const key = await seedRemoteHandoff(world, orbit, ["Notes/All.md"], "Notes/All.md");

    await assert.rejects(
      () => world.finish(orbit.me.call(openDeviceTabs, { snapshotKey: key, mode: "replace" }, { press: orbit.press() })),
      (error: unknown) => {
        assert.ok(error instanceof Refusal);
        assert.equal(error.reason, "save-failed");
        const serialized = JSON.stringify({ message: error.message, says: error.says, detail: error.detail });
        assert.doesNotMatch(serialized, /Notes\/Draft\.md|ENOSPC|disk full/);
        return true;
      },
    );
    assert.equal(existingLeaf.detached, false);
    assert.deepEqual(obsHost.openedFiles, []);

    const worldTeam = new World(206);
    const obsTeam = createSyntheticObsidian({
      files: ["Notes/Draft.md"],
      initialLeaves: [{
        path: "Notes/Draft.md",
        save: async () => { throw new Error("disk full on Notes/Draft.md"); },
      }],
    });
    const teamBoot = await bootReal(t, worldTeam, obsTeam, { workspace: { kind: "team", name: "Crew" }, role: "maintainer" });
    const beforeLayout = JSON.stringify(obsTeam.getLayout());
    const teamSidebars: SidebarSnapshot = {
      schema: 2,
      form: "computer",
      left: { id: "left-split", type: "split", width: 260, children: [{ id: "l1", type: "tabs", children: [{ id: "fe", type: "leaf", state: { type: "file-explorer" } }] }] },
      right: { id: "right-split", type: "split", width: 300, children: [{ id: "r1", type: "tabs", children: [{ id: "b1", type: "leaf", state: { type: "bookmarks" } }] }] },
      ribbonHidden: {},
    };
    const published = (await worldTeam.finish(teamBoot.orbit.me.call(publishTeamLayout, { sidebars: teamSidebars }, { press: teamBoot.orbit.press() }))).out;
    await assert.rejects(
      () => worldTeam.finish(teamBoot.orbit.me.call(applyTeamLayout, { templateId: published.id }, { press: teamBoot.orbit.press() })),
      (error: unknown) => {
        assert.ok(error instanceof Refusal);
        assert.equal(error.reason, "save-failed");
        assert.doesNotMatch(JSON.stringify({ message: error.message, says: error.says, detail: error.detail }), /Notes\/Draft\.md|disk full/);
        return true;
      },
    );
    assert.equal(JSON.stringify(obsTeam.getLayout()), beforeLayout);

    let failSave = false;
    const worldRestore = new World(2060);
    const obsRestore = createSyntheticObsidian({
      files: ["Notes/Draft.md"],
      initialLeaves: [{
        path: "Notes/Draft.md",
        save: async () => { if (failSave) throw new Error("disk full on Notes/Draft.md"); },
      }],
    });
    const restoreBoot = await bootReal(t, worldRestore, obsRestore, { workspace: { kind: "team", name: "Crew" }, role: "maintainer" });
    const pubRestore = (await worldRestore.finish(restoreBoot.orbit.me.call(publishTeamLayout, { sidebars: teamSidebars }, { press: restoreBoot.orbit.press() }))).out;
    await worldRestore.finish(restoreBoot.orbit.me.call(applyTeamLayout, { templateId: pubRestore.id }, { press: restoreBoot.orbit.press() }));
    const appliedLayout = JSON.stringify(obsRestore.getLayout());
    failSave = true;
    await assert.rejects(
      () => worldRestore.finish(restoreBoot.orbit.me.call(restorePreviousSidebars, {}, { press: restoreBoot.orbit.press() })),
      (error: unknown) => error instanceof Refusal && error.reason === "save-failed"
        && !JSON.stringify({ message: error.message, says: error.says, detail: error.detail }).includes("Notes/Draft.md"),
    );
    assert.equal(JSON.stringify(obsRestore.getLayout()), appliedLayout);

    const worldOpenErr = new World(207);
    const obsOpenErr = createSyntheticObsidian({
      files: ["Notes/Current.md", "Notes/All.md"],
      initialLeaves: [{ path: "Notes/Current.md", save: async () => {} }],
      onOpenFile: () => { throw new Error("Could not read Notes/All.md"); },
    });
    const openErrBoot = await bootReal(t, worldOpenErr, obsOpenErr);
    const keptLeaf = obsOpenErr.leaves[0]!;
    const errKey = await seedRemoteHandoff(worldOpenErr, openErrBoot.orbit, ["Notes/All.md"], "Notes/All.md");
    await assert.rejects(
      () => worldOpenErr.finish(openErrBoot.orbit.me.call(openDeviceTabs, { snapshotKey: errKey, mode: "replace" }, { press: openErrBoot.orbit.press() })),
      (error: unknown) => {
        assert.ok(error instanceof Refusal);
        assert.equal(error.reason, "open-failed");
        const serialized = JSON.stringify({ message: error.message, says: error.says, detail: error.detail });
        assert.doesNotMatch(serialized, /Notes\/All\.md|Could not read/);
        return true;
      },
    );
    assert.equal(keptLeaf.detached, false);
    assert.equal(obsOpenErr.leaves.length, 1);
    assert.equal((await worldOpenErr.finish(openErrBoot.orbit.me.call(listDeviceTabs, {}))).out.snapshots.length, 1);
  });

  it("Objection 5: privateCarried is false when carrier is absent or kind is none, hiding old synced snapshots", async t => {
    const world = new World(208);
    const hub = new Hub(world);
    const obsA = createSyntheticObsidian({
      files: ["Notes/One.md", "Notes/Two.md"],
      initialLeaves: [{ path: "Notes/One.md" }, { path: "Notes/Two.md" }],
    });
    const obsB1 = createSyntheticObsidian({ files: ["Notes/One.md", "Notes/Two.md"] });
    const a = await bootReal(t, world, obsA, { carrier: { ...carrier(() => false), kind: "obsidian-sync" } });
    const b1 = await bootReal(t, world, obsB1, { carrier: { ...carrier(() => false), kind: "obsidian-sync" } });
    await world.finish(a.orbit.leaving());
    await world.finish(a.orbit.still());
    await world.finish(hub.meet(a.dev, "sync"));
    await world.finish(hub.meet(b1.dev, "sync"));
    await world.finish(b1.orbit.store.look());
    const synced = (await world.finish(b1.orbit.me.call(listDeviceTabs, {}))).out.snapshots;
    assert.equal(synced.length, 1);
    assert.deepEqual(synced[0]!.paths, ["Notes/One.md", "Notes/Two.md"]);
    const snapshotKey = synced[0]!.snapshotKey;
    await world.finish(b1.orbit.close());

    const obsNone = createSyntheticObsidian({ files: ["Notes/One.md", "Notes/Two.md"] });
    const bNone = await bootReal(t, world, obsNone, { device: b1.dev, carrier: "none" });
    assert.deepEqual((await world.finish(bNone.orbit.me.call(listDeviceTabs, {}))).out.snapshots, []);
    await assert.rejects(
      () => world.finish(bNone.orbit.me.call(openDeviceTabs, { snapshotKey }, { press: bNone.orbit.press() })),
      (error: unknown) => error instanceof Refusal && error.reason === "missing-snapshot",
    );
    assert.deepEqual(obsNone.openedFiles, []);
    await world.finish(bNone.orbit.close());

    const obsAbsent = createSyntheticObsidian({ files: ["Notes/One.md", "Notes/Two.md"] });
    const bAbsent = await bootReal(t, world, obsAbsent, { device: b1.dev, carrier: "absent" });
    assert.deepEqual((await world.finish(bAbsent.orbit.me.call(listDeviceTabs, {}))).out.snapshots, []);
    await assert.rejects(
      () => world.finish(bAbsent.orbit.me.call(openDeviceTabs, { snapshotKey }, { press: bAbsent.orbit.press() })),
      (error: unknown) => error instanceof Refusal && error.reason === "missing-snapshot",
    );
    assert.deepEqual(obsAbsent.openedFiles, []);
  });
});
