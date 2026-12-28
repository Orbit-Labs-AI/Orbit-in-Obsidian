import type { StillTheme } from "../../../shared/still-theme.ts";
import { isCjkLanguage, paperDimensionsMm } from "./themes.ts";
import { escapeXml, mmToTwip, normalizeHex, ptToHalfPt, ptToTwip } from "./sanitize.ts";

function fontAttrs(latin: string, eastAsia: string): string {
  const l = escapeXml(latin);
  const e = escapeXml(eastAsia);
  return `w:ascii="${l}" w:hAnsi="${l}" w:eastAsia="${e}" w:cs="${l}"`;
}

export function textWidthTwip(theme: StillTheme, orientationOverride?: "portrait" | "landscape"): number {
  const orient = orientationOverride ?? theme.paper.orientation;
  const dims = paperDimensionsMm(theme.paper.size, orient);
  const contentMm = dims.widthMm - theme.paper.marginsMm.left - theme.paper.marginsMm.right;
  return Math.max(2880, mmToTwip(contentMm));
}

export function textHeightTwip(theme: StillTheme, orientationOverride?: "portrait" | "landscape"): number {
  const orient = orientationOverride ?? theme.paper.orientation;
  const dims = paperDimensionsMm(theme.paper.size, orient);
  const contentMm = dims.heightMm - theme.paper.marginsMm.top - theme.paper.marginsMm.bottom;
  return Math.max(2880, mmToTwip(contentMm));
}

