import { createElement } from "preact";
import type { From } from "./press.ts";
import { derived, state, type Child, type Ground, type Live, type State } from "./component.ts";
import type { Entries, Row } from "./entries.ts";
import { foldingAt } from "./folds.ts";
import type { Host } from "./host.ts";
import { openLayer } from "./layers.ts";
import type { Life } from "./life.ts";
import { long, type Long } from "./long.ts";
import { outline, pathOf, type Line } from "./outline.ts";
import { Toolbar, type ToolbarAction } from "./parts/toolbar/toolbar.ts";
import { UnfoldingAction } from "./parts/unfolding-action/unfolding-action.ts";
import { toast } from "./parts/toast/toast.ts";
import { arrowSpot } from "./rowkeys.ts";
import { rowDrag } from "./rowdrag.ts";
import { steady } from "./steady.ts";
import { walk, type Walk } from "./walk.ts";
import { asWritten, fill } from "./words.ts";

export const CONTROL = 'button, a, input, select, textarea, [role="button"], [role="link"], [contenteditable="true"]';
export type RowStay = { current: string | null; top: string | null; focused: boolean };
type Given = Entries<Row> & { readonly chosen?: State<ReadonlySet<string>> | undefined };

export type Rowset = {
  readonly ground: Ground;
  readonly life: Life;
  readonly lines: Live<readonly Line<Row>[]>;
  readonly rows: Long;
  readonly steps: Walk;
  /** Whether anything can be collapsed, so that a place for the sign is needed. */
  readonly foldable: Live<boolean>;
  /** The row whose actions are open. */
  readonly asked: Live<string | null>;
  /** Headings and wholes of the first row in sight, while they are out of sight themselves. */
  readonly path: Live<Readonly<Record<string, Line<Row>>>>;
  /** How many rows have come above what one reads. */
  readonly news: State<number>;
  fold(line: Line<Row>): void;
  pick(line: Line<Row>, range: boolean): void;
  actions(line: Line<Row>): void;
  heading(line: Line<Row>): Child;
  readonly on: { onClick(event: MouseEvent): void; onContextMenu(event: MouseEvent): void; onAuxClick(event: MouseEvent): void; onKeyDown(event: KeyboardEvent): void; onFocusIn(event: FocusEvent): void; onFocusOut(event: FocusEvent): void };
  /** The indices of the rows to draw, and which of them lie outside of the span. */
  drawn(): { readonly index: number; readonly away: number | null }[];
  /** Belongs into `drawn`. */
  notice(): Child;
  settle(): void;
};

