import type { Span } from "../markdown/tree.ts";
import type { Cut, FileRef, NoteRef, Ways } from "../outgoing.ts";
import {
  MEDIA_TAGS, MENTION_BEFORE, PAIRED_MEDIA_TAGS, RESOURCE_TAGS, URL_ATTRS, WEB_SCHEME,
  classifyTarget, commentWhat, decodeEntities, decodePct, findCloseTag, htmlTagAt, labelForRef, removed, sortedSpansOverlap, summary,
  trimTrailingPunctuation, wikiWords, type HtmlLimits, type HtmlTag,
} from "./helpers.ts";

export interface HtmlScanContext {
  readonly source: string;
  readonly limits: HtmlLimits;
  readonly getSkipUntil: () => number;
  readonly advanceSkipUntil: (to: number) => void;
  readonly getPctInfo: () => { readonly unpaired: readonly number[]; readonly closedStarts: readonly number[] };
  readonly addCut: (cut: Cut) => boolean;
  readonly cutCommentSpan: (from: number, to: number, boundaryStart: number) => { readonly from: number; readonly to: number };
  readonly cleanSnippet: (raw: string) => string;
  readonly handleVaultLink: (from: number, to: number, ref: NoteRef, words: string, fallbackWords: string) => void;
  readonly handleAttachment: (from: number, to: number, ref: FileRef, embed: boolean) => void;
  readonly ways: Ways | undefined;
}

