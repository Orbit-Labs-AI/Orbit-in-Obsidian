import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { requests } from "../../../src/contracts/agent.ts";
import { probes } from "../../../src/contracts/crew.ts";
import { createTask, listTasks } from "../../../src/contracts/task.ts";
import { outside } from "../../../src/contracts/tool.ts";
import { contract, give, implement, type Module, type Speaker } from "../../../src/kernel/index.ts";
import { LINE } from "../alphaino/harbour.ts";
import { begun, desk, gone, type Desk } from "./program-lab.ts";

async function pi(t: TestContext, options?: Parameters<typeof desk>[1]): Promise<Desk> {
  const at = await desk(t, options);
  await at.install("pi");
  await at.check();
  await at.connect("pi");
  return at;
}
/** The last thing that the stand-in noted under this name. */
const found = (at: Desk, name: string): unknown => at.seen().map(one => new Map<string, unknown>(Object.entries(one))).findLast(one => one.has(name))?.get(name);
const last = (at: Desk) => at.seen().findLast(one => one.pid !== undefined)!;
const ALONE = ["--mode", "rpc", "--no-session", "--no-extensions", "--no-mcp", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files", "--no-approve", "--offline"];

/** The module `tool` with its door, which answers on this computer as an MCP server does. */
async function doorway(t: TestContext) {
  const calls: unknown[] = [], opened: { readonly run: Speaker; readonly signal: AbortSignal }[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", chunk => { body += chunk; });
    request.on("end", () => {
      const { id, method, params } = JSON.parse(body);
      calls.push([method, params.name ?? null, request.headers.authorization]);
      const result = method === "tools/list" ? { tools: ["help", "read", "change", "surprise"].map(name => ({ name, description: name, inputSchema: { type: "object" } })) } : { content: [{ type: "text", text: "3 tasks" }] };
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    });
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  const of = contract({ id: "standintool", points: [outside], gives: [give(outside, { id: "standintool.door", feature: "tool.programs", data: {} })] });
  const part: Module = { of, load: async () => ({ default: implement(of, () => ({ gives: { "standintool.door": {
    open: async (run, signal) => { opened.push({ run, signal }); return { url, secret: "s3cret" }; }, take: async () => ({ ok: false, code: "off", error: "off" }),
  } } })) }) };
  return { calls, opened, part };
}

test("Pi answers over RPC without any tool, on the model that was chosen from its own list", { tags: ["agent.programs"] }, async t => {
  const at = await pi(t), about = await at.about("pi");
  assert.deepEqual(at.seen().map(({ checked }) => checked), [[...probes.version], [...probes.models]]);
  assert.equal(about.bounds, "read-only");
  assert.match(about.notice.says.en, /the provider of the model that Pi uses/);
  assert.deepEqual(about.models.map(({ model, levels }) => [model, levels.length]), [["default", 7], ["anthropic/claude-opus-5-6", 7], ["local/small", 1]]);
  const request = await at.ask("pi", "chosen", { wish: { model: "anthropic/claude-opus-5-6", thinking: "high" } }), offered = await at.real(at.port().offer(request));
  assert.equal("offer" in offered && "destination" in offered.offer && offered.offer.destination, "anthropic");
  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["answered", null]);
  assert.match(at.note, /Nine boats pay\./);
  const { args, beside, cwd, pid } = last(at), input = String(found(at, "input"));
  assert.deepEqual(args, [...ALONE, "--no-tools", "--model", "anthropic/claude-opus-5-6", "--thinking", "high"]);
  assert.deepEqual(beside, []);
  assert.ok(input.includes(LINE) && input.includes(request.ask.words));
  const { cost } = at.orbit.me.get(requests, request.ask.request)!;
  assert.deepEqual([cost!.inputTokens, cost!.amount, cost!.source], [40, 0.002, "reported"]);
  assert.equal(existsSync(cwd!), false);
  assert.ok(await gone(pid!));
  const unknown = await at.real(at.port().offer(await at.ask("pi", "unknown", { wish: { model: "anthropic/other", thinking: null } })));
  assert.equal("cannot" in unknown && unknown.cannot, "unavailable");
});

test("while Orbit has a door, Pi gets the tools of Orbit and no others, as the run of its agent and with a secret that goes with it", { tags: ["agent.programs", "agent.approval"] }, async t => {
  const door = await doorway(t), at = await pi(t, { more: [door.part] }), about = await at.about("pi"), alone = await (await pi(t)).about("pi");
  assert.equal(about.bounds, "orbit-tools");
  assert.match(about.notice.says.en, /only the tools of Orbit/);
  assert.notEqual(about.notice.id, alone.notice.id);
  const request = await at.ask("pi", "tools");
  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["answered", null]);
  const start = last(at);
  assert.deepEqual(start.args, [...ALONE, "--extension", "orbit.mjs", "--tools", "orbit_help,orbit_read,orbit_change"]);
  assert.deepEqual(start.beside, ["orbit.mjs"]);
  if (process.platform !== "win32") assert.deepEqual(found(at, "modes"), ["600"]);
  assert.deepEqual(found(at, "tools"), ["orbit_help", "orbit_read", "orbit_change"]);
  assert.deepEqual(found(at, "told"), { content: [{ type: "text", text: "3 tasks" }], details: {} });
  assert.deepEqual(door.calls, [["tools/list", null, "Bearer s3cret"], ["tools/call", "read", "Bearer s3cret"]]);
  const [{ run, signal }] = door.opened as [(typeof door.opened)[number]];
  assert.equal(run.by.agent!.id, "pi");
  assert.equal(signal.aborted, true);
  assert.equal(existsSync(start.cwd!), false);
  assert.match(at.note, /Nine boats pay\./);
  assert.doesNotMatch(at.note, /Let me look/);
});

