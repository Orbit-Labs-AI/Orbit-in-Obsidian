import { collection, contract, dialog, flag, give, key, list, maybe, number, one, operation, orNull, setting, settingsPart, shape, signal, text, whole, writes, type Of } from "../kernel/index.ts";
import { keyUsers } from "./auth.ts";
import { accountStates, modelDoor, supplies } from "./door.ts";
import { net, surroundings, workers } from "./services.ts";

export { accountFacts, accountStates, supplies, type AccountFacts, type Supply, type SupplyRole } from "./door.ts";

const most = Number.MAX_SAFE_INTEGER;
const modelName = text(200, { zh: "哪个模型，如 anthropic/claude-opus-5-6", en: "Which model, such as anthropic/claude-opus-5-6" });
const level = text(20, { zh: "思考档位，必须是这个模型提供的", en: "Thinking level, one that this model offers" });
const account = key("account", { zh: "哪个账号", en: "Which account" });
const provider = text(80, { zh: "哪家模型服务商", en: "Which model provider" });
const words = shape({ zh: text(1_000), en: text(1_000) });
const price = shape({ read: number(0, most), written: number(0, most) }, { zh: "每 100 万个 Token 的美元价格", en: "US dollars for a million tokens" });

export const choices = collection({
  id: "model.choices", feature: "model.choose", name: { zh: "选定的模型", en: "Chosen model" }, key: { key: key("choice") }, place: "device", shownAs: "name",
  fields: { model: maybe(modelName), name: text(120), level: maybe(level) },
});
export const theChoice = "choice:answers";

export const payers = collection({
  id: "model.payers", feature: "model.account-in-use", name: { zh: "使用中的账号", en: "Account in use" }, key: { key: key("payer") }, place: "device", shownAs: "label",
  fields: { provider, account: maybe(account), label: text(60) },
});

export const consents = collection({
  id: "model.consents", feature: "model.disclosure", name: { zh: "同意发送", en: "Consent to send" }, key: { key: key("consent") }, place: "device",
  fields: {
    account: maybe(account), model: modelName, notice: text(80),
    read: maybe(shape({ destination: text(600), label: text(60), price, dearest: price, disclosure: words })),
  },
});

export const exchanges = collection({
  id: "model.exchanges", feature: "model.usage", name: { zh: "模型请求的用量", en: "What requests to models used" }, key: { key: key("exchange") }, place: "device",
  fields: {
    request: maybe(key("request")), account: maybe(account), day: text(10), model: modelName,
    read: whole(0, most), reread: whole(0, most), cacheWrite: whole(0, most), written: whole(0, most), cost: whole(0, most), counted: flag(),
    pending: maybe(text(80)), refused: maybe(one(["used-up"])),
  },
  quiet: ["read", "reread", "cacheWrite", "written", "cost", "counted", "pending", "refused"],
});

export const longestAnswer = setting({
  id: "model.longest-answer", feature: "model.longest-answer", type: whole(0, 1_000_000), normal: 16_000, for: "person", level: "advanced", agent: "asks",
  at: "agents/runs", order: 5,
  name: { zh: "单次回答 Token 上限", en: "Maximum tokens per answer" }, short: { zh: "一次回答最长", en: "Longest answer" },
  what: {
    zh: "限制单次回答（含思考过程）最多生成的 Token 数量，超出即截断并给出提示。若所选模型自身上限更低则以模型为准；设为 0 表示交由模型自行决定。",
    en: "Caps the maximum number of tokens (including reasoning) generated in a single answer, truncating and marking output at the limit. Lower model-specific caps still apply; set to 0 to let the model decide.",
  },
  words: [
    { zh: "输出长度 最大输出 token 限制", en: "output length max tokens limit" },
    { zh: "回答写到一半就断了", en: "answer is cut off in the middle" },
  ],
  says: {
    none: { zh: "一次回答最长多少，{由模型决定}。", en: "How long an answer may get {is up to the model}." },
    some: { zh: "一次回答连同思考，最多 {<n> 个 Token}。", en: "An answer has at most {<n|token|tokens>}, with its thinking." },
  },
});

