import type {
  Declaration, Feature, FeatureId, Kind, Name, OldKey,
  Platform, PlatformExceptions, PlatformKey, PlatformNote, Platforms, Ref, Solo,
} from "../../src/shared/registry.ts";
export { command, kinds, platforms } from "../../src/shared/registry.ts";
export type {
  Declaration, Feature, FeatureId, Kind, Name, OldKey,
  Platform, PlatformExceptions, PlatformKey, PlatformNote, Platforms, Ref, Solo,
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
  readonly platforms?: Platforms;
};

export type Term = {
  readonly id: string;
  readonly zh: string;
  readonly en: string;
  readonly not: readonly string[];
  readonly forms?: readonly string[];
  readonly values?: readonly { readonly id: string; readonly zh: string; readonly en: string }[];
  readonly mixed?: readonly { readonly name: string; readonly is: string }[];
  readonly plain?: readonly string[];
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
export type LabelEntry = Name & { readonly at?: string; readonly feature?: FeatureId };
export type Side = "zh" | "en";
export type Hit = { readonly id: string; readonly kind: "name" | "value" | "not" | "mixed" | "plain"; readonly name: string; readonly as: string };
export type Mismatch<L extends Label> = { readonly id: string; readonly as: string; readonly is: string; readonly side: Side; readonly label: L };
export type TeamOnlyHit<L extends Label> = { readonly id: string; readonly as: string; readonly side: Side; readonly label: L };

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
  readonly signals?: readonly {
    readonly kind?: "signal";
    readonly id: string;
    readonly feature: FeatureId;
    readonly name?: Name;
    readonly replaces?: ReplacesSpec;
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
  readonly points?: readonly { readonly id: string; readonly feature: FeatureId }[];
  readonly follows?: Readonly<Record<string, { readonly event?: { readonly id: string }; readonly feature?: FeatureId }>>;
  readonly gives?: readonly {
    readonly kind?: string;
    readonly id: string;
    readonly feature?: FeatureId;
    readonly name?: Name;
    readonly fence?: string;
    readonly replaces?: ReplacesSpec;
    readonly to?: { readonly id?: string };
    readonly data?: unknown;
  }[];
  readonly labels?: Readonly<Record<string, Name & { readonly feature?: FeatureId }>>;
};

export type Owner = { readonly kind: "give" | "point" | "follow"; readonly feature: FeatureId; readonly id: string; readonly at: string };
export type Module = Name & {
  readonly id: string;
  readonly shown?: boolean;
  readonly needs: readonly string[];
  readonly features: readonly Feature[];
  readonly things: readonly Declaration[];
  readonly owners?: readonly Owner[];
  readonly refs?: readonly { readonly at: string; readonly target: Ref }[];
  readonly labels?: readonly LabelEntry[];
  readonly contractFile?: string;
  readonly implFile?: string;
};

export type SuccessorRef = Ref | `feature:${FeatureId}`;
export type SuccessorValue = SuccessorRef | readonly SuccessorRef[];
export type Old = {
  readonly old: string;
  readonly to?: FeatureId | readonly FeatureId[];
  readonly why?: string;
  readonly reader?: string;
  readonly test?: string;
  readonly successor?: SuccessorValue;
  readonly source?: string;
  readonly fromContract?: true;
};
export type RenamedLivesOn = {
  readonly old: OldKey;
  readonly successor: SuccessorValue;
  readonly reader: string;
  readonly test: string;
};
export type ToolEntry = Name & {
  readonly id: string;
  readonly feature: FeatureId;
  readonly at: string;
  readonly replaces?: readonly OldKey[];
};

export type Takeover = { readonly from: OldKey } & (
  | { readonly to: Ref | `feature:${FeatureId}` | readonly `feature:${FeatureId}`[] }
  | { readonly reader: string; readonly test: string; readonly successor?: SuccessorValue }
  | { readonly why: string; readonly source?: string }
);
export type TestState = "named" | "passed";
export type FeatureState = "open" | "tested" | "proven";
export type ItemView = { readonly kind: Kind | Owner["kind"] | "code" | "tool"; readonly id: string; readonly name: Name; readonly at: string; readonly handler?: string };
export type FeatureView = Feature & { readonly module: string; readonly state: FeatureState; readonly from: readonly string[]; readonly items: readonly ItemView[] };

export type RegistryInput = {
  readonly modules: readonly Module[];
  readonly words: readonly Term[];
  readonly released: ReadonlySet<OldKey>;
  readonly awaited: ReadonlySet<OldKey>;
  readonly live: ReadonlySet<OldKey>;
  readonly rows: ReadonlySet<string>;
  readonly old: readonly Old[];
  readonly tools?: readonly ToolEntry[];
  readonly tests: ReadonlyMap<FeatureId, TestState>;
  readonly partial?: boolean;
  readonly readFile?: (repoRelPath: string) => string | null;
};
