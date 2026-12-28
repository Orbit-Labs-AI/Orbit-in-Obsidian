import type * as DocxModule from "docx";
import type * as DocxMathModule from "docx/math";
import type { StillImageData, StillTheme } from "../../../shared/still.ts";
import { clampPictureSize, isImageDataEmpty, makeSolidPng } from "./images.ts";
import { normalizeHex, sanitizeXmlText, twipToPx } from "./sanitize.ts";

export type MathFallbackReporter = (latex: string, reason: string) => void;

export type DisplayMathInput = {
  readonly latex: string;
  readonly number?: string;
  readonly fallback?: {
    readonly data: StillImageData;
    readonly width: number;
    readonly height: number;
  };
};

function stripMathDelimiters(raw: string): string {
  const s = sanitizeXmlText(raw).trim();
  if (s.startsWith("$$") && s.endsWith("$$") && s.length >= 4) return s.slice(2, -2).trim();
  if (s.startsWith("\\[") && s.endsWith("\\]") && s.length >= 4) return s.slice(2, -2).trim();
  if (s.startsWith("\\(") && s.endsWith("\\)") && s.length >= 4) return s.slice(2, -2).trim();
  if (s.startsWith("$") && s.endsWith("$") && s.length >= 2) return s.slice(1, -1).trim();
  return s;
}

function extractSingleTag(latex: string): { body: string; tag?: string } {
  if (/\\begin\{(?:align|align\*|flalign|gather|eqnarray)\}/.test(latex)) {
    return { body: latex };
  }
  const m = latex.match(/\s*\\tag\{([^{}]+)\}\s*$/);
  if (!m) return { body: latex };
  const body = latex.slice(0, m.index).trim();
  const rawTag = m[1]!.trim();
  const formatted = rawTag.startsWith("(") && rawTag.endsWith(")") ? rawTag : "(" + rawTag + ")";
  return { body, tag: formatted };
}

export function buildInlineMath(
  docx: typeof DocxModule,
  mathMod: typeof DocxMathModule,
  rawLatex: string,
  onFallback: MathFallbackReporter,
): DocxModule.ParagraphChild {
  const cleaned = stripMathDelimiters(rawLatex);
  if (!cleaned) {
    return new docx.TextRun({ text: "" });
  }
  try {
    const children = mathMod.latexToMath(cleaned);
    return new mathMod.Math({ children: [...children] });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    onFallback(cleaned, reason);
    return new docx.TextRun({ text: cleaned, style: "InlineCode" });
  }
}

