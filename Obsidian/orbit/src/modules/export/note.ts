import { Refusal } from "../../kernel/index.ts";
import { placeFor } from "../../shared/markdown/place.ts";
import type { Block, Heading, Inline, MarkdownTree, Mark, Span } from "../../shared/markdown/tree.ts";
import { readYaml } from "../../shared/markdown/yaml.ts";
import {
  stillTextToPlain,
  type Still,
  type StillAlign,
  type StillCell,
  type StillDocument,
  type StillLanguage,
  type StillListItem,
  type StillMeta,
  type StillRun,
  type StillText,
} from "../../shared/still.ts";
import { decodeEntities } from "./html.ts";
import { walkStill } from "./still-walk.ts";
import {
  OmissionLog,
  describeOmission,
  type ExportOmission,
  type ExportOmissionKind,
} from "./note/omissions.ts";
import {
  CALLOUT_HEAD_RE,
  IMAGE_EXT_RE,
  STANDALONE_ID_RE,
  asString,
  asStringList,
  codeBlockBody,
  computeLinePrefixSkips,
  computeTitleBase,
  decodeUriSafe,
  noteLanguage,
  flowToRuns,
  formulaBlockBody,
  formulaSpanContent,
  markRuns,
  normalizeAnchorKey,
  parsePictureAlias,
  splitFlow,
  splitTitle,
  stripVaultPath,
  trimLine,
  type EmbedPiece,
  type Flow,
} from "./note/flow.ts";
import {
  buildDocContext,
  convertHtml,
  noteComment,
  noteUnusedFootnotes,
  pictureBlock,
  recordBlockMarks,
  renderInlineRange,
  resolvePicture,
  type ConverterState,
  type DocContext,
  type FromNoteResult,
  type NoteEmbedTarget,
  type NoteExportWays,
  type ResolvedDiagram,
  type ResolvedNoteEmbed,
  type ResolvedPicture,
} from "./note/inline.ts";

export {
  describeOmission,
  noteLanguage,
  type ExportOmission,
  type ExportOmissionKind,
  type FromNoteResult,
  type NoteEmbedTarget,
  type NoteExportWays,
  type ResolvedDiagram,
  type ResolvedNoteEmbed,
  type ResolvedPicture,
};

