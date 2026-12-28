import { batch, computed } from "@preact/signals";
import { Component, createElement, createRef } from "preact";
import { component, state, type Child } from "../../component.ts";
import { drag } from "../../drag.ts";
import { hint, isCut } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { composing } from "../../layers.ts";
import type { Life } from "../../life.ts";
import { px } from "../../place.ts";
import { Heights, seen } from "../../rows.ts";
import { s } from "../../schema.ts";
import { flatten, landing, type Item, type Landing } from "../../tree.ts";
import { assertWords, inLanguage, type Language, type NonEmptyWords, type Words } from "../../words.ts";

/** What a table column may draw: components, translated Words, or record data. */
export type Cell = Child | Words | string | number;

export type Column<T> = {
  readonly id: string;
  readonly name: Words;
  /** In pixels, until the member pulls it. */
  readonly width: number;
  readonly least?: number;
  readonly draw: (row: T) => Cell;
};
export type Move = { readonly id: string; readonly parent: string | null; readonly before: string | null };
export type TreeTableProps<T> = {
  readonly label: Words;
  /** The name under which widths and folded rows are remembered. */
  readonly place: string;
  readonly rows: readonly T[];
  readonly id: (row: T) => string;
  readonly parent: (row: T) => string | null;
  /** The first one carries the tree. */
  readonly columns: readonly Column<T>[];
  readonly empty: Words;
  readonly onOpen?: (row: T) => unknown;
  readonly onMove?: (move: Move) => unknown;
};

const GUESS_PX = 33, MORE_ROWS = 6, STEP_PX = 16, LEAST_PX = 56, MOST_PX = 1200, PULL_PX = 40, LEVEL_PX = 16;
type Row = unknown;
type Look = { readonly widths: Readonly<Record<string, number>>; readonly closed: readonly string[] };
const isLook = (value: unknown): value is Look => typeof value === "object" && value !== null && "widths" in value && "closed" in value && Array.isArray(value.closed);

type Parts = (part: string, states?: Record<string, string | boolean | null>) => { readonly class: string };
const isWords = (value: unknown): value is Words => Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && typeof value[1] === "string";
const sameColumns = (a: readonly Column<Row>[], b: readonly Column<Row>[]) =>
  a === b || (a.length === b.length && a.every((column, index) => column.id === b[index]!.id && column.draw === b[index]!.draw));

type CellProps = {
  readonly id: string; readonly row: Row; readonly foldable: boolean; readonly columns: readonly Column<Row>[];
  readonly language: Language; readonly fold: (id: string) => void; readonly at: Parts;
};

/** Row cells redraw only when row identity, foldability, columns, or language changes. */
class RowCells extends Component<CellProps> {
  override shouldComponentUpdate(next: CellProps) {
    const prev = this.props;
    return prev.row !== next.row || prev.id !== next.id || prev.foldable !== next.foldable
      || prev.language !== next.language || !sameColumns(prev.columns, next.columns);
  }

  override render() {
    const { id, row, foldable, columns, language, fold, at } = this.props;
    const mark = foldable ? createElement(Icon, { name: "chevron-right" }) : null;
    return columns.map((column, place) => {
      const value = column.draw(row);
      const shown = isWords(value) ? inLanguage(assertWords(value, `tree-table.cell.${column.id}`), language) : value;
      return createElement("div", { ...at("cell", { first: place === 0 }), key: column.id, role: "gridcell" },
        place > 0 ? shown : [
          createElement("span", { ...at("fold", { can: foldable }), onClick: mark ? () => fold(id) : undefined }, mark),
          createElement("span", at("words"), shown),
        ]);
    });
  }
}

type RowProps = {
  readonly item: Item<Row>; readonly index: number; readonly away: number | null; readonly stop: boolean; readonly moving: boolean;
  readonly columns: readonly Column<Row>[]; readonly language: Language; readonly fold: (id: string) => void; readonly at: Parts;
};

/** One row. Reuses its DOM and cells when row identity, tree metadata, layout state, columns, and language are unchanged. */
class RowView extends Component<RowProps> {
  override shouldComponentUpdate(next: RowProps) {
    const a = this.props, b = next, ia = a.item, ib = b.item;
    return ia.row !== ib.row || ia.id !== ib.id || ia.level !== ib.level || ia.position !== ib.position
      || ia.of !== ib.of || ia.open !== ib.open || a.index !== b.index || a.away !== b.away
      || a.stop !== b.stop || a.moving !== b.moving || a.language !== b.language
      || !sameColumns(a.columns, b.columns);
  }

