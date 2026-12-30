import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deviceRules, deviceState, vaultRules, restoreStep, importRules, followPaths, createInPane, createSnapshot, expandAll, inspectPath,
  listHistory, listPanes, markKind, moveDeviceRulesToVault, openAgent, panes, places, restoreSnapshot, scopePane, setSort,
  splitChangedSignal, splitHost, splitModule, status, switchSection, toggleKindVisibility, togglePane,
  toggleUnified, undoDeviceChange, undoLastChange, updatePane, updateRules,
} from "../../../src/contracts/split.ts";
import { deviceTakers, type DeviceTaker } from "../../../src/contracts/transfer.ts";
import { files, offer, Orbit, undo, updateSettings, ways as waysPoint } from "../../../src/kernel/index.ts";
import { ask, linesOf, Ways, type AnyWay, type Offers } from "../../../src/ui/shell/ways.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";

import { splitMod, openSplit, memoryFiles, makeHost } from "./kit.ts";
import { sharedKey } from "../../../src/modules/split/share.ts";

test("the transfer contribution reads once, returns the same counts and never quotes old words in warnings", { tags: ["split.section-history"] }, async () => {
  let reads = 0;
  const { world, orbit } = await openSplit({ host: {
    topFolders: () => ["Notes"],
    async readPrevious() {
      reads++;
      return {
        settings: JSON.stringify({ switcher: "Notes" }), device: null, scope: null, sections: [], own: [], pending: null,
        history: (async function* () { yield { path: "old", text: '{"name":"Private/never-read"' }; })(),
      };
    },
  } });
  let taker: DeviceTaker | undefined;
  const stop = orbit.me.items(deviceTakers, items => { taker = items.find(item => item.id === "split.take-over")?.data; });
  await world.finish(orbit.still());
  assert.ok(taker);
  assert.equal(reads, 0);
  const run = () => world.finish(orbit.me.call(taker!.take, {}, { press: orbit.press() }));
  const result = (await run()).out;
  assert.equal(result.taken, 1);
  assert.equal(result.left.length, 1);
  assert.ok(result.left[0]!.why.en && result.left[0]!.why.zh);
  assert.doesNotMatch(JSON.stringify(result), /Private|never-read/);
  assert.deepEqual((await run()).out, result);
  assert.equal(reads, 1);
  stop();
  await world.finish(orbit.close());
});

test("status, path inspection and signals agree on the current sections", { tags: ["split.api", "split.inspect-path"] }, async () => {
  const { world, orbit } = await openSplit();
  const changedEvents: unknown[] = [];
  const stay = orbit.stay(orbit.me, new AbortController().signal);
  stay.on(splitChangedSignal, ev => changedEvents.push(ev));

  const st = (await world.finish(orbit.me.call(status, {}))).out;
  assert.equal(st.active, true);
  assert.equal(st.paneCount, 3);
  assert.equal(st.humanCount, 6);
  assert.equal(st.agentCount, 1);

  const panesOut = (await world.finish(orbit.me.call(listPanes, {}))).out;
  assert.equal(panesOut.catchAll, "middle");
  assert.equal(panesOut.hasAgentPane, true);

  const insStore = (await world.finish(orbit.me.call(inspectPath, { path: "Orbit/state.jsonl" }))).out;
  assert.equal(insStore.section, "agent");
  assert.equal(insStore.pane, "agent");


  await world.finish(orbit.me.call(toggleUnified, { unified: true }));
  assert.ok(changedEvents.length >= 1, "split.changed signal fires on state change");
  assert.equal((await world.finish(orbit.me.call(status, {}))).out.unified, true);
  await world.finish(orbit.me.call(toggleUnified, { unified: false }));
});

test("path inspection explains the effective property, inherited folder, rule scope and default in Chinese", { tags: ["split.inspect-path"] }, async () => {
  const { world, orbit } = await openSplit({ host: {
    noteMeta: path => path === "Notes/plan.md" ? { frontmatter: { WorkSpace: "agent" }, tags: [] } : null,
  } });
  const reason = async (path: string) => (await world.finish(orbit.me.call(inspectPath, { path }))).out.summary;
  assert.match(await reason("Notes/plan.md"), /(?=.*“Agent”)(?=.*WorkSpace)(?=.*agent)/);
  assert.match(await reason("Notes"), /(?=.*“资料”)(?=.*默认)/);
  assert.match(await reason("Orbit/state.jsonl"), /(?=.*“Agent”)(?=.*Orbit)(?=.*记录)/);
  assert.match(await reason(".hidden"), /(?=.*隐藏)(?=.*默认)/);
  const longPath = "Drafts/" + "field-trip/".repeat(34) + "checklist.md";
  await world.finish(orbit.me.call(updateRules, { scope: "vault", patterns: [
    { pattern: "/" + longPath, target: "agent", negated: false, foldersOnly: false },
    { pattern: "/Drafts", target: "agent", negated: false, foldersOnly: true },
  ] }));
  assert.ok((await reason(longPath)).includes("/" + longPath), "a valid rule still fits with its explanation");
  assert.match(await reason("Drafts"), /(?=.*仓库)(?=.*规则)(?=.*\/Drafts)/);
  assert.match(await reason("Drafts/idea.md"), /(?=.*“Agent”)(?=.*继承)(?=.*Drafts)/);
  await world.finish(orbit.me.call(switchSection, { paths: ["Drafts/idea.md"], section: "human", scope: "device" }));
  assert.match(await reason("Drafts/idea.md"), /(?=.*“资料”)(?=.*本机)(?=.*指定)/);
  await world.finish(orbit.me.call(updatePane, { action: "update", pane: "middle", name: { zh: "考察资料", en: "Field notes" } }));
  assert.match(await reason("Notes"), /默认归入“考察资料”/);
  await world.finish(orbit.close());
});