async function resolveNoteEmbed(
  ctx: DocContext,
  state: ConverterState,
  ref: NoteEmbedTarget,
): Promise<Still[]> {
  let resolved: ResolvedNoteEmbed | null | undefined;
  if (!ref.target) {
    const selfKey = (ctx.file || "<self>") + "#" + (ref.heading ?? ref.block ?? "");
    resolved = { key: selfKey, tree: ctx.tree };
  } else if (state.ways.note) {
    try {
      resolved = await state.ways.note(ref, ctx.file);
    } catch (error) {
      if (error instanceof Refusal) throw error;
      resolved = null;
    }
  }

  if (!resolved) {
    const privateTarget = Boolean(ref.target && state.ways.privateTarget?.(ref.target, ctx.file));
    const sample = privateTarget ? undefined : ref.target ? stripVaultPath(ref.target) : ref.heading ?? ref.block ?? "";
    if (ctx.depth >= state.maxEmbedDepth) {
      state.omissions.add("embed-depth", 1, sample);
    } else {
      state.omissions.add("embed-missing", 1, sample);
    }
    return [];
  }

  const embedKey = resolved.key + (ref.heading ? "#" + normalizeAnchorKey(ref.heading) : ref.block ? "#^" + ref.block : "");
  const noteKey = resolved.key;
  if (ctx.ancestors.has(embedKey) || (!ref.heading && !ref.block && ctx.ancestors.has(noteKey))) {
    state.omissions.add("embed-cycle", 1, stripVaultPath(ref.target || resolved.key));
    return [];
  }

  if (ctx.depth >= state.maxEmbedDepth) {
    state.omissions.add("embed-depth", 1, stripVaultPath(ref.target || resolved.key));
    return [];
  }

  const nextAncestors = new Set(ctx.ancestors);
  nextAncestors.add(embedKey);
  if (!ref.heading && !ref.block) nextAncestors.add(noteKey);

  const fnPrefix = "emb" + ++state.embedSerial + "-";
  const childCtx = buildDocContext(resolved.tree, state, fnPrefix, ctx.depth + 1, nextAncestors, ref.target ? resolved.key : ctx.file);

  let targetBlocks: readonly Block[];
  if (ref.heading) {
    const wanted = normalizeAnchorKey(ref.heading);
    let found: Heading | null = null;
    for (const blk of resolved.tree.blocks()) {
      if (blk.kind === "heading" && normalizeAnchorKey(resolved.tree.plainText(blk)) === wanted) {
        found = blk;
        break;
      }
    }
    if (!found) {
      state.omissions.add("embed-missing", 1, stripVaultPath(ref.target) + "#" + ref.heading);
      return [];
    }
    const foundLoc = resolved.tree.locate(found);
    if (foundLoc.parent) {
      const siblings = foundLoc.parent.children;
      const collected: Block[] = [found];
      for (let i = foundLoc.index + 1; i < siblings.length; i++) {
        const sibling = siblings[i]!;
        if (sibling.kind === "heading" && sibling.level <= found.level) break;
        collected.push(sibling);
      }
      targetBlocks = collected;
    } else {
      const sec = resolved.tree.section(found);
      targetBlocks = resolved.tree.roots.filter(r => {
        const loc = resolved.tree.locate(r);
        return loc.from >= sec.from && loc.to <= sec.to;
      });
    }
    if (targetBlocks.length === 0) {
      state.omissions.add("embed-missing", 1, stripVaultPath(ref.target) + "#" + ref.heading);
      return [];
    }
  } else if (ref.block) {
    const matched = resolved.tree.named(ref.block);
    if (matched.length === 0) {
      state.omissions.add("embed-missing", 1, stripVaultPath(ref.target) + "#^" + ref.block);
      return [];
    }
    targetBlocks = matched;
  } else {
    targetBlocks = resolved.tree.roots.filter(b => b.kind !== "properties");
  }

  const out: Still[] = [];
  for (const blk of targetBlocks) {
    out.push(...(blk.kind === "footnote" ? await convertAll(childCtx, state, blk.children) : await convertBlock(childCtx, state, blk)));
  }
  if (!ref.heading && !ref.block) noteUnusedFootnotes(childCtx, state);
  return out;
}

function collectMarksInRange(tree: MarkdownTree, block: Block, state: ConverterState): Mark[] {
  const all: Mark[] = [...recordBlockMarks(tree, block, state)];
  let parent = tree.locate(block).parent;
  while (parent) {
    for (const m of recordBlockMarks(tree, parent, state)) all.push(m);
    parent = tree.locate(parent).parent;
  }
  return all;
}

function trailingMarkHideSpans(tree: MarkdownTree, rangeFrom: number, rangeTo: number, marks: readonly Mark[]): Span[] {
  const hidden: Span[] = [];
  for (const mark of marks) {
    if (mark.from >= rangeFrom && mark.to <= rangeTo) {
      let start = mark.from;
      while (start > rangeFrom && (tree.text[start - 1] === " " || tree.text[start - 1] === "\t")) start--;
      hidden.push({ from: start, to: mark.to });
    }
  }
  return hidden;
}

async function convertInlineBlock(
  ctx: DocContext,
  state: ConverterState,
  block: Block,
  rangeFrom: number,
  rangeTo: number,
): Promise<Flow[]> {
  const marks = collectMarksInRange(ctx.tree, block, state);
  const hidden = [
    ...computeLinePrefixSkips(ctx.tree, block),
    ...trailingMarkHideSpans(ctx.tree, rangeFrom, rangeTo, marks),
  ];
  const tokens = ctx.tree.inline(block);
  return renderInlineRange(ctx, state, rangeFrom, rangeTo, tokens, hidden, [], {});
}

