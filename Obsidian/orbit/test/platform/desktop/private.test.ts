import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { provePrivateFolder } from "../../../src/platform/desktop/git/private.ts";

test("Git ignores the whole folder, not just JSONL, and neither the index nor any old branch may contain a copy", async t => {
  const cwd = await mkdtemp(join(tmpdir(), "orbit-private-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const git = {
    text(args: string[], { ok = [0] }: { ok?: number[] } = {}) {
      return new Promise<string>((resolve, reject) => {
        execFile("git", ["-c", "user.name=Writer", "-c", "user.email=writer@example.invalid", "-c", "core.hooksPath=/dev/null", ...args],
          { cwd, timeout: 5_000, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } },
          (error, stdout) => error && !ok.includes(Number(error.code)) ? reject(error) : resolve(stdout.trimEnd()));
      });
    },
  };
  await git.text(["init", "-b", "work"]);
  const ignore = (pattern: string) => writeFile(join(cwd, ".gitignore"), pattern + "\n");
  const check = () => provePrivateFolder(git);
  await ignore("/Orbit/private/log/");
  assert.equal(await check(), "missing");
  await ignore("/Orbit/private/\n!/Orbit/private/");
  assert.equal(await check(), "missing");
  await ignore("/Orbit/private/*\n!/Orbit/private/files/");
  assert.equal(await check(), "missing");
  await ignore("/Orbit/private/");
  assert.equal(await check(), "excluded");
  await git.text(["add", ".gitignore"]);
  await git.text(["commit", "-m", "Exclude private work"]);
  await git.text(["switch", "-c", "backup"]);
  await mkdir(join(cwd, "Orbit/private/files"), { recursive: true });
  const photo = "Orbit/private/files/image.jpg";
  await writeFile(join(cwd, photo), "photo");
  await git.text(["add", "-f", photo]);
  assert.equal(await check(), "tracked");
  await git.text(["commit", "-m", "An old backup"]);
  await git.text(["switch", "work"]);
  assert.equal(await check(), "history");
});
