import assert from "node:assert/strict";
import { test } from "node:test";
import type { FileInfo } from "../../../src/kernel/index.ts";
import { Classifier } from "../../../src/modules/split/classifier.ts";
import { defaultPanes, resolvePanes } from "../../../src/modules/split/panes.ts";

test("20,000 files route to a visible pane and invalidating one leaves unrelated paths cached", { tags: ["split.sections"] }, () => {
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

  let reads = 0;
  const classifier = new Classifier({
    sectionProperty: "workspace",
    readNoteMeta: () => { reads++; return null; },
    isStoreRoot: p => p.startsWith("Orbit/"),
  });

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
  const route = () => files.filter(f => !f.folder && resolved.paneFor(f.path, classifier.sectionOf(f.path)) === "agent").length;
  assert.equal(route(), 80);
  assert.equal(reads, 20_000);
  const tChange0 = performance.now();
  classifier.forgetPath("Group05/Folder105/note-3.md");
  const sec = classifier.sectionOf("Group05/Folder105/note-3.md", false);
  const changeMs = performance.now() - tChange0;
  assert.equal(sec, "human");
  assert.equal(route(), 80);
  assert.equal(reads, 20_001);
  assert.ok(changeMs <= 4, `single-file change invalidation took ${changeMs.toFixed(2)} ms (budget <= 4 ms)`);
});
