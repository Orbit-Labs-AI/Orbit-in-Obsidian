import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { TestContext } from "node:test";
import { openGit } from "../../../../src/platform/desktop/git/index.ts";

export const openLocalGit = (root: string, deviceDir = dirname(root)) => openGit(root, undefined, { deviceDir });

const run = promisify(execFile);

export async function lab(t: TestContext, ...flags: string[]) {
  const home = await mkdtemp(join(tmpdir(), "orbit-git-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = join(home, "库 with spaces");
  const env = {
    PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "Author", GIT_AUTHOR_EMAIL: "user@example.invalid", GIT_TERMINAL_PROMPT: "0",
    GIT_COMMITTER_NAME: "Recorder", GIT_COMMITTER_EMAIL: "recorder@example.invalid", LC_ALL: "C",
  };
  const at = async (cwd: string, ...args: string[]) => (await run("git", args, { cwd, env, timeout: 15000 })).stdout.trimEnd();
  await at(home, "init", "-q", "-b", "main", ...flags, root);
  const git = (...args: string[]) => at(root, ...args);
  const write = async (name: string, bytes: string | Uint8Array) => {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), bytes);
  };
  const commit = async (message = "edit", name = "Author") => {
    await git("add", "-A");
    await git("commit", "-qm", message, "--author", name + " <author@example.invalid>");
    return git("rev-parse", "HEAD");
  };
  return { root, git, write, commit, home, at, env };
}

export async function all<T>(stream: AsyncIterable<T>) {
  const result = [];
  for await (const item of stream) result.push(item);
  return result;
}
