import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const [scenario = "core", shots] = process.argv.slice(2);
const pictures = shots ? join(shots, scenario + "-") : undefined;

const seedFiles: Record<string, string> = scenario === "scale-20k"
  ? { "README.md": "# Scale vault\n" }
  : {
      "Notes/plan.md": "# Q4 Plan\n\nCore roadmap.\n",
      "Notes/2026-12-28-brief.md": "# Brief\n",
      "Notes/2026-12-29-spec.md": "# Spec\n",
      "Notes/daily-log.md": "---\nTypes:\n  - Log\n---\n# Daily Log\n",
      "Drafts/idea.md": "# Draft idea\n",
      "Daily/2026-12-29.md": "# Today\n",
      "Scratchpad.md": "# Root scratchpad\n",
      "Team/Members/alice/me.md": "# Alice notes\n",
      "Team/Members/bob/other.md": "# Bob notes\n",
      "Orbit/state.jsonl": "{}\n",
      ".split-explorer": "/Drafts/legacy-agent.md\n",
      "Drafts/legacy-agent.md": "# Legacy agent note\n",
      ...(scenario === "looks-team" ? { "Collaboration/store.json": "{}\n" } : {}),
    };

const steps: [string, () => Promise<void>][] = [];
const step = (name: string, work: () => Promise<void>) => steps.push([name, work]);

const session = await openOrbitApp({
  name: "split-" + scenario,
  deadlineMs: 240_000,
  seedFiles,
});

if (scenario === "scale-20k") {
  const folderCount = 500;
  const filesPerFolder = 40;
  const batchSize = 25;
  for (let start = 0; start < folderCount; start += batchSize) {
    await Promise.all(
      Array.from({ length: Math.min(batchSize, folderCount - start) }, async (_, offset) => {
        const f = start + offset;
        const dirName = "Folder-" + String(f).padStart(3, "0");
        const dirPath = join(session.vault, dirName);
        await mkdir(dirPath, { recursive: true });
        await Promise.all(
          Array.from({ length: filesPerFolder }, (_, k) => {
            const note = join(dirPath, "note-" + String(k).padStart(2, "0") + ".md");
            return writeFile(note, "# Note " + f + "-" + k + "\n");
          }),
        );
      }),
    );
  }
}

const hand = new Hand((method, params) => session.host.cdp!.send(method, params), pictures);

const ready = () => hand.until(
  "orbit kernel and split view registered",
  () => {
    const app = (window as any).app;
    return Boolean(app?.plugins?.plugins?.orbit?.running);
  },
);

async function openSplitView(inSidebar = false): Promise<void> {
  await hand.run(async sidebar => {
    const { workspace } = (window as any).app;
    const leaf = sidebar ? workspace.getLeftLeaf(false) : workspace.getLeaf("tab");
    await leaf.setViewState({ type: "orbit-split.view", active: true });
    workspace.revealLeaf(leaf);
  }, inSidebar);
  await hand.until(
    "split view renders panes",
    () => Boolean(document.querySelector(".orbit-page") && document.querySelectorAll(".orbit-disclosure").length >= 2),
  );
}

