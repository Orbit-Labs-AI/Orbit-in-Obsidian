const STATUS: Readonly<Record<string, "open" | "doing" | "done" | "dropped">> = { backlog: "open", todo: "open", "in-progress": "doing", "in-review": "doing", done: "done", canceled: "dropped" };
const SECTION = /^## .+ <!-- orbit-status-section:([a-z-]+) -->$/, BEGIN = /^<!-- orbit-task:(\{.*\}) -->$/, BOX = /^- \[[^\]]\] (.*) \^orbit-([0-9a-f-]{36})\s*$/;
export interface OldTask { readonly by?: string; readonly at?: string; readonly id: string; readonly title: string; readonly status: "open" | "doing" | "done" | "dropped"; readonly due?: string; readonly people: readonly string[]; readonly parent?: string }

export function readOldPage(page: string): { readonly tasks: OldTask[]; readonly unread: number } {
  const tasks: OldTask[] = [];
  let status = "todo", data: Record<string, any> | undefined, unread = 0;
  for (const line of page.split(/\r?\n/)) {
    const section = SECTION.exec(line)?.[1], begin = BEGIN.exec(line)?.[1], box = data && BOX.exec(line);
    if (section) status = section;
    if (begin) try { data = JSON.parse(begin); } catch { data = undefined; unread++; }
    if (!box || !data || box[2] !== data["id"]) continue;
    tasks.push({
      ...(data["createdBy"] && { by: data["createdBy"] }), ...(data["createdAt"] && { at: data["createdAt"] }), id: data["id"], title: data["title"] ?? box[1], status: STATUS[status] ?? "open", people: [...data["assignees"] ?? []].sort(),
      ...(data["due"] ? { due: data["due"] } : {}), ...(data["parentId"] ? { parent: data["parentId"] } : {}),
    });
    data = undefined;
  }
  return { tasks, unread };
}
