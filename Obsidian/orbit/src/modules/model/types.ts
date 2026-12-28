import type {
  CatalogueSource,
  PiAnyModel,
  PiImageResizeOptions,
  PiInputLimits,
  PiInputModality,
  PiModelCost,
  PiModelType,
  PiThinkingLevel,
} from "./pi-port.ts";

export type DeviceForm = "computer" | "phone";

export type SecretStorageKind = "keychain" | "session-only" | "unavailable";

export type AuthMethodKind = "api-key" | "oauth-subscription" | "oauth" | "ambient";

export type FlowAvailability = "supported" | "unavailable" | "unverified";

export type ProviderVerification = "verified" | "unverified";

export type AccountStatus =
  | "ready"
  | "expired"
  | "revoked"
  | "unavailable"
  | "missing-secret"
  | "error";

export type RefusalCode =
  | "account-required"
  | "account-not-found"
  | "account-provider-mismatch"
  | "account-revoked"
  | "account-expired"
  | "account-secret-missing"
  | "account-unavailable"
  | "stale-account-selection"
  | "provider-not-found"
  | "provider-unverified"
  | "subscription-prohibited-by-provider"
  | "subscription-terms-unverified"
  | "oauth-client-unregistered"
  | "oauth-node-only-on-phone"
  | "bedrock-unsupported-on-phone"
  | "ambient-unavailable-on-phone"
  | "secret-storage-unavailable"
  | "invalid-secret-ref"
  | "auth-method-unsupported"
  | "host-action-unavailable"
  | "model-not-found"
  | "stale-model-selection"
  | "model-type-mismatch"
  | "model-not-available-for-account"
  | "unsupported-thinking-level"
  | "image-attachment-unsupported"
  | "unsupported-attachment-kind"
  | "too-many-images-per-message"
  | "too-many-images-per-request"
  | "request-bytes-exceeded"
  | "invalid-output-token-limit"
  | "output-token-limit-exceeded"
  | "hard-output-limit-unsupported"
  | "invalid-selection";

export interface BilingualText {
  readonly zh: string;
  readonly en: string;
}

export interface ReasonDetail {
  readonly code: RefusalCode;
  readonly text: BilingualText;
}

export interface Refusal {
  readonly ok: false;
  readonly code: RefusalCode;
  readonly text: BilingualText;
}

export interface AccountInput {
  readonly accountId: string;
  readonly providerId: string;
  readonly label: string;
  readonly method: AuthMethodKind;
  readonly status: AccountStatus;
  readonly revision: number;
  readonly statusDetail?: string | undefined;
  readonly secretRef?: string | undefined;
  readonly allowedModelIds?: readonly string[] | undefined;
}

export interface AccountSummary {
  readonly accountId: string;
  readonly providerId: string;
  readonly label: string;
  readonly method: AuthMethodKind;
  readonly status: AccountStatus;
  readonly revision: number;
  readonly statusReason?: ReasonDetail | undefined;
  readonly secretRef?: string | undefined;
  readonly allowedModelIds?: readonly string[] | undefined;
}

export interface ConnectApiKeyRequest {
  readonly providerId: string;
  readonly label: string;
  readonly secretRef?: string | undefined;
}

export interface StartSignInRequest {
  readonly providerId: string;
  readonly label: string;
  readonly method: "oauth-subscription" | "oauth";
}

export type AccountActionResult =
  | Readonly<{ ok: true; account: AccountSummary }>
  | Refusal;

export type RevokeAccountResult =
  | Readonly<{ ok: true; accountId: string; revision: number }>
  | Refusal;

export interface AccountRegistryPort {
  listAccounts(providerId?: string): readonly AccountInput[];
  getAccount(accountId: string): AccountInput | undefined;
  filterAccountModels?(accountId: string, models: readonly PiAnyModel[]): readonly PiAnyModel[];
  connectApiKey?(input: ConnectApiKeyRequest, signal?: AbortSignal): Promise<AccountActionResult>;
  startSignIn?(input: StartSignInRequest, signal?: AbortSignal): Promise<AccountActionResult>;
  revokeAccount?(accountId: string, signal?: AbortSignal): Promise<RevokeAccountResult>;
  recheckAccount?(accountId: string, signal?: AbortSignal): Promise<AccountActionResult>;
}

export interface ProviderPolicyConfig {
  readonly verifiedProviders?: readonly string[] | undefined;
  readonly verifiedOAuthProviders?: readonly string[] | undefined;
}

export interface HostActionCapabilities {
  readonly connectApiKey?: boolean | undefined;
  readonly startSignIn?: boolean | undefined;
}

export interface ModelHostPort {
  readonly form: DeviceForm;
  readonly secretStorage: SecretStorageKind;
  readonly catalogue: CatalogueSource;
  readonly catalogueRevision?: number | undefined;
  readonly accounts: AccountRegistryPort;
  readonly policy?: ProviderPolicyConfig | undefined;
}

export interface AuthMethodCapability {
  readonly method: AuthMethodKind;
  readonly displayName: string;
  readonly availability: FlowAvailability;
  readonly usableForExistingAccounts: boolean;
  readonly isSubscription: boolean;
  readonly sessionOnly: boolean;
  readonly supportsHardMaxOutputTokens: boolean;
  readonly loginLabel?: string | undefined;
  readonly signedInLabel?: string | undefined;
  readonly reason?: ReasonDetail | undefined;
}

