// Split explorer in the real Obsidian: node test/modules/split/obsidian.app.check.ts [ground|menus|looks|native|solo|solo-private|takeover|file-moves|team|scale|manager|hidden|mobile|legacy|strip|bar|expand|finger] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, openOrbitMenu, pastFirstPage, walk } from "../../e2e/hand.ts";

export const appParts = ["ground", "menus", "looks", "native", "solo", "solo-private", "takeover", "file-moves", "team", "scale", "manager", "hidden", "mobile", "legacy", "strip", "bar", "expand", "finger"] as const;
const { part: scenario, shots } = appCheckArgs(appParts);
const FOLDERS = { Stations: "map-pin", Species: "bird", Rings: "scan-barcode", Weather: "cloud-sun", Volunteers: "users", Reports: "folder", Photos: "folder", Maps: "folder" };
const longName = "Field recordings from the estuary — observations and equipment for the next survey.md";
const seedFiles: Record<string, string> = {
  ...scenario === "manager" && { "Notes/2026-12-30-brief.md": "# Later brief\n" },
  ...scenario === "menus" && { [longName]: "---\nworkspace: agent\n---\n# Field recordings\n" },
  ...scenario === "file-moves" && {
    "Desk/one.md": "[read](../Books/page.md) and `../Books/page.md`", "Books/page.md": "# Book",
    "Port/New/empty.md": "# Empty", "Index.md": "[one](Desk/one.md)",
  },
  ...["strip", "bar", "finger"].includes(scenario) && Object.fromEntries(Object.keys(FOLDERS).flatMap(name => ["autumn", "spring"].map(season => [`${name}/${name.toLowerCase()}-${season}.md`, "# " + name]))),
  ...scenario === "hidden" && { ".claude/notes.md": "# Guide", ".git/internal.md": "# Not a note" },
  ...scenario === "team" && { "Collaboration/team/guide.md": "# Guide" },
  ...(scenario === "team" || scenario === "solo-private") && { "Private/brief.md": "# Private" },
  "Notes/plan.md": "# Q4 Plan\n",
  "Notes/2026-12-28-brief.md": "# Brief\n",
  "Drafts/idea.md": "# Draft idea\n",
  ".split-explorer": "/Drafts/legacy-agent.md\n",
  "Drafts/legacy-agent.md": "# Legacy agent note\n",
};
const session = await openOrbitApp({ name: "split-" + scenario, deadlineMs: 90_000, seedFiles });
if (scenario === "scale" || scenario === "expand") {
  await Promise.all(Array.from({ length: 25 }, async (_, lane) => {
    for (let f = lane; f < 500; f += 25) {
      const dir = join(session.vault, "Group-" + String(f).padStart(3, "0"));
      await mkdir(dir, { recursive: true });
      for (let i = 0; i < 40; i++) await writeFile(join(dir, "note-" + i + ".md"), "# Note\n");
    }
  }));
}
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, scenario + "-"));
const closeMenus = async () => {
  for (let turn = 0; turn < 4 && await hand.run(() => Boolean(document.querySelector(".menu"))); turn++) {
    await hand.key("Escape", "Escape", 27);
    await new Promise(done => setTimeout(done, 100));
  }
};
const ready = async () => {
  await hand.until("Orbit kernel", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
  console.log("Obsidian", await hand.run(() => (window as any).require("electron").ipcRenderer.sendSync("version")));
};
const settle = () => hand.run(async () => {
  await new Promise(requestAnimationFrame);
  await Promise.allSettled(document.getAnimations().filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished));
});
const steps: [string, () => Promise<void>][] = [];
const step = (name: string, work: () => Promise<void>) => steps.push([name, work]);

const sidebar = async () => {
  try {
    await hand.until("3 panes inside Files", () => document.querySelectorAll('[data-type="file-explorer"] [data-orbit-pane]').length === 3);
  } catch (error) {
    console.log("Problems", await hand.run(() => {
      const app = (window as any).app, { orbit } = app.plugins.plugins.orbit.running;
      return [orbit.problems.map((p: any) => [p.where, p.error?.message]), app.workspace.layoutReady,
        document.querySelector('[data-type="file-explorer"]')?.querySelector(".orbit-split")?.outerHTML.slice(0, 500)];
    }));
    throw error;
  }
};
const turn = (on: boolean) => hand.run(async on => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  await orbit.me.call(orbit.named("runtime.switch-module"), { module: "split", on, for: "device" }, { press: orbit.press() });
  await orbit.still();
}, on);
const ordinary = () => hand.until("only the native Files list", () =>
  !document.querySelector(".orbit-split") && document.querySelectorAll(".nav-files-container").length === 1 &&
  document.querySelector(".nav-files-container .nav-folder-title[data-path=Notes]"));
const setting = (set: Record<string, unknown>) => hand.run(async set => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  await orbit.me.call(orbit.named("config.update"), { set, for: "device" });
  await orbit.still();
}, set);

const names = (pane: string) => hand.run(pane => [...document.querySelectorAll<HTMLElement>(`[data-orbit-pane="${pane}"] .tree-item-self`)]
  .filter(row => row.getClientRects().length).map(row => row.dataset.path!), pane);
const lists = (what: string, pane: string, wanted: readonly string[]) => hand.until(what, (pane, wanted) =>
  [...document.querySelectorAll<HTMLElement>(`[data-orbit-pane="${pane}"] .tree-item-self`)].filter(row => row.getClientRects().length).map(row => row.dataset.path).join() === wanted, pane, wanted.join());
