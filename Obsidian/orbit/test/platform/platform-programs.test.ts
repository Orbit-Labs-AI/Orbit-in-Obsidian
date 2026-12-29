import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { entry, environment } from "../../src/platform/desktop/program.ts";
import { test } from "node:test";
import { createDesktopProcesses, finishGroup, stopPid } from "../../src/platform/desktop/processes.ts";

const script = join(import.meta.dirname, "desktop/program.mjs");
const program = process.execPath;

const gh = { program: "gh", args: ["auth", "token", "--hostname", "github.com"], env: { GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } };
const git = { program: "git", args: ["credential", "fill"], input: "protocol=https\nhost=github.com\n\n",
  env: { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "" } };

test("desktop Forge accepts only prompt-free GitHub probes, outside the vault and without interactive input", async t => {
  const bin = await mkdtemp(join(process.env.ORBIT_GATE_OUT ?? tmpdir(), "orbit-program-"));
  const original = process.env.PATH;
  t.after(async () => {
    if (original === undefined) delete process.env.PATH;
    else process.env.PATH = original;
    await rm(bin, { recursive: true, force: true });
  });
  const header = process.platform === "win32" ? [0x4d, 0x5a, 0, 0] : [0x7f, 0x45, 0x4c, 0x46];
  for (const name of ["gh", "gh.exe", "git", "git.exe"]) await writeFile(join(bin, name), Buffer.from(header));
  process.env.PATH = bin;
  const vault = import.meta.dirname;
  assert.deepEqual((await entry({ program: "git", args: ["--version"] }, vault)).args, ["--version"]);
  for (const command of [
    gh, { ...gh, program: "gh.exe", args: [...gh.args, "--user", "Ada-1"] },
    git, { ...git, program: "git.exe", input: "protocol=https\nhost=github.com\nusername=Ada-1\n\n" },
  ]) {
    const approved = await entry(command, vault);
    assert.deepEqual(approved.args, command.args);
    assert.equal(dirname(approved.at), bin);
    assert.equal(approved.env.PATH, bin);
    for (const [key, value] of Object.entries(command.env)) assert.equal(approved.env[key], value);
    await assert.rejects(entry(command, vault, "open"), { code: "forbidden" });
    for (const change of [{ cwd: vault }, { files: { "extra.txt": "unrequested" } }, { env: {} }, { env: { ...command.env, PATH: bin } }, { env: { ...command.env, LD_PRELOAD: "other" } }])
      await assert.rejects(entry({ ...command, ...change }, vault), { code: "forbidden" });
  }
  for (const command of [
    { ...gh, args: ["auth", "login"] }, { ...gh, args: [...gh.args, "--show-token"] },
    { ...gh, args: [...gh.args, "--user", "-option"] }, { ...gh, args: [...gh.args.slice(0, 3), "other.test"] },
    { ...gh, input: "" }, { ...gh, env: { GH_PROMPT_DISABLED: "0" } },
    { ...git, args: ["status"] }, { ...git, args: [...git.args, "extra"] }, { ...git, input: "protocol=https\nhost=other.test\n\n" },
    { ...git, input: "protocol=https\nhost=github.com\nusername=ada\nextra=true\n\n" }, { ...git, input: git.input + "\n" },
    { ...git, input: new TextEncoder().encode(git.input) }, { ...git, env: { ...git.env, GIT_ASKPASS: "other" } },
  ]) await assert.rejects(entry(command, vault), { code: "forbidden" });
});

test("desktop prompt variables accept only their fixed values and never supply a search path", () => {
  const fixed = { ...gh.env, ...git.env };
  const safe = environment({ ...fixed, PATH: "/other", LD_PRELOAD: "other" });
  for (const [key, value] of Object.entries(fixed)) assert.equal(safe[key], value);
  assert.equal(safe.PATH, undefined);
  assert.equal(safe.LD_PRELOAD, undefined);
  for (const key of Object.keys(fixed)) assert.equal(environment({ [key]: "other" })[key], undefined);
});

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
  const host = createDesktopProcesses({ signal: t.signal, maxConcurrent: 1, vault: import.meta.dirname });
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
