import { createElement, createRef } from "preact";
import { component, state } from "../../component.ts";
import { hint } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { byKeys } from "../../press.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";

export type Step = {
  readonly id: string;
  readonly name: Words;
  readonly onOpen?: ((beside: boolean) => unknown) | undefined;
  /** Why it leads nowhere any more. */
  readonly missing?: Words | undefined;
};

export const Path = component({
  id: "path",
  name: ["路径", "Path"],
  purpose: ["一项内容属于哪里：从项目到直接上级，写成一行安静的文字。同属一处的几行只写一次；中间太长就收进“…”，按一下就地展开。", "Where something belongs, from the project down to what it is a part of, as one quiet line. Rows that belong together share one; a long middle waits behind “…” and opens in place."],
  props: {
    steps: s.own<readonly Step[]>(),
    /** How many of the inner steps stand beside the outermost one: 3 in a list, 1 on a card or in a narrow place. */
    most: s.preset(s.number({ min: 1 }), 3),
    /** On a card or below a name it keeps to one line, and each long step gives way a little. */
    line: s.preset(s.flag(), false),
  },
  words: { label: ["属于", "Belongs to"], more: ["显示中间的上级", "Show what lies between"] },
  role: "navigation",
  keys: [{ press: "Enter", does: ["打开这一级，或展开中间的上级", "Opens this step, or what lies between"] }],
  states: { rest: ["项目和两级上级", "A project and two steps below it"], folded: ["中间的上级收在“…”里", "The middle is behind “…”"], missing: ["有一级已经不在了", "One step is no longer there"], long: ["很长的名字换行", "Long names wrap"] },
}, ui => {
  const open = state(false), next = createRef<HTMLElement>(), told = new WeakSet<Element>();
  const why = (step: Step) => (element: HTMLElement | null) => { if (element && step.missing && !told.has(element)) { told.add(element); const { missing } = step; hint(ui.ground, ui.life, element, { text: () => ui.say(missing) }); } };
  /** Opens the middle; the focus goes to the first step that was hidden. */
  const show = () => { open.value = true; wanted = true; };
  let wanted = false;
  ui.drawn(() => { if (wanted && next.current) { wanted = false; (next.current.firstElementChild as HTMLElement).focus(); } });
  const draw = ({ onOpen, ...step }: Step) => createElement("span", {
    ...ui.at("step", { missing: Boolean(step.missing), leads: onOpen !== undefined && !step.missing }), ref: why(step), "aria-describedby": step.missing ? ui.id(`why-${step.id}`) : undefined, role: onOpen ? "link" : undefined, tabIndex: onOpen || step.missing ? 0 : undefined, "aria-disabled": step.missing ? true : undefined,
    onClick: (event: MouseEvent) => { if (!step.missing) onOpen?.(event.metaKey || event.ctrlKey); },
    onKeyDown: (event: KeyboardEvent) => { if (event.key === "Enter" && !event.isComposing && onOpen && !step.missing) { event.preventDefault(); onOpen(event.metaKey || event.ctrlKey); } },
  }, ui.say(step.name), step.missing && createElement("span", { class: "orbit", id: ui.id(`why-${step.id}`), hidden: true }, ui.say(step.missing)));
  return ({ steps, most, line }) => {
    const leads = steps.some(step => step.onOpen !== undefined), hidden = open.value ? 0 : Math.max(0, steps.length - 1 - most), rest = steps.slice(1 + hidden), [first] = steps;
    const item = (key: string, kid: unknown, last: boolean, first = false) => createElement("li", { ...ui.at("item"), key, ref: first ? next : undefined }, kid as null, !last && createElement(Icon, { name: "chevron-right" }));
    return first && createElement("nav", { ...ui.at(undefined, { line }), "aria-labelledby": ui.id("label") },
      createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say("label")),
      createElement("ol", ui.at("steps"),
        item(first.id, draw(first), steps.length === 1),
        hidden > 0 && item("\nmore", !leads ? createElement(Icon, { name: "ellipsis" }) : createElement("span", { ...ui.at("more"), role: "button", tabIndex: 0, "aria-expanded": false, onClick: show, onKeyDown: byKeys(show) }, createElement(Icon, { name: "ellipsis" }), createElement("span", { class: "orbit", "data-unseen": "" }, ui.say("more"))), false),
        rest.map((step, at) => item(step.id, draw(step), at === rest.length - 1, at === 0))));
  };
});
