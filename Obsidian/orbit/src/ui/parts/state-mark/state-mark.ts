import { createElement, type VNode } from "preact";
import { component } from "../../component.ts";
import { Icon } from "../../icon.ts";
import { s } from "../../schema.ts";

const e = (tag: string, props: Record<string, unknown>) => createElement(tag, props as object) as VNode;
const ring = e("circle", { cx: 8, cy: 8, r: 6.2 }), tick = "m5.300 8.300 1.900 1.900 3.600-4";
const full = "state-mark-full";
/** The part of a ring that is done; a little is always seen, and nothing looks finished before it is. */
const share = (part: number) => { const at = Math.min(0.94, Math.max(0.08, part)) * 2 * Math.PI; return e("path", { class: `orbit orbit-${full}`, d: `M8 8V4.200A3.800 3.800 0 ${at > Math.PI ? 1 : 0} 1 ${(8 + 3.8 * Math.sin(at)).toFixed(2)} ${(8 - 3.8 * Math.cos(at)).toFixed(2)}Z` }); };
const SHAPES: Partial<Record<string, (part: number) => readonly VNode[]>> = {
  backlog: () => [e("circle", { cx: 8, cy: 8, r: 6.2, "stroke-dasharray": "2.100 1.800" })],
  todo: () => [ring],
  "in-progress": part => [ring, share(part)],
  "in-review": () => [ring, e("path", { d: tick })],
  done: () => [e("circle", { class: `orbit orbit-${full}`, cx: 8, cy: 8, r: 6.9 }), e("path", { class: "orbit orbit-state-mark-cut", d: tick })],
  canceled: () => [ring, e("path", { d: "M5.300 8h5.400" })],
  running: () => [e("circle", { class: `orbit orbit-${full}`, cx: 8, cy: 8, r: 2.5 }), e("ellipse", { cx: 8, cy: 8, rx: 7, ry: 3.8, transform: "rotate(-32 8 8)" })],
};
const ICONS: Partial<Record<string, string>> = { ready: "circle-play", waiting: "hourglass", overdue: "clock-alert", failed: "circle-alert", locked: "lock", synced: "check" };

export const StateMark = component({
  id: "state-mark",
  name: ["状态标记", "State mark"],
  purpose: ["一项内容处在哪一步：形状先说，词跟着说；只有要人处理的才有颜色。", "Where something stands: the shape says it first, the word after it. Only what needs somebody has a color."],
  props: {
    state: s.choice("backlog", "todo", "in-progress", "in-review", "done", "canceled", "ready", "waiting", "overdue", "failed", "locked", "running", "synced"),
    /** How much of it is done, from 0 to 1. */
    share: s.optional(s.number({ min: 0, max: 1 })),
    /** Says it more exactly than the usual word. */
    label: s.optional(s.words()),
    /** "hidden" is still read aloud; "none" is for a sign whose word stands beside it anyway. */
    words: s.preset(s.choice("shown", "hidden", "none"), "shown"),
  },
  words: {
    backlog: ["待规划", "Backlog"], todo: ["待处理", "Planned"], "in-progress": ["进行中", "In progress"], "in-review": ["待验收", "To accept"], done: ["已完成", "Done"], canceled: ["已取消", "Canceled"],
    ready: ["可开始", "Ready"], waiting: ["等待", "Waiting"], overdue: ["逾期", "Overdue"], failed: ["没有成功", "Failed"], locked: ["已锁定", "Locked"], running: ["正在运行", "Running"], synced: ["已同步", "Synced"],
  },
  role: "img",
  keys: [],
  states: {
    task: ["任务的六种状态", "The six statuses of a task"],
    share: ["完成了多少", "How much is done"],
    attention: ["需要有人处理", "Needs somebody"],
    quiet: ["一切正常，没有颜色", "In order, without a color"],
    agent: ["Agent 正在做", "An agent is at work"],
  },
}, ui => ({ state, share, label, words }) => createElement("span", ui.at(undefined, { state, short: ui.say(label ?? state).length <= 14 }),
  createElement("span", ui.at("sign"), SHAPES[state] ? createElement("svg", { class: "orbit orbit-state-mark-shape", viewBox: "0 0 16 16", "aria-hidden": "true" }, SHAPES[state](share ?? 0.5)) : createElement(Icon, { name: ICONS[state]! })),
  words !== "none" && createElement("span", { ...ui.at("words"), "data-unseen": words === "hidden" ? "" : undefined }, ui.say(label ?? state))));
