import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import nodeFs from "node:fs";
import nodeOs from "node:os";
import nodePath from "node:path";

import { createGate } from "./gate.mjs";
import { createMemoryFiles } from "./memory-files.mjs";
import { printsAs } from "./print.mjs";
import { watchTimers } from "./watch-timers.mjs";
import { systemError } from "./system-error.mjs";

export const MEMORY_BASES = Object.freeze({ darwin: "/Users/member/Vault", linux: "/home/member/Vault", win32: "C:\\Users\\member\\Vault" });
export const WATCH_DELAY_MS = 20;
const HANDLE_OPERATIONS = Object.freeze(["read", "write", "sync", "datasync", "close", "stat", "readFile", "writeFile", "appendFile", "truncate"]);

const READS = Object.freeze(["access", "readFile", "stat", "lstat", "readdir", "realpath", "readlink"]);
const WRITES = Object.freeze(["writeFile", "appendFile", "mkdir", "mkdtemp", "unlink", "rmdir", "rm", "rename", "link", "copyFile", "utimes", "chmod", "symlink", "truncate"]);
const TWO_PATHS = new Set(["rename", "link", "copyFile"]);
export const DISK_OPERATIONS = Object.freeze([...READS, "open", ...WRITES]);

const contentOf = (data, options) => (typeof data === "string" ? Buffer.from(data, (typeof options === "string" ? options : options?.encoding) ?? "utf8") : Buffer.from(data));
const isMissing = error => error?.code === "ENOENT" || error?.code === "ENOTDIR";

function textWith(text, { eol = null, bom = false } = {}) {
  const body = eol ? String(text).replace(/\r?\n/g, eol) : text;
  return bom ? `\uFEFF${body}` : body;
}

function halvesFor(raw, op, args) {
  if (op === "writeFile") return keep => raw.writeFile(args[0], cut(contentOf(args[1], args[2]), keep), { flag: args[2]?.flag ?? "w" });
  if (op === "appendFile") return keep => raw.appendFile(args[0], cut(contentOf(args[1], args[2]), keep));
  if (op === "copyFile") return keep => raw.writeFile(args[1], cut(raw.readFile(args[0]), keep));
  if (op === "rm" && args[1]?.recursive) return keep => removePart(raw, args[0], keep);
  return null;
}

function cut(bytes, keep) {
  const length = keep < 1 ? Math.floor(bytes.length * keep) : Math.min(bytes.length, keep);
  return bytes.subarray(0, length);
}

function removePart(raw, target, keep) {
  let names;
  try {
    names = raw.readdir(target);
  } catch (error) {
    if (isMissing(error)) return;
    throw error;
  }
  for (const name of names.slice(0, Math.ceil(names.length * (1 - keep)))) raw.rm(raw.join(target, name), { recursive: true, force: true });
}

const swapCase = name => (name === name.toLowerCase() ? name.toUpperCase() : name.toLowerCase());

function memoryBackend(options) {
  const files = createMemoryFiles(options);
  const { operations, path } = files;
  return {
    kind: "memory",
    base: MEMORY_BASES[files.platform],
    platform: files.platform,
    ignoresCase: files.ignoresCase,
    path,
    files,
    raw: { ...operations, join: path.join },
    call: (op, args) => operations[op](...args),
    turn: true,
    handles: files.handles,
    typedRealpath: files.typedRealpath,
    watch: listener => files.listen(({ kind, path: at }) => listener(kind, at)),
    lockElsewhere: files.lockElsewhere,
    remove() {},
  };
}

const DATED = new Set(["writeFile", "appendFile", "copyFile", "truncate", "mkdir"]);

