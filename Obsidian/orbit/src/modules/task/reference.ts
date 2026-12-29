import { archiveTask, deleteTask, tasks, type TaskField, type TaskKey } from "../../contracts/task.ts";
import type { Reference, References } from "../../contracts/reference.ts";
import type { Context } from "../../kernel/index.ts";
import { identities } from "../../shared/held.ts";
import { mayChangeTask } from "./rights.ts";
import { changed } from "./work.ts";

export function taskReferences(context: Context): References {
  const who = identities(context.workspace.kind, context.me, context.device);
  return (keys, look, action) => {
    const found: Reference[] = [];
    if (!keys.length) return found;
    const matches = new Set<string>(keys);
    const solo = context.workspace.kind === "solo" && look.by.person === context.me;
    const actor = { ...look.by, device: context.device, maintains: solo, solo };
    const written = (key: TaskKey) => (field: TaskField, member?: string) => look.wrote(tasks, key, field, member);
    for (const row of look.all(tasks)) {
      const files = row.home ? [row.home.file, ...row.files] : row.files;
      if (!files.some(file => matches.has(file))) continue;
      const change = {
        key: row.key, before: row, who, wrote: written(row.key),
        other(of: typeof tasks, key: TaskKey) {
          const before = look.get(of, key);
          return before ? { before, wrote: written(key) } : null;
        },
      };
      const allowed = action === "delete" ? mayChangeTask({ ...change, is: "delete" }, actor)
        : mayChangeTask({ ...change, is: "change", field: "archived", old: row.archived, new: true }, actor);
      found.push({
        id: row.key, title: { en: `Task: ${row.title}`, zh: `任务：${row.title}` }, revisions: [row.$.revision],
        keep: !allowed.yes || row.archived || !!row.$.open.length || files.some(file => !matches.has(file)),
        take(tx, choice) {
          if (tx.need(tasks, row.key).$.revision !== row.$.revision) throw changed();
          tx.do(choice === "archive" ? archiveTask : deleteTask, { tasks: [row.key] });
        },
      });
    }
    return found;
  };
}
