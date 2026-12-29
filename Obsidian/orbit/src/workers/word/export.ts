import { PRODUCT_NAME } from "../../kernel/brand.ts";
import {
  AlignmentType,
  Bookmark,
  BorderStyle,
  BuilderElement,
  Document,
  ExternalHyperlink,
  Footer,
  FootnoteReferenceRun,
  Header,
  ImageRun,
  InternalHyperlink,
  LevelFormat,
  LevelSuffix,
  LineRuleType,
  Packer,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlign,
  VerticalMergeType,
  WidthType,
} from "docx";
import type * as DocxModule from "docx";
import { latexToMath, Math as DocxMath, MathParagraph } from "docx/math";
import type { StillTheme } from "../../shared/still-theme.ts";
import { stillTextToPlain, type Still, type StillDocument } from "../../shared/still.ts";
import { buildBlock } from "./blocks.ts";
import type { BuildContext, DocxApi, DocxMathApi, WordExportOptions, WordExportResult } from "./context.ts";
import { buildFontTableXml, eastAsianFonts } from "./fonts.ts";
import { buildFrontMatter } from "./front-matter.ts";
import { collapseSingleLine } from "./heading.ts";
import { createNumberingConfig } from "./numbering.ts";
import { preIndexBookmarks } from "./bookmarks.ts";
import { mmToTwip, sanitizeXmlText } from "./sanitize.ts";
import { buildStylesXml } from "./styles.ts";
import { buildTable, needsLandscape } from "./tables.ts";
import { isCjkLanguage, paperDimensionsMm, resolveLocale, textArea, themeForLanguage } from "./themes.ts";

function makeHeadersFooters(
  ctx: BuildContext,
  doc: StillDocument,
  differentFirst: boolean,
): { headers?: DocxModule.ISectionOptions["headers"]; footers?: DocxModule.ISectionOptions["footers"] } {
  const { headerFooter } = ctx.theme;
  const result: { headers?: DocxModule.ISectionOptions["headers"]; footers?: DocxModule.ISectionOptions["footers"] } = {};

  if (headerFooter.showHeader) {
    const title = collapseSingleLine(headerFooter.headerText ?? doc.meta.title ?? "");
    const defaultHeader = new ctx.docx.Header({
      children: [
        new ctx.docx.Paragraph({
          style: "Header",
          children: title ? [new ctx.docx.TextRun({ text: title })] : [],
        }),
      ],
    });
    const emptyHeader = new ctx.docx.Header({
      children: [new ctx.docx.Paragraph({ style: "BodyNoIndent", children: [] })],
    });
    result.headers = differentFirst ? { default: defaultHeader, first: emptyHeader } : { default: defaultHeader };
  }

  if (headerFooter.showFooter) {
    const footerRuns: DocxModule.ParagraphChild[] = [];
    if (headerFooter.showPageNumber) {
      footerRuns.push(
        new ctx.docx.TextRun({ text: ctx.locale.pagePrefix }),
        new ctx.docx.TextRun({ children: [ctx.docx.PageNumber.CURRENT] }),
      );
      if (ctx.locale.pageSuffix) {
        footerRuns.push(new ctx.docx.TextRun({ text: ctx.locale.pageSuffix }));
      }
      if (headerFooter.showTotalPages) {
        footerRuns.push(
          new ctx.docx.TextRun({ text: ctx.locale.totalPagesPrefix }),
          new ctx.docx.TextRun({ children: [ctx.docx.PageNumber.TOTAL_PAGES] }),
        );
        if (ctx.locale.totalPagesSuffix) {
          footerRuns.push(new ctx.docx.TextRun({ text: ctx.locale.totalPagesSuffix }));
        }
      }
    }
    const defaultFooter = new ctx.docx.Footer({
      children: [new ctx.docx.Paragraph({ style: "Footer", children: footerRuns })],
    });
    const emptyFooter = new ctx.docx.Footer({
      children: [new ctx.docx.Paragraph({ style: "BodyNoIndent", children: [] })],
    });
    result.footers = differentFirst ? { default: defaultFooter, first: emptyFooter } : { default: defaultFooter };
  }

  return result;
}

function makeSectionProperties(
  docx: DocxApi,
  theme: StillTheme,
  orientation: "portrait" | "landscape",
  differentFirst: boolean,
): DocxModule.ISectionPropertiesOptions {
  const portraitDims = paperDimensionsMm(theme.paper.size, "portrait");
  return {
    titlePage: differentFirst,
    page: {
      size: {
        width: mmToTwip(portraitDims.widthMm),
        height: mmToTwip(portraitDims.heightMm),
        orientation:
          orientation === "landscape"
            ? docx.PageOrientation.LANDSCAPE
            : docx.PageOrientation.PORTRAIT,
      },
      margin: {
        top: mmToTwip(theme.paper.marginsMm.top),
        bottom: mmToTwip(theme.paper.marginsMm.bottom),
        left: mmToTwip(theme.paper.marginsMm.left),
        right: mmToTwip(theme.paper.marginsMm.right),
        header: mmToTwip(12.5),
        footer: mmToTwip(12.5),
      },
    },
  };
}

