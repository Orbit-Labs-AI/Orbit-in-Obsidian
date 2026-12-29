import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Vault } from "obsidian";
import { carriedMoves } from "../../../../src/platform/pages/carried-moves.ts";
import { incomingNotes } from "../../../../src/platform/desktop/git-carrier/obsidian.ts";
import { MemoryPages } from "../../../kit/pages/index.ts";
import { simpleGuard } from "./simple-guard.ts";
import { clock, shared, type Side } from "./two.ts";

test("a pulled chain, swap and change of case reach Pages as pairs even for short files", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async t => {
  const initial = { "A.md": "first", "B.md": "second", "X.md": "left", "Y.md": "right", "Name.md": "case" };
  const { add, at, seed } = await shared(t, initial);
  const pairs: string[] = [];
  const ann = await add("Ann"), ben = await add("Ben", {
    async carriedMoves(batch) {
      pairs.push(...batch.map(({ from, to }) => from + ":" + to));
      return new Map(batch.map(({ from }) => [from, "open" as const]));
    },
  });
  await Promise.all([ann.now(), ben.now()]);
  await ann.remove("A.md");
  await ann.write("B.md", "first");
  await ann.write("C.md", "second");
  await ann.write("X.md", "right");
  await ann.write("Y.md", "left");
  await ann.now();
  await at(seed, "pull", "-q", "--ff-only", "origin", "main");
  await at(seed, "mv", "Name.md", "name.md");
  await at(seed, "commit", "-qm", "case");
  await at(seed, "push", "-q", "origin", "main");
  await ben.now();
  assert.deepEqual(pairs.sort(), ["A.md:B.md", "B.md:C.md", "Name.md:name.md", "X.md:Y.md", "Y.md:X.md"]);
  for (const [path, value] of Object.entries(initial)) assert.equal(await ben.read(path), value, path);
  assert.equal(await ben.read("C.md"), null);
});

for (const local of ["local", "one\n"]) {
  test("a taken destination keeps the old name across retries, with " + (local === "local" ? "different" : "identical") + " text", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async t => {
    const { add, open } = await shared(t);
    const host = { async carriedMoves() { return assert.fail("the destination is not clear"); } };
    const ann = await add("Ann"), ben = await add("Ben", host);
    await Promise.all([ann.now(), ben.now()]);
    await ben.write("Taken.md", local);
    await ann.remove("Plan.md");
    await ann.write("Taken.md", "one\n");
    await ann.now();
    await ben.now();
    await ben.now();
    await ben.stop();
    const again = await open("Ben", host);
    await again.now();
    assert.equal(await again.read("Taken.md"), local);
    assert.equal(await again.read("Plan.md"), "one\n");
    assert.equal(again.carrier.place("Plan.md")?.at, "held-back");
    assert.equal(again.carrier.place("Taken.md")?.why, "name");
  });
}

test("a host rename event does not postpone the text from the same pull", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async t => {
  const old = "first\nsecond\nthird\nfourth\nfifth\n", next = old + "sixth\n";
  const { add } = await shared(t, { "A.md": old });
  const ann = await add("Ann"), ben: Side = await add("Ben", {
    async carriedMoves(pairs) {
      const { from, to } = pairs[0]!;
      await rename(join(ben.root, from), join(ben.root, to));
      ben.carrier.touched(from);
      ben.carrier.touched(to);
      return new Map([[from, null]]);
    },
  });
  await Promise.all([ann.now(), ben.now()]);
  await ann.remove("A.md");
  await ann.write("B.md", next);
  await ann.now();
  await ben.now();
  assert.equal(await ben.read("B.md"), next);
  assert.equal(await ben.git("status", "--porcelain"), "");
});

