import assert from "node:assert/strict";
import { test } from "node:test";
import {
  Orbit,
  Refusal,
  collection,
  contract,
  implement,
  operation,
  shape,
  text,
  writes,
  type Host,
} from "../../../src/kernel/index.ts";
import { fileAccess } from "../../../src/platform/services/files.ts";

function memoryDisk(failOn?: string): Host["disk"] {
  const files = new Map<string, string>();
  return {
    async list(folder) {
      const prefix = folder ? folder + "/" : "";
      return [...files.keys()].filter(k => k.startsWith(prefix));
    },
    async read(path) { return files.get(path); },
    async write(path, value) {
      if (failOn && path === failOn) throw new Error("projection write failed");
      files.set(path, value);
    },
    async writeWhole(path, value) {
      if (failOn && path === failOn) throw new Error("projection write failed");
      files.set(path, value);
    },
    async flush() {},
    async rename(from, to) {
      const value = files.get(from);
      if (value !== undefined) {
        files.set(to, value);
        files.delete(from);
      }
    },
    async remove(path) { files.delete(path); },
    watch() {},
  };
}

function makeHost(disk = memoryDisk()): Host {
  return {
    disk,
    local: memoryDisk(),
    clock: {
      now: () => 1_700_000_000_000,
      wait(_ms, signal) {
        return new Promise<void>((_resolve, reject) => {
          if (signal.aborted) return reject(signal.reason);
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      },
      woke() {},
      async frame() {},
      async idle() {},
    },
    random: n => "b".repeat(n),
    async hash(value) { return String(value.length).padStart(20, "0"); },
  };
}

test("Orbit.open rejects duplicate collection ownership across modules", { tags: ["runtime.provider-ownership"] }, async () => {
  const shared = collection({
    id: "dup.items",
    feature: "runtime.provider-ownership",
    key: { id: text(32) },
    fields: { name: text(64) },
  });
  const first = contract({ id: "first", name: { zh: "一", en: "First" }, what: { zh: "一", en: "First" }, collections: [shared] });
  const second = contract({ id: "second", name: { zh: "二", en: "Second" }, what: { zh: "二", en: "Second" }, collections: [shared] });

  await assert.rejects(
    () => Orbit.open(
      makeHost(),
      [
        { of: first, load: async () => ({ default: () => ({}) }) },
        { of: second, load: async () => ({ default: () => ({}) }) },
      ],
      { workspace: { kind: "solo", name: "Test" } },
    ),
/two collections are called dup\.items/,
  );
});

test("files service rejects traversal, null-byte, and empty vault paths", { tags: ["host.safe-path"] }, async () => {
  const controller = new AbortController();
  const { service: files } = fileAccess(
    { signal: controller.signal },
    {
      all: () => [],
      notes: 0,
      get: () => undefined,
      read: async () => "",
      bytes: async () => new Uint8Array(),
      write: async () => true,
      move: async () => true,
      trash: async () => {},
    },
  );

  for (const bad of ["", "../outside.txt", "notes/../secret.txt", "a\0b.txt"]) {
    await assert.rejects(
      () => files.write(bad, null, "nope"),
      (err: unknown) => err instanceof Refusal && err.code === "invalid",
    );
  }
  await assert.rejects(
    () => files.write("Orbit-Ob/README.md", null, "nope"),
    (err: unknown) => err instanceof Refusal && err.code === "forbidden",
  );
});

test("failed derived projection write leaves authoritative Orbit-Ob/log record intact", { tags: ["store.projection-warning"] }, async () => {
  const disk = memoryDisk("Tasks.md");
  const item = collection({
    id: "proj.items",
    feature: "store.projection-warning",
    key: { id: text(32) },
    fields: { title: text(64) },
  });
  const createItem = operation({
    id: "proj.create",
    feature: "store.projection-warning",
    does: "write",
    agent: "may",
    name: { zh: "创建", en: "Create" },
    what: { zh: "创建记录", en: "Create record" },
    says: () => "Create record",
    input: shape({ id: text(32), title: text(64) }),
    writes: [writes(item, { create: true, fields: ["title"] })],
  });
  const mod = contract({
    id: "proj",
    name: { zh: "视图", en: "Proj" },
    what: { zh: "测试", en: "Test" },
    collections: [item],
    operations: { createItem },
  });
  const orbit = await Orbit.open(
    makeHost(disk),
    [{
      of: mod,
      load: async () => ({
        default: implement(mod, () => ({
          operations: {
            createItem: (tx, input) => {
              tx.create(item, { title: input.title }, { key: input.id });
            },
          },
        })),
      }),
    }],
    { workspace: { kind: "solo", name: "Test" } },
  );
  try {
    await orbit.me.call(createItem, { id: "t1", title: "Keep me safe" }, { press: orbit.press() });
    await assert.rejects(() => disk.write("Tasks.md", "# Tasks"), /projection write failed/);
    const logFiles = await disk.list("log");
    assert.ok(logFiles.length >= 1);
    const saved = orbit.store.lookUp.get(item, "t1");
    assert.equal(saved?.title, "Keep me safe");
  } finally {
    await orbit.close();
  }
});
