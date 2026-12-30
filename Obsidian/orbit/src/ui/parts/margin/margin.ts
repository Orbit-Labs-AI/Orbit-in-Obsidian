import { createElement, createRef } from "preact";
import { component, derived, state, together, type Child, type Live, type State } from "../../component.ts";
import { drag } from "../../drag.ts";
import type { End, Life } from "../../life.ts";
import { frontsChanged } from "../../layers.ts";
import { clamp } from "../../place.ts";
import type { From } from "../../press.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";
import { Time } from "../time/time.ts";
import { GAP, GUTTER, LEAST_WIDTH, MOST_WIDTH, roomFor, standApart, type Places, type Room, type Standing } from "./layout.ts";

/** One card beside the text of a note. */
export interface MarginCard {
  readonly id: string;
  /** Where its words begin in the text as it stands when the content is given, counted as in `Picked`; the strip takes it along while somebody types. null: it speaks of the whole note and stands at the top. */
  readonly at: number | null;
  /** What stands there while there is only room for a mark, such as the number of comments, and what a screen reader says of it. */
  readonly mark: { readonly text: string; readonly name: Words; readonly tone?: "warn" | undefined };
  /** What it says while nobody has opened it. */
  readonly brief: { readonly by?: string | null | undefined; readonly mark?: Child | undefined; readonly at?: string | undefined; readonly text: string; readonly facts?: readonly Words[] | undefined };
  /** The whole of it, while it is open. */
  readonly draw: () => Child;
}
/** All that stands beside one open note. */
export interface MarginContent {
  readonly cards: readonly MarginCard[];
  /** The line above the cards. */
  readonly head?: (() => Child) | undefined;
  /** Below the cards, such as those whose words are nowhere in the text. */
  readonly foot?: (() => Child) | undefined;
  /** This one is open and stands exactly at its words; the others make room. */
  readonly open: string | null;
  readonly width: number;
  /** Only marks stand there. Where the room `moves` the text, this is false only after an act of the person: follow `room` for it, which changes before anything is drawn. */
  readonly collapsed: boolean;
}

/** The text beside which cards stand, in an editor or drawn for reading. */
export interface MarginLines {
  readonly scroller: HTMLElement;
  /** Its children are the lines or paragraphs. */
  readonly text: HTMLElement;
  readonly places: Places;
  /** The width that the text wants; null where it fills the pane. */
  width(): number | null;
  /** From the top of what scrolls; null where nobody can see it, as below a folded heading. */
  topOf(at: number): number | null;
  /** Reads before the next picture and writes after everybody has read. */
  soon(read: () => () => void): void;
  /** Whenever a line may stand elsewhere. */
  onMoved(run: () => void): End;
}

const MARK_PX = 24, FINGER_PX = 44, GUESS_PX = 84, STEP_PX = 10, MARK_EDGE_PX = 4, MARKS_BESIDE_PX = 64, REST_MS = 400, TYPE_QUIET_MS = 800;

/** Changes the width of the text and keeps the first line that can be seen where it is. */
function still({ scroller, text }: MarginLines, change: () => void) {
  const top = scroller.getBoundingClientRect().top, first = [...text.children].find(one => { const box = one.getBoundingClientRect(); return box.height > 0 && box.bottom > top; });
  const before = first?.getBoundingClientRect().top;
  change();
  if (first && before !== undefined && scroller.scrollTop > 0) scroller.scrollTop += first.getBoundingClientRect().top - before;
}

const inLayer = (node: Node | null): boolean => Boolean((node as Element | null)?.closest?.(".orbit-menu, .orbit-popover"));

