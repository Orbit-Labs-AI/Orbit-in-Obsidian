import assert from "node:assert/strict";
import test from "node:test";
import { createModelCapabilityAdapter } from "../../../src/modules/model/adapter.ts";
import { createTestHost } from "./fixtures.ts";

test("distinguishes supported flow, unavailable sign-in and unverified provider on desktop", () => {
  const { host } = createTestHost({ form: "computer", secretStorage: "keychain" });
  const adapter = createModelCapabilityAdapter(host);

  const openai = adapter.inspectProvider("openai");
  assert.ok(openai);
  assert.equal(openai.verification, "verified");
  assert.equal(openai.platformSupported, true);
  const openaiKey = openai.authMethods.find(m => m.method === "api-key");
  const openaiSub = openai.authMethods.find(m => m.method === "oauth-subscription");
  assert.equal(openaiKey?.availability, "supported");
  assert.equal(openaiSub?.availability, "unavailable");
  assert.equal(openaiSub?.reason?.code, "oauth-client-unregistered");
  assert.ok(openaiSub?.reason?.text.zh.length);
  assert.ok(openaiSub?.reason?.text.en.length);

  const anthropic = adapter.inspectProvider("anthropic");
  assert.ok(anthropic);
  assert.equal(anthropic.verification, "verified");
  assert.equal(anthropic.authMethods.find(m => m.method === "api-key")?.availability, "supported");
  const claudeSub = anthropic.authMethods.find(m => m.method === "oauth-subscription");
  assert.equal(claudeSub?.availability, "unavailable");
  assert.equal(claudeSub?.reason?.code, "subscription-prohibited-by-provider");

  const ultra = adapter.inspectProvider("google-ai-ultra");
  assert.ok(ultra);
  const ultraSub = ultra.authMethods.find(m => m.method === "oauth-subscription");
  assert.equal(ultraSub?.availability, "unavailable");
  assert.equal(ultraSub?.reason?.code, "oauth-client-unregistered");

  const xai = adapter.inspectProvider("xai");
  assert.ok(xai);
  assert.equal(xai.verification, "unverified");
  assert.equal(xai.authMethods.find(m => m.method === "api-key")?.availability, "unverified");
  assert.equal(xai.authMethods.find(m => m.method === "api-key")?.reason?.code, "provider-unverified");
  assert.equal(xai.authMethods.find(m => m.method === "oauth-subscription")?.availability, "unverified");
  assert.equal(xai.authMethods.find(m => m.method === "oauth-subscription")?.reason?.code, "subscription-terms-unverified");
});

test("phone form blocks OAuth sign-in, Bedrock and ambient auth while keeping verified API key flows", () => {
  const { host } = createTestHost({
    form: "phone",
    secretStorage: "keychain",
    policy: {
      verifiedProviders: ["amazon-bedrock", "local-ambient"],
      verifiedOAuthProviders: ["openai", "openai-codex", "google-ai-ultra"],
    },
  });
  const adapter = createModelCapabilityAdapter(host);

  const openai = adapter.inspectProvider("openai");
  assert.ok(openai);
  assert.equal(openai.authMethods.find(m => m.method === "api-key")?.availability, "supported");
  const openaiSub = openai.authMethods.find(m => m.method === "oauth-subscription");
  assert.equal(openaiSub?.availability, "unavailable");
  assert.equal(openaiSub?.reason?.code, "oauth-node-only-on-phone");
  assert.match(openaiSub!.reason!.text.en, /computer/);
  assert.match(openaiSub!.reason!.text.zh, /电脑/);

  const bedrock = adapter.inspectProvider("amazon-bedrock");
  assert.ok(bedrock);
  assert.equal(bedrock.platformSupported, false);
  assert.equal(bedrock.authMethods[0]?.availability, "unavailable");
  assert.equal(bedrock.authMethods[0]?.reason?.code, "bedrock-unsupported-on-phone");

  const ambient = adapter.inspectProvider("local-ambient");
  assert.ok(ambient);
  assert.equal(ambient.authMethods[0]?.method, "ambient");
  assert.equal(ambient.authMethods[0]?.availability, "unavailable");
  assert.equal(ambient.authMethods[0]?.reason?.code, "ambient-unavailable-on-phone");
});

