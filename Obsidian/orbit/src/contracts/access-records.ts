import { give, point, type AnyCollection, type Change, type FieldOf, type Given, type KeyOf, type LongText, type Look, type May, type Rec, type Stamp } from "../kernel/index.ts";
import type { Actor } from "./access.ts";

type Written<T> = T extends LongText ? string : T;
export function recordAccess(allowed: boolean): May {
  return allowed ? { yes: true } : { yes: false, code: "not-allowed", says: { en: "You cannot change this record.", zh: "你无权修改这条记录。" } };
}

export interface Known<C extends AnyCollection> {
  readonly before: Rec<C>;
  readonly wrote: (field: FieldOf<C>, member?: string) => Stamp | null;
}
declare const readsOf: unique symbol;

export type RecordChange<C extends AnyCollection, R extends AnyCollection = never> = {
  readonly [readsOf]?: (of: R) => void;
  readonly key: KeyOf<C>;
  readonly visible?: Look;
  readonly after?: Readonly<Record<string, unknown>>;
  readonly batch?: readonly Change[];
  readonly peers?: readonly (Known<C> & { readonly key: KeyOf<C> })[];
  readonly other: <O extends C | R>(of: O, key: KeyOf<O>, include?: "restoring") => Known<O> | "new" | null;
} & (
  | { readonly is: "create"; readonly set: { readonly [F in FieldOf<C>]?: Written<Rec<C>[F]> } }
  | Known<C> & { readonly is: "delete" | "restore" }
  | Known<C> & { [F in FieldOf<C>]: { readonly is: "change"; readonly field: F; readonly old: Rec<C>[F]; readonly new: Written<Rec<C>[F]> } }[FieldOf<C>]
);

export type MayChange<C extends AnyCollection, R extends AnyCollection = never> = (change: RecordChange<C, R>, by: Actor) => May;
export interface RecordRule<C extends AnyCollection = AnyCollection, R extends AnyCollection = AnyCollection> { readonly of: C; readonly reads: readonly R[]; readonly may: MayChange<C, R> }

type DeclaredRule = Omit<RecordRule, "may"> & { readonly may: RecordRule["may"] | "owner" };
export const recordRules = point<DeclaredRule, RecordRule["may"]>({ id: "access.record-rules", feature: "access.check", name: { zh: "谁可以修改记录", en: "Who may change a record" } });

export function recordRule<C extends AnyCollection, R extends AnyCollection = never>(of: C, may: MayChange<C, NoInfer<R>>, reads?: readonly R[]): Given<never>;
export function recordRule<C extends AnyCollection, R extends AnyCollection = never>(of: C, may: "owner", reads?: readonly R[]): Given<MayChange<C, R>>;
export function recordRule<C extends AnyCollection, R extends AnyCollection>(of: C, may: MayChange<C, R> | "owner", reads: readonly R[] = []): Given {
  return give(recordRules, { id: of.id, feature: of.feature, data: { of, reads, may } });
}
