import { createElement, createRef } from "preact";
import { component, derived, state, type Child, type Live, type State, type Ui } from "../../component.ts";
import { drawCell, entryProps, isNothing, type Entries, type Row } from "../../entries.ts";
import { hint, isCut } from "../../hint.ts";
import { named } from "../../named.ts";
import { needing } from "../../needs.ts";
import { standing, type Line } from "../../outline.ts";
import { moveKeys } from "../../rowkeys.ts";
import { rowset, type RowStay } from "../../rowset.ts";
import { s } from "../../schema.ts";
import { steady } from "../../steady.ts";
import { stem, stemming, stems } from "../../stem.ts";
import { PATH_PX, whereabouts } from "../../whereabouts.ts";
import { fill, inLanguage, type Language, type Words } from "../../words.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

/** Lengths in letters, so that larger type makes fewer columns instead of a shorter name. */
const LEAST_NAME = 20.6, GAP = 1, SLIM = 34, TEXT_PX = 16;
const WORDS = {
  count: ["{count} 项", "{count}"], counts: ["{count} 项，已完成 {done} 项", "{count}, {done} finished"], rest: ["已完成 {count} 项", "{count} finished"],
  under: ["标题下：{names}", "Below the title: {names}"], title: ["标题", "Title"], unread: ["未读", "Unread"], more: ["更多", "More"],
} as const satisfies Record<string, Words>;

type How = Pick<Entries<Row>, "name" | "title" | "sign" | "after" | "more" | "belongs" | "facts" | "unread" | "actions"> & { readonly beside: number; readonly slim: boolean; readonly picks: boolean; /** Nothing points at a row here, so what one can do stays in sight. */ readonly finger: boolean };
type Doing = {
  readonly at: Ui<{}, {}>["at"];
  readonly language: Live<Language>;
  heading(line: Line<Row>): Child;
  fold(line: Line<Row>): void;
  actions(line: Line<Row>): void;
};
type Inside = { readonly line: Line<Row>; readonly chosen: boolean | null; readonly asked: boolean; readonly how: How; readonly doing: Doing };
type Outside = Inside & { readonly index: number; readonly away: number | null; readonly stop: boolean };

