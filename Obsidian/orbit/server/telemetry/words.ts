import type { Why } from "../../src/shared/usage.ts";
import type { Trouble } from "./store.ts";

export const languages = ["zh", "en"] as const;
export type Language = typeof languages[number];

const monthIn = (language: string) => (month: string): string => new Intl.DateTimeFormat(language, { year: "numeric", month: "long", timeZone: "UTC" }).format(Date.parse(month + "-01"));
const momentIn = (language: string) => (time: number): string =>
  new Intl.DateTimeFormat(language, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(time) + (language === "en-GB" ? ", " : " ") + new Date(time).toISOString().slice(11, 16);
const en = {
  code: "en", title: "Orbit usage data", month: monthIn("en"), other: "中文",
  phrase: "Pass phrase", enter: "Sign in", wrong: "That is not the pass phrase.", busy: "Too many are trying at once. Try again in a moment.", unset: "There is no pass phrase yet. Run \"pulse password\" on the server.",
  leave: "Sign out", save: "Save sums as JSON", months: "Months",
  used: (devices: number, month: string, now: boolean) => devices + (devices === 1 ? " device" : " devices") + " used Orbit in " + month + (now ? " so far" : ""),
  nothing: (month: string) => "No usage data for " + month,
  chart: "Messages a day, by version. A device sends one a day, and two on the day of an update.",
  from: (time: number, making: boolean) => "Sums of " + momentIn("en-GB")(time) + " UTC." + (making ? " New ones are being made; load the page again in a moment to see them." : ""),
  weeks: "Devices a week", today: "The last days still grow: a device without a connection sends up to 14 days later.",
  byDay: "Day by day", day: "Day", devices: "Devices", messages: "Messages",
  odd: (days: string) => "More than three times as many messages as usual came for these days, so they may be forged and are cut in the chart: " + days + ". This takes one out:",
  versions: "Versions and systems", version: "Version", share: "Share on the last day", system: "Systems", app: "Obsidian", workspace: "Workspace", carrier: "Kept in step by", notes: "Notes",
  names: { mac: "macOS", windows: "Windows", linux: "Linux", ios: "iOS", android: "Android", other: "Other", solo: "Alone", team: "Team", none: "Nothing", git: "Git", "obsidian-sync": "Obsidian Sync" } as Record<string, string>,
  sizes: ["under 100", "100 to 999", "1,000 to 9,999", "10,000 to 99,999", "100,000 and more"],
  operations: "Functions in use", operation: "Operation", person: "By a person", agent: "By an agent", itself: "By itself", named: "Devices of this month; for person, agent and itself the messages that name it.",
  more: (n: number) => n + " more", unused: (n: number, version: string) => n + " operations of " + version + " that nobody used", noUse: "Nobody used a function yet.",
  slow: "What is slow or fails", calls: "Calls, at least", second: "Over 1 s", ten: "Over 10 s", refusals: "Refused or failed", codes: "Calls are counted in classes, so these are lower limits. Beside each code stands the number of messages that name it.", allWell: "No call was slow, and none was refused.",
  errors: "Errors", error: "Error", met: "Devices since the version came out; messages of this month.", fresh: "New in this version", place: "Where", noErrors: "No error was reported.", unknownPlace: "outside our source", noPlace: "no position in our code",
  rest: (n: number) => "Errors in rarer places, each counted with its message: " + n,
  door: "What the server refused since it started", noDoor: "It refused nothing.", reason: "Reason", unknownVersion: "Not known",
  unannounced: (version: string, n: number, days: number) => "Version " + version + " sends, but was never announced: " + n + (n === 1 ? " request" : " requests") + " on " + days + (days === 1 ? " day." : " days."),
  announce: "If it is ours, bring it with \"pulse build\". Its devices keep their messages for 14 days.", others: (n: number) => "Requests of further unknown versions: " + n,
  tooMany: (n: number) => "Sent away because there were too many at once or in a day: " + n, away: (n: number) => "Sent away because the disk took nothing: " + n,
  broken: (n: number) => "Lines that a crash cut off, never confirmed to a device: " + n,
  trouble: {
    missing: "The disk with the usage data isn't there. The server takes nothing; the devices keep their messages for 14 days.",
    full: "The disk has too little free space. The server takes nothing; the devices keep their messages for 14 days.",
    broken: "Sums could not be made anew, so what stands here may be old. The server's log says why.",
  } satisfies Record<Trouble, string>,
  why: { size: "Too long", json: "No JSON", form: "Wrong form", day: "Day not taken any more", future: "Day in the future: this server's clock or the sender's is wrong", unknown: "Names something the release doesn't have", order: "Wrong order", first: "Contradicts itself about being new", ended: "Version is no longer evaluated", version: "Version not known" } satisfies Record<Why, string>,
};
const zh: typeof en = {
  code: "zh-CN", title: "Orbit 使用数据", month: monthIn("zh-CN"), other: "English",
  phrase: "口令", enter: "登录", wrong: "口令不对。", busy: "同时尝试的人太多，请稍后再试。", unset: "还没有设置口令。请在服务器上运行“pulse password”。",
  leave: "退出", save: "把汇总存为 JSON", months: "月份",
  used: (devices, month, now) => month + (now ? "到目前为止" : "") + "有 " + devices + " 台设备使用 Orbit",
  nothing: month => month + "没有使用数据",
  chart: "每天收到的消息，按版本区分。一台设备每天发一条，更新当天发两条。",
  from: (time, making) => "汇总时间：" + momentIn("zh-CN")(time) + "（UTC）。" + (making ? "正在计算新的汇总，稍后重新载入本页即可看到。" : ""),
  weeks: "每周的设备", today: "最近几天的数字还会增加：没有网络的设备最多晚 14 天发送。",
  byDay: "每天的数字", day: "日期", devices: "设备", messages: "消息",
  odd: days => "这些日子的消息超过平时的三倍，可能是伪造的，图中只画到顶：" + days + "。这条命令可以去掉一天：",
  versions: "版本和系统", version: "版本", share: "最近一天的占比", system: "系统", app: "Obsidian", workspace: "工作区", carrier: "同步方式", notes: "笔记数量",
  names: { ...en.names, other: "其他", solo: "个人", team: "团队", none: "不同步" },
  sizes: ["不到 100", "100 到 999", "1,000 到 9,999", "10,000 到 99,999", "100,000 以上"],
  operations: "用到的功能", operation: "操作", person: "由人", agent: "由 AI", itself: "自动", named: "“设备”是本月用过的设备数；“由人”“由 AI”“自动”是提到它的消息数。",
  more: n => "其余 " + n + " 个", unused: (n, version) => version + " 中没有人用过的 " + n + " 个操作", noUse: "还没有人用过任何功能。",
  slow: "缓慢或失败的操作", calls: "至少调用次数", second: "超过 1 秒", ten: "超过 10 秒", refusals: "被拒绝或失败", codes: "代码后面是消息数。调用次数按档位统计，所以都是下限。", allWell: "没有缓慢的调用，也没有被拒绝的调用。",
  errors: "错误", error: "错误", met: "“设备”从该版本发布算起，“消息”只算本月。", fresh: "这个版本新出现", place: "位置", noErrors: "没有收到错误。", unknownPlace: "不在我们的源码里", noPlace: "没有我们代码里的位置",
  rest: n => "位置更少见的错误，按消息计：" + n,
  door: "服务器启动以来拒绝的消息", noDoor: "没有拒绝过消息。", reason: "原因", unknownVersion: "未知",
  unannounced: (version, n, days) => "版本 " + version + " 在发送数据，但从未登记：" + days + " 天里有 " + n + " 次请求。",
  announce: "如果是我们发布的，请用“pulse build”登记。它的设备会把消息保留 14 天。", others: n => "其他未知版本的请求：" + n,
  tooMany: n => "因为同时或当天太多而请设备稍后再发：" + n, away: n => "因为磁盘不可用而请设备稍后再发：" + n,
  broken: n => "因崩溃而残缺、从未向设备确认过的行：" + n,
  trouble: { missing: "存放使用数据的磁盘不在。服务器暂不接收，设备会把消息保留 14 天。", full: "磁盘剩余空间太少。服务器暂不接收，设备会把消息保留 14 天。", broken: "没能重新计算汇总，这里的数字可能是旧的。原因见服务器日志。" },
  why: { size: "太长", json: "不是 JSON", form: "格式不对", day: "日期已不再接收", future: "日期在未来：服务器或发送方的时钟不准", unknown: "提到了该版本没有的名称", order: "顺序不对", first: "关于首次的说法自相矛盾", ended: "版本已停止统计", version: "版本未知" },
};
export const words = { en, zh };
