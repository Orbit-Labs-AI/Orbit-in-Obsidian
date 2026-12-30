import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { requests } from "../../../src/contracts/agent.ts";
import { connectProgram, piCompany, piReceives, probes, programs, scanPrograms, type PiSelection } from "../../../src/contracts/crew.ts";
import { createTask, listTasks } from "../../../src/contracts/task.ts";
import { outside } from "../../../src/contracts/tool.ts";
import { contract, give, implement, type Module, type Speaker } from "../../../src/kernel/index.ts";
import { folderFor, piOwner, profileName, selectPi } from "../../../src/modules/agent/pi-profile.ts";
import { Line, type Launch, type Said } from "../../../src/modules/agent/harness.ts";
import { programLines } from "../../../src/modules/agent/programs-view.ts";
import { converse } from "../../../src/modules/agent/converse.ts";
import { rpc } from "../../../src/modules/agent/rpc.ts";
import { Starts } from "../../../src/modules/agent/starts.ts";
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

const piFolderAt = (at: Desk, pi: PiSelection) => {
  const owner = piOwner({ device: at.orbit.store.device, me: at.orbit.person });
  const prior = at.orbit.me.get(programs, `program:pi-${owner}`)?.pi;
  return folderFor(owner, selectPi(prior, pi));
};
const select = (at: Desk, pi: PiSelection, create = true) => {
  if (create) mkdirSync(join(at.dir, piFolderAt(at, pi).slice(2)), { recursive: true });
  return at.real(at.orbit.me.call(scanPrograms, { kinds: ["pi"], pi }, { press: at.orbit.press() }));
};
const checks = (at: Desk) => at.seen().flatMap(one => one.checked?.includes("auth") ? [one.checked] : []);

test("Pi checks a subscription locally, asks only its own model and stops on sign-out without falling back", { tags: ["agent.programs"] }, async t => {
  const at = await desk(t, { isTeam: true });
  await at.install("pi");
  at.acts("plan");
  await select(at, { slot: 1, add: "openai-codex" });
  const profile = await at.about("pi"), dir = checks(at)[0]?.[1];
  assert.match(dir ?? "", /^~\/\.orbit-pi-[a-z0-9]{20}$/);
  assert.deepEqual(checks(at)[0], ["--agent-dir", dir, "auth", "check", "--provider", "openai-codex", "--json", "--no-refresh"]);
  assert.deepEqual(profile.models.map(one => one.model), ["openai-codex/pro"]);
  assert.equal(profile.signIn, "in");
  await at.connect("pi");
  const wish = { model: "openai-codex/pro", thinking: "high" };
  const request = await at.ask("pi", "scoped", { wish });
  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["answered", null]);
  assert.deepEqual(last(at).args?.slice(0, 2), ["--agent-dir", dir]);
  assert.equal(JSON.stringify(found(at, "input")).includes(dir!), false);
  at.acts("key");
  const start = at.starts(), after = await at.ask("pi", "signedout", { wish });
  assert.equal(await at.sends(after), null);
  assert.equal((await at.over(after))[1], "signed-out");
  assert.equal(at.starts(), start);
  assert.equal((await at.about("pi")).signIn, "out");
  assert.equal((await at.about("pi")).connected, false);
});

test("a Pi slot never selects the same folder for a different member or device, and a colleague cannot spend it", { tags: ["agent.programs"] }, async t => {
  const profile = selectPi(null, { slot: 1, add: "openai-codex" });
  const home = (me: string, device: string) => folderFor(piOwner({ me, device }), profile);
  assert.equal(new Set([home("ada", "desk"), home("bob", "desk"), home("ada", "other")]).size, 3);
  const at = await desk(t, { isTeam: true });
  await at.install("pi");
  at.acts("plan");
  await select(at, { slot: 1, add: "openai-codex" });
  await at.connect("pi");
  const before = at.seen().length;
  const denied = await at.real(at.port().offer(await at.ask("pi", "other-member", { asker: "bob", wish: { model: "openai-codex/pro", thinking: "high" } })));
  assert.equal("cannot" in denied && denied.cannot, "not-trusted");
  assert.equal(at.seen().length, before);
});

