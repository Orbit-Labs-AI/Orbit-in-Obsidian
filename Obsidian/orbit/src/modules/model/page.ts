import { accountStates, checkAccount, connecting, deleteAccount, listAccounts as listKept, newKey, removing, renaming, type AccountLine } from "../../contracts/auth.ts";
import { openSettings } from "../../contracts/config.ts";
import { piCompany, piModelOf, piProvider, programPaths } from "../../contracts/crew.ts";
import {
  checkServer, choose, chooseAccount, choosing, createServer, listAccounts, listModels, listUsage, localInfo, localSearch, longestAnswer, manageLocal, monthLimit, reading, serverSetup, spending, status,
} from "../../contracts/model.ts";
import type { AnyOperation, Line, LineWord, Lines, Look, Of, Operation, Press, Stay, Words } from "../../kernel/index.ts";
import type { Server } from "./own.ts";
import { levelName } from "../../shared/model/levels.ts";
import { isOwn } from "../../shared/model/server.ts";
import { money } from "./words.ts";
import { modelSize, type LocalPanel } from "./dialogs.ts";
import { localId } from "./local.ts";

/** So many ways stand side by side at the state; the others are at their accounts. */
const FEW = 3;
type Out<O> = O extends Operation<any, infer T, any> ? T : never;
export interface Known {
  readonly now: Out<typeof status>;
  readonly kept: Out<typeof listKept>;
  readonly payers: Out<typeof listAccounts>;
  readonly models: Out<typeof listModels>;
  readonly usage: Out<typeof listUsage>;
}
type Payer = Known["payers"]["accounts"][number];

const called = (name: string): Words => ({ zh: name, en: name });
const connectName = { zh: "连接账号", en: "Connect an account" };
const connect = (provider?: string): Press => ({ opens: connecting, input: provider ? { provider } : {}, name: connectName, icon: "plus" });
const pick: Press = { opens: choosing, input: {}, name: { zh: "选择模型", en: "Choose a model" } };
const retype = (account: string): Press => ({ opens: newKey, input: { account }, name: { zh: "更换密钥", en: "Enter another key" }, icon: "key-round" });
const check = (account: string): Press => ({ by: checkAccount, input: { account }, name: { zh: "重新检查", en: "Check again" }, icon: "refresh-cw" });
const settingOf = ({ id }: { readonly id: string }): Press => ({ by: openSettings, input: { page: "agents", setting: id }, name: { zh: "修改限额", en: "Change limit" } });
const openPi = (name: Words): Press => ({ by: openSettings, input: { page: "agents", setting: programPaths.id }, name });
const usePi = openPi({ zh: "使用 Pi 订阅", en: "Use a Pi subscription" });
const checkPi = openPi({ zh: "打开 Pi 设置", en: "Open Pi settings" });
const payWith = ({ account, label }: Payer): Press => ({ by: chooseAccount, input: { account }, name: { zh: `用“${label}”付费`, en: `Pay with “${label}”` } });

