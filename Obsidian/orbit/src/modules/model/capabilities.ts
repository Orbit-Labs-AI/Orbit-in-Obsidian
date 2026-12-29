import {
  isChatModel,
  type PiAnyModel,
  type PiChatModel,
  type PiThinkingLevel,
} from "../../shared/model/catalogue.ts";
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

const OPENAI_RESPONSES_MIN_OUTPUT_TOKENS = 16;
const ANTHROPIC_BUDGET_MIN_OUTPUT_TOKENS = 1025;
export const GOOGLE_ANSWER_ROOM = 1_024;
export const GOOGLE_LEAST_THINKING = 512;

export function minEnforcedOutputTokens(
  model: Pick<PiChatModel, "api" | "reasoning" | "supportedThinkingLevels">,
  thinkingLevel?: PiThinkingLevel,
): number {
  if (model.api === "openai-responses") return OPENAI_RESPONSES_MIN_OUTPUT_TOKENS;
  if (thinkingLevel === undefined || thinkingLevel === "off") return 1;
  if (model.api === "google-generative-ai") return GOOGLE_ANSWER_ROOM + GOOGLE_LEAST_THINKING;
  if (model.api === "anthropic-messages" && model.reasoning && !model.supportedThinkingLevels.includes("max")) return ANTHROPIC_BUDGET_MIN_OUTPUT_TOKENS;
  return 1;
}

export function validateThinkingLevel(
  model: PiChatModel,
  requested: PiThinkingLevel | undefined,
): ThinkingValidationResult {
  const supported = model.supportedThinkingLevels;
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

  return Object.freeze({
    ok: true as const,
    imageCount: totalImages,
    ...(imageLimits?.resize ? { resizeHint: imageLimits.resize } : {}),
  });
}

export function resolveAnswerLimit(
  model: PiChatModel,
  method: AuthMethodKind,
  providerId: string,
  request?: AnswerLimitRequest,
  thinkingLevel?: PiThinkingLevel,
): AnswerLimitResult {
  const guidance = request?.guidance ?? "as-needed";
  const modelMaxTokens = model.maxTokens;
  const requested = request?.maxOutputTokens;

  if (requested === undefined) {
    return Object.freeze({
      ok: true as const,
      limit: Object.freeze({
        mode: "guidance" as const,
        enforcement: "guidance-only" as const,
        includesThinking: false,
        maxOutputTokens: null,
        modelMaxTokens,
        guidance,
      }),
    });
  }

  if (!Number.isInteger(requested) || requested < 1) {
    return refuse("invalid-output-token-limit");
  }

  if (!Number.isInteger(modelMaxTokens) || modelMaxTokens < 1) {
    return refuse("hard-output-limit-unsupported");
  }

  if (requested > modelMaxTokens) {
    return refuse("output-token-limit-exceeded");
  }

  if (!supportsHardOutputTokenLimit(providerId, method, model.api)) {
    return refuse("hard-output-limit-unsupported");
  }

  if (requested < minEnforcedOutputTokens(model, thinkingLevel)) {
    return refuse("hard-output-limit-unsupported");
  }

  return Object.freeze({
    ok: true as const,
    limit: Object.freeze({
      mode: "enforced" as const,
      enforcement: "host-payload-required" as const,
      includesThinking: true,
      maxOutputTokens: requested,
      modelMaxTokens,
      guidance,
    }),
  });
}
