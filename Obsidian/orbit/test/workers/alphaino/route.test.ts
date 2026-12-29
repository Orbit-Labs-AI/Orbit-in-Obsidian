import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { Worker } from "node:worker_threads";
import { resolve } from "node:path";
import { build } from "esbuild";
import { MemoryStorage, type StorageWrite } from "@earendil-works/pi-durable";
import { ANTHROPIC_MODELS } from "@earendil-works/pi-ai/providers/anthropic.models";
import { GOOGLE_MODELS } from "@earendil-works/pi-ai/providers/google.models";
import { OPENAI_MODELS } from "@earendil-works/pi-ai/providers/openai.models";
import { createWorkerBundlePlugin } from "../../../scripts/build.ts";
import { STREAM_WINDOW_BYTES, type HostRefusalReason, type ModelRoute } from "../../../src/shared/model/exchange.ts";
import { routes } from "../../../src/shared/model/routes.ts";
import { Asking, hosted } from "../../kit/accounts.ts";
import { createWorker } from "../../../src/workers/alphaino/owner.ts";
import type { Command, WorkerEvent } from "../../../src/workers/alphaino/protocol.ts";
import { evaluateUsageCounts, type ReportedCounts } from "../../../src/workers/alphaino/usage.ts";
import Anthropic from "../../../src/workers/alphaino/shims/anthropic-sdk.ts";
import { GoogleGenAI } from "../../../src/workers/alphaino/shims/google-genai.ts";
import { ProviderHttpError } from "../../../src/workers/alphaino/shims/http.ts";
import OpenAI from "../../../src/workers/alphaino/shims/openai-sdk.ts";
import { workerBundle } from "./probe.ts";

const scope = { vaultId: "route-lab", agentId: "one" };
const neon = "google/gemini-4-neon";
const flash = "google/gemini-2.5-flash";
const gemma = "google/gemma-4-31b-it";
const opus = "anthropic/claude-opus-5-6";
const haiku45 = "anthropic/claude-haiku-4-5";
const fable5 = "anthropic/claude-fable-5";
const gpt54 = "openai/gpt-5.4";
const gpt4o = "openai/gpt-4o";
const googleRoute = (overrides: Partial<ModelRoute> = {}): ModelRoute => ({
  handle: "handle:test-google",
  model: neon,
  level: "high",
  longest: 2000,
  method: "api-key",
  ...overrides,
});
const anthropicRoute = (overrides: Partial<ModelRoute> = {}): ModelRoute => ({
  handle: "handle:test-anthropic",
  model: opus,
  level: "high",
  longest: 2000,
  method: "api-key",
  ...overrides,
});
const openaiRoute = (overrides: Partial<ModelRoute> = {}): ModelRoute => ({
  handle: "handle:test-openai",
  model: gpt54,
  level: "high",
  longest: 2000,
  method: "api-key",
  ...overrides,
});

const enc = new TextEncoder();
const sseData = (payload: object) => enc.encode(`data: ${JSON.stringify(payload)}\n\n`);
const sseEvent = (event: string, payload: object) => enc.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);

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

test("hosted SDK adapters keep the request signal, filtered headers and provider errors on the same POST path", async () => {
  const { signal } = new AbortController();
  const sent: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    assert.equal(init?.method, "POST");
    assert.ok(init?.signal === signal);
    const headers = new Headers(init.headers);
    assert.equal(headers.get("content-type"), "application/json");
    assert.equal(headers.get("x-stainless-test"), null);
    assert.equal(headers.get("x-trace"), "request");
    sent.push(String(input));
    return Response.json({ error: { type: "busy", message: "Later", details: [1] } }, { status: 429, headers: { "retry-after": "5" } });
  };
  const headers = { "x-stainless-test": "skip", "x-trace": "request" };
  const requests = [
    new OpenAI({ fetch }).responses.create({}, { headers, signal }).withResponse(),
    new GoogleGenAI({ apiKey: "placeholder", httpOptions: { fetch } }).models.generateContentStream({
      model: "sample", contents: [], config: { abortSignal: signal, httpOptions: { headers } },
    }),
    new Anthropic({ fetch }).beta.messages.create({}, { headers, signal }).asResponse(),
  ];
  await Promise.all(requests.map((request, i) => assert.rejects(request, (error: unknown) => {
    assert.ok(error instanceof ProviderHttpError);
    assert.equal(error.message, "429 Later");
    assert.equal(error.status, 429);
    assert.equal(error.headers.get("retry-after"), "5");
    assert.equal(error instanceof Anthropic.APIError, i === 2);
    if (error instanceof Anthropic.APIError) {
      assert.equal(error.type, "busy");
      assert.deepEqual(error.details, [1]);
    }
    return true;
  })));
  assert.deepEqual(sent, [
    "https://api.openai.com/v1/responses",
    "https://generativelanguage.googleapis.com/v1beta/models/sample:streamGenerateContent?alt=sse",
    "https://api.anthropic.com/v1/messages?beta=true",
  ]);
});

test("hosted chat accepts only inline pictures, one capped model and client-side tools", { tags: ["model.disclosure", "model.longest-answer"] }, () => {
  for (const route of routes.filter(one => one.api === "openai-completions" || one.api === "mistral-conversations")) {
    const provider = route.provider === "openrouter" ? { provider: { allow_fallbacks: false, require_parameters: true } } : {};
    const id = "test", photo = "data:image/png;base64,YQ==";
    const messages = (url: string) => [{ role: "user", content: [{ type: "image_url", image_url: route.provider === "mistral" ? url : { url } }] }];
    const valid = route.cut({ model: id, stream: true, messages: messages(photo), ...provider }, 100);
    assert.equal(route.read(valid, id)?.asked, 100, route.provider);
    assert.equal(route.read(route.cut(valid, 7), id)?.asked, 7, route.provider);
    for (const change of [
      { model: "different" }, { models: ["alternate"] }, { fallbacks: [id] }, { provider: { allow_fallbacks: true } },
      { tools: [{ type: "web_search" }] }, { store: true }, { messages: messages("https://example.invalid/image") },
      { max_tokens: 30, max_completion_tokens: 20 }, { reasoning: { max_tokens: 500 } },
    ]) assert.equal(route.read({ ...valid, ...change }, id), null, route.provider + " " + JSON.stringify(change));
  }
});

