import { faults as faultLabels, type Explained, type Fault } from "../../../contracts/graph.ts";
import type { TaskKey } from "../../../contracts/task.ts";
import type { Name } from "../../../kernel/index.ts";
import type { Tie } from "../../../shared/graph/map.ts";
import type { Issue } from "../../../shared/graph/read.ts";
import { closed } from "../../../shared/tasks.ts";
import {
  ActionRow, Button, component, counted, fill, h, ItemLink, PropertyList, s, sentence, StateMark, Time,
  type Child, type Property, type Ties, type Words,
} from "../../../ui/index.ts";
import { explain } from "../answers.ts";
import { faultOf, goneTitles, sayIssue } from "../says.ts";
import type { Read } from "../seat.ts";
import { holds, untied } from "../ties.ts";

export interface NamedRef {
  readonly key: string;
  readonly title: string;
}

export interface GoalRef extends NamedRef {
  readonly due: string | null;
}

export interface WaitRef extends NamedRef {
  readonly through: NamedRef | null;
}

export interface FaultNote {
  readonly fault: Fault;
  readonly text: Words;
  readonly first: boolean;
}

export interface TaskDescription {
  readonly key: TaskKey;
  readonly title: string;
  readonly step: Explained["steps"];
  readonly ready: boolean;
  readonly until: string | null;
  readonly chain: Explained["chain"];
  readonly isParent: boolean;
  readonly parts: { readonly done: number; readonly all: number };
  readonly parent: (NamedRef & { readonly due: string | null }) | null;
  readonly ownDue: string | null;
  readonly waits: readonly WaitRef[];
  readonly roots: readonly NamedRef[];
  readonly dependents: readonly NamedRef[];
  readonly partDependents: readonly NamedRef[];
  readonly frees: readonly NamedRef[];
  readonly affects: number;
  readonly goals: readonly GoalRef[];
  readonly faults: readonly FaultNote[];
}

const BOARD_BAR_ISSUES = new Set<Issue["code"]>(["duplicate", "missingParent"]);

const WORDS = {
  summary: ["说明", "Explanation"],
  actions: ["任务操作", "Task actions"],
  step: ["第 {n} 步", "Step {n}"],
  stepsRange: ["第 {from}–{to} 步", "Steps {from}–{to}"],
  now: ["现在可以开始", "Can be done now"],
  until: ["需等到 {day}", "Waits until {day}"],
  deciding: ["决定完成时间", "Decides when the goal finishes"],
  position: ["位置", "Step"],
  belongs: ["属于", "Belongs to"],
  parentDue: ["父任务截止 {day}", "Parent due {day}"],
  waits: ["在等", "Waits for"],
  through: ["随“{parent}”等待", "via “{parent}”"],
  roots: ["源头", "Begins at"],
  holdsUp: ["影响", "Holds up"],
  holdsUpLine: ["直接等它 {direct}，完成后可开始 {frees}，最终影响 {affects}", "{direct} waiting directly, {frees} free at once, {affects} affected in the end"],
  direct: ["直接等它", "Waiting directly"],
  partDirect: ["等它子任务的", "Waiting for its subtasks"],
  frees: ["完成后立刻可开始", "Free at once"],
  goals: ["通向终点", "Leads to"],
  goalDiffers: ["终点 {goal}，父任务 {parent}", "Goal {goal}, parent {parent}"],
  contradictions: ["矛盾", "Contradictions"],
  open: ["打开任务", "Open task"],
  openParts: ["进入子任务", "Open subtasks"],
  waitFor: ["等待…", "Wait for…"],
  cutBlocks: ["不再等“{from}”", "Stop waiting for “{from}”"],
  cutParent: ["移出“{from}”", "Move out of “{from}”"],
  cutRelated: ["取消关联", "Unlink"],
  cutDoneBlocks: ["移除前置关系", "Remove prerequisite"],
  cutDoneParent: ["移出父任务", "Move out of parent"],
  cutDoneRelated: ["取消相关关联", "Remove related link"],
} as const satisfies Record<string, Words>;