export function buildStylesXml(theme: StillTheme, languageOverride?: string): string {
  const effectiveLang = (languageOverride ?? theme.language).trim() || "en-US";
  const cjk = isCjkLanguage(effectiveLang);
  const bodyLang = cjk ? "en-US" : effectiveLang;
  const eastAsiaLang = cjk ? effectiveLang : "zh-CN";

  const latinBody = theme.fonts.latin.primary;
  const eastBody = theme.fonts.eastAsia.primary;
  const latinHead = (theme.fonts.headingLatin ?? theme.fonts.latin).primary;
  const eastHead = (theme.fonts.headingEastAsia ?? theme.fonts.eastAsia).primary;
  const isOldStyleFont = (name: string) => /georgia|hoefler|palatino|constantia/i.test(name);
  const tableLatin =
    theme.fonts.tableLatin?.primary ??
    (isOldStyleFont(latinBody) ? (isOldStyleFont(latinHead) ? "Times New Roman" : latinHead) : latinBody);
  const tableEast = theme.fonts.tableEastAsia?.primary ?? eastBody;
  const tableHeaderLatin =
    theme.fonts.tableLatin?.primary ?? (isOldStyleFont(latinHead) ? "Times New Roman" : latinHead);
  const monoFont = theme.fonts.mono.primary;
  const quoteEast = cjk ? "Kaiti SC" : eastBody;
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
  const jcXml = theme.spacing.justify ? '<w:jc w:val="both"/>' : '<w:jc w:val="left"/>';

  const headingSizes = [
    theme.sizes.h1Pt,
    theme.sizes.h2Pt,
    theme.sizes.h3Pt,
    theme.sizes.h4Pt,
    theme.sizes.h5Pt,
    theme.sizes.h6Pt,
  ] as const;

  const headingStyles = headingSizes
    .map((pt, idx) => {
      const level = idx + 1;
      const before = ptToTwip(theme.spacing.headingBeforePt[idx] ?? 12);
      const after = ptToTwip(theme.spacing.headingAfterPt[idx] ?? 4);
      const sz = ptToHalfPt(pt);
      const border = level === 1
        ? `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="${borderCol}"/></w:pBdr>`
        : "";
      const color = level <= 2 ? headingCol : level === 3 ? accentCol : headingCol;
      return `<w:style w:type="paragraph" w:styleId="Heading${level}">
  <w:name w:val="heading ${level}"/>
  <w:basedOn w:val="Normal"/>
  <w:next w:val="Normal"/>
  <w:uiPriority w:val="${8 + level}"/>
  <w:qFormat/>
  <w:pPr>
    <w:keepNext/>
    <w:keepLines/>
    ${border}
    <w:spacing w:before="${before}" w:after="${after}" w:line="288" w:lineRule="auto"/>
    <w:ind w:firstLine="0" w:firstLineChars="0"/>
    <w:jc w:val="left"/>
    <w:outlineLvl w:val="${idx}"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinHead, eastHead)}/>
    <w:b/>
    <w:bCs/>
    <w:color w:val="${color}"/>
    <w:sz w:val="${sz}"/>
    <w:szCs w:val="${sz}"/>
  </w:rPr>
</w:style>`;
    })
    .join("\n");

  const tocRightTab = textWidthTwip(theme);
  const tocStyles = [1, 2, 3, 4, 5, 6]
    .map((lvl) => {
      const left = (lvl - 1) * 280;
      const bold = lvl === 1 ? "<w:b/><w:bCs/>" : "";
      const before = lvl === 1 ? 80 : 28;
      const sz = ptToHalfPt(lvl === 1 ? theme.sizes.bodyPt : Math.max(8.5, theme.sizes.bodyPt - 0.5));
      return `<w:style w:type="paragraph" w:styleId="TOC${lvl}">
  <w:name w:val="toc ${lvl}"/>
  <w:basedOn w:val="Normal"/>
  <w:uiPriority w:val="${38 + lvl}"/>
  <w:pPr>
    <w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${tocRightTab}"/></w:tabs>
    <w:spacing w:before="${before}" w:after="40" w:line="288" w:lineRule="auto"/>
    <w:ind w:left="${left}" w:firstLine="0" w:firstLineChars="0"/>
    <w:jc w:val="left"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinBody, eastBody)}/>
    ${bold}
    <w:color w:val="${lvl === 1 ? headingCol : textCol}"/>
    <w:sz w:val="${sz}"/>
    <w:szCs w:val="${sz}"/>
  </w:rPr>
</w:style>`;
    })
    .join("\n");

  const quoteItalic = cjk ? "" : "<w:i/><w:iCs/>";

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles mc:Ignorable="w14 w15" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml">
<w:docDefaults>
  <w:rPrDefault>
    <w:rPr>
      <w:rFonts ${fontAttrs(latinBody, eastBody)}/>
      <w:color w:val="${textCol}"/>
      <w:sz w:val="${bodyHalfPt}"/>
      <w:szCs w:val="${bodyHalfPt}"/>
      <w:lang w:val="${escapeXml(bodyLang)}" w:eastAsia="${escapeXml(eastAsiaLang)}"/>
      <w14:numForm w14:val="lining"/>
    </w:rPr>
  </w:rPrDefault>
  <w:pPrDefault>
    <w:pPr>
      <w:widowControl/>
      ${cjkRulesXml}
      ${cjkSpaceXml}
      <w:spacing w:before="${pBefore}" w:after="${pAfter}" w:line="${lineVal}" w:lineRule="auto"/>
      ${jcXml}
    </w:pPr>
  </w:pPrDefault>
</w:docDefaults>

<w:style w:type="paragraph" w:styleId="Normal" w:default="1">
  <w:name w:val="Normal"/>
  <w:uiPriority w:val="0"/>
  <w:qFormat/>
  <w:pPr>
    <w:widowControl/>
    ${cjkRulesXml}
    ${cjkSpaceXml}
    <w:spacing w:before="${pBefore}" w:after="${pAfter}" w:line="${lineVal}" w:lineRule="auto"/>
    ${normalInd}
    ${jcXml}
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinBody, eastBody)}/>
    <w:color w:val="${textCol}"/>
    <w:sz w:val="${bodyHalfPt}"/>
    <w:szCs w:val="${bodyHalfPt}"/>
    <w:lang w:val="${escapeXml(bodyLang)}" w:eastAsia="${escapeXml(eastAsiaLang)}"/>
    <w14:numForm w14:val="lining"/>
  </w:rPr>
</w:style>

<w:style w:type="character" w:styleId="DefaultParagraphFont" w:default="1">
  <w:name w:val="Default Paragraph Font"/>
  <w:uiPriority w:val="1"/>
  <w:semiHidden/>
  <w:unhideWhenUsed/>
</w:style>

<w:style w:type="table" w:styleId="TableNormal" w:default="1">
  <w:name w:val="Normal Table"/>
  <w:uiPriority w:val="99"/>
  <w:semiHidden/>
  <w:unhideWhenUsed/>
  <w:tblPr>
    <w:tblInd w:w="0" w:type="dxa"/>
    <w:tblCellMar>
      <w:top w:w="80" w:type="dxa"/>
      <w:left w:w="120" w:type="dxa"/>
      <w:bottom w:w="80" w:type="dxa"/>
      <w:right w:w="120" w:type="dxa"/>
    </w:tblCellMar>
  </w:tblPr>
</w:style>

