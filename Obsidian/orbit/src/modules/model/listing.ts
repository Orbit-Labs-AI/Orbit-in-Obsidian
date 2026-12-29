import { workers } from "../../contracts/services.ts";
import { Refusal, type Context } from "../../kernel/index.ts";
import { projectCatalogue, type CatalogueSnapshot } from "../../shared/model/catalogue.ts";

const LIST_TIMEOUT = 15_000;
const MODALITIES = new Set(["text", "image"]);
const LEVELS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isNonNegative = (value: unknown): value is number => isFiniteNumber(value) && value >= 0;
const isWhole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isNonEmpty = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isList = (value: unknown, check: (item: unknown) => boolean): boolean => {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i) || !check(value[i])) return false;
  return true;
};
const validRates = (value: unknown): boolean =>
  isRecord(value) && isNonNegative(value.input) && isNonNegative(value.output) && isNonNegative(value.cacheRead) && isNonNegative(value.cacheWrite);
const validCost = (value: unknown): boolean =>
  validRates(value)
  && ((value as Record<string, unknown>).imageOutput === undefined || isNonNegative((value as Record<string, unknown>).imageOutput))
  && ((value as Record<string, unknown>).tiers === undefined
    || isList((value as Record<string, unknown>).tiers, tier => validRates(tier) && isNonNegative((tier as Record<string, unknown>).inputTokensAbove)));
const validResize = (value: unknown): boolean =>
  isRecord(value)
  && (value.maxWidth === undefined || isNonNegative(value.maxWidth))
  && (value.maxHeight === undefined || isNonNegative(value.maxHeight))
  && (value.maxBytes === undefined || isNonNegative(value.maxBytes))
  && (value.jpegQuality === undefined || isNonNegative(value.jpegQuality));
const validInputLimits = (value: unknown): boolean =>
  isRecord(value)
  && (value.maxRequestBytes === undefined || isNonNegative(value.maxRequestBytes))
  && (value.images === undefined
    || (isRecord(value.images)
      && (value.images.maxPerMessage === undefined || isNonNegative(value.images.maxPerMessage))
      && (value.images.maxPerRequest === undefined || isNonNegative(value.images.maxPerRequest))
      && (value.images.resize === undefined || validResize(value.images.resize))));
const validModel = (value: unknown): boolean => {
  if (!isRecord(value)) return false;
  if (!isNonEmpty(value.id) || !isNonEmpty(value.name) || !isNonEmpty(value.api) || !isNonEmpty(value.provider)) return false;
  if (!isList(value.input, item => typeof item === "string" && MODALITIES.has(item))) return false;
  if (!validCost(value.cost)) return false;
  if (value.inputLimits !== undefined && !validInputLimits(value.inputLimits)) return false;
  if (value.rank !== undefined && !isFiniteNumber(value.rank)) return false;
  if (value.label !== undefined && typeof value.label !== "string") return false;
  if (value.type === "image") return isList(value.output, item => typeof item === "string" && MODALITIES.has(item));
  if (value.type === "classifier") return isWhole(value.contextWindow);
  if (value.type !== undefined && value.type !== "chat") return false;
  return typeof value.reasoning === "boolean"
    && isList(value.supportedThinkingLevels, level => typeof level === "string" && LEVELS.has(level))
    && isWhole(value.contextWindow)
    && isWhole(value.maxTokens);
};
const validAuth = (value: unknown): boolean =>
  isRecord(value)
  && (value.apiKey === undefined || (isRecord(value.apiKey) && typeof value.apiKey.name === "string" && typeof value.apiKey.interactiveLogin === "boolean"))
  && (value.oauth === undefined
    || (isRecord(value.oauth)
      && typeof value.oauth.name === "string"
      && typeof value.oauth.isSubscription === "boolean"
      && (value.oauth.loginLabel === undefined || typeof value.oauth.loginLabel === "string")
      && (value.oauth.signedInLabel === undefined || typeof value.oauth.signedInLabel === "string")));
const validProvider = (value: unknown): boolean =>
  isRecord(value)
  && isNonEmpty(value.id)
  && isNonEmpty(value.name)
  && validAuth(value.auth)
  && isList(value.models, validModel)
  && (value.defaultModelId === undefined || typeof value.defaultModelId === "string");

export function readCatalogue(raw: unknown): CatalogueSnapshot | null {
  if (!isRecord(raw) || !isWhole(raw.revision) || !isList(raw.providers, validProvider)) return null;
  return projectCatalogue(raw as unknown as CatalogueSnapshot);
}

export type CatalogueLister = (() => Promise<CatalogueSnapshot>) & { readonly cached: () => CatalogueSnapshot | undefined };

export function lister(context: Context): CatalogueLister {
  let listed: Promise<CatalogueSnapshot> | undefined;
  let ready: CatalogueSnapshot | undefined;
  let serial = 0;
  const ask = () => context.work.run({ lane: "now", signal: context.signal }, async caller => {
    const done = new AbortController(), timer = `catalogue:${++serial}`;
    const stop = AbortSignal.any([caller.signal, done.signal]);
    context.work.after(LIST_TIMEOUT, timer, () => done.abort());
    try {
      const channel = context.use(workers, caller).start("alphaino", stop);
      channel.post({ kind: "list" });
      for await (const message of channel.messages) {
        if (!isRecord(message) || message.kind !== "catalogue") break;
        const snapshot = readCatalogue(message.snapshot);
        if (!snapshot) break;
        ready = snapshot;
        return snapshot;
      }
    } catch (error) {
      if (caller.signal.aborted) throw error;
    } finally {
      context.work.forget(timer);
      done.abort();
    }
    throw new Refusal("failed", { zh: "读不到模型目录。", en: "The list of models could not be read." });
  });
  return Object.assign(
    () => listed ??= ask().catch(error => { listed = undefined; throw error; }),
    { cached: () => ready },
  );
}
