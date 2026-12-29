import { fileRegister, registeredFiles, type FileKey } from "../../contracts/document.ts";
import {
  archiveProject, deleteProject, projects, restoreProject, updateProject,
  type Project,
} from "../../contracts/project.ts";
import type { Reference, References } from "../../contracts/reference.ts";
import { Refusal, type Context, type Look } from "../../kernel/index.ts";
import { projectPermission } from "./rights.ts";

const stay = {
  archived: { en: "Already archived.", zh: "已经归档。" },
  open: { en: "Two versions of it wait for a choice.", zh: "有两个版本等待选择。" },
  shared: { en: "Another note uses it too.", zh: "还有其他笔记关联它。" },
  scope: { en: "Stored in a different privacy scope than this note.", zh: "这条记录的私密范围与这篇笔记不同。" },
  outdated: { en: "Something changed since the preview. Look at it again.", zh: "预览之后内容有变化，请重新查看。" },

};

const changed = () => new Refusal("outdated", stay.outdated);

function filesOf(row: Project): FileKey[] {
  return [...new Set([...(row.note ? [row.note] : []), ...row.files])];
}

function scopeMismatch(look: Look, files: readonly FileKey[], isPrivate: boolean): boolean {
  for (const file of files) {
    const row = look.get(registeredFiles, file);
    if (row && row.$.private !== isPrivate) return true;
  }
  return false;
}

export function projectReferences(context: Context): References {
  let hasFiles = false;
  context.defer(context.items(fileRegister, items => { hasFiles = items.length > 0; }));

  return (keys, look, action) => {
    const found: Reference[] = [];
    if (!keys.length) return found;
    const matches = new Set<string>(keys);

    if (action === "restore") {
      const owned = [...look.deletedOf(projects)];
      const trash = owned.length ? owned : [...context.deletedOf(projects)].filter(row => look.fate(projects, row.key) === "deleted");
      const candidates = [
        ...trash.map(row => ({ row, gone: true })),
        ...[...look.all(projects)].filter(row => row.archived).map(row => ({ row, gone: false })),
      ];
      for (const { row, gone } of candidates) {
        const matched = filesOf(row).filter(file => matches.has(file));
        if (!matched.length) continue;
        const allowed = projectPermission(context, look, row, gone ? "restore" : "unarchive", gone);
        found.push({
          id: row.key,
          title: { en: row.name, zh: row.name },
          files: matched,
          revisions: [row.$.revision],
          stays: !allowed.yes ? allowed.says
            : row.$.open.length ? stay.open
            : hasFiles && scopeMismatch(look, matched, row.$.private) ? stay.scope
            : null,
          take(tx) {
            const now = gone ? tx.deleted(projects, row.key) : tx.get(projects, row.key);
            if (!now || now.$.revision !== row.$.revision) throw changed();
            tx.do(restoreProject, { project: row.key });
          },
        });
      }
      return found;
    }

    for (const row of look.all(projects)) {
      const allFiles = filesOf(row);
      const matched = allFiles.filter(file => matches.has(file));
      if (!matched.length) continue;
      const allowed = projectPermission(context, look, row, action, false);
      found.push({
        id: row.key,
        title: { en: row.name, zh: row.name },
        files: matched,
        revisions: [row.$.revision],
        stays: !allowed.yes && allowed.code !== "unavailable" ? allowed.says
          : row.archived ? stay.archived
          : !allowed.yes ? allowed.says
          : row.$.open.length ? stay.open
          : hasFiles && scopeMismatch(look, matched, row.$.private) ? stay.scope
          : allFiles.some(file => !matches.has(file)) ? stay.shared
          : null,
        take(tx, choice) {
          if (tx.need(projects, row.key).$.revision !== row.$.revision) throw changed();
          tx.do(choice === "archive" ? archiveProject : deleteProject, { project: row.key });
        },
        attach(tx, from, to) {
          const now = tx.need(projects, row.key);
          if (now.$.revision !== row.$.revision) throw changed();
          const set = {
            ...(now.note === from ? { note: to } : {}),
            ...(now.files.includes(from) ? { files: { remove: [from], add: [to] } } : {}),
          };
          tx.do(updateProject, { project: row.key, set });
        },
      });
    }
    return found;
  };
}
