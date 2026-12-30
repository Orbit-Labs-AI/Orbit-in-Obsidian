import { localRights, type Actor, type RecordChange } from "../../contracts/access.ts";
import { projectRights, projects, type Project } from "../../contracts/project.ts";
import type { Context, Look, May, Stamp } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import { identities, type Who } from "../../shared/held.ts";

export type Action = keyof typeof projectRights;
export interface Asked { readonly solo: boolean; readonly who: Who }
type Wrote = Pick<Look, "wrote">;

const lead = (row: Project, wrote: Stamp | null, who: Who) => row.lead && wrote ? who(row.lead, wrote) : null;
export const leadOf = (look: Wrote, row: Project, who: Who) => lead(row, look.wrote(projects, row.key, "lead"), who);
export const membersOf = (look: Wrote, row: Project, who: Who): string[] => row.members.flatMap(id => {
  const stamp = look.wrote(projects, row.key, "members", id);
  return stamp ? who(id, stamp) ?? [] : [];
});

export function rolesOf(row: Project, wrote: Stamp | null, person: string, who: Who, maintains: boolean): ReadonlySet<string> {
  const roles = new Set(["member"]), maker = authorOf(row.$.made);
  if (maintains) roles.add("maintains");
  if (!row.lead) roles.add("unowned");
  if (person === lead(row, wrote, who)) roles.add("leads");
  if (maker && person === who(maker.person, row.$.made)) roles.add("made");
  return roles;
}
export const lets = (action: Action, roles: ReadonlySet<string>): boolean => projectRights[action].roles.some(role => roles.has(role));

export const maintainerRequired = { zh: "只有维护者可以设置项目文件夹、仓库和发布位置", en: "Only a maintainer can set project folders, repositories and publishing destinations." };
const refused: May = { yes: false, code: "not-allowed", says: { zh: "无法更改这个项目", en: "You cannot change this project." } };

function allowed(row: Project, action: Action, roles: ReadonlySet<string>, deleted: boolean): May {
  if (!lets(action, roles)) return action === "connect" ? { yes: false, code: "not-allowed", says: maintainerRequired } : refused;
  const required = projectRights[action].state, state = deleted ? "deleted" : row.archived ? "archived" : "live";
  if (required !== "any" && required !== state) return { yes: false, code: "unavailable", says: { zh: "当前状态下不能执行此操作", en: "Not available in this state" } };
  return { yes: true };
}

export function projectPermission(context: Context, look: Look, row: Project, action: Action, deleted = false): May {
  const who = identities(context.workspace.kind, context.me, context.device);
  const roles = rolesOf(row, look.wrote(projects, row.key, "lead"), look.by.person, who, localRights(context, projectRights[action].agent === "asks" ? { person: look.by.person } : look.by).maintains);
  return allowed(row, action, roles, deleted);
}

export function mayChangeProject(change: RecordChange<typeof projects>, by: Actor): May {
  if (change.is === "create") {
    const { lead, folders, repositories, branches, targets } = change.set;
    if (lead && (by.solo || lead !== by.person)) return refused;
    return !by.maintains && !by.proposes && [folders, repositories, branches, targets].some(one => one && Object.keys(one).length) ? refused : { yes: true };
  }
  const who = identities(by.solo ? "solo" : "team", by.person, by.device);
  const action = change.is !== "change" ? change.is
    : change.field === "archived" ? change.new ? "archive" : "unarchive"
    : change.field === "lead" || change.field === "members" ? "people"
    : change.field === "folders" || change.field === "repositories" || change.field === "branches" || change.field === "targets" ? "connect" : "update";
  const roles = rolesOf(change.before, change.wrote("lead"), by.person, who, by.maintains || !!by.proposes && projectRights[action].agent === "asks");
  return allowed(change.before, action, roles, change.is === "restore");
}
