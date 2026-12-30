import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WordEntry } from "../registry/types.ts";
import { teamOnlyHits } from "../registry/terms.ts";
import { boldSites, normalizeNewlines, pairSites, proseDriftSites } from "./pairs.ts";
import type { Audience, DocFault, PageEntry, PagesBook } from "./types.ts";

export const MARK_START = "<!-- guide:start -->";
export const MARK_END = "<!-- guide:end -->";

export type EntryTarget = {
  readonly audience: Audience;
  readonly enFile: string;
  readonly zhFile: string;
};

export const ENTRY_TARGETS: readonly EntryTarget[] = [
  { audience: "everybody", enFile: "docs/README.md", zhFile: "docs/README.zh-CN.md" },
  { audience: "team", enFile: "docs/team.md", zhFile: "docs/team.zh-CN.md" },
  { audience: "maintainer", enFile: "docs/maintainers.md", zhFile: "docs/maintainers.zh-CN.md" },
];

function pageLink(page: PageEntry, lang: "en" | "zh"): string {
  const file = lang === "en" ? `guide/${page.id}.md` : `guide/${page.id}.zh-CN.md`;
  const title = lang === "en" ? page.en : page.zh;
  const question = lang === "en" ? page.question.en : page.question.zh;
  return `| [${title}](${file}) | ${question} |`;
}

function renderTable(pages: readonly PageEntry[], lang: "en" | "zh"): string[] {
  const header = lang === "en" ? "| Page | Question |" : "| 页面 | 回答的问题 |";
  return [header, "| --- | --- |", ...pages.map(p => pageLink(p, lang))];
}

function renderGroups(
  book: PagesBook,
  existingIds: ReadonlySet<string>,
  forAudience: Audience,
  lang: "en" | "zh",
  headingLevel: "##" | "###",
): string[] {
  const lines: string[] = [];
  for (const group of book.groups) {
    if (group.for !== forAudience) continue;
    const pages = book.pages.filter(p => p.group === group.id && existingIds.has(p.id));
    if (!pages.length) continue;
    lines.push(`${headingLevel} ${lang === "en" ? group.en : group.zh}`, "", ...renderTable(pages, lang), "");
  }
  return lines;
}

export function renderEntrySection(
  book: PagesBook,
  existingIds: ReadonlySet<string>,
  audience: Audience,
  lang: "en" | "zh",
): string {
  const pageById = new Map(book.pages.map(p => [p.id, p]));
  const topPages = (book.top[audience] ?? [])
    .filter(id => existingIds.has(id))
    .map(id => pageById.get(id)!)
    .filter(Boolean);

  const lines: string[] = [];
  if (topPages.length) {
    lines.push(lang === "en" ? "## Start here" : "## 从这里开始", "", ...renderTable(topPages, lang), "");
  }

  if (audience === "everybody") {
    const common = renderGroups(book, existingIds, "everybody", lang, "##");
    if (common.length) lines.push(...common);
    else {
      lines.push(lang === "en" ? "Guide pages will appear here as they are written." : "指南页面写成后会陆续列在这里。", "");
    }
  } else if (audience === "team") {
    const teamGroups = renderGroups(book, existingIds, "team", lang, "##");
    if (teamGroups.length) {
      lines.push(...teamGroups);
    } else {
      lines.push(
        lang === "en"
          ? "Guide pages for what a team space adds will appear here as their modules land."
          : "团队空间新增功能的指南会随对应模块落地陆续列在这里。",
        "",
      );
    }
    const common = renderGroups(book, existingIds, "everybody", lang, "###");
    if (common.length) {
      lines.push(
        lang === "en" ? "## Common guide pages" : "## 通用指南页面",
        "",
        ...common,
      );
    }
  } else {
    const maintainerGroups = renderGroups(book, existingIds, "maintainer", lang, "##");
    if (maintainerGroups.length) {
      lines.push(...maintainerGroups);
    } else {
      lines.push(
        lang === "en"
          ? "Guide pages for maintainers of the unified plugin will appear here as their modules land."
          : "统一插件的维护者指南会随对应模块落地陆续列在这里。",
        "",
      );
    }
    const teamGroups = renderGroups(book, existingIds, "team", lang, "###");
    if (teamGroups.length) {
      lines.push(lang === "en" ? "## Team guide pages" : "## 团队指南页面", "", ...teamGroups);
    }
  }

  return lines.join("\n").trimEnd();
}

