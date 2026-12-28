import { state, together, type Ground, type Live, type State } from "./component.ts";
import type { Host } from "./host.ts";
import type { Life } from "./life.ts";

/** Whether an action shows its name now; "taken" means that another one does instead. */
export type Turn = "mine" | "taken" | null;
type By = "pointer" | "focus";
type Reached = { readonly by: Map<By, State<Turn>>; now: State<Turn> | null };
const all = new WeakMap<Host, Reached>();

/**
 * One name at a time in the whole program, so no two can lie in the same place: that of the action which pointer or keyboard
 * reached last. When it is left, the other one that is still held shows its name again.
 */
export function naming({ ground, life }: { readonly ground: Ground; readonly life: Life }) {
  const turn = state<Turn>(null);
  let reached = all.get(ground.host);
  if (!reached) all.set(ground.host, reached = { by: new Map(), now: null });
  const { by } = reached;
  const settle = () => {
    const next = [...by.values()].at(-1) ?? null, before = reached.now;
    if (next === before) return;
    reached.now = next;
    together(() => { if (before) before.value = next ? "taken" : null; if (next) next.value = "mine"; });
  };
  const come = (how: By) => { by.delete(how); by.set(how, turn); settle(); };
  const go = (how: By) => { if (by.get(how) === turn) by.delete(how); settle(); };
  life.own(() => { go("pointer"); go("focus"); });
  return {
    turn: turn as Live<Turn>,
    reach: {
      onPointerEnter: () => come("pointer"),
      onPointerLeave: () => go("pointer"),
      onFocusIn: (event: FocusEvent) => { if ((event.target as Element).matches(":focus-visible")) come("focus"); },
      onFocusOut: () => go("focus"),
    },
  };
}
