import { getModelType, type ProviderSnapshot } from "../../shared/model/catalogue.ts";
import { reasonFor } from "./reasons.ts";
import type {
  AuthMethodCapability,
  AuthMethodKind,
  DeviceForm,
  FlowAvailability,
  HostActionCapabilities,
  ProviderPolicyConfig,
  ProviderVerification,
  ReasonDetail,
  SecretStorageKind,
} from "./types.ts";

const DEFAULT_VERIFIED_PROVIDERS: ReadonlySet<string> = new Set([
  "openai",
  "anthropic",
  "google",
]);

const PROHIBITED_SUBSCRIPTION_OAUTH_PROVIDERS: ReadonlySet<string> = new Set([
  "anthropic",
]);

const CLIENT_REGISTRATION_REQUIRED_OAUTH_PROVIDERS: ReadonlySet<string> = new Set([
  "openai",
  "openai-codex",
  "google-ai-ultra",
]);

const HARD_OUTPUT_LIMIT_EXCLUDED_SUBSCRIPTION_PROVIDERS: ReadonlySet<string> = new Set([
  "openai",
  "openai-codex",
]);

const CLASSIFIER_EXCLUDED_SUBSCRIPTION_PROVIDERS: ReadonlySet<string> = new Set([
  "openai",
  "openai-codex",
]);

const VERIFIED_HARD_OUTPUT_LIMIT_APIS: ReadonlySet<string> = new Set([
  "openai-responses",
  "openai-completions",
  "anthropic-messages",
  "google-generative-ai",
]);

export function isBedrockProvider(provider: ProviderSnapshot): boolean {
  if (provider.id === "amazon-bedrock") return true;
  return provider.models.length > 0 && provider.models.every(m => m.api === "bedrock-converse-stream");
}

export function isProviderVerified(providerId: string, policy?: ProviderPolicyConfig): boolean {
  if (DEFAULT_VERIFIED_PROVIDERS.has(providerId)) return true;
  if (policy?.verifiedProviders?.includes(providerId)) return true;
  return false;
}

export function isOAuthGranted(providerId: string, policy?: ProviderPolicyConfig): boolean {
  if (PROHIBITED_SUBSCRIPTION_OAUTH_PROVIDERS.has(providerId)) return false;
  return policy?.verifiedOAuthProviders?.includes(providerId) === true;
}

export function supportsHardOutputTokenLimit(
  providerId: string,
  method: AuthMethodKind,
  api?: string,
): boolean {
  if (method === "oauth-subscription" && HARD_OUTPUT_LIMIT_EXCLUDED_SUBSCRIPTION_PROVIDERS.has(providerId)) {
    return false;
  }
  if (api !== undefined && !VERIFIED_HARD_OUTPUT_LIMIT_APIS.has(api)) {
    return false;
  }
  return true;
}

export function excludesClassifierModelsForAuth(providerId: string, method: AuthMethodKind): boolean {
  return method === "oauth-subscription" && CLASSIFIER_EXCLUDED_SUBSCRIPTION_PROVIDERS.has(providerId);
}

