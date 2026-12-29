import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { asWritten } from "../../../../src/ui/words.ts";
import { Picker, type PickerOption } from "../../../../src/ui/parts/picker/picker.ts";

export const teamPeople: readonly PickerOption[] = [
  { id: "me", label: ["沈以宁", "Shen Yining"], group: ["成员", "Members"], person: { name: "沈以宁", kind: "me" }, keywords: ["shenyining", "syn"] },
  { id: "linche", label: ["林澈", "Lin Che"], group: ["成员", "Members"], person: { name: "林澈", kind: "person" }, keywords: ["linche", "lc"] },
  { id: "zhou", label: ["周牧远", "Zhou Muyuan"], group: ["成员", "Members"], person: { name: "周牧远", kind: "person", away: ["本周休假", "Away this week"] }, keywords: ["zhoumuyuan", "zmy"] },
  { id: "marta", label: ["Marta Okafor", "Marta Okafor"], group: ["成员", "Members"], person: { name: "Marta Okafor", kind: "person" }, keywords: ["marta"] },
  { id: "alpha", label: ["AlphainO", "AlphainO"], group: ["Agent", "Agents"], person: { name: "AlphainO", kind: "agent", model: "Sonnet", status: "ready" }, thinkingLevels: [{ id: "low", label: ["快", "Quick"] }, { id: "med", label: ["平衡", "Balanced"] }, { id: "high", label: ["深入", "Deep"] }] },
  { id: "lin-bot", label: ["检索助手", "Researcher"], group: ["Agent", "Agents"], person: { name: "检索助手", kind: "agent", behalf: "林澈", status: "ready" } },
  { id: "offline-bot", label: ["校对助手", "Proofreader"], group: ["Agent", "Agents"], person: { name: "校对助手", kind: "agent", unresolved: true, status: "off" } },
];

const tagOptions: readonly PickerOption[] = [
  { id: "birds", label: ["候鸟手册", "Bird guide"], icon: "tag" },
  { id: "sync", label: ["同步", "Sync"], icon: "tag" },
  { id: "design", label: ["界面", "Interface"], icon: "tag" },
  { id: "release", label: ["发布", "Release"], icon: "tag" },
];

const taskOptions: readonly PickerOption[] = [
  { id: "t-104", label: ["整理 2026 春季观测记录", "Organize spring 2026 sightings"], state: "in-progress", note: ["候鸟手册 · T-104", "Bird guide · T-104"] },
  { id: "t-107", label: ["向保护区申请航拍底图", "Request aerial base map"], state: "todo", note: ["候鸟手册 · T-107", "Bird guide · T-107"] },
  { id: "t-109", label: ["校对目录页码", "Proofread table of contents"], state: "waiting", refused: ["关联这项前置会形成循环。", "Linking this prerequisite would create a loop."] },
];

const assignee = state("zhou");
const thinking = state("med");
const tags = state<readonly string[]>(["birds", "design"]);
const authors = state<readonly string[]>(["me", "linche", "marta", "alpha"]);
const prereq = state("t-104");
const soloPick = state("me");
const lockedPick = state("linche");
const badPick = state("");
const inlineQuery = state("");
const inlinePicked = state("");

export const examples: readonly Example[] = [
  {
    name: ["选择负责人与 Agent", "People and agents"],
    shows: ["single"],
    press: true,
    draw: () => createElement(Picker, {
      label: ["负责人", "Assignee"],
      kind: "people",
      workspace: "team",
      options: teamPeople,
      value: assignee,
      thinking,
      searchable: true,
      clearable: true,
      recentKey: "demo-assignee",
    }),
  },
  {
    name: ["多选标签与新建", "Multi-select with create"],
    shows: ["multi"],
    draw: () => createElement(Picker, {
      label: ["标签", "Tags"],
      kind: "tags",
      multiple: true,
      options: tagOptions,
      selected: tags,
      searchable: true,
      onCreate: q => ({ id: q.toLowerCase().replace(/\s+/g, "-"), label: asWritten(q), icon: "tag" }),
    }),
  },
  {
    name: ["含不可选原因", "With refused candidate"],
    shows: ["refused"],
    press: true,
    draw: () => createElement(Picker, {
      label: ["前置任务", "Prerequisite task"],
      kind: "tasks",
      options: taskOptions,
      value: prereq,
      searchable: true,
    }),
  },
  {
    name: ["个人空间无同事", "Personal workspace"],
    shows: ["personal"],
    draw: () => createElement(Picker, {
      label: ["执行者", "Runner"],
      kind: "people",
      workspace: "personal",
      options: teamPeople,
      value: soloPick,
      note: ["个人空间只列出自己和自己的 Agent。", "Personal workspaces list only you and your own agents."],
    }),
  },
  {
    name: ["已锁定", "Locked"],
    shows: ["locked"],
    draw: () => createElement(Picker, {
      label: ["默认验收人", "Default acceptor"],
      kind: "people",
      workspace: "team",
      options: teamPeople,
      value: lockedPick,
      scope: "team",
      locked: ["由项目负责人策略固定，不能在此更改。", "Fixed by project lead policy; cannot be changed here."],
    }),
  },
  {
    name: ["未选择有误", "Invalid selection"],
    shows: ["wrong"],
    draw: () => createElement(Picker, {
      label: ["所属项目", "Project"],
      options: tagOptions,
      value: badPick,
      problem: badPick.value ? undefined : ["请先选择一个所属项目。", "Choose a project before saving."],
    }),
  },
  {
    name: ["属性里的作者", "Authors in the properties"],
    shows: ["cell"],
    draw: () => createElement(Picker, { label: ["作者", "Authors"], kind: "people", workspace: "team", options: teamPeople, multiple: true, selected: authors, place: "cell" }),
  },
  {
    name: ["标题栏里的作者", "Authors in a title bar"],
    shows: ["bar"],
    draw: () => createElement(Picker, { label: ["作者", "Authors"], kind: "people", workspace: "team", options: teamPeople, multiple: true, selected: authors, place: "bar" }),
  },
  {
    name: ["行内 @ 补全", "Inline @ completion"],
    shows: ["inline"],
    draw: () => createElement(Picker, {
      label: ["提及建议", "Mention suggestions"],
      kind: "people",
      workspace: "team",
      options: teamPeople,
      value: inlinePicked,
      inline: true,
      inlineQuery,
    }),
  },
];
