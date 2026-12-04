"use strict";

const { personColor } = require("../collab/person-style");

const PUNCT_CHAR = /[\p{P}\p{S}]/u, ESCAPABLE = /^[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]$/;
const THEMATIC_BREAK = /^[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const STARTS_CACHE_MAX = 16, SECTION_CACHE_MAX = 64;
const owned = new WeakMap(), startsCache = new Map(), sectionAnchorsCache = new Map();
let largeStarts = { text: null, list: [0] };

const conflicted = r => Object.keys(r?.conflicts || {}).length > 0;
const thematicBreak = line => THEMATIC_BREAK.test(line);
const isSpace = ch => !ch || /\s/.test(ch);
const isPunct = ch => Boolean(ch && PUNCT_CHAR.test(ch));
const charStep = (s, i, end) => i + 1 < end && s.charCodeAt(i) >= 0xd800 && s.charCodeAt(i) <= 0xdbff && s.charCodeAt(i + 1) >= 0xdc00 && s.charCodeAt(i + 1) <= 0xdfff ? 2 : 1;

function stackedRanges(ranges, length) {
  const valid = ranges.filter(r => Number.isInteger(r.from) && Number.isInteger(r.to) && r.from >= 0 && r.to > r.from && r.to <= length && r.owner && r.id);
  if (!valid.length) return [];
  const pts = new Set(); for (const r of valid) { pts.add(r.from); pts.add(r.to); }
  const points = [...pts].sort((a, b) => a - b), sorted = valid.sort((a, b) => a.from - b.from || a.to - b.to || a.owner.localeCompare(b.owner) || a.id.localeCompare(b.id));
  const lanes = new Map(), ends = [], hues = new Map(), open = new Set(), out = [];
  const hue = o => hues.get(o) ?? (hues.set(o, personColor(o)), hues.get(o));
  for (const r of sorted) { let k = ends.findIndex(e => e <= r.from); if (k < 0) k = ends.length; ends[k] = r.to; lanes.set(r.id, k); }
  for (let i = 0, next = 0; i < points.length - 1; i++) {
    const from = points[i], to = points[i + 1];
    while (next < sorted.length && sorted[next].from <= from) open.add(sorted[next++]);
    for (const r of open) if (r.to <= from) open.delete(r);
    if (!open.size) continue;
    const marks = [...open].map(r => ({ id: r.id, topicId: r.topicId || r.id, owner: r.owner, lane: lanes.get(r.id), hue: hue(r.owner) }));
    if (marks.length > 1) marks.sort((a, b) => a.lane - b.lane);
    out.push({ from, to, marks });
  }
  return out;
}

function underlineStyle(marks) {
  const depth = Math.max(...marks.map(m => m.lane)) + 1;
  return `background-image:${marks.map(m => `linear-gradient(hsl(${m.hue} 65% 50%),hsl(${m.hue} 65% 50%))`).join(",")};background-size:${marks.map(() => "100% 2px").join(",")};background-position:${marks.map(m => `left bottom ${m.lane * 3}px`).join(",")};background-repeat:no-repeat;padding-bottom:${depth * 3}px;line-height:calc(1.5em + ${depth * 3}px)`;
}

const documentOf = (c, p) => c && typeof p === "string" && p ? (typeof c.document === "function" ? c.document(p) : c.documents?.().find(d => d.path === p) || null) : null;

function threadOwners(api) {
  let rev = null; try { rev = typeof api?.journalRevision === "function" ? api.journalRevision() : null; } catch {}
  const cached = api && typeof api === "object" ? owned.get(api) : null;
  if (rev !== null && rev !== undefined && cached?.revision === rev) return cached.result;
  const comments = api?.list?.("comment") || [], res = new Map();
  for (const r of comments) if (r.values.documentId === r.id && !r.values.parentId && !conflicted(r)) res.set(r.id, { resolved: Boolean(r.values.resolved), owners: new Set() });
  for (const r of comments) { const e = res.get(r.values.documentId); if (e && !e.resolved && !r.values.deleted && !conflicted(r)) e.owners.add(r.values.owner); }
  const final = new Map([...res].map(([id, e]) => [id, { resolved: e.resolved, owners: [...e.owners] }]));
  if (rev !== null && rev !== undefined && api && typeof api === "object") owned.set(api, { revision: rev, result: final });
  return final;
}

function documentAnchors(api, path, rawHash) {
  if (documentOf(api?.comments, path)?.documentHash !== rawHash) return [];
  const owners = threadOwners(api), ids = typeof api.comments.topicsOn === "function" ? api.comments.topicsOn(path) : null;
  return (ids ? ids.filter(id => owners.has(id)).map(id => [id, owners.get(id)]) : [...owners]).flatMap(([topicId, { resolved, owners: list }]) => {
    const loc = api.comments.location(topicId);
    if (loc.path !== path) return [];
    if (loc.status === "pending") return [{ topicId, status: "pending", from: null, to: null, exact: false, deleted: false, resolved, owners: list }];
    if (loc.documentHash !== rawHash) return [];
    if (loc.status === "attached" && Number.isInteger(loc.from) && (loc.to > loc.from || loc.deleted))
      return [{ topicId, status: "attached", from: loc.from, to: loc.to, exact: loc.exact !== false, deleted: Boolean(loc.deleted), resolved, owners: list, structure: loc.mode === "structure" }];
    return loc.status === "ambiguous" || loc.status === "detached" ? [{ topicId, status: loc.status, from: null, to: null, exact: false, deleted: false, resolved, owners: list }] : [];
  });
}

const attachedRanges = (api, path, hash) => documentAnchors(api, path, hash).filter(a => a.status === "attached" && !a.resolved && a.to > a.from)
  .flatMap(a => a.owners.map(owner => ({ id: `${a.topicId}:${owner}`, topicId: a.topicId, owner, from: a.from, to: a.to })));

function scanStarts(text) { const list = [0]; for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) list.push(i + 1); return list; }
function lineStarts(text) {
  if (typeof text === "string" && text.length <= 262144) {
    const hit = startsCache.get(text);
    if (hit) { startsCache.delete(text); startsCache.set(text, hit); return hit; }
    const list = scanStarts(text); startsCache.set(text, list);
    if (startsCache.size > STARTS_CACHE_MAX) startsCache.delete(startsCache.keys().next().value);
    return list;
  }
  if (largeStarts.text !== text) largeStarts = { text, list: scanStarts(text) };
  return largeStarts.list;
}
function clearSectionCaches() { startsCache.clear(); sectionAnchorsCache.clear(); largeStarts = { text: null, list: [0] }; }

