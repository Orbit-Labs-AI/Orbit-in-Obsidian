import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { guideOwners } from "../src/shared/guide/audience.ts";
import type { GuideBody, GuideMeta, GuidePageMeta, GuidePageText, PackedGuide } from "../src/shared/guide/types.ts";
import type { PagesBook } from "./docs/types.ts";

const IMAGE_REF = /!\[[^\]]*\]\(([^)\s]+\.svg)\)/gi;

function compressJson(value: unknown): string {
  return gzipSync(Buffer.from(JSON.stringify(value), "utf8"), { level: 9 }).toString("base64");
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

export function emptyPackedGuide(): PackedGuide {
  const meta: GuideMeta = {
    groups: [],
    top: { everybody: [], team: [], maintainer: [] },
    pages: [],
    plain: [],
    written: [],
  };
  const body: GuideBody = { pages: {}, drawings: {} };
  return { v: 1, owners: {}, meta: compressJson(meta), body: compressJson(body) };
}

export function guideInputFiles(repoRoot: string): string[] {
  const guideDir = join(repoRoot, "docs", "guide");
  if (!existsSync(guideDir)) return [];
  return readdirSync(guideDir)
    .filter(name => name === "pages.json" || name.endsWith(".md") || name.endsWith(".svg"))
    .sort()
    .map(name => `docs/guide/${name}`);
}

export function packGuide(repoRoot: string): PackedGuide {
  const guideDir = join(repoRoot, "docs", "guide");
  const pagesPath = join(guideDir, "pages.json");
  if (!existsSync(pagesPath)) return emptyPackedGuide();

  const book = JSON.parse(readFileSync(pagesPath, "utf8")) as PagesBook;
  const pagesText: Record<string, GuidePageText> = {};
  const drawings: Record<string, string> = {};
  const written: string[] = [];

  const collectDrawing = (name: string) => {
    const clean = name.replace(/^\.\//, "");
    if (clean.includes("/") || clean.includes("..") || clean in drawings) return;
    const full = join(guideDir, clean);
    if (existsSync(full)) drawings[clean] = normalizeNewlines(readFileSync(full, "utf8"));
  };

  for (const page of book.pages) {
    const enPath = join(guideDir, `${page.id}.md`);
    const zhPath = join(guideDir, `${page.id}.zh-CN.md`);
    const hasEn = existsSync(enPath);
    const hasZh = existsSync(zhPath);
    if (!hasEn && !hasZh) continue;
    written.push(page.id);
    const entry: { en?: string; zh?: string } = {};
    if (hasEn) {
      entry.en = normalizeNewlines(readFileSync(enPath, "utf8"));
      for (const match of entry.en.matchAll(IMAGE_REF)) collectDrawing(match[1]!);
    }
    if (hasZh) {
      entry.zh = normalizeNewlines(readFileSync(zhPath, "utf8"));
      for (const match of entry.zh.matchAll(IMAGE_REF)) collectDrawing(match[1]!);
    }
    pagesText[page.id] = entry;
  }

  const slimPages: GuidePageMeta[] = book.pages.map(page => ({
    id: page.id,
    group: page.group,
    en: page.en,
    zh: page.zh,
    question: { en: page.question.en, zh: page.question.zh },
    ...(page.adds?.length ? { adds: [...page.adds] } : {}),
    sections: page.sections.map(section => ({
      id: section.id,
      en: section.en,
      zh: section.zh,
      for: section.for,
      from: [...section.from],
      owns: [...section.owns],
    })),
  }));

  const meta: GuideMeta = {
    groups: book.groups.map(group => ({ id: group.id, for: group.for, en: group.en, zh: group.zh })),
    top: {
      everybody: [...(book.top.everybody ?? [])],
      team: [...(book.top.team ?? [])],
      maintainer: [...(book.top.maintainer ?? [])],
    },
    pages: slimPages,
    plain: [...new Set(book.plain.flatMap(group => group.features))],
    written,
  };

  const body: GuideBody = { pages: pagesText, drawings };
  return {
    v: 1,
    owners: guideOwners(meta),
    meta: compressJson(meta),
    body: compressJson(body),
  };
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, "../../..");
  const packed = packGuide(root);
  console.log(`guide-pack: meta=${packed.meta.length} chars, body=${packed.body.length} chars, total=${Buffer.byteLength(JSON.stringify(packed))} bytes`);
}
