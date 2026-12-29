import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { authModule, deleteAccount, keyEntry, updateAccount, type KeyEntry } from "../../../src/contracts/auth.ts";
import { modelDoor, type ModelAnswer, type ModelDoor, type WorkerModelSend, type WorkerModelUsed, type WorkerStreamReply } from "../../../src/contracts/door.ts";
import { choose, chooseAccount, consents, createConsent, deleteConsent, exchanges, listModels, modelModule, monthLimit, reserveRequest, status } from "../../../src/contracts/model.ts";
import { net, secrets, workers, type Secrets } from "../../../src/contracts/services.ts";
import { offer, Orbit, updateSettings, type AnyOperation } from "../../../src/kernel/index.ts";
import { modules as own } from "../../../src/modules/index.ts";
import { formats } from "../../../src/modules/model/transport.ts";
import { STREAM_WINDOW_BYTES, SUPPORTED_WORKER_ROUTES } from "../../../src/shared/model/exchange.ts";
import { createWorker } from "../../../src/workers/alphaino/owner.ts";
import type { Command, WorkerEvent } from "../../../src/workers/alphaino/protocol.ts";
import { sampleKeys, StandInProviders, type StandInName } from "../../kit/accounts.ts";
import { listsModels } from "../../kit/models.ts";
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

async function open(t: TestContext, { provider = "google" as StandInName, model = NEON.model as string, consent = true, longest = 0, month = 0 } = {}) {
  const world = new World(7), here = new Device(world, real), got: { door?: ModelDoor; entry?: KeyEntry } = {};
  const providers = new StandInProviders(), end = new AbortController(), raw = new Map<string, string>(), fake = createFakeWorkers({ signal: end.signal });
  t.after(() => { end.abort(); });
  const web = createFakeNet({ signal: end.signal, handler: (request, signal) => providers.answer(request, signal) });
  fake.register("alphaino", listsModels);
  const vault = { waits: Promise.resolve() };
  const keychain: Secrets = {
    async get(name) { await world.pause(1); const found = raw.get(name); await vault.waits; return found; },
    async set(name, value) { await world.pause(1); if (value === null) raw.delete(name); else raw.set(name, value); },
  };
  const begin = async () => {
    here.orbit = await world.finish(Orbit.open(here.host(), real, { ...here.setup(), environment: { device: "computer" }, services: [offer(net, web.service), offer(secrets, keychain), offer(workers, fake.service)] }));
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
  const { account } = await world.finish(got.entry!.connect({ provider, label: "Own key", key: sampleKeys[provider] }, { caller: here.orbit.me, press: here.orbit.press() }));
  await press(choose, { model, level: NEON.level });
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
      answer.take({ kind: "send", callId: "call", exchangeId, handle: answer.route.handle, model: answer.route.model, api: NEON.api, headers: {}, bytes: sizeOf(body), ...more, body });
      return exchangeId;
    };
    const no = () => said.flatMap(one => one.kind === "no" ? [one.reason] : []);
    return { answer, said, send, no, text: () => new TextDecoder().decode(Buffer.concat(said.flatMap(one => one.kind === "bytes" ? [one.bytes] : []))) };
  };
  return { here, world, web, vault, providers, got, press, agree, ask, settle, until, begin, begun, rows, account, terms };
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

