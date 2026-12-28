import { createElement, createRef } from "preact";
import { component, derived, state, type Child, type Live, type State, type Ui } from "../../component.ts";
import { drawCell, entryProps, isNothing, type Entries, type Row } from "../../entries.ts";
import { folding } from "../../folds.ts";
import { Icon } from "../../icon.ts";
import { openLayer } from "../../layers.ts";
import { long } from "../../long.ts";
import { outline, pathOf, standing, type Line } from "../../outline.ts";
import { s } from "../../schema.ts";
import { steady } from "../../steady.ts";
import { walk } from "../../walk.ts";
import { fill, inLanguage, type Language, type Words } from "../../words.ts";
import { Toolbar } from "../toolbar/toolbar.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

/** Lengths in letters, so that larger type makes fewer columns instead of a shorter name. */
const LEAST_NAME = 20.6, GAP = 1, SLIM = 34, SIDE_PX = 8, TEXT_PX = 16, PATH_PX = 30;
const CONTROL = 'button, a, input, select, textarea, [role="button"], [role="link"], [contenteditable="true"]';
const WORDS = {
  count: ["{count} 项", "{count}"], counts: ["{count} 项，已完成 {done} 项", "{count}, {done} finished"], rest: ["已完成 {count} 项", "{count} finished"],
  under: ["标题下：{names}", "Below the title: {names}"], title: ["标题", "Title"], unread: ["未读", "Unread"], more: ["更多", "More"], fresh: ["上面有 {count} 条新的", "{count} new above"],
} as const satisfies Record<string, Words>;

type How = Pick<Entries<Row>, "name" | "title" | "sign" | "after" | "more" | "belongs" | "facts" | "unread" | "actions"> & { readonly beside: number; readonly slim: boolean; readonly picks: boolean; readonly opens: boolean };
type Doing = {
  readonly at: Ui<{}, {}>["at"];
  readonly language: Live<Language>;
  fold(line: Line<Row>): void;
  pick(line: Line<Row>, range: boolean): void;
  actions(line: Line<Row>): void;
};
type Inside = { readonly line: Line<Row>; readonly chosen: boolean | null; readonly asked: boolean; readonly how: How; readonly doing: Doing };
type Outside = Inside & { readonly index: number; readonly away: number | null; readonly stop: boolean };

/** What stands in a line. What reads a signal is drawn again only when that or one of its properties is another, and everything here reads the language. */
function Cells({ line, chosen, asked, how, doing }: Inside) {
  const { at } = doing, language = doing.language.value, say = (words: Words) => inLanguage(words, language), { kind, row } = line, unread = row !== null && how.unread?.(row) === true;
  const cell = (part: string, ...kids: unknown[]) => createElement("div", { ...at(part), role: "gridcell" }, ...kids as Child[]);
  const foldable = line.open !== null && createElement("span", { ...at("fold"), onClick: () => doing.fold(line) }, createElement(Icon, { name: "chevron-right" }));
  if (kind === "group") return cell("name", foldable, createElement("span", at("heading"), say(line.group!.name)), createElement("span", at("counts"), line.group!.more !== undefined ? drawCell(say, line.group!.more) : say(fill(line.done ? WORDS.counts : WORDS.count, { count: line.count, done: line.done }))));
  if (kind === "rest") return cell("name", foldable, createElement("span", at("words"), say(fill(WORDS.rest, { count: line.count }))));
  const { facts, beside, picks, slim } = how, below = facts.length - beside, drawn = facts.map(fact => fact.draw(row));
  const belongs = line.apart ? how.belongs?.(row) : null, after = how.after?.(row), more = how.more?.(row), actions = how.actions?.(row) ?? [], single = actions.length === 1 ? actions[0] : undefined;
  const act = (words: "unfold" | "shown") => single && createElement(UnfoldingAction, { icon: single.icon, label: single.label, onPress: single.onPress, tone: single.tone, pressed: single.pressed, blocked: single.blocked, words, toward: "start" });
  const under = facts.slice(0, below).flatMap((fact, place) => isNothing(drawn[place]) ? [] : [createElement("span", { ...at("fact"), key: fact.id }, createElement("span", { ...at("fact-name"), "data-unseen": fact.named ? undefined : "" }, say(fact.name), " "), drawCell(say, drawn[place]))]);
  return [
    cell("name", foldable,
      picks && createElement("span", { ...at("pick"), "data-pick": "", "aria-hidden": "true" }, chosen && createElement(Icon, { name: "check" })),
      how.sign && createElement("span", at("sign"), how.sign(row)),
      createElement("span", at("words"), unread && createElement("span", { class: "orbit", "data-unseen": "" }, say(WORDS.unread), " "), how.title ? drawCell(say, how.title(row)) : how.name(row), !isNothing(after) && createElement("span", at("after"), drawCell(say, after)))),
    facts.slice(below).map((fact, place) => createElement("div", { ...at("cell", { end: fact.end === true }), key: fact.id, role: "gridcell" }, drawCell(say, drawn[below + place]))),
    how.actions && !(slim && actions.length < 2) && createElement("div", { ...at("actions"), role: "gridcell" }, actions.length > 1 ? createElement(UnfoldingAction, { icon: "ellipsis", label: WORDS.more, words: "icon", toward: "start", open: asked, onPress: () => doing.actions(line) }) : act("unfold")),
    (!isNothing(belongs) || under.length > 0 || slim && single) && cell("under", !isNothing(belongs) && createElement("span", at("fact"), drawCell(say, belongs)), under, slim && act("shown")),
    !isNothing(more) && cell("more", drawCell(say, more)),
  ];
}
/** Where a line stands. The focus, the place and news above change only this. */
function LineView({ index, away, stop, ...inside }: Outside) {
  const { line, chosen, how, doing } = inside, unread = line.row !== null && how.unread?.(line.row) === true;
  return createElement("div", {
    ...doing.at("line", { kind: line.kind, away: away !== null, unread, done: line.kind === "row" && line.done > 0, chosen: chosen === true }), role: "row", tabIndex: stop ? 0 : -1, "data-id": line.id,
    "aria-level": line.level + 1, "aria-posinset": line.position, "aria-setsize": line.of, "aria-rowindex": index + 2, "aria-expanded": line.open ?? undefined, "aria-selected": chosen ?? undefined,
    style: { "--orbit-level": line.depth, insetBlockStart: away === null ? null : `${away}px` },
  }, createElement(Cells, inside));
}

