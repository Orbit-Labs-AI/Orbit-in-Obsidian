import type { IdentityReads, RecordProof } from "../../contracts/identity.ts";
import { dedupeRecipients, type Message, type ReplyWait } from "../../contracts/message-records.ts";
import { isCreditedTo, proofOf, type CreditContext } from "../../shared/record-credit.ts";
import type { ProofStamp } from "../../shared/record-proof.ts";

export type StampedRow = { readonly $: { readonly made: ProofStamp; readonly last?: ProofStamp; readonly private?: boolean } };

export const messageProof = (row: StampedRow | null | undefined, context: CreditContext): RecordProof | undefined =>
  row ? proofOf([row.$.made, row.$.last], context) : undefined;

export const invitedSenders = (row: Message, identity?: IdentityReads) =>
  dedupeRecipients(row.coSenders ?? [], false, identity?.listed?.(row.$.made));

export const confirmCounts = (
  identity: IdentityReads | undefined,
  workspace: "solo" | "team",
  row: StampedRow & { readonly confirmed?: boolean | undefined; readonly sender?: { readonly to: string; readonly person: string; readonly agent?: string | undefined } | null | undefined },
  sender?: { readonly to: string; readonly person: string; readonly agent?: string | undefined } | null | undefined,
  invited?: ProofStamp,
): boolean => {
  if (!row?.$?.made || row.confirmed !== true) return false;
  const target = sender ?? row.sender;
  if (!target || row.sender && (row.sender.to !== target.to || row.sender.person !== target.person || row.sender.agent !== target.agent)) return false;
  const person = (invited && identity?.listed?.(invited)?.get(target.person)) ?? target.person;
  const subject = target.to === "agent" && target.agent ? { person, agent: target.agent } : { person };
  const stamps = [row.$.made, row.$.last], context = { workspace, private: row.$.private, identity };
  if (isCreditedTo(stamps, subject, context)) return true;

  // The invite addresses the signed device's person ID; the writer may know that same person by a roster key.
  if (workspace !== "team" || row.$.private || !identity?.who || row.sender?.to !== "person" ||
      !stamps.every(stamp => !stamp || stamp.key && !stamp.old && stamp.by?.person === target.person)) return false;
  const listed = identity.who(target.person, row.$.made);
  return !!listed && listed !== target.person && isCreditedTo(stamps, { person: listed }, context);
};

export const acknowledgementCounts = (
  identity: IdentityReads | undefined,
  workspace: "solo" | "team",
  row: StampedRow & { readonly person: string },
): boolean => Boolean(row?.$?.made) && isCreditedTo([row.$.made, row.$.last], { person: row.person }, { workspace, private: row.$.private, identity });

export const replyWaitCounts = (
  message: StampedRow & { readonly $: { readonly made: ProofStamp & { readonly by?: { readonly person: string; readonly agent?: { readonly id: string } } } } },
  wait: StampedRow & { readonly person: string },
  identity: IdentityReads | undefined,
  workspace: "solo" | "team",
): boolean => {
  if (!message?.$?.made || !wait?.$?.made) return false;
  const author = message.$.made.by;
  if (!author) return false;
  const context: CreditContext = { workspace, private: wait.$.private, identity };
  const authorSubject = { person: author.person, ...(author.agent?.id ? { agent: author.agent.id } : {}) };
  if (!isCreditedTo([message.$.made], authorSubject, { workspace, private: message.$.private, identity })) return false;
  if (!isCreditedTo([wait.$.made], authorSubject, context)) return false;
  if (wait.$.last && wait.$.last.act !== wait.$.made.act) {
    const byAuthor = isCreditedTo([wait.$.last], authorSubject, context);
    const person = identity?.listed?.(wait.$.made)?.get(wait.person) ?? wait.person;
    const byPerson = isCreditedTo([wait.$.last], { person }, context);
    if (!byAuthor && !byPerson) return false;
  }
  return true;
};

export function replyPeople(message: Message, waits: Iterable<ReplyWait>, identity: IdentityReads | undefined, workspace: "solo" | "team") {
  const people = new Map<string, ReplyWait>();
  for (const wait of waits) {
    if (wait.message !== message.message || !replyWaitCounts(message, wait, identity, workspace)) continue;
    const id = identity?.listed?.(wait.$.made)?.get(wait.person) ?? wait.person;
    if (!people.has(id) || wait.status === "waiting") people.set(id, wait);
  }
  return [...people.values()];
}
