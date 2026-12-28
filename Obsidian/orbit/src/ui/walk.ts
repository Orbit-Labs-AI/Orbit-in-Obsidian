import { createRef, type RefObject } from "preact";
import { state, type Ground, type Live, type State } from "./component.ts";
import { claimKeys, composing, tabbable } from "./layers.ts";
import type { End, Life } from "./life.ts";
import type { Long } from "./long.ts";

type Step = { readonly id: string; readonly parent: string | null; readonly open: boolean | null };
export type Walk = {
  /** The row that Tab leads to. */
  readonly current: State<string | null>;
  /** Two places that nobody sees, before and after the rows: Tab comes in and goes out through them, past all rows but the current one. */
  readonly before: RefObject<HTMLElement | null>;
  readonly after: RefObject<HTMLElement | null>;
  /** Index of the row that Tab leads to; -1 without rows. */
  here(): number;
  inside(): boolean;
  to(index: number): void;
  onKeyDown(event: KeyboardEvent): void;
  onFocusIn(event: FocusEvent): void;
  /** A row that is taken away loses the focus as well; only the moment after it tells this from somebody leaving. */
  onFocusOut(event: FocusEvent): void;
  onGuard(event: FocusEvent): void;
  /** Belongs into `drawn`. */
  settle(): void;
};

/** One row has the focus. Arrows go through the rows, Tab through what stands in this row and then out of the list. */
export function walk({ ground, life }: { readonly ground: Ground; readonly life: Life }, rows: Pick<Long, "index" | "go" | "page" | "element" | "settle">, steps: Live<readonly Step[]>, does: {
  fold(id: string, open: boolean): void;
  enter(id: string, event: KeyboardEvent): void;
  /** Takes keys before the walk does; true when it has used one. */
  key?(event: KeyboardEvent, id: string): boolean;
  /** Upwards from the first row. */
  up?(): void;
}): Walk {
  const current = state<string | null>(null), before = createRef<HTMLElement>(), after = createRef<HTMLElement>();
  let wanted = false, inside = false, leaving = false, lastIndex = 0;
  /** Obsidian has a use of its own for Enter with the command key everywhere, so while the focus is on a row it is claimed: it opens the row beside what is there. */
  let claim: End | null = null;
  const opened = (event: KeyboardEvent) => {
    const row = ground.win.peek().document.activeElement as HTMLElement | null, id = row?.dataset.id;
    if (event.key !== "Enter" || !event.metaKey && !event.ctrlKey || composing(event) || id === undefined || rows.element(id) !== row) return false;
    does.enter(id, event);
    return true;
  };
  const here = () => { const list = steps.value, at = current.value === null ? -1 : rows.index(current.value); return at >= 0 ? at : Math.min(lastIndex, list.length - 1); };
  const to = (index: number) => {
    const list = steps.peek(), step = list[Math.max(0, Math.min(index, list.length - 1))];
    if (!step) return;
    wanted = true;
    current.value = step.id;
    rows.go(rows.index(step.id));
    take();
  };
  /** Gives the focus to the row that is wanted, now or, when it is not drawn yet, after the next drawing. */
  const take = () => {
    const row = rows.element(current.peek() ?? "");
    if (row) { wanted = false; row.focus({ preventScroll: true }); }
  };
  const leave = (through: RefObject<HTMLElement | null>) => { leaving = true; through.current?.focus({ preventScroll: true }); leaving = false; };
  return {
    current, before, after, here, inside: () => inside, to,
    onKeyDown(event) {
      const target = event.target as HTMLElement, row = target.closest<HTMLElement>("[data-id]"), id = row?.dataset.id;
      if (!row || id === undefined || rows.element(id) !== row || composing(event)) return;
      if (event.key === "Tab") {
        if (event.shiftKey ? target === row : target === (tabbable(row).at(-1) ?? row)) leave(event.shiftKey ? before : after);
        return;
      }
      if (target !== row || event.defaultPrevented) return;
      if (does.key?.(event, id)) return event.preventDefault();
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const list = steps.peek(), index = rows.index(id), step = list[index]!;
      switch (event.key) {
        case "ArrowDown": to(index + 1); break;
        case "ArrowUp": if (index === 0 && does.up) does.up(); else to(index - 1); break;
        case "PageDown": to(rows.page(index, 1)); break;
        case "PageUp": to(rows.page(index, -1)); break;
        case "Home": to(0); break;
        case "End": to(list.length - 1); break;
        case "ArrowRight": if (step.open === false) does.fold(id, true); else if (step.open) to(index + 1); break;
        case "ArrowLeft": if (step.open) does.fold(id, false); else if (step.parent !== null) to(rows.index(step.parent)); break;
        case "Enter": does.enter(id, event); break;
        default: return;
      }
      event.preventDefault();
    },
    onFocusIn(event) {
      inside = true;
      claim ??= claimKeys(ground, life, opened);
      const id = (event.target as Element).closest<HTMLElement>("[data-id]")?.dataset.id;
      if (id !== undefined && rows.index(id) >= 0) current.value = id;
    },
    onFocusOut(event) {
      const left = event.target as Element, list = event.currentTarget as Element;
      void Promise.resolve().then(() => { if (left.isConnected && !list.contains(list.ownerDocument.activeElement)) { inside = false; claim?.(); claim = null; } });
    },
    onGuard() { if (!leaving) to(here()); },
    settle() {
      rows.settle();
      const list = steps.peek(), index = current.peek() === null ? -1 : rows.index(current.peek()!);
      if (index >= 0) lastIndex = index; else if (current.peek() !== null && list.length) current.value = list[Math.min(lastIndex, list.length - 1)]!.id;
      const { activeElement, body } = ground.win.peek().document;
      if (wanted || inside && (activeElement === null || activeElement === body)) take();
    },
  };
}
