"use strict";

const { S, DAY, live, st } = require("./lifecycle-records");
const { shapeOf, isTaken } = require("./lifecycle-steps");
const { _ } = require("./reference-providers");
const { T, O, A, nfc, norm, base, dir, sub, isMd, isDir, iso, byIso, push } = _;

const DEF_EX = ["Archive", "私有", "系统/私有"];
const REG_ID = /^[a-z][a-z0-9-]{0,31}$/;
const SCHEME = /^[A-Za-z][A-Za-z0-9+\-.]*:/;
const SP = /[\s\x1c-\x1f\x85]/, PUNCT = /[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/;
const WIKI = /!?\[\[([^\]|#^\n]+)(?:[#^][^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g;

const walk = (r, skip) => {
  const o = [], q = isDir(r) ? [r] : [];
  while (q.length) for (const c of q.pop().children || []) isDir(c) ? q.push(c) : !skip?.(c.path) && o.push(c.path);
  return o;
};

const relOk = p => st(p, 1024) && p.length > 0 && p[0] !== "/" && !p.includes("\\") && p.split("/").every(s => s && s !== "." && s !== ".." && s[0] !== ".");
const within = (p, f) => typeof p === "string" && typeof f === "string" && Boolean(f) && sub(norm(p), norm(f));
function asUnused(fs0, attachments, registries) {
  const dirs = [attachments, ...registries.map(r => r.files)], own = new Set(registries.map(r => norm(r.path))), isAttachment = p => dirs.some(d => within(p, d)) && !own.has(norm(p));
  return fs0.map(f => (f.type === "orphan-attachment" && !isAttachment(f.path) ? { ...f, type: "unused-file", written: "derived" } : f));
}
const exPath = (p, s) => (s?.excluded || DEF_EX).some(f => within(p, f));
const countedNote = (p, s, { exists = () => true, configDir = ".obsidian" } = {}) =>
  typeof p === "string" && isMd(p) && !within(p, configDir) && !exPath(p, s) && !within(p, s.files) && exists(p);
const serialize = m => JSON.stringify(m, null, 2) + "\n";

function codePointCompare(a, b) {
  const l = [...String(a)], r = [...String(b)];
  for (let i = 0; i < l.length && i < r.length; i++) if (l[i] !== r[i]) return l[i].codePointAt(0) - r[i].codePointAt(0);
  return l.length - r.length;
}
function compareParts(a, b) {
  const l = String(a).split("/"), r = String(b).split("/");
  for (let i = 0; i < l.length && i < r.length; i++) { const d = codePointCompare(l[i], r[i]); if (d) return d; }
  return l.length - r.length;
}

function parseDeclarations(s) {
  const o = { version: 1, registries: [], retentionDays: 30, errors: [] };
  if (typeof s !== "string" || !s.trim()) return o;
  let d;
  try { d = JSON.parse(s); } catch { o.errors.push("not JSON"); return o; }
  if (!O(d) || d.version !== 1) { o.errors.push("version"); return o; }
  if (d.archive !== undefined) {
    const n = O(d.archive) ? d.archive.retentionDays : 0;
    if (Number.isInteger(n) && n >= 1 && n <= 3650) o.retentionDays = n; else o.errors.push("retentionDays");
  }
  const ls = Array.isArray(d.registries) ? d.registries : (o.errors.push("registries"), []), ids = new Set();
  for (const e of ls.slice(0, 8)) {
    const dp = dir(e?.path), f = e?.files === undefined ? dp : e.files;
    const bad = !O(e) || Object.keys(e).some(k => !S("id path format files excluded").includes(k))
      || typeof e.id !== "string" || !REG_ID.test(e.id) || ids.has(e.id) || !relOk(e.path) || !/\.json$/i.test(e.path)
      || e.format !== "teamhub-attachments" || (e.files !== undefined && !relOk(e.files)) || !dp || !within(e.path, f)
      || (e.excluded !== undefined && (!Array.isArray(e.excluded) || e.excluded.length > 16 || e.excluded.some(x => !relOk(x))));
    if (bad) { o.errors.push(String(e?.id || "registry")); continue; }
    ids.add(e.id);
    o.registries.push({ id: e.id, path: e.path, format: e.format, files: f, excluded: [...(e.excluded || DEF_EX)] });
  }
  if (ls.length > 8) o.errors.push("too many");
  return o;
}

function maskBackticks(s) {
  const v = T(s);
  if (!v.includes("`")) return v;
  let f = 0;
  return v.split("\n").map(l => {
    const m = /^[ \t]*(`{3,})/.exec(l);
    if (!f && m && !l.slice(m[0].length).includes("`")) { f = m[1].length; return l.replace(/[^\r]/g, " "); }
    if (f) { if (new RegExp(`^[ \\t]*\`{${f},}[ \\t]*\\r?$`).test(l)) f = 0; return l.replace(/[^\r]/g, " "); }
    if (!l.includes("`")) return l;
    const rs = [...l.matchAll(/`+/g)], out = [...l];
    for (let i = 0; i < rs.length; i++) {
      const j = rs.findIndex((x, k) => k > i && x[0].length === rs[i][0].length);
      if (j > 0) { out.fill(" ", rs[i].index, rs[j].index + rs[j][0].length); i = j; }
    }
    return out.join("");
  }).join("\n");
}

function markdownTargets(s) {
  const o = [], src = T(s), st0 = /\]\([\s\x1c-\x1f\x85]*/g, ang = /<([^>\n]+)>/y;
  for (let pos = 0;;) {
    st0.lastIndex = pos;
    const m = st0.exec(src);
    if (!m) return o;
    const p0 = m.index + m[0].length;
    ang.lastIndex = p0;
    const a = ang.exec(src);
    let tgt, end;
    if (a) { tgt = a[1]; end = ang.lastIndex; }
    else {
      const ch = [];
      let d = 0, i = p0;
      while (i < src.length && !SP.test(src[i])) {
        const c = src[i];
        if (c === "\\" && i + 1 < src.length && PUNCT.test(src[i + 1])) { ch.push(src[i + 1]); i += 2; continue; }
        if (c === "(") d++; else if (c === ")") { if (!d) break; d--; }
        ch.push(c);
        i++;
      }
      if (d || (src.slice(p0, i).includes("(") && !(i < src.length && ") \t".includes(src[i])))) {
        for (end = p0; end < src.length && !SP.test(src[end]) && src[end] !== ")"; end++);
        tgt = src.slice(p0, end);
      } else { tgt = ch.join(""); end = i; }
    }
    if (tgt) { o.push(tgt); pos = end; } else pos = m.index + 1;
  }
}

function localPath(x, decode = true) {
  if (typeof x !== "string" || x.includes("{{") || x.includes("<%")) return "";
  let u = x.replace(/^[\x00-\x20]+/, "").replace(/[\t\r\n]/g, "");
  if (SCHEME.test(u) || u.startsWith("//")) return "";
  u = u.split("#")[0].split("?")[0];
  return !decode || !u || !u.includes("%") ? u : u.replace(/(?:%[0-9A-Fa-f]{2})+/g, r => new TextDecoder().decode(Uint8Array.from(r.slice(1).split("%"), h => parseInt(h, 16))));
}

function resolveFrom(note, p) {
  if (typeof p !== "string" || !p || p[0] === "/") return "";
  const ps = String(note).split("/").slice(0, -1);
  for (const s of p.split("/")) {
    if (!s || s === ".") continue;
    if (s === "..") { if (!ps.length) return ""; ps.pop(); } else ps.push(s);
  }
  return ps.join("/");
}

function noteTargets(note, s) {
  const o = new Set(), mk = maskBackticks(s);
  const addR = p => { const r = resolveFrom(note, p); if (r) o.add(norm(r)); };
  for (const x of markdownTargets(mk)) addR(localPath(x, true));
  WIKI.lastIndex = 0;
  for (let m; (m = WIKI.exec(mk));) {
    const p = localPath(m[1].replace(/\\$/, "").trim(), false);
    if (p) { if (!p.startsWith("./") && !p.startsWith("../")) o.add(norm(p)); addR(p); }
  }
  return o;
}

const sameArr = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

function planRegistry(man, spec, facts = {}) {
  const { exists: ex = () => false, size: sz = () => null, forward: fwd = () => "", removed: rm = () => false, counted: cnt = () => false, noteForward: nf = () => "" } = facts;
  const parsed = facts.parsed instanceof Map ? [...facts.parsed] : [], pN = new Set(parsed.map(([n]) => nfc(n)));
  const rows = man.assets, own = new Set(rows.filter(r => O(r) && typeof r.path === "string").map(r => r.path)), reg = new Set([...own].map(norm));
  const changes = [], dropped = [], findings = [], next = [], miss = [], hist = [], sized = [];
  for (const r of rows) {
    if (!O(r) || typeof r.path !== "string") { next.push(r); continue; }
    const bef = r.path;
    let p = bef;
    if (!ex(bef)) {
      const tgt = fwd(bef), held = norm(tgt) === norm(bef) ? own.has(tgt) : reg.has(norm(tgt)), pr = Boolean(tgt) && !held && ex(tgt);
      const ts = pr ? sz(tgt) : null, bad = pr && ts !== null && Number.isInteger(r.bytes) && ts !== r.bytes;
      if (pr && !bad) { p = tgt; reg.delete(norm(bef)); reg.add(norm(tgt)); }
      else if (rm(bef)) { reg.delete(norm(bef)); dropped.push(r); continue; }
      else { if (bad) sized.push(tgt); (exPath(bef, spec) ? hist : miss).push(bef); }
    } else {
      const b = sz(bef);
      if (b !== null && Number.isInteger(r.bytes) && b !== r.bytes) sized.push(bef);
    }
    const out = { ...r, path: p }, ch = {};
    if (p !== bef) {
      ch.path = [bef, p];
      if (Array.isArray(r.original_names)) {
        out.original_names = [...new Set([...r.original_names, base(bef), base(p)])];
        if (!sameArr(out.original_names, r.original_names)) ch.names = [r.original_names, out.original_names];
      }
    }
    if (Array.isArray(r.related_notes)) {
      const kp = [];
      for (const n of r.related_notes) if (typeof n === "string" && !pN.has(nfc(n))) {
        const x = cnt(n) ? n : nf(n);
        if (x && (x === n || (cnt(x) && !pN.has(nfc(x))))) kp.push(x);
      }
      for (const [n, ts] of parsed) if (cnt(n) && ts.has(norm(p))) kp.push(n);
      out.related_notes = [...new Set(kp)].sort(codePointCompare);
      if (!sameArr(out.related_notes, r.related_notes)) ch.notes = [r.related_notes, out.related_notes];
    }
    if (Object.keys(ch).length) changes.push({ row: bef, ...ch });
    next.push(out);
  }
  next.sort((a, b) => (O(a) && O(b) && typeof a.path === "string" && typeof b.path === "string" ? compareParts(a.path, b.path) : 0));
  const changed = changes.length > 0 || dropped.length > 0 || rows.some((r, i) => O(r) && O(next[i]) && r.path !== next[i].path);
  const unreg = A(facts.files).filter(p => !reg.has(norm(p)) && norm(p) !== norm(spec.path) && !isMd(p) && !p.split("/").some(s => s[0] === "."));
  for (const [type, arr, written] of [["registry-missing", miss, "person"], ["registry-changed", sized, "person"], ["registry-unregistered", unreg, "person"], ["registry-history", hist, "derived"]]) {
    if (arr.length) findings.push({ type, registry: spec.id, count: arr.length, paths: arr.slice(0, 5), written });
  }
  return { manifest: { ...man, assets: next }, changed, changes, dropped, findings };
}

function movesOfOperations(ops) {
  const ls = A(ops).filter(live).sort(byIso), byId = new Map(ls.map(o => [o.id, o])), o = [];
  for (const op of ls) {
    if (op.action === "archive") {
      for (const d of op.documents || []) if (d.to && d.to !== d.path && isTaken(op, d.path)) o.push({ from: d.path, to: d.to, at: op.at, op: op.id });
      for (const a of op.attachments || []) if (a.choice === "archive" && a.done && a.to) o.push({ from: a.path, to: a.to, at: op.at, op: op.id });
    } else if (op.action === "restore") {
      const back = new Map((op.documents || []).map(d => [nfc(d.path), d.to || d.path]));
      for (const id of op.restores || []) for (const d of byId.get(id)?.documents || []) if (d.to && back.has(nfc(d.path))) o.push({ from: d.to, to: back.get(nfc(d.path)), at: op.at, op: op.id });
      for (const a of op.attachments || []) if (a.to && a.done) o.push({ from: a.to, to: a.path, at: op.at, op: op.id });
    }
  }
  return o;
}

function removalsOfOperations(ops) {
  const o = new Set();
  for (const op of A(ops)) if (op?.action === "delete" && live(op)) {
    for (const a of op.attachments || []) if (a.choice === "delete" && a.done) o.add(norm(a.path));
  }
  return o;
}

function forwarder(moves) {
  const ls = A(moves).filter(e => e && typeof e.from === "string" && typeof e.to === "string" && e.from && e.to && norm(e.from) !== norm(e.to))
    .sort((a, b) => iso(a.at, b.at));
  const by = new Map();
  ls.forEach((m, i) => push(by, norm(m.from), i));
  return path => {
    let c = path, ix = 0;
    for (let s = 0; ix < ls.length && s < 32; s++) {
      let best = ls.length;
      const nc = nfc(c), lc = norm(nc);
      for (let e = lc.length;;) {
        const b = by.get(lc.slice(0, e));
        if (b) for (const p of b) if (p >= ix) { if (p < best) best = p; break; }
        const sl = lc.lastIndexOf("/", e - 1);
        if (sl <= 0) break;
        e = sl;
      }
      if (best >= ls.length) break;
      const m = ls[best], nf = nfc(m.from);
      c = norm(nf) === lc ? m.to : m.to + nc.slice(nf.length);
      ix = best + 1;
    }
    return c === path ? "" : c;
  };
}

function expiredBatches(ops, { now = Date.now(), retentionDays = 30, exists = () => false, reverted = new Set() } = {}) {
  const o = [];
  for (const op of A(ops)) {
    if (!op || op.action !== "archive" || reverted.has(op.id) || !live(op)) continue;
    const age = now - Date.parse(op.at);
    if (!(age > retentionDays * DAY)) continue;
    const left = shapeOf(op).roots.filter(d => d.to && exists(d.to)).map(d => d.to);
    if (left.length) o.push({ operation: op.id, at: op.at, actor: op.actor, days: Math.floor(age / DAY), paths: left.slice(0, 5), count: left.length });
  }
  return o;
}

module.exports = {
  relOk, within, walk, asUnused, parseDeclarations, serialize, planRegistry, countedNote, noteTargets, codePointCompare, compareParts,
  movesOfOperations, removalsOfOperations, forwarder, expiredBatches, resolveFrom, maskBackticks,
};
