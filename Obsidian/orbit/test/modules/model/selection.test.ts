import { deepStrictEqual, match, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { stream } from "@earendil-works/pi-ai/api/anthropic-messages";
import { stream as streamGoogle } from "@earendil-works/pi-ai/api/google-generative-ai";
import { stream as streamOpenai } from "@earendil-works/pi-ai/api/openai-responses";
import type { TranscriptContext } from "@earendil-works/pi-ai";
import { ANTHROPIC_MODELS } from "@earendil-works/pi-ai/providers/anthropic.models";
import { GOOGLE_MODELS } from "@earendil-works/pi-ai/providers/google.models";
import { OPENAI_MODELS } from "@earendil-works/pi-ai/providers/openai.models";
import { accountFacts } from "../../../src/contracts/model.ts";
import { accountsOf, selection, type Facts, type Wanted } from "../../../src/modules/model/selection.ts";
import { anthropic } from "../../../src/shared/model/routes.ts";
import { catalogue, facts, googleWork, opus, own, work } from "./pi.ts";

const piModels = [...Object.values(ANTHROPIC_MODELS), ...Object.values(GOOGLE_MODELS), ...Object.values(OPENAI_MODELS)];
const plan = (more: Partial<Facts> = {}, wanted: Wanted = {}) => selection(facts(more)).plan(wanted);
const why = (more?: Partial<Facts>, wanted?: Wanted) => { const found = plan(more, wanted); return "why" in found ? found.why : null; };
const planned = (more?: Partial<Facts>, wanted?: Wanted) => { const found = plan(more, wanted); if ("why" in found) throw new Error(found.says.en); return found; };

test("the chosen model goes through the chosen account at its own address", { tags: ["model.choose"] }, () => {
  const { payer, model, level, destination } = planned();
  deepStrictEqual([payer.account, payer.revision, model.id, level, destination],
    [work.account, 1, "claude-opus-5-6", "high", "https://api.anthropic.com/v1/messages"]);
});

test("removing the account in use leaves nothing in use: the other key is offered by name and never taken", { tags: ["model.account-in-use"] }, () => {
  const found = plan({ accounts: [own] });
  ok("why" in found);
  strictEqual(found.why, "account-gone");
  match(found.says.en, /Work key/);
  match(found.says.zh, /Work key/);
  deepStrictEqual(accountsOf([own], facts().payers).map(({ account, inUse, blocked }) => ({ account, inUse, blocked })), [{ account: own.account, inUse: false, blocked: null }]);
  strictEqual(planned({ accounts: [own], payers: [{ provider: "anthropic", account: own.account, label: own.label }] }).payer.account, own.account);
});

test("removing the last account asks for an account, and says that none is left", { tags: ["model.account-in-use"] }, () => {
  const found = plan({ accounts: [] });
  ok("why" in found && found.why === "account-gone");
  match(found.says.en, /no other account/);
});

test("no account pays before a person has chosen it, not even the only one", { tags: ["model.account-in-use"] }, () => {
  strictEqual(why({ payers: [], accounts: [work] }), "which-account");
  strictEqual(why({ payers: [], accounts: [] }), "no-account");
  strictEqual(why({ payers: [], accounts: null }), "accounts-off");
});

test("an account of another provider never pays, even if a record says so", { tags: ["model.account-in-use"] }, () => {
  strictEqual(why({ accounts: [{ ...work, provider: "openai" }] }), "account-gone");
  strictEqual(why({}, { model: "openai/gpt-5.4", level: "high" }), "no-account");
});

test("an account without a key, not checked or refused releases nothing and says which one it is", { tags: ["model.why-not"] }, () => {
  for (const state of ["missing", "unchecked", "refused"] as const) {
    const found = plan({ accounts: [{ ...work, state }, own] });
    ok("why" in found);
    strictEqual(found.why, `account-${state}`);
    match(found.says.en, /Work key/);
    strictEqual(accountsOf([{ ...work, state }], [])[0]?.blocked?.why, `account-${state}`);
  }
});

test("a level that the model lacks is refused, and one that was not said is asked for", { tags: ["model.choose"] }, () => {
  strictEqual(why({}, { level: "off" }), "unsupported-thinking-level");
  strictEqual(why({}, { level: "enormous" }), "unsupported-thinking-level");
  strictEqual(why({ choice: { ...opus, level: null } }), "no-level");
  strictEqual(why({}, { model: "anthropic/claude-sonnet-5-6" }), "no-level");
  strictEqual(planned({}, { model: opus.model }).level, "high");
});

test("a model that left the list is named, and none takes its place", { tags: ["model.why-not"] }, () => {
  const found = plan({ choice: { ...opus, model: "anthropic/claude-gone" } });
  ok("why" in found);
  strictEqual(found.why, "model-gone");
  match(found.says.en, /Claude Opus 5\.6/);
  strictEqual(why({ choice: undefined }), "no-choice");
  strictEqual(why({}, { model: "claude-opus-5-6" }), "model-gone");
});

test("what the model cannot take is refused before anything is agreed", { tags: ["model.why-not"] }, () => {
  const providers = catalogue.providers.map(one => ({ ...one, models: one.models.map(model => ({ ...model, input: ["text" as const], inputLimits: { maxRequestBytes: 1_000 } })) }));
  const small = { catalogue: { ...catalogue, providers } };
  strictEqual(why(small, { pictures: 1 }), "image-attachment-unsupported");
  strictEqual(why(small, { bytes: 1_001 }), "request-bytes-exceeded");
  strictEqual(why(small, { bytes: 1_000 }), null);
  const pictures = (images: { readonly maxPerMessage?: number; readonly maxPerRequest?: number }) => ({ catalogue: { ...catalogue, providers: catalogue.providers.map(one =>
    ({ ...one, models: one.models.map(model => ({ ...model, input: ["text" as const, "image" as const], inputLimits: { images } })) })) } });
  strictEqual(why(pictures({ maxPerMessage: 2, maxPerRequest: 9 }), { pictures: 3 }), "too-many-images-per-message");
  strictEqual(why(pictures({ maxPerRequest: 2 }), { pictures: 3 }), "too-many-images-per-request");
  strictEqual(why(pictures({ maxPerMessage: 2, maxPerRequest: 2 }), { pictures: 2 }), null);
});

test("the limit of an answer never exceeds what the model can write, and one it cannot keep is refused", { tags: ["model.longest-answer"] }, () => {
  strictEqual(planned({ longest: 2_000 }).answer, 2_000);
  strictEqual(planned({ longest: 1_000_000 }).answer, 128_000);
  strictEqual(planned().answer, null);
  const openai = { accounts: [{ ...work, provider: "openai" }], payers: [{ provider: "openai", account: work.account, label: work.label }] };
  strictEqual(why({ ...openai, longest: 5 }, { model: "openai/gpt-5.4", level: "high" }), "hard-output-limit-unsupported");
});

test("the list has every chat model once, with its own levels and the reason why it cannot be used", { tags: ["model.choose"] }, () => {
  const all = selection(facts()).models();
  strictEqual(all.length, piModels.length);
  strictEqual(new Set(all.map(({ model }) => model)).size, all.length);
  deepStrictEqual(all.filter(({ chosen }) => chosen).map(({ model, blocked }) => [model, blocked]), [[opus.model, null]]);
  deepStrictEqual([...new Set(all.map(({ provider, blocked }) => `${provider} ${blocked?.why}`))].sort(), ["anthropic undefined", "google no-account", "openai no-account"]);
  deepStrictEqual(selection(facts()).models("OPUS 5.6").map(({ name }) => name), ["Claude Opus 5.6"]);
});

test("the highest price counts the dearest tier and writing to the cache", { tags: ["model.disclosure"] }, () => {
  const all = selection(facts()).models(), highest = (provider: string, id: string) => {
    const { cost } = piModels.find(one => one.provider === provider && one.id === id)!, rates = [cost, ...cost.tiers ?? []];
    return { read: Math.max(...rates.map(({ input, cacheWrite }) => Math.max(input, cacheWrite))), written: Math.max(...rates.map(({ output }) => output)) };
  };
  const tiered = piModels.find(({ cost }) => cost.tiers?.some(({ output }) => output > cost.output))!;
  for (const [provider, id] of [["anthropic", "claude-opus-5-6"], [tiered.provider, tiered.id]] as const) {
    const { price, dearest } = all.find(({ model }) => model === `${provider}/${id}`)!;
    deepStrictEqual(dearest, highest(provider, id));
    ok(dearest.read > price.read);
  }
});

test("the shown address is where Pi itself would send, for every model", { tags: ["model.disclosure"] }, async () => {
  const urls = new Map<string, string>();
  const catchUrl = (async (input: string | URL | Request) => {
    urls.set("last", input instanceof Request ? input.url : String(input));
    return new Response("{}", { status: 400 });
  }) as typeof fetch;
  const context = { messages: [{ role: "user" as const, content: "Hello", timestamp: 0 }] } as unknown as TranscriptContext;
  for (const model of piModels) {
    const options = { apiKey: "synthetic", fetch: catchUrl, maxRetries: 0 };
    urls.clear();
    if (model.api === "anthropic-messages") await stream(model, context, options).result();
    else if (model.api === "google-generative-ai") await streamGoogle(model, context, options).result();
    else await streamOpenai(model, context, options).result();
    const payer = { ...work, provider: model.provider };
    const { destination } = planned({ accounts: [payer], payers: [{ provider: model.provider, account: payer.account, label: payer.label }] },
      { model: `${model.provider}/${model.id}`, level: selection(facts()).models().find(one => one.model === `${model.provider}/${model.id}`)!.levels[0]! });
    strictEqual(destination, urls.get("last")?.split("?")[0]);
  }
});

test("where this build has no route, status and list say so before anybody is asked for an account", { tags: ["model.why-not"] }, () => {
  for (const accounts of [[], [work]]) {
    const found = plan({ routes: [], accounts, payers: [] });
    ok("why" in found);
    strictEqual(found.why, "unsupported-provider");
    match(found.says.en, /can't answer with Claude Opus 5\.6 of Anthropic yet/);
    deepStrictEqual([...new Set(selection(facts({ routes: [], accounts, payers: [] })).models().map(({ blocked }) => blocked?.why))], ["unsupported-provider"]);
  }
});

test("thinking at Google needs room for an answer, and a limit without it is refused with what to choose", { tags: ["model.longest-answer", "model.thinking"] }, () => {
  const google = { accounts: [googleWork], payers: [{ provider: "google", account: work.account, label: work.label }] }, model = "google/gemini-2.5-pro";
  const found = plan({ ...google, longest: 1_535 }, { model, level: "high" });
  ok("why" in found && found.why === "hard-output-limit-unsupported");
  match(found.says.en, /With thinking on, choose 0 or at least 1536 tokens/);
  match(found.says.zh, /开着思考时.*0.*1536/);
  strictEqual(why({ ...google, longest: 1_536 }, { model, level: "high" }), null);
  strictEqual(why({ ...google, longest: 100 }, { model, level: "off" }), null);
  const always = selection(facts({ ...google, longest: 1 })).models().find(({ provider, levels }) => provider === "google" && !levels.includes("off"))!;
  match(always.blocked!.says.en, /With thinking on, choose 0 or at least 1536 tokens/);
});

test("the same catalogue omits computer-only Bedrock routes on a phone and tablet", { tags: ["model.choose"] }, () => {
  const providers = catalogue.providers.map(one => ({ ...one, models: one.models.map(model => ({ ...model, api: "bedrock-converse-stream" })) }));
  const listed = (form: Facts["form"]) => selection(facts({ form, catalogue: { ...catalogue, providers } })).models();
  ok(listed("computer").length);
  deepStrictEqual(listed("phone"), []);
  deepStrictEqual(listed("tablet"), []);
});

test("a model needs a known address and one route matching provider, API and payment method together", { tags: ["model.disclosure", "model.why-not"] }, () => {
  const routes: Facts["routes"] = [
    { ...anthropic, provider: "google" },
    { ...anthropic, api: "google-generative-ai" },
    { ...anthropic, methods: ["plan"] },
  ];
  strictEqual(why({ routes }), "unsupported-provider");
  const providers = catalogue.providers.map(one => ({ ...one, models: one.models.map(model => ({ ...model, api: "google-generative-ai" })) }));
  strictEqual(why({ catalogue: { ...catalogue, providers }, routes }), "unsupported-provider");
});

test("revisions start at 1, and an unknown state or malformed account row refuses cleanly without crashing", { tags: ["model.why-not"] }, () => {
  strictEqual(accountFacts.check({ ...work, revision: 0 }).ok, false);
  strictEqual(accountFacts.check({ ...work, revision: 1 }).ok, true);
  const badRows: readonly unknown[] = [
    { ...work, state: "leaving" },
    { ...work, revision: 0 },
    { ...work, revision: undefined },
    { ...work, label: " A " },
    { ...work, label: "" },
    null,
  ];
  for (const row of badRows) {
    const found = plan({ accounts: [row] as unknown as Facts["accounts"] });
    ok("why" in found);
    strictEqual(found.why, "accounts-unreadable");
  }
  strictEqual(accountsOf([{ ...work, state: "leaving" as never }], [])[0]?.blocked?.why, "accounts-unreadable");
});

test("an OpenAI answer limit below 16 tells a person what to choose in plain words in both languages", { tags: ["model.longest-answer"] }, () => {
  const openai = { accounts: [{ ...work, provider: "openai" }], payers: [{ provider: "openai", account: work.account, label: work.label }] };
  const found = plan({ ...openai, longest: 5 }, { model: "openai/gpt-5.4", level: "high" });
  ok("why" in found && found.why === "hard-output-limit-unsupported");
  match(found.says.en, /Choose 0 or at least 16 tokens for this model/);
  match(found.says.en, /0.*decide/i);
  strictEqual(/length guidance|route|cap/i.test(found.says.en), false);
  match(found.says.zh, /0.*由模型决定/);
  match(found.says.zh, /0.*16/);
  strictEqual(/路线|长度提示/.test(found.says.zh), false);
});

test("an Anthropic budget-thinking answer limit below 1025 tells a person what to choose in plain words in both languages", { tags: ["model.longest-answer"] }, () => {
  const found = plan({ longest: 1_024 }, { model: "anthropic/claude-haiku-4-5", level: "high" });
  ok("why" in found && found.why === "hard-output-limit-unsupported");
  match(found.says.en, /1025/);
  match(found.says.zh, /1025/);
  const allowed = plan({ longest: 1_025 }, { model: "anthropic/claude-haiku-4-5", level: "high" });
  ok(!("why" in allowed));
  const offAllowed = plan({ longest: 500 }, { model: "anthropic/claude-haiku-4-5", level: "off" });
  ok(!("why" in offAllowed));
});

test("duplicate account IDs or more than 100 accounts are refused as unreadable", { tags: ["model.why-not"] }, () => {
  strictEqual(why({ accounts: [work, { ...work, state: "missing" }] }), "accounts-unreadable");
  const over = Array.from({ length: 101 }, (_, i) => ({ ...work, account: `account:m${i}` as const, label: `Key ${i}` }));
  strictEqual(why({ accounts: over }), "accounts-unreadable");
  const atCap = over.slice(0, 100);
  strictEqual(why({ accounts: atCap, payers: [{ provider: "anthropic", account: atCap[0]!.account, label: atCap[0]!.label }] }), null);
});

test("the default 16,000-token answer limit works at the highest thinking level of every offered model and clamps to smaller models", { tags: ["model.longest-answer"] }, () => {
  for (const model of piModels) {
    const payer = { ...work, provider: model.provider };
    const levels = selection(facts()).models().find(one => one.model === `${model.provider}/${model.id}`)!.levels;
    const highest = levels.at(-1)!;
    const resolved = planned({ accounts: [payer], payers: [{ provider: model.provider, account: payer.account, label: payer.label }], longest: 16_000 },
      { model: `${model.provider}/${model.id}`, level: highest });
    strictEqual(resolved.answer, Math.min(16_000, model.maxTokens));
  }
  const smallCat = {
    ...catalogue,
    providers: catalogue.providers.map(p => ({ ...p, models: p.models.map(m => ({ ...m, maxTokens: 8_192 })) })),
  };
  strictEqual(planned({ catalogue: smallCat, longest: 16_000 }).answer, 8_192);
});
