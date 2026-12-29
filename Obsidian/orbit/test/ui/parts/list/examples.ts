import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import type { Fact, Group } from "../../../../src/ui/entries.ts";
import type { Words } from "../../../../src/ui/words.ts";
import { Button } from "../../../../src/ui/parts/button/button.ts";
import { Chip } from "../../../../src/ui/parts/chip/chip.ts";
import { ItemLink } from "../../../../src/ui/parts/item-link/item-link.ts";
import { PersonMark } from "../../../../src/ui/parts/person-mark/person-mark.ts";
import { StateMark } from "../../../../src/ui/parts/state-mark/state-mark.ts";
import { Time } from "../../../../src/ui/parts/time/time.ts";
import type { ToolbarAction } from "../../../../src/ui/parts/toolbar/toolbar.ts";
import { list, type ListProps } from "../../../../src/ui/parts/list/list.ts";

export type Task = { readonly id: string; readonly title: string; readonly state: "backlog" | "todo" | "in-progress" | "in-review" | "done"; readonly who?: string; readonly agent?: true; readonly due?: string; readonly project: string; readonly parent?: string; readonly page?: string; readonly comments?: number };

export const TASKS: readonly Task[] = [
  { id: "T-103", title: "核对 2026 年秋季环志数据里 312 条缺少环号的记录，能从照片认出的补上，不能确认的标成“待核”", state: "in-review", who: "周牧远", due: "2026-12-27", project: "rings", page: "环志记录规范 v2", comments: 2 },
  { id: "T-110", title: "把环志记录导出为公开数据集，附字段说明", state: "backlog", project: "rings" },
  { id: "T-100", title: "交付候鸟手册第一版给印厂", state: "in-progress", who: "林澈", due: "2027-01-29", project: "guide" },
  { id: "T-101", title: "向保护区申请 2026 年的航拍底图", state: "in-progress", who: "周牧远", due: "2026-12-30", project: "guide", parent: "T-100", comments: 3 },
  { id: "T-102", title: "定稿第三章：鸻鹬类 28 个物种页", state: "in-progress", who: "沈以宁", due: "2027-01-09", project: "guide", parent: "T-100", page: "第三章 鸻鹬类", comments: 5 },
  { id: "T-104", title: "Unify measurements in all species pages: wing length in mm, weight in g, one decimal, and name the season", state: "in-progress", who: "AlphainO", agent: true, due: "2027-01-05", project: "guide", parent: "T-102", page: "Style guide for species pages" },
  { id: "T-105", title: "黑尾塍鹬：补上繁殖羽与非繁殖羽的对比图", state: "in-progress", who: "沈以宁", due: "2027-01-06", project: "guide", parent: "T-102" },
  { id: "T-106", title: "向摄影者确认三张图片的授权", state: "todo", who: "沈以宁", due: "2026-12-31", project: "guide", parent: "T-105" },
  { id: "T-107", title: "Ask Marta Okafor for the raw files", state: "todo", who: "Marta Okafor", project: "guide", parent: "T-106" },
  ...["校对附录里的鸟类中文名", "选定正文字体", "Agree on the page size", "整理参考文献"].map((title, index): Task => ({ id: `T-12${index}`, title, state: "done", who: index % 2 ? "林澈" : "沈以宁", due: "2026-12-24", project: "guide", parent: "T-102" })),
  { id: "T-108", title: "重画崇明东滩的潮沟地图", state: "todo", who: "Marta Okafor", due: "2027-01-12", project: "guide", parent: "T-100", page: "潮沟地图 2026 版" },
];
export const PROJECTS: readonly Group[] = [{ id: "rings", name: ["环志数据库", "Ring database"] }, { id: "guide", name: ["候鸟手册", "Guide to migratory birds"] }];

