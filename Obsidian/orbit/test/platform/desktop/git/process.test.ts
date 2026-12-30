import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { lab } from "./lab.ts";
import { GitError, failure, GitProcess } from "../../../../src/platform/desktop/git/process.ts";

test("errors are actionable without echoing Git output, arguments or local filenames", () => {
  for (const [message, kind] of [
    ["fatal: not a git repository", "not-repository"],
    ["fatal: loose object abcd is corrupt", "damaged"],
    ["fatal: unable to read " + "a".repeat(40), "damaged"],
    ["error: inflate: invalid block type", "damaged"],
    ["fatal: TLS connect error: error:00000000", "offline"],
    ["fatal: unable to access 'remote': Could not resolve host: git.invalid", "offline"],
    ["fatal: HTTP/2 stream 0 was not closed cleanly: INTERNAL_ERROR", "offline"],
    ["error: RPC failed; curl 16 Error in the HTTP2 framing layer\nfatal: expected flush after ref listing", "offline"],
    ["error: RPC failed; HTTP 502 curl 22 The requested URL returned error: 502", "offline"],
    ["error: RPC failed; curl 28 Operation too slow", "offline"],
    ["error: RPC failed; HTTP 429 curl 22 The requested URL returned error: 429", "offline"],
    ["error: RPC failed; HTTP 413 curl 22 The requested URL returned error: 413", "failed"],
    ["remote: error: GH006: Protected branch update failed\nerror: RPC failed; curl 92 HTTP/2 stream 0", "hook-refused"],
    ["error: unable to create file notes/connection refused.md: No space left on device", "no-space"],
    ["fatal: Authentication failed for 'https://example.invalid'", "authentication"],
    ["git@example.invalid: Permission denied (publickey).", "authentication"],
    [" ! [rejected] refs/heads/main (non-fast-forward)", "rejected"],
    ["fatal: The requested URL returned error: 403", "authentication"],
    ["remote: Permission to example/repository denied to member", "forbidden"],
    ["fatal: The requested URL returned error: 503", "offline"],
    ["remote: Repository not found.", "authentication"],
    ["ssh: connect to host example.invalid port 22: Operation timed out", "offline"],
    ["fatal: early EOF", "offline"],
    ["fatal: SSL_ERROR_SYSCALL", "offline"],
    ["fatal: detected dubious ownership in repository at 'path'", "ownership"],
    ["error: file write error: No space left on device", "no-space"],
    ["fatal: Unable to create '/repo/HEAD.lock': File exists.", "locked"],
    ["fatal: cannot open 'Permission denied (publickey)': No such file or directory", "failed"],
  ] as const) {
    const err = failure(message + "\nprivate-string");
    assert.ok(err instanceof GitError);
    assert.equal(err.kind, kind);
    assert.doesNotMatch(String(err) + JSON.stringify(err), /private-string/);
  }
});

test("a fetch reporting an existing destination ref means a lock only for the requested tracking ref", () => {
  const ref = "refs/remotes/orbit/0123456789abcdef";
  const message = "error: fetching ref " + ref + " failed: reference already exists";
  const args = ["fetch", "orbit", "+refs/heads/main:" + ref];
  const locked = failure(message, args, 1);
  assert.equal(locked.kind, "locked");
  assert.ok(!locked.message.includes(ref));
  assert.equal(failure(message, ["fetch", "orbit", "+refs/heads/main:refs/remotes/orbit/other"], 1).kind, "failed");
  assert.equal(failure("remote: " + message, args, 1).kind, "failed");
});

test("missing Git, a deadline, too much output and early stdin close are different failures", async t => {
  const { root } = await lab(t);
  const missing = new GitProcess(root, { binary: root + "/missing" });
  await assert.rejects(missing.read(["version"]), { kind: "no-git" });
  const processGit = new GitProcess(root, { binary: process.execPath, prefix: [] });
  t.after(() => processGit.dispose());
  await assert.rejects(processGit.read(["-e", "setInterval(()=>{},1000)"], { timeout: 50 }), { kind: "timeout" });
  await assert.rejects(processGit.read(["-e", "console.log('a'.repeat(1000))"], { limit: 50 }), { kind: "output-limit" });
  await assert.rejects(processGit.read(["-e", "process.exit(2)"], { input: Buffer.alloc(10_000_000) }), { kind: "failed" });
});

test("abort and disposal end the whole process group before releasing a slot; a queued request can be stopped", { tags: ["git.own-repository"], skip: process.platform === "win32" }, async t => {
  const { root } = await lab(t);
  const runner = new GitProcess(root, { binary: process.execPath, prefix: [], concurrency: 1 });
  t.after(() => runner.dispose());
  const controller = new AbortController();
  const script = "const child=require('child_process').spawn(process.execPath,['-e','process.on(\"SIGTERM\",()=>{});setInterval(()=>{},1000)'],{stdio:'ignore'});console.log(child.pid);setInterval(()=>{},1000)";
  const stream = runner.stream(["-e", script], { signal: controller.signal });
  const pid = Number((await stream.next()).value);
  assert.ok(pid > 0);
  const queued = new AbortController();
  const next = runner.read(["-e", "process.exit(0)"], { signal: queued.signal });
  queued.abort();
  await assert.rejects(next, { kind: "cancelled" });
  assert.equal(runner.stats.starts, 1);
  controller.abort();
  await assert.rejects(stream.next(), { kind: "cancelled" });
  let reaped = false;
  for (const ms of [5, 10, 20, 40, 80, 160, 320, 640, 0]) {
    try { process.kill(pid, 0); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") { reaped = true; break; }
      throw error;
    }
    if (ms) await new Promise(resolve => setTimeout(resolve, ms));
  }
  assert.ok(reaped, "descendant PID still answers probe after its group was drained");
  const hanging = runner.stream(["-e", "console.log(1);setInterval(()=>{},1000)"]);
  await hanging.next();
  await runner.dispose();
  await assert.rejects(hanging.next(), { kind: "disposed" });
  await assert.rejects(runner.read(["version"]), { kind: "disposed" });
  assert.equal(runner.stats.active, 0);
});

