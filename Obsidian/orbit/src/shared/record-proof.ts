import type { IdentityReads, ProofReason, ProofState, RecordProof, Wrote } from "../contracts/identity.ts";

export const UNPROVEN_SIGN = "shield-alert" as const;
export const UNPROVEN_LABEL: readonly [zh: string, en: string] = ["未核实", "Unproven"];
export const UNPROVEN_SENTENCE: readonly [zh: string, en: string] = [
  "未能确认这条记录由哪台设备写入。内容照常保留，但不能视为该成员本人所写。",
  "Orbit could not confirm which device wrote this. The words are kept, but they don't count as this member's own.",
];
export const BEFORE_TEAM_SENTENCE: readonly [zh: string, en: string] = [
  "写于建立团队之前。",
  "Written before the team was set up.",
];
export const EARLIER_ORBIT_SENTENCE: readonly [zh: string, en: string] = [
  "来自旧版 Orbit，作者未经核实。",
  "From an earlier Orbit; the author was not confirmed.",
];
export const UNPROVEN_CHECK_DEVICE: readonly [zh: string, en: string] = ["查看设备", "Show the device"];

export type ProofStamp = Pick<Wrote, "act" | "by" | "device" | "key" | "group" | "old">;

export interface RecordProofContext {
  readonly workspace: "solo" | "team";
  readonly private?: boolean | undefined;
  readonly identity?: Pick<IdentityReads, "proof"> | null | undefined;
  readonly proof?: ((wrote: Wrote) => RecordProof) | null | undefined;
}

export const needsUnprovenSign = (proof: RecordProof): boolean =>
  (proof.state === "unknown" && proof.why !== "loading") || (proof.state === "unproven" && proof.why !== "old");

export const proofNeedsSign = (proof: RecordProof | undefined): boolean => Boolean(proof && needsUnprovenSign(proof));

const severity = (proof: RecordProof): number => {
  if (proof.state === "unproven") return proof.why === "old" ? 2 : 0;
  if (proof.state === "unknown") return 1;
  return proof.why === "before-team" ? 3 : 4;
};

const defaultReason = (state: ProofState, wrote: Wrote): ProofReason | undefined =>
  state === "proven" ? undefined : state === "unknown" ? "device" : wrote.old ? "old" : "unsigned";

const evaluateOne = (stamp: ProofStamp, context: RecordProofContext): RecordProof => {
  if (context.workspace === "solo" || context.private) {
    return {
      state: "proven",
      device: stamp.device ?? null,
      deviceName: null,
      signer: stamp.key ?? null,
      person: stamp.by?.person ?? null,
    };
  }
  const checker = context.proof ?? context.identity?.proof;
  if (checker) return checker(stamp);
  if (stamp.old) {
    return { state: "unproven", why: stamp.key ? "old" : "unsigned", device: null, deviceName: null, signer: stamp.key ?? null, person: null };
  }
  if (!stamp.key) {
    return { state: "unproven", why: "unsigned", device: stamp.device ?? null, deviceName: null, signer: null, person: null };
  }
  return { state: "unknown", why: "loading", device: stamp.device ?? null, deviceName: null, signer: stamp.key, person: null };
};

export function recordProof(
  stamps: ProofStamp | null | undefined | readonly (ProofStamp | null | undefined)[],
  context: RecordProofContext,
): RecordProof {
  const list = (Array.isArray(stamps) ? stamps : [stamps]).filter((one): one is ProofStamp => Boolean(one));
  if (!list.length) {
    return context.workspace === "solo" || context.private
      ? { state: "proven", device: null, deviceName: null, signer: null, person: null }
      : { state: "unproven", why: "unsigned", device: null, deviceName: null, signer: null, person: null };
  }
  let chosen = evaluateOne(list[0]!, context);
  for (let i = 1; i < list.length && severity(chosen) > 0; i++) {
    const next = evaluateOne(list[i]!, context);
    if (severity(next) < severity(chosen)) chosen = next;
  }
  return chosen;
}

export const isRecordProven = (
  stamps: ProofStamp | null | undefined | readonly (ProofStamp | null | undefined)[],
  context: RecordProofContext,
): boolean => recordProof(stamps, context).state === "proven";

export type ProofStandInAnswer = ProofState | (Partial<RecordProof> & { readonly state: ProofState });

/** Stand-in for testing modules before Store populates Stamp.key or without full Identity. */
export function proofStandIn(
  answers:
    | ProofStandInAnswer
    | Readonly<Record<string, ProofStandInAnswer>>
    | ((wrote: Wrote) => ProofStandInAnswer | undefined),
  fallback: ProofState = "proven",
): (wrote: Wrote) => RecordProof {
  const resolve = (wrote: Wrote): ProofStandInAnswer => {
    if (typeof answers === "function") return answers(wrote) ?? fallback;
    if (typeof answers === "string") return answers;
    if ("state" in answers && typeof answers.state === "string" && (answers.state === "proven" || answers.state === "unknown" || answers.state === "unproven")) {
      return answers as ProofStandInAnswer;
    }
    const table = answers as Readonly<Record<string, ProofStandInAnswer>>;
    return (wrote.act ? table[wrote.act] : undefined)
      ?? (wrote.key ? table[wrote.key] : undefined)
      ?? (wrote.group ? table[wrote.group] : undefined)
      ?? (wrote.device ? table[wrote.device] : undefined)
      ?? fallback;
  };
  return wrote => {
    const raw = resolve(wrote);
    const partial = typeof raw === "string" ? { state: raw } : raw;
    const state = partial.state;
    const why = partial.why !== undefined ? partial.why : defaultReason(state, wrote);
    return {
      state,
      ...(why !== undefined ? { why } : {}),
      device: partial.device !== undefined ? partial.device : wrote.device ?? null,
      deviceName: partial.deviceName ?? null,
      signer: partial.signer !== undefined ? partial.signer : wrote.key ?? null,
      person: partial.person !== undefined ? partial.person : state === "proven" ? wrote.by?.person ?? null : null,
    };
  };
}