<w:style w:type="table" w:styleId="OrbitTableThreeLine">
  <w:name w:val="Orbit Three-Line Table"/>
  <w:basedOn w:val="TableNormal"/>
  <w:uiPriority w:val="40"/>
  <w:tblPr>
    <w:tblBorders>
      <w:top w:val="single" w:sz="12" w:space="0" w:color="${textCol}"/>
      <w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:bottom w:val="single" w:sz="12" w:space="0" w:color="${textCol}"/>
      <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>
    </w:tblBorders>
    <w:tblCellMar>
      <w:top w:w="90" w:type="dxa"/>
      <w:left w:w="120" w:type="dxa"/>
      <w:bottom w:w="90" w:type="dxa"/>
      <w:right w:w="120" w:type="dxa"/>
    </w:tblCellMar>
  </w:tblPr>
  <w:tblStylePr w:type="firstRow">
    <w:rPr>
      <w:b/>
      <w:bCs/>
    </w:rPr>
    <w:tcPr>
      <w:tcBorders>
        <w:top w:val="single" w:sz="12" w:space="0" w:color="${textCol}"/>
        <w:bottom w:val="single" w:sz="6" w:space="0" w:color="${textCol}"/>
      </w:tcBorders>
    </w:tcPr>
  </w:tblStylePr>
  <w:tblStylePr w:type="lastRow">
    <w:tcPr>
      <w:tcBorders>
        <w:bottom w:val="single" w:sz="12" w:space="0" w:color="${textCol}"/>
      </w:tcBorders>
    </w:tcPr>
  </w:tblStylePr>
</w:style>

<w:style w:type="table" w:styleId="OrbitTableGrid">
  <w:name w:val="Orbit Grid Table"/>
  <w:basedOn w:val="TableNormal"/>
  <w:uiPriority w:val="41"/>
  <w:tblPr>
    <w:tblStyleRowBandSize w:val="1"/>
    <w:tblBorders>
      <w:top w:val="single" w:sz="6" w:space="0" w:color="${borderCol}"/>
      <w:left w:val="single" w:sz="6" w:space="0" w:color="${borderCol}"/>
      <w:bottom w:val="single" w:sz="6" w:space="0" w:color="${borderCol}"/>
      <w:right w:val="single" w:sz="6" w:space="0" w:color="${borderCol}"/>
      <w:insideH w:val="single" w:sz="4" w:space="0" w:color="${borderCol}"/>
      <w:insideV w:val="single" w:sz="4" w:space="0" w:color="${borderCol}"/>
    </w:tblBorders>
    <w:tblCellMar>
      <w:top w:w="90" w:type="dxa"/>
      <w:left w:w="120" w:type="dxa"/>
      <w:bottom w:w="90" w:type="dxa"/>
      <w:right w:w="120" w:type="dxa"/>
    </w:tblCellMar>
  </w:tblPr>
  <w:tblStylePr w:type="firstRow">
    <w:rPr>
      <w:b/>
      <w:bCs/>
    </w:rPr>
    <w:tcPr>
      <w:shd w:val="clear" w:color="auto" w:fill="${tableHeaderBg}"/>
    </w:tcPr>
  </w:tblStylePr>
  <w:tblStylePr w:type="band2Horz">
    <w:tcPr>
      <w:shd w:val="clear" w:color="auto" w:fill="${tableStripeBg}"/>
    </w:tcPr>
  </w:tblStylePr>
</w:style>

<w:style w:type="table" w:styleId="OrbitTableMinimal">
  <w:name w:val="Orbit Minimal Table"/>
  <w:basedOn w:val="TableNormal"/>
  <w:uiPriority w:val="42"/>
  <w:tblPr>
    <w:tblBorders>
      <w:top w:val="single" w:sz="8" w:space="0" w:color="${borderCol}"/>
      <w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:bottom w:val="single" w:sz="8" w:space="0" w:color="${borderCol}"/>
      <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:insideH w:val="single" w:sz="4" w:space="0" w:color="${borderCol}"/>
      <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>
    </w:tblBorders>
    <w:tblCellMar>
      <w:top w:w="90" w:type="dxa"/>
      <w:left w:w="120" w:type="dxa"/>
      <w:bottom w:w="90" w:type="dxa"/>
      <w:right w:w="120" w:type="dxa"/>
    </w:tblCellMar>
  </w:tblPr>
  <w:tblStylePr w:type="firstRow">
    <w:rPr>
      <w:b/>
      <w:bCs/>
    </w:rPr>
  </w:tblStylePr>
</w:style>

