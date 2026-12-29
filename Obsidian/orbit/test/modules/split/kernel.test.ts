import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deviceRules, deviceState, vaultRules, restoreStep, check, createInPane, createSnapshot, expandAll, focusMemberFolder, hookDegradedSignal, inspectPath,
  listHistory, listPanes, markKind, moveDeviceRulesToVault, openAgent, panes, places, restoreSnapshot, reveal, scopePane, setSort,
  splitChangedSignal, splitHost, splitModule, status, switchSection, toggleKindVisibility, togglePane,
  toggleUnified, undoDeviceChange, updatePane, updateRules,
  type SplitHostAdapter,
} from "../../../src/contracts/split.ts";
import { contract, files, filesChanged, implement, offer, Orbit, undo, ways as waysPoint, type Context, type FileChange, type FileInfo, type Files, type Module } from "../../../src/kernel/index.ts";
import { ask, linesOf, type AnyWay, type Offers } from "../../../src/ui/shell/ways.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";

const splitMod: Module = { of: splitModule, load: () => import("../../../src/modules/split/index.ts") };

function memoryFiles(initial: Record<string, string>, folders: readonly string[] = []): { service: Files; map: Map<string, string>; set(path: string, content: string): void } {
  const map = new Map<string, string>(Object.entries(initial));
  const folderSet = new Set<string>(folders);
  for (const p of map.keys()) {
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i += 1) folderSet.add(parts.slice(0, i).join("/"));
  }
  const infoOf = (path: string, folder: boolean): FileInfo => ({
    path,
    bytes: folder ? 0 : (map.get(path)?.length ?? 0),
    changed: 1_700_000_000_000,
    folder,
  });
  const service: Files = {
    *all() {
      for (const f of folderSet) yield infoOf(f, true);
      for (const p of map.keys()) yield infoOf(p, false);
    },
    get(path) {
      if (map.has(path)) return infoOf(path, false);
      if (folderSet.has(path)) return infoOf(path, true);
      return undefined;
    },
    async read(path) { return map.get(path) ?? ""; },
    async bytes(path) { return new TextEncoder().encode(map.get(path) ?? ""); },
    async write(path, _seen, text) { map.set(path, text); return true; },
    async move(from, to) {
      const content = map.get(from);
      if (content === undefined) return false;
      map.delete(from);
      map.set(to, content);
      return true;
    },
    async trash(path) { map.delete(path); },
  };
  return { service, map, set: (p, c) => { map.set(p, c); } };
}

function makeHost(extra: Partial<SplitHostAdapter> = {}): SplitHostAdapter {
  return {
    configDir: ".obsidian",
    storeRoot: "Orbit",
    filesPluginEnabled: true,
    hookHealth: [{ group: "explorer-core", status: "active", missing: [], fallback: { zh: "", en: "" } }],
    noteMeta: () => null,
    isPrivatePath: p => p.startsWith("Private/"),
    ...extra,
  };
}

async function openSplit(options: {
  files?: Record<string, string>;
  host?: Partial<SplitHostAdapter>;
  workspace?: { kind: "solo" } | { kind: "team"; name: string };
  world?: World;
  person?: string;
} = {}) {
  const world = options.world ?? new World(10);
  const mem = memoryFiles(options.files ?? {
    "Notes/plan.md": "# Plan",
    "Notes/log.md": "# Log",
    "Drafts/idea.md": "# Idea",
    "Orbit/state.jsonl": "{}",
    "Private/diary.md": "secret",
    "Team/Members/alice/me.md": "hi",
    "Team/Members/bob/other.md": "hi",
  });
  const host = makeHost(options.host);
  let emitterCtx: Context | null = null;
  const emitterContract = contract({ id: "test-files-emitter" });
  const emitterMod: Module = {
    of: emitterContract,
    load: async () => ({ default: implement(emitterContract, ctx => { emitterCtx = ctx; return {}; }) }),
  };
  const mods = [splitMod, emitterMod];
  const dev = new Device(world, mods, options.person ?? "alice");
  const orbit = await world.finish(Orbit.open(dev.host(), mods, {
    ...dev.setup(),
    workspace: options.workspace ? { kind: options.workspace.kind, name: options.workspace.kind === "team" ? options.workspace.name : "Solo" } : { kind: "solo", name: "Solo" },
    services: [offer(files, mem.service), offer(splitHost, host)],
  }));
  await world.finish(orbit.part("test-files-emitter").start());
  const emitFilesChanged = (change: FileChange) => {
    emitterCtx!.emit(filesChanged, change);
  };
  return { world, dev, orbit, mem, emitFilesChanged };
}

