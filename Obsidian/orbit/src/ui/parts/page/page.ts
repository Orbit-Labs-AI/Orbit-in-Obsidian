import { createElement, createRef, type RefObject } from "preact";
import { component, state, type State } from "../../component.ts";
import type { GuideHelp } from "../../guide-help.ts";
import { hint } from "../../hint.ts";
import { roomOf, watchRoom } from "../../layers.ts";
import type { End, Win } from "../../life.ts";
import type { From, Opens } from "../../press.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";
import { AlertBar } from "../alert-bar/alert-bar.ts";
import { Button } from "../button/button.ts";
import { FilterChip } from "../filter-chip/filter-chip.ts";
import { choiceMenu, MAX_MENU_CHOICES } from "../menu/choices.ts";
import type { Line } from "../menu/lines.ts";
import { menu, type Lines } from "../menu/menu.ts";
import { SurfacePlace, type SurfacePlaceInfo } from "../../surface-place.ts";
import { Segmented, type Option } from "../segmented/segmented.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import { findKeys, findParts, findSeek } from "./find.ts";
import { GUIDE_WORD, guideSign } from "./guide.ts";

type Selection = { readonly label: Words; readonly value: State<string> };
export type Find = Selection & { readonly stays?: boolean };
type Views = Selection & { readonly options: readonly Option[] };
type Act = {
  readonly label: Words;
  readonly icon?: string;
  readonly tone?: "main" | "quiet" | "danger";
  readonly blocked?: Words;
  readonly onPress: (from: From) => unknown;
};
/** What stands in the line above the content: a sign that says its name to whoever comes near. `section` and `order` say where it goes in More when even that is too much. */
export type Tool = Pick<Act, "label" | "onPress"> & { readonly id: string; readonly icon: string; readonly blocked?: Words | undefined; readonly count?: number | undefined; readonly note?: Words | undefined; readonly keys?: string | undefined };

const visibleBar = (win: Win, bar: Element) => {
  let cs: CSSStyleDeclaration | null = null;
  try { cs = win.getComputedStyle(bar); } catch { cs = null; }
  return !cs || (cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity) !== 0);
};

const FOLDS = { search: 1, tools: 2, act: 3, seek: 4 } as const;
/** And in the second one: the signs of the views, the counts that are not chosen, the words of the views, the views. */
const TURNS = { signs: 1, counts: 2, names: 3, views: 4 } as const;
class Searches {
  readonly #byTop = new WeakMap<Element, () => void>();