test("exiting without explicit disposal stops the Git group too", { skip: process.platform === "win32" }, async t => {
  const { root, env } = await lab(t);
  const module = new URL("../../../../src/platform/desktop/git/process.ts", import.meta.url);
  const script = "import {GitProcess} from " + JSON.stringify(module.href) + ";" +
    "const runner=new GitProcess(process.cwd(),{binary:process.execPath,prefix:[]});" +
    "const running=runner.stream(['-e','console.log(process.pid);setInterval(()=>{},1000)']);" +
    "process.stdout.write((await running.next()).value,()=>process.exit(0))";
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script], { cwd: root, env, timeout: 5000 });
  const pid = Number(stdout);
  assert.ok(pid > 0);
  const state = await promisify(execFile)("ps", ["-p", String(pid), "-o", "state="], { timeout: 2000 })
    .then(result => result.stdout.trim(), error => {
      if (error.code !== 1) throw error;
      return "";
    });
  if (state && !state.startsWith("Z")) process.kill(pid, "SIGKILL");
  assert.match(state, /^(?:Z.*)?$/);
});

test("an inherited error pipe cannot hide a completed command, but an inherited output pipe is not a complete answer", { skip: process.platform === "win32" }, async t => {
  const { root } = await lab(t);
  const runner = new GitProcess(root, { binary: process.execPath, prefix: [] });
  t.after(() => runner.dispose());
  const hold = (fd: number) => [
    "-e",
    "const stdio=['ignore','ignore','ignore'];stdio[" + fd + "]='inherit';" +
      "require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio}).unref();console.log('one');",
  ];
  assert.equal(await runner.text(hold(2), { timeout: 5000 }), "one");
  await assert.rejects(runner.text(hold(1), { timeout: 1000 }), { kind: "timeout" });
  assert.equal(runner.stats.active, 0);
});

test("progress extends the idle deadline but cannot remove the total time bound", { skip: process.platform === "win32", timeout: 10000 }, async t => {
  const { root } = await lab(t);
  const runner = new GitProcess(root, { binary: process.execPath, prefix: [] });
  t.after(() => runner.dispose());
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const script = "process.on('SIGUSR2',()=>process.stderr.write('fetching: 42%'));console.log(process.pid);setInterval(()=>{},1000)";
  let answer!: (n: number) => void;
  const progress = new Promise<number>(resolve => { answer = resolve; });
  const stream = runner.stream(["-e", script], { timeout: 150, idleTimeout: 100, progress: answer });
  const pid = Number((await stream.next()).value);
  t.mock.timers.tick(80);
  process.kill(pid, "SIGUSR2");
  assert.equal(await progress, 42);
  t.mock.timers.tick(69);
  assert.equal(runner.stats.active, 1);
  t.mock.timers.tick(1);
  await assert.rejects(stream.next(), { kind: "timeout" });
  const stalled = runner.stream(["-e", script], { timeout: 500, idleTimeout: 100 });
  await stalled.next();
  t.mock.timers.tick(100);
  t.mock.timers.reset();
  await assert.rejects(stalled.next(), { kind: "timeout" });
});

test("returning from a stream does not leave Git blocked on its stdout", async t => {
  const { root } = await lab(t);
  const runner = new GitProcess(root, { binary: process.execPath, prefix: [] });
  t.after(() => runner.dispose());
  const stream = runner.stream(["-e", "setInterval(()=>process.stdout.write('foo'),1)"]);
  for await (const part of stream) { assert.ok(part.length); break; }
  assert.equal(runner.stats.active, 0);
});

test("one temporary ref view per handle is removed on process exit without explicit disposal", async t => {
  const { root, home, env } = await lab(t);
  const module = new URL("../../../../src/platform/desktop/git/index.ts", import.meta.url);
  const script = "import {openGit} from " + JSON.stringify(module.href) + ";" +
    "const r=await openGit(process.cwd());await r.head();await r.head();" +
    "console.log((await import('node:fs')).readdirSync(process.env.TMPDIR).filter(s=>s.startsWith('orbit-refs-')).length);process.exit(0)";
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script], {
    cwd: root, env: { ...env, TMP: home, TEMP: home, TMPDIR: home }, timeout: 5000,
  });
  assert.equal(stdout.trim(), "1");
  assert.ok(!(await readdir(home)).some(name => name.startsWith("orbit-refs-")));
});