test("supported worker routes advertise google, anthropic and openai api-key honestly", { tags: ["model.why-not", "alphaino.program"] }, () => {
  for (const [provider, api] of [
    ["google", "google-generative-ai"],
    ["anthropic", "anthropic-messages"],
    ["openai", "openai-responses"],
  ] as const) {
    assert.ok(routes.some(route =>
      route.provider === provider && route.api === api && route.methods.includes("api-key")), provider);
  }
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
  const route = googleRoute({ model: gemma, level: "high" });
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
    { id: "bad-prov", model: "kimi-coding/model-x", route: googleRoute({ model: "kimi-coding/model-x" }), expected: "unsupported-provider" },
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

test("bundled worker stays lazy on list and streams through each hosted driver offline without touching network or Node APIs", { tags: ["alphaino.program", "alphaino.live-answer", "model.usage"] }, async () => {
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
    plugins: [createWorkerBundlePlugin(resolve(import.meta.dirname, "../../.."))],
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
    const aRoute = anthropicRoute();
    runThread.postMessage({ kind: "submit", callId: "bw-a1", revision: "r1", model: aRoute.model, text: "Hello Claude", route: aRoute } satisfies Command);
    assert.equal((await nextMsg()).kind, "accepted");
    const aReq = await nextMsg();
    assert.equal(aReq.kind, "send");
    assert.equal(aReq.api, "anthropic-messages");
    assert.equal(aReq.headers["anthropic-version"], "2023-06-01");
    runThread.postMessage({ kind: "status", exchangeId: aReq.exchangeId, status: 200 } satisfies Command);
    runThread.postMessage({
      kind: "bytes",
      exchangeId: aReq.exchangeId,
      bytes: new Uint8Array([
        ...sseEvent("message_start", { type: "message_start", message: { id: "msg_bw", type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 11, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1 } } }),
        ...sseEvent("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
        ...sseEvent("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "From Anthropic shim." } }),
        ...sseEvent("content_block_stop", { type: "content_block_stop", index: 0 }),
        ...sseEvent("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { input_tokens: null, cache_read_input_tokens: null, cache_creation_input_tokens: null, output_tokens: 7 } }),
        ...sseEvent("message_stop", { type: "message_stop" }),
      ]),
    } satisfies Command);
    runThread.postMessage({ kind: "end", exchangeId: aReq.exchangeId } satisfies Command);
    const aSeen: WorkerEvent[] = [];
    for (;;) {
      const event = await nextMsg();
      aSeen.push(event);
      if (event.kind === "settled") break;
    }
    const aSettled = aSeen.at(-1)!;
    assert.equal(aSettled.kind, "settled");
    assert.equal(aSettled.status, "done");
    assert.equal(aSettled.text, "From Anthropic shim.");
    const aUsed = aSeen.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
    assert.equal(aUsed.usage.status, "known");
    assert.equal(aUsed.usage.read, 11);
    assert.equal(aUsed.usage.written, 7);

    const oRoute = openaiRoute();
    runThread.postMessage({ kind: "submit", callId: "bw-o1", revision: "r1", model: oRoute.model, text: "Hello OpenAI", route: oRoute } satisfies Command);
    assert.equal((await nextMsg()).kind, "accepted");
    const oReq = await nextMsg();
    assert.equal(oReq.kind, "send");
    assert.equal(oReq.api, "openai-responses");
    assert.equal(JSON.parse(oReq.body).max_output_tokens, 2000);
    runThread.postMessage({ kind: "status", exchangeId: oReq.exchangeId, status: 200 } satisfies Command);
    runThread.postMessage({
      kind: "bytes",
      exchangeId: oReq.exchangeId,
      bytes: new Uint8Array([
        ...sseData({ type: "response.created", response: { id: "resp_bw", status: "in_progress", output: [] } }),
        ...sseData({ type: "response.output_item.added", output_index: 0, item: { id: "msg_1", type: "message", role: "assistant", status: "in_progress", content: [] } }),
        ...sseData({ type: "response.output_text.delta", item_id: "msg_1", output_index: 0, content_index: 0, delta: "From OpenAI shim." }),
        ...sseData({ type: "response.output_item.done", output_index: 0, item: { id: "msg_1", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "From OpenAI shim." }] } }),
        ...sseData({ type: "response.completed", response: { id: "resp_bw", status: "completed", output: [], usage: { input_tokens: 13, input_tokens_details: { cached_tokens: 2, cache_write_tokens: 0 }, output_tokens: 8, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 21 } } }),
      ]),
    } satisfies Command);
    runThread.postMessage({ kind: "end", exchangeId: oReq.exchangeId } satisfies Command);
    const oSeen: WorkerEvent[] = [];
    for (;;) {
      const event = await nextMsg();
      oSeen.push(event);
      if (event.kind === "settled") break;
    }
    const oSettled = oSeen.at(-1)!;
    assert.equal(oSettled.kind, "settled");
    assert.equal(oSettled.status, "done");
    assert.equal(oSettled.text, "From OpenAI shim.");
    const oUsed = oSeen.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
    assert.equal(oUsed.usage.status, "known");
    assert.equal(oUsed.usage.read, 11);
    assert.equal(oUsed.usage.reread, 2);
    assert.equal(oUsed.usage.written, 8);

    for (const [provider, id, path] of hosted) {
      const model = provider + "/" + id, route: ModelRoute = {
        model, level: provider === "mistral" ? "off" : "high", longest: 4_000, method: "api-key", handle: "handle:" + provider,
      };
      runThread.postMessage({ kind: "submit", callId: provider, revision: "one", model, text: "A short answer.", route } satisfies Command);
      assert.equal((await nextMsg()).kind, "accepted", provider);
      const request = await nextMsg();
      assert.equal(request.kind, "send", provider);
      const { exchangeId } = request, asking = new Asking(path, request.headers, request.body, new AbortController().signal, provider);
      assert.equal(asking.parsed.model, id);
      if (provider === "openrouter") assert.deepEqual(asking.parsed.provider, { allow_fallbacks: false, require_parameters: true });
      asking.say("Hello ");
      asking.say(provider);
      asking.end({ read: 12, written: 3 });
      runThread.postMessage({ kind: "status", exchangeId, status: 200 } satisfies Command);
      for await (const bytes of asking.out()) runThread.postMessage({ kind: "bytes", exchangeId, bytes } satisfies Command);
      runThread.postMessage({ kind: "end", exchangeId } satisfies Command);
      let counted = false;
      for (;;) {
        const event = await nextMsg();
        if (event.kind === "used") counted = event.usage.status === "known" && event.usage.written === 3;
        if (event.kind !== "settled") continue;
        assert.equal(event.status, "done", provider);
        assert.deepEqual([event.text, counted], ["Hello " + provider, true], provider);
        break;
      }
    }

    runThread.postMessage({ kind: "close" } satisfies Command);
    assert.deepEqual(await nextMsg(), { kind: "closed" });
  } finally {
    await runThread.terminate();
  }
});

test("DeepSeek can finish the SSE response before the host reports EOF without cancelling a complete answer", { tags: ["model.usage", "alphaino.live-answer"] }, async () => {
  const peer = lab().worker();
  await peer.open();
  const model = "deepseek/deepseek-flash";
  peer.send({ kind: "submit", callId: "early-done", revision: "one", model, text: "East station code?", answerOnly: true,
    route: { model, level: "off", longest: 512, method: "api-key", handle: "handle:deepseek" } });
  await peer.next("accepted");
  const { exchangeId } = await peer.next("send");
  peer.send({ kind: "status", exchangeId, status: 200 });
  peer.send({ kind: "bytes", exchangeId, bytes: sseData({ choices: [{ index: 0, delta: { content: "CEDAR" }, finish_reason: null }] }) });
  await peer.collectUntil("draft");
  const last = { choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 39, completion_tokens: 2, total_tokens: 41 } };
  peer.send({ kind: "bytes", exchangeId, bytes: enc.encode(`data: ${JSON.stringify(last)}\n\ndata: [DONE]\n\n`) });
  await peer.next("read");
  await new Promise<void>(done => setImmediate(done));
  peer.send({ kind: "end", exchangeId });
  const { last: reply, seen } = await peer.collectUntil("settled");
  assert.equal(reply.status, "done");
  assert.equal(reply.text, "CEDAR");
  assert.equal(seen.some(event => event.kind === "abort"), false);
  assert.equal(seen.find(event => event.kind === "used")?.usage.status, "known");
  await peer.close();
});

