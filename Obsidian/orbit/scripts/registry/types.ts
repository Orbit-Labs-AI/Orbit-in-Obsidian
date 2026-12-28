export type Name = { readonly zh: string; readonly en: string };
export type FeatureId<Module extends string = string> = `${Module}.${string}`;
export type Solo = "hidden" | `changed: ${string}`;

export type Feature<Module extends string = string> = Name & {
  readonly id: FeatureId<Module>;
  readonly what: string;
  readonly solo?: Solo;
  readonly level?: "advanced";
};

export type Survey = "content" | "discuss" | "identity" | "kernel" | "settings" | "split" | "store" | "sync" | "work";
export type OriginId = `${Survey | "surface"}/${FeatureId}` | `inventory/${string}`;
type Sources = readonly [OriginId, ...OriginId[]];
type Decision =
  | { readonly from: readonly []; readonly fate: "new"; readonly why?: never }
  | { readonly from: Sources; readonly fate: "keep"; readonly why?: string }
  | { readonly from: Sources; readonly fate: "merge" | "move" | "drop"; readonly why: string };

export type MergeRow<Module extends string = string> = Name & Decision & {
  readonly id: FeatureId<Module>;
  readonly what: string;
  readonly solo: "same" | "hidden" | `${"same" | "changed" | "hidden"}: ${string}`;
  readonly level: "main" | "advanced";
};

export type Term = {
  readonly id: string;
  readonly zh: string;
  readonly en: string;
  readonly not: readonly string[];
  readonly forms?: readonly string[];
  readonly values?: readonly { readonly id: string; readonly zh: string; readonly en: string }[];
  readonly mixed?: readonly { readonly name: string; readonly is: string }[];
  readonly teamOnly?: boolean;
};

export type WordEntry = Term & {
  readonly means: string;
  readonly zhMeans: string;
  readonly module: string;
  readonly shown: boolean;
  readonly why?: string;
};

export type ModuleEntry = Name & {
  readonly id: string;
  readonly duty: string;
  readonly zhDuty: string;
  readonly zone: string;
  readonly wave: string;
  readonly needs?: readonly string[];
  readonly parts?: readonly string[];
  readonly not?: readonly string[];
  readonly shown?: boolean;
};

export type Label = { readonly zh: string; readonly en: string };
export type Side = "zh" | "en";
export type Hit = { readonly id: string; readonly kind: "name" | "value" | "not" | "mixed"; readonly name: string; readonly as: string };
export type Mismatch<L extends Label> = { readonly id: string; readonly as: string; readonly is: string; readonly side: Side; readonly label: L };
export type TeamOnlyHit<L extends Label> = { readonly id: string; readonly as: string; readonly side: Side; readonly label: L };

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

type ReplacesSpec = readonly (OldKey | { readonly key: OldKey })[];

type Declared<K extends Kind> = {
  readonly kind?: K;
  readonly id?: string;
  readonly name?: Name | string;
  readonly label?: Name;
  readonly feature?: FeatureId;
  readonly replaces?: ReplacesSpec;
};

export type ContractLike = {
  readonly id: string;
  readonly name?: Name;
  readonly words?: Name;
  readonly fixed?: true;
  readonly needs?: readonly { readonly id: string }[];
  readonly collections?: readonly Declared<"record">[];
  readonly operations?: Readonly<Record<string, {
    readonly kind?: "operation";
    readonly id: string;
    readonly feature: FeatureId;
    readonly name: Name;
    readonly replaces?: ReplacesSpec;
    readonly with?: readonly { readonly id: string }[];
  }>>;
  readonly events?: readonly {
    readonly kind?: "event";
    readonly id: string;
    readonly feature: FeatureId;
    readonly name?: Name;
    readonly replaces?: ReplacesSpec;
    readonly of?: { readonly id?: string; readonly name?: Name | string };
  }[];
  readonly settings?: readonly {
    readonly kind?: "setting";
    readonly id: string;
    readonly feature: FeatureId;
    readonly name: Name;
    readonly replaces?: ReplacesSpec;
    readonly fromOld?: unknown;
  }[] | Readonly<Record<string, { readonly words: Name; readonly feature?: FeatureId }>>;
  readonly properties?: readonly {
    readonly kind?: "property";
    readonly id: string;
    readonly feature: FeatureId;
    readonly name?: Name;
    readonly replaces?: ReplacesSpec;
  }[];
  readonly follows?: Readonly<Record<string, { readonly event?: { readonly id: string }; readonly feature?: FeatureId }>>;
  readonly gives?: readonly {
    readonly kind?: string;
    readonly id: string;
    readonly feature?: FeatureId;
    readonly name?: Name;
    readonly replaces?: ReplacesSpec;
    readonly to?: { readonly id?: string };
    readonly data?: unknown;
  }[];
  readonly labels?: Readonly<Record<string, Name>>;
};

export type Module = Name & {
  readonly id: string;
  readonly shown?: boolean;
  readonly needs: readonly string[];
  readonly features: readonly Feature[];
  readonly things: readonly Declaration[];
  readonly refs?: readonly { readonly at: string; readonly target: Ref }[];
  readonly labels?: readonly Name[];
  readonly contractFile?: string;
  readonly implFile?: string;
};

export type Old = { readonly old: string; readonly to?: FeatureId | readonly FeatureId[]; readonly why?: string };
export type Takeover = { readonly from: OldKey } & ({ readonly to: Ref | `feature:${FeatureId}` | readonly `feature:${FeatureId}`[] } | { readonly why: string });
export type TestState = "named" | "passed";
export type FeatureState = "open" | "tested" | "proven";
export type ItemView = { readonly kind: Kind; readonly id: string; readonly name: Name; readonly at: string; readonly handler?: string };
export type FeatureView = Feature & { readonly module: string; readonly state: FeatureState; readonly from: readonly string[]; readonly items: readonly ItemView[] };

export type RegistryInput = {
  readonly modules: readonly Module[];
  readonly words: readonly Term[];
  readonly released: ReadonlySet<OldKey>;
  readonly awaited: ReadonlySet<OldKey>;
  readonly live: ReadonlySet<OldKey>;
  readonly rows: ReadonlySet<string>;
  readonly old: readonly Old[];
  readonly tests: ReadonlyMap<FeatureId, TestState>;
  readonly partial?: boolean;
};
