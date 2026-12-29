import { accountStates, checkAccount, connecting, deleteAccount, listAccounts as listKept, newKey, removing, renaming, type AccountLine } from "../../contracts/auth.ts";
import { openSettings } from "../../contracts/config.ts";
import {
  choose, chooseAccount, choosing, listAccounts, listModels, listUsage, localInfo, localSearch, longestAnswer, manageLocal, monthLimit, reading, spending, status,
} from "../../contracts/model.ts";
import type { AnyOperation, Line, LineWord, Lines, Look, Of, Operation, Press, Stay, Words } from "../../kernel/index.ts";
import type { Server } from "./own.ts";
import { levelName } from "../../shared/model/levels.ts";
import { money, pays } from "./words.ts";
import { modelSize, type LocalPanel } from "./dialogs.ts";
import { localId } from "./local.ts";

/** More than so many are no choice in one word. */
const FEW = 6;
type Out<O> = O extends Operation<any, infer T, any> ? T : never;
export interface Known {
  readonly now: Out<typeof status>;
  readonly kept: Out<typeof listKept>;
  readonly payers: Out<typeof listAccounts>;
  readonly models: Out<typeof listModels>;
  readonly usage: Out<typeof listUsage>;
}
type Payer = Known["payers"]["accounts"][number];

const say = (id: string, zh: string, en: string, places: Readonly<Record<string, LineWord>> = {}): Line => ({ kind: "says", id, says: { zh, en }, places });
const called = (name: string): Words => ({ zh: name, en: name });
const connect = (provider?: string): Press => ({ opens: connecting, input: provider ? { provider } : {}, name: { zh: "连接账号", en: "Connect an account" }, icon: "plus" });
const pick: Press = { opens: choosing, input: {}, name: { zh: "选择模型", en: "Choose a model" } };
const retype = (account: string): Press => ({ opens: newKey, input: { account }, name: { zh: "换一个密钥", en: "Enter another key" }, icon: "key-round" });
const check = (account: string): Press => ({ by: checkAccount, input: { account }, name: { zh: "再检查一次", en: "Check again" }, icon: "refresh-cw" });
const settingOf = ({ id }: { readonly id: string }): Press => ({ by: openSettings, input: { page: "agents", setting: id }, name: { zh: "修改限额", en: "Change limit" } });
const payWith = ({ account, label }: Payer): Press => ({ by: chooseAccount, input: { account }, name: { zh: `用“${label}”付费`, en: `Pay with “${label}”` } });

/** What keeps the agent from answering, with the ways out, or nothing. */
function todo({ now: { blocked }, kept, payers, models }: Known): Line | null {
  const line = (says: Words, ...ways: readonly Press[]): Line => ({ kind: "todo", id: "model.next", says, ...(ways[0] && { act: ways[0], or: ways.slice(1) }) });
  if (kept.blocked) return line(kept.blocked.says);
  const provider = models.models.find(({ chosen }) => chosen)?.provider, there = payers.accounts.filter(one => one.provider === provider);
  const used = there.find(({ inUse }) => inUse), others = there.filter(one => one !== used && one.state === "ready").slice(0, FEW).map(payWith);
  if (!kept.accounts.some(({ state }) => state !== "leaving")) return line(blocked?.why === "account-gone" ? blocked.says : {
    zh: "还没有连接模型账号，所以你的 Agent 还不能回答。", en: "No model account is connected yet, so your agents can't answer.",
  }, connect());
  if (!blocked) return used?.usedUp ? line({
    zh: `服务商拒绝了“${used.label}”的上一次请求：额度或余额可能已用完，或者当前请求过多。请到服务商处查看余额，稍后重试，或切换其他账号。`,
    en: `The provider rejected the last request on “${used.label}”: its quota or credit may be exhausted, or requests are being rate-limited. Check your balance with the provider, try again later, or switch accounts.`,
  }, ...others, pick) : null;
  const says = kept.accounts.find(({ account }) => account === used?.account)?.blocked?.says ?? blocked.says;
  switch (blocked.why) {
    case "which-account": case "account-gone": {
      const all = there.slice(0, FEW).map(payWith);
      return line(blocked.says, ...all.length ? all : [connect(provider)], pick);
    }
    case "no-account": return line(blocked.says, connect(provider), pick);
    case "account-missing": case "account-refused": return line(says, retype(used!.account), ...others);
    case "account-unchecked": return line(says, check(used!.account), retype(used!.account), ...others);
    case "consent": return line(blocked.says, { opens: reading, input: {}, name: { zh: "查看并决定", en: "Read and decide" } });
    case "month-limit": return line(blocked.says, settingOf(monthLimit), pick);
    case "hard-output-limit-unsupported": return line(blocked.says, settingOf(longestAnswer), pick);
    case "accounts-off": case "accounts-unreadable": case "catalogue-off": case "usage-off": return line(blocked.says);
    default: return line(blocked.says, pick);
  }
}

