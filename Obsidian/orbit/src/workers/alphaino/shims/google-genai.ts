import { cleanHeaders, iterateSseJson, jsonPost, type HeaderSource } from "./http.ts";

function enumValues<Key extends string>(...keys: Key[]) {
  return Object.fromEntries(keys.map(key => [key, key])) as { readonly [K in Key]: K };
}

export const FinishReason = enumValues(
  "FINISH_REASON_UNSPECIFIED", "STOP", "MAX_TOKENS", "CONTINUATION", "SAFETY", "RECITATION", "LANGUAGE",
  "OTHER", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "MALFORMED_FUNCTION_CALL", "IMAGE_SAFETY",
  "UNEXPECTED_TOOL_CALL", "TOO_MANY_TOOL_CALLS", "NO_IMAGE", "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION",
  "IMAGE_OTHER", "MISSING_THOUGHT_SIGNATURE", "MALFORMED_RESPONSE", "ESCALATION", "PUP_LIMITED_DISABLED",
  "MODEL_ARMOR",
);

export const FunctionCallingConfigMode = enumValues(
  "MODE_UNSPECIFIED", "AUTO", "ANY", "NONE", "VALIDATED",
);

export const ThinkingLevel = enumValues(
  "THINKING_LEVEL_UNSPECIFIED", "MINIMAL", "LOW", "MEDIUM", "HIGH", "XHIGH",
);

interface GoogleClientOptions {
  readonly apiKey?: string;
  readonly httpOptions?: {
    readonly baseUrl?: string;
    readonly headers?: HeaderSource;
    readonly fetch?: typeof globalThis.fetch;
  };
}

interface GenerateContentParams {
  readonly model: string;
  readonly contents: unknown;
  readonly config?: {
    readonly temperature?: number;
    readonly maxOutputTokens?: number;
    readonly thinkingConfig?: unknown;
    readonly systemInstruction?: unknown;
    readonly tools?: unknown;
    readonly toolConfig?: unknown;
    readonly abortSignal?: AbortSignal;
    readonly httpOptions?: { readonly headers?: HeaderSource };
  };
}

export class GoogleGenAI {
  readonly models: {
    generateContentStream(params: GenerateContentParams): Promise<AsyncGenerator<unknown>>;
  };

  constructor(options: GoogleClientOptions = {}) {
    if (!options.apiKey) throw new Error("An API Key must be set");
    const apiKey = options.apiKey;
    const baseUrl = (options.httpOptions?.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
    const baseHeaders = options.httpOptions?.headers;
    const post = jsonPost(options.httpOptions?.fetch);

    this.models = {
      async generateContentStream(params: GenerateContentParams) {
        const config = params.config;
        const generationConfig: Record<string, unknown> = {};
        if (config?.temperature !== undefined) generationConfig.temperature = config.temperature;
        if (config?.maxOutputTokens !== undefined) generationConfig.maxOutputTokens = config.maxOutputTokens;
        if (config?.thinkingConfig !== undefined) generationConfig.thinkingConfig = config.thinkingConfig;

        const body: Record<string, unknown> = { contents: params.contents };
        if (config?.systemInstruction !== undefined) {
          body.systemInstruction = typeof config.systemInstruction === "string"
            ? { parts: [{ text: config.systemInstruction }], role: "user" }
            : config.systemInstruction;
        }
        if (config?.tools !== undefined) body.tools = config.tools;
        if (config?.toolConfig !== undefined) body.toolConfig = config.toolConfig;
        if (Object.keys(generationConfig).length > 0) body.generationConfig = generationConfig;

        const url = baseUrl + "/models/" + encodeURIComponent(params.model) + ":streamGenerateContent?alt=sse";
        const headers = cleanHeaders(
          { "content-type": "application/json", "x-goog-api-key": apiKey },
          baseHeaders,
          config?.httpOptions?.headers,
        );
        const response = await post(url, headers, body, config?.abortSignal);
        if (!response.body) throw new Error("Empty Google stream response");
        return iterateSseJson(response.body, config?.abortSignal);
      },
    };
  }
}
