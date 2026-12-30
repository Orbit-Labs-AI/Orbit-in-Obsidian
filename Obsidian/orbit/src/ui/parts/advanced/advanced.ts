import { createElement } from "preact";
import { component, type Child } from "../../component.ts";
import { s } from "../../schema.ts";
import { fill } from "../../words.ts";
import { Button } from "../button/button.ts";
import { Disclosure } from "../disclosure/disclosure.ts";

const isEmpty = (children: Child): boolean => Array.isArray(children) ? children.every(isEmpty) : children === null || children === undefined || typeof children === "boolean";

export const Advanced = component({
  id: "advanced",
  name: ["高级设置", "Advanced settings"],
  purpose: ["多数人用不到的设置和字段：一个折叠行，说明里面有什么，也说出改过几项。平常要用的内容不放进来。", "Settings and fields that most people never need: a folded line that says what is inside and how many of them were changed. Nothing that is used every day belongs here."],
  props: {
    /** What is inside, in a few words without a stop: "which files are skipped, how often it looks for changes". */
    holds: s.words(),
    /** How many of the values inside differ from their default. */
    changed: s.preset(s.number({ min: 0 }), 0),
    /** Puts all of them back. It is offered only while something differs. */
    onReset: s.optional(s.act()),
    /** The name under which it stays open for this person. */
    place: s.text(),
    children: s.optional(s.slot()),
  },
  words: { title: ["高级设置", "Advanced settings"], says: ["高级设置：{holds}", "Advanced settings: {holds}"], saysChanged: ["高级设置，改过 {changed} 项：{holds}", "Advanced settings, {changed} changed: {holds}"], reset: ["全部恢复默认", "Reset all of these"] },
  role: "group",
  keys: [{ press: "Enter", does: ["打开或收起", "Opens or folds it"] }, { press: " ", does: ["打开或收起", "Opens or folds it"] }],
  states: {
    folded: ["收起，说明里面有什么", "Folded, with what is inside"],
    changed: ["收起时也看得到改过几项", "Folded, with how many were changed"],
    open: ["打开后和页面其余部分在同一栏", "Open, in the same column as the page"],
  },
}, ui => ({ holds, changed, onReset, place, children }) => isEmpty(children) ? null : createElement(Disclosure, {
  label: ui.words("title"), place,
  folds: [{
    id: "advanced", says: fill(ui.words(changed ? "saysChanged" : "says"), { holds, changed }),
    draw: () => [
      children,
      changed > 0 && onReset && createElement(Button, { key: "reset", icon: "undo-2", label: ui.words("reset"), onPress: onReset }),
    ],
  }],
}));
