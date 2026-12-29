import type { Api, Model, SimpleStreamOptions, TranscriptContext } from "@earendil-works/pi-ai";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import { mistralConversationsApi } from "@earendil-works/pi-ai/api/mistral-conversations.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { isModelType } from "@earendil-works/pi-ai/models";
import { ANTHROPIC_MODELS } from "@earendil-works/pi-ai/providers/anthropic.models";
import { GOOGLE_MODELS } from "@earendil-works/pi-ai/providers/google.models";
import { DEEPSEEK_MODELS } from "@earendil-works/pi-ai/providers/deepseek.models";
import { MOONSHOTAI_MODELS } from "@earendil-works/pi-ai/providers/moonshotai.models";
import { MINIMAX_MODELS } from "@earendil-works/pi-ai/providers/minimax.models";
import { XAI_MODELS } from "@earendil-works/pi-ai/providers/xai.models";
import { OPENROUTER_MODELS } from "@earendil-works/pi-ai/providers/openrouter.models";
import { GROQ_MODELS } from "@earendil-works/pi-ai/providers/groq.models";
import { MISTRAL_MODELS } from "@earendil-works/pi-ai/providers/mistral.models";
import { OPENAI_MODELS } from "@earendil-works/pi-ai/providers/openai.models";
import type { ModelRoute, WorkerModelApi } from "../../contracts/door.ts";
import { ownRoute, UNTOLD } from "../../shared/model/own-routes.ts";
import { anthropic, google, openai, deepseek, moonshotai, minimax, xai, openrouter, groq, mistral, routerModels, type ProviderRoute } from "../../shared/model/routes.ts";
import { isOwn } from "../../shared/model/server.ts";
import { AnthropicUsage, CompletionsUsage, GoogleUsage, OpenAIUsage, type UsageObserver } from "./usage.ts";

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

const stripFallbacks: NonNullable<Driver["strip"]> = ({ fallbacks: _, betas, ...body }) => {
  const kept = Array.isArray(betas) ? betas.filter(beta => typeof beta === "string" && !beta.startsWith("server-side-fallback-")) : [];
  return { ...body, ...(kept.length > 0 && { betas: kept }) };
};
const placeholder = "sk-orbit-host-injected";
const completions = openAICompletionsApi(), messages = anthropicMessagesApi(), responses = openAIResponsesApi();
const routed = Object.fromEntries(routerModels.map(id => [id, OPENROUTER_MODELS[id]]));

export const drivers: ReadonlyMap<string, Driver> = new Map([
  driver(anthropic, ANTHROPIC_MODELS, "sk-ant-api03-orbit-host-injected", AnthropicUsage, messages, stripFallbacks),
  driver(google, GOOGLE_MODELS, "orbit-host-injected", GoogleUsage, googleGenerativeAIApi()),
  driver(openai, OPENAI_MODELS, placeholder, OpenAIUsage, responses),
  driver(deepseek, DEEPSEEK_MODELS, placeholder, CompletionsUsage, completions),
  driver(moonshotai, MOONSHOTAI_MODELS, placeholder, CompletionsUsage, completions),
  driver(minimax, MINIMAX_MODELS, placeholder, AnthropicUsage, messages, stripFallbacks),
  driver(xai, XAI_MODELS, placeholder, OpenAIUsage, responses),
  driver(openrouter, routed, placeholder, CompletionsUsage, completions, body => ({
    ...body, provider: { allow_fallbacks: false, require_parameters: true },
  })),
  driver(groq, GROQ_MODELS, placeholder, CompletionsUsage, completions),
  driver(mistral, MISTRAL_MODELS, placeholder, CompletionsUsage, mistralConversationsApi()),
].map(one => [one.route.provider, one]));
/** One for all servers of the person's own. It stands beside the list, because no catalogue knows their models. */
const own = driver(ownRoute(), {}, placeholder, CompletionsUsage, completions);
export const driverFor = (provider: string): Driver | undefined => isOwn(provider) ? own : drivers.get(provider);

/** No catalogue knows a model of the person's own server, so it is made from its route. Only what every such server understands is asked for. */
function ownModel(provider: string, id: string, { model, own, longest }: ModelRoute): Model<"openai-completions"> | undefined {
  if (model !== `${provider}/${id}` || !own || !Number.isSafeInteger(own.window) || own.window < 1) return undefined;
  return {
    id, name: id, api: "openai-completions", provider, baseUrl: UNTOLD, reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: own.window, maxTokens: longest,
    compat: { maxTokensField: "max_tokens", supportsDeveloperRole: false, supportsReasoningEffort: false, supportsStore: false, supportsUsageInStreaming: true, supportsStrictMode: false, supportsLongCacheRetention: false },
  };
}

export function resolveRouteModel(provider: string, modelId: string, route?: ModelRoute): Model<Api> | undefined {
  if (isOwn(provider)) return route && ownModel(provider, modelId, route);
  const from = drivers.get(provider), model = from && Object.hasOwn(from.models, modelId) ? from.models[modelId] : undefined;
  return model && isModelType(model, "chat") && model.api === from!.route.api ? model : undefined;
}
