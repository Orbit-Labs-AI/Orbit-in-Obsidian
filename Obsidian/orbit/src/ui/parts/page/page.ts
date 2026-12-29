import { createElement, createRef } from "preact";
import { component, type Child, type State } from "../../component.ts";
import { hint } from "../../hint.ts";
import { roomOf, watchRoom } from "../../layers.ts";
import type { End, Win } from "../../life.ts";
import type { From } from "../../press.ts";
import { s } from "../../schema.ts";
import { AlertBar } from "../alert-bar/alert-bar.ts";
import { asWritten, fill, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { PlainField } from "../plain-field/plain-field.ts";
import { popover } from "../popover/popover.ts";

export type Find = { readonly label: Words; readonly value: State<string> };
/** What stands in a line of its own and goes into one button when it needs more than that. */
export type Gathers = { readonly label: Words; readonly icon: string; readonly draw: () => Child };

/** The narrower the head, the more is folded: nothing, the words of the tools, the search, the words of the main button. */
const FOLDS = [0, 1, 2, 3];

const visibleBar = (win: Win, bar: Element) => {
  let cs: CSSStyleDeclaration | null = null;
  try { cs = win.getComputedStyle(bar); } catch { cs = null; }
  return !cs || (cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity) !== 0);
};

/** Goes to the search of the page around this element, also when it is folded into its icon. */
export function find(within: Element) {
  const at = within.querySelector(".orbit-page-find"), field = at?.querySelector("input");
  if (field?.getClientRects().length) field.focus(); else at?.querySelector<HTMLElement>(".orbit-page-seek > button")?.click();
}

