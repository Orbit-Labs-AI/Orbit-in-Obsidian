import { createHash, randomUUID } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { link, lstat, mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { blobId } from "../git/index.ts";
import { most, neverMoves } from "./left-out.ts";
import { Trouble } from "./trouble.ts";

interface Seen { readonly oid: string; readonly bytes: number; readonly sum: string; readonly stamp: string }
interface Read { readonly seen: Seen; readonly bytes?: Buffer }
const absent = (error: unknown) => { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; };
const stat = (file: string) => lstat(file, { bigint: true }).catch(absent);
const stamp = (s: BigIntStats) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":");
const busy = () => Object.assign(new Error("File changed"), { code: "EBUSY" });

async function flush(path: string) {
  if (process.platform === "win32") return;
  const handle = await open(path, "r");
  try { await handle.sync(); } finally { await handle.close(); }
}

export class Folder {
  readonly files = new Map<string, Seen>();
  readonly blocked = new Set<string>();
  readonly #root: string;
  readonly #format: string;
  readonly #landing: string;
  readonly #rules: readonly string[];
  policy = "";
  readonly #frozen = new Map<string, Buffer>();
  #staged = false;

  constructor(root: string, format: string, gitDir: string, common: string) {
    this.#root = root;
    this.#format = format;
    this.#landing = join(gitDir, ".orbit-landing");
    this.#rules = ["exclude", "attributes"].map(name => join(common, "info", name));
  }

