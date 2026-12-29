import { watch, type FSWatcher } from "node:fs";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { GitError, type GitProcess } from "./process.ts";
import { decode, Frames, oid, pathOf } from "./format.ts";

export async function* refs(git: GitProcess, signal?: AbortSignal) {
  const frames = new Frames(await git.read(["for-each-ref", "--include-root-refs", "--format=%(refname)%00%(objectname)%00%(symref)%00"], { signal }));
  for (let field; (field = frames.field(true));) {
    git.check(signal);
    const name = decode(field).replace(/^\n/, "");
    if (!name) break;
    const value = frames.field(), target = frames.field();
    if (!value || !target) throw new GitError("damaged");
    if (name === "HEAD" || name.startsWith("refs/")) yield { name, oid: oid(decode(value)), target: decode(target) || null };
  }
}

export function watchRefs(gitDir: string, commonDir: string, storage: string, signal: AbortSignal, notify: (error?: GitError) => void) {
  const watchers: FSWatcher[] = [];
  const close = () => {
    signal.removeEventListener("abort", close);
    for (const watcher of watchers.splice(0)) watcher.close();
  };
  function listen(folder: string, recursive: boolean) {
    const watcher = watch(folder, { recursive, persistent: false }, (_, file) => {
      if (!signal.aborted && (!file || (recursive ? !file.endsWith(".lock") : /^(?:HEAD|packed-refs|shallow|refs|reftable)$/.test(file)))) notify();
    });
    watcher.once("error", () => { close(); notify(new GitError("failed")); });
    watchers.push(watcher);
  }
  try {
    for (const dir of new Set([gitDir, commonDir])) listen(dir, false);
    listen(join(commonDir, storage === "files" ? "refs" : "reftable"), true);
  } catch { close(); throw new GitError("failed"); }
  signal.addEventListener("abort", close, { once: true });
  return close;
}

export async function ignored(git: GitProcess, paths: readonly string[], options: { signal?: AbortSignal; noIndex?: boolean; excludes?: string | undefined; ignoreCase?: boolean | undefined } = {}, view?: string): Promise<string[]> {
  git.check(options.signal);
  if (!paths.length) return [];
  const blocked = new Set<string>(), folders = new Set<string>();
  for (const path of paths) {
    const parts = pathOf(path, true).split("/");
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join("/");
      if (!folders.has(dir)) {
        git.check(options.signal);
        try {
          const folder = join(git.root, dir);
          if ((await lstat(folder)).isSymbolicLink() || await lstat(join(folder, ".git"))) blocked.add(dir);
        }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new GitError("failed");
        }
        folders.add(dir);
      }
      if (blocked.has(dir)) { blocked.add(path); break; }
    }
  }
  const check = paths.filter(path => !blocked.has(path));
  if (check.length) {
    const input = check.map(path => "./" + path + "\0").join("");
    let output;
    const config = options.excludes ? ["-c", "core.excludesFile=" + options.excludes] : [];
    if (options.ignoreCase) config.push("-c", "core.ignoreCase=true");
    try { output = await git.read([...config, ...view ? ["-C", view] : [], "check-ignore", ...(options.noIndex ? ["--no-index"] : []), "--verbose", "--non-matching", "-z", "--stdin"],
      { signal: options.signal, input, ok: [0, 1], ...view && { env: { GIT_WORK_TREE: view } } }); }
    catch (error) {
      if (!(error instanceof GitError && error.kind === "submodule")) throw error;
      const index = await git.text(["ls-files", "--stage", "-z"], { signal: options.signal });
      const links = index.split("\0").filter(row => row.startsWith("160000 ")).map(row => row.slice(row.indexOf("\t") + 1) + "/");
      const rest = check.filter(path => !links.some(link => path.startsWith(link)));
      if (rest.length === check.length) throw error;
      const keep = new Set(rest);
      const skipped = new Set(await ignored(git, rest, options, view));
      return paths.filter(path => !keep.has(path) || skipped.has(path));
    }
    const fields = output.toString().split("\0");
    if (fields.length !== check.length * 4 + 1) throw new GitError("failed");
    check.forEach((path, index) => {
      if (fields[index * 4 + 3] !== "./" + path) throw new GitError("failed");
      if (/^[^!]/.test(fields[index * 4 + 2]!)) blocked.add(path);
    });
  }
  return paths.filter(path => blocked.has(path));
}
