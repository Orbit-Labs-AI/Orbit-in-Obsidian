import { createHash } from "node:crypto";
import { lstat, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { CommitInfo, GitRepository } from "../git/index.ts";
import type { HeldWhy, OwnCommits } from "../../../contracts/sync.ts";
import { Trouble } from "./trouble.ts";
import { neverMoves } from "./left-out.ts";
import { LocalMoves, type KnownMove } from "./moves.ts";

const key = (...values: unknown[]) => createHash("sha256").update(JSON.stringify(values)).digest("hex").slice(0, 32);
const operation = /^(?:MERGE_HEAD|CHERRY_PICK_HEAD|REVERT_HEAD|REBASE_HEAD|BISECT_START|rebase-(?:apply|merge)|sequencer)$/;
type Points = { shared: string; common: string; track: string };

export class WorkingCopy {
  readonly moves = new LocalMoves();
  readonly removed = new Map<string, string>();
  readonly checkouts = new Map<string, string | null>();
  previousHead: string | undefined;
  readonly #repo: GitRepository;
  readonly #file: string;
  readonly #alone: () => Promise<void>;
  readonly #points: Partial<Points> = {};
  #refs = "";
  #branch = "";
  #blocked: OwnCommits | undefined;
  #saving: { from: string; to: string } | undefined;
  get ownCommits() { return this.#blocked?.head === this.#head ? this.#blocked : undefined; }
  #head = "";
  #known = false;
  firstHead: string | undefined;
  get head() { return this.#head; }
  get apart() { return !!this.points.shared && this.#head !== this.points.shared; }
  readonly #watch = new Set([join(homedir(), ".gitconfig"), join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "git/config")]);
  #mark = "";
  #policy = "";
  pending: { from: string; to: string; moves?: readonly KnownMove[] } | undefined;

  constructor(repo: GitRepository, root: string, device: string, alone: () => Promise<void>) {
    this.#repo = repo;
    this.#watch.add(join(root, ".git"));
    this.#file = join(device, "position-" + key(root) + ".json");
    this.#alone = alone;
  }

  get points() { return this.#points as Points; }

  async #signature(ownLock = false) {
    const { folder, common } = this.#repo, entries = await readdir(folder);
    if (entries.includes("HEAD.lock") || !ownLock && entries.includes("index.lock")) throw new Trouble("locked");
    if (entries.some(name => operation.test(name))) throw new Trouble("unfinished");
    const paths = [...this.#watch, join(folder, "HEAD"), join(folder, "config.worktree"),
      join(common, "config"), join(common, "packed-refs"),
      ...this.#repo.refFormat === "reftable" ? [join(common, "reftable/tables.list")] : [], join(folder, "index"), join(common, "refs/heads", this.#branch)];
    return (await Promise.all(paths.map(path => lstat(path, { bigint: true }).then(s =>
      path === join(folder, "index") ? s.ino + ":" + s.mtimeNs : s.isDirectory() && path.endsWith(".git") ? s.dev + ":" + s.ino : String(s.ctimeNs), error => {
      if (error.code !== "ENOENT") throw error;
      return "-";
    })))).join("/");
  }

  async verify(signal: AbortSignal, starting = false) {
    signal.throwIfAborted();
    if (this.#mark !== await this.#signature()) await this.check(signal, starting);
    else await this.#alone();
  }

  async check(signal: AbortSignal, starting = false) {
    const repo = this.#repo;
    const [{ branch, remote, author, signs, sshKey, hooks, crlf, excludes, ignoreCase }, head, unresolved] = await Promise.all([
      repo.settings(signal, this.#watch), repo.head(signal), repo.unresolved(signal), this.#alone(),
    ]);
    if (unresolved) throw new Trouble("unfinished");
    if (!branch) throw new Trouble("detached");
    await repo.requireSingleCheckout(branch, signal);
    if (!remote) throw new Trouble("no-remote");
    if (this.#refs && (this.#branch !== branch || !starting && this.#head !== (head ?? ""))) throw new Trouble("moved");
    if (!head && this.points.shared && this.firstHead !== "") throw new Trouble("no-branch");
    if (remote.fetch !== remote.push) throw new Trouble("addresses");
    if (!author) throw new Trouble("no-author");
    if (signs && sshKey === undefined) throw new Trouble("signs");
    if (hooks.length) throw new Trouble("hooks");
    if (crlf) throw new Trouble("conversion");
    const policy = key(excludes, ignoreCase, author, signs, sshKey);
    if (this.#policy && policy !== this.#policy) throw new Trouble("policy");
    this.#policy = policy;
    const refs = "refs/orbit/" + key(repo.folder, repo.common, branch, remote) + "/";
    if (this.#refs && this.#refs !== refs) throw new Trouble("moved");
    this.#refs = refs;
    this.#branch = branch;
    this.#head = head ?? "";
    this.#mark = await this.#signature();
    return { remote, author, excludes, ignoreCase, signing: { signs, ...sshKey && { sshKey } } };
  }

  async bind(follow: boolean, signal: AbortSignal, branch?: string) {
    await this.#repo.clearIndexLock();
    const settings = await this.check(signal);
    if (branch && branch !== this.#branch) throw new Trouble("moved");
    const id = await readFile(this.#file, "utf8").then(JSON.parse, error => { if (error.code !== "ENOENT") throw error; return null; });
    if (id && id.refs !== this.#refs && !follow) throw new Trouble("moved");
    if (id?.refs === this.#refs) {
      this.pending = id.pending;
      this.firstHead = id.firstHead;
      this.#blocked = id.kept;
      this.#saving = id.saving;
      this.moves.restore(id.moves ?? []);
      this.previousHead = id.previousHead;
      for (const [path, version] of id.checkouts ?? []) this.checkouts.set(path, version);
    }
    if (id?.refs === this.#refs) for (const [path, version] of id.removed) this.removed.set(path, version);
    for await (const { name, oid } of this.#repo.refs(signal)) {
      if (name === "refs/remotes/" + settings.remote.name + "/" + settings.remote.branch || name.startsWith("refs/remotes/orbit/")) this.#known = true;
      if (!name.startsWith(this.#refs)) continue;
      const field = name.slice(this.#refs.length);
      if (field === "shared" || field === "common" || field === "track") this.#points[field] = oid;
    }
    const count = Object.keys(this.#points).length;
    if (count !== 3 && (count || id?.refs === this.#refs && this.pending?.from !== "")) throw new Trouble("moved");
    if (!this.#head && count && this.firstHead !== "") throw new Trouble("no-branch");
    if (count && id?.refs !== this.#refs) await this.save();
    return settings;
  }

  async canStart(signal: AbortSignal) {
    if (this.points.shared || this.#known || this.pending) return false;
    if (await this.#repo.staged(this.#head || null, signal)) throw new Trouble("unfinished");
    return true;
  }

  async begin(tip: string, files: ReadonlyMap<string, unknown>, author: CommitInfo["author"], signal: AbortSignal) {
    const base = await this.#repo.mergeBase(this.#head, tip, signal);
    if (!base) throw new Trouble("separate-history");
    const absent = new Map<string, null>();
    if (base === this.#head) for await (const { path, mode } of this.#repo.tree(base, signal))
      if (mode.startsWith("100") && !files.has(path) && !neverMoves(path)) absent.set(path, null);
    const common = await this.#repo.project(base, absent, { author, message: "Leave missing checkout files unconfirmed" }, signal);
    await this.advance({ shared: base, common, track: base }, signal);
    await this.save();
  }

  async advance(next: Partial<Points>, signal: AbortSignal) {
    const changes = (Object.keys(next) as (keyof Points)[]).filter(k => next[k] !== this.#points[k]);
    await this.#repo.checkpoint(changes.map(k => ({
      ref: this.#refs + k, value: next[k]!, expected: this.#points[k] ?? null,
    })), signal);
    Object.assign(this.#points, next);
  }

  async publishing(signal: AbortSignal) {
    await this.verify(signal);
    await this.#repo.requireSingleCheckout(this.#branch, signal);
  }

  async unpublished(signal: AbortSignal) {
    const { shared, track } = this.points;
    if (this.ownCommits?.kept) return false;
    this.#blocked = undefined;
    if (!this.#head || !shared || this.#head === track || this.#head === shared) return false;
    const base = await this.#repo.mergeBase(this.#head, shared, signal);
    if (!base && this.firstHead !== this.#head) throw new Trouble("separate-history");
    if (base === this.#head) return false;
    return !await this.#repo.staged(this.#head, signal);
  }

  refuse(reason: HeldWhy) {
    this.#blocked = { head: this.#head, reason, kept: false };
  }

  async decide(head: string, follow: boolean, signal: AbortSignal) {
    const blocked = this.ownCommits;
    if (blocked?.head !== head) return false;
    await this.verify(signal);
    if (await this.#repo.staged(head, signal)) return false;
    if (!follow) {
      this.#blocked = { ...blocked, kept: true };
      await this.save();
      return true;
    }
    this.#saving = { from: head, to: this.points.shared };
    await this.save();
    return this.finishSaving(signal, "save");
  }

  async finishSaving(signal: AbortSignal, mode: "save" | "resume" = "resume") {
    if (!this.#saving) return false;
    const { from, to } = this.#saving;
    if (this.#head === from && this.points.shared === to) await this.follow(signal, mode);
    if (this.#head === to) this.previousHead = from;
    this.#saving = undefined;
    await this.save();
    return this.#head === to;
  }

  async follow(signal: AbortSignal, preserve?: "save" | "resume") {
    const { shared, track } = this.points;
    if (!shared || !preserve && (shared === track && this.#head || this.ownCommits)) return;
    await this.verify(signal);
    if (this.#head === shared) return this.advance({ track: shared }, signal);
    while (this.#head !== shared) {
      const moved = await this.#repo.follow(this.#branch, this.#head || null, shared, async () => {
        await this.#alone();
        if (this.#mark !== await this.#signature(true)) throw new Trouble("locked");
      }, signal, preserve);
      if (!moved) return;
      this.#head = moved;
      this.firstHead = undefined;
      this.#blocked = undefined;
      const mark = await this.#signature();
      if (mark.split("/").slice(0, -2).join("/") === this.#mark.split("/").slice(0, -2).join("/")) this.#mark = mark;
      await this.advance({ track: moved }, signal);
      if (moved !== shared) await this.verify(signal);
    }
  }

  async save() {
    const part = this.#file + ".part";
    this.moves.dirty = false;
    await writeFile(part, JSON.stringify({ refs: this.#refs, removed: [...this.removed], moves: this.moves.entries(), pending: this.pending, firstHead: this.firstHead,
      checkouts: [...this.checkouts], previousHead: this.previousHead,
      kept: this.#blocked?.kept ? this.#blocked : undefined, saving: this.#saving }), { mode: 0o600 });
    await rename(part, this.#file);
  }
}
