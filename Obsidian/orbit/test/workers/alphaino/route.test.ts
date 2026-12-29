import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { Worker } from "node:worker_threads";
import { build } from "esbuild";
import { MemoryStorage, type StorageWrite } from "@earendil-works/pi-durable";
import { GOOGLE_MODELS } from "@earendil-works/pi-ai/providers/google.models";
import { STREAM_WINDOW_BYTES, SUPPORTED_WORKER_ROUTES, type HostRefusalReason, type ModelRoute } from "../../../src/shared/model/exchange.ts";
import { createWorker } from "../../../src/workers/alphaino/owner.ts";
import type { Command, WorkerEvent } from "../../../src/workers/alphaino/protocol.ts";
import { evaluateUsageCounts, type ReportedCounts } from "../../../src/workers/alphaino/route.ts";
import { workerBundle } from "./probe.ts";

const scope = { vaultId: "route-lab", agentId: "one" };
const neon = "google/gemini-4-neon";
const flash = "google/gemini-2.5-flash";
const gemma = "google/gemma-4-31b-it";
const googleRoute = (overrides: Partial<ModelRoute> = {}): ModelRoute => ({
  handle: "handle:test-google",
  model: neon,
  level: "high",
  longest: 2000,
  method: "api-key",
  ...overrides,
});

const enc = new TextEncoder();
const sseData = (payload: object) => enc.encode(`data: ${JSON.stringify(payload)}\n\n`);

class Disk extends MemoryStorage {
  readonly writes: (readonly StorageWrite[])[] = [];

  constructor(saved: Disk["writes"] = []) {
    super();
    for (const writes of saved) {
      this.prepareCommit(writes).apply();
      this.writes.push(writes);
    }
  }

  override commit(...[batches, receive, context]: Parameters<MemoryStorage["commit"]>) {
    return super.commit(batches, (index, seq) => {
      this.writes.push(structuredClone(batches[index]!));
      receive(index, seq);
    }, context);
  }
}

function lab() {
  const locks = new Set<string>();
  const disks = new Map<string, Disk>();
  function worker() {
    const events: WorkerEvent[] = [];
    const waiters: (() => void)[] = [];
    const send = createWorker({
      send(event) {
        events.push(structuredClone(event));
        while (waiters.length) waiters.shift()!();
      },
      async open(name) {
        const disk = new Disk(disks.get(name)?.writes);
        disks.set(name, disk);
        return disk;
      },
      async own(name, use) {
        if (locks.has(name)) return use(false);
        locks.add(name);
        try {
          await use(true);
        } finally {
          locks.delete(name);
        }
      },
    });

    async function nextAny(): Promise<WorkerEvent> {
      while (!events.length) await new Promise<void>(resolve => { waiters.push(resolve); });
      return events.shift()!;
    }

    async function next<K extends WorkerEvent["kind"]>(kind: K): Promise<Extract<WorkerEvent, { kind: K }>> {
      const event = await nextAny();
      assert.equal(event.kind, kind, JSON.stringify(event).slice(0, 300));
      return event as Extract<WorkerEvent, { kind: K }>;
    }

    async function collectUntil<K extends WorkerEvent["kind"]>(kind: K) {
      const seen: WorkerEvent[] = [];
      for (;;) {
        const event = await nextAny();
        seen.push(event);
        if (event.kind === kind) return { seen, last: event as Extract<WorkerEvent, { kind: K }> };
      }
    }

    return {
      send, next, nextAny, collectUntil, events,
      async open(ids = scope) {
        send({ kind: "open", ...ids });
        await next("ready");
      },
      async close() {
        send({ kind: "close" });
        await next("closed");
        assert.equal(events.length, 0);
      },
    };
  }
  return { worker, disks, locks };
}

test("supported worker routes advertise google-generative-ai api-key honestly", { tags: ["model.why-not", "alphaino.program"] }, () => {
  assert.ok(SUPPORTED_WORKER_ROUTES.some(route =>
    route.provider === "google" && route.api === "google-generative-ai" && route.methods.includes("api-key")));
});