  keep(top: Element, seek: () => void) {
    this.#byTop.set(top, seek);
    return () => { this.#byTop.delete(top); };
  }

  open(within: Element): void {
    const at = within.querySelector(".orbit-page-top");
    if (at) this.#byTop.get(at)?.();
  }
}
const searches = new Searches();
export function find(within: Element) {
  searches.open(within);
}

export const Page = component({
  id: "page",
  name: ["页面", "Page"],
  purpose: ["内容上方最多两行，每行左右各一类：第一行左边是标题，右边是搜索、工具和主操作；第二行左边是视图，右边是带数量的筛选。工具平时只有图标，指针靠近、键盘聚焦或长按时说出名称。变窄时搜索改为铺满一行，再把工具移进“更多”。", "At most two lines stand above the content, each with one kind at its left and one at its right: the title, and search, tools and the main act; the views, and the counts that filter. Tools rest as icons and say their names to a pointer, the keyboard or a held finger. As space runs out, search opens over the whole line, then the tools move into More."],
  props: {
    title: s.words(),
    back: s.optional(s.own<{ readonly label: Words; readonly onPress: () => void }>()),
    /** A quiet word beside the title, such as the day of today. It is the first to go where there is no room. */
    beside: s.optional(s.words()),
    /** A function gives the lines at the moment the menu opens, and they stay as they are until it closes: what one does with them is done to what one saw. */
    turns: s.optional(s.own<Lines>()),
    views: s.optional(s.own<Views>()),
    act: s.optional(s.own<Act>()),
    /** Filters sit beside the views, or before the tools if there are no views and room remains. */
    counts: s.optional(s.slot()),
    /** What one needs here each day, such as the filter: it can be seen without opening anything. */
    tools: s.optional(s.own<readonly Tool[]>()),
    /** Columns and pictures take the whole pane; a list, a table and text keep to a width one can read. */
    wide: s.preset(s.flag(), false),
    find: s.optional(s.own<Find>()),
    more: s.optional(s.own<Lines>()),
    /** What one does with what is open, such as renaming or deleting it. These lines stand in More as they were when it opened: what one does is done to what one saw. */
    acts: s.optional(s.own<() => readonly Line[]>()),
    news: s.optional(s.slot()),
    /** A list beside the one thing that somebody opened from it. */
    margin: s.optional(s.slot()),
    foot: s.optional(s.slot()),
    children: s.optional(s.slot()),
  },
  words: { more: ["更多", "More"], close: ["关闭搜索", "Close the search"] },
  role: "region",
  keys: [{ press: "/", does: ["打开搜索", "Open search"] }, { press: "Escape", does: ["在搜索框里：先清空，再回到原来的地方", "In search: first clears it, then returns focus"] }],
  states: {
    rest: ["标题和工具一行，视图和数量一行", "Title and tools in one line, views and counts in one"],
    narrowed: ["按搜索的文字筛选", "Narrowed by what was searched"],
    long: ["正文很长，只有它滚动", "Long, and only the content scrolls"],
    narrow: ["窄处只留标题、搜索、更多和主操作", "In a narrow place title, search, More and the main act stay"],
    finding: ["搜索铺满一行", "Search over the whole line"],
    margin: ["旁边还有一栏", "With a second column beside it"],
  },
}, ui => {
  const root = createRef<HTMLElement>(), top = createRef<HTMLElement>(), bar = createRef<HTMLElement>(), second = createRef<HTMLElement>(), title = createRef<HTMLHeadingElement>();
  const step = () => Number(top.current?.dataset.fold ?? 0), turn = () => Number(top.current?.dataset.turn ?? 0);
  /** The tools of the page, and the place where something waits for the person. */
  const tools = (): readonly Tool[] => [...ui.props.value.tools ?? [], ...(ui.ground.places?.value ?? []).flatMap(({ id, label, icon, count, note, onPress }) => count === undefined ? [] : [{ id, label, icon: icon ?? "circle", count, note, onPress }])];
  /** A view without its word says its name to whoever points at it. */
  let pointed: Element | null = null;
  const named = new WeakSet<HTMLElement>();
  const namesOf = (views: HTMLElement | null) => {
    if (!views || named.has(views)) return;
    named.add(views);
    hint(ui.ground, ui.life, views, {
      at: target => (pointed = target.closest(".orbit-segmented-option")) as HTMLElement | null,
      soon: true,
      text: () => turn() === TURNS.names ? pointed?.querySelector(".orbit-segmented-name")?.textContent ?? null : null,
    });
  };
  let measured = "", measuredSize = "", watched = false, from: HTMLElement | null = null;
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
    const at = title.current!, words = at.querySelector<HTMLElement>(".orbit-button-words") ?? at;
    const range = at.ownerDocument.createRange();
    range.selectNodeContents(words);
    return range.getBoundingClientRect().width > words.getBoundingClientRect().width + 0.01;
  };
  const writing = (at: HTMLElement) => Boolean(at.querySelector(".orbit-page-find")?.contains(at.ownerDocument.activeElement));
  const narrow = (at: HTMLElement, line: RefObject<HTMLElement | null>, mark: "fold" | "turn", from: number, most: number, fits: () => boolean) => {
    /** A field in which somebody writes is never hidden, not even while this measures: it goes over the line instead. */
    const writes = mark === "fold" && writing(at);
    for (let next = from; next <= most; next += 1) {
      if (writes && next >= FOLDS.search) at.toggleAttribute("data-finding", true);
      at.dataset[mark] = String(next);
      if (!line.current || fits() && line.current.scrollWidth <= line.current.clientWidth + 1) break;
    }
  };
  const fold = () => {
    const at = top.current, line = bar.current;
    if (!at || !line?.clientWidth) return;
    /** A phone shows the title, the search, More and the main act on every page alike, and below them only what is chosen. */
    const phone = ui.host.hands.peek().form === "phone";
    const size = `${phone} ${line.clientWidth} ${ui.ground.win.peek().getComputedStyle(at).font}`;
    /** Counted as drawn: folding hides buttons without removing them, so a second call without a change returns here. */
    const now = `${size} ${line.querySelectorAll("button").length} ${line.textContent} ${second.current?.textContent}`;
    if (measured === now || writing(at) && measuredSize === size) return;
    measured = now;
    measuredSize = size;
    if (second.current?.parentElement === line) {
      at.dataset.turn = at.dataset.fold = "0";
      line.removeAttribute("data-below");
      line.toggleAttribute("data-below", phone || cut() || line.scrollWidth > line.clientWidth + 1);
    } else line.removeAttribute("data-below");
    narrow(at, bar, "fold", phone ? FOLDS.tools : 0, FOLDS.seek, () => !cut());
    narrow(at, second, "turn", phone ? TURNS.views : 0, TURNS.views, () => true);
    if (!title.current!.querySelector("button") && cut()) title.current!.tabIndex = 0;
    else title.current!.removeAttribute("tabindex");
  };
  const seek = () => {
    const at = top.current, input = at?.querySelector<HTMLInputElement>(".orbit-page-find input");
    if (!at || !input) return;
    const here = at.ownerDocument.activeElement as HTMLElement | null;
    if (here !== input) from = here?.closest(".orbit-page") ? here : null;
    if (step() >= FOLDS.search) at.toggleAttribute("data-finding", true);
    input.focus();
  };
  const close = () => {
    const at = top.current!, finding = at.hasAttribute("data-finding");
    at.removeAttribute("data-finding");
    const query = step() >= FOLDS.seek && (!from?.isConnected || title.current?.contains(from)) ? at.querySelector<HTMLElement>(".orbit-page-searched > button") : null;
    const back = query ?? (from?.isConnected ? from : at.querySelector<HTMLElement>(".orbit-page-seek > button"));
    from = null;
    if (back?.getClientRects().length || finding) back?.focus(); else (top.current!.ownerDocument.activeElement as HTMLElement | null)?.blur();
  };
  const byKey = (event: KeyboardEvent) => findKeys(ui.props.peek().find, close, event);
  const left = (event: FocusEvent) => {
    if (event.relatedTarget && !(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node)) top.current?.removeAttribute("data-finding");
  };
  ui.life.effect(() => { void ui.host.hands.value; fold(); });
  ui.life.effect(() => { void ui.host.css?.value; measured = ""; measuredSize = ""; fold(); });
  ui.drawn(() => {
    fold();
    if (root.current && barSizes) barSizes.add(root.current);
    reserveBottom();
    if (!ui.props.peek().find) top.current?.removeAttribute("data-finding");
    if (watched || !top.current || !title.current) return;
    watched = true;
    ui.life.own(searches.keep(top.current, seek));
    if (ui.props.peek().find?.stays) seek();
    ui.life.on(top.current.parentElement!, "keydown", event => {
      if (!ui.props.peek().find || event.key !== "/" || event.isComposing || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
      if ((event.target as Element).closest("input, textarea, [contenteditable='true']")) return;
      event.preventDefault();
      event.stopPropagation();
      seek();
    });
    ui.life.size(top.current, fold);
    ui.life.on(top.current.ownerDocument.fonts as EventTarget, "loadingdone", () => { measured = ""; measuredSize = ""; fold(); });
    hint(ui.ground, ui.life, title.current, { text: () => !title.current?.querySelector("button") && cut() ? ui.say(ui.props.value.title) : null });
  });
  let seen: readonly Line[] = [], guideHere: ReturnType<GuideHelp["find"]> = null;
  const destinationsList = (): readonly Line[] => {
    const { turns: given = [] } = ui.props.value, turns = typeof given === "function" ? seen : given, places = (ui.ground.places?.value ?? []).filter(({ count }) => count === undefined);
    return turns.length ? [...turns, ...places.filter(({ current, section }) => !current || section !== "open").map((one, order): Line => ({ ...one, order, section: "places" }))] : places;
  };
  const offered = menu(destinationsList), picking = state<Opens | null>(null);
  const destinations = Object.assign((from: From) => {
    const { turns, title } = ui.props.peek();
    seen = typeof turns === "function" ? turns() : turns ?? [];
    const show = seen.length > MAX_MENU_CHOICES ? choiceMenu(title, destinationsList(), line => line) : offered;
    const layer = show(from);
    if (layer && show !== offered) picking.value = show;
    layer?.life.own(() => { seen = []; picking.value = null; });
    return layer;
  }, offered);
  let acted: readonly Line[] = [];
  const choices = menu(() => {
    const { views, more = [] } = ui.props.value;
    const lines: Line[] = [];
    if (views && turn() >= TURNS.views) {
      views.options.forEach(({ id, label, icon, blocked, note }, index) => lines.push({
        id: `page.view.${id}`, label, icon, current: views.value.value === id, blocked, note, section: "open", order: index - views.options.length - 1,
        onPress: () => { views.value.value = id; },
      }));
    }
    const { find } = ui.props.value;
    if (find && step() >= FOLDS.seek) lines.push({ id: "page.find", label: find.label, icon: "search", keys: "/", section: "change", order: -40, onPress: seek });
    if (step() >= FOLDS.tools) lines.push(...tools().map(({ id, label, icon, note, keys, blocked, onPress }, order): Line => ({ id, label, icon, note, keys, blocked, section: "change", order: order - 20, onPress })));
    const guide = ui.host.guide, link = guideHere;
    if (guide && link && step() >= FOLDS.search && !root.current?.querySelector(".orbit-empty-state[data-guide-word]")) lines.push({ id: "page.guide", label: GUIDE_WORD, icon: "circle-help", section: "change", order: 40, onPress: from => guide.open({ page: link.page, section: link.section }, from.event) });
    return [...lines, ...acted, ...(typeof more === "function" ? more() : more)];
  });
  const others = Object.assign((from: From) => {
    acted = ui.props.peek().acts?.() ?? [];
    return choices(from);
  }, choices);
  return ({ title: name, back, beside, turns, views, counts, act, find, more, acts, wide, news, margin, foot, children }) => {
    const warning = ui.host.pageWarning?.value, places = ui.ground.places?.value, offered = typeof more === "function" || Boolean(more?.length || acts), all = tools(), searched = find?.value.value.trim();
    const alone = !views && Boolean(counts);
    const filters = (views || counts || searched) && createElement("div", { ...ui.at("second", { bare: !views && !counts }), ref: second },
        views && createElement("div", { ...ui.at("views"), ref: namesOf }, createElement(Segmented, views)),
        createElement("div", ui.at("counts"),
          searched && createElement("div", ui.at("searched"), createElement(FilterChip, { label: [searched, searched], onRemove: () => { find!.value.value = ""; } })), counts));
    return createElement("section", { ...ui.at(undefined, { wide, margin: Boolean(margin) }), ref: root, "aria-labelledby": ui.id("title") },
      warning && createElement(AlertBar, { tone: "warn", text: warning.text, exits: warning.action ? [warning.action] : [] }),
      createElement("header", { ...ui.at("top"), ref: top },
        createElement("div", { ...ui.at("bar"), ref: bar },
          back && createElement(UnfoldingAction, { icon: "arrow-left", label: back.label, onPress: () => back.onPress() }),
          createElement("h2", { ...ui.at("title"), id: ui.id("title"), ref: title },
          typeof turns === "function" || turns?.length || places?.length ? createElement(Button, { label: name, icon: "chevron-down", onPress: picking.value ?? destinations }) : ui.say(name),
          beside && createElement("span", ui.at("beside"), ui.say(beside))),
        alone && filters,
        createElement("div", ui.at("actions"),
          find && createElement("div", { ...ui.at("find", { stays: find.stays }), onKeyDown: byKey, onFocusOut: left }, findParts(find, close)),
          find && createElement("div", ui.at("seek"), findSeek(find.label, seek)),
          all.map(({ id, label, icon, count, blocked, onPress }) => createElement("div", { ...ui.at("tool", { counted: Boolean(count) }), key: id, "data-tool": id, ...count ? { style: { "--orbit-digits": String(count).length } } : {} },
            createElement(UnfoldingAction, { label, icon, toward: "start", blocked, onPress, action: id }), count ? createElement("span", ui.at("count"), count) : null)),
          createElement(SurfacePlace.Consumer, null, (surface: SurfacePlaceInfo | null) => {
            const guide = ui.host.guide, link = guide && surface?.kind === "view" ? guide.find(surface.features) : null;
            guideHere = link;
            return link ? createElement("div", { ...ui.at("guide") }, guideSign(guide, link)) : null;
          }),
          Boolean(offered || views || all.length) && createElement("div", ui.at("more", { folded: !offered }),
            createElement(UnfoldingAction, { label: ui.words("more"), icon: "ellipsis", words: "icon", onPress: others })),
          act && createElement(Button, { tone: "main", ...act }))),
        !alone && filters,
        news && createElement("div", ui.at("news"), news)),
      createElement("div", ui.at("body"), createElement("div", ui.at("main"), children), margin && createElement("aside", ui.at("margin"), margin)),
      foot && createElement("div", ui.at("foot"), foot));
  };
});
