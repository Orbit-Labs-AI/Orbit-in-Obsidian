import { createElement, createRef } from "preact";
import { localDay } from "../../../shared/day.ts";
import { component, state } from "../../component.ts";
import { hint } from "../../hint.ts";
import { minute } from "../../minute.ts";
import { s } from "../../schema.ts";
import { ago, due, left, listDay, whole } from "./said.ts";

export const Time = component({
  id: "time",
  name: ["时间", "Time"],
  purpose: ["什么时候写的，或者什么时候截止；自己跟着时间走，提示里有完整的日期和时区。", "When it was written, or when it is due. It keeps up by itself, and its hint has the whole date with the time zone."],
  props: {
    /** A day such as 2027-01-09, or a moment with its zone. */
    at: s.text(),
    as: s.preset(s.choice("ago", "due", "left", "list"), "ago"),
    /** What is finished is no longer overdue. */
    closed: s.preset(s.flag(), false),
  },
  words: {},
  role: "time",
  keys: [],
  states: {
    ago: ["过去的时间，越近越细", "What has been, the nearer the finer"],
    due: ["还没到的截止日期", "A due date ahead"],
    left: ["还剩多久，不写日期", "How long is left, without the day"],
    near: ["今天或明天截止", "Due today or tomorrow"],
    overdue: ["已逾期", "Overdue"],
    closed: ["已完成，不再算逾期", "Done, no longer overdue"],
  },
}, ui => {
  const now = minute(ui.host, ui.life), element = createRef<HTMLTimeElement>();
  const inCard = state<boolean | null>(null);
  ui.drawn(() => {
    if (inCard.peek() !== null || !element.current) return;
    inCard.value = Boolean(element.current.closest('[data-inline-facts="card"]'));
    hint(ui.ground, ui.life, element.current, { text: () => ui.say(whole(ui.props.peek().at)) });
  });
  return ({ at, as, closed }) => {
    const short = as === "left" || as === "due" && !closed && inCard.value;
    const { text, tone } = as === "list" ? listDay(at, localDay(now.value), closed) : short ? left(at, now.value) : as === "due" ? due(at, now.value, closed) : ago(at, now.value);
    return createElement("time", { ...ui.at(undefined, { tone }), ref: element, dateTime: at }, ui.say(text));
  };
});