test("two Pi profiles at one provider keep separate sign-ins and switching voids the old consent", { tags: ["agent.programs"] }, async t => {
  const at = await desk(t);
  await at.install("pi");
  at.acts("plan");
  await select(at, { slot: 1, add: "openai-codex" });
  await at.connect("pi");
  const first = await at.about("pi");
  await select(at, { slot: 2, add: "openai-codex" });
  const second = await at.about("pi");
  assert.notEqual(first.notice.id, second.notice.id);
  assert.equal(second.connected, false);
  await select(at, { slot: 1 });
  const dirs = checks(at).map(args => args[1]);
  assert.notEqual(dirs[0], dirs[1]);
  assert.equal(dirs[2], dirs[0]);
  assert.equal((await at.about("pi")).connected, false);
});

test("Pi status containing credentials is rejected without forwarding or recording them", { tags: ["agent.programs"] }, async t => {
  const at = await desk(t);
  await at.install("pi");
  at.acts("leak");
  await select(at, { slot: 1, add: "openai-codex" });
  const profile = await at.about("pi");
  assert.equal(profile.signIn, "out");
  assert.equal(profile.act, "check");
  const folder = checks(at)[0]![1]!;
  const rows = programLines({ canRunHere: true, note: null, programs: [profile] }, { folder, profile: selectPi(null, { slot: 1, add: "openai-codex" }) });
  const current = rows.find(row => row.id === "agent.pi-current");
  assert.ok(current?.kind === "item" && current.beside?.en.includes(`pi --agent-dir "${folder}" auth login openai-codex`));
  assert.ok(!JSON.stringify(profile).includes(folder));
  await assert.rejects(at.connect("pi"), { code: "not-connected" });
  assert.equal(checks(at).length, 1);
  const saved: unknown[] = [at.seen(), profile, at.orbit.problems];
  for (const disk of [at.device.disk, at.device.local]) for (const file of disk.names()) saved.push(disk.peek(file));
  assert.equal(JSON.stringify(saved).includes("synthetic-private-value"), false);
});

test("a missing Pi profile folder fails closed on check and before RPC without creating it", { tags: ["agent.programs"] }, async t => {
  const at = await desk(t);
  await at.install("pi");
  const slot0 = join(at.dir, piFolderAt(at, { slot: 0 }).slice(2));
  rmSync(slot0, { recursive: true, force: true });
  await at.check();
  assert.equal(existsSync(slot0), false);
  assert.equal((await at.about("pi")).act, "check");
  await assert.rejects(at.connect("pi"), { code: "not-connected" });
  mkdirSync(slot0, { recursive: true });
  await at.check();
  await at.connect("pi");
  rmSync(slot0, { recursive: true, force: true });
  const before = at.starts(), request = await at.ask("pi", "missing-dir");
  assert.equal(await at.sends(request), null);
  assert.equal((await at.over(request))[1], "signed-out");
  assert.equal(at.starts(), before);
  assert.equal(existsSync(slot0), false);
});

test("Pi answers over RPC without any tool, on the model that was chosen from its own list", { tags: ["agent.programs"] }, async t => {
  const at = await pi(t), about = await at.about("pi");
  const folder = at.seen()[1]!.checked![1]!;
  assert.match(folder, /^~\/\.orbit-pi-[a-z0-9]{20}$/);
  assert.deepEqual(at.seen().map(({ checked }) => checked), [[...probes.version], ["--agent-dir", folder, ...probes.models]]);
  assert.equal(about.bounds, "read-only");
  assert.match(about.notice.says.en, /the provider of the model that Pi uses/);
  assert.deepEqual(about.models.map(({ model, levels }) => [model, levels.length]), [["default", 7], ["anthropic/claude-opus-5-6", 7], ["local/small", 1]]);
  const request = await at.ask("pi", "chosen", { wish: { model: "anthropic/claude-opus-5-6", thinking: "high" } }), offered = await at.real(at.port().offer(request));
  assert.equal("offer" in offered && "destination" in offered.offer && offered.offer.destination, "anthropic");
  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["answered", null]);
  assert.match(at.note, /Nine boats pay\./);
  const { args, beside, cwd, pid } = last(at), input = String(found(at, "input"));
  assert.deepEqual(args, ["--agent-dir", folder, ...ALONE, "--no-tools", "--model", "anthropic/claude-opus-5-6", "--thinking", "high"]);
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
  assert.deepEqual(start.args, ["--agent-dir", at.seen()[1]!.checked![1], ...ALONE, "--extension", "orbit.mjs", "--tools", "orbit_help,orbit_read,orbit_change"]);
  assert.deepEqual(start.beside, ["orbit.mjs"]);
  if (process.platform !== "win32") assert.deepEqual(found(at, "modes"), ["600"]);
  assert.deepEqual(found(at, "tools"), ["orbit_help", "orbit_read", "orbit_change"]);
  assert.deepEqual(found(at, "told"), { content: [{ type: "text", text: "3 tasks" }], details: {} });
  assert.deepEqual(door.calls, [["tools/list", null, "Bearer s3cret"], ["tools/call", "read", "Bearer s3cret"]]);
  const [{ run, signal }] = door.opened as [(typeof door.opened)[number]];
  assert.equal(run.by.agent!.id, "pi");
  assert.equal(signal.aborted, true);
  for (const end = Date.now() + 3_000; existsSync(start.cwd!) && Date.now() < end;) await new Promise(next => setTimeout(next, 10));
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
  await t.waitFor(() => assert.equal(at.programs.stats.active, 0), { timeout: 3_000 });
  assert.equal(existsSync(last(at).cwd!), false);
});

