import type { ChatModel, ModelApi, WorkerModelApi, WorkerModelMethod } from "../../contracts/door.ts";

export type Part = Readonly<Record<string, unknown>>;
type Thinker = Pick<ChatModel, "reasoning" | "supportedThinkingLevels">;
interface Asked { readonly asked: number; readonly least: number }

/** How requests go to one provider. The door and the worker both read it here, so whatever one lets out the other takes. */
export interface ProviderRoute<Api extends ModelApi = WorkerModelApi> {
  readonly provider: string;
  readonly name: string;
  readonly api: Api;
  /** It answers with one whole JSON text instead of a stream of events. */
  readonly whole?: true;
  readonly methods: readonly WorkerModelMethod[];
  /** The only headers of the worker that go along. */
  readonly headers: readonly string[];
  readonly query: string;
  address(model: string): string;
  /** The fewest tokens to which an answer, with its thinking, can be limited. */
  least(model: Thinker, level: string | null): number;
  /** What a request asks for, or null if it holds anything that isn't allowed to leave. */
  read(body: Part, model: string): Asked | null;
  /** The same request for a shorter answer. */
  cut(body: Part, longest: number): Part;
}

export const isPart = (value: unknown): value is Part => typeof value === "object" && value !== null && !Array.isArray(value);
const partOf = (value: unknown): Part => isPart(value) ? value : {};
export const only = (value: unknown, names: readonly string[]): value is Part => isPart(value) && Object.keys(value).every(name => names.includes(name));
export const listOf = (value: unknown, fits: (one: unknown) => boolean): boolean => Array.isArray(value) && value.every(fits);
export const wholeAtLeast = (value: unknown, min: number): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= min;
const thinks = (level: string | null): boolean => level !== null && level !== "off";

const WORDS_BESIDE_THINKING = 1_024, SHORTEST_THINKING = 512;
const thinkingOf = (how: Part) => {
  const { thinkingBudget } = partOf(how.thinkingConfig);
  return typeof thinkingBudget === "number" ? thinkingBudget : 0;
};
export const google: ProviderRoute = {
  provider: "google", name: "Google", api: "google-generative-ai", methods: ["api-key"], headers: [], query: "?alt=sse",
  address: model => `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent`,
  least: (_, level) => thinks(level) ? WORDS_BESIDE_THINKING + SHORTEST_THINKING : 1,
  read(body) {
    const { contents, tools = [], generationConfig: how } = body;
    const plain = only(body, ["contents", "systemInstruction", "tools", "toolConfig", "generationConfig"])
      && listOf(contents, one => isPart(one) && listOf(one.parts, part => isPart(part) && !("fileData" in part)))
      && listOf(tools, one => only(one, ["functionDeclarations"]));
    if (!plain || !only(how, ["maxOutputTokens", "thinkingConfig", "temperature"])) return null;
    const { maxOutputTokens: asked, thinkingConfig = {} } = how, budget = thinkingOf(how);
    if (!wholeAtLeast(asked, 1) || !isPart(thinkingConfig)) return null;
    return { asked, least: budget > 0 ? WORDS_BESIDE_THINKING + Math.min(budget, SHORTEST_THINKING) : 1 };
  },
  cut(body, longest) {
    const how = partOf(body.generationConfig), budget = thinkingOf(how);
    const thinking = budget > 0 && { thinkingConfig: { ...partOf(how.thinkingConfig), thinkingBudget: Math.min(budget, longest - WORDS_BESIDE_THINKING) } };
    return { ...body, generationConfig: { ...how, maxOutputTokens: longest, ...thinking } };
  },
};

const LEAST_BUDGET = 1_024;
const anthropicTool = (one: unknown): boolean => isPart(one) && (one.type === undefined || one.type === "custom");
const anthropicBlock = (part: unknown): boolean => {
  if (!isPart(part) || part.type === "document" || "file_id" in part || "url" in part) return false;
  if (isPart(part.source) && part.source.type !== "base64") return false;
  if (part.type === "tool_result" && Array.isArray(part.content) && !listOf(part.content, anthropicBlock)) return false;
  return part.type !== "tool_addition" || anthropicTool(part.tool);
};
export const anthropic: ProviderRoute = {
  provider: "anthropic", name: "Anthropic", api: "anthropic-messages", methods: ["api-key"], headers: ["anthropic-version", "anthropic-beta"], query: "?beta=true",
  address: () => "https://api.anthropic.com/v1/messages",
  least: ({ reasoning, supportedThinkingLevels }, level) => thinks(level) && reasoning && !supportedThinkingLevels.includes("max") ? LEAST_BUDGET + 1 : 1,
  read(body, id) {
    const { model, messages, max_tokens: asked, stream, tools = [], thinking = {} } = body;
    const plain = only(body, ["model", "messages", "max_tokens", "stream", "system", "tools", "tool_choice", "thinking", "output_config", "temperature"])
      && model === id && stream === true
      && listOf(messages, one => isPart(one) && (typeof one.content === "string" || listOf(one.content, anthropicBlock)))
      && listOf(tools, anthropicTool);
    if (!plain || !wholeAtLeast(asked, 1) || !isPart(thinking)) return null;
    if (thinking.type !== "enabled") return { asked, least: 1 };
    return wholeAtLeast(thinking.budget_tokens, LEAST_BUDGET) && thinking.budget_tokens < asked ? { asked, least: LEAST_BUDGET + 1 } : null;
  },
  cut(body, longest) {
    const thinking = partOf(body.thinking), budget = wholeAtLeast(thinking.budget_tokens, 0) ? thinking.budget_tokens : 0;
    const shorter = thinking.type === "enabled" && { thinking: { ...thinking, budget_tokens: Math.max(LEAST_BUDGET, Math.min(budget, longest - LEAST_BUDGET)) } };
    return { ...body, max_tokens: longest, ...shorter };
  },
};

