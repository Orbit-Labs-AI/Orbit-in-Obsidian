import { splitsCharacter } from "../markdown/text.ts";
import type { Block, MarkdownTree, Span } from "../markdown/tree.ts";
import type { Cut, FileRef, NoteRef, Outgoing, Taken, Ways } from "../outgoing.ts";
import {
  CARD_WIDTH_SUFFIX, FILE_EXTS, MAX_EMBED_DEPTH, ORBIT_COMMENT, QUERY_LANGS, REVIEW_HOOKED_TYPE,
  REVIEW_OPENING_LINES, REVIEW_PLAIN_TITLE, REVIEW_PLAIN_TYPE, STANDALONE_ID_LINE, applyContainerPrefix,
  baseName, classifyTarget, collectFuturePctInfo, commentWhat, decodePct, escapeBracket, expandBlockCut, extOf,
  extractFenceBody, extractRawDestSpan, findFallbackFrontmatter, findLinkDefColon, formatAttachmentInsert, formatMdDest, isWholeLine,
  labelForRef, lineQuotePrefixBefore, normalizeRefLabel, orbitMarkWhat, parseImageLabel, refKey,
  snippetWays, removed, sortedSpansOverlap, summary, wellFormed, wikiWords, withoutKeep, type HtmlLimits,
} from "./helpers.ts";
import { scanHtmlRegion } from "./html.ts";

export type RunOutgo = (
  raw: string,
  ways: Ways | undefined,
  ancestors: ReadonlySet<string>,
  depth: number,
  isNested: boolean,
) => Outgoing;

interface DefInfo {
  readonly kind: Taken;
  readonly what: string;
  readonly ref?: NoteRef | FileRef;
}

export interface PassResult {
  readonly cuts: readonly Cut[];
  readonly files: readonly { readonly ref: FileRef; readonly to: string }[];
  readonly notes: readonly NoteRef[];
}