test("google route streams deltas through real pi-ai, carries only scoped payload and reports exact usage", { tags: ["alphaino.program", "alphaino.live-answer", "model.usage", "model.thinking", "model.longest-answer"] }, async () => {
  const { worker } = lab();
  const peer = worker();
  await peer.open();
  const route = googleRoute();
  peer.send({ kind: "submit", callId: "g1", revision: "r1", model: route.model, text: "How do whales sleep?", route });
  const accepted = await peer.next("accepted");
  assert.equal(accepted.callId, "g1");

  const req = await peer.next("send");
  assert.equal(req.callId, "g1");
  assert.equal(req.handle, route.handle);
  assert.equal(req.model, neon);
  assert.equal(req.api, "google-generative-ai");
  assert.deepEqual(req.headers, {});
  assert.equal(req.bytes, enc.encode(req.body).byteLength);
  assert.equal(req.body.includes("https://"), false);
  assert.equal(req.body.includes("x-goog-api-key"), false);
  assert.equal(req.body.includes("orbit-host-injected"), false);
  const body = JSON.parse(req.body);
  assert.equal(body.generationConfig?.maxOutputTokens, 2000);
  assert.equal(body.generationConfig?.thinkingConfig?.thinkingLevel, "HIGH");
  assert.ok(JSON.stringify(body.contents).includes("How do whales sleep?"));

  peer.send({ kind: "status", exchangeId: req.exchangeId, status: 200, contentType: "text/event-stream" });
  const chunks = [
    sseData({ candidates: [{ content: { role: "model", parts: [{ text: "thinking...", thought: true }] } }] }),
    sseData({ candidates: [{ content: { role: "model", parts: [{ text: "Whales " }] } }] }),
    sseData({
      candidates: [{ content: { role: "model", parts: [{ text: "sleep half at a time." }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 12, cachedContentTokenCount: 2, candidatesTokenCount: 6, thoughtsTokenCount: 1, totalTokenCount: 19 },
    }),
  ];
  const totalBytes = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  for (const chunk of chunks) peer.send({ kind: "bytes", exchangeId: req.exchangeId, bytes: chunk });
  peer.send({ kind: "end", exchangeId: req.exchangeId });

  const { seen, last: settled } = await peer.collectUntil("settled");
  assert.equal(settled.status, "done");
  assert.equal(settled.text, "Whales sleep half at a time.");
  assert.equal("cut" in settled, false);
  const drafts = seen.filter((e): e is Extract<WorkerEvent, { kind: "draft" }> => e.kind === "draft");
  assert.equal(drafts.map(d => d.text).join(""), "Whales sleep half at a time.");
  const readBytes = seen.filter((e): e is Extract<WorkerEvent, { kind: "read" }> => e.kind === "read").reduce((sum, r) => sum + r.bytes, 0);
  assert.equal(readBytes, totalBytes);

  const usedIndex = seen.findIndex(e => e.kind === "used");
  const settledIndex = seen.findIndex(e => e.kind === "settled");
  assert.ok(usedIndex >= 0 && usedIndex < settledIndex);
  const used = seen[usedIndex] as Extract<WorkerEvent, { kind: "used" }>;
  assert.equal(used.exchangeId, req.exchangeId);
  assert.equal(used.usage.status, "known");
  assert.equal(used.usage.read, 10);
  assert.equal(used.usage.reread, 2);
  assert.equal(used.usage.cacheWrite, 0);
  assert.equal(used.usage.written, 7);
  assert.equal(used.usage.thinking, 1);
  assert.equal(typeof used.usage.costMicrodollars, "number");
  assert.ok(used.usage.costMicrodollars! > 0);
  assert.deepEqual(used.evidence, {
    streamComplete: true, producedText: true, producedThinking: true, producedToolCall: false, stopReason: "stop",
  });
  await peer.close();
});

test("unpriced google model reports costMicrodollars null rather than zero", { tags: ["model.usage"] }, async () => {
  const { worker } = lab();
  const peer = worker();
  await peer.open();
  const route = googleRoute({ model: gemma, level: "high", longest: 1000 });
  peer.send({ kind: "submit", callId: "g-free", revision: "r1", model: route.model, text: "Hello", route });
  await peer.next("accepted");
  const req = await peer.next("send");
  peer.send({ kind: "status", exchangeId: req.exchangeId, status: 200 });
  peer.send({
    kind: "bytes",
    exchangeId: req.exchangeId,
    bytes: sseData({
      candidates: [{ content: { role: "model", parts: [{ text: "Hi" }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3, totalTokenCount: 13 },
    }),
  });
  peer.send({ kind: "end", exchangeId: req.exchangeId });
  const { seen, last } = await peer.collectUntil("settled");
  assert.equal(last.status, "done");
  const used = seen.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
  assert.equal(used.usage.status, "known");
  assert.equal(used.usage.costMicrodollars, null);
  await peer.close();
});

test("missing, input-only, zero-after-output, partial breakdown, empty-zero and corrupt usage are reported honestly as unknown", { tags: ["model.usage"] }, async () => {
  const cases: readonly {
    id: string;
    parts?: readonly Record<string, unknown>[];
    usageMetadata?: Record<string, unknown>;
    expectedReason: "missing" | "partial-output" | "zero-after-output" | "ambiguous";
  }[] = [
    { id: "u-missing", expectedReason: "missing" },
    { id: "u-partial", usageMetadata: { promptTokenCount: 12 }, expectedReason: "partial-output" },
    { id: "u-zero", usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 0, totalTokenCount: 12 }, expectedReason: "zero-after-output" },
    { id: "u-empty-zero", parts: [{ text: "" }], usageMetadata: { promptTokenCount: 32, candidatesTokenCount: 0, thoughtsTokenCount: 0, totalTokenCount: 32 }, expectedReason: "missing" },
    { id: "u-thinking-only-after-text", usageMetadata: { promptTokenCount: 30, thoughtsTokenCount: 3, totalTokenCount: 43 }, expectedReason: "partial-output" },
    { id: "u-thinking-only-matching-total", usageMetadata: { promptTokenCount: 30, thoughtsTokenCount: 3, totalTokenCount: 33 }, expectedReason: "partial-output" },
    { id: "u-zero-candidates-after-text", usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 0, thoughtsTokenCount: 5, totalTokenCount: 35 }, expectedReason: "zero-after-output" },
    { id: "u-missing-thoughts-after-thinking", parts: [{ text: "plan", thought: true }, { text: "Pong" }], usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 10, totalTokenCount: 40 }, expectedReason: "partial-output" },
    { id: "u-total-gt", usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 10, totalTokenCount: 50 }, expectedReason: "ambiguous" },
    { id: "u-neg", usageMetadata: { promptTokenCount: -1, candidatesTokenCount: 5 }, expectedReason: "ambiguous" },
    { id: "u-cached-gt", usageMetadata: { promptTokenCount: 5, cachedContentTokenCount: 8, candidatesTokenCount: 4 }, expectedReason: "ambiguous" },
    { id: "u-total-lt", usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 12 }, expectedReason: "ambiguous" },
  ];

  const { worker } = lab();
  const peer = worker();
  await peer.open();
  for (const item of cases) {
    const route = googleRoute();
    peer.send({ kind: "submit", callId: item.id, revision: "r1", model: route.model, text: "Ping", route });
    await peer.next("accepted");
    const req = await peer.next("send");
    peer.send({ kind: "status", exchangeId: req.exchangeId, status: 200 });
    peer.send({
      kind: "bytes",
      exchangeId: req.exchangeId,
      bytes: sseData({
        candidates: [{ content: { role: "model", parts: item.parts ?? [{ text: "Pong" }] }, finishReason: "STOP" }],
        ...(item.usageMetadata ? { usageMetadata: item.usageMetadata } : {}),
      }),
    });
    peer.send({ kind: "end", exchangeId: req.exchangeId });
    const { seen, last } = await peer.collectUntil("settled");
    assert.equal(last.status, "done");
    const used = seen.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
    assert.deepEqual(used.usage, { status: "unknown", reason: item.expectedReason }, item.id);
  }
  await peer.close();
});

test("evaluateUsageCounts enforces completeness across split and combined count shapes for Google, Anthropic and OpenAI", { tags: ["model.usage"] }, () => {
  const model = GOOGLE_MODELS["gemini-4-neon"]!;
  const evidence = (overrides: Partial<{ streamComplete: boolean; producedText: boolean; producedThinking: boolean; producedToolCall: boolean; stopReason: "stop" | "length" | "toolUse" | "aborted" | "error" }> = {}) => ({
    streamComplete: true,
    producedText: true,
    producedThinking: false,
    producedToolCall: false,
    stopReason: "stop" as const,
    ...overrides,
  });
  const reported = (input: number, output: number, cacheRead = 0, cacheWrite = 0, total = 0.001) => ({
    input,
    output,
    cacheRead,
    cacheWrite,
    totalTokens: input + output + cacheRead + cacheWrite,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total },
  });

  const anthropicCacheHit = evaluateUsageCounts(
    { read: 0, reread: 500, cacheWrite: 20, written: 45 },
    evidence({ producedThinking: true }),
    model,
    reported(0, 45, 500, 20, 0.002),
  );
  assert.deepEqual(anthropicCacheHit, { status: "known", read: 0, reread: 500, cacheWrite: 20, written: 45, thinking: 0, costMicrodollars: 2000 });

  const openaiComplete = evaluateUsageCounts(
    { input: 100, reread: 20, cacheWrite: 0, written: 40, thinking: 10, total: 140 },
    evidence({ producedThinking: true }),
    model,
    reported(80, 40, 20, 0, 0.003),
  );
  assert.deepEqual(openaiComplete, { status: "known", read: 80, reread: 20, cacheWrite: 0, written: 40, thinking: 10, costMicrodollars: 3000 });

  const googleThinkingOnly = evaluateUsageCounts(
    { input: 30, thinking: 100, total: 130 },
    evidence({ producedText: false, producedThinking: true, stopReason: "length" }),
    model,
    reported(30, 100, 0, 0, 0.004),
  );
  assert.deepEqual(googleThinkingOnly, { status: "known", read: 30, reread: 0, cacheWrite: 0, written: 100, thinking: 100, costMicrodollars: 4000 });

  const bad: readonly [string, ReportedCounts | undefined, ReturnType<typeof evidence>, ReturnType<typeof reported>, string][] = [
    ["anthropic missing final output", { read: 100, reread: 10, cacheWrite: 5 }, evidence(), reported(100, 0, 10, 5), "partial-output"],
    ["anthropic zero written after text", { read: 32, written: 0 }, evidence(), reported(32, 0), "zero-after-output"],
    ["anthropic zero written on empty output", { read: 32, written: 0 }, evidence({ producedText: false }), reported(32, 0), "missing"],
    ["openai zero written on empty output", { input: 32, written: 0, total: 32 }, evidence({ producedText: false }), reported(32, 0), "missing"],
    ["openai unexplained total gap", { input: 30, written: 10, total: 50 }, evidence(), reported(30, 10), "ambiguous"],
    ["openai thinking exceeds written", { input: 30, written: 10, thinking: 12, total: 40 }, evidence(), reported(30, 10), "ambiguous"],
    ["openai cache exceeds input", { input: 10, reread: 8, cacheWrite: 5, written: 4, total: 14 }, evidence(), reported(0, 4, 8, 5), "ambiguous"],
    ["cacheWrite mismatch with pi-ai", { read: 10, reread: 0, cacheWrite: 5, written: 4 }, evidence(), reported(10, 4, 0, 0), "ambiguous"],
    ["google missing answer count with visible text", { input: 30, thinking: 3, total: 43 }, evidence(), reported(30, 3), "partial-output"],
    ["google missing thinking count with visible thought", { input: 30, answer: 10, total: 40 }, evidence({ producedThinking: true }), reported(30, 10), "partial-output"],
    ["google total exceeds parts", { input: 30, answer: 10, total: 50 }, evidence(), reported(30, 10), "ambiguous"],
  ];
  for (const [label, counts, ev, rep, reason] of bad) {
    assert.deepEqual(evaluateUsageCounts(counts, ev, model, rep), { status: "unknown", reason }, label);
  }
});

