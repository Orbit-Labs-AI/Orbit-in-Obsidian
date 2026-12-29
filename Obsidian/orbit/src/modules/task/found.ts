import { statuses, tasks } from "../../contracts/task.ts";
import { itemSource, itemTimes } from "../../contracts/search.ts";
import type { Context } from "../../kernel/index.ts";
import { batches } from "../../shared/search/types.ts";

export function foundTasks(context: Context) {
  return itemSource(context, [tasks], async function* (eye, scope) {
    for (const rows of batches(eye.all(tasks, scope === "shared" ? scope : undefined))) {
      const descriptions = await eye.texts(tasks, rows.filter(row => row.description.length).map(row => row.key), "description");
      for (const row of rows) {
        const description = descriptions.get(row.key);
        if (row.description.length && description === undefined) continue;
        yield {
          item: row.key, title: row.title, ...itemTimes(row.$), state: statuses[row.status],
          texts: description ? [{ at: "description", text: description }] : [],
          properties: { status: [row.status], priority: [row.priority], tags: row.tags, archived: [String(row.archived)] },
        };
      }
    }
  });
}
