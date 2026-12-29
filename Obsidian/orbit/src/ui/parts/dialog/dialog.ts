import { computed, untracked } from "@preact/signals";
import { createElement, createRef } from "preact";
import { component, h, state, type Child } from "../../component.ts";
import { drag } from "../../drag.ts";
import { openLayer, roomOf, tabbable, type Layer } from "../../layers.ts";
import type { End } from "../../life.ts";
import { clamp, fit, px, stretch, type Box, type Edge } from "../../place.ts";
import type { From } from "../../press.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { Toolbar, type ToolbarAction } from "../toolbar/toolbar.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

const WIDTH_PX = { small: 420, medium: 640, large: 920 }, LEAST = { width: 300, height: 180 };
/** Below this width a dialog is a page. */
export const PAGE_BELOW_PX = 600;
/** With less room than this for the content, everything scrolls together and only Close and the foot stay. */
const CONTENT_EM = 20, EDGE_PX = 8, STEP_PX = 16;
const EDGES: readonly Edge[] = ["n", "e", "s", "w", "ne", "se", "sw", "nw"];
/** Without a width or a height where nobody has set one: moving a window doesn't size it. */
type Kept = { readonly dx: number; readonly top: number; readonly width: number | null; readonly height: number | null };

/** One line above the content: something that holds now. */
export type News = {
  readonly key: string;
  readonly text: Words;
  readonly tone?: "danger" | "notice";
  /** It answers a press of the member, so he has to see it wherever he has scrolled to. */
  readonly answers?: true;
  /** What somebody has written, as it stands there, and whose it is where the text doesn't say it. */
  readonly quotes?: readonly { readonly by?: Words; readonly text: Words }[];
  readonly actions?: Child;
};

/** One matter in the window. Those below the last one keep their place in the text and wait. */
export type Page = {
  readonly key: string;
  readonly body: Child;
  /** The facts and the talk: beside the text where there is room, and scrolled by themselves; else below it. */
  readonly aside?: Child;
  /** What had the focus when the next page came. */
  readonly returns: HTMLElement | null;
};
/** The free part of the head and the sign move the window: words can be selected, other controls pressed. */
const HELD_BY_OTHERS = "button, a, input, textarea, [role], [contenteditable], .orbit-dialog-words";
/** Controls into which a person starts typing right away when a dialog opens on a desktop. */
const WRITES = 'input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable="true"]';

/** What the window of a dialog lets the one beside it do: make room for it, and take the room back. */
type Frame = { at(): Box; lend(box: Box | null): void };
const frames = new WeakMap<Layer, Frame>();
/** Two dialogs side by side, each as wide as it wants if there is room, both in the middle; null where not even their least widths fit. */
export function sideBySide(first: Box, wanted: number, room: Box): readonly [Box, { readonly left: number; readonly width: number }] | null {
  const all = room.width - 3 * EDGE_PX;
  if (all < 2 * LEAST.width) return null;
  const second = Math.min(wanted, Math.max(LEAST.width, all - first.width, all / 2)), one = Math.min(first.width, all - second), left = room.left + EDGE_PX + (all - one - second) / 2;
  return [{ ...first, left, width: one }, { left: left + one + EDGE_PX, width: second }];
}

const isKept = (value: unknown): value is Kept => typeof value === "object" && value !== null
  && ["dx", "top"].every(name => Number.isFinite((value as Record<string, unknown>)[name])) && ["width", "height"].every(name => { const size = (value as Record<string, unknown>)[name]; return size === null || Number.isFinite(size); });

