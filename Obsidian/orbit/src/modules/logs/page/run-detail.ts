import { reasons, type Why } from "../../../contracts/agent.ts";
import { openNote } from "../../../contracts/detail.ts";
import { getRun, type RunChangedRef, type RunKey, type RunOutcome, type RunReadRef } from "../../../contracts/logs.ts";
import type { Key, Of } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, Disclosure, fill, h, list, LoadingState, pair, sentence, state, type Child, type State, type ToolbarAction, type Words,
} from "../../../ui/index.ts";
import { why, type Here } from "./here.ts";
import { Opened } from "./parts.ts";

type Run = Of<typeof getRun.output>;

const words = {
  run: ["Agent 运行", "Agent run"], undo: ["撤销", "Undo"], answer: ["查看回答", "See the answer"],
  wrote: ["它写了什么", "What it wrote"], wroteNothing: ["它没有修改任何内容。", "It changed nothing."],
  read: ["它读了什么", "What it read"], readOne: ["读了 1 处", "Read 1 source"], readMany: ["读了 {n} 处", "Read {n} sources"], private: ["仅自己可见", "Private"],
  took: ["，用时 {span}", " after {span}"], model: ["，模型是 {model}", " with {model}"],
  cost: ["，约 {dollars} 美元", ", about ${dollars}"], little: ["，不到 0.01 美元", ", less than $0.01"], uncounted: ["，费用没有计全", ", and not all of its cost was counted"],
} as const satisfies Record<string, Words>;
const said: Readonly<Record<RunOutcome, Words>> = {
  running: ["{who} 正在处理，{time} 开始。", "{who} has been working on it since {time}."],
  answered: ["{who} 已完成{took}{model}{cost}。", "{who} finished{took}{model}{cost}."],
  stopped: ["{who} 已停止{took}{model}{cost}。", "{who} stopped{took}{model}{cost}."],
  failed: ["{who} 没有完成{took}{model}{cost}。", "{who} did not finish{took}{model}{cost}."],
};
const nothing: Words = ["", ""];

function span(ms: number): Words {
  const all = Math.max(1, Math.round(ms / 1000)), hours = Math.floor(all / 3600), minutes = Math.floor(all / 60) % 60, seconds = all % 60;
  if (hours) return [`${hours} 小时 ${minutes} 分`, `${hours} h ${minutes} min`];
  return minutes ? [`${minutes} 分 ${seconds} 秒`, `${minutes} min ${seconds} s`] : [`${seconds} 秒`, `${seconds} s`];
}
function costOf({ usage }: Run): Words {
  if (!usage) return nothing;
  if (!usage.counted || usage.costMicros === null) return words.uncounted;
  return usage.costMicros < 10_000 ? words.little : fill(words.cost, { dollars: (usage.costMicros / 1_000_000).toFixed(2) });
}

/** One run of an agent: the question, one sentence of facts, what it wrote, and folded what it read. */
export function runDetail(here: Here, run: State<RunKey | null>, onClose: () => void): () => Child {
  const { stay, surface, tried, attempt, undoing, open, who, named } = here, found = state<Run | null>(null), failed = state<Words | null>(null);
  surface.life.effect(() => {
    const key = run.value;
    found.value = null;
    failed.value = null;
    if (key) return stay.answer(getRun, { run: key }, next => { found.value = next; }, error => { failed.value = why(error); });
  });
  const facts = (one: Run): Words => fill(said[one.outcome], {
    who: who(one), time: new Intl.DateTimeFormat(here.zh() ? "zh-CN" : "en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(one.started)),
    took: one.durationMs === null ? nothing : fill(words.took, { span: span(one.durationMs) }), model: one.model ? fill(words.model, { model: one.model }) : nothing, cost: costOf(one),
  });
  const reason = ({ why }: Run) => why && Object.hasOwn(reasons, why) ? pair(reasons[why as Why]) : null;
  const wroteId = (one: RunChangedRef) => one.act, wroteName = (one: RunChangedRef) => one.title, wroteAfter = (one: RunChangedRef) => named(one.op);
  const wroteActions = (one: RunChangedRef): readonly ToolbarAction[] => [{ id: "undo", icon: "undo-2", label: words.undo, onPress: undoing(one.act, asWritten(one.title), () => {}) }];
  const wroteOpen = (one: RunChangedRef) => one.item && tried(() => open(one.item!));
  const readId = (one: RunReadRef) => one.at, readName = (one: RunReadRef) => one.title || one.at, readAfter = (one: RunReadRef) => one.private ? words.private : null;
  const readOpen = ({ at }: RunReadRef) => tried(() => {
    const [file, block] = at.split("#^");
    return at.startsWith("file:") ? stay.call(openNote, { file: file as Key<"file">, ...block && { block } }) : open(at as Key);
  });

  return () => {
    const one = found.value, because = one && reason(one);
    return h(Opened, { title: one?.question || words.run[here.zh() ? 0 : 1], onClose },
      failed.value ? h(AlertBar, { tone: "crit", text: failed.value }) : !one ? h(LoadingState, { shape: "detail", count: 3 }) : [
        sentence(facts(one), {}),
        because && h(AlertBar, { key: "why", tone: "warn", text: because }),
        one.changed.length === 0 ? sentence(words.wroteNothing, {}, "side") : list<RunChangedRef>({
          label: words.wrote, place: "logs.wrote", rows: one.changed, id: wroteId, name: wroteName, after: wroteAfter, actions: wroteActions, onOpen: wroteOpen, facts: [], empty: null,
        }),
        one.answer !== null && h(ActionRow, { key: "answer", label: words.answer }, h(Button, { label: words.answer, onPress: attempt(() => open(one.answer!)) })),
        one.read.length > 0 && h(Disclosure, { key: "read", label: words.read, place: "logs.read", folds: [{
          id: "read", says: one.read.length === 1 ? words.readOne : fill(words.readMany, { n: one.read.length }),
          draw: () => list<RunReadRef>({ label: words.read, place: "logs.read-list", rows: one.read, id: readId, name: readName, after: readAfter, onOpen: readOpen, facts: [], empty: null }),
        }] }),
      ]);
  };
}
