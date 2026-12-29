import assert from "node:assert/strict";
import { test } from "node:test";
import type { Vault } from "obsidian";
import type { HeldWhy } from "../../../src/contracts/sync.ts";
import { carriedMoves } from "../../../src/platform/pages/carried-moves.ts";
import { MemoryPages } from "../../kit/pages/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const seen = (raw: string) => (bytes: Uint8Array | null) => bytes !== null && new TextDecoder().decode(bytes) === raw;
const encode = (text: string) => new TextEncoder().encode(text);

interface FakeFile { path: string }
interface FakeFolder { path: string; children: (FakeFile | FakeFolder)[] }

function lab(initial: Record<string, string>, fold = false) {
  const kit = new MemoryPages({ clock: new Device(new World(1), []).clock });
  const key = (path: string) => fold ? path.toLowerCase() : path;
  const files = new Map<string, FakeFile>(), folderMap = new Map<string, FakeFolder>(), folders = new Set<string>(), log: string[] = [];
  let failOnMove: ((from: string, to: string) => Error | null) | null = null;
  function ensureFolder(dir: string): FakeFolder {
    const existing = folderMap.get(key(dir));
    if (existing) return existing;
    const node: FakeFolder = { path: dir, children: [] };
    folderMap.set(key(dir), node);
    folders.add(dir);
    const slash = dir.lastIndexOf("/");
    if (slash > 0) ensureFolder(dir.slice(0, slash)).children.push(node);
    return node;
  }
  function attach(item: FakeFile | FakeFolder) {
    const slash = item.path.lastIndexOf("/");
    if (slash > 0) {
      const parent = ensureFolder(item.path.slice(0, slash));
      if (!parent.children.includes(item)) parent.children.push(item);
    }
  }
  function detach(item: FakeFile | FakeFolder) {
    const slash = item.path.lastIndexOf("/");
    if (slash > 0) {
      const parent = folderMap.get(key(item.path.slice(0, slash)));
      if (parent) parent.children = parent.children.filter(child => child !== item);
    }
  }
  function seed(path: string, raw: string) {
    kit.seed(path, raw);
    const existing = files.get(key(path));
    if (existing) { existing.path = path; return; }
    const entry: FakeFile = { path };
    files.set(key(path), entry);
    attach(entry);
  }
  for (const [path, raw] of Object.entries(initial)) seed(path, raw);
  const file = (path: string) => files.get(key(path)) ?? null;
  const folder = (path: string) => folderMap.get(key(path)) ?? null;
  const abstract = (path: string) => file(path) ?? folder(path);
  const vault = {
    adapter: {
      exists: async (path: string) => !!abstract(path),
      readBinary: async (path: string) => encode(kit.readRaw(file(path)!.path)!).buffer,
    },
    getAbstractFileByPath: abstract,
    getFileByPath: file,
    async createFolder(path: string) { ensureFolder(path); },
    async rename(source: FakeFile | FakeFolder, to: string) {
      const from = source.path;
      const err = failOnMove?.(from, to);
      if (err) throw err;
      assert.equal(abstract(to) === null, true, "never replace a destination");
      if (fold && to.includes("/")) {
        const parent = to.slice(0, to.lastIndexOf("/"));
        const exactParent = folder(parent);
        if (exactParent && exactParent.path !== parent) {
          throw Object.assign(new Error("Destination folder casing mismatch: " + parent + " vs " + exactParent.path), { code: "EEXIST" });
        }
      }
      assert.equal(kit.origins.consume(to, "moved").is, "carrier");
      log.push(from + ":" + to);
      if ("children" in source) {
        detach(source);
        const descFiles = [...files.values()].filter(f => f.path.startsWith(from + "/"));
        const descFolders = [...folderMap.values()].filter(d => d === source || d.path.startsWith(from + "/"));
        for (const d of descFolders) { folderMap.delete(key(d.path)); folders.delete(d.path); }
        for (const f of descFiles) files.delete(key(f.path));
        for (const d of descFolders) {
          d.path = to + d.path.slice(from.length);
          folderMap.set(key(d.path), d);
          folders.add(d.path);
        }
        for (const f of descFiles) {
          const oldPath = f.path;
          const nextPath = to + oldPath.slice(from.length);
          assert.equal(kit.origins.consume(nextPath, "moved").is, "carrier");
          f.path = nextPath;
          files.set(key(nextPath), f);
          kit.rename(oldPath, nextPath);
        }
        attach(source);
        return;
      }
      detach(source);
      files.delete(key(from));
      files.set(key(to), source);
      source.path = to;
      attach(source);
      kit.rename(from, to);
    },
  } as unknown as Vault;
  const run = carriedMoves({ vault, origins: kit.origins, engine: kit.engine });
  const move = (pairs: [string, string][], verify = async () => {}, issue: (error: unknown) => HeldWhy = (error: unknown) => { throw error; }) => run(
    pairs.map(([from, to]) => ({ from, to, isSeen: seen(initial[from]!) })), verify, issue,
  );
  return { kit, move, run, seed, log, folders, setFail: (fn: typeof failOnMove) => { failOnMove = fn; } };
}

