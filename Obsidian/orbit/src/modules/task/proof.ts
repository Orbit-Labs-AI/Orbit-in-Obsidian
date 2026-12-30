import type { IdentityReads, RecordProof, Wrote as ContractWrote } from "../../contracts/identity.ts";
import { tasks, type Task, type TaskField } from "../../contracts/task.ts";
import type { Look } from "../../kernel/index.ts";
import { identities, type Who, type Wrote } from "../../shared/held.ts";
import { recordProof, type ProofStamp } from "../../shared/record-proof.ts";

export interface ProofReads {
  readonly proof?: IdentityReads["proof"] | undefined;
}

export interface ProofContext {
  readonly workspace: "solo" | "team";
  readonly identity?: ProofReads | null | undefined;
  readonly private?: boolean | undefined;
}

export const proofChecker = (identity?: ProofReads | null | undefined): Pick<IdentityReads, "proof"> | null =>
  typeof identity?.proof === "function" ? { proof: identity.proof } : null;

const toProofStamp = (stamp: ProofStamp | ContractWrote | Wrote | null | undefined): ProofStamp | null => {
  if (!stamp) return null;
  return {
    device: stamp.device ?? null,
    ...(stamp.act !== undefined ? { act: stamp.act } : {}),
    ...(stamp.by !== undefined ? { by: stamp.by } : {}),
    ...(stamp.key !== undefined ? { key: stamp.key } : {}),
    ...(stamp.group !== undefined ? { group: stamp.group } : {}),
    ...(stamp.old !== undefined ? { old: stamp.old } : {}),
  };
};

export interface ProofRightContext extends ProofContext {
  readonly device: string;
  readonly person: string;
}

const stampKey = (stamp: ProofStamp): string =>
  JSON.stringify([stamp.act ?? null, stamp.key ?? null, stamp.group ?? null, stamp.device ?? null, stamp.by?.person ?? null]);

export function uniqueStamps(stamps: readonly (ProofStamp | null | undefined)[]): ProofStamp[] {
  const seen = new Set<string>(), out: ProofStamp[] = [];
  for (const stamp of stamps) {
    if (!stamp) continue;
    const key = stampKey(stamp);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(stamp);
  }
  return out;
}

export function stampProof(stamp: ProofStamp | ContractWrote | Wrote | null | undefined, context: ProofContext): RecordProof {
  return recordProof(toProofStamp(stamp), { workspace: context.workspace, private: context.private, identity: proofChecker(context.identity) });
}

const keyOfOf = (type: unknown): ((member: unknown) => string) => {
  const candidate = typeof type === "object" && type !== null && "keyOf" in type ? type.keyOf : undefined;
  if (typeof candidate === "function") return member => String(candidate.call(undefined, member));
  return String;
};

const fieldOf = (row: Task, field: string): unknown => {
  for (const [name, value] of Object.entries(row)) if (name === field) return value;
  return undefined;
};

export function taskStamps(look: Pick<Look, "wrote">, row: Task): ProofStamp[] {
  const stamps: (ProofStamp | null)[] = [row.$.made, row.$.last];
  for (const [name, type] of Object.entries(tasks.fields)) {
    const field = name as TaskField, value = fieldOf(row, name);
    if (type.merges === "each") {
      if (Array.isArray(value)) {
        const keyOf = keyOfOf(type);
        for (const member of value) {
          const memberKey = keyOf(member);
          if (memberKey) stamps.push(look.wrote(tasks, row.key, field, memberKey));
        }
      }
    } else if (type.merges === "names" || type.merges === "persons") {
      if (value !== null && typeof value === "object") {
        for (const memberKey of Object.keys(value)) stamps.push(look.wrote(tasks, row.key, field, memberKey));
      }
    } else {
      stamps.push(look.wrote(tasks, row.key, field));
    }
  }
  return uniqueStamps(stamps);
}

export function taskProof(look: Pick<Look, "wrote">, row: Task, context: ProofContext): RecordProof {
  const secret = Boolean(row.$.private);
  if (context.workspace === "solo" || secret) {
    return recordProof(row.$.made, { workspace: context.workspace, private: secret, identity: proofChecker(context.identity) });
  }
  return recordProof(taskStamps(look, row), { workspace: context.workspace, private: false, identity: proofChecker(context.identity) });
}

export const ownDeviceWrite = (wrote: Pick<Wrote, "by" | "device" | "old">, device: string, person: string): boolean =>
  !wrote.old && wrote.device === device && (wrote.by?.person === person || wrote.by?.person === "me");

export const keepsProof = (wrote: Wrote, context: ProofRightContext): boolean => {
  if (context.workspace === "solo" || context.private) return true;
  if (ownDeviceWrite(wrote, context.device, context.person)) return true;
  const proof = stampProof(wrote, context);
  return proof.state === "proven" || (Boolean(wrote.old) && proof.why === "old");
};

const recordStamp = (wrote: Wrote): boolean => wrote.act !== undefined || wrote.key !== undefined || wrote.old !== undefined;

export function proofWho(
  workspace: "solo" | "team",
  me: string,
  device: string,
  identity: ProofReads | null | undefined,
  options: { readonly old?: boolean | undefined; readonly private?: boolean | undefined } = {},
): Who {
  const base = identities(workspace, me, device, options.old ? { old: true } : undefined);
  if (workspace === "solo" || options.private || typeof identity?.proof !== "function") return base;
  return (id, wrote, role) => {
    if (!recordStamp(wrote)) return base(id, wrote, role);
    return keepsProof(wrote, { workspace, identity, device, person: me, private: options.private }) ? base(id, wrote, role) : null;
  };
}
