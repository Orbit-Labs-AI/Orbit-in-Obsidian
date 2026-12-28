import assert from "node:assert/strict";
import test from "node:test";
import { createModelCapabilityAdapter, projectPiCatalogue } from "../../../src/modules/model/index.ts";
import { createSyntheticProviders, createTestHost, SAMPLE_MODELS } from "./fixtures.ts";

test("two accounts of one provider stay strictly isolated on selection, filtering and revocation", async () => {
  const { host, accounts } = createTestHost({
    form: "computer",
    accounts: [
      {
        accountId: "acc-openai-personal",
        providerId: "openai",
        label: "Personal",
        method: "api-key",
        status: "ready",
        revision: 1,
        secretRef: "openai-personal",
      },
      {
        accountId: "acc-openai-work",
        providerId: "openai",
        label: "Work",
        method: "api-key",
        status: "ready",
        revision: 3,
        secretRef: "openai-work",
      },
    ],
  });
  accounts.setFilter("acc-openai-work", models => models.filter(m => m.id === SAMPLE_MODELS.openaiChat.id));

  const adapter = createModelCapabilityAdapter(host);

  const missingAccount = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "",
  });
  assert.equal(missingAccount.ok, false);
  assert.equal(missingAccount.code, "account-required");

  const personalRes = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiFastTextOnly.id,
    accountId: "acc-openai-personal",
  });
  assert.equal(personalRes.ok, true);
  assert.equal(personalRes.handle.accountId, "acc-openai-personal");
  assert.equal(personalRes.handle.accountRevision, 1);

  const workBlockedModel = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiFastTextOnly.id,
    accountId: "acc-openai-work",
  });
  assert.equal(workBlockedModel.ok, false);
  assert.equal(workBlockedModel.code, "model-not-available-for-account");

  const workRes = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "acc-openai-work",
    thinkingLevel: "xhigh",
  });
  assert.equal(workRes.ok, true);
  assert.equal(workRes.handle.accountId, "acc-openai-work");
  assert.equal(workRes.handle.thinkingLevel, "xhigh");

  const revoked = await adapter.revokeAccount("acc-openai-personal");
  assert.equal(revoked.ok, true);
  assert.deepEqual(accounts.revokeCalls, ["acc-openai-personal"]);

  const personalReval = adapter.revalidateHandle(personalRes.handle);
  assert.equal(personalReval.ok, false);
  assert.equal(personalReval.code, "account-revoked");

  const personalAgain = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiFastTextOnly.id,
    accountId: "acc-openai-personal",
  });
  assert.equal(personalAgain.ok, false);
  assert.equal(personalAgain.code, "account-revoked");

  const workStillValid = adapter.revalidateHandle(workRes.handle);
  assert.equal(workStillValid.ok, true);
  assert.equal(workStillValid.handle.accountId, "acc-openai-work");

  accounts.remove("acc-openai-personal");
  const removedReval = adapter.revalidateHandle(personalRes.handle);
  assert.equal(removedReval.ok, false);
  assert.equal(removedReval.code, "account-not-found");
  assert.equal(adapter.revalidateHandle(workRes.handle).ok, true);
});

test("revalidation refuses an image selection after the same model becomes text-only", async () => {
  const { host, setProviders } = createTestHost();
  const adapter = createModelCapabilityAdapter(host);
  const account = await adapter.connectApiKey({ providerId: "openai", label: "工作" });
  assert.equal(account.ok, true);
  const model = SAMPLE_MODELS.openaiChat;
  const request = {
    providerId: model.provider,
    accountId: account.account.accountId,
    modelId: model.id,
    attachments: [{ kind: "image" as const }],
  };
  const selected = adapter.resolveSelection(request);
  assert.equal(selected.ok, true);
  setProviders(createSyntheticProviders({ openaiModels: [{ ...model, input: ["text"] }] }));
  const fresh = adapter.resolveSelection(request);
  assert.equal(fresh.ok, false);
  assert.equal(fresh.code, "image-attachment-unsupported");
  assert.equal(adapter.revalidateHandle(selected.handle).ok, false);
});