export function scanTextForLocalAndMentions(ctx: HtmlScanContext, from: number, to: number, allowMentions: boolean): void {
  if (from >= to) return;
  const { source, addCut } = ctx;
  const slice = source.slice(from, to);
  const blocked: Span[] = [];
  if (slice.includes(":") || slice.includes("\\\\")) {
    const bareAddress = /<([a-z][a-z0-9+.-]*:[^<>\s]*)>|(?<![\w/\\])(?:([a-z][a-z0-9+.-]{0,63}:\/\/[^\s<>)"'`\]]+)|((?:obsidian|file|app|vscode(?:-insiders)?|cursor|zotero):[^\s<>)"'`\]]+)|([A-Za-z]:[\\/][^\s<>)"'`\]]+)|(\\\\[^\s\\/<>)"'`\]]+\\[^\s<>)"'`\]]+))/gi;
    for (const m of slice.matchAll(bareAddress)) {
      const hitFrom = from + m.index;
      const isBracketed = m[1] !== undefined;
      const trimmedLen = isBracketed ? m[0].length : trimTrailingPunctuation(m[0]);
      if (trimmedLen === 0) continue;
      const hitTo = hitFrom + trimmedLen;
      const inner = isBracketed ? m[1]! : m[0].slice(0, trimmedLen);
      if (WEB_SCHEME.test(inner)) { blocked.push({ from: hitFrom, to: hitTo }); continue; }
      if (isBracketed && !/^(?:obsidian|file|app|vscode(?:-insiders)?|cursor|zotero|zed|windsurf|subl|idea|notion|bear|raycast|alfred|things|omnifocus|hook|logseq|craftdocs|javascript|data|vbscript|about|blob):|[a-z][a-z0-9+.-]*:\/\//i.test(inner)) continue;
      if (m[3] !== undefined && !bareLocalUri(m[0])) continue;
      if (addCut(removed(hitFrom, hitTo, "local-address", summary(inner)))) {
        blocked.push({ from: hitFrom, to: hitTo });
      }
    }
  }
  if (slice.includes("^orbit-")) {
    const orbitTaskTrail = /[ \t]+\^(orbit-[0-9a-f-]{36})(?=[ \t]*(?:\n|$))/gi;
    for (const m of slice.matchAll(orbitTaskTrail)) {
      const hitFrom = from + m.index;
      const hitTo = hitFrom + m[0].length;
      if (sortedSpansOverlap(blocked, hitFrom, hitTo)) continue;
      if (addCut(removed(hitFrom, hitTo, "orbit-mark", m[1]!))) {
        blocked.push({ from: hitFrom, to: hitTo });
      }
    }
    if (blocked.length > 1) blocked.sort((a, b) => a.from - b.from || a.to - b.to);
  }
  if (!allowMentions || !slice.includes("@")) return;
  const mentionName = /(?:[\p{L}\p{N}_](?:[\p{L}\p{N}_-]|\.(?=[\p{L}\p{N}]))*)/uy;
  for (let pos = from; pos < to;) {
    const absAt = source.indexOf("@", pos);
    if (absAt < 0 || absAt >= to) break;
    if (sortedSpansOverlap(blocked, absAt, absAt + 1) || !MENTION_BEFORE.test(source.slice(Math.max(0, absAt - 2), absAt))) {
      pos = absAt + 1;
      continue;
    }
    mentionName.lastIndex = absAt + 1;
    const match = mentionName.exec(source);
    if (!match) { pos = absAt + 1; continue; }
    const end = Math.min(to, absAt + 1 + match[0]!.length);
    const name = source.slice(absAt + 1, end);
    if (!name || sortedSpansOverlap(blocked, absAt, end)) { pos = absAt + 1; continue; }
    addCut({ from: absAt, to: end, insert: name, kind: "mention", does: "changed", what: summary("@" + name) });
    pos = end;
  }
}

export function scanHtmlRegion(ctx: HtmlScanContext, from: number, to: number, blockEnd: number, allowPct: boolean, allowMentions: boolean): number {
  const { source, limits, addCut, cutCommentSpan, cleanSnippet, handleVaultLink, handleAttachment } = ctx;
  let pos = from;
  let textStart = from;
  const flushText = (end: number) => {
    if (textStart < end) scanTextForLocalAndMentions(ctx, textStart, end, allowMentions);
    textStart = end;
  };
  while (pos < to) {
    const skip = ctx.getSkipUntil();
    if (pos < skip) { pos = skip; textStart = pos; continue; }
    const ch = source[pos]!;
    if (ch === "<") {
      if (source.startsWith("<!--", pos)) {
        flushText(pos);
        const close = source.indexOf("-->", pos + 4);
        const span = cutCommentSpan(pos, close < 0 ? source.length : close + 3, from);
        if (span.to > to) ctx.advanceSkipUntil(span.to);
        pos = span.to;
        textStart = pos;
        continue;
      }
      const tag = htmlTagAt(source, pos, to, limits);
      if (tag) {
        flushText(pos);
        if (!tag.close && !tag.selfClosing && (tag.name === "code" || tag.name === "pre")) {
          const closer = findCloseTag(source, tag.name, tag.end, to, limits);
          if (closer) {
            pos = closer.end;
            textStart = pos;
            continue;
          }
        }
        if (!tag.close && tag.name === "a") {
          const hrefAttr = tag.attrs.find(a => a.name === "href" || a.name === "xlink:href");
          const closer = tag.selfClosing ? null : findCloseTag(source, "a", tag.end, to, limits);
          const fullEnd = closer ? closer.end : tag.end;
          const innerRaw = closer ? source.slice(tag.end, closer.start) : "";
          if (hrefAttr) {
            const cls = classifyTarget(hrefAttr.value, true);
            if (cls.kind === "local" || cls.kind === "vault-note" || cls.kind === "anchor-block" || cls.kind === "attachment") {
              const cleanedInner = cleanSnippet(innerRaw).trim();
              if (cls.kind === "local") {
                const isMention = cleanedInner.startsWith("@") && /^@\S/.test(cleanedInner);
                const outText = isMention ? cleanedInner.slice(1) : cleanedInner;
                addCut({ from: tag.start, to: fullEnd, insert: outText, kind: isMention ? "mention" : "local-address", does: outText ? "changed" : "out", what: summary(isMention ? cleanedInner : cls.address) });
              } else if (cls.kind === "attachment") {
                handleAttachment(tag.start, fullEnd, { target: cls.target, words: cleanedInner, width: null }, false);
              } else {
                handleVaultLink(tag.start, fullEnd, cls.ref, cleanedInner, wikiWords(cls.ref.note, cls.ref.heading, null));
              }
              pos = fullEnd;
              textStart = pos;
              continue;
            }
          }
          stripPrivateUrlAttrs(tag, addCut, true);
          pos = tag.end;
          textStart = pos;
          continue;
        }
        if (!tag.close && RESOURCE_TAGS.has(tag.name)) {
          const closer = !tag.selfClosing && (PAIRED_MEDIA_TAGS.has(tag.name) || tag.name === "script")
            ? findCloseTag(source, tag.name, tag.end, to, limits) : null;
          const fullEnd = closer ? closer.end : tag.end;
          let hasLocal = false;
          let localAddr = "";
          const vaultFiles: { readonly target: string; readonly isSrcset: boolean }[] = [];
          for (const attr of tag.attrs) {
            if (attr.name === "srcset") {
              for (const part of attr.value.split(",")) {
                const url = part.trim().split(/\s+/)[0] ?? "";
                if (!url) continue;
                const cls = classifyTarget(url, true, true);
                if (cls.kind === "local") { hasLocal = true; localAddr ||= cls.address; }
                else if (cls.kind === "attachment" || cls.kind === "vault-note") {
                  vaultFiles.push({ target: cls.kind === "attachment" ? cls.target : cls.ref.note, isSrcset: true });
                }
              }
            } else if ((URL_ATTRS as readonly string[]).includes(attr.name)) {
              const cls = classifyTarget(attr.value, true, MEDIA_TAGS.has(tag.name));
              if (cls.kind === "local") { hasLocal = true; localAddr ||= cls.address; }
              else if (cls.kind === "attachment" || cls.kind === "vault-note") {
                vaultFiles.push({ target: cls.kind === "attachment" ? cls.target : cls.ref.note, isSrcset: false });
              }
            }
          }
          if (hasLocal) {
            addCut(removed(tag.start, fullEnd, "local-address", summary(localAddr)));
            pos = fullEnd;
            textStart = pos;
            continue;
          }
          if (vaultFiles.length > 0) {
            const altAttr = tag.attrs.find(a => a.name === "alt")?.value.trim() ?? "";
            const widthAttr = tag.attrs.find(a => a.name === "width")?.value.trim() ?? "";
            const primary = vaultFiles[0]!;
            const primaryRef: FileRef = { target: primary.target, words: altAttr, width: /^\d+$/.test(widthAttr) ? Number.parseInt(widthAttr, 10) : null };
            if (tag.name === "img" && vaultFiles.length === 1 && !primary.isSrcset) {
              handleAttachment(tag.start, fullEnd, primaryRef, true);
            } else {
              addCut(removed(tag.start, fullEnd, "attachment", summary(primaryRef.target), primaryRef));
            }
            pos = fullEnd;
            textStart = pos;
            continue;
          }
        } else if (!tag.close) {
          stripPrivateUrlAttrs(tag, addCut, false);
        }
        pos = tag.end;
        textStart = pos;
        continue;
      }
    }
    if (allowPct && ch === "%" && pos + 1 < to && source[pos + 1] === "%") {
      flushText(pos);
      const closeInRegion = source.indexOf("%%", pos + 2);
      if (closeInRegion >= 0 && closeInRegion < to) {
        const end = closeInRegion + 2;
        addCut(removed(pos, end, "comment", commentWhat(source.slice(pos, end))));
        pos = end;
        textStart = pos;
        continue;
      }
      const info = ctx.getPctInfo();
      const nextUnpaired = info.unpaired.find(at => at >= blockEnd);
      const cutEnd = nextUnpaired !== undefined ? nextUnpaired + 2 : info.closedStarts.some(at => at >= blockEnd) ? blockEnd : source.length;
      addCut(removed(pos, cutEnd, "comment", commentWhat(source.slice(pos, cutEnd))));
      if (cutEnd > to) ctx.advanceSkipUntil(cutEnd);
      return cutEnd;
    }
    pos++;
  }
  flushText(to);
  return to;
}

function stripPrivateUrlAttrs(tag: HtmlTag, addCut: (cut: Cut) => boolean, skipHref: boolean): void {
  for (const attr of tag.attrs) {
    if (skipHref && (attr.name === "href" || attr.name === "xlink:href")) continue;
    if (attr.name === "srcset") {
      let firstBad: { readonly kind: Cut["kind"]; readonly what: string; readonly ref?: FileRef } | null = null;
      for (const part of attr.value.split(",")) {
        const url = part.trim().split(/\s+/)[0] ?? "";
        if (!url) continue;
        const cls = classifyTarget(url, true, true);
        if (cls.kind === "local") { firstBad = { kind: "local-address", what: summary(cls.address) }; break; }
        if (cls.kind === "attachment" || cls.kind === "vault-note") {
          const target = cls.kind === "attachment" ? cls.target : cls.ref.note;
          firstBad ??= { kind: "attachment", what: summary(target), ref: { target, words: "", width: null } };
        }
      }
      if (firstBad) {
        addCut(removed(attr.from, attr.to, firstBad.kind, firstBad.what, firstBad.ref));
      }
    } else if ((URL_ATTRS as readonly string[]).includes(attr.name)) {
      const cls = classifyTarget(attr.value, true, false);
      if (cls.kind === "local") {
        addCut(removed(attr.from, attr.to, "local-address", summary(cls.address)));
      } else if (cls.kind === "attachment") {
        addCut(removed(attr.from, attr.to, "attachment", summary(cls.target), { target: cls.target, words: "", width: null }));
      } else if (cls.kind === "vault-note" || cls.kind === "anchor-block") {
        addCut(removed(attr.from, attr.to, "vault-link", summary(labelForRef(cls.ref)), cls.ref));
      }
    }
  }
}

function bareLocalUri(raw: string): boolean {
  let decoded = raw;
  if (raw.includes("&") || raw.includes("%")) {
    for (let round = 0; round < 5; round++) {
      const next = decodeEntities(decoded).replace(/(?:%[\da-f]{2})+/gi, run => decodePct(run));
      if (next === decoded) break;
      decoded = next;
    }
  }
  const colon = raw.indexOf(":");
  if (decoded.lastIndexOf("/") > colon || decoded.lastIndexOf("\\") > colon) return true;
  return /^obsidian:/i.test(decoded) && decoded.lastIndexOf("?") > colon;
}
