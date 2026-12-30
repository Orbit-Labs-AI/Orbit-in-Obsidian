import {
  collection, contract, dialog, digest, event, flag, give, key, list, maybe, moment, one, operation, orNull, settingsPart, shape, text, whole, writes,
  type Event, type Key, type Moment, type Of, type Rec, type Words,
} from "../kernel/index.ts";
import type { AnyCollection, FieldOf, KeyOf, Stamp } from "../kernel/index.ts";
import { accessModule, recordAccess, recordRule } from "./access.ts";
import { agentModule, BUILT_IN, consents, createRequest, requests, type Agreed } from "./agent.ts";
import { decisions } from "./decision.ts";
import { registeredFiles, type FileKey } from "./document.ts";
import { asks, type NewRequest } from "./mention.ts";
import { projects } from "./project.ts";
import { reviews } from "./review.ts";
import { createTask, created as taskCreated, taskModule, tasks, updated as taskUpdated } from "./task.ts";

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

const { model, thinking, account, destination } = createRequest.output.fields;
const agreement = shape({ model, thinking, account, destination });
const automationKey = key("automation"), run = key("automation-run");
const automation = key("automation", { zh: "哪一条自动化", en: "Which automation" });
const when = text(120, { zh: "什么事件触发", en: "The event that starts it" });
const ask = text(4_000, { zh: "请 Agent 做什么", en: "What the agent is asked" });

/** It belongs to the device on which it was turned on: the account that pays is known only there, so exactly one device runs it. It is on as long as `agreed` stands, which other words or another event take away. */
export const automations = collection({
  id: "flow.automations", feature: "flow.automation", name: { zh: "自动化", en: "Automations" }, place: "device", shownAs: "ask",
  key: { automation: automationKey },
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
const source = { automation: text<Key<"automation">>(400), under: text(80), on: text<Key>(400) };
const at = moment(), state = one(runStates), reason = one(skips), why = orNull(reason);
export const runs = collection({
  id: "flow.runs", feature: "flow.run", name: { zh: "自动化的执行记录", en: "What automations did" }, place: "device",
  key: { run },
  fields: { ...source, at: text(40), state, why: maybe(reason) },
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
  output: shape({ automation: automationKey }),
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
  input: shape({ when, ask }), output: shape({ automation: automationKey }),
  writes: [writes(automations, { create: true, fields: ["when", "ask"] })],
  says: ({ ask }, language) => language === "zh" ? `拟一条自动化：“${ask}”` : `Draft an automation: “${ask}”`,
  saysField: "ask",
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
      automation: automationKey, when, ask, on: flag(),
      last: orNull(shape({ at, on: source.on, state, why })),
    }), 1_000),
  }),
  example: { input: {} },
});

/** Bookkeeping of this module alone, called through its own voice: neither a person nor an agent can make a run. */
export const recordRun = operation({
  id: "flow.record-run", feature: "flow.run", does: "write", silent: true, agent: "never",
  name: { zh: "记录一次执行", en: "Record a run" },
  what: { zh: "只由自动化自己记录：哪件事触发了它，以及进行到哪一步。", en: "Recorded only by automations themselves: what started one and how far it came." },
  input: shape({ run, ...source, at, state, why }),
  writes: [writes(runs, { create: true, fields: ["state", "why"] })],
});
export const forgetRun = operation({
  id: "flow.forget-run", feature: "flow.run", does: "write", silent: true, agent: "never",
  name: { zh: "清除旧的执行记录", en: "Forget an old run" },
  what: { zh: "只由自动化自己清除：只保留最近的执行记录。", en: "Done only by automations themselves: the newest runs are kept." },
  input: shape({ run }),
  writes: [writes(runs, { delete: true })],
});

export type FlowGuardKind = "task-done" | "project-close" | "note-publish";
export const flowGuardKinds = {
  "task-done": { zh: "任务完成", en: "Task done" },
  "project-close": { zh: "项目结束", en: "Project close" },
  "note-publish": { zh: "笔记发布", en: "Note publish" },
} as const satisfies Record<FlowGuardKind, Words>;
const flowGuard = one(["task-done", "project-close", "note-publish"]);

export type StepBy = "approval" | "review" | "decision";
export const flowStep = shape({
  id: text(60, { zh: "步骤编号", en: "Step ID" }),
  name: text(120, { zh: "步骤名称", en: "Step name" }),
  by: one(["approval", "review", "decision"], { zh: "由什么作为批准依据", en: "What counts as approval" }),
  approvers: list(text(80), 50, { zh: "有资格批准的人", en: "People who may approve" }),
  need: whole(1, 50, { zh: "至少几人批准", en: "How many must approve" }),
  separation: flag({ zh: "做事的人不能批准", en: "Whoever did it cannot approve" }),
  humanOnly: maybe(flag({ zh: "只能由人批准，不能豁免", en: "People only; no exception" })),
});
export type FlowStep = Of<typeof flowStep>;
export const flowStages = list(list(flowStep, 20), 20);

