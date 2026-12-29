import { archiveTask, deleteTask, restoreTask, tasks, type TaskField, type TaskKey } from "../../contracts/task.ts";
import type { Reference, References } from "../../contracts/reference.ts";
import type { FileKey } from "../../contracts/document.ts";
import type { Context, Look } from "../../kernel/index.ts";
import { identities } from "../../shared/held.ts";
import { mayChangeTask } from "./rights.ts";
import { changed } from "./work.ts";

const stay = {
  archived: { en: "Already archived.", zh: "已经归档。" },
  open: { en: "Two versions of it wait for a choice.", zh: "有两个版本等待选择。" },
  shared: { en: "Another note uses it too.", zh: "还有其他笔记关联它。" },
};

function returning(keys: readonly FileKey[], look: Look): Reference[] {
  const matches = new Set<string>(keys);
  return [...look.deletedOf(tasks), ...[...look.all(tasks)].filter(row => row.archived)].flatMap(row => {
    const files = (row.home ? [row.home.file, ...row.files] : row.files).filter(file => matches.has(file));
    return files.length ? [{
      id: row.key, title: { en: row.title, zh: row.title }, files, revisions: [row.$.revision], stays: null,
      take(tx) { tx.do(restoreTask, { tasks: [row.key] }); },
    } satisfies Reference] : [];
  });
}

export function taskReferences(context: Context): References {
  const who = identities(context.workspace.kind, context.me, context.device);
  return (keys, look, action) => {
    const found: Reference[] = [];
    if (!keys.length) return found;
    if (action === "restore") return returning(keys, look);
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
        id: row.key, title: { en: row.title, zh: row.title }, files: files.filter(file => matches.has(file)), revisions: [row.$.revision],
        stays: !allowed.yes ? allowed.says : row.archived ? stay.archived : row.$.open.length ? stay.open : files.some(file => !matches.has(file)) ? stay.shared : null,
        take(tx, choice) {
          if (tx.need(tasks, row.key).$.revision !== row.$.revision) throw changed();
          tx.do(choice === "archive" ? archiveTask : deleteTask, { tasks: [row.key] });
        },
      });
    }
    return found;
  };
}
