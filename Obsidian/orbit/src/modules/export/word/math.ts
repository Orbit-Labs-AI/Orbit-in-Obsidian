import type * as DocxModule from "docx";
import type * as DocxMathModule from "docx/math";
import type { StillImageData } from "../../../shared/still.ts";
import type { StillTheme } from "../../../shared/still-theme.ts";
import { clampPictureSize, hasValidRasterSignature, makeSolidPng, validateImageData } from "./images.ts";
import { normalizeHex, sanitizeXmlText, twipToPx } from "./sanitize.ts";

export type MathFallbackReporter = (latex: string, reason: string) => void;
export type MathNoticeReporter = (latex: string, reason: string) => void;

export type DisplayMathInput = {
  readonly latex: string;
  readonly number?: string;
  readonly fallback?: {
    readonly data: StillImageData;
    readonly widthPx: number;
    readonly heightPx: number;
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

const TEXT_COMMANDS = new Set(["text", "textrm", "textbf", "textit", "textsf", "texttt", "mbox", "operatorname"]);

function normalizeMathSpacing(latex: string): string {
  let out = "";
  let i = 0;
  const n = latex.length;
  while (i < n) {
    if (latex[i] === "\\") {
      let j = i + 1;
      while (j < n && /[A-Za-z]/.test(latex[j]!)) j++;
      const cmd = latex.slice(i + 1, j);
      if (TEXT_COMMANDS.has(cmd)) {
        let k = j;
        while (k < n && latex[k] === " ") k++;
        if (k < n && latex[k] === "{") {
          let depth = 1;
          k++;
          while (k < n && depth > 0) {
            if (latex[k] === "\\" && k + 1 < n) {
              k += 2;
              continue;
            }
            if (latex[k] === "{") depth++;
            else if (latex[k] === "}") depth--;
            k++;
          }
          out += latex.slice(i, k);
          i = k;
          continue;
        }
      }
      if (cmd === "qquad") {
        out += "\\text{ORBITQQUAD}";
        i = j;
        continue;
      }
      if (cmd === "quad") {
        out += "\\text{ORBITQUAD}";
        i = j;
        continue;
      }
      out += latex.slice(i, Math.max(j, i + 1));
      i = Math.max(j, i + 1);
      continue;
    }
    out += latex[i]!;
    i++;
  }
  return out;
}

function reportLossyMathFeatures(latex: string, onNotice?: MathNoticeReporter): void {
  if (!onNotice) return;
  if (/\\(?:text)?color\s*(?:\[[^\]]*\])?\s*\{/.test(latex)) {
    onNotice(latex, "LaTeX \\color/\\textcolor styling is not preserved in Word OMML equations");
  }
  if (/\\begin\{array\}\s*\{[^}]*\|[^}]*\}/.test(latex)) {
    onNotice(latex, "Vertical column rules (|) in \\begin{array} are not supported in Word OMML matrices");
  }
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

function restoreMathSpacingNodes(node: unknown): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const item = node[i];
      if (typeof item === "string") {
        if (item.includes("ORBITQQUAD") || item.includes("ORBITQUAD")) {
          node[i] = item.replace(/ORBITQQUAD/g, "\u00A0\u00A0\u00A0\u00A0").replace(/ORBITQUAD/g, "\u00A0\u00A0");
        }
      } else {
        restoreMathSpacingNodes(item);
      }
    }
    return;
  }
  const obj = node as Record<string, unknown>;
  if ("root" in obj) {
    restoreMathSpacingNodes(obj["root"]);
  }
}

function applyMathFontSize(docx: typeof DocxModule, node: unknown, sizeHalfPt: number): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) applyMathFontSize(docx, item, sizeHalfPt);
    return;
  }
  const obj = node as { rootKey?: string; root?: unknown[] };
  if (obj.rootKey === "m:r" && Array.isArray(obj.root)) {
    const existingWPr = obj.root.find(
      (child) => typeof child === "object" && child !== null && (child as { rootKey?: string }).rootKey === "w:rPr",
    ) as { root?: unknown[] } | undefined;
    if (existingWPr && Array.isArray(existingWPr.root)) {
      existingWPr.root.push(
        new docx.BuilderElement({ name: "w:sz", attributes: { val: { key: "w:val", value: sizeHalfPt } } }),
        new docx.BuilderElement({ name: "w:szCs", attributes: { val: { key: "w:val", value: sizeHalfPt } } }),
      );
    } else {
      const rPr = new docx.BuilderElement({
        name: "w:rPr",
        children: [
          new docx.BuilderElement({ name: "w:sz", attributes: { val: { key: "w:val", value: sizeHalfPt } } }),
          new docx.BuilderElement({ name: "w:szCs", attributes: { val: { key: "w:val", value: sizeHalfPt } } }),
        ],
      });
      const mRprIdx = obj.root.findIndex(
        (child) => typeof child === "object" && child !== null && (child as { rootKey?: string }).rootKey === "m:rPr",
      );
      obj.root.splice(mRprIdx >= 0 ? mRprIdx + 1 : 0, 0, rPr);
    }
    return;
  }
  if (Array.isArray(obj.root)) {
    applyMathFontSize(docx, obj.root, sizeHalfPt);
  }
}

