import { fileRegister, registeredFiles, type FileKey } from "../contracts/document.ts";
import type { Reference, References } from "../contracts/reference.ts";
import { Refusal, type AnyCollection, type Context, type KeyOf, type Look, type May, type Rec, type Tx } from "../kernel/index.ts";

export const referenceStay = {
  archived: { en: "Already archived.", zh: "已经归档。" },
  open: { en: "Two versions of it wait for a choice.", zh: "有两个版本等待选择。" },
  shared: { en: "Another note uses it too.", zh: "还有其他笔记关联它。" },
  scope: { en: "Stored in a different privacy scope than this note.", zh: "此记录的私密范围与这篇笔记不同。" },
  outdated: { en: "Something changed since the preview. Look at it again.", zh: "预览之后内容有变化，请重新查看。" },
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
          spec.onTake(tx, row, choice);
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
