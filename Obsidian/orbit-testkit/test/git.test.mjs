import { describe, it } from "node:test";
import assert from "node:assert/strict";
import nodeFs from "node:fs";
import nodePath from "node:path";

import { createClock } from "../clock.mjs";
import { createGate } from "../gate.mjs";
import { GIT_FAILURES, createGitLab, createGitRunner, subcommandOf } from "../git.mjs";

const collect = (runner, args, { input } = {}) => new Promise(resolve => {
  const child = runner.execFile("git", args, { encoding: "buffer" }, (error, stdout, stderr) => resolve({ error, stdout: String(stdout), stderr: String(stderr) }));
  child.stdin.end(input);
});

describe("a bare remote and its clones with real Git", () => {
  it("gives each clone a login of its own and moves files between them", t => {
    const lab = createGitLab(t, { files: { "README.md": "init\n", "notes/a.md": "a\n" } });
    const bob = lab.clone("bob");
    assert.equal(lab.git(bob, "config", "user.email").trim(), "bob@users.noreply.github.com");
    assert.equal(lab.git(bob, "status", "--porcelain", "--branch").trim(), "## collab...origin/collab");
    lab.push("carol", { "notes/a.md": "changed\n", "notes/b.md": "b\n" });
    assert.deepEqual(lab.remotePaths(), ["README.md", "notes/a.md", "notes/b.md"]);
    lab.git(bob, "pull", "-q", "--ff-only");
    assert.equal(nodeFs.readFileSync(nodePath.join(bob, "notes/b.md"), "utf8"), "b\n");
    lab.push("carol", { "notes/b.md": null });
    assert.equal(lab.remoteText("notes/b.md"), null);
  });

  it("clones of a remote that has moved on hold its newest files", t => {
    const lab = createGitLab(t);
    lab.push("carol", { "late.md": "late\n" });
    assert.equal(nodeFs.readFileSync(nodePath.join(lab.clone("bob"), "late.md"), "utf8"), "late\n");
  });

  it("never reads the configuration of the person at the computer", t => {
    const lab = createGitLab(t);
    assert.equal(lab.git(lab.root, "config", "--list", "--show-origin").split("\n").filter(line => line && !line.includes(lab.root)).join("\n"), "");
  });

  it("two labs share nothing, and disposing one removes its folder", () => {
    const [first, second] = [createGitLab(null), createGitLab(null)];
    first.push("bob", { "only-first.md": "1\n" });
    assert.equal(second.remoteText("only-first.md"), null);
    first.dispose();
    second.dispose();
    assert.deepEqual([nodeFs.existsSync(first.root), nodeFs.existsSync(second.root)], [false, false]);
  });

  it("finds a lock that Git left in any clone or in the remote", t => {
    const lab = createGitLab(t);
    const bob = lab.clone("bob");
    assert.deepEqual(lab.locks(), []);
    nodeFs.writeFileSync(nodePath.join(bob, ".git", "index.lock"), "");
    nodeFs.writeFileSync(nodePath.join(lab.remote, "refs", "heads", "collab.lock"), "");
    assert.deepEqual(lab.locks(), ["bob/.git/index.lock", "remote.git/refs/heads/collab.lock"]);
  });
});

describe("Git commands that a test can fail, cut off and date", () => {
  function device(t) {
    const clock = createClock();
    const lab = createGitLab(t, { files: { "a.md": "a\n" } });
    const cwd = lab.clone("bob");
    const gate = createGate({ clock, owner: "bob" });
    return { clock, lab, cwd, gate, runner: createGitRunner(gate, { cwd, env: lab.env, now: clock.now }) };
  }

  it("runs the real command with its input, its output and its exit code", async t => {
    const { runner, gate } = device(t);
    const hash = await collect(runner, ["-c", "core.quotepath=false", "--literal-pathspecs", "hash-object", "--stdin"], { input: "a\n" });
    assert.equal(hash.stdout.trim(), "78981922613b2afb6025042ff6bd878ac1994e85");
    const failed = await collect(runner, ["rev-parse", "--verify", "missing"]);
    assert.equal(failed.error.code, 128);
    assert.match(failed.stderr, /fatal/);
    assert.deepEqual(gate.labels(), ["bob: git hash-object", "bob: git rev-parse"]);
  });

  it("answers with the failure a test planned, as Git words it", async t => {
    const { runner, gate } = device(t);
    gate.faults.fail("git fetch", { code: GIT_FAILURES.offline });
    const { error, stderr } = await collect(runner, ["fetch", "origin"]);
    assert.equal(error.code, 128);
    assert.match(stderr, /Could not resolve host/);
    assert.equal((await collect(runner, ["fetch", "origin"])).error, null);
  });

  it("ended inside a command that writes the index, it leaves the lock a killed Git leaves", async t => {
    const { runner, gate, lab, cwd } = device(t);
    nodeFs.writeFileSync(nodePath.join(cwd, "b.md"), "b\n");
    gate.cutWith(entry => (entry.op === "git add" ? "inside" : null));
    const ended = new Promise(resolve => gate.program.endings.add(resolve));
    void collect(runner, ["add", "-A"]);
    await ended;
    assert.deepEqual(lab.locks(), ["bob/.git/index.lock"]);
    assert.equal(lab.git(cwd, "diff", "--cached", "--name-only"), "");
  });

  it("dates commits by the test's clock", async t => {
    const { runner, clock, lab, cwd } = device(t);
    clock.setWallClock("2026-12-24T18:30:00Z");
    nodeFs.writeFileSync(nodePath.join(cwd, "a.md"), "changed\n");
    await collect(runner, ["commit", "-q", "-a", "-m", "dated"]);
    assert.equal(new Date(lab.git(cwd, "log", "-1", "--format=%cI").trim()).toISOString(), "2026-12-24T18:30:00.000Z");
  });

  it("finds the subcommand behind Git's own options", () => {
    assert.deepEqual(subcommandOf(["-c", "a=b", "--literal-pathspecs", "-C", "/x", "merge", "--ff-only", "abc"]), { name: "merge", rest: ["--ff-only", "abc"] });
  });
});

it("many commits in a row start no Git maintenance in the background, which could take HEAD away from the next command", t => {
  const lab = createGitLab(t), bob = lab.clone("bob");
  assert.equal(lab.git(bob, "config", "--type=bool", "maintenance.auto").trim(), "false");
  for (let count = 0; count < 12; count += 1) lab.git(bob, "commit", "-q", "--allow-empty", "-m", `commit ${count}`);
  assert.equal(lab.git(bob, "rev-list", "--count", "HEAD").trim(), "13");
});
