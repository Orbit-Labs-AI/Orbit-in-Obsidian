import { createElement } from "preact";
import { component, type Child } from "../../component.ts";
import { s } from "../../schema.ts";

export type Half = { /** Whose it is and when. */ readonly head: Child; readonly body: Child; /** What takes this one. */ readonly act?: Child };

export const Pair = component({
  id: "pair",
  name: ["并列两项", "Pair"],
  purpose: ["两个同等的版本并排，各自写明来自哪里，内容下面是采用它的按钮；窄处上下排列。哪一个都不突出。", "Two versions of equal rank side by side: where each comes from, its words, and below them the button that takes it; one below the other in a narrow place. Neither stands out."],
  props: {
    /** What is compared; read aloud, not shown. */
    label: s.words(),
    first: s.own<Half>(),
    second: s.own<Half>(),
  },
  words: {},
  role: "group",
  keys: [{ press: "Tab", does: ["到下一个按钮，先左后右", "Goes to the next button, the left one first"] }],
  states: { rest: ["并排或上下", "Side by side or one below the other"], read: ["只能看，不能选", "Only to be read"] },
}, ui => ({ label, first, second }) => {
  const half = (which: "first" | "second", { head, body, act }: Half) => createElement("div", { ...ui.at("half"), key: which, role: "group", "aria-labelledby": ui.id(which) },
    createElement("div", { ...ui.at("head"), id: ui.id(which) }, head), createElement("div", ui.at("body"), body), act);
  return createElement("div", { ...ui.at(), role: "group", "aria-labelledby": ui.id("label") },
    createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
    createElement("div", ui.at("halves"), half("first", first), half("second", second)));
});
