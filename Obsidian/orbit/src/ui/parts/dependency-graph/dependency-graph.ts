import { untracked } from "@preact/signals";
import { createElement, createRef } from "preact";
import type { CausesMap, MapFault, MapGoal, MapItem, Tie } from "../../../shared/graph/map.ts";
import type { Beside, DependencyGraphProps, Ties } from "../../causes.ts";
import { component, derived, state, type Child, type Live, type State } from "../../component.ts";
import { drag } from "../../drag.ts";
import { drawCell, entryProps, lastWord, type Row } from "../../entries.ts";
import { filling } from "../../filling.ts";
import { Icon } from "../../icon.ts";
import { long } from "../../long.ts";
import { minute } from "../../minute.ts";
import { byKeys, pressing, type Opens } from "../../press.ts";
import { s } from "../../schema.ts";
import { steady } from "../../steady.ts";
import { walk } from "../../walk.ts";
import { asWritten, counted, fill, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { list } from "../list/list.ts";
import { menu } from "../menu/menu.ts";
import { PickerList, type PickerOption } from "../picker/picker.ts";
import { popover } from "../popover/popover.ts";
import { sentence } from "../sentence-pattern/sentence-pattern.ts";
import { due as dueWords } from "../time/said.ts";
import { Time } from "../time/time.ts";
import { Toolbar, type ToolbarAction } from "../toolbar/toolbar.ts";
import { Item, WORDS as ITEM, type Doing, type How } from "./items.ts";
import { Lines, PORT, SPACE, type Geometry } from "./lines.ts";
import { columnsOf, sheetOf, unsaid, type Piece } from "./sheet.ts";
import { BESIDE, LANE, NARROW, layTracks, openColumns, type Track } from "./tracks.ts";
import { waysOf, type Way } from "./ways.ts";

const LEAST_HIGH_EM = 20, ROW_EM = 6, WHEEL_PX = 40, SWIPE_PX = 48, PAUSE_MS = 300, SEARCH_ABOVE = 8;
const WORDS = {
  ...ITEM,
  back: ["回到", "Back to"], goals: ["换一个终点", "Another goal"], loose: ["{count} 项没有关联的任务", "{count} tasks without relations"], ended: ["已结束 {count} 项", "{count} finished"], steps: ["还有 {count}\u00a0步", "{count}\u00a0more steps"], step: ["还有 1\u00a0步", "1\u00a0more step"], end: ["终点", "Goal"],
  contradict: ["{count} 处日期互相矛盾", "Dates contradict each other in {count} places"], contradicts: ["1 处日期互相矛盾", "Dates contradict each other in 1 place"], some: ["日期有矛盾", "dates contradict each other"], hidden: ["其中有日期互相矛盾", "with dates that contradict each other"],
  close: ["关闭说明", "Close the explanation"], actions: ["可以做什么", "What one can do"], none: ["没有", "Nothing"],
  faults: ["有 {count} 处要先处理", "{count} things have to be settled first"], loop: ["{count} 项互相等待，谁都无法开始", "{count} tasks wait for each other, so none can begin"], waitsFor: ["等待", "waits for"], partOf: ["属于", "is part of"], contains: ["包含", "contains"], related: ["相关的是", "is related to"],
  cut: ["让“{a}”不再等“{b}”", "“{a}” no longer waits for “{b}”"], cutPart: ["把“{a}”移出“{b}”", "Take “{a}” out of “{b}”"],
  duplicate: ["有两份内容不同的记录用了同一个编号", "Two different records have the same ID"], conflicted: ["记录有冲突，打开它来处理", "Its record is in conflict; open it and settle that"], unknownState: ["状态读不出来", "Its status can't be read"],
} as const satisfies Record<string, Words>;

const wordsOf = ({ steps }: { readonly steps: number }): Words => steps === 0 ? WORDS.end : steps === 1 ? WORDS.step : fill(WORDS.steps, { count: steps });
/** About how wide a word for columns is, in letters, with the space around it. */
const wideOf = (text: string) => [...text].reduce((sum, sign) => sum + (sign > "\u2e80" ? 1 : 0.55), 0) * 0.875 + 1;

/** One card on which the focus can stand, also one that has no room at this moment. */
interface Stop { readonly id: string; readonly parent: null; readonly open: null; readonly item: MapItem }
const idOf = (item: MapItem) => item.is === "more" ? item.key : item.task;
const NONE: CausesMap = { goal: { task: "", project: null, due: null, steps: 0, now: 0, parts: { done: 0, all: 0 }, days: null, late: false }, items: [], lines: [], chain: [], closed: [], faults: [] };
/** What the place of the explanation can hold besides the chosen task. */
const ENDED = "\nended", FAULTS = "\nfaults";

export const DependencyGraph = component({
  id: "dependency-graph",
  name: ["依赖图", "Dependency graph"],
  purpose: ["通向一个终点的路：左边是现在能做的，右边是终点，一步一列。它只画算好的结构，自己不计算。", "The way to one goal: at the left what can be done now, at the right the goal, a column for each step. It draws a finished structure and works out nothing."],
  props: {
    ...entryProps, map: s.own<CausesMap | null>(), goals: s.own<readonly MapGoal[]>(), back: s.optional(s.text()), loose: s.optional(s.own<{ readonly count: number; readonly onOpen: () => unknown }>()), day: s.text(),
    other: s.own<(id: string) => Beside>(), chosen: s.own<State<string | null>>(), near: s.own<Live<ReadonlySet<string>>>(), explains: s.own<(id: string) => Child>(), narrow: s.own<() => Child>(), ties: s.optional(s.own<Ties>()),
    onGoal: s.act<[id: string]>(), onBack: s.act(),
  },
  words: WORDS,
  role: "grid",
  keys: [
    { press: "ArrowRight", does: ["到等它的那一项", "To what waits for it"] }, { press: "ArrowLeft", does: ["到它等的那一项", "To what it waits for"] }, { press: "ArrowDown", does: ["同一步里的下一项", "Next one in the same step"] }, { press: "ArrowUp", does: ["同一步里的上一项", "The one before in the same step"] },
    { press: "Home", does: ["到现在能做的第一项", "To the first thing that can be done now"] }, { press: "End", does: ["到终点", "To the goal"] },
    { press: "Enter", does: ["说明它的前因后果；再按一次，走进父任务或打开任务", "Explains what comes before and after it; once more goes into a parent or opens the task"] }, { press: " ", does: ["说明它，或收起说明", "Explains it, or closes the explanation"] },
    { press: "Escape", does: ["收起说明", "Closes the explanation"] }, { press: "Shift+F10", does: ["可以对它做什么", "What one can do with it"] },
  ],
  states: {
    way: ["通向一个终点的路", "The way to one goal"], chosen: ["选中一项，旁边说明它的前因后果", "One is chosen and explained beside the way"], inside: ["走进一个父任务，标题前面是回去的路", "Inside a parent, with the way back before the title"],
    loop: ["互相等待的任务说在标题下面", "Tasks that wait for each other are told below the title"], narrow: ["窄处改成一行行的步骤", "Rows in a narrow place"], empty: ["还没有终点", "No goal yet"],
  },
}, ui => {
  const { life, ground, props, at } = ui, root = createRef<HTMLElement>(), scroller = createRef<HTMLElement>(), { em, room, high, watch, measure } = filling(ui, root, LEAST_HIGH_EM), wide = state(0);
  const map = derived(() => props.value.map ?? NONE), chosen = derived(() => props.value.chosen.value), byId = derived(() => { const { rows, id } = props.value; return new Map(rows.map(row => [id(row), row])); });
  /** What was asked for besides a task: what has ended, what is wrong, or the tasks of one card. */
  const told = state<string | null>(null);

  /** What somebody looks at stands open, with it always now and the goal, and as many columns around it as have room. */
  const asked = state<readonly number[]>([0]), last = derived(() => columnsOf(map.value.items) - 1);
  let stood: ReadonlySet<number> = new Set();
  const open = derived(() => {
    const [first = 0, ...others] = asked.value, near = Array.from({ length: last.value + 1 }, (_, column) => column).sort((a, b) => Math.abs(a - first) - Math.abs(b - first) || b - a), next = openColumns(wide.value, last.value + 1, [Math.min(first, last.value), 0, last.value, ...others, ...near]);
    return next.size === stood.size && [...next].every(column => stood.has(column)) ? stood : stood = next;
  });
  const sheet = derived(() => sheetOf(map.value, open.value)), found = derived(() => waysOf(sheet.value, map.value.lines)), tracks = derived(() => layTracks(wide.value, sheet.value.tracks, found.value.beside, Math.max(0, ...sheet.value.pieces.map(piece => piece.is === "word" ? wideOf(ui.say(wordsOf(piece))) + (piece.late ? 2.25 : 1) : 0))));
  const below = (row: number) => SPACE + Math.max(0, (found.value.below.get(row) ?? 1) - 1) * LANE;
  const rows = long(ui, derived(() => sheet.value.rows), { guess: derived(() => em.value * ROW_EM), more: 2 }), geometry = derived((): Geometry => ({ em: em.value, tracks: tracks.value, top: rows.top, below }));

  const stops = derived(() => map.value.items.map((item): Stop => ({ id: idOf(item), parent: null, open: null, item })).sort(({ item: a }, { item: b }) => a.row - b.row || a.column - b.column));
  /** A task that stands on the card of several is found there. */
  const places = derived(() => new Map(stops.value.flatMap(({ id, item }, index): (readonly [string, number])[] => [[id, index], ...item.is === "more" ? item.tasks.map(task => [task, index] as const) : []]))), stopOf = (id: string | null) => id === null ? undefined : stops.peek()[places.peek().get(id) ?? -1];
  const element = (id: string) => root.current?.querySelector<HTMLElement>(`[data-map] [data-id="${ground.win.peek().CSS.escape(id)}"]`) ?? undefined, firstNow = () => stops.peek().find(stop => stop.item.column === 0);
  const rowOf = ({ item }: Stop) => { const piece = sheet.value.places.get(item.key); return piece?.is === "card" ? piece.row : -1; };

  const look = (stop: Stop | undefined) => { const row = stop ? rowOf(stop) : -1; if (row >= 0) rows.go(row); };
  const nearest = (column: number, all: Iterable<number>) => [...all].sort((a, b) => Math.abs(a - column) - Math.abs(b - column));
  const go = (id: string) => {
    const stop = stopOf(id);
    if (!stop) return;
    if (!open.peek().has(stop.item.column)) asked.value = [stop.item.column];
    look(stop);
  };
  /** Of the columns behind a word the one opens that is next to where somebody looks. */
  const behind = ({ from, to }: Track, at: number) => from > at ? from : to;
  const reveal = (column: number) => {
    asked.value = [column];
    const focused = stopOf(steps.current.peek());
    if (!focused || !open.peek().has(focused.item.column)) steps.current.value = stops.peek().find(stop => stop.item.column === column)?.id ?? null;
  };
  const turn = (way: 1 | -1) => {
    const words = sheet.peek().tracks.filter(track => !track.open), at = asked.peek()[0] ?? 0, next = way > 0 ? words.find(track => track.from > at) : words.findLast(track => track.to < at);
    if (next) reveal(behind(next, at));
  };
  /** The chosen one and what is joined to it stand open as far as there is room, whoever has chosen it; what stood open before gives way last. */
  life.effect(() => {
    const id = chosen.value;
    if (id !== null) untracked(() => {
      told.value = null;
      const stop = stopOf(id);
      if (!stop) return;
      const { key, column } = stop.item, joined = new Set(map.peek().lines.flatMap(({ source, target }) => source === key ? [target] : target === key ? [source] : [])), beside = map.peek().items.filter(item => joined.has(item.key)).map(item => item.column);
      asked.value = [column, ...nearest(column, beside), ...nearest(column, open.peek())];
      go(id);
    });
  });
  const goal = derived(() => map.value.goal.task);
  let was = goal.peek();
  life.effect(() => { const now = goal.value; if (now !== was) untracked(() => { was = now; asked.value = [0]; told.value = null; steps.current.value = null; }); });

  const current = derived(() => chosen.value ?? told.value);
  const tell = (what: string | null) => { props.peek().chosen.value = null; told.value = what; };
  const letGo = () => { const id = current.peek(); tell(null); if (stopOf(id)) steps.to(places.peek().get(id!)!); };
  const several = (id: string) => { const stop = stopOf(id); return stop?.id === id && stop.item.is === "more"; };
  const choose = (id: string) => { if (current.peek() === id) go(id); else if (several(id)) tell(id); else props.peek().chosen.value = id; };
  const openIt = (id: string, beside: boolean) => { const { onOpen, other } = props.peek(), row = byId.peek().get(id); if (row !== undefined) onOpen?.(row, beside); else other(id).onOpen?.(beside); };
  const enter = (id: string, beside: boolean) => {
    const item = stopOf(id)?.item;
    if (beside && !several(id)) openIt(id, true); else if (current.peek() !== id) choose(id); else if (item?.is === "parent") props.peek().onGoal(id); else if (!several(id)) openIt(id, false);
  };
  const menuOf = (id: string, from: Element, event: Event) => {
    const lines = () => { const row = byId.value.get(id); return row === undefined ? [] : (props.value.actions?.(row) ?? []).map(({ id, icon, label, blocked, pressed, tone, onPress }) => ({ id, icon, label, blocked, onPress, ...pressed !== undefined && { checked: pressed }, ...tone === "danger" && { section: "danger" as const } })); };
    if (untracked(lines).length) menu(lines, { label: asWritten(nameOf(id)) })({ at: from, ground, life, event, ...event instanceof ground.win.peek().MouseEvent && event.type === "contextmenu" && event.button === 2 && { spot: { x: event.clientX, y: event.clientY } } });
  };

  const to = (id: string) => { steps.to(places.peek().get(id) ?? 0); if (current.peek() !== null) choose(id); };
  /** Along the line that decides the end, else to the nearest one. */
  const across = ({ item }: Stop, way: 1 | -1) => {
    const all = stops.peek(), next = map.peek().lines.flatMap(({ source, target, deciding }) => { const [near, far] = way > 0 ? [source, target] : [target, source], stop = near === item.key ? all.find(one => one.item.key === far) : undefined; return stop ? [{ stop, deciding }] : []; })
      .sort((a, b) => Number(b.deciding) - Number(a.deciding) || Math.abs(a.stop.item.row - item.row) - Math.abs(b.stop.item.row - item.row))[0]?.stop;
    if (next) to(next.id);
  };
  const upright = ({ item }: Stop, way: 1 | -1) => { const column = stops.peek().filter(one => one.item.column === item.column), next = column[column.findIndex(one => one.item === item) + way]; if (next) to(next.id); };
  const steps = walk(ui, {
    index: id => places.peek().get(id) ?? -1, element, settle: rows.settle, go: index => go(stops.peek()[index]?.id ?? ""),
    page(index, way) { const all = stops.peek(), stop = all[index], row = stop ? rows.page(rowOf(stop), way) : -1, near = all.findIndex(one => rowOf(one) >= row && one.item.column === stop?.item.column); return near < 0 ? index : near; },
  }, stops, {
    fold() {}, enter: (id, event) => enter(id, event.metaKey || event.ctrlKey),
    key(event, id) {
      const stop = stopOf(id);
      if (!stop) return false;
      if (event.key === "F10" && event.shiftKey || event.key === "ContextMenu") { menuOf(id, element(id)!, event); return true; }
      if (event.metaKey || event.ctrlKey || event.altKey) return false;
      switch (event.key) {
        case "ArrowRight": across(stop, 1); return true;
        case "ArrowLeft": across(stop, -1); return true;
        case "ArrowDown": upright(stop, 1); return true;
        case "ArrowUp": upright(stop, -1); return true;
        case "Home": { const first = firstNow(); if (first) to(first.id); return true; }
        case "End": to(goal.peek()); return true;
        case " ": if (current.peek() === id) tell(null); else choose(id); return true;
        case "Escape": if (current.peek() === null) return false; tell(null); return true;
        default: return false;
      }
    },
  });
  const here = derived(() => { steps.current.value; return stops.value[steps.here()]?.id ?? null; });

  const handle = (element: HTMLElement) => {
    let turned = 0, last = 0;
    life.on(element, "wheel", event => {
      const by = event.deltaX * (event.deltaMode === 1 ? em.peek() : 1);
      if (event.ctrlKey || event.metaKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      event.preventDefault();
      turned = event.timeStamp - last > PAUSE_MS || turned * by < 0 ? by : turned + by;
      last = event.timeStamp;
      if (Math.abs(turned) < WHEEL_PX) return;
      turn(turned > 0 ? 1 : -1);
      turned = 0;
    }, { passive: false });
    drag(ground, life, element, down => {
      if (down.pointerType !== "touch" || (down.target as Element).closest("[data-port], [data-line]")) return null;
      let went = 0;
      return { move(dx, dy) { went = Math.abs(dx) > 2 * Math.abs(dy) ? dx : 0; }, drop() { if (Math.abs(went) > SWIPE_PX) turn(went < 0 ? 1 : -1); }, cancel() {} };
    });
  };
  let begun = false, handled: HTMLElement | null = null, letter: HTMLElement | null = null, letters: ReturnType<typeof life.child> | null = null, body: HTMLElement | null = null, sizes: ReturnType<typeof life.child> | null = null;
  ui.drawn(() => {
    if (root.current && !begun) { begun = true; watch(); }
    if (steps.before.current !== letter) { letter = steps.before.current; letters?.end(); letters = letter && life.child(); letters?.size(letter!, measure); }
    if (rows.body.current !== body) {
      body = rows.body.current;
      sizes?.end();
      sizes = body && life.child();
      sizes?.size(body!, ({ width }) => { const next = Math.floor(width / em.peek() * 20) / 20; if (next === wide.peek()) return; wide.value = next; look(stopOf(chosen.peek())); });
    }
    if (scroller.current && scroller.current !== handled) { handled = scroller.current; handle(handled); }
    if (!body) return;
    if (steps.current.peek() === null) steps.current.value = (stopOf(chosen.peek()) ?? firstNow())?.id ?? null;
    steps.settle();
  });

  const nameOf = (id: string) => { const { name, other } = props.peek(), row = byId.peek().get(id); return row === undefined ? other(id).name : name(row); };
  /** What lies on the way of the chosen task, by the names of the cards. */
  const beside = derived(() => { const id = chosen.value; return id === null ? null : new Set([...props.value.near.value, id, goal.value]); });
  const near = derived(() => { const all = beside.value; return all && new Set(map.value.items.filter(item => item.is === "more" ? item.tasks.some(task => all.has(task)) : all.has(item.task)).map(idOf)); });
  const doing: Doing = { at, here, chosen: current, widths: derived(() => tracks.value.css), near }, how = steady<How>(() => { const { name, title, sign, after, belongs, facts, unread, done, day } = props.value; return { name, title, sign, after, belongs, facts, unread, done, day }; });
  const isOn = (way: Way) => { const all = beside.value; return all && way.lines.some(({ from, to }) => all.has(from) && all.has(to)); };

  const onClick = (event: MouseEvent) => {
    const target = event.target as Element, part = (name: string) => target.closest<HTMLElement>(`[data-${name}]`)?.dataset[name], beside = event.metaKey || event.ctrlKey, word = part("word"), into = part("into"), id = part("id");
    if (event.defaultPrevented || part("whole") !== undefined || !ground.win.peek().getSelection()?.isCollapsed) return;
    if (word !== undefined) reveal(Number(word));
    else if (into !== undefined) props.peek().onGoal(into);
    else if (id !== undefined) { if (target.closest("[data-open]")) openIt(id, beside); else choose(id); }
  };

  const query = state(""), now = minute(ui.host, life);
  /** The other goals, the one that is due first on top; what leads to none of them stands below the list. */
  const others = popover({ title: WORDS.goals, head: "heard", draw: close => {
    const { goals, loose, onGoal } = props.value, options = goals.map(({ task, due, steps, late }): PickerOption => {
      const about = [due === null ? null : dueWords(due, now.value, false).text, counted(steps, "步", "step", "steps"), late ? WORDS.some : null].filter(words => words !== null);
      return { id: task, label: asWritten(nameOf(task)), note: [about.map(words => words[0]).join("，"), about.map(words => words[1]).join(", ")] };
    });
    return createElement("div", at("goals"),
      createElement(PickerList, { spec: { label: WORDS.goals, options, kind: "tasks", workspace: "team", wakeableOnly: false, multiple: false, selectedIds: () => [goal.value], query, showSearch: goals.length > SEARCH_ABOVE, inline: false, onSelect: option => { if (option.id !== goal.peek()) onGoal(option.id); }, onClose: close } }),
      loose && loose.count > 0 && leads("loose", fill(WORDS.loose, { count: loose.count }), () => { close(); loose.onOpen(); }));
  } }), change: Opens = Object.assign((from: Parameters<Opens>[0]) => { query.value = ""; return others(from); }, { opens: "dialog" } as const), title = pressing(ui, () => ({ onPress: change, blocked: undefined }));

  /** Words that lead somewhere: the sign behind them says so at rest. */
  const leads = (key: string, words: Words, press: () => void, expanded?: boolean) => createElement("span", { ...at("leads"), key, role: "button", tabIndex: 0, "data-leads": key, "aria-expanded": expanded, onClick: press, onKeyDown: byKeys(press) }, ui.say(words), createElement(Icon, { name: "chevron-right" }));
  /** The cards whose day contradicts another one, from now to the goal; each press leads to the next. */
  const wrongs = derived(() => map.value.items.filter(item => item.late).sort((a, b) => a.column - b.column || a.row - b.row).map(idOf)), nextWrong = () => { const all = wrongs.peek(); choose(all[(all.indexOf(current.peek() ?? "") + 1) % all.length]!); };
  /** Red is what is late already and, of all that contradicts, only what has to be settled first; a loop comes before any day. */
  const alone = derived(() => unsaid(map.value.items, map.value.lines)), first = derived(() => map.value.faults.length ? null : stopOf(wrongs.value[0] ?? null)?.item.key ?? null);

  const faultWords = (faults: readonly MapFault[]): Words => { const [first] = faults; return faults.length > 1 ? fill(WORDS.faults, { count: faults.length }) : first?.is === "loop" ? fill(WORDS.loop, { count: new Set(first.path).size }) : WORDS[first!.is]; };

  const head = () => {
    const { back, goals, loose } = props.value, { goal: { task, due, steps: count, days, now }, faults } = map.value, whole = (words: Words) => createElement("span", at("together"), ui.say(words)), changes = goals.length > 1 || loose !== undefined && loose.count > 0;
    const name = [nameOf(task), due !== null && [createElement("span", { ...at("gap"), key: "gap" }, " "), createElement("span", { ...at("day"), key: "day" }, createElement(Time, { at: due, as: "due" }))]];
    const all = whole(counted(count, "步", "step", "steps")), can = whole([`${now} 项`, `${now}`]), fault = faults[0];
    return createElement("header", { ...at("head"), key: "head" },
      back !== undefined && createElement("div", at("back"), createElement("span", { ...at("leads"), role: "button", tabIndex: 0, onClick: () => props.peek().onBack(), onKeyDown: byKeys(() => props.peek().onBack()) }, createElement(Icon, { name: "chevron-left" }), createElement("span", { class: "orbit", "data-unseen": "" }, ui.say("back"), " "), nameOf(back))),
      createElement("h3", { ...at("heading"), id: ui.id("label") }, changes ? createElement("span", { ...at("change"), role: "button", tabIndex: 0, ...title.popup(), onClick: title.press, onKeyDown: byKeys(title.press) }, name, createElement(Icon, { name: "chevron-down" })) : name),
      count > 0 && createElement("div", at("says"), createElement("span", { class: "orbit", key: "says" }, days === null ? now ? sentence(["{all}。现在能做{can}。", "{all}. {can} can be done now."], { all, can }) : sentence(["{all}。现在还没有能做的。", "{all}. Nothing can be done now."], { all })
        : now ? sentence(["{all}，{days}。现在能做{can}。", "{all}, {days}. {can} can be done now."], { all, days: whole(counted(days, "个工作日", "working day", "working days")), can }) : sentence(["{all}，{days}。现在还没有能做的。", "{all}, {days}. Nothing can be done now."], { all, days: whole(counted(days, "个工作日", "working day", "working days")) })), " ", wrongs.value.length > 0 && leads("wrong", wrongs.value.length === 1 ? WORDS.contradicts : fill(WORDS.contradict, { count: wrongs.value.length }), nextWrong)),
      fault && createElement("div", { ...at("fault-says"), key: "faults" }, createElement(Icon, { name: "circle-alert" }), leads("faults", faultWords(faults), () => tell(FAULTS), told.value === FAULTS)));
  };
  const ended = () => { const count = map.value.closed.length; return count > 0 && createElement("div", { ...at("ended"), key: "ended" }, leads("ended", fill(WORDS.ended, { count }), () => tell(ENDED), told.value === ENDED)); };

  /** Each piece in its place on the grid of the rows that are drawn. */
  const draw = (piece: Piece, style: Record<string, string>) => {
    if (piece.is === "word") {
      const { late } = piece, words = ui.say(wordsOf(piece)), last = lastWord(words);
      return createElement("div", { ...at("word", { late, first: late && piece.items.some(item => item.key === first.value) }), key: piece.key, "data-word": behind(sheet.value.tracks[piece.track]!, asked.value[0] ?? 0), role: "button", tabIndex: -1, style }, createElement("span", at("word-name"), late && createElement(Icon, { name: "circle-alert" }), words.slice(0, -last.length), createElement("span", at("together"), last, createElement(Icon, { name: "chevron-right" })), late && createElement("span", { class: "orbit", "data-unseen": "" }, ", ", ui.say("hidden"))));
    }
    const { item } = piece, id = idOf(item), { other, parent, ties } = props.value, row = byId.value.get(id);
    return createElement("div", { ...at("place"), key: item.key, style }, createElement(Item, {
      id, row, beside: row === undefined && item.is !== "more" ? other(id) : null, look: item.is, column: item.column, how: how.value, doing, count: item.is === "parent" ? item.parts.all - item.parts.done : item.is === "more" ? item.tasks.length : 0,
      now: item.column === 0 && item.is !== "goal", late: item.late, first: first.value === item.key && alone.value.has(item.key), outside: item.outside, port: ties !== undefined && row !== undefined && item.is !== "goal", apart: row !== undefined && ![null, goal.value].includes(parent?.(row) ?? null),
    }));
  };
  /** The relation that somebody can take away at a line: only where both of its tasks stand there as cards. A part of the goal is no prerequisite of it. */
  const tieOf = ({ source, target, lines: [line, ...others] }: Way): Tie | null => {
    const { ties, parent } = props.value;
    if (!ties || !line || others.length || source.is !== "card" || target.is !== "card" || idOf(source.item) !== line.from || idOf(target.item) !== line.to) return null;
    const row = byId.value.get(line.from);
    return target.item.is === "goal" && row !== undefined && parent?.(row) === line.to ? { kind: "parent", from: line.to, to: line.from } : { kind: "blocks", from: line.from, to: line.to };
  };
  const plane = () => {
    const { pieces } = sheet.value, { from, to, above, below: under } = rows.span.value, focused = sheet.value.places.get(stopOf(here.value)?.item.key ?? ""), away = focused && (focused.row < from || focused.row >= to) ? focused : null;
    const place = (piece: Piece): Record<string, string> => ({ gridColumn: `${2 * piece.track + 1}`, marginBlockEnd: `${below(piece.row)}em`, ...piece === away ? { position: "absolute", insetBlockStart: `${rows.top(piece.row)}px` } : { gridRow: `${piece.row - from + 2}` } });
    return createElement("div", { ...at("plane"), ref: rows.body, style: { gridTemplateColumns: tracks.value.css } },
      createElement("i", { ...at("fill"), key: "\nabove", ref: rows.above, "aria-hidden": "true", style: { gridRow: "1", blockSize: `${above}px` } }),
      sheet.value.rows.slice(from, to).map((key, index) => createElement("i", { ...at("row"), key: `row ${key}`, "data-card": key, "aria-hidden": "true", style: { gridRow: `${index + 2}` } })),
      createElement(Lines, { key: "\nlines", ways: found.value.ways, geometry, span: rows.span, on: isOn, first: first.value, tie: tieOf, at }),
      pieces.filter(piece => piece.row >= from && piece.row < to || piece === away).map(piece => draw(piece, place(piece))),
      createElement("i", { ...at("fill"), key: "\nbelow", ref: rows.below, "aria-hidden": "true", style: { gridRow: `${to - from + 2}`, blockSize: `${under}px` } }));
  };

  const repair = (cut: Tie | null) => {
    const { ties } = props.value;
    if (!cut || !ties) return null;
    const may = ties.mayRemove(cut), [a, b] = cut.kind === "blocks" ? [cut.to, cut.from] : [cut.from, cut.to];
    return createElement(Button, { label: fill(cut.kind === "parent" ? WORDS.cutPart : WORDS.cut, { a: nameOf(a), b: nameOf(b) }), icon: "x", ...may !== true && { blocked: may }, onPress: ({ event }) => ties.remove(cut, event) });
  };
  const name = (id: string) => createElement("span", { ...at("name"), role: "button", tabIndex: 0, "data-open": "", onClick: (event: MouseEvent) => openIt(id, event.metaKey || event.ctrlKey), onKeyDown: byKeys(() => openIt(id, false)) }, nameOf(id));
  const wrong = (fault: MapFault, index: number) => createElement("div", { ...at("fault"), key: index }, fault.is === "loop"
    ? [fault.path.map((task, at) => createElement("p", { class: "orbit", key: at }, at > 0 && [ui.say(fault.via[at - 1] ?? "waitsFor"), " "], fault.path.indexOf(task) === at ? name(task) : `“${nameOf(task)}”`)), repair(fault.cut)] : [createElement("p", { class: "orbit", key: "name" }, name(fault.task)), createElement("p", { ...at("quiet"), key: "says" }, ui.say(fault.is))]);
  /** Tasks one below the other, with the same functions of their owner as on their cards. */
  const inList = { id: (id: string) => id, name: (id: string) => nameOf(id), sign: (id: string) => { const { sign, other } = props.value, row = byId.value.get(id); return row === undefined ? other(id).sign ?? null : sign?.(row) ?? null; }, onOpen: (id: string, beside: boolean) => openIt(id, beside), actions: (id: string) => { const row = byId.value.get(id); return row === undefined ? [] : props.value.actions?.(row) ?? []; } };
  const facts = derived(() => how.value.facts.map(fact => ({ ...fact, draw: (id: string) => { const row = byId.value.get(id); return row === undefined ? null : fact.draw(row); } })));
  const listed = (what: "ended" | "more", label: Words, ids: readonly string[]) => list<string>({ ...inList, label, place: `${props.value.place} ${what}`, rows: ids, facts: facts.value, empty: WORDS.none });

  const explained = () => {
    const id = chosen.value, what = told.value, { closed, faults, items } = map.value, more = what === null ? undefined : items.find(item => item.key === what && item.is === "more");
    const says = (label: Words, draw: () => unknown, before: readonly ToolbarAction[] = []) => createElement("aside", { ...at("explains"), key: "explains", "aria-label": ui.say(label), onKeyDown: (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); letGo(); } } },
      createElement("div", at("top"), createElement("h4", at("about"), id === null ? ui.say(label) : name(id)), createElement("div", at("acts"), createElement(Toolbar, { label, actions: [...before, { id: "\nclose", icon: "x", label: WORDS.close, onPress: letGo }] }))), createElement("div", at("told"), draw() as Child));
    if (id !== null) { const row = byId.value.get(id); return says(asWritten(nameOf(id)), () => props.value.explains(id), row !== undefined && props.value.actions?.(row).length ? [{ id: "\nactions", icon: "ellipsis", label: WORDS.actions, onPress: ({ at: from, event }) => menuOf(id, from, event) }] : []); }
    if (what === ENDED && closed.length) { const label = fill(WORDS.ended, { count: closed.length }); return says(label, () => listed("ended", label, closed)); }
    if (what === FAULTS && faults.length) return says(faultWords(faults), () => faults.map(wrong));
    if (more?.is === "more") { const label = fill(WORDS.more, { count: more.tasks.length }); return says(label, () => listed("more", label, more.tasks)); }
    return null;
  };

  return ({ map: given, empty, narrow }) => {
    const small = room.value > 0 && room.value < NARROW, aside = given ? explained() : null, guard = (ref: typeof steps.before) => createElement("i", { ...at("guard"), ref, tabIndex: 0, "aria-hidden": "true", onFocus: steps.onGuard });
    return createElement("div", { ...at(undefined, { beside: aside !== null && room.value >= BESIDE, narrow: small }), ref: root, role: "group", "aria-labelledby": given ? ui.id("label") : undefined, style: { blockSize: small || !given ? null : `${high.value}px`, "--orbit-port": `${PORT}em`, "--orbit-high": `${high.value}px` } },
      !given ? createElement("div", at("empty"), drawCell(ui.say, empty)) : [head(), small ? createElement("div", { ...at("rows"), key: "rows" }, ended(), narrow()) : createElement("div", {
        ...at("map"), key: "map", "data-map": "", role: "grid", "aria-labelledby": ui.id("label"), "aria-colcount": last.value + 1, onKeyDown: steps.onKeyDown, onFocusIn: steps.onFocusIn, onFocusOut: steps.onFocusOut, onClick,
        onContextMenu: (event: MouseEvent) => { const at = (event.target as Element).closest<HTMLElement>("[data-id]"); if (at && byId.peek().has(at.dataset.id!) && props.peek().actions) { event.preventDefault(); menuOf(at.dataset.id!, at, event); } },
        onAuxClick: (event: MouseEvent) => { const id = (event.target as Element).closest<HTMLElement>("[data-id]")?.dataset.id; if (event.button === 1 && id !== undefined && stopOf(id)?.item.is !== "more") openIt(id, true); },
      }, createElement("div", { ...at("scroller"), ref: scroller }, ended(), guard(steps.before), plane(), guard(steps.after))), aside]);
  };
});

/** The way to one goal with the type of its rows. */
export const dependencyGraph = <T>(props: DependencyGraphProps<T>): Child => createElement(DependencyGraph, props as unknown as DependencyGraphProps<Row>);
