import { projects } from "../../contracts/project.ts";
import { TaskIndex } from "../../shared/tasks.ts";
import { statuses, tasks } from "../../contracts/task.ts";
import { itemSource, itemTimes } from "../../contracts/search.ts";
import type { Context } from "../../kernel/index.ts";
import { batches } from "../../shared/search/types.ts";

export function foundTasks(context: Context) {
  return itemSource(context, [tasks, projects], async function* (eye, scope) {
    const shared = scope === "shared" ? scope : undefined;
    const index = new TaskIndex(eye.all(tasks, shared), { today: "" });
    const names = new Map([...eye.all(projects, shared)].map(row => [row.key, row.name]));
    for (const rows of batches(index.rows.values())) {
      const descriptions = await eye.texts(tasks, rows.filter(row => row.description.length).map(row => row.key), "description");
      for (const row of rows) {
        const description = descriptions.get(row.key);
        if (row.description.length && description === undefined) continue;
        const key = index.project(row.key), project = key && names.get(key);
        yield {
          item: row.key, title: row.title, ...itemTimes(row.$), ...(project && { where: project }),
          state: row.archived ? { zh: "已归档", en: "Archived" } : statuses[row.status],
          texts: description ? [{ at: "description", text: description }] : [],
          properties: { ...(project && { project: [project] }), status: [row.status], priority: [row.priority], tags: row.tags, archived: [String(row.archived)] },
        };
      }
    }
  });
}
