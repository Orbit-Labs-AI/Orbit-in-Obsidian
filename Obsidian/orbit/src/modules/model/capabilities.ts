import {
  getModelType,
  getSupportedThinkingLevels,
  isChatModel,
  isImageModel,
  type CatalogueSnapshot,
  type CatalogueSource,
  type PiAnyModel,
  type PiChatModel,
  type PiCostTier,
  type PiImageInputLimits,
  type PiImageResizeOptions,
  type PiInputLimits,
  type PiModelCost,
  type PiProvider,
  type PiThinkingLevel,
  type PiThinkingLevelMap,
  type ProviderAuthSnapshot,
  type ProviderSnapshot,
} from "./pi-port.ts";
import { supportsHardOutputTokenLimit } from "./policy.ts";
import { refuse } from "./reasons.ts";
import type {
  AnswerLimitRequest,
  AnswerLimitResult,
  AttachmentCheckResult,
  AttachmentDescriptor,
  AuthMethodKind,
  ThinkingValidationResult,
} from "./types.ts";

function cloneResize(resize: PiImageResizeOptions | undefined): PiImageResizeOptions | undefined {
  if (!resize) return undefined;
  return Object.freeze({
    ...(resize.maxWidth !== undefined ? { maxWidth: resize.maxWidth } : {}),
    ...(resize.maxHeight !== undefined ? { maxHeight: resize.maxHeight } : {}),
    ...(resize.maxBytes !== undefined ? { maxBytes: resize.maxBytes } : {}),
    ...(resize.jpegQuality !== undefined ? { jpegQuality: resize.jpegQuality } : {}),
  });
}

function cloneImageLimits(images: PiImageInputLimits | undefined): PiImageInputLimits | undefined {
  if (!images) return undefined;
  const resize = cloneResize(images.resize);
  return Object.freeze({
    ...(resize !== undefined ? { resize } : {}),
    ...(images.maxPerMessage !== undefined ? { maxPerMessage: images.maxPerMessage } : {}),
    ...(images.maxPerRequest !== undefined ? { maxPerRequest: images.maxPerRequest } : {}),
  });
}

function cloneInputLimits(limits: PiInputLimits | undefined): PiInputLimits | undefined {
  if (!limits) return undefined;
  const images = cloneImageLimits(limits.images);
  return Object.freeze({
    ...(limits.maxRequestBytes !== undefined ? { maxRequestBytes: limits.maxRequestBytes } : {}),
    ...(images !== undefined ? { images } : {}),
  });
}

function cloneCost(cost: PiModelCost): PiModelCost {
  const tiers: readonly PiCostTier[] | undefined = cost.tiers
    ? Object.freeze(cost.tiers.map(t => Object.freeze({
        input: t.input,
        output: t.output,
        cacheRead: t.cacheRead,
        cacheWrite: t.cacheWrite,
        inputTokensAbove: t.inputTokensAbove,
      })))
    : undefined;
  return Object.freeze({
    input: cost.input,
    output: cost.output,
    cacheRead: cost.cacheRead,
    cacheWrite: cost.cacheWrite,
    ...(cost.imageOutput !== undefined ? { imageOutput: cost.imageOutput } : {}),
    ...(tiers !== undefined ? { tiers } : {}),
  });
}

function cloneThinkingLevelMap(map: PiThinkingLevelMap | undefined): PiThinkingLevelMap | undefined {
  if (!map) return undefined;
  return Object.freeze({
    ...(map.off !== undefined ? { off: map.off } : {}),
    ...(map.minimal !== undefined ? { minimal: map.minimal } : {}),
    ...(map.low !== undefined ? { low: map.low } : {}),
    ...(map.medium !== undefined ? { medium: map.medium } : {}),
    ...(map.high !== undefined ? { high: map.high } : {}),
    ...(map.xhigh !== undefined ? { xhigh: map.xhigh } : {}),
    ...(map.max !== undefined ? { max: map.max } : {}),
  });
}

