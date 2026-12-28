import { isJsonValue } from "@earendil-works/chord/json";
import type { Message } from "@earendil-works/pi-ai";
import type { JsonObject } from "@earendil-works/pi-durable";
import type { Listing } from "./catalogue.ts";

export type Call = { callId: string; revision: string; model: string; text: string };
export type Route = Omit<Call, "text">;
export type Operation = { operation: string; input: JsonObject };

function isOperation(value: unknown): value is Operation {
  if (!value || typeof value !== "object" || !("operation" in value) || !("input" in value)) return false;
  const { operation, input } = value;
  return typeof operation === "string" && operation.trim().length > 0 && !!input && typeof input === "object" &&
    !Array.isArray(input) && isJsonValue(input);
}

export function operationOf(value: unknown): Operation {
  if (!isOperation(value)) throw new Error("Invalid operation");
  return { operation: value.operation, input: value.input };
}

export type Receipt = { callId: string; submissionId: number };
export type Decision = { callId: string; taskId: number; ticket: string };
export type Uncertain = { effect: "model" } | { effect: "operation"; taskId: number };

export type Reply =
  | { kind: "delta"; exchangeId: string; text: string }
  | { kind: "finish"; exchangeId: string; inputTokens: number; outputTokens: number; tool?: Operation }
  | { kind: "result"; exchangeId: string; text: string; isError: boolean }
  | { kind: "failed"; exchangeId: string };

export function validReply(reply: Reply) {
  if (typeof reply.exchangeId !== "string" || !reply.exchangeId.trim()) return false;
  switch (reply.kind) {
    case "failed": return true;
    case "delta": return typeof reply.text === "string";
    case "result": return typeof reply.text === "string" && typeof reply.isError === "boolean";
    case "finish": {
      const { inputTokens, outputTokens, tool } = reply;
      return Number.isSafeInteger(inputTokens) && inputTokens >= 0 && Number.isSafeInteger(outputTokens) &&
        outputTokens >= 0 && Number.isSafeInteger(inputTokens + outputTokens) && (tool === undefined || isOperation(tool));
    }
    default: return false;
  }
}

export type Command =
  | { kind: "list"; providers?: readonly string[] }
  | { kind: "open"; vaultId: string; agentId: string }
  | ({ kind: "submit" } & Call)
  | ({ kind: "decide"; allow: boolean } & Decision)
  | { kind: "cancel"; callId: string }
  | { kind: "close" }
  | Reply;

export type WorkerEvent =
  | ({ kind: "catalogue" } & Listing)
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
    | { status: "cancelled" | "failed" | "turns" }
    | ({ status: "unknown" } & Uncertain)
  ));

export type Send = (event: WorkerEvent) => void;