function sectionSlice(source, info) {
  if (typeof source !== "string" || !info || !Number.isInteger(info.lineStart) || !Number.isInteger(info.lineEnd)) return null;
  if (typeof info.text === "string" && source !== info.text) return null;
  const list = lineStarts(source);
  if (info.lineStart < 0 || info.lineEnd < info.lineStart || info.lineEnd >= list.length) return null;
  const from = list[info.lineStart], end = info.lineEnd + 1 < list.length ? list[info.lineEnd + 1] - 1 : source.length;
  return { from, end };
}
function exactSectionMap(source, info, rendered) {
  if (source !== info.text) return null;
  const s = sectionSlice(source, info);
  return s && s.end - s.from === rendered.length && source.slice(s.from, s.end) === rendered ? { from: s.from, length: rendered.length } : null;
}

function scanBackticks(seq, i, hi) {
  let n = 1; while (i + n < hi && seq[i + n].ch === "`") n++;
  for (let j = i + n; j <= hi - n; j++) if (seq[j].ch === "`") {
    let m = 0; while (j + m < hi && seq[j + m].ch === "`") m++;
    if (m === n) return [n, j];
    j += m - 1;
  }
  return [n, -1];
}
function findClose(seq, openIdx, endIdx, openCh, closeCh, skipCode) {
  for (let i = openIdx + 1, depth = 1; i < endIdx; i++) {
    const ch = seq[i].ch;
    if (ch === "\\" && i + 1 < endIdx) { i++; continue; }
    if (skipCode && ch === "`") { const [n, c] = scanBackticks(seq, i, endIdx); if (c !== -1) i = c + n - 1; continue; }
    if (ch === openCh) depth++; else if (ch === closeCh && --depth === 0) return i;
  }
  return -1;
}
function extractBlockSlices(raw) {
  const chunks = []; let cur = [], fence = null;
  for (let ls = 0; ls <= raw.length;) {
    const nl = raw.indexOf("\n", ls), le = nl === -1 ? raw.length : nl, line = raw.slice(ls, le), fm = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) { if (fm && fm[1][0] === fence.ch && fm[1].length >= fence.len && !fm[2].trim()) fence = null; else chunks.push({ code: true, from: ls, to: le }); }
    else if (fm && (fm[1][0] !== "`" || !fm[2].includes("`"))) { if (cur.length) { chunks.push({ code: false, lines: cur }); cur = []; } fence = { ch: fm[1][0], len: fm[1].length }; }
    else {
      const q = /^(?:[ \t]*>[ \t]?)+/.exec(line); let off = q ? q[0].length : 0, fb = false, fa = false, stripH = false, m;
      const rest = line.slice(off);
      if (q && (m = /^[ \t]*\[![^\]]+\][+-]?[ \t]*/.exec(rest))) { off += m[0].length; fb = true; }
      else if (!q && thematicBreak(rest)) { off = line.length; fb = true; }
      else if (/^[ \t]{0,3}#{1,6}(?:[ \t]+|$)/.test(rest)) { off += /^[ \t]{0,3}#{1,6}[ \t]*/.exec(rest)[0].length; fb = fa = stripH = true; }
      else if ((m = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX/\-?!]\][ \t]+)?/.exec(rest)) || (m = /^[ \t]*\[\^[^\]]+\]:[ \t]*/.exec(rest))) { off += m[0].length; fb = true; }
      let be = le; if (stripH) { const tr = /[ \t]+#+[ \t]*$/.exec(raw.slice(ls + off, le)); if (tr) be -= tr[0].length; }
      if (fb && cur.length) { chunks.push({ code: false, lines: cur }); cur = []; }
      if (be > ls + off) cur.push({ from: ls + off, to: be });
      if (fa && cur.length) { chunks.push({ code: false, lines: cur }); cur = []; }
    }
    if (nl === -1) break; ls = nl + 1;
  }
  if (cur.length) chunks.push({ code: false, lines: cur });
  return chunks;
}

