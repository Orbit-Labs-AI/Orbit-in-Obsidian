import type {
  AccountActionResult,
  AccountInput,
  AccountRegistryPort,
  ConnectApiKeyRequest,
  DeviceForm,
  ModelHostPort,
  PiAnyModel,
  PiCatalogue,
  PiChatModel,
  PiClassifierModel,
  PiImageModel,
  PiProvider,
  ProviderPolicyConfig,
  RevokeAccountResult,
  SecretStorageKind,
  StartSignInRequest,
} from "../../../src/modules/model/index.ts";

export const SAMPLE_MODELS = {
  openaiChat: {
    id: "gpt-5.4",
    name: "GPT-5.4",
    api: "openai-responses",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    reasoning: true,
    thinkingLevelMap: {
      off: "none",
      minimal: null,
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
    },
    input: ["text", "image"],
    inputLimits: {
      maxRequestBytes: 20_000_000,
      images: {
        maxPerMessage: 4,
        maxPerRequest: 8,
        resize: { maxWidth: 2048, maxHeight: 2048, maxBytes: 4_000_000, jpegQuality: 85 },
      },
    },
    cost: { input: 2.5, output: 10, cacheRead: 0.25, cacheWrite: 0 },
    contextWindow: 400_000,
    maxTokens: 32_768,
  } satisfies PiChatModel,

  openaiFastTextOnly: {
    id: "gpt-4.1-nano",
    name: "GPT-4.1 Nano",
    api: "openai-responses",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    reasoning: false,
    input: ["text"],
    cost: { input: 0.1, output: 0.4, cacheRead: 0.025, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 16_384,
  } satisfies PiChatModel,

  openaiClassifier: {
    type: "classifier",
    id: "gpt-5-decision",
    name: "GPT-5 Decision",
    api: "openai-decisions",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    input: ["text"],
    cost: { input: 0.2, output: 0.2, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 32_000,
  } satisfies PiClassifierModel,

  anthropicAlwaysThink: {
    id: "claude-opus-thinking",
    name: "Claude Opus Thinking",
    api: "anthropic-messages",
    provider: "anthropic",
    baseUrl: "https://api.anthropic.com",
    reasoning: true,
    thinkingLevelMap: {
      off: null,
      minimal: null,
      low: "low",
      medium: "medium",
      high: "high",
      max: "max",
    },
    input: ["text", "image"],
    inputLimits: {
      maxRequestBytes: 10_000_000,
      images: { maxPerMessage: 2, maxPerRequest: 4 },
    },
    cost: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
    contextWindow: 200_000,
    maxTokens: 64_000,
  } satisfies PiChatModel,

  googleText: {
    id: "gemini-2.5-flash",
    name: "Gemini 2.5 Flash",
    api: "google-generative-ai",
    provider: "google",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 0.3, output: 2.5, cacheRead: 0.075, cacheWrite: 0 },
    contextWindow: 1_000_000,
    maxTokens: 65_536,
  } satisfies PiChatModel,

  googleImageGen: {
    type: "image",
    id: "imagen-4",
    name: "Imagen 4",
    api: "pi-image",
    provider: "google",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    input: ["text"],
    output: ["image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, imageOutput: 40 },
  } satisfies PiImageModel,

  codexChat: {
    id: "gpt-5.3-codex",
    name: "GPT-5.3 Codex",
    api: "openai-codex-responses",
    provider: "openai-codex",
    baseUrl: "https://chatgpt.com/backend-api",
    reasoning: true,
    thinkingLevelMap: { off: "none", low: "low", medium: "medium", high: "high", xhigh: "xhigh" },
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 272_000,
    maxTokens: 32_768,
  } satisfies PiChatModel,

  ultraChat: {
    id: "gemini-ultra-preview",
    name: "Gemini Ultra Preview",
    api: "google-interactions",
    provider: "google-ai-ultra",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 1_000_000,
    maxTokens: 65_536,
  } satisfies PiChatModel,

  bedrockChat: {
    id: "us.anthropic.claude-sonnet-4-5",
    name: "Claude Sonnet 4.5 (Bedrock)",
    api: "bedrock-converse-stream",
    provider: "amazon-bedrock",
    baseUrl: "https://bedrock-runtime.us-east-1.amazonaws.com",
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
    contextWindow: 200_000,
    maxTokens: 16_384,
  } satisfies PiChatModel,

  xaiChat: {
    id: "grok-4",
    name: "Grok 4",
    api: "openai-completions",
    provider: "xai",
    baseUrl: "https://api.x.ai/v1",
    reasoning: true,
    input: ["text"],
    cost: { input: 3, output: 15, cacheRead: 0.75, cacheWrite: 0 },
    contextWindow: 256_000,
    maxTokens: 32_768,
  } satisfies PiChatModel,

  ambientChat: {
    id: "local-ambient-1",
    name: "Local Ambient 1",
    api: "openai-completions",
    provider: "local-ambient",
    baseUrl: "https://ambient.example.invalid/v1",
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 64_000,
    maxTokens: 8_192,
  } satisfies PiChatModel,
} as const;

export function createSyntheticProviders(overrides?: {
  openaiModels?: readonly PiAnyModel[];
  anthropicModels?: readonly PiChatModel[];
}): readonly PiProvider[] {
  const openaiAll: readonly PiAnyModel[] = overrides?.openaiModels ?? [
    SAMPLE_MODELS.openaiChat,
    SAMPLE_MODELS.openaiFastTextOnly,
    SAMPLE_MODELS.openaiClassifier,
  ];
  const openaiChat = openaiAll.filter((m): m is PiChatModel => m.type === undefined || m.type === "chat");
  const anthropicChat = overrides?.anthropicModels ?? [SAMPLE_MODELS.anthropicAlwaysThink];

  return [
    {
      id: "openai",
      name: "OpenAI",
      baseUrl: "https://api.openai.com/v1",
      auth: {
        apiKey: { name: "OpenAI API key", login: async () => ({ type: "api_key" }) },
        oauth: {
          name: "OpenAI (ChatGPT subscription)",
          isSubscription: true,
          loginLabel: "Sign in with ChatGPT",
          login: async () => ({ type: "oauth" }),
          refresh: async () => ({ type: "oauth" }),
          toAuth: async () => ({}),
        },
      },
      getModels: () => openaiChat,
      getAllModels: () => openaiAll,
      getDefaultModelId: () => SAMPLE_MODELS.openaiChat.id,
    },
    {
      id: "anthropic",
      name: "Anthropic",
      baseUrl: "https://api.anthropic.com",
      auth: {
        apiKey: { name: "Anthropic API key", login: async () => ({ type: "api_key" }) },
        oauth: {
          name: "Anthropic (Claude Pro/Max)",
          isSubscription: true,
          login: async () => ({ type: "oauth" }),
          refresh: async () => ({ type: "oauth" }),
          toAuth: async () => ({}),
        },
      },
      getModels: () => anthropicChat,
      getDefaultModelId: () => SAMPLE_MODELS.anthropicAlwaysThink.id,
    },
    {
      id: "google",
      name: "Google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      auth: {
        apiKey: { name: "Gemini API key", login: async () => ({ type: "api_key" }) },
      },
      getModels: () => [SAMPLE_MODELS.googleText],
      getAllModels: () => [SAMPLE_MODELS.googleText, SAMPLE_MODELS.googleImageGen],
      getDefaultModelId: () => SAMPLE_MODELS.googleText.id,
    },
    {
      id: "openai-codex",
      name: "OpenAI Codex",
      baseUrl: "https://chatgpt.com/backend-api",
      auth: {
        oauth: {
          name: "OpenAI (ChatGPT Plus/Pro)",
          isSubscription: true,
          login: async () => ({ type: "oauth" }),
          refresh: async () => ({ type: "oauth" }),
          toAuth: async () => ({}),
        },
      },
      getModels: () => [SAMPLE_MODELS.codexChat],
    },
    {
      id: "google-ai-ultra",
      name: "Google AI Ultra plan",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      auth: {
        oauth: {
          name: "Google AI Ultra plan",
          isSubscription: true,
          loginLabel: "Sign in with Google (AI Ultra)",
          signedInLabel: "Google AI Ultra plan connected",
          login: async () => ({ type: "oauth" }),
          refresh: async () => ({ type: "oauth" }),
          toAuth: async () => ({}),
        },
      },
      getModels: () => [SAMPLE_MODELS.ultraChat],
    },
    {
      id: "amazon-bedrock",
      name: "Amazon Bedrock",
      baseUrl: "https://bedrock-runtime.us-east-1.amazonaws.com",
      auth: {
        apiKey: { name: "AWS credentials or bearer token", login: async () => ({ type: "api_key" }) },
      },
      getModels: () => [SAMPLE_MODELS.bedrockChat],
    },
    {
      id: "xai",
      name: "xAI",
      baseUrl: "https://api.x.ai/v1",
      auth: {
        apiKey: { name: "xAI API key", login: async () => ({ type: "api_key" }) },
        oauth: {
          name: "xAI (Grok/X subscription)",
          isSubscription: true,
          login: async () => ({ type: "oauth" }),
          refresh: async () => ({ type: "oauth" }),
          toAuth: async () => ({}),
        },
      },
      getModels: () => [SAMPLE_MODELS.xaiChat],
    },
    {
      id: "local-ambient",
      name: "Local Ambient",
      baseUrl: "https://ambient.example.invalid/v1",
      auth: {
        apiKey: { name: "Ambient environment credentials" },
      },
      getModels: () => [SAMPLE_MODELS.ambientChat],
    },
  ];
}

export function createSyntheticCatalogue(providers: readonly PiProvider[] = createSyntheticProviders()): PiCatalogue {
  const byId = new Map(providers.map(p => [p.id, p]));
  return {
    getProviders: () => [...byId.values()],
    getProvider: id => byId.get(id),
  };
}

export interface FakeAccountHostController {
  readonly port: AccountRegistryPort;
  readonly connectCalls: ConnectApiKeyRequest[];
  readonly signInCalls: StartSignInRequest[];
  readonly revokeCalls: string[];
  readonly recheckCalls: string[];
  put(account: AccountInput & Record<string, unknown>): void;
  update(accountId: string, patch: Partial<AccountInput> & Record<string, unknown>): void;
  remove(accountId: string): void;
  setFilter(accountId: string, filter: (models: readonly PiAnyModel[]) => readonly PiAnyModel[]): void;
}

export function createFakeAccountHost(
  initial: readonly (AccountInput & Record<string, unknown>)[] = [],
  options?: { omitActions?: boolean },
): FakeAccountHostController {
  const store = new Map<string, AccountInput & Record<string, unknown>>();
  const filters = new Map<string, (models: readonly PiAnyModel[]) => readonly PiAnyModel[]>();
  const connectCalls: ConnectApiKeyRequest[] = [];
  const signInCalls: StartSignInRequest[] = [];
  const revokeCalls: string[] = [];
  const recheckCalls: string[] = [];
  let seq = 1;

  for (const item of initial) store.set(item.accountId, { ...item });

  const basePort: AccountRegistryPort = {
    listAccounts(providerId?: string) {
      const all = [...store.values()];
      return providerId === undefined ? all : all.filter(a => a.providerId === providerId);
    },
    getAccount(accountId: string) {
      return store.get(accountId);
    },
    filterAccountModels(accountId: string, models: readonly PiAnyModel[]) {
      const filter = filters.get(accountId);
      return filter ? filter(models) : models;
    },
  };

  const port: AccountRegistryPort = options?.omitActions
    ? basePort
    : {
        ...basePort,
        async connectApiKey(input: ConnectApiKeyRequest): Promise<AccountActionResult> {
          connectCalls.push(input);
          const accountId = `acc-key-${seq++}`;
          const created: AccountInput & Record<string, unknown> = {
            accountId,
            providerId: input.providerId,
            label: input.label,
            method: "api-key",
            status: "ready",
            revision: 1,
            ...(input.secretRef !== undefined ? { secretRef: input.secretRef } : {}),
            apiKey: "SYNTHETIC-SECRET-MUST-NOT-LEAK",
          };
          store.set(accountId, created);
          return { ok: true, account: created };
        },
        async startSignIn(input: StartSignInRequest): Promise<AccountActionResult> {
          signInCalls.push(input);
          const accountId = `acc-oauth-${seq++}`;
          const created: AccountInput & Record<string, unknown> = {
            accountId,
            providerId: input.providerId,
            label: input.label,
            method: input.method,
            status: "ready",
            revision: 1,
            access: "SYNTHETIC-ACCESS-TOKEN-MUST-NOT-LEAK",
            refresh: "SYNTHETIC-REFRESH-TOKEN-MUST-NOT-LEAK",
          };
          store.set(accountId, created);
          return { ok: true, account: created };
        },
        async revokeAccount(accountId: string): Promise<RevokeAccountResult> {
          revokeCalls.push(accountId);
          const existing = store.get(accountId);
          if (!existing) {
            return {
              ok: false,
              code: "account-not-found",
              text: { zh: "未找到账号", en: "Account not found" },
            };
          }
          const revoked = {
            ...existing,
            status: "revoked" as const,
            revision: existing.revision + 1,
          };
          store.set(accountId, revoked);
          return { ok: true, accountId, revision: revoked.revision };
        },
        async recheckAccount(accountId: string): Promise<AccountActionResult> {
          recheckCalls.push(accountId);
          const existing = store.get(accountId);
          if (!existing) {
            return {
              ok: false,
              code: "account-not-found",
              text: { zh: "未找到账号", en: "Account not found" },
            };
          }
          return { ok: true, account: existing };
        },
      };

  return {
    port,
    connectCalls,
    signInCalls,
    revokeCalls,
    recheckCalls,
    put(account) {
      store.set(account.accountId, { ...account });
    },
    update(accountId, patch) {
      const existing = store.get(accountId);
      if (!existing) throw new Error(`Missing account ${accountId}`);
      store.set(accountId, { ...existing, ...patch });
    },
    remove(accountId) {
      store.delete(accountId);
      filters.delete(accountId);
    },
    setFilter(accountId, filter) {
      filters.set(accountId, filter);
    },
  };
}

export function createTestHost(options?: {
  form?: DeviceForm;
  secretStorage?: SecretStorageKind;
  providers?: readonly PiProvider[];
  accounts?: readonly (AccountInput & Record<string, unknown>)[];
  policy?: ProviderPolicyConfig;
  catalogueRevision?: number;
  omitActions?: boolean;
}): { host: ModelHostPort; accounts: FakeAccountHostController; setProviders(p: readonly PiProvider[], rev?: number): void; setForm(form: DeviceForm): void } {
  let providers = options?.providers ?? createSyntheticProviders();
  let catalogueRevision = options?.catalogueRevision ?? 1;
  let form: DeviceForm = options?.form ?? "computer";
  const accounts = createFakeAccountHost(options?.accounts, {
    ...(options?.omitActions !== undefined ? { omitActions: options.omitActions } : {}),
  });

  const host: ModelHostPort = {
    get form() {
      return form;
    },
    secretStorage: options?.secretStorage ?? "keychain",
    get catalogue() {
      return createSyntheticCatalogue(providers);
    },
    get catalogueRevision() {
      return catalogueRevision;
    },
    accounts: accounts.port,
    ...(options?.policy !== undefined ? { policy: options.policy } : {}),
  };

  return {
    host,
    accounts,
    setProviders(next, rev) {
      providers = next;
      catalogueRevision = rev ?? catalogueRevision + 1;
    },
    setForm(next) {
      form = next;
    },
  };
}
