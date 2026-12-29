import assert from "node:assert/strict";
import { after, before, test, type TestContext } from "node:test";
import { EditorView } from "@codemirror/view";
import type { App } from "obsidian";
import { local } from "../../../src/platform/host/local.ts";
import type { Protection } from "../../../src/platform/host/protection.ts";
import { createObsidianPages, deviceClashes, deviceJournal, type Origin } from "../../../src/platform/pages/index.ts";
import { OriginTracker } from "../../../src/platform/services/index.ts";
import { Time } from "../../kernel/store/disk.ts";
import { MemoryPane } from "../../kit/pages/index.ts";

const path = "Notes/周记.md";
const old = "\uFEFF# 周记\r\n原话 🪷\r\n";
const added = "e\u0301 中文\r\n";
const next = old + added;
const origin: Origin = { is: "orbit", by: { person: "ada" }, module: "docmodel" };
const bytes = (s: string) => new TextEncoder().encode(s);
const fail = (code: string) => Object.assign(new Error(code), { code });
const keyRange = Object.getOwnPropertyDescriptor(globalThis, "IDBKeyRange");
before(() => {
  if (!keyRange) Object.assign(globalThis, { IDBKeyRange: { lowerBound: (lower: string) => ({ lower }) } });
});
after(() => { if (!keyRange) Reflect.deleteProperty(globalThis, "IDBKeyRange"); });

type Image = { raw: string; rows: Map<string, unknown>; ctime: number; mtime: number };
const at = new Time().now();
const initial = (): Image => ({ raw: old, rows: new Map(), ctime: at - 10, mtime: at });
type Fault = "quota" | "cleared" | "unavailable";
function profile(rows: Image["rows"], fault?: Fault) {
  const confirmed = new Set<string>();
  const db = {
    transaction(_store: string, mode: IDBTransactionMode, options?: IDBTransactionOptions) {
      if (fault === "unavailable") throw new DOMException("closed", "InvalidStateError");
      const changes = new Map<string, unknown>();
      const remove = new Set<string>();
      const reads = new Set<string>();
      const tx = {
        oncomplete: undefined as undefined | (() => void),
        onabort: undefined as undefined | (() => void),
        error: new DOMException("full", "QuotaExceededError"),
        commit() {},
        objectStore: () => ({
          transaction: tx,
          put: (value: unknown, key: string) => changes.set(key, structuredClone(value)),
          delete: (key: string) => remove.add(key),
          getAll(key: string) {
            const req = { result: rows.has(key) ? [structuredClone(rows.get(key))] : [], onsuccess: undefined as undefined | (() => void) };
            if (req.result.length) reads.add(key);
            queueMicrotask(() => req.onsuccess?.());
            return req;
          },
          openKeyCursor({ lower }: IDBKeyRange) {
            const keys = [...rows.keys()].filter(key => key >= lower).sort();
            const req: { result: null | { key: string; continue(): void }; onsuccess?: () => void } = { result: null };
            const step = () => {
              const key = keys.shift();
              req.result = key === undefined ? null : { key, continue: () => queueMicrotask(step) };
              req.onsuccess?.();
            };
            queueMicrotask(step);
            return req;
          },
        }),
      };
      setImmediate(() => {
        if (mode === "readwrite" && fault === "quota") return tx.onabort?.();
        for (const key of remove) { rows.delete(key); confirmed.delete(key); }
        for (const [key, value] of changes) {
          confirmed.delete(key);
          if (options?.durability === "strict") rows.set(key, value);
        }
        if (fault === "cleared") rows.clear();
        for (const key of reads) confirmed.add(key);
        tx.oncomplete?.();
      });
      return tx;
    },
  };
  const store = local(db as unknown as IDBDatabase, "vault", () => {});
  return { storage: () => store, verified: () => [...rows.keys()].some(key => confirmed.has(key)) };
}

