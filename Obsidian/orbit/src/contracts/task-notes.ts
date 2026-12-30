import { day, flag, key, list, maybe, one, operation, orNull, shape, text, whole, type Revision } from "../kernel/index.ts";

export const writePage = operation({
  id: "task.write-page", feature: "task.readable-copy", does: "reach", stays: "here", agent: "may", resumes: true,
  name: { zh: "更新任务页", en: "Update the readable task page" },
  what: { zh: "在 Orbit-Ob/Tasks.md 的标记之间更新共享任务和评论。", en: "Update shared tasks and comments between the marks in Orbit-Ob/Tasks.md." },
  input: shape({}),
  says: (_, language) => language === "zh" ? "更新 Orbit-Ob/Tasks.md" : "Update Orbit-Ob/Tasks.md",
});

export const file = key("file", { zh: "笔记编号", en: "The lasting key of the note" });
export const at = text(40, { zh: "读取时这一行的指纹", en: "Fingerprint of the line as read" });
const position = whole(0, 1_000_000_000, { en: "Start of the line in the note", zh: "这一行在笔记中的起始位置" });
const checkbox = {
  at, position, flipped: text(40, { en: "Fingerprint after toggling only the checkbox", zh: "只切换勾选状态后的行指纹" }), title: text(2_000), ticked: flag(), repeats: flag(), priority: one(["none", "low", "medium", "high", "urgent"]),
  due: orNull(day()), names: list(text(80), 100), parent: orNull(key("task")),
} as const;
const box = shape(checkbox);
export const listCheckboxes = operation({
  id: "task.list-checkboxes", feature: "task.checkbox", does: "reach", stays: "here", agent: "may",
  name: { zh: "列出已登记笔记中的复选框", en: "List checkboxes in registered notes" },
  what: { zh: "按需读取一页。即使这一页为空，只要 more 不为空就还有笔记可查。", en: "Read one bounded page. Even on an empty page, a non-null more means there are notes left to read." },
  input: shape({ marked: maybe(flag()), after: maybe(text(300)) }),
  output: shape({
    rows: list(shape({ file, ...checkbox }), 100), more: orNull(text(300)),
    read: whole(0, 1_000_000, { zh: "到这一页为止读过几篇笔记", en: "How many notes have been read up to this page" }), notes: whole(0, 1_000_000, { zh: "一共几篇", en: "How many there are" }),
  }),
  says: (_, language) => language === "zh" ? "列出笔记中的复选框" : "List checkboxes in notes",
});
export const checkboxes = operation({
  id: "task.checkboxes", feature: "task.checkbox-signs", does: "reach", stays: "here", agent: "may",
  name: { zh: "读取笔记中的复选框", en: "Read checkboxes in a note" },
  what: { zh: "按原文顺序列出普通复选框，不包含任务行。", en: "List plain checkboxes in note order, excluding task lines." },
  input: shape({ file, marked: maybe(flag()), after: maybe(whole(0, 1_000_000)) }),
  output: shape({ rows: list(box, 100), more: orNull(whole(1, 1_000_000)) }),
  says: ({ file }, language, name) => language === "zh" ? "查看复选框：" + name(file) : "Read checkboxes in " + name(file),
});
export const updateCheckbox = operation({
  id: "task.update-checkbox", feature: "task.checkbox", does: "reach", stays: "here", agent: "may", resumes: true,
  name: { zh: "修改复选框", en: "Change a checkbox" },
  what: { zh: "只改一个普通复选框的勾选或文字。重复项交给 Tasks 插件。", en: "Tick or reword one plain checkbox. The Tasks plugin alone handles repetition." },
  input: shape({ file, at, position: maybe(position), ticked: maybe(flag()), words: maybe(text(2_000)) }),
  says: ({ file, words }, language, name) => (language === "zh" ? "修改复选框：" : "Change a checkbox in ") + name(file) + (words ? ": " + words : ""),
  saysField: "words",
});
const task = key("task");
export const writeLine = operation({
  id: "task.write-line", feature: "task.minimal-rewrite", does: "reach", stays: "here", agent: "may", resumes: true,
  name: { zh: "把任务写回原文", en: "Update the task line" },
  what: { zh: "只写回可唯一识别且未被改写的任务行。", en: "Only write a unique task line whose previous text still matches." },
  input: shape({ task }),
  output: shape({ line: one(["written", "missing-id", "duplicate-id", "changed"]) }),
  says: ({ task }, language, name) => (language === "zh" ? "更新原文：" : "Update the line for ") + name(task),
});
export const readSource = operation({
  id: "task.open-source", feature: "task.open-source", does: "reach", stays: "here", agent: "may",
  name: { zh: "查看任务原文", en: "Show the original passage of a task" },
  what: { zh: "按笔记编号查找原文。笔记仍可读而任务行已消失时，显示原来的文字。", en: "Find the note by its key. If the line is gone and the note remains readable, show the original words." },
  input: shape({ task }),
  output: shape({ at: orNull(at), path: orNull(text(1_100)), line: orNull(whole(0, 10_000_000)), words: text(2_000),
    state: one(["here", "changed", "missing-id", "duplicate-id", "gone"]) }),
  says: ({ task }, language, name) => (language === "zh" ? "查看原文：" : "Read the passage for ") + name(task),
});
export const reconcileNote = operation({
  id: "task.check-line", feature: "task.hand-edit", does: "reach", stays: "here", agent: "may",
  name: { zh: "核对手动勾选的任务", en: "Check a tick made in a note" },
  what: { zh: "只把原文中新勾选的任务提交验收，不自动验收、取消勾选或改写任务。", en: "A new tick submits the task. Never accept, reopen or retitle it automatically." },
  input: shape({ file }),
  says: ({ file }, language, name) => (language === "zh" ? "核对勾选：" : "Check ticks in ") + name(file),
});
export const takeLine = operation({
  id: "task.take-line", feature: "task.hand-edit", does: "reach", agent: "never",
  name: { zh: "采用原文的修改", en: "Use the changes from the note" },
  what: { zh: "核对原文后，将新标题或取消勾选的状态用于任务。", en: "Confirm the new title or an untick after checking the changed line." },
  input: shape({ task, at, revision: text<Revision>(1_600) }),
  says: ({ task }, language, name) => (language === "zh" ? "采用原文的修改：" : "Use the reviewed changes for ") + name(task),
});
export const makeNoteTask = operation({
  id: "task.make-note", feature: "task.document-task", does: "reach", stays: "here", agent: "may", resumes: true,
  name: { zh: "把整篇笔记作为任务", en: "Make the whole note a task" },
  what: { zh: "保留正文和属性，只添加任务标记。正文的复选框仍是清单。", en: "Keep the body and properties, adding only the task marker. The checkboxes in the body remain its checklist." },
  input: shape({
    file, since: maybe(text(40, { en: "The reviewed note version from docmodel.get. Refuse if the note changed.", zh: "核对过的笔记版本，由 docmodel.get 返回。笔记有变化时拒绝转换。" })),
  }), output: shape({ task }),
  refuses: { changed: { en: "The note changed. Review it again.", zh: "笔记已更改，请重新核对。" } },
  says: ({ file }, language, name) => (language === "zh" ? "把这篇笔记作为任务：" : "Make a task of ") + name(file),
});
export const noteOperations = { makeNoteTask, listCheckboxes, takeLine, writePage, checkboxes, updateCheckbox, writeLine, readSource, reconcileNote };
