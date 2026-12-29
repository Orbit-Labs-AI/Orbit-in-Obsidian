import type { AssistantMessage, Models } from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { isJsonValue } from "@earendil-works/chord/json";
import { createRegistry, defineExtension, defineSignal, defineTool, hook, ToolTask, type JsonObject, type ToolExecutionResult } from "@earendil-works/pi-durable";
import { bool, map, obj, str, unknown } from "@earendil-works/pi-schema";
import { isOperation, isStreamReply, operationOf, type Operation, type Reply, type Route, type RouteFailureReason, type Send, type ToolSpec } from "./protocol.ts";
import { resolveRouteModel } from "./providers.ts";
import { createRoutedStream, type Received } from "./stream.ts";
import { noUsage } from "./usage.ts";

function unavailable(): never {
  throw new Error("Model capability not available inside the worker");
}

export const approval = defineSignal({
  name: "orbit.approval", version: 1, schema: obj({ allow: bool(), binding: str() }),
});

/** What the worker waits for: the answer of a model, or the outcome of an operation that the host does. */
interface Pending {
  readonly exchangeId: string;
  readonly taskId?: number;
  receive(reply: Reply): Received;
  /** The host said something that makes no sense. */
  fail?(reason: RouteFailureReason): void;
}

const objectOf = (args: unknown): JsonObject =>
  isJsonValue(args) && args !== null && typeof args === "object" && !Array.isArray(args) ? args : {};

export class Exchange {
  readonly send: Send;
  readonly #registry = createRegistry();
  call: Route | undefined;
  cancelling = false;
  failureReason: RouteFailureReason | undefined;
  pending: Pending | undefined;

  constructor(send: Send) {
    this.send = send;
    this.installTools();
  }

  models(): Models {
    return {
      getModel: (provider, id) => resolveRouteModel(provider, id, this.call?.route),
      streamSimple: this.stream,
      completeSimple: (model, context, options) => this.stream(model, context, options).result(),
      getProviders: unavailable, getProvider: unavailable, getModels: unavailable,
      getModelsOfType: unavailable, getModelOfType: unavailable, getAllModels: unavailable,
      refresh: unavailable, checkAuth: unavailable, getAvailable: unavailable,
      getAvailableOfType: unavailable, getAllAvailable: unavailable,
      getAuth: unavailable, login: unavailable, logout: unavailable,
      stream: unavailable, complete: unavailable, streamDeferred: unavailable,
      fetchDeferred: unavailable, cancelDeferred: unavailable, generateImages: unavailable, classify: unavailable,
    };
  }

  registry() {
    return this.#registry;
  }