export interface ProviderCapability {
  readonly id: string;
  readonly name: string;
  readonly verification: ProviderVerification;
  readonly platformSupported: boolean;
  readonly authMethods: readonly AuthMethodCapability[];
  readonly accountCount: number;
  readonly readyAccountCount: number;
  readonly modelCounts: Readonly<{
    chat: number;
    image: number;
    classifier: number;
  }>;
  readonly defaultModelId?: string | undefined;
  readonly reason?: ReasonDetail | undefined;
}

export interface ModelCapability {
  readonly id: string;
  readonly name: string;
  readonly providerId: string;
  readonly api: string;
  readonly type: PiModelType;
  readonly input: readonly PiInputModality[];
  readonly inputLimits?: PiInputLimits | undefined;
  readonly reasoning: boolean;
  readonly supportedThinkingLevels: readonly PiThinkingLevel[];
  readonly contextWindow?: number | undefined;
  readonly maxTokens?: number | undefined;
  readonly cost: PiModelCost;
  readonly rank?: number | undefined;
  readonly label?: string | undefined;
}

export interface AttachmentDescriptor {
  readonly kind: "text" | "image" | "file";
  readonly mimeType?: string | undefined;
  readonly bytes?: number | undefined;
  readonly messageIndex?: number | undefined;
}

export type ThinkingValidationResult =
  | Readonly<{
      ok: true;
      level: PiThinkingLevel;
      explicit: boolean;
      supported: readonly PiThinkingLevel[];
    }>
  | (Refusal & Readonly<{ supported: readonly PiThinkingLevel[] }>);

export type AttachmentCheckResult =
  | Readonly<{
      ok: true;
      imageCount: number;
      resizeHint?: PiImageResizeOptions | undefined;
    }>
  | Refusal;

export type AnswerLengthGuidance = "as-needed" | "short" | "thorough";

export interface AnswerLimitRequest {
  readonly maxOutputTokens?: number | undefined;
  readonly guidance?: AnswerLengthGuidance | undefined;
}

export interface ResolvedAnswerLimit {
  readonly mode: "enforced" | "guidance";
  readonly enforcement: "host-payload-required" | "guidance-only";
  readonly includesThinking: boolean;
  readonly maxOutputTokens: number | null;
  readonly modelMaxTokens: number;
  readonly guidance: AnswerLengthGuidance;
}

export type AnswerLimitResult =
  | Readonly<{ ok: true; limit: ResolvedAnswerLimit }>
  | Refusal;

export interface ModelSelectionRequest {
  readonly providerId: string;
  readonly modelId: string;
  readonly accountId: string;
  readonly expectedModelType?: PiModelType | undefined;
  readonly expectedAccountRevision?: number | undefined;
  readonly expectedCatalogueRevision?: number | undefined;
  readonly thinkingLevel?: PiThinkingLevel | undefined;
  readonly attachments?: readonly AttachmentDescriptor[] | undefined;
  readonly requestBytes?: number | undefined;
  readonly answerLimit?: AnswerLimitRequest | undefined;
}

export interface ResolvedModelHandle {
  readonly handleId: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly modelType: PiModelType;
  readonly api: string;
  readonly accountId: string;
  readonly accountLabel: string;
  readonly accountMethod: AuthMethodKind;
  readonly accountRevision: number;
  readonly catalogueRevision: number;
  readonly form: DeviceForm;
  readonly thinkingLevel: PiThinkingLevel | null;
  readonly thinkingLevelExplicit: boolean;
  readonly supportedThinkingLevels: readonly PiThinkingLevel[];
  readonly answerLimit: ResolvedAnswerLimit | null;
  readonly input: readonly PiInputModality[];
  readonly inputLimits?: PiInputLimits | undefined;
  readonly contextWindow?: number | undefined;
  readonly maxTokens?: number | undefined;
  readonly cost: PiModelCost;
}

export type SelectionResult =
  | Readonly<{ ok: true; handle: ResolvedModelHandle }>
  | (Refusal & Readonly<{ supportedThinkingLevels?: readonly PiThinkingLevel[] | undefined }>);

export type HandleValidationResult = SelectionResult;

export interface ListModelsOptions {
  readonly providerId?: string | undefined;
  readonly accountId?: string | undefined;
  readonly type?: PiModelType | undefined;
}

export interface ModelCapabilityAdapter {
  inspectProviders(): readonly ProviderCapability[];
  inspectProvider(providerId: string): ProviderCapability | undefined;
  listAccounts(providerId?: string): readonly AccountSummary[];
  listModels(options?: ListModelsOptions): readonly ModelCapability[];
  resolveSelection(request: ModelSelectionRequest): SelectionResult;
  revalidateHandle(handle: ResolvedModelHandle | string): HandleValidationResult;
  connectApiKey(input: ConnectApiKeyRequest, signal?: AbortSignal): Promise<AccountActionResult>;
  startSignIn(input: StartSignInRequest, signal?: AbortSignal): Promise<AccountActionResult>;
  revokeAccount(accountId: string, signal?: AbortSignal): Promise<RevokeAccountResult>;
  recheckAccount(accountId: string, signal?: AbortSignal): Promise<AccountActionResult>;
}
