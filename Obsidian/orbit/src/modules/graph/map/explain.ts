import { faults as faultLabels, type Explained, type Fault } from "../../../contracts/graph.ts";
import type { TaskKey } from "../../../contracts/task.ts";
import type { Name } from "../../../kernel/index.ts";
import type { Tie } from "../../../shared/graph/map.ts";
import type { Issue } from "../../../shared/graph/read.ts";
import { closed } from "../../../shared/tasks.ts";
import {
  ActionRow, Button, component, Disclosure, fill, h, ItemLink, s, sentence, StateMark, Time,
  type Child, type Ties, type Words,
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
  actions: ["任务操作", "Task actions"],
  step: ["第 {n} 步", "Step {n}"],
  stepsRange: ["第 {from}–{to} 步", "Steps {from}–{to}"],
  now: ["现在可以开始", "Can be done now"],
  until: ["需等到 {day}", "Waits until {day}"],
  deciding: ["它决定终点的完成时间。", "Decides when the goal finishes."],
  belongs: ["属于 {parent}", "Belongs to {parent}"],
  parentDue: ["属于 {parent}（父任务截止 {day}）", "Belongs to {parent} (parent due {day})"],
  waits: ["在等", "Waits for"],
  through: ["随“{parent}”等待", "via “{parent}”"],
  roots: ["源头", "Begins at"],
  waitsForIt: ["等它的", "Waits for it"],
  partDirect: ["等它子任务的", "Waits for its subtasks"],
  goals: ["通向终点", "Leads to"],
  goalDiffers: ["终点 {goal}，父任务 {parent}", "Goal {goal}, parent {parent}"],
  moreDetails: ["步骤、影响与去向", "Step, impact and goal"],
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

export function impactWords(direct: number, frees: number, affects: number): Words | null {
  const zh: string[] = [];
  const en: string[] = [];
  if (direct > 0) {
    zh.push(`${direct} 项直接等它`);
    en.push(`${direct} waiting directly`);
  }
  if (frees > 0) {
    zh.push(frees === direct && direct === 1 ? "完成后立刻可开始" : `完成后立刻可开始 ${frees} 项`);
    en.push(frees === direct && direct === 1 ? "free at once" : `${frees} free at once`);
  }
  if (affects > direct) {
    zh.push(`最终影响 ${affects} 项`);
    en.push(`${affects} affected in the end`);
  }
  if (!zh.length) return null;
  return [`${zh.join("，")}。`, `${en.join(", ")}.`];
}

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
  purpose: ["用简洁的话说明选中任务的矛盾、在等什么、等它的任务、是否决定终点，以及折叠的步骤与去向。", "Explains in words the chosen task's contradictions, waits, dependents, deciding role, and folded step and goal details."],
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

  const parts: Child[] = [];

  if (desc.faults.length) {
    for (let idx = 0; idx < desc.faults.length; idx += 1) {
      const entry = desc.faults[idx]!;
      const cut = entry.fault.cut;
      const line = entry.first
        ? h(StateMark, { key: `fault-mark-${idx}`, state: "failed", label: entry.text })
        : sentence(entry.text, {}, "side");
      if (cut && holds(cut, read) && mayCut(cut)) {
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
        parts.push(h(ActionRow, { key: `fault-${idx}`, label: pair(faultLabels[entry.fault.is]) }, [
          line,
          h(Button, {
            key: "cut",
            icon: "x",
            tone: "quiet",
            label,
            onPress: ({ event }) => onCut(cut, says, event),
          }),
        ]));
      } else {
        parts.push(line);
      }
    }
  }

  if (desc.waits.length || (!desc.ready && desc.until)) {
    parts.push(sentence(WORDS.waits, {}, "side"));
    for (const wait of desc.waits) {
      const link = linkOf(wait);
      parts.push(wait.through
        ? sentence(["{item}（{via}）", "{item} ({via})"], {
            item: link,
            via: fill(WORDS.through, { parent: wait.through.title }),
          })
        : sentence(["{item}", "{item}"], { item: link }));
    }
    if (!desc.ready && desc.until) {
      parts.push(sentence(WORDS.until, { day: h(Time, { at: desc.until, as: "due" }) }, "side"));
    }
  }

  if (desc.dependents.length) {
    parts.push(sentence(WORDS.waitsForIt, {}, "side"));
    for (const dep of desc.dependents) {
      parts.push(sentence(["{item}", "{item}"], { item: linkOf(dep) }));
    }
  }

  if (desc.partDependents.length) {
    parts.push(sentence(WORDS.partDirect, {}, "side"));
    for (const dep of desc.partDependents) {
      parts.push(sentence(["{item}", "{item}"], { item: linkOf(dep) }));
    }
  }

  if (desc.chain) {
    parts.push(sentence(WORDS.deciding, {}, "side"));
  }

  const actions: Child[] = [
    h(Button, {
      key: "open",
      icon: "external-link",
      label: WORDS.open,
      onPress: ({ event }) => onOpen(desc.key, Boolean((event as MouseEvent).metaKey || (event as MouseEvent).ctrlKey)),
    }),
  ];
  if (canOpenParts && desc.isParent && desc.key !== currentGoal) {
    actions.push(h(Button, { key: "into", icon: "arrow-right", label: WORDS.openParts, onPress: () => onInto(desc.key) }));
  }
  if (ties) {
    actions.push(h(Button, { key: "wait", icon: "link", label: WORDS.waitFor, onPress: ties.choose(desc.key) }));
  }
  parts.push(h(ActionRow, { key: "actions", label: WORDS.actions }, actions));

  const folded: Child[] = [];
  const stepLabel: Words | undefined = desc.step
    ? (desc.step.from === desc.step.to
        ? fill(WORDS.step, { n: desc.step.from })
        : fill(WORDS.stepsRange, { from: desc.step.from, to: desc.step.to }))
    : undefined;
  if (stepLabel && desc.ready) {
    folded.push(sentence(["{step}，{now}。", "{step}, {now}."], { step: stepLabel, now: WORDS.now }, "side"));
  } else if (stepLabel) {
    folded.push(sentence(stepLabel, {}, "side"));
  } else if (desc.ready) {
    folded.push(sentence(WORDS.now, {}, "side"));
  }

  const counts = impactWords(desc.dependents.length, desc.frees.length, desc.affects);
  if (counts) folded.push(sentence(counts, {}, "side"));

  const directWaitKeys = new Set(desc.waits.map(w => w.key));
  const distinctRoots = desc.roots.filter(r => r.key !== desc.key && !(desc.waits.length === 1 && directWaitKeys.has(r.key)));
  if (distinctRoots.length) {
    folded.push(sentence(WORDS.roots, {}, "side"));
    for (const root of distinctRoots) {
      folded.push(sentence(["{item}", "{item}"], { item: linkOf(root) }));
    }
  }

  if (desc.parent) {
    if (desc.parent.due && desc.parent.due !== desc.ownDue) {
      folded.push(sentence(WORDS.parentDue, {
        parent: linkOf(desc.parent),
        day: h(Time, { at: desc.parent.due, as: "due" }),
      }, "side"));
    } else {
      folded.push(sentence(WORDS.belongs, { parent: linkOf(desc.parent) }, "side"));
    }
  }

  if (desc.goals.length) {
    folded.push(sentence(WORDS.goals, {}, "side"));
    for (const g of desc.goals) {
      const link = linkOf(g);
      if (!g.due) {
        folded.push(sentence(["{item}", "{item}"], { item: link }));
      } else if (desc.parent?.due && desc.parent.due !== g.due && g.key !== desc.parent.key) {
        folded.push(sentence(["{goal} · {dates}", "{goal} · {dates}"], {
          goal: link,
          dates: sentence(WORDS.goalDiffers, {
            goal: h(Time, { at: g.due, as: "due" }),
            parent: h(Time, { at: desc.parent.due, as: "due" }),
          }),
        }));
      } else {
        folded.push(sentence(["{goal} · {day}", "{goal} · {day}"], {
          goal: link,
          day: h(Time, { at: g.due, as: "due" }),
        }));
      }
    }
  }

  if (folded.length) {
    parts.push(h(Disclosure, {
      key: "details",
      label: WORDS.moreDetails,
      place: "graph/explain/details",
      folds: [{ id: "details", says: stepLabel ?? WORDS.moreDetails, draw: () => folded }],
    }));
  }

  return parts;
});

export function cutAction(tie: Tie, read: Read, may: (what: ReturnType<typeof untied>) => boolean) {
  return untied(tie, read, may);
}
