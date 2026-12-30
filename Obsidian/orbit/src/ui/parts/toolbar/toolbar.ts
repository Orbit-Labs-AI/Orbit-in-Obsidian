import { createElement, createRef } from "preact";
import { component, state } from "../../component.ts";
import type { From } from "../../press.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";
import { menu } from "../menu/menu.ts";
import { freeBeside } from "../unfolding-action/free.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export type ToolbarAction = {
  readonly id: string;
  readonly icon: string;
  readonly label: Words;
  /** What it does. With `menu(…)` or `popover(…)` it opens one. */
  readonly onPress: (from: From) => unknown;
  readonly tone?: "quiet" | "here" | "danger" | undefined;
  readonly pressed?: boolean | undefined;
  readonly blocked?: Words | undefined;
};

/** Signs without words are few enough to tell apart; the others stand in More with theirs. */
const FINGER_SIGNS = 3;
const MORE = "more";
/** The free end of an action behind its words, as in unfolding-action.css. */
const AFTER_WORDS_PX = 10;

/** How many actions fit beside the place for the words. All of them, or fewer and the one that opens the rest. One alone never goes behind a sign that takes as much room as its own. */
export function fitting(widths: readonly number[], words: readonly number[], more: number, moreWords: number, room: number): number {
  const need = (count: number) => widths.slice(0, count).reduce((sum, width) => sum + width, 0) + Math.max(0, ...words.slice(0, count));
  if (widths.length === 1 || need(widths.length) <= room) return widths.length;
  let count = widths.length - 1;
  while (count > 0 && Math.max(need(count) + more, widths.slice(0, count).reduce((sum, width) => sum + width, 0) + more + moreWords) > room) count -= 1;
  return count;
}

export const Toolbar = component({
  id: "toolbar",
  name: ["工具栏", "Toolbar"],
  purpose: ["一组操作排成一行或一列，替它们的文字留好地方；放不下的收进“更多”，最重要的写在最前面。", "Actions in a row or a column that keeps the place for their words. What does not fit goes into More, so the most important comes first."],
  props: {
    /** What the actions are about; read aloud, not shown. */
    label: s.words(),
    actions: s.own<readonly ToolbarAction[]>(),
    along: s.preset(s.choice("row", "column"), "row"),
    /** The edge at which the icons stand; the words unfold away from it. */
    edge: s.preset(s.choice("end", "start"), "end"),
    /** In a column: whether the words always stand there. */
    words: s.preset(s.choice("unfold", "shown"), "unfold"),
  },
  words: { more: ["更多", "More"] },
  role: "toolbar",
  keys: [
    { press: "ArrowRight", does: ["到下一个", "Goes to the next"] }, { press: "ArrowLeft", does: ["到上一个", "Goes to the one before"] },
    { press: "Home", does: ["到第一个", "Goes to the first"] }, { press: "End", does: ["到最后一个", "Goes to the last"] },
  ],
  states: {
    rest: ["平时", "At rest"],
    folded: ["放不下的收进“更多”", "What does not fit is in More"],
    column: ["一列，靠近时一起展开", "A column whose words unfold together"],
    shown: ["一列，文字一直可见", "A column with its words"],
  },
}, ui => {
  const bar = createRef<HTMLElement>(), group = createRef<HTMLElement>(), stop = state(0), fits = state(Infinity), tight = state(false), alone = state(false), together = state(true);
  const buttons = () => [...group.current?.querySelectorAll<HTMLButtonElement>("button") ?? []];
  const wordsOf = (button: HTMLElement) => button.querySelector<HTMLElement>(".orbit-unfolding-action-words")!;
  const measure = () => {
    if (!bar.current || ui.props.peek().along === "column") return;
    const all = buttons(), wide = (button: HTMLElement) => button.offsetWidth;
    const win = bar.current.ownerDocument.defaultView!, said = (button: HTMLElement) => { const words = wordsOf(button); return win.getComputedStyle(words).position === "absolute" ? words.offsetWidth : 0; };
    const more = all.pop()!, room = bar.current.clientWidth, fit = fitting(all.map(wide), all.map(said), wide(more), said(more), room);
    const count = all.length > FINGER_SIGNS + 1 && win.matchMedia?.("(hover: none)").matches ? Math.min(fit, FINGER_SIGNS) : fit;
    fits.value = count;
    alone.value = all.length === 1 && wide(all[0]!) + said(all[0]!) > room;
    tight.value = all.slice(0, count).reduce((sum, button) => sum + wide(button), wide(more) + said(more)) > room;
  };
  const look = () => {
    const { along, edge, words } = ui.props.peek();
    if (along === "column" && words === "unfold" && bar.current && group.current) together.value = freeBeside(bar.current, Math.max(0, ...buttons().map(button => wordsOf(button).offsetWidth)) + AFTER_WORDS_PX, edge === "end" ? "start" : "end");
  };
  let watched = false;
  ui.drawn(() => {
    measure();
    look();
    if (watched || !bar.current) return;
    watched = true;
    const sizes = ui.life.sizes(measure);
    sizes.add(bar.current);
    if (group.current) sizes.add(group.current);
  });
  const rest = menu(() => ui.props.value.actions.slice(fits.value).map(({ tone, pressed, ...action }) => ({ ...action, checked: pressed, section: tone === "danger" ? "danger" : "other" })));
  const byKey = (event: KeyboardEvent) => {
    const column = ui.props.peek().along === "column", all = buttons().filter(button => button.dataset.words !== "folded"), at = all.indexOf(event.target as HTMLButtonElement);
    const to = { [column ? "ArrowDown" : "ArrowRight"]: at + 1, [column ? "ArrowUp" : "ArrowLeft"]: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    all[(to + all.length) % all.length]!.focus();
  };
  const come = (event: FocusEvent) => { const at = buttons().indexOf((event.target as Element).closest("button")!); if (at >= 0) stop.value = at; };
  return ({ label, actions, along, edge, words }) => {
    const column = along === "column", count = column ? actions.length : Math.min(fits.value, actions.length), folds = count < actions.length, toward = edge === "end" ? "start" as const : "end" as const;
    const last = folds ? actions.length : count - 1, current = stop.value > last || stop.value >= count && stop.value < actions.length ? 0 : stop.value;
    return createElement("div", { ...ui.at(undefined, { along, edge, words, together: together.value }), ref: bar, role: "toolbar", "aria-labelledby": ui.id("label"), "aria-orientation": column ? "vertical" : undefined, onKeyDown: byKey, onFocusIn: come, onPointerEnter: look, onFocusInCapture: look },
      createElement("span", { id: ui.id("label"), hidden: true, class: "orbit" }, ui.say(label)),
      createElement("div", { ...ui.at("group"), ref: group },
        actions.map(({ id, ...action }, index) => createElement(UnfoldingAction, {
          key: id, ...action, action: id, toward, stop: index === (count === 0 ? -1 : current),
          words: column ? words === "unfold" && !together.value ? "slip" : "column" : index >= count ? "folded" : alone.value ? "unfold" : "row",
        })),
        !column && createElement(UnfoldingAction, { key: MORE, icon: "ellipsis", label: ui.words("more"), action: MORE, toward, stop: count === 0 || current === actions.length, words: !folds ? "folded" : tight.value ? "unfold" : "row", onPress: rest })));
  };
});
