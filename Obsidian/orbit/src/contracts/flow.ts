import {
  collection, contract, dialog, digest, flag, give, key, list, maybe, moment, one, operation, orNull, settingsPart, shape, text, writes, type Event, type Key, type Rec, type Words,
} from "../kernel/index.ts";
import { agentModule, BUILT_IN, consents, requests, type Agreed } from "./agent.ts";
import { asks, type NewRequest } from "./mention.ts";
import { created as taskCreated, taskModule, tasks } from "./task.ts";

const DAY = 86_400_000;
/** So many times a day one automation may ask: a list that is brought in must not become a hundred questions. */
export const PER_DAY = 20;

/** What may start an automation. Its name comes from the module that declares the event. */
export const starts: readonly Event[] = [taskCreated];
export const startOf = (id: string): Event | undefined => starts.find(one => one.id === id);

export const example: Words = {
  zh: "看看我的笔记里已经有哪些和它有关的内容，用三句话告诉我开始之前该知道什么。",
  en: "Look through my notes for what I already have on this, and tell me in three sentences what I should know before I start.",
};

const agreement = shape({ model: text(400), thinking: orNull(text(80)), account: text(400), destination: text(400) });
const automation = key("automation", { zh: "哪一条自动化", en: "Which automation" });
const when = text(120, { zh: "什么事件触发", en: "The event that starts it" });
const ask = text(4_000, { zh: "请 Agent 做什么", en: "What the agent is asked" });

/** It belongs to the device on which it was turned on: the account that pays is known only there, so exactly one device runs it. It is on as long as `agreed` stands, which other words or another event take away. */
export const automations = collection({
  id: "flow.automations", feature: "flow.automation", name: { zh: "自动化", en: "Automations" }, place: "device", shownAs: "ask",
  key: { automation: key("automation") },
  fields: { when, ask, agreed: maybe(agreement) },
  countsFor: { agreed: ["when", "ask"] },
});
export type Automation = Rec<typeof automations>;
/** Whoever uses this device now has to be the one who agreed. */
export const isOn = (one: Automation | undefined, me: string): one is Automation & { readonly agreed: Agreed } => !!one?.agreed && one.$.last.by?.person === me && !one.$.last.by.agent;

export const runStates = {
  due: { zh: "等待开始", en: "Waiting to start" },
  asked: { zh: "已交给 Agent", en: "Handed to the agent" },
  skipped: { zh: "没有执行", en: "Didn’t run" },
} as const satisfies Record<string, Words>;
export const skips = {
  off: { zh: "自动化已关闭或已修改", en: "The automation was turned off or changed" },
  late: { zh: "超过一天没能开始", en: "It couldn’t start within a day" },
  often: { zh: `一天已执行 ${PER_DAY} 次`, en: `It already ran ${PER_DAY} times that day` },
  gone: { zh: "任务当时已归档、删除或变为私密", en: "The task was archived, deleted or private by then" },
  terms: { zh: "模型或账号与你同意时不同，请重新开启", en: "The model or account differs from what you agreed to; turn it on again" },
  agent: { zh: "Agent 当时无法在这台设备上工作", en: "The agent couldn’t work on this device" },
} as const satisfies Record<string, Words>;
export type Skip = keyof typeof skips;

/** One act for one automation. Its key is made from both: a task with its subtasks asks once, and the same act never asks twice. */
export const runs = collection({
  id: "flow.runs", feature: "flow.run", name: { zh: "自动化的执行记录", en: "What automations did" }, place: "device",
  key: { run: key("automation-run") },
  fields: { automation: text<Key<"automation">>(400), under: text(80), on: text<Key>(400), at: text(40), state: one(runStates), why: maybe(one(skips)) },
});
export type Run = Rec<typeof runs>;
/** The agreement as it stands: every change of the automation, also off and on again with the same words, makes another one. */
export const agreementOf = ({ $ }: Pick<Automation, "$">): string => digest($.revision);
export const untilOf = ({ at }: Pick<Run, "at">): string => new Date(Date.parse(at) + DAY).toISOString();

