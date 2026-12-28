import assert from "node:assert/strict";
import test from "node:test";
import {
  checkAttachments,
  getSupportedThinkingLevels,
  projectPiCatalogue,
  resolveAnswerLimit,
  validateThinkingLevel,
} from "../../../src/modules/model/index.ts";
import { createSyntheticCatalogue, SAMPLE_MODELS } from "./fixtures.ts";

test("getSupportedThinkingLevels mirrors Pi AI reasoning and thinkingLevelMap rules", () => {
  assert.deepEqual(getSupportedThinkingLevels(SAMPLE_MODELS.openaiFastTextOnly), ["off"]);
  assert.deepEqual(getSupportedThinkingLevels(SAMPLE_MODELS.openaiChat), ["off", "low", "medium", "high", "xhigh"]);
  assert.deepEqual(getSupportedThinkingLevels(SAMPLE_MODELS.anthropicAlwaysThink), ["low", "medium", "high", "max"]);
  assert.deepEqual(getSupportedThinkingLevels(SAMPLE_MODELS.googleText), ["off", "minimal", "low", "medium", "high"]);
});

test("validateThinkingLevel refuses unsupported levels without silent clamping or downgrade", () => {
  const nonReasoning = validateThinkingLevel(SAMPLE_MODELS.openaiFastTextOnly, "low");
  assert.equal(nonReasoning.ok, false);
  assert.equal(nonReasoning.code, "unsupported-thinking-level");
  assert.deepEqual(nonReasoning.supported, ["off"]);

  const mappedNull = validateThinkingLevel(SAMPLE_MODELS.openaiChat, "minimal");
  assert.equal(mappedNull.ok, false);
  assert.equal(mappedNull.code, "unsupported-thinking-level");
  assert.deepEqual(mappedNull.supported, ["off", "low", "medium", "high", "xhigh"]);

  const missingMax = validateThinkingLevel(SAMPLE_MODELS.openaiChat, "max");
  assert.equal(missingMax.ok, false);
  assert.equal(missingMax.code, "unsupported-thinking-level");

  const alwaysThinkOff = validateThinkingLevel(SAMPLE_MODELS.anthropicAlwaysThink, "off");
  assert.equal(alwaysThinkOff.ok, false);
  assert.equal(alwaysThinkOff.code, "unsupported-thinking-level");
  assert.deepEqual(alwaysThinkOff.supported, ["low", "medium", "high", "max"]);

  const valid = validateThinkingLevel(SAMPLE_MODELS.anthropicAlwaysThink, "max");
  assert.equal(valid.ok, true);
  assert.equal(valid.level, "max");
  assert.equal(valid.explicit, true);

  const defaultAlwaysThink = validateThinkingLevel(SAMPLE_MODELS.anthropicAlwaysThink, undefined);
  assert.equal(defaultAlwaysThink.ok, true);
  assert.equal(defaultAlwaysThink.level, "low");
  assert.equal(defaultAlwaysThink.explicit, false);
});

