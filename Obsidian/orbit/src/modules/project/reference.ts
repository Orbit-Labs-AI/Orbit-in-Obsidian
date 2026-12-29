import { recordAccess, type Actor, type MayChange } from "../../contracts/access.ts";
import type { FileKey } from "../../contracts/document.ts";
import {
  archiveProject, deleteProject, projectRights, projects, restoreProject, updateProject,
  type Project,
} from "../../contracts/project.ts";
import { fileReferences, type References } from "../../contracts/reference.ts";
import type { Context, Look, May, Stamp } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import { identities } from "../../shared/held.ts";

const deny = {
  notAllowed: { zh: "没有权限修改这个项目。", en: "You cannot change this project." },
  unavailable: { zh: "当前状态下无法执行这项操作。", en: "Not available in this state." },
};

export function mayChangeProject(
  context: Pick<Context, "workspace" | "me" | "device">,
  look: Look,
  row: Project,
  action: keyof typeof projectRights,
  deleted: boolean,
): May {
  const { person } = look.by;
  return projectAccess({ solo: context.workspace.kind === "solo" && person === context.me, device: context.device, person },
    row, look.wrote(projects, row.key, "lead"), action, deleted);
}

export const mayChangeProjectRecord: MayChange<typeof projects> = (change, by) => {
  if (change.is === "create") return recordAccess(by.solo ? !change.set.lead : change.set.lead === by.person);
  const action = change.is !== "change" ? change.is
    : change.field === "lead" || change.field === "members" ? "people"
    : change.field === "archived" ? change.new ? "archive" : "unarchive" : "update";
  return projectAccess(by, change.before, change.wrote("lead"), action, change.is === "restore");
};

function projectAccess(
  { solo, person, device }: Pick<Actor, "solo" | "person" | "device">, row: Project, wrote: Stamp | null,
  action: keyof typeof projectRights, deleted: boolean,
): May {
  const who = identities(solo ? "solo" : "team", person, device);
  const lead = row.lead && wrote ? who(row.lead, wrote) : null;
  const rule = projectRights[action], roles = new Set(["member"]);
  if (solo) roles.add("maintains");
  if (!row.lead) roles.add("unowned");
  if (person === lead) roles.add("leads");
  const maker = authorOf(row.$.made);
  if (maker && person === who(maker.person, row.$.made)) roles.add("made");
  const state = deleted ? "deleted" : row.archived ? "archived" : "live";
  if (!rule.roles.some(role => roles.has(role))) return { yes: false, code: "not-allowed", says: deny.notAllowed };
  if (rule.state !== "any" && rule.state !== state) return { yes: false, code: "unavailable", says: deny.unavailable };
  return { yes: true };
}

export function projectReferences(context: Context): References {
  return fileReferences(context, {
    collection: projects,
    filesOf: row => [...new Set([...(row.note ? [row.note] : []), ...row.files])],
    titleOf: row => row.name,
    isArchived: row => row.archived,
    keyOf: row => row.key,
    unavailableAfterArchived: true,
    mayRestore: (look, row, gone) => mayChangeProject(context, look, row, gone ? "restore" : "unarchive", gone),
    mayAct: (look, row, action) => mayChangeProject(context, look, row, action, false),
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