test("multi-turn tool call with input-only usage parks, survives worker restart and runs turn two with real pi-ai", { tags: ["alphaino.program", "agent.once", "model.usage"] }, async () => {
  const { worker, locks } = lab();
  const first = worker();
  await first.open();
  const route = googleRoute({ model: flash, level: "off", longest: 1500 });
  first.send({ kind: "submit", callId: "t1", revision: "r1", model: route.model, text: "Mark note", route });
  const receipt = await first.next("accepted");
  const req1 = await first.next("send");
  const body1 = JSON.parse(req1.body);
  assert.equal(body1.generationConfig?.thinkingConfig?.thinkingBudget, 0);

  first.send({ kind: "status", exchangeId: req1.exchangeId, status: 200 });
  first.send({
    kind: "bytes",
    exchangeId: req1.exchangeId,
    bytes: sseData({
      candidates: [{
        content: {
          role: "model",
          parts: [{ functionCall: { id: "fc_1", name: "invoke", args: { operation: "sample.mark", input: { id: "n1" } } } }],
        },
        finishReason: "STOP",
      }],
      usageMetadata: { promptTokenCount: 15 },
    }),
  });
  first.send({ kind: "end", exchangeId: req1.exchangeId });

  const { seen: turn1Seen, last: waiting } = await first.collectUntil("waiting");
  const used1 = turn1Seen.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
  assert.deepEqual(used1.usage, { status: "unknown", reason: "partial-output" });
  assert.equal(used1.evidence.producedToolCall, true);
  assert.equal(waiting.operation, "sample.mark");
  assert.deepEqual(waiting.input, { id: "n1" });
  await first.close();
  assert.equal(locks.size, 0);

  const second = worker();
  await second.open();
  assert.deepEqual(await second.next("accepted"), receipt);
  const restored = await second.next("waiting");
  assert.equal(restored.taskId, waiting.taskId);
  assert.notEqual(restored.ticket, waiting.ticket);
  second.send({ kind: "decide", callId: restored.callId, taskId: restored.taskId, ticket: restored.ticket, allow: true });
  const invoke = await second.next("invoke");
  second.send({ kind: "result", exchangeId: invoke.exchangeId, text: "marked", isError: false });

  const req2 = await second.next("send");
  assert.notEqual(req2.exchangeId, req1.exchangeId);
  assert.equal(req2.handle, route.handle);
  assert.ok(req2.body.includes("marked"));
  second.send({ kind: "status", exchangeId: req2.exchangeId, status: 200 });
  second.send({
    kind: "bytes",
    exchangeId: req2.exchangeId,
    bytes: sseData({
      candidates: [{ content: { role: "model", parts: [{ text: "All marked." }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 4, totalTokenCount: 29 },
    }),
  });
  second.send({ kind: "end", exchangeId: req2.exchangeId });
  const { seen: turn2Seen, last: settled } = await second.collectUntil("settled");
  assert.equal(settled.status, "done");
  assert.equal(settled.text, "All marked.");
  const used2 = turn2Seen.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
  assert.equal(used2.usage.status, "known");
  assert.equal(used2.usage.written, 4);
  await second.close();
});

test("crash or close during an active routed send leaves an inspectable unknown outcome without replay", { tags: ["agent.once", "alphaino.program"] }, async () => {
  const { worker, disks } = lab();
  const first = worker();
  await first.open();
  const route = googleRoute();
  first.send({ kind: "submit", callId: "crash-1", revision: "r1", model: route.model, text: "Wait", route });
  const receipt = await first.next("accepted");
  const req = await first.next("send");
  first.send({ kind: "status", exchangeId: req.exchangeId, status: 200 });
  first.send({
    kind: "bytes",
    exchangeId: req.exchangeId,
    bytes: sseData({ candidates: [{ content: { role: "model", parts: [{ text: "Partial " }] } }] }),
  });
  await first.collectUntil("draft");

  const [name, disk] = [...disks][0]!;
  const snapshot = new Disk(disk.writes);
  first.send({ kind: "close" });
  const abort = await first.next("abort");
  assert.equal(abort.exchangeId, req.exchangeId);
  await first.next("closed");
  disks.set(name, snapshot);

  const reopened = worker();
  await reopened.open();
  assert.deepEqual(await reopened.next("accepted"), receipt);
  const settled = await reopened.next("settled");
  assert.equal(settled.status, "unknown");
  assert.equal(settled.effect, "model");
  await reopened.close();
});

test("cancel mid-stream emits abort once, reports interrupted usage and settles cancelled", { tags: ["agent.stop", "model.usage"] }, async () => {
  const { worker } = lab();
  const peer = worker();
  await peer.open();
  const route = googleRoute();
  peer.send({ kind: "submit", callId: "stop-1", revision: "r1", model: route.model, text: "Stream", route });
  await peer.next("accepted");
  const req = await peer.next("send");
  peer.send({ kind: "status", exchangeId: req.exchangeId, status: 200 });
  peer.send({
    kind: "bytes",
    exchangeId: req.exchangeId,
    bytes: sseData({ candidates: [{ content: { role: "model", parts: [{ text: "Half" }] } }] }),
  });
  await peer.collectUntil("draft");

  peer.send({ kind: "cancel", callId: "stop-1" });
  const { seen, last } = await peer.collectUntil("settled");
  assert.equal(last.status, "cancelled");
  const aborts = seen.filter(e => e.kind === "abort");
  assert.equal(aborts.length, 1);
  assert.equal((aborts[0] as Extract<WorkerEvent, { kind: "abort" }>).exchangeId, req.exchangeId);
  const used = seen.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
  assert.deepEqual(used.usage, { status: "unknown", reason: "interrupted" });
  peer.send({ kind: "bytes", exchangeId: req.exchangeId, bytes: enc.encode("late") });
  assert.equal((await peer.next("refused")).reason, "stale");
  await peer.close();
});

test("host refusal and non-2xx status fail honestly without leaking provider text in events or stored records", { tags: ["model.why-not", "model.usage"] }, async () => {
  const { worker, disks } = lab();
  const peer = worker();
  await peer.open();
  const route = googleRoute();

  peer.send({ kind: "submit", callId: "no-1", revision: "r1", model: route.model, text: "Budget?", route });
  const r1 = await peer.next("accepted");
  const req1 = await peer.next("send");
  const why: HostRefusalReason = "month-limit";
  peer.send({ kind: "no", exchangeId: req1.exchangeId, reason: why });
  const { seen: s1, last: settled1 } = await peer.collectUntil("settled");
  assert.equal(settled1.status, "failed");
  assert.equal(settled1.reason, "month-limit");
  assert.equal(s1.some(e => e.kind === "abort"), false);
  peer.send({ kind: "submit", callId: "no-1", revision: "r1", model: route.model, text: "Budget?", route });
  assert.deepEqual(await peer.next("accepted"), r1);
  assert.deepEqual(await peer.next("settled"), settled1);

  peer.send({ kind: "submit", callId: "err-429", revision: "r1", model: route.model, text: "Rate?", route });
  await peer.next("accepted");
  const req2 = await peer.next("send");
  peer.send({ kind: "status", exchangeId: req2.exchangeId, status: 429, contentType: "application/json" });
  peer.send({ kind: "bytes", exchangeId: req2.exchangeId, bytes: enc.encode('{"error":{"message":"SECRET_ECHO_NEVER_LEAK"}}') });
  peer.send({ kind: "end", exchangeId: req2.exchangeId });
  const { seen: s2, last: settled2 } = await peer.collectUntil("settled");
  assert.equal(settled2.status, "failed");
  assert.equal(JSON.stringify(s2).includes("SECRET_ECHO_NEVER_LEAK"), false);
  const used2 = s2.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
  assert.deepEqual(used2.usage, { status: "unknown", reason: "failed" });

  peer.send({ kind: "submit", callId: "err-stream", revision: "r1", model: route.model, text: "Mid?", route });
  await peer.next("accepted");
  const req3 = await peer.next("send");
  peer.send({ kind: "status", exchangeId: req3.exchangeId, status: 200, contentType: "text/event-stream" });
  peer.send({ kind: "bytes", exchangeId: req3.exchangeId, bytes: sseData({ promptFeedback: { blockReason: "SAFETY", blockReasonMessage: "PRIVATE_STREAM_ECHO" } }) });
  peer.send({ kind: "end", exchangeId: req3.exchangeId });
  const { seen: s3, last: settled3 } = await peer.collectUntil("settled");
  assert.equal(settled3.status, "failed");
  assert.equal(JSON.stringify(s3).includes("PRIVATE_STREAM_ECHO"), false);

  const stored = JSON.stringify([...disks.values()].map(disk => disk.writes));
  assert.equal(stored.includes("SECRET_ECHO_NEVER_LEAK"), false);
  assert.equal(stored.includes("PRIVATE_STREAM_ECHO"), false);
  await peer.close();
});

test("answers cut at the longest length mark cut in settled and keep it after reopening, including empty text", { tags: ["model.longest-answer", "alphaino.program"] }, async () => {
  const { worker, locks } = lab();
  const route = googleRoute({ longest: 2000 });
  const cases = [
    {
      id: "cut-partial",
      parts: [{ text: "cut by the lim" }],
      usage: { promptTokenCount: 10, candidatesTokenCount: 3, totalTokenCount: 13 },
      expectedText: "cut by the lim",
    },
    {
      id: "cut-thinking-empty",
      parts: [{ text: "deep thought using the whole limit", thought: true }],
      usage: { promptTokenCount: 10, candidatesTokenCount: 0, thoughtsTokenCount: 2000, totalTokenCount: 2010 },
      expectedText: "",
    },
  ] as const;

  for (const item of cases) {
    const first = worker();
    await first.open();
    first.send({ kind: "submit", callId: item.id, revision: "r1", model: route.model, text: "Write long", route });
    const receipt = await first.next("accepted");
    const req = await first.next("send");
    first.send({ kind: "status", exchangeId: req.exchangeId, status: 200, contentType: "text/event-stream" });
    first.send({
      kind: "bytes",
      exchangeId: req.exchangeId,
      bytes: sseData({
        candidates: [{ content: { role: "model", parts: item.parts }, finishReason: "MAX_TOKENS" }],
        usageMetadata: item.usage,
      }),
    });
    first.send({ kind: "end", exchangeId: req.exchangeId });
    const { seen, last } = await first.collectUntil("settled");
    const used = seen.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
    assert.equal(used.evidence.stopReason, "length", item.id);
    assert.equal(last.status, "done", item.id);
    assert.equal(last.text, item.expectedText, item.id);
    assert.equal((last as { cut?: true }).cut, true, item.id);
    await first.close();
    assert.equal(locks.size, 0);

    const reopened = worker();
    await reopened.open();
    reopened.send({ kind: "submit", callId: item.id, revision: "r1", model: route.model, text: "Write long", route });
    assert.deepEqual(await reopened.next("accepted"), receipt);
    const replayed = await reopened.next("settled");
    assert.deepEqual(replayed, last, item.id);
    await reopened.close();
    assert.equal(locks.size, 0);
  }
});

test("unbuildable status or non-Latin-1 contentType ends the exchange honestly without hanging or keeping the lock", { tags: ["model.why-not", "alphaino.program"] }, async () => {
  const cases = [
    { id: "status-101", status: 101, contentType: undefined },
    { id: "status-204", status: 204, contentType: undefined },
    { id: "status-205", status: 205, contentType: undefined },
    { id: "status-304", status: 304, contentType: undefined },
    { id: "ct-non-latin1", status: 200, contentType: "text/event-stream; charset=中文" },
  ] as const;

  for (const item of cases) {
    const { worker, locks } = lab();
    const peer = worker();
    await peer.open();
    const route = googleRoute();
    peer.send({ kind: "submit", callId: item.id, revision: "r1", model: route.model, text: "Ping", route });
    await peer.next("accepted");
    const req = await peer.next("send");
    peer.send({ kind: "status", exchangeId: req.exchangeId, status: item.status, ...(item.contentType !== undefined ? { contentType: item.contentType } : {}) });
    const { seen, last } = await peer.collectUntil("settled");
    assert.ok(seen.some(e => e.kind === "refused" && e.reason === "invalid"), item.id);
    assert.equal(last.status, "failed", item.id);
    assert.equal(last.reason, "broken", item.id);
    await peer.close();
    assert.equal(locks.size, 0, item.id);
  }
});

test("cancel skips late buffered drafts and stops dispatch right before send", { tags: ["agent.stop"] }, async () => {
  const { worker } = lab();
  const peer = worker();
  await peer.open();
  const route = googleRoute();
  peer.send({ kind: "submit", callId: "late-draft", revision: "r1", model: route.model, text: "Stream", route });
  await peer.next("accepted");
  const req = await peer.next("send");
  peer.send({ kind: "status", exchangeId: req.exchangeId, status: 200 });
  peer.send({ kind: "bytes", exchangeId: req.exchangeId, bytes: sseData({ candidates: [{ content: { role: "model", parts: [{ text: "one" }] } }] }) });
  peer.send({ kind: "bytes", exchangeId: req.exchangeId, bytes: sseData({ candidates: [{ content: { role: "model", parts: [{ text: "two" }] } }] }) });
  peer.send({ kind: "bytes", exchangeId: req.exchangeId, bytes: sseData({ candidates: [{ content: { role: "model", parts: [{ text: "three" }] } }] }) });
  peer.send({ kind: "cancel", callId: "late-draft" });
  const { seen, last } = await peer.collectUntil("settled");
  assert.equal(last.status, "cancelled");
  assert.deepEqual(seen.filter(e => e.kind === "draft"), []);

  peer.send({ kind: "submit", callId: "out-of-order", revision: "r1", model: route.model, text: "Order", route });
  await peer.next("accepted");
  const req2 = await peer.next("send");
  peer.send({ kind: "bytes", exchangeId: req2.exchangeId, bytes: enc.encode("early") });
  assert.equal((await peer.next("refused")).reason, "invalid");
  peer.send({ kind: "end", exchangeId: req2.exchangeId });
  assert.equal((await peer.next("refused")).reason, "invalid");
  peer.send({ kind: "status", exchangeId: req2.exchangeId, status: 200 });
  peer.send({ kind: "status", exchangeId: req2.exchangeId, status: 200 });
  assert.equal((await peer.next("refused")).reason, "invalid");
  peer.send({ kind: "no", exchangeId: req2.exchangeId, reason: "stopped" });
  await peer.collectUntil("settled");
  await peer.close();
});

test("bounded streaming enforces the 64 KiB unread window and aborts overflow", { tags: ["alphaino.program", "alphaino.live-answer"] }, async () => {
  const { worker } = lab();
  const peer = worker();
  await peer.open();
  const route = googleRoute();
  peer.send({ kind: "submit", callId: "overflow-1", revision: "r1", model: route.model, text: "Flood", route });
  await peer.next("accepted");
  const req = await peer.next("send");
  peer.send({ kind: "status", exchangeId: req.exchangeId, status: 200 });
  peer.send({ kind: "bytes", exchangeId: req.exchangeId, bytes: new Uint8Array(STREAM_WINDOW_BYTES + 1) });
  const { seen, last } = await peer.collectUntil("settled");
  assert.equal(last.status, "failed");
  assert.ok(seen.some(e => e.kind === "refused" && e.reason === "invalid"));
  assert.ok(seen.some(e => e.kind === "abort" && e.exchangeId === req.exchangeId));
  await peer.close();
});

test("unsupported provider, model, method, level, invalid route and oversized input are refused before dispatch", { tags: ["model.why-not", "model.thinking", "model.longest-answer"] }, async () => {
  const { worker } = lab();
  const peer = worker();
  await peer.open();

  const cases: readonly { id: string; model: string; text?: string; route: ModelRoute; expected: string }[] = [
    { id: "bad-prov", model: "openrouter/model-x", route: googleRoute({ model: "openrouter/model-x" }), expected: "unsupported-provider" },
    { id: "bad-bedrock", model: "amazon-bedrock/claude", route: googleRoute({ model: "amazon-bedrock/claude" }), expected: "unsupported-provider" },
    { id: "bad-model", model: "google/does-not-exist", route: googleRoute({ model: "google/does-not-exist" }), expected: "unsupported-model" },
    { id: "bad-method", model: neon, route: googleRoute({ method: "plan" }), expected: "unsupported-method" },
    { id: "bad-method-none", model: neon, route: googleRoute({ method: "none" }), expected: "unsupported-method" },
    { id: "bad-level-off", model: neon, route: googleRoute({ level: "off" }), expected: "unsupported-level" },
    { id: "bad-level-null", model: neon, route: googleRoute({ level: null }), expected: "unsupported-level" },
    { id: "bad-level-max", model: flash, route: googleRoute({ model: flash, level: "max" }), expected: "unsupported-level" },
    { id: "bad-level-bogus", model: neon, route: googleRoute({ level: "ultra" }), expected: "unsupported-level" },
    { id: "bad-longest-0", model: neon, route: googleRoute({ longest: 0 }), expected: "invalid" },
    { id: "bad-longest-big", model: neon, route: googleRoute({ longest: GOOGLE_MODELS["gemini-4-neon"]!.maxTokens + 1 }), expected: "invalid" },
    { id: "bad-handle", model: neon, route: googleRoute({ handle: "   " }), expected: "invalid" },
    { id: "bad-mismatch", model: flash, route: googleRoute({ model: neon }), expected: "invalid" },
    {
      id: "bad-oversized",
      model: neon,
      text: "A".repeat(GOOGLE_MODELS["gemini-4-neon"]!.inputLimits!.maxRequestBytes! + 1),
      route: googleRoute(),
      expected: "oversized",
    },
  ];

  for (const item of cases) {
    peer.send({ kind: "submit", callId: item.id, revision: "r1", model: item.model, text: item.text ?? "hi", route: item.route });
    const refused = await peer.next("refused");
    assert.equal(refused.reason, item.expected, item.id);
    assert.equal(refused.callId, item.id);
  }

  const route = googleRoute();
  peer.send({ kind: "submit", callId: "conflict-1", revision: "r1", model: route.model, text: "Same", route });
  await peer.next("accepted");
  const req = await peer.next("send");
  peer.send({ kind: "submit", callId: "conflict-1", revision: "r1", model: route.model, text: "Same", route: googleRoute({ level: "low" }) });
  assert.equal((await peer.next("refused")).reason, "conflict");
  peer.send({ kind: "no", exchangeId: req.exchangeId, reason: "stopped" });
  await peer.collectUntil("settled");
  await peer.close();
});

test("bundled worker stays lazy on list and runs real google exchange offline without touching network or Node APIs", { tags: ["alphaino.program", "alphaino.live-answer", "model.usage"] }, async () => {
  const bundle = await workerBundle();
  assert.deepEqual(bundle.imports, []);
  assert.deepEqual(bundle.source.match(/["'`]node:[\w/-]+/g) ?? [], []);
  assert.deepEqual(bundle.shipped.filter(file => /\/pi-ai\/dist\/auth\/|@aws-sdk/.test(file)), []);

  const forbidden = ["process", "fetch", "XMLHttpRequest", "WebSocket", "EventSource", "indexedDB", "localStorage"];
  const listPrelude = `
import { parentPort } from "node:worker_threads";
const touched = [];
for (const name of ${JSON.stringify(forbidden)}) {
  Object.defineProperty(globalThis, name, { configurable: true, get() { touched.push(name); } });
}
Object.defineProperty(navigator, "locks", { get() { touched.push("locks"); } });
globalThis.self = globalThis;
globalThis.postMessage = data => parentPort.postMessage({ data, touched: [...touched] });
parentPort.on("message", data => self.onmessage({ data }));
`;

  const listThread = new Worker(new URL("data:text/javascript," + encodeURIComponent(listPrelude + bundle.source)), { env: {} });
  try {
    listThread.postMessage({ kind: "list", providers: ["google"] } satisfies Command);
    const [listed] = await once(listThread, "message") as [{ data: WorkerEvent; touched: string[] }];
    assert.equal(listed.data.kind, "catalogue");
    assert.deepEqual(listed.touched, []);

    listThread.postMessage({ kind: "list", providers: new Array(2) } as never);
    const [sparseRefused] = await once(listThread, "message") as [{ data: WorkerEvent; touched: string[] }];
    assert.deepEqual(sparseRefused.data, { kind: "refused", reason: "invalid" });
    assert.deepEqual(sparseRefused.touched, []);

    listThread.postMessage({ kind: "close" } satisfies Command);
    const [closed] = await once(listThread, "message") as [{ data: WorkerEvent; touched: string[] }];
    assert.deepEqual(closed.data, { kind: "closed" });
    assert.deepEqual(closed.touched, []);
  } finally {
    await listThread.terminate();
  }

  const memBundle = await build({
    absWorkingDir: import.meta.dirname,
    stdin: {
      contents: `
        import { MemoryStorage } from "@earendil-works/pi-durable";
        import { createWorker } from "../../../src/workers/alphaino/owner.ts";
        const locks = new Set();
        const receive = createWorker({
          send: event => self.postMessage(event),
          open: async () => new MemoryStorage(),
          own: async (name, use) => {
            if (locks.has(name)) return use(false);
            locks.add(name);
            try { await use(true); } finally { locks.delete(name); }
          },
        });
        self.onmessage = ({ data }) => receive(data);
      `,
      resolveDir: import.meta.dirname,
      loader: "ts",
    },
    platform: "browser",
    format: "esm",
    bundle: true,
    target: "es2022",
    minify: true,
    write: false,
  });

  const netForbidden = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "localStorage"];
  const runPrelude = `
import { parentPort } from "node:worker_threads";
const touched = [];
for (const name of ${JSON.stringify(netForbidden)}) {
  Object.defineProperty(globalThis, name, { configurable: true, get() { touched.push(name); } });
}
globalThis.self = globalThis;
globalThis.postMessage = data => parentPort.postMessage({ data, touched: [...touched] });
parentPort.on("message", data => self.onmessage({ data }));
`;
  const runThread = new Worker(new URL("data:text/javascript," + encodeURIComponent(runPrelude + memBundle.outputFiles[0]!.text)), { env: {} });
  try {
    const queue: { data: WorkerEvent; touched: string[] }[] = [];
    const waiters: (() => void)[] = [];
    runThread.on("message", msg => {
      queue.push(msg);
      while (waiters.length) waiters.shift()!();
    });
    const nextMsg = async () => {
      while (!queue.length) await new Promise<void>(resolve => { waiters.push(resolve); });
      const item = queue.shift()!;
      assert.deepEqual(item.touched, []);
      return item.data;
    };

    runThread.postMessage({ kind: "open", vaultId: "v-thread", agentId: "a-thread" } satisfies Command);
    assert.equal((await nextMsg()).kind, "ready");
    const route = googleRoute();
    runThread.postMessage({ kind: "submit", callId: "bw-1", revision: "r1", model: route.model, text: "Hello worker", route } satisfies Command);
    assert.equal((await nextMsg()).kind, "accepted");
    const req = await nextMsg();
    assert.equal(req.kind, "send");
    runThread.postMessage({ kind: "status", exchangeId: req.exchangeId, status: 200 } satisfies Command);
    runThread.postMessage({
      kind: "bytes",
      exchangeId: req.exchangeId,
      bytes: sseData({
        candidates: [{ content: { role: "model", parts: [{ text: "From real Pi bundle." }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 5, totalTokenCount: 14 },
      }),
    } satisfies Command);
    runThread.postMessage({ kind: "end", exchangeId: req.exchangeId } satisfies Command);

    const seen: WorkerEvent[] = [];
    for (;;) {
      const event = await nextMsg();
      seen.push(event);
      if (event.kind === "settled") break;
    }
    const settled = seen.at(-1)!;
    assert.equal(settled.kind, "settled");
    assert.equal(settled.status, "done");
    assert.equal(settled.text, "From real Pi bundle.");
    const used = seen.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
    assert.equal(used.usage.status, "known");
    assert.equal(used.usage.read, 9);
    assert.equal(used.usage.written, 5);
    runThread.postMessage({ kind: "close" } satisfies Command);
    assert.deepEqual(await nextMsg(), { kind: "closed" });
  } finally {
    await runThread.terminate();
  }
});
