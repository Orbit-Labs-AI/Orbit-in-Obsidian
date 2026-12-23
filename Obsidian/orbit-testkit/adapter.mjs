import assert from "node:assert/strict";

import { printsAs } from "./print.mjs";
import { watchTimers } from "./watch-timers.mjs";

export const OPERATION_LIMIT_MS = 60_000;
export const REMOVAL_CHECK_MS = 100;
const REMOVE_RETRIES = 5;

export function cleanPath(value) {
  const text = String(value ?? "").replace(/([\\/])+/g, "/").replace(/^\/+|\/+$/g, "");
  return text === "" ? "/" : text;
}

export function normalizePath(value) {
  return cleanPath(value).replace(/\u00a0|\u202f/g, " ").normalize("NFC");
}

export const nameOf = path => path.slice(path.lastIndexOf("/") + 1);
export const parentOf = path => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
export const isHidden = path => path.split("/").some(part => part.startsWith("."));

const roundedStat = stat => ({ ctime: Math.round(stat.birthtimeMs), mtime: Math.round(stat.mtimeMs), size: stat.size });
const arrayBufferOf = bytes => Uint8Array.from(bytes).buffer;

export function createAdapter(disk, { clock = globalThis, limitMs = OPERATION_LIMIT_MS } = {}) {
  const { path, base } = disk;
  const promises = () => disk.fs.promises;
  const index = new Map();
  const errors = [];
  const trashFolder = path.join(path.dirname(base), "Trash");
  let handler = null;
  let watcher = null;
  const timers = watchTimers(clock);
  let tail = Promise.resolve();

  const tell = (...event) => handler?.(...event);
  const queue = work => {
    const run = () => {
      let timer = null;
      const limit = new Promise((resolve, reject) => { timer = clock.setTimeout(() => reject(new Error("File system operation timed out.")), limitMs); });
      return Promise.race([limit, Promise.resolve().then(work)]).finally(() => clock.clearTimeout(timer));
    };
    const result = tail.then(run, run);
    tail = result;
    result.catch(() => {});
    return result;
  };

  const realOf = normal => {
    for (let at = normal; at; at = parentOf(at)) {
      const known = index.get(at);
      if (known) return known.real + normal.slice(at.length);
    }
    return normal;
  };
  const fullOfReal = real => {
    if (/(^|[\\/])\.\.([\\/]|$)/.test(real)) throw new Error(`Path "${real}" is outside the vault.`);
    return path.join(base, ...real.split("/"));
  };
  const fullOf = normal => fullOfReal(realOf(String(normal)));

  const forget = normal => {
    const known = index.get(normal);
    index.delete(normal);
    if (known) tell(known.type === "folder" ? "folder-removed" : "file-removed", normal);
  };
  const checkRemoved = async (real, normal, atOnce = true) => {
    if (normal === "/") return tell("closed", normal);
    const known = index.get(normal);
    if (!known) return undefined;
    if (!atOnce) {
      timers.after(REMOVAL_CHECK_MS, () => { void queue(() => reconcile(real, normal)); });
      return undefined;
    }
    if (known.type === "folder") for (const child of [...index.keys()]) if (child.startsWith(`${normal}/`)) forget(child);
    return forget(normal);
  };
  const noteFile = (real, normal, info) => {
    const stat = roundedStat(info);
    const known = index.get(normal);
    if (known?.type === "file") {
      known.real = real;
      if (known.mtime === stat.mtime && known.size === stat.size) return;
      Object.assign(known, { mtime: stat.mtime, size: stat.size });
      tell("modified", normal, normal, stat);
      return;
    }
    if (known) forget(normal);
    index.set(normal, { type: "file", real, ...stat });
    tell("file-created", normal, normal, stat);
  };
  const noteFolder = async (real, normal) => {
    const known = index.get(normal);
    if (known) {
      known.real = real;
      return;
    }
    index.set(normal, { type: "folder", real });
    tell("folder-created", normal);
    await listTree(real);
  };
  const noteEntry = async (real, normal) => {
    const full = fullOfReal(real);
    let info = await promises().lstat(full);
    if (info.isSymbolicLink()) info = await promises().stat(full);
    if (info.isFile()) noteFile(real, normal, info);
    else if (info.isDirectory()) await noteFolder(real, normal);
  };
  async function listTree(real) {
    const names = await promises().readdir(real === "" ? base : fullOfReal(real));
    await Promise.all(names.map(async name => {
      const child = cleanPath(real === "" ? name : `${real}/${name}`);
      const normal = normalizePath(child);
      tell("raw", normal);
      if (isHidden(normal)) return adapter.reconcileDeletion(child, normal);
      try {
        await adapter.reconcileFileInternal(child, normal);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        await adapter.reconcileDeletion(child, normal, true);
      }
      return undefined;
    }));
  }
  async function reconcile(real, normal, atOnce = true) {
    tell("raw", normal);
    if (isHidden(normal)) return adapter.reconcileDeletion(real, normal, atOnce);
    const parent = parentOf(normal);
    if (parent && !index.has(parent)) await reconcile(parentOf(real), parent, atOnce);
    try {
      if (disk.ignoresCase && real !== "/") {
        const names = await promises().readdir(path.dirname(fullOfReal(real)));
        if (!names.some(name => normalizePath(name) === nameOf(normal))) return adapter.reconcileDeletion(real, normal, atOnce);
      }
      await adapter.reconcileFileInternal(real, normal);
    } catch (error) {
      if (error.code === "ENOENT") return adapter.reconcileDeletion(real, normal, atOnce);
      errors.push(error);
    }
    return undefined;
  }
  const settled = normal => reconcile(realOf(normal), normal);

  const existsAt = async (full, sensitive = false) => {
    try {
      await promises().access(full);
    } catch {
      return false;
    }
    if (!sensitive || !disk.ignoresCase) return true;
    return (await promises().readdir(path.dirname(full))).includes(path.basename(full));
  };
  const applyOptions = async (full, options) => {
    if (options?.mtime) await promises().utimes(full, options.mtime / 1000, options.mtime / 1000);
    options?.immediate?.();
  };
  const writing = (normal, options, work) => queue(async () => {
    const full = fullOf(normal);
    try {
      await work(full);
      await applyOptions(full, options);
    } finally {
      await settled(normal);
    }
  });

  const adapter = {
    basePath: base,
    insensitive: disk.ignoresCase,
    errors,
    trashFolder,
    queue,
    get promise() { return tail; },
    index,
    getName: () => path.basename(base),
    getBasePath: () => base,
    getFullPath: normal => fullOf(normal),
    getFilePath: normal => `file://${encodeURI(fullOf(normal).split(path.sep).join("/"))}`,
    getResourcePath: normal => `app://local/${encodeURI(fullOf(normal).split(path.sep).join("/"))}?${index.get(normal)?.mtime ?? 0}`,
    exists: (normal, sensitive) => queue(() => existsAt(fullOf(normal), sensitive)),
    stat: normal => queue(async () => {
      try {
        const info = await promises().stat(fullOf(normal));
        if (info.isFile()) return { type: "file", ...roundedStat(info) };
        if (info.isDirectory()) return { type: "folder", ...roundedStat(info) };
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      return null;
    }),
    list: normal => queue(async () => {
      const found = { folders: [], files: [] };
      const prefix = normal === "" || normal === "/" ? "" : `${normal}/`;
      for (const name of await promises().readdir(prefix ? fullOf(normal) : base)) {
        const child = cleanPath(`${prefix}${name}`);
        const info = await promises().stat(fullOfReal(child));
        if (info.isFile()) found.files.push(normalizePath(child));
        if (info.isDirectory()) found.folders.push(normalizePath(child));
      }
      return found;
    }),
    read: normal => queue(() => promises().readFile(fullOf(normal), "utf8")),
    readBinary: normal => queue(async () => {
      const full = fullOf(normal);
      try {
        return arrayBufferOf(await promises().readFile(full));
      } catch (error) {
        void queue(() => settled(normal));
        throw error;
      }
    }),
    write: (normal, text, options) => writing(normal, options, full => promises().writeFile(full, text, "utf8")),
    writeBinary: (normal, data, options) => writing(normal, options, full => promises().writeFile(full, Buffer.from(data))),
    append: (normal, text, options) => writing(normal, options, full => promises().appendFile(full, text, "utf8")),
    appendBinary: (normal, data, options) => writing(normal, options, full => promises().appendFile(full, Buffer.from(data))),
    process: (normal, change, options) => queue(async () => {
      const full = fullOf(normal);
      const before = await promises().readFile(full, "utf8");
      const after = change(before);
      if (after === before) return before;
      try {
        await promises().writeFile(full, after, "utf8");
        await applyOptions(full, options);
      } finally {
        await settled(normal);
      }
      return after;
    }),
    mkdir: normal => queue(async () => {
      await promises().mkdir(fullOf(normal), { recursive: true });
      await settled(normal);
    }),
    remove: normal => queue(async () => {
      await promises().unlink(fullOf(normal));
      await settled(normal);
    }),
    rmdir: (normal, recursive) => queue(async () => {
      await promises().rm(fullOf(normal), { maxRetries: REMOVE_RETRIES, recursive });
      await settled(normal);
    }),
    async rename(from, to) {
      if (from === to) return;
      await queue(async () => {
        const [source, target] = [fullOf(from), fullOf(to)];
        const sameName = disk.ignoresCase && from.toLowerCase() === to.toLowerCase();
        if ((await existsAt(target)) && !sameName) throw new Error("Destination file already exists!");
        const known = index.get(from);
        const realBefore = known?.real;
        await promises().rename(source, target);
        if (!known) return;
        index.delete(from);
        known.real = realOf(to);
        index.set(to, known);
        tell("renamed", to, from);
        if (known.type !== "folder") return;
        for (const child of [...index.keys()].filter(name => name.startsWith(`${from}/`))) {
          const entry = index.get(child);
          const moved = to + child.slice(from.length);
          index.delete(child);
          entry.real = known.real + entry.real.slice(realBefore.length);
          index.set(moved, entry);
          tell("renamed", moved, child);
        }
      });
    },
    copy: (from, to) => queue(async () => {
      const copyTree = async (source, target) => {
        const info = await promises().stat(source);
        if (info.isFile()) await promises().copyFile(source, target, disk.fs.constants.COPYFILE_EXCL);
        if (!info.isDirectory()) return;
        await promises().mkdir(target, { recursive: true });
        for (const name of await promises().readdir(source)) await copyTree(path.join(source, name), path.join(target, name));
      };
      await copyTree(fullOf(from), fullOf(to));
      await settled(to);
    }),
    trashSystem: normal => queue(async () => {
      try {
        await promises().mkdir(trashFolder, { recursive: true });
        await promises().rename(fullOf(normal), path.join(trashFolder, nameOf(normal)));
      } catch {
        return false;
      }
      await settled(normal);
      return true;
    }),
    trashLocal: normal => queue(async () => {
      const folder = path.join(base, ".trash");
      const extension = path.extname(nameOf(normal));
      const stem = path.basename(nameOf(normal), extension);
      await promises().mkdir(folder, { recursive: true });
      let target = path.join(folder, stem + extension);
      for (let count = 2; await existsAt(target); count += 1) target = path.join(folder, `${stem} ${count}${extension}`);
      await promises().rename(fullOf(normal), target);
      await settled(normal);
    }),
    update: normal => queue(() => settled(normal)),
    get fsPromises() { return promises(); },
    getRealPath: realOf,
    reconcileFile: reconcile,
    reconcileInternalFile: settled,
    reconcileFileInternal: noteEntry,
    reconcileDeletion: checkRemoved,
    async watch(listener) {
      handler = listener;
      index.clear();
      index.set("/", { type: "folder", real: "/" });
      watcher = disk.fs.watch(base, { recursive: true, persistent: false }, (event, name) => {
        if (!name) return;
        const real = cleanPath(name);
        timers.after(0, () => { if (handler) void queue(() => reconcile(real, normalizePath(real), false)); });
      });
      await queue(() => listTree(""));
    },
    unwatch() {
      handler = null;
      timers.cancel();
      watcher?.close();
      watcher = null;
    },
    assertQuiet: () => assert.deepEqual(errors, [], "The adapter met errors that Obsidian only writes to the console"),
  };
  return printsAs(adapter, () => `adapter of ${base} with ${index.size} listed`);
}