test("queries, API signals, path inspection, check diagnostic, and Iconic decoration provider", { tags: ["split.api", "split.inspect-path", "split.iconic-icons", "split.incremental-refresh"] }, async () => {
  const degradedHost: Partial<SplitHostAdapter> = {
    hookHealth: [{ group: "explorer-core", status: "degraded", missing: ["getSortedFolderItems"], fallback: { zh: "退回", en: "Fallback" } }],
    iconicDecoration: p => p === "Notes/plan.md" ? { icon: "star", iconColor: "gold" } : null,
  };
  const { world, orbit } = await openSplit({ host: degradedHost });

  const changedEvents: unknown[] = [];
  const degradedEvents: unknown[] = [];
  const stay = orbit.stay(orbit.me, new AbortController().signal);
  stay.on(splitChangedSignal, ev => changedEvents.push(ev));
  stay.on(hookDegradedSignal, ev => degradedEvents.push(ev));

  const st = (await world.finish(orbit.me.call(status, {}))).out;
  assert.equal(st.active, true);
  assert.equal(st.paneCount, 3);
  assert.deepEqual(st.degradedHooks, ["explorer-core"]);

  const panesOut = (await world.finish(orbit.me.call(listPanes, {}))).out;
  assert.equal(panesOut.catchAll, "middle");
  assert.equal(panesOut.hasAgentPane, true);

  const insStore = (await world.finish(orbit.me.call(inspectPath, { path: "Orbit/state.jsonl" }))).out;
  assert.equal(insStore.section, "agent");
  assert.equal(insStore.pane, "agent");

  const chk = (await world.finish(orbit.me.call(check, { path: "Notes/plan.md" }))).out;
  assert.equal(chk.findings[0]?.fine, true);

  await world.finish(orbit.me.call(toggleUnified, { unified: true }));
  assert.ok(changedEvents.length >= 1, "split.changed signal fires on state change");
  assert.equal((await world.finish(orbit.me.call(status, {}))).out.unified, true);
  await world.finish(orbit.me.call(toggleUnified, { unified: false }));
});

test("section switching, kind marking, outermost batching, refusals, device undo, and concurrent undo honesty", { tags: ["split.move-section", "split.mark-logs-and-agent-notes", "split.batch-actions", "split.section-history"] }, async () => {
  const { world, orbit } = await openSplit();

  // Outermost collapse + vault switch
  const sw = await world.finish(orbit.me.call(switchSection, { paths: ["Drafts", "Drafts/idea.md"], section: "agent", scope: "vault" }));
  assert.deepEqual(sw.out.updated, ["Drafts"]);
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Drafts/idea.md" }))).out.section, "agent");

  // Private path refused in vault, allowed on device and undoable via split.undo-device-change
  await assert.rejects(
    world.finish(orbit.me.call(switchSection, { paths: ["Private/diary.md"], section: "agent", scope: "vault" })),
    { code: "private-in-vault" },
  );
  await world.finish(orbit.me.call(switchSection, { paths: ["Private/diary.md"], section: "agent", scope: "device" }));
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Private/diary.md" }))).out.section, "agent");

  const hist = (await world.finish(orbit.me.call(listHistory, {}))).out;
  assert.ok(hist.entries.some(e => e.source === "device-rule" && e.undoable));
  const undone = (await world.finish(orbit.me.call(undoDeviceChange, {}))).out;
  assert.equal(undone.undone, true);
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Private/diary.md" }))).out.section, "human");

  // Mark as Agent log, collapse in Human pane, reveal uncovers it
  await world.finish(orbit.me.call(markKind, { paths: ["Notes/log.md"], kind: "record", marked: true, scope: "vault" }));
  const hiddenLog = (await world.finish(orbit.me.call(inspectPath, { path: "Notes/log.md" }))).out;
  assert.equal(hiddenLog.kind, "record");
  assert.equal(hiddenLog.visible, false);
  assert.equal(hiddenLog.hiddenBy, "collapsed-kind");

  const rev = (await world.finish(orbit.me.call(reveal, { path: "Notes/log.md" }))).out;
  assert.equal(rev.kindRevealed, "record");
  await world.finish(orbit.me.call(toggleKindVisibility, { kind: "record", pane: rev.pane, visible: true }));
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Notes/log.md" }))).out.visible, true);

  // Hiding Agent pane refuses switchSection to agent and markKind
  await world.finish(orbit.me.call(updatePane, { action: "hide", pane: "agent", scope: "device" }));
  await assert.rejects(
    world.finish(orbit.me.call(switchSection, { paths: ["Notes/plan.md"], section: "agent", scope: "vault" })),
    { code: "no-agent-pane" },
  );
  await assert.rejects(
    world.finish(orbit.me.call(markKind, { paths: ["Notes/plan.md"], kind: "audit", marked: true })),
    { code: "no-agent-pane" },
  );
});

