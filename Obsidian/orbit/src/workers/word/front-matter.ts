import type { DocxApi } from "./context.ts";
import type * as DocxModule from "docx";
import { stillTextToPlain, type Still, type StillDocument } from "../../shared/still.ts";
import type { BuildContext } from "./context.ts";
import { visualWidth } from "./measure.ts";
import { normalizeHex, sanitizeXmlText } from "./sanitize.ts";

export function collapseSingleLine(raw: string): string {
  return sanitizeXmlText(raw).replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

const STICK_TO_PREV = /^[）》，、：；。！？.,:;!?\)\]”’]+$/;
const STICK_TO_NEXT = /^[（《“‘(\[【]+$/;
const PREFERRED_AFTER = /[：:—–，、&]$/;
const PREFERRED_BEFORE = /^(?:与|及|和|对|于|在|中|暨|of|and|for|in|with|to|on|by)$/i;

function segmentTitleChunks(line: string, language: string): string[] {
  const rawTokens: string[] = [];
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const seg = new Intl.Segmenter(language || "zh-CN", { granularity: "word" });
    for (const part of seg.segment(line)) {
      if (part.segment) rawTokens.push(part.segment);
    }
  } else {
    for (const part of line.split(/(\s+)/)) {
      if (part) rawTokens.push(part);
    }
  }
  const chunks: string[] = [];
  for (const tok of rawTokens) {
    if (chunks.length > 0 && STICK_TO_PREV.test(tok)) {
      chunks[chunks.length - 1] = chunks[chunks.length - 1]! + tok;
    } else if (chunks.length > 0 && STICK_TO_NEXT.test(chunks[chunks.length - 1]!)) {
      chunks[chunks.length - 1] = chunks[chunks.length - 1]! + tok;
    } else {
      chunks.push(tok);
    }
  }
  return chunks;
}

function balanceTitleLines(
  raw: string,
  availableWidthTwip: number,
  fontSizePt: number,
  language: string,
): string[] {
  const cleaned = sanitizeXmlText(raw).replace(/\r\n?/g, "\n").trim();
  if (!cleaned) return [];
  if (cleaned.includes("\n")) {
    return cleaned.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
  }
  const maxEms = (availableWidthTwip / 20) / Math.max(10, fontSizePt);
  const totalEms = visualWidth(cleaned, "em");
  if (totalEms <= maxEms * 0.94) {
    return [cleaned];
  }
  const chunks = segmentTitleChunks(cleaned, language);
  if (chunks.length <= 1) return [cleaned];

  const targetLines = Math.max(2, Math.ceil(totalEms / (maxEms * 0.88)));
  if (targetLines === 2) {
    let bestSplit = -1;
    let bestScore = Infinity;
    for (let i = 1; i < chunks.length; i++) {
      const left = chunks.slice(0, i).join("").trimEnd();
      const right = chunks.slice(i).join("").trimStart();
      if (!left || !right) continue;
      const lw = visualWidth(left, "em");
      const rw = visualWidth(right, "em");
      if (lw > maxEms * 0.95 || rw > maxEms * 0.95) continue;
      let score = Math.abs(lw - rw);
      if (lw < rw * 0.72) score += 1.2;
      if (PREFERRED_AFTER.test(left)) score -= 1.8;
      const firstRight = chunks[i]!.trim();
      if (PREFERRED_BEFORE.test(firstRight)) score -= 1.0;
      const lastLeft = chunks[i - 1]!.trim();
      if (PREFERRED_BEFORE.test(lastLeft)) score += 2.2;
      if (score < bestScore) {
        bestScore = score;
        bestSplit = i;
      }
    }
    if (bestSplit > 0) {
      return [
        chunks.slice(0, bestSplit).join("").trimEnd(),
        chunks.slice(bestSplit).join("").trimStart(),
      ];
    }
  }

  const targetWidth = totalEms / targetLines;
  const lines: string[] = [];
  let current = "";
  for (const chunk of chunks) {
    const candidate = current + chunk;
    if (current.trim().length > 0 && visualWidth(candidate.trim(), "em") > Math.min(maxEms * 0.94, targetWidth * 1.15)) {
      lines.push(current.trim());
      current = chunk.trimStart();
    } else {
      current = candidate;
    }
  }
  if (current.trim().length > 0) lines.push(current.trim());
  return lines.length > 0 ? lines : [cleaned];
}

function makeMultilineRuns(docx: DocxApi, lines: readonly string[]): DocxModule.TextRun[] {
  return lines.map(
    (line, idx) =>
      new docx.TextRun({
        text: line,
        ...(idx > 0 ? { break: 1 } : {}),
      }),
  );
}

export function buildCoverElements(
  ctx: BuildContext,
  doc: StillDocument,
  availableWidthTwip: number,
): { readonly elements: DocxModule.FileChild[]; readonly wantsBreakAfter: boolean } {
  const { meta } = doc;
  const { cover } = ctx.theme;
  const hasMeta = Boolean(meta.title || meta.subtitle || meta.author || meta.date || meta.summary);
  if (!hasMeta) return { elements: [], wantsBreakAfter: false };

  const lang = ctx.effectiveLanguage;
  const accentCol = normalizeHex(ctx.theme.colors.accent, "1D4ED8");
  const borderCol = normalizeHex(ctx.theme.colors.border, "CBD5E1");
  const out: DocxModule.FileChild[] = [];

  if (cover.enabled) {
    if (cover.style === "accent-bar") {
      out.push(
        new ctx.docx.Paragraph({
          style: "BodyNoIndent",
          spacing: { before: 400, after: 0 },
          border: { top: { style: ctx.docx.BorderStyle.SINGLE, size: 36, space: 1, color: accentCol } },
          children: [],
        }),
      );
    }
    if (meta.title) {
      const titleLines = balanceTitleLines(meta.title, availableWidthTwip, ctx.theme.sizes.coverTitlePt, lang);
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverTitle",
          children: makeMultilineRuns(ctx.docx, titleLines),
        }),
      );
    }
    if (meta.subtitle) {
      const subLines = sanitizeXmlText(meta.subtitle).replace(/\r\n?/g, "\n").split("\n").map((s) => s.trim()).filter(Boolean);
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverSubtitle",
          children: makeMultilineRuns(ctx.docx, subLines),
        }),
      );
    }
    out.push(
      new ctx.docx.Paragraph({
        style: "BodyNoIndent",
        spacing: { before: 120, after: 280 },
        border: { bottom: { style: ctx.docx.BorderStyle.SINGLE, size: 6, space: 1, color: borderCol } },
        children: [],
      }),
    );
    if (cover.showAuthor && meta.author) {
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverMeta",
          children: [
            new ctx.docx.TextRun({ text: ctx.locale.authorPrefix, bold: true }),
            new ctx.docx.TextRun({ text: sanitizeXmlText(meta.author) }),
          ],
        }),
      );
    }
    if (cover.showDate && meta.date) {
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverMeta",
          children: [
            new ctx.docx.TextRun({ text: ctx.locale.datePrefix, bold: true }),
            new ctx.docx.TextRun({ text: sanitizeXmlText(meta.date) }),
          ],
        }),
      );
    }
    if (cover.showSummary && meta.summary) {
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverSummary",
          children: [new ctx.docx.TextRun({ text: sanitizeXmlText(meta.summary) })],
        }),
      );
    }
    return { elements: out, wantsBreakAfter: true };
  }

  if (meta.title) {
    const titleLines = balanceTitleLines(meta.title, availableWidthTwip, ctx.theme.sizes.coverTitlePt, lang);
    out.push(
      new ctx.docx.Paragraph({
        style: "CoverTitle",
        alignment: ctx.docx.AlignmentType.CENTER,
        spacing: { before: 120, after: 100 },
        children: makeMultilineRuns(ctx.docx, titleLines),
      }),
    );
    if (meta.subtitle) {
      const subLines = sanitizeXmlText(meta.subtitle).replace(/\r\n?/g, "\n").split("\n").map((s) => s.trim()).filter(Boolean);
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverSubtitle",
          alignment: ctx.docx.AlignmentType.CENTER,
          spacing: { before: 0, after: 100 },
          children: makeMultilineRuns(ctx.docx, subLines),
        }),
      );
    }
    const metaLine = [meta.author, meta.date].filter(Boolean).map((s) => sanitizeXmlText(s!)).join("  ·  ");
    if (metaLine) {
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverMeta",
          alignment: ctx.docx.AlignmentType.CENTER,
          spacing: { before: 0, after: 160 },
          children: [new ctx.docx.TextRun({ text: metaLine })],
        }),
      );
    }
    if (meta.summary) {
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverSummary",
          spacing: { before: 80, after: 180 },
          children: [new ctx.docx.TextRun({ text: sanitizeXmlText(meta.summary) })],
        }),
      );
    }
  }
  return { elements: out, wantsBreakAfter: false };
}

