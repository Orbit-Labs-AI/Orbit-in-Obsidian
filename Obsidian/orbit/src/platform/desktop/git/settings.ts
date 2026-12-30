import { randomUUID } from "node:crypto";
import { readdir, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { pathOf } from "./format.ts";
import { managedHook } from "./hooks.ts";
import { GitError, type GitProcess } from "./process.ts";

export interface Settings {
  readonly branch: string | null;
  readonly noUpstream?: true;
  readonly remote: { readonly name: string; readonly branch: string; readonly fetch: string; readonly push: string } | null;
  readonly author: { readonly name: string; readonly email: string } | null;
  readonly signs: boolean;
  readonly sshKey?: string;
  readonly crlf?: true | "input";
  readonly fileMode?: boolean;
  readonly precomposeUnicode?: true;
  readonly excludes?: string;
  readonly ignoreCase?: true;
  readonly hooks: readonly { readonly name: string; readonly file: string | null }[];
}

const refusing = ["pre-commit", "prepare-commit-msg", "commit-msg", "pre-push", "reference-transaction"];
const yes = (value: string | undefined) => value !== undefined && !/^(?:|false|no|off|0)$/i.test(value);

async function config(git: GitProcess, pattern: RegExp, signal?: AbortSignal, gitDir?: string) {
  const args = ["config", "--null", "--show-scope", gitDir ? "--no-includes" : "--includes", "--get-regexp", pattern.source];
  const output = await git.text(args, { signal, ok: [0, 1], ...(gitDir ? { env: { GIT_DIR: gitDir } } : { profile: true }) });
  const rows = output.split("\0"), pairs: [string, string][] = [];
  for (let i = 0; i + 1 < rows.length; i += 2) {
    if (rows[i] === "command") continue;
    const row = rows[i + 1]!, at = row.indexOf("\n");
    pairs.push(at < 0 ? [row, "true"] : [row.slice(0, at), row.slice(at + 1)]);
  }
  return pairs;
}

export async function remoteUrls(git: GitProcess, gitDir: string, signal?: AbortSignal): Promise<Map<string, string>> {
  const entries = await config(git, /^remote\..+\.url$/, signal, gitDir);
  const map = new Map<string, string>();
  for (const [key, value] of entries) {
    const name = key.slice("remote.".length, -".url".length);
    if (name && value) map.set(name, value);
  }
  return map;
}

export async function remotes(git: GitProcess, gitDir: string, signal?: AbortSignal): Promise<string[]> {
  return [...(await remoteUrls(git, gitDir, signal)).keys()];
}

export async function settings(git: GitProcess, gitDir: string, commonDir: string, signal?: AbortSignal, watch?: Set<string>): Promise<Settings> {
  const keys = /^(user\.(name|email|signingkey)|gpg\.format|core\.(hookspath|autocrlf|excludesfile|ignorecase|filemode|precomposeunicode)|hook\..+\.command|commit\.gpgsign|branch\..+\.(remote|merge)|remote\..+\.(url|pushurl))$/;
  const [userSettings, local, head] = await Promise.all([
    config(git, keys, signal), config(git, keys, signal, gitDir),
    git.text(["symbolic-ref", "--quiet", "--short", "HEAD"], { signal, ok: [0, 1] }),
  ]);
  const values = new Map([...userSettings, ...local]), hooks: { name: string; file: string | null }[] = [];
  for (const key of values.keys()) if (/^hook\..+\.command$/.test(key)) hooks.push({ name: key.slice(5, -8), file: null });
  const path = values.get("core.hookspath");
  const folder = !path ? join(commonDir, "hooks") : isAbsolute(path) ? path : path.startsWith("~/") ? join(process.env.HOME ?? "", path.slice(2)) : join(git.root, path);
  watch?.add(folder);
  const present = await readdir(folder).catch(error => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [] as string[];
    throw new GitError("failed");
  });
  for (const name of refusing) if (present.includes(name)) {
    const file = join(folder, name);
    if (name === "pre-commit" && path === undefined && await managedHook(file)) continue;
    hooks.push({ name, file });
  }
  const branch = head || null;
  const name = branch && values.get("branch." + branch + ".remote"), target = branch && values.get("branch." + branch + ".merge");
  const fetch = name && values.get("remote." + name + ".url");
  const remote = name && fetch && target?.startsWith("refs/heads/")
    ? { name, branch: target.slice(11), fetch, push: values.get("remote." + name + ".pushurl") ?? fetch } : null;
  const user = values.get("user.name"), email = values.get("user.email"), excludes = values.get("core.excludesfile");
  const crlf = values.get("core.autocrlf");
  return {
    ...(yes(values.get("core.ignorecase")) && { ignoreCase: true }),
    ...(values.has("core.filemode") && { fileMode: yes(values.get("core.filemode")) }),
    ...(yes(values.get("core.precomposeunicode")) && { precomposeUnicode: true }),
    ...(yes(crlf) && { crlf: crlf?.toLowerCase() === "input" ? "input" : true }), ...(excludes && { excludes }),
    branch, hooks, signs: yes(values.get("commit.gpgsign")),
    ...(!remote && (name || target || [...values.keys()].some(key => /^remote\..+\.url$/.test(key))) && { noUpstream: true as const }),
    ...(values.get("gpg.format")?.toLowerCase() === "ssh" && { sshKey: values.get("user.signingkey") ?? "" }),
    author: user && email ? { name: user, email } : null,
    remote,
  };
}

