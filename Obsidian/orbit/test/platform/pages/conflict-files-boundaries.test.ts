import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import type { ConflictFiles, ConflictVersion } from "../../../src/contracts/conflict.ts";
import { createConflictFiles } from "../../../src/platform/pages/conflict-files.ts";

const by = { person: "lin" };
const signal = new AbortController().signal;
const version = (bytes: Uint8Array): ConflictVersion => ({
  bytes, sum: createHash("sha256").update(bytes).digest("hex"),
  by: { person: by.person, device: "tablet", at: new Date(1234).toISOString() },
});
const canvas = (text: string) => new TextEncoder().encode(JSON.stringify({
  nodes: [{ id: "ab1c2d3e4f506172", type: "text", x: 0, y: 0, width: 240, height: 100, text }], edges: [],
}));

function host(path: string, original: Uint8Array, open?: { bytes: Uint8Array }) {
  const disk = new Map([[path, original.slice()]]);
  const files: ConflictFiles = createConflictFiles({
    read: async (name: string) => disk.get(name)?.slice() ?? null,
    create: async (name: string, bytes: Uint8Array) => {
      if (disk.has(name)) return false;
      disk.set(name, bytes.slice());
      return true;
    },
    write: async (name: string, bytes: Uint8Array) => { disk.set(name, bytes.slice()); },
    canvas: (name: string) => name === path && open ? {
      getViewData: () => new TextDecoder().decode(open.bytes),
      setViewData: (text: string) => { open.bytes = new TextEncoder().encode(text); },
    } : null,
  });
  return { files, disk };
}

test("a retry after someone edits a binary conflict copy leaves their bytes at that path", { tags: ["sync.conflict-copies"] }, async () => {
  const path = "Scans/封面.png";
  const original = Uint8Array.of(0, 2, 255, 0);
  const other = version(Uint8Array.of(0, 5, 0, 3));
  const { files, disk } = host(path, original);
  const first = await files.preserve(path, other, signal);
  assert.deepEqual(disk.get(first.path), other.bytes);
  const handwritten = Uint8Array.of(0, 8, 8, 0);
  disk.set(first.path, handwritten.slice());
  const retried = await files.preserve(path, other, signal);
  assert.notEqual(first.path.toLowerCase(), retried.path.toLowerCase());
  assert.deepEqual(disk.get(first.path), handwritten);
  assert.deepEqual(disk.get(retried.path), other.bytes);
  assert.deepEqual(disk.get(path), original);
});

test("a canvas without a safe editing adapter keeps late typing instead of falling back to a whole-file write", { tags: ["sync.open-canvas-merge"] }, async () => {
  const path = "Notes/Board.canvas";
  const before = canvas("draft");
  const view = { bytes: before.slice() };
  const { files, disk } = host(path, before, view);
  const newer = canvas("draft 未保存");
  view.bytes = newer.slice();
  const accepted = await files.replace(path, version(before), canvas("remote"), by, signal).catch((error: unknown) => {
    assert.ok(error && typeof error === "object" && "code" in error && ["stale", "busy", "waiting", "open"].includes(String(error.code)));
    return false;
  });
  assert.equal(accepted, false);
  assert.deepEqual(view.bytes, newer);
  assert.deepEqual(disk.get(path), before);
});
