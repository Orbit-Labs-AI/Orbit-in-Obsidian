import { openItem } from "../../contracts/detail.ts";
import {
  automationDialog, automations, flowBindings, flowNotices, flowRules, flowTemplates, isOn, projectApprovals, ruleDialog, ruleWhens, runs, skips, startOf, templateDialog,
  type Automation, type FlowBinding, type FlowNotice, type FlowRule, type FlowTemplate, type Run,
} from "../../contracts/flow.ts";
import { projects, type Project } from "../../contracts/project.ts";
import type { Line, Lines, Stay, Words } from "../../kernel/index.ts";
import { manages } from "./forms.ts";
import { latestTemplates, stageNames, versionName } from "./gate.ts";

const SHOWN = 90;
const short = (text: string) => { const line = text.trim().replace(/\s+/g, " "); return line.length > SHOWN ? `${line.slice(0, SHOWN - 1)}…` : line; };

export function sentenceOf({ when, ask }: Pick<Automation, "when" | "ask">): Words {
  const name = startOf(when)?.name ?? { zh: when, en: when };
  return { zh: `${name.zh}：请 AlphainO “${short(ask)}”`, en: `${name.en}: ask AlphainO “${short(ask)}”` };
}
export function stateOf(one: Automation, me: string, last?: Pick<Run, "state" | "why">): Words {
  if (!isOn(one, me)) return { zh: "已关闭", en: "Off" };
  if (last?.state !== "skipped" || !last.why) return { zh: "已开启", en: "On" };
  return { zh: `已开启，上次没有执行：${skips[last.why].zh}`, en: `On, but skipped last time: ${skips[last.why].en}` };
}

export function linesOf(all: readonly Automation[], me: string, ran: readonly Run[]): readonly Line[] {
  return [
    {
      kind: "row", id: "flow.add", name: { zh: "自动化", en: "Automations" },
      what: { zh: "选择一件事和一段要求；这件事发生时，AlphainO 按要求自动处理。每条自动化可以单独修改或停用。", en: "Choose an event and write a request; AlphainO carries it out whenever that event happens. Each automation can be changed or turned off on its own." },
      control: { words: { zh: "添加", en: "Add" }, act: { opens: automationDialog, input: {}, name: { zh: "添加自动化", en: "Add an automation" } } },
    },
    ...all.map((one): Line => ({
      kind: "item", id: one.automation, name: sentenceOf(one),
      beside: stateOf(one, me, ran.filter(run => run.automation === one.automation).toSorted((a, b) => a.at < b.at ? 1 : -1)[0]),
      acts: [{ opens: automationDialog, input: { automation: one.automation }, name: { zh: "修改", en: "Change" }, icon: "pencil" }],
    })),
  ];
}

const stepsSummary = (template: FlowTemplate): Words => {
  const names = stageNames(template);
  return { zh: `第 ${template.version} 版 · ${names}`, en: `Version ${template.version} · ${names}` };
};
const ruleSummary = (rule: FlowRule): Words => {
  const name = rule.title ? `${rule.title}: ` : "";
  return { zh: `${ruleWhens[rule.when].zh}${name}${short(rule.words)}`, en: `${ruleWhens[rule.when].en}: ${name}${short(rule.words)}` };
};
const noticeSummary = (notice: FlowNotice): Words => {
  const prefix = notice.why === "deadline" ? { zh: "提醒：", en: "Reminder: " } : notice.why === "loop" ? { zh: "已停用：", en: "Switched off: " } : { zh: "", en: "" };
  return { zh: `${prefix.zh}${short(notice.text)}`, en: `${prefix.en}${short(notice.text)}` };
};

