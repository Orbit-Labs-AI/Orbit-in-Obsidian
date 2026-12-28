export type PiThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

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
  readonly input: readonly PiInputModality[];
  readonly inputLimits?: PiInputLimits | undefined;
  readonly cost: PiModelCost;
  readonly rank?: number | undefined;
  readonly label?: string | undefined;
}

export interface PiChatModel extends PiBaseModel {
  readonly type?: "chat" | undefined;
  readonly reasoning: boolean;
  readonly supportedThinkingLevels: readonly PiThinkingLevel[];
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

function copyResize(resize: PiImageResizeOptions): PiImageResizeOptions {
  const { maxWidth, maxHeight, maxBytes, jpegQuality } = resize;
  return Object.freeze({
    ...(maxWidth !== undefined ? { maxWidth } : {}),
    ...(maxHeight !== undefined ? { maxHeight } : {}),
    ...(maxBytes !== undefined ? { maxBytes } : {}),
    ...(jpegQuality !== undefined ? { jpegQuality } : {}),
  });
}

function copyInputLimits({ maxRequestBytes, images }: PiInputLimits): PiInputLimits {
  return Object.freeze({
    ...(maxRequestBytes !== undefined ? { maxRequestBytes } : {}),
    ...(images ? { images: Object.freeze({
      ...(images.resize ? { resize: copyResize(images.resize) } : {}),
      ...(images.maxPerMessage !== undefined ? { maxPerMessage: images.maxPerMessage } : {}),
      ...(images.maxPerRequest !== undefined ? { maxPerRequest: images.maxPerRequest } : {}),
    }) } : {}),
  });
}

function copyRates({ input, output, cacheRead, cacheWrite }: PiCostRates): PiCostRates {
  return { input, output, cacheRead, cacheWrite };
}

function copyCost(cost: PiModelCost): PiModelCost {
  return Object.freeze({
    ...copyRates(cost),
    ...(cost.imageOutput !== undefined ? { imageOutput: cost.imageOutput } : {}),
    ...(cost.tiers ? { tiers: Object.freeze(cost.tiers.map(tier =>
      Object.freeze({ ...copyRates(tier), inputTokensAbove: tier.inputTokensAbove }))) } : {}),
  });
}

function copyModel(model: PiAnyModel): PiAnyModel {
  const base = {
    id: model.id,
    name: model.name,
    api: model.api,
    provider: model.provider,
    input: Object.freeze([...model.input]),
    ...(model.inputLimits ? { inputLimits: copyInputLimits(model.inputLimits) } : {}),
    cost: copyCost(model.cost),
    ...(model.rank !== undefined ? { rank: model.rank } : {}),
    ...(model.label !== undefined ? { label: model.label } : {}),
  };
  if (isImageModel(model)) {
    return Object.freeze({ ...base, type: "image" as const, output: Object.freeze([...model.output]) });
  }
  if (isClassifierModel(model)) {
    return Object.freeze({ ...base, type: "classifier" as const, contextWindow: model.contextWindow });
  }
  return Object.freeze({
    ...base,
    type: "chat" as const,
    reasoning: model.reasoning,
    supportedThinkingLevels: Object.freeze([...model.supportedThinkingLevels]),
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
  });
}

function copyAuth({ apiKey, oauth }: ProviderAuthSnapshot): ProviderAuthSnapshot {
  return Object.freeze({
    ...(apiKey ? { apiKey: Object.freeze({ name: apiKey.name, interactiveLogin: apiKey.interactiveLogin }) } : {}),
    ...(oauth ? { oauth: Object.freeze({
      name: oauth.name,
      isSubscription: oauth.isSubscription,
      ...(oauth.loginLabel !== undefined ? { loginLabel: oauth.loginLabel } : {}),
      ...(oauth.signedInLabel !== undefined ? { signedInLabel: oauth.signedInLabel } : {}),
    }) } : {}),
  });
}

export function projectCatalogue({ revision, providers }: CatalogueSnapshot): CatalogueSnapshot {
  return Object.freeze({
    revision,
    providers: Object.freeze(providers.map(({ id, name, auth, models, defaultModelId }) => Object.freeze({
      id,
      name,
      auth: copyAuth(auth),
      models: Object.freeze(models.map(copyModel)),
      ...(defaultModelId !== undefined && models.some(model => model.id === defaultModelId) ? { defaultModelId } : {}),
    }))),
  });
}
