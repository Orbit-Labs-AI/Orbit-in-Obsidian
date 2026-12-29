import type { AccessReads } from "../../contracts/access.ts";
import type { NoteMoments } from "../../contracts/docmodel.ts";
import type { FileRegister } from "../../contracts/document.ts";
import type { IdentityReads, Member, Members } from "../../contracts/identity.ts";
import type { Address } from "../../contracts/mention.ts";
import type { Live } from "../../ui/index.ts";
import type { AgentRow } from "./list.ts";
import type { Listed } from "./names.ts";

export interface Team {
  readonly members: Live<Members | undefined>;
  readonly register: Live<FileRegister | undefined>;
  readonly access: Live<AccessReads | undefined>;
  readonly notes: Live<NoteMoments | undefined>;
  readonly identity: Live<IdentityReads | undefined>;
}

const present = (member: Member): boolean => !member.left && member.stands !== "disputed";

export function peopleOf(agents: readonly AgentRow[], directory?: Members): Listed[] {
  const people = new Map<string, Listed>();
  for (const { agent: { person }, owner } of agents) {
    if (owner) people.set(person, { address: { to: "person", person }, names: [owner] });
  }
  if (!directory) return [...people.values()];
  for (const member of directory.list()) {
    if (!present(member)) continue;
    const person = member.key;
    const names = new Set([member.name, ...member.also].filter(Boolean));
    for (const old of member.ids) {
      for (const name of people.get(old)?.names ?? []) names.add(name);
      people.delete(old);
    }
    people.set(person, { address: { to: "person", person }, names: [...names], was: member.ids });
  }
  return [...people.values(), ...directory.groups().map(({ key, name }) => ({ address: { to: "group" as const, group: key }, names: [name] }))];
}

export function audience(targets: readonly Address[], directory: Members) {
  const result = new Map<string, Member>();
  const add = (member: Member | null) => {
    if (member && present(member)) result.set(member.key, member);
  };
  for (const target of targets) {
    if (target.to === "person") add(directory.of(target.person));
    if (target.to === "everyone") for (const member of directory.list()) add(member);
    if (target.to === "group") {
      const group = directory.groups().find(one => one.key === target.group);
      for (const key of group?.members ?? []) add(directory.of(key));
    }
  }
  return [...result.values()];
}
