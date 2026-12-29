import type { Api, AssistantMessage, Context, Model, SimpleStreamOptions, ThinkingLevel, TranscriptContext } from "@earendil-works/pi-ai";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import { getSupportedThinkingLevels, isModelType } from "@earendil-works/pi-ai/models";
import { GOOGLE_MODELS } from "@earendil-works/pi-ai/providers/google.models";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import {
  DEFAULT_MAX_REQUEST_BYTES,
  STREAM_WINDOW_BYTES,
  SUPPORTED_WORKER_ROUTES,
  type ExchangeEvidence,
  type ExchangeUsage,
  type HostRefusalReason,
  type ModelRoute,
  type RouteFailureReason,
  type WorkerModelApi,
  type WorkerModelMethod,
  type WorkerRefusalReason,
  type WorkerStreamReply,
} from "../../shared/model/exchange.ts";
import type { Route, Send } from "./protocol.ts";

const utf8 = new TextEncoder();
const PLACEHOLDER_API_KEY = "orbit-host-injected";
const VALID_METHODS: ReadonlySet<string> = new Set<WorkerModelMethod>(["api-key", "plan", "none"]);

const ALLOWED_HEADERS: Readonly<Record<WorkerModelApi, readonly string[]>> = {
  "google-generative-ai": [],
  "anthropic-messages": ["anthropic-version", "anthropic-beta"],
  "openai-responses": [],
  "openai-completions": [],
};

type PiStreamSimple = (model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions) => ReturnType<ReturnType<typeof googleGenerativeAIApi>["streamSimple"]>;

interface RouteDriver {
  readonly provider: string;
  readonly api: WorkerModelApi;
  readonly methods: readonly WorkerModelMethod[];
  readonly models: Readonly<Record<string, Model<Api>>>;
  readonly expectedUrl: (model: Model<Api>) => string;
  readonly streamSimple: PiStreamSimple;
}

let googleApiInstance: ReturnType<typeof googleGenerativeAIApi> | undefined;

function getGoogleApi() {
  googleApiInstance ??= googleGenerativeAIApi();
  return googleApiInstance;
}

const DRIVERS: Readonly<Record<string, RouteDriver>> = {
  google: {
    provider: "google",
    api: "google-generative-ai",
    methods: SUPPORTED_WORKER_ROUTES[0]!.methods,
    models: GOOGLE_MODELS as Readonly<Record<string, Model<Api>>>,
    expectedUrl: model => `${model.baseUrl.replace(/\/+$/, "")}/models/${encodeURIComponent(model.id)}:streamGenerateContent?alt=sse`,
    streamSimple: (model, context, options) => getGoogleApi().streamSimple(model as Model<"google-generative-ai">, context, options),
  },
};

export interface ValidatedRoute {
  readonly ok: true;
  readonly route: ModelRoute;
  readonly provider: string;
  readonly modelId: string;
  readonly api: WorkerModelApi;
  readonly model: Model<Api>;
  readonly maxRequestBytes: number;
}

export type RouteValidation = ValidatedRoute | { readonly ok: false; readonly reason: WorkerRefusalReason };

function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isCleanToken(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim() && !/[\0\uD800-\uDFFF\s]/u.test(value);
}

export function resolveRouteModel(provider: string, modelId: string): Model<Api> | undefined {
  const driver = Object.hasOwn(DRIVERS, provider) ? DRIVERS[provider] : undefined;
  if (!driver || !Object.hasOwn(driver.models, modelId)) return undefined;
  const candidate = driver.models[modelId];
  if (!candidate || !isModelType(candidate, "chat") || candidate.api !== driver.api) return undefined;
  return candidate;
}

