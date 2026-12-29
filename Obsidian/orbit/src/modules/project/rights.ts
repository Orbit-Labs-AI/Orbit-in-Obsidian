import { projectRights, projects, type Project } from "../../contracts/project.ts";
import type { Look } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import type { Who } from "../../shared/held.ts";

export type Action = keyof typeof projectRights;
export interface Asked { readonly solo: boolean; readonly me: string; readonly who: Who }
type Wrote = Pick<Look, "wrote">;

export function leadOf(look: Wrote, row: Project, who: Who): string | null {
  const wrote = look.wrote(projects, row.key, "lead");
  return row.lead && wrote ? who(row.lead, wrote) : null;
}
export const membersOf = (look: Wrote, row: Project, who: Who): string[] => row.members.flatMap(id => {
  const stamp = look.wrote(projects, row.key, "members", id);
  return stamp ? who(id, stamp) ?? [] : [];
});

/** What somebody is to a project; `projectRights` says what that lets him do. */
export function rolesOf(look: Wrote, row: Project, person: string, { solo, me, who }: Asked): ReadonlySet<string> {
  const roles = new Set(["member"]), maker = authorOf(row.$.made);
  if (solo && me === person) roles.add("maintains");
  if (!row.lead) roles.add("unowned");
  if (person === leadOf(look, row, who)) roles.add("leads");
  if (maker && person === who(maker.person, row.$.made)) roles.add("made");
  return roles;
}
export const lets = (action: Action, roles: ReadonlySet<string>): boolean => projectRights[action].roles.some(role => roles.has(role));
