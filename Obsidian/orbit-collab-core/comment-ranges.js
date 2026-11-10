"use strict";
const { personColor } = require("./person-style");
// Partition at every endpoint. One decoration per segment carries every author's
// distinct lane, so nested CM marks never overwrite an earlier underline.
function stackedRanges(ranges, length) {
  const valid = ranges.filter(r => Number.isInteger(r.from) && Number.isInteger(r.to) && r.from >= 0 && r.to > r.from && r.to <= length && r.owner && r.id);
  const points = [...new Set(valid.flatMap(r => [r.from, r.to]))].sort((a, b) => a - b), result = [];
  const lanes = new Map(), ends = [], hues = new Map();
  // Same member color as avatars and mention pills (roster slot, hash fallback).
  const hue = owner => { if (!hues.has(owner)) hues.set(owner, personColor(owner)); return hues.get(owner); };
  for (const range of [...valid].sort((a, b) => a.from - b.from || a.to - b.to || a.owner.localeCompare(b.owner) || a.id.localeCompare(b.id))) {
    const lane = ends.findIndex(end => end <= range.from), index = lane < 0 ? ends.length : lane;
    ends[index] = range.to; lanes.set(range.id, index);
  }
  // Sweep the endpoints with the set of ranges open at each segment: linear in segments plus ranges, not their product.
  const byStart = [...valid].sort((a, b) => a.from - b.from), open = new Set();
  let next = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i], to = points[i + 1];
    while (next < byStart.length && byStart[next].from <= from) open.add(byStart[next++]);
    for (const r of open) if (r.to <= from) open.delete(r);
    const marks = [...open].map(r => ({ id: r.id, topicId: r.topicId || r.id, owner: r.owner, lane: lanes.get(r.id), hue: hue(r.owner) })).sort((a, b) => a.lane - b.lane);
    if (marks.length) result.push({ from, to, marks });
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
// Offsets where each line of `text` starts. Every section of one note asks for the same text, so the last answer is kept.
let starts = { text: null, list: [0] };
function lineStarts(text) {
  if (starts.text !== text) { const list = [0]; for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) list.push(at + 1); starts = { text, list }; }
  return starts.list;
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
module.exports = { stackedRanges, underlineStyle, attachedRanges, documentAnchors, threadOwners, exactSectionMap, documentOf, lineStarts };
