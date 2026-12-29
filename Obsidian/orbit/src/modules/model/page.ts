import { accountStates, checkAccount, connecting, deleteAccount, listAccounts as listKept, newKey, removing, renaming, type AccountLine } from "../../contracts/auth.ts";
import { openSettings } from "../../contracts/config.ts";
import {
  choose, chooseAccount, choosing, listAccounts, listModels, listUsage, longestAnswer, monthLimit, reading, spending, status,
} from "../../contracts/model.ts";
import type { AnyOperation, Line, LineWord, Lines, Of, Operation, Press, Stay, Words } from "../../kernel/index.ts";
import { levelName } from "../../shared/model/levels.ts";
import { money } from "./words.ts";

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

const say = (id: string, zh: string, en: string, places: Readonly<Record<string, LineWord>> = {}): Extract<Line, { kind: "says" }> => ({ kind: "says", id, says: { zh, en }, places });
const called = (name: string): Words => ({ zh: name, en: name });
const connect = (provider?: string): Press => ({ opens: connecting, input: provider ? { provider } : {}, name: { zh: "连接账号", en: "Connect an account" }, icon: "plus" });
const pick: Press = { opens: choosing, input: {}, name: { zh: "选择模型", en: "Choose a model" } };
const retype = (account: string): Press => ({ opens: newKey, input: { account }, name: { zh: "换一个密钥", en: "Enter another key" }, icon: "key-round" });
const check = (account: string): Press => ({ by: checkAccount, input: { account }, name: { zh: "再检查一次", en: "Check again" }, icon: "refresh-cw" });
const settingOf = ({ id }: { readonly id: string }): Press => ({ by: openSettings, input: { page: "agents", setting: id }, name: { zh: "修改上限", en: "Change the limit" } });
const payWith = ({ account, label }: Payer): Press => ({ by: chooseAccount, input: { account }, name: { zh: `用“${label}”付费`, en: `Pay with “${label}”` } });

