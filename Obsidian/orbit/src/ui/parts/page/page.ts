import { createElement, createRef } from "preact";
import { component, type State } from "../../component.ts";
import { hint } from "../../hint.ts";
import { roomOf, watchRoom } from "../../layers.ts";
import type { End, Win } from "../../life.ts";
import type { From } from "../../press.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";
import { AlertBar } from "../alert-bar/alert-bar.ts";
import { Button } from "../button/button.ts";
import type { Line } from "../menu/lines.ts";
import { menu, type Lines } from "../menu/menu.ts";
import { PlainField } from "../plain-field/plain-field.ts";
import { Segmented, type Option } from "../segmented/segmented.ts";

export type Find = { readonly label: Words; readonly value: State<string> };
type Views = Find & { readonly options: readonly Option[] };
type Act = {
  readonly label: Words;
  readonly icon?: string;
  readonly tone?: "main" | "quiet" | "danger";
  readonly blocked?: Words;
  readonly onPress: (from: From) => unknown;
};
export type Narrowed = { readonly text: Words; readonly clear: Pick<Act, "label" | "onPress"> };

const visibleBar = (win: Win, bar: Element) => {
  let cs: CSSStyleDeclaration | null = null;
  try { cs = win.getComputedStyle(bar); } catch { cs = null; }
  return !cs || (cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity) !== 0);
};

const searches = new WeakMap<Element, () => void>();
export function find(within: Element) {
  const at = within.querySelector(".orbit-page-top");
  if (at) searches.get(at)?.();
}

