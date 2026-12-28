import { createElement, createRef } from "preact";
import { component, derived, state, type Child, type Live, type State, type Ui } from "../../component.ts";
import { drag } from "../../drag.ts";
import { drawCell, entryProps, type Cell, type Entries, type Fact, type Row } from "../../entries.ts";
import { filling } from "../../filling.ts";
import { hint, isCut } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { composing, tabbable } from "../../layers.ts";
import { needing } from "../../needs.ts";
import type { Line } from "../../outline.ts";
import { rowset } from "../../rowset.ts";
import { s } from "../../schema.ts";
import { steady } from "../../steady.ts";
import { stem, stemming, stems } from "../../stem.ts";
import { PATH_PX, whereabouts } from "../../whereabouts.ts";
import { fill, inLanguage, type Language, type Words } from "../../words.ts";
import { list, type ListProps } from "../list/list.ts";
import { TITLE_LEAST, goodTitle, shares } from "./widths.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

/** By which column the rows are ordered; the title is "". Its owner orders the rows. */
export type Sort = { readonly id: string; readonly down: boolean } | null;
/** What a person has made of the columns: their widths, in pixels at a text of 16, and their order. */
type Look = { readonly widths: Readonly<Record<string, number>>; readonly order: readonly string[] };
const isLook = (value: unknown): value is Look => typeof value === "object" && value !== null && "widths" in value && typeof value.widths === "object" && "order" in value && Array.isArray(value.order);

const TEXT_PX = 16, NARROW = 34, HIGH = 2.25, LEAST_HIGH = 16, LEAST = 4, READABLE = 6.5, MOST = 80, FIT_MOST = 40, STEP = 1, TITLE = "";
const WORDS = {
  title: ["标题", "Title"], count: ["{count} 项", "{count}"], counts: ["{count} 项，已完成 {done} 项", "{count}, {done} finished"], rest: ["已完成 {count} 项", "{count} finished"], more: ["更多", "More"], unread: ["未读", "Unread"],
} as const satisfies Record<string, Words>;

type Doing = { readonly at: Ui<{}, {}>["at"]; readonly language: Live<Language>; fold(line: Line<Row>): void; actions(line: Line<Row>): void };
type How = Pick<Entries<Row>, "name" | "title" | "sign" | "after" | "unread" | "actions"> & { readonly facts: readonly Fact<Row>[]; readonly picks: boolean };
type Inside = { readonly line: Line<Row>; readonly chosen: boolean | null; readonly asked: boolean; readonly how: How; readonly doing: Doing };

/** What stands in a row. It reads the language, so it is drawn again only when that or one of its properties is another. */
function Cells({ line, chosen, asked, how, doing }: Inside) {
  const { at } = doing, language = doing.language.value, say = (words: Words) => inLanguage(words, language), { kind, row } = line;
  const title = (...kids: unknown[]) => createElement("div", { ...stemming(at("title"), "orbit-stem"), role: "gridcell" }, stem(line, { fold: doing.fold, picks: how.picks, chosen, sign: how.sign }), createElement("span", at("words"), ...kids as Child[]));
  if (kind === "group") return title(createElement("b", at("heading"), say(line.group!.name)), createElement("span", at("counts"), line.group!.more !== undefined ? drawCell(say, line.group!.more) : say(fill(line.done ? WORDS.counts : WORDS.count, { count: line.count, done: line.done }))));
  if (kind === "rest") return title(say(fill(WORDS.rest, { count: line.count })));
  const after = how.after?.(row), actions = how.actions?.(row) ?? [], [only] = actions;
  return [
    title(how.unread?.(row) && createElement("span", { class: "orbit", "data-unseen": "" }, say(WORDS.unread), " "), how.title ? drawCell(say, how.title(row)) : how.name(row), after ? createElement("span", at("after"), drawCell(say, after as Cell)) : null),
    how.facts.map(fact => createElement("div", { ...at("cell", { end: fact.end === true }), key: fact.id, role: "gridcell", "data-fact": fact.id }, drawCell(say, fact.draw(row)))),
    how.actions && createElement("div", { ...at("actions"), role: "gridcell" }, only && (actions.length === 1
      ? createElement(UnfoldingAction, { icon: only.icon, label: only.label, onPress: only.onPress, tone: only.tone, pressed: only.pressed, blocked: only.blocked, words: "icon", toward: "start" })
      : createElement(UnfoldingAction, { icon: "ellipsis", label: WORDS.more, words: "icon", toward: "start", pressed: asked, onPress: () => doing.actions(line) }))),
  ];
}
function LineView({ index, away, stop, ...inside }: Inside & { readonly index: number; readonly away: number | null; readonly stop: boolean }) {
  const { line, chosen, how, doing } = inside, row = line.kind === "row";
  return createElement("div", {
    ...doing.at("line", { kind: line.kind, away: away !== null, unread: row && how.unread?.(line.row) === true, done: row && line.done > 0, chosen: chosen === true }), role: "row", tabIndex: stop ? 0 : -1, "data-id": line.id,
    "aria-level": line.level + 1, "aria-posinset": line.position, "aria-setsize": line.of, "aria-rowindex": index + 2, "aria-expanded": line.open ?? undefined, "aria-selected": chosen ?? undefined,
    style: { "--orbit-level": line.depth, insetBlockStart: away === null ? null : `${away}px` },
  }, createElement(Cells, inside));
}

