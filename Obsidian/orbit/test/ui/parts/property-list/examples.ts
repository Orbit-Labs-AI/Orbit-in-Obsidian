import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { asWritten, type Words } from "../../../../src/ui/words.ts";
import { Chip } from "../../../../src/ui/parts/chip/chip.ts";
import { ItemLink } from "../../../../src/ui/parts/item-link/item-link.ts";
import { PersonMark } from "../../../../src/ui/parts/person-mark/person-mark.ts";
import type { Option } from "../../../../src/ui/parts/segmented/segmented.ts";
import { StateMark } from "../../../../src/ui/parts/state-mark/state-mark.ts";
import { Time } from "../../../../src/ui/parts/time/time.ts";
import { PropertyList, type Property } from "../../../../src/ui/parts/property-list/property-list.ts";

const who = state("yining"), status = state("in-progress"), priority = state(""), due = state("fri"), branch = state("origin");
const people: readonly Option[] = [["yining", "沈以宁"], ["linche", "林澈"], ["marta", "Marta Okafor"]].map(([id, name]) => ({ id: id!, label: asWritten(name!) }));
const states: readonly Option[] = [{ id: "todo", label: ["待处理", "Planned"] }, { id: "in-progress", label: ["进行中", "In progress"] }, { id: "in-review", label: ["待验收", "To accept"] }];
const levels: readonly Option[] = [{ id: "high", label: ["高", "High"] }, { id: "medium", label: ["中", "Medium"] }, { id: "low", label: ["低", "Low"] }];
const days: readonly Option[] = [{ id: "fri", label: ["1月9日，星期五", "Friday, 9 January"] }, { id: "mon", label: ["1月12日，星期一", "Monday, 12 January"] }];
const note = (title: string) => createElement(ItemLink, { title, to: "note", onOpen: () => {} });
/** Drawn anew each time, because the sign follows the status. */
const task = (): readonly Property[] => [
  { id: "state", name: ["状态", "Status"], change: { options: states, value: status }, sign: createElement(StateMark, { state: status.value as "todo", words: "none" }) },
  { id: "who", name: ["负责人", "Assignee"], change: { options: people, value: who } },
  { id: "priority", name: ["优先级", "Priority"], change: { options: levels, value: priority }, missing: ["选一个优先级", "Choose a priority"] },
  { id: "due", name: ["截止日期", "Due date"], change: { options: days, value: due } },
  { id: "notes", name: ["写在", "Written in"], draw: [note("第三章 鸻鹬类"), note("Style guide for species pages"), note("潮沟地图 2026 版")] },
];
const facts: readonly Property[] = [
  { id: "id", name: ["编号", "ID"], draw: "T-102", action: { id: "copy", icon: "copy", label: ["复制编号", "Copy the ID"], onPress: () => {} } },
  { id: "by", name: ["创建", "Created"], draw: [createElement(PersonMark, { name: "林澈" }), createElement(Time, { at: "2026-12-02T09:30:00+08:00" })] },
  { id: "tags", name: ["标签", "Tags"], draw: createElement(Chip, { label: ["正文、重点物种", "Text, key species"] }) },
  { id: "seen", name: ["看过的人", "Seen by"], draw: null },
];
const locked: Words = ["团队规则定为“每天”。维护者可以在“团队规则”里改。", "The team’s rules say “every day”. A maintainer can change it under “Team rules”."];
const settings: readonly Property[] = [
  { id: "remote", name: ["远程仓库", "Remote repository"], change: { options: [{ id: "origin", label: asWritten("https://github.com/tidewing/estuary-field-guide-2026-with-a-very-long-name.git") }], value: branch } },
  { id: "often", name: ["多久备份一次", "How often to back up"], value: ["每天", "Every day"], change: { turn: () => {} }, locked },
  { id: "folder", name: ["文件夹", "Folder"], value: asWritten("附录/../数据"), change: { turn: () => {} }, wrong: ["不能用“..”。写从仓库开始的路径，例如“附录/数据”。", "“..” can’t be used. Write the path from the vault on, such as “附录/数据”."] },
];

export const examples: readonly Example[] = [
  { name: ["一项任务", "A task"], shows: ["rest", "missing"], draw: () => createElement(PropertyList, { label: ["任务的属性", "Properties of the task"], properties: task() }) },
  { name: ["Git 的设置", "Settings for Git"], shows: ["locked", "wrong", "long"], draw: () => createElement(PropertyList, { label: ["Git 的设置", "Settings for Git"], properties: settings }) },
  { name: ["只能看的信息", "Facts to read"], shows: ["read"], draw: () => createElement(PropertyList, { label: ["这项任务的来历", "Where this task comes from"], properties: facts }) },
  { name: ["在侧边栏里", "In a sidebar"], shows: ["narrow"], draw: () => createElement("div", { class: "orbit", style: { maxInlineSize: "280px" } }, createElement(PropertyList, { label: ["任务的属性", "Properties of the task"], properties: task() })) },
  { name: ["并排的一行控制", "Controls in a row"], shows: ["row"], draw: () => createElement(PropertyList, { label: ["任务的属性", "Properties of the task"], along: "row", properties: [
    { id: "state", name: ["状态", "Status"], change: { options: states, value: status }, sign: createElement(StateMark, { state: status.value as "todo", words: "none" }) },
    { id: "who", name: ["负责人", "Assignee"], change: { options: people, value: who }, sign: createElement(PersonMark, { name: "沈以宁" }) },
    { id: "due", name: ["截止日期", "Due date"], icon: "calendar", change: { options: days, value: due } },
    { id: "priority", name: ["优先级", "Priority"], icon: "flag", change: { options: levels, value: priority }, missing: ["选优先级", "Priority"] },
  ] }) },
];