test("the program's own request goes to the address that was agreed, with the key, and its words come back while they are written", { tags: ["model.disclosure", "model.usage", "alphaino.live-answer"] }, async t => {
  const it = await open(t), events: WorkerEvent[] = [], request = "request:whales" as const;
  let post: (command: Command) => void;
  const answer = await it.world.finish(it.got.door!.open({ request, model: NEON.model, level: NEON.level, seal: it.terms.seal, signal: new AbortController().signal, reply: message => post(message) }));
  post = createWorker({
    send: event => { events.push(event); if (event.kind === "send" || event.kind === "read" || event.kind === "used" || event.kind === "abort") answer.take(event); },
    open: async () => new MemoryStorage(), own: async (_name, use) => { await use(true); },
  });
  const seen = (kind: WorkerEvent["kind"]) => events.some(one => one.kind === kind), draft = () => events.flatMap(one => one.kind === "draft" ? [one.text] : []).join("");
  post({ kind: "open", vaultId: "door", agentId: "one" });
  await it.until(() => seen("ready"), "ready");
  post({ kind: "submit", callId: "call", revision: "1", model: NEON.model, text: "How do whales sleep?", route: answer.route });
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

test("status, the list and the door agree on what this build can send, and nobody is asked for a yes that leads nowhere", { tags: ["model.why-not", "model.disclosure"] }, async t => {
  for (const [provider, model] of [["anthropic", "anthropic/claude-opus-5-6"], ["google", NEON.model], ["openai", "openai/gpt-6.3-astra"]] as const) {
    const it = await open(t, { provider, model, consent: false }), sends = SUPPORTED_WORKER_ROUTES.some(one => one.provider === provider);
    const { out } = await it.world.finish(it.here.orbit.me.call(listModels, {})), state = await it.ask(), nowhere = "unsupported-provider";
    const listed = out.models.find(one => one.model === model)!;
    deepStrictEqual([listed.blocked?.why ?? null, state.blocked?.why, state.terms === null], sends ? [null, "consent", false] : [nowhere, nowhere, true], model);
    const opened = it.world.finish(it.got.door!.terms({}, new AbortController().signal));
    if (!sends) {
      await rejects(opened, code(nowhere));
      await rejects(it.agree({ account: it.account, model, notice: "any" }), code(nowhere));
      continue;
    }
    await rejects(opened, code("consent"));
    ok(formats[SUPPORTED_WORKER_ROUTES.find(one => one.provider === provider)!.api]);
    await it.agree({ account: it.account, model, notice: it.terms.notice });
    strictEqual((await it.world.finish(it.got.door!.terms({}, new AbortController().signal))).notice, it.terms.notice);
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
    ["the connection broke", it => { it.providers.answers[0]!.cut(); }, ["broken"]],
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
  let agreed = true, moment = 0, sent = 0;
  it.here.orbit.me.live(consents, {}, rows => { agreed = rows.some(one => one.notice === terms.notice); });
  it.web.setHandler((request, signal) => { sent++; if (!agreed) late.push(moment); return it.providers.answer(request, signal); });
  for (; moment < 40; moment++) {
    if (!agreed) await it.agree({ account, model: NEON.model, notice: terms.notice });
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
      send: event => { events.push(event); if (event.kind === "send" || event.kind === "read" || event.kind === "used" || event.kind === "abort") answer.take(event); },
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
  match(en, /stopped after sending/i);
  match(en, /without a complete count/i);
  match(en, /highest estimate/i);
  match(en, /0 means no limit/i);
  match(zh, /发出后停下/);
  match(zh, /完整用量/);
  match(zh, /最高估算/);
  match(zh, /0 表示不限制/);
  strictEqual(/\b(API|token|JSON|metadata|reservation|settlement)\b/i.test(en), false);
  strictEqual(/API|Token|JSON|元数据|预留/i.test(zh), false);
  strictEqual(en.split(/(?<=\S)[.!?]+(?=\s|$)/).filter(part => part.trim()).length, 1);
  strictEqual(zh.split(/[。！？]+/).filter(part => part.trim()).length, 1);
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

test("what never left or was turned away costs nothing, and no reply repeats the provider's words", { tags: ["model.usage", "model.why-not"] }, async t => {
  for (const [name, before, reason, counted] of [
    ["offline", (it: Opened) => { it.web.setOnline(false); }, "offline", 0],
    ["switched off", (it: Opened) => { it.web.setEnabled(false); }, "net-off", 0],
    ["busy", (it: Opened) => { it.providers.refuse(429); }, "used-up", 0],
    ["refused", (it: Opened) => { it.providers.refuse(400); }, "refused", 0],
    ...[408, 409, 425, 499, 500, 503].map(status => [`left open with ${status}`, (it: Opened) => { it.providers.refuse(status); }, "broken", 1] as const),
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
  match(it.terms.disclosure.en, /Orbit knows no price for it, so the limit for a month doesn't cover it/);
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
  answer.take({ kind: "send", callId: "call", exchangeId: "one", handle: answer.route.handle, model: answer.route.model, api: NEON.api, headers: {}, bytes: sizeOf(body), body });
  await it.until(() => it.providers.answers[0]?.left === true, "the end of the stream");
  await it.settle();
  await rejects(it.world.finish(answer.close()), /the worker is gone/);
  deepStrictEqual([lost, it.rows().map(({ counted }) => counted)], [[], [false]]);
});

test("an agent can't reserve or settle by itself", { tags: ["model.cost-limit"] }, async t => {
  const it = await open(t), agent = it.here.orbit.as({ person: it.here.orbit.me.by.person, agent: { id: "alphaino" } }, "tool");
  const input = { request: "request:one", exchange: "one", model: NEON.model, level: NEON.level, seal: it.terms.seal, bytes: 10, asked: 10 } as const;
  await rejects(it.world.finish(agent.call(reserveRequest, input)), code("not-allowed"));
  deepStrictEqual(it.rows(), []);
});