test("a run that only answers can look things up through the door and change nothing", { tags: ["agent.programs", "agent.approval"] }, async t => {
  const door = await doorway(t), at = await pi(t, { more: [door.part] });
  at.acts("hangs");
  const request = await at.ask("pi", "rights");
  assert.equal(await at.sends(request), null);
  const pid = await begun(at), [{ run, signal }] = door.opened as [(typeof door.opened)[number]];
  assert.equal(run.may(listTasks, {}).yes, true);
  assert.equal(run.may(createTask, { title: "Another task" }).yes, false);
  await at.real(at.port().stop(request.ask.request));
  assert.equal(signal.aborted, true);
  await at.pass(1_000);
  assert.ok(await gone(pid));
  assert.equal(existsSync(last(at).cwd!), false);
});

test("Stop empties what waits before it breaks off what Pi is at", { tags: ["agent.programs", "agent.stop"] }, async t => {
  const at = await pi(t);
  at.acts("hangs");
  const request = await at.ask("pi", "stop");
  assert.equal(await at.sends(request), null);
  const pid = await begun(at);
  await at.real(at.port().stop(request.ask.request));
  assert.deepEqual(await at.over(request), ["stopped", null]);
  await at.pass(1_000);
  assert.ok(await gone(pid));
  assert.deepEqual(at.seen().flatMap(one => "command" in one ? [one.command] : []), ["clear_queue", "abort"]);
});

test("Pi tries again by itself, so only its last word counts", { tags: ["agent.programs"] }, async t => {
  const at = await pi(t);
  at.acts("retries");
  const request = await at.ask("pi", "retries");
  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["answered", null]);
  assert.match(at.note, /Nine boats pay\./);
  assert.equal(at.starts(), 1);
});

test("each end of Pi has its own reason, and another model than the chosen one is never asked", { tags: ["agent.programs", "agent.progress"] }, async t => {
  const at = await pi(t), chosen = { model: "anthropic/claude-opus-5-6", thinking: null };
  for (const [act, why] of [["signed-out", "signed-out"], ["busy", "rate-limit"], ["long", "cut"], ["handled", "no-answer"], ["breaks", "program"], ["another", "gone"]] as const) {
    at.acts(act);
    const asked = at.seen().filter(one => one.input !== undefined).length, request = await at.ask("pi", act, { wish: chosen });
    assert.equal(await at.sends(request), null);
    assert.deepEqual(await at.over(request), ["failed", why], act);
    assert.equal(at.seen().filter(one => one.input !== undefined).length - asked, act === "another" ? 0 : 1);
  }
});
