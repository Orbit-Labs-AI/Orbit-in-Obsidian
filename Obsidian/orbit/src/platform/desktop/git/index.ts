import { access, link, mkdir, mkdtemp, open, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, delimiter, dirname, isAbsolute, join, relative, sep } from "node:path";
import { GitError, GitProcess } from "./process.ts";
import { provePrivateFolder, provePrivateFolderHistory } from "./private.ts";
import { IndexLock } from "./index-lock.ts";
import { oid, pathOf } from "./format.ts";
import { blobId, diff, objects, tree, type ObjectSpec, type Page } from "./objects.ts";
import { ignored, refs, watchRefs } from "./refs.ts";
import { addWorktree, worktrees } from "./worktrees.ts";
import { converted, hooksConfigured, remotes, remoteUrls, settings, transport, trustedDirectories, type Settings } from "./settings.ts";
import { GitSigning } from "./signing.ts";
export type { Settings } from "./settings.ts";
export { blobId };
export type { Worktree } from "./worktrees.ts";
import { Recorder, refName, remoteUrl } from "./record.ts";
import { history, lineAuthors, type HistoryOptions } from "./history.ts";
export type { Commit, ParentDiff, HistoryOptions, LineCredit } from "./history.ts";
export type { CommitInfo, Transfer } from "./record.ts";
export { GitError } from "./process.ts";
export type { FailureKind } from "./process.ts";
export type { ObjectSpec, Page } from "./objects.ts";
export type { Change } from "./format.ts";

async function twins(a: string, b: string) {
  const look = (file: string) => stat(file, { bigint: true }).catch(error => { if (error.code !== "ENOENT") throw error; return null; });
  const [left, right] = await Promise.all([look(a), look(b)]);
  return !!left && !!right && left.ino !== 0n && left.ino === right.ino && left.dev === right.dev;
}

const standardGit = (file: string) => {
  const path = file.replaceAll("\\", "/");
  if (/^(?:\/\/|.*\/\.\.\/)|[\0\r\n]/.test(path)) return false;
  return process.platform === "win32"
    ? /^[a-z]:\/(?:Program Files(?: \(x86\))?\/Git|ProgramData\/chocolatey\/bin|Windows\/System32)\//i.test(path)
    : /^\/(?:usr\/(?:local\/)?bin|bin|(?:opt\/homebrew|usr\/local)\/(?:bin|Cellar\/git)|opt\/local\/bin|Library\/Developer\/CommandLineTools|Applications\/Xcode\.app|run\/current-system\/sw\/bin|nix\/store|home\/linuxbrew\/\.linuxbrew)\//.test(path);
};

async function nativeProgram(path: string) {
  if (!(await stat(path)).isFile()) return false;
  const handle = await open(path, "r");
  try {
    const bytes = Buffer.alloc(4);
    if ((await handle.read(bytes, 0, 4, 0)).bytesRead !== 4) return false;
    if (process.platform === "win32") return bytes.readUInt16BE() === 0x4d5a;
    if (process.platform === "linux") return bytes.readUInt32BE() === 0x7f454c46;
    const formats = [0xfeedface, 0xfeedfacf, 0xcafebabe, 0xcafebabf];
    return formats.includes(bytes.readUInt32BE()) || formats.includes(bytes.readUInt32LE());
  } finally { await handle.close(); }
}