export async function hooksConfigured(git: GitProcess, dir: string, signal: AbortSignal) {
  const keys = /^(core\.hookspath|hook\..+\.command)$/;
  const [user, local] = await Promise.all([config(git, keys, signal), config(git, keys, signal, dir)]);
  return user.length + local.length > 0;
}

export async function trustedDirectories(git: GitProcess, signal?: AbortSignal) {
  const entries = await config(git, /^safe\.directory$/, signal);
  if (!entries.length) throw new GitError("ownership");
  const file = join(git.commonView, "directories-" + randomUUID());
  await writeFile(file, "[safe]\n" + entries.map(([, value]) => "directory = " + JSON.stringify(value) + "\n").join(""), { flag: "wx" });
  return file;
}

export async function transport(git: GitProcess, url: string, signal?: AbortSignal) {
  const env: NodeJS.ProcessEnv = { GIT_CONFIG_KEY_0: "remote.orbit.url", GIT_CONFIG_VALUE_0: url };
  let count = 1;
  if (!isAbsolute(url)) {
    const entries = await config(git, /^(url|http|credential|ssh)\.|^core\.sshcommand$/, signal);
    if (!entries.some(([key]) => key === "core.sshcommand")) env.GIT_SSH_COMMAND = "ssh -oBatchMode=yes -oStrictHostKeyChecking=yes";
    for (const [key, value] of entries) {
      env["GIT_CONFIG_KEY_" + count] = key;
      env["GIT_CONFIG_VALUE_" + count++] = value;
    }
  }
  env.GIT_CONFIG_COUNT = String(count);
  return env;
}

export async function converted(git: GitProcess, paths: readonly string[], signal?: AbortSignal, source?: string, endings?: Set<string>): Promise<Set<string>> {
  if (!paths.length) return new Set();
  const input = paths.map(path => pathOf(path, true) + "\0").join("");
  const fields = (await git.read(["check-attr", ...source ? ["--source=" + source] : [], "--stdin", "-z", "filter", "working-tree-encoding", "ident", "text", "eol"], { signal, input })).toString().split("\0");
  const found = new Set<string>();
  for (let i = 0; i + 2 < fields.length; i += 3) {
    if (["unspecified", "unset"].includes(fields[i + 2]!)) continue;
    const name = fields[i + 1]!;
    (endings && (name === "text" || name === "eol") ? endings : found).add(fields[i]!);
  }
  return found;
}
