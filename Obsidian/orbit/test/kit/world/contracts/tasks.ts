import { collection, contract, day, each, fact, flag, gift, key, long, maybe, one, operation, set, shape, text, views, whole, type Type } from "../../../../src/kernel/index.ts";

const title = text(300), date: Type<string> = day();
const status = one("open", "doing", "done", "dropped");
const people = set(text(80));
const ref = text(200);

export const tasks = collection({ id: "tasks", feature: "task.records", key: { id: key("task") as Type<string> }, fields: {
  title, status, due: maybe(date), people: each(text(80), 10000), waitsFor: each(ref, 10000), parent: maybe(ref), accepted: maybe(text(80)), body: long(200_000),
} });

export const created = fact(tasks, change => change.made);
export const completed = fact(tasks, change => change.set.status === "done");

export const createTask = operation({
  name: "tasks.create", does: "write", feature: "task.create", words: { en: "New task", zh: "新建任务" },
  input: shape({ title, private: maybe(flag()), due: maybe(date), people: maybe(people), parent: maybe(ref), body: maybe(text(200_000)) }), output: shape({ id: ref }),
});
export const changeTask = operation({
  name: "tasks.change", does: "write", feature: "task.edit", words: { en: "Change a task", zh: "修改任务" },
  input: shape({ id: ref, title: maybe(title), status: maybe(status), due: maybe(date), people: maybe(people), waitsFor: maybe(set(ref)), body: maybe(text(200_000)) }),
});
export const moveBranch = operation({
  name: "tasks.move", does: "write", feature: "task.move", words: { en: "Move a task with everything below it", zh: "移动任务及其子任务" },
  input: shape({ id: ref, parent: maybe(ref), due: maybe(date) }), output: shape({ moved: whole(0, 10_000) }),
});
export const deleteTask = operation({
  name: "tasks.delete", does: "write", feature: "task.delete", words: { en: "Delete a task", zh: "删除任务" }, input: shape({ id: ref }),
});
export const acceptTask = operation({
  name: "tasks.accept", does: "write", who: "person", feature: "task.accept", words: { en: "Accept the work", zh: "验收" }, input: shape({ id: ref }),
});
export const findTasks = operation({
  name: "tasks.find", does: "read", feature: "task.find", words: { en: "Find tasks", zh: "查找任务" },
  input: shape({ words: maybe(text(200)), status: maybe(status), most: maybe(whole(1, 500)) }),
  output: shape({ found: set(ref) }),
});

export const takeOverTasks = operation({
  name: "tasks.takeOver", does: "write", feature: "task.take-over", words: { en: "Take over an old task page", zh: "接管旧任务页" },
  input: shape({ id: ref, title, status, due: maybe(date), people, parent: maybe(ref), by: maybe(ref), at: maybe(ref), previous: maybe(text(20)), private: maybe(flag()) }),
  output: shape({ taken: whole(0, 1) }),
});

export const taskPart = contract({
  id: "tasks", words: { en: "Tasks", zh: "任务" },
  collections: [tasks],
  operations: { createTask, changeTask, moveBranch, deleteTask, acceptTask, findTasks, takeOverTasks },
  settings: { showDone: { type: one("yes", "no"), agent: "asks", normal: "no", feature: "task.show-done", words: { en: "Show finished tasks", zh: "显示已完成的任务" } },
    page: { type: one("yes", "no"), agent: "asks", normal: "yes", feature: "task.page", words: { en: "Keep a readable page of all tasks", zh: "保留一份可直接阅读的任务页" } } },
  gives: [gift(views, "tasks.board", { words: { en: "Tasks", zh: "任务" }, icon: "square-check", place: "main" }, "task.board")],
  skill: "Create a task with tasks.create. Look for one with tasks.find first, so that nothing stands twice.",
});
