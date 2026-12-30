import type { RecordProof, Wrote } from "../../contracts/identity.ts";
import { needsUnprovenSign, recordProof, type ProofStamp } from "../../shared/record-proof.ts";

export type ProofSource = { readonly proof?: ((wrote: Wrote) => RecordProof) | undefined } | null | undefined;

export interface ProofContext {
  readonly workspace: "solo" | "team";
  readonly private?: boolean | undefined;
  readonly identity?: ProofSource;
}

export interface StampedRow {
  readonly $: { readonly made: ProofStamp; readonly last?: ProofStamp; readonly private?: boolean };
}

const filteredStamps = (stamps: ProofStamp | readonly (ProofStamp | null | undefined)[]): ProofStamp[] =>
  (Array.isArray(stamps) ? stamps : [stamps]).filter((one): one is ProofStamp => Boolean(one));

export function proofOf(stamps: ProofStamp | readonly (ProofStamp | null | undefined)[], context: ProofContext): RecordProof {
  const checker = context.identity?.proof;
  return recordProof(stamps, {
    workspace: context.workspace,
    private: context.private,
    ...(checker ? { proof: (wrote: Wrote) => checker(wrote) } : {}),
  });
}

export const proofNeedsSign = (proof: RecordProof | undefined): boolean => Boolean(proof && needsUnprovenSign(proof));

export const proofIsProven = (proof: RecordProof | undefined): boolean => proof?.state === "proven";

export const isCredited = (proof: RecordProof | undefined): boolean =>
  Boolean(proof && (proof.state === "proven" || (proof.state === "unproven" && proof.why === "old")));

export function isCreditedTo(
  stamps: ProofStamp | readonly (ProofStamp | null | undefined)[],
  subject: { readonly person: string; readonly agent?: string | null | undefined },
  context: ProofContext,
): boolean {
  const list = filteredStamps(stamps);
  if (!list.length) return false;
  return list.every(stamp => {
    const proof = proofOf(stamp, context);
    if (!isCredited(proof)) return false;
    if (!(subject.agent ? stamp.by?.agent?.id === subject.agent : !stamp.by?.agent)) return false;
    if (proof.person !== null && proof.person === subject.person) return true;
    if (subject.person === "me" && stamp.by?.person === "me") return true;
    return proof.state === "unproven" && proof.why === "old" && stamp.by?.person === subject.person;
  });
}

export const provenSubject = (
  stamps: ProofStamp | readonly (ProofStamp | null | undefined)[],
  subject: { readonly person: string; readonly agent?: string | null | undefined },
  context: ProofContext,
): boolean => isCreditedTo(stamps, subject, context);

export const attachProof = <T extends { readonly thread: K }, K>(rows: readonly T[], proofFor: (thread: K) => RecordProof): readonly (T & { readonly proof: RecordProof })[] =>
  rows.map(row => ({ ...row, proof: proofFor(row.thread) }));

export function threadProof(
  thread: StampedRow | undefined,
  comments: readonly StampedRow[],
  privateRow: boolean | undefined,
  context: Omit<ProofContext, "private">,
): RecordProof {
  return proofOf([
    thread?.$.made, thread?.$.last,
    ...comments.flatMap(row => [row.$.made, row.$.last]),
  ], { ...context, private: privateRow });
}

export function threadProofs<K>(
  threads: readonly { readonly thread: K; readonly row: StampedRow | undefined }[],
  comments: readonly (StampedRow & { readonly thread?: K | null })[],
  context: Omit<ProofContext, "private">,
): ReadonlyMap<K, RecordProof> {
  const grouped = Map.groupBy(
    comments.filter((one): one is StampedRow & { readonly thread: K } => one.thread !== null && one.thread !== undefined),
    one => one.thread,
  );
  return new Map(threads.map(({ thread, row }) => [thread, threadProof(row, grouped.get(thread) ?? [], row?.$.private, context)]));
}
