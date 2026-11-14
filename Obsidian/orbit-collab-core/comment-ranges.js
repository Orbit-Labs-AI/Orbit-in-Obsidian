"use strict";
const { personColor } = require("./person-style");
// Partition at every endpoint. One decoration per segment carries every author's
// distinct lane, so nested CM marks never overwrite an earlier underline.
function stackedRanges(ranges, length) {
  const valid = ranges.filter(r => Number.isInteger(r.from) && Number.isInteger(r.to) && r.from >= 0 && r.to > r.from && r.to <= length && r.owner && r.id);
  if (!valid.length) return [];
  const pointSet = new Set();
  for (let i = 0; i < valid.length; i++) { pointSet.add(valid[i].from); pointSet.add(valid[i].to); }
  const points = [...pointSet].sort((a, b) => a - b), result = [];
  const lanes = new Map(), ends = [], hues = new Map();
  // Same member color as avatars and mention pills (roster slot, hash fallback).
  const hue = owner => { if (!hues.has(owner)) hues.set(owner, personColor(owner)); return hues.get(owner); };
  const sortedValid = valid.sort((a, b) => a.from - b.from || a.to - b.to || a.owner.localeCompare(b.owner) || a.id.localeCompare(b.id));
  for (let i = 0; i < sortedValid.length; i++) {
    const range = sortedValid[i];
    let index = -1;
    for (let k = 0; k < ends.length; k++) { if (ends[k] <= range.from) { index = k; break; } }
    if (index < 0) index = ends.length;
    ends[index] = range.to; lanes.set(range.id, index);
  }
  // Sweep the endpoints with the set of ranges open at each segment: linear in segments plus ranges, not their product.
  const open = new Set();
  let next = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i], to = points[i + 1];
    while (next < sortedValid.length && sortedValid[next].from <= from) open.add(sortedValid[next++]);
    for (const r of open) if (r.to <= from) open.delete(r);
    if (!open.size) continue;
    const marks = [];
    for (const r of open) marks.push({ id: r.id, topicId: r.topicId || r.id, owner: r.owner, lane: lanes.get(r.id), hue: hue(r.owner) });
    if (marks.length > 1) marks.sort((a, b) => a.lane - b.lane);
    result.push({ from, to, marks });
  }
  return result;
}
function underlineStyle(marks) {
  const depth = Math.max(...marks.map(mark => mark.lane)) + 1;
  return `background-image:${marks.map(m => `linear-gradient(hsl(${m.hue} 65% 50%),hsl(${m.hue} 65% 50%))`).join(",")};background-size:${marks.map(() => "100% 2px").join(",")};background-position:${marks.map(m => `left bottom ${m.lane * 3}px`).join(",")};background-repeat:no-repeat;padding-bottom:${depth * 3}px;line-height:calc(1.5em + ${depth * 3}px)`;
}
const conflicted = record => Object.keys(record?.conflicts || {}).length > 0;
// The service's facts about one note ({ path, documentHash, documentKey }) or null: one lookup where the service offers
// it, else a scan of documents() (older services and test hosts).
function documentOf(comments, path) {
  if (!comments || typeof path !== "string" || !path) return null;
  if (typeof comments.document === "function") return comments.document(path);
  return comments.documents?.().find(doc => doc.path === path) || null;
}
// Distinct live authors of every conflict-free document thread: one underline lane each. Resolved
// threads keep an entry without owners, so a margin card can still show them. Computed once per journal revision
// (Identity's journalRevision): editors and Reading views ask on every refresh.
const owned = new WeakMap();
function threadOwners(api) {
  let revision = null;
  try { revision = typeof api?.journalRevision === "function" ? api.journalRevision() : null; } catch { revision = null; }
  const cached = api && typeof api === "object" ? owned.get(api) : null;
  if (revision !== null && revision !== undefined && cached?.revision === revision) return cached.result;
  const comments = api?.list?.("comment") || [], result = new Map();
  for (const root of comments) if (root.values.documentId === root.id && !root.values.parentId && !conflicted(root)) result.set(root.id, { resolved: Boolean(root.values.resolved), owners: new Set() });
  for (const record of comments) { const entry = result.get(record.values.documentId); if (entry && !entry.resolved && !record.values.deleted && !conflicted(record)) entry.owners.add(record.values.owner); }
  const final = new Map([...result].map(([id, entry]) => [id, { resolved: entry.resolved, owners: [...entry.owners] }]));
  if (revision !== null && revision !== undefined && api && typeof api === "object") owned.set(api, { revision, result: final });
  return final;
}
// Display anchors of the threads on `path` at `rawHash` (offsets BOM-stripped, LF): `attached` with offsets (`exact`
// when a stored basis matched this very text; `deleted` for the place of a deleted passage, from === to), `ambiguous`
// or `detached` without offsets, or `pending` while the service rechecks a changed source. An editor that followed the
// text keeps its own mapped range for anything not exact (editor-extension.js). Capture and writes never use these.
// Only the threads the service bound to `path` are looked at when it can name them (topicsOn).
function documentAnchors(api, path, rawHash) {
  if (documentOf(api?.comments, path)?.documentHash !== rawHash) return [];
  const owners = threadOwners(api), ids = typeof api.comments.topicsOn === "function" ? api.comments.topicsOn(path) : null;
  const threads = ids ? ids.filter(id => owners.has(id)).map(id => [id, owners.get(id)]) : [...owners];
  return threads.flatMap(([topicId, { resolved, owners }]) => {
    const location = api.comments.location(topicId);
    if (location.path !== path) return [];
    if (location.status === "pending") return [{ topicId, status: "pending", from: null, to: null, exact: false, deleted: false, resolved, owners }];
    if (location.documentHash !== rawHash) return [];
    if (location.status === "attached" && Number.isInteger(location.from) && (location.to > location.from || location.deleted)) {
      return [{ topicId, status: "attached", from: location.from, to: location.to, exact: location.exact !== false, deleted: Boolean(location.deleted), resolved, owners }];
    }
    return ["ambiguous", "detached"].includes(location.status) ? [{ topicId, status: location.status, from: null, to: null, exact: false, deleted: false, resolved, owners }] : [];
  });
}
function attachedRanges(api, path, rawHash) {
  return documentAnchors(api, path, rawHash).filter(anchor => anchor.status === "attached" && !anchor.resolved && anchor.to > anchor.from)
    .flatMap(anchor => anchor.owners.map(owner => ({ id: `${anchor.topicId}:${owner}`, topicId: anchor.topicId, owner, from: anchor.from, to: anchor.to })));
}
// Offsets where each line of `text` starts. Keeps recent documents in an LRU map so multi-pane editors never thrash.
const startsCache = new Map();
const STARTS_CACHE_MAX = 16;
let largeStarts = { text: null, list: [0] };
function lineStarts(text) {
  if (typeof text === "string" && text.length <= 262144) {
    const hit = startsCache.get(text);
    if (hit) {
      startsCache.delete(text);
      startsCache.set(text, hit);
      return hit;
    }
    const list = [0];
    for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) list.push(at + 1);
    startsCache.set(text, list);
    if (startsCache.size > STARTS_CACHE_MAX) startsCache.delete(startsCache.keys().next().value);
    return list;
  }
  if (largeStarts.text !== text) {
    const list = [0];
    for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) list.push(at + 1);
    largeStarts = { text, list };
  }
  return largeStarts.list;
}
// Strict mapping: a rendered section's complete text must equal its source.
// Markdown transforms (links, emphasis, math, embeds, hidden syntax) refuse the
// selection; we never search for the selected phrase elsewhere in the document.
function exactSectionMap(source, info, rendered) {
  if (source !== info.text || !Number.isInteger(info.lineStart) || !Number.isInteger(info.lineEnd)) return null;
  const list = lineStarts(source);
  if (info.lineStart < 0 || info.lineEnd < info.lineStart || info.lineEnd >= list.length) return null;
  const from = list[info.lineStart], end = info.lineEnd + 1 < list.length ? list[info.lineEnd + 1] - 1 : source.length;
  if (end - from !== rendered.length || source.slice(from, end) !== rendered) return null;
  return { from, length: rendered.length };
}
const WORD_CHAR = /[\p{L}\p{N}_]/u;
const PUNCT_CHAR = /[\p{P}\p{S}]/u;
const ESCAPABLE = /^[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]$/;
function isSpace(ch) { return !ch || /\s/.test(ch); }
function isPunct(ch) { return Boolean(ch && PUNCT_CHAR.test(ch)); }
function isWord(ch) { return Boolean(ch && WORD_CHAR.test(ch)); }
function appendSlice(seq, raw, from, to) {
  for (let i = from; i < to; i++) seq.push({ ch: raw[i], pos: i });
}
function extractBlockSlices(raw) {
  const chunks = [];
  let current = [], fence = null;
  for (let lineStart = 0; lineStart <= raw.length;) {
    const nl = raw.indexOf("\n", lineStart), lineEnd = nl === -1 ? raw.length : nl;
    const line = raw.slice(lineStart, lineEnd);
    const fenceMatch = line.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence.ch && fenceMatch[1].length >= fence.len && !fenceMatch[2].trim()) {
        fence = null;
      } else {
        chunks.push({ code: true, from: lineStart, to: lineEnd });
      }
      if (nl === -1) break;
      lineStart = nl + 1;
      continue;
    }
    if (fenceMatch && (fenceMatch[1][0] !== "`" || !fenceMatch[2].includes("`"))) {
      if (current.length) { chunks.push({ code: false, lines: current }); current = []; }
      fence = { ch: fenceMatch[1][0], len: fenceMatch[1].length };
      if (nl === -1) break;
      lineStart = nl + 1;
      continue;
    }
    let off = 0;
    const quote = line.match(/^(?:[ \t]*>[ \t]?)+/);
    if (quote) off += quote[0].length;
    const restAfterQuote = line.slice(off);
    let flushBefore = false, flushAfter = false, stripTrailingHashes = false;
    if (quote && /^[ \t]*\[![^\]]+\][+-]?[ \t]*/.test(restAfterQuote)) {
      const callout = restAfterQuote.match(/^[ \t]*\[![^\]]+\][+-]?[ \t]*/);
      off += callout[0].length;
      flushBefore = true;
    } else if (/^[ \t]{0,3}#{1,6}(?:[ \t]+|$)/.test(restAfterQuote)) {
      const heading = restAfterQuote.match(/^[ \t]{0,3}#{1,6}[ \t]*/);
      off += heading[0].length;
      flushBefore = true; flushAfter = true; stripTrailingHashes = true;
    } else if (/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/.test(restAfterQuote)) {
      const list = restAfterQuote.match(/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX/\-?!]\][ \t]+)?/);
      off += list[0].length;
      flushBefore = true;
    } else if (/^[ \t]*\[\^[^\]]+\]:[ \t]*/.test(restAfterQuote)) {
      const fn = restAfterQuote.match(/^[ \t]*\[\^[^\]]+\]:[ \t]*/);
      off += fn[0].length;
      flushBefore = true;
    } else if (/^[ \t]{0,3}(?:[-*_])(?:\s*\1){2,}[ \t]*$/.test(restAfterQuote) && !quote) {
      off = line.length;
      flushBefore = true;
    }
    let bodyEnd = lineEnd;
    if (stripTrailingHashes) {
      const trailing = raw.slice(lineStart + off, lineEnd).match(/[ \t]+#+[ \t]*$/);
      if (trailing) bodyEnd -= trailing[0].length;
    }
    if (flushBefore && current.length) { chunks.push({ code: false, lines: current }); current = []; }
    if (bodyEnd > lineStart + off) current.push({ from: lineStart + off, to: bodyEnd });
    if (flushAfter && current.length) { chunks.push({ code: false, lines: current }); current = []; }
    if (nl === -1) break;
    lineStart = nl + 1;
  }
  if (current.length) chunks.push({ code: false, lines: current });
  return chunks;
}
function findClosingBracket(seq, openIdx, endIdx) {
  let depth = 1;
  for (let i = openIdx + 1; i < endIdx; i++) {
    const ch = seq[i].ch;
    if (ch === "\\" && i + 1 < endIdx) { i++; continue; }
    if (ch === "`") {
      let n = 1; while (i + n < endIdx && seq[i + n].ch === "`") n++;
      let close = -1;
      for (let j = i + n; j <= endIdx - n; j++) {
        if (seq[j].ch === "`") {
          let m = 0; while (j + m < endIdx && seq[j + m].ch === "`") m++;
          if (m === n) { close = j + m - 1; break; }
          j += m - 1;
        }
      }
      if (close !== -1) { i = close; continue; }
    }
    if (ch === "[") depth++;
    else if (ch === "]") { depth--; if (depth === 0) return i; }
  }
  return -1;
}
function findClosingParen(seq, openIdx, endIdx) {
  let depth = 1;
  for (let i = openIdx + 1; i < endIdx; i++) {
    const ch = seq[i].ch;
    if (ch === "\\" && i + 1 < endIdx) { i++; continue; }
    if (ch === "(") depth++;
    else if (ch === ")") { depth--; if (depth === 0) return i; }
  }
  return -1;
}
function matchInlineSeq(seq, lo, hi, hidden) {
  const delims = [];
  for (let i = lo; i < hi;) {
    const ch = seq[i].ch;
    if (ch === "\\" && i + 1 < hi && ESCAPABLE.test(seq[i + 1].ch)) {
      hidden[i] = 1; i += 2; continue;
    }
    if (ch === "%" && i + 1 < hi && seq[i + 1].ch === "%") {
      let close = -1;
      for (let j = i + 2; j + 1 < hi; j++) {
        if (seq[j].ch === "%" && seq[j + 1].ch === "%") { close = j; break; }
      }
      if (close !== -1) {
        for (let k = i; k < close + 2; k++) hidden[k] = 1;
        i = close + 2; continue;
      }
    }
    if (ch === "`") {
      let n = 1; while (i + n < hi && seq[i + n].ch === "`") n++;
      let close = -1;
      for (let j = i + n; j <= hi - n; j++) {
        if (seq[j].ch === "`") {
          let m = 0; while (j + m < hi && seq[j + m].ch === "`") m++;
          if (m === n) { close = j; break; }
          j += m - 1;
        }
      }
      if (close !== -1) {
        for (let k = i; k < i + n; k++) hidden[k] = 1;
        for (let k = close; k < close + n; k++) hidden[k] = 1;
        if (close - (i + n) >= 3 && seq[i + n].ch === " " && seq[close - 1].ch === " ") {
          let hasNonSpace = false;
          for (let k = i + n + 1; k < close - 1; k++) if (seq[k].ch !== " ") { hasNonSpace = true; break; }
          if (hasNonSpace) { hidden[i + n] = 1; hidden[close - 1] = 1; }
        }
        i = close + n; continue;
      }
      i += n; continue;
    }
    if (ch === "!" && i + 2 < hi && seq[i + 1].ch === "[" && seq[i + 2].ch === "[") {
      let close = -1;
      for (let j = i + 3; j + 1 < hi; j++) {
        if (seq[j].ch === "]" && seq[j + 1].ch === "]") { close = j; break; }
      }
      if (close !== -1) { for (let k = i; k < close + 2; k++) hidden[k] = 1; i = close + 2; continue; }
    }
    if (ch === "!" && i + 1 < hi && seq[i + 1].ch === "[") {
      const cb = findClosingBracket(seq, i + 1, hi);
      if (cb !== -1 && cb + 1 < hi && seq[cb + 1].ch === "(") {
        const cp = findClosingParen(seq, cb + 1, hi);
        if (cp !== -1) { for (let k = i; k <= cp; k++) hidden[k] = 1; i = cp + 1; continue; }
      }
    }
    if (ch === "[" && i + 1 < hi && seq[i + 1].ch === "[") {
      let close = -1, pipe = -1;
      for (let j = i + 2; j + 1 < hi; j++) {
        if (seq[j].ch === "|" && pipe === -1) pipe = j;
        if (seq[j].ch === "]" && seq[j + 1].ch === "]") { close = j; break; }
      }
      if (close !== -1) {
        if (pipe !== -1) {
          for (let k = i; k <= pipe; k++) hidden[k] = 1;
        } else {
          hidden[i] = 1; hidden[i + 1] = 1;
        }
        hidden[close] = 1; hidden[close + 1] = 1;
        matchInlineSeq(seq, pipe !== -1 ? pipe + 1 : i + 2, close, hidden);
        i = close + 2; continue;
      }
    }
    if (ch === "[") {
      const cb = findClosingBracket(seq, i, hi);
      if (cb !== -1 && cb + 1 < hi && seq[cb + 1].ch === "(") {
        const cp = findClosingParen(seq, cb + 1, hi);
        if (cp !== -1) {
          hidden[i] = 1;
          for (let k = cb; k <= cp; k++) hidden[k] = 1;
          matchInlineSeq(seq, i + 1, cb, hidden);
          i = cp + 1; continue;
        }
      }
    }
    if (ch === "<") {
      let end = -1, slice = "";
      for (let j = i + 1; j < hi; j++) {
        if (seq[j].ch === ">") { end = j; break; }
        slice += seq[j].ch;
      }
      if (end !== -1) {
        if (/^(?:https?:\/\/|mailto:)[^\s<]+$/i.test(slice)) {
          hidden[i] = 1; hidden[end] = 1; i = end + 1; continue;
        }
        if (/^\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*)?\/?$/.test(slice)) {
          for (let k = i; k <= end; k++) hidden[k] = 1; i = end + 1; continue;
        }
      }
    }
    if (ch === "*" || ch === "_" || ch === "~" || ch === "=") {
      let len = 1; while (i + len < hi && seq[i + len].ch === ch) len++;
      if ((ch === "*" || ch === "_") || len === 2) {
        const prev = i > lo ? seq[i - 1].ch : "";
        const next = i + len < hi ? seq[i + len].ch : "";
        const left = !isSpace(next) && (!isPunct(next) || isSpace(prev) || isPunct(prev));
        const right = !isSpace(prev) && (!isPunct(prev) || isSpace(next) || isPunct(next));
        const canOpen = ch === "_" ? left && (!right || isPunct(prev)) : left;
        const canClose = ch === "_" ? right && (!left || isPunct(next)) : right;
        if (canOpen || canClose) {
          delims.push({ ch, start: i, origLen: len, len, canOpen, canClose });
        }
      }
      i += len; continue;
    }
    i++;
  }
  const openers = [];
  for (const close of delims) {
    if (!close.canClose || close.len <= 0) {
      if (close.canOpen && close.len > 0) openers.push(close);
      continue;
    }
    while (close.len > 0) {
      let idx = -1;
      for (let s = openers.length - 1; s >= 0; s--) {
        const open = openers[s];
        if (open.len <= 0 || open.ch !== close.ch) continue;
        if ((open.canClose || close.canOpen) && (open.origLen + close.origLen) % 3 === 0 && (open.origLen % 3 !== 0 || close.origLen % 3 !== 0)) continue;
        idx = s; break;
      }
      if (idx === -1) break;
      const open = openers[idx];
      const use = (open.ch === "~" || open.ch === "=") ? 2 : (open.len >= 2 && close.len >= 2 ? 2 : 1);
      if (use > open.len || use > close.len) break;
      const openEnd = open.start + open.len, closeStart = close.start + close.origLen - close.len;
      for (let k = openEnd - use; k < openEnd; k++) hidden[k] = 1;
      for (let k = closeStart; k < closeStart + use; k++) hidden[k] = 1;
      open.len -= use; close.len -= use;
      openers.length = open.len > 0 ? idx + 1 : idx;
    }
    if (close.canOpen && close.len > 0) openers.push(close);
  }
}
function extractPlainUnits(raw) {
  const units = [];
  for (const chunk of extractBlockSlices(raw)) {
    if (chunk.code) {
      for (let i = chunk.from; i < chunk.to; i++) if (!isSpace(raw[i])) units.push({ ch: raw[i], from: i, to: i + 1 });
      continue;
    }
    const seq = [];
    for (let li = 0; li < chunk.lines.length; li++) {
      if (li > 0) seq.push({ ch: " ", pos: -1 });
      appendSlice(seq, raw, chunk.lines[li].from, chunk.lines[li].to);
    }
    const hidden = new Uint8Array(seq.length);
    matchInlineSeq(seq, 0, seq.length, hidden);
    for (let i = 0; i < seq.length; i++) {
      if (hidden[i] || seq[i].pos < 0) continue;
      const ch = seq[i].ch;
      if (!isSpace(ch)) units.push({ ch, from: seq[i].pos, to: seq[i].pos + 1 });
    }
  }
  return units;
}
function alignByLCS(P, pLo, pHi, R, rLo, rHi, pairs) {
  const n = pHi - pLo, m = rHi - rLo;
  if (n <= 0 || m <= 0) return;
  const stride = m + 1;
  const dp = new Uint16Array((n + 1) * stride);
  for (let i = n - 1; i >= 0; i--) {
    const ch = P[pLo + i].ch;
    const row = i * stride, nextRow = (i + 1) * stride;
    for (let j = m - 1; j >= 0; j--) {
      if (ch === R[rLo + j].ch) {
        dp[row + j] = 1 + dp[nextRow + j + 1];
      } else {
        const down = dp[nextRow + j], right = dp[row + j + 1];
        dp[row + j] = down >= right ? down : right;
      }
    }
  }
  let i = 0, j = 0;
  while (i < n && j < m) {
    const row = i * stride, nextRow = (i + 1) * stride;
    if (P[pLo + i].ch === R[rLo + j].ch && dp[row + j] === 1 + dp[nextRow + j + 1]) {
      pairs.push([pLo + i, rLo + j]); i++; j++;
    } else if (dp[nextRow + j] >= dp[row + j + 1]) i++;
    else j++;
  }
}
function findBestAnchor(P, pLo, pHi, R, rLo, rHi, minLen) {
  const n = pHi - pLo, m = rHi - rLo;
  if (n < minLen || m < minLen) return null;
  const seen = new Map();
  for (let i = pLo; i <= pHi - minLen; i++) {
    let key = ""; for (let k = 0; k < minLen; k++) key += P[i + k].ch;
    const prev = seen.get(key);
    if (prev === undefined) seen.set(key, i);
    else if (prev !== -2) seen.set(key, -2);
  }
  let best = null;
  for (let j = rLo; j <= rHi - minLen;) {
    let key = ""; for (let k = 0; k < minLen; k++) key += R[j + k].ch;
    const pAt = seen.get(key);
    if (pAt !== undefined && pAt >= 0) {
      let len = minLen;
      while (pAt + len < pHi && j + len < rHi && P[pAt + len].ch === R[j + len].ch) len++;
      if (!best || len > best.len) best = { pAt, rAt: j, len };
      j += len;
    } else j++;
  }
  return best;
}
function alignSlice(P, pLo, pHi, R, rLo, rHi, pairs) {
  while (pLo < pHi && rLo < rHi && P[pLo].ch === R[rLo].ch) pairs.push([pLo++, rLo++]);
  const suffix = [];
  while (pHi > pLo && rHi > rLo && P[pHi - 1].ch === R[rHi - 1].ch) suffix.push([--pHi, --rHi]);
  if (pLo < pHi && rLo < rHi) {
    if ((pHi - pLo) * (rHi - rLo) <= 2500) {
      alignByLCS(P, pLo, pHi, R, rLo, rHi, pairs);
    } else {
      const anchor = findBestAnchor(P, pLo, pHi, R, rLo, rHi, 4) || findBestAnchor(P, pLo, pHi, R, rLo, rHi, 2);
      if (anchor) {
        alignSlice(P, pLo, anchor.pAt, R, rLo, anchor.rAt, pairs);
        for (let k = 0; k < anchor.len; k++) pairs.push([anchor.pAt + k, anchor.rAt + k]);
        alignSlice(P, anchor.pAt + anchor.len, pHi, R, anchor.rAt + anchor.len, rHi, pairs);
      }
    }
  }
  for (let k = suffix.length - 1; k >= 0; k--) pairs.push(suffix[k]);
}
const sectionAnchorsCache = new Map();
const SECTION_CACHE_MAX = 64;

