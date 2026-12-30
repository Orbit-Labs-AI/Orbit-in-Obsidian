import { getState, stateBuckets, stateChanged, type StateEntry } from "../../../contracts/logs.ts";
import type { Name, Of } from "../../../kernel/index.ts";
import {
  AlertBar, Button, derived, EmptyState, fill, h, list, LoadingState, Page, pair, state, Time, type Child, type Fact, type ToolbarAction, type Words,
} from "../../../ui/index.ts";
import { why, type Here } from "./here.ts";
import type { Head } from "./index.ts";

const words = {
  label: ["当前状态", "Current state"], since: ["从何时起", "Since"], step: ["可以做什么", "What to do"],
  calm: ["没有什么停着", "Nothing stands still"], unsure: ["能读到的都没有停着", "Nothing that can be read stands still"],
  missing: ["有些状态现在读不到，所以这里不完整。{why}", "Some of it can't be read now, so this is not complete. {why}"],
  again: ["重试", "Try again"],
} as const satisfies Record<string, Words>;
const groups = (Object.entries(stateBuckets) as [StateEntry["bucket"], Name][]).map(([id, name]) => ({ id, name: pair(name) }));
const id = (one: StateEntry) => one.id, group = (one: StateEntry) => one.bucket, title = (one: StateEntry) => pair(one.title), more = (one: StateEntry) => pair(one.reason);

export function stateView(here: Here, head: () => Head, shown: () => boolean): () => Child {
  const { stay, surface, problem, take } = here, turn = state(0), again = () => { problem.value = null; turn.value++; };
  stay.on(stateChanged, () => { if (shown()) turn.value++; });
  surface.life.on(surface.ground.win.peek(), "focus", () => { if (shown()) turn.value++; });
  const now = surface.answer<Of<typeof getState.output>>(getState, () => { void turn.value; return shown() ? {} : null; });
  const first = derived(() => now.value.value?.items.find(one => one.action)?.id);
  const facts: readonly Fact<StateEntry>[] = [
    { id: "since", name: words.since, width: 104, end: true, draw: one => one.since && h(Time, { at: one.since }) },
    { id: "step", name: words.step, width: 128, draw: one => one.action && one.bucket === "blocked" && h(Button, { label: pair(one.action.label), tone: one.id === first.value ? "main" : "quiet", onPress: take(one.action) }) },
  ];
  const actions = (one: StateEntry): readonly ToolbarAction[] => one.action && one.bucket !== "blocked" ? [{ id: "step", icon: "arrow-right", label: pair(one.action.label), onPress: take(one.action) }] : [];
  const name = (one: StateEntry) => title(one)[here.zh() ? 0 : 1];

  return () => {
    const answer = now.value.value, failed = now.error.value, missing = answer?.missing ?? [];
    return h(Page, {
      ...head(),
      news: [
        problem.value && h(AlertBar, { key: "problem", tone: "crit", text: problem.value, onDismiss: () => { problem.value = null; } }),
        !!failed && h(AlertBar, { key: "failed", tone: "crit", text: why(failed), exits: [{ label: words.again, onPress: again }] }),
        missing.length > 0 && h(AlertBar, { key: "missing", tone: "warn", text: fill(words.missing, { why: missing.map(one => one.why).join(" ") }), exits: [{ label: words.again, onPress: again }] }),
      ],
    }, !answer ? !failed && h(LoadingState, { shape: "rows", count: 3 })
      : answer.items.length === 0 ? h(EmptyState, { reason: missing.length ? words.unsure : words.calm, icon: "circle-check" })
      : list<StateEntry>({ label: words.label, place: "logs.state", rows: answer.items, id, name, title, more, group, groups, facts, actions, empty: null }));
  };
}
