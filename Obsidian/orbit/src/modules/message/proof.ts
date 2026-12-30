import type { IdentityReads, RecordProof, Wrote } from "../../contracts/identity.ts";
import { needsUnprovenSign, recordProof, type ProofStamp } from "../../shared/record-proof.ts";

export interface ProofContext {
  readonly workspace: "solo" | "team";
  readonly private?: boolean | undefined;
  readonly identity?: Pick<IdentityReads, "proof"> | null | undefined;
}

export type StampedRow = { readonly $: { readonly made: ProofStamp; readonly last?: ProofStamp; readonly private?: boolean } };

export function proofOf(stamps: ProofStamp | readonly (ProofStamp | null | undefined)[], context: ProofContext): RecordProof {
  const list: ProofStamp[] = Array.isArray(stamps) ? (stamps as readonly (ProofStamp | null | undefined)[]).filter((one): one is ProofStamp => Boolean(one)) : stamps ? [stamps as ProofStamp] : [];
  const checker = context.identity?.proof;
  const plain = list.length > 0 && list.every(one => !one.key && !one.group && one.old === undefined);
  if (!checker && context.workspace === "team" && !context.private && plain) {
    const [first] = list;
    return { state: "proven", device: first!.device ?? null, deviceName: null, signer: null, person: first!.by?.person ?? null };
  }
  if (!checker) return recordProof(stamps, { workspace: context.workspace, private: context.private });
  return recordProof(stamps, { workspace: context.workspace, private: context.private, proof: (wrote: Wrote) => checker(wrote) });
}

export const proofNeedsSign = (proof: RecordProof | undefined): boolean => Boolean(proof && needsUnprovenSign(proof));

export const proofIsProven = (proof: RecordProof | undefined): boolean => Boolean(proof) && proof!.state === "proven";

export const messageProof = (row: StampedRow | null | undefined, context: ProofContext): RecordProof | undefined =>
  row ? proofOf([row.$.made, row.$.last], context) : undefined;

export function subjectProven(
  stamps: ProofStamp | readonly (ProofStamp | null | undefined)[],
  subject: { readonly person: string; readonly agent?: string | null | undefined },
  context: ProofContext,
): boolean {
  const list = (Array.isArray(stamps) ? stamps : [stamps]).filter((one): one is ProofStamp => Boolean(one));
  if (!list.length) return false;
  return list.every(one => {
    const proof = proofOf(one, context);
    return proof.state === "proven" && proof.person === subject.person &&
      (subject.agent ? one.by?.agent?.id === subject.agent : !one.by?.agent);
  });
}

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
  return subjectProven([row.$.made, row.$.last], subject, { workspace, private: row.$.private, identity });
};

export const acknowledgementCounts = (
  identity: IdentityReads | undefined,
  workspace: "solo" | "team",
  row: StampedRow & { readonly person: string },
): boolean => Boolean(row?.$?.made) && subjectProven([row.$.made, row.$.last], { person: row.person }, { workspace, private: row.$.private, identity });

export const replyWaitCounts = (
  message: StampedRow & { readonly $: { readonly made: ProofStamp & { readonly by?: { readonly person: string; readonly agent?: { readonly id: string } } } } },
  wait: StampedRow & { readonly person: string },
  identity: IdentityReads | undefined,
  workspace: "solo" | "team",
): boolean => {
  if (!message?.$?.made || !wait?.$?.made) return false;
  const author = message.$.made.by;
  if (!author) return false;
  const context: ProofContext = { workspace, private: wait.$.private, identity };
  const authorSubject = { person: author.person, ...(author.agent?.id ? { agent: author.agent.id } : {}) };
  if (!subjectProven([message.$.made], authorSubject, { workspace, private: message.$.private, identity })) return false;
  if (!subjectProven([wait.$.made], authorSubject, context)) return false;
  if (wait.$.last && wait.$.last.act !== wait.$.made.act) {
    const byAuthor = subjectProven([wait.$.last], authorSubject, context);
    const byPerson = subjectProven([wait.$.last], { person: wait.person }, context);
    if (!byAuthor && !byPerson) return false;
  }
  return true;
};
