import { Refusal } from "../../../kernel/index.ts";
import type { Block, Heading, Inline, MarkdownTree, Mark, Span } from "../../../shared/markdown/tree.ts";
import {
  stillRunsToPlain,
  type Still,
  type StillDocument,
  type StillFootnote,
  type StillImageData,
  type StillLanguage,
  type StillRun,
  type StillText,
} from "../../../shared/still.ts";
import {
  closingTag,
  decodeEntities,
  dropsContent,
  htmlMark,
  losesNothing,
  scanHtml,
  startsLine,
  type HtmlMark,
  type HtmlPiece,
  type HtmlTag,
} from "../html.ts";
import type { ExportOmission, OmissionLog } from "./omissions.ts";
import {
  EXTERNAL_URL_RE,
  IMAGE_EXT_RE,
  ORBIT_COMMENT_RE,
  PRIVATE_SCHEME_RE,
  SAFE_SCHEME_RE,
  codeSpanContent,
  collectFootnoteDefinitions,
  collectLinkDefinitions,
  decodeUriSafe,
  flowToRuns,
  formulaSpanContent,
  makeTextRun,
  normalizeAnchorKey,
  parsePictureAlias,
  pictureName,
  privateAddressName,
  pushText,
  safePrivateLinkWords,
  scalePictureDimensions,
  stripVaultPath,
  tidyFlow,
  trimLine,
  type Flow,
  type LinkDef,
  type PlacedPicture,
  type TextMarks,
} from "./flow.ts";

export interface NoteEmbedTarget {
  readonly target: string;
  readonly heading: string | null;
  readonly block: string | null;
  readonly alias: string | null;
}

export interface ResolvedNoteEmbed {
  readonly key: string;
  readonly title?: string;
  readonly tree: MarkdownTree;
}

export interface ResolvedPicture {
  readonly data: StillImageData;
  readonly width: number;
  readonly height: number;
  readonly says?: string;
}

export interface ResolvedDiagram {
  readonly data: StillImageData;
  readonly width: number;
  readonly height: number;
  readonly says: string;
}

export interface NoteExportWays {
  readonly path?: string;
  readonly title?: string;
  readonly language?: StillLanguage;
  readonly today?: () => string;
  readonly maxEmbedDepth?: number;
  readonly strictLineBreaks?: boolean;
  readonly note?: (
    ref: NoteEmbedTarget, from: string,
  ) => ResolvedNoteEmbed | null | undefined | Promise<ResolvedNoteEmbed | null | undefined>;
  readonly privateTarget?: (target: string, from: string) => boolean;
  readonly picture?: (ref: {
    readonly target: string;
    readonly alt: string;
    readonly width?: number;
    readonly height?: number;
  }, from: string) => ResolvedPicture | null | undefined | Promise<ResolvedPicture | null | undefined>;
  readonly diagram?: (language: string, source: string) => ResolvedDiagram | null | Promise<ResolvedDiagram | null>;
  /** Gives a block that stands for a drawing which is made only once somebody sees it. */
  readonly later?: (draw: () => Promise<Still>) => Still;
  readonly orbit?: (spec: {
    readonly file: string;
    readonly at: string;
    readonly info: string;
    readonly source: string;
  }) => readonly Still[] | Still | null | undefined | Promise<readonly Still[] | Still | null | undefined>;
}

export interface FromNoteResult {
  readonly doc: StillDocument;
  readonly omissions: readonly ExportOmission[];
}


export interface ConverterState {
  readonly ways: NoteExportWays;
  readonly omissions: OmissionLog;
  readonly maxEmbedDepth: number;
  readonly footnotes: StillFootnote[];
  readonly emittedFootnoteIds: Set<string>;
  readonly referencedFootnotes: { index: number; id: string; block: Extract<Block, { kind: "footnote" }>; file: string; tree: MarkdownTree; linkDefs: Map<string, LinkDef>; anchors: Map<string, string>; fnPrefix: string }[];
  inlineFootnoteSerial: number;
  headingSerial: number;
  embedSerial: number;
  readonly countedMarkOffsets: WeakMap<MarkdownTree, Set<number>>;
  readonly resolveEmbed: (ctx: DocContext, ref: NoteEmbedTarget) => Promise<Still[]>;
}

