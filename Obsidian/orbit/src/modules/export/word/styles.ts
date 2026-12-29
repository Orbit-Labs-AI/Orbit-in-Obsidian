import type { StillTheme } from "../../../shared/still-theme.ts";
import { eastAsianFonts } from "./fonts.ts";
import { escapeXml, normalizeHex, ptToHalfPt, ptToTwip } from "./sanitize.ts";
import { bold, border, shade, styleXml, value, type WordStyle } from "./style-xml.ts";
import { tableStyles } from "./table-styles.ts";
import { isCjkLanguage, textArea } from "./themes.ts";

const keepNext = "<w:keepNext/>";
const keepLines = "<w:keepLines/>";
const left = value("jc", "left");
const center = value("jc", "center");
const right = value("jc", "right");
const noIndent = '<w:ind w:firstLine="0" w:firstLineChars="0"/>';
const inset = '<w:ind w:left="240" w:firstLine="0" w:firstLineChars="0"/>';
const lining = '<w14:numForm w14:val="lining"/>';
const tabular = '<w14:numSpacing w14:val="tabular"/>';

function font(latin: string, eastAsia: string): string {
  const l = escapeXml(latin);
  const e = escapeXml(eastAsia);
  return `<w:rFonts w:ascii="${l}" w:hAnsi="${l}" w:eastAsia="${e}" w:cs="${l}"/>`;
}

function size(halfPoints: number) {
  return value("sz", halfPoints) + value("szCs", halfPoints);
}

function spacing(before: number, after: number, line: number, rule: "auto" | "exact" = "auto") {
  return `<w:spacing w:before="${before}" w:after="${after}" w:line="${line}" w:lineRule="${rule}"/>`;
}

function edge(side: string, weight: number, space: number, color: string) {
  return `<w:pBdr>${border(side, weight, color, space)}</w:pBdr>`;
}