test("checkAttachments enforces modality, image counts, request bytes and rejects unextracted files", () => {
  const textOnlyWithImage = checkAttachments(SAMPLE_MODELS.openaiFastTextOnly, [{ kind: "image", bytes: 1024 }]);
  assert.equal(textOnlyWithImage.ok, false);
  assert.equal(textOnlyWithImage.code, "image-attachment-unsupported");

  const rawFile = checkAttachments(SAMPLE_MODELS.openaiChat, [{ kind: "file", mimeType: "application/pdf", bytes: 2048 }]);
  assert.equal(rawFile.ok, false);
  assert.equal(rawFile.code, "unsupported-attachment-kind");

  const tooManyPerMsg = checkAttachments(SAMPLE_MODELS.anthropicAlwaysThink, [
    { kind: "image", messageIndex: 0, bytes: 100 },
    { kind: "image", messageIndex: 0, bytes: 100 },
    { kind: "image", messageIndex: 0, bytes: 100 },
  ]);
  assert.equal(tooManyPerMsg.ok, false);
  assert.equal(tooManyPerMsg.code, "too-many-images-per-message");

  const tooManyTotal = checkAttachments(SAMPLE_MODELS.anthropicAlwaysThink, [
    { kind: "image", messageIndex: 0, bytes: 100 },
    { kind: "image", messageIndex: 0, bytes: 100 },
    { kind: "image", messageIndex: 1, bytes: 100 },
    { kind: "image", messageIndex: 1, bytes: 100 },
    { kind: "image", messageIndex: 2, bytes: 100 },
  ]);
  assert.equal(tooManyTotal.ok, false);
  assert.equal(tooManyTotal.code, "too-many-images-per-request");

  const tooLarge = checkAttachments(SAMPLE_MODELS.anthropicAlwaysThink, [{ kind: "image", bytes: 1_000 }], 10_000_001);
  assert.equal(tooLarge.ok, false);
  assert.equal(tooLarge.code, "request-bytes-exceeded");

  const accepted = checkAttachments(SAMPLE_MODELS.openaiChat, [
    { kind: "text", bytes: 500 },
    { kind: "image", messageIndex: 0, bytes: 50_000 },
  ]);
  assert.equal(accepted.ok, true);
  assert.deepEqual(accepted.resizeHint, { maxWidth: 2048, maxHeight: 2048, maxBytes: 4_000_000, jpegQuality: 85 });

  const nonChat = checkAttachments(SAMPLE_MODELS.openaiClassifier, [{ kind: "text", bytes: 100 }]);
  assert.equal(nonChat.ok, false);
  assert.equal(nonChat.code, "model-type-mismatch");
});

test("resolveAnswerLimit separates hard output caps from guidance and enforces provider limits", () => {
  const defaultLimit = resolveAnswerLimit(SAMPLE_MODELS.openaiChat, "api-key", "openai");
  assert.equal(defaultLimit.ok, true);
  assert.equal(defaultLimit.limit.mode, "guidance");
  assert.equal(defaultLimit.limit.maxOutputTokens, null);
  assert.equal(defaultLimit.limit.modelMaxTokens, 32_768);
  assert.equal(defaultLimit.limit.guidance, "as-needed");

  const enforced = resolveAnswerLimit(SAMPLE_MODELS.openaiChat, "api-key", "openai", {
    maxOutputTokens: 4_096,
    guidance: "short",
  });
  assert.equal(enforced.ok, true);
  assert.equal(enforced.limit.mode, "enforced");
  assert.equal(enforced.limit.maxOutputTokens, 4_096);
  assert.equal(enforced.limit.guidance, "short");

  const invalidZero = resolveAnswerLimit(SAMPLE_MODELS.openaiChat, "api-key", "openai", { maxOutputTokens: 0 });
  assert.equal(invalidZero.ok, false);
  assert.equal(invalidZero.code, "invalid-output-token-limit");

  const invalidFloat = resolveAnswerLimit(SAMPLE_MODELS.openaiChat, "api-key", "openai", { maxOutputTokens: 100.5 });
  assert.equal(invalidFloat.ok, false);
  assert.equal(invalidFloat.code, "invalid-output-token-limit");

  const exceedsCatalog = resolveAnswerLimit(SAMPLE_MODELS.openaiChat, "api-key", "openai", { maxOutputTokens: 32_769 });
  assert.equal(exceedsCatalog.ok, false);
  assert.equal(exceedsCatalog.code, "output-token-limit-exceeded");

  const oauthHardCapRefused = resolveAnswerLimit(SAMPLE_MODELS.openaiChat, "oauth-subscription", "openai", {
    maxOutputTokens: 2_048,
  });
  assert.equal(oauthHardCapRefused.ok, false);
  assert.equal(oauthHardCapRefused.code, "hard-output-limit-unsupported");

  const oauthGuidanceOnly = resolveAnswerLimit(SAMPLE_MODELS.openaiChat, "oauth-subscription", "openai", {
    guidance: "thorough",
  });
  assert.equal(oauthGuidanceOnly.ok, true);
  assert.equal(oauthGuidanceOnly.limit.mode, "guidance");
  assert.equal(oauthGuidanceOnly.limit.maxOutputTokens, null);
  assert.equal(oauthGuidanceOnly.limit.guidance, "thorough");
});