test("section switching, kind marking, outermost batching, refusals, device undo, and concurrent undo honesty", { tags: ["split.move-section", "split.mark-logs-and-agent-notes", "split.batch-actions", "split.section-history"] }, async () => {
  const { world, orbit } = await openSplit();

  const sw = await world.finish(orbit.me.call(switchSection, { paths: ["Drafts", "Drafts/idea.md"], section: "agent", scope: "vault" }));
  assert.deepEqual(sw.out.updated, ["Drafts"]);
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Drafts/idea.md" }))).out.section, "agent");

  await world.finish(orbit.me.call(switchSection, { paths: ["Private/diary.md"], section: "agent", scope: "vault" }));
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Private/diary.md" }))).out.section, "agent");
  await world.finish(orbit.me.call(switchSection, { paths: ["Private/diary.md"], section: "human", scope: "vault" }));
  await world.finish(orbit.me.call(switchSection, { paths: ["Private/diary.md"], section: "agent", scope: "device" }));
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Private/diary.md" }))).out.section, "agent");

  const hist = (await world.finish(orbit.me.call(listHistory, {}))).out;
  assert.ok(hist.entries.some(e => e.source === "device-rule" && e.undoable));
  const undone = (await world.finish(orbit.me.call(undoDeviceChange, {}))).out;
  assert.equal(undone.undone, true);
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Private/diary.md" }))).out.section, "human");

  await world.finish(orbit.me.call(markKind, { paths: ["Notes/log.md"], kind: "record", marked: true, scope: "vault" }));
  const hiddenLog = (await world.finish(orbit.me.call(inspectPath, { path: "Notes/log.md" }))).out;
  assert.equal(hiddenLog.kind, "record");
  assert.equal(hiddenLog.visible, false);
  assert.equal(hiddenLog.hiddenBy, "collapsed-kind");

  await world.finish(orbit.me.call(toggleKindVisibility, { kind: "record", pane: hiddenLog.pane, visible: true }));
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Notes/log.md" }))).out.visible, true);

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
  const orbitA = await world.finish(Orbit.open(devA.host(), [splitMod], { ...devA.setup(), environment: { role: "maintainer" }, workspace: { kind: "team", name: "T" }, services: [offer(files, filesA.service), offer(splitHost, makeHost())] }));
  const orbitB = await world.finish(Orbit.open(devB.host(), [splitMod], { ...devB.setup(), environment: { role: "maintainer" }, workspace: { kind: "team", name: "T" }, services: [offer(files, filesB.service), offer(splitHost, makeHost())] }));

  const actA = await world.finish(orbitA.me.call(switchSection, { paths: ["Drafts"], section: "agent", scope: "vault" }));
  await world.finish(orbitB.me.call(switchSection, { paths: ["Drafts"], section: "agent", scope: "vault" }));
  const snap = await world.finish(orbitA.me.call(createSnapshot, { name: "Before cleanup" }));
  await world.finish(hub.meet(devA, "git"));
  await world.finish(hub.meet(devB, "git"));
  await world.finish(hub.meet(devA, "git"));
  await world.finish(orbitA.still());
  await world.finish(orbitB.still());

  await world.finish(orbitA.me.call(undo, { act: actA.act! }));
  assert.equal(orbitA.me.get(places, sharedKey("Drafts"))?.section, "agent");

  assert.equal((await world.finish(orbitA.me.call(listHistory, {}))).out.entries.some(e => e.id === snap.out.snapshot), true);
  assert.equal((await world.finish(orbitB.me.call(listHistory, {}))).out.entries.some(e => e.id === snap.out.snapshot), false);
  await world.finish(orbitA.me.call(restoreSnapshot, { snapshot: snap.out.snapshot }));
});

test("file, folder and multi-selection menus reflect the available destinations", { tags: ["split.pane-options", "split.new-item-routing"] }, async () => {
  const { world, orbit, mem } = await openSplit({ workspace: { kind: "team", name: "Orbit" }, privacy: "guarded", confirmedFolder: "" });
  const created = (await world.finish(orbit.me.call(createInPane, { kind: "note", folder: "Notes", name: "Spec" }))).out;
  assert.equal(created.path, "Notes/Spec.md");
  assert.ok(mem.map.has(created.path));

  let allWays: readonly AnyWay[] = [];
  orbit.me.items(waysPoint, items => { allWays = items; });
  await world.finish(orbit.still());
  const offers: Offers = { orbit, dialogs: [], open: async () => {} };
  const press = async () => {};

  const fileIds = linesOf(offers, allWays, "file", { path: "Notes/plan.md" }, press).map(l => l.id).sort();
  const folderIds = linesOf(offers, allWays, "folder", { path: "Notes" }, press).map(l => l.id).sort();
  const multiIds = linesOf(offers, allWays, "files-multi", { paths: ["Notes/plan.md", "Drafts/idea.md"] }, press).map(l => l.id).sort();

  for (const expected of ["split.menu-switch-agent", "split.menu-mark-log", "split.menu-mark-agent-note"]) {
    assert.ok(fileIds.includes(expected), `file menu missing ${expected}`);
    assert.ok(folderIds.includes(expected), `folder menu missing ${expected}`);
    assert.ok(multiIds.includes(expected), `files-multi menu missing ${expected}`);
  }
  assert.ok(folderIds.includes("split.menu-new-note"));
  assert.ok(folderIds.includes("split.menu-new-folder"));
  for (const ids of [fileIds, folderIds, multiIds]) assert.ok(!ids.includes("split.menu-switch-human"));
  assert.ok(folderIds.includes("split.menu-show-logs"));
  assert.ok(folderIds.includes("split.menu-show-agent-notes"));
  assert.ok(!multiIds.includes("split.menu-new-note"), "single-folder actions must not appear in files-multi");
  assert.ok(!fileIds.includes("split.menu-move-to-folder"), "disk move menu entry omitted in first half");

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
  assert.ok(!hiddenFileIds.includes("split.menu-switch-human"));
  assert.ok(!hiddenFolderIds.includes("split.menu-show-logs"));
  assert.ok(hiddenFolderIds.includes("split.menu-new-note"), "New note stays offered");

  await world.finish(orbit.me.call(updatePane, { action: "show", pane: "agent", scope: "device" }));
  const restoredFileIds = linesOf(offers, allWays, "file", { path: "Notes/plan.md" }, press).map(l => l.id);
  assert.ok(restoredFileIds.includes("split.menu-switch-agent"), "Agent menu returns once Agent pane is shown");
});