export const List = component({
  id: "list",
  name: ["列表", "List"],
  purpose: ["一行一条，像目录：名字在前，日期和人对齐在后，放不下的写到名字下面。从不横向滚动，再长也只画看得见的行。", "One line for each item, like a table of contents: the name first, dates and people lined up behind it, and what has no room below the name. It never scrolls sideways and draws only what is seen, however long it is."],
  props: {
    ...entryProps,
    /** The names of the columns stand above them. */
    heads: s.preset(s.flag(), false),
    /** With it, rows can be chosen: Space, a click on the ring, Shift for a range. */
    chosen: s.optional(s.bound(s.own<ReadonlySet<string>>())),
  },
  words: WORDS,
  role: "treegrid",
  keys: [
    { press: "ArrowDown", does: ["下一行", "Next row"] }, { press: "ArrowUp", does: ["上一行", "Row before"] },
    { press: "ArrowRight", does: ["展开，再按到下一级", "Opens it, then goes one level down"] }, { press: "ArrowLeft", does: ["收起，再按到上一级", "Collapses it, then goes one level up"] },
    { press: "Home", does: ["第一行", "First row"] }, { press: "End", does: ["最后一行", "Last row"] }, { press: "PageDown", does: ["往下一屏", "One view further"] }, { press: "PageUp", does: ["往上一屏", "One view back"] },
    { press: "Enter", does: ["打开这一行", "Opens the row"] }, { press: " ", does: ["选中或取消，可多选时", "Chooses it, where several can be chosen"] },
    { press: "Tab", does: ["到这一行里能操作的地方，再到列表之后", "To what can be used in this row, then past the list"] }, { press: "Shift+F10", does: ["这一行的操作", "What one can do with the row"] },
  ],
  states: {
    rest: ["目录：分组、层级和对齐的日期", "A table of contents: headings, levels and dates in line"], unread: ["未读的条目", "Unread entries"], done: ["已完成的收成一行", "Finished ones in one line"],
    apart: ["上级不在这里，就写出来", "What it is a part of is said when that is not here"], chosen: ["选了几行", "Some rows are chosen"], found: ["搜索结果，带原文", "Search hits with their passage"],
    narrow: ["窄处：信息写到名字下面", "In a narrow place facts stand below the name"], long: ["一万行", "Ten thousand rows"], empty: ["没有内容", "Nothing there"],
  },
}, ui => {
  const { life, ground, host } = ui, { folds, set } = folding(host, ui.props.peek().place);
  const root = createRef<HTMLElement>(), top = createRef<HTMLElement>(), em = state(TEXT_PX), room = state(0), asked = state<string | null>(null), news = state(0);
  const shape = steady(() => { const { rows, id, parent, group, groups, done } = ui.props.value; return { rows, id, parent, group, groups, done }; });
  let before = new Map<string, Line<Row>>();
  const lines = derived(() => { const list = outline(shape.value, folds.value, before); before = new Map(list.map(line => [line.id, line])); return list; });
  const foldable = derived(() => lines.value.some(line => line.open !== null));
  const slim = derived(() => room.value < SLIM);
  const how = steady<How>(() => {
    const { name, title, sign, after, more, belongs, facts, unread, actions, chosen, onOpen } = ui.props.value;
    const least = LEAST_NAME + (actions ? 2 + GAP : 0) + (chosen ? 1.75 : 0);
    return { name, title, sign, after, more, belongs, facts, unread, actions, slim: slim.value, picks: chosen !== undefined, opens: onOpen !== undefined, beside: standing(facts.map(fact => fact.width / TEXT_PX), room.value, least, GAP) };
  });
  const keys = derived(() => lines.value.map(line => line.id));
  const rows = long(ui, keys, { guess: derived(() => Math.round(em.value * (slim.value ? 4 : 2.25))), lid: () => (top.current?.offsetHeight ?? 0) + PATH_PX });
  const fold = (line: Line<Row>) => { if (line.open !== null) set(line.id, !line.open); };
  const lineOf = (id: string) => lines.peek()[rows.index(id)];
  const enter = (id: string, beside: boolean) => { const line = lineOf(id); if (!line) return; if (line.row === null) fold(line); else ui.props.peek().onOpen?.(line.row, beside); };

  let from: string | null = null;
  const pick = (line: Line<Row>, range: boolean) => {
    const { chosen } = ui.props.peek(), list = lines.peek(), start = range && from !== null ? rows.index(from) : -1, end = rows.index(line.id);
    if (!chosen || line.row === null) return;
    const next = new Set(chosen.peek());
    if (start >= 0) for (const one of list.slice(Math.min(start, end), Math.max(start, end) + 1)) { if (one.row !== null) next.add(one.id); }
    else { if (!next.delete(line.id)) next.add(line.id); from = line.id; }
    chosen.value = next;
  };
  const steps = walk(ui, rows, lines, {
    fold: set,
    enter: (id, event) => enter(id, event.metaKey || event.ctrlKey),
    key(event, id) {
      const { chosen } = ui.props.peek(), line = lineOf(id);
      if (!line) return false;
      if (event.key === " ") { if (chosen && line.row !== null) pick(line, false); else if (line.row === null) fold(line); return true; }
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
  const doing: Doing = {
    at: ui.at, language: host.language, pick,
    fold(line) { fold(line); steps.to(rows.index(line.id)); },
    actions(line) {
      const { actions, name } = ui.props.peek(), row = rows.element(line.id), all = line.row === null ? [] : actions?.(line.row) ?? [];
      if (!row || !all.length || asked.peek() === line.id) return;
      asked.value = line.id;
      openLayer(ground, life, {
        kind: "popover", anchor: row.querySelector("button.orbit-unfolding-action") ?? row, align: "end", onClose: () => { asked.value = null; },
        draw: layer => createElement(Toolbar, { label: [name(line.row), name(line.row)], along: "column", edge: "start", words: "shown", actions: all.map(action => ({ ...action, onPress: () => { layer.close(); return action.onPress(); } })) }),
      });
    },
  };
  const rowAt = (event: Event) => { const target = event.target as Element, row = target.closest<HTMLElement>("[data-id]"), line = row && lineOf(row.dataset.id!); return row && line ? { target, row, line } : null; };
  const onClick = (event: MouseEvent) => {
    const hit = rowAt(event);
    if (!hit || event.defaultPrevented || hit.target.closest(".orbit-list-fold")) return;
    if (hit.target.closest("[data-pick]") || event.shiftKey && ui.props.peek().chosen) return pick(hit.line, event.shiftKey);
    const control = hit.target.closest(CONTROL);
    if (control && hit.row.contains(control) || !ground.win.peek().getSelection()?.isCollapsed) return;
    enter(hit.line.id, event.metaKey || event.ctrlKey);
  };
  const onMenu = (event: MouseEvent) => { const hit = rowAt(event); if (hit?.line.row != null && ui.props.peek().actions?.(hit.line.row).length) { event.preventDefault(); doing.actions(hit.line); } };

  /** The headings and wholes of the first row that is seen, while they are not seen themselves. */
  const path = steady(() => {
    const first = rows.under.value ? lines.value[rows.first.value] : undefined, above = first ? pathOf(lines.value, rows.index, first) : [];
    return Object.fromEntries(above.map((line, at) => [at, line])) as Record<string, Line<Row>>;
  });
  let known: ReadonlySet<string> | null = null, counted: readonly Line<Row>[] | null = null, begun = false;
  ui.drawn(() => {
    if (!begun && root.current) {
      begun = true;
      life.size(root.current, ({ width }) => { const size = parseFloat(ground.win.peek().getComputedStyle(root.current!).fontSize); em.value = size; room.value = Math.floor(width / size * 10) / 10; });
    }
    steps.settle();
    if (counted === lines.peek()) return;
    counted = lines.peek();
    const now = new Set(counted.filter(line => line.kind === "row").map(line => line.row === null ? "" : ui.props.peek().id(line.row)));
    if (known && rows.under.peek()) { const old = known; news.value += counted.slice(0, rows.first.peek()).filter(line => line.row !== null && !old.has(ui.props.peek().id(line.row))).length; }
    known = now;
  });
  life.effect(() => { if (!rows.under.value) news.value = 0; });

  return ({ label, heads, empty, chosen, facts }) => {
    const list = lines.value, { from, to, above, below } = rows.span.value, here = steps.here(), stop = Math.min(to, list.length), { beside } = how.value, template = facts.slice(facts.length - beside), hidden = facts.slice(0, facts.length - beside);
    const drawn = [...here >= 0 && here < from ? [here] : [], ...Array.from({ length: Math.max(0, stop - from) }, (_, index) => from + index), ...here >= stop && list[here] ? [here] : []], stuck = Object.values(path.value);
    const guard = (ref: typeof steps.before) => createElement("i", { ...ui.at("guard"), ref, tabIndex: list.length ? 0 : -1, "aria-hidden": "true", onFocus: steps.onGuard });
    const join = (at: 0 | 1) => hidden.map(fact => fact.name[at]).join(at ? ", " : "、");
    return createElement("div", {
      ...ui.at(undefined, { folds: foldable.value, signs: how.value.sign !== undefined, picks: how.value.picks, opens: how.value.opens, slim: slim.value, dots: beside > 0 }), ref: root, role: "treegrid", "aria-labelledby": ui.id("label"), "aria-rowcount": list.length + 1, "aria-multiselectable": chosen ? true : undefined,
      style: { "--orbit-columns": ["minmax(0, 1fr)", ...template.map(fact => `${fact.width / TEXT_PX}em`), ...how.value.actions ? ["var(--orbit-target)"] : []].join(" ") },
      onKeyDown: steps.onKeyDown, onFocusIn: steps.onFocusIn, onFocusOut: steps.onFocusOut, onClick, onContextMenu: onMenu,
      onAuxClick: (event: MouseEvent) => { const hit = rowAt(event); if (event.button === 1 && hit?.line.row != null && !hit.target.closest(CONTROL)) enter(hit.line.id, true); },
    },
    createElement("span", { ...ui.at("label"), id: ui.id("label"), hidden: true }, ui.say(label)),
    guard(steps.before),
    createElement("div", { ...ui.at("top"), ref: top },
      createElement("div", { ...ui.at("heads"), role: "row", "aria-rowindex": 1, "data-unseen": heads && beside > 0 && list.length ? undefined : "" },
        createElement("div", { ...ui.at("head"), role: "columnheader" }, ui.say("title"), hidden.length > 0 && createElement("span", ui.at("hidden"), ui.say(fill(WORDS.under, { names: [join(0), join(1)] })))),
        template.map(fact => createElement("div", { ...ui.at("head", { end: fact.end === true }), key: fact.id, role: "columnheader" }, ui.say(fact.name)))),
      (stuck.length > 0 || news.value > 0) && createElement("div", { ...ui.at("path"), "aria-hidden": "true" },
        stuck.map((line, at) => [at > 0 && createElement(Icon, { key: `${line.id}/`, name: "chevron-right" }), createElement("span", { ...ui.at("step"), key: line.id, onClick: () => steps.to(rows.index(line.id)) }, line.group ? ui.say(line.group.name) : ui.props.peek().name(line.row))]),
        news.value > 0 && createElement("span", { ...ui.at("news"), onClick: () => { rows.go(0); news.value = 0; } }, createElement(Icon, { name: "arrow-up" }), ui.say(fill(WORDS.fresh, { count: news.value }))))),
    createElement("div", { ...ui.at("body"), ref: rows.body, role: "rowgroup" },
      createElement("i", { ...ui.at("fill"), key: "\nabove", ref: rows.above, "aria-hidden": "true", style: { blockSize: `${above}px` } }),
      drawn.map(index => { const line = list[index]!; return createElement(LineView, { key: line.id, line, index, away: index < from || index >= stop ? rows.top(index) : null, stop: index === here, chosen: chosen && line.row !== null ? chosen.value.has(line.id) : null, asked: asked.value === line.id, how: how.value, doing }); }),
      createElement("i", { ...ui.at("fill"), key: "\nbelow", ref: rows.below, "aria-hidden": "true", style: { blockSize: `${below}px` } })),
    !list.length && createElement("div", ui.at("empty"), drawCell(ui.say, empty)),
    guard(steps.after));
  };
});

export type ListProps<T> = Entries<T> & { readonly heads?: boolean | undefined; readonly chosen?: State<ReadonlySet<string>> | undefined };
/** The list with the type of its rows, so that every fact knows what it draws. */
export const list = <T>(props: ListProps<T>): Child => createElement(List, props as unknown as ListProps<Row>);
