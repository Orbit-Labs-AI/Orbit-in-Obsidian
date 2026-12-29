import { deepStrictEqual, doesNotMatch, ok, rejects, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { deleteAccount, listWays } from "../../../src/contracts/auth.ts";
import { choose, chooseAccount, deleteConsent } from "../../../src/contracts/model.ts";
import { updateSettings } from "../../../src/kernel/index.ts";
import { list } from "../../../src/workers/alphaino/catalogue.ts";
import { validateSubmitRoute } from "../../../src/workers/alphaino/route.ts";
import { exampleKeys, StandInProviders, type StandInName } from "../../kit/accounts.ts";
import { StandInServer } from "../../kit/model-server.ts";
import { openOwn } from "./own.ts";

const routes = [
  ["deepseek", "deepseek-v4-pro", "https://api.deepseek.com/chat/completions", "max_tokens"],
  ["moonshotai", "kimi-k3.1-pro", "https://api.moonshot.ai/v1/chat/completions", "max_tokens"],
  ["minimax", "MiniMax-M4", "https://api.minimax.io/anthropic/v1/messages?beta=true", "max_tokens"],
  ["xai", "grok-4.6", "https://api.x.ai/v1/responses", "max_output_tokens"],
  ["openrouter", "google/gemini-4-neon", "https://openrouter.ai/api/v1/chat/completions", "max_completion_tokens"],
  ["groq", "qwen/qwen3.8-27b", "https://api.groq.com/openai/v1/chat/completions", "max_completion_tokens"],
  ["mistral", "mistral-large-latest", "https://api.mistral.ai/v1/chat/completions", "max_tokens"],
] as const;

class Destinations extends StandInServer {
  readonly hosted = new StandInProviders();
  stream?: () => AsyncGenerator<Uint8Array>;
  override async answer(...args: Parameters<StandInServer["answer"]>) {
    if (new URL(args[0].url).origin === this.origin) return super.answer(...args);
    const response = await this.hosted.answer(...args);
    return this.stream && "out" in response ? { ...response, out: this.stream() } : response;
  }
}

async function paired(t: TestContext, provider: StandInName, id: string) {
  const server = new Destinations(), remote = server.hosted, it = await openOwn(t, { server });
  const model = provider + "/" + id, selected = exampleKeys[provider] + "-second";
  const connect = (label: string, key: string) => it.world.finish(it.got.entry!.connect({ provider, label, key }, { caller: it.here.orbit.me, press: it.here.orbit.press() }));
  remote.accepted.add(selected);
  const first = await connect("First", exampleKeys[provider]), second = await connect("Second", selected);
  deepStrictEqual([first.state, second.state], ["ready", "ready"]);
  await it.press(updateSettings, { for: "person", set: { "model.longest-answer": 4096 } });
  await it.press(choose, { model, level: "high" });
  strictEqual((await it.ask()).blocked?.why, "which-account");
  await it.press(chooseAccount, { account: second.account });
  const terms = await it.agree();
  strictEqual(terms.account, second.account);
  const posts = () => it.web.requests.filter(one => one.method === "POST");
  const send = async () => {
    const talk = await it.question("Private question 42", terms);
    await it.until(() => !!remote.answers.length || !!talk.ended(), provider);
    const request = remote.answers[0];
    ok(request, provider + " " + JSON.stringify(talk.ended()));
    const finish = async () => {
      await it.until(() => !!talk.ended(), provider + " settlement");
      await it.world.finish(talk.answer.close());
      return talk.ended()!;
    };
    return { talk, request, finish };
  };
  return { it, server, remote, terms, posts, selected, send, first };
}

test("a second account and an alternate model survive the worker, including nested model names", { tags: ["auth.api-key", "model.disclosure", "model.longest-answer", "model.usage"] }, async t => {
  for (const [provider, id, url, cap] of routes) {
    const { it, terms, posts, selected, send } = await paired(t, provider, id);
    const { talk, request, finish } = await send();
    const { parsed, headers } = request;
    strictEqual(terms.destination, url.split("?")[0]);
    deepStrictEqual(posts().map(one => one.url), [url]);
    deepStrictEqual([parsed.model, parsed[cap], parsed.stream], [id, 4096, true]);
    deepStrictEqual([headers.authorization, headers["x-api-key"]], provider === "minimax" ? [undefined, selected] : ["Bearer " + selected, undefined]);
    if (provider === "openrouter") deepStrictEqual(parsed.provider, { allow_fallbacks: false, require_parameters: true });
    ok(!("fallbacks" in parsed || "models" in parsed));
    request.say("云");
    await it.until(() => talk.draft() === "云", provider + " first word");
    request.say("海");
    request.end({ read: 27, written: 5 });
    const end = await finish();
    ok(end.status === "done" && end.text === "云海", provider);
    deepStrictEqual(it.rows().map(row => [row.account, row.model, row.counted, row.read, row.written]), [[terms.account, terms.model, true, 27, 5]]);
    strictEqual(posts().length, 1);
    ok(!JSON.stringify(talk.events).includes(selected));
    doesNotMatch(JSON.stringify([it.rows(), talk.events.filter(e => e.kind === "used")]), /Private question|not-a-key|https?:|Bearer /);
  }
});

test("a previous agreement cannot spend after withdrawal, payer change or revocation, even with another ready key", { tags: ["model.disclosure", "auth.remove-account"] }, async t => {
  const { it, terms, first, posts } = await paired(t, "deepseek", "deepseek-v4-pro");
  const stale = () => it.question("Keep this here", terms);
  await it.press(chooseAccount, { account: first.account });
  await rejects(stale);
  await it.press(chooseAccount, { account: terms.account });
  await it.press(deleteConsent, { account: terms.account });
  await rejects(stale);
  await it.agree();
  await it.press(deleteAccount, { account: terms.account });
  await rejects(stale);
  deepStrictEqual([posts().length, it.rows().length], [0, 0]);
});

test("an explicitly local model with the same name never uses the hosted account or its consent", { tags: ["model.own-server", "model.disclosure"] }, async t => {
  const id = "deepseek-v4-pro", { it, posts, remote } = await paired(t, "deepseek", id);
  it.server.models = [{ id, max_model_len: 32_000 }];
  const { server } = await it.add();
  await it.press(choose, { model: server + "/" + id });
  strictEqual((await it.ask()).blocked?.why, "consent");
  const terms = await it.agree(), talk = await it.question("Stay local", terms);
  await it.until(() => it.server.chats.length === 1, "local chat");
  it.server.chats[0]!.say("Local");
  it.server.chats[0]!.end();
  await it.until(() => !!talk.ended(), "local settlement");
  await it.world.finish(talk.answer.close());
  deepStrictEqual(posts().map(one => [one.url, one.headers?.authorization]), [[it.server.origin + "/v1/chat/completions", undefined]]);
  deepStrictEqual([talk.ended()?.status, remote.answers.length], ["done", 0]);
});

test("unknown providers, restricted plans, automatic routing, mismatched server choices and invalid caps fail before dispatch", { tags: ["auth.ways", "model.why-not", "model.longest-answer"] }, async t => {
  const it = await openOwn(t, { device: "phone" });
  const unavailable = ["kimi-coding", "amazon-bedrock", "google-vertex", "openai-codex", "azure"];
  const { snapshot, missing } = list([...unavailable, "mistral"]);
  deepStrictEqual(missing, unavailable);
  deepStrictEqual(snapshot.providers.map(one => one.id), ["mistral"]);
  doesNotMatch(JSON.stringify(list().snapshot), /https?:|baseUrl|\bheaders\b|authorization|compat"|not-a-key/i);
  const ways = (await it.world.finish(it.here.orbit.me.call(listWays, {}))).out.ways;
  ok(!ways.some(one => unavailable.includes(one.provider) && one.act === "connect"));
  const base = { model: "mistral/codestral-latest", level: "off", longest: 4096, method: "api-key", handle: "test" };
  ok(validateSubmitRoute(base.model, "Hi", base).ok);
  for (const change of [{ model: "kimi-coding/kimi-k2.6" }, { model: "openrouter/auto" }, { method: "plan" }, { method: "none" }, { own: { window: 8192 } }, { level: "high" }, { longest: 4097 }]) {
    const route = { ...base, ...change };
    strictEqual(validateSubmitRoute(route.model, "Hi", route).ok, false);
  }
  strictEqual(it.web.requests.length, 0);
});

test("a cut after a draft cannot complete the answer or start a second request", { tags: ["model.usage", "alphaino.live-answer"] }, async t => {
  const { it, posts, send } = await paired(t, "openrouter", "google/gemini-4-neon");
  const { talk, request, finish } = await send();
  request.say("Partial");
  await it.until(() => talk.draft() === "Partial", "partial draft");
  request.cut();
  const end = await finish();
  deepStrictEqual([end.status, posts().length, it.rows()[0]?.counted], ["failed", 1, false]);
});

test("a provider error that quotes the key stays out of receipts and never switches to the other payer", { tags: ["auth.api-key", "model.why-not"] }, async t => {
  const { it, terms, remote, posts, selected } = await paired(t, "groq", "qwen/qwen3.8-27b");
  remote.refuse(503);
  const talk = await it.question("Keep this here", terms);
  await it.until(() => !!talk.ended(), "provider refusal");
  await it.world.finish(talk.answer.close());
  deepStrictEqual([talk.ended()?.status, posts().length, remote.asked.at(-1)?.key === selected], ["failed", 1, true]);
  doesNotMatch(JSON.stringify([talk.events, it.rows()]), /not-a-key|refused, you sent|Bearer /);
});

for (const [provider, id, extra] of [
  ["moonshotai", "kimi-k3.1-pro", { cached_tokens: 4 }],
  ["mistral", "mistral-large-latest", { num_cached_tokens: 4 }],
] as const) test(provider + " settles a complete Pi usage report instead of keeping the full reservation", { tags: ["model.usage"] }, async t => {
  const { it, server, send } = await paired(t, provider, id);
  const usage = { prompt_tokens: 24, completion_tokens: 3, total_tokens: 27, ...extra };
  const choice = { index: 0, delta: {}, finish_reason: "stop" };
  const chunk = provider === "moonshotai" ? { choices: [{ ...choice, usage }] } : { choices: [choice], usage };
  server.stream = async function* () {
    const text = { choices: [{ index: 0, delta: { content: "Done" }, finish_reason: null }] };
    yield new TextEncoder().encode("data: " + JSON.stringify(text) + "\n\ndata: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n");
  };
  const { finish } = await send();
  const end = await finish();
  strictEqual(end.status, "done");
  deepStrictEqual(it.rows().map(row => [row.counted, row.read, row.reread, row.written]), [[true, 20, 4, 3]]);
});
