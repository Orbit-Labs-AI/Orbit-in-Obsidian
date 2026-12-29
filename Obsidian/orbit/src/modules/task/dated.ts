import type { Dated, DatedSource } from "../../contracts/calendar.ts";
import { act } from "../../contracts/detail.ts";
import { tasks, updateTask, type TaskKey } from "../../contracts/task.ts";
import type { Look } from "../../kernel/index.ts";
import { acceptorOf, type Held } from "../../shared/held.ts";
import { closed } from "../../shared/tasks.ts";
import { belongs } from "./read.ts";
import { rights } from "./rights.ts";
import type { Work } from "./work.ts";

/** A task is up to whoever has it, and as long as nobody has it, to whoever will accept it. */
export const isUpTo = (held: Held, person: string) => held.assignees.length ? held.assignees.some(one => one.to === "person" && one.person === person) : acceptorOf(held) === person;
const named = (look: Look, key: string) => { const name = look.nameOf(key); return name === key ? null : name; };

export const datedTasks = (work: Work): DatedSource => ({
  read(look, { from, to, today, late, undated, visibility }) {
    const { context } = work, solo = context.workspace.kind === "solo", index = work.index(look, [], look.by.person !== context.me ? "shared" : visibility), found: Dated[] = [];
    for (const row of index.rows.values()) {
      const day = row.due ?? row.start, over = closed(row), isLate = late && !over && row.due !== null && row.due < today;
      if (row.archived || row.status === "canceled" || (day ? !isLate && (day < from || day > to) : over || !undated)) continue;
      const project = belongs(row, index, look);
      found.push({
        item: row.key, sort: row.due || !row.start ? "due" : "start", day, time: null, title: row.title,
        under: (row.parent && named(look, row.parent)) ?? project?.name ?? null, project: project?.key ?? null, mark: row.status, over,
        private: row.$.private, ...(row.repeat && row.due && !over && { repeat: row.repeat }), mine: solo || isUpTo(rights(context, look, look.by, row).held, look.by.person), revision: row.$.revision,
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