const unready: Words = { zh: "模型账号暂时不可用", en: "Model accounts can't be used now" };
/** What is the matter, in a few words; the reason below them says the rest. */
const matters: Readonly<Record<string, Words>> = {
  "no-choice": { zh: "尚未选择模型", en: "No model chosen yet" },
  "no-level": { zh: "尚未选择思考档位", en: "No thinking level chosen yet" },
  "model-gone": { zh: "所选模型已不在目录中", en: "The chosen model is no longer listed" },
  "no-account": { zh: "尚未连接这个服务商的账号", en: "No account at this provider yet" },
  "which-account": { zh: "尚未选择付费账号", en: "No paying account chosen yet" },
  "account-gone": { zh: "付费账号已移除", en: "The paying account was removed" },
  "account-missing": { zh: "钥匙串中没有密钥", en: "No key in the keychain" },
  "account-refused": { zh: "服务商不接受密钥", en: "The provider refuses the key" },
  "account-unchecked": { zh: "账号尚未检查", en: "The account isn't checked yet" },
  consent: { zh: "等待你同意发送", en: "Waiting for you to agree" },
  "month-limit": { zh: "已达到每月费用上限", en: "The limit of this month is reached" },
  "hard-output-limit-unsupported": { zh: "回答的上限不适用于这个模型", en: "The limit of an answer doesn't fit this model" },
  "output-token-limit-exceeded": { zh: "回答的上限不适用于这个模型", en: "The limit of an answer doesn't fit this model" },
  "accounts-off": unready, "accounts-unreadable": unready,
  "catalogue-off": { zh: "暂时读不到模型目录", en: "The list of models can't be read now" },
  "usage-off": { zh: "暂时读不到用量", en: "The use can't be read now" },
  "program-desktop-only": { zh: "Pi 订阅只能在电脑上使用", en: "Pi subscription requires a computer" },
  "program-signed-out": { zh: "Pi 订阅未登录", en: "Pi subscription is signed out" },
  "program-disconnected": { zh: "Pi 订阅未连接", en: "Pi subscription is not connected" },
  "program-slot-changed": { zh: "Pi 已切换到其他登录", en: "Pi switched to another sign-in" },
  "program-model-gone": { zh: "所选模型已不在 Pi 登录中", en: "The chosen model is no longer in this Pi sign-in" },
  "program-model-blocked": { zh: "所选模型暂时不能回答", en: "The chosen model can't answer now" },
  "program-unavailable": { zh: "Pi 订阅暂时不可用", en: "Pi subscription is unavailable" },
};
const cannot: Words = { zh: "所选模型暂时不能回答", en: "The chosen model can't answer now" };

/** Whether the agents can answer, and if not, why and what mends it. */
function stateOf(known: Known, offerPi: boolean, canChooseWithoutAccount: boolean): Extract<Line, { kind: "state" }> {
  const { now: { choice, blocked, signIn }, kept, payers, models } = known;
  const state = (tone: "good" | "warn" | "off", name: Words, says: Words, ...ways: readonly Press[]) => ({ kind: "state", id: "model.state", tone, name, says, ...(ways[0] && { act: ways[0], or: ways.slice(1) }) }) as const;
  if (kept.blocked && !signIn && !canChooseWithoutAccount) return state("off", unready, kept.blocked.says);
  const provider = models.models.find(({ chosen }) => chosen)?.provider, there = payers.accounts.filter(one => one.provider === provider);
  const used = there.find(({ inUse }) => inUse), others = there.filter(one => one !== used && one.state === "ready").slice(0, FEW).map(payWith);
  const wrong = (says: Words, ...ways: readonly Press[]) => state("warn", matters[blocked!.why] ?? cannot, says, ...ways);
  const hasApi = kept.accounts.some(({ state }) => state !== "leaving"), chosenPi = !!piModelOf(choice?.model);
  if (!hasApi && !canChooseWithoutAccount && !chosenPi) return blocked?.why === "account-gone" ? wrong(blocked.says, connect())
    : offerPi
      ? state("warn", { zh: "尚未连接模型账号", en: "No model account connected yet" }, { zh: "连接模型服务商的账号，或使用你在 Pi 中登录的订阅，AlphainO 就能回答提问。", en: "AlphainO can answer once you connect an account at a model provider, or use a subscription you have signed in to in Pi." }, connect(), usePi)
      : state("warn", { zh: "尚未连接模型账号", en: "No model account connected yet" }, { zh: "连接一个模型服务商的账号后，你的 Agent 才能回答提问。", en: "Your agents can answer once an account at a model provider is connected." }, connect());
  if (!blocked) return !signIn && used?.usedUp ? state("warn", { zh: "服务商没有接受上一次提问", en: "The provider turned the last question away" }, {
    zh: `“${used.label}”的额度或余额可能已用完，或者请求过于频繁。请在服务商处查看余额，稍后再试，或者改用其他账号或模型。`,
    en: `The allowance or credit of “${used.label}” may be used up, or there were too many requests. Look at your credit there and try again later, or use another account or model.`,
  }, ...others, pick) : state("good", { zh: "Agent 可以回答提问", en: "Your agents can answer" }, { zh: "在笔记、评论或任务中输入 @AlphainO 并写下问题，即可提问。", en: "Type @AlphainO and your question in a note, a comment or a task." });
  const says = kept.accounts.find(({ account }) => account === used?.account)?.blocked?.says ?? blocked.says;
  switch (blocked.why) {
    case "no-choice": return wrong({ zh: "选择模型后，你的 Agent 才能回答提问。", en: "Your agents can answer once a model is chosen." }, pick);
    case "which-account": case "account-gone": {
      const all = there.slice(0, FEW).map(payWith);
      return wrong(blocked.says, ...all.length ? all : [connect(provider)], pick);
    }
    case "no-account": return wrong(blocked.says, connect(provider), pick);
    case "account-missing": case "account-refused": return wrong(says, retype(used!.account), ...others);
    case "account-unchecked": return wrong(says, check(used!.account), retype(used!.account), ...others);
    case "consent": return wrong(blocked.says, { opens: reading, input: {}, name: { zh: "查看并决定", en: "Read and decide" } });
    case "month-limit": return wrong(blocked.says, settingOf(monthLimit), pick);
    case "hard-output-limit-unsupported": case "output-token-limit-exceeded": return wrong(blocked.says, settingOf(longestAnswer), pick);
    case "program-signed-out": case "program-disconnected": return wrong(blocked.says, checkPi, pick);
    case "program-slot-changed": case "program-model-gone": case "program-model-blocked": case "program-unavailable": return wrong(blocked.says, pick, checkPi);
    case "program-desktop-only": return wrong(blocked.says, pick);
    case "accounts-off": case "accounts-unreadable": case "catalogue-off": case "usage-off": return wrong(blocked.says);
    default: return wrong(blocked.says, pick);
  }
}