test("revalidation cannot switch an issued handle to another ready account at the same revision", async () => {
  const { host } = createTestHost();
  const adapter = createModelCapabilityAdapter(host);
  const personal = await adapter.connectApiKey({ providerId: "openai", label: "Personal" });
  const work = await adapter.connectApiKey({ providerId: "openai", label: "Work" });
  assert.equal(personal.ok, true);
  assert.equal(work.ok, true);
  const selected = adapter.resolveSelection({
    providerId: "openai",
    accountId: personal.account.accountId,
    modelId: SAMPLE_MODELS.openaiChat.id,
  });
  assert.equal(selected.ok, true);
  const mixed = { ...selected.handle, accountId: work.account.accountId };
  assert.equal(adapter.revalidateHandle(mixed).ok, false);
  assert.equal(adapter.revalidateHandle(selected.handle).ok, true);
});

test("a client grant alone cannot advertise sign-in when the host has no sign-in action", async () => {
  const { host } = createTestHost({ omitActions: true, policy: { verifiedOAuthProviders: ["openai"] } });
  const adapter = createModelCapabilityAdapter(host);
  const method = "oauth-subscription";
  const result = await adapter.startSignIn({ providerId: "openai", label: "Work", method });
  assert.equal(result.ok, false);
  assert.equal(result.code, "host-action-unavailable");
  const flow = adapter.inspectProvider("openai")?.authMethods.find(m => m.method === method);
  assert.equal(flow?.availability, "unavailable");
  assert.equal(flow.reason?.code, result.code);
});

test("refuses stale selections, removed/unavailable auth, mismatched provider and desktop-to-phone drift", () => {
  const { host, accounts, setProviders, setForm } = createTestHost({
    form: "computer",
    policy: { verifiedOAuthProviders: ["openai"] },
    accounts: [
      {
        accountId: "acc-openai-oauth",
        providerId: "openai",
        label: "ChatGPT",
        method: "oauth-subscription",
        status: "ready",
        revision: 2,
      },
      {
        accountId: "acc-anthropic-expired",
        providerId: "anthropic",
        label: "Expired",
        method: "api-key",
        status: "expired",
        revision: 1,
      },
      {
        accountId: "acc-anthropic-missing-secret",
        providerId: "anthropic",
        label: "Missing Secret",
        method: "api-key",
        status: "missing-secret",
        revision: 1,
      },
      {
        accountId: "acc-anthropic-unavailable",
        providerId: "anthropic",
        label: "Unavailable",
        method: "api-key",
        status: "unavailable",
        revision: 1,
      },
    ],
  });

  const adapter = createModelCapabilityAdapter(host);

  const mismatch = adapter.resolveSelection({
    providerId: "anthropic",
    modelId: SAMPLE_MODELS.anthropicAlwaysThink.id,
    accountId: "acc-openai-oauth",
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, "account-provider-mismatch");

  assert.equal(
    adapter.resolveSelection({
      providerId: "anthropic",
      modelId: SAMPLE_MODELS.anthropicAlwaysThink.id,
      accountId: "acc-anthropic-expired",
    }).ok,
    false,
  );
  const expiredRes = adapter.resolveSelection({
    providerId: "anthropic",
    modelId: SAMPLE_MODELS.anthropicAlwaysThink.id,
    accountId: "acc-anthropic-expired",
  });
  assert.equal(expiredRes.ok, false);
  assert.equal(expiredRes.code, "account-expired");

  const missingSecretRes = adapter.resolveSelection({
    providerId: "anthropic",
    modelId: SAMPLE_MODELS.anthropicAlwaysThink.id,
    accountId: "acc-anthropic-missing-secret",
  });
  assert.equal(missingSecretRes.ok, false);
  assert.equal(missingSecretRes.code, "account-secret-missing");

  const unavailableRes = adapter.resolveSelection({
    providerId: "anthropic",
    modelId: SAMPLE_MODELS.anthropicAlwaysThink.id,
    accountId: "acc-anthropic-unavailable",
  });
  assert.equal(unavailableRes.ok, false);
  assert.equal(unavailableRes.code, "account-unavailable");

  const classifierOnChatGptOAuth = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiClassifier.id,
    accountId: "acc-openai-oauth",
    expectedModelType: "classifier",
  });
  assert.equal(classifierOnChatGptOAuth.ok, false);
  assert.equal(classifierOnChatGptOAuth.code, "model-not-available-for-account");

  const staleExpectedRev = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "acc-openai-oauth",
    expectedAccountRevision: 1,
  });
  assert.equal(staleExpectedRev.ok, false);
  assert.equal(staleExpectedRev.code, "stale-account-selection");

  const resolved = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "acc-openai-oauth",
    thinkingLevel: "xhigh",
    expectedAccountRevision: 2,
  });
  assert.equal(resolved.ok, true);

  setForm("phone");
  const onPhone = adapter.revalidateHandle(resolved.handle);
  assert.equal(onPhone.ok, false);
  assert.equal(onPhone.code, "oauth-node-only-on-phone");
  setForm("computer");

  accounts.update("acc-openai-oauth", { revision: 3 });
  const staleHandleRev = adapter.revalidateHandle(resolved.handle);
  assert.equal(staleHandleRev.ok, false);
  assert.equal(staleHandleRev.code, "stale-account-selection");

  const refreshed = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "acc-openai-oauth",
    thinkingLevel: "xhigh",
  });
  assert.equal(refreshed.ok, true);

  setProviders(createSyntheticProviders({ openaiModels: [SAMPLE_MODELS.openaiFastTextOnly] }), 2);
  const removedModel = adapter.revalidateHandle(refreshed.handle);
  assert.equal(removedModel.ok, false);
  assert.equal(removedModel.code, "stale-model-selection");

  setProviders(
    createSyntheticProviders({
      openaiModels: [
        {
          ...SAMPLE_MODELS.openaiChat,
          thinkingLevelMap: { off: "none", low: "low", medium: "medium", high: "high", xhigh: null },
        },
      ],
    }),
    3,
  );
  const droppedThinking = adapter.revalidateHandle(refreshed.handle);
  assert.equal(droppedThinking.ok, false);
  assert.equal(droppedThinking.code, "unsupported-thinking-level");
});