function sentences({ now: { choice, terms, blocked }, payers, models, usage }: Known): readonly Line[] {
  const lines: Line[] = [], option = models.models.find(({ chosen }) => chosen);
  if (choice) {
    const model: LineWord = { words: called(choice.name), act: { opens: choosing, input: {}, name: { zh: "模型", en: "Model" } } }, { level } = choice;
    if (level && option && option.levels.length > 1 && option.levels.includes(level)) lines.push(say("model.answers", "由{model}回答，思考档位为{level}。", "{model} answers, at the thinking level {level}.", {
      model,
      level: { now: level, name: { zh: "思考档位", en: "Thinking level" }, choose: option.levels.map(id => ({
        id, words: levelName(id), caption: levelName(id), act: { by: choose, input: { model: choice.model, level: id } },
      })) },
    }));
    else lines.push(say("model.answers", "由{model}回答。", "{model} answers.", { model }));
  }
  const there = payers.accounts.filter(one => one.provider === option?.provider), used = there.find(({ inUse }) => inUse);
  if (used && option) {
    const isNamed = there.length > 1 || used.label !== option.providerName, { zh, en } = pays(option.providerName, isNamed ? "{account}" : "");
    lines.push(say("model.pays", zh, en, isNamed ? {
      account: there.length > 1 && there.length <= FEW
        ? { now: used.account, name: { zh: "付费的账号", en: "Account that pays" }, choose: there.map(({ account, label }) => ({ id: account, words: called(label), caption: called(label), act: { by: chooseAccount, input: { account } } })) }
        : { words: { zh: `“${used.label}”`, en: `“${used.label}”` } },
    } : {}));
  }
  if (terms && blocked?.why !== "consent") lines.push(say("model.receives", terms.here ? "由这台设备上的{provider}处理你的问题和相关内容。" : "你的问题和 AlphainO 为它读到的内容会发给{provider}。",
    terms.here ? "{provider} processes questions and their context on this device." : "Your questions, and what AlphainO reads for them, go to {provider}.", {
    provider: { words: called(terms.providerName), act: { opens: reading, input: {}, name: { zh: "谁会收到", en: "Who receives it" } } },
  }));
  if (usage.lines.length) lines.push(say("model.spent", "按 Orbit 的估算，这台设备本月到现在{cost}。", "By Orbit's estimate, this device has spent {cost} so far this month.", {
    cost: { words: money(usage.cost), act: { opens: spending, input: {}, name: { zh: "本月用量", en: "This month’s usage" } } },
  }));
  return lines;
}

function rowOf(one: AccountLine, payer: Payer | undefined): Line {
  const { account, state, blocked } = one, input = { account }, leaving = state === "leaving", stuck = leaving && blocked?.why !== "leaving";
  const standing = payer?.inUse && state === "ready" ? { zh: "使用中", en: "In use" } : accountStates[state];
  return {
    kind: "item", id: account, icon: "key-round", name: called(one.label),
    beside: blocked && !payer?.inUse ? blocked.says : one.label === one.providerName ? standing : { zh: `${one.providerName}，${standing.zh}`, en: `${one.providerName}, ${standing.en.toLowerCase()}` },
    ...(state !== "ready" && { waits: true }),
    acts: leaving ? stuck ? [{ by: deleteAccount, input, name: { zh: "再移除一次", en: "Try removing again" }, icon: "trash-2" }] : [] : [
      ...payer && !payer.inUse ? [{ ...payWith(payer), icon: "wallet" }] : [],
      check(account), retype(account),
      { opens: renaming, input, name: { zh: "改名", en: "Rename" }, icon: "pencil" },
      { opens: removing, input, name: { zh: "移除", en: "Remove" }, icon: "trash-2" },
    ],
  };
}

export function linesOf(known: Known): readonly Line[] {
  const next = todo(known), { accounts, blocked } = known.kept, payers = new Map(known.payers.accounts.map(one => [one.account as string, one]));
  if (blocked && next) return [next];
  const offered = next?.kind === "todo" && next.act && "opens" in next.act && next.act.opens === connecting;
  return [
    ...next ? [next] : [], ...sentences(known), ...accounts.map(one => rowOf(one, payers.get(one.account))),
    ...offered ? [] : [{ kind: "act", id: "model.connect", act: connect() } as const],
  ];
}

