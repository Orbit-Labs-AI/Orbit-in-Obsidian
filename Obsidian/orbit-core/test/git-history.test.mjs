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
      "ORBIT//COMMIT",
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
      assert.equal((await h1.markdownLog({ max: 5 })).commits.length, 1);

      await writeFile(path.join(tmp, "b.md"), "# Two\n");
      git("add", "b.md");
      git("commit", "-m", "two");
      const secondSha = git("rev-parse", "HEAD");

      assert.equal(await h1.head(), secondSha);
      assert.equal(await h2.head(), secondSha);
      assert.equal((await h2.markdownLog({ max: 1 })).more, true);

      git("pack-refs", "--all", "--prune");
      assert.equal(await h1.head(), secondSha);

      git("checkout", "--detach", firstSha);
      assert.equal(await h1.head(), firstSha);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

const SHA_A = "a".repeat(40), SHA_B = "b".repeat(40), SHA_C = "c".repeat(40);
const rawLogOutput = (sha, path = "notes/a.md") => Buffer.from(["", "ORBIT//COMMIT", sha, "1+alice@users.noreply.github.com", "1700000000", `:000000 100644 ${"0".repeat(40)} ${"e".repeat(40)} A`, path, ""].join("\0"));

function scriptedGit(respond) {
  const calls = [];
  const execFile = (_bin, argv, _options, callback) => {
    const args = argv.slice(4);
    calls.push(args);
    let settled = false;
    const finish = (error, output) => { if (settled) return; settled = true; callback(error, output || Buffer.alloc(0), Buffer.alloc(0)); };
    let result;
    try { result = respond(args); } catch (error) { queueMicrotask(() => finish(error)); return { kill() {} }; }
    if (result instanceof Promise) result.then(output => finish(null, output), error => finish(error));
    else queueMicrotask(() => finish(null, result));
    return { kill() { finish(Object.assign(new Error("killed"), { killed: true, signal: "SIGTERM" })); } };
  };
  return { calls, execFile };
}

describe("git-history shared result ring", () => {
  const ring = require("../node/git-history.js");

  it("keeps results keyed by their resolved commit when HEAD moves, so readers at two heads never clear each other", async () => {
    const { calls, execFile } = scriptedGit(args => rawLogOutput(args.at(-2).split("..").at(-1)));
    const git = new GitHistory({ root: "/vault", execFile, resultCache: ring.createGitResultCache() });
    await git.changes(SHA_A, SHA_B);
    await git.changes(SHA_B, SHA_C);
    await git.changes(SHA_A, SHA_B);
    await git.changes(SHA_B, SHA_C);
    assert.equal(calls.filter(args => args[0] === "log").length, 2);
  });

  it("bounds the shared results by bytes and drops the least recently used first", async () => {
    const big = Buffer.alloc(ring.GIT_RESULT_ENTRY_MAX_BYTES / 2, 0x20);
    const { calls, execFile } = scriptedGit(() => big);
    const cache = ring.createGitResultCache();
    const git = new GitHistory({ root: "/vault", execFile, resultCache: cache });
    const entries = Math.ceil(ring.GIT_RESULT_CACHE_MAX_BYTES / big.length) + 2;
    const heads = Array.from({ length: entries }, (_, index) => (index + 1).toString(16).padStart(40, "0"));
    for (const head of heads) await git.dayIndex({ head });
    assert.ok(cache.bytes <= ring.GIT_RESULT_CACHE_MAX_BYTES);
    await git.dayIndex({ head: heads.at(-1) });
    await git.dayIndex({ head: heads[0] });
    assert.equal(calls.length, entries + 1);
    const huge = scriptedGit(() => Buffer.alloc(ring.GIT_RESULT_ENTRY_MAX_BYTES + 1, 0x20));
    const reader = new GitHistory({ root: "/vault", execFile: huge.execFile, resultCache: cache });
    await reader.dayIndex({ head: SHA_C });
    await reader.dayIndex({ head: SHA_C });
    assert.equal(huge.calls.length, 2);
  });

  it("runs the command on the commit it resolved, never on a later HEAD", async () => {
    const { calls, execFile } = scriptedGit(args => args[0] === "rev-parse" ? Buffer.from(`${SHA_A}\n`) : Buffer.alloc(0));
    const git = new GitHistory({ root: "/vault", execFile, resultCache: ring.createGitResultCache() });
    await git.noteLog("notes/a.md", 10);
    await git.histories("notes");
    await git.markdownLog({});
    await git.dayIndex({});
    const logs = calls.filter(args => args[0] === "log");
    assert.equal(logs.length, 5);
    for (const args of logs) assert.ok(!args.includes("HEAD") && args.includes(SHA_A), args.join(" "));
  });

  it("a reader never inherits the in-flight read of a reader that was disposed", async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const first = scriptedGit(() => gate.then(() => rawLogOutput(SHA_B)));
    const second = scriptedGit(() => rawLogOutput(SHA_B));
    const cache = ring.createGitResultCache();
    const a = new GitHistory({ root: "/vault", execFile: first.execFile, resultCache: cache });
    const b = new GitHistory({ root: "/vault", execFile: second.execFile, resultCache: cache });
    const pending = a.changes(SHA_A, SHA_B).catch(error => error);
    await new Promise(resolve => setImmediate(resolve));
    const joined = b.changes(SHA_A, SHA_B);
    await new Promise(resolve => setImmediate(resolve));
    a.dispose();
    const result = await joined;
    release();
    assert.equal((await pending).code, "ORBIT_GIT_DISPOSED");
    assert.equal(result.length, 1);
    assert.equal(second.calls.length, 1);
  });
});

