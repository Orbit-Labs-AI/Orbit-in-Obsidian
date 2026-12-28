import { batch } from "@preact/signals";
import { createElement, createRef } from "preact";
import { component, derived, state, type Child, type Live, type State, type Ui } from "../../component.ts";
import { drag } from "../../drag.ts";
import { drawCell, entryProps, isNothing, type Cell, type Entries, type Group, type Row } from "../../entries.ts";
import { folding } from "../../folds.ts";
import { isCut } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { claimKeys, composing, openLayer } from "../../layers.ts";
import { long, type Long } from "../../long.ts";
import { byKeys } from "../../press.ts";
import { s } from "../../schema.ts";
import { steady } from "../../steady.ts";
import { walk } from "../../walk.ts";
import { asWritten, fill, inLanguage, type Language, type Words } from "../../words.ts";
import { Path, type Step } from "../path/path.ts";
import { Segmented } from "../segmented/segmented.ts";
import { Toolbar, type ToolbarAction } from "../toolbar/toolbar.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import { GAP, PARTS, SINGLE, STRIP, TRACK, WIDEST, families, first, share, type Card, type Part } from "./layout.ts";

export type Lane = {
  readonly id: string;
  readonly name: Words;
  /** Before the name, such as the sign of a status. */
  readonly sign?: Child;
  /** Beside the number of its rows, such as how many are overdue. */
  readonly more?: Cell;
  /** A strip until somebody opens it: for what is finished. */
  readonly folded?: boolean;
};
/** What a move means, said before it is made; or why it cannot be. */
export type Verdict = Words | { readonly refused: Words };

const TEXT_PX = 16, LEAST_HIGH_EM = 24, HEADED = 8, PAGE = 0.85;
const CONTROL = 'button, a, input, select, textarea, [role="button"], [role="link"], [contenteditable="true"]';
const OTHERS: Lane = { id: "", name: ["其他", "Other"] };
const WORDS = {
  below: ["下面还有 {count} 项", "{count} more below"], all: ["一共 {count} 项，到底了", "That is all {count}"], none: ["这里还没有内容", "Nothing here yet"], parts: ["另有 {count} 项", "{count} more"], here: ["{count} 项在这一列", "{count} of its parts are here"],
  whole: ["全文", "Full name"], more: ["更多", "More"], move: ["移到…", "Move to…"], to: ["移到“{name}”", "Move to “{name}”"], is: ["现在就在这里", "It is here now"], add: ["新建", "Add"], unread: ["未读", "Unread"],
  lift: ["拿起“{name}”。左右键选一列，空格放下，Esc 取消。", "Picked up “{name}”. Left and right choose a column, Space drops it, Escape cancels."], moved: ["已移到“{name}”", "Moved to “{name}”"], back: ["没有移动", "Not moved"],
} as const satisfies Record<string, Words>;

const laneKey = (id: string) => `lane\n${id}`;
const isRefused = (verdict: Verdict): verdict is { readonly refused: Words } => !Array.isArray(verdict);

/** What one can stand on: the head of a column, a row, the whole that heads a card, or the line for its other parts. */
type Entry = { readonly id: string; readonly kind: "row" | "whole" | "more"; readonly part: Part<Row>; readonly count: number; readonly lead: boolean };
type How = Pick<Entries<Row>, "name" | "title" | "sign" | "after" | "more" | "belongs" | "facts" | "unread" | "done" | "group"> & { readonly groups: ReadonlyMap<string, Words>; readonly dense: boolean; readonly acts: boolean };
type Doing = {
  readonly at: Ui<{}, {}>["at"];
  readonly language: Live<Language>;
  readonly here: Live<string | null>;
  readonly lifted: Live<string | null>;
  open(row: Row, beside: boolean): void;
  unfold(card: Card<Row>): void;
  menu(entry: Entry): void;
  drawn(): void;
  /** Whether this track keeps the column where it is: the one with the focus, else the first. */
  steers(column: string): boolean;
  join(track: Joined): () => void;
};
type Joined = { readonly lane: string; readonly column: string; readonly long: Long; readonly cards: Live<readonly Card<Row>[]> };

