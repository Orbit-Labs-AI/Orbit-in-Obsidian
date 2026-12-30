import assert from "node:assert/strict";
import { test } from "node:test";
import { piModel } from "../../../src/contracts/crew.ts";
import { saysOf, stripOf, type Model, type Payer } from "../../../src/modules/mention/strip.ts";
import { state } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";

const PI_MODEL = piModel(1, "openai-codex/gpt-5");
const API_MODEL = "openai/gpt-5";
const PI_ACCOUNT = "account:pi-notice-1";

test("saysOf appends · 订阅 / · plan for Pi subscription models and names the Pi sign-in instead of raw provider id", { tags: ["mention.wish"] }, () => {
  const models: readonly Model[] = [
    { model: PI_MODEL, name: "gpt-5 (openai-codex)", provider: "pi-1", providerName: "ChatGPT 1", levels: ["low", "medium"], blocked: null },
    { model: API_MODEL, name: "GPT-5", provider: "openai", providerName: "OpenAI", levels: ["low", "medium"], blocked: null },
  ];
  const payers: readonly Payer[] = [
    { account: PI_ACCOUNT, provider: "pi-1", label: "ChatGPT 1" },
    { account: "account:api-1", provider: "openai", label: "Work" },
  ];

  const piSays = saysOf({ model: PI_MODEL, thinking: "medium", account: PI_ACCOUNT, destination: "openai-codex" }, models, payers);
  assert.deepEqual(piSays.model, ["gpt-5 (openai-codex) · 订阅", "gpt-5 (openai-codex) · plan"]);
  assert.deepEqual(piSays.account, ["用你的 ChatGPT 1 账号", "on your ChatGPT 1 account"]);

  const piWithoutModels = saysOf({ model: PI_MODEL, thinking: "medium", account: PI_ACCOUNT, destination: "openai-codex" }, [], payers);
  assert.deepEqual(piWithoutModels.account, ["用你的 ChatGPT 1 账号", "on your ChatGPT 1 account"]);

  const apiSays = saysOf({ model: API_MODEL, thinking: "medium", account: "account:api-1", destination: "api.openai.com" }, models, payers);
  assert.deepEqual(apiSays.model, ["GPT-5", "GPT-5"]);
});

test("stripOf model picker marks Pi subscription models with · plan / · 订阅 and leaves API models plain", { tags: ["mention.wish"] }, async t => {
  const env = domHost();
  t.after(() => env.dispose());
  const models = state<readonly Model[]>([
    { model: PI_MODEL, name: "gpt-5 (openai-codex)", provider: "pi-1", providerName: "ChatGPT 1", levels: ["medium"], blocked: null },
    { model: API_MODEL, name: "GPT-5", provider: "openai", providerName: "OpenAI", levels: ["medium"], blocked: null },
  ]);
  const payers = state<readonly Payer[]>([{ account: PI_ACCOUNT, provider: "pi-1", label: "ChatGPT 1" }]);
  const agents = state([{ agent: { to: "agent" as const, person: "me", agent: "alphaino" }, name: "AlphainO", is: "agent" as const, can: true }]);
  const reading = state({ model: PI_MODEL, thinking: "medium", account: PI_ACCOUNT, destination: "openai-codex" });
  const strip = stripOf({
    host: env.host,
    agents,
    models,
    payers,
    offers: { of: () => reading, hold: () => () => {}, renew() {} } as never,
    names: () => ({ people: new Map(), agents: new Map([["me/alphaino", "AlphainO"]]) }) as never,
    setUp() {},
  });
  const place = env.win.document.createElement("div");
  env.win.document.body.append(place);
  const stop = strip.line({ agent: { person: "me", agent: "alphaino" }, wish: { model: null, thinking: null } }, place, () => {});
  env.flushFrames();
  assert.match(place.textContent ?? "", /gpt-5 \(openai-codex\) · plan/);
  assert.match(place.textContent ?? "", /on your ChatGPT 1 account/);
  (env.host.language as { value: "zh" | "en" }).value = "zh";
  await new Promise(done => setTimeout(done, 0));
  env.flushFrames();
  assert.match(place.textContent ?? "", /gpt-5 \(openai-codex\) · 订阅/);
  assert.match(place.textContent ?? "", /用你的 ChatGPT 1 账号/);
  const toggle = place.querySelector<HTMLButtonElement>("button");
  assert.ok(toggle, "chat footer renders unfolding button");
  toggle.click();
  env.flushFrames();
  assert.match(env.win.document.body.textContent ?? "", /占用订阅额度越多/);
  assert.ok(!(env.win.document.body.textContent ?? "").includes("费用越高"), "Pi model popover must not say higher API cost");
  (env.host.language as { value: "zh" | "en" }).value = "en";
  await new Promise(done => setTimeout(done, 0));
  env.flushFrames();
  assert.match(env.win.document.body.textContent ?? "", /uses more of your plan/);
  assert.ok(!(env.win.document.body.textContent ?? "").includes("costs more"), "Pi model popover must not say costs more in English");
  stop();
  strip.end();
  assert.deepEqual(env.errors, []);
});

test("stripOf keeps Pi signed-out or notice-changed reason instead of false no-account banner when default model is a Pi sign-in", { tags: ["mention.wish"] }, async t => {
  const env = domHost();
  t.after(() => env.dispose());
  const models = state<readonly Model[]>([]);
  const payers = state<readonly Payer[]>([]);
  const agents = state([{ agent: { to: "agent" as const, person: "me", agent: "alphaino" }, name: "AlphainO", is: "agent" as const, can: true }]);
  const reading = state({
    cannot: "unavailable" as const,
    says: { zh: "请在 Pi 中登录所选账号，然后重新检查。", en: "Sign in to the selected profile in Pi, then check again." },
  });
  const strip = stripOf({
    host: env.host,
    agents,
    models,
    payers,
    offers: { of: () => reading, hold: () => () => {}, renew() {} } as never,
    names: () => ({ people: new Map(), agents: new Map([["me/alphaino", "AlphainO"]]) }) as never,
    setUp() {},
  });
  const place = env.win.document.createElement("div");
  env.win.document.body.append(place);
  const stop = strip.line({ agent: { person: "me", agent: "alphaino" }, wish: { model: null, thinking: null } }, place, () => {});
  env.flushFrames();
  assert.match(place.textContent ?? "", /Sign in to the selected profile in Pi/);
  assert.ok(!(place.textContent ?? "").includes("No model account is connected yet"), "Pi signed-out reason must not be masked by no-account banner");
  const btn = place.querySelector<HTMLButtonElement>("button");
  assert.equal(btn?.textContent?.trim(), "Set up");
  stop();
  strip.end();
  assert.deepEqual(env.errors, []);
});