function fakeRepository(root) {
  const files = new Map();
  const counts = { reads: 0, stats: 0 };
  let clock = 1;
  const write = (file, content) => files.set(path.join(root, file), { content, mtimeMs: clock++ });
  const missing = () => Object.assign(new Error("missing"), { code: "ENOENT" });
  const fsLike = {
    promises: {
      async stat(file) {
        counts.stats++;
        if (file === path.join(root, ".git")) return { isDirectory: () => true, mtimeMs: 0, size: 0 };
        const entry = files.get(file);
        if (!entry) throw missing();
        return { isDirectory: () => false, mtimeMs: entry.mtimeMs, size: entry.content.length };
      },
      async readFile(file) {
        counts.reads++;
        const entry = files.get(file);
        if (!entry) throw missing();
        return entry.content;
      },
    },
  };
  write(".git/HEAD", "ref: refs/heads/main\n");
  write(".git/refs/heads/main", `${SHA_A}\n`);
  return { fs: fsLike, write, counts };
}

function fakeClock() {
  let now = 0, next = 1;
  const timers = new Map();
  const api = {
    setTimeout(fn, ms) { const id = next++; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimeout(id) { timers.delete(id); },
    now: () => now,
    pending: () => timers.size,
    async advance(ms) {
      const until = now + ms;
      for (;;) {
        await new Promise(resolve => setImmediate(resolve));
        const due = [...timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = until;
      await new Promise(resolve => setImmediate(resolve));
    },
  };
  return api;
}

function fakeBus() {
  const listeners = new Set(), published = [];
  return {
    published,
    publish(kind, detail) { published.push([kind, detail]); for (const listener of [...listeners]) if (listener.kind === kind) listener.fn(detail); },
    subscribe(kind, fn) { const entry = { kind, fn }; listeners.add(entry); return () => listeners.delete(entry); },
    size: () => listeners.size,
  };
}

describe("git-history HEAD watcher", () => {
  const history = require("../node/git-history.js");

  it("tells subscribers which commits HEAD moved between", async () => {
    const repo = fakeRepository("/vault"), clock = fakeClock(), moves = [];
    const stop = watchHead({ root: "/vault", fs: repo.fs, timers: clock, onChange: move => moves.push(move) });
    await clock.advance(10);
    repo.write(".git/refs/heads/main", `${SHA_B}\n`);
    await clock.advance(history.HEAD_POLL_ACTIVE_MS);
    stop();
    assert.deepEqual(moves.map(({ before, after, own }) => ({ before, after, own })), [{ before: SHA_A, after: SHA_B, own: false }]);
    assert.equal(clock.pending(), 0);
  });

  it("backs off while HEAD stays still and polls at the active period again after a move", async () => {
    const repo = fakeRepository("/vault"), clock = fakeClock();
    const stop = watchHead({ root: "/vault", fs: repo.fs, timers: clock, onChange: () => {} });
    await clock.advance(10);
    const readsDuring = async ms => { const before = repo.counts.reads; await clock.advance(ms); return repo.counts.reads - before; };
    const window = history.HEAD_POLL_IDLE_AFTER_MS;
    const active = await readsDuring(window);
    await clock.advance(history.HEAD_POLL_IDLE_MS * 4);
    const idle = await readsDuring(window);
    assert.ok(idle * 4 <= active, `idle reads ${idle}, active reads ${active}`);
    repo.write(".git/refs/heads/main", `${SHA_B}\n`);
    await clock.advance(history.HEAD_POLL_IDLE_MS);
    const resumed = await readsDuring(window);
    assert.ok(resumed * 5 >= active * 4, `reads after the move ${resumed}, active reads ${active}`);
    stop();
  });

  it("wakes at once when Orbit Sync announces git.head, and publishes nothing for a move Sync announced", async () => {
    const repo = fakeRepository("/vault"), clock = fakeClock(), bus = fakeBus(), moves = [];
    const stop = watchHead({ root: "/vault", fs: repo.fs, timers: clock, bus, onChange: move => moves.push(move) });
    await clock.advance(history.HEAD_POLL_IDLE_AFTER_MS + history.HEAD_POLL_IDLE_MS * 2);
    repo.write(".git/refs/heads/main", `${SHA_B}\n`);
    bus.publish("git.head", { before: SHA_A, after: SHA_B, own: true });
    await clock.advance(1);
    assert.equal(moves.length, 1);
    await clock.advance(history.HEAD_OUTSIDE_GRACE_MS * 2);
    assert.deepEqual(bus.published.map(([kind, detail]) => [kind, detail.own]), [["git.head", true]]);
    stop();
    assert.equal(bus.size(), 0);
  });

  it("publishes a move made by an outside tool as git.head once its grace period passes", async () => {
    const repo = fakeRepository("/vault"), clock = fakeClock(), bus = fakeBus();
    const stop = watchHead({ root: "/vault", fs: repo.fs, timers: clock, bus, onChange: () => {} });
    await clock.advance(10);
    repo.write(".git/refs/heads/main", `${SHA_C}\n`);
    await clock.advance(history.HEAD_POLL_ACTIVE_MS + history.HEAD_OUTSIDE_GRACE_MS);
    assert.deepEqual(bus.published, [["git.head", { before: SHA_A, after: SHA_C, own: false }]]);
    stop();
  });

  it("headSignature shares one read between concurrent callers and reuses a fresh one", async () => {
    const repo = fakeRepository("/sig-vault");
    let now = 0;
    const options = { fs: repo.fs, now: () => now };
    const [first, second] = await Promise.all([history.headSignature("/sig-vault", options), history.headSignature("/sig-vault", options)]);
    assert.equal(first, second);
    const reads = repo.counts.reads;
    now += history.HEAD_SIGNATURE_MAX_AGE_MS - 1;
    assert.equal(await history.headSignature("/sig-vault", options), first);
    assert.equal(repo.counts.reads, reads);
    repo.write(".git/refs/heads/main", `${SHA_B}\n`);
    now += 2;
    assert.notEqual(await history.headSignature("/sig-vault", options), first);
  });
});

describe("git-history Git binary", () => {
  const history = require("../node/git-history.js");

  function fakeFiles(executables, link) {
    const counts = { calls: 0 };
    return {
      counts,
      files: {
        constants: { X_OK: 1 },
        accessSync(file) { counts.calls++; if (!executables.includes(file)) throw Object.assign(new Error("no"), { code: "ENOENT" }); },
        readlinkSync(file) { counts.calls++; if (file !== "/var/db/xcode_select_link" || !link) throw Object.assign(new Error("no"), { code: "EINVAL" }); return link; },
      },
    };
  }

  it("on macOS a bare git that PATH resolves to the /usr/bin/git shim runs the active developer folder's git, resolved once", () => {
    const real = "/Library/Developer/CommandLineTools/usr/bin/git";
    const { files, counts } = fakeFiles(["/usr/bin/git", real], "/Library/Developer/CommandLineTools");
    const memo = new Map();
    const options = { platform: "darwin", env: { PATH: "/usr/bin:/bin" }, files, memo };
    assert.equal(history.resolveGitShim("git", options), real);
    const calls = counts.calls;
    assert.equal(history.resolveGitShim("git", options), real);
    assert.equal(history.resolveGitShim("/usr/bin/git", options), real);
    assert.equal(counts.calls, calls);
  });

  it("keeps git as given when PATH finds another Git first, off macOS, or when no developer folder has one", () => {
    const real = "/Library/Developer/CommandLineTools/usr/bin/git";
    const brew = fakeFiles(["/opt/homebrew/bin/git", "/usr/bin/git", real], "/Library/Developer/CommandLineTools");
    assert.equal(history.resolveGitShim("git", { platform: "darwin", env: { PATH: "/opt/homebrew/bin:/usr/bin" }, files: brew.files, memo: new Map() }), "git");
    assert.equal(history.resolveGitShim("git", { platform: "linux", env: { PATH: "/usr/bin" }, files: brew.files, memo: new Map() }), "git");
    const none = fakeFiles(["/usr/bin/git"], null);
    assert.equal(history.resolveGitShim("git", { platform: "darwin", env: { PATH: "/usr/bin" }, files: none.files, memo: new Map() }), "git");
    const developer = fakeFiles(["/usr/bin/git", "/Applications/Xcode.app/Contents/Developer/usr/bin/git"], null);
    assert.equal(history.resolveGitShim("git", { platform: "darwin", env: { PATH: "/usr/bin", DEVELOPER_DIR: "/Applications/Xcode.app/Contents/Developer" }, files: developer.files, memo: new Map() }),
      "/Applications/Xcode.app/Contents/Developer/usr/bin/git");
  });

  it("gitBinary reads obsidian-git's setting once per app until its memo expires", async () => {
    let reads = 0, now = 0;
    const app = { vault: { configDir: ".obsidian", adapter: { read: async () => { reads++; return JSON.stringify({ gitPath: "" }); } } } };
    const options = { now: () => now, resolve: value => value };
    assert.equal(await history.gitBinary(app, options), "git");
    assert.equal(await history.gitBinary(app, options), "git");
    assert.equal(reads, 1);
    now += history.GIT_BINARY_MEMO_MS + 1;
    await history.gitBinary(app, options);
    assert.equal(reads, 2);
  });
});

describe("git-ignores", () => {
  it("asks the resolved Git without the inherited GIT_DIR and maps exit codes to true, false and null", async () => {
    const { gitIgnores } = require("../node/git-ignores.js");
    const seen = [];
    const run = code => (binary, args, options, callback) => { seen.push({ binary, args, options }); queueMicrotask(() => callback(code ? Object.assign(new Error("x"), { code }) : null)); };
    const previous = process.env.GIT_DIR;
    process.env.GIT_DIR = "/elsewhere/.git";
    try {
      assert.equal(await gitIgnores("/vault", ["a.pack"], { execFile: run(0), binary: "git" }), true);
      assert.equal(await gitIgnores("/vault", ["a.pack"], { execFile: run(1), binary: "git" }), false);
      assert.equal(await gitIgnores("/vault", ["a.pack"], { execFile: run(128), binary: "git" }), null);
    } finally { if (previous === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = previous; }
    assert.equal(seen[0].options.env.GIT_DIR, undefined);
    assert.deepEqual(seen[0].args, ["-C", "/vault", "check-ignore", "--no-index", "-q", "--", "a.pack"]);
    assert.equal(await gitIgnores("", ["a"], { execFile: run(0) }), null);
  });
});

describe("git-history parsers", () => {
  it("a path named ORBIT-COMMIT is a path, never a commit header", async () => {
    const { execFileSync } = await import("node:child_process");
    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-git-marker-"));
    const git = (...args) => execFileSync("git", ["-C", tmp, "-c", "user.name=Alice", "-c", "user.email=1+alice@users.noreply.github.com", ...args], { encoding: "utf8" }).trim();
    try {
      git("init", "-b", "main");
      git("commit", "--allow-empty", "-m", "root");
      await mkdir(path.join(tmp, "n"), { recursive: true });
      await writeFile(path.join(tmp, "n", "ORBIT-COMMIT"), "x\n");
      await writeFile(path.join(tmp, "n", "b.txt"), "y\n");
      git("add", ".");
      git("commit", "-m", "one");
      await writeFile(path.join(tmp, "ORBIT-COMMIT"), "z\n");
      git("add", ".");
      git("commit", "-m", "two");
      const reader = new GitHistory({ root: tmp, resultCache: require("../node/git-history.js").createGitResultCache() });
      const added = await reader.addedFiles({});
      assert.deepEqual(added.map(commit => commit.paths), [["ORBIT-COMMIT"], ["n/ORBIT-COMMIT", "n/b.txt"]]);
      const history = await reader.folderHistory("n");
      assert.deepEqual([...history.keys()].sort(), ["n/ORBIT-COMMIT", "n/b.txt"]);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("git-history moves index", () => {
  const history = require("../node/git-history.js");
  const blob = n => n.toString(16).padStart(40, "b");
  const commit = (n, at, changes) => ({ sha: n.toString(16).padStart(40, "c"), email: "1+alice@users.noreply.github.com", login: "alice", at, changes });
  const commits = [
    commit(1, 1000, [{ status: "A", path: "a.md", oldPath: "", oldBlob: "", newBlob: blob(1) }]),
    commit(2, 2000, [{ status: "R", path: "b.md", oldPath: "a.md", oldBlob: blob(1), newBlob: blob(1) }]),
    commit(3, 3000, [{ status: "D", path: "", oldPath: "b.md", oldBlob: blob(1), newBlob: "" }]),
    commit(4, 4000, [{ status: "A", path: "c/b.md", oldPath: "", oldBlob: "", newBlob: blob(1) }]),
    commit(5, 5000, [{ status: "A", path: "d.md", oldPath: "", oldBlob: "", newBlob: blob(2) }]),
  ];

  it("trackMoves continued from its state finds the moves of one pass over the whole history", () => {
    const whole = history.movesOf(commits);
    assert.equal(whole.length, 2);
    for (let split = 0; split <= commits.length; split++) {
      const first = history.trackMoves(commits.slice(0, split));
      const second = history.trackMoves(commits.slice(split), JSON.parse(JSON.stringify(first.state)));
      assert.deepEqual([...first.moves, ...second.moves], whole, `split at ${split}`);
    }
  });

  it("a page that appears at a path is a step from nowhere, a page that is put back with the same bytes a step from its own path", () => {
    const named = (n, status, file, content) => commit(n, n * 1000, [status === "A" ? { status, path: file, oldPath: "", oldBlob: "", newBlob: blob(content) } : { status, path: "", oldPath: file, oldBlob: blob(content), newBlob: "" }]);
    const pages = [named(11, "A", "x.md", 5), named(12, "D", "x.md", 5), named(13, "A", "x.md", 5), named(14, "D", "x.md", 5), named(15, "A", "x.md", 6), named(16, "A", "y.md", 5)];
    const at = sha => pages.findIndex(page => page.sha === sha);
    const told = history.trackMoves(pages).steps.map(({ sha, from, to, inferred, reused, left }) => [at(sha), from, to, ...(inferred ? ["cut", left.index, at(left.sha)] : []), ...(reused ? ["reused"] : [])]);
    assert.deepEqual(told, [[0, "", "x.md"], [2, "x.md", "x.md", "cut", 1, 1], [4, "", "x.md", "reused"], [5, "x.md", "y.md", "cut", 3, 3]]);
    assert.deepEqual(history.movesOf(pages).map(m => [m.from, m.to]), [["x.md", "y.md"]], "only the last one is a move");
    for (let split = 0; split <= pages.length; split++) {
      const first = history.trackMoves(pages.slice(0, split)), second = history.trackMoves(pages.slice(split), JSON.parse(JSON.stringify(first.state)));
      assert.deepEqual([...first.steps, ...second.steps], history.trackMoves(pages).steps, `split at ${split}`);
    }
  });
});

describe("git-history note log", () => {
  for (const [current, edited] of [["main", 60], ["offline", 60], ["main", 15]]) it(`an offline edit under the old name made ${edited > 30 ? "after" : "before"} a rename survives the merge into ${current}`, async t => {
    const { execFileSync } = await import("node:child_process");
    const root = await mkdtemp(path.join(os.tmpdir(), "orbit-note-merge-"));
    const reader = new GitHistory({ root, shareCache: false });
    t.after(async () => { reader.dispose(); await rm(root, { recursive: true, force: true }); });
    let minute = 0, login = "alice";
    const git = (...args) => {
      const at = new Date(Date.UTC(2026, 10, 1, 8, minute)).toISOString();
      return execFileSync("git", ["-C", root, "-c", "user.name=" + login, "-c", "user.email=1+" + login + "@users.noreply.github.com", "-c", "commit.gpgsign=false", ...args],
        { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } }).trim();
    };
    const old = "Old.md", file = "New.md", text = "A line that will stay.\n".repeat(30);
    git("init", "-q", "-b", "main");
    await writeFile(path.join(root, old), text);
    git("add", old); git("commit", "-qm", "create");
    const base = git("rev-parse", "HEAD");
    git("branch", "offline");
    minute = 30;
    git("mv", old, file); git("commit", "-qm", "rename");
    const rename = git("rev-parse", "HEAD");
    git("checkout", "-q", "offline");
    minute = edited; login = "bob";
    await writeFile(path.join(root, old), text + "Offline line.\n");
    git("commit", "-qam", "offline edit");
    const edit = git("rev-parse", "HEAD");
    git("checkout", "-q", current);
    minute = 120; login = "alice";
    git("merge", "-q", "--no-ff", "-m", "sync", current === "main" ? "offline" : "main");
    const merged = git("rev-parse", "HEAD");
    assert.ok(git("show", "HEAD:" + file).endsWith("Offline line."));
    await writeFile(path.join(root, old), "A different page.\n");
    git("add", old); git("commit", "-qm", "reuse old name");
    const list = await reader.noteLog(file, 10);
    assert.deepEqual(list.map(c => c.sha), edited > 30 ? [base, rename, edit] : [base, edit, rename]);
    const bob = list.find(c => c.sha === edit);
    assert.deepEqual([bob.login, bob.paths[0].path, bob.parents[0], bob.message.trim()], ["bob", old, base, "offline edit"]);
    assert.equal(list.find(c => c.sha === rename).paths[0].oldPath, old);
    assert.deepEqual((await reader.noteLog(file, 2)).map(c => c.sha), list.slice(-2).map(c => c.sha));
    const { readHistory, readChange } = require("../collab/changes.js");
    const seen = { head: rename, actor: "alice", path: file, at: Date.UTC(2026, 10, 2) };
    const found = await readHistory({}, file, { git: reader, look: seen });
    assert.deepEqual(found.changes.filter(c => c.afterLook).map(c => c.editor), ["bob"]);
    assert.ok((await readChange(null, found.changes.find(c => c.head === edit), { git: reader })).after.endsWith("Offline line.\n"));
    assert.equal((await reader.noteLog(file, 10, { rev: merged })).length, 3);
    const timeline = await reader.fileLog(file, 10);
    assert.deepEqual(timeline.map(c => c.sha), list.map(c => c.sha).reverse());
    const row = timeline.find(c => c.sha === edit);
    assert.deepEqual(row && [row.path, row.login, row.subject, row.added, row.removed], [old, "bob", "offline edit", 1, 0]);
    const moved = timeline.find(c => c.sha === rename);
    assert.deepEqual(moved && [moved.oldPath, moved.path, moved.added, moved.removed], [old, file, 0, 0]);
  });

  it("the shared lineage follows renames with literal path logs, even without a separate moves index", async () => {
    const childProcess = await import("node:child_process");
    const history = require("../node/git-history.js");
    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-git-notelog-"));
    const git = (...args) => childProcess.execFileSync("git", ["-C", tmp, "-c", "user.name=Alice", "-c", "user.email=1+alice@users.noreply.github.com", ...args], { encoding: "utf8" }).trim();
    try {
      git("init", "-b", "main");
      await writeFile(path.join(tmp, "a.md"), "# Plan\n\nOne line of text that stays the same.\n");
      await writeFile(path.join(tmp, "b[12].md"), "An unrelated page used this name.\n");
      git("add", ".");
      git("commit", "-m", "create");
      const initial = git("rev-parse", "HEAD");
      git("rm", "-q", "b[12].md");
      git("commit", "-m", "delete the previous occupant");
      const beforeRename = git("rev-parse", "HEAD");
      git("mv", "a.md", "b[12].md");
      git("commit", "-m", "rename");
      const renameSha = git("rev-parse", "HEAD");
      await writeFile(path.join(tmp, "b[12].md"), "# Plan\n\nOne line of text that stays the same.\nAnd one more.\n");
      git("commit", "-am", "edit");
      await writeFile(path.join(tmp, "b1.md"), "A different note.\n");
      git("add", "."); git("commit", "-m", "unrelated note");
      const argsSeen = [];
      const execFile = (binary, argv, options, callback) => { argsSeen.push(argv); return childProcess.execFile(binary, argv, options, callback); };
      const reader = new GitHistory({ root: tmp, execFile, resultCache: history.createGitResultCache() });
      const head = git("rev-parse", "HEAD~1");
      const expected = [[initial, "A", "a.md", ""], [renameSha, "R", "b[12].md", "a.md"], [head, "M", "b[12].md", "b[12].md"]];
      const shape = commits => commits.map(({ sha, paths: [entry] }) => [sha, entry.status, entry.path, entry.oldPath]);
      const { createGitLineage } = require("../node/git-lineage.js");
      const lineage = createGitLineage(reader);
      const [direct] = await lineage.noteLog("b[12].md", head, 10);
      assert.deepEqual(shape(direct), expected);
      const versions = await lineage.lineage("b[12].md", head);
      assert.deepEqual(versions.map(v => v.sha), expected.map(row => row[0]));
      assert.equal(versions[0].blob, git("rev-parse", initial + ":a.md"));
      assert.deepEqual(shape(await reader.noteLog("b[12].md", 10)), expected);
      assert.deepEqual(shape(await reader.noteLog("b[12].md", 2)), expected.slice(1));
      assert.deepEqual((await reader.fileLog("b[12].md")).map(c => c.sha), [head, renameSha, initial]);
      assert.ok(argsSeen.every(argv => !argv.includes("--follow")));
      assert.ok(argsSeen.some(argv => argv.at(-1) === ":(literal)a.md" && argv.includes(beforeRename)));
      reader.dispose();
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("git-history streams end", () => {
  const { EventEmitter } = require("node:events");
  function fakeSpawn(chunks) {
    const children = [];
    const spawn = () => {
      const child = new EventEmitter();
      child.stdout = Object.assign(new EventEmitter(), { pause() {}, resume() {} });
      child.stderr = new EventEmitter();
      child.stdin = Object.assign(new EventEmitter(), { end() {} });
      child.killed = false;
      child.kill = () => { child.killed = true; queueMicrotask(() => child.emit("close", null, "SIGTERM")); };
      children.push(child);
      queueMicrotask(() => { for (const chunk of chunks) child.stdout.emit("data", Buffer.from(chunk)); });
      return child;
    };
    return { spawn, children };
  }
  const patchOutput = `\0ORBIT//COMMIT\0${"a".repeat(40)}\x001+alice@users.noreply.github.com\x001700000000\0message\0\ndiff --git a/n.md b/n.md\n@@ -1 +1 @@\n-x\n+y\n`;

  it("patchLog rejects with ORBIT_GIT_DISPOSED when its reader is disposed while the consumer has not settled", async () => {
    const { spawn, children } = fakeSpawn([patchOutput]);
    const git = new GitHistory({ root: "/vault", spawn });
    let reached;
    const consumed = new Promise(resolve => { reached = resolve; });
    const pending = git.patchLog({ head: "a".repeat(40) }, () => { reached(); return new Promise(() => {}); }).then(() => null, error => error);
    await new Promise(resolve => setImmediate(resolve));
    children[0].emit("close", 0, null);
    await consumed;
    git.dispose();
    assert.equal((await pending)?.code, "ORBIT_GIT_DISPOSED");
  });

  it("patchLog, fileEvents and blobs stop their Git process and reject when their signal aborts", async () => {
    for (const start of [
      (git, signal) => git.patchLog({ head: "a".repeat(40), signal }, () => {}),
      (git, signal) => git.fileEvents({ head: "a".repeat(40), signal }),
      (git, signal) => git.blobs(["b".repeat(40)], { signal }),
    ]) {
      const { spawn, children } = fakeSpawn([]);
      const git = new GitHistory({ root: "/vault", spawn });
      const controller = new AbortController();
      const pending = start(git, controller.signal).then(() => null, error => error);
      await new Promise(resolve => setImmediate(resolve));
      controller.abort();
      assert.equal((await pending)?.code, "ORBIT_GIT_ABORTED");
      assert.equal(children[0].killed, true);
      const early = new AbortController();
      early.abort();
      assert.equal((await start(git, early.signal).then(() => null, error => error))?.code, "ORBIT_GIT_ABORTED");
      assert.equal(children.length, 1);
    }
  });

  it("run passes its signal to the Git process and rejects with ORBIT_GIT_ABORTED", async () => {
    const seen = [];
    const execFile = (_bin, _argv, options, callback) => { seen.push(options.signal); options.signal?.addEventListener("abort", () => callback(Object.assign(new Error("aborted"), { name: "AbortError", code: "ABORT_ERR" }), Buffer.alloc(0), Buffer.alloc(0))); return { kill() {} }; };
    const git = new GitHistory({ root: "/vault", execFile });
    const controller = new AbortController();
    const pending = git.run(["log"], { signal: controller.signal }).then(() => null, error => error);
    controller.abort();
    assert.equal((await pending)?.code, "ORBIT_GIT_ABORTED");
    assert.equal(seen[0], controller.signal);
  });
});

describe("git-history HEAD watcher and the change bus registry", () => {
  it("finds the change bus on the app under the contract key once a plugin has created it, without creating one", async () => {
    const history = require("../node/git-history.js");
    const repo = fakeRepository("/vault"), clock = fakeClock(), bus = fakeBus(), app = {};
    const stop = watchHead({ root: "/vault", fs: repo.fs, timers: clock, app, onChange: () => {} });
    await clock.advance(10);
    assert.equal(Object.getOwnPropertySymbols(app).length, 0);
    app[Symbol.for("orbit.changes.v1")] = bus;
    await clock.advance(history.HEAD_POLL_ACTIVE_MS);
    assert.equal(bus.size(), 1);
    repo.write(".git/refs/heads/main", `${SHA_C}\n`);
    await clock.advance(history.HEAD_POLL_ACTIVE_MS + history.HEAD_OUTSIDE_GRACE_MS);
    assert.deepEqual(bus.published.map(([kind, detail]) => [kind, detail.after]), [["git.head", SHA_C]]);
    stop();
    assert.equal(bus.size(), 0);
  });
});

describe("git-history blob heads", () => {
  it("blobs reads a path in a commit's first parent as <sha>^:<path>, so a deleted note's last text takes one cat-file; a root commit's parent is missing", async () => {
    const { execFileSync } = await import("node:child_process");
    const history = require("../node/git-history.js");
    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-git-blob-parent-"));
    const git = (...args) => execFileSync("git", ["-C", tmp, "-c", "user.name=Alice", "-c", "user.email=1+alice@users.noreply.github.com", ...args], { encoding: "utf8" }).trim();
    try {
      git("init", "-b", "main");
      await writeFile(path.join(tmp, "gone.md"), "last words\n");
      git("add", ".");
      git("commit", "-m", "add");
      const root = git("rev-parse", "HEAD");
      git("rm", "-q", "gone.md");
      git("commit", "-m", "delete");
      const deletion = git("rev-parse", "HEAD");
      const reader = new GitHistory({ root: tmp, resultCache: history.createGitResultCache() });
      const read = await reader.blobs([`${deletion}^:gone.md`, `${root}^:gone.md`]);
      assert.deepEqual(read.get(`${deletion}^:gone.md`), { text: "last words\n" });
      assert.deepEqual(read.get(`${root}^:gone.md`), { missing: true });
      await assert.rejects(reader.blobs([`${deletion}^^:gone.md`]), /Invalid Git revision/);
      await assert.rejects(reader.blobs([`${deletion}~1:gone.md`]), /Invalid Git revision/);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("blobs with maxBytes keeps only each blob's first bytes and marks it truncated, also for blobs above maxBlob", async () => {
    const { execFileSync } = await import("node:child_process");
    const history = require("../node/git-history.js");
    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-git-blob-head-"));
    const git = (...args) => execFileSync("git", ["-C", tmp, "-c", "user.name=Alice", "-c", "user.email=1+alice@users.noreply.github.com", ...args], { encoding: "utf8" }).trim();
    try {
      git("init", "-b", "main");
      await writeFile(path.join(tmp, "big.md"), `---\norbit_document_id: x\n---\n${"y".repeat(5000)}\n`);
      await writeFile(path.join(tmp, "small.md"), "tiny\n");
      git("add", ".");
      git("commit", "-m", "one");
      const head = git("rev-parse", "HEAD");
      const reader = new GitHistory({ root: tmp, maxBlob: 1000, resultCache: history.createGitResultCache() });
      const heads = await reader.blobs([`${head}:big.md`, `${head}:small.md`], { maxBytes: 32 });
      assert.deepEqual(heads.get(`${head}:big.md`), { text: "---\norbit_document_id: x\n---\nyyy", truncated: true, size: 5030 });
      assert.deepEqual(heads.get(`${head}:small.md`), { text: "tiny\n" });
      const whole = await reader.blobs([`${head}:big.md`]);
      assert.deepEqual(whole.get(`${head}:big.md`), { tooLarge: true, size: 5030 });
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