export function buildStylesXml(
  theme: StillTheme,
  languageOverride?: string,
  east = eastAsianFonts(theme.fonts),
): string {
  const effectiveLang = (languageOverride ?? theme.language).trim() || "en-US";
  const cjk = isCjkLanguage(effectiveLang);
  const bodyLang = cjk ? "en-US" : effectiveLang;
  const eastAsiaLang = cjk ? effectiveLang : "zh-CN";

  const latinBody = theme.fonts.latin.primary;
  const eastBody = east.body.primary;
  const latinHead = (theme.fonts.headingLatin ?? theme.fonts.latin).primary;
  const eastHead = east.heading.primary;
  const isOldStyleFont = (name: string) => /georgia|hoefler|palatino|constantia/i.test(name);
  const tableEast = east.table.primary;
  const tableHeaderLatin =
    theme.fonts.tableLatin?.primary ?? (isOldStyleFont(latinHead) ? "Times New Roman" : latinHead);
  const tableLatin = theme.fonts.tableLatin?.primary ?? (isOldStyleFont(latinBody) ? tableHeaderLatin : latinBody);
  const bodyFont = font(latinBody, eastBody);
  const headingFont = font(latinHead, eastHead);
  const codeFont = font(theme.fonts.mono.primary, eastHead);
  const quoteEast = cjk ? east.quote.primary : eastBody;
  const tableExactLine = Math.max(220, Math.round(theme.sizes.tablePt * 20 * 1.42));
  const coverTitleLine = Math.max(360, Math.round(theme.sizes.coverTitlePt * 20 * 1.24));

  const textCol = normalizeHex(theme.colors.text, "1F2328");
  const mutedCol = normalizeHex(theme.colors.muted, "59636E");
  const headingCol = normalizeHex(theme.colors.heading, "102A43");
  const accentCol = normalizeHex(theme.colors.accent, "1D4ED8");
  const linkCol = normalizeHex(theme.colors.link, "1D4ED8");
  const borderCol = normalizeHex(theme.colors.border, "CBD5E1");
  const subtleBg = normalizeHex(theme.colors.subtleBg, "F8FAFC");
  const codeBg = normalizeHex(theme.colors.codeBg, "F4F6F8");
  const codeText = normalizeHex(theme.colors.codeText, "1F2328");
  const tableHeaderBg = normalizeHex(theme.colors.tableHeaderBg, "F1F5F9");
  const tableStripeBg = normalizeHex(theme.colors.tableStripeBg, "F8FAFC");

  const lineVal = Math.round(theme.spacing.lineHeight * 240);
  const listLineVal = Math.round(theme.spacing.lineHeight * 212);
  const pBefore = ptToTwip(theme.spacing.paragraphBeforePt);
  const pAfter = ptToTwip(theme.spacing.paragraphAfterPt);
  const bodyHalfPt = ptToHalfPt(theme.sizes.bodyPt);

  const firstLineChars = Math.max(0, Math.round(theme.spacing.firstLineIndentChars * 100));
  const firstLineTwip = Math.max(0, Math.round(theme.spacing.firstLineIndentChars * theme.sizes.bodyPt * 20));
  const normalInd = firstLineChars > 0
    ? `<w:ind w:firstLine="${firstLineTwip}" w:firstLineChars="${firstLineChars}"/>`
    : "";

  const cjkRulesXml = theme.spacing.cjkPunctuationRules
    ? "<w:kinsoku/><w:overflowPunct/><w:topLinePunct/>"
    : "";
  const cjkSpaceXml = theme.spacing.cjkAutoSpace
    ? "<w:autoSpaceDE/><w:autoSpaceDN/>"
    : "";
  const jcXml = theme.spacing.justify ? value("jc", "both") : left;

  const headingSizes = [
    theme.sizes.h1Pt,
    theme.sizes.h2Pt,
    theme.sizes.h3Pt,
    theme.sizes.h4Pt,
    theme.sizes.h5Pt,
    theme.sizes.h6Pt,
  ] as const;
  const headings: WordStyle[] = headingSizes.map((pt, index) => {
    const level = index + 1;
    const before = ptToTwip(theme.spacing.headingBeforePt[index] ?? 12);
    const after = ptToTwip(theme.spacing.headingAfterPt[index] ?? 4);
    return {
      id: "Heading" + level, name: "heading " + level, priority: 8 + level, base: "Normal", next: "Normal", quick: true,
      paragraph: [
        keepNext, keepLines, level === 1 ? edge("bottom", 6, 4, borderCol) : "",
        spacing(before, after, 288), noIndent, left, value("outlineLvl", index),
      ],
      run: [headingFont, bold, value("color", level === 3 ? accentCol : headingCol), size(ptToHalfPt(pt))],
    };
  });
  const tab = textArea(theme).width;
  const contents: WordStyle[] = headingSizes.map((_, index) => {
    const first = index === 0;
    const pt = first ? theme.sizes.bodyPt : Math.max(8.5, theme.sizes.bodyPt - 0.5);
    return {
      id: "TOC" + (index + 1), name: "toc " + (index + 1), priority: 39 + index, base: "Normal",
      paragraph: [
        `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${tab}"/></w:tabs>`,
        spacing(first ? 80 : 28, 40, 288),
        `<w:ind w:left="${index * 280}" w:firstLine="0" w:firstLineChars="0"/>`, left,
      ],
      run: [bodyFont, first ? bold : "", value("color", first ? headingCol : textCol), size(ptToHalfPt(pt))],
    };
  });

  const bodyRun = [
    bodyFont, value("color", textCol), size(bodyHalfPt),
    `<w:lang w:val="${escapeXml(bodyLang)}" w:eastAsia="${escapeXml(eastAsiaLang)}"/>`, lining,
  ];
  const bodyParagraph = ["<w:widowControl/>", cjkRulesXml, cjkSpaceXml, spacing(pBefore, pAfter, lineVal)];
  const quoteItalic = cjk ? "" : "<w:i/><w:iCs/>";
  const tableHalfPt = ptToHalfPt(theme.sizes.tablePt);
  const captionHalfPt = ptToHalfPt(theme.sizes.captionPt);
  const styles: WordStyle[] = [
    {
      id: "Normal", name: "Normal", priority: 0, default: true, quick: true,
      paragraph: [...bodyParagraph, normalInd, jcXml], run: bodyRun,
    },
    {
      id: "DefaultParagraphFont", name: "Default Paragraph Font", priority: 1,
      type: "character", default: true, hidden: true, unhide: true,
    },
    ...tableStyles({
      text: textCol, border: borderCol, accent: accentCol, header: tableHeaderBg,
      stripe: tableStripeBg, subtle: subtleBg, code: codeBg,
    }),
    {
      id: "BodyNoIndent", name: "Body No Indent", priority: 2, base: "Normal", quick: true,
      paragraph: [noIndent],
    },
    {
      id: "SpacerAfterTable", name: "Spacer After Block", priority: 99, hidden: true,
      paragraph: [spacing(0, 60, 80, "exact"), left],
      run: [size(4)],
    },
    ...headings,
    {
      id: "BlockTitle", name: "Block Title", priority: 16, quick: true,
      paragraph: [keepNext, keepLines, spacing(180, 60, 288), left],
      run: [headingFont, bold, value("color", headingCol), size(ptToHalfPt(theme.sizes.h4Pt))],
    },
    {
      id: "Quote", name: "Quote", priority: 29, quick: true,
      paragraph: [spacing(40, 60, Math.round(theme.spacing.lineHeight * 224)), noIndent, left],
      run: [font(latinBody, quoteEast), quoteItalic, value("color", mutedCol)],
    },
    {
      id: "QuoteAttribution", name: "Quote Attribution", priority: 29, base: "Quote",
      paragraph: [spacing(40, 20, 264), right],
      run: [value("color", mutedCol), size(captionHalfPt)],
    },
    {
      id: "CalloutTitle", name: "Callout Title", priority: 30,
      paragraph: [keepNext, keepLines, spacing(20, 60, 276), left],
      run: [headingFont, bold, size(bodyHalfPt)],
    },
    {
      id: "CalloutBody", name: "Callout Body", priority: 31,
      paragraph: [spacing(20, 60, Math.round(theme.spacing.lineHeight * 224)), left],
      run: [bodyFont, size(tableHalfPt)],
    },
    {
      id: "CodeTitle", name: "Code Title", priority: 32,
      paragraph: [keepNext, keepLines, spacing(40, 20, 240), left],
      run: [codeFont, bold, value("color", mutedCol), size(captionHalfPt)],
    },
    {
      id: "CodeBlock", name: "Code Block", priority: 33, quick: true,
      paragraph: ['<w:autoSpaceDE w:val="0"/>', '<w:autoSpaceDN w:val="0"/>', spacing(0, 0, 276), noIndent, left],
      run: [codeFont, value("color", codeText), size(ptToHalfPt(theme.sizes.codePt))],
    },
    {
      id: "Picture", name: "Picture", priority: 34,
      paragraph: [spacing(120, 120, 240), center],
    },
    {
      id: "PictureWithCaption", name: "Picture With Caption", priority: 34, base: "Picture",
      paragraph: [keepNext, spacing(120, 40, 240)],
    },
    {
      id: "Caption", name: "Caption", priority: 35, quick: true,
      paragraph: [spacing(60, 140, 264), center],
      run: [headingFont, value("color", mutedCol), size(captionHalfPt)],
    },
    {
      id: "QuietNote", name: "Quiet Note", priority: 36,
      paragraph: [spacing(40, 100, 264), left],
      run: [bodyFont, value("color", mutedCol), size(captionHalfPt)],
    },
    {
      id: "Rule", name: "Horizontal Rule", priority: 36,
      paragraph: [edge("bottom", 6, 1, borderCol), spacing(140, 140, 120, "exact"), left],
    },
    {
      id: "TableHeader", name: "Table Header", priority: 37,
      paragraph: [keepNext, spacing(20, 20, tableExactLine, "exact"), left, '<w:textAlignment w:val="baseline"/>'],
      run: [font(tableHeaderLatin, eastHead), bold, value("color", headingCol), size(tableHalfPt), lining, tabular],
    },
    {
      id: "TableCell", name: "Table Cell", priority: 38,
      paragraph: [spacing(20, 20, tableExactLine, "exact"), left, '<w:textAlignment w:val="baseline"/>'],
      run: [font(tableLatin, tableEast), value("color", textCol), size(tableHalfPt), lining, tabular],
    },
    {
      id: "ListParagraph", name: "List Paragraph", priority: 34, quick: true,
      paragraph: [spacing(0, 40, listLineVal), left],
    },
    {
      id: "ChecklistItem", name: "Checklist Item", priority: 34, base: "ListParagraph",
      paragraph: ['<w:ind w:left="360" w:hanging="240"/>'],
    },
    {
      id: "FootnoteText", name: "footnote text", priority: 99,
      paragraph: [spacing(0, 40, 252), left],
      run: [bodyFont, value("color", mutedCol), size(ptToHalfPt(theme.sizes.footnotePt))],
    },
    {
      id: "NumbersValue", name: "Numbers Value", priority: 45,
      paragraph: [keepNext, spacing(40, 20, 240), center],
      run: [headingFont, bold, value("color", accentCol), size(32)],
    },
    {
      id: "NumbersLabel", name: "Numbers Label", priority: 46,
      paragraph: [spacing(0, 20, 240), center],
      run: [headingFont, value("color", mutedCol), size(captionHalfPt)],
    },
    {
      id: "NumbersAside", name: "Numbers Aside", priority: 47,
      paragraph: [spacing(0, 40, 228), center],
      run: [bodyFont, value("color", mutedCol), size(16)],
    },
    {
      id: "StateBadge", name: "State Badge", priority: 48,
      paragraph: [edge("left", 18, 10, accentCol), shade(subtleBg), spacing(100, 120, 252), inset, left],
      run: [headingFont, size(captionHalfPt)],
    },
    {
      id: "Equation", name: "Equation", priority: 49,
      paragraph: [spacing(120, 120, 264), center],
    },
    {
      id: "EquationNumber", name: "Equation Number", priority: 50,
      paragraph: [spacing(120, 120, 264), right],
      run: [bodyFont, value("color", mutedCol), size(bodyHalfPt)],
    },
    {
      id: "CoverTitle", name: "Cover Title", priority: 51, quick: true,
      paragraph: [keepNext, spacing(1600, 200, coverTitleLine, "exact"), left],
      run: [headingFont, bold, value("color", headingCol), size(ptToHalfPt(theme.sizes.coverTitlePt))],
    },
    {
      id: "CoverSubtitle", name: "Cover Subtitle", priority: 52,
      paragraph: [keepNext, spacing(0, 360, 288), left],
      run: [headingFont, value("color", accentCol), size(ptToHalfPt(theme.sizes.coverSubtitlePt))],
    },
    {
      id: "CoverMeta", name: "Cover Meta", priority: 53,
      paragraph: [spacing(60, 60, 276), left],
      run: [bodyFont, value("color", mutedCol), size(bodyHalfPt)],
    },
    {
      id: "CoverSummary", name: "Cover Summary", priority: 54,
      paragraph: [edge("left", 18, 12, accentCol), spacing(360, 240, lineVal), inset],
      run: [bodyFont, value("color", textCol)],
    },
    {
      id: "TOCHeading", name: "TOC Heading", priority: 39, quick: true,
      paragraph: [keepNext, keepLines, edge("bottom", 6, 4, borderCol), spacing(120, 160, 288), left],
      run: [headingFont, bold, value("color", headingCol), size(ptToHalfPt(theme.sizes.h2Pt))],
    },
    ...contents,
    {
      id: "Header", name: "header", priority: 99,
      paragraph: [edge("bottom", 4, 4, borderCol), spacing(0, 0, 240), right],
      run: [headingFont, value("color", mutedCol), size(ptToHalfPt(theme.sizes.headerFooterPt))],
    },
    {
      id: "Footer", name: "footer", priority: 99,
      paragraph: [edge("top", 4, 4, borderCol), spacing(0, 0, 240), center],
      run: [headingFont, value("color", mutedCol), size(ptToHalfPt(theme.sizes.headerFooterPt))],
    },
    {
      id: "InlineCode", name: "Inline Code", priority: 60, type: "character",
      run: [codeFont, value("color", codeText), size(ptToHalfPt(theme.sizes.codePt)), shade(codeBg)],
    },
    {
      id: "Hyperlink", name: "Hyperlink", priority: 99, type: "character",
      run: [value("color", linkCol), '<w:u w:val="single"/>'],
    },
    {
      id: "FootnoteReference", name: "footnote reference", priority: 99, type: "character",
      run: [value("color", accentCol), '<w:vertAlign w:val="superscript"/>'],
    },
  ];

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles mc:Ignorable="w14 w15"
  xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"
  xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml">
<w:docDefaults>
  <w:rPrDefault><w:rPr>${bodyRun.join("")}</w:rPr></w:rPrDefault>
  <w:pPrDefault><w:pPr>${bodyParagraph.join("")}${jcXml}</w:pPr></w:pPrDefault>
</w:docDefaults>
${styles.map(styleXml).join("\n")}
</w:styles>`;
}
