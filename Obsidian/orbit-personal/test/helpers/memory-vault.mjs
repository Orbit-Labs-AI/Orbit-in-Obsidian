import { TFile } from "./obsidian.mjs";

export const DEVICE_ID = "11111111-1111-4111-8111-111111111111";

export function memoryApp({ fileCache = () => null } = {}) {
  const files = new Map(), tfiles = new Map(), counts = { reads: 0, listings: 0, processes: 0 };
  let clock = 1000;
  const touch = path => {
    const size = Buffer.byteLength(files.get(path) ?? "", "utf8");
    let file = tfiles.get(path);
    if (!file) { file = new TFile(path, { size, mtime: ++clock, ctime: clock }); tfiles.set(path, file); }
    else { file.stat.size = size; file.stat.mtime = ++clock; }
    return file;
  };
  const app = {
    files, counts,
    put(path, text) { files.set(path, text); return touch(path); },
    vault: {
      configDir: ".obsidian",
      adapter: {
        getBasePath: () => undefined,
        exists: async path => files.has(path) || [...files.keys()].some(key => key.startsWith(`${path}/`)),
        mkdir: async () => {},
        list: async dir => {
          const prefix = dir ? `${dir}/` : "", out = [], folders = new Set();
          for (const key of files.keys()) {
            if (!key.startsWith(prefix)) continue;
            const rest = key.slice(prefix.length), slash = rest.indexOf("/");
            if (slash < 0) out.push(key); else folders.add(`${prefix}${rest.slice(0, slash)}`);
          }
          return { files: out, folders: [...folders] };
        },
        stat: async path => (files.has(path) ? { size: Buffer.byteLength(files.get(path), "utf8"), mtime: 1000 } : null),
        read: async path => { if (!files.has(path)) throw new Error(`Missing file: ${path}`); return files.get(path); },
        write: async (path, text) => { files.set(path, text); touch(path); },
        remove: async path => { files.delete(path); tfiles.delete(path); },
      },
      getMarkdownFiles: () => { counts.listings++; return [...files.keys()].filter(path => path.endsWith(".md")).map(path => tfiles.get(path) || touch(path)); },
      getFiles: () => [...files.keys()].map(path => tfiles.get(path) || touch(path)),
      getAbstractFileByPath: path => tfiles.get(path) || null,
      createFolder: async () => {},
      read: async file => { counts.reads++; return files.get(file.path); },
      cachedRead: async file => { counts.reads++; return files.get(file.path); },
      create: async (path, text) => { files.set(path, text); return touch(path); },
      process: async (file, change) => { counts.processes++; const next = change(files.get(file.path)); files.set(file.path, next); touch(file.path); return next; },
      delete: async file => { files.delete(file.path); tfiles.delete(file.path); },
      on: () => ({}),
    },
    workspace: { getLeavesOfType: () => [], trigger: () => {}, on: () => ({}), onLayoutReady: callback => callback() },
    metadataCache: { on: () => ({}), getFileCache: file => fileCache(file), resolvedLinks: {} },
  };
  return app;
}

export function recordPlugin(app) {
  const issues = new Map(), warnings = [];
  return {
    app, issues, warnings,
    disposed: false,
    manifest: { dir: ".obsidian/plugins/orbit-personal" },
    deviceId: () => DEVICE_ID,
    logger: { warn: (event, data) => warnings.push({ event, data }), info() {}, error() {} },
    registerEvent() {},
    setIssue(key, error) { if (error) issues.set(key, error.message || String(error)); else issues.delete(key); },
  };
}