test("moveDeviceRulesToVault and restoreSnapshot cross space+device cleanly via reach, and updatePane supports ops.undo and two-device merge", { tags: ["split.section-rules", "split.section-history", "split.manage-panes"] }, async () => {
  const { world, orbit } = await openSplit();

  await world.finish(orbit.me.call(switchSection, { paths: ["Private/diary.md"], section: "agent", scope: "device" }));
  await world.finish(orbit.me.call(moveDeviceRulesToVault, {}));
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Private/diary.md" }))).out.section, "agent");
  await world.finish(orbit.me.call(switchSection, { paths: ["Private/diary.md"], section: "human", scope: "vault" }));

  await world.finish(orbit.me.call(switchSection, { paths: ["Drafts/idea.md"], section: "agent", scope: "device" }));
  await world.finish(orbit.me.call(updateRules, {
    scope: "device",
    patterns: [{ pattern: "*.scratch.md", target: "agent", negated: false, foldersOnly: false }],
  }));
  const snap = (await world.finish(orbit.me.call(createSnapshot, { name: "With device rules" }))).out.snapshot;

  const moved = (await world.finish(orbit.me.call(moveDeviceRulesToVault, {}))).out;
  assert.equal(moved.patterns, 1);
  assert.equal(moved.places, 1);
  assert.equal(orbit.me.get(places, sharedKey("Drafts/idea.md"))?.section, "agent");
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Notes/temp.scratch.md" }))).out.section, "agent");

  await world.finish(orbit.me.call(switchSection, { paths: ["Drafts/idea.md"], section: "human", scope: "vault" }));
  await world.finish(orbit.me.call(updateRules, { scope: "vault", patterns: [] }));
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Drafts/idea.md" }))).out.section, "human");
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Notes/temp.scratch.md" }))).out.section, "human");

  await world.finish(orbit.me.call(restoreSnapshot, { snapshot: snap }));
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Drafts/idea.md" }))).out.section, "agent");
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Notes/temp.scratch.md" }))).out.section, "agent");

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

  const w2 = new World(30);
  const hub = new Hub(w2);
  const fA = memoryFiles({ "Notes/plan.md": "a", "Drafts/x.md": "b" });
  const fB = memoryFiles({ "Notes/plan.md": "a", "Drafts/x.md": "b" });
  const devA = new Device(w2, [splitMod], "ann");
  const devB = new Device(w2, [splitMod], "ben");
  const orbA = await w2.finish(Orbit.open(devA.host(), [splitMod], { ...devA.setup(), environment: { role: "maintainer" }, workspace: { kind: "team", name: "Team" }, services: [offer(files, fA.service), offer(splitHost, makeHost())] }));
  const orbB = await w2.finish(Orbit.open(devB.host(), [splitMod], { ...devB.setup(), environment: { role: "maintainer" }, workspace: { kind: "team", name: "Team" }, services: [offer(files, fB.service), offer(splitHost, makeHost())] }));

  await w2.finish(orbA.me.call(updatePane, { action: "hide", pane: "upper", scope: "vault" }));
  await w2.finish(orbB.me.call(updatePane, { action: "hide", pane: "middle", scope: "vault" }));
  await w2.finish(hub.meet(devA, "git"));
  await w2.finish(hub.meet(devB, "git"));
  await w2.finish(hub.meet(devA, "git"));
  await w2.finish(orbA.still());
  await w2.finish(orbB.still());

  assert.ok(orbA.me.get(panes, "default"));
  const insA = (await w2.finish(orbA.me.call(inspectPath, { path: "Notes/plan.md" }))).out;
  const insB = (await w2.finish(orbB.me.call(inspectPath, { path: "Notes/plan.md" }))).out;
  assert.equal(insA.visible, true);
  assert.equal(insB.visible, true);
  assert.ok((await w2.finish(orbA.me.call(listPanes, {}))).out.panes.some(p => p.pane.section === "human"));
  assert.ok((await w2.finish(orbB.me.call(listPanes, {}))).out.panes.some(p => p.pane.section === "human"));
});

test("filesChanged updates rules on local rename, keeps carrier rename device-local, and ignores late .split-explorer edits", { tags: ["split.section-rules"] }, async () => {
  const { world, orbit, mem, emitFilesChanged } = await openSplit();
  await world.finish(orbit.me.call(updateRules, {
    scope: "vault",
    patterns: [{ pattern: "/Drafts/spec.md", target: "agent", negated: false, foldersOnly: false }],
  }));
  await world.finish(orbit.me.call(updateRules, {
    scope: "device",
    patterns: [{ pattern: "/Drafts/local.md", target: "agent", negated: false, foldersOnly: false }],
  }));

  await world.finish(orbit.me.call(scopePane, { pane: "middle", folder: "Drafts" }));
  emitFilesChanged({
    files: [],
    moved: [{ from: "Drafts", to: "Writing", folder: true, origin: { is: "carrier" } }],
  });
  await world.run(world.now + 200);
  const panesAfterCarrier = (await world.finish(orbit.me.call(listPanes, {}))).out;
  assert.equal(panesAfterCarrier.panes.find(p => p.pane.id === "middle")?.activeScope, "Writing");

  emitFilesChanged({
    files: [],
    moved: [{ from: "Drafts/spec.md", to: "Notes/spec.md", folder: false, origin: { is: "other" } }],
  });
  await world.run(world.now + 200);
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Notes/spec.md" }))).out.section, "agent");

  mem.set(".split-explorer", "/AutoFolder\n*.generated.md\n");
  emitFilesChanged({
    files: [{ path: ".split-explorer", is: "changed", origin: { is: "carrier" } }],
    moved: [],
  });
  await world.run(world.now + 200);
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "AutoFolder/x.md" }))).out.section, "human");
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Notes/foo.generated.md" }))).out.section, "human");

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
    ...device.setup(), environment: { role: "maintainer" }, workspace: { kind: "team", name: "Team" },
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

test("legacy takeover reads .split-explorer once at startup and ignores late edits and deletion", { tags: ["split.section-rules"] }, async () => {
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
  assert.equal((await inspect("Drafts/idea.md")).section, "agent");
  assert.equal((await inspect("Notes/log.md")).kind, "record");
  assert.equal((await inspect("Notes/plan.md")).kind, null);
  await reread();
  assert.equal((await inspect("Drafts/idea.md")).section, "agent");
  assert.equal((await inspect("Notes/log.md")).kind, "record");
  assert.equal((await inspect("Mine/me.md")).section, "agent");
});

test("two lists put pinned notes in Files and restoring panes keeps the assignment", { tags: ["split.three-panes", "split.sections"] }, async () => {
  const { orbit, world } = await openSplit();
  const call = orbit.me.call;
  const owner = async () => (await world.finish(call(inspectPath, { path: "Notes/plan.md" }))).out.pane;
  const ids = async () => (await world.finish(call(listPanes, {}))).out.panes.map(({ pane }) => pane.id);
  await world.finish(call(updatePane, { action: "update", pane: "upper", folders: [{ path: "Notes", icon: "folder" }] }));
  assert.equal(await owner(), "upper");
  await world.finish(call(updateSettings, { for: "device", set: { "split.layout": "lists" } }));
  assert.deepEqual(await ids(), ["middle", "agent"]);
  assert.equal(await owner(), "middle");
  await world.finish(call(updateSettings, { for: "device", set: { "split.layout": "panes" } }));
  assert.deepEqual(await ids(), ["upper", "middle", "agent"]);
  assert.equal(await owner(), "upper");
});

test("one divider gesture preserves folds and both sizes through a round trip to the unified tree", { tags: ["split.keyboard-resize", "split.collapse-panes", "split.unified-view"] }, async () => {
  const { world, orbit } = await openSplit();
  await world.finish(orbit.me.call(togglePane, { pane: "middle", collapsed: true }));
  await world.finish(orbit.me.call(togglePane, { pane: "upper", weights: { upper: 37, agent: 63 } }));
  for (const unified of [true, false]) {
    await world.finish(orbit.me.call(toggleUnified, { unified }));
    assert.equal((await world.finish(orbit.me.call(status, {}))).out.unified, unified);
  }
  const { panes } = (await world.finish(orbit.me.call(listPanes, {}))).out;
  assert.deepEqual(panes.map(p => [p.pane.id, p.collapsed]), [["upper", false], ["middle", true], ["agent", false]]);
  const { weights } = [...orbit.me.all(deviceState)][0]!;
  assert.equal(weights.upper, 37);
  assert.equal(weights.agent, 63);
});

