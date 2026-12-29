import { createElement } from "preact";
import { component } from "../../component.ts";
import { pressing, type From } from "../../press.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";
import { popover } from "../popover/popover.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export const Metric = component({
  id: "metric",
  name: ["指标", "Metric"],
  purpose: ["一个数字，带着单位和算法；变化用一句话说清是比什么时候。", "One number with its unit and with how it is counted; a sentence says what has changed since when."],
  props: {
    label: s.words(),
    /** The number as it is written, or nothing where it cannot be measured. */
    value: s.optional(s.words()),
    unit: s.optional(s.words()),
    /** How it is counted, and over what. */
    how: s.words(),
    /** Compared with when, in words: "4 fewer than last week". */
    change: s.optional(s.words()),
    /** Whether that change is good, bad or neither. Only a real judgement has a color. */
    tone: s.preset(s.choice("ink", "crit", "warn"), "ink"),
    /** A part of a whole, from 0 to 1. */
    share: s.optional(s.number({ min: 0, max: 1 })),
    /** One of several beside each other: the chosen one is large and explains itself, a press on another one chooses that. */
    chosen: s.optional(s.flag()),
    /** Leads to what stands behind this number. */
    onPress: s.optional(s.act<[from: From]>()),
  },
  words: { how: ["怎样算的", "How it is counted"], none: ["没有数据", "No data"] },
  role: "group",
  keys: [],
  states: {
    rest: ["数字、单位和变化", "Number, unit and change"],
    share: ["占整体的多少", "A part of a whole"],
    open: ["点开背后条目", "Opens what it counts"],
    choice: ["几个数字里选一个", "One chosen of several"],
    none: ["还没有可算的", "Nothing to count yet"],
  },
}, ui => {
  const tell = popover({ title: ui.words("how"), head: "heard", draw: () => createElement("p", ui.at("how"), ui.say(ui.props.value.how)) });
  const act = pressing(ui, () => ({ onPress: from => ui.props.peek().onPress?.(from), blocked: undefined }));
  const amount = (value: Words, unit: Words | undefined) => createElement("span", { ...ui.at("value"), id: ui.id("value") }, ui.say(value), unit && createElement("span", ui.at("unit"), " ", ui.say(unit)));
  return ({ label, value, unit, change, tone, share, chosen, onPress }) => chosen === false ? createElement("button", { type: "button", ...ui.at(undefined, { other: true }), "aria-pressed": false, onClick: act.press },
    createElement("span", ui.at("label"), ui.say(label)), " ", amount(value ?? ["—", "—"], undefined)) : createElement("div", { ...ui.at(undefined, { chosen }), role: "group", "aria-labelledby": ui.id("label") },
    createElement("div", ui.at("head"), createElement("span", { ...ui.at("label"), id: ui.id("label") }, ui.say(label)), createElement(UnfoldingAction, { icon: "info", label: ui.words("how"), words: "icon", onPress: tell })),
    value && onPress
      ? createElement("button", { type: "button", ...ui.at("open", { busy: act.busy.value }), ...act.popup(), "aria-busy": act.busy.value ? "true" : undefined, "aria-labelledby": `${ui.id("label")} ${ui.id("value")}`, onClick: act.press },
          amount(value, unit))
      : createElement("p", ui.at("value", { none: !value }), value ? ui.say(value) : ui.say("none"), value && unit && createElement("span", ui.at("unit"), " ", ui.say(unit))),
    share !== undefined && createElement("span", { ...ui.at("share"), role: "none" }, createElement("i", { ...ui.at("part"), style: { inlineSize: `${share * 100}%` } })),
    change && createElement("p", ui.at("change", { tone }), ui.say(change)));
});
