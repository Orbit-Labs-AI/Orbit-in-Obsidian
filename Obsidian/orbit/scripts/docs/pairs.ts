import { hash } from "node:crypto";
import { posix } from "node:path";

export type MarkdownLine =
  | {
    readonly line: number;
    readonly text: string;
    readonly mark: string;
    readonly language: string;
    code: string;
    readonly heading?: undefined;
    readonly depth?: undefined;
  }
  | {
    readonly line: number;
    readonly text: string;
    readonly heading: string | undefined;
    readonly depth: number | undefined;
    readonly mark?: undefined;
    readonly language?: undefined;
    readonly code?: undefined;
  };

export type Block = {
  readonly kind: string;
  readonly line: number;
  text: string;
  readonly fenced?: boolean;
};

export type PairSite = {
  readonly file: string;
  readonly line: number | "end";
  readonly key: string;
  readonly note?: string;
};

export const inlineCode = /(?<!`)(?:(`+)(?!`)(.+?)(?<!`)\1(?!`))/g;

export const codeOf = (text: string): string[] => [...text.matchAll(inlineCode)].map(match => match[2]!);

export const isChinese = (file: string): boolean =>
  /(?:^|\/)zh-CN\//.test(file) || file.endsWith(".zh-CN.md");

export function pairOf(file: string): string {
  if (/(?:^|\/)en-US\//.test(file)) return file.replace("/en-US/", "/zh-CN/");
  if (/(?:^|\/)zh-CN\//.test(file)) return file.replace("/zh-CN/", "/en-US/");
  return isChinese(file) ? file.replace(/\.zh-CN\.md$/, ".md") : file.replace(/\.md$/, ".zh-CN.md");
}

export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

export function markdown(text: string): MarkdownLine[] {
  const lines: MarkdownLine[] = [];
  let fence: Extract<MarkdownLine, { readonly mark: string }> | null = null;
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = index + 1;
    const mark = /^\s*(`{3,}|~{3,})(.*)$/.exec(raw);
    if (fence) {
      if (mark?.[1]?.startsWith(fence.mark) && !mark[2]?.trim()) fence = null;
      else fence.code += `${raw}\n`;
    } else if (mark) {
      fence = { line, text: "", mark: mark[1]!, language: mark[2]!.trim(), code: "" };
      lines.push(fence);
    } else {
      const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(raw);
      lines.push({
        line,
        text: raw,
        heading: heading?.[2]?.replace(/\s+#+$/, ""),
        depth: heading?.[1]?.length,
      });
    }
  }
  return lines;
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

export function anchors(lines: readonly MarkdownLine[]): Set<string> {
  const found = new Set<string>();
  for (const row of lines) {
    if (row.heading) {
      const name = headingAnchor(row.heading);
      let slug = name;
      for (let n = 1; found.has(slug); n++) slug = `${name}-${n}`;
      found.add(slug);
    }
    if (!row.mark) {
      for (const match of row.text.replace(inlineCode, "").matchAll(/<a\s+(?:id|name)=["']([^"']+)["']/gi)) {
        found.add(match[1]!);
      }
    }
  }
  return found;
}

export function blocks(text: string): Block[] {
  const out: Block[] = [];
  let paragraph: Block | null = null;
  for (const row of markdown(text)) {
    if (row.mark) {
      out.push({ kind: `fence ${row.language}`, line: row.line, text: row.code, fenced: true });
      paragraph = null;
      continue;
    }
    const { text: lineText, line, depth } = row;
    const list = /^\s*([-*+]|\d+[.)])\s+/.exec(lineText);
    if (depth) {
      out.push({ kind: `h${depth}`, line, text: lineText });
    } else if (/^\s*\|/.test(lineText)) {
      if (!/^\s*\|[\s:|-]+\|\s*$/.test(lineText)) out.push({ kind: "row", line, text: lineText });
    } else if (/^>/.test(lineText)) {
      out.push({ kind: "quote", line, text: lineText });
    } else if (lineText.trim() && lineText !== "---") {
      if (paragraph && !list) {
        paragraph.text += `\n${lineText}`;
      } else {
        const kind = !list ? "paragraph" : /\d/.test(list[1]!) ? "ordered item" : "item";
        paragraph = { kind, line, text: lineText.slice(list?.[0].length ?? 0) };
        out.push(paragraph);
      }
      continue;
    }
    paragraph = null;
  }
  return out;
}

