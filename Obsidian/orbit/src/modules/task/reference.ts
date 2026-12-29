import { archiveTask, deleteTask, restoreTask, tasks } from "../../contracts/task.ts";
import type { Reference, References } from "../../contracts/reference.ts";
import { registeredFiles, type FileKey } from "../../contracts/document.ts";
import type { Context, Look } from "../../kernel/index.ts";
import { fileRights } from "./rights.ts";
import { changed } from "./work.ts";

const stay = {
  archived: { en: "Already archived.", zh: "已经归档。" },
  open: { en: "Two versions of it wait for a choice.", zh: "有两个版本等待选择。" },
  shared: { en: "Another note uses it too.", zh: "还有其他笔记关联它。" },
  scope: { en: "Stored in a different privacy scope than this note.", zh: "此记录的私密范围与这篇笔记不同。" },
};

function scopeMismatch(look: Look, files: readonly FileKey[], isPrivate: boolean): boolean {
  for (const file of files) {
    const row = look.get(registeredFiles, file) ?? look.deleted(registeredFiles, file);
    if (row && Boolean(row.$.private) !== isPrivate) return true;
  }
  return false;
}

function returning(keys: readonly FileKey[], look: Look): Reference[] {
  const matches = new Set<string>(keys);
  return [...look.deletedOf(tasks), ...[...look.all(tasks)].filter(row => row.archived)].flatMap(row => {
    const files = (row.home ? [row.home.file, ...row.files] : row.files).filter(file => matches.has(file));
    return files.length ? [{
      id: row.key, title: { en: row.title, zh: row.title }, files, revisions: [row.$.revision],
      stays: scopeMismatch(look, files, Boolean(row.$.private)) ? stay.scope : null,
      take(tx) { tx.do(restoreTask, { tasks: [row.key] }); },
    } satisfies Reference] : [];
  });
}

export function taskReferences(context: Context): References {
  return (keys, look, action) => {
    const found: Reference[] = [];
    if (!keys.length) return found;
    if (action === "restore") return returning(keys, look);
    const matches = new Set<string>(keys);
    const may = fileRights(context, look, action);
    for (const row of look.all(tasks)) {
      const files = row.home ? [row.home.file, ...row.files] : row.files;
      const matched = files.every(file => matches.has(file)) ? files : files.filter(file => matches.has(file));
      if (!matched.length) continue;
      const allowed = may(row);
      found.push({
        id: row.key, title: { en: row.title, zh: row.title }, files: matched, revisions: [row.$.revision],
        stays: !allowed.yes ? allowed.says : row.archived ? stay.archived : row.$.open.length ? stay.open : scopeMismatch(look, matched, Boolean(row.$.private)) ? stay.scope : matched.length !== files.length ? stay.shared : null,
        take(tx, choice) {
          if (tx.need(tasks, row.key).$.revision !== row.$.revision) throw changed();
          tx.do(choice === "archive" ? archiveTask : deleteTask, { tasks: [row.key] });
        },
      });
    }
    return found;
  };
}
