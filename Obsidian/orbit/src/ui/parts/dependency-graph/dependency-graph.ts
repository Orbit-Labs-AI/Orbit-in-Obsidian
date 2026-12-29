import { untracked } from "@preact/signals";
import { createElement, createRef } from "preact";
import type { CausesMap, MapFault, Tie } from "../../../shared/graph/map.ts";
import type { Beside, DependencyGraphProps, Ties } from "../../causes.ts";
import { component, derived, state, type Child, type Live, type State } from "../../component.ts";
import { drag } from "../../drag.ts";
import { drawCell, entryProps, isNothing, type Row } from "../../entries.ts";
import { filling } from "../../filling.ts";
import { hint } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { long } from "../../long.ts";
import { s } from "../../schema.ts";
import { steady } from "../../steady.ts";
import { walk } from "../../walk.ts";
import { asWritten, counted, fill, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { menu } from "../menu/menu.ts";
import { Toolbar, type ToolbarAction } from "../toolbar/toolbar.ts";
import { Item, WORDS as ITEM, type Doing, type How, type Look } from "./items.ts";
import { Lines, PORT, SPACE, padOf, type Geometry } from "./lines.ts";
import { namedSteps, sheetOf, type Piece, type PieceOf, type Sheet } from "./sheet.ts";
import { BESIDE, LANE, NARROW, openSteps, tracksOf } from "./tracks.ts";
import { headRun, waysOf, type Way } from "./ways.ts";

const LEAST_HIGH_EM = 24, ROW_EM = 5, SPREAD = 1.3, WHEEL_PX = 40, SWIPE_PX = 48, PAUSE_MS = 300, MARK_EM = 1.25, NAMED = 3;
const WORDS = {
  ...ITEM,
  now: ["现在", "Now"], step: ["第 {n} 步", "Step {n}"], goals: ["终点", "Goals"], ended: ["已结束", "Ended"], anyTime: ["随时可做", "Any time"], anyOrder: ["不分先后", "In any order"],
  earlier: ["前面的步骤", "Earlier steps"], later: ["后面的步骤", "Later steps"], close: ["关闭说明", "Close the explanation"], actions: ["可以做什么", "What one can do"], more: ["另有 {count} 项", "{count} more"],
  loop: ["互相等待，谁都无法开始", "They wait for each other, so none can begin"], waitsFor: ["等待", "waits for"], partOf: ["属于", "is part of"], contains: ["包含", "contains"], related: ["相关的是", "is related to"],
  cut: ["让“{a}”不再等“{b}”", "“{a}” no longer waits for “{b}”"], cutPart: ["把“{a}”移出“{b}”", "Take “{a}” out of “{b}”"],
  duplicate: ["有两份内容不同的记录用了同一个编号", "Two different records have the same ID"], conflicted: ["记录有冲突，打开它来处理", "Its record is in conflict; open it and settle that"], unknownState: ["状态读不出来", "Its status can't be read"],
} as const satisfies Record<string, Words>;

/** One place on which the focus can stand, in the order in which one reads. */
interface Stop { readonly id: string; readonly parent: null; readonly open: null; readonly row: number; readonly step: number; readonly last: number; readonly at: number; readonly piece: Piece | null }
const cells = (from: number, to: number) => `${2 * from + 1} / ${2 * to + 2}`, stepId = (step: number) => `step ${step}`, GOALS = "step goals";
const distance = ({ touches: [a, b] }: TouchEvent) => Math.hypot(a!.clientX - b!.clientX, a!.clientY - b!.clientY);

export const DependencyGraph = component({
  id: "dependency-graph",
  name: ["依赖图", "Dependency graph"],
  purpose: ["从现在能做的到终点，一步一列：谁属于谁、谁等谁、哪条链决定完成时间。它只画算好的结构，自己不计算。", "From what can be done now to the goals, a column for each step: what belongs to what, what waits for what, and which chain decides the end. It draws a finished structure and works out nothing."],
  props: {
    ...entryProps, map: s.own<CausesMap>(), project: s.own<(id: string | null) => Words>(), other: s.own<(id: string) => Beside>(), chosen: s.own<State<string | null>>(), near: s.own<Live<ReadonlySet<string>>>(),
    explains: s.own<(id: string) => Child>(), narrow: s.own<() => Child>(), ties: s.optional(s.own<Ties>()),
    onCollapse: s.act<[parent: string, collapsed: boolean]>(), onDepth: s.act<[way: 1 | -1]>(), onClosed: s.act<[within: string | null]>(),
  },
  words: WORDS,
  role: "treegrid",
  keys: [
    { press: "ArrowRight", does: ["到等它的那一项；在收起的父任务上展开它", "To what waits for it; on a collapsed parent it shows the parts"] }, { press: "ArrowLeft", does: ["到它等的那一项；在展开的父任务上收起它", "To what it waits for; on an open parent it collapses it"] },
    { press: "ArrowDown", does: ["同一步里的下一项", "Next one in the same step"] }, { press: "ArrowUp", does: ["同一步里的上一项，再到步骤的名字", "The one before in the same step, then the name of the step"] },
    { press: "Home", does: ["到现在能做的第一项", "To the first thing that can be done now"] }, { press: "End", does: ["到终点", "To the goal"] }, { press: "Enter", does: ["打开任务，或打开一步", "Opens the task, or a step"] }, { press: " ", does: ["说明它的前因后果", "Explains what comes before and after it"] },
    { press: "Escape", does: ["收起说明", "Closes the explanation"] }, { press: "+", does: ["说得更多", "Says more of each"] }, { press: "-", does: ["说得更少", "Says less of each"] }, { press: "Shift+F10", does: ["可以对它做什么", "What one can do with it"] },
  ],
  states: {
    tasks: ["每一项任务", "Every task"], parts: ["收起大的父任务", "Large parents collapsed"], goals: ["每个终点一行", "A line for each goal"], projects: ["每个项目一行", "A line for each project"],
    chosen: ["选中一项，旁边说明它的前因后果", "One is chosen and explained beside the map"], loop: ["互相等待的任务单独说明", "Tasks that wait for each other stand apart"], few: ["十二项任务", "Twelve tasks"], narrow: ["窄处改成一行行的步骤", "Rows in a narrow place"], empty: ["还没有内容", "Nothing there yet"],
  },
}, ui => {
  const { life, ground, props, at } = ui, root = createRef<HTMLElement>(), scroller = createRef<HTMLElement>(), { em, room, high, watch, measure } = filling(ui, root, LEAST_HIGH_EM), wide = state(0);
  const map = derived(() => props.value.map), chosen = derived(() => props.value.chosen.value), byId = derived(() => { const { rows, id } = props.value; return new Map(rows.map(row => [id(row), row])); });
  const parentOf = (id: string) => { const { parent } = props.peek(), row = byId.peek().get(id); return row === undefined ? null : parent?.(row) ?? null; };

  /** The steps that somebody asked for last stand open, and with them those that can be done now and as many beside them as have room. */
  const asked = state<readonly number[]>([1]), named = derived(() => namedSteps(map.value));
  let stood: ReadonlySet<number> = new Set();
  const open = derived(() => {
    const [first = 1, ...others] = asked.value, all = named.value, near = [...all].sort((a, b) => Math.abs(a - first) - Math.abs(b - first) || b - a), next = openSteps(wide.value, map.value.steps, [first, 1, ...others, ...near].filter(step => all.includes(step)));
    return next.size === stood.size && [...next].every(step => stood.has(step)) ? stood : stood = next;
  });
  const sheet = derived(() => sheetOf(map.value, open.value)), found = derived(() => waysOf(sheet.value, map.value, parentOf)), marksOnly = derived(() => named.value.length === 1 && sheet.value.steps > 1);
  const tracks = derived(() => tracksOf(wide.value, sheet.value.steps, open.value, found.value.beside, marksOnly.value)), heads = derived(() => new Set(sheet.value.pieces.flatMap(piece => piece.is === "frame" || piece.is === "project" || piece.is === "band" ? [piece.row] : [])));
  const below = (row: number) => { const lanes = found.value.below.get(row); return lanes === undefined ? heads.value.has(row) ? 0.375 : SPACE : SPACE + (lanes - 1) * LANE; };
  const rows = long(ui, derived(() => sheet.value.rows), { guess: derived(() => em.value * ROW_EM), more: 2 }), geometry = derived((): Geometry => ({ em: em.value, tracks: tracks.value, top: rows.top, below }));

  const chain = derived(() => new Set(sheet.value.pieces.flatMap(piece => piece.is === "goal" ? piece.goal.chain : [])));
  /** Where a line has no place for its own sign, the task says that it is due too early. */
  const late = derived(() => new Set(found.value.ways.flatMap(({ late, lines, target }) => late && (target.is !== "card" || open.value.has(target.from)) ? [] : lines.flatMap(line => line.late ? [line.to] : []))));
  /** As many marks as have room on two lines; what is left over is a number. In the first step they have names. */
  const marksOf = ({ from, tasks }: PieceOf<"marks">) => {
    const first = [...tasks].sort((a, b) => Number(chain.value.has(b)) - Number(chain.value.has(a))), names = open.value.has(from), fits = names ? NAMED : Math.max(1, Math.floor((tracks.value.right[from]! - tracks.value.left[from]!) / MARK_EM)) * 2;
    return { names, shown: first.slice(0, first.length <= fits ? fits : Math.max(1, fits - 1)), rest: first.length <= fits ? 0 : first.length - Math.max(1, fits - 1) };
  };

  const stops = derived(() => {
    const { pieces, steps } = sheet.value, list: Stop[] = [], put = (id: string, piece: Piece | null, row: number, step: number, last = step, at = 0) => { list.push({ id, parent: null, open: null, piece, row, step, last, at }); };
    for (let step = 1; step <= steps; step += 1) put(stepId(step), null, -1, step);
    put(GOALS, null, -1, steps + 1);
    for (const piece of pieces) {
      if (piece.is === "card" || piece.is === "frame") put(piece.task, piece, piece.row, piece.from, piece.to);
      else if (piece.is === "outside" || piece.is === "ended") put(piece.key, piece, piece.row, piece.from);
      else if (piece.is === "marks") marksOf(piece).shown.forEach((task, at) => put(task, piece, piece.row, piece.from, piece.from, at));
      else if (piece.is === "fault") (piece.fault.is === "loop" ? [...new Set(piece.fault.path)] : [piece.fault.task]).forEach((task, at) => put(task, piece, piece.row, 1, steps, at));
    }
    return list.sort((a, b) => a.row - b.row || a.step - b.step || a.at - b.at);
  });
  const places = derived(() => new Map(stops.value.map((stop, index) => [stop.id, index]))), stopOf = (id: string | null) => id === null ? undefined : stops.peek()[places.peek().get(id) ?? -1];
  const element = (id: string) => root.current?.querySelector<HTMLElement>(`[data-id="${ground.win.peek().CSS.escape(id)}"]`) ?? undefined;
  const stepOf = ({ piece, step }: Stop) => piece && step >= 1 && step <= sheet.peek().steps && piece.is !== "frame" && piece.is !== "fault" ? step : null;

  const firstNow = () => stops.peek().find(one => one.step === 1 && one.piece && one.piece.is !== "frame" && one.piece.is !== "fault");
  const asks = (steps: readonly number[]) => { asked.value = steps; };
  /** The next steps that are closed on this side; what can be done now stays where it is. */
  const turn = (way: 1 | -1) => {
    const all = named.peek(), list = [...open.peek()].sort((a, b) => a - b), others = list.filter(step => step > 1), next = way > 0 ? all.find(step => step > (list.at(-1) ?? 0)) : all.filter(step => step < (others[0] ?? 1)).at(-1);
    if (next !== undefined) asks([next]);
  };
  const go = (id: string) => {
    const stop = stopOf(id), step = stop && stepOf(stop);
    if (step && !open.peek().has(step) && named.peek().includes(step)) asks([step]);
    const now = stops.value[places.value.get(id) ?? -1];
    if (now && now.row >= 0) rows.go(now.row);
  };
  /** The chosen one and what is joined to it directly stand open as far as there is room, whoever has chosen it. */
  life.effect(() => {
    const id = chosen.value;
    if (id !== null) untracked(() => {
      const stop = stopOf(id), step = stop && stepOf(stop), beside = map.peek().lines.flatMap(({ from, to }) => from === id ? [to] : to === id ? [from] : []).map(other => stopOf(other)).flatMap(other => { const at = other && stepOf(other); return at ? [at] : []; });
      if (step && !open.peek().has(step) || step && beside.some(at => !open.peek().has(at))) asks([step, ...beside.sort((a, b) => Math.abs(a - step) - Math.abs(b - step))]);
      go(id);
    });
  });
  const letGo = (id: string) => { props.peek().chosen.value = null; steps.to(places.peek().get(id) ?? steps.here()); };
  const choose = (id: string) => { const { chosen } = props.peek(); if (chosen.peek() === id) go(id); else chosen.value = id; };
  const openIt = (id: string, beside: boolean) => { const { onOpen, other } = props.peek(), row = byId.peek().get(id), stop = stopOf(id); if (row !== undefined) onOpen?.(row, beside); else other(stop?.piece?.is === "outside" ? stop.piece.task : id).onOpen?.(beside); };
  const enter = (id: string, beside: boolean) => {
    const stop = stopOf(id);
    if (!stop) return;
    if (stop.piece?.is === "ended") props.peek().onClosed(stop.piece.of);
    else if (stop.piece) openIt(id, beside);
    else { asks([Math.min(stop.step, sheet.peek().steps)]); steps.current.value = id; }
  };
  const menuOf = (id: string, from: Element, event: Event) => {
    const lines = () => { const row = byId.value.get(id); return row === undefined ? [] : (props.value.actions?.(row) ?? []).map(({ id, icon, label, blocked, pressed, tone, onPress }) => ({ id, icon, label, blocked, onPress, ...pressed !== undefined && { checked: pressed }, ...tone === "danger" && { section: "danger" as const } })); };
    if (untracked(lines).length) menu(lines, { label: asWritten(nameOf(id)) })({ at: from, ground, life, event, ...event instanceof ground.win.peek().MouseEvent && event.type === "contextmenu" && event.button === 2 && { spot: { x: event.clientX, y: event.clientY } } });
  };

  /** A line leads from a card to what waits for it; into a bundle to its first card. */
  const across = (stop: Stop, way: 1 | -1) => {
    const { places: at } = sheet.peek(), piece = stop.piece?.is === "card" && stop.piece.box !== null ? at.get(stop.piece.box) : stop.piece, list = stops.peek();
    const ends = found.peek().ways.flatMap(one => { const [near, far] = way > 0 ? [one.source, one.target] : [one.target, one.source]; return near === piece && far.is !== "goal" ? [{ far, one }] : []; }).sort((a, b) => Number(b.one.deciding) - Number(a.one.deciding) || Math.abs(a.far.row - stop.row) - Math.abs(b.far.row - stop.row));
    const end = ends[0], met = end && (end.far.is === "marks" ? stopOf(end.one.lines[0]?.[way > 0 ? "to" : "from"] ?? "") ?? list.find(one => one.piece === end.far) : end.far.is === "bundle" ? list.find(one => one.piece?.is === "card" && one.piece.box === end.far.key) : list.find(one => one.piece === end.far));
    const beside = list.filter(one => one.row === stop.row && (way > 0 ? one.step > stop.step : one.step < stop.step)), next = met ?? (way > 0 ? beside[0] : beside.at(-1));
    if (next) to(next.id);
  };
  const upright = (stop: Stop, way: 1 | -1) => {
    const list = stops.peek(), after = (one: Stop) => way * (one.row - stop.row || (one.piece === stop.piece ? one.at - stop.at : 0)) > 0, column = (one: Stop) => one.step <= stop.step && one.last >= stop.step, ordered = way > 0 ? list : [...list].reverse();
    const next = ordered.find(one => after(one) && column(one)) ?? ordered.find(after);
    if (next) to(next.id);
  };
  const to = (id: string) => { steps.to(places.peek().get(id) ?? 0); if (chosen.peek() !== null && stopOf(id)?.piece && stopOf(id)!.piece!.is !== "ended") choose(id); };
  const steps = walk(ui, {
    index: id => places.peek().get(id) ?? -1, element, settle: rows.settle, go: index => go(stops.peek()[index]?.id ?? ""),
    page(index, way) { const stop = stops.peek()[index]; if (!stop || stop.row < 0) return index + way; const row = rows.page(stop.row, way), list = stops.peek(), near = list.findIndex(one => one.row >= row && one.step <= stop.step && one.last >= stop.step); return near < 0 ? way > 0 ? list.length - 1 : 0 : near; },
  }, stops, {
    fold() {}, enter: (id, event) => enter(id, event.metaKey || event.ctrlKey),
    key(event, id) {
      const stop = stopOf(id), { onCollapse, chosen } = props.peek(), frame = stop?.piece?.is === "frame" ? stop.piece : null;
      if (!stop) return false;
      if (event.key === "F10" && event.shiftKey || event.key === "ContextMenu") { menuOf(id, element(id)!, event); return true; }
      if (event.metaKey || event.ctrlKey || event.altKey) return false;
      switch (event.key) {
        case "ArrowRight": if (frame?.collapsed) onCollapse(id, false); else if (frame) steps.to(places.peek().get(id)! + 1); else across(stop, 1); return true;
        case "ArrowLeft": if (frame && !frame.collapsed) onCollapse(id, true); else across(stop, -1); return true;
        case "ArrowDown": upright(stop, 1); return true;
        case "ArrowUp": upright(stop, -1); return true;
        case "Home": { const first = firstNow(); if (first) to(first.id); return true; }
        case "End": { const list = sheet.peek().pieces.filter(piece => piece.is === "goal"), goal = list.find(piece => piece.last >= stop.row) ?? list.at(-1); if (goal) to(stopOf(goal.goal.task) ? goal.goal.task : goal.goal.chain.at(-1) ?? id); return true; }
        case " ": if (stop.piece && stop.piece.is !== "ended") choose(id); else enter(id, false); return true;
        case "Escape": if (chosen.peek() === null) return false; chosen.value = null; return true;
        case "+": case "=": sayMore(1); return true;
        case "-": sayMore(-1); return true;
        default: return false;
      }
    },
  });
  const here = derived(() => { steps.current.value; return stops.value[steps.here()]?.id ?? null; });

  /** What lay under the fingers, by the tasks around it, and how far down it was: there it stands again when more or less is said. */
  let held: { readonly tasks: readonly string[]; readonly y: number; readonly of: Sheet } | null = null;
  const sayMore = (way: 1 | -1, y?: number) => {
    const frame = scroller.current?.getBoundingClientRect(), body = rows.body.current?.getBoundingClientRect(), from = y ?? (frame ? frame.top + frame.height / 3 : 0), chosenAt = chosen.peek();
    if (!body) return;
    const row = sheet.peek().rows.findIndex((_, index) => rows.top(index + 1) > from - body.top), stop = y === undefined ? stopOf(chosenAt ?? steps.current.peek()) : undefined, at = stop && stop.row >= 0 ? stop.row : Math.max(0, row);
    const near = stops.peek().filter(one => one.row >= 0).sort((a, b) => Math.abs(a.row - at) - Math.abs(b.row - at)).slice(0, 40);
    held = { tasks: near.flatMap(({ id, piece }) => piece?.is === "marks" ? [id, ...piece.tasks] : [id]), y: body.top + rows.top(at), of: sheet.peek() };
    props.peek().onDepth(way);
  };
  const putBack = () => {
    const now = sheet.peek();
    if (!held || held.of === now || !rows.body.current) return;
    const { tasks, y } = held, piece = tasks.map(task => now.tasks.get(task)).find(one => one !== undefined);
    held = null;
    if (piece) rows.scroll(rows.body.current.getBoundingClientRect().top + rows.top(piece.row) - y);
  };

  const handle = (element: HTMLElement) => {
    let spread = 0, turned = 0, last = 0;
    life.on(element, "touchstart", event => { spread = event.touches.length === 2 ? distance(event) : 0; }, { passive: true });
    life.on(element, "touchmove", event => {
      if (event.touches.length !== 2) return;
      event.preventDefault();
      const now = distance(event), way = now > spread * SPREAD ? 1 : now * SPREAD < spread ? -1 : 0;
      if (!spread || !way) return;
      spread = now;
      sayMore(way, (event.touches[0]!.clientY + event.touches[1]!.clientY) / 2);
    }, { passive: false });
    life.on(element, "wheel", event => {
      const zoom = event.ctrlKey || event.metaKey, by = (zoom ? -event.deltaY : event.deltaX) * (event.deltaMode === 1 ? em.peek() : 1);
      if (!zoom && Math.abs(event.deltaX) <= Math.abs(event.deltaY)) { held = null; return; }
      event.preventDefault();
      turned = event.timeStamp - last > PAUSE_MS || turned * by < 0 ? by : turned + by;
      last = event.timeStamp;
      if (Math.abs(turned) < WHEEL_PX) return;
      const way = turned > 0 ? 1 : -1;
      turned = 0;
      if (zoom) sayMore(way, event.clientY); else turn(way);
    }, { passive: false });
    drag(ground, life, element, down => {
      if (down.pointerType !== "touch" || (down.target as Element).closest("[data-port], [data-line]")) return null;
      let went = 0;
      return { move(dx, dy) { went = Math.abs(dx) > 2 * Math.abs(dy) ? dx : 0; }, drop() { if (Math.abs(went) > SWIPE_PX) turn(went < 0 ? 1 : -1); }, cancel() {} };
    });
    hint(ground, life, element, { at: target => target.closest<HTMLElement>("[data-mark]"), text: part => part.dataset.mark ? `${nameOf(part.dataset.mark)}${late.peek().has(part.dataset.mark) ? ` · ${ui.say("late")}` : ""}` : null });
  };

  let begun = false, letter: HTMLElement | null = null, letters: ReturnType<typeof life.child> | null = null, body: HTMLElement | null = null, sizes: ReturnType<typeof life.child> | null = null;
  ui.drawn(() => {
    if (root.current && !begun) { begun = true; watch(); }
    if (steps.before.current !== letter) { letter = steps.before.current; letters?.end(); letters = letter && life.child(); letters?.size(letter!, measure); }
    if (rows.body.current !== body) {
      body = rows.body.current;
      sizes?.end();
      sizes = body && life.child();
      sizes?.size(body!, ({ width }) => { const next = Math.floor(width / em.peek() * 20) / 20; if (next === wide.peek()) return; wide.value = next; const stop = stopOf(chosen.peek()); if (stop && stop.row >= 0) rows.go(stop.row); });
    }
    if (scroller.current && scroller.current !== handled) { handled = scroller.current; handle(handled); }
    if (!rows.body.current) return;
    if (steps.current.peek() === null) steps.current.value = (stopOf(chosen.peek()) ?? firstNow())?.id ?? null;
    steps.settle();
    putBack();
  });
  let handled: HTMLElement | null = null;

  const nameOf = (id: string) => { const { name, other } = props.peek(), row = byId.peek().get(id); return row === undefined ? other(id).name : name(row); };
  const doing: Doing = { at, here, chosen, widths: derived(() => tracks.value.css), near: derived(() => chosen.value === null ? null : props.value.near.value) }, how = steady<How>(() => { const { name, title, sign, after, more, belongs, facts, unread, done } = props.value; return { name, title, sign, after, more, belongs, facts, unread, done }; });
  /** A goal says its dates at the end of its line, so its frame doesn't say them again. */
  const dated = derived(() => how.value.facts.filter(fact => fact.end)), undated = derived(() => how.value.facts.filter(fact => !fact.end));
  const isOn = (way: Way) => { const set = doing.near.value, id = chosen.value, touches = (piece: Piece) => piece.is === "goal" || (piece.is === "card" || piece.is === "frame" ? id === piece.task || set!.has(piece.task) : piece.is === "marks" && piece.tasks.some(task => id === task || set!.has(task))); return set === null ? null : way.lines.length ? way.lines.some(({ from, to }) => (id === from || set.has(from)) && (id === to || set.has(to))) : touches(way.source) && touches(way.target); };

  const onClick = (event: MouseEvent) => {
    const target = event.target as Element, part = (name: string) => target.closest<HTMLElement>(`[data-${name}]`)?.dataset[name], beside = event.metaKey || event.ctrlKey;
    if (event.defaultPrevented || part("whole") !== undefined || !ground.win.peek().getSelection()?.isCollapsed) return;
    const way = part("turn"), fold = part("fold"), closed = part("closed"), goal = part("goal"), id = part("id");
    if (way) turn(way === "1" ? 1 : -1);
    else if (fold !== undefined) { const piece = stopOf(fold)?.piece; if (piece?.is === "frame") props.peek().onCollapse(fold, !piece.collapsed); }
    else if (closed !== undefined) props.peek().onClosed(closed);
    else if (goal !== undefined) { if (target.closest("[data-open]")) openIt(goal, beside); else choose(goal); }
    else if (id !== undefined) { const stop = stopOf(id); if (!stop?.piece || stop.piece.is === "ended") enter(id, beside); else if (target.closest("[data-open]")) openIt(stop.piece.is === "outside" ? id : id, beside); else choose(id); }
  };

  const axis = () => {
    const { open, left, right, css } = tracks.value, { steps: count, counts } = sheet.value, list = [...open].sort((a, b) => a - b), cell = (id: string, step: number, column: string, states: Record<string, boolean>, ...kids: unknown[]) => createElement("div", { ...at("step", states), key: id, "data-id": id, role: "columnheader", "aria-expanded": states.open, tabIndex: here.value === id ? 0 : -1, style: { gridColumn: column } }, ...kids as Child[]);
    const wideAt = (step: number) => right[step]! - left[step]!, name = (step: number) => ui.say(step === 1 ? "now" : fill(WORDS.step, { n: step })), arrow = (way: 1 | -1) => createElement("span", { ...at("turn"), "data-turn": way, role: "img", "aria-label": ui.say(way > 0 ? "later" : "earlier") }, createElement(Icon, { name: way > 0 ? "chevron-right" : "chevron-left" }));
    const steps = Array.from({ length: count }, (_, index) => {
      const step = index + 1, stands = open.has(step), more = named.value.some(other => other > list.at(-1)!) && step === list.at(-1), before = step === (list.find(one => one > 1) ?? 1) && named.value.some(other => other < step && !open.has(other));
      return cell(stepId(step), step, cells(step, step), { open: stands }, before && arrow(-1), stands || wideAt(step) >= 4.5 ? [createElement("span", at("step-name"), name(step)), createElement("span", at("count"), counts[step])] : wideAt(step) >= 1 ? createElement("span", at("step-name"), step) : createElement("span", { class: "orbit", "data-unseen": "" }, name(step)), more && arrow(1));
    });
    return createElement("div", { ...at("axis"), role: "row", style: { gridTemplateColumns: css } }, createElement("div", { ...at("ended-name"), role: "columnheader", style: { gridColumn: cells(0, 0) } }, createElement("span", { class: "orbit", "data-unseen": wideAt(0) >= 2.5 ? undefined : "" }, ui.say("ended"))), steps, cell(GOALS, count + 1, cells(count + 1, count + 1), { goal: true }, createElement("span", at("step-name"), ui.say("goals"))));
  };

  const item = (id: string, look: Look, piece: Piece, more: { readonly key?: string; readonly task?: string; readonly closed?: number; readonly collapsed?: boolean; readonly port?: boolean } = {}) => {
    const { other, parent, ties } = props.value, task = more.task ?? id, row = byId.value.get(task), goal = look === "head" && sheet.value.places.has(`goal ${task}`);
    return createElement(Item, { key: more.key ?? id, id, row, beside: row === undefined ? other(task) : null, look, step: piece.from, depth: piece.depth, how: how.value, doing, chain: chain.value.has(task) && look !== "head", late: late.value.has(task), apart: row !== undefined && ![null, piece.within].includes(parent?.(row) ?? null), ...more.collapsed !== undefined && { collapsed: more.collapsed }, closed: more.closed ?? 0, facts: goal ? undated.value : how.value.facts, port: ties !== undefined && row !== undefined && piece.is !== "fault" && (look === "card" || look === "head") });
  };

  const goalCell = ({ goal }: PieceOf<"goal">) => {
    const { task, parts, chain, days } = goal, shown = sheet.value.tasks.get(task), row = byId.value.get(task), told = shown?.is === "frame" || shown?.is === "card" && open.value.has(shown.from), dates = row === undefined ? [] : dated.value.map(fact => [fact, fact.draw(row)] as const).filter(([, cell]) => !isNothing(cell));
    return [createElement("i", { ...at("ring"), "aria-hidden": "true" }), createElement("div", at("goal-says"),
      !told && createElement("span", { ...at("name"), "data-open": "" }, nameOf(task)), dates.map(([fact, cell]) => createElement("span", { ...at("goal-date"), key: fact.id }, drawCell(ui.say, cell))),
      parts.all > 1 && createElement("span", at("quiet"), ui.say([`${parts.done}/${parts.all} 项`, `${parts.done} of ${parts.all}`])), chain.length > 1 && createElement("span", at("quiet"), ui.say(counted(chain.length, "步", "step", "steps"))), days !== null && createElement("span", at("quiet"), ui.say(counted(days, "个工作日", "working day", "working days"))))];
  };
  const repair = (cut: Tie | null) => {
    const { ties } = props.value;
    if (!cut || !ties) return null;
    const may = ties.mayRemove(cut), [a, b] = cut.kind === "blocks" ? [cut.to, cut.from] : [cut.from, cut.to];
    return createElement(Button, { label: fill(cut.kind === "parent" ? WORDS.cutPart : WORDS.cut, { a: nameOf(a), b: nameOf(b) }), icon: "x", ...may !== true && { blocked: may }, onPress: ({ event }) => ties.remove(cut, event) });
  };
  const faultCell = (piece: Piece, fault: MapFault) => [
    createElement("div", at("fault-says"), createElement(Icon, { name: "circle-alert" }), ui.say(fault.is)),
    createElement("div", at("fault-way"), fault.is === "loop" ? fault.path.map((task, index) => createElement("div", { ...at("fault-step"), key: index }, index > 0 && createElement("span", at("quiet"), ui.say(fault.via[index - 1] ?? "waitsFor")), fault.path.indexOf(task) === index ? item(task, "card", piece) : createElement("span", at("quiet"), `“${nameOf(task)}”`))) : item(fault.task, "card", piece)),
    fault.is === "loop" && repair(fault.cut),
  ];

  /** Each piece in its place on the grid of the rows that are drawn. */
  const draw = (piece: Piece, area: (piece: Piece) => Record<string, string>) => {
    const { is, key } = piece, style = area(piece), cell = (part: string, kids: unknown, more: Record<string, unknown> = {}) => createElement("div", { ...at(part, { closed: piece.from > 0 && piece.from === piece.to && !open.value.has(piece.from) && is !== "goal" }), key, ...more, style: { ...style, ...more.style as object } }, kids as Child);
    switch (is) {
      case "card": return cell("place", item(piece.task, open.value.has(piece.from) ? "card" : "mark", piece));
      case "outside": return cell("place", item(key, open.value.has(piece.from) ? piece.side : "mark", piece, { task: piece.task }));
      case "ended": return cell("ended", createElement("div", { ...at("ended-count"), "data-id": key, role: "button", tabIndex: here.value === key ? 0 : -1, "aria-label": ui.say(fill(WORDS.closed, { count: piece.count })) }, createElement(Icon, { name: "circle-check" }), piece.count), { "data-parent": piece.of !== null && sheet.value.told.has(piece.of) ? "" : undefined });
      case "marks": { const { names, shown, rest } = marksOf(piece); return cell("marks", [shown.map(task => item(task, names ? "named" : "mark", piece)), rest > 0 && createElement("span", { ...at("rest"), key: "\nrest" }, names ? ui.say(fill(WORDS.more, { count: rest })) : `+${rest}`)], names ? { "data-names": "" } : {}); }
      case "project": return cell("project", [createElement("span", { ...at("project-name"), key: "name" }, ui.say(props.value.project(piece.project))), piece.count > 0 && createElement("span", { ...at("count"), key: "count" }, piece.count)], { role: "row" });
      case "band": return cell("band", [ui.say(piece.within !== null && sheet.value.tasks.get(piece.within)!.from > 1 ? "anyOrder" : "anyTime"), " ", createElement("span", { ...at("count"), key: "count" }, piece.count)]);
      case "goal": return cell("goal", goalCell(piece), { "data-goal": piece.goal.task });
      case "fault": return cell("fault", faultCell(piece, piece.fault));
      case "frame": { const run = headRun(piece, found.value, tracks.value), first = run.from === piece.from, pad = padOf(tracks.value, run.from); return cell("head", item(piece.task, run.wide < 7 ? "mark" : "head", piece, { collapsed: piece.collapsed, closed: sheet.value.told.has(piece.task) ? 0 : piece.closed.length }), { style: { ...area({ ...piece, last: piece.row, from: run.from, to: run.to, start: first ? piece.start + 1 : 0, end: run.to === piece.to ? piece.end + 1 : 0, under: 0 }), scrollMarginInline: `${pad}em` } }); }
      case "bundle": return null;
    }
  };

  const plane = () => {
    const { pieces } = sheet.value, { from, to, above, below: under } = rows.span.value, focused = stopOf(here.value), away = focused && focused.row >= 0 && (focused.row < from || focused.row >= to) ? focused : null, place = tracks.value;
    const area = (piece: Piece): Record<string, string> => ({
      gridColumn: piece.is === "fault" || piece.is === "project" ? "3 / -1" : cells(piece.from, piece.to), ...piece.row >= to || piece.last < from ? { position: "absolute", insetBlockStart: `${rows.top(piece.row)}px` } : { gridRow: `${Math.max(piece.row, from) - from + 2} / ${Math.min(piece.last, to - 1) - from + 3}` },
      marginInline: `${piece.start * padOf(place, piece.from)}em ${piece.end * padOf(place, piece.to)}em`, marginBlockEnd: `${below(piece.last) + piece.under * 0.5}em`,
    });
    const drawn = pieces.filter(piece => piece.row < to && piece.last >= from), boxes = drawn.filter(piece => piece.is === "frame" || piece.is === "bundle");
    return createElement("div", { ...at("plane"), ref: rows.body, style: { gridTemplateColumns: place.css } },
      createElement("i", { ...at("fill"), key: "\nabove", ref: rows.above, "aria-hidden": "true", style: { gridRow: "1", blockSize: `${above}px` } }),
      sheet.value.rows.slice(from, to).map((key, index) => createElement("i", { ...at("row"), key: `row ${key}`, "data-card": key, "aria-hidden": "true", style: { gridRow: `${index + 2}` } })),
      boxes.map(piece => createElement("div", { ...at(piece.is === "frame" ? "frame" : "bundle"), key: `box ${piece.key}`, "aria-hidden": "true", style: { ...area(piece), "--orbit-level": piece.depth } })),
      createElement(Lines, { key: "\nlines", ways: found.value.ways, geometry, span: rows.span, on: isOn, ties: props.value.ties !== undefined, at }),
      drawn.filter(piece => piece.is !== "frame" || piece.row >= from).map(piece => draw(piece, area)), away?.piece && !drawn.includes(away.piece) && draw(away.piece, area),
      createElement("i", { ...at("fill"), key: "\nbelow", ref: rows.below, "aria-hidden": "true", style: { gridRow: `${to - from + 2}`, blockSize: `${under}px` } }));
  };

  return ({ label, rows: list, map, empty, chosen: choice, explains, narrow }) => {
    const id = choice.value, small = room.value > 0 && room.value < NARROW, nothing = !map.projects.length && !map.faults.length, beside = room.value >= BESIDE, explained = id !== null && !small && !nothing;
    const guard = (ref: typeof steps.before) => createElement("i", { ...at("guard"), ref, tabIndex: 0, "aria-hidden": "true", onFocus: steps.onGuard }), acts: readonly ToolbarAction[] = [
      ...id !== null && (() => { const row = byId.value.get(id); return row !== undefined && props.value.actions?.(row).length; })() ? [{ id: "\nactions", icon: "ellipsis", label: WORDS.actions, onPress: ({ at: from, event }: { at: Element; event: Event }) => menuOf(id, from, event) }] : [], { id: "\nclose", icon: "x", label: WORDS.close, onPress: () => letGo(id!) }];
    return createElement("div", { ...at(undefined, { beside: explained && beside, chosen: explained, narrow: small }), ref: root, role: "group", "aria-labelledby": ui.id("label"), style: { blockSize: small || nothing ? null : `${high.value}px`, "--orbit-port": `${PORT}em`, "--orbit-high": `${high.value}px` } },
      createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
      nothing ? createElement("div", at("empty"), drawCell(ui.say, empty)) : small ? narrow() : [
        createElement("div", { ...at("map"), key: "map", role: "treegrid", "aria-labelledby": ui.id("label"), "aria-colcount": sheet.value.steps + 2, onKeyDown: steps.onKeyDown, onFocusIn: steps.onFocusIn, onFocusOut: steps.onFocusOut, onClick, onPointerDown: () => { held = null; },
          onContextMenu: (event: MouseEvent) => { const at = (event.target as Element).closest<HTMLElement>("[data-id]"); if (at && byId.peek().has(at.dataset.id!) && props.peek().actions) { event.preventDefault(); menuOf(at.dataset.id!, at, event); } },
          onAuxClick: (event: MouseEvent) => { const id = (event.target as Element).closest<HTMLElement>("[data-id]")?.dataset.id; if (event.button === 1 && id !== undefined && stopOf(id)?.piece) openIt(id, true); },
        }, guard(steps.before), wide.value > 0 && axis(), createElement("div", { ...at("scroller"), ref: scroller }, plane()), guard(steps.after)),
        explained && createElement("aside", { ...at("explains"), key: "explains", "aria-label": nameOf(id), onKeyDown: (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); letGo(id); } } }, createElement("div", at("acts"), createElement(Toolbar, { label: asWritten(nameOf(id)), actions: acts })), createElement("div", at("says"), explains(id))),
      ]);
  };
});

/** The map with the type of its rows. */
export const dependencyGraph = <T>(props: DependencyGraphProps<T>): Child => createElement(DependencyGraph, props as unknown as DependencyGraphProps<Row>);
