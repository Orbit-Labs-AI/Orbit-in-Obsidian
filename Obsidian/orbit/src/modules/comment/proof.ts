import type { RecordProof } from "../../contracts/identity.ts";
import { proofOf, type CreditContext } from "../../shared/record-credit.ts";
import { needsUnprovenSign, type ProofStamp } from "../../shared/record-proof.ts";

export { creditsProof, isCredited, isCreditedTo } from "../../shared/record-credit.ts";
export { proofOf } from "../../shared/record-credit.ts";
export type { CreditContext as ProofContext, ProofSource } from "../../shared/record-credit.ts";
export const proofNeedsSign = (proof: RecordProof | undefined): boolean => Boolean(proof && needsUnprovenSign(proof));

export interface StampedRow {
  readonly $: { readonly made: ProofStamp; readonly last?: ProofStamp; readonly private?: boolean };
}

export const attachProof = <T extends { readonly thread: K }, K>(rows: readonly T[], proofFor: (thread: K) => RecordProof): readonly (T & { readonly proof: RecordProof })[] =>
  rows.map(row => ({ ...row, proof: proofFor(row.thread) }));

export function threadProof(
  thread: StampedRow | undefined,
  comments: readonly StampedRow[],
  privateRow: boolean | undefined,
  context: Omit<CreditContext, "private">,
): RecordProof {
  return proofOf([
    thread?.$.made, thread?.$.last,
    ...comments.flatMap(row => [row.$.made, row.$.last]),
  ], { ...context, private: privateRow });
}

export function threadProofs<K>(
  threads: readonly { readonly thread: K; readonly row: StampedRow | undefined }[],
  comments: readonly (StampedRow & { readonly thread?: K | null })[],
  context: Omit<CreditContext, "private">,
): ReadonlyMap<K, RecordProof> {
  const grouped = Map.groupBy(
    comments.filter((one): one is StampedRow & { readonly thread: K } => one.thread !== null && one.thread !== undefined),
    one => one.thread,
  );
  return new Map(threads.map(({ thread, row }) => [thread, threadProof(row, grouped.get(thread) ?? [], row?.$.private, context)]));
}