export function validateSubmitRoute(callModel: string, text: string, raw: unknown): RouteValidation {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "invalid" };
  const candidate = raw as Record<string, unknown>;
  const { handle, model, level, longest, method } = candidate;
  if (!isCleanToken(handle) || typeof model !== "string" || model !== callModel) {
    return { ok: false, reason: "invalid" };
  }
  const slash = model.indexOf("/");
  if (slash <= 0 || slash === model.length - 1) return { ok: false, reason: "invalid" };
  const provider = model.slice(0, slash);
  const modelId = model.slice(slash + 1);
  if (!isCleanToken(provider) || !isCleanToken(modelId)) return { ok: false, reason: "invalid" };

  if (typeof method !== "string" || !VALID_METHODS.has(method)) return { ok: false, reason: "invalid" };
  if (level !== null && (typeof level !== "string" || level.length === 0 || level !== level.trim())) {
    return { ok: false, reason: "invalid" };
  }
  if (typeof longest !== "number" || !Number.isSafeInteger(longest) || longest < 1) {
    return { ok: false, reason: "invalid" };
  }

  const driver = Object.hasOwn(DRIVERS, provider) ? DRIVERS[provider] : undefined;
  if (!driver) return { ok: false, reason: "unsupported-provider" };
  if (!Object.hasOwn(driver.models, modelId)) return { ok: false, reason: "unsupported-model" };
  const piModel = driver.models[modelId];
  if (!piModel || !isModelType(piModel, "chat")) return { ok: false, reason: "unsupported-model" };
  if (piModel.api !== driver.api) return { ok: false, reason: "unsupported-provider" };
  if (!driver.methods.includes(method as WorkerModelMethod)) return { ok: false, reason: "unsupported-method" };

  const supportedLevels = getSupportedThinkingLevels(piModel);
  if (supportedLevels.length > 0) {
    if (level === null || !(supportedLevels as readonly string[]).includes(level)) {
      return { ok: false, reason: "unsupported-level" };
    }
  } else if (level !== null) {
    return { ok: false, reason: "unsupported-level" };
  }

  if (longest > piModel.maxTokens) return { ok: false, reason: "invalid" };

  const maxRequestBytes = piModel.inputLimits?.maxRequestBytes ?? DEFAULT_MAX_REQUEST_BYTES;
  if (utf8.encode(text).byteLength > maxRequestBytes) return { ok: false, reason: "oversized" };

  return {
    ok: true,
    route: { handle, model, level, longest, method: method as WorkerModelMethod },
    provider,
    modelId,
    api: driver.api,
    model: piModel,
    maxRequestBytes,
  };
}

function isModelPriced(model: Model<Api>): boolean {
  const { cost } = model;
  if (cost.input > 0 || cost.output > 0 || cost.cacheRead > 0 || cost.cacheWrite > 0) return true;
  return (cost.tiers ?? []).some(tier => tier.input > 0 || tier.output > 0 || tier.cacheRead > 0 || tier.cacheWrite > 0);
}

function ceilMicrodollars(dollars: number): number | null {
  if (!Number.isFinite(dollars) || dollars < 0) return null;
  if (dollars === 0) return 0;
  const scaled = dollars * 1_000_000;
  if (!Number.isFinite(scaled) || scaled > Number.MAX_SAFE_INTEGER) return null;
  const nearest = Math.round(scaled);
  if (Math.abs(scaled - nearest) <= 1e-9 * Math.max(1, nearest)) return nearest;
  return Math.ceil(scaled);
}

export interface ReportedCounts {
  readonly input?: unknown;
  readonly read?: unknown;
  readonly reread?: unknown;
  readonly cacheWrite?: unknown;
  readonly written?: unknown;
  readonly answer?: unknown;
  readonly thinking?: unknown;
  readonly total?: unknown;
  readonly malformed?: boolean;
}