function modelRows({ now: { choice, terms, blocked, signIn }, payers, models, usage }: Known): readonly Line[] {
  const rows: Line[] = [], option = models.models.find(({ chosen }) => chosen);
  const row = (id: string, name: Words, what: Words, control: LineWord): void => { rows.push({ kind: "row", id, name, what, control }); };
  if (choice) {
    row("model.answers", { zh: "模型", en: "Model" }, {
      zh: "回答提问时使用的模型。单个对话或一次提问可以另选模型。更换后，第一次发送前需要重新同意发送条件。",
      en: "The model that answers. A chat or a single question can have another one. After a change you agree to the terms once more before anything is sent.",
    }, { words: called(choice.name), act: { opens: choosing, input: {}, name: { zh: "模型", en: "Model" } } });
    const { level } = choice;
    if (level && option && option.levels.length > 1 && option.levels.includes(level)) row("model.thinks", { zh: "思考档位", en: "Thinking level" }, signIn ? {
      zh: "模型在回答之前思考多少。档位越高，回答越慢，占用订阅额度越多。",
      en: "How much the model thinks before it answers. A higher level makes answers slower and uses more of your plan.",
    } : {
      zh: "模型在回答之前思考多少。档位越高，回答越慢，写出的 Token 越多，费用随之增加。",
      en: "How much the model thinks before it answers. A higher level makes answers slower and writes more tokens, which cost more.",
    }, { now: level, name: { zh: "思考档位", en: "Thinking level" }, choose: option.levels.map(id => ({ id, words: levelName(id), caption: levelName(id), act: { by: choose, input: { model: choice.model, level: id } } })) });
  }
  const there = payers.accounts.filter(one => one.provider === option?.provider), used = there.find(({ inUse }) => inUse);
  if (signIn) row("model.pays", { zh: "订阅", en: "Subscription" }, {
    zh: "回答使用你在 Pi 中登录的这个订阅，只用于你本人在这台电脑上的提问。",
    en: "Answers use this subscription you have signed in to in Pi, only for your own questions on this computer.",
  }, { words: called(signIn.label), act: openPi({ zh: "订阅", en: "Subscription" }) });
  else if (used && option) row("model.pays", { zh: "付费账号", en: "Account that pays" }, {
    zh: `提问产生的费用由你在 ${option.providerName} 的这个账号支付。其他账号不会自动代付。`,
    en: `This account of yours at ${option.providerName} pays for your questions. Another one never steps in by itself.`,
  }, there.length > 1 ? {
    now: used.account, name: { zh: "付费账号", en: "Account that pays" }, choose: there.map(({ account, label }) => ({ id: account, words: called(label), caption: called(label), act: { by: chooseAccount, input: { account } } })),
  } : { words: called(used.label) });
  if (terms && blocked?.why !== "consent") row("model.receives", { zh: "内容发送给", en: "Who receives what you ask" }, {
    zh: terms.here ? "你的问题和相关内容由这台设备处理。" : "你的问题，以及 AlphainO 为回答而读到的笔记和图片，会发送给这个服务商。可以随时查看发送条件，或收回同意。",
    en: terms.here ? "This device processes your questions and their context." : "Your questions, and the notes and pictures that AlphainO reads to answer them, go to this provider. You can read the terms or take your consent back at any time.",
  }, { words: called(terms.providerName), act: { opens: reading, input: {}, name: { zh: "谁会收到", en: "Who receives it" } } });
  else if (signIn && !blocked) {
    const parsed = piModelOf(choice?.model), company = parsed && piCompany(piProvider(parsed.model));
    row("model.receives", { zh: "内容发送给", en: "Who receives what you ask" }, company ? {
      zh: `你的问题，以及 AlphainO 为回答而读到的笔记、说明和图片，会经这台电脑上的 Pi 发送给 ${company}。可以随时查看发送条件。`,
      en: `Your questions, and the notes, instructions and pictures that AlphainO reads to answer them, go to ${company} through Pi on this computer. You can read the terms at any time.`,
    } : {
      zh: "你的问题，以及 AlphainO 为回答而读到的笔记、说明和图片，会经这台电脑上的 Pi 发送给所选模型的服务商。可以随时查看发送条件。",
      en: "Your questions, and the notes, instructions and pictures that AlphainO reads to answer them, go through Pi on this computer to the provider of the model that Pi uses. You can read the terms at any time.",
    }, {
      words: signIn.receives ? { zh: signIn.receives.zh, en: signIn.receives.en.slice(0, 1).toUpperCase() + signIn.receives.en.slice(1) } : called(signIn.label),
      act: { opens: reading, input: {}, name: { zh: "谁会收到", en: "Who receives it" } },
    });
  }
  if (usage.lines.length) row("model.spent", spending.name, {
    zh: "Orbit 按公开价格估算的费用，只包括这台设备。实际费用以服务商的账单为准。",
    en: "What this device has spent, as Orbit estimates it from published prices. The bill of the provider is what counts.",
  }, { words: money(usage.cost), act: { opens: spending, input: {}, name: spending.name } });
  return rows;
}