test("reassigning a top-level folder moves both folder and contents regardless of pane order", { tags: ["split.manage-panes"] }, async () => {
  const { world, orbit } = await openSplit();
  const folders = [{ path: "Notes", icon: "folder" }];
  for (const pane of ["upper", "middle"] as const) {
    await world.finish(orbit.me.call(updatePane, { action: "update", pane, folders }));
    for (const path of ["Notes", "Notes/plan.md"]) {
      assert.equal((await world.finish(orbit.me.call(inspectPath, { path }))).out.pane, pane, path);
    }
  }
  const rows = (await world.finish(orbit.me.call(listPanes, {}))).out.panes;
  assert.deepEqual(rows.flatMap(({ pane }) => pane.folders.map(f => pane.id + ":" + f.path)), ["middle:Notes"]);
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
  const act = orbit.me.get(places, sharedKey("Papers/log.md"))!.$.last.act;
  assert.equal(orbit.me.get(places, sharedKey("Sketches/idea.md"))!.$.last.act, act);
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
  let revealed = 0;
  const { world, orbit } = await openSplit({ host: { async showExplorer() { revealed++; return true; } } });
  const path = "Notes/plan.md";
  let all: readonly AnyWay[] = [];
  orbit.me.items(waysPoint, items => { all = items; });
  await world.finish(orbit.still());
  const offers: Offers = { orbit, note: path, dialogs: [], open: async () => {} };
  const old = new Map(all.filter(w => w.data.kind === "command").flatMap(w =>
    (w.data.replaces ?? []).filter(name => name.startsWith("team/")).map(name => [name.split("/").at(-1)!, w] as const)));
  const commands = new Map<string, { checkCallback(checking: boolean): boolean }>();
  const plugin = {
    app: { commands: { commands: {} }, hotkeyManager: {} },
    addCommand: (one: { id: string; checkCallback(checking: boolean): boolean }) => commands.set(one.id, one),
    removeCommand: (id: string) => commands.delete(id),
  };
  const agent = old.get("move-to-agent")!, human = old.get("move-to-human")!;
  const ways = new Ways(plugin as never, "en", () => offers, () => {});
  ways.show([agent, human]);
  const available = (way: AnyWay) => commands.get(way.id)?.checkCallback(true);
  assert.deepEqual([available(agent), available(human)], [true, false]);
  const use = async (name: string) => {
    const go = ask(offers, old.get(name)!);
    assert.equal(typeof go, "function", name);
    if (typeof go === "function") await world.finish(go(undefined));
    return (await world.finish(orbit.me.call(inspectPath, { path }))).out;
  };
  assert.equal((await use("move-to-agent")).section, "agent");
  assert.equal((await use("undo-last-change")).section, "human");
  assert.equal((await use("move-to-agent")).section, "agent");
  assert.deepEqual([available(agent), available(human)], [false, true]);
  assert.equal((await use("move-to-human")).section, "human");
  assert.deepEqual([available(agent), available(human)], [true, false]);
  for (const pane of ["upper", "middle", "agent"]) {
    await use("toggle-section-" + pane);
    const state = (await world.finish(orbit.me.call(listPanes, {}))).out;
    assert.equal(state.panes.find(p => p.pane.id === pane)?.collapsed, true);
  }
  await use("show-agent-section");
  assert.equal(revealed, 1);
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
  await world.finish(orbit.me.call(updateRules, { scope: "vault", patterns: [], places: { [path]: { section: "human", kind: "record" } } }));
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

test("only the two saved Split Explorer tab types have replacements and neither registers a second file list", { tags: ["split.three-panes"] }, () => {
  const tabs = splitModule.gives.filter(g => String(g.kind) === "view");
  assert.deepEqual(tabs.map(g => (g.data as { type?: string }).type).sort(), ["split-explorer-agent", "split-explorer-middle"]);
  assert.equal(splitModule.gives.some(g => (g.data as { at?: string }).at === "pane-header"), false);
});

test("deleting the old file after takeover keeps taken-over assignments on reopen", { tags: ["split.section-rules"] }, async () => {
  const world = new World(91), device = new Device(world, [splitMod]);
  const mem = memoryFiles({ ".split-explorer": "/Drafts\nrecord: /Notes\n" });
  const open = async () => {
    const orbit = await world.finish(Orbit.open(device.host(), [splitMod], {
      ...device.setup(), services: [offer(files, mem.service), offer(splitHost, makeHost())],
    }));
    await world.finish(orbit.settled);
    return orbit;
  };
  let orbit = await open();
  const inspect = async (path: string) => (await world.finish(orbit.me.call(inspectPath, { path }))).out;
  assert.equal((await inspect("Drafts/a.md")).section, "agent");
  await world.finish(orbit.me.call(switchSection, { paths: ["Other"], section: "agent" }));
  await world.finish(orbit.close());
  mem.map.delete(".split-explorer");
  orbit = await open();
  assert.equal((await inspect("Drafts/a.md")).section, "agent");
  assert.equal((await inspect("Notes/a.md")).kind, "record");
  assert.equal((await inspect("Other/a.md")).section, "agent");
  await world.finish(orbit.close());
});

test("New note here in Archive uses an eligible sibling in the same pane, not the root", { tags: ["split.new-item-routing"] }, async () => {
  const { world, orbit, mem } = await openSplit({
    files: { "Archive/2025/a.md": "", "Notes/current.md": "", "Temp/log.md": "" },
    host: { topFolders: () => ["Archive", "Notes", "Temp"] },
  });
  const create = () => world.finish(orbit.me.call(createInPane, { kind: "note", folder: "Archive/2025" }));
  await create();
  assert.ok(mem.map.has("Notes/Untitled.md"));
  await world.finish(orbit.me.call(updatePane, { action: "update", pane: "upper", folders: [
    { path: "Archive", icon: "folder" }, { path: "Temp", icon: "folder" },
  ] }));
  await create();
  assert.ok(mem.map.has("Temp/Untitled.md"));
  assert.ok(!mem.map.has("Untitled.md"));
});

test("repeated New note or New folder creates a fresh item without overwriting an existing one", { tags: ["split.new-item-routing"] }, async () => {
  const files = { "Notes/Untitled.md": "mine", "Notes/Untitled/file.md": "mine" };
  const { world, orbit, mem } = await openSplit({ files });
  await world.finish(orbit.me.call(createInPane, { kind: "note", folder: "Notes" }));
  assert.equal(mem.map.get("Notes/Untitled.md"), "mine");
  assert.equal(mem.map.get("Notes/Untitled 1.md"), "");
  const created: string[] = [];
  const second = await openSplit({ files, host: { createFile: async path => { created.push(path); return path; } } });
  await second.world.finish(second.orbit.me.call(createInPane, { kind: "folder", folder: "Notes" }));
  assert.deepEqual(created, ["Notes/Untitled 1"]);
});

test("a height adjustment cannot fold an expanded pane or unfold one the person collapsed", async () => {
  const { world, orbit } = await openSplit();
  for (const collapsed of [false, true]) {
    await world.finish(orbit.me.call(togglePane, { pane: "upper", collapsed }));
    await world.finish(orbit.me.call(togglePane, { pane: "upper", weight: 42 }));
    const { panes } = (await world.finish(orbit.me.call(listPanes, {}))).out;
    assert.equal(panes.find(row => row.pane.id === "upper")?.collapsed, collapsed);
    assert.equal([...orbit.me.all(deviceState)][0]?.weights["upper"], 42);
  }
});

test("clearing a device mark from the menu never publishes a vault override", { tags: ["split.mark-logs-and-agent-notes"] }, async () => {
  const { world, orbit } = await openSplit();
  const path = "Notes/plan.md";
  await world.finish(orbit.me.call(markKind, { paths: [path], kind: "record", scope: "device" }));
  await world.finish(orbit.me.call(markKind, { paths: [path], kind: "ordinary", marked: true }));
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path }))).out.kind, null);
  assert.equal(orbit.me.get(places, sharedKey(path)), undefined);
});

