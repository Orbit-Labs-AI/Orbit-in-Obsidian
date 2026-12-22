import test from "node:test";
import assert from "node:assert/strict";
import { startDiagrams } from "./load-plugin.mjs";

test("queued checks show the newest path at once, run in order and validate orbit-folders blocks", async t => {
  const started = Promise.withResolvers();
  const slow = Promise.withResolvers();
  t.after(() => slow.resolve());
  const renders = [];
  const fakeMermaid = {
    detectType: (src) => (/^\s*heatmap\b/i.test(src) ? "heatmap" : "flowchart-v2"),
    initialize() {},
    registerExternalDiagrams() {},
    async render(id, src) {
      renders.push(src);
      if (src.includes("WAIT_SLOW")) {
        started.resolve();
        await slow.promise;
      }
      if (src.includes("SYNTAX_ERR")) throw new Error("Parse error on line 2");
      return { svg: `<svg id="${id}"></svg>`, diagramType: "flowchart-v2" };
    },
  };

  const files = {
    "Team/Sub/": "",
    "Memory/Log/": "",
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

  const { plugin, win, clock } = await startDiagrams(t, { files, mermaid: fakeMermaid });
  win.orbitDiagramsCheck = { status: "done", path: "stale.md", failed: 0 };

  const pSlow = plugin.check("slow.md");
  assert.equal(win.orbitDiagramsCheck.status, "running");
  assert.equal(win.orbitDiagramsCheck.path, "slow.md");
  const slowRunId = win.orbitDiagramsCheck.runId;

  const pFast = plugin.check("mixed.md");
  assert.equal(win.orbitDiagramsCheck.status, "running");
  assert.equal(win.orbitDiagramsCheck.path, "mixed.md");
  assert.equal(win.orbitDiagramsCheck.runId > slowRunId, true);

  await started.promise;
  await clock.settle();
  assert.equal(renders.length, 1);
  assert.match(renders[0], /WAIT_SLOW/);
  slow.resolve();
  const slowRes = await pSlow;
  assert.equal(slowRes.path, "slow.md");
  assert.equal(slowRes.failed, 0);

  const fastRes = await pFast;
  assert.equal(win.orbitDiagramsCheck.path, "mixed.md");
  assert.equal(win.orbitDiagramsCheck.status, "done");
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
});

test("Agent folders filter without Split View and folder maps redraw when the language changes", async t => {
  let identityLang = "zh";
  const splitApi = {
    sectionOf: (p) => (p.startsWith("Memory") ? "agent" : "human"),
    paneFolders: () => ({ upper: ["Company"], middle: ["Product"], agent: ["Memory"] }),
  };

  const { plugin, source, vault } = await startDiagrams(t, {
    files: { "Product/Spec/": "", "Memory/Tasks/": "", "Guides/Intro/": "", "Tools/Scripts/": "" },
  });
  const { folderMapText, parseFolderMap } = source("diagrams/src/folder-map.js");
  vault.onChange("folder-created", "memory");
  vault.onChange("folder-created", "memory/OldLog");
  const vaultLookup = { root: vault.getRoot(), name: "TeamHub", get: path => vault.getAbstractFileByPath(path) };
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

  await vault.createFolder("Company");
  Object.assign(plugin.app.plugins.plugins, {
    "orbit-split-explorer": { api: splitApi },
    "orbit-identity": { api: { preferences: () => ({ language: identityLang }) } },
  });
  plugin.suiteChanged();
  const changedCalls = [];
  const fakeMap = { changed() { changedCalls.push(plugin.t().mapUpper); } };
  plugin.folderMaps.add(fakeMap);

  identityLang = "en";
  plugin.suiteChanged();
  assert.deepEqual(changedCalls, ["Upper"]);
});
