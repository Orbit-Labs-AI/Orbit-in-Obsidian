import { accountFacts, type AccountFacts, type Blocked } from "../../contracts/model.ts";
import type { Surroundings } from "../../contracts/services.ts";
import type { Words } from "../../kernel/index.ts";
import { isChatModel, type CatalogueSnapshot, type PiChatModel, type PiModelCost, type PiThinkingLevel } from "../../shared/model/catalogue.ts";
import type { SupportedWorkerRoute } from "../../shared/model/exchange.ts";
import { minEnforcedOutputTokens } from "./capabilities.ts";

export interface Choice { readonly model: string; readonly name: string; readonly level: string | null }
export interface Payer { readonly provider: string; readonly account: AccountFacts["account"] | null; readonly label: string }
export interface Wanted { readonly model?: string | undefined; readonly level?: string | undefined; readonly pictures?: number | undefined; readonly bytes?: number | undefined }
export interface Facts {
  readonly form: Surroundings["form"];
  readonly catalogue: CatalogueSnapshot;
  readonly routes: readonly SupportedWorkerRoute[];
  readonly accounts: readonly AccountFacts[] | Blocked | null;
  readonly choice: Choice | undefined;
  readonly payers: readonly Payer[];
  readonly longest: number;
}
export interface Plan {
  readonly model: PiChatModel;
  readonly level: PiThinkingLevel;
  /** The most tokens of one answer with its thinking, or null where the model decides. */
  readonly answer: number | null;
  readonly payer: AccountFacts;
  readonly providerName: string;
  readonly destination: string;
  readonly pictures: number;
  readonly bytes: number;
}

export const blockedBy = (why: string, zh: string, en: string): Blocked => ({ why, says: { zh, en } });
export const accountsOff = blockedBy("accounts-off", "这个版本还不能连接模型账号。", "This version can't connect model accounts yet.");
export const accountsFailed = blockedBy("accounts-off", "现在读不到模型账号，暂时不会发送。请稍后再试。", "Model accounts can't be read right now, so nothing is sent. Try again in a moment.");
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

const beyond = {
  "unsupported-thinking-level": { zh: "所选模型不支持该思考档位。", en: "The selected model does not support that thinking level." },
  "image-attachment-unsupported": { zh: "所选模型只支持文字输入，不能发送图片附件。", en: "The selected model accepts text only and cannot receive image attachments." },
  "too-many-images-per-message": { zh: "单条消息中的图片数量超过该模型限额。", en: "The number of images in a single message exceeds this model's limit." },
  "too-many-images-per-request": { zh: "本次请求的图片总数超过该模型限额。", en: "The total number of images in this request exceeds this model's limit." },
  "request-bytes-exceeded": { zh: "请求体积超过该模型限额。", en: "The request size exceeds this model's byte limit." },
} as const satisfies Readonly<Record<string, Words>>;

const lacks = (why: keyof typeof beyond): Blocked => ({ why, says: beyond[why] });

/** What a model can't take of one message with so many pictures and bytes. */
function tooMuch({ input, inputLimits: { images, maxRequestBytes = Infinity } = {} }: PiChatModel, pictures: number, bytes: number): Blocked | null {
  if (pictures > 0 && !input.includes("image")) return lacks("image-attachment-unsupported");
  if (pictures > (images?.maxPerMessage ?? Infinity)) return lacks("too-many-images-per-message");
  if (pictures > (images?.maxPerRequest ?? Infinity)) return lacks("too-many-images-per-request");
  return bytes > maxRequestBytes ? lacks("request-bytes-exceeded") : null;
}

export const idOf = ({ provider, id }: Pick<PiChatModel, "provider" | "id">) => `${provider}/${id}`;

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

export function selection({ form, catalogue, routes, accounts, choice, payers, longest }: Facts) {
  const verified = accounts === null ? accountsOff : "why" in accounts ? accounts : readAccounts(accounts);
  const offered = catalogue.providers.flatMap(({ models }) => models.filter(isChatModel)).filter(({ api }) => form === "computer" || api !== "bedrock-converse-stream");
  const names = new Map(catalogue.providers.map(({ id, name }) => [id, name]));
  const nameOf = (provider: string) => names.get(provider) ?? provider;

  const payerOf = (provider: string): AccountFacts | Blocked => {
    if ("why" in verified) return verified;
    const theirs = verified.filter(one => one.provider === provider), used = payerAt(provider, payers), at = nameOf(provider);
    const payer = theirs.find(one => one.account === used?.account);
    if (payer) return stateOf(payer) ?? payer;
    if (used) return theirs.length
      ? blockedBy("account-gone", `“${used.label}”已经移除。请选择在 ${at} 改用哪个账号。`, `“${used.label}” was removed. Choose which account to use at ${at}.`)
      : blockedBy("account-gone", `“${used.label}”已经移除，这台设备在 ${at} 没有别的账号了。`, `“${used.label}” was removed, and this device has no other account at ${at}.`);
    return theirs.length
      ? blockedBy("which-account", `还没有选定在 ${at} 用哪个账号付费。`, `No account has been chosen to pay at ${at} yet.`)
      : blockedBy("no-account", `这台设备上还没有 ${at} 的账号。`, `This device has no account at ${at} yet.`);
  };

  const planFor = (model: PiChatModel, { pictures = 0, bytes = 0 }: Wanted, wanted: string | undefined): Plan | Blocked => {
    const address = addresses[`${model.provider}/${model.api}`], providerName = nameOf(model.provider), levels = model.supportedThinkingLevels;
    if (!address || !model.maxTokens || !routes.some(one => one.provider === model.provider && one.api === model.api && one.methods.includes("api-key"))) {
      return blockedBy("unsupported-provider", `AlphainO 还不能用 ${providerName} 的 ${model.name} 回答，所以不会发送。请换一个模型。`, `AlphainO can't answer with ${model.name} of ${providerName} yet, so nothing is sent. Choose another model.`);
    }
    const payer = payerOf(model.provider);
    if ("why" in payer) return payer;
    const level = wanted === undefined ? levels.includes("off") ? "off" : levels[0] : levels.find(one => one === wanted);
    if (!level) return lacks("unsupported-thinking-level");
    const over = tooMuch(model, pictures, bytes);
    if (over) return over;
    const answer = longest > 0 ? Math.min(longest, model.maxTokens) : null, least = minEnforcedOutputTokens(model, level);
    if (answer !== null && answer < least) {
      const thinks = least > minEnforcedOutputTokens(model);
      return longest < least
        ? blockedBy("hard-output-limit-unsupported",
          `${thinks ? "开着思考时，" : ""}这个模型的一次回答上限请选择 0（由模型决定），或者至少 ${least} 个 Token。`,
          `${thinks ? "With thinking on, choose" : "Choose"} 0 or at least ${least} tokens for this model (0 lets the model decide).`)
        : blockedBy("hard-output-limit-unsupported", "这个模型不能限制一次回答的长度。请选择 0 由模型决定，或者换一个模型。", "This model can't keep an answer length limit. Choose 0 to let the model decide, or choose another model.");
    }
    return { model, level, answer, payer, providerName, destination: address(model.id), pictures, bytes };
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
          model: idOf(model), name: model.name, provider: model.provider, providerName: nameOf(model.provider), levels: model.supportedThinkingLevels,
          seesPictures: model.input.includes("image"), window: model.contextWindow, longest: model.maxTokens,
          price: { read: model.cost.input, written: model.cost.output }, dearest: dearestOf(model.cost),
          chosen: choice?.model === idOf(model), blocked: "why" in plan ? plan : null,
        };
      });
    },
  };
}
