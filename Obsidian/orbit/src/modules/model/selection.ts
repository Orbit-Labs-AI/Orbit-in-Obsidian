import type { AccountFacts, Blocked } from "../../contracts/model.ts";
import type { Words } from "../../kernel/index.ts";
import { createModelCapabilityAdapter } from "./adapter.ts";
import type { CatalogueSnapshot, PiModelCost, PiThinkingLevel } from "../../shared/model/catalogue.ts";
import type { AccountInput, ModelCapability, ResolvedModelHandle } from "./types.ts";

export interface Choice { readonly model: string; readonly name: string; readonly level: string | null }
export interface Payer { readonly provider: string; readonly account: AccountFacts["account"] | null; readonly label: string }
export interface Wanted { readonly model?: string | undefined; readonly level?: string | undefined; readonly pictures?: number | undefined; readonly bytes?: number | undefined }
export interface Facts {
  readonly catalogue: CatalogueSnapshot;
  readonly accounts: readonly AccountFacts[] | null;
  readonly choice: Choice | undefined;
  readonly payers: readonly Payer[];
  readonly longest: number;
}
export interface Plan {
  readonly handle: ResolvedModelHandle;
  readonly payer: AccountFacts;
  readonly model: string;
  readonly name: string;
  readonly providerName: string;
  readonly destination: string;
  readonly pictures: number;
  readonly bytes: number;
}

export const blockedBy = (why: string, zh: string, en: string): Blocked => ({ why, says: { zh, en } });
export const accountsOff = blockedBy("accounts-off", "这个版本还不能连接模型账号。", "This version can't connect model accounts yet.");

const addresses: Readonly<Record<string, (model: string) => string>> = {
  "anthropic/anthropic-messages": () => "https://api.anthropic.com/v1/messages",
  "google/google-generative-ai": model => `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent`,
  "openai/openai-responses": () => "https://api.openai.com/v1/responses",
};
const states: Readonly<Record<Exclude<AccountFacts["state"], "ready">, (label: string) => Words>> = {
  missing: label => ({ zh: `钥匙串里没有“${label}”的密钥。`, en: `The keychain has no key for “${label}”.` }),
  unchecked: label => ({ zh: `还没有检查过“${label}”能不能用。`, en: `“${label}” hasn't been checked yet.` }),
  refused: label => ({ zh: `服务商不接受“${label}”的密钥，它可能已被删除或过期。`, en: `The provider refuses the key of “${label}”. It may have been deleted or have expired.` }),
};

const stateOf = ({ state, label }: AccountFacts): Blocked | null => state === "ready" ? null : { why: `account-${state}`, says: states[state](label) };
const payerAt = (provider: string, payers: readonly Payer[]) => payers.find(one => one.provider === provider);

export function accountsOf(accounts: readonly AccountFacts[], payers: readonly Payer[]) {
  return accounts.map(one => ({
    account: one.account, provider: one.provider, label: one.label, state: one.state,
    inUse: payerAt(one.provider, payers)?.account === one.account, blocked: stateOf(one),
  }));
}

export function dearestOf({ tiers = [], ...cost }: PiModelCost) {
  const rates = [cost, ...tiers];
  return {
    read: Math.max(...rates.flatMap(({ input, cacheRead, cacheWrite }) => [input, cacheRead, cacheWrite])),
    written: Math.max(...rates.map(({ output }) => output)),
  };
}

