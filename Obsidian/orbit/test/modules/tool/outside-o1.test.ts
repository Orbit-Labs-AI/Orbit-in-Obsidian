import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mock, test } from "node:test";
import {
  clipboard, net, processes, secrets, surroundings,
  type Clipboard, type Net, type Processes, type Surroundings,
} from "../../../src/contracts/services.ts";
import {
  accesses, createAccess, declineSteps, deleteAccess, getSteps, isSideEffectFreeRead, localDoor, outside, plans, runSteps,
  toolModule, tools, viewAccess, type LocalDoor, type Outside,
} from "../../../src/contracts/tool.ts";
import {
  agentEntry, collection, contract, flag, implement, offer, operation, shape, text, writes, type Context, type Json, type Module,
} from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { add, drive, fetchTitle, hang, notes, send, stamp, start, words } from "../../kernel/review/desk.ts";
import { createFakeSecrets } from "../../kit/services/secrets.ts";
import { ActiveWorld } from "../../kit/world/world.ts";

const entries = collection({
  id: "quay.entries", feature: "quay.log", key: { id: text(80) }, fields: { text: text(200) },
});
const deviceMarks = collection({
  id: "quay.marks", feature: "quay.log", place: "device", key: { id: text(80) }, fields: { note: text(80) },
});

const base = (id: string, name: string) => ({ id, feature: "quay.log" as const, name: words(name), what: words(name) });

const readLog = operation({
  ...base("quay.read-log", "Read quay log"), does: "read", agent: "may",
  input: shape({ dock: text(80) }), output: shape({ line: text(200) }),
  replaces: ["team/orbit-quay/operation/legacy.read-log"],
});
const readEnv = operation({
  ...base("quay.read-env", "Read surroundings"), does: "read", agent: "may", uses: [surroundings],
  input: shape({}), output: shape({ form: text(40) }),
});
const clipboardRead = operation({
  ...base("quay.clipboard-read", "Copy from read"), does: "read", agent: "may", uses: [clipboard],
  input: shape({ text: text(200) }), output: shape({ ok: flag() }),
});
const processRead = operation({
  ...base("quay.process-read", "Run process from read"), does: "read", agent: "may", uses: [processes],
  input: shape({}), output: shape({ line: text(200) }),
});
const netRead = operation({
  ...base("quay.net-read", "Fetch from read"), does: "read", agent: "may", uses: [net],
  input: shape({}), output: shape({ line: text(200) }),
});
const netSecretRead = operation({
  ...base("quay.net-secret-read", "Read with net and secrets"), does: "read", agent: "may", uses: [net, secrets],
  input: shape({}), output: shape({ line: text(200) }),
});
const neverRead = operation({
  ...base("quay.never-read", "Person-only read"), does: "read", agent: "never",
  input: shape({}), output: shape({ line: text(200) }),
});
const pageOpen = operation({
  ...base("quay.page-open", "Open a page from read"), does: "read", agent: "may", opens: "page",
  input: shape({}), output: shape({ ok: flag() }),
});
const neverWrite = operation({
  ...base("quay.never-write", "Person-only write"), does: "write", agent: "never",
  writes: [writes(entries, { create: true })], input: shape({ text: text(200) }), output: shape({ id: text(80) }),
  says: ({ text: value }) => `Write ${value}`,
});
const silentWrite = operation({
  ...base("quay.silent-write", "Silent mark"), does: "write", silent: true, agent: "may",
  writes: [writes(deviceMarks, { create: true })], input: shape({ note: text(80) }), output: shape({ id: text(80) }),
});
const record = operation({
  ...base("quay.record", "Record entry"), does: "write", agent: "may",
  writes: [writes(entries, { create: true })], input: shape({ text: text(200) }), output: shape({ id: text(80) }),
  says: ({ text: value }) => `Record ${value}`,
  replaces: ["team/orbit-quay/operation/legacy.record"],
});

const quayModule = contract({
  id: "quay", name: words("Quay"), uses: [clipboard, processes, net, secrets],
  collections: [entries, deviceMarks],
  operations: { readLog, readEnv, clipboardRead, processRead, netRead, netSecretRead, neverRead, neverWrite, silentWrite, record, pageOpen },
});

type DoorTake = Parameters<LocalDoor["listen"]>[1];
interface McpReply { ok: boolean; code?: string; error?: string; result?: unknown }

