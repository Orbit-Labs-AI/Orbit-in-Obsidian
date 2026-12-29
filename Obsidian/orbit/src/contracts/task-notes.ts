import { day, flag, key, list, maybe, one, operation, orNull, shape, text, whole } from "../kernel/index.ts";

export const writePage = operation({
  id: "task.write-page", feature: "task.readable-copy", does: "reach", agent: "may", resumes: true,
  name: { zh: "更新任务页", en: "Update the readable task page" },
  what: { zh: "在 Orbit/Tasks.md 的标记之间更新共享任务和评论。", en: "Update shared tasks and comments between the marks in Orbit/Tasks.md." },
  input: shape({}),
  says: (_, language) => language === "zh" ? "更新 Orbit/Tasks.md" : "Update Orbit/Tasks.md",
});

export const replacePage = operation({
  id: "task.replace-page", feature: "task.comments-copy", does: "reach", agent: "never",
  name: { zh: "替换已核对的任务页内容", en: "Replace the reviewed part of the task page" },
  what: { zh: "确认舍弃标记内的手写内容。如果内容又有变化，就不替换。", en: "Discard hand edits between the marks only if they still match the reviewed text." },
  input: shape({ review: text(40, { zh: "核对时标记内文字的指纹", en: "Fingerprint of the marked words when reviewed" }) }),
  says: (_, language) => language === "zh" ? "舍弃 Orbit/Tasks.md 标记内的手写内容" : "Discard manual edits between the marks in Orbit/Tasks.md",
});

const file = key("file", { zh: "笔记编号", en: "The lasting key of the note" });
const at = text(40, { zh: "读取时这一行的指纹", en: "Fingerprint of the line as read" });
const box = shape({
  at, title: text(2_000), ticked: flag(), repeats: flag(), priority: one(["none", "low", "medium", "high", "urgent"]),
  due: orNull(day()), names: list(text(80), 100), parent: orNull(key("task")),
});
export const checkboxes = operation({
  id: "task.checkboxes", feature: "task.checkbox-signs", does: "reach", agent: "may",
  name: { zh: "读取笔记中的复选框", en: "Read checkboxes in a note" },
  what: { zh: "按原文顺序列出普通复选框，不包含任务行。", en: "List plain checkboxes in note order, excluding task lines." },
  input: shape({ file, marked: maybe(flag()), after: maybe(whole(0, 1_000_000)) }),
  output: shape({ rows: list(box, 100), more: orNull(whole(1, 1_000_000)) }),
  says: ({ file }, language, name) => language === "zh" ? "查看复选框：" + name(file) : "Read checkboxes in " + name(file),
});
export const updateCheckbox = operation({
  id: "task.update-checkbox", feature: "task.checkbox", does: "reach", agent: "may", resumes: true,
  name: { zh: "更改复选框", en: "Change a checkbox" },
  what: { zh: "只改一个普通复选框的勾选或文字。重复项交给 Tasks 插件。", en: "Tick or reword one plain checkbox. The Tasks plugin alone handles repetition." },
  input: shape({ file, at, ticked: maybe(flag()), words: maybe(text(2_000)) }),
  says: ({ file, words }, language, name) => (language === "zh" ? "更改复选框：" : "Change a checkbox in ") + name(file) + (words ? ": " + words : ""),
});
export const noteOperations = { writePage, replacePage, checkboxes, updateCheckbox };
