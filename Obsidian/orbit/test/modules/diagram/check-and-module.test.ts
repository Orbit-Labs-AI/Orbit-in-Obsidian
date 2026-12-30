import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { signal } from "@preact/signals";
import type { ModuleState, SettingsPartItem } from "../../../src/contracts/config.ts";
import { settingsStay } from "../../../src/modules/config/stay.ts";
import { buildTabGroups } from "../../../src/modules/config/tab.ts";
import { domHost } from "../../ui/dom-host.ts";
import { renderTabPageInto } from "../config/harness.ts";
import {
  checkDiagrams,
  diagramFitWidth,
  diagramFolderSections,
  diagramFullSizeButton,
  diagramHost,
  diagramModule,
  diagramOrbitTheme,
  redrawDiagrams,
  type DiagramFolderSections,
  type DiagramHost,
} from "../../../src/contracts/diagram.ts";
import { contract, give, implement, Orbit, Refusal, files, offer, type Files, type Language, type Module } from "../../../src/kernel/index.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import diagramImpl from "../../../src/modules/diagram/index.ts";
import { createDiagramChecker } from "../../../src/shared/diagram/check.ts";
import type { FolderNode, FolderVaultLike } from "../../../src/shared/diagram/folder-map.ts";
import type { PeleEngine } from "../../../src/shared/diagram/pele.ts";
import { extractDiagramBlocks } from "../../../src/shared/diagram/svg.ts";
import { Device, World } from "../../kit/world/world.ts";

const sampleVault: FolderVaultLike = {
  name: "Vault",
  root: {
    path: "", name: "",
    children: [
      { path: "Product", name: "Product", children: [] },
      { path: "Memory", name: "Memory", children: [{ path: "Memory/Tasks", name: "Tasks", children: [] }] },
    ],
  },
  get(path) {
    const find = (n: FolderNode): FolderNode | null => (n.path === path ? n : (n.children ?? []).map(find).find(Boolean) ?? null);
    return find(this.root!);
  },
};

function stubPele(): PeleEngine {
  return {
    mount(_el, text) { return { source: text, update() {}, refresh() {}, destroy() {} }; },
    render(text) {
      if (text.includes("BROKEN")) throw Object.assign(new Error("Syntax error on line 2\nExpecting 'NODE'"), { line: 2, column: 5 });
      return { svg: "<svg></svg>", mermaidType: "flowchart" };
    },
  };
}

