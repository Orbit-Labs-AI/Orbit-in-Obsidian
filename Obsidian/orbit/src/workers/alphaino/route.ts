import type { Api, Model } from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import type { ModelRoute, WorkerModelApi, WorkerModelMethod } from "../../contracts/door.ts";
import type { WorkerRefusalReason } from "../../shared/model/exchange.ts";
import { mostBytes } from "../../shared/model/routes.ts";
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

export function validateSubmitRoute(callModel: string, text: string, raw: unknown): RouteValidation {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "invalid" };
  const candidate = raw as Record<string, unknown>;
  const { handle, model, level, longest, method, own } = candidate;
  if (!isCleanToken(handle) || typeof model !== "string" || model !== callModel) {
    return { ok: false, reason: "invalid" };
  }
  const slash = model.indexOf("/");
  if (slash <= 0 || slash === model.length - 1) return { ok: false, reason: "invalid" };
  const provider = model.slice(0, slash);
  const modelId = model.slice(slash + 1);
  if (!isCleanToken(provider) || !isCleanToken(modelId)) return { ok: false, reason: "invalid" };

  if (typeof method !== "string" || !VALID_METHODS.has(method)) return { ok: false, reason: "invalid" };
  if (level !== null && (typeof level !== "string" || level.length === 0 || level !== level.trim())) {
    return { ok: false, reason: "invalid" };
  }
  if (typeof longest !== "number" || !Number.isSafeInteger(longest) || longest < 1) {
    return { ok: false, reason: "invalid" };
  }

  const to = driverFor(provider)?.route, window = typeof own === "object" && own !== null && "window" in own ? own.window : undefined;
  if (!to) return { ok: false, reason: "unsupported-provider" };
  if (isOwn(provider) ? typeof window !== "number" : own !== undefined) return { ok: false, reason: "invalid" };
  const route: ModelRoute = { handle, model, level, longest, method: method as WorkerModelMethod, ...(typeof window === "number" && { own: { window } }) };
  const piModel = resolveRouteModel(provider, modelId, route);
  if (!piModel) return { ok: false, reason: "unsupported-model" };
  if (!to.methods.includes(method as WorkerModelMethod)) return { ok: false, reason: "unsupported-method" };

  const supportedLevels = getSupportedThinkingLevels(piModel);
  if (supportedLevels.length > 0) {
    if (level === null || !(supportedLevels as readonly string[]).includes(level)) {
      return { ok: false, reason: "unsupported-level" };
    }
  } else if (level !== null) {
    return { ok: false, reason: "unsupported-level" };
  }

  const least = to.least({ reasoning: piModel.reasoning, supportedThinkingLevels: supportedLevels }, level);
  if (longest > piModel.maxTokens || longest < least) return { ok: false, reason: "invalid" };

  const maxRequestBytes = mostBytes(piModel);
  if (utf8.encode(text).byteLength > maxRequestBytes) return { ok: false, reason: "oversized" };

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
