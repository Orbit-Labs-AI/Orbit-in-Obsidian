import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import { ANTHROPIC_MODELS } from "@earendil-works/pi-ai/providers/anthropic.models";
import { GOOGLE_MODELS } from "@earendil-works/pi-ai/providers/google.models";
import { OPENAI_CLASSIFIER_MODELS, OPENAI_MODELS } from "@earendil-works/pi-ai/providers/openai.models";
import type { AccountFacts } from "../../../src/contracts/model.ts";
import type { CatalogueSnapshot } from "../../../src/modules/model/pi-port.ts";
import type { Facts } from "../../../src/modules/model/selection.ts";

export const piModels = [...Object.values(ANTHROPIC_MODELS), ...Object.values(GOOGLE_MODELS), ...Object.values(OPENAI_MODELS)];
const apiKey = (name: string) => ({ apiKey: { name, interactiveLogin: true } });
const chat = (models: typeof piModels) => models.map(model => ({ ...model, type: "chat" as const, supportedThinkingLevels: getSupportedThinkingLevels(model) }));

export const catalogue = {
  revision: 1,
  providers: [
    { id: "anthropic", name: "Anthropic", auth: apiKey("Anthropic API key"), models: chat(Object.values(ANTHROPIC_MODELS)) },
    { id: "google", name: "Google", auth: apiKey("Gemini API key"), models: chat(Object.values(GOOGLE_MODELS)) },
    { id: "openai", name: "OpenAI", auth: apiKey("OpenAI API key"), models: [...chat(Object.values(OPENAI_MODELS)), ...Object.values(OPENAI_CLASSIFIER_MODELS)] },
  ],
} as CatalogueSnapshot;

export const work: AccountFacts = { account: "account:work", provider: "anthropic", label: "Work key", method: "api-key", state: "ready", revision: 1 };
export const own: AccountFacts = { ...work, account: "account:own", label: "My own key" };
export const opus = { model: "anthropic/claude-opus-5-6", name: "Claude Opus 5.6", level: "high" };

export const facts = (more: Partial<Facts> = {}): Facts => ({
  catalogue, accounts: [work, own], choice: opus, payers: [{ provider: "anthropic", account: work.account, label: work.label }], longest: 0, ...more,
});
