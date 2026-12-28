import {
  checkAttachments,
  projectPiCatalogue,
  projectPiProvider,
  resolveAnswerLimit,
  validateThinkingLevel,
} from "./capabilities.ts";
import {
  getModelType,
  getSupportedThinkingLevels,
  isChatModel,
  type CatalogueSnapshot,
  type CatalogueSource,
  type PiAnyModel,
  type PiImageInputLimits,
  type PiImageResizeOptions,
  type PiInputLimits,
  type PiModelCost,
  type PiThinkingLevel,
  type ProviderSnapshot,
} from "./pi-port.ts";
import {
  evaluateProviderPolicy,
  excludesClassifierModelsForAuth,
} from "./policy.ts";
import { isRefusalCode, reasonFor, refuse } from "./reasons.ts";
import type {
  AccountActionResult,
  AccountInput,
  AccountStatus,
  AccountSummary,
  AnswerLimitRequest,
  AttachmentDescriptor,
  AuthMethodKind,
  ConnectApiKeyRequest,
  HandleValidationResult,
  HostActionCapabilities,
  ListModelsOptions,
  ModelCapability,
  ModelCapabilityAdapter,
  ModelHostPort,
  ModelSelectionRequest,
  ProviderCapability,
  Refusal,
  RefusalCode,
  ResolvedAnswerLimit,
  ResolvedModelHandle,
  RevokeAccountResult,
  SelectionResult,
  StartSignInRequest,
} from "./types.ts";

const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const SECRET_REF_PATTERN = /^[a-z0-9-]+$/;
const VALID_METHODS: ReadonlySet<string> = new Set(["api-key", "oauth-subscription", "oauth", "ambient"]);
const VALID_STATUSES: ReadonlySet<string> = new Set([
  "ready",
  "expired",
  "revoked",
  "unavailable",
  "missing-secret",
  "error",
]);

interface CachedSnapshot {
  readonly source: CatalogueSnapshot;
  readonly revision: number;
  readonly snapshot: CatalogueSnapshot;
  readonly byProviderId: ReadonlyMap<string, ProviderSnapshot>;
}

interface BoundHandleRecord {
  readonly handle: ResolvedModelHandle;
  readonly attachments?: readonly AttachmentDescriptor[] | undefined;
  readonly requestBytes?: number | undefined;
  readonly answerLimitRequest?: AnswerLimitRequest | undefined;
}

function isConcreteId(value: unknown): value is string {
  return typeof value === "string"
    && value.length > 0
    && value === value.trim()
    && !UNSAFE_TEXT.test(value);
}

function isValidSecretRef(value: string): boolean {
  return value.length > 0 && value.length <= 128 && SECRET_REF_PATTERN.test(value);
}

function isCatalogueSnapshot(source: CatalogueSource): source is CatalogueSnapshot {
  return "providers" in source && Array.isArray(source.providers);
}

