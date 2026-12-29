import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { commandLine, type CommandReply } from "../../../src/contracts/platform.ts";
import type { OutsideRequest } from "../../../src/contracts/tool.ts";
import { handleCommand, runAgentBridge } from "../../../src/platform/desktop/cli.ts";
import { stage } from "../../../src/platform/desktop/command-files.ts";
import { Device, World } from "../../kit/world/world.ts";

const request = { operation: "task.create", input: { title: "一项任务" }, key: "flight", expect: ["v1"], dry: false };
const answer: CommandReply = { ok: false, code: "changed", error: "Changed", detail: { revision: "v2" } };

async function command(t: TestContext, delay = false) {
  const root = await realpath(await mkdtemp(join(process.env.ORBIT_GATE_OUT ?? tmpdir(), "orbit-delivery-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const vault = join(root, "a", "Notes"), otherVault = join(root, "b", "Notes");
  const input = join(root, "input.json"), temp = join(root, "outside");
  await Promise.all([
    mkdir(vault, { recursive: true }), mkdir(otherVault, { recursive: true }),
    mkdir(temp), writeFile(input, JSON.stringify(request)),
  ]);
  const world = new World(44);
  const clock = new Device(world, []).clock;
  const ticket = await stage(temp, vault, input, clock.now);
  const calls: OutsideRequest[] = [];
  const began = Promise.withResolvers<AbortSignal>();
  const done = Promise.withResolvers<void>();
  const host = {
    vault, temp, clock, signal: t.signal,
    async take(item: OutsideRequest, _session: string, signal: AbortSignal): Promise<CommandReply> {
      calls.push(item);
      began.resolve(signal);
      if (delay) await done.promise;
      return answer;
    },
  };
  const status = () => handleCommand({ became: ticket }, host);
  return {
    vault, otherVault, calls, status, started: began.promise, finish: () => done.resolve(),
    advancePastDeadline: () => world.run(world.now + commandLine.waitMs + 1),
    deliver: (path: string) => handleCommand({ request: ticket }, { ...host, vault: path }),
    query: () => runAgentBridge({
      argv: ["--vault", "Notes", "--path", vault, "--became", ticket], temp, now: clock.now,
      async execute(args) {
        if (args[1] === "vault") return vault;
        assert.deepEqual(args, ["vault=Notes", commandLine.id, "became=" + ticket]);
        return status();
      },
    }),
  };
}

test("two vaults with the same name do not receive one another's commands", async t => {
  const c = await command(t);
  assert.equal(await c.deliver(c.otherVault), commandLine.declined);
  assert.equal(c.calls.length, 0);
  assert.equal(await c.deliver(c.vault), commandLine.ready);
  assert.deepEqual(c.calls, [request]);
});

test("simultaneous deliveries of one CLI request reach the operation just once", async t => {
  const c = await command(t);
  const statuses = await Promise.all([c.deliver(c.vault), c.deliver(c.vault)]);
  assert.ok(statuses.includes(commandLine.ready));
  assert.deepEqual(await c.query(), answer);
  assert.deepEqual(c.calls, [request]);
});

test("a late reply can be queried repeatedly without sending the command again", async t => {
  const c = await command(t, true);
  const running = c.deliver(c.vault);
  const signal = await c.started;
  await c.advancePastDeadline();
  assert.equal(signal.aborted, true);
  const pending = await c.query();
  assert.ok(!pending.ok && pending.code === "unknown-outcome");
  c.finish();
  assert.equal(await running, commandLine.ready);
  assert.equal(await c.status(), commandLine.ready);
  assert.equal(await c.status(), commandLine.ready);
  assert.deepEqual(await c.query(), answer);
  assert.deepEqual(c.calls, [request]);
});

test("an expired request delivered for the first time after wake does no work", async t => {
  const c = await command(t);
  await c.advancePastDeadline();
  assert.equal(await c.deliver(c.vault), commandLine.declined);
  assert.deepEqual(c.calls, []);
});