describe("diagram block extraction, syntax checker, and kernel module contract", () => {
  test("extractDiagramBlocks parses quotes/lists and ignores fenced examples using shared markdown parser", { tags: ["diagram.check", "diagram.no-trace"] }, () => {
    const md = [
      "# Note",
      "~~~~markdown",
      "```mermaid",
      "flowchart LR",
      "  IGNORED --> NO",
      "```",
      "~~~~",
      "> ```mermaid",
      "> flowchart LR",
      ">   A --> B",
      "> ```",
      "- ```heatmap",
      "  columns [Q1, Q2]",
      "  row Alpha [1, 2]",
      "  ```",
      "```orbit",
      "folders: Vault",
      "root: Product",
      "```",
    ].join("\n");
    const blocks = extractDiagramBlocks(md);
    assert.equal(blocks.length, 3);
    assert.equal(blocks[0]?.lang, "mermaid");
    assert.equal(blocks[0]?.line, 8);
    assert.match(blocks[0]?.source ?? "", /A --> B/);
    assert.equal(blocks[1]?.lang, "heatmap");
    assert.equal(blocks[1]?.line, 12);
    assert.equal(blocks[2]?.lang, "orbit-folders");
    assert.equal(blocks[2]?.line, 16);
  });

  test("createDiagramChecker reports exact line/column for mermaid, heatmap, and folder maps, caches, and cancels on unload", { tags: ["diagram.check", "diagram.heatmap", "diagram.folders", "diagram.no-trace"] }, async () => {
    let styleVersion = 1, unloaded = false, peleCalls = 0;
    const basePele = stubPele();
    const engine: PeleEngine = {
      mount: basePele.mount,
      render(text, opts) { peleCalls += 1; return basePele.render(text, opts); },
    };
    const notes = new Map<string, string>([
      ["mix.md", [
        "Intro",
        "```mermaid",
        "flowchart LR",
        "  BROKEN",
        "```",
        "```heatmap",
        "columns [A, B]",
        "row X [1, nope]",
        "```",
        "```orbit-folders",
        "root: Memory",
        "agent: none",
        "```",
      ].join("\n")],
    ]);
    const checker = createDiagramChecker({
      readNote: async path => {
        if (path === "Product") return "folder";
        const text = notes.get(path);
        if (text !== undefined) return { path, text };
        return path.endsWith(".md") ? "not-found" : null;
      },
      getVault: () => sampleVault,
      loadPele: async () => engine,
      styleVersion: () => styleVersion,
      isUnloaded: () => unloaded,
    });

    const report = await checker.check("mix.md");
    assert.equal(report.path, "mix.md");
    assert.equal(report.blocks, 3);
    assert.equal(report.failed, 3);
    assert.equal(report.results[0]?.errorLine, 4);
    assert.equal(report.results[0]?.errorColumn, 5);
    assert.equal(report.results[1]?.type, "heatmap");
    assert.equal(report.results[1]?.errorLine, 8);
    assert.equal(report.results[2]?.type, "orbit-folders");
    assert.equal(report.results[2]?.errorLine, 12);

    const before = peleCalls;
    await checker.check("mix.md");
    assert.equal(peleCalls, before);
    styleVersion += 1;
    await checker.check("mix.md");
    assert.equal(peleCalls, before + 1);

    assert.match((await checker.check("Product")).results[0]?.error ?? "", /Folder/);
    assert.match((await checker.check("missing.md")).results[0]?.error ?? "", /not found/i);

    unloaded = true;
    const cancelled = await checker.check("mix.md");
    assert.equal(cancelled.failed, 1);
    assert.match(cancelled.results[0]?.error ?? "", /unloaded/i);
  });

  test("diagram kernel module exposes check/redraw operations, inherits settings and redraws once from Writing without changing preferences", { tags: ["diagram.check", "diagram.settings", "diagram.team-settings", "diagram.theme", "diagram.fit"] }, async () => {
    const mod: Module = { of: diagramModule, load: async () => ({ default: diagramImpl }) };
    const world = new World(42);
    const noteStore = new Map<string, string>([
      ["ok.md", "```heatmap\ncolumns [A, B]\nrow X [1, 2]\n```"],
    ]);
    const fakeFiles: Files = {
      all: () => [...noteStore.keys()].map(path => ({ path, folder: false, bytes: noteStore.get(path)!.length, changed: 0 })),
      get: path => (noteStore.has(path) ? { path, folder: false, bytes: noteStore.get(path)!.length, changed: 0 } : undefined),
      read: async path => noteStore.get(path) ?? "",
      bytes: async () => new Uint8Array(),
      write: async () => true,
      move: async () => true,
      trash: async () => {},
    };
    const dev = new Device(world, [mod]);
    const orbit = await world.finish(Orbit.open(dev.host(), [mod], {
      ...dev.setup(),
      services: [...dev.setup().services ?? [], offer(files, fakeFiles)],
    }));
    await world.finish(orbit.caughtUp());

    assert.equal(orbit.me.setting(diagramOrbitTheme), true);
    assert.equal(orbit.me.setting(diagramFitWidth), true);
    assert.equal(orbit.me.setting(diagramFullSizeButton), true);
    assert.deepEqual(diagramOrbitTheme.replaces?.map(r => r.key), ["team/orbit-diagrams/setting/theme", "personal/orbit-diagrams/setting/theme"]);
    assert.deepEqual(diagramFitWidth.replaces?.map(r => r.key), ["team/orbit-diagrams/setting/fit", "personal/orbit-diagrams/setting/fit"]);
    assert.deepEqual(diagramFullSizeButton.replaces?.map(r => r.key), ["team/orbit-diagrams/setting/fullView", "personal/orbit-diagrams/setting/fullView"]);

    const checked = await world.finish(orbit.me.call(checkDiagrams, { target: "ok.md" }));
    assert.equal(checked.out.blocks, 1);
    assert.equal(checked.out.failed, 0);
    assert.equal(checked.out.results[0]?.type, "heatmap");

    await assert.rejects(
      () => world.finish(orbit.me.call(redrawDiagrams, {})),
      (err: unknown) => err instanceof Refusal && err.code === "off",
    );
    await world.finish(orbit.close());

    const calls: string[] = [];
    const mockHost: DiagramHost = {
      applySettings() {},
      followLanguage() { calls.push("followLanguage"); return true; },
      redrawAll(all) { calls.push(`redraw:${Boolean(all)}`); },
      async check(target) { calls.push(`check:${target}`); return { path: null, engine: "pele", blocks: 1, failed: 0, results: [{ line: 1, ok: true, type: "flowchart" }] }; },
      mountHeatmap() {},
      mountFolderMap() {},
    };
    const dev2 = new Device(world, [mod]);
    const orbit2 = await world.finish(Orbit.open(dev2.host(), [mod], {
      ...dev2.setup(),
      services: [...dev2.setup().services ?? [], offer(diagramHost, mockHost)],
    }));
    await world.finish(orbit2.caughtUp());
    const redrawn = await world.finish(orbit2.me.call(redrawDiagrams, { all: true }));
    assert.equal(redrawn.out.ok, true);
    assert.deepEqual(calls, ["redraw:true"]);
    const ui = domHost(), box = ui.dom.document.body;
    const stay = settingsStay(orbit2.me, { device: { form: "computer", carrier: null }, pressed: () => orbit2.press(), open: async () => {}, note: () => null });
    let modules: readonly ModuleState[] = [], parts: readonly SettingsPartItem[] = [];
    const stopModules = stay.modules(current => { modules = current; });
    const stopParts = stay.parts(current => { parts = current; });
    const writing = buildTabGroups({ host: ui.host, stay, modules, parts }).flatMap(group => group.rows).find(row => row.id === "writing");
    assert.ok(writing && "groups" in writing);
    assert.equal(writing.groups.find(group => group.id === "writing/diagrams")?.rows.filter(row => row.id === "part:diagram.redraw-open").length, 1);
    const stop = renderTabPageInto(box, writing);
    try {
      await world.run();
      ui.flushFrames();
      const buttons = [...box.querySelectorAll("button")].filter(button => button.textContent === "Redraw");
      assert.equal(buttons.length, 1);
      const preferences = () => [diagramOrbitTheme, diagramFitWidth, diagramFullSizeButton].map(setting => [orbit2.me.setting(setting), orbit2.me.explain(setting).from]);
      const before = preferences();
      buttons[0]!.click();
      await world.run();
      ui.flushFrames();
      assert.deepEqual(calls, ["redraw:true", "redraw:true"], "manual redraw must include diagrams not yet wrapped");
      assert.deepEqual(preferences(), before);
      assert.deepEqual(ui.errors, []);
    } finally {
      stop();
      stopParts();
      stopModules();
      ui.dispose();
      await world.finish(orbit2.close());
    }
    assert.equal(diagramModule.id, "diagram");
  });

  test("diagram module follows Orbit language signal and diagram.folder-sections provider without retired plugins", { tags: ["diagram.folders"] }, async () => {
    const world = new World(7);
    const language = signal<Language>("zh");
    const langCalls: (Language | undefined)[] = [];
    const sectionEvents: string[] = [];
    const watchers: (() => void)[] = [];
    const sectionsProvider: DiagramFolderSections = {
      paneFolders: () => ({ upper: ["Product"], middle: [], agent: ["Memory"] }),
      sectionOf: p => (p.startsWith("Memory") ? "agent" : "human"),
      watch(listener) {
        watchers.push(listener);
        return () => { const i = watchers.indexOf(listener); if (i >= 0) watchers.splice(i, 1); };
      },
    };
    const splitStubContract = contract({
      id: "split-stub",
      name: { en: "Split stub", zh: "分栏桩" },
      gives: [give(diagramFolderSections, { id: "split-stub.sections", feature: "diagram.folders", data: {} })],
    });
    const mockHost: DiagramHost = {
      applySettings() {},
      followLanguage(next) { langCalls.push(next); return true; },
      setFolderSections(s) { sectionEvents.push(s ? "set" : "clear"); },
      refreshFolderMaps() { sectionEvents.push("refresh"); },
      redrawAll() {},
      async check() { return { path: null, engine: "pele", blocks: 0, failed: 0, results: [] }; },
      mountHeatmap() {},
      mountFolderMap() {},
    };
    const fakeScreens = { host: { language } } as unknown as Screens;
    const mods: Module[] = [
      { of: diagramModule, load: async () => ({ default: diagramImpl }) },
      { of: splitStubContract, load: async () => ({ default: implement(splitStubContract, () => ({ gives: { "split-stub.sections": sectionsProvider } })) }) },
    ];
    const dev = new Device(world, mods);
    const orbit = await world.finish(Orbit.open(dev.host(), mods, {
      ...dev.setup(),
      services: [...dev.setup().services ?? [], offer(diagramHost, mockHost), offer(screens, fakeScreens)],
    }));
    await world.finish(orbit.part("diagram").start());
    await world.finish(orbit.part("split-stub").start());
    await world.finish(orbit.still());

    assert.equal(langCalls[0], "zh");
    language.value = "en";
    assert.equal(langCalls.at(-1), "en");
    assert.ok(sectionEvents.includes("set"));
    assert.equal(watchers.length, 1);
    watchers[0]!();
    assert.ok(sectionEvents.includes("refresh"));

    await world.finish(orbit.close());
    assert.equal(watchers.length, 0);
  });
});