function parseToolResult(res: { status: number; body: string }): McpReply {
  assert.equal(res.status, 200, res.body);
  const rpc = JSON.parse(res.body) as { result?: { isError?: boolean; content?: { text: string }[] }; error?: unknown };
  assert.ok(rpc.result, res.body);
  const textOut = rpc.result.content?.[0]?.text ?? "";
  if (rpc.result.isError) return { ok: false, ...JSON.parse(textOut) as { code: string; error: string } };
  try { return { ok: true, result: JSON.parse(textOut) as unknown }; }
  catch { return { ok: true, result: textOut }; }
}

async function openQuay() {
  // The browser's SHA-256 answers from a thread. On a busy machine the clock of the test would run past every time limit meanwhile.
  const digest = mock.method(crypto.subtle, "digest", async (_: AlgorithmIdentifier, bytes: BufferSource) =>
    new Uint8Array(createHash("sha256").update(new Uint8Array(ArrayBuffer.isView(bytes) ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : bytes)).digest()).buffer);
  const toolPart = modules.find(({ of }) => of === toolModule);
  assert.ok(toolPart);
  const host = contract({ id: "agent", name: words("test agent"), uses: [agentEntry] });
  const calls = { readLog: 0, clipboardHandler: 0, neverRead: 0, net: 0, proc: 0, pageOpen: 0 };
  const clip = { text: "original clipboard", writes: 0 };
  const clipboardSvc: Clipboard = {
    write: async data => { clip.text = data.text; clip.writes += 1; },
  };
  const processesSvc: Processes = {
    run: async () => { calls.proc += 1; return { code: 0, out: new TextEncoder().encode("ran"), err: "" }; },
    open: () => { calls.proc += 1; throw new Error("unexpected process open"); },
  };
  const netSvc: Net = {
    fetch: async () => { calls.net += 1; return { status: 200, headers: {}, body: new Uint8Array() }; },
    open: async () => { calls.net += 1; throw new Error("unexpected net open"); },
    streams: false, online: true,
  };
  const { service: secretsSvc } = createFakeSecrets();
  await secretsSvc.set("gh", "tok-1");
  const surroundingsSvc: Surroundings = {
    platform: "mac", system: "mac", form: "computer", macKeys: true,
    app: "1.15", language: "en", dark: false, fontSize: 13, timeZone: "UTC", reducedMotion: false, online: true, carrier: null,
  };
  let doorTake: DoorTake | null = null;
  const door: LocalDoor = {
    listen: async (_port, take, signal) => {
      doorTake = take;
      signal.addEventListener("abort", () => { if (doorTake === take) doorTake = null; }, { once: true });
      return { port: 45678 };
    },
  };

  let context!: Context;
  const quayPart: Module = { of: quayModule, load: async () => ({ default: implement(quayModule, ctx => ({
    operations: {
      readLog: ({ dock }) => { calls.readLog += 1; return { line: `log:${dock}` }; },
      readEnv: () => ({ form: ctx.use(surroundings).form }),
      clipboardRead: async ({ text: value }) => { calls.clipboardHandler += 1; await ctx.use(clipboard).write({ text: value }); return { ok: true }; },
      processRead: async () => { await ctx.use(processes).run({ program: "echo", args: ["hi"] }, ctx.signal); return { line: "ran" }; },
      netRead: async () => { await ctx.use(net).fetch({ url: "https://example.com", method: "GET", most: 100, why: "test" }, ctx.signal); return { line: "net" }; },
      netSecretRead: async () => {
        const token = await ctx.use(secrets).get("gh");
        await ctx.use(net).fetch({ url: "https://api.example.com", method: "GET", most: 100, why: "test" }, ctx.signal);
        return { line: `net-secret:${token ?? "none"}` };
      },
      neverRead: () => { calls.neverRead += 1; return { line: "person-only" }; },
      pageOpen: () => { calls.pageOpen += 1; return { ok: true }; },
      neverWrite: (tx, { text: value }) => ({ id: tx.create(entries, { text: value }) }),
      silentWrite: (tx, { note }) => ({ id: tx.create(deviceMarks, { note }) }),
      record: (tx, { text: value }) => ({ id: tx.create(entries, { text: value }) }),
    },
  })) }) };

  const { world, device } = await start([
    toolPart,
    quayPart,
    drive(host, ctx => { context = ctx; return {}; }),
  ], "ada", new ActiveWorld());
  await device.close();
  const baseSetup = device.setup.bind(device);
  device.setup = () => {
    const s = baseSetup();
    return {
      ...s,
      environment: { ...s.environment, device: "computer" },
      services: [
        ...(s.services ?? []),
        offer(clipboard, clipboardSvc), offer(processes, processesSvc), offer(net, netSvc),
        offer(surroundings, surroundingsSvc), offer(secrets, secretsSvc), offer(localDoor, door),
      ],
    };
  };
  await device.open();
  await world.finish(device.orbit.part("agent").start());
  await world.finish(device.orbit.part("quay").start());
  await world.finish(device.orbit.part("tool").start());

  const found = Promise.withResolvers<Outside>();
  const off = device.orbit.me.items(outside, ([item]) => { if (item) found.resolve(item.load()); });
  const hub = await world.finish(found.promise);
  off();

  const stop = new AbortController();
  const run = await world.finish(context.work.run({ lane: "now", signal: stop.signal }, async from =>
    context.use(agentEntry).open({
      agent: { id: "mcp-outside", session: "mcp:o1" }, from, signal: stop.signal, bounds: () => ({ yes: true as const }),
    })));
  const opened = await world.finish(hub.open(run, stop.signal));
  const mcp = async (toolName: "help" | "read" | "change", args: Record<string, Json>, secret = opened.secret): Promise<McpReply> => {
    const active = doorTake;
    assert.ok(active, "local door is listening");
    const res = await world.finish(active(
      {
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: toolName, arguments: args } }),
      },
      context.signal,
    ));
    return parseToolResult(res);
  };
  const take = (operationName: string, input: Json, extra: { key?: string; dry?: boolean } = {}, way: "program" | "command-line" | "link" = "command-line") =>
    world.finish(hub.take({ way, agent: "cli-test", session: "s-o1" }, { operation: operationName, input, ...extra }, context.signal));

  return { world, device, context, hub, calls, clip, take, mcp, close: async () => { stop.abort(); await device.close(); digest.mock.restore(); } };
}

