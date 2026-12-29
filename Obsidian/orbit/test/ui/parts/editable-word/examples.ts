import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { asWritten, type Words } from "../../../../src/ui/words.ts";
import type { Option } from "../../../../src/ui/parts/segmented/segmented.ts";
import { sentence } from "../../../../src/ui/parts/sentence-pattern/sentence-pattern.ts";
import { StateMark } from "../../../../src/ui/parts/state-mark/state-mark.ts";
import { Button } from "../../../../src/ui/parts/button/button.ts";
import { TextField } from "../../../../src/ui/parts/text-field/text-field.ts";
import { EditableWord } from "../../../../src/ui/parts/editable-word/editable-word.ts";

const people: readonly Option[] = [
  { id: "linche", label: asWritten("林澈"), note: ["我", "You"] }, { id: "yining", label: asWritten("沈以宁") }, { id: "marta", label: asWritten("Marta Okafor") },
  { id: "muyuan", label: asWritten("周牧远"), note: ["1月4日前不在", "Away until 4 Jan"] },
];
const days: readonly Option[] = [{ id: "9", label: ["1月9日", "9 Jan"] }, { id: "12", label: ["1月12日", "12 Jan"] }, { id: "none", label: ["没有截止日期", "No due date"] }];
const statuses: readonly Option[] = [{ id: "todo", label: ["待处理", "Planned"] }, { id: "in-progress", label: ["进行中", "In progress"] }, { id: "in-review", label: ["待验收", "To accept"] }];
const who = state("yining"), due = state("9"), status = state("in-progress"), nobody = state(""), mine = state(false);
const assignee: Words = ["负责人", "Assignee"], day: Words = ["截止日期", "Due date"], where: Words = ["写在哪里", "Written in"];
const late: readonly Option[] = [{ id: "27", label: ["12月27日", "27 Dec"] }, ...days];
const notes: readonly Option[] = [{ id: "check", label: asWritten("核对 2026 年秋季环志数据里 312 条缺少环号的记录 / Style guide for species pages") }, { id: "chapter", label: asWritten("第三章 鸻鹬类") }];
const overdue = state("27"), theirs = state("9"), fresh = state("12"), note = state("check"), estimate = state(""), typed = state(""), density = state("compact");
const densities: readonly Option[] = [{ id: "full", label: ["完整", "Full"], note: ["默认", "Default"] }, { id: "compact", label: ["紧凑", "Compact"] }];
const hours = (text: string) => /^\d+([.,]\d+)?$/.test(text.trim()), howLong: Words = ["预计用时", "Estimate"], inHours: Words = ["请写一个数，例如 24 小时就写 24", "Write a number, such as 24 for 24 hours"];
const everyHalfMinute = { options: [{ id: "30", label: ["30 秒", "30 seconds"] }], value: state("30") } as const;

