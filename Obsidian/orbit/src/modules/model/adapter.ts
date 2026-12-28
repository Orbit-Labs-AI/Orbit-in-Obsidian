import {
  checkAttachments,
  cloneModel,
  projectPiCatalogue,
  resolveAnswerLimit,
  validateThinkingLevel,
} from "./capabilities.ts";
import {
  getModelType,
  getSupportedThinkingLevels,
  isChatModel,
  type CatalogueSnapshot,
  type PiAnyModel,
  type ProviderSnapshot,
} from "./pi-port.ts";
import {
  evaluateProviderPolicy,
  excludesClassifierModelsForAuth,
} from "./policy.ts";
import { refuse } from "./reasons.ts";
import type {
  AccountActionResult,
  AccountInput,
  AccountStatus,
  AccountSummary,
  AuthMethodKind,
  ConnectApiKeyRequest,
  HandleValidationResult,
  ListModelsOptions,
  ModelCapability,
  ModelCapabilityAdapter,
  ModelHostPort,
  ModelSelectionRequest,
  ProviderCapability,
  Refusal,
  RefusalCode,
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

function isConcreteId(value: unknown): value is string {
  return typeof value === "string"
    && value.length > 0
    && value === value.trim()
    && !UNSAFE_TEXT.test(value);
}

function isValidSecretRef(value: string): boolean {
  return value.length > 0 && value.length <= 128 && SECRET_REF_PATTERN.test(value);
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
  const statusDetail = typeof input.statusDetail === "string"
    && input.statusDetail.length > 0
    && input.statusDetail.length <= 160
    && !UNSAFE_TEXT.test(input.statusDetail)
    ? input.statusDetail.trim()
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
    ...(statusDetail !== undefined ? { statusDetail } : {}),
    ...(secretRef !== undefined ? { secretRef } : {}),
    ...(allowedModelIds !== undefined ? { allowedModelIds } : {}),
  });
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