test("an old operation name in replaces is refused as unknown in read, take and change", { tags: ["tool.programs"] }, async () => {
  assert.equal(readLog.replaces?.[0], "team/orbit-quay/operation/legacy.read-log");
  assert.equal(record.replaces?.[0], "team/orbit-quay/operation/legacy.record");
  const desk = await openQuay();
  try {
    const viaRead = await desk.mcp("read", { operation: "legacy.read-log", input: { dock: "north" } });
    assert.equal(viaRead.ok, false, JSON.stringify(viaRead));
    assert.equal(viaRead.code, "unknown", JSON.stringify(viaRead));

    const viaTake = await desk.take("legacy.read-log", { dock: "north" });
    assert.equal(viaTake.ok, false, JSON.stringify(viaTake));
    assert.equal(viaTake.code, "unknown", JSON.stringify(viaTake));

    const viaChange = await desk.mcp("change", { steps: [{ operation: "legacy.record", input: { text: "from-old-name" } }] });
    assert.equal(viaChange.ok, false, JSON.stringify(viaChange));
    assert.equal(viaChange.code, "not-a-change", JSON.stringify(viaChange));

    const viaTakeChange = await desk.take(runSteps.id, { steps: [{ operation: "legacy.record", input: { text: "from-old-name" } }] });
    assert.equal(viaTakeChange.ok, false, JSON.stringify(viaTakeChange));
    assert.equal(viaTakeChange.code, "not-a-change", JSON.stringify(viaTakeChange));

    assert.equal(desk.calls.readLog, 0);
    assert.equal([...desk.device.orbit.me.all(entries)].length, 0);
  } finally {
    await desk.close();
  }
});

