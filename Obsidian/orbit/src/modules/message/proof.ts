import type { IdentityReads, RecordProof, Wrote } from "../../contracts/identity.ts";
import { needsUnprovenSign, recordProof, type ProofStamp } from "../../shared/record-proof.ts";

export interface ProofContext {
  readonly workspace: "solo" | "team";
  readonly private?: boolean | undefined;
  readonly identity?: Pick<IdentityReads, "proof"> | null | undefined;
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

export const provenStamps = (
  identity: IdentityReads | undefined,
  workspace: "solo" | "team",
  stamps: ProofStamp | readonly (ProofStamp | null | undefined)[],
  privateRow?: boolean,
): boolean => {
  if (!identity?.proof) return true;
  return proofIsProven(proofOf(stamps, { workspace, private: privateRow, identity }));
};

export const provenBy = (
  identity: IdentityReads | undefined,
  workspace: "solo" | "team",
  row: { readonly $: { readonly made: ProofStamp; readonly last?: ProofStamp; readonly private?: boolean } } | null | undefined,
): boolean => {
  if (!identity?.proof) return true;
  if (!row) return true;
  return provenStamps(identity, workspace, [row.$.made, row.$.last], row.$.private);
};
