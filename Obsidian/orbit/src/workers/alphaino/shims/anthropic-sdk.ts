import { cleanHeaders, parseJsonSafe, ProviderHttpError, requireFetch, type HeaderSource } from "./http.ts";

class APIError extends ProviderHttpError {
  readonly type: string | undefined;
  readonly details: unknown;

  constructor(status: number, headers: Headers, body: string, parsed?: unknown) {
    super(status, headers, body, parsed);
    const err = this.error && typeof this.error === "object" ? this.error as Record<string, unknown> : undefined;
    this.type = typeof err?.type === "string" ? err.type : undefined;
    this.details = err?.details;
  }
}

interface AnthropicOptions {
  readonly apiKey?: string | null;
  readonly authToken?: string | null;
  readonly baseURL?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly defaultHeaders?: HeaderSource;
}

interface RequestOptions {
  readonly signal?: AbortSignal;
  readonly headers?: HeaderSource;
}

export default class Anthropic {
  static readonly APIError = APIError;

  private readonly opts: AnthropicOptions;
  readonly beta: {
    readonly messages: {
      create(params: Record<string, unknown>, options?: RequestOptions): { asResponse(): Promise<Response> };
    };
  };

  constructor(options: AnthropicOptions = {}) {
    this.opts = options;
    const baseURL = (options.baseURL ?? "https://api.anthropic.com").replace(/\/+$/, "");
    const fetchFn = requireFetch(options.fetch);

    this.beta = {
      messages: {
        create(params: Record<string, unknown>, requestOptions?: RequestOptions) {
          const { betas, user_profile_id, workspace_id, ...body } = params;
          const betaList = Array.isArray(betas) ? betas.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
          const authHeader: Record<string, string> = options.authToken
            ? { authorization: "Bearer " + options.authToken }
            : options.apiKey
              ? { "x-api-key": options.apiKey }
              : {};
          const headers = cleanHeaders(
            { "content-type": "application/json", accept: "application/json", "anthropic-version": "2023-06-01" },
            authHeader,
            options.defaultHeaders,
            {
              ...(betaList.length > 0 ? { "anthropic-beta": betaList.join(",") } : {}),
              ...(typeof user_profile_id === "string" ? { "anthropic-user-profile-id": user_profile_id } : {}),
              ...(typeof workspace_id === "string" ? { "anthropic-workspace-id": workspace_id } : {}),
            },
            requestOptions?.headers,
          );
          return {
            async asResponse(): Promise<Response> {
              const response = await fetchFn(baseURL + "/v1/messages?beta=true", {
                method: "POST",
                headers,
                body: JSON.stringify(body),
                ...(requestOptions?.signal ? { signal: requestOptions.signal } : {}),
              });
              if (!response.ok) {
                const text = await response.text().catch(() => "");
                throw new APIError(response.status, response.headers, text, parseJsonSafe(text));
              }
              return response;
            },
          };
        },
      },
    };
  }

  withOptions(overrides: AnthropicOptions): Anthropic {
    return new Anthropic({
      ...this.opts,
      ...overrides,
      defaultHeaders: cleanHeaders(this.opts.defaultHeaders, overrides.defaultHeaders),
    });
  }
}
