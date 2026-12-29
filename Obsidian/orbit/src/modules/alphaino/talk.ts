import type { Why } from "../../contracts/agent.ts";
import type { ModelAnswer, WorkerStreamReply } from "../../contracts/door.ts";
import type { WorkerChannel } from "../../contracts/services.ts";
import type { RouteFailureReason } from "../../shared/model/exchange.ts";
import type { Call, Command, WorkerEvent } from "../../shared/model/session.ts";

const failures = {
  "month-limit": "limit", "used-up": "provider", "rate-limit": "rate-limit", payment: "payment", "answer-full": "cut", longest: "longest",
  "no-choice": "no-choice", gone: "gone", "unsupported-provider": "gone", level: "level", pictures: "pictures",
  oversized: "too-large", "too-large": "too-large", "key-refused": "key-refused", "no-key": "changed",
  "no-account": "changed", "which-account": "account", "not-checked": "account", "no-keychain": "account",
  "net-off": "net-off", offline: "offline", unreachable: "unreachable", "stream-cut": "stream-cut",
  refused: "refused", denied: "denied", service: "service", broken: "model",
  changed: "changed", consent: "changed", stopped: "interrupted", "not-allowed": "unavailable",
  "not-registered": "unavailable", "not-on-phone": "unavailable", "only-mine": "unavailable", file: "unavailable",
} satisfies Record<RouteFailureReason, Why>;
export const whyOf = (code: string): Why => Object.hasOwn(failures, code) ? failures[code as RouteFailureReason] : "unavailable";

export const MAX_TOOL_OUTPUT = 20_000;

export function truncateToolOutput(text: string, limit = MAX_TOOL_OUTPUT): string {
  if (text.length <= limit) return text;
  const omitted = text.length - limit;
  const notice = `\n\n[Output truncated at ${limit} characters; ${omitted}+ characters omitted.]`;
  const kept = Math.max(0, limit - notice.length);
  return text.slice(0, kept).toWellFormed() + notice;
}

export interface ToolInvoke {
  readonly operation: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly exchangeId: string;
  readonly taskId: number;
}

export interface Errand {
  readonly open: Extract<Command, { kind: "open" }>;
  readonly call: Call;
  readonly take: ModelAnswer["take"];
  readonly invoke?: (call: ToolInvoke, signal: AbortSignal) => Promise<{ readonly text: string; readonly isError: boolean }>;
  say(whole: string): void;
}
const CLOSE = { kind: "close", forget: true } as const satisfies Command;

export type Ended = { readonly text: string } | { readonly why: Why };
export interface Talk {
  readonly begun: Promise<unknown>;
  readonly ended: Promise<Ended>;
  readonly closed: Promise<void>;
  reply(message: WorkerStreamReply): void;
  stop(why?: Why): void;
  /** Ends the worker and lets it forget its storage; the channel may then be closed at once. */
  close(): void;
}

function endOf(event: Extract<WorkerEvent, { kind: "settled" }>, isWhole: boolean): Ended {
  switch (event.status) {
    case "done": return isWhole ? { text: event.text } : { why: "cut" };
    case "turns": return { why: "steps" };
    case "failed": return { why: event.reason ? whyOf(event.reason) : "model" };
    case "cancelled": case "unknown": return { why: "interrupted" };
  }
}

/**
 * One question to one worker, which ends with it. What the worker still has from a run that broke off is cancelled and never sent:
 * a call that isn't this one gets no answer from here, and this one waits until the other has ended.
 */
export function talk(channel: WorkerChannel, { open, call, take, invoke, say }: Errand): Talk {
  const { callId } = call, begun = Promise.withResolvers<void>(), ended = Promise.withResolvers<Ended>();
  const activeTools = new Map<string, AbortController>();
  let state: "opening" | "asked" | "ending" | "closed" = "opening", exchange = "", text = "", isWhole = true;
  const abortTools = (): void => {
    for (const ctrl of activeTools.values()) ctrl.abort();
    activeTools.clear();
  };
  const post = (command: Command): void => {
    if (state === "closed") return;
    try { channel.post(command); } catch { state = "closed"; }
  };
  const ask = (): void => {
    if (state === "ending") return post(CLOSE);
    state = "asked";
    post({ kind: "submit", ...call });
  };
  const end = (how: Ended): void => { abortTools(); ended.resolve(how); state = "ending"; post(CLOSE); };

  const hear = (event: WorkerEvent): boolean => {
    if ("callId" in event && event.callId !== callId) {
      if (event.kind === "accepted") post({ kind: "cancel", callId: event.callId });
      if (event.kind === "settled") ask();
      return true;
    }
    switch (event.kind) {
      case "ready": ask(); return true;
      case "accepted": begun.resolve(); return true;
      case "used": isWhole = event.evidence.stopReason !== "length"; take(event); return true;
      case "send": case "read": take(event); return true;
      case "abort": {
        const runningTool = activeTools.get(event.exchangeId);
        if (runningTool) {
          runningTool.abort();
          activeTools.delete(event.exchangeId);
          return true;
        }
        take(event);
        return true;
      }
      case "invoke": {
        if (!invoke) {
          post({ kind: "result", exchangeId: event.exchangeId, text: "Tools are not enabled for this run.", isError: true });
          return true;
        }
        const ctrl = new AbortController();
        activeTools.set(event.exchangeId, ctrl);
        const input: Readonly<Record<string, unknown>> = event.input && typeof event.input === "object" && !Array.isArray(event.input) ? event.input as Readonly<Record<string, unknown>> : {};
        void invoke({ operation: event.operation, input, exchangeId: event.exchangeId, taskId: event.taskId }, ctrl.signal).then(
          result => {
            if (!ctrl.signal.aborted && (state === "opening" || state === "asked")) {
              post({ kind: "result", exchangeId: event.exchangeId, text: truncateToolOutput(result.text), isError: result.isError });
            }
          },
          error => {
            if (!ctrl.signal.aborted && (state === "opening" || state === "asked")) {
              post({ kind: "result", exchangeId: event.exchangeId, text: truncateToolOutput(error instanceof Error ? error.message : String(error)), isError: true });
            }
          },
        ).finally(() => {
          if (activeTools.get(event.exchangeId) === ctrl) activeTools.delete(event.exchangeId);
        });
        return true;
      }
      case "draft":
        text = event.exchangeId === exchange ? text + event.text : event.text;
        exchange = event.exchangeId;
        say(text);
        return true;
      case "settled": end(endOf(event, isWhole)); return true;
      case "refused":
        if (event.reason === "stale" || event.reason === "busy") return true;
        end({ why: "unavailable" });
        return event.reason !== "owned" && event.reason !== "unavailable";
      case "closed": return false;
      default: end({ why: "unavailable" }); return true;
    }
  };
  const listen = async (): Promise<void> => {
    try {
      post(open);
      for await (const message of channel.messages) if (!hear(message as WorkerEvent)) break;
    } finally {
      abortTools();
      state = "closed";
      ended.resolve({ why: "unavailable" });
    }
  };
  return {
    begun: Promise.race([begun.promise, ended.promise]), ended: ended.promise, closed: listen(),
    reply: post,
    stop(why = "interrupted") {
      if (state !== "opening" && state !== "asked") return;
      abortTools();
      post(state === "asked" ? { kind: "cancel", callId } : CLOSE);
      state = "ending";
      ended.resolve({ why });
    },
    close() {
      if (state === "closed") return;
      abortTools();
      state = "ending";
      post(CLOSE);
      ended.resolve({ why: "interrupted" });
    },
  };
}