test("outside read refuses clipboard and process side effects but answers net and secrets reads", { tags: ["tool.programs"] }, async () => {
  const desk = await openQuay();
  try {
    const viaMcp = await desk.mcp("read", { operation: "quay.clipboard-read", input: { text: "clobbered" } });
    assert.equal(viaMcp.ok, false, JSON.stringify(viaMcp));
    assert.match(viaMcp.error ?? "", /剪贴板|clipboard/i);
    assert.doesNotMatch(viaMcp.error ?? "", /网络|network/i);

    const viaTake = await desk.take("quay.clipboard-read", { text: "clobbered-by-take" });
    assert.equal(viaTake.ok, false, JSON.stringify(viaTake));
    const viaDryRead = await desk.take("quay.clipboard-read", { text: "clobbered-by-dry" }, { dry: true });
    assert.equal(viaDryRead.ok, false, JSON.stringify(viaDryRead));

    const viaProc = await desk.mcp("read", { operation: "quay.process-read", input: {} });
    assert.equal(viaProc.ok, false, JSON.stringify(viaProc));
    const viaProcTake = await desk.take("quay.process-read", {});
    assert.equal(viaProcTake.ok, false, JSON.stringify(viaProcTake));

    const viaPage = await desk.mcp("read", { operation: "quay.page-open", input: {} });
    assert.equal(viaPage.ok, false, JSON.stringify(viaPage));
    const viaPageTake = await desk.take("quay.page-open", {});
    assert.equal(viaPageTake.ok, false, JSON.stringify(viaPageTake));
    assert.equal(desk.calls.pageOpen, 0, "a read that opens a page never reaches the handler");

    const netSecretViaRead = await desk.mcp("read", { operation: "quay.net-secret-read", input: {} });
    assert.equal(netSecretViaRead.ok, true, JSON.stringify(netSecretViaRead));
    assert.deepEqual(netSecretViaRead.result, { line: "net-secret:tok-1" });
    const netSecretViaTake = await desk.take("quay.net-secret-read", {});
    assert.equal(netSecretViaTake.ok, true, JSON.stringify(netSecretViaTake));
    assert.deepEqual(netSecretViaTake.result, { line: "net-secret:tok-1" });
    const viaNet = await desk.take("quay.net-read", {});
    assert.equal(viaNet.ok, true, JSON.stringify(viaNet));
    assert.deepEqual(viaNet.result, { line: "net" });

    assert.equal(desk.clip.text, "original clipboard");
    assert.equal(desk.clip.writes, 0);
    assert.equal(desk.calls.clipboardHandler, 0);
    assert.equal(desk.calls.proc, 0);
    assert.equal(desk.calls.net, 3);

    const pure = await desk.mcp("read", { operation: "quay.read-log", input: { dock: "north" } });
    assert.equal(pure.ok, true, JSON.stringify(pure));
    const env = await desk.take("quay.read-env", {});
    assert.equal(env.ok, true, JSON.stringify(env));
    assert.match(tools.read.what.en, /side effect|side-effect/i);
    assert.match(tools.read.what.zh, /副作用/);
    assert.doesNotMatch(tools.read.what.en, /network|legacy|old name/i);
    assert.doesNotMatch(tools.read.what.zh, /网络|旧名称/);
  } finally {
    await desk.close();
  }
});

test("among agent-readable read operations in real contracts, outside read refuses acting reads and page or setting openers", { tags: ["tool.programs"] }, () => {
  const readable = modules.flatMap(({ of }) => Object.values(of.operations ?? {})).filter(op => op.does === "read" && op.agent !== "never");
  assert.ok(readable.length > 200, `expected over 200 readable operations, got ${readable.length}`);
  const refused = readable.filter(op => !isSideEffectFreeRead(op)).map(op => op.id).sort();
  assert.deepEqual(refused, [
    "comment.open", "comment.toggle-margin", "compose.open", "config.open", "embed.open-here", "embed.open-picker",
    "forge.auto-connect", "forge.copy-link", "identity.open", "identity.open-members", "mention.open-convert",
    "mention.open-name", "mention.show-place", "property.open", "split.open-folder-picker", "split.open-history", "split.open-reason",
    "transfer.open",
  ]);
  for (const id of ["forge.read", "forge.get-pull", "forge.get-head", "forge.get-repository", "forge.check-note", "forge.retry-connection", "model.local-info", "split.inspect-path"]) {
    assert.ok(readable.some(op => op.id === id && isSideEffectFreeRead(op)), `${id} must stay callable through outside read`);
  }
});

