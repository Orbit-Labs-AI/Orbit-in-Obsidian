import assert from "node:assert/strict";
import { test } from "node:test";
import type { FileSection, PaneConfig, PaneId } from "../../../src/contracts/split.ts";
import {
  adaptiveMinHeight, defaultPanes, keyboardResizeDelta, moveBoundary, outermostPaths,
  resolveNewItemFolder, resolvePanes, visiblePaneSizes,
} from "../../../src/modules/split/panes.ts";

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("judge case A1-A4: every file stays in exact one visible pane despite conflicting device and team hides", { tags: ["split.manage-panes", "split.three-panes"] }, () => {
  const space: PaneConfig[] = [
    { id: "upper", name: { zh: "上", en: "Upper" }, section: "human", folders: [{ path: "Notes", icon: "folder" }], order: 0, hidden: false, catchAll: false },
    { id: "middle", name: { zh: "中", en: "Middle" }, section: "human", folders: [{ path: "Library", icon: "folder" }], order: 1, hidden: false, catchAll: true },
    { id: "agent", name: { zh: "Agent", en: "Agent" }, section: "agent", folders: [], order: 2, hidden: false, catchAll: false },
  ];

  // A1 + A2: Ben hides upper locally; maintainer hides middle for all and marks upper as catchAll
  const afterMaintainer: PaneConfig[] = space.map(p =>
    p.id === "middle" ? { ...p, hidden: true, catchAll: false } : p.id === "upper" ? { ...p, catchAll: true } : p,
  );
  const benResolved = resolvePanes(afterMaintainer, { upper: true });
  assert.equal(benResolved.forcedVisible, "upper");
  assert.equal(benResolved.catchAllId, "upper");
  assert.ok(benResolved.visible.some(p => p.id === "upper"));

  for (const path of ["Notes/plan.md", "Daily/x.md", "Scratchpad.md"]) {
    const pane = benResolved.paneFor(path, "human");
    const matchingVisible = benResolved.visible.filter(p => p.id === pane);
    assert.equal(matchingVisible.length, 1, `${path} must appear in exact 1 visible pane on Ben's device`);
  }

  // A4: Two maintainers offline hide upper and middle respectively -> merged state hides both
  const bothHidden: PaneConfig[] = space.map(p =>
    p.id === "upper" || p.id === "middle" ? { ...p, hidden: true } : p,
  );
  const mergedResolved = resolvePanes(bothHidden, {});
  assert.ok(mergedResolved.forcedVisible !== null, "a hidden Human pane is forced visible when all are hidden");
  assert.equal(mergedResolved.visible.filter(p => p.section === "human").length, 1);
  for (const path of ["Notes/plan.md", "Daily/x.md", "Scratchpad.md"]) {
    const pane = mergedResolved.paneFor(path, "human");
    assert.equal(mergedResolved.visible.filter(p => p.id === pane).length, 1);
  }

  // Hidden Agent pane routes Agent files to catch-all so no Agent file disappears
  const noAgent = resolvePanes(space, { agent: true });
  assert.equal(noAgent.hasAgentPane, false);
  assert.equal(noAgent.paneFor("Orbit/data.md", "agent"), noAgent.catchAllId);
});

