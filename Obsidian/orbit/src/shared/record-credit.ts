import type { IdentityReads, RecordProof, Wrote as Written } from "../contracts/identity.ts";
import { authorOf } from "./author.ts";
import { identities, type Who } from "./held.ts";
import { recordProof, type ProofStamp } from "./record-proof.ts";

export interface ProofSource {
  readonly listed?: IdentityReads["listed"];
  readonly proof?: ((wrote: Written) => RecordProof) | undefined;
}

export interface CreditContext {
  readonly workspace: "solo" | "team";
  readonly private?: boolean | undefined;
  readonly identity?: ProofSource | null | undefined;
}

type Stamps<S extends ProofStamp = ProofStamp> = S | null | undefined | readonly (S | null | undefined)[];

const present = <S extends ProofStamp>(stamps: Stamps<S>): S[] =>
  (Array.isArray(stamps) ? stamps : [stamps]).filter((one): one is S => Boolean(one));

const isOpen = ({ workspace, private: secret }: CreditContext): boolean => workspace === "solo" || Boolean(secret);

/** Until the identity is there, nobody has judged the import: an earlier Orbit's record is "loading", never "old". */
export function proofOf(stamps: Stamps, context: CreditContext): RecordProof {
  const { workspace, private: secret, identity } = context;
  const proof = recordProof(stamps, { workspace, private: secret, proof: identity?.proof });
  return proof.why === "old" && !isOpen(context) && !identity?.proof ? { ...proof, state: "unknown", why: "loading" } : proof;
}

/** The one rule for "this counts as his": proven, or brought over from an earlier Orbit under a proven import. */
export const creditsProof = (proof: RecordProof): boolean =>
  proof.state === "proven" || proof.state === "unproven" && proof.why === "old";

export const isCredited = (stamp: ProofStamp | null | undefined, context: CreditContext): boolean =>
  isOpen(context) || Boolean(stamp) && creditsProof(proofOf(stamp, context));

/** Whom it counts for: the one whom the proof names, or under a proven import the author whom the earlier Orbit wrote. */
export function creditedPerson(stamp: ProofStamp | null | undefined, context: CreditContext): string | null {
  const proof = proofOf(stamp, context);
  return !creditsProof(proof) ? null : proof.state === "proven" ? proof.person : stamp?.by?.person ?? null;
}

interface CreditHome { readonly workspace: { readonly kind: "solo" | "team" }; isPrivateAct(act: string): boolean }

/** For a module that names the writer of a record. Until the identity is there, nobody is named. */
export const creditedBy = (context: CreditHome, identity: () => ProofSource | undefined) => (stamp: ProofStamp & { readonly act: string }): string | null =>
  creditedPerson(stamp, { workspace: context.workspace.kind, private: context.isPrivateAct(stamp.act), identity: identity() });

export interface CreditedSubject {
  readonly person: string;
  readonly agent?: string | null | undefined;
}

export interface CreditedAuthor {
  readonly person: string;
  readonly agent: string | null;
}

/** Who a record counts as: its made and last stamps must both be credited, and the proof may name the person as it is now. */
export function creditedAuthor(made: ProofStamp | null | undefined, last: ProofStamp | null | undefined, context: CreditContext): CreditedAuthor | null {
  const by = authorOf(made), person = creditedPerson(made, context);
  if (!by || person === null || last && !isCredited(last, context)) return null;
  return { person, agent: by.agent?.id ?? null };
}

/** A record from before the team says "me" in its stamp and in its own fields, while its proof names the owner: both are him. */
export function isCreditedTo(stamps: Stamps, subject: CreditedSubject, context: CreditContext): boolean {
  const list = present(stamps);
  return list.length > 0 && list.every(stamp => {
    const proof = proofOf(stamp, context), written = stamp.by?.person;
    const isHis = subject.person === (proof.state === "proven" ? proof.person : written) || subject.person === "me" && written === "me";
    return creditsProof(proof) && isHis && (subject.agent ? stamp.by?.agent?.id === subject.agent : !stamp.by?.agent);
  });
}

