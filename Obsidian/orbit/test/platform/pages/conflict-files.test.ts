import assert from "node:assert/strict";
import { test } from "node:test";
import type { App } from "obsidian";
import type { ConflictVersion } from "../../../src/contracts/conflict.ts";
import type { Guard } from "../../../src/contracts/guard.ts";
import { digest, type Pages } from "../../../src/kernel/index.ts";
import { conflictAccess } from "../../../src/platform/pages/conflict-files.ts";
import { watchCopies } from "../../../src/platform/obsidian-sync/borrowed.ts";

const draft = "01234567-89ab-4def-8123-456789abcdef";
const by = { person: "ada" };
const encoder = new TextEncoder(), decoder = new TextDecoder();
function setup(path: string, text = "a") {
  const disk = new Map([[path, encoder.encode(text)]]);
  const edited = { typed: "", composing: false, fail: false, replaces: 0, backups: 0 };
  const entries = new Map<string, { path: string }>();
  const opened: string[] = [];
  const app = { vault: {
    getFileByPath(name: string) {
      if (!disk.has(name)) return null;
      if (!entries.has(name)) entries.set(name, { path: name });
      return entries.get(name);
    },
    adapter: { exists: async (name: string) => [...disk.keys()].some(key => key.toLowerCase() === name.toLowerCase()) },
    readBinary: async ({ path }: { path: string }) => disk.get(path)!.slice().buffer,
    async createBinary(name: string, contents: ArrayBuffer) {
      if (disk.has(name)) throw new Error("occupied");
      disk.set(name, new Uint8Array(contents));
      return { path: name };
    },
    async modifyBinary({ path }: { path: string }, contents: ArrayBuffer) { disk.set(path, new Uint8Array(contents)); },
    async trash({ path }: { path: string }) { disk.delete(path); },
  }, workspace: { getLeavesOfType: () => [], on: () => ({}), offref() {}, setActiveLeaf() {},
    getLeaf(mode: string) { return { async openFile(file: { path: string }) { opened.push(mode + ":" + file.path); } }; },
  } } as unknown as App;
  const guard = { generation: 1, privacy: () => "shared", async beforeWrite() {
    edited.backups++;
    if (edited.fail) throw new Error("no space");
  } } as unknown as Guard;
  const pages: Pages = {
    panes: () => edited.composing ? [{ composing: true } as ReturnType<Pages["panes"]>[number]] : [],
    async turn(path, _, work) {
      const step = work({ path, raw: decoder.decode(disk.get(path)) + edited.typed, panes: [] });
      if (step.write !== null) { edited.replaces++; disk.set(path, encoder.encode(step.write)); edited.typed = ""; }
      return step.then(true);
    },
  };
  const drafts = new Map([[draft, JSON.stringify({ id: draft, path: "A.md" })]]);
  const life = new AbortController(), { signal } = life;
  const service = conflictAccess({ app, pages, signal, now: () => 0, check() {},
    clashes: { all: async () => [...drafts.values()], remove: async id => { drafts.delete(id); } },
  });
  const stop = service.connect(async () => [], () => {}, () => guard);
  const inspect = (name = path) => service.inspect(name, by, signal);
  const replace = (seen: ConflictVersion, value: string | null) => service.replace(path, seen, value === null ? null : encoder.encode(value), by, signal);
  return { signal, stop, service, disk, edited, drafts, inspect, replace, opened };
}

test("the native Sync log, not a lookalike name or an old entry, attests a conflict copy", { tags: ["sync.conflict-copies"] }, () => {
  let tell = () => {}, now = 100, released = 0;
  const note = "Plan.md", record = { info: "Conflicted copy stored", type: "merge", file: note, ts: now };
  const native = {
    conflictAction: "conflict", syncLog: [record],
    on(_: string, event: () => void) { tell = event; return {}; },
    offref() { released++; },
  };
  const app = { internalPlugins: { plugins: { sync: { enabled: true, instance: native } } } };
  const watcher = watchCopies(app, () => now);
  assert.equal(watcher.has(note), false);
  native.syncLog.push({ ...record, type: "skip" }); tell();
  assert.equal(watcher.has(note), false);
  native.syncLog.push({ ...record }); tell();
  assert.equal(watcher.has("Elsewhere.md"), false);
  assert.equal(watcher.has(note), true);
  now += 60_000;
  assert.equal(watcher.has(note), false);
  watcher.stop();
  assert.equal(released, 1);
  assert.equal(watchCopies({}, () => now).has(note), false);
});

