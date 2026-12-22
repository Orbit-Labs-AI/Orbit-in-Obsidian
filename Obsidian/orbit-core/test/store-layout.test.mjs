import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { createSandbox } = require("../../orbit-collab-core/test/load.cjs");
const SOURCE = fileURLToPath(new URL("../collab/store-layout.js", import.meta.url));
const ROOT = "Collaboration", MARKER = `${ROOT}/store.json`;
const layout = require("../collab/store-layout.js");
const bundledCopy = () => createSandbox({}).require(SOURCE);
const turns = async (count = 20) => { for (let turn = 0; turn < count; turn++) await new Promise(resolve => setImmediate(resolve)); };
const ioError = code => Object.assign(new Error(`${code}: the disk did not answer`), { code });

function vaultApp({ marker = true, indexed = marker, folder = true } = {}) {
  const state = { root: ROOT, marker, indexed, folder, failing: false, looks: 0 };
  const handlers = new Map(), warnings = [], markerNow = () => `${state.root}/store.json`;
  const adapter = {
    exists: async target => !state.failing && target === markerNow() && state.marker,
    list: async target => {
      state.looks++;
      if (state.failing) throw ioError("EMFILE");
      if (target === "") return { files: [], folders: state.folder ? [state.root] : [] };
      return { files: state.marker ? [markerNow()] : [], folders: [] };
    },
  };
  const app = {
    vault: {
      adapter,
      getRoot: () => ({ children: state.indexed ? [{ name: state.root, children: [] }] : [] }),
      getAbstractFileByPath: target => (state.indexed && target === markerNow() ? { path: target, extension: "json" } : null),
      on: (name, handler) => { handlers.set(name, [...(handlers.get(name) || []), handler]); return { name, handler }; },
      offref: ref => { handlers.set(ref.name, (handlers.get(ref.name) || []).filter(handler => handler !== ref.handler)); },
    },
  };
  const plugin = () => {
    const cleanups = [];
    return { app, logger: { warn: (event, data) => warnings.push({ event, ...data }) }, registerEvent() {}, register: cleanup => cleanups.push(cleanup), unload: () => { for (const cleanup of cleanups.splice(0)) cleanup(); } };
  };
  const emit = (name, target) => { for (const handler of handlers.get(name) || []) handler({ path: target }); };
  const emitInTurn = async (name, target, old) => { for (const handler of handlers.get(name) || []) { handler({ path: target }, old); await turns(); } };
  return { app, state, warnings, plugin, emit, emitInTurn };
}

function startFrom(active) {
  layout.setStoreRoot(ROOT);
  layout.setLayout(active);
}

async function withTimers(run) {
  mock.timers.enable({ apis: ["setTimeout"] });
  try { await run(); } finally { mock.timers.reset(); }
}

