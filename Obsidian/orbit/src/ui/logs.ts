import { createElement } from "preact";
import { component } from "./component.ts";
import { Button } from "./parts/button/button.ts";
import { s } from "./schema.ts";

export const Beside = component({
  id: "logs-beside",
  name: ["列表与打开的一项", "A list and what is open"],
  purpose: ["宽处在列表旁打开一项，窄处在原位打开。", "Opens one thing beside the list where there is room for it, and in its place where there isn't."],
  props: { list: s.slot(), opened: s.optional(s.slot()) },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["只有列表", "Only the list"], open: ["旁边打开了一项", "With one thing open"] },
}, ui => ({ list, opened }) => createElement("div", ui.at(undefined, { open: Boolean(opened) }),
  createElement("div", { ...ui.at("list"), key: "list" }, list as never),
  Boolean(opened) && createElement("div", { ...ui.at("opened"), key: "opened" }, opened as never)));

export const Opened = component({
  id: "logs-opened",
  name: ["打开的一项", "What is open"],
  purpose: ["标题是它的名字，下面是内容，可以关上。", "Its name as the title, what it holds below, and a way to close it."],
  props: { title: s.text(), onClose: s.act(), children: s.optional(s.slot()) },
  words: { close: ["关闭", "Close"] },
  role: "region",
  keys: [{ press: "Escape", does: ["关上，回到列表里的那一行", "Closes it and goes back to its row"] }],
  states: { rest: ["标题和内容", "Title and content"], long: ["标题很长时换行", "A long title wraps"] },
}, ui => ({ title, onClose, children }) => createElement("section", { ...ui.at(), "aria-labelledby": ui.id("title") },
  createElement("header", ui.at("head"),
    createElement("h2", { ...ui.at("title"), id: ui.id("title"), tabIndex: -1 }, title),
    createElement(Button, { label: ui.words("close"), icon: "x", onPress: () => onClose() })),
  children as never));

export const Excerpt = component({
  id: "logs-excerpt",
  name: ["将要复制的文字", "The text to copy"],
  purpose: ["一字不差地显示将要复制的内容，也可以选中。", "Shows exactly what will be copied; it can be selected."],
  props: { label: s.words(), text: s.text() },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["一段文字", "A text"], long: ["很长时在自己里面滚动", "A long one scrolls inside itself"] },
}, ui => ({ label, text }) => createElement("pre", { ...ui.at(), tabIndex: 0, role: "group", "aria-labelledby": ui.id("label") },
  createElement("span", { id: ui.id("label"), hidden: true }, ui.say(label)), text));