export function cloneModel(model: PiAnyModel): PiAnyModel {
  const inputLimits = cloneInputLimits(model.inputLimits);
  const base = {
    id: model.id,
    name: model.name,
    api: model.api,
    provider: model.provider,
    baseUrl: model.baseUrl,
    input: Object.freeze([...model.input]),
    ...(inputLimits !== undefined ? { inputLimits } : {}),
    cost: cloneCost(model.cost),
    ...(model.rank !== undefined ? { rank: model.rank } : {}),
    ...(model.label !== undefined ? { label: model.label } : {}),
  };

  if (isImageModel(model)) {
    return Object.freeze({
      ...base,
      type: "image" as const,
      output: Object.freeze([...model.output]),
    });
  }

  if (getModelType(model) === "classifier") {
    return Object.freeze({
      ...base,
      type: "classifier" as const,
      contextWindow: (model as { readonly contextWindow: number }).contextWindow,
    });
  }

  const chat = model as PiChatModel;
  const thinkingLevelMap = cloneThinkingLevelMap(chat.thinkingLevelMap);
  return Object.freeze({
    ...base,
    type: "chat" as const,
    reasoning: Boolean(chat.reasoning),
    ...(thinkingLevelMap !== undefined ? { thinkingLevelMap } : {}),
    contextWindow: chat.contextWindow,
    maxTokens: chat.maxTokens,
  });
}

function safeProviderModels(provider: PiProvider): readonly PiAnyModel[] {
  try {
    const raw = provider.getAllModels ? provider.getAllModels() : provider.getModels();
    return Object.freeze(raw.map(cloneModel));
  } catch {
    return Object.freeze([]);
  }
}

function safeDefaultModelId(provider: PiProvider, models: readonly PiAnyModel[]): string | undefined {
  try {
    const candidate = provider.getDefaultModelId?.();
    if (!candidate) return undefined;
    return models.some(m => m.id === candidate) ? candidate : undefined;
  } catch {
    return undefined;
  }
}

function projectProviderAuth(provider: PiProvider): ProviderAuthSnapshot {
  const apiKey = provider.auth.apiKey
    ? Object.freeze({
        name: provider.auth.apiKey.name,
        interactiveLogin: typeof provider.auth.apiKey.login === "function",
      })
    : undefined;
  const oauth = provider.auth.oauth
    ? Object.freeze({
        name: provider.auth.oauth.name,
        isSubscription: Boolean(provider.auth.oauth.isSubscription),
        ...(provider.auth.oauth.loginLabel !== undefined ? { loginLabel: provider.auth.oauth.loginLabel } : {}),
        ...(provider.auth.oauth.signedInLabel !== undefined ? { signedInLabel: provider.auth.oauth.signedInLabel } : {}),
      })
    : undefined;
  return Object.freeze({
    ...(apiKey !== undefined ? { apiKey } : {}),
    ...(oauth !== undefined ? { oauth } : {}),
  });
}

export function projectPiProvider(provider: PiProvider): ProviderSnapshot {
  const models = safeProviderModels(provider);
  const defaultModelId = safeDefaultModelId(provider, models);
  return Object.freeze({
    id: provider.id,
    name: provider.name,
    ...(provider.baseUrl !== undefined ? { baseUrl: provider.baseUrl } : {}),
    auth: projectProviderAuth(provider),
    models,
    ...(defaultModelId !== undefined ? { defaultModelId } : {}),
  });
}

function isCatalogueSnapshot(source: CatalogueSource): source is CatalogueSnapshot {
  return "providers" in source && Array.isArray(source.providers);
}

export function projectPiCatalogue(source: CatalogueSource, revision?: number): CatalogueSnapshot {
  if (isCatalogueSnapshot(source)) {
    const providers = source.providers.map(p => {
      const models = Object.freeze(p.models.map(cloneModel));
      const defaultModelId = p.defaultModelId && models.some(m => m.id === p.defaultModelId)
        ? p.defaultModelId
        : undefined;
      return Object.freeze({
        id: p.id,
        name: p.name,
        ...(p.baseUrl !== undefined ? { baseUrl: p.baseUrl } : {}),
        auth: Object.freeze({
          ...(p.auth.apiKey !== undefined ? { apiKey: Object.freeze({ ...p.auth.apiKey }) } : {}),
          ...(p.auth.oauth !== undefined ? { oauth: Object.freeze({ ...p.auth.oauth }) } : {}),
        }),
        models,
        ...(defaultModelId !== undefined ? { defaultModelId } : {}),
      });
    });
    return Object.freeze({
      revision: revision ?? source.revision,
      providers: Object.freeze(providers),
    });
  }

  return Object.freeze({
    revision: revision ?? 0,
    providers: Object.freeze(source.getProviders().map(projectPiProvider)),
  });
}

