import { createElement } from "preact";
import { component } from "../../component.ts";
import { s } from "../../schema.ts";

export type WindowColors = Readonly<Record<`--${string}`, string>>;

export const WindowSample = component({
  id: "window-sample",
  name: ["窗口小样", "Window sample"],
  purpose: ["一扇小窗口：侧边、正文、卡片和按钮，用某个外观的颜色画出来，让人先看到再选。", "A small window with side, page, card and button in the colors of a look, so that one sees it before choosing it."],
  props: {
    /** Colors by their names in Obsidian. Without them the window is drawn as it is now. */
    colors: s.optional(s.own<WindowColors>()),
  },
  words: {},
  role: "presentation",
  keys: [],
  states: { rest: ["窗口现在的样子", "The window as it is now"], colors: ["另一个外观的样子", "As it is with another look"] },
}, ui => {
  const bars = (part: string, count: number) => createElement("span", ui.at(part), Array.from({ length: count }, (_, index) => createElement("i", { ...ui.at("bar"), key: index })));
  return ({ colors }) => createElement("span", { ...ui.at(), "aria-hidden": true, style: colors as Record<string, string> | undefined },
    bars("side", 5),
    createElement("span", ui.at("page"),
      createElement("i", ui.at("title")),
      bars("text", 2),
      createElement("span", ui.at("card"), createElement("i", ui.at("ring")), createElement("i", ui.at("bar")), createElement("i", ui.at("press")))));
});