function matchInlineSeq(seq, lo, hi, hidden) {
  const delims = [], findPair = (s, ch1, ch2) => { for (let j = s; j + 1 < hi; j++) if (seq[j].ch === ch1 && seq[j + 1].ch === ch2) return j; return -1; };
  for (let i = lo; i < hi;) {
    const ch = seq[i].ch;
    if (ch === "\\" && i + 1 < hi && ESCAPABLE.test(seq[i + 1].ch)) { hidden[i] = 1; i += 2; continue; }
    if (ch === "%" && i + 1 < hi && seq[i + 1].ch === "%") { const c = findPair(i + 2, "%", "%"); if (c !== -1) { hidden.fill(1, i, c + 2); i = c + 2; continue; } }
    if (ch === "`") {
      const [n, c] = scanBackticks(seq, i, hi);
      if (c !== -1) {
        hidden.fill(1, i, i + n); hidden.fill(1, c, c + n);
        if (c - (i + n) >= 3 && seq[i + n].ch === " " && seq[c - 1].ch === " ") for (let k = i + n + 1; k < c - 1; k++) if (seq[k].ch !== " ") { hidden[i + n] = hidden[c - 1] = 1; break; }
        i = c + n; continue;
      }
      i += n; continue;
    }
    if (ch === "!" && i + 2 < hi && seq[i + 1].ch === "[" && seq[i + 2].ch === "[") { const c = findPair(i + 3, "]", "]"); if (c !== -1) { hidden.fill(1, i, c + 2); i = c + 2; continue; } }
    if (ch === "!" && i + 1 < hi && seq[i + 1].ch === "[") {
      const cb = findClose(seq, i + 1, hi, "[", "]", true), cp = cb !== -1 && cb + 1 < hi && seq[cb + 1].ch === "(" ? findClose(seq, cb + 1, hi, "(", ")", false) : -1;
      if (cp !== -1) { hidden.fill(1, i, cp + 1); i = cp + 1; continue; }
    }
    if (ch === "[" && i + 1 < hi && seq[i + 1].ch === "[") {
      let c = -1, pipe = -1;
      for (let j = i + 2; j + 1 < hi; j++) { if (seq[j].ch === "|" && pipe === -1) pipe = j; if (seq[j].ch === "]" && seq[j + 1].ch === "]") { c = j; break; } }
      if (c !== -1) { hidden.fill(1, i, pipe !== -1 ? pipe + 1 : i + 2); hidden[c] = hidden[c + 1] = 1; matchInlineSeq(seq, pipe !== -1 ? pipe + 1 : i + 2, c, hidden); i = c + 2; continue; }
    }
    if (ch === "[") {
      const cb = findClose(seq, i, hi, "[", "]", true), cp = cb !== -1 && cb + 1 < hi && seq[cb + 1].ch === "(" ? findClose(seq, cb + 1, hi, "(", ")", false) : -1;
      if (cp !== -1) { hidden[i] = 1; hidden.fill(1, cb, cp + 1); matchInlineSeq(seq, i + 1, cb, hidden); i = cp + 1; continue; }
    }
    if (ch === "<") {
      let end = -1, sl = ""; for (let j = i + 1; j < hi; j++) { if (seq[j].ch === ">") { end = j; break; } sl += seq[j].ch; }
      if (end !== -1) {
        if (/^(?:https?:\/\/|mailto:)[^\s<]+$/i.test(sl)) { hidden[i] = hidden[end] = 1; i = end + 1; continue; }
        if (/^\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*)?\/?$/.test(sl)) { hidden.fill(1, i, end + 1); i = end + 1; continue; }
      }
    }
    if (ch === "*" || ch === "_" || ch === "~" || ch === "=") {
      let len = 1; while (i + len < hi && seq[i + len].ch === ch) len++;
      if (ch === "*" || ch === "_" || len === 2) {
        const prev = i > lo ? seq[i - 1].ch : "", next = i + len < hi ? seq[i + len].ch : "";
        const left = !isSpace(next) && (!isPunct(next) || isSpace(prev) || isPunct(prev)), right = !isSpace(prev) && (!isPunct(prev) || isSpace(next) || isPunct(next));
        const canOpen = ch === "_" ? left && (!right || isPunct(prev)) : left, canClose = ch === "_" ? right && (!left || isPunct(next)) : right;
        if (canOpen || canClose) delims.push({ ch, start: i, origLen: len, len, canOpen, canClose });
      }
      i += len; continue;
    }
    i++;
  }
  const openers = [];
  for (const cl of delims) {
    if (!cl.canClose || cl.len <= 0) { if (cl.canOpen && cl.len > 0) openers.push(cl); continue; }
    while (cl.len > 0) {
      let idx = -1;
      for (let s = openers.length - 1; s >= 0; s--) {
        const o = openers[s];
        if (o.len <= 0 || o.ch !== cl.ch || ((o.canClose || cl.canOpen) && (o.origLen + cl.origLen) % 3 === 0 && (o.origLen % 3 !== 0 || cl.origLen % 3 !== 0))) continue;
        idx = s; break;
      }
      if (idx === -1) break;
      const o = openers[idx], use = o.ch === "~" || o.ch === "=" ? 2 : (o.len >= 2 && cl.len >= 2 ? 2 : 1);
      if (use > o.len || use > cl.len) break;
      hidden.fill(1, o.start + o.len - use, o.start + o.len); hidden.fill(1, cl.start + cl.origLen - cl.len, cl.start + cl.origLen - cl.len + use);
      o.len -= use; cl.len -= use; openers.length = o.len > 0 ? idx + 1 : idx;
    }
    if (cl.canOpen && cl.len > 0) openers.push(cl);
  }
}