test("host OAuth grant enables registered desktop sign-in but never overrides Anthropic prohibition", () => {
  const { host } = createTestHost({
    form: "computer",
    secretStorage: "keychain",
    policy: {
      verifiedOAuthProviders: ["openai", "anthropic", "google-ai-ultra"],
    },
  });
  const adapter = createModelCapabilityAdapter(host);

  assert.equal(
    adapter.inspectProvider("openai")?.authMethods.find(m => m.method === "oauth-subscription")?.availability,
    "supported",
  );
  assert.equal(
    adapter.inspectProvider("google-ai-ultra")?.authMethods.find(m => m.method === "oauth-subscription")?.availability,
    "supported",
  );
  const anthropicSub = adapter.inspectProvider("anthropic")?.authMethods.find(m => m.method === "oauth-subscription");
  assert.equal(anthropicSub?.availability, "unavailable");
  assert.equal(anthropicSub?.reason?.code, "subscription-prohibited-by-provider");
});

test("unavailable secret storage marks API key flows unavailable while session-only keeps them supported with notice", () => {
  const noStorage = createModelCapabilityAdapter(
    createTestHost({ form: "computer", secretStorage: "unavailable" }).host,
  );
  const openaiKeyUnavailable = noStorage.inspectProvider("openai")?.authMethods.find(m => m.method === "api-key");
  assert.equal(openaiKeyUnavailable?.availability, "unavailable");
  assert.equal(openaiKeyUnavailable?.reason?.code, "secret-storage-unavailable");

  const sessionOnly = createModelCapabilityAdapter(
    createTestHost({ form: "computer", secretStorage: "session-only" }).host,
  );
  const openaiKeySession = sessionOnly.inspectProvider("openai")?.authMethods.find(m => m.method === "api-key");
  assert.equal(openaiKeySession?.availability, "supported");
  assert.equal(openaiKeySession?.sessionOnly, true);
});

test("missing host actions mark connect flows unavailable while preserving policy refusals, existing-account usability and honest hard-limit flags", () => {
  const { host, setForm } = createTestHost({
    form: "computer",
    secretStorage: "keychain",
    omitActions: true,
    policy: {
      verifiedProviders: ["amazon-bedrock"],
      verifiedOAuthProviders: ["openai", "google-ai-ultra"],
    },
  });
  const adapter = createModelCapabilityAdapter(host);

  const openai = adapter.inspectProvider("openai");
  assert.ok(openai);
  const openaiKey = openai.authMethods.find(m => m.method === "api-key");
  const openaiSub = openai.authMethods.find(m => m.method === "oauth-subscription");
  assert.equal(openaiKey?.availability, "unavailable");
  assert.equal(openaiKey?.reason?.code, "host-action-unavailable");
  assert.equal(openaiKey?.usableForExistingAccounts, true);
  assert.equal(openaiKey?.supportsHardMaxOutputTokens, true);
  assert.equal(openaiSub?.availability, "unavailable");
  assert.equal(openaiSub?.reason?.code, "host-action-unavailable");
  assert.equal(openaiSub?.usableForExistingAccounts, true);
  assert.equal(openaiSub?.supportsHardMaxOutputTokens, false);

  const anthropicSub = adapter.inspectProvider("anthropic")?.authMethods.find(m => m.method === "oauth-subscription");
  assert.equal(anthropicSub?.availability, "unavailable");
  assert.equal(anthropicSub?.reason?.code, "subscription-prohibited-by-provider");
  assert.equal(anthropicSub?.usableForExistingAccounts, false);

  const xaiKey = adapter.inspectProvider("xai")?.authMethods.find(m => m.method === "api-key");
  assert.equal(xaiKey?.availability, "unverified");
  assert.equal(xaiKey?.reason?.code, "provider-unverified");
  assert.equal(xaiKey?.usableForExistingAccounts, false);
  assert.equal(xaiKey?.supportsHardMaxOutputTokens, false);

  const bedrockKey = adapter.inspectProvider("amazon-bedrock")?.authMethods.find(m => m.method === "api-key");
  assert.equal(bedrockKey?.supportsHardMaxOutputTokens, false);

  const ultraSub = adapter.inspectProvider("google-ai-ultra")?.authMethods.find(m => m.method === "oauth-subscription");
  assert.equal(ultraSub?.supportsHardMaxOutputTokens, false);

  setForm("phone");
  const openaiPhoneSub = adapter.inspectProvider("openai")?.authMethods.find(m => m.method === "oauth-subscription");
  assert.equal(openaiPhoneSub?.availability, "unavailable");
  assert.equal(openaiPhoneSub?.reason?.code, "oauth-node-only-on-phone");
  assert.equal(openaiPhoneSub?.usableForExistingAccounts, false);
});
