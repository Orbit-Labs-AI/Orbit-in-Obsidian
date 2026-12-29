import assert from "node:assert/strict";
import { once } from "node:events";
import test, { after, before } from "node:test";
import { Worker } from "node:worker_threads";
import { getSupportedThinkingLevels, isModelType, type Provider } from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { googleProvider } from "@earendil-works/pi-ai/providers/google";
import { getBuiltinModelDataGeneratedAt } from "@earendil-works/pi-ai/providers/model-data-generated-at";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import type { AccountFacts } from "../../../src/contracts/model.ts";
import { selection, type Wanted } from "../../../src/modules/model/selection.ts";
import { isChatModel, projectCatalogue } from "../../../src/shared/model/catalogue.ts";
import { SUPPORTED_WORKER_ROUTES } from "../../../src/shared/model/exchange.ts";
import type { Command, WorkerEvent } from "../../../src/workers/alphaino/protocol.ts";
import { workerBundle } from "./probe.ts";

const forbidden = ["process", "fetch", "XMLHttpRequest", "WebSocket", "EventSource", "indexedDB", "localStorage"];
const prelude = `
import { parentPort } from "node:worker_threads";
const touched = [];
for (const name of ${JSON.stringify(forbidden)}) {
  Object.defineProperty(globalThis, name, { configurable: true, get() { touched.push(name); } });
}
Object.defineProperty(navigator, "locks", { get() { touched.push("locks"); } });
globalThis.self = globalThis;
globalThis.postMessage = data => parentPort.postMessage({ data, touched });
parentPort.on("message", data => self.onmessage({ data }));
`;

type Catalogue = Extract<WorkerEvent, { kind: "catalogue" }>;
let bundle: Awaited<ReturnType<typeof workerBundle>>;
let thread: Worker;

before(async () => {
  bundle = await workerBundle();
  thread = new Worker(new URL("data:text/javascript," + encodeURIComponent(prelude + bundle.source)), { env: {} });
});
after(() => thread.terminate());

async function ask(command: Command): Promise<Catalogue> {
  thread.postMessage(command);
  const [{ data, touched }] = await once(thread, "message") as [{ data: WorkerEvent; touched: string[] }];
  assert.deepEqual(touched, []);
  assert.equal(data.kind, "catalogue");
  return data as Catalogue;
}

test("the bundled worker lists what Pi's own providers offer without storage, network or environment", async () => {
  const { snapshot, missing } = await ask({ kind: "list" });
  assert.deepEqual(missing, []);
  assert.equal(snapshot.revision, getBuiltinModelDataGeneratedAt());
  const providers: Provider[] = [anthropicProvider(), googleProvider(), openaiProvider()];
  assert.deepEqual(snapshot.providers.map(({ models: _, ...provider }) => provider), providers.map(({ id, name, auth }) => ({
    id, name,
    auth: {
      ...(auth.apiKey ? { apiKey: { name: auth.apiKey.name, interactiveLogin: !!auth.apiKey.login } } : {}),
      ...(auth.oauth ? { oauth: {
        name: auth.oauth.name, isSubscription: !!auth.oauth.isSubscription,
        ...(auth.oauth.loginLabel ? { loginLabel: auth.oauth.loginLabel } : {}),
        ...(auth.oauth.signedInLabel ? { signedInLabel: auth.oauth.signedInLabel } : {}),
      } } : {}),
    },
  })));
  for (const provider of providers) {
    const expected = (provider.getAllModels?.() ?? provider.getModels()).map(model => {
      const chat = isModelType(model, "chat") ? model : undefined;
      return {
        id: model.id, name: model.name, provider: provider.id, api: model.api, type: model.type ?? "chat",
        input: model.input, ...(model.inputLimits ? { inputLimits: model.inputLimits } : {}),
        ...(chat ? { reasoning: chat.reasoning, supportedThinkingLevels: getSupportedThinkingLevels(chat), maxTokens: chat.maxTokens } : {}),
        ...("contextWindow" in model ? { contextWindow: model.contextWindow } : {}), cost: model.cost,
      };
    });
    assert.ok(expected.length > 0);
    assert.deepEqual(snapshot.providers.find(({ id }) => id === provider.id)!.models, expected);
  }
});

test("the catalogue message holds plain facts only", async () => {
  const { snapshot } = await ask({ kind: "list" });
  const keys = new Set<string>();
  function visit(value: unknown) {
    if (typeof value === "string") assert.doesNotMatch(value, /:\/\/|^[/~]|^[A-Z_]+_KEY$/);
    if (!value || typeof value !== "object") return;
    assert.ok(Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype);
    for (const [key, child] of Object.entries(value)) {
      if (!Array.isArray(value)) keys.add(key);
      visit(child);
    }
  }
  visit(snapshot);
  assert.deepEqual([...keys].sort(), [
    "api", "apiKey", "auth", "cacheRead", "cacheWrite", "contextWindow", "cost", "id", "images", "input", "inputLimits",
    "inputTokensAbove", "interactiveLogin", "isSubscription", "jpegQuality", "loginLabel", "maxBytes", "maxHeight",
    "maxPerRequest", "maxRequestBytes", "maxTokens", "maxWidth", "models", "name", "oauth", "output", "provider",
    "providers", "reasoning", "resize", "revision", "supportedThinkingLevels", "tiers", "type",
  ]);
});