export function validateThinkingLevel(
  model: PiChatModel,
  requested: PiThinkingLevel | undefined,
): ThinkingValidationResult {
  const supported = getSupportedThinkingLevels(model);
  if (requested === undefined) {
    const fallback = supported.includes("off") ? "off" : supported[0];
    if (!fallback) {
      return Object.freeze({ ...refuse("unsupported-thinking-level"), supported });
    }
    return Object.freeze({
      ok: true as const,
      level: fallback,
      explicit: false,
      supported,
    });
  }
  if (!supported.includes(requested)) {
    return Object.freeze({ ...refuse("unsupported-thinking-level"), supported });
  }
  return Object.freeze({
    ok: true as const,
    level: requested,
    explicit: true,
    supported,
  });
}

export function checkAttachments(
  model: PiAnyModel,
  attachments: readonly AttachmentDescriptor[],
  requestBytes?: number,
): AttachmentCheckResult {
  if (!isChatModel(model)) {
    return refuse("model-type-mismatch");
  }
  const supportsImage = model.input.includes("image");
  const imagesByMessage = new Map<number, number>();
  let totalImages = 0;
  let attachmentBytes = 0;

  for (const item of attachments) {
    if (item.bytes !== undefined) {
      if (!Number.isFinite(item.bytes) || item.bytes < 0) return refuse("invalid-selection");
      attachmentBytes += item.bytes;
    }
    if (item.kind === "file") {
      return refuse("unsupported-attachment-kind");
    }
    if (item.kind === "image") {
      if (!supportsImage) return refuse("image-attachment-unsupported");
      totalImages += 1;
      const idx = item.messageIndex ?? 0;
      const count = (imagesByMessage.get(idx) ?? 0) + 1;
      imagesByMessage.set(idx, count);
    }
  }

  const imageLimits = model.inputLimits?.images;
  if (imageLimits?.maxPerMessage !== undefined) {
    for (const count of imagesByMessage.values()) {
      if (count > imageLimits.maxPerMessage) return refuse("too-many-images-per-message");
    }
  }
  if (imageLimits?.maxPerRequest !== undefined && totalImages > imageLimits.maxPerRequest) {
    return refuse("too-many-images-per-request");
  }

  if (requestBytes !== undefined && (!Number.isFinite(requestBytes) || requestBytes < 0)) {
    return refuse("invalid-selection");
  }

  const maxRequestBytes = model.inputLimits?.maxRequestBytes;
  if (maxRequestBytes !== undefined) {
    const effectiveBytes = requestBytes ?? attachmentBytes;
    if (effectiveBytes > maxRequestBytes) return refuse("request-bytes-exceeded");
  }

  const resizeHint = cloneResize(imageLimits?.resize);
  return Object.freeze({
    ok: true as const,
    imageCount: totalImages,
    ...(resizeHint !== undefined ? { resizeHint } : {}),
  });
}

export function resolveAnswerLimit(
  model: PiChatModel,
  method: AuthMethodKind,
  providerId: string,
  request?: AnswerLimitRequest,
): AnswerLimitResult {
  const guidance = request?.guidance ?? "as-needed";
  const modelMaxTokens = model.maxTokens;
  const requested = request?.maxOutputTokens;

  if (requested === undefined) {
    return Object.freeze({
      ok: true as const,
      limit: Object.freeze({
        mode: "guidance" as const,
        maxOutputTokens: null,
        modelMaxTokens,
        guidance,
      }),
    });
  }

  if (!Number.isInteger(requested) || requested < 1) {
    return refuse("invalid-output-token-limit");
  }

  if (modelMaxTokens > 0 && requested > modelMaxTokens) {
    return refuse("output-token-limit-exceeded");
  }

  if (!supportsHardOutputTokenLimit(providerId, method)) {
    return refuse("hard-output-limit-unsupported");
  }

  return Object.freeze({
    ok: true as const,
    limit: Object.freeze({
      mode: "enforced" as const,
      maxOutputTokens: requested,
      modelMaxTokens,
      guidance,
    }),
  });
}