export const Table = component({
  id: "table",
  name: ["表格", "Table"],
  purpose: ["很多条目并排比较和修改：一行一样高，列宽和列的次序自己定，标题一直看得见，放不下就横向滚动。窄处自动变成列表。", "Many items beside each other, to compare and change them: rows of one height, columns as wide and in the order one wants, the title always in sight, and it scrolls sideways when they need more room. In a narrow place it is a list."],
  props: {
    ...entryProps,
    chosen: s.optional(s.bound(s.own<ReadonlySet<string>>())),
    /** With it a press on the name of a column orders by it; whoever owns the rows orders them. */
    sort: s.optional(s.bound(s.own<Sort>())),
  },
  words: WORDS,
  role: "treegrid",
  keys: [
    { press: "ArrowDown", does: ["下一行", "Next row"] }, { press: "ArrowUp", does: ["上一行；从第一行到列名", "Row before; from the first one to the names of the columns"] }, { press: "ArrowRight", does: ["展开，再按到下一级；在列名上到下一列", "Opens it, then goes one level down; on a name, the next column"] }, { press: "ArrowLeft", does: ["收起，再按到上一级；在列名上到上一列", "Collapses it, then goes one level up; on a name, the column before"] },
    { press: "Enter", does: ["打开这一行；在列名上排序", "Opens the row; on a name, orders by it"] }, { press: "F2", does: ["到这一行第一个能改的值", "Goes to the first value of the row that can be changed"] },
    { press: "Shift+ArrowRight", does: ["在列名上：加宽这一列", "On a name: makes the column wider"] }, { press: "Shift+Enter", does: ["在列名上：宽度合乎内容", "On a name: fits the column to what it holds"] }, { press: "Alt+ArrowRight", does: ["在列名上：把这一列往后移", "On a name: moves the column to the right"] },
  ],
  states: {
    rest: ["项目、层级和列", "Projects, levels and columns"], sorted: ["按一列排序", "Ordered by a column"], wide: ["很多列，横向滚动，标题不动", "Many columns: it scrolls sideways and the title stays"], cut: ["截断的格子，停留时显示全文", "A cell that is cut shows itself in full"],
    chosen: ["选了几行", "Some rows are chosen"], long: ["一万行", "Ten thousand rows"], narrow: ["窄处是列表", "A list in a narrow place"], empty: ["没有内容", "Nothing there"],
  },
}, ui => {
  const { life, ground, host } = ui, key = `table:${ui.props.peek().place}`, found = host.keep.read(key);
  const root = createRef<HTMLElement>(), view = createRef<HTMLElement>(), head = createRef<HTMLElement>(), { em, room, high, watch } = filling(ui, root, LEAST_HIGH);
  const look = state<Look>(isLook(found) ? found : { widths: {}, order: [] }), column = state(0), place = state<number | null>(null), edges = state<"none" | "start" | "end" | "both">("none");
  const facts = steady(() => { const { facts } = ui.props.value, { order } = look.value, at = (fact: Fact<Row>) => { const found = order.indexOf(fact.id); return found < 0 ? order.length : found; }; return order.length ? [...facts].sort((a, b) => at(a) - at(b)) : facts; });
  const needs = needing(ui, root, em, () => facts.peek(), 1);
  /** What a person has given a column stays as it is; the others share the place. */
  const shared = derived(() => shares(facts.value.map(fact => {
    const own = look.value.widths[fact.id], need = own === undefined ? needs.widthOf(fact) : own / TEXT_PX;
    return { need, least: own !== undefined || fact.end && fact.least === undefined ? need : Math.min(need, fact.least === undefined ? READABLE : fact.least / TEXT_PX) };
  }), room.value - (ui.props.value.actions ? HIGH : 0), { fixed: Object.keys(look.value.widths).length > 0, title: (look.value.widths[TITLE] ?? 0) / TEXT_PX }));
  const widthOf = (fact: Fact<Row>) => shared.value.facts[facts.value.indexOf(fact)] ?? fact.width / TEXT_PX, titleWidth = derived(() => shared.value.title);
  const up = () => name(column.peek())?.focus();
  const set = rowset(ui, {
    guess: derived(() => Math.round(em.value * HIGH)), lid: () => (head.current?.offsetHeight ?? 0) + PATH_PX, parts: ".orbit-stem-fold", up,
    key(event, line) { if (event.key !== "F2") return false; tabbable(set.rows.element(line.id)!)[0]?.focus(); return true; },
  }), { rows, steps } = set;
  const how = steady<How>(() => { const { name, title, sign, after, unread, actions, chosen } = ui.props.value; return { name, title, sign, after, unread, actions, facts: facts.value, picks: chosen !== undefined }; });
  const doing: Doing = { at: ui.at, language: host.language, fold: set.fold, actions: set.actions };

  const name = (index: number) => head.current?.children[index] as HTMLElement | undefined;
  const idOf = (index: number) => index === 0 ? TITLE : facts.peek()[index - 1]?.id;
  const keep = () => { host.keep.write(key, look.peek()); };
  /** From the first width that a person sets on, all of them stay as they stand now, so that nothing but his column moves. */
  const settled = () => { const { widths } = look.peek(); return Object.keys(widths).length ? widths : Object.fromEntries([[TITLE, Math.min(titleWidth.peek(), goodTitle(room.peek()))] as const, ...facts.peek().map(fact => [fact.id, widthOf(fact)] as const)].map(([id, width]) => [id, Math.round(width * TEXT_PX)])); };
  const pull = (id: string, width: number) => { look.value = { ...look.peek(), widths: { ...settled(), [id]: Math.round(Math.max(id === TITLE ? TITLE_LEAST : LEAST, Math.min(width, MOST)) * TEXT_PX) } }; };
  const now = (index: number) => index === 0 ? titleWidth.peek() : widthOf(facts.peek()[index - 1]!);
  /** As wide as the widest thing in the rows that are drawn and in its own name. */
  const fit = (index: number) => {
    const id = idOf(index), needs = [head.current, ...view.current?.querySelectorAll('[data-kind="row"]') ?? []].flatMap(row => {
      const cell = row?.children[index], range = cell?.ownerDocument.createRange();
      if (!cell || !range) return [];
      range.selectNodeContents(cell.querySelector(".orbit-table-words") ?? cell);
      return [range.getBoundingClientRect().right - cell.getBoundingClientRect().left];
    });
    if (id === undefined || !needs.length) return;
    pull(id, Math.min(FIT_MOST, Math.max(...needs) / em.peek() + 0.75));
    keep();
  };
  const shift = (index: number, to: number) => {
    const order = facts.peek().map(fact => fact.id), [id] = order.splice(index - 1, 1), at = Math.max(0, Math.min(to - 1, order.length));
    if (id === undefined || at === index - 1) return;
    order.splice(at, 0, id);
    look.value = { ...look.peek(), order };
    column.value = at + 1;
    keep();
  };
  const order = (index: number) => { const { sort } = ui.props.peek(), id = idOf(index); if (!sort || id === undefined) return fit(index); const was = sort.peek(); sort.value = was?.id !== id ? { id, down: false } : was.down ? null : { id, down: true }; };
  const show = (index: number) => { const at = name(index), box = at?.getBoundingClientRect(), frame = view.current!.getBoundingClientRect(), pinned = titleWidth.peek() * em.peek(); if (!box || index === 0) return; if (box.left < frame.left + pinned) view.current!.scrollLeft -= frame.left + pinned - box.left; else if (box.right > frame.right) view.current!.scrollLeft += box.right - frame.right; };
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
  const onKeyDown = (event: KeyboardEvent) => { const at = (event.target as HTMLElement).dataset.column; if (at === undefined) set.on.onKeyDown(event); else if (!composing(event)) onName(event, Number(at)); };

  /**
   * One gesture on the names. The line before a column is its handle: to the left the column gets wider and the title narrower, and when the title
   * can give no more the table scrolls by as much, so the line always stays under the pointer. The first line gives the title a width of its own.
   * On a name the gesture moves the column. The click that is left of a gesture given up with Escape orders nothing.
   */
  let turned: number | null = null;
  let carried = false;
  const carry = (down: PointerEvent) => {
    carried = true;
    const target = down.target as Element, edge = target.closest<HTMLElement>(".orbit-table-edge"), at = target.closest<HTMLElement>("[data-column]");
    if (!at) return null;
    const index = Number(at.dataset.column), before = look.peek(), id = idOf(index)!;
    if (edge) {
      const from = now(index), title = titleWidth.peek(), scrolled = view.current!.scrollLeft, cancel = () => { look.value = before; };
      look.value = { ...before, widths: settled() };
      if (index === 1) return { drop: keep, cancel, move(dx: number) {
        const line = Math.max(TITLE_LEAST, title + dx / em.peek());
        look.value = { ...look.peek(), widths: { ...look.peek().widths, [TITLE]: Math.round(line * TEXT_PX), [id]: Math.round(Math.max(LEAST, Math.min(MOST, from + Math.max(0, title - line))) * TEXT_PX) } };
      } };
      return { drop: keep, cancel, move(dx: number) { pull(id, from - dx / em.peek()); turned = scrolled + (now(index) - from - title + titleWidth.peek()) * em.peek(); } };
    }
    if (index === 0) return null;
    const under = (x: number) => { let to = 1; for (let next = 1; next <= facts.peek().length; next += 1) { const box = name(next)!.getBoundingClientRect(); if (x > box.left + box.width / 2) to = next + 1; } return to; };
    return { move(_dx: number, _dy: number, event: PointerEvent) { place.value = under(event.clientX); }, drop() { const to = place.peek(); place.value = null; if (to !== null) shift(index, to > index ? to - 1 : to); }, cancel() { place.value = null; } };
  };
  /** On which sides there is more than one sees. */
  const sides = () => { const at = view.current; if (!at) return; const start = at.scrollLeft > 1, end = at.scrollLeft < at.scrollWidth - at.clientWidth - 1; edges.value = start ? end ? "both" : "start" : end ? "end" : "none"; };

  let begun = false, watched: HTMLElement | null = null;
  ui.drawn(() => {
    if (!begun && root.current) { begun = true; watch(); }
    if (view.current && head.current && view.current !== watched) {
      watched = view.current;
      life.on(head.current, "pointerdown", () => { carried = false; }, { capture: true });
      drag(ground, life, head.current, carry);
      hint(ground, life, view.current, {
        at: target => target.closest<HTMLElement>(".orbit-table-cell, .orbit-table-title, .orbit-table-name"),
        text: cell => { const words = cell.querySelector<HTMLElement>(".orbit-table-words") ?? cell; return isCut(words) ? words.innerText : null; },
      });
    }
    if (view.current) {
      if (turned !== null) { view.current.scrollLeft = turned; turned = null; }
      set.settle(); needs.measure(); sides();
    }
  });

  return props => {
    const { label, empty, chosen, sort, actions } = props, list_ = set.lines.value, own = facts.value;
    if (room.value > 0 && room.value < NARROW) return createElement("div", { ...ui.at(undefined, { narrow: true }), ref: root }, list({ ...props, sort: undefined } as unknown as ListProps<Row>));
    const { above, below } = rows.span.value, here = steps.here(), width = titleWidth.value, line = place.value === null ? null : width + own.slice(0, place.value - 1).reduce((sum, fact) => sum + widthOf(fact), 0);
    const guard = (ref: typeof steps.before) => createElement("i", { ...ui.at("guard"), ref, tabIndex: list_.length ? 0 : -1, "aria-hidden": "true", onFocus: steps.onGuard });
    const names = [{ id: TITLE, name: WORDS.title as Words, end: false }, ...own];
    return createElement("div", { ...stemming(ui.at(undefined, { edges: edges.value, opens: props.onOpen !== undefined }), "orbit-stems"), ...stems({ folds: set.foldable.value, picks: chosen !== undefined, signs: how.value.sign !== undefined, slim: false }), ref: root },
      createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
      guard(steps.before),
      createElement("div", {
        ...ui.at("view"), ref: view, role: "treegrid", "aria-labelledby": ui.id("label"), "aria-rowcount": list_.length + 1, "aria-colcount": names.length, "aria-multiselectable": chosen ? true : undefined,
        style: { maxBlockSize: high.value ? `${high.value}px` : null, "--orbit-columns": [width, ...own.map(widthOf), ...actions ? [HIGH] : []].map(one => `${one}em`).join(" ") },
        ...set.on, onKeyDown, onScroll: sides,
      },
      createElement("div", { ...ui.at("head"), ref: head, role: "row", "aria-rowindex": 1 },
        names.map((one, index) => createElement("div", {
          ...ui.at("name", { end: one.end === true, first: index === 0 }), key: one.id, role: "columnheader", tabIndex: -1, "data-column": index, "aria-sort": sort?.value?.id === one.id ? sort.value.down ? "descending" : "ascending" : undefined, onClick: () => { column.value = index; if (sort && !carried) order(index); }, onFocus: () => { column.value = index; },
        },
        createElement("span", { ...ui.at("words"), ...index > 0 ? { "data-fact": one.id } : {} }, ui.say(one.name), sort?.value?.id === one.id && createElement(Icon, { name: sort.value.down ? "arrow-down" : "arrow-up" })),
        index > 0 && createElement("i", { ...ui.at("edge"), onClick: (event: Event) => event.stopPropagation(), onDblClick: () => fit(index) }))),
        line !== null && createElement("i", { ...ui.at("place"), key: "\nplace", style: { insetInlineStart: `${line}em` } })),
      createElement("div", { ...ui.at("body"), ref: rows.body, role: "rowgroup" },
        createElement("i", { ...ui.at("fill"), key: "\nabove", ref: rows.above, "aria-hidden": "true", style: { blockSize: `${above}px` } }),
        set.drawn().map(({ index, away }) => { const line = list_[index]!; return createElement(LineView, { key: line.id, line, index, away, stop: index === here, chosen: chosen && line.row !== null ? chosen.value.has(line.id) : null, asked: set.asked.value === line.id, how: how.value, doing }); }),
        createElement("i", { ...ui.at("fill"), key: "\nbelow", ref: rows.below, "aria-hidden": "true", style: { blockSize: `${below}px` } })),
      !list_.length && createElement("div", ui.at("empty"), drawCell(ui.say, empty))),
      createElement("div", { ...ui.at("path"), style: { insetBlockStart: `${head.current?.offsetHeight ?? 0}px` } }, whereabouts(set, props.name, ui.say)),
      createElement("i", { ...ui.at("more"), "aria-hidden": "true" }),
      guard(steps.after));
  };
});

export type TableProps<T> = Entries<T> & { readonly chosen?: State<ReadonlySet<string>> | undefined; readonly sort?: State<Sort> | undefined };
/** The table with the type of its rows. */
export const table = <T>(props: TableProps<T>): Child => createElement(Table, props as unknown as TableProps<Row>);
