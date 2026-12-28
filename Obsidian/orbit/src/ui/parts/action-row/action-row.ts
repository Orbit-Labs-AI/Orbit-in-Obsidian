import { createElement } from "preact";
import { component } from "../../component.ts";
import { s } from "../../schema.ts";

export const ActionRow = component({
  id: "action-row",
  name: ["操作行", "Action row"],
  purpose: ["现在能做的几件事并排放在一起，文字一直可见，放不下就换行。只有图标的操作用工具栏。", "What can be done now, side by side with its words always in sight; what does not fit goes on in the next line. Actions with icons alone belong into a Toolbar."],
  props: {
    /** What the actions are about; read aloud, not shown. */
    label: s.words(),
    children: s.optional(s.slot()),
    /** What stands apart at the right end of the line. */
    end: s.optional(s.slot()),
  },
  words: {},
  role: "group",
  keys: [{ press: "Tab", does: ["到下一个操作", "Goes to the next action"] }],
  states: { rest: ["一个主要操作和几个安静的", "One main action and some quiet ones"], end: ["返回在左，这里能做的事在右端", "The way back at the left, what can be done here at the right end"] },
}, ui => ({ label, children, end }) => createElement("div", { ...ui.at(), role: "group", "aria-labelledby": ui.id("label") }, children,
  end && createElement("div", ui.at("end"), end),
  createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label))));
