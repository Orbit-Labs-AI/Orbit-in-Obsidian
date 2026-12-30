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

type PackedFeature = readonly [suffix: string, ...ownerIds: number[]];
export type PackedFeatureGroup = readonly [prefix: string, ...features: PackedFeature[]];
export type PackedOwnerGroup = readonly [page: string, audience: GuideAudience, ...sections: string[]];

export interface PackedGuide {
  readonly owners: {
    readonly table: readonly PackedOwnerGroup[];
    readonly groups: readonly PackedFeatureGroup[];
  };
  readonly v: 1;
  readonly meta: string;
  readonly body: string;
  readonly skills: string;
}

declare const ORBIT_GUIDE: PackedGuide | undefined;
export const bundledGuide = typeof ORBIT_GUIDE === "undefined" ? undefined : ORBIT_GUIDE;

export function unpackGuideOwners({ table, groups }: PackedGuide["owners"]): GuideOwners {
  const links = table.flatMap(([page, audience, ...sections]) =>
    sections.map(section => [page, section, audience] as const));
  const owners: Record<string, GuideOwner[]> = Object.create(null);
  for (const [prefix, ...features] of groups) {
    for (const [suffix, ...ids] of features) owners[prefix + suffix] = ids.map(id => links[id]!);
  }
  return owners;
}

export function audienceRank(audience: GuideAudience): number {
  return audience === "maintainer" ? 2 : audience === "team" ? 1 : 0;
}

export function guideOwners(meta: GuideMeta): GuideOwners {
  const owners: Record<string, GuideOwner[]> = Object.create(null);
  const written = new Set(meta.written);
  const plain = new Set(meta.plain);
  const groups = new Map(meta.groups.map(group => [group.id, group.for]));
  for (const page of meta.pages) {
    if (!written.has(page.id)) continue;
    const group = groups.get(page.group);
    if (!group) continue;
    for (const section of page.sections) {
      const audience = audienceRank(group) > audienceRank(section.for) ? group : section.for;
      const owner: GuideOwner = [page.id, section.id, audience];
      for (const feature of section.owns) {
        if (!plain.has(feature)) (owners[feature] ??= []).push(owner);
      }
    }
  }
  return owners;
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
