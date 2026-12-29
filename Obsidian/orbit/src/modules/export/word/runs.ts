import type * as DocxModule from "docx";
import {
  stillTextToPlain,
  stillTextToRuns,
  type StillImageData,
  type StillRun,
  type StillText,
} from "../../../shared/still.ts";
import type { BuildContext } from "./context.ts";
import { clampPictureSize, hasValidRasterSignature, makeSolidPng, validateImageData } from "./images.ts";
import { buildInlineMath } from "./math.ts";
import { normalizeHex, sanitizeUrl, sanitizeXmlText, twipToPx } from "./sanitize.ts";

export function makeImageRun(
  ctx: BuildContext,
  data: StillImageData,
  widthPx: number,
  heightPx: number,
  says: string,
): DocxModule.ImageRun | null {
  const check = validateImageData(data);
  if (!check.ok) {
    const isEmpty =
      data.kind === "svg" ? data.svg.trim().length === 0 : data.bytes.byteLength === 0;
    ctx.warnings.push({
      code: isEmpty ? "empty-image" : "invalid-image",
      message: isEmpty
        ? "Image has no bytes and was replaced by its text description"
        : "Image data failed format check (" + check.reason + ") and was replaced by its text description",
      detail: says,
    });
    return null;
  }
  const alt = sanitizeXmlText(says || "image").slice(0, 200);
  if (data.kind === "svg") {
    const svgBytes = new TextEncoder().encode(sanitizeXmlText(data.svg));
    if (data.fallback && hasValidRasterSignature(data.fallback.kind, data.fallback.bytes)) {
      return new ctx.docx.ImageRun({
        type: "svg",
        data: svgBytes,
        fallback: { type: data.fallback.kind, data: data.fallback.bytes },
        transformation: { width: widthPx, height: heightPx },
        altText: { title: alt, description: alt, name: "picture" },
      });
    }
    ctx.warnings.push({
      code: "svg-without-fallback",
      message: "SVG picture supplied without valid raster fallback; generated a placeholder fallback PNG for legacy viewers",
      detail: alt,
    });
    return new ctx.docx.ImageRun({
      type: "svg",
      data: svgBytes,
      fallback: { type: "png", data: makeSolidPng(32, 20, [241, 245, 249]) },
      transformation: { width: widthPx, height: heightPx },
      altText: { title: alt, description: alt, name: "picture" },
    });
  }
  return new ctx.docx.ImageRun({
    type: data.kind,
    data: data.bytes,
    transformation: { width: widthPx, height: heightPx },
    altText: { title: alt, description: alt, name: "picture" },
  });
}

const CJK_CHAR_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]/;
const AMBIGUOUS_CJK_PUNCT_SPLIT = /([“”‘’—…·]+)/g;

function splitEastAsiaPunctuation(part: string, preferEastAsia: boolean): { text: string; eastAsiaHint: boolean }[] {
  if (!preferEastAsia || !/[“”‘’—…·]/.test(part)) {
    return [{ text: part, eastAsiaHint: false }];
  }
  const pieces = part.split(AMBIGUOUS_CJK_PUNCT_SPLIT).filter((s) => s.length > 0);
  return pieces.map((piece) => ({
    text: piece,
    eastAsiaHint: /^[“”‘’—…·]+$/.test(piece),
  }));
}

