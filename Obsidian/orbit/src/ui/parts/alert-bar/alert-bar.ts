import { createElement } from "preact";
import { component } from "../../component.ts";
import { Icon } from "../../icon.ts";
import type { From } from "../../press.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { SentencePattern, type Place } from "../sentence-pattern/sentence-pattern.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export type Exit = { readonly label: Words; readonly onPress: (from: From) => unknown; readonly blocked?: Words | undefined };

export const AlertBar = component({
  id: "alert-bar",
  name: ["提示条", "Alert bar"],
  purpose: ["横在页面或弹窗里的一条：说明现在有什么情况、为什么，并给出一两个出路；情况一过就没有了。刚发生的事用短提示。", "A strip across a page or a dialog: what holds now, why, and one or two ways out. It is gone when that is over. What has just happened is a Toast."],
  props: {
    question: s.optional(s.words()),
    text: s.words(),
    brief: s.preset(s.flag(), false),
    /** What the text names and one can go to, as its places: the name itself leads there, so no button says it again. */
    places: s.optional(s.own<Readonly<Record<string, Place>>>()),
    /** What stands below the text, such as two versions of a value with the act that keeps each. */
    body: s.optional(s.slot()),
    tone: s.preset(s.choice("ink", "warn", "crit", "ai"), "ink"),
    icon: s.optional(s.icon()),
    /** One or two ways out, the better one first. */
    exits: s.preset(s.own<readonly [] | readonly [Exit] | readonly [Exit, Exit]>(), []),
    /** For what is only good to know. Whoever draws the bar remembers that it was closed. */
    onDismiss: s.optional(s.act()),
  },
  words: { close: ["知道了", "Got it"] },
  role: "status",
  keys: [],
  states: {
    rest: ["说明情况", "Says what holds"],
    warn: ["需要留意，带一个出路", "Needs care, with a way out"],
    crit: ["出了问题，带两个出路", "Something is wrong, with two ways out"],
    ai: ["Agent 正在做的事", "What an agent is doing"],
    dismissed: ["只是告诉一声，可以收起", "Only good to know; it can be closed"],
  },
}, ui => ({ question, text, brief, places, body, tone, icon, exits, onDismiss }) => {
  const shorten = brief && !places && !question;
  return createElement("div", { ...ui.at(undefined, { tone, question: !!question }), role: tone === "crit" ? "alert" : "status" },
    createElement(Icon, { name: icon ?? (tone === "ink" ? "info" : "circle-alert") }),
    createElement("div", ui.at("inside"),
      createElement(places ? "div" : "p", { ...ui.at("text", { brief: shorten }), title: shorten ? ui.say(text) : undefined },
        question && createElement("strong", ui.at("question"), ui.say(question)),
        places ? createElement(SentencePattern, { text, places }) : ui.say(text)),
      body && createElement("div", ui.at("body"), body),
      exits.length > 0 && createElement("div", ui.at("exits"), exits.map((exit, index) => createElement(Button, { key: index, ...exit })))),
    onDismiss && createElement(UnfoldingAction, { icon: "x", label: ui.words("close"), toward: "start", onPress: onDismiss }));
});
