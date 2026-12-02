import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { loadOrbitModule } from "./helpers/kit-dom.mjs";

class TAbstractFile {}
class TFile extends TAbstractFile {}
class TFolder extends TAbstractFile {}

const OBSIDIAN = { TFile, TFolder, moment: { locale: () => "en" } };
const diskMove = loadOrbitModule("split-explorer/disk-move.js", { obsidian: OBSIDIAN });
const { renamedPath } = loadOrbitModule("split-explorer/history.js", { obsidian: OBSIDIAN });
const { inside, outermost, outermostItems, planDrop, relinkMoved } = diskMove;

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1103515245 + 12345) >>> 0;
    return state / 2 ** 32;
  };
}

function disk(entries) {
  const kinds = new Map(Object.entries(entries).map(([path, kind]) => [path.toLowerCase(), kind]));
  return path => kinds.get(String(path).toLowerCase()) ?? null;
}

function forwardThrough(ops) {
  const moves = ops.filter(op => op.kind === "path");
  return path => moves.reduce((current, op) => renamedPath(current, op.from, op.to), path);
}

function existsAfter(kind, ops) {
  const forward = forwardThrough(ops);
  const moved = new Map(ops.filter(op => op.kind === "path").map(op => [op.to.toLowerCase(), op.from]));
  const gone = new Set(ops.filter(op => op.kind === "path").map(op => op.from.toLowerCase()));
  return path => {
    const lower = path.toLowerCase();
    if (moved.has(lower)) return true;
    if (gone.has(lower)) return false;
    return kind(path) !== null && forward(path) === path;
  };
}

function previousOutermost(items) {
  const seen = new Set();
  return items.filter(item => {
    const key = item.path.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return !items.some(other => other.folder && other.path.toLowerCase() !== key && inside(item.path, other.path));
  });
}

function previousOutermostItems(items) {
  const unique = [...new Set(items)];
  return unique.filter(item => !unique.some(other => other !== item && other instanceof TFolder && inside(item.path, other.path)));
}

function randomPaths(random, count) {
  const names = ["A", "a", "B", "Notes", "x.md", "y.png", "Deep"];
  const paths = [];
  for (let index = 0; index < count; index++) {
    const depth = 1 + Math.floor(random() * 4);
    paths.push(Array.from({ length: depth }, () => names[Math.floor(random() * names.length)]).join("/"));
  }
  return paths;
}

describe("split-explorer relative links after a move", () => {
  it("a note archived into a folder that already holds a file of the same name links to its own file, not to the older one", () => {
    const kind = disk({
      Projects: "folder", "Projects/X": "folder", "Projects/X/n.md": "file", "Projects/X/img.png": "file",
      Archive: "folder", "Archive/Projects": "folder", "Archive/Projects/X": "folder", "Archive/Projects/X/img.png": "file",
    });
    const children = path => (path === "Projects/X"
      ? [{ path: "Projects/X/n.md", name: "n.md", folder: false }, { path: "Projects/X/img.png", name: "img.png", folder: false }]
      : []);
    const plan = planDrop([{ path: "Projects/X", name: "X", folder: true }], "", { archive: "Archive", kind, children, date: "2026-11-22", label: "archived", realPath: path => path });
    const image = plan.ops.find(op => op.kind === "path" && op.from === "Projects/X/img.png");
    assert.equal(image.to, "Archive/Projects/X/img (archived 2026-11-22).png");
    const text = "Plan\n\n![](img.png)\n";
    const out = relinkMoved(text, "Projects/X/n.md", "Archive/Projects/X/n.md", { exists: existsAfter(kind, plan.ops), moved: forwardThrough(plan.ops) });
    assert.equal(out, "Plan\n\n![](<img (archived 2026-11-22).png>)\n");
  });

  it("a moved note keeps pointing at the file it pointed at, even when its new folder holds another file of that name", () => {
    const exists = path => ["A/other.md", "B/other.md", "B/n.md"].includes(path);
    const out = relinkMoved("[see](other.md)", "A/n.md", "B/n.md", { exists });
    assert.equal(out, "[see](../A/other.md)");
  });

  it("a link that already resolves to its moved target stays as written", () => {
    const moved = path => renamedPath(path, "P", "Q");
    const exists = path => ["Q/n.md", "Q/img.png"].includes(path);
    assert.equal(relinkMoved("![](img.png) and ![](./img.png)", "P/n.md", "Q/n.md", { exists, moved }), "![](img.png) and ![](./img.png)");
  });

  it("a link whose old target is gone stays as written", () => {
    const exists = path => path === "B/n.md";
    assert.equal(relinkMoved("[a](missing.md) [b](../up.md)", "A/n.md", "B/n.md", { exists }), "[a](missing.md) [b](../up.md)");
  });
});

describe("split-explorer outermost items of a drop", () => {
  it("outermost and outermostItems keep the same items as before for random selections", () => {
    const random = seededRandom(42);
    for (let round = 0; round < 60; round++) {
      const paths = randomPaths(random, 1 + Math.floor(random() * 40));
      const described = paths.map(path => ({ path, folder: random() < 0.5 }));
      assert.deepEqual(outermost(described), previousOutermost(described), `outermost round ${round}`);
      const objects = paths.map(path => Object.assign(random() < 0.5 ? new TFolder() : new TFile(), { path }));
      if (objects.length > 2) objects.push(objects[0]);
      assert.deepEqual(outermostItems(objects), previousOutermostItems(objects), `outermostItems round ${round}`);
    }
  });

  it("finding the outermost items of a large drop reads each path a bounded number of times", () => {
    let reads = 0;
    const counted = (path, folder) => {
      const item = folder ? new TFolder() : new TFile();
      Object.defineProperty(item, "path", { get: () => { reads++; return path; } });
      return item;
    };
    const items = [];
    for (let folder = 0; folder < 40; folder++) {
      items.push(counted(`Top/F${folder}`, true));
      for (let file = 0; file < 50; file++) items.push(counted(`Top/F${folder}/n${file}.md`, false));
    }
    const kept = outermostItems(items);
    assert.equal(kept.length, 40);
    assert.ok(reads <= items.length * 2, `${reads} path reads for ${items.length} items`);
    reads = 0;
    const described = outermost(items.map(item => ({ get path() { return item.path; }, folder: item instanceof TFolder })));
    assert.equal(described.length, 40);
    assert.ok(reads <= items.length * 2, `${reads} path reads for ${items.length} items`);
  });
});
