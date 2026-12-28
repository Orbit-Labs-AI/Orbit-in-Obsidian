import { isJsonValue } from "@earendil-works/chord/json";
import type { Message } from "@earendil-works/pi-ai";
import type { JsonObject } from "@earendil-works/pi-durable";

export type Call = { callId: string; revision: string; model: string; text: string };
export type Operation = { operation: string; input: JsonObject };
export function operationOf({ operation, input }: Record<string, unknown>): Operation {
  if (typeof operation !== "string" || !operation || !isJsonValue(input) || !input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Invalid operation");
  }
  return { operation, input };
}

export type Receipt = { callId: string; submissionId: number };
export type Decision = { callId: string; taskId: number; ticket: string };
export type Uncertain = { effect: "model" } | { effect: "operation"; taskId: number };

export type Reply =
  | { kind: "delta"; exchangeId: string; text: string }
  | { kind: "finish"; exchangeId: string; inputTokens: number; outputTokens: number; tool?: Operation }
  | { kind: "result"; exchangeId: string; text: string; isError: boolean }
  | { kind: "failed"; exchangeId: string };

export type Command =
  | { kind: "open"; vaultId: string; agentId: string }
  | ({ kind: "submit" } & Call)
  | ({ kind: "decide"; allow: boolean } & Decision)
  | { kind: "cancel"; callId: string }
  | { kind: "close" }
  | Reply;

export type WorkerEvent =
  | { kind: "ready" }
  | { kind: "closed" }
  | { kind: "refused"; reason: "owned" | "unavailable" | "busy" | "conflict" | "stale" | "invalid"; callId?: string }
  | ({ kind: "accepted" } & Receipt)
  | { kind: "model"; callId: string; exchangeId: string; model: string; messages: Message[] }
  | { kind: "draft"; callId: string; exchangeId: string; text: string }
  | ({ kind: "waiting" } & Decision & Operation)
  | ({ kind: "invoke"; exchangeId: string; callId: string; taskId: number } & Operation)
  | { kind: "abort"; exchangeId: string }
  | ({ kind: "settled" } & Receipt & (
    | { status: "done"; text: string }
    | { status: "cancelled" | "failed" }
    | ({ status: "unknown" } & Uncertain)
  ));

export type Send = (event: WorkerEvent) => void;
