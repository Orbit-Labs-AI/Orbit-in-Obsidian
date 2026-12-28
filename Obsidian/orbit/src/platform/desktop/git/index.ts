import { access, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join, relative, sep } from "node:path";
import { GitError, GitProcess } from "./process.ts";
import { oid } from "./format.ts";
import { blobId, diff, objects, tree, type ObjectSpec, type Page } from "./objects.ts";
import { ignored, refs, watchRefs } from "./refs.ts";
import { addWorktree, worktrees } from "./worktrees.ts";
import { converted, settings } from "./settings.ts";
export type { Settings } from "./settings.ts";
export { blobId };
export type { Worktree } from "./worktrees.ts";
import { Recorder, refName, type CommitInfo, type Transfer } from "./record.ts";
import { history, lineAuthors, type HistoryOptions } from "./history.ts";
export type { Commit, ParentDiff, HistoryOptions, LineCredit } from "./history.ts";
export type { CommitInfo, Transfer } from "./record.ts";
export { GitError } from "./process.ts";
export type { FailureKind } from "./process.ts";
export type { ObjectSpec, Page } from "./objects.ts";
export type { Change } from "./format.ts";

async function binary(root: string, preferred?: string, signal?: AbortSignal) {
  const name = process.platform === "win32" ? "git.exe" : "git";
  const folders = process.platform === "win32" ? ["C:\\Program Files\\Git\\cmd", "C:\\Program Files (x86)\\Git\\cmd", "C:\\ProgramData\\chocolatey\\bin"]
    : process.platform === "darwin" ? ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", "/Library/Developer/CommandLineTools/usr/bin",
      "/Applications/Xcode.app/Contents/Developer/usr/bin"]
    : ["/usr/bin", "/usr/local/bin", "/bin", "/run/current-system/sw/bin", "/home/linuxbrew/.linuxbrew/bin"];
  folders.unshift(...(process.env.PATH ?? "").split(delimiter).filter(isAbsolute));
  if (preferred && basename(preferred) === name && folders.includes(dirname(preferred))) folders.unshift(dirname(preferred));
  const seen = new Set<string>();
  let old = 0;
  for (const dir of new Set(folders)) {
    if (process.platform === "darwin" && dir === "/usr/bin") continue;
    try {
      const file = await realpath(join(dir, name));
      const rel = relative(root, file);
      if (seen.has(file) || (!isAbsolute(rel) && !rel.startsWith(".." + sep))) continue;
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

export async function openGit(folder: string, signal?: AbortSignal, options: { deviceDir?: string; gitPath?: string } = {}) {
  if (signal?.aborted) throw new GitError("cancelled");
  const root = await realpath(folder).catch(() => { throw new GitError("not-repository"); });
  const git = await binary(root, options.gitPath, signal);
  const info = await git.text(["rev-parse", "--show-object-format", "--show-ref-format", "--is-shallow-repository",
    "--show-prefix", "--path-format=absolute", "--absolute-git-dir", "--git-common-dir"], { signal, profile: true });
  const [format, storage, shallow, prefix, gitDir, commonDir, extra] = info.split("\n");
  if (prefix) throw new GitError("not-repository");
  if (shallow === "true") throw new GitError("shallow");
  if ((format !== "sha1" && format !== "sha256") || (storage !== "files" && storage !== "reftable")
    || shallow !== "false" || !gitDir || !commonDir || extra !== undefined) throw new GitError("unsupported");
  await git.bind(gitDir, commonDir, format, storage);
  return new Repository(git, format, storage, gitDir, commonDir, options.deviceDir);
}

export type GitRepository = Awaited<ReturnType<typeof openGit>>;

class Repository {
  readonly objectFormat: "sha1" | "sha256";
  readonly refFormat: "files" | "reftable";
  readonly #git: GitProcess;
  readonly #recorder: Recorder;
  readonly #gitDir: string;
  readonly #commonDir: string;
  readonly #lifetime = new AbortController();

  constructor(git: GitProcess, format: "sha1" | "sha256", storage: "files" | "reftable", gitDir: string, commonDir: string, deviceDir?: string) {
    this.#git = git;
    this.#recorder = new Recorder(git, format, commonDir, deviceDir);
    this.objectFormat = format;
    this.refFormat = storage;
    this.#gitDir = gitDir;
    this.#commonDir = commonDir;
  }

  get stats() { return { ...this.#git.stats }; }

  async dispose() {
    this.#lifetime.abort();
    await this.#git.dispose();
    await this.#recorder.dispose();
  }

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

  settings(signal?: AbortSignal) { return settings(this.#git, this.#gitDir, this.#commonDir, signal); }

  converted(paths: readonly string[], signal?: AbortSignal) { return converted(this.#git, paths, signal); }

  get folder() { return this.#gitDir; }

  async watch(notify: (error?: GitError) => void, signal?: AbortSignal) {
    this.#git.check(signal);
    const lifetime = signal ? AbortSignal.any([signal, this.#lifetime.signal]) : this.#lifetime.signal;
    return watchRefs(this.#gitDir, this.#commonDir, this.refFormat, lifetime, notify);
  }

  async mergeBase(a: string, b: string, signal?: AbortSignal) {
    const value = await this.#git.text(["merge-base", oid(a, this.objectFormat), oid(b, this.objectFormat)], { signal, ok: [0, 1] });
    return value ? oid(value, this.objectFormat) : null;
  }

  objects(specs: readonly ObjectSpec[], options?: Parameters<typeof objects>[3]) {
    return objects(this.#git, this.objectFormat, specs, options);
  }

  tree(commit: string, signal?: AbortSignal) { return tree(this.#git, oid(commit, this.objectFormat), signal); }

  diff(base: string, head: string, signal?: AbortSignal) {
    return diff(this.#git, oid(base, this.objectFormat), oid(head, this.objectFormat), signal);
  }

  history(head: string, options?: HistoryOptions) {
    return history(this.#git, oid(head, this.objectFormat), options);
  }

  lineAuthors(head: string, wanted: ReadonlyMap<string, readonly number[]>, signal?: AbortSignal) {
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

  build(parent: string | null, pages: readonly Page[], info: CommitInfo, signal?: AbortSignal) {
    return this.#recorder.build(parent, pages, info, signal);
  }

  worktrees(signal?: AbortSignal) { return worktrees(this.#git, this.#commonDir, signal); }

  addWorktree(path: string, commit: string, signal?: AbortSignal) {
    return addWorktree(this.#git, this.#recorder, this.#commonDir, path, oid(commit, this.objectFormat), signal);
  }

  async updateRef(ref: string, value: string, expected: string | null, signal?: AbortSignal) {
    refName(ref);
    if (ref.startsWith("refs/heads/")) {
      for await (const worktree of this.worktrees(signal)) if (worktree.branch === ref) throw new GitError("checked-out");
    }
    const old = expected === null ? "0".repeat(value.length) : oid(expected, this.objectFormat);
    await this.#git.read(["update-ref", "--no-deref", ref, oid(value, this.objectFormat), old], { signal });
  }

  fetch(remote: string, branch: string, options?: Transfer) {
    return this.#recorder.fetch(remote, branch, options);
  }

  push(remote: string, branch: string, commit: string, options?: Transfer) {
    return this.#recorder.push(remote, branch, commit, options);
  }

  ignored(paths: readonly string[], options?: Parameters<typeof ignored>[2]) { return ignored(this.#git, paths, options); }
}
