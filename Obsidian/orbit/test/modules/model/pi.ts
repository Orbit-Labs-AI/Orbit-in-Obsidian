import type { AccountFacts } from "../../../src/contracts/model.ts";
import type { Facts } from "../../../src/modules/model/selection.ts";
import { list } from "../../../src/workers/alphaino/catalogue.ts";

export const catalogue = list().snapshot;

export const work: AccountFacts = { account: "account:work", provider: "anthropic", label: "Work key", method: "api-key", state: "ready", revision: 1 };
export const own: AccountFacts = { ...work, account: "account:own", label: "My own key" };
export const opus = { model: "anthropic/claude-opus-5-6", name: "Claude Opus 5.6", level: "high" };

export const neon = { model: "google/gemini-4-neon", name: "Gemini 4 Neon", level: "high" };
export const googleWork: AccountFacts = { ...work, provider: "google" };
export const googleOwn: AccountFacts = { ...own, provider: "google" };
export const routes: Facts["routes"] = [
  { provider: "anthropic", api: "anthropic-messages", methods: ["api-key"] },
  { provider: "google", api: "google-generative-ai", methods: ["api-key"] },
  { provider: "openai", api: "openai-responses", methods: ["api-key"] },
];

export const facts = (more: Partial<Facts> = {}): Facts => ({
  form: "computer", catalogue, routes, accounts: [work, own], choice: opus, payers: [{ provider: "anthropic", account: work.account, label: work.label }], servers: [], longest: 0, ...more,
});