test("two-device concurrent switchSection undo keeps place where the other person also set it (verdict #8) and snapshots stay device-local", { tags: ["split.section-history", "split.move-section"] }, async () => {
  const world = new World(20);
  const hub = new Hub(world);
  const filesA = memoryFiles({ "Drafts/a.md": "a" });
  const filesB = memoryFiles({ "Drafts/a.md": "a" });
  const devA = new Device(world, [splitMod], "ann");
  const devB = new Device(world, [splitMod], "ben");
  const orbitA = await world.finish(Orbit.open(devA.host(), [splitMod], { ...devA.setup(), workspace: { kind: "team", name: "T" }, services: [offer(files, filesA.service), offer(splitHost, makeHost())] }));
  const orbitB = await world.finish(Orbit.open(devB.host(), [splitMod], { ...devB.setup(), workspace: { kind: "team", name: "T" }, services: [offer(files, filesB.service), offer(splitHost, makeHost())] }));

  const actA = await world.finish(orbitA.me.call(switchSection, { paths: ["Drafts"], section: "agent", scope: "vault" }));
  await world.finish(orbitB.me.call(switchSection, { paths: ["Drafts"], section: "agent", scope: "vault" }));
  const snap = await world.finish(orbitA.me.call(createSnapshot, { name: "Before cleanup" }));
  await world.finish(hub.meet(devA, "git"));
  await world.finish(hub.meet(devB, "git"));
  await world.finish(hub.meet(devA, "git"));
  await world.finish(orbitA.still());
  await world.finish(orbitB.still());

  // Ann undoes her switch: because Ben also set Drafts to agent, Drafts stays agent
  await world.finish(orbitA.me.call(undo, { act: actA.act! }));
  assert.equal(orbitA.me.get(places, "Drafts")?.section, "agent");

  // Device snapshot exists on Ann's device only, never syncs to Ben
  assert.equal((await world.finish(orbitA.me.call(listHistory, {}))).out.entries.some(e => e.id === snap.out.snapshot), true);
  assert.equal((await world.finish(orbitB.me.call(listHistory, {}))).out.entries.some(e => e.id === snap.out.snapshot), false);
  await world.finish(orbitA.me.call(restoreSnapshot, { snapshot: snap.out.snapshot }));
});

test("pane options, folder scoping, unified view, create-in-pane, member folders, and menus on file/folder/files-multi", { tags: ["split.folder-switcher", "split.pane-options", "split.unified-view", "split.reveal-in-pane", "split.member-folders", "split.new-item-routing"] }, async () => {
  const { world, orbit } = await openSplit({
    workspace: { kind: "team", name: "Orbit" },
    host: { memberRoot: "Team/Members", currentMemberFolder: "Team/Members/alice" },
  });

  const mem = (await world.finish(orbit.me.call(focusMemberFolder, {}))).out;
  assert.equal(mem.folder, "Team/Members/alice");
  assert.equal(mem.collapsedOthers, 1);

  await world.finish(orbit.me.call(scopePane, { pane: "middle", folder: "Notes" }));
  const rev = (await world.finish(orbit.me.call(reveal, { path: "Drafts/idea.md" }))).out;
  assert.equal(rev.scopeCleared, true);

  await world.finish(orbit.me.call(setSort, { pane: "middle", sortOrder: "byModifiedTime", newestFirst: false }));
  await world.finish(orbit.me.call(togglePane, { pane: "upper", collapsed: true, weight: 25 }));
  const exp = (await world.finish(orbit.me.call(expandAll, { pane: "middle", collapsed: false }))).out;
  assert.equal(exp.pane, "middle");
  const ag = (await world.finish(orbit.me.call(openAgent, {}))).out;
  assert.equal(ag.shown, true);

  const created = (await world.finish(orbit.me.call(createInPane, { kind: "note", folder: "Notes", name: "Spec" }))).out;
  assert.equal(created.path, "Notes/Spec.md");

  // Verify Shell menus on file, folder, and files-multi (Brief #3 / Verdict #3)
  let allWays: readonly AnyWay[] = [];
  orbit.me.items(waysPoint, items => { allWays = items; });
  await world.finish(orbit.still());
  const offers: Offers = { orbit, dialogs: [], open: async () => {} };
  const press = async () => {};

  const fileIds = linesOf(offers, allWays, "file", { path: "Notes/plan.md" }, press).map(l => l.id).sort();
  const folderIds = linesOf(offers, allWays, "folder", { path: "Notes" }, press).map(l => l.id).sort();
  const multiIds = linesOf(offers, allWays, "files-multi", { paths: ["Notes/plan.md", "Drafts/idea.md"] }, press).map(l => l.id).sort();

  for (const expected of ["split.menu-switch-agent", "split.menu-switch-human", "split.menu-mark-log", "split.menu-mark-agent-note"]) {
    assert.ok(fileIds.includes(expected), `file menu missing ${expected}`);
    assert.ok(folderIds.includes(expected), `folder menu missing ${expected}`);
    assert.ok(multiIds.includes(expected), `files-multi menu missing ${expected}`);
  }
  assert.ok(folderIds.includes("split.menu-new-note"));
  assert.ok(folderIds.includes("split.menu-new-folder"));
  assert.ok(folderIds.includes("split.menu-show-logs"));
  assert.ok(folderIds.includes("split.menu-show-agent-notes"));
  assert.ok(!multiIds.includes("split.menu-new-note"), "single-folder actions must not appear in files-multi");
  assert.ok(!fileIds.includes("split.menu-move-to-folder"), "disk move menu entry omitted in first half");

  // When Agent pane is hidden, guard.may omits invisible-destination menus & commands (split.md §2.3)
  await world.finish(orbit.me.call(updatePane, { action: "hide", pane: "agent", scope: "device" }));
  const hiddenFileIds = linesOf(offers, allWays, "file", { path: "Notes/plan.md" }, press).map(l => l.id);
  const hiddenFolderIds = linesOf(offers, allWays, "folder", { path: "Notes" }, press).map(l => l.id);
  const hiddenMultiIds = linesOf(offers, allWays, "files-multi", { paths: ["Notes/plan.md", "Drafts/idea.md"] }, press).map(l => l.id);
  const hiddenCmdIds = linesOf(offers, allWays, "commands", undefined, press).map(l => l.id);
  for (const agentOnly of ["split.menu-switch-agent", "split.menu-mark-log", "split.menu-mark-agent-note"]) {
    assert.ok(!hiddenFileIds.includes(agentOnly), `file menu must omit ${agentOnly} when Agent pane hidden`);
    assert.ok(!hiddenFolderIds.includes(agentOnly), `folder menu must omit ${agentOnly} when Agent pane hidden`);
    assert.ok(!hiddenMultiIds.includes(agentOnly), `files-multi menu must omit ${agentOnly} when Agent pane hidden`);
  }
  assert.ok(!hiddenCmdIds.includes("split.move-to-agent"), "commands must omit split.move-to-agent when Agent pane hidden");
  assert.ok(hiddenFileIds.includes("split.menu-switch-human"), "Human switch stays offered");
  assert.ok(hiddenFolderIds.includes("split.menu-new-note"), "New note stays offered");

  await world.finish(orbit.me.call(updatePane, { action: "show", pane: "agent", scope: "device" }));
  const restoredFileIds = linesOf(offers, allWays, "file", { path: "Notes/plan.md" }, press).map(l => l.id);
  assert.ok(restoredFileIds.includes("split.menu-switch-agent"), "Agent menu returns once Agent pane is shown");
});