test("strips raw secret fields from all account projections and rejects raw keys passed as secretRef", async () => {
  const { host, accounts } = createTestHost({
    form: "computer",
    accounts: [
      {
        accountId: "acc-leaky",
        providerId: "openai",
        label: "Leaky",
        method: "api-key",
        status: "ready",
        revision: 1,
        secretRef: "openai-main",
        apiKey: "sk-synthetic-should-never-surface",
        access: "eyJ-synthetic-access",
        refresh: "rt-synthetic-refresh",
        headers: { Authorization: "Bearer secret" },
      },
    ],
  });

  const adapter = createModelCapabilityAdapter(host);
  const listed = adapter.listAccounts("openai");
  assert.equal(listed.length, 1);
  const serialized = JSON.stringify(listed);
  assert.equal(serialized.includes("sk-synthetic"), false);
  assert.equal(serialized.includes("eyJ-synthetic"), false);
  assert.equal(serialized.includes("rt-synthetic"), false);
  assert.equal(serialized.includes("Bearer"), false);
  assert.equal(Object.isFrozen(listed[0]), true);

  const badRef = await adapter.connectApiKey({
    providerId: "openai",
    label: "Bad Ref",
    secretRef: "sk-proj_ABC123",
  });
  assert.equal(badRef.ok, false);
  assert.equal(badRef.code, "invalid-secret-ref");
  assert.equal(accounts.connectCalls.length, 0);

  const goodConnect = await adapter.connectApiKey({
    providerId: "openai",
    label: "Good",
    secretRef: "openai-secondary-2",
  });
  assert.equal(goodConnect.ok, true);
  assert.equal(JSON.stringify(goodConnect).includes("SYNTHETIC-SECRET"), false);
});