<w:style w:type="table" w:styleId="OrbitCodeBox">
  <w:name w:val="Orbit Code Box"/>
  <w:basedOn w:val="TableNormal"/>
  <w:uiPriority w:val="43"/>
  <w:tblPr>
    <w:tblBorders>
      <w:top w:val="single" w:sz="4" w:space="0" w:color="${borderCol}"/>
      <w:left w:val="single" w:sz="12" w:space="0" w:color="${accentCol}"/>
      <w:bottom w:val="single" w:sz="4" w:space="0" w:color="${borderCol}"/>
      <w:right w:val="single" w:sz="4" w:space="0" w:color="${borderCol}"/>
      <w:insideH w:val="single" w:sz="4" w:space="0" w:color="${borderCol}"/>
      <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>
    </w:tblBorders>
    <w:shd w:val="clear" w:color="auto" w:fill="${codeBg}"/>
    <w:tblCellMar>
      <w:top w:w="100" w:type="dxa"/>
      <w:left w:w="160" w:type="dxa"/>
      <w:bottom w:w="100" w:type="dxa"/>
      <w:right w:w="160" w:type="dxa"/>
    </w:tblCellMar>
  </w:tblPr>
</w:style>

<w:style w:type="table" w:styleId="OrbitCallout">
  <w:name w:val="Orbit Callout"/>
  <w:basedOn w:val="TableNormal"/>
  <w:uiPriority w:val="44"/>
  <w:tblPr>
    <w:tblBorders>
      <w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:left w:val="single" w:sz="24" w:space="0" w:color="${accentCol}"/>
      <w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>
    </w:tblBorders>
    <w:shd w:val="clear" w:color="auto" w:fill="${subtleBg}"/>
    <w:tblCellMar>
      <w:top w:w="100" w:type="dxa"/>
      <w:left w:w="180" w:type="dxa"/>
      <w:bottom w:w="100" w:type="dxa"/>
      <w:right w:w="160" w:type="dxa"/>
    </w:tblCellMar>
  </w:tblPr>
</w:style>

<w:style w:type="table" w:styleId="OrbitQuote">
  <w:name w:val="Orbit Quote"/>
  <w:basedOn w:val="TableNormal"/>
  <w:uiPriority w:val="45"/>
  <w:tblPr>
    <w:tblBorders>
      <w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:left w:val="single" w:sz="18" w:space="0" w:color="${accentCol}"/>
      <w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>
    </w:tblBorders>
    <w:shd w:val="clear" w:color="auto" w:fill="${subtleBg}"/>
    <w:tblCellMar>
      <w:top w:w="80" w:type="dxa"/>
      <w:left w:w="180" w:type="dxa"/>
      <w:bottom w:w="80" w:type="dxa"/>
      <w:right w:w="160" w:type="dxa"/>
    </w:tblCellMar>
  </w:tblPr>
</w:style>

<w:style w:type="table" w:styleId="OrbitNumbers">
  <w:name w:val="Orbit Numbers"/>
  <w:basedOn w:val="TableNormal"/>
  <w:uiPriority w:val="46"/>
  <w:tblPr>
    <w:tblBorders>
      <w:top w:val="single" w:sz="12" w:space="0" w:color="${accentCol}"/>
      <w:left w:val="single" w:sz="4" w:space="0" w:color="${borderCol}"/>
      <w:bottom w:val="single" w:sz="4" w:space="0" w:color="${borderCol}"/>
      <w:right w:val="single" w:sz="4" w:space="0" w:color="${borderCol}"/>
      <w:insideH w:val="single" w:sz="4" w:space="0" w:color="${borderCol}"/>
      <w:insideV w:val="single" w:sz="4" w:space="0" w:color="${borderCol}"/>
    </w:tblBorders>
    <w:shd w:val="clear" w:color="auto" w:fill="${subtleBg}"/>
    <w:tblCellMar>
      <w:top w:w="100" w:type="dxa"/>
      <w:left w:w="100" w:type="dxa"/>
      <w:bottom w:w="100" w:type="dxa"/>
      <w:right w:w="100" w:type="dxa"/>
    </w:tblCellMar>
  </w:tblPr>
</w:style>

<w:style w:type="table" w:styleId="OrbitEquationTable">
  <w:name w:val="Orbit Equation Layout"/>
  <w:basedOn w:val="TableNormal"/>
  <w:uiPriority w:val="99"/>
  <w:semiHidden/>
  <w:tblPr>
    <w:tblBorders>
      <w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>
    </w:tblBorders>
    <w:tblCellMar>
      <w:top w:w="40" w:type="dxa"/>
      <w:left w:w="40" w:type="dxa"/>
      <w:bottom w:w="40" w:type="dxa"/>
      <w:right w:w="40" w:type="dxa"/>
    </w:tblCellMar>
  </w:tblPr>
