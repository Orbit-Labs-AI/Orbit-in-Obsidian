import type { When } from "../../contracts/system-reader.ts";

export type GuideAudience = "everybody" | "team" | "maintainer";
export type GuideLanguage = "zh" | "en";
export type GuidePlatform = "mac" | "windows" | "linux" | "tablet" | "phone";

export interface GuideBilingual {
  readonly en: string;
  readonly zh: string;
}

export interface GuideGroup extends GuideBilingual {
  readonly id: string;
  readonly for: GuideAudience;
}

export interface GuideSection extends GuideBilingual {
  readonly id: string;
  readonly for: GuideAudience;
  readonly from: readonly string[];
  readonly owns: readonly string[];
}

export interface GuidePageMeta extends GuideBilingual {
  readonly id: string;
  readonly group: string;
  readonly question: GuideBilingual;
  readonly adds?: readonly string[];
  readonly sections: readonly GuideSection[];
}

export interface GuideMeta {
  readonly groups: readonly GuideGroup[];
  readonly top: Readonly<Record<GuideAudience, readonly string[]>>;
  readonly pages: readonly GuidePageMeta[];
  readonly plain: readonly string[];
  readonly written: readonly string[];
}

export interface GuidePageText {
  readonly en?: string;
  readonly zh?: string;
}

export interface GuideBody {
  readonly pages: Readonly<Record<string, GuidePageText>>;
  readonly drawings: Readonly<Record<string, string>>;
}

export type GuideOwner = readonly [page: string, section: string, audience: GuideAudience];
export type GuideOwners = Readonly<Record<string, readonly GuideOwner[]>>;

export interface PackedGuide {
  readonly owners: GuideOwners;
  readonly v: 1;
  readonly meta: string;
  readonly body: string;
}

export interface GuideWhenEnv {
  readonly workspace: "solo" | "team";
  readonly role?: "maintainer" | undefined;
  readonly device?: "computer" | "phone" | undefined;
  readonly carrier?: "git" | "obsidian-sync" | null | undefined;
  readonly activeModules?: ReadonlySet<string> | undefined;
  readonly allows?: ((when: When) => boolean) | undefined;
}

export interface GuideTarget {
  readonly page?: string | undefined;
  readonly section?: string | undefined;
}

export type GuideResolution =
  | { readonly kind: "home" }
  | { readonly kind: "page"; readonly page: GuidePageMeta; readonly section?: GuideSection | undefined }
  | { readonly kind: "redirect"; readonly page: GuidePageMeta; readonly from: string };

export interface GuideOwnerLink {
  readonly page: string;
  readonly section: string;
}

export interface GuideSearchHit {
  readonly page: GuidePageMeta;
  readonly section?: GuideSection | undefined;
  readonly snippet: string;
  readonly score: number;
}

export interface GuideReadablePage {
  readonly page: GuidePageMeta;
  readonly section?: GuideSection | undefined;
  readonly redirectedFrom?: string | undefined;
  readonly markdown: string;
  readonly language: GuideLanguage;
  readonly modules: readonly string[];
}

export interface GuideDeviceHotkeys {
  forCommand(nameOrId: string): string | null | undefined;
}

export interface GuideHelp {
  find(features: readonly string[]): GuideOwnerLink | null;
  open(target: GuideTarget, event?: unknown): Promise<void>;
}
