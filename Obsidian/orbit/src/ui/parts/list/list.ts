import { createElement, createRef } from "preact";
import { component, derived, state, type Child, type State } from "../../component.ts";
import { entryAction, entryGrid, entryName, entryWords, factCell, groupCount, inlineFact, moreActions, type EntryCells, type EntryLayout } from "../../entry-grid.ts";
import { drawCell, entryProps, isNothing, type Cell, type Entries, type Fact, type Row } from "../../entries.ts";
import { cutWords, hint } from "../../hint.ts";
import { needing, TEXT_PX, type CheckedFacts } from "../../needs.ts";
import { standing } from "../../outline.ts";
import { moveKeys } from "../../rowkeys.ts";
import { rowset, type RowStay } from "../../rowset.ts";
import { s } from "../../schema.ts";
import { steady } from "../../steady.ts";
import { foldSign, stem, stemming, stems } from "../../stem.ts";
import { PATH_PX, whereabouts } from "../../whereabouts.ts";
import { fill, inLanguage, type Words } from "../../words.ts";

/** Lengths in letters, so that larger type makes fewer columns instead of a shorter name. */
const LEAST_NAME = 20.6, GAP = 1.1429, SLIM = 34, WIDE_PX = 600, SIGNS = 3, SAMPLE = 50, SIGN_EM = 2, DAY_PX = 180;
/** What gives way in a narrow place shows itself in full to whoever points at it. */
const CUT = ".orbit-list-words, .orbit-list-after, .orbit-list-belongs, .orbit-list-cell, .orbit-list-fact, .orbit-list-heading, .orbit-list-counts";
const WORDS = { ...entryWords, under: ["标题下：{names}", "Below the title: {names}"] } as const satisfies Record<string, Words>;

type How = EntryLayout & Pick<Entries<Row>, "more"> & { readonly below: number; readonly columns: readonly Fact<Row>[]; readonly signs: number; readonly slim: boolean; readonly finger: boolean; readonly opens: boolean };

