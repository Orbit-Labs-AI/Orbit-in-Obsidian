import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { authModule, deleteAccount, keyEntry, updateAccount, type KeyEntry } from "../../../src/contracts/auth.ts";
import { modelDoor, type ModelAnswer, type ModelDoor, type WorkerModelSend, type WorkerModelUsed, type WorkerStreamReply } from "../../../src/contracts/door.ts";
import { choose, chooseAccount, consents, createConsent, deleteConsent, exchanges, listAccounts, listModels, listUsage, modelModule, monthLimit, reserveRequest, settleRequest, status } from "../../../src/contracts/model.ts";
import { net, secrets, workers, type Secrets } from "../../../src/contracts/services.ts";
import { offer, Orbit, Refusal, updateSettings, type AnyOperation } from "../../../src/kernel/index.ts";
import { modules as own } from "../../../src/modules/index.ts";
import { createObsidianNet } from "../../../src/platform/services/index.ts";
import { STREAM_WINDOW_BYTES } from "../../../src/shared/model/exchange.ts";
import { createWorker } from "../../../src/workers/alphaino/owner.ts";
import type { Command, WorkerEvent } from "../../../src/workers/alphaino/protocol.ts";
import { exampleKeys, hosted, sampleKeys, StandInProviders, type StandInName } from "../../kit/accounts.ts";
import { modelHost, listsModels, passOn } from "../../kit/models.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import { createFakeWorkers } from "../../kit/services/workers.ts";
import { Device, World } from "../../kit/world/world.ts";

const NEON = { model: "google/gemini-4-neon", level: "high", api: "google-generative-ai", path: "/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse", longest: 65_536 } as const;
const encoder = new TextEncoder(), sizeOf = (text: string) => encoder.encode(text).byteLength;
const real = [authModule, modelModule].map(one => own.find(({ of }) => of === one)!);
const bodyOf = (asked: number, more: object = {}) => JSON.stringify({
  contents: [{ role: "user", parts: [{ text: "How do whales sleep?" }] }], generationConfig: { maxOutputTokens: asked, thinkingConfig: { thinkingLevel: "HIGH" } }, ...more,
});
const code = (wanted: string) => (error: unknown) => (error as { readonly code?: string }).code === wanted;

async function open(t: TestContext, { provider = "google" as StandInName, model = NEON.model as string, level = NEON.level as string, phoneWire = false, consent = true, longest = 0, month = 0, device = "computer" as "computer" | "phone" | "tablet", worker = listsModels, maxActive = 4 } = {}) {
  const world = new World(7), here = new Device(world, real), got: { door?: ModelDoor; entry?: KeyEntry } = {};
  const providers = new StandInProviders(), end = new AbortController(), raw = new Map<string, string>(), fake = createFakeWorkers({ signal: end.signal, maxActive });
  t.after(() => { end.abort(); });
  const web = createFakeNet({ signal: end.signal, handler: (request, signal) => providers.answer(request, signal) });
  const network = phoneWire ? (await createObsidianNet({ desktop: false, signal: end.signal, isOnline: () => true })).service : web.service;
  if (phoneWire) {
    const send: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      strictEqual(request.credentials, "omit");
      strictEqual(request.redirect, "manual");
      const headers = Object.fromEntries(request.headers.entries());
      const reply = await providers.answer({ url: request.url, headers, body: await request.text() }, request.signal);
      const response = { status: reply.status, headers: reply.headers };
      if ("body" in reply) return new Response(new Uint8Array(reply.body), response);
      const pieces = reply.out[Symbol.asyncIterator]();
      return new Response(new ReadableStream<Uint8Array>({
        async pull(stream) {
          const piece = await pieces.next();
          if (piece.done) stream.close();
          else stream.enqueue(piece.value);
        },
      }), response);
    };
    t.mock.method(globalThis, "fetch", send);
  }
  fake.register("alphaino", worker);
  const vault = { waits: Promise.resolve() };
  const keychain: Secrets = {
    async get(name) { await world.pause(1); const found = raw.get(name); await vault.waits; return found; },
    async set(name, value) { await world.pause(1); if (value === null) raw.delete(name); else raw.set(name, value); },
  };
  const begin = async (withKeys = true) => {
    here.orbit = await world.finish(Orbit.open(here.host(), real, { ...here.setup(), environment: { device: device === "tablet" ? "phone" : device }, services: [offer(net, network), ...withKeys ? [offer(secrets, keychain)] : [], offer(workers, fake.service), modelHost(end.signal, device)] }));
    await world.finish(here.orbit.caughtUp());
    delete got.door;
    const stops = [here.orbit.me.items(modelDoor, ([item]) => { if (item) void item.load().then(door => { got.door = door; }); }),
      here.orbit.me.items(keyEntry, ([item]) => { if (item) void item.load().then(entry => { got.entry = entry; }); })];
    await until(() => !!got.door && !!got.entry, "the door and the entry for keys");
    for (const stop of stops) stop();
  };
  const settle = async () => { for (let turn = 0; turn < 12; turn++) { await world.run(); await new Promise(setImmediate); } };
  const until = async (holds: () => boolean, what: string) => {
    for (let turn = 0; turn < 400; turn++) { if (holds()) return; await world.run(); await new Promise(setImmediate); }
    throw new Error(`never came: ${what}`);
  };
  await begin();
  const press = <I, O>(operation: AnyOperation & { readonly input: { check(value: unknown, path?: string): I }; readonly output?: { check(value: unknown, path?: string): O } }, input: NoInfer<I>) =>
    world.finish(here.orbit.me.call(operation, input, { press: here.orbit.press() }));
  const { account } = await world.finish(got.entry!.connect({ provider, label: "Own key", key: exampleKeys[provider] }, { caller: here.orbit.me, press: here.orbit.press() }));
  await press(choose, { model, level });
  await press(chooseAccount, { account });
  await press(updateSettings, { for: "device", set: { "model.month-limit": month } });
  await press(updateSettings, { for: "person", set: { "model.longest-answer": longest } });
  const ask = async (seal?: string) => (await world.finish(here.orbit.me.call(status, { ...(seal !== undefined && { seal }) }))).out;
  const { terms: before } = await ask(), terms = before!;
  const agree = async (input: { readonly account: typeof account; readonly model: string; readonly notice: string }) => {
    const preview = await world.finish(here.orbit.me.call(createConsent, input, { dry: true }));
    ok(preview.plan);
    return world.finish(here.orbit.me.call(createConsent, input, { press: here.orbit.press(), plan: preview.plan.seal }));
  };
  if (consent) await agree({ account, model, notice: terms.notice });
  const rows = () => [...here.orbit.me.all(exchanges)].map(({ written, cost, counted }) => ({ written, cost, counted }));
  let serial = 0;
  const begun = async (request: `request:${string}` = "request:one", signal = new AbortController().signal) => {
    const said: WorkerStreamReply[] = [];
    const answer = await world.finish(got.door!.open({ request, model, level: NEON.level, seal: terms.seal, signal, reply: message => { said.push(message); } }));
    const send = (more: Partial<WorkerModelSend> = {}) => {
      const body = more.body ?? bodyOf(answer.route.longest), exchangeId = more.exchangeId ?? `exchange-${++serial}`;
      passOn(answer, { kind: "send", callId: "call", exchangeId, handle: answer.route.handle, model: answer.route.model, api: NEON.api, headers: {}, bytes: sizeOf(body), ...more, body });
      return exchangeId;
    };
    const no = () => said.flatMap(one => one.kind === "no" ? [one.reason] : []);
    return { answer, said, send, no, text: () => new TextDecoder().decode(Buffer.concat(said.flatMap(one => one.kind === "bytes" ? [one.bytes] : []))) };
  };
  return { here, world, web, vault, providers, got, fake, press, agree, ask, settle, until, begin, begun, rows, account, terms };
}
type Opened = Awaited<ReturnType<typeof open>>;
const known = (exchangeId: string, { read = 12, written = 0, cost = null as number | null } = {}): WorkerModelUsed => ({
  kind: "used", callId: "call", exchangeId, usage: { status: "known", read, reread: 0, cacheWrite: 0, written, thinking: 0, costMicrodollars: cost },
  evidence: { streamComplete: true, producedText: true, producedThinking: false, producedToolCall: false, stopReason: "stop" },
});
const unknown = (exchangeId: string): WorkerModelUsed => ({ ...known(exchangeId), usage: { status: "unknown", reason: "missing" } });
async function answered(it: Opened, { answer, send }: { readonly answer: ModelAnswer; send(): string }, used: (id: string) => WorkerModelUsed) {
  const before = it.providers.answers.length, id = send();
  await it.until(() => it.providers.answers.length > before, "the request");
  const asking = it.providers.answers[before]!;
  asking.say("In halves.");
  asking.end();
  await it.settle();
  answer.take(used(id));
  await it.settle();
  return asking;
}
async function start(it: Opened, model: string, level: string) {
  const events: WorkerEvent[] = [], request = "request:whales" as const;
  let post: (command: Command) => void;
  const answer = await it.world.finish(it.got.door!.open({ request, model, level, seal: it.terms.seal, signal: new AbortController().signal, reply: message => post(message) }));
  post = createWorker({
    send: event => { events.push(event); if (event.kind === "send" || event.kind === "read" || event.kind === "used" || event.kind === "abort") passOn(answer, event); },
    open: async () => new MemoryStorage(), own: async (_name, use) => { await use(true); },
  });
  const seen = (kind: WorkerEvent["kind"]) => events.some(one => one.kind === kind), draft = () => events.flatMap(one => one.kind === "draft" ? [one.text] : []).join("");
  post({ kind: "open", vaultId: "door", agentId: "one" });
  await it.until(() => seen("ready"), "ready");
  post({ kind: "submit", callId: "call", revision: "1", model, text: "How do whales sleep?", route: answer.route });
  return { events, seen, draft, answer, post };
}