function folderBackend({ base, home, removes, now }) {
  const raw = { join: nodePath.join };
  let ticks = 0;
  const date = (op, args) => {
    if (!now || !DATED.has(op)) return;
    ticks = (ticks + 1) % 1000;
    const seconds = (now() + ticks / 1000) / 1000;
    nodeFs.utimesSync(TWO_PATHS.has(op) ? args[1] : args[0], seconds, seconds);
  };
  for (const op of DISK_OPERATIONS) {
    const work = nodeFs[`${op}Sync`];
    if (typeof work !== "function") continue;
    raw[op] = (...args) => {
      const value = work(...args);
      date(op, args);
      return value;
    };
  }
  const guard = (op, args) => {
    if (!WRITES.includes(op)) return;
    for (const target of TWO_PATHS.has(op) ? args.slice(0, 2) : op === "symlink" ? args.slice(1, 2) : args.slice(0, 1)) {
      const relative = nodePath.relative(home, realParent(String(target)));
      if (relative.startsWith("..") || nodePath.isAbsolute(relative)) throw new Error(`The test disk writes only below ${home}, not to ${target}`);
    }
  };
  return {
    kind: "folder",
    base,
    home,
    platform: process.platform,
    ignoresCase: nodeFs.existsSync(nodePath.join(nodePath.dirname(base), swapCase(nodePath.basename(base)))),
    path: nodePath,
    raw,
    call: (op, args) => {
      guard(op, args);
      if (!now || !DATED.has(op)) return nodeFs.promises[op](...args);
      return nodeFs.promises[op](...args).then(value => {
        date(op, args);
        return value;
      });
    },
    callSync: (op, args) => {
      guard(op, args);
      return raw[op](...args);
    },
    turn: false,
    typedRealpath: nodeFs.realpathSync,
    remove: () => { if (removes) nodeFs.rmSync(home, { recursive: true, force: true, maxRetries: 3 }); },
  };
}

function realParent(target) {
  for (let at = nodePath.dirname(nodePath.resolve(target)); ; at = nodePath.dirname(at)) {
    try {
      return nodeFs.realpathSync.native(at);
    } catch (error) {
      if (!(isMissing(error) || error.code === "ELOOP") || at === nodePath.dirname(at)) throw error;
    }
  }
}