  installTools(tools?: readonly ToolSpec[]): void {
    if (tools !== undefined) {
      this.#registry.install(defineExtension({
        name: "orbit",
        tools: tools.map(tool => defineTool({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
          replay: "unsafe",
          execute: (args, { taskId }, context) => this.operate(taskId, { operation: tool.name, input: objectOf(args) }, context.abortSignal),
        })),
      }));
      return;
    }
    this.#registry.install(defineExtension({
      name: "orbit",
      tools: [defineTool({
        name: "invoke", description: "Request a declared Orbit operation",
        parameters: obj({ operation: str({ minLength: 1 }), input: map(unknown()) }),
        replay: "unsafe",
        execute: (args, { taskId }, context) => this.operate(taskId, operationOf(args), context.abortSignal),
      })],
      hooks: [hook(ToolTask, {
        beforeTool: async (call, api, context) => {
          if (!isOperation(call.arguments)) return { block: "Invalid operation" };
          const decision = await api.readSignal(approval, call.id, context);
          if (!decision) return { sleep: { signals: [approval.key(call.id)] } };
          if (decision.kind !== "value" || !decision.value.allow || decision.value.binding !== JSON.stringify(call.arguments)) {
            return { block: "Operation not approved" };
          }
        },
      })],
    }));
  }

  receive(reply: Reply): Received {
    return this.call && this.pending?.exchangeId === reply.exchangeId ? this.pending.receive(reply) : "stale";
  }

  private begin(pending: Pending): void {
    if (this.pending) throw new Error("Overlapping exchanges");
    this.pending = pending;
  }

  private end(exchangeId: string): void {
    if (this.pending?.exchangeId === exchangeId) this.pending = undefined;
  }

  private async operate(taskId: number, operation: Operation, signal: AbortSignal | undefined): Promise<ToolExecutionResult> {
    if (!signal) throw new Error("Missing task cancellation signal");
    const exchangeId = crypto.randomUUID(), { call } = this, { promise, resolve, reject } = Promise.withResolvers<ToolExecutionResult>();
    const abort = () => {
      if (this.pending?.exchangeId === exchangeId) this.send({ kind: "abort", exchangeId });
      this.end(exchangeId);
      reject(new Error("Operation interrupted"));
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    else if (call && !this.cancelling) {
      this.begin({
        exchangeId, taskId,
        receive: reply => {
          if (reply.kind !== "result") return "stale";
          this.end(exchangeId);
          resolve({ output: [{ type: "text", text: reply.text }], isError: reply.isError });
          return "ok";
        },
      });
      this.send({ kind: "invoke", callId: call.callId, taskId, exchangeId, ...operation });
    }
    return promise.finally(() => signal.removeEventListener("abort", abort));
  }

  private stream: Models["streamSimple"] = (model, context, options) => {
    const { call } = this, signal = options?.signal, exchangeId = crypto.randomUUID(), events = createAssistantMessageEventStream();
    const interrupted = (reason: "error" | "aborted") => {
      const error: AssistantMessage = {
        role: "assistant", api: model.api, model: model.id, provider: model.provider, content: [], timestamp: Date.now(),
        usage: noUsage(), stopReason: reason, errorMessage: "Model request interrupted",
      };
      events.push({ type: "error", reason, error });
      events.end(error);
    };

    if (this.pending) throw new Error("Overlapping exchanges");
    if (!signal) throw new Error("Missing task cancellation signal");
    if (signal.aborted || !call || this.cancelling) {
      if (signal.aborted) interrupted("aborted");
      else signal.addEventListener("abort", () => interrupted("aborted"), { once: true });
      return events;
    }

    const routed = createRoutedStream(call, exchangeId, context, signal, {
      send: this.send,
      attach: bridge => this.begin({ exchangeId, receive: reply => isStreamReply(reply) ? bridge.receive(reply) : "stale", fail: reason => bridge.fail(reason) }),
      detach: () => this.end(exchangeId),
      onFailureReason: reason => {
        this.failureReason ??= reason;
      },
      isCancelling: () => this.cancelling,
    });

    void (async () => {
      try {
        for await (const event of routed.piStream) {
          if (event.type === "text_delta" && event.delta.length > 0 && !this.cancelling) {
            this.send({ kind: "draft", callId: call.callId, exchangeId, text: event.delta });
          }
          if (event.type === "done") {
            routed.finish(event.message);
            events.push(event);
            events.end(event.message);
            return;
          }
          if (event.type === "error") {
            routed.finish(event.error);
            events.push(event);
            events.end(event.error);
            return;
          }
          events.push(event);
        }
        const finalMessage = await routed.piStream.result();
        routed.finish(finalMessage);
        if (finalMessage.stopReason === "error" || finalMessage.stopReason === "aborted") {
          events.push({ type: "error", reason: finalMessage.stopReason, error: finalMessage });
        } else {
          events.push({ type: "done", reason: finalMessage.stopReason as "stop" | "length" | "toolUse", message: finalMessage });
        }
        events.end(finalMessage);
      } catch {
        routed.abort();
        interrupted(signal.aborted ? "aborted" : "error");
      }
    })();

    return events;
  };
}
