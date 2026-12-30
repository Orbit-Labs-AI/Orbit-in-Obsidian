import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { App, TAbstractFile } from "obsidian";
import { members, type Member, type Members } from "../../../src/contracts/identity.ts";
import { createInPane, listHost, listPanes, revealFile, scopePane, settingMemberFolders, settingNewestFirst, splitHost, togglePane, toggleUnified, updatePane, type ListHost, type PaneId } from "../../../src/contracts/split.ts";
import { contract, files, give, implement, offer, Orbit } from "../../../src/kernel/index.ts";
import { newestFirst } from "../../../src/modules/split/newest.ts";
import { discoverMemberFolders, memberLoginFromFolderName } from "../../../src/modules/split/find.ts";
import { reorderPaneIds } from "../../../src/modules/split/view.ts";
import { openPanes, type OpenPane } from "../../../src/platform/services/explorer-parts.ts";
import { patchCoreReveal } from "../../../src/platform/services/explorer-reveal.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { Device, World } from "../../kit/world/world.ts";
import { makeHost, memoryFiles, openSplit, splitMod } from "./kit.ts";

describe("split finding, newest-first order, Iconic icons, one active mark, and pane manager reorder", () => {
  it("sorts date-prefixed files and folders newest first and returns the same array when already ordered", { tags: ["split.hidden-extensions-and-sort"] }, () => {
    const rows = [
      { path: "2026-12-27-dir", name: "2026-12-27-dir", folder: true },
      { path: "2026-12-29-dir", name: "2026-12-29-dir", folder: true },
      { path: "Alpha", name: "Alpha", folder: true },
      { path: "2026-12-28.md", name: "2026-12-28.md", folder: false },
      { path: "2026-12-29.md", name: "2026-12-29.md", folder: false },
      { path: "Notes.md", name: "Notes.md", folder: false },
    ];
    const sorted = newestFirst(rows);
    assert.deepEqual(sorted.map(r => r.name), [
      "2026-12-29-dir", "2026-12-27-dir", "Alpha",
      "2026-12-29.md", "2026-12-28.md", "Notes.md",
    ]);
    assert.equal(newestFirst(sorted), sorted);
  });

  it("reveals a file in a folded, differently scoped pane and uncovers collapsed Agent logs", { tags: ["split.reveal-in-pane"] }, async t => {
    const world = new World(910);
    const device = new Device(world, [splitMod], "alice");
    const { service } = memoryFiles({
      "Notes/plan.md": "# Plan",
      "Logs/2026-12-29.md": "---\ntypes: [log]\n---\n# Log",
    }, ["Notes", "Logs"]);
    const file = { path: "Logs/2026-12-29.md" } as TAbstractFile;
    const selected: string[] = [];
    const onScreen = openPanes();
    const leave = onScreen.join({ id: "upper", view: { tree: {}, fileItems: { [file.path]: { file } } },
      reveal: (item: TAbstractFile) => selected.push(item.path) } as unknown as OpenPane);
    t.after(leave);
    let explorerShown = 0;
    const host = makeHost({
      showExplorer: async () => { explorerShown += 1; return true; },
      noteMeta: path => path === "Logs/2026-12-29.md" ? { frontmatter: { types: ["log"] }, tags: ["#orbit/log"] } : null,
    });
    const ui = { stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal) } as Screens;
    const orbit: Orbit = await world.finish(Orbit.open(device.host(), [splitMod], {
      ...device.setup(),
      services: [offer(files, service), offer(splitHost, host), offer(listHost, onScreen.host), offer(screens, ui)],
    }));
    t.after(async () => { await world.finish(orbit.close()); });
    await world.finish(orbit.part("split").start());
    await world.finish(orbit.me.call(updatePane, { action: "update", pane: "upper", folders: [{ path: "Notes", icon: "book" }, { path: "Logs", icon: "folder" }] }));
    await world.finish(orbit.me.call(scopePane, { pane: "upper", folder: "Notes" }));
    await world.finish(orbit.me.call(togglePane, { pane: "upper", collapsed: true }));

    const reveal = () => onScreen.reveal(file, () => selected.push("native"));
    await world.finish(reveal());
    assert.equal(explorerShown, 1);
    assert.deepEqual(selected, [file.path]);
    const upper = (await world.finish(orbit.me.call(listPanes, {}))).out.panes.find(row => row.pane.id === "upper");
    assert.deepEqual([upper?.collapsed, upper?.activeScope], [false, "Logs"]);
    await world.finish(orbit.me.call(toggleUnified, { unified: true }));
    await world.finish(reveal());
    assert.deepEqual(selected, [file.path, "native"]);

    const missing = (await world.finish(orbit.me.call(revealFile, { path: "No/such.md" }))).out;
    assert.deepEqual(missing, { pane: null, why: "missing" });
    assert.equal(settingNewestFirst.normal, true);
    assert.deepEqual(settingMemberFolders.when, { workspace: "team" });
  });

  it("discovers current member folder by marker or (@login) suffix and unfolds own while folding others in team mode", async t => {
    assert.equal(memberLoginFromFolderName("Alice (@Alice)"), "alice");
    const { service } = memoryFiles({
      "团队/Alice (@alice)/readme.md": "# Alice",
      "团队/Bob/orbit-member-folder.json": JSON.stringify({ login: "@bob" }),
      "团队/Bob/readme.md": "# Bob",
    }, ["团队", "团队/Alice (@alice)", "团队/Bob"]);
    const found = await discoverMemberFolders(service, "alice");
    assert.deepEqual(found, { root: "团队", own: ["团队/Alice (@alice)"], others: ["团队/Bob"] });

    const world = new World(911);
    const device = new Device(world, [splitMod], "alice");
    const unfolded: { pane: string; folder: string; open: boolean }[] = [];
    const listSvc: ListHost = {
      watchReveal: () => () => {},
      select() {},
      unfold(pane, folder, open) { unfolded.push({ pane, folder, open }); },
    };
    const orbit = await world.finish(Orbit.open(device.host(), [splitMod], {
      ...device.setup(),
      workspace: { kind: "team", name: "Team" },
      services: [offer(files, service), offer(splitHost, makeHost()), offer(listHost, listSvc)],
    }));
    t.after(async () => { await world.finish(orbit.close()); });
    await world.finish(orbit.part("split").start());
    await world.finish(orbit.still());
    assert.deepEqual(Object.fromEntries(unfolded.map(({ pane, folder, open }) => [pane + " " + folder, open])),
      { "middle 团队/Bob": false, "middle 团队/Alice (@alice)": true }, "what stands in the end, however often the start applies it");
  });

  it("uses the signed-in member's assigned folder when native lists open late and when a note has no other destination", { tags: ["split.member-folders", "split.new-item-routing"] }, async t => {
    const mine = "Crew/Authors/A", other = "Crew/Authors/B";
    let assigned = mine;
    const people: Member[] = ["alice", "bob"].map(key => ({
      key, name: key, also: [], ids: [key], hue: 1, me: key === "alice", left: false, stands: "confirmed",
    }));
    const roster: Members = {
      list: () => people, groups: () => [], of: id => people.find(one => one.key === id) ?? null,
      folder: (id, which) => which !== "own" ? null : id === "alice" ? assigned : other,
    };
    const of = contract({ id: "directory", points: [members], gives: [give(members, { id: "directory.members", feature: members.feature, data: {} })] });
    const lists = openPanes();
    const { world, orbit, mem } = await openSplit({
      workspace: { kind: "team", name: "Crew" }, privacy: "guarded", confirmedFolder: "",
      files: { "Books/a.md": "", [mine + "/a.md"]: "", [other + "/b.md"]: "" },
      lists: lists.host, more: [{ of, load: async () => ({ default: implement(of, () => ({ gives: { "directory.members": roster } })) }) }],
    });
    t.after(async () => { await world.finish(orbit.close()); });
    await world.finish(orbit.part("directory").start());
    await world.finish(orbit.still());
    const folded = new Map<string, boolean>();
    const fileItems = Object.fromEntries([mine, other, "Crew", "Crew/Authors"].map(path => [path, { setCollapsed(value: boolean) { folded.set(path, value); } }]));
    const leave = lists.join({ id: "middle", view: { fileItems } } as unknown as OpenPane);
    t.after(leave);
    await world.finish(orbit.still());
    assert.deepEqual([folded.get(mine), folded.get(other), folded.get("Crew"), folded.get("Crew/Authors")], [false, true, false, false]);
    await world.finish(orbit.me.call(createInPane, { kind: "note", name: "Welcome" }));
    assert.ok(mem.map.has(mine + "/Welcome.md"));
    assigned = "Books";
    await world.finish(orbit.me.call(createInPane, { kind: "note", name: "Next" }));
    assert.ok(mem.map.has("Books/Next.md"));
  });

  it("keeps active mark only on the owning pane, routes core reveal, and syncs Iconic icons across panes", { tags: ["split.iconic-icons", "split.reveal-in-pane"] }, async () => {
    const fileA = { path: "Notes/a.md" } as TAbstractFile;
    const fileB = { path: "Agent/b.md" } as TAbstractFile;
    const opened: { pane: string; path: string | null }[] = [];
    const paints: { unloading: boolean; count: number }[] = [];
    let coreCalled = 0;
    const manager = {
      refreshIcons(_unloading?: boolean) {},
      refreshChildIcons(_items: unknown, els: HTMLElement[], unloading: boolean) {
        paints.push({ unloading, count: els.length });
      },
    };
    const iconic = { fileIconManager: manager, getFileItems: () => [] };
    const plugins = {
      enabled: true,
      getPlugin: (id: string) => id === "iconic" && plugins.enabled ? iconic : null,
      async enablePlugin(_id: string) { plugins.enabled = true; },
      async disablePlugin(_id: string) { plugins.enabled = false; },
    };
    const coreInst = { revealInFolder(_f: TAbstractFile) { coreCalled += 1; } };
    const app = {
      workspace: { getActiveFile: () => fileA },
      plugins,
      internalPlugins: { plugins: { "file-explorer": { instance: coreInst } } },
    } as unknown as App;

    const makeRow = () => ({ classList: { contains: (c: string) => c === "tree-item" } }) as unknown as HTMLElement;
    const makePane = (id: PaneId, owns: TAbstractFile): OpenPane => ({
      id,
      head: new EventTarget() as HTMLElement,
      body: Object.assign(new EventTarget(), { ownerDocument: { defaultView: null } }) as unknown as HTMLElement,
      hears: {},
      scope: () => null,
      lists: f => f.path === owns.path,
      reveal() {},
      view: {
        navFileContainerEl: { querySelector: () => ({ children: [makeRow()] }) },
        onFileOpen(file: TAbstractFile | null) { opened.push({ pane: id, path: file?.path ?? null }); },
      } as unknown as OpenPane["view"],
    });

    const onScreen = openPanes(app);
    const paneA = makePane("middle", fileA);
    const paneB = makePane("agent", fileB);
    const stopA = onScreen.join(paneA);
    const stopB = onScreen.join(paneB);
    assert.deepEqual(opened, [{ pane: "middle", path: "Notes/a.md" }, { pane: "agent", path: null }]);
    opened.length = 0;
    paneA.view.onFileOpen?.(fileB);
    paneB.view.onFileOpen?.(fileB);
    assert.deepEqual(opened, [{ pane: "middle", path: null }, { pane: "agent", path: "Agent/b.md" }]);
    const routed: string[] = [];
    const stopRoute = onScreen.host.watchReveal(async p => { routed.push(p); return true; });
    const stopCore = patchCoreReveal(app, onScreen);
    coreInst.revealInFolder(fileB);
    await Promise.resolve();
    assert.deepEqual(routed, ["Agent/b.md"]);
    assert.equal(coreCalled, 0);
    stopRoute();
    stopCore();

    assert.deepEqual(paints, [{ unloading: false, count: 1 }, { unloading: false, count: 1 }]);
    manager.refreshIcons(false);
    assert.equal(paints.length, 4);
    await plugins.disablePlugin("iconic");
    assert.equal(paints.at(-1)?.unloading, true);
    await plugins.enablePlugin("iconic");
    assert.deepEqual(paints.slice(-2), [{ unloading: false, count: 1 }, { unloading: false, count: 1 }]);
    stopA();
    stopB();
    const count = paints.length;
    manager.refreshIcons(false);
    assert.equal(paints.length, count);
  });

  it("reorders pane ids by drop spot without arrow buttons", { tags: ["split.manage-panes"] }, () => {
    assert.deepEqual(reorderPaneIds(["upper", "middle", "agent"], "agent", { at: "between", after: null, before: "upper" }), ["agent", "upper", "middle"]);
    assert.deepEqual(reorderPaneIds(["upper", "middle", "agent"], "upper", { at: "between", after: "middle", before: "agent" }), ["middle", "upper", "agent"]);
    assert.equal(reorderPaneIds(["upper", "middle", "agent"], "upper", { at: "onto", id: "middle" }), null);
  });
});
