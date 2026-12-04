"use strict";

const { dayKey } = require("../../../../orbit-core/stats/stats");

const TYPES = Object.freeze([
  ["created", "file-plus"], ["edited", "file-pen-line"], ["moved", "file-symlink"], ["deleted", "file-x"], ["attachment", "paperclip"],
  ["task", "list-plus"], ["completed", "circle-check"], ["review", "eye"], ["approved", "badge-check"], ["changes", "file-warning"],
]);
const TYPE_IDS = Object.freeze(TYPES.map(([id]) => id)), HIDDEN_TYPES = Object.freeze(["moved"]), TASKS = "\u0001tasks";
const GENERIC = /^(?:answers?|readme|index|untitled|notes?|未命名|无标题)(?:[\s_-]*\d+)?$/iu, PAGE_TYPES = new Set(["created", "edited", "moved", "deleted"]);

const isMd = p => /\.md$/i.test(p || ""), base = p => String(p || "").split("/").at(-1).replace(/\.md$/i, "");
const parentOf = p => { const s = String(p || ""), i = s.lastIndexOf("/"); return i < 0 ? "" : s.slice(0, i); };
const areaOf = p => { const s = String(p || ""), i = s.indexOf("/"); return i < 0 ? "" : s.slice(0, i); };
const tail = (s, n) => { const v = String(s || ""); return v.length <= n ? v : `…${v.slice(-(n - 1))}`; };
const folderLabel = (f, n = 22) => {
  const ps = String(f || "").split("/").filter(Boolean);
  return ps.length ? tail(ps.slice(-2).join(" / "), n) : "";
  };
const newest = (a, b) => b.at - a.at || String(a.path || a.id || "").localeCompare(String(b.path || b.id || ""));
const addM = (m, k, x) => (m.get(k) || m.set(k, new Set()).get(k)).add(x);
const takeM = (m, k) => { const s = m.get(k); m.delete(k); return s || []; };

function trackRows(entries, match, renMd) {
  const rows = new Map(), at = new Map();
  for (const e of entries || []) for (const ch of e.changes || []) {
    const [c, p, ex] = ch;
    if (c === "R" && isMd(p) === renMd && ex !== p) { for (const r of takeM(at, ex)) { r.path = p; addM(at, p, r); } continue; }
    const hit = match(e, ch);
    if (!hit) continue;
    const old = rows.get(hit[0]), s = old && at.get(old.path);
    if (s?.delete(old) && !s.size) at.delete(old.path);
    rows.set(hit[0], hit[1]); addM(at, hit[1].path, hit[1]);
  }
  return [...rows.values()];
}

function pageRows(entries) {
  const rows = new Map(), at = new Map(), key = (s, p) => `${s}\0${p}`;
  for (const e of entries || []) for (const [c, p, fr] of e.changes || []) {
    if (!"AMDR".includes(c) || !(isMd(p) || (c === "R" && isMd(fr)))) continue;
    const ren = c === "R" && fr !== p;
    if (ren) for (const id of takeM(at, fr)) {
      const r = rows.get(id), nk = key(r.source, p);
      rows.delete(id);
      r.path = p;
      rows.set(nk, r);
      addM(at, p, nk);
      }
    const k = key(e.source, p);
    let r = rows.get(k);
    if (!r) { r = {
      source: e.source, path: p, start: ren ? fr : p, created: c === "A", deleted: false, renamed: false, edits: 0, at: 0 };
      rows.set(k, r);
      addM(at, p, k);
      }
    else if (c === "A") { r.deleted = false; r.edits++; }
    r.at = Math.max(r.at, e.at);
    if (c === "M") r.edits++;
    if (c === "D") r.deleted = true;
    if (ren) r.renamed = true;
  }
  return [...rows.values()].filter(r => !(r.created && r.deleted))
    .map(r => ({ ...r, action: r.deleted ? "deleted" : r.created ? "created" : r.edits ? "edited" : "moved" }));
}

const placeRows = (rows, { exists, shown = () => true }) => (rows || []).filter(r => (r.action === "deleted" ? !exists(r.path) : exists(r.path)) && shown(r.path))
  .map(r => ({ ...r, type: r.action, ...(r.action !== "deleted" && r.renamed && r.start !== r.path ? { from: r.start } : {}) }));
const attachmentRows = (es, { exists, shown = () => true }) => trackRows(es, (e, [c, p]) => (c === "A" && !isMd(p)
  ? [`${e.source}\0${p}`, { type: "attachment", source: e.source, path: p, at: e.at }] : null), false).filter(r => exists(r.path) && shown(r.path));
const reviewRows = es => trackRows(es, (e, [c, p, ex]) => (c === "V"
  ? [`${e.source}\0${p}\0${ex}`, { type: ex === "requested" ? "review" : ex, source: e.source, at: e.at, path: p }] : null), true);
const taskRows = es => {
  const m = new Map();
  for (const e of es || []) for (const [c, id, st] of e.changes
    || []) if (c === "T") m.set(`${e.source}\0${id}\0${st}`, { type: st === "completed" ? "completed" : "task", source: e.source, at: e.at, id });
  return [...m.values()];
  };

function passes(ev, { sources = [], hidden = HIDDEN_TYPES, query = "", text = () => "" } = {}) {
  if (sources.length && !sources.includes(ev.source)) return false;
  if (ev.type !== "provided" && (ev.type === "edited" && ev.renamed ? ["edited", "moved"] : [ev.type]).every(x => hidden.includes(x))) return false;
  const q = String(query || "").trim().toLocaleLowerCase();
  return !q || String(text(ev) || "").toLocaleLowerCase().includes(q);
}

const aggregate = es => [...(es || [])].map((e, i) => ({ ...e, key: `${e.type}:${e.source || ""}:${e.path || e.id
  || i}`, area: e.type === "task" || e.type === "completed" ? TASKS : areaOf(e.path) })).sort(newest);

function repeatedNames(rows) {
  const ps = new Map();
  for (const r of rows || []) if (PAGE_TYPES.has(r.type) && r.path) addM(ps, base(r.path).toLocaleLowerCase(), r.path);
  return new Set([...ps].filter(([, s]) => s.size > 1).map(([n]) => n));
}

function pageTitle(p, rep = new Set()) {
  const n = base(p), par = parentOf(p).split("/").at(-1);
  return par && (GENERIC.test(n.trim()) || rep.has(n.toLocaleLowerCase())) ? `${tail(par, 16)} / ${n}` : n;
}

function groupRows(rows, g = "day") {
  const m = new Map();
  for (const r of rows || []) {
    const k = g === "source" ? `source:${r.source || ""}` : g === "folder" ? `folder:${r.area ?? ""}` : `day:${dayKey(r.at)}`;
    (m.get(k) || m.set(k, { key: k, rows: [] }).get(k)).rows.push(r);
  }
  for (const x of m.values()) x.rows.sort(newest);
  return [...m.values()].sort((a, b) => b.rows[0].at - a.rows[0].at || a.key.localeCompare(b.key));
}

module.exports = {
  TYPES, TYPE_IDS, HIDDEN_TYPES, TASKS, parentOf, folderLabel, pageRows, placeRows, attachmentRows, taskRows, reviewRows, passes, aggregate,
    repeatedNames, pageTitle, dayKey, groupRows };