export const flowTemplates = collection({
  id: "flow.templates", feature: "flow.template", name: { zh: "流程模板版本", en: "Flow template versions" },
  key: { kept: key("flow-template", { zh: "模板与版本", en: "Template and version" }) },
  fields: {
    template: text(80, { zh: "模板编号", en: "Template ID" }),
    version: whole(1, 10_000, { zh: "第几个版本", en: "Version number" }),
    name: text(120, { zh: "模板名称", en: "Template name" }),
    guards: list(flowGuard, 3, { zh: "守住哪些动作", en: "Which acts it guards" }),
    stages: flowStages,
    emergency: maybe(text(80, { zh: "有权签发紧急豁免的成员", en: "Member who may grant an emergency exception" })),
  },
});
export type FlowTemplate = Rec<typeof flowTemplates>;
export const templateKeyOf = (template: string, version: number): Key<"flow-template"> => `flow-template:${template}@${version}` as Key<"flow-template">;

export const flowBindings = collection({
  id: "flow.bindings", feature: "flow.gate", name: { zh: "项目绑定的流程版本", en: "Flow versions bound to projects" },
  key: { project: key("project", { zh: "哪个项目", en: "Which project" }) },
  fields: { template: text(80, { zh: "模板编号", en: "Template ID" }), version: whole(1, 10_000, { zh: "锁定在哪一版", en: "Version in force" }) },
});
export type FlowBinding = Rec<typeof flowBindings>;

export const flowActions = collection({
  id: "flow.actions", feature: "flow.gate", name: { zh: "关口的批准与退回", en: "Gate approvals and send-backs" },
  key: { action: key("flow-action", { zh: "一次批准或退回", en: "One approval or send-back" }) },
  fields: {
    project: text<Key<"project">>(200, { zh: "项目", en: "Project" }), step: text(60), kind: one(["approve", "send-back"]), person: text(80),
    round: whole(1, 10_000), at: text<Moment>(40), note: maybe(text(400)),
  },
});
export type FlowAction = Rec<typeof flowActions>;

export const flowExceptions = collection({
  id: "flow.exceptions", feature: "flow.exception", name: { zh: "紧急豁免", en: "Emergency exceptions" },
  key: { exception: key("flow-exception", { zh: "一次豁免", en: "One exception" }) },
  fields: {
    project: text<Key<"project">>(200, { zh: "项目", en: "Project" }), kind: flowGuard, reason: text(400), expiresAt: text<Moment>(40), grantedBy: text(80),
    step: maybe(text(60)), followUp: text<Key<"task">>(200, { zh: "补交任务", en: "Follow-up task" }), at: text<Moment>(40),
  },
});
export type FlowException = Rec<typeof flowExceptions>;

export type RuleWhen = "task-created" | "task-done" | "subtasks-done" | "notice-posted";
export const ruleWhens = {
  "task-created": { zh: "任务新建时", en: "When a task is made" },
  "task-done": { zh: "任务完成时", en: "When a task is done" },
  "subtasks-done": { zh: "子任务全部完成时", en: "When all subtasks are done" },
  "notice-posted": { zh: "通知发出时", en: "When a notice is posted" },
} as const satisfies Record<RuleWhen, Words>;

export const flowRules = collection({
  id: "flow.rules", feature: "flow.rule", name: { zh: "自动规则", en: "Automatic rules" },
  key: { rule: key("flow-rule", { zh: "一条规则", en: "One rule" }) },
  fields: {
    project: maybe(key("project")), when: one(["task-created", "task-done", "subtasks-done", "notice-posted"]),
    action: one(["post"]), title: text(120), words: text(400), setBy: text(80),
    deadline: maybe(moment()), disabled: maybe(shape({ why: one(["loop"]), at: moment() })),
  },
});
export type FlowRule = Rec<typeof flowRules>;

export const flowNotices = collection({
  id: "flow.notices", feature: "flow.rule", name: { zh: "规则的消息与提醒", en: "Rule messages and reminders" },
  key: { notice: key("flow-notice", { zh: "一条通知", en: "One notice" }) },
  fields: {
    rule: maybe(key("flow-rule")), project: maybe(key("project")), why: one(["post", "deadline", "loop"]),
    at: text<Moment>(40), text: text(400),
  },
});
export type FlowNotice = Rec<typeof flowNotices>;
export const noticePosted = event({ id: "flow.notice-posted", feature: "flow.rule", name: { zh: "规则发出了一条消息", en: "A rule posted a message" }, of: flowNotices, is: "created" });

export interface SeatNeed { readonly id: string; readonly count: number; readonly qualified: readonly string[] }
export interface SeatFill { readonly id: string; readonly people: readonly string[] }
export interface SeatMatch { readonly total: number; readonly filled: number; readonly complete: boolean; readonly seats: readonly SeatFill[] }

/** Largest matching between seat places and the people who approved. Kept compatible with the seat matcher of review. */
export function matchSeats(seats: readonly SeatNeed[], approvers: readonly string[]): SeatMatch {
  const allowed = new Set(approvers), slots: { readonly seat: number; readonly pool: number; readonly qualified: readonly string[] }[] = [];
  seats.forEach((seat, index) => { for (let n = 0; n < seat.count; n += 1) slots.push({ seat: index, pool: seat.qualified.length, qualified: seat.qualified.filter(one => allowed.has(one)).toSorted() }); });
  const order = slots.map((_, at) => at).toSorted((a, b) => slots[a]!.pool - slots[b]!.pool || slots[a]!.qualified.length - slots[b]!.qualified.length || slots[a]!.seat - slots[b]!.seat || a - b);
  const holds = new Map<string, number>();
  const fill = (slot: number, seen: Set<string>): boolean => {
    for (const person of slots[slot]!.qualified) {
      if (seen.has(person)) continue;
      seen.add(person);
      const taken = holds.get(person);
      if (taken === undefined || fill(taken, seen)) { holds.set(person, slot); return true; }
    }
    return false;
  };
  let filled = 0;
  for (const slot of order) if (slots[slot]!.qualified.length > 0 && fill(slot, new Set())) filled += 1;
  const per: string[][] = seats.map(() => []);
  for (const [person, slot] of holds) per[slots[slot]!.seat]!.push(person);
  return { total: slots.length, filled, complete: filled === slots.length, seats: seats.map((seat, at) => ({ id: seat.id, people: per[at]!.toSorted() })) };
}

