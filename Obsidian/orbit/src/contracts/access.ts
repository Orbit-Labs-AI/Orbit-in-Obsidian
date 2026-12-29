import { contract, give, point } from "../kernel/index.ts";
import type { AnyCollection, By, FieldOf, Given, KeyOf, LongText, May, Rec, Stamp, Watch } from "../kernel/index.ts";

export interface Actor extends By {
  readonly device: NonNullable<Stamp["device"]>;
  readonly maintains: boolean;
  readonly solo: boolean;
  readonly now: number;
  readonly restores: boolean;
}

export function recordAccess(allowed: boolean): May {
  return allowed ? { yes: true } : { yes: false, code: "not-allowed", says: { en: "You cannot change this record.", zh: "你无权修改这条记录。" } };
}

export function localRights(here: Pick<Watch, "workspace" | "me" | "role">, by: By) {
  const local = by.person === here.me;
  const solo = local && here.workspace.kind === "solo";
  return { solo, maintains: solo || local && here.role() === "maintainer" };
}

type Written<T> = T extends LongText ? string : T;
export interface Known<C extends AnyCollection> {
  readonly before: Rec<C>;
  readonly wrote: (field: FieldOf<C>, member?: string) => Stamp | null;
}
declare const readsOf: unique symbol;

export type RecordChange<C extends AnyCollection, R extends AnyCollection = never> = {
  readonly [readsOf]?: (of: R) => void;
  readonly key: KeyOf<C>;
  readonly other: <O extends C | R>(of: O, key: KeyOf<O>, include?: "restoring" | "deleted") => Known<O> | "new" | null;
} & (
  | { readonly is: "create"; readonly set: { readonly [F in FieldOf<C>]?: Written<Rec<C>[F]> } }
  | Known<C> & { readonly is: "delete" | "restore" }
  | Known<C> & { [F in FieldOf<C>]: { readonly is: "change"; readonly field: F; readonly old: Rec<C>[F]; readonly new: Written<Rec<C>[F]> } }[FieldOf<C>]
);

export type MayChange<C extends AnyCollection, R extends AnyCollection = never> = (change: RecordChange<C, R>, by: Actor) => May;
export interface RecordRule<C extends AnyCollection = any, R extends AnyCollection = any> { readonly of: C; readonly reads: readonly R[]; readonly may: MayChange<C, R> }

type DeclaredRule = Omit<RecordRule, "may"> & { readonly may: RecordRule["may"] | "owner" };
export const recordRules = point<DeclaredRule, RecordRule["may"]>({ id: "access.record-rules", feature: "access.check", name: { zh: "谁可以修改记录", en: "Who may change a record" } });

export function recordRule<C extends AnyCollection, R extends AnyCollection = never>(of: C, may: MayChange<C, NoInfer<R>>, reads?: readonly R[]): Given<never>;
export function recordRule<C extends AnyCollection, R extends AnyCollection = never>(of: C, may: "owner", reads?: readonly R[]): Given<MayChange<C, R>>;
export function recordRule<C extends AnyCollection, R extends AnyCollection>(of: C, may: MayChange<C, R> | "owner", reads: readonly R[] = []): Given {
  return give(recordRules, { id: of.id, feature: of.feature, data: { of, reads, may } });
}

export const accessModule = contract({
  id: "access", fixed: true, guards: true, points: [recordRules],
  name: { zh: "权限", en: "Permissions" },
  what: { zh: "保存、撤销或选择版本前，按同一规则检查能否修改记录。", en: "Checks the same rules before a change, an undo or a choice between versions." },
});