test("a chain moves tail first and a cycle keeps the same editors and undo", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async () => {
  const { kit, move, log } = lab({ "A.md": "a", "B.md": "b", "X.md": "x", "Y.md": "y" });
  const x = kit.openPane("X.md"), y = kit.openPane("Y.md");
  x.type("!", 1);
  const result = await move([["A.md", "B.md"], ["B.md", "C.md"], ["X.md", "Y.md"], ["Y.md", "X.md"]]);
  assert.deepEqual([...result.values()], [null, null, null, null]);
  assert.deepEqual(log.slice(0, 2), ["B.md:C.md", "A.md:B.md"]);
  assert.deepEqual([x.path, y.path, x.text, y.text], ["Y.md", "X.md", "x!", "y"]);
  assert.equal(x.undo(), true);
  assert.equal(x.text, "x");
  assert.deepEqual([...kit.files.keys()].filter(name => name.includes("Orbit kept")), []);
});

test("a case-only change crosses a free name on a case-insensitive disk", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async () => {
  const { kit, move, log } = lab({ "Note.md": "words" }, true);
  const pane = kit.openPane("Note.md");
  pane.type("!", 5);
  assert.equal((await move([["Note.md", "note.md"]])).get("Note.md"), null);
  assert.equal(log.length, 2);
  assert.deepEqual([pane.path, pane.text, kit.readRaw("note.md")], ["note.md", "words!", "words"]);
});

test("composition holds a rename; a compatible text then joins unsaved words at the new path", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async () => {
  const raw = "first\n\nlast\n", from = "First.md", to = "Folder/Other.md";
  const { kit, move, folders } = lab({ [from]: raw });
  const pane = kit.openPane(from);
  pane.setComposing(true);
  assert.equal((await move([[from, to]])).get(from), "open");
  assert.equal(pane.path, from);
  pane.setComposing(false);
  pane.type(" here", 5);
  assert.equal((await move([[from, to]])).get(from), null);
  assert.equal(pane.path, to);
  assert.equal(folders.has("Folder"), true);
  assert.equal(await kit.engine.note(to, seen(raw), encode("first\n\nlast there\n")), true);
  assert.equal(pane.text, "first here\n\nlast there\n");
  await kit.save(to);
  assert.equal(kit.readRaw(to), pane.text);
});

test("a destination that appears during verification and a changed source both stay local", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async () => {
  const { kit, move, seed, log } = lab({ "A.md": "a", "B.md": "b" });
  const result = await move([["A.md", "Other.md"], ["B.md", "New.md"]], async () => {
    seed("Other.md", "mine");
    seed("B.md", "later");
  });
  assert.deepEqual([...result.values()], ["name", "busy"]);
  assert.deepEqual([kit.readRaw("A.md"), kit.readRaw("B.md"), kit.readRaw("Other.md")], ["a", "later", "mine"]);
  assert.equal(log.length, 0);
});

test("a folder of 500 notes changes names without a duplicate or a rewrite", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async () => {
  const pairs: [string, string][] = Array.from({ length: 500 }, (_, i) => ["Old/" + i + ".md", "New/" + i + ".md"]);
  const { kit, move, log } = lab(Object.fromEntries(pairs.map(([from]) => [from, from])));
  assert.equal((await move(pairs)).size, 500);
  assert.equal(log.length, 500);
  for (const [from, to] of pairs) {
    assert.equal(kit.readRaw(from), undefined);
    assert.equal(kit.readRaw(to), from);
  }
});

