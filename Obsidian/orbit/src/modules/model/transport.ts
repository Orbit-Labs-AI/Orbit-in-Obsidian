import type { ModelApi, WorkerStreamReply } from "../../contracts/door.ts";
import { STREAM_WINDOW_BYTES } from "../../shared/model/exchange.ts";
import { GOOGLE_ANSWER_ROOM, GOOGLE_LEAST_THINKING } from "./capabilities.ts";

type Part = Readonly<Record<string, unknown>>;
export interface Outgoing { readonly asked: number; readonly least: number; within(longest: number): string }
export interface Format {
  readonly query: string;
  readonly headers: readonly string[];
  /** One whole answer in JSON, not a stream of events. */
  readonly whole?: true;
  read(body: Part, modelId?: string): Outgoing | null;
}

const isPart = (value: unknown): value is Part => typeof value === "object" && value !== null && !Array.isArray(value);
const only = (value: unknown, names: readonly string[]): value is Part => isPart(value) && Object.keys(value).every(name => names.includes(name));
const listOf = (value: unknown, fits: (one: unknown) => boolean): boolean => Array.isArray(value) && value.every(fits);
const wholeAtLeast = (value: unknown, min: number): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= min;

const anthropicClientTool = (one: unknown): boolean => isPart(one) && (one.type === undefined || one.type === "custom");
const anthropicBlockSafe = (part: unknown): boolean => {
  if (!isPart(part) || part.type === "document" || "file_id" in part || "url" in part) return false;
  if (isPart(part.source) && part.source.type !== "base64") return false;
  if (part.type === "tool_result" && Array.isArray(part.content) && !listOf(part.content, anthropicBlockSafe)) return false;
  if (part.type === "tool_addition" && !anthropicClientTool(part.tool)) return false;
  return true;
};

const openaiClientTool = (one: unknown): boolean => isPart(one) && (one.type === "function" || one.type === "custom");
const openaiPartSafe = (part: unknown): boolean => {
  if (!isPart(part) || part.type === "input_file" || "file_id" in part || "file_url" in part) return false;
  if ("image_url" in part && (typeof part.image_url !== "string" || !part.image_url.startsWith("data:"))) return false;
  return true;
};

const functionTool = (one: unknown): boolean => isPart(one) && one.type === "function";
const chatPartSafe = (part: unknown): boolean => {
  if (!isPart(part)) return false;
  if (part.type === "text") return typeof part.text === "string";
  return part.type === "image_url" && isPart(part.image_url) && typeof part.image_url.url === "string" && part.image_url.url.startsWith("data:");
};
const isText = (one: unknown): one is string => typeof one === "string";
const someTexts = (value: unknown): boolean => Array.isArray(value) && value.length > 0 && value.every(isText);
/** It writes no text, so nothing of an answer's allowance is taken. */
const silent = (body: Part): Outgoing => ({ asked: 0, least: 0, within: () => JSON.stringify(body) });

