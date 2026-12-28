import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { tmpdir } from "node:os";
import { GitError, type GitProcess } from "./process.ts";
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
  if (/[\x00-\x1f\x7f]/.test(remote)) throw new GitError("invalid-input");
  if (isAbsolute(remote)) return remote;
  if (!/^(?:https:\/\/|ssh:\/\/(?:git@)?)[\w.-]+(?::\d+)?\/[\w./-]+$/.test(remote)) throw new GitError("invalid-input");
  return remote;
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
  #private?: Promise<string> | undefined;

  constructor(git: GitProcess, format: string, commonDir: string) {
    this.#git = git;
    this.#format = format;
    this.#objects = join(commonDir, "objects");
  }

  async #create(signal?: AbortSignal) {
    const dir = await mkdtemp(join(tmpdir(), "orbit-recorder-"));
    try {
      await this.#git.read(["init", "-q", "--bare", "--template=", "--object-format=" + this.#format, dir], { signal });
      return dir;
    } catch (error) {
      await rm(dir, { recursive: true, force: true });
      throw error;
    }
  }

  async isolated(signal?: AbortSignal) {
    this.#git.check(signal);
    this.#private ??= this.#create(signal).catch(error => { this.#private = undefined; throw error; });
    const dir = await this.#private;
    this.#git.check(signal);
    return { GIT_DIR: dir, GIT_OBJECT_DIRECTORY: this.#objects };
  }

  async dispose() {
    const dir = await this.#private;
    if (dir) await rm(dir, { recursive: true, force: true });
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
    const url = remoteUrl(remote);
    const env = { ...await this.isolated(signal), GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "remote.orbit.url", GIT_CONFIG_VALUE_0: url };
    return this.#git.text(args, { signal, progress, env, timeout: 900_000, idleTimeout: 120_000 });
  }

  async fetch(remote: string, branch: string, options: Transfer = {}) {
    const ref = refName("refs/heads/" + branch);
    const result = await this.#transfer(remote, ["fetch", "--verbose", "--porcelain", "--progress", "--no-tags",
      "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-maintenance", "orbit", "+" + ref + ":refs/remotes/orbit/" + branch], options);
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
