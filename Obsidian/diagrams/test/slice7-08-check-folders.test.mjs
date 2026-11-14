import test from "node:test";
import assert from "node:assert/strict";
import { createDomHarness, createFakeApp, loadDiagrams } from "./load-plugin.mjs";

test("SLICE7-08: window.orbitDiagramsCheck resets synchronously to running, serializes calls, and validates orbit-folders", async () => {
  const dom = createDomHarness();
  let releaseSlow;
  const fakeMermaid = {
    detectType: (src) => (/^\s*heatmap\b/i.test(src) ? "heatmap" : "flowchart-v2"),
    initialize() {},
    registerExternalDiagrams() {},
    async render(id, src) {
      if (src.includes("WAIT_SLOW")) {
        await new Promise((r) => { releaseSlow = r; });
      }
      if (src.includes("SYNTAX_ERR")) throw new Error("Parse error on line 2");
      return { svg: `<svg id="${id}"></svg>`, diagramType: "flowchart-v2" };
    },
  };

  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom, mermaid: fakeMermaid });
  try {
    const files = {
      "slow.md": [
        "```mermaid",
        "flowchart LR",
        "  WAIT_SLOW --> B",
        "```",
      ].join("\n"),
      "mixed.md": [
        "> ```mermaid",
        "> flowchart LR",
        ">   A --> B",
        "> ```",
        "",
        "````md",
        "```js",
        "not closed outer",
        "```",
        "````",
        "",
        "```orbit-folders",
        "root: MissingFolder",
        "```",
        "",
        "```orbit-folders",
        "depth: 99",
        "```",
        "",
        "```orbit-folders",
        "root: Team",
        "depth: 2",
        "agent: top",
        "```",
      ].join("\n"),
    };

    const app = createFakeApp({
      treeSpec: { Team: { Sub: {} }, Memory: { Log: {} } },
      files,
    });
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "0.0.2" });
    await plugin.onload();

    // Seed stale completed global check report before calling check().
    dom.win.orbitDiagramsCheck = { status: "done", path: "stale.md", failed: 0 };

    const pSlow = plugin.check("slow.md");
    assert.equal(dom.win.orbitDiagramsCheck.status, "running");
    assert.equal(dom.win.orbitDiagramsCheck.path, "slow.md");
    const slowRunId = dom.win.orbitDiagramsCheck.runId;

    // Overlap second check call before slow finishes; pSlow must NOT overwrite running state of run 2.
    const pFast = plugin.check("mixed.md");
    assert.equal(dom.win.orbitDiagramsCheck.status, "running");
    assert.equal(dom.win.orbitDiagramsCheck.path, "mixed.md");
    assert.equal(dom.win.orbitDiagramsCheck.runId > slowRunId, true);

    await new Promise((r) => setTimeout(r, 10));
    releaseSlow();
    const slowRes = await pSlow;
    assert.equal(slowRes.path, "slow.md");
    assert.equal(slowRes.failed, 0);

    const fastRes = await pFast;
    assert.equal(dom.win.orbitDiagramsCheck.path, "mixed.md");
    assert.equal(dom.win.orbitDiagramsCheck.status, "done");
    // 1 blockquote mermaid + 3 orbit-folders (the 4-backtick ```md block wrapping ```js is ignored!).
    assert.equal(fastRes.blocks, 4);
    assert.equal(fastRes.failed, 2);
    assert.equal(fastRes.results[0].line, 1);
    assert.equal(fastRes.results[0].ok, true);
    assert.equal(fastRes.results[1].type, "orbit-folders");
    assert.equal(fastRes.results[1].ok, false);
    assert.match(fastRes.results[1].error, /MissingFolder/);
    assert.equal(fastRes.results[2].ok, false);
    assert.match(fastRes.results[2].error, /depth/);
    assert.equal(fastRes.results[3].type, "orbit-folders");
    assert.equal(fastRes.results[3].ok, true);

    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});

test("SLICE7-08: Agent folders filter cleanly without split-explorer and locale switch redraws folder maps", async () => {
  const dom = createDomHarness();
  let identityLang = "zh";
  const splitApi = {
    sectionOf: (p) => (p.startsWith("Memory") ? "agent" : "human"),
    paneFolders: () => ({ upper: ["Company"], middle: ["Product"], agent: ["Memory"] }),
  };

  const { DiagramsPlugin, folderMapText, parseFolderMap, restoreGlobals } = loadDiagrams(
    ["DiagramsPlugin", "folderMapText", "parseFolderMap"],
    { dom }
  );
  try {
    // 1. Standalone fallback (split === null): filters canonical & legacy lowercase Agent folders.
    const appNoSplit = createFakeApp({
      treeSpec: {
        Product: { Spec: {} },
        memory: { OldLog: {} },
        Memory: { Tasks: {} },
        Guides: { Intro: {} },
        Tools: { Scripts: {} },
      },
    });
    const vaultLookup = {
      root: appNoSplit.vault.getRoot(),
      name: "TeamHub",
      get: (p) => appNoSplit.vault.getAbstractFileByPath(p),
    };
    const noneText = folderMapText(vaultLookup, parseFolderMap("agent: none"), null, { upper: "Upper", middle: "Middle", agent: "Agent" });
    assert.doesNotMatch(noneText, /"Memory"/);
    assert.doesNotMatch(noneText, /"memory"/);
    assert.doesNotMatch(noneText, /"Guides"/);
    assert.doesNotMatch(noneText, /"Tools"/);
    assert.match(noneText, /"Product"/);
    assert.match(noneText, /"Spec"/);
    assert.doesNotMatch(noneText, /"OldLog"/);

    const topText = folderMapText(vaultLookup, parseFolderMap("agent: top"), null, { upper: "Upper", middle: "Middle", agent: "Agent" });
    assert.match(topText, /"Memory"/);
    assert.doesNotMatch(topText, /"Tasks"/, "agent: top without split-explorer must not expand Agent subfolders");

    // 2. Locale switch via Identity or settings refreshes mounted FolderMap blocks.
    const appWithMaps = createFakeApp({
      treeSpec: { Company: {}, Product: {}, Memory: { Tasks: {} } },
      plugins: {
        "orbit-split-explorer": { api: splitApi },
        "orbit-identity": { api: { preferences: () => ({ language: identityLang }) } },
      },
    });
    const plugin = new DiagramsPlugin(appWithMaps, { id: "orbit-diagrams", version: "0.0.2" });
    await plugin.onload();

    const changedCalls = [];
    const fakeMap = { changed() { changedCalls.push(plugin.t().mapUpper); } };
    plugin.folderMaps.add(fakeMap);

    identityLang = "en";
    plugin.suiteChanged();
    assert.deepEqual(changedCalls, ["Upper"]);

    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});