export interface GateReviewFact { readonly key: string; readonly project: string | null; readonly state: "approved" | "sent-back" | "waiting" | "revised" | "changed" | "withdrawn"; readonly approvedBy: readonly string[]; readonly sentBackBy: readonly string[]; readonly round: number }
export interface GateDecisionFact { readonly key: string; readonly project: string | null; readonly concluded: boolean; readonly people: readonly string[]; readonly at: string }
export interface GateActionFact { readonly action: string; readonly project: string; readonly step: string; readonly kind: "approve" | "send-back"; readonly person: string; readonly round: number; readonly at: string; readonly note: string | null }
export interface GateExceptionFact { readonly exception: string; readonly project: string; readonly kind: FlowGuardKind; readonly reason: string; readonly expiresAt: string; readonly grantedBy: string; readonly step: string | null; readonly followUp: string }
export interface GateTemplateFact { readonly template: string; readonly version: number; readonly guards: readonly FlowGuardKind[]; readonly stages: readonly (readonly FlowStep[])[]; readonly emergency: string | null }
export interface GateFacts {
  readonly kind: FlowGuardKind; readonly project: string; readonly now: number; readonly doers: readonly string[];
  readonly template: GateTemplateFact; readonly actions: readonly GateActionFact[]; readonly exceptions: readonly GateExceptionFact[];
  readonly reviews?: readonly GateReviewFact[]; readonly decisions?: readonly GateDecisionFact[]; readonly conflicts?: readonly string[];
}
export interface GateStepState { readonly id: string; readonly name: string; readonly by: StepBy; readonly need: number; readonly have: number; readonly satisfied: boolean; readonly eligible: readonly string[]; readonly approved: readonly string[]; readonly sentBack: boolean; readonly round: number }
export interface GateWaiver { readonly reason: string; readonly expiresAt: string; readonly grantedBy: string; readonly followUp: string }
export interface GateState {
  readonly status: "blocked" | "satisfied" | "waived";
  readonly kind: FlowGuardKind; readonly project: string; readonly template: string; readonly version: number;
  readonly stages: readonly (readonly GateStepState[])[]; readonly missing: readonly GateStepState[];
  readonly waived: GateWaiver | null; readonly expired: boolean; readonly conflicts: readonly string[]; readonly sentence: Words;
}

const joinPeople = (people: readonly string[], language: "en" | "zh"): string => people.join(language === "zh" ? "、" : ", ");
const sentenceOfStep = (step: GateStepState, language: "en" | "zh"): string => {
  const who = step.eligible.filter(person => !step.approved.includes(person));
  const people = who.length ? joinPeople(who, language) : language === "zh" ? "没有可批准的人" : "no eligible approver";
  if (language === "zh") return `“${step.name}”需 ${step.need} 人批准，已有 ${step.have} 人（${people} 可以批准）`;
  return `“${step.name}” needs ${step.need} of ${step.eligible.length} approvals, ${step.have} given (${people} can approve)`;
};
const sentenceOf = (state: Omit<GateState, "sentence">, templateName: string): Words => {
  if (state.status === "satisfied") return { zh: `“${templateName}”的每一步都已批准。`, en: `Every step of “${templateName}” is approved.` };
  if (state.waived) return {
    zh: `“${templateName}”由 ${state.waived.grantedBy} 签发紧急豁免放行，至 ${state.waived.expiresAt} 到期：${state.waived.reason}。已生成补交任务 ${state.waived.followUp}。`,
    en: `“${templateName}” is let through by ${state.waived.grantedBy}’s emergency exception until ${state.waived.expiresAt}: ${state.waived.reason}. Follow-up task ${state.waived.followUp} was made.`,
  };
  if (state.conflicts.length) return {
    zh: `“${templateName}”暂时不能通过，因为有未解决的冲突（${joinPeople(state.conflicts, "zh")}）。请先解决冲突。`,
    en: `“${templateName}” cannot pass while a conflict is open (${joinPeople(state.conflicts, "en")}). Resolve the conflict first.`,
  };
  const first = state.stages.find(stage => stage.some(step => !step.satisfied)) ?? [];
  const missing = first.filter(step => !step.satisfied);
  const steps = missing.map(step => sentenceOfStep(step, "en")), zhSteps = missing.map(step => sentenceOfStep(step, "zh"));
  const sent = missing.some(step => step.sentBack);
  const expired = state.expired ? { en: " An earlier exception expired; ", zh: "此前的豁免已到期；" } : { en: "", zh: "" };
  return {
    en: `${expired.en}“${templateName}” blocks this: ${steps.join(" and ")}${sent ? " (sent back; approvals start again)" : ""}. Open the project’s gate to approve, or let the named emergency member grant an exception.`,
    zh: `${expired.zh}“${templateName}”阻止了这一步：${zhSteps.join("；")}${sent ? "（已退回，需要重新批准）" : ""}。请到项目关口批准，或由模板指定的紧急负责人签发豁免。`,
  };
};

