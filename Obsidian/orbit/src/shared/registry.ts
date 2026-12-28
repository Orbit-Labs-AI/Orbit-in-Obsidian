export type Name = { readonly zh: string; readonly en: string };
export type FeatureId<Module extends string = string> = `${Module}.${string}`;
export type Solo = "hidden" | `changed: ${string}`;

export type Feature<Module extends string = string> = Name & {
  readonly id: FeatureId<Module>;
  readonly what: string;
  readonly solo?: Solo;
  readonly level?: "advanced";
};

export const kinds = [
  "operation", "command", "setting", "record", "property", "view", "event", "fence", "link",
] as const;
export type Kind = typeof kinds[number];
export type Ref = `${Kind}:${string}`;
export type OldKey = `${"team" | "personal" | "orbit"}/${string}/${string}/${string}`;

export type Declaration<F extends FeatureId = FeatureId> = (
  | { readonly kind: "command"; readonly name?: never }
  | { readonly kind: Exclude<Kind, "command">; readonly name?: Name }
) & {
  readonly id: string;
  readonly feature: F;
  readonly replaces?: readonly OldKey[];
  readonly refs?: readonly Ref[];
  readonly at?: string;
  readonly handler?: string;
  readonly anyFeatureModule?: true;
};

export function command<F extends FeatureId>(
  op: { readonly kind: "operation"; readonly id: string; readonly feature: F },
  ...replaces: OldKey[]
): Declaration<F> & { readonly kind: "command"; readonly id: string; readonly feature: F } {
  return replaces.length ? { kind: "command", id: op.id, feature: op.feature, replaces } : { kind: "command", id: op.id, feature: op.feature };
}