</w:style>

<w:style w:type="paragraph" w:styleId="BodyNoIndent">
  <w:name w:val="Body No Indent"/>
  <w:basedOn w:val="Normal"/>
  <w:uiPriority w:val="2"/>
  <w:qFormat/>
  <w:pPr>
    <w:ind w:firstLine="0" w:firstLineChars="0"/>
  </w:pPr>
</w:style>

<w:style w:type="paragraph" w:styleId="SpacerAfterTable">
  <w:name w:val="Spacer After Block"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="99"/>
  <w:semiHidden/>
  <w:pPr>
    <w:spacing w:before="0" w:after="60" w:line="80" w:lineRule="exact"/>
    <w:jc w:val="left"/>
  </w:pPr>
  <w:rPr>
    <w:sz w:val="4"/>
    <w:szCs w:val="4"/>
  </w:rPr>
</w:style>

${headingStyles}

<w:style w:type="paragraph" w:styleId="BlockTitle">
  <w:name w:val="Block Title"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="16"/>
  <w:qFormat/>
  <w:pPr>
    <w:keepNext/>
    <w:keepLines/>
    <w:spacing w:before="180" w:after="60" w:line="288" w:lineRule="auto"/>
    <w:jc w:val="left"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinHead, eastHead)}/>
    <w:b/>
    <w:bCs/>
    <w:color w:val="${headingCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.h4Pt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.h4Pt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="Quote">
  <w:name w:val="Quote"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="29"/>
  <w:qFormat/>
  <w:pPr>
    <w:spacing w:before="40" w:after="60" w:line="${Math.round(theme.spacing.lineHeight * 224)}" w:lineRule="auto"/>
    <w:ind w:firstLine="0" w:firstLineChars="0"/>
    <w:jc w:val="left"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinBody, quoteEast)}/>
    ${quoteItalic}
    <w:color w:val="${mutedCol}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="QuoteAttribution">
  <w:name w:val="Quote Attribution"/>
  <w:basedOn w:val="Quote"/>
  <w:uiPriority w:val="29"/>
  <w:pPr>
    <w:spacing w:before="40" w:after="20" w:line="264" w:lineRule="auto"/>
    <w:jc w:val="right"/>
  </w:pPr>
  <w:rPr>
    <w:color w:val="${mutedCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.captionPt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.captionPt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="CalloutTitle">
  <w:name w:val="Callout Title"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="30"/>
  <w:pPr>
    <w:keepNext/>
    <w:keepLines/>
    <w:spacing w:before="20" w:after="60" w:line="276" w:lineRule="auto"/>
    <w:jc w:val="left"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinHead, eastHead)}/>
    <w:b/>
    <w:bCs/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.bodyPt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.bodyPt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="CalloutBody">
  <w:name w:val="Callout Body"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="31"/>
  <w:pPr>
    <w:spacing w:before="20" w:after="60" w:line="${Math.round(theme.spacing.lineHeight * 224)}" w:lineRule="auto"/>
    <w:jc w:val="left"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinBody, eastBody)}/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.tablePt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.tablePt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="CodeTitle">
  <w:name w:val="Code Title"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="32"/>
  <w:pPr>
    <w:keepNext/>
    <w:keepLines/>
    <w:spacing w:before="40" w:after="20" w:line="240" w:lineRule="auto"/>
    <w:jc w:val="left"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(monoFont, eastHead)}/>
    <w:b/>
    <w:bCs/>
    <w:color w:val="${mutedCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.captionPt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.captionPt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="CodeBlock">
  <w:name w:val="Code Block"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="33"/>
  <w:qFormat/>
  <w:pPr>
    <w:autoSpaceDE w:val="0"/>
    <w:autoSpaceDN w:val="0"/>
    <w:spacing w:before="0" w:after="0" w:line="276" w:lineRule="auto"/>
    <w:ind w:firstLine="0" w:firstLineChars="0"/>
    <w:jc w:val="left"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(monoFont, eastHead)}/>
    <w:color w:val="${codeText}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.codePt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.codePt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="Picture">
  <w:name w:val="Picture"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="34"/>
  <w:pPr>
    <w:spacing w:before="120" w:after="120" w:line="240" w:lineRule="auto"/>
    <w:jc w:val="center"/>
  </w:pPr>
</w:style>

