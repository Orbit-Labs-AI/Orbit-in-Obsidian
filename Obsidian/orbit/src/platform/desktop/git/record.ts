import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { join, isAbsolute, relative, sep } from "node:path";
import { GitError, type GitProcess } from "./process.ts";
import { transport } from "./settings.ts";
import { oid, pathOf } from "./format.ts";
import { blobId, objects, tree, type Page } from "./objects.ts";

export interface CommitInfo {
  author: { name: string; email: string };
  message: string;
  at?: number;
}

export interface Transfer {
  progress?: (percent: number) => void;
  signal?: AbortSignal;
}

export function refName(value: string) {
  if (!/^refs\/(?:heads|remotes)\/.+/.test(value) || /[\x00-\x20\x7f~^:?*\\[]|\.\.|@\{|[/.]$/.test(value)
    || value.split("/").some(part => !part || part.startsWith(".") || part.endsWith(".lock") || part.startsWith("-"))) {
    throw new GitError("invalid-input");
  }
  return value;
}

function remoteUrl(remote: string) {
  if (/^[\s-]|[\x00-\x1f\x7f]/.test(remote)) throw new GitError("invalid-input");
  if (isAbsolute(remote)) return remote;
  if (/^(?:ssh|https):\/\//i.test(remote)) {
    const address = URL.parse(remote);
    if (address?.hostname && !address.password) return remote;
  } else if (/^(?:[^\s@/:]+@)?(?:\[[^\]]+\]|[^\s@/:]+):(?!:|\/\/).+$/u.test(remote)) return remote;
  throw new GitError("invalid-input");
}

function quote(path: string) {
  return '"' + path.replace(/[\x00-\x1f\x7f"\\]/g, char => "\\" + char.charCodeAt(0).toString(8).padStart(3, "0")) + '"';
}

function snapshot(pages: readonly Page[]) {
  const input = new Map<string, Page>();
  for (const page of pages) {
    if (input.has(pathOf(page.path, true)) || (page.mode !== undefined && !["100644", "100755"].includes(page.mode))) throw new GitError("invalid-input");
    input.set(page.path, { ...page, bytes: page.bytes === null ? null : Buffer.from(page.bytes) });
  }
  return input;
}

function validateTree(paths: Iterable<string>, pending: Map<string, Page>) {
  const files = new Set<string>();
  for (const path of paths) if (pending.get(path)?.bytes !== null) files.add(path);
  for (const [path, page] of pending) if (page.bytes !== null) files.add(path);
  for (const file of files) {
    for (let at = file.indexOf("/"); at >= 0; at = file.indexOf("/", at + 1)) {
      if (files.has(file.slice(0, at))) throw new GitError("invalid-input");
    }
  }
}

export class Recorder {
  readonly #git: GitProcess;
  readonly #format: string;
  readonly #objects: string;
  readonly #device: string | undefined;
  #private?: Promise<string> | undefined;

  constructor(git: GitProcess, format: string, commonDir: string, deviceDir?: string) {
    this.#device = deviceDir;
    this.#git = git;
    this.#format = format;
    this.#objects = join(commonDir, "objects");
  }

  async #prepare() {
    if (!this.#device || !isAbsolute(this.#device)) throw new GitError("invalid-input");
    const parent = await realpath(this.#device);
    const rel = relative(this.#git.root, parent);
    if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep)) throw new GitError("invalid-input");
    const dir = join(parent, "orbit-git-" + createHash("sha256").update(this.#objects).digest("hex"));
    this.#git.check();
    await mkdir(dir, { recursive: true, mode: 0o700 });
    if (await realpath(dir) !== dir) throw new GitError("invalid-input");
    await mkdir(join(dir, "refs"), { recursive: true });
    await mkdir(join(dir, "objects"), { recursive: true });
    const config = "[core]\nbare = true\nrepositoryformatversion = 1\n[extensions]\nobjectFormat = " + this.#format + "\n";
    for (const [name, expected] of [["config", config], ["HEAD", "ref: refs/heads/orbit\n"]] as const) {
      const path = join(dir, name);
      const value = await readFile(path, "utf8").catch(error => {
        if (error.code !== "ENOENT") throw error;
        return null;
      });
      if (value === expected) continue;
      const tmp = join(dir, randomUUID());
      try {
        await writeFile(tmp, expected, { flag: "wx" });
        await rename(tmp, path);
      } finally { await rm(tmp, { force: true }); }
    }
    return dir;
  }

  async isolated(signal?: AbortSignal) {
    this.#git.check(signal);
    this.#private ??= this.#prepare().catch(error => {
      throw error instanceof GitError ? error : new GitError(error.code === "ENOSPC" ? "no-space" : "failed");
    }).finally(() => { this.#private = undefined; });
    const dir = await this.#private;
    this.#git.check(signal);
    return { GIT_DIR: dir, GIT_OBJECT_DIRECTORY: this.#objects };
  }

  async dispose() {
    if (this.#private) await Promise.allSettled([this.#private]);
  }

  async build(parent: string | null, pages: readonly Page[], info: CommitInfo, signal?: AbortSignal) {
    this.#git.check(signal);
    if (parent !== null) oid(parent, this.#format);
    const { author: { name, email }, message } = info;
    const date = Math.floor((info.at ?? Date.now()) / 1000);
    if (!name || !email || /[<>\r\n\0]/.test(name + email) || message.includes("\0") || !Number.isSafeInteger(date) || date < 0) {
      throw new GitError("invalid-input");
    }
    const pending = snapshot(pages);
    if (!pending.size) return null;
    const entries = new Map<string, { oid: string; mode: string }>();
    if (parent) {
      for await (const entry of tree(this.#git, parent, signal, [...pending.keys()])) entries.set(entry.path, entry);
      const parents = new Set<string>();
      for (const [path, page] of pending) {
        if (page.bytes === null || entries.has(path)) continue;
        for (let at = path.indexOf("/"); at >= 0; at = path.indexOf("/", at + 1)) {
          const dir = path.slice(0, at);
          if (!pending.has(dir)) parents.add(dir);
        }
      }
      const specs = [...parents].map(path => ({ oid: parent, path }));
      for await (const entry of objects(this.#git, this.#format, specs, { signal, check: true })) {
        if (entry && entry.type !== "tree") throw new GitError("invalid-input");
      }
    }
    validateTree(entries.keys(), pending);
    const remove: Buffer[] = [], add: Buffer[] = [];
    for (const [path, page] of pending) {
      const old = entries.get(path);
      if (old && !["100644", "100755"].includes(old.mode)) throw new GitError("unsupported");
      if (page.bytes === null) {
        if (old) remove.push(Buffer.from("D " + quote(path) + "\n"));
      } else {
        const mode = page.mode ?? old?.mode ?? "100644";
        if (old?.mode === mode && old.oid === blobId(this.#format, page.bytes)) continue;
        add.push(Buffer.from("M " + mode + " inline " + quote(path) + "\ndata " + page.bytes.length + "\n"),
          Buffer.from(page.bytes.buffer, page.bytes.byteOffset, page.bytes.length), Buffer.from("\n"));
      }
    }
    if (!remove.length && !add.length) return null;
    const ref = "refs/heads/record-" + randomUUID();
    const prelude = "commit " + ref + "\nmark :1\ncommitter " + name + " <" + email + "> " + date + " +0000\n"
      + "data " + Buffer.byteLength(message) + "\n" + message + "\n" + (parent ? "from " + parent + "\n" : "");
    const input = Buffer.concat([Buffer.from(prelude), ...remove, ...add, Buffer.from("\nget-mark :1\nreset " + ref + "\n\ndone\n")]);
    const env = await this.isolated(signal);
    return oid(await this.#git.text(["-c", "core.ignoreCase=false", "fast-import", "--quiet", "--done"], { input, env, signal }), this.#format);
  }

  async #transfer(remote: string, args: string[], { signal, progress }: Transfer) {
    const auth = await transport(this.#git, remoteUrl(remote), signal);
    const env = { ...await this.isolated(signal), ...auth };
    const run = () => this.#git.text(args, { signal, progress, env, timeout: 900_000, idleTimeout: 120_000 });
    try { return await run(); }
    catch (error) {
      if (args[0] !== "fetch" || !(error instanceof GitError && error.kind === "damaged")) throw error;
      const repaired = await this.#repair(join(env.GIT_DIR, "refs/remotes/orbit"), signal).catch(cause => {
        if (cause instanceof GitError) throw cause;
        if (cause.code === "EEXIST") throw new GitError("locked");
        throw error;
      });
      if (!repaired) throw error;
      return run();
    }
  }

  async #repair(folder: string, signal?: AbortSignal) {
    const files = (await readdir(folder)).filter(name => /^[a-f0-9]{64}$/.test(name)).map(name => join(folder, name));
    const refs = await Promise.all(files.map(file => readFile(file, "utf8")));
    const input = refs.map(id => /^(?:[a-f0-9]{40}|[a-f0-9]{64})\n$/.test(id) ? id : "-\n").join("");
    const types = (await this.#git.text(["cat-file", "--batch-check=%(objecttype)"], { input, signal })).split("\n");
    let repaired = false;
    for (const [i, file] of files.entries()) {
      if (types[i] === "commit") continue;
      const lock = file + ".lock";
      await writeFile(lock, "", { flag: "wx" });
      try {
        if (await readFile(file, "utf8") === refs[i]) { await rm(file); repaired = true; }
      } finally { await rm(lock); }
    }
    return repaired;
  }

  async fetch(remote: string, branch: string, options: Transfer = {}) {
    const ref = refName("refs/heads/" + branch);
    const head = await this.#git.text(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { signal: options.signal, ok: [0, 1] });
    const tips = head ? ["--negotiation-tip=" + oid(head, this.#format), "--negotiation-tip=refs/remotes/*"] : [];
    const key = createHash("sha256").update(branch).digest("hex");
    const result = await this.#transfer(remote, ["fetch", ...tips, "--verbose", "--porcelain", "--progress", "--no-tags",
      "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-maintenance", "orbit", "+" + ref + ":refs/remotes/orbit/" + key], options).catch(error => {
        if (error instanceof GitError && error.kind === "branch-missing") return null;
        throw error;
      });
    if (result === null) return null;
    const match = /^.\s+[0-9a-f]+\s+([0-9a-f]+)\s+/.exec(result);
    if (!match) throw new GitError("damaged");
    return oid(match[1]!, this.#format);
  }

  async push(remote: string, branch: string, commit: string, options: Transfer = {}) {
    const ref = refName("refs/heads/" + branch);
    await this.#transfer(remote, ["push", "--progress", "--no-follow-tags", "--no-recurse-submodules", "orbit",
      oid(commit, this.#format) + ":" + ref], options);
  }
}