export function recordBlockMarks(tree: MarkdownTree, block: Block, state: ConverterState): readonly Mark[] {
  const marks = tree.marks(block);
  if (marks.length === 0) return marks;
  let seen = state.countedMarkOffsets.get(tree);
  if (!seen) {
    seen = new Set<number>();
    state.countedMarkOffsets.set(tree, seen);
  }
  for (const m of marks) {
    if (seen.has(m.from)) continue;
    seen.add(m.from);
    if (m.kind === "id") state.omissions.add("block-id");
    else state.omissions.add("orbit-mark");
  }
  return marks;
}

export interface DocContext {
  readonly file: string;
  readonly tree: MarkdownTree;
  readonly linkDefs: Map<string, LinkDef>;
  readonly footnoteDefs: Map<string, Extract<Block, { kind: "footnote" }>>;
  readonly anchors: Map<string, string>;
  readonly headingIds: Map<Heading, string>;
  readonly blockIds: Map<Block, string>;
  readonly fnPrefix: string;
  readonly depth: number;
  readonly ancestors: ReadonlySet<string>;
}

export function buildDocContext(
  tree: MarkdownTree,
  state: ConverterState,
  fnPrefix: string,
  depth: number,
  ancestors: ReadonlySet<string>,
  file: string,
): DocContext {
  const linkDefs = collectLinkDefinitions(tree);
  const footnoteDefs = collectFootnoteDefinitions(tree);
  const anchors = new Map<string, string>();
  const headingIds = new Map<Heading, string>();
  const blockIds = new Map<Block, string>();

  for (const block of tree.blocks()) {
    if (block.kind === "heading") {
      const id = "h-" + ++state.headingSerial;
      headingIds.set(block, id);
      const plain = tree.plainText(block).trim();
      if (plain) {
        const key = normalizeAnchorKey(plain);
        if (!anchors.has(key)) anchors.set(key, id);
      }
      for (const mark of tree.marks(block)) {
        if (mark.kind === "id" && !anchors.has("^" + mark.value)) {
          anchors.set("^" + mark.value, id);
        }
      }
    } else {
      let id: string | undefined;
      for (const mark of tree.marks(block)) {
        if (mark.kind === "id") {
          if (!id) {
            id = "b-" + ++state.headingSerial;
            blockIds.set(block, id);
          }
          if (!anchors.has("^" + mark.value)) {
            anchors.set("^" + mark.value, id);
          }
        }
      }
    }
  }

  return { tree, file, linkDefs, footnoteDefs, anchors, headingIds, blockIds, fnPrefix, depth, ancestors };
}

export function noteUnusedFootnotes(ctx: DocContext, state: ConverterState): void {
  for (const [label, block] of ctx.footnoteDefs) {
    if (state.emittedFootnoteIds.has(ctx.fnPrefix + label)) continue;
    state.omissions.add("footnote-unused", 1, ctx.tree.source(block).replace(/^\[\^[^\]]*\]:/, ""));
  }
}


function delimiterLength(tok: Inline): number {
  if (tok.kind === "highlight") return 2;
  if (tok.kind === "emphasis") return tok.style === "italic" ? 1 : 2;
  return 0;
}

function markForInline(tok: Inline): keyof TextMarks | null {
  if (tok.kind === "highlight") return "highlight";
  if (tok.kind === "emphasis") {
    if (tok.style === "bold") return "bold";
    if (tok.style === "italic") return "italic";
    return "struck";
  }
  return null;
}

type StyledSpan = { readonly from: number; readonly to: number; readonly mark: keyof TextMarks };

