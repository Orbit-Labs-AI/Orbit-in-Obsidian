import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import type { WordEntry } from "../registry/types.ts";
import { teamOnlyHits } from "../registry/terms.ts";
import { gitFind, gitText } from "../registry/repo.ts";
import {
  anchors,
  blocks,
  boldSites,
  inlineCode,
  isChinese,
  markdown,
  normalizeNewlines,
  pairOf,
  pairSites,
  proseDriftSites,
  type Block,
} from "./pairs.ts";
import { allowedModulesForPage } from "./labels.ts";
import type { Audience, DocFault, DocNotice, LabelPair, PageEntry, PagesBook } from "./types.ts";

const BOLD = /\*\*([^*\r\n]+)\*\*/g;
const LINK = /(?:\]\(\s*|^\s*\[[^\]]+\]:\s*)(?:<([^>]+)>|((?:[^\s()]|\([^()\s]*\))+))/g;
const DESKTOP_ONLY_GESTURE = /\b(?:Cmd|Ctrl|Shift|Alt|Escape|Esc|Tab)\+?|\bShift-click\b|\bdrag(?:ging|ged|s)?\b|\bhover(?:ing|ed|s)?\b|\bright[- ]click(?:ing|ed|s)?\b|\bpress\s+Enter\b/i;
const SECOND_WAY_HINT = /\b(?:phone|tablet|finger|tap|hold|touch|mobile|computer|desktop)\b|press\s+\*\*|choose\s+\*\*|click\s+\*\*|pick\s+the\s+line/i;

function stripInlineCode(text: string): string {
  return text.replace(inlineCode, match => " ".repeat(match.length));
}

function boldNames(text: string): string[] {
  return [...stripInlineCode(text).matchAll(BOLD)].map(m => m[1]!);
}

function splitByH2(list: readonly Block[]): { readonly intro: Block[]; readonly sections: Block[][] } {
  const intro: Block[] = [];
  const sections: Block[][] = [];
  for (const block of list) {
    if (block.kind === "h2") sections.push([block]);
    else if (sections.length) sections.at(-1)!.push(block);
    else intro.push(block);
  }
  return { intro, sections };
}

function createCaseSensitiveLookup(rootDir: string): (repoRelPosix: string) => boolean {
  const dirs = new Map<string, Map<string, boolean>>();
  return target => {
    const parts = target.split("/").filter(part => part && part !== ".");
    let folder = "";
    for (let i = 0; i < parts.length; i++) {
      const name = parts[i]!;
      if (!dirs.has(folder)) {
        const abs = folder ? join(rootDir, ...folder.split("/")) : rootDir;
        if (!existsSync(abs)) {
          dirs.set(folder, new Map());
        } else {
          const entries = readdirSync(abs, { withFileTypes: true });
          dirs.set(folder, new Map(entries.map(e => [e.name, e.isDirectory()])));
        }
      }
      const isDir = dirs.get(folder)!.get(name);
      if (isDir === undefined || (i + 1 < parts.length && !isDir)) return false;
      folder = folder ? `${folder}/${name}` : name;
    }
    return true;
  };
}

export type GuideCheckInput = {
  readonly rootDir: string;
  readonly book: PagesBook;
  readonly guideFiles: readonly string[];
  readonly readFile: (repoRelPosix: string) => string;
  readonly exists?: (repoRelPosix: string) => boolean;
  readonly words: readonly WordEntry[];
  readonly labels: readonly LabelPair[];
  readonly needsByModule: ReadonlyMap<string, readonly string[]>;
  readonly base?: {
    readonly commit: string;
    readonly readBaseFile: (repoRelPosix: string) => string | null;
    readonly exempt: ReadonlySet<string>;
  } | null;
  readonly checkGitWalked?: boolean;
};

