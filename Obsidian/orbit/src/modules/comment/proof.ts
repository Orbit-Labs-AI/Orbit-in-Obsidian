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

const unmarked = (list: readonly ProofStamp[]): boolean =>
  list.length > 0 && list.every(one => one.key === undefined && one.group === undefined && one.old === undefined);
export function proofOf(stamps: ProofStamp | readonly (ProofStamp | null | undefined)[], context: ProofContext): RecordProof {
  const checker = context.identity?.proof;
  const list = filteredStamps(stamps);
  if (!checker && context.workspace === "team" && !context.private && unmarked(list)) {
    return { state: "proven", device: list[0]!.device ?? null, deviceName: null, signer: null, person: list[0]!.by?.person ?? null };
  }
  return recordProof(stamps, {
    workspace: context.workspace,
    private: context.private,
    ...(checker ? { proof: (wrote: Wrote) => checker(wrote) } : {}),
  });
}

export const proofNeedsSign = (proof: RecordProof | undefined): boolean => Boolean(proof && needsUnprovenSign(proof));

export const proofIsProven = (proof: RecordProof | undefined): boolean => proof?.state === "proven";

export function provenSubject(
  stamps: ProofStamp | readonly (ProofStamp | null | undefined)[],
  subject: { readonly person: string; readonly agent?: string | null | undefined },
  context: ProofContext,
): boolean {
  const list = filteredStamps(stamps);
  if (!list.length) return false;
  return list.every(stamp => {
    const proof = proofOf(stamp, context);
    return proof.state === "proven" && proof.person === subject.person &&
      (subject.agent ? stamp.by?.agent?.id === subject.agent : !stamp.by?.agent);
  });
}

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
