import { keepsPage, showDone, tasks, taskPart } from "../../contracts/tasks.ts";
import { implement, Refusal, type Rec, type Tx } from "../../../../../src/kernel/index.ts";
import { keepPage } from "../../shared/page.ts";
import { taskPage } from "./page.ts";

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
  if (context.setting(keepsPage) === "yes") keepPage(context, { path: "Tasks.md", of: tasks, write: async rows => taskPage(rows, await context.texts(tasks, rows.filter(task => task.body.length).map(task => task.id), "body")) });
  return {
  operations: {
    createTask(tx, { people, private: mine = false, ...values }) {
      if (values.parent) tx.need(tasks, values.parent);
      return { id: tx.create(tasks, { ...values, status: "open", people: people ?? [] }, { private: mine }) };
    },
    changeTask(tx, { id, people, waitsFor, ...patch }) {
      const before = tx.need(tasks, id);
      const members = (old: readonly string[], next: readonly string[]) => {
        const had = new Set(old), want = new Set(next);
        return { add: next.filter(name => !had.has(name)), remove: old.filter(name => !want.has(name)) };
      };
      tx.change(tasks, id, { ...patch, ...(people && { people: members(before.people, people) }), ...(waitsFor && { waitsFor: members(before.waitsFor, waitsFor) }) });
    },
    moveBranch(tx, { id, parent, due }) {
      tx.need(tasks, id);
      const branch = [...below(tx, id)];
      if (parent && branch.includes(parent)) throw new Refusal("invalid", "a task cannot stand below itself", { path: "parent" });
      if (parent) tx.need(tasks, parent);
      tx.change(tasks, id, { parent: parent ?? null });
      if (due) for (const one of branch) tx.change(tasks, one, { due });
      return { moved: branch.length };
    },
    deleteTask(tx, { id }) { tx.delete(tasks, id); },
    acceptTask(tx, { id }) {
      if (tx.need(tasks, id).status !== "done") throw new Refusal("invalid", "only finished work can be accepted");
      tx.change(tasks, id, { accepted: tx.by.person });
    },
    takeOverTasks(tx, { id, by, at, previous, private: mine = false, ...values }) {
      const result = tx.takeOver(tasks, id, { from: "team/tasks", place: "Tasks.md", ...((by || at) && { made: { ...(by && { by: { person: by } }), ...(at && { at }) } }), ...(previous && { previous }), values }, undefined, mine);
      return { taken: Number(result === "taken") };
    },
    findTasks({ words, status, most = 100 }, eye) {
      const wanted = words?.toLowerCase(), found: string[] = [];
      for (const task of eye.all(tasks)) {
        if (found.length === most) break;
        if ((!status || task.status === status) && (!wanted || task.title.toLowerCase().includes(wanted))) found.push(task.id);
      }
      return { found };
    },
  },
  gives: {
    "tasks.board": (screen, stay) => { stay.live(tasks, {
      where: task => task.status !== "done" || context.setting(showDone) === "yes",
      order: (a, b) => a.title < b.title ? -1 : a.title > b.title ? 1 : 0,
      limit: 200,
    }, rows => (screen.input as Board).show(rows)); },
  },
  };
});