export function evaluateGate(facts: GateFacts): GateState {
  const { template, kind, project, now } = facts;
  const conflicts = [...(facts.conflicts ?? [])];
  const actions = facts.actions.filter(action => action.project === project);
  const doers = new Set(facts.doers);
  const exceptions = facts.exceptions.filter(one => one.project === project && one.kind === kind)
    .toSorted((a, b) => a.expiresAt < b.expiresAt ? -1 : a.expiresAt > b.expiresAt ? 1 : a.exception < b.exception ? -1 : 1);
  const expired = exceptions.some(one => Date.parse(one.expiresAt) <= now);
  const waivable = !template.stages.flat().some(step => step.humanOnly === true || step.by !== "approval");
  const active = waivable ? ([...exceptions].reverse().find(one => Date.parse(one.expiresAt) > now && !!template.emergency && one.grantedBy === template.emergency && conflicts.length === 0) ?? null) : null;
  const byStep = new Map<string, GateActionFact[]>();
  for (const action of actions) {
    const list = byStep.get(action.step);
    if (list) list.push(action); else byStep.set(action.step, [action]);
  }
  let priorSends = 0;
  const stages: GateStepState[][] = [];
  for (const stage of template.stages) {
    const stageSends = stage.reduce((sum, step) => sum + (byStep.get(step.id) ?? []).filter(action => action.kind === "send-back").length, 0);
    const round = 1 + priorSends + stageSends;
    priorSends += stageSends;
    const candidates = stage.map(step => {
      const forStep = byStep.get(step.id) ?? [];
      const eligible = step.approvers.filter(person => !step.separation || !doers.has(person)).toSorted();
      let approved: string[] = [];
      if (step.by === "approval") approved = forStep.filter(action => action.kind === "approve" && action.round === round).map(action => action.person);
      else if (step.by === "review") approved = (facts.reviews ?? []).filter(review => review.project === project && review.state === "approved").flatMap(review => review.approvedBy);
      else approved = (facts.decisions ?? []).filter(decision => decision.project === project && decision.concluded).flatMap(decision => decision.people);
      return { step, forStep, eligible, candidates: [...new Set(approved.filter(person => eligible.includes(person)))].toSorted() };
    });
    const match = matchSeats(
      candidates.map(one => ({ id: one.step.id, count: one.step.need, qualified: one.candidates })),
      [...new Set(candidates.flatMap(one => one.candidates))],
    );
    stages.push(candidates.map((one, index): GateStepState => {
      const people = match.seats[index]?.people ?? [];
      return {
        id: one.step.id, name: one.step.name, by: one.step.by, need: one.step.need, have: people.length,
        satisfied: people.length >= one.step.need, eligible: one.eligible, approved: people,
        sentBack: round > 1, round,
      };
    }));
  }
  const missing = stages.flat().filter(step => !step.satisfied);
  const allSatisfied = !missing.length;
  const waived: GateWaiver | null = !allSatisfied && active ? { reason: active.reason, expiresAt: active.expiresAt, grantedBy: active.grantedBy, followUp: active.followUp } : null;
  const status: GateState["status"] = allSatisfied ? "satisfied" : active ? "waived" : "blocked";
  const base = { status, kind, project, template: template.template, version: template.version, stages, missing, waived, expired, conflicts } as const;
  return { ...base, sentence: sentenceOf(base, template.template) };
}

export interface GateLook extends Pick<LookLike, "get" | "all" | "wrote"> {}
interface LookLike {
  get<C extends AnyCollection>(of: C, key: KeyOf<C>): Rec<C> | undefined;
  all<C extends AnyCollection>(of: C, scope?: "shared"): Iterable<Rec<C>>;
  wrote<C extends AnyCollection>(of: C, key: KeyOf<C>, field: FieldOf<C>, member?: string): Stamp | null;
}

export function gateDoersOf(look: GateLook, project: Key<"project">, kinds: readonly FlowGuardKind[], extraDoers: readonly string[] = []): string[] {
  const doers = new Set<string>(extraDoers), projectRow = look.get(projects, project);
  if (projectRow) {
    if (projectRow.lead) doers.add(projectRow.lead);
    if (projectRow.$.made.by?.person) doers.add(projectRow.$.made.by.person);
  }
  if (kinds.includes("task-done")) {
    const taskRows = [...look.all(tasks)], taskByKey = new Map(taskRows.map(task => [task.key, task]));
    const projectOf = (key: Key<"task">, depth = 0): Key<"project"> | null => {
      const task = taskByKey.get(key);
      if (!task || depth > 8) return null;
      return task.project ?? (task.parent ? projectOf(task.parent, depth + 1) : null);
    };
    for (const task of taskRows) {
      if (projectOf(task.key) !== project) continue;
      for (const assignee of task.assignees) if (assignee.person) doers.add(assignee.person);
      if (task.$.made.by?.person) doers.add(task.$.made.by.person);
      if (task.oldFinish?.person) doers.add(task.oldFinish.person);
    }
  }
  return [...doers].sort();
}

const cleanFolderKey = (path: string): string =>
  path.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "").replace(/\/{2,}/g, "/").normalize("NFC").toLowerCase();