test("moveDeviceRulesToVault and restoreSnapshot cross space+device cleanly via reach, and updatePane supports ops.undo and two-device merge", { tags: ["split.section-rules", "split.section-history", "split.manage-panes"] }, async () => {
  const { world, orbit } = await openSplit();

  // Private path in device rules refuses moveDeviceRulesToVault before touching vault
  await world.finish(orbit.me.call(switchSection, { paths: ["Private/diary.md"], section: "agent", scope: "device" }));
  await assert.rejects(
    world.finish(orbit.me.call(moveDeviceRulesToVault, {})),
    { code: "private-in-vault" },
  );
  await world.finish(orbit.me.call(undoDeviceChange, {}));

  // Non-private device rules move cleanly to vault and clear device rules
  await world.finish(orbit.me.call(switchSection, { paths: ["Drafts/idea.md"], section: "agent", scope: "device" }));
  await world.finish(orbit.me.call(updateRules, {
    scope: "device",
    patterns: [{ pattern: "*.scratch.md", target: "agent", negated: false, foldersOnly: false }],
  }));
  const snap = (await world.finish(orbit.me.call(createSnapshot, { name: "With device rules" }))).out.snapshot;

  const moved = (await world.finish(orbit.me.call(moveDeviceRulesToVault, {}))).out;
  assert.equal(moved.patterns, 1);
  assert.equal(moved.places, 1);
  assert.equal(orbit.me.get(places, "Drafts/idea.md")?.section, "agent");
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Notes/temp.scratch.md" }))).out.section, "agent");

  // Mutate both vault and device rules, then restoreSnapshot restores BOTH vault and device rules
  await world.finish(orbit.me.call(switchSection, { paths: ["Drafts/idea.md"], section: "human", scope: "vault" }));
  await world.finish(orbit.me.call(updateRules, { scope: "vault", patterns: [] }));
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Drafts/idea.md" }))).out.section, "human");
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Notes/temp.scratch.md" }))).out.section, "human");

  await world.finish(orbit.me.call(restoreSnapshot, { snapshot: snap }));
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Drafts/idea.md" }))).out.section, "agent");
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Notes/temp.scratch.md" }))).out.section, "agent");

  // Verdict #1: ops.undo of a pane change reverts cleanly while keeping catch-all invariant
  const createdAct = await world.finish(orbit.me.call(updatePane, {
    action: "create",
    name: { zh: "参考", en: "Reference" },
    section: "human",
    folders: [{ path: "Drafts", icon: "folder" }],
  }));
  assert.equal((await world.finish(orbit.me.call(listPanes, {}))).out.panes.length, 4);
  await world.finish(orbit.me.call(undo, { act: createdAct.act! }));
  const afterUndo = (await world.finish(orbit.me.call(listPanes, {}))).out;
  assert.equal(afterUndo.panes.length, 3);
  assert.equal(afterUndo.catchAll, "middle");

  // Verdict #8: two devices publishing concurrent pane layouts preserve both panes and catch-all invariant
  const w2 = new World(30);
  const hub = new Hub(w2);
  const fA = memoryFiles({ "Notes/plan.md": "a", "Drafts/x.md": "b" });
  const fB = memoryFiles({ "Notes/plan.md": "a", "Drafts/x.md": "b" });
  const devA = new Device(w2, [splitMod], "ann");
  const devB = new Device(w2, [splitMod], "ben");
  const orbA = await w2.finish(Orbit.open(devA.host(), [splitMod], { ...devA.setup(), workspace: { kind: "team", name: "Team" }, services: [offer(files, fA.service), offer(splitHost, makeHost())] }));
  const orbB = await w2.finish(Orbit.open(devB.host(), [splitMod], { ...devB.setup(), workspace: { kind: "team", name: "Team" }, services: [offer(files, fB.service), offer(splitHost, makeHost())] }));

  await w2.finish(orbA.me.call(updatePane, { action: "hide", pane: "upper", scope: "vault" }));
  await w2.finish(orbB.me.call(updatePane, { action: "hide", pane: "middle", scope: "vault" }));
  await w2.finish(hub.meet(devA, "git"));
  await w2.finish(hub.meet(devB, "git"));
  await w2.finish(hub.meet(devA, "git"));
  await w2.finish(orbA.still());
  await w2.finish(orbB.still());

  // Both devices resolve a visible catch-all Human pane and never lose Notes/plan.md even when both Human panes were concurrently hidden
  assert.ok(orbA.me.get(panes, "default"));
  const insA = (await w2.finish(orbA.me.call(inspectPath, { path: "Notes/plan.md" }))).out;
  const insB = (await w2.finish(orbB.me.call(inspectPath, { path: "Notes/plan.md" }))).out;
  assert.equal(insA.visible, true);
  assert.equal(insB.visible, true);
  assert.ok((await w2.finish(orbA.me.call(listPanes, {}))).out.panes.some(p => p.pane.section === "human"));
  assert.ok((await w2.finish(orbB.me.call(listPanes, {}))).out.panes.some(p => p.pane.section === "human"));
});