function rowOf(one: AccountLine, payer: Payer | undefined): Line {
  const { account, state, blocked } = one, input = { account }, leaving = state === "leaving", stuck = leaving && blocked?.why !== "leaving";
  const standing = payer?.inUse && state === "ready" ? { zh: "使用中", en: "In use" } : accountStates[state];
  return {
    kind: "item", id: account, name: called(one.label),
    beside: blocked && !payer?.inUse ? blocked.says : one.label === one.providerName ? standing : { zh: `${one.providerName}，${standing.zh}`, en: `${one.providerName}, ${standing.en.toLowerCase()}` },
    ...(state !== "ready" && { waits: true }),
    acts: leaving ? stuck ? [{ by: deleteAccount, input, name: { zh: "再移除一次", en: "Try removing again" }, icon: "trash-2" }] : [] : [
      ...payer && !payer.inUse ? [{ ...payWith(payer), icon: "wallet" }] : [],
      check(account), retype(account),
      { opens: renaming, input, name: { zh: "重命名", en: "Rename" }, icon: "pencil" },
      { opens: removing, input, name: { zh: "移除", en: "Remove" }, icon: "trash-2" },
    ],
  };
}

const addServer: Line = {
  kind: "row", id: "model.add-server", name: { zh: "自己的模型服务", en: "Your own model server" },
  what: {
    zh: "地址只保存在这台设备上，保存时不会连接服务器。点“检查”可查询模型列表。",
    en: "Saving an address keeps it on this device without contacting the server. Select Check to request its model list.",
  },
  control: { words: { zh: "添加", en: "Add" }, act: { opens: serverSetup, input: {}, name: createServer.name, icon: "plus" } },
};

