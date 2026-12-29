import type { AssistantMessage, Context, ThinkingLevel } from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import type { ExchangeEvidence, ExchangeUsage, WorkerStreamReply } from "../../contracts/door.ts";
import { STREAM_WINDOW_BYTES, type RouteFailureReason } from "../../shared/model/exchange.ts";
import { outgoing } from "../../shared/model/routes.ts";
import type { Route, Send } from "./protocol.ts";
import { driverFor } from "./providers.ts";
import { validateSubmitRoute } from "./route.ts";
import { noUsage } from "./usage.ts";

const utf8 = new TextEncoder();
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether a reply fitted: "stale" is for something that is over, "invalid" for what makes no sense now. */
export type Received = "ok" | "stale" | "invalid";
export interface ActiveStreamBridge {
  receive(reply: WorkerStreamReply): Received;
  fail(reason: RouteFailureReason): void;
}

export interface RoutedStreamCallbacks {
  readonly send: Send;
  readonly attach: (bridge: ActiveStreamBridge) => void;
  readonly detach: () => void;
  readonly onFailureReason: (reason: RouteFailureReason) => void;
  readonly isCancelling: () => boolean;
}

/** The bytes of an answer on their way from the host to Pi. At most one window waits here, and the host hears of each piece that Pi takes. */
class HostBody {
  readonly stream: ReadableStream<Uint8Array>;
  readonly #taken: (bytes: number) => void;
  readonly #waiting: Uint8Array[] = [];
  #to: ReadableStreamDefaultController<Uint8Array> | undefined;
  #bytes = 0;
  #wanted = false;
  #whole = false;
  #drained: (() => void) | undefined;