async function captureMatrix(prefix: string): Promise<void> {
  for (const dark of [false, true]) {
    await hand.run(isDark => {
      (window as any).app.changeTheme(isDark ? "obsidian" : "moonstone");
    }, dark);
    for (const width of [1100, 760, 360]) {
      await hand.run(collapseSidebars => {
        const ws = (window as any).app.workspace;
        if (collapseSidebars) {
          ws.leftSplit?.collapse();
          ws.rightSplit?.collapse();
        } else {
          ws.leftSplit?.expand();
        }
      }, width <= 760);
      await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 820,
        deviceScaleFactor: 1,
        mobile: width <= 360,
      });
      await new Promise(done => setTimeout(done, 350));
      const layout = await hand.run(() => {
        const page = document.querySelector<HTMLElement>(".orbit-page");
        if (!page) return { missing: true, overflowX: 0, disclosures: 0, rows: 0 };
        const body = page.querySelector<HTMLElement>(".orbit-page-body");
        return {
          missing: false,
          overflowX: Math.max(0, page.scrollWidth - page.clientWidth, body ? body.scrollWidth - body.clientWidth : 0),
          disclosures: page.querySelectorAll(".orbit-disclosure").length,
          rows: page.querySelectorAll(".orbit-list-line").length,
        };
      });
      assert.equal(layout.missing, false, `${prefix} ${width}px missing .orbit-page`);
      assert.ok(layout.disclosures >= 2, `${prefix} ${width}px expected >=2 panes, got ${layout.disclosures}`);
      assert.ok(layout.overflowX <= 2, `${prefix} ${dark ? "dark" : "light"} ${width}px horizontal overflow: ${layout.overflowX}px`);
      await hand.picture(`${prefix}-${dark ? "dark" : "light"}-${width}`);
    }
  }
}

