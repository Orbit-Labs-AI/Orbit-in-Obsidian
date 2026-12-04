"use strict";

const { _ } = require("./lifecycle-ops");

const DECLARATION_VERSION = 1, DECLARATION_FILE = "registries.json", RETENTION_DAYS = 30;
const FORMATS = Object.freeze({ "teamhub-attachments": Object.freeze({ rows: "assets", path: "path", names: "original_names", notes: "related_notes", bytes: "bytes" }) });
const DEFAULT_EXCLUDED = Object.freeze(["Archive", "私有", "系统/私有"]);
const ID = /^[a-z][a-z0-9-]{0,31}$/, SCHEME = /^[A-Za-z][A-Za-z0-9+\-.]*:/;
const SP = "\t\n\x0b\x0c\r\x1c\x1d\x1e\x1f \x85\xa0\u{1680}\u{2000}\u{2001}\u{2002}\u{2003}\u{2004}\u{2005}\u{2006}\u{2007}\u{2008}\u{2009}\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}";
const DST = new RegExp("\\]\\([" + SP + "]*", "g"), ANG = /<([^>\n]+)>/y, WIKI_LINK = /!?\[\[([^\]|#^\n]+)(?:[#^][^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g;
const PUNCT = "!\"#$%&'()*+,-./:;<=>?@[\\]^_\x60{|}~";

const rel = p => _.st(p, 1024) && p.length > 0 && p[0] !== "/" && !p.includes("\\") && p.split("/").every(s => s && s !== "." && s !== ".." && s[0] !== ".");
const within = (p, f) => typeof p === "string" && typeof f === "string" && Boolean(f) && _.sub(_.norm(p), _.norm(f));
const excludedPath = (p, s) => (s?.excluded || DEFAULT_EXCLUDED).some(f => within(p, f));
const countedNote = (p, s, { exists = () => true, configDir = ".obsidian" } = {}) =>
  typeof p === "string" && _.isMd(p) && !within(p, configDir) && !excludedPath(p, s) && !within(p, s.files) && exists(p);
const serialize = m => JSON.stringify(m, null, 2) + "\n";

function codePointCompare(a, b) {
  const l = String(a), r = String(b);
  let i = 0, j = 0;
  while (i < l.length && j < r.length) {
    const x = l.codePointAt(i), y = r.codePointAt(j);
    if (x !== y) return x < y ? -1 : 1;
    i += x > 0xffff ? 2 : 1; j += y > 0xffff ? 2 : 1;
  }
  return Math.sign((l.length - i) - (r.length - j));
}

function compareParts(a, b) {
  const l = String(a).split("/"), r = String(b).split("/");
  for (let i = 0; i < Math.min(l.length, r.length); i++) { const o = codePointCompare(l[i], r[i]); if (o) return o; }
  return l.length - r.length;
}

function parseDeclarations(s) {
  const o = { version: 1, registries: [], retentionDays: RETENTION_DAYS, errors: [] };
  if (typeof s !== "string" || !s.trim()) return o;
  let d;
  try { d = JSON.parse(s); } catch { o.errors.push("not JSON"); return o; }
  if (!_.O(d) || d.version !== 1) { o.errors.push("version"); return o; }
  if (d.archive !== undefined) {
    const n = _.O(d.archive) ? d.archive.retentionDays : 0;
    if (Number.isInteger(n) && n >= 1 && n <= 3650) o.retentionDays = n; else o.errors.push("retentionDays");
  }
  const ls = Array.isArray(d.registries) ? d.registries : (o.errors.push("registries"), []), ids = new Set();
  for (const e of ls.slice(0, 8)) {
    const dp = _.dir(e?.path), f = e?.files === undefined ? dp : e.files;
    const bad = !_.O(e) || Object.keys(e).some(k => !["id", "path", "format", "files", "excluded"].includes(k))
      || typeof e.id !== "string" || !ID.test(e.id) || ids.has(e.id) || !rel(e.path) || !/\.json$/i.test(e.path)
      || !Object.hasOwn(FORMATS, e.format) || (e.files !== undefined && !rel(e.files)) || !dp || !within(e.path, f)
      || (e.excluded !== undefined && (!Array.isArray(e.excluded) || e.excluded.length > 16 || e.excluded.some(x => !rel(x))));
    if (bad) { o.errors.push(String(e?.id || "registry")); continue; }
    ids.add(e.id);
    o.registries.push({ id: e.id, path: e.path, format: e.format, files: f, excluded: [...(e.excluded || DEFAULT_EXCLUDED)] });
  }
  if (ls.length > 8) o.errors.push("too many");
  return o;
}

function parseManifest(s, spec) {
  _.chk(typeof s === "string" && s.length <= 33554432);
  const d = JSON.parse(s), f = FORMATS[spec?.format];
  _.chk(Boolean(f) && _.O(d) && Array.isArray(d[f.rows]) && d[f.rows].length <= 1e5);
  return d;
}

function maskBackticks(s) {
  const v = _.T(s);
  if (!v.includes("`")) return v;
  let fence = 0;
  return v.split("\n").map(line => {
    const m = /^[ \t]*(`{3,})/.exec(line);
    if (!fence && m && !line.slice(m[0].length).includes("`")) { fence = m[1].length; return line.replace(/[^\r]/g, " "); }
    if (fence) {
      if (new RegExp(`^[ \\t]*\`{${fence},}[ \\t]*\\r?$`).test(line)) fence = 0;
      return line.replace(/[^\r]/g, " ");
    }
    if (!line.includes("`")) return line;
    let out = "", i = 0;
    while (i < line.length) {
      if (line[i] !== "`") { out += line[i++]; continue; }
      let j = i;
      while (line[j] === "`") j++;
      const n = j - i;
      let end = -1, k = j;
      while ((k = line.indexOf("`", k)) >= 0) {
        let e = k;
        while (line[e] === "`") e++;
        if (e - k === n) { end = e; break; }
        k = e;
      }
      if (end < 0) { out += line.slice(i, j); i = j; }
      else { out += " ".repeat(end - i); i = end; }
    }
    return out;
  }).join("\n");
}

function markdownTargets(s) {
  const o = [], src = _.T(s), st = new RegExp(DST.source, "g"), ang = new RegExp(ANG.source, "y");
  for (let pos = 0;;) {
    st.lastIndex = pos;
    const m = st.exec(src);
    if (!m) return o;
    const at = m.index + m[0].length;
    ang.lastIndex = at;
    const a = ang.exec(src);
    let t, end;
    if (a) { t = a[1]; end = ang.lastIndex; }
    else {
      const ch = [];
      let d = 0, i = at;
      while (i < src.length && !SP.includes(src[i])) {
        const c = src[i];
        if (c === "\\" && i + 1 < src.length && PUNCT.includes(src[i + 1])) { ch.push(src[i + 1]); i += 2; continue; }
        if (c === "(") d++; else if (c === ")") { if (!d) break; d--; }
        ch.push(c); i++;
      }
      if (d || (src.slice(at, i).includes("(") && !(i < src.length && ") \t".includes(src[i])))) {
        for (end = at; end < src.length && !SP.includes(src[end]) && src[end] !== ")"; end++);
        t = src.slice(at, end);
      } else { t = ch.join(""); end = i; }
    }
    if (t) { o.push(t); pos = end; } else pos = m.index + 1;
  }
}

function localPath(t) {
  if (typeof t !== "string" || t.includes("{{") || t.includes("<%")) return "";
  let u = t.replace(/^[\x00-\x20]+/, "").replace(/[\t\r\n]/g, "");
  if (SCHEME.test(u) || u.startsWith("//")) return "";
  u = u.split("#")[0].split("?")[0];
  if (!u || !u.includes("%")) return u;
  return u.replace(/(?:%[0-9A-Fa-f]{2})+/g, r => {
    const b = new Uint8Array(r.length / 3);
    for (let i = 0; i < b.length; i++) b[i] = parseInt(r.slice(i * 3 + 1, i * 3 + 3), 16);
    return new TextDecoder("utf-8", { fatal: false }).decode(b);
  });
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
  const addR = p => { const r = resolveFrom(note, p); if (r) o.add(_.norm(r)); };
  for (const t of markdownTargets(mk)) addR(localPath(t));
  WIKI_LINK.lastIndex = 0;
  for (let m; (m = WIKI_LINK.exec(mk));) {
    const p = localPath(m[1].trim());
    if (p) { if (!p.startsWith("./") && !p.startsWith("../")) o.add(_.norm(p)); addR(p); }
  }
  return o;
}

const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);

function planRegistry(man, spec, facts = {}) {
  const f = FORMATS[spec.format], fn = (k, d) => (typeof facts[k] === "function" ? facts[k] : d);
  const ex = fn("exists", () => false), sz = fn("size", () => null), fwd = fn("forward", () => "");
  const rm = fn("removed", () => false), cnt = fn("counted", () => false), nf = fn("noteForward", () => "");
  const parsed = facts.parsed instanceof Map ? [...facts.parsed] : [], pN = new Set(parsed.map(([n]) => _.nfc(n)));
  const rows = man[f.rows], reg = new Set(rows.filter(r => _.O(r) && typeof r[f.path] === "string").map(r => _.norm(r[f.path])));
  const changes = [], dropped = [], findings = [], next = [], miss = [], hist = [], sized = [];
  for (const r of rows) {
    if (!_.O(r) || typeof r[f.path] !== "string") { next.push(r); continue; }
    const bef = r[f.path];
    let p = bef;
    if (!ex(bef)) {
      const tgt = fwd(bef), pr = Boolean(tgt) && !reg.has(_.norm(tgt)) && ex(tgt);
      const ts = pr ? sz(tgt) : null, bad = pr && ts !== null && Number.isInteger(r[f.bytes]) && ts !== r[f.bytes];
      if (pr && !bad) { p = tgt; reg.delete(_.norm(bef)); reg.add(_.norm(tgt)); }
      else if (rm(bef)) { reg.delete(_.norm(bef)); dropped.push(r); continue; }
      else { if (bad) sized.push(tgt); (excludedPath(bef, spec) ? hist : miss).push(bef); }
    } else {
      const b = sz(bef);
      if (b !== null && Number.isInteger(r[f.bytes]) && b !== r[f.bytes]) sized.push(bef);
    }
    const out = { ...r, [f.path]: p }, ch = {};
    if (p !== bef) ch.path = [bef, p];
    if (p !== bef && Array.isArray(r[f.names])) out[f.names] = [...new Set([...r[f.names], _.base(bef), _.base(p)])];
    if (Array.isArray(r[f.notes])) {
      const kp = [];
      for (const n of r[f.notes]) if (typeof n === "string" && !pN.has(_.nfc(n))) {
        if (cnt(n)) kp.push(n);
        else { const mv = nf(n); if (mv && mv !== n && cnt(mv) && !pN.has(_.nfc(mv))) kp.push(mv); }
      }
      const k = _.norm(p);
      for (const [n, ts] of parsed) if (cnt(n) && ts.has(k)) kp.push(n);
      out[f.notes] = [...new Set(kp)].sort(codePointCompare);
    }
    if (Array.isArray(r[f.names]) && !same(out[f.names], r[f.names])) ch.names = [r[f.names], out[f.names]];
    if (Array.isArray(r[f.notes]) && !same(out[f.notes], r[f.notes])) ch.notes = [r[f.notes], out[f.notes]];
    if (Object.keys(ch).length) changes.push({ row: bef, ...ch });
    next.push(out);
  }
  next.sort((a, b) => (_.O(a) && _.O(b) && typeof a[f.path] === "string" && typeof b[f.path] === "string" ? compareParts(a[f.path], b[f.path]) : 0));
  const ds = new Set(dropped), cs = new Set(changes.map(c => c.row)), kp = rows.filter(r => !ds.has(r));
  const reord = kp.length === next.length && !kp.every((r, i) => !_.O(r) || !_.O(next[i]) || r[f.path] === next[i][f.path] || cs.has(r[f.path]));
  const unreg = _.A(facts.files).filter(p => !reg.has(_.norm(p)) && _.norm(p) !== _.norm(spec.path) && !_.isMd(p) && !p.split("/").some(s => s[0] === "."));
  for (const [type, arr, written] of [["registry-missing", miss, "person"], ["registry-changed", sized, "person"], ["registry-unregistered", unreg, "person"], ["registry-history", hist, "derived"]]) {
    if (arr.length) findings.push({ type, registry: spec.id, count: arr.length, paths: arr.slice(0, 5), written });
  }
  return { manifest: { ...man, [f.rows]: next }, changed: changes.length > 0 || dropped.length > 0 || reord, changes, dropped, findings };
}

function movesOfOperations(ops) {
  const ls = _.A(ops).filter(_.live).slice().sort(_.byIso), byId = new Map(ls.map(o => [o.id, o])), o = [];
  for (const op of ls) {
    if (op.action === "archive") {
      for (const d of op.documents || []) if (d.to && d.to !== d.path) o.push({ from: d.path, to: d.to, at: op.at, op: op.id });
      for (const a of op.attachments || []) if (a.choice === "archive" && a.done && a.to) o.push({ from: a.path, to: a.to, at: op.at, op: op.id });
    } else if (op.action === "restore") {
      const bk = new Set((op.documents || []).map(d => _.nfc(d.path)));
      for (const id of op.restores || []) for (const d of byId.get(id)?.documents || []) if (d.to && bk.has(_.nfc(d.path))) o.push({ from: d.to, to: d.path, at: op.at, op: op.id });
      for (const a of op.attachments || []) if (a.to && a.done) o.push({ from: a.to, to: a.path, at: op.at, op: op.id });
    }
  }
  return o;
}

function removalsOfOperations(ops) {
  const o = new Set();
  for (const op of _.A(ops)) if (op?.action === "delete" && _.live(op)) for (const a of op.attachments || []) if (a.choice === "delete" && a.done) o.add(_.norm(a.path));
  return o;
}

function forwarder(moves) {
  const ls = _.A(moves).filter(e => e && typeof e.from === "string" && typeof e.to === "string" && e.from && e.to && _.norm(e.from) !== _.norm(e.to))
    .slice().sort((a, b) => _.iso(a.at, b.at));
  const by = new Map();
  ls.forEach((m, i) => _.push(by, _.norm(m.from), i));
  return path => {
    let c = path, ix = 0;
    for (let s = 0; ix < ls.length && s < 32; s++) {
      let best = ls.length;
      const nc = _.nfc(c), lc = _.norm(nc);
      for (let e = lc.length;;) {
        const b = by.get(lc.slice(0, e));
        if (b) for (const p of b) if (p >= ix) { if (p < best) best = p; break; }
        const sl = lc.lastIndexOf("/", e - 1);
        if (sl <= 0) break;
        e = sl;
      }
      if (best >= ls.length) break;
      const m = ls[best], nf = _.nfc(m.from);
      c = _.norm(nf) === lc ? m.to : m.to + nc.slice(nf.length);
      ix = best + 1;
    }
    return c === path ? "" : c;
  };
}

function expiredBatches(ops, { now = Date.now(), retentionDays = RETENTION_DAYS, exists = () => false, reverted = new Set() } = {}) {
  const o = [];
  for (const op of _.A(ops)) {
    if (!op || op.action !== "archive" || reverted.has(op.id) || !_.live(op)) continue;
    const age = now - Date.parse(op.at);
    if (!(age > retentionDays * 864e5)) continue;
    const left = (op.documents || []).filter(d => d.to && exists(d.to)).map(d => d.to);
    if (left.length) o.push({ operation: op.id, at: op.at, actor: op.actor, days: Math.floor(age / 864e5), paths: left.slice(0, 5), count: left.length });
  }
  return o;
}

module.exports = {
  DECLARATION_VERSION, DECLARATION_FILE, FORMATS, DEFAULT_EXCLUDED, RETENTION_DAYS, parseDeclarations, parseManifest,
  serialize, planRegistry, countedNote, excludedPath, noteTargets, markdownTargets, localPath, resolveFrom,
  codePointCompare, compareParts, movesOfOperations, removalsOfOperations, forwarder, expiredBatches, within, maskBackticks, WIKI_LINK,
};