async function tryStandaloneParagraphSpecial(
  ctx: DocContext,
  state: ConverterState,
  block: Block,
): Promise<Still[] | null> {
  const loc = ctx.tree.locate(block);
  const marks = collectMarksInRange(ctx.tree, block, state);
  const hidden = [
    ...computeLinePrefixSkips(ctx.tree, block),
    ...trailingMarkHideSpans(ctx.tree, loc.from, loc.to, marks),
  ];
  const tokens = ctx.tree.inline(block);

  const visibleTokens: Inline[] = [];
  const commentSpans: Span[] = [];
  for (const t of tokens) {
    if (t.kind === "comment") {
      commentSpans.push({ from: t.from, to: t.to });
    } else if (t.kind !== "emphasis" && t.kind !== "highlight") {
      visibleTokens.push(t);
    }
  }

  if (visibleTokens.length !== 1) return null;
  const sole = visibleTokens[0]!;
  const isOnlySole = (() => {
    const parts: string[] = [];
    let pos = loc.from;
    const allSkip = [...hidden, ...commentSpans, { from: sole.from, to: sole.to }].sort((a, b) => a.from - b.from);
    for (const s of allSkip) {
      if (s.from > pos) parts.push(ctx.tree.text.slice(pos, s.from));
      pos = Math.max(pos, s.to);
    }
    if (pos < loc.to) parts.push(ctx.tree.text.slice(pos, loc.to));
    return parts.join("").trim().length === 0;
  })();
  if (!isOnlySole) return null;

  const recordSkippedComments = () => {
    for (const c of commentSpans) noteComment(state, ctx.tree.text.slice(c.from, c.to));
  };

  if (sole.kind === "formula") {
    const raw = ctx.tree.text.slice(sole.from, sole.to);
    if (raw.startsWith("$$") && raw.endsWith("$$")) {
      recordSkippedComments();
      const latex = formulaSpanContent(raw);
      return latex ? [{ is: "math", latex }] : [];
    }
    return null;
  }

  if (sole.kind === "wikilink" && sole.embed) {
    recordSkippedComments();
    if (IMAGE_EXT_RE.test(sole.target)) {
      const parsedAlias = parsePictureAlias(sole.alias);
      const pic = await resolvePicture(state, ctx.file, sole.target, parsedAlias.alt, parsedAlias.width, parsedAlias.height);
      return pic ? [pictureBlock(pic)] : [];
    }
    return resolveNoteEmbed(ctx, state, sole);
  }

  if ((sole.kind === "link" || sole.kind === "reference") && sole.embed) {
    let address: string | null = null;
    if (sole.kind === "link") address = sole.address;
    else address = ctx.linkDefs.get(sole.reference.trim().toLowerCase())?.address ?? null;
    if (address === null) return null;
    recordSkippedComments();
    const { alt, width, height } = parsePictureAlias(decodeEntities(sole.label));
    const pic = await resolvePicture(state, ctx.file, decodeUriSafe(decodeEntities(address)), alt, width, height);
    return pic ? [pictureBlock(pic)] : [];
  }

  return null;
}

function makeStillList(ordered: boolean, items: readonly StillListItem[]): Extract<Still, { is: "list" }> {
  const firstNumber = items[0]?.number;
  return {
    is: "list",
    ordered,
    ...(ordered && firstNumber !== undefined && firstNumber !== 1 ? { start: firstNumber } : {}),
    items,
  };
}

async function convertAll(ctx: DocContext, state: ConverterState, blocks: readonly Block[]): Promise<Still[]> {
  const out: Still[] = [];
  for (const block of blocks) out.push(...(await convertBlock(ctx, state, block)));
  return out;
}

type ItemBlock = Extract<Block, { kind: "item" }>;