const inProjectFolders = (path: string, folders: Readonly<Record<string, string>>): boolean => {
  const whole = cleanFolderKey(path), keys = new Set(Object.values(folders).map(cleanFolderKey));
  let end = whole.length;
  for (;;) {
    if (keys.has(whole.slice(0, end))) return true;
    if (end === 0) return false;
    const slash = whole.lastIndexOf("/", end - 1);
    end = slash < 0 ? 0 : slash;
  }
};

export function gateStateOf(look: GateLook, project: Key<"project">, kind: FlowGuardKind, now: number, extraDoers: readonly string[] = []): GateState | null {
  const binding = look.get(flowBindings, project);
  if (!binding) return null;
  const row = look.get(flowTemplates, templateKeyOf(binding.template, binding.version));
  if (!row || !row.guards.includes(kind)) return null;
  const taskRows = [...look.all(tasks)];
  const taskByKey = new Map(taskRows.map(task => [task.key, task]));
  const projectOf = (key: Key<"task">, depth = 0): Key<"project"> | null => {
    const task = taskByKey.get(key);
    if (!task || depth > 8) return null;
    return task.project ?? (task.parent ? projectOf(task.parent, depth + 1) : null);
  };
  const ownTasks = taskRows.filter(task => projectOf(task.key) === project);
  const projectRow = look.get(projects, project);
  const doers = new Set<string>(gateDoersOf(look, project, [kind], extraDoers));
  const actions: GateActionFact[] = [...look.all(flowActions)].filter(action => action.project === project).map(action => ({
    action: action.action, project: action.project, step: action.step, kind: action.kind, person: action.person, round: action.round, at: action.at, note: action.note ?? null,
  }));
  const exceptions: GateExceptionFact[] = [...look.all(flowExceptions)].filter(one => one.project === project && one.kind === kind).map(one => ({
    exception: one.exception, project: one.project, kind: one.kind, reason: one.reason, expiresAt: one.expiresAt, grantedBy: one.grantedBy, step: one.step ?? null, followUp: one.followUp,
  }));
  const conflicts: string[] = [];
  const fileInProject = (file: FileKey): boolean => {
    if (!projectRow) return false;
    if (projectRow.files.includes(file)) return true;
    const registered = look.get(registeredFiles, file);
    return !!registered && !registered.gone && inProjectFolders(registered.path, projectRow.folders);
  };
  if (projectRow?.$.open.length || binding.$.open.length) conflicts.push(String(project));
  for (const task of ownTasks) if (task.$.open.length) conflicts.push(task.key);
  for (const action of look.all(flowActions)) if (action.project === project && action.$.open.length) conflicts.push(action.action);
  for (const one of look.all(flowExceptions)) if (one.project === project && one.$.open.length) conflicts.push(one.exception);
  for (const rule of look.all(flowRules)) if (rule.project === project && rule.$.open.length) conflicts.push(rule.rule);
  for (const notice of look.all(flowNotices)) if (notice.project === project && notice.$.open.length) conflicts.push(notice.notice);
  const projectReviews: GateReviewFact[] = [];
  if (projectRow) for (const review of look.all(reviews)) {
    if (!review.file || !fileInProject(review.file)) continue;
    if (review.$.open.length) conflicts.push(review.review);
    const round = Math.max(1, ...review.requests.map(one => one.round), ...review.decisions.map(one => one.round));
    const latest = new Map<string, (typeof review.decisions)[number]>();
    for (const decision of review.decisions) {
      if (decision.round !== round) continue;
      const had = latest.get(decision.by);
      if (!had || had.at < decision.at || (had.at === decision.at && had.id < decision.id)) latest.set(decision.by, decision);
    }
    const values = [...latest.values()], sentBackBy = values.filter(one => one.kind === "send-back").map(one => one.by).toSorted();
    const approvedBy = sentBackBy.length ? [] : values.filter(one => one.kind === "approve").map(one => one.by).toSorted();
    const state = sentBackBy.length ? "sent-back" : approvedBy.length ? "approved" : "waiting";
    projectReviews.push({ key: review.review, project: String(project), state, approvedBy, sentBackBy, round });
  }
  const projectDecisions: GateDecisionFact[] = [];
  for (const decision of look.all(decisions)) {
    const relatedTasks = decision.related.filter((key): key is Key<"task"> => key.startsWith("task:"));
    const relatedFiles = decision.related.filter((key): key is FileKey => key.startsWith("file:"));
    const belongs = relatedTasks.some(key => projectOf(key) === project) || relatedFiles.some(file => fileInProject(file));
    const objections = Object.values(decision.objections ?? {}).filter(Boolean).length;
    if (belongs && (decision.$.open.length > 0 || objections > 0)) conflicts.push(decision.key);
    if (!belongs) continue;
    const ballots = decision.ballots ?? {};
    const voters = Object.keys(ballots).filter(person => ballots[person] != null);
    const decider = look.wrote(decisions, decision.key, "outcome")?.by?.person;
    const people = [...new Set([...voters, ...decider ? [decider] : []])].toSorted();
    projectDecisions.push({ key: decision.key, project: String(project), concluded: !!decision.outcome, people, at: decision.$.last.at ?? "" });
  }
  return evaluateGate({
    kind, project: String(project), now, doers: [...doers], actions, exceptions, reviews: projectReviews, decisions: projectDecisions, conflicts: [...new Set(conflicts)],
    template: { template: row.template, version: row.version, guards: row.guards, stages: row.stages, emergency: row.emergency ?? null },
  });
}

