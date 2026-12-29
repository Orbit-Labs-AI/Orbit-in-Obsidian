import { createElement } from "preact";
import { component } from "../../component.ts";
import { Icon } from "../../icon.ts";
import { s } from "../../schema.ts";

export const FilterChip = component({
  id: "filter-chip",
  name: ["筛选片", "Filter chip"],
  purpose: ["一个可以开关的筛选条件，写着它会留下几项，打开时有一层强调色的底；或者一个正在起作用、可以移除的条件。前面没有圆圈，那是任务的标志。", "A filter that is switched on and off and says how many it leaves, on a soft ground of the accent while it is on; or one that is in effect and can be removed. No circle before it: that is the sign of a task."],
  props: {
    label: s.words(),
    /** How many items it leaves. */
    count: s.optional(s.number({ min: 0 })),
    /** For how many digits of the count there is room, so that a line of chips stands still while the counts change. */
    digits: s.optional(s.number({ min: 1 })),
    /** Whether it is on. Without it the chip stands for a filter in effect, and a press removes it. */
    on: s.optional(s.bound(s.flag())),
    onRemove: s.optional(s.act()),
    tone: s.preset(s.choice("ink", "crit", "warn", "ai"), "ink"),
  },
  words: { remove: ["移除筛选：", "Remove filter: "] },
  role: "button",
  keys: [{ press: "Enter", does: ["开关或移除", "Switches or removes it"] }, { press: "Delete", does: ["移除", "Removes it"] }],
  states: { rest: ["没有打开", "Off"], on: ["已打开", "On"], removable: ["正在起作用，可以移除", "In effect, can be removed"] },
}, ui => {
  const press = () => { const { on, onRemove } = ui.props.peek(); if (on) on.value = !on.peek(); else onRemove?.(); };
  const byKey = (event: KeyboardEvent) => { const { on, onRemove } = ui.props.peek(); if (!on && onRemove && (event.key === "Delete" || event.key === "Backspace")) { event.preventDefault(); onRemove(); } };
  return ({ label, count, digits, on, tone }) => createElement("button", { ...ui.at(undefined, { tone, on: on?.value ?? false, removable: !on }), type: "button", "aria-pressed": on?.value, onClick: press, onKeyDown: byKey },
    !on && createElement("span", { class: "orbit", "data-unseen": "" }, ui.say("remove")),
    createElement("span", ui.at("words"), ui.say(label)),
    count !== undefined && createElement("span", { ...ui.at("count"), style: digits ? { minInlineSize: `${digits}ch` } : undefined }, count),
    !on && createElement(Icon, { name: "x" }));
});
