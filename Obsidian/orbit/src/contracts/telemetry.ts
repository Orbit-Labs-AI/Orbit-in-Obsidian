import {
  collection, contract, dialog, files, flag, json, list, maybe, moment, one, operation, setting, settingsPart, shape, text, whole, writes,
} from "../kernel/index.ts";
import { start } from "./config.ts";
import { net, surroundings } from "./services.ts";

export const states = {
  counting: { zh: "还在统计", en: "Still counting" },
  waiting: { zh: "等待发送", en: "Waiting to be sent" },
  sent: { zh: "已发送", en: "Sent" },
  unsure: { zh: "可能已送达", en: "May have arrived" },
  refused: { zh: "服务器未接收", en: "Not taken by the server" },
} as const;

const day = shape({
  day: text(10), version: text(40), state: one(states),
  sums: json(250_000), body: text(65_536), tries: whole(0, 1_000),
  next: maybe(moment()), settled: maybe(moment()),
});
const counted = shape({
  last: text(10), uses: list(text(80), 2_000), version: text(40), errors: list(text(400), 2_000), ended: text(40),
});
export const days = collection({
  id: "telemetry.days", feature: "telemetry.sent", place: "device",
  name: { zh: "每日使用数据", en: "Daily usage data" }, key: { key: one("here") },
  fields: { days: list(day, 90), counted: maybe(counted) },
});

export const send = setting({
  id: "telemetry.send", feature: "telemetry.send", agent: "asks", type: flag(), normal: false, locks: [false], for: "person", level: "main",
  at: "maintenance/usage", order: 10, first: 50,
  name: { zh: "发送使用数据", en: "Send usage data" },
  what: {
    zh: "Orbit 会向开发者发送每项操作的使用次数和出错记录，并附上 Orbit 版本、操作系统、工作区是个人还是团队、同步方式和笔记数量的粗略档次；从不包含笔记内容、标题、路径和姓名。默认关闭：在这里打开或关闭开关，关闭后立即停止统计和发送。",
    en: "Orbit sends its makers how often each operation is used and what failed, with its version, your system, whether the vault is solo or a team, how it is kept in sync and a coarse class for the number of notes; never note text, titles, paths or names. Off by default: turn it on or off here, and switching it off stops counting and sending at once.",
  },
  says: {
    on: { zh: "Orbit {会向开发者发送}使用次数和出错记录，从不包含笔记内容、标题、路径和姓名。", en: "Orbit {sends its makers} how often things are used and what failed, never text, titles, paths or names." },
    off: { zh: "Orbit {不发送}任何使用数据。", en: "Orbit {sends no} usage data." },
  },
  words: [
    { zh: "遥测 隐私 统计 上报 数据收集", en: "telemetry privacy statistics analytics tracking" },
    { zh: "不想上传数据", en: "don't upload my data" },
  ],
});

export const listMessages = operation({
  id: "telemetry.list-messages", feature: "telemetry.sent", does: "read", agent: "may",
  name: { zh: "列出使用数据", en: "List usage data" },
  what: { zh: "按天列出已发送、等待发送和正在统计的使用数据，内容与发送的完全一致。", en: "Lists by day what was sent, what waits and what is being counted, word for word." },
  input: shape({}),
  output: list(shape({ day: text(10), version: text(40), state: one(states), settled: maybe(moment()), body: text(65_536), calls: whole(0, Number.MAX_SAFE_INTEGER), errors: whole(0, Number.MAX_SAFE_INTEGER) }), 90),
});

export const save = operation({
  id: "telemetry.save", feature: "telemetry.send", does: "write", silent: true, agent: "may",
  name: { zh: "保存使用数据", en: "Keep usage data" },
  what: { zh: "由 Orbit 自己调用：把统计保存在本机，不会发送任何内容。", en: "Called by Orbit itself: keeps the counts on this device; it sends nothing." },
  input: shape({}),
  writes: [writes(days, { create: true, fields: ["days", "counted"] })],
});

export const messages = dialog({
  id: "telemetry.messages", feature: "telemetry.sent", icon: "eye", size: "large",
  name: { zh: "发送过的使用数据", en: "Usage data that was sent" },
});

export const telemetryModule = contract({
  id: "telemetry",
  name: { zh: "使用数据", en: "Usage data" },
  what: { zh: "在本机汇总错误和使用次数，在后台发送汇总，不含任何内容，可以停用。", en: "Sums up errors and use on this device and sends the sums in the background, never any content, unless it is switched off." },
  reads: [start], uses: [net, surroundings, files],
  alarms: true,
  collections: [days],
  operations: { listMessages, save },
  settings: [send],
  gives: [
    messages,
    settingsPart({ id: "telemetry.sent", feature: "telemetry.sent", icon: "eye", at: "maintenance/usage", order: 20, name: { zh: "看看发送过什么", en: "See what was sent" } }),
  ],
  labels: {
    next: { zh: "下一份在今天结束后发出（UTC 时间）。", en: "The next message goes out after the end of this day (UTC)." },
    waits: { zh: "{n} 天的数据还没发出，连上网络后会再试。", en: "Days waiting to be sent: {n}. Orbit will retry when connected." },
    off: { zh: "已停用：没有统计，也没有等待发送的内容。", en: "Switched off: nothing is counted and nothing waits." },
    empty: { zh: "还没有发送过。", en: "Nothing has been sent yet." },
    kept: { zh: "已发送的内容在这里保留 30 天。", en: "What was sent is kept here for 30 days." },
  },
});
