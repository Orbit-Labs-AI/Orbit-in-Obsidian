import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  GitHistory,
  trustedGit,
  watchHead,
  parseRawLog,
  STORE_EXCLUDES,
} = require("../node/git-history.js");

describe("git-history hardening & performance", () => {
  it("trustedGit rejects UNC shares, non-standard locations, and vault-internal paths (V3-03)", () => {
    const fakeApp = { vault: { adapter: { getBasePath: () => "/Users/alice/Vault" } } };
    assert.equal(trustedGit("\\\\evil\\share\\git.exe", fakeApp), null);
    assert.equal(trustedGit("//server/share/git", fakeApp), null);
    assert.equal(trustedGit("\\\\?\\UNC\\server\\share\\git.exe", fakeApp), null);
    assert.equal(trustedGit("/Users/alice/Vault/git", fakeApp), null);
    assert.equal(trustedGit("/tmp/evil/git", fakeApp), null);
    assert.equal(trustedGit("/usr/bin/git", fakeApp), "/usr/bin/git");
    assert.equal(trustedGit("git", fakeApp), "git");
  });

  it("includes Collaboration store excludes and distinguishes SIGPIPE from timeout failures (PERF-01, V3-34)", async () => {
    assert.ok(Array.isArray(STORE_EXCLUDES));
    assert.ok(STORE_EXCLUDES.some(item => item.toLowerCase().includes("collaboration")));

    const sigpipeHistory = new GitHistory({
      root: "/tmp/fake-vault",
      execFile(_bin, _args, _opts, cb) {
        const err = Object.assign(new Error("killed"), { code: null, signal: "SIGPIPE", killed: true });
        cb(err, Buffer.alloc(0), Buffer.alloc(0));
        return {};
      },
    });
    await assert.rejects(
      () => sigpipeHistory.run(["log"]),
      err => err.signal === "SIGPIPE" && err.timedOut === false,
    );

    const timedOutHistory = new GitHistory({
      root: "/tmp/fake-vault",
      timeout: 50,
      execFile(_bin, _args, _opts, cb) {
        const err = Object.assign(new Error("killed"), { code: null, signal: "SIGTERM", killed: true });
        cb(err, Buffer.alloc(0), Buffer.alloc(0));
        return {};
      },
    });
    await assert.rejects(
      () => timedOutHistory.run(["log"]),
      err => err.signal === "SIGTERM" && err.timedOut === true,
    );
  });

  it("shares and notifies HEAD watcher across subscribers cleanly (V2-ARCH-07)", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-git-head-"));
    try {
      await mkdir(path.join(tmp, ".git"), { recursive: true });
      await writeFile(path.join(tmp, ".git", "HEAD"), "ref: refs/heads/main\n");
      const seen = [];
      const stop = watchHead({
        root: tmp,
        interval: 100,
        onChange: () => seen.push(Date.now()),
      });
      // Let initial async poll establish baseline signature before mutating HEAD.
      await new Promise(resolve => setTimeout(resolve, 60));
      await writeFile(path.join(tmp, ".git", "HEAD"), "0123456789abcdef0123456789abcdef01234567\n");
      await new Promise(resolve => setTimeout(resolve, 260));
      stop();
      assert.ok(seen.length >= 1);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("parses raw log rename/copy records cleanly", () => {
    const sha = "a".repeat(40);
    const oldBlob = "b".repeat(40);
    const newBlob = "c".repeat(40);
    const raw = [
      "",
      "ORBIT-COMMIT",
      sha,
      "123+alice@users.noreply.github.com",
      "1700000000",
      `:100644 100644 ${oldBlob} ${newBlob} R100`,
      "old/note.md",
      "new/note.md",
      "",
    ].join("\0");
    const parsed = parseRawLog(raw);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].login, "alice");
    assert.equal(parsed[0].changes[0].status, "R");
    assert.equal(parsed[0].changes[0].oldPath, "old/note.md");
    assert.equal(parsed[0].changes[0].path, "new/note.md");
  });

  it("reads updated HEAD immediately across rapid commits and supports packed-refs and detached HEAD", async () => {
    const { execFileSync } = await import("node:child_process");
    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-git-fast-head-"));
    const git = (...args) => execFileSync("git", ["-C", tmp, "-c", "user.name=Alice", "-c", "user.email=1+alice@users.noreply.github.com", ...args], { encoding: "utf8" }).trim();
    try {
      git("init", "-b", "main");
      await writeFile(path.join(tmp, "a.md"), "# One\n");
      git("add", "a.md");
      git("commit", "-m", "one");
      const firstSha = git("rev-parse", "HEAD");

      const h1 = new GitHistory({ root: tmp });
      const h2 = new GitHistory({ root: tmp });
      assert.equal(await h1.head(), firstSha);
      assert.equal((await h1.markdownLog({ count: 5 })).commits.length, 1);

      await writeFile(path.join(tmp, "b.md"), "# Two\n");
      git("add", "b.md");
      git("commit", "-m", "two");
      const secondSha = git("rev-parse", "HEAD");

      // Must reflect the new commit immediately (<2000ms) across shared-cache instances and evict the old ring entry.
      assert.equal(await h1.head(), secondSha);
      assert.equal(await h2.head(), secondSha);
      assert.equal((await h2.markdownLog({ count: 5 })).commits.length, 2);

      // Loose ref deleted by pack-refs must fall back cleanly to git rev-parse.
      git("pack-refs", "--all", "--prune");
      assert.equal(await h1.head(), secondSha);

      // Detached HEAD SHA directly in .git/HEAD also resolves accurately.
      git("checkout", "--detach", firstSha);
      assert.equal(await h1.head(), firstSha);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
