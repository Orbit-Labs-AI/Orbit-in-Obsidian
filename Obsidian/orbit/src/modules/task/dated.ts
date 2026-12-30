import type { Dated, DatedSource } from "../../contracts/calendar.ts";
import { act } from "../../contracts/detail.ts";
import { projects } from "../../contracts/project.ts";
import { tasks, updateTask, type Task, type TaskKey } from "../../contracts/task.ts";
import type { Look } from "../../kernel/index.ts";
import { acceptorOf, type Held } from "../../shared/held.ts";
import { closed, TaskIndex } from "../../shared/tasks.ts";
import { belongs } from "./read.ts";
import { rights } from "./rights.ts";
import type { Work } from "./work.ts";

/** A task is up to whoever has it, and as long as nobody has it, to whoever will accept it. */
export const isUpTo = (held: Held, person: string) => held.assignees.length ? held.assignees.some(one => one.to === "person" && one.person === person) : acceptorOf(held) === person;
const named = (look: Look, key: string) => { const name = look.nameOf(key); return name === key ? null : name; };

export const datedTasks = (work: Work): DatedSource => ({
  read(look, { from, to, today, late, undated, visibility }) {
    const { context } = work, solo = context.workspace.kind === "solo", found: Dated[] = [];
    const index = visibility
      ? new TaskIndex<Task, Task>(work.rows(look, visibility), { today: work.today })
      : work.index(look, [], look.by.person !== context.me ? "shared" : undefined);
    const shared = visibility && new Map(Array.from(look.all(projects, visibility), project => [project.key, project]));
    function* rows() {
      yield* index.rows.values();
      if (visibility && !look.by.agent && look.by.person === context.me) for (const row of look.all(tasks)) if (row.$.private) yield row;
    }
    for (const row of rows()) {
      const day = row.due ?? row.start, over = closed(row), isLate = late && !over && row.due !== null && row.due < today;
      if (row.archived || row.status === "canceled" || (day ? !isLate && (day < from || day > to) : over || !undated)) continue;
      const key = index.project(row.key) ?? row.project;
      const project = shared ? key && shared.get(key) : belongs(row, index, look);
      const parent = row.parent && (shared ? index.rows.get(row.parent)?.title : named(look, row.parent));
      found.push({
        item: row.key, sort: row.due || !row.start ? "due" : "start", day, time: null, title: row.title,
        under: parent ?? project?.name ?? null, project: project?.key ?? null, mark: row.status, over,
        private: row.$.private, ...(row.repeat && row.due && !over && { repeat: row.repeat }), mine: solo || isUpTo(rights(context, look, look.by, row, false, work.identity).held, look.by.person), revision: row.$.revision,
      });
    }
    return found;
  },
  move({ item, sort, revision }, to, stay) {
    const row = stay.get(tasks, item as TaskKey);
    if (!row || !revision) return { zh: "任务已改变，请重新查看", en: "The task changed. Check it again." };
    const start = row.start && row.start > to ? { start: to } : {};
    return act(updateTask, { tasks: [row.key], set: sort === "start" ? { start: to } : { due: to, ...start } }, [revision]);
  },
});
