import { createElement } from "preact";
import { state, type Child, type Example } from "../../component.ts";
import { asWritten, type Words } from "../../words.ts";
import { Segmented, type Option } from "../segmented/segmented.ts";
import { sentence } from "../sentence-pattern/sentence-pattern.ts";
import { StateMark } from "../state-mark/state-mark.ts";
import { EditableWord } from "./editable-word.ts";

const people: readonly Option[] = [
  { id: "linche", label: asWritten("林澈"), note: ["我", "You"] }, { id: "yining", label: asWritten("沈以宁") }, { id: "marta", label: asWritten("Marta Okafor") },
  { id: "muyuan", label: asWritten("周牧远"), note: ["1月4日前不在", "Away until 4 Jan"] },
];
const days: readonly Option[] = [{ id: "9", label: ["1月9日", "9 Jan"] }, { id: "12", label: ["1月12日", "12 Jan"] }, { id: "none", label: ["没有截止日期", "No due date"] }];
const statuses: readonly Option[] = [{ id: "todo", label: ["待处理", "Planned"] }, { id: "in-progress", label: ["进行中", "In progress"] }, { id: "in-review", label: ["待验收", "To accept"] }];
const who = state("yining"), due = state("9"), status = state("in-progress"), nobody = state(""), mine = state(false);
const said = (options: readonly Option[], id: string) => options.find(option => option.id === id)?.label;
const pick = (name: Words, options: readonly Option[], value: typeof who, more: { readonly sign?: Child; readonly missing?: Words } = {}) => createElement(EditableWord, {
  name, value: said(options, value.value), change: { slip: close => createElement(Segmented, { label: name, options, value, along: "column", onPick: close }) }, ...more,
});
const assignee: Words = ["负责人", "Assignee"], day: Words = ["截止日期", "Due date"], where: Words = ["写在哪里", "Written in"];
const nothing = { turn: () => {} };

export const examples: readonly Example[] = [
  { name: ["一项任务的事实", "The facts of a task"], shows: ["rest"], draw: () => sentence(["{who}负责，{status}，{due}截止。", "{who} is the assignee; {status}, due {due}."], {
    who: pick(assignee, people, who), status: pick(["状态", "Status"], statuses, status, { sign: createElement(StateMark, { state: status.value as "todo", words: "none" }) }), due: pick(day, days, due),
  }) },
  { name: ["只有两个值的词，按一下就换", "A word with two values turns at a press"], shows: ["rest"], draw: () => sentence(["看{whose}任务，截止早的在前。", "Shows {whose} tasks, the earliest due date first."], {
    whose: createElement(EditableWord, { name: ["谁的任务", "Whose tasks"], value: mine.value ? ["我的", "my"] : ["所有人的", "everybody’s"], change: { turn: () => { mine.value = !mine.peek(); } } }),
  }) },
  { name: ["还没有负责人", "Nobody has taken it yet"], shows: ["missing"], draw: () => sentence(["{who}，1月29日截止。", "{who}, due 29 Jan."], { who: pick(assignee, people, nobody, { missing: ["还没有负责人", "No assignee yet"] }) }) },
  { name: ["已经逾期", "Overdue"], shows: ["toned"], draw: () => sentence(["周牧远负责，{due}截止，逾期 2 天。", "周牧远 is the assignee; due {due}, 2 days overdue."], { due: createElement(EditableWord, { name: day, value: ["12月27日", "27 Dec"], tone: "crit", change: nothing }) }) },
  { name: ["由维护者锁定", "Locked by a maintainer"], shows: ["locked"], draw: () => sentence(["每 {every} 看一次 GitHub 上有没有新的提交。", "Looks for new commits on GitHub every {every}."], { every: createElement(EditableWord, { name: ["间隔", "Interval"], value: ["30 秒", "30 seconds"], change: nothing, locked: ["林澈为整个团队锁定了间隔，可以请他修改", "林澈 has locked the interval for the team; ask him to change it"] }) }) },
  { name: ["别人正在改，或者刚改过", "Somebody else is changing it, or has just done so"], shows: ["changing", "changed"], draw: () => [
    sentence(["{due}截止。", "Due {due}."], { due: createElement(EditableWord, { name: day, value: ["1月9日", "9 Jan"], change: nothing, changing: ["沈以宁正在改截止日期", "沈以宁 is changing the due date"] }) }),
    sentence(["{due}截止。", "Due {due}."], { due: createElement(EditableWord, { name: day, value: ["1月12日", "12 Jan"], change: nothing, changed: ["沈以宁刚改的，原来是 1月9日", "沈以宁 has just changed it from 9 Jan"] }) }),
  ] },
  { name: ["读不懂的值", "A value that cannot be read"], shows: ["wrong"], draw: () => sentence(["预计用时 {hours}。", "Estimated at {hours}."], { hours: createElement(EditableWord, { name: ["预计用时", "Estimate"], value: ["三天多", "three days or so"], change: nothing, wrong: ["请写一个数，例如 24 小时", "Write a number, such as 24 hours"] }) }) },
  { name: ["窄处的长标题", "A long title in a narrow place"], shows: ["long"], draw: () => createElement("div", { class: "orbit", style: { width: "min(300px, 100%)" } }, sentence(["写在{note}里。", "Written in {note}."], { note: createElement(EditableWord, { name: where, value: asWritten("核对 2026 年秋季环志数据里 312 条缺少环号的记录 / Style guide for species pages"), change: nothing }) })) },
];
