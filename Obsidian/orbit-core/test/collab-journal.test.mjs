import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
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

    await journal.load();
    assert.equal(warnings.filter(w => w.event === "journal.receipt-skipped").length, 2);

    const conflictPath = "Collaboration/log/events/2026-11/task_2026-11-10T00-00-00Z_abc_alice.json";
    await adapter.mkdir("Collaboration/log/events");
    await adapter.mkdir("Collaboration/log/events/2026-11");
    await adapter.write(conflictPath, "<<<<<<< HEAD\n{}");
    await assert.rejects(() => journal.load(), /Collaboration journal needs attention/);
    assert.ok(journal.diagnostics.some(item => item.path === conflictPath));
  });

  it("samples unchanged cached files cleanly via stat in verify() and flags mismatched content (PERF-02)", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-journal-verify-"));
    try {
      fs.mkdirSync(path.join(tmpRoot, ".obsidian/plugins/orbit-identity"), { recursive: true });
      fs.mkdirSync(path.join(tmpRoot, "Collaboration"), { recursive: true });
      fs.writeFileSync(path.join(tmpRoot, "Collaboration/store.json"), JSON.stringify({ layout: 2 }), "utf8");
      const toFs = p => path.join(tmpRoot, ...p.split("/"));
      const reads = [];
      const adapter = {
        getBasePath: () => tmpRoot,
        exists: async p => fs.existsSync(toFs(p)),
        stat: async p => { try { const st = fs.statSync(toFs(p)); return { size: st.size, mtime: st.mtimeMs }; } catch { return null; } },
        read: async p => {
          reads.push(p);
          return fs.readFileSync(toFs(p), "utf8");
        },
        write: async (p, text) => {
          fs.mkdirSync(path.dirname(toFs(p)), { recursive: true });
          fs.writeFileSync(toFs(p), text, "utf8");
        },
        mkdir: async p => { fs.mkdirSync(toFs(p), { recursive: true }); },
        remove: async p => { fs.rmSync(toFs(p), { force: true }); },
        list: async p => {
          const dir = toFs(p);
          if (!fs.existsSync(dir)) return { files: [], folders: [] };
          const outFiles = [], outFolders = [];
          for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const rel = p ? `${p}/${e.name}` : e.name;
            if (e.isDirectory()) outFolders.push(rel); else outFiles.push(rel);
          }
          return { files: outFiles, folders: outFolders };
        },
      };
      layout.setStoreRoot("Collaboration");
      layout.setLayout(2);

      const taskId = core.newId();
      const j1 = new core.Journal({ adapter, actor: () => "alice", externalTask: () => true, checkIgnore: async () => false });
      await j1.load();
      for (let i = 0; i < 20; i++) {
        await j1.mutate("comment", core.newId(), {
          taskId, text: `Comment ${i}`, deleted: false,
        });
      }
      await j1.dispose();

      reads.length = 0;
      const j2 = new core.Journal({ adapter, actor: () => "alice", externalTask: () => true, checkIgnore: async () => false });
      await j2.load();
      assert.equal(reads.length, 0);
      assert.equal(j2.looseFiles.size, 20);
      const differing = await j2.verify();
      assert.equal(differing, 0);
      assert.equal(reads.length, 2);

      const eventPath = [...j2.looseFiles.keys()][0];
      const orig = JSON.parse(fs.readFileSync(toFs(eventPath), "utf8"));
      orig.patch.text = "Tampered!";
      fs.writeFileSync(toFs(eventPath), JSON.stringify(orig), "utf8");
      j2.looseFiles.get(eventPath).unverified = true;
      const diffCount = await j2.verify();
      assert.equal(diffCount, 1);
      await j2.dispose();
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("decouples collab leaf modules so requiring them never pulls journal.js (PERF-03)", () => {
    const collabDir = path.resolve(__dirname, "../collab");
    const targets = ["notification-links.js", "placement.js", "activity.js", "people.js", "trajectory.js"];
    const journalPath = path.join(collabDir, "journal.js");
    const script = `
      const Module = require("node:module");
      const origLoad = Module._load;
      Module._load = function(request, parent, isMain) {
        if (request === "obsidian") return { Modal: class {}, ItemView: class {}, Component: class {}, Menu: class {}, Scope: class {}, TFile: class {}, Notice: class {}, SuggestModal: class {}, EditorSuggest: class {}, Platform: { isDesktop: true }, parseYaml: () => ({}), stringifyYaml: () => "", setIcon() {} };
        if (request === "@codemirror/view") return { ViewPlugin: { fromClass: () => ({}) }, Decoration: { none: [], set: l => l, mark: () => ({ range: () => ({}) }) }, keymap: { of: () => ({}) }, placeholder: () => ({}) };
        if (request === "@codemirror/state") return { StateEffect: { define: () => ({ of: v => ({ value: v }) }) }, Prec: { highest: x => x } };
        return origLoad.apply(this, arguments);
      };
      const targets = ${JSON.stringify(targets.map(f => path.join(collabDir, f)))};
      const journalPath = ${JSON.stringify(journalPath)};
      for (const t of targets) {
        for (const k of Object.keys(require.cache)) delete require.cache[k];
        require(t);
        if (require.cache[journalPath]) {
          throw new Error(t + " pulled journal.js!");
        }
      }
    `;
    execFileSync(process.execPath, ["--input-type=commonjs", "-e", script], { encoding: "utf8" });
  });
});

describe("record limits", () => {
  it("the record validator enforces the exported limits: a title of RECORD_TITLE_MAX_CHARS characters, DECISION_OPTIONS_MAX options and option labels of OPTION_LABEL_MAX_CHARS characters, and not one more", () => {
    const { validateFields, RECORD_TITLE_MAX_CHARS, DECISION_OPTIONS_MAX, OPTION_LABEL_MAX_CHARS } = require("../collab/core-constants.js");
    assert.deepEqual([RECORD_TITLE_MAX_CHARS, DECISION_OPTIONS_MAX, OPTION_LABEL_MAX_CHARS], [300, 20, 200]);
    const options = count => Array.from({ length: count }, (_, index) => ({ id: `o${index}`, label: `Option ${index}` }));
    assert.doesNotThrow(() => validateFields("decision", { title: "x".repeat(RECORD_TITLE_MAX_CHARS) }));
    assert.throws(() => validateFields("decision", { title: "x".repeat(RECORD_TITLE_MAX_CHARS + 1) }));
    assert.doesNotThrow(() => validateFields("task", { title: "x".repeat(RECORD_TITLE_MAX_CHARS) }));
    assert.doesNotThrow(() => validateFields("decision", { options: options(DECISION_OPTIONS_MAX) }));
    assert.throws(() => validateFields("decision", { options: options(DECISION_OPTIONS_MAX + 1) }));
    assert.doesNotThrow(() => validateFields("decision", { options: [{ id: "a", label: "y".repeat(OPTION_LABEL_MAX_CHARS) }, { id: "b", label: "B" }] }));
    assert.throws(() => validateFields("decision", { options: [{ id: "a", label: "y".repeat(OPTION_LABEL_MAX_CHARS + 1) }, { id: "b", label: "B" }] }));
  });
});
