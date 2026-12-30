import { createElement, createRef } from "preact";
import { component, derived, state, together, type Child, type Live, type State, type Ui } from "../../component.ts";
import { drag } from "../../drag.ts";
import { drawnName } from "../../entry-grid.ts";
import { assertFacts, assertWidth, drawCell, entryProps, isNothing, type Entries, type Fact, type Group, type Row, type Verdict } from "../../entries.ts";
import { filling } from "../../filling.ts";
import { foldingAt } from "../../folds.ts";
import { cutWords, hint, hintWords, isCut } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { named } from "../../named.ts";
import { claimKeys, composing, openLayer } from "../../layers.ts";
import { long, type Long } from "../../long.ts";
import type { CheckedFacts } from "../../needs.ts";
import type { From } from "../../press.ts";
import { s } from "../../schema.ts";
import { steady } from "../../steady.ts";
import { walk } from "../../walk.ts";
import { asWritten, assertWords, fill, inLanguage, type Language, type Words } from "../../words.ts";
import { Path, type Step } from "../path/path.ts";
import { Segmented } from "../segmented/segmented.ts";
import { Toolbar, type ToolbarAction } from "../toolbar/toolbar.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import { bandKey, drawBands, toggleChosenSet } from "./bands.ts";
import { LEAST, PARTS, arrange, first, fitRoom, pull, share, spread, widestOf, type Card, type Part } from "./layout.ts";

export type Lane = {
  readonly id: string;
  readonly name: Words;
  /** Before the name, such as the sign of a status. */
  readonly sign?: Child;

  /** A strip until somebody opens it: for what is finished. */
  readonly folded?: boolean;
  /** As in `Group`. */
  readonly adds?: false;
};
/** What a person has made of the columns: their widths in letters, by the ID of the column. The others share the room. */
export type Widths = Readonly<Record<string, number>>;

const TEXT_PX = 16, LEAST_HIGH_EM = 24, HEADED = 8, PAGE = 0.85, TAB_EDGE_PX = 36, TAB_ROLL_PX = 8, STEP = 1.1429;
const DETAIL = ".orbit-columns-fact, .orbit-columns-path .orbit-path-step";
const CONTROL = 'button, a, input, select, textarea, [role="button"], [role="link"], [contenteditable="true"]';
const OTHERS: Lane = { id: "", name: ["其他", "Other"] };
const WORDS = {
  below: ["下面还有 {count} 项", "{count} more below"], none: ["这里还没有内容", "Nothing here yet"], parts: ["另有 {count} 项", "{count} more"],
  whole: ["全文", "Full name"], more: ["更多", "More"], move: ["移到…", "Move to…"], to: ["移到“{name}”", "Move to “{name}”"], is: ["现在就在这里", "It is here now"], add: ["新建", "Add"], unread: ["未读", "Unread"],
  lift: ["拿起“{name}”。左右键选一列，空格放下，Esc 取消。", "Picked up “{name}”. Left and right choose a column, Space drops it, Escape cancels."], back: ["没有移动", "Not moved"],
  wide: ["“{name}”宽 {n} 个字", "“{name}” is {n} letters wide"], least: ["“{name}”不能再窄了", "“{name}” can’t get narrower"], most: ["没有更多位置了，可以先收起别的列", "No more room; collapse another column first"], even: ["这里的列又平分位置", "These columns share the room again"],
} as const satisfies Record<string, Words>;

const laneKey = (id: string) => `lane\n${id}`;
const isRefused = (verdict: Verdict): verdict is { readonly refused: Words } => !Array.isArray(verdict);

/** What one can stand on in a card: a row, or the line for its other parts. */
type Entry = { readonly id: string; readonly kind: "row" | "more"; readonly part: Part<Row>; readonly count: number; readonly lead: boolean };
type How = Pick<Entries<Row>, "name" | "title" | "sign" | "after" | "more" | "belongs" | "facts" | "unread" | "done" | "group" | "formatted"> & { readonly chosen: State<ReadonlySet<string>> | undefined; readonly groups: ReadonlyMap<string, Words>; readonly dense: boolean; readonly acts: boolean; readonly opens: boolean };
type Doing = {
  readonly at: Ui<{}, {}>["at"];
  readonly language: Live<Language>;
  readonly here: Live<string | null>;
  readonly lifted: Live<string | null>;
  open(row: Row, beside: boolean): void;
  unfold(card: Card<Row>): void;
  menu(id: string): void;
  drawn(): void;
  lid(): number;
  floor(): number;
  /** Whether this track keeps the column where it is: the one with the focus, else the first. */
  steers(column: string): boolean;
  join(track: Joined): () => void;
};
type Joined = { readonly lane: string; readonly column: string; readonly long: Long; readonly cards: Live<readonly Card<Row>[]> };

const entriesOf = (card: Card<Row>, all: boolean): readonly Entry[] => {
  const { parts } = card, some = all || parts.length <= PARTS + 1 ? parts : parts.slice(0, PARTS);
  return [
    ...some.map((part, at) => ({ id: part.id, kind: "row", part, count: 0, lead: at === 0 }) as const),
    ...some.length < parts.length ? [{ id: `${card.id}\nmore`, kind: "more", part: parts[some.length]!, count: parts.length - some.length, lead: false } as const] : [],
  ];
};

