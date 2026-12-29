import { createElement } from "preact";
import { component, type Child } from "../../component.ts";
import { s } from "../../schema.ts";
import { SurfacePlace, type SurfacePlaceInfo } from "../../surface-place.ts";
import { counted } from "../../words.ts";
import { Button } from "../button/button.ts";
import { Disclosure } from "../disclosure/disclosure.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

const isEmpty = (children: Child): boolean => Array.isArray(children) ? children.every(isEmpty) : children === null || children === undefined || typeof children === "boolean";

export const Advanced = component({
  id: "advanced",
  name: ["高级", "Advanced"],
  purpose: ["多数人用不到的设置和字段，默认收起，一句话说明里面有什么；改过的数目一直看得见。平常要用的内容不放进来。", "Settings and fields that most people never need: folded, with one sentence on what is inside, and the number of changed ones always in sight. Nothing that is used every day belongs here."],
  props: {
    /** One sentence that says what is inside: "Which files are skipped, and how often it looks for changes." */
    holds: s.words(),
    /** How many of the values inside differ from their default. */
    changed: s.preset(s.number({ min: 0 }), 0),
    /** Puts all of them back. It is offered only while something differs. */
    onReset: s.optional(s.act()),
    /** Whether it is open, if the page decides that too: a search that finds something inside opens it. */
    open: s.optional(s.bound(s.flag())),
    /** The name under which it stays open until the program ends. */
    place: s.optional(s.text()),
    children: s.optional(s.slot()),
  },
  words: { title: ["高级", "Advanced"], reset: ["全部恢复默认", "Reset all of these"], how: ["怎么用", "How this works"] },
  role: "region",
  keys: [{ press: "Enter", does: ["打开或收起", "Opens or folds it"] }, { press: " ", does: ["打开或收起", "Opens or folds it"] }],
  states: {
    folded: ["收起，说明里面有什么", "Folded, with what is inside"],
    changed: ["收起时也看得到改过几项", "Folded, with how many were changed"],
    open: ["打开后和页面其余部分在同一栏", "Open, in the same column as the page"],
  },
}, ui => ({ holds, changed, onReset, open, place, children }) => isEmpty(children) ? null : createElement(Disclosure, {
  title: ui.words("title"), note: holds, open, place,
  summary: changed ? counted(changed, "项改过", "changed", "changed") : undefined,
  action: changed > 0 && onReset && createElement(UnfoldingAction, { icon: "undo-2", label: ui.words("reset"), toward: "start", onPress: onReset }),
}, children, createElement(SurfacePlace.Consumer, null, (surface: SurfacePlaceInfo | null) => {
  const guide = ui.host.guide;
  const link = surface?.kind === "dialog" && guide ? guide.find(surface.features) : null;
  return link ? createElement("div", { class: "orbit orbit-advanced-help" }, createElement(Button, {
    label: ui.words("how"), tone: "quiet", onPress: from => guide!.open({ page: link.page, section: link.section }, from.event),
  })) : null;
})));