export function replaceBetweenMarks(content: string, generated: string): string | null {
  const normalized = normalizeNewlines(content);
  const startIdx = normalized.indexOf(MARK_START);
  const endIdx = normalized.indexOf(MARK_END);
  if (startIdx < 0 || endIdx < 0 || endIdx < startIdx) return null;
  const before = normalized.slice(0, startIdx + MARK_START.length);
  const after = normalized.slice(endIdx);
  return `${before}\n${generated}\n${after}`;
}

export function syncEntries(rootDir: string, book: PagesBook, existingIds: ReadonlySet<string>): string[] {
  const changed: string[] = [];
  for (const target of ENTRY_TARGETS) {
    for (const [file, lang] of [[target.enFile, "en"], [target.zhFile, "zh"]] as const) {
      const abs = join(rootDir, ...file.split("/"));
      if (!existsSync(abs)) {
        throw new Error(`${file}: missing entry page; create it with ${MARK_START} and ${MARK_END} marks`);
      }
      const current = readFileSync(abs, "utf8");
      const generated = renderEntrySection(book, existingIds, target.audience, lang);
      const updated = replaceBetweenMarks(current, generated);
      if (updated === null) {
        throw new Error(`${file}: missing ${MARK_START} ... ${MARK_END} marks`);
      }
      if (normalizeNewlines(current) !== updated) {
        writeFileSync(abs, updated, "utf8");
        changed.push(file);
      }
    }
  }
  return changed;
}