test("tools of the agent that asks come back over Pi's own line, wait for as long as he thinks, and any other question at Pi is cancelled", { tags: ["agent.programs"] }, async () => {
  const told: Record<string, unknown>[] = [], heard: Said[] = [], called: unknown[] = [], answered = Promise.withResolvers<{ text: string; isError: boolean }>();
  const records = new TransformStream<Uint8Array, Uint8Array>(), out = records.writable.getWriter(), waiting = new Map<unknown, (value: unknown) => void>();
  const say = (record: object) => { void out.write(new TextEncoder().encode(JSON.stringify(record) + "\n")); };
  const input = (title: string, placeholder: string) => new Promise<unknown>(done => {
    const id = `q${waiting.size}`;
    waiting.set(id, done);
    say({ type: "extension_ui_request", id, method: "input", title, placeholder });
  });
  const launch: Launch = { kind: "pi", executable: "/opt/bin/pi", folder: "~/.orbit-pi-abcdefghij0123456789", model: "openai-codex/pro", thinking: null, voice: { says: "You are AlphainO.", tools: {
    offered: [{ name: "ask", description: "Ask the person", parameters: { type: "object" } }],
    invoke: call => { called.push(call); return answered.promise; },
  } } };
  const { args, files } = rpc.command(launch), own = new Map<string, { execute(...given: unknown[]): Promise<unknown> }>();
  assert.deepEqual(args.slice(args.indexOf("--extension"), args.indexOf("--model")), ["--extension", "orbit.mjs", "--tools", "orbit_ask", "--system-prompt", "You are AlphainO."]);
  const ext = files!["orbit.mjs"]!;
  assert.ok(typeof ext === "string");
  (await import(`data:text/javascript,${encodeURIComponent(ext)}`)).default({ registerTool: (tool: { name: string; execute(): Promise<unknown> }) => { own.set(tool.name, tool); } });
  let result: unknown;
  const line = new Line(() => ({
    out: records.readable, err: Promise.resolve(""), ended: Promise.resolve(0), folder: Promise.resolve("/tmp/empty"),
    write: async text => {
      const record = JSON.parse(String(text));
      told.push(record);
      if (record.type === "get_state") say({ type: "response", id: "state", data: { model: { provider: "openai-codex", id: "pro" } } });
      if (record.type === "extension_ui_response") waiting.get(record.id)?.(record.cancelled ? undefined : record.value);
      if (record.type !== "prompt") return;
      say({ type: "response", command: "prompt", success: true, data: { disposition: "started" } });
      void (async () => {
        assert.equal(await input("Trust this folder?", ""), undefined);
        result = await own.get("orbit_ask")!.execute("t1", { question: "Which?" }, undefined, undefined, { ui: { input } });
        say({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "The north quay." }], stopReason: "stop" } });
        say({ type: "agent_settled" });
      })();
    },
  }), new AbortController().signal, run => { run(); });
  const talking = (async () => { for await (const said of rpc.talk(line, launch, async () => ({ text: "Which quay?", pictures: [{ data: "AAAA", mimeType: "image/png" }] }))) heard.push(said); })();
  while (!called.length) await new Promise(done => setImmediate(done));
  assert.equal(heard.length, 0);
  answered.resolve({ text: "North", isError: false });
  await talking;
  assert.deepEqual(called, [{ name: "ask", input: { question: "Which?" } }]);
  assert.deepEqual(result, { content: [{ type: "text", text: "North" }], details: {} });
  assert.deepEqual(told.find(one => one.type === "prompt")?.images, [{ type: "image", data: "AAAA", mimeType: "image/png" }]);
  assert.deepEqual(heard.at(-1), { kind: "answered", text: "The north quay." });
});