test("randomized property test: 500 random pane/hiding/file configurations place every file in exact 1 visible pane", { tags: ["split.manage-panes", "split.sections"] }, () => {
  const rand = mulberry32(20261229);
  const folderPool = ["Notes", "Daily", "Projects", "Research", "Specs", "Inbox", "Orbit", "Misc"];
  const files: readonly { path: string; section: FileSection }[] = [
    { path: "Scratchpad.md", section: "human" },
    { path: "AGENTS.md", section: "agent" },
    { path: "Notes/plan.md", section: "human" },
    { path: "Daily/2026-12-29.md", section: "human" },
    { path: "Projects/alpha/readme.md", section: "human" },
    { path: "Research/summary.md", section: "agent" },
    { path: "Orbit/records.jsonl", section: "agent" },
    { path: "UnnamedFolder/doc.md", section: "human" },
  ];

  for (let round = 0; round < 500; round += 1) {
    const paneCount = 1 + Math.floor(rand() * 5);
    const configured: PaneConfig[] = [];
    const localHidden: Record<string, boolean> = {};
    for (let i = 0; i < paneCount; i += 1) {
      const id = (i === 0 ? "upper" : i === 1 ? "middle" : i === 2 ? "agent" : `pane:${i}`) as PaneId;
      const section: FileSection = i === 2 || rand() < 0.3 ? "agent" : "human";
      const assigned = folderPool.filter(() => rand() < 0.25).map(path => ({ path, icon: "folder" }));
      configured.push({
        id,
        name: { zh: id, en: id },
        section,
        folders: assigned,
        order: Math.floor(rand() * 10),
        hidden: rand() < 0.55,
        catchAll: section === "human" && rand() < 0.35,
      });
      if (rand() < 0.5) localHidden[id] = true;
    }

    const resolved = resolvePanes(configured, localHidden, { agentAvailable: rand() < 0.7 });
    assert.ok(resolved.visible.length >= 1, `round ${round}: must always have >= 1 visible pane`);
    assert.ok(resolved.visible.some(p => p.id === resolved.catchAllId), `round ${round}: catchAll must be visible`);

    for (const file of files) {
      const owner = resolved.paneFor(file.path, file.section);
      const count = resolved.visible.filter(p => p.id === owner).length;
      assert.equal(count, 1, `round ${round}: ${file.path} (${file.section}) landed in ${count} visible panes`);
    }
  }
});

test("adaptive height floor, collapse transfer, keyboard resize, outermost collapse, and new-item routing", { tags: ["split.collapse-panes", "split.keyboard-resize", "split.batch-actions", "split.new-item-routing"] }, () => {
  assert.equal(adaptiveMinHeight(600, 3), 140);
  assert.equal(adaptiveMinHeight(300, 3), 100);
  assert.equal(adaptiveMinHeight(90, 3), 36);

  const visible = visiblePaneSizes({ grows: [30, 40, 30], folded: [false, false, true], heads: [36, 36, 36], total: 600 });
  assert.equal(visible[2], 36);
  assert.ok(visible[1]! > 240, "adjacent unfolded pane absorbs folded pane height");
  assert.equal(Math.round(visible[0]! + visible[1]! + visible[2]!), 600);

  const resized = moveBoundary({ sizes: [200, 200, 200], folded: [false, false, false], index: 0, delta: keyboardResizeDelta("ArrowDown", true, 600) });
  assert.equal(resized[0], 248);
  assert.equal(resized[1], 152);
  assert.equal(keyboardResizeDelta("PageUp", false, 600), -120);
  assert.equal(keyboardResizeDelta("Home", false, 600), -600);
  assert.equal(keyboardResizeDelta("End", false, 600), 600);

  assert.deepEqual(
    outermostPaths(["Projects/a/file.md", "Projects", "Projects/a", "Notes/b.md", "Notes/b.md"]),
    ["Projects", "Notes/b.md"],
  );

  // Solo allows vault root when no folders configured; skips Archive
  assert.equal(resolveNewItemFolder({
    requestedFolder: "Archive/2026",
    activeScope: null,
    paneFolders: [],
    archiveFolder: "Archive",
    allowVaultRoot: true,
  }), "");

  // Team avoids vault root and falls back to member folder
  assert.equal(resolveNewItemFolder({
    requestedFolder: "Archive",
    activeScope: null,
    paneFolders: [],
    archiveFolder: "Archive",
    allowVaultRoot: false,
    currentMemberFolder: "Team/Members/Alice",
  }), "Team/Members/Alice");

  // Solo default panes start without team folder presets
  const soloDefaults = defaultPanes("solo", true);
  assert.deepEqual(soloDefaults.flatMap(p => p.folders), []);
});
