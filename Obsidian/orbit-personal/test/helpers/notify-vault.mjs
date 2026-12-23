import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { TFile } from "./obsidian.mjs";

function emitter(base = {}) {
  const listeners = new Map();
  return Object.assign(base, {
    on(name, fn) { const ref = { name, fn }; (listeners.get(name) || listeners.set(name, new Set()).get(name)).add(ref); return ref; },
    offref(ref) { listeners.get(ref.name)?.delete(ref); },
    trigger(name, ...args) { for (const ref of [...(listeners.get(name) || [])]) ref.fn(...args); },
  });
}

export function temporaryFolders(after) {
  const folders = [];
  after(() => { for (const folder of folders) rmSync(folder, { recursive: true, force: true }); });
  return () => { const folder = mkdtempSync(path.join(os.tmpdir(), "orbit-personal-notify-")); folders.push(folder); return folder; };
}

export function eventVault(root, notes = {}) {
  const files = new Map(), texts = new Map(), caches = new Map(), local = new Map();
  let clock = 1000;
  const vault = emitter({
    configDir: ".obsidian",
    adapter: { getBasePath: () => root },
    getFiles: () => [...files.values()],
    getMarkdownFiles: () => [...files.values()].filter(file => file.extension === "md"),
    getAbstractFileByPath: name => files.get(name) || null,
    cachedRead: async file => texts.get(file.path) ?? "",
  });
  const app = {
    vault,
    workspace: emitter({ containerEl: { ownerDocument: { name: "main" } }, activeFile: null, onLayoutReady: run => run(), getActiveFile() { return this.activeFile; }, getLeavesOfType: () => [], iterateAllLeaves() {} }),
    metadataCache: emitter({ getFileCache: file => caches.get(file?.path) || null }),
    plugins: { plugins: {} },
    loadLocalStorage: key => local.get(key) ?? null,
    saveLocalStorage: (key, value) => { local.set(key, value); },
  };
  const put = (name, text) => {
    const known = files.get(name), size = Buffer.byteLength(text, "utf8");
    const file = known || new TFile(name);
    Object.assign(file.stat, { size, mtime: ++clock });
    files.set(name, file); texts.set(name, text);
    return known ? "modify" : "create";
  };
  for (const [name, text] of Object.entries(notes)) put(name, text);
  return {
    app, files,
    write(name, text) { const event = put(name, text); vault.trigger(event, files.get(name)); },
    open(name) { app.workspace.activeFile = files.get(name) || null; app.workspace.trigger("file-open", app.workspace.activeFile); },
    rename(from, to) {
      const file = files.get(from);
      files.delete(from); file.path = to; file.name = to.split("/").pop(); files.set(to, file);
      texts.set(to, texts.get(from)); texts.delete(from);
      vault.trigger("rename", file, from);
    },
    remove(name) { const file = files.get(name); files.delete(name); texts.delete(name); vault.trigger("delete", file); },
    properties(name, frontmatter) { caches.set(name, { frontmatter }); app.metadataCache.trigger("changed", files.get(name), "", caches.get(name)); },
  };
}

export function hostPlugin(app, extra = {}) {
  const dom = [], cleanups = [];
  return Object.assign({
    app, active: true, manifest: { id: "orbit-notify" }, dom, cleanups,
    register: cleanup => cleanups.push(cleanup),
    registerEvent() {},
    registerDomEvent: (target, name, run) => dom.push({ target, name, run }),
    provider: () => null,
    act(name, target = app.workspace.containerEl.ownerDocument) { for (const item of dom) if (item.name === name && item.target === target) item.run({ type: name }); },
  }, extra);
}