test("filesChanged updates rules on local rename, keeps carrier rename device-local, and takes over ongoing .split-explorer edits", { tags: ["split.section-rules", "split.incremental-refresh"] }, async () => {
  const { world, orbit, mem, emitFilesChanged } = await openSplit();
  await world.finish(orbit.me.call(updateRules, {
    scope: "vault",
    patterns: [{ pattern: "/Drafts/spec.md", target: "agent", negated: false, foldersOnly: false }],
  }));
  await world.finish(orbit.me.call(updateRules, {
    scope: "device",
    patterns: [{ pattern: "/Drafts/local.md", target: "agent", negated: false, foldersOnly: false }],
  }));

  // Carrier rename updates device-local scope/rules only, not vault rules
  await world.finish(orbit.me.call(scopePane, { pane: "middle", folder: "Drafts" }));
  emitFilesChanged({
    files: [],
    moved: [{ from: "Drafts", to: "Writing", folder: true, origin: { is: "carrier" } }],
  });
  await world.run(world.now + 200);
  const panesAfterCarrier = (await world.finish(orbit.me.call(listPanes, {}))).out;
  assert.equal(panesAfterCarrier.panes.find(p => p.pane.id === "middle")?.activeScope, "Writing");

  // Local rename updates vault rules too
  emitFilesChanged({
    files: [],
    moved: [{ from: "Drafts/spec.md", to: "Notes/spec.md", folder: false, origin: { is: "other" } }],
  });
  await world.run(world.now + 200);
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Notes/spec.md" }))).out.section, "agent");

  // Ongoing .split-explorer takeover
  mem.set(".split-explorer", "/AutoFolder\n*.generated.md\n");
  emitFilesChanged({
    files: [{ path: ".split-explorer", is: "changed", origin: { is: "carrier" } }],
    moved: [],
  });
  await world.run(world.now + 200);
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "AutoFolder/x.md" }))).out.section, "agent");
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Notes/foo.generated.md" }))).out.section, "agent");

  // Regex rules refused by updateRules
  await assert.rejects(
    world.finish(orbit.me.call(updateRules, {
      scope: "vault",
      patterns: [{ pattern: "re:/foo/", target: "agent", negated: false, foldersOnly: false }],
    })),
    { code: "regex-unsupported" },
  );
});

test("panes made offline and after a restart keep their names and folders on both devices", { tags: ["split.manage-panes"] }, async () => {
  const world = new World(30), hub = new Hub(world);
  const ann = new Device(world, [splitMod], "ann"), ben = new Device(world, [splitMod], "ben");
  const open = (device: Device) => world.finish(Orbit.open(device.host(), [splitMod], {
    ...device.setup(), workspace: { kind: "team", name: "Team" },
    services: [offer(files, memoryFiles({}).service), offer(splitHost, makeHost())],
  }));
  const add = (orbit: Orbit, name: string, path: string) => world.finish(orbit.me.call(updatePane, {
    action: "create", name: { zh: name, en: name }, folders: [{ path, icon: "folder" }],
  }));
  const first = await open(ann), b = await open(ben);
  await add(first, "Reading", "A");
  await world.finish(first.close());
  const a = await open(ann);
  await add(a, "Projects", "B");
  await add(b, "Music", "C");
  for (const device of [ann, ben, ann, ben]) await world.finish(hub.meet(device, "git"));
  for (const orbit of [a, b]) {
    await world.finish(orbit.still());
    const rows = (await world.finish(orbit.me.call(listPanes, {}))).out.panes;
    assert.deepEqual(rows.flatMap(({ pane }) => pane.folders.map(f => pane.name.en + ":" + f.path)).sort(),
      ["Music:C", "Projects:B", "Reading:A"]);
  }
});