test("gates host-owned sign-in and key actions by policy and platform before delegating", async () => {
  const { host, accounts, setForm } = createTestHost({ form: "computer" });
  const adapter = createModelCapabilityAdapter(host);

  const claudeOAuth = await adapter.startSignIn({
    providerId: "anthropic",
    label: "Claude",
    method: "oauth-subscription",
  });
  assert.equal(claudeOAuth.ok, false);
  assert.equal(claudeOAuth.code, "subscription-prohibited-by-provider");
  assert.equal(accounts.signInCalls.length, 0);

  const unregOpenai = await adapter.startSignIn({
    providerId: "openai",
    label: "ChatGPT",
    method: "oauth-subscription",
  });
  assert.equal(unregOpenai.ok, false);
  assert.equal(unregOpenai.code, "oauth-client-unregistered");
  assert.equal(accounts.signInCalls.length, 0);

  const unverifiedKey = await adapter.connectApiKey({
    providerId: "xai",
    label: "xAI",
    secretRef: "xai-key",
  });
  assert.equal(unverifiedKey.ok, false);
  assert.equal(unverifiedKey.code, "provider-unverified");
  assert.equal(accounts.connectCalls.length, 0);

  setForm("phone");
  const phoneSignIn = await adapter.startSignIn({
    providerId: "openai",
    label: "ChatGPT Phone",
    method: "oauth-subscription",
  });
  assert.equal(phoneSignIn.ok, false);
  assert.equal(phoneSignIn.code, "oauth-node-only-on-phone");
  assert.equal(accounts.signInCalls.length, 0);

  const noActionHost = createTestHost({ form: "computer", omitActions: true }).host;
  const noActionAdapter = createModelCapabilityAdapter(noActionHost);
  const missingConnect = await noActionAdapter.connectApiKey({
    providerId: "openai",
    label: "Work",
    secretRef: "openai-work",
  });
  assert.equal(missingConnect.ok, false);
  assert.equal(missingConnect.code, "host-action-unavailable");
});

test("accepts plain structuredClone CatalogueSnapshot from worker boundary identically to PiCatalogue", () => {
  const { host } = createTestHost({
    form: "computer",
    accounts: [
      {
        accountId: "acc-google-1",
        providerId: "google",
        label: "Gemini",
        method: "api-key",
        status: "ready",
        revision: 1,
        secretRef: "gemini-main",
      },
    ],
  });
  const plainSnapshot = structuredClone(projectPiCatalogue(host.catalogue, 4));
  const snapshotAdapter = createModelCapabilityAdapter({
    ...host,
    catalogue: plainSnapshot,
  });

  const models = snapshotAdapter.listModels({ providerId: "google", accountId: "acc-google-1" });
  assert.equal(models.length, 2);
  const res = snapshotAdapter.resolveSelection({
    providerId: "google",
    modelId: SAMPLE_MODELS.googleText.id,
    accountId: "acc-google-1",
    thinkingLevel: "high",
    attachments: [{ kind: "image", bytes: 4096 }],
    answerLimit: { maxOutputTokens: 4096 },
  });
  assert.equal(res.ok, true);
  assert.equal(res.handle.catalogueRevision, 4);
  assert.equal(res.handle.thinkingLevel, "high");
  assert.ok(res.handle.answerLimit);
  assert.equal(res.handle.answerLimit.mode, "enforced");
  assert.equal(res.handle.answerLimit.maxOutputTokens, 4096);
});

test("rejects unsupported auth methods, stale catalogue revision, method drift, API drift and invalid runtime thinking levels", async () => {
  const { host, accounts, setProviders } = createTestHost({
    form: "computer",
    policy: { verifiedOAuthProviders: ["openai"] },
    accounts: [
      {
        accountId: "acc-openai-key",
        providerId: "openai",
        label: "API Key",
        method: "api-key",
        status: "ready",
        revision: 1,
        secretRef: "openai-key",
      },
    ],
  });

  const adapter = createModelCapabilityAdapter(host);

  const codexKey = await adapter.connectApiKey({
    providerId: "openai-codex",
    label: "Codex Key",
    secretRef: "codex-key",
  });
  assert.equal(codexKey.ok, false);
  assert.equal(codexKey.code, "auth-method-unsupported");

  const invalidRuntimeThinking = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "acc-openai-key",
    thinkingLevel: "turbo" as never,
  });
  assert.equal(invalidRuntimeThinking.ok, false);
  assert.equal(invalidRuntimeThinking.code, "unsupported-thinking-level");

  const staleCatRev = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "acc-openai-key",
    expectedCatalogueRevision: 99,
  });
  assert.equal(staleCatRev.ok, false);
  assert.equal(staleCatRev.code, "stale-model-selection");

  const resolved = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "acc-openai-key",
  });
  assert.equal(resolved.ok, true);

  accounts.update("acc-openai-key", { method: "oauth-subscription" });
  const methodDrift = adapter.revalidateHandle(resolved.handle);
  assert.equal(methodDrift.ok, false);
  assert.equal(methodDrift.code, "stale-account-selection");

  accounts.update("acc-openai-key", { method: "api-key" });
  setProviders(
    createSyntheticProviders({
      openaiModels: [{ ...SAMPLE_MODELS.openaiChat, api: "openai-completions" }],
    }),
    2,
  );
  const apiDrift = adapter.revalidateHandle(resolved.handle);
  assert.equal(apiDrift.ok, false);
  assert.equal(apiDrift.code, "stale-model-selection");
});

