import type * as DocxModule from "docx";
import type { Still, StillStateTone } from "../../../shared/still.ts";
import type { BuildContext } from "./context.ts";
import { CODE_TOKEN_COLORS, highlightCodeLine } from "./highlight.ts";
import { bookmarked } from "./bookmarks.ts";
import { normalizeHex, sanitizeXmlText } from "./sanitize.ts";

const STATE_TONE_PALETTES: Readonly<Record<StillStateTone, { accent: string; bg: string }>> = {
  neutral: { accent: "64748B", bg: "F8FAFC" },
  info: { accent: "0284C7", bg: "F0F9FF" },
  ok: { accent: "16A34A", bg: "F0FDF4" },
  warn: { accent: "D97706", bg: "FFFBEB" },
  bad: { accent: "DC2626", bg: "FEF2F2" },
};

export function buildCodeBlock(
  ctx: BuildContext,
  block: Extract<Still, { is: "code" }>,
  availableWidthTwip: number,
  bookmarkId?: string,
  pageBreakBefore?: boolean,
): DocxModule.FileChild[] {
  const { code, language, title } = block;
  const cleaned = sanitizeXmlText(code).replace(/\r\n?/g, "\n");
  const lines = cleaned.split("\n");
  const headerBg = normalizeHex(ctx.theme.colors.tableHeaderBg, "EDF2F7");

  const labelParts: string[] = [];
  if (title) labelParts.push(sanitizeXmlText(title));
  if (language) labelParts.push(sanitizeXmlText(language.toUpperCase()));

  let pendingBm = bookmarkId;
  let pendingBreak = Boolean(pageBreakBefore);

  const rows: DocxModule.TableRow[] = [];
  if (labelParts.length > 0) {
    const titleRun = new ctx.docx.TextRun({ text: labelParts.join("  ·  ") });
    const titleChildren = bookmarked(ctx.docx, pendingBm, [titleRun]);
    pendingBm = undefined;
    const pBreak = pendingBreak;
    pendingBreak = false;

    rows.push(
      new ctx.docx.TableRow({
        cantSplit: true,
        children: [
          new ctx.docx.TableCell({
            width: { size: availableWidthTwip, type: ctx.docx.WidthType.DXA },
            shading: { type: ctx.docx.ShadingType.CLEAR, fill: headerBg },
            margins: { top: 60, bottom: 60, left: 160, right: 160 },
            children: [
              new ctx.docx.Paragraph({
                style: "CodeTitle",
                ...(pBreak ? { pageBreakBefore: true } : {}),
                children: titleChildren,
              }),
            ],
          }),
        ],
      }),
    );
  }

  const cellChildren: DocxModule.Paragraph[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const tokens = highlightCodeLine(line, language);
    const runs =
      tokens.length > 0
        ? tokens.map(
            (tok) =>
              new ctx.docx.TextRun({
                text: tok.text.replace(/\t/g, "  "),
                color: CODE_TOKEN_COLORS[tok.kind],
                ...(tok.kind === "comment" ? { italics: true } : {}),
                ...(tok.kind === "keyword" ? { bold: true } : {}),
              }),
          )
        : [new ctx.docx.TextRun({ text: " " })];
    const children = bookmarked(ctx.docx, i === 0 ? pendingBm : undefined, runs);
    if (i === 0) pendingBm = undefined;
    const pBreak = i === 0 && pendingBreak;
    if (i === 0) pendingBreak = false;

    cellChildren.push(
      new ctx.docx.Paragraph({
        style: "CodeBlock",
        ...(pBreak ? { pageBreakBefore: true } : {}),
        children,
      }),
    );
  }
  if (cellChildren.length === 0) {
    cellChildren.push(
      new ctx.docx.Paragraph({
        style: "CodeBlock",
        ...(pendingBreak ? { pageBreakBefore: true } : {}),
        children: [new ctx.docx.TextRun({ text: " " })],
      }),
    );
  }

  rows.push(
    new ctx.docx.TableRow({
      cantSplit: lines.length <= 28,
      children: [
        new ctx.docx.TableCell({
          width: { size: availableWidthTwip, type: ctx.docx.WidthType.DXA },
          children: cellChildren,
        }),
      ],
    }),
  );

  const table = new ctx.docx.Table({
    style: "OrbitCodeBox",
    width: { size: availableWidthTwip, type: ctx.docx.WidthType.DXA },
    columnWidths: [availableWidthTwip],
    layout: ctx.docx.TableLayoutType.FIXED,
    rows,
  });

  return [
    table,
    new ctx.docx.Paragraph({ style: "SpacerAfterTable", children: [] }),
  ];
}

