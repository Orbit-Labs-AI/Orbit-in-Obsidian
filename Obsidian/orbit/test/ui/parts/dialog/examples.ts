import { createElement } from "preact";
import type { Child, Example, Ground } from "../../../../src/ui/component.ts";
import type { Life } from "../../../../src/ui/life.ts";
import { asWritten, type Words } from "../../../../src/ui/words.ts";
import { Button } from "../../../../src/ui/parts/button/button.ts";
import { TextField } from "../../../../src/ui/parts/text-field/text-field.ts";
import { ItemLink } from "../../../../src/ui/parts/item-link/item-link.ts";
import { sentence } from "../../../../src/ui/parts/sentence-pattern/sentence-pattern.ts";
import { taskActions } from "../toolbar/examples.ts";
import { dialog, openDialog, type DialogSpec, type Form } from "../../../../src/ui/parts/dialog/matter.ts";

const start = { title: "把旧的任务页迁移到新的存储格式", owner: "林", note: "" };
const names: Record<keyof typeof start, Words> = { title: ["标题", "Title"], owner: ["负责人", "Owner"], note: ["说明", "Note"] };

export function taskDialog(ground: Ground, life: Life, key: string, save: (values: typeof start) => Promise<unknown>, fields = 0) {
  return openDialog(ground, life, {
    key, title: ["编辑任务", "Edit task"], start,
    draw: form => [
      ...(Object.keys(names) as (keyof typeof start)[]).map(name => createElement(TextField, {
        key: name, label: names[name], value: form.fields[name], first: name === "title",
        problem: name === "title" && !form.fields.title.value.trim() ? ["标题不能为空", "A title is needed"] : undefined,
      })),
      ...Array.from({ length: fields }, (_, index) => createElement(TextField, { key: index, label: [`字段 ${index + 1}`, `Field ${index + 1}`], value: form.fields.note })),
    ],
    save: { label: ["保存", "Save"], run: save, refuse: values => values.title.trim() ? null : ["请先写标题", "Write a title first"] },
  });
}

const open = (ground: Ground, life: Life, key: string, save: () => Promise<unknown>, fields?: number) =>
  createElement(Button, { icon: "pencil", label: ["编辑任务", "Edit task"], onPress: () => { taskDialog(ground, life, key, save, fields); } });

type Task = { readonly id: string; readonly title: string; readonly facts: Words; readonly text: Words; readonly parts: readonly Task[] };
const chapter: Task = {
  id: "chapter", title: "定稿第三章：鸻鹬类 28 个物种页", facts: ["沈以宁负责，进行中，1月9日截止。", "沈以宁 is the assignee; in progress, due 9 Jan."],
  text: ["每一页写清辨认要点、停歇时间和三张对照图。黑嘴鸥那一页等周牧远的新照片。", "Each page has the marks to know the bird by, when it rests here, and three pictures to compare. The page of the black-billed gull waits for new photos by 周牧远."],
  parts: [
    { id: "map", title: "重画崇明东滩的潮沟地图", facts: ["周牧远负责，待处理，1月4日截止。", "周牧远 is the assignee; planned, due 4 Jan."], text: ["用秋天的航拍，标出三条新潮沟。", "From the aerial pictures of autumn, with the three new creeks."], parts: [] },
    { id: "count", title: "核对 2025 年计数", facts: ["林澈负责，待验收。", "林澈 is the assignee; to accept."], text: ["和志愿者的手写表逐行对一遍。", "Line by line against the sheets of the volunteers."], parts: [] },
  ],
};
/** The page of a task: its text, its subtasks in the same window, its facts and the talk beside it. */
const task = ({ id, title, facts, text, parts }: Task): DialogSpec<object & { readonly [key: string]: never }> => ({
  key: `example-task:${id}`, title: asWritten(title), start: {}, width: "large",
  path: () => createElement(ItemLink, { to: "note", title: "崇明东滩候鸟图鉴", onOpen: () => {} }),
  tools: () => taskActions(),
  draw: form => [sentence(facts, {}), sentence(text, {}), ...parts.map(part => createElement(ItemLink, { key: part.id, to: "task", title: part.title, onOpen: () => { form.go(task(part)); } }))],
  aside: (): Child => [sentence(["沈以宁：图注的写法定了，就按第二章来。", "沈以宁: the captions follow chapter two, that is settled."], {}, "side"), sentence(["林澈：好，我今天补完前十页。", "林澈: good, I will finish the first ten pages today."], {}, "side")],
});
/** Opens a task and goes on at once, as after a press in it: to a subtask, or to the chat with an agent beside it. */
const follow = (ground: Ground, to: "go" | "beside") => {
  let form: Pick<Form<Record<string, never>>, "go" | "beside"> | null = null;
  const spec = task(chapter);
  openDialog(ground, ground.view, { ...spec, key: `example-${to}:chapter`, ...to === "beside" ? { width: "medium" as const } : {}, draw: own => { form = own; return spec.draw(own); } });
  if (to === "go") form!.go(task(chapter.parts[0]!));
  else form!.beside({ key: "example-chat:chapter", title: ["AlphainO 谈这项任务", "AlphainO on this task"], start: {}, width: "small", draw: () => [
    sentence(["林澈：第三章还缺哪些图注？", "林澈: which captions are still missing in chapter three?"], {}),
    sentence(["AlphainO：还缺 6 个，都是黑嘴鸥那一组。要我先写草稿吗？", "AlphainO: six, all in the group of the black-billed gull. Shall I draft them?"], {}),
  ] });
};

export const examples: readonly Example[] = [
  { name: ["一项任务", "A task"], shows: ["wide"], press: true, draw: () => createElement(Button, { icon: "file-text", label: ["打开任务", "Open the task"], onPress: dialog(task(chapter)) }) },
  { name: ["从任务到它的子任务，窗口不变", "From a task to its subtask, in the same window"], shows: ["followed"], press: true, draw: ground => createElement(Button, { icon: "list-tree", label: ["打开子任务", "Open the subtask"], onPress: () => { follow(ground, "go"); } }) },
  { name: ["任务和旁边的 Agent", "A task with an agent beside it"], shows: ["pair"], press: true, draw: ground => createElement(Button, { icon: "send", label: ["和 Agent 谈这项任务", "Talk to an agent about it"], onPress: () => { follow(ground, "beside"); } }) },
  { name: ["几个字段", "A few fields"], shows: ["rest"], press: true, draw: (ground, life) => open(ground, life, "example:short", async () => {}) },
  { name: ["内容比窗口长", "More than fits"], shows: ["long"], press: true, draw: (ground, life) => open(ground, life, "example:long", async () => {}, 24) },
  { name: ["别人也改了", "Changed by somebody else too"], shows: ["both"], press: true, draw: (ground, life) => createElement(Button, { icon: "pencil", label: ["编辑任务", "Edit task"], onPress: () => {
    ground.host.keep.write("draft:example:both", { values: { title: "我正在写的标题", owner: "沈以宁" }, since: { title: "以前的标题", owner: "周牧远" } });
    taskDialog(ground, life, "example:both", async () => {});
  } }) },
  { name: ["保存失败", "A save that fails"], shows: ["trouble", "restored"], press: true, draw: (ground, life) => open(ground, life, "example:fails", () => Promise.reject(new Error("offline"))) },
];