export const monthLimit = setting({
  id: "model.month-limit", feature: "model.cost-limit", type: whole(0, 10_000), normal: 20, for: "device", level: "main", agent: "asks",
  at: "agents/answers", order: 30,
  name: { zh: "每月费用限额（估算）", en: "Monthly cost limit (estimated)" }, short: { zh: "每月费用限额", en: "Most per month" },
  what: { zh: "为这台设备设置每月模型调用的估算费用限额（美元），基于服务商公开单价计算，并非实际账单。发出后中断或缺少完整用量的请求会按最高估算计入；设为 0 表示不限制。", en: "Sets a monthly estimated spending limit (in US dollars) for model requests on this device based on published pricing; actual provider bills may differ. Interrupted requests or responses missing usage counts reserve their maximum estimate; set to 0 for no limit." },
  words: [
    { zh: "费用 花钱 预算 限额 账单 美元", en: "cost money budget limit bill dollars" },
    { zh: "担心模型花太多钱", en: "afraid of a high bill for models" },
  ],
  says: {
    none: { zh: "这台设备{不限制}模型每月的费用。", en: "This device {sets no limit} on what models may cost a month." },
    some: { zh: "按 Orbit 的估算，这台设备每月最多在模型上花 {<n> 美元}。", en: "By Orbit's estimate, this device spends at most {<n|US dollar|US dollars>} a month on models." },
  },
});

const blocked = orNull(shape({ why: text(60), says: words }));
export type Blocked = NonNullable<Of<typeof blocked>>;

const terms = shape({
  model: modelName, name: text(120), level: orNull(level), provider, providerName: text(80), account, accountLabel: text(60),
  destination: text(600), price, dearest: price,
  answer: orNull(whole(1, most, { zh: "一次回答最多多少 Token，连同思考", en: "Most tokens in one answer, with its thinking" })),
  month: shape({
    limit: whole(0, 10_000, { zh: "每月上限，美元，0 为不限", en: "Limit of a month in US dollars, 0 for none" }),
    used: orNull(whole(0, most, { zh: "本月已用，百万分之一美元", en: "Used this month, in millionths of a US dollar" })),
  }),
  disclosure: words, notice: text(80), seal: text(80),
});
export type Terms = Of<typeof terms>;

const wanted = {
  model: maybe(modelName), level: maybe(level),
  pictures: maybe(whole(0, 100_000, { zh: "一条消息带几张图片", en: "How many pictures one message carries" })),
  bytes: maybe(whole(0, most, { zh: "请求有多少字节", en: "How many bytes the request has" })),
};
const option = shape({
  model: modelName, name: text(120), provider, providerName: text(80), levels: list(level, 20),
  seesPictures: flag(), window: whole(0, most), longest: whole(0, most), price, dearest: price, chosen: flag(), blocked,
});
const payer = shape({ account, provider, label: text(60), state: one(accountStates), inUse: flag(), blocked,
  usedUp: flag({ zh: "服务商因为额度、余额或请求太多，没有接受这个账号的上一次提问", en: "The provider turned the last question of this account away because of its allowance, its credit or too many requests" }),
});
const spent = shape({
  model: modelName, name: text(200), account: orNull(account), label: orNull(text(60)), requests: whole(0, most), read: whole(0, most), written: whole(0, most),
  cost: whole(0, most, { zh: "估算的费用，百万分之一美元", en: "Estimated cost in millionths of a US dollar" }),
  atMost: whole(0, most, { zh: "其中几次没有完整用量，按最高估算计入", en: "How many of the requests have no complete count and stand at their highest estimate" }),
});
export type Spent = Of<typeof spent>;

const unready = { zh: "模型目录现在读不到。", en: "The list of models can't be read now." };