export const formats: Readonly<Partial<Record<ModelApi, Format>>> = {
  "openai-completions": {
    query: "",
    headers: [],
    read(body, modelId) {
      const { model, messages, stream, max_tokens: asked, tools = [] } = body;
      const plain = only(body, ["model", "messages", "stream", "stream_options", "max_tokens", "tools", "tool_choice", "temperature"])
        && isText(model) && model.length > 0 && (modelId === undefined || model === modelId)
        && stream === true
        && listOf(tools, functionTool)
        && listOf(messages, one => isPart(one) && (one.content === undefined || one.content === null || isText(one.content) || listOf(one.content, chatPartSafe)));
      return plain && wholeAtLeast(asked, 1) ? { asked, least: 1, within: longest => JSON.stringify({ ...body, max_tokens: longest }) } : null;
    },
  },
  "openai-embeddings": {
    query: "", headers: [], whole: true,
    read: (body, modelId) => only(body, ["model", "input", "encoding_format"]) && isText(body.model) && (modelId === undefined || body.model === modelId) && someTexts(body.input) ? silent(body) : null,
  },
  rerank: {
    query: "", headers: [], whole: true,
    read: (body, modelId) => only(body, ["model", "query", "documents"]) && isText(body.model) && (modelId === undefined || body.model === modelId) && isText(body.query) && someTexts(body.documents) ? silent(body) : null,
  },
  "typesafe-system-one": {
    query: "", headers: [], whole: true,
    read: (body, modelId) => only(body, ["model", "state", "questions"]) && isText(body.model) && (modelId === undefined || body.model === modelId)
      && only(body.state, ["search", "finds"]) && isText(body.state.search) && someTexts(body.state.finds) && isPart(body.questions) ? silent(body) : null,
  },
  "google-generative-ai": {
    query: "?alt=sse",
    headers: [],
    read(body) {
      const { contents, tools = [], generationConfig: how } = body;
      const plain = only(body, ["contents", "systemInstruction", "tools", "toolConfig", "generationConfig"])
        && listOf(contents, one => isPart(one) && listOf(one.parts, part => isPart(part) && !("fileData" in part)))
        && listOf(tools, one => only(one, ["functionDeclarations"]));
      if (!plain || !only(how, ["maxOutputTokens", "thinkingConfig", "temperature"])) return null;
      const { maxOutputTokens: asked, thinkingConfig: thinking = {} } = how;
      if (!wholeAtLeast(asked, 1) || !isPart(thinking)) return null;
      const budget = typeof thinking.thinkingBudget === "number" ? thinking.thinkingBudget : 0;
      if (budget <= 0) return { asked, least: 1, within: longest => JSON.stringify({ ...body, generationConfig: { ...how, maxOutputTokens: longest } }) };
      return {
        asked, least: GOOGLE_ANSWER_ROOM + Math.min(budget, GOOGLE_LEAST_THINKING),
        within: longest => JSON.stringify({ ...body, generationConfig: {
          ...how, maxOutputTokens: longest, thinkingConfig: { ...thinking, thinkingBudget: Math.min(budget, longest - GOOGLE_ANSWER_ROOM) },
        } }),
      };
    },
  },
  "anthropic-messages": {
    query: "?beta=true",
    headers: ["anthropic-version", "anthropic-beta"],
    read(body, modelId) {
      const { model, messages, max_tokens: asked, stream, tools = [], thinking } = body;
      const plain = only(body, ["model", "messages", "max_tokens", "stream", "system", "tools", "tool_choice", "thinking", "output_config", "temperature"])
        && typeof model === "string" && model.length > 0 && (modelId === undefined || model === modelId)
        && stream === true
        && listOf(messages, one => isPart(one) && (typeof one.content === "string" || listOf(one.content, anthropicBlockSafe)))
        && listOf(tools, anthropicClientTool);
      if (!plain || !wholeAtLeast(asked, 1)) return null;
      if (thinking !== undefined && !isPart(thinking)) return null;
      if (isPart(thinking) && thinking.type === "enabled") {
        const budget = thinking.budget_tokens;
        if (!wholeAtLeast(budget, 1024) || asked < 1025 || budget >= asked) return null;
        return {
          asked,
          least: 1025,
          within: longest => JSON.stringify({
            ...body,
            max_tokens: longest,
            thinking: { ...thinking, budget_tokens: Math.max(1024, Math.min(budget, Math.max(1024, longest - 1024))) },
          }),
        };
      }
      return { asked, least: 1, within: longest => JSON.stringify({ ...body, max_tokens: longest }) };
    },
  },
  "openai-responses": {
    query: "",
    headers: [],
    read(body, modelId) {
      const { model, input, stream, store, max_output_tokens: asked, tools = [] } = body;
      const plain = only(body, ["model", "input", "stream", "store", "max_output_tokens", "tools", "tool_choice", "reasoning", "include", "temperature"])
        && typeof model === "string" && model.length > 0 && (modelId === undefined || model === modelId)
        && stream === true && store === false
        && listOf(tools, openaiClientTool)
        && listOf(input, one => {
          if (!isPart(one)) return false;
          if ((one.type === "additional_tools" || one.type === "tool_search_output") && !listOf(one.tools, openaiClientTool)) return false;
          if (Array.isArray(one.content) && !listOf(one.content, openaiPartSafe)) return false;
          if (Array.isArray(one.output) && !listOf(one.output, openaiPartSafe)) return false;
          return true;
        });
      if (!plain || !wholeAtLeast(asked, 16)) return null;
      return { asked, least: 16, within: longest => JSON.stringify({ ...body, max_output_tokens: longest }) };
    },
  },
};

export function outgoing(format: Format, body: string, modelId?: string): Outgoing | null {
  try {
    const read: unknown = JSON.parse(body);
    return isPart(read) ? format.read(read, modelId) : null;
  } catch { return null; }
}

export class Flow {
  readonly stop = new AbortController();
  silent = false;
  whole = false;
  #unread = 0;
  #go: (() => void) | undefined;

  read(bytes: number): void {
    this.#unread = Math.max(0, this.#unread - bytes);
    this.#go?.();
  }

  async carry(exchangeId: string, out: AsyncIterable<Uint8Array>, reply: (message: WorkerStreamReply) => void, signal: AbortSignal): Promise<void> {
    const over = AbortSignal.any([signal]);
    over.onabort = () => this.#go?.();
    try {
      for await (const piece of out) for (let at = 0; at < piece.byteLength; at += STREAM_WINDOW_BYTES) {
        const bytes = piece.slice(at, at + STREAM_WINDOW_BYTES);
        while (this.#unread + bytes.byteLength > STREAM_WINDOW_BYTES && !signal.aborted) await new Promise<void>(go => { this.#go = go; });
        signal.throwIfAborted();
        this.#unread += bytes.byteLength;
        reply({ kind: "bytes", exchangeId, bytes });
      }
    } finally { over.onabort = null; }
    signal.throwIfAborted();
    this.whole = true;
    reply({ kind: "end", exchangeId });
  }
}