const STATES = { backlog: ["待规划", "Backlog"], todo: ["待处理", "Planned"], "in-progress": ["进行中", "In progress"], "in-review": ["待验收", "To accept"], done: ["已完成", "Done"] } as const satisfies Record<Task["state"], Words>;
const quiet = (words: Words) => createElement(Chip, { label: words });
export const facts: readonly Fact<Task>[] = [
  { id: "page", name: ["笔记", "Note"], width: 200, draw: task => task.page && createElement(ItemLink, { title: task.page, to: "note", onOpen: () => {} }) },
  { id: "state", name: ["状态", "Status"], width: 92, draw: task => STATES[task.state] },
  { id: "who", name: ["负责人", "Assignee"], width: 128, draw: task => task.who ? createElement(PersonMark, { name: task.who, kind: task.agent ? "agent" : "person" }) : quiet(["没有人", "Nobody"]) },
  { id: "due", name: ["截止", "Due"], width: 168, end: true, draw: task => task.due ? createElement(Time, { at: task.due, as: "due", closed: task.state === "done" }) : quiet(["没有日期", "No date"]) },
];
const nameOf = (id: string) => TASKS.find(task => task.id === id)?.title ?? id;
const actions = (task: Task): readonly ToolbarAction[] => [
  { id: "accept", icon: "check", label: ["验收通过", "Accept"], onPress: () => {}, blocked: task.state === "in-review" ? undefined : ["还没有提交验收", "Not handed in yet"] },
  { id: "link", icon: "link", label: ["复制链接", "Copy link"], onPress: () => {} }, { id: "archive", icon: "archive", label: ["归档", "Archive"], onPress: () => {} },
];
/** One declaration for List, Table and Columns. */
export const entries = (place: string, rows: readonly Task[] = TASKS): ListProps<Task> => ({
  label: ["任务", "Tasks"], empty: ["还没有任务。", "No tasks yet."], place, rows, id: task => task.id, name: task => task.title, facts, parent: task => task.parent ?? null, group: task => task.project, groups: PROJECTS, done: task => task.state === "done",
  sign: signOf, after: afterOf, belongs: belongsOf, actions, onOpen: () => {},
});
const signOf = (task: Task) => createElement(StateMark, { state: task.state, words: "none" });
const afterOf = (task: Task) => task.comments !== undefined && createElement(Chip, { label: ["条评论", "comments"], icon: "message-square", words: "hidden", count: task.comments });
const belongsOf = (task: Task, apart: boolean): Words | null => !apart ? null : [`属于《${nameOf(task.parent!)}》`, `Part of “${nameOf(task.parent!)}”`];

type News = { readonly id: string; readonly who: string; readonly agent?: true; readonly what: Words; readonly about: string; readonly at: string; readonly fresh: boolean; readonly day: "today" | "before" };
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const NEWS: readonly News[] = [
  { id: "1", who: "沈以宁", what: ["请你验收", "asks you to accept"], about: "核对缺少环号的记录", at: ago(9), fresh: true, day: "today" },
  { id: "2", who: "AlphainO", agent: true, what: ["改完了 12 页，等你看", "has changed 12 pages and waits for you"], about: "Unify measurements in all species pages", at: ago(47), fresh: true, day: "today" },
  { id: "3", who: "Marta Okafor", what: ["回复了你", "replied to you"], about: "重画崇明东滩的潮沟地图", at: ago(200), fresh: false, day: "today" },
  { id: "4", who: "周牧远", what: ["完成了任务", "has finished"], about: "向保护区申请 2026 年的航拍底图", at: ago(2900), fresh: false, day: "before" },
];
const newsSign = (news: News) => createElement(PersonMark, { name: news.who, kind: news.agent ? "agent" : "person" });
const said = (news: News): Words => [`${news.what[0]}：${news.about}`, `${news.what[1]}: ${news.about}`];
const newsFacts: readonly Fact<News>[] = [{ id: "who", name: ["谁", "Who"], width: 130, draw: newsSign }, { id: "at", name: ["时间", "When"], width: 110, end: true, draw: news => createElement(Time, { at: news.at }) }];
const read = (_: News): readonly ToolbarAction[] => [{ id: "read", icon: "check", label: ["标为已读", "Mark as read"], onPress: () => {} }];

