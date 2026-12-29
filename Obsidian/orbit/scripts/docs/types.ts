import type { Feature, ModuleEntry, WordEntry } from "../registry/types.ts";

export type Audience = "everybody" | "team" | "maintainer";

export type Bilingual = {
  readonly en: string;
  readonly zh: string;
};

export type PageGroup = Bilingual & {
  readonly id: string;
  readonly for: Audience;
};

export type SectionEntry = Bilingual & {
  readonly id: string;
  readonly for: Audience;
  readonly from: readonly string[];
  readonly owns: readonly string[];
  readonly says?: string;
  readonly platforms?: string;
  readonly see?: readonly string[];
};

export type PageEntry = Bilingual & {
  readonly id: string;
  readonly group: string;
  readonly question: Bilingual;
  readonly lines: number;
  readonly old: readonly string[];
  readonly adds?: readonly string[];
  readonly walked?: string;
  readonly sections: readonly SectionEntry[];
};

export type PlainGroup = {
  readonly why: string;
  readonly features: readonly string[];
};

export type PagesBook = {
  readonly groups: readonly PageGroup[];
  readonly top: Readonly<Record<Audience, readonly string[]>>;
  readonly pages: readonly PageEntry[];
  readonly plain: readonly PlainGroup[];
};

export type DocFault = {
  readonly file: string;
  readonly line: number;
  readonly message: string;
  readonly fix: string;
};

export type DocNotice = {
  readonly file: string;
  readonly line: number;
  readonly message: string;
};

export type PagesCheckInput = {
  readonly book: PagesBook;
  readonly modules: readonly ModuleEntry[];
  readonly lists: ReadonlyMap<string, readonly Feature[]>;
  readonly words?: readonly WordEntry[];
  readonly old?: readonly string[];
  readonly loaded?: ReadonlySet<string>;
  readonly written?: ReadonlySet<string>;
  readonly release?: boolean;
  readonly file?: string;
  readonly lineOf?: (key: string) => number;
};

export type FeatureMeta = Feature & {
  readonly module: string;
  readonly hidden: boolean;
  readonly main: boolean;
};

export type PagesCheckResult = {
  readonly faults: readonly DocFault[];
  readonly warnings: readonly DocNotice[];
  readonly counted: { readonly owned: number; readonly plain: number };
  readonly sections: ReadonlyMap<string, SectionEntry & { readonly page: PageEntry }>;
  readonly features: ReadonlyMap<string, FeatureMeta>;
};

export type LabelPair = {
  readonly zh: string;
  readonly en: string;
  readonly module: string;
};

export type PreviewHandoutSpec = {
  readonly build?: string;
  readonly warning: Bilingual;
  readonly untried: readonly Bilingual[];
};

export type ReferenceStaleChecker = (rootDir: string) => Promise<readonly DocFault[]> | readonly DocFault[];
