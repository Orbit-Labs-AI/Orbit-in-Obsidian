import { decisionFields, type conclude, type Decision, type TaskRead } from "../../contracts/decision.ts";
import { tasks, type Assignee, type Task, type TaskKey } from "../../contracts/task.ts";
import type { Day, Of, Stay } from "../../kernel/index.ts";
import { closed } from "../../shared/tasks.ts";
import {
  ActionRow, asWritten, dateSlip, EditableWord, fill, formatDay, h, pair, menu, PlainField, sentence, state, UnfoldingAction,
  type Child, type Keep, type Life, type Line, type State, type Words,
} from "../../ui/index.ts";
import type { People } from "./people.ts";
import { taskRead } from "./proposal.ts";

type Steps = NonNullable<Of<typeof conclude.input>["apply"]>;
type Step = "start" | "cancel";
const upper = (words: string) => words[0]!.toUpperCase() + words.slice(1);

/** What a decision does to tasks, in one sentence: "Starts 2 tasks, cancels 1". The first clause names them, the others count. */
export function effectWords({ start, cancel, give, make, rest }: Readonly<Record<Step | "give" | "make" | "rest", number>>): Words | null {
  const clauses = ([
    [start, (n, of) => `开始 ${n} 项${of}`, (n, of) => `starts ${n}${of}`], [cancel, (n, of) => `取消 ${n} 项${of}`, (n, of) => `cancels ${n}${of}`],
    [give, (n, of) => `交办 ${n} 项${of}`, (n, of) => `gives out ${n}${of}`], [make, (n, of) => `新建 ${n} 项${of}`, (n, of) => `makes ${n} new${of}`],
    [rest, (n, of) => `${of ? "" : "另有 "}${n} 项${of}可以开始`, (n, of) => `${n}${of || " more"} can begin`],
  ] as const satisfies readonly (readonly [number, (n: number, of: string) => string, (n: number, of: string) => string])[]).filter(([n]) => n > 0);
  return clauses.length ? [clauses.map(([n, zh], at) => zh(n, at ? "" : "任务")).join("，"), upper(clauses.map(([n, , en], at) => en(n, at ? "" : n === 1 ? " task" : " tasks")).join(", "))] : null;
}

