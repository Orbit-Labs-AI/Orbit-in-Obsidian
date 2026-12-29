import type * as DocxModule from "docx";
import { stillTextToPlain, type Still, type StillDocument } from "../../shared/still.ts";
import type { BuildContext, DocxApi } from "./context.ts";
import { buildNoteHeading, buildTitles, type FrontMatter } from "./heading.ts";
import { normalizeHex, sanitizeXmlText } from "./sanitize.ts";

export function buildFrontMatter(ctx: BuildContext, doc: StillDocument, width: number): FrontMatter {
  const heading = ctx.theme.cover.enabled ? buildCoverElements(ctx, doc, width) : buildNoteHeading(ctx, doc, width);
  const toc = buildTocElements(ctx, doc, heading.wantsBreakAfter);
  if (!toc.elements.length) return heading;
  return { elements: heading.elements.concat(toc.elements), wantsBreakAfter: toc.wantsBreakAfter };
}

function buildCoverElements(ctx: BuildContext, doc: StillDocument, availableWidthTwip: number): FrontMatter {
  const { meta } = doc;
  const { cover } = ctx.theme;
  const hasMeta = Boolean(meta.title || meta.subtitle || meta.author || meta.date || meta.summary);
  if (!hasMeta) return { elements: [], wantsBreakAfter: false };

  const accentCol = normalizeHex(ctx.theme.colors.accent, "1D4ED8");
  const borderCol = normalizeHex(ctx.theme.colors.border, "CBD5E1");
  const out: DocxModule.FileChild[] = [];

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
  out.push(...buildTitles(ctx, doc, availableWidthTwip));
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

function buildTocElements(ctx: BuildContext, doc: StillDocument, pageBreakBefore: boolean): FrontMatter {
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
