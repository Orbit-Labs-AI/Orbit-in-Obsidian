import { cleanHeaders, iterateSseJson, parseJsonSafe, ProviderHttpError, requireFetch, type HeaderSource } from "./http.ts";

interface OpenAIOptions {
  readonly apiKey?: string;
  readonly baseURL?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly defaultHeaders?: HeaderSource;
}

interface RequestOptions {
  readonly signal?: AbortSignal;
  readonly headers?: HeaderSource;
}

export default class OpenAI {
  readonly responses: {
    create(params: Record<string, unknown>, options?: RequestOptions): {
      withResponse(): Promise<{ data: AsyncGenerator<unknown>; response: Response }>;
    };
  };

  constructor(options: OpenAIOptions = {}) {
    const baseURL = (options.baseURL ?? "https://api.openai.com/v1").replace(/\/+$/, "");
    const fetchFn = requireFetch(options.fetch);

    this.responses = {
      create(params: Record<string, unknown>, requestOptions?: RequestOptions) {
        const headers = cleanHeaders(
          {
            "content-type": "application/json",
            accept: "text/event-stream",
            ...(options.apiKey ? { authorization: "Bearer " + options.apiKey } : {}),
          },
          options.defaultHeaders,
          requestOptions?.headers,
        );
        return {
          async withResponse() {
            const response = await fetchFn(baseURL + "/responses", {
              method: "POST",
              headers,
              body: JSON.stringify(params),
              ...(requestOptions?.signal ? { signal: requestOptions.signal } : {}),
            });
            if (!response.ok) {
              const text = await response.text().catch(() => "");
              throw new ProviderHttpError(response.status, response.headers, text, parseJsonSafe(text));
            }
            if (!response.body) throw new Error("Empty OpenAI stream response");
            return { data: iterateSseJson(response.body, requestOptions?.signal), response };
          },
        };
      },
    };
  }
}
