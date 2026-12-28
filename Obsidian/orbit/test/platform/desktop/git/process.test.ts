import { test } from "node:test";
import assert from "node:assert/strict";
import { lab } from "./lab.ts";
import { GitError, failure, GitProcess } from "../../../../src/platform/desktop/git/process.ts";

test("errors are actionable without echoing Git output, arguments or local filenames", () => {
  for (const [message, kind] of [
    ["fatal: not a git repository", "not-repository"],
    ["fatal: loose object abcd is corrupt", "damaged"],
    ["fatal: unable to access 'remote': Could not resolve host: git.invalid", "offline"],
    ["fatal: HTTP/2 stream 0 was not closed cleanly: INTERNAL_ERROR", "offline"],
    ["fatal: Authentication failed for 'https://example.invalid'", "authentication"],
    ["git@example.invalid: Permission denied (publickey).", "authentication"],
    [" ! [rejected] refs/heads/main (non-fast-forward)", "rejected"],
    ["fatal: Unable to create '/repo/HEAD.lock': File exists.", "locked"],
    ["fatal: cannot open 'Permission denied (publickey)': No such file or directory", "failed"],
  ] as const) {
    const err = failure(message + "\nprivate-string");
    assert.ok(err instanceof GitError);
    assert.equal(err.kind, kind);
    assert.doesNotMatch(String(err) + JSON.stringify(err), /private-string/);
  }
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

test("abort and disposal end the whole process group before releasing a slot; a queued request can be stopped", { skip: process.platform === "win32" }, async t => {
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
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  const hanging = runner.stream(["-e", "console.log(1);setInterval(()=>{},1000)"]);
  await hanging.next();
  await runner.dispose();
  await assert.rejects(hanging.next(), { kind: "disposed" });
  await assert.rejects(runner.read(["version"]), { kind: "disposed" });
  assert.equal(runner.stats.active, 0);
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

test("returning from a stream does not leave Git blocked on its stdout", async t => {
  const { root } = await lab(t);
  const runner = new GitProcess(root, { binary: process.execPath, prefix: [] });
  t.after(() => runner.dispose());
  const stream = runner.stream(["-e", "setInterval(()=>process.stdout.write('foo'),1)"]);
  for await (const part of stream) { assert.ok(part.length); break; }
  assert.equal(runner.stats.active, 0);
});
