import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const core = require("../collab/core.js");
const layout = require("../collab/store-layout.js");
const vaultPaths = require("../collab/vault-paths.js");

function memoryAdapter(initialFiles = {}, dirs = []) {
  const files = new Map(Object.entries(initialFiles));
  const folders = new Set(dirs);
  const childrenOf = (folder) => {
    const norm = folder ? folder.replace(/\/+$/, "") : "";
    const prefix = norm ? `${norm}/` : "";
    const outFiles = [];
    const outFolders = new Set();
    for (const key of files.keys()) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      if (!rest.includes("/")) outFiles.push(key);
      else outFolders.add(`${prefix}${rest.split("/")[0]}`);
    }
    for (const d of folders) {
      if (!d.startsWith(prefix)) continue;
      const rest = d.slice(prefix.length);
      if (rest && !rest.includes("/")) outFolders.add(`${prefix}${rest}`);
    }
    return { files: outFiles, folders: [...outFolders] };
  };
  return {
    exists: async p => files.has(p) || folders.has(p),
    read: async p => {
      if (!files.has(p)) throw Object.assign(new Error(`ENOENT ${p}`), { code: "ENOENT" });
      return files.get(p);
    },
    write: async (p, content) => { files.set(p, content); },
    mkdir: async p => { folders.add(p); },
    remove: async p => { files.delete(p); },
    list: async p => childrenOf(p),
  };
}

function makeApp(adapter, root = "Collaboration") {
  const folderChildren = [{ name: root, children: [] }];
  return {
    vault: {
      adapter,
      getRoot: () => ({ children: folderChildren }),
      getAbstractFileByPath: p => (p === `${root}/store.json` ? { extension: "json" } : null),
    },
  };
}

describe("collab journal, store-layout, and vault-paths (V2-ARCH-02, V3-32, V3-34)", () => {
  it("resolves exact-first canonical Collaboration capitalization before lowercase fallback (V3-32)", async () => {
    layout.setStoreRoot(layout.ROOT);
    assert.equal(vaultPaths.resolveTop(["collaboration", "Collaboration"], "store"), "Collaboration");
    assert.equal(vaultPaths.resolveTop(["collaboration"], "store"), "collaboration");
    assert.equal(layout.canonicalPath("Collaboration/log/events/2026-11/x.json"), "collaboration/log/events/2026-11/x.json");

    const adapter = memoryAdapter({
      "Collaboration/store.json": JSON.stringify({ layout: 2 }),
    }, ["Collaboration", "collaboration"]);
    const app = makeApp(adapter, "Collaboration");
    const detected = await layout.layoutAt(adapter);
    assert.equal(detected, 2);
    assert.equal(layout.storeRootName(), "Collaboration");
    assert.equal(layout.layoutOf(app), 2);
  });

  it("exposes split core barrel exports and skips malformed purged receipts without blocking (V2-ARCH-02, V3-34)", async () => {
    assert.equal(typeof core.Journal, "function");
    assert.equal(typeof core.parseDecisionBlock, "function");
    assert.equal(typeof core.packIndex, "function");
    assert.ok(core.ROOT);

    const warnings = [];
    const badPath = "Collaboration/log/purged/not-valid-name.json";
    const badContentPath = "Collaboration/log/purged/11111111-1111-4111-8111-111111111111.json";
    const adapter = memoryAdapter({
      "Collaboration/store.json": JSON.stringify({ layout: 2 }),
      [badPath]: "{",
      [badContentPath]: '{"broken":true',
    }, ["Collaboration", "Collaboration/log", "Collaboration/log/purged"]);

    layout.setStoreRoot("Collaboration");
    layout.setLayout(2);
    const journal = new core.Journal({
      adapter,
      actor: "alice",
      checkIgnore: async () => false,
      logger: { warn: (event, data) => warnings.push({ event, data }) },
    });
    await journal.load();
    assert.deepEqual(journal.diagnostics, []);
    assert.ok(journal.notes.length >= 2);
    assert.equal(warnings.filter(w => w.event === "journal.receipt-skipped").length, 2);

    // Second load should not spam duplicate warnings for the same skipped receipt paths.
    await journal.load();
    assert.equal(warnings.filter(w => w.event === "journal.receipt-skipped").length, 2);

    // Sync conflict markers still surface as blocking diagnostics.
    const conflictPath = "Collaboration/log/events/2026-11/task_2026-11-10T00-00-00Z_abc_alice.json";
    await adapter.mkdir("Collaboration/log/events");
    await adapter.mkdir("Collaboration/log/events/2026-11");
    await adapter.write(conflictPath, "<<<<<<< HEAD\n{}");
    await assert.rejects(() => journal.load(), /Collaboration journal needs attention/);
    assert.ok(journal.diagnostics.some(item => item.path === conflictPath));
  });
});