test("revalidation refuses changed prices, modalities, input limits or answer limits while allowing unrelated catalogue refreshes", () => {
  const { host, setProviders } = createTestHost({
    form: "computer",
    accounts: [
      {
        accountId: "acc-openai-1",
        providerId: "openai",
        label: "Primary",
        method: "api-key",
        status: "ready",
        revision: 1,
        secretRef: "openai-primary",
      },
    ],
  });
  const adapter = createModelCapabilityAdapter(host);

  const selected = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "acc-openai-1",
    thinkingLevel: "high",
    attachments: [
      { kind: "image", messageIndex: 0, bytes: 1_000 },
      { kind: "image", messageIndex: 0, bytes: 1_000 },
    ],
    answerLimit: { maxOutputTokens: 4_096 },
  });
  assert.equal(selected.ok, true);

  setProviders(
    createSyntheticProviders({
      openaiModels: [
        { ...SAMPLE_MODELS.openaiChat, cost: { ...SAMPLE_MODELS.openaiChat.cost, output: 40 } },
      ],
    }),
    1,
  );
  const priceDriftSameRev = adapter.revalidateHandle(selected.handle);
  assert.equal(priceDriftSameRev.ok, false);
  assert.equal(priceDriftSameRev.code, "stale-model-selection");

  setProviders(
    createSyntheticProviders({
      openaiModels: [{ ...SAMPLE_MODELS.openaiChat, maxTokens: 2_048 }],
    }),
    2,
  );
  const limitExceeded = adapter.revalidateHandle(selected.handle);
  assert.equal(limitExceeded.ok, false);
  assert.equal(limitExceeded.code, "output-token-limit-exceeded");

  setProviders(
    createSyntheticProviders({
      openaiModels: [{ ...SAMPLE_MODELS.openaiChat, maxTokens: 8_192 }],
    }),
    3,
  );
  const ceilingChanged = adapter.revalidateHandle(selected.handle);
  assert.equal(ceilingChanged.ok, false);
  assert.equal(ceilingChanged.code, "stale-model-selection");

  setProviders(
    createSyntheticProviders({
      openaiModels: [
        {
          ...SAMPLE_MODELS.openaiChat,
          inputLimits: { maxRequestBytes: 20_000_000, images: { maxPerMessage: 1, maxPerRequest: 8 } },
        },
      ],
    }),
    4,
  );
  const tightenedImages = adapter.revalidateHandle(selected.handle);
  assert.equal(tightenedImages.ok, false);
  assert.equal(tightenedImages.code, "too-many-images-per-message");

  setProviders(
    createSyntheticProviders({
      openaiModels: [{ ...SAMPLE_MODELS.openaiChat, input: ["text"] }],
    }),
    5,
  );
  const droppedImage = adapter.revalidateHandle(selected.handle);
  assert.equal(droppedImage.ok, false);
  assert.equal(droppedImage.code, "image-attachment-unsupported");

  setProviders(
    createSyntheticProviders({
      anthropicModels: [
        { ...SAMPLE_MODELS.anthropicAlwaysThink, cost: { ...SAMPLE_MODELS.anthropicAlwaysThink.cost, output: 30 } },
      ],
    }),
    6,
  );
  const unrelatedRefresh = adapter.revalidateHandle(selected.handle);
  assert.equal(unrelatedRefresh.ok, true);
  assert.equal(unrelatedRefresh.handle.catalogueRevision, 6);
  assert.equal(adapter.revalidateHandle(unrelatedRefresh.handle).ok, true);

  const textOnlySelection = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "acc-openai-1",
  });
  assert.equal(textOnlySelection.ok, true);
  setProviders(
    createSyntheticProviders({
      openaiModels: [{ ...SAMPLE_MODELS.openaiChat, input: ["text"] }],
    }),
    7,
  );
  const modalityDriftNoAttachments = adapter.revalidateHandle(textOnlySelection.handle);
  assert.equal(modalityDriftNoAttachments.ok, false);
  assert.equal(modalityDriftNoAttachments.code, "stale-model-selection");
});