test("legacy startup, edits and deletion replace only legacy rules and never rewrite the file", { tags: ["split.section-rules"] }, async () => {
  const { world, orbit, mem, emitFilesChanged } = await openSplit({ files: {
    ".split-explorer": "/Drafts\nrecord: Notes/\nrecord: !/Notes/plan.md\n",
    "Notes/plan.md": "", "Notes/log.md": "", "Drafts/idea.md": "",
  } });
  const inspect = async (path: string) => (await world.finish(orbit.me.call(inspectPath, { path }))).out;
  const reread = async (text?: string) => {
    if (text === undefined) mem.map.delete(".split-explorer");
    else mem.set(".split-explorer", text);
    emitFilesChanged({ moved: [], files: [{ path: ".split-explorer", is: text === undefined ? "deleted" : "changed", origin: { is: "carrier" } }] });
    await world.run(world.now + 300);
    assert.equal(mem.map.get(".split-explorer"), text);
  };
  await world.finish(orbit.still());
  assert.equal((await inspect("Drafts/idea.md")).section, "agent");
  await world.finish(orbit.settled);
  assert.deepEqual(orbit.problems.map(p => p.where), []);
  assert.equal((await inspect("Notes/log.md")).kind, "record");
  assert.equal((await inspect("Notes/plan.md")).kind, null);
  await world.finish(orbit.me.call(switchSection, { paths: ["Mine"], section: "agent" }));
  await reread("/Notes\naudit: /Notes/plan.md\n");
  assert.equal((await inspect("Drafts/idea.md")).section, "human");
  assert.equal((await inspect("Notes/log.md")).kind, null);
  assert.equal((await inspect("Notes/plan.md")).kind, "audit");
  await reread();
  assert.equal((await inspect("Notes/plan.md")).section, "human");
  assert.equal((await inspect("Notes/plan.md")).kind, null);
  assert.equal((await inspect("Mine/me.md")).section, "agent");
});

test("a folder rename carries both scopes, pane folders, kind marks and anchored patterns in one act per collection", { tags: ["split.section-rules", "split.manage-panes", "split.move-section"] }, async () => {
  const { world, orbit, emitFilesChanged } = await openSplit();
  const call = orbit.me.call;
  const inspect = async (path: string) => (await world.finish(call(inspectPath, { path }))).out;
  await world.finish(call(markKind, { paths: ["Notes/log.md"], kind: "record", scope: "vault" }));
  await world.finish(call(switchSection, { paths: ["Notes/log.md", "Drafts/idea.md"], section: "agent", scope: "vault" }));
  await world.finish(call(switchSection, { paths: ["Notes/plan.md"], section: "agent", scope: "device" }));
  await world.finish(call(markKind, { paths: ["Notes/plan.md"], kind: "audit", scope: "device" }));
  await world.finish(call(updatePane, { action: "update", pane: "upper", folders: [{ path: "Notes", icon: "folder" }] }));
  await world.finish(call(scopePane, { pane: "upper", folder: "Notes/More" }));
  await world.finish(call(toggleKindVisibility, { kind: "record", pane: "upper", folder: "Notes/More" }));
  await world.finish(call(updateRules, { scope: "vault", patterns: [{ pattern: "/Notes/*.test", target: "agent", negated: false, foldersOnly: false }] }));
  const moved = (from: string, to: string, folder = true) => ({ from, to, folder, origin: { is: "other" as const } });
  emitFilesChanged({ files: [], moved: [moved("Notes", "Papers"), moved("Drafts", "Sketches")] });
  await world.run(world.now + 300);
  assert.deepEqual(orbit.problems.map(p => String(p.error)), []);
  assert.equal((await inspect("Papers/log.md")).kind, "record");
  assert.equal((await inspect("Papers/log.md")).section, "agent");
  assert.equal((await inspect("Sketches/idea.md")).section, "agent");
  assert.equal((await inspect("Papers/plan.md")).kind, "audit");
  assert.equal((await inspect("Papers/plan.md")).section, "agent");
  assert.equal((await inspect("Papers/x.md")).pane, "upper");
  assert.equal((await inspect("Papers/x.test")).section, "agent");
  assert.equal((await inspect("Notes/log.md")).kind, null);
  assert.equal((await inspect("Notes/plan.md")).section, "human");
  assert.equal((await inspect("Notes/x.md")).pane, "middle");
  const state = [...orbit.me.all(deviceState)][0]!;
  assert.equal(state.scope["upper"], "Papers/More");
  assert.deepEqual(state.reveals, ["record:upper:Papers/More"]);
  assert.deepEqual(Object.keys([...orbit.me.all(deviceRules)][0]!.places), ["Papers/plan.md"]);
  const act = orbit.me.get(places, "Papers/log.md")!.$.last.act;
  assert.equal(orbit.me.get(places, "Sketches/idea.md")!.$.last.act, act);
  assert.equal(orbit.me.get(vaultRules, "default")!.$.last.act, act);
  assert.equal(orbit.me.get(panes, "default")!.$.last.act, act);
  emitFilesChanged({ files: [], moved: [moved("Papers/log.md", "Papers/journal.md", false)] });
  await world.run(world.now + 300);
  assert.equal((await inspect("Papers/journal.md")).kind, "record");
  assert.equal((await inspect("Papers/log.md")).kind, null);
});

