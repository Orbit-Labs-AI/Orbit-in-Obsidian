import { fileRegister, registeredFiles, type FileKey } from "../../contracts/document.ts";
import { archiveTask, deleteTask, restoreTask, taskRights, tasks, type Task, type TaskKey } from "../../contracts/task.ts";
import type { Reference, References } from "../../contracts/reference.ts";

import type { Context, Look, May, Revision, Tx, Words } from "../../kernel/index.ts";
import { TaskTree } from "../../shared/tasks.ts";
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

type Matched = { row: Task; files: readonly FileKey[]; shared: boolean };
type Revisions = WeakMap<Task, Revision>;

function matchFiles(keys: readonly FileKey[], rows: readonly Task[]) {
  const selected = new Set(keys), parents = new Set<TaskKey>(), matches: Matched[] = [];
  const hit = (file: FileKey) => selected.has(file);
  for (const row of rows) {
    if (row.parent) parents.add(row.parent);
    const files = row.home ? [row.home.file, ...row.files] : row.files;
    if (files.length === 1) {
      if (selected.has(files[0]!)) matches.push({ row, files, shared: false });
      continue;
    }
    const linked = files.every(hit) ? files : files.filter(hit);
    if (linked.length) matches.push({ row, files: linked, shared: linked.length !== files.length });
  }
  return { keys: [...keys], rows: [...rows], parents, matches, revisions: new WeakMap<Task, Revision>() };
}

class TaskRef implements Reference {
  readonly id: string;
  readonly files: readonly FileKey[];
  readonly stays: Words | null;
  readonly #row: Task;
  readonly #action: "archive" | "delete";
  readonly #along: readonly Task[];
  readonly #seen: Revisions;
  #revisions?: readonly Revision[];

  constructor(match: Matched, action: "archive" | "delete", stays: Words | null, along: readonly Task[], seen: Revisions) {
    this.id = match.row.key;
    this.files = match.files;
    this.stays = stays;
    this.#row = match.row;
    this.#action = action;
    this.#along = along;
    this.#seen = seen;
  }
  get title(): Words { return { en: this.#row.title, zh: this.#row.title }; }
  #revision(row: Task): Revision {
    let value = this.#seen.get(row);
    if (value === undefined) {
      value = row.$.revision;
      this.#seen.set(row, value);
    }
    return value;
  }
  get revisions(): readonly Revision[] {
    return this.#revisions ??= [this.#revision(this.#row), ...this.#along.map(one => this.#revision(one))];
  }
  get along(): readonly Words[] | undefined {
    return this.#along.length ? this.#along.map(one => ({ en: one.title, zh: one.title })) : undefined;
  }
  take(tx: Tx): void {
    const row = this.#row;
    if (this.#action === "archive") {
      if (tx.need(tasks, row.key).$.revision !== this.#revision(row)) throw changed();
      tx.do(archiveTask, { tasks: [row.key] });
      return;
    }
    const current = tx.get(tasks, row.key);
    if (!current) {
      if (tx.deleted(tasks, row.key)) return;
      throw changed();
    }
    if (current.$.revision !== this.#revision(row)) throw changed();
    const extra: TaskKey[] = [];
    for (const one of this.#along) {
      const sub = tx.get(tasks, one.key);
      if (!sub) {
        if (tx.deleted(tasks, one.key)) continue;
        throw changed();
      }
      if (sub.$.revision !== this.#revision(one)) throw changed();
      extra.push(one.key);
    }
    tx.do(deleteTask, { tasks: [row.key, ...extra] });
  }
}

export function taskReferences(context: Context, work = new Work(context)): References {
  let hasFiles = false;
  const paired = new WeakMap<readonly Task[], ReturnType<typeof matchFiles>>();
  context.defer(context.items(fileRegister, items => { hasFiles = items.length > 0; }));

  return (keys, look, action) => {
    const found: Reference[] = [];
    if (!keys.length) return found;
    if (action === "restore") return returning(context, work, hasFiles, keys, look);
    const source = look.all(tasks);
    const rows: readonly Task[] = Array.isArray(source) ? source : [...source];
    const prior = action === "delete" ? paired.get(rows) : undefined;
    if (prior) paired.delete(rows);
    const scan = prior && prior.keys.length === keys.length && keys.every((key, i) => key === prior.keys[i])
      && prior.rows.length === rows.length && rows.every((row, i) => row === prior.rows[i]) ? prior : matchFiles(keys, rows);
    if (action === "archive" && Array.isArray(source)) paired.set(rows, scan);
    if (!scan.matches.length) return found;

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
    const allowedBy = action === "delete" && scan.parents.size ? new Map<TaskKey, May>() : undefined;
    const allowedFor = (row: Task): May => {
      if (!allowedBy) return may(row);
      let allowed = allowedBy.get(row.key);
      if (allowed === undefined) {
        allowed = may(row);
        allowedBy.set(row.key, allowed);
      }
      return allowed;
    };

    let tree: TaskTree<Task> | undefined;
    for (const match of scan.matches) {
      const { row, files, shared } = match;
      const allowed = allowedFor(row);
      const stays = !allowed.yes ? allowed.says : row.archived ? stay.archived : row.$.open.length ? stay.open
        : scopeMismatch(isPrivateOf, files, Boolean(row.$.private)) ? stay.scope : shared ? stay.shared : null;
      let along = noAlong;
      if (action === "delete" && !stays && scan.parents.has(row.key)) {
        const index = tree ??= new TaskTree(rows);
        along = goingWith(row, index, (one, act) => {
          if (act === "delete") return taskRights.delete.from.includes(one.status) && allowedFor(one).yes;
          return index.children.has(one.key) && rights(context, look, look.by, one, false, work.identity).may(act);
        }).along;
      }
      found.push(new TaskRef(match, action, stays, along, scan.revisions));
    }
    return found;
  };
}