test("mid-run stands() change ends as changed even when Pi answers farewell abort with stopReason aborted", { tags: ["agent.programs"] }, async () => {
  const records = new TransformStream<Uint8Array, Uint8Array>(), out = records.writable.getWriter();
  const say = (record: object) => { void out.write(new TextEncoder().encode(JSON.stringify(record) + "\n")); };
  const commands: string[] = [];
  let onPrograms: (() => void) | undefined, standing = true, prompted!: () => void;
  const promptSent = new Promise<void>(resolve => { prompted = resolve; });
  const fakeContext = {
    signal: new AbortController().signal,
    live: (_table: unknown, _q: unknown, cb: () => void) => { onPrograms = cb; return () => { onPrograms = undefined; }; },
    use: () => ({
      open: () => ({
        out: records.readable, err: Promise.resolve(""), ended: Promise.resolve(0), folder: Promise.resolve("/tmp/empty"),
        write: async (text: string) => {
          for (const line of String(text).split("\n").filter(Boolean)) {
            const record = JSON.parse(line) as { id?: string; type: string };
            if (record.type === "get_state") say({ type: "response", id: "state", data: { model: { provider: "openai-codex", id: "pro" } } });
            else if (record.type === "prompt") {
              say({ type: "response", id: record.id, command: "prompt", success: true, data: { disposition: "started" } });
              say({ type: "message_start", message: { role: "assistant" } });
              say({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "Begun" } });
              prompted();
            } else {
              commands.push(record.type);
              say({ type: "response", id: record.id, command: record.type, success: true });
              if (record.type === "abort") {
                say({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "Begun" }], stopReason: "aborted" } });
                say({ type: "agent_settled", aborted: true });
                void out.close();
              }
            }
          }
        },
      }),
    }),
    work: {
      after: () => {},
      once: () => {},
      run: async (_opts: unknown, fn: (me: unknown) => Promise<unknown>) => fn({ call: async () => { await starts.begin("run:cut"); return {}; } }),
    },
  } as unknown as Parameters<typeof converse>[0];
  const starts = new Starts();
  const run = converse(fakeContext, {
    handoff: { request: "request:cut", run: "run:cut", signal: new AbortController().signal, used: () => {} },
    launch: { kind: "pi", executable: "/opt/bin/pi", folder: "~/.orbit-pi-abcdefghij0123456789", model: "openai-codex/pro", thinking: null, voice: { says: "You are AlphainO.", tools: null } },
    harness: rpc,
    starts,
    may: () => true,
    stands: () => standing,
    question: async () => ({ text: "How many boats?" }),
    say: () => {},
  });
  await promptSent;
  standing = false;
  onPrograms?.();
  const heard = await run;
  assert.deepEqual(commands, ["clear_queue", "abort"]);
  assert.deepEqual(heard, { kind: "failed", why: "changed" });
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