function createDisk(backend, { clock = null, owner = "", names } = {}) {
  const { base, path, raw } = backend;
  const gate = createGate({ clock, owner, names });
  const openHandles = new Set();
  const openWatchers = new Set();

  const absolute = relative => (relative === "" || relative === "/" ? base : path.join(base, ...String(relative).split("/")));
  const nameOf = target => {
    const full = path.resolve(base, String(target));
    const relative = path.relative(base, full);
    if (relative === "") return "/";
    const fromHome = path.relative(backend.home ?? base, full);
    return fromHome.startsWith("..") || path.isAbsolute(fromHome) ? String(target) : relative.split(path.sep).join("/");
  };
  const operationOf = (op, args) => {
    const [target, dest] = op === "symlink" ? [args[1]] : args;
    const operation = { op, path: nameOf(op === "open" ? args[0] : target), target: String(target), write: WRITES.includes(op) || (op === "open" && !/^r$|^rs$/.test(String(args[1] ?? "r"))) };
    return TWO_PATHS.has(op) ? { ...operation, to: nameOf(dest), dest: String(dest) } : operation;
  };
  const callSync = backend.callSync ?? backend.call;

  const facadeFor = program => {
    const perform = (op, args, whole = () => backend.call(op, args)) => gate.perform(operationOf(op, args), { whole, half: halvesFor(raw, op, args), turn: backend.turn }, program);
    const performSync = (op, args, whole = () => callSync(op, args)) => gate.performSync(operationOf(op, args), { whole, half: halvesFor(raw, op, args) }, program);

    const wrapHandle = (target, opened) => {
      const at = nameOf(target);
      const passed = (op, write, whole, half = null) => gate.perform({ op: `handle.${op}`, path: at, target: String(target), write }, { whole, half, turn: backend.turn }, program);
      const real = backend.kind === "folder" ? opened : null;
      const record = real ? null : { ...opened, position: 0 };
      const { handles } = backend;
      const handle = {
        fd: real ? real.fd : 100 + openHandles.size,
        read: (buffer, offset = 0, length = buffer.byteLength - offset, position = null) => passed("read", false, () => (real ? real.read(buffer, offset, length, position) : handles.read(record, buffer, offset, length, position))),
        write: (data, ...rest) => {
          const bytes = contentOf(data, "utf8");
          const position = typeof data === "string" ? rest[0] ?? null : rest[2] ?? null;
          const put = chunk => (real ? real.write(chunk, 0, chunk.length, position) : handles.write(record, chunk, position));
          return passed("write", true, () => put(bytes), keep => put(cut(bytes, keep)));
        },
        writeFile: (data, options) => {
          const bytes = contentOf(data, options);
          const put = chunk => (real ? real.writeFile(chunk) : handles.write(record, chunk, null));
          return passed("write", true, () => { const done = put(bytes); return real ? done : undefined; }, keep => put(cut(bytes, keep)));
        },
        appendFile: (data, options) => handle.writeFile(data, options),
        readFile: options => passed("read", false, () => (real ? real.readFile(options) : raw.readFile(target, options))),
        stat: () => passed("stat", false, () => (real ? real.stat() : handles.stat(record))),
        truncate: length => passed("truncate", true, () => (real ? real.truncate(length) : raw.truncate(target, length))),
        sync: () => passed("sync", true, () => real?.sync()),
        datasync: () => passed("sync", true, () => real?.datasync()),
        close: async () => {
          if (!openHandles.delete(handle)) return;
          program.endings.delete(onEnd);
          if (real) await (clock ? clock.track(real.close()) : real.close());
        },
        [Symbol.asyncDispose]: () => handle.close(),
      };
      const onEnd = () => { void handle.close().catch(() => {}); };
      openHandles.add(handle);
      program.endings.add(onEnd);
      return handle;
    };

    const promises = Object.fromEntries(DISK_OPERATIONS.map(op => [op, (...args) => perform(op, args)]));
    promises.open = async (target, flags = "r", mode) => wrapHandle(target, await perform("open", [target, flags, mode], async () => {
      const opened = await backend.call("open", [target, flags, mode]);
      program.endings.add(() => { void opened.close?.().catch(() => {}); });
      return opened;
    }));
    promises.constants = nodeFs.constants;

    const facade = { promises, constants: nodeFs.constants };
    for (const op of DISK_OPERATIONS) {
      if (op !== "open") facade[`${op}Sync`] = (...args) => performSync(op, args);
      facade[op] = (...args) => {
        const callback = args.pop();
        if (typeof callback !== "function") throw new TypeError(`fs.${op} needs a callback; the promise is fs.promises.${op}`);
        promises[op](...args).then(value => callback(null, value), error => callback(error));
      };
    }
    facade.existsSync = target => {
      try {
        performSync("access", [target]);
        return true;
      } catch (error) {
        if (error.name === "ProgramEnded" || !error.code) throw error;
        return false;
      }
    };
    facade.realpathSync = (...args) => performSync("realpath", args, () => backend.typedRealpath(args[0]));
    facade.realpathSync.native = (...args) => performSync("realpath", args);
    facade.realpath.native = facade.realpath;
    facade.watch = (target, options, listener) => {
      const notify = typeof options === "function" ? options : listener;
      const recursive = typeof options === "object" && Boolean(options?.recursive);
      const watcher = new EventEmitter();
      const folder = path.resolve(String(target));
      let stop;
      if (backend.kind === "folder") {
        const real = nodeFs.watch(folder, { ...(typeof options === "object" ? options : {}), persistent: false });
        real.on("change", (event, name) => watcher.emit("change", event, name));
        real.on("error", error => watcher.emit("error", error));
        stop = () => real.close();
      } else {
        callSync("stat", [folder]);
        const timers = watchTimers(gate.clock ?? globalThis);
        const unsubscribe = backend.watch((event, at) => {
          const relative = path.relative(folder, at);
          if (relative.startsWith("..") || path.isAbsolute(relative) || (!recursive && relative.includes(path.sep))) return;
          timers.after(WATCH_DELAY_MS, () => watcher.emit("change", event, relative));
        });
        stop = () => { timers.cancel(); unsubscribe(); };
      }
      watcher.close = () => {
        if (!openWatchers.delete(watcher)) return;
        program.endings.delete(watcher.close);
        stop();
      };
      watcher.ref = watcher.unref = () => watcher;
      if (notify) watcher.on("change", notify);
      openWatchers.add(watcher);
      program.endings.add(watcher.close);
      return watcher;
    };
    return new Proxy(facade, {
      get(target, name) {
        if (name in target || typeof name === "symbol" || !(name in nodeFs)) return target[name];
        return () => { throw new Error(`The test disk does not offer fs.${name}; add it to orbit-testkit/disk.mjs`); };
      },
    });
  };

  let facade = facadeFor(gate.program);
  const outside = {
    write(relative, text, options) {
      raw.mkdir(path.dirname(absolute(relative)), { recursive: true });
      raw.writeFile(absolute(relative), typeof text === "string" ? textWith(text, options) : text);
      if (options?.mtimeMs !== undefined) raw.utimes(absolute(relative), options.mtimeMs / 1000, options.mtimeMs / 1000);
    },
    replace(relative, text, options) {
      const temporary = `${relative}.outside`;
      outside.write(temporary, text, options);
      raw.rename(absolute(temporary), absolute(relative));
    },
    append: (relative, text) => raw.appendFile(absolute(relative), text),
    remove: relative => raw.rm(absolute(relative), { recursive: true, force: true }),
    rename: (from, to) => raw.rename(absolute(from), absolute(to)),
    mkdir: relative => raw.mkdir(absolute(relative), { recursive: true }),
    symlink: (target, relative) => raw.symlink(target, absolute(relative)),
    lock(relative) {
      if (backend.platform !== "win32") throw new Error("Only Windows keeps a program from renaming or deleting a file that another one has open");
      return backend.lockElsewhere(absolute(relative));
    },
  };

  const pathsUnder = (folder = "") => {
    const found = [];
    for (const entry of raw.readdir(absolute(folder), { withFileTypes: true })) {
      const relative = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) found.push(...pathsUnder(relative));
      else found.push(relative);
    }
    return found.sort();
  };
  const bytes = relative => {
    try {
      return raw.readFile(absolute(relative));
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  };

  const disk = {
    base,
    platform: backend.platform,
    ignoresCase: backend.ignoresCase,
    path,
    gate,
    get clock() { return gate.clock; },
    faults: gate.faults,
    log: gate.log,
    outside,
    at: absolute,
    nameOf,
    bytes,
    text: relative => bytes(relative)?.toString("utf8") ?? null,
    exists: relative => {
      try {
        raw.lstat(absolute(relative));
        return true;
      } catch (error) {
        if (isMissing(error)) return false;
        throw error;
      }
    },
    paths: pathsUnder,
    tree: folder => Object.fromEntries(pathsUnder(folder).map(relative => [relative, disk.text(relative)])),
    get fs() {
      return facade;
    },
    builtins: () => ({ fs: facade, ...(backend.kind === "memory" ? { path } : {}) }),
    globals: () => (backend.platform === process.platform ? {} : { process: Object.create(process, { platform: { value: backend.platform } }) }),
    end: () => gate.end(),
    restart() {
      facade = facadeFor(gate.restart());
      return disk;
    },
    openHandles: () => openHandles.size,
    openWatchers: () => openWatchers.size,
    dispose() {
      try {
        gate.faults.assertUsed();
        assert.equal(openHandles.size, 0, "A file handle was left open");
        assert.equal(openWatchers.size, 0, "A file watcher was left open");
      } finally {
        for (const watcher of [...openWatchers]) watcher.close();
        backend.remove();
      }
    },
  };
  return printsAs(disk, () => `${backend.kind} disk ${base} (${backend.platform})`);
}