test("outside canonical ids keep authorization, never, silent, read-only and dry checks", { tags: ["tool.programs"] }, async () => {
  const desk = await openQuay();
  try {
    const canonical = await desk.take("quay.read-log", { dock: "canonical" });
    assert.equal(canonical.ok, true, JSON.stringify(canonical));
    assert.deepEqual(canonical.result, { line: "log:canonical" });

    const readLogBefore = desk.calls.readLog;
    const badInput = await desk.take("quay.read-log", { dock: 123 });
    assert.equal(badInput.ok, false, JSON.stringify(badInput));
    assert.equal(desk.calls.readLog, readLogBefore);

    for (const target of ["quay.never-read", "quay.never-write", "quay.silent-write"]) {
      const input = target === "quay.never-write" ? { text: "x" } : target === "quay.silent-write" ? { note: "x" } : {};
      const direct = await desk.take(target, input);
      assert.equal(direct.ok, false, target);
      assert.equal(direct.code, "not-allowed", target);
      const dry = await desk.take(target, {}, { dry: true });
      assert.equal(dry.ok, false, `dry ${target}`);
      const readTool = await desk.mcp("read", { operation: target, input: {} });
      assert.equal(readTool.ok, false, `read ${target}`);
    }
    assert.equal(desk.calls.neverRead, 0);

    const readToolOnWrite = await desk.mcp("read", { operation: "quay.record", input: { text: "sneak" } });
    assert.equal(readToolOnWrite.ok, false, JSON.stringify(readToolOnWrite));

    const unknown = await desk.take("quay.does-not-exist", {});
    assert.equal(unknown.ok, false);
    assert.equal(unknown.code, "unknown");
    const readUnknown = await desk.mcp("read", { operation: "quay.does-not-exist", input: {} });
    assert.equal(readUnknown.ok, false);
    assert.equal(readUnknown.code, "unknown");
    assert.equal([...desk.device.orbit.me.all(entries)].length, 0);
  } finally {
    await desk.close();
  }
});

test("a late MCP decision can be checked by plan and a retry never repeats a completed step", { tags: ["tool.programs", "tool.changes"] }, async () => {
  const desk = await openQuay();
  try {
    const { orbit } = desk.device;
    const args = { steps: [
      { operation: record.id, input: { text: "once" } },
      { operation: send.id, input: { id: "dispatch" } },
    ] };
    const first = await desk.mcp("change", args);
    const [waiting] = orbit.me.all(plans);
    assert.equal(waiting?.state, "waits");
    assert.equal((first.result as { plan?: string }).plan, waiting.plan);
    const input = { plan: waiting.plan };
    const check = () => desk.mcp("read", { operation: getSteps.id, input });
    assert.equal(((await check()).result as { state: string }).state, "waits");
    assert.equal((await desk.take(getSteps.id, input)).ok, false);
    await desk.world.run(desk.world.now + 10 * 60_000);
    const retry = await desk.mcp("change", args);
    assert.equal((retry.result as { plan?: string }).plan, waiting.plan);
    await desk.world.finish(orbit.me.call(declineSteps, input, { press: orbit.press() }));
    assert.equal(((await check()).result as { state: string }).state, "declined");
    await desk.world.run(desk.world.now + 60_000);
    assert.equal(((await desk.mcp("change", args)).result as { state: string }).state, "declined");
    assert.equal([...orbit.me.all(entries)].length, 1);
    assert.equal([...orbit.me.all(plans)].length, 1);

    await desk.world.run(desk.world.now + 86_400_000);
    const tomorrow = await desk.mcp("change", args);
    assert.equal([...orbit.me.all(entries)].length, 2, "the same script can start at request 1 again tomorrow");
    const next = getSteps.input.check({ plan: (tomorrow.result as { plan: string }).plan }, "input");
    assert.notEqual(next.plan, waiting.plan);
    await desk.world.finish(orbit.me.call(declineSteps, next, { press: orbit.press() }));
  } finally { await desk.close(); }
});