for (const [provider, id, path] of hosted) for (const device of ["computer", "phone"] as const) {
  test(`${provider} on ${device}: a checked key streams only to its own address and settles the capped answer`, { tags: ["auth.api-key", "model.disclosure", "model.longest-answer", "model.usage", "alphaino.live-answer"] }, async t => {
    const model = provider + "/" + id, level = provider === "mistral" ? "off" : "high", longest = 4_000;
    const it = await open(t, { provider, model, device, level, longest, month: 1, phoneWire: device === "phone" });
    const { events, draft, answer, seen } = await start(it, model, level);
    await it.until(() => it.providers.answers.length === 1 || seen("settled"), provider);
    const asking = it.providers.answers[0];
    ok(asking, JSON.stringify(events.at(-1)));
    const { parsed } = asking;
    deepStrictEqual([asking.path, parsed.model, parsed.max_tokens ?? parsed.max_completion_tokens ?? parsed.max_output_tokens], [path, id, longest]);
    deepStrictEqual(it.providers.asked, Array(2).fill({ provider, key: exampleKeys[provider] }));
    strictEqual(it.rows()[0]?.written, longest);
    asking.say("In ");
    await it.until(() => draft() === "In ", "streaming before completion");
    asking.say("halves.");
    asking.end({ read: 20, written: 15 });
    await it.until(() => seen("settled"), "finished");
    await it.world.finish(answer.close());
    strictEqual(draft(), "In halves.");
    deepStrictEqual(it.rows().map(row => [row.written, row.counted, row.cost > 0]), [[15, true, true]]);
    ok(!JSON.stringify(events).includes(exampleKeys[provider]));
  });
}


for (const [provider, id] of hosted) {
  test(`${provider}: Stop cuts the stream and a refusal never retries with another key`, { tags: ["agent.stop", "model.why-not"] }, async t => {
    const model = provider + "/" + id, level = provider === "mistral" ? "off" : "high";
    for (const turn of ["stop", "refusal", "withdraw", "remove"]) {
      const it = await open(t, { provider, model, level, longest: 4_000 });
      if (turn === "refusal") it.providers.refuse(429);
      const { events, answer, post, seen } = await start(it, model, level);
      if (turn !== "refusal") {
        await it.until(() => it.providers.answers.length === 1, "a stream");
        const asking = it.providers.answers[0]!;
        if (turn === "stop") post({ kind: "cancel", callId: "call" });
        if (turn === "withdraw") await it.press(deleteConsent, { account: it.account });
        if (turn === "remove") await it.press(deleteAccount, { account: it.account });
        await it.until(() => asking.left, "the stream to close");
      }
      await it.until(() => seen("settled"), "a final answer");
      await it.world.finish(answer.close());
      const last = events.find(e => e.kind === "settled");
      ok(last && last.status !== "done");
      strictEqual(it.web.requests.filter(one => one.method === "POST").length, 1);
      ok(!JSON.stringify(events).includes(exampleKeys[provider]));
      if (turn === "refusal") strictEqual(it.rows()[0]?.cost, 0);
    }
  });
}

for (const device of ["computer", "phone"] as const) test(`on a ${device} the request goes to the agreed address with the key, and words come back while they are written`, { tags: ["model.disclosure", "model.usage", "alphaino.live-answer"] }, async t => {
  const it = await open(t, { device }), { answer, seen, events, draft } = await start(it, NEON.model, NEON.level);
  await it.until(() => it.providers.answers.length === 1, "the request");
  const [asking] = it.providers.answers;
  deepStrictEqual([asking!.path, asking!.headers["x-goog-api-key"], asking!.parsed.generationConfig.maxOutputTokens], [NEON.path, sampleKeys.google, NEON.longest]);
  match(JSON.stringify(asking!.parsed.contents), /How do whales sleep\?/);
  strictEqual(it.rows()[0]!.counted, false);
  asking!.say("In ");
  await it.until(() => draft() === "In ", "the first word");
  asking!.say("halves.");
  await it.until(() => draft() === "In halves.", "the second word");
  asking!.end({ read: 1_000, written: 200, thinking: 300 });
  await it.until(() => seen("settled"), "the end");
  const last = events.at(-1);
  ok(last?.kind === "settled" && last.status === "done" && last.text === "In halves.");
  await it.world.finish(answer.close());
  deepStrictEqual(it.rows(), [{ written: 500, cost: 10_500, counted: true }]);
  strictEqual((await it.ask()).terms?.month.used, 10_500);
  ok(!JSON.stringify(events).includes(sampleKeys.google));
});

test("without secure storage after restart even a previously agreed phone account cannot pay or send", { tags: ["auth.ways", "model.why-not"] }, async t => {
  const it = await open(t, { device: "phone" });
  await it.world.finish(it.here.orbit.close());
  await it.begin(false);
  const state = await it.ask();
  deepStrictEqual([state.blocked?.why, state.terms], ["no-keychain", null]);
  await rejects(it.begun(), code("no-keychain"));
  deepStrictEqual([it.providers.answers.length, it.rows()], [0, []]);
});

test("a model with no output capacity is unavailable in the list and at the door without a charge", { tags: ["model.why-not", "model.cost-limit"] }, async t => {
  const model = "google/gemini-2.5-pro";
  const it = await open(t, { worker: api => listsModels({ ...api, post(message) {
    const copy = structuredClone(message) as { snapshot: { providers: { id: string; models: { id: string; maxTokens: number }[] }[] } };
    for (const one of copy.snapshot.providers) for (const row of one.models) if (`${one.id}/${row.id}` === model) row.maxTokens = 0;
    api.post(copy);
  } }) });
  const { out } = await it.world.finish(it.here.orbit.me.call(listModels, {}));
  strictEqual(out.models.find(row => row.model === model)?.blocked?.why, "unsupported-provider");
  const signal = new AbortController().signal;
  await rejects(it.world.finish(it.got.door!.terms({ model, level: "high" }, signal)), code("unsupported-provider"));
  await rejects(it.world.finish(it.got.door!.open({ model, level: "high", signal, request: "request:unsupported", seal: it.terms.seal, reply: () => {} })), code("unsupported-provider"));
  deepStrictEqual([it.providers.answers.length, it.rows()], [0, []]);
});

test("nothing is opened on terms that no longer hold, and a provider that the program can't speak to is refused before anything is agreed", { tags: ["model.disclosure", "model.why-not"] }, async t => {
  const silent = await open(t, { consent: false });
  await rejects(silent.begun(), code("consent"));
  await rejects(silent.world.finish(silent.got.door!.terms({}, new AbortController().signal)), code("consent"));
  const it = await open(t);
  deepStrictEqual(await it.world.finish(it.got.door!.terms({}, new AbortController().signal)), it.terms);
  await it.press(updateSettings, { for: "device", set: { "model.month-limit": 7 } });
  await it.begun();
  await it.press(updateSettings, { for: "person", set: { "model.longest-answer": 2_000 } });
  await rejects(it.begun(), code("changed"));
  deepStrictEqual([silent, it].map(one => one.providers.answers.length), [0, 0]);
});

for (const device of ["computer", "phone"] as const) test(`on a ${device} status, list and door agree and only a yes opens the door at each provider`, { tags: ["model.why-not", "model.disclosure"] }, async t => {
  for (const [provider, model] of [["anthropic", "anthropic/claude-opus-5-6"], ["google", NEON.model], ["openai", "openai/gpt-6.3-astra"]] as const) {
    const it = await open(t, { device, provider, model, consent: false });
    const { out } = await it.world.finish(it.here.orbit.me.call(listModels, {})), state = await it.ask(), door = () => it.world.finish(it.got.door!.terms({}, new AbortController().signal));
    const listed = out.models.find(one => one.model === model)!;
    deepStrictEqual([listed.blocked, state.blocked?.why], [null, "consent"], model);
    await rejects(door(), code("consent"));
    await it.agree({ account: it.account, model, notice: it.terms.notice });
    deepStrictEqual(await door(), it.terms);
  }
});

test("an account that is removed and added again with the same provider, name and key is another account and needs a yes of its own", { tags: ["model.disclosure", "auth.remove-account"] }, async t => {
  const it = await open(t), terms = it.terms;
  await it.press(deleteAccount, { account: it.account });
  await it.settle();
  strictEqual((await it.ask(terms.seal)).blocked?.why, "account-gone");
  const { account } = await it.world.finish(it.got.entry!.connect({ provider: "google", label: "Own key", key: sampleKeys.google }, { caller: it.here.orbit.me, press: it.here.orbit.press() }));
  ok(account !== it.account);
  strictEqual((await it.ask()).blocked?.why, "account-gone");
  await it.press(chooseAccount, { account });
  strictEqual((await it.ask()).blocked?.why, "consent");
  strictEqual((await it.ask(terms.seal)).blocked?.why, "changed");
  await rejects(it.begun(), code("changed"));
});

