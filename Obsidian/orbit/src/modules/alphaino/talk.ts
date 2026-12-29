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

export interface Errand {
  readonly open: Extract<Command, { kind: "open" }>;
  readonly call: Call;
  readonly take: ModelAnswer["take"];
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
export function talk(channel: WorkerChannel, { open, call, take, say }: Errand): Talk {
  const { callId } = call, begun = Promise.withResolvers<void>(), ended = Promise.withResolvers<Ended>();
  let state: "opening" | "asked" | "ending" | "closed" = "opening", exchange = "", text = "", isWhole = true;
  const post = (command: Command): void => { if (state !== "closed") channel.post(command); };
  const ask = (): void => {
    if (state === "ending") return post(CLOSE);
    state = "asked";
    post({ kind: "submit", ...call });
  };
  const end = (how: Ended): void => { ended.resolve(how); state = "ending"; post(CLOSE); };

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
      case "send": case "read": case "abort": take(event); return true;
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
      state = "closed";
      ended.resolve({ why: "unavailable" });
    }
  };
  return {
    begun: Promise.race([begun.promise, ended.promise]), ended: ended.promise, closed: listen(),
    reply: post,
    stop(why = "interrupted") {
      if (state !== "opening" && state !== "asked") return;
      post(state === "asked" ? { kind: "cancel", callId } : CLOSE);
      state = "ending";
      ended.resolve({ why });
    },
  };
}