function serverRow({ key: server, name, address, checked, trouble, models }: Server): Line {
  const input = { server }, count = models.length;
  const state = trouble === "unreachable" ? { zh: "无法连接", en: "Unreachable" }
    : trouble === "refused" ? { zh: "服务拒绝了检查请求", en: "Check refused" }
    : trouble === "no-list" ? { zh: "未返回模型列表", en: "No model list returned" }
    : checked === null ? { zh: "尚未检查", en: "Not checked" }
    : { zh: `${count} 个模型`, en: `${count} ${count === 1 ? "model" : "models"}` };
  return {
    kind: "item", id: server, name: called(name),
    beside: { zh: `${state.zh}，${address}`, en: `${state.en}, ${address}` },
    ...trouble && { waits: true },
    acts: [
      { by: checkServer, input, name: { zh: "检查", en: "Check" }, icon: "refresh-cw" },
      { opens: serverSetup, input, name: { zh: "编辑", en: "Edit" }, icon: "pencil" },
      { opens: serverSetup, input: { server, remove: true }, name: { zh: "移除", en: "Remove" }, icon: "trash-2" },
    ],
  };
}

export function linesOf(known: Known, offerPi = false): readonly Line[] {
  const canChooseWithoutAccount = known.payers.accounts.some(one => one.provider.startsWith("pi-") && one.state === "ready")
    || known.models.models.some(one => isOwn(one.provider) && !one.blocked);
  const state = stateOf(known, offerPi, canChooseWithoutAccount), { accounts, blocked } = known.kept;
  if (blocked && !known.now.signIn && !canChooseWithoutAccount) return [state];
  const payers = new Map(known.payers.accounts.map(one => [one.account as string, one])), rows = modelRows(known);
  const isOffered = !!state.act && "opens" in state.act && state.act.opens === connecting;
  return [
    state,
    ...rows.length ? [{ kind: "section", id: "model.model", name: { zh: "模型", en: "Model" }, scope: "device" } as const, ...rows] : [],
    ...accounts.length ? [{ kind: "section", id: "model.accounts", name: { zh: "账号", en: "Accounts" }, scope: "device", says: {
      zh: "密钥只保存在这台设备的钥匙串中，不写入仓库，也不会同步到其他设备。", en: "The keys stay in the keychain of this device. They are never written into the vault and are not synced.",
    } } as const, ...accounts.map(one => rowOf(one, payers.get(one.account)))] : [],
    ...isOffered || blocked ? [] : [{
      kind: "row", id: "model.connect", name: accounts.length ? { zh: "添加账号", en: "Add an account" } : connectName,
      what: accounts.length
        ? { zh: "连接另一个模型服务商，或同一服务商的另一个账号。提问只使用所选的付费账号。", en: "Connects another model provider, or another account at the same one. Questions use only the account chosen to pay." }
        : { zh: "选择服务商并填写 API 密钥即可连接账号。", en: "Select a provider and enter its API key to connect an account." },
      control: { words: { zh: "连接", en: "Connect" }, act: connect() },
    } as const],
  ];
}