  get pending() { return this.#staged; }

  async look(paths: Iterable<string> | "all", signal: AbortSignal, failed?: (path: string) => void, shared?: ReadonlyMap<string, string>): Promise<string[]> {
    const all = paths === "all", found = all ? await this.#walk(signal) : new Set(paths);
    const pending = new Map<string, Seen | null>(), queue = found.values();
    this.#frozen.clear();
    let room = 64 * 1024 * 1024;
    const workers = await Promise.allSettled(Array.from({ length: 16 }, async () => {
      for (const path of queue) {
        signal.throwIfAborted();
        const old = this.files.get(path);
        let read;
        try { read = all || await this.eligible(path) ? await this.#read(join(this.#root, path), path, old) : null; }
        catch (error) { failed?.(path); throw error; }
        if (read?.bytes && read.seen.oid !== shared?.get(path) && read.bytes.length <= room) {
          room -= read.bytes.length;
          this.#frozen.set(path, read.bytes);
        }
        if (old !== read?.seen) pending.set(path, read?.seen ?? null);
      }
    }));
    for (const worker of workers) if (worker.status === "rejected") throw worker.reason;
    if (all) for (const path of this.files.keys()) if (!found.has(path)) pending.set(path, null);
    const changed: string[] = [];
    for (const [path, now] of pending) {
      if (now?.oid !== this.files.get(path)?.oid) changed.push(path);
      if (now) this.files.set(path, now); else this.files.delete(path);
    }
    return changed;
  }

  async eligible(path: string, create = false) {
    if (neverMoves(path)) return false;
    let dir = this.#root;
    for (const name of path.split("/").slice(0, -1)) {
      const parent = dir;
      dir = join(dir, name);
      let entry = await stat(dir);
      if (!entry && create) {
        await mkdir(dir).catch(error => { if (error.code !== "EEXIST") throw error; });
        await flush(parent);
        entry = await stat(dir);
      }
      if (!entry) return !create;
      if (!entry.isDirectory() || await stat(join(dir, ".git"))) return false;
    }
    const file = await stat(join(this.#root, path));
    return !file || file.isFile();
  }

  async unchanged(path: string) {
    if (!await this.eligible(path)) return false;
    const now = await stat(join(this.#root, path)), seen = this.files.get(path);
    return now ? seen?.stamp === stamp(now) : !seen;
  }

  async frozen(path: string) {
    const bytes = this.#frozen.get(path);
    if (bytes) return bytes;
    if (!this.files.has(path)) return null;
    if (!await this.eligible(path)) throw busy();
    const read = await this.#read(join(this.#root, path), path);
    if (!read?.bytes || read.seen.oid !== this.files.get(path)?.oid) throw busy();
    return read.bytes;
  }

  release() { this.#frozen.clear(); }

  async #read(file: string, path: string, old?: Seen): Promise<Read | null> {
    const before = await stat(file);
    if (!before) return null;
    if (!before.isFile()) throw busy();
    const id = stamp(before);
    if (old?.stamp === id) return { seen: old };
    if (before.size > most) return { seen: { oid: "too-large", bytes: Number(before.size), sum: "", stamp: id } };
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    let bytes;
    try {
      if (stamp(await handle.stat({ bigint: true })) !== id) throw busy();
      bytes = await handle.readFile();
    } finally { await handle.close(); }
    const after = await stat(file);
    if (!after || stamp(after) !== id || BigInt(bytes.length) !== after.size) throw busy();
    const sum = path.startsWith("Orbit/") ? createHash("sha256").update(bytes).digest("hex").slice(0, 20) : "";
    return { bytes, seen: { oid: blobId(this.#format, bytes), bytes: bytes.length, sum, stamp: id } };
  }

  async #walk(signal: AbortSignal) {
    const found = new Set<string>(), folders = [""], rules = [...this.#rules];
    this.blocked.clear();
    for (let folder; (folder = folders.pop()) !== undefined;) {
      signal.throwIfAborted();
      const entries = await readdir(join(this.#root, folder), { withFileTypes: true });
      if (folder && entries.some(entry => entry.name === ".git")) { this.blocked.add(folder); continue; }
      for (const entry of entries) {
        const name = process.platform === "darwin" ? entry.name.normalize("NFC") : entry.name;
        const path = (folder && folder + "/") + name;
        if (name === ".gitignore" || name === ".gitattributes") rules.push(join(this.#root, path));
        const why = neverMoves(path);
        if (why === "hidden") continue;
        if (why || !entry.isFile() && !entry.isDirectory()) this.blocked.add(path);
        else if (entry.isDirectory()) folders.push(path);
        else found.add(path);
      }
    }
    const marks: string[] = [];
    for (const file of rules) {
      const status = await stat(file);
      if (status) marks.push(file, stamp(status));
    }
    this.policy = JSON.stringify(marks);
    return found;
  }

  async put(path: string, seen: string | null, bytes: Uint8Array | null, written: () => unknown) {
    if (!await this.eligible(path, !!bytes)) return false;
    const file = join(this.#root, path), dir = join(this.#landing, randomUUID());
    await mkdir(dir, { recursive: true });
    this.#staged = true;
    const part = join(dir, ".orbit-git-next.part"), prior = join(dir, "prior"), intent = join(dir, "intent");
    if (bytes) {
      const handle = await open(part, "wx");
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    }
    await written();
    if (!await this.unchanged(path)) return false;
    const plan = await open(intent, "wx");
    try { await plan.writeFile(JSON.stringify({ path, seen })); await plan.sync(); } finally { await plan.close(); }
    await flush(dir);
    if (seen) {
      await rename(file, prior);
      if ((await this.#read(prior, path))?.seen.oid !== seen) {
        await link(prior, file);
        throw new Trouble("recovery");
      }
    }
    if (bytes) await link(part, file).catch(error => {
      if (error.code === "EEXIST") throw new Trouble("recovery");
      throw error;
    });
    await flush(dirname(file));
    await rename(intent, join(dir, "done"));
    await flush(dir);
    return true;
  }

  async recover() {
    const landed: string[] = [];
    const stage = await stat(this.#landing);
    if (!stage) return landed;
    if (!stage.isDirectory()) throw new Trouble("recovery");
    const entries = await readdir(this.#landing);
    this.#staged = true;
    for (const name of entries) {
      const dir = join(this.#landing, name), prior = join(dir, "prior");
      if (!/^[a-f0-9-]{36}$/.test(name) || !(await stat(dir))?.isDirectory()) throw new Trouble("recovery");
      const files = await readdir(dir, { withFileTypes: true });
      if (files.some(file => !file.isFile() || !["prior", "intent", "done", ".orbit-git-next.part"].includes(file.name))) throw new Trouble("recovery");
      const done = await readFile(join(dir, "done"), "utf8").catch(absent);
      const plan = done ?? await readFile(join(dir, "intent"), "utf8").catch(absent);
      const moved = await stat(prior);
      if (!plan && !moved) continue;
      if (!plan) throw new Trouble("recovery");
      const { path, seen } = JSON.parse(plan);
      if (!await this.eligible(path)) throw new Trouble("recovery");
      if (!done) {
        if (moved && !await stat(join(this.#root, path))) await link(prior, join(this.#root, path));
        throw new Trouble("recovery");
      }
      if (moved && (await this.#read(prior, path))?.seen.oid !== seen) throw new Trouble("recovery");
      landed.push(path);
    }
    return landed;
  }

  async finish() {
    if (!this.#staged) return;
    await this.recover();
    await rm(this.#landing, { recursive: true, force: true });
    this.#staged = false;
  }
}
