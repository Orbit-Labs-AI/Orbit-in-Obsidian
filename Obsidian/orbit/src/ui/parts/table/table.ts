import { createElement, createRef } from "preact";
import { component, derived, state, type Child, type Live, type State, type Ui } from "../../component.ts";
import { drag } from "../../drag.ts";
import { drawCell, entryProps, isNothing, type Cell, type Entries, type Fact, type Row } from "../../entries.ts";
import { entryAction, entryGrid, entryName, entryWords, factCell, groupCount, moreActions, type EntryCells, type EntryLayout } from "../../entry-grid.ts";
import { filling } from "../../filling.ts";
import { hint, isCut } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { composing, tabbable } from "../../layers.ts";
import { needing, TEXT_PX, type CheckedFacts } from "../../needs.ts";
import { moveKeys } from "../../rowkeys.ts";
import { rowset, type RowStay } from "../../rowset.ts";
import { s } from "../../schema.ts";
import { steady } from "../../steady.ts";
import { stem, stemming, stems } from "../../stem.ts";
import { PATH_PX, whereabouts } from "../../whereabouts.ts";
import { fill, inLanguage, type Words } from "../../words.ts";
import { list, type ListProps } from "../list/list.ts";
import { TITLE_LEAST, shares, titleCap } from "./widths.ts";

/** By which column the rows are ordered; the title is "". Its owner orders the rows. */
export type Sort = { readonly id: string; readonly down: boolean } | null;
/** What a person has made of the columns: their widths, in pixels at a text of 16, and their order. */
type Look = { readonly widths: Readonly<Record<string, number>>; readonly order: readonly string[] };
const isLook = (value: unknown): value is Look => typeof value === "object" && value !== null && "widths" in value && typeof value.widths === "object" && "order" in value && Array.isArray(value.order);

const NARROW = 37, HIGH = 2.2857, GUTTER_PX = 18, LEAST_HIGH = 18, LEAST = 4.5714, READABLE = 7.4286, MOST = 90, FIT_MOST = 45, STEP = 1.1429, TITLE = "";
const WORDS = entryWords;

type DenseHow = EntryLayout & { readonly finger: boolean; readonly opens: boolean };

/** What stands in a row. It reads the language, so it is drawn again only when that or one of its properties is another. */
function Cells({ line, chosen, asked, how, doing }: EntryCells<DenseHow>) {
  const { at } = doing, language = doing.language.value, say = (words: Words) => inLanguage(words, language), { kind, row } = line;
  const title = (words: unknown[], extra?: Child) => createElement("div", { ...stemming(at("title"), "orbit-stem"), role: "gridcell" }, stem(line, { fold: doing.fold, picks: how.picks, chosen, sign: how.sign }), createElement("span", at("words"), ...words as Child[]), extra);
  if (kind === "group") return title([createElement("b", at("heading"), say(line.group!.name)), createElement("span", at("counts"), groupCount(line, say))], doing.heading(line));
  if (kind === "rest") return title([say(fill(line.said ?? WORDS.rest, { count: line.count }))]);
  const belongs = how.belongs?.(row, line.apart), after = how.after?.(row), actions = how.actions?.(row) ?? [], [only] = actions, shows = Boolean(how.actions) && !(how.finger && how.opens);
  return [
    title(
      [...entryName(row, how, say, doing.host), !isNothing(after) && createElement("span", at("after"), drawCell(say, after as Cell))],
      !isNothing(belongs) && createElement("span", at("belongs"), drawCell(say, belongs)),
    ),
    how.facts.map(fact => factCell(at, fact, drawCell(say, fact.draw(row)))),
    shows && createElement("div", { ...at("actions"), role: "gridcell" },
      only && (actions.length === 1 ? entryAction(only) : moreActions(doing, line, asked))),
  ];
}

type DenseGiven = TableProps<Row>;

