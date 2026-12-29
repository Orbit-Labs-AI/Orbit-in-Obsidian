import { operation, shape, text } from "../kernel/index.ts";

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

export const noteOperations = { writePage, replacePage };