test("restore resumes after every completed write and does not reapply the shared change", { tags: ["split.section-history"] }, async () => {
  for (const stop of ["begin", "vault", "rules", "finish"] as const) {
    const world = new World(44), device = new Device(world, [splitMod]);
    let orbit = await device.open();
    const inspect = async (path: string) => (await world.finish(orbit.me.call(inspectPath, { path }))).out.section;
    const set = async (section: "agent" | "human") => {
      for (const scope of ["device", "vault"] as const) {
        await world.finish(orbit.me.call(switchSection, { paths: [scope + ".md"], section, scope }));
        await world.finish(orbit.me.call(updateRules, { scope, patterns: [], hiddenExceptions: ["!/" + section] }));
      }
    };
    await set("agent");
    const { snapshot } = (await world.finish(orbit.me.call(createSnapshot, { name: "good" }))).out;
    await set("human");
    await world.finish(orbit.me.call(updatePane, { action: "hide", pane: "upper", scope: "device" }));
    if (stop === "finish") {
      const result = await world.finish(orbit.me.call(restoreSnapshot, { snapshot }));
      assert.ok(result.out.notRestored.includes("settings"));
    } else {
      const { token } = (await world.finish(orbit.me.call(restoreStep, { snapshot, stage: "begin" }))).out;
      if (stop !== "begin") {
        await world.finish(orbit.me.call(restoreStep, { snapshot, stage: "vault" }, { key: token }));
        assert.equal(await inspect("device.md"), "human");
        assert.equal(await inspect("vault.md"), "agent");
        await world.finish(orbit.me.call(switchSection, { paths: ["later.md"], section: "agent", scope: "vault" }));
        if (stop === "rules") await world.finish(orbit.me.call(restoreStep, { snapshot, stage: "rules" }));
      }
      device.cut("killed");
      orbit = await device.open();
      if (stop !== "begin") assert.equal(await inspect("later.md"), "agent", "a retry must not replace a later edit");
    }
    assert.deepEqual(orbit.problems.map(p => String(p.error)), []);
    assert.equal(await inspect("device.md"), "agent");
    assert.equal(await inspect("vault.md"), "agent");
    assert.deepEqual(orbit.me.get(vaultRules, "default")!.hiddenExceptions, ["!/agent"]);
    assert.deepEqual([...orbit.me.all(deviceRules)][0]!.hiddenExceptions, ["!/agent"]);
    assert.ok((await world.finish(orbit.me.call(listPanes, {}))).out.panes.some(p => p.pane.id === "upper"));
    assert.ok(![...orbit.me.all(deviceState)][0]!.pending);
    await device.close();
  }
});

test("menus distinguish a mark, an ordinary exception and inheriting again", { tags: ["split.mark-logs-and-agent-notes"] }, async () => {
  const { world, orbit } = await openSplit();
  const path = "Notes/plan.md";
  let all: readonly AnyWay[] = [];
  orbit.me.items(waysPoint, items => { all = items; });
  await world.finish(orbit.still());
  const offers: Offers = { orbit, dialogs: [], open: async () => {} };
  const lines = () => linesOf(offers, all, "file", { path }, async () => {}).map(line => line.id);
  const select = async (id: string) => {
    assert.ok(lines().includes(id), lines().join(" "));
    const go = ask(offers, all.find(w => w.id === id)!, { path });
    assert.equal(typeof go, "function");
    if (typeof go === "function") await world.finish(go(undefined));
    return (await world.finish(orbit.me.call(inspectPath, { path }))).out;
  };
  await world.finish(orbit.me.call(markKind, { paths: ["Notes"], kind: "record" }));
  assert.ok(!lines().includes("split.menu-mark-log"));
  assert.equal((await select("split.menu-ordinary")).kind, null);
  assert.ok(!lines().includes("split.menu-ordinary"));
  assert.equal((await select("split.menu-inherit")).kind, "record");
  assert.equal((await select("split.menu-mark-agent-note")).kind, "audit");
  assert.equal((await select("split.menu-inherit")).kind, "record");
  await world.finish(orbit.me.call(markKind, { paths: [path], kind: "record", marked: false }));
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path }))).out.visible, true);
});

