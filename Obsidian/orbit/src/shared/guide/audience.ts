import type { When } from "../../contracts/system-reader.ts";
import type {
  GuideAudience,
  GuideBody,
  GuideGroup,
  GuideLanguage,
  GuideMeta,
  GuideOwnerLink,
  GuidePageMeta,
  GuideReadablePage,
  GuideResolution,
  GuideSection,
  GuideTarget,
  GuideWhenEnv,
} from "./types.ts";

export function audienceWhen(audience: GuideAudience): When | undefined {
  if (audience === "team") return { workspace: "team" };
  if (audience === "maintainer") return { workspace: "team", role: "maintainer" };
  return undefined;
}

export function matchesGuideWhen(when: When | undefined, env: GuideWhenEnv): boolean {
  if (!when) return true;
  if (env.allows) return env.allows(when);
  if (when.workspace && when.workspace !== env.workspace) return false;
  if (when.role && (env.workspace !== "team" || when.role !== env.role)) return false;
  if (when.device && env.device && when.device !== env.device) return false;
  if (when.carrier && env.carrier !== undefined && when.carrier !== env.carrier) return false;
  if (when.module && env.activeModules && !env.activeModules.has(when.module.id)) return false;
  if (when.alone && env.workspace === "solo" && env.activeModules && !env.activeModules.has(when.alone.id)) return false;
  return true;
}