/** One row on a card, drawn again only when it is another row or its place on the card has changed. */
const EntryView = component({
  id: "columns-entry", name: ["卡片上的一项", "Row on a card"], purpose: ["分列里的一行。", "One row of Columns."], role: "row", keys: [], words: WORDS, states: {},
  props: { card: s.own<Card<Row>>(), row: s.own<Row>(), id: s.text(), kind: s.own<Entry["kind"]>(), depth: s.number(), count: s.number(), lead: s.flag(), how: s.own<How>(), doing: s.own<Doing>() },
}, ui => {
  const { doing } = ui.props.peek(), name = createRef<HTMLElement>(), whole = state(false), cut = state(false);
  const stop = derived(() => doing.here.value === ui.props.value.id), lifted = derived(() => doing.lifted.value === ui.props.value.id);
  /** A name is folded only when that saves two lines at least: the word that unfolds it takes one itself. */
  const measure = () => {
    const at = name.current;
    if (!at || whole.peek()) return;
    const clipped = isCut(at);
    if (clipped && at.scrollHeight - at.clientHeight < 1.5 * parseFloat(ui.ground.win.peek().getComputedStyle(at).lineHeight)) whole.value = true;
    else cut.value = clipped;
  };
  let watched: HTMLElement | null = null;
  let stopWatching: (() => void) | undefined;
  ui.drawn(() => {
    if (watched !== name.current) {
      stopWatching?.();
      watched = name.current;
      stopWatching = watched ? ui.life.size(watched, measure) : undefined;
    }
    measure();
  });
  return ({ card, row, id, kind, depth, count, lead, how, doing }) => {
    const { at } = doing, say = (words: Words) => ui.say(words), { path } = card, finger = ui.ground.win.value.matchMedia("(hover: none)").matches, done = kind === "row" && Boolean(how.done?.(row));
    const cell = (part: string, ...kids: unknown[]) => createElement("div", { ...at(part), "data-inline-facts": part === "main" ? "card" : undefined, role: "gridcell" }, ...kids as Child[]);
    const about = { ...at("entry", { kind, done, depth: depth > 0, lifted: lifted.value, chosen: how.chosen?.value.has(id) ?? false, unread: kind === "row" && how.unread?.(row) === true }), role: "row", tabIndex: stop.value ? 0 : -1, "data-id": id, "aria-level": depth + 1, style: { "--orbit-level": depth } };
    if (kind === "more") return createElement("div", about, cell("rest", say(fill(WORDS.parts, { count }))));
    const root = path[0]?.row ?? row, project = (one: Row) => how.group ? how.groups.get(how.group(one) ?? "") : undefined, own = project(row), top = project(root);
    const steps: Step[] = [...top ? [{ id: "\ngroup", name: top }] : [], ...path.map(step => ({ id: step.id, name: asWritten(how.name(step.row)), ...!finger && { onOpen: (beside: boolean) => doing.open(step.row, beside) } }))];
    const { facts } = how, last = facts.slice(-3).map(fact => [fact, fact.draw(row)] as const).filter(([, cell]) => !isNothing(cell)), before = how.dense || depth > 0 ? [] : facts.slice(0, -3).map(fact => [fact, fact.draw(row)] as const).filter(([, cell]) => !isNothing(cell));
    const after = how.after?.(row), more = lead && !how.dense ? how.more?.(row) : null, belongs = lead && card.apart ? how.belongs?.(row, true) : null;
    const lined = last.length > 0 || !isNothing(after);
    const fact = ([one, cell]: typeof last[number]) => createElement("span", { ...at("fact", { end: one.end === true }), key: one.id }, createElement("span", { ...at("fact-name"), "data-unseen": one.named ? undefined : "" }, say(one.name), " "), drawCell(say, cell));
    return createElement("div", about,
      cell("line",
        how.sign && createElement("span", at("sign"), how.sign(row)),
        createElement("span", { ...at("name", { whole: whole.value }), ref: name }, how.unread?.(row) && createElement("span", { class: "orbit", "data-unseen": "" }, say(WORDS.unread), " "), drawnName(how.title ? how.title(row) : how.name(row), how.formatted, say, ui.host)),
        how.acts && !(finger && how.opens) && createElement(UnfoldingAction, { icon: "ellipsis", label: WORDS.more, words: "icon", toward: "start", onPress: () => doing.menu(id) })),
      cut.value && !whole.value && cell("full", createElement("button", { ...at("full-word"), type: "button", onClick: () => { whole.value = true; } }, say(WORDS.whole))),
      lined && cell("main", last.map(fact), !isNothing(after) && createElement("span", at("fact", { end: true }), drawCell(say, after))),
      lead && steps.length > 0 && !(finger && lined) && cell("path", createElement(Path, { steps, most: 1, line: true })),
      !isNothing(belongs) && cell("path", drawCell(say, belongs)),
      (before.length > 0 || own !== top && own !== undefined) && cell("quiet", own !== top && own !== undefined && createElement("span", at("fact"), say(own)), before.map(fact)),
      !isNothing(more) && cell("quiet", drawCell(say, more)));
  };
});

function drawCard(card: Card<Row>, expanded: boolean, how: How, doing: Doing, top?: number) {
  return createElement("div", { ...doing.at("card", { away: top !== undefined }), key: card.id, "data-card": card.id, style: { insetBlockStart: top !== undefined ? `${top}px` : null } },
    entriesOf(card, expanded).map(({ id, kind, part, count, lead }) => createElement(EntryView, { key: id, card, row: part.row, id, kind, depth: part.depth, count, lead, how, doing })));
}

/** Cards below each other, of which only those are drawn that can be seen. */
const Track = component({
  id: "columns-track", name: ["一轨卡片", "Track of cards"], purpose: ["分列里的一轨。", "One track of Columns."], role: "rowgroup", keys: [], words: {}, states: {},
  props: { lane: s.text(), column: s.text(), cards: s.own<readonly Card<Row>[]>(), all: s.own<ReadonlySet<string>>(), kept: s.optional(s.text()), how: s.own<How>(), doing: s.own<Doing>() },
}, ui => {
  const { lane, column, doing } = ui.props.peek(), cards = derived(() => ui.props.value.cards), em = parseFloat(ui.ground.win.peek().getComputedStyle(ui.ground.win.peek().document.body).getPropertyValue("--font-text-size")) || TEXT_PX;
  const rows = long(ui, derived(() => cards.value.map(card => card.id)), { guess: derived(() => { const list = cards.value; return Math.round(em * (list.reduce((sum, card) => sum + card.high, 0) / (list.length || 1))) || em * 8; }), lid: doing.lid, floor: doing.floor, more: 2, steers: () => doing.steers(column) });
  ui.life.own(doing.join({ lane, column, long: rows, cards }));
  ui.drawn(() => { rows.settle(); ui.props.peek().doing.drawn(); });
  return ({ cards, all, kept, how, doing }) => {
    const { from, to, above, below } = rows.span.value, end = Math.min(to, cards.length), stay = kept === undefined ? -1 : rows.index(kept);
    const shown = [...stay >= 0 && stay < from ? [stay] : [], ...Array.from({ length: Math.max(0, end - from) }, (_, at) => from + at), ...stay >= end ? [stay] : []];
    return createElement("div", { ...doing.at("track"), ref: rows.body, role: "rowgroup", "data-column": column },
      createElement("i", { ...doing.at("fill"), key: "\nabove", ref: rows.above, "aria-hidden": "true", style: { blockSize: `${above}px` } }),
      shown.map(at => { const card = cards[at]!; return drawCard(card, all.has(card.id), how, doing, at < from || at >= end ? rows.top(at) : undefined); }),
      createElement("i", { ...doing.at("fill"), key: "\nbelow", ref: rows.below, "aria-hidden": "true", style: { blockSize: `${below}px` } }));
  };
});


const countOf = (list: readonly Card<Row>[]) => list.reduce((sum, card) => sum + card.parts.length, 0);

/** Says how far the column goes, so that nobody takes the edge of the window for its end. */
const Foot = component({
  id: "columns-foot", name: ["列底", "Foot of a column"], purpose: ["说明下面还有多少。", "Says how much there is below."], role: "none", keys: [], words: WORDS, states: {},
  props: { lane: s.text(), tracks: s.own<Live<ReadonlySet<Joined>>>(), at: s.own<Doing["at"]>(), page: s.own<() => number>() },
}, ui => {
  const { lane, tracks, page } = ui.props.peek(), mine = derived(() => [...tracks.value].filter(track => track.lane === lane));
  const below = derived(() => mine.value.reduce((sum, { long, cards }) => { const rest = long.rest.value, at = Math.floor(rest), cut = cards.value[at]; return sum + countOf(cards.value.slice(at + 1)) + (cut ? Math.ceil(cut.parts.length * (1 - rest + at)) : 0); }, 0));
  return ({ at }) => createElement("div", { ...at("foot", { more: below.value > 0 }), onClick: () => { if (below.peek()) mine.peek()[0]?.long.scroll(page()); } },
    below.value > 0 && [createElement(Icon, { name: "arrow-down" }), ui.say(fill(WORDS.below, { count: below.value }))]);
});