test("when a canvas holds the tail of a chain, the head is not split off", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async t => {
  const { add } = await shared(t, { "A.canvas": "first", "B.canvas": "second" });
  const ann = await add("Ann"), ben = await add("Ben", {
    waits: path => path === "C.canvas" ? "open" : null,
    async carriedMoves() { return assert.fail("one destination is still open"); },
  });
  await Promise.all([ann.now(), ben.now()]);
  await ann.remove("A.canvas");
  await ann.write("B.canvas", "first");
  await ann.write("C.canvas", "second");
  await ann.now();
  assert.equal((await ben.now()).phase, "settled");
  assert.equal(await ben.read("A.canvas"), "first");
  assert.equal(await ben.read("B.canvas"), "second");
  assert.equal(ben.carrier.place("A.canvas")?.why, "open");
});

test("a failed step in a real Git swap rolls back Move (Orbit kept) and retry converges", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async t => {
  const { add } = await shared(t, { "X.md": "left", "Y.md": "right" });
  const kit = new MemoryPages({ clock: clock() });
  kit.seed("X.md", "left");
  kit.seed("Y.md", "right");
  const paneY = kit.openPane("Y.md");
  const ann = await add("Ann");
  let failSecond = true, benRoot = "";
  const map = new Map<string, { path: string }>([["X.md", { path: "X.md" }], ["Y.md", { path: "Y.md" }]]);
  const vault = {
    adapter: {
      exists: async (p: string) => map.has(p),
      readBinary: async (p: string) => new Uint8Array(await readFile(join(benRoot, p))).buffer,
    },
    getAbstractFileByPath: (p: string) => map.get(p) ?? null,
    getFileByPath: (p: string) => map.get(p) ?? null,
    async createFolder(p: string) { await mkdir(join(benRoot, p), { recursive: true }); },
    async rename(source: { path: string }, to: string) {
      const from = source.path;
      if (failSecond && from === "X.md" && to === "Y.md") {
        failSecond = false;
        throw Object.assign(new Error("busy"), { code: "EBUSY" });
      }
      await rename(join(benRoot, from), join(benRoot, to));
      map.delete(from);
      source.path = to;
      map.set(to, source);
      kit.rename(from, to);
    },
  } as unknown as Vault;
  const cm = carriedMoves({ vault, origins: kit.origins, engine: kit.engine });
  const ben = await add("Ben", {
    ...incomingNotes({ note: kit.engine.note.bind(kit.engine) }, () => false),
    carriedMoves: (pairs, verify) => cm(pairs.map(({ from, to }) => ({
      from, to, isSeen: b => b !== null && new TextDecoder().decode(b) === (from === "X.md" ? "left" : "right"),
    })), verify, error => (error as NodeJS.ErrnoException).code === "EBUSY" ? "busy" : "uncertain"),
  });
  benRoot = ben.root;
  await Promise.all([ann.now(), ben.now()]);
  await ann.write("X.md", "right");
  await ann.write("Y.md", "left");
  await ann.now();
  await ben.now();
  const afterFail = (await readdir(ben.root)).filter(f => !f.startsWith("."));
  assert.deepEqual(afterFail.filter(f => f.includes("Orbit kept")), []);
  assert.equal(paneY.path, "Y.md");
  await ben.now();
  const afterRetry = (await readdir(ben.root)).filter(f => !f.startsWith("."));
  assert.deepEqual(afterRetry.filter(f => f.includes("Orbit kept")), []);
  assert.equal(paneY.path, "X.md");
  assert.deepEqual([...ben.carrier.held()], []);
});

test("reopening after a crash mid-swap unwinds the journaled temporary file before scanning", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async t => {
  const { add, open: reopen } = await shared(t, { "X.md": "left", "Y.md": "right" });
  const ann = await add("Ann"), ben = await add("Ben");
  await Promise.all([ann.now(), ben.now()]);
  await ann.write("X.md", "right");
  await ann.write("Y.md", "left");
  await ann.now();
  await ben.stop();
  const temporary = "Move (Orbit kept 11111111-1111-1111-1111-111111111111).md";
  await rename(join(ben.root, "Y.md"), join(ben.root, temporary));
  await rename(join(ben.root, "X.md"), join(ben.root, "Y.md"));
  const landing = join(ben.root, ".git", ".orbit-landing");
  await mkdir(landing, { recursive: true });
  await writeFile(join(landing, "move.json"), JSON.stringify({
    temporary,
    steps: [
      { from: "Y.md", to: temporary },
      { from: "X.md", to: "Y.md" },
      { from: temporary, to: "X.md" },
    ],
  }));
  const again = await reopen("Ben");
  await again.now();
  const entries = (await readdir(ben.root)).filter(f => !f.startsWith("."));
  assert.deepEqual(entries.filter(f => f.includes("Orbit kept")), []);
  assert.equal(await again.read("X.md"), "right");
  assert.equal(await again.read("Y.md"), "left");
  assert.deepEqual([...again.carrier.held()], []);
});

