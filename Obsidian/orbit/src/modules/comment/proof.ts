import type { RecordProof, Wrote } from "../../contracts/identity.ts";
import { needsUnprovenSign, recordProof, type ProofStamp } from "../../shared/record-proof.ts";

export type ProofSource = { readonly proof?: ((wrote: Wrote) => RecordProof) | undefined } | null | undefined;

export interface ProofContext {
  readonly workspace: "solo" | "team";
  readonly private?: boolean | undefined;
  readonly identity?: ProofSource;
}

export function proofOf(stamps: ProofStamp | readonly (ProofStamp | null | undefined)[], context: ProofContext): RecordProof | undefined {
  const checker = context.identity?.proof;
  if (!checker) return undefined;
  return recordProof(stamps, {
    workspace: context.workspace,
    private: context.private,
    proof: wrote => checker(wrote),
  });
}

export const proofNeedsSign = (proof: RecordProof | undefined): boolean => Boolean(proof && needsUnprovenSign(proof));

export const proofIsProven = (proof: RecordProof | undefined): boolean => !proof || proof.state === "proven";

export function provenStamps(stamps: ProofStamp | readonly (ProofStamp | null | undefined)[], context: ProofContext): boolean {
  const proof = proofOf(stamps, context);
  return proofIsProven(proof);
}