async function convertItems(ctx: DocContext, state: ConverterState, children: readonly ItemBlock[]): Promise<Extract<Still, { is: "list" }>> {
  const items: StillListItem[] = [];
  const ordered = children.some(child => child.number !== null);

  for (const child of children) {
    recordBlockMarks(ctx.tree, child, state);
    const cancelled = child.checkbox === "-";
    const ticked = child.checkbox === null || cancelled ? undefined : child.checkbox.toLowerCase() === "x";
    const itemId = ctx.blockIds.get(child);
    let content: StillText = "";
    let rest = child.children;
    const childBlocks: Still[] = [];

    const first = child.children[0];
    if (first?.kind === "paragraph") {
      const loc = ctx.tree.locate(first);
      const parts = splitFlow(await convertInlineBlock(ctx, state, first, loc.from, loc.to));
      const words = Array.isArray(parts[0]) ? parts.shift() : undefined;
      if (Array.isArray(words)) content = cancelled ? markRuns(words, "struck") : words;
      childBlocks.push(...partsToBlocks(parts));
      rest = child.children.slice(1);
    }
    childBlocks.push(...(await convertAll(ctx, state, rest)));

    items.push({
      content,
      ...(itemId ? { id: itemId } : {}),
      ...(childBlocks.length > 0 ? { blocks: childBlocks } : {}),
      ...(child.number !== null ? { number: child.number } : {}),
      ...(ticked !== undefined ? { ticked } : {}),
    });
  }

  return makeStillList(ordered, items);
}

function partsToBlocks(parts: readonly (EmbedPiece | StillRun[])[]): Still[] {
  return parts.flatMap(part => (Array.isArray(part) ? [{ is: "paragraph" as const, content: part }] : part.blocks));
}

async function convertTable(
  ctx: DocContext,
  state: ConverterState,
  table: Extract<Block, { kind: "table" }>,
  only?: Block,
): Promise<Still[]> {
  const rows = table.children.filter((c): c is Extract<Block, { kind: "row" }> => c.kind === "row");
  const headerRow = rows.find(r => r.header) ?? rows[0];
  if (!headerRow) return [];

  const convertRow = async (row: Block): Promise<StillCell[]> => {
    const out: StillCell[] = [];
    for (const cell of row.children) out.push(await convertCell(ctx, state, cell));
    return out;
  };

  const head = await convertRow(headerRow);
  const body: StillCell[][] = [];
  for (const row of rows) if (row !== headerRow && (!only || row === only)) body.push(await convertRow(row));

  const colCount = Math.max(head.length, table.align.length, ...body.map(r => r.length));
  if (colCount === 0) return [];
  for (const row of [head, ...body]) while (row.length < colCount) row.push("");
  const align: StillAlign[] = Array.from({ length: colCount }, (_, i) => table.align[i] ?? "left");
  const blockId = ctx.blockIds.get(table);
  return [{ is: "table", head, align, rows: body, ...(blockId ? { id: blockId } : {}) }];
}

async function convertCell(ctx: DocContext, state: ConverterState, cell: Block): Promise<StillText> {
  const loc = ctx.tree.locate(cell);
  const runs = trimLine(flowToRuns(await convertInlineBlock(ctx, state, cell, loc.from, loc.to)));
  return runs.length > 0 ? runs : "";
}

