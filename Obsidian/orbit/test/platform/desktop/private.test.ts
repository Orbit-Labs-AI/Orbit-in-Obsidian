import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { GitCarrier } from "../../../src/platform/desktop/git-carrier/index.ts";
import { clock } from "./git-carrier/two.ts";
import { provePrivateFolder } from "../../../src/platform/desktop/git/private.ts";

for (const folder of [".", "Vault"]) test(`Git excludes all private files from the index and history for vault at ${folder}`, async t => {
  const root = await mkdtemp(join(tmpdir(), "orbit-private-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, folder);
  await mkdir(cwd, { recursive: true });
  const git = {
    text(args: string[], { ok = [0] }: { ok?: number[] } = {}) {
      return new Promise<string>((resolve, reject) => {
        execFile("git", ["-c", "user.name=Writer", "-c", "user.email=writer@example.invalid", "-c", "core.hooksPath=/dev/null", ...args],
          { cwd, timeout: 5_000, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } },
          (error, stdout) => error && !ok.includes(Number(error.code)) ? reject(error) : resolve(stdout.trimEnd()));
      });
    },
  };
  await git.text(["init", "-b", "work", root]);
  const ignore = (pattern: string) => writeFile(join(cwd, ".gitignore"), pattern + "\n");
  const carrier = new GitCarrier({ root: cwd, clock: clock(), configDir: ".obsidian", deviceDir: async () => assert.fail("no device files needed") });
  const check = () => folder === "." ? carrier.privateFolderProof(new AbortController().signal) : provePrivateFolder(git);
  await ignore("/Orbit/private/");
  assert.equal(await check(), "missing");
  await ignore("/Orbit-Ob/private/");
  assert.equal(await check(), "missing");
  await ignore("/Orbit-Ob/private/\n/Orbit/private/log/");
  assert.equal(await check(), "missing");
  await ignore("/Orbit-Ob/private/\n/Orbit/private/\n!/Orbit/private/");
  assert.equal(await check(), "missing");
  await ignore("/Orbit-Ob/private/\n/Orbit/private/*\n!/Orbit/private/files/");
  assert.equal(await check(), "missing");
  if (folder !== ".") {
    await writeFile(join(root, ".gitignore"), "/Vault/Orbit/private/\n/Vault/Orbit-Ob/private/\n");
    assert.equal(await check(), "excluded");
  }
  await ignore("/Orbit/private/\n/Orbit-Ob/private/");
  assert.equal(await check(), "excluded");
  await git.text(["add", ".gitignore"]);
  await git.text(["commit", "-m", "Exclude private work"]);
  await git.text(["switch", "-c", "backup"]);
  const rootName = folder === "." ? "Orbit-Ob" : "Orbit";
  await mkdir(join(cwd, rootName, "private/files"), { recursive: true });
  const photo = rootName + "/private/files/image.jpg";
  await writeFile(join(cwd, photo), "photo");
  await git.text(["add", "-f", photo]);
  assert.equal(await check(), "tracked");
  await git.text(["commit", "-m", "An old backup"]);
  await git.text(["switch", "work"]);
  assert.equal(await check(), "history");
});