export function buildRuns(
  ctx: BuildContext,
  text: StillText,
  maxWidthTwip: number,
  overrides?: {
    readonly sizeHalfPt?: number;
    readonly mathSizeHalfPt?: number;
    readonly bold?: boolean;
    readonly color?: string;
  },
): DocxModule.ParagraphChild[] {
  const runs = stillTextToRuns(text);
  const out: DocxModule.ParagraphChild[] = [];
  const highlightHex = normalizeHex(ctx.theme.colors.highlightBg, "FEF08A");
  const wholePlain = stillTextToPlain(text);
  const preferEastAsiaPunct = ctx.cjk || CJK_CHAR_RE.test(wholePlain);

  const emitRun = (run: StillRun, inLink: boolean) => {
    if (run.is === "text") {
      const cleaned = sanitizeXmlText(run.text);
      if (!cleaned) return;
      const lines = cleaned.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const part = lines[i]!;
        const hlFill =
          typeof run.highlight === "string"
            ? normalizeHex(run.highlight, highlightHex)
            : run.highlight
              ? highlightHex
              : undefined;
        const runStyle = run.code ? "InlineCode" : inLink ? "Hyperlink" : undefined;
        const isBold = run.bold ?? overrides?.bold;
        const runColor = !inLink && !run.code ? overrides?.color : undefined;
        const segments = run.code
          ? [{ text: part, eastAsiaHint: false }]
          : splitEastAsiaPunctuation(part, preferEastAsiaPunct);

        for (let s = 0; s < segments.length; s++) {
          const seg = segments[s]!;
          out.push(
            new ctx.docx.TextRun({
              text: seg.text,
              ...(i > 0 && s === 0 ? { break: 1 } : {}),
              ...(runStyle ? { style: runStyle } : {}),
              ...(seg.eastAsiaHint ? { font: { hint: "eastAsia" } } : {}),
              ...(isBold !== undefined ? { bold: isBold } : {}),
              ...(run.italic ? { italics: true } : {}),
              ...(run.struck ? { strike: true } : {}),
              ...(run.underline ? { underline: { type: ctx.docx.UnderlineType.SINGLE } } : {}),
              ...(run.sup ? { superScript: true } : {}),
              ...(run.sub ? { subScript: true } : {}),
              ...(overrides?.sizeHalfPt !== undefined ? { size: overrides.sizeHalfPt } : {}),
              ...(runColor ? { color: runColor } : {}),
              ...(hlFill
                ? { shading: { type: ctx.docx.ShadingType.CLEAR, fill: hlFill } }
                : {}),
            }),
          );
        }
      }
      return;
    }

    if (run.is === "break") {
      out.push(new ctx.docx.TextRun({ break: 1 }));
      return;
    }

    if (run.is === "footnote") {
      if (ctx.inFootnote) {
        ctx.warnings.push({
          code: "unsupported-in-footnote",
          message: "Nested footnote reference inside a footnote is not supported in Word; kept as plain marker",
          detail: run.id,
        });
        out.push(
          new ctx.docx.TextRun({
            text: "[" + sanitizeXmlText(run.id) + "]",
            superScript: true,
            color: normalizeHex(ctx.theme.colors.muted, "59636E"),
          }),
        );
        return;
      }
      const fnNum = ctx.footnoteIdMap.get(run.id);
      if (fnNum !== undefined) {
        out.push(new ctx.docx.FootnoteReferenceRun(fnNum));
      } else {
        ctx.warnings.push({
          code: "missing-footnote",
          message: "Footnote reference has no matching definition",
          detail: run.id,
        });
        out.push(
          new ctx.docx.TextRun({
            text: "[" + sanitizeXmlText(run.id) + "]",
            superScript: true,
            color: normalizeHex(ctx.theme.colors.muted, "59636E"),
          }),
        );
      }
      return;
    }

    if (run.is === "math") {
      ctx.stats.formulas++;
      const mathSize = overrides?.mathSizeHalfPt ?? overrides?.sizeHalfPt;
      out.push(
        buildInlineMath(
          ctx.docx,
          ctx.math,
          run.latex,
          (latex, reason) => {
            ctx.stats.formulaFallbacks++;
            ctx.warnings.push({
              code: "math-fallback",
              message: "Inline LaTeX could not be converted to OMML: " + reason,
              detail: latex,
            });
          },
          (latex, reason) => {
            ctx.warnings.push({
              code: "math-partial",
              message: reason,
              detail: latex,
            });
          },
          mathSize,
        ),
      );
      return;
    }

    if (run.is === "picture") {
      ctx.stats.pictures++;
      const maxInlineW = Math.min(240, Math.round(twipToPx(maxWidthTwip) * 0.45));
      const clamped = clampPictureSize(run.widthPx, run.heightPx, maxInlineW, 120);
      const img = makeImageRun(ctx, run.data, clamped.widthPx, clamped.heightPx, run.says);
      if (img) {
        out.push(img);
      } else {
        out.push(new ctx.docx.TextRun({ text: "[" + sanitizeXmlText(run.says) + "]", italics: true }));
      }
      return;
    }

    if (run.is === "link") {
      const tooltip = run.title ? sanitizeXmlText(run.title).slice(0, 260) : undefined;

      if (run.internal || run.to.startsWith("#")) {
        const rawTarget = run.to.startsWith("#") ? run.to.slice(1) : run.to;
        const anchor = ctx.bookmarkById.get(rawTarget);
        const childRuns: DocxModule.ParagraphChild[] = [];
        const prevLen = out.length;
        for (const child of run.runs) emitRun(child, Boolean(anchor));
        childRuns.push(...out.splice(prevLen));
        if (childRuns.length === 0) {
          childRuns.push(
            new ctx.docx.TextRun({
              text: sanitizeXmlText(run.to),
              ...(anchor ? { style: "Hyperlink" } : {}),
            }),
          );
        }
        if (anchor) {
          out.push(
            new ctx.docx.InternalHyperlink({
              anchor,
              ...(tooltip ? { tooltip } : {}),
              children: childRuns,
            }),
          );
        } else {
          ctx.warnings.push({
            code: "missing-bookmark",
            message: "Internal link target was not found in the document; kept formatted link text",
            detail: run.to,
          });
          out.push(...childRuns);
        }
        return;
      }

      const safe = sanitizeUrl(run.to);
      if (!safe) {
        ctx.warnings.push({
          code: "invalid-url",
          message: "Skipped unsafe or malformed hyperlink URL; preserved formatted link content",
          detail: run.to,
        });
        const childRuns: DocxModule.ParagraphChild[] = [];
        const prevLen = out.length;
        for (const child of run.runs) emitRun(child, false);
        childRuns.push(...out.splice(prevLen));
        if (childRuns.length === 0) {
          childRuns.push(new ctx.docx.TextRun({ text: sanitizeXmlText(run.to) }));
        }
        out.push(...childRuns);
        return;
      }

      const childRuns: DocxModule.ParagraphChild[] = [];
      const prevLen = out.length;
      for (const child of run.runs) emitRun(child, true);
      childRuns.push(...out.splice(prevLen));
      if (childRuns.length === 0) {
        childRuns.push(new ctx.docx.TextRun({ text: sanitizeXmlText(run.to), style: "Hyperlink" }));
      }
      out.push(
        new ctx.docx.ExternalHyperlink({
          link: safe,
          ...(tooltip ? { tooltip } : {}),
          children: childRuns,
        }),
      );
    }
  };

  for (const run of runs) emitRun(run, false);
  return out;
}