test("host-authoritative binding accepts opaque handleId keys and structuredClone copies while rejecting forged, tampered or cross-adapter handles", () => {
  const { host } = createTestHost({
    form: "computer",
    accounts: [
      {
        accountId: "acc-a",
        providerId: "openai",
        label: "A",
        method: "api-key",
        status: "ready",
        revision: 1,
      },
      {
        accountId: "acc-b",
        providerId: "openai",
        label: "B",
        method: "api-key",
        status: "ready",
        revision: 1,
      },
    ],
  });
  const adapter = createModelCapabilityAdapter(host);
  const otherAdapter = createModelCapabilityAdapter(host);

  const selA = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "acc-a",
  });
  const selB = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "acc-b",
  });
  assert.equal(selA.ok, true);
  assert.equal(selB.ok, true);

  assert.equal(selA.handle.handleId.includes("acc-a"), false);
  assert.equal(adapter.revalidateHandle(selA.handle.handleId).ok, true);
  assert.equal(adapter.revalidateHandle(structuredClone(selA.handle)).ok, true);

  const swappedHandleId = adapter.revalidateHandle({ ...selA.handle, handleId: selB.handle.handleId });
  assert.equal(swappedHandleId.ok, false);
  assert.equal(swappedHandleId.code, "invalid-selection");

  const tamperedPrice = adapter.revalidateHandle({
    ...selA.handle,
    cost: { ...selA.handle.cost, output: 1 },
  });
  assert.equal(tamperedPrice.ok, false);
  assert.equal(tamperedPrice.code, "invalid-selection");

  const forgedKey = adapter.revalidateHandle("handle:999:forged");
  assert.equal(forgedKey.ok, false);
  assert.equal(forgedKey.code, "invalid-selection");

  const crossAdapter = otherAdapter.revalidateHandle(selA.handle);
  assert.equal(crossAdapter.ok, false);
  assert.equal(crossAdapter.code, "invalid-selection");

  assert.equal(adapter.revalidateHandle(selA.handle).ok, true);
});

test("existing ready accounts remain usable when host omits connect and sign-in actions", async () => {
  const { host } = createTestHost({
    form: "computer",
    omitActions: true,
    policy: { verifiedOAuthProviders: ["openai"] },
    accounts: [
      {
        accountId: "acc-existing-key",
        providerId: "openai",
        label: "Existing Key",
        method: "api-key",
        status: "ready",
        revision: 1,
        secretRef: "openai-existing",
      },
      {
        accountId: "acc-existing-oauth",
        providerId: "openai",
        label: "Existing OAuth",
        method: "oauth-subscription",
        status: "ready",
        revision: 2,
      },
    ],
  });
  const adapter = createModelCapabilityAdapter(host);

  const inspected = adapter.inspectProvider("openai");
  assert.ok(inspected);
  assert.equal(inspected.readyAccountCount, 2);
  for (const flow of inspected.authMethods) {
    assert.equal(flow.availability, "unavailable");
    assert.equal(flow.reason?.code, "host-action-unavailable");
    assert.equal(flow.usableForExistingAccounts, true);
  }

  const addKey = await adapter.connectApiKey({ providerId: "openai", label: "New Key" });
  assert.equal(addKey.ok, false);
  assert.equal(addKey.code, "host-action-unavailable");

  const addOAuth = await adapter.startSignIn({
    providerId: "openai",
    label: "New OAuth",
    method: "oauth-subscription",
  });
  assert.equal(addOAuth.ok, false);
  assert.equal(addOAuth.code, "host-action-unavailable");

  assert.equal(adapter.listModels({ providerId: "openai", accountId: "acc-existing-key" }).length, 3);
  assert.equal(adapter.listModels({ providerId: "openai", accountId: "acc-existing-oauth" }).length, 2);

  const keySel = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "acc-existing-key",
  });
  assert.equal(keySel.ok, true);
  assert.equal(adapter.revalidateHandle(keySel.handle).ok, true);

  const oauthSel = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "acc-existing-oauth",
  });
  assert.equal(oauthSel.ok, true);
  assert.equal(adapter.revalidateHandle(oauthSel.handle).ok, true);
});