export function headingAnchor(heading: string): string {
  return heading
    .replace(/<[^>]+>/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

function audienceRank(audience: GuideAudience): number {
  return audience === "maintainer" ? 2 : audience === "team" ? 1 : 0;
}

function pageModules(page: GuidePageMeta, sections: readonly GuideSection[]): readonly string[] {
  const found = new Set<string>();
  for (const section of sections) {
    for (const feature of section.owns) {
      const dot = feature.indexOf(".");
      if (dot > 0) found.add(feature.slice(0, dot));
    }
    for (const mod of section.from) found.add(mod);
  }
  return [...found];
}

export interface GuideAccess {
  canSee(audience: GuideAudience): boolean;
  canSeePage(pageId: string): boolean;
  visibleGroups(): readonly GuideGroup[];
  visiblePages(): readonly GuidePageMeta[];
  visibleSections(page: GuidePageMeta): readonly GuideSection[];
  topPages(): readonly GuidePageMeta[];
  otherGroups(): readonly { readonly group: GuideGroup; readonly pages: readonly GuidePageMeta[] }[];
  resolveTarget(target: GuideTarget, language?: GuideLanguage): GuideResolution;
  ownerFor(features: readonly string[]): GuideOwnerLink | null;
  readPage(body: GuideBody, pageId: string, language: GuideLanguage, section?: string): GuideReadablePage | null;
}

export function guideAccess(meta: GuideMeta, env: GuideWhenEnv): GuideAccess {
  const written = new Set(meta.written);
  const plain = new Set(meta.plain);
  const groupById = new Map(meta.groups.map(g => [g.id, g]));
  const pageById = new Map(meta.pages.map(p => [p.id, p]));

  const canSee = (audience: GuideAudience): boolean => matchesGuideWhen(audienceWhen(audience), env);
  const pageAudience = (page: GuidePageMeta): GuideAudience => groupById.get(page.group)?.for ?? "everybody";
  const isPageOpenable = (page: GuidePageMeta): boolean => written.has(page.id) && canSee(pageAudience(page));

  const visibleGroups = (): readonly GuideGroup[] => meta.groups.filter(g => canSee(g.for));
  const visiblePages = (): readonly GuidePageMeta[] => meta.pages.filter(isPageOpenable);
  const visibleSections = (page: GuidePageMeta): readonly GuideSection[] => page.sections.filter(s => canSee(s.for));

  const topPages = (): readonly GuidePageMeta[] => {
    const order: GuideAudience[] = canSee("maintainer")
      ? ["maintainer", "team", "everybody"]
      : canSee("team")
        ? ["team", "everybody"]
        : ["everybody"];
    const picked: GuidePageMeta[] = [];
    const seen = new Set<string>();
    const add = (page: GuidePageMeta | undefined) => {
      if (!page || seen.has(page.id) || !isPageOpenable(page) || picked.length >= 3) return;
      seen.add(page.id);
      picked.push(page);
    };
    for (const audience of order) {
      for (const id of meta.top[audience] ?? []) add(pageById.get(id));
    }
    for (const page of visiblePages()) {
      if (picked.length >= 3) break;
      add(page);
    }
    return picked;
  };

  const otherGroups = () => {
    const topIds = new Set(topPages().map(p => p.id));
    const groups: { readonly group: GuideGroup; readonly pages: readonly GuidePageMeta[] }[] = [];
    for (const group of visibleGroups()) {
      const pages = meta.pages.filter(p => p.group === group.id && isPageOpenable(p) && !topIds.has(p.id));
      if (pages.length) groups.push({ group, pages });
    }
    return groups;
  };

  const findSection = (page: GuidePageMeta, wanted: string | undefined, language?: GuideLanguage): GuideSection | undefined => {
    if (!wanted) return undefined;
    const raw = wanted.trim();
    if (!raw) return undefined;
    const decoded = (() => { try { return decodeURIComponent(raw); } catch { return raw; } })();
    const normalized = headingAnchor(decoded);
    const allowed = visibleSections(page);
    const byId = allowed.find(s => s.id === decoded || s.id === raw);
    if (byId) return byId;
    return allowed.find(s => {
      const en = headingAnchor(s.en);
      const zh = headingAnchor(s.zh);
      if (language === "zh") return zh === normalized || zh === decoded.toLowerCase() || en === normalized;
      return en === normalized || zh === normalized || zh === decoded.toLowerCase();
    });
  };

  const findFallback = (start: GuidePageMeta): GuidePageMeta | null => {
    const visited = new Set<string>([start.id]);
    const queue: string[] = [...(start.adds ?? [])];
    while (queue.length > 0) {
      const nextId = queue.shift()!;
      if (visited.has(nextId)) continue;
      visited.add(nextId);
      const candidate = pageById.get(nextId);
      if (!candidate) continue;
      if (isPageOpenable(candidate)) return candidate;
      for (const deeper of candidate.adds ?? []) {
        if (!visited.has(deeper)) queue.push(deeper);
      }
    }
    return null;
  };

  const resolveTarget = (target: GuideTarget, language?: GuideLanguage): GuideResolution => {
    const pageId = target.page?.trim();
    if (!pageId) return { kind: "home" };
    const page = pageById.get(pageId);
    if (!page) return { kind: "home" };
    if (!canSee(pageAudience(page))) {
      const fallback = findFallback(page);
      return fallback ? { kind: "redirect", page: fallback, from: page.id } : { kind: "home" };
    }
    if (!written.has(page.id)) return { kind: "home" };
    const section = findSection(page, target.section, language);
    return { kind: "page", page, ...(section ? { section } : {}) };
  };

  const ownerFor = (features: readonly string[]): GuideOwnerLink | null => {
    let best: { readonly link: GuideOwnerLink; readonly rank: number; readonly order: number } | null = null;
    for (let i = 0; i < features.length; i++) {
      const feature = features[i]!;
      if (plain.has(feature)) continue;
      for (const page of visiblePages()) {
        for (const section of visibleSections(page)) {
          if (!section.owns.includes(feature)) continue;
          const rank = audienceRank(section.for);
          if (!best || rank > best.rank || (rank === best.rank && i < best.order)) {
            best = {
              rank,
              order: i,
              link: {
                page: page.id,
                section: section.id,
                title: { en: page.en, zh: page.zh },
                heading: { en: section.en, zh: section.zh },
              },
            };
          }
        }
      }
    }
    return best?.link ?? null;
  };

  const readPage = (body: GuideBody, pageId: string, language: GuideLanguage, section?: string): GuideReadablePage | null => {
    const resolved = resolveTarget({ page: pageId, section }, language);
    if (resolved.kind === "home") return null;
    const text = body.pages[resolved.page.id];
    const markdown = text?.[language] ?? text?.en ?? text?.zh;
    if (!markdown) return null;
    const sections = visibleSections(resolved.page);
    return {
      page: resolved.page,
      ...(resolved.kind === "page" && resolved.section ? { section: resolved.section } : {}),
      ...(resolved.kind === "redirect" ? { redirectedFrom: resolved.from } : {}),
      markdown,
      language,
      modules: pageModules(resolved.page, sections),
    };
  };

  return {
    canSee,
    canSeePage: pageId => {
      const page = pageById.get(pageId);
      return Boolean(page && isPageOpenable(page));
    },
    visibleGroups,
    visiblePages,
    visibleSections,
    topPages,
    otherGroups,
    resolveTarget,
    ownerFor,
    readPage,
  };
}
