import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { createDesktopProcesses, finishGroup, stopPid } from "../../src/platform/desktop/processes.ts";

const script = join(import.meta.dirname, "desktop/program.mjs");
const program = process.execPath;

test("aborting a live desktop command closes it instead of reporting success", async t => {
  const controller = createDesktopProcesses({ signal: t.signal });
  t.after(() => controller.dispose());
  const stop = new AbortController();
  const child = controller.service.open({
    program: process.execPath,
    args: [script, "ready"],
  }, stop.signal);
  const ended = child.ended.then(code => code === 0 ? "success" : "stopped", () => "stopped");
  try {
    const it = child.out[Symbol.asyncIterator]();
    const first = await it.next();
    assert.equal(new TextDecoder().decode(first.value), "ready");
    stop.abort();
    assert.equal(await ended, "stopped");
    const [tail] = await Promise.allSettled([it.next()]);
    if (tail.status === "fulfilled") assert.equal(tail.value.done, true);
    else assert.match(String(tail.reason), /stop|abort/i);
  } finally {
    stop.abort();
  }
});

test("a batch wrapper tells the person to choose an executable or interpreter entry, without trying the wrapper", { tags: ["agent.programs"] }, async t => {
  const host = createDesktopProcesses({ signal: t.signal });
  t.after(() => host.dispose());
  for (const name of ["C:\\Agent Kit\\pi.CmD", "claude.bat", "agate.cmd. "]) {
    await assert.rejects(host.service.run({ program: name, args: [] }, t.signal), error =>
      error instanceof Error && /\.exe/.test(error.message) && /script|interpreter/i.test(error.message));
  }
});

test("neither interactive nor ordinary launches accept an inline command, a shell, or a script from the vault", { tags: ["agent.programs"] }, async t => {
  const host = createDesktopProcesses({ signal: t.signal, maxConcurrent: 1, defaultCwd: import.meta.dirname });
  t.after(() => host.dispose());
  for (const command of [
    { program, args: ["-e", "process.exit(0)"] }, { program, args: ["--eval=0"] },
    { program: "/bin/sh", args: ["-c", "exit 0"] }, { program, args: [script, "exit"] },
    { program: "cmd.exe", args: ["/c", "exit 0"] }, { program: "pwsh", args: ["-Command", "exit 0"] },
  ]) {
    await assert.rejects(host.service.open(command, t.signal).ended, { code: "forbidden" });
    await assert.rejects(host.service.run(command, t.signal), { code: "forbidden" });
    assert.equal(host.stats.active, 0);
  }
});

test("program arguments stay literal and neither inherited nor provided variables can configure arbitrary code", { tags: ["agent.programs"] }, async t => {
  const host = createDesktopProcesses({ signal: t.signal });
  t.after(() => host.dispose());
  const env = Object.assign(Object.create({ LC_ALL: "borrowed" }) as Record<string, string>, {
    LANG: "C", NODE_OPTIONS: "--no-warnings", PYTHONPATH: "/unused", LD_PRELOAD: "", DYLD_INSERT_LIBRARIES: "", UNRELATED_OPTION: "fixture",
  });
  const args = ["two words", "quotes\"", "literal & | ; $()", "尾\\", ""];
  const result = await host.service.run({ program, args: [script, "inspect", ...args], env }, t.signal);
  assert.equal(result.code, 0);
  const data = JSON.parse(new TextDecoder().decode(result.out));
  assert.deepEqual(data.args, args);
  assert.ok(data.env.includes("LANG"));
  assert.deepEqual(data.env.filter((key: string) => /^(LC_ALL|NODE_OPTIONS|PYTHONPATH|LD_PRELOAD|DYLD_INSERT_LIBRARIES|UNRELATED_OPTION)$/.test(key)), []);
});

test("a queued call keeps the approved entry and arguments until its slot opens", async t => {
  const host = createDesktopProcesses({ signal: t.signal, maxConcurrent: 1 });
  t.after(() => host.dispose());
  const first = host.service.open({ program, args: [script, "pipe"] }, t.signal);
  const args = [script, "item", "approved"];
  const second = host.service.run({ program, args }, t.signal);
  args.splice(0, args.length, "-e", "process.exit(1)");
  await first.closeInput?.();
  assert.equal(await first.ended, 0);
  assert.equal(new TextDecoder().decode((await second).out), "item-approved");
});

test("a released group cannot be signalled again by a stale id", async () => {
  const kill = process.kill;
  let calls = 0;
  process.kill = () => { calls++; return true; };
  try {
    stopPid(907, true);
    assert.equal(await finishGroup(907, false), false);
    assert.equal(calls, 0);
  } finally { process.kill = kill; }
});

test("a fast root cannot leave an independently piped child running", { tags: ["agent.programs"] }, async t => {
  const host = createDesktopProcesses({ signal: t.signal });
  t.after(() => host.dispose());
  const result = await host.service.run({ program, args: [script, "fast"] }, t.signal);
  const pid = Number(new TextDecoder().decode(result.out));
  assert.equal(result.code, 0);
  assert.ok(Number.isInteger(pid) && pid > 0);
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});