/** The only question that an automation may ask for a run. The agreement is checked against this very text. */
export function requestOf({ ask: words, agreed }: Pick<Automation, "ask"> & { readonly agreed: Agreed }, run: Pick<Run, "run" | "on" | "at">, me: string): NewRequest {
  const [first] = asks({
    key: run.run, asker: me, words, names: [], answer: "reply",
    to: [{ agent: { person: me, agent: BUILT_IN }, wish: { model: agreed.model, thinking: agreed.thinking } }],
    about: [{ on: { to: "item", item: run.on }, seen: null, words: null, why: "here" }],
  });
  return { ask: first!, until: untilOf(run) };
}

/** A step of `flow.turn-on`: other words and the new agreement to them are one act, and nothing of the old agreement counts any more. */
export const changeAutomation = operation({
  id: "flow.change", feature: "flow.automation", does: "write", agent: "never",
  name: { zh: "修改自动化并重新同意", en: "Change an automation and agree to it" },
  what: { zh: "修改一条自动化，并同意按新的内容运行。只能由本人确认。", en: "Changes an automation and agrees to what it says now. Only the person can confirm it." },
  input: shape({ automation, when, ask, agreed: agreement }),
  writes: [writes(automations, { fields: ["when", "ask", "agreed"] })],
  says: ({ ask }, language) => language === "zh" ? `修改自动化：“${ask}”` : `Change an automation: “${ask}”`,
});
export const turnOn = operation({
  id: "flow.turn-on", feature: "flow.automation", does: "write", agent: "never",
  name: { zh: "开启自动化", en: "Turn on" },
  what: { zh: "保存一条自动化并开启：以后每次发生这件事，这台设备都会用所示的模型和账号自动请 Agent 处理。只能由本人开启。", en: "Saves an automation and turns it on: each time this happens, this device asks the agent by itself, with the model and account shown. Only the person can turn it on." },
  input: shape({ automation: orNull(automation), when, ask, agreed: agreement }),
  output: shape({ automation: key("automation") }),
  writes: [writes(automations, { create: true })], with: [changeAutomation],
  says: ({ ask }, language) => language === "zh" ? `开启自动化：“${ask}”` : `Turn on an automation: “${ask}”`,
  refuses: {
    empty: { zh: "请写明要请 Agent 做什么", en: "Say what the agent should do" },
    unknown: { zh: "这件事不能触发自动化", en: "This can’t start an automation" },
  },
});
export const createAutomation = operation({
  id: "flow.create", feature: "flow.automation", does: "write", agent: "may",
  name: { zh: "拟一条自动化", en: "Draft an automation" },
  what: { zh: "写好一条自动化，先不开启；本人看过后再开启。", en: "Writes an automation that is off. The person turns it on after reading it." },
  input: shape({ when, ask }), output: shape({ automation: key("automation") }),
  writes: [writes(automations, { create: true, fields: ["when", "ask"] })],
  says: ({ ask }, language) => language === "zh" ? `拟一条自动化：“${ask}”` : `Draft an automation: “${ask}”`,
  refuses: turnOn.refuses,
  example: { input: { when: "task.created", ask: example.en } },
});
export const turnOff = operation({
  id: "flow.turn-off", feature: "flow.automation", does: "write", agent: "may",
  name: { zh: "关闭自动化", en: "Turn off" },
  what: { zh: "关闭一条自动化，内容保留；尚未开始的也不再执行。", en: "Turns an automation off and keeps its words. What hasn’t started yet won’t run either." },
  input: shape({ automation }),
  writes: [writes(automations, { only: { agreed: [null] } })],
  says: ({ automation }, language, nameOf) => language === "zh" ? `关闭自动化“${nameOf(automation)}”` : `Turn off “${nameOf(automation)}”`,
});
export const deleteAutomation = operation({
  id: "flow.delete", feature: "flow.automation", does: "write", agent: "may",
  name: { zh: "删除自动化", en: "Delete automation" },
  what: { zh: "删除一条自动化。它已得到的回答保留；撤销后恢复为关闭状态。", en: "Deletes an automation. The answers it brought stay; undoing brings it back turned off." },
  input: shape({ automation }),
  writes: [writes(automations, { delete: true })],
  says: ({ automation }, language, nameOf) => language === "zh" ? `删除自动化“${nameOf(automation)}”` : `Delete “${nameOf(automation)}”`,
});
export const listAutomations = operation({
  id: "flow.list", feature: "flow.automation", does: "read", agent: "may",
  name: { zh: "列出自动化", en: "List automations" },
  what: { zh: "列出这台设备上的自动化：由什么触发、请 Agent 做什么、是否开启、上次执行的情况。", en: "The automations of this device: what starts each, what the agent is asked, whether it is on, and how its last run went." },
  input: shape({}),
  output: shape({
    automations: list(shape({
      automation: key("automation"), when, ask, on: flag(),
      last: orNull(shape({ at: moment(), on: text<Key>(400), state: one(runStates), why: orNull(one(skips)) })),
    }), 1_000),
  }),
  example: { input: {} },
});

