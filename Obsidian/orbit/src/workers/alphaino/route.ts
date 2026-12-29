import type { Api, Model } from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import type { ModelRoute, WorkerModelApi, WorkerModelMethod } from "../../contracts/door.ts";
import type { WorkerRefusalReason } from "../../shared/model/exchange.ts";
import { isPart, mostBytes, wholeAtLeast } from "../../shared/model/routes.ts";
import { isOwn } from "../../shared/model/server.ts";
import { driverFor, resolveRouteModel } from "./providers.ts";

const utf8 = new TextEncoder();
const VALID_METHODS: ReadonlySet<string> = new Set<WorkerModelMethod>(["api-key", "plan", "none"]);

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

function isCleanToken(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim() && !/[\0\uD800-\uDFFF\s]/u.test(value);
}

const refused = (reason: WorkerRefusalReason): RouteValidation => ({ ok: false, reason });

export function validateSubmitRoute(callModel: string, text: string, raw: unknown): RouteValidation {
  if (!isPart(raw)) return refused("invalid");
  const { handle, model, level, longest, method, own } = raw;
  if (!isCleanToken(handle) || typeof model !== "string" || model !== callModel) {
    return refused("invalid");
  }
  const slash = model.indexOf("/");
  if (slash <= 0 || slash === model.length - 1) return refused("invalid");
  const provider = model.slice(0, slash);
  const modelId = model.slice(slash + 1);
  if (!isCleanToken(provider) || !isCleanToken(modelId)) return refused("invalid");

  if (typeof method !== "string" || !VALID_METHODS.has(method)) return refused("invalid");
  if (level !== null && (typeof level !== "string" || level.length === 0 || level !== level.trim())) {
    return refused("invalid");
  }
  if (!wholeAtLeast(longest, 1)) {
    return refused("invalid");
  }

  const to = driverFor(provider)?.route, window = typeof own === "object" && own !== null && "window" in own ? own.window : undefined;
  if (!to) return refused("unsupported-provider");
  if (isOwn(provider) ? typeof window !== "number" : own !== undefined) return refused("invalid");
  const route: ModelRoute = { handle, model, level, longest, method: method as WorkerModelMethod, ...(typeof window === "number" && { own: { window } }) };
  const piModel = resolveRouteModel(provider, modelId, route);
  if (!piModel) return refused("unsupported-model");
  if (!to.methods.includes(method as WorkerModelMethod)) return refused("unsupported-method");

  const supportedLevels = getSupportedThinkingLevels(piModel);
  if (supportedLevels.length > 0) {
    if (level === null || !(supportedLevels as readonly string[]).includes(level)) {
      return refused("unsupported-level");
    }
  } else if (level !== null) {
    return refused("unsupported-level");
  }

  const least = to.least({ reasoning: piModel.reasoning, supportedThinkingLevels: supportedLevels }, level);
  if (longest > piModel.maxTokens || longest < least) return refused("invalid");

  const maxRequestBytes = mostBytes(piModel);
  if (utf8.encode(text).byteLength > maxRequestBytes) return refused("oversized");

  return {
    ok: true,
    route,
    provider,
    modelId,
    api: to.api,
    model: piModel,
    maxRequestBytes,
  };
}