function scanUnits(text, from, to, keepSpace, out) {
  for (let i = from; i < to;) {
    const step = charStep(text, i, to), ch = step === 2 ? text.slice(i, i + 2) : text[i];
    if (keepSpace || !isSpace(ch)) out.push(keepSpace ? { ch, pos: i, len: step } : { ch, from: i, to: i + step, pos: i, len: step });
    i += step;
  }
}
function extractPlainUnits(raw) {
  const units = [];
  for (const chunk of extractBlockSlices(raw)) {
    if (chunk.code) { scanUnits(raw, chunk.from, chunk.to, false, units); continue; }
    const seq = [];
    chunk.lines.forEach((l, li) => { if (li > 0) seq.push({ ch: " ", pos: -1, len: 1 }); scanUnits(raw, l.from, l.to, true, seq); });
    const hidden = new Uint8Array(seq.length);
    matchInlineSeq(seq, 0, seq.length, hidden);
    for (let i = 0; i < seq.length; i++) if (!hidden[i] && seq[i].pos >= 0 && !isSpace(seq[i].ch)) units.push({ ch: seq[i].ch, from: seq[i].pos, to: seq[i].pos + seq[i].len });
  }
  return units;
}

function alignByLCS(P, pLo, pHi, R, rLo, rHi, pairs) {
  const n = pHi - pLo, m = rHi - rLo; if (n <= 0 || m <= 0) return;
  const stride = m + 1, dp = new Uint16Array((n + 1) * stride);
  for (let i = n - 1; i >= 0; i--) { const ch = P[pLo + i].ch, row = i * stride, nr = row + stride; for (let j = m - 1; j >= 0; j--) dp[row + j] = ch === R[rLo + j].ch ? 1 + dp[nr + j + 1] : Math.max(dp[nr + j], dp[row + j + 1]); }
  for (let i = 0, j = 0; i < n && j < m;) {
    const row = i * stride, nr = row + stride;
    if (P[pLo + i].ch === R[rLo + j].ch && dp[row + j] === 1 + dp[nr + j + 1]) pairs.push([pLo + i++, rLo + j++]);
    else if (dp[nr + j] >= dp[row + j + 1]) i++; else j++;
  }
}
function findBestAnchor(P, pLo, pHi, R, rLo, rHi, minLen, uniqueOnly) {
  const n = pHi - pLo, m = rHi - rLo; if (n < minLen || m < minLen) return null;
  const seen = new Map(), keyOf = (arr, s) => { let k = ""; for (let t = 0; t < minLen; t++) k += arr[s + t].ch; return k; };
  for (let i = pLo; i <= pHi - minLen; i++) {
    const k = keyOf(P, i), prev = seen.get(k);
    if (uniqueOnly) { if (prev === undefined) seen.set(k, i); else if (prev !== -2) seen.set(k, -2); }
    else if (!prev) seen.set(k, [i]); else if (prev.length < 16) prev.push(i);
  }
  let best = null;
  for (let j = rLo; j <= rHi - minLen;) {
    const hit = seen.get(keyOf(R, j));
    if (uniqueOnly && hit !== undefined && hit >= 0) {
      let len = minLen; while (hit + len < pHi && j + len < rHi && P[hit + len].ch === R[j + len].ch) len++;
      if (!best || len > best.len) best = { pAt: hit, rAt: j, len };
      j += len; continue;
    }
    if (!uniqueOnly && hit) {
      const target = pLo + Math.round(((j - rLo) / Math.max(1, m)) * n);
      let pAt = hit[0], dist = Math.abs(pAt - target);
      for (const c of hit) { const d = Math.abs(c - target); if (d < dist) { pAt = c; dist = d; } }
      let len = minLen; while (pAt + len < pHi && j + len < rHi && P[pAt + len].ch === R[j + len].ch) len++;
      if (!best || len > best.len || (len === best.len && dist < best.dist)) best = { pAt, rAt: j, len, dist };
      j += len; continue;
    }
    j++;
  }
  return best;
}
function alignSlice(P, pLo, pHi, R, rLo, rHi, pairs, depth = 0) {
  while (pLo < pHi && rLo < rHi && P[pLo].ch === R[rLo].ch) pairs.push([pLo++, rLo++]);
  const suffix = []; while (pHi > pLo && rHi > rLo && P[pHi - 1].ch === R[rHi - 1].ch) suffix.push([--pHi, --rHi]);
  if (pLo < pHi && rLo < rHi) {
    if ((pHi - pLo) * (rHi - rLo) <= 2500) alignByLCS(P, pLo, pHi, R, rLo, rHi, pairs);
    else if (depth < 40) {
      const a = findBestAnchor(P, pLo, pHi, R, rLo, rHi, 4, true) || findBestAnchor(P, pLo, pHi, R, rLo, rHi, 2, true) || findBestAnchor(P, pLo, pHi, R, rLo, rHi, 4, false);
      if (a) { alignSlice(P, pLo, a.pAt, R, rLo, a.rAt, pairs, depth + 1); for (let k = 0; k < a.len; k++) pairs.push([a.pAt + k, a.rAt + k]); alignSlice(P, a.pAt + a.len, pHi, R, a.rAt + a.len, rHi, pairs, depth + 1); }
    }
  }
  for (let k = suffix.length - 1; k >= 0; k--) pairs.push(suffix[k]);
}
const lowerBound = (arr, pred) => { let lo = 0, hi = arr.length; while (lo < hi) { const mid = (lo + hi) >>> 1; if (pred(arr[mid])) lo = mid + 1; else hi = mid; } return lo; };

