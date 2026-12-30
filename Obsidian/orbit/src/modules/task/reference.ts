import { fileRegister, registeredFiles, type FileKey } from "../../contracts/document.ts";
import { archiveTask, deleteTask, restoreTask, taskRights, tasks, type Task, type TaskKey } from "../../contracts/task.ts";
import type { Reference, References } from "../../contracts/reference.ts";

import type { Context, Look, May, Revision, Tx, Words } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { TaskIndex } from "../../shared/tasks.ts";
import { fileRights, rights } from "./rights.ts";
import { Trash } from "./trash.ts";
import { changed, goingWith, Work } from "./work.ts";

const noAlong: readonly Task[] = Object.freeze([]);

const stay = {
  archived: { en: "Already archived.", zh: "已经归档。" },
  open: { en: "Two versions of it wait for a choice.", zh: "有两个版本等待选择。" },
  shared: { en: "Another note uses it too.", zh: "还有其他笔记关联它。" },
  scope: { en: "Stored in a different privacy scope than this note.", zh: "这条记录的私密范围与这篇笔记不同。" },
  notAllowed: { en: "You cannot change this task.", zh: "没有权限修改这个任务。" },
};

type PrivateOf = (file: FileKey) => boolean | undefined;
function scopeMismatch(isPrivateOf: PrivateOf, files: readonly FileKey[], isPrivate: boolean): boolean {
  for (const file of files) {
    const personal = isPrivateOf(file);
    if (personal !== undefined && personal !== isPrivate) return true;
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
    const allowed = rights(context, look, look.by, row, gone, work.identity).may(gone ? "restore" : "unarchive");
    let along: readonly Task[] = [];
    if (gone && allowed) {
      trash ??= new Trash(work, look, trashRows);
      along = trash.plan(row).along;
    }
    const mismatched = () => files.some(file => {
      const found = look.get(registeredFiles, file) ?? look.deleted(registeredFiles, file);
      return found && Boolean(found.$.private) !== row.$.private;
    });
    const stays = !allowed
      ? stay.notAllowed
      : row.$.open.length
        ? stay.open
        : hasFiles && mismatched()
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

class ArchiveRef implements Reference {
  readonly id: string;
  readonly files: readonly FileKey[];
  readonly stays: Words | null;
  readonly #row: Task;
  constructor(row: Task, files: readonly FileKey[], stays: Words | null) {
    this.id = row.key;
    this.files = files;
    this.stays = stays;
    this.#row = row;
  }
  get title(): Words { return { en: this.#row.title, zh: this.#row.title }; }
  get revisions(): readonly Revision[] { return [this.#row.$.revision]; }
  take(tx: Tx): void {
    const row = this.#row;
    if (tx.need(tasks, row.key).$.revision !== row.$.revision) throw changed();
    tx.do(archiveTask, { tasks: [row.key] });
  }
}

class DeleteRef implements Reference {
  readonly id: string;
  readonly files: readonly FileKey[];
  readonly stays: Words | null;
  readonly #row: Task;
  readonly #along: readonly Task[];
  #revisions: readonly Revision[] | undefined;
  constructor(row: Task, files: readonly FileKey[], stays: Words | null, along: readonly Task[]) {
    this.id = row.key;
    this.files = files;
    this.stays = stays;
    this.#row = row;
    this.#along = along;
  }
  get title(): Words { return { en: this.#row.title, zh: this.#row.title }; }
  get revisions(): readonly Revision[] { return this.#revisions ??= [this.#row.$.revision, ...this.#along.map(one => one.$.revision)]; }
  get along(): readonly Words[] | undefined {
    return this.#along.length ? this.#along.map(one => ({ en: one.title, zh: one.title })) : undefined;
  }
  take(tx: Tx): void {
    const row = this.#row, current = tx.get(tasks, row.key);
    if (!current) {
      if (tx.deleted(tasks, row.key)) return;
      throw changed();
    }
    if (current.$.revision !== row.$.revision) throw changed();
    const extra: TaskKey[] = [];
    for (const one of this.#along) {
      const sub = tx.get(tasks, one.key);
      if (!sub) {
        if (tx.deleted(tasks, one.key)) continue;
        throw changed();
      }
      if (sub.$.revision !== one.$.revision) throw changed();
      extra.push(one.key);
    }
    tx.do(deleteTask, { tasks: [row.key, ...extra] });
  }
}

export function taskReferences(context: Context, work = new Work(context)): References {
  let hasFiles = false;
  context.defer(context.items(fileRegister, items => { hasFiles = items.length > 0; }));

  return (keys, look, action) => {
    const found: Reference[] = [];
    if (!keys.length) return found;
    if (action === "restore") return returning(context, work, hasFiles, keys, look);
    const matches = new Set<string>(keys);
    const hit = (file: FileKey) => matches.has(file);
    const may = fileRights(context, look, action, work.identity);
    const seenPrivate = new Map<FileKey, boolean | null>();
    const isPrivateOf: PrivateOf = file => {
      let personal = seenPrivate.get(file);
      if (personal === undefined) {
        const row = look.get(registeredFiles, file) ?? look.deleted(registeredFiles, file);
        personal = row ? Boolean(row.$.private) : null;
        seenPrivate.set(file, personal);
      }
      return personal ?? undefined;
    };
    const filesOf = (row: Task): readonly FileKey[] => row.home ? [row.home.file, ...row.files] : row.files;
    if (action === "archive") {
      for (const row of look.all(tasks)) {
        const files = filesOf(row);
        const matched = files.every(hit) ? files : files.filter(hit);
        if (!matched.length) continue;
        const allowed = may(row);
        const stays = !allowed.yes ? allowed.says : row.archived ? stay.archived : row.$.open.length ? stay.open : scopeMismatch(isPrivateOf, matched, Boolean(row.$.private)) ? stay.scope : matched.length !== files.length ? stay.shared : null;
        found.push(new ArchiveRef(row, matched, stays));
      }
      return found;
    }

    let parentsWithChildren: Set<TaskKey> | undefined;
    const matchedRows: Task[] = [];
    for (const row of look.all(tasks)) {
      if (row.parent) (parentsWithChildren ??= new Set()).add(row.parent);
      const files = filesOf(row);
      if (files.length === 1 ? hit(files[0]!) : files.some(hit)) matchedRows.push(row);
    }
    if (!matchedRows.length) return found;

    const index = parentsWithChildren && matchedRows.some(row => parentsWithChildren.has(row.key))
      ? new TaskIndex<Task, Task>(look.all(tasks), { today: localDay(context.now()) })
      : undefined;
    const allowedBy = new Map<TaskKey, May>();
    const allowedFor = (row: Task): May => {
      let allowed = allowedBy.get(row.key);
      if (allowed === undefined) {
        allowed = may(row);
        allowedBy.set(row.key, allowed);
      }
      return allowed;
    };

    for (const row of matchedRows) {
      const files = filesOf(row);
      const matched = files.every(hit) ? files : files.filter(hit);
      const allowed = allowedFor(row);
      const stays = !allowed.yes
        ? allowed.says
        : row.archived
          ? stay.archived
          : row.$.open.length
            ? stay.open
            : scopeMismatch(isPrivateOf, matched, Boolean(row.$.private))
              ? stay.scope
              : matched.length !== files.length
                ? stay.shared
                : null;
      const along = !stays && index && parentsWithChildren!.has(row.key)
        ? goingWith(row, index, (one, act) => {
          if (act === "delete") return taskRights.delete.from.includes(one.status) && allowedFor(one).yes;
          return index.children.has(one.key) && rights(context, look, look.by, one, false, work.identity).may(act);
        }).along
        : noAlong;
      found.push(new DeleteRef(row, matched, stays, along));
    }
    return found;
  };
}
