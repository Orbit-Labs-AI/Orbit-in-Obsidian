import assert from "node:assert/strict";
import { test } from "node:test";
import {
  check, createInPane, createSnapshot, expandAll, focusMemberFolder, hookDegradedSignal, inspectPath,
  listHistory, listPanes, markKind, openAgent, places, restoreSnapshot, reveal, scopePane, setSort,
  splitChangedSignal, splitHost, splitModule, status, switchSection, toggleKindVisibility, togglePane,
  toggleUnified, undoDeviceChange, updatePane, updateRules,
  type SplitHostAdapter,
} from "../../../src/contracts/split.ts";
import { contract, files, filesChanged, implement, offer, Orbit, undo, ways as waysPoint, type Context, type FileChange, type FileInfo, type Files, type Module } from "../../../src/kernel/index.ts";
import { linesOf, type AnyWay, type Offers } from "../../../src/ui/shell/ways.ts";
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