type Atom = Inline | HtmlPiece;

function atomsBetween(
  tree: MarkdownTree,
  tokens: readonly Inline[],
  from: number,
  to: number,
): { readonly atoms: readonly Atom[]; readonly marks: readonly Inline[] } {
  const isMark = (token: Inline) => token.kind === "emphasis" || token.kind === "highlight";
  const inside = tokens.filter(token => token.from >= from && token.to <= to);
  const pieces = scanHtml(tree.text.slice(from, to), "line").map(piece => ({ ...piece, from: piece.from + from, to: piece.to + from }));
  const candidates: Atom[] = [...inside.filter(token => !isMark(token)), ...pieces].sort((a, b) => a.from - b.from || b.to - a.to);

  const atoms: Atom[] = [];
  for (const atom of candidates) {
    if (atom.from >= (atoms.at(-1)?.to ?? from)) atoms.push(atom);
  }
  const tags = atoms.filter(atom => atom.kind === "tag" && "closing" in atom);
  const cutsTag = (at: number) => tags.some(tag => at >= tag.from && at < tag.to);
  return { atoms, marks: inside.filter(token => isMark(token) && !cutsTag(token.from) && !cutsTag(token.to - 1)) };
}

const isTag = (atom: Atom | undefined): atom is HtmlTag => atom?.kind === "tag" && "closing" in atom;

function tagSpans(atoms: readonly Atom[], end: number): StyledSpan[] {
  const spans: StyledSpan[] = [];
  const open: { readonly from: number; readonly mark: HtmlMark }[] = [];
  for (const tag of atoms.filter(isTag)) {
    const mark = htmlMark(tag.name);
    if (!mark) continue;
    if (!tag.closing) {
      open.push({ from: tag.to, mark });
      continue;
    }
    const index = open.map(item => item.mark).lastIndexOf(mark);
    if (index >= 0) spans.push({ ...open.splice(index, 1)[0]!, to: tag.from });
  }
  return [...spans, ...open.map(item => ({ ...item, to: end }))];
}

export function noteComment(state: ConverterState, raw: string): void {
  state.omissions.add(ORBIT_COMMENT_RE.test(raw) ? "orbit-mark" : raw.startsWith("<!--") ? "html-comment" : "comment");
}

function linkRuns(
  ctx: DocContext,
  state: ConverterState,
  address: string,
  title: string | null,
  runs: readonly StillRun[],
): StillRun[] {
  if (address.startsWith("#")) {
    const to = ctx.anchors.get(normalizeAnchorKey(decodeUriSafe(address.slice(1))));
    return to ? [{ is: "link", to, internal: true, runs }] : [...runs];
  }
  if (SAFE_SCHEME_RE.test(address)) return [{ is: "link", to: address, runs, ...(title ? { title } : {}) }];
  state.omissions.add("vault-link");
  return [...runs];
}

function pictureRun(picture: PlacedPicture): Extract<StillRun, { is: "picture" }> {
  return { is: "picture", data: picture.data, widthPx: picture.width, heightPx: picture.height, says: picture.says };
}

export function pictureBlock(picture: PlacedPicture): Still {
  return { ...pictureRun(picture), ...(picture.caption ? { caption: picture.caption } : {}) };
}

function resolveHtmlPicture(state: ConverterState, from: string, tag: HtmlTag): Promise<PlacedPicture | null> {
  const size = (name: string) => Number.parseInt(tag.attributes.get(name) ?? "", 10) || undefined;
  return resolvePicture(
    state, from,
    decodeUriSafe(tag.attributes.get("src") ?? ""),
    tag.attributes.get("alt") ?? "",
    size("width"),
    size("height"),
  );
}