test("the old command IDs reach the open note, including undo and another switch", { tags: ["split.move-section", "split.section-history"] }, async () => {
  const { world, orbit } = await openSplit();
  const path = "Notes/plan.md";
  let all: readonly AnyWay[] = [];
  orbit.me.items(waysPoint, items => { all = items; });
  await world.finish(orbit.still());
  const offers: Offers = { orbit, note: path, dialogs: [], open: async () => {} };
  const old = new Map(all.filter(w => w.data.kind === "command").flatMap(w =>
    (w.data.replaces ?? []).filter(name => name.startsWith("team/")).map(name => [name.split("/").at(-1)!, w] as const)));
  const use = async (name: string) => {
    const go = ask(offers, old.get(name)!);
    assert.equal(typeof go, "function", name);
    if (typeof go === "function") await world.finish(go(undefined));
    return (await world.finish(orbit.me.call(inspectPath, { path }))).out;
  };
  assert.equal((await use("move-to-agent")).section, "agent");
  assert.equal((await use("undo-last-change")).section, "human");
  assert.equal((await use("move-to-agent")).section, "agent");
  assert.equal((await use("move-to-human")).section, "human");
  for (const pane of ["upper", "middle", "agent"]) {
    await use("toggle-section-" + pane);
    const state = (await world.finish(orbit.me.call(listPanes, {}))).out;
    assert.equal(state.panes.find(p => p.pane.id === pane)?.collapsed, true);
  }
  await use("show-agent-section");
  assert.equal((await world.finish(orbit.me.call(listPanes, {}))).out.panes.find(p => p.pane.id === "agent")?.collapsed, false);
  for (const [name, kind] of [["show-records", "record"], ["show-audits", "audit"]] as const) {
    await world.finish(orbit.me.call(markKind, { paths: [path], kind }));
    assert.equal((await use(name)).visible, true);
    assert.equal((await use(name)).visible, false);
  }
  await use("save-split");
  assert.ok((await world.finish(orbit.me.call(listHistory, {}))).out.entries.some(e => e.source === "snapshot"));
  assert.deepEqual([...old.keys()].sort(), ["show-agent-section", "move-to-agent", "move-to-human", "move-to-folder",
    "show-records", "show-audits", "toggle-unified-view", "toggle-section-upper", "toggle-section-middle",
    "toggle-section-agent", "undo-last-change", "save-split", "show-history"].sort());
});

test("a stronger decision refuses a misleading switch", { tags: ["split.move-section"] }, async () => {
  const { world, orbit } = await openSplit({ host: { noteMeta: path => path === "Drafts/idea.md" ?
    { frontmatter: { workspace: "agent" }, tags: [] } : null } });
  await world.finish(orbit.me.call(switchSection, { paths: ["Notes/plan.md"], section: "agent", scope: "device" }));
  for (const path of ["Drafts/idea.md", "Notes/plan.md", "Orbit/state.jsonl"]) {
    await assert.rejects(world.finish(orbit.me.call(switchSection, { paths: [path], section: "human", scope: "vault" })), { code: "stronger-rule" });
    assert.equal((await world.finish(orbit.me.call(inspectPath, { path }))).out.section, "agent");
  }
});

test("device pattern promotion keeps its effect over an older vault assignment", { tags: ["split.section-rules"] }, async () => {
  const { world, orbit } = await openSplit();
  const path = "Notes/plan.md";
  const inspect = async () => (await world.finish(orbit.me.call(inspectPath, { path }))).out;
  await world.finish(orbit.me.call(switchSection, { paths: [path], section: "human", scope: "vault" }));
  await world.finish(orbit.me.call(markKind, { paths: [path], kind: "record", scope: "vault" }));
  await world.finish(orbit.me.call(updateRules, { scope: "device", patterns: [
    { pattern: "plan*", target: "agent", negated: false, foldersOnly: false },
    { pattern: "plan*", target: "audit", negated: false, foldersOnly: false },
  ] }));
  const before = await inspect();
  await world.finish(orbit.me.call(moveDeviceRulesToVault, {}));
  assert.equal((await inspect()).section, before.section);
  assert.equal((await inspect()).kind, before.kind);
  assert.equal([...orbit.me.all(deviceRules)][0]!.patterns.length, 0);
});

test("an explicit ordinary note takes precedence over a metadata mark until cleared", { tags: ["split.mark-logs-and-agent-notes"] }, async () => {
  const { world, orbit } = await openSplit({ host: { noteMeta: () => ({ frontmatter: { Types: ["Log"] }, tags: [] }) } });
  const path = "Notes/log.md";
  const kind = async () => (await world.finish(orbit.me.call(inspectPath, { path }))).out.kind;
  assert.equal(await kind(), "record");
  await world.finish(orbit.me.call(markKind, { paths: [path], kind: "ordinary" }));
  assert.equal(await kind(), null);
  await world.finish(orbit.me.call(markKind, { paths: [path], kind: "inherit" }));
  assert.equal(await kind(), "record");
});