function buildSectionResult(from, length, renderedLength, anchors) {
  return {
    from, length, renderedLength, formatted: true,
    range(df, dt) {
      const s = Math.max(0, df - from), e = Math.min(length, dt - from); if (e <= s || !anchors.length) return null;
      const f = lowerBound(anchors, a => a.sTo <= s); if (f >= anchors.length || anchors[f].sFrom >= e) return null;
      const l = lowerBound(anchors, a => a.sFrom < e) - 1; return l < f ? null : { from: anchors[f].rPos, to: anchors[l].rPos + anchors[l].rLen };
    },
    sourceRange(rf, rt) {
      if (!anchors.length) return null;
      const lo = Math.max(0, Math.min(renderedLength, rf)), hi = Math.max(lo, Math.min(renderedLength, rt)), f = lowerBound(anchors, a => a.rPos < lo);
      if (lo === hi) {
        const prev = f > 0 ? anchors[f - 1] : null, next = f < anchors.length ? anchors[f] : null;
        if (next?.rPos === lo) return { from: from + next.sFrom, to: from + next.sFrom };
        if (prev && prev.rPos + prev.rLen === lo) return { from: from + prev.sTo, to: from + prev.sTo };
        const pos = prev && next ? (lo - prev.rPos <= next.rPos - lo ? prev.sTo : next.sFrom) : prev ? prev.sTo : next.sFrom;
        return { from: from + pos, to: from + pos };
      }
      if (f >= anchors.length || anchors[f].rPos >= hi) return null;
      const l = lowerBound(anchors, a => a.rPos < hi) - 1; return l < f ? null : { from: from + anchors[f].sFrom, to: from + anchors[l].sTo };
    },
    renderedAt(rel) {
      if (!anchors.length) return 0;
      const idx = lowerBound(anchors, a => a.sTo <= Math.max(0, Math.min(length, rel)));
      return idx < anchors.length ? anchors[idx].rPos : Math.min(renderedLength, anchors.at(-1).rPos + anchors.at(-1).rLen);
    },
  };
}

