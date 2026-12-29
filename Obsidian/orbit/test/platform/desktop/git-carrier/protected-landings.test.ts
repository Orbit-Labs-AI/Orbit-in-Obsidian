import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import type { Guard } from "../../../../src/contracts/guard.ts";
import { simpleGuard } from "./simple-guard.ts";
import { shared, type Side } from "./two.ts";

const run = promisify(execFile);

test("an interrupted pull finishes without publishing a rollback or consuming a newly staged edit", {
  tags: ["git.interrupted-pull"], skip: process.platform === "win32",
}, async t => {
  const { add, open, seed, server, at } = await shared(t, { "work.txt": "first\n", "Draft.md": "original\n" });
  const a = await add("Anne");
  await a.now();
  await a.stop();
  for (const step of ["planned", "displaced", "installed", "indexed"]) {
    const words = "received before " + step + "\n";
    await writeFile(join(seed, "work.txt"), words);
    await at(seed, "commit", "-qam", "peer " + step);
    await at(seed, "push", "-q", "origin", "main");
    const incoming = await at(server, "rev-parse", "main");
    await assert.rejects(run(process.execPath, [join(import.meta.dirname, "killed.ts"), a.root, a.device, step, "1"], {
      timeout: 10_000,
    }), { signal: "SIGKILL" }, step);
    const before = await a.git("rev-parse", "HEAD");
    if (step === "displaced") {
      await a.write("Draft.md", "saved only in the index\n");
      await a.git("add", "Draft.md");
      await a.git("restore", "--source=HEAD", "--worktree", "--", "Draft.md");
    }
    const again = await open("Anne");
    await again.now();
    assert.equal(await again.read("work.txt"), words, step);
    assert.equal(await at(server, "rev-parse", "main"), incoming, step + ": a pull must not become an upload");
    if (step === "displaced") {
      assert.equal(await again.git("rev-parse", "HEAD"), before);
      assert.equal(await again.git("show", ":Draft.md"), "saved only in the index");
      assert.equal(await again.read("Draft.md"), "original\n");
      await again.git("restore", "--staged", "--", "Draft.md");
      await again.now();
    }
    assert.equal(await again.git("rev-parse", "HEAD"), incoming, step);
    await again.stop();
  }
});

const path = "Inbox/Report.txt", prior = "Report (Orbit kept).txt";
const local = "a draft not yet tracked on this computer\n", incoming = "the team's report\n";

async function blockedPull(t: TestContext) {
  const { add, open, seed, at, server, there } = await shared(t, { ["Inbox/" + prior]: "an earlier saved copy\n" });
  const a = await add("Anne");
  await a.now();
  await a.stop();
  await a.write(path, local);
  await writeFile(join(seed, path), incoming);
  await at(seed, "add", path);
  await at(seed, "commit", "-qm", "new report");
  await at(seed, "push", "-q", "origin", "main");
  return { a, open, at, server, there };
}

async function beside(side: Side) {
  const names = await readdir(join(side.root, "Inbox"));
  return names.filter(name => name !== "Report.txt" && name !== prior && !name.startsWith(".")).map(name => "Inbox/" + name);
}

test("an untracked blocker has an exclusive visible copy beside the incoming file and stays listed after restart", {
  tags: ["git.set-aside-copies"],
}, async t => {
  const { open, there } = await blockedPull(t);
  const protectedFiles: string[] = [];
  const guard: Guard = {
    ...simpleGuard,
    async beforeWrite(file, bytes) {
      if (Buffer.from(bytes).toString() === local) protectedFiles.push(file);
    },
  };
  const a = await open("Anne", { guard });
  await a.now();
  assert.equal(await a.read(path), incoming);
  assert.ok(protectedFiles.includes(path), "the guard must see the local version before it leaves its name");
  const [copy, ...extra] = await beside(a);
  assert.ok(copy);
  assert.deepEqual(extra, []);
  assert.equal(await a.read(copy), local);
  assert.equal(await a.read("Inbox/" + prior), "an earlier saved copy\n");
  await a.stop();
  const again = await open("Anne", { guard });
  await again.now();
  assert.deepEqual(await beside(again), [copy]);
  assert.equal(await again.read(copy), local);
  assert.equal(await there(path), incoming.trimEnd());
  const listed = await again.carrier.copies();
  assert.ok(listed.some(entry => entry.path === copy), "Sync should still name the preserved file");
});

test("a refused safeguard leaves the untracked original in place and never sends it to the bare repository", {
  tags: ["git.set-aside-copies"],
}, async t => {
  const { a, open, at, server, there } = await blockedPull(t);
  const oid = await a.git("hash-object", path);
  let refused = false;
  const guard: Guard = {
    ...simpleGuard,
    async beforeWrite(file, bytes) {
      if (file === path && Buffer.from(bytes).toString() === local) {
        refused = true;
        throw new Error("no space for the protected revision");
      }
    },
  };
  const again = await open("Anne", { guard });
  const state = await again.now();
  assert.ok(refused, "the guard must be consulted before making the copy");
  assert.equal(await again.read(path), local);
  assert.equal(await there(path), incoming.trimEnd());
  assert.ok(state.says || state.cause || new Map(again.carrier.held()).has(path));
  const objects = await at(server, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)");
  assert.ok(!objects.split("\n").includes(oid));
});
