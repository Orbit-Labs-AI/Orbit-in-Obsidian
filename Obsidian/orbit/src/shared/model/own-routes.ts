import type { SearchModelApi } from "../../contracts/door.ts";
import { isPart, listOf, only, wholeAtLeast, type Part, type ProviderRoute } from "./routes.ts";

/** In the worker this stands in place of the address, which it never learns. */
export const UNTOLD = "https://own-server.invalid/v1";
const OWN = "own";

const isText = (one: unknown): one is string => typeof one === "string";
const someTexts = (value: unknown): boolean => listOf(value, isText) && (value as readonly string[]).length > 0;
const chatPart = (part: unknown): boolean => isPart(part) && part.type === "text" && isText(part.text);

/** A server of a person's own, in the format that Ollama, LM Studio, vLLM and llama.cpp share. */
export const ownRoute = (address: string = UNTOLD): ProviderRoute => ({
  provider: OWN, name: "", api: "openai-completions", methods: ["api-key", "none"], headers: [], query: "",
  address: () => `${address}/chat/completions`,
  least: () => 1,
  read(body, id) {
    const { model, messages, stream, max_tokens: asked, tools = [] } = body;
    const plain = only(body, ["model", "messages", "stream", "stream_options", "max_tokens", "tools", "tool_choice", "temperature"])
      && model === id && stream === true && listOf(tools, one => isPart(one) && one.type === "function")
      && listOf(messages, one => isPart(one) && (one.content === undefined || one.content === null || isText(one.content) || listOf(one.content, chatPart)));
    return plain && wholeAtLeast(asked, 1) ? { asked, least: 1 } : null;
  },
  cut: (body, longest) => ({ ...body, max_tokens: longest }),
});

/** What search asks a model writes no text, so nothing of an answer's allowance is taken. */
const asking = (api: SearchModelApi, path: string, fits: (body: Part) => boolean) => (address: string): ProviderRoute<SearchModelApi> => ({
  provider: OWN, name: "", api, whole: true, methods: ["api-key", "none"], headers: [], query: "",
  address: () => address + path, least: () => 0,
  read: (body, id) => body.model === id && fits(body) ? { asked: 0, least: 0 } : null,
  cut: body => body,
});
export const searchRoutes = {
  "openai-embeddings": asking("openai-embeddings", "/embeddings", body => only(body, ["model", "input", "encoding_format"]) && someTexts(body.input)),
  rerank: asking("rerank", "/rerank", body => only(body, ["model", "query", "documents"]) && isText(body.query) && someTexts(body.documents)),
  "typesafe-system-one": asking("typesafe-system-one", "/systemone", body => only(body, ["model", "state", "questions"])
    && only(body.state, ["search", "finds"]) && isText(body.state.search) && someTexts(body.state.finds) && isPart(body.questions)),
} as const satisfies Readonly<Record<SearchModelApi, (address: string) => ProviderRoute<SearchModelApi>>>;
