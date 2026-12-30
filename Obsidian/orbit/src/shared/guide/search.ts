import { createMatchIndex, foldText, type MatchEntry } from "../match/index.ts";
import { guideAccess, headingAnchor, type GuideWhenEnv } from "./audience.ts";
import type { GuideBody, GuideLanguage, GuideMeta, GuidePageMeta, GuideSearchHit, GuideSection } from "./book.ts";

interface IndexedGuideItem {
  readonly page: GuidePageMeta;
  readonly section?: GuideSection | undefined;
  readonly enText: string;
  readonly zhText: string;
}

function stripMarkdownNoise(markdown: string): string {
  return markdown
    .replace(/^#\s+.*$/m, "")
    .replace(/^\[?English\]?\([^)]*\)\s*\|\s*.*$|^English\s*\|\s*\[简体中文\]\([^)]*\)$/m, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function splitMarkdownSections(markdown: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let current = "";
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^#\s+/.test(line)) continue;
    if (/^(\[English\]\([^)]+\)\s*\|\s*简体中文|English\s*\|\s*\[简体中文\]\([^)]+\))$/.test(line)) continue;
    const h2 = /^##\s+(.+)$/.exec(line);
    if (h2) {
      current = headingAnchor(h2[1]!);
      if (!out.has(current)) out.set(current, []);
      continue;
    }
    const cleaned = stripMarkdownNoise(line);
    if (!cleaned) continue;
    const list = out.get(current) ?? [];
    list.push(cleaned);
    out.set(current, list);
  }
  return out;
}

function chunkLines(lines: readonly string[]): string[] {
  const chunks: string[] = [];
  for (const line of lines) {
    const parts = line.split(/(?<=[.!?。！？；;])\s*/).map(s => s.trim()).filter(Boolean);
    if (parts.length) chunks.push(...parts);
    else if (line) chunks.push(line);
  }
  return chunks;
}

function snippetFor(item: IndexedGuideItem, language: GuideLanguage, query: string): string {
  const preferred = language === "zh" ? item.zhText : item.enText;
  const fallback = language === "zh" ? item.enText : item.zhText;
  const norm = foldText(query);
  for (const text of [preferred, fallback]) {
    if (!text) continue;
    if (norm && foldText(text).includes(norm)) {
      return text.length > 140 ? text.slice(0, 137) + "…" : text;
    }
  }
  const base = preferred || fallback;
  return base.length > 140 ? base.slice(0, 137) + "…" : base;
}

export function createGuideSearcher(
  meta: GuideMeta,
  body: GuideBody,
  env: GuideWhenEnv,
): (query: string, language?: GuideLanguage, limit?: number) => readonly GuideSearchHit[] {
  const access = guideAccess(meta, env);
  const entries: MatchEntry<IndexedGuideItem>[] = [];

  for (const page of access.visiblePages()) {
    const texts = body.pages[page.id];
    const enMap = texts?.en ? splitMarkdownSections(texts.en) : new Map<string, string[]>();
    const zhMap = texts?.zh ? splitMarkdownSections(texts.zh) : new Map<string, string[]>();
    const enIntro = enMap.get("") ?? [];
    const zhIntro = zhMap.get("") ?? [];
    const introChunks = [...chunkLines(zhIntro), ...chunkLines(enIntro)];

    entries.push({
      id: `page:${page.id}`,
      name: page.zh,
      altName: page.en,
      oldNames: [page.question.zh, page.question.en],
      ...(introChunks.length ? { symptoms: introChunks } : {}),
      boost: 25,
      data: {
        page,
        enText: page.question.en,
        zhText: page.question.zh,
      },
    });

    for (const section of access.visibleSections(page)) {
      const enLines = enMap.get(headingAnchor(section.en)) ?? [];
      const zhLines = zhMap.get(headingAnchor(section.zh)) ?? [];
      const bodyChunks = [...chunkLines(zhLines), ...chunkLines(enLines)];
      entries.push({
        id: `section:${page.id}#${section.id}`,
        name: section.zh,
        altName: section.en,
        oldNames: [page.zh, page.en, page.question.zh, page.question.en],
        ...(bodyChunks.length ? { symptoms: bodyChunks } : {}),
        data: {
          page,
          section,
          enText: enLines[0] ?? section.en,
          zhText: zhLines[0] ?? section.zh,
        },
      });
    }
  }

  const index = createMatchIndex(entries);
  const phrases = [...new Set(entries.flatMap(({ name, altName, oldNames = [] }) =>
    [name, altName ?? "", ...oldNames].map(foldText).filter(text => text.length >= 3)))].sort((a, b) => b.length - a.length);

  return (query: string, language: GuideLanguage = "en", limit = 12): readonly GuideSearchHit[] => {
    const trimmed = query.trim();
    if (!trimmed || limit <= 0) return [];
    const word = foldText(trimmed);
    // The matcher allows scattered characters in names. Prose must contain the original query, even on a title retry.
    const search = (text: string) => index.search(text, { limit: entries.length })
      .filter(hit => hit.field !== "symptom" || foldText(hit.matchedText).includes(word));
    let rawHits = search(trimmed);
    if (!rawHits.length) {
      const sentence = " " + word.replace(/[?!.,:;。！？，：；]/g, " ") + " ";
      const phrase = phrases.find(text => sentence.includes(/\p{Script=Han}/u.test(text) ? text : " " + text + " "));
      if (phrase) rawHits = search(phrase);
    }
    const byPage = new Map<string, GuideSearchHit>();
    for (const hit of rawHits) {
      const data = hit.entry.data;
      if (!data) continue;
      const existing = byPage.get(data.page.id);
      if (existing && existing.score >= hit.score) continue;
      const matched = hit.field === "symptom" ? hit.matchedText : snippetFor(data, language, trimmed);
      byPage.set(data.page.id, {
        page: data.page,
        ...(data.section ? { section: data.section } : {}),
        snippet: matched.length > 140 ? matched.slice(0, 137) + "…" : matched,
        score: hit.score,
      });
    }
    return [...byPage.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  };
}

export function searchGuide(
  meta: GuideMeta,
  body: GuideBody,
  env: GuideWhenEnv,
  query: string,
  language: GuideLanguage = "en",
  limit = 12,
): readonly GuideSearchHit[] {
  return createGuideSearcher(meta, body, env)(query, language, limit);
}
