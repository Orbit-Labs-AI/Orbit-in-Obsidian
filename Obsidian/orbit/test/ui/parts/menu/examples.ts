import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { asWritten } from "../../../../src/ui/words.ts";
import { Button } from "../../../../src/ui/parts/button/button.ts";
import { UnfoldingAction } from "../../../../src/ui/parts/unfolding-action/unfolding-action.ts";
import type { Line } from "../../../../src/ui/parts/menu/lines.ts";
import { menu } from "../../../../src/ui/parts/menu/menu.ts";

const nothing = () => {}, priority = state(true), waits = state(true), page = state(false);
/** What three modules bring to a task, in the order in which they happened to start. */
export const taskLines: readonly Line[] = [
  { id: "talk.comment", icon: "message-square", label: ["写评论", "Comment"], section: "talk", onPress: nothing },
  { id: "tasks.archive", icon: "archive", label: ["归档这项任务", "Archive this task"], section: "danger", onPress: nothing },
  { id: "share.link", icon: "link", label: ["复制链接", "Copy link"], section: "share", keys: "Mod+Shift+C", onPress: nothing },
  { id: "tasks.note", icon: "file-text", label: ["打开任务笔记", "Open the task’s note"], section: "open", onPress: nothing },
  { id: "tasks.move", icon: "folder", label: ["移到另一个项目", "Move to another project"], note: ["现在在“崇明东滩候鸟图鉴”里", "Now in 崇明东滩候鸟图鉴"], section: "change", onPress: nothing },
  { id: "agent.ask", icon: "send", label: ["交给 Agent", "Hand over to an agent"], section: "talk", onPress: nothing },
];
const pages: readonly Line[] = ([["calendar-days", "日历", "Calendar"], ["scale", "决策", "Decisions"], ["messages-square", "消息板", "Message board"], ["activity", "动态", "Activity"], ["chart-column", "统计", "Statistics"], ["brain", "记忆", "Memory"], ["scroll-text", "日志与状态", "Logs and status"], ["refresh-cw", "同步", "Sync"], ["orbit-agent", "AlphainO", "AlphainO"], ["settings", "Orbit 的设置", "Settings of Orbit"]] as const).map(([icon, zh, en], order) => ({ id: `places.${en}`, icon, label: [zh, en], section: "places", order, onPress: nothing }));
/** The menu at the title of the board. */
export const titleLines: readonly Line[] = [
  { id: "view.today", icon: "sun", label: ["今天", "Today"], section: "open", onPress: nothing },
  { id: "view.all", icon: "layers", label: ["全部任务", "All tasks"], section: "open", current: true, onPress: nothing },
  { id: "view.agents", icon: "orbit-agent", label: ["交给了 Agent", "With my agents"], section: "open", onPress: nothing },
  { id: "view.week", icon: "bookmark", label: ["本周待办", "This week"], note: ["仅自己可见", "Only for me"], section: "open", onPress: nothing },
  { id: "kind.decision", icon: "scale", label: ["决策看板", "Decisions board"], section: "change", onPress: nothing },
  { id: "kind.review", icon: "file-check", label: ["审阅看板", "Reviews board"], section: "change", onPress: nothing },
  { id: "at.birds", icon: "folder", label: asWritten("崇明东滩候鸟图鉴"), note: ["5 项未完成，1 项逾期", "5 open, 1 overdue"], section: "belongs", onPress: nothing },
  { id: "at.map", icon: "folder", label: asWritten("潮沟地图重绘"), note: ["2 项未完成", "2 open"], section: "belongs", onPress: nothing },
  ...pages,
];
const projects = ["崇明东滩候鸟图鉴", "潮沟地图重绘", "志愿者手册第三版", "鸻鹬类年度计数", "观鸟小屋改造", "湿地学校课程", "春季环志站排班", "数据整理与归档", "图鉴英文版", "展览：一条海岸线"];

export const examples: readonly Example[] = [
  { name: ["一项任务的菜单，命令来自三个模块", "The menu of a task, with commands of three modules"], shows: ["rest"], press: true, draw: () =>
    createElement(UnfoldingAction, { icon: "ellipsis", label: ["更多操作", "More actions"], onPress: menu(taskLines) }) },
  { name: ["看板标题的菜单", "The menu at the title of the board"], shows: ["chosen"], press: true, draw: () =>
    createElement(Button, { label: ["全部任务", "All tasks"], icon: "chevron-down", onPress: menu(titleLines) }) },
  { name: ["打开和关闭几列", "Columns to switch on and off"], shows: ["checked"], press: true, draw: () =>
    createElement(Button, { label: ["显示哪些列", "Columns"], icon: "columns-3", onPress: menu(() => [
      { id: "priority", label: ["优先级", "Priority"], checked: priority.value, onPress: () => { priority.value = !priority.peek(); } },
      { id: "waits", label: ["等待什么", "Waits for"], checked: waits.value, onPress: () => { waits.value = !waits.peek(); } },
      { id: "page", label: ["写在哪里", "Written in"], checked: page.value, onPress: () => { page.value = !page.peek(); } },
    ]) }) },
  { name: ["有一行现在不能用", "One line cannot be used now"], shows: ["blocked"], press: true, draw: () =>
    createElement(UnfoldingAction, { icon: "ellipsis", label: ["更多操作", "More actions"], onPress: menu([
      { id: "done", icon: "check", label: ["标为完成", "Mark as done"], blocked: ["还在等“核对 2025 年计数”", "Still waits for 核对 2025 年计数"], onPress: nothing },
      { id: "link", icon: "link", label: ["复制链接", "Copy link"], onPress: nothing },
    ]) }) },
  { name: ["一个文件夹：两行调用同一个操作，给的内容不同，两行都在", "A folder: two lines call one operation with different input, and both stand there"], shows: ["rest"], press: true, draw: () =>
    createElement(UnfoldingAction, { icon: "plus", label: ["在这里新建", "New here"], onPress: menu([
      { id: "split.new-note", icon: "file-text", label: ["在这里新建笔记", "New note here"], onPress: nothing },
      { id: "split.new-folder", icon: "folder", label: ["在这里新建文件夹", "New folder here"], onPress: nothing },
    ]) }) },
  { name: ["旁边再打开一份", "Another menu beside a line"], shows: ["beside"], press: true, draw: () =>
    createElement(Button, { label: ["这篇笔记", "This note"], icon: "file-text", onPress: menu([
      { id: "copy", icon: "copy", label: ["复制成新笔记", "Copy as a new note"], section: "change", onPress: nothing },
      { id: "export", icon: "download", label: ["导出", "Export"], section: "share", onPress: menu([
        { id: "pdf", label: asWritten("PDF"), note: ["按 A4 排版，可以直接打印", "Laid out for A4, ready to print"], onPress: nothing },
        { id: "word", label: asWritten("Word"), note: ["保留批注和修订", "Keeps comments and changes"], onPress: nothing },
        { id: "markdown", label: asWritten("Markdown"), note: ["连同图片放进一个文件夹", "In a folder with its pictures"], onPress: nothing },
      ]) },
    ]) }) },
  { name: ["十个项目，可以查找", "Ten projects, with a field to search"], shows: ["searched"], press: true, draw: () =>
    createElement(Button, { label: ["打开项目", "Open a project"], onPress: menu(projects.map((name, index) => ({ id: `p${index}`, label: asWritten(name), onPress: nothing }))) }) },
];