async function convertBlock(ctx: DocContext, state: ConverterState, block: Block): Promise<Still[]> {
  const { tree } = ctx;
  recordBlockMarks(tree, block, state);

  switch (block.kind) {
    case "properties":
    case "linkDefinition":
    case "footnote":
      return [];

    case "comment": {
      state.omissions.add("comment");
      return [];
    }

    case "rule":
      return [{ is: "rule" }];

    case "heading": {
      const titleBase = computeTitleBase(tree, block);
      const { title, below } = splitTitle(await convertInlineBlock(ctx, state, block, titleBase, titleBase + block.title.length));
      const level = Math.max(1, Math.min(6, block.level)) as 1 | 2 | 3 | 4 | 5 | 6;
      const id = ctx.headingIds.get(block);
      return title.length > 0 ? [{ is: "heading", level, content: title, ...(id ? { id } : {}) }, ...below] : below;
    }

    case "paragraph": {
      const loc = tree.locate(block);
      const rawTrim = tree.text.slice(loc.from, loc.to).trim();
      if (STANDALONE_ID_RE.test(rawTrim)) {
        state.omissions.add("block-id");
        return [];
      }
      const special = await tryStandaloneParagraphSpecial(ctx, state, block);
      if (special !== null) return special;

      const blocks = partsToBlocks(splitFlow(await convertInlineBlock(ctx, state, block, loc.from, loc.to)));
      const blockId = ctx.blockIds.get(block);
      const [first, ...rest] = blocks;
      return first && blockId ? [{ ...first, id: blockId }, ...rest] : blocks;
    }

    case "list": {
      const items = block.children.filter((child): child is ItemBlock => child.kind === "item");
      const list = await convertItems(ctx, state, items);
      const blockId = ctx.blockIds.get(block);
      return [blockId ? { ...list, id: blockId } : list];
    }

    case "item":
      return [await convertItems(ctx, state, [block])];

    case "table":
      return convertTable(ctx, state, block);

    case "row": {
      const table = tree.locate(block).parent;
      return table?.kind === "table" ? convertTable(ctx, state, table, block) : [];
    }

    case "cell":
      return [{ is: "paragraph", content: await convertCell(ctx, state, block) }];

    case "quote": {
      const blocks = await convertAll(ctx, state, block.children);
      return blocks.length > 0 ? [{ is: "quote", blocks }] : [];
    }

    case "callout": {
      const titleBase = computeTitleBase(tree, block);
      const { title, below } = splitTitle(
        block.title ? await convertInlineBlock(ctx, state, block, titleBase, titleBase + block.title.length) : [],
      );
      const blocks = [...below, ...(await convertAll(ctx, state, block.children))];
      return [
        {
          is: "callout",
          kind: block.type,
          ...(title.length > 0 ? { title } : {}),
          blocks,
          ...(block.fold === "-" ? { folded: true } : {}),
        },
      ];
    }

    case "code": {
      const body = codeBlockBody(tree, block);
      const info = block.info.trim();
      const lang = info.split(/\s+/)[0]?.toLowerCase() ?? "";

      if (lang === "mermaid" || lang === "heatmap") {
        const draw = async (): Promise<Still> => {
          const source: Still = { is: "code", code: body, language: lang };
          try {
            const drawn = await state.ways.diagram?.(lang, body);
            return drawn ? { is: "picture", data: drawn.data, widthPx: drawn.width, heightPx: drawn.height, says: drawn.says } : source;
          } catch {
            return source;
          }
        };
        if (state.ways.later) return [state.ways.later(draw)];
        const block = await draw();
        if (block.is === "code") state.omissions.add("diagram-fallback");
        return [block];
      }

      if (lang === "orbit" || lang.startsWith("orbit-")) {
        if (state.ways.orbit) {
          try {
            const frozen = await state.ways.orbit({ info, source: body, file: ctx.file, at: placeFor(ctx.tree, block) });
            if (frozen) {
              return Array.isArray(frozen) ? [...frozen] : [frozen as Still];
            }
          } catch {
          }
        }
        state.omissions.add("orbit-block-fallback", 1, info || "orbit");
        return [];
      }

      return [
        {
          is: "code",
          code: body,
          ...(lang ? { language: lang } : {}),
        },
      ];
    }

    case "formula": {
      const latex = formulaBlockBody(tree, block);
      return latex ? [{ is: "math", latex }] : [];
    }

    case "html":
      return convertHtml(ctx, state, tree.source(block));

    default:
      return block satisfies never;
  }
}