const asksProject = { zh: "哪个项目", en: "Which project" };
const gateProject = key("project", asksProject);
const refused = {
  "not-maintainer": { zh: "只有维护者可以编写流程模板", en: "Only a maintainer can write a flow template" },
  "not-lead": { zh: "只有项目负责人或维护者可以设置原则与绑定模板", en: "Only the project lead or a maintainer can set rules or bind a template" },
  invalid: { zh: "模板至少要有一步，步骤编号不能重复，需要的批准人数不能超过有资格的人数", en: "A template needs at least one step, unique step IDs, and a required count no larger than the approvers" },
  "no-template": { zh: "没有这个流程模板", en: "There is no such flow template" },
  "no-project": { zh: "找不到项目", en: "The project cannot be found" },
  "already-bound": { zh: "项目已绑定另一个版本；要更新请明确选择升级", en: "The project is bound to another version; choose upgrade to move it" },
  "no-step": { zh: "这个模板里没有这一步", en: "This template has no such step" },
  "not-approver": { zh: "你不在这一步的批准人名单中", en: "You are not among the approvers of this step" },
  separation: { zh: "做这件事的人不能批准这一步", en: "Whoever did it cannot approve this step" },
  "not-open": { zh: "前面的步骤还没有完成，请先完成它们", en: "Earlier steps are not done yet; finish them first" },
  "not-approval-step": { zh: "这一步由审阅或决策决定，不能直接批准", en: "This step is decided by a review or a decision; it cannot be approved directly" },
  "already-approved": { zh: "这一步已经满足", en: "This step is already satisfied" },
  "not-emergency": { zh: "只有模板指定的紧急负责人可以签发豁免", en: "Only the emergency member named in the template can grant an exception" },
  "no-reason": { zh: "签發豁免必须写明原因", en: "An exception needs a reason" },
  past: { zh: "豁免到期时间必须在将来", en: "An exception must expire in the future" },
  "not-waivable": { zh: "基础权利或只能由人批准的步骤不能豁免", en: "Basic rights and human-only approvals cannot be waived" },
  conflict: { zh: "有未解决的冲突，不能签发豁免", en: "A conflict is open, so no exception can be granted" },
  "not-trusted": { zh: "规则的通知与停用只能由规则自身记录", en: "Rule notices and switch-offs are recorded only by the rule itself" },
} as const;
const refusesFlow = <const K extends keyof typeof refused>(...codes: K[]) => Object.fromEntries(codes.map(code => [code, refused[code]])) as Pick<typeof refused, K>;