test("a rename chain A->B->C with B open and unsaved completes safely, and mid-chain typing rolls back", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async () => {
  const { kit, move, log } = lab({ "A.md": "alpha", "B.md": "beta" });
  const paneB = kit.openPane("B.md");
  paneB.type(" unsaved", 4);
  const result = await move([["A.md", "B.md"], ["B.md", "C.md"]]);
  assert.deepEqual([...result.values()], [null, null]);
  assert.deepEqual(log, ["B.md:C.md", "A.md:B.md"]);
  assert.equal(kit.readRaw("B.md"), "alpha");
  assert.equal(kit.readRaw("C.md"), "beta");
  assert.equal(paneB.path, "C.md");
  assert.equal(paneB.text, "beta unsaved");
  assert.equal(paneB.undo(), true);
  assert.equal(paneB.text, "beta");

  const second = lab({ "A.md": "alpha", "B.md": "beta" });
  const openB = second.kit.openPane("B.md");
  let step = 0;
  const aborted = await second.move([["A.md", "B.md"], ["B.md", "C.md"]], async () => {
    if (++step === 2) openB.type(" late", 4);
  });
  assert.deepEqual([...aborted.values()], ["open", "open"]);
  assert.equal(openB.path, "B.md");
  assert.equal(second.kit.readRaw("A.md"), "alpha");
  assert.equal(second.kit.readRaw("B.md"), "beta");
  assert.equal(second.kit.readRaw("C.md"), undefined);
});

test("a failed step in a swap rolls back the temporary file and succeeds on retry", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async () => {
  const { kit, move, setFail } = lab({ "X.md": "left", "Y.md": "right" });
  const paneY = kit.openPane("Y.md");
  let failOnce = true;
  setFail((from, to) => {
    if (failOnce && from === "X.md" && to === "Y.md") {
      failOnce = false;
      return Object.assign(new Error("busy"), { code: "EBUSY" });
    }
    return null;
  });
  const first = await move([["X.md", "Y.md"], ["Y.md", "X.md"]], async () => {}, error => (error as NodeJS.ErrnoException).code === "EBUSY" ? "busy" : "uncertain");
  assert.deepEqual([...first.values()], ["busy", "busy"]);
  assert.equal(paneY.path, "Y.md");
  assert.deepEqual([...kit.files.keys()].filter(name => name.includes("Orbit kept")), []);

  const retry = await move([["X.md", "Y.md"], ["Y.md", "X.md"]]);
  assert.deepEqual([...retry.values()], [null, null]);
  assert.equal(paneY.path, "X.md");
  assert.equal(kit.readRaw("X.md"), "right");
  assert.equal(kit.readRaw("Y.md"), "left");
});

test("a case-only folder rename renames the directory on a case-insensitive disk, handles nested folders, rolls back on failure, and holds with extra files", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async () => {
  const one = lab({ "Docs/A.md": "alpha", "Docs/B.md": "beta" }, true);
  const paneA = one.kit.openPane("Docs/A.md");
  paneA.type("!", 5);
  const res1 = await one.move([["Docs/A.md", "docs/A.md"], ["Docs/B.md", "docs/B.md"]]);
  assert.deepEqual([...res1.values()], [null, null]);
  assert.equal(one.folders.has("docs"), true);
  assert.equal(one.folders.has("Docs"), false);
  assert.equal(paneA.path, "docs/A.md");
  assert.equal(paneA.text, "alpha!");
  assert.equal(one.kit.readRaw("docs/A.md"), "alpha");
  assert.equal(one.kit.readRaw("docs/B.md"), "beta");

  const nested = lab({ "A/B/C.md": "deep" }, true);
  const res2 = await nested.move([["A/B/C.md", "a/b/c.md"]]);
  assert.deepEqual([...res2.values()], [null]);
  assert.equal(nested.folders.has("a"), true);
  assert.equal(nested.folders.has("a/b"), true);
  assert.equal(nested.folders.has("A"), false);
  assert.equal(nested.kit.readRaw("a/b/c.md"), "deep");

  const rollbackCase = lab({ "Docs/A.md": "alpha", "Docs/B.md": "beta" }, true);
  let failSecond = true;
  rollbackCase.setFail((from, to) => {
    if (failSecond && from.includes("Orbit kept") && to === "docs") {
      failSecond = false;
      return Object.assign(new Error("busy"), { code: "EBUSY" });
    }
    return null;
  });
  const res3 = await rollbackCase.move([["Docs/A.md", "docs/A.md"], ["Docs/B.md", "docs/B.md"]], async () => {}, error => (error as NodeJS.ErrnoException).code === "EBUSY" ? "busy" : "uncertain");
  assert.deepEqual([...res3.values()], ["busy", "busy"]);
  assert.equal(rollbackCase.folders.has("Docs"), true);
  assert.deepEqual([...rollbackCase.folders].filter(name => name.includes("Orbit kept")), []);

  const extra = lab({ "Docs/A.md": "alpha", "Docs/Local.md": "local" }, true);
  const res4 = await extra.move([["Docs/A.md", "docs/A.md"]]);
  assert.deepEqual([...res4.values()], ["name"]);
  assert.equal(extra.folders.has("Docs"), true);
});