test("a small thinking budget stays small and fits exactly beside the room set aside for the answer", { tags: ["model.longest-answer", "model.thinking"] }, async t => {
  const it = await open(t, { model: "google/gemini-2.5-pro", longest: 2_000 }), run = await it.begun();
  const send = () => run.send({ body: bodyOf(2_000, { generationConfig: { maxOutputTokens: 2_000, thinkingConfig: { thinkingBudget: 128 } } }) });
  for (const [written, limit] of [[848, 2_000], [1, 1_152]] as const) {
    const asked = await answered(it, { ...run, send }, id => known(id, { written, cost: 10 }));
    deepStrictEqual(asked.parsed.generationConfig, { maxOutputTokens: limit, thinkingConfig: { thinkingBudget: 128 } });
  }
  send();
  await it.settle();
  deepStrictEqual([run.no(), it.providers.answers.length], [["answer-full"], 2]);
});

test("a malformed thinking option is refused without a reservation", { tags: ["model.thinking", "model.cost-limit"] }, async t => {
  const it = await open(t), run = await it.begun();
  run.send({ body: bodyOf(2_000, { generationConfig: { maxOutputTokens: 2_000, thinkingConfig: [] } }) });
  await it.settle();
  deepStrictEqual([run.no(), it.providers.answers.length, it.rows()], [["not-allowed"], 0, []]);
});

test("thinking fits into what is left of an answer on every turn, with room for words, and stops when there is none", { tags: ["model.longest-answer", "model.thinking"] }, async t => {
  const it = await open(t, { model: "google/gemini-2.5-pro", longest: 16_000 }), run = await it.begun();
  const body = bodyOf(16_000, { generationConfig: { maxOutputTokens: 16_000, thinkingConfig: { includeThoughts: true, thinkingBudget: 32_768 } } });
  const sent: unknown[] = [];
  for (const written of [13_000, 1_500]) sent.push((await answered(it, { ...run, send: () => run.send({ body }) }, id => known(id, { written, cost: 10 }))).parsed.generationConfig);
  deepStrictEqual(sent, [[16_000, 14_976], [3_000, 1_976]].map(([maxOutputTokens, thinkingBudget]) => ({ maxOutputTokens, thinkingConfig: { includeThoughts: true, thinkingBudget } })));
  run.send({ body });
  await it.settle();
  deepStrictEqual([run.no(), it.providers.answers.length], [["answer-full"], 2]);
  strictEqual(it.rows().reduce((sum, row) => sum + row.written, 0), 14_500);
});

const lasts: Record<string, { last?: (turn: number, body: string) => string | null; asked: number; no: readonly string[]; sent: number }> = {
  "it has changed twice just before": { last: (turn, body) => turn < 3 ? null : body, asked: 3, no: [], sent: 1 },
  "it never comes to rest": { last: () => null, asked: 20, no: ["changed"], sent: 0 },
  "it is taken back": { last: () => { throw new Refusal("changed", "Taken back"); }, asked: 1, no: ["changed"], sent: 0 },
  "it has grown beyond what was reserved": { last: (_, body) => body + " ".repeat(100), asked: 1, no: ["changed"], sent: 0 },
  "it is another kind of request": { last: () => "{}", asked: 1, no: ["changed"], sent: 0 },
  "it can't be made": { last: () => { throw new Error("There is no place for it"); }, asked: 1, no: ["broken"], sent: 0 },
  "nobody gives it": { asked: 0, no: ["not-allowed"], sent: 0 },
};
for (const [when, { last, asked, no, sent }] of Object.entries(lasts)) test(`the door asks for the body when nothing is left to wait for; when ${when}, ${sent ? "the last one leaves" : "nothing leaves and nothing is spent"}`, { tags: ["model.disclosure", "model.cost-limit"] }, async t => {
  const it = await open(t), { answer, no: said } = await it.begun(), body = bodyOf(answer.route.longest), seen: string[] = [];
  answer.take({ kind: "send", callId: "call", exchangeId: "one", handle: answer.route.handle, model: answer.route.model, api: NEON.api, headers: {}, bytes: sizeOf(body), body }, last && (async () => {
    seen.push(it.rows().map(({ cost, counted }) => `${cost! > 0} ${counted}`).join());
    return () => last(seen.length, body);
  }));
  await it.settle();
  deepStrictEqual([seen, said(), it.providers.answers.length], [Array.from({ length: asked }, () => "true false"), no, sent]);
  strictEqual(it.rows().filter(({ cost, counted }) => cost! > 0 || !counted).length, sent, "what didn't leave is given back");
});

test("Stop while the body is asked for keeps it here and gives the reservation back", { tags: ["agent.stop", "model.cost-limit"] }, async t => {
  const it = await open(t), stop = new AbortController(), { answer, no } = await it.begun("request:one", stop.signal), body = bodyOf(answer.route.longest);
  answer.take({ kind: "send", callId: "call", exchangeId: "one", handle: answer.route.handle, model: answer.route.model, api: NEON.api, headers: {}, bytes: sizeOf(body), body }, async () => { stop.abort(); return () => body; });
  await it.settle();
  deepStrictEqual([it.providers.answers.length, no(), it.rows().map(({ cost, counted }) => [cost, counted])], [0, ["stopped"], [[0, true]]]);
});

test("a request of another kind than the one that was opened isn't sent and costs nothing", { tags: ["model.disclosure", "model.longest-answer"] }, async t => {
  const it = await open(t), { send, no } = await it.begun();
  const text = { parts: [{ text: "Hello" }] };
  for (const more of [
    { handle: "handle:other" }, { model: "google/gemini-2.5-flash" }, { api: "anthropic-messages" as const }, { body: "no json" }, { body: "[]" },
    { body: bodyOf(100, { cachedContent: "cachedContents/1" }) }, { body: bodyOf(100, { tools: [{ googleSearch: {} }] }) },
    { body: bodyOf(100, { contents: [{ parts: [{ fileData: { fileUri: "https://example.org/" } }] }] }) },
    { body: bodyOf(100, { generationConfig: { maxOutputTokens: 100, candidateCount: 4 } }) }, { body: JSON.stringify({ contents: [text] }) }, { body: bodyOf(0) },
  ]) send(more);
  send({ body: bodyOf(100, { contents: [{ parts: [{ text: "x".repeat(20_971_520) }] }] }) });
  await it.settle();
  deepStrictEqual(no().sort(), [...Array.from({ length: 11 }, () => "not-allowed"), "too-large"].sort());
  deepStrictEqual([it.providers.answers.length, it.rows()], [0, []]);
});

test("whatever ends the agreement ends the stream, says why, and keeps the most it can have cost", { tags: ["model.disclosure", "auth.remove-account", "model.usage"] }, async t => {
  const ways: readonly [string, (it: Opened, stop: AbortController, asked: { readonly answer: ModelAnswer; readonly id: string }) => unknown, readonly string[]][] = [
    ["consent taken back", it => it.press(deleteConsent, { account: it.account }), ["consent"]],
    ["account removed", it => it.press(deleteAccount, { account: it.account }), ["changed"]],
    ["another key", it => it.press(updateAccount, { account: it.account, newKey: true }), ["changed"]],
    ["the request was stopped", (_it, stop) => { stop.abort(); }, ["stopped"]],
    ["the program stopped it", (_it, _stop, { answer, id }) => { answer.take({ kind: "abort", exchangeId: id }); }, []],
    ["Orbit closed the door while the answer was coming", it => it.world.finish(it.here.orbit.leaving()), ["stopped"]],
    ["the connection broke", it => { it.providers.answers[0]!.cut(); }, ["stream-cut"]],
  ];
  for (const [name, happens, reasons] of ways) {
    const it = await open(t), stop = new AbortController(), { answer, send, no, said } = await it.begun("request:one", stop.signal), id = send();
    await it.until(() => it.providers.answers.length === 1, "the request");
    it.providers.answers[0]!.say("In ");
    await it.until(() => said.some(one => one.kind === "bytes"), "the first word");
    await happens(it, stop, { answer, id });
    await it.until(() => it.providers.answers[0]!.left, name);
    await it.settle();
    answer.take(known(id, { written: 1 }));
    await it.world.finish(answer.close());
    deepStrictEqual(no(), reasons, name);
    const [row] = it.rows();
    deepStrictEqual([row!.written, row!.counted, row!.cost > NEON.longest * 15], [NEON.longest, false, true], name);
  }
});

test("terms that change while a request waits for its key stop it before it leaves", { tags: ["model.disclosure"] }, async t => {
  const ways: readonly [string, (it: Opened) => unknown, string][] = [
    ["consent", it => it.press(deleteConsent, { account: it.account }), "consent"],
    ["account", it => it.press(deleteAccount, { account: it.account }), "no-account"],
    ["length", it => it.press(updateSettings, { for: "person", set: { "model.longest-answer": 2_000 } }), "changed"],
  ];
  for (const [name, happens, reason] of ways) {
    const it = await open(t), { send, no } = await it.begun(), gate = Promise.withResolvers<void>();
    it.vault.waits = gate.promise;
    send();
    await it.settle();
    await happens(it);
    gate.resolve();
    await it.until(() => no().length === 1, name);
    deepStrictEqual([it.providers.answers.length, it.rows().filter(one => one.cost > 0)], [0, []], name);
    deepStrictEqual(no(), [reason], name);
  }
});

