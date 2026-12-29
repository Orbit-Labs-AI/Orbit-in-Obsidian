import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clipboard, net, processes, secrets, surroundings,
  type Clipboard, type Net, type Processes, type Secrets, type Surroundings,
} from "../../../src/contracts/services.ts";
import {
  isSideEffectFreeRead, localDoor, outside, plans, runSteps, toolModule, tools, type LocalDoor, type Outside,
} from "../../../src/contracts/tool.ts";
import {
  agentEntry, collection, contract, flag, implement, offer, operation, shape, text, writes, type Context, type Json, type Module,
} from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { drive, start, words } from "../../kernel/review/desk.ts";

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
  replaces: ["team/orbit-quay/operation/legacy.read-log", "team/orbit-quay/operation/QuayOld.ReadLog"],
});
const readEnv = operation({
  ...base("quay.read-env", "Read surroundings"), does: "read", agent: "may", uses: [surroundings],
  input: shape({}), output: shape({ form: text(40) }),
  replaces: ["team/orbit-quay/operation/legacy.read-env"],
});
const clipboardRead = operation({
  ...base("quay.clipboard-read", "Copy from read"), does: "read", agent: "may", uses: [clipboard],
  input: shape({ text: text(200) }), output: shape({ ok: flag() }),
  replaces: ["team/orbit-quay/operation/legacy.clipboard-read"],
});
const processRead = operation({
  ...base("quay.process-read", "Run process from read"), does: "read", agent: "may", uses: [processes],
  input: shape({}), output: shape({ line: text(200) }),
  replaces: ["team/orbit-quay/operation/legacy.process-read"],
});
const netRead = operation({
  ...base("quay.net-read", "Fetch from read"), does: "read", agent: "may", uses: [net],
  input: shape({}), output: shape({ line: text(200) }),
  replaces: ["team/orbit-quay/operation/legacy.net-read"],
});
const netSecretRead = operation({
  ...base("quay.net-secret-read", "Read with net and secrets"), does: "read", agent: "may", uses: [net, secrets],
  input: shape({}), output: shape({ line: text(200) }),
  replaces: ["team/orbit-quay/operation/legacy.net-secret-read"],
});
const neverRead = operation({
  ...base("quay.never-read", "Person-only read"), does: "read", agent: "never",
  input: shape({}), output: shape({ line: text(200) }),
  replaces: ["team/orbit-quay/operation/legacy.never-read"],
});
const neverWrite = operation({
  ...base("quay.never-write", "Person-only write"), does: "write", agent: "never",
  writes: [writes(entries, { create: true })], input: shape({ text: text(200) }), output: shape({ id: text(80) }),
  says: ({ text: value }) => `Write ${value}`,
  replaces: ["team/orbit-quay/operation/legacy.never-write"],
});
const silentWrite = operation({
  ...base("quay.silent-write", "Silent mark"), does: "write", silent: true, agent: "may",
  writes: [writes(deviceMarks, { create: true })], input: shape({ note: text(80) }), output: shape({ id: text(80) }),
  replaces: ["team/orbit-quay/operation/legacy.silent-write"],
});
const record = operation({
  ...base("quay.record", "Record entry"), does: "write", agent: "may",
  writes: [writes(entries, { create: true })], input: shape({ text: text(200) }), output: shape({ id: text(80) }),
  says: ({ text: value }) => `Record ${value}`,
  replaces: ["team/orbit-quay/operation/legacy.record", "team/orbit-quay/operation/quay.read-log"],
});
const aliasA = operation({
  ...base("quay.alias-a", "Alias A"), does: "read", agent: "may",
  input: shape({}), output: shape({ line: text(200) }),
  replaces: ["team/orbit-quay/operation/Quay.Shared"],
});
const aliasB = operation({
  ...base("quay.alias-b", "Alias B"), does: "read", agent: "may",
  input: shape({}), output: shape({ line: text(200) }),
  replaces: ["team/orbit-quay/operation/quay.shared"],
});