test("projectPiCatalogue produces structuredClone-safe plain data and isolates throwing providers", () => {
  const base = createSyntheticCatalogue();
  const throwingProvider = {
    id: "broken",
    name: "Broken",
    auth: { apiKey: { name: "Broken key", login: async () => ({ type: "api_key" }) } },
    getModels() {
      throw new Error("boom");
    },
    getDefaultModelId() {
      throw new Error("boom");
    },
  };
  const catalogue = {
    getProviders: () => [...base.getProviders(), throwingProvider],
    getProvider: (id: string) => (id === "broken" ? throwingProvider : base.getProvider(id)),
  };

  const snapshot = projectPiCatalogue(catalogue, 7);
  const cloned = structuredClone(snapshot);
  assert.equal(cloned.revision, 7);
  const broken = cloned.providers.find(p => p.id === "broken");
  assert.ok(broken);
  assert.deepEqual(broken.models, []);
  assert.equal(broken.defaultModelId, undefined);
  const openai = cloned.providers.find(p => p.id === "openai");
  assert.ok(openai);
  assert.equal(openai.auth.apiKey?.interactiveLogin, true);
  assert.equal(openai.auth.oauth?.isSubscription, true);
  assert.equal(openai.models.length, 3);
});

test("resolveAnswerLimit states host-payload enforcement scope including thinking and refuses unverified routes or below-minimum caps", () => {
  const guidance = resolveAnswerLimit(SAMPLE_MODELS.openaiChat, "api-key", "openai");
  assert.equal(guidance.ok, true);
  assert.equal(guidance.limit.enforcement, "guidance-only");
  assert.equal(guidance.limit.includesThinking, false);

  const enforced = resolveAnswerLimit(SAMPLE_MODELS.anthropicAlwaysThink, "api-key", "anthropic", {
    maxOutputTokens: 2_048,
  }, "high");
  assert.equal(enforced.ok, true);
  assert.equal(enforced.limit.mode, "enforced");
  assert.equal(enforced.limit.enforcement, "host-payload-required");
  assert.equal(enforced.limit.includesThinking, true);

  const belowOpenAiMin = resolveAnswerLimit(SAMPLE_MODELS.openaiChat, "api-key", "openai", {
    maxOutputTokens: 8,
  }, "high");
  assert.equal(belowOpenAiMin.ok, false);
  assert.equal(belowOpenAiMin.code, "hard-output-limit-unsupported");

  const unverifiedRoute = resolveAnswerLimit(SAMPLE_MODELS.bedrockChat, "api-key", "amazon-bedrock", {
    maxOutputTokens: 1_024,
  });
  assert.equal(unverifiedRoute.ok, false);
  assert.equal(unverifiedRoute.code, "hard-output-limit-unsupported");
});

test("worker-provided supportedThinkingLevels cross as plain data and transport URLs are stripped from projected snapshots", () => {
  const workerModel = {
    id: "worker-chat",
    name: "Worker Chat",
    api: "openai-responses",
    provider: "openai",
    baseUrl: "https://user:pass@proxy.example.invalid/v1?api_key=SYNTHETIC-URL-SECRET#frag",
    reasoning: true,
    supportedThinkingLevels: ["low", "high"] as const,
    input: ["text"] as const,
    cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 16_384,
  };
  assert.deepEqual(getSupportedThinkingLevels(workerModel), ["low", "high"]);
  const refusedMedium = validateThinkingLevel(workerModel, "medium");
  assert.equal(refusedMedium.ok, false);
  assert.equal(refusedMedium.code, "unsupported-thinking-level");
  assert.deepEqual(refusedMedium.supported, ["low", "high"]);

  const snapshot = projectPiCatalogue({
    revision: 3,
    providers: [
      {
        id: "openai",
        name: "OpenAI",
        auth: { apiKey: { name: "OpenAI API key", interactiveLogin: true } },
        models: [workerModel],
      },
    ],
  });
  const serialized = JSON.stringify(snapshot);
  assert.equal(serialized.includes("SYNTHETIC-URL-SECRET"), false);
  assert.equal(serialized.includes("proxy.example.invalid"), false);
  assert.equal(serialized.includes("user:pass"), false);
  assert.equal(serialized.includes("baseUrl"), false);
});