  constructor(taken: (bytes: number) => void, cancelled: () => void | Promise<void>) {
    this.#taken = taken;
    this.stream = new ReadableStream<Uint8Array>({
      start: to => { this.#to = to; },
      pull: () => { this.#wanted = true; this.#pass(); },
      cancel: cancelled,
    }, { highWaterMark: 0 });
  }

  /** False if more would wait than one window. */
  add(bytes: Uint8Array): boolean {
    if (this.#bytes + bytes.byteLength > STREAM_WINDOW_BYTES) return false;
    if (this.#drained) {
      this.#taken(bytes.byteLength);
      return true;
    }
    this.#waiting.push(new Uint8Array(bytes));
    this.#bytes += bytes.byteLength;
    this.#pass();
    return true;
  }

  drain(): Promise<void> {
    this.#to = undefined;
    this.#waiting.length = 0;
    const bytes = this.#bytes;
    this.#bytes = 0;
    const drained = new Promise<void>(resolve => { this.#drained = resolve; });
    if (bytes) this.#taken(bytes);
    return drained;
  }

  end(): void {
    this.#whole = true;
    this.#drained?.();
    this.#pass();
  }

  fail(error: Error): void {
    this.#drained?.();
    this.#waiting.length = 0;
    this.#to?.error(error);
    this.#to = undefined;
  }

  #pass(): void {
    if (!this.#to || !this.#wanted) return;
    const next = this.#waiting.shift();
    if (next) {
      this.#wanted = false;
      this.#bytes -= next.byteLength;
      this.#to.enqueue(next);
      this.#taken(next.byteLength);
    } else if (this.#whole) {
      this.#to.close();
      this.#to = undefined;
    }
  }
}

export function createRoutedStream(
  call: Route,
  exchangeId: string,
  context: Context,
  signal: AbortSignal | undefined,
  callbacks: RoutedStreamCallbacks,
) {
  const checked = validateSubmitRoute(call.model, "", call.route);
  if (!checked.ok) {
    throw new Error(`Invalid active route: ${checked.reason}`);
  }
  const { route: to, placeholderApiKey, streamSimple, strip, Usage } = driverFor(checked.provider)!;
  const { model, route, api, maxRequestBytes } = checked, { longest } = route;
  const observer = new Usage();
  const controller = new AbortController();

  let completionFinished = false;
  let dispatched = false;
  let abortedSent = false;
  let usedSent = false;
  let closedByHost = false;
  let streamState: "idle" | "awaiting-status" | "streaming" | "closed" = "idle";
  let statusResolve: ((response: Response) => void) | undefined;
  let statusReject: ((error: Error) => void) | undefined;
  let answer: HostBody | undefined;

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
    callbacks.detach();
    if (statusReject) {
      const reject = statusReject;
      statusResolve = undefined;
      statusReject = undefined;
      reject(error);
    }
    answer?.fail(error);
    if (!hostInitiated && wasActive) emitAbortOnce();
    if (!controller.signal.aborted) controller.abort(error);
  };

  const bridge: ActiveStreamBridge = {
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
          answer = new HostBody(
            bytes => callbacks.send({ kind: "read", callId: call.callId, exchangeId, bytes }),
            () => {
              if (streamState === "closed") return;
              if (completionFinished) return answer!.drain();
              terminateBridge(new Error("Stream cancelled"), false);
            },
          );
          let response: Response;
          try {
            response = new Response(answer.stream, { status: reply.status, headers: { "content-type": contentType } });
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
          if (reply.bytes.byteLength === 0 || answer?.add(reply.bytes)) return "ok";
          terminateBridge(new Error("Stream window exceeded"), false);
          return "invalid";
        }
        case "end": {
          if (streamState !== "streaming") return "invalid";
          streamState = "closed";
          closedByHost = true;
          callbacks.detach();
          answer?.end();
          return "ok";
        }
      }
    },
    fail(reason) {
      callbacks.onFailureReason(reason);
      terminateBridge(new Error("Invalid host reply"), false);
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
    if (request.url !== to.address(model.id) + to.query) {
      callbacks.onFailureReason("unsupported-provider");
      throw new Error("Unsupported provider path");
    }
    const body = await request.text();
    const bytes = utf8.encode(body).byteLength;
    if (bytes > maxRequestBytes) {
      callbacks.onFailureReason("oversized");
      throw new Error("Oversized request payload");
    }
    const out = outgoing(to, body, model.id);
    if (!out) {
      callbacks.onFailureReason("unsupported-provider");
      throw new Error("Unsupported request payload");
    }
    if (out.asked !== longest) {
      callbacks.onFailureReason("longest");
      throw new Error("Outgoing answer limit mismatch");
    }

    const headers: Record<string, string> = {};
    for (const name of to.headers) {
      const value = request.headers.get(name);
      if (value !== null) headers[name] = value;
    }

    if (controller.signal.aborted || request.signal.aborted || callbacks.isCancelling()) throw new Error("Request aborted");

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

  const piStream = streamSimple(model, normalizeContext(context), {
    apiKey: placeholderApiKey,
    signal: controller.signal,
    maxRetries: 0,
    maxTokens: longest,
    fetch: portFetch,
    ...(reasoning !== undefined ? { reasoning } : {}),
    ...(strip && { onPayload: payload => isRecord(payload) ? to.cut(strip(payload), longest) : payload }),
    onProviderStreamEvent(event) {
      observer.observe(event);
      if ((api === "mistral-conversations" || api === "openai-completions") && isRecord(event) && Array.isArray(event.choices)
        && event.choices.some(choice => isRecord(choice) && typeof choice.finish_reason === "string" && choice.finish_reason)) {
        completionFinished = true;
      }
    },
  });

  const cleanup = () => {
    signal?.removeEventListener("abort", onOuterAbort);
    callbacks.detach();
  };

  return {
    piStream,
    finish(message: AssistantMessage) {
      const evaluated = observer.evaluate(model, message);
      emitUsedOnce(evaluated.usage, evaluated.evidence);
      if (evaluated.usage.status === "unknown") {
        message.usage = noUsage();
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