export const Page = component({
  id: "page",
  name: ["页面", "Page"],
  purpose: ["标题里换去处。视图、更多和主操作同排，窄处在更多里换视图。搜索就在原地打开。", "Choose a place from the title. Views, More and the main action share its line. Views move into More when space runs out. Search opens in place."],
  props: {
    title: s.words(),
    /** A function gives the lines at the moment the menu opens, and they stay as they are until it closes: what one does with them is done to what one saw. */
    turns: s.optional(s.own<Lines>()),
    views: s.optional(s.own<Views>()),
    act: s.optional(s.own<Act>()),
    find: s.optional(s.own<Find>()),
    more: s.optional(s.own<Lines>()),
    narrowed: s.optional(s.own<Narrowed>()),
    news: s.optional(s.slot()),
    margin: s.optional(s.slot()),
    foot: s.optional(s.slot()),
    children: s.optional(s.slot()),
  },
  words: { more: ["更多", "More"], close: ["关闭搜索", "Close the search"] },
  role: "region",
  keys: [{ press: "/", does: ["打开搜索", "Open search"] }, { press: "Escape", does: ["在搜索框里：先清空，再回到原来的地方", "In search: first clears it, then returns focus"] }],
  states: {
    rest: ["标题、视图和主操作", "Title, views and main action"],
    narrowed: ["筛选条件和清除", "The filter and how to clear it"],
    long: ["正文很长，只有它滚动", "Long, and only the content scrolls"],
    narrow: ["窄处在更多里换视图", "In a narrow place, views are in More"],
    finding: ["搜索铺满一行", "Search over the whole line"],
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

  const cut = () => {
    const words = title.current!.querySelector<HTMLElement>(".orbit-button-words") ?? title.current!;
    return words.scrollWidth > words.clientWidth + 1;
  };
  const fold = () => {
    const at = top.current;
    if (!at || !at.clientWidth) return;
    const actions = part("actions")!, now = `${at.clientWidth} ${ui.ground.win.peek().getComputedStyle(at).font} ${at.textContent}`;
    if (measured === now) return;
    measured = now;
    const edge = at.getBoundingClientRect().right - parseFloat(ui.ground.win.peek().getComputedStyle(at).paddingInlineEnd);
    for (const step of [0, 1, 2, 3]) {
      at.dataset.fold = String(step);
      if (!cut() && actions.getBoundingClientRect().right <= edge + 1) break;
    }
    if (!title.current!.querySelector("button") && cut()) title.current!.tabIndex = 0;
    else title.current!.removeAttribute("tabindex");
  };
  const seek = () => {
    const at = top.current, input = at?.querySelector<HTMLInputElement>(".orbit-page-find input");
    if (!at || !input) return;
    const here = at.ownerDocument.activeElement as HTMLElement | null;
    if (!at.hasAttribute("data-finding")) from = here?.closest(".orbit-page") ? here : null;
    at.toggleAttribute("data-finding", true);
    input.focus();
  };
  const close = () => {
    const back = from?.isConnected ? from : part("actions")!.querySelector<HTMLElement>(".orbit-page-more > button");
    top.current!.removeAttribute("data-finding");
    from = null;
    back?.focus();
  };
  const byKey = (event: KeyboardEvent) => {
    const { find } = ui.props.peek();
    if (event.key !== "Escape" || event.isComposing || !find) return;
    event.preventDefault();
    event.stopPropagation();
    if (find.value.peek()) find.value.value = "";
    else close();
  };
  /** Without the search the page below moves up or down. While a press is on its way it stays, or the press would miss what it was meant for. */
  let pressing = false, over = false;
  const rest = () => { over = false; top.current?.removeAttribute("data-finding"); };
  const left = (event: FocusEvent) => {
    if (!event.relatedTarget || (event.currentTarget as HTMLElement).contains(event.relatedTarget as Node)) return;
    if (pressing) over = true; else rest();
  };
  ui.life.effect(() => {
    const win = ui.ground.win.value, turn = ui.life.child();
    turn.on(win, "pointerdown", () => { pressing = true; }, { capture: true });
    for (const type of ["pointerup", "pointercancel"] as const) turn.on(win, type, () => {
      pressing = false;
      if (over) ui.life.frame(() => { if (over && !part("find")?.contains(top.current!.ownerDocument.activeElement)) rest(); });
    }, { capture: true });
    return () => { turn.end(); };
  });
  ui.drawn(() => {
    fold();
    if (root.current && barSizes) barSizes.add(root.current);
    reserveBottom();
    if (!ui.props.peek().find) top.current?.removeAttribute("data-finding");
    if (watched || !top.current || !title.current) return;
    watched = true;
    searches.set(top.current, seek);
    ui.life.on(top.current.parentElement!, "keydown", event => {
      if (!ui.props.peek().find || event.key !== "/" || event.isComposing || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
      if ((event.target as Element).closest("input, textarea, [contenteditable='true']")) return;
      event.preventDefault();
      event.stopPropagation();
      seek();
    });
    ui.life.size(top.current, fold);
    ui.life.on(top.current.ownerDocument.fonts as EventTarget, "loadingdone", () => { measured = ""; fold(); });
    hint(ui.ground, ui.life, title.current, { text: () => !title.current?.querySelector("button") && cut() ? ui.say(ui.props.value.title) : null });
  });
  let seen: readonly Line[] = [];
  const offered = menu(() => {
    const { turns: given = [] } = ui.props.value, turns = typeof given === "function" ? seen : given, places = ui.ground.places?.value ?? [];
    return turns.length ? [...turns, ...places.map((one, order): Line => ({ ...one, order, section: "places" }))] : places;
  });
  const destinations = Object.assign((from: From) => {
    const { turns } = ui.props.peek();
    if (typeof turns === "function") seen = turns();
    return offered(from);
  }, offered);
  const choices = menu(() => {
    const { views, find, more = [] } = ui.props.value;
    const lines: Line[] = [];
    if (views && top.current?.dataset.fold !== "0") {
      views.options.forEach(({ id, label, icon, blocked, note }, index) => lines.push({
        id: `page.view.${id}`, label, icon: views.value.value === id ? "check" : icon, blocked, note, section: "open", order: index - views.options.length - 1,
        onPress: () => { views.value.value = id; },
      }));
    }
    if (find) lines.push({ id: "page.find", label: find.label, icon: "search", section: "open", order: -1, keys: "/", onPress: seek });
    return [...lines, ...(typeof more === "function" ? more() : more)];
  });
  return ({ title: name, turns, views, act, find, more, narrowed, news, margin, foot, children }) => {
    const warning = ui.host.pageWarning?.value, places = ui.ground.places?.value, offered = typeof more === "function" || Boolean(more?.length);
    return createElement("section", { ...ui.at(undefined, { margin: Boolean(margin) }), ref: root, "aria-labelledby": ui.id("title") },
      warning && createElement(AlertBar, { tone: "warn", text: warning.text, exits: warning.action ? [warning.action] : [] }),
      createElement("header", { ...ui.at("top"), ref: top },
        createElement("h2", { ...ui.at("title"), id: ui.id("title"), ref: title },
          typeof turns === "function" || turns?.length || places?.length ? createElement(Button, { label: name, icon: "chevron-down", onPress: destinations }) : ui.say(name)),
        views && createElement("div", ui.at("views"), createElement(Segmented, views)),
        createElement("div", ui.at("actions"),
          Boolean(offered || find || views) && createElement("div", ui.at("more", { folded: !offered && !find }),
            createElement(Button, { label: ui.words("more"), icon: "ellipsis", onPress: choices })),
          act && createElement(Button, act)),
        find && createElement("div", { ...ui.at("find"), onKeyDown: byKey, onFocusOut: left },
          createElement("div", ui.at("field"), createElement(PlainField, { label: find.label, placeholder: find.label, value: find.value, place: "cell", icon: "search", kind: "words" })),
          createElement(Button, { label: ui.words("close"), icon: "x", onPress: close })),
        narrowed && createElement("div", ui.at("narrowed"), createElement("span", ui.at("sentence"), ui.say(narrowed.text)), createElement(Button, { ...narrowed.clear, icon: "x" })),
        news && createElement("div", ui.at("news"), news)),
      createElement("div", ui.at("body"), createElement("div", ui.at("main"), children),
        margin && createElement("aside", ui.at("margin"), margin)),
      foot && createElement("div", ui.at("foot"), foot));
  };
});
