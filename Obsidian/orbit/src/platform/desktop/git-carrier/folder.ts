import { orbitFolder } from "../../../shared/orbit-root.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { copyFile, link, lstat, mkdir, open, readdir, readFile, rename, rm, stat as targetStat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { blobId } from "../git/index.ts";
import { inspectWindows } from "../windows-job.ts";
import type { MoveJournal, MoveStep } from "../../pages/carried-moves.ts";
import { most, neverMoves } from "./left-out.ts";
import type { Rename } from "./renames.ts";
import { isKeptCopy, keptName } from "./aside.ts";
import type { HeldWhy } from "../../../contracts/sync.ts";
import type { OldFile } from "../../services/obsolete.ts";

interface Seen { readonly oid: string; readonly bytes: number; readonly sum: string; readonly stamp: string }
interface Read { readonly seen: Seen; readonly bytes?: Buffer }
interface PendingJoin { readonly base: string | null; readonly peer: string | null }
interface Joined extends PendingJoin { readonly dir: string; readonly seen: string | null; readonly result: string | null }
const absent = (error: unknown) => { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; };
const stat = (file: string) => lstat(file, { bigint: true }).catch(absent);
const stamp = (s: BigIntStats) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":");
const inode = (s: BigIntStats) => s.dev + ":" + s.ino;
const MAX_EXCLUDE_BYTES = 1_048_576;
const contentHash = (bytes: Uint8Array) => "sha256:" + createHash("sha256").update(bytes).digest("hex");
const clone = (from: string, to: string) => copyFile(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
export function fileIssue(error: unknown): HeldWhy {
  const code = (error as NodeJS.ErrnoException).code;
  if (["EBUSY", "EPERM", "EACCES", "ENOENT", "EMFILE", "ENFILE", "EAGAIN"].includes(code ?? "")) return "busy";
  if (["full", "not-saved", "off", "ENOSPC", "EDQUOT"].includes(code ?? "")
    || (error as { name?: unknown } | null)?.name === "QuotaExceededError") return "full";
  if (code === "EEXIST") return "uncertain";
  if (["ENAMETOOLONG", "EINVAL", "ENOTDIR", "EISDIR", "ELOOP"].includes(code ?? "")) return "name";
  throw error;
}
const busy = () => Object.assign(new Error("File changed"), { code: "EBUSY" });

async function flush(path: string) {
  if (process.platform === "win32") return;
  const handle = await open(path, "r");
  try { await handle.sync(); } finally { await handle.close(); }
}

export class Folder {
  readonly files = new Map<string, Seen>();
  readonly copies = new Set<string>();
  readonly blocked = new Map<string, HeldWhy>();
  readonly #clean = new Map<string, { path: string; stamp: string } | null>();
  readonly #questions = new Map<string, string>();
  readonly joining = new Map<string, Joined>();
  readonly #root: string;
  readonly #format: string;
  readonly #landing: string;
  readonly #exclude: string;
  readonly #rules: string[];
  readonly #marks = new Map<string, string>();
  readonly #blobs = new Map<string, string>();
  #excludeToken: string | null | undefined;
  #excludeRevision = 0;
  #ownPolicy: { readonly from: string; readonly to: string } | undefined;
  policy = "";
  readonly #frozen = new Map<string, Buffer>();
  #staged = false;
  #movePending = false;

  constructor(root: string, format: string, gitDir: string, common: string, excludes?: string) {
    this.#root = root;
    this.#format = format;
    this.#landing = join(gitDir, ".orbit-landing");
    const git = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "git");
    this.#exclude = join(common, "info/exclude");
    this.#rules = [this.#exclude, join(common, "info/attributes"), join(git, "attributes"),
      excludes ? resolve(root, excludes.replace(/^~(?=[/\\])/, homedir())) : join(git, "ignore")];
  }

  get pending() { return this.#staged || this.#movePending; }

  get #moveFile() { return join(this.#landing, "move.json"); }

  readonly moveJournal: MoveJournal = {
    begin: async (temporary, steps) => {
      await mkdir(this.#landing, { recursive: true });
      this.#movePending = true;
      const part = join(this.#landing, "move-" + randomUUID() + ".tmp");
      const handle = await open(part, "wx");
      try {
        await handle.writeFile(JSON.stringify({ temporary, steps }));
        await handle.sync();
      } finally { await handle.close(); }
      await rename(part, this.#moveFile);
      await flush(this.#landing);
    },
    end: async () => {
      await rm(this.#moveFile, { force: true });
      await flush(this.#landing).catch(() => {});
      this.#movePending = false;
    },
  };

  #entries(dir: string, cache?: Map<string, Promise<Set<string> | null>>): Promise<Set<string> | null> {
    const cached = cache?.get(dir);
    if (cached) return cached;
    const promise = readdir(dir).then(
      list => new Set(process.platform === "darwin" ? list.map(name => name.normalize("NFC")) : list),
      error => {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT" || code === "ENOTDIR") return null;
        throw error;
      },
    );
    cache?.set(dir, promise);
    return promise;
  }

  async #exactPath(path: string, cache?: Map<string, Promise<Set<string> | null>>): Promise<boolean> {
    let dir = this.#root;
    for (const part of path.split("/")) {
      const entries = await this.#entries(dir, cache);
      if (!entries?.has(part)) return false;
      dir = join(dir, part);
    }
    return true;
  }

  async look(paths: Iterable<string> | "all", signal: AbortSignal, failed?: (path: string) => void, shared?: ReadonlyMap<string, string>, force?: ReadonlySet<string>): Promise<string[]> {
    const all = paths === "all", found = all ? await this.#walk(signal) : new Set(paths);
    const pending = new Map<string, Seen | null>(), queue = found.values();
    const dirCache = all ? undefined : new Map<string, Promise<Set<string> | null>>();
    this.#frozen.clear();
    let room = 64 * 1024 * 1024;
    const workers = await Promise.allSettled(Array.from({ length: 16 }, async () => {
      for (const path of queue) {
        signal.throwIfAborted();
        const old = this.files.get(path);
        if (neverMoves(path)) continue;
        if (!all) this.blocked.delete(path);
        let read;
        try {
          const again = force?.has(path) ?? false;
          read = all
            ? await this.#read(join(this.#root, path), path, old, again)
            : await this.#exactPath(path, dirCache) && await this.eligible(path)
              ? await this.#read(join(this.#root, path), path, old, again)
              : null;
        }
        catch (error) { this.blocked.set(path, fileIssue(error)); failed?.(path); continue; }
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

  async #directories(parts: string[], create: boolean) {
    let dir = this.#root;
    for (const name of parts) {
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
    return true;
  }

  async eligible(path: string, create = false) {
    if (neverMoves(path) || !await this.#directories(path.split("/").slice(0, -1), create)) return false;
    const file = await stat(join(this.#root, path));
    return !file || file.isFile();
  }

  async unchanged(path: string) {
    if (!await this.eligible(path)) return false;
    const now = await this.#exactPath(path) ? await stat(join(this.#root, path)) : null, seen = this.files.get(path);
    return now ? seen?.stamp === stamp(now) : !seen;
  }

  async retired(signal: AbortSignal, tracked: ReadonlyMap<string, string>) {
    const files: OldFile[] = [];
    const cache = new Map<string, Promise<Set<string> | null>>();
    let total = 0;
    for (const [path, version] of tracked) {
      signal.throwIfAborted();
      if (!await this.#directories(path.split("/").slice(0, -1), false) || !await this.#exactPath(path, cache)) continue;
      const file = join(this.#root, path), entry = await stat(file);
      if (!entry?.isFile() || entry.nlink !== 1n) continue;
      total += Number(entry.size);
      if (files.length >= 2_000 || total > 32 * 1024 * 1024) throw busy();
      const read = await this.#read(file, path);
      if (!read?.bytes || read.seen.stamp !== stamp(entry) || read.seen.oid !== version) continue;
      files.push({ path, version, identity: read.seen.stamp, bytes: read.seen.bytes, modified: Number(entry.mtimeMs),
        linked: false, text: new TextDecoder("utf-8", { fatal: true }).decode(read.bytes) });
    }
    return files;
  }

  async stillRetired(files: readonly Pick<OldFile, "path" | "identity">[]) {
    const inodes = new Map<string, string>();
    for (const { path, identity } of files) {
      const ino = identity.split(":")[1];
      if (!ino) return false;
      inodes.set(path, ino);
    }
    if ((await this.inUse([...inodes.keys()], false, inodes)).size) return false;
    const cache = new Map<string, Promise<Set<string> | null>>();
    for (const { path, identity } of files) {
      if (!await this.#directories(path.split("/").slice(0, -1), false) || !await this.#exactPath(path, cache)) return false;
      const entry = await stat(join(this.#root, path));
      if (!entry?.isFile() || entry.nlink !== 1n || stamp(entry) !== identity) return false;
    }
    return true;
  }

  async frozen(path: string) {
    const bytes = this.#frozen.get(path);
    if (bytes) return bytes;
    if (!this.files.has(path)) return null;
    if (!await this.#exactPath(path) || !await this.eligible(path)) throw busy();
    const read = await this.#read(join(this.#root, path), path);
    if (!read?.bytes || read.seen.oid !== this.files.get(path)?.oid) throw busy();
    return read.bytes;
  }

  release() { this.#frozen.clear(); }

  async #read(file: string, path: string, old?: Seen, force = false): Promise<Read | null> {
    const before = await stat(file);
    if (!before) return null;
    if (!before.isFile()) throw busy();
    const id = stamp(before);
    if (!force && old?.stamp === id) return { seen: old };
    if (before.size > most) return { seen: { oid: "too-large", bytes: Number(before.size), sum: "", stamp: id } };
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    let bytes;
    try {
      if (stamp(await handle.stat({ bigint: true })) !== id) throw busy();
      bytes = await handle.readFile();
    } finally { await handle.close(); }
    const after = await stat(file);
    if (!after || stamp(after) !== id || BigInt(bytes.length) !== after.size) throw busy();
    const sum = path.startsWith(orbitFolder) ? createHash("sha256").update(bytes).digest("hex").slice(0, 20) : "";
    return { bytes, seen: { oid: blobId(this.#format, bytes), bytes: bytes.length, sum, stamp: id } };
  }

  async #walk(signal: AbortSignal) {
    const found = new Set<string>(), folders = [""], rules = [...this.#rules];
    const excludeRevision = this.#excludeRevision;
    this.blocked.clear();
    this.copies.clear();
    for (let folder; (folder = folders.pop()) !== undefined;) {
      signal.throwIfAborted();
      const entries = await readdir(join(this.#root, folder), { withFileTypes: true });
      if (folder && entries.some(entry => entry.name === ".git")) { this.blocked.set(folder, "name"); continue; }
      for (const entry of entries) {
        const name = process.platform === "darwin" ? entry.name.normalize("NFC") : entry.name;
        const path = (folder && folder + "/") + name;
        if (name === ".gitignore" || name === ".gitattributes") rules.push(join(this.#root, path));
        const why = neverMoves(path);
        if (entry.isFile() && isKeptCopy(path)) this.copies.add(path);
        if (why === "hidden" || why === "excluded") continue;
        if (why || !entry.isFile() && !entry.isDirectory()) this.blocked.set(path, "name");
        else if (entry.isDirectory()) folders.push(path);
        else found.add(path);
      }
    }
    const nextMarks = new Map<string, string>(), nextBlobs = new Map<string, string>();
    for (const file of rules) {
      const { mark, status } = await this.#ruleMark(file);
      if (!mark) continue;
      nextMarks.set(file, mark);
      if (status && file.endsWith(".gitignore") && status.isFile() && status.size < 1_048_576) {
        const bytes = await readFile(file).catch(error => { fileIssue(error); return null; });
        if (bytes) nextBlobs.set(file, blobId(this.#format, bytes));
      }
    }
    if (this.#excludeRevision !== excludeRevision) {
      let seen: number;
      do {
        seen = this.#excludeRevision;
        const mark = await this.#excludeDigest();
        if (mark === null) nextMarks.delete(this.#exclude); else nextMarks.set(this.#exclude, mark);
      } while (seen !== this.#excludeRevision);
    }
    const marks: string[] = [];
    for (const file of rules) {
      const mark = nextMarks.get(file);
      if (mark !== undefined) marks.push(file, mark);
    }
    this.#marks.clear();
    for (const [file, mark] of nextMarks) this.#marks.set(file, mark);
    this.#blobs.clear();
    for (const [file, oid] of nextBlobs) this.#blobs.set(file, oid);
    this.#excludeToken = nextMarks.get(this.#exclude) ?? null;
    this.policy = JSON.stringify(marks);
    return found;
  }

  async #excludeDigest(): Promise<string | null> {
    const status = await stat(this.#exclude);
    if (!status) return null;
    if (!status.isFile() || status.nlink !== 1n || status.size > BigInt(MAX_EXCLUDE_BYTES)) return "stat:" + stamp(status);
    try {
      const handle = await open(this.#exclude, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const opened = await handle.stat({ bigint: true });
        if (!opened.isFile() || opened.nlink !== 1n || opened.dev !== status.dev || opened.ino !== status.ino || opened.size > BigInt(MAX_EXCLUDE_BYTES)) {
          return "stat:" + stamp(status);
        }
        return contentHash(await handle.readFile());
      } finally { await handle.close(); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      return "stat:" + stamp(status);
    }
  }

  async #ruleMark(file: string): Promise<{ readonly mark: string | null; readonly status?: BigIntStats }> {
    if (file === this.#exclude) return { mark: await this.#excludeDigest() };
    const status = await stat(file);
    return status ? { mark: stamp(status), status } : { mark: null };
  }

  async initExclude(): Promise<void> {
    this.#excludeToken = await this.#excludeDigest();
  }

  async excludeMatches(expected: Buffer): Promise<boolean> {
    const mark = contentHash(expected);
    return this.#excludeToken === mark && await this.#excludeDigest() === mark;
  }

  async acceptOwnExclude(before: Buffer | null, after: Buffer): Promise<boolean> {
    const beforeMark = before === null ? null : contentHash(before);
    const afterMark = contentHash(after);
    if (this.#excludeToken === undefined || this.#excludeToken !== beforeMark) return false;
    if (await this.#excludeDigest() !== afterMark) return false;
    if (this.#excludeToken !== beforeMark) return false;
    this.#excludeToken = afterMark;
    this.#excludeRevision++;
    this.#marks.set(this.#exclude, afterMark);
    if (this.policy) {
      const previous = this.policy;
      const marks = JSON.parse(previous) as string[];
      let updated = false;
      for (let i = 0; i < marks.length; i += 2) {
        if (marks[i] === this.#exclude) {
          marks[i + 1] = afterMark;
          updated = true;
          break;
        }
      }
      if (!updated) marks.unshift(this.#exclude, afterMark);
      this.policy = JSON.stringify(marks);
      this.#ownPolicy = { from: previous, to: this.policy };
    }
    return true;
  }

  policyChanged(before: string): boolean {
    const transition = this.#ownPolicy;
    this.#ownPolicy = undefined;
    if (before === this.policy) return false;
    return !(transition && before === transition.from && this.policy === transition.to);
  }

  clearOwnPolicy(): void {
    this.#ownPolicy = undefined;
  }

  matches(rules: ReadonlyMap<string, string>) {
    for (const [path, oid] of rules) if (this.#blobs.get(join(this.#root, path)) !== oid) return false;
    return true;
  }

  #ruleFiles(paths: string[]) {
    const files = new Set(this.#rules);
    for (const path of paths) for (let dir = dirname(join(this.#root, path)); ; dir = dirname(dir)) {
      files.add(join(dir, ".gitignore")).add(join(dir, ".gitattributes"));
      if (dir === this.#root || dir === dirname(dir)) break;
    }
    return files;
  }

  async rememberRules(paths: string[]) {
    this.#marks.clear();
    for (const path of this.#ruleFiles(paths)) {
      const { mark } = await this.#ruleMark(path);
      if (path === this.#exclude) this.#excludeToken = mark;
      if (mark) this.#marks.set(path, mark);
    }
  }

  async unchangedRules(paths: string[]) {
    for (const path of this.#ruleFiles(paths)) {
      const { mark } = await this.#ruleMark(path);
      if (mark !== (this.#marks.get(path) ?? null)) return false;
    }
    return true;
  }

  async inUse(paths: string[], displaced = false, inodes?: ReadonlyMap<string, number | string>) {
    const held = new Set<string>();
    for (let i = 0; i < paths.length; i += 96) {
      const batch = paths.slice(i, i + 96), files = batch.map(path => displaced ? join(path, "prior") : join(this.#root, path));
      if (process.platform === "win32") {
        const indexes = await inspectWindows("--files", files);
        for (const index of indexes.split(/\s+/)) if (index) held.add(batch[Number(index)]!);
        continue;
      }
      const program = process.platform === "darwin" ? "/usr/sbin/lsof" : "/usr/bin/lsof";
      const result = await promisify(execFile)(program, ["-nP", "-Fi", "--", ...files], { timeout: 5000 }).catch(error => {
        if (error.code === 1 && (!error.stderr || /WARNING:|No such file or directory/.test(error.stderr))) return { stdout: String(error.stdout) };
        if (process.platform === "linux" && error.code === "ENOENT") return null;
        throw error;
      });
      const ids = new Set(result?.stdout.split(/\s+/));
      if (!result) for (const fd of await readdir("/proc/self/fd")) {
        const info = await targetStat("/proc/self/fd/" + fd, { bigint: true }).catch(absent);
        if (info) ids.add("i" + info.ino);
      }
      batch.forEach(path => {
        const key = displaced ? this.#clean.get(path) : this.files.get(path);
        if (ids.has("i" + (inodes?.get(path) ?? key?.stamp.split(":")[1]))) held.add(path);
      });
    }
    return held;
  }

  async prior(path: string) {
    const pending = this.joining.get(path);
    if (!pending) return this.frozen(path);
    if (!pending.seen) return null;
    const found = await this.#read(join(pending.dir, "prior"), path);
    if (!found?.bytes || found.seen.oid !== pending.seen) throw busy();
    return found.bytes;
  }

  async confirmJoin(path: string) {
    const pending = this.joining.get(path);
    if (!pending) return;
    if ((this.files.get(path)?.oid ?? null) !== pending.result || !await this.unchanged(path)) throw busy();
    await rename(join(pending.dir, "done"), join(pending.dir, "confirmed"));
    await flush(pending.dir);
    this.joining.delete(path);
  }

  async put(path: string, seen: string | null, bytes: Uint8Array | null, written: () => Promise<void>, readyNow?: () => boolean, review?: PendingJoin, aside = false) {
    if (!await this.eligible(path, !!bytes)) throw busy();
    const file = join(this.#root, path), dir = join(this.#landing, randomUUID());
    await mkdir(dir, { recursive: true });
    this.#staged = true;
    const part = join(dir, ".orbit-git-next.part"), prior = join(dir, "prior"), intent = join(dir, "intent");
    const ready = join(dir, "ready"), install = join(ready, ".orbit-git-next.part");
    if (bytes) {
      const handle = await open(part, "wx");
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      await mkdir(ready);
      await clone(part, install);
    }
    const plan = await open(intent, "wx");
    try {
      await plan.writeFile(JSON.stringify({ path, seen, next: bytes && inode((await stat(install))!),
        ...review && { review: { ...review, result: bytes && blobId(this.#format, bytes) } },
      }));
      await plan.sync();
    }
    finally { await plan.close(); }
    await flush(dir);
    await written();
    if (seen && (await this.inUse([path])).size) throw busy();
    if (!await this.unchanged(path) || readyNow && !readyNow()) throw busy();
    if (seen) {
      await rename(file, prior);
      if ((await this.#read(prior, path))?.seen.oid !== seen) throw busy();
      if (aside) {
        const copy = keptName(path, basename(dir));
        await link(prior, join(this.#root, copy));
        this.copies.add(copy);
        await flush(dirname(file));
      }
    }
    if (bytes) await link(install, file);
    await rename(intent, join(dir, "done"));
    if (bytes) await rm(install);
    await flush(dirname(file));
    return true;
  }

  async respell(pairs: readonly Rename[], verify: () => Promise<void>) {
    const result = new Map<string, HeldWhy | null>();
    const active = pairs.map(pair => ({ ...pair, current: pair.from }));
    for (const pair of active) {
      if (result.has(pair.from)) continue;
      const parts = pair.to.split("/");
      for (let i = 0; i < parts.length; i++) {
        const before = pair.current.split("/").slice(0, i + 1).join("/"), after = parts.slice(0, i + 1).join("/");
        if (before === after) continue;
        const dir = i < parts.length - 1, group = dir ? active.filter(item => item.current.startsWith(before + "/")) : [pair];
        const old = join(this.#root, before), next = join(this.#root, after);
        const temporary = before + " (Orbit kept " + randomUUID() + ")", temp = join(this.#root, temporary);
        try {
          if (this.#movePending || await this.#exactPath(after) || !await this.#exactPath(before) || await stat(temp)) throw busy();
          if (dir) {
            const expected = new Set(group.map(item => item.current));
            const todo = [before];
            for (let path; (path = todo.pop());) {
              for (const entry of await readdir(join(this.#root, path), { withFileTypes: true })) {
                const name = path + "/" + entry.name.normalize("NFC");
                if (entry.isDirectory() && !neverMoves(name)) todo.push(name);
                else if (!entry.isFile() || !expected.delete(name)) throw busy();
              }
            }
            if (expected.size) throw busy();
          }
          for (const item of group) {
            if (!await this.eligible(item.current) || (await this.#read(join(this.#root, item.current), item.current))?.seen.oid !== item.seen) throw busy();
          }
          await verify();
          await this.moveJournal.begin(temporary, [{ from: before, to: temporary }, { from: temporary, to: after }]);
          await rename(old, temp);
          await verify();
          if (await stat(next)) throw busy();
          if (dir) await rename(temp, next);
          else {
            if ((await this.#read(temp, pair.from))?.seen.oid !== pair.seen) throw busy();
            await link(temp, next);
            await rm(temp);
          }
          await flush(dirname(next));
          await this.moveJournal.end();
          for (const item of group) item.current = after + item.current.slice(before.length);
        } catch (error) {
          if (this.#movePending) await this.#recoverMove(new Set());
          for (const item of group) result.set(item.from, fileIssue(error));
          break;
        }
      }
      if (!result.has(pair.from)) result.set(pair.from, null);
    }
    return result;
  }

  async #recoverMove(doubtful: Set<string>) {
    const raw = await readFile(this.#moveFile, "utf8").catch(absent);
    if (raw === null) { this.#movePending = false; return; }
    this.#movePending = true;
    let intent: { temporary?: unknown; steps?: unknown };
    try { intent = JSON.parse(raw); } catch { await rm(this.#moveFile, { force: true }); this.#movePending = false; return; }
    if (typeof intent.temporary !== "string" || !Array.isArray(intent.steps)) {
      await rm(this.#moveFile, { force: true });
      this.#movePending = false;
      return;
    }
    const steps = intent.steps.filter((s): s is MoveStep =>
      !!s && typeof (s as MoveStep).from === "string" && typeof (s as MoveStep).to === "string");
    if (!await this.#exactPath(intent.temporary)) {
      await rm(this.#moveFile, { force: true });
      await flush(this.#landing).catch(() => {});
      this.#movePending = false;
      return;
    }
    const dirs = new Set<string>();
    let blocked = false;
    for (let i = steps.length - 2; i >= 0; i--) {
      const { from, to } = steps[i]!;
      if (!await this.#exactPath(to)) continue;
      if (await stat(join(this.#root, from))) {
        blocked = true;
        doubtful.add(from);
        continue;
      }
      try {
        await rename(join(this.#root, to), join(this.#root, from));
        dirs.add(dirname(join(this.#root, from)));
        dirs.add(dirname(join(this.#root, to)));
      } catch (error) {
        blocked = true;
        this.blocked.set(from, fileIssue(error));
        doubtful.add(from);
      }
    }
    for (const dir of dirs) await flush(dir).catch(() => {});
    if (!blocked && !await this.#exactPath(intent.temporary)) {
      await rm(this.#moveFile, { force: true });
      await flush(this.#landing).catch(() => {});
      this.#movePending = false;
    } else {
      for (const { from, to } of steps) {
        if (from !== intent.temporary) doubtful.add(from);
        if (to !== intent.temporary) doubtful.add(to);
      }
    }
  }

  async recover() {
    const landed: string[] = [], doubtful = new Set<string>();
    const stage = await stat(this.#landing);
    if (!stage?.isDirectory()) return { landed, doubtful };
    await this.#recoverMove(doubtful);
    this.#staged = true;
    for (const id of await readdir(this.#landing)) {
      const dir = join(this.#landing, id), prior = join(dir, "prior");
      if (!/^[a-f0-9-]{36}$/.test(id) || !(await stat(dir))?.isDirectory()) continue;
      const confirmed = await readFile(join(dir, "confirmed"), "utf8").catch(absent);
      const done = confirmed ?? await readFile(join(dir, "done"), "utf8").catch(absent);
      const plan = done ?? await readFile(join(dir, "intent"), "utf8").catch(absent);
      const moved = await stat(prior);
      if (!plan?.endsWith("}")) { if (!moved) this.#clean.set(dir, null); continue; }
      const { path, seen, next, review } = JSON.parse(plan);
      if (this.#clean.has(dir)) continue;
      if (!await this.eligible(path)) { doubtful.add(path); continue; }
      const file = join(this.#root, path), current = await stat(file);
      const installed = !!done || !!(next && current && inode(current) === next);
      try {
        if (!installed && moved && !current) await link(prior, file);
        const changed = moved && (await this.#read(prior, path))?.seen.oid !== seen;
        const third = !installed && current && (moved || !seen) && (await this.#read(file, path))?.seen.oid !== seen;
        if (changed || third || await stat(join(dir, "question"))) {
          await this.#keep(path, dir);
          doubtful.add(path);
          continue;
        }
        if (installed && review && !confirmed) {
          if (!done) await rename(join(dir, "intent"), join(dir, "done"));
          this.joining.set(path, { dir, seen, base: review.base, peer: review.peer, result: review.result });
          continue;
        }
        if (installed) landed.push(path);
        this.#clean.set(dir, installed && moved ? { path, stamp: stamp(moved) } : null);
      } catch (error) { this.blocked.set(path, fileIssue(error)); doubtful.add(path); }
    }
    return { landed, doubtful };
  }

  async #keep(path: string, dir: string) {
    this.#questions.set(path, dir);
    const marker = join(dir, "question"), prior = join(dir, "prior");
    if (!await stat(marker)) await writeFile(marker, "", { flag: "wx" });
    if (!await stat(prior)) return;
    const copy = keptName(path, basename(dir)), target = join(this.#root, copy);
    if (!await stat(target) && await this.eligible(path)) await link(prior, target);
    this.copies.add(copy);
  }

  doubtful(path: string) { return this.#questions.has(path); }

  resolved(path: string) {
    const dir = this.#questions.get(path);
    if (dir) { this.#clean.set(dir, null); this.#questions.delete(path); }
  }

  async finish() {
    const doubtful = new Set<string>();
    const open = await this.inUse([...this.#clean].flatMap(([dir, prior]) => prior ? [dir] : []), true);
    for (const [dir, prior] of this.#clean) {
      const now = prior && await stat(join(dir, "prior"));
      if (prior && now && (open.has(dir) || stamp(now) !== prior.stamp)) {
        await this.#keep(prior.path, dir);
        doubtful.add(prior.path);
      } else await rm(dir, { recursive: true, force: true });
      this.#clean.delete(dir);
    }
    this.#staged = false;
    return doubtful;
  }
}