export function checkEntries(
  rootDir: string,
  book: PagesBook,
  existingIds: ReadonlySet<string>,
  words: readonly WordEntry[],
  options: {
    readonly readFile?: (repoRelPosix: string) => string | null;
    readonly base?: {
      readonly commit: string;
      readonly readBaseFile: (repoRelPosix: string) => string | null;
      readonly exempt: ReadonlySet<string>;
    } | null;
  } = {},
): readonly DocFault[] {
  const read = options.readFile ?? (rel => {
    const abs = join(rootDir, ...rel.split("/"));
    return existsSync(abs) ? readFileSync(abs, "utf8") : null;
  });
  const faults: DocFault[] = [];
  const presentFiles: string[] = [];
  const contents = new Map<string, string>();

  for (const target of ENTRY_TARGETS) {
    for (const [file, lang] of [[target.enFile, "en"], [target.zhFile, "zh"]] as const) {
      const text = read(file);
      if (text === null) {
        faults.push({
          file,
          line: 1,
          message: "missing reader entry page",
          fix: `create ${file} with ${MARK_START} and ${MARK_END} marks and run npm run docs`,
        });
        continue;
      }
      presentFiles.push(file);
      contents.set(file, text);

      const normalized = normalizeNewlines(text);
      const startIdx = normalized.indexOf(MARK_START);
      const endIdx = normalized.indexOf(MARK_END);
      if (startIdx < 0 || endIdx < 0 || endIdx < startIdx) {
        faults.push({
          file,
          line: 1,
          message: `missing ${MARK_START} and ${MARK_END} marks`,
          fix: `add ${MARK_START} and ${MARK_END} and run npm run docs`,
        });
        continue;
      }
      const lineNo = normalized.slice(0, startIdx).split("\n").length;
      const expected = replaceBetweenMarks(normalized, renderEntrySection(book, existingIds, target.audience, lang));
      if (expected !== normalized) {
        faults.push({
          file,
          line: lineNo,
          message: "entry page is stale compared with docs/guide/pages.json and written guide pages",
          fix: "run npm run docs to regenerate the guide index",
        });
      }
      for (const site of boldSites(file, text)) {
        faults.push({
          file: site.file,
          line: site.line === "end" ? 1 : site.line,
          message: site.key,
          fix: site.note ?? "put a space or punctuation beside bold punctuation",
        });
      }
    }
  }

  for (const site of pairSites(presentFiles, file => contents.get(file)!)) {
    faults.push({
      file: site.file,
      line: site.line === "end" ? 1 : site.line,
      message: site.note ? `${site.key} (${site.note})` : site.key,
      fix: "keep English and Chinese entry pages structurally identical",
    });
  }

  const soloEn = contents.get("docs/README.md");
  const soloZh = contents.get("docs/README.zh-CN.md");
  if (soloEn !== undefined && soloZh !== undefined) {
    const enLines = normalizeNewlines(soloEn).split("\n");
    const zhLines = normalizeNewlines(soloZh).split("\n");
    const teamPageIds = new Set(
      book.pages
        .filter(p => book.groups.find(g => g.id === p.group)?.for !== "everybody")
        .map(p => p.id),
    );
    const checkSoloFile = (file: string, lines: readonly string[], side: "en" | "zh") => {
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        const pair = side === "en" ? { en: line, zh: "" } : { en: "", zh: line };
        for (const hit of teamOnlyHits(words, [pair])) {
          if (hit.side !== side) continue;
          faults.push({
            file,
            line: i + 1,
            message: `"${hit.as}" (${hit.id}) belongs to a team, and docs/README is for somebody alone`,
            fix: "remove team words from docs/README; team pages belong in docs/team.md",
          });
        }
        for (const m of line.matchAll(/\]\(([^)]+)\)/g)) {
          const href = m[1]!;
          if (
            /(?:^|\/)team(?:\.zh-CN)?\.md(?:[#?]|$)/.test(href)
            || /(?:^|\/)maintainers(?:\.zh-CN)?\.md(?:[#?]|$)/.test(href)
            || /(?:^|\/)human(?:-orbit-collab)?\//.test(href)
            || /(?:^|\/)archive\/legacy-dev23\//.test(href)
          ) {
            faults.push({
              file,
              line: i + 1,
              message: `docs/README links to a team or maintainer page ("${href}")`,
              fix: "remove team and maintainer links from docs/README; the repository README links to all three",
            });
          }
          const guideMatch = /guide\/([a-z-]+)(?:\.zh-CN)?\.md/.exec(href);
          if (guideMatch && teamPageIds.has(guideMatch[1]!)) {
            faults.push({
              file,
              line: i + 1,
              message: `docs/README links to team/maintainer guide page "${guideMatch[1]!}"`,
              fix: "list only everybody pages in docs/README",
            });
          }
        }
      }
    };
    checkSoloFile("docs/README.md", enLines, "en");
    checkSoloFile("docs/README.zh-CN.md", zhLines, "zh");
  }

  if (options.base) {
    for (const target of ENTRY_TARGETS) {
      const curEn = contents.get(target.enFile);
      const curZh = contents.get(target.zhFile);
      if (curEn === undefined || curZh === undefined) continue;
      const baseEn = options.base.readBaseFile(target.enFile);
      const baseZh = options.base.readBaseFile(target.zhFile);
      if (baseEn === null || baseZh === null) continue;
      for (const drift of proseDriftSites(target.enFile, target.zhFile, baseEn, curEn, baseZh, curZh, options.base.exempt)) {
        faults.push({
          file: drift.changedFile,
          line: drift.changedLine,
          message: `prose changed without updating ${drift.staleFile}:${drift.staleLine} (compared with ${options.base.commit.slice(0, 9)})`,
          fix: `update ${drift.staleFile} or add "Docs-one-language: ${drift.changedFile.split("/").at(-1)}" to the commit message`,
        });
      }
    }
  }

  return faults;
}