test("disconnect after an MCP deadline stops only that program's pending change", { tags: ["tool.programs", "tool.changes"] }, async () => {
  const desk = await openQuay();
  try {
    const { world, device: { orbit } } = desk;
    const { me } = orbit;
    const connect = async (agent: string) => {
      const { out } = await world.finish(me.call(createAccess, { agent, name: agent }, { press: orbit.press() }));
      const { out: { secret } } = await world.finish(me.call(viewAccess, out, { press: orbit.press() }));
      return {
        secret,
        disconnect: () => world.finish(me.call(deleteAccess, out, { expect: me.get(accesses, out.access)!.$.revision, press: orbit.press() })),
      };
    };
    const north = await connect("north");
    const south = await connect("south");
    const { out: { id } } = await world.finish(me.call(add, { title: "Unstamped" }));
    const args = { steps: [
      { operation: record.id, input: { text: "once per program" } },
      { operation: stamp.id, input: { id }, expect: [me.get(notes, id)!.$.revision] },
    ] };
    const wait = async (secret: string) => {
      const reply = await desk.mcp("change", args, secret);
      const result = reply.result as { state: string; plan: string };
      assert.equal(result.state, "waits");
      return getSteps.input.check({ plan: result.plan }, "input");
    };
    const first = await wait(north.secret);
    const other = await wait(south.secret);
    assert.equal((await wait(north.secret)).plan, first.plan, "a retry joins the pending change");
    await north.disconnect();
    assert.equal(me.get(plans, first.plan)?.state, "over");
    assert.equal(me.get(plans, other.plan)?.state, "waits");
    await world.finish(me.call(declineSteps, other, { press: orbit.press() }));
    await south.disconnect();
    assert.equal(me.get(plans, other.plan)?.state, "declined");
    await connect("north");
    assert.equal([...me.all(plans)].length, 2, "reconnecting does not repeat a change");
    assert.equal([...me.all(entries)].length, 2, "completed steps stay and never run twice");
  } finally { await desk.close(); }
});

test("an MCP deadline before the first plan directs the caller to Orbit, not to retry or look up a missing ID", { tags: ["tool.programs"] }, async () => {
  const desk = await openQuay();
  try {
    const { me } = desk.device.orbit;
    const { out: { id } } = await desk.world.finish(me.call(add, { title: "Slow preview" }));
    hang.look = () => desk.world.pause(50_000).then(() => "Revised");
    const reply = await desk.mcp("change", { steps: [
      { operation: fetchTitle.id, input: { id }, expect: [me.get(notes, id)!.$.revision] },
    ] });
    assert.equal([...me.all(plans)].length, 0);
    const result = reply.result as { plan?: string; note: string };
    assert.equal(result.plan, undefined);
    assert.match(result.note, /no plan/i);
    assert.match(result.note, /Orbit/);
    assert.match(result.note, /do not (?:send|resubmit|retry)/i);
    assert.doesNotMatch(result.note, /tool\.get-steps/);
  } finally {
    hang.look = undefined;
    await desk.close();
  }
});

test("outside change steps run canonical writes and refuse silent, person-only and read steps", { tags: ["tool.programs"] }, async () => {
  const desk = await openQuay();
  try {
    const rows = () => [...desk.device.orbit.me.all(entries)];

    const viaSteps = await desk.mcp("change", { steps: [{ operation: "quay.record", input: { text: "direct" } }] });
    assert.equal(viaSteps.ok, true, JSON.stringify(viaSteps));
    assert.equal(rows().length, 1);
    const saved = [...desk.device.orbit.me.all(plans)];
    assert.ok(saved.some(row => row.steps[0]?.operation === "quay.record"));

    const first = await desk.take("quay.record", { text: "once-only" }, { key: "o1-same-key" });
    assert.equal(first.ok, true, JSON.stringify(first));
    const second = await desk.take("quay.record", { text: "once-only" }, { key: "o1-same-key" });
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(rows().length, 2);

    const beforeDry = rows().length;
    const dryWrite = await desk.take("quay.record", { text: "dry-only" }, { dry: true });
    assert.equal(dryWrite.ok, true, JSON.stringify(dryWrite));
    assert.equal(rows().length, beforeDry);

    for (const bad of ["quay.silent-write", "quay.never-write", "quay.read-log"]) {
      const refused = await desk.take(runSteps.id, { steps: [{ operation: bad, input: bad === "quay.silent-write" ? { note: "n" } : { text: "t", dock: "d" } }] });
      assert.equal(refused.ok, false, bad);
      assert.equal(refused.code, "not-a-change", bad);
    }
    assert.equal(rows().length, beforeDry);
    assert.equal([...desk.device.orbit.me.all(deviceMarks)].length, 0);
  } finally {
    await desk.close();
  }
});
