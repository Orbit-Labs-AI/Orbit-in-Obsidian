import type { IdentityReads, RecordProof } from "../../contracts/identity.ts";
import type { AnyCollection, Key, Look, Stamp, Type } from "../../kernel/index.ts";
import { recordProof, type ProofStamp } from "../../shared/record-proof.ts";

export interface ProofReads {
  readonly proof?: IdentityReads["proof"] | undefined;
}

type Context = { readonly workspace: "solo" | "team"; readonly identity?: ProofReads | null | undefined; readonly private?: boolean | undefined };

const proofChecker = (identity?: ProofReads | null | undefined): Pick<IdentityReads, "proof"> | null =>
  typeof identity?.proof === "function" ? { proof: identity.proof } : null;

const stampKey = (stamp: ProofStamp): string =>
  JSON.stringify([stamp.act ?? null, stamp.key ?? null, stamp.group ?? null, stamp.device ?? null, stamp.by?.person ?? null]);

export function uniqueStamps(stamps: readonly (Stamp | null | undefined)[]): Stamp[] {
  const seen = new Set<string>(), out: Stamp[] = [];
  for (const stamp of stamps) {
    if (!stamp) continue;
    const key = stampKey(stamp);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(stamp);
  }
  return out;
}

const readField = (row: unknown, field: string): unknown => {
  if (row === null || typeof row !== "object") return undefined;
  for (const [name, value] of Object.entries(row)) if (name === field) return value;
  return undefined;
};

const memberKeys = (schema: Type<unknown>, value: unknown): readonly string[] => {
  if (schema.merges === "each") {
    if (!Array.isArray(value)) return [];
    const candidate = "keyOf" in schema ? schema.keyOf : undefined;
    const keyOf = typeof candidate === "function" ? (member: unknown) => String(candidate.call(undefined, member)) : String;
    const keys: string[] = [];
    for (const member of value) {
      const id = keyOf(member);
      if (id) keys.push(id);
    }
    return keys;
  }
  if (schema.merges === "names" || schema.merges === "persons") return value !== null && typeof value === "object" ? Object.keys(value) : [];
  return [];
};

export function recordStamps(look: Pick<Look, "get" | "deleted" | "wrote">, of: AnyCollection, key: Key): Stamp[] {
  const row = look.get(of, key) ?? look.deleted(of, key);
  const stamps: (Stamp | null)[] = [];
  if (row) stamps.push(row.$.made, row.$.last);
  else stamps.push(look.wrote(of, key, "$gone" as never));
  const fields = of.fields as Readonly<Record<string, Type<unknown>>>;
  for (const [name, schema] of Object.entries(fields)) {
    const value = readField(row, name);
    if (schema.merges === "each" || schema.merges === "names" || schema.merges === "persons") {
      for (const id of memberKeys(schema, value)) stamps.push(look.wrote(of, key, name as never, id));
    } else {
      stamps.push(look.wrote(of, key, name as never));
    }
  }
  return uniqueStamps(stamps);
}

export function stampProof(stamp: ProofStamp | null | undefined, context: Context): RecordProof {
  return recordProof(stamp, { workspace: context.workspace, private: context.private, identity: proofChecker(context.identity) });
}

export function recordProofOf(look: Pick<Look, "get" | "deleted" | "wrote">, of: AnyCollection, key: Key, context: Context): RecordProof {
  const row = look.get(of, key) ?? look.deleted(of, key);
  if (context.workspace === "solo" || context.private) {
    return recordProof(row?.$.made ?? look.wrote(of, key, "$gone" as never), { workspace: context.workspace, private: context.private, identity: proofChecker(context.identity) });
  }
  return recordProof(recordStamps(look, of, key), { workspace: context.workspace, private: false, identity: proofChecker(context.identity) });
}