test("at whatever moment consent goes, no request leaves after it", { tags: ["model.disclosure"] }, async t => {
  const it = await open(t), { terms, account } = it, late: number[] = [];
  let moment = 0, sent = 0;
  const isAgreed = () => [...it.here.orbit.me.all(consents)].some(one => one.notice === terms.notice);
  it.web.setHandler((request, signal) => { sent++; if (!isAgreed()) late.push(moment); return it.providers.answer(request, signal); });
  for (; moment < 40; moment++) {
    if (!isAgreed()) await it.agree({ account, model: NEON.model, notice: terms.notice });
    const { answer, send, no } = await it.begun(`request:${moment}`);
    const go = () => it.here.orbit.me.call(deleteConsent, { account }, { press: it.here.orbit.press() }), before = (20 - moment) * 4;
    let gone: PromiseLike<unknown> | undefined;
    if (before > 0) { gone = go(); await it.world.finish(it.world.pause(before)); }
    send();
    if (before <= 0) { await it.world.finish(it.world.pause(-before)); gone = go(); }
    await it.world.finish(gone!);
    await it.until(() => no().length === 1, `the end at ${moment}`);
    await it.world.finish(answer.close());
  }
  ok(sent > 0 && sent < 40, `both sides of the race were seen: ${sent}`);
  deepStrictEqual(late, []);
});

test("all exchanges of a request share one allowance, over later openings and a restart, and a missing count uses it up", { tags: ["model.longest-answer", "model.usage"] }, async t => {
  const it = await open(t, { longest: 2_000 }), first = await it.begun();
  strictEqual(first.answer.route.longest, 2_000);
  const one = await answered(it, first, id => known(id, { written: 1_200, cost: 18_036 }));
  const two = await answered(it, first, id => known(id, { written: 300, cost: 4_536 }));
  deepStrictEqual([one, two].map(({ parsed }) => parsed.generationConfig.maxOutputTokens), [2_000, 800]);
  strictEqual(two.parsed.generationConfig.thinkingConfig.thinkingLevel, "HIGH");
  await it.world.finish(first.answer.close());
  await it.world.finish(it.here.orbit.close());
  await it.begin();
  const again = await it.begun(), three = await answered(it, again, unknown);
  strictEqual(three.parsed.generationConfig.maxOutputTokens, 500);
  again.send();
  await it.settle();
  deepStrictEqual(again.no(), ["answer-full"]);
  await rejects(it.begun(), code("answer-full"));
  strictEqual((await it.begun("request:two")).answer.route.longest, 2_000);
});

test("an exchange goes out once, for good, and a refused replay after restart never wipes its reservation", { tags: ["model.cost-limit", "model.usage"] }, async t => {
  for (const longest of [0, 16_000]) {
    const it = await open(t, { longest, month: 20 }), first = await it.begun();
    first.send({ exchangeId: "same", body: bodyOf(1_000) });
    first.send({ exchangeId: "same", body: bodyOf(1_000) });
    await it.until(() => it.providers.answers.length === 1, "the request");
    it.providers.answers[0]!.say("In halves.");
    it.providers.answers[0]!.end(null);
    await it.settle();
    await it.world.finish(first.answer.close());
    first.send({ exchangeId: "late" });
    const before = it.rows();
    strictEqual(before.length, 1);
    strictEqual(before[0]!.written, 1_000);
    ok(before[0]!.cost > 15_000);
    strictEqual(before[0]!.counted, false);
    await it.world.finish(it.here.orbit.close());
    await it.begin();
    deepStrictEqual(it.rows(), before, `before replay (longest=${longest})`);
    const again = await it.begun();
    again.send({ exchangeId: "same", body: bodyOf(1_000) });
    await it.settle();
    await it.world.finish(again.answer.close());
    deepStrictEqual([it.providers.answers.length, again.no()], [1, ["stopped"]], `replay refusal (longest=${longest})`);
    deepStrictEqual(it.rows(), before, `amounts kept after replay (longest=${longest})`);
    await it.world.finish(it.here.orbit.close());
    await it.begin();
    deepStrictEqual(it.rows(), before, `amounts kept after second restart (longest=${longest})`);
  }
});

test("stopping before a request leaves costs nothing after a restart, and stopping after it leaves keeps the whole reservation", { tags: ["model.cost-limit", "model.usage"] }, async t => {
  for (const longest of [0, 16_000]) {
    const it = await open(t, { longest, month: 1 }), stop = new AbortController(), first = await it.begun("request:first", stop.signal);
    const began = it.world.now;
    first.send();
    await it.world.run(began + 2);
    stop.abort();
    await it.until(() => first.no().length === 1, `stopped refusal (longest=${longest})`);
    deepStrictEqual(first.no(), ["stopped"], `stopped reason (longest=${longest})`);
    strictEqual((await it.ask()).terms?.month.used, 0, `month already unused once stopped is told (longest=${longest})`);
    await it.world.finish(first.answer.close());
    await it.settle();
    strictEqual(it.providers.answers.length, 0, `nothing left (longest=${longest})`);
    await it.world.finish(it.here.orbit.close());
    await it.begin();
    strictEqual((await it.ask()).terms?.month.used, 0, `month unused after restart (longest=${longest})`);
    strictEqual(it.rows().reduce((sum, row) => sum + row.cost, 0), 0, `zero cost after restart (longest=${longest})`);
    strictEqual(it.rows().reduce((sum, row) => sum + row.written, 0), 0, `zero written after restart (longest=${longest})`);
    const next = await it.begun("request:next");
    next.send();
    await it.settle();
    deepStrictEqual(next.no(), [], `next request allowed under $1 limit (longest=${longest})`);
    strictEqual(it.providers.answers.length, 1, `next request reached provider (longest=${longest})`);
    await it.world.finish(next.answer.close());
  }
  let unsent = 0, sent = 0;
  for (let delay = 0; delay < 16; delay++) {
    const it = await open(t, { longest: 16_000, month: 1 }), stop = new AbortController(), run = await it.begun("request:sweep", stop.signal);
    run.send();
    if (delay) await it.world.run(it.world.now + delay);
    stop.abort();
    await it.settle();
    await it.world.finish(run.answer.close());
    await it.world.finish(it.here.orbit.close());
    await it.begin();
    const used = (await it.ask()).terms?.month.used ?? -1;
    const totalWritten = it.rows().reduce((sum, row) => sum + row.written, 0);
    if (it.providers.answers.length === 0) {
      unsent++;
      deepStrictEqual([used, totalWritten], [0, 0], `unsent stop at +${delay} must cost nothing`);
    } else {
      sent++;
      strictEqual(totalWritten, 16_000, `sent stop at +${delay} must hold full tokens`);
      ok(used > 240_000, `sent stop at +${delay} must hold full cost`);
    }
  }
  ok(unsent > 0 && sent > 0, `both unsent (${unsent}) and sent (${sent}) stop timings were observed`);
});