function seed(disk, files) {
  for (const [relative, content] of Object.entries(files)) {
    if (relative.endsWith("/")) disk.outside.mkdir(relative.slice(0, -1));
    else disk.outside.write(relative, content);
  }
  return disk;
}

export function createMemoryDisk(files = {}, { platform = "darwin", ignoresCase, clock = null, now = clock ? clock.now : Date.now, owner, names } = {}) {
  const disk = createDisk(memoryBackend({ platform, ignoresCase, now }), { clock, owner, names });
  disk.outside.mkdir("");
  return seed(disk, files);
}

export function createFolderDisk(t, files = {}, { clock = null, owner, names, prefix = "orbit-disk-" } = {}) {
  const home = nodeFs.realpathSync.native(nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), prefix)));
  const base = nodePath.join(home, "vault");
  nodeFs.mkdirSync(base);
  const disk = createDisk(folderBackend({ base, home, removes: true, now: clock?.now }), { clock, owner, names });
  t?.after?.(() => nodeFs.rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  return seed(disk, files);
}

export function openFolderDisk(folder, { home = folder, clock = null, now = clock?.now, owner, names } = {}) {
  return createDisk(folderBackend({ base: nodeFs.realpathSync.native(folder), home: nodeFs.realpathSync.native(home), removes: false, now }), { clock, owner, names });
}

export { systemError, HANDLE_OPERATIONS };
