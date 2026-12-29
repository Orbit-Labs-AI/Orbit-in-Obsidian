import type { ExportHostAdapter, ExportNoteRef } from "../../platform/export-adapter.ts";
import type { WordHostAdapter } from "../../platform/word-adapter.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { Still, StillDocument, StillFootnote, StillImageData } from "../../shared/still.ts";
import type { StillPaperSize } from "../../shared/still-theme.ts";
import { detectImageKind, readImageDimensions } from "./image-size.ts";
import { describeOmission, fromNote, type ExportOmission, type ExportOmissionKind, type NoteExportWays } from "./note.ts";
import { walkStill } from "./still-walk.ts";
import type { WordExportResult, WordExportWarning, WordExportWarningCode } from "./word/index.ts";

interface WordInspectionStats {
  readonly notes: number;
  readonly headings: number;
  readonly tables: number;
  readonly formulas: number;
  readonly pictures: number;
  readonly footnotes: number;
}

export interface WordInspectionResult {
  readonly doc: StillDocument;
  readonly omissions: readonly ExportOmission[];
  readonly stats: WordInspectionStats;
}

interface WordOptions {
  readonly renderDiagrams?: boolean;
  readonly orbit?: NoteExportWays["orbit"];
}

function buildNoteWays(
  note: ExportNoteRef,
  adapter: ExportHostAdapter,
  wordAdapter: WordHostAdapter,
  options?: WordOptions,
): NoteExportWays {
  const renderDiagrams = options?.renderDiagrams ?? true;
  return {
    path: note.path,
    ...(options?.orbit ? { orbit: options.orbit } : {}),
    title: note.basename,
    strictLineBreaks: adapter.getVaultConfig("strictLineBreaks") === true,
    today: () => adapter.formatDateNow().date,
    parseProperties: yaml => adapter.parseFrontmatter("---\n" + yaml + "\n---\n"),
    note: async (ref, from) => {
      const targetPath = adapter.resolveLink(ref.target, from);
      if (!targetPath) return null;
      const targetNote = adapter.getNoteByPath(targetPath);
      if (!targetNote) return null;
      const md = await adapter.readNoteMarkdown(targetNote);
      return {
        key: targetNote.path,
        title: targetNote.basename,
        tree: parse(md),
      };
    },
    picture: async ref => {
      const resolvedPath = adapter.resolveLink(ref.target, note.path) ?? ref.target;
      const bytes = await wordAdapter.readBinaryAsset(resolvedPath);
      if (!bytes || bytes.byteLength === 0) return null;
      const kind = detectImageKind(resolvedPath, bytes);
      if (!kind) return null;
      if (kind === "webp") {
        if (!renderDiagrams) return { data: { kind: "png", bytes }, width: 480, height: 300 };
        const drawn = await wordAdapter.pictureToPng?.(bytes, "image/webp");
        return drawn ? { data: { kind: "png", bytes: drawn.png }, width: drawn.width, height: drawn.height } : null;
      }
      const dims = readImageDimensions(kind, bytes);
      if (kind === "svg") {
        const svg = new TextDecoder("utf-8").decode(bytes);
        const png = renderDiagrams && wordAdapter.rasterizeSvg
          ? await wordAdapter.rasterizeSvg(svg, dims.width, dims.height)
          : null;
        const data: StillImageData = png
          ? { kind: "svg", svg, fallback: { kind: "png", bytes: png } }
          : { kind: "svg", svg };
        return { data, width: dims.width, height: dims.height };
      }
      return {
        data: { kind, bytes },
        width: dims.width,
        height: dims.height,
      };
    },
    ...(wordAdapter.renderMermaid
      ? {
          mermaid: async (source: string) => {
            if (!renderDiagrams) {
              return {
                data: { kind: "svg", svg: "<svg xmlns='http://www.w3.org/2000/svg' width='480' height='240'></svg>" },
                width: 480,
                height: 240,
                says: "Mermaid diagram",
              };
            }
            const rendered = await wordAdapter.renderMermaid!(source, note.path);
            if (!rendered) return null;
            const svgNeedsRaster = /var\(\s*--|<foreignObject\b/i.test(rendered.svg);
            const data: StillImageData = rendered.png
              ? svgNeedsRaster
                ? { kind: "png", bytes: rendered.png }
                : { kind: "svg", svg: rendered.svg, fallback: { kind: "png", bytes: rendered.png } }
              : { kind: "svg", svg: rendered.svg };
            return {
              data,
              width: rendered.width,
              height: rendered.height,
              says: "Mermaid diagram",
            };
          },
        }
      : {}),
  };
}

function mergeStillDocuments(docs: readonly StillDocument[], title?: string): StillDocument {
  if (docs.length === 0) return { meta: { ...(title ? { title } : {}) }, blocks: [] };
  if (docs.length === 1) return docs[0]!;

  const blocks: Still[] = [];
  const footnotes: StillFootnote[] = [];

  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i]!;
    const prefix = "n" + (i + 1) + "-";
    const id = (value: string) => prefix + value;
    if (i > 0) blocks.push({ is: "page-break" });
    if (doc.meta.title) {
      blocks.push({ is: "heading", level: 1, content: doc.meta.title, id: prefix + "title" });
    }
    blocks.push(...walkStill(doc.blocks, { id }));
    for (const fn of doc.footnotes ?? []) {
      footnotes.push({
        id: id(fn.id),
        blocks: walkStill(fn.blocks, { id }),
      });
    }
  }

  const first = docs[0]!;
  return {
    meta: {
      ...(title ? { title } : first.meta.title ? { title: first.meta.title } : {}),
      ...(first.meta.author ? { author: first.meta.author } : {}),
      ...(first.meta.date ? { date: first.meta.date } : {}),
      ...(first.meta.language ? { language: first.meta.language } : {}),
    },
    blocks,
    ...(footnotes.length > 0 ? { footnotes } : {}),
  };
}