/** What keeps the agent from answering, with the ways out, or nothing. */
function todo({ now: { blocked }, kept, payers, models }: Known): Line | null {
  const line = (says: Words, ...ways: readonly Press[]): Line => ({ kind: "todo", id: "model.next", says, ...(ways[0] && { act: ways[0], or: ways.slice(1) }) });
  if (kept.blocked) return line(kept.blocked.says);
  const provider = models.models.find(({ chosen }) => chosen)?.provider, there = payers.accounts.filter(one => one.provider === provider);
  const used = there.find(({ inUse }) => inUse), others = there.filter(one => one !== used && one.state === "ready").slice(0, FEW).map(payWith);
  if (!kept.accounts.some(({ state }) => state !== "leaving")) return blocked?.why === "account-gone" ? line(blocked.says, connect()) : { ...line({
    zh: "还没有连接模型账号，所以你的 Agent 还不能回答。", en: "No model account is connected yet, so your agents can't answer.",
  }, connect()), begins: true } as Line;
  if (!blocked) return used?.usedUp ? line({
    zh: `服务商没有接受“${used.label}”的上一次提问：额度或余额用完了，或者请求太多。请到服务商那里查看余额，过一会儿再问，或者换一个。`,
    en: `The provider turned the last question of “${used.label}” away: its allowance or credit is used up, or there were too many requests. Look at your credit there, ask again later, or change to another.`,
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
    case "hard-output-limit-unsupported": case "output-token-limit-exceeded": return line(blocked.says, settingOf(longestAnswer), pick);
    case "accounts-off": case "accounts-unreadable": case "catalogue-off": case "usage-off": return line(blocked.says);
    default: return line(blocked.says, pick);
  }
}

function sentences({ now: { choice, terms, blocked }, payers, models, usage }: Known): readonly Line[] {
  const lines: Line[] = [], option = models.models.find(({ chosen }) => chosen);
  if (choice) {
    const model: LineWord = { words: called(choice.name), act: { opens: choosing, input: {}, name: { zh: "模型", en: "Model" } } }, { level } = choice;
    if (level && option && option.levels.length > 1 && option.levels.includes(level)) lines.push({ lead: true, ...say("model.answers", "由{model}回答，思考档位为{level}。", "{model} answers, at the thinking level {level}.", {
      model,
      level: { now: level, name: { zh: "思考档位", en: "Thinking level" }, choose: option.levels.map(id => ({
        id, words: levelName(id), caption: levelName(id), act: { by: choose, input: { model: choice.model, level: id } },
      })) },
    }) });
    else lines.push({ lead: true, ...say("model.answers", "由{model}回答。", "{model} answers.", { model }) });
  }
  const there = payers.accounts.filter(one => one.provider === option?.provider), used = there.find(({ inUse }) => inUse);
  if (used && option) lines.push(there.length === 1 && used.label === option.providerName ? say("model.pays", `费用由你的 ${option.providerName} 账号支付。`, `Your ${option.providerName} account pays.`)
    : say("model.pays", `费用由你在 ${option.providerName} 的账号{account}支付。`, `Your account {account} at ${option.providerName} pays.`, {
    account: there.length > 1 && there.length <= FEW
      ? { now: used.account, name: { zh: "付费的账号", en: "Account that pays" }, choose: there.map(({ account, label }) => ({ id: account, words: called(label), caption: called(label), act: { by: chooseAccount, input: { account } } })) }
      : { words: { zh: `“${used.label}”`, en: `“${used.label}”` } },
  }));
  if (terms && blocked?.why !== "consent") lines.push(say("model.receives", "你的问题和 AlphainO 为它读到的内容会发给{provider}。", "Your questions, and what AlphainO reads for them, go to {provider}.", {
    provider: { words: called(terms.providerName), act: { opens: reading, input: {}, name: { zh: "谁会收到", en: "Who receives it" } } },
  }));
  if (usage.lines.length) lines.push(say("model.spent", "按 Orbit 的估算，这台设备本月到现在{cost}。", "By Orbit's estimate, this device has spent {cost} so far this month.", {
    cost: { words: money(usage.cost), act: { opens: spending, input: {}, name: { zh: "本月用量", en: "Use of this month" } } },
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
    acts: leaving ? stuck ? [{ by: deleteAccount, input, name: { zh: "再移除一次", en: "Remove it once more" }, icon: "trash-2" }] : [] : [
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
  const offered = next?.kind === "todo" && next.act && "opens" in next.act && next.act.opens === connecting, waits = accounts.some(({ account, state }) => state !== "ready" && !payers.get(account)?.inUse);
  return [
    ...next ? [next] : [], ...sentences(known),
    ...accounts.length ? [{
      kind: "fold", id: "model.kept-accounts", says: { zh: `${accounts.length} 个账号`, en: accounts.length === 1 ? "1 account" : `${accounts.length} accounts` }, ...waits && { waits },
      lines: [...accounts.map(one => rowOf(one, payers.get(one.account))), ...offered ? [] : [{ kind: "act", id: "model.connect", act: connect() } as const]],
    } as const] : [],
  ];
}

export const drawAccounts: Lines = (stay: Stay, show) => {
  const known: Partial<Record<keyof Known, unknown>> = {}, all = { now: status, kept: listKept, payers: listAccounts, models: listModels, usage: listUsage } satisfies Record<keyof Known, AnyOperation>;
  const names = Object.keys(all) as (keyof Known)[];
  for (const name of names) stay.answer(all[name] as Operation<Of<typeof status.input>, unknown, any>, {}, answer => {
    known[name] = answer;
    if (names.every(one => one in known)) show(linesOf(known as unknown as Known));
  }, why => {
    show([{ kind: "todo", id: "model.unread", says: (why as { readonly says?: Words } | null)?.says ?? { zh: "现在读不到模型和账号。关掉设置再打开试试。", en: "Models and accounts can't be read now. Close the settings and open them again." } }]);
  });
};
