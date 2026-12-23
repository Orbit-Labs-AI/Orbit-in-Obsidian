"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { execFile } = require("node:child_process");
const { createSandbox } = require("../../orbit-collab-core/test/load.cjs");
const { createGit, MUTATING_TIMEOUT_MS, ENDING_GRACE_MS } = require("../src/git");
const { environmentWithoutGit } = require("../../orbit-testkit/quiet-git.cjs");
const { fakeClock, scratchRepos, engineFor, settle } = require("./engine-helpers.cjs");

const POLL_MS = 10, PATIENCE_MS = 20000, WRITES = ["merge", "--ff-only", "abc"];
const posix = { skip: process.platform === "win32" ? "the stand-ins are shell scripts" : false };
const pause = ms => new Promise(done => setTimeout(done, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function until(what, check) {
  for (let waited = 0; waited < PATIENCE_MS; waited += POLL_MS) { if (check()) return; await pause(POLL_MS); }
  assert.fail(`never happened: ${what}`);
}
async function outcome(promise) {
  let timer = null;
  const late = new Promise(done => { timer = setTimeout(done, PATIENCE_MS, "still pending"); });
  try { return await Promise.race([promise.then(value => value, error => error), late]); } finally { clearTimeout(timer); }
}

function standIn(t, { git, helper }) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-git-ending-"));
  const script = (name, lines) => { fs.writeFileSync(path.join(folder, name), `#!/bin/sh\ncd "$(dirname "$0")"\necho $$ > ${name}.pid.new && mv ${name}.pid.new ${name}.pid\n${lines.join("\n")}\n`, { mode: 0o755 }); return path.join(folder, name); };
  const pid = name => { try { return Number(fs.readFileSync(path.join(folder, `${name}.pid`), "utf8")); } catch { return 0; } };
  if (helper) script("helper", helper);
  const binary = script("git", git), clock = fakeClock();
  t.after(() => {
    for (const name of ["git", "helper"]) if (pid(name) && alive(pid(name))) process.kill(pid(name), "SIGKILL");
    fs.rmSync(folder, { recursive: true, force: true });
  });
  return { clock, pid, seen: name => fs.existsSync(path.join(folder, name)), git: createGit({ execFile, cwd: folder, binary, env: environmentWithoutGit(), clock }) };
}

test("a Git command that waits for a program behind a hidden window ends at its deadline, and the program ends with it", posix, async t => {
  const s = standIn(t, { git: ["./helper > /dev/null &", "wait"], helper: ["exec sleep 600"] });
  const running = s.git.run(["fetch", "origin"], { timeout: 60000 });
  running.catch(() => {});
  await until("the program runs", () => s.pid("helper"));
  await s.clock.advance(60000);
  const result = await outcome(running);
  assert.equal(result.code, "TIMEOUT");
  assert.match(result.message, /Git timed out: git fetch/);
  await until("the program has ended", () => !alive(s.pid("helper")));
  assert.equal(s.clock.pending(), 0, "no timer is left behind");
});

test("a program that ignores the request to end is stopped by force, and holds the command no longer than that", posix, async t => {
  const s = standIn(t, { git: ["./helper > /dev/null &", "wait"], helper: ["trap 'echo > asked' TERM", "while :; do sleep 0.05; done"] });
  const running = s.git.run(["fetch", "origin"], { timeout: 60000 });
  running.catch(() => {});
  await until("the program runs", () => s.pid("helper"));
  await s.clock.advance(60000);
  await until("the program was asked to end", () => s.seen("asked"));
  assert.ok(alive(s.pid("helper")));
  await s.clock.advance(ENDING_GRACE_MS);
  assert.equal((await outcome(running)).code, "TIMEOUT");
  await until("the program has ended", () => !alive(s.pid("helper")));
  assert.equal(s.clock.pending(), 0);
});

test("a stopped command is over only when Git itself has ended, so the next command never runs beside it", posix, async t => {
  const s = standIn(t, { git: ["trap 'echo > asked' TERM", "while :; do sleep 0.05; done"] });
  const running = s.git.run(WRITES);
  let over = false;
  running.catch(() => {}).then(() => { over = true; });
  await until("Git runs", () => s.pid("git"));
  await s.clock.advance(MUTATING_TIMEOUT_MS);
  await until("Git was asked to end", () => s.seen("asked"));
  await pause(100);
  assert.equal(over, false, "Git still runs, so the command is not over");
  await s.clock.advance(ENDING_GRACE_MS);
  assert.equal((await outcome(running)).code, "TIMEOUT");
  assert.equal(alive(s.pid("git")), false);
});

test("Git that has ended while a program it started still holds the error output gives its own result", posix, async t => {
  const s = standIn(t, { git: ["./helper > /dev/null &", "echo done"], helper: ["exec sleep 600"] });
  const running = s.git.text(["fetch", "origin"], { timeout: 60000 });
  running.catch(() => {});
  await until("the program runs and Git has ended", () => s.pid("helper") && !alive(s.pid("git")));
  await s.clock.advance(60000);
  await settle();
  await s.clock.advance(ENDING_GRACE_MS);
  assert.equal(await outcome(running), "done\n");
});

test("an output that may be incomplete, because a program still holds it, is never taken for an answer", posix, async t => {
  const s = standIn(t, { git: ["./helper &", "echo one of several lines"], helper: ["exec sleep 600"] });
  const running = s.git.text(["ls-tree", "HEAD"]);
  running.catch(() => {});
  await until("the program runs and Git has ended", () => s.pid("helper") && !alive(s.pid("git")));
  await s.clock.advance(60000);
  await settle();
  await s.clock.advance(ENDING_GRACE_MS);
  assert.equal((await outcome(running)).code, "TIMEOUT");
});

test("a command that is asked to stop ends as at its deadline: with the program it started, and what it had put out by then is no answer", posix, async t => {
  for (const [git, waits] of [[["./helper > /dev/null &", "wait"], true], [["./helper &", "echo one of several lines"], false]]) {
    const s = standIn(t, { git, helper: ["exec sleep 600"] }), stop = new AbortController();
    const running = s.git.text(["fetch", "origin"], { signal: stop.signal });
    running.catch(() => {});
    await until("the program runs", () => s.pid("helper") && alive(s.pid("git")) === waits);
    stop.abort();
    if (!waits) { await settle(); await s.clock.advance(ENDING_GRACE_MS); }
    assert.equal((await outcome(running)).code, "STOPPED");
    if (waits) await until("the program has ended", () => !alive(s.pid("helper")));
    assert.equal(s.clock.pending(), 0);
  }
});

test("on Windows a stopped command ends with everything it started, and the exit code that leaves is no answer", async () => {
  const windows = Object.create(process, { platform: { value: "win32" } });
  const { createGit: createWindowsGit } = createSandbox({}, { globals: { process: windows } }).source("orbit-sync/src/git.js");
  const clock = fakeClock(), calls = [];
  const git = createWindowsGit({
    cwd: "C:\\vault", binary: "git", clock,
    execFile: (file, args, options, callback) => {
      const child = Object.assign(new EventEmitter(), { pid: 4711, exitCode: null, signalCode: null, stdin: { on() {}, end() {} }, kill: () => { calls.push("kill"); return true; } });
      if (file === "git") { calls.push(args.at(-1)); child.finish = callback; git.child = child; return child; }
      calls.push([file, ...args].join(" "));
      setImmediate(() => {
        callback(null, "SUCCESS: The process with PID 4711 has been terminated.\r\n", "");
        git.child.finish(Object.assign(new Error("Command failed"), { code: 1 }), Buffer.from("tree-id"), Buffer.alloc(0));
      });
      return child;
    },
  });
  const running = git.run(["merge-tree", "--write-tree"], { ok: [0, 1] });
  running.catch(() => {});
  await clock.advance(60000);
  const result = await outcome(running);
  assert.equal(result.code, "TIMEOUT");
  assert.deepEqual(calls, ["--write-tree", "taskkill /PID 4711 /T /F"]);
  assert.equal(clock.pending(), 0);
});

test("a fetch whose credential helper waits for a hidden window leaves the device offline, and the vault is free for the next cycle", posix, async t => {
  const s = scratchRepos("orbit-git-ending-");
  const server = http.createServer((request, response) => { response.writeHead(401, { "WWW-Authenticate": 'Basic realm="team"' }); response.end(); });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const helper = path.join(s.root, "helper"), pidFile = path.join(s.root, "helper.pid");
  const helperPid = () => { try { return Number(fs.readFileSync(pidFile, "utf8")); } catch { return 0; } };
  t.after(() => { if (helperPid() && alive(helperPid())) process.kill(helperPid(), "SIGKILL"); server.close(); server.closeAllConnections(); s.cleanup(); });
  fs.writeFileSync(helper, `#!/bin/sh\necho $$ > "${pidFile}.new" && mv "${pidFile}.new" "${pidFile}"\nexec sleep 600\n`, { mode: 0o755 });
  s.git(s.bob, "config", "remote.origin.url", `http://127.0.0.1:${server.address().port}/team.git`);
  s.git(s.bob, "config", "credential.helper", helper);
  const clock = fakeClock(Date.now());
  const bob = engineFor(s, s.bob, { clock, git: createGit({ execFile, cwd: s.bob, binary: "git", env: s.env, clock }) });
  const cycle = bob.cycle("timer");
  await until("the helper waits", helperPid);
  await clock.advance(120000);
  assert.notEqual(await outcome(cycle), "still pending");
  assert.equal(bob.status().state, "offline");
  assert.equal(bob.busy(), false, "nobody holds the vault");
  await until("the helper has ended", () => !alive(helperPid()));
});