test("the undo command keeps a concurrent identical assignment made offline by another person", { tags: ["split.section-history"] }, async () => {
  const world = new World(211), hub = new Hub(world);
  const a = new Device(world, [splitMod], "alice"), b = new Device(world, [splitMod], "ben");
  const da = await a.open(), db = await b.open();
  const path = "Book";
  for (const orbit of [da, db]) await world.finish(orbit.me.call(switchSection, { paths: [path], section: "agent" }));
  for (const d of [a, b, a, b]) await world.finish(hub.meet(d, "git"));
  for (const orbit of [da, db]) {
    if (orbit.me.get(places, sharedKey(path))!.$.last.by?.person !== orbit.me.me) continue;
    await assert.rejects(world.finish(orbit.me.call(undoLastChange, {})), { code: "conflict" });
    assert.equal((await world.finish(orbit.me.call(inspectPath, { path }))).out.section, "agent");
  }
});

test("taken-over dot files are never re-read at restart even if modified on disk", { tags: ["split.section-rules"] }, async () => {
  const world = new World(29), hub = new Hub(world);
  const workspace = { kind: "team", name: "Team" } as const;
  const open = (person: string, text: string, device?: Device) => openSplit({
    world, workspace, person, ...(device && { device }), files: { ".split-explorer": text },
  });
  let a = await open("ann", "/Drafts"), b = await open("ben", "/Drafts");
  const meet = async () => {
    for (const d of [a.dev, b.dev, a.dev, b.dev]) await world.finish(hub.meet(d, "git"));
    for (const d of [a, b]) await world.finish(d.orbit.still());
  };
  await meet();
  a.emitFilesChanged({ files: [], moved: [{ from: "Drafts", to: "Papers", folder: true, origin: { is: "other" } }] });
  await world.run(world.now + 300);
  await meet();
  b.mem.set(".split-explorer", "/Notes\n/B");
  b.emitFilesChanged({ files: [{ path: ".split-explorer", is: "changed", origin: { is: "other" } }], moved: [] });
  await world.run(world.now + 300);
  await meet();
  const act = a.orbit.me.get(vaultRules, "default")!.$.last.act;
  for (const person of ["ann", "ben", "ann"]) {
    const d = person === "ann" ? a : b;
    await world.finish(d.orbit.close());
    const again = await open(person, d.mem.map.get(".split-explorer")!, d.dev);
    if (person === "ann") a = again; else b = again;
    await meet();
    for (const { orbit } of [a, b]) {
      assert.equal(orbit.me.get(vaultRules, "default")!.$.last.act, act, person);
      for (const path of ["Papers/a.md", "B/b.md", "Drafts/c.md", "Notes/new.md"]) {
        const section = (await world.finish(orbit.me.call(inspectPath, { path }))).out.section;
        assert.equal(section, path.startsWith("Papers/") ? "agent" : "human", path);
      }
    }
  }
});

test("late writes to .split-explorer after takeover are ignored and cannot reverse renames", { tags: ["split.section-rules"] }, async () => {
  const file = ".split-explorer", original = "/Notes/plan.md\nrecord: /Notes/sub\n/Notes/*.test";
  const { world, orbit, mem, emitFilesChanged } = await openSplit({ files: { [file]: original } });
  const inspect = async (path: string) => (await world.finish(orbit.me.call(inspectPath, { path }))).out;
  const write = async (text: string) => {
    mem.set(file, text);
    emitFilesChanged({ moved: [], files: [{ path: file, is: "changed", origin: { is: "carrier" } }] });
    await world.run(world.now + 300);
    assert.equal(mem.map.get(file), text);
  };
  for (const [from, to] of [["Notes", "Papers"], ["Papers", "Deep/Papers"]] as const) {
    emitFilesChanged({ files: [], moved: [{ from, to, folder: true, origin: { is: "other" } }] });
    await world.run(world.now + 300);
  }
  assert.equal((await inspect("Deep/Papers/plan.md")).section, "agent");
  await write(original + "\n/B");
  assert.equal((await inspect("Deep/Papers/plan.md")).section, "agent");
  assert.equal((await inspect("Deep/Papers/item.test")).section, "agent");
  assert.equal((await inspect("Deep/Papers/sub/log.md")).kind, "record");
  assert.equal((await inspect("Notes/plan.md")).section, "human");
  assert.equal((await inspect("B/b.md")).section, "human");
  await write("");
  assert.equal((await inspect("Deep/Papers/plan.md")).section, "agent");
});

