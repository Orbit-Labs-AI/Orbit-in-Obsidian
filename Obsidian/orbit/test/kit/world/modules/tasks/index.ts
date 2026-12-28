import { tasks, taskPart } from "../../contracts/tasks.ts";
import { implement, Refusal, type Rec, type Tx } from "../../../../../src/kernel/index.ts";
import { keepPage } from "../../shared/page.ts";
import { takeOver } from "../../shared/take-over.ts";
import { readOldPage } from "./old.ts";
import { isTaskLine, taskPage } from "./page.ts";

type Task = Rec<typeof tasks>;
export interface Board { show(rows: readonly Task[]): void }

function* below(tx: Tx, id: string): Iterable<string> {
  const children = Map.groupBy(tx.all(tasks), task => task.parent), seen = new Set<string>();
  for (const next = [id]; next.length;) {
    const at = next.pop()!;
    if (seen.has(at)) continue;
    seen.add(at);
    yield at;
    next.push(...(children.get(at) ?? []).map(task => task.id));
  }
}

export default implement(taskPart, context => {
  if (context.setting("page") === "yes") keepPage(context, { path: "Tasks.md", of: tasks, isOwn: isTaskLine, write: async rows => taskPage(rows, await context.texts(tasks, rows.filter(task => task.body).map(task => task.id), "body")) });
  return {
  operations: {
    createTask: { do(tx, { people, ...values }) {
      if (values.parent) tx.need(tasks, values.parent);
      return { id: tx.add(tasks, { ...values, status: "open", people: people ?? [], waitsFor: [], old: {} }) };
    } },
    changeTask: { do: (tx, { id, ...patch }) => tx.put(tasks, id, patch) },
    moveBranch: { do(tx, { id, parent, due }) {
      tx.need(tasks, id);
      const branch = [...below(tx, id)];
      if (parent && branch.includes(parent)) throw new Refusal("invalid", "a task cannot stand below itself", { path: "parent" });
      if (parent) tx.need(tasks, parent);
      tx.put(tasks, id, { parent: parent ?? null });
      if (due) for (const one of branch) tx.put(tasks, one, { due });
      return { moved: branch.length };
    } },
    deleteTask: { do: (tx, { id }) => tx.remove(tasks, id) },
    acceptTask: { do: (tx, { id }) => {
      if (tx.need(tasks, id).status !== "done") throw new Refusal("invalid", "only finished work can be accepted");
      tx.put(tasks, id, { accepted: tx.by.person });
    } },
    takeOverTasks: { do(tx, { page }) {
      const { tasks: found, unread } = readOldPage(page);
      return { taken: found.filter(({ id, ...values }) => takeOver(tx, tasks, id, values, { waitsFor: [] })).length, unread };
    } },
    findTasks: { do(tx, { words, status, most = 100 }) {
      const wanted = words?.toLowerCase(), found: string[] = [];
      for (const task of tx.all(tasks)) {
        if (found.length === most) break;
        if ((!status || task.status === status) && (!wanted || task.title.toLowerCase().includes(wanted))) found.push(task.id);
      }
      return { found };
    } },
  },
  views: {
    "tasks.board": (screen: Board, stay) => stay.live(tasks, {
      where: task => task.status !== "done" || context.setting("showDone") === "yes",
      order: (a, b) => a.title < b.title ? -1 : 1,
      limit: 200,
    }, rows => screen.show(rows)),
  },
  };
});
