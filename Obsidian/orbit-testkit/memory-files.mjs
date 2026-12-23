import nodeFs from "node:fs";
import nodePath from "node:path";

import { systemError } from "./system-error.mjs";

const { COPYFILE_EXCL } = nodeFs.constants;
const MAX_LINKS = 32;
const MAX_NAME_UNITS = 255;
const TICK_MS = 0.001;
const WINDOWS_REFUSED = /[<>:"|?*\u0000-\u001f]/;
const WINDOWS_FILE_NUMBERS = 1n << 60n;

const encodingOf = options => (typeof options === "string" ? options : options?.encoding ?? null);
const bytesOf = (data, options) => (typeof data === "string" ? Buffer.from(data, encodingOf(options) ?? "utf8") : Buffer.from(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength));

class Stats {
  constructor(node, size, ino) {
    Object.assign(this, {
      dev: 1, ino: Number(ino), mode: node.mode, nlink: 1, uid: 501, gid: 20, size,
      mtimeMs: node.mtimeMs, ctimeMs: node.ctimeMs, birthtimeMs: node.birthtimeMs, atimeMs: node.mtimeMs,
      mtime: new Date(node.mtimeMs), ctime: new Date(node.ctimeMs), birthtime: new Date(node.birthtimeMs), atime: new Date(node.mtimeMs),
    });
    Object.defineProperty(this, "kind", { value: node.kind, enumerable: false });
  }
  isFile() { return this.kind === "file"; }
  isDirectory() { return this.kind === "folder"; }
  isSymbolicLink() { return this.kind === "link"; }
}

class ExactStats extends Stats {
  constructor(node, size, ino) {
    super(node, size, ino);
    for (const [name, value] of Object.entries(this)) {
      if (typeof value !== "number") continue;
      if (name.endsWith("Ms")) this[`${name.slice(0, -2)}Ns`] = BigInt(Math.round(value * 1000)) * 1000n;
      this[name] = BigInt(Math.trunc(value));
    }
    this.ino = ino;
  }
}

class Entry {
  constructor(name, parentPath, kind) {
    Object.assign(this, { name, parentPath });
    Object.defineProperty(this, "kind", { value: kind, enumerable: false });
  }
  isFile() { return this.kind === "file"; }
  isDirectory() { return this.kind === "folder"; }
  isSymbolicLink() { return this.kind === "link"; }
}

export function createMemoryFiles({ platform = "darwin", ignoresCase = platform !== "linux", now = Date.now, numbersFiles = true } = {}) {
  const path = platform === "win32" ? nodePath.win32 : nodePath.posix;
  const foldName = name => {
    if (!ignoresCase) return name;
    return platform === "darwin" ? name.normalize("NFD").toUpperCase().toLowerCase().normalize("NFD") : name.toUpperCase();
  };
  const roots = new Map();
  const listeners = new Set();
  const lockedElsewhere = new Set();
  let nextIno = 1;
  let ticks = 0;

  const stamp = () => {
    ticks = (ticks + 1) % 1000;
    return now() + ticks * TICK_MS;
  };
  const makeNode = (kind, extra) => {
    const at = stamp();
    nextIno += 1;
    return { kind, ino: nextIno, mode: kind === "folder" ? 0o40755 : kind === "link" ? 0o120755 : 0o100644, mtimeMs: at, ctimeMs: at, birthtimeMs: at, ...extra };
  };
  const makeFolder = () => makeNode("folder", { children: new Map() });

  const parse = target => {
    const text = target instanceof URL ? nodePath.posix.normalize(decodeURIComponent(target.pathname)) : String(target);
    if (text.includes("\u0000")) throw Object.assign(new TypeError("The argument 'path' must be a string without null bytes"), { code: "ERR_INVALID_ARG_VALUE" });
    if (!path.isAbsolute(text)) throw new Error(`The memory disk needs an absolute path, not ${JSON.stringify(text)}: the program would use the folder it was started in`);
    const full = path.normalize(text);
    const { root } = path.parse(full);
    const key = foldName(root);
    if (!roots.has(key)) roots.set(key, { name: root, node: makeFolder() });
    const trailing = /[\\/]$/.test(text) && full !== root;
    return { root, start: roots.get(key), parts: full.slice(root.length).split(path.sep).filter(Boolean), trailing };
  };

  const checkName = (name, syscall, target) => {
    const units = platform === "win32" ? name.length : platform === "darwin" ? name.normalize("NFD").length : Buffer.byteLength(name);
    if (units > MAX_NAME_UNITS) throw systemError("ENAMETOOLONG", syscall, String(target));
    if (platform === "win32" && WINDOWS_REFUSED.test(name)) throw systemError("ENOENT", syscall, String(target));
  };

  const walk = (target, syscall, { followLast = true, depth = 0 } = {}) => {
    const { root, start, parts, trailing } = parse(target);
    let folder = { name: root, node: start.node };
    let at = root;
    const trail = [folder];
    for (let index = 0; index < parts.length; index += 1) {
      const last = index === parts.length - 1;
      if (folder.node.kind !== "folder") throw systemError("ENOTDIR", syscall, String(target));
      checkName(parts[index], syscall, target);
      const child = folder.node.children.get(foldName(parts[index]));
      if (!child) {
        if (last) return { parent: folder, entry: null, name: parts[index], at: path.join(at, parts[index]), trail };
        throw systemError("ENOENT", syscall, String(target));
      }
      if (child.node.kind === "link" && (!last || followLast || trailing)) {
        if (depth >= MAX_LINKS) throw systemError("ELOOP", syscall, String(target));
        const resolved = path.resolve(at, child.node.target);
        return walk(path.join(resolved, ...parts.slice(index + 1)), syscall, { followLast, depth: depth + 1 });
      }
      at = path.join(at, child.name);
      if (last) {
        if (trailing && child.node.kind !== "folder") throw systemError("ENOTDIR", syscall, String(target));
        return { parent: folder, entry: child, name: child.name, at, trail };
      }
      folder = child;
      trail.push(folder);
    }
    return { parent: null, entry: folder, name: root, at, trail };
  };

  const need = (target, syscall, options) => {
    const found = walk(target, syscall, options);
    if (!found.entry) throw systemError("ENOENT", syscall, String(target));
    return found;
  };
  const touch = node => {
    node.mtimeMs = stamp();
    node.ctimeMs = node.mtimeMs;
  };
  const announce = (kind, at) => {
    for (const listener of [...listeners]) listener({ kind, path: at });
  };
  const attach = (parent, name, node) => {
    parent.node.children.set(foldName(name), { name, node });
    touch(parent.node);
  };
  const detach = (parent, name) => {
    parent.node.children.delete(foldName(name));
    touch(parent.node);
  };
  const guardLocked = (node, syscall, target, dest) => {
    if (lockedElsewhere.has(node)) throw systemError("EBUSY", syscall, String(target), dest);
  };
  const sizeOf = node => (node.kind === "file" ? node.data.length : node.kind === "link" ? Buffer.byteLength(node.target) : 64 + 32 * node.children.size);
  const numberOf = node => (numbersFiles ? BigInt(node.ino) + (platform === "win32" ? WINDOWS_FILE_NUMBERS : 0n) : 0n);
  const statOf = (node, options) => new (options?.bigint ? ExactStats : Stats)(node, sizeOf(node), numberOf(node));

  const openForWriting = (target, flag, syscall) => {
    const exclusive = flag.includes("x");
    const found = walk(target, syscall, { followLast: !exclusive });
    if (found.entry) {
      if (exclusive) throw systemError("EEXIST", syscall, String(target));
      if (found.entry.node.kind === "folder") throw systemError("EISDIR", syscall, String(target));
      if (flag.startsWith("r") === false) guardLocked(found.entry.node, syscall, target);
      return { node: found.entry.node, at: found.at, created: false };
    }
    if (flag.startsWith("r")) throw systemError("ENOENT", syscall, String(target));
    if (/[\\/]$/.test(String(target))) throw systemError("EISDIR", syscall, String(target));
    const node = makeNode("file", { data: Buffer.alloc(0) });
    attach(found.parent, found.name, node);
    return { node, at: found.at, created: true };
  };

  const write = (target, bytes, flag) => {
    const { node, at, created } = openForWriting(target, flag, "open");
    node.data = flag.startsWith("a") ? Buffer.concat([node.data, bytes]) : Buffer.from(bytes);
    touch(node);
    announce(created ? "rename" : "change", at);
  };

  const removeTree = (found, target, syscall) => {
    const { node } = found.entry;
    guardLocked(node, syscall, target);
    if (node.kind === "folder" && lockedElsewhere.size) {
      const refusals = [];
      for (const { name } of [...node.children.values()]) {
        const inside = path.join(found.at, name);
        try { removeTree(walk(inside, syscall, { followLast: false }), inside, syscall); } catch (error) { refusals.push(error); }
      }
      if (refusals.length) throw refusals[0];
    }
    detach(found.parent, found.name);
    announce("rename", found.at);
  };

  const operations = {
    access(target) {
      need(target, "access");
    },
    readFile(target, options) {
      const { entry } = need(target, "open");
      if (entry.node.kind === "folder") throw systemError("EISDIR", "read");
      const encoding = encodingOf(options);
      const copy = Buffer.from(entry.node.data);
      return encoding ? copy.toString(encoding) : copy;
    },
    writeFile(target, data, options) {
      write(target, bytesOf(data, options), options?.flag ?? "w");
    },
    appendFile(target, data, options) {
      write(target, bytesOf(data, options), options?.flag ?? "a");
    },
    stat: (target, options) => statOf(need(target, "stat").entry.node, options),
    lstat: (target, options) => statOf(need(target, "lstat", { followLast: false }).entry.node, options),
    readdir(target, options) {
      if (options?.recursive) throw new Error("The memory disk does not offer readdir({ recursive: true })");
      const { entry } = need(target, "scandir");
      if (entry.node.kind !== "folder") throw systemError("ENOTDIR", "scandir", String(target));
      const children = [...entry.node.children.values()].sort((left, right) => (left.name < right.name ? -1 : 1));
      return children.map(child => (options?.withFileTypes ? new Entry(child.name, String(target), child.node.kind) : child.name));
    },
    mkdir(target, options) {
      const recursive = Boolean(typeof options === "object" && options?.recursive);
      if (!recursive) {
        const found = walk(target, "mkdir", { followLast: false });
        if (found.entry) throw systemError("EEXIST", "mkdir", String(target));
        attach(found.parent, found.name, makeFolder());
        announce("rename", found.at);
        return undefined;
      }
      const { root, parts } = parse(target);
      let at = root;
      let first;
      for (const [index, part] of parts.entries()) {
        at = path.join(at, part);
        const last = index === parts.length - 1;
        const found = walk(at, "mkdir");
        if (!found.entry && walk(at, "mkdir", { followLast: false }).entry) throw systemError(last ? "ENOENT" : "ENOTDIR", "mkdir", String(target));
        if (!found.entry) {
          attach(found.parent, found.name, makeFolder());
          announce("rename", found.at);
          first ??= at;
        } else if (found.entry.node.kind !== "folder") {
          throw systemError(last ? "EEXIST" : "ENOTDIR", "mkdir", String(target));
        }
      }
      return first;
    },
    mkdtemp(prefix) {
      nextIno += 1;
      const target = `${prefix}${nextIno.toString(36).padStart(6, "0")}`;
      operations.mkdir(target);
      return target;
    },
    unlink(target) {
      const found = need(target, "unlink", { followLast: false });
      if (found.entry.node.kind === "folder") throw systemError(platform === "linux" ? "EISDIR" : "EPERM", "unlink", String(target));
      removeTree(found, target, "unlink");
    },
    rmdir(target, options) {
      if (options?.recursive) throw new Error("fs.rmdir({ recursive: true }) was removed from Node; use fs.rm");
      const found = need(target, "rmdir", { followLast: false });
      if (found.entry.node.kind !== "folder") throw systemError(platform === "win32" ? "ENOENT" : "ENOTDIR", "rmdir", String(target));
      if (found.entry.node.children.size) throw systemError("ENOTEMPTY", "rmdir", String(target));
      removeTree(found, target, "rmdir");
    },
    rm(target, options) {
      let found;
      try {
        found = need(target, "lstat", { followLast: false });
      } catch (error) {
        if (options?.force && error.code === "ENOENT") return;
        throw error;
      }
      if (found.entry.node.kind === "folder" && !options?.recursive) {
        throw Object.assign(new Error(`Path is a directory: rm returned EISDIR (is a directory) ${target}`), { name: "SystemError", code: "ERR_FS_EISDIR", errno: 21, syscall: "rm", path: String(target) });
      }
      removeTree(found, target, "rm");
    },
    rename(from, to) {
      const source = need(from, "rename", { followLast: false });
      const target = walk(to, "rename", { followLast: false });
      const { node } = source.entry;
      guardLocked(node, "rename", from, String(to));
      if (node.kind === "folder" && target.trail.some(folder => folder.node === node)) throw systemError("EINVAL", "rename", String(from), String(to));
      if (target.entry && target.entry.node !== node) {
        const other = target.entry.node;
        guardLocked(other, "rename", from, String(to));
        if (platform === "win32" && (other.kind === "folder" || !(other.mode & 0o200))) throw systemError("EPERM", "rename", String(from), String(to));
        if (other.kind === "folder" && node.kind !== "folder") throw systemError("EISDIR", "rename", String(from), String(to));
        if (other.kind !== "folder" && node.kind === "folder") throw systemError("ENOTDIR", "rename", String(from), String(to));
        if (other.kind === "folder" && other.children.size) throw systemError("ENOTEMPTY", "rename", String(from), String(to));
      }
      const typed = path.basename(path.normalize(String(to)));
      const keepsName = platform === "darwin" && target.entry && (target.entry.node !== node || typed === path.basename(path.normalize(String(from))));
      const name = keepsName ? target.entry.name : typed;
      detach(source.parent, source.name);
      attach(target.parent, name, node);
      node.ctimeMs = stamp();
      announce("rename", source.at);
      announce("rename", path.join(path.dirname(target.at), name));
    },
    link(from, to) {
      const source = need(from, "link", { followLast: platform === "darwin" });
      if (source.entry.node.kind === "folder") throw systemError("EPERM", "link", String(from), String(to));
      const target = walk(to, "link", { followLast: false });
      if (target.entry) throw systemError("EEXIST", "link", String(from), String(to));
      if (/[\\/]$/.test(String(to))) throw systemError("ENOENT", "link", String(from), String(to));
      attach(target.parent, target.name, source.entry.node);
      announce("rename", target.at);
    },
    copyFile(from, to, mode = 0) {
      const source = need(from, "copyfile");
      if (mode & COPYFILE_EXCL && walk(to, "copyfile", { followLast: false }).entry) throw systemError("EEXIST", "copyfile", String(from), String(to));
      const target = walk(to, "copyfile");
      if (target.entry?.node.kind === "folder") throw systemError("EISDIR", "copyfile", String(from), String(to));
      if (source.entry.node.kind === "folder") {
        const own = walk(to, "copyfile", { followLast: false });
        if (own.entry) removeTree(own, to, "copyfile");
        throw systemError(platform === "darwin" ? "ENOTSUP" : "EISDIR", "copyfile", String(from), String(to));
      }
      write(to, source.entry.node.data, "w");
    },
    utimes(target, atime, mtime) {
      const { entry, at } = need(target, "utime");
      const ms = value => (value instanceof Date ? value.getTime() : Number(value) * 1000);
      entry.node.mtimeMs = ms(mtime);
      entry.node.ctimeMs = stamp();
      announce("change", at);
    },
    chmod(target, mode) {
      const { entry } = need(target, "chmod");
      entry.node.mode = (entry.node.mode & ~0o777) | (Number(mode) & 0o777);
      entry.node.ctimeMs = stamp();
    },
    symlink(target, at) {
      const found = walk(at, "symlink", { followLast: false });
      if (found.entry) throw systemError("EEXIST", "symlink", String(target), String(at));
      attach(found.parent, found.name, makeNode("link", { target: String(target) }));
      announce("rename", found.at);
    },
    readlink(target) {
      const { entry } = need(target, "readlink", { followLast: false });
      if (entry.node.kind !== "link") throw systemError("EINVAL", "readlink", String(target));
      return entry.node.target;
    },
    realpath: target => need(target, "realpath").at,
    truncate(target, length = 0) {
      const { entry, at } = need(target, "open");
      const { node } = entry;
      if (node.kind === "folder") throw systemError("EISDIR", "open", String(target));
      node.data = length <= node.data.length ? node.data.subarray(0, length) : Buffer.concat([node.data, Buffer.alloc(length - node.data.length)]);
      touch(node);
      announce("change", at);
    },
    open(target, flags = "r") {
      const flag = String(flags);
      if (flag === "r") {
        const { entry, at } = need(target, "open");
        if (entry.node.kind === "folder" && platform === "win32") throw systemError("EISDIR", "open", String(target));
        return { node: entry.node, at, flag };
      }
      const { node, at, created } = openForWriting(target, flag, "open");
      if (flag.startsWith("w") && !created) {
        node.data = Buffer.alloc(0);
        touch(node);
      }
      announce(created ? "rename" : "change", at);
      return { node, at, flag };
    },
  };

  const handles = {
    read(handle, buffer, offset, length, position) {
      if (handle.node.kind === "folder") throw systemError("EISDIR", "read");
      const { data } = handle.node;
      const from = position ?? handle.position ?? 0;
      const bytesRead = Math.max(0, Math.min(length, data.length - from));
      data.copy(buffer, offset, from, from + bytesRead);
      if (position === null || position === undefined) handle.position = from + bytesRead;
      return { bytesRead, buffer };
    },
    write(handle, bytes, position) {
      const { node } = handle;
      if (handle.flag === "r") throw systemError("EBADF", "write");
      const from = handle.flag.startsWith("a") ? node.data.length : position ?? handle.position ?? 0;
      const grown = Buffer.alloc(Math.max(node.data.length, from + bytes.length));
      node.data.copy(grown);
      bytes.copy(grown, from);
      node.data = grown;
      if (position === null || position === undefined) handle.position = from + bytes.length;
      touch(node);
      announce("change", handle.at);
      return { bytesWritten: bytes.length };
    },
    stat: handle => statOf(handle.node),
  };

  const sameCaseRealpath = target => {
    const resolved = need(target, "realpath");
    const typed = path.normalize(String(target));
    return foldName(resolved.at) === foldName(typed) ? typed : resolved.at;
  };

  return {
    platform,
    path,
    ignoresCase,
    operations,
    handles,
    typedRealpath: sameCaseRealpath,
    foldPath: target => foldName(path.normalize(String(target))),
    listen(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    lockElsewhere(target) {
      const { node } = need(target, "open").entry;
      lockedElsewhere.add(node);
      return () => lockedElsewhere.delete(node);
    },
  };
}