test("restoring a pre-rename snapshot keeps current paths in both stores and in the pane layout", { tags: ["split.section-history"] }, async () => {
  const { world, orbit, emitFilesChanged } = await openSplit();
  const call = orbit.me.call;
  const inspect = async (path: string) => (await world.finish(call(inspectPath, { path }))).out;
  await world.finish(call(switchSection, { paths: ["Notes/plan.md"], section: "agent", scope: "vault" }));
  await world.finish(call(markKind, { paths: ["Notes/sub"], kind: "record", scope: "vault" }));
  await world.finish(call(markKind, { paths: ["Notes/sub/log.md"], kind: "ordinary", scope: "device" }));
  await world.finish(call(updatePane, { action: "update", pane: "upper", folders: [{ path: "Notes", icon: "star" }] }));
  await world.finish(call(scopePane, { pane: "upper", folder: "Notes" }));
  await world.finish(call(toggleKindVisibility, { kind: "record", pane: "upper", folder: "Notes/sub" }));
  for (const scope of ["vault", "device"] as const) {
    await world.finish(call(updateRules, { scope, hiddenExceptions: ["/Notes/.cache"],
      patterns: [{ pattern: "/Notes/*." + scope, target: "agent", negated: false, foldersOnly: false }] }));
  }
  const snapshot = (await world.finish(call(createSnapshot, { name: "original" }))).out.snapshot;
  emitFilesChanged({ files: [], moved: [{ from: "Notes", to: "Papers", folder: true, origin: { is: "other" } }] });
  await world.run(world.now + 300);
  await world.finish(call(scopePane, { pane: "upper", folder: null }));
  await world.finish(call(switchSection, { paths: ["Papers/plan.md"], section: "human" }));
  await world.finish(call(restoreSnapshot, { snapshot }));
  for (const name of ["plan.md", "x.device", "y.vault"]) assert.equal((await inspect("Papers/" + name)).section, "agent");
  assert.equal((await inspect("Papers/sub/x.md")).kind, "record");
  assert.equal((await inspect("Papers/sub/log.md")).kind, null);
  assert.equal((await inspect("Papers/new.md")).pane, "upper");
  assert.equal((await inspect("Notes/plan.md")).section, "human");
  assert.equal((await inspect("Notes/sub/x.md")).kind, null);
  const state = [...orbit.me.all(deviceState)][0]!;
  assert.equal(state.scope["upper"], "Papers");
  assert.deepEqual(state.reveals, ["record:upper:Papers/sub"]);
  assert.deepEqual(orbit.me.get(vaultRules, "default")!.hiddenExceptions, ["/Papers/.cache"]);
  assert.deepEqual([...orbit.me.all(deviceRules)][0]!.hiddenExceptions, ["/Papers/.cache"]);
  assert.deepEqual(orbit.problems.map(p => String(p.error)), []);
});

async function pairedSplit(seed: number, options: { bFile?: string; restricted?: boolean } = {}) {
  const world = new World(seed), hub = new Hub(world), workspace = { kind: "team" as const, name: "T" };
  const open = (person: string, legacy: string) => openSplit({ world, workspace, person, maintainer: !options.restricted || person === "ann", files: {
    "Notes/x.md": "", "Drafts/y.md": "", ".split-explorer": legacy,
  } });
  const ann = await open("ann", "/Notes/x.md");
  const ben = await open("ben", options.bFile ?? "/Notes/x.md");
  const meet = async () => {
    for (const d of [ann.dev, ben.dev, ann.dev, ben.dev]) await world.finish(hub.meet(d, "git"));
    await world.finish(Promise.all([ann.orbit.still(), ben.orbit.still()]));
  };
  const inspect = async (path: string) => (await world.finish(ann.orbit.me.call(inspectPath, { path }))).out;
  const rename = async () => {
    ben.emitFilesChanged({ files: [], moved: [{ from: "Notes", to: "Papers", folder: true, origin: { is: "other" } }] });
    await world.run(world.now + 500);
    await world.finish(ben.orbit.still());
    await meet();
  };
  return { ann, ben, world, meet, rename, inspect };
}

test("undo-last-change restores both device-only marks and sections without publishing them", { tags: ["split.section-history"] }, async () => {
  const { world, orbit } = await openSplit(), call = orbit.me.call, path = "Notes/plan.md";
  const inspect = async () => (await world.finish(call(inspectPath, { path }))).out;
  await world.finish(call(switchSection, { paths: [path], scope: "device", section: "agent" }));
  await world.finish(call(markKind, { paths: [path], scope: "device", kind: "audit" }));
  await world.finish(call(undoLastChange, {}));
  assert.equal((await inspect()).kind, null);
  assert.equal((await inspect()).section, "agent");
  await world.finish(call(undoLastChange, {}));
  assert.equal((await inspect()).section, "human");
  assert.equal([...orbit.me.all(places)].length, 0);
});

test("a member's observed rename leaves shared pins, rules and marks for a maintainer to follow", { tags: ["split.manage-panes", "split.section-rules"] }, async () => {
  const { ann, ben, meet, rename, inspect, world } = await pairedSplit(902, { restricted: true });
  await world.finish(ann.orbit.me.call(updatePane, { action: "update", pane: "upper", folders: [{ path: "Notes", icon: "folder" }] }));
  await world.finish(ann.orbit.me.call(markKind, { paths: ["Notes/x.md"], kind: "record" }));
  await meet();
  await rename();
  assert.equal((await inspect("Notes/x.md")).kind, "record");
  assert.equal((await inspect("Notes/new.md")).pane, "upper");
  assert.equal((await inspect("Notes/x.md")).section, "agent");
  ann.emitFilesChanged({ files: [], moved: [{ from: "Notes", to: "Papers", folder: true, origin: { is: "other" } }] });
  await world.finish(ann.orbit.still());
  await meet();
  assert.equal((await inspect("Papers/x.md")).section, "agent");
  assert.equal((await inspect("Papers/x.md")).kind, "record");
  assert.equal((await inspect("Papers/new.md")).pane, "upper");
  assert.deepEqual(ben.orbit.problems.map(p => String(p.error)), []);
});

test("ops.undo cannot give a member the right to edit another person's shared rules or panes", { tags: ["split.section-history"] }, async () => {
  const { ann, ben, meet, inspect, world } = await pairedSplit(903, { restricted: true });
  const call = ann.orbit.me.call;
  await world.finish(call(updatePane, { action: "update", pane: "upper", name: { en: "First", zh: "一" } }));
  const pin = await world.finish(call(updatePane, { action: "update", pane: "upper", folders: [{ path: "Drafts", icon: "folder" }] }));
  const rule = await world.finish(call(updateRules, { scope: "vault", patterns: [{ pattern: "/Other", target: "agent", negated: false, foldersOnly: false }] }));
  await meet();
  for (const { act } of [pin, rule]) await assert.rejects(world.finish(ben.orbit.me.call(undo, { act: act! })), /maintainer/);
  await meet();
  assert.equal((await inspect("Drafts/y.md")).pane, "upper");
  assert.equal((await inspect("Other/z.md")).section, "agent");
});

test("first imports with different legacy files retain both sets of lines", { tags: ["split.section-rules"] }, async () => {
  const { meet, inspect } = await pairedSplit(904, { bFile: "/Drafts/y.md" });
  await meet();
  assert.equal((await inspect("Drafts/y.md")).section, "agent");
  assert.equal((await inspect("Notes/x.md")).section, "agent");
});