export function evaluateUsageCounts(
  counts: ReportedCounts | undefined,
  evidence: ExchangeEvidence,
  model: Model<Api>,
  reported: AssistantMessage["usage"],
): ExchangeUsage {
  if (!evidence.streamComplete) {
    return { status: "unknown", reason: evidence.stopReason === "aborted" ? "interrupted" : "failed" };
  }
  if (!counts) {
    return { status: "unknown", reason: "missing" };
  }
  if (counts.malformed) {
    return { status: "unknown", reason: "ambiguous" };
  }

  const {
    input,
    read: rawRead,
    reread: rawReread = 0,
    cacheWrite: rawCacheWrite = 0,
    written: rawWritten,
    answer: rawAnswer,
    thinking: rawThinking,
    total,
  } = counts;
  if ((input !== undefined && rawRead !== undefined) || (rawWritten !== undefined && rawAnswer !== undefined)) {
    return { status: "unknown", reason: "ambiguous" };
  }
  if (!isNonNegativeSafeInt(rawReread) || !isNonNegativeSafeInt(rawCacheWrite)) {
    return { status: "unknown", reason: "ambiguous" };
  }

  let read: number;
  if (input !== undefined) {
    if (!isNonNegativeSafeInt(input) || rawReread + rawCacheWrite > input) {
      return { status: "unknown", reason: "ambiguous" };
    }
    read = input - rawReread - rawCacheWrite;
  } else if (rawRead !== undefined) {
    if (!isNonNegativeSafeInt(rawRead)) {
      return { status: "unknown", reason: "ambiguous" };
    }
    read = rawRead;
  } else {
    return { status: "unknown", reason: "partial-output" };
  }

  const reread = rawReread;
  const cacheWrite = rawCacheWrite;
  const totalInput = read + reread + cacheWrite;
  if (!isNonNegativeSafeInt(read) || !isNonNegativeSafeInt(totalInput)) {
    return { status: "unknown", reason: "ambiguous" };
  }
  if (rawThinking !== undefined && !isNonNegativeSafeInt(rawThinking)) {
    return { status: "unknown", reason: "ambiguous" };
  }

  const hasAnswerOutput = evidence.producedText || evidence.producedToolCall || evidence.stopReason === "toolUse";
  const hasAnyOutput = hasAnswerOutput || evidence.producedThinking || evidence.stopReason === "length";

  let written: number;
  let thinking: number;
  if (rawWritten !== undefined) {
    if (!isNonNegativeSafeInt(rawWritten)) {
      return { status: "unknown", reason: "ambiguous" };
    }
    written = rawWritten;
    thinking = rawThinking ?? 0;
    if (thinking > written) {
      return { status: "unknown", reason: "ambiguous" };
    }
  } else {
    if (rawAnswer !== undefined && !isNonNegativeSafeInt(rawAnswer)) {
      return { status: "unknown", reason: "ambiguous" };
    }
    if (rawAnswer === undefined && rawThinking === undefined) {
      return { status: "unknown", reason: "partial-output" };
    }
    if ((hasAnswerOutput && rawAnswer === undefined) || (evidence.producedThinking && rawThinking === undefined)) {
      return { status: "unknown", reason: "partial-output" };
    }
    if ((hasAnswerOutput && rawAnswer === 0) || (evidence.producedThinking && rawThinking === 0)) {
      return { status: "unknown", reason: "zero-after-output" };
    }
    thinking = rawThinking ?? 0;
    written = (rawAnswer ?? 0) + thinking;
    if (!isNonNegativeSafeInt(written)) {
      return { status: "unknown", reason: "ambiguous" };
    }
  }

  if (totalInput === 0) {
    return { status: "unknown", reason: "missing" };
  }
  if (written === 0) {
    return { status: "unknown", reason: hasAnyOutput ? "zero-after-output" : "missing" };
  }
  if (total !== undefined && (!isNonNegativeSafeInt(total) || total !== totalInput + written)) {
    return { status: "unknown", reason: "ambiguous" };
  }
  if (
    reported.input !== read ||
    reported.cacheRead !== reread ||
    reported.cacheWrite !== cacheWrite ||
    reported.output !== written
  ) {
    return { status: "unknown", reason: "ambiguous" };
  }

  const costMicrodollars = isModelPriced(model) ? ceilMicrodollars(reported.cost.total) : null;
  if (isModelPriced(model) && costMicrodollars === null) {
    return { status: "unknown", reason: "ambiguous" };
  }

  return {
    status: "known",
    read,
    reread,
    cacheWrite,
    written,
    thinking,
    costMicrodollars,
  };
}

