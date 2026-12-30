import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import type { SkillTexts } from "../src/contracts/tool.ts";
import {
  guideOwners,
  type GuideBody, type GuideMeta, type GuideOwner, type GuideOwners, type GuidePageMeta, type GuidePageText,
  type PackedFeatureGroup, type PackedGuide, type PackedOwnerGroup,
} from "../src/shared/guide/book.ts";
import type { PagesBook } from "./docs/types.ts";

export function packBytes(source: string) {
  const compressed = gzipSync(source, { level: 9 });
  const pairs = Math.ceil(compressed.length * 8 / 13);
  const alphabet = Array.from({ length: 94 }, (_, i) => i + 33).filter(code => code !== 34 && code !== 39 && code !== 92);
  const header = 2 + alphabet.length;
  if (header + 2 * pairs >= 4 * Math.ceil(compressed.length / 3)) return compressed.toString("base64");
  const packed = Buffer.alloc(header + 2 * pairs);
  packed[0] = 126;
  packed[1] = 48 + Math.floor(pairs * 13 / 8) - compressed.length;
  packed.set(alphabet, 2);
  let value = 0, bits = 0, offset = header;
  for (const byte of compressed) {
    value |= byte << bits;
    bits += 8;
    if (bits >= 13) {
      const pair = value & 8191;
      packed[offset++] = alphabet[pair % 91]!;
      packed[offset++] = alphabet[Math.floor(pair / 91)]!;
      value >>>= 13;
      bits -= 13;
    }
  }
  if (bits) {
    packed[offset++] = alphabet[value % 91]!;
    packed[offset] = alphabet[Math.floor(value / 91)]!;
  }
  return packed.toString("ascii");
}

const IMAGE_REF = /!\[[^\]]*\]\(([^)\s]+\.svg)\)/gi;

export function packGuideOwners(owners: GuideOwners): PackedGuide["owners"] {
  const ids = new Map<GuideOwner, number>();
  const groups: [...PackedFeatureGroup][] = [];
  for (const [feature, links] of Object.entries(owners)) {
    const prefix = feature.slice(0, feature.indexOf(".") + 1);
    if (groups.at(-1)?.[0] !== prefix) groups.push([prefix]);
    const refs = links.map(link => {
      if (!ids.has(link)) ids.set(link, ids.size);
      return ids.get(link)!;
    });
    groups.at(-1)!.push([feature.slice(prefix.length), ...refs]);
  }
  const table: [...PackedOwnerGroup][] = [];
  for (const [page, section, audience] of ids.keys()) {
    const last = table.at(-1);
    if (last && last[0] === page && last[1] === audience) last.push(section);
    else table.push([page, audience, section]);
  }
  return { table, groups };
}

export const orbitSkillNames = [
  "orbit",
  "answer-call",
  "work-on-task",
  "write-note",
  "discuss",
  "look-after-vault",
  "work-with-agents",
  "remember",
] as const;

function readSkills(root: string): SkillTexts {
  const plugin = join(root, "Obsidian", "orbit");
  if (!existsSync(plugin)) return {};
  const read = (...parts: string[]) => {
    const path = join(plugin, "skills", ...parts);
    const text = readFileSync(path, "utf8");
    if (!text.trim()) throw new Error(`Empty skill: ${path}`);
    return text;
  };
  const skills: Record<string, SkillTexts[string]> = {};
  for (const name of orbitSkillNames) {
    skills[name] = { en: read(`${name}.md`), zh: read(`${name}.zh-CN.md`) };
  }
  for (const name of ["json-canvas", "obsidian-bases", "obsidian-markdown"]) {
    const text = read("obsidian-skills", name, "SKILL.md");
    skills[name] = { en: text, zh: text };
  }
  return skills;
}

function encodeGuide(meta: GuideMeta, body: GuideBody, skills: SkillTexts): PackedGuide {
  return {
    v: 1,
    owners: packGuideOwners(guideOwners(meta)),
    meta: packBytes(JSON.stringify(meta)),
    body: packBytes(JSON.stringify(body)),
    skills: packBytes(JSON.stringify(skills)),
  };
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

export function emptyPackedGuide(skills: SkillTexts = {}): PackedGuide {
  const meta: GuideMeta = {
    groups: [],
    top: { everybody: [], team: [], maintainer: [] },
    pages: [],
    plain: [],
    written: [],
  };
  const body: GuideBody = { pages: {}, drawings: {} };
  return encodeGuide(meta, body, skills);
}

export function packGuide(repoRoot: string, options: { readonly usage?: boolean } = {}): PackedGuide {
  const includeUsage = options.usage ?? true;
  const guideDir = join(repoRoot, "docs", "guide");
  const pagesPath = join(guideDir, "pages.json");
  const skills = readSkills(repoRoot);
  if (!existsSync(pagesPath)) return emptyPackedGuide(skills);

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
    sections: page.sections
      .filter(section => includeUsage || (!section.from.includes("telemetry") && !section.owns.some(id => id.startsWith("telemetry."))))
      .map(section => ({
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

  return encodeGuide(meta, { pages: pagesText, drawings }, skills);
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, "../../..");
  const packed = packGuide(root);
  console.log(`guide-pack: meta=${packed.meta.length} chars, body=${packed.body.length} chars, skills=${packed.skills.length} chars, total=${Buffer.byteLength(JSON.stringify(packed))} bytes`);
}
