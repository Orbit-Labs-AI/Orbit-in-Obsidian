import { SseDecoder } from "@earendil-works/pi-ai/utils/sse";

export type HeaderSource = Readonly<Record<string, string | null | undefined>> | Headers | undefined;

const BLOCKED_TELEMETRY = new Set(["user-agent", "x-goog-api-client"]);

export function cleanHeaders(...sources: HeaderSource[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const source of sources) {
    if (!source) continue;
    const entries: Iterable<[string, string | null | undefined]> = source instanceof Headers ? source.entries() : Object.entries(source);
    for (const [rawKey, value] of entries) {
      const key = rawKey.toLowerCase();
      if (BLOCKED_TELEMETRY.has(key) || key.startsWith("x-stainless-")) continue;
      if (value === null || value === undefined) delete out[key];
      else out[key] = String(value);
    }
  }
  return out;
}

export function requireFetch(fn: typeof globalThis.fetch | undefined): typeof globalThis.fetch {
  if (typeof fn !== "function") throw new Error("Explicit fetch is required in worker");
  return fn;
}

export function parseJsonSafe(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export async function* iterateSseJson(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const sse = new SseDecoder();
  try {
    for (;;) {
      if (signal?.aborted) throw new Error("Request was aborted");
      const { value, done } = await reader.read();
      if (done) break;
      for (const event of sse.push(value)) {
        const data = event.data.trim();
        if (!data || data === "[DONE]") continue;
        yield JSON.parse(data);
      }
    }
    for (const event of sse.end()) {
      const data = event.data.trim();
      if (!data || data === "[DONE]") continue;
      yield JSON.parse(data);
    }
  } finally {
    reader.releaseLock();
  }
}

export class ProviderHttpError extends Error {
  readonly status: number;
  readonly headers: Headers;
  readonly error: unknown;
  readonly body: string;

  constructor(status: number, headers: Headers, body: string, parsed?: unknown) {
    const errObj = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? ("error" in parsed && parsed.error && typeof parsed.error === "object" ? parsed.error : parsed)
      : undefined;
    const detail = errObj && typeof errObj === "object" && "message" in errObj && typeof errObj.message === "string"
      ? errObj.message
      : body.trim() || status + " status code";
    super(status + " " + detail);
    this.status = status;
    this.headers = headers;
    this.error = errObj ?? parsed;
    this.body = body;
  }
}
