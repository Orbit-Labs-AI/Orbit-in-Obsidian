import { createElement } from "preact";
import type { Example, Ground } from "../../component.ts";
import type { Life } from "../../life.ts";
import type { Words } from "../../words.ts";
import { IconButton } from "../icon-button/icon-button.ts";
import { TextField } from "../text-field/text-field.ts";
import { openDialog } from "./dialog.ts";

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
  createElement(IconButton, { icon: "pencil", label: ["编辑任务", "Edit task"], words: "shown", onPress: () => { taskDialog(ground, life, key, save, fields); } });

export const examples: readonly Example[] = [
  { name: ["几个字段", "A few fields"], shows: ["rest"], press: true, draw: (ground, life) => open(ground, life, "example:short", async () => {}) },
  { name: ["内容比窗口长", "More than fits"], shows: ["long"], press: true, draw: (ground, life) => open(ground, life, "example:long", async () => {}, 24) },
  { name: ["别人也改了", "Changed by somebody else too"], shows: ["both"], press: true, draw: (ground, life) => createElement(IconButton, { icon: "pencil", label: ["编辑任务", "Edit task"], words: "shown", onPress: () => {
    ground.host.keep.write("draft:example:both", { values: { title: "我正在写的标题" }, since: { title: "以前的标题" } });
    taskDialog(ground, life, "example:both", async () => {});
  } }) },
  { name: ["保存失败", "A save that fails"], shows: ["trouble", "restored"], press: true, draw: (ground, life) => open(ground, life, "example:fails", () => Promise.reject(new Error("offline"))) },
];
