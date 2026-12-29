import assert from "node:assert/strict";
import { test } from "node:test";
import {
  Orbit,
  collection,
  contract,
  offer,
  settingsParts,
  text,
  type Health,
  type Host,
  type Item,
  type Line,
  type Lines,
  type Module,
  type PageData,
} from "../../../src/kernel/index.ts";
import {
  ensureStoreReadme,
  storeCatalog,
  storeInspection,
  storeLayout,
  storeModule,
  storeStatus,
  type StoreCollectionInfo,
  type StoreInspection,
  type StoreLogStats,
} from "../../../src/contracts/store.ts";
import {
  DEFAULT_LOG_LIMIT_BYTES,
  buildCapacity,
  buildStoreStatus,
  inspectOrbitStore,
  sanitizeStorePath,
} from "../../../src/modules/store/status.ts";
import { renderStoreReadme } from "../../../src/contracts/store-pages.ts";

function memoryDisk(): Host["disk"] {
  const files = new Map<string, string>();
  return {
    async list(folder) {
      const prefix = folder ? folder + "/" : "";
      return [...files.keys()].filter(k => k.startsWith(prefix));
    },
    async read(path) { return files.get(path); },
    async write(path, textValue) { files.set(path, textValue); },
    async writeWhole(path, textValue) { files.set(path, textValue); },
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

function makeHost(): Host {
  return {
    disk: memoryDisk(),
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
    random: n => "a".repeat(n),
    async hash(value) { return String(value.length).padStart(20, "0"); },
  };
}

function makeInspection(overrides: Partial<StoreInspection> = {}): StoreInspection {
  let readme: string | undefined;
  return {
    async health(): Promise<Health> {
      return { aside: [], missing: [], unwritten: 0, held: [] };
    },
    logStats(): StoreLogStats {
      return {
        files: 2,
        totalBytes: 4096,
        largestBytes: 2048,
        limitBytes: DEFAULT_LOG_LIMIT_BYTES,
        carrierKind: "obsidian-sync",
        tooMany: 0,
      };
    },
    collections(): readonly StoreCollectionInfo[] {
      return [{
        id: "task.items",
        name: { zh: "任务", en: "Tasks" },
        feature: "task.crud",
        owner: "task",
        place: "space",
        most: 50,
        ownerState: "running",
      }];
    },
    async legacyFolders() { return []; },
    async readReadme() { return readme; },
    async writeReadme(value) { readme = value; },
    ...overrides,
  };
}

const sampleCollection = collection({
  id: "demo.records",
  feature: "store.catalog",
  name: { zh: "示例记录", en: "Demo records" },
  key: { id: text(64) },
  most: 20,
  fields: { title: text(120) },
});

const sampleModuleContract = contract({
  id: "demo",
  name: { zh: "示例", en: "Demo" },
  what: { zh: "示例模块", en: "Demo module" },
  collections: [sampleCollection],
});

test("store.status reports quarantined aside records, causal gaps, held files, and redacts private paths in solo mode", { tags: ["store.held-records"] }, async () => {
  const inspection = makeInspection({
    async health() {
      return {
        aside: [
          { path: "log/dev-2/2026.jsonl", line: 12, why: "newer", says: { en: "newer", zh: "新版" } },
          { path: "private/log/secret-device/2026-01.jsonl", line: 4, why: "not-allowed", says: { en: "secret", zh: "私密" } },
          { path: "log/dev-3/cut.jsonl", why: "cut", says: { en: "cut", zh: "截断" } },
        ],
        missing: [
          { act: "dev-2:1", device: "dev-2", waiting: 3, since: "2026-12-28T00:00:00Z" },
        ],
        unwritten: 1,
        held: [
          { path: "private/log/my-secret-file.jsonl", why: "too-large", says: { en: "too large", zh: "过大" } },
        ],
      };
    },
  });

  const orbit = await Orbit.open(
    makeHost(),
    [{ of: storeModule, load: () => import("../../../src/modules/store/index.ts") }],
    {
      workspace: { kind: "solo", name: "SoloVault" },
      services: [offer(storeInspection, inspection)],
    },
  );

  try {
    const { out } = await orbit.me.call(storeStatus, {});
    assert.equal(out.healthy, false);
    assert.equal(out.aside.length, 3);
    assert.equal(out.missing.length, 1);
    assert.equal(out.held.length, 1);
    assert.equal(out.unwritten, 1);

    const privateAside = out.aside[1]!;
    assert.equal(privateAside.path, "private/log/");
    assert.equal(privateAside.line, undefined);
    assert.doesNotMatch(JSON.stringify(out), /secret-device|my-secret-file/);

    const serialized = JSON.stringify(out);
    assert.doesNotMatch(serialized, /teammate|colleague|maintainer|\bteam\b/i);
    assert.doesNotMatch(serialized, /团队|成员|维护者|同事/);
  } finally {
    await orbit.close();
  }
});

test("store.status reports capacity warning at 75% and limit at 100% while keeping closing allowed", { tags: ["store.capacity-limits"] }, () => {
  const ok = buildCapacity({
    files: 1,
    totalBytes: 1_000_000,
    largestBytes: 1_000_000,
    limitBytes: 5 * 1024 * 1024,
    carrierKind: "obsidian-sync",
  });
  assert.equal(ok.level, "ok");
  assert.equal(ok.closingAllowed, true);

  const warn = buildCapacity({
    files: 2,
    totalBytes: 4 * 1024 * 1024,
    largestBytes: 4 * 1024 * 1024,
    limitBytes: 5 * 1024 * 1024,
    carrierKind: "obsidian-sync",
  });
  assert.equal(warn.level, "warning");
  assert.equal(warn.utilizationPercent, 80);
  assert.equal(warn.closingAllowed, true);
  assert.match(warn.summary.en, /Closing decisions and resolving threads/);
  assert.match(warn.summary.zh, /结束决策与解决评论/);

  const limit = buildCapacity({
    files: 2,
    totalBytes: 6 * 1024 * 1024,
    largestBytes: 5 * 1024 * 1024,
    limitBytes: 5 * 1024 * 1024,
    carrierKind: "git",
  });
  assert.equal(limit.level, "limit");
  assert.equal(limit.utilizationPercent, 100);
  assert.equal(limit.closingAllowed, true);
  assert.equal(sanitizeStorePath("private/log/dev/a.jsonl"), "private/log/");
});

test("store.catalog and store.layout report live collections, legacy folders, and collection readiness", { tags: ["store.catalog", "store.layout-status", "store.collection-readiness"] }, async () => {
  const host = makeHost();
  let runningRef: { readonly orbit: Orbit; readonly host: Host } | undefined;
  const declared: Module[] = [
    { of: storeModule, load: () => import("../../../src/modules/store/index.ts") },
    { of: sampleModuleContract, load: async () => ({ default: () => ({}) }) },
  ];
  const inspection = inspectOrbitStore(
    () => runningRef,
    declared,
    async () => ["Collaboration", "Orbit/data"],
  );

  const orbit = await Orbit.open(host, declared, {
    workspace: { kind: "solo", name: "SoloVault" },
    services: [offer(storeInspection, inspection)],
  });
  runningRef = { orbit, host };

  try {
    const catalog = await orbit.me.call(storeCatalog, {});
    const demo = catalog.out.collections.find(item => item.id === "demo.records");
    const pending = catalog.out.collections.find(item => item.id === "store.pending-erases");
    assert.equal(catalog.out.collections.length, 2);
    assert.ok(demo && pending);
    assert.equal(demo.owner, "demo");
    assert.equal(demo.place, "space");
    assert.equal(demo.most, 20);
    assert.ok(demo.ownerState === "idle" || demo.ownerState === "running");
    assert.equal(pending.owner, "store");
    assert.equal(pending.place, "device");

    const layout = await orbit.me.call(storeLayout, {});
    assert.equal(layout.out.folder, "Orbit-Ob/");
    assert.equal(layout.out.layout, "unified-v1");
    assert.equal(layout.out.workspace, "solo");
    assert.deepEqual(layout.out.legacyFolders, ["Collaboration", "Orbit/data"]);
    assert.equal(layout.out.readiness.total, 2);
    assert.equal(layout.out.readiness.ready, 2);
    assert.equal(layout.out.readiness.unopened, 0);

    const statusWithUnopened = buildStoreStatus(
      { aside: [], missing: [], unwritten: 0, held: [] },
      inspection.logStats(),
      [{ ...catalog.out.collections[0]!, ownerState: "failed", ownerFailure: "init failed" }],
      true,
    );
    assert.equal(statusWithUnopened.healthy, false);
    assert.equal(statusWithUnopened.unopenedCollections.length, 1);
    assert.equal(statusWithUnopened.unopenedCollections[0]!.ownerFailure, "init failed");
  } finally {
    await orbit.close();
  }
});

test("store.ensure-readme writes bilingual Orbit-Ob/README.md without overwriting existing content", { tags: ["store.readme"] }, async () => {
  const host = makeHost();
  let runningRef: { readonly orbit: Orbit; readonly host: Host } | undefined;
  const declared: Module[] = [
    { of: storeModule, load: () => import("../../../src/modules/store/index.ts") },
  ];
  const inspection = inspectOrbitStore(() => runningRef, declared, async () => []);

  const orbit = await Orbit.open(host, declared, {
    workspace: { kind: "solo", name: "SoloVault" },
    services: [offer(storeInspection, inspection)],
  });
  runningRef = { orbit, host };

  try {
    const first = await orbit.me.call(ensureStoreReadme, {}, { press: orbit.press() });
    assert.deepEqual(first.out, { path: "Orbit-Ob/README.md", created: true });
    const written = await host.disk.read("README.md");
    assert.ok(written);
    assert.match(written, /# Orbit/);
    assert.match(written, /Do not edit or delete/);
    assert.doesNotMatch(written, /团队|成员|维护者|teammate|maintainer/i);

    await host.disk.write("README.md", "# Custom README\nKeep this.");
    const second = await orbit.me.call(ensureStoreReadme, {}, { press: orbit.press() });
    assert.deepEqual(second.out, { path: "Orbit-Ob/README.md", created: false });
    assert.equal(await host.disk.read("README.md"), "# Custom README\nKeep this.");

    const teamText = renderStoreReadme("team");
    assert.match(teamText, /shared and local records/);
  } finally {
    await orbit.close();
  }
});

test("store.state settings part emits item when healthy and todo when store issues exist", { tags: ["store.held-records"] }, async () => {
  let healthy = true;
  const inspection = makeInspection({
    async health() {
      return healthy
        ? { aside: [], missing: [], unwritten: 0, held: [] }
        : { aside: [{ path: "log/dev/bad.jsonl", why: "malformed", says: { en: "bad", zh: "损坏" } }], missing: [], unwritten: 0, held: [] };
    },
  });

  const orbit = await Orbit.open(
    makeHost(),
    [{ of: storeModule, load: () => import("../../../src/modules/store/index.ts") }],
    {
      workspace: { kind: "solo", name: "SoloVault" },
      services: [offer(storeInspection, inspection)],
    },
  );

  try {
    let entry: Item<PageData, Lines> | undefined;
    const stopItems = orbit.me.items(settingsParts, items => {
      entry = items.find(item => item.id === "store.state");
    });
    stopItems();
    assert.ok(entry);
    const draw = await entry.load();

    let lines: readonly Line[] = [];
    const stopHealthy = draw(orbit.me, next => { lines = next; });
    await new Promise(resolve => setTimeout(resolve, 0));
    stopHealthy?.();
    const toneOf = () => { const [line] = lines; return line?.kind === "state" ? line.tone : undefined; };
    assert.equal(toneOf(), "good");

    healthy = false;
    const stopBroken = draw(orbit.me, next => { lines = next; });
    await new Promise(resolve => setTimeout(resolve, 0));
    stopBroken?.();
    assert.equal(toneOf(), "warn");
  } finally {
    await orbit.close();
  }
});