export async function renderInlineRange(
  ctx: DocContext,
  state: ConverterState,
  rangeFrom: number,
  rangeTo: number,
  allTokens: readonly Inline[],
  hiddenSpans: readonly Span[],
  styledSpans: readonly StyledSpan[],
  baseMarks: TextMarks,
): Promise<Flow[]> {
  const { tree } = ctx;
  const flow: Flow[] = [];
  const { atoms, marks } = atomsBetween(tree, allTokens, rangeFrom, rangeTo);

  const localHidden: Span[] = hiddenSpans
    .filter(s => s.to > rangeFrom && s.from < rangeTo)
    .map(s => ({ from: Math.max(rangeFrom, s.from), to: Math.min(rangeTo, s.to) }));
  const localStyled: StyledSpan[] = [
    ...styledSpans.filter(s => s.to > rangeFrom && s.from < rangeTo),
    ...tagSpans(atoms, rangeTo),
  ];

  for (const token of marks) {
    const width = delimiterLength(token);
    const mark = markForInline(token);
    if (width === 0 || !mark) continue;
    localHidden.push({ from: token.from, to: token.from + width }, { from: token.to - width, to: token.to });
    if (token.from + width < token.to - width) {
      localStyled.push({ from: token.from + width, to: token.to - width, mark });
    }
  }

  const marksAt = (pos: number): TextMarks => {
    const active = localStyled.filter(s => pos >= s.from && pos < s.to).map(s => [s.mark, true] as const);
    return { ...baseMarks, ...Object.fromEntries(active) };
  };

  const renderInside = async (from: number, to: number, base: TextMarks) =>
    flowToRuns(await renderInlineRange(ctx, state, from, to, allTokens, localHidden, localStyled, base));

  const emitGap = (gapFrom: number, gapTo: number) => {
    if (gapFrom >= gapTo) return;
    const cuts = new Set<number>([gapFrom, gapTo]);
    for (const span of [...localHidden, ...localStyled]) {
      for (const at of [span.from, span.to]) if (at > gapFrom && at < gapTo) cuts.add(at);
    }
    const points = Array.from(cuts).sort((a, b) => a - b);
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]!;
      const b = points[i + 1]!;
      if (localHidden.some(h => a >= h.from && b <= h.to)) continue;
      pushText(tree.text.slice(a, b), marksAt(a), state.ways.strictLineBreaks ?? false, flow);
    }
  };

  const renderTag = async (tag: HtmlTag): Promise<number> => {
    const end = closingTag(atoms.filter(isTag), atoms.filter(isTag).indexOf(tag));
    if (tag.closing) {
      if (startsLine(tag.name)) startLine();
    } else if (tag.name === "br") {
      flow.push({ is: "break" });
    } else if (tag.name === "img") {
      const picture = await resolveHtmlPicture(state, ctx.file, tag);
      if (picture) flow.push(pictureRun(picture));
    } else if (tag.name === "a" && end && tag.attributes.has("href")) {
      const inner = await renderInside(tag.to, end.from, marksAt(tag.from));
      flow.push(...linkRuns(ctx, state, tag.attributes.get("href")!, tag.attributes.get("title") ?? null, inner));

      return end.to;
    } else if (startsLine(tag.name)) {
      startLine();
    } else if (!losesNothing(tag.name)) {
      const to = dropsContent(tag.name) && end ? end.to : tag.to;
      state.omissions.add("html-omitted", 1, tree.text.slice(tag.from, to));
      return to;
    }
    return tag.to;
  };

  const startLine = () => {
    if (flow.length > 0 && flow.at(-1)!.is !== "break") flow.push({ is: "break" });
  };

  const renderToken = async (tok: Inline): Promise<void> => {
    const activeMarks = marksAt(tok.from);
    const source = tree.text.slice(tok.from, tok.to);
    switch (tok.kind) {
      case "emphasis":
      case "highlight":
        return;
      case "comment":
        noteComment(state, source);
        return;
      case "code":
        flow.push(makeTextRun(codeSpanContent(source), { ...activeMarks, code: true }));
        return;
      case "formula": {
        const latex = formulaSpanContent(source);
        if (latex) flow.push({ is: "math", latex });
        return;
      }
      case "tag":
        flow.push(makeTextRun("#" + tok.name, activeMarks));
        return;
      case "address": {
        if (PRIVATE_SCHEME_RE.test(tok.address)) {
          state.omissions.add("vault-link");
          const name = privateAddressName(tok.address);
          if (name) flow.push(makeTextRun(name, activeMarks));
          return;
        }
        const to = tok.address.startsWith("www.") ? "https://" + tok.address : tok.address;
        flow.push({ is: "link", to, runs: [makeTextRun(tok.address, activeMarks)] });
        return;
      }
      case "footnote":
        flow.push(tok.inline ? await inlineFootnote(tok) : namedFootnote(tok, source, activeMarks));
        return;
      case "wikilink":
        await renderWikilink(tok, activeMarks);
        return;
      case "link":
        await renderLink(tok, tok.address, tok.title, activeMarks);
        return;
      case "reference": {
        const def = ctx.linkDefs.get(tok.reference.trim().toLowerCase());
        if (def) await renderLink(tok, def.address, def.title, activeMarks);
        else flow.push(makeTextRun(source, activeMarks));
        return;
      }
      default:
        return tok satisfies never;
    }
  };

  const inlineFootnote = async (tok: Extract<Inline, { kind: "footnote" }>): Promise<StillRun> => {
    const id = "inline-" + ++state.inlineFootnoteSerial;
    const index = state.footnotes.length;
    state.emittedFootnoteIds.add(id);
    state.footnotes.push({ id, blocks: [] });
    const inner = trimLine(await renderInside(tok.from + 2, tok.to - 1, {}));
    state.footnotes[index] = {
      id,
      blocks: [{ is: "paragraph", content: inner.length > 0 ? inner : [{ is: "text", text: tok.label }] }],
    };
    return { is: "footnote", id };
  };

  const namedFootnote = (tok: Extract<Inline, { kind: "footnote" }>, source: string, activeMarks: TextMarks): StillRun => {
    const id = ctx.fnPrefix + tok.label;
    const def = ctx.footnoteDefs.get(tok.label);
    if (!def) return makeTextRun(source, activeMarks);
    if (!state.emittedFootnoteIds.has(id)) {
      const index = state.footnotes.length;
      state.emittedFootnoteIds.add(id);
      state.footnotes.push({ id, blocks: [] });
      state.referencedFootnotes.push({
        index,
        id,
        block: def,
        file: ctx.file, tree: ctx.tree,
        linkDefs: ctx.linkDefs,
        anchors: ctx.anchors,
        fnPrefix: ctx.fnPrefix,
      });
    }
    return { is: "footnote", id };
  };

  const renderWikilink = async (tok: Extract<Inline, { kind: "wikilink" }>, activeMarks: TextMarks): Promise<void> => {
    if (tok.embed && IMAGE_EXT_RE.test(tok.target)) {
      const { alt, width, height } = parsePictureAlias(tok.alias);
      const picture = await resolvePicture(state, ctx.file, tok.target, alt, width, height);
      if (picture) flow.push(pictureRun(picture));
      return;
    }
    if (tok.embed) {
      flow.push({ is: "embed", name: embedName(tok), blocks: await state.resolveEmbed(ctx, tok) });
      return;
    }
    if (!tok.target) {
      const anchorKey = tok.block ? "^" + tok.block : tok.heading ? normalizeAnchorKey(tok.heading) : "";
      const words = tok.alias ?? tok.heading ?? (tok.block ? "^" + tok.block : "");
      const to = anchorKey ? ctx.anchors.get(anchorKey) : undefined;
      if (!words) return;
      const run = makeTextRun(words, activeMarks);
      flow.push(to ? { is: "link", to, internal: true, runs: [run] } : run);
      return;
    }
    const name = stripVaultPath(tok.target);
    if (state.ways.privateTarget?.(tok.target, ctx.file)) {
      const keep = safePrivateLinkWords(tok.alias, tok.target);
      state.omissions.add("vault-link");
      if (keep) flow.push(makeTextRun(keep, activeMarks));
      return;
    }
    const words = tok.alias?.trim() || (tok.heading ? name + " > " + tok.heading : name);
    state.omissions.add("vault-link");
    if (words) flow.push(makeTextRun(words, activeMarks));
  };

  const renderLink = async (
    tok: Extract<Inline, { kind: "link" | "reference" }>,
    source: string,
    title: string | null,
    activeMarks: TextMarks,
  ): Promise<void> => {
    const address = decodeEntities(source);
    if (tok.embed) {
      const { alt, width, height } = parsePictureAlias(decodeEntities(tok.label));
      const picture = await resolvePicture(state, ctx.file, decodeUriSafe(address), alt, width, height);
      if (picture) flow.push(pictureRun(picture));
      return;
    }
    const labelFrom = tok.from + 1;
    const inner = await renderInside(labelFrom, labelFrom + tok.label.length, activeMarks);
    const fallback = EXTERNAL_URL_RE.test(address)
      ? address
      : PRIVATE_SCHEME_RE.test(address)
        ? privateAddressName(address)
        : stripVaultPath(decodeUriSafe(address));
    if (!EXTERNAL_URL_RE.test(address) && !address.startsWith("#") && state.ways.privateTarget?.(decodeUriSafe(address), ctx.file)) {
      const words = safePrivateLinkWords(stillRunsToPlain(inner), decodeUriSafe(address));
      state.omissions.add("vault-link");
      if (words) flow.push(...inner);
      return;
    }
    const runs = inner.length > 0 ? inner : fallback ? [makeTextRun(fallback, activeMarks)] : [];
    flow.push(...linkRuns(ctx, state, address, title, runs));
  };

  let cursor = rangeFrom;
  for (const atom of atoms) {
    if (atom.from < cursor) continue;
    emitGap(cursor, atom.from);
    cursor = atom.to;
    if (isTag(atom)) cursor = await renderTag(atom);
    else if (atom.kind === "html-comment") noteComment(state, tree.text.slice(atom.from, atom.to));
    else await renderToken(atom as Inline);
  }
  emitGap(cursor, rangeTo);
  return tidyFlow(flow);
}