const numbers = (text: string): string =>
  (text.replace(/\]\([^)]*\)/g, "]").match(/\d+(?:[.,:]\d+)*/g) ?? [])
    .map(n => n.replaceAll(",", ""))
    .sort()
    .join(" ");

export function mermaidSkeleton(source: string): string {
  return source
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith("%%"))
    .map(line => {
      const directive = /^(title|section|accTitle|accDescr|loop|alt|else|opt|par|and|critical|option|break)\b/i.exec(line);
      if (directive) return directive[1]!.toLowerCase();
      if (/^(?:participant|actor)\b/i.test(line)) {
        return line.replace(/^((?:participant|actor)\s+[^\s]+(?:\s+as)?)\s+.*$/i, "$1");
      }
      line = line.replace(/"[^"\n]*"/g, '"·"');
      line = line.replace(/\|[^|\n]*\|/g, "|·|");
      line = line.replace(/^(note\b[^:]*:).*$/i, "$1");
      if (/(?:-{1,2}>{1,2}|--?>>?|--?[ox]|==+>|-\.->)/.test(line)) {
        line = line.replace(/^([^:]*:).*$/, "$1");
      }
      return line
        .replace(/\[\[[^\[\]\n]*\]\]/g, "[[·]]")
        .replace(/\[\([^\[\]\n]*\)\]/g, "[(·)]")
        .replace(/\(\([^()\n]*\)\)/g, "((·))")
        .replace(/\(\[[^\[\]\n]*\]\)/g, "([·])")
        .replace(/\{\{[^{}\n]*\}\}/g, "{{·}}")
        .replace(/\[[^\[\]\n]*\]/g, "[·]")
        .replace(/\{[^{}\n]*\}/g, "{·}")
        .replace(/\([^()\n]*\)/g, "(·)")
        .replace(/(?<![\w=.-])([A-Za-z_][\w-]*)>(?![-=.])([^\]\n]*)\]/g, "$1>·]");
    })
    .join("\n");
}

const codeSignature = (block: Block): string =>
  block.fenced
    ? `${block.kind} ${hash("sha256", block.kind === "fence mermaid" ? mermaidSkeleton(block.text) : block.text).slice(0, 12)}`
    : JSON.stringify(codeOf(block.text).sort());

