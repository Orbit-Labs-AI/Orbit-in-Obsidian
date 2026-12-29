import { createElement, createRef } from "preact";
import { component, type Child } from "../../component.ts";
import { hint } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";

export type Option = {
  readonly id: string;
  readonly label: Words;
  readonly icon?: string | undefined;
  readonly count?: number | undefined;
  /** What it means, below the label; only in a column. */
  readonly note?: Words | undefined;
  /** What it looks like, above the label; only among pictures. */
  readonly picture?: Child;
  /** Why it cannot be chosen now. */
  readonly blocked?: Words | undefined;
};

export const Segmented = component({
  id: "segmented",
  name: ["分段切换", "Segmented"],
  purpose: ["几个选项里选一个，全部看得见：在页首横排切换布局，在设置和浮卡里竖排并附说明，要看样子时并排放小图。", "One of a few options, all in sight: in a row to change the layout, in a column with explanations in settings and popovers, side by side as pictures where the look decides."],
  props: {
    label: s.words(),
    options: s.own<readonly Option[]>(),
    value: s.bound(s.text()),
    along: s.preset(s.choice("row", "well", "column", "pictures"), "row"),
    /** After a choice, also when it was the same as before: a slip closes with it. */
    onPick: s.optional(s.act<[id: string, event: Event]>()),
  },
  words: {},
  role: "radiogroup",
  keys: [
    { press: "ArrowRight", does: ["到下一个", "Goes to the next"] }, { press: "ArrowLeft", does: ["到上一个", "Goes to the one before"] },
    { press: "Enter", does: ["选它", "Chooses it"] }, { press: " ", does: ["选它", "Chooses it"] },
  ],
  states: {
    rest: ["一行，选中的有一条线", "A row; a line marks the chosen one"],
    well: ["一个控件里并排两三项", "Two or three side by side in one control"],
    column: ["一列，带说明", "A column with explanations"],
    pictures: ["并排的小图，名称在下面", "Pictures side by side, each with its name below"],
    blocked: ["有一项暂时不能选", "One option cannot be chosen now"],
  },
}, ui => {
  const group = createRef<HTMLElement>();
  const buttons = () => [...group.current!.querySelectorAll<HTMLElement>("[role=radio]")];
  const byKey = (event: KeyboardEvent) => {
    const all = buttons(), at = all.indexOf(event.target as HTMLElement), to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    all[(to + all.length) % all.length]!.focus();
  };
  /** Asked again at the moment of the choice: the caller may have blocked it or taken it away since it was drawn. */
  const pick = (id: string, event: Event) => {
    const { options, value, onPick } = ui.props.peek(), option = options.find(option => option.id === id);
    if (!option || option.blocked) return;
    value.value = id;
    onPick?.(id, event);
  };
  let told = false, had: HTMLElement | null = null;
  ui.drawn(() => {
    const { activeElement, body } = group.current!.ownerDocument;
    if (had && !had.isConnected && activeElement === body) group.current!.querySelector<HTMLElement>("[role=radio][tabindex='0']")?.focus({ preventScroll: true });
    if (told || !group.current) return;
    told = true;
    hint(ui.ground, ui.life, group.current, { at: target => target.closest<HTMLElement>("[role=radio]"), text: part => { const { along, options } = ui.props.peek(), reason = along === "row" && options[buttons().indexOf(part)]?.blocked; return reason ? ui.say(reason) : null; } });
  });
  return ({ label, options, value, along }) => {
    const chosen = options.findIndex(option => option.id === value.value);
    return createElement("div", { ...ui.at(undefined, { along }), ref: group, role: "radiogroup", "aria-labelledby": ui.id("label"), onKeyDown: byKey, onFocusIn: (event: FocusEvent) => { had = event.target as HTMLElement; } },
      createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
      options.map((option, index) => createElement("button", {
        ...ui.at("option", { blocked: Boolean(option.blocked) }), key: option.id, "data-orbit-option": option.id, type: "button", role: "radio", "aria-checked": index === chosen,
        "aria-disabled": option.blocked ? true : undefined, "aria-describedby": option.blocked ? ui.id(`why-${option.id}`) : undefined, tabIndex: index === Math.max(0, chosen) ? 0 : -1, "data-first": index === chosen && along === "column" ? "" : undefined,
        onClick: (event: Event) => pick(option.id, event),
      },
      along === "pictures" && option.picture,
      (along === "column" || along === "pictures") && createElement("i", ui.at("ring")),
      option.icon && createElement(Icon, { name: option.icon }),
      createElement("span", ui.at("words"), createElement("span", { ...ui.at("name"), "data-words": ui.say(option.label) }, ui.say(option.label)),
        option.count !== undefined && createElement("span", ui.at("count"), " ", option.count),
        option.note && along === "column" && createElement("span", ui.at("note"), ui.say(option.note)),
        option.blocked && createElement("span", { ...ui.at("note"), id: ui.id(`why-${option.id}`), hidden: along === "row" }, ui.say(option.blocked))))));
  };
});