const TITLE_LEVELS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;

export async function convertHtml(ctx: DocContext, state: ConverterState, raw: string): Promise<Still[]> {
  const out: Still[] = [];
  const pieces = scanHtml(raw, "block");
  const open: { readonly tag: HtmlTag; items: number }[] = [];
  const placed = new Map<StillRun, PlacedPicture>();
  let line: StillRun[] = [];
  let lead = "";
  let cells = 0;

  const innermost = (...names: readonly string[]) => open.filter(item => names.includes(item.tag.name)).at(-1);
  const endLine = () => {
    const content = trimLine(tidyFlow(line).filter(piece => piece.is !== "embed"));
    line = [];
    const first = content[0];
    if (!first) return;
    const level = TITLE_LEVELS.findIndex(name => innermost(name)) + 1;
    const picture = content.length === 1 ? placed.get(first) : undefined;
    const align = open.map(({ tag }) =>
      tag.name === "center" ? "center" : tag.attributes.get("align") ?? /text-align:\s*(\w+)/i.exec(tag.attributes.get("style") ?? "")?.[1],
    ).filter(value => value === "left" || value === "center" || value === "right").at(-1);
    if (picture) out.push(pictureBlock(picture));
    else if (level > 0) out.push({ is: "heading", level: level as 1 | 2 | 3 | 4 | 5 | 6, content });
    else out.push({ is: "paragraph", content, ...(align ? { align } : {}) });
  };
  const pushRuns = (runs: readonly StillRun[]) => {
    if (lead) line.push({ is: "text", text: lead });
    lead = "";
    const href = innermost("a")?.tag.attributes.get("href");
    line.push(...(href ? linkRuns(ctx, state, href, null, runs) : runs));
  };
  const pushWords = (words: string) => {
    const said = words.replace(/[ \t\r\n\f]+/g, " ");
    if (!said.trim() && line.length === 0) return;
    const marks = open.flatMap(({ tag }) => htmlMark(tag.name) ?? (tag.name === "summary" || tag.name === "th" ? "bold" : []));
    pushRuns([makeTextRun(decodeEntities(said), Object.fromEntries(marks.map(mark => [mark, true])))]);
  };

  let cursor = 0;
  for (const [index, piece] of pieces.entries()) {
    if (piece.from < cursor) continue;
    pushWords(raw.slice(cursor, piece.from));
    cursor = piece.to;
    if (piece.kind === "html-comment") {
      noteComment(state, raw.slice(piece.from, piece.to));
      continue;
    }
    if (startsLine(piece.name)) endLine();
    if (piece.closing) {
      const at = open.map(item => item.tag.name).lastIndexOf(piece.name);
      if (at >= 0) open.splice(at);
      continue;
    }
    const end = closingTag(pieces, index);
    if (piece.name === "br") {
      line.push({ is: "break" });
    } else if (piece.name === "hr") {
      endLine();
      out.push({ is: "rule" });
    } else if (piece.name === "img") {
      const picture = await resolveHtmlPicture(state, ctx.file, piece);
      if (!picture) continue;
      const run = pictureRun(picture);
      placed.set(run, picture);
      pushRuns([run]);
    } else if (piece.name === "pre") {
      cursor = end?.to ?? raw.length;
      const inner = raw.slice(piece.to, end?.from ?? raw.length);
      const words = scanHtml(inner, "block").reduceRight((text, tag) => text.slice(0, tag.from) + text.slice(tag.to), inner);
      out.push({ is: "code", code: decodeEntities(words).replace(/^\r?\n|\r?\n$/g, "") });
    } else if (dropsContent(piece.name)) {
      cursor = end?.to ?? raw.length;
      state.omissions.add("html-omitted", 1, raw.slice(piece.from, cursor));
    } else {
      if (!losesNothing(piece.name)) state.omissions.add("html-omitted", 1, raw.slice(piece.from, piece.to));
      if (piece.name === "tr") cells = 0;
      if ((piece.name === "td" || piece.name === "th") && cells++ > 0) line.push({ is: "text", text: " | " });
      const list = piece.name === "li" ? innermost("ol", "ul") : undefined;
      if (piece.name === "li") lead = list?.tag.name === "ol" ? ++list.items + ". " : "• ";
      open.push({ tag: piece, items: 0 });
    }
  }
  pushWords(raw.slice(cursor));
  endLine();
  return out;
}

export async function resolvePicture(
  state: ConverterState,
  from: string,
  target: string,
  alt: string,
  width?: number,
  height?: number,
): Promise<PlacedPicture | null> {
  if (!state.ways.picture) {
    state.omissions.add("picture-missing", 1, stripVaultPath(target));
    return null;
  }
  try {
    const res = await state.ways.picture({
      target,
      alt,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
    }, from);
    if (!res) {
      state.omissions.add("picture-missing", 1, state.ways.privateTarget?.(target, from) ? undefined : stripVaultPath(target));
      return null;
    }
    const scaled = scalePictureDimensions(res.width, res.height, width, height);
    const says = alt || res.says || pictureName(target);
    return {
      data: res.data,
      width: scaled.width,
      height: scaled.height,
      says,
      ...(alt ? { caption: alt } : {}),
    };
  } catch (error) {
    if (error instanceof Refusal) throw error;
    state.omissions.add("picture-missing", 1, stripVaultPath(target));
    return null;
  }
}

export function embedName(ref: NoteEmbedTarget): string {
  return ref.alias?.trim() || ref.heading || stripVaultPath(ref.target) || ref.block || "";
}
