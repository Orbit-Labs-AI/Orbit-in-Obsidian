import type { AssistantMessage, Model, Models, Usage } from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { createRegistry, defineExtension, defineSignal, defineTool, hook, ToolTask, type ToolExecutionResult } from "@earendil-works/pi-durable";
import { bool, map, obj, str, unknown } from "@earendil-works/pi-schema";
import { isStreamReply, operationOf, type HostReply, type Reply, type Route, type RouteFailureReason, type Send, type WorkerStreamReply } from "./protocol.ts";
import { resolveRouteModel } from "./providers.ts";
import { createRoutedStream, type ActiveStreamBridge } from "./stream.ts";

const provider = "orbit";
const modelId = "host";
const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const hostModel: Model<"orbit"> = {
  id: modelId, name: "Host", provider, api: "orbit", baseUrl: "", reasoning: false, input: ["text"], cost,
  contextWindow: 128_000, maxTokens: 16_384,
};
export const agent = { model: { provider, modelId }, maxTurns: 8 };

function unavailable(): never {
  throw new Error("Model capability not available inside the worker");
}

export const approval = defineSignal({
  name: "orbit.approval", version: 1, schema: obj({ allow: bool(), binding: str() }),
});

function usage(input: number, output: number): Usage {
  return { input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output, cost: { ...cost, total: 0 } };
}

type Pending =
  | {
    readonly mode: "host" | "operation";
    readonly exchangeId: string;
    readonly taskId?: number;
    abort(): void;
    receive(reply: HostReply, call: Route): void;
  }
  | {
    readonly mode: "stream";
    readonly exchangeId: string;
    readonly taskId?: undefined;
    readonly bridge: ActiveStreamBridge;
    abort(): void;
  };

export class Exchange {
  readonly send: Send;
  call: Route | undefined;
  cancelling = false;
  failureReason: RouteFailureReason | undefined;
  pending: (Pending & { detach(): void }) | undefined;

  constructor(send: Send) {
    this.send = send;
  }