interface StampedRow<S extends ProofStamp> {
  readonly $: { readonly made: S; readonly last: S; readonly private: boolean };
}

interface FieldShape {
  readonly merges?: string | undefined;
  readonly keyOf?: ((member: never) => string) | undefined;
}

export interface StampedHome {
  readonly id: string;
  readonly fields: Readonly<Record<string, FieldShape>>;
}

export interface StampLook<H extends StampedHome, K extends string, S extends ProofStamp> {
  get(of: H, key: K): StampedRow<S> | undefined;
  deleted(of: H, key: K): StampedRow<S> | undefined;
  wrote(of: H, key: K, field: never, member?: string): S | null;
}

interface OldWords {
  readonly by?: ProofStamp["by"];
  readonly made?: { readonly by?: ProofStamp["by"] } | undefined;
}

/** What `past` tells of one change, as the record itself would carry it: words brought over are the earlier author's, and whoever brought them answers for the import. */
export function changeStamp(stamp: ProofStamp, old: OldWords | undefined): ProofStamp {
  if (!old) return stamp;
  const { by, ...rest } = stamp;
  return { ...rest, device: null, by: (old.made ?? old).by, old: { ...old, ...by && { broughtBy: by } } };
}

const stampKey = (stamp: ProofStamp): string =>
  JSON.stringify([stamp.act ?? null, stamp.key ?? null, stamp.group ?? null, stamp.device ?? null, stamp.by?.person ?? null]);

const memberKeys = (shape: FieldShape, value: unknown): readonly string[] => {
  if (shape.merges !== "each") return value !== null && typeof value === "object" ? Object.keys(value) : [];
  const { keyOf } = shape;
  return Array.isArray(value) ? value.map(member => keyOf ? keyOf(member as never) : String(member)).filter(Boolean) : [];
};

/** Every stamp that still speaks in this record: made, last, and each field and member as it stands, each act once. */
export function recordStamps<H extends StampedHome, K extends string, S extends ProofStamp>(look: StampLook<H, K, S>, of: H, key: K): S[] {
  const row = look.get(of, key) ?? look.deleted(of, key), values = new Map<string, unknown>(Object.entries(row ?? {}));
  const stamps: (S | null)[] = row ? [row.$.made, row.$.last] : [look.wrote(of, key, "$gone" as never)];
  for (const [name, shape] of Object.entries(of.fields)) {
    if (shape.merges === "each" || shape.merges === "names" || shape.merges === "persons") {
      for (const member of memberKeys(shape, values.get(name))) stamps.push(look.wrote(of, key, name as never, member));
    } else stamps.push(look.wrote(of, key, name as never));
  }
  const once = new Map<string, S>();
  for (const stamp of present(stamps)) if (!once.has(stampKey(stamp))) once.set(stampKey(stamp), stamp);
  return [...once.values()];
}

export function recordProofOf<H extends StampedHome, K extends string, S extends ProofStamp>(
  look: StampLook<H, K, S>, of: H, key: K, context: Omit<CreditContext, "private">,
): RecordProof {
  const row = look.get(of, key) ?? look.deleted(of, key), secret = Boolean(row?.$.private);
  return proofOf(context.workspace === "solo" || secret ? row?.$.made : recordStamps(look, of, key), { ...context, private: secret });
}

export function proofWho(
  workspace: "solo" | "team", me: string, device: string, identity: ProofSource | null | undefined,
  { old, private: secret }: { readonly old?: boolean | undefined; readonly private?: boolean | undefined } = {},
): Who {
  const read = identities(workspace, me, device, { old: !!old, listed: secret ? undefined : identity?.listed });
  if (workspace === "solo" || secret) return read;
  return (id, wrote, role) => {
    const { act, ...rest } = wrote, recorded = act !== undefined || wrote.key !== undefined || wrote.old !== undefined;
    return !recorded || isCredited({ ...rest, ...act !== undefined && { act } }, { workspace, identity }) ? read(id, wrote, role) : null;
  };
}