test("a rival pin or mark cannot strand the folder, and the next explicit choice settles it", { tags: ["split.manage-panes"] }, async () => {
  const { ann, ben, world, meet, rename, inspect } = await pairedSplit(905);
  await meet();
  for (const d of [ann, ben]) {
    const call = d.orbit.me.call;
    const path = d === ann ? "Notes" : "Drafts";
    await world.finish(call(updatePane, { action: "update", pane: "upper", folders: [{ path, icon: "folder" }] }));
    await world.finish(call(markKind, { paths: ["Notes/x.md"], kind: d === ann ? "record" : "audit" }));
  }
  await meet();
  await rename();
  assert.equal((await inspect("Papers/x.md")).section, "agent");
  assert.ok((await inspect("Papers/x.md")).kind);
  const key = sharedKey("Papers/x.md");
  const place = ann.orbit.me.get(places, key)!;
  assert.deepEqual([place.kind, ...place.alternatives!.map(other => other.kind)].sort(), ["audit", "record"]);
  const layout = ann.orbit.me.get(panes, "default")!;
  assert.deepEqual([...layout.panes, ...layout.alternatives!].flatMap(p => p.folders.map(f => f.path)).sort(), ["Drafts", "Papers"]);
  await world.finish(ann.orbit.me.call(updatePane, { action: "update", pane: "upper", folders: [{ path: "Papers", icon: "folder" }] }));
  await world.finish(ann.orbit.me.call(markKind, { paths: ["Papers/x.md"], kind: "ordinary" }));
  await meet();
  assert.equal((await inspect("Papers/x.md")).kind, null);
  assert.equal(ben.orbit.me.get(panes, "default")!.$.open.length, 0);
  assert.equal(ben.orbit.me.get(places, key)!.$.open.length, 0);
  assert.ok(!ben.orbit.me.get(places, key)!.alternatives?.length);
  assert.ok(!ben.orbit.me.get(panes, "default")!.alternatives?.length);
});

test("team changes check the caller's role, not who opened the window", { tags: ["split.manage-panes", "split.section-rules"] }, async () => {
  const { world, orbit } = await openSplit({ workspace: { kind: "team", name: "T" } });
  const bob = orbit.as({ person: "bob" }, "window");
  const { snapshot } = (await world.finish(orbit.me.call(createSnapshot, { name: "initial" }))).out;
  const shared = { scope: "vault" as const, patterns: [{ pattern: "/Shared", target: "agent" as const, negated: false, foldersOnly: false }] };
  const change = { action: "update" as const, pane: "upper" as const, folders: [{ path: "Shared", icon: "folder" }] };
  for (const run of [
    () => bob.call(updatePane, change),
    () => bob.call(updatePane, { ...change, scope: "device" }),
    () => bob.call(updateRules, shared),
    () => bob.call(importRules, shared),
    () => bob.call(followPaths, { scope: "vault", moves: [{ from: "Notes", to: "Other" }] }),
    () => bob.call(restoreSnapshot, { snapshot }),
    () => bob.call(moveDeviceRulesToVault, {}),
  ]) {
    await assert.rejects(world.finish(Promise.resolve(run())), (err: unknown) => err instanceof Error && /maintainer/i.test(err.message));
  }
  assert.equal(orbit.me.get(panes, "default"), undefined);
  assert.equal(orbit.me.get(vaultRules, "default"), undefined);
  assert.ok(![...orbit.me.all(deviceState)][0]?.pending);
  await world.finish(bob.call(updatePane, { action: "hide", pane: "upper", scope: "device" }));
  await world.finish(bob.call(updateRules, { ...shared, scope: "device" }));
  assert.equal((await world.finish(bob.call(inspectPath, { path: "Shared/x" }))).out.section, "agent");
  assert.ok(!(await world.finish(bob.call(listPanes, {}))).out.panes.some(p => p.pane.id === "upper"));
  await world.finish(orbit.me.call(updatePane, change));
  await world.finish(orbit.me.call(updateRules, shared));
  assert.equal(orbit.me.get(panes, "default")?.panes[0]?.folders[0]?.path, "Shared");
  assert.equal(orbit.me.get(vaultRules, "default")?.patterns[0]?.pattern, "/Shared");
});

test("a member keeps local decisions and does not publish the old file or see a startup refusal", { tags: ["split.section-rules"] }, async () => {
  const files = { ".split-explorer": "/Drafts\nrecord: /Logs" };
  const world = new World(45), hub = new Hub(world), workspace = { kind: "team" as const, name: "T" };
  const b = await openSplit({ files, world, workspace, maintainer: false, person: "ben" });
  const inspect = async (path: string) => (await world.finish(b.orbit.me.call(inspectPath, { path }))).out;
  assert.deepEqual(b.orbit.problems.map(p => String(p.error)), []);
  assert.equal(b.orbit.me.get(vaultRules, "default"), undefined);
  assert.equal((await inspect("Drafts/f.md")).section, "agent");
  await world.finish(b.orbit.me.call(switchSection, { paths: ["Drafts/f.md"], section: "human", scope: "device" }));
  await assert.rejects(world.finish(b.orbit.me.call(updatePane, { action: "hide", pane: "middle" })), (err: unknown) => err instanceof Error && /maintainer/i.test(err.message));
  const a = await openSplit({ files, world, workspace, person: "ann" });
  for (const d of [a.dev, b.dev, a.dev, b.dev]) await world.finish(hub.meet(d, "git"));
  assert.equal(b.orbit.me.get(vaultRules, "default")?.$.made.by?.person, "ann");
  assert.equal((await inspect("Drafts/f.md")).section, "human");
  assert.equal((await inspect("Logs/x.md")).kind, "record");
  assert.deepEqual(b.orbit.problems.map(p => String(p.error)), []);
});

test("solo setup never asks for team rights, even for shared rules, pane edits and restore", { tags: ["split.manage-panes", "split.section-rules"] }, async () => {
  const { orbit, world } = await openSplit({ files: { ".split-explorer": "/Drafts" } });
  await world.finish(orbit.me.call(updatePane, { action: "create", name: { zh: "资料", en: "Reference" } }));
  const snapshot = (await world.finish(orbit.me.call(createSnapshot, { name: "solo" }))).out.snapshot;
  await world.finish(orbit.me.call(updateRules, { scope: "vault", patterns: [] }));
  await world.finish(orbit.me.call(restoreSnapshot, { snapshot }));
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: "Drafts/f.md" }))).out.section, "agent");
  assert.equal((await world.finish(orbit.me.call(listPanes, {}))).out.panes.length, 4);
});

test("granting the maintainer role publishes the local legacy file once", { tags: ["split.section-rules"] }, async () => {
  const { orbit, world, mem } = await openSplit({
    files: { ".split-explorer": "/Notes" }, workspace: { kind: "team", name: "T" }, maintainer: false,
  });
  assert.equal(orbit.me.get(vaultRules, "default"), undefined);
  mem.set(".split-explorer", "/Later");
  orbit.setRole("maintainer");
  await world.run(world.now + 300);
  const first = orbit.me.get(vaultRules, "default")!;
  assert.equal(first.legacy?.patterns[0]?.pattern, "/Notes");
  orbit.rightsChanged();
  await world.run(world.now + 300);
  assert.equal(orbit.me.get(vaultRules, "default")!.$.last.act, first.$.last.act);
  assert.deepEqual(orbit.problems.map(p => String(p.error)), []);
});