const entriesOf = (card: Card<Row>, all: boolean): readonly Entry[] => {
  const { whole, parts } = card, some = all || parts.length <= PARTS + 1 ? parts : parts.slice(0, PARTS);
  return [
    ...whole ? [{ id: `${card.id}\nwhole`, kind: "whole", part: whole, count: parts.length, lead: true } as const] : [],
    ...some.map((part, at) => ({ id: part.id, kind: "row", part, count: 0, lead: at === 0 && !whole }) as const),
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
  ui.drawn(() => { if (name.current && !whole.peek()) cut.value = isCut(name.current); });
  return ({ card, row, id, kind, depth, count, lead, how, doing }) => {
    const { at } = doing, say = (words: Words) => ui.say(words), { path } = card, done = kind === "row" && how.done?.(row) === true;
    const cell = (part: string, ...kids: unknown[]) => createElement("div", { ...at(part), role: "gridcell" }, ...kids as Child[]);
    const about = { ...at("entry", { kind, done, lead, depth: depth > 0, lifted: lifted.value, unread: kind === "row" && how.unread?.(row) === true }), role: "row", tabIndex: stop.value ? 0 : -1, "data-id": id, "aria-level": lead ? 1 : 2, style: { "--orbit-level": depth } };
    if (kind === "more") return createElement("div", about, cell("rest", say(fill(WORDS.parts, { count }))));
    const root = path[0]?.row ?? card.whole?.row ?? row, project = (one: Row) => how.group ? how.groups.get(how.group(one) ?? "") : undefined, own = project(row), top = project(root);
    const steps: Step[] = [...top ? [{ id: "\ngroup", name: top }] : [], ...path.map(step => ({ id: step.id, name: asWritten(how.name(step.row)), onOpen: (beside: boolean) => doing.open(step.row, beside) }))];
    const facts = kind === "whole" ? [] : how.facts, last = facts.slice(-2).map(fact => [fact, fact.draw(row)] as const).filter(([, cell]) => !isNothing(cell)), before = how.dense || depth > 0 || !lead && card.parts.length > 1 ? [] : facts.slice(0, -2).map(fact => [fact, fact.draw(row)] as const).filter(([, cell]) => !isNothing(cell));
    const after = how.after?.(row), more = lead && !how.dense ? how.more?.(row) : null, belongs = lead && card.apart ? how.belongs?.(row) : null;
    const fact = ([one, cell]: typeof last[number]) => createElement("span", { ...at("fact", { end: one.end === true }), key: one.id }, createElement("span", { ...at("fact-name"), "data-unseen": one.named ? undefined : "" }, say(one.name), " "), drawCell(say, cell));
    return createElement("div", about,
      lead && steps.length > 0 && cell("path", createElement(Path, { steps, most: 1 })),
      !isNothing(belongs) && cell("path", drawCell(say, belongs)),
      cell("line",
        how.sign && createElement("span", at("sign"), how.sign(row)),
        createElement("span", { ...at("name", { whole: whole.value }), ref: name }, how.unread?.(row) && createElement("span", { class: "orbit", "data-unseen": "" }, say(WORDS.unread), " "), how.title ? drawCell(say, how.title(row)) : how.name(row), !isNothing(after) && createElement("span", at("after"), drawCell(say, after))),
        how.acts && kind === "row" && createElement(UnfoldingAction, { icon: "ellipsis", label: WORDS.more, words: "icon", toward: "start", onPress: () => doing.menu({ id, kind, part: { id, row, depth }, count, lead }) })),
      cut.value && !whole.value && cell("full", createElement("span", { ...at("full-word"), role: "button", tabIndex: 0, onClick: () => { whole.value = true; }, onKeyDown: byKeys(() => { whole.value = true; }) }, say(WORDS.whole))),
      kind === "whole" && cell("quiet", say(fill(WORDS.here, { count }))),
      last.length > 0 && cell("main", last.map(fact)),
      (before.length > 0 || own !== top && own !== undefined) && cell("quiet", own !== top && own !== undefined && createElement("span", at("fact"), say(own)), before.map(fact)),
      !isNothing(more) && cell("quiet", drawCell(say, more)));
  };
});