const LEAST_OPENAI = 16;
const openaiTool = (one: unknown): boolean => isPart(one) && (one.type === "function" || one.type === "custom");
const openaiPart = (part: unknown): boolean => isPart(part) && part.type !== "input_file" && !("file_id" in part) && !("file_url" in part)
  && (!("image_url" in part) || typeof part.image_url === "string" && part.image_url.startsWith("data:"));
const openaiItem = (one: unknown): boolean => isPart(one)
  && (one.type !== "additional_tools" && one.type !== "tool_search_output" || listOf(one.tools, openaiTool))
  && [one.content, one.output].every(parts => !Array.isArray(parts) || listOf(parts, openaiPart));
export const openai: ProviderRoute = {
  provider: "openai", name: "OpenAI", api: "openai-responses", methods: ["api-key"], headers: [], query: "",
  address: () => "https://api.openai.com/v1/responses",
  least: () => LEAST_OPENAI,
  read(body, id) {
    const { model, input, stream, store, max_output_tokens: asked, tools = [] } = body;
    const plain = only(body, ["model", "input", "stream", "store", "max_output_tokens", "tools", "tool_choice", "reasoning", "include", "temperature"])
      && model === id && stream === true && store === false && listOf(tools, openaiTool) && listOf(input, openaiItem);
    return plain && wholeAtLeast(asked, LEAST_OPENAI) ? { asked, least: LEAST_OPENAI } : null;
  },
  cut: (body, longest) => ({ ...body, max_output_tokens: longest }),
};

const imageData = (value: unknown): boolean => typeof value === "string" && value.startsWith("data:image/");
const inline = (part: unknown, pictures: boolean): boolean => isPart(part) && (
  part.type === "text" && typeof part.text === "string" ||
  pictures && part.type === "image_url" && imageData(isPart(part.image_url) ? part.image_url.url : part.image_url)
);

export function chatMessages({ messages, tools = [] }: Part, pictures: boolean): boolean {
  return listOf(tools, one => isPart(one) && one.type === "function")
    && listOf(messages, one => isPart(one) && (one.content === undefined || one.content === null || typeof one.content === "string"
      || listOf(one.content, part => inline(part, pictures))));
}

function chat(provider: string, name: string, base: string, cap: "max_tokens" | "max_completion_tokens", api: WorkerModelApi = "openai-completions"): ProviderRoute {
  const router = provider === "openrouter";
  const fields = ["model", "messages", "stream", "stream_options", cap, "tools", "tool_choice", "temperature", "store",
    "reasoning_effort", "thinking", "reasoning", "prompt_mode", ...(router ? ["provider"] : [])];
  return {
    provider, name, api, methods: ["api-key"], headers: [], query: "",
    address: () => base + "/chat/completions",
    least: () => 1,
    read(body, id) {
      const asked = body[cap], { stream_options: stream = {}, store = false, reasoning = {}, thinking = {} } = body;
      if (router && !(only(body.provider, ["allow_fallbacks", "require_parameters"])
        && body.provider.allow_fallbacks === false && body.provider.require_parameters === true)) return null;
      const plain = only(body, fields) && body.model === id && body.stream === true && store === false
        && only(stream, ["include_usage"]) && only(reasoning, ["effort"]) && only(thinking, ["type"]) && chatMessages(body, true);
      return plain && wholeAtLeast(asked, 1) ? { asked, least: 1 } : null;
    },
    cut: (body, longest) => ({ ...body, [cap]: longest }),
  };
}

export const deepseek = chat("deepseek", "DeepSeek", "https://api.deepseek.com", "max_tokens");
export const moonshotai = chat("moonshotai", "Kimi (Moonshot AI)", "https://api.moonshot.ai/v1", "max_tokens");
export const minimax: ProviderRoute = {
  ...anthropic, provider: "minimax", name: "MiniMax", address: () => "https://api.minimax.io/anthropic/v1/messages",
};
export const xai: ProviderRoute = { ...openai, provider: "xai", name: "xAI", address: () => "https://api.x.ai/v1/responses" };
export const routerModels = ["deepseek/deepseek-v4-pro", "google/gemini-4-neon", "mistralai/mistral-large-2512", "moonshotai/kimi-k2.6", "openai/gpt-5.4"] as const;
export const openrouter = chat("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", "max_completion_tokens");
export const groq = chat("groq", "Groq", "https://api.groq.com/openai/v1", "max_completion_tokens");
export const mistral = chat("mistral", "Mistral AI", "https://api.mistral.ai/v1", "max_tokens", "mistral-conversations");

export const routes: readonly ProviderRoute[] = [anthropic, google, openai, deepseek, moonshotai, minimax, xai, openrouter, groq, mistral];

export const DEFAULT_MAX_REQUEST_BYTES = 20_971_520;
export const mostBytes = ({ inputLimits }: { readonly inputLimits?: { readonly maxRequestBytes?: number | undefined } | undefined }): number => inputLimits?.maxRequestBytes ?? DEFAULT_MAX_REQUEST_BYTES;

export interface Outgoing extends Asked { within(longest: number): string }

/** The request in a text, if it is one that may leave for this model. */
export function outgoing(route: ProviderRoute<ModelApi>, text: string, model: string): Outgoing | null {
  let body: unknown;
  try { body = JSON.parse(text); }
  catch { return null; }
  const found = isPart(body) && route.read(body, model);
  return found ? { ...found, within: longest => JSON.stringify(route.cut(body as Part, longest)) } : null;
}
