import { createElement } from "preact";
import { component } from "../../component.ts";
import { s } from "../../schema.ts";
import { AlertBar } from "../alert-bar/alert-bar.ts";

export const Page = component({
  id: "page",
  name: ["页面", "Page"],
  purpose: ["视图的框架：标题、一句说明、右侧的工具和下方的控件，正文占满余下的高度并独自滚动，最后一行在状态栏之上。", "The frame of a view: a heading, a sentence that says what is shown, tools at the right and controls below. What stands under them takes the rest of the height and is the only thing that scrolls; the last line stands above the status bar."],
  props: {
    title: s.words(),
    /** Beside the heading, such as the day. */
    beside: s.optional(s.words()),
    says: s.optional(s.slot()),
    tools: s.optional(s.slot()),
    /** Each stands in a place of its own; what has no room goes to the next line. */
    controls: s.optional(s.own<readonly unknown[]>()),
    margin: s.optional(s.slot()),
    foot: s.optional(s.slot()),
    children: s.optional(s.slot()),
  },
  words: {},
  role: "region",
  keys: [],
  states: {
    rest: ["标题、工具、控件和正文", "Heading, tools, controls and what is shown"], margin: ["旁边还有一栏", "With a margin beside it"], long: ["正文很长，只有它滚动", "Long, and only that scrolls"], narrow: ["窄处：工具在标题下面，旁边一栏在正文之后", "In a narrow place the margin follows below"],
  },
}, ui => ({ title, beside, says, tools, controls = [], margin, foot, children }) => {
  const warning = ui.host.pageWarning?.value;
  return createElement("section", { ...ui.at(undefined, { margin: Boolean(margin) }), "aria-labelledby": ui.id("title") },
    warning && createElement(AlertBar, { tone: "warn", text: warning.text, exits: warning.action ? [warning.action] : [] }),
    createElement("header", ui.at("top"),
      createElement("div", ui.at("head"),
        createElement("h2", { ...ui.at("title"), id: ui.id("title") }, ui.say(title)),
        beside && createElement("span", ui.at("beside"), ui.say(beside))),
      tools && createElement("div", ui.at("tools"), tools),
      says && createElement("div", ui.at("says"), says),
      controls.some(Boolean) && createElement("div", ui.at("controls"), controls.map((control, at) => Boolean(control) && createElement("div", { ...ui.at("control"), key: at }, control as never)))),
    createElement("div", ui.at("body"),
      createElement("div", ui.at("main"), children),
      margin && createElement("aside", ui.at("margin"), margin)),
    foot && createElement("div", ui.at("foot"), foot));
});
