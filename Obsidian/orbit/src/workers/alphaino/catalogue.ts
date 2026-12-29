import { getSupportedThinkingLevels, isModelType } from "@earendil-works/pi-ai/models";
import { ANTHROPIC_MODELS } from "@earendil-works/pi-ai/providers/anthropic.models";
import { GOOGLE_MODELS } from "@earendil-works/pi-ai/providers/google.models";
import { getBuiltinModelDataGeneratedAt } from "@earendil-works/pi-ai/providers/model-data-generated-at";
import { OPENAI_CLASSIFIER_MODELS, OPENAI_MODELS } from "@earendil-works/pi-ai/providers/openai.models";
import type { AnyModel } from "@earendil-works/pi-ai";
import { projectCatalogue, type ProviderSnapshot } from "../../shared/model/catalogue.ts";
import type { Listing } from "../../shared/model/session.ts";

type Offer = Omit<ProviderSnapshot, "models"> & { models: readonly AnyModel[] };

/** Each `defaultModelId` is the model that Pi 1.12 takes at this provider when nobody has chosen one. */
const offers: readonly Offer[] = [
  {
    id: "anthropic", name: "Anthropic", defaultModelId: "claude-opus-5-5", models: Object.values(ANTHROPIC_MODELS),
    auth: {
      apiKey: { name: "Anthropic API key", interactiveLogin: true },
      oauth: { name: "Anthropic (Claude Pro/Max)", isSubscription: true },
    },
  },
  {
    id: "google", name: "Google", defaultModelId: "gemini-4-argon", models: Object.values(GOOGLE_MODELS),
    auth: { apiKey: { name: "Gemini API key", interactiveLogin: true } },
  },
  {
    id: "openai", name: "OpenAI", defaultModelId: "gpt-6.2-sol", models: [...Object.values(OPENAI_MODELS), ...Object.values(OPENAI_CLASSIFIER_MODELS)],
    auth: {
      apiKey: { name: "OpenAI API key", interactiveLogin: true },
      oauth: { name: "OpenAI (ChatGPT subscription)", isSubscription: true, loginLabel: "Sign in with ChatGPT" },
    },
  },
];

export function list(wanted: readonly string[] = offers.map(({ id }) => id)): Listing {
  const revision = getBuiltinModelDataGeneratedAt();
  if (revision === undefined) throw new Error("Undated model data");
  const providers = offers.filter(({ id }) => wanted.includes(id)).map(offer => ({
    ...offer,
    models: offer.models.map(model => isModelType(model, "chat")
      ? { ...model, supportedThinkingLevels: getSupportedThinkingLevels(model) } : model),
  }));
  return {
    snapshot: projectCatalogue({ revision, providers }),
    missing: [...new Set(wanted)].filter(id => !offers.some(offer => offer.id === id)),
  };
}