export function repeatsTitle(title: string | undefined, heading: string): boolean {
  return !!title && normalizeAnchorKey(heading) === normalizeAnchorKey(title);
}

export async function fromNote(tree: MarkdownTree, ways: NoteExportWays = {}): Promise<FromNoteResult> {
  const omissions = new OmissionLog();
  let propMap: Record<string, unknown> = {};

  if (tree.properties) {
    const yamlBody = tree.text.slice(tree.properties.body.from, tree.properties.body.to);
    const parsed = readYaml(yamlBody);
    propMap = parsed.ok ? parsed.values : {};
    omissions.add("properties", Math.max(1, tree.properties.keys.length));
  }

  const state: ConverterState = {
    ways,
    omissions,
    maxEmbedDepth: ways.maxEmbedDepth ?? 4,
    footnotes: [],
    emittedFootnoteIds: new Set<string>(),
    referencedFootnotes: [],
    inlineFootnoteSerial: 0,
    headingSerial: 0,
    embedSerial: 0,
    countedMarkOffsets: new WeakMap<MarkdownTree, Set<number>>(),
    resolveEmbed: (embedCtx, ref) => resolveNoteEmbed(embedCtx, state, ref),
  };

  const rootAncestors = new Set<string>();
  if (ways.path) rootAncestors.add(ways.path);
  const ctx = buildDocContext(tree, state, "", 0, rootAncestors, ways.path ?? "");

  const blocks = await convertAll(ctx, state, tree.roots);
  noteUnusedFootnotes(ctx, state);

  for (const ref of state.referencedFootnotes) {
    const fnCtx: DocContext = {
      file: ref.file, tree: ref.tree,
      linkDefs: ref.linkDefs,
      footnoteDefs: new Map(),
      anchors: ref.anchors,
      headingIds: new Map(),
      blockIds: new Map(),
      fnPrefix: ref.fnPrefix,
      depth: 0,
      ancestors: rootAncestors,
    };
    const fnBlocks = await convertAll(fnCtx, state, ref.block.children);
    state.footnotes[ref.index] = {
      id: ref.id,
      blocks: fnBlocks.length > 0 ? fnBlocks : [{ is: "paragraph", content: "" }],
    };
  }

  let bodySample = "";
  walkStill(blocks, { run: run => { if (run.is === "text") bodySample += run.text + " "; } });

  const titleFromProp = asString(propMap["title"]);
  const title = titleFromProp ?? ways.title;
  const language: StillLanguage = ways.language ?? noteLanguage((title ?? "") + " " + bodySample, propMap["language"] ?? propMap["lang"]);
  const isZh = language.toLowerCase().startsWith("zh");

  const authorList = asStringList(propMap["author"] ?? propMap["authors"]);
  const author = authorList ? authorList.join(isZh ? "、" : ", ") : undefined;
  const date = asString(propMap["date"] ?? propMap["updated"] ?? propMap["created"]) ?? ways.today?.();
  const subtitle = asString(propMap["subtitle"]);
  const summary = asString(propMap["summary"] ?? propMap["description"] ?? propMap["abstract"]);
  const subject = asString(propMap["subject"]);
  const keywords = asStringList(propMap["keywords"]);

  const first = blocks[0];
  if (first?.is === "heading" && first.level === 1 && repeatsTitle(title, stillTextToPlain(first.content))) {
    blocks.shift();
  }

  const meta: StillMeta = {
    ...(title ? { title } : {}),
    ...(subtitle ? { subtitle } : {}),
    ...(author ? { author } : {}),
    ...(date ? { date } : {}),
    language,
    ...(subject ? { subject } : {}),
    ...(keywords ? { keywords } : {}),
    ...(summary ? { summary } : {}),
  };

  const doc: StillDocument = {
    meta,
    blocks,
    ...(state.footnotes.length > 0 ? { footnotes: state.footnotes } : {}),
  };

  return {
    doc,
    omissions: omissions.list(),
  };
}