test("stale usage count before later output becomes unknown while a later cumulative count or empty terminator settles cleanly across all three providers", { tags: ["model.usage", "alphaino.program"] }, async () => {
  const { worker } = lab();
  const peer = worker();
  await peer.open();

  const runGoogle = async (callId: string, mode: "stale-text" | "stale-thought" | "stale-tool" | "replaced" | "empty-tail") => {
    const route = googleRoute();
    peer.send({ kind: "submit", callId, revision: "r1", model: route.model, text: "Count check", route });
    await peer.next("accepted");
    const req = await peer.next("send");
    peer.send({ kind: "status", exchangeId: req.exchangeId, status: 200 });
    peer.send({
      kind: "bytes",
      exchangeId: req.exchangeId,
      bytes: sseData({
        candidates: [{ content: { role: "model", parts: [{ text: "A" }] }, index: 0 }],
        usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 1, totalTokenCount: 31 },
      }),
    });
    if (mode === "stale-text" || mode === "replaced") {
      peer.send({ kind: "bytes", exchangeId: req.exchangeId, bytes: sseData({ candidates: [{ content: { role: "model", parts: [{ text: "B".repeat(200) }] }, index: 0 }] }) });
    } else if (mode === "stale-thought") {
      peer.send({ kind: "bytes", exchangeId: req.exchangeId, bytes: sseData({ candidates: [{ content: { role: "model", parts: [{ text: "deep", thought: true }] }, index: 0 }] }) });
    } else if (mode === "stale-tool") {
      peer.send({ kind: "bytes", exchangeId: req.exchangeId, bytes: sseData({ candidates: [{ content: { role: "model", parts: [{ functionCall: { id: "fc_stale", name: "invoke", args: { operation: "sample.mark", input: { id: "n1" } } } }] }, index: 0 }] }) });
    }
    peer.send({
      kind: "bytes",
      exchangeId: req.exchangeId,
      bytes: sseData({
        candidates: [{ content: { role: "model", parts: [{ text: "" }] }, finishReason: "STOP", index: 0 }],
        ...(mode === "replaced" ? { usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 51, totalTokenCount: 81 } } : {}),
      }),
    });
    peer.send({ kind: "end", exchangeId: req.exchangeId });
    const { seen } = await peer.collectUntil(mode === "stale-tool" ? "waiting" : "settled");
    if (mode === "stale-tool") {
      peer.send({ kind: "cancel", callId });
      await peer.collectUntil("settled");
    }
    return seen.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
  };

  assert.equal((await runGoogle("g-stale-text", "stale-text")).usage.status, "unknown");
  assert.equal((await runGoogle("g-stale-thought", "stale-thought")).usage.status, "unknown");
  assert.equal((await runGoogle("g-stale-tool", "stale-tool")).usage.status, "unknown");
  const gReplaced = await runGoogle("g-replaced", "replaced");
  assert.equal(gReplaced.usage.status, "known");
  assert.equal(gReplaced.usage.written, 51);
  const gEmptyTail = await runGoogle("g-empty-tail", "empty-tail");
  assert.equal(gEmptyTail.usage.status, "known");
  assert.equal(gEmptyTail.usage.written, 1);

  const runAnthropic = async (callId: string, mode: "stale-after-start" | "stale-after-delta" | "replaced") => {
    const route = anthropicRoute();
    peer.send({ kind: "submit", callId, revision: "r1", model: route.model, text: "Count check", route });
    await peer.next("accepted");
    const req = await peer.next("send");
    peer.send({ kind: "status", exchangeId: req.exchangeId, status: 200 });
    const chunks: Uint8Array[] = [
      sseEvent("message_start", { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 30, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1 } } }),
      sseEvent("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
      sseEvent("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello " } }),
      sseEvent("content_block_stop", { type: "content_block_stop", index: 0 }),
    ];
    if (mode === "stale-after-start") {
      chunks.push(sseEvent("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null } }));
    } else if (mode === "stale-after-delta") {
      chunks.push(
        sseEvent("message_delta", { type: "message_delta", delta: { stop_reason: null, stop_sequence: null }, usage: { output_tokens: 2 } }),
        sseEvent("content_block_start", { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } }),
        sseEvent("content_block_delta", { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "more text" } }),
        sseEvent("content_block_stop", { type: "content_block_stop", index: 1 }),
        sseEvent("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null } }),
      );
    } else {
      chunks.push(
        sseEvent("message_delta", { type: "message_delta", delta: { stop_reason: null, stop_sequence: null }, usage: { output_tokens: 2 } }),
        sseEvent("content_block_start", { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } }),
        sseEvent("content_block_delta", { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "more text" } }),
        sseEvent("content_block_stop", { type: "content_block_stop", index: 1 }),
        sseEvent("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { input_tokens: null, cache_read_input_tokens: null, cache_creation_input_tokens: null, output_tokens: 60 } }),
      );
    }
    chunks.push(sseEvent("message_stop", { type: "message_stop" }));
    for (const chunk of chunks) peer.send({ kind: "bytes", exchangeId: req.exchangeId, bytes: chunk });
    peer.send({ kind: "end", exchangeId: req.exchangeId });
    const { seen } = await peer.collectUntil("settled");
    return seen.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
  };

  assert.equal((await runAnthropic("a-stale-start", "stale-after-start")).usage.status, "unknown");
  assert.equal((await runAnthropic("a-stale-delta", "stale-after-delta")).usage.status, "unknown");
  const aReplaced = await runAnthropic("a-replaced", "replaced");
  assert.equal(aReplaced.usage.status, "known");
  assert.equal(aReplaced.usage.written, 60);

  const runOpenai = async (callId: string, mode: "stale" | "replaced" | "empty-tail") => {
    const route = openaiRoute();
    peer.send({ kind: "submit", callId, revision: "r1", model: route.model, text: "Count check", route });
    await peer.next("accepted");
    const req = await peer.next("send");
    peer.send({ kind: "status", exchangeId: req.exchangeId, status: 200 });
    const events: object[] = [
      { type: "response.created", response: { id: "resp_1", status: "in_progress", output: [] } },
      { type: "response.output_item.added", output_index: 0, item: { id: "msg_1", type: "message", role: "assistant", status: "in_progress", content: [] } },
      { type: "response.output_text.delta", item_id: "msg_1", output_index: 0, content_index: 0, delta: "A" },
      { type: "response.completed", response: { id: "resp_1", status: "completed", output: [], usage: { input_tokens: 30, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 31 } } },
    ];
    if (mode === "stale" || mode === "replaced") {
      events.push(
        { type: "response.output_text.delta", item_id: "msg_1", output_index: 0, content_index: 0, delta: "B".repeat(200) },
        { type: "response.output_item.done", output_index: 0, item: { id: "msg_1", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "A" + "B".repeat(200) }] } },
        { type: "response.completed", response: { id: "resp_1", status: "completed", output: [], ...(mode === "replaced" ? { usage: { input_tokens: 30, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, output_tokens: 55, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 85 } } : {}) } },
      );
    } else {
      events.push({ type: "response.output_text.delta", item_id: "msg_1", output_index: 0, content_index: 0, delta: "" });
    }
    for (const ev of events) peer.send({ kind: "bytes", exchangeId: req.exchangeId, bytes: sseData(ev) });
    peer.send({ kind: "end", exchangeId: req.exchangeId });
    const { seen } = await peer.collectUntil("settled");
    return seen.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
  };

  assert.equal((await runOpenai("o-stale", "stale")).usage.status, "unknown");
  const oReplaced = await runOpenai("o-replaced", "replaced");
  assert.equal(oReplaced.usage.status, "known");
  assert.equal(oReplaced.usage.written, 55);
  const oEmpty = await runOpenai("o-empty", "empty-tail");
  assert.equal(oEmpty.usage.status, "known");
  assert.equal(oEmpty.usage.written, 1);

  await peer.close();
});