const pair = (name: Name): Words => [name.zh, name.en];

function collectSubtree(read: Read, root: TaskKey): { readonly subtree: Set<string>; readonly hasChild: Uint8Array } {
  const { tasks, index, parents } = read.graph.relations;
  const n = tasks.length;
  const hasChild = new Uint8Array(n);
  const rootIdx = index.get(root);
  if (rootIdx === undefined) return { subtree: new Set([root]), hasChild };
  const children: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i += 1) {
    const p = parents[i]!;
    if (p >= 0) {
      children[p]!.push(i);
      hasChild[p] = 1;
    }
  }
  const subtree = new Set<string>([root]);
  const queue = [rootIdx];
  for (let head = 0; head < queue.length; head += 1) {
    for (const c of children[queue[head]!]!) {
      subtree.add(tasks[c]!.id);
      queue.push(c);
    }
  }
  return { subtree, hasChild };
}

export function describeTask(read: Read, task: TaskKey): TaskDescription | null {
  const row = read.rows.get(task);
  const info = read.graph.task(task);
  const explained = explain(read, task);
  if (!row || !info || !explained) return null;

  const { tasks, index } = read.graph.relations;
  const selfIdx = index.get(task);
  let partsDone = 0, partsAll = 0;
  let isParent = false;
  const { subtree, hasChild } = collectSubtree(read, task);
  if (selfIdx !== undefined) {
    for (const id of subtree) {
      if (id === task) continue;
      const idx = index.get(id);
      if (idx === undefined) continue;
      const t = tasks[idx]!;
      if (!hasChild[idx] && t.state !== "dropped") {
        partsAll += 1;
        if (t.state === "done") partsDone += 1;
      }
      const r = read.rows.get(id as TaskKey);
      if (r && !r.archived && !closed(r)) isParent = true;
    }
  }

  const parentRow = row.parent ? read.rows.get(row.parent) : undefined;
  const parent = parentRow ? { key: parentRow.key, title: parentRow.title, due: parentRow.due } : null;

  const directKeys = new Set(explained.dependents.map(d => d.key));
  const partDepMap = new Map<string, NamedRef>();
  if (isParent) {
    for (const member of subtree) {
      if (member === task) continue;
      for (const depKey of read.dependents.get(member as TaskKey) ?? []) {
        if (subtree.has(depKey) || directKeys.has(depKey) || partDepMap.has(depKey)) continue;
        const depRow = read.rows.get(depKey);
        if (!depRow || depRow.archived || closed(depRow)) continue;
        partDepMap.set(depKey, { key: depRow.key, title: depRow.title });
      }
    }
  }
  const partDependents = [...partDepMap.values()];

  const goals: GoalRef[] = explained.goals.map(g => ({
    key: g.key,
    title: g.title,
    due: read.rows.get(g.key as TaskKey)?.due ?? null,
  }));

  const gone = goneTitles(read);
  const faults: FaultNote[] = [];
  for (const issue of info.issues) {
    if (BOARD_BAR_ISSUES.has(issue.code)) continue;
    const mapped = faultOf(issue, read, gone);
    if (!mapped) continue;
    const text = pair(sayIssue(issue, read, gone));
    faults.push({ fault: mapped, text, first: faults.length === 0 });
  }

  return {
    key: task,
    title: row.title,
    step: explained.steps,
    ready: explained.ready,
    until: explained.until,
    chain: explained.chain,
    isParent,
    parts: { done: partsDone, all: partsAll },
    parent,
    ownDue: row.due,
    waits: explained.waits,
    roots: explained.roots,
    dependents: explained.dependents,
    partDependents,
    frees: explained.frees,
    affects: explained.affects,
    goals,
    faults,
  };
}