function templateLines(stay: Stay, templates: readonly FlowTemplate[], bindings: readonly FlowBinding[], rows: readonly Project[]): readonly Line[] {
  const latest = latestTemplates(templates), editing = manages(stay);
  const bound = new Map(bindings.map(one => [one.project, one]));
  const used = new Set(bindings.map(one => one.template));
  return [
    {
      kind: "row", id: "flow.templates", name: { zh: "流程模板", en: "Flow templates" },
      what: { zh: "模板列出有名称的步骤、批准人数与职责分离；已绑定的项目保持原版本，新项目用当前版本。", en: "Templates name their steps, approvals and separation of duties; bound projects keep their version and new projects take the current one." },
      ...editing && { control: { words: { zh: "新建", en: "New" }, act: { opens: templateDialog, input: {}, name: { zh: "新建流程模板", en: "New flow template" } } } },
    },
    ...latest.map((template): Line => ({
      kind: "item", id: template.template, name: { zh: template.name, en: template.name }, beside: stepsSummary(template),
      ...!used.has(template.template) && { waits: true },
      ...editing && { acts: [{ opens: templateDialog, input: { kept: template.kept }, name: { zh: "编辑模板", en: "Edit template" }, icon: "pencil" }] },
    })),
    ...rows.flatMap((row): Line[] => {
      const binding = bound.get(row.key);
      if (!binding && (!latest.length || !manages(stay, row))) return [];
      return [{
        kind: "item", id: row.key, name: { zh: row.name, en: row.name },
        beside: binding ? versionName(stay, binding) : { zh: "未绑定流程", en: "No flow yet" },
        acts: [{ by: openItem, input: { item: row.key, at: projectApprovals.id }, name: { zh: "项目审批", en: "Project approvals" }, icon: "workflow" }],
      }];
    }),
  ];
}

function ruleLines(stay: Stay, active: readonly Project[], rules: readonly FlowRule[], notices: readonly FlowNotice[]): readonly Line[] {
  return [
    {
      kind: "row", id: "flow.rules", name: { zh: "自动规则", en: "Automatic rules" },
      what: { zh: "在项目中发生指定事件时发出一条通知。每个事件只触发一次，连续触发超过三次就会停用规则。到期只提醒，不会代人批准。", en: "Post a notice once for each matching project event. A chain longer than three steps switches the rule off. A reminder never grants approval." },
      ...active.some(row => manages(stay, row)) && { control: { words: ruleDialog.name, act: { opens: ruleDialog, input: {}, name: ruleDialog.name } } },
    },
    ...rules.map((rule): Line => ({
      kind: "item", id: rule.rule, name: ruleSummary(rule),
      ...rule.project && { beside: { zh: stay.nameOf(rule.project), en: stay.nameOf(rule.project) } },
      ...(rule.disabled ? { beside: { zh: `已停用：${rule.disabled.why === "loop" ? "因果链超过三步" : rule.disabled.why}`, en: `Off: ${rule.disabled.why === "loop" ? "more than three steps in a chain" : rule.disabled.why}` } } : {}),
    })),
    ...notices.slice(-5).reverse().map((notice): Line => ({ kind: "item", id: notice.notice, name: noticeSummary(notice) })),
  ];
}

export const drawPage: Lines = (stay, show) => {
  let all: readonly Automation[] = [], ran: readonly Run[] = [], templates: readonly FlowTemplate[] = [], bindings: readonly FlowBinding[] = [], rows: readonly Project[] = [], rules: readonly FlowRule[] = [], notices: readonly FlowNotice[] = [];
  const tell = () => show([
    ...linesOf(all, stay.me, ran), ...templateLines(stay, templates, bindings, rows), ...ruleLines(stay, rows, rules, notices),
  ]);
  const stops = [
    stay.rights(tell), stay.live(projects, { where: row => !row.archived }, active => { rows = active; tell(); }),
    stay.live(automations, {}, rows => { all = rows; tell(); }), stay.live(runs, {}, rows => { ran = rows; tell(); }),
    stay.live(flowTemplates, {}, rows => { templates = rows; tell(); }), stay.live(flowBindings, {}, rows => { bindings = rows; tell(); }),
    stay.live(flowRules, {}, rows => { rules = rows; tell(); }), stay.live(flowNotices, {}, rows => { notices = rows; tell(); }),
  ];
  return () => { for (const stop of stops) stop(); };
};