interface RawGoogleUsage {
  readonly promptTokenCount?: unknown;
  readonly cachedContentTokenCount?: unknown;
  readonly candidatesTokenCount?: unknown;
  readonly thoughtsTokenCount?: unknown;
  readonly totalTokenCount?: unknown;
}

export class UsageObserver {
  private sawUsage = false;
  private ambiguousRaw = false;
  private lastCounts: ReportedCounts | undefined;

  observe(api: WorkerModelApi, event: unknown): void {
    if (api !== "google-generative-ai" || !event || typeof event !== "object") return;
    const chunk = event as { usageMetadata?: unknown };
    if (chunk.usageMetadata === undefined) return;
    if (!chunk.usageMetadata || typeof chunk.usageMetadata !== "object" || Array.isArray(chunk.usageMetadata)) {
      this.sawUsage = true;
      this.ambiguousRaw = true;
      return;
    }
    this.sawUsage = true;
    const raw = chunk.usageMetadata as RawGoogleUsage;
    const counts: ReportedCounts = {
      input: raw.promptTokenCount,
      reread: raw.cachedContentTokenCount,
      answer: raw.candidatesTokenCount,
      thinking: raw.thoughtsTokenCount,
      total: raw.totalTokenCount,
    };
    this.lastCounts = counts;
    for (const field of [counts.input, counts.reread, counts.answer, counts.thinking, counts.total]) {
      if (field !== undefined && !isNonNegativeSafeInt(field)) {
        this.ambiguousRaw = true;
      }
    }
  }

  evaluate(api: WorkerModelApi, model: Model<Api>, message: AssistantMessage): {
    readonly usage: ExchangeUsage;
    readonly evidence: ExchangeEvidence;
  } {
    const producedText = message.content.some(block => block.type === "text" && block.text.length > 0);
    const producedThinking = message.content.some(block => block.type === "thinking" && block.thinking.length > 0);
    const producedToolCall = message.content.some(block => block.type === "toolCall");
    const stopReason: ExchangeEvidence["stopReason"] =
      message.stopReason === "stop" ||
      message.stopReason === "length" ||
      message.stopReason === "toolUse" ||
      message.stopReason === "aborted"
        ? message.stopReason
        : "error";
    const streamComplete = stopReason === "stop" || stopReason === "length" || stopReason === "toolUse";
    const evidence: ExchangeEvidence = {
      streamComplete,
      producedText,
      producedThinking,
      producedToolCall,
      stopReason,
    };

    if (!streamComplete) {
      return { usage: evaluateUsageCounts(undefined, evidence, model, message.usage), evidence };
    }
    if (api !== "google-generative-ai") {
      return { usage: { status: "unknown", reason: "ambiguous" }, evidence };
    }
    const counts = !this.sawUsage
      ? undefined
      : this.ambiguousRaw
        ? { ...(this.lastCounts ?? {}), malformed: true }
        : this.lastCounts;
    return {
      usage: evaluateUsageCounts(counts, evidence, model, message.usage),
      evidence,
    };
  }
}

export interface ActiveStreamBridge {
  readonly exchangeId: string;
  readonly callId: string;
  receive(reply: WorkerStreamReply): "ok" | "stale" | "invalid";
  fail(reason: RouteFailureReason): void;
  abort(): void;
}

export interface RoutedStreamCallbacks {
  readonly send: Send;
  readonly attach: (bridge: ActiveStreamBridge) => void;
  readonly detach: (exchangeId: string) => void;
  readonly onFailureReason: (reason: RouteFailureReason) => void;
  readonly isCancelling?: () => boolean;
}