test("switches skip unchanged paths in a mixed selection rather than pinning them to the current section", { tags: ["split.move-section"] }, async () => {
  const { orbit, world } = await openSplit();
  const path = "Notes/plan.md", draft = "Drafts/idea.md";
  await assert.rejects(world.finish(orbit.me.call(switchSection, { paths: [path], section: "human" })), { code: "unchanged" });
  await world.finish(orbit.me.call(switchSection, { paths: [draft], section: "agent" }));
  await world.finish(orbit.me.call(switchSection, { paths: [path, draft], section: "human" }));
  await world.finish(orbit.me.call(switchSection, { paths: ["Notes"], section: "agent" }));
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path }))).out.section, "agent");
  assert.equal((await world.finish(orbit.me.call(inspectPath, { path: draft }))).out.section, "human");
});

test("folder actions alternate between showing and hiding each kind and change what the folder shows", { tags: ["split.logs-and-agent-notes", "split.pane-options"] }, async () => {
  const { orbit, world } = await openSplit();
  const path = "Notes/log.md";
  let ways: readonly AnyWay[] = [];
  orbit.me.items(waysPoint, items => { ways = items; });
  await world.finish(orbit.still());
  const offers: Offers = { orbit, dialogs: [], open: async () => {} }, about = { path: "Notes" };
  for (const [kind, label] of [["record", "logs"], ["audit", "agent-notes"]] as const) {
    await world.finish(orbit.me.call(markKind, { paths: [path], kind }));
    for (const visible of [true, false]) {
      const matches = linesOf(offers, ways, "folder", about, async () => {})
        .map(line => line.id).filter(id => id.endsWith("-" + label));
      const expected = "split.menu-" + (visible ? "show-" : "hide-") + label;
      assert.deepEqual(matches, [expected]);
      const go = ask(offers, ways.find(w => w.id === expected)!, about);
      assert.equal(typeof go, "function");
      if (typeof go === "function") await world.finish(go(undefined));
      assert.equal((await world.finish(orbit.me.call(inspectPath, { path }))).out.visible, visible);
    }
  }
});

test("undo follows each member of a selection across renames but does not treat the rename as a new choice", { tags: ["split.section-history"] }, async () => {
  const { world, orbit, emitFilesChanged } = await openSplit();
  const call = orbit.me.call;
  const inspect = async (path: string) => (await world.finish(call(inspectPath, { path }))).out.section;
  await world.finish(call(switchSection, { paths: ["Notes/plan.md", "Drafts/idea.md"], section: "agent" }));
  await world.finish(call(switchSection, { paths: ["Later.md"], section: "agent" }));
  for (const [from, to] of [["Notes", "Papers"], ["Papers", "More"]] as const) {
    emitFilesChanged({ moved: [{ from, to, folder: true, origin: { is: "other" } }], files: [] });
    await world.run(world.now + 300);
  }
  await world.finish(call(undoLastChange, {}));
  assert.equal(await inspect("Later.md"), "human");
  assert.equal(await inspect("More/plan.md"), "agent");
  await world.finish(call(undoLastChange, {}));
  for (const path of ["Notes/plan.md", "More/plan.md", "Drafts/idea.md"]) assert.equal(await inspect(path), "human");
});

test("retention dropping an interrupted snapshot does not block a later restore", { tags: ["split.section-history"] }, async () => {
  const world = new World(83), device = new Device(world, [splitMod]);
  let orbit = await device.open();
  let snapshot = (await world.finish(orbit.me.call(createSnapshot, { name: "lost" }))).out.snapshot;
  await world.finish(orbit.me.call(restoreStep, { snapshot, stage: "begin" }));
  for (let i = 0; i < 50; i++) {
    snapshot = (await world.finish(orbit.me.call(createSnapshot, { name: "keep-" + i }))).out.snapshot;
  }
  device.cut("killed");
  orbit = await device.open();
  assert.ok(![...orbit.me.all(deviceState)][0]?.pending);
  await world.finish(orbit.me.call(updatePane, { action: "hide", pane: "upper", scope: "device" }));
  await world.finish(orbit.me.call(restoreSnapshot, { snapshot }));
  assert.ok((await world.finish(orbit.me.call(listPanes, {}))).out.panes.some(p => p.pane.id === "upper"));
  await device.close();
});

test("both stores can snapshot and restore a selection of 2,600 notes", { tags: ["split.batch-actions", "split.section-history"] }, async () => {
  const { world, orbit } = await openSplit();
  const paths = Array.from({ length: 2600 }, (_, i) => "Notes/" + i + ".md");
  await world.finish(orbit.me.call(switchSection, { paths, section: "agent", scope: "vault" }));
  await world.finish(orbit.me.call(markKind, { paths, kind: "audit", scope: "device" }));
  const snapshot = (await world.finish(orbit.me.call(createSnapshot, { name: "many notes" }))).out.snapshot;
  const path = paths.at(-1)!;
  await world.finish(orbit.me.call(switchSection, { paths: [path], section: "human", scope: "vault" }));
  await world.finish(orbit.me.call(markKind, { paths: [path], kind: "ordinary", scope: "device" }));
  await world.finish(orbit.me.call(restoreSnapshot, { snapshot }));
  const { out } = await world.finish(orbit.me.call(inspectPath, { path }));
  assert.deepEqual([out.section, out.kind], ["agent", "audit"]);
});

test("each pane is sorted by itself, and without a pane or an order all of them follow Obsidian's list again", { tags: ["split.pane-options"] }, async () => {
  const { orbit, world } = await openSplit();
  const orders = () => [...orbit.me.all(deviceState)][0]?.sortOrder;
  await world.finish(orbit.me.call(setSort, { pane: "upper", order: "byModifiedTime" }));
  await world.finish(orbit.me.call(setSort, { pane: "agent", order: "alphabeticalReverse" }));
  assert.deepEqual(orders(), { upper: "byModifiedTime", agent: "alphabeticalReverse" });
  await world.finish(orbit.me.call(setSort, { pane: "upper" }));
  assert.deepEqual(orders(), { agent: "alphabeticalReverse" });
  assert.deepEqual((await world.finish(orbit.me.call(setSort, {}))).out.sorted, ["upper", "middle", "agent"]);
  assert.deepEqual(orders(), {});
});

test("expanding a pane that isn't in the file list says so instead of answering with nothing", { tags: ["split.pane-options"] }, async () => {
  const { orbit } = await openSplit();
  await assert.rejects(async () => { await orbit.me.call(expandAll, { pane: "middle", open: true }); }, { code: "missing" });
});
