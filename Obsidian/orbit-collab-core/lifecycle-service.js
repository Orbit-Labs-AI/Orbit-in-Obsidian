"use strict";

const fs = require("node:fs");
const nodePath = require("node:path");
const { archivedPath, hiddenPath, safePath, stableId } = require("./markdown");
const { LEGACY_ROOT, place, recordAt, inStore, temporaryPath, within: sWithin } = require("./store-layout");
const { isPersonalTaskPath } = require("./personal-tasks");
const { resolveTop, rootNames, teamConfigPath } = require("./vault-paths");
const { teamFileReader } = require("./team-file");
const { newId, isUuid } = require("../orbit-core/runtime/ids");
const {
  AC, KEYS, STATES, live, validOperation, operationText, parseOperation, operationAt, createOperation, withState,
  validAction, createAction, actionLine, actionFile, st, chk, pick,
} = require("./lifecycle-records");
const { t } = require("../orbit-core/runtime/i18n");
const { taskStoreOf } = require("../orbit-core/collab/document-store");
const { isAbsent } = require("../orbit-core/storage/absent");
const { OPEN_NOTE_CHANGED, saveOpenNote } = require("../orbit-core/storage/open-editor");
const { BLANK, isPage, isRow, keyOf: ik, attachmentKey, planOf, shapeOf, evidenceFor, isTaken, isSame, sameDocument, holds, begin, byFacts, byPerson, perform, abandoned, whereIs, returning } = require("./lifecycle-steps");
const { CanvasLinks } = require("./canvas-links");
const { info, warn, RecoveryFailures } = require("./lifecycle-diagnostics");
const { withSyncHold } = require("./sync-hold");
const { documentIdIn, evidenceOf, filesBelow, takeInOneTurn } = require("./file-evidence");
const { _p: { at } } = require("./path-moves");
const { pathKey, plan, scan, evaluate, pointersOf, createRegistry, builtInProviders, graphOf, _ } = require("./reference-providers");