/** Bookkeeping of this module alone, called through its own voice: neither a person nor an agent can make a run. */
export const recordRun = operation({
  id: "flow.record-run", feature: "flow.run", does: "write", silent: true, agent: "never",
  name: { zh: "记录一次执行", en: "Record a run" },
  what: { zh: "只由自动化自己记录：哪件事触发了它，以及进行到哪一步。", en: "Recorded only by automations themselves: what started one and how far it came." },
  input: shape({ run: key("automation-run"), automation: text<Key<"automation">>(400), under: text(80), on: text<Key>(400), at: moment(), state: one(runStates), why: orNull(one(skips)) }),
  writes: [writes(runs, { create: true, fields: ["state", "why"] })],
});
export const forgetRun = operation({
  id: "flow.forget-run", feature: "flow.run", does: "write", silent: true, agent: "never",
  name: { zh: "清除旧的执行记录", en: "Forget an old run" },
  what: { zh: "只由自动化自己清除：只保留最近的执行记录。", en: "Done only by automations themselves: the newest runs are kept." },
  input: shape({ run: key("automation-run") }),
  writes: [writes(runs, { delete: true })],
});

export const automationDialog = dialog({
  id: "flow.automation-dialog", feature: "flow.automation", main: turnOn, name: { zh: "自动化", en: "Automation" }, icon: "zap", size: "medium",
  input: shape({ automation: maybe(automation) }),
});
export const automationsPart = settingsPart({ id: "flow.page", feature: "flow.automation", at: "agents/starting", name: { zh: "自动化", en: "Automations" }, icon: "zap" });

export const flowModule = contract({
  id: "flow", name: { zh: "自动化", en: "Automations" }, what: { zh: "某件事发生时，自动请你的 Agent 处理。", en: "When something happens, asks your agent by itself." },
  needs: [agentModule, taskModule], reads: [requests, tasks], collections: [automations, runs], alarms: true,
  operations: { changeAutomation, createAutomation, deleteAutomation, forgetRun, listAutomations, recordRun, turnOff, turnOn },
  follows: { happened: { event: taskCreated, runs: "once", feature: "flow.run" } },
  gives: [
    give(consents, { id: "flow.agreed", feature: "flow.automation", data: { of: "automation-run" } }),
    automationDialog, automationsPart,
  ],
  skill: {
    zh: "用户说“每次……就……”时，用 flow.create 拟一条，并说明它在 设置 → Agent → 自动化 中，只能由本人开启。",
    en: "When somebody says “whenever … then …”, draft it with flow.create and say that it waits in Settings, Agents, Automations: only the person can turn it on.",
  },
});
