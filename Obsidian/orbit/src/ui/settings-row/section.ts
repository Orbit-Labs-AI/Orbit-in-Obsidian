import { createElement } from "preact";
import { component } from "../component.ts";
import { s } from "../schema.ts";

export const SettingSection = component({
  id: "setting-section",
  name: ["设置分组", "Settings section"],
  purpose: ["一组设置：标题，需要时的一句说明，下面是各行。", "Settings that belong together: a heading, a sentence where it helps, and the rows below."],
  props: {
    title: s.words(),
    says: s.optional(s.words()),
    scope: s.optional(s.words()),
    children: s.optional(s.slot()),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"], said: ["带说明和生效范围", "With a sentence and for whom it counts"] },
}, ui => ({ title, says, scope, children }) => createElement("section", { ...ui.at(), role: "group", "aria-labelledby": ui.id("title"), "aria-describedby": says ? ui.id("says") : undefined },
  createElement("div", ui.at("head"),
    createElement("h3", { ...ui.at("title"), id: ui.id("title") }, ui.say(title)),
    scope && createElement("span", ui.at("scope"), ui.say(scope))),
  says && createElement("p", { ...ui.at("says"), id: ui.id("says") }, ui.say(says)),
  createElement("div", ui.at("rows"), children)));