<w:style w:type="paragraph" w:styleId="PictureWithCaption">
  <w:name w:val="Picture With Caption"/>
  <w:basedOn w:val="Picture"/>
  <w:uiPriority w:val="34"/>
  <w:pPr>
    <w:keepNext/>
    <w:spacing w:before="120" w:after="40" w:line="240" w:lineRule="auto"/>
  </w:pPr>
</w:style>

<w:style w:type="paragraph" w:styleId="Caption">
  <w:name w:val="Caption"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="35"/>
  <w:qFormat/>
  <w:pPr>
    <w:spacing w:before="60" w:after="140" w:line="264" w:lineRule="auto"/>
    <w:jc w:val="center"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinHead, eastHead)}/>
    <w:color w:val="${mutedCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.captionPt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.captionPt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="QuietNote">
  <w:name w:val="Quiet Note"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="36"/>
  <w:pPr>
    <w:spacing w:before="40" w:after="100" w:line="264" w:lineRule="auto"/>
    <w:jc w:val="left"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinBody, eastBody)}/>
    <w:color w:val="${mutedCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.captionPt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.captionPt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="Rule">
  <w:name w:val="Horizontal Rule"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="36"/>
  <w:pPr>
    <w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="${borderCol}"/></w:pBdr>
    <w:spacing w:before="140" w:after="140" w:line="120" w:lineRule="exact"/>
    <w:jc w:val="left"/>
  </w:pPr>
</w:style>

<w:style w:type="paragraph" w:styleId="TableHeader">
  <w:name w:val="Table Header"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="37"/>
  <w:pPr>
    <w:keepNext/>
    <w:spacing w:before="20" w:after="20" w:line="${tableExactLine}" w:lineRule="exact"/>
    <w:jc w:val="left"/>
    <w:textAlignment w:val="baseline"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(tableHeaderLatin, eastHead)}/>
    <w:b/>
    <w:bCs/>
    <w:color w:val="${headingCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.tablePt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.tablePt)}"/>
    <w14:numForm w14:val="lining"/>
    <w14:numSpacing w14:val="tabular"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="TableCell">
  <w:name w:val="Table Cell"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="38"/>
  <w:pPr>
    <w:spacing w:before="20" w:after="20" w:line="${tableExactLine}" w:lineRule="exact"/>
    <w:jc w:val="left"/>
    <w:textAlignment w:val="baseline"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(tableLatin, tableEast)}/>
    <w:color w:val="${textCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.tablePt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.tablePt)}"/>
    <w14:numForm w14:val="lining"/>
    <w14:numSpacing w14:val="tabular"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="ListParagraph">
  <w:name w:val="List Paragraph"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="34"/>
  <w:qFormat/>
  <w:pPr>
    <w:spacing w:before="0" w:after="40" w:line="${listLineVal}" w:lineRule="auto"/>
    <w:jc w:val="left"/>
  </w:pPr>
</w:style>

<w:style w:type="paragraph" w:styleId="ChecklistItem">
  <w:name w:val="Checklist Item"/>
  <w:basedOn w:val="ListParagraph"/>
  <w:uiPriority w:val="34"/>
  <w:pPr>
    <w:ind w:left="360" w:hanging="240"/>
  </w:pPr>
</w:style>

<w:style w:type="paragraph" w:styleId="FootnoteText">
  <w:name w:val="footnote text"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="99"/>
  <w:pPr>
    <w:spacing w:before="0" w:after="40" w:line="252" w:lineRule="auto"/>
    <w:jc w:val="left"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinBody, eastBody)}/>
    <w:color w:val="${mutedCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.footnotePt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.footnotePt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="NumbersValue">
  <w:name w:val="Numbers Value"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="45"/>
  <w:pPr>
    <w:keepNext/>
    <w:spacing w:before="40" w:after="20" w:line="240" w:lineRule="auto"/>
    <w:jc w:val="center"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinHead, eastHead)}/>
    <w:b/>
    <w:bCs/>
    <w:color w:val="${accentCol}"/>
    <w:sz w:val="32"/>
    <w:szCs w:val="32"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="NumbersLabel">
  <w:name w:val="Numbers Label"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="46"/>
  <w:pPr>
    <w:spacing w:before="0" w:after="20" w:line="240" w:lineRule="auto"/>
    <w:jc w:val="center"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinHead, eastHead)}/>
    <w:color w:val="${mutedCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.captionPt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.captionPt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="NumbersAside">
  <w:name w:val="Numbers Aside"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="47"/>
  <w:pPr>
    <w:spacing w:before="0" w:after="40" w:line="228" w:lineRule="auto"/>
    <w:jc w:val="center"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinBody, eastBody)}/>
    <w:color w:val="${mutedCol}"/>
    <w:sz w:val="16"/>
    <w:szCs w:val="16"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="StateBadge">
  <w:name w:val="State Badge"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="48"/>
  <w:pPr>
    <w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="${accentCol}"/></w:pBdr>
    <w:shd w:val="clear" w:color="auto" w:fill="${subtleBg}"/>
    <w:spacing w:before="100" w:after="120" w:line="252" w:lineRule="auto"/>
    <w:ind w:left="240" w:firstLine="0" w:firstLineChars="0"/>
    <w:jc w:val="left"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinHead, eastHead)}/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.captionPt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.captionPt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="Equation">
  <w:name w:val="Equation"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="49"/>
  <w:pPr>
    <w:spacing w:before="120" w:after="120" w:line="264" w:lineRule="auto"/>
    <w:jc w:val="center"/>
  </w:pPr>
