import { createElement, createRef } from "preact";
import { component, state } from "../../component.ts";
import { hint } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";
import type { Line } from "../menu/lines.ts";
import { menu } from "../menu/menu.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import { fits, standing, type Standing, type Widths } from "./room.ts";

export type Place = {
  readonly id: string;
  readonly icon: string;
  readonly name: Words;
  /** How many wait for this person. Null: it counts, but nothing waits or nobody knows; the room for the number is kept. */
  readonly count?: number | null | undefined;
  readonly onOpen: (event: Event | undefined) => unknown;
};
const MOST = 99, STOP = "button:not([tabindex='-1'])";

export const Places = component({
  id: "places",
  name: ["位置", "Places"],
  purpose: ["每个页面上方的一行，写出 Orbit 里能去的地方，当前所在的加粗；放不下的收进“更多”，右端的在笔记旁边打开。", "One line above each page that names where one can go in Orbit, the present place in bold. What has no room goes into More; what stands at the end opens beside the notes."],
  props: {
    pages: s.own<readonly Place[]>(),
    beside: s.own<readonly Place[]>(),
    /** The page below. It may be none of the pages, such as one that is switched off. */
    here: s.own<string>(),
    /** What can be seen beside the notes now. */
    open: s.own<ReadonlySet<string>>(),
    /** Stands in More below the places without room, such as the settings. */
    more: s.own<readonly Line[]>(),
  },
  words: { label: ["Orbit 的各处", "Places in Orbit"], places: ["各处", "Places"], more: ["更多", "More"], waiting: ["{count} 项等你处理", "{count} waiting for you"] },
  role: "navigation",
  keys: [
    { press: "ArrowRight", does: ["到下一处", "Goes to the next"] }, { press: "ArrowLeft", does: ["到上一处", "Goes to the one before"] },
    { press: "Home", does: ["到第一处", "Goes to the first"] }, { press: "End", does: ["到最后一处", "Goes to the last"] }, { press: "Enter", does: ["打开", "Opens it"] },
  ],
  states: {
    rest: ["都放得下", "All have room"], icons: ["右端的只留图标", "What stands at the end keeps only its icon"], folded: ["放不下的收进“更多”", "The rest is in More"],
    menu: ["很窄：全部收进当前地方名下的菜单", "Very narrow: one menu under the name of the present place"], elsewhere: ["当前页面不是其中之一", "The present page is none of them"],
  },
}, ui => {
  const nav = createRef<HTMLElement>(), row = createRef<HTMLElement>(), ruler = createRef<HTMLElement>(), stands = state<Standing | null>(null), stop = state("");
  let over = false, had = false, watched = false;
  const active = () => nav.current?.contains(nav.current.ownerDocument.activeElement) ?? false;
  const widthsOf = (): Widths => {
    const { pages, here, more } = ui.props.peek(), all = [...ruler.current!.children].map(one => Math.ceil(one.getBoundingClientRect().width));
    const [words, icons, last] = all.splice(pages.length) as [number, number, number];
    return { pages: all, beside: { words, icons }, more: last, here: pages.findIndex(({ id }) => id === here), always: more.length > 0, room: row.current!.clientWidth };
  };
  /** While somebody is in the line it only gives way: what has room again comes back when he has left. */
  const measure = (busy = over || active()) => {
    if (!row.current?.clientWidth) return;
    const widths = widthsOf(), now = stands.peek(), next = standing(widths);
    if (busy && now && now !== "menu" && now.pages.length <= widths.pages.length && now.more >= widths.always && (widths.here < 0 || now.pages.includes(widths.here)) && now.pages.every(at => at < widths.pages.length) && fits(widths, now)) return;
    if (JSON.stringify(next) !== JSON.stringify(now)) stands.value = next;
  };
  ui.drawn(() => {
    measure();
    if (had && !active()) for (const to of [".orbit-unfolding-action", STOP]) if (!active()) nav.current!.querySelector<HTMLElement>(to)?.focus({ preventScroll: true });
    if (watched || !nav.current) return;
    watched = true;
    const sizes = ui.life.sizes(() => measure());
    for (const one of [row, ruler]) sizes.add(one.current!);
    hint(ui.ground, ui.life, nav.current, { at: target => target.closest<HTMLElement>(".orbit-places-beside[data-bare]"), text: part => part.querySelector(".orbit-places-name")!.textContent });
  });
  const lineOf = ({ id, icon, name, onOpen }: Place, order: number): Line => ({ id: `places.${id}`, icon, label: name, section: "open", order, onPress: ({ event }) => onOpen(event) });
  const rest = menu(() => {
    const { pages, beside, here, more } = ui.props.value, now = stands.value;
    return [...pages.filter(({ id }, at) => now === "menu" ? id !== here : !now?.pages.includes(at)), ...now === "menu" ? beside : []].map(lineOf).concat(more);
  });
  const byKey = (event: KeyboardEvent) => {
    const all = [...nav.current!.querySelectorAll<HTMLElement>("button")], at = all.indexOf((event.target as HTMLElement).closest("button")!);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    all[(to + all.length) % all.length]!.focus();
  };
  const inside = ({ icon, name, count }: Place, part: "page" | "beside", bare: boolean, wide: boolean) => [
    part === "beside" && createElement(Icon, { name: icon }),
    !(bare && wide) && createElement("span", { ...ui.at("name"), "data-said": ui.say(name), "data-unseen": bare ? "" : undefined }, ui.say(name)),
    (count || wide && count !== undefined) && createElement("span", { ...ui.at("count"), "aria-hidden": "true" }, wide || count! > MOST ? `${MOST}+` : count),
    count && !wide ? createElement("span", { class: "orbit", "data-unseen": "" }, " ", ui.say(fill(ui.words("waiting"), { count }))) : null,
  ];
  const button = (place: Place, part: "page" | "beside", now: boolean, stops: boolean, bare = false) => {
    const { id, onOpen } = place;
    return createElement("button", {
      ...ui.at(part, { now, bare }), key: id, type: "button", "data-place": id, tabIndex: stops ? 0 : -1,
      "aria-current": part === "page" && now ? "page" : undefined, "aria-pressed": part === "beside" ? now : undefined,
      onClick: onOpen, onAuxClick: (event: MouseEvent) => { if (event.button === 1) onOpen(event); },
    }, inside(place, part, bare, false));
  };
  return ({ pages, beside, here, open, more }) => {
    had = active();
    const now = stands.value ?? { pages: pages.map((_, at) => at), beside: "words", more: more.length > 0 }, one = now === "menu", present = pages.find(({ id }) => id === here);
    const shown = one ? [] : now.pages.flatMap(at => pages[at] ?? []), all = [...shown, ...one ? [] : beside].map(({ id }) => id);
    const current = [stop.value, here, all[0]].find(id => id !== undefined && all.includes(id)) ?? "", last = one || now.more;
    const at = stop.value === "more" && last || !current ? "more" : current, bare = !one && now.beside === "icons";
    const ruled = (place: Place, part: "page" | "beside", bare = false) => createElement("span", { ...ui.at(part, { bare }), key: place.id }, inside(place, part, bare, true));
    return createElement("nav", {
      ...ui.at(), ref: nav, "aria-labelledby": ui.id("label"), "aria-hidden": pages.length + beside.length === 0 || undefined, onKeyDown: byKey,
      onPointerEnter: () => { over = true; }, onPointerLeave: () => { over = false; measure(); },
      onFocusIn: ({ target }: FocusEvent) => { stop.value = (target as Element).closest<HTMLElement>("[data-place]")?.dataset.place ?? "more"; },
      onFocusOut: ({ relatedTarget }: FocusEvent) => { if (!nav.current!.contains(relatedTarget as Node | null)) measure(over); },
    },
    createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say("label")),
    createElement("div", { ...ui.at("hidden"), "aria-hidden": "true", inert: true }, createElement("div", { ...ui.at("ruler"), ref: ruler },
      pages.map(page => ruled(page, "page")),
      [false, true].map(bare => createElement("span", { ...ui.at("side"), key: String(bare) }, beside.map(place => ruled(place, "beside", bare)))),
      createElement("span", { ...ui.at("ellipsis"), key: "more" }))),
    createElement("div", { ...ui.at("row"), ref: row },
      shown.map(page => button(page, "page", page.id === here, at === page.id)),
      last && createElement(UnfoldingAction, { key: one ? "menu" : "more", icon: one ? "chevron-down" : "ellipsis", label: one ? present?.name ?? ui.words("places") : ui.words("more"), words: one ? "shown" : "icon", stop: at === "more", onPress: rest }),
      !one && beside.length > 0 && createElement("div", ui.at("side"), beside.map(place => button(place, "beside", open.has(place.id), at === place.id, bare)))));
  };
});
