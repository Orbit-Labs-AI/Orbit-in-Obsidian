import { untracked } from "@preact/signals";
import { createElement, createRef } from "preact";
import type { CausesMap, MapGoal, MapItem, Tie } from "../../../shared/graph/map.ts";
import type { Beside, DependencyGraphProps, Ties } from "../../causes.ts";
import { component, derived, state, type Child, type Live, type State } from "../../component.ts";
import { drag } from "../../drag.ts";
import { drawCell, entryProps, lastWord, type Row } from "../../entries.ts";
import { filling } from "../../filling.ts";
import { cutWords, hint } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { long } from "../../long.ts";
import { byKeys, pressing, type Opens } from "../../press.ts";
import { s } from "../../schema.ts";
import { steady } from "../../steady.ts";
import { attachTies } from "../../ties.ts";
import { walk } from "../../walk.ts";
import { asWritten, fill, type Words } from "../../words.ts";
import { menu } from "../menu/menu.ts";
import { goalsSlip, Head, leads, type Heading } from "./head.ts";
import { Item, type Doing, type How } from "./items.ts";
import { Lines, PORT, SPACE, type Geometry } from "./lines.ts";
import { columnsOf, sheetOf, unsaid, type Piece } from "./sheet.ts";
import { endedWords, faultWords, Told, type Telling, type Tells } from "./told.ts";
import { BESIDE, LANE, NARROW, layTracks, openColumns, type Track } from "./tracks.ts";
import { waysOf, type Way } from "./ways.ts";

const LEAST_HIGH_EM = 20, ROW_EM = 6, WHEEL_PX = 40, SWIPE_PX = 48, PAUSE_MS = 300, NAMED = 2;
const WORDS = {
  steps: ["还有 {count}\u00a0步", "{count} more steps"], step: ["还有 1\u00a0步", "1 more step"], end: ["终点", "Goal"], back: ["回到", "Back to"],
  now: ["现在可以开始", "Ready now"], hidden: ["其中有日期互相矛盾", "with dates that contradict each other"], contradict: ["日期矛盾 {count}", "Date conflicts {count}"],
} as const satisfies Record<string, Words>;
const COLON: Words = ["：", ": "], COMMA: Words = ["、", ", "];
const wordsOf = ({ steps }: { readonly steps: number }): Words => steps === 0 ? WORDS.end : steps === 1 ? WORDS.step : fill(WORDS.steps, { count: steps });
/** About how wide a word for columns is, in letters, with the space around it. */
const wideOf = (text: string) => [...text].reduce((sum, sign) => sum + (sign > "\u2e80" ? 1 : 0.55), 0) * 0.875 + 1;