</w:style>

<w:style w:type="paragraph" w:styleId="EquationNumber">
  <w:name w:val="Equation Number"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="50"/>
  <w:pPr>
    <w:spacing w:before="120" w:after="120" w:line="264" w:lineRule="auto"/>
    <w:jc w:val="right"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinBody, eastBody)}/>
    <w:color w:val="${mutedCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.bodyPt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.bodyPt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="CoverTitle">
  <w:name w:val="Cover Title"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="51"/>
  <w:qFormat/>
  <w:pPr>
    <w:keepNext/>
    <w:spacing w:before="1600" w:after="200" w:line="${coverTitleLine}" w:lineRule="exact"/>
    <w:jc w:val="left"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinHead, eastHead)}/>
    <w:b/>
    <w:bCs/>
    <w:color w:val="${headingCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.coverTitlePt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.coverTitlePt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="CoverSubtitle">
  <w:name w:val="Cover Subtitle"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="52"/>
  <w:pPr>
    <w:keepNext/>
    <w:spacing w:before="0" w:after="360" w:line="288" w:lineRule="auto"/>
    <w:jc w:val="left"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinHead, eastHead)}/>
    <w:color w:val="${accentCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.coverSubtitlePt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.coverSubtitlePt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="CoverMeta">
  <w:name w:val="Cover Meta"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="53"/>
  <w:pPr>
    <w:spacing w:before="60" w:after="60" w:line="276" w:lineRule="auto"/>
    <w:jc w:val="left"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinBody, eastBody)}/>
    <w:color w:val="${mutedCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.bodyPt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.bodyPt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="CoverSummary">
  <w:name w:val="Cover Summary"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="54"/>
  <w:pPr>
    <w:pBdr><w:left w:val="single" w:sz="18" w:space="12" w:color="${accentCol}"/></w:pBdr>
    <w:spacing w:before="360" w:after="240" w:line="${lineVal}" w:lineRule="auto"/>
    <w:ind w:left="240" w:firstLine="0" w:firstLineChars="0"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinBody, eastBody)}/>
    <w:color w:val="${textCol}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="TOCHeading">
  <w:name w:val="TOC Heading"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="39"/>
  <w:qFormat/>
  <w:pPr>
    <w:keepNext/>
    <w:keepLines/>
    <w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="${borderCol}"/></w:pBdr>
    <w:spacing w:before="120" w:after="160" w:line="288" w:lineRule="auto"/>
    <w:jc w:val="left"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinHead, eastHead)}/>
    <w:b/>
    <w:bCs/>
    <w:color w:val="${headingCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.h2Pt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.h2Pt)}"/>
  </w:rPr>
</w:style>

${tocStyles}

<w:style w:type="paragraph" w:styleId="Header">
  <w:name w:val="header"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="99"/>
  <w:pPr>
    <w:pBdr><w:bottom w:val="single" w:sz="4" w:space="4" w:color="${borderCol}"/></w:pBdr>
    <w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>
    <w:jc w:val="right"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinHead, eastHead)}/>
    <w:color w:val="${mutedCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.headerFooterPt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.headerFooterPt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="paragraph" w:styleId="Footer">
  <w:name w:val="footer"/>
  <w:basedOn w:val="BodyNoIndent"/>
  <w:uiPriority w:val="99"/>
  <w:pPr>
    <w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="${borderCol}"/></w:pBdr>
    <w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>
    <w:jc w:val="center"/>
  </w:pPr>
  <w:rPr>
    <w:rFonts ${fontAttrs(latinHead, eastHead)}/>
    <w:color w:val="${mutedCol}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.headerFooterPt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.headerFooterPt)}"/>
  </w:rPr>
</w:style>

