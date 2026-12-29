import { cleanHeaders, iterateSseJson, parseJsonSafe, ProviderHttpError, requireFetch, type HeaderSource } from "./http.ts";

export const FinishReason = {
  FINISH_REASON_UNSPECIFIED: "FINISH_REASON_UNSPECIFIED",
  STOP: "STOP",
  MAX_TOKENS: "MAX_TOKENS",
  CONTINUATION: "CONTINUATION",
  SAFETY: "SAFETY",
  RECITATION: "RECITATION",
  LANGUAGE: "LANGUAGE",
  OTHER: "OTHER",
  BLOCKLIST: "BLOCKLIST",
  PROHIBITED_CONTENT: "PROHIBITED_CONTENT",
  SPII: "SPII",
  MALFORMED_FUNCTION_CALL: "MALFORMED_FUNCTION_CALL",
  IMAGE_SAFETY: "IMAGE_SAFETY",
  UNEXPECTED_TOOL_CALL: "UNEXPECTED_TOOL_CALL",
  TOO_MANY_TOOL_CALLS: "TOO_MANY_TOOL_CALLS",
  NO_IMAGE: "NO_IMAGE",
  IMAGE_PROHIBITED_CONTENT: "IMAGE_PROHIBITED_CONTENT",
  IMAGE_RECITATION: "IMAGE_RECITATION",
  IMAGE_OTHER: "IMAGE_OTHER",
  MISSING_THOUGHT_SIGNATURE: "MISSING_THOUGHT_SIGNATURE",
  MALFORMED_RESPONSE: "MALFORMED_RESPONSE",
  ESCALATION: "ESCALATION",
  PUP_LIMITED_DISABLED: "PUP_LIMITED_DISABLED",
  MODEL_ARMOR: "MODEL_ARMOR",
} as const;

export const FunctionCallingConfigMode = {
  MODE_UNSPECIFIED: "MODE_UNSPECIFIED",
  AUTO: "AUTO",
  ANY: "ANY",
  NONE: "NONE",
  VALIDATED: "VALIDATED",
} as const;

export const ThinkingLevel = {
  THINKING_LEVEL_UNSPECIFIED: "THINKING_LEVEL_UNSPECIFIED",
  MINIMAL: "MINIMAL",
  LOW: "LOW",
  MEDIUM: "MEDIUM",
  HIGH: "HIGH",
  XHIGH: "XHIGH",
} as const;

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
    const fetchFn = requireFetch(options.httpOptions?.fetch);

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
        const response = await fetchFn(url, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          ...(config?.abortSignal ? { signal: config.abortSignal } : {}),
        });
        if (!response.ok) {
          const text = await response.text().catch(() => "");
          throw new ProviderHttpError(response.status, response.headers, text, parseJsonSafe(text));
        }
        if (!response.body) throw new Error("Empty Google stream response");
        return iterateSseJson(response.body, config?.abortSignal);
      },
    };
  }
}
