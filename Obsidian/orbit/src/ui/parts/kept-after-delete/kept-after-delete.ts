import { createElement } from "preact";
import { component } from "../../component.ts";
import { minute } from "../../minute.ts";
import type { From } from "../../press.ts";
import { s } from "../../schema.ts";
import { sentence } from "../sentence-pattern/sentence-pattern.ts";
import { atClock } from "../time/said.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export const KeptAfterDelete = component({
  id: "kept-after-delete",
  name: ["保留的删除提示", "Kept after deletion"],
  purpose: [
    "一台设备删除、另一台设备同时写入时，内容保留下来；用安静的一行说明谁何时删过，只给一个删除入口，不再追问。",
    "When one device deletes while another keeps writing, the item stays; one quiet line names who deleted it and when, offering Delete as the single press without asking a question.",
  ],
  props: {
    who: s.words(),
    at: s.optional(s.text()),
    onDelete: s.optional(s.act<[from: From]>()),
    label: s.optional(s.words()),
  },
  words: {
    delete: ["删除", "Delete"],
    withTime: ["{who}于{when}删除，因之后的修改而保留", "Deleted by {who} at {when}, kept because of a later change"],
    withoutTime: ["{who}曾删除，因之后的修改而保留", "Deleted by {who}, kept because of a later change"],
  },
  role: "status",
  keys: [],
  states: {
    rest: ["说明谁在何时删除，并给出删除操作", "Says who deleted it and when, with Delete as the one press"],
    readOnly: ["不能删除时，只安静说明原因", "When deleting is not allowed, only states the reason quietly"],
  },
}, ui => {
  const now = minute(ui.host, ui.life);
  return ({ who, at, onDelete, label }) => {
    const when = at ? atClock(at, now.value) : null;
    const line = when
      ? sentence(ui.words("withTime"), { who, when: createElement("time", { dateTime: at }, ui.say(when)) }, "side")
      : sentence(ui.words("withoutTime"), { who }, "side");
    return createElement(
      "div",
      { ...ui.at(), role: "status" },
      createElement("div", ui.at("text"), line),
      onDelete && createElement(UnfoldingAction, {
        icon: "trash-2",
        words: "shown",
        tone: "danger",
        toward: "start",
        label: label ?? ui.words("delete"),
        onPress: onDelete,
      }),
    );
  };
});