export const status = operation({
  id: "model.status", feature: "model.why-not", does: "read", agent: "may", uses: [workers, surroundings],
  name: { zh: "查看模型是否可用", en: "See whether a model is ready" },
  what: { zh: "说明现在会用哪个模型和账号，内容发到哪里、多少钱；用不了时说明原因。不联网。", en: "Which model and account would be used now, where text would go and at which price, or why not. Doesn't use the network." },
  input: shape({ ...wanted, seal: maybe(text(80, { zh: "之前看过的条件，任何一项变了就不能用", en: "The terms seen before; if any of them changed, they no longer hold" })) }),
  output: shape({
    choice: orNull(shape({ model: modelName, name: text(120), level: orNull(level) })), terms: orNull(terms), blocked,
  }),
  example: { input: {} },
});
export const listModels = operation({
  id: "model.list", feature: "model.choose", does: "read", agent: "may", uses: [workers, surroundings],
  name: { zh: "列出模型", en: "List models" },
  what: { zh: "列出能回答问题的模型、各自的思考档位和价格，以及用不了的原因。", en: "The models that can answer, their thinking levels and prices, and why one can't be used." },
  input: shape({ find: maybe(text(80, { zh: "名字里的字", en: "Words of its name" })) }),
  output: shape({ models: list(option, 2_000), blocked }),
  example: { input: { find: "opus" } },
});
export const listAccounts = operation({
  id: "model.list-accounts", feature: "model.account-in-use", does: "read", agent: "may",
  name: { zh: "列出可付费的账号", en: "List accounts that can pay" },
  what: { zh: "列出这台设备上的模型账号，每家正在用哪一个，以及用不了的原因。", en: "The model accounts on this device, which one is in use at each provider, and why one can't be used." },
  input: shape({ provider: maybe(provider) }),
  output: shape({ accounts: list(payer, 100), blocked }),
  example: { input: { provider: "anthropic" } },
});
const selection = shape({ model: orNull(modelName), level: maybe(level) });
export const choose = operation({
  id: "model.choose", feature: "model.choose", does: "write", agent: "may", uses: [workers, surroundings],
  name: { zh: "选择模型", en: "Choose a model" },
  what: { zh: "选定这台设备回答时用的模型和思考档位。内容要等你同意后才会发送。", en: "Sets the model and thinking level that answer on this device. Text is sent only after you agree." },
  input: selection, output: shape({ back: selection }),
  says: ({ model }, language) => model === null ? (language === "zh" ? "取消模型选择" : "Clear the model choice") : language === "zh" ? `选择模型 ${model}` : `Choose ${model}`,
  writes: [writes(choices, { create: true, fields: ["model", "name", "level"] })],
  refuses: {
    unready, gone: { zh: "这个模型不在目录里。", en: "This model isn't in the list." },
    level: { zh: "请选择这个模型提供的思考档位。", en: "Choose a thinking level that this model offers." },
  },
});
export const chooseAccount = operation({
  id: "model.choose-account", feature: "model.account-in-use", does: "write", silent: true, agent: "never",
  name: { zh: "选择付费的账号", en: "Choose the account that pays" },
  what: { zh: "选定这台设备在一家服务商用哪个账号。别的账号不会自动顶替。", en: "Sets which account this device uses at a provider. Another one never steps in by itself." },
  input: shape({ account }),
  writes: [writes(payers, { create: true, fields: ["account", "label"] })],
  refuses: { gone: { zh: "这台设备上没有这个账号了。", en: "This account is no longer on this device." } },
});
export const createConsent = operation({
  id: "model.create-consent", feature: "model.disclosure", does: "write", silent: true, shown: true, agent: "never", uses: [workers, surroundings],
  name: { zh: "同意把内容发给服务商", en: "Agree to send text to a provider" },
  what: { zh: "在这台设备上同意：经这个账号把内容发给这个模型，去向和价格如所读。", en: "Agrees, on this device, that text goes to this model through this account, to the place and at the price that were read." },
  input: shape({ account, model: modelName, notice: text(80, { zh: "所读说明的编号", en: "Number of the notice that was read" }) }),
  writes: [writes(consents, { create: true, fields: ["notice", "read"] })],
  refuses: { unready, changed: { zh: "去向、账号、密钥或价格刚刚变了，请再看一遍。", en: "The recipient, account, key or price has just changed. Please read it again." } },
});
export const listUsage = operation({
  id: "model.list-usage", feature: "model.usage", does: "read", agent: "may", uses: [workers, surroundings],
  name: { zh: "查看本月的模型用量", en: "See what models used this month" },
  what: { zh: "按模型和账号列出这台设备本月的用量，费用由 Orbit 按公开价格估算。", en: "What this device used this month, by model and account, at a cost that Orbit estimates from published prices." },
  input: shape({}),
  output: shape({ month: text(7), limit: whole(0, 10_000), cost: whole(0, most), lines: list(spent, 500) }),
  example: { input: {} },
});
export const deleteConsent = operation({
  id: "model.delete-consent", feature: "model.disclosure", does: "write", agent: "may",
  says: ({ account }, language, nameOf) => language === "zh" ? `不再用“${nameOf(account)}”发送` : `Stop sending with “${nameOf(account)}”`,
  name: { zh: "不再把内容发给服务商", en: "Stop sending text to a provider" },
  what: { zh: "收回这台设备对这个账号的所有同意。", en: "Takes back everything this device has agreed to for this account." },
  input: shape({ account }),
  writes: [writes(consents, { fields: ["notice"] })],
});

