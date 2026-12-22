import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { FakeEvents } from "./dom-stub.mjs";
import { describeView, printsAs } from "../../../orbit-testkit/print.mjs";

export class FakeComponent {
  constructor() {
    this.children = new Set();
    this.cleanups = [];
    this.loaded = false;
  }
  load() {
    this.loaded = true;
    this.onload?.();
    for (const child of this.children) if (!child.loaded) child.load();
  }
  unload() {
    for (const child of [...this.children]) this.removeChild(child);
    for (const off of this.cleanups.splice(0)) off();
    this.loaded = false;
    this.onunload?.();
  }
  addChild(child) {
    this.children.add(child);
    if (this.loaded) child.load();
    return child;
  }
  removeChild(child) {
    child.unload();
    this.children.delete(child);
  }
  register(fn) { this.cleanups.push(fn); }
  registerEvent(ref) { this.register(() => ref?.off?.()); }
}

export function createMemoryAdapter(initialFiles = {}, initialFolders = []) {
  const files = new Map(Object.entries(initialFiles));
  const folders = new Set(initialFolders);
  const io = { exists: 0, list: 0, stat: 0, read: 0, write: 0, mkdir: 0, remove: 0 };
  const addParents = rel => {
    const parts = String(rel).split("/");
    for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join("/"));
  };
  for (const key of files.keys()) addParents(key);
  const childrenOf = folder => {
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
    for (const dir of folders) {
      if (!dir.startsWith(prefix)) continue;
      const rest = dir.slice(prefix.length);
      if (rest && !rest.includes("/")) outFolders.add(`${prefix}${rest}`);
    }
    return { files: outFiles.sort(), folders: [...outFolders].sort() };
  };
  let clock = 1700000000000;
  const mtimes = new Map([...files.keys()].map(key => [key, ++clock]));
  return {
    files,
    folders,
    io,
    async exists(rel) { io.exists++; return files.has(rel) || folders.has(rel); },
    async stat(rel) {
      io.stat++;
      if (files.has(rel)) {
        const size = Buffer.byteLength(files.get(rel), "utf8");
        const mtime = mtimes.get(rel) || clock;
        return { type: "file", ctime: mtime, mtime, size };
      }
      if (folders.has(rel)) return { type: "folder", ctime: clock, mtime: clock, size: 0 };
      return null;
    },
    async list(rel) { io.list++; return childrenOf(rel); },
    async read(rel) {
      io.read++;
      if (!files.has(rel)) throw Object.assign(new Error(`ENOENT ${rel}`), { code: "ENOENT" });
      return files.get(rel);
    },
    async write(rel, content) {
      io.write++;
      addParents(rel);
      files.set(rel, String(content));
      mtimes.set(rel, ++clock);
    },
    async mkdir(rel) {
      io.mkdir++;
      addParents(rel);
      folders.add(rel);
    },
    async remove(rel) {
      io.remove++;
      files.delete(rel);
      mtimes.delete(rel);
    },
  };
}

export function createInstrumentedDiskAdapter(baseDir) {
  const io = { exists: 0, list: 0, stat: 0, read: 0, write: 0, mkdir: 0, remove: 0, readBytes: 0, writeBytes: 0 };
  const resetIo = () => { for (const key of Object.keys(io)) io[key] = 0; };
  const full = rel => path.join(baseDir, rel);
  return {
    io,
    resetIo,
    getBasePath: () => baseDir,
    async exists(rel) { io.exists++; return fs.existsSync(full(rel)); },
    async stat(rel) {
      io.stat++;
      try {
        const st = await fsp.stat(full(rel));
        return { type: st.isDirectory() ? "folder" : "file", ctime: st.ctimeMs, mtime: st.mtimeMs, size: st.size };
      } catch {
        return null;
      }
    },
    async list(rel) {
      io.list++;
      const files = [];
      const folders = [];
      let entries;
      try { entries = await fsp.readdir(full(rel), { withFileTypes: true }); } catch { return { files, folders }; }
      const prefix = rel ? `${rel.replace(/\/+$/, "")}/` : "";
      for (const entry of entries) {
        const child = `${prefix}${entry.name}`;
        if (entry.isDirectory()) folders.push(child);
        else if (entry.isFile()) files.push(child);
      }
      return { files, folders };
    },
    async read(rel) {
      io.read++;
      const text = await fsp.readFile(full(rel), "utf8");
      io.readBytes += Buffer.byteLength(text, "utf8");
      return text;
    },
    async write(rel, content) {
      io.write++;
      const target = full(rel);
      await fsp.mkdir(path.dirname(target), { recursive: true });
      const text = String(content);
      io.writeBytes += Buffer.byteLength(text, "utf8");
      await fsp.writeFile(target, text, "utf8");
    },
    async mkdir(rel) {
      io.mkdir++;
      await fsp.mkdir(full(rel), { recursive: true });
    },
    async remove(rel) {
      io.remove++;
      await fsp.rm(full(rel), { force: true });
    },
  };
}

export function createFakeWorkspace(doc) {
  const events = new FakeEvents();
  return {
    containerEl: doc?.body || null,
    getLeavesOfType: () => [],
    on(name, fn) {
      events.addEventListener(name, fn);
      return { off: () => events.removeEventListener(name, fn) };
    },
    offref: ref => ref?.off?.(),
    trigger: (name, detail) => events.emit(name, { detail }),
    onLayoutReady: fn => fn(),
    events,
  };
}

export function createObsidianStub() {
  return {
    Component: FakeComponent,
    Plugin: class extends FakeComponent {},
    MarkdownView: class {},
    ItemView: printsAs(class extends FakeComponent {
      constructor(leaf) {
        super();
        this.app = leaf.app;
        this.contentEl = leaf.app.document.createElement("div");
        leaf.app.document.body.appendChild(this.contentEl);
      }
    }, describeView),
    Modal: class {},
    MarkdownRenderChild: class extends FakeComponent {
      constructor(container) {
        super();
        this.containerEl = container;
      }
    },
    Notice: class {},
    TFile: class {},
    TFolder: class {},
    normalizePath: value => String(value || "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, ""),
    setIcon(el, icon) { if (el?.dataset) el.dataset.icon = icon; },
    MarkdownRenderer: { async render(_app, text, el) { el.textContent = text; } },
  };
}

export async function withTempDir(prefix, fn) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}