describe("the store's layout on a device", () => {
  it("is followed without a trace on the plugin's own members, so a start step of the plugin that has the same name still runs", async () => {
    startFrom(1);
    const vault = vaultApp(), ran = [];
    class Plugin { layoutReady() { ran.push("own step"); } }
    const plugin = Object.assign(new Plugin(), vault.plugin());
    await layout.followLayout(plugin);
    plugin.layoutReady();
    assert.deepEqual(ran, ["own step"]);
    plugin.unload();
  });

  it("stays the one that Obsidian's index names when the disk does not answer once", () => withTimers(async () => {
    startFrom(1);
    const vault = vaultApp(), plugin = vault.plugin(), switches = [];
    vault.state.failing = true;
    assert.equal(await layout.followLayout(plugin, to => switches.push(to)), 2);
    await turns();
    assert.equal(layout.currentLayout(), 2);
    assert.deepEqual(switches, []);
    plugin.unload();
  }));

  it("stays confirmed when a later look at the disk fails, and the device looks again after 2, 10 and 60 seconds until the disk answers", () => withTimers(async () => {
    startFrom(1);
    const vault = vaultApp({ indexed: false }), plugin = vault.plugin();
    const check = layout.watchLayout(plugin);
    assert.equal(await check(), 2);
    vault.state.failing = true;
    assert.equal(await check(), 2);
    assert.equal(vault.warnings.length, 1);
    for (const wait of [2000, 10000, 60000, 60000]) {
      const before = vault.state.looks;
      mock.timers.tick(wait - 1);
      await turns();
      assert.equal(vault.state.looks, before, `no look before ${wait} ms`);
      mock.timers.tick(1);
      await turns();
      assert.ok(vault.state.looks > before, `a look after ${wait} ms`);
      assert.equal(layout.currentLayout(), 2);
    }
    assert.equal(vault.warnings.length, 1, "one record for the whole outage");
    vault.state.failing = false;
    mock.timers.tick(60000);
    await turns();
    const settled = vault.state.looks;
    mock.timers.tick(600000);
    await turns();
    assert.equal(vault.state.looks, settled, "no more looks once the disk has answered");
    plugin.unload();
  }));

  it("is not guessed while nothing is known: whoever waits for it waits until the disk answers", () => withTimers(async () => {
    startFrom(1);
    const vault = vaultApp({ indexed: false }), plugin = vault.plugin();
    vault.state.failing = true;
    let answer = 0;
    const waiting = layout.watchLayout(plugin)().then(value => { answer = value; });
    await turns();
    assert.equal(answer, 0);
    vault.state.failing = false;
    mock.timers.tick(2000);
    await turns();
    await waiting;
    assert.equal(answer, 2);
    plugin.unload();
  }));

  it("ends a wait for the disk when the plugin unloads", () => withTimers(async () => {
    startFrom(1);
    const vault = vaultApp({ indexed: false }), plugin = vault.plugin();
    vault.state.failing = true;
    const waiting = layout.watchLayout(plugin)();
    await turns();
    plugin.unload();
    assert.equal(await waiting, 1);
    const looks = vault.state.looks;
    mock.timers.tick(600000);
    await turns();
    assert.equal(vault.state.looks, looks);
  }));

  it("goes back to the old one only when the store's folder can be listed and holds no marker", async () => {
    startFrom(2);
    const vault = vaultApp(), plugin = vault.plugin(), switches = [];
    await layout.followLayout(plugin, to => switches.push(to));
    await turns();
    vault.state.marker = vault.state.indexed = false;
    vault.emit("delete", MARKER);
    await turns();
    assert.equal(layout.currentLayout(), 1);
    assert.deepEqual(switches, [1]);
    plugin.unload();
  });

  it("is not undone by a plugin that loads before Obsidian has indexed the vault", async () => {
    startFrom(1);
    const vault = vaultApp({ indexed: false }), first = vault.plugin(), second = vault.plugin();
    await layout.watchLayout(first)();
    assert.equal(layout.currentLayout(), 2);
    const later = bundledCopy();
    assert.equal(await later.followLayout(second), 2);
    assert.equal(layout.currentLayout(), 2);
    await turns();
    first.unload();
    second.unload();
  });

  it("reaches every plugin when it switches, although the plugins share the active layout", async () => {
    startFrom(1);
    const vault = vaultApp({ marker: false }), heard = [], plugins = [];
    for (const name of ["orbit-identity", "orbit-board", "orbit-notify", "orbit-comments", "orbit-sync"]) {
      const plugin = vault.plugin();
      plugins.push(plugin);
      await bundledCopy().followLayout(plugin, to => heard.push(`${name} ${to}`));
    }
    await turns();
    assert.deepEqual(heard, []);
    vault.state.marker = vault.state.indexed = true;
    vault.emit("create", MARKER);
    await turns();
    assert.deepEqual(heard.sort(), ["orbit-board 2", "orbit-comments 2", "orbit-identity 2", "orbit-notify 2", "orbit-sync 2"]);
    for (const plugin of plugins) plugin.unload();
  });

  it("reaches every plugin when the store's root changes only its letter case, also one that looks after another has followed it", async () => {
    startFrom(2);
    const vault = vaultApp(), heard = [], plugins = [];
    for (const name of ["orbit-identity", "orbit-board", "orbit-sync"]) {
      const plugin = vault.plugin(), copy = bundledCopy();
      plugins.push(plugin);
      await copy.followLayout(plugin, to => heard.push(`${name} ${to} ${copy.storeRootName()}`));
    }
    await turns();
    assert.deepEqual(heard, []);
    vault.state.root = "collaboration";
    await vault.emitInTurn("rename", "collaboration", ROOT);
    assert.deepEqual(heard.sort(), ["orbit-board 2 collaboration", "orbit-identity 2 collaboration", "orbit-sync 2 collaboration"]);
    for (const plugin of plugins) plugin.unload();
  });
});

