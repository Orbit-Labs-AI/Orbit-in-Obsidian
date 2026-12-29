import type * as DocxModule from "docx";
import type { StillDocument } from "../../shared/still.ts";
import type { BuildContext, DocxApi } from "./context.ts";
import { visualWidth } from "./measure.ts";
import { sanitizeXmlText } from "./sanitize.ts";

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

export type FrontMatter = { readonly elements: DocxModule.FileChild[]; readonly wantsBreakAfter: boolean };

export function buildTitles(ctx: BuildContext, { meta }: StillDocument, availableWidthTwip: number): DocxModule.FileChild[] {
  const out: DocxModule.FileChild[] = [];
  const centered = !ctx.theme.cover.enabled;
  const title = (style: string, lines: readonly string[], before: number) => {
    out.push(new ctx.docx.Paragraph({
      style,
      ...(centered && { alignment: ctx.docx.AlignmentType.CENTER, spacing: { before, after: 100 } }),
      children: makeMultilineRuns(ctx.docx, lines),
    }));
  };
  if (meta.title) {
    title("CoverTitle", balanceTitleLines(meta.title, availableWidthTwip, ctx.theme.sizes.coverTitlePt, ctx.effectiveLanguage), 120);
  }
  if (meta.subtitle) {
    title("CoverSubtitle", sanitizeXmlText(meta.subtitle).replace(/\r\n?/g, "\n").split("\n").map(s => s.trim()).filter(Boolean), 0);
  }
  return out;
}

export function buildNoteHeading(ctx: BuildContext, doc: StillDocument, availableWidthTwip: number): FrontMatter {
  const { meta } = doc;
  if (!meta.title) return { elements: [], wantsBreakAfter: false };
  const out = buildTitles(ctx, doc, availableWidthTwip);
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
  return { elements: out, wantsBreakAfter: false };
}