test("Pi names companies for the three known plans, keeps general words for unknown providers, numbers only duplicate plans, uses short model names, and invalidates stale consent when terms change", { tags: ["agent.programs"] }, async t => {
  assert.equal(profileName({ slot: 0, plans: [], ready: true }), "Pi");
  assert.equal(profileName({ slot: 1, plans: ["openai-codex"], ready: true }), "ChatGPT (Codex)");
  assert.equal(profileName({ slot: 1, plans: ["openai-codex", "github-copilot"], ready: true }), "ChatGPT (Codex)");
  assert.equal(profileName({ slot: 2, plans: ["openai-codex", "github-copilot"], ready: true }), "GitHub Copilot");
  assert.equal(profileName({ slot: 1, plans: ["openai-codex", "openai-codex"], ready: true }), "ChatGPT (Codex) 1");
  assert.equal(profileName({ slot: 2, plans: ["openai-codex", "openai-codex"], ready: true }), "ChatGPT (Codex) 2");
  assert.equal(profileName({ slot: 1, plans: ["openai-codex", "github-copilot", "openai-codex"], ready: true }), "ChatGPT (Codex) 1");
  assert.equal(profileName({ slot: 2, plans: ["openai-codex", "github-copilot", "openai-codex"], ready: true }), "GitHub Copilot");
  assert.equal(profileName({ slot: 3, plans: ["openai-codex", "github-copilot", "openai-codex"], ready: true }), "ChatGPT (Codex) 2");

  for (const [provider, company] of [["openai-codex", "OpenAI"], ["github-copilot", "GitHub"], ["google-ai-ultra", "Google"]] as const) {
    assert.equal(piCompany(provider), company);
    assert.deepEqual(piReceives(provider), { zh: `${company}，经由 Pi`, en: `${company}, via Pi` });
  }
  for (const unknown of ["anthropic", "local", "my-openai", "custom", "", null, undefined, "toString"]) {
    assert.equal(piCompany(unknown), null);
    assert.deepEqual(piReceives(unknown), { zh: "Pi 中所选模型的服务商", en: "the provider of the model that Pi uses" });
  }

  const at = await desk(t);
  await at.install("pi");
  at.acts("plan");

  await select(at, { slot: 1, add: "openai-codex" });
  const openai = await at.about("pi");
  assert.deepEqual(openai.models.map(one => [one.model, one.name]), [["openai-codex/pro", "pro"]]);
  assert.equal(openai.notice.says.zh.split("\n").length, 3);
  assert.equal(openai.notice.says.en.split("\n").length, 3);
  assert.match(openai.notice.says.zh, /OpenAI，经由 Pi/);
  assert.match(openai.notice.says.en, /OpenAI, via Pi/);
  assert.match(openai.notice.says.en, /ChatGPT \(Codex\) subscription/);
  assert.doesNotMatch(openai.notice.says.en, /ChatGPT \(Codex\) 1/);
  await at.connect("pi");
  const firstNoticeId = openai.notice.id;

  await select(at, { slot: 2, add: "github-copilot" });
  const github = await at.about("pi");
  assert.equal(github.notice.says.zh.split("\n").length, 3);
  assert.equal(github.notice.says.en.split("\n").length, 3);
  assert.match(github.notice.says.zh, /GitHub，经由 Pi/);
  assert.match(github.notice.says.en, /GitHub, via Pi/);
  assert.match(github.notice.says.en, /GitHub Copilot subscription/);

  await select(at, { slot: 3, add: "google-ai-ultra" });
  const google = await at.about("pi");
  assert.equal(google.notice.says.zh.split("\n").length, 3);
  assert.equal(google.notice.says.en.split("\n").length, 3);
  assert.match(google.notice.says.zh, /Google，经由 Pi/);
  assert.match(google.notice.says.en, /Google, via Pi/);
  assert.match(google.notice.says.en, /Google AI Ultra subscription/);

  // Adding a second openai-codex plan renumbers slot 1 -> "ChatGPT (Codex) 1" and slot 4 -> "ChatGPT (Codex) 2"
  await select(at, { slot: 4, add: "openai-codex" });
  const secondOpenai = await at.about("pi");
  assert.match(secondOpenai.notice.says.en, /ChatGPT \(Codex\) 2 subscription/);
  await select(at, { slot: 1 });
  const firstRenumbered = await at.about("pi");
  assert.match(firstRenumbered.notice.says.en, /ChatGPT \(Codex\) 1 subscription/);
  assert.notEqual(firstRenumbered.notice.id, firstNoticeId, "changed notice text produces a new notice id");
  assert.equal(firstRenumbered.connected, false, "older agreed notice id no longer counts after terms text changes");
  await assert.rejects(
    at.real(at.orbit.me.call(connectProgram, { kind: "pi", notice: firstNoticeId }, { press: at.orbit.press() })),
    { code: "notice-changed" },
  );

  // Slot 0 keeps general words and short model names
  await select(at, { slot: 0 });
  const slot0 = await at.about("pi");
  assert.equal(slot0.notice.says.zh.split("\n").length, 3);
  assert.equal(slot0.notice.says.en.split("\n").length, 3);
  assert.match(slot0.notice.says.zh, /Pi 中所选模型的服务商/);
  assert.match(slot0.notice.says.en, /the provider of the model that Pi uses/);
  assert.doesNotMatch(slot0.notice.says.en, /OpenAI|GitHub|Google/);
  assert.deepEqual(slot0.models.map(one => [one.model, one.name]), [
    ["default", "default"],
    ["openai-codex/pro", "pro"],
    ["anthropic/claude-opus-5-6", "claude-opus-5-6"],
    ["local/small", "small"],
  ]);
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