const onlyOrbit = { zh: "只有 Orbit 自己在发送请求时记录用量。", en: "Only Orbit itself records use, when it sends a request." };
const exchange = text(200, { zh: "哪一次发送", en: "Which sending" });
export const reserveRequest = operation({
  id: "model.reserve-request", feature: "model.cost-limit", does: "write", silent: true, agent: "may", uses: [net, workers, surroundings],
  name: { zh: "为一次请求预留额度", en: "Reserve what a request can cost" },
  what: { zh: "发送之前再核对一遍条件，并按最高可能的长度和费用记下这次请求。", en: "Checks the terms once more before a request is sent, and records it at the most it can write and cost." },
  input: shape({
    request: key("request"), exchange, model: modelName, level: maybe(level), seal: text(80),
    bytes: whole(1, most, { zh: "请求有多少字节", en: "How many bytes the request has" }),
    asked: whole(1, most, { zh: "请求最多想写多少 Token", en: "Most tokens the request wants written" }),
  }),
  output: shape({ longest: whole(1, most) }),
  writes: [writes(exchanges, { create: true })],
  refuses: {
    "not-allowed": onlyOrbit,
    stopped: { zh: "这次请求已经发送过，不会再发一次。", en: "This request has gone out before and isn't sent again." },
    "answer-full": { zh: "这个回答已经用完了一次回答的 Token 上限。", en: "This answer has used all the tokens that one answer may have." },
    "month-limit": { zh: "这次请求可能超出每月费用上限，所以没有发送。", en: "This request could go beyond the limit for the month, so it wasn't sent." },
  },
});
export const settleRequest = operation({
  id: "model.settle-request", feature: "model.usage", does: "write", silent: true, agent: "may",
  name: { zh: "记下一次请求的实际用量", en: "Record what a request really used" },
  what: { zh: "把预留的最高用量换成服务商报告的用量；没有发出的请求记为零。", en: "Replaces the most that was reserved by what the provider counted, or by nothing if the request never left." },
  input: shape({
    request: maybe(key("request")), exchange: maybe(exchange), row: maybe(key("exchange")),
    sending: maybe(flag()),
    used: orNull(shape({ read: whole(0, most), reread: whole(0, most), cacheWrite: whole(0, most), written: whole(0, most), cost: orNull(whole(0, most)) })),
    refused: maybe(one(["used-up"])),
  }),
  writes: [writes(exchanges, { fields: ["read", "reread", "cacheWrite", "written", "cost", "counted", "pending", "refused"] })],
  refuses: { "not-allowed": onlyOrbit },
});

export const accountsPart = settingsPart({ id: "model.accounts", feature: "model.choose", name: { zh: "模型和账号", en: "Model and accounts" }, icon: "sparkles" });
export const choosing = dialog({
  id: "model.pick", feature: "model.choose", name: { zh: "选择模型", en: "Choose a model" }, icon: "sparkles", size: "medium", input: shape({}),
});
export const reading = dialog({
  id: "model.terms", feature: "model.disclosure", name: { zh: "内容发给谁", en: "Who receives what you ask" }, icon: "send", size: "medium", input: shape({}),
});
export const spending = dialog({
  id: "model.month", feature: "model.usage", name: { zh: "本月的模型用量", en: "What models used this month" }, icon: "wallet", size: "medium", input: shape({}),
});

/** Somebody wants an answer that can't come yet: whoever hears it asks him for what is missing, one question at a time. */
export const settingUp = signal<null>({ id: "model.setting-up", feature: "model.why-not", name: { zh: "去补上回答还缺的东西", en: "Supplying what an answer still needs" } });

export const modelModule = contract({
  id: "model",
  name: { zh: "模型", en: "Models" },
  what: { zh: "规定用哪个模型、哪个账号、多少限额。", en: "Says which model is used, through which account and within which limits." },
  collections: [choices, consents, exchanges, payers],
  operations: { choose, chooseAccount, createConsent, deleteConsent, listModels, listAccounts, listUsage, reserveRequest, settleRequest, status },
  settings: [longestAnswer, monthLimit],
  points: [modelDoor, supplies],
  signals: [settingUp],
  gives: [
    accountsPart,
    give(modelDoor, { id: "model.here", feature: "model.disclosure", data: {} }),
    spending, choosing,
    give(keyUsers, { id: "model.sends", feature: "model.disclosure", data: {} }),
    reading,
    give(supplies, { id: "model.used", feature: "model.cost-limit", data: { used: true } }),
  ],
  skill: {
    zh: "想知道能用哪些模型、为什么用不了，用 model.list、model.status。不要替人换模型或换账号。",
    en: "To learn which models can be used and why one can't, call model.list and model.status. Never change model or account for a person.",
  },
});