type Hit = { readonly id: string; readonly note: string; readonly text: Words; readonly at: string };
const HITS: readonly Hit[] = [
  { id: "a", note: "第三章 鸻鹬类", text: ["……翅长以毫米为单位，保留一位小数；勺嘴鹬只剩三个可用样本，平均值不可靠……", "… wing length in millimeters, one decimal; only three samples of the spoon-billed sandpiper are left, so its mean is not reliable …"], at: "2026-12-20" },
  { id: "b", note: "Style guide for species pages", text: ["……先写学名，再写中文名；数量一律写成阿拉伯数字……", "… the scientific name first, then the Chinese one; every number in digits …"], at: "2026-11-02" },
];
const hitFacts: readonly Fact<Hit>[] = [{ id: "at", name: ["改动", "Changed"], width: 110, end: true, draw: hit => createElement(Time, { at: hit.at }) }];

const many = Array.from({ length: 10_000 }, (_, index): Task => { const task = TASKS[index % TASKS.length]!, round = Math.floor(index / TASKS.length), of = (id: string) => `${id}.${round}`; return { ...task, id: of(task.id), title: `${round + 1} · ${task.title}`, ...task.parent ? { parent: of(task.parent) } : {} }; });
const chosen = state<ReadonlySet<string>>(new Set(["T-101", "T-108"]));
const box = (high: string, wide: string, draw: ReturnType<typeof list>) => createElement("div", { class: "orbit", style: { maxBlockSize: high, inlineSize: wide, overflow: "auto" } }, draw);
const manyTasks = entries("list-many", many), tasks = entries("list"), narrow = entries("list-narrow"), apart = entries("list-apart", TASKS.filter(task => ["T-104", "T-106", "T-108"].includes(task.id))), picked = entries("list-chosen", TASKS.filter(task => task.project === "guide" && task.state !== "done"));

export const examples: readonly Example[] = [
  { name: ["目录：两个项目的任务", "A table of contents: the tasks of two projects"], shows: ["rest", "done"], draw: () => list<Task>({ ...tasks, rows: TASKS.filter(task => task.id !== "T-108"), heads: true }) },
  { name: ["收件箱", "An inbox"], shows: ["unread"], draw: () => list<News>({ label: ["收件箱", "Inbox"], empty: ["都看过了。", "All read."], place: "inbox", rows: NEWS, id: news => news.id, name: news => said(news)[0], title: said, facts: newsFacts, group: news => news.day, groups: [{ id: "today", name: ["今天", "Today"] }, { id: "before", name: ["更早", "Earlier"] }], unread: news => news.fresh, actions: read, onOpen: () => {} }) },
  { name: ["搜索结果", "Search hits"], shows: ["found"], draw: () => list<Hit>({ label: ["搜索结果", "Search hits"], empty: ["没有找到。", "Nothing found."], place: "hits", rows: HITS, id: hit => hit.id, name: hit => hit.note, facts: hitFacts, more: hit => hit.text, onOpen: () => {} }) },
  { name: ["筛选后只剩几项子任务", "A filter has left only some subtasks"], shows: ["apart"], draw: () => list<Task>({ ...apart, group: undefined }) },
  { name: ["可以多选", "Several can be chosen"], shows: ["chosen"], draw: () => list<Task>({ ...picked, chosen }) },
  { name: ["在侧边栏里", "In a sidebar"], shows: ["narrow"], draw: () => box("none", "min(320px, 100%)", list<Task>(narrow)) },
  { name: ["一万行，在 400 像素高的地方", "Ten thousand rows in a place 400 pixels high"], shows: ["long"], draw: () => box("400px", "100%", list<Task>({ ...manyTasks, heads: true })) },
  { name: ["还没有内容，但有出路", "Nothing yet, with a way out"], shows: ["empty"], draw: () => list<Task>({ ...entries("list-none", []), empty: createElement(Button, { label: ["新建第一项任务", "Create the first task"], icon: "plus", onPress: () => {} }) }) },
];