type Hooks = {
  fault?: Fault;
  unreadable?: boolean;
  missing?: boolean;
  before?: () => void;
  write?: (raw: string) => void;
  keep?: Protection["keep"];
};
function boot(t: TestContext, image = initial(), hooks: Hooks = {}) {
  const { storage, verified } = profile(image.rows, hooks.fault);
  const clock = new Time();
  const lifetime = new AbortController();
  const file = { path, name: "周记.md", get stat() { return { ctime: image.ctime, mtime: image.mtime, size: bytes(image.raw).length }; } };
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const leaves: unknown[] = [];
  const cuts: Image[] = [];
  const verifiedAtWrite: boolean[] = [];
  const raw = () => {
    if (hooks.unreadable) throw fail("EIO");
    return image.raw;
  };
  const readBinary = async () => bytes(raw()).buffer;
  const replace = (value: string) => {
    verifiedAtWrite.push(verified());
    cuts.push(structuredClone({ ...image, raw: "", mtime: image.mtime + 1 }));
    if (hooks.write) hooks.write(value);
    else image.raw = value;
    image.mtime++;
  };
  const process = async (_file: unknown, transform: (before: string) => string) => {
    hooks.before?.();
    const before = raw(), value = transform(before);
    if (value !== before) replace(value);
    return value;
  };
  const find = (p: string) => !hooks.missing && p === file.path ? file : null;
  const app = {
    vault: {
      getAbstractFileByPath: find, getFileByPath: find,
      create: async (_p: string, value: string) => { hooks.missing = false; replace(value); return file; },
      readBinary, read: async () => raw().replace(/^\uFEFF/, ""), process,
      adapter: {
        readBinary, read: async () => raw(), process,
        stat: async (p: string) => find(p)?.stat ?? null, exists: async (p: string) => p === "Notes" || !!find(p),
        writeBinary: async (_p: string, value: ArrayBuffer) => replace(new TextDecoder("utf-8", { ignoreBOM: true }).decode(value)),
      },
      on: (name: string, fn: (...args: unknown[]) => void) => { listeners.set(name, fn); return {}; },
      offref() {},
    },
    workspace: {
      on: () => ({}), offref() {}, getLeavesOfType: () => leaves,
      iterateAllLeaves: (visit: (leaf: unknown) => void) => leaves.forEach(visit),
    },
  } as unknown as App;
  const options = {
    app, mobile: false, clock, journal: deviceJournal(storage), signal: lifetime.signal, origins: new OriginTracker(clock),
    clashes: deviceClashes(storage), protection: { excluded: () => false, check() {}, keep: hooks.keep ?? (async () => {}) },
    emit() {}, keptAside() {}, outlived() {},
  };
  const controller = createObsidianPages(options);
  t.after(() => controller.dispose());
  const append = (suffix = added, signal = lifetime.signal) => controller.service.turn(path, origin,
    now => ({ write: now.raw + suffix, then: saved => saved }), signal);
  const restart = () => controller.recover();
  return { append, restart, controller, journal: options.journal, image, file, listeners, leaves, cuts, verifiedAtWrite };
}

async function interrupted(t: TestContext) {
  const run = boot(t);
  assert.equal(await run.append(), true);
  assert.equal(run.image.raw, next);
  assert.ok(run.cuts[0], "the underlying write must have started");
  return run.cuts[0];
}

async function refused(result: Promise<boolean | null>) {
  const [outcome] = await Promise.allSettled([result]);
  assert.ok(outcome);
  if (outcome.status === "fulfilled") assert.notEqual(outcome.value, true, "Pages acknowledged a refused write");
  else assert.ok(outcome.reason instanceof Error && !(outcome.reason instanceof TypeError), String(outcome.reason));
}

for (const opened of [false, true]) test(`a right lost inside process leaves no journal or edit in a ${opened ? "visible" : "closed"} note`, async t => {
  let allowed = true;
  const run = boot(t, initial(), { before() { allowed = false; } });
  const before = old.slice(1).replaceAll("\r\n", "\n");
  const cm = Object.assign(new MemoryPane({ path, text: before, windowId: "main", onEdit() {}, onComposeEnd() {} }), {
    scrollSnapshot: () => EditorView.scrollIntoView(0),
  });
  if (opened) run.leaves.push({ view: {
    file: run.file, editor: { cm }, lastSavedData: old.slice(1),
    getViewType: () => "markdown", getViewData: () => cm.text, setViewData() {},
  } });
  assert.equal(run.controller.service.panes(path).length, opened ? 1 : 0);
  await assert.rejects(run.controller.service.turn(path, origin, now => ({
    write: now.raw + added,
    check() { if (!allowed) throw fail("not-allowed"); },
    then: saved => saved,
  }), new AbortController().signal), { code: "not-allowed" });
  assert.equal(run.image.raw, old);
  assert.equal(cm.text, before);
  assert.equal(run.image.rows.size, 0);
  assert.equal(run.cuts.length, 0);
});

test("a dropped transaction, a cleared journal or a closed database stops the write before truncation", async t => {
  for (const fault of ["quota", "cleared", "unavailable"] as const) {
    const run = boot(t, initial(), { fault });
    await refused(run.append());
    assert.equal(run.cuts.length, 0, fault);
    assert.equal(run.image.raw, old, fault);
  }
});

test("strict readback precedes truncation and a second stop in recovery still leaves an exact copy", async t => {
  const first = boot(t);
  assert.equal(await first.append(), true);
  assert.deepEqual(first.verifiedAtWrite, [true]);
  assert.ok(first.cuts[0]);
  const second = boot(t, first.cuts[0]);
  await second.restart();
  assert.ok(second.cuts[0], "the first restart did not repair the empty file");
  const third = boot(t, second.cuts[0]);
  await third.restart();
  assert.ok([old, next].includes(third.image.raw), JSON.stringify(third.image.raw));
});