async function binary(root: string, preferred?: string, signal?: AbortSignal) {
  const name = process.platform === "win32" ? "git.exe" : "git";
  const folders = process.platform === "win32" ? ["C:\\Program Files\\Git\\cmd", "C:\\Program Files (x86)\\Git\\cmd", "C:\\ProgramData\\chocolatey\\bin"]
    : process.platform === "darwin" ? ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", "/Library/Developer/CommandLineTools/usr/bin",
      "/Applications/Xcode.app/Contents/Developer/usr/bin"]
    : ["/usr/bin", "/usr/local/bin", "/bin", "/run/current-system/sw/bin", "/home/linuxbrew/.linuxbrew/bin"];
  folders.unshift(...(process.env.PATH ?? "").split(delimiter).filter(isAbsolute));
  const path = new Set(folders), selected = preferred?.trim();
  const explicit = !!selected && selected !== name && selected !== "git";
  if (explicit) {
    if (!isAbsolute(selected) || basename(selected).toLowerCase() !== name || /[\0\r\n]|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(selected)) throw new GitError("no-git");
    folders.splice(0, folders.length, dirname(selected));
  }
  const outside = (file: string) => {
    const rel = relative(root.toLowerCase(), file.toLowerCase());
    return isAbsolute(rel) || rel.startsWith(".." + sep);
  };
  const seen = new Set<string>();
  let old = 0;
  for (const dir of new Set(folders)) {
    if (process.platform === "darwin" && dir === "/usr/bin") continue;
    try {
      const candidate = explicit ? selected : join(dir, name);
      if (!outside(candidate) || /^(?:\\\\|\/\/)/.test(candidate)) continue;
      const file = await realpath(candidate);
      if (seen.has(file) || !outside(file) || process.platform === "darwin" && file === "/usr/bin/git") continue;
      if (explicit && ((!path.has(dirname(file)) && !standardGit(file)) || !await nativeProgram(file))) continue;
      seen.add(file);
      await access(file, constants.X_OK);
      const git = new GitProcess(root, { binary: file });
      requireVersion(await git.text(["--version"], { signal }));
      git.stats.starts += old;
      return git;
    } catch (error) {
      if (error instanceof GitError) {
        if (error.kind === "too-old") old++;
        else if (error.kind !== "no-git") throw error;
      } else if (!["ENOENT", "EACCES", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw new GitError("failed");
    }
  }
  throw new GitError(old ? "too-old" : "no-git");
}

export function requireVersion(version: string) {
  const match = /^git version (\d+)\.(\d+)/.exec(version);
  if (!match || Number(match[1]) < 2 || (Number(match[1]) === 2 && Number(match[2]) < 46)) throw new GitError("too-old");
}

export async function openGit(folder: string, signal?: AbortSignal, options: { deviceDir?: string; gitPath?: string; historyOnly?: boolean } = {}) {
  if (signal?.aborted) throw new GitError("cancelled");
  const root = await realpath(folder).catch(() => { throw new GitError("not-repository"); });
  const git = await binary(root, options.gitPath, signal);
  const info = await git.text(["rev-parse", "--show-object-format", "--show-ref-format", "--is-shallow-repository",
    "--is-inside-work-tree", "--show-prefix", "--path-format=absolute", "--absolute-git-dir", "--git-common-dir"], { signal, profile: true });
  const [format, storage, shallow, inside, prefix, gitDir, commonDir, extra] = info.split("\n");
  if (inside !== "true") throw new GitError("not-repository");
  if (prefix) throw new GitError("subfolder");
  if (shallow === "true" && !options.historyOnly) throw new GitError("shallow");
  if ((format !== "sha1" && format !== "sha256") || (storage !== "files" && storage !== "reftable")
    || shallow !== "false" && shallow !== "true" || !gitDir || !commonDir || extra !== undefined) throw new GitError("unsupported");
  await git.bind(gitDir, commonDir, format, storage, shallow === "true");
  return new Repository(git, format, storage, gitDir, commonDir, options.deviceDir);
}

export type GitRepository = Awaited<ReturnType<typeof openGit>>;

class Repository extends Recorder {
  readonly signing: GitSigning;
  readonly refFormat: "files" | "reftable";
  readonly #git: GitProcess;
  readonly #gitDir: string;
  readonly #commonDir: string;

  constructor(git: GitProcess, format: "sha1" | "sha256", storage: "files" | "reftable", gitDir: string, commonDir: string, deviceDir?: string) {
    super(git, format, commonDir, deviceDir);
    this.#git = git;
    this.signing = new GitSigning(git, format);
    this.refFormat = storage;
    this.#gitDir = gitDir;
    this.#commonDir = commonDir;
  }

  get stats() { return { ...this.#git.stats }; }
  privateFolderProof(signal?: AbortSignal) { return provePrivateFolder(this.#git, signal); }
  privateFolderHistory(signal?: AbortSignal) { return provePrivateFolderHistory(this.#git, signal); }
  get shallow() { return this.#git.shallow; }

  async head(signal?: AbortSignal) {
    const value = await this.#git.text(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { signal, ok: [0, 1] });
    if (value) return oid(value, this.objectFormat);
    const unpeeled = await this.#git.text(["rev-parse", "--verify", "--quiet", "HEAD"], { signal, ok: [0, 1] });
    if (!unpeeled) {
      await this.#git.read(["symbolic-ref", "HEAD"], { signal });
      return null;
    }
    for await (const row of this.objects([{ oid: unpeeled }], { signal, check: true })) {
      if (row?.type === "commit") return row.oid;
    }
    throw new GitError("damaged");
  }

  refs(signal?: AbortSignal) { return refs(this.#git, signal); }

  settings(signal?: AbortSignal, watch?: Set<string>) { return settings(this.#git, this.#gitDir, this.#commonDir, signal, watch); }

  remotes(signal?: AbortSignal) { return remotes(this.#git, this.#gitDir, signal); }

  remoteUrls(signal?: AbortSignal) { return remoteUrls(this.#git, this.#gitDir, signal); }

  async listRemoteRefs(remote: string, signal?: AbortSignal, options: { timeout?: number } = {}): Promise<{ ref: string; oid: string }[]> {
    const url = remoteUrl(remote);
    const env = await transport(this.#git, url, signal);
    const timeout = options.timeout ?? 20_000;
    const run = () => this.#git.text(["ls-remote", "--refs", "orbit"], { env, signal, timeout });
    let out: string;
    try { out = await run(); }
    catch (error) {
      if (!(error instanceof GitError && error.kind === "ownership")) throw error;
      env.GIT_CONFIG_GLOBAL = await trustedDirectories(this.#git, signal);
      try { out = await run(); } finally { await rm(env.GIT_CONFIG_GLOBAL, { force: true }); }
    }
    if (!out) return [];
    const list: { ref: string; oid: string }[] = [];
    for (const line of out.split("\n")) {
      if (!line) continue;
      const tab = line.indexOf("\t");
      if (tab <= 0) continue;
      const id = line.slice(0, tab), ref = line.slice(tab + 1);
      list.push({ ref, oid: oid(id, this.objectFormat) });
    }
    return list;
  }

  async commitReachable(commit: string, signal?: AbortSignal, options: { timeout?: number } = {}): Promise<boolean> {
    try {
      const ref = await this.#git.text(["for-each-ref", "--contains", oid(commit, this.objectFormat), "--count=1", "--format=%(refname)"], {
        signal, timeout: options.timeout ?? 10_000,
      });
      return ref.length > 0;
    } catch (error) {
      if (signal?.aborted || (error instanceof GitError && (error.kind === "cancelled" || error.kind === "disposed"))) throw error;
      return false;
    }
  }

  get process(): GitProcess { return this.#git; }

  converted(paths: readonly string[], signal?: AbortSignal, source?: string, endings?: Set<string>) {
    return converted(this.#git, paths, signal, source && oid(source, this.objectFormat), endings);
  }

  async normalizes(path: string, input: Uint8Array, signal: AbortSignal, source?: string) {
    const env = source ? { GIT_ATTR_SOURCE: oid(source, this.objectFormat) } : {};
    const stored = await this.#git.text(["hash-object", "--stdin", "--path=" + pathOf(path, true)], { signal, input, env });
    return oid(stored, this.objectFormat) !== blobId(this.objectFormat, input);
  }

  get root() { return this.#git.root; }
  get folder() { return this.#gitDir; }
  get common() { return this.#commonDir; }

  staleLock(signal: AbortSignal) {
    this.#git.requireFull();
    return new IndexLock(this.folder).offer(this.#git.lifetime(signal));
  }

  clearStaleLock(version: string, signal: AbortSignal) {
    this.#git.requireFull();
    return new IndexLock(this.folder).clear(version, this.#git.lifetime(signal));
  }

  async clearIndexLock() {
    this.#git.requireFull();
    const lock = join(this.folder, "index.lock");
    if (await twins(lock, join(this.folder, ".orbit-index"))) await rm(lock);
  }

  async requireSingleCheckout(branch: string, signal: AbortSignal) {
    const linked = await stat(join(this.#commonDir, "worktrees")).catch(error => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (!linked) return;
    const ref = refName("refs/heads/" + branch);
    let count = 0;
    for await (const tree of this.worktrees(signal)) if (tree.branch === ref && !tree.bare) count++;
    if (count !== 1) throw new GitError("checked-out");
  }

  async pendingFiles({ excludes, ignoreCase, crlf, fileMode, precomposeUnicode }: Settings, signal: AbortSignal) {
    const config: string[] = [];
    if (excludes) config.push("-c", "core.excludesFile=" + excludes);
    if (ignoreCase) config.push("-c", "core.ignoreCase=true");
    if (crlf) config.push("-c", "core.autocrlf=" + crlf);
    if (fileMode !== undefined) config.push("-c", "core.fileMode=" + fileMode);
    if (precomposeUnicode) config.push("-c", "core.precomposeUnicode=true");
    const changed = await this.#git.read([...config, "status", "--porcelain=v1", "-z", "--untracked-files=normal", "--no-renames"], { signal });
    return changed.length > 0;
  }

  async staged(commit: string | null, signal: AbortSignal) {
    if (commit === null) return !!await this.#git.text(["ls-files", "--cached", "-z"], { signal });
    return !!await this.#git.text(["diff-index", "--cached", "--name-only", "--no-renames", "-z", oid(commit, this.objectFormat), "--"], { signal });
  }

  async follow(branch: string, from: string | null, to: string, verify: () => Promise<void>, signal: AbortSignal, preserve?: "save" | "resume") {
    this.#git.requireFull();
    if (from !== null) oid(from, this.objectFormat);
    else if (preserve) throw new GitError("invalid-input");
    oid(to, this.objectFormat);
    if (from === to || from && !preserve && await this.mergeBase(from, to, signal) !== from) return;
    const ref = refName("refs/heads/" + branch), index = join(this.folder, "index"), lock = index + ".lock";
    const next = join(this.folder, ".orbit-index"), staged = next + ".new";
    const installed = await twins(next, index);
    if (preserve === "resume" && !installed) return;
    let moved = false;
    if (!installed) await this.#git.read(["read-tree", to], { env: { GIT_INDEX_FILE: next }, signal });
    await link(next, lock).catch(error => { if (error.code === "EEXIST") throw new GitError("locked"); throw error; });
    try {
      if (await this.staged(installed ? to : from, signal)) {
        if (!installed || preserve || !from) return;
        const history = await this.#git.text(["rev-list", "--ancestry-path", from + ".." + to], { signal });
        let match;
        for (const candidate of history.split("\n").slice(1)) {
          if (!await this.staged(candidate, signal)) { match = candidate; break; }
        }
        if (!match) return;
        to = match;
      }
      await verify();
      await this.requireSingleCheckout(branch, signal);
      if (await this.head(signal) !== from || await this.#git.text(["symbolic-ref", "HEAD"], { signal }) !== ref) return;
      if (!installed) {
        if (await twins(staged, next)) await rm(staged);
        await link(next, staged);
        await rename(staged, index);
      }
      const keep = preserve && from ? "create refs/heads/orbit-kept-" + from.slice(0, 12) + "-" + randomUUID() + " " + from + "\n" : "";
      const input = keep + "update " + ref + " " + to + " " + (from ?? "0".repeat(to.length)) + "\n";
      await this.#git.read(["update-ref", "--no-deref", "-m", "Orbit sync", "--stdin"], { signal, input });
      moved = true;
      return to;
    } finally {
      if (await twins(next, lock)) await rm(lock);
      if (moved || !await twins(next, index)) await rm(next, { force: true });
    }
  }

  async unresolved(signal?: AbortSignal) {
    return !!(await this.#git.read(["ls-files", "-u", "-z"], { signal })).length;
  }

  async checkpoint(changes: readonly { ref: string; value: string; expected: string | null }[], signal?: AbortSignal) {
    this.#git.requireFull();
    const input = changes.map(({ ref, value, expected }) => {
      if (!refName(ref).startsWith("refs/orbit/")) throw new GitError("invalid-input");
      const old = expected === null ? "0".repeat(value.length) : oid(expected, this.objectFormat);
      return "update " + ref + " " + oid(value, this.objectFormat) + " " + old + "\n";
    }).join("");
    if (input) await this.#git.read(["update-ref", "--no-deref", "--stdin"], { input, signal });
  }

  async watch(notify: (error?: GitError) => void, signal?: AbortSignal) {
    return watchRefs(this.#gitDir, this.#commonDir, this.refFormat, this.#git.lifetime(signal), notify);
  }

  async known(commit: string, signal: AbortSignal) {
    return !!await this.#git.text(["rev-parse", "--verify", "--quiet", oid(commit, this.objectFormat) + "^{commit}"], { signal, ok: [0, 1] });
  }

  async mergeBase(a: string, b: string, signal?: AbortSignal) {
    const value = await this.#git.text(["merge-base", oid(a, this.objectFormat), oid(b, this.objectFormat)], { signal, ok: [0, 1] });
    return value ? oid(value, this.objectFormat) : null;
  }

  objects(specs: readonly ObjectSpec[], options?: Parameters<typeof objects>[3]) {
    return objects(this.#git, this.objectFormat, specs, options);
  }

  tree(commit: string, signal?: AbortSignal, paths?: string[]) { return tree(this.#git, oid(commit, this.objectFormat), signal, paths); }

  diff(base: string, head: string, signal?: AbortSignal) {
    return diff(this.#git, oid(base, this.objectFormat), oid(head, this.objectFormat), signal);
  }

  history(head: string, options?: HistoryOptions) {
    return history(this.#git, oid(head, this.objectFormat), options);
  }

  async summaries(heads: readonly string[], limit: number, signal: AbortSignal) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new GitError("invalid-input");
    if (!heads.length) return [];
    const input = heads.map(head => oid(head, this.objectFormat) + "\n").join("");
    const output = await this.#git.read([
      "log", "--no-patch", "--no-decorate", "--no-notes", "--no-show-signature", "--author-date-order",
      "--first-parent", "--encoding=UTF-8", "-z", "--format=%H%n%P%n%at%n%s", "-n" + limit, "--stdin", "--",
    ], { input, signal });
    return output.toString().split("\0").filter(Boolean).map(record => {
      const [id, parents, seconds, title] = record.split("\n");
      const at = Number(seconds) * 1000;
      if (!id || parents === undefined || title === undefined || !Number.isFinite(new Date(at).valueOf())) throw new GitError("damaged");
      return {
        commit: oid(id, this.objectFormat), parent: parents ? oid(parents.split(" ")[0]!, this.objectFormat) : null,
        at: new Date(at).toISOString(), title,
      };
    });
  }

  lineAuthors(head: string, wanted: ReadonlyMap<string, readonly number[]>, signal?: AbortSignal) {
    this.#git.requireFull();
    return lineAuthors(this.#git, oid(head, this.objectFormat), wanted, signal);
  }

  async changed(commit: string, pages: readonly Page[], signal?: AbortSignal) {
    const changed: Page[] = [];
    const specs = [{ oid: commit }, ...pages.map(page => ({ oid: commit, path: page.path }))];
    let index = -1;
    for await (const previous of this.objects(specs, { signal, check: true })) {
      if (index < 0) {
        if (previous?.type !== "commit") throw new GitError("damaged");
        index = 0;
        continue;
      }
      const page = pages[index++]!;
      if (page.bytes === null ? previous !== null : blobId(this.objectFormat, page.bytes) !== previous?.oid) changed.push(page);
    }
    return changed;
  }

  worktrees(signal?: AbortSignal) { return worktrees(this.#git, this.#commonDir, signal); }

  addWorktree(path: string, commit: string, signal?: AbortSignal) {
    this.#git.requireFull();
    return addWorktree(this.#git, this.#commonDir, path, oid(commit, this.objectFormat), signal);
  }

  async updateRef(ref: string, value: string, expected: string | null, signal?: AbortSignal) {
    this.#git.requireFull();
    refName(ref);
    if (ref.startsWith("refs/heads/")) {
      for await (const worktree of this.worktrees(signal)) if (worktree.branch === ref) throw new GitError("checked-out");
    }
    const old = expected === null ? "0".repeat(value.length) : oid(expected, this.objectFormat);
    await this.#git.read(["update-ref", "--no-deref", ref, oid(value, this.objectFormat), old], { signal });
  }

  hooksConfigured(signal: AbortSignal) { return hooksConfigured(this.#git, this.#gitDir, signal); }

  async strayFiles(skip: string[], folder: string, signal: AbortSignal) {
    const omit = skip.map(name => ":(exclude,icase,glob)**/" + name + "/**");
    const output = await this.#git.read(["-c", "core.excludesFile=", "ls-files", "--others", "--ignored", "--exclude-standard", "-z",
      "--", ":(exclude,icase,literal)" + pathOf(folder, true), ...omit], { signal });
    return output.toString().split("\0").filter(Boolean);
  }

  async ignored(paths: readonly string[], options?: Parameters<typeof ignored>[2], rules?: ReadonlyMap<string, string>) {
    const here = await ignored(this.#git, paths, options);
    if (!paths.length || !rules?.size) return here;
    const dir = await mkdtemp(join(this.#git.commonView, "rules-")), names = [...rules.keys()];
    try {
      let i = 0;
      for await (const rule of this.objects([...rules.values()].map(oid => ({ oid })), { signal: options?.signal, maxBytes: 1 << 24 })) {
        const path = pathOf(names[i++]!, true);
        if (basename(path) !== ".gitignore" || rule?.type !== "blob" || rule.truncated) throw new GitError("unsupported");
        const file = join(dir, path);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, rule.bytes, { flag: "wx" });
      }
      const there = await ignored(this.#git, paths, options, dir);
      return [...new Set([...here, ...there])];
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
}