export function buildNumbersStrip(
  ctx: BuildContext,
  items: Extract<Still, { is: "numbers" }>["items"],
  availableWidthTwip: number,
  bookmarkId?: string,
  pageBreakBefore?: boolean,
): DocxModule.FileChild[] {
  if (items.length === 0) return [];
  const perRow = Math.min(4, items.length);
  const colW = Math.floor(availableWidthTwip / perRow);
  const colWidths = Array.from({ length: perRow }, (_, i) =>
    i === perRow - 1 ? availableWidthTwip - colW * (perRow - 1) : colW,
  );
  const rows: DocxModule.TableRow[] = [];
  let pendingBm = bookmarkId;
  let pendingBreak = Boolean(pageBreakBefore);

  for (let start = 0; start < items.length; start += perRow) {
    const slice = items.slice(start, start + perRow);
    const cells: DocxModule.TableCell[] = [];
    for (let i = 0; i < perRow; i++) {
      const item = slice[i];
      const pBreak = pendingBreak;
      pendingBreak = false;
      const bm = pendingBm;
      pendingBm = undefined;

      const children: DocxModule.Paragraph[] = item
        ? [
            new ctx.docx.Paragraph({
              style: "NumbersValue",
              ...(pBreak ? { pageBreakBefore: true } : {}),
              children: bookmarked(ctx.docx, bm, [new ctx.docx.TextRun({ text: sanitizeXmlText(item.value) })]),
            }),
            new ctx.docx.Paragraph({
              style: "NumbersLabel",
              children: [new ctx.docx.TextRun({ text: sanitizeXmlText(item.label) })],
            }),
            ...(item.aside
              ? [
                  new ctx.docx.Paragraph({
                    style: "NumbersAside",
                    children: [new ctx.docx.TextRun({ text: sanitizeXmlText(item.aside) })],
                  }),
                ]
              : []),
          ]
        : [
            new ctx.docx.Paragraph({
              style: "BodyNoIndent",
              ...(pBreak ? { pageBreakBefore: true } : {}),
              children: [],
            }),
          ];

      cells.push(
        new ctx.docx.TableCell({
          width: { size: colWidths[i]!, type: ctx.docx.WidthType.DXA },
          children,
        }),
      );
    }
    rows.push(new ctx.docx.TableRow({ cantSplit: true, children: cells }));
  }

  const table = new ctx.docx.Table({
    style: "OrbitNumbers",
    width: { size: availableWidthTwip, type: ctx.docx.WidthType.DXA },
    columnWidths: colWidths,
    layout: ctx.docx.TableLayoutType.FIXED,
    rows,
  });

  return [
    table,
    new ctx.docx.Paragraph({ style: "SpacerAfterTable", children: [] }),
  ];
}

export function buildStateBadge(
  ctx: BuildContext,
  label: string,
  value: string,
  asOf: string | undefined,
  tone: StillStateTone | undefined,
  keepNext?: boolean,
  bookmarkId?: string,
  pageBreakBefore?: boolean,
): DocxModule.Paragraph {
  const pal = STATE_TONE_PALETTES[tone ?? "neutral"];
  const muted = normalizeHex(ctx.theme.colors.muted, "59636E");
  const runs: DocxModule.ParagraphChild[] = [
    new ctx.docx.TextRun({ text: sanitizeXmlText(label) + ": ", color: muted }),
    new ctx.docx.TextRun({ text: sanitizeXmlText(value), bold: true, color: pal.accent }),
  ];
  if (asOf) {
    runs.push(
      new ctx.docx.TextRun({
        text: "  ·  " + sanitizeXmlText(asOf),
        color: muted,
      }),
    );
  }
  const children = bookmarked(ctx.docx, bookmarkId, runs);
  return new ctx.docx.Paragraph({
    style: "StateBadge",
    border: { left: { style: ctx.docx.BorderStyle.SINGLE, size: 18, space: 10, color: pal.accent } },
    shading: { type: ctx.docx.ShadingType.CLEAR, fill: pal.bg },
    ...(keepNext ? { keepNext: true } : {}),
    ...(pageBreakBefore ? { pageBreakBefore: true } : {}),
    children,
  });
}