/** What List and Table have in common: the outline with what is collapsed, the row with the focus, choosing, the actions of a row, and where one is. */
export function rowset({ life, ground, host, props }: { readonly life: Life; readonly ground: Ground; readonly host: Host; readonly props: Live<Given> }, { guess, lid, parts, key, up, stay }: {
  readonly guess: Live<number>;
  readonly lid: () => number;
  /** Parts of a row that look like it but are not it, such as the sign to collapse. */
  readonly parts: string;
  readonly key?: (event: KeyboardEvent, line: Line<Row>) => boolean;
  readonly up?: () => void;
  readonly stay?: RowStay;
}): Rowset {
  const { folds, set } = foldingAt(host, () => props.value.place), asked = state<string | null>(null), news = state(0);
  const shape = steady(() => { const { rows, id, parent, shut, group, groups, done } = props.value; return { rows, id, parent, shut, group, groups, done }; });
  let before = new Map<string, Line<Row>>();
  const lines = derived(() => { const list = outline(shape.value, folds.value, before); before = new Map(list.map(line => [line.id, line])); return list; });
  const rows = long({ life, ground }, derived(() => lines.value.map(line => line.id)), { guess, lid });
  const lineOf = (id: string) => lines.peek()[rows.index(id)];
  const turn = (line: Line<Row>) => { if (line.open !== null) set(line.id, !line.open); };
  const enter = (id: string, beside: boolean) => { const line = lineOf(id); if (!line) return; if (line.row === null || line.open !== null && props.peek().shut?.(line.row) === "press") turn(line); else props.peek().onOpen?.(line.row, beside); };

  let from: string | null = null;
  const pick = (line: Line<Row>, range: boolean) => {
    const { chosen } = props.peek(), list = lines.peek(), start = range && from !== null ? rows.index(from) : -1, end = rows.index(line.id);
    if (!chosen || line.row === null) return;
    const next = new Set(chosen.peek());
    if (start >= 0) for (const one of list.slice(Math.min(start, end), Math.max(start, end) + 1)) { if (one.row !== null) next.add(one.id); }
    else { if (!next.delete(line.id)) next.add(line.id); from = line.id; }
    chosen.value = next;
  };
  const steps = walk({ ground, life }, rows, lines, {
    fold: set, ...up ? { up } : {},
    enter: (id, event) => enter(id, event.metaKey || event.ctrlKey),
    key(event, id) {
      const { chosen } = props.peek(), line = lineOf(id);
      if (!line) return false;
      if (key?.(event, line)) return true;
      if (event.key === "F10" && event.shiftKey && choices(line, props.peek()).length) {
        actions(line);
        return true;
      }
      const { moves, parent } = props.peek();
      if (moves && line.row !== null && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
        if (event.key === "m" && !event.altKey && moves.onMenu) {
          moves.onMenu(line.row, event);
          return true;
        }
        if (event.altKey && /^Arrow(Up|Down|Left|Right)$/.test(event.key)) {
          if (event.key !== "ArrowRight" && moves.beginOrder?.()) return true;
          const to = arrowSpot(lines.peek(), rows.index(id), event.key, !!parent);
          if ("refused" in to) toast(ground, { key: id, text: to.refused, tone: "warn" });
          else {
            const verdict = moves.means(line.row, to);
            if ("refused" in verdict) toast(ground, { key: id, text: verdict.refused, tone: "warn" });
            else {
              if (to.at === "onto") set(to.id, true);
              void Promise.resolve(moves.onMove(line.row, to, event)).catch(ground.report);
            }
          }
          return true;
        }
      }
      if (event.key === " ") { if (chosen && line.row !== null) pick(line, false); else if (line.row === null) turn(line); return true; }
      if (chosen && event.shiftKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        from ??= id;
        steps.to(rows.index(id) + (event.key === "ArrowDown" ? 1 : -1));
        const next = lineOf(steps.current.peek()!);
        if (next) pick(next, true);
        return true;
      }
      if (chosen && event.key === "a" && (event.metaKey || event.ctrlKey)) { chosen.value = new Set(lines.peek().filter(one => one.row !== null).map(one => one.id)); return true; }
      return false;
    },
  });
  if (stay?.current != null) steps.current.value = stay.current;
  life.own(() => {
    if (!stay) return;
    stay.current = steps.current.peek();
    stay.top = rows.under.peek() ? (lines.peek()[rows.first.peek()]?.id ?? null) : null;
    stay.focused = steps.inside();
  });
  const choices = (line: Line<Row>, { onAdd, actions, menu }: Given): readonly ToolbarAction[] => {
    const { group, row } = line;
    if (!group) return row === null ? [] : (menu ?? actions)?.(row) ?? [];
    const add: ToolbarAction[] = onAdd && group.adds !== false ? [{
      id: "add", icon: "plus", label: fill(["在“{name}”中新建", "Add to {name}"], { name: group.name }), onPress: () => onAdd(group.id),
    }] : [];
    return [...group.actions ?? [], ...add];
  };
  let dismiss: (() => void) | undefined;
  const actions = (line: Line<Row>) => {
    const row = rows.element(line.id), all = choices(line, props.peek());
    if (!row || !all.length || asked.peek() === line.id) return;
    const id = line.id, one = life.child();
    asked.value = id;
    const layer = openLayer(ground, one, {
      kind: "popover", anchor: line.group ? row : row.querySelector("button.orbit-unfolding-action") ?? row, align: "end", onClose: () => { dismiss = undefined; asked.value = null; one.end(); },
      draw: layer => {
        const current = lines.value.find(item => item.id === id);
        const list = current ? choices(current, props.value) : [];
        if (!current || !list.length) { layer.close(); return null; }
        return createElement(Toolbar, {
          label: current.group?.name ?? asWritten(props.value.name(current.row)), along: "column", edge: "start", words: "shown",
          actions: list.map(action => ({
            ...action,
            onPress: (from: From) => {
              layer.close();
              const latest = lineOf(id), fresh = latest && choices(latest, props.peek()).find(item => item.id === action.id);
              const at = rows.element(id) ?? row;
              /** This layer is closed by now: what the action opens belongs to the list and stands at the row. */
              if (fresh && !fresh.blocked) return fresh.onPress({ ...from, at, life });
            },
          })),
        });
      },
    });
    if (layer) dismiss = () => layer.close();
    else { asked.value = null; one.end(); }
  };
  const moving = rowDrag({ ground, life, host, props, rows, lines, lineOf, lid, actions, parts: `${CONTROL}, ${parts}, [data-pick]`, close: () => dismiss?.() });
  const rowAt = (event: Event) => { const target = event.target as Element, row = target.closest<HTMLElement>("[data-id]"), line = row && lineOf(row.dataset.id!); return row && line ? { target, row, line } : null; };

  const path = steady(() => {
    const first = rows.under.value ? lines.value[rows.first.value] : undefined, above = first ? pathOf(lines.value, rows.index, first) : [];
    return Object.fromEntries(above.map((line, at) => [at, line])) as Record<string, Line<Row>>;
  });
  life.effect(() => { if (!rows.under.value) news.value = 0; });
  let known: ReadonlySet<string> | null = null, counted: readonly Line<Row>[] | null = null, restored = false;
  return {
    ground, life, lines, rows, steps, asked, path, news, pick, actions, notice: moving.notice,
    heading(line) {
      const list = choices(line, props.value);
      if (!list.length) return null;
      return createElement("span", { class: "orbit-stems-tools" },
        createElement("span", { class: "orbit-stems-direct" }, list.map(action => createElement(UnfoldingAction, {
          key: action.id, icon: action.icon, label: action.label, words: action.id === "add" ? "icon" : "unfold", onPress: action.onPress,
        }))),
        createElement("span", { class: "orbit-stems-menu" }, createElement(UnfoldingAction, {
          icon: "ellipsis", label: ["更多", "More"], words: "icon", onPress: () => actions(line),
        })));
    },
    foldable: derived(() => lines.value.some(line => line.open !== null)),
    fold(line) { turn(line); steps.to(rows.index(line.id)); },
    on: {
      onKeyDown: steps.onKeyDown, onFocusIn: steps.onFocusIn, onFocusOut: steps.onFocusOut,
      onClick(event) {
        const hit = rowAt(event);
        if (!hit || asked.peek() === hit.line.id || moving.carried() || event.defaultPrevented || hit.target.closest(parts)) return;
        if (hit.target.closest("[data-pick]") || event.shiftKey && props.peek().chosen) return pick(hit.line, event.shiftKey);
        const control = hit.target.closest(CONTROL);
        if (control && hit.row.contains(control) || !ground.win.peek().getSelection()?.isCollapsed) return;
        enter(hit.line.id, event.metaKey || event.ctrlKey);
      },
      onContextMenu(event) { const hit = rowAt(event); if (hit && choices(hit.line, props.peek()).length) { event.preventDefault(); actions(hit.line); } },
      onAuxClick(event) { const hit = rowAt(event); if (event.button === 1 && hit?.line.row != null && !hit.target.closest(CONTROL)) enter(hit.line.id, true); },
    },
    drawn: () => rows.drawn(steps.here()),
    settle() {
      if (stay && !restored && rows.body.current) {
        restored = true;
        if (stay.top !== null) { const at = rows.index(stay.top); if (at >= 0) rows.go(at); }
        if (stay.focused) { const at = steps.here(); if (at >= 0) steps.to(at); }
      }
      steps.settle();
      moving.settle();
      if (counted === lines.peek()) return;
      counted = lines.peek();
      const { id } = props.peek(), now = new Set(counted.flatMap(line => line.kind === "row" ? [id(line.row)] : [])), old = known;
      if (old && rows.under.peek()) news.value += counted.slice(0, rows.first.peek()).filter(line => line.kind === "row" && !old.has(id(line.row))).length;
      known = now;
    },
  };
}