export function checkGuide({
  rootDir,
  book,
  guideFiles,
  readFile,
  exists = createCaseSensitiveLookup(rootDir),
  words,
  labels,
  needsByModule,
  base = null,
  checkGitWalked = false,
}: GuideCheckInput): { readonly faults: readonly DocFault[]; readonly notices: readonly DocNotice[] } {
  const faults: DocFault[] = [];
  const notices: DocNotice[] = [];
  const groupAudience = new Map<string, Audience>(book.groups.map(g => [g.id, g.for]));
  const pageById = new Map<string, PageEntry>(book.pages.map(p => [p.id, p]));
  const fileSet = new Set(guideFiles);
  const anchorCache = new Map<string, Set<string>>();

  const getAnchors = (repoRel: string): Set<string> => {
    let found = anchorCache.get(repoRel);
    if (!found) {
      const content = fileSet.has(repoRel) ? readFile(repoRel) : readFileSync(join(rootDir, ...repoRel.split("/")), "utf8");
      found = anchors(markdown(content));
      anchorCache.set(repoRel, found);
    }
    return found;
  };

  for (const site of pairSites(guideFiles, readFile)) {
    const line = site.line === "end" ? 1 : site.line;
    const fix = site.key.startsWith("missing ")
      ? `add the missing partner file ${site.key.slice("missing ".length)}`
      : "keep blocks, numbers, and code identical in both languages";
    faults.push({
      file: site.file,
      line,
      message: site.note ? `${site.key} (${site.note})` : site.key,
      fix,
    });
  }

  for (const file of guideFiles) {
    const text = readFile(file);
    for (const site of boldSites(file, text)) {
      faults.push({
        file: site.file,
        line: site.line === "end" ? 1 : site.line,
        message: site.key,
        fix: site.note ?? "put a space or punctuation beside bold punctuation",
      });
    }
  }

  const audienceOfTarget = (target: string): Audience | null => {
    if (target === "docs/team.md" || target === "docs/team.zh-CN.md" || /^docs\/(?:archive\/legacy-dev23\/)?human(?:-orbit-collab)?\//.test(target)) return "team";
    if (target === "docs/maintainers.md" || target === "docs/maintainers.zh-CN.md") return "maintainer";
    const guideMatch = /^docs\/guide\/([a-z-]+)(?:\.zh-CN)?\.md$/.exec(target);
    if (!guideMatch) return null;
    const targetPage = pageById.get(guideMatch[1]!);
    return targetPage ? (groupAudience.get(targetPage.group) ?? null) : null;
  };

  const checkLinksAndComments = (file: string, text: string, audience: Audience, pageId: string) => {
    const pair = pairOf(file);
    const zh = isChinese(file);
    let hasReciprocal = false;
    for (const row of markdown(text)) {
      if (row.mark) continue;
      const clean = stripInlineCode(row.text);
      if (/<!--\s*(?!value\b|end\b)/.test(clean)) {
        faults.push({
          file,
          line: row.line,
          message: "HTML comment found (feature IDs belong in docs/guide/pages.json alone)",
          fix: "remove the comment from the page and keep ownership in docs/guide/pages.json",
        });
      }
      for (const match of clean.matchAll(LINK)) {
        const href = match[1] ?? match[2] ?? "";
        if (!href || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) continue;
        const [urlPart = "", fragment = ""] = href.split("#");
        let target: string;
        let anchor: string;
        try {
          const decodedUrl = decodeURIComponent(urlPart.split("?")[0]!).replaceAll("\\", "/");
          target = decodedUrl.startsWith("/")
            ? posix.normalize(decodedUrl).slice(1)
            : decodedUrl
              ? posix.join(posix.dirname(file), decodedUrl)
              : file;
          anchor = decodeURIComponent(fragment);
        } catch {
          faults.push({ file, line: row.line, message: `invalid link "${href}"`, fix: "fix the percent-encoding or URL syntax" });
          continue;
        }
        if (target === pair) hasReciprocal = true;
        if (/^docs\/archive(?:\/|$)/.test(target)) {
          faults.push({ file, line: row.line, message: `link into archive: "${href}"`, fix: "link only to active pages" });
          continue;
        }
        if (/^\.\.(?:\/|$)/.test(target) || (!fileSet.has(target) && !exists(target))) {
          const unwritten = /^docs\/guide\/([a-z-]+)(?:\.zh-CN)?\.md$/.exec(target);
          const hint = unwritten && pageById.has(unwritten[1]!)
            ? `page "${unwritten[1]!}" is not written yet; do not link to unwritten pages`
            : "fix the path or remove the dead link";
          faults.push({ file, line: row.line, message: `dead link "${href}" (missing ${target})`, fix: hint });
          continue;
        }
        const targetAudience = audienceOfTarget(target);
        if (audience === "everybody" && targetAudience && targetAudience !== "everybody") {
          faults.push({
            file,
            line: row.line,
            message: `solo page links to ${targetAudience} page "${target}"`,
            fix: "remove links to team or maintainer pages from pages for everybody",
          });
        }
        if (zh && target !== pair && /^docs\/guide\/[a-z-]+\.md$/.test(target)) {
          faults.push({
            file,
            line: row.line,
            message: `Chinese page links to English guide "${href}"`,
            fix: `link to ${pairOf(target).split("/").at(-1)} instead`,
          });
        }
        if (anchor && target.endsWith(".md")) {
          if (!getAnchors(target).has(anchor)) {
            faults.push({
              file,
              line: row.line,
              message: `dead heading anchor "${href}" in ${target}`,
              fix: "match the exact GitHub anchor of an existing section heading",
            });
          }
        }
      }
    }
    if (fileSet.has(pair) && !hasReciprocal) {
      faults.push({
        file,
        line: 1,
        message: `missing language link to ${pair}`,
        fix: zh
          ? `add "[English](${pageId}.md) | 简体中文" below the title`
          : `add "English | [简体中文](${pageId}.zh-CN.md)" below the title`,
      });
    }
  };

  const labelIndex = new Map<string, LabelPair[]>();
  for (const pair of labels) {
    const list = labelIndex.get(pair.en);
    if (list) list.push(pair);
    else labelIndex.set(pair.en, [pair]);
  }
  const zhLabelIndex = new Map<string, LabelPair[]>();
  for (const pair of labels) {
    const list = zhLabelIndex.get(pair.zh);
    if (list) list.push(pair);
    else zhLabelIndex.set(pair.zh, [pair]);
  }

  for (const file of guideFiles) {
    const match = /^docs\/guide\/([a-z-]+)(?:\.zh-CN)?\.md$/.exec(file);
    if (!match || !pageById.has(match[1]!)) {
      faults.push({
        file,
        line: 1,
        message: "guide file is not listed in docs/guide/pages.json",
        fix: "add the page to docs/guide/pages.json or remove the file",
      });
      continue;
    }
    if (isChinese(file)) continue;
    const id = match[1]!;
    const page = pageById.get(id)!;
    const audience = groupAudience.get(page.group) ?? "everybody";
    const zhFile = pairOf(file);
    const enText = readFile(file);
    checkLinksAndComments(file, enText, audience, id);
    if (!fileSet.has(zhFile)) continue;
    const zhText = readFile(zhFile);
    checkLinksAndComments(zhFile, zhText, audience, id);

    const enLines = normalizeNewlines(enText).split("\n");
    const zhLines = normalizeNewlines(zhText).split("\n");
    if (enLines[0] !== "# " + page.en) {
      faults.push({
        file,
        line: 1,
        message: `title "${enLines[0] ?? ""}" does not match pages.json "# ${page.en}"`,
        fix: `set line 1 to "# ${page.en}"`,
      });
    }
    if (zhLines[0] !== "# " + page.zh) {
      faults.push({
        file: zhFile,
        line: 1,
        message: `title "${zhLines[0] ?? ""}" does not match pages.json "# ${page.zh}"`,
        fix: `set line 1 to "# ${page.zh}"`,
      });
    }

    const enBlocks = blocks(enText);
    const zhBlocks = blocks(zhText);
    const enParts = splitByH2(enBlocks);
    const zhParts = splitByH2(zhBlocks);

    if (enParts.sections.length !== zhParts.sections.length) {
      faults.push({
        file,
        line: 1,
        message: `${enParts.sections.length} sections in English, ${zhParts.sections.length} in Chinese`,
        fix: "keep the same written sections in both languages",
      });
    }

    const allowedMods = allowedModulesForPage(page, needsByModule);
    const checkBoldPair = (enBlock: Block, zhBlock: Block) => {
      if (enBlock.fenced || zhBlock.fenced) return;
      const enBold = boldNames(enBlock.text);
      const zhBold = boldNames(zhBlock.text);
      if (enBold.length !== zhBold.length) {
        faults.push({
          file,
          line: enBlock.line,
          message: `${enBold.length} bold name(s) in English (${enBold.join(", ") || "none"}), ${zhBold.length} in Chinese (${zhBold.join(", ") || "none"}) at ${zhFile}:${zhBlock.line}`,
          fix: "bold only real interface labels and pair each label in both languages",
        });
        return;
      }
      for (const name of enBold) {
        const candidates = (labelIndex.get(name) ?? []).filter(l => zhBold.includes(l.zh));
        if (!candidates.length) {
          faults.push({
            file,
            line: enBlock.line,
            message: `bold label "${name}" has no matching interface label pair in ${zhFile}:${zhBlock.line} [${zhBold.join(", ")}]`,
            fix: "use the exact English and Chinese labels from the interface, or remove bold if it is not a control name",
          });
        } else if (!candidates.some(l => allowedMods.has(l.module))) {
          const mods = [...new Set(candidates.map(l => l.module))].join(", ");
          faults.push({
            file,
            line: enBlock.line,
            message: `bold label "${name}" belongs to module ${mods}, which page "${id}" does not own`,
            fix: "reference controls of modules owned by this page (or add the module to pages.json if this section owns it)",
          });
        }
      }
      for (const zhName of zhBold) {
        const candidates = (zhLabelIndex.get(zhName) ?? []).filter(l => enBold.includes(l.en));
        if (!candidates.length) {
          faults.push({
            file: zhFile,
            line: zhBlock.line,
            message: `bold label "${zhName}" has no matching English interface label in ${file}:${enBlock.line} [${enBold.join(", ")}]`,
            fix: "use the exact Chinese and English labels from the interface, or remove bold",
          });
        }
      }
    };

    const checkBlockPairs = (enGroup: readonly Block[], zhGroup: readonly Block[]) => {
      const count = Math.min(enGroup.length, zhGroup.length);
      for (let i = 0; i < count; i++) {
        const a = enGroup[i]!;
        const b = zhGroup[i]!;
        checkBoldPair(a, b);
        if (audience === "everybody" && !a.fenced && !b.fenced) {
          for (const hit of teamOnlyHits(words, [{ en: stripInlineCode(a.text), zh: stripInlineCode(b.text) }])) {
            const targetFile = hit.side === "zh" ? zhFile : file;
            const targetLine = hit.side === "zh" ? b.line : a.line;
            faults.push({
              file: targetFile,
              line: targetLine,
              message: `"${hit.as}" (${hit.id}) is a team-only word on a page for everybody`,
              fix: "reword without team-only vocabulary; team additions belong on a team page",
            });
          }
        }
      }
    };

    checkBlockPairs(enParts.intro, zhParts.intro);

    let lastIdx = -1;
    for (let i = 0; i < enParts.sections.length; i++) {
      const enSec = enParts.sections[i]!;
      const zhSec = zhParts.sections[i];
      const headingBlock = enSec[0]!;
      const headingText = headingBlock.text.replace(/^##\s+/, "").trim();
      const zhHeadingText = zhSec?.[0]?.text.replace(/^##\s+/, "").trim() ?? "";
      const foundIdx = page.sections.findIndex(s => s.en === headingText);
      if (foundIdx < 0) {
        faults.push({
          file,
          line: headingBlock.line,
          message: `heading "## ${headingText}" is not in docs/guide/pages.json for "${id}"`,
          fix: "use a heading listed in docs/guide/pages.json or add the section there first",
        });
      } else if (foundIdx <= lastIdx) {
        faults.push({
          file,
          line: headingBlock.line,
          message: `heading "## ${headingText}" is out of order (expected after "${page.sections[lastIdx]!.en}")`,
          fix: "reorder headings to match docs/guide/pages.json",
        });
      } else {
        lastIdx = foundIdx;
        const spec = page.sections[foundIdx]!;
        if (zhSec && zhHeadingText !== spec.zh) {
          faults.push({
            file: zhFile,
            line: zhSec[0]!.line,
            message: `heading "## ${zhHeadingText}" does not match pages.json "## ${spec.zh}"`,
            fix: `change the heading to "## ${spec.zh}"`,
          });
        }
      }

      if (zhSec) checkBlockPairs(enSec.slice(1), zhSec.slice(1));

      const bodyEn = enSec.slice(1).filter(b => !b.fenced).map(b => stripInlineCode(b.text)).join("\n");
      const gesture = DESKTOP_ONLY_GESTURE.exec(bodyEn);
      if (gesture && !SECOND_WAY_HINT.test(bodyEn)) {
        notices.push({
          file,
          line: headingBlock.line,
          message: `section "${headingText}" mentions "${gesture[0]}" with no stated touch or second way`,
        });
      }
    }

    if (base) {
      const baseEn = base.readBaseFile(file);
      const baseZh = base.readBaseFile(zhFile);
      if (baseEn !== null && baseZh !== null) {
        for (const drift of proseDriftSites(file, zhFile, baseEn, enText, baseZh, zhText, base.exempt)) {
          faults.push({
            file: drift.changedFile,
            line: drift.changedLine,
            message: `prose changed without updating ${drift.staleFile}:${drift.staleLine} (compared with ${base.commit.slice(0, 9)})`,
            fix: `update ${drift.staleFile} or add "Docs-one-language: ${drift.changedFile.split("/").at(-1)}" to the commit message`,
          });
        }
      }
    }

    if (!page.walked) {
      notices.push({
        file,
        line: 1,
        message: "not walked yet (no walked commit in docs/guide/pages.json)",
      });
    } else if (checkGitWalked && existsSync(join(rootDir, ".git"))) {
      const validCommit = gitFind(rootDir, ["rev-parse", "--verify", "--quiet", `${page.walked}^{commit}`]);
      if (!validCommit) {
        faults.push({
          file: "docs/guide/pages.json",
          line: 1,
          message: `page "${id}" walked commit "${page.walked}" was not found in Git history`,
          fix: "set walked to a real commit hash from this repository",
        });
      } else {
        const ownedMods = [...new Set(page.sections.flatMap(s => [...s.from, ...s.owns.map(f => f.split(".")[0]!)]))];
        const pathspecs = ownedMods.flatMap(m => [
          `Obsidian/orbit/src/modules/${m}`,
          `Obsidian/orbit/src/contracts/${m}.ts`,
        ]);
        if (pathspecs.length) {
          const changed = gitText(rootDir, ["diff", "--name-only", `${validCommit}..HEAD`, "--", ...pathspecs])
            .split(/\r?\n/)
            .filter(p => p && !p.endsWith(".test.ts") && !p.endsWith("/features.ts"));
          if (changed.length) {
            const touchedMods = [...new Set(changed.map(p => /\/(?:modules|contracts)\/([a-z0-9-]+)/.exec(p)?.[1] ?? p))];
            notices.push({
              file,
              line: 1,
              message: `code changed since walked commit ${page.walked} (${changed.length} file(s) in ${touchedMods.join(", ")}); re-walk and update walked`,
            });
          }
        }
      }
    }
  }

  return { faults, notices };
}