const templateInput = shape({
  template: maybe(text(80, { zh: "模板编号；新建可不写", en: "Template ID; omit for a new one" })),
  name: text(120, { zh: "名称", en: "Name" }),
  guards: list(flowGuard, 3, { zh: "守住哪些动作", en: "Which acts it guards" }),
  stages: flowStages, emergency: maybe(orNull(text(80, { zh: "紧急负责人", en: "Emergency member" }))),
});
export const saveTemplate = operation({
  id: "flow.save-template", feature: "flow.template", does: "write", agent: "never",
  name: { zh: "编写流程模板", en: "Write a flow template" },
  what: { zh: "维护者写下一个带名称、步骤和批准人数的流程模板。每次实质修改生成新版本，已绑定的项目保持原版本，新项目用新版本。", en: "A maintainer writes a flow template with named steps, approvals and separation of duties. A real change makes a new version; bound projects keep theirs and new projects take the new one." },
  input: templateInput, output: shape({ template: text(80), version: whole(1, 10_000) }),
  writes: [writes(flowTemplates, { create: true })], refuses: refusesFlow("not-maintainer", "invalid"),
  says: ({ name }, language) => language === "zh" ? `编写流程模板“${name}”` : `Write flow template "${name}"`,
});
export const bindTemplate = operation({
  id: "flow.bind-template", feature: "flow.gate", does: "write", agent: "never",
  name: { zh: "为项目绑定流程模板", en: "Bind a flow template to a project" },
  what: { zh: "把项目绑定到模板的当前版本；已绑定旧版本的项目只有明确要求升级才会换版。", en: "Binds a project to the current version of a template; a project bound to an older version moves only on an explicit upgrade." },
  input: shape({
    project: gateProject, template: text(80, { zh: "模板编号", en: "Template ID" }),
    version: maybe(whole(1, 10_000, { zh: "指定版本；不写取最新", en: "A version; latest without it" })),
    upgrade: maybe(flag({ zh: "明确升级已有绑定", en: "Explicitly upgrade the existing binding" })),
  }),
  output: shape({ project: gateProject, template: text(80), version: whole(1, 10_000) }),
  writes: [writes(flowBindings, { create: true, fields: ["template", "version"] })],
  refuses: refusesFlow("not-lead", "no-template", "no-project", "already-bound"),
  says: ({ project }, language, nameOf) => language === "zh" ? `为“${nameOf(project)}”绑定流程模板` : `Bind a flow template to "${nameOf(project)}"`,
});
const stepInput = shape({ project: gateProject, step: text(60, { zh: "步骤编号", en: "Step ID" }), note: maybe(text(400, { zh: "说明", en: "Note" })) });
export const approveStep = operation({
  id: "flow.approve", feature: "flow.gate", does: "write", agent: "never",
  name: { zh: "通过关口步骤", en: "Approve a gate step" },
  what: { zh: "有资格的人批准项目当前流程的一步。做事的人不能批准需要职责分离的步骤；退回后的批准从新一轮开始。", en: "A qualified person approves one step of the project’s flow. Whoever did the work cannot approve a separated step, and approvals start again after a send-back." },
  input: stepInput, output: shape({ action: key("flow-action") }),
  writes: [writes(flowActions, { create: true })],
  refuses: refusesFlow("no-template", "no-step", "not-approver", "separation", "not-open", "not-approval-step", "already-approved"),
  says: ({ project }, language, nameOf) => language === "zh" ? `批准“${nameOf(project)}”的关口步骤` : `Approve a gate step of "${nameOf(project)}"`,
});
export const sendBackStep = operation({
  id: "flow.send-back", feature: "flow.gate", does: "write", agent: "never",
  name: { zh: "退回关口步骤", en: "Send a gate step back" },
  what: { zh: "批准人把一步退回要求修改；这一步和之后各步的批准从新一轮重新开始。", en: "An approver sends a step back for changes; this step and later ones start a new round of approvals." },
  input: stepInput, output: shape({ action: key("flow-action") }),
  writes: [writes(flowActions, { create: true })],
  refuses: refusesFlow("no-template", "no-step", "not-approver", "separation", "not-approval-step", "not-open"),
  says: ({ project }, language, nameOf) => language === "zh" ? `退回“${nameOf(project)}”的关口步骤` : `Send a gate step of “${nameOf(project)}” back`,
});
export const grantException = operation({
  id: "flow.grant-exception", feature: "flow.exception", does: "write", agent: "never", with: [createTask],
  name: { zh: "签发紧急豁免", en: "Grant an emergency exception" },
  what: { zh: "模板指定的紧急负责人为一次受关口保护的动作签发限时豁免，必须写明原因与到期时间，并自动生成补交任务。基础权利、只能由人批准的步骤、未解决的冲突和任何 Agent 都不能豁免。", en: "The emergency member named in the template grants a one-off time-limited exception for a guarded act, with a mandatory reason and expiry, and a follow-up task is made. Basic rights, human-only approvals, open conflicts, and every agent are refused." },
  input: shape({ project: gateProject, kind: flowGuard, reason: text(400, { zh: "豁免原因", en: "Why the exception is needed" }), expiresAt: moment({ zh: "到期时刻", en: "When it expires" }), step: maybe(text(60)) }),
  output: shape({ exception: key("flow-exception"), followUp: key("task") }),
  writes: [writes(flowExceptions, { create: true })],
  refuses: refusesFlow("no-template", "not-emergency", "no-reason", "past", "not-waivable", "conflict"),
  says: ({ project, reason }, language, nameOf) => language === "zh" ? `为“${nameOf(project)}”签发限时豁免：${reason}` : `Grant a time-limited exception for "${nameOf(project)}": ${reason}`,
});
export const setRule = operation({
  id: "flow.set-rule", feature: "flow.rule", does: "write", agent: "never",
  name: { zh: "设置自动规则", en: "Set an automatic rule" },
  what: { zh: "项目负责人或维护者声明一条规则：发生这件事时发出这条通知。规则只能调用登记的动作，同一事件最多触发一次，因果链超过三步会自行停用并说明原因；到期只提醒，绝不代替批准。", en: "The project lead or a maintainer declares a rule: when this happens, post this notice. A rule can only call a registered action, fires at most once per event, switches itself off with a notice after three steps in a chain, and a deadline only reminds and never approves." },
  input: shape({
    project: maybe(gateProject), when: one(["task-created", "task-done", "subtasks-done", "notice-posted"]),
    action: one(["post"]), title: text(120, { zh: "通知标题", en: "Notice title" }), words: text(400, { zh: "通知内容", en: "Notice words" }),
    deadline: maybe(moment({ zh: "提醒时刻；只提醒，不批准", en: "When to remind; reminds only, never approves" })),
  }),
  output: shape({ rule: key("flow-rule") }),
  writes: [writes(flowRules, { create: true })],
  refuses: refusesFlow("not-lead", "no-project", "invalid"),
  says: ({ title }, language) => language === "zh" ? `设置自动规则“${title}”` : `Set automatic rule "${title}"`,
});
const noticeInput = shape({
  notice: key("flow-notice", { zh: "通知编号", en: "Notice ID" }), rule: maybe(key("flow-rule")), project: maybe(gateProject),
  why: one(["post", "deadline", "loop"]), at: moment(), text: text(400),
});
export const recordNotice = operation({
  id: "flow.record-notice", feature: "flow.rule", does: "write", agent: "may",
  name: { zh: "发出规则消息", en: "Post a rule message" },
  what: { zh: "记录一条规则发出的通知、到期提醒或停用说明；同一编号只记一次。", en: "Records a notice, deadline reminder or switch-off explanation from a rule; one ID is kept once." },
  input: noticeInput, output: shape({ notice: key("flow-notice") }), refuses: refusesFlow("not-trusted"),
  writes: [writes(flowNotices, { create: true })], says: ({ notice }, language) => language === "zh" ? `记录规则通知 ${notice}` : `Record rule notice ${notice}`,
});
export const disableRule = operation({
  id: "flow.disable-rule", feature: "flow.rule", does: "write", agent: "may",
  name: { zh: "停用自动规则", en: "Switch an automatic rule off" },
  what: { zh: "发现规则在因果链里绕圈时由系统停用它，并留下原因。", en: "Switches a rule off when it runs round in a causal chain, leaving the reason." },
  input: shape({ rule: key("flow-rule"), why: one(["loop"]), at: moment() }), output: shape({ rule: key("flow-rule") }),
  writes: [writes(flowRules, { fields: ["disabled"] })], refuses: refusesFlow("not-trusted"),
  says: ({ rule }, language) => language === "zh" ? `停用规则 ${rule}` : `Switch rule ${rule} off`,
});