type SearchWork = "vectors" | "ranking";
export function searchAction(work: SearchWork, { choice, terms, blocked }: Out<typeof status>): Line {
  const zh = work === "vectors" ? "语义检索" : "结果排序", en = work === "vectors" ? "Semantic search" : "Result ranking";
  const input = { work }, id = "model." + work;
  const select: Press = { opens: choosing, input, name: { zh: `选择${zh}模型`, en: `Choose a model for ${en.toLowerCase()}` } };
  if (!choice) return {
    kind: "row", id, name: { zh, en }, control: { words: { zh: "选择模型", en: "Choose a model" }, act: select },
    what: work === "vectors"
      ? { zh: "使用服务商的模型，让搜索也能找到措辞不同、意思相近的内容。", en: "Uses a model of a provider, so that search also finds passages that say the same in other words." }
      : { zh: "使用服务商的模型，按与搜索内容的相关程度重新排列结果。", en: "Uses a model of a provider to put the results in the order of how well they match what you look for." },
  };
  const name = { zh: `${zh}：${choice.name}`, en: `${en}: ${choice.name}` }, change: Press = { ...select, name: { zh: "更换模型", en: "Change model" } };
  const off: Press = { by: choose, input: { work, model: null }, name: { zh: "停用", en: "Turn off" } };
  if (!terms || blocked && blocked.why !== "consent") return {
    kind: "state", id, tone: "warn", name, says: blocked!.says, act: blocked?.why === "month-limit" ? settingOf(monthLimit) : change, or: blocked?.why === "month-limit" ? [change, off] : [off],
  };
  const asks = blocked?.why === "consent", read: Press = { opens: reading, input, name: asks ? { zh: "查看并决定", en: "Read and decide" } : { zh: "查看发送范围", en: "Review data sharing" } };
  return {
    kind: "state", id, tone: asks ? "warn" : "good", name,
    says: asks ? { zh: "等待你同意发送后开始使用。", en: "It is used once you agree to what is sent." }
      : terms.here ? { zh: "由这台设备处理。", en: "This device processes it." }
      : { zh: `内容发送给 ${terms.providerName}。`, en: `What is needed for it goes to ${terms.providerName}.` },
    act: read, or: [change, off],
  };
}

export const localRemoveName = (bytes: number, usedByOthers: boolean): Words => usedByOthers
  ? { zh: "只移除我的选择（模型文件留给其他成员）", en: "Remove only my choice (model file kept for another member)" }
  : { zh: `移除本机模型（释放 ${modelSize(bytes)}）`, en: `Remove local model (free ${modelSize(bytes)})` };

const offer = (size: string, program?: { readonly name: string; readonly licence: string; readonly url: string }): Words => ({
  zh: program ? `下载约 ${size}（含 ${program.name}，${program.licence}，来自 ${new URL(program.url).host}）后，搜索还能找到措辞不同、意思相近的内容，全部在这台设备上处理。` : `下载约 ${size} 的模型后，搜索还能找到措辞不同、意思相近的内容，全部在这台设备上处理。`,
  en: program ? `After a download of about ${size} including ${program.name} (${program.licence}) from ${new URL(program.url).host}, search also finds passages that say the same in other words, all on this device.` : `After a download of about ${size}, search also finds passages that say the same in other words, all on this device.`,
});