test("anthropic route enforces limits on budget and adaptive models, strips fallbacks, streams text/thinking, handles cut/reopen, stop, mid-stream error and refused key", { tags: ["alphaino.program", "alphaino.live-answer", "model.usage", "model.thinking", "model.longest-answer", "model.why-not"] }, async () => {
  const { worker, disks } = lab();
  const peer = worker();
  await peer.open();

  for (const modelId of ["claude-haiku-4-5", "claude-haiku-4-5-20251001", "claude-opus-4-5", "claude-opus-4-5-20251101"]) {
    const model = `anthropic/${modelId}`;
    peer.send({ kind: "submit", callId: `refuse-${modelId}`, revision: "r1", model, text: "Too short", route: anthropicRoute({ model, level: "high", longest: 1024 }) });
    assert.equal((await peer.next("refused")).reason, "invalid", modelId);

    const route = anthropicRoute({ model, level: "high", longest: 2000 });
    peer.send({ kind: "submit", callId: `cap-${modelId}`, revision: "r1", model, text: "Check cap", route });
    await peer.next("accepted");
    const req = await peer.next("send");
    const body = JSON.parse(req.body);
    assert.equal(body.max_tokens, 2000, modelId);
    assert.equal(body.thinking.type, "enabled", modelId);
    assert.ok(body.thinking.budget_tokens >= 1024 && body.thinking.budget_tokens < 2000, modelId);
    peer.send({ kind: "no", exchangeId: req.exchangeId, reason: "stopped" });
    await peer.collectUntil("settled");
  }

  const offRoute = anthropicRoute({ model: haiku45, level: "off", longest: 500 });
  peer.send({ kind: "submit", callId: "a-off-500", revision: "r1", model: haiku45, text: "No thinking", route: offRoute });
  await peer.next("accepted");
  const offReq = await peer.next("send");
  assert.equal(JSON.parse(offReq.body).max_tokens, 500);
  assert.equal(JSON.parse(offReq.body).thinking.type, "disabled");
  peer.send({ kind: "no", exchangeId: offReq.exchangeId, reason: "stopped" });
  await peer.collectUntil("settled");

  const fableRoute = anthropicRoute({ model: fable5, level: "high", longest: 2000 });
  peer.send({ kind: "submit", callId: "a-fable", revision: "r1", model: fable5, text: "No fallback", route: fableRoute });
  await peer.next("accepted");
  const fableReq = await peer.next("send");
  assert.equal(JSON.parse(fableReq.body).fallbacks, undefined);
  assert.doesNotMatch(fableReq.headers["anthropic-beta"] ?? "", /server-side-fallback/);
  peer.send({ kind: "no", exchangeId: fableReq.exchangeId, reason: "stopped" });
  await peer.collectUntil("settled");

  const streamRoute = anthropicRoute({ longest: 3000 });
  peer.send({ kind: "submit", callId: "a-stream", revision: "r1", model: opus, text: "Explain tides", route: streamRoute });
  await peer.next("accepted");
  const sReq = await peer.next("send");
  assert.equal(sReq.api, "anthropic-messages");
  assert.equal(sReq.headers["anthropic-version"], "2023-06-01");
  assert.equal("x-api-key" in sReq.headers, false);
  assert.equal("user-agent" in sReq.headers, false);
  peer.send({ kind: "status", exchangeId: sReq.exchangeId, status: 200 });
  peer.send({ kind: "bytes", exchangeId: sReq.exchangeId, bytes: sseEvent("message_start", { type: "message_start", message: { id: "msg_s", type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 40, cache_read_input_tokens: 10, cache_creation_input_tokens: 5, output_tokens: 1 } } }) });
  peer.send({ kind: "bytes", exchangeId: sReq.exchangeId, bytes: sseEvent("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } }) });
  peer.send({ kind: "bytes", exchangeId: sReq.exchangeId, bytes: sseEvent("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Moon gravity." } }) });
  peer.send({ kind: "bytes", exchangeId: sReq.exchangeId, bytes: sseEvent("content_block_stop", { type: "content_block_stop", index: 0 }) });
  peer.send({ kind: "bytes", exchangeId: sReq.exchangeId, bytes: sseEvent("content_block_start", { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } }) });
  peer.send({ kind: "bytes", exchangeId: sReq.exchangeId, bytes: sseEvent("content_block_delta", { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Moon " } }) });
  peer.send({ kind: "bytes", exchangeId: sReq.exchangeId, bytes: sseEvent("content_block_delta", { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "pulls." } }) });
  peer.send({ kind: "bytes", exchangeId: sReq.exchangeId, bytes: sseEvent("content_block_stop", { type: "content_block_stop", index: 1 }) });
  peer.send({ kind: "bytes", exchangeId: sReq.exchangeId, bytes: sseEvent("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { input_tokens: null, cache_read_input_tokens: null, cache_creation_input_tokens: null, output_tokens: 25, output_tokens_details: { thinking_tokens: 15 } } }) });
  peer.send({ kind: "bytes", exchangeId: sReq.exchangeId, bytes: sseEvent("message_stop", { type: "message_stop" }) });
  peer.send({ kind: "end", exchangeId: sReq.exchangeId });
  const sRes = await peer.collectUntil("settled");
  assert.equal(sRes.last.status, "done");
  assert.equal(sRes.last.text, "Moon pulls.");
  assert.equal(sRes.last.cut, undefined);
  assert.deepEqual(sRes.seen.filter((e): e is Extract<WorkerEvent, { kind: "draft" }> => e.kind === "draft").map(e => e.text), ["Moon ", "pulls."]);
  const sUsed = sRes.seen.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
  assert.equal(sUsed.usage.status, "known");
  assert.equal(sUsed.usage.read, 40);
  assert.equal(sUsed.usage.reread, 10);
  assert.equal(sUsed.usage.cacheWrite, 5);
  assert.equal(sUsed.usage.written, 25);
  assert.equal(sUsed.usage.thinking, 15);
  assert.ok(sUsed.usage.costMicrodollars !== null && sUsed.usage.costMicrodollars > 0);

  peer.send({ kind: "submit", callId: "a-cut", revision: "r1", model: opus, text: "Cut me", route: streamRoute });
  await peer.next("accepted");
  const cReq = await peer.next("send");
  peer.send({ kind: "status", exchangeId: cReq.exchangeId, status: 200 });
  peer.send({ kind: "bytes", exchangeId: cReq.exchangeId, bytes: sseEvent("message_start", { type: "message_start", message: { id: "msg_c", type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 20, output_tokens: 1 } } }) });
  peer.send({ kind: "bytes", exchangeId: cReq.exchangeId, bytes: sseEvent("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }) });
  peer.send({ kind: "bytes", exchangeId: cReq.exchangeId, bytes: sseEvent("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Halfway" } }) });
  peer.send({ kind: "bytes", exchangeId: cReq.exchangeId, bytes: sseEvent("content_block_stop", { type: "content_block_stop", index: 0 }) });
  peer.send({ kind: "bytes", exchangeId: cReq.exchangeId, bytes: sseEvent("message_delta", { type: "message_delta", delta: { stop_reason: "max_tokens", stop_sequence: null }, usage: { output_tokens: 3000 } }) });
  peer.send({ kind: "bytes", exchangeId: cReq.exchangeId, bytes: sseEvent("message_stop", { type: "message_stop" }) });
  peer.send({ kind: "end", exchangeId: cReq.exchangeId });
  const cRes = await peer.collectUntil("settled");
  assert.equal(cRes.last.status, "done");
  assert.equal(cRes.last.cut, true);
  assert.equal(cRes.last.text, "Halfway");

  peer.send({ kind: "submit", callId: "a-stop", revision: "r1", model: opus, text: "Cancel me", route: streamRoute });
  await peer.next("accepted");
  const stopReq = await peer.next("send");
  peer.send({ kind: "status", exchangeId: stopReq.exchangeId, status: 200 });
  peer.send({ kind: "bytes", exchangeId: stopReq.exchangeId, bytes: sseEvent("message_start", { type: "message_start", message: { id: "msg_x", type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 15, output_tokens: 1 } } }) });
  peer.send({ kind: "cancel", callId: "a-stop" });
  const stopRes = await peer.collectUntil("settled");
  assert.equal(stopRes.last.status, "cancelled");
  assert.ok(stopRes.seen.some(e => e.kind === "abort" && e.exchangeId === stopReq.exchangeId));

  peer.send({ kind: "submit", callId: "a-miderr", revision: "r1", model: opus, text: "Mid error", route: streamRoute });
  await peer.next("accepted");
  const errReq = await peer.next("send");
  peer.send({ kind: "status", exchangeId: errReq.exchangeId, status: 200 });
  peer.send({ kind: "bytes", exchangeId: errReq.exchangeId, bytes: sseEvent("message_start", { type: "message_start", message: { id: "msg_e", type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 15, output_tokens: 1 } } }) });
  peer.send({ kind: "bytes", exchangeId: errReq.exchangeId, bytes: sseEvent("error", { type: "error", error: { type: "overloaded_error", message: "ANTHROPIC-SECRET-TEXT" } }) });
  peer.send({ kind: "end", exchangeId: errReq.exchangeId });
  const errRes = await peer.collectUntil("settled");
  assert.equal(errRes.last.status, "failed");
  assert.equal(JSON.stringify(errRes.seen).includes("ANTHROPIC-SECRET-TEXT"), false);
  for (const disk of disks.values()) assert.equal(JSON.stringify(disk.writes).includes("ANTHROPIC-SECRET-TEXT"), false);

  peer.send({ kind: "submit", callId: "a-key", revision: "r1", model: opus, text: "Bad key", route: streamRoute });
  await peer.next("accepted");
  const keyReq = await peer.next("send");
  peer.send({ kind: "no", exchangeId: keyReq.exchangeId, reason: "key-refused" });
  const keyRes = await peer.collectUntil("settled");
  assert.equal(keyRes.last.status, "failed");
  assert.equal(keyRes.last.reason, "key-refused");

  await peer.close();

  const reopened = worker();
  await reopened.open();
  reopened.send({ kind: "submit", callId: "a-cut", revision: "r1", model: opus, text: "Cut me", route: streamRoute });
  await reopened.next("accepted");
  const again = await reopened.next("settled");
  assert.equal(again.status, "done");
  assert.equal(again.cut, true);
  assert.equal(again.text, "Halfway");
  await reopened.close();
});

test("openai route enforces max_output_tokens across models, streams text/thinking, handles cut/reopen, stop, mid-stream error and refused key", { tags: ["alphaino.program", "alphaino.live-answer", "model.usage", "model.thinking", "model.longest-answer", "model.why-not"] }, async () => {
  const { worker, disks } = lab();
  const peer = worker();
  await peer.open();

  peer.send({ kind: "submit", callId: "o-short", revision: "r1", model: gpt54, text: "Too short", route: openaiRoute({ longest: 15 }) });
  assert.equal((await peer.next("refused")).reason, "invalid");

  for (const [id, level] of [[gpt54, "high"], [gpt4o, "off"], ["openai/gpt-6.2-astra", "high"]] as const) {
    const route = openaiRoute({ model: id, level, longest: 2000 });
    peer.send({ kind: "submit", callId: `o-cap-${id}`, revision: "r1", model: id, text: "Cap check", route });
    await peer.next("accepted");
    const req = await peer.next("send");
    assert.equal(req.api, "openai-responses");
    assert.deepEqual(req.headers, {});
    const body = JSON.parse(req.body);
    assert.equal(body.max_output_tokens, 2000, id);
    assert.equal(body.store, false, id);
    assert.equal(body.stream, true, id);
    peer.send({ kind: "no", exchangeId: req.exchangeId, reason: "stopped" });
    await peer.collectUntil("settled");
  }

  const streamRoute = openaiRoute({ longest: 2500 });
  peer.send({ kind: "submit", callId: "o-stream", revision: "r1", model: gpt54, text: "Explain tides", route: streamRoute });
  await peer.next("accepted");
  const sReq = await peer.next("send");
  peer.send({ kind: "status", exchangeId: sReq.exchangeId, status: 200 });
  for (const ev of [
    { type: "response.created", response: { id: "resp_s", status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item: { id: "rs_1", type: "reasoning", summary: [] } },
    { type: "response.reasoning_summary_text.delta", item_id: "rs_1", output_index: 0, summary_index: 0, delta: "Gravity." },
    { type: "response.output_item.done", output_index: 0, item: { id: "rs_1", type: "reasoning", summary: [{ type: "summary_text", text: "Gravity." }] } },
    { type: "response.output_item.added", output_index: 1, item: { id: "msg_1", type: "message", role: "assistant", status: "in_progress", content: [] } },
    { type: "response.output_text.delta", item_id: "msg_1", output_index: 1, content_index: 0, delta: "Oceans " },
    { type: "response.output_text.delta", item_id: "msg_1", output_index: 1, content_index: 0, delta: "rise." },
    { type: "response.output_item.done", output_index: 1, item: { id: "msg_1", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "Oceans rise." }] } },
    { type: "response.completed", response: { id: "resp_s", status: "completed", output: [], usage: { input_tokens: 50, input_tokens_details: { cached_tokens: 10, cache_write_tokens: 5 }, output_tokens: 30, output_tokens_details: { reasoning_tokens: 12 }, total_tokens: 80 } } },
  ]) {
    peer.send({ kind: "bytes", exchangeId: sReq.exchangeId, bytes: sseData(ev) });
  }
  peer.send({ kind: "end", exchangeId: sReq.exchangeId });
  const sRes = await peer.collectUntil("settled");
  assert.equal(sRes.last.status, "done");
  assert.equal(sRes.last.text, "Oceans rise.");
  assert.equal(sRes.last.cut, undefined);
  assert.deepEqual(sRes.seen.filter((e): e is Extract<WorkerEvent, { kind: "draft" }> => e.kind === "draft").map(e => e.text), ["Oceans ", "rise."]);
  const sUsed = sRes.seen.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
  assert.equal(sUsed.usage.status, "known");
  assert.equal(sUsed.usage.read, 35);
  assert.equal(sUsed.usage.reread, 10);
  assert.equal(sUsed.usage.cacheWrite, 5);
  assert.equal(sUsed.usage.written, 30);
  assert.equal(sUsed.usage.thinking, 12);
  assert.ok(sUsed.usage.costMicrodollars !== null && sUsed.usage.costMicrodollars > 0);

  peer.send({ kind: "submit", callId: "o-cut", revision: "r1", model: gpt54, text: "Cut me", route: streamRoute });
  await peer.next("accepted");
  const cReq = await peer.next("send");
  peer.send({ kind: "status", exchangeId: cReq.exchangeId, status: 200 });
  for (const ev of [
    { type: "response.created", response: { id: "resp_c", status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item: { id: "msg_c", type: "message", role: "assistant", status: "in_progress", content: [] } },
    { type: "response.output_text.delta", item_id: "msg_c", output_index: 0, content_index: 0, delta: "Truncated" },
    { type: "response.output_item.done", output_index: 0, item: { id: "msg_c", type: "message", role: "assistant", status: "incomplete", content: [{ type: "output_text", text: "Truncated" }] } },
    { type: "response.incomplete", response: { id: "resp_c", status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [], usage: { input_tokens: 20, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, output_tokens: 2500, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 2520 } } },
  ]) {
    peer.send({ kind: "bytes", exchangeId: cReq.exchangeId, bytes: sseData(ev) });
  }
  peer.send({ kind: "end", exchangeId: cReq.exchangeId });
  const cRes = await peer.collectUntil("settled");
  assert.equal(cRes.last.status, "done");
  assert.equal(cRes.last.cut, true);
  assert.equal(cRes.last.text, "Truncated");

  peer.send({ kind: "submit", callId: "o-stop", revision: "r1", model: gpt54, text: "Cancel me", route: streamRoute });
  await peer.next("accepted");
  const stopReq = await peer.next("send");
  peer.send({ kind: "status", exchangeId: stopReq.exchangeId, status: 200 });
  peer.send({ kind: "bytes", exchangeId: stopReq.exchangeId, bytes: sseData({ type: "response.created", response: { id: "resp_x", status: "in_progress", output: [] } }) });
  peer.send({ kind: "cancel", callId: "o-stop" });
  const stopRes = await peer.collectUntil("settled");
  assert.equal(stopRes.last.status, "cancelled");
  assert.ok(stopRes.seen.some(e => e.kind === "abort" && e.exchangeId === stopReq.exchangeId));

  peer.send({ kind: "submit", callId: "o-miderr", revision: "r1", model: gpt54, text: "Mid error", route: streamRoute });
  await peer.next("accepted");
  const errReq = await peer.next("send");
  peer.send({ kind: "status", exchangeId: errReq.exchangeId, status: 200 });
  peer.send({ kind: "bytes", exchangeId: errReq.exchangeId, bytes: sseData({ type: "response.failed", response: { id: "resp_e", status: "failed", error: { code: "server_error", message: "OPENAI-SECRET-TEXT" } } }) });
  peer.send({ kind: "end", exchangeId: errReq.exchangeId });
  const errRes = await peer.collectUntil("settled");
  assert.equal(errRes.last.status, "failed");
  assert.equal(JSON.stringify(errRes.seen).includes("OPENAI-SECRET-TEXT"), false);
  for (const disk of disks.values()) assert.equal(JSON.stringify(disk.writes).includes("OPENAI-SECRET-TEXT"), false);

  peer.send({ kind: "submit", callId: "o-key", revision: "r1", model: gpt54, text: "Bad key", route: streamRoute });
  await peer.next("accepted");
  const keyReq = await peer.next("send");
  peer.send({ kind: "no", exchangeId: keyReq.exchangeId, reason: "key-refused" });
  const keyRes = await peer.collectUntil("settled");
  assert.equal(keyRes.last.status, "failed");
  assert.equal(keyRes.last.reason, "key-refused");

  await peer.close();

  const reopened = worker();
  await reopened.open();
  reopened.send({ kind: "submit", callId: "o-cut", revision: "r1", model: gpt54, text: "Cut me", route: streamRoute });
  await reopened.next("accepted");
  const again = await reopened.next("settled");
  assert.equal(again.status, "done");
  assert.equal(again.cut, true);
  assert.equal(again.text, "Truncated");
  await reopened.close();
});

test("every OpenAI chat model sends max_output_tokens equal to longest and every Anthropic chat model honors longest without fallbacks", { tags: ["model.longest-answer"] }, async () => {
  const { worker } = lab();
  const peer = worker();
  await peer.open();

  for (const model of Object.values(OPENAI_MODELS)) {
    const id = `openai/${model.id}`;
    const level = model.reasoning ? (model.thinkingLevelMap?.high !== null ? "high" : "medium") : "off";
    const route = openaiRoute({ model: id, level, longest: 2000 });
    peer.send({ kind: "submit", callId: `all-o-${model.id}`, revision: "r1", model: id, text: "Hi", route });
    await peer.next("accepted");
    const req = await peer.next("send");
    assert.equal(JSON.parse(req.body).max_output_tokens, 2000, id);
    peer.send({ kind: "no", exchangeId: req.exchangeId, reason: "stopped" });
    await peer.collectUntil("settled");
  }

  for (const model of Object.values(ANTHROPIC_MODELS)) {
    const id = `anthropic/${model.id}`;
    const route = anthropicRoute({ model: id, level: "high", longest: 2000 });
    peer.send({ kind: "submit", callId: `all-a-${model.id}`, revision: "r1", model: id, text: "Hi", route });
    await peer.next("accepted");
    const req = await peer.next("send");
    const body = JSON.parse(req.body);
    assert.equal(body.max_tokens, 2000, id);
    assert.equal(body.fallbacks, undefined, id);
    assert.doesNotMatch(req.headers["anthropic-beta"] ?? "", /server-side-fallback/, id);
    if (body.thinking?.type === "enabled") {
      assert.ok(body.thinking.budget_tokens >= 1024 && body.thinking.budget_tokens < 2000, id);
    }
    peer.send({ kind: "no", exchangeId: req.exchangeId, reason: "stopped" });
    await peer.collectUntil("settled");
  }

  const runName = "run:question-token-check";
  const questionWords = "What did the captain write?";
  for (const [id, route] of [
    ["q-google", googleRoute()],
    ["q-anthropic-adaptive", anthropicRoute()],
    ["q-anthropic-budget", anthropicRoute({ model: haiku45 })],
    ["q-openai-54", openaiRoute()],
    ["q-openai-62", openaiRoute({ model: "openai/gpt-6.2-astra" })],
  ] as const) {
    peer.send({ kind: "submit", callId: id, revision: "r1", model: route.model, text: runName, route });
    await peer.next("accepted");
    const req = await peer.next("send");
    let places = 0;
    const replaced = JSON.stringify(JSON.parse(req.body, (_, value: unknown) => value === runName ? (places++, questionWords) : value));
    assert.equal(places, 1, id);
    assert.ok(replaced.includes(questionWords) && !replaced.includes(runName), id);
    peer.send({ kind: "no", exchangeId: req.exchangeId, reason: "stopped" });
    await peer.collectUntil("settled");
  }

  await peer.close();
});

test("Google toolUsePromptTokenCount is counted and priced on a second tool-use turn with dynamic worker tools", { tags: ["model.usage", "alphaino.program"] }, async () => {
  const model = GOOGLE_MODELS["gemini-4-neon"]!;
  const ev = { streamComplete: true, producedText: true, producedThinking: false, producedToolCall: false, stopReason: "stop" as const };
  const baseUsage = { input: 100, output: 40, cacheRead: 20, cacheWrite: 0, totalTokens: 210, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  const withToolUse = evaluateUsageCounts(
    { input: 120, reread: 20, toolUseInput: 50, answer: 30, thinking: 10, total: 210 },
    ev,
    model,
    baseUsage,
  );
  assert.equal(withToolUse.status, "known");
  assert.equal(withToolUse.read, 150);
  assert.equal(withToolUse.reread, 20);
  assert.equal(withToolUse.written, 40);
  assert.equal(withToolUse.thinking, 10);
  assert.ok(withToolUse.costMicrodollars !== null && withToolUse.costMicrodollars > 0);

  const withoutToolUse = evaluateUsageCounts(
    { input: 120, reread: 20, answer: 30, thinking: 10, total: 160 },
    ev,
    model,
    { ...baseUsage, totalTokens: 160, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: (model.cost.input * 100 + model.cost.cacheRead * 20 + model.cost.output * 40) / 1_000_000 } },
  );
  assert.equal(withoutToolUse.status, "known");
  assert.ok(withToolUse.costMicrodollars! > withoutToolUse.costMicrodollars!, "toolUsePromptTokenCount adds input cost");

  const badTotal = evaluateUsageCounts(
    { input: 120, reread: 20, toolUseInput: 50, answer: 30, thinking: 10, total: 160 },
    ev,
    model,
    baseUsage,
  );
  assert.deepEqual(badTotal, { status: "unknown", reason: "ambiguous" });

  const badToolUse = evaluateUsageCounts(
    { input: 120, reread: 20, toolUseInput: -5, answer: 30, thinking: 10, total: 155 },
    ev,
    model,
    baseUsage,
  );
  assert.deepEqual(badToolUse, { status: "unknown", reason: "ambiguous" });

  const { worker } = lab();
  const peer = worker();
  await peer.open();
  const tools = [
    { name: "read", description: "Read one operation", parameters: { type: "object", properties: { operation: { type: "string" } }, required: ["operation"] } },
  ];
  peer.send({ kind: "submit", callId: "g-tool-2", revision: "r1", model: neon, text: "Check tasks", route: googleRoute(), tools });
  await peer.next("accepted");
  const turn1 = await peer.next("send");
  const turn1Body = JSON.parse(turn1.body);
  assert.equal(turn1Body.tools?.[0]?.functionDeclarations?.[0]?.name, "read");
  peer.send({ kind: "status", exchangeId: turn1.exchangeId, status: 200 });
  peer.send({
    kind: "bytes",
    exchangeId: turn1.exchangeId,
    bytes: sseData({
      candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "read", args: { operation: "task.list" } } }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 },
    }),
  });
  peer.send({ kind: "end", exchangeId: turn1.exchangeId });
  const inv = await peer.collectUntil("invoke");
  assert.equal(inv.last.operation, "read");
  assert.deepEqual(inv.last.input, { operation: "task.list" });
  assert.equal(inv.seen.some(e => e.kind === "waiting"), false, "dynamic host tools do not sleep on worker approval");
  peer.send({ kind: "result", exchangeId: inv.last.exchangeId, text: "{\"tasks\":3}", isError: false });

  const turn2 = await peer.next("send");
  peer.send({ kind: "status", exchangeId: turn2.exchangeId, status: 200 });
  peer.send({
    kind: "bytes",
    exchangeId: turn2.exchangeId,
    bytes: sseData({
      candidates: [{ content: { role: "model", parts: [{ text: "There are 3 tasks." }] }, finishReason: "STOP" }],
      usageMetadata: {
        promptTokenCount: 120,
        cachedContentTokenCount: 20,
        toolUsePromptTokenCount: 80,
        candidatesTokenCount: 15,
        thoughtsTokenCount: 5,
        totalTokenCount: 220,
      },
    }),
  });
  peer.send({ kind: "end", exchangeId: turn2.exchangeId });
  const settled = await peer.collectUntil("settled");
  assert.equal(settled.last.status, "done");
  assert.equal(settled.last.text, "There are 3 tasks.");
  const turn2Used = settled.seen.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
  assert.equal(turn2Used.usage.status, "known");
  assert.equal(turn2Used.usage.read, 180);
  assert.equal(turn2Used.usage.reread, 20);
  assert.equal(turn2Used.usage.written, 20);
  assert.equal(turn2Used.usage.thinking, 5);
  const expectedDollars = (model.cost.input * 180 + model.cost.cacheRead * 20 + model.cost.output * 20) / 1_000_000;
  assert.equal(turn2Used.usage.costMicrodollars, Math.ceil(expectedDollars * 1_000_000));
  await peer.close();
});
