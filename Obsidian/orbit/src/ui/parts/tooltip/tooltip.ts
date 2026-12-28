import { createElement, createRef } from "preact";
import { component } from "../../component.ts";
import { hint } from "../../hint.ts";
import { tabbable } from "../../layers.ts";
import { s } from "../../schema.ts";

export const Tooltip = component({
  id: "tooltip",
  name: ["悬停提示", "Tooltip"],
  purpose: ["给页面上的一个词或一个数补一两句说明：指针停一下、键盘走到、手指点一下时出现。按钮不能用的原因写在按钮自己的 blocked 里。", "One or two sentences more about a word or a number: when a pointer rests on it, the keyboard comes to it or a finger taps it. Why a button cannot be used belongs into its own blocked."],
  props: { says: s.words(), children: s.optional(s.slot()) },
  words: {},
  role: "note",
  keys: [{ press: "Escape", does: ["收起说明", "Hides it"] }],
  states: {
    rest: ["平时只有那个词", "At rest, only the word"],
    long: ["说明有两三行", "Two or three lines"],
  },
}, ui => {
  const word = createRef<HTMLElement>();
  let told = false;
  ui.drawn(() => {
    if (told || !word.current) return;
    told = true;
    if (tabbable(word.current).length) throw new Error("tooltip: it stands around something that can be pressed, which needs its own words");
    hint(ui.ground, ui.life, word.current, { press: true, text: () => ui.say(ui.props.value.says) });
  });
  return ({ says, children }) => createElement("span", { ...ui.at(), ref: word, role: "note", tabIndex: 0, "aria-describedby": ui.id("says") }, children, createElement("span", { class: "orbit", id: ui.id("says"), hidden: true }, ui.say(says)));
});