function buildSectionResult(from, length, renderedLength, anchors) {
  return {
    from, length, renderedLength, formatted: true,
    range(docFrom, docTo) {
      const sStart = Math.max(0, docFrom - from), sEnd = Math.min(length, docTo - from);
      if (sEnd <= sStart || !anchors.length) return null;
      let lo = 0, hi = anchors.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (anchors[mid].sTo <= sStart) lo = mid + 1;
        else hi = mid;
      }
      if (lo >= anchors.length || anchors[lo].sFrom >= sEnd) return null;
      const first = lo;
      let hi2 = anchors.length;
      while (lo < hi2) {
        const mid = (lo + hi2) >>> 1;
        if (anchors[mid].sFrom < sEnd) lo = mid + 1;
        else hi2 = mid;
      }
      const last = lo - 1;
      if (last < first) return null;
      return { from: anchors[first].rPos, to: anchors[last].rPos + 1 };
    },
    sourceRange(rFrom, rTo) {
      if (!anchors.length) return null;
      const lo = Math.max(0, Math.min(renderedLength, rFrom)), hi = Math.max(lo, Math.min(renderedLength, rTo));
      if (lo === hi) {
        let aLo = 0, aHi = anchors.length;
        while (aLo < aHi) {
          const mid = (aLo + aHi) >>> 1;
          if (anchors[mid].rPos < lo) aLo = mid + 1;
          else aHi = mid;
        }
        const prev = aLo > 0 ? anchors[aLo - 1] : null;
        const next = aLo < anchors.length ? anchors[aLo] : null;
        if (next && next.rPos === lo) return { from: from + next.sFrom, to: from + next.sFrom };
        if (prev && prev.rPos + 1 === lo) return { from: from + prev.sTo, to: from + prev.sTo };
        const pos = prev && next ? (lo - prev.rPos <= next.rPos - lo ? prev.sTo : next.sFrom) : prev ? prev.sTo : next.sFrom;
        return { from: from + pos, to: from + pos };
      }
      let aLo = 0, aHi = anchors.length;
      while (aLo < aHi) {
        const mid = (aLo + aHi) >>> 1;
        if (anchors[mid].rPos < lo) aLo = mid + 1;
        else aHi = mid;
      }
      if (aLo >= anchors.length || anchors[aLo].rPos >= hi) return null;
      const first = aLo;
      let bHi = anchors.length;
      while (aLo < bHi) {
        const mid = (aLo + bHi) >>> 1;
        if (anchors[mid].rPos < hi) aLo = mid + 1;
        else bHi = mid;
      }
      const last = aLo - 1;
      if (last < first) return null;
      return { from: from + anchors[first].sFrom, to: from + anchors[last].sTo };
    },
    renderedAt(srcRel) {
      if (!anchors.length) return 0;
      const clamped = Math.max(0, Math.min(length, srcRel));
      let lo = 0, hi = anchors.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (anchors[mid].sTo <= clamped) lo = mid + 1;
        else hi = mid;
      }
      if (lo < anchors.length) return anchors[lo].rPos;
      return Math.min(renderedLength, anchors[anchors.length - 1].rPos + 1);
    },
  };
}
function formattedSectionMap(source, info, rendered) {
  if (typeof source !== "string" || typeof rendered !== "string" || !info || !Number.isInteger(info.lineStart) || !Number.isInteger(info.lineEnd)) return null;
  if (typeof info.text === "string" && source !== info.text) return null;
  const list = lineStarts(source);
  if (info.lineStart < 0 || info.lineEnd < info.lineStart || info.lineEnd >= list.length) return null;
  const from = list[info.lineStart], end = info.lineEnd + 1 < list.length ? list[info.lineEnd + 1] - 1 : source.length;
  const raw = source.slice(from, end);
  if (!raw || !rendered) return null;
  if (raw === rendered) {
    const length = raw.length;
    return {
      from, length, renderedLength: rendered.length, formatted: false,
      range(docFrom, docTo) {
        const sStart = Math.max(0, docFrom - from), sEnd = Math.min(length, docTo - from);
        return sEnd > sStart ? { from: sStart, to: sEnd } : null;
      },
      sourceRange(rFrom, rTo) {
        const lo = Math.max(0, Math.min(length, rFrom)), hi = Math.max(lo, Math.min(length, rTo));
        return { from: from + lo, to: from + hi };
      },
      renderedAt(srcRel) { return Math.max(0, Math.min(rendered.length, srcRel)); },
    };
  }
  const canCache = raw.length + rendered.length <= 8192;
  const cacheKey = canCache ? `${raw}\0${rendered}` : "";
  if (cacheKey && sectionAnchorsCache.has(cacheKey)) {
    const cachedAnchors = sectionAnchorsCache.get(cacheKey);
    sectionAnchorsCache.delete(cacheKey);
    sectionAnchorsCache.set(cacheKey, cachedAnchors);
    return cachedAnchors ? buildSectionResult(from, raw.length, rendered.length, cachedAnchors) : null;
  }
  const pUnits = extractPlainUnits(raw), rUnits = [];
  for (let i = 0; i < rendered.length; i++) if (!isSpace(rendered[i])) rUnits.push({ ch: rendered[i], pos: i });
  if (!pUnits.length || !rUnits.length) {
    if (cacheKey) {
      if (sectionAnchorsCache.size >= SECTION_CACHE_MAX) sectionAnchorsCache.delete(sectionAnchorsCache.keys().next().value);
      sectionAnchorsCache.set(cacheKey, null);
    }
    return null;
  }
  const pairs = [];
  if (pUnits.length === rUnits.length && pUnits.every((u, i) => u.ch === rUnits[i].ch)) {
    for (let i = 0; i < pUnits.length; i++) pairs.push([i, i]);
  } else {
    alignSlice(pUnits, 0, pUnits.length, rUnits, 0, rUnits.length, pairs);
    if (!pairs.length) {
      if (cacheKey) {
        if (sectionAnchorsCache.size >= SECTION_CACHE_MAX) sectionAnchorsCache.delete(sectionAnchorsCache.keys().next().value);
        sectionAnchorsCache.set(cacheKey, null);
      }
      return null;
    }
    let good = 0;
    for (let k = 0; k < pairs.length;) {
      let run = 1;
      while (k + run < pairs.length && pairs[k + run][0] === pairs[k + run - 1][0] + 1 && pairs[k + run][1] === pairs[k + run - 1][1] + 1) run++;
      if (run >= 2) good += run;
      k += run;
    }
    if (good < Math.min(2, rUnits.length) || (pairs.length / rUnits.length < 0.45 && pairs.length / pUnits.length < 0.6)) {
      if (cacheKey) {
        if (sectionAnchorsCache.size >= SECTION_CACHE_MAX) sectionAnchorsCache.delete(sectionAnchorsCache.keys().next().value);
        sectionAnchorsCache.set(cacheKey, null);
      }
      return null;
    }
  }
  const anchors = pairs.map(([pi, ri]) => ({ rPos: rUnits[ri].pos, sFrom: pUnits[pi].from, sTo: pUnits[pi].to }));
  if (cacheKey) {
    if (sectionAnchorsCache.size >= SECTION_CACHE_MAX) sectionAnchorsCache.delete(sectionAnchorsCache.keys().next().value);
    sectionAnchorsCache.set(cacheKey, anchors);
  }
  return buildSectionResult(from, raw.length, rendered.length, anchors);
}
module.exports = { stackedRanges, underlineStyle, attachedRanges, documentAnchors, threadOwners, exactSectionMap, formattedSectionMap, documentOf, lineStarts };
