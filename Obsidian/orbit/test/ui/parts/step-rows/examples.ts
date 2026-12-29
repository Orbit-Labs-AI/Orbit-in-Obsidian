import { createElement } from "preact";
import type { StepRow } from "../../../../src/shared/graph/map.ts";
import { readGraph, type GraphTask } from "../../../../src/shared/graph/read.ts";
import { wayOf } from "../../../../src/shared/graph/way.ts";
import type { Beside, Ties } from "../../../../src/ui/causes.ts";
import { state, type Example } from "../../../../src/ui/component.ts";
import { EmptyState } from "../../../../src/ui/parts/empty-state/empty-state.ts";
import { menu } from "../../../../src/ui/parts/menu/menu.ts";
import { StateMark } from "../../../../src/ui/parts/state-mark/state-mark.ts";
import { stepRows } from "../../../../src/ui/parts/step-rows/step-rows.ts";
import type { Words } from "../../../../src/ui/words.ts";
import { ugly, uglyEntries, type Task } from "../../gallery/ugly.ts";

const data = ugly();
const statusMap: Readonly<Record<Task["status"], GraphTask["state"]>> = {
  backlog: "open",
  todo: "open",
  "in-progress": "running",
  "in-review": "running",
  done: "done",
  canceled: "dropped",
};
const graphTasks: readonly GraphTask[] = data.tasks.map(t => ({
  id: t.id,
  state: statusMap[t.status],
  ...(t.parent ? { parent: t.parent } : {}),
  ...(t.blockedBy ? { prerequisites: t.blockedBy } : {}),
  ...(t.status === "backlog" ? { planned: false } : {}),
  ...(t.status === "in-review" ? { accept: true } : {}),
  ...(t.owner ? { assignees: [t.owner] } : {}),
  ...(t.due ? { due: t.due } : {}),
}));
const read = readGraph(graphTasks, { today: data.today });
const byId = new Map(data.tasks.map(t => [t.id, t]));
const besideOf = (id: string): Beside => {
  const found = byId.get(id);
  return found
    ? { name: found.title, sign: createElement(StateMark, { state: found.status, words: "none" }), onOpen: () => {} }
    : { name: id };
};

const wayRows = wayOf(read, null);
const diamondRows = wayOf(read, "U-093");

const manyTasks: readonly Task[] = [
  byId.get("U-006")!,
  ...Array.from({ length: 23 }, (_, idx): Task => ({
    id: `M-${String(idx + 1).padStart(2, "0")}`,
    title: idx === 0
      ? "校对并汇总崇明东滩 2026 年秋季水鸟环志与样线观测原始记录（含中英文拉丁学名核对）"
      : `第 ${idx + 1} 项并行整理与复核任务 / Parallel check item ${idx + 1}`,
    status: idx % 3 === 0 ? "in-progress" : "todo",
    due: "2027-01-12",
    owner: "yining",
  })),
  byId.get("U-008")!,
];
const manySteps: readonly StepRow[] = [
  { step: 1, tasks: ["U-006"], side: "before", meets: false },
  { step: 2, tasks: manyTasks.slice(1, 24).map(t => t.id), side: "here", meets: false },
  { step: 3, tasks: ["U-008"], side: "after", meets: false },
];

const links = state<readonly { readonly from: string; readonly to: string }[]>([
  { from: "U-090", to: "U-091" },
  { from: "U-090", to: "U-092" },
  { from: "U-091", to: "U-093" },
  { from: "U-092", to: "U-093" },
]);
const tiesChosen = state<string | null>("U-093");
const standInTies: Ties = {
  kinds: [{ kind: "blocks", label: ["先完成它", "Finish this first"], icon: "arrow-right" }],
  may: () => true,
  mayRemove: tie => links.value.some(edge => edge.from === tie.from && edge.to === tie.to) ? true : ["没有这条前置关系", "No such prerequisite"],
  choose: to => menu(() => ["U-090", "U-091", "U-092", "U-006"]
    .filter(id => id !== to)
    .map(id => {
      const already = links.value.some(edge => edge.from === id && edge.to === to);
      const title = byId.get(id)?.title ?? id;
      return {
        id: `wait-${id}`,
        label: [title, title] as Words,
        blocked: already ? ["已经在等它", "Already waiting for it"] : undefined,
        onPress: () => {
          links.value = [...links.peek(), { from: id, to }];
        },
      };
    }), { label: ["选择前置任务", "Choose prerequisite"] }),
  draw: async tie => {
    links.value = [...links.peek(), { from: tie.from, to: tie.to }];
    return true;
  },
  remove: async tie => {
    links.value = links.peek().filter(edge => !(edge.from === tie.from && edge.to === tie.to));
    return true;
  },
};

const wayChosen = state<string | null>("U-006");
const diamondChosen = state<string | null>("U-093");
const manyChosen = state<string | null>(null);
const narrowChosen = state<string | null>("U-007");
const emptyChosen = state<string | null>(null);
const box = (wide: string, draw: ReturnType<typeof stepRows>) => createElement("div", { class: "orbit", style: { inlineSize: wide, maxInlineSize: "100%" } }, draw);

export const examples: readonly Example[] = [
  {
    name: ["完整因果链：九步与并行父任务", "Full way: nine steps with a parallel parent"],
    shows: ["way"],
    draw: () => stepRows<Task>({
      ...uglyEntries("step-rows-way"),
      steps: wayRows,
      other: besideOf,
      chosen: wayChosen,
    }),
  },
  {
    name: ["菱形汇合：两项都要先完成", "Diamond join: both have to be finished first"],
    shows: ["diamond"],
    draw: () => stepRows<Task>({
      ...uglyEntries("step-rows-diamond"),
      steps: diamondRows,
      other: besideOf,
      chosen: diamondChosen,
    }),
  },
  {
    name: ["超过四项并行任务时折叠为“还有 19 项”", "More than four siblings behind “19 more”"],
    shows: ["many"],
    draw: () => stepRows<Task>({
      ...uglyEntries("step-rows-many", manyTasks),
      steps: manySteps,
      other: besideOf,
      chosen: manyChosen,
    }),
  },
  {
    name: ["编辑前置：等待与不再等待", "Editing causes: Wait for and No longer wait"],
    shows: ["ties"],
    draw: () => stepRows<Task>({
      ...uglyEntries("step-rows-ties"),
      steps: diamondRows,
      other: besideOf,
      chosen: tiesChosen,
      ties: standInTies,
    }),
  },
  {
    name: ["360 像素窄栏下的完整换行", "Full wrapping inside a 360 px pane"],
    shows: ["narrow"],
    draw: () => box("360px", stepRows<Task>({
      ...uglyEntries("step-rows-narrow"),
      steps: wayRows.slice(0, 3),
      other: besideOf,
      chosen: narrowChosen,
    })),
  },
  {
    name: ["循环没有步骤行并说明原因", "A loop has no step rows and explains why"],
    shows: ["empty"],
    draw: () => stepRows<Task>({
      ...uglyEntries("step-rows-empty", []),
      steps: [],
      other: besideOf,
      chosen: emptyChosen,
      empty: createElement(EmptyState, {
        reason: ["这些任务互相等待形成了循环，无法排成步骤。", "These tasks wait for each other in a loop, so they have no step rows."],
        detail: ["去掉其中一条前置关系后，步骤顺序就会恢复。", "Remove one prerequisite in the loop to restore the steps."],
        icon: "circle-alert",
        density: "inline",
      }),
    }),
  },
];