export const Margin = component({
  id: "margin",
  name: ["正文旁边", "Beside the text"],
  purpose: ["每张卡片站在它所说的那几个字旁边；放不下时只留小标记，正文从不因此自己移动。", "Each card stands beside the words it speaks of. Where there is no room only small marks stay, and the text never moves by itself."],
  props: {
    content: s.own<Live<MarginContent | null>>(),
    lines: s.own<Live<MarginLines | null>>(),
    /** What the strip finds out for its owner. */
    room: s.own<State<Room>>(),
    inUse: s.own<State<boolean>>(),
    /** A mouse rests in the strip, and nobody types or selects. */
    rests: s.own<State<boolean>>(),
    /** A press on a card or a mark; null when the person turns back to the text. */
    onOpen: s.act<[card: string | null, from: From]>(),
    onWidth: s.act<[width: number]>(),
  },
  words: { width: ["正文旁边的宽度", "Width beside the text"] },
  role: "complementary",
  keys: [
    { press: "↑ ↓", does: ["到上一张或下一张", "To the card before or after"] },
    { press: "Enter", does: ["打开", "Open"] },
    { press: "Escape", does: ["收起打开的卡片", "Close the open card"] },
  ],
  states: {
    cards: ["旁边有地方，显示卡片", "Cards, where there is room"],
    marks: ["没有地方，只显示标记", "Marks, where there is none"],
    open: ["有一张卡片打开着", "One card is open"],
    warn: ["有需要留意的标记", "A mark that asks for attention"],
  },
}, ui => {
  const { life, ground } = ui, props = ui.props.peek(), root = createRef<HTMLElement>(), grip = createRef<HTMLElement>();
  const { content, lines, room, inUse, rests } = props, over = state(false), typed = state(0);
  const pane = state({ width: 0, height: 0 }), text = state<number | null>(null), pulled = state<number | null>(null), near = state<readonly string[]>([]), ends = state(false), finger = state(false);
  const width = derived(() => pulled.value ?? clamp(content.value?.width ?? LEAST_WIDTH, LEAST_WIDTH, MOST_WIDTH));
  const asMarks = derived(() => room.value === "none" || (content.value?.collapsed ?? true));
  const stands = derived(() => content.value !== null && lines.value !== null);
  const drawn = new Map<string, HTMLElement>(), heights = new Map<string, number>();
  let tops: ReadonlyMap<string, number | null> = new Map(), placed: ReadonlyMap<string, number> = new Map(), headInset = 0, bottom = 0, drewAt = 0, hadFocus = false, lastTypedAt = 0;

  const pressed = (at: HTMLElement, event: Event): From => ({ at, event, ground, life });
  const heightOf = (id: string) => asMarks.peek() ? finger.peek() ? FINGER_PX : MARK_PX : heights.get(id) ?? GUESS_PX;
  const put = (element: HTMLElement, top: number) => { const value = `${Math.round(top)}px`; if (element.style.insetBlockStart !== value) element.style.insetBlockStart = value; };
  const hasSelection = () => {
    const sel = root.current?.ownerDocument.getSelection();
    return Boolean(sel && !sel.isCollapsed && sel.toString().length > 0);
  };
  const menuOpen = () => Boolean(root.current?.ownerDocument.querySelector(".orbit-menu, .orbit-popover"));
  /** Draws what stands in the window or within one height of it. */
  const pick = () => {
    const now = lines.peek();
    if (!now) return;
    const { height } = pane.peek(), from = (drewAt = now.scroller.scrollTop) - height, to = drewAt + 2 * height;
    const open = content.peek()?.open;
    const next = [...placed].filter(([id, top]) => id === open || top < to && top + heightOf(id) > from).map(([id]) => id);
    if (next.length !== near.peek().length || next.some((id, index) => id !== near.peek()[index])) near.value = next;
  };
  const arrange = () => {
    const now = content.peek();
    if (!now) return;
    const marks = asMarks.peek(), head = marks ? headInset : now.head ? headInset + (heights.get("head:") ?? 0) + GAP : 0;
    const items = now.cards.flatMap(({ id, at }): readonly Standing[] => { const line = at === null ? null : tops.get(id); return line === undefined || line === null && at !== null ? [] : [{ id, line, height: heightOf(id) }]; });
    placed = standApart(items, { first: marks ? null : now.open, gap: marks ? 2 : GAP, top: head });
    const last = now.cards.reduce<MarginCard | null>((late, one) => one.at !== null && one.at >= (late?.at ?? 0) ? one : late, null);
    ends.value = !marks && Boolean(now.foot) && (!last || placed.has(last.id));
    let end = head;
    for (const { id, height } of items) end = Math.max(end, placed.get(id)! + height + GAP);
    const foot = root.current?.querySelector<HTMLElement>(":scope > .orbit-margin-foot");
    if (foot) { put(foot, end); end += (heights.get("foot:") ?? 0) + GAP; }
    for (const [id, element] of drawn) { const top = placed.get(id); if (top !== undefined) put(element, top); }
    if (root.current) root.current.style.blockSize = `${Math.ceil(Math.max(end, bottom))}px`;
    pick();
  };
  const sizes = life.sizes(all => {
    let changed = false;
    for (const [element, { height }] of all) { const id = (element as HTMLElement).dataset.card!; if (element.isConnected && heights.get(id) !== height) { heights.set(id, height); changed = true; } }
    if (changed) arrange();
  });
  const measure = () => {
    const now = lines.peek();
    now?.soon(() => {
      const found = new Map(content.peek()?.cards.map(({ id }) => { const at = now.places.at(id); return [id, at === null ? null : now.topOf(at)] as const; }));
      const origin = now.scroller.getBoundingClientRect().top - now.scroller.scrollTop;
      let inset = 0;
      if (!asMarks.peek()) inset = Math.max(0, (drawn.get("head:")?.offsetTop ?? 0) - now.scroller.scrollTop);
      else if (finger.peek() && content.peek()?.cards.some(card => card.at === null)) {
        const title = now.scroller.querySelector(".inline-title")?.getBoundingClientRect();
        inset = Math.max(0, title?.height ? title.top - origin : now.topOf(0) ?? 0);
      }
      const low = now.text.getBoundingClientRect().bottom - origin;
      return () => { if (lines.peek() === now) { tops = found; headInset = inset; bottom = low; arrange(); } };
    });
  };
  const start = (now: MarginLines, own: Life) => {
    const { scroller } = now, win = ground.win.peek();
    finger.value = win.matchMedia("(pointer: coarse)").matches;
    pane.value = { width: scroller.clientWidth, height: scroller.clientHeight };
    own.size(scroller, size => { pane.value = size; measure(); });
    own.size(now.text, () => { text.value = now.width(); measure(); });
    own.effect(() => { room.value = roomFor(pane.value.width, text.value, width.value); });
    own.effect(() => { const cards = content.value?.cards ?? []; now.places.give(cards); void asMarks.value; measure(); });
    own.effect(() => { void content.value?.open; arrange(); });
    own.effect(() => {
      const need = asMarks.value || room.value !== "moves" ? "" : `${width.value + 2 * GUTTER}px`;
      if (scroller.style.getPropertyValue("padding-inline-end") !== need) still(now, () => {
        if (need) scroller.style.setProperty("padding-inline-end", need, "important");
        else scroller.style.removeProperty("padding-inline-end");
      });
    });
    own.own(() => { scroller.style.removeProperty("padding-inline-end"); near.value = []; });
    own.own(now.onMoved(measure));
    own.on(scroller, "scroll", () => { if (Math.abs(scroller.scrollTop - drewAt) > pane.peek().height / 2) pick(); }, { passive: true });
    own.on(scroller, "keydown", () => { lastTypedAt = ground.clock.now(); if (over.peek()) typed.value += 1; }, { capture: true });
    own.on(win.document, "focusin", event => {
      const target = event.target as Node | null;
      if (inUse.peek() && !over.peek() && !root.current?.contains(target) && !inLayer(target)) inUse.value = false;
    }, { capture: true });
    own.on(scroller, "pointerdown", event => {
      const target = event.target as Node | null;
      if (content.peek()?.open != null && !asMarks.peek() && !root.current?.contains(target) && !inLayer(target)) ui.props.peek().onOpen(null, pressed(scroller, event));
    });
  };
  life.effect(() => { if (!stands.value) return; const now = lines.value!, own = life.child(); start(now, own); return () => own.end(); });
  life.effect(() => { if (!stands.value) together(() => { inUse.value = over.value = false; }); });
  life.effect(() => {
    void typed.value;
    rests.value = false;
    if (!over.value) return;
    const wait = Math.max(REST_MS, TYPE_QUIET_MS - (ground.clock.now() - lastTypedAt));
    return life.after(wait, () => { if (over.peek() && !hasSelection() && ground.clock.now() - lastTypedAt >= TYPE_QUIET_MS) rests.value = true; });
  });

  let openCard: Element | null = null;
  life.own(() => { if (openCard) frontsChanged(ground); });
  ui.drawn(() => {
    const now = new Map([...root.current?.querySelectorAll<HTMLElement>(":scope > [data-card]") ?? []].map(element => [element.dataset.card!, element] as const));
    for (const [id, element] of drawn) if (now.get(id) !== element) { sizes.delete(element); drawn.delete(id); }
    for (const [id, element] of now) if (!drawn.has(id)) { drawn.set(id, element); if (!asMarks.peek()) sizes.add(element); }
    arrange();
    const shown = root.current?.querySelector(":scope > .orbit-margin-card[data-open]") ?? null;
    if (shown !== openCard) { openCard = shown; frontsChanged(ground); }
    const open = content.peek()?.open, page = root.current?.ownerDocument;
    if (hadFocus && page && (page.activeElement === page.body || !page.activeElement)) (root.current!.querySelector<HTMLElement>(open == null ? `[data-card="${CSS.escape(last ?? "")}"] > button` : ":scope > [data-open]"))?.focus({ preventScroll: true });
    hadFocus = false;
  });
  let last: string | null = null;
  const openIt = (id: string | null, from: From) => { hadFocus = Boolean(root.current?.contains(root.current.ownerDocument.activeElement)); last = id ?? content.peek()?.open ?? null; ui.props.peek().onOpen(id, from); };
  const step = (event: KeyboardEvent) => {
    const way = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0, on = (event.target as HTMLElement).closest<HTMLElement>("button[data-line]");
    if (event.key === "Escape" && !event.defaultPrevented && content.peek()?.open != null && !asMarks.peek()) { event.preventDefault(); openIt(null, pressed(event.target as HTMLElement, event)); return; }
    if (!way || !on) return;
    const all = [...root.current!.querySelectorAll<HTMLElement>("button[data-line]")], order = (one: HTMLElement) => placed.get(one.dataset.line!) ?? 0;
    all.sort((a, b) => order(a) - order(b));
    all[all.indexOf(on) + way]?.focus();
    event.preventDefault();
  };
  let held: HTMLElement | null = null, letGo: End | null = null;
  ui.drawn(() => {
    if (held === grip.current) return;
    letGo?.();
    const handle = held = grip.current;
    letGo = handle && drag(ground, life, handle, () => {
      const from = width.peek(), way = ground.win.peek().getComputedStyle(handle).direction === "rtl" ? 1 : -1;
      return { move: dx => { pulled.value = clamp(from + way * dx, LEAST_WIDTH, MOST_WIDTH); }, drop: () => { const to = pulled.peek(); if (to !== null) ui.props.peek().onWidth(Math.round(to)); pulled.value = null; }, cancel: () => { pulled.value = null; } };
    });
  });
  const pull = (event: KeyboardEvent) => {
    const way = event.key === "ArrowLeft" ? 1 : event.key === "ArrowRight" ? -1 : 0;
    if (way) { event.preventDefault(); ui.props.peek().onWidth(clamp(width.peek() + way * STEP_PX, LEAST_WIDTH, MOST_WIDTH)); }
  };
  const edge = () => {
    if (asMarks.value) return text.value === null || finger.value ? MARK_EDGE_PX : Math.max(MARK_EDGE_PX, (pane.value.width - text.value) / 2 - MARKS_BESIDE_PX);
    if (room.value !== "free" || text.value === null) return GUTTER;
    const side = (pane.value.width - text.value) / 2;
    return side - width.value - Math.min(48, Math.max(GUTTER, (side - width.value) / 2));
  };
  const mark = ({ id, mark }: MarginCard, stop: boolean) => createElement("div", { ...ui.at("seat"), key: `mark:${id}`, "data-card": id },
    createElement("button", { ...ui.at("mark", { tone: mark.tone }), type: "button", "data-line": id, tabIndex: stop ? 0 : -1, "aria-labelledby": ui.id(`mark-${id}`), onClick: (event: MouseEvent) => openIt(id, pressed(event.currentTarget as HTMLElement, event)) },
      createElement("span", { id: ui.id(`mark-${id}`), hidden: true, class: "orbit" }, ui.say(mark.name)),
      createElement("span", ui.at("pill"), mark.text)));
  const card = ({ id, brief, draw, mark }: MarginCard, isOpen: boolean, stop: boolean) => createElement("div", { ...ui.at("card", { open: isOpen, tone: mark.tone }), key: id, "data-card": id, ...isOpen && { tabIndex: -1, role: "group", "aria-labelledby": ui.id(`card-${id}`) } },
    isOpen && createElement("span", { id: ui.id(`card-${id}`), hidden: true, class: "orbit" }, ui.say(mark.name)),
    isOpen ? draw() : createElement("button", { ...ui.at("brief"), type: "button", "data-line": id, tabIndex: stop ? 0 : -1, "aria-expanded": "false", onClick: (event: MouseEvent) => openIt(id, pressed(event.currentTarget as HTMLElement, event)) },
      (brief.by || brief.at) && createElement("span", ui.at("by"), brief.by && createElement("span", ui.at("name"), brief.by), brief.mark, brief.at && createElement(Time, { at: brief.at })),
      createElement("span", ui.at("text"), brief.text),
      brief.facts?.length ? createElement("span", ui.at("facts"), brief.facts.map(fact => ui.say(fact)).join(ui.host.language.value === "zh" ? "，" : ", ")) : null));

  return () => {
    const now = content.value;
    if (!now || !lines.value) return null;
    const marks = asMarks.value, shown = new Set(near.value), cards = now.cards.filter(({ id }) => shown.has(id)), first = cards.find(({ id }) => id !== now.open)?.id;
    return createElement("section", {
      ...ui.at("", { as: marks ? "marks" : "cards" }), ref: root, "aria-labelledby": ui.id("label"), style: { insetInlineEnd: `${Math.round(edge())}px`, ...!marks && { inlineSize: `${width.value}px` } }, onKeyDown: step,
      onPointerEnter: (event: PointerEvent) => { if (event.pointerType === "mouse") { inUse.value = true; over.value = event.buttons === 0 && !hasSelection(); } },
      onPointerDown: () => { over.value = false; },
      onPointerLeave: () => { over.value = false; const active = root.current?.ownerDocument.activeElement ?? null; inUse.value = Boolean(root.current?.contains(active) || inLayer(active) || menuOpen()); },
      onFocusIn: () => { inUse.value = true; },
      onFocusOut: (event: FocusEvent) => { const next = event.relatedTarget as Node | null; if (!root.current?.contains(next) && !inLayer(next)) inUse.value = Boolean(over.peek() || menuOpen()); },
    },
      createElement("span", { id: ui.id("label"), hidden: true, class: "orbit" }, ui.say(["正文旁边", "Beside the text"])),
      !marks && createElement("span", { id: ui.id("width"), hidden: true, class: "orbit" }, ui.say("width")),
      !marks && createElement("div", { ...ui.at("grip"), ref: grip, role: "separator", tabIndex: 0, "aria-orientation": "vertical", "aria-labelledby": ui.id("width"), "aria-valuenow": width.value, "aria-valuemin": LEAST_WIDTH, "aria-valuemax": MOST_WIDTH, onKeyDown: pull }),
      !marks && now.head && createElement("header", { ...ui.at("head"), "data-card": "head:" }, now.head()),
      cards.map(one => marks ? mark(one, one.id === first) : card(one, one.id === now.open, one.id === first)),
      ends.value && now.foot && createElement("footer", { ...ui.at("foot"), "data-card": "foot:" }, now.foot()));
  };
});
