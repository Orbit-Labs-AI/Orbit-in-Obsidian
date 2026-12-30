import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { GitProcess } from "../../../../src/platform/desktop/git/process.ts";
import { createDesktopProcesses } from "../../../../src/platform/desktop/processes.ts";

const onWindows = process.platform === "win32";
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("on Windows Git runs by name and by path in a folder with a space and Chinese, commits, reports status and ends its children", { tags: ["git.program"], skip: !onWindows }, async t => {
  const root = await mkdtemp(join(tmpdir(), "orbit 空格 中文 "));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bare = new GitProcess(root, { prefix: [] });
  assert.match(await bare.text(["--version"]), /^git version \d+\.\d+/);
  const absolutePath = process.env.PATH!.split(";").map(dir => join(dir, "git.exe")).find(file => existsSync(file));
  assert.ok(absolutePath, "Git must be on PATH");
  const absolute = new GitProcess(root, { binary: absolutePath, prefix: ["-c", "user.name=Ann", "-c", "user.email=ann@example.invalid", "-c", "commit.gpgSign=false", "-c", "core.hooksPath=.git/hooks"] });
  await absolute.text(["init", "-q", "-b", "main"]);
  await writeFile(join(root, "笔记 one.md"), "# 笔记\n");
  await absolute.text(["add", "-A"]);
  await absolute.text(["commit", "-qm", "first"]);
  assert.equal(await absolute.text(["status", "--short"]), "");
  const host = createDesktopProcesses({ signal: new AbortController().signal });
  const stop = new AbortController();
  try {
    const handle = host.service.open({ program: process.execPath, args: [join(import.meta.dirname, "..", "program.mjs"), "tree"] }, stop.signal);
    const firstChunk = await handle.out[Symbol.asyncIterator]().next();
    const [parentPid, childPid, grandchildPid] = new TextDecoder().decode(firstChunk.value).trim().split(",").map(Number);
    assert.ok(alive(parentPid!) && alive(childPid!) && alive(grandchildPid!));
    stop.abort();
    await handle.ended.catch(() => undefined);
    for (const end = Date.now() + 3000; [parentPid, childPid, grandchildPid].some(pid => alive(pid!)); await new Promise(done => setTimeout(done, 25))) {
      assert.ok(Date.now() < end, "a child of the run survived it");
    }
  } finally {
    stop.abort();
    await host.dispose();
  }
});