/** One card on which the focus can stand, also one that has no room at this moment. */
interface Stop { readonly id: string; readonly parent: null; readonly open: null; readonly item: MapItem }
const idOf = (item: MapItem) => item.is === "more" ? item.key : item.task;
const NONE: CausesMap = { goal: { task: "", project: null, due: null, steps: 0, now: 0, parts: { done: 0, all: 0 }, days: null, late: false }, items: [], lines: [], chain: [], closed: [], faults: [] };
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
  const { life, ground, props, at, say } = ui, root = createRef<HTMLElement>(), scroller = createRef<HTMLElement>(), { em, room, high, watch, measure } = filling(ui, root, LEAST_HIGH_EM), bodyWidth = state(0), wide = state(0);
  const small = derived(() => room.value > 0 && room.value < NARROW);
  const map = derived(() => props.value.map ?? NONE), chosen = derived(() => props.value.chosen.value), byId = derived(() => { const { rows, id } = props.value; return new Map(rows.map(row => [id(row), row])); });
  /** What was asked for besides a task. */
  const asks = state<Telling | null>(null), markNow = state(false), pointed = state<string | null>(null);

  /** What somebody looks at stands open, with it always now and the goal, and as many columns around it as have room. */
  const asked = state<readonly number[]>([0]), last = derived(() => columnsOf(map.value.items) - 1);
  let stood: ReadonlySet<number> = new Set();
  const open = derived(() => {
    const [first = 0, ...others] = asked.value, end = last.value;
    const near = Array.from({ length: end + 1 }, (_, column) => column)
      .sort((a, b) => Math.abs(a - first) - Math.abs(b - first) || b - a);
    const next = openColumns(wide.value, end + 1, [Math.min(first, end), 0, end, ...others, ...near]);
    return next.size === stood.size && [...next].every(column => stood.has(column)) ? stood : stood = next;
  });
  const sheet = derived(() => sheetOf(map.value, open.value)), found = derived(() => waysOf(sheet.value, map.value.lines)), tracks = derived(() => layTracks(wide.value, sheet.value.tracks, found.value.beside, Math.max(0, ...sheet.value.pieces.map(piece => piece.is === "word" ? Math.min(11, wideOf(wordLabel(piece)) + (piece.late ? 2.25 : 1)) : 0))));
  const below = (row: number) => SPACE + Math.max(0, (found.value.below.get(row) ?? 1) - 1) * LANE;
  const rows = long(ui, derived(() => sheet.value.rows), { guess: derived(() => em.value * ROW_EM), more: 2 }), geometry = derived((): Geometry => ({ em: em.value, tracks: tracks.value, top: rows.top, below }));

  const stops = derived(() => map.value.items.map((item): Stop => ({ id: idOf(item), parent: null, open: null, item })).sort(({ item: a }, { item: b }) => a.row - b.row || a.column - b.column));
  /** A task that stands on the card of several is found there. */
  const places = derived(() => {
    const indexes = new Map<string, number>();
    stops.value.forEach(({ id, item }, index) => {
      indexes.set(id, index);
      if (item.is === "more") for (const task of item.tasks) indexes.set(task, index);
    });
    return indexes;
  });
  const indexOf = (id: string) => places.peek().get(id);
  const stopOf = (id: string | null) => id === null ? undefined : stops.peek()[indexOf(id) ?? -1];
  const element = (id: string) => root.current?.querySelector<HTMLElement>(`[data-map] [data-id="${ground.win.peek().CSS.escape(id)}"]`) ?? undefined;
  const firstIn = (column: number) => stops.peek().find(stop => stop.item.column === column);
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
    if (!focused || !open.peek().has(focused.item.column)) steps.current.value = firstIn(column)?.id ?? null;
  };
  const turn = (way: 1 | -1) => {
    const words = sheet.peek().tracks.filter(track => !track.open), at = asked.peek()[0] ?? 0, next = way > 0 ? words.find(track => track.from > at) : words.findLast(track => track.to < at);
    if (next) reveal(behind(next, at));
  };
  /** The chosen one and what is joined to it stand open as far as there is room, whoever has chosen it; what stood open before gives way last. */
  life.effect(() => {
    const id = chosen.value;
    if (id !== null) untracked(() => {
      asks.value = null;
      markNow.value = false;
      const stop = stopOf(id);
      if (!stop) return;
      const { key, column } = stop.item, joined = new Set(map.peek().lines.flatMap(({ source, target }) => source === key ? [target] : target === key ? [source] : [])), beside = map.peek().items.filter(item => joined.has(item.key)).map(item => item.column);
      asked.value = [column, ...nearest(column, beside), ...nearest(column, open.peek())];
      go(id);
    });
  });
  const goal = derived(() => map.value.goal.task);
  let was = goal.peek();
  /** Whoever goes on to another goal begins at what can be done now, also with the focus. */
  life.effect(() => { const now = goal.value; if (now !== was) untracked(() => { was = now; asked.value = [0]; asks.value = null; markNow.value = false; const first = firstIn(0); if (first && steps.inside()) steps.to(indexOf(first.id)!); else steps.current.value = null; }); });

  /** What is told beside the way, as long as there is something to tell. */
  const telling = derived((): Telling | null => {
    const id = chosen.value, what = asks.value, { closed, faults, items } = map.value;
    if (id !== null) return { is: "task", id };
    return what === null || (what.is === "ended" ? closed.length : what.is === "faults" ? faults.length : items.some(item => idOf(item) === what.id)) ? what : null;
  });
  const current = derived(() => { const what = telling.value; return what && "id" in what ? what.id : null; });
  const tell = (what: Telling | null) => { props.peek().chosen.value = null; asks.value = what; };
  /** The focus goes back to what was told about. */
  const close = () => {
    const what = telling.peek();
    tell(null);
    if (!what) return;
    if ("id" in what) {
      const index = indexOf(what.id);
      if (index !== undefined) steps.to(index);
    } else root.current?.querySelector<HTMLElement>(`[data-leads="${what.is}"]`)?.focus();
  };
  const several = (id: string) => { const stop = stopOf(id); return stop?.id === id && stop.item.is === "more"; };
  const choose = (id: string) => { if (current.peek() === id) go(id); else if (several(id)) tell({ is: "more", id }); else props.peek().chosen.value = id; };
  const openIt = (id: string, beside: boolean) => { const { onOpen, other } = props.peek(), row = byId.peek().get(id); if (row !== undefined) onOpen?.(row, beside); else other(id).onOpen?.(beside); };
  const enter = (id: string, beside: boolean) => {
    const item = stopOf(id)?.item;
    if (beside && !several(id)) openIt(id, true); else if (current.peek() !== id) choose(id); else if (item?.is === "parent") props.peek().onGoal(id); else if (!several(id)) openIt(id, false);
  };
  const menuOf = (id: string): Opens | null => {
    const lines = () => { const row = byId.value.get(id); return row === undefined ? [] : (props.value.actions?.(row) ?? []).map(({ id, icon, label, blocked, pressed, tone, onPress }) => ({ id, icon, label, blocked, onPress, ...pressed !== undefined && { checked: pressed }, ...tone === "danger" && { section: "danger" as const } })); };
    return untracked(lines).length ? menu(lines, { label: asWritten(nameOf(id)) }) : null;
  };
  const openMenu = (id: string, at: Element, event: Event) => menuOf(id)?.({ at, ground, life, event, ...event instanceof ground.win.peek().MouseEvent && event.type === "contextmenu" && event.button === 2 && { spot: { x: event.clientX, y: event.clientY } } });

  const to = (id: string) => { steps.to(indexOf(id) ?? 0); if (current.peek() !== null) choose(id); };
  /** Along the line that decides the end, else to the nearest one. */
  const across = ({ item }: Stop, way: 1 | -1) => {
    const all = stops.peek(), next = map.peek().lines.flatMap(({ source, target, deciding }) => { const [near, far] = way > 0 ? [source, target] : [target, source], stop = near === item.key ? all.find(one => one.item.key === far) : undefined; return stop ? [{ stop, deciding }] : []; })
      .sort((a, b) => Number(b.deciding) - Number(a.deciding) || Math.abs(a.stop.item.row - item.row) - Math.abs(b.stop.item.row - item.row))[0]?.stop;
    if (next) to(next.id);
  };
  const upright = ({ item }: Stop, way: 1 | -1) => { const column = stops.peek().filter(one => one.item.column === item.column), next = column[column.findIndex(one => one.item === item) + way]; if (next) to(next.id); };
  const steps = walk(ui, {
    index: id => indexOf(id) ?? -1, element, settle: rows.settle, go: index => go(stops.peek()[index]?.id ?? ""),
    page(index, way) { const all = stops.peek(), stop = all[index], row = stop ? rows.page(rowOf(stop), way) : -1, near = all.findIndex(one => rowOf(one) >= row && one.item.column === stop?.item.column); return near < 0 ? index : near; },
  }, stops, {
    fold() {}, enter: (id, event) => enter(id, event.metaKey || event.ctrlKey),
    key(event, id) {
      const stop = stopOf(id);
      if (!stop) return false;
      if (event.key === "F10" && event.shiftKey || event.key === "ContextMenu") { openMenu(id, element(id)!, event); return true; }
      if (event.metaKey || event.ctrlKey || event.altKey) return false;
      switch (event.key) {
        case "ArrowRight": across(stop, 1); return true;
        case "ArrowLeft": across(stop, -1); return true;
        case "ArrowDown": upright(stop, 1); return true;
        case "ArrowUp": upright(stop, -1); return true;
        case "Home": { const first = firstIn(0); if (first) to(first.id); return true; }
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
    life.own(attachTies({ ground, life, root: element, scroller: element, getTies: () => props.peek().ties }));
  };
  life.effect(() => {
    const width = bodyWidth.value, size = em.value;
    if (!width || !size) return;
    const next = Math.floor(width / size * 20 - 0.5) / 20;
    if (next === wide.peek()) return;
    wide.value = next;
    untracked(() => look(stopOf(chosen.peek())));
  });
  const followSize = (run: Parameters<typeof life.size>[1]) => {
    let previous: HTMLElement | null = null, end: (() => void) | undefined;
    return (element: HTMLElement | null) => {
      if (element === previous) return;
      previous = element;
      end?.();
      end = element ? life.size(element, run) : undefined;
    };
  };
  const followGuard = followSize(measure), followBody = followSize(({ width }) => { bodyWidth.value = width; });
  let begun = false, handled: HTMLElement | null = null;
  ui.drawn(() => {
    if (root.current && !begun) {
      begun = true;
      watch();
      hint(ground, life, root.current, {
        at: target => {
          const fact = ".orbit-dependency-graph-fact", goal = ".orbit-dependency-graph-goal-title";
          if (target.matches(".orbit-dependency-graph-item:focus-visible")) return [...target.querySelectorAll<HTMLElement>(fact)].find(cutWords) ?? null;
          if (target.matches(".orbit-dependency-graph-change:focus-visible")) return target.querySelector<HTMLElement>(goal);
          return target.closest<HTMLElement>(fact) ?? (byFinger() ? target.closest<HTMLElement>(goal) : null);
        },
        text: cutWords,
      });
    }
    followGuard(steps.before.current);
    followBody(rows.body.current);
    if (scroller.current && scroller.current !== handled) { handled = scroller.current; handle(handled); }
    if (!rows.body.current) return;
    if (steps.current.peek() === null) steps.current.value = (stopOf(chosen.peek()) ?? firstIn(0))?.id ?? null;
    steps.settle();
  });

  const nameOf = (id: string) => { const { name, other } = props.peek(), row = byId.peek().get(id); return row === undefined ? other(id).name : name(row); };
  const foldedNames = (piece: Extract<Piece, { is: "word" }>) => {
    const ids: string[] = [];
    for (const item of piece.items) for (const id of item.is === "more" ? item.tasks : [item.task]) { ids.push(id); if (ids.length >= NAMED) return ids.map(nameOf); }
    return ids.map(nameOf);
  };
  const wordNames = (piece: Extract<Piece, { is: "word" }>) => foldedNames(piece).join(say(COMMA));
  const wordLabel = (piece: Extract<Piece, { is: "word" }>) => { const names = wordNames(piece); return say(wordsOf(piece)) + (names ? say(COLON) + names : ""); };
  /** What lies on the way of the chosen task, by the names of the cards. */
  const beside = derived(() => { const id = chosen.value; return id === null ? null : new Set([...props.value.near.value, id, goal.value]); });
  const near = derived(() => {
    const all = beside.value;
    if (all) return new Set(map.value.items.filter(item => item.is === "more" ? item.tasks.some(task => all.has(task)) : all.has(item.task)).map(idOf));
    if (!markNow.value) return null;
    const ready = map.value.items.filter(item => item.column === 0 && item.is !== "goal" && byId.value.has(idOf(item))).map(idOf);
    return ready.length ? new Set(ready) : null;
  });
  const doing: Doing = { at, here, chosen: current, widths: derived(() => tracks.value.css), near }, how = steady<How>(() => { const { name, title, sign, after, belongs, facts, unread, done, day } = props.value; return { name, title, sign, after, belongs, facts, unread, done, day }; });
  const isOn = (way: Way) => { const one = pointed.peek(); if (one !== null) return way.key === one; const all = beside.value; return all && way.lines.some(({ from, to }) => all.has(from) && all.has(to)); };
  const onPoint = (key: string | null) => { pointed.value = key; };

  /** A name fills most of its card and a finger doesn't aim: its first tap chooses, one on the name of the chosen card opens. */
  const byFinger = () => ground.win.peek().matchMedia("(hover: none)").matches;
  const onClick = (event: MouseEvent) => {
    const target = event.target as Element, part = (name: string) => target.closest<HTMLElement>(`[data-${name}]`)?.dataset[name], beside = event.metaKey || event.ctrlKey, word = part("word"), into = part("into"), id = part("id");
    if (event.defaultPrevented || target.closest('[role="button"][data-whole]') !== null || !ground.win.peek().getSelection()?.isCollapsed) return;
    if (word !== undefined) reveal(Number(word));
    else if (into !== undefined) props.peek().onGoal(into);
    else if (id !== undefined) { if (target.closest("[data-open]") && (current.peek() === id || !byFinger())) openIt(id, beside); else choose(id); }
  };

  /** The cards whose day contradicts another one, from now to the goal; each press leads to the next. */
  const wrongs = derived(() => map.value.items.filter(item => item.late).sort((a, b) => a.column - b.column || a.row - b.row).map(idOf)), nextWrong = () => { const all = wrongs.peek(); choose(all[(all.indexOf(current.peek() ?? "") + 1) % all.length]!); };
  /** Red is what is late already and, of all that contradicts, only what has to be settled first; a loop comes before any day. */
  const alone = derived(() => unsaid(map.value.items, map.value.lines)), first = derived(() => map.value.faults.length ? null : stopOf(wrongs.value[0] ?? null)?.item.key ?? null);
  const toggleNow = () => {
    const next = !markNow.peek();
    if (next) { props.peek().chosen.value = null; asks.value = null; }
    markNow.value = next;
  };
  const heading: Heading = { at, goals: goalsSlip({ host: ui.host, life, at, say }, props, nameOf, { narrow: small, many: derived(() => wrongs.value.length), next: nextWrong }), back: () => { props.peek().onBack(); }, now: toggleNow, wrong: nextWrong, faults: () => tell({ is: "faults" }), ended: () => { tell({ is: "ended" }); } }, faulty = derived(() => faultWords(map.value.faults)), pick = pressing(ui, () => ({ onPress: heading.goals, blocked: undefined })), voice = { at, say };
  const tells: Tells = { at, rowOf: id => byId.value.get(id), nameOf, openIt, menuOf, close };
  const ended = derived(() => { const count = map.value.closed.length; return count > 0 ? { words: endedWords(count), open: telling.value?.is === "ended" } : null; });

  /** Each piece in its place on the grid of the rows that are drawn. */
  const draw = (piece: Piece, style: Record<string, string>) => {
    if (piece.is === "word") {
      const { late } = piece, names = wordNames(piece), column = behind(sheet.value.tracks[piece.track]!, asked.value[0] ?? 0);
      return createElement("div", { ...at("word", { late, first: late && piece.items.some(item => item.key === first.value) }), key: piece.key, "data-word": column, role: "button", tabIndex: 0, title: wordLabel(piece), style,
        onKeyDown: (event: KeyboardEvent) => { if (event.key !== "Enter" && event.key !== " ") return; event.preventDefault(); event.stopPropagation(); reveal(column); } },
        createElement("span", at("word-name"),
          createElement("span", { ...at("word-count"), key: "count" }, late && createElement(Icon, { name: "circle-alert" }),
            (() => { const count = say(wordsOf(piece)), last = lastWord(count); return [count.slice(0, -last.length), createElement("span", { ...at("together"), key: "count" }, last, createElement(Icon, { name: "chevron-right" }))]; })()),
          names.length > 0 && createElement("span", { class: "orbit", key: "colon", "data-unseen": "" }, say(COLON)),
          names.length > 0 && createElement("span", { ...at("word-names"), key: "names" }, createElement("span", { class: "orbit-dependency-graph-word-clip" }, names)),
          late && createElement("span", { class: "orbit", "data-unseen": "" }, ", ", say("hidden"))));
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
    const { pieces, places, rows: keys } = sheet.value, { from, to, above, below: under } = rows.span.value, focused = places.get(stopOf(here.value)?.item.key ?? ""), away = focused && (focused.row < from || focused.row >= to) ? focused : null;
    const place = (piece: Piece): Record<string, string> => ({ gridColumn: `${2 * piece.track + 1}`, marginBlockEnd: `${below(piece.row)}em`, ...piece === away ? { position: "absolute", insetBlockStart: `${rows.top(piece.row)}px` } : { gridRow: `${piece.row - from + 2}` } });
    /** Nothing is drawn for a width that nobody knows yet: it would be drawn a second time at once. */
    const spacer = (side: "above" | "below", gridRow: number, size: number) =>
      createElement("i", { ...at("fill"), key: `\n${side}`, ref: rows[side], "aria-hidden": "true", style: { gridRow: String(gridRow), blockSize: `${size}px` } });
    if (!wide.value) return createElement("div", { ...at("plane"), ref: rows.body });
    return createElement("div", { ...at("plane"), ref: rows.body, style: { gridTemplateColumns: tracks.value.css } },
      spacer("above", 1, above),
      keys.slice(from, to).map((key, index) => createElement("i", { ...at("row"), key: `row ${key}`, "data-card": key, "aria-hidden": "true", style: { gridRow: `${index + 2}` } })),
      createElement(Lines, { key: "\nlines", ways: found.value.ways, geometry, span: rows.span, on: isOn, first: first.value, tie: tieOf, pointed, point: onPoint, at }),
      pieces.filter(piece => piece.row >= from && piece.row < to || piece === away).map(piece => draw(piece, place(piece))),
      spacer("below", to - from + 2, under));
  };

  const label = ui.id("label");
  const targetItem = (event: MouseEvent) => (event.target as Element).closest<HTMLElement>("[data-id]");
  return ({ map: given, empty, narrow }) => {
    const what = given ? telling.value : null, { back, goals, loose } = props.value, over = ended.value, guard = (ref: typeof steps.before) => createElement("i", { ...at("guard"), ref, tabIndex: 0, "aria-hidden": "true", onFocus: steps.onGuard });
    const others = goals.length > 1 || loose !== undefined && loose.count > 0 || small.value && wrongs.value.length > 0;
    const meta = [
      given && !small.value && given.goal.now > 0 && createElement("span", { ...at("now", { active: markNow.value }), key: "now", role: "button", tabIndex: 0, "aria-pressed": markNow.value, onClick: heading.now, onKeyDown: byKeys(heading.now) }, say(WORDS.now)),
      back !== undefined && leads(voice, "back", asWritten(nameOf(back)), heading.back, { before: WORDS.back }),
      faulty.value !== null && createElement("span", { ...at("fault-says"), key: "faults" }, createElement(Icon, { name: "circle-alert" }), leads(voice, "faults", faulty.value, heading.faults, { expanded: what?.is === "faults" })),
      wrongs.value.length > 0 && !small.value && leads(voice, "wrong", fill(WORDS.contradict, { count: wrongs.value.length }), heading.wrong, { tone: "warn" }),
      over && leads(voice, "ended", over.words, heading.ended, { expanded: over.open }),
    ].filter(Boolean);
    const one = sheet.value.tracks.length === 1, lastTrack = 2 * sheet.value.tracks.length - 1, rowStyle = { gridRow: "1" } as const;
    const endPick = others
      ? createElement("span", { ...at("change"), role: "button", tabIndex: 0, ...pick.popup(), onClick: pick.press, onKeyDown: byKeys(pick.press) }, say(WORDS.end), createElement(Icon, { name: "chevron-down" }))
      : createElement("span", { ...at("goal-end"), "aria-hidden": "true" }, say(WORDS.end));
    return createElement("div", { ...at(undefined, { beside: what !== null && room.value >= BESIDE, narrow: small.value }), ref: root, role: "group", "aria-labelledby": given ? label : undefined, style: { blockSize: small.value || !given ? null : `${high.value}px`, "--orbit-port": `${PORT}em` } },
      !given ? createElement("div", at("empty"), drawCell(say, empty)) : [
        createElement(Head, { key: "head", goal: given.goal, name: nameOf(given.goal.task), label, others, quiet: !small.value, doing: heading }),
        small.value
          ? createElement("div", { ...at("rows"), key: "rows", role: "region", "aria-labelledby": label },
              meta.length > 0 && createElement("div", { ...at("meta"), key: "meta" }, ...meta),
              narrow())
          : createElement("div", {
              ...at("map"), key: "map", "data-map": "", role: "grid", "aria-labelledby": label, "aria-colcount": last.value + 1, onKeyDown: steps.onKeyDown, onFocusIn: steps.onFocusIn, onFocusOut: steps.onFocusOut, onClick,
              onContextMenu: (event: MouseEvent) => { const target = targetItem(event); if (target && byId.peek().has(target.dataset.id!) && props.peek().actions) { event.preventDefault(); openMenu(target.dataset.id!, target, event); } },
              onAuxClick: (event: MouseEvent) => { const id = targetItem(event)?.dataset.id; if (event.button === 1 && id !== undefined && !several(id)) openIt(id, true); },
            },
              wide.value > 0 && createElement("div", { ...at("ends"), key: "ends", style: { gridTemplateColumns: tracks.value.css } },
                meta.length > 0 && createElement("div", { ...at("meta"), key: "meta", style: { ...rowStyle, gridColumn: one ? "1" : `1 / ${lastTrack}` } }, ...meta, one && createElement("span", { ...at("goal-head"), key: "goal-head" }, endPick)),
                !one && createElement("span", { ...at("goal-head"), key: "goal-head", style: { ...rowStyle, gridColumn: `${lastTrack}` } }, endPick)),
              createElement("div", { ...at("scroller"), ref: scroller }, guard(steps.before), plane(), guard(steps.after))),
        what && createElement(Told, { key: "told", what, of: props, doing: tells }),
      ]);
  };
});

/** The way to one goal with the type of its rows. */
export const dependencyGraph = <T>(props: DependencyGraphProps<T>): Child => createElement(DependencyGraph, props as unknown as DependencyGraphProps<Row>);