export function createRoutedStream(
  call: Route & { readonly route: ModelRoute },
  exchangeId: string,
  context: Context,
  signal: AbortSignal | undefined,
  callbacks: RoutedStreamCallbacks,
) {
  const checked = validateSubmitRoute(call.model, "", call.route);
  if (!checked.ok) {
    throw new Error(`Invalid active route: ${checked.reason}`);
  }
  const driver = DRIVERS[checked.provider]!;
  const { model, route, api, maxRequestBytes } = checked;
  const observer = new UsageObserver();
  const controller = new AbortController();

  let dispatched = false;
  let abortedSent = false;
  let usedSent = false;
  let closedByHost = false;
  let streamState: "idle" | "awaiting-status" | "streaming" | "closed" = "idle";
  let statusResolve: ((response: Response) => void) | undefined;
  let statusReject: ((error: Error) => void) | undefined;
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  let pullWaiting = false;
  let hostEnded = false;
  let bufferedBytes = 0;
  const queuedChunks: Uint8Array[] = [];

  const emitAbortOnce = () => {
    if (!dispatched || closedByHost || abortedSent) return;
    abortedSent = true;
    callbacks.send({ kind: "abort", exchangeId });
  };

  const emitUsedOnce = (usage: ExchangeUsage, evidence: ExchangeEvidence) => {
    if (!dispatched || usedSent) return;
    usedSent = true;
    callbacks.send({ kind: "used", callId: call.callId, exchangeId, usage, evidence });
  };

  const terminateBridge = (error: Error, hostInitiated: boolean) => {
    const wasActive = streamState === "awaiting-status" || streamState === "streaming";
    streamState = "closed";
    if (hostInitiated) closedByHost = true;
    callbacks.detach(exchangeId);
    queuedChunks.length = 0;
    bufferedBytes = 0;
    pullWaiting = false;
    if (statusReject) {
      const reject = statusReject;
      statusResolve = undefined;
      statusReject = undefined;
      reject(error);
    }
    if (streamController) {
      const target = streamController;
      streamController = undefined;
      try {
        target.error(error);
      } catch {
      }
    }
    if (!hostInitiated && wasActive) emitAbortOnce();
    if (!controller.signal.aborted) controller.abort(error);
  };

  const drainOne = () => {
    if (!streamController || !pullWaiting) return;
    const nextChunk = queuedChunks.shift();
    if (nextChunk) {
      pullWaiting = false;
      bufferedBytes -= nextChunk.byteLength;
      streamController.enqueue(nextChunk);
      callbacks.send({ kind: "read", callId: call.callId, exchangeId, bytes: nextChunk.byteLength });
      return;
    }
    if (hostEnded) {
      pullWaiting = false;
      const target = streamController;
      streamController = undefined;
      target.close();
    }
  };

  const bridge: ActiveStreamBridge = {
    exchangeId,
    callId: call.callId,
    receive(reply) {
      if (streamState === "closed" || streamState === "idle") return "stale";
      switch (reply.kind) {
        case "no": {
          callbacks.onFailureReason(reply.reason);
          terminateBridge(new Error("Host refused exchange"), true);
          return "ok";
        }
        case "status": {
          if (streamState !== "awaiting-status" || !statusResolve) return "invalid";
          const contentType = reply.contentType ?? (reply.status >= 200 && reply.status < 300 ? "text/event-stream" : "application/json");
          const bodyStream = new ReadableStream<Uint8Array>({
            start(ctrl) {
              streamController = ctrl;
            },
            pull() {
              pullWaiting = true;
              drainOne();
            },
            cancel() {
              if (streamState !== "closed") {
                terminateBridge(new Error("Stream cancelled"), false);
              }
            },
          }, { highWaterMark: 0 });
          let response: Response;
          try {
            response = new Response(bodyStream, { status: reply.status, headers: { "content-type": contentType } });
          } catch {
            callbacks.onFailureReason("broken");
            terminateBridge(new Error("Invalid status response"), false);
            return "invalid";
          }
          streamState = "streaming";
          const resolve = statusResolve;
          statusResolve = undefined;
          statusReject = undefined;
          resolve(response);
          return "ok";
        }
        case "bytes": {
          if (streamState !== "streaming") return "invalid";
          if (reply.bytes.byteLength === 0) return "ok";
          if (bufferedBytes + reply.bytes.byteLength > STREAM_WINDOW_BYTES) {
            terminateBridge(new Error("Stream window exceeded"), false);
            return "invalid";
          }
          const copy = new Uint8Array(reply.bytes.byteLength);
          copy.set(reply.bytes);
          queuedChunks.push(copy);
          bufferedBytes += copy.byteLength;
          drainOne();
          return "ok";
        }
        case "end": {
          if (streamState !== "streaming") return "invalid";
          streamState = "closed";
          closedByHost = true;
          hostEnded = true;
          callbacks.detach(exchangeId);
          drainOne();
          return "ok";
        }
      }
    },
    fail(reason) {
      callbacks.onFailureReason(reason);
      terminateBridge(new Error("Invalid host reply"), false);
    },
    abort() {
      terminateBridge(new Error("Request aborted"), false);
    },
  };

  const onOuterAbort = () => {
    terminateBridge(new Error("Request aborted"), false);
  };
  if (signal) {
    if (signal.aborted) {
      controller.abort(new Error("Request aborted"));
    } else {
      signal.addEventListener("abort", onOuterAbort, { once: true });
    }
  }

  let fetchCalls = 0;
  const portFetch: typeof globalThis.fetch = async (input, init) => {
    if (controller.signal.aborted) throw new Error("Request aborted");
    if (++fetchCalls > 1) {
      callbacks.onFailureReason("unsupported-provider");
      throw new Error("Multiple requests in one exchange");
    }
    const request = new Request(input, init);
    if (request.method !== "POST") {
      callbacks.onFailureReason("unsupported-provider");
      throw new Error("Unsupported provider method");
    }
    if (request.url !== driver.expectedUrl(model)) {
      callbacks.onFailureReason("unsupported-provider");
      throw new Error("Unsupported provider path");
    }
    const body = await request.text();
    const bytes = utf8.encode(body).byteLength;
    if (bytes > maxRequestBytes) {
      callbacks.onFailureReason("oversized");
      throw new Error("Oversized request payload");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      callbacks.onFailureReason("unsupported-provider");
      throw new Error("Non-JSON request payload");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      callbacks.onFailureReason("unsupported-provider");
      throw new Error("Non-object request payload");
    }

    const headers: Record<string, string> = {};
    for (const name of ALLOWED_HEADERS[api]) {
      const value = request.headers.get(name);
      if (value !== null) headers[name] = value;
    }

    if (controller.signal.aborted || request.signal.aborted || callbacks.isCancelling?.()) throw new Error("Request aborted");

    return new Promise<Response>((resolve, reject) => {
      statusResolve = resolve;
      statusReject = reject;
      streamState = "awaiting-status";
      dispatched = true;
      callbacks.attach(bridge);
      request.signal.addEventListener("abort", () => {
        if (streamState !== "closed") terminateBridge(new Error("Request aborted"), false);
      }, { once: true });
      callbacks.send({
        kind: "send",
        callId: call.callId,
        exchangeId,
        handle: route.handle,
        model: route.model,
        api,
        body,
        headers,
        bytes,
      });
    });
  };

  const reasoning: ThinkingLevel | undefined =
    route.level !== null && route.level !== "off" ? (route.level as ThinkingLevel) : undefined;

  const piStream = driver.streamSimple(model, normalizeContext(context), {
    apiKey: PLACEHOLDER_API_KEY,
    signal: controller.signal,
    maxRetries: 0,
    maxTokens: Math.min(route.longest, model.maxTokens),
    fetch: portFetch,
    ...(reasoning !== undefined ? { reasoning } : {}),
    onProviderStreamEvent(event) {
      observer.observe(api, event);
    },
  });

  const cleanup = () => {
    signal?.removeEventListener("abort", onOuterAbort);
    callbacks.detach(exchangeId);
  };

  return {
    piStream,
    finish(message: AssistantMessage) {
      const evaluated = observer.evaluate(api, model, message);
      emitUsedOnce(evaluated.usage, evaluated.evidence);
      if (evaluated.usage.status === "unknown") {
        message.usage = {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        };
      }
      if (message.stopReason === "error" || message.stopReason === "aborted") {
        message.errorMessage = "Model request interrupted";
      }
      cleanup();
    },
    abort() {
      terminateBridge(new Error("Request aborted"), false);
      cleanup();
    },
  };
}