type SearchWork = "vectors" | "ranking";
export function searchAction(work: SearchWork, { choice, terms, blocked }: Out<typeof status>): Line {
  const zh = work === "vectors" ? "语义检索" : "结果排序", en = work === "vectors" ? "Semantic search" : "Result ranking";
  const input = { work }, id = "model." + work;
  const select: Press = { opens: choosing, input, name: { zh: `选择${zh}模型`, en: `Choose a model for ${en.toLowerCase()}` } };
  if (!choice) return { kind: "act", id, act: select };
  const model = { words: called(choice.name), act: select };
  const off = { words: { zh: "停用", en: "Turn off" }, act: { by: choose, input: { work, model: null } } };
  if (!terms || blocked && blocked.why !== "consent") {
    const limit = blocked?.why === "month-limit" ? settingOf(monthLimit) : null, exit = limit ? "{limit} · {off}" : "{off}";
    return say(id, `${zh}：{model}。{reason} ${exit}`, `${en}: {model}. {reason} ${exit}`, {
      model, reason: { words: blocked!.says }, ...limit && { limit: { words: limit.name!, act: limit } }, off,
    });
  }
  const review = blocked?.why === "consent" ? { zh: "待授权", en: "Review before sending" }
    : terms.here ? { zh: "本机处理", en: "On this device" } : { zh: "查看发送范围", en: "Review data sharing" };
  return say(id, `${zh}：{model} · {review} · {off}`, `${en}: {model} · {review} · {off}`, {
    model, review: { words: review, act: { opens: reading, input, name: review } }, off,
  });
}

export const localRemoveName = (bytes: number, usedByOthers: boolean): Words => usedByOthers
  ? { zh: "只移除我的选择（模型文件留给其他成员）", en: "Remove only my choice (model file kept for another member)" }
  : { zh: `移除本机模型（释放 ${modelSize(bytes)}）`, en: `Remove local model (free ${modelSize(bytes)})` };

function localLine(panel: LocalPanel): Line {
  const info = panel.info.peek(), progress = panel.progress.peek(), total = panel.seen.peek()?.bytes;
  const name = { zh: "语义检索：EmbeddingGemma 2（本机）", en: "Search by meaning: EmbeddingGemma 2 (local)" };
  const beside = progress && total ? called(`${modelSize(progress.received)} / ${modelSize(total)}`)
    : info?.sha ? called(modelSize(info.bytes))
    : info?.storageBlocked ? { zh: "本机存储不可用", en: "Local storage unavailable" }
    : info && !info.supported ? { zh: "需要 llama.cpp", en: "Needs llama.cpp" }
    : total ? { zh: `下载 ${modelSize(total)}`, en: `Download ${modelSize(total)}` }
    : { zh: "下载约 310 MB", en: "Download about 310 MB" };
  const acts: Press[] = [{
    opens: localSearch, input: {}, icon: "chevron-right",
    name: progress ? { zh: "查看下载进度", en: "View download progress" } : { zh: "查看本地搜索模型", en: "Check the local search model" },
  }];
  if (info?.sha && !progress) acts.push({
    by: manageLocal, input: { action: "remove", ticket: info.sha }, icon: "trash-2",
    name: localRemoveName(info.bytes, info.usedByOthers),
  });
  return { kind: "item", id: "model.local-search", icon: "search", name, beside, acts };
}

export const drawAccounts = (ownServers: (look: Look) => readonly Server[], panel?: LocalPanel): Lines => (stay: Stay, show) => {
  const known: Partial<Record<keyof Known, unknown>> = {}, all = { now: status, kept: listKept, payers: listAccounts, models: listModels, usage: listUsage } satisfies Record<keyof Known, AnyOperation>;
  const names = Object.keys(all) as (keyof Known)[];
  const search = new Map<SearchWork, Out<typeof status>>();
  const draw = () => {
    if (!names.every(one => one in known)) return;
    const ready = known as unknown as Known, lines = linesOf(ready);
    const google = ready.payers.accounts.some(one => one.provider === "google");
    const controls = (["vectors", "ranking"] as const).flatMap(work => {
      const now = search.get(work);
      if (!now || now.blocked?.why === "not-on-phone") return [];
      if (now.blocked?.why === "local-only" && !now.choice) return [];
      const own = ownServers(stay).some(server => server.models.some(model => model.work === work));
      const option = now.choice?.model === localId ? { ...now, choice: null } : now;
      return google || own || option.choice ? [searchAction(work, option)] : [];
    });
    show([...lines, ...panel ? [localLine(panel)] : [], ...controls]);
  };
  for (const work of ["vectors", "ranking"] as const) stay.answer(status, { work }, value => {
    search.set(work, value);
    draw();
  });
  const unread = (why: unknown) => {
    show([{ kind: "todo", id: "model.unread", says: (why as { readonly says?: Words } | null)?.says ?? { zh: "暂时无法读取模型和账号信息，请关闭设置后重新打开试试。", en: "Unable to load models and accounts right now. Close Settings and open it again." } }]);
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
