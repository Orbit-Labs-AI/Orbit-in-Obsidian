import { accountFacts, type AccountFacts, type Blocked, type Work } from "../../contracts/model.ts";
import type { Surroundings } from "../../contracts/services.ts";
import type { Words } from "../../kernel/index.ts";
import { createModelCapabilityAdapter } from "./adapter.ts";
import { minEnforcedOutputTokens } from "./capabilities.ts";
import type { CatalogueSnapshot, PiModelCost, PiThinkingLevel } from "../../shared/model/catalogue.ts";
import { OWN_ROUTE, type SupportedWorkerRoute } from "../../shared/model/exchange.ts";
import { isOwn } from "../../shared/model/server.ts";
import { ownAccount, withOwn, type Server } from "./own.ts";
import type { AccountInput, ModelCapability, ResolvedModelHandle } from "./types.ts";

export interface Choice { readonly model: string; readonly name: string; readonly level: string | null }
export interface Payer { readonly provider: string; readonly account: AccountFacts["account"] | null; readonly label: string }
export interface Wanted { readonly work?: Work | null | undefined; readonly model?: string | undefined; readonly level?: string | undefined; readonly pictures?: number | undefined; readonly bytes?: number | undefined }
export interface Facts {
  readonly form: Surroundings["form"];
  readonly catalogue: CatalogueSnapshot;
  readonly routes: readonly SupportedWorkerRoute[];
  readonly accounts: readonly AccountFacts[] | Blocked | null;
  readonly choice: Choice | undefined;
  readonly payers: readonly Payer[];
  readonly servers: readonly Server[];
  readonly longest: number;
}
export type Handle = Pick<ResolvedModelHandle, "providerId" | "modelId" | "api" | "accountId" | "accountRevision" | "accountLabel" | "thinkingLevel" | "answerLimit" | "inputLimits" | "contextWindow" | "maxTokens" | "cost">;
export interface Plan {
  readonly work: Work;
  readonly handle: Handle;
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
export const accountsFailed = blockedBy("accounts-off", "现在读不到模型账号，暂时不会发送。请稍后再试。", "Model accounts can't be read right now, so nothing is sent. Try again in a moment.");
export const onlyOnComputer = blockedBy("not-on-phone", "自己的模型服务要在电脑上使用，手机和平板上请换一个模型。", "A model server of your own is used on a computer. On a phone or tablet, choose another model.");
export const accountsUnreadable = blockedBy("accounts-unreadable", "模型账号信息现在读不出来，暂时不会发送。请检查账号后再试。", "Model account details couldn't be read right now, so nothing is sent. Check your accounts and try again.");

const MAX_ACCOUNTS = 100;
const unsafeText = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const concrete = (value: string) => value.length > 0 && value === value.trim() && !unsafeText.test(value);
const checkedAccounts = new WeakSet<readonly AccountFacts[]>();

export function readAccounts(raw: unknown): readonly AccountFacts[] | Blocked {
  if (!Array.isArray(raw) || raw.length > MAX_ACCOUNTS) return accountsUnreadable;
  if (checkedAccounts.has(raw as readonly AccountFacts[])) return raw as readonly AccountFacts[];
  const out: AccountFacts[] = [];
  const seen = new Set<string>();
  for (const row of raw) {
    const valid = accountFacts.check(row);
    if (!valid.ok) return accountsUnreadable;
    const { value } = valid;
    if (!concrete(value.account) || !concrete(value.provider) || !concrete(value.label) || seen.has(value.account)) return accountsUnreadable;
    seen.add(value.account);
    out.push(value);
  }
  const frozen = Object.freeze(out);
  checkedAccounts.add(frozen);
  return frozen;
}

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

const stateOf = ({ state, label }: AccountFacts): Blocked | null => {
  if (state === "ready") return null;
  const describe = Object.hasOwn(states, state) ? states[state] : undefined;
  return describe ? { why: `account-${state}`, says: describe(label) } : accountsUnreadable;
};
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

type Known = Pick<Facts, "accounts" | "payers" | "servers">;
const verifiedOf = ({ accounts }: Known) => accounts === null ? accountsOff : "why" in accounts ? accounts : readAccounts(accounts);
/** Who pays at a provider. A server of the person's own that takes no key needs no account, and nothing has to be chosen for it. */
export function payerAtProvider(known: Known, provider: string, at: string): AccountFacts | Blocked {
  const free = known.servers.find(one => one.key === provider && !one.keyed), verified = verifiedOf(known);
  if (free) return ownAccount(free);
  if ("why" in verified) return verified;
  const theirs = verified.filter(one => one.provider === provider), used = payerAt(provider, known.payers);
  const payer = theirs.find(one => one.account === used?.account);
  if (payer) return stateOf(payer) ?? payer;
  if (used) return theirs.length
    ? blockedBy("account-gone", `“${used.label}”已经移除。请选择在 ${at} 改用哪个账号。`, `“${used.label}” was removed. Choose which account to use at ${at}.`)
    : blockedBy("account-gone", `“${used.label}”已经移除，这台设备在 ${at} 没有别的账号了。`, `“${used.label}” was removed, and this device has no other account at ${at}.`);
  return theirs.length
    ? blockedBy("which-account", `还没有选定在 ${at} 用哪个账号付费。`, `No account has been chosen to pay at ${at} yet.`)
    : blockedBy("no-account", `这台设备上还没有 ${at} 的账号。`, `This device has no account at ${at} yet.`);
}

export function selection(facts: Facts) {
  const { form, routes, choice, servers, longest } = facts, catalogue = withOwn(facts.catalogue, servers), verified = verifiedOf(facts);
  const usable = ["why" in verified ? [] : verified, servers.filter(one => !one.keyed).map(ownAccount)].flat();
  const inputs = usable.map(({ account, provider, label, method, state, revision }): AccountInput => ({
    accountId: account, providerId: provider, label, method: method === "none" ? "ambient" : method, revision, status: state === "ready" ? "ready" : "unavailable",
  }));
  const adapter = createModelCapabilityAdapter({
    form: form === "tablet" ? "phone" : form, secretStorage: "keychain", catalogue, policy: { verifiedProviders: servers.map(({ key }) => key) },
    accounts: { listAccounts: provider => inputs.filter(one => provider === undefined || one.providerId === provider), getAccount: id => inputs.find(one => one.accountId === id) },
  });
  const offered = adapter.listModels({ type: "chat" }), names = new Map(catalogue.providers.map(({ id, name }) => [id, name]));
  const idOf = ({ providerId, id }: ModelCapability) => `${providerId}/${id}`;
  const nameOf = (provider: string) => names.get(provider) ?? provider;

  const planFor = (model: ModelCapability, wanted: Wanted, level: string | undefined): Plan | Blocked => {
    const own = servers.find(({ key }) => key === model.providerId), route = own ? OWN_ROUTE : model.providerId, method = own && !own.keyed ? "none" : "api-key";
    const address = own ? () => `${own.address}/chat/completions` : addresses[`${model.providerId}/${model.api}`], { pictures = 0, bytes = 0 } = wanted, providerName = nameOf(model.providerId);
    if (own && form !== "computer") return onlyOnComputer;
    if (!address || !model.maxTokens || !routes.some(one => one.provider === route && one.api === model.api && one.methods.includes(method))) {
      return blockedBy("unsupported-provider", `AlphainO 还不能用 ${providerName} 的 ${model.name} 回答，所以不会发送。请换一个模型。`, `AlphainO can't answer with ${model.name} of ${providerName} yet, so nothing is sent. Choose another model.`);
    }
    const payer = payerAtProvider(facts, model.providerId, providerName);
    if ("why" in payer) return payer;
    const found = adapter.resolveSelection({
      providerId: model.providerId, modelId: model.id, accountId: payer.account, expectedModelType: "chat", expectedAccountRevision: payer.revision,
      thinkingLevel: level as PiThinkingLevel | undefined, attachments: Array.from({ length: pictures }, () => ({ kind: "image", messageIndex: 0 })), requestBytes: bytes,
      ...(longest > 0 && { answerLimit: { maxOutputTokens: Math.min(longest, model.maxTokens ?? longest) } }),
    });
    if (!found.ok) {
      if (found.code === "hard-output-limit-unsupported") {
        const least = minEnforcedOutputTokens(model, level as PiThinkingLevel | undefined);
        const thinks = least > minEnforcedOutputTokens(model);
        return longest < least
          ? blockedBy(found.code,
            `${thinks ? "开着思考时，" : ""}这个模型的一次回答上限请选择 0（由模型决定），或者至少 ${least} 个 Token。`,
            `${thinks ? "With thinking on, choose" : "Choose"} 0 or at least ${least} tokens for this model (0 lets the model decide).`)
          : blockedBy(found.code, "这个模型不能限制一次回答的长度。请选择 0 由模型决定，或者换一个模型。", "This model can't keep an answer length limit. Choose 0 to let the model decide, or choose another model.");
      }
      return { why: found.code, says: found.text };
    }
    return { work: "answers", handle: found.handle, payer, model: idOf(model), name: model.name, providerName, destination: address(model.id), pictures, bytes };
  };

  return {
    plan(wanted: Wanted): Plan | Blocked {
      const id = wanted.model ?? choice?.model;
      if (id === undefined) return blockedBy("no-choice", "还没有选择模型。", "No model has been chosen yet.");
      const model = offered.find(one => idOf(one) === id), name = choice?.model === id ? choice.name : id;
      if (!model) return isOwn(id)
        ? blockedBy("model-gone", `你的模型服务里没有 ${name} 了。`, `${name} is no longer among your model servers.`)
        : blockedBy("model-gone", `${name} 不在模型目录里。`, `${name} isn't in the list of models.`);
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