/** The dense grid itself: its own lifetime ends cleanly whenever the table narrows into List and begins anew when it widens back. */
const DenseTable = component({
  id: "table-dense",
  name: ["表格正文", "Table grid"],
  purpose: ["表格宽处的主体。", "The dense grid of Table."],
  props: {
    outer: s.own<Live<DenseGiven>>(),
    at: s.own<Ui<{}, {}>["at"]>(),
    idOfUi: s.own<Ui<{}, {}>["id"]>(),
    say: s.own<(words: Words) => string>(),
    em: s.own<Live<number>>(),
    high: s.own<Live<number>>(),
    look: s.own<State<Look>>(),
    edges: s.own<State<"none" | "start" | "end" | "both">>(),
    stay: s.own<RowStay>(),
    keep: s.own<() => void>(),
  },
  words: WORDS,
  role: "treegrid",
  keys: [],
  states: {},
}, ui => {
  const { life, ground, host } = ui, { outer, at, idOfUi, say, em, high, look, edges, stay, keep } = ui.props.peek();
  const dense = createRef<HTMLElement>(), view = createRef<HTMLElement>(), head = createRef<HTMLElement>();
  const column = state(0), place = state<number | null>(null), held = state(0);
  const facts = steady(() => { const { facts, order: bound } = outer.value, order = bound?.value ?? look.value.order, orderOf = (fact: Fact<Row>) => { const found = order.indexOf(fact.id); return found < 0 ? order.length : found; }; return order.length ? [...facts].sort((a, b) => orderOf(a) - orderOf(b)) : facts; });
  const needs = needing(ui, dense, em, () => facts.peek(), 1.2);
  const finger = derived(() => ground.win.value.matchMedia("(hover: none)").matches);
  const gutter = derived(() => GUTTER_PX + (outer.value.chosen && !finger.value ? 16 : 0));
  const viewport = state(0);
  const space = derived(() => Math.max(0, (viewport.value - gutter.value) / em.value - (outer.value.actions && !(finger.value && outer.value.onOpen) ? HIGH : 0)));
  /** Until a person sets a width, the columns share the place; from then on each keeps its own. */
  const shared = derived(() => shares(facts.value.map(fact => {
    const own = look.value.widths[fact.id], need = own === undefined ? needs.widthOf(fact) : own / TEXT_PX;
    return { need, least: fact.end && fact.least === undefined ? need : Math.min(need, fact.least === undefined ? READABLE : fact.least / TEXT_PX) };
  }), space.value, { fixed: Object.keys(look.value.widths).length > 0, title: (look.value.widths[TITLE] ?? 0) / TEXT_PX }));
  const widthOf = (fact: Fact<Row>) => shared.value.facts[facts.value.indexOf(fact)] ?? fact.width / TEXT_PX, titleWidth = derived(() => shared.value.title);
  const up = () => name(column.peek())?.focus();
  const set = rowset({ life, ground, host, props: outer }, {
    guess: derived(() => Math.round(em.value * (outer.value.dense ? 2 : HIGH))), lid: () => (head.current?.offsetHeight ?? 0) + PATH_PX, parts: ".orbit-stem-fold", up, stay,
    key(event, line) { if (event.key !== "F2") return false; tabbable(set.rows.element(line.id)!)[0]?.focus(); return true; },
  }), { steps } = set;
  const how = steady<DenseHow>(() => { const { name, title, sign, after, belongs, unread, actions, chosen, formatted, onOpen } = outer.value; return { name, title, sign, after, belongs, unread, actions, formatted, facts: facts.value, picks: chosen !== undefined, finger: finger.value, opens: onOpen !== undefined }; });
  const grid = entryGrid(set, at, host.language, how, Cells, false);

  life.own(() => { if (edges.peek() !== "none") edges.value = "none"; });
  const name = (index: number) => head.current?.children[index] as HTMLElement | undefined;
  const idOf = (index: number) => index === 0 ? TITLE : facts.peek()[index - 1]?.id;
  const capTitle = () => Math.min(MOST, titleCap(space.peek(), facts.peek().reduce((sum, fact) => sum + widthOf(fact), 0)));
  /** From the first width that a person sets on, all of them stay as they stand now, so that nothing but his column moves. */
  const settled = () => { const { widths } = look.peek(); return Object.keys(widths).length ? widths : Object.fromEntries([[TITLE, titleWidth.peek()] as const, ...facts.peek().map(fact => [fact.id, widthOf(fact)] as const)].map(([id, width]) => [id, Math.round(width * TEXT_PX)])); };
  const pull = (id: string, width: number) => {
    const most = id === TITLE ? capTitle() : MOST;
    look.value = { ...look.peek(), widths: { ...settled(), [id]: Math.round(Math.max(id === TITLE ? TITLE_LEAST : LEAST, Math.min(width, most)) * TEXT_PX) } };
  };
  const now = (index: number) => index === 0 ? titleWidth.peek() : widthOf(facts.peek()[index - 1]!);
  /** As wide as the widest thing in the rows that are drawn and in its own name. */
  const fit = (index: number) => {
    const id = idOf(index), measured = [head.current, ...view.current?.querySelectorAll('[data-kind="row"]') ?? []].flatMap(row => {
      const cell = row?.children[index], range = cell?.ownerDocument.createRange();
      if (!cell || !range) return [];
      const belongs = cell.querySelector(".orbit-table-belongs");
      range.selectNodeContents(cell.querySelector(".orbit-table-words") ?? cell);
      let right = range.getBoundingClientRect().right;
      if (belongs) { range.selectNodeContents(belongs); right = Math.max(right, range.getBoundingClientRect().right); }
      return [right - cell.getBoundingClientRect().left - (index ? 0 : gutter.peek())];
    });
    if (id === undefined || !measured.length) return;
    pull(id, Math.min(FIT_MOST, Math.max(...measured) / em.peek() + 0.75));
    keep();
  };
  const shift = (index: number, to: number) => {
    const visible = facts.peek().map(fact => fact.id), [id] = visible.splice(index - 1, 1), target = Math.max(0, Math.min(to - 1, visible.length));
    if (id === undefined || target === index - 1) return;
    visible.splice(target, 0, id);
    const bound = outer.peek().order;
    if (bound) {
      const shown = new Set(visible), merged: string[] = [];
      let at = 0;
      for (const one of bound.peek()) { if (!shown.has(one)) merged.push(one); else if (at < visible.length) merged.push(visible[at++]!); }
      while (at < visible.length) merged.push(visible[at++]!);
      bound.value = merged;
    } else { look.value = { ...look.peek(), order: visible }; keep(); }
    column.value = target + 1;
  };
  const order = (index: number) => { const { sort } = outer.peek(), id = idOf(index); if (!sort || id === undefined) return fit(index); const was = sort.peek(); sort.value = was?.id !== id ? { id, down: false } : was.down ? null : { id, down: true }; };
  const show = (index: number) => { const col = name(index), box = col?.getBoundingClientRect(), frame = view.current!.getBoundingClientRect(), pinned = name(0)!.offsetWidth; if (!box || index === 0) return; if (box.left < frame.left + pinned) view.current!.scrollLeft -= frame.left + pinned - box.left; else if (box.right > frame.right) view.current!.scrollLeft += box.right - frame.right; };
  const onName = (event: KeyboardEvent, index: number) => {
    const way = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0, id = idOf(index);
    if (event.metaKey || event.ctrlKey || id === undefined) return;
    if (event.key === "ArrowDown") steps.to(steps.here());
    else if (event.key === "Enter" || event.key === " ") { if (event.shiftKey) fit(index); else order(index); }
    else if (way && event.shiftKey) { pull(id, now(index) + way * STEP); keep(); }
    else if (way && event.altKey) { if (index > 0) shift(index, index + way); }
    else if (way) { const next = Math.max(0, Math.min(index + way, facts.peek().length)); column.value = next; name(next)?.focus({ preventScroll: true }); show(next); }
    else return;
    event.preventDefault();
  };
  const onKeyDown = (event: KeyboardEvent) => { const col = (event.target as HTMLElement).dataset.column; if (col === undefined) set.on.onKeyDown(event); else if (!composing(event)) onName(event, Number(col)); };

  /**
   * One gesture on the names. The line after a column is its handle: it goes with the pointer in both directions, and every other column stays as wide as it is.
   * While a column gets narrower the table keeps its whole width, or a table scrolled to its end would slip away under the pointer.
   * On a name the gesture moves the column. The click that is left of a gesture given up with Escape orders nothing.
   */
  let carried = false;
  const carry = (down: PointerEvent) => {
    carried = true;
    const target = down.target as Element, edge = target.closest<HTMLElement>(".orbit-table-edge"), col = target.closest<HTMLElement>("[data-column]");
    if (!col) return null;
    const index = Number(col.dataset.column), before = look.peek(), id = idOf(index)!;
    if (edge) {
      const from = now(index), done = () => { held.value = 0; };
      held.value = view.current!.scrollWidth;
      return { drop() { done(); keep(); }, cancel() { done(); look.value = before; }, move(dx: number) { pull(id, from + dx / em.peek()); } };
    }
    if (index === 0) return null;
    const under = (x: number) => { let to = 1; for (let next = 1; next <= facts.peek().length; next += 1) { const box = name(next)!.getBoundingClientRect(); if (x > box.left + box.width / 2) to = next + 1; } return to; };
    return { move(_dx: number, _dy: number, event: PointerEvent) { place.value = under(event.clientX); }, drop() { const to = place.peek(); place.value = null; if (to !== null) shift(index, to > index ? to - 1 : to); }, cancel() { place.value = null; } };
  };
  /** On which sides there is more than one sees. */
  const sides = () => { const el = view.current; if (!el) return; const start = el.scrollLeft > 1, end = el.scrollLeft < el.scrollWidth - el.clientWidth - 1; edges.value = start ? end ? "both" : "start" : end ? "end" : "none"; };

  let watched = false;
  ui.drawn(() => {
    if (!watched && view.current && head.current) {
      watched = true;
      life.size(view.current, size => { viewport.value = size.width; });
      life.on(head.current, "pointerdown", () => { carried = false; }, { capture: true });
      drag(ground, life, head.current, carry);
      hint(ground, life, view.current, {
        at: target => target.closest<HTMLElement>(".orbit-table-cell, .orbit-table-title, .orbit-table-name") ?? (target.matches(".orbit-table-line:focus-visible") ? target.querySelector<HTMLElement>(".orbit-table-title") : null),
        text: cell => {
          const words = cell.querySelector<HTMLElement>(".orbit-table-words") ?? cell;
          const belongs = cell.querySelector<HTMLElement>(".orbit-table-belongs");
          if (!isCut(words) && (!belongs || !isCut(belongs))) return null;
          return belongs ? `${words.innerText} — ${belongs.innerText}` : words.innerText;
        },
      });
    }
    if (view.current) {
      set.settle(); needs.measure(); sides();
    }
  });

  return () => {
    const props = outer.value, { label, empty, chosen, sort, actions } = props, list_ = set.lines.value, own = facts.value, shows = Boolean(actions) && !(how.value.finger && how.value.opens);
    const { before, body, after } = grid(chosen, props.moves), width = titleWidth.value, line = place.value === null ? null : width + own.slice(0, place.value - 1).reduce((sum, fact) => sum + widthOf(fact), 0);
    const names = [{ id: TITLE, name: props.titleName ?? WORDS.title as Words, end: false }, ...own];
    return createElement("div", { ...stemming(at("dense"), "orbit-stems"), ...stems({ folds: set.foldable.value, picks: chosen !== undefined, picked: (chosen?.value.size ?? 0) > 0, signs: how.value.sign !== undefined, slim: false }, { "--orbit-gutter": `${gutter.value}px` }), ref: dense },
      createElement("span", { class: "orbit", id: idOfUi("label"), hidden: true }, say(label)),
      before,
      createElement("div", {
        ...at("view"), ref: view, role: "treegrid", "aria-labelledby": idOfUi("label"), "aria-rowcount": list_.length + 1, "aria-colcount": names.length, "aria-multiselectable": chosen ? true : undefined,
        style: { maxBlockSize: high.value ? `${high.value}px` : null, "--orbit-columns": [`calc(${width}em + var(--orbit-gutter))`, ...[...own.map(widthOf), ...shows ? [HIGH] : []].map(one => `${one}em`)].join(" ") },
        ...set.on, onKeyDown, onScroll: sides,
      },
      createElement("div", { ...at("head"), ref: head, role: "row", "aria-rowindex": 1 },
        names.map((one, index) => createElement("div", {
          ...at("name", { end: one.end === true, first: index === 0 }), key: one.id, role: "columnheader", tabIndex: -1, "data-column": index, "aria-sort": sort?.value?.id === one.id ? sort.value.down ? "descending" : "ascending" : undefined, onClick: () => { column.value = index; if (sort && !carried) order(index); }, onFocus: () => { column.value = index; },
        },
        createElement("span", { ...at("words"), ...index > 0 ? { "data-fact": one.id } : {} }, say(one.name), sort?.value?.id === one.id && createElement(Icon, { name: sort.value.down ? "arrow-down" : "arrow-up" })),
        createElement("i", { ...at("edge"), onClick: (event: Event) => event.stopPropagation(), onDblClick: () => fit(index) }))),
        line !== null && createElement("i", { ...at("place"), key: "\nplace", style: { insetInlineStart: `calc(${line}em + var(--orbit-gutter))` } })),
      body,
      !list_.length && createElement("div", at("empty"), drawCell(say, empty)),
      held.value > 0 && createElement("i", { ...at("fill"), key: "\nheld", "aria-hidden": "true", style: { inlineSize: `${held.value}px` } })),
      createElement("div", { ...at("path"), style: { insetBlockStart: `${head.current?.offsetHeight ?? 0}px` } }, whereabouts(set, props.name, say)),
      after, set.notice());
  };
});

