import type { Api, Model, SimpleStreamOptions, TranscriptContext } from "@earendil-works/pi-ai";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { isModelType } from "@earendil-works/pi-ai/models";
import { ANTHROPIC_MODELS } from "@earendil-works/pi-ai/providers/anthropic.models";
import { GOOGLE_MODELS } from "@earendil-works/pi-ai/providers/google.models";
import { OPENAI_MODELS } from "@earendil-works/pi-ai/providers/openai.models";
import type { WorkerModelApi } from "../../contracts/door.ts";
import { anthropic, google, openai, type ProviderRoute } from "../../shared/model/routes.ts";
import { AnthropicUsage, GoogleUsage, OpenAIUsage, type UsageObserver } from "./usage.ts";

type PiStreamSimple = (model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions) => ReturnType<ReturnType<typeof googleGenerativeAIApi>["streamSimple"]>;

/** How Pi asks one provider and what it reads from the answer. What the provider takes stands in its route. */
export interface Driver {
  readonly route: ProviderRoute;
  readonly models: Readonly<Record<string, Model<Api>>>;
  readonly placeholderApiKey: string;
  readonly streamSimple: PiStreamSimple;
  readonly Usage: new () => UsageObserver;
  /** Takes out of Pi's request what the route doesn't let through. */
  readonly strip?: (payload: Record<string, unknown>) => Record<string, unknown>;
}

function driver<A extends WorkerModelApi>(
  route: ProviderRoute, models: Readonly<Record<string, Model<A>>>, placeholderApiKey: string, Usage: Driver["Usage"],
  pi: { streamSimple(model: Model<A>, context: TranscriptContext, options?: SimpleStreamOptions): ReturnType<PiStreamSimple> }, strip?: Driver["strip"],
): Driver {
  return {
    route, models: models as Driver["models"], placeholderApiKey, Usage, ...(strip && { strip }),
    streamSimple: (model, context, options) => pi.streamSimple(model as Model<A>, context, options),
  };
}

export const drivers: ReadonlyMap<string, Driver> = new Map([
  driver(google, GOOGLE_MODELS, "orbit-host-injected", GoogleUsage, googleGenerativeAIApi()),
  driver(openai, OPENAI_MODELS, "sk-orbit-host-injected", OpenAIUsage, openAIResponsesApi()),
  driver(anthropic, ANTHROPIC_MODELS, "sk-ant-api03-orbit-host-injected", AnthropicUsage, anthropicMessagesApi(), ({ fallbacks: _, betas, ...body }) => {
    const kept = Array.isArray(betas) ? betas.filter(beta => typeof beta === "string" && !beta.startsWith("server-side-fallback-")) : [];
    return { ...body, ...(kept.length > 0 && { betas: kept }) };
  }),
].map(one => [one.route.provider, one]));

export function resolveRouteModel(provider: string, modelId: string): Model<Api> | undefined {
  const from = drivers.get(provider), model = from && Object.hasOwn(from.models, modelId) ? from.models[modelId] : undefined;
  return model && isModelType(model, "chat") && model.api === from!.route.api ? model : undefined;
}