const icon = (folder: string) => `#orbit-split-head-middle [data-choice="${folder}"]`;
const options = async (pane: string, ...words: string[]) => {
  await hand.clickOn(`#orbit-split-head-${pane} .orbit-unfolding-action`);
  for (const line of words) await hand.press(line, line);
  while (await hand.run(() => !!document.querySelector(".orbit-menu"))) { await hand.key("Escape", "Escape", 27); await settle(); }
};
const withIcons = () => hand.run(async folders => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  await orbit.me.call(orbit.named("split.update-pane"), { action: "update", pane: "middle", folders });
  await orbit.still();
}, Object.entries(FOLDERS).map(([path, icon]) => ({ path, icon })));
const phone = async (width: number, height: number) => {
  const size = () => session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
  if (!await hand.run(() => (window as any).app.isMobile)) {
    await size();
    await session.host.cdp!.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
    await hand.run(() => { setTimeout(() => (window as any).app.emulateMobile(true), 0); });
    await new Promise(done => setTimeout(done, 2500));
    await hand.until("mobile Files is ready", () => (window as any).app?.isMobile && (window as any).app.workspace.layoutReady);
    await ready();
    await pastFirstPage(hand);
    if (await hand.run(() => document.body.innerText.includes("Keep as copy"))) await hand.press("keep isolated profile", "Keep as copy");
  }
  await hand.run(() => (window as any).app.workspace.leftSplit.collapse());
  await settle();
  await size();
  await hand.until("new viewport", width => screen.width === width, width);
  await new Promise(done => setTimeout(done, 600));
  await hand.run(async () => {
    const { workspace } = (window as any).app;
    await workspace.revealLeaf(workspace.getLeavesOfType("file-explorer")[0]);
    if (workspace.leftSplit.collapsed) workspace.leftSplit.expand();
  });
  await sidebar();
  await settle();
  await hand.until("Files visible after resizing", () => { const r = document.querySelector(".orbit-split")?.getBoundingClientRect(); return r && r.width > 0 && r.left >= -1; });
};
if (scenario === "solo-private") {
  step("a solo vault keeps both choices inside Private across a rename and restart", async () => {
    await sidebar();
    const paths = ["Private/brief.md", "Private/plan.md"];
    const keepsBoth = () => hand.until("both files in the Agent section and no mark at the old path", async paths => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const sections = await Promise.all([...paths, "Notes/plan.md"].map(async path =>
        (await orbit.me.call(orbit.named("split.inspect-path"), { path })).out.section));
      return sections.join() === "agent,agent,human";
    }, paths);
    const mode = await hand.run(async () => {
      const app = (window as any).app, { orbit } = app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("split.switch-section"), { paths: ["Private/brief.md", "Notes/plan.md"], section: "agent" });
      await app.fileManager.renameFile(app.vault.getFileByPath("Notes/plan.md"), "Private/plan.md");
      return orbit.me.workspace.kind;
    });
    assert.equal(mode, "solo");
    await keepsBoth();
    await session.relaunch();
    await ready();
    await sidebar();
    await keepsBoth();
    await hand.run(() => {
      const item = document.querySelector<HTMLElement>('[data-orbit-pane="agent"] [data-path="Private"]');
      if (item?.parentElement?.classList.contains("is-collapsed")) item.click();
    });
    await settle();
    await hand.picture("restart");
  });
} else if (scenario === "file-moves") {
  step("move a linked note without a question; reverse links without replacing newer words", async () => {
    await sidebar();
    await hand.until("the source and its backlink are indexed", () => {
      const meta = (window as any).app.metadataCache.resolvedLinks;
      return meta["Index.md"]?.["Desk/one.md"] && meta["Desk/one.md"]?.["Books/page.md"];
    });
    const action = async (id: string, input: object) => hand.run(async (id, input) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const { out } = await orbit.me.call(orbit.named(id), input, { press: orbit.press() });
      await orbit.still();
      return out;
    }, id, input);
    const read = (path: string) => hand.run(async path => {
      const { vault } = (window as any).app, file = vault.getFileByPath(path);
      return file ? vault.read(file) : null;
    }, path);
    const result = await action("split.move", { paths: ["Desk/one.md"], into: "Port/New", section: "agent" });
    assert.deepEqual(result.moved, [{ from: "Desk/one.md", to: "Port/New/one.md" }]);
    assert.equal(await read("Desk/one.md"), null);
    assert.equal(await read("Port/New/one.md"), "[read](../../Books/page.md) and `../Books/page.md`");
    assert.equal(await read("Index.md"), "[one](Port/New/one.md)");
    assert.equal(result.repaired, 2);
    assert.equal((await action("split.inspect-path", { path: "Port/New/one.md" })).section, "agent");
    await hand.run(async () => {
      const app = (window as any).app;
      await app.workspace.getLeaf().openFile(app.vault.getFileByPath("Port/New/one.md"));
      await app.vault.modify(app.vault.getFileByPath("Index.md"), "[one](Books/page.md) updated");
    });
    await settle();
    await hand.picture("moved");
    await action("split.undo-move", { move: result.move });
    assert.equal(await read("Desk/one.md"), "[read](../Books/page.md) and `../Books/page.md`");
    assert.equal(await read("Index.md"), "[one](Books/page.md) updated");
    assert.equal((await action("split.inspect-path", { path: "Desk/one.md" })).section, "human");
    const copies = await action("split.copy", { paths: ["Desk/one.md"], into: "Desk" });
    assert.deepEqual(copies.copied, [{ from: "Desk/one.md", to: "Desk/one 1.md" }]);
    assert.equal(await read("Desk/one 1.md"), await read("Desk/one.md"));
    await settle();
    await hand.picture("undone");
    await action("split.scope-pane", { pane: "middle", folder: "Desk" });
    const handled = await hand.run(() => {
      const pane = document.querySelector('[data-orbit-pane="middle"]')!;
      const data = new DataTransfer();
      data.setData("obsidian/files", JSON.stringify({ paths: ["Desk/one.md"], operation: "copy" }));
      return !pane.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
    });
    assert.ok(handled);
    await hand.until("copy from clipboard with a second distinct name", () => !!(window as any).app.vault.getFileByPath("Desk/one 2.md"));
    assert.equal(await read("Desk/one 2.md"), await read("Desk/one.md"));
    await settle();
    await hand.picture("pasted");
  });
} else if (scenario === "takeover") {
  step("take over folders, folds and a named device snapshot once without changing old files", async () => {
    await sidebar();
    const state = await hand.run(async () => {
      const app = (window as any).app, { vault } = app;
      const { orbit } = app.plugins.plugins.orbit.running;
      const old = vault.configDir + "/plugins/orbit-split-explorer";
      await vault.adapter.mkdir(old);
      await vault.adapter.write(old + "/data.json", JSON.stringify({ switcher: "Notes = book\n\nDrafts = pencil" }));
      app.saveLocalStorage("split-explorer-sections", { v: 1, folded: ["middle"], sizes: { upper: 50, middle: 30, agent: 20 } });
      app.saveLocalStorage("split-explorer-scope", { upper: "Notes" });
      await vault.adapter.mkdir(".split-explorer-history");
      const file = ".split-explorer-history/2026-12-cafe1234.jsonl";
      const original = JSON.stringify({ v: 1, id: "draft-cafe1234-1", device: "cafe1234", type: "snapshot", name: "Before review",
        time: "2026-12-25T10:00:00.000Z", state: { vault: null, device: ["/Notes/plan.md"], properties: {} } }) + "\n";
      await vault.adapter.write(file, original);
      const result = (await orbit.me.call(orbit.named("split.take-over"), {}, { press: orbit.press() })).out;
      const panes = (await orbit.me.call(orbit.named("split.list-panes"), {})).out.panes;
      const upper = panes.find((r: any) => r.pane.id === "upper"), middle = panes.find((r: any) => r.pane.id === "middle");
      await orbit.still();
      return { result, scope: upper.activeScope, icons: upper.pane.folders, folded: middle.collapsed, unchanged: await vault.adapter.read(file) === original };
    });
    assert.deepEqual(state.result.left, []);
    assert.deepEqual(state.icons, [{ path: "Notes", icon: "book" }]);
    assert.equal(state.scope, "Notes");
    assert.equal(state.folded, true);
    assert.ok(state.unchanged);
    await hand.run(() => (window as any).app.saveLocalStorage("split-explorer-scope", { upper: "Drafts" }));
    await session.relaunch();
    await ready();
    await sidebar();
    const kept = await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const again = (await orbit.me.call(orbit.named("split.take-over"), {}, { press: orbit.press() })).out;
      const panes = (await orbit.me.call(orbit.named("split.list-panes"), {})).out.panes;
      const rows = (await orbit.me.call(orbit.named("split.list-history"), {})).out.entries;
      return { again, scope: panes.find((r: any) => r.pane.id === "upper").activeScope, names: rows.map((r: any) => r.summary) };
    });
    assert.equal(state.result.taken, 3);
    assert.deepEqual(kept, { again: state.result, scope: "Notes", names: ["Before review"] });
    await settle();
    await hand.picture("restored");
    await hand.run(() => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      void orbit.me.call(orbit.named("split.open-history"), {});
    });
    await hand.until("snapshot in section history", () => document.querySelector(".orbit-dialog")?.textContent?.includes("Before review"));
    await settle();
    await hand.picture("history");
  });
} else if (scenario === "legacy") {
  step("the old Agent and middle tabs lead to native Files without destroying their saved state", async () => {
    for (const pane of ["agent", "middle"]) {
      await hand.run(async pane => {
        const app = (window as any).app, leaf = app.workspace.getLeftLeaf(true);
        await leaf.setViewState({ type: "split-explorer-" + pane, active: true, state: { splitPane: pane, sortOrder: "alphabeticalReverse" } });
        await app.workspace.revealLeaf(leaf);
        (window as any).oldTab = leaf;
      }, pane);
      await hand.press("old " + pane + " tab", "Open Files");
      await sidebar();
      await hand.until("Files is visible", () => document.querySelector(".orbit-split")?.clientHeight);
      const old = await hand.run(() => (window as any).oldTab.getViewState());
      assert.equal(old.type, "split-explorer-" + pane);
      const state = old.state;
      assert.equal(state.splitPane, pane);
      assert.equal(state.sortOrder, "alphabeticalReverse");
    }
  });
} else if (scenario === "mobile") {
  step("Obsidian mobile: Files remains usable on phone and tablet in both orientations", async () => {
    for (const [width, height] of [[390, 844], [820, 1180], [1180, 820], [620, 820]] as const) {
      await phone(width, height);
      const fit = await hand.run(() => {
        const list = document.querySelector<HTMLElement>(".orbit-split")!;
        const drawer = list.closest<HTMLElement>(".workspace-drawer, .workspace-leaf-content") ?? list.parentElement!;
        const box = list.getBoundingClientRect(), room = drawer.getBoundingClientRect();
        const targets = [...list.querySelectorAll(".orbit-split-head:not([hidden]) button")].map(button => button.getBoundingClientRect());
        return { left: box.left, width: box.width, right: box.right, drawerLeft: room.left, drawerWidth: room.width, drawerRight: room.right, height: box.height,
          button: Math.min(...targets.flatMap(({ width, height }) => [width, height])), overflow: list.scrollWidth - list.clientWidth };
      });
      console.log("Mobile", width, fit);
      await hand.picture(String(width));
      assert.ok(fit.left >= -1 && fit.left >= fit.drawerLeft - 1 && fit.width > 0 && fit.width >= fit.drawerWidth - 2 && fit.right <= fit.drawerRight + 1 && fit.right <= width + 1 && fit.overflow <= 2 && fit.button >= 44);
    }
    await hand.clickOn("#orbit-split-head-middle button");
    await hand.until("only Files folded", () => document.querySelector('[data-orbit-pane="middle"][data-folded]') &&
      document.querySelectorAll("[data-orbit-pane][data-folded]").length === 1);
  });
} else if (scenario === "strip") {
  const all = ["Drafts", "Maps", "Notes", "Photos", "Reports", "Rings", "Species", "Stations", "Volunteers", "Weather"], species = ["Species/species-autumn.md", "Species/species-spring.md"];
  step("a click on a folder above the pane lists only its files, and another click all of them", async () => {
    await sidebar();
    const letters = () => hand.run(() => {
      const one = document.querySelector<HTMLElement>("#orbit-split-head-middle .orbit-icon-row-letters")!;
      return [getComputedStyle(one).opacity, one.getBoundingClientRect().left];
    });
    await hand.until("the first initials", () => document.querySelector("#orbit-split-head-middle .orbit-icon-row-letters"));
    const [opacity, left] = await letters();
    assert.equal(opacity, "0");
    await hand.run(() => { document.querySelector<HTMLElement>("#orbit-split-head-middle button")!.focus(); });
    assert.deepEqual(await letters(), ["1", left]);
    await withIcons();
    await lists("all folders", "middle", all);
    const agent = await names("agent");
    await hand.clickOn(icon("Species"));
    await lists("only Species", "middle", species);
    assert.deepEqual(await names("agent"), agent);
    await settle();
    await hand.picture("scoped");
    await hand.clickOn(icon("Species"));
    await lists("all folders again", "middle", all);
    await hand.picture("all");
  });
  step("a pane is sorted by itself, and Obsidian's own button sorts every pane", async () => {
    const bar = (order: string) => hand.run(order => (window as any).app.workspace.getLeavesOfType("file-explorer")[0].view.setSortOrder(order), order);
    const pinned = (folders: readonly { path: string; icon: string }[]) => hand.run(async folders => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("split.update-pane"), { action: "update", pane: "upper", folders });
      await orbit.still();
    }, folders);
    const rings = ["Rings", "Rings/rings-autumn.md", "Rings/rings-spring.md"], back = [rings[0]!, rings[2]!, rings[1]!];
    await pinned([{ path: "Rings", icon: "scan-barcode" }]);
    await lists("Rings is pinned", "upper", ["Rings"]);
    await options("upper", "Expand all");
    await lists("Rings is open", "upper", rings);
    await hand.clickOn(icon("Species"));
    await options("middle", "Sort by", "File name (Z to A)");
    await lists("the pane from Z to A", "middle", [...species].reverse());
    assert.deepEqual(await names("upper"), rings);
    await bar("alphabetical");
    await lists("the pane like the whole list", "middle", species);
    await bar("alphabeticalReverse");
    await lists("the other pane follows too", "upper", back);
    await lists("and this one", "middle", [...species].reverse());
    await bar("alphabetical");
    await pinned([]);
    await lists("Species as before", "middle", species);
  });
  step("after a restart the pane shows the same folder in the same order", async () => {
    await options("middle", "Sort by", "File name (Z to A)");
    await lists("Species from Z to A", "middle", [...species].reverse());
    await session.relaunch();
    await ready();
    await sidebar();
    await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.still());
    await settle();
    await lists("as it was left", "middle", [...species].reverse());
    await hand.clickOn(icon("Species"));
    await lists("all folders", "middle", all);
  });
} else if (scenario === "bar") {
  step("the open note is found in the pane that holds it, and Obsidian's own bar folds and filters all panes", async () => {
    await sidebar();
    await options("middle", "Auto-reveal current file");
    const open = (path: string) => hand.run(async path => {
      const { app } = window as any;
      await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(path));
    }, path);
    await open("Rings/rings-spring.md");
    await hand.until("Rings opens in the middle pane", () => document.querySelector('[data-orbit-pane="middle"] .is-active[data-path="Rings/rings-spring.md"]'));
    await open("Drafts/legacy-agent.md");
    await hand.until("Drafts opens in the Agent pane", () => document.querySelector('[data-orbit-pane="agent"] .is-active[data-path="Drafts/legacy-agent.md"]'));
    assert.equal((await names("middle")).includes("Drafts/idea.md"), false);
    const bar = (run: string) => hand.run(run => {
      const { view } = (window as any).app.workspace.getLeavesOfType("file-explorer")[0];
      if (run === "follow") view.onToggleAutoReveal(); else if (run === "fold") view.tree.toggleCollapseAll(); else view.onSearchChanged(run);
    }, run);
    const folded = (await names("agent")).filter(path => !path.includes("/"));
    await bar("follow");
    await bar("fold");
    await lists("the Agent pane is folded too", "agent", folded);
    await bar("legacy");
    await lists("the filter reaches the Agent pane", "agent", ["Drafts"]);
    await bar("");
    await lists("and leaves it again", "agent", folded);
  });
} else if (scenario === "expand") {
  step("Expand all with 20,000 files goes on in parts: the list scrolls while it opens", async () => {
    await sidebar();
    await settle();
    await hand.run(() => {
      const w = window as any, begun = performance.now(), state = w.frames20k = { gaps: [] as number[], during: 0, took: 0, at: begun };
      const list = document.querySelector<HTMLElement>('[data-orbit-pane="middle"]')!;
      const tick = () => {
        const now = performance.now();
        state.gaps.push(now - state.at);
        state.at = now;
        const before = list.scrollTop;
        if (list.querySelector(".nav-file-title")) list.scrollTop += 400;
        if (list.scrollTop > before) state.during++;
        if (now - begun < 1500) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      const { orbit } = w.app.plugins.plugins.orbit.running;
      w.expanding = orbit.me.call(orbit.named("split.expand-all"), { pane: "middle", open: true }).then((answer: any) => { state.took = performance.now() - begun; return answer.out.folders; });
    });
    const folders = await hand.run(() => (window as any).expanding);
    await new Promise(done => setTimeout(done, 1600));
    const { gaps, during, took } = await hand.run(() => (window as any).frames20k);
    const sorted = [...gaps].sort((a: number, b: number) => a - b);
    console.log("Expanded", folders, "in", took, "frames", gaps.length, "scrolled during", during, "median", sorted[gaps.length >> 1], "longest", sorted.at(-1));
    const row = await hand.run(() => ({ rows: document.querySelectorAll('[data-orbit-pane="middle"] .tree-item-self').length,
      icons: document.querySelectorAll("#orbit-split-head-middle [data-choice]").length, more: document.querySelector("#orbit-split-head-middle .orbit-icon-row-more")?.textContent }));
    console.log("Mounted", row);
    await hand.picture("open");
    assert.ok(folders >= 500, String(folders));
    assert.ok(during > gaps.length / 2, "the list stood still");
    assert.ok(sorted.at(-1)! < 100, "a frame took " + sorted.at(-1));
    assert.ok(row.icons <= 40 && row.rows < 400);
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("split.expand-all"), { pane: "middle", open: false });
    });
    await hand.until("all folded again", () => !document.querySelector('[data-orbit-pane="middle"] .nav-file-title[data-path^="Group"]'));
  });
} else if (scenario === "finger") {
  step("by finger: Pane options lists all folders by name and a second press restores the list", async () => {
    for (const [width, height] of [[390, 844], [820, 1180]] as const) {
      await phone(width, height);
      if (width === 390) await withIcons();
      await settle();
      const sizes = await hand.run(() => [...document.querySelectorAll("#orbit-split-head-middle button")].map(button => {
        const { width, height } = button.getBoundingClientRect();
        return [Math.round(width), Math.round(height)];
      }));
      assert.equal(sizes.length, 2);
      assert.ok(sizes.every(([w, h]) => w! >= 44 && h! >= 44), JSON.stringify(sizes));
      await hand.picture(String(width));
      await hand.clickOn("#orbit-split-head-middle .orbit-unfolding-action");
      await hand.press("Show one folder", "Show one folder");
      await hand.until("all folders by name", () => document.querySelector('.orbit-menu [data-line="Stations"]'));
      await hand.picture(width + "-more");
      const folders = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-menu [data-line]")].map(line => line.dataset.line!));
      for (const name of Object.keys(FOLDERS)) assert.ok(folders.includes(name), folders.join());
      await hand.press("Stations", "Stations");
      await lists("only Stations", "middle", ["Stations/stations-autumn.md", "Stations/stations-spring.md"]);
      assert.equal(await hand.run(() => (window as any).app.workspace.leftSplit.collapsed), false);
      await settle();
      await hand.picture(width + "-chosen");
      await options("middle", "Show one folder", "Stations");
      await hand.until("all again", () => document.querySelector('[data-orbit-pane="middle"] [data-path="Weather"]'));
    }
  });
} else if (scenario === "hidden") {
  step("the record folder stays out until its switch is turned on, then shows and hides at once", async () => {
    await sidebar();
    await hand.until("record folder exists", () => !!(window as any).app.vault.getAbstractFileByPath("Orbit-Ob"));
    assert.equal(await hand.run(() => !!document.querySelector('[data-orbit-pane] [data-path="Orbit-Ob"]')), false);
    await setting({ "split.show-records": true });
    await hand.until("record folder shown", () => document.querySelector('[data-orbit-pane="agent"] [data-path="Orbit-Ob"]'));
    await setting({ "split.show-records": false });
    await hand.until("record folder hidden again", () => !document.querySelector('[data-orbit-pane] [data-path="Orbit-Ob"]'));
  });
  step("opt-in dot folders are native, protected folders stay out, and switching off forgets only the listing", async () => {
    await sidebar();
    const has = (path: string) => hand.run(path => !!(window as any).app.vault.getAbstractFileByPath(path), path);
    assert.equal(await has(".claude/notes.md"), false);
    await setting({ "split.show-hidden": true });
    await hand.until("dot folder in Agent", () => document.querySelector('[data-orbit-pane="agent"] [data-path=".claude"]'));
    await hand.clickOn('[data-orbit-pane="agent"] .nav-folder-title[data-path=".claude"]');
    await hand.until("dot child in Agent", () => document.querySelector('[data-orbit-pane="agent"] [data-path=".claude/notes.md"]'));
    assert.equal(await has(".split-explorer"), false);
    assert.equal(await has(".obsidian"), false);
    assert.equal(await has(".git/internal.md"), false);
    await turn(false);
    await hand.until("dot folder left the index", () => !(window as any).app.vault.getAbstractFileByPath(".claude"));
    assert.equal(await readFile(join(session.vault, ".claude/notes.md"), "utf8"), "# Guide");
  });
} else if (scenario === "manager") {
  const belongs = (name: string) => hand.until(name + " owns Notes", name => {
    const body = document.querySelector('[data-orbit-pane] .nav-folder-title[data-path="Notes"]')?.closest("[data-orbit-pane]");
    return body?.previousElementSibling?.textContent?.includes(name);
  }, name);
  const editName = async (name: string) => {
    const field = ".orbit-dialog .orbit-plain-field-input, .orbit-popover .orbit-plain-field-input";
    await hand.until("name field", sel => document.querySelector(sel), field);
    await hand.run(sel => { const el = document.querySelector<HTMLInputElement>(sel)!; el.focus(); el.select(); }, field);
    await hand.type(name);
  };
  step("dates in the original Files pane start newest first even inside a folder with no section overrides", async () => {
    await sidebar();
    await hand.clickOn('[data-orbit-pane="middle"] .nav-folder-title[data-path="Notes"]');
    await hand.until("both dated notes are shown", () =>
      [...document.querySelectorAll('[data-orbit-pane="middle"] [data-path^="Notes/2026-"]')].filter(row => row.getClientRects().length).length === 2);
    const dates = (scope: string) => hand.run(selector => [...document.querySelectorAll<HTMLElement>(selector)]
      .filter(row => row.getClientRects().length).map(row => row.dataset.path), scope + ' .nav-file-title[data-path^="Notes/2026-"]');
    const ascending = ["Notes/2026-12-28-brief.md", "Notes/2026-12-30-brief.md"];
    assert.deepEqual(await dates('[data-orbit-pane="middle"]'), [...ascending].reverse());
    await turn(false);
    await ordinary();
    assert.deepEqual(await dates(".nav-files-container"), ascending);
    await turn(true);
    await sidebar();
    await hand.clickOn('[data-orbit-pane="middle"] .nav-folder-title[data-path="Notes"]');
  });
  step("assign a folder to a new pane, rename it, move it up and hide it", async () => {
    await sidebar();
    await options("middle", "Manage panes");
    await hand.press("create", "Add pane");
    await editName("Reading");
    await hand.clickOn('.orbit-dialog button[role="combobox"]');
    await hand.press("folder", "Notes");
    await hand.key("Escape", "Escape", 27);
    await hand.picture("editor");
    await hand.press("save", "Save");
    await belongs("Reading");
    await hand.press("rename", "Reading");
    await editName("Reference");
    await hand.press("save", "Save");
    await belongs("Reference");
    await hand.picture("list");
    await hand.run(() => { [...document.querySelectorAll<HTMLElement>('.orbit-dialog [role="row"]')].find(r => r.innerText.includes("Reference"))!.focus(); });
    await hand.key("ArrowUp", "ArrowUp", 38, 1);
    await hand.until("Reference above Agent", () =>
      document.querySelectorAll<HTMLElement>(".orbit-split-head")[2]?.innerText?.includes("Reference"));
    await hand.press("hide", "Hide on this device", "left", 2);
    await belongs("Files");
    await hand.key("Escape", "Escape", 27);
    await hand.until("closed", () => !document.querySelector(".orbit-dialog"));
  });
  step("the pane menu collapses its native folders", async () => {
    await hand.clickOn('[data-orbit-pane="middle"] .nav-folder-title[data-path="Notes"]');
    await hand.until("Notes opened", () => document.querySelector('[data-path="Notes/plan.md"]')?.getClientRects().length);
    await options("middle", "Collapse all");
    await hand.until("Notes closed", () => !document.querySelector('[data-path="Notes/plan.md"]')?.getClientRects().length);
  });
} else if (scenario === "solo" || scenario === "team") {
  for (const language of ["en", "zh"]) step(scenario + ": " + language + " sidebar fits in both themes", async () => {
    if (language === "zh") {
      await hand.run(() => localStorage.setItem("language", "zh"));
      await session.relaunch();
      await ready();
    }
    await sidebar();
    const team = await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.workspace.kind);
    assert.equal(team, scenario);
    if (scenario === "team") {
      const state = await hand.run(async language => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        const path = "Private/brief.md";
        const op = language === "en" ? "split.switch-section" : "split.mark-kind";
        const choice = language === "en" ? { section: "agent" } : { kind: "audit" };
        await orbit.me.call(orbit.named(op), { paths: [path], scope: "vault", ...choice });
        const inspected = (await orbit.me.call(orbit.named("split.inspect-path"), { path })).out;
        const sharedCount = [...orbit.me.all(orbit.part("split").of.collections.find((c: { id: string }) => c.id === "split.places")!)].length;
        return { section: inspected.section, kind: inspected.kind, sharedCount };
      }, language);
      if (language === "en") assert.equal(state.section, "agent");
      else assert.equal(state.kind, "audit");
      assert.equal(state.sharedCount, 0);
      await hand.picture(language + "-device-only");
    } else {
      await hand.run(async () => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        await orbit.me.call(orbit.named("split.update-pane"), { action: "update", pane: "upper", folders: [{ path: "Notes", icon: "folder" }] });
      });
      await hand.until("Notes moved into Pinned", () => document.querySelector('[data-orbit-pane="upper"] [data-path="Notes"]'));
    }
    for (const dark of [false, true]) {
      await hand.run(dark => (window as any).app.changeTheme(dark ? "obsidian" : "moonstone"), dark);
      for (const width of [1100, 760, 360]) {
        await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 820, deviceScaleFactor: 1, mobile: width === 360 });
        await hand.run(width => {
          const split = (window as any).app.workspace.leftSplit;
          split.expand();
          const dock = document.querySelector<HTMLElement>(".workspace-split.mod-left-split")!;
          dock.style.width = (width === 760 ? 180 : 250) + "px";
        }, width);
        await settle();
        const fit = await hand.run(() => {
          const area = document.querySelector<HTMLElement>(".orbit-split")!;
          const box = area.getBoundingClientRect();
          return { width: box.width, left: box.left, right: box.right, extra: area.scrollWidth - area.clientWidth, text: area.innerText.slice(0, 180) };
        });
        console.log({ viewport: width, ...fit });
        await hand.picture(language + "-" + (dark ? "dark" : "light") + "-" + width);
        assert.ok(fit.width > 0 && (width !== 760 || fit.width <= 200) && fit.left >= -1 && fit.right <= width + 1 && fit.extra <= 2);
        if (scenario === "solo") assert.doesNotMatch(fit.text, /Team|member|团队|成员/);
      }
    }
  });
} else if (scenario === "scale") {
  step("20,000 files stay virtual and a scrolled open folder follows an outside change", async () => {
    await sidebar();
    const native = () => hand.run(() => {
      const a = (window as any).app, v = a.workspace.getLeavesOfType("file-explorer")[0].view;
      const times = Array.from({ length: 40 }, () => {
        const start = performance.now();
        v.getSortedFolderItems(a.vault.getRoot());
        return performance.now() - start;
      }).sort((a, b) => a - b);
      return { median: times[20], rows: document.querySelectorAll(".nav-files-container .tree-item-self").length };
    });
    const on = await native();
    console.log({ on });
    assert.ok(on.rows < 120, String(on.rows));
    await hand.run(() => {
      const el = document.querySelector<HTMLElement>('[data-orbit-pane="middle"]')!;
      el.scrollTop = Math.floor(el.scrollHeight * .6);
    });
    await settle();
    const focus = await hand.run(() => {
      const el = document.querySelector<HTMLElement>('[data-orbit-pane="middle"]')!;
      const top = el.getBoundingClientRect().top;
      const row = [...el.querySelectorAll<HTMLElement>(".nav-folder-title")].find(el => el.getBoundingClientRect().top >= top + 10)!;
      row.click();
      return row.dataset.path!;
    });
    await hand.until("scrolled folder opens", p => document.querySelector(`[data-path="${p}/note-0.md"]`), focus);
    await hand.run(() => {
      const w = window as any, view = w.app.workspace.getLeavesOfType("file-explorer")[0].view;
      const seen: string[] = [], sort = view.getSortedFolderItems;
      view.getSortedFolderItems = function(folder: any) {
        seen.push(folder.path);
        return sort.call(this, folder);
      };
      w.takeSorts = () => { view.getSortedFolderItems = sort; return seen; };
    });
    const path = focus + "/aaa.md";
    await writeFile(join(session.vault, path), "# Changed");
    await hand.until("new row remains in the scrolled folder", p => {
      const el = document.querySelector<HTMLElement>('[data-orbit-pane="middle"]')!;
      return el.scrollTop > 100 && el.querySelector(`[data-path="${p}"]`);
    }, path);
    await hand.picture("outside");
    await settle();
    const sorts = await hand.run(() => (window as any).takeSorts()) as string[];
    console.log("Folders listed for one file", sorts.length, [...new Set(sorts)].slice(0, 10));
    await turn(false);
    await settle();
    const off = await native();
    console.log({ off });
    assert.ok(on.median! <= off.median! + 0.3, "root listing regression");
    await hand.run(() => {
      const w = window as any, app = w.app;
      w.slices = [];
      const main = app.workspace.getLeavesOfType("file-explorer")[0].view, sort = main.sort;
      main.sort = function() {
        const start = performance.now();
        try { return sort.call(main); }
        finally { w.slices.push(["original", "sort", performance.now() - start]); }
      };
      const reg = app.viewRegistry, create = reg.getViewCreatorByType;
      reg.getViewCreatorByType = function(type: string) {
        const make = create.call(this, type);
        if (type !== "file-explorer") return make;
        return (leaf: unknown) => {
          const view = make(leaf);
          for (const method of ["load", "sort"]) {
            const fn = view[method];
            view[method] = function(...args: unknown[]) {
              const start = performance.now();
              try { return fn.apply(this, args); }
              finally { w.slices.push([this.tree.id, method, performance.now() - start, Object.keys(this.fileItems).length]); }
            };
          }
          return view;
        };
      };
    });
    await turn(true);
    await sidebar();
    const times = await hand.run(() => (window as any).slices);
    console.log("Native drawing", times);
    const loads = (times as [string, string, number, number][]).filter(([, event]) => event === "load");
    assert.equal(loads.length, 2);
    for (const [name, , , count] of loads) assert.ok(count < 120, name + " copied unrelated native items");
    await hand.run(() => { delete (window as any).app.viewRegistry.getViewCreatorByType; });
    assert.deepEqual([...new Set(sorts)], [focus]);
  });
} else if (scenario === "native") {
  step("the Files sidebar opens directly in panes with native folder and note rows", async () => {
    await sidebar();
    await settle();
    await hand.picture("initial");
    const sizes = await hand.run(() => {
      const box = document.querySelector(".orbit-split")!;
      return { heads: box.closest(".workspace-leaf")!.querySelectorAll(".nav-header").length,
        shell: box.clientHeight, sizes: [...box.children].map(el => [el.className, el.clientHeight]) };
    });
    console.log("Files", sizes);
    assert.equal(sizes.heads, 1);
    assert.ok(sizes.shell > 300);
    const folder = (pane: string, path: string) => `[data-orbit-pane="${pane}"] .nav-folder-title[data-path="${path}"]`;
    const expect = async (selector: string) => hand.until(selector, selector => !!document.querySelector(selector)?.getClientRects().length, selector);
    await expect(folder("middle", "Notes"));
    await expect(folder("agent", "Drafts"));
    await hand.clickOn(folder("agent", "Drafts"));
    await settle();
    await expect('[data-orbit-pane="agent"] .nav-file-title[data-path="Drafts/legacy-agent.md"]');
    await hand.picture("expanded");
    await hand.press("Agent note", "legacy-agent", "right");
    await openOrbitMenu(hand);
    await hand.until("native rename and Orbit switch appear side by side", () => {
      const labels = [...document.querySelectorAll<HTMLElement>(".menu .menu-item")].filter(one => one.getClientRects().length).map(e => e.innerText);
      return labels.some(t => /Rename/.test(t)) && labels.some(t => /Switch.*Human/.test(t));
    });
    await hand.picture("agent-menu");
    await closeMenus();
  });
  step("the open native lists follow an outside creation, rename, move and deletion", async () => {
    const expect = async (path: string, exists: boolean) => hand.until(path + " " + exists, (path, exists) =>
      Boolean(document.querySelector(`[data-orbit-pane="middle"] .tree-item-self[data-path="${path}"]`)?.getClientRects().length) === exists, path, exists);
    const file = "Notes/outside.md";
    await hand.clickOn('[data-orbit-pane="middle"] .nav-folder-title[data-path="Notes"]');
    await expect("Notes/plan.md", true);
    await writeFile(join(session.vault, file), "Created externally");
    await expect(file, true);
    await rename(join(session.vault, file), join(session.vault, "Notes/new-name.md"));
    await expect(file, false);
    await expect("Notes/new-name.md", true);
    await rename(join(session.vault, "Notes/new-name.md"), join(session.vault, "Moved.md"));
    await expect("Notes/new-name.md", false);
    await expect("Moved.md", true);
    await writeFile(join(session.vault, "Moved.md"), "---\nworkspace: agent\n---\nEdited outside");
    await expect("Moved.md", false);
    await hand.until("metadata moves the note to Agent", () =>
      document.querySelector('[data-orbit-pane="agent"] .nav-file-title[data-path="Moved.md"]')?.getClientRects().length);
    await unlink(join(session.vault, "Moved.md"));
    await hand.until("no stale row", () => !document.querySelector('.nav-file-title[data-path="Moved.md"]'));
    await expect("Moved.md", false);
  });
  step("a real selection of two notes opens both native and Orbit menu actions", async () => {
    const rows = await hand.run(() => [...document.querySelectorAll('[data-orbit-pane="middle"] .nav-file-title')].map(row => {
      const rect = row.getBoundingClientRect();
      return { x: rect.left + 60, y: rect.top + rect.height / 2 };
    }));
    assert.equal(rows.length, 2);
    await hand.click(rows[0]!.x, rows[0]!.y);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await session.host.cdp!.send("Input.dispatchMouseEvent", {
        type, ...rows[1]!, button: "left", modifiers: 8, clickCount: 1,
      });
    }
    await hand.click(rows[1]!.x, rows[1]!.y, "right");
    await hand.until("multiple items menu", () => document.querySelector(".menu .menu-item"));
    await openOrbitMenu(hand);
    const labels = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".menu .menu-item")].filter(one => one.getClientRects().length).map(el => el.innerText));
    await hand.picture("multi");
    await closeMenus();
    assert.ok(labels.some(t => /Switch to Agent/.test(t)) && labels.some(t => /2 (files|items)|Move 2/i.test(t)), labels.join(", "));
  });
  step("the divider resizes only; unified and split return to the same sidebar", async () => {
    const height = () => hand.run(() => document.querySelector<HTMLElement>('[data-orbit-pane="middle"]')!.offsetHeight);
    const parts = () => hand.run(() => [...document.querySelector(".orbit-split")!.children].map(el => (el as HTMLElement).offsetHeight).join(" "));
    console.log("Parts", await parts());
    const before = await height();
    await hand.run(() => document.querySelector<HTMLElement>('.orbit-split [role="separator"]:not([hidden])')!.focus());
    await hand.key("ArrowDown", "ArrowDown", 40);
    await hand.until("divider announces the new proportion", () => [...document.querySelectorAll(".orbit-split-height")].some(e => e.textContent?.includes("%")));
    await hand.until("taller Files pane", before => document.querySelector<HTMLElement>('[data-orbit-pane="middle"]')!.offsetHeight > before, before);
    const after = await height();
    assert.ok(after - before <= 17);
    console.log("Parts", await parts());
    assert.equal(await hand.run(() => document.querySelectorAll('[data-orbit-pane][data-folded]').length), 0);
    const drag = async (touch: boolean, delta: number) => {
      const { x, y } = await hand.run(() => {
        const rect = document.querySelector('.orbit-split [role="separator"]:not([hidden])')!.getBoundingClientRect();
        return { x: rect.left + 50, y: rect.top + rect.height / 2 };
      });
      const events = touch ? ["touchStart", "touchMove", "touchEnd"] : ["mousePressed", "mouseMoved", "mouseReleased"];
      for (const [i, type] of events.entries()) {
        const point = { x, y: y + (i ? delta : 0) };
        if (touch) await session.host.cdp!.send("Input.dispatchTouchEvent", { type, touchPoints: i === 2 ? [] : [point] });
        else await session.host.cdp!.send("Input.dispatchMouseEvent", { type, ...point, button: "left", buttons: i === 2 ? 0 : 1, clickCount: 1 });
      }
    };
    await drag(false, -28);
    await hand.until("mouse adjusted height", h => Math.abs(document.querySelector<HTMLElement>('[data-orbit-pane="middle"]')!.offsetHeight - h) <= 2, after - 28);
    await drag(true, 28);
    await hand.until("touch adjusted height", h => Math.abs(document.querySelector<HTMLElement>('[data-orbit-pane="middle"]')!.offsetHeight - h) <= 2, after);
    const toggle = () => hand.run(() => (window as any).app.commands.executeCommandById("orbit:split.toggle-unified"));
    await toggle();
    await hand.until("native Files", () => !document.querySelector('[data-orbit-pane]') && document.querySelectorAll('.nav-files-container').length === 1);
    await toggle();
    await sidebar();
    await settle();
    console.log("Height", before, after, await height(), await hand.run(() =>
      [...document.querySelectorAll<HTMLElement>("[data-orbit-pane]")].map(e => [e.clientHeight, e.getAttribute("style"), e.innerText.slice(0, 100)])));
    await hand.until("restored height", h => Math.abs((document.querySelector<HTMLElement>('[data-orbit-pane="middle"]')?.offsetHeight ?? 0) - h) <= 1, after);
  });
  step("two lists and plain Files are live choices; switching off restores Files immediately", async () => {
    await setting({ "split.layout": "lists" });
    await hand.until("one list per section", () => document.querySelectorAll("[data-orbit-pane]").length === 2);
    await setting({ "split.layout": "single" });
    await ordinary();
    await setting({ "split.layout": "panes" });
    await sidebar();
    await turn(false);
    await ordinary();
    await turn(true);
    await sidebar();
  });
  step("a missing view factory leaves plain Files intact and gives one explanation", async () => {
    await turn(false);
    await ordinary();
    await hand.run(() => {
      const app = (window as any).app;
      app.viewRegistry.getViewCreatorByType = undefined;
    });
    try {
      await turn(true);
      await hand.until("fallback", () => document.body.innerText.includes("Split view is unavailable"));
      await ordinary();
    } finally {
      await hand.run(() => { delete (window as any).app.viewRegistry.getViewCreatorByType; });
    }
  });
} else if (scenario === "looks") {
  for (const language of ["en", "zh"]) step("history in " + language + " fits light and dark from 360 to 1100 pixels", async () => {
    await hand.run(lang => localStorage.setItem("language", lang), language);
    await session.relaunch();
    await ready();
    await hand.run(async () => {
      const app = (window as any).app, { orbit } = app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("split.create-snapshot"), { name: "Reading" });
      app.commands.executeCommandById("orbit:split.open-history");
    });
    await hand.until("localized history dialog", zh => [...document.querySelectorAll<HTMLElement>(".orbit-dialog")]
      .some(el => el.innerText.includes(zh ? "恢复快照" : "Restoring replaces")), language === "zh");
    for (const dark of [false, true]) {
      await hand.run(dark => (window as any).app.changeTheme(dark ? "obsidian" : "moonstone"), dark);
      for (const width of [1100, 760, 360]) {
        await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 820, deviceScaleFactor: 1, mobile: width === 360 });
        await settle();
        const overflow = await hand.run(() => {
          const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!;
          const rect = dialog.getBoundingClientRect();
          const body = dialog.querySelector<HTMLElement>(".orbit-dialog-body")!;
          return Math.max(body.scrollWidth - body.clientWidth, rect.right - innerWidth, -rect.left);
        });
        assert.ok(overflow <= 2, "horizontal overflow: " + overflow);
        await hand.picture(language + "-" + (dark ? "dark" : "light") + "-" + width);
      }
    }
  });
} else if (scenario === "ground") {
  step("Obsidian reads the dot file once at startup and ignores late edits without writing it", async () => {
    const file = join(session.vault, ".split-explorer");
    const expect = (path: string, section: string, kind: string | null) =>
      hand.until(path + " " + section + " " + kind, async (path, section, kind) => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        const { out } = await orbit.me.call(orbit.named("split.inspect-path"), { path });
        return out.section === section && out.kind === kind;
      }, path, section, kind);
    await expect("Drafts/legacy-agent.md", "agent", null);
    assert.equal(await readFile(file, "utf8"), seedFiles[".split-explorer"]);
    const edited = "/Notes\nrecord: /Notes\nrecord: !/Notes/plan.md\n";
    await writeFile(file, edited);
    await new Promise(resolve => setTimeout(resolve, 400));
    await expect("Drafts/legacy-agent.md", "agent", null);
    await expect("Notes/plan.md", "human", null);
    assert.equal(await readFile(file, "utf8"), edited);
  });
  step("the active note receives the section commands and the folder picker", async () => {
    const commands = await hand.run(async () => {
      const app = (window as any).app;
      await app.workspace.getLeaf("tab").openFile(app.vault.getAbstractFileByPath("Notes/plan.md"));
      return Object.keys(app.commands.commands).filter(id => id.startsWith("orbit:split.") || id.includes("move-file"));
    });
    console.log("Registered:", commands.join(", "));
    assert.equal(commands.filter(c => c.startsWith("orbit:split.")).length, 13);
    const press = async (id: string) => assert.ok(await hand.run(id =>
      (window as any).app.commands.executeCommandById("orbit:split." + id), id), id);
    const selected = (section: string) => hand.until("active note is " + section, async section => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const { out } = await orbit.me.call(orbit.named("split.inspect-path"), { path: "Notes/plan.md" });
      return out.section === section;
    }, section);
    await press("move-to-agent");
    await selected("agent");
    await press("undo-last-change");
    await selected("human");
    await press("move-to-agent");
    await selected("agent");
    await press("move-to-human");
    await selected("human");
    await press("open-folder-picker");
    await hand.until("folder picker with its search and the folders of the vault", () => {
      const dialog = document.querySelector(".orbit-dialog");
      return !!dialog?.querySelector("input[role=combobox]") && dialog.querySelectorAll("[role=option]").length > 1;
    });
    await hand.key("Escape", "Escape", 27);
    await press("create-snapshot");
    await hand.until("snapshot available", async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("split.list-history"), {})).out.entries.some((e: { source: string }) => e.source === "snapshot");
    });
    await press("open-history");
    await hand.until("history explains what stays unchanged", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].some(el => el.innerText.includes(".split-explorer")));
    await hand.picture("history");
    await hand.key("Escape", "Escape", 27);
  });
  step("native folder renames carry child sections and marks", async () => {
    await hand.run(async () => {
      const app = (window as any).app, { orbit } = app.plugins.plugins.orbit.running;
      const paths = ["Notes/plan.md"];
      await orbit.me.call(orbit.named("split.switch-section"), { paths, section: "agent" });
      await orbit.me.call(orbit.named("split.mark-kind"), { paths, kind: "record" });
      await app.fileManager.renameFile(app.vault.getAbstractFileByPath("Notes"), "Papers");
    });
    await hand.until("only the renamed note has the assignment", async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const inspect = async (path: string) => (await orbit.me.call(orbit.named("split.inspect-path"), { path })).out;
      const after = await inspect("Papers/plan.md"), before = await inspect("Notes/plan.md");
      return after.exists && after.section === "agent" && after.kind === "record" && before.section === "human" && !before.kind;
    });
  });
} else {
  step("Why this file section? shows the reason for the selected file and folder without changing either", async () => {
    await sidebar();
    for (const zh of [true, false]) {
      const path = zh ? "Notes" : longName;
      const before = await hand.run(async (path, zh) => {
        const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
        app.changeTheme(zh ? "moonstone" : "obsidian");
        await orbit.me.call(orbit.named("config.update"), { set: { "ui.language": zh ? "zh-CN" : "en" }, for: "person" });
        await orbit.still();
        return (await orbit.me.call(orbit.named("split.inspect-path"), { path })).out;
      }, path, zh);
      const point = await hand.run(path => {
        const row = [...document.querySelectorAll<HTMLElement>(".tree-item-self[data-path]")].find(item => item.dataset.path === path && item.getClientRects().length)!;
        row.scrollIntoView({ block: "nearest" });
        const box = row.getBoundingClientRect();
        return { x: box.left + 32, y: box.top + box.height / 2 };
      }, path);
      await hand.click(point.x, point.y, "right");
      await openOrbitMenu(hand);
      await hand.press("explain section", zh ? "为什么在这个分区？" : "Why this file section?");
      await hand.until("explanation visible", () => document.querySelector(".orbit-dialog"));
      await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: zh ? 1280 : 390, height: 820, deviceScaleFactor: 1, mobile: !zh });
      await settle();
      const shown = await hand.run(() => {
        const body = document.querySelector<HTMLElement>(".orbit-dialog-body")!;
        return { text: body.textContent!, overflow: body.scrollWidth - body.clientWidth };
      });
      assert.ok(shown.overflow <= 1 && shown.text.includes(path) && shown.text.includes(before.summary), shown.text);
      assert.match(shown.text, zh ? /默认归入“资料”/ : /workspace.*agent.*“Agent”/);
      await hand.picture(zh ? "why-folder-zh-light" : "why-file-en-dark");
      await hand.key("Escape", "Escape", 27);
      await hand.until("explanation closed", () => !document.querySelector(".orbit-dialog"));
      await session.host.cdp!.send("Emulation.clearDeviceMetricsOverride");
      const after = await hand.run(async path => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        return (await orbit.me.call(orbit.named("split.inspect-path"), { path })).out;
      }, path);
      assert.deepEqual(after, before);
    }
  });
  step("the native folder menu marks, clears and restores inheritance", async () => {
    await sidebar();
    await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.still());
    const folder = "Notes";
    const openMenu = async () => {
      const at = await hand.run(folder => {
        const row = document.querySelector<HTMLElement>(`.nav-folder-title[data-path="${folder}"]`)!;
        const box = row.getBoundingClientRect();
        return { x: box.left + 50, y: box.top + box.height / 2 };
      }, folder);
      await hand.click(at.x, at.y, "right");
      await hand.until("Obsidian folder menu", () => document.querySelector(".menu .menu-item"));
    };
    const expect = (kind: string | null) => hand.until("folder mark " + kind, async kind => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("split.inspect-path"), { path: "Notes/plan.md" })).out.kind === kind;
    }, kind);
    const pickMenu = async (label: string, text: string) => {
      await openOrbitMenu(hand);
      await hand.reach(label, text => [...document.querySelectorAll<HTMLElement>(".menu .menu-item")].find(e => e.getClientRects().length && e.innerText.trim() === text), text);
    };
    await openMenu();
    await pickMenu("mark folder", "Mark as Agent log");
    await expect("record");
    await openMenu();
    await openOrbitMenu(hand);
    assert.ok(!await hand.run(() => [...document.querySelectorAll<HTMLElement>(".menu .menu-item")].some(e => e.getClientRects().length && e.innerText.trim() === "Mark as Agent log")));
    await hand.picture("clear");
    await pickMenu("clear folder mark", "Clear mark and make ordinary");
    await expect(null);
    await openMenu();
    await pickMenu("inherit", "Use inherited kind");
    await expect(null);
  });
  step("file/folder/files-multi menus offer dev.23 entries and hide Agent items when Agent pane is hidden", async () => {
    const menuCheck = async () => hand.run(async () => {
      const app = (window as any).app;
      const notesFile = app.vault.getAbstractFileByPath("Notes/plan.md");
      const notesFolder = app.vault.getAbstractFileByPath("Notes");
      const draftFile = app.vault.getAbstractFileByPath("Drafts/idea.md");
      const collect = (eventName: string, target: unknown) => {
        const titles: string[] = [], hides: (() => void)[] = [];
        const fakeMenu: any = {
          items: [],
          sections: [],
          addSections() { return fakeMenu; },
          setSectionSubmenu() { return fakeMenu; },
          addSeparator() { return fakeMenu; },
          setNoIcon() { return fakeMenu; },
          setUseNativeMenu() { return fakeMenu; },
          onHide(cb: () => void) { hides.push(cb); return fakeMenu; },
          addItem(cb: (item: any) => void) {
            let title = "";
            const item: any = {
              setSection() { return item; },
              setTitle(t: string) { title = t; return item; },
              setIcon() { return item; },
              setWarning() { return item; },
              setDisabled() { return item; },
              setChecked() { return item; },
              setSubmenu() { return fakeMenu; },
              onClick() { return item; },
            };
            cb(item);
            if (title) titles.push(title);
            return fakeMenu;
          },
        };
        app.workspace.trigger(eventName, fakeMenu, target, "file-explorer");
        for (const fn of hides) fn();
        return titles;
      };
      return {
        file: collect("file-menu", notesFile),
        folder: collect("file-menu", notesFolder),
        multi: collect("files-menu", [notesFile, draftFile]),
      };
    });

    const visibleMenus = await menuCheck();
    const hasAgentEntry = (arr: string[]) => arr.some(t => t.includes("Agent") && (t.includes("Switch") || t.includes("切换")));
    assert.ok(hasAgentEntry(visibleMenus.file), "file menu missing Agent switch: " + JSON.stringify(visibleMenus.file));
    assert.ok(hasAgentEntry(visibleMenus.folder), "folder menu missing Agent switch: " + JSON.stringify(visibleMenus.folder));
    assert.ok(hasAgentEntry(visibleMenus.multi), "files-multi menu missing Agent switch: " + JSON.stringify(visibleMenus.multi));
    assert.ok(visibleMenus.folder.some(t => t.includes("New note") || t.includes("新建笔记")), "folder menu missing New note");
    assert.ok(!visibleMenus.multi.some(t => t.includes("New note") || t.includes("新建笔记")), "files-multi must omit single-folder New note");

    await setting({ "split.show-records": true });
    await hand.until("record folder listed before hiding Agent pane", () =>
      document.querySelector('[data-orbit-pane="agent"] [data-path="Orbit-Ob"]'));
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("split.update-pane"), { action: "hide", pane: "agent", scope: "device" });
      await orbit.still();
    });
    await hand.until("Agent pane gone; its contents remain reachable", () =>
      !document.querySelector('[data-orbit-pane="agent"]') && document.querySelector('[data-orbit-pane="middle"] [data-path="Orbit-Ob"]'));
    const hiddenMenus = await menuCheck();
    assert.ok(!hasAgentEntry(hiddenMenus.file), "file menu must hide Agent switch when Agent pane hidden: " + JSON.stringify(hiddenMenus.file));
    assert.ok(!hasAgentEntry(hiddenMenus.folder), "folder menu must hide Agent switch when Agent pane hidden: " + JSON.stringify(hiddenMenus.folder));
    assert.ok(!hasAgentEntry(hiddenMenus.multi), "files-multi menu must hide Agent switch when Agent pane hidden: " + JSON.stringify(hiddenMenus.multi));
  });

  step("settings page shows split live status summary card", async () => {
    await hand.run(async () => {
      const app = (window as any).app;
      const { orbit } = app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("config.open"), { page: "files" });
    });
    await hand.until("settings shows split status card", () => {
      const text = document.body.innerText;
      return text.includes("Names, order and visibility of panes") || text.includes("分栏的名称、顺序与显示");
    });
    await settle();
    await hand.picture("settings");
  });
}

await walk(session, hand, "split-" + scenario, ready, steps);