describe("the store's layout on a real disk", () => {
  const obsidianAdapter = base => {
    const at = target => path.join(base, ...target.split("/").filter(Boolean));
    return {
      getBasePath: () => base,
      exists: async target => { try { await fs.promises.access(at(target)); return true; } catch { return false; } },
      list: async target => {
        const out = { files: [], folders: [] };
        for (const entry of await fs.promises.readdir(at(target), { withFileTypes: true })) (entry.isDirectory() ? out.folders : out.files).push(target ? `${target}/${entry.name}` : entry.name);
        return out;
      },
    };
  };
  const onDisk = async run => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-layout-"));
    try { await run(base, path.join(base, ROOT)); } finally { fs.chmodSync(path.join(base), 0o755); fs.rmSync(base, { recursive: true, force: true }); }
  };
  const mayBeUnreadable = process.platform !== "win32" && process.getuid?.() !== 0;

  it("is layout 2 where the marker is and layout 1 where the folder or its marker is missing", () => onDisk(async (base, root) => {
    startFrom(1);
    assert.equal(await layout.layoutAt(obsidianAdapter(base)), 1);
    fs.writeFileSync(root, "a note without an extension");
    assert.equal(await layout.layoutAt(obsidianAdapter(base)), 1);
    fs.rmSync(root);
    fs.mkdirSync(root);
    assert.equal(await layout.layoutAt(obsidianAdapter(base)), 1);
    fs.writeFileSync(path.join(root, "store.json"), "{}");
    assert.equal(await layout.layoutAt(obsidianAdapter(base)), 2);
  }));

  it("is layout 2 under either spelling of the root, although Obsidian's exists() answers false for everything", () => onDisk(async base => {
    for (const name of [ROOT, "collaboration"]) {
      startFrom(1);
      fs.mkdirSync(path.join(base, name));
      fs.writeFileSync(path.join(base, name, "store.json"), "{}");
      assert.deepEqual([await layout.layoutAt({ ...obsidianAdapter(base), exists: async () => false }), layout.storeRootName()], [2, name]);
      fs.rmSync(path.join(base, name), { recursive: true });
    }
  }));

  it("follows a link to the store's folder, and a link to a file is no store", { skip: process.platform === "win32" }, () => onDisk(async (base, root) => {
    startFrom(1);
    fs.mkdirSync(path.join(base, "elsewhere"));
    fs.writeFileSync(path.join(base, "elsewhere", "store.json"), "{}");
    fs.symlinkSync(path.join(base, "elsewhere"), root);
    assert.equal(await layout.layoutAt(obsidianAdapter(base)), 2);
    fs.unlinkSync(root);
    fs.symlinkSync(path.join(base, "elsewhere", "store.json"), root);
    assert.equal(await layout.layoutAt(obsidianAdapter(base)), 1);
  }));

  it("is layout 2 while a store folder is there that cannot be opened, so the journal reports it instead of starting an empty old store", { skip: !mayBeUnreadable }, () => onDisk(async (base, root) => {
    startFrom(1);
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, "store.json"), "{}");
    fs.chmodSync(root, 0o000);
    try { assert.equal(await layout.layoutAt(obsidianAdapter(base)), 2); } finally { fs.chmodSync(root, 0o755); }
  }));

  it("is not undone by a plugin that loads before Obsidian has indexed the vault while the store's folder cannot be opened", { skip: !mayBeUnreadable }, () => onDisk(async (base, root) => {
    startFrom(1);
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, "store.json"), "{}");
    const vault = vaultApp({ indexed: false }), first = vault.plugin(), second = vault.plugin();
    vault.app.vault.adapter = obsidianAdapter(base);
    fs.chmodSync(root, 0o000);
    try {
      await layout.watchLayout(first)();
      const later = bundledCopy(), answered = await later.followLayout(second);
      assert.deepEqual([answered, layout.currentLayout(), layout.place("events")], [2, 2, `${ROOT}/log/events`]);
      await layout.layoutReady();
    } finally { fs.chmodSync(root, 0o755); first.unload(); second.unload(); }
  }));

  it("is unknown while the vault itself cannot be listed", { skip: !mayBeUnreadable }, () => onDisk(async (base, root) => {
    startFrom(2);
    fs.mkdirSync(root);
    fs.chmodSync(base, 0o000);
    try { assert.equal(await layout.layoutAt(obsidianAdapter(base)), 0); } finally { fs.chmodSync(base, 0o755); }
  }));
});
