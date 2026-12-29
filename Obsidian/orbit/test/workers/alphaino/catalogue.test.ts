import assert from "node:assert/strict";
import { once } from "node:events";
import test, { after, before } from "node:test";
import { Worker } from "node:worker_threads";
import { getSupportedThinkingLevels, isModelType, type Provider } from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { googleProvider } from "@earendil-works/pi-ai/providers/google";
import { getBuiltinModelDataGeneratedAt } from "@earendil-works/pi-ai/providers/model-data-generated-at";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { createModelCapabilityAdapter } from "../../../src/modules/model/adapter.ts";
import type { AccountInput } from "../../../src/modules/model/types.ts";
import type { CatalogueSnapshot } from "../../../src/shared/model/catalogue.ts";
import type { Command, WorkerEvent } from "../../../src/workers/alphaino/protocol.ts";
import { workerBundle } from "./probe.ts";

const piBuiltInDefault: Readonly<Record<string, string | undefined>> = { anthropic: "claude-opus-5-5", google: "gemini-4-argon", openai: "gpt-6.2-sol" };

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

function adapterFor(catalogue: CatalogueSnapshot) {
  const account = (providerId: string): AccountInput => ({
    accountId: "own-" + providerId, providerId, label: "Own key", method: "api-key", status: "ready", revision: 1,
  });
  const accounts = ["anthropic", "google", "openai"].map(account);
  return createModelCapabilityAdapter({
    form: "phone", secretStorage: "keychain", catalogue,
    accounts: { listAccounts: () => accounts, getAccount: id => accounts.find(one => one.accountId === id) },
  });
}

test("the bundled worker lists what Pi's own providers offer, with the model Pi 1.12 takes at each when nobody has chosen one, without storage, network or environment", async () => {
  const { snapshot, missing } = await ask({ kind: "list" });
  assert.deepEqual(missing, []);
  assert.equal(snapshot.revision, getBuiltinModelDataGeneratedAt());
  const providers: Provider[] = [anthropicProvider(), googleProvider(), openaiProvider()];
  assert.deepEqual(snapshot.providers.map(({ models: _, ...provider }) => provider), providers.map(provider => {
    const { id, name, auth } = provider, defaultModelId = provider.getDefaultModelId?.() ?? piBuiltInDefault[id];
    return {
      id, name,
      ...(defaultModelId !== undefined ? { defaultModelId } : {}),
      auth: {
        ...(auth.apiKey ? { apiKey: { name: auth.apiKey.name, interactiveLogin: !!auth.apiKey.login } } : {}),
        ...(auth.oauth ? { oauth: {
          name: auth.oauth.name, isSubscription: !!auth.oauth.isSubscription,
          ...(auth.oauth.loginLabel ? { loginLabel: auth.oauth.loginLabel } : {}),
          ...(auth.oauth.signedInLabel ? { signedInLabel: auth.oauth.signedInLabel } : {}),
        } } : {}),
      },
    };
  }));
  const adapter = adapterFor(snapshot);
  for (const provider of providers) {
    const expected = (provider.getAllModels?.() ?? provider.getModels()).map(model => {
      const chat = isModelType(model, "chat") ? model : undefined;
      return {
        id: model.id, name: model.name, providerId: provider.id, api: model.api, type: model.type ?? "chat",
        input: model.input, ...(model.inputLimits ? { inputLimits: model.inputLimits } : {}),
        reasoning: !!chat?.reasoning, supportedThinkingLevels: chat ? getSupportedThinkingLevels(chat) : [],
        ...("contextWindow" in model ? { contextWindow: model.contextWindow } : {}),
        ...(chat ? { maxTokens: chat.maxTokens } : {}), cost: model.cost,
      };
    });
    assert.ok(expected.length > 0);
    assert.deepEqual(adapter.listModels({ providerId: provider.id }), expected);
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
    "api", "apiKey", "auth", "cacheRead", "cacheWrite", "contextWindow", "cost", "defaultModelId", "id", "images", "input", "inputLimits",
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
  assert.equal(adapterFor(some.snapshot).inspectProvider("openrouter"), undefined);
  const none = await ask({ kind: "list", providers: ["constructor"] });
  assert.deepEqual(none.snapshot.providers, []);
  assert.deepEqual(none.missing, ["constructor"]);
});

test("the existing adapter enforces the listed levels, pictures and answer limit of a real model on a phone", async () => {
  const { snapshot } = await ask({ kind: "list" });
  const adapter = adapterFor(snapshot);
  const model = adapter.listModels({ providerId: "anthropic" }).find(({ supportedThinkingLevels, inputLimits }) =>
    !supportedThinkingLevels.includes("off") && inputLimits?.images?.maxPerRequest);
  assert.ok(model);
  const wanted = { providerId: "anthropic", accountId: "own-anthropic", modelId: model.id } as const;
  for (const thinkingLevel of model.supportedThinkingLevels) {
    assert.equal(adapter.resolveSelection({ ...wanted, thinkingLevel }).ok, true);
  }
  const refused = (change: Partial<Parameters<typeof adapter.resolveSelection>[0]>) => {
    const result = adapter.resolveSelection({ ...wanted, thinkingLevel: "high", ...change });
    return result.ok ? undefined : result.code;
  };
  assert.equal(refused({ thinkingLevel: "off" }), "unsupported-thinking-level");
  const pictures = Array.from({ length: model.inputLimits!.images!.maxPerRequest! }, () => ({ kind: "image" as const, bytes: 1 }));
  assert.equal(refused({ attachments: pictures }), undefined);
  assert.equal(refused({ attachments: [...pictures, { kind: "image" }] }), "too-many-images-per-request");
  assert.equal(refused({ requestBytes: model.inputLimits!.maxRequestBytes! + 1 }), "request-bytes-exceeded");
  assert.equal(refused({ answerLimit: { maxOutputTokens: model.maxTokens! } }), undefined);
  assert.equal(refused({ answerLimit: { maxOutputTokens: model.maxTokens! + 1 } }), "output-token-limit-exceeded");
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
