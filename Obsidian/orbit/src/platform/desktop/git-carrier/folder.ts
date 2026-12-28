import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, unlinkSync } from "node:fs";
import { lstat, mkdir, open, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { blobId } from "../git/index.ts";
import { most, neverMoves } from "./left-out.ts";

export interface Seen { readonly oid: string; readonly bytes: number; readonly sum: string; readonly stamp: string }
export interface Read { readonly seen: Seen; readonly bytes: Uint8Array }

const absent = (error: unknown) => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");
const orNone = (error: unknown) => { if (absent(error)) return null; throw error; };
const spelled = (name: string) => process.platform === "darwin" ? name.normalize("NFC") : name;
const settles = 2_000, unfinished = /^\.orbit-git-[\da-f-]{36}\.part$/;

async function each<T>(items: Iterable<T>, work: (item: T) => Promise<void>): Promise<void> {
  const queue = items[Symbol.iterator]();
  await Promise.all(Array.from({ length: 16 }, async () => {
    for (let next = queue.next(); !next.done; next = queue.next()) await work(next.value);
  }));
}

async function flush(path: string): Promise<void> {
  if (process.platform === "win32") return;
  const handle = await open(path, "r");
  try { await handle.sync(); } finally { await handle.close(); }
}

export class Folder {
  readonly files = new Map<string, Seen>();
  readonly #root: string;
  readonly #format: string;

  constructor(root: string, format: string) { this.#root = root; this.#format = format; }

  async look(paths: Iterable<string> | "all", signal: AbortSignal): Promise<string[]> {
    const changed: string[] = [];
    const compare = async (path: string) => {
      signal.throwIfAborted();
      const old = this.files.get(path), now = await this.#seen(path, old);
      if (now) this.files.set(path, now); else this.files.delete(path);
      if (old?.oid !== now?.oid) changed.push(path);
    };
    if (paths !== "all") {
      await each(new Set([...paths].filter(path => !neverMoves(path))), compare);
      return changed;
    }
    const found = await this.#walk(signal);
    await each(found, compare);
    await lstat(join(this.#root, ".git"));
    for (const path of this.files.keys()) if (!found.has(path)) { this.files.delete(path); changed.push(path); }
    return changed;
  }

  async read(path: string): Promise<Read | null> {
    const file = join(this.#root, path);
    for (let tries = 0; tries < 3; tries++) {
      const before = await lstat(file, { bigint: true }).catch(orNone);
      if (!before?.isFile()) return null;
      const stamp = [before.size, before.mtimeNs, before.ctimeNs, before.ino].join(":");
      if (before.size > most) return { seen: { oid: "too-large", bytes: Number(before.size), sum: "", stamp }, bytes: new Uint8Array() };
      const handle = await open(file, "r").catch(orNone);
      if (!handle) continue;
      let bytes;
      try { bytes = await handle.readFile(); } finally { await handle.close(); }
      const after = await lstat(file, { bigint: true }).catch(orNone);
      if (!after || [after.size, after.mtimeNs, after.ctimeNs, after.ino].join(":") !== stamp || BigInt(bytes.length) !== after.size) continue;
      const young = Date.now() - Number(after.ctimeMs) < settles;
      return { bytes, seen: { ...this.#sums(path, bytes), stamp: young ? "" : stamp } };
    }
    throw Object.assign(new Error("The file is being written"), { code: "EBUSY" });
  }

  async put(path: string, seen: string | null, bytes: Uint8Array | null, written: () => unknown = () => {}): Promise<boolean> {
    const file = join(this.#root, path), dir = dirname(file);
    if (bytes === null) {
      if (!this.#holds(file, seen)) return false;
      if (seen !== null) { unlinkSync(file); await flush(dir); }
      this.files.delete(path);
      return true;
    }
    await this.#folders(path);
    const part = join(dir, ".orbit-git-" + randomUUID() + ".part");
    try {
      const handle = await open(part, "wx");
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      await written();
      if (!this.#holds(file, seen)) return false;
      renameSync(part, file);
    } finally { await rm(part, { force: true }); }
    await flush(dir);
    this.files.set(path, { ...this.#sums(path, bytes), stamp: "" });
    return true;
  }

  #sums(path: string, bytes: Uint8Array) {
    const sum = path.startsWith("Orbit/") ? createHash("sha256").update(bytes).digest("hex").slice(0, 20) : "";
    return { oid: blobId(this.#format, bytes), bytes: bytes.length, sum };
  }

  #holds(file: string, seen: string | null): boolean {
    try {
      if (!lstatSync(file).isFile()) return false;
      return seen !== null && blobId(this.#format, readFileSync(file)) === seen;
    } catch (error) {
      if (absent(error)) return seen === null;
      throw error;
    }
  }

  async #seen(path: string, old: Seen | undefined): Promise<Seen | null> {
    if (old?.stamp) {
      const now = await lstat(join(this.#root, path), { bigint: true }).catch(orNone);
      if (now?.isFile() && [now.size, now.mtimeNs, now.ctimeNs, now.ino].join(":") === old.stamp) return old;
    }
    return (await this.read(path))?.seen ?? null;
  }

  async #walk(signal: AbortSignal): Promise<Set<string>> {
    const found = new Set<string>(), folders = [""];
    for (let folder; (folder = folders.pop()) !== undefined;) {
      signal.throwIfAborted();
      const entries = await readdir(join(this.#root, folder), { withFileTypes: true }).catch(folder ? orNone : error => { throw error; });
      if (!entries || (folder && entries.some(entry => entry.name === ".git"))) continue;
      for (const entry of entries) {
        const path = (folder && folder + "/") + spelled(entry.name);
        if (unfinished.test(entry.name)) await rm(join(this.#root, path), { force: true });
        if (neverMoves(entry.isDirectory() ? path + "/x" : path)) continue;
        if (entry.isDirectory()) folders.push(path);
        else if (entry.isFile()) found.add(path);
      }
    }
    return found;
  }

  async #folders(path: string): Promise<void> {
    let at = this.#root;
    for (const name of path.split("/").slice(0, -1)) {
      const parent = at;
      at = join(at, name);
      const now = await lstat(at).catch(orNone);
      if (now && !now.isDirectory()) throw Object.assign(new Error("Not a folder"), { code: "ENOTDIR" });
      if (now) continue;
      await mkdir(at).catch(error => { if (error.code !== "EEXIST") throw error; });
      await flush(parent);
    }
  }
}