/** Cards below each other, of which only those are drawn that can be seen. */
const Track = component({
  id: "columns-track", name: ["一轨卡片", "Track of cards"], purpose: ["分列里的一轨。", "One track of Columns."], role: "rowgroup", keys: [], words: {}, states: {},
  props: { lane: s.text(), column: s.text(), cards: s.own<readonly Card<Row>[]>(), all: s.own<ReadonlySet<string>>(), kept: s.optional(s.text()), how: s.own<How>(), doing: s.own<Doing>() },
}, ui => {
  const { lane, column, doing } = ui.props.peek(), cards = derived(() => ui.props.value.cards), em = parseFloat(ui.ground.win.peek().getComputedStyle(ui.ground.win.peek().document.body).getPropertyValue("--font-text-size")) || TEXT_PX;
  const rows = long(ui, derived(() => cards.value.map(card => card.id)), { guess: derived(() => { const list = cards.value; return Math.round(em * (list.reduce((sum, card) => sum + card.high, 0) / (list.length || 1))) || em * 8; }), more: 2, steers: () => doing.steers(column) });
  ui.life.own(doing.join({ lane, column, long: rows, cards }));
  ui.drawn(() => { rows.settle(); ui.props.peek().doing.drawn(); });
  return ({ cards, all, kept, how, doing }) => {
    const { from, to, above, below } = rows.span.value, end = Math.min(to, cards.length), stay = kept === undefined ? -1 : rows.index(kept);
    const shown = [...stay >= 0 && stay < from ? [stay] : [], ...Array.from({ length: Math.max(0, end - from) }, (_, at) => from + at), ...stay >= end ? [stay] : []];
    return createElement("div", { ...doing.at("track"), ref: rows.body, role: "rowgroup", "data-column": column },
      createElement("i", { ...doing.at("fill"), key: "\nabove", ref: rows.above, "aria-hidden": "true", style: { blockSize: `${above}px` } }),
      shown.map(at => { const card = cards[at]!, away = at < from || at >= end; return createElement("div", { ...doing.at("card", { away }), key: card.id, "data-card": card.id, style: { insetBlockStart: away ? `${rows.top(at)}px` : null } },
        entriesOf(card, all.has(card.id)).map(({ id, kind, part, count, lead }) => createElement(EntryView, { key: id, card, row: part.row, id, kind, depth: part.depth, count, lead, how, doing }))); }),
      createElement("i", { ...doing.at("fill"), key: "\nbelow", ref: rows.below, "aria-hidden": "true", style: { blockSize: `${below}px` } }));
  };
});

const countOf = (list: readonly Card<Row>[]) => list.reduce((sum, card) => sum + card.parts.length, 0);