test("strips free-form account errors, raw host rejection messages and endpoint URLs", async () => {
  const leakyModel = {
    ...SAMPLE_MODELS.openaiChat,
    baseUrl: "https://user:pass@proxy.example.invalid/v1?api_key=SYNTHETIC-ENDPOINT-LEAK",
  };
  const leakyProvider = {
    ...createSyntheticProviders({ openaiModels: [leakyModel] })[0]!,
    baseUrl: "https://user:pass@proxy.example.invalid/v1?token=SYNTHETIC-PROVIDER-LEAK",
  };
  const adapter = createModelCapabilityAdapter({
    form: "computer",
    secretStorage: "keychain",
    catalogue: {
      getProviders: () => [leakyProvider],
      getProvider: id => (id === "openai" ? leakyProvider : undefined),
    },
    catalogueRevision: 1,
    accounts: {
      listAccounts: () => [
        {
          accountId: "acc-err",
          providerId: "openai",
          label: "Broken",
          method: "api-key",
          status: "error",
          revision: 1,
          statusDetail: "Bearer SYNTHETIC-DETAIL-LEAK refused",
        },
        {
          accountId: "acc-throw-filter",
          providerId: "openai",
          label: "Filter Throw",
          method: "api-key",
          status: "ready",
          revision: 1,
        },
      ],
      getAccount: id =>
        id === "acc-err"
          ? {
              accountId: "acc-err",
              providerId: "openai",
              label: "Broken",
              method: "api-key",
              status: "error",
              revision: 1,
              statusDetail: "Bearer SYNTHETIC-DETAIL-LEAK refused",
            }
          : id === "acc-throw-filter"
            ? {
                accountId: "acc-throw-filter",
                providerId: "openai",
                label: "Filter Throw",
                method: "api-key",
                status: "ready",
                revision: 1,
              }
            : undefined,
      filterAccountModels() {
        throw new Error("SYNTHETIC-FILTER-ERROR-LEAK");
      },
      async connectApiKey() {
        throw new Error("HTTP 401 Bearer SYNTHETIC-CONNECT-LEAK");
      },
      async startSignIn() {
        return {
          ok: false,
          code: "not-a-real-code" as never,
          text: { en: "SYNTHETIC-UNKNOWN-CODE-LEAK", zh: "SYNTHETIC-UNKNOWN-CODE-LEAK" },
        };
      },
      async revokeAccount() {
        throw new Error("SYNTHETIC-REVOKE-LEAK");
      },
      async recheckAccount() {
        throw new Error("SYNTHETIC-RECHECK-LEAK");
      },
    },
    policy: { verifiedOAuthProviders: ["openai"] },
  });

  const listed = adapter.listAccounts("openai");
  assert.equal(JSON.stringify(listed).includes("SYNTHETIC-DETAIL-LEAK"), false);
  const errAccount = listed.find(a => a.accountId === "acc-err");
  assert.equal(errAccount?.statusReason?.code, "account-unavailable");

  const inspected = adapter.inspectProvider("openai");
  assert.ok(inspected);
  assert.equal(JSON.stringify(inspected).includes("SYNTHETIC-PROVIDER-LEAK"), false);
  assert.equal(JSON.stringify(inspected).includes("proxy.example.invalid"), false);

  const models = adapter.listModels({ providerId: "openai" });
  assert.equal(JSON.stringify(models).includes("SYNTHETIC-ENDPOINT-LEAK"), false);

  const filteredSel = adapter.resolveSelection({
    providerId: "openai",
    modelId: leakyModel.id,
    accountId: "acc-throw-filter",
  });
  assert.equal(filteredSel.ok, false);
  assert.equal(filteredSel.code, "model-not-available-for-account");
  assert.equal(JSON.stringify(filteredSel).includes("SYNTHETIC-FILTER-ERROR-LEAK"), false);

  const connectRes = await adapter.connectApiKey({ providerId: "openai", label: "Work" });
  assert.equal(connectRes.ok, false);
  assert.equal(connectRes.code, "account-unavailable");
  assert.equal(JSON.stringify(connectRes).includes("SYNTHETIC-CONNECT-LEAK"), false);

  const signInRes = await adapter.startSignIn({
    providerId: "openai",
    label: "Work",
    method: "oauth-subscription",
  });
  assert.equal(signInRes.ok, false);
  assert.equal(signInRes.code, "account-unavailable");
  assert.equal(JSON.stringify(signInRes).includes("SYNTHETIC-UNKNOWN-CODE-LEAK"), false);

  const revokeRes = await adapter.revokeAccount("acc-err");
  assert.equal(revokeRes.ok, false);
  assert.equal(revokeRes.code, "account-unavailable");
  assert.equal(JSON.stringify(revokeRes).includes("SYNTHETIC-REVOKE-LEAK"), false);

  const recheckRes = await adapter.recheckAccount("acc-err");
  assert.equal(recheckRes.ok, false);
  assert.equal(recheckRes.code, "account-unavailable");
  assert.equal(JSON.stringify(recheckRes).includes("SYNTHETIC-RECHECK-LEAK"), false);
});

