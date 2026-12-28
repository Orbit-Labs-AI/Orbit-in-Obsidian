export const PI_THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export type PiThinkingLevel = (typeof PI_THINKING_LEVELS)[number];

export type PiThinkingLevelMap = Readonly<Partial<Record<PiThinkingLevel, string | null | undefined>>>;

export type PiInputModality = "text" | "image";

export type PiModelType = "chat" | "image" | "classifier";

export interface PiImageResizeOptions {
  readonly maxWidth?: number | undefined;
  readonly maxHeight?: number | undefined;
  readonly maxBytes?: number | undefined;
  readonly jpegQuality?: number | undefined;
}

export interface PiImageInputLimits {
  readonly resize?: PiImageResizeOptions | undefined;
  readonly maxPerMessage?: number | undefined;
  readonly maxPerRequest?: number | undefined;
}

export interface PiInputLimits {
  readonly maxRequestBytes?: number | undefined;
  readonly images?: PiImageInputLimits | undefined;
}

export interface PiCostRates {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

export interface PiCostTier extends PiCostRates {
  readonly inputTokensAbove: number;
}

export interface PiModelCost extends PiCostRates {
  readonly imageOutput?: number | undefined;
  readonly tiers?: readonly PiCostTier[] | undefined;
}

export interface PiBaseModel {
  readonly id: string;
  readonly name: string;
  readonly api: string;
  readonly provider: string;
  readonly baseUrl?: string | undefined;
  readonly input: readonly PiInputModality[];
  readonly inputLimits?: PiInputLimits | undefined;
  readonly cost: PiModelCost;
  readonly rank?: number | undefined;
  readonly label?: string | undefined;
}

export interface PiChatModel extends PiBaseModel {
  readonly type?: "chat" | undefined;
  readonly reasoning: boolean;
  readonly thinkingLevelMap?: PiThinkingLevelMap | undefined;
  readonly supportedThinkingLevels?: readonly PiThinkingLevel[] | undefined;
  readonly contextWindow: number;
  readonly maxTokens: number;
}

export interface PiImageModel extends PiBaseModel {
  readonly type: "image";
  readonly output: readonly ("text" | "image")[];
}

export interface PiClassifierModel extends PiBaseModel {
  readonly type: "classifier";
  readonly contextWindow: number;
}

export type PiAnyModel = PiChatModel | PiImageModel | PiClassifierModel;

export interface PiApiKeyAuth {
  readonly name: string;
  readonly login?: ((...args: never[]) => unknown) | undefined;
}

export interface PiOAuthAuth {
  readonly name: string;
  readonly isSubscription?: boolean | undefined;
  readonly loginLabel?: string | undefined;
  readonly signedInLabel?: string | undefined;
  readonly login: (...args: never[]) => unknown;
  readonly refresh: (...args: never[]) => unknown;
  readonly toAuth: (...args: never[]) => unknown;
}

export interface PiProviderAuth {
  readonly apiKey?: PiApiKeyAuth | undefined;
  readonly oauth?: PiOAuthAuth | undefined;
}

export interface PiProvider {
  readonly id: string;
  readonly name: string;
  readonly baseUrl?: string | undefined;
  readonly auth: PiProviderAuth;
  getModels(): readonly PiChatModel[];
  getAllModels?(): readonly PiAnyModel[];
  getDefaultModelId?(): string | undefined;
}

export interface PiCatalogue {
  getProviders(): readonly PiProvider[];
  getProvider(id: string): PiProvider | undefined;
}

export interface ProviderAuthSnapshot {
  readonly apiKey?: Readonly<{
    name: string;
    interactiveLogin: boolean;
  }> | undefined;
  readonly oauth?: Readonly<{
    name: string;
    isSubscription: boolean;
    loginLabel?: string | undefined;
    signedInLabel?: string | undefined;
  }> | undefined;
}

export interface ProviderSnapshot {
  readonly id: string;
  readonly name: string;
  readonly auth: ProviderAuthSnapshot;
  readonly models: readonly PiAnyModel[];
  readonly defaultModelId?: string | undefined;
}

export interface CatalogueSnapshot {
  readonly revision: number;
  readonly providers: readonly ProviderSnapshot[];
}

export type CatalogueSource = PiCatalogue | CatalogueSnapshot;

export function getModelType(model: PiAnyModel): PiModelType {
  return model.type ?? "chat";
}

export function isChatModel(model: PiAnyModel): model is PiChatModel {
  return getModelType(model) === "chat";
}

export function isImageModel(model: PiAnyModel): model is PiImageModel {
  return getModelType(model) === "image";
}

export function isClassifierModel(model: PiAnyModel): model is PiClassifierModel {
  return getModelType(model) === "classifier";
}

const VALID_THINKING_LEVELS: ReadonlySet<string> = new Set(PI_THINKING_LEVELS);

export function getSupportedThinkingLevels(model: PiChatModel): readonly PiThinkingLevel[] {
  if (Array.isArray(model.supportedThinkingLevels)) {
    const seen = new Set<PiThinkingLevel>();
    const normalized: PiThinkingLevel[] = [];
    for (const level of model.supportedThinkingLevels) {
      if (typeof level !== "string" || !VALID_THINKING_LEVELS.has(level)) continue;
      const typed = level as PiThinkingLevel;
      if (seen.has(typed)) continue;
      seen.add(typed);
      normalized.push(typed);
    }
    return Object.freeze(normalized);
  }
  if (!model.reasoning) return Object.freeze(["off"] as const);
  const supported = PI_THINKING_LEVELS.filter(level => {
    const mapped = model.thinkingLevelMap?.[level];
    if (mapped === null) return false;
    if (level === "xhigh" || level === "max") return mapped !== undefined;
    return true;
  });
  return Object.freeze(supported);
}
