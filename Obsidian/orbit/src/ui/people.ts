import { identityChanged, identityReads, type IdentityReads } from "../contracts/identity.ts";
import type { Context, Name, Stay } from "../kernel/index.ts";
import { authorLabel, nameAuthor } from "../shared/author.ts";

export interface PersonNames {
  /** His name in a sentence, or that of his agent, never an ID. A sentence speaks to whoever reads it. */
  name(person: string, stay: Stay, agent?: string | null): Name;
  /** His name in a list or among choices, where whoever reads it stands beside the others. */
  listed(person: string, stay: Stay): Name;
  /** Names come with the identities, which can load or change while a page stands open. */
  follow(stay: Stay, tell: () => void): () => void;
}

export function personNames(context: Context): PersonNames {
  let identity: IdentityReads | undefined;
  context.defer(context.items(identityReads, ([item]) => {
    identity = item?.code;
    if (item && !item.code) void item.load().then(code => { if (!context.signal.aborted) identity = code; }, () => {});
  }));
  const called = (me: Name): PersonNames["name"] => (person, stay, agent) => {
    if (!agent && person === stay.me) return me;
    const [zh, en] = authorLabel(nameAuthor({ person, agent }, { me: stay.me, workspace: stay.workspace.kind, device: context.device, identity, nameOf: id => stay.nameOf(id) }));
    return { zh, en };
  };
  return {
    name: called({ zh: "你", en: "you" }), listed: called({ zh: "我", en: "You" }),
    follow(stay, tell) {
      if (typeof stay.on === "function") stay.on(identityChanged, tell);
      return typeof stay.items === "function" ? stay.items(identityReads, ([item]) => { tell(); if (item && !item.code) void item.load().then(tell, () => {}); }) : () => {};
    },
  };
}