const quayModule = contract({
  id: "quay", name: words("Quay"), uses: [clipboard, processes, net, secrets],
  collections: [entries, deviceMarks],
  operations: { readLog, readEnv, clipboardRead, processRead, netRead, netSecretRead, neverRead, neverWrite, silentWrite, record, aliasA, aliasB },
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
  const toolPart = modules.find(({ of }) => of === toolModule);
  assert.ok(toolPart);
  const host = contract({ id: "agent", name: words("test agent"), uses: [agentEntry] });
  const calls = { readLog: 0, clipboardHandler: 0, neverRead: 0, aliasA: 0, aliasB: 0, net: 0, proc: 0 };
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
  const secretsSvc: Secrets = {
    get: async name => name === "gh" ? "tok-1" : undefined,
    set: async () => {},
  };
  const surroundingsSvc: Surroundings = {
    platform: "mac", system: "mac", form: "computer", macKeys: true,
    app: "1.15", language: "en" as const, dark: false, fontSize: 13, timeZone: "UTC", reducedMotion: false, online: true, carrier: null,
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
        neverWrite: (tx, { text: value }) => ({ id: tx.create(entries, { text: value }) }),
        silentWrite: (tx, { note }) => ({ id: tx.create(deviceMarks, { note }) }),
        record: (tx, { text: value }) => ({ id: tx.create(entries, { text: value }) }),
        aliasA: () => { calls.aliasA += 1; return { line: "A" }; },
        aliasB: () => { calls.aliasB += 1; return { line: "B" }; },
      },
    })) }) };

  const { world, device } = await start([
    toolPart,
    quayPart,
    drive(host, ctx => { context = ctx; return {}; }),
  ]);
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
  const mcp = async (toolName: "help" | "read" | "change", args: Record<string, Json>): Promise<McpReply> => {
    const active = doorTake;
    assert.ok(active, "local door is listening");
    const res = await world.finish(active(
      {
        headers: { authorization: `Bearer ${opened.secret}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: toolName, arguments: args } }),
      },
      context.signal,
    ));
    return parseToolResult(res);
  };
  const take = (operationName: string, input: Json, extra: { key?: string; dry?: boolean } = {}, way: "program" | "command-line" | "link" = "command-line") =>
    world.finish(hub.take({ way, agent: "cli-test", session: "s-o1" }, { operation: operationName, input, ...extra }, context.signal));

  return { world, device, context, hub, calls, clip, take, mcp, close: async () => { stop.abort(); await device.close(); } };
}

test("outside read refuses clipboard and process side effects but answers net and secrets reads", { tags: ["tool.programs"] }, async () => {
  const desk = await openQuay();
  try {
    const viaMcp = await desk.mcp("read", { operation: "quay.clipboard-read", input: { text: "clobbered" } });
    assert.equal(viaMcp.ok, false, JSON.stringify(viaMcp));
    assert.match(viaMcp.error ?? "", /剪贴板|clipboard/i);
    assert.doesNotMatch(viaMcp.error ?? "", /网络|network/i);

    const viaAlias = await desk.mcp("read", { operation: "legacy.clipboard-read", input: { text: "clobbered-by-alias" } });
    assert.equal(viaAlias.ok, false, JSON.stringify(viaAlias));

    const viaTake = await desk.take("quay.clipboard-read", { text: "clobbered-by-take" });
    assert.equal(viaTake.ok, false, JSON.stringify(viaTake));
    const viaTakeAlias = await desk.take("legacy.clipboard-read", { text: "clobbered-by-take-alias" });
    assert.equal(viaTakeAlias.ok, false, JSON.stringify(viaTakeAlias));
    const viaDryRead = await desk.take("legacy.clipboard-read", { text: "clobbered-by-dry" }, { dry: true });
    assert.equal(viaDryRead.ok, false, JSON.stringify(viaDryRead));

    const viaProc = await desk.mcp("read", { operation: "legacy.process-read", input: {} });
    assert.equal(viaProc.ok, false, JSON.stringify(viaProc));
    const viaProcTake = await desk.take("quay.process-read", {});
    assert.equal(viaProcTake.ok, false, JSON.stringify(viaProcTake));

    const netSecretViaRead = await desk.mcp("read", { operation: "quay.net-secret-read", input: {} });
    assert.equal(netSecretViaRead.ok, true, JSON.stringify(netSecretViaRead));
    assert.deepEqual(netSecretViaRead.result, { line: "net-secret:tok-1" });
    const netSecretViaTake = await desk.take("legacy.net-secret-read", {});
    assert.equal(netSecretViaTake.ok, true, JSON.stringify(netSecretViaTake));
    assert.deepEqual(netSecretViaTake.result, { line: "net-secret:tok-1" });
    const viaNet = await desk.take("legacy.net-read", {});
    assert.equal(viaNet.ok, true, JSON.stringify(viaNet));
    assert.deepEqual(viaNet.result, { line: "net" });

    assert.equal(desk.clip.text, "original clipboard");
    assert.equal(desk.clip.writes, 0);
    assert.equal(desk.calls.clipboardHandler, 0);
    assert.equal(desk.calls.proc, 0);
    assert.equal(desk.calls.net, 3);

    const pure = await desk.mcp("read", { operation: "legacy.read-log", input: { dock: "north" } });
    assert.equal(pure.ok, true, JSON.stringify(pure));
    const env = await desk.take("legacy.read-env", {});
    assert.equal(env.ok, true, JSON.stringify(env));
    assert.match(tools.read.what.en, /side effect|side-effect/i);
    assert.match(tools.read.what.zh, /副作用/);
    assert.doesNotMatch(tools.read.what.en, /network/i);
    assert.doesNotMatch(tools.read.what.zh, /网络/);
  } finally {
    await desk.close();
  }
});

test("among agent-readable read operations in real contracts, outside read refuses only forge.copy-link and forge.auto-connect", { tags: ["tool.programs"] }, () => {
  const readable = modules.flatMap(({ of }) => Object.values(of.operations ?? {})).filter(op => op.does === "read" && op.agent !== "never");
  assert.ok(readable.length > 200, `expected over 200 readable operations, got ${readable.length}`);
  const refused = readable.filter(op => !isSideEffectFreeRead(op)).map(op => op.id).sort();
  assert.deepEqual(refused, ["forge.auto-connect", "forge.copy-link"]);
  for (const id of ["forge.read", "forge.get-pull", "forge.get-head", "forge.get-repository", "forge.check-note", "forge.retry-connection", "model.local-info"]) {
    assert.ok(readable.some(op => op.id === id && isSideEffectFreeRead(op)), `${id} must stay callable through outside read`);
  }
});

test("outside resolves legacy replaces aliases on take and read and never bypasses canonical guards", { tags: ["tool.programs"] }, async () => {
  const desk = await openQuay();
  try {
    const byTail = await desk.take("legacy.read-log", { dock: "north-1" });
    assert.equal(byTail.ok, true, JSON.stringify(byTail));
    assert.deepEqual(byTail.result, { line: "log:north-1" });

    const byFullReplaces = await desk.take("team/orbit-quay/operation/legacy.read-log", { dock: "north-2" });
    assert.equal(byFullReplaces.ok, true, JSON.stringify(byFullReplaces));
    assert.deepEqual(byFullReplaces.result, { line: "log:north-2" });

    const viaMcpAlias = await desk.mcp("read", { operation: "legacy.read-log", input: { dock: "north-3" } });
    assert.equal(viaMcpAlias.ok, true, JSON.stringify(viaMcpAlias));
    assert.deepEqual(viaMcpAlias.result, { line: "log:north-3" });

    const caseFolded = await desk.mcp("read", { operation: "quayold.readlog", input: { dock: "north-4" } });
    assert.equal(caseFolded.ok, true, JSON.stringify(caseFolded));

    const canonicalWins = await desk.take("quay.read-log", { dock: "canonical" });
    assert.equal(canonicalWins.ok, true, JSON.stringify(canonicalWins));
    assert.deepEqual(canonicalWins.result, { line: "log:canonical" });

    const readLogBefore = desk.calls.readLog;
    const badInput = await desk.take("legacy.read-log", { dock: 123 });
    assert.equal(badInput.ok, false, JSON.stringify(badInput));
    assert.equal(desk.calls.readLog, readLogBefore);

    for (const target of ["legacy.never-read", "legacy.never-write", "legacy.silent-write"]) {
      const direct = await desk.take(target, target === "legacy.never-write" ? { text: "x" } : target === "legacy.silent-write" ? { note: "x" } : {});
      assert.equal(direct.ok, false, target);
      const dry = await desk.take(target, {}, { dry: true });
      assert.equal(dry.ok, false, `dry ${target}`);
      const readTool = await desk.mcp("read", { operation: target, input: {} });
      assert.equal(readTool.ok, false, `read ${target}`);
    }
    assert.equal(desk.calls.neverRead, 0);

    const readToolOnWriteAlias = await desk.mcp("read", { operation: "legacy.record", input: { text: "sneak" } });
    assert.equal(readToolOnWriteAlias.ok, false, JSON.stringify(readToolOnWriteAlias));

    const unknown = await desk.take("legacy.does-not-exist", {});
    assert.equal(unknown.ok, false);
    assert.equal(unknown.code, "unknown");
    const readUnknown = await desk.mcp("read", { operation: "legacy.does-not-exist", input: {} });
    assert.equal(readUnknown.ok, false);

    const exactA = await desk.mcp("read", { operation: "Quay.Shared", input: {} });
    assert.equal(exactA.ok, true, JSON.stringify(exactA));
    assert.deepEqual(exactA.result, { line: "A" });
    const ambiguous = await desk.mcp("read", { operation: "QUAY.SHARED", input: {} });
    assert.equal(ambiguous.ok, false, JSON.stringify(ambiguous));
    assert.equal(ambiguous.code, "ambiguous");
    assert.equal(desk.calls.aliasA, 1);
    assert.equal(desk.calls.aliasB, 0);
    assert.equal([...desk.device.orbit.me.all(entries)].length, 0);
  } finally {
    await desk.close();
  }
});

test("outside change steps resolve legacy aliases to canonical operations and keep dry, never and silent checks", { tags: ["tool.programs"] }, async () => {
  const desk = await openQuay();
  try {
    const rows = () => [...desk.device.orbit.me.all(entries)];

    const viaSteps = await desk.mcp("change", { steps: [{ operation: "legacy.record", input: { text: "from-alias" } }] });
    assert.equal(viaSteps.ok, true, JSON.stringify(viaSteps));
    assert.equal(rows().length, 1);
    const saved = [...desk.device.orbit.me.all(plans)];
    assert.ok(saved.some(row => row.steps[0]?.operation === "quay.record"));

    const firstAlias = await desk.take("legacy.record", { text: "once-only" }, { key: "o1-same-key" });
    assert.equal(firstAlias.ok, true, JSON.stringify(firstAlias));
    const secondCanonical = await desk.take("quay.record", { text: "once-only" }, { key: "o1-same-key" });
    assert.equal(secondCanonical.ok, true, JSON.stringify(secondCanonical));
    assert.equal(rows().length, 2);

    const beforeDry = rows().length;
    const dryWrite = await desk.take("legacy.record", { text: "dry-only" }, { dry: true });
    assert.equal(dryWrite.ok, true, JSON.stringify(dryWrite));
    assert.equal(rows().length, beforeDry);

    for (const bad of ["legacy.silent-write", "legacy.never-write", "legacy.read-log"]) {
      const refused = await desk.take(runSteps.id, { steps: [{ operation: bad, input: bad === "legacy.silent-write" ? { note: "n" } : { text: "t", dock: "d" } }] });
      assert.equal(refused.ok, false, bad);
      assert.equal(refused.code, "not-a-change", bad);
    }
    assert.equal(rows().length, beforeDry);
    assert.equal([...desk.device.orbit.me.all(deviceMarks)].length, 0);
  } finally {
    await desk.close();
  }
});