export function mergeOmissions(lists: readonly (readonly ExportOmission[])[]): readonly ExportOmission[] {
  const byKind = new Map<ExportOmissionKind, { count: number; samples: string[] }>();
  for (const list of lists) {
    for (const item of list) {
      const existing = byKind.get(item.kind);
      if (!existing) {
        byKind.set(item.kind, {
          count: item.count,
          samples: [...item.samples],
        });
      } else {
        existing.count += item.count;
        for (const s of item.samples) {
          if (existing.samples.length < 5 && !existing.samples.includes(s)) existing.samples.push(s);
        }
      }
    }
  }
  return Array.from(byKind, ([kind, entry]) => describeOmission(kind, entry.count, entry.samples));
}

function countStillStats(doc: StillDocument, notes: number): WordInspectionStats {
  let headings = 0;
  let tables = 0;
  let formulas = 0;
  let pictures = 0;
  const footnotes = doc.footnotes ?? [];

  walkStill([...doc.blocks, ...footnotes.flatMap(fn => fn.blocks)], {
    block: block => {
      if (block.is === "heading") headings++;
      if (block.is === "table" || (block.is === "picture" && block.table)) tables++;
      if (block.is === "math") formulas++;
      if (block.is === "picture") pictures++;
    },
    run: run => {
      if (run.is === "math") formulas++;
      if (run.is === "picture") pictures++;
    },
  });
  return {
    notes,
    headings,
    tables,
    formulas,
    pictures,
    footnotes: footnotes.length,
  };
}

export async function inspectNotesForWord(
  files: readonly ExportNoteRef[],
  adapter: ExportHostAdapter,
  wordAdapter: WordHostAdapter,
  title?: string,
  options?: WordOptions,
): Promise<WordInspectionResult> {
  const docs: StillDocument[] = [];
  const omissionLists: (readonly ExportOmission[])[] = [];

  for (const file of files) {
    const md = await adapter.readNoteMarkdown(file);
    const ways = buildNoteWays(file, adapter, wordAdapter, options);
    const result = await fromNote(parse(md), ways);
    docs.push(result.doc);
    omissionLists.push(result.omissions);
  }

  const doc = mergeStillDocuments(docs, title);
  const omissions = mergeOmissions(omissionLists);
  return {
    doc,
    omissions,
    stats: countStillStats(doc, files.length),
  };
}

const WARNINGS: Readonly<Record<WordExportWarningCode, { readonly zh: string; readonly en: string } | null>> = {
  "math-fallback": { zh: "公式无法转换，保留为 LaTeX", en: "Formulas kept as LaTeX because Word can't show them" },
  "math-partial": { zh: "公式只有一部分能够转换", en: "Formulas converted only in part" },
  "invalid-url": { zh: "链接地址无效，只保留文字", en: "Links with an invalid address kept as text" },
  "missing-bookmark": { zh: "文档内链接找不到目标，只保留文字", en: "Links inside the document without a target kept as text" },
  "missing-footnote": { zh: "脚注标记找不到对应的脚注", en: "Footnote marks without a footnote" },
  "duplicate-footnote": { zh: "重复的脚注只保留第一条", en: "Of repeated footnotes only the first was kept" },
  "unsupported-in-footnote": { zh: "脚注中有 Word 不支持的内容", en: "Content in footnotes that Word doesn't support" },
  "svg-without-fallback": { zh: "SVG 图片在旧版 Word 中可能不显示", en: "SVG pictures that older versions of Word may not show" },
  "empty-image": { zh: "图片没有内容", en: "Pictures without content" },
  "invalid-image": { zh: "图片无法读取", en: "Pictures that could not be read" },
  "wide-table-scaled": null,
  "header-rowspan-ignored": { zh: "表头中的合并单元格已拆开", en: "Merged cells in table headers were split" },
  "table-cell-overflow": { zh: "表格的合并单元格已缩小", en: "Merged table cells were narrowed" },
  "unsupported-language-labels": null,
  "unknown-block": { zh: "有内容无法写入", en: "Content that could not be written" },
};

export function describeWarnings(warnings: readonly WordExportWarning[]): readonly { readonly zh: string; readonly en: string }[] {
  const groups = new Map<WordExportWarningCode, { count: number; readonly samples: Set<string> }>();
  for (const { code, detail } of warnings) {
    const group = groups.get(code) ?? { count: 0, samples: new Set<string>() };
    group.count++;
    if (detail && group.samples.size < 3) group.samples.add(detail.length > 60 ? detail.slice(0, 59) + "…" : detail);
    groups.set(code, group);
  }
  return Array.from(groups).flatMap(([code, { count, samples }]) => {
    const said = WARNINGS[code];
    const words = Array.from(samples);
    return said
      ? [{
          zh: said.zh + "（" + count + " 处）" + (words.length ? "：" + words.join("、") : ""),
          en: said.en + " (" + count + ")" + (words.length ? ": " + words.join(", ") : ""),
        }]
      : [];
  });
}

export async function renderStillToWordBytes(doc: StillDocument, availableFonts?: ReadonlySet<string>, paperSize?: StillPaperSize): Promise<WordExportResult> {
  const { exportWord, mergeTheme, themeForLanguage } = await import("./word/index.ts");
  const base = themeForLanguage(doc.meta.language);
  const theme = mergeTheme(base, {
    ...(paperSize ? { paper: { size: paperSize } } : {}),
    cover: { enabled: false },
    contents: { enabled: false },
    headerFooter: {
      differentFirstPage: false,
    },
  });
  return exportWord(doc, { theme, ...(availableFonts && { availableFonts }) });
}
