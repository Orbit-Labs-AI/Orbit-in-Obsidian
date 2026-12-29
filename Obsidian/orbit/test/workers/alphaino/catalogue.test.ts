import assert from "node:assert/strict";
import { once } from "node:events";
import test, { after, before } from "node:test";
import { Worker } from "node:worker_threads";
import { getSupportedThinkingLevels, isModelType, type Provider } from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { googleProvider } from "@earendil-works/pi-ai/providers/google";
import { getBuiltinModelDataGeneratedAt } from "@earendil-works/pi-ai/providers/model-data-generated-at";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { deepseekProvider } from "@earendil-works/pi-ai/providers/deepseek";
import { moonshotaiProvider } from "@earendil-works/pi-ai/providers/moonshotai";
import { minimaxProvider } from "@earendil-works/pi-ai/providers/minimax";
import { xaiProvider } from "@earendil-works/pi-ai/providers/xai";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { groqProvider } from "@earendil-works/pi-ai/providers/groq";
import { mistralProvider } from "@earendil-works/pi-ai/providers/mistral";
import { listing } from "../../../src/contracts/door.ts";
import type { AccountFacts } from "../../../src/contracts/model.ts";
import { selection, type Wanted } from "../../../src/modules/model/selection.ts";
import { routerModels, routes } from "../../../src/shared/model/routes.ts";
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
  const providers: Provider[] = [anthropicProvider(), googleProvider(), openaiProvider(), deepseekProvider(), moonshotaiProvider(), minimaxProvider(), xaiProvider(), openrouterProvider(), groqProvider(), mistralProvider()];
  assert.deepEqual(snapshot.providers.map(({ id, name }) => [id, name]), routes.map(({ provider, name }) => [provider, name]));
  assert.deepEqual(snapshot.providers.map(({ id }) => id), providers.map(({ id }) => id));
  for (const provider of providers) {
    const models = provider.getModels().filter(model => isModelType(model, "chat"));
    const offered = provider.id === "openrouter" ? routerModels.map(id => models.find(model => model.id === id)!) : models;
    const expected = offered.map(model => ({
      id: model.id, name: model.name, provider: provider.id, api: model.api, input: model.input, reasoning: model.reasoning,
      supportedThinkingLevels: getSupportedThinkingLevels(model), contextWindow: model.contextWindow, maxTokens: model.maxTokens, cost: model.cost,
      inputLimits: {
        ...(model.inputLimits?.maxRequestBytes !== undefined && { maxRequestBytes: model.inputLimits.maxRequestBytes }),
        images: {
          ...(model.inputLimits?.images?.maxPerRequest !== undefined && { maxPerRequest: model.inputLimits.images.maxPerRequest }),
          ...(model.inputLimits?.images?.maxPerMessage !== undefined && { maxPerMessage: model.inputLimits.images.maxPerMessage }),
        },
      },
    }));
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
    "api", "cacheRead", "cacheWrite", "contextWindow", "cost", "id", "images", "input", "inputLimits", "inputTokensAbove", "maxPerRequest",
    "maxRequestBytes", "maxTokens", "models", "name", "output", "provider", "providers", "reasoning", "revision", "supportedThinkingLevels", "tiers",
  ]);
});

test("a requested subset comes alone and a provider outside the catalogue is named as missing", async () => {
  const all = await ask({ kind: "list" });
  const some = await ask({ kind: "list", providers: ["openai", "kimi-coding", "anthropic", "kimi-coding"] });
  assert.deepEqual(some.snapshot, {
    revision: all.snapshot.revision, providers: all.snapshot.providers.filter(({ id }) => id === "anthropic" || id === "openai"),
  });
  assert.deepEqual(some.missing, ["kimi-coding"]);
  const none = await ask({ kind: "list", providers: ["constructor"] });
  assert.deepEqual(none.snapshot.providers, []);
  assert.deepEqual(none.missing, ["constructor"]);
});

test("the worker's list carries the levels, pictures and answer limit of a real model to the selection on a phone", async () => {
  const { snapshot } = await ask({ kind: "list" });
  const accounts = ["anthropic", "google", "openai"].map((provider): AccountFacts =>
    ({ account: `account:${provider}`, provider, label: "Own key", method: "api-key", state: "ready", revision: 1 }));
  const model = snapshot.providers.find(({ id }) => id === "anthropic")!.models.find(({ supportedThinkingLevels, inputLimits }) =>
    !supportedThinkingLevels.includes("off") && inputLimits?.images?.maxPerRequest);
  assert.ok(model);
  const plan = (wanted: Wanted, longest = 0) =>
    selection({ form: "phone", catalogue: snapshot, routes, accounts, choice: undefined, payers: accounts, servers: [], longest })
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

test("the host takes no list that carries an address or anything else that it doesn't know", async () => {
  const said = await ask({ kind: "list" }), [first, ...others] = said.snapshot.providers, [model, ...models] = first!.models;
  assert.equal(listing.check(said).ok, true);
  const leaking = [{ ...first, models: [{ ...model, baseUrl: "https://user:pass@proxy.example.invalid/v1" }, ...models] }, ...others];
  assert.equal(listing.check({ ...said, snapshot: { ...said.snapshot, providers: leaking } }).ok, false);
});

test("the worker carries the supported provider APIs and none of the vendor SDKs or sign-in clients", () => {
  assert.deepEqual(bundle.imports, []);
  assert.deepEqual(bundle.shipped.filter(file =>
    /\/pi-ai\/dist\/auth\//.test(file) ||
    (/\/pi-ai\/dist\/providers\//.test(file) && !/\/providers\/(data\/|[\w-]+\.models\.js|model-data-)/.test(file)) ||
    /node_modules\/(@google|@anthropic-ai|@aws-sdk|openai)\//.test(file)), []);
  for (const apiFile of ["google-generative-ai.js", "anthropic-messages.js", "openai-responses.js", "openai-completions.js", "mistral-conversations.js"]) {
    assert.ok(bundle.shipped.some(file => file.endsWith(`/pi-ai/dist/api/${apiFile}`)), apiFile);
  }
});