export const examples: readonly Example[] = [
  { name: ["一项任务的事实", "The facts of a task"], shows: ["rest"], draw: () => sentence(["{who}负责，{status}，{due}截止。", "{who} is the assignee; {status}, due {due}."], {
    who: createElement(EditableWord, { name: assignee, change: { options: people, value: who } }),
    status: createElement(EditableWord, { name: ["状态", "Status"], change: { options: statuses, value: status }, sign: createElement(StateMark, { state: status.value as "todo", words: "none" }) }),
    due: createElement(EditableWord, { name: day, change: { options: days, value: due } }),
  }) },
  { name: ["只有两个值的词，按一下就换", "A word with two values turns at a press"], shows: ["rest"], draw: () => sentence(["看{whose}任务，截止早的在前。", "Shows {whose} tasks, the earliest due date first."], {
    whose: createElement(EditableWord, { name: ["谁的任务", "Whose tasks"], value: mine.value ? ["我的", "my"] : ["所有人的", "everybody’s"], change: { turn: () => { mine.value = !mine.peek(); } } }),
  }) },
  { name: ["还没有负责人", "Nobody has taken it yet"], shows: ["missing"], draw: () => sentence(["{who}，1月29日截止。", "{who}, due 29 Jan."], { who: createElement(EditableWord, { name: assignee, change: { options: people, value: nobody }, missing: ["还没有负责人", "No assignee yet"] }) }) },
  { name: ["已经逾期", "Overdue"], shows: ["toned"], draw: () => overdue.value === "27"
    ? sentence(["周牧远负责，{due}截止，逾期 2 天。", "周牧远 is the assignee; due {due}, 2 days overdue."], { due: createElement(EditableWord, { name: day, tone: "crit", change: { options: late, value: overdue } }) })
    : sentence(["周牧远负责，{due}截止。", "周牧远 is the assignee; due {due}."], { due: createElement(EditableWord, { name: day, change: { options: late, value: overdue } }) }) },
  { name: ["由维护者锁定", "Locked by a maintainer"], shows: ["locked"], draw: () => sentence(["每 {every} 看一次 GitHub 上有没有新的提交。", "Looks for new commits on GitHub every {every}."], { every: createElement(EditableWord, { name: ["间隔", "Interval"], change: everyHalfMinute, locked: ["林澈为整个团队锁定了间隔，可以请他修改", "林澈 has locked the interval for the team; ask him to change it"] }) }) },
  { name: ["别人正在改，或者刚改过", "Somebody else is changing it, or has just done so"], shows: ["changing", "changed"], draw: () => [
    sentence(["{due}截止。", "Due {due}."], { due: createElement(EditableWord, { name: day, change: { options: days, value: theirs }, changing: ["沈以宁正在改截止日期", "沈以宁 is changing the due date"] }) }),
    sentence(["{due}截止。", "Due {due}."], { due: createElement(EditableWord, { name: day, change: { options: days, value: fresh }, changed: fresh.value === "12" ? ["沈以宁刚改的，原来是 1月9日", "沈以宁 has just changed it from 9 Jan"] : undefined }) }),
  ] },
  { name: ["读不懂的值", "A value that cannot be read"], shows: ["wrong"], draw: () => sentence(["预计用时 {hours}。", "Estimated at {hours}."], { hours: createElement(EditableWord, {
    name: howLong, value: estimate.value ? [`${estimate.value} 小时`, `${estimate.value} hours`] : ["三天多", "three days or so"], wrong: estimate.value ? undefined : inHours,
    change: { slip: close => createElement("div", { class: "orbit", style: { display: "grid", justifyItems: "start", gap: "8px", padding: "4px 8px" } },
      createElement(TextField, { label: howLong, value: typed, first: true, problem: hours(typed.value) ? undefined : inHours }),
      createElement(Button, { label: ["写下预计用时", "Set the estimate"], tone: "main", blocked: hours(typed.value) ? undefined : inHours, onPress: () => { estimate.value = typed.peek().trim(); close(); } })) },
  }) }) },
  { name: ["窄处的长标题", "A long title in a narrow place"], shows: ["long"], draw: () => createElement("div", { class: "orbit", style: { width: "min(300px, 100%)" } }, sentence(["写在{note}里。", "Written in {note}."], { note: createElement(EditableWord, { name: where, change: { options: notes, value: note } }) })) },
  { name: ["带说明与范围的浮卡", "Slip with explanation, scope and Use default"], shows: ["slip"], draw: () => sentence(["链接卡片显示为{density}样式。", "Link cards appear in a {density} layout."], {
    density: createElement(EditableWord, {
      name: ["卡片样式", "Card layout"],
      value: density.value === "compact" ? ["紧凑", "compact"] : ["完整", "full"],
      about: ["决定链接卡片里显示多少摘要与图片。", "Controls how much summary and media a link card shows."],
      counts: ["在你的所有设备上", "On all your devices"],
      note: density.value !== "full" ? ["团队建议：完整", "The team suggests: Full"] : undefined,
      onDefault: density.value !== "full" ? () => { density.value = "full"; } : undefined,
      change: { options: densities, value: density },
    }),
  }) },
];
