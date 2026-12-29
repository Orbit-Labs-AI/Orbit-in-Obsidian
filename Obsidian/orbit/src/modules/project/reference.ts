import type { FileKey } from "../../contracts/document.ts";
import {
  archiveProject, deleteProject, projects, restoreProject, updateProject,
} from "../../contracts/project.ts";
import { fileReferences, type References } from "../../contracts/reference.ts";
import type { Context } from "../../kernel/index.ts";
import { projectPermission } from "./rights.ts";

export function projectReferences(context: Context): References {
  return fileReferences(context, {
    collection: projects,
    filesOf: row => [...new Set([...(row.note ? [row.note] : []), ...row.files])],
    titleOf: row => row.name,
    isArchived: row => row.archived,
    keyOf: row => row.key,
    unavailableAfterArchived: true,
    mayRestore: (look, row, gone) => projectPermission(context, look, row, gone ? "restore" : "unarchive", gone),
    mayAct: (look, row, action) => projectPermission(context, look, row, action, false),
    onRestore: (tx, row) => { tx.do(restoreProject, { project: row.key }); },
    onTake: (tx, row, choice) => { tx.do(choice === "archive" ? archiveProject : deleteProject, { project: row.key }); },
    onAttach: (tx, row, from: FileKey, to: FileKey) => {
      const now = tx.need(projects, row.key);
      const set = {
        ...(now.note === from ? { note: to } : {}),
        ...(now.files.includes(from) ? { files: { remove: [from], add: [to] } } : {}),
      };
      tx.do(updateProject, { project: row.key, set });
    },
  });
}
