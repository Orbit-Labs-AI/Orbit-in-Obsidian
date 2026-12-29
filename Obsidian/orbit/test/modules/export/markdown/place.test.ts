import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { archive } from "../../../../src/modules/export/markdown/archive.ts";
import { createMarkdownPlace, type MarkdownBundle } from "../../../../src/platform/markdown-place.ts";
import { writeMarkdownFolder } from "../../../../src/platform/desktop/markdown-desktop.ts";

const bytes = new Uint8Array([137, 80, 78, 71]);
function bundle(count: number): MarkdownBundle {
  const files = Array.from({ length: count }, (_, i) => ({ to: "Harbour.assets/" + i + ".png", bytes: bytes.length, read: async () => bytes }));
  return { name: "Harbour", texts: [{ to: "Harbour.md", text: "# Harbour\n" }], files, notes: [], stays: [], addresses: [], missing: [] };
}
const watch = { signal: new AbortController().signal, onProgress() {} };
async function where(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "orbit-markdown-"));
  t.after(() => rm(root, { recursive: true }));
  return root;
}

test("export.markdown: two exports never mix folders or clobber existing text, even with a different case", { tags: ["export.markdown"] }, async t => {
  const root = await where(t);
  await writeFile(join(root, "harbour"), "foreign");
  const first = bundle(2);
  const one = await writeMarkdownFolder(first, root, watch);
  const two = await writeMarkdownFolder({ ...first, texts: [{ to: "Harbour.md", text: "# Other" }] }, root, watch);
  assert.equal(await readFile(join(root, "harbour"), "utf8"), "foreign");
  assert.equal(one[0], join(root, "Harbour 2", "Harbour.md"));
  assert.equal(two[0], join(root, "Harbour 3", "Harbour.md"));
  assert.equal(await readFile(one[0]!, "utf8"), "# Harbour\n");
  assert.equal(await readFile(two[0]!, "utf8"), "# Other");
  assert.deepEqual(new Uint8Array(await readFile(join(root, "Harbour 2/Harbour.assets/1.png"))), bytes);
});

test("export.markdown: cancellation or a failure at the last of forty pictures leaves no partial export", { tags: ["export.markdown"] }, async t => {
  const root = await where(t);
  const stop = new AbortController(), source = bundle(40);
  await assert.rejects(writeMarkdownFolder(source, root, {
    signal: stop.signal, onProgress(done, total) { if (done === total - 1) stop.abort(); },
  }), { name: "AbortError" });
  assert.deepEqual(await readdir(root), []);
  const full = Object.assign(new Error("disk full"), { code: "ENOSPC" });
  const files = source.files.map((file, index) => index !== 39 ? file : { ...file, async read(): Promise<never> { throw full; } });
  await assert.rejects(writeMarkdownFolder({ ...source, files }, root, watch), { code: "ENOSPC" });
  assert.deepEqual(await readdir(root), []);
  await assert.rejects(writeMarkdownFolder({ ...source, name: "../other" }, root, watch));
  assert.deepEqual(await readdir(root), []);
});

test("export.markdown: a phone creates one numbered archive in the vault and nothing on cancellation", { tags: ["export.markdown"] }, async () => {
  const writes: string[] = [], source = bundle(2);
  const vault = {
    adapter: { list: async () => ({ files: ["harbour.zip"], folders: [] }), exists: async () => false },
    async createBinary(path: string, bytes: ArrayBuffer) {
      assert.equal(new DataView(bytes).getUint32(0, true), 0x04034b50);
      writes.push(path);
    },
  };
  const place = createMarkdownPlace(async () => null, vault, archive);
  const to = await place.pick(source, "folder", "");
  assert.ok(to);
  assert.deepEqual(await place.write(source, "folder", to, watch), ["Harbour 2.zip"]);
  const stop = new AbortController();
  await assert.rejects(place.write(source, "archive", to, { signal: stop.signal, onProgress() { stop.abort(); } }), { name: "AbortError" });
  assert.deepEqual(writes, ["Harbour 2.zip"]);
});

test("export.markdown: a phone rechecks sharing after the destination was read", { tags: ["export.markdown"] }, async () => {
  let visible = true, writes = 0;
  const place = createMarkdownPlace(async () => null, {
    adapter: { list: async () => { visible = false; return { files: [], folders: [] }; }, exists: async () => false },
    async createBinary() { writes++; },
  }, archive);
  const source = { ...bundle(2), check() { if (!visible) throw new Error("private"); } };
  await assert.rejects(place.write(source, "archive", "/", watch), /private/);
  assert.equal(writes, 0);
});

test("export.markdown: an archive is replaced only through the matching, live save dialog", { tags: ["export.markdown"] }, async t => {
  const root = await where(t), to = join(root, "old.zip"), source = bundle(1);
  await writeFile(to, "kept");
  const place = createMarkdownPlace(async () => ({ pickFolder: async () => root, pickSavePath: async () => to }), {
    adapter: { list: async () => ({ files: [], folders: [] }), exists: async () => false },
    async createBinary() { assert.fail("no vault output"); },
  }, archive);
  await assert.rejects(place.write(source, "archive", to, watch));
  assert.equal(await readFile(to, "utf8"), "kept");
  assert.equal(await place.pick(source, "archive", ""), to);
  await writeFile(to, "changed elsewhere");
  await assert.rejects(place.write(source, "archive", to, watch));
  assert.equal(await readFile(to, "utf8"), "changed elsewhere");
  assert.equal(await place.pick(source, "archive", ""), to);
  await place.write(source, "archive", to, watch);
  assert.equal((await readFile(to)).readUInt32LE(), 0x04034b50);
});