/** What stands in a line. What reads a signal is drawn again only when that or one of its properties is another, and everything here reads the language. */
function Cells({ line, chosen, asked, how, doing }: Inside) {
  const { at } = doing, language = doing.language.value, say = (words: Words) => inLanguage(words, language), { kind, row } = line, unread = row !== null && how.unread?.(row) === true;
  const cell = (part: string, ...kids: unknown[]) => createElement("div", { ...at(part), role: "gridcell" }, ...kids as Child[]);
  const begin = stem(line, { fold: doing.fold, picks: how.picks, chosen, sign: how.sign });
  if (kind === "group") return cell("name", begin, createElement("span", at("heading"), say(line.group!.name)), createElement("span", at("counts"), line.group!.more !== undefined ? drawCell(say, line.group!.more) : say(fill(line.done ? WORDS.counts : WORDS.count, { count: line.count, done: line.done }))), doing.heading(line));
  if (kind === "rest") return cell("name", begin, createElement("span", at("words"), say(fill(line.said ?? WORDS.rest, { count: line.count }))));
  const { facts, beside, slim, finger } = how, below = facts.length - beside, drawn = facts.map(fact => fact.draw(row));
  const after = how.after?.(row), belongs = how.belongs?.(row, line.apart), more = how.more?.(row), actions = how.actions?.(row) ?? [], single = actions.length === 1 ? actions[0] : undefined;
  const act = (words: "unfold" | "shown") => single && createElement(UnfoldingAction, { icon: single.icon, label: single.label, onPress: single.onPress, tone: single.tone, pressed: single.pressed, blocked: single.blocked, words, toward: "start" });
  const limit = 2 - Number(!isNothing(after)) - Number(!isNothing(belongs));
  const visible = new Set(drawn.flatMap((one, index) => isNothing(one) ? [] : [index]).reverse().slice(0, limit));
  const under = facts.slice(0, below).flatMap((fact, place) => isNothing(drawn[place]) ? [] : [createElement("span", { ...at("fact", { extra: !visible.has(place) }), key: fact.id }, createElement("span", { ...at("fact-name"), "data-unseen": fact.named ? undefined : "" }, say(fact.name), " "), drawCell(say, drawn[place]))]);
  return [
    createElement("div", { ...at("name"), role: "gridcell" }, begin,
      createElement("span", at("words"), unread && createElement("span", { class: "orbit", "data-unseen": "" }, say(WORDS.unread), " "), ...named({ name: how.name, title: how.title, after: slim ? undefined : () => after }, row, say, at("after")) as Child[])),
    facts.slice(below).map((fact, place) => {
      const value = drawn[below + place];
      return createElement("div", { ...at("cell", { end: fact.end === true, extra: !visible.has(below + place) }), key: fact.id, role: "gridcell", "data-fact": fact.id }, isNothing(value) ? null : drawCell(say, value));
    }),
    how.actions && !(slim && finger && actions.length < 2) && createElement("div", { ...at("actions"), role: "gridcell" }, actions.length > 1 ? createElement(UnfoldingAction, { icon: "ellipsis", label: WORDS.more, words: "icon", toward: "start", pressed: asked, onPress: () => doing.actions(line) }) : act("unfold")),
    (slim && !isNothing(after) || !isNothing(belongs) || under.length > 0 || slim && finger && single) && cell("under",
      slim && !isNothing(after) && createElement("span", at("after"), drawCell(say, after)),
      !isNothing(belongs) && createElement("span", at("fact"), drawCell(say, belongs)), under, slim && finger && act("shown")),
    !isNothing(more) && cell("more", drawCell(say, more)),
  ];
}
/** Where a line stands. The focus, the place and news above change only this. */
function LineView({ index, away, stop, ...inside }: Outside) {
  const { line, chosen, how, doing } = inside, unread = line.row !== null && how.unread?.(line.row) === true;
  return createElement("div", {
    ...stemming(doing.at("line", { kind: line.kind, away: away !== null, unread, done: line.quiet, chosen: chosen === true }), "orbit-stem"), role: "row", tabIndex: stop ? 0 : -1, "data-id": line.id,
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
    /** Where one is in it, kept by whoever takes the list away for a while and brings it back. */
    stay: s.optional(s.own<RowStay>()),
  },
  words: WORDS,
  role: "treegrid",
  keys: [
    ...moveKeys,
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
  const { life, ground, host } = ui;
  const root = createRef<HTMLElement>(), top = createRef<HTMLElement>(), em = state(TEXT_PX), room = state(0);
  const slim = derived(() => room.value < SLIM);
  const { stay } = ui.props.peek();
  const set = rowset(ui, { guess: derived(() => Math.round(em.value * (slim.value ? 4 : ui.props.value.dense ? 1.875 : 2.25))), lid: () => (top.current?.offsetHeight ?? 0) + PATH_PX, parts: ".orbit-stem-fold", ...stay ? { stay } : {} }), { rows, steps } = set;
  const { widthOf, measure } = needing(ui, root, em, () => ui.props.peek().facts);
  const how = steady<How>(() => {
    const { name, title, sign, after, more, belongs, facts, unread, actions, chosen } = ui.props.value;
    const least = LEAST_NAME + (actions ? 2 + GAP : 0) + (chosen ? 1.75 : 0);
    return { name, title, sign, after, more, belongs, facts, unread, actions, slim: slim.value, finger: ground.win.value.matchMedia("(hover: none)").matches, picks: chosen !== undefined, beside: slim.value ? 0 : standing(facts.map(widthOf), room.value, least, GAP) };
  });
  const doing: Doing = { at: ui.at, language: host.language, fold: set.fold, actions: set.actions, heading: set.heading };
  let begun = false;
  ui.drawn(() => {
    if (!begun && root.current) {
      begun = true;
      hint(ground, life, root.current, {
        at: target => target.closest<HTMLElement>(".orbit-list-after, .orbit-list-fact"),
        text: part => isCut(part) ? part.textContent!.slice(part.querySelector("[data-unseen]")?.textContent?.length ?? 0) : null,
      });
      life.size(root.current, ({ width }) => { const size = parseFloat(ground.win.peek().getComputedStyle(root.current!).fontSize); em.value = size; room.value = Math.floor(width / size * 10) / 10; });
    }
    set.settle();
    measure();
  });

  return ({ label, name, heads, empty, chosen, facts, onOpen }) => {
    const list = set.lines.value, { above, below } = rows.span.value, here = steps.here(), { beside } = how.value, template = facts.slice(facts.length - beside), hidden = facts.slice(0, facts.length - beside);
    const guard = (ref: typeof steps.before) => createElement("i", { ...ui.at("guard"), ref, tabIndex: list.length ? 0 : -1, "aria-hidden": "true", onFocus: steps.onGuard });
    const join = (at: 0 | 1) => hidden.map(fact => fact.name[at]).join(at ? ", " : "、");
    return createElement("div", {
      ...stemming(ui.at(undefined, { opens: onOpen !== undefined, dense: ui.props.value.dense }), "orbit-stems"), ...stems({ folds: set.foldable.value, signs: how.value.sign !== undefined, picks: how.value.picks, slim: slim.value }), ref: root, role: "treegrid", "aria-labelledby": ui.id("label"), "aria-rowcount": list.length + 1, "aria-multiselectable": chosen ? true : undefined,
      style: { "--orbit-columns": ["minmax(0, 1fr)", ...template.map(fact => `${widthOf(fact)}em`), ...how.value.actions ? ["var(--orbit-target)"] : []].join(" ") },
      ...set.on,
    },
    createElement("span", { ...ui.at("label"), id: ui.id("label"), hidden: true }, ui.say(label)),
    guard(steps.before),
    createElement("div", { ...ui.at("top"), ref: top },
      createElement("div", { ...ui.at("heads"), role: "row", "aria-rowindex": 1, "data-unseen": heads && beside > 0 && list.length ? undefined : "" },
        createElement("div", { ...ui.at("head"), role: "columnheader" }, ui.say("title"), hidden.length > 0 && createElement("span", ui.at("hidden"), ui.say(fill(WORDS.under, { names: [join(0), join(1)] })))),
        template.map(fact => createElement("div", { ...ui.at("head", { end: fact.end === true }), key: fact.id, role: "columnheader", ...heads ? { "data-fact": fact.id } : {} }, ui.say(fact.name)))),
      createElement("div", ui.at("path"), whereabouts(set, name, ui.say))),
    createElement("div", { ...ui.at("body"), ref: rows.body, role: "rowgroup" },
      createElement("i", { ...ui.at("fill"), key: "\nabove", ref: rows.above, "aria-hidden": "true", style: { blockSize: `${above}px` } }),
      set.drawn().map(({ index, away }) => { const line = list[index]!; return createElement(LineView, { key: line.id, line, index, away, stop: index === here, chosen: chosen && line.row !== null ? chosen.value.has(line.id) : null, asked: set.asked.value === line.id, how: how.value, doing }); }),
      createElement("i", { ...ui.at("fill"), key: "\nbelow", ref: rows.below, "aria-hidden": "true", style: { blockSize: `${below}px` } }), ui.props.value.moves && createElement("i", { class: "orbit-stems-tail", "aria-hidden": "true" })),
    !list.length && createElement("div", ui.at("empty"), drawCell(ui.say, empty)),
    guard(steps.after), set.notice());
  };
});

export type ListProps<T> = Entries<T> & { readonly heads?: boolean | undefined; readonly chosen?: State<ReadonlySet<string>> | undefined; readonly stay?: RowStay | undefined };
/** The list with the type of its rows, so that every fact knows what it draws. */
export const list = <T>(props: ListProps<T>): Child => createElement(List, props as unknown as ListProps<Row>);