export function evaluateProviderPolicy(
  provider: ProviderSnapshot,
  form: DeviceForm,
  secretStorage: SecretStorageKind,
  policy?: ProviderPolicyConfig,
  hostActions?: HostActionCapabilities,
): Readonly<{
  verification: ProviderVerification;
  platformSupported: boolean;
  authMethods: readonly AuthMethodCapability[];
  reason?: ReasonDetail | undefined;
}> {
  const verified = isProviderVerified(provider.id, policy) || isOAuthGranted(provider.id, policy);
  const verification: ProviderVerification = verified ? "verified" : "unverified";
  const bedrockOnPhone = form === "phone" && isBedrockProvider(provider);
  const hasVerifiedHardCapModel = provider.models.some(
    m => getModelType(m) === "chat" && VERIFIED_HARD_OUTPUT_LIMIT_APIS.has(m.api),
  );
  const authMethods: AuthMethodCapability[] = [];

  if (provider.auth.apiKey) {
    const method: AuthMethodKind = provider.auth.apiKey.interactiveLogin ? "api-key" : "ambient";
    let policyAvailability: FlowAvailability;
    let policyReason: ReasonDetail | undefined;
    let sessionOnly = false;

    if (bedrockOnPhone) {
      policyAvailability = "unavailable";
      policyReason = reasonFor("bedrock-unsupported-on-phone");
    } else if (method === "ambient") {
      if (form === "phone") {
        policyAvailability = "unavailable";
        policyReason = reasonFor("ambient-unavailable-on-phone");
      } else if (isProviderVerified(provider.id, policy)) {
        policyAvailability = "supported";
      } else {
        policyAvailability = "unverified";
        policyReason = reasonFor("provider-unverified");
      }
    } else if (secretStorage === "unavailable") {
      policyAvailability = "unavailable";
      policyReason = reasonFor("secret-storage-unavailable");
    } else {
      sessionOnly = secretStorage === "session-only";
      if (isProviderVerified(provider.id, policy)) {
        policyAvailability = "supported";
      } else {
        policyAvailability = "unverified";
        policyReason = reasonFor("provider-unverified");
      }
    }

    const usableForExistingAccounts = policyAvailability === "supported";
    const missingConnectAction = usableForExistingAccounts
      && method === "api-key"
      && hostActions?.connectApiKey === false;
    const availability: FlowAvailability = missingConnectAction ? "unavailable" : policyAvailability;
    const reason = missingConnectAction ? reasonFor("host-action-unavailable") : policyReason;

    authMethods.push(Object.freeze({
      method,
      displayName: provider.auth.apiKey.name,
      availability,
      usableForExistingAccounts,
      isSubscription: false,
      sessionOnly,
      supportsHardMaxOutputTokens: usableForExistingAccounts
        && hasVerifiedHardCapModel
        && supportsHardOutputTokenLimit(provider.id, method),
      ...(reason !== undefined ? { reason } : {}),
    }));
  }

  if (provider.auth.oauth) {
    const isSub = provider.auth.oauth.isSubscription;
    const method: AuthMethodKind = isSub ? "oauth-subscription" : "oauth";
    const extras = {
      ...(provider.auth.oauth.loginLabel !== undefined ? { loginLabel: provider.auth.oauth.loginLabel } : {}),
      ...(provider.auth.oauth.signedInLabel !== undefined ? { signedInLabel: provider.auth.oauth.signedInLabel } : {}),
    };

    let policyAvailability: FlowAvailability;
    let policyReason: ReasonDetail | undefined;

    if (PROHIBITED_SUBSCRIPTION_OAUTH_PROVIDERS.has(provider.id)) {
      policyAvailability = "unavailable";
      policyReason = reasonFor("subscription-prohibited-by-provider");
    } else if (bedrockOnPhone) {
      policyAvailability = "unavailable";
      policyReason = reasonFor("bedrock-unsupported-on-phone");
    } else if (form === "phone") {
      policyAvailability = "unavailable";
      policyReason = reasonFor("oauth-node-only-on-phone");
    } else if (isOAuthGranted(provider.id, policy)) {
      policyAvailability = "supported";
    } else if (CLIENT_REGISTRATION_REQUIRED_OAUTH_PROVIDERS.has(provider.id)) {
      policyAvailability = "unavailable";
      policyReason = reasonFor("oauth-client-unregistered");
    } else {
      policyAvailability = "unverified";
      policyReason = reasonFor(isSub ? "subscription-terms-unverified" : "provider-unverified");
    }

    const usableForExistingAccounts = policyAvailability === "supported";
    const missingSignInAction = usableForExistingAccounts && hostActions?.startSignIn === false;
    const availability: FlowAvailability = missingSignInAction ? "unavailable" : policyAvailability;
    const reason = missingSignInAction ? reasonFor("host-action-unavailable") : policyReason;

    authMethods.push(Object.freeze({
      method,
      displayName: provider.auth.oauth.name,
      availability,
      usableForExistingAccounts,
      isSubscription: isSub,
      sessionOnly: false,
      supportsHardMaxOutputTokens: usableForExistingAccounts
        && hasVerifiedHardCapModel
        && supportsHardOutputTokenLimit(provider.id, method),
      ...extras,
      ...(reason !== undefined ? { reason } : {}),
    }));
  }

  const platformSupported = !bedrockOnPhone && authMethods.some(m => {
    if (m.usableForExistingAccounts || m.availability === "supported") return true;
    const code = m.reason?.code;
    return code !== "oauth-node-only-on-phone"
      && code !== "bedrock-unsupported-on-phone"
      && code !== "ambient-unavailable-on-phone";
  });

  const reason = bedrockOnPhone
    ? reasonFor("bedrock-unsupported-on-phone")
    : verification === "unverified"
      ? reasonFor("provider-unverified")
      : undefined;

  return Object.freeze({
    verification,
    platformSupported,
    authMethods: Object.freeze(authMethods),
    ...(reason !== undefined ? { reason } : {}),
  });
}
