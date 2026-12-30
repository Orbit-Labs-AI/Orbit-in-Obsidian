import type { IdentityReads, RecordProof } from "../../contracts/identity.ts";
import { isCreditedTo, proofOf, type CreditContext } from "../../shared/record-credit.ts";
import { needsUnprovenSign, type ProofStamp } from "../../shared/record-proof.ts";

export { creditsProof, isCredited, isCreditedTo } from "../../shared/record-credit.ts";
export { proofOf } from "../../shared/record-credit.ts";
export type { CreditContext as ProofContext } from "../../shared/record-credit.ts";
export const proofNeedsSign = (proof: RecordProof | undefined): boolean => Boolean(proof && needsUnprovenSign(proof));

export type StampedRow = { readonly $: { readonly made: ProofStamp; readonly last?: ProofStamp; readonly private?: boolean } };

export const messageProof = (row: StampedRow | null | undefined, context: CreditContext): RecordProof | undefined =>
  row ? proofOf([row.$.made, row.$.last], context) : undefined;

export const confirmCounts = (
  identity: IdentityReads | undefined,
  workspace: "solo" | "team",
  row: StampedRow & { readonly confirmed?: boolean | undefined; readonly sender?: { readonly to: string; readonly person: string; readonly agent?: string | undefined } | null | undefined },
  sender?: { readonly to: string; readonly person: string; readonly agent?: string | undefined } | null | undefined,
): boolean => {
  if (!row?.$?.made || row.confirmed !== true) return false;
  const target = sender ?? row.sender;
  if (!target) return false;
  const subject = target.to === "agent" && target.agent ? { person: target.person, agent: target.agent } : { person: target.person };
  return isCreditedTo([row.$.made, row.$.last], subject, { workspace, private: row.$.private, identity });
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
    const byPerson = isCreditedTo([wait.$.last], { person: wait.person }, context);
    if (!byAuthor && !byPerson) return false;
  }
  return true;
};
