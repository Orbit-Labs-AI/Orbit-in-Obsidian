import { fileRegister, registeredFiles, type FileKey } from "../../contracts/document.ts";
import { archiveTask, deleteTask, restoreTask, tasks, type Task, type TaskKey } from "../../contracts/task.ts";
import type { Reference, References } from "../../contracts/reference.ts";

import type { Context, Look } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { TaskIndex } from "../../shared/tasks.ts";
import { fileRights, rights } from "./rights.ts";
import { Trash } from "./trash.ts";
import { changed, goingWith, Work } from "./work.ts";

const stay = {
  archived: { en: "Already archived.", zh: "已经归档。" },
  open: { en: "Two versions of it wait for a choice.", zh: "有两个版本等待选择。" },
  shared: { en: "Another note uses it too.", zh: "还有其他笔记关联它。" },
  scope: { en: "Stored in a different privacy scope than this note.", zh: "这条记录的私密范围与这篇笔记不同。" },
  notAllowed: { en: "You cannot change this task.", zh: "没有权限修改这个任务。" },
};

function scopeMismatch(look: Look, files: readonly FileKey[], isPrivate: boolean): boolean {
  for (const file of files) {
    const row = look.get(registeredFiles, file) ?? look.deleted(registeredFiles, file);
    if (row && Boolean(row.$.private) !== isPrivate) return true;
  }
  return false;
}

function returning(context: Context, work: Work, hasFiles: boolean, keys: readonly FileKey[], look: Look): Reference[] {
  const matches = new Set<string>(keys);
  const owned = [...look.deletedOf(tasks)];
  const trashRows = owned.length
    ? owned
    : [...context.deletedOf(tasks)].filter(row => look.fate(tasks, row.key) === "deleted");
  const candidates = [
    ...trashRows.map(row => ({ row, gone: true })),
    ...[...look.all(tasks)].filter(row => row.archived).map(row => ({ row, gone: false })),
  ];
  let trash: Trash | undefined;
  const found: Reference[] = [];
  for (const { row, gone } of candidates) {
    const files = (row.home ? [row.home.file, ...row.files] : row.files).filter(file => matches.has(file));
    if (!files.length) continue;
    const allowed = rights(context, look, look.by, row, gone).may(gone ? "restore" : "unarchive");
    let along: readonly Task[] = [];
    if (gone && allowed) {
      trash ??= new Trash(work, look, trashRows);
      along = trash.plan(row).along;
    }
    const stays = !allowed
      ? stay.notAllowed
      : row.$.open.length
        ? stay.open
        : hasFiles && scopeMismatch(look, files, row.$.private)
          ? stay.scope
          : null;
    found.push({
      id: row.key,
      title: { en: row.title, zh: row.title },
      files,
      revisions: [row.$.revision, ...along.map(one => one.$.revision)],
      stays,
      ...(along.length ? { along: along.map(one => ({ en: one.title, zh: one.title })) } : {}),
      take(tx) {
        const current = gone ? tx.deleted(tasks, row.key) : tx.get(tasks, row.key);
        if (!current) {
          if (gone && tx.get(tasks, row.key)) return;
          throw changed();
        }
        if (current.$.revision !== row.$.revision) throw changed();
        const extra: TaskKey[] = [];
        for (const one of along) {
          const live = tx.deleted(tasks, one.key);
          if (!live) {
            if (tx.get(tasks, one.key)) continue;
            throw changed();
          }
          if (live.$.revision !== one.$.revision) throw changed();
          extra.push(one.key);
        }
        tx.do(restoreTask, { tasks: [row.key, ...extra] });
      },
    });
  }
  return found;
}

export function taskReferences(context: Context, work = new Work(context)): References {
  let hasFiles = false;
  context.defer(context.items(fileRegister, items => { hasFiles = items.length > 0; }));

  return (keys, look, action) => {
    const found: Reference[] = [];
    if (!keys.length) return found;
    if (action === "restore") return returning(context, work, hasFiles, keys, look);
    const matches = new Set<string>(keys);
    const may = fileRights(context, look, action);
    if (action === "archive") {
      for (const row of look.all(tasks)) {
        const files = row.home ? [row.home.file, ...row.files] : row.files;
        const matched = files.every(file => matches.has(file)) ? files : files.filter(file => matches.has(file));
        if (!matched.length) continue;
        const allowed = may(row);
        found.push({
          id: row.key,
          title: { en: row.title, zh: row.title },
          files: matched,
          revisions: [row.$.revision],
          stays: !allowed.yes ? allowed.says : row.archived ? stay.archived : row.$.open.length ? stay.open : scopeMismatch(look, matched, Boolean(row.$.private)) ? stay.scope : matched.length !== files.length ? stay.shared : null,
          take(tx) {
            if (tx.need(tasks, row.key).$.revision !== row.$.revision) throw changed();
            tx.do(archiveTask, { tasks: [row.key] });
          },
        });
      }
      return found;
    }

    let parentsWithChildren: Set<TaskKey> | undefined;
    const matchedRows: { readonly row: Task; readonly files: readonly FileKey[]; readonly matched: readonly FileKey[] }[] = [];
    for (const row of look.all(tasks)) {
      if (row.parent) (parentsWithChildren ??= new Set()).add(row.parent);
      const files = row.home ? [row.home.file, ...row.files] : row.files;
      const matched = files.every(file => matches.has(file)) ? files : files.filter(file => matches.has(file));
      if (!matched.length) continue;
      matchedRows.push({ row, files, matched });
    }
    if (!matchedRows.length) return found;

    let index: TaskIndex<Task, Task> | undefined;
    const descendants = (row: Task) => {
      index ??= new TaskIndex<Task, Task>(look.all(tasks), { today: localDay(context.now()) });
      return goingWith(row, index, (one, act) => rights(context, look, look.by, one).may(act)).along;
    };

    for (const { row, files, matched } of matchedRows) {
      const allowed = may(row);
      const stays = !allowed.yes
        ? allowed.says
        : row.archived
          ? stay.archived
          : row.$.open.length
            ? stay.open
            : scopeMismatch(look, matched, Boolean(row.$.private))
              ? stay.scope
              : matched.length !== files.length
                ? stay.shared
                : null;
      let family: readonly Task[] | undefined;
      const children = !stays && parentsWithChildren?.has(row.key) ? () => family ??= descendants(row) : undefined;
      const entry: Reference = {
        id: row.key,
        title: { en: row.title, zh: row.title },
        files: matched,
        revisions: [row.$.revision],
        stays,
        take(tx) {
          const current = tx.get(tasks, row.key);
          if (!current) {
            if (tx.deleted(tasks, row.key)) return;
            throw changed();
          }
          if (current.$.revision !== row.$.revision) throw changed();
          const extra: TaskKey[] = [];
          for (const one of children?.() ?? []) {
            const sub = tx.get(tasks, one.key);
            if (!sub) {
              if (tx.deleted(tasks, one.key)) continue;
              throw changed();
            }
            if (sub.$.revision !== one.$.revision) throw changed();
            extra.push(one.key);
          }
          tx.do(deleteTask, { tasks: [row.key, ...extra] });
        },
      };
      found.push(children ? {
        ...entry,
        get revisions() { return [row.$.revision, ...children().map(one => one.$.revision)]; },
        get along() { return children().map(one => ({ en: one.title, zh: one.title })); },
      } : entry);
    }
    return found;
  };
}
