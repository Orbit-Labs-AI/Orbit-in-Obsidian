import { projects } from "../../contracts/project.ts";
import { itemSource, itemTimes } from "../../contracts/search.ts";
import type { Context } from "../../kernel/index.ts";
import { batches } from "../../shared/search/types.ts";

export function foundProjects(context: Context) {
  return itemSource(context, [projects], async function* (eye, scope) {
    for (const rows of batches(eye.all(projects, scope === "shared" ? scope : undefined))) {
      const about = await eye.texts(projects, rows.filter(row => row.about.length).map(row => row.key), "about");
      for (const row of rows) {
        const text = about.get(row.key);
        if (row.about.length && text === undefined) continue;
        yield {
          item: row.key, title: row.name, ...itemTimes(row.$),
          ...(row.archived && { state: { zh: "已归档", en: "Archived" } }),
          texts: [...(text ? [{ at: "about", text }] : []), ...row.formerNames.map(name => ({ at: "formerNames", text: name }))],
          properties: { archived: [String(row.archived)] },
        };
      }
    }
  });
}
