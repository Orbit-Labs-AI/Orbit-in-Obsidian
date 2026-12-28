import assert from "node:assert/strict";
import { test } from "node:test";
import type { FileInfo } from "../../../src/kernel/index.ts";
import { Classifier } from "../../../src/modules/split/classifier.ts";
import { parseShowList } from "../../../src/modules/split/hidden.ts";
import { defaultPanes, resolvePanes } from "../../../src/modules/split/panes.ts";
import { buildListings } from "../../../src/modules/split/tree.ts";

test("20,000 files across 500 folders classify, list, and invalidate single changes within §7 budgets", { tags: ["split.incremental-refresh", "split.sections", "split.hidden-extensions-and-sort"] }, () => {
  const files: FileInfo[] = [];
  const folderCount = 500;
  const filesPerFolder = 40;
  for (let d = 0; d < folderCount; d += 1) {
    const dir = `Group${String(d % 25).padStart(2, "0")}/Folder${String(d).padStart(3, "0")}`;
    files.push({ path: dir, bytes: 0, changed: 1_700_000_000_000 + d, folder: true });
    for (let f = 0; f < filesPerFolder; f += 1) {
      const name = f % 5 === 0 ? `2026-12-${String(1 + (f % 28)).padStart(2, "0")}-note-${f}.md` : `note-${f}.md`;
      files.push({ path: `${dir}/${name}`, bytes: 1200, changed: 1_700_000_000_000 + d * 100 + f, folder: false });
    }
  }
  assert.equal(files.filter(f => !f.folder).length, 20_000);

  const classifier = new Classifier({
    sectionProperty: "workspace",
    isStoreRoot: p => p.startsWith("Orbit/"),
    isDisplayable: () => true,
  });

  // Startup rule compile budget <= 5 ms
  const tCompile0 = performance.now();
  classifier.setState({
    vaultPlaces: { "Group00/Folder000": { section: "agent" }, "Group01/Folder001": { section: "agent" } },
    devicePlaces: {},
    vaultPatterns: [
      { pattern: "AGENTS.md", target: "agent", negated: false, foldersOnly: false },
      { pattern: "*.log.md", target: "record", negated: false, foldersOnly: false },
      { pattern: "**/generated/**", target: "agent", negated: false, foldersOnly: false },
    ],
    devicePatterns: [],
  });
  const compileMs = performance.now() - tCompile0;
  assert.ok(compileMs <= 5, `glob rule compile took ${compileMs.toFixed(2)} ms (budget <= 5 ms)`);

  const resolved = resolvePanes(defaultPanes("team", true), {});
  const hiddenRules = parseShowList([]);

  const tList0 = performance.now();
  const { panes, stats } = buildListings({
    files,
    classifier,
    resolved,
    unified: false,
    hiddenExtensions: new Set(["json"]),
    desktop: true,
    showHidden: true,
    hiddenRules,
    configDir: ".obsidian",
    reveals: new Set(),
    scopeByPane: {},
    sortByPane: { upper: "alphabetical", middle: "alphabetical", agent: "alphabetical" },
    newestByPane: { upper: true, middle: true, agent: true },
  });
  const listMs = performance.now() - tList0;
  assert.equal(stats.humanCount + stats.agentCount, 20_000);
  assert.equal(panes.length, 3);
  assert.ok(listMs < 500, `20,000-file full listing took ${listMs.toFixed(1)} ms`);

  // Single-file change invalidation budget <= 4 ms
  const tChange0 = performance.now();
  classifier.forgetPath("Group05/Folder105/note-3.md");
  const sec = classifier.sectionOf("Group05/Folder105/note-3.md", false);
  const changeMs = performance.now() - tChange0;
  assert.equal(sec, "human");
  assert.ok(changeMs <= 4, `single-file change invalidation took ${changeMs.toFixed(2)} ms (budget <= 4 ms)`);
});
