import { collection, contract, day, each, event, flag, key, long, maybe, one, operation, set, setting, shape, text, view, whole, writes, type Type } from "../../../../src/kernel/index.ts";
import { called } from "./called.ts";

const title = text(300), date: Type<string> = day();
const status = one(["open", "doing", "done", "dropped"]);
const people = set(text(80));
const ref = text(200);

export const tasks = collection({ id: "tasks", feature: "task.records", key: { id: key("task") as Type<string> }, fields: {
  title, status, due: maybe(date), people: each(text(80), 10000), waitsFor: each(ref, 10000), parent: maybe(ref), accepted: maybe(text(80)), body: long(200_000),
} });

export const created = event({ id: "tasks.created", feature: "task.create", name: { en: "Task created", zh: "已新建任务" }, of: tasks, is: "created" });
export const completed = event({ id: "tasks.completed", feature: "task.edit", name: { en: "Task completed", zh: "已完成任务" }, of: tasks, is: "changed", fields: ["status"], to: { status: ["done"] } });

export const createTask = operation({
  id: "tasks.create", does: "write", agent: "may", feature: "task.create", ...called("New task", "新建任务"),
  input: shape({ title, private: maybe(flag()), due: maybe(date), people: maybe(people), parent: maybe(ref), body: maybe(text(200_000)) }), output: shape({ id: ref }),
  writes: [writes(tasks, { create: true })],
});
export const changeTask = operation({
  id: "tasks.change", does: "write", agent: "may", feature: "task.edit", ...called("Change a task", "修改任务"),
  input: shape({ id: ref, title: maybe(title), status: maybe(status), due: maybe(date), people: maybe(people), waitsFor: maybe(set(ref)), body: maybe(text(200_000)) }),
  writes: [writes(tasks, { fields: ["title", "status", "due", "people", "waitsFor", "body"] })],
});
export const moveBranch = operation({
  id: "tasks.move", does: "write", agent: "may", feature: "task.move", ...called("Move a task with everything below it", "移动任务及其子任务"),
  input: shape({ id: ref, parent: maybe(ref), due: maybe(date) }), output: shape({ moved: whole(0, 10_000) }),
  writes: [writes(tasks, { fields: ["parent", "due"] })],
});
export const deleteTask = operation({
  id: "tasks.delete", does: "write", agent: "may", feature: "task.delete", ...called("Delete a task", "删除任务"), writes: [writes(tasks, { delete: true })], input: shape({ id: ref }),
});
export const acceptTask = operation({
  id: "tasks.accept", does: "write", agent: "never", feature: "task.accept", ...called("Accept the work", "验收"), writes: [writes(tasks, { fields: ["accepted"] })], input: shape({ id: ref }),
});
export const findTasks = operation({
  id: "tasks.find", does: "read", agent: "may", feature: "task.find", ...called("Find tasks", "查找任务"),
  input: shape({ words: maybe(text(200)), status: maybe(status), most: maybe(whole(1, 500)) }),
  output: shape({ found: set(ref) }),
});

export const takeOverTasks = operation({
  id: "tasks.takeOver", does: "write", agent: "may", feature: "task.take-over", ...called("Take over an old task page", "接管旧任务页"),
  input: shape({ id: ref, title, status, due: maybe(date), people, parent: maybe(ref), by: maybe(ref), at: maybe(ref), previous: maybe(text(20)), private: maybe(flag()) }),
  output: shape({ taken: whole(0, 1) }), writes: [writes(tasks, { create: true, fields: ["title", "status", "due", "people", "parent"] })],
});

const yesOrNo = one(["yes", "no"]);
export const showDone = setting({ id: "tasks.showDone", feature: "task.show-done", agent: "asks", type: yesOrNo, normal: "no", for: "person", level: "main", name: { en: "Show finished tasks", zh: "显示已完成的任务" }, what: { en: "Show finished tasks", zh: "显示已完成的任务" }, says: { yes: { en: "shown", zh: "显示" }, no: { en: "hidden", zh: "不显示" } } });
export const keepsPage = setting({ id: "tasks.page", feature: "task.page", agent: "asks", type: yesOrNo, normal: "yes", for: "person", level: "main", name: { en: "Keep a readable page of all tasks", zh: "保留一份可直接阅读的任务页" }, what: { en: "Keep a readable page of all tasks", zh: "保留一份可直接阅读的任务页" }, says: { yes: { en: "kept", zh: "保留" }, no: { en: "not kept", zh: "不保留" } } });
export const taskBoard = view({ id: "tasks.board", feature: "task.board", name: { en: "Tasks", zh: "任务" }, icon: "square-check", place: "main" });

export const taskPart = contract({
  id: "tasks", name: { en: "Tasks", zh: "任务" },
  collections: [tasks], events: [created, completed],
  operations: { createTask, changeTask, moveBranch, deleteTask, acceptTask, findTasks, takeOverTasks },
  settings: [showDone, keepsPage],
  gives: [taskBoard],
  skill: "Create a task with tasks.create. Look for one with tasks.find first, so that nothing stands twice.",
});