<w:style w:type="character" w:styleId="InlineCode">
  <w:name w:val="Inline Code"/>
  <w:basedOn w:val="DefaultParagraphFont"/>
  <w:uiPriority w:val="60"/>
  <w:rPr>
    <w:rFonts ${fontAttrs(monoFont, eastHead)}/>
    <w:color w:val="${codeText}"/>
    <w:sz w:val="${ptToHalfPt(theme.sizes.codePt)}"/>
    <w:szCs w:val="${ptToHalfPt(theme.sizes.codePt)}"/>
    <w:shd w:val="clear" w:color="auto" w:fill="${codeBg}"/>
  </w:rPr>
</w:style>

<w:style w:type="character" w:styleId="Hyperlink">
  <w:name w:val="Hyperlink"/>
  <w:basedOn w:val="DefaultParagraphFont"/>
  <w:uiPriority w:val="99"/>
  <w:rPr>
    <w:color w:val="${linkCol}"/>
    <w:u w:val="single"/>
  </w:rPr>
</w:style>

<w:style w:type="character" w:styleId="FootnoteReference">
  <w:name w:val="footnote reference"/>
  <w:basedOn w:val="DefaultParagraphFont"/>
  <w:uiPriority w:val="99"/>
  <w:rPr>
    <w:color w:val="${accentCol}"/>
    <w:vertAlign w:val="superscript"/>
  </w:rPr>
</w:style>
</w:styles>`;
}

type FontDecl = {
  readonly name: string;
  readonly altName: string;
  readonly charset: string;
  readonly family: "roman" | "swiss" | "modern" | "script";
  readonly pitch: "variable" | "fixed";
};

function guessFontMeta(name: string): { charset: string; family: FontDecl["family"]; pitch: FontDecl["pitch"] } {
  const low = name.toLowerCase();
  if (/menlo|consolas|courier|mono|fira code|jetbrains/.test(low)) {
    return { charset: "00", family: "modern", pitch: "fixed" };
  }
  if (/song|simsun|mincho|serif|georgia|times|cambria|garamond/.test(low)) {
    const isCjk = /song|simsun|mincho|cjk/.test(low);
    return { charset: isCjk ? "86" : "00", family: "roman", pitch: "variable" };
  }
  if (/kai/.test(low)) {
    return { charset: "86", family: "script", pitch: "variable" };
  }
  const isCjk = /pingfang|yahei|heiti|dengxian|hiragino|noto.*cjk|source han/.test(low);
  return { charset: isCjk ? "86" : "00", family: "swiss", pitch: "variable" };
}

export function buildFontTableXml(theme: StillTheme): string {
  const seen = new Set<string>();
  const decls: FontDecl[] = [];

  const addPair = (primary: string, fallback: string) => {
    const p = primary.trim();
    const f = fallback.trim();
    if (p && !seen.has(p)) {
      seen.add(p);
      decls.push({ name: p, altName: f || p, ...guessFontMeta(p) });
    }
    if (f && !seen.has(f)) {
      seen.add(f);
      decls.push({ name: f, altName: p || f, ...guessFontMeta(f) });
    }
  };

  addPair(theme.fonts.latin.primary, theme.fonts.latin.fallback);
  addPair(theme.fonts.eastAsia.primary, theme.fonts.eastAsia.fallback);
  if (theme.fonts.headingLatin) addPair(theme.fonts.headingLatin.primary, theme.fonts.headingLatin.fallback);
  if (theme.fonts.headingEastAsia) addPair(theme.fonts.headingEastAsia.primary, theme.fonts.headingEastAsia.fallback);
  if (theme.fonts.tableLatin) addPair(theme.fonts.tableLatin.primary, theme.fonts.tableLatin.fallback);
  else addPair("Helvetica Neue", "Arial");
  if (theme.fonts.tableEastAsia) addPair(theme.fonts.tableEastAsia.primary, theme.fonts.tableEastAsia.fallback);
  addPair(theme.fonts.mono.primary, theme.fonts.mono.fallback);
  addPair("Kaiti SC", "KaiTi");
  addPair("Cambria Math", "STIX Two Math");
  addPair("Arial Unicode MS", "Segoe UI Symbol");

  const entries = decls
    .map(
      (d) =>
        `  <w:font w:name="${escapeXml(d.name)}"><w:altName w:val="${escapeXml(d.altName)}"/><w:charset w:val="${d.charset}"/><w:family w:val="${d.family}"/><w:pitch w:val="${d.pitch}"/></w:font>`,
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
${entries}
</w:fonts>`;
}