type TocHeadingEntry = {
  readonly level: number;
  readonly text: string;
  readonly bookmark: string;
};

function collectTocHeadings(blocks: readonly Still[], maxLevel: number, ctx: BuildContext): TocHeadingEntry[] {
  const out: TocHeadingEntry[] = [];
  const walk = (list: readonly Still[]) => {
    for (const block of list) {
      if (block.is === "heading" && block.level <= maxLevel) {
        const bm = ctx.blockBookmarks.get(block);
        const text = sanitizeXmlText(stillTextToPlain(block.content)).replace(/[\r\n]+/g, " ").trim();
        if (bm && text) {
          out.push({ level: block.level, text, bookmark: bm });
        }
      } else if (block.is === "group") {
        walk(block.blocks);
      }
    }
  };
  walk(blocks);
  return out;
}

function buildCleanTocSdt(
  docx: DocxApi,
  title: string,
  maxLevel: number,
  entries: readonly TocHeadingEntry[],
): DocxModule.FileChild {
  const fldBeginRun = new docx.BuilderElement({
    name: "w:r",
    children: [
      new docx.BuilderElement({ name: "w:fldChar", attributes: { type: { key: "w:fldCharType", value: "begin" } } }),
      (() => {
        const instr = new docx.BuilderElement({
          name: "w:instrText",
          attributes: { space: { key: "xml:space", value: "preserve" } },
        });
        (instr as unknown as { root: unknown[] }).root.push(' TOC \\o "1-' + maxLevel + '" \\h ');
        return instr;
      })(),
      new docx.BuilderElement({ name: "w:fldChar", attributes: { type: { key: "w:fldCharType", value: "separate" } } }),
    ],
  });
  const fldEndRun = new docx.BuilderElement({
    name: "w:r",
    children: [
      new docx.BuilderElement({ name: "w:fldChar", attributes: { type: { key: "w:fldCharType", value: "end" } } }),
    ],
  });

  const entryParagraphs = entries.map((entry, idx) => {
    const link = new docx.InternalHyperlink({
      anchor: entry.bookmark,
      children: [new docx.TextRun({ text: entry.text })],
    });
    const children: DocxModule.ParagraphChild[] = [];
    if (idx === 0) children.push(fldBeginRun as unknown as DocxModule.ParagraphChild);
    children.push(link);
    if (idx === entries.length - 1) children.push(fldEndRun as unknown as DocxModule.ParagraphChild);
    return new docx.Paragraph({
      style: "TOC" + entry.level,
      children,
    });
  });

  const sdtPr = new docx.BuilderElement({
    name: "w:sdtPr",
    children: [
      new docx.BuilderElement({ name: "w:alias", attributes: { val: { key: "w:val", value: title } } }),
      new docx.BuilderElement({
        name: "w:docPartObj",
        children: [
          new docx.BuilderElement({ name: "w:docPartGallery", attributes: { val: { key: "w:val", value: "Table of Contents" } } }),
          new docx.BuilderElement({ name: "w:docPartUnique" }),
        ],
      }),
    ],
  });

  const sdtContent = new docx.BuilderElement({
    name: "w:sdtContent",
    children: entryParagraphs,
  });

  return new docx.BuilderElement({
    name: "w:sdt",
    children: [sdtPr, sdtContent],
  }) as unknown as DocxModule.FileChild;
}

export function buildTocElements(
  ctx: BuildContext,
  doc: StillDocument,
  pageBreakBefore: boolean,
): { readonly elements: DocxModule.FileChild[]; readonly wantsBreakAfter: boolean } {
  const { contents } = ctx.theme;
  if (contents.enabled === false) return { elements: [], wantsBreakAfter: false };
  const entries = collectTocHeadings(doc.blocks, contents.maxLevel, ctx);
  const threshold = contents.enabled === "auto" ? Math.max(1, contents.minHeadings ?? 5) : 1;
  if (entries.length < threshold) return { elements: [], wantsBreakAfter: false };

  const title = sanitizeXmlText(contents.title ?? ctx.locale.tocTitle);
  const out: DocxModule.FileChild[] = [
    new ctx.docx.Paragraph({
      style: "TOCHeading",
      ...(pageBreakBefore ? { pageBreakBefore: true } : {}),
      children: [new ctx.docx.TextRun({ text: title })],
    }),
    buildCleanTocSdt(ctx.docx, title, contents.maxLevel, entries),
  ];
  return { elements: out, wantsBreakAfter: contents.pageBreakAfter };
}
