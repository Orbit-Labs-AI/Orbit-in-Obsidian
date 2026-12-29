import { isJsonValue } from "@earendil-works/chord/json";
import type { JsonObject } from "@earendil-works/pi-durable";
import { isHostRefusalReason, type WorkerStreamReply } from "../../shared/model/exchange.ts";
import type * as Wire from "../../shared/model/session.ts";

export type { RouteFailureReason, WorkerStreamReply } from "../../shared/model/exchange.ts";

export type { Call, Command, Decision, HostReply, Receipt, ToolSpec, Uncertain } from "../../shared/model/session.ts";
export type Route = Omit<Wire.Call, "text" | "pictures">;
export type Operation = Wire.Operation<JsonObject>;
export type Reply = Wire.HostReply | WorkerStreamReply;
export type WorkerEvent = Wire.WorkerEvent<JsonObject>;
export type Send = (event: WorkerEvent) => void;

export function isOperation(value: unknown): value is Operation {
  if (!value || typeof value !== "object" || !("operation" in value) || !("input" in value)) return false;
  const { operation, input } = value;
  return typeof operation === "string" && operation.trim().length > 0 && !!input && typeof input === "object" &&
    !Array.isArray(input) && isJsonValue(input);
}

export function operationOf(value: unknown): Operation {
  if (!isOperation(value)) throw new Error("Invalid operation");
  return { operation: value.operation, input: value.input };
}

export function isToolSpec(value: unknown): value is Wire.ToolSpec {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { name, description, parameters } = value as { name?: unknown; description?: unknown; parameters?: unknown };
  return typeof name === "string" && name.trim().length > 0 && name.length <= 80 && !/[\0\uD800-\uDFFF]/u.test(name)
    && typeof description === "string" && description.length <= 4_000 && !/[\0\uD800-\uDFFF]/u.test(description)
    && !!parameters && typeof parameters === "object" && !Array.isArray(parameters) && isJsonValue(parameters);
}

export function validTools(tools: unknown): tools is readonly Wire.ToolSpec[] {
  if (!Array.isArray(tools) || tools.length > 20 || !tools.every(isToolSpec)) return false;
  return new Set(tools.map(tool => tool.name)).size === tools.length;
}

export function sameTools(a: readonly Wire.ToolSpec[] | undefined, b: readonly Wire.ToolSpec[] | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export function isStreamReply(reply: Reply): reply is WorkerStreamReply {
  return reply.kind === "status" || reply.kind === "bytes" || reply.kind === "end" || reply.kind === "no";
}

function validContentType(value: unknown): boolean {
  return value === undefined || (typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\r\n\0]|[^\x00-\xff]/.test(value));
}

function validBodyStatus(status: number): boolean {
  return Number.isSafeInteger(status) && status >= 200 && status <= 599 && status !== 204 && status !== 205 && status !== 304;
}

export function validReply(reply: Reply) {
  if (typeof reply.exchangeId !== "string" || !reply.exchangeId.trim()) return false;
  switch (reply.kind) {
    case "failed":
    case "end":
      return true;
    case "result":
      return typeof reply.text === "string" && typeof reply.isError === "boolean";
    case "status":
      return validBodyStatus(reply.status) && validContentType(reply.contentType);
    case "bytes":
      return reply.bytes instanceof Uint8Array;
    case "no":
      return isHostRefusalReason(reply.reason);
    default:
      return false;
  }
}
