import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { App, TAbstractFile } from "obsidian";
import { listHost, revealFile, scopePane, settingMemberFolders, settingNewestFirst, splitHost, togglePane, updatePane, type ListHost, type PaneId } from "../../../src/contracts/split.ts";
import { files, offer, Orbit } from "../../../src/kernel/index.ts";
import { newestFirst } from "../../../src/modules/split/newest.ts";
import { discoverMemberFolders, memberLoginFromFolderName } from "../../../src/modules/split/find.ts";
import { reorderPaneIds } from "../../../src/modules/split/view.ts";
import { iconicPart } from "../../../src/platform/services/explorer-icons.ts";
import { openPanes, type OpenPane } from "../../../src/platform/services/explorer-parts.ts";
import { oneActiveMark, patchCoreReveal } from "../../../src/platform/services/explorer-reveal.ts";
import { Device, World } from "../../kit/world/world.ts";
import { makeHost, memoryFiles, splitMod } from "./kit.ts";

describe("split finding, newest-first order, Iconic icons, one active mark, and pane manager reorder", {
  tags: ["split.reveal-in-pane", "split.member-folders", "split.iconic-icons", "split.hidden-extensions-and-sort", "split.manage-panes"],
}, () => {
  it("sorts date-prefixed files and folders newest first and returns the same array when already ordered", () => {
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

  it("reveals a file in a folded, differently scoped pane and uncovers collapsed Agent logs", async t => {
    const world = new World(910);
    const device = new Device(world, [splitMod], "alice");
    const { service } = memoryFiles({
      "Notes/plan.md": "# Plan",
      "Logs/2026-12-29.md": "---\ntypes: [log]\n---\n# Log",
    }, ["Notes", "Logs"]);
    const selected: { pane: string; paths: readonly string[] }[] = [];
    const routes: ((path: string) => Promise<boolean>)[] = [];
    const listSvc: ListHost = {
      watchReveal(route) { routes.push(route); return () => {}; },
      select(pane, paths) { selected.push({ pane, paths }); },
      unfold() {},
    };
    let explorerShown = 0;
    const host = makeHost({
      showExplorer: async () => { explorerShown += 1; return true; },
      noteMeta: path => path === "Logs/2026-12-29.md" ? { frontmatter: { types: ["log"] }, tags: ["#orbit/log"] } : null,
    });
    const orbit = await world.finish(Orbit.open(device.host(), [splitMod], {
      ...device.setup(),
      services: [offer(files, service), offer(splitHost, host), offer(listHost, listSvc)],
    }));
    t.after(async () => { await world.finish(orbit.close()); });
    await world.finish(orbit.part("split").start());
    await world.finish(orbit.me.call(updatePane, { action: "update", pane: "upper", folders: [{ path: "Notes", icon: "book" }, { path: "Logs", icon: "folder" }] }));
    await world.finish(orbit.me.call(scopePane, { pane: "upper", folder: "Notes" }));
    await world.finish(orbit.me.call(togglePane, { pane: "upper", collapsed: true }));

    const res = (await world.finish(orbit.me.call(revealFile, { path: "Logs/2026-12-29.md" }))).out;
    assert.deepEqual(res, { pane: "upper", why: null });
    assert.equal(explorerShown, 1);
    assert.deepEqual(selected, [{ pane: "upper", paths: ["Logs/2026-12-29.md"] }]);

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
    assert.deepEqual(unfolded, [
      { pane: "middle", folder: "团队/Bob", open: false },
      { pane: "middle", folder: "团队/Alice (@alice)", open: true },
    ]);
  });

  it("keeps active mark only on the owning pane, routes core reveal, and syncs Iconic icons across panes", async () => {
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
      head: {} as HTMLElement,
      body: {} as HTMLElement,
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
    const stopA = oneActiveMark(app)(paneA);
    const stopB = oneActiveMark(app)(paneB);
    assert.deepEqual(opened, [{ pane: "middle", path: "Notes/a.md" }, { pane: "agent", path: null }]);
    opened.length = 0;
    paneA.view.onFileOpen?.(fileB);
    paneB.view.onFileOpen?.(fileB);
    assert.deepEqual(opened, [{ pane: "middle", path: null }, { pane: "agent", path: "Agent/b.md" }]);
    stopA();
    stopB();

    const routed: string[] = [];
    const stopRoute = onScreen.host.watchReveal(async p => { routed.push(p); return true; });
    const stopCore = patchCoreReveal(app, onScreen);
    coreInst.revealInFolder(fileB);
    await Promise.resolve();
    assert.deepEqual(routed, ["Agent/b.md"]);
    assert.equal(coreCalled, 0);
    stopRoute();
    stopCore();

    const part = iconicPart(app);
    const end1 = part(paneA);
    const end2 = part(paneB);
    assert.equal(paints.length, 2);
    manager.refreshIcons(false);
    assert.equal(paints.length, 4);
    await plugins.disablePlugin("iconic");
    assert.equal(paints.at(-1)?.unloading, true);
    end1();
    end2();
  });

  it("reorders pane ids by drop spot without arrow buttons", () => {
    assert.deepEqual(reorderPaneIds(["upper", "middle", "agent"], "agent", { at: "between", after: null, before: "upper" }), ["agent", "upper", "middle"]);
    assert.deepEqual(reorderPaneIds(["upper", "middle", "agent"], "upper", { at: "between", after: "middle", before: "agent" }), ["middle", "upper", "agent"]);
    assert.equal(reorderPaneIds(["upper", "middle", "agent"], "upper", { at: "onto", id: "middle" }), null);
  });
});
