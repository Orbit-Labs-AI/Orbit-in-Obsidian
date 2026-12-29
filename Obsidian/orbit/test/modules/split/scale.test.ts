import { test } from "node:test";
import type { FileInfo } from "../../../src/kernel/index.ts";
import { Classifier } from "../../../src/modules/split/classifier.ts";
import { defaultPanes, resolvePanes } from "../../../src/modules/split/panes.ts";
import assert from "node:assert/strict";
import { membership } from "../../../src/modules/split/membership.ts";

test("mixed folders remain reachable in both lists; changes visit only their own branch", { tags: ["split.sections", "split.incremental-refresh"] }, async () => {
  const big = { path: "Big", children: Array.from({ length: 20000 }, (_, i) => ({ path: "Big/" + i + ".md" })) };
  const file = { path: "Drafts/A.md" }, drafts = { path: "Drafts", children: [file] };
  const root = { path: "/", children: [big, drafts] };
  let visits = 0, slices = 0;
  const index = membership(["middle", "agent"], item => {
    visits++;
    return item.path.endsWith("A.md") ? "agent" : "middle";
  });
  await index.scan(root, async () => { slices++; return true; });
  assert.ok(slices > 1);
  assert.equal(index.includes("agent", drafts), true);
  assert.equal(index.includes("middle", drafts), true);
  assert.equal(index.includes("middle", file), false);
  assert.equal(index.includes("agent", big), false);
  visits = 0;
  file.path = "Drafts/B.md";
  index.refresh(file);
  assert.equal(index.includes("middle", file), true);
  assert.equal(index.refresh(drafts), true);
  assert.equal(index.includes("agent", drafts), false);
  assert.equal(visits, 2);
  drafts.children.push({ path: "Drafts/A.md" });
  assert.equal(index.refresh(drafts), true);
  drafts.children.pop();
  assert.equal(index.refresh(drafts), true);
  assert.equal(index.includes("agent", drafts), false);
  file.path = "Drafts/A.md";
  await index.scan(drafts, async () => true);
  assert.equal(index.includes("agent", drafts), true, "a folder change also revisits its descendants");
});
test("a burst of sibling changes relists one folder and crosses its parent only when a new pane needs it", { tags: ["split.incremental-refresh"] }, async () => {
  const notes = Array.from({ length: 200 }, (_, i) => ({ path: "Reports/Day/" + i + ".md" }));
  const day = { path: "Reports/Day", children: notes };
  const reports = { path: "Reports", children: [day] };
  const items = new Map<string, { path: string }>([...notes, day, reports].map(item => [item.path, item]));
  const find = (path: string) => items.get(path) ?? null;
  const touched: string[] = [];
  let agent = false;
  const index = membership(["middle", "agent"], item => {
    if (item.children) touched.push(item.path);
    return agent && !item.children ? "agent" : "middle";
  });
  const breathe = async () => true;
  await index.scan(reports, breathe);
  touched.length = 0;
  const paths = new Map(notes.map(f => [f.path, false]));
  const metadata = new Map(notes.map(f => [f.path, true]));
  assert.deepEqual(await index.changed(metadata, find, breathe), new Set());
  assert.deepEqual(await index.changed(paths, find, breathe), new Set(["Reports/Day"]));
  assert.deepEqual(touched, ["Reports/Day"]);
  agent = true;
  assert.deepEqual(await index.changed(metadata, find, breathe), new Set(["", "Reports", "Reports/Day"]));
  assert.ok(index.includes("agent", reports));
});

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