test("an answer with zero or incomplete counts keeps its reservation through the real worker and at the door", { tags: ["model.usage", "model.cost-limit", "alphaino.program"] }, async t => {
  for (const mode of ["empty-zero", "zero", "thinking-only-count", "partial-total", "partial", "missing", "cut"] as const) {
    const it = await open(t, { longest: 16_000, month: 20 }), events: WorkerEvent[] = [], request = `request:${mode}` as const;
    let post!: (command: Command) => void;
    const answer = await it.world.finish(it.got.door!.open({ request, model: NEON.model, level: NEON.level, seal: it.terms.seal, signal: new AbortController().signal, reply: message => post(message) }));
    post = createWorker({
      send: event => { events.push(event); if (event.kind === "send" || event.kind === "read" || event.kind === "used" || event.kind === "abort") passOn(answer, event); },
      open: async () => new MemoryStorage(), own: async (_name, use) => { await use(true); },
    });
    const seen = (kind: WorkerEvent["kind"]) => events.some(one => one.kind === kind);
    post({ kind: "open", vaultId: "door", agentId: "one" });
    await it.until(() => seen("ready"), "ready");
    post({ kind: "submit", callId: "call", revision: "1", model: NEON.model, text: "How do whales sleep?", route: answer.route });
    await it.until(() => it.providers.answers.length === 1, `request for ${mode}`);
    const [asking] = it.providers.answers, before = it.rows();
    strictEqual(before.length, 1, mode);
    strictEqual(before[0]!.written, 16_000, mode);
    ok(before[0]!.cost > 240_000, mode);
    if (mode !== "empty-zero") asking!.say("In halves.");
    if (mode === "cut") asking!.cut();
    else if (mode === "missing") asking!.end(null);
    else if (mode === "zero" || mode === "empty-zero") asking!.end({ read: 32, written: 0, thinking: 0 });
    else {
      const usageMetadata = {
        promptTokenCount: 30,
        ...(mode === "thinking-only-count" ? { thoughtsTokenCount: 3, totalTokenCount: 43 }
          : mode === "partial-total" ? { candidatesTokenCount: 10, totalTokenCount: 50 } : {}),
      };
      asking!.raw(encoder.encode(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "" }] }, finishReason: "STOP", index: 0 }], usageMetadata })}\r\n\r\n`));
      asking!.end(null);
    }
    await it.until(() => seen("settled"), `settled for ${mode}`);
    await it.world.finish(answer.close());
    const used = events.find((one): one is Extract<WorkerEvent, { kind: "used" }> => one.kind === "used");
    strictEqual(used?.usage.status, "unknown", `worker reports unknown for ${mode}`);
    await it.world.finish(it.here.orbit.close());
    await it.begin();
    deepStrictEqual(it.rows(), before, `reservation kept after restart for ${mode}`);
    strictEqual((await it.ask()).terms?.month.used, before[0]!.cost, `month keeps reserved cost for ${mode}`);
  }

  for (const [name, used] of [
    ["zero written on empty output", (id: string): WorkerModelUsed => ({
      kind: "used", callId: "call", exchangeId: id,
      usage: { status: "known", read: 32, reread: 0, cacheWrite: 0, written: 0, thinking: 0, costMicrodollars: 96 },
      evidence: { streamComplete: true, producedText: false, producedThinking: false, producedToolCall: false, stopReason: "stop" },
    })],
    ["zero written after text", (id: string) => known(id, { read: 32, written: 0, cost: 96 })],
    ["zero input tokens", (id: string) => known(id, { read: 0, written: 10, cost: 150 })],
    ["missing cost on priced model", (id: string) => known(id, { read: 32, written: 10, cost: null })],
  ] as const) {
    const it = await open(t, { longest: 16_000, month: 20 }), run = await it.begun(`request:door-${name}`);
    await answered(it, run, used);
    await it.world.finish(run.answer.close());
    await it.world.finish(it.here.orbit.close());
    await it.begin();
    const [row] = it.rows();
    deepStrictEqual([row?.written, row?.counted, (row?.cost ?? 0) > 240_000], [16_000, false, true], name);
  }
});

test("the monthly limit setting explains stopped and incomplete-count charges in plain words in both languages", { tags: ["model.cost-limit"] }, () => {
  const { zh, en } = monthLimit.what;
  match(en, /interrupted|stopped after sending/i);
  match(en, /missing usage counts|without a complete count/i);
  match(en, /maximum estimate|highest estimate/i);
  match(en, /0 for no limit|0 means no limit/i);
  match(zh, /发出后中断|发出后停下/);
  match(zh, /完整用量/);
  match(zh, /最高估算/);
  match(zh, /0 表示不限制/);
  strictEqual(/\b(API|token|JSON|metadata|reservation|settlement)\b/i.test(en), false);
  strictEqual(/API|Token|JSON|元数据|预留/i.test(zh), false);
  const enSentences = en.split(/(?<=\S)[.!?]+(?=\s|$)/).filter(part => part.trim()).length;
  const zhSentences = zh.split(/[。！？]+/).filter(part => part.trim()).length;
  strictEqual(enSentences >= 1 && enSentences <= 3, true);
  strictEqual(zhSentences >= 1 && zhSentences <= 3, true);
});

test("two requests at once can't both take what is left of the month", { tags: ["model.cost-limit"] }, async t => {
  const it = await open(t, { month: 1 }), all = await Promise.all(["one", "two", "three"].map(name => it.begun(`request:${name}`)));
  for (const { send } of all) send();
  await it.settle();
  deepStrictEqual([it.providers.answers.length, all.flatMap(({ no }) => no())], [1, ["month-limit", "month-limit"]]);
  const exact = bodyOf(66_600), read = sizeOf(exact), longest = Math.floor((1_000_000 - read * 3) / 15), whole = await open(t, { month: 1 }), last = await whole.begun();
  last.send({ body: bodyOf(longest) });
  await whole.settle();
  deepStrictEqual([whole.providers.answers.length, last.no()], [1, []]);
});

for (const [what, over, leaves] of [["takes exactly what is left of the month isn't kept back by its own reservation", 0, true], ["would go beyond a limit for the month that was lowered just now stays here", 1, false]] as const) {
  test(`a request that ${what}`, { tags: ["model.cost-limit"] }, async t => {
    const it = await open(t, { month: 2 }), body = bodyOf(1_000), cost = sizeOf(body) * 3 + 1_000 * 15;
    await answered(it, await it.begun("request:before"), id => known(id, { written: 1, cost: 1_000_000 - cost + over }));
    const { answer, no } = await it.begun();
    answer.take({ kind: "send", callId: "call", exchangeId: "one", handle: answer.route.handle, model: answer.route.model, api: NEON.api, headers: {}, bytes: sizeOf(body), body }, async () => {
      strictEqual(it.rows().at(-1)!.cost, cost, "it is reserved under the old limit");
      await it.here.orbit.me.call(updateSettings, { for: "device", set: { "model.month-limit": 1 } }, { press: it.here.orbit.press() });
      return () => body;
    });
    await it.settle();
    deepStrictEqual([it.providers.answers.length - 1, no(), it.rows().at(-1)!.cost], leaves ? [1, [], cost] : [0, ["month-limit"], 0]);
  });
}
for (const [when, written, leaves] of [["less than was reserved for them, what leaves stays as long as was reserved for it", 300, 800], ["more than was reserved for them, only what is left may be written", 1_500, 500]] as const) {
  test(`when the words before turn out to be ${when}`, { tags: ["model.longest-answer", "model.cost-limit"] }, async t => {
    const it = await open(t, { longest: 2_000 }), { answer, send } = await it.begun(), body = bodyOf(2_000), before = send({ body: bodyOf(1_200) });
    await it.until(() => it.providers.answers.length === 1, "the first request");
    it.providers.answers[0]!.say("In halves.");
    it.providers.answers[0]!.end();
    await it.settle();
    answer.take({ kind: "send", callId: "call", exchangeId: "next", handle: answer.route.handle, model: answer.route.model, api: NEON.api, headers: {}, bytes: sizeOf(body), body }, async () => {
      answer.take(known(before, { written, cost: written * 15 }));
      while (!it.rows().some(one => one.counted)) await it.world.pause(1);
      return () => body;
    });
    await it.settle();
    deepStrictEqual([it.rows().map(row => row.written), it.providers.answers[1]!.parsed.generationConfig.maxOutputTokens], [[written, 800], leaves]);
  });
}

test("what never left or was turned away costs nothing, and no reply repeats the provider's words", { tags: ["model.usage", "model.why-not"] }, async t => {
  for (const [name, before, reason, counted] of [
    ["offline", (it: Opened) => { it.web.setOnline(false); }, "offline", 0],
    ["switched off", (it: Opened) => { it.web.setEnabled(false); }, "net-off", 0],
    ["without a connection", (it: Opened) => { it.web.setHandler(async () => { throw Object.assign(new Error("no route"), { sent: false }); }); }, "unreachable", 0],
    ["cut off on its way", (it: Opened) => { it.web.setHandler(async () => { throw new Error("reset"); }); }, "broken", 1],
    ["busy", (it: Opened) => { it.providers.refuse(429); }, "rate-limit", 0],
    ["refused", (it: Opened) => { it.providers.refuse(400); }, "refused", 0],
    ["a message is not a key error code", (it: Opened) => {
      it.web.setHandler(async () => ({ status: 400, headers: {}, body: new TextEncoder().encode(JSON.stringify({ error: { message: "API_KEY_INVALID" } })) }));
    }, "refused", 0],
    ["key not accepted", (it: Opened) => { it.providers.refuse(401); }, "key-refused", 0],
    ["not permitted", (it: Opened) => { it.providers.refuse(403); }, "denied", 0],
    ["missing model", (it: Opened) => { it.providers.refuse(404); }, "gone", 0],
    ["too large", (it: Opened) => { it.providers.refuse(413); }, "too-large", 0],
    ...[500, 503, 529].map(status => [`service error ${status}`, (it: Opened) => { it.providers.refuse(status); }, "service", 1] as const),
    ...[408, 409, 425, 499].map(status => [`left open with ${status}`, (it: Opened) => { it.providers.refuse(status); }, "broken", 1] as const),
    ["elsewhere", (it: Opened) => { it.providers.mood = "elsewhere"; it.providers.accepted.clear(); }, "broken", 1],
  ] as const) {
    const it = await open(t), { send, no, said, answer } = await it.begun();
    before(it);
    send();
    await it.until(() => no().length === 1, name);
    await it.world.finish(answer.close());
    deepStrictEqual([no(), it.rows().filter(one => one.cost > 0).length], [[reason], counted], name);
    ok(!JSON.stringify(said).includes("sent"), name);
  }
});

test("a model without a known price is sent only after words that say so, counts its tokens, and leaves the month alone", { tags: ["model.cost-limit", "model.disclosure"] }, async t => {
  const it = await open(t, { model: "google/gemma-4-31b-it", month: 1, longest: 2_000 });
  deepStrictEqual(it.terms.dearest, { read: 0, written: 0 });
  match(it.terms.disclosure.en, /price.*not included in the monthly estimate/);
  const one = await it.begun();
  await answered(it, one, id => known(id, { written: 1_200 }));
  await answered(it, one, unknown);
  deepStrictEqual(it.rows().sort((a, b) => b.written - a.written), [{ written: 1_200, cost: 0, counted: true }, { written: 800, cost: 0, counted: false }]);
  one.send();
  await it.settle();
  deepStrictEqual([one.no(), (await it.ask()).terms?.month.used], [["answer-full"], 0]);
});

test("a key that the provider no longer takes is checked at once and stays closed", { tags: ["auth.key-check", "model.why-not"] }, async t => {
  const it = await open(t), { send, no } = await it.begun();
  it.providers.accepted.clear();
  send();
  await it.until(() => no().length === 1, "the refusal");
  await it.settle();
  strictEqual(no()[0], "key-refused");
  strictEqual((await it.ask()).blocked?.why, "account-refused");
  send();
  await it.until(() => no().length === 2, "the second refusal");
  strictEqual(no()[1], "key-refused");
});

test("no more than one window of bytes waits unread", { tags: ["alphaino.live-answer"] }, async t => {
  const it = await open(t), { answer, send, said } = await it.begun(), id = send(), size = () => said.reduce((sum, one) => sum + (one.kind === "bytes" ? one.bytes.byteLength : 0), 0);
  await it.until(() => it.providers.answers.length === 1, "the request");
  it.providers.answers[0]!.raw(new Uint8Array(3 * STREAM_WINDOW_BYTES + 10));
  it.providers.answers[0]!.end();
  await it.settle();
  strictEqual(size(), STREAM_WINDOW_BYTES);
  answer.take({ kind: "read", callId: "call", exchangeId: id, bytes: STREAM_WINDOW_BYTES });
  await it.settle();
  strictEqual(size(), 2 * STREAM_WINDOW_BYTES);
  for (let turn = 0; turn < 3; turn++) { answer.take({ kind: "read", callId: "call", exchangeId: id, bytes: STREAM_WINDOW_BYTES }); await it.settle(); }
  strictEqual(said.at(-1)?.kind, "end");
  const stop = new AbortController(), still = await it.begun("request:two", stop.signal);
  still.send();
  await it.until(() => it.providers.answers.length === 2, "the second request");
  it.providers.answers[1]!.raw(new Uint8Array(2 * STREAM_WINDOW_BYTES));
  await it.settle();
  stop.abort();
  await it.settle();
  deepStrictEqual(still.no(), ["stopped"]);
  await it.world.finish(still.answer.close());
});

test("a program that is gone ends its stream, and closing says so", { tags: ["model.usage", "alphaino.live-answer"] }, async t => {
  const it = await open(t), lost: unknown[] = [], hear = (error: unknown) => { lost.push(error); };
  process.on("unhandledRejection", hear);
  t.after(() => process.off("unhandledRejection", hear));
  const answer = await it.world.finish(it.got.door!.open({
    request: "request:one", model: NEON.model, level: NEON.level, seal: it.terms.seal, signal: new AbortController().signal, reply: () => { throw new Error("the worker is gone"); },
  }));
  const body = bodyOf(100);
  passOn(answer, { kind: "send", callId: "call", exchangeId: "one", handle: answer.route.handle, model: answer.route.model, api: NEON.api, headers: {}, bytes: sizeOf(body), body });
  await it.until(() => it.providers.answers[0]?.left === true, "the end of the stream");
  await it.settle();
  await rejects(it.world.finish(answer.close()), /the worker is gone/);
  deepStrictEqual([lost, it.rows().map(({ counted }) => counted)], [[], [false]]);
});

test("a window cannot settle a sent request for zero and free its budget for a second send", { tags: ["model.cost-limit", "model.usage"] }, async t => {
  const it = await open(t, { month: 1 });
  const request = "request:one", first = await it.begun(request), second = await it.begun("request:two");
  const exchange = first.send();
  await it.until(() => it.providers.answers.length === 1, "the first request");
  const reserved = it.rows()[0]!.cost;
  ok(reserved > 500_000);
  try {
    await it.world.finish(it.here.orbit.me.call(settleRequest, { request, exchange, used: null }));
  } catch (error) {
    if (!code("not-allowed")(error)) throw error;
  }
  second.send();
  await it.settle();
  deepStrictEqual([it.rows()[0]!.cost, it.providers.answers.length, second.no()], [reserved, 1, ["month-limit"]]);
});

test("a module label and a real press cannot authorize a window to report usage", { tags: ["model.usage"] }, async t => {
  const it = await open(t), request = "request:usage", first = await it.begun(request), exchange = first.send();
  await it.until(() => it.providers.answers.length === 1, "the request");
  const { orbit } = it.here, [row] = orbit.me.all(exchanges);
  const used = { read: 1, reread: 0, cacheWrite: 0, written: 1, cost: 1 };
  const caller = orbit.as(orbit.me.by, "module");
  await rejects(it.world.finish(caller.call(settleRequest, { request, exchange, used }, { press: orbit.press() })), code("not-allowed"));
  deepStrictEqual(it.rows().map(({ cost, counted }) => [cost, counted]), [[row!.cost, false]]);
});

test("an agent can't reserve or settle by itself", { tags: ["model.cost-limit"] }, async t => {
  const it = await open(t), agent = it.here.orbit.as({ person: it.here.orbit.me.by.person, agent: { id: "alphaino" } }, "tool");
  const input = { request: "request:one", exchange: "one", model: NEON.model, level: NEON.level, seal: it.terms.seal, bytes: 10, asked: 10 } as const;
  await rejects(it.world.finish(agent.call(reserveRequest, input)), code("not-allowed"));
  await rejects(it.world.finish(agent.call(settleRequest, { request: input.request, exchange: input.exchange, used: null })), code("not-allowed"));
  deepStrictEqual(it.rows(), []);
});

test("Google, Anthropic and OpenAI settle real amounts through the real worker and door and survive restart, while stale counts keep their full reservation and block a second send", { tags: ["model.usage", "model.cost-limit", "alphaino.program", "alphaino.live-answer"] }, async t => {
  const cases = [
    { provider: "google" as const, model: "google/gemini-4-neon", path: "/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse", longest: 60_000 },
    { provider: "anthropic" as const, model: "anthropic/claude-opus-5-6", path: "/v1/messages?beta=true", longest: 40_000 },
    { provider: "openai" as const, model: "openai/gpt-5.4", path: "/v1/responses", longest: 40_000 },
  ] as const;

  const longText = "B".repeat(20_000);
  const sse = (payload: object) => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
  const sseEv = (name: string, payload: object) => encoder.encode(`event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`);

  for (const spec of cases) {
    for (const [device, mode] of [["computer", "stale"], ["computer", "complete"], ["phone", "complete"], ["tablet", "complete"]] as const) {
      const it = await open(t, { device, provider: spec.provider, model: spec.model, longest: spec.longest, month: 1 }), events: WorkerEvent[] = [];
      let post!: (command: Command) => void;
      const answer = await it.world.finish(it.got.door!.open({
        request: `request:${spec.provider}-${mode}`,
        model: spec.model,
        level: NEON.level,
        seal: it.terms.seal,
        signal: new AbortController().signal,
        reply: message => post(message),
      }));
      post = createWorker({
        send: event => {
          events.push(event);
          if (event.kind === "send" || event.kind === "read" || event.kind === "used" || event.kind === "abort") passOn(answer, event);
        },
        open: async () => new MemoryStorage(),
        own: async (_name, use) => { await use(true); },
      });
      const seen = (kind: WorkerEvent["kind"]) => events.some(one => one.kind === kind);
      post({ kind: "open", vaultId: "door", agentId: "one" });
      await it.until(() => seen("ready"), "ready");
      post({ kind: "submit", callId: "call-1", revision: "1", model: spec.model, text: "Explain ocean currents.", route: answer.route });
      await it.until(() => it.providers.answers.length === 1, `request for ${spec.provider} ${mode}`);
      const [asking] = it.providers.answers, before = it.rows();
      strictEqual(asking!.path, spec.path);
      const webHeader = spec.provider === "anthropic" && device !== "computer" ? "true" : undefined;
      deepStrictEqual(it.web.requests.map(one => one.headers?.["anthropic-dangerous-direct-browser-access"]), [webHeader, webHeader], `${device} ${spec.provider}: key check and message`);
      strictEqual(before.length, 1);
      strictEqual(before[0]!.written, spec.longest);
      ok(before[0]!.cost <= 1_000_000 && before[0]!.cost * 2 > 1_000_000, `${spec.provider} single reservation fits $1 but two exceed it`);
      strictEqual(before[0]!.counted, false);

      if (spec.provider === "google") {
        asking!.raw(sse({ candidates: [{ content: { role: "model", parts: [{ text: "A" }] }, index: 0 }], usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 1, totalTokenCount: 31 } }));
        asking!.raw(sse({ candidates: [{ content: { role: "model", parts: [{ text: longText }] }, index: 0 }] }));
        asking!.raw(sse({
          candidates: [{ content: { role: "model", parts: [{ text: "" }] }, finishReason: "STOP", index: 0 }],
          ...(mode === "complete" ? { usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 5_001, totalTokenCount: 5_031 } } : {}),
        }));
        asking!.raw(null as never);
      } else if (spec.provider === "anthropic") {
        asking!.raw(sseEv("message_start", { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 30, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1 } } }));
        asking!.raw(sseEv("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }));
        asking!.raw(sseEv("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "A" } }));
        asking!.raw(sseEv("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: longText } }));
        asking!.raw(sseEv("content_block_stop", { type: "content_block_stop", index: 0 }));
        asking!.raw(sseEv("message_delta", {
          type: "message_delta",
          delta: { stop_reason: "end_turn", stop_sequence: null },
          ...(mode === "complete" ? { usage: { input_tokens: null, cache_read_input_tokens: null, cache_creation_input_tokens: null, output_tokens: 5_001 } } : {}),
        }));
        asking!.raw(sseEv("message_stop", { type: "message_stop" }));
        asking!.raw(null as never);
      } else {
        asking!.raw(sse({ type: "response.created", response: { id: "resp_1", status: "in_progress", output: [] } }));
        asking!.raw(sse({ type: "response.output_item.added", output_index: 0, item: { id: "msg_1", type: "message", role: "assistant", status: "in_progress", content: [] } }));
        asking!.raw(sse({ type: "response.output_text.delta", item_id: "msg_1", output_index: 0, content_index: 0, delta: "A" }));
        asking!.raw(sse({ type: "response.completed", response: { id: "resp_1", status: "completed", output: [], usage: { input_tokens: 30, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 31 } } }));
        asking!.raw(sse({ type: "response.output_text.delta", item_id: "msg_1", output_index: 0, content_index: 0, delta: longText }));
        asking!.raw(sse({ type: "response.output_item.done", output_index: 0, item: { id: "msg_1", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "A" + longText }] } }));
        asking!.raw(sse({
          type: "response.completed",
          response: {
            id: "resp_1",
            status: "completed",
            output: [],
            ...(mode === "complete" ? { usage: { input_tokens: 30, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, output_tokens: 5_001, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 5_031 } } : {}),
          },
        }));
        asking!.raw(null as never);
      }

      await it.until(() => seen("settled"), `settled for ${spec.provider} ${mode}`);
      await it.world.finish(answer.close());
      const settled = events.find((one): one is Extract<WorkerEvent, { kind: "settled" }> => one.kind === "settled");
      strictEqual(settled?.status, "done");
      strictEqual(settled.text.length, 20_001);
      const used = events.find((one): one is Extract<WorkerEvent, { kind: "used" }> => one.kind === "used")!;
      ok(!JSON.stringify(events).includes(sampleKeys[spec.provider]));

      await it.world.finish(it.here.orbit.close());
      await it.begin();
      const after = it.rows();
      if (mode === "stale") {
        strictEqual(used.usage.status, "unknown", `${spec.provider} stale must be unknown`);
        deepStrictEqual(after, before, `${spec.provider} stale keeps full reservation after restart`);
        const secondNo: string[] = [];
        const second = await it.world.finish(it.got.door!.open({
          request: `request:${spec.provider}-second`,
          model: spec.model,
          level: NEON.level,
          seal: it.terms.seal,
          signal: new AbortController().signal,
          reply: message => { if (message.kind === "no") secondNo.push(message.reason); },
        }));
        const dummyBody = spec.provider === "google"
          ? bodyOf(spec.longest)
          : spec.provider === "anthropic"
            ? JSON.stringify({ model: "claude-opus-5-6", messages: [{ role: "user", content: "Next" }], max_tokens: spec.longest, stream: true })
            : JSON.stringify({ model: "gpt-5.4", input: [{ role: "user", content: [{ type: "input_text", text: "Next" }] }], max_output_tokens: spec.longest, stream: true, store: false });
        const api = spec.provider === "google" ? "google-generative-ai" : spec.provider === "anthropic" ? "anthropic-messages" : "openai-responses";
        passOn(second, {
          kind: "send", callId: "c2", exchangeId: "ex-2", handle: second.route.handle, model: second.route.model, api,
          headers: spec.provider === "anthropic" ? { "anthropic-version": "2023-06-01" } : {}, bytes: sizeOf(dummyBody), body: dummyBody,
        });
        await it.settle();
        await it.world.finish(second.close());
        strictEqual(it.providers.answers.length, 1, `${spec.provider} stale reservation blocks second send`);
        deepStrictEqual(secondNo, ["month-limit"]);
      } else {
        strictEqual(used.usage.status, "known", `${spec.provider} complete must be known`);
        strictEqual(used.usage.written, 5_001);
        strictEqual(after.length, 1);
        strictEqual(after[0]!.written, 5_001);
        strictEqual(after[0]!.counted, true);
        strictEqual(after[0]!.cost, used.usage.costMicrodollars);
        ok(after[0]!.cost < before[0]!.cost);
        strictEqual((await it.ask()).terms?.month.used, after[0]!.cost);
      }
    }
  }
});

test("Anthropic and OpenAI door formats block disallowed payloads, clamp budget thinking, refund below-minimum remaining allowance and handle refused keys", { tags: ["model.disclosure", "model.longest-answer", "auth.key-check", "model.why-not"] }, async t => {
  const anth = await open(t, { provider: "anthropic", model: "anthropic/claude-haiku-4-5", longest: 2_000 });
  const anthNo: string[] = [];
  const anthAns = await anth.world.finish(anth.got.door!.open({
    request: "request:anth-guards", model: "anthropic/claude-haiku-4-5", level: NEON.level, seal: anth.terms.seal,
    signal: new AbortController().signal, reply: message => { if (message.kind === "no") anthNo.push(message.reason); },
  }));
  const sendAnth = (bodyObj: object, headers: Readonly<Record<string, string>> = { "anthropic-version": "2023-06-01" }, exId = `a-${anthNo.length}-${Math.random()}`) => {
    const body = JSON.stringify(bodyObj);
    passOn(anthAns, { kind: "send", callId: "c", exchangeId: exId, handle: anthAns.route.handle, model: anthAns.route.model, api: "anthropic-messages", headers, bytes: sizeOf(body), body });
  };
  const validAnth = { model: "claude-haiku-4-5", messages: [{ role: "user", content: "Hi" }], max_tokens: 2_000, stream: true, thinking: { type: "enabled", budget_tokens: 1_500 } };
  sendAnth({ ...validAnth, fallbacks: [{ model: "claude-opus-5-6" }] });
  sendAnth(validAnth, { "anthropic-version": "2023-06-01", "anthropic-beta": "server-side-fallback-2026-07-01" });
  sendAnth({ ...validAnth, tools: [{ type: "web_search_20250305", name: "web_search" }] });
  sendAnth({ ...validAnth, messages: [{ role: "user", content: [{ type: "document", source: { type: "url", url: "https://example.org/a.pdf" } }] }] });
  sendAnth({ ...validAnth, model: "claude-opus-5-6" });
  sendAnth({ ...validAnth, stream: false });
  sendAnth({ ...validAnth, thinking: { type: "enabled", budget_tokens: 2_000 } });
  await anth.settle();
  deepStrictEqual(anthNo, Array.from({ length: 7 }, () => "not-allowed"));
  deepStrictEqual([anth.providers.answers.length, anth.rows()], [0, []]);

  anth.providers.refuse(401);
  sendAnth(validAnth, { "anthropic-version": "2023-06-01" }, "anth-401");
  await anth.settle();
  strictEqual(anthNo.at(-1), "key-refused");
  deepStrictEqual(anth.rows(), [{ written: 0, cost: 0, counted: true }]);

  sendAnth(validAnth, { "anthropic-version": "2023-06-01" }, "anth-ok-1");
  await anth.until(() => anth.providers.answers.length === 1, "anth-ok-1");
  const firstAnthBody = anth.providers.answers[0]!.parsed;
  strictEqual(firstAnthBody.max_tokens, 2_000);
  strictEqual(firstAnthBody.thinking.budget_tokens, 1_024);
  anth.providers.answers[0]!.say("Short");
  anth.providers.answers[0]!.end({ read: 10, written: 1_500 });
  await anth.settle();
  anthAns.take({
    kind: "used", callId: "c", exchangeId: "anth-ok-1",
    usage: { status: "known", read: 10, reread: 0, cacheWrite: 0, written: 1_500, thinking: 0, costMicrodollars: 7_510 },
    evidence: { streamComplete: true, producedText: true, producedThinking: false, producedToolCall: false, stopReason: "stop" },
  });
  await anth.settle();

  sendAnth(validAnth, { "anthropic-version": "2023-06-01" }, "anth-too-little-left");
  await anth.settle();
  strictEqual(anthNo.at(-1), "answer-full");
  strictEqual(anth.providers.answers.length, 1);
  await anth.world.finish(anthAns.close());

  const oai = await open(t, { provider: "openai", model: "openai/gpt-5.4", longest: 100 });
  const oaiNo: string[] = [];
  const oaiAns = await oai.world.finish(oai.got.door!.open({
    request: "request:oai-guards", model: "openai/gpt-5.4", level: NEON.level, seal: oai.terms.seal,
    signal: new AbortController().signal, reply: message => { if (message.kind === "no") oaiNo.push(message.reason); },
  }));
  const sendOai = (bodyObj: object, exId = `o-${oaiNo.length}-${Math.random()}`) => {
    const body = JSON.stringify(bodyObj);
    passOn(oaiAns, { kind: "send", callId: "c", exchangeId: exId, handle: oaiAns.route.handle, model: oaiAns.route.model, api: "openai-responses", headers: {}, bytes: sizeOf(body), body });
  };
  const validOai = { model: "gpt-5.4", input: [{ role: "user", content: [{ type: "input_text", text: "Hi" }] }], max_output_tokens: 100, stream: true, store: false };
  sendOai({ ...validOai, tools: [{ type: "web_search" }] });
  sendOai({ ...validOai, input: [{ role: "user", content: [{ type: "input_file", file_id: "file-1" }] }] });
  sendOai({ ...validOai, input: [{ role: "user", content: [{ type: "input_image", image_url: "https://example.org/x.png" }] }] });
  sendOai({ ...validOai, model: "gpt-6.3-astra" });
  sendOai({ ...validOai, store: true });
  sendOai({ ...validOai, stream: false });
  sendOai({ ...validOai, max_output_tokens: 15 });
  await oai.settle();
  deepStrictEqual(oaiNo, Array.from({ length: 7 }, () => "not-allowed"));
  deepStrictEqual([oai.providers.answers.length, oai.rows()], [0, []]);

  oai.providers.refuse(401);
  sendOai(validOai, "oai-401");
  await oai.settle();
  strictEqual(oaiNo.at(-1), "key-refused");
  deepStrictEqual(oai.rows(), [{ written: 0, cost: 0, counted: true }]);

  sendOai(validOai, "oai-ok-1");
  await oai.until(() => oai.providers.answers.length === 1, "oai-ok-1");
  strictEqual(oai.providers.answers[0]!.parsed.max_output_tokens, 100);
  oai.providers.answers[0]!.say("Done");
  oai.providers.answers[0]!.end({ read: 10, written: 90 });
  await oai.settle();
  oaiAns.take({
    kind: "used", callId: "c", exchangeId: "oai-ok-1",
    usage: { status: "known", read: 10, reread: 0, cacheWrite: 0, written: 90, thinking: 0, costMicrodollars: 1_375 },
    evidence: { streamComplete: true, producedText: true, producedThinking: false, producedToolCall: false, stopReason: "stop" },
  });
  await oai.settle();

  sendOai(validOai, "oai-too-little-left");
  await oai.settle();
  strictEqual(oaiNo.at(-1), "answer-full");
  strictEqual(oai.providers.answers.length, 1);
  await oai.world.finish(oaiAns.close());

  for (const [provider, model] of [["anthropic", "anthropic/claude-opus-5-6"], ["openai", "openai/gpt-5.4"]] as const) {
    const it = await open(t, { provider, model, longest: 4_000 }), events: WorkerEvent[] = [];
    let post!: (command: Command) => void;
    const answer = await it.world.finish(it.got.door!.open({
      request: `request:standin-${provider}`, model, level: NEON.level, seal: it.terms.seal,
      signal: new AbortController().signal, reply: message => post(message),
    }));
    post = createWorker({
      send: event => {
        events.push(event);
        if (event.kind === "send" || event.kind === "read" || event.kind === "used" || event.kind === "abort") passOn(answer, event);
      },
      open: async () => new MemoryStorage(),
      own: async (_name, use) => { await use(true); },
    });
    post({ kind: "open", vaultId: "door", agentId: "one" });
    await it.until(() => events.some(e => e.kind === "ready"), "ready");
    post({ kind: "submit", callId: "s1", revision: "1", model, text: "Think and reply", route: answer.route });
    await it.until(() => it.providers.answers.length === 1, provider);
    const [asking] = it.providers.answers;
    asking!.think("Step one.");
    asking!.say("Answer ");
    asking!.say("here.");
    asking!.end({ read: 20, written: 15, thinking: 5 });
    await it.until(() => events.some(e => e.kind === "settled"), provider);
    await it.world.finish(answer.close());
    const settled = events.find((e): e is Extract<WorkerEvent, { kind: "settled" }> => e.kind === "settled");
    strictEqual(settled?.status, "done");
    strictEqual(settled.text, "Answer here.");
    const used = events.find((e): e is Extract<WorkerEvent, { kind: "used" }> => e.kind === "used")!;
    strictEqual(used.usage.status, "known");
    strictEqual(used.usage.read, 20);
    strictEqual(used.usage.written, 20);
    strictEqual(used.usage.thinking, 5);
    strictEqual(it.rows()[0]?.written, 20);
    strictEqual(it.rows()[0]?.counted, true);
  }
});

test("a full worker pool holds a question until a worker is free, reads the list once and sends the question once", { tags: ["model.choose", "model.why-not", "model.usage"] }, async t => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let late = false;
  const it = await open(t, { maxActive: 1, worker: api => listsModels({ ...api, post: message => { if (late) void gate.then(() => api.post(message)); else api.post(message); } }) });
  await it.here.close();
  await it.begin();
  const listedBefore = it.fake.started.filter(id => id === "alphaino").length;
  it.fake.register("held", () => {});
  const hold = new AbortController();
  it.fake.service.start("held", hold.signal);
  late = true;
  let opened = false;
  const opening = it.got.door!.open({ request: "request:waits", model: NEON.model, level: NEON.level, seal: it.terms.seal, signal: new AbortController().signal, reply: () => {} });
  opening.then(() => { opened = true; }, () => { opened = true; });
  await it.world.run(it.world.now + 100);
  strictEqual(opened, false, "the question waits while the pool is full");
  strictEqual(it.fake.started.filter(id => id === "alphaino").length, listedBefore, "no list worker starts while the pool is full");
  hold.abort();
  await it.world.run(it.world.now + 300);
  strictEqual(it.fake.started.filter(id => id === "alphaino").length, listedBefore + 1, "one list worker starts once a worker is free");
  strictEqual(opened, false, "the question waits until the list is read");
  release();
  const answer = await it.world.finish(opening);
  strictEqual(it.fake.started.filter(id => id === "alphaino").length, listedBefore + 1, "the list is read once for the question");
  await answered(it, { answer, send: () => {
    const body = bodyOf(answer.route.longest), exchangeId = "exchange-waits";
    passOn(answer, { kind: "send", callId: "call", exchangeId, handle: answer.route.handle, model: answer.route.model, api: NEON.api, headers: {}, bytes: sizeOf(body), body });
    return exchangeId;
  } }, id => known(id));
  strictEqual(it.providers.answers.length, 1, "the question reaches the provider once");
  strictEqual(it.rows().length, 1, "one exchange is recorded");
});

test("one caller cancelling the shared list read never refuses another caller", { tags: ["model.choose", "model.why-not"] }, async t => {
  const it = await open(t, { maxActive: 1 });
  await it.here.close();
  it.fake.register("held", () => {});
  const hold = new AbortController();
  it.fake.service.start("held", hold.signal);
  await it.begin();
  const door = it.got.door!, sigA = new AbortController(), sigB = new AbortController(), listedBefore = it.fake.started.filter(id => id === "alphaino").length;
  const first = door.terms({}, sigA.signal);
  first.catch(() => undefined);
  await it.world.run(it.world.now + 100);
  const listing = it.here.orbit.me.call(status, {}), joining = door.terms({}, sigB.signal);
  await it.world.run(it.world.now + 100);
  sigA.abort();
  await it.world.run(it.world.now + 20);
  hold.abort();
  const [seen, terms] = await it.world.finish(Promise.all([listing, joining]));
  strictEqual(seen.out.blocked, null, "the joining status is not refused");
  ok(terms, "the joining caller still receives its terms");
  strictEqual(it.fake.started.filter(id => id === "alphaino").length, listedBefore + 1, "the shared list is read once");
});

test("a pre-aborted caller neither starts a worker nor refuses a healthy caller in the same tick", { tags: ["model.choose", "model.why-not"] }, async t => {
  const it = await open(t, { maxActive: 2 });
  await it.here.close();
  await it.begin();
  const door = it.got.door!, started = it.fake.started.filter(id => id === "alphaino").length;
  const sigA = new AbortController();
  sigA.abort();
  let aDone = false, aError: unknown;
  door.terms({}, sigA.signal).then(() => { aDone = true; }, error => { aDone = true; aError = error; });
  const terms = await it.world.finish(door.terms({}, new AbortController().signal));
  await it.world.run(it.world.now + 1_000);
  strictEqual(aDone, true, "the pre-aborted caller ends at once");
  ok(aError instanceof Refusal, "the pre-aborted caller is cancelled");
  ok(terms, "the healthy caller in the same tick receives terms");
  strictEqual(it.fake.started.filter(id => id === "alphaino").length, started + 1, "the list worker starts once");
});

test("a caller joining a shared list read can cancel without waiting for the read", { tags: ["model.choose", "model.why-not"] }, async t => {
  const it = await open(t, { maxActive: 1 });
  await it.here.close();
  it.fake.register("held", () => {});
  const hold = new AbortController();
  it.fake.service.start("held", hold.signal);
  await it.begin();
  const door = it.got.door!, sigA = new AbortController(), sigB = new AbortController();
  const first = door.terms({}, sigA.signal);
  first.catch(() => undefined);
  await it.world.run(it.world.now + 100);
  let bDone = false, bError: unknown;
  door.terms({}, sigB.signal).then(() => { bDone = true; }, error => { bDone = true; bError = error; });
  await it.world.run(it.world.now + 100);
  strictEqual(bDone, false, "the joining caller waits while the pool is full");
  sigB.abort();
  await it.world.run(it.world.now + 10);
  await new Promise(setImmediate);
  strictEqual(bDone, true, "Cancel ends the joining caller's wait at once");
  ok(bError instanceof Refusal, "Cancel refuses the joining caller");
  sigA.abort();
  hold.abort();
  await it.world.run(it.world.now + 35_000);
});

test("a question that was turned away for want of credit marks its account until another one is answered", { tags: ["model.usage", "model.why-not"] }, async t => {
  const it = await open(t), one = await it.begun(), usedUp = async () => (await it.world.finish(it.here.orbit.me.call(listAccounts, {}))).out.accounts.map(({ usedUp }) => usedUp);
  const usage = async () => (await it.world.finish(it.here.orbit.me.call(listUsage, {}))).out;
  it.providers.refuse(402);
  one.send();
  await it.until(() => one.no().length === 1, "the refusal");
  await it.settle();
  deepStrictEqual([one.no(), await usedUp(), (await usage()).lines], [["payment"], [true], []]);
  await answered(it, one, id => known(id, { written: 100, cost: 1_500 }));
  await answered(it, one, unknown);
  const { cost, lines: [line, ...more] } = await usage();
  deepStrictEqual([await usedUp(), more, line!.label, line!.requests, line!.atMost, line!.cost], [[false], [], "Own key", 2, 1, cost]);
  strictEqual(line!.name === line!.model, false);
});
