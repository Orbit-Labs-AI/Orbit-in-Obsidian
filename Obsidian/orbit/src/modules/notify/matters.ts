import type { Reminded } from "../../contracts/calendar.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import type { Listed } from "../../contracts/inbox.ts";
import { tells, words, type Matter } from "../../contracts/notify.ts";
import { digest, type Context } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";

export function waitingMatter(context: Context, one: Listed, identity?: IdentityReads): Matter | null {
  const rule = tells[one.kind];
  if (!rule) return null;
  const { source, entry, round, until, item, from } = one;
  if (from?.person === context.me && !from.agent) return null;
  if (context.workspace.kind === "solo" && one.kind === "revise" && !from?.agent) return null;
  const label = from && authorLabel(nameAuthor(from, {
    me: context.me, workspace: context.workspace.kind, device: context.device, identity, nameOf: id => context.nameOf(id),
  }));
  const who = label ? context.say({ zh: label[0], en: label[1] }) : context.say(words.who);
  const where = one.where || context.say(words.where);
  return {
    matter: `matter:${digest(JSON.stringify([source, entry, round, until]))}`, source,
    kind: context.workspace.kind === "solo" ? rule.alone : rule.team,
    group: digest(JSON.stringify(["inbox", one.kind, item, from?.person, from?.agent])),
    ...(from?.agent && { agent: digest(JSON.stringify([from.person, from.agent])), report: one.kind === "accept" || one.kind === "message" }),
    single: one.kind === "mention" || one.kind === "assigned", item,
    title: rule.title === "name" ? one.title : where,
    says: context.say(rule.says, { who, where, title: one.title }),
    words: rule.title === "words" ? one.title : one.line, private: one.private !== false, from: one.since,
  };
}

export function reminder(context: Context, { day, counts, only }: Reminded): Matter {
  const title = context.say(words.reminders), group = digest("calendar.reminded:" + day);
  return {
    matter: `matter:${group}`, source: "calendar.reminded", kind: "always", group, single: true, item: only ?? null,
    title, says: title + " · " + Object.values(counts).reduce((sum, n) => sum + n, 0),
    words: null, private: false, from: null,
  };
}