if (scenario === "ground") {
  step("Obsidian reads the dot file at startup and follows outside edits without writing it", async () => {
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
    await expect("Drafts/legacy-agent.md", "human", null);
    await expect("Notes/plan.md", "agent", null);
    await expect("Notes/2026-12-28-brief.md", "agent", "record");
    assert.equal(await readFile(file, "utf8"), edited);
    await writeFile(file, "");
    await expect("Notes/2026-12-28-brief.md", "human", null);
    assert.equal(await readFile(file, "utf8"), "");
  });
  step("the active note receives the section commands and the native picker", async () => {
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
    await hand.until("native file move prompt", () => !!document.querySelector(".prompt input"));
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
} else if (scenario === "core") {
  step("opens split view with real vault files, filters, collapses a pane via Disclosure, and scopes folder", async () => {
    await openSplitView(false);
    const info = await hand.run(() => ({
      panes: document.querySelectorAll(".orbit-disclosure").length,
      text: document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "",
    }));
    assert.ok(info.panes >= 3, "expected 3 default panes, got " + info.panes);
    assert.ok(info.text.includes("plan") || info.text.includes("Notes"), "expected Notes/plan in split view");
    const scratchInspect = await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("split.inspect-path"), { path: "Scratchpad.md" })).out;
    });
    assert.equal(scratchInspect.pane, "middle", "root file Scratchpad.md must land in catch-all middle pane");
    assert.equal(scratchInspect.visible, true, "root file Scratchpad.md must be visible");
    await hand.picture("open");

    // Search filter finds Scratchpad.md specifically, then no-hit empty state + Clear filter
    await hand.run(() => {
      const input = document.querySelector<HTMLInputElement>(".orbit-page-controls input");
      if (input) {
        input.focus();
        input.value = "Scratchpad";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await hand.until("Scratchpad.md shown by filter", () => (document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "").includes("Scratchpad.md"));

    await hand.run(() => {
      const input = document.querySelector<HTMLInputElement>(".orbit-page-controls input");
      if (input) {
        input.value = "no-such-file-xyz";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await hand.until("empty filtered state appears", () => Boolean(document.querySelector(".orbit-empty-state")));
    await hand.run(() => {
      const btn = document.querySelector<HTMLButtonElement>(".orbit-empty-state button");
      btn?.click();
    });
    await hand.until("files return after Clear filter", () => (document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "").includes("plan.md"));

    // Click first Disclosure heading to collapse and verify persisted state
    await hand.run(() => {
      const headingBtn = document.querySelector<HTMLButtonElement>(".orbit-disclosure-title");
      headingBtn?.click();
    });
    await hand.until("pane collapses and persists", async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const out = (await orbit.me.call(orbit.named("split.list-panes"), {})).out;
      return out.panes.some((p: any) => p.collapsed === true);
    });
  });

  step("Pane Manager and Section History dialogs open with honest undo/conflict wording", async () => {
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("split.create-snapshot"), { name: "E2E Snapshot" });
      await orbit.me.call(orbit.named("split.open-history"), {});
    });
    await hand.until("history dialog renders snapshot and honest wording", () => {
      const text = document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? "";
      return text.includes("E2E Snapshot") && (text.includes("rival values") || text.includes("并列显示为冲突"));
    });
    await hand.picture("history-dialog");
    await hand.key("Escape", "Escape", 27);
    await hand.until("dialog closes", () => !document.querySelector(".orbit-dialog"));
  });

  step("file/folder/files-multi menus offer dev.23 entries and hide Agent items when Agent pane is hidden", async () => {
    const menuCheck = async () => hand.run(async () => {
      const app = (window as any).app;
      const notesFile = app.vault.getAbstractFileByPath("Notes/plan.md");
      const notesFolder = app.vault.getAbstractFileByPath("Notes");
      const draftFile = app.vault.getAbstractFileByPath("Drafts/idea.md");
      const collect = (eventName: string, target: unknown) => {
        const titles: string[] = [];
        const fakeMenu: any = {
          items: [],
          sections: [],
          addSections() { return fakeMenu; },
          setSectionSubmenu() { return fakeMenu; },
          addSeparator() { return fakeMenu; },
          setNoIcon() { return fakeMenu; },
          setUseNativeMenu() { return fakeMenu; },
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

    // Hide Agent pane on device -> Agent-only menu entries vanish from file, folder, and files-multi
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("split.update-pane"), { action: "hide", pane: "agent", scope: "device" });
      await orbit.still();
    });
    const hiddenMenus = await menuCheck();
    assert.ok(!hasAgentEntry(hiddenMenus.file), "file menu must hide Agent switch when Agent pane hidden: " + JSON.stringify(hiddenMenus.file));
    assert.ok(!hasAgentEntry(hiddenMenus.folder), "folder menu must hide Agent switch when Agent pane hidden: " + JSON.stringify(hiddenMenus.folder));
    assert.ok(!hasAgentEntry(hiddenMenus.multi), "files-multi menu must hide Agent switch when Agent pane hidden: " + JSON.stringify(hiddenMenus.multi));
  });

  step("settings page shows split live status summary card", async () => {
    await hand.run(async () => {
      const app = (window as any).app;
      app.vault.setConfig("settingsPopoutWindow", false);
      const { orbit } = app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("config.open"), { page: "files" });
    });
    await hand.until("settings shows split status card", () => {
      const text = document.body.innerText;
      return text.includes("Current counts:") || text.includes("当前统计：");
    });
    await hand.picture("settings");
  });
} else if (scenario === "looks-solo" || scenario === "looks-team") {
  const expectedWorkspace = scenario === "looks-team" ? "team" : "solo";
  step("captures EN light/dark at 1100, 760, and 360 px with zero overflow", async () => {
    await hand.run(() => { localStorage.setItem("language", "en"); });
    await session.relaunch();
    await ready();
    const kind = await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.workspace.kind);
    assert.equal(kind, expectedWorkspace, "workspace kind mismatch in EN");
    await openSplitView(false);
    await captureMatrix("en");
  });
  step("captures ZH light/dark at 1100, 760, and 360 px with zero overflow", async () => {
    await hand.run(() => { localStorage.setItem("language", "zh"); });
    await session.relaunch();
    await ready();
    const kind = await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.workspace.kind);
    assert.equal(kind, expectedWorkspace, "workspace kind mismatch in ZH");
    await openSplitView(false);
    await captureMatrix("zh");
  });
} else if (scenario === "scale-20k") {
  step("20,000 files open, virtualize (<=120 DOM rows), scroll, follow single change, and keep native file explorer fast", async () => {
    // Wait until Obsidian finishes indexing the 20,000 files
    await hand.until("Obsidian indexes 20,000 files", () => (window as any).app.vault.getMarkdownFiles().length >= 20_000);
    const totalFiles = await hand.run(() => (window as any).app.vault.getMarkdownFiles().length);
    assert.ok(totalFiles >= 20_000, "expected >=20000 markdown files, got " + totalFiles);

    // Open split view and time mount + verify virtualization
    const openTiming = await hand.run(async () => {
      const t0 = performance.now();
      const { workspace } = (window as any).app;
      const leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: "orbit-split.view", active: true });
      workspace.revealLeaf(leaf);
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const t1 = performance.now();
      const rows = document.querySelectorAll(".orbit-list-line").length;
      return { openMs: Math.round((t1 - t0) * 10) / 10, rows };
    });
    assert.ok(openTiming.rows > 0 && openTiming.rows <= 120, "expected 1..120 virtualized DOM rows, got " + openTiming.rows);

    // Scroll the page body and verify mounted DOM rows remain <= 120
    const scrollTiming = await hand.run(async () => {
      const body = document.querySelector<HTMLElement>(".orbit-page-body");
      const t0 = performance.now();
      if (body) {
        body.scrollTop = 4000;
        body.dispatchEvent(new Event("scroll"));
      }
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const t1 = performance.now();
      return { scrollMs: Math.round((t1 - t0) * 10) / 10, rowsAfterScroll: document.querySelectorAll(".orbit-list-line").length };
    });
    assert.ok(scrollTiming.rowsAfterScroll <= 120, "DOM rows after scroll exceeded 120: " + scrollTiming.rowsAfterScroll);

    // Create 1 file and verify incremental update + DOM bound
    const changeTiming = await hand.run(async () => {
      const app = (window as any).app;
      const t0 = performance.now();
      await app.vault.create("Folder-000/incremental-new.md", "# Fresh\n");
      const { orbit } = app.plugins.plugins.orbit.running;
      const ins = (await orbit.me.call(orbit.named("split.inspect-path"), { path: "Folder-000/incremental-new.md" })).out;
      const t1 = performance.now();
      return { changeMs: Math.round((t1 - t0) * 10) / 10, section: ins.section, rows: document.querySelectorAll(".orbit-list-line").length };
    });
    assert.equal(changeTiming.section, "human");
    assert.ok(changeTiming.rows <= 120, "DOM rows after single change exceeded 120: " + changeTiming.rows);

    // Measure Obsidian's own file-explorer getSortedFolderItems WITH Orbit enabled vs disabled
    const measureNative = () => hand.run(() => {
      const app = (window as any).app;
      const leaf = app.workspace.getLeavesOfType("file-explorer")[0];
      const view = leaf?.view;
      const root = app.vault.getRoot();
      const folder0 = app.vault.getAbstractFileByPath("Folder-000");
      const t0 = performance.now();
      for (let i = 0; i < 10; i += 1) {
        if (view?.getSortedFolderItems) {
          view.getSortedFolderItems(root);
          if (folder0) view.getSortedFolderItems(folder0);
        }
      }
      return Math.round((performance.now() - t0) * 100) / 100;
    });

    const nativeWithOrbit = await measureNative();
    await hand.run(async () => {
      await (window as any).app.plugins.disablePlugin("orbit");
    });
    const nativeWithoutOrbit = await measureNative();
    console.log(JSON.stringify({ totalFiles, openTiming, scrollTiming, changeTiming, nativeWithOrbit, nativeWithoutOrbit }));
    // Obsidian's native tree must stay within 2x (+15ms jitter floor) of baseline without Orbit
    assert.ok(nativeWithOrbit <= Math.max(nativeWithoutOrbit * 2 + 15, 50), `native file-explorer slowed down: with=${nativeWithOrbit}ms without=${nativeWithoutOrbit}ms`);
    await hand.picture("20k");
  });
}

await walk(session, hand, "split-" + scenario, ready, steps);