export const Columns = component({
  id: "columns",
  name: ["分列", "Columns"],
  purpose: ["同样的条目按状态、项目或人分成几列。一家的任务在同一张卡片上，放不下的列收成窄条，列底说明还有多少；移动之前先说会怎样。", "The same items in columns, by status, project or person. A family of tasks is one card, columns without room become strips, the foot says how far a column goes, and what a move means is said before it is made."],
  props: {
    ...entryProps,
    lanes: s.own<readonly Lane[]>(),
    lane: s.own<(row: Row) => string>(),
    /** The fact by which the columns are divided: it is not said again on the cards. */
    by: s.optional(s.text()),
    /** Headings within a column, such as overdue and later. They stand from eight cards on. */
    part: s.optional(s.own<(row: Row) => string>()),
    parts: s.optional(s.own<readonly Group[]>()),
    /** Said at the pointer and in the list of Move to, before anything happens. */
    means: s.optional(s.own<(row: Row, lane: string) => Verdict>()),
    /** With the event of the person who let go or chose: some moves, such as accepting, may be made by a person only. */
    onMove: s.optional(s.act<[row: Row, lane: string, event: Event]>()),
    /** With it a person can size the columns: by the line after a column, or by key. Whoever gives it keeps it. */
    widths: s.optional(s.bound(s.own<Widths>())),
    bands: s.optional(s.own<readonly Lane[]>()),
    band: s.optional(s.own<(row: Row) => string>()),
    chosen: s.optional(s.own<State<ReadonlySet<string>>>()),
  },
  words: WORDS,
  role: "treegrid",
  keys: [
    { press: "ArrowDown", does: ["下一项", "Next item"] }, { press: "ArrowUp", does: ["上一项，再到列名", "Item before, then the name of the column"] }, { press: "ArrowRight", does: ["右边一列", "Column to the right"] }, { press: "ArrowLeft", does: ["左边一列", "Column to the left"] },
    { press: "Enter", does: ["打开这一项，或打开、收起一列", "Opens the item, or opens and collapses a column"] }, { press: " ", does: ["拿起这一项；左右键选列，再按放下，Esc 取消", "Picks it up; left and right choose a column, again drops it, Escape cancels"] },
    { press: "Home", does: ["这一列的开头", "Top of the column"] }, { press: "End", does: ["这一列的末尾", "End of the column"] }, { press: "Shift+F10", does: ["这一项的操作，包括移到别的列", "What one can do with it, also move it"] },
    { press: "Shift+ArrowRight", does: ["在列名上：加宽这一列", "On the name of a column: makes it wider"] }, { press: "Shift+ArrowLeft", does: ["在列名上：收窄这一列", "On the name of a column: makes it narrower"] }, { press: "Shift+Enter", does: ["在列名上：这一列和旁边一列又平分位置", "On the name of a column: it and the one beside it share the room again"] },
  ],
  states: {
    rest: ["按状态分列", "Columns by status"], dense: ["紧凑", "Dense"], strips: ["空的、已完成的和放不下的列是窄条", "Empty, finished and surplus columns are strips"], family: ["一家在一张卡片上", "A family on one card"],
    headed: ["长的列有小标题", "Headings in a long column"], sized: ["列宽自己定", "Columns as wide as one wants"], refused: ["不能移到那里，并说明原因", "It cannot go there, with the reason"], narrow: ["窄处一次一列", "One column at a time in a narrow place"], long: ["几千项", "Thousands of items"], empty: ["没有内容", "Nothing there"],
  },
}, ui => {
  {
    const { facts, lanes, bands = [], parts = [], widths } = ui.props.peek();
    assertFacts(facts, "columns.facts");
    for (const own of [...lanes, ...bands]) assertWords(own.name, `columns.lanes.${own.id}`);
    for (const own of parts) assertWords(own.name, `columns.parts.${own.id}`);
    for (const [id, width] of Object.entries(widths?.peek() ?? {})) assertWidth(width, `columns.widths.${id}`);
  }
  const { life, ground, host } = ui, { folds, set } = foldingAt(host, () => ui.props.value.place);
  const root = createRef<HTMLElement>(), tabs = createRef<HTMLElement>(), { em, room, high, watch, measure } = filling(ui, root, LEAST_HIGH_EM), all = state<ReadonlySet<string>>(new Set()), said = state<Words | null>(null);
  const moving = state<{ readonly id: string; readonly from: string; readonly fromBand?: string | null; readonly to: string | null; readonly toBand?: string | null; readonly x: number; readonly y: number } | null>(null);
  let lastChosenId: string | null = null;
  const tracks = state<ReadonlySet<Joined>>(new Set());

  const banded = derived(() => { const { bands, band } = ui.props.value; return bands?.length && band ? { bands, band } : null; });
  const folded = (band: Lane) => !(folds.value.get(bandKey(band.id)) ?? !band.folded);
  const given = steady(() => { const { rows, id, name, parent, lane, lanes } = ui.props.value; return { rows, id, name, parent, lane, lanes, band: banded.value?.band }; });
  let before = new Map<string, Card<Row>>();
  /** The columns in their order, with every row mapped into an existing lane or the catch-all lane. */
  const arranged = derived(() => {
    const { lane, lanes: declared, ...shape } = given.value, found = arrange(shape, declared, lane, OTHERS, before);
    before = new Map([...found.cards.values()].flat().map(card => [card.id, card]));
    return found;
  });
  const lanes = derived(() => arranged.value.lanes);
  const cardsIn = (id: string) => arranged.value.cards.get(id) ?? [];
  const byId = derived(() => {
    const map = new Map<string, { readonly row: Row; readonly lane: string }>();
    for (const [lane, list] of arranged.value.cards) for (const card of list) for (const part of card.parts) map.set(part.id, { row: part.row, lane });
    return map;
  });
  const measured = derived(() => room.value > 0), single = derived(() => room.value < fitRoom(lanes.value.length));
  /** While the line after a column is pulled: the widths as they are then, and the columns that it has shut. */
  const pulling = state<{ readonly widths: Widths; readonly shut: ReadonlySet<string> } | null>(null), sized = derived(() => pulling.value?.widths ?? ui.props.value.widths?.value ?? {});
  const wants = derived(() => {
    const used = [...folds.value.keys()], shut = pulling.value?.shut;
    return lanes.value.map(lane => { const list = cardsIn(lane.id), rows = countOf(list), key = laneKey(lane.id), own = sized.value[lane.id]; return { id: lane.id, open: !shut?.has(lane.id) && (folds.value.get(key) ?? (rows > 0 && !lane.folded)), used: folds.value.get(key) ? used.indexOf(key) + 1 : 0, rows, cards: list.length, high: list.reduce((sum, card) => sum + card.high, 0), ...own !== undefined && own >= LEAST && { own } }; });
  });
  /** What stood open stays open while rows come and go, until a person opens something else. */
  let stood: ReadonlySet<string> = new Set();
  const shares = derived(() => {
    const list = wants.value.map(want => ({ ...want, stood: stood.has(want.id) })), open = list.filter(want => want.open);
    const now = open.length ? open.reduce((best, want) => first(want, best) ? want : best) : list[0];
    const found = single.value ? new Map(list.map(want => [want.id, want === now ? 1 : 0])) : share(list, room.value, high.value / em.value - 5);
    if (measured.value) stood = new Set([...found].filter(([, tracks]) => tracks > 0).map(([id]) => id));
    return found;
  });
  const stands = derived(() => { const { widths, spare } = spread(wants.value, shares.value, room.value), ids = [...lanes.value.map(lane => lane.id).filter(id => widths.has(id))]; return { ids, widths: ids.map(id => widths.get(id)!), spare }; });
  /** The widths after the line at a column has gone by so many letters. What a person has sized before stands as it is shown now, so that nothing else moves. */
  const pulled = ({ ids, widths, spare }: typeof stands.value, at: number, by: number, shuts: boolean) => {
    const after = pull(widths, spare, at, by, shuts), before = ui.props.peek().widths?.peek() ?? {}, next: Record<string, number> = { ...before }, shut = new Set(after.shut.map(index => ids[index]!));
    ids.forEach((id, index) => { const width = after.widths[index]!; if (shut.has(id)) delete next[id]; else if (id in before || Math.abs(width - widths[index]!) > 0.001) next[id] = Math.round(width * 16) / 16; });
    return { widths: next, shut };
  };
  /** Both columns at the line after this one, or before it for the last one, share the room again. */
  const even = (at: number) => {
    const { widths } = ui.props.peek(), { ids } = stands.peek(), from = Math.max(0, Math.min(at, ids.length - 2));
    if (widths) { widths.value = Object.fromEntries(Object.entries(widths.peek()).filter(([id]) => id !== ids[from] && id !== ids[from + 1])); said.value = WORDS.even; }
  };
  const sizeByKey = (event: KeyboardEvent, id: string) => {
    const { widths } = ui.props.peek(), now = stands.peek(), at = now.ids.indexOf(id), way = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!widths || single.peek() || at < 0 || !event.shiftKey || !way && event.key !== "Enter") return false;
    if (!way) { even(at); return true; }
    const last = at === now.ids.length - 1 && at > 0, lines = way > 0 ? [[at, STEP], ...at > 0 ? [[at - 1, -STEP]] : []] as const : now.widths[at]! - STEP < LEAST ? [] : [last && now.spare <= 0.01 ? [at - 1, STEP] : [at, -STEP]] as const, name = lanes.peek().find(one => one.id === id)!.name;
    for (const [line, by] of lines) {
      const { widths: next } = pulled(now, line!, by!, false);
      if (Math.abs((next[id] ?? now.widths[at]!) - now.widths[at]!) < 0.1) continue;
      widths.value = next;
      said.value = fill(WORDS.wide, { name, n: Math.round(next[id]!) });
      return true;
    }
    said.value = way > 0 ? WORDS.most : fill(WORDS.least, { name });
    return true;
  };
  const stretch = (down: PointerEvent) => {
    const { widths } = ui.props.peek(), now = stands.peek(), size = em.peek(), at = now.ids.indexOf((down.target as Element).closest<HTMLElement>(".orbit-columns-edge")?.dataset.line ?? "\n");
    if (!widths || at < 0) return null;
    return {
      move(dx: number) { pulling.value = pulled(now, at, dx / size, true); },
      drop() { const done = pulling.peek(); together(() => { pulling.value = null; if (done) { widths.value = done.widths; for (const id of done.shut) set(laneKey(id), false); } }); },
      cancel() { pulling.value = null; },
    };
  };
  const facts = steady(() => { const { facts, by } = ui.props.value; return by === undefined ? facts : facts.filter(fact => fact.id !== by); });
  const groups = derived(() => ui.props.value.groups), names = derived(() => new Map(groups.value?.map(group => [group.id, group.name])));
  const how = steady<How>(() => { const { name, title, sign, after, more, belongs, unread, done, group, dense, chosen, actions, menu, onMove, onOpen, formatted } = ui.props.value; return { name, title, sign, after, more, belongs, unread, done, group, dense, chosen, formatted, facts: facts.value, groups: names.value, acts: menu !== undefined || actions !== undefined || onMove !== undefined, opens: onOpen !== undefined }; });

  const laidOut = derived(() => lanes.value.flatMap(lane => {
    const count = shares.value.get(lane.id) ?? 0;
    if (!count) return [];
    const list = cardsIn(lane.id), { part, parts = [] } = ui.props.value, across = banded.value;
    const group = across?.band ?? (list.length >= HEADED ? part : undefined);
    const heads = new Map<string, Group>((across?.bands ?? parts).map(head => [head.id, head]));
    const sections = new Map<Group | null, { head: Group | null; tracks: Card<Row>[][]; rows: number; next: number }>();
    const section = (head: Group | null) => {
      const found = sections.get(head);
      if (found) return found;
      const made = { head, tracks: Array.from({ length: count }, (): Card<Row>[] => []), rows: 0, next: 0 };
      sections.set(head, made);
      return made;
    };
    if (group) for (const head of heads.values()) section(head);
    for (const card of list) {
      const part = section(group ? heads.get(card.band ?? group(card.parts[0]!.row)) ?? null : null);
      part.tracks[part.next++ % count]!.push(card);
      part.rows += card.parts.length;
    }
    return [{ lane, count, rows: countOf(list), sections: [...sections.values()].filter(part => across || part.rows) }];
  }));
  /** All that one can stand on, column by column; in which column it stands, and on which card. */
  const ways = derived(() => {
    const steps: { id: string; parent: null; open: null }[] = [], columnOf = new Map<string, string>(), cardOf = new Map<string, Card<Row>>(), entryOf = new Map<string, Entry>(), columns: { readonly key: string; readonly lane: string; readonly strip: boolean }[] = [];
    const add = (id: string, column: string) => { steps.push({ id, parent: null, open: null }); columnOf.set(id, column); };
    for (const lane of lanes.value) {
      const open = laidOut.value.find(one => one.lane.id === lane.id), key = laneKey(lane.id);
      if (!open || single.value) { columns.push({ key, lane: lane.id, strip: true }); add(key, key); }
      if (!open) continue;
      if (!single.value) add(key, `${key}\n0`);
      for (let track = 0; track < open.count; track += 1) columns.push({ key: `${key}\n${track}`, lane: lane.id, strip: false });
      for (const { tracks, head } of open.sections) {
        if (banded.value && head && folded(head)) continue;
        tracks.forEach((list, track) => { for (const card of list) for (const entry of entriesOf(card, all.value.has(card.id))) { add(entry.id, `${key}\n${track}`); cardOf.set(entry.id, card); entryOf.set(entry.id, entry); } });
      }
    }
    return { steps, columnOf, cardOf, entryOf, columns, places: new Map(steps.map((step, at) => [step.id, at])) };
  });
  const element = (id: string) => root.current?.querySelector<HTMLElement>(`[data-id="${ground.win.peek().CSS.escape(id)}"]`) ?? undefined;
  const trackOf = (id: string) => { const card = ways.peek().cardOf.get(id); return card && [...tracks.peek()].map(one => ({ ...one, at: one.long.index(card.id) })).find(one => one.at >= 0); };
  const laneOf = (id: string) => ways.peek().columns.find(column => column.key === ways.peek().columnOf.get(id))?.lane;

  const enter = (id: string, beside: boolean) => {
    const entry = ways.peek().entryOf.get(id);
    if (!entry) return toggle(id);
    if (entry.kind === "more") { const card = ways.peek().cardOf.get(id); if (card) { all.value = new Set(all.peek()).add(card.id); steps.to(ways.value.places.get(entry.part.id) ?? 0); } return; }
    ui.props.peek().onOpen?.(entry.part.row, beside);
  };
  /** Opens or collapses the column of this head, strip or tab. */
  const toggle = (id: string) => { const lane = id.slice(laneKey("").length), open = !single.peek() && (shares.peek().get(lane) ?? 0) > 0; set(id, !open); steps.current.value = id; };
  const beside = (id: string, way: 1 | -1) => {
    const { columns, columnOf } = ways.peek(), at = columns.findIndex(column => column.key === columnOf.get(id)), next = columns[at + way];
    if (!next) return;
    if (next.strip) return steps.to(ways.peek().places.get(next.key) ?? 0);
    const from = element(id)?.getBoundingClientRect(), y = from ? from.top + Math.min(from.height / 2, 20) : 0;
    const near = [...root.current?.querySelectorAll<HTMLElement>(`[data-column="${ground.win.peek().CSS.escape(next.key)}"] [data-id]`) ?? []].map(one => { const box = one.getBoundingClientRect(); return { id: one.dataset.id!, off: box.top <= y && box.bottom >= y ? 0 : Math.min(Math.abs(box.top - y), Math.abs(box.bottom - y)) }; }).sort((a, b) => a.off - b.off)[0];
    steps.to(ways.peek().places.get(ways.peek().entryOf.has(id) && near ? near.id : laneKey(next.lane)) ?? 0);
  };
  const showTab = (laneId: string) => {
    const bar = tabs.current, tab = bar?.querySelector<HTMLElement>(`[data-lane="${ground.win.peek().CSS.escape(laneId)}"]`);
    if (!bar || !tab) return;
    const frame = bar.getBoundingClientRect(), box = tab.getBoundingClientRect();
    if (box.left < frame.left) bar.scrollLeft -= frame.left - box.left;
    else if (box.right > frame.right) bar.scrollLeft += box.right - frame.right;
  };
  const steps = walk(ui, {
    index: id => ways.peek().places.get(id) ?? -1, element, settle() {}, page: (index, way) => index + way * 5,
    go(index) {
      const id = ways.peek().steps[index]!.id, track = trackOf(id);
      if (track) track.long.go(track.at, id);
      else if (single.peek() && id.startsWith(laneKey(""))) showTab(id.slice(laneKey("").length));
      else element(id)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    },
  }, derived(() => ways.value.steps), {
    fold() {}, enter: (id, event) => enter(id, event.metaKey || event.ctrlKey),
    key(event, id) {
      if (cancelledDrop !== null) {
        const dropped = cancelledDrop === id;
        cancelledDrop = null;
        if (dropped && (event.key === " " || event.key === "Enter")) { said.value = WORDS.back; return true; }
      }
      const { steps: list, columnOf, places, entryOf } = ways.peek(), at = places.get(id)!, column = columnOf.get(id), entry = entryOf.get(id);
      const along = (from: number, way: 1 | -1) => { for (let next = from; list[next]; next += way) if (columnOf.get(list[next]!.id) === column) return next; return -1; };
      if (event.altKey && entry?.kind === "row" && (event.key === "ArrowLeft" || event.key === "ArrowRight")) { lift(entry); choose(event.key === "ArrowRight" ? 1 : -1); return true; }
      if (event.metaKey || event.ctrlKey || event.altKey) return false;
      if (!entry && sizeByKey(event, laneOf(id) ?? "\n")) return true;
      switch (event.key) {
        case "ArrowLeft": beside(id, -1); return true;
        case "ArrowRight": beside(id, 1); return true;
        case "ArrowDown": { if (!entry && single.peek()) { const first = list.findIndex(step => entryOf.has(step.id)); if (first >= 0) steps.to(first); return true; } const next = along(at + 1, 1); if (next >= 0) steps.to(next); return true; }
        case "ArrowUp": { const next = along(at - 1, -1), lane = laneOf(id); steps.to(next >= 0 ? next : places.get(laneKey(lane ?? "")) ?? at); return true; }
        case "Home": { const lane = laneOf(id); steps.to(places.get(laneKey(lane ?? "")) ?? at); return true; }
        case "End": { let last = at; for (let next = along(at + 1, 1); next >= 0; next = along(next + 1, 1)) last = next; steps.to(last); return true; }
        case "PageDown": case "PageUp": { const way = event.key === "PageDown" ? 1 : -1, track = trackOf(id); if (!track) return true; const card = track.cards.peek()[Math.max(0, Math.min(track.long.page(track.at, way), track.cards.peek().length - 1))]!; steps.to(places.get(entriesOf(card, true)[0]!.id) ?? at); return true; }
        case "c": { const lane = laneOf(id); if (lane !== undefined && !single.peek()) toggle(laneKey(lane)); return true; }
        case " ": if (entry?.kind === "row") lift(entry); else enter(id, false); return true;
        default: return false;
      }
    },
  });
  const here = derived(() => { steps.current.value; const at = steps.here(); return ways.value.steps[at]?.id ?? null; });

  const canMoveProp = () => Boolean(ui.props.peek().onMove || ui.props.peek().moves);
  const verdictOf = (row: Row, lane: string, toBand?: string | null): Verdict => { const { means, moves } = ui.props.peek(), name = lanes.peek().find(one => one.id === lane)?.name ?? OTHERS.name; if (toBand !== undefined && toBand !== null && moves) return moves.means(row, { at: "cell", id: lane, band: toBand }); if (means) return means(row, lane); if (moves) return moves.means(row, { at: "group", id: lane }); return fill(WORDS.to, { name }); };
  const liveMoving = derived(() => {
    const now = moving.value;
    if (!now) return null;
    const current = byId.value.get(now.id);
    if (!current || !lanes.value.length || current.lane !== now.from) return null;
    const target = now.to === null ? null : lanes.value.find(lane => lane.id === now.to) ?? null;
    const sameBand = now.toBand === undefined || now.toBand === now.fromBand;
    const verdict = target === null ? null : (target.id === current.lane && sameBand) ? WORDS.is : verdictOf(current.row, target.id, now.toBand);
    return { ...now, row: current.row, from: current.lane, fromBand: now.fromBand ?? null, to: target?.id ?? null, toBand: now.toBand ?? null, verdict };
  });
  let stopMove: (() => void) | null = null, keyboardLift = false, cancelledDrop: string | null = null;
  life.effect(() => {
    const now = moving.value;
    if (!now) return;
    const current = byId.value.get(now.id);
    if (!current || !lanes.value.length || current.lane !== now.from) {
      if (keyboardLift && current && current.lane !== now.from) cancelledDrop = now.id;
      stopMove?.();
      moving.value = null;
      said.value = WORDS.back;
    }
  });
  /** Re-resolves row, target lane and verdict by ID at the moment of the act, and puts back what was said when the move fails; what came of it is said by the operation. */
  const move = (id: string, to: string, event: Event, expectedFrom?: string, toBand?: string | null, expectedFromBand?: string | null) => {
    const current = byId.peek().get(id), target = lanes.peek().find(one => one.id === to), { onMove, moves } = ui.props.peek();
    if (!current || !target || (!onMove && !moves) || expectedFrom !== undefined && current.lane !== expectedFrom) { said.value = WORDS.back; return; }
    const sameCell = current.lane === target.id && (toBand === undefined || toBand === null || toBand === expectedFromBand);
    if (sameCell) { said.value = WORDS.is; return; }
    const verdict = verdictOf(current.row, target.id, toBand);
    if (isRefused(verdict)) { said.value = verdict.refused; return; }
    steps.current.value = id;
    said.value = null;
    const run = () => toBand !== undefined && toBand !== null && moves ? moves.onMove(current.row, { at: "cell", id: target.id, band: toBand }, event) : onMove ? onMove(current.row, target.id, event) : moves!.onMove(current.row, { at: "group", id: target.id }, event);
    void (async () => run())().catch((error: unknown) => { ground.report(error); if (!life.ended) said.value = WORDS.back; });
  };
  /** The way of the keys: what is picked up stands at the column that it would go to, with what that means. */
  const lift = (entry: Entry) => {
    const current = byId.peek().get(entry.id);
    if (!ui.props.peek().onMove || stopMove || !current || !lanes.peek().length) return;
    const one = life.child();
    keyboardLift = true;
    cancelledDrop = null;
    stopMove = () => one.end();
    one.own(() => { keyboardLift = false; stopMove = null; moving.value = null; });
    moving.value = { id: entry.id, from: current.lane, to: null, x: 0, y: 0 };
    said.value = fill(WORDS.lift, { name: ui.props.peek().name(current.row) });
    one.on(ground.win.peek(), "pointerdown", () => one.end(), { capture: true });
    claimKeys(ground, one, event => {
      if (composing(event)) return true;
      const now = moving.peek();
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") choose(event.key === "ArrowRight" ? 1 : -1);
      else if (event.key === "Escape" || event.key === "Tab") { one.end(); said.value = WORDS.back; }
      else if (event.key === " " || event.key === "Enter") { one.end(); if (now && now.to !== null && now.to !== now.from) move(now.id, now.to, event, now.from); else said.value = WORDS.back; }
      return true;
    });
  };
  const choose = (way: 1 | -1) => {
    const now = moving.peek(), list = lanes.peek(), current = now && byId.peek().get(now.id);
    if (!now || !current || !list.length || current.lane !== now.from) { stopMove?.(); moving.value = null; said.value = WORDS.back; return; }
    const at = list.findIndex(lane => lane.id === (now.to ?? current.lane)), nextIndex = at < 0 ? (way > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(at + way, list.length - 1)), next = list[nextIndex]!;
    if (single.peek()) showTab(next.id);
    const verdict = next.id === current.lane ? WORDS.is : verdictOf(current.row, next.id);
    const place = root.current?.querySelector(`[data-lane="${ground.win.peek().CSS.escape(next.id)}"]`)?.getBoundingClientRect(), box = root.current!.getBoundingClientRect();
    moving.value = { id: now.id, from: current.lane, to: next.id, x: (place?.left ?? box.left) - box.left, y: (place?.top ?? box.top) - box.top + em.peek() * 2.75 };
    said.value = isRefused(verdict) ? verdict.refused : verdict;
  };

  const moveTo = (id: string, anchor: Element) => {
    const start = byId.peek().get(id);
    if (!start) return;
    const value = state(start.lane), one = life.child();
    one.effect(() => { const current = byId.value.get(id); if (current) value.value = current.lane; });
    /** The press or key that chooses, which the list itself does not hand on. */
    let chose: Event | null = null;
    const layer = openLayer(ground, one, { kind: "popover", anchor, align: "end", draw: layer => {
      const current = byId.value.get(id);
      if (!current || !lanes.value.length) { layer.close(); return null; }
      return createElement(Segmented, {
        label: WORDS.move, along: "column", value, onPick: lane => { layer.close(); if (chose) move(id, lane, chose); },
        options: lanes.value.map(lane => { const verdict = lane.id === current.lane ? WORDS.is : verdictOf(current.row, lane.id); return { id: lane.id, label: lane.name, count: countOf(cardsIn(lane.id)), ...isRefused(verdict) ? { blocked: verdict.refused, note: verdict.refused } : { note: verdict } }; }),
      });
    }, onClose: () => { one.end(); } });
    if (layer) for (const type of ["click", "keydown"] as const) one.on(layer.element, type, event => { chose = event; }, { capture: true });
    else one.end();
  };
  const menuOf = derived(() => ui.props.value.menu ?? ui.props.value.actions);
  const doing: Doing = {
    at: ui.at, language: host.language, here, lifted: derived(() => liveMoving.value?.id ?? null),
    open: (row, beside) => { ui.props.peek().onOpen?.(row, beside); },
    unfold(card) { all.value = new Set(all.peek()).add(card.id); },
    menu(id) {
      const start = byId.peek().get(id), at = element(id), anchor = at?.querySelector("button.orbit-unfolding-action") ?? at;
      if (!start || !anchor) return;
      const details = at && ground.win.peek().matchMedia("(hover: none)").matches && hintWords(at);
      const { onMove } = ui.props.peek(), actions = menuOf.peek();
      if (!details && !onMove && !(actions?.(start.row)?.length)) return;
      const one = life.child();
      const layer = openLayer(ground, one, { kind: "popover", anchor, align: "end", onClose: () => { one.end(); }, draw: layer => {
        const current = byId.value.get(id);
        if (!current) { layer.close(); return null; }
        const { name, onMove: canMove } = ui.props.value, actionsOf = menuOf.value;
        const own = actionsOf?.(current.row) ?? [], list: readonly ToolbarAction[] = [...canMove ? [{ id: "\nmove", icon: "move", label: WORDS.move, onPress: () => moveTo(id, anchor) }] : [], ...own];
        if (!list.length && !details) { layer.close(); return null; }
        return [details && createElement("div", ui.at("details"), details), list.length > 0 && createElement(Toolbar, {
          label: asWritten(name(current.row)), along: "column", edge: "start", words: "shown",
          actions: list.map(action => ({
            ...action,
            onPress: (from: From) => {
              layer.close();
              if (action.id === "\nmove") return action.onPress(from);
              const latest = byId.peek().get(id), fresh = latest ? menuOf.peek()?.(latest.row).find(item => item.id === action.id) : undefined;
              if (fresh && !fresh.blocked) return fresh.onPress(from);
            },
          })),
        })];
      } });
      if (!layer) one.end();
    },
    drawn: () => steps.settle(),
    lid: () => single.peek() ? Math.ceil(tabs.current?.getBoundingClientRect().height ?? 0) : 0,
    floor: () => single.peek() ? Math.ceil(root.current?.querySelector<HTMLElement>(".orbit-columns-foot")?.getBoundingClientRect().height ?? 0) : 0,
    steers(column) { const at = here.peek(), own = at === null ? undefined : ways.peek().columnOf.get(at), lane = (key: string) => key.slice(0, key.lastIndexOf("\n")); return own !== undefined && ways.peek().entryOf.has(at!) && lane(own) === lane(column) ? own === column : column.endsWith("\n0"); },
    join(track) { tracks.value = new Set(tracks.peek()).add(track); return () => { const next = new Set(tracks.peek()); next.delete(track); tracks.value = next; }; },
  };

  const entryAt = (event: Event) => { const target = event.target as Element, at = target.closest<HTMLElement>("[data-id]"), id = at?.dataset.id; return at && id !== undefined ? { target, at, id, entry: ways.peek().entryOf.get(id) } : null; };
  const onClick = (event: MouseEvent) => {
    const hit = entryAt(event);
    if (!hit || carried || event.defaultPrevented || !ground.win.peek().getSelection()?.isCollapsed) return;
    const control = hit.target.closest(CONTROL);
    if (control && control !== hit.at && hit.at.contains(control)) return;
    const { chosen, rows, id } = ui.props.peek();
    if (chosen && banded.peek() && hit.entry && (event.shiftKey || chosen.peek().size > 0)) {
      lastChosenId = toggleChosenSet(chosen, rows.map(id), hit.id, lastChosenId, event.shiftKey);
      return;
    }
    enter(hit.id, event.metaKey || event.ctrlKey);
  };
  /** The click that is left of a gesture given up with Escape opens nothing. */
  let carried = false;
  const carry = (down: PointerEvent, gesture: ReturnType<typeof life.child>) => {
    carried = true;
    const hit = entryAt(down), entry = hit?.entry, control = hit?.target.closest(CONTROL), start = hit && byId.peek().get(hit.id);
    if (!hit || entry?.kind !== "row" || !start || !canMoveProp() || control && hit.at.contains(control)) return null;
    const lane = start.lane, bandFn = ui.props.peek().band, fromBand = bandFn ? bandFn(start.row) : null;
    let went = false, last = down;
    stopMove = () => gesture.end();
    gesture.own(() => { stopMove = null; });
    const follow = (event: PointerEvent) => {
      const current = byId.peek().get(hit.id);
      if (!current || current.lane !== lane || !root.current) { gesture.end(); return; }
      const box = root.current.getBoundingClientRect(), pointEl = root.current.ownerDocument.elementFromPoint(event.clientX, event.clientY), under = pointEl?.closest<HTMLElement>("[data-lane]"), bandEl = pointEl?.closest<HTMLElement>("[data-band]");
      const to = under && root.current.contains(under) ? under.dataset.lane! : null;
      const toBand = bandFn && bandEl && root.current.contains(bandEl) ? bandEl.dataset.band! : null;
      moving.value = { id: hit.id, from: lane, fromBand, to, toBand, x: event.clientX - box.left, y: event.clientY - box.top + 18 };
    };
    const rollTabs = () => {
      const bar = tabs.current;
      if (single.peek() && bar) {
        const box = bar.getBoundingClientRect();
        if (last.clientY >= box.top - 24 && last.clientY <= box.bottom + 24) {
          if (last.clientX < box.left + TAB_EDGE_PX) { bar.scrollLeft -= TAB_ROLL_PX; follow(last); }
          else if (last.clientX > box.right - TAB_EDGE_PX) { bar.scrollLeft += TAB_ROLL_PX; follow(last); }
        }
      }
      gesture.frame(rollTabs);
    };
    follow(down);
    gesture.frame(rollTabs);
    return {
      move(_dx: number, _dy: number, event: PointerEvent) { went = true; last = event; follow(event); },
      drop(event: PointerEvent) { const now = moving.peek(); moving.value = null; if (!went) doing.menu(hit.id); else if (now && now.to !== null && (now.to !== now.from || (now.toBand !== undefined && now.toBand !== null && now.toBand !== now.fromBand))) move(hit.id, now.to, event, now.from, now.toBand, now.fromBand); },
      cancel() { moving.value = null; said.value = WORDS.back; },
    };
  };

  /** Which columns lie beyond an edge of the row of names: a sign stands there as long as there are any. */
  const beyond = () => {
    const bar = tabs.current;
    if (!bar) return;
    bar.toggleAttribute("data-before", bar.scrollLeft > 1);
    bar.toggleAttribute("data-after", bar.scrollLeft < bar.scrollWidth - bar.clientWidth - 1);
  };
  const roll = (way: 1 | -1) => (event: Event) => { event.stopPropagation(); tabs.current?.scrollBy({ left: way * tabs.current.clientWidth * PAGE, behavior: "smooth" }); };
  const sign = (side: "before" | "after") => createElement("span", { ...ui.at(`beyond-${side}`), "aria-hidden": "true", onClick: roll(side === "after" ? 1 : -1) }, createElement(Icon, { name: side === "after" ? "chevron-right" : "chevron-left" }));

  let begun = false, lastTab: string | null = null, letter: HTMLElement | null = null, letters: ReturnType<typeof life.child> | null = null;
  ui.drawn(() => {
    const at = root.current;
    if (steps.before.current !== letter) { letter = steps.before.current; letters?.end(); letters = letter && life.child(); letters?.size(letter!, measure); }
    if (at && !begun) {
      begun = true;
      watch();
      life.on(at, "pointerdown", () => { carried = false; cancelledDrop = null; }, { capture: true });
      hint(ground, life, at, {
        at: target => target.closest<HTMLElement>(DETAIL) ?? (target.matches(".orbit-columns-entry") ? target as HTMLElement : null),
        text: part => {
          const fields = part.matches(".orbit-columns-entry") ? [...part.querySelectorAll<HTMLElement>(DETAIL)] : [part];
          return fields.map(cutWords).filter(Boolean).join(" · ") || null;
        },
        hold: target => !canMoveProp() || Boolean(target.closest(CONTROL)),
      });
      drag(ground, life, at, carry, { hold: true });
      drag(ground, life, at, stretch);
    }
    if (single.peek() && tabs.current) {
      const openLane = laidOut.peek()[0]?.lane.id ?? null;
      if (openLane !== null && openLane !== lastTab) { lastTab = openLane; showTab(openLane); }
      beyond();
    } else lastTab = null;
    steps.settle();
  });

  const head = (lane: Lane, count: number, open: boolean) => {
    const key = laneKey(lane.id), tab = single.value, name = ui.say(lane.name), now = liveMoving.value;
    return createElement("div", {
      ...ui.at(tab ? "tab" : open ? "head" : "strip", { target: now !== null && now.to === lane.id && now.from !== lane.id && now.verdict !== null && !open ? isRefused(now.verdict) ? "no" : "yes" : null }), key, "data-id": key, style: !tab && !open && banded.value ? { blockSize: `${high.value}px` } : undefined, ...tab || !open ? { "data-lane": lane.id } : {}, role: tab ? "tab" : "button", tabIndex: here.value === key ? 0 : -1, "aria-selected": tab ? open : undefined, "aria-expanded": tab ? undefined : open,
    },
    !tab && open && createElement("span", ui.at("fold"), createElement(Icon, { name: "chevron-down" })),
    lane.sign && createElement("span", ui.at("sign"), lane.sign),
    createElement("span", ui.at("title"), name),
      createElement("span", ui.at("count"), count));
  };

  return ({ label, rows, empty, onAdd, onOpen, widths }) => {
    const one = single.value, open = laidOut.value, now = liveMoving.value, kept = here.value === null ? undefined : ways.value.cardOf.get(here.value)?.id, language = host.language.value;
    const guard = (ref: typeof steps.before) => createElement("i", { ...ui.at("guard"), ref, tabIndex: rows.length ? 0 : -1, "aria-hidden": "true", onFocus: steps.onGuard });
    const drawTrack = (lane: Lane, cards: readonly Card<Row>[], track: number) => createElement(Track, {
      key: `${track} ${one}`, lane: lane.id, column: `${laneKey(lane.id)}\n${track}`, cards, all: all.value,
      kept: kept !== undefined && cards.some(card => card.id === kept) ? kept : undefined, how: how.value, doing,
    });
    const last = stands.value.ids.at(-1), body = (lane: Lane) => {
      const own = open.find(found => found.lane.id === lane.id), at = stands.value.ids.indexOf(lane.id), hand = sized.value[lane.id] === undefined ? undefined : stands.value.widths[at];
      if (!own) return one ? null : head(lane, countOf(cardsIn(lane.id)), false);
      const top = !one && createElement("div", { ...ui.at("top"), key: lane.id, "data-lane": banded.value ? lane.id : undefined }, head(lane, own.rows, true), onAdd && lane.adds !== false && createElement(UnfoldingAction, { icon: "plus", label: WORDS.add, toward: "start", onPress: () => onAdd(lane.id) }));
      if (banded.value) return top;
      const target = now !== null && now.to === lane.id && now.from !== lane.id && now.verdict !== null ? isRefused(now.verdict) ? "no" : "yes" : null;
      return createElement("section", { ...ui.at("lane", { target }), key: lane.id, "data-lane": lane.id, role: "treegrid", "aria-labelledby": ui.id(`name-${lane.id}`), style: one ? { flexGrow: 1 } : hand !== undefined ? { flex: `0 1 ${hand}em` } : { flexGrow: own.count, maxInlineSize: `${widestOf(own.count)}em` } },
        createElement("span", { class: "orbit", id: ui.id(`name-${lane.id}`), hidden: true }, ui.say(lane.name), " ", own.rows),
        top,
        createElement("div", ui.at("body"), own.rows === 0 && createElement("p", ui.at("none"), ui.say("none")), own.sections.map(({ head, tracks }) => createElement("div", { ...ui.at("section"), key: head?.id ?? "\n" },
          head && createElement("div", ui.at("heading"), ui.say(head.name)),
          createElement("div", { ...ui.at("tracks"), style: { gridTemplateColumns: `repeat(${own.count}, minmax(0, 1fr))` } }, tracks.map((list, track) => drawTrack(lane, list, track)))))),
        own.rows > 0 && createElement(Foot, { lane: lane.id, tracks, at: ui.at, page: () => (single.peek() ? ground.win.peek().innerHeight : high.peek()) * PAGE }),
        widths && !one && (lane.id !== last || stands.value.spare > 1) && createElement("i", { ...ui.at("edge"), "data-ignore-swipe": "true", "data-line": lane.id, "aria-hidden": "true", onDblClick: () => even(at) }));
    };
    return createElement("div", {
      ...ui.at(undefined, { single: one, moving: now !== null, pulling: pulling.value !== null, dense: how.value.dense, opens: onOpen !== undefined }), ref: root, role: "group", "aria-labelledby": ui.id("label"), style: { blockSize: one || !rows.length ? null : `${high.value}px` },
      onKeyDown: steps.onKeyDown, onFocusIn: steps.onFocusIn, onFocusOut: steps.onFocusOut, onClick, onAuxClick: (event: MouseEvent) => { const hit = entryAt(event); if (event.button === 1 && hit?.entry && !hit.target.closest(CONTROL)) enter(hit.id, true); },
      onContextMenu: (event: MouseEvent) => { const hit = entryAt(event); if (hit?.entry?.kind === "row" && how.peek().acts) { event.preventDefault(); if (!now) doing.menu(hit.id); } },
    },
    createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
    createElement("div", { ...ui.at("said"), role: "status", "data-unseen": "" }, said.value && inLanguage(said.value, language)),
    !rows.length ? createElement("div", ui.at("empty"), drawCell(ui.say, empty)) : [
      createElement("i", { ...ui.at("guard"), key: "before", ref: steps.before, tabIndex: 0, "aria-hidden": "true", onFocus: steps.onGuard }),
      one && createElement("div", { ...ui.at("tabs"), key: "tabs", ref: tabs, role: "tablist", "aria-labelledby": ui.id("label"), onScroll: beyond }, sign("before"), lanes.value.map(lane => head(lane, countOf(cardsIn(lane.id)), (shares.value.get(lane.id) ?? 0) > 0)), sign("after")),
        banded.value
          ? drawBands({
            at: ui.at, say: ui.say, single: one, lanes: lanes.value, bands: banded.value.bands, open, widths: stands.value.widths, moving: now,
            folded, toggle: band => set(bandKey(band.id), folded(band)), header: body,
            track: drawTrack,
          })
        : createElement("div", { ...ui.at("lanes"), key: "lanes" }, lanes.value.map(body)),
      guard(steps.after),
    ],
    now && now.verdict && createElement("div", { ...ui.at("ghost", { no: isRefused(now.verdict) }), "aria-hidden": "true", style: { insetInlineStart: `${Math.min(now.x, Math.max(0, room.value - 17) * em.value)}px`, insetBlockStart: `${now.y}px` } },
      createElement("span", ui.at("ghost-name"), ui.props.peek().name(now.row)), createElement("span", ui.at("ghost-says"), createElement(Icon, { name: isRefused(now.verdict) ? "x" : "arrow-right" }), inLanguage(isRefused(now.verdict) ? now.verdict.refused : now.verdict, language))));
  };
});

export type ColumnsProps<T> = Entries<T> & {
  readonly lanes: readonly Lane[]; readonly lane: (row: T) => string; readonly by?: string | undefined;
  readonly bands?: readonly Lane[] | undefined; readonly band?: ((row: T) => string) | undefined;
  readonly chosen?: State<ReadonlySet<string>> | undefined;
  readonly part?: ((row: T) => string) | undefined; readonly parts?: readonly Group[] | undefined;
  readonly widths?: State<Widths> | undefined; readonly means?: ((row: T, lane: string) => Verdict) | undefined; readonly onMove?: ((row: T, lane: string, event: Event) => unknown) | undefined;
};
/** The columns with the type of their rows. */
export const columns = <T, const F extends Fact<T> = Fact<T>>(props: ColumnsProps<T> & { readonly facts: readonly (F & CheckedFacts<T, F>)[] }): Child => createElement(Columns, props as unknown as ColumnsProps<Row>);