/** What stands in a line. What reads a signal is drawn again only when that or one of its properties is another, and everything here reads the language. */
function Cells({ line, chosen, asked, how, doing }: EntryCells<How>) {
  const { at } = doing, language = doing.language.value, say = (words: Words) => inLanguage(words, language), { kind, row } = line;
  const cell = (part: string, ...kids: unknown[]) => createElement("div", { ...at(part), role: "gridcell" }, ...kids as Child[]);
  const { facts, below, columns, slim, finger } = how, phone = slim && finger;
  const begin = stem(line, { fold: phone && kind === "row" ? undefined : doing.fold, picks: how.picks, chosen, sign: how.sign });
  if (kind === "group") return cell("name", begin, createElement("span", at("heading"), say(line.group!.name)), createElement("span", at("counts"), groupCount(line, say)), doing.heading(line));
  if (kind === "rest") return cell("name", begin, createElement("span", at("words"), say(fill(line.said ?? WORDS.rest, { count: line.count }))));
  const told = facts.slice(0, below).flatMap(fact => {
    const place = fact.below?.(row);
    if (place === "omit") return [];
    const words = fact.draw(row);
    return isNothing(words) ? [] : [{ fact, words, spare: place === "spare" }];
  });
  const after = how.after?.(row), belongs = how.belongs?.(row, line.apart), more = how.more?.(row), actions = how.actions?.(row) ?? [];
  const quiet = [["after", after], ["belongs", belongs]].flatMap(([part, words]) => isNothing(words as Child) ? [] : [createElement("span", { ...at(part as string), key: part as string }, drawCell(say, words as Child))]);
  /** The first acts are signs, the others wait behind one more. Under a finger a held row opens them, and only a row that opens nothing shows the sign for them. */
  const shows = Boolean(how.actions) && !(finger && how.opens), direct = !shows ? [] : actions.length <= how.signs ? actions : actions.slice(0, how.signs - 1);
  let edge = columns.length + 2;
  const cells = facts.slice(below).map(fact => {
    const words = fact.draw(row), column = columns.indexOf(fact) + 2, blank = isNothing(words);
    if (!blank && column > 1) edge = Math.min(edge, column);
    return factCell(at, fact, blank ? null : drawCell(say, words), column);
  });
  const span = edge > 2 ? { gridColumnEnd: String(edge) } : undefined;
  const acts = shows && createElement("div", { ...at("actions", { asked }), key: "\nactions", role: "gridcell", style: finger ? undefined : span },
    direct.map(action => entryAction(action, action.id)),
    actions.length > direct.length && moreActions(doing, line, asked, "\nmore"));
  const name = (alone: boolean) => createElement("div", { ...at("name", { acts: Boolean(acts) && !finger && alone }), role: "gridcell", style: span, "aria-colspan": span && edge - 1 }, begin,
    createElement("span", at("words"), ...entryName(row, how, say, doing.host)), !slim && quiet);
  const shown = ({ fact, words }: { readonly fact: Fact<Row>; readonly words: Cell }, last = false) => inlineFact(at, say, fact, words, last);
  if (!slim) {
    return [
      name(true), cells,
      acts, !isNothing(more) && cell("more", createElement("span", { class: "orbit" }, drawCell(say, more))),
      told.length > 0 && cell("under", told.map(one => shown(one))),
    ];
  }
  /** One line stands below the name: what ends a row elsewhere, such as a day, comes first and whole, then the quiet words. */
  const end = told.findLast(({ fact }) => fact.end), rest = told.filter(one => one !== end);
  const first = quiet.length ? undefined : rest.findLast(one => !one.spare) ?? rest.at(-1);
  const second = [...quiet, first && shown(first), phone && line.open !== null && foldSign(line, doing.fold)].filter(one => !isNothing(one));
  /** A day alone needs no line of its own: it ends the first one. What is longer, such as who wrote and when, would take the words of the name. */
  const under = end && (second.length || end.fact.width > DAY_PX) ? [shown(end, true), ...second] : second;
  return [name(!under.length), !under.length && end && cell("end", shown(end, true)), under.length > 0 && cell("under", under), acts, !isNothing(more) && cell("more", createElement("span", { class: "orbit" }, drawCell(say, more)))];
}
/** Where a line stands. The focus, the place and news above change only this. */
export const List = component({
  id: "list",
  name: ["列表", "List"],
  purpose: ["一行一条，行高相同：状态、名字，右边是对齐的几列信息；窄处名字下面最多写两项。从不横向滚动，再长也只画看得见的行。", "One line of one height for each item: its sign and its name, and at the right its facts in columns; in a narrow place two of them at most below the name. It never scrolls sideways and draws only what is seen, however long it is."],
  props: {
    ...entryProps,
    stay: s.optional(s.own<RowStay>()),
    /** The names of the columns stand above them. */
    heads: s.preset(s.flag(), false),
    preview: s.preset(s.flag(), false),
    /** With it, rows can be chosen: Space, a click on the ring, Shift for a range. */
    chosen: s.optional(s.bound(s.own<ReadonlySet<string>>())),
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
  const finger = derived(() => ground.win.value.matchMedia("(hover: none)").matches);
  const slim = derived(() => room.value < SLIM || finger.value && ground.win.value.innerWidth < WIDE_PX);
  const stay = ui.props.peek().stay;
  const set = rowset(ui, { guess: derived(() => Math.round(em.value * (slim.value ? 4 : ui.props.value.dense ? 2 : 2.5714))), lid: () => (top.current?.offsetHeight ?? 0) + PATH_PX, parts: ".orbit-stem-fold", ...stay ? { stay } : {} });
  const { widthOf, measure } = needing(ui, root, em, () => ui.props.peek().facts);
  const signs = derived(() => {
    const { actions, rows, onOpen } = ui.props.value;
    if (!actions || finger.value && onOpen) return 0;
    const quarter = room.value ? Math.max(1, Math.floor(room.value / 4 / SIGN_EM)) : SIGNS + 1;
    const most = Math.max(1, ...rows.slice(0, SAMPLE).map(row => actions(row)?.length ?? 0));
    return Math.min(most, SIGNS + 1, slim.value && finger.value ? 1 : quarter);
  });
  const used = steady(() => ui.props.value.facts.filter(fact => widthOf(fact) > 0));
  const below = derived(() => {
    const { facts, chosen } = ui.props.value;
    if (slim.value) return facts.length;
    const least = LEAST_NAME + (chosen && !finger.value ? 1.75 : 0) + signs.value * SIGN_EM;
    const count = standing(used.value.map(widthOf), room.value, least, GAP);
    return count === used.value.length ? 0 : facts.indexOf(used.value[used.value.length - count - 1]!) + 1;
  });
  const columns = steady(() => ui.props.value.facts.slice(below.value).filter(fact => widthOf(fact) > 0));
  const how = steady<How>(() => {
    const { name, title, sign, after, more, belongs, facts, unread, actions, chosen, formatted, onOpen } = ui.props.value;
    return { name, title, sign, after, more, belongs, facts, unread, actions, formatted, signs: signs.value, slim: slim.value, finger: finger.value, opens: onOpen !== undefined, picks: chosen !== undefined, below: below.value, columns: columns.value };
  });
  const grid = entryGrid(set, ui.at, host.language, how, Cells, true);
  let begun = false;
  ui.drawn(() => {
    if (!begun && root.current) {
      begun = true;
      hint(ground, life, root.current, {
        at: target => target.closest<HTMLElement>(CUT) ?? (target.matches(".orbit-list-line:focus-visible") ? target.querySelector<HTMLElement>(".orbit-list-words") : null),
        text: cutWords,
      });
      life.size(root.current, ({ width }) => {
        const size = parseFloat(ground.win.peek().getComputedStyle(root.current!).fontSize);
        if (size !== em.peek()) { em.value = size; measure(); }
        room.value = Math.floor(width / size * 10) / 10;
      });
      const size = parseFloat(ground.win.peek().getComputedStyle(root.current).fontSize);
      if (size > 0) { em.value = size; room.value = Math.floor(root.current.getBoundingClientRect().width / size * 10) / 10; measure(); }
    }
    set.settle();
    measure();
  });
  ui.life.effect(() => {
    void ui.host.css?.value;
    if (!root.current) return;
    const size = parseFloat(ground.win.peek().getComputedStyle(root.current).fontSize);
    if (!(size > 0)) return;
    const changed = size !== em.peek();
    em.value = size;
    room.value = Math.floor(root.current.getBoundingClientRect().width / size * 10) / 10;
    if (changed) measure();
  });

  return ({ label, name, heads, preview, empty, chosen, facts, onOpen }) => {
    const list = set.lines.value, { before, body, after } = grid(chosen, ui.props.value.moves), { columns: template, below, signs, finger } = how.value, hidden = facts.slice(0, below);
    const join = (at: 0 | 1) => hidden.map(fact => fact.name[at]).join(at ? ", " : "、");
    return createElement("div", {
      ...stemming(ui.at(undefined, { opens: onOpen !== undefined, dense: ui.props.value.dense, preview }), "orbit-stems"),
      ...stems({ folds: set.foldable.value, signs: how.value.sign !== undefined, picks: how.value.picks, picked: (chosen?.value.size ?? 0) > 0, slim: slim.value },
        { "--orbit-acts": String(signs), "--orbit-columns": ["minmax(0, 1fr)", ...template.map(fact => `${widthOf(fact)}em`), ...signs && finger ? ["calc(var(--orbit-acts) * var(--orbit-act))"] : []].join(" ") }),
      ref: root, role: "treegrid", "aria-labelledby": ui.id("label"), "aria-rowcount": list.length + 1, "aria-multiselectable": chosen ? true : undefined,
      ...set.on,
    },
    createElement("span", { ...ui.at("label"), id: ui.id("label"), hidden: true }, ui.say(label)),
      before,
    createElement("div", { ...ui.at("top"), ref: top },
      createElement("div", { ...ui.at("heads"), role: "row", "aria-rowindex": 1, "data-unseen": heads && template.length > 0 && list.length ? undefined : "" },
        createElement("div", { ...ui.at("head"), role: "columnheader" }, ui.say("title"), hidden.length > 0 && createElement("span", ui.at("hidden"), ui.say(fill(WORDS.under, { names: [join(0), join(1)] })))),
        template.map(fact => createElement("div", { ...ui.at("head", { end: fact.end === true }), key: fact.id, role: "columnheader", ...heads ? { "data-fact": fact.id } : {} }, ui.say(fact.name)))),
      createElement("div", ui.at("path"), whereabouts(set, name, ui.say))),
      body,
    !list.length && createElement("div", ui.at("empty"), drawCell(ui.say, empty)),
      after, set.notice());
  };
});

export type ListProps<T> = Entries<T> & { readonly stay?: RowStay | undefined; readonly heads?: boolean | undefined; readonly preview?: boolean | undefined; readonly chosen?: State<ReadonlySet<string>> | undefined };
/** The list with the type of its rows, so that every fact knows what it draws. */
export const list = <T, const F extends Fact<T> = Fact<T>>(props: ListProps<T> & { readonly facts: readonly (F & CheckedFacts<T, F>)[] }): Child => createElement(List, props as unknown as ListProps<Row>);