export function buildDisplayMath(
  docx: typeof DocxModule,
  mathMod: typeof DocxMathModule,
  input: DisplayMathInput,
  theme: StillTheme,
  availableWidthTwip: number,
  maxHeightTwip: number,
  onFallback: MathFallbackReporter,
  onSvgWithoutFallback: (says: string) => void,
): DocxModule.FileChild {
  const stripped = stripMathDelimiters(input.latex);
  const extracted = extractSingleTag(stripped);
  const rawNum = input.number ? sanitizeXmlText(input.number).trim() : extracted.tag;
  const equationNumber = rawNum
    ? rawNum.startsWith("(") && rawNum.endsWith(")")
      ? rawNum
      : "(" + rawNum + ")"
    : undefined;
  const formulaSource = extracted.body;

  let centerChild: DocxModule.Paragraph;
  try {
    if (!formulaSource) {
      throw new Error("Empty LaTeX expression");
    }
    const components = mathMod.latexToMath(formulaSource);
    const mathPara = new mathMod.MathParagraph({
      alignment: "center",
      children: [new mathMod.Math({ children: [...components] })],
    });
    centerChild = new docx.Paragraph({
      style: "Equation",
      children: [mathPara],
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    onFallback(stripped, reason);
    if (input.fallback && !isImageDataEmpty(input.fallback.data)) {
      const maxW = Math.round(twipToPx(availableWidthTwip) * 0.85);
      const maxH = Math.round(twipToPx(maxHeightTwip) * 0.45);
      const clamped = clampPictureSize(input.fallback.width, input.fallback.height, maxW, maxH);
      const run = makeImageRunForMath(docx, input.fallback.data, clamped.widthPx, clamped.heightPx, stripped, onSvgWithoutFallback);
      centerChild = new docx.Paragraph({
        style: "Equation",
        children: [run],
      });
    } else {
      centerChild = new docx.Paragraph({
        style: "CodeBlock",
        alignment: docx.AlignmentType.CENTER,
        shading: { type: docx.ShadingType.CLEAR, fill: normalizeHex(theme.colors.codeBg, "F4F6F8") },
        spacing: { before: 120, after: 120 },
        children: [new docx.TextRun({ text: stripped || "(empty formula)" })],
      });
    }
  }

  if (!equationNumber) {
    return centerChild;
  }

  const sideW = Math.max(720, Math.round(availableWidthTwip * 0.13));
  const midW = Math.max(1440, availableWidthTwip - sideW * 2);
  const noBorder = { style: docx.BorderStyle.NONE, size: 0, color: "auto" } as const;
  const noneBorders = {
    top: noBorder,
    bottom: noBorder,
    left: noBorder,
    right: noBorder,
    insideHorizontal: noBorder,
    insideVertical: noBorder,
  };

  return new docx.Table({
    width: { size: availableWidthTwip, type: docx.WidthType.DXA },
    columnWidths: [sideW, midW, sideW],
    layout: docx.TableLayoutType.FIXED,
    borders: noneBorders,
    rows: [
      new docx.TableRow({
        cantSplit: true,
        children: [
          new docx.TableCell({
            width: { size: sideW, type: docx.WidthType.DXA },
            verticalAlign: docx.VerticalAlign.CENTER,
            borders: noneBorders,
            margins: { top: 40, bottom: 40, left: 0, right: 0 },
            children: [new docx.Paragraph({ style: "BodyNoIndent", children: [] })],
          }),
          new docx.TableCell({
            width: { size: midW, type: docx.WidthType.DXA },
            verticalAlign: docx.VerticalAlign.CENTER,
            borders: noneBorders,
            margins: { top: 40, bottom: 40, left: 40, right: 40 },
            children: [centerChild],
          }),
          new docx.TableCell({
            width: { size: sideW, type: docx.WidthType.DXA },
            verticalAlign: docx.VerticalAlign.CENTER,
            borders: noneBorders,
            margins: { top: 40, bottom: 40, left: 0, right: 0 },
            children: [
              new docx.Paragraph({
                style: "EquationNumber",
                children: [new docx.TextRun({ text: equationNumber })],
              }),
            ],
          }),
        ],
      }),
    ],
  });
}

function makeImageRunForMath(
  docx: typeof DocxModule,
  data: StillImageData,
  width: number,
  height: number,
  says: string,
  onSvgWithoutFallback: (says: string) => void,
): DocxModule.ImageRun {
  const alt = sanitizeXmlText(says).slice(0, 200);
  if (data.kind === "svg") {
    const svgBytes = new TextEncoder().encode(sanitizeXmlText(data.svg));
    if (data.fallback && data.fallback.bytes.byteLength > 0) {
      return new docx.ImageRun({
        type: "svg",
        data: svgBytes,
        fallback: { type: data.fallback.kind, data: data.fallback.bytes },
        transformation: { width, height },
        altText: { title: alt, description: alt, name: "formula" },
      });
    }
    onSvgWithoutFallback(alt);
    return new docx.ImageRun({
      type: "svg",
      data: svgBytes,
      fallback: { type: "png", data: makeSolidPng(24, 12, [248, 250, 252]) },
      transformation: { width, height },
      altText: { title: alt, description: alt, name: "formula" },
    });
  }
  return new docx.ImageRun({
    type: data.kind,
    data: data.bytes,
    transformation: { width, height },
    altText: { title: alt, description: alt, name: "formula" },
  });
}