/** Says how far the column goes, so that nobody takes the edge of the window for its end. */
const Foot = component({
  id: "columns-foot", name: ["列底", "Foot of a column"], purpose: ["说明下面还有多少。", "Says how much there is below."], role: "none", keys: [], words: WORDS, states: {},
  props: { lane: s.text(), count: s.number(), tracks: s.own<Live<ReadonlySet<Joined>>>(), at: s.own<Doing["at"]>(), page: s.own<() => number>() },
}, ui => {
  const { lane, tracks, page } = ui.props.peek(), mine = derived(() => [...tracks.value].filter(track => track.lane === lane));
  const below = derived(() => mine.value.reduce((sum, { long, cards }) => { const rest = long.rest.value, at = Math.floor(rest), cut = cards.value[at]; return sum + countOf(cards.value.slice(at + 1)) + (cut ? Math.ceil(cut.parts.length * (1 - rest + at)) : 0); }, 0));
  return ({ at, count }) => createElement("div", { ...at("foot", { more: below.value > 0 }), onClick: () => { if (below.peek()) mine.peek()[0]?.long.scroll(page()); } },
    below.value > 0 && createElement(Icon, { name: "arrow-down" }), ui.say(fill(below.value > 0 ? WORDS.below : WORDS.all, { count: below.value || count })));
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
    /** Names, people and dates only. */
    dense: s.preset(s.flag(), false),
    /** Headings within a column, such as overdue and later. They stand from eight cards on. */
    part: s.optional(s.own<(row: Row) => string>()),
    parts: s.optional(s.own<readonly Group[]>()),
    /** Said at the pointer and in the list of Move to, before anything happens. */
    means: s.optional(s.own<(row: Row, lane: string) => Verdict>()),
    onMove: s.optional(s.act<[row: Row, lane: string]>()),
    onAdd: s.optional(s.act<[lane: string]>()),
  },
  words: WORDS,
  role: "treegrid",
  keys: [
    { press: "ArrowDown", does: ["下一项", "Next item"] }, { press: "ArrowUp", does: ["上一项，再到列名", "Item before, then the name of the column"] }, { press: "ArrowRight", does: ["右边一列", "Column to the right"] }, { press: "ArrowLeft", does: ["左边一列", "Column to the left"] },
    { press: "Enter", does: ["打开这一项，或打开、收起一列", "Opens the item, or opens and collapses a column"] }, { press: " ", does: ["拿起这一项；左右键选列，再按放下，Esc 取消", "Picks it up; left and right choose a column, again drops it, Escape cancels"] },
    { press: "Home", does: ["这一列的开头", "Top of the column"] }, { press: "End", does: ["这一列的末尾", "End of the column"] }, { press: "Shift+F10", does: ["这一项的操作，包括移到别的列", "What one can do with it, also move it"] },
  ],
  states: {
    rest: ["按状态分列", "Columns by status"], dense: ["紧凑", "Dense"], strips: ["空的、已完成的和放不下的列是窄条", "Empty, finished and surplus columns are strips"], family: ["一家在一张卡片上", "A family on one card"],
    headed: ["长的列有小标题", "Headings in a long column"], refused: ["不能移到那里，并说明原因", "It cannot go there, with the reason"], narrow: ["窄处一次一列", "One column at a time in a narrow place"], long: ["几千项", "Thousands of items"], empty: ["没有内容", "Nothing there"],
  },
}, ui => {
  const { life, ground, host } = ui, { folds, set } = folding(host, ui.props.peek().place);
  const root = createRef<HTMLElement>(), em = state(TEXT_PX), room = state(0), high = state(0), all = state<ReadonlySet<string>>(new Set()), said = state<Words | null>(null);
  const moving = state<{ readonly row: Row; readonly id: string; readonly from: string; readonly to: string | null; readonly verdict: Verdict | null; readonly x: number; readonly y: number } | null>(null);
  const tracks = state<ReadonlySet<Joined>>(new Set());
  const measured = derived(() => room.value > 0), single = derived(() => room.value < SINGLE);

  const given = steady(() => { const { rows, id, name, parent, lane } = ui.props.value; return { rows, id, name, parent, lane }; });
  let before = new Map<string, Card<Row>>();
  const cards = derived(() => { const { lane, ...shape } = given.value, found = families(shape, lane, before); before = new Map([...found.values()].flat().map(card => [card.id, card])); return found; });
  /** The columns in their order, and one more for rows that name another. */
  const lanes = derived(() => { const { lanes } = ui.props.value, known = new Set(lanes.map(lane => lane.id)), lost = [...cards.value.keys()].filter(id => !known.has(id)); return lost.length && !known.has("") ? [...lanes, OTHERS] : lanes; });
  const cardsIn = (id: string) => id !== "" || ui.props.value.lanes.some(lane => lane.id === "") ? cards.value.get(id) ?? [] : [...cards.value].filter(([lane]) => !ui.props.value.lanes.some(one => one.id === lane)).flatMap(([, list]) => list);
  const wants = derived(() => { const used = [...folds.value.keys()]; return lanes.value.map(lane => { const list = cardsIn(lane.id), rows = countOf(list), key = laneKey(lane.id); return { id: lane.id, open: folds.value.get(key) ?? (rows > 0 && !lane.folded), used: folds.value.get(key) ? used.indexOf(key) + 1 : 0, rows, cards: list.length, high: list.reduce((sum, card) => sum + card.high, 0) }; }); });
  /** What stood open stays open while rows come and go, until a person opens something else. */
  let stood: ReadonlySet<string> = new Set();
  const shares = derived(() => {
    const list = wants.value.map(want => ({ ...want, stood: stood.has(want.id) })), open = list.filter(want => want.open);
    const now = open.length ? open.reduce((best, want) => first(want, best) ? want : best) : list[0];
    const found = single.value ? new Map(list.map(want => [want.id, want === now ? 1 : 0])) : share(list, room.value, high.value / em.value - 5);
    if (measured.value) stood = new Set([...found].filter(([, tracks]) => tracks > 0).map(([id]) => id));
    return found;
  });
  const facts = steady(() => { const { facts, by } = ui.props.value; return by === undefined ? facts : facts.filter(fact => fact.id !== by); });
  const groups = derived(() => ui.props.value.groups), names = derived(() => new Map(groups.value?.map(group => [group.id, group.name])));
  const how = steady<How>(() => { const { name, title, sign, after, more, belongs, unread, done, group, dense, actions, onMove } = ui.props.value; return { name, title, sign, after, more, belongs, unread, done, group, dense, facts: facts.value, groups: names.value, acts: actions !== undefined || onMove !== undefined }; });

  /** The headed parts of a column, each dealt out to its tracks: like a line of text from left to right, then the next one. */
  const laidOut = derived(() => lanes.value.flatMap(lane => {
    const count = shares.value.get(lane.id) ?? 0, list = cardsIn(lane.id), { part, parts = [] } = ui.props.value;
    if (!count) return [];
    const headed = part !== undefined && list.length >= HEADED, known = new Set(parts.map(one => one.id));
    const groups: readonly { readonly head: Group | null; readonly cards: readonly Card<Row>[] }[] = headed ? [...parts.map(head => ({ head, cards: list.filter(card => part(card.parts[0]!.row) === head.id) })), { head: null, cards: list.filter(card => !known.has(part(card.parts[0]!.row))) }].filter(one => one.cards.length) : [{ head: null, cards: list }];
    return [{ lane, count, rows: countOf(list), sections: groups.map(({ head, cards }) => ({ head, tracks: Array.from({ length: count }, (_, track) => cards.filter((_, at) => at % count === track)) })) }];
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
      for (const { tracks } of open.sections) tracks.forEach((list, track) => { for (const card of list) for (const entry of entriesOf(card, all.value.has(card.id))) { add(entry.id, `${key}\n${track}`); cardOf.set(entry.id, card); entryOf.set(entry.id, entry); } });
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
  const steps = walk(ui, {
    index: id => ways.peek().places.get(id) ?? -1, element, settle() {}, page: (index, way) => index + way * 5,
    go(index) { const id = ways.peek().steps[index]!.id, track = trackOf(id); if (track) track.long.go(track.at); else element(id)?.scrollIntoView({ block: "nearest", inline: "nearest" }); },
  }, derived(() => ways.value.steps), {
    fold() {}, enter: (id, event) => enter(id, event.metaKey || event.ctrlKey),
    key(event, id) {
      const { steps: list, columnOf, places, entryOf } = ways.peek(), at = places.get(id)!, column = columnOf.get(id), entry = entryOf.get(id);
      const along = (from: number, way: 1 | -1) => { for (let next = from; list[next]; next += way) if (columnOf.get(list[next]!.id) === column) return next; return -1; };
      if (event.altKey && entry?.kind === "row" && (event.key === "ArrowLeft" || event.key === "ArrowRight")) { lift(entry); choose(event.key === "ArrowRight" ? 1 : -1); return true; }
      if (event.metaKey || event.ctrlKey || event.altKey) return false;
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

  const verdictOf = (row: Row, lane: string): Verdict => { const { means } = ui.props.peek(), name = lanes.peek().find(one => one.id === lane)?.name ?? OTHERS.name; return means?.(row, lane) ?? fill(WORDS.to, { name }); };
  const move = (row: Row, id: string, lane: string) => {
    const verdict = verdictOf(row, lane), { onMove } = ui.props.peek(), name = lanes.peek().find(one => one.id === lane)?.name ?? OTHERS.name;
    if (isRefused(verdict)) { said.value = verdict.refused; return; }
    steps.current.value = id;
    said.value = fill(WORDS.moved, { name });
    try { void Promise.resolve(onMove?.(row, lane)).catch(error => ground.report(error)); } catch (error) { ground.report(error); }
  };
  /** The way of the keys: what is picked up stands at the column that it would go to, with what that means. */
  let carrying: ReturnType<typeof life.child> | null = null;
  const lift = (entry: Entry) => {
    const lane = laneOf(entry.id);
    if (!ui.props.peek().onMove || carrying || lane === undefined) return;
    const { row } = entry.part, one = carrying = life.child();
    one.own(() => { carrying = null; moving.value = null; });
    moving.value = { row, id: entry.id, from: lane, to: null, verdict: null, x: 0, y: 0 };
    said.value = fill(WORDS.lift, { name: ui.props.peek().name(row) });
    one.on(ground.win.peek(), "pointerdown", () => one.end(), { capture: true });
    claimKeys(ground, one, event => {
      if (composing(event)) return true;
      const now = moving.peek();
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") choose(event.key === "ArrowRight" ? 1 : -1);
      else if (event.key === "Escape" || event.key === "Tab") { one.end(); said.value = WORDS.back; }
      else if (event.key === " " || event.key === "Enter") { one.end(); if (now && now.to !== null && now.to !== now.from) move(now.row, now.id, now.to); else said.value = WORDS.back; }
      return true;
    });
  };
  const choose = (way: 1 | -1) => {
    const now = moving.peek(), list = lanes.peek();
    if (!now) return;
    const at = list.findIndex(lane => lane.id === (now.to ?? now.from)), next = list[Math.max(0, Math.min(at + way, list.length - 1))]!, verdict = next.id === now.from ? WORDS.is : verdictOf(now.row, next.id);
    const place = root.current!.querySelector(`[data-lane="${ground.win.peek().CSS.escape(next.id)}"]`)?.getBoundingClientRect(), box = root.current!.getBoundingClientRect();
    moving.value = { ...now, to: next.id, verdict, x: (place?.left ?? box.left) - box.left, y: (place?.top ?? box.top) - box.top + em.peek() * 2.75 };
    said.value = isRefused(verdict) ? verdict.refused : verdict;
  };

  const moveTo = (entry: Entry, anchor: Element) => {
    const { row } = entry.part, from = laneOf(entry.id), value = state(from ?? "");
    openLayer(ground, life, { kind: "popover", anchor, align: "end", draw: layer => createElement(Segmented, {
      label: WORDS.move, along: "column", value, onPick: lane => { layer.close(); if (lane !== from) move(row, entry.id, lane); },
      options: lanes.value.map(lane => { const verdict = lane.id === from ? WORDS.is : verdictOf(row, lane.id); return { id: lane.id, label: lane.name, count: countOf(cardsIn(lane.id)), ...isRefused(verdict) ? { blocked: verdict.refused, note: verdict.refused } : { note: verdict } }; }),
    }) });
  };
  const doing: Doing = {
    at: ui.at, language: host.language, here, lifted: derived(() => moving.value?.id ?? null),
    open: (row, beside) => { ui.props.peek().onOpen?.(row, beside); },
    unfold(card) { all.value = new Set(all.peek()).add(card.id); },
    menu(entry) {
      const { actions, name, onMove } = ui.props.peek(), { row } = entry.part, at = element(entry.id), anchor = at?.querySelector("button.orbit-unfolding-action") ?? at;
      if (!anchor) return;
      const own = actions?.(row) ?? [], list: readonly ToolbarAction[] = [...onMove ? [{ id: "\nmove", icon: "move", label: WORDS.move, onPress: () => moveTo(entry, anchor) }] : [], ...own];
      if (list.length) openLayer(ground, life, { kind: "popover", anchor, align: "end", draw: layer => createElement(Toolbar, { label: asWritten(name(row)), along: "column", edge: "start", words: "shown", actions: list.map(action => ({ ...action, onPress: () => { layer.close(); return action.onPress(); } })) }) });
    },
    drawn: () => steps.settle(),
    steers(column) { const at = here.peek(), own = at === null ? undefined : ways.peek().columnOf.get(at), lane = (key: string) => key.slice(0, key.lastIndexOf("\n")); return own !== undefined && ways.peek().entryOf.has(at!) && lane(own) === lane(column) ? own === column : column.endsWith("\n0"); },
    join(track) { batch(() => { tracks.value = new Set(tracks.peek()).add(track); }); return () => { const next = new Set(tracks.peek()); next.delete(track); tracks.value = next; }; },
  };

  const entryAt = (event: Event) => { const target = event.target as Element, at = target.closest<HTMLElement>("[data-id]"), id = at?.dataset.id; return at && id !== undefined ? { target, at, id, entry: ways.peek().entryOf.get(id) } : null; };
  const onClick = (event: MouseEvent) => {
    const hit = entryAt(event);
    if (!hit || event.defaultPrevented || !ground.win.peek().getSelection()?.isCollapsed) return;
    const control = hit.target.closest(CONTROL);
    if (control && control !== hit.at && hit.at.contains(control)) return;
    enter(hit.id, event.metaKey || event.ctrlKey);
  };
  const carry = (down: PointerEvent) => {
    const hit = entryAt(down), entry = hit?.entry, control = hit?.target.closest(CONTROL), lane = hit && laneOf(hit.id);
    if (!hit || entry?.kind !== "row" || lane == null || !ui.props.peek().onMove || control && hit.at.contains(control)) return null;
    const { row } = entry.part;
    let went = false;
    const follow = (event: PointerEvent) => {
      const box = root.current!.getBoundingClientRect(), under = root.current!.ownerDocument.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-lane]"), to = under && root.current!.contains(under) ? under.dataset.lane! : null;
      const same = moving.peek()?.to === to && moving.peek()?.verdict != null, verdict = to === null ? null : same ? moving.peek()!.verdict : to === lane ? WORDS.is : verdictOf(row, to);
      moving.value = { row, id: hit.id, from: lane, to, verdict, x: event.clientX - box.left, y: event.clientY - box.top + 18 };
    };
    follow(down);
    return {
      move(_dx: number, _dy: number, event: PointerEvent) { went = true; follow(event); },
      drop() { const now = moving.peek(); moving.value = null; if (!went) doing.menu(entry); else if (now && now.to !== null && now.to !== lane) move(row, hit.id, now.to); },
      cancel() { moving.value = null; said.value = WORDS.back; },
    };
  };

  /** As high as what can be seen from its place on, so a column scrolls and the page around it does not; far down on a page it takes most of a view. */
  const measure = () => {
    const at = root.current, win = ground.win.peek();
    if (!at) return;
    const size = parseFloat(win.getComputedStyle(at).fontSize), box = at.getBoundingClientRect();
    let around: HTMLElement | null = at.parentElement;
    while (around && around !== win.document.body && around !== win.document.documentElement && win.getComputedStyle(around).overflowY === "visible") around = around.parentElement;
    const own = around !== null && around !== win.document.body && around !== win.document.documentElement, frame = own ? around!.getBoundingClientRect() : { top: -win.scrollY }, view = own ? around!.clientHeight : win.innerHeight;
    const offset = box.top - frame.top + (own ? around!.scrollTop : 0), left = view - offset - (own ? parseFloat(win.getComputedStyle(around!).paddingBlockEnd) || 0 : 0);
    batch(() => { em.value = size; room.value = Math.floor(box.width / size * 10) / 10; high.value = Math.round(Math.max(LEAST_HIGH_EM * size, left >= view * 0.4 ? left : view * 0.8)); });
  };
  let begun = false;
  ui.drawn(() => {
    const at = root.current;
    if (at && !begun) {
      begun = true;
      life.size(at, measure);
      life.effect(() => { const win = ground.win.value; measure(); return life.on(win, "resize", measure); });
      life.moved(at, measure);
      drag(ground, life, at, carry, { hold: true });
    }
    steps.settle();
  });

  const head = (lane: Lane, count: number, open: boolean) => {
    const key = laneKey(lane.id), tab = single.value, name = ui.say(lane.name), more = lane.more, target = moving.value !== null && moving.value.to === lane.id && moving.value.from !== lane.id;
    return createElement("div", {
      ...ui.at(tab ? "tab" : open ? "head" : "strip", { target: target && !open ? isRefused(moving.value!.verdict!) ? "no" : "yes" : null }), key, "data-id": key, ...tab || !open ? { "data-lane": lane.id } : {}, role: tab ? "tab" : "button", tabIndex: here.value === key ? 0 : -1, "aria-selected": tab ? open : undefined, "aria-expanded": tab ? undefined : open,
    },
    !tab && open && createElement("span", ui.at("fold"), createElement(Icon, { name: "chevron-down" })),
    lane.sign && createElement("span", ui.at("sign"), lane.sign),
    createElement("span", ui.at("title"), name),
    createElement("span", ui.at("count"), count),
    !isNothing(more) && createElement("span", ui.at("late"), drawCell(ui.say, more)));
  };

  return ({ label, rows, empty, onAdd, onOpen }) => {
    const one = single.value, open = laidOut.value, now = moving.value, kept = here.value === null ? undefined : ways.value.cardOf.get(here.value)?.id, language = host.language.value;
    const guard = (ref: typeof steps.before) => createElement("i", { ...ui.at("guard"), ref, tabIndex: rows.length ? 0 : -1, "aria-hidden": "true", onFocus: steps.onGuard });
    const body = (lane: Lane) => {
      const own = open.find(found => found.lane.id === lane.id);
      if (!own) return one ? null : head(lane, countOf(cardsIn(lane.id)), false);
      const target = now !== null && now.to === lane.id && now.from !== lane.id && now.verdict !== null ? isRefused(now.verdict) ? "no" : "yes" : null;
      return createElement("section", { ...ui.at("lane", { target }), key: lane.id, "data-lane": lane.id, role: "treegrid", "aria-labelledby": ui.id(`name-${lane.id}`), style: { flexGrow: own.count, maxInlineSize: one ? null : `${own.count * (WIDEST + GAP) - GAP}em` } },
        createElement("span", { class: "orbit", id: ui.id(`name-${lane.id}`), hidden: true }, ui.say(lane.name), " ", own.rows),
        !one && createElement("div", ui.at("top"), head(lane, own.rows, true), onAdd && createElement(UnfoldingAction, { icon: "plus", label: WORDS.add, toward: "start", onPress: () => onAdd(lane.id) })),
        createElement("div", ui.at("body"), own.rows === 0 && createElement("p", ui.at("none"), ui.say("none")), own.sections.map(({ head, tracks }) => createElement("div", { ...ui.at("section"), key: head?.id ?? "\n" },
          head && createElement("div", ui.at("heading"), ui.say(head.name)),
          createElement("div", { ...ui.at("tracks"), style: { gridTemplateColumns: `repeat(${own.count}, minmax(0, 1fr))` } }, tracks.map((list, track) => createElement(Track, { key: `${track} ${one}`, lane: lane.id, column: `${laneKey(lane.id)}\n${track}`, cards: list, all: all.value, kept: kept !== undefined && list.some(card => card.id === kept) ? kept : undefined, how: how.value, doing })))))),
        own.rows > 0 && createElement(Foot, { lane: lane.id, count: own.rows, tracks, at: ui.at, page: () => (single.peek() ? ground.win.peek().innerHeight : high.peek()) * PAGE }));
    };
    return createElement("div", {
      ...ui.at(undefined, { single: one, moving: now !== null, dense: how.value.dense, opens: onOpen !== undefined }), ref: root, role: "group", "aria-labelledby": ui.id("label"), style: { blockSize: one || !rows.length ? null : `${high.value}px` },
      onKeyDown: steps.onKeyDown, onFocusIn: steps.onFocusIn, onFocusOut: steps.onFocusOut, onClick, onAuxClick: (event: MouseEvent) => { const hit = entryAt(event); if (event.button === 1 && hit?.entry && !hit.target.closest(CONTROL)) enter(hit.id, true); },
      onContextMenu: (event: MouseEvent) => { const hit = entryAt(event); if (hit?.entry?.kind === "row" && how.peek().acts) { event.preventDefault(); if (!now) doing.menu(hit.entry); } },
    },
    createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
    createElement("div", { ...ui.at("said"), role: "status", "data-unseen": "" }, said.value && inLanguage(said.value, language)),
    !rows.length ? createElement("div", ui.at("empty"), drawCell(ui.say, empty)) : [
      createElement("i", { ...ui.at("guard"), key: "before", ref: steps.before, tabIndex: 0, "aria-hidden": "true", onFocus: steps.onGuard }),
      one && createElement("div", { ...ui.at("tabs"), key: "tabs", role: "tablist", "aria-labelledby": ui.id("label") }, lanes.value.map(lane => head(lane, countOf(cardsIn(lane.id)), (shares.value.get(lane.id) ?? 0) > 0))),
      createElement("div", { ...ui.at("lanes"), key: "lanes" }, lanes.value.map(body)),
      guard(steps.after),
    ],
    now && now.verdict && createElement("div", { ...ui.at("ghost", { no: isRefused(now.verdict) }), "aria-hidden": "true", style: { insetInlineStart: `${Math.min(now.x, Math.max(0, room.value - 17) * em.value)}px`, insetBlockStart: `${now.y}px` } },
      createElement("span", ui.at("ghost-name"), ui.props.peek().name(now.row)), createElement("span", ui.at("ghost-says"), createElement(Icon, { name: isRefused(now.verdict) ? "x" : "arrow-right" }), inLanguage(isRefused(now.verdict) ? now.verdict.refused : now.verdict, language))));
  };
});

export type ColumnsProps<T> = Entries<T> & {
  readonly lanes: readonly Lane[]; readonly lane: (row: T) => string; readonly by?: string | undefined; readonly dense?: boolean | undefined;
  readonly part?: ((row: T) => string) | undefined; readonly parts?: readonly Group[] | undefined;
  readonly means?: ((row: T, lane: string) => Verdict) | undefined; readonly onMove?: ((row: T, lane: string) => unknown) | undefined; readonly onAdd?: ((lane: string) => unknown) | undefined;
};
/** The columns with the type of their rows. */
export const columns = <T>(props: ColumnsProps<T>): Child => createElement(Columns, props as unknown as ColumnsProps<Row>);
