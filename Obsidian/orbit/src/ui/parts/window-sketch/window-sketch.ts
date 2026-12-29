import { createElement } from "preact";
import { component } from "../../component.ts";
import { Icon } from "../../icon.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";

export type SketchPanel = {
  readonly name: Words;
  readonly icon?: string | undefined;
  /** What the change does to it: it comes, it goes, or this device doesn't have it. */
  readonly is?: "new" | "gone" | "missing" | undefined;
};
/** The panels of one side in their groups, from top to bottom. */
export type SketchSide = { readonly groups: readonly (readonly SketchPanel[])[]; readonly folded?: boolean | undefined };

export const WindowSketch = component({
  id: "window-sketch",
  name: ["窗口草图", "Window sketch"],
  purpose: ["换了布局以后窗口是什么样：两边有哪些面板，中间开着什么，哪些是新的，哪些会不见。", "What a window looks like after its layout has changed: the panels at both sides, what is open in the middle, what is new and what goes."],
  props: {
    /** Whose window it is; read aloud. */
    label: s.words(),
    middle: s.own<SketchSide>(),
    left: s.optional(s.own<SketchSide>()),
    right: s.optional(s.own<SketchSide>()),
  },
  words: {
    left: ["左侧边栏", "Left sidebar"],
    middle: ["中间", "In the middle"],
    right: ["右侧边栏", "Right sidebar"],
    new: ["新", "new"],
    gone: ["不再显示", "goes away"],
    missing: ["这里没有", "not here"],
    folded: ["当前已收起", "collapsed now"],
    empty: ["没有面板", "no panels"],
  },
  role: "group",
  keys: [],
  states: {
    rest: ["两边的面板和中间", "The panels at both sides and the middle"],
    changed: ["有新的，也有不再显示的", "Some are new, some go away"],
    groups: ["一边上下两组，另一边已收起", "Two groups at one side, the other side collapsed"],
    middle: ["只有中间，其中一篇这台设备上没有", "The middle alone, with a note that this device lacks"],
  },
}, ui => {
  const row = ({ name, icon, is }: SketchPanel, index: number) => createElement("li", { ...ui.at("panel", { is }), key: index },
    createElement(Icon, { name: icon ?? "file-text" }),
    createElement("span", ui.at("words"),
      createElement(is === "gone" ? "del" : "span", ui.at("name"), ui.say(name)),
      is && createElement("span", { ...ui.at("mark"), "data-unseen": is === "gone" ? "" : undefined }, " ", ui.say(is))));
  const part = (place: "left" | "middle" | "right", side: SketchSide | undefined) => side && createElement("div", { ...ui.at("part", { place, folded: side.folded }), key: place, role: "group", "aria-labelledby": ui.id(place) },
    createElement("span", { class: "orbit", id: ui.id(place), hidden: true }, ui.say(place)),
    side.groups.some(group => group.length) ? side.groups.map((group, index) => group.length > 0 && createElement("ul", { ...ui.at("group"), key: index }, group.map(row))) : place !== "middle" && createElement("p", ui.at("note"), ui.say("empty")),
    side.folded && createElement("p", ui.at("note"), ui.say("folded")));
  return ({ label, left, middle, right }) => createElement("div", { ...ui.at(undefined, { alone: !left && !right }), role: "group", "aria-labelledby": ui.id("label") },
    createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
    part("left", left), part("middle", middle), part("right", right));
});