test("a requested subset comes alone and a provider outside the catalogue is named as missing", async () => {
  const all = await ask({ kind: "list" });
  const some = await ask({ kind: "list", providers: ["openai", "openrouter", "anthropic", "openrouter"] });
  assert.deepEqual(some.snapshot, {
    revision: all.snapshot.revision, providers: all.snapshot.providers.filter(({ id }) => id !== "google"),
  });
  assert.deepEqual(some.missing, ["openrouter"]);
  const none = await ask({ kind: "list", providers: ["constructor"] });
  assert.deepEqual(none.snapshot.providers, []);
  assert.deepEqual(none.missing, ["constructor"]);
});

test("the worker's list carries the levels, pictures and answer limit of a real model to the selection on a phone", async () => {
  const { snapshot } = await ask({ kind: "list" });
  const accounts = ["anthropic", "google", "openai"].map((provider): AccountFacts =>
    ({ account: `account:${provider}`, provider, label: "Own key", method: "api-key", state: "ready", revision: 1 }));
  const model = snapshot.providers.find(({ id }) => id === "anthropic")!.models.filter(isChatModel).find(({ supportedThinkingLevels, inputLimits }) =>
    !supportedThinkingLevels.includes("off") && inputLimits?.images?.maxPerRequest);
  assert.ok(model);
  const plan = (wanted: Wanted, longest = 0) =>
    selection({ form: "phone", catalogue: snapshot, routes: SUPPORTED_WORKER_ROUTES, accounts, choice: undefined, payers: accounts, longest })
      .plan({ model: `anthropic/${model.id}`, level: "high", ...wanted });
  const refused = (wanted: Wanted) => { const found = plan(wanted); return "why" in found ? found.why : undefined; };
  const answer = (longest: number) => { const found = plan({}, longest); return "why" in found ? found.why : found.answer; };
  for (const level of model.supportedThinkingLevels) assert.equal(refused({ level }), undefined);
  assert.equal(refused({ level: "off" }), "unsupported-thinking-level");
  const pictures = model.inputLimits!.images!.maxPerRequest!;
  assert.equal(refused({ pictures }), undefined);
  assert.equal(refused({ pictures: pictures + 1 }), "too-many-images-per-request");
  assert.equal(refused({ bytes: model.inputLimits!.maxRequestBytes! + 1 }), "request-bytes-exceeded");
  assert.equal(answer(model.maxTokens), model.maxTokens);
  assert.equal(answer(model.maxTokens + 1), model.maxTokens);
});

test("levels cross to the host as plain data and an address with its secrets stays in the worker", () => {
  const workerModel = {
    id: "worker-chat", name: "Worker Chat", api: "openai-responses", provider: "openai",
    baseUrl: "https://user:pass@proxy.example.invalid/v1?api_key=SYNTHETIC-URL-SECRET#frag",
    reasoning: true, supportedThinkingLevels: ["low", "high"] as const, input: ["text"] as const,
    cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128_000, maxTokens: 16_384,
  };
  const snapshot = projectCatalogue({ revision: 3, providers: [
    { id: "openai", name: "OpenAI", auth: { apiKey: { name: "OpenAI API key", interactiveLogin: true } }, models: [workerModel], defaultModelId: "withdrawn" },
  ] });
  const [openai] = snapshot.providers, [model] = openai!.models;
  assert.equal(openai!.defaultModelId, undefined);
  assert.deepEqual(model && isChatModel(model) && model.supportedThinkingLevels, ["low", "high"]);
  assert.doesNotMatch(JSON.stringify(snapshot), /SYNTHETIC-URL-SECRET|proxy\.example\.invalid|user:pass|baseUrl/);
});

test("the worker carries all three supported provider APIs via shims and none of the vendor SDKs or sign-in clients", () => {
  assert.deepEqual(bundle.imports, []);
  assert.deepEqual(bundle.shipped.filter(file =>
    /\/pi-ai\/dist\/auth\//.test(file) ||
    (/\/pi-ai\/dist\/providers\//.test(file) && !/\/providers\/(data\/|[\w-]+\.models\.js|model-data-)/.test(file)) ||
    /node_modules\/(@google|@anthropic-ai|@aws-sdk|openai)\//.test(file)), []);
  for (const apiFile of ["google-generative-ai.js", "anthropic-messages.js", "openai-responses.js"]) {
    assert.ok(bundle.shipped.some(file => file.endsWith(`/pi-ai/dist/api/${apiFile}`)), apiFile);
  }
});
