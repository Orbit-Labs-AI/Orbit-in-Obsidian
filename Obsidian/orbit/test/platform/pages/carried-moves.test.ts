import assert from "node:assert/strict";
import { test } from "node:test";
import type { Vault } from "obsidian";
import { carriedMoves } from "../../../src/platform/pages/carried-moves.ts";
import { MemoryPages } from "../../kit/pages/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const seen = (raw: string) => (bytes: Uint8Array | null) => bytes !== null && new TextDecoder().decode(bytes) === raw;
const encode = (text: string) => new TextEncoder().encode(text);

function lab(initial: Record<string, string>, fold = false) {
  const kit = new MemoryPages({ clock: new Device(new World(1), []).clock });
  const key = (path: string) => fold ? path.toLowerCase() : path;
  const files = new Map<string, { path: string }>(), folders = new Set<string>(), log: string[] = [];
  function seed(path: string, raw: string) {
    kit.seed(path, raw);
    files.set(key(path), { path });
  }
  for (const [path, raw] of Object.entries(initial)) seed(path, raw);
  const file = (path: string) => files.get(key(path)) ?? null;
  const vault = {
    adapter: {
      exists: async (path: string) => !!file(path) || folders.has(path),
      readBinary: async (path: string) => encode(kit.readRaw(file(path)!.path)!).buffer,
    },
    getAbstractFileByPath: file, getFileByPath: file,
    async createFolder(path: string) { folders.add(path); },
    async rename(source: { path: string }, to: string) {
      const from = source.path;
      assert.equal(file(to) === null, true, "never replace a destination");
      assert.equal(kit.origins.consume(to, "moved").is, "carrier");
      log.push(from + ":" + to);
      files.delete(key(from));
      files.set(key(to), source);
      source.path = to;
      kit.rename(from, to);
    },
  } as unknown as Vault;
  const run = carriedMoves({ vault, origins: kit.origins, engine: kit.engine });
  const move = (pairs: [string, string][], verify = async () => {}) => run(
    pairs.map(([from, to]) => ({ from, to, isSeen: seen(initial[from]!) })), verify, error => { throw error; },
  );
  return { kit, move, seed, log, folders };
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