export const Table = component({
  id: "table",
  name: ["表格", "Table"],
  purpose: ["很多条目并排比较和修改：一行一样高，列宽和列的次序自己定，标题一直看得见，放不下就横向滚动。窄处自动变成列表。", "Many items beside each other, to compare and change them: rows of one height, columns as wide and in the order one wants, the title always in sight, and it scrolls sideways when they need more room. In a narrow place it is a list."],
  props: {
    ...entryProps,
    chosen: s.optional(s.bound(s.own<ReadonlySet<string>>())),
    /** With it a press on the name of a column orders by it; whoever owns the rows orders them. */
    sort: s.optional(s.bound(s.own<Sort>())),
    order: s.optional(s.bound(s.own<readonly string[]>())),
    titleName: s.optional(s.words()),
  },
  words: WORDS,
  role: "treegrid",
  keys: [
    ...moveKeys.filter(one => one.press !== "Alt+ArrowRight"),
    { press: "Alt+ArrowRight", does: ["移到上一行下面；在列名上把列往后移", "Nest under the previous row; on a name, move the column to the right"] },
    { press: "ArrowDown", does: ["下一行", "Next row"] }, { press: "ArrowUp", does: ["上一行；从第一行到列名", "Row before; from the first one to the names of the columns"] }, { press: "ArrowRight", does: ["展开，再按到下一级；在列名上到下一列", "Opens it, then goes one level down; on a name, the next column"] }, { press: "ArrowLeft", does: ["收起，再按到上一级；在列名上到上一列", "Collapses it, then goes one level up; on a name, the column before"] },
    { press: "Enter", does: ["打开这一行；在列名上排序", "Opens the row; on a name, orders by it"] }, { press: "F2", does: ["到这一行第一个能改的值", "Goes to the first value of the row that can be changed"] },
    { press: "Shift+ArrowRight", does: ["在列名上：加宽这一列", "On a name: makes the column wider"] }, { press: "Shift+Enter", does: ["在列名上：宽度合乎内容", "On a name: fits the column to what it holds"] }, { press: "Shift+F10", does: ["这一行的操作", "What one can do with the row"] },
  ],
  states: {
    rest: ["项目、层级和列", "Projects, levels and columns"], sorted: ["按一列排序", "Ordered by a column"], wide: ["很多列，横向滚动，标题不动", "Many columns: it scrolls sideways and the title stays"], cut: ["截断的格子，停留时显示全文", "A cell that is cut shows itself in full"],
    chosen: ["选了几行", "Some rows are chosen"], long: ["一万行", "Ten thousand rows"], narrow: ["窄处是列表", "A list in a narrow place"], empty: ["没有内容", "Nothing there"],
  },
}, ui => {
  const { host } = ui, key = `table:${ui.props.peek().place}`, found = host.keep.read(key);
  const root = createRef<HTMLElement>(), { em, room, high, watch } = filling(ui, root, LEAST_HIGH);
  const look = state<Look>(isLook(found) ? found : { widths: {}, order: [] }), edges = state<"none" | "start" | "end" | "both">("none");
  const stay: RowStay = { current: null, top: null, focused: false }, keep = () => { host.keep.write(key, look.peek()); };
  let begun = false;
  ui.drawn(() => { if (!begun && root.current) { begun = true; watch(); } });
  return props => {
    const narrow = room.value > 0 && room.value < NARROW;
    return createElement("div", { ...ui.at(undefined, { narrow, edges: narrow ? undefined : edges.value, opens: props.onOpen !== undefined, dense: props.dense }), ref: root },
      narrow
        /* A narrow row shows its last facts, and of a table a day or a number tells more than a word. */
        ? list({ ...props, facts: props.facts.toSorted((a, b) => Number(a.end ?? false) - Number(b.end ?? false)), sort: undefined, order: undefined, stay } as unknown as ListProps<Row>)
        : [
            createElement(DenseTable, { key: "dense", outer: ui.props as Live<DenseGiven>, at: ui.at, idOfUi: ui.id, say: ui.say, em, high, look, edges, stay, keep }),
            createElement("i", { ...ui.at("more"), key: "more", "aria-hidden": "true" }),
          ]);
  };
});

export type TableProps<T> = Entries<T> & { readonly chosen?: State<ReadonlySet<string>> | undefined; readonly sort?: State<Sort> | undefined; readonly order?: State<readonly string[]> | undefined;
  /** What stands above the first column where the names of the rows aren't titles, such as days. */
  readonly titleName?: Words | undefined };
/** The table with the type of its rows. */
export const table = <T, const F extends Fact<T> = Fact<T>>(props: TableProps<T> & { readonly facts: readonly (F & CheckedFacts<T, F>)[] }): Child => createElement(Table, props as unknown as TableProps<Row>);