const { T, O, A, nfc, low, norm, base, dir, stem, sub, err, isMd, isDir, cmp, iso, byIso, safe, push, add, cut, day: localDay } = _;
const F = Object.freeze, S = s => s.split(" ");
const DAY = 864e5, UNDO_TAKEOVER_MS = DAY, AWAY_MS = 1728e5, TRACE_MS = 216e5;
const FIRST_RETRY_MS = 15e3, LAST_RETRY_MS = 3e5, MAX_PATH = 400;
const RESUME_RETRY_MS = 6e4, HOLD_REASON = "archiving, deleting or restoring documents";
const DEF_EX = ["Archive", "私有", "系统/私有"], MEMBER_MARKER = "orbit-member-folder.json";
const PTYPES = S("leak partial-operation forked orphan-attachment unreadable-operation registry-missing registry-changed registry-unregistered registry-unreadable expired-batch cycle dangling-record");
const ACT_FILE = /^([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)\.actions\.jsonl$/, REG_ID = /^[a-z][a-z0-9-]{0,31}$/;
const SCHEME = /^[A-Za-z][A-Za-z0-9+\-.]*:/;
const SP = /[\s\x1c-\x1f\x85]/, PUNCT = /[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/;
const WIKI = /!?\[\[([^\]|#^\n]+)(?:[#^][^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g;
const iGraphs = new WeakMap(), restoreOffers = new WeakMap();

const promotedKey = (i, bySource) => {
  if (i.step !== "promote" || !i.done || i.choice !== "keep") return "";
  const id = i.ref || bySource?.(i.id);
  return id ? "task:" + id : "";
};
const { directories, loadRecords, statK } = require("./lifecycle-load");
const lsG = (app, k, d = null) => safe(() => app.loadLocalStorage?.(k), d);
const lsS = (app, k, v) => { try { app.saveLocalStorage?.(k, v); } catch {} };
const walk = (r, skip) => {
  const o = [], q = isDir(r) ? [r] : [];
  while (q.length) for (const c of q.pop().children || []) isDir(c) ? q.push(c) : !skip?.(c.path) && o.push(c.path);
  return o;
};
const topicOf = ps => stem(ps[0]).replace(/[\\/:*?"<>|#^[\]\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim() || "archive";
const parentIn = (paths, p) => { for (let k = dir(nfc(p)); k; k = dir(k)) if (paths.has(k)) return k; return ""; };
const outermost = fs0 => { const ps = new Map(fs0.map(f => [nfc(f.path), f])); return [...ps.values()].filter(f => !parentIn(ps, f.path)); };

class Changed extends Error { code = "CONFLICT"; leaves = true; }
class Halted extends Error { code = "NOT_READY"; isHalt = true; }
const refused = (message, code) => Object.assign(new Error(message), { code });
const stopped = () => t("Orbit was stopped or reloaded before this was finished. It goes on at its next start.");
const REASONS = {
  changed: () => t("This is not what you confirmed, so Orbit left it as it is."),
  gone: () => t("This file is not at its place any more, so Orbit left it out."),
  unknown: () => t("Orbit was interrupted here and cannot tell what became of this file."),
  touched: () => t("Orbit was interrupted before this file, and it was moved or saved since. Try again if it should still go."),
};
const explain = ({ reason, error }) => (error ? err(error) : REASONS[reason]());
const unrecorded = op => t("An earlier Orbit recorded this {action} without what the files held, so it cannot be tried again. Do it once more for what is still there.", { action: t(op.action) });

const meta = n => ({ title: n?.title || "", owner: n?.owner || "", people: [...(n?.people || [])], status: n?.status || "", source: n?.home?.path || "", written: n?.written || "person" });

async function mkdir(app, d, v) {
  const ad = app.vault.adapter;
  let c = "";
  for (const s of T(d).split("/").filter(Boolean)) {
    c = c ? c + "/" + s : s;
    if (!await ad.exists(c)) try { await (v ? app.vault.createFolder(c) : ad.mkdir(c)); } catch (e) { if (!await ad.exists(c)) throw e; }
  }
}

function returnedIn(op, named, isBack) {
  const { roots, below } = shapeOf(op), back = new Set();
  for (const root of roots) {
    const place = nfc(root.path), pages = below.get(place) || [], hasLeft = isTaken(op, place);
    for (const page of pages) if (named.has(place) || named.has(nfc(page.path)) || (hasLeft && isBack(page, op))) back.add(nfc(page.path));
    if (named.has(place) || (hasLeft && pages.every(page => back.has(nfc(page.path))) && isBack(root, op))) back.add(place);
  }
  return back;
}

function restoreProgress(valid) {
  const recorded = new Map(), revived = new Map(), filesBack = new Map();
  for (const o of valid) if (o.action === "restore") for (const id of o.restores) {
    for (const d of o.documents) add(recorded, id, nfc(d.path));
    for (const i of o.items) if (i.done || !STEP_UNDO[i.step]) add(revived, id, ik(i));
    for (const a of o.attachments) if (a.done) add(filesBack, id, a.to);
  }
  return { recorded, revived, filesBack };
}

function openRestores(valid, { revived, filesBack, backOf, byI, pageNow }) {
  const pending = new Map(), byId = new Map(valid.map(o => [o.id, o]));
  for (const o of valid) if (o.action === "restore" && o.state === "partial") for (const id of o.restores) {
    const source = byId.get(id), isLater = x => x.action !== "restore" && byIso(x, o) > 0;
    const isTakenAgain = key => (byI.get(key) || []).some(e => isLater(e.op) && e.item.choice !== "keep");
    const items = o.items.filter(i => i.choice === "restore" && !i.done && STEP_UNDO[i.step] && !revived.get(id)?.has(ik(i)) && !isTakenAgain(ik(i)));
    const files = o.attachments.filter(a => !a.done && a.to && !filesBack.get(id)?.has(a.to));
    if (!source || !(items.length || files.length)) continue;
    const here = o.documents.filter(d => {
      const now = pageNow(d, o), same = now && sameDocument(evidenceFor(source, d.path), now);
      return Boolean(now) && (same ?? !valid.some(x => isLater(x) && holds(x, now.path, p => backOf.get(x.id).has(p))));
    });
    const part = here.length === o.documents.length ? source : returning(source, here), theirs = new Set([...part.items.map(ik), ...part.attachments.map(a => a.to)]);
    const keys = new Set(items.map(ik).filter(k => theirs.has(k))), linked = new Set(files.map(a => a.to).filter(k => theirs.has(k)));
    if (!keys.size && !linked.size) continue;
    if (!pending.has(id)) pending.set(id, new Map());
    pending.get(id).set(o.id, { documents: here, keys, linked });
  }
  return pending;
}

const unfinished = (o, f) => o.state === "partial" && (o.action === "restore" ? o.restores.some(id => f.pending.get(id)?.has(o.id)) : !f.reverted.has(o.id));

function resolveFacts(list, { docLive = () => false, pageNow = d => (docLive(d.to || d.path) ? { path: d.to || d.path } : null), docBack = d => docLive(d.path), bySource, device = "" } = {}) {
  const valid = A(list).filter(o => o && (live(o) || (o.state === "planned" && o.device === device)));
  const progress = restoreProgress(valid), { recorded, revived } = progress;
  const reverted = new Set(), returned = new Map(), byI = new Map(), tombstones = new Map(), tracked = new Set(), backOf = new Map();
  for (const o of valid) if (o.action !== "restore") {
    const ds = recorded.get(o.id) || new Set(), back = returnedIn(o, ds, docBack), hm = o.documents.filter(d => back.has(nfc(d.path)));
    backOf.set(o.id, back);
    if (hm.length === o.documents.length) { reverted.add(o.id); continue; }
    for (const d of o.documents) { tracked.add(nfc(d.path)); if (d.to) tracked.add(nfc(d.to)); }
    if (hm.length) returned.set(o.id, hm.map(d => d.path));
    const bk = revived.get(o.id);
    for (const i of o.items) if (i.choice !== "left" && i.choice !== "restore" && (i.done || o.state !== "partial") && !bk?.has(ik(i))) {
      push(byI, ik(i), { op: o, item: i });
      const task = promotedKey(i, bySource);
      if (task) push(byI, task, { op: o, item: i });
    }
    for (const d of o.documents) {
      const k = nfc(d.path);
      if (docLive(d.path) || ds.has(k)) continue;
      const pv = tombstones.get(k);
      if (!pv || byIso(o, { at: pv.at, id: pv.op }) > 0) tombstones.set(k, { action: o.action, op: o.id, at: o.at, actor: o.actor, to: d.to });
    }
  }
  const kept = new Set(), archived = new Set(), states = new Map();
  for (const [k, es] of byI) {
    const ids = new Set(es.map(e => e.op.id)), sup = new Set();
    for (const { op } of es) for (const id of op.supersedes) if (ids.has(id) && id !== op.id) sup.add(id);
    const hs = es.filter(e => !sup.has(e.op.id)), kp = hs.filter(e => e.item.choice === "keep");
    const go = hs.filter(e => e.item.choice === "archive" || e.item.choice === "delete"), dc = kp.length ? kp : go;
    if (!dc.length) continue;
    const top = dc.reduce((a, b) => (byIso(a.op, b.op) > 0 ? a : b));
    const st0 = kp.length ? "kept" : go.some(e => e.item.choice === "delete") ? "deleted" : "archived";
    if (st0 === "kept") kept.add(k); else if (go.some(e => e.item.step === "fact")) archived.add(k);
    states.set(k, { state: st0, ops: dc.map(e => e.op.id).sort(), at: top.op.at, actor: top.op.actor, concurrent: hs.length > 1 });
  }
  return { kept, archived, states, tombstones, reverted, returned, tracked, ...progress, pending: openRestores(valid, { ...progress, backOf, byI, pageNow }) };
}

function undoDue(o, { actor = "", admin = false, now = Date.now(), firstSeen = 0, takeoverMs = UNDO_TAKEOVER_MS } = {}) {
  if (!o || o.action === "restore") return { due: false, firstSeen };
  if (o.actor === actor) return { due: true, firstSeen };
  const s = admin ? (Number.isFinite(firstSeen) && firstSeen > 0 ? firstSeen : now) : firstSeen;
  return { due: admin && now - s >= takeoverMs, firstSeen: s };
}
const pendingOn = (l, d) => A(l).filter(o => o?.state === "planned" && o.device === d);

const relOk = p => st(p, 1024) && p.length > 0 && p[0] !== "/" && !p.includes("\\") && p.split("/").every(s => s && s !== "." && s !== ".." && s[0] !== ".");
const within = (p, f) => typeof p === "string" && typeof f === "string" && Boolean(f) && sub(norm(p), norm(f));
const asUnused = (fs0, dirs) => fs0.map(f => (f.type === "orphan-attachment" && !dirs.some(d => within(f.path, d)) ? { ...f, type: "unused-file", written: "derived" } : f));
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
  const rows = man.assets, reg = new Set(rows.filter(r => O(r) && typeof r.path === "string").map(r => norm(r.path)));
  const changes = [], dropped = [], findings = [], next = [], miss = [], hist = [], sized = [];
  for (const r of rows) {
    if (!O(r) || typeof r.path !== "string") { next.push(r); continue; }
    const bef = r.path;
    let p = bef;
    if (!ex(bef)) {
      const tgt = fwd(bef), pr = Boolean(tgt) && !reg.has(norm(tgt)) && ex(tgt);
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

function buildRank(b) {
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\+(\d{4})\.(\d{2})\.(\d{2})(?:-dev\.(\d+))?)?/.exec(T(b));
  return m ? [+m[1] || 0, +m[2] || 0, +m[3] || 0, m[4] ? Number(m[4] + m[5] + m[6]) : 0, m[4] ? (m[7] === undefined ? Number.MAX_SAFE_INTEGER : +m[7]) : 0] : [0, 0, 0, 0, 0];
}
const compareRank = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
  return 0;
};

function electDevice(recs, { admins = [], device = "", build = "", seen = new Map(), now = Date.now(), awayMs = AWAY_MS } = {}) {
  const w = new Set(admins.map(low)), c = new Map();
  for (const r of A(recs)) {
    if (!r || !w.has(low(r.login || "")) || typeof r.device !== "string" || !r.device) continue;
    const tm = Date.parse(r.at || "");
    c.set(r.device, { rank: buildRank(r.build), seen: Math.max(Number.isFinite(tm) ? tm : 0, Number(seen?.get?.(r.device)) || 0) });
  }
  if (device && !c.has(device)) c.set(device, { rank: buildRank(build), seen: Number(seen?.get?.(device)) || 0 });
  const all = [...c], pres = all.filter(([, e]) => now - e.seen <= awayMs);
  const pool = (pres.length ? pres : all).sort((a, b) => compareRank(b[1].rank, a[1].rank) || cmp(a[0], b[0]));
  return { device: pool[0]?.[0] || "", candidates: all.length, present: pres.length, away: all.filter(([, e]) => now - e.seen > awayMs).map(([id]) => id).sort() };
}

function lastStamp(s) {
  const ls = typeof s === "string" ? s.trimEnd().split("\n") : [];
  for (let i = ls.length - 1; i >= 0; i--) try { const v = Date.parse(JSON.parse(ls[i])?.ts || ""); if (Number.isFinite(v)) return v; } catch {}
  return 0;
}

function digestOf(fs0, { now = Date.now() } = {}) {
  const c = new Map();
  for (const f of fs0) if (PTYPES.includes(f.type)) c.set(f.type, (c.get(f.type) || 0) + (Number.isInteger(f.count) ? f.count : 1));
  if (!c.size) return null;
  const ts = [...c.keys()].sort(), total = [...c.values()].reduce((s, v) => s + v, 0), sig = ts.map(k => `${k}=${c.get(k)}`).join(",");
  let h = 0;
  for (const ch of sig) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const title = t("Lifecycle: {count} item(s) need a person", { count: total });
  return {
    title, body: [title, ...ts.map(k => `- ${c.get(k)} × ${k}`), "lifecycle.health / lifecycle.scan"].join("\n").slice(0, 1990),
    key: `lifecycle-digest-${new Date(now).toISOString().slice(0, 10)}-${h.toString(16).padStart(8, "0")}`,
    signature: sig, total, counts: Object.fromEntries(c),
  };
}

class LifecycleMonitor {
  constructor(service) {
    Object.assign(this, {
      service, plugin: service.plugin, app: service.app, healthValue: null, wanted: null, retryTimer: null, running: null,
      inp: 0, lastTr: 0, trF: [], dirtyNotes: new Set(), selfW: new Map(), presC: { at: 0, fs: new Map(), seen: new Map() },
      retryMs: 15000, rSt: 0, refs: [], lq: Promise.resolve(), rq: Promise.resolve(),
    });
  }
  ser(k, fn) { const p = this[k].then(fn, fn); this[k] = p.catch(() => {}); return p; }
  queue(reason, at, trace, imm) {
    const w = this.wanted;
    this.wanted = { reason: w?.reason || reason, trace: Boolean(w?.trace || trace), at, imm: Boolean(w?.imm || imm) };
  }
  start() {
    if (this.started || this.disposed) return;
    this.started = true;
    const ws = this.app?.workspace, host = globalThis.window;
    if (typeof ws?.on === "function") {
      this.refs.push(
        ws.on("orbit-sync:pulled", d => this.request("pull", 5000, { trace: A(d?.changed).length >= 50 })),
        ws.on("orbit-moves:changed", () => this.request("moves", 15000)),
        ws.on("orbit-sync:changed", () => { if (this.waitS && this.syncState().ready) this.request("sync-ready", 5000); }),
      );
    }
    if (host && typeof this.plugin.registerDomEvent === "function") {
      for (const n of ["keydown", "pointerdown", "wheel"]) this.plugin.registerDomEvent(host, n, () => { this.inp = Date.now(); }, { passive: true, capture: true });
    }
    this.tick = setInterval(() => { if (Date.now() - this.lastTr >= TRACE_MS) this.request("period", 0, { trace: true }); }, 6e5);
    this.request("start", 3e4, { trace: true });
  }
  touched(ps = []) {
    if (!this.started) return;
    const now = Date.now();
    for (const [p, u] of this.selfW) if (u < now) this.selfW.delete(p);
    if (ps.length && ps.every(p => this.selfW.has(p))) return;
    for (const p of ps) if (typeof p === "string" && isMd(p) && this.dirtyNotes.size < 5000) this.dirtyNotes.add(p);
    this.request("vault", 15000);
  }
  arm() {
    if (!this.wanted || this.running || this.disposed) return;
    clearTimeout(this.tm);
    this.tm = setTimeout(() => {
      this.tm = null;
      if (this.disposed || this.running || !this.wanted) return;
      if (Date.now() - this.inp < 5000 || this.service.applying || this.plugin.storeMoving) { this.tm = setTimeout(() => this.arm(), 5000); return; }
      const w = this.wanted;
      this.wanted = null;
      void this.pass(w.reason, { trace: w.trace }).catch(error => warn(this.plugin, "monitor-failed", error));
    }, Math.max(0, this.wanted.at - Date.now()));
  }
  request(reason, d = 15000, { trace = false } = {}) {
    if (this.disposed) return;
    this.queue(reason, Math.min(this.wanted?.at ?? Infinity, Date.now() + d), trace, false);
    this.arm();
  }
  async pass(reason = "request", { trace = false } = {}) {
    if (this.disposed) return this.healthValue;
    if (this.running) {
      this.queue(reason, Date.now(), trace, true);
      await this.running.catch(() => {});
      return this.running || this.healthValue;
    }
    this.running = (async () => {
      for (let nx = { reason, trace }; nx && !this.disposed;) {
        await this.run(nx.reason, { trace: nx.trace });
        nx = !this.disposed && this.wanted && (this.wanted.imm || this.wanted.at <= Date.now()) ? this.wanted : null;
        if (nx) this.wanted = null;
      }
      return this.healthValue;
    })();
    try { return await this.running; } finally { this.running = null; this.arm(); }
  }
  async run(reason, { trace }) {
    const t0 = Date.now(), errs = [], dirty = [...this.dirtyNotes];
    this.dirtyNotes.clear();
    await this.presence().catch(error => warn(this.plugin, "presence-failed", error));
    const el = this.election();
    let reg = [], exp = [], dec = null;
    try {
      await this.service.load();
      const s = await this.settleRegistries({ cause: "pass:" + reason, write: el.acting, gate: () => this.syncState(), parse: dirty, trackSkipped: true });
      reg = s.report;
      if (reg.some(e => e.state === "unreadable" || (e.state === "pending" && e.reason !== "not-acting"))) dirty.forEach(p => this.dirtyNotes.add(p));
      s.unparsed.forEach(p => this.dirtyNotes.add(p));
      if (s.unparsed.length) this.request("more", 15000);
    } catch (e) { dirty.forEach(p => this.dirtyNotes.add(p)); errs.push("registries: " + err(e)); }
    if (trace || !this.lastTr) try { this.trF = (await this.service.scan()).findings; this.lastTr = Date.now(); } catch (e) { errs.push("scan: " + err(e)); }
    try {
      dec = await this.declarations();
      exp = expiredBatches(this.ops(), { retentionDays: dec.retentionDays, exists: p => this.service.exists(p), reverted: this.service.facts().reverted });
    } catch (e) { errs.push("archive: " + err(e)); }
    const dirs = [resolveTop(rootNames(this.app), "attachments"), ...(dec?.registries || []).map(s => s.files)];
    const findings = [
      ...asUnused(this.trF, dirs),
      ...reg.flatMap(e => e.findings),
      ...exp.map(e => ({ type: "expired-batch", operation: e.operation, count: e.count, paths: e.paths, days: e.days, written: "person" })),
    ];
    const counts = {}, per = findings.filter(f => PTYPES.includes(f.type));
    findings.forEach(f => { counts[f.type] = (counts[f.type] || 0) + 1; });
    const h = F({
      at: new Date().toISOString(), reason, device: this.service.device(), actor: this.service.actor() || "", acting: el.acting, electedDevice: el.device,
      state: errs.length ? "failed" : per.length ? "attention" : "ok", took: Date.now() - t0, counts, findings: findings.slice(0, 20), total: findings.length,
      needPerson: per.length, registries: reg.map(({ findings: l, ...r }) => ({ ...r, findings: l.length })),
      traced: this.lastTr ? new Date(this.lastTr).toISOString() : "", nextTrace: new Date((this.lastTr || t0) + TRACE_MS).toISOString(), errors: errs,
    });
    this.healthValue = h;
    info(this.plugin, "health", { state: h.state, findings: h.total, person: h.needPerson, took: h.took, acting: h.acting, registries: reg.length, errors: errs.length });
    try { this.plugin.setIssue?.("lifecycle-monitor", errs.length ? new Error(errs.join("; ")) : null); } catch {}
    const wait = el.acting && reg.some(e => e.state === "pending" && e.reason !== "not-acting");
    this.waitS = wait;
    if (!wait) { clearTimeout(this.retryTimer); this.retryTimer = null; this.rSt = 0; }
    else if (!this.disposed && !this.retryTimer) {
      this.retryTimer = setTimeout(() => { this.retryTimer = null; this.request("retry", 0); }, Math.min(this.retryMs * 2 ** this.rSt++, 12e4));
    }
    if (el.acting && !errs.length) await this.digest(findings).catch(error => warn(this.plugin, "digest-failed", error));
    this.app?.workspace?.trigger?.("orbit-lifecycle:health", h);
    return h;
  }
  election() {
    const a = this.service.actor(), dev = this.service.device();
    if (!a || !dev || !this.plugin.isAdmin?.(a)) return { acting: false, device: "", candidates: 0 };
    const recs = safe(() => [...(this.plugin.devices?.values?.() || [])].map(e => e?.record || e).filter(Boolean), []);
    const c = electDevice(recs, { admins: this.plugin.admins?.() || [], device: dev, build: safe(() => this.plugin.suiteBuild?.(), ""), seen: this.presC.seen });
    return { acting: c.device === dev, device: c.device, candidates: c.candidates, away: c.away };
  }
  async presence() {
    const now = Date.now(), pc = this.presC;
    if (pc.at && now - pc.at < 6e5) return pc.seen;
    const ad = this.app?.vault?.adapter, adms = new Set((this.plugin.admins?.() || []).map(low)), seen = new Map(), liveF = new Set();
    if (!ad || !adms.size) return seen;
    const d = new Date(now), baseP = ad.getBasePath?.();
    const tail = async p => {
      if (typeof baseP === "string" && baseP) {
        let fh;
        try {
          fh = await fs.promises.open(nodePath.join(baseP, ...p.split("/")), "r");
          const { size } = await fh.stat(), n = Math.min(size, 8192), buf = Buffer.allocUnsafe(n);
          return n ? buf.subarray(0, (await fh.read(buf, 0, n, size - n)).bytesRead).toString("utf8") : "";
        } catch {} finally { await fh?.close?.().catch(() => {}); }
      }
      return ad.read(p);
    };
    for (const m of [d, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 15))].map(x => x.toISOString().slice(0, 7))) {
      const folder = place("diagnostics") + "/" + m;
      let fs0 = [];
      try { if (await ad.exists(folder)) fs0 = (await ad.list(folder)).files; } catch {}
      for (const p of fs0) {
        const h = /^([A-Za-z0-9-]+)--([A-Za-z0-9-]+)\.jsonl$/.exec(base(p));
        if (!h || !adms.has(low(h[1]))) continue;
        liveF.add(p);
        let sm = "";
        try { sm = statK(await ad.stat(p)); } catch {}
        let v = pc.fs.get(p);
        if (!v || !sm || v.sm !== sm) {
          let raw = "";
          try { raw = await tail(p); } catch {}
          pc.fs.set(p, (v = { sm, seen: lastStamp(raw) }));
        }
        seen.set(h[2], Math.max(seen.get(h[2]) || 0, v.seen));
      }
    }
    for (const k of [...pc.fs.keys()]) if (!liveF.has(k)) pc.fs.delete(k);
    pc.at = now;
    return (pc.seen = seen);
  }
  syncState() {
    const s = this.app?.plugins?.plugins?.["orbit-sync"]?.api, open = { ready: true, reason: "", conflicts: new Set() };
    if (typeof s?.status !== "function") return open;
    return safe(() => {
      const st0 = s.status() || {}, cs = Number(st0.conflicts) > 0 && typeof s.conflicts === "function" ? safe(() => s.conflicts(), []) : [];
      const reason = Number(st0.behind) > 0 ? "sync-behind" : A(st0.waitingMerge).length ? "sync-waiting-merge" : "";
      return { ready: !reason, reason, conflicts: new Set(cs.map(i => norm(i?.path || "")).filter(Boolean)) };
    }, open);
  }
  async declarations() {
    const ad = this.app?.vault?.adapter, p = teamConfigPath(rootNames(this.app), "registries.json");
    const sync = teamFileReader(this.app);
    if (sync) return { path: p, ...parseDeclarations(await sync.readTeamFile("registries.json")) };
    if (!ad || !await ad.exists(p)) { this.decC = null; return { path: p, registries: [], retentionDays: 30, errors: [] }; }
    let sm = "";
    try { sm = typeof ad.stat === "function" ? statK(await ad.stat(p)) : ""; } catch {}
    if (sm && this.decC?.sm === sm) return this.decC.v;
    const v = { path: p, ...parseDeclarations(await ad.read(p)) };
    if (sm) this.decC = { sm, v };
    return v;
  }
  ops() { return safe(() => this.service.operations(), []); }
  settleRegistries(opts = {}) { return this.ser("rq", () => this._settleRegistries(opts)); }
  async awaitingIndex(paths) {
    for (let i = 0; i < paths.length; i += 16) {
      const absent = await Promise.all(paths.slice(i, i + 16).map(path => isAbsent(this.app.vault.adapter, path)));
      if (!absent.every(Boolean)) return true;
    }
    return false;
  }
  async writeRegistry(f, planned, text) {
    const v = this.app.vault, ad = v.adapter, moved = new Error("The registry changed while it was planned.");
    this.selfW.set(f.path, Date.now() + 5000);
    try {
      if (typeof v.process === "function") await v.process(f, now => { if (now !== planned) throw moved; return text; });
      else if (await ad.read(f.path) !== planned) throw moved;
      else await ad.write(f.path, text);
      return true;
    } catch (e) {
      this.selfW.delete(f.path);
      if (e === moved) return false;
      throw e;
    }
  }
  async _settleRegistries({ cause = "", write = false, gate = () => ({ ready: true, reason: "", conflicts: new Set() }), extra = [], parse = [], trackSkipped = false } = {}) {
    const dec = await this.declarations(), report = [], unp = new Set(), sv = this.service, ad = this.app.vault.adapter;
    const cntO = { exists: p => sv.exists(p), configDir: this.app.vault.configDir || ".obsidian" };
    const resL = this.app.metadataCache?.resolvedLinks || {};
    for (const sp of dec.registries) {
      const e = { id: sp.id, path: sp.path, rows: 0, state: "current", changes: 0, removed: 0, findings: [] };
      report.push(e);
      if (inStore(sp.path) || inStore(sp.files)) {
        e.state = "refused";
        e.findings = [{ type: "registry-unreadable", registry: sp.id, path: sp.path, reason: "inside store", written: "person" }];
        continue;
      }
      const f = sv.fileAt(sp.path);
      if (!f) { e.state = "absent"; continue; }
      try {
        const ids = new Set(extra.map(o => o.id)), list = [...this.ops().filter(o => !ids.has(o.id)), ...extra];
        const fromOps = forwarder(movesOfOperations(list)), rems = removalsOfOperations(list);
        const fwd = p => {
          const a = fromOps(p);
          if (a && sv.exists(a)) return sv.fileAt(a)?.path || a;
          const b = sv.follow(p);
          return b && b !== p && sv.exists(b) ? sv.fileAt(b)?.path || b : a || "";
        };
        for (let pass = 0; pass < 2; pass++) {
          const bef = await ad.read(f.path);
          chk(typeof bef === "string" && bef.length <= 33554432 && sp.format === "teamhub-attachments");
          const man = JSON.parse(bef), rows = man?.assets;
          chk(O(man) && Array.isArray(rows) && rows.length <= 1e5);
          const mvS = new Set(), cands = [...parse], missing = new Set();
          const absent = p => {
            if (sv.exists(p)) return false;
            if (relOk(p)) missing.add(p);
            return true;
          };
          for (const o of this.ops()) if (o.action === "restore" && live(o) && Date.now() - Date.parse(o.at) <= 6048e5) cands.push(...o.documents.map(d => d.path));
          for (const r of rows) if (O(r)) {
            const to = typeof r.path === "string" && absent(r.path) ? fwd(r.path) : "";
            if (to) { mvS.add(norm(to)); cands.push(...A(r.related_notes)); }
            for (const n of A(r.related_notes)) if (typeof n === "string" && absent(n)) { const t2 = fwd(n); if (t2) cands.push(t2); }
          }
          e.rows = rows.length;
          if (await this.awaitingIndex([...missing])) {
            e.state = "pending";
            e.reason = "index";
            e.findings = [{ type: "registry-pending", registry: sp.id, count: missing.size, written: "derived" }];
            break;
          }
          if (mvS.size) for (const [fr, ts] of Object.entries(resL)) if (Object.keys(ts || {}).some(k => mvS.has(norm(k)))) cands.push(fr);
          const parsed = new Map(), q = [], seen = new Set();
          for (const raw of new Set(cands.map(p => sv.follow(p)))) {
            const nf = sv.fileAt(raw);
            for (const n of isDir(nf) ? walk(nf) : [raw]) {
              const nk = nfc(n), fl = !seen.has(nk) && countedNote(n, sp, cntO) ? sv.fileAt(n) : null;
              if (!fl) continue;
              seen.add(nk);
              if (q.length < 200) q.push(fl); else unp.add(fl.path);
            }
          }
          for (let i = 0; i < q.length; i += 16) await Promise.all(q.slice(i, i + 16).map(async fl => {
            try {
              const ts = noteTargets(fl.path, await this.app.vault.cachedRead(fl));
              for (const d of Object.keys(resL[fl.path] || {})) ts.add(norm(d));
              parsed.set(fl.path, ts);
            } catch (error) { warn(this.plugin, "registry-note-failed", error, { path: fl.path }); }
          }));
          const pl = planRegistry(man, sp, {
            exists: cntO.exists, size: p => { const x = sv.fileAt(p); return Number.isInteger(x?.stat?.size) ? x.stat.size : null; },
            forward: fwd, noteForward: fwd, removed: p => rems.has(norm(p)), counted: n => countedNote(n, sp, cntO), parsed, files: walk(sv.fileAt(sp.files)),
          });
          e.findings = pl.findings;
          if (!pl.changed) { e.state = "current"; break; }
          e.changes = pl.changes.length;
          e.removed = pl.dropped.length;
          const now = gate();
          let blk = !write ? "not-acting" : !now.ready ? now.reason : now.conflicts?.has(norm(f.path)) ? "sync-conflict" : "";
          if (!blk && !await this.writeRegistry(f, bef, serialize(pl.manifest))) { if (!pass) continue; blk = "changed"; }
          if (blk) {
            e.state = "pending";
            e.reason = blk;
            e.findings = [...e.findings, { type: "registry-pending", registry: sp.id, count: e.changes + e.removed, written: "derived" }];
            break;
          }
          e.state = "updated";
          info(this.plugin, "registry-updated", { registry: sp.id, changes: pl.changes.length, removed: pl.dropped.length });
          await this.record({
            action: "registry.update", target: f.path, cause, summary: `${f.path}: ${pl.changes.length} updated, ${pl.dropped.length} removed`,
            undo: "Restore before values or revert commit", changes: [...pl.changes, ...pl.dropped.map(r => ({ row: r.path, removed: r }))],
          });
          break;
        }
      } catch (er) {
        warn(this.plugin, "registry-failed", er, { registry: sp.id, path: sp.path });
        e.state = "unreadable";
        e.findings = [{ type: "registry-unreadable", registry: sp.id, path: sp.path, reason: err(er).slice(0, 200), written: "person" }];
      }
    }
    return trackSkipped ? { report, unparsed: [...unp] } : report;
  }
  async finalize(op, { parse = [] } = {}) {
    if (this.disposed || !op) return [];
    const a = this.service.actor();
    try {
      return await this.settleRegistries({
        cause: "operation:" + op.id, write: Boolean(a && this.plugin.isAdmin?.(a)), gate: () => this.syncState(),
        extra: [{ ...op, state: op.state === "planned" ? "applied" : op.state }], parse,
      });
    } catch (error) { warn(this.plugin, "finalize-failed", error, { operation: op.id }); return []; }
  }
  async record({ action, target = "", cause = "", summary = "", undo = "", changes = [] }) {
    const actor = this.service.actor(), device = this.service.device();
    if (!actor || !device) return null;
    const entry = createAction({ id: newId(), at: new Date().toISOString(), device, actor, action, target, cause, summary, undo, changes });
    const p = actionFile(place("lifecycle"), device, entry.at), ad = this.app.vault.adapter, ln = actionLine(entry);
    await this.ser("lq", async () => {
      try {
        await this.plugin.workspaceService?.ensureFolder?.(dir(p));
        if (typeof ad.append === "function" && await ad.exists(p)) await ad.append(p, ln);
        else await ad.write(p, (await ad.exists(p) ? await ad.read(p) : "") + ln);
      } catch (error) { warn(this.plugin, "action-log-failed", error, { action, path: p }); }
    });
    return entry;
  }
  async log({ since = "", limit = 100, device = "" } = {}) {
    chk((!since || (typeof since === "string" && Number.isFinite(Date.parse(since)))) && Number.isInteger(limit) && limit >= 1 && limit <= 500 && typeof device === "string");
    const sinceIso = since ? new Date(Date.parse(since)).toISOString() : "", sinceMonth = sinceIso ? sinceIso.slice(0, 7) : "";
    const ad = this.app.vault.adapter, root = place("lifecycle"), out = [], probs = [];
    if (!await ad.exists(root)) return { entries: [], problems: probs, operations: [] };
    for (const folder of (await ad.list(root)).folders.sort().reverse()) {
      const m = base(folder);
      if (sinceMonth && /^\d{4}-\d{2}$/.test(m) && m < sinceMonth) break;
      for (const p of (await ad.list(folder)).files) {
        const own = ACT_FILE.exec(base(p))?.[1] || "";
        if (!own || (device && own !== device)) continue;
        T(await ad.read(p)).split("\n").forEach((l, i) => {
          if (!l.trim()) return;
          try { const e = validAction(JSON.parse(l)); if (!sinceIso || iso(e.at, sinceIso) >= 0) out.push(e); }
          catch (er) { probs.push({ path: p, line: i + 1, reason: err(er) }); }
        });
      }
      if (out.length >= limit * 4) break;
    }
    out.sort((a, b) => byIso(b, a));
    const operations = this.ops().filter(o => !sinceIso || iso(o.at, sinceIso) >= 0).reverse().slice(0, limit).map(o => ({
      ...pick(o, S("id action actor device at state restores")), ...(o.agent ? { agent: o.agent } : {}),
      documents: shapeOf(o).roots.map(({ path, to }) => ({ path, to })),
      attachments: o.attachments.map(({ path, to, choice, done }) => ({ path, to, choice, done })),
    }));
    return { entries: out.slice(0, limit), problems: probs.slice(0, 20), operations };
  }
  async health({ refresh = false } = {}) {
    chk(typeof refresh === "boolean");
    return refresh || !this.healthValue ? this.pass(refresh ? "request" : "first", { trace: true }) : this.healthValue;
  }
  healthLine() {
    const h = this.healthValue;
    if (!h) return t("Lifecycle check: not run yet on this device.");
    if (h.state === "failed") return t("Lifecycle check failed at {at}: {error}", { at: h.at, error: h.errors.join("; ") });
    return h.needPerson
      ? t("Lifecycle check at {at}: {count} item(s) need a person; repairs run on {device}.", { at: h.at, count: h.needPerson, device: h.electedDevice || "-" })
      : t("Lifecycle check at {at}: healthy; repairs run on {device}.", { at: h.at, device: h.electedDevice || "-" });
  }
  async digest(fs0) {
    const d = digestOf(fs0);
    if (!d) return null;
    const k = "orbit-lifecycle-digest:" + this.service.actor(), now = Date.now(), last = lsG(this.app, k);
    if (last && now - (Number(last.at) || 0) < DAY * (last.signature === d.signature ? 7 : 1)) return null;
    const nt = this.app.plugins?.plugins?.["orbit-notify"]?.api, post = nt?.postSystemNotice || nt?.postNotice, adms = (this.plugin.admins?.() || []).filter(Boolean);
    if (typeof post !== "function" || !adms.length) return null;
    const res = await post.call(nt, { to: adms.slice(0, 50), title: d.title, body: d.body, key: d.key, days: 7 });
    lsS(this.app, k, { signature: d.signature, at: now, notice: res?.notice?.id || "" });
    return res;
  }
  dispose() {
    this.disposed = true;
    clearTimeout(this.tm);
    clearTimeout(this.retryTimer);
    clearInterval(this.tick);
    this.refs.splice(0).forEach(r => this.app?.workspace?.offref?.(r));
    for (const m of [this.dirtyNotes, this.selfW, this.presC.fs]) m.clear();
  }
}

const ownRecord = (op, i) => stableId(`orbit-lifecycle\0${op.id}\0${ik(i)}`);
const archiveRef = r => r?.history?.findLast(e => e.patch?.archived !== undefined)?.id || (r?.heads?.length ? stableId(JSON.stringify([...r.heads].sort())) : "");
const STEP_DO = {
  flag: async (api, i, { own, isWritten, sure }) => {
    if (isWritten) return own;
    const r = api.get("decision", i.id);
    if (!r || r.archived) return null;
    sure();
    await api.archive("decision", i.id, { expectedHeads: r.heads, flag: own, beforeWrite: sure });
    return own;
  },
  field: async (api, i, { own, sure }) => {
    const r = api.get("task", i.id);
    if (archiveRef(r) === own) return own;
    if (!r || r.values?.archived === true) return null;
    sure();
    await api.mutate("task", i.id, { archived: true }, { expectedHeads: r.heads, beforeWrite: sure, event: own });
    return archiveRef(api.get("task", i.id));
  },
  purge: async (api, i, { own, isWritten, sure }) => {
    if (isWritten) return own;
    const r = api.hidden(i.kind, i.id) ? null : api.get(i.kind, i.id);
    if (!r) return null;
    sure();
    await api.purge(i.kind, i.id, { expectedHeads: r.heads, receipt: own, beforeWrite: sure });
    return own;
  },
  promote: async (_api, i, { workspace }) => (workspace.promotedTask(i.id) || workspace.get(i.id) ? (await workspace.promote(i.id, {})).id : null),
};
const STEP_UNDO = {
  flag: async (api, i, isOwn) => { const flag = i.ref || T(api.get("decision", i.id)?.archived?.flag); if (isOwn(flag)) await api.unarchive("decision", i.id, { flag }); },
  field: async (api, i) => {
    const r = api.get("task", i.id);
    requireReadable(r ? 0 : 1);
    if (r.values?.archived === true && (!i.ref || i.ref === archiveRef(r))) await api.mutate("task", i.id, { archived: false }, { expectedHeads: r.heads });
  },
  purge: async (api, i, isOwn) => { if (isOwn(i.ref)) await api.restore(i.ref); },
};

const requireReadable = count => chk(!count, t("{count} record(s) to bring back cannot be read on this device; Orbit tries again once they can be read.", { count }));

async function readForUndo(api, items) {
  const cold = i => api?.isCold?.(i.kind, i.id);
  const packed = items.filter(i => i.done && STEP_UNDO[i.step] && cold(i));
  for (let n = 0; n < packed.length; n += 1000) {
    const batch = packed.slice(n, n + 1000);
    try { await api.thaw({ keys: batch.map(i => i.kind + "/" + i.id) }); }
    catch { requireReadable(batch.length); }
    requireReadable(batch.filter(cold).length);
  }
}

class LifecycleService {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, registry: createRegistry(builtInProviders()), records: new Map(), files: new Map(), problems: new Map(), stamps: new Map(),
      rev: 0, tick: 0, failures: new RecoveryFailures(plugin), canvases: new CanvasLinks(), lC: new Map(), judged: new Map(), waits: new Map(), refs: [], monitorValue: null,
    });
  }
  monitor() { return this.disposed ? null : (this.monitorValue ||= new LifecycleMonitor(this)); }
  actor() { return this.plugin.getActor?.() || null; }
  device() { return safe(() => this.plugin.deviceId?.(), ""); }
  fileAt(p) { return at(this.app, p); }
  exists(p) { return Boolean(this.fileAt(p)); }
  docLive(p) { const f = this.fileAt(p); return Boolean(f && !archivedPath(f.path, this.app)); }
  follow(p) { return safe(() => { const n = this.plugin.moves?.resolve?.(p); return typeof n === "string" && n ? n : p; }, p); }
  refusal(a, p, o) {
    const host = this.plugin.access;
    if (typeof host?.can !== "function") return null;
    try {
      const v = host.can(a, p, { actor: this.actor(), ...o });
      if (v?.ok !== false) return null;
      return typeof host.refusalOf === "function" ? host.refusalOf(v) : v;
    } catch { return { reason: "unknown", owners: [] }; }
  }
  can(a, p, o) { return !this.refusal(a, p, o); }
  assertMay(action, paths, dest = null) {
    const no = [];
    for (const p of paths) {
      const r = this.refusal(action === "delete" ? "delete" : "move", p, dest ? { to: dest(p) } : undefined);
      if (!r) continue;
      if (r.reason === "unknown") throw refused(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."), "NOT_READY");
      if (r.reason === "loading") throw refused(t("Access rules are still loading. Wait a moment and try again."), "NOT_READY");
      if (no.push(A(r.owners).length ? `${p} (${r.owners.map(l => "@" + l).join(", ")})` : p) > 2) break;
    }
    chk(!no.length, t("You may not {action} {files}. Ask the people in charge; nothing was changed.", { action: t(action), files: no.join(", ") }));
  }
  held(k, id) { return safe(() => this.plugin.journal?.heldRecord?.(k, id), null); }
  heldK(k) { const i = typeof k === "string" ? k.indexOf(":") : -1; return i > 0 && Boolean(this.held(k.slice(0, i), k.slice(i + 1))); }
  bump() { this.rev++; this.fC = this.tIdx = null; this.lC.clear(); }
  keepOp(op, p) { this.records.set(op.id, op); this.files.set(p, op.id); this.stamps.delete(p); this.bump(); }
  async ensureLoaded() { if (!this.loaded && !this.disposed) await (this.loading ||= this.load().finally(() => { this.loaded = true; this.loading = null; })); }

  async start() {
    if (this.started || this.disposed) return;
    this.started = true;
    const v = this.app?.vault;
    if (typeof v?.on === "function") {
      this.refs = S("create delete rename modify").map(n => v.on(n, (f, o) => {
        if (this.disposed) return;
        const ps = [f?.path, n === "rename" ? o : null].filter(p => typeof p === "string");
        if (ps.some(p => sWithin(p, place("lifecycle")))) return this.sched();
        if (ps.some(p => inStore(p) || hiddenPath(p))) return;
        if (ps.some(p => /\.canvas$/i.test(p))) this.canvases.changed(f);
        if (n === "modify") { const r = ps.filter(p => /\.(md|json)$/i.test(p)); if (r.length) this.monitorValue?.touched(r); return; }
        this.tick++;
        this.fC = this.tIdx = null;
        this.lC.clear();
        if (n !== "delete") this.lookSoon(ps);
        this.monitorValue?.touched(ps);
        this.sched();
        this.announce();
      }));
    }
    if (typeof this.app?.workspace?.on === "function") {
      this.lRef = this.app.workspace.on("orbit-identity:lifecycle", () => { this.lC.clear(); this.tIdx = null; this.announce(); this.sched(); });
    }
    await this.ensureLoaded();
    await this.reconcile();
    await this.settleHolds();
    this.monitor()?.start();
  }
  lookSoon(ps) {
    const { tracked } = this.facts();
    if (!ps.some(p => tracked.has(nfc(p)))) return;
    clearTimeout(this.lookTm);
    this.lookTm = setTimeout(() => void this.recognize().catch(error => warn(this.plugin, "recognize-failed", error)), 0);
  }
  sched(d = 2000) {
    if (this.disposed) return;
    clearTimeout(this.tm);
    this.tm = setTimeout(() => { this.tm = null; void this.load().then(() => this.reconcile()).catch(error => warn(this.plugin, "reconcile-failed", error)); }, d);
  }
  announce() {
    if (this.disposed || this.aTm) return;
    this.aTm = setTimeout(() => { this.aTm = null; if (!this.disposed) this.app.workspace?.trigger?.("orbit-references:changed", { revision: this.rev }); }, 200);
  }

  layoutSwitched() {
    for (const m of [this.records, this.files, this.problems, this.stamps, this.judged]) m.clear();
    this.loaded = false;
    this.bump();
    this.sched(0);
  }
  async load() {
    const res = await loadRecords(this.app, {
      key: "lifecycle", onError: (error, path) => warn(this.plugin, "load-failed", error, { path }),
      files: this.files, records: this.records, problems: this.problems, stamps: this.stamps, dead: () => this.disposed,
      parse: async (f, ad) => {
        const s = await ad.read(f.path), op = operationAt(f.path, s);
        return { id: op.id, rec: op, changed: !this.records.has(op.id) || operationText(this.records.get(op.id)) !== s };
      },
      onTmp: async (f, current) => {
        const ad = this.app.vault.adapter, tgt = f.path.slice(0, -4);
        try {
          const s = await ad.read(f.path), op = parseOperation(s, base(tgt));
          if (!current() || op.device !== this.device()) return;
          const exists = await ad.exists(tgt), cur = this.records.get(op.id);
          if (!current()) return;
          if (!exists || (cur && STATES.indexOf(op.state) > STATES.indexOf(cur.state))) {
            await this.putOpFile(f.path, tgt, s);
            this.keepOp(op, tgt);
          } else if (Date.now() - (f.mtime || 0) > DAY) await ad.remove(f.path);
        } catch (error) { warn(this.plugin, "recover-file-failed", error, { path: f.path }); }
      },
    });
    if (!res) return;
    this.loaded = true;
    if (res.changed) {
      this.bump();
      this.announce();
      const ps = [...this.problems.keys()];
      try { this.plugin.setIssue?.("lifecycle-operations", ps.length ? new Error(`${ps.length} unreadable: ${ps.slice(0, 3).join(", ")}`) : null); } catch {}
    }
    this.notePartial();
  }
  async putOpFile(tmp, tgt, body) {
    const ad = this.app.vault.adapter, b = ad.getBasePath?.();
    if (typeof b === "string" && b) {
      await ad.write(tmp, body);
      await fs.promises.rename(nodePath.join(b, ...tmp.split("/")), nodePath.join(b, ...tgt.split("/")));
      return;
    }
    await ad.write(tgt, body);
    if (tmp !== tgt && await ad.exists(tmp)) await ad.remove(tmp).catch(() => {});
  }
  async writeOp(op) {
    const p = recordAt("lifecycle", op.id, op.at);
    await (this.plugin.workspaceService?.ensureFolder?.(dir(p)) || mkdir(this.app, dir(p)));
    await this.putOpFile(p + ".tmp", p, operationText(op));
    this.keepOp(op, p);
    this.announce();
    return op;
  }

  archCopy(d) {
    if (!d.to) return "";
    if (this.exists(d.to)) return this.fileAt(d.to)?.path || d.to;
    const mv = this.follow(d.to);
    return mv && mv !== d.to && nfc(mv) !== nfc(d.path) && this.exists(mv) && archivedPath(mv, this.app) ? mv : "";
  }
  onDisk(p) { return this.app.vault.adapter.exists(p); }
  async copyOf(entry) {
    const { adapter } = this.app.vault;
    for (const at0 of new Set([entry.to, this.archCopy(entry)])) {
      const info = at0 && await adapter.exists(at0) ? await adapter.stat(at0) : null;
      if (info && (info.type !== "folder" || (await filesBelow(this.app, at0)).length)) return at0;
    }
    return "";
  }
  async freePlace(p) {
    const cutAt = p.lastIndexOf("."), end = cutAt > p.lastIndexOf("/") + 1 ? cutAt : p.length;
    for (let n = 1; ; n++) {
      const free = n > 1 ? `${p.slice(0, end)} ${n}${p.slice(end)}` : p;
      if (!this.exists(free) && !await this.onDisk(free)) return free;
    }
  }
  recordAtPath(p) { return (taskStoreOf(this.app)?.recordsAt?.(p) || []).join("+"); }
  finder() {
    return {
      look: p => evidenceOf(this.app, p), copyOf: entry => this.copyOf(entry), placeOf: entry => this.placeNow(entry),
      isOther: (p, { doc = "" }) => { const now = this.recordAtPath(p); return Boolean(now) && now !== doc; },
    };
  }
  placeNow({ path, to }) {
    const now = this.exists(path) || !to ? "" : this.follow(to);
    return now && now !== to && this.docLive(now) ? now : path;
  }
  pageSince({ path, to }, restore) {
    const p = to || path, ends = safe(() => this.plugin.moves?.trail?.(p, { since: Date.parse(restore.at) }), null) || [p];
    return ends.find(e => this.exists(e)) || this.follow(p);
  }
  pageNow(d, restore) {
    const p = this.pageSince(d, restore);
    return this.docLive(p) ? { path: p, id: documentIdIn(this.app.metadataCache?.getFileCache?.(this.fileAt(p))?.frontmatter), doc: this.recordAtPath(p) } : null;
  }
  docBack(d, op) {
    const known = this.judged.get(op.id + "\0" + nfc(d.path));
    return Boolean(known?.isBack && this.docLive(known.file.path) && known.file === this.fileAt(known.file.path));
  }
  async recognize() {
    const f = this.facts(), finder = this.finder();
    let isNews = false;
    for (const op of this.operations()) {
      if (op.action === "restore" || !live(op) || f.reverted.has(op.id)) continue;
      const recorded = f.recorded.get(op.id);
      for (const entry of op.documents) {
        const at0 = nfc(entry.path), file = this.fileAt(this.placeNow(entry)), key = op.id + "\0" + at0, known = this.judged.get(key), stamp = statK(file?.stat) + ":" + this.tick;
        if (!file || !this.docLive(file.path) || recorded?.has(at0) || !isTaken(op, at0)) continue;
        if (known?.file === file && (known.isBack || known.stamp === stamp)) continue;
        const found = await whereIs(op, entry, finder).catch(error => { warn(this.plugin, "recognize-failed", error, { operation: op.id, path: entry.path }); return null; });
        if (this.disposed) return;
        const latest = this.judged.get(key);
        if (!found || (latest?.isBack && latest.file === file)) continue;
        const isBack = found.isBack && (found.isSure || shapeOf(op).below.has(at0));
        this.judged.set(key, { file, stamp, isBack, isUnsure: found.isBack && !isBack });
        isNews ||= isBack;
      }
    }
    if (isNews) { this.bump(); this.announce(); }
  }
  offerUnsure() {
    const { recorded } = this.facts(), isUnsure = (op, d) => { const known = this.judged.get(op.id + "\0" + nfc(d.path)); return known?.isUnsure && known.file === this.fileAt(known.file.path) && !recorded.get(op.id)?.has(nfc(d.path)); };
    for (const op of this.operations()) { const unsure = op.action === "restore" ? [] : op.documents.filter(d => isUnsure(op, d)); if (unsure.length) this.offer(op, unsure); }
  }
  offer(op, entries) {
    const key = "orbit-lifecycle-offered:" + op.actor, told = A(lsG(this.app, key)), fresh = entries.filter(d => !told.includes(op.id + ":" + d.path));
    if (op.actor !== this.actor() || !fresh.length || !this.hasMore(op, fresh)) return;
    lsS(this.app, key, [...told, ...fresh.map(d => op.id + ":" + d.path)].slice(-500));
    const files = fresh.slice(0, 3).map(d => d.path).join(", ");
    this.tell(op.action === "delete"
      ? t("{files} is there again, but it is not word for word what you deleted, so Orbit left what went with it deleted. If it is the same page, choose Restore with what went with it… in its menu.", { files })
      : t("{files} is there again, but it is not word for word what you archived, so Orbit left what went with it in the archive. If it is the same page, choose Restore with what went with it… in its menu.", { files }));
  }
  hasMore(op, documents) {
    const { revived } = this.facts(), isKnown = op.documents.length === 1 || op.items.some(isRow), part = isKnown ? returning(op, documents) : op;
    return part.items.some(i => !isRow(i) && ["flag", "field", "purge", "promote", "fact"].includes(i.step) && !revived.get(op.id)?.has(ik(i))) || part.attachments.some(a => a.done && a.choice === "archive");
  }
  async partOf(op, documents, places0 = []) {
    const { recorded, revived, filesBack } = this.facts(), back = new Set([...(recorded.get(op.id) || []), ...documents.map(d => nfc(d.path))]);
    const isWhole = op.documents.every(d => back.has(nfc(d.path)) || !isTaken(op, d.path)), isKnown = op.documents.length === 1 || op.items.some(isRow);
    const part = isWhole ? op : isKnown ? returning(op, documents) : await this.byPointers(op, [...documents.flatMap(d => [d.path, d.to]), ...places0]);
    return {
      isWhole, items: part.items.filter(i => !isRow(i) && !revived.get(op.id)?.has(ik(i))),
      attachments: part.attachments.filter(a => a.done && a.choice === "archive" && a.to && !filesBack.get(op.id)?.has(a.to)),
    };
  }
  async byPointers(op, ps) {
    const g = await this.undoGraph(op), w = new Set(ps.filter(Boolean).map(pathKey)), { bySource } = this.view(), ks = new Set();
    const inW = r => { const k = pathKey(g.docs.get(r)?.path || r); return w.has(k) || Boolean(parentIn(w, k)); }, go = op.items.filter(i => i.choice === "archive" || i.choice === "delete");
    for (const i of op.items) {
      const n = g.nodes.get(i.choice === "archive" || i.choice === "delete" ? ik(i) : promotedKey(i, bySource));
      if (n && pointersOf(n).some(inW)) ks.add(ik(i));
    }
    for (let ch = true; ch;) {
      ch = false;
      for (const i of go) { const k = ik(i); if (!ks.has(k) && [...(g.downstream.get(k) || [])].some(x => ks.has(x))) { ks.add(k); ch = true; } }
    }
    const linked = new Set(), mc = this.app.metadataCache;
    for (const p of w) {
      for (const d of Object.keys(mc?.resolvedLinks?.[p] || {})) linked.add(d);
      const open = new Set(Object.keys(mc?.unresolvedLinks?.[p] || {}).flatMap(l => [l, resolveFrom(p, l)]));
      for (const a of open.size ? op.attachments : []) if (open.has(a.path) || open.has(base(a.path))) linked.add(a.to);
    }
    return { items: op.items.filter(i => ks.has(ik(i))), attachments: op.attachments.filter(a => linked.has(a.to)) };
  }
  mayFinish(op) {
    const a = this.actor();
    return live(op) && op.action !== "restore" && a && (op.actor === a || this.plugin.isAdmin?.(a));
  }
  retryActors(restores) {
    const { pending } = this.facts(), actors = new Set();
    for (const restore of restores) for (const id of restore.restores) {
      const actor = this.records.get(id)?.actor;
      if (actor && actor !== this.actor() && pending.get(id)?.get(restore.id)?.keys.size) actors.add(actor);
    }
    return [...actors];
  }
  retrySource(op, f) {
    if (!unfinished(op, f)) return null;
    if (op.action !== "restore") return this.mayFinish(op) ? op.id : null;
    return op.restores.find(id => f.pending.get(id)?.has(op.id) && this.mayFinish(this.records.get(id)));
  }
  partials() {
    const f = this.facts();
    return this.operations().filter(o => this.retrySource(o, f));
  }
  notePartial() {
    const n = this.partials().length;
    const msg = n ? new Error(t("{count} archive, delete or restore operation(s) ended with problems. Open Rebuild caches and clean up to see them and try again.", { count: n })) : null;
    try { this.plugin.setIssue?.("lifecycle-partial", msg); } catch {}
  }
  async withLock(fn) {
    if (this.applying) throw new Error(t("Orbit is already archiving or deleting documents. Please wait."));
    const p = Promise.resolve().then(fn);
    this.applying = p;
    try { return await p; }
    catch (error) {
      if (error?.beforeWork || error?.syncWaits) warn(this.plugin, error.syncWaits ? "sync-waits" : "sync-hold-failed", error);
      throw error;
    } finally { if (this.applying === p) this.applying = null; }
  }
  async withSync(work, { operationId = "" } = {}) {
    let started = false, finished = false, result;
    try {
      await withSyncHold(this.app, { reason: HOLD_REASON, operationId }, async () => {
        started = true;
        result = await work();
        finished = true;
      });
      this.plugin.setIssue?.("lifecycle-sync", null);
      return result;
    } catch (error) {
      if (!started) {
        if (!error?.beforeWork) warn(this.plugin, "sync-hold-failed", error, { operation: operationId });
        if (!this.tm) this.sched(RESUME_RETRY_MS);
      }
      if (!finished) throw error;
      this.releaseFailure(operationId, error);
      return result;
    }
  }
  releaseFailure(operation, error) {
    warn(this.plugin, "sync-release-failed", error, { operation });
    this.plugin.setIssue?.("lifecycle-sync", new Error(t("Orbit could not release Orbit Sync after a document operation. Your changes are saved; check the sync status.")));
  }
  async settleHolds() {
    const sync = this.app.plugins?.plugins?.["orbit-sync"]?.api, pending = new Set(pendingOn(this.operations(), this.device()).map(o => o.id));
    for (const h of A(safe(() => sync?.status?.()?.holds, []))) {
      if (h.dead && h.operationId && h.reason === HOLD_REASON && !pending.has(h.operationId)) {
        try { await sync.releaseHold(h.operationId); } catch (error) { this.releaseFailure(h.operationId, error); }
      }
    }
  }

  async retry(id) {
    await this.ensureLoaded();
    const op = this.records.get(id), f = this.facts();
    if (op && f.reverted.has(id)) throw new Error(t("The documents of this {action} are back, so there is nothing left to try again.", { action: t(op.action) }));
    chk(op && unfinished(op, f), t("Only an unfinished archive, deletion or restore can be tried again."));
    const actor = this.actor(), source = this.retrySource(op, f);
    chk(source, t("Only the member who ran it or a maintainer can try it again."));
    this.plugin.workspaceService.assertWrite();
    try {
      if (op.action !== "restore") return await this.withLock(() => this.again(op));
      return await this.withLock(() => this.withSync(async () => {
        await this.current();
        this.assertGoing(actor);
        const open = await this.stillOpen(source, op.id);
        chk(open, t("Only an unfinished archive, deletion or restore can be tried again."));
        return this.finishRestore(source, open, { isConfirmed: true });
      }, { operationId: source }));
    } finally { this.notePartial(); }
  }
  facts() {
    const k = `${this.rev}:${this.tick}:${this.plugin.workspaceService?.recordsRevision}`;
    if (this.fC?.k === k) return this.fC.v;
    return (this.fC = { k, v: resolveFacts([...this.records.values()], this.view()) }).v;
  }
  view() {
    return {
      docLive: p => this.docLive(p), pageNow: (d, o) => this.pageNow(d, o), docBack: (d, o) => this.docBack(d, o),
      bySource: id => this.plugin.workspaceService?.promotedTask?.(id)?.id, device: this.device(),
    };
  }
  operations() { return [...this.records.values()].sort(byIso); }
  recordState(k, id) { return this.facts().states.get(k + ":" + id) || null; }

  async undoGraph(op) {
    const jn = this.plugin.journal, revived = this.facts().revived.get(op.id);
    const open = op.items.filter(i => i.done && STEP_UNDO[i.step] && !revived?.has(ik(i)));
    await readForUndo(this.plugin.api, open);
    const gone = open.filter(i => jn?.hidden?.(i.kind, i.id));
    const records = gone.map(i => jn.hiddenRecord(i.kind, i.id)).filter(Boolean);
    requireReadable(gone.length - records.length + open.filter(i => this.held(i.kind, i.id)).length);
    return this.graph(records);
  }
  async graph(extra = []) {
    const pl = this.plugin, app = this.app, ws = pl.workspaceService, jn = pl.journal, a = this.actor(), fs0 = this.facts();
    const files = [], links = [], anchors = [], homes = new Map(), isAtt = p => !/\.(md|canvas)$/i.test(p);
    const priv = safe(() => T(pl.access?.context?.()?.protection?.privateFolder), ""), skip = p => hiddenPath(p) || within(p, priv);
    const canvasChange = this.canvases.lastChange, unchecked = [];
    let boards = [];
    for (const f of app.vault.getFiles?.() || []) {
      if (skip(f.path)) continue;
      const ext = low(T(f.extension)), st0 = inStore(f.path) || base(f.path) === MEMBER_MARKER;
      if (!st0 || ext === "md") files.push({ path: f.path, attachment: ext !== "md" && ext !== "canvas", managed: st0 });
      if (ext === "canvas" && !st0 && !archivedPath(f.path, app)) {
        const targets = await this.canvases.targets(app.vault, f);
        if (!targets) unchecked.push(f.path);
        else for (const to of targets) links.push({ from: f.path, to, attachment: isAtt(to) });
      }
    }
    for (const [fr, ts] of Object.entries(app.metadataCache?.resolvedLinks || {})) if (!skip(fr) && !inStore(fr)) {
      for (const to of Object.keys(ts || {})) if (to !== fr && !skip(to)) links.push({ from: fr, to, attachment: isAtt(to) });
    }
    try {
      const ad = app.vault.adapter, r = place("anchors");
      if (await ad.exists(r)) for (const p of (await ad.list(r)).files) {
        const m = /^(.+?)--[^/]+--[^/]+\.json$/.exec(base(p));
        if (m) anchors.push({ topic: m[1], file: base(p), path: p });
      }
    } catch {}
    for (const [p, ids] of Object.entries(safe(() => app.plugins?.plugins?.["orbit-decisions"]?.api?.placements?.(), {}))) for (const id of A(ids)) push(homes, id, p);
    try { boards = (await ws?.boardLayout?.())?.nodes || []; } catch {}
    if (canvasChange !== this.canvases.lastChange) unchecked.push(this.canvases.lastChange.path);
    if (unchecked.length) warn(pl, "canvas-unchecked", null, { count: unchecked.length, paths: unchecked.slice(0, 5) });
    return graphOf({
      onProviderError: (kind, error) => warn(pl, "provider-failed", error, { kind }),
      canvasChange, unchecked, actor: a, admin: Boolean(a && pl.isAdmin?.(a)), files, links, native: safe(() => ws?.list?.(), []),
      journal: Object.fromEntries(S("task decision comment ballot reaction").map(k => [k, [...safe(() => jn?.list?.(k), []), ...extra.filter(r => r.kind === k)]])),
      purged: (k, id) => safe(() => jn?.purged?.has?.(`${k}/${id}`) === true, false),
      reviews: safe(() => pl.reviewService?.list?.(), []), boards, anchors, cold: safe(() => jn?.coldTopics?.({})?.topics, []),
      exists: p => this.exists(p), archived: p => archivedPath(p, app), resolve: p => this.follow(p),
      status: p => pl.lifecycle?.status?.(p) || null, tombstone: p => fs0.tombstones.get(pathKey(p)) || null,
      canEdit: p => this.can("edit", p), personalTaskPath: isPersonalTaskPath,
      taskNotePath: p => sWithin(p, place("tasks")), decisionHomes: id => homes.get(id) || [],
    }, this.registry);
  }

  chMap(ch) {
    if (ch instanceof Map) return ch;
    const msg = t("Choices are an object of item keys and keep, archive or delete.");
    chk(O(ch), msg);
    const m = new Map();
    for (const [k, v] of Object.entries(ch)) { chk(AC.includes(v), msg); m.set(k, v); }
    return m;
  }
  planDesc(g, tgt, action, choices) {
    const f = this.facts(), arc = resolveTop(rootNames(this.app), "archive");
    const res = plan(g, {
      action, paths: tgt.files, choices: this.chMap(choices), facts: { kept: f.kept, archived: f.archived },
      refused: p => this.refusal("move", p, { to: arc + "/" + p }),
    });
    const fol = i => Boolean(i.of) || g.nodes.get(i.key)?.detail?.packed === true, deps = new Map();
    for (const i of res.items) if (i.of) { const e = deps.get(i.of) || {}; e[i.kind] = (e[i.kind] || 0) + 1; deps.set(i.of, e); }
    const desc = {
      ...pick(res, S("action affected documents counts attachments links")), roots: tgt.roots.map(x => x.path),
      items: res.items.filter(i => !fol(i)).map(i => {
        const n = g.nodes.get(i.key);
        return {
          ...i, ...meta(n), may: { ...(n?.may || {}) },
          via: (i.via || []).map(k => ({ key: k, title: g.nodes.get(k)?.title || k })), dependents: deps.get(i.key) || {}, others: Math.max(0, i.after || 0),
        };
      }),
      followers: res.items.filter(fol).map(i => pick(i, S("key kind id of category"))),
      shared: res.shared.map(i => ({ ...i, ...meta(g.nodes.get(i.key)) })),
    };
    iGraphs.set(desc, { g, tgt });
    return desc;
  }
  async _impact({ action = "archive", paths = [], choices = {} } = {}) {
    chk(action === "archive" || action === "delete", t("Choose archive or delete."));
    chk(Array.isArray(paths) && paths.length && !paths.some(p => typeof p !== "string"), t("Name the documents or folders as a list of vault paths."));
    await this.ensureLoaded();
    const given = [], miss = [];
    for (const raw of paths) {
      const p = T(raw).replace(/^\/+|\/+$/g, ""), f = this.fileAt(p);
      const path = f?.path || p;
      if (!path || inStore(path) || hiddenPath(path) || archivedPath(path, this.app) || (sWithin(LEGACY_ROOT, path) && await this.onDisk(LEGACY_ROOT))) {
        throw refused(t("{path} is not a live document or folder outside Orbit's store. Nothing was changed.", { path: path || "/" }), "INVALID_ARGUMENT");
      }
      f ? given.push(f) : miss.push(p);
    }
    chk(!miss.length, t("No file or folder at {paths}.", { paths: miss.slice(0, 3).join(", ") }));
    const roots = outermost(given), files = roots.flatMap(f => (isDir(f) ? walk(f, hiddenPath) : [f.path])), actor = this.actor(), seen = new Map();
    await this.settleNotes(roots);
    const look = async p => { const found = await evidenceOf(this.app, p); chk(found, t("No file or folder at {paths}.", { paths: p })); seen.set(p, found); };
    for (const root of roots) await look(root.path);
    const tgt = { files, roots, seen, actor }, g = await this.graph(), desc = this.planDesc(g, tgt, action, choices), byP = new Map();
    tgt.heads = new Map(desc.items.filter(i => i.may.delete).map(i => [i.key, this.headOf("purge", i)]));
    for (const { path } of desc.attachments.collected) await look(path);
    for (const it of desc.items) {
      const n = g.nodes.get(it.key), ln = n?.detail?.line;
      if (it.kind === "mention" && n?.home?.path && Number.isInteger(ln) && ln >= 0) push(byP, n.home.path, { it, ln });
    }
    for (const [p, ls] of byP) {
      let raw = [];
      try { const fl = this.fileAt(p); raw = fl ? (await this.app.vault.cachedRead(fl)).split(/\r?\n/) : []; } catch {}
      for (const { it, ln } of ls) {
        const r = cut(String(raw[ln] || "").replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?/, "").replace(/\s+\^[\w-]+\s*$/, ""));
        if (r) it.title = r;
      }
    }
    return { desc, g, tgt };
  }
  async impact(o = {}) { return (await this._impact(o)).desc; }
  replanImpact(baseDesc, { action = "archive", paths = [], choices = {}, mode = "impact" } = {}) {
    const c = iGraphs.get(baseDesc);
    if (!c) return mode === "settle" ? this.settleImpact(choices) : this.impact({ action, paths, choices });
    if (mode === "settle") return Promise.resolve(this._settleFrom(c.g, choices, c.found));
    const desc = this.planDesc(c.g, c.tgt, action, choices);
    const prev = new Map((baseDesc.items || []).filter(i => i.kind === "mention").map(i => [i.key, i.title]));
    desc.items.forEach(i => { if (i.kind === "mention" && prev.has(i.key)) i.title = prev.get(i.key); });
    return Promise.resolve(desc);
  }

  uniqPath(st0, ext, sep, taken = null) {
    const busy = p => this.exists(p) || Boolean(taken?.has(p));
    let c = st0 + ext;
    for (let n = 2; busy(c) && n < 100; n++) c = `${st0}${sep}${n}${ext}`;
    while (busy(c)) c = `${st0}${sep}${newId().slice(0, 8)}${ext}`;
    taken?.add(c);
    return c;
  }
  archDest(roots, exp = "") {
    if (exp) return roots.length === 1 && isDir(roots[0]) ? p => (p === roots[0].path ? exp : exp + p.slice(roots[0].path.length)) : () => exp;
    const c = this.uniqPath(`${resolveTop(rootNames(this.app), "archive")}/${localDay()}-${topicOf(roots.map(f => f.path))}`, "", "-");
    return p => `${c}/${p}`;
  }
  headOf(step, { kind, id }) {
    const jn = this.plugin.journal, headsAt = (k, x) => [...((k === "task" ? this.plugin.api : jn).get(k, x)?.heads || [])].sort();
    return safe(() => stableId(JSON.stringify(step === "purge" ? jn.purgeTargets(kind, id).sort().map(k => { const c = k.indexOf("/"); return [k, headsAt(k.slice(0, c), k.slice(c + 1))]; }) : headsAt(kind, id))), "");
  }
  opItem(i, n = null) {
    const c = i.locked ? "left" : n && i.fixed && i.reason === "home" && !n.may?.rescue ? "archive" : i.choice;
    const ds = n ? n.detail?.step : i.detailStep;
    const step = c === "left" ? "none"
      : c === "keep" ? (i.reason === "home" && i.kind === "mention" ? "promote" : "fact")
      : c === "delete" ? (i.kind === "decision" || i.kind === "comment" ? "purge" : "fact")
      : i.kind === "decision" ? "flag" : i.kind === "task" ? (ds === "field" ? "field" : "fact") : i.reason === "home" ? "none" : "fact";
    return { kind: i.kind, id: i.id, choice: c, step, done: false, ref: ["flag", "field", "purge"].includes(step) ? this.headOf(step, i) : "" };
  }
  belongsIn({ items, attachments }) {
    const own = new Map(items.map(i => [i.key, new Set(i.documents)])), loose = items.filter(i => !i.documents.length);
    for (let grew = true; grew;) {
      grew = false;
      for (const i of loose) for (const v of i.via) for (const p of own.get(v.key) || []) if (!own.get(i.key).has(p)) { own.get(i.key).add(p); grew = true; }
    }
    return new Map([...[...own].map(([key, ps]) => [key, [...ps]]), ...attachments.collected.map((a, n) => [attachmentKey(n), a.users])]);
  }
  async settleNotes(roots) {
    for (const { view } of this.app.workspace?.getLeavesOfType?.("markdown") || []) {
      const file = view?.file;
      if (!file || !roots.some(r => sWithin(file.path, r.path))) continue;
      await this.plugin.extension?.settleContribution?.(file);
      if (await saveOpenNote(this.app, file) === "changed") throw refused(t(OPEN_NOTE_CHANGED), "CONFLICT");
    }
  }
  async choose({ action, paths, choices, to }) {
    const { desc: impact, g, tgt: { roots, files, seen, actor, heads } } = await this._impact({ action, paths, choices }), disk = roots.flatMap(r => [...seen.get(r.path).files.keys()]);
    this.assertIndexed(disk, files);
    const long = [...disk, ...roots.map(r => r.path)].find(p => p.length > MAX_PATH);
    chk(!long, t("{path} is too long a path for Orbit to keep track of. Shorten it first.", { path: long }));
    const exp = action === "archive" ? to : "", dest = action === "archive" ? this.archDest(roots, exp) : null;
    this.assertMay(action, [...new Set([...roots.map(r => r.path), ...disk])], dest);
    const attB = exp
      ? p => { const rp = roots[0].path, mir = exp.endsWith("/" + rp), b = mir ? exp.slice(0, exp.length - rp.length - 1) : dir(exp); return (b ? b + "/" : "") + (mir ? p : base(p)); }
      : dest || this.archDest(roots);
    const taken = new Set();
    const attachments = impact.attachments.collected.map(e => {
      const p = attB(e.path), d = p.lastIndexOf("."), s = p.lastIndexOf("/");
      const goal = e.choice === "archive" ? this.uniqPath(d > s ? p.slice(0, d) : p, d > s ? p.slice(d) : "", " ", taken) : "";
      const kept = e.choice === "keep" || !this.can(goal ? "move" : "delete", e.path, goal ? { to: goal } : undefined);
      return { path: e.path, to: kept ? "" : goal, choice: kept ? "keep" : e.choice, evidence: seen.get(e.path) };
    });
    return {
      impact, seen, actor, heads,
      plan: planOf({
        roots: roots.map(({ path }) => ({ path, to: dest ? dest(path) : "", evidence: seen.get(path) })), attachments,
        items: impact.items.map(i => this.opItem(i, g.nodes.get(i.key))), belongs: this.belongsIn(impact), docOf: p => this.recordAtPath(p), newId,
      }),
    };
  }
  assertShown(shown, now) {
    const filesIn = seen => new Map([...seen.values()].flatMap(found => [...found.files])), was = filesIn(shown.seen), is = filesIn(now.seen);
    const changed = [...new Set([...was.keys(), ...is.keys()])].filter(p => was.get(p)?.bytes !== is.get(p)?.bytes);
    chk(!changed.length, t("{files} changed in the meantime, so nothing was done. Look at it again, then repeat.", { files: changed.slice(0, 3).join(", ") }));
    const keysOf = im => [...im.items, ...im.attachments.collected.map(a => ({ ...a, key: "attachment:" + a.key }))].filter(i => !i.locked);
    const known = new Set(keysOf(shown.impact).map(i => i.key)), late = keysOf(now.impact).filter(i => i.choice !== "keep" && !known.has(i.key));
    chk(!late.length, t("{count} more item(s) would go with it now than you were shown, so nothing was done. Look at it again, then repeat.", { count: late.length }));
    const edited = now.plan.items.filter(i => i.step === "purge" && (!i.ref || i.ref !== shown.heads.get(ik(i))));
    chk(!edited.length, t("{count} decision(s) or thread(s) that would be deleted changed in the meantime, so nothing was done. Look at it again, then repeat.", { count: edited.length }));
  }
  assertGoing(actor) {
    if (this.disposed) throw new Halted(stopped());
    if (this.actor() !== actor) throw new Halted(t("@{actor} is no longer signed in on this device, so Orbit stopped here.", { actor }));
  }
  assertIndexed(disk, index) {
    const read = new Set(disk.map(nfc)), listed = new Set(index.map(nfc)), late = [...read].find(p => !listed.has(p)) || [...listed].find(p => !read.has(p));
    chk(!late, t("Obsidian is still reading {path}. Wait a moment and try again; nothing was changed.", { path: late }));
  }
  async current() {
    await this.load();
    await this.plugin.access?.load?.();
    await this.plugin.journal?.refresh?.();
  }

  async send(p, to = "") {
    const { fileManager: fm, vault } = this.app, n = to ? "renameFile" : "trashFile", fn = this.plugin.lifecycleIntercept?.originals?.[n] || fm?.[n], f = this.fileAt(p);
    let failure = null, sent;
    try { sent = await (fn ? fn.call(fm, f, ...(to ? [to] : [])) : to ? vault.rename(f, to) : vault.trash(f, true)); } catch (e) { failure = e; }
    for (let w = 0; !failure && sent !== false && this.exists(p) && w < 5000; w += 100) await new Promise(r => setTimeout(r, 100));
    if (this.exists(p) || await this.onDisk(p) || (to && !this.exists(to))) throw failure || new Error(t("{path} is still there.", { path: p }));
  }
  async take({ path, to }, isRight, { action, actor }) {
    const { vault } = this.app, dest = to ? p => to + nfc(p).slice(nfc(path).length) : null;
    if (to) await mkdir(this.app, dir(to), true);
    return takeInOneTurn(this.app, { path, to }, isRight, {
      mayGo: found => {
        this.assertGoing(actor);
        chk(this.exists(path), t("Obsidian is still reading {path}. Wait a moment and try again; nothing was changed.", { path }));
        try { this.assertMay(action, [...new Set([path, ...found.files.keys()])], dest); } catch (e) { throw new Changed(err(e)); }
      },
      go: () => this.send(path, to),
      putBack: async texts => {
        if (to) { await this.send(to, path); return; }
        for (const [p, data] of texts) { await mkdir(this.app, dir(p), true); await vault.createBinary(p, Uint8Array.from(data).buffer); }
      },
    });
  }
  isUsed(p) { const links = this.app.metadataCache?.resolvedLinks || {}; return Object.keys(links).some(from => links[from]?.[p] && this.docLive(from)); }
  stepHost(actor, first = "") {
    const { plugin } = this;
    let fresh = null, last = first;
    const after = op => (fresh ||= (async () => {
      const g = await this.graph(), f = resolveFacts([...this.records.values()].filter(o => o.id !== op.id), this.view());
      return { g, live: evaluate(g, { pins: f.kept, archived: f.archived }).live };
    })());
    return {
      ...this.finder(), explain,
      freePlace: p => this.freePlace(p),
      isElsewhere: p => { const now = this.follow(p); return now !== p && this.exists(now); },
      take: (step, isRight) => this.take(step, isRight, { action: step.to ? "archive" : "delete", actor }),
      write: async (op, i) => {
        const own = ownRecord(op, i), sure = () => { this.assertGoing(actor); if (i.step !== "promote" && i.ref !== this.headOf(i.step, i)) throw new Changed(REASONS.changed()); };
        if (i.step === "promote") sure();
        return STEP_DO[i.step](plugin.api, i, { own, sure, isWritten: Boolean(plugin.journal?.written?.(i.kind, i.id, own)), workspace: plugin.workspaceService });
      },
      isLost: async (op, i) => !(await after(op)).live.has(ik(i)),
      isFree: async (op, p) => { const { g } = await after(op); return !g.unchecked.length && g.canvasChange === this.canvases.lastChange && !this.isUsed(p) && ![...(g.usersOf.get(pathKey(p)) || [])].some(user => g.docs.get(user)?.state === "live"); },
      forget: async pages => {
        const store = taskStoreOf(this.app);
        for (const { path, doc } of pages) for (const id of doc.split("+")) {
          if (store?.state !== "ready") throw new Halted(stopped());
          await store.documentRemoved(path, id);
          if (store.isOwed(id)) throw new Halted(stopped());
        }
      },
      finish: async op => { if (live(op)) await this.monitor()?.finalize(op); },
      save: async op => {
        if (this.disposed && last !== await this.app.vault.adapter.read(recordAt("lifecycle", op.id, op.at))) throw new Halted(stopped());
        await this.writeOp(op);
        last = operationText(op);
      },
    };
  }
  async commitOp({ action, agent = null, dryRun = false, actor = this.actor(), first, again }) {
    chk(Boolean(this.actor()), t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    this.plugin.workspaceService.assertWrite();
    const draft = (planned, id) => {
      const ks = new Set(planned.items.filter(i => !isRow(i)).map(ik)), { bySource } = this.view();
      const supersedes = this.operations().filter(o => o.state !== "rolled-back" && o.items.some(i => !isRow(i) && (ks.has(ik(i)) || ks.has(promotedKey(i, bySource))))).map(o => o.id);
      return createOperation({ id, action, actor: this.actor(), device: this.device(), at: new Date().toISOString(), ...planned, supersedes, agent });
    };
    const id = newId(), { impact } = first;
    if (dryRun) return { dryRun: true, operation: draft(first.plan, id), impact };
    const { operation, problems } = await this.withLock(() => this.withSync(async () => {
      await this.current();
      const { plan: planned } = await again();
      this.assertGoing(actor);
      const op = draft(planned, id);
      try { await this.writeOp(op); }
      catch (e) { await Promise.resolve(this.app.vault.adapter.remove?.(recordAt("lifecycle", op.id, op.at) + ".tmp")).catch(() => {}); throw e; }
      return perform(begin(op), this.stepHost(actor, operationText(op)));
    }, { operationId: id })).catch(e => { if (e?.isHalt && !this.disposed) this.sched(); throw e; });
    if (operation.state === "partial") warn(this.plugin, "apply-partial", null, { operation: operation.id, failed: problems.length, paths: problems.slice(0, 5).map(p => p.target) });
    if (operation.state === "rolled-back") throw new Changed(this.refusalIn(problems) || t("{files} changed in the meantime, so nothing was done. Look at it again, then repeat.", { files: this.namesOf(problems) }));
    this.tellLeft(operation, problems);
    return { dryRun: false, operation, impact };
  }
  async apply({ action, paths, choices = {}, to = "", dryRun = false, agent = null, shown = null } = {}) {
    chk(typeof dryRun === "boolean", t("dryRun is true or false."));
    if (to !== "" && (action !== "archive" || paths?.length !== 1 || !safePath(to, "", { excludeSpecialFolders: false }) || inStore(to) || !archivedPath(dir(to), this.app))) {
      throw refused(t("Choose one document or folder and a destination inside the archive. Nothing was changed."), "INVALID_ARGUMENT");
    }
    const ask = () => this.choose({ action, paths, choices, to }), first = await ask(), tgt = iGraphs.get(shown)?.tgt;
    const confirmed = tgt ? { ...tgt, impact: shown } : first;
    return this.commitOp({ action, agent, dryRun, actor: confirmed.actor, first, again: async () => { const now = await ask(); this.assertShown(confirmed, now); return now; } });
  }
  async dropEmpty(d) {
    const f = this.fileAt(d), ad = this.app.vault.adapter, root = ad?.getBasePath?.();
    if (!isDir(f) || f.children.some(c => !isDir(c))) return;
    for (const c of [...f.children]) await this.dropEmpty(c.path);
    try {
      const left = root ? await fs.promises.readdir(nodePath.join(root, ...d.split("/"))) : Object.values(await ad.list(d)).flat();
      if (!left.length) await this.send(d);
    } catch {}
  }

  async resume(op) {
    const { operation, problems } = await this.withSync(async () => {
      await this.current();
      const host = this.stepHost(op.actor), start = await byFacts(op, host), isMine = op.actor === this.actor(), { rows } = shapeOf(op);
      if (isMine && rows.size) return perform(start, host);
      const why = isMine ? unrecorded(op) : t("Another account is signed in on this device now.");
      const end = abandoned(start.operation, shapeOf(op).roots.filter(({ path }) => !rows.size || !isTaken(start.operation, path)).map(({ path }) => ({ target: path, error: why })));
      await this.writeOp(end);
      return { operation: end, problems: [{ target: op.documents[0].path, ...(isMine ? { error: new Changed(why) } : { reason: "account" }) }] };
    }, { operationId: op.id });
    const action = t(op.action), of = reason => problems.filter(p => p.reason === reason);
    if (of("account").length) this.tell(t("An interrupted {action} by @{actor} was not finished, because another account is signed in on this device now.", { action, actor: op.actor }));
    else if (operation.state === "rolled-back") this.tell(this.notDone(op, problems));
    else if (of("unknown").length || of("touched").length) {
      this.tell(t("Orbit was interrupted during the {action} of {files} and cannot tell what became of it. What belongs to it is untouched. Try again in Rebuild caches and clean up finishes the {action}.", { action, files: this.namesOf([...of("unknown"), ...of("touched")]) }));
    } else this.tellLeft(operation, problems);
    return operation;
  }
  async again(op) {
    const actor = this.actor(), { operation, problems } = await this.withSync(async () => {
      await this.current();
      chk(shapeOf(op).rows.size, unrecorded(op));
      this.assertGoing(actor);
      const host = this.stepHost(actor);
      return perform(await byPerson(op, host), host);
    }, { operationId: op.id });
    if (operation.state === "rolled-back") this.tell(this.notDone(op, problems)); else this.tellLeft(operation, problems);
    return operation;
  }
  namesOf(problems) { return problems.flatMap(({ target, files }) => (files?.length ? files : [target])).slice(0, 3).join(", "); }
  notDone(op, problems) {
    return this.refusalIn(problems) || t("Orbit did not finish an interrupted {action}: {files} changed after you confirmed it. Nothing was done; repeat it if you still want it.", { action: t(op.action), files: this.namesOf(problems) });
  }
  refusalIn(problems) { return problems.find(({ error }) => error?.leaves)?.error.message || ""; }
  tellLeft(op, problems) {
    const errors = this.refusalIn(problems), changed = problems.filter(({ reason }) => reason);
    if (errors) this.tell(t("Done with problems: {errors}", { errors }));
    else if (changed.length) this.tell(t("{files} changed after you confirmed the {action}, so Orbit left it as it is. The rest is done.", { action: t(op.action), files: this.namesOf(changed) }));
  }
  tell(text) { try { new (require("obsidian").Notice)(text, 0); } catch {} }

  async reconcile() {
    if (this.disposed || this.applying) return;
    const a = this.actor(), dev = this.device();
    if (!a) return;
    for (const op of pendingOn(this.operations(), dev)) {
      if (this.disposed || this.applying) return;
      try {
        const d = await this.withLock(() => this.resume(op));
        await this.monitor()?.record({
          action: "operation.resume", target: op.id, cause: "start", summary: `Resumed ${op.action}: ${d.state}`,
          undo: `document.restore ${op.id}`, changes: [{ operation: op.id, state: d.state }],
        });
      } catch (e) {
        warn(this.plugin, "resume-failed", e, { operation: op.id });
        this.failures.failed(op.id);
        if (!this.tm) this.sched(RESUME_RETRY_MS);
      }
    }
    await this.recognize();
    if (this.disposed) return;
    if (!this.applying) this.offerUnsure();
    this.fC = null;
    const adm = Boolean(this.plugin.isAdmin?.(a)), now = Date.now(), key = "orbit-lifecycle-reverted:" + a, rawS = lsG(this.app, key), seen = O(rawS) ? { ...rawS } : {};
    let dirty = false, next = Infinity;
    for (const op of this.operations()) {
      if (op.action === "restore" || !live(op) || this.disposed) continue;
      const { documents, pending } = this.undoWork(op);
      if (!documents.length && !pending.length) { this.waits.delete(op.id); if (seen[op.id]) { delete seen[op.id]; dirty = true; } continue; }
      const v = undoDue(op, { actor: a, admin: adm, now, firstSeen: seen[op.id] || 0 });
      if (v.firstSeen && seen[op.id] !== v.firstSeen && op.actor !== a) { seen[op.id] = v.firstSeen; dirty = true; }
      if (!v.due) { if (adm) next = Math.min(next, v.firstSeen + UNDO_TAKEOVER_MS - now); continue; }
      const what = JSON.stringify([documents.map(d => d.path), pending, this.plugin.journal?.revision?.()]), wait = this.waits.get(op.id);
      if (this.applying || (wait?.what === what && now < wait.at)) { next = Math.min(next, wait ? wait.at - now : FIRST_RETRY_MS); continue; }
      const isDone = await this.finishUndo(op.id, a);
      if (isDone) this.waits.delete(op.id);
      else {
        this.failures.failed(op.id);
        const delay = Math.min(LAST_RETRY_MS, 2 * (wait?.delay || FIRST_RETRY_MS / 2));
        this.waits.set(op.id, { what, delay, at: Date.now() + delay });
        next = Math.min(next, delay);
      }
    }
    this.failures.report(pendingOn(this.operations(), dev), this.waits);
    if (dirty) lsS(this.app, key, seen);
    clearTimeout(this.undoTimer);
    if (Number.isFinite(next) && !this.disposed) this.undoTimer = setTimeout(() => this.sched(0), next);
    this.notePartial();
  }
  async finishUndo(id, actor) {
    try {
      await this.withLock(() => this.withSync(async () => {
        await this.current();
        this.assertGoing(actor);
        const op = this.records.get(id);
        if (!this.mayFinish(op)) return;
        const work = this.undoWork(op), back = [], places = new Map();
        for (const entry of work.documents) {
          const { isBack, isSure, path, was, now } = await whereIs(op, entry, this.finder()), isProven = isSure || shapeOf(op).below.has(nfc(entry.path)) || (this.docBack(entry, op) && !(was.id && now?.id));
          if (isBack && isProven) { back.push(entry); places.set(nfc(entry.path), path); } else this.judged.delete(op.id + "\0" + nfc(entry.path));
        }
        if (back.length < work.documents.length) this.bump();
        if (back.length) await this.recordUndo(op, await this.undo(op, { documents: back, places, ...await this.partOf(op, back, [...places.values()]) }));
        for (const restore of this.undoWork(op).pending) {
          const open = await this.stillOpen(id, restore);
          if (open) await this.recordUndo(op, await this.finishRestore(id, open));
        }
      }, { operationId: id }));
      return !this.facts().pending.has(id);
    } catch (e) {
      warn(this.plugin, "undo-failed", e, { operation: id });
      return false;
    }
  }
  undoWork(op) {
    const f = this.facts(), recorded = f.recorded.get(op.id), back = new Set((f.reverted.has(op.id) ? op.documents.map(d => d.path) : f.returned.get(op.id) || []).map(nfc));
    return { documents: op.documents.filter(d => !recorded?.has(nfc(d.path)) && back.has(nfc(d.path))), pending: [...(f.pending.get(op.id)?.keys() || [])] };
  }
  async recordUndo(op, restore) {
    const ps = restore.documents.map(d => d.path);
    await this.monitor()?.record({
      action: "operation.revert", target: op.id, cause: "documents-back", summary: `${ps.length} page(s) live again`,
      undo: `Archive again: ${ps.slice(0, 3).join(", ")}`, changes: [{ operation: op.id, restore: restore.id, documents: ps.slice(0, 50) }],
    });
  }
  async stillOpen(source, id) {
    const op = this.records.get(source), restore = this.records.get(id), open = this.facts().pending.get(source)?.get(id), documents = [];
    for (const d of open?.documents || []) {
      const was = evidenceFor(op, d.path), p = this.pageSince(d, restore), now = was.id ? await evidenceOf(this.app, p) : await this.onDisk(p) && {};
      if (now && sameDocument(was, { id: now.id, doc: this.recordAtPath(p) }) !== false) documents.push(d);
    }
    if (!documents.length) return null;
    const part = documents.length === open.documents.length ? op : returning(op, documents), items = part.items.filter(i => open.keys.has(ik(i))), attachments = part.attachments.filter(a => open.linked.has(a.to));
    return items.length || attachments.length ? { documents, items, attachments } : null;
  }
  async finishRestore(source, open, { isConfirmed = false } = {}) {
    const op = this.records.get(source);
    chk(this.mayFinish(op), t("Only the member who ran it or a maintainer can try it again."));
    this.plugin.workspaceService.assertWrite();
    return this.undo(op, { ...open, places: new Map(open.documents.map(d => [nfc(d.path), d.to || d.path])), isWhole: false, isConfirmed });
  }
  async readable(items) {
    await readForUndo(this.plugin.api, items);
    requireReadable(items.filter(i => i.done && STEP_UNDO[i.step] && this.held(i.kind, i.id)).length);
  }
  async returnAttachment(op, a, { actor, isConfirmed }) {
    const was = evidenceFor(op, a.path), now = await evidenceOf(this.app, a.to);
    if (!now) return { ...a, done: true };
    chk(was.words ? was.words === now.words : isConfirmed, t("{archive} is not the file that was archived there, so {path} did not come back.", { archive: a.to, path: a.path }));
    const to = await this.freePlace(a.path), { went } = await this.take({ path: a.to, to }, later => later.bytes === now.bytes, { action: "restore", actor });
    chk(went, REASONS.changed());
    return { ...a, path: to, done: true };
  }
  async undo(op, { documents, items, attachments, isWhole, isConfirmed = false, places: at0 = new Map() }) {
    const { api, journal: jn } = this.plugin, actor = this.actor(), errs = [], lifted = [], moved = [], notes = [];
    const taken = (path, place1) => t("{path} is taken by another file, so what was archived from there is now {place}.", { path, place: place1 });
    await this.readable(items);
    const recorded = this.facts().recorded.get(op.id), fresh = documents.filter(d => !recorded?.has(nfc(d.path))), { roots, below } = shapeOf(op);
    const named = new Set([...(recorded || []), ...documents.map(d => nfc(d.path))]), whole = [];
    for (const r of fresh.length ? roots : []) if (!named.has(nfc(r.path)) && below.get(nfc(r.path))?.every(d => named.has(nfc(d.path))) && !await this.copyOf(r)) whole.push(r);
    const isOwn = i => id => { const w = jn?.written?.(i.kind, i.id, id); return Boolean(w) && (id === ownRecord(op, i) || (w.actor === op.actor && iso(w.at, op.at) >= 0)); };
    for (const i of items) {
      this.assertGoing(actor);
      if (i.done && STEP_UNDO[i.step]) {
        try { await STEP_UNDO[i.step](api, i, isOwn(i)); lifted.push({ ...i, choice: "restore", done: true }); }
        catch (e) { lifted.push({ ...i, choice: "restore", done: false }); errs.push({ target: ik(i), error: err(e) }); }
      } else if (!isWhole && (i.choice === "archive" || i.choice === "delete" || i.step === "promote")) lifted.push({ ...i, choice: "restore", done: true });
    }
    for (const a of attachments) {
      this.assertGoing(actor);
      try {
        const back = await this.returnAttachment(op, a, { actor, isConfirmed });
        moved.push(back);
        if (back.path !== a.path) notes.push(taken(a.path, back.path));
        else if (!this.exists(a.path)) notes.push(t("{path} is no longer in the archive, so it did not come back.", { path: a.path }));
      } catch (e) {
        if (e?.isHalt) throw e;
        moved.push({ ...a, done: false });
        errs.push({ target: a.path, error: err(e) });
      }
    }
    this.assertGoing(actor);
    if (fresh.length && op.action === "delete") await this.giveBack(op, fresh);
    if (errs.length) warn(this.plugin, "restore-partial", null, { operation: op.id, failed: errs.length, paths: errs.slice(0, 5).map(e => e.target) });
    const completed = rows => (fresh.length ? rows : rows.filter(r => r.done)), written = completed(lifted), returned = completed(moved);
    if (!fresh.length && !written.length && !returned.length) throw new Error(errs[0]?.error || t("Only an unfinished archive, deletion or restore can be tried again."));
    const placeOf = d => { const now = at0.get(nfc(d.path)); return now && now !== d.path ? now : ""; };
    const w = withState(createOperation({
      id: newId(), action: "restore", actor, device: this.device(), at: new Date().toISOString(),
      documents: [...documents, ...whole].map(d => ({ path: d.path, to: placeOf(d), documentId: d.documentId || "" })), items: written, attachments: returned, restores: [op.id],
    }), fresh.length && errs.length ? "partial" : "applied", fresh.length ? errs : []);
    await this.writeOp(w);
    info(this.plugin, "restored", { operation: op.id, items: written.length, attachments: returned.length, failed: errs.length });
    if (fresh.length || returned.length) await this.monitor()?.finalize(w, { parse: w.documents.map(d => d.to || d.path) });
    if (fresh.length) notes.push(...w.documents.filter(d => d.to && this.exists(d.path)).map(d => taken(d.path, d.to)));
    if (notes.length) this.tell(notes.slice(0, 3).join("\n"));
    if (!fresh.length && errs.length) throw new Error(errs[0].error);
    return w;
  }
  async giveBack(op, documents) {
    const store = taskStoreOf(this.app);
    for (const { path } of documents) for (const id of (evidenceFor(op, path).doc || "").split("+").filter(Boolean)) {
      if (store?.state !== "ready") throw new Halted(stopped());
      await store.documentReturned(path, path, id);
      if (store.isOwed(id)) throw new Halted(stopped());
    }
  }

  picked(op, p) {
    const own = op.documents.filter(d => sWithin(d.path, p) || (d.to && (sWithin(d.to, p) || (!this.exists(d.to) && sWithin(this.archCopy(d), p)))));
    if (own.length) return own;
    for (const d of shapeOf(op).roots) for (const x of [d.path, d.to, d.to && this.archCopy(d)]) if (x && sWithin(p, x)) {
      const rest = p.slice(x.length);
      return [{ path: d.path + rest, to: d.to ? d.to + rest : "", documentId: "" }];
    }
    return [];
  }
  restorable(p) {
    if (typeof p !== "string" || !p) return false;
    const f = this.facts(), isArchived = archivedPath(p, this.app);
    return this.operations().some(o => {
      if (o.action === "restore" || !live(o) || f.reverted.has(o.id) || (isArchived && o.action !== "archive")) return false;
      const left = this.picked(o, p).filter(d => !f.recorded.get(o.id)?.has(nfc(d.path)) && isTaken(o, d.path));
      return isArchived ? left.length > 0 : left.some(d => nfc(d.path) === nfc(p)) && this.exists(p) && this.hasMore(o, left);
    });
  }
  homeOf(p) {
    const parts = dir(p).split("/").filter(Boolean);
    for (let i = parts.length; i >= 1 && !this.exists(dir(p)); i--) {
      const pre = parts.slice(0, i).join("/"), mv = this.follow(pre);
      if (mv && mv !== pre && this.exists(mv) && !archivedPath(mv, this.app)) return [mv, ...parts.slice(i), base(p)].join("/");
    }
    return p;
  }
  async stepsBack(op, picked) {
    const files = [], back = [], missing = [], folders = [], chosen = new Set(picked.map(d => nfc(d.path))), { rows } = shapeOf(op);
    const whyOf = ({ was, now, isSure }) => (isSure ? "" : was.id && now.id ? "other" : was.words ? "changed" : "unrecorded");
    for (const entry of picked) {
      if (parentIn(chosen, entry.path)) continue;
      const found = await whereIs(op, entry, this.finder()), { now, path } = found, home = this.homeOf(entry.path);
      if (!found.isArchived) { if (found.isBack) back.push({ entry, path, now, why: whyOf(found) }); else missing.push(entry); continue; }
      if (now.holds) this.assertIndexed([...now.files.keys()], walk(this.fileAt(path), hiddenPath));
      if (!now.holds || (found.isSure && !await this.onDisk(home))) { files.push({ entry, from: path, home, now, why: whyOf(found) }); continue; }
      folders.push({ entry, path, home, now });
      for (const [at0, file] of now.files) {
        const rest = at0.slice(nfc(path).length), inside = { path: entry.path + rest, to: "" }, was = evidenceFor(op, inside.path), isKnown = !rows.size || rows.has(nfc(inside.path));
        files.push({ entry: inside, from: path + rest, home: home + rest, now: file, folder: path, why: isKnown ? whyOf({ was, now: file, isSure: isSame(was, file) }) : "added" });
      }
    }
    for (const { from, home, now } of files) this.assertMay("restore", [from, ...(now.holds ? now.files.keys() : [])], p => home + nfc(p).slice(nfc(from).length));
    return { op, files, back, missing, folders };
  }
  async restorePlan({ path, operation }) {
    const { recorded, reverted } = this.facts(), parts = [];
    for (const op of this.operations()) {
      if (op.action === "restore" || !live(op) || reverted.has(op.id) || (operation && op.id !== operation)) continue;
      const picked = (operation ? op.documents : this.picked(op, path)).filter(d => !recorded.get(op.id)?.has(nfc(d.path)) && isTaken(op, d.path));
      if (picked.length) parts.push(await this.stepsBack(op, picked));
    }
    chk(parts.length > 0, t("No archive or deletion of {path} can be restored.", { path: operation || path }));
    return parts;
  }
  whyNot({ from, path = from, why }, op) {
    if (why === "other" || why === "added") return t("{path} is another document than the one that was archived there. Move it somewhere else first, then restore.", { path });
    if (why === "changed") return t("{path} changed since, so Orbit cannot tell whether it is the same page or another document. Look at it, then restore it from its menu.", { path });
    return t("An earlier Orbit recorded this {action} without what the files held, so Orbit cannot tell whether {path} is the same page or another document. Look at it, then restore it from its menu.", { action: t(op.action), path });
  }
  notHere(paths) { return t("Restore {paths} from the trash or from Git first; Orbit then brings back what was archived with it.", { paths: paths.slice(0, 3).join(", ") }); }
  documentsAt(op, rows) { return op.documents.filter(d => rows.some(({ entry }) => sWithin(nfc(d.path), nfc(entry.path)))); }
  async described(parts, isAllowed) {
    const items = new Map(), attachments = [], moves = new Map(), rows = parts.flatMap(({ op, files, back }) => [...files, ...back].map(row => ({ ...row, op }))), missing = parts.flatMap(part => part.missing.map(d => d.path));
    if (!rows.some(isAllowed)) throw refused(rows.length ? this.whyNot(rows[0], rows[0].op) : this.notHere(missing), "CONFLICT");
    for (const { op } of parts) {
      const taken = rows.filter(row => row.op === op && isAllowed(row)), part = await this.partOf(op, this.documentsAt(op, taken), taken.flatMap(row => [row.from, row.home]));
      for (const i of part.items) if (i.choice === "archive" || i.choice === "delete") items.set(ik(i), i);
      attachments.push(...part.attachments);
      for (const { entry, from, home, now, why } of taken) if (from && !moves.has(from)) moves.set(from, { from, to: await this.freePlace(home), op: op.id, path: entry.path, pages: now.holds ? [...now.files.keys()].filter(isPage).length : 1, ...(why ? { why } : {}) });
    }
    const unsure = rows.filter(row => row.why).map(row => ({ path: row.from || row.path, why: row.why, reason: this.whyNot(row, row.op) }));
    return { dryRun: true, operations: parts.map(({ op }) => op.id), moves: [...moves.values()], missing, unsure, items: [...items.values()], attachments };
  }
  async restoreOffer({ path = "", operation = "" } = {}) {
    await this.ensureLoaded();
    const parts = await this.restorePlan({ path, operation }), isOffered = ({ why }) => why !== "other" && why !== "added", offer = await this.described(parts, isOffered);
    restoreOffers.set(offer, new Map(parts.flatMap(part => [...part.files, ...part.back]).filter(isOffered).map(row => [row.from || row.path, row.now.bytes])));
    return offer;
  }
  async restore({ path = "", operation = "", dryRun = false, accept = [], shown = null } = {}) {
    chk(Array.isArray(accept) && accept.every(p => typeof p === "string"), t("accept is a list of vault paths."));
    await this.ensureLoaded();
    chk(Boolean(this.actor()), t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    const offered = restoreOffers.get(shown), isAllowed = ({ from, path: here, why, now }) => !why || (why !== "other" && (accept.includes(from || here) || offered?.get(from || here) === now.bytes));
    if (dryRun) return this.described(await this.restorePlan({ path, operation }), isAllowed);
    const actor = this.actor(), result = await this.withLock(() => this.withSync(async () => {
      this.assertGoing(actor);
      await this.current();
      const parts = await this.restorePlan({ path, operation }), run = { isAllowed, actor, places: new Map(), left: [], isBegun: false };
      this.plugin.workspaceService.assertWrite();
      const operations = [];
      for (const part of parts) { const undone = await this.bringBack(part, run); if (undone) operations.push(undone); }
      const left = run.left.filter(row => !run.places.has(row.path));
      if (!run.isBegun) throw refused(left[0]?.reason || t("No archive or deletion of {path} can be restored.", { path: operation || path }), "CONFLICT");
      return { operations, left };
    }, { operationId: newId() }));
    await this.reconcile().catch(error => warn(this.plugin, "reconcile-failed", error));
    return { dryRun: false, ...result };
  }
  async bringBack({ op, files, back, missing, folders }, run) {
    const { isAllowed, actor, places, left } = run, here = back.filter(isAllowed), allowed = files.filter(isAllowed), skip = (path, reason) => { left.push({ path, reason }); };
    await this.readable((await this.partOf(op, this.documentsAt(op, [...allowed, ...here]), allowed.flatMap(step => [step.from, step.home]))).items);
    for (const row of [...files, ...back]) if (!isAllowed(row)) skip(row.from || row.path, this.whyNot(row, op));
    for (const { path } of missing) skip(path, this.notHere([path]));
    for (const step of allowed) try {
      if (!places.has(step.from)) {
        const to = await this.freePlace(step.home), { went } = await this.take({ path: step.from, to }, now => now.bytes === step.now.bytes, { action: "restore", actor });
        if (!went) { skip(step.from, REASONS.changed()); continue; }
        places.set(step.from, to);
      }
      here.push({ ...step, path: places.get(step.from) });
    } catch (e) { if (e?.isHalt) throw e; skip(step.from, err(e)); }
    const stays = [];
    for (const row of here) if ((await evidenceOf(this.app, row.path))?.words === row.now.words) stays.push(row); else skip(row.path, REASONS.changed());
    for (const folder of folders) {
      await this.dropEmpty(folder.path);
      if (stays.filter(row => row.folder === folder.path).length === folder.now.files.size) stays.unshift({ entry: folder.entry, path: folder.home });
    }
    run.isBegun ||= stays.length > 0;
    const documents = this.documentsAt(op, stays), at0 = new Map();
    for (const { entry, path } of stays) for (const d of documents) if (sWithin(nfc(d.path), nfc(entry.path))) at0.set(nfc(d.path), path + nfc(d.path).slice(nfc(entry.path).length));
    return documents.length ? this.undo(op, { documents, places: at0, isConfirmed: true, ...await this.partOf(op, documents, stays.flatMap(row => [row.from, row.path])) }) : null;
  }

  linkState(linktext, src = "") {
    const tgt = T(linktext).split("#")[0].split("|")[0].trim();
    if (!tgt) return "live";
    const key = `${tgt}\0${src}`;
    if (this.lC.has(key)) return this.lC.get(key);
    let st0 = "live";
    try {
      const f = this.app.metadataCache?.getFirstLinkpathDest?.(tgt, src) || null;
      if (f) st0 = archivedPath(f.path, this.app) && !archivedPath(src, this.app) ? "archived" : "live";
      else {
        if (!this.tIdx) {
          const idx = new Map(), put = (p, state) => { const k = norm(stem(p)); if (k) push(idx, k, { path: p, state }); };
          for (const [p, t0] of this.facts().tombstones) put(p, t0.action === "delete" ? "deleted" : "archived");
          for (const p of safe(() => this.plugin.lifecycle?.deletedPaths?.(), [])) if (!this.exists(p)) put(p, "deleted");
          this.tIdx = idx;
        }
        const w = norm(tgt.replace(/\.md$/i, ""));
        const cs = (this.tIdx.get(norm(stem(tgt))) || []).filter(e => {
          if (!tgt.includes("/")) return true;
          const s = norm(e.path.replace(/\.md$/i, ""));
          return s === w || s.endsWith("/" + w);
        });
        const ss = new Set(cs.map(e => e.state));
        st0 = ss.size === 1 ? [...ss][0] : ss.has("deleted") ? "deleted" : "live";
      }
    } catch {}
    if (this.lC.size >= 5000) this.lC.delete(this.lC.keys().next().value);
    this.lC.set(key, st0);
    return st0;
  }

  _settleFrom(g, choices, found) {
    const exp = this.chMap(choices), gone = new Set(), items = [], counts = {};
    for (const f of found) if (f.type === "dangling" && f.path && g.nodes.get(f.key)?.detail?.packed === true) gone.add(f.path);
    const deadOf = k => { const n = g.nodes.get(k); return n ? pointersOf(n).map(r => g.docs.get(r)).filter(d => d && d.state !== "live").map(d => d.path) : []; };
    for (const f of found) {
      if (f.type !== "leak") continue;
      const n = g.nodes.get(f.key);
      if (!n) continue;
      const seen = new Set([f.key]), q = [f.key], docs = [];
      while (q.length && docs.length < 20) {
        const k = q.shift();
        docs.push(...deadOf(k));
        for (const x of g.downstream.get(k) || []) if (!seen.has(x)) { seen.add(x); q.push(x); }
      }
      if (!docs.length) continue;
      docs.forEach(p => gone.add(p));
      const locked = !n.may.archive, v = exp.get(f.key), choice = locked ? "keep" : v === "keep" || v === "archive" ? v : "archive";
      const cat = f.reason === "chain" ? "chain" : n.category;
      counts[cat] ||= { items: 0, keep: 0, archive: 0, delete: 0 };
      counts[cat].items++;
      counts[cat][choice]++;
      items.push({
        key: f.key, kind: n.kind, id: n.id, category: cat, reason: f.reason, of: "", before: 0, after: 0, via: [],
        documents: [...new Set(docs)], choice, kept: choice === "keep", fixed: locked, locked, incharge: locked ? n.incharge || n.owner : "",
        ...meta(n), may: { ...n.may, delete: false }, dependents: {}, detailStep: n.detail?.step || "",
      });
    }
    const documents = [...gone].map(p => {
      if (!this.exists(p)) return { path: p, to: "", state: "deleted" };
      const f0 = safe(() => this.plugin.moves?.history?.(p)?.[0]?.from, ""), o = f0 && !archivedPath(f0, this.app) ? f0 : p;
      return { path: o, to: o === p ? "" : p, state: "archived" };
    });
    const out = {
      action: "archive", mode: "settle", affected: items.length > 0 || documents.length > 0, documents, counts, items,
      followers: [], shared: [], attachments: { collected: [], shared: [] }, links: [], roots: [],
    };
    iGraphs.set(out, { g, found, mode: "settle", actor: this.actor() });
    return out;
  }
  async settleImpact(ch = {}) {
    await this.ensureLoaded();
    const g = await this.graph(), f = this.facts();
    return this._settleFrom(g, ch, scan(g, { facts: { kept: f.kept, archived: f.archived } }));
  }
  async settle({ choices = {}, dryRun = true, agent = null, shown = null } = {}) {
    chk(typeof dryRun === "boolean", t("dryRun is true or false."));
    const impact = shown || await this.settleImpact(choices), named = this.chMap(choices);
    if (dryRun || (!impact.items.length && !impact.documents.length)) return { dryRun, impact, operation: null };
    const isSeen = shown || !named.size ? new Set(impact.items.map(i => i.key)) : new Set(named.keys()), at0 = new Set(impact.documents.map(d => nfc(d.path)));
    return this.commitOp({
      action: "archive", agent, actor: iGraphs.get(impact)?.actor, first: { impact },
      again: async () => {
        const now = await this.settleImpact(choices), items = now.items.filter(i => isSeen.has(i.key)), pagesOf = list => new Set(list.flatMap(i => i.documents).map(nfc)), used = pagesOf(items), all = pagesOf(now.items);
        const names = (set, d) => [d.path, d.to].some(p => p && set.has(nfc(p))), documents = now.documents.filter(d => at0.has(nfc(d.path)) && (names(used, d) || !names(all, d))).slice(0, 5000);
        chk(documents.length, t("There is nothing left to settle. Look again."));
        const roots = [];
        for (const { path, to } of documents) roots.push({ path, to: to || "", evidence: (to && await evidenceOf(this.app, to)) || {}, isGone: true });
        return { plan: planOf({ roots, items: items.map(i => this.opItem(i)), belongs: new Map(items.map(i => [i.key, documents.filter(d => i.documents.some(p => [d.path, d.to].includes(p))).map(d => d.path)])), newId }) };
      },
    });
  }

  async forkAtHome(op, path, copy, graph) {
    const [here, there] = await Promise.all([evidenceOf(this.app, path), evidenceOf(this.app, copy)]);
    if (!here || !there || here.holds || there.holds) return false;
    const was = evidenceFor(op, path), same = sameDocument(was, { id: here.id, doc: this.recordAtPath(path) });
    if (same === false || ((was.words || was.id) && !isSame(was, there))) return false;
    if (same) return true;
    const survived = await this.plugin.lifecycle?.survivedArchive?.(path, copy);
    if (survived != null) return survived;
    return (was.words !== BLANK && isSame(was, here)) || op.items.some(i => i.done && i.kind === "task" && i.choice === "archive" && graph.nodes.get(ik(i))?.home?.key === pathKey(path));
  }
  async scan() {
    await this.ensureLoaded();
    const g = await this.graph(), f = this.facts(), ops = this.operations(), fs0 = scan(g, { facts: { kept: f.kept, archived: f.archived } }), now = Date.now();
    for (const o of ops) {
      if (o.state === "planned" && now - Date.parse(o.at) > 7 * DAY) fs0.push({ type: "stale-operation", operation: o.id, device: o.device, at: o.at, written: "derived" });
      if (unfinished(o, f)) fs0.push({ type: "partial-operation", operation: o.id, device: o.device, at: o.at, errors: o.errors.length, written: "person" });
    }
    for (const [p, reason] of this.problems) fs0.push({ type: "unreadable-operation", path: p, reason, written: "derived" });
    const mvs = this.plugin.moves;
    if (typeof mvs?.departures === "function") {
      const rd = async p => { try { const fl = this.fileAt(p); return fl ? (await this.app.vault.cachedRead(fl)).replace(/\r\n/g, "\n").trim() : null; } catch { return null; } };
      let reads = 0;
      for (const o of ops) if (o.action === "archive" && !f.reverted.has(o.id) && live(o)) for (const d of o.documents) {
        if (reads >= 200 || !isTaken(o, d.path) || f.recorded.get(o.id)?.has(nfc(d.path))) continue;
        const cp = this.archCopy(d);
        if (!cp) continue;
        if (this.exists(d.path)) {
          if (!isPage(d.path) || !this.docLive(d.path)) continue;
          reads += 2;
          try {
            if (await this.forkAtHome(o, d.path, cp, g)) fs0.push({ type: "forked", operation: o.id, path: d.path, copy: cp, live: d.path, written: "person" });
          } catch (error) { warn(this.plugin, "fork-check-failed", error, { operation: o.id, path: d.path }); }
          continue;
        }
        for (const mv of safe(() => mvs.departures(d.path), [])) {
          const lv = typeof mv?.target === "string" ? this.fileAt(mv.target)?.path || "" : "";
          if (!lv || lv === cp || !this.docLive(lv)) continue;
          reads += 2;
          const [a, b] = await Promise.all([rd(cp), rd(lv)]);
          if (a !== null && a === b) fs0.push({ type: "forked", operation: o.id, path: d.path, copy: cp, live: lv, written: "person" });
        }
      }
    }
    const held = safe(() => this.plugin.journal?.held?.()?.records?.length, 0);
    if (held) fs0.push({ type: "held-records", count: held, written: "derived" });
    const out = asUnused(fs0, await this.fileDirs()), counts = {};
    out.forEach(x => { counts[x.type] = (counts[x.type] || 0) + 1; });
    info(this.plugin, "scan", { counts, paths: out.filter(f => f.path).slice(0, 5).map(f => f.path) });
    return {
      at: new Date(now).toISOString(), counts,
      findings: out.map(x => {
        const n = x.key ? g.nodes.get(x.key) : null;
        return n ? { ...x, title: n.title, owner: n.owner, source: n.home?.path || "", ...(n.detail?.packed === true ? { packed: true } : {}) } : x;
      }),
    };
  }

  async fileDirs() {
    let regs = [];
    try { regs = A((await this.monitorValue?.declarations())?.registries); } catch {}
    return [resolveTop(rootNames(this.app), "attachments"), ...regs.map(s => s?.files)].filter(Boolean);
  }

  async collect({ dryRun = true, report = null } = {}) {
    chk(typeof dryRun === "boolean", t("lifecycle.collect takes dryRun (true or false)."));
    const rep = report || await this.scan(), ws = this.plugin.workspaceService, hold = ws?.journalHolds?.() === true;
    const archT = k => {
      const id = typeof k === "string" && k.startsWith("task:") ? k.slice(5) : "";
      return Boolean(id) && (ws?.archivedIds?.has?.(id) === true || this.recordState("task", id)?.state === "archived");
    };
    const disp = rep.findings.filter(f => f.written === "derived" && ["orphan", "dangling", "stale-operation"].includes(f.type)
      && f.kind === "position" && !this.heldK(f.owner) && !this.heldK(f.target) && !archT(f.owner));
    const tmp = [];
    try {
      const r = place("lifecycle"), ad = this.app.vault.adapter;
      for (const folder of await directories(ad, r)) for (const p of (await ad.list(folder)).files) {
        if (temporaryPath(p) && Date.now() - ((await ad.stat(p))?.mtime || 0) > DAY) tmp.push(p);
      }
    } catch (error) { warn(this.plugin, "collect-list-failed", error); }
    const pl = { positions: disp.map(f => f.id), temporary: tmp, kept: rep.findings.length - disp.length, ...(hold && disp.length ? { positionsKept: "Held records block position cleanup." } : {}) };
    if (dryRun) {
      info(this.plugin, "collect", { dryRun, positions: pl.positions.length, temporary: tmp.length, paths: tmp.slice(0, 5) });
      return { dryRun: true, ...pl, findings: rep.counts };
    }
    let positions = 0, removed = 0;
    if (pl.positions.length && !hold && typeof ws?.setBoardLayout === "function") try {
      const r = await ws.setBoardLayout({ nodes: [] }), want = new Set(pl.positions);
      positions = Number.isInteger(r?.removed) ? r.removed
        : typeof ws.boardLayout === "function" ? Math.max(0, pl.positions.length - ((await ws.boardLayout())?.nodes || []).filter(n => n?.id && want.has(n.id)).length)
        : r?.changed ? pl.positions.length : 0;
    } catch (error) { warn(this.plugin, "collect-positions-failed", error, { count: pl.positions.length }); }
    for (const f of tmp) try { await this.app.vault.adapter.remove(f); removed++; } catch (error) { warn(this.plugin, "collect-file-failed", error, { path: f }); }
    info(this.plugin, "collect", { dryRun, positions, temporary: removed, paths: tmp.slice(0, 5) });
    if (positions || removed) {
      await this.monitor()?.record({
        action: "collect", target: place("lifecycle"), cause: "collect", summary: `Removed ${positions} position(s), ${removed} temp file(s)`,
        undo: "Derived", changes: [{ positions: pl.positions.slice(0, 50), temporary: tmp.slice(0, 50) }],
      });
    }
    return { dryRun: false, positions, temporary: removed, left: Math.max(0, rep.findings.length - positions) };
  }
  async backgroundScan() {
    const k = "orbit-lifecycle-scan:" + (this.actor() || "");
    if (Date.now() - (Number(lsG(this.app, k, 0)) || 0) < DAY) return null;
    lsS(this.app, k, String(Date.now()));
    const rep = await this.scan();
    info(this.plugin, "summary", { counts: rep.counts });
    return { summary: { at: rep.at, counts: rep.counts }, collected: await this.collect({ dryRun: false, report: rep }) };
  }

  async everyFile(p) {
    const f = this.fileAt(p);
    return isDir(f) ? [...new Set([p, ...walk(f, hiddenPath), ...await filesBelow(this.app, p).catch(() => [])])] : [p];
  }
  async applyQuiet({ action, paths, to }, impact) {
    const choices = Object.fromEntries(impact.attachments.collected.map(e => ["attachment:" + e.key, "keep"]));
    const { operation } = await this.apply({ action, paths, choices, shown: impact, to });
    chk(!paths.some(p => this.exists(p)), operation.errors.map(e => `${e.target}: ${e.error}`).join("; "));
    return true;
  }
  async intercept(action, files, { to = "", quiet = false, onTrash = null } = {}) {
    const ps = files.map(f => f?.path).filter(p => typeof p === "string" && p && !hiddenPath(p) && !inStore(p));
    if (this.disposed || !ps.length) return "native";
    const refuse = error => { if (quiet) return { failed: error }; this.tell(err(error)); return "cancelled"; };
    try { for (const p of ps) this.assertMay(action, await this.everyFile(p), to ? x => to + x.slice(p.length) : null); } catch (error) { return refuse(error); }
    if (!this.actor() || ps.every(p => archivedPath(p, this.app)) || this.plugin.storeMoving || this.applying) return "native";
    if (typeof this.plugin.startup?.reached === "function" && !this.plugin.startup.reached("identity:workspace")) return "native";
    let impact;
    try { impact = await this.impact({ action, paths: ps }); } catch (error) {
      warn(this.plugin, "impact-failed", error, { action, paths: ps.slice(0, 5) });
      return error?.code ? refuse(error) : "native";
    }
    if (!impact.affected) {
      const { tgt } = iGraphs.get(impact);
      if (action !== "delete" || !tgt.files.some(path => this.recordAtPath(path))) return "native";
      if (!quiet) {
        onTrash?.(async path => {
          const shown = { ...impact }, seen = new Map([[path, tgt.seen.get(path)]]);
          for (const a of impact.attachments.collected) if (a.users.some(p => sWithin(p, path))) seen.set(a.path, tgt.seen.get(a.path));
          iGraphs.set(shown, { tgt: { ...tgt, seen } });
          try { return await this.applyQuiet({ action, paths: [path] }, shown); }
          catch (error) { this.tell(err(error)); throw error; }
        });
        return "native";
      }
    }
    if (quiet) {
      try { await this.applyQuiet({ action, paths: ps, to }, impact); return "applied"; }
      catch (error) { warn(this.plugin, "quiet-failed", error, { action, paths: ps.slice(0, 5) }); return { failed: error }; }
    }
    const choices = await require("./lifecycle-dialog").openImpactDialog(this, { action, paths: ps, impact, to });
    if (!choices) return "cancelled";
    try {
      const res = await this.apply({ action, paths: ps, choices, to, shown: impact });
      if (res.operation?.state === "partial") {
        const errors = res.operation.errors.slice(0, 3).map(e => `${e.target}: ${e.error}`).join("; ");
        this.tell(t("Done with problems: {errors}. Open Rebuild caches and clean up to try again.", { errors }));
      }
      return "applied";
    } catch (e) { warn(this.plugin, "apply-failed", e, { action, paths: ps.slice(0, 5) }); this.tell(err(e)); return "cancelled"; }
  }
  dispose() {
    this.disposed = true;
    for (const timer of [this.tm, this.aTm, this.undoTimer, this.lookTm]) clearTimeout(timer);
    this.monitorValue?.dispose();
    this.refs.splice(0).forEach(r => this.app?.vault?.offref?.(r));
    if (this.lRef) this.app?.workspace?.offref?.(this.lRef);
    this.failures.attempts.clear();
    for (const m of [this.records, this.files, this.problems, this.stamps, this.lC, this.judged, this.waits]) m.clear();
  }
}

module.exports = {
  LifecycleService, LifecycleMonitor, KEYS, UNDO_TAKEOVER_MS, AWAY_MS,
  validOperation, operationText, parseOperation, createOperation, withState, resolveFacts, pendingOn, undoDue,
  createAction, actionLine, actionFile, electDevice, buildRank, compareRank, digestOf, lastStamp,
  parseDeclarations, serialize, planRegistry, countedNote, noteTargets, codePointCompare, compareParts,
  movesOfOperations, removalsOfOperations, forwarder, expiredBatches, resolveFrom, maskBackticks,
  _: { ..._, statK },
};