  models(): Models {
    return {
      getModel: (owner, id) => owner === provider && id === modelId ? hostModel : resolveRouteModel(owner, id),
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
    const registry = createRegistry();
    registry.install(defineExtension({
      name: "orbit",
      tools: [defineTool({
        name: "invoke", description: "Request a declared Orbit operation",
        parameters: obj({ operation: str({ minLength: 1 }), input: map(unknown()) }),
        replay: "unsafe",
        execute: (args, api, context) => {
          const exchangeId = crypto.randomUUID();
          return new Promise<ToolExecutionResult>((resolve, reject) => {
            this.start({
              mode: "operation",
              exchangeId, taskId: api.taskId,
              abort: () => reject(new Error("Operation interrupted")),
              receive: reply => {
                if (reply.kind !== "result") throw new Error("Expected operation result");
                resolve({ output: [{ type: "text", text: reply.text }], isError: reply.isError });
              },
            }, context.abortSignal, call => this.send({
              kind: "invoke", callId: call.callId, taskId: api.taskId, exchangeId,
              ...operationOf(args),
            }));
          });
        },
      })],
      hooks: [hook(ToolTask, {
        beforeTool: async (call, api, context) => {
          const decision = await api.readSignal(approval, call.id, context);
          if (!decision) return { sleep: { signals: [approval.key(call.id)] } };
          if (decision.kind !== "value" || !decision.value.allow || decision.value.binding !== JSON.stringify(call.arguments)) {
            return { block: "Operation not approved" };
          }
        },
      })],
    }));
    return registry;
  }

  private start(pending: Extract<Pending, { mode: "host" | "operation" }>, signal: AbortSignal | undefined, dispatch: (call: Route) => void) {
    if (this.pending) throw new Error("Overlapping exchanges");
    if (!signal) throw new Error("Missing task cancellation signal");
    if (signal.aborted) return pending.abort();
    const call = this.call;
    if (!call || this.cancelling) {
      signal.addEventListener("abort", pending.abort, { once: true });
      return;
    }
    const abort = () => {
      if (this.pending?.exchangeId !== pending.exchangeId) return;
      this.pending = undefined;
      pending.abort();
      this.send({ kind: "abort", exchangeId: pending.exchangeId });
    };
    this.pending = { ...pending, detach: () => signal.removeEventListener("abort", abort) };
    signal.addEventListener("abort", abort, { once: true });
    dispatch(call);
  }

  failActiveStream(reason: RouteFailureReason): void {
    if (this.pending?.mode === "stream") this.pending.bridge.fail(reason);
  }

  receive(reply: Reply): "ok" | "stale" | "invalid" {
    const { call, pending } = this;
    if (!call || !pending || pending.exchangeId !== reply.exchangeId) return "stale";
    if (pending.mode === "stream") {
      if (!isStreamReply(reply)) return "stale";
      return pending.bridge.receive(reply as WorkerStreamReply);
    }
    if (isStreamReply(reply)) return "stale";
    if ((pending.mode === "operation") !== (reply.kind === "result")) return "stale";
    if (reply.kind !== "delta") {
      pending.detach();
      this.pending = undefined;
    }
    pending.receive(reply, call);
    return "ok";
  }

  private stream: Models["streamSimple"] = (model, context, options) => {
    const call = this.call;
    if (call?.route) {
      return this.streamRouted({ ...call, route: call.route }, model, context, options?.signal);
    }
    const { messages } = context;
    const exchangeId = crypto.randomUUID();
    const events = createAssistantMessageEventStream();
    const message: AssistantMessage = {
      role: "assistant", api: model.api, model: model.id, provider, content: [],
      timestamp: Date.now(), usage: usage(0, 0), stopReason: "pending",
    };
    const fail = (reason: "error" | "aborted") => {
      message.stopReason = reason;
      message.errorMessage = "Model request interrupted";
      events.push({ type: "error", reason, error: message });
      events.end(message);
    };
    let text = "";
    events.push({ type: "start", partial: { ...message } });
    this.start({
      mode: "host",
      exchangeId,
      abort: () => fail("aborted"),
      receive: (reply, activeCall) => {
        if (reply.kind === "failed") return fail("error");
        if (reply.kind === "delta") {
          text += reply.text;
          message.content = [{ type: "text", text }];
          events.push({ type: "text_delta", contentIndex: 0, delta: reply.text, partial: { ...message } });
          this.send({ kind: "draft", callId: activeCall.callId, exchangeId, text: reply.text });
          return;
        }
        if (reply.kind !== "finish") throw new Error("Expected model result");
        const { inputTokens, outputTokens, tool } = reply;
        message.usage = usage(inputTokens, outputTokens);
        if (tool) {
          message.content = [...message.content, {
            type: "toolCall", id: exchangeId, name: "invoke",
            arguments: { operation: tool.operation, input: tool.input },
          }];
        }
        const reason = tool ? "toolUse" : "stop";
        message.stopReason = reason;
        events.push({ type: "done", reason, message });
        events.end(message);
      },
    }, options?.signal, activeCall => this.send({ kind: "model", callId: activeCall.callId, exchangeId, model: activeCall.model, messages }));
    return events;
  };

  private streamRouted(
    call: Route & { readonly route: NonNullable<Route["route"]> },
    model: Model<string>,
    context: Parameters<Models["streamSimple"]>[1],
    signal: AbortSignal | undefined,
  ) {
    const exchangeId = crypto.randomUUID();
    const events = createAssistantMessageEventStream();
    const fallbackError = (reason: "error" | "aborted"): AssistantMessage => ({
      role: "assistant",
      api: model.api,
      model: model.id,
      provider: model.provider,
      content: [],
      timestamp: Date.now(),
      usage: usage(0, 0),
      stopReason: reason,
      errorMessage: "Model request interrupted",
    });

    if (this.pending) throw new Error("Overlapping exchanges");
    if (!signal) throw new Error("Missing task cancellation signal");
    if (signal.aborted) {
      const error = fallbackError("aborted");
      events.push({ type: "error", reason: "aborted", error });
      events.end(error);
      return events;
    }
    if (!this.call || this.cancelling) {
      const onAbort = () => {
        const error = fallbackError("aborted");
        events.push({ type: "error", reason: "aborted", error });
        events.end(error);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      return events;
    }

    const routed = createRoutedStream(call, exchangeId, context, signal, {
      send: this.send,
      attach: bridge => {
        if (this.pending) throw new Error("Overlapping exchanges");
        this.pending = {
          mode: "stream",
          exchangeId: bridge.exchangeId,
          bridge,
          abort: () => bridge.abort(),
          detach: () => {},
        };
      },
      detach: id => {
        if (this.pending?.exchangeId === id) this.pending = undefined;
      },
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
        const error = fallbackError(signal.aborted ? "aborted" : "error");
        events.push({ type: "error", reason: error.stopReason as "error" | "aborted", error });
        events.end(error);
      }
    })();

    return events;
  }
}
