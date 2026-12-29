import type { Api, Model } from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels, isModelType } from "@earendil-works/pi-ai/models";
import { getBuiltinModelDataGeneratedAt } from "@earendil-works/pi-ai/providers/model-data-generated-at";
import type { ChatModel, Listing } from "../../contracts/door.ts";
import { drivers } from "./providers.ts";

function facts(model: Model<Api>): ChatModel {
  const { id, name, provider, api, input, reasoning, contextWindow, maxTokens, cost: { imageOutput, tiers, ...rates }, inputLimits: { images, maxRequestBytes } = {} } = model;
  const { maxPerMessage, maxPerRequest } = images ?? {};
  return {
    id, name, provider, api, input, reasoning, supportedThinkingLevels: getSupportedThinkingLevels(model), contextWindow, maxTokens,
    cost: { ...rates, ...(imageOutput !== undefined && { imageOutput }), ...(tiers && { tiers }) },
    inputLimits: {
      ...(maxRequestBytes !== undefined && { maxRequestBytes }),
      images: { ...(maxPerMessage !== undefined && { maxPerMessage }), ...(maxPerRequest !== undefined && { maxPerRequest }) },
    },
  };
}

export function list(wanted: readonly string[] = [...drivers.keys()]): Omit<Listing, "kind"> {
  const revision = getBuiltinModelDataGeneratedAt();
  if (revision === undefined) throw new Error("Undated model data");
  const providers = [...drivers.values()].filter(({ route }) => wanted.includes(route.provider)).map(({ route, models }) => ({
    id: route.provider, name: route.name, models: Object.values(models).filter(model => isModelType(model, "chat")).map(facts),
  }));
  return { snapshot: { revision, providers }, missing: [...new Set(wanted)].filter(id => !drivers.has(id)) };
}