export function selection({ catalogue, accounts, choice, payers, longest }: Facts) {
  const inputs = (accounts ?? []).map(({ account, provider, label, method, state, revision }): AccountInput => ({
    accountId: account, providerId: provider, label, method, revision, status: state === "ready" ? "ready" : "unavailable",
  }));
  const adapter = createModelCapabilityAdapter({
    form: "computer", secretStorage: "keychain", catalogue,
    accounts: { listAccounts: provider => inputs.filter(one => provider === undefined || one.providerId === provider), getAccount: id => inputs.find(one => one.accountId === id) },
  });
  const offered = adapter.listModels({ type: "chat" }), names = new Map(catalogue.providers.map(({ id, name }) => [id, name]));
  const idOf = ({ providerId, id }: ModelCapability) => `${providerId}/${id}`;
  const nameOf = (provider: string) => names.get(provider) ?? provider;

  const payerOf = (provider: string): AccountFacts | Blocked => {
    if (!accounts) return accountsOff;
    const theirs = accounts.filter(one => one.provider === provider), used = payerAt(provider, payers), at = nameOf(provider);
    const payer = theirs.find(one => one.account === used?.account);
    if (payer) return stateOf(payer) ?? payer;
    if (used) return theirs.length
      ? blockedBy("account-gone", `“${used.label}”已经移除。请选择在 ${at} 改用哪个账号。`, `“${used.label}” was removed. Choose which account to use at ${at}.`)
      : blockedBy("account-gone", `“${used.label}”已经移除，这台设备在 ${at} 没有别的账号了。`, `“${used.label}” was removed, and this device has no other account at ${at}.`);
    return theirs.length
      ? blockedBy("which-account", `还没有选定在 ${at} 用哪个账号付费。`, `No account has been chosen to pay at ${at} yet.`)
      : blockedBy("no-account", `这台设备上还没有 ${at} 的账号。`, `This device has no account at ${at} yet.`);
  };

  const planFor = (model: ModelCapability, wanted: Wanted, level: string | undefined): Plan | Blocked => {
    const payer = payerOf(model.providerId);
    if ("why" in payer) return payer;
    const address = addresses[`${model.providerId}/${model.api}`], { pictures = 0, bytes = 0 } = wanted, providerName = nameOf(model.providerId);
    if (!address) return blockedBy("no-address", `Orbit 不知道 ${model.name} 的地址，所以不会发送。`, `Orbit doesn't know the address of ${model.name}, so nothing is sent.`);
    const found = adapter.resolveSelection({
      providerId: model.providerId, modelId: model.id, accountId: payer.account, expectedModelType: "chat", expectedAccountRevision: payer.revision,
      thinkingLevel: level as PiThinkingLevel | undefined, attachments: Array.from({ length: pictures }, () => ({ kind: "image", messageIndex: 0 })), requestBytes: bytes,
      ...(longest > 0 && { answerLimit: { maxOutputTokens: Math.min(longest, model.maxTokens ?? longest) } }),
    });
    if (!found.ok) return { why: found.code, says: found.text };
    return { handle: found.handle, payer, model: idOf(model), name: model.name, providerName, destination: address(model.id), pictures, bytes };
  };

  return {
    plan(wanted: Wanted): Plan | Blocked {
      const id = wanted.model ?? choice?.model;
      if (id === undefined) return blockedBy("no-choice", "还没有选择模型。", "No model has been chosen yet.");
      const model = offered.find(one => idOf(one) === id), name = choice?.model === id ? choice.name : id;
      if (!model) return blockedBy("model-gone", `${name} 不在模型目录里。`, `${name} isn't in the list of models.`);
      const levels = model.supportedThinkingLevels, level = wanted.level ?? (choice?.model === id ? choice.level ?? undefined : undefined) ?? (levels.length === 1 ? levels[0] : undefined);
      const plan = planFor(model, wanted, level);
      if (level === undefined && !("why" in plan)) return blockedBy("no-level", `还没有为 ${model.name} 选择思考档位。`, `No thinking level has been chosen for ${model.name} yet.`);
      return plan;
    },
    models(find = "") {
      const parts = find.toLowerCase().split(/\s+/).filter(Boolean);
      return offered.filter(one => parts.every(part => `${one.name} ${idOf(one)}`.toLowerCase().includes(part))).map(model => {
        const plan = planFor(model, {}, undefined);
        return {
          model: idOf(model), name: model.name, provider: model.providerId, providerName: nameOf(model.providerId), levels: model.supportedThinkingLevels,
          seesPictures: model.input.includes("image"), window: model.contextWindow ?? 0, longest: model.maxTokens ?? 0,
          price: { read: model.cost.input, written: model.cost.output }, dearest: dearestOf(model.cost),
          chosen: choice?.model === idOf(model), blocked: "why" in plan ? plan : null,
        };
      });
    },
  };
}
