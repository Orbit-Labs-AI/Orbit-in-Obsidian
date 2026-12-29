import { createHash, randomUUID } from "node:crypto";
import { lstat, open, readdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { GitRepository } from "../git/index.ts";
import { Trouble } from "./trouble.ts";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
const unfinished = /^(?:index\.lock|HEAD\.lock|MERGE_HEAD|CHERRY_PICK_HEAD|REVERT_HEAD|REBASE_HEAD|BISECT_START|rebase-(?:apply|merge)|sequencer)$/;
type Stop = "no-branch" | "rewritten" | "moved";
type Points = { shared: string; common: string; local: string };

async function identity(path: string) {
  const info = await lstat(path, { bigint: true });
  if (info.isSymbolicLink()) throw new Trouble("moved");
  return [path, info.dev, info.ino, info.birthtimeNs].join(":");
}

export class WorkingCopy {
  readonly removed = new Map<string, string>();
  readonly #repo: GitRepository;
  readonly #root: string;
  readonly #file: string;
  readonly #alone: () => Promise<void>;
  #key = "";
  #branch = "";
  #mark = "";
  #stop?: Stop;
  #refs = "";
  #points: Partial<Points> = {};
  head = "";
  fresh = false;

  constructor(repo: GitRepository, root: string, device: string, alone: () => Promise<void>) {
    this.#repo = repo;
    this.#root = root;
    this.#file = join(device, "position-" + hash(root) + ".json");
    this.#alone = alone;
  }

  get points() { return this.#points as Points; }

  async #signature() {
    const { folder, common } = this.#repo;
    const [entries, ...files] = await Promise.all([readdir(folder), ...[
      join(this.#root, ".git"), join(folder, "HEAD"), join(folder, "index"), join(folder, "config.worktree"),
      join(common, "config"), join(common, "packed-refs"), join(common, "refs/heads", this.#branch),
    ].map(path => lstat(path, { bigint: true }).then(s => [s.dev, s.ino, s.isDirectory() ? 0 : s.ctimeNs].join(":"), error => {
      if (error.code !== "ENOENT") throw error;
      return "-";
    }))]);
    if (entries.some(name => unfinished.test(name))) throw new Trouble("unfinished");
    return files.join("/");
  }

  async verify(signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.#stop) throw new Trouble(this.#stop);
    if (this.#mark !== await this.#signature()) await this.check(signal);
    else await this.#alone();
  }

  async check(signal: AbortSignal) {
    if (this.#stop) throw new Trouble(this.#stop);
    const repo = this.#repo, dot = join(this.#root, ".git");
    const [settings, head, unresolved, ...locations] = await Promise.all([
      repo.settings(signal), repo.head(signal), repo.unresolved(signal),
      identity(this.#root), identity(dot), identity(repo.folder), identity(repo.common), this.#alone(),
    ]);
    if (unresolved) throw new Trouble("unfinished");
    const { branch, remote, author, signs, hooks, crlf } = settings;
    if (this.#key && (this.#branch !== branch || this.head !== head || !remote)) return this.stop("moved");
    if (!branch) throw new Trouble("detached");
    if (!remote) throw new Trouble("no-remote");
    if (!head) throw new Trouble("no-branch");
    if (remote.fetch !== remote.push) throw new Trouble("addresses");
    if (!author) throw new Trouble("no-author");
    if (signs) throw new Trouble("signs");
    if (hooks.length) throw new Trouble("hooks");
    if (crlf) throw new Trouble("conversion");
    const key = hash([locations, branch, remote, head, settings.excludes, settings.ignoreCase, (await lstat(dot)).isFile() && await readFile(dot, "utf8")]);
    this.#branch = branch;
    this.#mark = await this.#signature();
    if (this.#key && this.#key !== key) return this.stop("moved");
    this.#key = key;
    this.head = head;
    return { remote, author, excludes: settings.excludes, ignoreCase: settings.ignoreCase };
  }

  async bind(follow: boolean, signal: AbortSignal) {
    const settings = await this.check(signal);
    const read = (path: string) => readFile(path, "utf8").catch(error => { if (error.code !== "ENOENT") throw error; return null; });
    const part = this.#file + ".part", staged = await read(part);
    let stored = await read(this.#file);
    if (staged !== null) {
      if (!stored && !staged.endsWith("}") && !follow) throw new Trouble("binding");
      if (!stored && staged.endsWith("}")) {
        await rename(part, this.#file);
        stored = staged;
      } else await rm(part);
    }
    const prior = stored ? JSON.parse(stored) : null;
    const binding = follow && (prior?.of !== this.#key || prior?.stop) ? null : prior;
    const prefix = "refs/orbit/" + this.#key + "/";
    if (binding && (binding.of !== this.#key || !binding.id?.startsWith(prefix))) throw new Trouble("moved");
    if (binding?.stop) throw new Trouble(binding.stop);
    if (binding) for (const [path, version] of binding.removed) this.removed.set(path, version);
    this.#refs = binding?.id ?? prefix + randomUUID() + "/";
    const points = new Map<string, string>();
    for await (const { name, oid } of this.#repo.refs(signal)) {
      if (name.startsWith(this.#refs)) points.set(name.slice(this.#refs.length), oid);
      if (!binding && !follow && name.startsWith(prefix)) throw new Trouble("moved");
    }
    if (binding && (points.size || staged === null)) {
      for (const name of ["shared", "common", "local"] as const) {
        const oid = points.get(name);
        if (!oid) throw new Trouble("moved");
        this.#points[name] = oid;
      }
    } else {
      this.fresh = true;
      await this.save(signal);
    }
    return settings;
  }

  async advance(next: Partial<Points>, signal: AbortSignal) {
    const changes = (Object.keys(next) as (keyof Points)[]).filter(key => next[key] !== this.#points[key]);
    await this.#repo.checkpoint(changes.map(key => ({
      ref: this.#refs + key, value: next[key]!, expected: this.#points[key] ?? null,
    })), signal);
    Object.assign(this.#points, next);
  }

  async stop(why: Stop): Promise<never> {
    this.#stop = why;
    await this.save();
    throw new Trouble(why);
  }

  async save(initial?: AbortSignal) {
    const part = this.#file + ".part";
    try {
      const handle = await open(part, "wx", 0o600);
      try {
        await handle.writeFile(JSON.stringify({ of: this.#key, id: this.#refs, stop: this.#stop, removed: [...this.removed] }));
        await handle.sync();
      } finally { await handle.close(); }
      if (initial) await this.advance({ shared: this.head, common: this.head, local: this.head }, initial);
      await rename(part, this.#file);
    } finally { await rm(part, { force: true }); }
  }
}