export function runSinglePass(
  source: string,
  tree: MarkdownTree,
  ways: Ways | undefined,
  ancestors: ReadonlySet<string>,
  depth: number,
  isNested: boolean,
  resolvedSpans: readonly Span[],
  recurse: RunOutgo,
): PassResult {
  const cuts: Cut[] = [];
  const files: { readonly ref: FileRef; readonly to: string }[] = [];
  const notes: NoteRef[] = [];
  const seenNoteKeys = new Set<string>();
  const addNote = (ref: NoteRef) => {
    const k = refKey(ref);
    if (!seenNoteKeys.has(k)) {
      seenNoteKeys.add(k);
      notes.push(ref);
    }
  };
  const limits: HtmlLimits = { noDoubleQuote: Infinity, noSingleQuote: Infinity, noCloseTag: new Map() };
  let pctInfo: { readonly unpaired: readonly number[]; readonly closedStarts: readonly number[] } | null = null;
  const getPctInfo = () => (pctInfo ??= collectFuturePctInfo(source, tree));

  const cleanSnippet = (raw: string): string => {
    if (!raw) return "";
    const cleaned = recurse(raw, snippetWays(ways), ancestors, depth + 1, true);
    for (const f of cleaned.files) files.push(f);
    for (const n of cleaned.notes) addNote(n);
    return wellFormed(cleaned.text);
  };

  const settled = (from: number, to: number): boolean => {
    if (from >= to) return false;
    let lo = 0, hi = resolvedSpans.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (resolvedSpans[mid]!.from <= from) lo = mid + 1;
      else hi = mid;
    }
    const span = resolvedSpans[lo - 1];
    return span !== undefined && span.from <= from && to <= span.to;
  };
  const linkDefinitionSettled = (from: number, to: number, colon: number): boolean =>
    settled(from, to) || (colon >= 0 && sortedSpansOverlap(resolvedSpans, from + colon + 2, to));

  const addCut = (cut: Cut): boolean => {
    if (cut.from < 0 || cut.to > source.length || cut.from > cut.to) return false;
    if (cut.from === cut.to && cut.insert === "") return false;
    if (splitsCharacter(source, cut.from) || splitsCharacter(source, cut.to)) return false;
    if (sortedSpansOverlap(resolvedSpans, cut.from, cut.to)) return false;
    const safeInsert = wellFormed(cut.insert);
    const normalized: Cut = cut.does === "out"
      ? { ...cut, insert: "" }
      : cut.does === "changed" && safeInsert === ""
        ? { ...cut, does: "out", insert: "" }
        : safeInsert === cut.insert ? cut : { ...cut, insert: safeInsert };
    for (let i = cuts.length - 1; i >= 0; i--) {
      const prev = cuts[i]!;
      if (prev.to <= normalized.from) break;
      if (prev.from < normalized.to && normalized.from < prev.to) return false;
    }
    cuts.push(normalized);
    return true;
  };

  const cutCommentSpan = (from: number, to: number, boundaryStart: number): { readonly from: number; readonly to: number } => {
    const raw = source.slice(from, to);
    const isOrbit = ORBIT_COMMENT.test(raw);
    let cutFrom = from;
    let cutTo = to;
    const whole = isWholeLine(source, cutFrom, cutTo);
    if (whole) {
      cutFrom = whole.from;
      cutTo = whole.to;
    } else if (isOrbit) {
      while (cutFrom > boundaryStart && (source[cutFrom - 1] === " " || source[cutFrom - 1] === "\t")) cutFrom--;
    }
    addCut(removed(cutFrom, cutTo, isOrbit ? "orbit-mark" : "comment", isOrbit ? orbitMarkWhat(raw) : commentWhat(raw)));
    return { from: cutFrom, to: cutTo };
  };

  let skipUntil = 0;
  let bodyStartLine = 0;
  if (tree.properties) {
    const props = tree.properties;
    bodyStartLine = props.endLine + 1;
    const keep = !isNested && ways?.keep && ways.keep.size > 0 ? ways.keep : null;
    const keptKeys = keep ? props.keys.filter(k => keep.has(k.key)) : [];
    let fmEnd = props.to;
    if (fmEnd < source.length && source[fmEnd] === "\n") fmEnd++;
    if (keptKeys.length === 0) {
      while (fmEnd < source.length) {
        const nl = source.indexOf("\n", fmEnd);
        const lineEnd = nl < 0 ? source.length : nl;
        if (!/^[ \t]*$/.test(source.slice(fmEnd, lineEnd))) break;
        if (nl < 0) { fmEnd = source.length; break; }
        fmEnd = nl + 1;
      }
      if (props.keys.length === 0) {
        addCut(removed(0, fmEnd, "property", "---"));
      } else {
        for (let i = 0; i < props.keys.length; i++) {
          const item = props.keys[i]!;
          const to = i + 1 < props.keys.length ? props.keys[i + 1]!.from : fmEnd;
          addCut(removed(i === 0 ? 0 : item.from, to, "property", summary(item.key, "---")));
        }
      }
    } else {
      const keptSet = new Set(keptKeys);
      let cursor = props.body.from;
      const bodyEnd = props.body.to;
      const emitGapLines = (gapFrom: number, gapTo: number) => {
        for (let pos = gapFrom; pos < gapTo;) {
          const nl = source.indexOf("\n", pos);
          const lineEnd = nl < 0 || nl >= gapTo ? gapTo : nl + 1;
          const line = source.slice(pos, lineEnd).trim();
          addCut(line.startsWith("#")
            ? removed(pos, lineEnd, "comment", summary(line.slice(1), "#"))
            : removed(pos, lineEnd, "property", "---"));
          pos = lineEnd;
        }
      };
      for (const item of props.keys) {
        if (item.from > cursor) emitGapLines(cursor, item.from);
        const itemEnd = item.to < bodyEnd && source[item.to] === "\n" ? item.to + 1 : item.to;
        if (keptSet.has(item)) {
          for (let pos = item.from; pos < itemEnd;) {
            const nl = source.indexOf("\n", pos);
            const lineEnd = nl < 0 || nl >= itemEnd ? itemEnd : nl + 1;
            const rawLine = source.slice(pos, lineEnd);
            if (/^[ \t]+#/.test(rawLine)) {
              addCut(removed(pos, lineEnd, "comment", summary(rawLine.trim().slice(1), "#")));
            }
            pos = lineEnd;
          }
        } else {
          addCut(removed(item.from, itemEnd, "property", summary(item.key, "---")));
        }
        cursor = itemEnd;
      }
      if (cursor < bodyEnd) emitGapLines(cursor, bodyEnd);
    }
    skipUntil = Math.max(skipUntil, fmEnd);
  } else {
    const fb = findFallbackFrontmatter(source);
    if (fb) {
      bodyStartLine = fb.endLine + 1;
      let fmEnd = fb.to;
      if (fmEnd < source.length && source[fmEnd] === "\n") fmEnd++;
      while (fmEnd < source.length) {
        const nl = source.indexOf("\n", fmEnd);
        const lineEnd = nl < 0 ? source.length : nl;
        if (!/^[ \t]*$/.test(source.slice(fmEnd, lineEnd))) break;
        if (nl < 0) { fmEnd = source.length; break; }
        fmEnd = nl + 1;
      }
      addCut(removed(0, fmEnd, "property", "---"));
      skipUntil = Math.max(skipUntil, fmEnd);
    }
  }

  const droppedDefs = new Map<string, DefInfo>();
  const seenDefs = new Set<string>();
  for (const block of tree.blocks()) {
    if (block.kind !== "linkDefinition") continue;
    const blockLoc = tree.locate(block);
    if (blockLoc.from < skipUntil) continue;
    const key = normalizeRefLabel(block.label);
    const isPrimary = !seenDefs.has(key);
    seenDefs.add(key);
    if (linkDefinitionSettled(blockLoc.from, blockLoc.to, findLinkDefColon(source.slice(blockLoc.from, blockLoc.to)))) continue;
    const cls = classifyTarget(block.address, false);
    if (cls.kind === "web" || cls.kind === "empty" || cls.kind === "anchor-heading") continue;
    const resolvedDest = cls.kind === "vault-note" || cls.kind === "anchor-block"
      ? (ways?.link?.(cls.ref) ?? null)
      : cls.kind === "attachment"
        ? (ways?.along?.({ target: cls.target, words: "", width: null }) ?? null)
        : null;
    if (resolvedDest === null && isPrimary) {
      if (cls.kind === "local") droppedDefs.set(key, { kind: "local-address", what: summary(cls.address) });
      else if (cls.kind === "attachment") droppedDefs.set(key, { kind: "attachment", what: summary(cls.target), ref: { target: cls.target, words: "", width: null } });
      else droppedDefs.set(key, { kind: "vault-link", what: summary(labelForRef(cls.ref)), ref: cls.ref });
    }
  }

  const handleVaultLink = (from: number, to: number, ref: NoteRef, words: string, fallbackWords: string) => {
    if (settled(from, to)) return;
    const dest = ways?.link?.(ref) ?? null;
    if (dest !== null) {
      addCut({
        from,
        to,
        insert: `[${escapeBracket(words || fallbackWords)}](${formatMdDest(dest)})`,
        kind: "vault-link",
        does: "changed",
        what: summary(labelForRef(ref)),
        goes: dest,
        ref,
      });
    } else {
      addCut({ from, to, insert: words, kind: "vault-link", does: words ? "changed" : "out", what: summary(labelForRef(ref)), ref });
    }
  };

  const handleAttachment = (from: number, to: number, ref: FileRef, embed: boolean) => {
    if (settled(from, to)) return;
    const dest = ways?.along?.(ref) ?? null;
    if (dest !== null) {
      files.push({ ref, to: dest });
      addCut({ from, to, insert: formatAttachmentInsert(ref, dest, embed), kind: "attachment", does: "changed", what: summary(ref.target), goes: dest, ref });
      return;
    }
    if (embed) {
      addCut(removed(from, to, "attachment", summary(ref.target), ref));
    } else {
      const words = ref.words || baseName(ref.target);
      addCut({ from, to, insert: words, kind: "attachment", does: words ? "changed" : "out", what: summary(ref.target), ref });
    }
  };

  const handleEmbed = (from: number, to: number, ref: NoteRef, containerPrefix: string) => {
    if (settled(from, to)) return;
    const key = refKey(ref);
    const noteOnlyKey = ref.note ? refKey({ note: ref.note, heading: null, block: null }) : "";
    const isCycle = ancestors.has(key) || (!ref.heading && !ref.block && !!noteOnlyKey && ancestors.has(noteOnlyKey));
    const embeddedRaw = !isCycle && depth < MAX_EMBED_DEPTH ? (ways?.embed?.(ref) ?? null) : null;
    if (embeddedRaw === null) {
      addCut(removed(from, to, "embed", summary(labelForRef(ref)), ref));
      return;
    }
    const nextAncestors = new Set(ancestors);
    nextAncestors.add(key);
    if (!ref.heading && !ref.block && noteOnlyKey) nextAncestors.add(noteOnlyKey);
    const inner = recurse(embeddedRaw, withoutKeep(ways?.inside ? ways.inside(ref) : ways), nextAncestors, depth + 1, true);
    const insert = applyContainerPrefix(inner.text, lineQuotePrefixBefore(source, from), containerPrefix);
    addNote(ref);
    for (const n of inner.notes) addNote(n);
    for (const f of inner.files) files.push(f);
    addCut({ from, to, insert, kind: "embed", does: "brought in", what: summary(labelForRef(ref)), inner, ref });
  };

  const htmlCtx = {
    source,
    limits,
    getSkipUntil: () => skipUntil,
    advanceSkipUntil: (to: number) => { skipUntil = Math.max(skipUntil, to); },
    getPctInfo,
    addCut,
    cutCommentSpan,
    cleanSnippet,
    handleVaultLink,
    handleAttachment,
    ways,
  };

  const findUnclosedInlineComment = (start: number, end: number, tokens: readonly ReturnType<MarkdownTree["inline"]>[number][]): { readonly from: number; readonly to: number } | null => {
    const blockSlice = source.slice(start, end);
    const hasHtmlOpen = blockSlice.includes("<!--");
    const hasPctOpen = blockSlice.includes("%%");
    if (!hasHtmlOpen && !hasPctOpen) return null;
    const skip: Span[] = [];
    for (const tok of tokens) {
      if (tok.from < start || tok.to > end) continue;
      if (tok.kind === "code" || tok.kind === "formula" || tok.kind === "comment" || tok.kind === "address") {
        skip.push(tok);
      } else if (tok.kind === "link" && classifyTarget(tok.address, false, tok.embed).kind === "web") {
        skip.push({ from: tok.from + (tok.embed ? 2 : 1) + tok.label.length, to: tok.to });
      }
    }
    skip.sort((a, b) => a.from - b.from || a.to - b.to);
    let pos = start;
    while (pos < end) {
      const nextHtml = hasHtmlOpen ? source.indexOf("<!--", pos) : -1;
      const nextPct = hasPctOpen ? source.indexOf("%%", pos) : -1;
      const isHtml = nextHtml >= 0 && nextHtml < end && (nextPct < 0 || nextPct >= end || nextHtml < nextPct);
      const hit = isHtml ? nextHtml : nextPct >= 0 && nextPct < end ? nextPct : -1;
      if (hit < 0) break;
      const markerLen = isHtml ? 4 : 2;
      if (sortedSpansOverlap(skip, hit, hit + markerLen)) {
        let lo = 0;
        let hi = skip.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (skip[mid]!.to <= hit) lo = mid + 1;
          else hi = mid;
        }
        pos = lo < skip.length ? Math.max(hit + markerLen, skip[lo]!.to) : hit + markerLen;
        continue;
      }
      if (isHtml) {
        const close = source.indexOf("-->", hit + 4);
        return { from: hit, to: close < 0 ? source.length : close + 3 };
      }
      const info = getPctInfo();
      const nextUnpaired = info.unpaired.find(at => at >= end);
      return { from: hit, to: nextUnpaired !== undefined ? nextUnpaired + 2 : info.closedStarts.some(at => at >= end) ? end : source.length };
    }
    return null;
  };

  const processInlineBlock = (block: Block, start: number, end: number) => {
    const tokens = tree.inline(block);
    const unclosed = findUnclosedInlineComment(start, end, tokens);
    const activeEnd = unclosed ? unclosed.from : end;
    const claimedSpans: Span[] = [];
    const containerPrefix = tree.prefix(block);
    let tokenSkipUntil = start;

    for (const tok of tokens) {
      if (tok.from < start || tok.to > activeEnd || tok.from < tokenSkipUntil || tok.from < skipUntil) continue;
      if (settled(tok.from, tok.to)) {
        claimedSpans.push(tok);
        tokenSkipUntil = Math.max(tokenSkipUntil, tok.to);
        continue;
      }
      if (tok.kind === "code" || tok.kind === "formula") {
        claimedSpans.push(tok);
        tokenSkipUntil = Math.max(tokenSkipUntil, tok.to);
        continue;
      }
      if (tok.kind === "comment") {
        const span = cutCommentSpan(tok.from, tok.to, start);
        claimedSpans.push(span);
        tokenSkipUntil = Math.max(tokenSkipUntil, span.to);
        continue;
      }
      if (tok.kind === "wikilink") {
        const ext = extOf(tok.target);
        const isFile = Boolean(tok.target.trim()) && ext !== "md" && FILE_EXTS.has(ext);
        if (isFile) {
          const { words, width } = parseImageLabel(tok.alias);
          handleAttachment(tok.from, tok.to, { target: decodePct(tok.target.trim()), words, width }, tok.embed);
        } else {
          const nref: NoteRef = { note: decodePct(tok.target.trim()), heading: tok.heading?.trim() || null, block: tok.block?.trim() || null };
          if (tok.embed) handleEmbed(tok.from, tok.to, nref, containerPrefix);
          else handleVaultLink(tok.from, tok.to, nref, cleanSnippet(wikiWords(tok.target, tok.heading, tok.alias)), labelForRef(nref));
        }
        claimedSpans.push(tok);
        tokenSkipUntil = Math.max(tokenSkipUntil, tok.to);
        continue;
      }
      if (tok.kind === "link") {
        const cls = classifyTarget(tok.address, false, tok.embed);
        const labelStart = tok.from + (tok.embed ? 2 : 1);
        const closeBracket = labelStart + tok.label.length;
        const destSpan: Span = { from: closeBracket, to: tok.to };
        if (cls.kind === "web" || cls.kind === "empty") {
          if (!tok.embed && (tok.title === "card" || tok.title === "nocard")) {
            const { raw: rawDest } = extractRawDestSpan(source, closeBracket + 1, tok.to - 1);
            const widthMatch = CARD_WIDTH_SUFFIX.exec(tok.label);
            const cutFrom = widthMatch ? labelStart + widthMatch.index : closeBracket;
            addCut({ from: cutFrom, to: tok.to, insert: `](${rawDest})`, kind: "card-mark", does: "changed", what: tok.title });
            claimedSpans.push({ from: cutFrom, to: tok.to });
          } else if (tok.title !== null) {
            const { end: destEnd } = extractRawDestSpan(source, closeBracket + 1, tok.to - 1);
            claimedSpans.push({ from: closeBracket, to: destEnd });
          } else {
            claimedSpans.push(destSpan);
          }
          if (tok.embed) { claimedSpans.push(tok); tokenSkipUntil = Math.max(tokenSkipUntil, tok.to); }
          continue;
        }
        if (cls.kind === "anchor-heading" && !tok.embed) {
          if (!settled(closeBracket, tok.to)) {
            const dest = ways?.link?.(cls.ref) ?? null;
            if (dest !== null && dest !== tok.address) {
              addCut({ from: closeBracket, to: tok.to, insert: `](${formatMdDest(dest)})`, kind: "vault-link", does: "changed", what: summary(labelForRef(cls.ref)), goes: dest, ref: cls.ref });
            }
          }
          claimedSpans.push(destSpan);
          continue;
        }
        if (tok.embed) {
          if (cls.kind === "local") addCut(removed(tok.from, tok.to, "local-address", summary(cls.address)));
          else if (cls.kind === "vault-note" || cls.kind === "anchor-heading" || cls.kind === "anchor-block") handleEmbed(tok.from, tok.to, cls.ref, containerPrefix);
          else {
            const { words, width } = parseImageLabel(tok.label);
            handleAttachment(tok.from, tok.to, { target: cls.target, words, width }, true);
          }
          claimedSpans.push(tok);
          tokenSkipUntil = Math.max(tokenSkipUntil, tok.to);
          continue;
        }
        const rawLabel = tok.title === "card" || tok.title === "nocard" ? tok.label.replace(CARD_WIDTH_SUFFIX, "") : tok.label;
        const cleanedLabel = cleanSnippet(rawLabel);
        if (cls.kind === "local") {
          const trimmedRaw = rawLabel.trim();
          const isMention = trimmedRaw.startsWith("@") && /^@\S/.test(trimmedRaw) && /^obsidian:\/\/orbit/i.test(cls.address);
          addCut({ from: tok.from, to: tok.to, insert: cleanedLabel, kind: isMention ? "mention" : "local-address", does: cleanedLabel ? "changed" : "out", what: summary(isMention ? trimmedRaw : cls.address) });
        } else if (cls.kind === "attachment") {
          handleAttachment(tok.from, tok.to, { target: cls.target, words: cleanedLabel, width: null }, false);
        } else {
          handleVaultLink(tok.from, tok.to, cls.ref, cleanedLabel, wikiWords(cls.ref.note, cls.ref.heading, null));
        }
        claimedSpans.push(tok);
        tokenSkipUntil = Math.max(tokenSkipUntil, tok.to);
        continue;
      }
      if (tok.kind === "reference") {
        const dropped = droppedDefs.get(normalizeRefLabel(tok.reference));
        if (dropped) {
          const insert = tok.embed ? "" : cleanSnippet(tok.label);
          addCut({ from: tok.from, to: tok.to, insert, kind: dropped.kind, does: insert ? "changed" : "out", what: dropped.what, ...(dropped.ref ? { ref: dropped.ref } : {}) });
          claimedSpans.push(tok);
          tokenSkipUntil = Math.max(tokenSkipUntil, tok.to);
        } else {
          const closeBracket = tok.from + (tok.embed ? 2 : 1) + tok.label.length;
          if (closeBracket < tok.to) claimedSpans.push({ from: closeBracket, to: tok.to });
          if (tok.embed) { claimedSpans.push(tok); tokenSkipUntil = Math.max(tokenSkipUntil, tok.to); }
        }
        continue;
      }
      if (tok.kind === "address") {
        const cls = classifyTarget(tok.address, false);
        if (cls.kind === "local") {
          let cutFrom = tok.from;
          let cutTo = tok.to;
          if (cutFrom > start && source[cutFrom - 1] === "<" && cutTo < activeEnd && source[cutTo] === ">") { cutFrom--; cutTo++; }
          addCut(removed(cutFrom, cutTo, "local-address", summary(cls.address)));
          claimedSpans.push({ from: cutFrom, to: cutTo });
          tokenSkipUntil = Math.max(tokenSkipUntil, cutTo);
        } else {
          claimedSpans.push(tok);
          tokenSkipUntil = Math.max(tokenSkipUntil, tok.to);
        }
      }
    }

    claimedSpans.sort((a, b) => a.from - b.from || a.to - b.to);
    let cursor = Math.max(start, skipUntil);
    for (const span of claimedSpans) {
      if (span.to <= cursor) continue;
      if (span.from > cursor && scanHtmlRegion(htmlCtx, cursor, Math.min(span.from, activeEnd), activeEnd, false, true) > activeEnd) break;
      cursor = Math.max(cursor, span.to);
    }
    if (cursor < activeEnd) scanHtmlRegion(htmlCtx, cursor, activeEnd, activeEnd, false, true);

    if (unclosed) {
      const span = cutCommentSpan(unclosed.from, unclosed.to, start);
      skipUntil = Math.max(skipUntil, span.to);
    }
  };

  const pendingMarks: { readonly from: number; readonly to: number; readonly kind: Taken; readonly value: string }[] = [];

  for (const block of tree.blocks()) {
    const loc = tree.locate(block);
    if (loc.from < skipUntil || block.kind === "properties") continue;

    if (block.kind === "comment") {
      const rawComment = source.slice(loc.from, loc.to);
      let end = loc.to;
      if (rawComment.startsWith("%%") && !(rawComment.length >= 4 && rawComment.endsWith("%%"))) {
        const info = getPctInfo();
        const nextUnpaired = info.unpaired.find(at => at >= loc.to);
        end = nextUnpaired !== undefined ? nextUnpaired + 2 : source.length;
      }
      const span = expandBlockCut(source, tree, block, loc.from, end);
      addCut(removed(span.from, span.to, "comment", commentWhat(source.slice(loc.from, end))));
      skipUntil = Math.max(skipUntil, span.to);
      continue;
    }

    if (block.kind === "callout") {
      const isHooked = REVIEW_HOOKED_TYPE.test(block.type);
      const isPlain = !isHooked && loc.line - bodyStartLine < REVIEW_OPENING_LINES && REVIEW_PLAIN_TYPE.test(block.type) && REVIEW_PLAIN_TITLE.test(block.title);
      if (isHooked || isPlain) {
        let end = loc.own.to;
        while (end < loc.to) {
          const lineStart = source[end] === "\n" ? end + 1 : end;
          if (lineStart >= loc.to) break;
          const nl = source.indexOf("\n", lineStart);
          const lineEnd = nl < 0 || nl > loc.to ? loc.to : nl;
          if (!/^[ \t]*>/.test(source.slice(lineStart, lineEnd))) break;
          end = lineEnd;
        }
        const cutTo = end < source.length && source[end] === "\n" ? end + 1 : end;
        addCut(removed(loc.own.from, cutTo, "review", summary(block.title || block.type, "review")));
        skipUntil = Math.max(skipUntil, cutTo);
        continue;
      }
      const rel = block.title ? source.slice(loc.own.from, loc.own.to).indexOf(block.title) : -1;
      if (rel >= 0) processInlineBlock(block, loc.own.from + rel, loc.own.to);
    } else if (block.kind === "code" && block.fence !== null) {
      const info = block.info.trim();
      const lang = info.split(/\s+/)[0]?.toLowerCase() ?? "";
      if (QUERY_LANGS.has(lang)) {
        const span = expandBlockCut(source, tree, block, loc.from, loc.to);
        addCut(removed(span.from, span.to, "query", summary(info || lang, "query")));
        skipUntil = Math.max(skipUntil, span.to);
        continue;
      }
      if (lang === "orbit" || lang.startsWith("orbit-")) {
        const span = expandBlockCut(source, tree, block, loc.from, loc.to);
        const body = extractFenceBody(source, block, loc.from, Math.min(loc.to, span.to), tree.prefix(block));
        const frozen = depth < MAX_EMBED_DEPTH ? (ways?.freeze?.(body, info) ?? null) : null;
        if (frozen === null) {
          addCut(removed(span.from, span.to, "live-block", summary(info || "orbit", "orbit")));
          skipUntil = Math.max(skipUntil, span.to);
        } else {
          const inner = recurse(frozen, withoutKeep(ways), ancestors, depth + 1, true);
          const blockTo = Math.min(loc.to, span.to);
          const insert = applyContainerPrefix(inner.text, lineQuotePrefixBefore(source, loc.from), tree.prefix(block));
          for (const n of inner.notes) addNote(n);
          for (const f of inner.files) files.push(f);
          addCut({ from: loc.from, to: blockTo, insert, kind: "live-block", does: "brought in", what: summary(info || "orbit", "orbit"), inner });
          skipUntil = Math.max(skipUntil, blockTo);
        }
        continue;
      }
    } else if (block.kind === "linkDefinition") {
      if (linkDefinitionSettled(loc.from, loc.to, findLinkDefColon(source.slice(loc.from, loc.to)))) continue;
      const cls = classifyTarget(block.address, false);
      if (cls.kind === "web") {
        if (block.title === "card" || block.title === "nocard") {
          const m = /[ \t\n]+(?:"(?:card|nocard)"|'(?:card|nocard)'|\((?:card|nocard)\))[ \t]*$/.exec(source.slice(loc.from, loc.to));
          if (m) addCut(removed(loc.from + m.index, loc.to, "card-mark", block.title));
        }
      } else if (cls.kind === "anchor-heading") {
        const dest = ways?.link?.(cls.ref) ?? null;
        if (dest !== null && dest !== block.address) {
          const rawDef = source.slice(loc.from, loc.to);
          const colon = findLinkDefColon(rawDef);
          const idx = rawDef.indexOf(block.address, colon >= 0 ? colon + 2 : 0);
          if (idx >= 0) {
            addCut({ from: loc.from + idx, to: loc.from + idx + block.address.length, insert: formatMdDest(dest), kind: "vault-link", does: "changed", what: summary(labelForRef(cls.ref)), goes: dest, ref: cls.ref });
          }
        }
      } else if (cls.kind === "local" || cls.kind === "vault-note" || cls.kind === "anchor-block" || cls.kind === "attachment") {
        const fref: FileRef | undefined = cls.kind === "attachment" ? { target: cls.target, words: "", width: null } : undefined;
        const nref: NoteRef | undefined = cls.kind === "vault-note" || cls.kind === "anchor-block" ? cls.ref : undefined;
        const dest = fref ? (ways?.along?.(fref) ?? null) : nref ? (ways?.link?.(nref) ?? null) : null;
        if (dest !== null) {
          if (fref) files.push({ ref: fref, to: dest });
          const colon = findLinkDefColon(source.slice(loc.from, loc.to));
          if (colon >= 0) {
            const ref = fref ?? nref!;
            addCut({ from: loc.from + colon + 2, to: loc.to, insert: " " + formatMdDest(dest), kind: fref ? "attachment" : "vault-link", does: "changed", what: summary(fref ? fref.target : labelForRef(nref!)), goes: dest, ref });
          }
        } else {
          const span = expandBlockCut(source, tree, block, loc.from, loc.to);
          const kind: Taken = cls.kind === "local" ? "local-address" : cls.kind === "attachment" ? "attachment" : "vault-link";
          const what = cls.kind === "local" ? summary(cls.address) : cls.kind === "attachment" ? summary(cls.target) : summary(labelForRef(cls.ref));
          const ref = fref ?? nref;
          addCut(removed(span.from, span.to, kind, what, ref));
          skipUntil = Math.max(skipUntil, span.to);
          continue;
        }
      }
    } else if (block.kind === "html") {
      scanHtmlRegion(htmlCtx, loc.from, loc.to, loc.to, true, true);
    } else if (block.kind === "paragraph") {
      const orphanId = STANDALONE_ID_LINE.exec(source.slice(loc.from, loc.to));
      if (orphanId) {
        const span = expandBlockCut(source, tree, block, loc.from, loc.to);
        const idVal = orphanId[1]!;
        addCut(removed(span.from, span.to, /^orbit-/i.test(idVal) ? "orbit-mark" : "block-id", summary(idVal)));
        skipUntil = Math.max(skipUntil, span.to);
        continue;
      }
      processInlineBlock(block, loc.from, loc.to);
    } else if (block.kind === "heading") {
      const rel = block.title ? source.slice(loc.own.from, loc.own.to).indexOf(block.title) : -1;
      const start = rel >= 0 ? loc.own.from + rel : loc.own.from;
      processInlineBlock(block, start, block.setext ? Math.min(loc.own.to, start + block.title.length) : loc.own.to);
    } else if (block.kind === "cell") {
      processInlineBlock(block, loc.from, loc.to);
    }

    for (const mark of tree.marks(block)) {
      if (mark.from < skipUntil) continue;
      let cutFrom = mark.from;
      let cutTo = mark.to;
      const whole = isWholeLine(source, cutFrom, cutTo);
      if (whole) { cutFrom = whole.from; cutTo = whole.to; }
      else while (cutFrom > 0 && (source[cutFrom - 1] === " " || source[cutFrom - 1] === "\t")) cutFrom--;
      pendingMarks.push({ from: cutFrom, to: cutTo, kind: mark.kind === "id" && !/^orbit-/i.test(mark.value) ? "block-id" : "orbit-mark", value: mark.value });
    }
  }

  cuts.sort((a, b) => a.from - b.from || a.to - b.to);
  if (pendingMarks.length > 0) {
    pendingMarks.sort((a, b) => a.from - b.from || a.to - b.to);
    for (const mark of pendingMarks) {
      if (sortedSpansOverlap(cuts, mark.from, mark.to) || sortedSpansOverlap(resolvedSpans, mark.from, mark.to)) continue;
      if (splitsCharacter(source, mark.from) || splitsCharacter(source, mark.to)) continue;
      cuts.push(removed(mark.from, mark.to, mark.kind, summary(mark.value)));
    }
    cuts.sort((a, b) => a.from - b.from || a.to - b.to);
  }

  const cleanCuts: Cut[] = [];
  let prevEnd = 0;
  for (const cut of cuts) {
    if (cut.from < prevEnd) continue;
    cleanCuts.push(cut);
    prevEnd = cut.to;
  }
  return { cuts: cleanCuts, files, notes };
}
