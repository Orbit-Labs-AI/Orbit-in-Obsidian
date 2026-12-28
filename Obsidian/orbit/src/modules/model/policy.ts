import type { ProviderSnapshot } from "./pi-port.ts";
import { reasonFor } from "./reasons.ts";
import type {
  AuthMethodCapability,
  AuthMethodKind,
  DeviceForm,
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

export function supportsHardOutputTokenLimit(providerId: string, method: AuthMethodKind): boolean {
  if (method === "oauth-subscription" && HARD_OUTPUT_LIMIT_EXCLUDED_SUBSCRIPTION_PROVIDERS.has(providerId)) {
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
): Readonly<{
  verification: ProviderVerification;
  platformSupported: boolean;
  authMethods: readonly AuthMethodCapability[];
  reason?: ReasonDetail | undefined;
}> {
  const verified = isProviderVerified(provider.id, policy) || isOAuthGranted(provider.id, policy);
  const verification: ProviderVerification = verified ? "verified" : "unverified";
  const bedrockOnPhone = form === "phone" && isBedrockProvider(provider);
  const authMethods: AuthMethodCapability[] = [];

  if (provider.auth.apiKey) {
    const method: AuthMethodKind = provider.auth.apiKey.interactiveLogin ? "api-key" : "ambient";
    if (bedrockOnPhone) {
      authMethods.push(Object.freeze({
        method,
        displayName: provider.auth.apiKey.name,
        availability: "unavailable",
        isSubscription: false,
        sessionOnly: false,
        supportsHardMaxOutputTokens: true,
        reason: reasonFor("bedrock-unsupported-on-phone"),
      }));
    } else if (method === "ambient") {
      if (form === "phone") {
        authMethods.push(Object.freeze({
          method,
          displayName: provider.auth.apiKey.name,
          availability: "unavailable",
          isSubscription: false,
          sessionOnly: false,
          supportsHardMaxOutputTokens: true,
          reason: reasonFor("ambient-unavailable-on-phone"),
        }));
      } else if (isProviderVerified(provider.id, policy)) {
        authMethods.push(Object.freeze({
          method,
          displayName: provider.auth.apiKey.name,
          availability: "supported",
          isSubscription: false,
          sessionOnly: false,
          supportsHardMaxOutputTokens: true,
        }));
      } else {
        authMethods.push(Object.freeze({
          method,
          displayName: provider.auth.apiKey.name,
          availability: "unverified",
          isSubscription: false,
          sessionOnly: false,
          supportsHardMaxOutputTokens: true,
          reason: reasonFor("provider-unverified"),
        }));
      }
    } else if (secretStorage === "unavailable") {
      authMethods.push(Object.freeze({
        method,
        displayName: provider.auth.apiKey.name,
        availability: "unavailable",
        isSubscription: false,
        sessionOnly: false,
        supportsHardMaxOutputTokens: true,
        reason: reasonFor("secret-storage-unavailable"),
      }));
    } else if (isProviderVerified(provider.id, policy)) {
      authMethods.push(Object.freeze({
        method,
        displayName: provider.auth.apiKey.name,
        availability: "supported",
        isSubscription: false,
        sessionOnly: secretStorage === "session-only",
        supportsHardMaxOutputTokens: true,
      }));
    } else {
      authMethods.push(Object.freeze({
        method,
        displayName: provider.auth.apiKey.name,
        availability: "unverified",
        isSubscription: false,
        sessionOnly: secretStorage === "session-only",
        supportsHardMaxOutputTokens: true,
        reason: reasonFor("provider-unverified"),
      }));
    }
  }

  if (provider.auth.oauth) {
    const isSub = provider.auth.oauth.isSubscription;
    const method: AuthMethodKind = isSub ? "oauth-subscription" : "oauth";
    const hardCap = supportsHardOutputTokenLimit(provider.id, method);
    const extras = {
      ...(provider.auth.oauth.loginLabel !== undefined ? { loginLabel: provider.auth.oauth.loginLabel } : {}),
      ...(provider.auth.oauth.signedInLabel !== undefined ? { signedInLabel: provider.auth.oauth.signedInLabel } : {}),
    };

    if (PROHIBITED_SUBSCRIPTION_OAUTH_PROVIDERS.has(provider.id)) {
      authMethods.push(Object.freeze({
        method,
        displayName: provider.auth.oauth.name,
        availability: "unavailable",
        isSubscription: isSub,
        sessionOnly: false,
        supportsHardMaxOutputTokens: hardCap,
        ...extras,
        reason: reasonFor("subscription-prohibited-by-provider"),
      }));
    } else if (bedrockOnPhone) {
      authMethods.push(Object.freeze({
        method,
        displayName: provider.auth.oauth.name,
        availability: "unavailable",
        isSubscription: isSub,
        sessionOnly: false,
        supportsHardMaxOutputTokens: hardCap,
        ...extras,
        reason: reasonFor("bedrock-unsupported-on-phone"),
      }));
    } else if (form === "phone") {
      authMethods.push(Object.freeze({
        method,
        displayName: provider.auth.oauth.name,
        availability: "unavailable",
        isSubscription: isSub,
        sessionOnly: false,
        supportsHardMaxOutputTokens: hardCap,
        ...extras,
        reason: reasonFor("oauth-node-only-on-phone"),
      }));
    } else if (isOAuthGranted(provider.id, policy)) {
      authMethods.push(Object.freeze({
        method,
        displayName: provider.auth.oauth.name,
        availability: "supported",
        isSubscription: isSub,
        sessionOnly: false,
        supportsHardMaxOutputTokens: hardCap,
        ...extras,
      }));
    } else if (CLIENT_REGISTRATION_REQUIRED_OAUTH_PROVIDERS.has(provider.id)) {
      authMethods.push(Object.freeze({
        method,
        displayName: provider.auth.oauth.name,
        availability: "unavailable",
        isSubscription: isSub,
        sessionOnly: false,
        supportsHardMaxOutputTokens: hardCap,
        ...extras,
        reason: reasonFor("oauth-client-unregistered"),
      }));
    } else {
      authMethods.push(Object.freeze({
        method,
        displayName: provider.auth.oauth.name,
        availability: "unverified",
        isSubscription: isSub,
        sessionOnly: false,
        supportsHardMaxOutputTokens: hardCap,
        ...extras,
        reason: reasonFor(isSub ? "subscription-terms-unverified" : "provider-unverified"),
      }));
    }
  }

  const platformSupported = !bedrockOnPhone && authMethods.some(m => {
    if (m.availability === "supported") return true;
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