const linkKindOf = (key: string): "task" | "decision" | "note" =>
  key.startsWith("decision:") ? "decision" : key.startsWith("note:") ? "note" : "task";

export const TaskExplanation = component({
  id: "graph-task-explanation",
  name: ["任务前因后果说明", "Task cause explanation"],
  purpose: ["说明选中任务在等什么、源头在哪里、影响哪些任务、通向哪个终点，以及如何处理矛盾。", "Explains what the chosen task waits for, where it begins, what it holds up, which goal it leads to, and how to settle contradictions."],
  props: {
    id: s.text(),
    read: s.own<Read>(),
    currentGoal: s.optional(s.text()),
    canOpenParts: s.flag(),
    onOpen: s.act<[key: string, beside: boolean]>(),
    onInto: s.act<[key: string]>(),
    onCut: s.act<[tie: Tie, says: Name, event: Event]>(),
    mayCut: s.own<(tie: Tie) => boolean>(),
    ties: s.optional(s.own<Ties>()),
  },
  words: WORDS,
  role: "group",
  keys: [],
  states: { rest: ["说明", "Explaining"] },
}, () => ({ id, read, currentGoal, canOpenParts, onOpen, onInto, onCut, mayCut, ties }) => {
  const desc = describeTask(read, id as TaskKey);
  if (!desc) return null;

  const linkOf = (ref: NamedRef) => {
    const row = read.rows.get(ref.key as TaskKey);
    const sign = row ? h(StateMark, { state: row.status, words: "none" }) : undefined;
    return h(ItemLink, {
      key: ref.key,
      title: ref.title,
      to: linkKindOf(ref.key),
      ...sign && { sign },
      onOpen: beside => onOpen(ref.key, beside),
    });
  };

  const properties: Property[] = [];

  const statusParts: Child[] = [];
  if (desc.step) {
    statusParts.push(sentence(desc.step.from === desc.step.to
      ? fill(WORDS.step, { n: desc.step.from })
      : fill(WORDS.stepsRange, { from: desc.step.from, to: desc.step.to }), {}));
  }
  if (desc.ready) statusParts.push(sentence(WORDS.now, {}));
  else if (desc.until) statusParts.push(sentence(WORDS.until, { day: h(Time, { at: desc.until, as: "due" }) }));
  if (desc.chain) statusParts.push(sentence(WORDS.deciding, {}));
  if (statusParts.length) {
    properties.push({ id: "position", name: WORDS.position, draw: statusParts });
  }

  if (desc.parent) {
    const parts: Child[] = [linkOf(desc.parent)];
    if (desc.parent.due && desc.parent.due !== desc.ownDue) {
      parts.push(sentence(WORDS.parentDue, { day: h(Time, { at: desc.parent.due, as: "due" }) }));
    }
    properties.push({ id: "belongs", name: WORDS.belongs, draw: parts });
  }

  if (desc.waits.length) {
    const items: Child[] = desc.waits.map(wait => {
      const link = linkOf(wait);
      if (!wait.through) return link;
      return sentence(["{item}（{via}）", "{item} ({via})"], {
        item: link,
        via: fill(WORDS.through, { parent: wait.through.title }),
      });
    });
    properties.push({ id: "waits", name: WORDS.waits, draw: items });
  }

  const directWaitKeys = new Set(desc.waits.map(w => w.key));
  const distinctRoots = desc.roots.filter(r => r.key !== desc.key && !(desc.waits.length === 1 && directWaitKeys.has(r.key)));
  if (distinctRoots.length) {
    properties.push({ id: "roots", name: WORDS.roots, draw: distinctRoots.map(linkOf) });
  }

  if (desc.dependents.length > 0 || desc.frees.length > 0 || desc.affects > 0) {
    properties.push({
      id: "holds-up",
      name: WORDS.holdsUp,
      draw: fill(WORDS.holdsUpLine, {
        direct: counted(desc.dependents.length, "项", "task", "tasks"),
        frees: counted(desc.frees.length, "项", "task", "tasks"),
        affects: counted(desc.affects, "项", "task", "tasks"),
      }),
    });
  }

  if (desc.dependents.length) {
    properties.push({ id: "direct", name: WORDS.direct, draw: desc.dependents.map(linkOf) });
  }

  if (desc.partDependents.length) {
    properties.push({ id: "part-direct", name: WORDS.partDirect, draw: desc.partDependents.map(linkOf) });
  }

  if (desc.frees.length) {
    properties.push({ id: "frees", name: WORDS.frees, draw: desc.frees.map(linkOf) });
  }

  if (desc.goals.length) {
    const goalCells: Child[] = desc.goals.map(g => {
      const link = linkOf(g);
      if (!g.due) return link;
      if (desc.parent?.due && desc.parent.due !== g.due && g.key !== desc.parent.key) {
        return sentence(["{goal} · {dates}", "{goal} · {dates}"], {
          goal: link,
          dates: sentence(WORDS.goalDiffers, {
            goal: h(Time, { at: g.due, as: "due" }),
            parent: h(Time, { at: desc.parent.due, as: "due" }),
          }),
        });
      }
      return sentence(["{goal} · {day}", "{goal} · {day}"], {
        goal: link,
        day: h(Time, { at: g.due, as: "due" }),
      });
    });
    properties.push({ id: "goals", name: WORDS.goals, draw: goalCells });
  }

  if (desc.faults.length) {
    const faultCells: Child[] = desc.faults.map((entry, idx) => {
      const cut = entry.fault.cut;
      const line = entry.first
        ? h(StateMark, { state: "failed", label: entry.text })
        : sentence(entry.text, {}, "side");
      if (!cut || !holds(cut, read) || !mayCut(cut)) return line;
      const fromTitle = read.title(cut.from) ?? cut.from;
      const label = cut.kind === "blocks"
        ? fill(WORDS.cutBlocks, { from: fromTitle })
        : cut.kind === "parent"
          ? fill(WORDS.cutParent, { from: fromTitle })
          : WORDS.cutRelated;
      const says: Name = cut.kind === "blocks"
        ? { zh: WORDS.cutDoneBlocks[0], en: WORDS.cutDoneBlocks[1] }
        : cut.kind === "parent"
          ? { zh: WORDS.cutDoneParent[0], en: WORDS.cutDoneParent[1] }
          : { zh: WORDS.cutDoneRelated[0], en: WORDS.cutDoneRelated[1] };
      return h(ActionRow, { key: `fault-${idx}`, label: pair(faultLabels[entry.fault.is]) }, [
        line,
        h(Button, {
          key: "cut",
          icon: "x",
          tone: "quiet",
          label,
          onPress: ({ event }) => onCut(cut, says, event),
        }),
      ]);
    });
    properties.push({ id: "faults", name: WORDS.contradictions, draw: faultCells });
  }

  const actions: Child[] = [
    h(Button, { key: "open", icon: "external-link", label: WORDS.open, onPress: ({ event }) => onOpen(desc.key, Boolean((event as MouseEvent).metaKey || (event as MouseEvent).ctrlKey)) }),
  ];
  if (canOpenParts && desc.isParent && desc.key !== currentGoal) {
    actions.push(h(Button, { key: "into", icon: "arrow-right", label: WORDS.openParts, onPress: () => onInto(desc.key) }));
  }
  if (ties) {
    actions.push(h(Button, { key: "wait", icon: "link", label: WORDS.waitFor, onPress: ties.choose(desc.key) }));
  }

  return [
    properties.length > 0 && h(PropertyList, { key: "props", label: WORDS.summary, properties }),
    h(ActionRow, { key: "actions", label: WORDS.actions }, actions),
  ];
});

export function cutAction(tie: Tie, read: Read, may: (what: ReturnType<typeof untied>) => boolean) {
  return untied(tie, read, may);
}