export function buildInlineMath(
  docx: typeof DocxModule,
  mathMod: typeof DocxMathModule,
  rawLatex: string,
  onFallback: MathFallbackReporter,
  onNotice?: MathNoticeReporter,
  sizeHalfPt?: number,
): DocxModule.ParagraphChild {
  const cleaned = stripMathDelimiters(rawLatex);
  if (!cleaned) {
    return new docx.TextRun({ text: "" });
  }
  try {
    const children = mathMod.latexToMath(normalizeMathSpacing(cleaned));
    restoreMathSpacingNodes(children);
    if (sizeHalfPt !== undefined) {
      applyMathFontSize(docx, children, sizeHalfPt);
    }
    reportLossyMathFeatures(cleaned, onNotice);
    return new mathMod.Math({ children: [...children] });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    onFallback(cleaned, reason);
    return new docx.TextRun({
      text: cleaned,
      style: "InlineCode",
      ...(sizeHalfPt !== undefined ? { size: sizeHalfPt } : {}),
    });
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
  onNotice?: MathNoticeReporter,
  sizeHalfPt?: number,
  bookmarkId?: string,
  pageBreakBefore?: boolean,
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
    const components = mathMod.latexToMath(normalizeMathSpacing(formulaSource));
    restoreMathSpacingNodes(components);
    if (sizeHalfPt !== undefined) {
      applyMathFontSize(docx, components, sizeHalfPt);
    }
    reportLossyMathFeatures(formulaSource, onNotice);
    const mathPara = new mathMod.MathParagraph({
      alignment: "center",
      children: [new mathMod.Math({ children: [...components] })],
    });
    const paraChildren: DocxModule.ParagraphChild[] = bookmarkId
      ? [new docx.Bookmark({ id: bookmarkId, children: [mathPara] })]
      : [mathPara];
    centerChild = new docx.Paragraph({
      style: "Equation",
      ...(pageBreakBefore && !equationNumber ? { pageBreakBefore: true } : {}),
      children: paraChildren,
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    onFallback(stripped, reason);
    const fallbackValid = input.fallback ? validateImageData(input.fallback.data).ok : false;
    if (input.fallback && fallbackValid) {
      const maxW = Math.round(twipToPx(availableWidthTwip) * 0.85);
      const maxH = Math.round(twipToPx(maxHeightTwip) * 0.45);
      const clamped = clampPictureSize(input.fallback.widthPx, input.fallback.heightPx, maxW, maxH);
      const run = makeImageRunForMath(docx, input.fallback.data, clamped.widthPx, clamped.heightPx, stripped, onSvgWithoutFallback);
      const paraChildren: DocxModule.ParagraphChild[] = bookmarkId
        ? [new docx.Bookmark({ id: bookmarkId, children: [run] })]
        : [run];
      centerChild = new docx.Paragraph({
        style: "Equation",
        ...(pageBreakBefore && !equationNumber ? { pageBreakBefore: true } : {}),
        children: paraChildren,
      });
    } else {
      const codeRun = new docx.TextRun({ text: stripped || "(empty formula)" });
      const paraChildren: DocxModule.ParagraphChild[] = bookmarkId
        ? [new docx.Bookmark({ id: bookmarkId, children: [codeRun] })]
        : [codeRun];
      centerChild = new docx.Paragraph({
        style: "CodeBlock",
        alignment: docx.AlignmentType.CENTER,
        shading: { type: docx.ShadingType.CLEAR, fill: normalizeHex(theme.colors.codeBg, "F4F6F8") },
        spacing: { before: 120, after: 120 },
        ...(pageBreakBefore && !equationNumber ? { pageBreakBefore: true } : {}),
        children: paraChildren,
      });
    }
  }

  if (!equationNumber) {
    return centerChild;
  }

  const sideW = Math.max(720, Math.round(availableWidthTwip * 0.13));
  const midW = Math.max(1440, availableWidthTwip - sideW * 2);

  return new docx.Table({
    style: "OrbitEquationTable",
    width: { size: availableWidthTwip, type: docx.WidthType.DXA },
    columnWidths: [sideW, midW, sideW],
    layout: docx.TableLayoutType.FIXED,
    rows: [
      new docx.TableRow({
        cantSplit: true,
        children: [
          new docx.TableCell({
            width: { size: sideW, type: docx.WidthType.DXA },
            verticalAlign: docx.VerticalAlign.CENTER,
            children: [
              new docx.Paragraph({
                style: "BodyNoIndent",
                ...(pageBreakBefore ? { pageBreakBefore: true } : {}),
                children: [],
              }),
            ],
          }),
          new docx.TableCell({
            width: { size: midW, type: docx.WidthType.DXA },
            verticalAlign: docx.VerticalAlign.CENTER,
            children: [centerChild],
          }),
          new docx.TableCell({
            width: { size: sideW, type: docx.WidthType.DXA },
            verticalAlign: docx.VerticalAlign.CENTER,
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
    if (data.fallback && hasValidRasterSignature(data.fallback.kind, data.fallback.bytes)) {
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
