import { readdir } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { GitError, type GitProcess } from "./process.ts";

export interface Settings {
  readonly branch: string | null;
  readonly remote: { readonly name: string; readonly branch: string; readonly fetch: string; readonly push: string } | null;
  readonly author: { readonly name: string; readonly email: string } | null;
  readonly signs: boolean;
  readonly hooks: readonly { readonly name: string; readonly file: string | null }[];
}

const refusing = ["pre-commit", "prepare-commit-msg", "commit-msg", "pre-push", "reference-transaction"];
const yes = (value: string | undefined) => value !== undefined && !/^(?:|false|no|off|0)$/i.test(value);

export async function settings(git: GitProcess, gitDir: string, commonDir: string, signal?: AbortSignal): Promise<Settings> {
  const values = new Map<string, string>(), hooks: { name: string; file: string | null }[] = [];
  const output = await git.read(["config", "--list", "--includes", "--show-scope", "--null"], { signal, network: true, env: { GIT_DIR: gitDir } });
  const rows = output.toString().split("\0");
  for (let i = 0; i + 1 < rows.length; i += 2) {
    const row = rows[i + 1]!, at = row.indexOf("\n");
    if (rows[i] !== "command") values.set(at < 0 ? row : row.slice(0, at), at < 0 ? "true" : row.slice(at + 1));
  }
  for (const key of values.keys()) if (/^hook\..+\.command$/.test(key)) hooks.push({ name: key.slice(5, -8), file: null });
  const path = values.get("core.hookspath");
  const folder = !path ? join(commonDir, "hooks") : isAbsolute(path) ? path : path.startsWith("~/") ? join(process.env.HOME ?? "", path.slice(2)) : join(git.root, path);
  const present = await readdir(folder).catch(error => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    throw new GitError("failed");
  });
  for (const name of refusing) if (present.includes(name)) hooks.push({ name, file: join(folder, name) });
  const branch = (await git.text(["symbolic-ref", "--quiet", "--short", "HEAD"], { signal, ok: [0, 1] })) || null;
  const name = branch && values.get("branch." + branch + ".remote"), target = branch && values.get("branch." + branch + ".merge");
  const fetch = name && values.get("remote." + name + ".url");
  const user = values.get("user.name"), email = values.get("user.email");
  return {
    branch, hooks, signs: yes(values.get("commit.gpgsign")),
    author: user && email ? { name: user, email } : null,
    remote: name && fetch && target?.startsWith("refs/heads/")
      ? { name, branch: target.slice(11), fetch, push: values.get("remote." + name + ".pushurl") ?? fetch } : null,
  };
}

export async function converted(git: GitProcess, paths: readonly string[], signal?: AbortSignal): Promise<Set<string>> {
  if (!paths.length) return new Set();
  const input = paths.map(path => path + "\0").join("");
  const fields = (await git.read(["check-attr", "--stdin", "-z", "filter"], { signal, input })).toString().split("\0");
  const found = new Set<string>();
  for (let i = 0; i + 2 < fields.length; i += 3) if (!["unspecified", "unset"].includes(fields[i + 2]!)) found.add(fields[i]!);
  return found;
}
