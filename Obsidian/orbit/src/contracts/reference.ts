import { fileRegister, registeredFiles, type FileKey } from "./document.ts";
import { point, Refusal, type AnyCollection, type By, type Context, type KeyOf, type Look, type May, type Rec, type Revision, type Tx, type Words } from "../kernel/index.ts";

export type Action = "archive" | "delete" | "restore";

export interface Reference {
  readonly id: string;
  readonly title: Words;
  /** Those of the asked files on which it hangs. */
  readonly files: readonly FileKey[];
  readonly revisions: readonly Revision[];
  /** Null: it can go. Otherwise why it stays, in one sentence for a person. */
  readonly stays: Words | null;
  /** What goes along by the rule of its own module, such as the open subtasks of a task. */
  readonly along?: readonly Words[] | undefined;
  take(tx: Tx, action: Action): void;
  /** Hangs it on another note; left out where that makes no sense. */
  attach?(tx: Tx, from: FileKey, to: FileKey): void;
}

/** For `restore` it lists what is archived or deleted and hangs on these files, otherwise what is here. */
export type References = (keys: readonly FileKey[], look: Look, action: Action) => readonly Reference[];

export const reference = point<Record<never, never>, References>({
  id: "lifecycle.reference", feature: "lifecycle.reference-registry",
  name: { en: "What belongs to a note", zh: "笔记的关联内容" },
});

/** Whoever decides about places answers for every file that would go or come back. All have to say yes. */
export type PathRule = (by: By, action: Action, path: string, look: Look) => May;
export const pathRules = point<Record<never, never>, PathRule>({
  id: "lifecycle.path-rule", feature: "lifecycle.preview-impact",
  name: { en: "Who may archive or delete a file", zh: "谁可以归档或删除文件" },
});

export const referenceStay = {
  archived: { en: "Already archived.", zh: "已经归档。" },
  open: { en: "Two versions of it wait for a choice.", zh: "有两个版本等待选择。" },
  shared: { en: "Another note uses it too.", zh: "还有其他笔记关联它。" },
  scope: { en: "Stored in a different privacy scope than this note.", zh: "这条记录的私密范围与这篇笔记不同。" },
  outdated: { en: "Something changed since the preview. Check it again.", zh: "预览之后内容已有修改，请重新查看。" },
} as const;

export const referenceChanged = () => new Refusal("outdated", referenceStay.outdated);

export function scopeMismatch(look: Look, files: readonly FileKey[], isPrivate: boolean): boolean {
  for (const file of files) {
    const row = look.get(registeredFiles, file);
    if (row && row.$.private !== isPrivate) return true;
  }
  return false;
}

export interface FileReferenceSpec<C extends AnyCollection> {
  readonly collection: C;
  readonly filesOf: (row: Rec<C>) => readonly FileKey[];
  readonly titleOf: (row: Rec<C>) => string;
  readonly isArchived: (row: Rec<C>) => boolean;
  readonly keyOf: (row: Rec<C>) => KeyOf<C>;
  readonly mayRestore: (look: Look, row: Rec<C>, gone: boolean) => May;
  readonly mayAct: (look: Look, row: Rec<C>, action: "archive" | "delete") => May;
  readonly unavailableAfterArchived?: boolean;
  readonly onRestore: (tx: Tx, row: Rec<C>, gone: boolean) => void;
  readonly onTake: (tx: Tx, row: Rec<C>, choice: "archive" | "delete") => void;
  readonly onAttach: (tx: Tx, row: Rec<C>, from: FileKey, to: FileKey) => void;
}

export function fileReferences<C extends AnyCollection>(context: Context, spec: FileReferenceSpec<C>): References {
  let hasFiles = false;
  context.defer(context.items(fileRegister, items => { hasFiles = items.length > 0; }));

  return (keys, look, action) => {
    const found: Reference[] = [];
    if (!keys.length) return found;
    const matches = new Set<string>(keys);
    const { collection } = spec;

    if (action === "restore") {
      const owned = [...look.deletedOf(collection)];
      const trash = owned.length
        ? owned
        : [...context.deletedOf(collection)].filter(row => look.fate(collection, spec.keyOf(row)) === "deleted");
      const candidates = [
        ...trash.map(row => ({ row, gone: true })),
        ...[...look.all(collection)].filter(spec.isArchived).map(row => ({ row, gone: false })),
      ];
      for (const { row, gone } of candidates) {
        const matched = spec.filesOf(row).filter(file => matches.has(file));
        if (!matched.length) continue;
        const allowed = spec.mayRestore(look, row, gone);
        const title = spec.titleOf(row);
        found.push({
          id: spec.keyOf(row),
          title: { en: title, zh: title },
          files: matched,
          revisions: [row.$.revision],
          stays: !allowed.yes ? allowed.says
            : row.$.open.length ? referenceStay.open
            : hasFiles && scopeMismatch(look, matched, row.$.private) ? referenceStay.scope
            : null,
          take(tx) {
            const now = gone ? tx.deleted(collection, spec.keyOf(row)) : tx.get(collection, spec.keyOf(row));
            if (!now || now.$.revision !== row.$.revision) throw referenceChanged();
            spec.onRestore(tx, row, gone);
          },
        });
      }
      return found;
    }

    for (const row of look.all(collection)) {
      const allFiles = spec.filesOf(row);
      const matched = allFiles.filter(file => matches.has(file));
      if (!matched.length) continue;
      const allowed = spec.mayAct(look, row, action);
      const title = spec.titleOf(row);
      const archived = spec.isArchived(row);
      found.push({
        id: spec.keyOf(row),
        title: { en: title, zh: title },
        files: matched,
        revisions: [row.$.revision],
        stays: !allowed.yes && (!spec.unavailableAfterArchived || allowed.code !== "unavailable") ? allowed.says
          : archived ? referenceStay.archived
          : !allowed.yes ? allowed.says
          : row.$.open.length ? referenceStay.open
          : hasFiles && scopeMismatch(look, matched, row.$.private) ? referenceStay.scope
          : allFiles.some(file => !matches.has(file)) ? referenceStay.shared
          : null,
        take(tx, choice) {
          if (tx.need(collection, spec.keyOf(row)).$.revision !== row.$.revision) throw referenceChanged();
          if (choice === "archive" || choice === "delete") spec.onTake(tx, row, choice);
        },
        attach(tx, from, to) {
          if (tx.need(collection, spec.keyOf(row)).$.revision !== row.$.revision) throw referenceChanged();
          spec.onAttach(tx, row, from, to);
        },
      });
    }
    return found;
  };
}