export function effects(stay: Stay, life: Life, people: People, current: () => Decision | undefined, keep: Keep) {
  const team = stay.workspace.kind === "team", open = state<readonly Task[]>([]), typed = state("");
  const read = new Map<TaskKey, TaskRead>();
  const steps = state<ReadonlyMap<TaskKey, Step>>(new Map()), given = state<ReadonlyMap<TaskKey, readonly Assignee[]>>(new Map()), made = state<readonly string[]>([]);
  const waits = (task: Task, row: Decision) => task.prerequisites.includes(row.key);
  life.effect(() => {
    const row = current();
    return row && stay.live(tasks, { where: task => !task.$.private && !task.archived && !closed(task) && (waits(task, row) || row.related.includes(task.key) || task.related.includes(row.key)) }, rows => { open.value = rows; });
  });
  const change = <T>(all: { value: ReadonlyMap<TaskKey, T>; peek(): ReadonlyMap<TaskKey, T> }, task: Task, to: T | undefined) => {
    const key = task.key;
    if (!steps.peek().has(key) && !given.peek().has(key)) read.set(key, taskRead(task));
    const next = new Map(all.peek());
    if (to === undefined) next.delete(key); else next.set(key, to);
    all.value = next;
  };
  const input = (): Steps | undefined => {
    const keys = [...new Set([...steps.peek().keys(), ...given.peek().keys()])], of = (step: Step) => keys.filter(key => steps.peek().get(key) === step), start = of("start"), cancel = of("cancel"), create = made.peek();
    const assign = keys.flatMap(task => { const add = given.peek().get(task); return add?.length && !cancel.includes(task) ? [{ task, add }] : []; });
    return start.length + cancel.length + assign.length + create.length ? { start, cancel, assign, create, checks: keys.flatMap(key => read.get(key) ?? []) } : undefined;
  };
  const says = (row: Decision): Words | null => {
    void [steps.value, given.value, made.value];
    const { start = [], cancel = [], assign = [], create = [] } = input() ?? {}, touched = [...start, ...cancel];
    return effectWords({ start: start.length, cancel: cancel.length, give: assign.length, make: create.length, rest: open.value.filter(task => waits(task, row) && !touched.includes(task.key)).length });
  };
  const word = (task: Task, row: Decision): Words => {
    const step = steps.value.get(task.key), assigned = given.value.get(task.key), does: Words = step === "start" ? ["开始", "starts"] : step === "cancel" ? ["取消", "is canceled"] : waits(task, row) ? ["可以开始", "can begin"] : ["不变", "stays as it is"];
    if (!assigned?.length || step === "cancel") return does;
    const names = assigned.map(one => people.name(one.person, stay, one.to === "agent" ? one.agent : null));
    return fill(["{does}，交给{who}", "{does}, given to {who}"], { does, who: [names.map(n => n.zh).join("、"), names.map(n => n.en).join(", ")] });
  };
  const lines = (task: Task): readonly Line[] => {
    const step = steps.value.get(task.key), assigned = given.value.get(task.key) ?? [], to = (id: Step | undefined, label: Words): Line => ({ id: id ?? "keep", section: "change", label, checked: step === id, onPress: () => { change(steps, task, id); } });
    return [
      to(undefined, ["不改动", "Leave it as it is"]), to("start", ["开始", "Start it"]), to("cancel", ["取消", "Cancel it"]),
      ...team && step !== "cancel" ? people.known(stay).map((one): Line => {
        const { zh, en } = people.name(one, stay), has = (a: Assignee) => a.to === "person" && a.person === one, checked = assigned.some(has);
        return { id: `give:${one}`, section: "share", label: [`交给${zh}`, `Give it to ${en}`], checked, onPress: () => { change(given, task, checked ? assigned.filter(a => !has(a)) : [...assigned, { to: "person", person: one }]); } };
      }) : [],
      ...step !== "cancel" && assigned.length ? [{ id: "unassign", section: "share" as const, label: ["不再交办", "Do not give it out"] as Words, onPress: () => { change(given, task, undefined); } }] : [],
    ];
  };
  const slip = (row: Decision): Child => [
    ...open.value.map(task => sentence(["{task}：{step}。", "{task}: {step}."], { task: asWritten(task.title), step: h(EditableWord, { key: task.key, name: asWritten(task.title), value: word(task, row), change: { turn: menu(lines(task)) as never } }) })),
    ...made.value.map((title, at) => h(ActionRow, { key: `made:${at}`, label: asWritten(title), end: h(UnfoldingAction, { label: ["移除", "Remove"], icon: "x", onPress: () => { made.value = made.peek().filter((_, other) => other !== at); } }) },
      sentence(["新建：{title}", "New: {title}"], { title: asWritten(title) }))),
    h(PlainField, { key: "new", kind: "words", place: "slip", label: ["新的后续任务，按回车添加", "New follow-up task, Enter to add"], value: typed, keep, clears: true, onCommit: (title: string) => { if (title.trim()) made.value = [...made.peek(), title.trim()]; } }),
  ];
  return {
    input,
    refresh() {
      const available = new Map(open.peek().map(row => [row.key, row]));
      for (const key of new Set([...steps.peek().keys(), ...given.peek().keys()])) {
        const task = available.get(key);
        if (task) read.set(key, taskRead(task));
        else {
          const next = new Map(steps.peek()), assigned = new Map(given.peek());
          next.delete(key); assigned.delete(key);
          steps.value = next; given.value = assigned;
        }
      }
    },
    fill({ start = [], cancel = [], assign = [], create = [] }: Steps = {}, checks: readonly TaskRead[] = []) {
      read.clear();
      for (const entry of checks) read.set(entry.task, entry);
      const next = new Map<TaskKey, Step>(), assignments = new Map<TaskKey, readonly Assignee[]>();
      for (const key of start) next.set(key, "start");
      for (const key of cancel) next.set(key, "cancel");
      for (const { task, add } of assign) assignments.set(task, [...assignments.get(task) ?? [], ...add]);
      steps.value = next;
      given.value = assignments;
      made.value = create;
    },
    /** The person has chosen that something happens to a task. */
    get changes() { void [steps.value, given.value, made.value, open.value]; return input() !== undefined; },
    /** One sentence says before the press what comes with it, and each of its words can be changed there. */
    draw(row: Decision, again: State<string> | null, by?: Words): Child {
      const value = says(row), day = again?.value, looks: Words = day ? [`${formatDay(day as Day, "zh")}复盘`, `look again on ${formatDay(day as Day, "en")}`] : ["不设复盘日期", "no day to look again"];
      const what = value && h(EditableWord, { name: ["后续任务", "What follows"], value, change: { slip: () => slip(row) } });
      const word = again && h(EditableWord, { name: pair(decisionFields.again), value: what ? looks : [looks[0], upper(looks[1])], change: { slip: (close: () => void) => dateSlip({ label: pair(decisionFields.again), value: day ?? "", onCommit: to => { again.value = to; close(); }, onClose: reason => { if (reason !== "done") close(); } }) } });
      if (by && what && word) return sentence(["{who}拟好，{what}，{again}。", "{what}; {again}; prepared by {who}."], { who: by, what, again: word });
      if (by && what) return sentence(["{who}拟好，{what}。", "{what}; prepared by {who}."], { who: by, what });
      if (by && word) return sentence(["{who}拟好，{again}。", "{again}; prepared by {who}."], { who: by, again: word });
      if (by) return sentence(["{who}拟好。", "Prepared by {who}."], { who: by });
      return what && word ? sentence(["{what}，{again}。", "{what}; {again}."], { what, again: word }) : what ? sentence(["{what}。", "{what}."], { what }) : word && sentence(["{again}。", "{again}."], { again: word });
    },
    clear() { this.fill(); },
  };
}
