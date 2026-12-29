import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { commandLine, type CommandReply } from "../../../src/contracts/platform.ts";
import type { OutsideRequest } from "../../../src/contracts/tool.ts";
import { handleCommand, runAgentBridge } from "../../../src/platform/desktop/cli.ts";
import { World, Device } from "../../kit/world/world.ts";

const ask = { operation: "task.create", input: { title: "只给窗口的内容" }, key: "one", dry: false, expect: ["earlier"] };
const done = { ok: true, result: { saved: true } } as const;

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(process.env.ORBIT_GATE_OUT ?? tmpdir(), "orbit-cli-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const vault = join(root, "Vault 甲"), other = join(root, "Other"), input = join(root, "input.json");
  const temp = join(root, "outside");
  await Promise.all([mkdir(vault), mkdir(other), mkdir(temp), writeFile(input, JSON.stringify(ask))]);
  const world = new World(71), clock = new Device(world, []).clock;
  const asked: OutsideRequest[] = [], argv: string[][] = [], close = new AbortController();
  const host = { vault, clock, temp, signal: close.signal, async take(request: OutsideRequest, _session: string, _signal: AbortSignal): Promise<CommandReply> {
    asked.push(request);
    return done;
  } };
  const params = (args: string[]) => Object.fromEntries(args.slice(2).map(item => item.split("="))) as Record<string, string>;
  const dispatch = async (args: string[]) => handleCommand(params(args), host);
  const runner = { vault, send: dispatch };
  const run = (flags = ["--input", input]) => runAgentBridge({
    argv: ["--vault", "Vault 甲", "--path", vault, ...flags], temp, now: clock.now,
    async execute(args) {
      argv.push(args);
      if (args[1] === "vault") return "Info\n" + runner.vault + "\n";
      return runner.send(args);
    },
  });
  return { host, clock, vault, temp, other, world, asked, argv, input, runner, run, dispatch, close };
}

test("all former modes send only a private reference; a repeat never executes twice", { tags: ["host.cli-request", "host.unknown-outcome"] }, async t => {
  const f = await fixture(t);
  for (const mode of ["collab", "personal", "auto"]) {
    f.runner.send = async args => {
      const result = await f.dispatch(args);
      assert.equal(await f.dispatch(args), result);
      return result;
    };
    assert.deepEqual(await f.run(["--mode", mode, "--input", f.input]), done);
  }
  assert.deepEqual(f.asked, [ask, ask, ask]);
  assert.equal(f.argv.length, 6);
  for (const args of f.argv.filter(line => line[1] !== "vault")) {
    assert.equal(args[0], "vault=Vault 甲");
    assert.equal(args[1], "orbit:request");
    assert.equal(args.length, 3);
    assert.match(args[2]!, /^request=[a-f0-9]{32}\.[a-f0-9]{64}$/);
  }
  assert.deepEqual(await readdir(f.temp), []);
});

test("the registered and live vault must both match, and a cancelled or expired approval does not begin", { tags: ["host.cli-request", "host.unknown-outcome"] }, async t => {
  const f = await fixture(t);
  f.runner.vault = f.other;
  assert.equal((await f.run()).ok, false);
  assert.equal(f.argv.length, 1);
  f.runner.vault = f.vault;
  f.host.vault = f.other;
  assert.equal((await f.run()).ok, false);
  f.host.vault = f.vault;
  f.runner.send = async args => {
    await f.world.run(f.world.now + commandLine.waitMs + 1);
    return f.dispatch(args);
  };
  assert.equal((await f.run()).ok, false);
  f.close.abort();
  f.runner.send = f.dispatch;
  assert.equal((await f.run()).ok, false);
  assert.equal(f.asked.length, 0);
});

test("reject malformed, oversized and identity-bearing JSON before dispatch and never echo the input", { tags: ["host.cli-request", "host.unknown-outcome"] }, async t => {
  const f = await fixture(t);
  for (const invalid of ["null", "{not-json", Buffer.from([0xc3, 0x28]), " ".repeat(1_048_577), ...["by", "agent", "keyOwner", "press", "seal", "author", "plan"].map(name => JSON.stringify({ ...ask, [name]: "hidden" }))]) {
    await writeFile(f.input, invalid);
    const reply = await f.run();
    assert.equal(reply.ok, false);
    assert.doesNotMatch(JSON.stringify(reply), /hidden|not-json|只给窗口/);
  }
  assert.deepEqual(f.argv, []);
  await writeFile(f.input, JSON.stringify(ask));
  assert.equal((await f.run(["--input", f.input, "--mode", "other"])).ok, false);
  assert.equal((await f.run(["--input", f.input, "--input", f.input])).ok, false);
});

test("modified bytes, substituted files and a caller-selected destination cannot enter the host", { tags: ["host.cli-request", "host.unknown-outcome"] }, async t => {
  const f = await fixture(t);
  for (const kind of ["changed", "link", "output", "traversal"]) {
    f.runner.send = async args => {
      const [dir] = await readdir(f.temp);
      const file = join(f.temp, dir!, "request");
      if (kind === "changed") await writeFile(file, Buffer.concat([await readFile(file), Buffer.from(" ")]));
      if (kind === "link") {
        const copy = join(f.temp, dir!, "copy");
        await writeFile(copy, await readFile(file), { mode: 0o600 });
        await rm(file);
        await symlink(copy, file);
      }
      if (kind === "output") args.push("output=" + f.input);
      if (kind === "traversal") args[2] = "request=../outside";
      return f.dispatch(args);
    };
    const reply = await f.run();
    assert.equal(reply.ok, false);
    assert.equal(await readFile(f.input, "utf8"), JSON.stringify(ask));
    for (const dir of await readdir(f.temp)) await rm(join(f.temp, dir), { recursive: true });
  }
  assert.deepEqual(f.asked, []);
});

test("a timeout leaves a ticket for a late reply, never a second attempt, and a query never starts the call", { tags: ["host.cli-request", "host.unknown-outcome"] }, async t => {
  const f = await fixture(t);
  const start = Promise.withResolvers<void>(), finish = Promise.withResolvers<CommandReply>();
  let late: Promise<string> | undefined;
  f.host.take = async (request, _, signal) => {
    f.asked.push(request);
    start.resolve();
    signal.addEventListener("abort", () => finish.resolve(done), { once: true });
    return finish.promise;
  };
  f.runner.send = async args => {
    late = f.dispatch(args);
    await start.promise;
    throw new Error("lost reply");
  };
  const unclear = await f.run();
  assert.ok(!unclear.ok && unclear.code === "unknown-outcome");
  const ticket = (unclear.detail as { became: string }).became;
  assert.match(ticket, /^[a-f0-9]{32}\.[a-f0-9]{64}$/);
  f.runner.send = f.dispatch;
  assert.equal((await f.run(["--became", ticket])).ok, false);
  await f.world.run(f.world.now + commandLine.waitMs);
  await late;
  assert.deepEqual(await f.run(["--became", ticket]), done);
  assert.equal((await f.run(["--became", ticket])).ok, false);
  assert.equal(f.asked.length, 1);
});

test("a refusal retains its structured reason, and a transport error cannot disclose the request", { tags: ["host.cli-request", "host.unknown-outcome"] }, async t => {
  const f = await fixture(t);
  const reply = { ok: false, code: "not-allowed", error: "Not the owner", detail: { why: "not-owner" } } as const;
  f.host.take = async () => reply;
  assert.deepEqual(await f.run(), reply);
  f.runner.send = async () => { throw new Error(ask.input.title); };
  assert.doesNotMatch(JSON.stringify(await f.run()), /只给窗口/);
});
