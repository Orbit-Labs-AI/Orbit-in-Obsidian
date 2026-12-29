import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { crc32, inflateRawSync } from "node:zlib";
import { archive } from "../../../../src/modules/export/markdown/archive.ts";
import { planNames, relativeLink } from "../../../../src/modules/export/markdown/names.ts";
import type { MarkdownBundle } from "../../../../src/modules/export/markdown/parts.ts";

test("export.markdown: preserve subfolders, but never a vault prefix, device name or conflicting spelling", { tags: ["export.markdown"] }, () => {
  const paths = ["Vault/Ports/CON.md", "Vault/Ports/Con.md", "Vault/Assets/计划.md", "Vault/Ports/Café.md", "Vault/Ports/Cafe\u0301.md"];
  const names = planNames(paths, "Harbour guide", true);
  assert.deepEqual(paths.map(path => names.notes.get(path)), ["Ports/_CON.md", "Ports/_Con 2.md", "Assets 2/计划.md", "Ports/Café.md", "Ports/Café 2.md"]);
  const file = names.attachment("Secrets/Old/Pasted image 20261229.png", paths[0]!);
  assert.equal(file, "assets/_CON 1.png");
  assert.equal(names.attachment("Secrets/Old/Pasted image 20261229.png", paths[3]!), file);
  assert.equal(names.attachment("Private/Tide maps.png", paths[0]!), "assets/Tide maps.png");
  assert.equal(names.attachment("Maps/Tide Maps.png", paths[0]!), "assets/Tide Maps 2.png");
  assert.equal(relativeLink("Ports/Café.md", "assets/潮 (1)#.png"), "../assets/%E6%BD%AE%20%281%29%23.png");
});

test("export.markdown: a single note and a merged book have an adjacent, portable assets folder", { tags: ["export.markdown"] }, () => {
  for (const sources of [["Notes/Harbour guide.md"], ["a.md", "b.md"]]) {
    const names = planNames(sources, "Harbour guide", false);
    assert.equal(names.notes.get(sources[0]!), "Harbour guide.md");
    assert.equal(names.attachment("Pictures/Pasted image 1.jpg", sources[0]!), "Harbour guide.assets/Harbour guide 1.jpg");
    assert.equal(names.attachment("Pictures/a:b.png", sources[0]!), "Harbour guide.assets/a b.png");
  }
});

const watch = { signal: new AbortController().signal, onProgress() {} };
const picture = new Uint8Array([137, 80, 78, 71, 0, 255]);
const bundle: MarkdownBundle = {
  name: "港口", texts: [{ to: "港口.md", text: "# 港口\n" }],
  files: [{ to: "港口.assets/图.png", bytes: picture.length, read: async () => picture }],
  notes: [], stays: [], addresses: [], missing: [],
};

test("export.markdown: Explorer can read each UTF-8 central record, offset, CRC and raw DEFLATE body; unzip accepts the result", { tags: ["export.markdown"] }, async t => {
  const bytes = await archive(bundle, watch);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u16 = (i: number) => view.getUint16(i, true), u32 = (i: number) => view.getUint32(i, true);
  const end = bytes.length - 22;
  assert.equal(u32(end), 0x06054b50);
  assert.equal(u16(end + 10), 2);
  let cursor = u32(end + 16);
  const entries = new Map<string, Uint8Array>();
  for (let i = 0; i < 2; i++) {
    assert.equal(u32(cursor), 0x02014b50);
    const offset = u32(cursor + 42), length = u16(cursor + 28);
    assert.equal(u32(offset), 0x04034b50);
    assert.equal(u16(cursor + 8) & 0x800, 0x800);
    assert.equal(u16(offset + 6), u16(cursor + 8));
    assert.equal(u16(cursor + 10), 8);
    const name = new TextDecoder().decode(bytes.slice(cursor + 46, cursor + 46 + length));
    assert.equal(new TextDecoder().decode(bytes.slice(offset + 30, offset + 30 + length)), name);
    const start = offset + 30 + length + u16(offset + 28);
    const restored = inflateRawSync(bytes.subarray(start, start + u32(cursor + 20)));
    assert.equal(crc32(restored), u32(cursor + 16));
    assert.equal(restored.length, u32(cursor + 24));
    entries.set(name, new Uint8Array(restored));
    cursor += 46 + length + u16(cursor + 30) + u16(cursor + 32);
  }
  assert.equal(cursor, end);
  assert.equal(new TextDecoder().decode(entries.get("港口.md")), "# 港口\n");
  assert.deepEqual(entries.get("港口.assets/图.png"), picture);
  if (process.platform !== "win32") {
    const dir = await mkdtemp(join(tmpdir(), "orbit-markdown-"));
    t.after(() => rm(dir, { recursive: true }));
    const file = join(dir, "港口.zip");
    await writeFile(file, bytes);
    execFileSync("unzip", ["-tq", file], { timeout: 5000 });
  }
});

test("export.markdown: unsafe entry names and cancellation stop the archive before it reads an attachment", { tags: ["export.markdown"] }, async () => {
  let reads = 0;
  const files = [{ ...bundle.files[0]!, read: async () => { reads++; return picture; } }];
  for (const to of ["../x.md", "c:/x.md", "\\server\\x.md", "x/../out.md", "a//b.md", "/x.md", "p/NUL.txt", "p/b."]) {
    await assert.rejects(archive({ ...bundle, texts: [{ to, text: "no" }], files }, watch));
  }
  await assert.rejects(archive({ ...bundle, files }, { ...watch, signal: AbortSignal.abort() }), { name: "AbortError" });
  assert.equal(reads, 0);
});
