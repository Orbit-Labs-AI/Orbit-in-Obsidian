import { createElement } from "preact";
import { component } from "../../component.ts";
import { Icon } from "../../icon.ts";
import { s } from "../../schema.ts";

export const Chip = component({
  id: "chip",
  name: ["信息片", "Chip"],
  purpose: ["一句附带的小字：标签、范围、数量。没有框，没有颜色，也不能按。", "A small fact in passing: a tag, a scope, a count. No frame, no color, nothing to press."],
  props: {
    label: s.words(),
    icon: s.optional(s.icon()),
    /** A number; from a thousand on it reads 999+. */
    count: s.optional(s.number({ min: 0 })),
    /** All of which the number is a part: "3/8". */
    of: s.optional(s.number({ min: 0 })),
    /** "hidden" where icon and number say enough; the label is still read aloud. */
    words: s.preset(s.choice("shown", "hidden"), "shown"),
  },
  words: {},
  role: "text",
  keys: [],
  states: { rest: ["标签和范围", "A tag, a scope"], count: ["数量", "A count"] },
}, ui => ({ label, icon, count, of, words }) => createElement("span", ui.at(),
  icon && createElement(Icon, { name: icon }),
  createElement("span", { class: "orbit", "data-unseen": words === "hidden" ? "" : undefined }, ui.say(label)),
  count !== undefined && createElement("span", ui.at("count"), `${count > 999 ? "999+" : count}${of === undefined ? "" : `/${of}`}`)));