test("an incoming case-only rename deferred by IME completes after compositionend without collapsing into a name clash", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async t => {
  const { add, at, seed } = await shared(t, { "Note.md": "hello\n" });
  const kit = new MemoryPages({ clock: clock() });
  kit.seed("Note.md", "hello\n");
  const pane = kit.openPane("Note.md");
  let benRoot = "";
  const ann = await add("Ann");
  const ben = await add("Ben", {
    ...incomingNotes({ note: kit.engine.note.bind(kit.engine) }, () => false),
    async carriedMoves(pairs) {
      if (pane.composing) return new Map(pairs.map(({ from }) => [from, "open" as const]));
      for (const { from, to } of pairs) {
        const tmp = from + ".tmp";
        await rename(join(benRoot, from), join(benRoot, tmp));
        await rename(join(benRoot, tmp), join(benRoot, to));
        kit.rename(from, to);
      }
      return new Map(pairs.map(({ from }) => [from, null]));
    },
  });
  benRoot = ben.root;
  await Promise.all([ann.now(), ben.now()]);
  await at(seed, "pull", "-q", "--ff-only", "origin", "main");
  await at(seed, "mv", "Note.md", "note.md");
  await at(seed, "commit", "-qm", "case");
  await at(seed, "push", "-q", "origin", "main");
  pane.setComposing(true);
  await ben.now();
  assert.equal(ben.carrier.place("Note.md")?.why, "open");
  pane.setComposing(false);
  ben.carrier.closed();
  for (const end = Date.now() + 8_000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 100))) {
    if (ben.carrier.place("note.md")?.at === "elsewhere") break;
  }
  const entries = (await readdir(ben.root)).filter(f => !f.startsWith("."));
  assert.equal(entries.includes("note.md"), true);
  assert.equal(ben.carrier.place("note.md")?.at, "elsewhere");
  assert.deepEqual([...ben.carrier.held()], []);
});

test("an outgoing case-only rename syncs cleanly unless the deletion is held", { tags: ["document.pulled-renames", "sync.skipped-files"] }, async t => {
  const { add, there } = await shared(t, { "Note.md": "hello\n" });
  const ann = await add("Ann");
  await ann.now();
  await rename(join(ann.root, "Note.md"), join(ann.root, "Note.tmp"));
  await rename(join(ann.root, "Note.tmp"), join(ann.root, "note.md"));
  ann.carrier.touched("Note.md");
  ann.carrier.touched("note.md");
  await ann.now();
  assert.deepEqual([...ann.carrier.held()], []);
  assert.equal(await there("note.md"), "hello");
  assert.equal(await there("Note.md"), null);

  const guarded = await shared(t, { "Keep.md": "stay\n" });
  const bob = await guarded.add("Bob", {
    guard: {
      ...simpleGuard,
      async going(files) { return new Map(files.filter(f => f.gone).map(f => [f.path, "many" as const])); },
    },
  });
  await bob.now();
  await rename(join(bob.root, "Keep.md"), join(bob.root, "Keep.tmp"));
  await rename(join(bob.root, "Keep.tmp"), join(bob.root, "keep.md"));
  bob.carrier.touched("Keep.md");
  bob.carrier.touched("keep.md");
  await bob.now();
  assert.equal(await guarded.there("keep.md"), null);
  assert.equal(await guarded.there("Keep.md"), "stay");
  assert.equal(bob.carrier.place("keep.md")?.why, "name");
});