function localLine(panel: LocalPanel, vectors?: Out<typeof status>): Line {
  const info = panel.info.peek(), progress = panel.progress.peek(), seen = panel.seen.peek();
  const whole = seen ? seen.bytes + (seen.program?.bytes ?? 0) : undefined;
  const name = { zh: "语义检索：EmbeddingGemma 2（本机）", en: "Search by meaning: EmbeddingGemma 2 (local)" };
  const says = progress && whole ? called(`${modelSize(progress.received)} / ${modelSize(whole)}`)
    : info?.sha ? called(modelSize(info.bytes))
    : info?.storageBlocked ? { zh: "本机存储不可用", en: "Local storage unavailable" }
    : info && !info.supported ? vectors?.choice && vectors.choice.model !== localId
      ? { zh: `这台设备没有已安装的 llama.cpp，Orbit 也没有适用于这个系统的官方构建；语义检索当前使用 ${vectors.choice.name}。`, en: `This device has no llama.cpp and Orbit has no official build for this system; search by meaning uses ${vectors.choice.name}.` }
      : { zh: "这台设备没有已安装的 llama.cpp，Orbit 也没有适用于这个系统的官方构建，搜索只按文字查找。", en: "This device has no llama.cpp and Orbit has no official build for this system, so search goes by words." }
    : whole !== undefined ? offer(modelSize(whole), seen?.program)
    : offer("310 MB");
  const act: Press = {
    opens: localSearch, input: {},
    name: progress ? { zh: "查看下载进度", en: "View download progress" }
      : seen?.program ? { zh: "查看并下载 llama.cpp 和本地模型", en: "Review and download llama.cpp and the local model" }
      : { zh: "查看本地搜索模型", en: "Check the local search model" },
  };
  return {
    kind: "state", id: "model.local-search", tone: progress ? "busy" : info?.sha ? "good" : "off", name, says, act,
    ...info?.sha && !progress && { or: [{ by: manageLocal, input: { action: "remove", ticket: info.sha }, name: localRemoveName(info.bytes, info.usedByOthers) }] },
  };
}

export const drawAccounts = (ownServers: (look: Look) => readonly Server[], panel?: LocalPanel, canUsePi: () => boolean = () => false): Lines => (stay: Stay, show) => {
  const known: Partial<Record<keyof Known, unknown>> = {}, all = { now: status, kept: listKept, payers: listAccounts, models: listModels, usage: listUsage } satisfies Record<keyof Known, AnyOperation>;
  const names = Object.keys(all) as (keyof Known)[];
  const search = new Map<SearchWork, Out<typeof status>>();
  const draw = () => {
    if (!names.every(one => one in known)) return;
    const ready = known as unknown as Known, lines = linesOf(ready, canUsePi());
    const desktop = stay.deviceKind === "computer" && !stay.by.agent && stay.by.person === stay.me;
    const servers = desktop ? ownServers(stay) : [];
    const google = ready.payers.accounts.some(one => one.provider === "google");
    const controls = (["vectors", "ranking"] as const).flatMap(work => {
      const now = search.get(work);
      if (!now || now.blocked?.why === "not-on-phone") return [];
      const own = servers.some(server => server.models.some(model => model.work === work));
      const option = now.choice?.model === localId ? { ...now, choice: null } : now;
      return google || own || option.choice ? [searchAction(work, option)] : [];
    });
    show([...lines, ...servers.map(serverRow), ...desktop ? [addServer] : [], ...panel ? [localLine(panel, search.get("vectors"))] : [], ...controls]);
  };
  for (const work of ["vectors", "ranking"] as const) stay.answer(status, { work }, value => {
    search.set(work, value);
    draw();
  });
  const unread = (why: unknown) => {
    show([{ kind: "state", id: "model.unread", tone: "warn", name: { zh: "暂时读不到模型和账号", en: "Models and accounts can't be read now" }, says: (why as { readonly says?: Words } | null)?.says ?? { zh: "请关闭设置后重新打开。", en: "Close the settings and open them again." } }]);
  };
  for (const name of names) stay.answer(all[name] as Operation<Of<typeof status.input>, unknown, any>, {}, answer => {
    known[name] = answer;
    draw();
  }, unread);
  if (panel) {
    stay.answer(localInfo, {}, info => { panel.info.value = info; }, unread);
    const stops = [panel.info.subscribe(draw), panel.progress.subscribe(draw), panel.seen.subscribe(draw)];
    return () => { for (const stop of stops) stop(); };
  }
};