export const automationDialog = dialog({
  id: "flow.automation-dialog", feature: "flow.automation", main: turnOn, name: { zh: "自动化", en: "Automation" }, icon: "zap", size: "medium",
  input: shape({ automation: maybe(automation) }),
});
export const templateDialog = dialog({
  id: "flow.template-dialog", feature: "flow.template", main: saveTemplate, name: { zh: "流程模板", en: "Flow template" }, icon: "workflow", size: "medium",
  input: shape({}),
});
export const automationsPart = settingsPart({ id: "flow.page", feature: "flow.automation", at: "agents/starting", name: { zh: "自动化与流程", en: "Automations and flows" }, icon: "zap" });

const ownRestore = (before: { readonly $: { readonly made: { readonly by?: { readonly person?: string } } } }, by: { readonly restores: boolean; readonly agent?: unknown; readonly person: string }): boolean =>
  by.restores && !by.agent && before.$.made.by?.person === by.person;

export const flowModule = contract({
  id: "flow", name: { zh: "流程与自动化", en: "Flows and automations" }, what: { zh: "带批准关口的流程模板、紧急豁免与声明式规则，以及发生某件事时自动请你的 Agent 处理。", en: "Versioned flow templates with approval gates, emergency exceptions and declarative rules, beside automations that ask your agent when something happens." },
  needs: [agentModule, taskModule, accessModule], reads: [requests, tasks, projects, reviews, decisions], collections: [flowActions, automations, flowBindings, flowExceptions, flowNotices, flowRules, runs, flowTemplates], alarms: true,
  events: [noticePosted],
  operations: {
    approveStep, bindTemplate, changeAutomation, createAutomation, deleteAutomation, disableRule, forgetRun, grantException, listAutomations, recordNotice, recordRun,
    saveTemplate, sendBackStep, setRule, turnOff, turnOn,
  },
  follows: {
    happened: { event: taskCreated, runs: "once", feature: "flow.run" },
    ruleTasks: { event: taskUpdated, runs: "once", feature: "flow.rule" },
    ruleNew: { event: taskCreated, runs: "once", feature: "flow.rule" },
    ruleNotices: { event: noticePosted, runs: "once", feature: "flow.rule" },
  },
  gives: [
    recordRule(flowActions, (change, by) => {
      if (change.is === "create") return recordAccess(!by.agent && change.set.person === by.person);
      if (change.is === "change") return recordAccess(false);
      return recordAccess(ownRestore(change.before, by));
    }),
    give(consents, { id: "flow.agreed", feature: "flow.automation", data: { of: "automation-run" } }),
    automationDialog,
    recordRule(flowBindings, (change, by) => {
      if (by.agent) return recordAccess(false);
      if (change.is === "create" || change.is === "change") {
        if (by.solo || by.maintains) return recordAccess(true);
        const at = change.other(projects, change.key);
        return recordAccess(at !== "new" && !!at && at.before.lead === by.person);
      }
      return recordAccess(ownRestore(change.before, by));
    }, [projects]),
    recordRule(flowExceptions, (change, by) => {
      if (change.is === "create") return recordAccess(!by.agent && change.set.grantedBy === by.person);
      if (change.is === "change") return recordAccess(false);
      return recordAccess(ownRestore(change.before, by));
    }),
    recordRule(flowNotices, (change, by) => {
      if (change.is === "create") {
        const rule = change.set.rule;
        if (!rule) return recordAccess(false);
        const at = change.other(flowRules, rule as Key<"flow-rule">);
        return recordAccess(at !== "new" && !!at);
      }
      if (change.is === "change") return recordAccess(false);
      return recordAccess(ownRestore(change.before, by));
    }, [flowRules]),
    automationsPart,
    recordRule(flowRules, (change, by) => {
      if (by.agent) return recordAccess(false);
      if (change.is === "create") {
        if (change.set.setBy !== by.person || change.set.disabled) return recordAccess(false);
        if (by.solo || by.maintains) return recordAccess(true);
        const project = change.set.project;
        if (typeof project !== "string") return recordAccess(false);
        const at = change.other(projects, project as Key<"project">);
        return recordAccess(at !== "new" && !!at && at.before.lead === by.person);
      }
      if (change.is === "change") return recordAccess(change.field === "disabled" && change.new != null);
      return recordAccess(ownRestore(change.before, by));
    }, [projects]),
    templateDialog,
    recordRule(flowTemplates, (change, by) => {
      if (change.is === "create") return recordAccess(by.maintains && !by.agent);
      return recordAccess(by.maintains && !by.agent && ownRestore(change.before, by));
    }),
  ],
  skill: {
    zh: "用户说“每次……就……”时，用 flow.create 拟一条自动化；要项目关口、流程模板、豁免或声明式规则时用 flow.save-template、flow.bind-template、flow.approve、flow.grant-exception、flow.set-rule，并说明只有人能在窗口里签发和批准。",
    en: "When somebody says “whenever … then …”, draft an automation with flow.create; for project gates, templates, exceptions and declarative rules use flow.save-template, flow.bind-template, flow.approve, flow.grant-exception and flow.set-rule, and say that only a person in the window may approve or grant.",
  },
});