test("power loss can flush the truncation but lose buffered file data even after successful readback", async t => {
  const run = boot(t);
  assert.equal(await run.append(), true);
  assert.equal(run.image.raw, next);
  const cold = boot(t, structuredClone({ ...run.image, raw: "" }));
  await cold.restart();
  assert.ok([old, next].includes(cold.image.raw), "disk is empty after journal cleanup");
});

test("core-109: a later timestamp on a partial append keeps the exact original until recovery is offered", async t => {
  const cut = await interrupted(t);
  const prefix = old + "e\u0301";
  const copies: Uint8Array[] = [];
  const run = boot(t, { ...cut, raw: prefix, mtime: at + 40 }, {
    async keep(name, original, reason) {
      assert.deepEqual([name, reason], [path, "restore"]);
      copies.push(original);
      return "original";
    },
  });
  const { kept } = await run.restart();
  assert.equal(run.image.raw, prefix);
  assert.deepEqual(copies, [bytes(old)]);
  assert.deepEqual(kept.map(copy => copy.id), ["original"]);
  assert.equal((await run.journal.all()).length, 1);
  await kept[0]!.told();
  assert.equal((await run.journal.all()).length, 0);
});

test("a later sync edit survives stale recovery, including a deliberate shortening to the same heading", async t => {
  const cut = await interrupted(t);
  const racing = boot(t, structuredClone(cut), { before: () => { racing.image.raw = "saved by Sync"; racing.image.mtime = at + 41; } });
  await racing.restart();
  assert.equal(racing.image.raw, "saved by Sync");
  for (const edit of ["A newer note from the phone\r\n", "\uFEFF# 周记\r\n"]) {
    const run = boot(t, { ...structuredClone(cut), raw: edit, mtime: at + 40 });
    await run.restart();
    assert.equal(run.image.raw, edit);
  }
});

test("a locked file, a full disk after truncation and an acknowledged short write cannot produce a false save", async t => {
  for (const fault of ["EACCES", "ENOSPC", "short", "unchanged"]) {
    const image = initial();
    let failed = false;
    const run = boot(t, image, { write: value => {
      if (failed) { image.raw = value; return; }
      failed = true;
      if (fault === "unchanged") return;
      if (fault !== "EACCES") image.raw = "";
      if (fault !== "short") throw fail(fault);
    } });
    const [result] = await Promise.allSettled([run.append()]);
    assert.ok(failed, fault);
    const saved = result?.status === "fulfilled" && result.value === true;
    assert.equal(image.raw, saved ? next : old, fault);
  }
});

test("a cloud file unreadable on the first restart can still recover when it comes back online", async t => {
  const cut = await interrupted(t);
  const offline = boot(t, cut, { unreadable: true });
  const [result] = await Promise.allSettled([offline.restart()]);
  assert.equal(offline.cuts.length, 0);
  const online = boot(t, structuredClone(cut));
  await online.restart();
  assert.ok([old, next].includes(online.image.raw), "lost the only readable copy while offline");
  if (result.status === "rejected") assert.fail("one offline note stopped startup: " + result.reason);
});

test("a composing editor opened during a closed turn retains its unsaved words", { timeout: 3000 }, async t => {
  const stop = new AbortController();
  const draft = "原话与拼音输入";
  const cm = new MemoryPane({ path, text: draft, windowId: "side", onEdit() {}, onComposeEnd() {} });
  cm.composing = true;
  const run = boot(t, initial(), { before() {
    run.leaves.push({ view: {
      file: run.file, editor: { cm }, lastSavedData: old.slice(1),
      getViewType: () => "markdown", getViewData: () => cm.text, setViewData() {},
    } });
    setImmediate(() => stop.abort());
  } });
  await refused(run.append(added, stop.signal));
  assert.equal(run.controller.service.panes(path).length, 1);
  assert.equal(cm.text, draft);
  assert.equal(run.image.raw, old);
});

test("queued turns stay with the renamed note; a crash cannot replay into a new empty file at its old path", async t => {
  let snapshot: Image | undefined;
  const run = boot(t, initial(), { before() {
    if (snapshot) return;
    run.file.path = "Notes/Moved.md";
    run.listeners.get("rename")!(run.file, path);
    snapshot = structuredClone({ ...run.image, raw: "", ctime: at + 50, mtime: at + 50 });
  } });
  const results = await Promise.allSettled([run.append("A"), run.append("B")]);
  assert.ok(snapshot);
  const saved = results.map((result, i) => result.status === "fulfilled" && result.value ? "AB"[i] : "").join("");
  assert.equal(run.image.raw, old + saved);
  const missing = boot(t, structuredClone(snapshot), { missing: true });
  const reused = boot(t, structuredClone(snapshot));
  await missing.restart();
  await reused.restart();
  assert.deepEqual({ recreated: missing.cuts.length, replacement: reused.image.raw }, { recreated: 0, replacement: "" });
});
