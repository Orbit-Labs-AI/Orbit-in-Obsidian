import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { join, isAbsolute, relative, sep } from "node:path";
import { GitError, type GitProcess, type Run } from "./process.ts";
import { transport, trustedDirectories } from "./settings.ts";
import { oid, pathOf } from "./format.ts";
import { blobId, objects, tree, type Page } from "./objects.ts";

export interface CommitInfo {
  author: { name: string; email: string };
  message: string;
  at?: number;
}

type First = { expected: null; include?: never; create: "empty" | "backup" };
type Offer = {
  remote: string;
  branch: string;
  sign?: ((draft: string, env: NodeJS.ProcessEnv) => Promise<string | null>) | undefined;
  approve(commit: string): Promise<boolean>;
  prepare?(commit: string): Promise<boolean>;
}
  & ({ expected: string; include?: string; create?: never } | First);

export interface Transfer {
  progress?: (percent: number) => void;
  signal?: AbortSignal;
}

export function refName(value: string) {
  if (!/^refs\/(?:heads|remotes|orbit)\/.+/.test(value) || /[\x00-\x20\x7f~^:?*\\[]|\.\.|@\{|[/.]$/.test(value)
    || value.split("/").some(part => !part || part.startsWith(".") || part.endsWith(".lock") || part.startsWith("-"))) {
    throw new GitError("invalid-input");
  }
  return value;
}

export function remoteUrl(remote: string) {
  if (/^[\s-]|[\x00-\x1f\x7f]/.test(remote)) throw new GitError("invalid-input");
  if (isAbsolute(remote)) return remote;
  if (/^(?:ssh|https):\/\//i.test(remote)) {
    const address = URL.parse(remote);
    if (address?.hostname && !address.password) return remote;
  } else if (/^(?:[^\s@/:]+@)?(?:\[[^\]]+\]|[^\s@/:]+):(?!:|\/\/).+$/u.test(remote)) return remote;
  throw new GitError("invalid-input");
}

const privateKey = (objects: string) => createHash("sha256").update(objects).digest("hex").slice(0, 16);
const refKey = (branch: string) => createHash("sha256").update(branch).digest("hex").slice(0, 16);

function privateFolder(device: string, objects: string) {
  return join(device, "orbit-git-" + privateKey(objects));
}

function fetchedRef(branch: string) {
  return "refs/remotes/orbit/" + refKey(branch);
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

export abstract class Recorder {
  readonly #git: GitProcess;
  readonly objectFormat: "sha1" | "sha256";
  readonly #objects: string;
  readonly #device: string | undefined;
  readonly #running = new Set<Promise<string>>();
  readonly #reviewed = new Map<string, { fetch: string; push: string }>();

  constructor(git: GitProcess, format: "sha1" | "sha256", commonDir: string, deviceDir?: string) {
    this.#device = deviceDir;
    this.#git = git;
    this.objectFormat = format;
    this.#objects = join(commonDir, "objects");
  }

  async #run(args: string[], options: Run) {
    this.#git.requireFull();
    const task = this.#private(args, options);
    this.#running.add(task);
    try { return await task; }
    catch (error) {
      if (error instanceof GitError) throw error;
      throw new GitError((error as NodeJS.ErrnoException).code === "ENOSPC" ? "no-space" : "failed");
    } finally { this.#running.delete(task); }
  }

  async #private(args: string[], options: Run) {
    if (!this.#device || !isAbsolute(this.#device)) throw new GitError("invalid-input");
    const parent = await realpath(this.#device);
    const rel = relative(this.#git.root, parent);
    if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep)) throw new GitError("invalid-input");
    const dir = privateFolder(parent, this.#objects);
    this.#git.check(options.signal);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    if (await realpath(dir) !== dir) throw new GitError("invalid-input");
    const env = { GIT_OBJECT_DIRECTORY: this.#objects, ...options.env, GIT_DIR: dir };
    const token = process.pid + "-" + randomUUID();
    let lease = ".use-" + token;
    await writeFile(join(dir, lease), "", { flag: "wx" });
    try {
      for (let attempt = 0; ; attempt++) {
        const repair = lease.startsWith(".fix-"), files = await readdir(dir);
        let alone = true;
        for (const name of files) {
          const user = /^\.(use|fix)-(\d+)-/.exec(name);
          if (name === lease || !user) continue;
          try { process.kill(Number(user[2]), 0); }
          catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw new GitError("locked");
            await rm(join(dir, name), { force: true });
            continue;
          }
          if (repair || user[1] === "fix") throw new GitError("locked");
          alone = false;
        }
        if (alone) for (const name of files) {
          if (/^fast_import_crash_\d+$/.test(name) || (repair && /^(?:HEAD|refs|objects|config|packed-refs)(?:\.lock)?$/.test(name))) {
            await rm(join(dir, name), { recursive: true, force: true });
          }
        }
        let started = false;
        try {
          if (!repair && files.includes("packed-refs")) throw new GitError("damaged");
          await this.#prepare(dir);
          started = true;
          return await this.#git.text(args, { ...options, env });
        } catch (error) {
          if (attempt || (started && args[0] !== "fetch")) throw error;
          if (error instanceof GitError && error.kind === "rejected") continue;
          const kind = error instanceof GitError ? error.kind : (error as NodeJS.ErrnoException).code;
          if (!kind || !["locked", "damaged", "EISDIR", "ENOTDIR", "EEXIST"].includes(kind)) throw error;
          await rename(join(dir, lease), join(dir, ".fix-" + token));
          lease = ".fix-" + token;
        }
      }
    } finally { await rm(join(dir, lease), { force: true }); }
  }

  async #prepare(dir: string) {
    await mkdir(join(dir, "refs"), { recursive: true });
    await mkdir(join(dir, "objects"), { recursive: true });
    const config = "[core]\nbare = true\n" + (process.platform === "win32" ? "longpaths = true\n" : "") + "repositoryformatversion = 1\n[extensions]\nobjectFormat = " + this.objectFormat + "\n";
    for (const [name, expected] of [["config", config], ["HEAD", "ref: refs/heads/orbit\n"]] as const) {
      const path = join(dir, name);
      const value = await readFile(path, "utf8").catch(error => {
        if (error.code !== "ENOENT") throw error;
        return null;
      });
      if (value === expected) continue;
      if (value !== null) throw new GitError("damaged");
      const tmp = join(dir, randomUUID());
      try {
        await writeFile(tmp, expected, { flag: "wx" });
        await rename(tmp, path);
      } finally { await rm(tmp, { force: true }); }
    }
  }

  async dispose() {
    await this.#git.dispose();
    await Promise.allSettled(this.#running);
  }

  async build(parent: string | null, pages: readonly Page[], info: CommitInfo, signal?: AbortSignal, offer?: Offer) {
    this.#git.check(signal);
    if (parent !== null) oid(parent, this.objectFormat);
    if (offer) {
      offer = { ...offer, approve: offer.approve.bind(offer) };
      const { branch, expected, create } = offer;
      if (expected !== parent || expected === null && offer.include !== undefined) throw new GitError("invalid-input");
      if (expected === null) {
        if (create !== "empty" && (create !== "backup" || !/^orbit\/(?:history|device\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127})$/.test(branch))) {
          throw new GitError("invalid-input");
        }
      } else if (create !== undefined) throw new GitError("invalid-input");
      refName("refs/heads/" + branch);
      remoteUrl(offer.remote);
    }
    const header = this.#header(parent, info);
    const pending = snapshot(pages);
    if (offer?.include) header.prelude += "merge " + oid(offer.include, this.objectFormat) + "\n";
    if (!pending.size) return offer?.include ? this.#import(header, [], signal, offer) : null;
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
      for await (const entry of objects(this.#git, this.objectFormat, specs, { signal, check: true })) {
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
        if (old?.mode === mode && old.oid === blobId(this.objectFormat, page.bytes)) continue;
        add.push(Buffer.from("M " + mode + " inline " + quote(path) + "\ndata " + page.bytes.length + "\n"),
          Buffer.from(page.bytes.buffer, page.bytes.byteOffset, page.bytes.length), Buffer.from("\n"));
      }
    }
    if (!remove.length && !add.length && !offer?.include) return null;
    return this.#import(header, [...remove, ...add], signal, offer);
  }

  async project(parent: string, changes: ReadonlyMap<string, string | null>, info: CommitInfo, signal?: AbortSignal) {
    if (!changes.size) return oid(parent, this.objectFormat);
    const rows = [...changes].map(([path, blob]) => {
      const command = blob === null ? "D" : "M 100644 " + oid(blob, this.objectFormat);
      return Buffer.from(command + " " + quote(pathOf(path, true)) + "\n");
    });
    return (await this.#import(this.#header(oid(parent, this.objectFormat), info), rows, signal))!;
  }

  #header(parent: string | null, { author: { name, email }, message, at }: CommitInfo) {
    const date = Math.floor((at ?? Date.now()) / 1000);
    if (!name || !email || /[<>\r\n\0]/.test(name + email) || message.includes("\0") || !Number.isSafeInteger(date) || date < 0) {
      throw new GitError("invalid-input");
    }
    const ref = "refs/heads/record-" + randomUUID();
    const prelude = "commit " + ref + "\nmark :1\ncommitter " + name + " <" + email + "> " + date + " +0000\n"
      + "data " + Buffer.byteLength(message) + "\n" + message + "\n" + (parent ? "from " + parent + "\n" : "");
    return { prelude, ref };
  }

  async #import({ prelude, ref }: { prelude: string; ref: string }, rows: Buffer[], signal?: AbortSignal, offer?: Offer) {
    const input = Buffer.concat([Buffer.from(prelude), ...rows, Buffer.from("\nget-mark :1\nreset " + ref + "\n\ndone\n")]);
    const write = async (env: NodeJS.ProcessEnv) => oid(await this.#run(["fast-import", "--quiet", "--done"], { input, signal, env }), this.objectFormat);
    if (!offer) return write({});
    const dir = await mkdtemp(join(this.#git.commonView, "outgoing-"));
    try {
      const env = { GIT_OBJECT_DIRECTORY: dir, GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(this.#objects) };
      const draft = await write(env);
      const candidate = offer.sign ? await offer.sign(draft, env) : draft;
      if (!candidate || !await offer.approve(candidate)) return null;
      const publish = async () => {
        if (await write({}) !== draft) throw new GitError("damaged");
        if (candidate !== draft) {
          const input = await this.#git.read(["cat-file", "commit", oid(candidate, this.objectFormat)], { env, signal });
          if (await this.#git.text(["hash-object", "-w", "-t", "commit", "--stdin"], { input, signal }) !== candidate) throw new GitError("damaged");
        }
      };
      if (offer.prepare) {
        await publish();
        if (!await offer.prepare(candidate)) return null;
      }
      await this.#push(offer.remote, offer.branch, candidate, { ...offer, ...signal && { signal } }, env);
      if (!offer.prepare) await publish();
      return candidate;
    } finally { await rm(dir, { recursive: true, force: true }); }
  }

  async #addresses(remote: string, env: NodeJS.ProcessEnv, signal?: AbortSignal) {
    const rules = Object.entries(env).filter(([name, key]) => name.startsWith("GIT_CONFIG_KEY_") && /^url\./i.test(key ?? ""));
    if (!rules.length) return { fetch: remote, push: remote };
    const address = async (settings: NodeJS.ProcessEnv) =>
      remoteUrl(await this.#git.text(["ls-remote", "--get-url", "orbit"], { env: settings, signal }));
    const fetch = await address(env);
    const outgoing = { ...env };
    let rewritten = false;
    for (const [name, key] of rules) {
      if (/\.pushinsteadof$/i.test(key!)) {
        rewritten ||= remote.startsWith(env[name.replace("_KEY_", "_VALUE_")]!);
        outgoing[name] = key!.replace(/\.pushinsteadof$/i, ".insteadof");
      } else if (/\.insteadof$/i.test(key!)) outgoing[name] = "orbit.ignored";
    }
    return { fetch, push: rewritten ? await address(outgoing) : fetch };
  }

  async effective(remote: string, signal: AbortSignal) {
    const addresses = await this.#addresses(remote, await transport(this.#git, remoteUrl(remote), signal), signal);
    this.#reviewed.set(remote, addresses);
    return addresses;
  }

  async #transfer(remote: string, args: string[], { signal, progress }: Transfer, objects?: NodeJS.ProcessEnv) {
    const env = { ...await transport(this.#git, remoteUrl(remote), signal), ...objects };
    const reviewed = this.#reviewed.get(remote);
    if (reviewed) {
      const now = await this.#addresses(remote, env, signal);
      if (now.fetch !== reviewed.fetch || now.push !== reviewed.push) throw new GitError("forbidden");
    }
    const run = () => this.#run(args, { env, signal, progress, timeout: 900_000, idleTimeout: 120_000 });
    try { return await run(); }
    catch (error) {
      if (!(error instanceof GitError && error.kind === "ownership")) throw error;
      env.GIT_CONFIG_GLOBAL = await trustedDirectories(this.#git, signal);
      try { return await run(); } finally { await rm(env.GIT_CONFIG_GLOBAL, { force: true }); }
    }
  }

  async emptyRemote(remote: string, options: Transfer, ref?: string) {
    return !await this.#transfer(remote, ["ls-remote", "--refs", "orbit", ...ref ? [ref] : []], options);
  }

  async fetch(remote: string, branch: string, options: Transfer & { head?: string } = {}) {
    const ref = refName("refs/heads/" + branch);
    const head = options.head ?? await this.#git.text(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { signal: options.signal, ok: [0, 1] });
    const tips = head ? ["--negotiation-tip=" + oid(head, this.objectFormat), "--negotiation-tip=refs/remotes/*"] : [];
    const result = await this.#transfer(remote, ["fetch", ...tips, "--verbose", "--porcelain", "--progress", "--no-tags",
      "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-maintenance", "orbit", "+" + ref + ":" + fetchedRef(branch)], options).catch(error => {
        if (error instanceof GitError && error.kind === "branch-missing") return null;
        throw error;
      });
    if (result === null) return null;
    const match = /^.\s+[0-9a-f]+\s+([0-9a-f]+)\s+/.exec(result);
    if (!match) throw new GitError("damaged");
    return oid(match[1]!, this.objectFormat);
  }

  async push(remote: string, branch: string, commit: string, options: Transfer & { expected?: string } = {}) {
    await this.#push(remote, branch, commit, options, {});
  }

  async #push(remote: string, branch: string, commit: string, options: Transfer & ({ expected?: string } | First), env: NodeJS.ProcessEnv) {
    const ref = refName("refs/heads/" + branch);
    const next = oid(commit, this.objectFormat), lease: string[] = [];
    if (options.expected === null) {
      if (!env.GIT_OBJECT_DIRECTORY) throw new GitError("invalid-input");
      if (!await this.emptyRemote(remote, options, options.create === "backup" ? ref : undefined)) throw new GitError("rejected");
      lease.push("--force-with-lease=" + ref + ":");
    } else if (options.expected !== undefined) {
      const base = oid(options.expected, this.objectFormat);
      if (!env.GIT_OBJECT_DIRECTORY) {
        const parents = await this.#git.text(["rev-list", "-1", "--parents", next], { signal: options.signal });
        if (parents !== next + " " + base) throw new GitError("invalid-input");
      }
      lease.push("--force-with-lease=" + ref + ":" + base);
    }
    await this.#transfer(remote, ["push", ...lease, "--progress", "--no-follow-tags", "--no-recurse-submodules", "orbit", next + ":" + ref], options, env);
  }
}