export const Page = component({
  id: "page",
  name: ["页面", "Page"],
  purpose: ["视图的框架：标题、一句说明、右侧的工具和下方的控件；标题行放不下时先收起工具的文字，再收起搜索，名称最后才截短。正文占满余下的高度并独自滚动，最后一行在状态栏之上。", "The frame of a view: a heading, a sentence that says what is shown, tools at the right and controls below. Without room the words of the tools fold first, then the search, and the name is cut last. What stands under them takes the rest of the height and is the only thing that scrolls; the last line stands above the status bar."],
  props: {
    title: s.words(),
    back: s.optional(s.own<{ readonly label: Words; readonly onPress: () => void }>()),
    heading: s.optional(s.slot()),
    beside: s.optional(s.words()),
    says: s.optional(s.slot()),
    tools: s.optional(s.slot()),
    /** The search of the page: a field, or an icon that opens over the whole line. */
    find: s.optional(s.own<Find>()),
    controls: s.optional(s.own<readonly unknown[]>()),
    gathers: s.optional(s.own<Gathers>()),
    margin: s.optional(s.slot()),
    foot: s.optional(s.slot()),
    children: s.optional(s.slot()),
  },
  words: { close: ["关闭搜索", "Close the search"], seek: ["{label}，现在是“{typed}”", "{label}, now “{typed}”"] },
  role: "region",
  keys: [{ press: "Escape", does: ["在搜索框里：先清空，再回到原来的地方", "In the search: empties it, then goes back to where one was"] }],
  states: {
    rest: ["标题、工具、控件和正文", "Heading, tools, controls and what is shown"], margin: ["旁边还有一栏", "With a margin beside it"], long: ["正文很长，只有它滚动", "Long, and only that scrolls"], narrow: ["窄处：工具只留图标，再窄就到标题下面；旁边一栏在正文之后", "In a narrow place the tools keep their icons only, then go below the heading; the margin follows below"], finding: ["窄处的搜索铺满一行", "The search over the whole line of a narrow place"],
  },
}, ui => {
  const root = createRef<HTMLElement>(), top = createRef<HTMLElement>(), title = createRef<HTMLHeadingElement>();
  const part = (name: string) => top.current!.querySelector<HTMLElement>(`:scope > .orbit-page-${name}`);
  let measured = "", watched = false, from: HTMLElement | null = null;
  let queuedBottom: End | null = null;
  let barSizes: ReturnType<typeof ui.life.sizes> | null = null;
  let barChanges: ReturnType<typeof ui.life.changes> | null = null;
  let seenBars = new Set<Element>();

  const watchBars = (bars: readonly Element[]) => {
    if (!barSizes || !barChanges) return;
    const next = new Set(bars);
    for (const bar of seenBars) if (!next.has(bar)) barSizes.delete(bar);
    for (const bar of next) if (!seenBars.has(bar)) barSizes.add(bar);
    seenBars = next;
    barChanges.watch(bars);
  };

  const reserveBottom = () => {
    const page = root.current;
    if (!page || !page.isConnected) return;
    const win = ui.ground.win.peek();
    const bars = ui.host.front(win).bars;
    watchBars(bars);
    const box = page.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;
    const edge = Math.min(box.bottom, win.innerHeight);
    if (edge <= box.top) return;
    let ceiling = edge;
    const room = roomOf(win), roomBottom = room.top + room.height;
    if (roomBottom > box.top && roomBottom < ceiling) ceiling = roomBottom;
    for (const bar of bars) {
      if (!visibleBar(win, bar)) continue;
      const r = bar.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.right <= box.left || r.left >= box.right) continue;
      if (r.top <= box.top || r.top >= edge || r.bottom <= box.top) continue;
      if (r.top < ceiling) ceiling = r.top;
    }
    const next = `${Math.max(0, Math.ceil(edge - ceiling))}px`;
    if (page.style.getPropertyValue("--orbit-page-bottom") !== next) {
      page.style.setProperty("--orbit-page-bottom", next);
    }
  };

  const scheduleBottom = () => {
    queuedBottom ??= ui.life.frame(() => { queuedBottom = null; reserveBottom(); });
  };

  ui.life.effect(() => {
    const win = ui.ground.win.value;
    const turn = ui.life.child();
    barSizes = turn.sizes(scheduleBottom);
    if (root.current) barSizes.add(root.current);
    barChanges = turn.changes(scheduleBottom);
    seenBars = new Set();
    watchRoom(win, turn, scheduleBottom);
    for (const type of ["transitionend", "animationend"] as const) {
      turn.on(win as EventTarget, type, scheduleBottom, { capture: true, passive: true });
    }
    const container = win.document.querySelector(".app-container");
    if (container) turn.observe(container, { childList: true }, scheduleBottom);
    return () => {
      queuedBottom?.();
      queuedBottom = null;
      barSizes = null;
      barChanges = null;
      seenBars = new Set();
      turn.end();
    };
  });

  const cut = () => { const words = title.current!.querySelector<HTMLElement>(".orbit-button-words") ?? title.current!; return words.scrollWidth > words.clientWidth + 1; };
  const over = (at: HTMLElement) => {
    const edge = at.getBoundingClientRect().right - parseFloat(ui.ground.win.peek().getComputedStyle(at).paddingInlineEnd);
    return ["find", "tools"].some(name => { const one = part(name); return one !== null && (one.scrollWidth > one.clientWidth + 1 || one.getBoundingClientRect().right > edge + 1); });
  };
  const folded = () => Number(top.current!.dataset.fold) >= 2;
  /**
   * The attributes are written here and nowhere else: each step is tried on the page and the first one that fits stays, all before the next picture.
   * While somebody is in the search, nothing moves at the same width; at another one the field he types in stays on the page at every step, in its place or over the whole line.
   */
  const fold = () => {
    const at = top.current;
    if (!at || !at.clientWidth) return;
    const search = part("find"), here = at.ownerDocument.activeElement, within = search !== null && here !== null && search.contains(here), typing = within && !here.closest(".orbit-page-seek");
    const words = ["head", "tools", "controls", "gathered"].map(name => part(name)?.textContent).join("\n"), now = `${at.clientWidth} ${ui.ground.win.peek().getComputedStyle(title.current!).font} ${words}`;
    if (now === measured || within && now.split(" ", 1)[0] === measured.split(" ", 1)[0]) return;
    measured = now;
    at.toggleAttribute("data-typing", typing);
    delete at.dataset.finding;
    place: for (const below of [false, true]) for (const step of FOLDS) {
      at.toggleAttribute("data-below", below);
      at.dataset.fold = String(step);
      if (!over(at) && (below || !cut())) break place;
    }
    at.toggleAttribute("data-finding", typing && folded());
    delete at.dataset.typing;
    if (within && !here.getClientRects().length) search.querySelector("input")!.focus();
    if (!ui.props.peek().heading && cut()) title.current!.tabIndex = 0; else title.current!.removeAttribute("tabindex");
    const gathers = part("gathers");
    if (!gathers) return;
    delete at.dataset.gathered;
    const all = [...gathers.children] as HTMLElement[], first = all[0], last = all.at(-1);
    at.toggleAttribute("data-gathered", first !== undefined && last!.offsetTop > first.offsetTop + first.offsetHeight / 2);
  };
  const seek = (open: boolean) => {
    const at = top.current!, field = part("find")!;
    at.toggleAttribute("data-finding", open);
    if (open) return field.querySelector("input")!.focus();
    const back = from?.isConnected ? from : folded() ? field.querySelector<HTMLElement>(".orbit-page-seek > button") : null;
    from = null;
    back?.focus();
  };
  const came = (event: FocusEvent) => { const before = event.relatedTarget as HTMLElement | null; if (before && !part("find")!.contains(before)) from = before; };
  const byKey = (event: KeyboardEvent) => {
    const { find } = ui.props.peek();
    if (event.key !== "Escape" || event.isComposing || !find) return;
    event.preventDefault();
    event.stopPropagation();
    if (find.value.peek()) find.value.value = ""; else seek(false);
  };
  /** Another window in front takes the focus away too, but the field stays the one to type in when somebody comes back. */
  const left = (event: FocusEvent) => {
    const at = top.current, search = at && part("find");
    if (!search || [event.relatedTarget, at.ownerDocument.activeElement].some(one => search.contains(one as Node | null))) return;
    delete at.dataset.finding;
    fold();
  };

  ui.drawn(() => {
    fold();
    if (root.current && barSizes) barSizes.add(root.current);
    reserveBottom();
    if (watched || !top.current || !title.current) return;
    watched = true;
    ui.life.size(top.current, fold);
    ui.life.on(top.current.ownerDocument.fonts as EventTarget, "loadingdone", () => { measured = ""; fold(); });
    hint(ui.ground, ui.life, title.current, { text: () => !ui.props.value.heading && cut() ? ui.say(ui.props.value.title) : null });
  });
  const gathered = (from: From) => popover({ title: ui.props.peek().gathers!.label, draw: () => ui.props.value.gathers?.draw() })(from);
  return ({ title: name, back, heading, beside, says, tools, find, controls = [], gathers, margin, foot, children }) => {
    const warning = ui.host.pageWarning?.value;
    return createElement("section", { ...ui.at(undefined, { margin: Boolean(margin) }), ref: root, "aria-labelledby": ui.id("title") },
    warning && createElement(AlertBar, { tone: "warn", text: warning.text, exits: warning.action ? [warning.action] : [] }),
    createElement("header", { ...ui.at("top"), ref: top },
      createElement("div", ui.at("head"),
        back && createElement(Button, { icon: "arrow-left", label: back.label, tone: "quiet", onPress: () => back.onPress() }),
        createElement("h2", { ...ui.at("title"), id: ui.id("title"), ref: title }, heading ?? ui.say(name)),
        beside && createElement("span", ui.at("beside"), ui.say(beside))),
      find && createElement("div", { ...ui.at("find"), onKeyDown: byKey, onFocusIn: came, onFocusOut: left },
        createElement("div", ui.at("seek", { on: Boolean(find.value.value) }), createElement(Button, { label: find.value.value ? fill(ui.words("seek"), { label: find.label, typed: asWritten(find.value.value) }) : find.label, icon: "search", onPress: () => seek(true) })),
        createElement("div", ui.at("field"), createElement(PlainField, { label: find.label, placeholder: find.label, value: find.value, place: "cell", icon: "search", kind: "words" })),
        createElement("div", ui.at("close"), createElement(Button, { label: ui.words("close"), icon: "x", onPress: () => { find.value.value = ""; seek(false); } }))),
      tools && createElement("div", ui.at("tools"), tools),
      says && createElement("div", ui.at("says"), says),
      (controls.some(Boolean) || gathers) && createElement("div", ui.at("controls"), controls.map((control, at) => Boolean(control) && createElement("div", { ...ui.at("control"), key: at }, control as never)),
        gathers && createElement("div", { ...ui.at("gathered"), key: "gathered" }, createElement(Button, { label: gathers.label, icon: gathers.icon, onPress: gathered }))),
      gathers && createElement("div", ui.at("gathers"), gathers.draw())),
    createElement("div", ui.at("body"),
      createElement("div", ui.at("main"), children),
      margin && createElement("aside", ui.at("margin"), margin)),
    foot && createElement("div", ui.at("foot"), foot));
  };
});
