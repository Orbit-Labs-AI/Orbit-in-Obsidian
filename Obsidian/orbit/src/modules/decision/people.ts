import { decisions } from "../../contracts/decision.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { tasks } from "../../contracts/task.ts";
import type { Context, Name, Stay } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";
import { breakerOf, known, ownerOf } from "./poll.ts";

export interface People {
  /** His name in a sentence, never his ID. A sentence speaks to whoever reads it. */
  name(person: string, stay: Stay, agent?: string | null): Name;
  /** His name in a list or among choices, where whoever reads it stands beside the others. */
  listed(person: string, stay: Stay): Name;
  /** Whoever is named in a decision or a task that this person can see. */
  known(stay: Stay): readonly string[];
  /** Names come with the identities, which can load or change while a page stands open. */
  follow(stay: Stay, tell: () => void): () => void;
}

export function people(context: Context): People {
  let identity: IdentityReads | undefined;
  context.defer(context.items(identityReads, ([item]) => {
    identity = item?.code;
    if (item && !item.code) void item.load().then(code => { if (!context.signal.aborted) identity = code; }, () => {});
  }));
  const called = (me: Name): People["name"] => (person, stay, agent) => {
    if (!agent && person === stay.me) return me;
    const [zh, en] = authorLabel(nameAuthor({ person, agent }, { me: stay.me, workspace: stay.workspace.kind, device: context.device, identity, nameOf: id => stay.nameOf(id) }));
    return { zh, en };
  };
  return {
    name: called({ zh: "你", en: "you" }), listed: called({ zh: "我", en: "You" }),
    known(stay) {
      const found = new Set([stay.me]);
      for (const row of stay.all(decisions)) for (const one of [ownerOf(row), breakerOf(row), ...row.voters, ...Object.keys(row.ballots)]) found.add(one);
      for (const { assignees } of stay.all(tasks)) for (const one of assignees) if (one.to === "person") found.add(one.person);
      return [...found].filter(known);
    },
    follow(stay, tell) {
      if (typeof stay.on === "function") stay.on(identityChanged, tell);
      return typeof stay.items === "function" ? stay.items(identityReads, ([item]) => { tell(); if (item && !item.code) void item.load().then(tell, () => {}); }) : () => {};
    },
  };
}