export function pairSites(files: readonly string[], readPage: (file: string) => string): PairSite[] {
  const sites: PairSite[] = [];
  const fileSet = new Set(files);
  for (const file of files) {
    const pair = pairOf(file);
    if (!fileSet.has(pair)) {
      if (file.startsWith(".github/") && /^#+ .*[\p{Script=Han}]/mu.test(readPage(file))) continue;
      sites.push({ file, line: 1, key: `missing ${pair}` });
      continue;
    }
    if (isChinese(file)) continue;
    const en = blocks(readPage(file));
    const zh = blocks(readPage(pair));
    for (let i = 0; i < Math.max(en.length, zh.length); i++) {
      const a = en[i];
      const b = zh[i];
      const site = { file, line: a?.line ?? ("end" as const), note: `${pair}:${b?.line ?? "end"}` };
      if (!a || !b || a.kind !== b.kind) {
        sites.push({ ...site, key: `block: ${a?.kind ?? "missing"} / ${b?.kind ?? "missing"}` });
        continue;
      }
      const left = numbers(a.text);
      const right = numbers(b.text);
      if (left !== right) sites.push({ ...site, key: `numbers: [${left}] / [${right}]` });
      const enCode = codeSignature(a);
      const zhCode = codeSignature(b);
      if (enCode !== zhCode) sites.push({ ...site, key: `code: ${enCode} / ${zhCode}` });
    }
  }
  return sites;
}

export function boldSites(file: string, text: string): PairSite[] {
  const tight = (inner: string | undefined, outer: string | undefined): boolean =>
    Boolean(inner && outer && /[\p{P}\p{S}]/u.test(inner) && /[^\s\p{P}\p{S}]|\*/u.test(outer));
  return markdown(text).filter(row => !row.mark).flatMap(({ text: lineText, line }) => {
    const plain = lineText.replace(inlineCode, code => `\`${"x".repeat(code.length - 2)}\``);
    return [...plain.matchAll(/(.?)\*\*([^*]+)\*\*(?=(.?))/gu)]
      .filter(([, before, bold, after]) => {
        const chars = [...bold!];
        return tight(chars[0], before) || tight(chars.at(-1), after);
      })
      .map(([, , bold]) => ({
        file,
        line,
        key: `bare **: ${bold}`,
        note: "put a space or punctuation between this bold text and its neighbour",
      }));
  });
}

const pictureFile = /\.(?:avif|bmp|gif|jpe?g|png|svg|tiff?|webp)$/i;
const externalPicture = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

function partnerPicture(file: string): string | null {
  const dir = posix.dirname(file), base = posix.basename(file);
  const match = /^(.*)-(zh|en)([-.].*)$/.exec(base);
  return match ? posix.join(dir, `${match[1]}-${match[2] === "zh" ? "en" : "zh"}${match[3]}`) : null;
}

export function pictureSites(
  files: readonly string[],
  readPage: (file: string) => string,
  assetFiles: readonly string[],
  exists: (file: string) => boolean = file => assetFiles.includes(file),
): PairSite[] {
  const sites: PairSite[] = [];
  const used = new Set<string>();
  const checkPicture = (file: string, line: number, raw: string, alt: string | null) => {
    const src = raw.trim();
    if (!src) return;
    if (alt !== null && !alt.trim()) sites.push({ file, line, key: `missing alt text: ${src}` });
    if (externalPicture.test(src)) return;
    const target = posix.normalize(posix.join(posix.dirname(file), decodeURIComponent(src.split(/[?#]/)[0]!)));
    used.add(target);
    if (!exists(target)) {
      sites.push({ file, line, key: `missing picture: ${src}` });
      return;
    }
    const partner = partnerPicture(target);
    if (partner && !exists(partner)) sites.push({ file, line, key: `missing partner picture: ${partner}` });
  };
  for (const file of files) {
    for (const row of markdown(readPage(file))) {
      if (row.mark) continue;
      const visible = row.text.replace(inlineCode, " ");
      for (const match of visible.matchAll(/!\[([^\]]*)\]\(\s*(?:<([^>]+)>|((?:[^\s()]|\([^()\s]*\))+))(?:\s+["'][^"']*["'])?\s*\)/g)) {
        checkPicture(file, row.line, match[2] ?? match[3] ?? "", match[1] ?? "");
      }
      for (const match of visible.matchAll(/<(?:img|source)\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi)) {
        const attributes: Record<string, string> = {};
        for (const attr of match[0].matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
          attributes[attr[1]!.toLowerCase()] = attr[2] ?? attr[3] ?? attr[4] ?? "";
        }
        if (/^img$/i.test(match[0].slice(1, 4))) {
          checkPicture(file, row.line, attributes.src ?? "", "alt" in attributes ? attributes.alt! : "");
        } else if (attributes.srcset) {
          for (const candidate of attributes.srcset.split(",")) {
            const src = candidate.trim().split(/\s+/)[0] ?? "";
            if (src) checkPicture(file, row.line, src, null);
          }
        }
      }
    }
  }
  for (const asset of assetFiles) {
    if (pictureFile.test(asset) && !used.has(asset)) sites.push({ file: asset, line: 1, key: "unused picture" });
  }
  return sites;
}

export function parseOneLanguageExemptions(commitMessages: string): Set<string> {
  const exempt = new Set<string>();
  for (const match of commitMessages.matchAll(/^\s*Docs-one-language:\s*(.+)$/gim)) {
    for (const token of match[1]!.split(/[\s,]+/)) {
      const cleaned = token.trim().replaceAll("\\", "/");
      if (cleaned) exempt.add(cleaned);
    }
  }
  return exempt;
}

function isExempt(file: string, exempt: ReadonlySet<string>): boolean {
  if (exempt.has(file)) return true;
  const base = file.split("/").at(-1);
  return base ? exempt.has(base) : false;
}

function blockKey(block: Block): string {
  return `${block.kind}\0${block.text.trim()}`;
}

// LCS matching identifies which current blocks remained verbatim from base when blocks are inserted or removed.
function unchangedIndices(base: readonly Block[], current: readonly Block[]): Set<number> {
  if (base.length === current.length) {
    const same = new Set<number>();
    for (let i = 0; i < current.length; i++) {
      if (blockKey(base[i]!) === blockKey(current[i]!)) same.add(i);
    }
    return same;
  }
  const n = base.length;
  const m = current.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const a = blockKey(base[i]!);
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] = a === blockKey(current[j]!)
        ? dp[i + 1]![j + 1]! + 1
        : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const same = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (blockKey(base[i]!) === blockKey(current[j]!)) {
      same.add(j);
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      i++;
    } else {
      j++;
    }
  }
  return same;
}

function splitSections(list: readonly Block[]): Block[][] {
  const groups: Block[][] = [[]];
  for (const block of list) {
    if (block.kind === "h2") groups.push([block]);
    else groups.at(-1)!.push(block);
  }
  return groups;
}

export type ProseDrift = {
  readonly changedFile: string;
  readonly changedLine: number;
  readonly staleFile: string;
  readonly staleLine: number;
};

export function proseDriftSites(
  enFile: string,
  zhFile: string,
  baseEn: string,
  curEn: string,
  baseZh: string,
  curZh: string,
  exempt: ReadonlySet<string> = new Set(),
): ProseDrift[] {
  if (normalizeNewlines(baseEn) === normalizeNewlines(curEn) && normalizeNewlines(baseZh) === normalizeNewlines(curZh)) {
    return [];
  }
  const curEnBlocks = blocks(curEn);
  const curZhBlocks = blocks(curZh);
  if (curEnBlocks.length !== curZhBlocks.length) return [];

  const baseEnBlocks = blocks(baseEn);
  const baseZhBlocks = blocks(baseZh);
  const enGroups = splitSections(curEnBlocks);
  const zhGroups = splitSections(curZhBlocks);
  const baseEnGroups = splitSections(baseEnBlocks);
  const baseZhGroups = splitSections(baseZhBlocks);

  const checkPair = (bEn: readonly Block[], cEn: readonly Block[], bZh: readonly Block[], cZh: readonly Block[], out: ProseDrift[]) => {
    const sameEn = unchangedIndices(bEn, cEn);
    const sameZh = unchangedIndices(bZh, cZh);
    const count = Math.min(cEn.length, cZh.length);
    for (let i = 0; i < count; i++) {
      const a = cEn[i]!;
      const b = cZh[i]!;
      if (a.fenced || b.fenced) continue;
      const enChanged = !sameEn.has(i);
      const zhChanged = !sameZh.has(i);
      if (enChanged === zhChanged) continue;
      if (enChanged && !isExempt(enFile, exempt)) {
        out.push({ changedFile: enFile, changedLine: a.line, staleFile: zhFile, staleLine: b.line });
      } else if (zhChanged && !isExempt(zhFile, exempt)) {
        out.push({ changedFile: zhFile, changedLine: b.line, staleFile: enFile, staleLine: a.line });
      }
    }
  };

  const out: ProseDrift[] = [];
  if (enGroups.length === zhGroups.length && enGroups.length === baseEnGroups.length && enGroups.length === baseZhGroups.length) {
    for (let g = 0; g < enGroups.length; g++) {
      checkPair(baseEnGroups[g]!, enGroups[g]!, baseZhGroups[g]!, zhGroups[g]!, out);
    }
  } else {
    checkPair(baseEnBlocks, curEnBlocks, baseZhBlocks, curZhBlocks, out);
  }
  return out;
}