/** The window of a dialog: moved, stretched and remembered on a desktop, the whole page on a phone. */
export const Dialog = component({
  id: "dialog",
  name: ["弹窗", "Dialog"],
  purpose: ["一件事自己的窗口：可以移动、调整大小，下次还在原处；在手机上占满整页。", "A window for one matter: it moves, changes its size and comes back where it was; on a phone it takes the page."],
  props: {
    title: s.words(),
    /** The name under which place and size are remembered. */
    place: s.text(),
    width: s.preset(s.choice("small", "medium", "large"), "medium"),
    layer: s.own<Layer>(),
    news: s.preset(s.own<readonly News[]>(), []),
    foot: s.optional(s.slot()),
    /** Drawn in the place of the title, for one that can be changed. */
    heading: s.optional(s.slot()),
    /** Where the matter belongs: a path, above the title. */
    path: s.optional(s.slot()),
    /** What one can do with it, beside Close. */
    tools: s.preset(s.own<readonly ToolbarAction[]>(), []),
    /** The matter from which one came to this one, in the same window. */
    back: s.optional(s.own<{ readonly title: Words; readonly onPress: () => void }>()),
    pages: s.own<readonly Page[]>(),
  },
  words: {
    close: ["关闭", "Close"],
    tools: ["可以做的事", "What one can do"],
    back: ["回到“{title}”", "Back to {title}"],
    move: ["移动：拖动或方向键", "Move: drag or arrow keys"],
    keys: ["方向键移动窗口，按住 Shift 改变大小。", "Arrow keys move the window; with Shift they change its size."],
  },
  role: "dialog",
  keys: [
    { press: "Escape", does: ["关闭；没有保存的内容会留着", "Closes it; what is not saved is kept"] },
    { press: "Tab", does: ["在窗口内移动", "Moves within the window"] },
  ],
  states: {
    rest: ["平时", "At rest"],
    long: ["内容比窗口长", "More content than space"],
    trouble: ["没有保存成功", "Could not be saved"],
    restored: ["找回了上次没有保存的内容", "Brought back what was not saved"],
    both: ["别人也改了同一处", "Somebody else has changed the same"],
    wide: ["事实和讨论在正文旁边，窄的时候在下面", "Facts and talk beside the text, below it where it is narrow"],
    followed: ["从一项到另一项，窗口不变，可以返回", "From one matter to the next in the same window, with a way back"],
    pair: ["两个窗口在一起，后用的先关", "Two windows that belong together; the one used last closes first"],
  },
}, ui => {
  const { layer, place, width } = ui.props.peek(), { life, host } = ui, { win } = ui.ground;
  const frame = createRef<HTMLElement>(), head = createRef<HTMLElement>(), heading = createRef<HTMLElement>();
  const answer = createRef<HTMLElement>(), inside = createRef<HTMLElement>(), matters = createRef<HTMLElement>(), controls = createRef<HTMLElement>(), foot = createRef<HTMLElement>();
  const key = `place:${place}`, found = host.keep.read(key), kept = isKept(found) ? found : null;
  const room = state(roomOf(win.peek())), letter = state(16), page = computed(() => room.value.width < PAGE_BELOW_PX);
  const middle = (at: Box) => at.left + at.width / 2;
  const box = state<Box>({ left: 0, top: 0, width: kept?.width ?? WIDTH_PX[width], height: 0 });
  /** `still` holds the height while the matters change in a window that was as high as its first one. */
  const height = state(kept?.height ?? null), still = state<number | null>(null), tall = computed(() => height.value ?? still.value), ownHeight = state(0), placed = state(false);
  let moved = Boolean(kept), sized = kept !== null && kept.width !== null;
  const least = () => ({ width: Math.min(LEAST.width, room.peek().width), height: Math.min(LEAST.height, room.peek().height) });
  /** Where it stands while another one stands beside it. */
  const lent = state<Box | null>(null);
  const seen = computed(() => {
    const roomNow = room.value, maxW = Math.max(0, roomNow.width - 2 * EDGE_PX), maxH = Math.max(0, roomNow.height - 2 * EDGE_PX);
    const wantH = tall.value ?? Math.min(ownHeight.value, maxH);
    return fit({ ...lent.value ?? box.value, height: wantH }, roomNow, { width: Math.min(LEAST.width, maxW), height: tall.value === null ? 0 : Math.min(LEAST.height, maxH) }, EDGE_PX);
  });

  const remember = () => {
    moved = true;
    const at = box.peek();
    host.keep.write(key, { dx: middle(at) - middle(room.peek()), top: at.top - room.peek().top, width: sized ? at.width : null, height: height.peek() } satisfies Kept);
  };
  const real = (): Box => { const at = frame.current!.getBoundingClientRect(); return { left: at.left, top: at.top, width: at.width, height: at.height }; };
  const settle = () => { if (lent.peek()) { box.value = { ...box.peek(), ...lent.peek() }; lent.value = null; } };
  const move = (from: Box, dx: number, dy: number) => { box.value = fit({ ...from, left: from.left + dx, top: from.top + dy }, room.peek(), least(), EDGE_PX); };
  const pull = (from: Box, edge: Edge, dx: number, dy: number) => { const to = stretch(from, edge, dx, dy, room.peek(), least()); if (to.width !== from.width) sized = true; box.value = to; height.value = to.height; };
  /** As large as the window allows, and back again. */
  let before: readonly [Box, number | null, boolean] | null = null;
  const grow = () => {
    if (page.peek()) return;
    if (before) { [box.value, height.value, sized] = before; before = null; } else {
      const { left, top, width: wide, height: high } = room.peek();
      before = [box.peek(), height.peek(), sized];
      sized = true;
      box.value = { left: left + wide * 0.05, top: top + high * 0.05, width: wide * 0.9, height: high * 0.9 };
      height.value = high * 0.9;
    }
    remember();
  };
  /** How high everything around the content is, and how wide the controls are. */
  const around = state(0), aside = state(0);
  const measure = () => {
    if (!frame.current) return;
    ownHeight.value = frame.current.offsetHeight;
    around.value = matters.current!.getBoundingClientRect().top - head.current!.getBoundingClientRect().top + (foot.current?.offsetHeight ?? 0);
    aside.value = controls.current!.offsetWidth;
  };
  /** A title can wrap otherwise beside the bar of the other layout. So that neither calls for the other, what made it short counts until something else is shown or the width changes. */
  let short = false, carried: number | null = null, reason = 0, about = "";
  const scroller = () => short ? inside.current! : shownPage();
  const isFree = (event: Event) => { const held = (event.target as Element).closest(HELD_BY_OTHERS); return !held || !head.current!.contains(held); };
  const isHandle = (event: Event) => isFree(event) || (event.target as Element).closest(".orbit-dialog-move") !== null;
  const explain = ({ at, ground, life }: From) => {
    const told = openLayer(ground, life, { kind: "hint", anchor: at, draw: () => ui.say("keys") });
    told?.life.on(at, "focusout", () => told.close());
    return told;
  };
  const gesture = (change: (from: Box, dx: number, dy: number) => void) => () => {
    if (page.peek()) return null;
    settle();
    const from = real(), before = [box.peek(), height.peek(), sized] as const, wasMoved = moved;
    return { move: (dx: number, dy: number) => change(from, dx, dy), drop: remember, cancel: () => { [box.value, height.value, sized] = before; moved = wasMoved; } };
  };
  /** An edge is there only while the window is none of a phone, and what it does with it. */
  const edges = EDGES.map(edge => {
    let end: End | null = null;
    return { edge, ref: (at: HTMLElement | null) => { end?.(); end = at && drag(ui.ground, life, at, gesture((from, dx, dy) => pull(from, edge, dx, dy))); } };
  });
  const byKey = (event: KeyboardEvent) => {
    const step = { ArrowLeft: [-STEP_PX, 0], ArrowRight: [STEP_PX, 0], ArrowUp: [0, -STEP_PX], ArrowDown: [0, STEP_PX] }[event.key];
    if (!step || page.peek()) return;
    event.preventDefault();
    settle();
    if (event.shiftKey) pull(real(), "se", step[0]!, step[1]!); else move(real(), step[0]!, step[1]!);
    remember();
  };

  let begun = false, stood = false, focused = false, answered: string | undefined, shown = ui.props.peek().pages.at(-1)!.key;
  /** In the middle of the window, where it was before, or beside its partner. */
  const stand = () => {
    const { left, top, width: wide, height: high } = room.peek(), own = frame.current!.offsetHeight, across = page.peek() ? wide : Math.min(box.peek().width, wide - 2 * EDGE_PX);
    box.value = { left: left + (wide - across) / 2 + (kept?.dx ?? 0), top: top + (kept?.top ?? Math.max(EDGE_PX, (high - own) * 0.4)), width: box.peek().width, height: own };
  };
  const look = () => {
    room.value = roomOf(win.peek());
    letter.value = parseFloat(win.peek().getComputedStyle(layer.element).fontSize);
    if (begun && !moved && !page.peek() && !lent.peek() && !layer.paired && frame.current) stand();
  };
  life.effect(() => {
    const { visualViewport: seenPart } = win.value, ends = [life.on(win.value, "resize", look), ...seenPart ? ["resize", "scroll"].map(type => life.on(seenPart as EventTarget, type, look)) : []];
    untracked(look);
    return () => { for (const end of ends) end(); };
  });
  const shownPage = () => frame.current!.querySelector<HTMLElement>(".orbit-dialog-body:not([inert])")!;
  ui.drawn(() => {
    if (carried !== null) scroller().scrollTop = carried;
    carried = null;
    measure();
    if (begun && !stood && !page.peek()) { stood = true; stand(); }
    const said = answer.current?.textContent ?? undefined;
    if (said !== answered && said) answer.current!.scrollIntoView({ block: "nearest" });
    answered = said;
    const { pages } = ui.props.peek(), last = pages.at(-1)!;
    if (last.key !== shown) {
      shown = last.key;
      (last.returns?.isConnected ? last.returns : heading.current!).focus({ preventScroll: true });
    }
    const { activeElement, body } = layer.element.ownerDocument;
    if (focused && layer.open && activeElement === body) layer.element.focus({ preventScroll: true });
    if (placed.peek() && !focused && frame.current?.style.visibility === "visible") {
      focused = true;
      const inside = shownPage(), touch = win.peek().matchMedia("(hover: none)").matches;
      const first = heading.current?.querySelector<HTMLElement>("[data-first]") ?? inside.querySelector<HTMLElement>("[data-first]") ?? tabbable(inside)[0];
      const target = touch ? layer.element : first ?? layer.element;
      if (!touch && target !== layer.element && !layer.byKey && !target.matches(WRITES)) {
        target.dataset.quietFocus = "";
        const clear = () => { delete target.dataset.quietFocus; stopKey(); stopBlur(); };
        const stopKey = layer.life.on(win.peek(), "keydown", clear, { capture: true, passive: true });
        const stopBlur = layer.life.on(target, "blur", clear);
      }
      target.focus({ preventScroll: true });
    }
    if (begun || !frame.current || !head.current) return;
    begun = true;
    stood = !page.peek();
    stand();
    const { left, width: wide } = room.peek(), across = frame.current.offsetWidth, sizes = life.sizes(measure);
    sizes.add(frame.current);
    sizes.add(head.current);
    const { partner } = layer, beside = partner && !layer.first ? frames.get(partner) : null;
    if (beside) {
      const pair = sideBySide(beside.at(), box.peek().width, room.peek()), { top: line } = beside.at();
      if (pair) { beside.lend(pair[0]); box.value = { ...box.peek(), top: line, ...pair[1] }; } else box.value = { ...box.peek(), left: left + (wide - across) / 2 + 24, top: line + 24 };
      life.own(() => beside.lend(null));
    }
    frames.set(layer, { at: () => ({ ...seen.peek(), height: frame.current!.offsetHeight }), lend: at => { lent.value = at; } });
    placed.value = true;
    layer.element.setAttribute("aria-labelledby", ui.id("title"));
    drag(ui.ground, life, head.current, event => isHandle(event) ? gesture(move)() : null);
  });

  let armed = false;
  return ({ title, news, foot: actions, heading: drawn, path, tools, back, pages }) => {
    if (pages.length > 1 && tall.peek() === null && frame.current) still.value = frame.current.offsetHeight;
    const { left, top, width: wide } = page.value ? room.value : seen.value;
    const high = page.value ? room.value.height : tall.value === null ? null : seen.value.height;
    const maxH = Math.max(0, room.value.height - 2 * EDGE_PX);
    const most = high ?? clamp(room.value.top + room.value.height - EDGE_PX - top, Math.min(LEAST.height, maxH), maxH);
    const now = JSON.stringify([wide, title, pages.at(-1)!.key, news.map(({ key }) => key)]);
    if (now !== about) { about = now; reason = 0; }
    const scarce = most - Math.max(around.value, reason) < CONTENT_EM * letter.value;
    if (scarce !== short) {
      if (frame.current) carried = scroller().scrollTop;
      if (scarce) reason = around.value;
      short = scarce;
    }
    const first = news.find(({ answers }) => answers), leads = Boolean(back || path);
    const style = { left: px(left), top: px(top), width: px(wide), height: high === null ? "auto" : px(high), maxHeight: px(most), visibility: placed.value ? "visible" : "hidden", "--orbit-dialog-aside": px(aside.value) };
    return [
      (layer.first || !layer.paired) && createElement("div", { ...ui.at("cover"), key: "cover", onPointerDown: () => { armed = true; }, onClick: () => { if (armed) layer.outside(); } }),
      createElement("section", { ...ui.at(undefined, { page: page.value, short }), key: "frame", ref: frame, style, onPointerDownCapture: () => layer.use(), onFocusInCapture: () => layer.use() },
        createElement("div", { ...ui.at("inside"), ref: inside },
          createElement("header", { ...ui.at("head", { leads }), ref: head, onDblClick: (event: MouseEvent) => { if (isFree(event)) grow(); } },
            leads && createElement("div", ui.at("path"), back && h(Button, { icon: "arrow-left", label: fill(ui.words("back"), { title: back.title }), onPress: back.onPress }), path),
            createElement("h2", { ...ui.at("title"), id: ui.id("title"), ref: heading, tabIndex: -1 }, drawn ?? createElement("span", ui.at("words"), ui.say(title))),
            tools.length > 0 && createElement("div", ui.at("tools"), createElement(Toolbar, { label: ui.words("tools"), actions: tools, edge: page.value ? "start" : "end" })),
            createElement("div", { ...ui.at("controls"), ref: controls },
              !page.value && createElement("div", { ...ui.at("move"), onKeyDown: byKey }, h(UnfoldingAction, { icon: "move", label: ui.words("move"), toward: "start", onPress: explain })),
              h(UnfoldingAction, { icon: "x", label: ui.words("close"), toward: "start", onPress: () => layer.close("closed") }))),
          news.map(one => {
            const said = ui.id(`said-${one.key.replace(/\s/g, "-")}`), { quotes = [] } = one;
            return createElement("div", { ...ui.at("news", { tone: one.tone }), key: one.key, ref: one === first ? answer : undefined, role: one.tone ? "alert" : "status" },
              createElement("p", { ...ui.at("said"), id: said }, ui.say(one.text)),
              quotes.map(({ by, text }, index) => createElement("div", { ...ui.at("version"), key: index, id: `${said}-${index}` }, by && createElement("p", ui.at("by"), ui.say(by)), createElement("blockquote", ui.at("quote"), ui.say(text)))),
              one.actions && createElement("div", { ...ui.at("choice"), role: "group", "aria-labelledby": said, "aria-describedby": quotes.map((_, index) => `${said}-${index}`).join(" ") || undefined }, one.actions));
          }),
          createElement("div", { ...ui.at("pages"), ref: matters }, pages.map(({ key, body, aside }, index) => createElement("div", { ...ui.at("body", { beside: Boolean(aside) }), key, inert: index < pages.length - 1 },
            createElement("div", ui.at("text"), body),
            aside && createElement("aside", ui.at("aside"), aside))))),
        actions && createElement("footer", { ...ui.at("foot"), ref: foot }, actions),
        !page.value && edges.map(({ edge, ref }) => createElement("i", { ...ui.at("edge", { edge }), key: edge, ref }))),
    ];
  };
});