function toModelCapability(model: PiAnyModel): ModelCapability {
  const cloned = cloneModel(model);
  const type = getModelType(cloned);
  const chat = isChatModel(cloned) ? cloned : undefined;
  const contextWindow = chat
    ? chat.contextWindow
    : type === "classifier"
      ? (cloned as { readonly contextWindow: number }).contextWindow
      : undefined;

  return Object.freeze({
    id: cloned.id,
    name: cloned.name,
    providerId: cloned.provider,
    api: cloned.api,
    type,
    input: cloned.input,
    ...(cloned.inputLimits !== undefined ? { inputLimits: cloned.inputLimits } : {}),
    reasoning: chat ? chat.reasoning : false,
    supportedThinkingLevels: chat ? getSupportedThinkingLevels(chat) : Object.freeze([]),
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(chat ? { maxTokens: chat.maxTokens } : {}),
    cost: cloned.cost,
    ...(cloned.rank !== undefined ? { rank: cloned.rank } : {}),
    ...(cloned.label !== undefined ? { label: cloned.label } : {}),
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
    const filtered = host.accounts.filterAccountModels(account.accountId, result);
    result = filtered.filter(m => allowedKeys.has(`${m.provider}\0${getModelType(m)}\0${m.id}`));
  }
  return result;
}

export function createModelCapabilityAdapter(host: ModelHostPort): ModelCapabilityAdapter {
  function readCatalogue(): CatalogueSnapshot {
    if ("providers" in host.catalogue && Array.isArray(host.catalogue.providers)) {
      return projectPiCatalogue(host.catalogue);
    }
    return projectPiCatalogue(host.catalogue, host.catalogueRevision);
  }

  function listSafeAccounts(providerId?: string): readonly AccountSummary[] {
    const raw = host.accounts.listAccounts(providerId);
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
    const raw = host.accounts.getAccount(accountId);
    const safe = sanitizeAccount(raw);
    if (!safe || safe.accountId !== accountId) return undefined;
    return safe;
  }

  function buildProviderCapability(provider: ProviderSnapshot): ProviderCapability {
    const policy = evaluateProviderPolicy(provider, host.form, host.secretStorage, host.policy);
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
      ...(provider.baseUrl !== undefined ? { baseUrl: provider.baseUrl } : {}),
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

  function checkMethodAvailability(
    provider: ProviderSnapshot,
    method: AuthMethodKind,
  ): Refusal | null {
    const policy = evaluateProviderPolicy(provider, host.form, host.secretStorage, host.policy);
    const capability = policy.authMethods.find(m => m.method === method);
    if (!capability) return refuse("auth-method-unsupported");
    if (capability.availability !== "supported") {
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
    const snapshot = readCatalogue();
    const provider = snapshot.providers.find(p => p.id === providerId);
    return provider ? buildProviderCapability(provider) : undefined;
  }

  function listModels(options?: ListModelsOptions): readonly ModelCapability[] {
    const snapshot = readCatalogue();
    let providers = snapshot.providers;
    if (options?.providerId !== undefined) {
      providers = providers.filter(p => p.id === options.providerId);
    }

    let account: AccountSummary | undefined;
    if (options?.accountId !== undefined) {
      account = getSafeAccount(options.accountId);
      if (!account || account.status !== "ready") return Object.freeze([]);
      if (options.providerId !== undefined && account.providerId !== options.providerId) {
        return Object.freeze([]);
      }
      providers = providers.filter(p => p.id === account!.providerId);
    }

    const out: ModelCapability[] = [];
    for (const provider of providers) {
      let models = provider.models;
      if (account) {
        if (checkMethodAvailability(provider, account.method) !== null) continue;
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
    existingHandle?: ResolvedModelHandle,
  ): SelectionResult {
    if (!isConcreteId(request.accountId)) return refuse("account-required");
    if (!isConcreteId(request.providerId) || !isConcreteId(request.modelId)) {
      return refuse("invalid-selection");
    }

    const snapshot = readCatalogue();
    const provider = snapshot.providers.find(p => p.id === request.providerId);
    if (!provider) return refuse("provider-not-found");

    const account = getSafeAccount(request.accountId);
    if (!account) return refuse("account-not-found");
    if (account.providerId !== provider.id) return refuse("account-provider-mismatch");
    if (account.status !== "ready") return refuse(statusToRefusal(account.status));
    if (request.expectedAccountRevision !== undefined && account.revision !== request.expectedAccountRevision) {
      return refuse("stale-account-selection");
    }
    if (existingHandle && account.method !== existingHandle.accountMethod) {
      return refuse("stale-account-selection");
    }
    if (request.expectedCatalogueRevision !== undefined && snapshot.revision !== request.expectedCatalogueRevision) {
      return refuse("stale-model-selection");
    }

    const methodRefusal = checkMethodAvailability(provider, account.method);
    if (methodRefusal) return methodRefusal;

    const expectedType = request.expectedModelType ?? "chat";
    const matchingModels = provider.models.filter(m => m.id === request.modelId);
    if (matchingModels.length === 0) {
      return refuse(existingHandle ? "stale-model-selection" : "model-not-found");
    }

    const model = matchingModels.find(m => getModelType(m) === expectedType);
    if (!model) return refuse("model-type-mismatch");
    if (existingHandle && model.api !== existingHandle.api) {
      return refuse("stale-model-selection");
    }

    if (host.form === "phone" && model.api === "bedrock-converse-stream") {
      return refuse("bedrock-unsupported-on-phone");
    }

    const allowedForAccount = filterModelsForAccount(host, account, [model]);
    if (!allowedForAccount.some(m => m.id === model.id && getModelType(m) === expectedType)) {
      return refuse("model-not-available-for-account");
    }

    let thinkingLevel = null as ResolvedModelHandle["thinkingLevel"];
    let thinkingLevelExplicit = false;
    let supportedThinkingLevels: readonly ("off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max")[] = Object.freeze([]);
    let resolvedLimit: ResolvedModelHandle["answerLimit"] = null;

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

      const limitResult = resolveAnswerLimit(model, account.method, provider.id, request.answerLimit);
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

    const cloned = cloneModel(model);
    const contextWindow = isChatModel(cloned)
      ? cloned.contextWindow
      : getModelType(cloned) === "classifier"
        ? (cloned as { readonly contextWindow: number }).contextWindow
        : undefined;

    const handle: ResolvedModelHandle = Object.freeze({
      handleId: `model:${provider.id}:${cloned.id}:${account.accountId}:r${account.revision}`,
      providerId: provider.id,
      modelId: cloned.id,
      modelType: expectedType,
      api: cloned.api,
      accountId: account.accountId,
      accountLabel: account.label,
      accountMethod: account.method,
      accountRevision: account.revision,
      catalogueRevision: snapshot.revision,
      form: host.form,
      thinkingLevel,
      thinkingLevelExplicit,
      supportedThinkingLevels,
      answerLimit: resolvedLimit,
      input: cloned.input,
      ...(cloned.inputLimits !== undefined ? { inputLimits: cloned.inputLimits } : {}),
      ...(contextWindow !== undefined ? { contextWindow } : {}),
      ...(isChatModel(cloned) ? { maxTokens: cloned.maxTokens } : {}),
      cost: cloned.cost,
    });

    return Object.freeze({ ok: true as const, handle });
  }

  function resolveSelection(request: ModelSelectionRequest): SelectionResult {
    return resolveSelectionInternal(request);
  }

  function revalidateHandle(handle: ResolvedModelHandle): HandleValidationResult {
    const answerLimit = handle.answerLimit
      ? {
          guidance: handle.answerLimit.guidance,
          ...(handle.answerLimit.mode === "enforced" && handle.answerLimit.maxOutputTokens !== null
            ? { maxOutputTokens: handle.answerLimit.maxOutputTokens }
            : {}),
        }
      : undefined;

    return resolveSelectionInternal(
      {
        providerId: handle.providerId,
        modelId: handle.modelId,
        accountId: handle.accountId,
        expectedModelType: handle.modelType,
        expectedAccountRevision: handle.accountRevision,
        ...(handle.thinkingLevel !== null ? { thinkingLevel: handle.thinkingLevel } : {}),
        ...(answerLimit !== undefined ? { answerLimit } : {}),
      },
      handle,
    );
  }

  function sanitizeActionResult(result: AccountActionResult): AccountActionResult {
    if (!result.ok) return refuse(result.code);
    const safe = sanitizeAccount(result.account);
    if (!safe) return refuse("account-unavailable");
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

    const snapshot = readCatalogue();
    const provider = snapshot.providers.find(p => p.id === input.providerId);
    if (!provider) return refuse("provider-not-found");

    const methodRefusal = checkMethodAvailability(provider, "api-key");
    if (methodRefusal) return methodRefusal;

    if (!host.accounts.connectApiKey) return refuse("host-action-unavailable");

    const request: ConnectApiKeyRequest = Object.freeze({
      providerId: input.providerId,
      label: input.label,
      ...(input.secretRef !== undefined ? { secretRef: input.secretRef } : {}),
    });
    const result = await host.accounts.connectApiKey(request, signal);
    return sanitizeActionResult(result);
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

    const snapshot = readCatalogue();
    const provider = snapshot.providers.find(p => p.id === input.providerId);
    if (!provider) return refuse("provider-not-found");

    const methodRefusal = checkMethodAvailability(provider, input.method);
    if (methodRefusal) return methodRefusal;

    if (!host.accounts.startSignIn) return refuse("host-action-unavailable");

    const request: StartSignInRequest = Object.freeze({
      providerId: input.providerId,
      label: input.label,
      method: input.method,
    });
    const result = await host.accounts.startSignIn(request, signal);
    return sanitizeActionResult(result);
  }

  async function revokeAccount(
    accountId: string,
    signal?: AbortSignal,
  ): Promise<RevokeAccountResult> {
    if (!isConcreteId(accountId)) return refuse("account-required");
    if (!host.accounts.revokeAccount) return refuse("host-action-unavailable");
    const existing = getSafeAccount(accountId);
    if (!existing) return refuse("account-not-found");

    const result = await host.accounts.revokeAccount(accountId, signal);
    if (!result.ok) return refuse(result.code);
    return Object.freeze({
      ok: true as const,
      accountId: result.accountId,
      revision: result.revision,
    });
  }

  async function recheckAccount(
    accountId: string,
    signal?: AbortSignal,
  ): Promise<AccountActionResult> {
    if (!isConcreteId(accountId)) return refuse("account-required");
    if (!host.accounts.recheckAccount) return refuse("host-action-unavailable");
    const existing = getSafeAccount(accountId);
    if (!existing) return refuse("account-not-found");

    const result = await host.accounts.recheckAccount(accountId, signal);
    return sanitizeActionResult(result);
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
