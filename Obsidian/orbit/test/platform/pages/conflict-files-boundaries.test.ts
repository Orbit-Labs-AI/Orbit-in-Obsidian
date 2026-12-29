import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { type TestContext } from "node:test";
import type { App } from "obsidian";
import type { ConflictVersion } from "../../../src/contracts/conflict.ts";
import type { Guard } from "../../../src/contracts/guard.ts";
import { conflictAccess } from "../../../src/platform/pages/conflict-files.ts";

const by = { person: "lin" };
const signal = new AbortController().signal;
const version = (bytes: Uint8Array): ConflictVersion => ({
  bytes, sum: createHash("sha256").update(bytes).digest("hex"),
  by: { person: by.person, device: "tablet", at: new Date(1234).toISOString() },
});
const canvas = (text: string) => new TextEncoder().encode(JSON.stringify({
  nodes: [{ id: "ab1c2d3e4f506172", type: "text", x: 0, y: 0, width: 240, height: 100, text }], edges: [],
}));

function host(t: TestContext, path: string, original: Uint8Array, open?: { bytes: Uint8Array }) {
  const disk = new Map([[path, original.slice()]]);
  const view = open && {
    file: { path },
    getViewData: () => new TextDecoder().decode(open.bytes),
    setViewData: (text: string) => { open.bytes = new TextEncoder().encode(text); },
  };
  const vault = {
    getFileByPath: (name: string) => disk.has(name) ? { path: name } : null,
    adapter: { exists: async (name: string) => disk.has(name) },
    readBinary: async (file: { path: string }) => disk.get(file.path)!.slice().buffer,
    async createBinary(name: string, bytes: ArrayBuffer) {
      if (disk.has(name)) throw new Error("occupied");
      disk.set(name, new Uint8Array(bytes.slice(0)));
      return { path: name };
    },
    async process(file: { path: string }, change: (old: string) => string) {
      const updated = change(new TextDecoder().decode(disk.get(file.path)));
      disk.set(file.path, new TextEncoder().encode(updated));
      return updated;
    },
  };
  const workspace = { getLeavesOfType: () => view ? [{ view }] : [], on: () => ({}), offref() {} };
  const app = { vault, workspace } as unknown as App;
  const guard = { generation: 0, privacy: () => "shared", async beforeWrite() {} } as unknown as Guard;
  const files = conflictAccess({
    app, signal, now: () => 1234, check() {},
    pages: { panes: () => [], turn: async () => assert.fail("not Markdown") },
    clashes: { all: async () => [], remove: async () => assert.fail("no local records") },
  });
  t.after(files.connect(async () => [], () => {}, () => guard));
  return { files, disk };
}

test("a retry after someone edits a binary conflict copy leaves their bytes at that path", { tags: ["sync.conflict-copies"] }, async t => {
  const path = "Scans/封面.png";
  const original = Uint8Array.of(0, 2, 255, 0);
  const other = version(Uint8Array.of(0, 5, 0, 3));
  const { files, disk } = host(t, path, original);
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

test("a canvas without a safe editing adapter keeps late typing instead of falling back to a whole-file write", { tags: ["sync.open-canvas-merge"] }, async t => {
  const path = "Notes/Board.canvas";
  const before = canvas("draft");
  const view = { bytes: before.slice() };
  const { files, disk } = host(t, path, before, view);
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