function randomOpaqueToken(): string {
  const cryptoObj = globalThis.crypto;
  if (typeof cryptoObj?.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof cryptoObj?.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

function statusToRefusal(status: AccountStatus): RefusalCode {
  switch (status) {
    case "revoked":
      return "account-revoked";
    case "expired":
      return "account-expired";
    case "missing-secret":
      return "account-secret-missing";
    case "unavailable":
    case "error":
      return "account-unavailable";
    case "ready":
      return "account-unavailable";
  }
}

function sanitizeAccount(input: AccountInput | undefined): AccountSummary | undefined {
  if (!input || typeof input !== "object") return undefined;
  if (!isConcreteId(input.accountId) || !isConcreteId(input.providerId) || !isConcreteId(input.label)) {
    return undefined;
  }
  if (!VALID_METHODS.has(input.method) || !VALID_STATUSES.has(input.status)) return undefined;
  if (!Number.isInteger(input.revision) || input.revision < 0) return undefined;

  const secretRef = typeof input.secretRef === "string" && isValidSecretRef(input.secretRef)
    ? input.secretRef
    : undefined;
  const statusReason = input.status !== "ready"
    ? reasonFor(statusToRefusal(input.status))
    : undefined;
  const allowedModelIds = Array.isArray(input.allowedModelIds)
    ? Object.freeze(input.allowedModelIds.filter(isConcreteId))
    : undefined;

  return Object.freeze({
    accountId: input.accountId,
    providerId: input.providerId,
    label: input.label,
    method: input.method,
    status: input.status,
    revision: input.revision,
    ...(statusReason !== undefined ? { statusReason } : {}),
    ...(secretRef !== undefined ? { secretRef } : {}),
    ...(allowedModelIds !== undefined ? { allowedModelIds } : {}),
  });
}

function cloneAttachments(
  attachments: readonly AttachmentDescriptor[] | undefined,
): readonly AttachmentDescriptor[] | undefined {
  if (attachments === undefined) return undefined;
  return Object.freeze(
    attachments.map(item =>
      Object.freeze({
        kind: item.kind,
        ...(item.mimeType !== undefined ? { mimeType: item.mimeType } : {}),
        ...(item.bytes !== undefined ? { bytes: item.bytes } : {}),
        ...(item.messageIndex !== undefined ? { messageIndex: item.messageIndex } : {}),
      }),
    ),
  );
}

function cloneAnswerLimitRequest(
  request: AnswerLimitRequest | undefined,
): AnswerLimitRequest | undefined {
  if (request === undefined) return undefined;
  return Object.freeze({
    ...(request.maxOutputTokens !== undefined ? { maxOutputTokens: request.maxOutputTokens } : {}),
    ...(request.guidance !== undefined ? { guidance: request.guidance } : {}),
  });
}

function stringArraysEqual(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function resizeEqual(
  a: PiImageResizeOptions | undefined,
  b: PiImageResizeOptions | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  return a.maxWidth === b.maxWidth
    && a.maxHeight === b.maxHeight
    && a.maxBytes === b.maxBytes
    && a.jpegQuality === b.jpegQuality;
}

function imageLimitsEqual(
  a: PiImageInputLimits | undefined,
  b: PiImageInputLimits | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  return a.maxPerMessage === b.maxPerMessage
    && a.maxPerRequest === b.maxPerRequest
    && resizeEqual(a.resize, b.resize);
}

function inputLimitsEqual(
  a: PiInputLimits | undefined,
  b: PiInputLimits | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  return a.maxRequestBytes === b.maxRequestBytes
    && imageLimitsEqual(a.images, b.images);
}

function costsEqual(a: PiModelCost | undefined, b: PiModelCost | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (
    a.input !== b.input
    || a.output !== b.output
    || a.cacheRead !== b.cacheRead
    || a.cacheWrite !== b.cacheWrite
    || a.imageOutput !== b.imageOutput
  ) {
    return false;
  }
  const aTiers = a.tiers;
  const bTiers = b.tiers;
  if (aTiers === bTiers) return true;
  if (!Array.isArray(aTiers) || !Array.isArray(bTiers) || aTiers.length !== bTiers.length) {
    return false;
  }
  for (let i = 0; i < aTiers.length; i += 1) {
    const at = aTiers[i];
    const bt = bTiers[i];
    if (!at || !bt || typeof at !== "object" || typeof bt !== "object") return false;
    if (
      at.input !== bt.input
      || at.output !== bt.output
      || at.cacheRead !== bt.cacheRead
      || at.cacheWrite !== bt.cacheWrite
      || at.inputTokensAbove !== bt.inputTokensAbove
    ) {
      return false;
    }
  }
  return true;
}

function answerLimitsEqual(
  a: ResolvedAnswerLimit | null | undefined,
  b: ResolvedAnswerLimit | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  return a.mode === b.mode
    && a.enforcement === b.enforcement
    && a.includesThinking === b.includesThinking
    && a.maxOutputTokens === b.maxOutputTokens
    && a.modelMaxTokens === b.modelMaxTokens
    && a.guidance === b.guidance;
}

function handlesEqual(a: ResolvedModelHandle, b: ResolvedModelHandle): boolean {
  return a.handleId === b.handleId
    && a.providerId === b.providerId
    && a.modelId === b.modelId
    && a.modelType === b.modelType
    && a.api === b.api
    && a.accountId === b.accountId
    && a.accountLabel === b.accountLabel
    && a.accountMethod === b.accountMethod
    && a.accountRevision === b.accountRevision
    && a.catalogueRevision === b.catalogueRevision
    && a.form === b.form
    && a.thinkingLevel === b.thinkingLevel
    && a.thinkingLevelExplicit === b.thinkingLevelExplicit
    && stringArraysEqual(a.supportedThinkingLevels, b.supportedThinkingLevels)
    && answerLimitsEqual(a.answerLimit, b.answerLimit)
    && stringArraysEqual(a.input, b.input)
    && inputLimitsEqual(a.inputLimits, b.inputLimits)
    && a.contextWindow === b.contextWindow
    && a.maxTokens === b.maxTokens
    && costsEqual(a.cost, b.cost);
}

function toModelCapability(model: PiAnyModel): ModelCapability {
  const type = getModelType(model);
  const chat = isChatModel(model) ? model : undefined;
  const contextWindow = chat
    ? chat.contextWindow
    : type === "classifier"
      ? (model as { readonly contextWindow: number }).contextWindow
      : undefined;

  return Object.freeze({
    id: model.id,
    name: model.name,
    providerId: model.provider,
    api: model.api,
    type,
    input: model.input,
    ...(model.inputLimits !== undefined ? { inputLimits: model.inputLimits } : {}),
    reasoning: chat ? chat.reasoning : false,
    supportedThinkingLevels: chat ? getSupportedThinkingLevels(chat) : Object.freeze([]),
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(chat ? { maxTokens: chat.maxTokens } : {}),
    cost: model.cost,
    ...(model.rank !== undefined ? { rank: model.rank } : {}),
    ...(model.label !== undefined ? { label: model.label } : {}),
  });
}

function filterModelsForAccount(
  host: ModelHostPort,
  account: AccountSummary,
  models: readonly PiAnyModel[],
): readonly PiAnyModel[] {
  let result = models;
  if (excludesClassifierModelsForAuth(account.providerId, account.method)) {
    result = result.filter(m => getModelType(m) !== "classifier");
  }
  if (account.allowedModelIds !== undefined) {
    const allowed = new Set(account.allowedModelIds);
    result = result.filter(m => allowed.has(m.id));
  }
  if (host.accounts.filterAccountModels) {
    const allowedKeys = new Set(result.map(m => `${m.provider}\0${getModelType(m)}\0${m.id}`));
    try {
      const filtered = host.accounts.filterAccountModels(account.accountId, result);
      result = filtered.filter(m => allowedKeys.has(`${m.provider}\0${getModelType(m)}\0${m.id}`));
    } catch {
      return Object.freeze([]);
    }
  }
  return result;
}

export function createModelCapabilityAdapter(host: ModelHostPort): ModelCapabilityAdapter {
  let cachedSnapshot: CachedSnapshot | undefined;
  let handleSeq = 0;
  const bindings = new Map<string, BoundHandleRecord>();

  function issueHandleId(): string {
    handleSeq += 1;
    return `handle:${handleSeq}:${randomOpaqueToken()}`;
  }

  function readSnapshotIndex(source: CatalogueSnapshot): CachedSnapshot {
    if (cachedSnapshot && cachedSnapshot.source === source && cachedSnapshot.revision === source.revision) {
      return cachedSnapshot;
    }
    const snapshot = projectPiCatalogue(source);
    const byProviderId = new Map<string, ProviderSnapshot>();
    for (const provider of snapshot.providers) {
      byProviderId.set(provider.id, provider);
    }
    cachedSnapshot = {
      source,
      revision: source.revision,
      snapshot,
      byProviderId,
    };
    return cachedSnapshot;
  }

  function readCatalogue(): CatalogueSnapshot {
    const source = host.catalogue;
    if (isCatalogueSnapshot(source)) {
      return readSnapshotIndex(source).snapshot;
    }
    return projectPiCatalogue(source, host.catalogueRevision);
  }

  function readProvider(providerId: string): Readonly<{
    revision: number;
    provider: ProviderSnapshot | undefined;
  }> {
    const source = host.catalogue;
    if (isCatalogueSnapshot(source)) {
      const idx = readSnapshotIndex(source);
      return { revision: idx.snapshot.revision, provider: idx.byProviderId.get(providerId) };
    }
    const revision = host.catalogueRevision ?? 0;
    try {
      const raw = source.getProvider(providerId);
      return { revision, provider: raw ? projectPiProvider(raw) : undefined };
    } catch {
      return { revision, provider: undefined };
    }
  }

  function hostActionCapabilities(): HostActionCapabilities {
    return {
      connectApiKey: typeof host.accounts.connectApiKey === "function",
      startSignIn: typeof host.accounts.startSignIn === "function",
    };
  }

  function listSafeAccounts(providerId?: string): readonly AccountSummary[] {
    let raw: readonly AccountInput[];
    try {
      raw = host.accounts.listAccounts(providerId);
    } catch {
      return Object.freeze([]);
    }
    const seen = new Set<string>();
    const out: AccountSummary[] = [];
    for (const entry of raw) {
      const safe = sanitizeAccount(entry);
      if (!safe || seen.has(safe.accountId)) continue;
      if (providerId !== undefined && safe.providerId !== providerId) continue;
      seen.add(safe.accountId);
      out.push(safe);
    }
    return Object.freeze(out);
  }

  function getSafeAccount(accountId: string): AccountSummary | undefined {
    if (!isConcreteId(accountId)) return undefined;
    let raw: AccountInput | undefined;
    try {
      raw = host.accounts.getAccount(accountId);
    } catch {
      return undefined;
    }
    const safe = sanitizeAccount(raw);
    if (!safe || safe.accountId !== accountId) return undefined;
    return safe;
  }

  function buildProviderCapability(provider: ProviderSnapshot): ProviderCapability {
    const policy = evaluateProviderPolicy(
      provider,
      host.form,
      host.secretStorage,
      host.policy,
      hostActionCapabilities(),
    );
    const providerAccounts = listSafeAccounts(provider.id);
    let chat = 0;
    let image = 0;
    let classifier = 0;
    for (const model of provider.models) {
      const type = getModelType(model);
      if (type === "chat") chat += 1;
      else if (type === "image") image += 1;
      else if (type === "classifier") classifier += 1;
    }

    return Object.freeze({
      id: provider.id,
      name: provider.name,
      verification: policy.verification,
      platformSupported: policy.platformSupported,
      authMethods: policy.authMethods,
      accountCount: providerAccounts.length,
      readyAccountCount: providerAccounts.filter(a => a.status === "ready").length,
      modelCounts: Object.freeze({ chat, image, classifier }),
      ...(provider.defaultModelId !== undefined ? { defaultModelId: provider.defaultModelId } : {}),
      ...(policy.reason !== undefined ? { reason: policy.reason } : {}),
    });
  }

  function checkConnectMethod(
    provider: ProviderSnapshot,
    method: AuthMethodKind,
  ): Refusal | null {
    const policy = evaluateProviderPolicy(
      provider,
      host.form,
      host.secretStorage,
      host.policy,
      hostActionCapabilities(),
    );
    const capability = policy.authMethods.find(m => m.method === method);
    if (!capability) return refuse("auth-method-unsupported");
    if (capability.availability !== "supported") {
      return refuse(capability.reason?.code ?? "auth-method-unsupported");
    }
    return null;
  }

  function checkExistingAccountMethod(
    provider: ProviderSnapshot,
    method: AuthMethodKind,
  ): Refusal | null {
    const policy = evaluateProviderPolicy(
      provider,
      host.form,
      host.secretStorage,
      host.policy,
    );
    const capability = policy.authMethods.find(m => m.method === method);
    if (!capability) return refuse("auth-method-unsupported");
    if (!capability.usableForExistingAccounts) {
      return refuse(capability.reason?.code ?? "auth-method-unsupported");
    }
    return null;
  }

  function inspectProviders(): readonly ProviderCapability[] {
    const snapshot = readCatalogue();
    return Object.freeze(snapshot.providers.map(buildProviderCapability));
  }

  function inspectProvider(providerId: string): ProviderCapability | undefined {
    if (!isConcreteId(providerId)) return undefined;
    const { provider } = readProvider(providerId);
    return provider ? buildProviderCapability(provider) : undefined;
  }

  function listModels(options?: ListModelsOptions): readonly ModelCapability[] {
    let account: AccountSummary | undefined;
    let targetProviderId = options?.providerId;

    if (options?.accountId !== undefined) {
      account = getSafeAccount(options.accountId);
      if (!account || account.status !== "ready") return Object.freeze([]);
      if (targetProviderId !== undefined && account.providerId !== targetProviderId) {
        return Object.freeze([]);
      }
      targetProviderId = account.providerId;
    }

    let providers: readonly ProviderSnapshot[];
    if (targetProviderId !== undefined) {
      if (!isConcreteId(targetProviderId)) return Object.freeze([]);
      const { provider } = readProvider(targetProviderId);
      providers = provider ? [provider] : [];
    } else {
      providers = readCatalogue().providers;
    }

    const out: ModelCapability[] = [];
    for (const provider of providers) {
      let models = provider.models;
      if (account) {
        if (checkExistingAccountMethod(provider, account.method) !== null) continue;
        models = filterModelsForAccount(host, account, models);
      }
      for (const model of models) {
        if (host.form === "phone" && model.api === "bedrock-converse-stream") continue;
        if (options?.type !== undefined && getModelType(model) !== options.type) continue;
        out.push(toModelCapability(model));
      }
    }
    return Object.freeze(out);
  }

  function resolveSelectionInternal(
    request: ModelSelectionRequest,
    bound?: BoundHandleRecord,
  ): SelectionResult {
    if (!isConcreteId(request.accountId)) return refuse("account-required");
    if (!isConcreteId(request.providerId) || !isConcreteId(request.modelId)) {
      return refuse("invalid-selection");
    }

    const { revision: catalogueRevision, provider } = readProvider(request.providerId);
    if (!provider) return refuse("provider-not-found");

    const account = getSafeAccount(request.accountId);
    if (!account) return refuse("account-not-found");
    if (account.providerId !== provider.id) return refuse("account-provider-mismatch");
    if (account.status !== "ready") return refuse(statusToRefusal(account.status));
    if (request.expectedAccountRevision !== undefined && account.revision !== request.expectedAccountRevision) {
      return refuse("stale-account-selection");
    }
    if (bound && account.method !== bound.handle.accountMethod) {
      return refuse("stale-account-selection");
    }
    if (request.expectedCatalogueRevision !== undefined && catalogueRevision !== request.expectedCatalogueRevision) {
      return refuse("stale-model-selection");
    }

    const methodRefusal = checkExistingAccountMethod(provider, account.method);
    if (methodRefusal) return methodRefusal;

    const expectedType = request.expectedModelType ?? "chat";
    const matchingModels = provider.models.filter(m => m.id === request.modelId);
    if (matchingModels.length === 0) {
      return refuse(bound ? "stale-model-selection" : "model-not-found");
    }

    const model = matchingModels.find(m => getModelType(m) === expectedType);
    if (!model) return refuse("model-type-mismatch");

    if (host.form === "phone" && model.api === "bedrock-converse-stream") {
      return refuse("bedrock-unsupported-on-phone");
    }

    const allowedForAccount = filterModelsForAccount(host, account, [model]);
    if (!allowedForAccount.some(m => m.id === model.id && getModelType(m) === expectedType)) {
      return refuse("model-not-available-for-account");
    }

    let thinkingLevel: PiThinkingLevel | null = null;
    let thinkingLevelExplicit = false;
    let supportedThinkingLevels: readonly PiThinkingLevel[] = Object.freeze([]);
    let resolvedLimit: ResolvedAnswerLimit | null = null;

    if (isChatModel(model)) {
      const thinking = validateThinkingLevel(model, request.thinkingLevel);
      if (!thinking.ok) {
        return Object.freeze({
          ok: false as const,
          code: thinking.code,
          text: thinking.text,
          supportedThinkingLevels: thinking.supported,
        });
      }
      thinkingLevel = thinking.level;
      thinkingLevelExplicit = thinking.explicit;
      supportedThinkingLevels = thinking.supported;

      if (request.attachments !== undefined || request.requestBytes !== undefined) {
        const attachmentCheck = checkAttachments(model, request.attachments ?? [], request.requestBytes);
        if (!attachmentCheck.ok) return attachmentCheck;
      }

      const limitResult = resolveAnswerLimit(
        model,
        account.method,
        provider.id,
        request.answerLimit,
        thinking.level,
      );
      if (!limitResult.ok) return limitResult;
      resolvedLimit = limitResult.limit;
    } else if (request.thinkingLevel !== undefined) {
      return Object.freeze({
        ...refuse("unsupported-thinking-level"),
        supportedThinkingLevels: Object.freeze([]),
      });
    } else if (request.attachments !== undefined && request.attachments.length > 0) {
      return refuse("model-type-mismatch");
    }

    const contextWindow = isChatModel(model)
      ? model.contextWindow
      : getModelType(model) === "classifier"
        ? (model as { readonly contextWindow: number }).contextWindow
        : undefined;
    const maxTokens = isChatModel(model) ? model.maxTokens : undefined;

    if (bound) {
      const prev = bound.handle;
      if (
        model.api !== prev.api
        || !stringArraysEqual(model.input, prev.input)
        || !inputLimitsEqual(model.inputLimits, prev.inputLimits)
        || thinkingLevel !== prev.thinkingLevel
        || !stringArraysEqual(supportedThinkingLevels, prev.supportedThinkingLevels)
        || !answerLimitsEqual(resolvedLimit, prev.answerLimit)
        || contextWindow !== prev.contextWindow
        || maxTokens !== prev.maxTokens
        || !costsEqual(model.cost, prev.cost)
      ) {
        return refuse("stale-model-selection");
      }
      if (host.form !== prev.form) {
        return refuse("stale-account-selection");
      }
      if (catalogueRevision === prev.catalogueRevision && account.label === prev.accountLabel) {
        return Object.freeze({ ok: true as const, handle: prev });
      }
    }

    const handle: ResolvedModelHandle = Object.freeze({
      handleId: issueHandleId(),
      providerId: provider.id,
      modelId: model.id,
      modelType: expectedType,
      api: model.api,
      accountId: account.accountId,
      accountLabel: account.label,
      accountMethod: account.method,
      accountRevision: account.revision,
      catalogueRevision,
      form: host.form,
      thinkingLevel,
      thinkingLevelExplicit: bound ? bound.handle.thinkingLevelExplicit : thinkingLevelExplicit,
      supportedThinkingLevels,
      answerLimit: resolvedLimit,
      input: model.input,
      ...(model.inputLimits !== undefined ? { inputLimits: model.inputLimits } : {}),
      ...(contextWindow !== undefined ? { contextWindow } : {}),
      ...(maxTokens !== undefined ? { maxTokens } : {}),
      cost: model.cost,
    });

    const attachments = bound ? bound.attachments : cloneAttachments(request.attachments);
    const requestBytes = bound ? bound.requestBytes : request.requestBytes;
    const answerLimitRequest = bound ? bound.answerLimitRequest : cloneAnswerLimitRequest(request.answerLimit);
    bindings.set(
      handle.handleId,
      Object.freeze({
        handle,
        ...(attachments !== undefined ? { attachments } : {}),
        ...(requestBytes !== undefined ? { requestBytes } : {}),
        ...(answerLimitRequest !== undefined ? { answerLimitRequest } : {}),
      }),
    );

    return Object.freeze({ ok: true as const, handle });
  }

  function resolveSelection(request: ModelSelectionRequest): SelectionResult {
    return resolveSelectionInternal(request);
  }

  function revalidateHandle(input: ResolvedModelHandle | string): HandleValidationResult {
    let bound: BoundHandleRecord | undefined;
    if (typeof input === "string") {
      if (!isConcreteId(input)) return refuse("invalid-selection");
      bound = bindings.get(input);
      if (!bound) return refuse("invalid-selection");
    } else {
      if (!input || typeof input !== "object" || !isConcreteId(input.handleId)) {
        return refuse("invalid-selection");
      }
      bound = bindings.get(input.handleId);
      if (!bound) return refuse("invalid-selection");
      if (input !== bound.handle && !handlesEqual(input, bound.handle)) {
        return refuse("invalid-selection");
      }
    }

    const h = bound.handle;
    return resolveSelectionInternal(
      {
        providerId: h.providerId,
        modelId: h.modelId,
        accountId: h.accountId,
        expectedModelType: h.modelType,
        expectedAccountRevision: h.accountRevision,
        ...(h.thinkingLevel !== null ? { thinkingLevel: h.thinkingLevel } : {}),
        ...(bound.attachments !== undefined ? { attachments: bound.attachments } : {}),
        ...(bound.requestBytes !== undefined ? { requestBytes: bound.requestBytes } : {}),
        ...(bound.answerLimitRequest !== undefined ? { answerLimit: bound.answerLimitRequest } : {}),
      },
      bound,
    );
  }

  function sanitizeActionResult(
    result: AccountActionResult | undefined,
    expected?: Readonly<{ providerId: string; method: AuthMethodKind }>,
  ): AccountActionResult {
    if (!result || typeof result !== "object") return refuse("account-unavailable");
    if (!result.ok) {
      return refuse(isRefusalCode(result.code) ? result.code : "account-unavailable");
    }
    const safe = sanitizeAccount(result.account);
    if (!safe) return refuse("account-unavailable");
    if (expected && (safe.providerId !== expected.providerId || safe.method !== expected.method)) {
      return refuse("account-unavailable");
    }
    return Object.freeze({ ok: true as const, account: safe });
  }

  async function connectApiKey(
    input: ConnectApiKeyRequest,
    signal?: AbortSignal,
  ): Promise<AccountActionResult> {
    if (!isConcreteId(input.providerId) || !isConcreteId(input.label)) {
      return refuse("invalid-selection");
    }
    if (input.secretRef !== undefined && !isValidSecretRef(input.secretRef)) {
      return refuse("invalid-secret-ref");
    }

    const { provider } = readProvider(input.providerId);
    if (!provider) return refuse("provider-not-found");

    const methodRefusal = checkConnectMethod(provider, "api-key");
    if (methodRefusal) return methodRefusal;

    if (!host.accounts.connectApiKey) return refuse("host-action-unavailable");

    const request: ConnectApiKeyRequest = Object.freeze({
      providerId: input.providerId,
      label: input.label,
      ...(input.secretRef !== undefined ? { secretRef: input.secretRef } : {}),
    });
    try {
      const result = await host.accounts.connectApiKey(request, signal);
      return sanitizeActionResult(result, { providerId: input.providerId, method: "api-key" });
    } catch {
      return refuse("account-unavailable");
    }
  }

  async function startSignIn(
    input: StartSignInRequest,
    signal?: AbortSignal,
  ): Promise<AccountActionResult> {
    if (!isConcreteId(input.providerId) || !isConcreteId(input.label)) {
      return refuse("invalid-selection");
    }
    if (input.method !== "oauth" && input.method !== "oauth-subscription") {
      return refuse("auth-method-unsupported");
    }

    const { provider } = readProvider(input.providerId);
    if (!provider) return refuse("provider-not-found");

    const methodRefusal = checkConnectMethod(provider, input.method);
    if (methodRefusal) return methodRefusal;

    if (!host.accounts.startSignIn) return refuse("host-action-unavailable");

    const request: StartSignInRequest = Object.freeze({
      providerId: input.providerId,
      label: input.label,
      method: input.method,
    });
    try {
      const result = await host.accounts.startSignIn(request, signal);
      return sanitizeActionResult(result, { providerId: input.providerId, method: input.method });
    } catch {
      return refuse("account-unavailable");
    }
  }

  async function revokeAccount(
    accountId: string,
    signal?: AbortSignal,
  ): Promise<RevokeAccountResult> {
    if (!isConcreteId(accountId)) return refuse("account-required");
    if (!host.accounts.revokeAccount) return refuse("host-action-unavailable");
    const existing = getSafeAccount(accountId);
    if (!existing) return refuse("account-not-found");

    try {
      const result = await host.accounts.revokeAccount(accountId, signal);
      if (!result || typeof result !== "object") return refuse("account-unavailable");
      if (!result.ok) {
        return refuse(isRefusalCode(result.code) ? result.code : "account-unavailable");
      }
      if (result.accountId !== accountId || !Number.isInteger(result.revision) || result.revision < 0) {
        return refuse("account-unavailable");
      }
      return Object.freeze({
        ok: true as const,
        accountId: result.accountId,
        revision: result.revision,
      });
    } catch {
      return refuse("account-unavailable");
    }
  }

  async function recheckAccount(
    accountId: string,
    signal?: AbortSignal,
  ): Promise<AccountActionResult> {
    if (!isConcreteId(accountId)) return refuse("account-required");
    if (!host.accounts.recheckAccount) return refuse("host-action-unavailable");
    const existing = getSafeAccount(accountId);
    if (!existing) return refuse("account-not-found");

    try {
      const result = await host.accounts.recheckAccount(accountId, signal);
      return sanitizeActionResult(result);
    } catch {
      return refuse("account-unavailable");
    }
  }

  return Object.freeze({
    inspectProviders,
    inspectProvider,
    listAccounts: listSafeAccounts,
    listModels,
    resolveSelection,
    revalidateHandle,
    connectApiKey,
    startSignIn,
    revokeAccount,
    recheckAccount,
  });
}