function formattedSectionMap(source, info, rendered) {
  if (typeof rendered !== "string") return null;
  const s = sectionSlice(source, info); if (!s) return null;
  const raw = source.slice(s.from, s.end); if (!raw || !rendered) return null;
  if (raw === rendered) {
    const len = raw.length;
    return { from: s.from, length: len, renderedLength: len, formatted: false,
      range(df, dt) { const a = Math.max(0, df - s.from), b = Math.min(len, dt - s.from); return b > a ? { from: a, to: b } : null; },
      sourceRange(rf, rt) { const l = Math.max(0, Math.min(len, rf)), h = Math.max(l, Math.min(len, rt)); return { from: s.from + l, to: s.from + h }; },
      renderedAt(rel) { return Math.max(0, Math.min(len, rel)); } };
  }
  const key = raw.length + rendered.length <= 8192 ? `${raw}\0${rendered}` : "";
  const remember = val => { if (key) { if (sectionAnchorsCache.size >= SECTION_CACHE_MAX) sectionAnchorsCache.delete(sectionAnchorsCache.keys().next().value); sectionAnchorsCache.set(key, val); } return val; };
  if (key && sectionAnchorsCache.has(key)) { const hit = sectionAnchorsCache.get(key); sectionAnchorsCache.delete(key); sectionAnchorsCache.set(key, hit); return hit ? buildSectionResult(s.from, raw.length, rendered.length, hit) : null; }
  const pUnits = extractPlainUnits(raw), rUnits = []; scanUnits(rendered, 0, rendered.length, false, rUnits);
  if (!pUnits.length || !rUnits.length) { remember(null); return null; }
  const pairs = [];
  if (pUnits.length === rUnits.length && pUnits.every((u, i) => u.ch === rUnits[i].ch)) for (let i = 0; i < pUnits.length; i++) pairs.push([i, i]);
  else {
    alignSlice(pUnits, 0, pUnits.length, rUnits, 0, rUnits.length, pairs);
    if (!pairs.length) { remember(null); return null; }
    let good = 0;
    for (let k = 0; k < pairs.length;) { let run = 1; while (k + run < pairs.length && pairs[k + run][0] === pairs[k + run - 1][0] + 1 && pairs[k + run][1] === pairs[k + run - 1][1] + 1) run++; if (run >= 2) good += run; k += run; }
    if (good < Math.min(2, rUnits.length) || (pairs.length / rUnits.length < 0.45 && pairs.length / pUnits.length < 0.6)) { remember(null); return null; }
  }
  const anchors = pairs.map(([pi, ri]) => ({ rPos: rUnits[ri].pos, rLen: rUnits[ri].len, sFrom: pUnits[pi].from, sTo: pUnits[pi].to }));
  remember(anchors); return buildSectionResult(s.from, raw.length, rendered.length, anchors);
}

module.exports = { stackedRanges, underlineStyle, attachedRanges, documentAnchors, threadOwners, exactSectionMap, formattedSectionMap, documentOf, lineStarts, thematicBreak, clearSectionCaches };
