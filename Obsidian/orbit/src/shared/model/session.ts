import type { Listing } from "../../contracts/door.ts";
import type { ModelRoute, RouteFailureReason, WorkerModelSend, WorkerModelUsed, WorkerRefusalReason, WorkerStreamRead, WorkerStreamReply } from "./exchange.ts";

export type Picture = { name: string; mimeType: string };
export type ToolSpec = { readonly name: string; readonly description: string; readonly parameters: Readonly<Record<string, unknown>> };
export type Call = { pictures?: readonly Picture[]; tools?: readonly ToolSpec[]; callId: string; revision: string; model: string; text: string; route: ModelRoute; answerOnly?: true };
export type Operation<Input = object> = { operation: string; input: Input };
export type Receipt = { callId: string; submissionId: number };
export type Decision = { callId: string; taskId: number; ticket: string };
export type Uncertain = { effect: "model" } | { effect: "operation"; taskId: number };

/** What the host says of an operation. */
export type HostReply =
  | { kind: "result"; exchangeId: string; text: string; isError: boolean }
  | { kind: "failed"; exchangeId: string };

export type Command =
  | { kind: "list"; providers?: readonly string[] }
  | { kind: "open"; vaultId: string; agentId: string }
  | ({ kind: "submit" } & Call)
  | ({ kind: "decide"; allow: boolean } & Decision)
  | { kind: "cancel"; callId: string }
  | { kind: "close"; forget?: true }
  | HostReply
  | WorkerStreamReply;

export type WorkerEvent<Input = object> =
  | Listing
  | { kind: "ready" }
  | { kind: "closed" }
  | { kind: "refused"; reason: WorkerRefusalReason; callId?: string }
  | ({ kind: "accepted" } & Receipt)
  | WorkerModelSend
  | WorkerStreamRead
  | WorkerModelUsed
  | { kind: "draft"; callId: string; exchangeId: string; text: string }
  | ({ kind: "waiting" } & Decision & Operation<Input>)
  | ({ kind: "invoke"; exchangeId: string; callId: string; taskId: number } & Operation<Input>)
  | { kind: "abort"; exchangeId: string }
  | ({ kind: "settled" } & Receipt & (
    | { status: "done"; text: string; cut?: true }
    | { status: "cancelled" | "turns" }
    | { status: "failed"; reason?: RouteFailureReason }
    | ({ status: "unknown" } & Uncertain)
  ));