export function exportWord(doc: StillDocument, options?: WordExportOptions): Promise<WordExportResult> {
  return buildWord(doc, options, buildFrontMatter);
}

export async function buildWord(
  doc: StillDocument,
  options: WordExportOptions | undefined,
  frontMatter: typeof buildFrontMatter,
): Promise<WordExportResult> {
  const startedAt = performance.now();
  const docx: DocxApi = {
    AlignmentType,
    Bookmark,
    BorderStyle,
    BuilderElement,
    Document,
    ExternalHyperlink,
    Footer,
    FootnoteReferenceRun,
    Header,
    ImageRun,
    InternalHyperlink,
    LevelFormat,
    LevelSuffix,
    LineRuleType,
    Packer,
    PageNumber,
    PageOrientation,
    Paragraph,
    ShadingType,
    Table,
    TableCell,
    TableLayoutType,
    TableRow,
    TextRun,
    UnderlineType,
    VerticalAlign,
    VerticalMergeType,
    WidthType,
  };
  const math: DocxMathApi = { Math: DocxMath, MathParagraph, latexToMath };
  const theme = options?.theme ?? themeForLanguage(doc.meta.language);
  const effectiveLanguage = (doc.meta.language ?? theme.language).trim() || "en-US";
  const cjk = isCjkLanguage(effectiveLanguage);
  const locale = resolveLocale(effectiveLanguage);

  const ctx: BuildContext = {
    docx,
    math,
    theme,
    effectiveLanguage,
    cjk,
    locale,
    warnings: [],
    bookmarkById: new Map(),
    blockBookmarks: new Map(),
    itemBookmarks: new Map(),
    footnoteIdMap: new Map(),
    orderedStartConfigs: new Map(),
    listInstance: 0,
    inFootnote: false,
    quoteDepth: 0,
    nextTable: undefined,
    stats: {
      blocks: 0,
      headings: 0,
      tables: 0,
      formulas: 0,
      formulaFallbacks: 0,
      pictures: 0,
      footnotes: 0,
    },
  };

  if (locale.unsupportedLanguage) {
    ctx.warnings.push({
      code: "unsupported-language-labels",
      message: "Generated document labels (contents, footer, callouts) fall back to English for language " + locale.unsupportedLanguage,
      detail: locale.unsupportedLanguage,
    });
  }

  preIndexBookmarks(doc.blocks, ctx);

  const uniqueFootnotes: { num: number; blocks: readonly Still[] }[] = [];
  if (doc.footnotes) {
    let nextFn = 1;
    for (const fn of doc.footnotes) {
      if (ctx.footnoteIdMap.has(fn.id)) {
        ctx.warnings.push({
          code: "duplicate-footnote",
          message: "Duplicate footnote id ignored; first definition kept",
          detail: fn.id,
        });
        continue;
      }
      ctx.footnoteIdMap.set(fn.id, nextFn);
      uniqueFootnotes.push({ num: nextFn, blocks: fn.blocks });
      nextFn++;
    }
  }

  const { width: portraitWidth, height: portraitHeight } = textArea(theme, "portrait");
  const { width: landscapeWidth, height: landscapeHeight } = textArea(theme, "landscape");
  const allowLandscapeWide = theme.paper.orientation === "portrait";

  type SectionChunk = {
    orientation: "portrait" | "landscape";
    children: DocxModule.FileChild[];
  };

  const sections: SectionChunk[] = [{ orientation: theme.paper.orientation, children: [] }];
  const pushToCurrent = (items: DocxModule.FileChild[]) => {
    sections[sections.length - 1]!.children.push(...items);
  };

  const initialWidth = allowLandscapeWide ? portraitWidth : landscapeWidth;
  const initialHeight = allowLandscapeWide ? portraitHeight : landscapeHeight;
  const heading = frontMatter(ctx, doc, initialWidth);
  pushToCurrent(heading.elements);
  let pendingPageBreak = heading.wantsBreakAfter;

  const isWideTable = (b: Still | undefined): b is Extract<Still, { is: "table" }> =>
    Boolean(allowLandscapeWide && b && b.is === "table" && needsLandscape(ctx, b, portraitWidth));

  const isShortLeadIn = (b: Still | undefined): boolean => {
    if (!b) return false;
    if (b.is === "paragraph" && !b.quiet) return stillTextToPlain(b.content).length <= 240;
    return false;
  };

  for (let i = 0; i < doc.blocks.length; i++) {
    const block = doc.blocks[i]!;
    let wideIdx = -1;
    if (isWideTable(block)) {
      wideIdx = i;
    } else if (block.is === "heading" && isWideTable(doc.blocks[i + 1])) {
      wideIdx = i + 1;
    } else if (block.is === "heading" && isShortLeadIn(doc.blocks[i + 1]) && isWideTable(doc.blocks[i + 2])) {
      wideIdx = i + 2;
    }

    if (wideIdx >= i) {
      pendingPageBreak = false;
      const landscapeChildren: DocxModule.FileChild[] = [];
      for (let j = i; j < wideIdx; j++) {
        landscapeChildren.push(...buildBlock(ctx, doc.blocks[j]!, landscapeWidth, landscapeHeight, "Normal"));
      }
      const wideBlock = doc.blocks[wideIdx] as Extract<Still, { is: "table" }>;
      ctx.stats.blocks++;
      landscapeChildren.push(...buildTable(ctx, wideBlock, landscapeWidth, {
        kind: "landscape",
        bookmarkId: ctx.blockBookmarks.get(wideBlock),
      }));
      sections.push({ orientation: "landscape", children: landscapeChildren });
      sections.push({ orientation: "portrait", children: [] });
      i = wideIdx;
      continue;
    }

    const built = buildBlock(ctx, block, initialWidth, initialHeight, "Normal", pendingPageBreak);
    if (built.length > 0) pendingPageBreak = false;
    pushToCurrent(built);
  }

  const nonEmptySections = sections.filter((s) => s.children.length > 0);
  if (nonEmptySections.length === 0) {
    nonEmptySections.push({
      orientation: theme.paper.orientation,
      children: [new docx.Paragraph({ style: "Normal", children: [] })],
    });
  }

  const footnotesRecord: Record<number, { children: (DocxModule.Paragraph | DocxModule.Table)[] }> = {};
  ctx.inFootnote = true;
  for (const fn of uniqueFootnotes) {
    const fnChildren: (DocxModule.Paragraph | DocxModule.Table)[] = [];
    for (const blk of fn.blocks) {
      const built = buildBlock(ctx, blk, portraitWidth, portraitHeight, "FootnoteText");
      for (const item of built) {
        if (item instanceof docx.Paragraph || item instanceof docx.Table) {
          fnChildren.push(item);
        }
      }
    }
    const last = fnChildren[fnChildren.length - 1];
    if (!last || !(last instanceof docx.Paragraph)) {
      fnChildren.push(new docx.Paragraph({ style: "FootnoteText", children: [] }));
    }
    footnotesRecord[fn.num] = { children: fnChildren };
    ctx.stats.footnotes++;
  }
  ctx.inFootnote = false;

  const firstDifferent = Boolean(
    theme.headerFooter.differentFirstPage && (theme.cover.enabled || Boolean(doc.meta.title)),
  );
  const docxSections: DocxModule.ISectionOptions[] = nonEmptySections.map((sec, idx) => {
    const diffFirst = idx === 0 && firstDifferent;
    const hf = makeHeadersFooters(ctx, doc, diffFirst);
    return {
      properties: makeSectionProperties(docx, theme, sec.orientation, diffFirst),
      ...(hf.headers ? { headers: hf.headers } : {}),
      ...(hf.footers ? { footers: hf.footers } : {}),
      children: sec.children,
    };
  });

  const east = eastAsianFonts(theme.fonts, options?.availableFonts);
  const externalStyles = buildStylesXml(theme, effectiveLanguage, east);
  const fontTableXml = buildFontTableXml(theme, east);

  const wordDoc = new docx.Document({
    ...(doc.meta.title ? { title: collapseSingleLine(doc.meta.title) } : {}),
    creator: doc.meta.author ? sanitizeXmlText(doc.meta.author) : PRODUCT_NAME,
    ...(doc.meta.subject ? { subject: sanitizeXmlText(doc.meta.subject) } : {}),
    ...(doc.meta.summary ? { description: sanitizeXmlText(doc.meta.summary) } : {}),
    ...(doc.meta.keywords ? { keywords: sanitizeXmlText(doc.meta.keywords.join(", ")) } : {}),
    lastModifiedBy: doc.meta.author ? sanitizeXmlText(doc.meta.author) : PRODUCT_NAME,
    compatibility: { doNotExpandShiftReturn: true },
    externalStyles,
    numbering: createNumberingConfig(ctx, east.body.primary),
    ...(Object.keys(footnotesRecord).length > 0 ? { footnotes: footnotesRecord } : {}),
    sections: docxSections,
  });

  const arrayBuffer = await docx.Packer.toArrayBuffer(wordDoc, false, [
    { path: "word/fontTable.xml", data: fontTableXml },
  ]);

  return {
    bytes: new Uint8Array(arrayBuffer),
    warnings: ctx.warnings,
    stats: {
      ...ctx.stats,
      durationMs: Number((performance.now() - startedAt).toFixed(2)),
    },
  };
}
