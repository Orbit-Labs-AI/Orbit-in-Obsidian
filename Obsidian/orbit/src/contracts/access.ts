import type { FileRegister } from "./document.ts";
import { contract, give, point } from "../kernel/index.ts";
import type { AnyCollection, By, FieldOf, KeyOf, LongText, May, Rec, Stamp } from "../kernel/index.ts";

export interface Actor extends By {
  readonly device: NonNullable<Stamp["device"]>;
  readonly maintains: boolean;
  readonly solo: boolean;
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
  readonly register?: Pick<FileRegister, "about">;
  readonly other: <O extends C | R>(of: O, key: KeyOf<O>) => Known<O> | "new" | null;
  readonly who: (id: By["person"], written: Pick<Stamp, "device"> & { readonly old?: unknown }) => By["person"] | null;
} & (
  | { readonly is: "create"; readonly set: { readonly [F in FieldOf<C>]?: Written<Rec<C>[F]> } }
  | Known<C> & { readonly is: "delete" | "restore" }
  | Known<C> & { [F in FieldOf<C>]: { readonly is: "change"; readonly field: F; readonly old: Rec<C>[F]; readonly new: Written<Rec<C>[F]> } }[FieldOf<C>]
);

export type MayChange<C extends AnyCollection, R extends AnyCollection = never> = (change: RecordChange<C, R>, by: Actor) => May;
export interface RecordRule<C extends AnyCollection = any, R extends AnyCollection = any> { readonly of: C; readonly reads: readonly R[]; readonly may: MayChange<C, R> }

export const recordRules = point<RecordRule>({ id: "access.record-rules", feature: "access.check", name: { zh: "谁可以修改记录", en: "Who may change a record" } });

export const recordRule = <const C extends AnyCollection, const R extends AnyCollection = never>(of: C, may: MayChange<C, NoInfer<R>>, reads: readonly R[] = []) =>
  give(recordRules, { id: of.id, feature: of.feature, data: { of, reads, may } });

export const accessModule = contract({
  id: "access", fixed: true, guards: true, points: [recordRules],
  name: { zh: "权限", en: "Permissions" },
  what: { zh: "保存、撤销或选择版本前，按同一规则检查能否修改记录。", en: "Checks the same rules before a change, an undo or a choice between versions." },
});