  override render() {
    const { item, index, away, stop, moving, columns, language, fold, at } = this.props;
    return createElement("div", {
      ...at("row", { away: away !== null, moving }), role: "row", tabIndex: stop ? 0 : -1, "data-id": item.id, "data-index": index,
      "aria-level": item.level + 1, "aria-posinset": item.position, "aria-setsize": item.of, "aria-rowindex": index + 2, "aria-expanded": item.open ?? undefined,
      style: { "--orbit-level": item.level, top: away === null ? null : px(away) },
    }, createElement(RowCells, { id: item.id, row: item.row, foldable: item.open !== null, columns, language, fold, at }));
  }
}

export const TreeTable = component({
  id: "tree-table",
  name: ["树形表格", "Tree table"],
  purpose: ["很多行，有上下级；列宽自己调，只画看得见的行。", "Many rows with levels below them; columns take the width they are given, and only what is seen is drawn."],
  props: {
    label: s.words(), place: s.text(), empty: s.words(),
    rows: s.own<readonly Row[]>(), id: s.own<(row: Row) => string>(), parent: s.own<(row: Row) => string | null>(), columns: s.own<readonly Column<Row>[]>(),
    onOpen: s.optional(s.act<[Row]>()), onMove: s.optional(s.act<[Move]>()),
  },
  words: {},
  role: "treegrid",
  keys: [
    { press: "ArrowDown", does: ["下一行", "Next row"] }, { press: "ArrowUp", does: ["上一行；从第一行到列名", "Row before; from the first one to the names of the columns"] },
    { press: "ArrowRight", does: ["展开，再按到下一级", "Opens it, then goes one level down"] }, { press: "ArrowLeft", does: ["收起，再按到上一级", "Folds it, then goes one level up"] },
    { press: "Home", does: ["第一行", "First row"] }, { press: "End", does: ["最后一行", "Last row"] },
    { press: "Enter", does: ["打开这一行", "Opens the row"] },
    { press: "Shift+ArrowRight", does: ["在列名上：加宽这一列", "On the name of a column: makes it wider"] },
    { press: "Alt+ArrowDown", does: ["把这一行移到下一行之后", "Moves the row below the next one"] },
  ],
  states: {
    rest: ["平时", "At rest"], long: ["两千行", "Two thousand rows"], empty: ["没有内容", "Nothing there"],
    narrow: ["窄处改为分行显示，标题完整", "In a narrow place each row takes several lines and shows its whole title"],
  },
}, ui => {
  const { place } = ui.props.peek(), { life, host } = ui, key = `table:${place}`;
  const found = host.keep.read(key), look: Look = isLook(found) ? found : { widths: {}, closed: [] };
  const widths = state(look.widths), closed = state<ReadonlySet<string>>(new Set(look.closed));
  const scroller = createRef<HTMLElement>(), body = createRef<HTMLElement>(), head = createRef<HTMLElement>();
  let elements = new Map<string, HTMLElement>();
  const names = new WeakMap<Element, string>(), heights = new Heights<string>(GUESS_PX);
  const top = state(0), high = state(600), laid = state(0), current = state<string | null>(null), column = state(0);
  const line = state<Landing | null>(null), moving = state<string | null>(null);

  const layout = computed(() => {
    const { rows, id, parent } = ui.props.value, list = flatten(rows, id, parent, closed.value);
    const byId = new Map<string, number>(), keys: string[] = [];
    for (let index = 0; index < list.length; index += 1) {
      const keyId = list[index]!.id;
      byId.set(keyId, index);
      keys.push(keyId);
    }
    heights.setKeys(keys);
    return { list, byId };
  });
  const items = computed(() => layout.value.list);
  /** Which rows are drawn, and how much space the others take above and below them. */
  const shown = computed(() => {
    items.value;
    laid.value;
    const [from, to] = seen(heights, top.value, high.value, MORE_ROWS);
    return [from, to, heights.top(from), heights.total - heights.top(to)].join();
  });
  const remember = () => host.keep.write(key, { widths: widths.peek(), closed: [...closed.peek()] } satisfies Look);
  const widthOf = (column: Column<Row>) => widths.value[column.id] ?? column.width;
  const indexOf = (id: string | null) => id === null ? -1 : (layout.peek().byId.get(id) ?? -1);

  const fold = (id: string, open?: boolean) => {
    const next = new Set(closed.peek()), is = !next.has(id);
    if (open === is) return;
    if (is) next.add(id); else next.delete(id);
    batch(() => { closed.value = next; current.value = id; });
    remember();
  };
  let kept: string | null = null;
  /** Moves the view by what the page really shows; heights that were only guessed cannot tell. */
  const reveal = (row: HTMLElement) => {
    const at = scroller.current!, view = at.getBoundingClientRect(), box = row.getBoundingClientRect();
    const over = box.bottom - (view.top + at.clientTop + at.clientHeight), under = view.top + at.clientTop + (head.current?.offsetHeight ?? 0) - box.top;
    if (under > 0) at.scrollTop -= under; else if (over > 0) at.scrollTop += over;
  };
  const sizes = life.sizes(entries => {
    const at = heights.at(top.peek()), { changed, moved } = heights.measure(entries.flatMap(([element, size]) => { const id = names.get(element); return id === undefined ? [] : [[id, size.height] as const]; }), at);
    if (!changed) return;
    laid.value += 1;
    if (moved && scroller.current) scroller.current.scrollTop += moved;
    const row = elements.get(kept ?? "");
    if (row) reveal(row);
  });
  const press = (id: string) => { fold(id); elements.get(id)?.focus({ preventScroll: true }); };
  /** Reads once after each drawing which rows are in the page. */
  const count = () => {
    const now = new Map<string, HTMLElement>();
    for (const row of body.current!.children as Iterable<HTMLElement> & HTMLCollection) {
      const { id } = row.dataset;
      if (id === undefined) continue;
      now.set(id, row);
      names.set(row, id);
      sizes.add(row);
    }
    for (const [id, row] of elements) if (now.get(id) !== row) sizes.delete(row);
    elements = now;
  };

  /** Goes to a row, also to one that is not drawn yet: it is drawn as the current one and focused then. */
  let wanted = false;
  const go = (index: number) => {
    const item = items.peek()[Math.max(0, Math.min(index, items.peek().length - 1))], at = scroller.current;
    if (!item || !at) return;
    const y = heights.top(indexOf(item.id)), end = heights.top(indexOf(item.id) + 1), space = at.clientHeight - (head.current?.offsetHeight ?? 0);
    if (y < at.scrollTop) at.scrollTop = y; else if (end > at.scrollTop + space) at.scrollTop = end - space;
    wanted = true;
    kept = item.id;
    batch(() => { current.value = item.id; top.value = at.scrollTop; laid.value += 1; });
  };
  const pull = (column: Column<Row>, width: number) => { widths.value = { ...widths.peek(), [column.id]: Math.round(Math.max(column.least ?? LEAST_PX, Math.min(width, MOST_PX))) }; };
  const fitColumn = (index: number) => {
    const column = ui.props.peek().columns[index], cells = [...elements.values(), head.current].map(row => row?.children[index]).filter(cell => cell !== undefined);
    if (!column || !scroller.current) return;
    pull(column, 1 + Math.max(...cells.map(cell => { const words = cell.querySelector(".orbit-tree-table-words") ?? cell; return words.scrollWidth + (cell as HTMLElement).offsetWidth - (words as HTMLElement).offsetWidth; })));
    remember();
  };
  const shift = (item: Item<Row>, index: number, wish: number) => {
    const to = landing(items.peek(), item.id, index, wish);
    if (to) { wanted = true; ui.props.peek().onMove?.({ id: item.id, parent: to.parent, before: to.before }); }
  };
  const endOf = (from: number) => { const list = items.peek(); let end = from + 1; while (list[end] && list[end]!.level > list[from]!.level) end += 1; return end; };

  const onRow = (event: KeyboardEvent, item: Item<Row>, index: number) => {
    const list = items.peek(), page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 0) / GUESS_PX) - 1);
    if (event.altKey) switch (event.key) {
      case "ArrowDown": { const next = endOf(index); return next < list.length && list[next]!.level === item.level ? shift(item, endOf(next), item.level) : undefined; }
      case "ArrowUp": { let before = index - 1; while (before >= 0 && list[before]!.level > item.level) before -= 1; return before >= 0 && list[before]!.level === item.level ? shift(item, before, item.level) : undefined; }
      case "ArrowRight": return shift(item, index, item.level + 1);
      case "ArrowLeft": return item.level > 0 ? shift(item, endOf(indexOf(item.parent)), item.level - 1) : undefined;
      default: return;
    }
    switch (event.key) {
      case "ArrowDown": return go(index + 1);
      case "ArrowUp": return index === 0 ? (head.current?.children[column.peek()] as HTMLElement | undefined)?.focus() : go(index - 1);
      case "PageDown": return go(index + page);
      case "PageUp": return go(index - page);
      case "Home": return go(0);
      case "End": return go(list.length - 1);
      case "ArrowRight": return item.open === false ? fold(item.id, true) : item.open ? go(index + 1) : undefined;
      case "ArrowLeft": return item.open ? fold(item.id, false) : item.parent !== null ? go(indexOf(item.parent)) : undefined;
      case "Enter": ui.props.peek().onOpen?.(item.row);
    }
  };
  const onName = (event: KeyboardEvent, index: number) => {
    const { columns } = ui.props.peek(), way = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0, own = columns[index]!;
    if (event.key === "ArrowDown") return go(indexOf(current.peek()));
    if (event.key === "Enter") return fitColumn(index);
    if (way && event.shiftKey) { pull(own, widthOf(own) + way * STEP_PX); return remember(); }
    if (way) (head.current?.children[Math.max(0, Math.min(index + way, columns.length - 1))] as HTMLElement).focus();
  };
  const KEYS = new Set(["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End", "PageDown", "PageUp", "Enter"]);
  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (!KEYS.has(event.key) || event.metaKey || event.ctrlKey || composing(event)) return;
    if (target.dataset.column) { event.preventDefault(); return onName(event, Number(target.dataset.column)); }
    const index = indexOf(target.dataset.id ?? null), item = items.peek()[index];
    if (!item) return;
    event.preventDefault();
    onRow(event, item, index);
  };

  const dragRow = (down: PointerEvent, gesture: Life) => {
    const row = (down.target as Element).closest<HTMLElement>("[data-id]"), item = items.peek()[indexOf(row?.dataset.id ?? null)], at = scroller.current!;
    if (!item || !ui.props.peek().onMove || (down.target as Element).closest("button, a, input, select, textarea")) return null;
    let last = down, active = true, stop: (() => void) | null = null;
    const look = () => {
      const list = items.peek(), box = body.current!.getBoundingClientRect(), y = last.clientY - box.top, over = heights.at(y);
      const index = over + (y > (heights.top(over) + heights.top(over + 1)) / 2 ? 1 : 0);
      line.value = landing(list, item.id, index, item.level + Math.round((last.clientX - down.clientX) / LEVEL_PX));
    };
    const roll = () => {
      if (!active) return;
      stop = null;
      const { top: from, bottom } = at.getBoundingClientRect(), speed = last.clientY < from + PULL_PX ? -8 : last.clientY > bottom - PULL_PX ? 8 : 0;
      if (speed) { at.scrollTop += speed; look(); }
      if (active) stop = gesture.frame(roll);
    };
    const end = () => { active = false; stop?.(); stop = null; batch(() => { moving.value = null; line.value = null; }); };
    moving.value = item.id;
    roll();
    return {
      move(_dx: number, _dy: number, event: PointerEvent) { last = event; look(); },
      drop() { const to = line.peek(); end(); if (to) { wanted = true; current.value = item.id; ui.props.peek().onMove?.({ id: item.id, parent: to.parent, before: to.before }); } },
      cancel: end,
    };
  };

  let begun = false, focused = false;
  ui.drawn(() => {
    const at = scroller.current;
    if (!at) return;
    if (!begun) {
      begun = true;
      life.size(at, size => { high.value = size.height; });
      for (const type of ["wheel", "pointerdown", "touchmove"] as const) life.on(at, type, () => { kept = null; }, { passive: true });
      drag(ui.ground, life, body.current!, dragRow, { hold: true });
      hint(ui.ground, life, at, {
        at: target => target.closest<HTMLElement>(".orbit-tree-table-cell, .orbit-tree-table-name") ?? null,
        text: cell => { const words = cell.querySelector<HTMLElement>(".orbit-tree-table-words") ?? cell; return isCut(words) ? words.innerText : null; },
      });
    }
    count();
    const row = elements.get(current.peek() ?? "");
    if (row && kept === current.peek()) reveal(row);
    if (row && (wanted || (focused && at.ownerDocument.activeElement === at.ownerDocument.body))) row.focus({ preventScroll: true });
    wanted = false;
  });

  const dragName = (column: Column<Row>) => (edge: HTMLElement | null) => {
    if (!edge || names.has(edge)) return;
    names.set(edge, column.id);
    drag(ui.ground, life, edge, () => {
      const before = widths.peek(), from = widthOf(column);
      return { move: dx => pull(column, from + dx), drop: remember, cancel: () => { widths.value = before; } };
    });
  };

  return ({ label, columns, empty }) => {
    const list = items.value, [from, to, above, below] = shown.value.split(",").map(Number) as [number, number, number, number];
    const found = current.value === null ? -1 : indexOf(current.value), here = found < 0 ? 0 : found;
    const drawn = [...here < from ? [here] : [], ...Array.from({ length: to - from }, (_, index) => from + index), ...here >= to && list[here] ? [here] : []];
    return createElement("div", {
      ...ui.at(), ref: scroller, role: "treegrid", "aria-labelledby": ui.id("label"), "aria-rowcount": list.length + 1, "aria-colcount": columns.length,
      style: { "--orbit-columns": columns.map(column => px(widthOf(column))).join(" ") },
      onScroll: () => { top.value = scroller.current!.scrollTop; }, onKeyDown,
      onDblClick: (event: Event) => { const id = (event.target as Element).closest<HTMLElement>("[data-id]")?.dataset.id, item = list[indexOf(id ?? null)]; if (item) ui.props.peek().onOpen?.(item.row); },
      onFocusIn: (event: Event) => { focused = true; const { id, column: name } = (event.target as HTMLElement).dataset; if (id) current.value = id; if (name) column.value = Number(name); },
      onFocusOut: (event: Event) => { if ((event.target as Element).isConnected) focused = false; },
    },
    createElement("span", { ...ui.at("label"), id: ui.id("label"), hidden: true }, ui.say(label)),
    createElement("div", { ...ui.at("head"), ref: head, role: "row", "aria-rowindex": 1 }, columns.map((own, index) => {
      assertWords(own.name, `tree-table.columns.${own.id}`);
      return
      createElement("div", { ...ui.at("name"), key: own.id, role: "columnheader", tabIndex: index === column.value && !list.length ? 0 : -1, "data-column": index },
        createElement("span", ui.at("words"), ui.say(own.name)),
        createElement("i", { ...ui.at("edge"), ref: dragName(own), onDblClick: () => fitColumn(index) }));
    })),
    createElement("div", { ...ui.at("body"), ref: body, role: "rowgroup", style: { paddingBlockStart: px(above), paddingBlockEnd: px(below) } },
      drawn.map(index => createElement(RowView, {
        key: list[index]!.id, item: list[index]!, index, away: index < from || index >= to ? heights.top(index) : null,
        stop: index === here, moving: moving.value === list[index]!.id, columns, language: host.language.value, fold: press, at: ui.at,
      })),
      line.value && createElement("i", { ...ui.at("line"), style: { top: px(heights.top(line.value.index)), insetInlineStart: px(line.value.level * LEVEL_PX + 28) } })),
    !list.length && createElement("p", ui.at("empty"), ui.say(empty)));
  };
});

type CheckedColumns<T, C extends readonly Column<T>[]> = {
  readonly [I in keyof C]: C[I] extends Column<T> ? Omit<C[I], "name"> & { readonly name: NonEmptyWords<C[I]["name"]> } : C[I];
};

/** The table with the type of its rows, so that the columns know what they draw. */
export const treeTable = <
  T,
  const L extends Words = Words,
  const E extends Words = Words,
  const C extends readonly Column<T>[] = readonly Column<T>[],
>(props: Omit<TreeTableProps<T>, "label" | "empty" | "columns"> & {
  readonly label: L & NonEmptyWords<L>;
  readonly empty: E & NonEmptyWords<E>;
  readonly columns: C & CheckedColumns<T, C>;
}): Child => createElement(TreeTable, props as unknown as TreeTableProps<Row>);