test("single-provider lookups avoid full-catalogue scans and reuse projected worker snapshots per revision", () => {
  const providers = createSyntheticProviders();
  const byId = new Map(providers.map(p => [p.id, p]));
  let getAllCount = 0;
  let getOneCount = 0;

  const adapter = createModelCapabilityAdapter({
    form: "computer",
    secretStorage: "keychain",
    catalogue: {
      getProviders() {
        getAllCount += 1;
        return providers;
      },
      getProvider(id: string) {
        getOneCount += 1;
        return byId.get(id);
      },
    },
    catalogueRevision: 1,
    accounts: {
      listAccounts: () => [
        {
          accountId: "acc-1",
          providerId: "openai",
          label: "Main",
          method: "api-key",
          status: "ready",
          revision: 1,
        },
      ],
      getAccount: id =>
        id === "acc-1"
          ? {
              accountId: "acc-1",
              providerId: "openai",
              label: "Main",
              method: "api-key",
              status: "ready",
              revision: 1,
            }
          : undefined,
    },
  });

  assert.ok(adapter.inspectProvider("openai"));
  assert.equal(adapter.listModels({ providerId: "openai" }).length, 3);
  const sel = adapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "acc-1",
  });
  assert.equal(sel.ok, true);
  assert.equal(adapter.revalidateHandle(sel.handle).ok, true);
  assert.equal(getAllCount, 0);
  assert.equal(getOneCount, 4);

  let snapshotModelsReads = 0;
  const workerSnapshot = {
    revision: 1,
    providers: [
      {
        id: "openai",
        name: "OpenAI",
        auth: { apiKey: { name: "OpenAI API key", interactiveLogin: true } },
        get models() {
          snapshotModelsReads += 1;
          return [
            {
              ...SAMPLE_MODELS.openaiChat,
              supportedThinkingLevels: ["low", "high"] as const,
            },
          ];
        },
      },
    ],
  };

  const snapAdapter = createModelCapabilityAdapter({
    form: "computer",
    secretStorage: "keychain",
    catalogue: workerSnapshot,
    accounts: {
      listAccounts: () => [
        {
          accountId: "acc-1",
          providerId: "openai",
          label: "Main",
          method: "api-key",
          status: "ready",
          revision: 1,
        },
      ],
      getAccount: id =>
        id === "acc-1"
          ? {
              accountId: "acc-1",
              providerId: "openai",
              label: "Main",
              method: "api-key",
              status: "ready",
              revision: 1,
            }
          : undefined,
    },
  });

  assert.ok(snapAdapter.inspectProvider("openai"));
  assert.equal(snapAdapter.listModels({ providerId: "openai" }).length, 1);
  const snapSel = snapAdapter.resolveSelection({
    providerId: "openai",
    modelId: SAMPLE_MODELS.openaiChat.id,
    accountId: "acc-1",
    thinkingLevel: "high",
  });
  assert.equal(snapSel.ok, true);
  assert.deepEqual(snapSel.handle.supportedThinkingLevels, ["low", "high"]);
  assert.equal(snapAdapter.revalidateHandle(snapSel.handle).ok, true);
  assert.equal(snapshotModelsReads, 1);
});