test("a preserved binary uses a portable, bounded name and verifies bytes without overwriting another copy", { tags: ["sync.conflict-copies"] }, async () => {
  const path = "Notes/" + "海".repeat(72) + ".bin";
  const s = setup(path);
  const data = new Uint8Array([0, 255, 4, 7]); s.disk.set(path, data);
  const version = { ...await s.inspect(), by: { person: "NUL /?* : ", device: null, at: "2026-12-29T00:00:00.000Z" } } as ConflictVersion;
  const first = await s.service.preserve(path, version, s.signal);
  assert.ok(encoder.encode(first.path).length <= 240);
  assert.ok(!/[\\:*?"<>|]/.test(first.path));
  assert.deepEqual(s.disk.get(first.path), data);
  s.disk.set(first.path, encoder.encode("keep"));
  const next = await s.service.preserve(path, version, s.signal);
  assert.notEqual(first.path, next.path);
  assert.equal(decoder.decode(s.disk.get(first.path)), "keep");
  assert.equal((await s.inspect(next.path)).sum, version.sum);
  await assert.rejects(s.inspect("../outside.bin"));
  s.stop();
});

test("two large copies open beside one another only for the reviewed bytes", { tags: ["sync.conflict-copies", "sync.conflict-card"] }, async () => {
  const s = setup("A.png");
  s.disk.set("B.png", encoder.encode("b"));
  const a = { path: "A.png", sum: (await s.inspect()).sum! }, b = { path: "B.png", sum: (await s.inspect("B.png")).sum! };
  await s.service.beside!(a, b, s.signal);
  assert.deepEqual(s.opened, ["tab:A.png", "split:B.png"]);
  s.disk.set("B.png", encoder.encode("changed"));
  await assert.rejects(s.service.beside!(a, b, s.signal), { code: "stale" });
  assert.equal(s.opened.length, 2);
  s.stop();
});

test("the live note, composition and a late edit decide what can be replaced; a failed backup changes nothing", { tags: ["sync.conflict-copies"] }, async () => {
  const s = setup("Meeting.md", "today\r\n");
  s.edited.typed = "typed";
  const now = await s.inspect();
  assert.equal(decoder.decode(now.bytes!), "today\r\ntyped");
  s.edited.composing = true;
  await assert.rejects(s.inspect(), { code: "busy" });
  s.edited.composing = false;
  s.edited.typed += " later";
  assert.equal(await s.replace(now, "other"), false);
  s.edited.fail = true;
  await assert.rejects(s.replace(await s.inspect(), "other"), /no space/);
  assert.equal(s.edited.replaces, 0);
  s.edited.fail = false;
  assert.ok(await s.replace(await s.inspect(), "safe\r\n"));
  assert.equal(s.edited.replaces, 1);
  assert.equal(decoder.decode(s.disk.get("Meeting.md")), "safe\r\n");
  s.stop();
});

test("only a bound local record can be dismissed, and a disconnected join cannot manufacture a landing", { tags: ["sync.conflict-copies"] }, async () => {
  const s = setup("Note.md");
  const raw = s.drafts.get(draft)!;
  await assert.rejects(s.service.dismissLocal!(draft, digest(raw + " "), s.signal));
  assert.equal(s.drafts.size, 1);
  await s.service.dismissLocal!(draft, digest(raw), s.signal);
  assert.equal(s.drafts.size, 0);
  const one = { path: "Note.md", generation: "g", base: null, ours: await s.inspect(), theirs: await s.inspect() };
  s.stop();
  assert.deepEqual(await s.service.join([one], s.signal), [{ path: one.path, hold: "clash" }]);
});
