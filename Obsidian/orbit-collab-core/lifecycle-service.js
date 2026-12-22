"use strict";

const fs = require("node:fs");
const nodePath = require("node:path");
const { archivedPath, hiddenPath, stableId } = require("./markdown");
const { PLACES, place, recordAt, monthFolder, inStore, within: sWithin } = require("./store-layout");
const { isPersonalTaskPath } = require("./personal-tasks");
const { resolveTop, rootNames, teamConfigPath } = require("./vault-paths");
const { teamFileReader } = require("./team-file");
const { newId, isUuid } = require("../orbit-core/runtime/ids");
const { validLogin } = require("../orbit-core/runtime/login");
const { t } = require("../orbit-core/runtime/i18n");
const { taskStoreOf } = require("../orbit-core/collab/document-store");
const { isContentId, folderId, isFolderEntry, idIn, isNamed, identify } = require("./document-identity");
const { identifyFile, filesBelow, surveyOf, addFiles, filesAt, changedFiles, changedSince, markOf, stampOf, markAt } = require("./document-survey");
const { _p: { at } } = require("./path-moves");
const { pathKey, plan, scan, evaluate, pointersOf, createRegistry, builtInProviders, graphOf, _ } = require("./reference-providers");

const { T, O, A, nfc, low, norm, base, dir, stem, sub, err, isMd, isDir, cmp, iso, byIso, safe, push, add, cut, day: localDay, KIND } = _;
const F = Object.freeze, S = s => s.split(" ");
const DAY = 864e5, UNDO_TAKEOVER_MS = DAY, AWAY_MS = 1728e5, TRACE_MS = 216e5, MAX_E = 200;
const SEEN = "seen", MAX_DOCUMENTS = 5000, MAX_PAGE_CHARS = 3e6, CLOCK_SLACK_MS = 6e4;
const ACTIONS = S("archive delete restore"), STATES = S("planned partial applied rolled-back");
const IC = S("keep archive delete left restore"), STEPS = S("fact flag field purge promote none"), AC = S("keep archive delete");
const KEYS = F(S("schema id action actor device at state documents items attachments supersedes restores errors"));
const AK = S("registry.update operation.resume operation.revert collect");
const AKEYS = S("schema id at device actor action target cause summary undo changes");
const DEF_EX = ["Archive", "私有", "系统/私有"], MEMBER_MARKER = "orbit-member-folder.json";
const PTYPES = S("leak partial-operation forked orphan-attachment unreadable-operation registry-missing registry-changed registry-unregistered registry-unreadable expired-batch cycle dangling-record");
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const DEV = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/, ALOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const ACT_FILE = /^([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)\.actions\.jsonl$/, REG_ID = /^[a-z][a-z0-9-]{0,31}$/;
const CTL = /[\x00-\x1f\x7f]/, CTLS = /[\x00-\x1f\x7f]+/g, SCHEME = /^[A-Za-z][A-Za-z0-9+\-.]*:/;
const SP = /[\s\x1c-\x1f\x85]/, PUNCT = /[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/;
const WIKI = /!?\[\[([^\]|#^\n]+)(?:[#^][^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g;
const iGraphs = new WeakMap();

const live = o => o?.state === "applied" || o?.state === "partial";
const st = (v, m) => typeof v === "string" && v.length <= m && !CTL.test(v);
const pt = v => st(v, 1024) && v.length > 0 && v[0] !== "/" && !v.split("/").includes("..");
const ik = i => i.kind + ":" + i.id;
const promotedKey = (i, bySource) => {
  if (i.step !== "promote" || !i.done || i.choice !== "keep") return "";
  const id = i.ref || bySource?.(i.id);
  return id ? "task:" + id : "";
};
const chk = (ok, r = "invalid") => { if (!ok) throw new Error(r); };
const keys = (v, ks) => chk(O(v) && Object.keys(v).sort().join() === [...ks].sort().join(), "unexpected keys");
const pick = (o, ks) => Object.fromEntries(ks.map(k => [k, o[k]]));
const isoOk = v => ISO.test(T(v)) && Number.isFinite(Date.parse(v));
const hdrOk = v => v.schema === 1 && st(v.device, 64) && DEV.test(v.device) && isoOk(v.at);
const statK = s => (s?.size !== undefined && s.mtime !== undefined ? s.size + ":" + s.mtime : "");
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
const isPage = p => /\.(?:md|canvas)$/i.test(p);

const shapes = new WeakMap();
function shapeOf(op) {
  if (shapes.has(op)) return shapes.get(op);
  const entries = new Map(op.documents.map(d => [nfc(d.path), d])), roots = outermost([...entries.values()]), below = new Map();
  const tops = new Set(roots.map(d => nfc(d.path)));
  for (const [k, d] of entries) if (!tops.has(k)) push(below, parentIn(tops, k), d);
  const shape = { entries, tops, roots, below, folders: new Set(roots.filter(isFolderEntry).map(d => nfc(d.path))) };
  shapes.set(op, shape);
  return shape;
}
const stuckIn = op => new Set(op.state !== "partial" ? [] : [...op.items.filter(i => i.kind === SEEN && !i.done).map(i => i.id), ...op.errors.map(e => e.target)].map(nfc));
const marksOf = op => new Map(op.items.filter(i => i.kind === SEEN).map(i => { const [mark, stamp = ""] = i.ref.split(" "); return [nfc(i.id), { mark, stamp }]; }));
const evidenceOf = (survey, p) => [markOf(survey, p), stampOf(survey, p)].filter(Boolean).join(" ");
const seenItems = (survey, paths, done) => paths.filter(p => p.length <= 400 && markOf(survey, p)).map(p => ({ kind: SEEN, id: p, choice: "left", step: "none", done, ref: evidenceOf(survey, p) }));
const NOT_OURS = F({ choice: "left", step: "none", done: true, ref: "" });
class Changed extends Error { code = "CONFLICT"; }
class Halted extends Error { code = "NOT_READY"; }
const unconfirmed = () => t("This is not what you confirmed, so Orbit left it as it is.");
const stopped = () => t("Orbit was stopped or reloaded before this was finished. It goes on at its next start.");

const meta = n => ({ title: n?.title || "", owner: n?.owner || "", people: [...(n?.people || [])], status: n?.status || "", source: n?.home?.path || "", written: n?.written || "person" });

async function mkdir(app, d, v) {
  const ad = app.vault.adapter;
  let c = "";
  for (const s of T(d).split("/").filter(Boolean)) {
    c = c ? c + "/" + s : s;
    if (!await ad.exists(c)) try { await (v ? app.vault.createFolder(c) : ad.mkdir(c)); } catch (e) { if (!await ad.exists(c)) throw e; }
  }
}

async function load(app, { root, dirs, files, records, problems, stamps, parse, onTmp, dead }) {
  const ad = app?.vault?.adapter;
  if (dead() || typeof ad?.list !== "function") return null;
  let list;
  try {
    if (!await ad.exists(root)) {
      const had = Boolean(records.size || problems.size);
      for (const m of [records, files, problems, stamps]) m.clear();
      return { changed: had };
    }
    list = dirs((await ad.list(root)).folders);
  } catch { return null; }
  const seen = new Set(), fresh = [], tmp = [];
  for (const d of list) {
    let fs0;
    try {
      const ch = app?.vault?.getAbstractFileByPath?.(d)?.children;
      fs0 = Array.isArray(ch)
        ? ch.filter(c => !isDir(c)).map(c => ({ path: c.path, size: c.stat?.size, mtime: c.stat?.mtime }))
        : (await ad.list(d)).files.map(path => ({ path }));
    } catch { continue; }
    for (const f of fs0) {
      const n = base(f.path);
      if (onTmp && /\.json\.tmp$/.test(n)) { tmp.push(f); continue; }
      if (!/\.json$/.test(n)) continue;
      seen.add(f.path);
      const sm = statK(f);
      if (!sm || stamps.get(f.path) !== sm || (!files.has(f.path) && !problems.has(f.path))) fresh.push({ ...f, stamp: sm });
    }
  }
  let ch = false;
  for (let i = 0; i < fresh.length && !dead(); i += 32) {
    await Promise.all(fresh.slice(i, i + 32).map(async f => {
      try {
        const res = await parse(f, ad);
        if (res.changed) ch = true;
        records.set(res.id, res.rec);
        files.set(f.path, res.id);
        problems.delete(f.path);
        const sm = f.stamp || res.stamp;
        if (sm) stamps.set(f.path, sm);
      } catch (e) {
        if (!problems.has(f.path)) ch = true;
        problems.set(f.path, err(e));
        stamps.delete(f.path);
      }
    }));
  }
  if (onTmp) for (const f of tmp) await onTmp(f);
  for (const [m, delRec] of [[files, true], [problems, false]]) {
    for (const p of [...m.keys()]) if (!seen.has(p)) { if (delRec) records.delete(m.get(p)); m.delete(p); stamps.delete(p); ch = true; }
  }
  return { changed: ch };
}

function validOperation(v, name = "") {
  const hasAg = Object.hasOwn(v || {}, "agent");
  keys(v, hasAg ? [...KEYS, "agent"] : KEYS);
  if (hasAg) {
    keys(v.agent, ["harness", "model"]);
    for (const k of ["harness", "model"]) chk(st(v.agent[k], 40) && v.agent[k] && v.agent[k].trim() === v.agent[k] && !v.agent[k].includes("@"));
  }
  chk(hdrOk(v) && isUuid(v.id) && ACTIONS.includes(v.action) && validLogin(v.actor) && STATES.includes(v.state));
  chk(!name || name === v.id + ".json", "file name");
  const arr = (k, m, ks, fn) => { chk(Array.isArray(v[k]) && v[k].length <= m); for (const x of v[k]) { if (ks) keys(x, ks); fn(x); } return v[k]; };
  chk(arr("documents", 5000, ["path", "to", "documentId"], d => {
    chk(pt(d.path), "document path");
    chk((!d.to || pt(d.to)) && (!d.documentId || isUuid(d.documentId)));
  }).length > 0, "at least one document");
  arr("items", 20000, S("kind id choice step done ref"), i =>
    chk(KIND.test(i.kind) && st(i.id, 400) && i.id && IC.includes(i.choice) && STEPS.includes(i.step) && typeof i.done === "boolean" && st(i.ref, 400)));
  arr("attachments", 5000, S("path to choice done"), a =>
    chk(pt(a.path) && (!a.to || pt(a.to)) && AC.includes(a.choice) && typeof a.done === "boolean"));
  for (const k of ["supersedes", "restores"]) arr(k, 1000, null, id => chk(isUuid(id) && id !== v.id));
  chk(v.action === "restore" ? v.restores.length > 0 : !v.restores.length, "restore");
  arr("errors", MAX_E, ["target", "error"], e => chk(st(e.target, 1100) && st(e.error, 300)));
  return v;
}

const operationText = o => JSON.stringify(pick(o, Object.hasOwn(o, "agent") ? [...KEYS, "agent"] : KEYS), null, 2) + "\n";
const parseOperation = (s, n = "") => { chk(typeof s === "string" && s.length <= 4194304, "too large"); return validOperation(JSON.parse(s), n); };

function createOperation({ id, action, actor, device, at: tm, documents = [], items = [], attachments = [], supersedes = [], restores = [], agent = null }) {
  return validOperation({
    schema: 1, id, action, actor, device, at: tm, state: "planned",
    documents: documents.map(({ path, to = "", documentId = "" }) => ({ path, to, documentId })),
    items: items.map(({ kind, id: x, choice, step = "none", done, ref = "" }) => ({ kind, id: x, choice, step, done: done === true, ref })),
    attachments: attachments.map(({ path, to = "", choice, done }) => ({ path, to, choice, done: done === true })),
    supersedes: [...new Set(supersedes)], restores: [...new Set(restores)], errors: [],
    ...(agent ? { agent: { harness: agent.harness, model: agent.model } } : {}),
  });
}

const withState = (o, state, errors = o.errors) => validOperation({
  ...o, state,
  errors: errors.slice(0, MAX_E).map(e => ({ target: String(e.target).slice(0, 1100), error: String(e.error).replace(CTLS, " ").slice(0, 300) })),
});

function returnedIn(op, named, isBack, holdsFiles) {
  const { roots, below, folders } = shapeOf(op), stuck = stuckIn(op), back = new Set();
  for (const r of roots) {
    const k = nfc(r.path), pages = below.get(k) || [], left = !stuck.has(k);
    for (const d of pages) if (named.has(k) || named.has(nfc(d.path)) || (left && isBack(d, op))) back.add(nfc(d.path));
    if (named.has(k) || (folders.has(k) && pages.length ? pages.every(d => back.has(nfc(d.path))) && !holdsFiles(r) : left && isBack(r, op))) back.add(k);
  }
  return back;
}

function restoreProgress(valid) {
  const recorded = new Map(), revived = new Map(), filesBack = new Map(), pending = new Map();
  for (const o of valid) if (o.action === "restore") for (const id of o.restores) {
    for (const d of o.documents) add(recorded, id, nfc(d.path));
    for (const i of o.items) if (i.done || !STEP_UNDO[i.step]) add(revived, id, ik(i));
    for (const a of o.attachments) if (a.done) add(filesBack, id, a.to);
  }
  for (const o of valid) if (o.action === "restore" && o.state === "partial") for (const id of o.restores) {
    const keys = new Set(o.items.filter(i => i.choice === "restore" && !i.done && STEP_UNDO[i.step] && !revived.get(id)?.has(ik(i))).map(ik));
    const linked = new Set(o.attachments.filter(a => !a.done && a.to && !filesBack.get(id)?.has(a.to)).map(a => a.to));
    if (!keys.size && !linked.size) continue;
    if (!pending.has(id)) pending.set(id, new Map());
    pending.get(id).set(o.id, { docs: o.documents, keys, linked });
  }
  return { recorded, revived, filesBack, pending };
}

const unfinished = (o, f) => o.state === "partial" && (o.action === "restore" ? o.restores.some(id => f.pending.get(id)?.has(o.id)) : !f.reverted.has(o.id));

function resolveFacts(list, { docLive = () => false, docBack = null, holdsFiles = () => false, bySource, device = "" } = {}) {
  const valid = A(list).filter(o => o && (live(o) || (o.state === "planned" && o.device === device)));
  const isBack = typeof docBack === "function" ? docBack : d => docLive(d.path);
  const progress = restoreProgress(valid), { recorded, revived } = progress;
  const reverted = new Set(), returned = new Map(), byI = new Map(), tombstones = new Map();
  for (const o of valid) if (o.action !== "restore") {
    const ds = recorded.get(o.id) || new Set(), back = returnedIn(o, ds, isBack, holdsFiles), hm = o.documents.filter(d => back.has(nfc(d.path)));
    if (hm.length === o.documents.length) { reverted.add(o.id); continue; }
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
  return { kept, archived, states, tombstones, reverted, returned, ...progress };
}

function undoDue(o, { actor = "", admin = false, now = Date.now(), firstSeen = 0, takeoverMs = UNDO_TAKEOVER_MS } = {}) {
  if (!o || o.action === "restore") return { due: false, firstSeen };
  if (o.actor === actor) return { due: true, firstSeen };
  const s = admin ? (Number.isFinite(firstSeen) && firstSeen > 0 ? firstSeen : now) : firstSeen;
  return { due: admin && now - s >= takeoverMs, firstSeen: s };
}
const pendingOn = (l, d) => A(l).filter(o => o?.state === "planned" && o.device === d);

function validAction(v) {
  keys(v, AKEYS);
  chk(hdrOk(v) && st(v.id, 64) && v.id && ALOGIN.test(T(v.actor)) && AK.includes(v.action) && st(v.target, 1100) && st(v.cause, 1100)
    && st(v.summary, 600) && st(v.undo, 600) && Array.isArray(v.changes) && v.changes.length <= MAX_E && v.changes.every(O));
  return v;
}
const createAction = ({ id, at: tm, device, actor, action, target = "", cause = "", summary = "", undo = "", changes = [] }) => validAction({
  schema: 1, id, at: tm, device, actor, action,
  target: String(target).slice(0, 1100), cause: String(cause).slice(0, 1100),
  summary: String(summary).replace(CTLS, " ").slice(0, 600), undo: String(undo).replace(CTLS, " ").slice(0, 600),
  changes: JSON.parse(JSON.stringify(A(changes).slice(0, MAX_E))),
});
const actionLine = a => {
  const l = JSON.stringify(pick(a, AKEYS)) + "\n";
  return l.length > 262144 ? JSON.stringify(pick({ ...a, changes: [{ truncated: a.changes.length }] }, AKEYS)) + "\n" : l;
};
const actionFile = (d, dev, tm) => { chk(DEV.test(T(dev)) && ISO.test(T(tm))); return `${d}/${tm.slice(0, 7)}/${dev}.actions.jsonl`; };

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
      for (const d of op.documents || []) if (d.to && d.to !== d.path) o.push({ from: d.path, to: d.to, at: op.at, op: op.id });
      for (const a of op.attachments || []) if (a.choice === "archive" && a.done && a.to) o.push({ from: a.path, to: a.to, at: op.at, op: op.id });
    } else if (op.action === "restore") {
      const bk = new Set((op.documents || []).map(d => nfc(d.path)));
      for (const id of op.restores || []) for (const d of byId.get(id)?.documents || []) if (d.to && bk.has(nfc(d.path))) o.push({ from: d.to, to: d.path, at: op.at, op: op.id });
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
      void this.pass(w.reason, { trace: w.trace }).catch(() => {});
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
    await this.presence().catch(() => null);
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
    try { this.plugin.setIssue?.("lifecycle-monitor", errs.length ? new Error(errs.join("; ")) : null); } catch {}
    const wait = el.acting && reg.some(e => e.state === "pending" && e.reason !== "not-acting");
    this.waitS = wait;
    if (!wait) { clearTimeout(this.retryTimer); this.retryTimer = null; this.rSt = 0; }
    else if (!this.disposed && !this.retryTimer) {
      this.retryTimer = setTimeout(() => { this.retryTimer = null; this.request("retry", 0); }, Math.min(this.retryMs * 2 ** this.rSt++, 12e4));
    }
    if (el.acting && !errs.length) await this.digest(findings).catch(() => {});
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
          const mvS = new Set(), cands = [...parse];
          for (const o of this.ops()) if (o.action === "restore" && live(o) && Date.now() - Date.parse(o.at) <= 6048e5) cands.push(...o.documents.map(d => d.path));
          for (const r of rows) if (O(r)) {
            const to = typeof r.path === "string" && !sv.exists(r.path) ? fwd(r.path) : "";
            if (to) { mvS.add(norm(to)); cands.push(...A(r.related_notes)); }
            for (const n of A(r.related_notes)) if (typeof n === "string" && !sv.exists(n)) { const t2 = fwd(n); if (t2) cands.push(t2); }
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
            } catch {}
          }));
          const pl = planRegistry(man, sp, {
            exists: cntO.exists, size: p => { const x = sv.fileAt(p); return Number.isInteger(x?.stat?.size) ? x.stat.size : null; },
            forward: fwd, noteForward: fwd, removed: p => rems.has(norm(p)), counted: n => countedNote(n, sp, cntO), parsed, files: walk(sv.fileAt(sp.files)),
          });
          e.rows = rows.length;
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
          await this.record({
            action: "registry.update", target: f.path, cause, summary: `${f.path}: ${pl.changes.length} updated, ${pl.dropped.length} removed`,
            undo: "Restore before values or revert commit", changes: [...pl.changes, ...pl.dropped.map(r => ({ row: r.path, removed: r }))],
          });
          break;
        }
      } catch (er) {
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
    } catch { return []; }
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
      } catch {}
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

async function timeout(p, ms, w) {
  let t0;
  try { return await Promise.race([p, new Promise((_, j) => { t0 = setTimeout(() => j(new Error(w + " timed out.")), ms); })]); }
  finally { clearTimeout(t0); }
}

const ownRecord = (op, i) => stableId(`orbit-lifecycle\0${op.id}\0${ik(i)}`);
const archiveRef = r => r?.history?.findLast(e => e.patch?.archived !== undefined)?.id || (r?.heads?.length ? stableId(JSON.stringify([...r.heads].sort())) : "");
const setArch = async (api, id, v, beforeWrite) => {
  const r = api.get("task", id);
  if (!r || (r.values?.archived === true) === v) return false;
  await api.mutate("task", id, { archived: v }, { expectedHeads: r.heads, beforeWrite });
  return true;
};
const STEP_DO = {
  flag: async (api, i, { own, hasWritten, sure }) => {
    if (hasWritten()) return own;
    const r = api.get("decision", i.id);
    if (!r || r.archived) return null;
    await api.archive("decision", i.id, { expectedHeads: r.heads, flag: own, beforeWrite: sure });
    return own;
  },
  field: async (api, i, { sure, wasArchived }) => (await setArch(api, i.id, true, sure) || wasArchived ? archiveRef(api.get("task", i.id)) : null),
  purge: async (api, i, { own, hasWritten, sure, same }) => {
    if (hasWritten()) return own;
    const r = api.hidden(i.kind, i.id) ? null : api.get(i.kind, i.id);
    if (!r) return null;
    same();
    await api.purge(i.kind, i.id, { expectedHeads: r.heads, receipt: own, beforeWrite: () => { sure(); same(); } });
    return own;
  },
  promote: async (_api, i, { plugin }) => (await plugin.workspaceService.promote(i.id, {})).id,
};
const STEP_UNDO = {
  flag: async (api, i, isOwn) => { const flag = i.ref || T(api.get("decision", i.id)?.archived?.flag); if (isOwn(flag)) await api.unarchive("decision", i.id, { flag }); },
  field: async (api, i) => {
    const task = api.get("task", i.id);
    requireReadable(task ? 0 : 1);
    if (!i.ref || i.ref === archiveRef(task)) await setArch(api, i.id, false);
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
      rev: 0, tick: 0, lC: new Map(), known: new Map(), strange: new Map(), emptied: new Set(), refs: [], monitorValue: null,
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
      return v.reason === "unknown" || typeof host.refusalOf !== "function" ? v : host.refusalOf(v);
    } catch { return { reason: "unknown", owners: [] }; }
  }
  can(a, p, o) { return !this.refusal(a, p, o); }
  assertMay(action, paths, dest = null) {
    const no = [];
    for (const p of paths) {
      const r = this.refusal(action === "delete" ? "delete" : "move", p, dest ? { to: dest(p) } : undefined);
      if (!r) continue;
      chk(r.reason !== "loading" && r.reason !== "unknown", t("Access rules are still loading. Wait a moment and try again."));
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
        if (n === "modify") { const r = ps.filter(p => /\.(md|json)$/i.test(p)); if (r.length) this.monitorValue?.touched(r); return; }
        if (n === "delete" && archivedPath(ps[0], this.app)) this.emptied.add(nfc(ps[0]));
        this.tick++;
        this.fC = this.tIdx = null;
        this.lC.clear();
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
    this.monitor()?.start();
  }
  sched(d = 2000) {
    if (this.disposed) return;
    clearTimeout(this.tm);
    this.tm = setTimeout(() => { this.tm = null; void this.load().then(() => this.reconcile()).catch(() => {}); }, d);
  }
  announce() {
    if (this.disposed || this.aTm) return;
    this.aTm = setTimeout(() => { this.aTm = null; if (!this.disposed) this.app.workspace?.trigger?.("orbit-references:changed", { revision: this.rev }); }, 200);
  }

  async load() {
    const res = await load(this.app, {
      root: place("lifecycle"), dirs: fs0 => fs0.filter(f => monthFolder(base(f))),
      files: this.files, records: this.records, problems: this.problems, stamps: this.stamps, dead: () => this.disposed,
      parse: async (f, ad) => {
        const s = await ad.read(f.path), op = parseOperation(s, base(f.path));
        chk(recordAt("lifecycle", op.id, op.at) === f.path);
        return { id: op.id, rec: op, changed: !this.records.has(op.id) || operationText(this.records.get(op.id)) !== s };
      },
      onTmp: async f => {
        const ad = this.app.vault.adapter, tgt = f.path.slice(0, -4);
        try {
          const s = await ad.read(f.path), op = parseOperation(s, base(tgt));
          if (op.device !== this.device()) return;
          const cur = this.records.get(op.id);
          if (!await ad.exists(tgt) || (cur && STATES.indexOf(op.state) > STATES.indexOf(cur.state))) {
            await this.putOpFile(f.path, tgt, s);
            this.keepOp(op, tgt);
          } else if (Date.now() - (f.mtime || 0) > DAY) await ad.remove(f.path);
        } catch {}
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
    if (this.disposed) throw new Halted(stopped());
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
  holdsFiles(d) { const f = this.fileAt(this.archCopy(d)); return isDir(f) && walk(f, hiddenPath).length > 0; }
  async isEmptied(d) { const copy = this.archCopy(d); return !copy || !(await filesBelow(this.app, copy).catch(() => [copy])).length; }
  docBack(d, op) {
    if (!this.docLive(d.path) || (op.action === "archive" && this.archCopy(d))) return false;
    if (op.action === "archive" && d.to && nfc(safe(() => this.plugin.moves?.resolve?.(d.to, { since: Date.parse(op.at) }), "")) === nfc(d.path)) return true;
    return this.known.get(op.id + "\0" + nfc(d.path)) === this.fileAt(d.path);
  }
  async isDocument(d, op) {
    const file = this.fileAt(d.path), past = this.plugin.lifecycle, at0 = Date.parse(op.at);
    if (isDir(file)) return this.docBack(d, op) || marksOf(op).get(nfc(d.path))?.mark === await markAt(this.app, file);
    const here = await identifyFile(this.app, file?.path || d.path);
    if (isNamed(here, d.documentId)) return true;
    if (d.documentId && !isContentId(d.documentId)) return false;
    if (!here.own && this.docBack(d, op)) return true;
    const isOwn = async e => {
      const commit = await past.addedIn(recordAt("lifecycle", op.id, op.at), at0 - DAY).catch(() => "");
      return (commit ? e.commit === commit : !d.documentId) || isNamed(identify(await past.textOf(e.blob)), d.documentId);
    };
    return await past?.returned?.(d.path, op.action === "archive" && !d.to ? { until: at0 + CLOCK_SLACK_MS } : { since: at0 - CLOCK_SLACK_MS, isOwn }) === true;
  }
  async recognize() {
    const f = this.facts(), head = this.plugin.lifecycle?.head || "";
    let found = false;
    for (const op of this.operations()) {
      if (op.action === "restore" || !live(op) || f.reverted.has(op.id)) continue;
      const rec = f.recorded.get(op.id), stuck = stuckIn(op), { tops } = shapeOf(op);
      for (const d of op.documents) {
        const file = this.fileAt(d.path), k = nfc(d.path), key = op.id + "\0" + k;
        if (!file || isDir(file) || stuck.has(parentIn(tops, k) || k) || rec?.has(k) || !this.docLive(d.path) || this.docBack(d, op) || (op.action === "archive" && this.archCopy(d))) continue;
        const stamp = statK(file.stat) + "\0" + head;
        if (this.strange.get(key) === stamp) continue;
        const same = await this.isDocument(d, op).catch(() => false);
        if (this.disposed) return;
        if (same) { this.known.set(key, file); found = true; } else if (file.stat) this.strange.set(key, stamp);
      }
    }
    if (found) { this.bump(); this.announce(); }
  }
  itemsOf(op, ps, g) {
    const w = new Set(ps.filter(Boolean).map(pathKey));
    const inW = r => { const k = pathKey(g.docs.get(r)?.path || r); return w.has(k) || Boolean(parentIn(w, k)); };
    const ks = new Set(), go = op.items.filter(i => i.choice === "archive" || i.choice === "delete");
    const { bySource } = this.view();
    for (const i of op.items) {
      const key = i.choice === "archive" || i.choice === "delete" ? ik(i) : promotedKey(i, bySource);
      const n = key && g.nodes.get(key);
      if (n && pointersOf(n).some(inW)) ks.add(ik(i));
    }
    for (let ch = true; ch;) {
      ch = false;
      for (const i of go) { const k = ik(i); if (!ks.has(k) && [...(g.downstream.get(k) || [])].some(x => ks.has(x))) { ks.add(k); ch = true; } }
    }
    return ks;
  }
  linkedFrom(ps, op = null) {
    const o = new Set(), mc = this.app.metadataCache;
    for (const p of ps) {
      for (const d of Object.keys(mc?.resolvedLinks?.[p] || {})) o.add(d);
      const open = new Set(Object.keys(mc?.unresolvedLinks?.[p] || {}).flatMap(l => [l, resolveFrom(p, l)]));
      for (const a of open.size && op ? op.attachments : []) if (open.has(a.path) || open.has(base(a.path))) o.add(a.to);
    }
    return o;
  }
  mayFinish(op) {
    const a = this.actor();
    return live(op) && op.action !== "restore" && a && (op.actor === a || this.plugin.isAdmin?.(a));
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
    try { return await p; } finally { if (this.applying === p) this.applying = null; }
  }
  async withSync(fn) {
    const s = this.app.plugins?.plugins?.["orbit-sync"]?.api;
    let resume;
    if (typeof s?.pause === "function" && typeof s?.resume === "function" && !s.status?.()?.paused) {
      try {
        await timeout(s.pause(0), 3e4, "Orbit Sync pause");
        for (const end = Date.now() + 3e4; !s.status?.()?.paused && Date.now() < end;) await new Promise(r => setTimeout(r, 250));
        resume = async () => {
          try { await timeout(s.resume(), 3e4, "Orbit Sync resume"); }
          catch (e) { this.plugin.setIssue?.("store", new Error(t("Resume Orbit Sync by hand: {error}", { error: err(e) }))); }
        };
      } catch {}
    }
    try { return await fn(); } finally { await resume?.(); }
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
      if (op.action !== "restore") return await this.withLock(() => this.run(op));
      return await this.withLock(() => this.withSync(async () => {
        await this.current();
        this.assertGoing(actor);
        return this.finishRestore(source, op.id);
      }, { operationId: source }));
    } finally { this.notePartial(); }
  }
  facts() {
    const k = `${this.rev}:${this.tick}:${this.plugin.workspaceService?.recordsRevision}`;
    if (this.fC?.k === k) return this.fC.v;
    return (this.fC = { k, v: resolveFacts([...this.records.values()], this.view()) }).v;
  }
  view() { return { docLive: p => this.docLive(p), docBack: (d, o) => this.docBack(d, o), holdsFiles: d => this.holdsFiles(d), bySource: id => this.plugin.workspaceService?.promotedTask?.(id)?.id, device: this.device() }; }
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
    let canvases = 0, boards = [];
    for (const f of app.vault.getFiles?.() || []) {
      if (skip(f.path)) continue;
      const ext = low(T(f.extension)), st0 = inStore(f.path) || base(f.path) === MEMBER_MARKER;
      if (!st0 || ext === "md") files.push({ path: f.path, attachment: ext !== "md" && ext !== "canvas", managed: st0 });
      if (ext === "canvas" && !st0 && canvases++ < 500 && !(f.stat?.size > 2097152)) try {
        for (const n of JSON.parse(await app.vault.cachedRead(f))?.nodes || []) {
          if (n?.type === "file" && typeof n.file === "string" && n.file) links.push({ from: f.path, to: n.file, attachment: isAtt(n.file) });
        }
      } catch {}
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
    const dbPl = PLACES?.tasksDb ? place("tasksDb") : "";
    return graphOf({
      actor: a, admin: Boolean(a && pl.isAdmin?.(a)), files, links, native: safe(() => ws?.list?.(), []), tasksDb: safe(() => ws?.listTasksDb?.(), []),
      journal: Object.fromEntries(S("task decision comment ballot reaction").map(k => [k, [...safe(() => jn?.list?.(k), []), ...extra.filter(r => r.kind === k)]])),
      purged: (k, id) => safe(() => jn?.purged?.has?.(`${k}/${id}`) === true, false),
      reviews: safe(() => pl.reviewService?.list?.(), []), boards, anchors, cold: safe(() => jn?.coldTopics?.({})?.topics, []),
      exists: p => this.exists(p), archived: p => archivedPath(p, app), resolve: p => this.follow(p),
      status: p => pl.lifecycle?.status?.(p) || null, tombstone: p => fs0.tombstones.get(pathKey(p)) || null,
      canEdit: p => this.can("edit", p), personalTaskPath: isPersonalTaskPath,
      taskNotePath: p => sWithin(p, place("tasks")) || (Boolean(dbPl) && sWithin(p, dbPl)), decisionHomes: id => homes.get(id) || [],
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
      f ? given.push(f) : miss.push(p);
    }
    chk(!miss.length, t("No file or folder at {paths}.", { paths: miss.slice(0, 3).join(", ") }));
    const roots = outermost(given), files = roots.flatMap(f => (isDir(f) ? walk(f, hiddenPath) : [f.path])), actor = this.actor(), places = action === "archive" && roots.length > 1 ? new Map(roots.map(f => [f.path, f.path])) : null;
    const survey = await surveyOf(this.app, roots, { actor, places }), tgt = { files, roots, survey, actor }, g = await this.graph(), desc = this.planDesc(g, tgt, action, choices), byP = new Map();
    tgt.heads = new Map(desc.items.filter(i => i.may.delete).map(i => [i.key, this.headsOf(i.kind, i.id)]));
    await addFiles(this.app, survey, desc.attachments.collected.map(e => e.path));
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
  headsOf(kind, id) {
    const jn = this.plugin.journal;
    return safe(() => stableId(JSON.stringify(jn.purgeTargets(kind, id).sort().map(k => {
      const cutAt = k.indexOf("/");
      return [k, [...(jn.get(k.slice(0, cutAt), k.slice(cutAt + 1))?.heads || [])].sort()];
    }))), "");
  }
  opItem(i, n = null, heads = null) {
    const c = i.locked ? "left" : n && i.fixed && i.reason === "home" && !n.may?.rescue ? "archive" : i.choice;
    const ds = n ? n.detail?.step : i.detailStep;
    const step = c === "left" ? "none"
      : c === "keep" ? (i.reason === "home" && i.kind === "mention" ? "promote" : "fact")
      : c === "delete" ? (i.kind === "decision" || i.kind === "comment" ? "purge" : "fact")
      : i.kind === "decision" ? "flag" : i.kind === "task" ? (ds === "field" ? "field" : "fact") : i.reason === "home" ? "none" : "fact";
    return { kind: i.kind, id: i.id, choice: c, step, done: false, ref: step === "purge" ? heads?.get(ik(i)) || "" : "" };
  }
  documentsOf(roots, survey, dest = null) {
    const entry = (path, documentId) => ({ path, to: dest ? dest(path) : "", documentId });
    const pageOf = path => { const e = survey.seen.get(nfc(path)); return entry(path, e?.blank ? newId() : idIn(e)); };
    const docs = roots.map(r => (isDir(r) ? entry(r.path, folderId(r.path)) : pageOf(r.path)));
    let room = MAX_PAGE_CHARS;
    for (const r of roots) {
      const pages = (survey.below.get(nfc(r.path)) || []).filter(isPage).map(pageOf), size = pages.reduce((n, d) => n + d.path.length + d.to.length + 120, 0);
      if (docs.length + pages.length > MAX_DOCUMENTS || size > room) continue;
      docs.push(...pages);
      room -= size;
    }
    return docs;
  }
  async choose({ action, paths, choices, to }) {
    const { desc: impact, g, tgt: { roots, files, survey, actor, heads } } = await this._impact({ action, paths, choices });
    this.assertIndexed(survey.files.filter(p => survey.seen.get(p).mark), files);
    const exp = action === "archive" && paths.length === 1 && typeof to === "string" ? to : "", dest = action === "archive" ? this.archDest(roots, exp) : null;
    if (survey.scope.places) for (const { path } of roots) survey.scope.places.set(dest(path), path);
    this.assertMay(action, [...new Set([...roots.map(r => r.path), ...survey.files])], dest);
    const attB = exp
      ? p => { const rp = roots[0].path, mir = exp.endsWith("/" + rp), b = mir ? exp.slice(0, exp.length - rp.length - 1) : dir(exp); return (b ? b + "/" : "") + (mir ? p : base(p)); }
      : dest || this.archDest(roots);
    const taken = new Set();
    const atts = impact.attachments.collected.map(e => {
      const p = attB(e.path), d = p.lastIndexOf("."), s = p.lastIndexOf("/");
      const goal = e.choice === "archive" ? this.uniqPath(d > s ? p.slice(0, d) : p, d > s ? p.slice(d) : "", " ", taken) : "";
      const kept = e.choice === "keep" || !this.can(goal ? "move" : "delete", e.path, goal ? { to: goal } : undefined);
      return { path: e.path, to: kept ? "" : goal, choice: kept ? "keep" : e.choice, done: false };
    });
    return {
      impact, survey, actor, heads, atts, docs: this.documentsOf(roots, survey, dest),
      items: [
        ...impact.items.map(i => this.opItem(i, g.nodes.get(i.key), heads)),
        ...seenItems(survey, roots.map(r => r.path), false), ...seenItems(survey, atts.filter(a => a.choice !== "keep").map(a => a.path), true),
      ],
    };
  }
  assertShown(seen, now) {
    const changed = seen.survey ? changedFiles(seen.survey, now.survey) : [];
    chk(!changed.length, t("{files} changed in the meantime, so nothing was done. Look at it again, then repeat.", { files: changed.slice(0, 3).join(", ") }));
    const keysOf = im => [...im.items, ...im.attachments.collected.map(a => ({ ...a, key: "attachment:" + a.key }))].filter(i => !i.locked);
    const known = new Set(keysOf(seen.impact).map(i => i.key)), late = keysOf(now.impact).filter(i => i.choice !== "keep" && !known.has(i.key));
    chk(!late.length, t("{count} more item(s) would go with it now than you were shown, so nothing was done. Look at it again, then repeat.", { count: late.length }));
    const edited = A(now.items).filter(i => i.step === "purge" && (!i.ref || i.ref !== seen.heads?.get(ik(i))));
    chk(!edited.length, t("{count} decision(s) or thread(s) that would be deleted changed in the meantime, so nothing was done. Look at it again, then repeat.", { count: edited.length }));
  }
  assertGoing(actor) {
    if (this.disposed) throw new Halted(stopped());
    if (this.actor() !== actor) throw new Halted(t("@{actor} is no longer signed in on this device, so Orbit stopped here.", { actor }));
  }
  async assertConfirmed({ path, to = "" }, action, seen, actor) {
    const root = this.fileAt(path), files = root ? await changedSince(this.app, seen, root) : [path];
    this.assertGoing(actor);
    if (files.length) throw Object.assign(new Changed(unconfirmed()), { files });
    try { this.assertMay(action, [...new Set([path, ...filesAt(seen, path)])], to ? p => to + nfc(p).slice(nfc(path).length) : null); } catch (e) { throw new Changed(err(e)); }
  }
  assertIndexed(disk, index) {
    const read = new Set(disk.map(nfc)), listed = new Set(index.map(nfc)), late = [...read].find(p => !listed.has(p)) || [...listed].find(p => !read.has(p));
    chk(!late, t("Obsidian is still reading {path}. Wait a moment and try again; nothing was changed.", { path: late }));
  }
  async current() {
    await this.plugin.access?.load?.();
    await this.plugin.journal?.refresh?.();
  }
  async commitOp({ action, agent = null, dryRun, actor = this.actor(), first, again, still = false }) {
    chk(Boolean(this.actor()), t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    this.plugin.workspaceService.assertWrite();
    const draft = ({ docs, items, atts = [] }, id) => {
      const ks = new Set(items.filter(i => i.kind !== SEEN).map(ik));
      const { bySource } = this.view();
      const sup = this.operations().filter(o => o.state !== "rolled-back" && o.items.some(i => ks.has(ik(i)) || ks.has(promotedKey(i, bySource)))).map(o => o.id);
      return createOperation({ id, action, actor: this.actor(), device: this.device(), at: new Date().toISOString(), documents: docs, items, attachments: atts, supersedes: sup, agent });
    };
    const id = newId(), { impact } = first, left = [];
    if (dryRun) return { dryRun: true, operation: draft(first, id), impact };
    const operation = await this.withLock(() => this.withSync(async () => {
      await this.current();
      const plan0 = await again();
      this.assertGoing(actor);
      const op = draft(plan0, id);
      try { await this.writeOp(op); }
      catch (e) { await Promise.resolve(this.app.vault.adapter.remove?.(recordAt("lifecycle", op.id, op.at) + ".tmp")).catch(() => {}); throw e; }
      return this.carryOut(op, { todo: still ? [] : shapeOf(op).roots, seen: plan0.survey, left });
    }, { operationId: id })).catch(e => { if (e instanceof Halted && !this.disposed) this.sched(); throw e; });
    if (operation.state === "rolled-back") throw new Changed(this.refusalIn(left) || t("{files} changed in the meantime, so nothing was done. Look at it again, then repeat.", { files: this.namesOf(left) }));
    this.tellLeft(operation, left);
    return { dryRun: false, operation, impact };
  }
  async apply({ action, paths, choices = {}, to = "", dryRun = false, agent = null, shown = null } = {}) {
    chk(typeof dryRun === "boolean", t("dryRun is true or false."));
    const ask = () => this.choose({ action, paths, choices, to }), first = await ask(), base0 = iGraphs.get(shown)?.tgt;
    const seen = base0 ? { ...base0, impact: shown } : first;
    return this.commitOp({ action, agent, dryRun, actor: seen.actor, first, again: async () => { const now = await ask(); this.assertShown(seen, now); return now; } });
  }

  async actFile(p, to = "", confirm = null) {
    if (!this.fileAt(p) && !confirm) return;
    const fm = this.app.fileManager, n = to ? "renameFile" : "trashFile", orig = this.plugin.lifecycleIntercept?.originals?.[n];
    const fn = orig ? orig.bind(fm) : typeof fm?.[n] === "function" ? fm[n].bind(fm) : null;
    if (to) {
      chk(!this.exists(to), t("{path} exists already.", { path: to }));
      await mkdir(this.app, dir(to), true);
    }
    await confirm?.();
    const f = this.fileAt(p), sent = await (to ? (fn ? fn(f, to) : this.app.vault.rename(f, to)) : fn ? fn(f) : this.app.vault.trash(f, true));
    for (let w = 0; sent !== false && this.exists(p) && w < 5000; w += 100) await new Promise(r => setTimeout(r, 100));
  }
  async dropEmpty(d) {
    const f = this.fileAt(d), ad = this.app.vault.adapter, root = ad?.getBasePath?.();
    if (!isDir(f) || f.children.some(c => !isDir(c))) return;
    for (const c of [...f.children]) await this.dropEmpty(c.path);
    try {
      const left = root ? await fs.promises.readdir(nodePath.join(root, ...d.split("/"))) : Object.values(await ad.list(d)).flat();
      if (!left.length) await this.actFile(d);
    } catch {}
  }
  signed(op, seen, waiting) {
    const { tops } = shapeOf(op);
    return validOperation({
      ...op, documents: op.documents.map(d => ({ ...d, documentId: idIn(seen.seen.get(nfc(d.path))) || d.documentId })),
      items: op.items.map(i => (i.kind === SEEN && tops.has(nfc(i.id)) ? { ...i, done: !waiting.has(nfc(i.id)), ref: evidenceOf(seen, i.id) || i.ref } : i)),
    });
  }
  async reconfirmed(op, docs, seen, actor, waiting) {
    for (const d of docs) try { await this.assertConfirmed(d, op.action, seen, actor); } catch (e) { if (e instanceof Halted) throw e; }
    return this.signed(op, seen, waiting);
  }
  onDisk(p) { return this.app.vault.adapter.exists(p); }
  isUsed(p) { const links = this.app.metadataCache?.resolvedLinks || {}; return Object.keys(links).some(from => links[from]?.[p] && this.docLive(from)); }

  sourceOf(i) { return safe(() => this.plugin.workspaceService?.get?.(i.id)?.source?.path, ""); }
  hasWritten(op, i) { return Boolean(this.plugin.journal?.written?.(i.kind, i.id, ownRecord(op, i))); }
  async takeSteps({ op, actor, errs, archivedBefore }, items, may) {
    const { plugin } = this, sure = () => this.assertGoing(actor), out = [];
    for (const i of items) {
      if (i.done || i.kind === SEEN || !may(i)) { out.push(i); continue; }
      sure();
      try {
        const ref = await STEP_DO[i.step]?.(plugin.api, i, {
          plugin, sure, own: ownRecord(op, i), wasArchived: archivedBefore.has(ik(i)), hasWritten: () => this.hasWritten(op, i),
          same: () => { if (!i.ref || i.ref !== this.headsOf(i.kind, i.id)) throw new Changed(unconfirmed()); },
        });
        out.push(ref === null ? { ...i, ...NOT_OURS } : { ...i, done: true, ...(ref !== undefined ? { ref } : {}) });
      } catch (e) {
        if (e instanceof Halted) throw e;
        errs.push({ target: ik(i), error: err(e) });
        out.push(e instanceof Changed ? { ...i, ...NOT_OURS } : i);
      }
    }
    return out;
  }
  async moveRoots({ op, todo, seen, actor, errs, stuck, dropped, left }) {
    const arch = op.action === "archive", isGone = async d => !this.exists(d.path) && !await this.onDisk(d.path) && (!arch || this.exists(d.to));
    for (const d of todo) if (!stuck.has(nfc(d.path))) try {
      await this.actFile(d.path, arch ? d.to : "", () => this.assertConfirmed(d, op.action, seen, actor));
      chk(await isGone(d), t("{path} is still there.", { path: d.path }));
    } catch (e) {
      if (e instanceof Halted) throw e;
      if (!(e instanceof Changed) && await isGone(d)) continue;
      errs.push({ target: d.path, error: err(e) });
      if (e instanceof Changed) { left.push({ d, why: err(e), files: e.files }); dropped.set(nfc(d.path), d); } else stuck.set(nfc(d.path), d);
    }
  }
  async settleItems(run, items, g, done) {
    const { op, stuck, dropped } = run, itemsAt = ds => this.itemsOf(op, [...ds].map(d => d.path), g), wait = itemsAt(stuck.values()), kept = itemsAt(dropped.values()), may = stuck.size ? itemsAt(done) : null;
    const f = resolveFacts([...this.records.values()].filter(o => o.id !== op.id), this.view()), st = evaluate(g, { pins: f.kept, archived: f.archived }).live;
    const isLost = i => kept.has(ik(i)) || (i.step === "promote" ? !this.sourceOf(i) : i.choice !== "keep" && !this.hasWritten(op, i) && st.has(ik(i)));
    const rest = items.map(i => (i.done || wait.has(ik(i)) || !isLost(i) ? i : { ...i, ...NOT_OURS }));
    return this.takeSteps(run, rest, i => i.step !== "promote" && (i.choice === "keep" || !may || (may.has(ik(i)) && !wait.has(ik(i)))));
  }
  async settleAttachments({ op, seen, actor, errs, stuck, dropped }, g) {
    const out = [], inStuck = k => stuck.has(k) || Boolean(parentIn(stuck, k)), isUnread = [...dropped.values()].some(d => !this.exists(d.path));
    for (const a of op.attachments) {
      if (a.done || a.choice === "keep") { out.push({ ...a, done: true }); continue; }
      const users = [...(g.usersOf.get(pathKey(a.path)) || [])].filter(u => g.docs.get(u)?.state === "live"), keep = { ...a, to: "", choice: "keep", done: true };
      if (users.some(inStuck)) { out.push(a); continue; }
      if (users.length || this.isUsed(a.path)) { out.push(keep); continue; }
      try {
        const wentBefore = !seen.seen.has(nfc(a.path)) && (!a.to || this.exists(a.to));
        if (isUnread && !wentBefore) throw new Changed(unconfirmed());
        if (!wentBefore) await this.actFile(a.path, a.to, () => this.assertConfirmed(a, a.to ? "archive" : "delete", seen, actor));
        out.push({ ...a, done: true });
      } catch (e) {
        if (e instanceof Halted) throw e;
        errs.push({ target: a.path, error: err(e) });
        out.push(e instanceof Changed ? keep : a);
      }
    }
    return out;
  }
  async carryOut(op, { todo, seen = null, left = [], actor = op.actor }) {
    const { roots, entries, tops, below } = shapeOf(op), topOf = p => parentIn(tops, p) || nfc(p), acting = new Set(todo.map(d => nfc(d.path))), stuck = new Map(), dropped = new Map(left.map(({ d }) => [nfc(d.path), d]));
    const errs = left.map(({ d, why }) => ({ target: d.path, error: why })), archivedBefore = new Set(op.items.filter(i => i.step === "field" && this.plugin.api.get("task", i.id)?.values?.archived === true).map(ik));
    const run = { op, todo, seen, left, actor, errs, stuck, dropped, archivedBefore }, holds = i => i.step === "promote" && !i.done && acting.has(topOf(this.sourceOf(i)));
    let items = await this.takeSteps(run, op.items, holds), atts = op.attachments;
    for (const i of items.filter(holds)) stuck.set(topOf(this.sourceOf(i)), entries.get(topOf(this.sourceOf(i))));
    if (items.some((i, n) => i.done && !op.items[n].done)) {
      op = run.op = await this.reconfirmed({ ...op, items }, todo, seen, actor, acting);
      items = op.items;
      await this.writeOp(op);
    }
    await this.moveRoots(run);
    const waiting = new Set([...stuck.keys(), ...dropped.keys()]), done = roots.filter(d => !waiting.has(nfc(d.path))), store = op.action === "delete" ? taskStoreOf(this.app) : null;
    for (const d of store ? done : []) if (acting.has(nfc(d.path))) for (const p of [d, ...(below.get(nfc(d.path)) || [])]) void Promise.resolve(store.documentRemoved?.(p.path)).catch(() => {});
    if (done.length) {
      const g = await this.graph();
      items = await this.settleItems(run, items, g, done);
      atts = await this.settleAttachments(run, g);
    }
    const documents = op.documents.filter(d => !dropped.has(topOf(d.path))), pend = stuck.size > 0 || items.some(i => !i.done && i.kind !== SEEN) || atts.some(a => !a.done);
    let cur = { ...op, items, attachments: atts, ...(documents.length ? { documents, items: items.filter(i => i.kind !== SEEN || !dropped.has(nfc(i.id))) } : {}) };
    if (seen) cur = await this.reconfirmed(cur, [...stuck.values()], seen, actor, waiting);
    cur = withState(cur, !documents.length ? "rolled-back" : pend ? "partial" : "applied", errs);
    if (documents.length) await this.monitor()?.finalize(cur);
    await this.writeOp(cur);
    return cur;
  }

  async run(op) {
    const arch = op.action === "archive", planned = op.state === "planned", { roots } = shapeOf(op), left = [], actor = planned ? op.actor : this.actor();
    const cur = await this.withSync(async () => {
      await this.current();
      const here = [];
      for (const d of roots) if (await this.onDisk(d.path) && !(arch && (d.to ? await this.onDisk(d.to) : !this.docLive(d.path)))) here.push(d);
      if (planned && op.actor !== this.actor()) {
        const why = t("Another account is signed in on this device now.");
        const errs = here.length ? here.map(d => ({ target: d.path, error: why })) : [{ target: op.actor, error: why }];
        return this.writeOp(withState(op, here.length === roots.length ? "rolled-back" : "partial", errs));
      }
      const unread = here.find(d => !this.exists(d.path)), stuck = stuckIn(op), back = new Set(planned ? [] : (this.facts().returned.get(op.id) || []).map(nfc)), marks = marksOf(op), todo = [];
      chk(!unread, t("Obsidian is still reading {path}. Wait a moment and try again; nothing was changed.", { path: unread?.path }));
      const places = arch && roots.length > 1 ? new Map(roots.flatMap(d => [[d.path, d.path], [d.to || d.path, d.path]])) : null, waiting = op.attachments.filter(a => !a.done && a.choice !== "keep");
      const seen = await surveyOf(this.app, [...here, ...waiting].map(d => this.fileAt(d.path)).filter(Boolean), { actor, places });
      const isSame = p => {
        const known = marks.get(nfc(p));
        return Boolean(known?.mark) && known.mark === markOf(seen, p) && (!planned || (Boolean(known.stamp) && known.stamp === stampOf(seen, p)));
      };
      for (const { path } of waiting) if (!isSame(path) && await this.onDisk(path)) seen.seen.set(nfc(path), {});
      for (const d of here) {
        const k = nfc(d.path);
        if (!planned && (!stuck.has(k) || back.has(k))) continue;
        let why = isSame(d.path) ? "" : unconfirmed();
        if (!why) try { this.assertMay(op.action, [...new Set([d.path, ...(seen.below.get(k) || [])])], arch ? p => d.to + nfc(p).slice(k.length) : null); } catch (e) { if (!planned) throw e; why = err(e); }
        if (why) left.push({ d, why }); else todo.push(d);
      }
      return this.carryOut(op, { todo, seen, left, actor });
    }, { operationId: op.id });
    const isOther = planned && op.actor !== this.actor(), action = t(op.action);
    if (cur?.state === "rolled-back" || isOther) {
      this.tell(isOther
        ? t("An interrupted {action} by @{actor} was not finished, because another account is signed in on this device now.", { action, actor: op.actor })
        : t("Orbit did not finish an interrupted {action}: {files} changed after you confirmed it. Nothing was done; repeat it if you still want it.", { action, files: this.namesOf(left) }));
    } else this.tellLeft(op, left);
    return cur;
  }
  namesOf(left) { return left.flatMap(({ d, files }) => (files?.length ? files : [d.path])).slice(0, 3).join(", "); }
  refusalIn(left) { return left.find(({ why }) => why !== unconfirmed())?.why || ""; }
  tellLeft(op, left) {
    const errors = this.refusalIn(left);
    if (left.length) this.tell(errors ? t("Done with problems: {errors}", { errors }) : t("{files} changed after you confirmed the {action}, so Orbit left it as it is. The rest is done.", { action: t(op.action), files: this.namesOf(left) }));
  }
  tell(text) { try { new (require("obsidian").Notice)(text, 0); } catch {} }

  async reconcile() {
    if (this.disposed || this.applying) return;
    const a = this.actor(), dev = this.device();
    if (!a) return;
    for (const op of pendingOn(this.operations(), dev)) {
      if (this.disposed || this.applying) return;
      try {
        const d = await this.withLock(() => this.run(op));
        await this.monitor()?.record({
          action: "operation.resume", target: op.id, cause: "start", summary: `Resumed ${op.action}: ${d?.state}`,
          undo: `document.restore ${op.id}`, changes: [{ operation: op.id, state: d?.state || "" }],
        });
      } catch {}
    }
    await this.recognize();
    if (this.disposed) return;
    this.fC = null;
    const adm = Boolean(this.plugin.isAdmin?.(a)), now = Date.now(), key = "orbit-lifecycle-reverted:" + a;
    const rawS = lsG(this.app, key), seen = O(rawS) ? { ...rawS } : {};
    let dirty = false, next = Infinity, retry = false;
    for (const op of this.operations()) {
      if (op.action === "restore" || !live(op) || this.disposed) continue;
      const { docs, pending } = this.undoWork(op);
      if (!docs.length && !pending.length) { if (seen[op.id]) { delete seen[op.id]; dirty = true; } continue; }
      const v = undoDue(op, { actor: a, admin: adm, now, firstSeen: seen[op.id] || 0 });
      if (v.firstSeen && seen[op.id] !== v.firstSeen && op.actor !== a) { seen[op.id] = v.firstSeen; dirty = true; }
      if (!v.due) {
        if (adm) next = Math.min(next, v.firstSeen + UNDO_TAKEOVER_MS - now);
        continue;
      }
      if (this.applying) { retry = true; continue; }
      try {
        await this.withLock(() => this.withSync(async () => {
          await this.current();
          this.assertGoing(a);
          const source = this.records.get(op.id);
          if (!this.mayFinish(source)) return;
          const work = this.undoWork(source);
          if (work.docs.length && await this.confirmBack(source, work.docs)) {
            const ps = work.docs.map(d => d.path);
            const u = await this.undo(source, work.full ? { docs: work.docs } : { docs: work.docs, keys: this.itemsOf(source, ps, await this.undoGraph(source)), linked: this.linkedFrom(ps, source) });
            await this.recordUndo(source, u);
            await this.reviveMore(ps, new Set([source.id]), await this.graph());
          }
          for (const id of work.pending) if (this.facts().pending.get(source.id)?.has(id)) {
            await this.recordUndo(source, await this.finishRestore(source.id, id));
          }
        }, { operationId: op.id }));
        if (this.facts().pending.has(op.id)) retry = true;
      } catch (e) {
        if (!e?.beforeWork) retry = true;
        this.plugin.logger?.warn?.("lifecycle.undo-failed", { operation: op.id, error: e?.name || "Error" });
      }
    }
    if (dirty) lsS(this.app, key, seen);
    this.undoDelay = retry ? Math.min(300000, (this.undoDelay || 15000) * 2) : 0;
    if (retry) next = Math.min(next, this.undoDelay);
    clearTimeout(this.undoTimer);
    if (Number.isFinite(next) && !this.disposed) this.undoTimer = setTimeout(() => this.sched(0), next);
    this.notePartial();
  }

  undoWork(op) {
    const f = this.facts(), rec = f.recorded.get(op.id), full = f.reverted.has(op.id), back = new Set((f.returned.get(op.id) || []).map(nfc));
    const docs = op.documents.filter(d => !rec?.has(nfc(d.path)) && (full || back.has(nfc(d.path))));
    return { docs, full, pending: [...(f.pending.get(op.id)?.keys() || [])] };
  }
  async recordUndo(op, restore) {
    const ps = restore.documents.map(d => d.path);
    await this.monitor()?.record({
      action: "operation.revert", target: op.id, cause: "documents-back", summary: `${ps.length} page(s) live again`,
      undo: `Archive again: ${ps.slice(0, 3).join(", ")}`, changes: [{ operation: op.id, restore: restore.id, documents: ps.slice(0, 50) }],
    });
  }

  async confirmBack(op, docs) {
    const { below } = shapeOf(op), wrong = [];
    for (const d of docs) if (!below.get(nfc(d.path))?.length && !await this.isDocument(d, op)) wrong.push(op.id + "\0" + nfc(d.path));
    wrong.forEach(k => this.known.delete(k));
    if (wrong.length) this.bump();
    return !wrong.length;
  }
  async reviveMore(ps, exc, g) {
    const f = this.facts(), restored = [];
    for (const o of this.operations()) if (o.action !== "restore" && !exc.has(o.id) && !f.reverted.has(o.id) && live(o)) {
      const { tops } = shapeOf(o), others = ps.filter(p => !tops.has(nfc(p)) && !parentIn(tops, p)), rev = f.revived?.get(o.id) || new Set();
      const ks = new Set(others.length ? [...this.itemsOf(o, others, g)].filter(k => !rev.has(k)) : []);
      if (ks.size) restored.push(await this.undo(o, { docs: others.map(path => ({ path })), keys: ks, linked: new Set() }));
    }
    return restored;
  }
  undoPick(op, ks, linked) {
    const f = this.facts(), rev = f.revived.get(op.id), back = f.filesBack.get(op.id);
    const items = op.items.filter(i => !rev?.has(ik(i)) && (!ks || ks.has(ik(i))));
    const atts = op.attachments.filter(a => a.done && a.choice === "archive" && a.to && !back?.has(a.to) && (!linked || linked.has(a.to)));
    return { items, atts, blocked: items.filter(i => i.done && STEP_UNDO[i.step] && this.held(i.kind, i.id)) };
  }
  async finishRestore(source, id) {
    const op = this.records.get(source), plan = this.facts().pending.get(source)?.get(id);
    chk(plan, t("Only an unfinished archive, deletion or restore can be tried again."));
    chk(this.mayFinish(op), t("Only the member who ran it or a maintainer can try it again."));
    this.plugin.workspaceService.assertWrite();
    return this.undo(op, plan);
  }
  async undoAttachment(a, actor, mark) {
    const problem = t("Orbit could not bring back {path}. Check the original and the archive before trying again.", { path: a.path });
    if (!this.exists(a.to)) {
      chk(mark && !await this.onDisk(a.to) && this.exists(a.path) && (await identifyFile(this.app, a.path)).mark === mark, problem);
      return;
    }
    chk(!this.exists(a.path), t("{path} is taken. Your attachment is still at {archive}.", { path: a.path, archive: a.to }));
    chk(archivedPath(a.to, this.app), problem);
    await this.actFile(a.to, a.path, async () => {
      chk(!await this.onDisk(a.path) && this.exists(a.to) && (!mark || (await identifyFile(this.app, a.to)).mark === mark), problem);
      this.assertGoing(actor);
      this.assertMay("restore", [a.to], () => a.path);
    });
    chk(!await this.onDisk(a.to) && await this.onDisk(a.path), problem);
  }
  async undo(op, { docs = null, keys: ks = null, linked = null, parse = null } = {}) {
    const api = this.plugin.api, jn = this.plugin.journal, actor = this.actor(), errs = [], items = [], atts = [], sel = this.undoPick(op, ks, linked), given = docs || op.documents, { roots, below, folders } = shapeOf(op);
    await readForUndo(api, sel.items);
    requireReadable(sel.blocked.length);
    const recorded = this.facts().recorded.get(op.id), fresh = given.filter(d => !recorded?.has(nfc(d.path)));
    const named = new Set([...(recorded || []), ...given.map(d => nfc(d.path))]);
    const isOwn = i => id => { const w = jn?.written?.(i.kind, i.id, id); return Boolean(w) && (id === ownRecord(op, i) || (w.actor === op.actor && iso(w.at, op.at) >= 0)); };
    const whole = [];
    if (fresh.length) for (const r of roots) { const k = nfc(r.path); if (folders.has(k) && !named.has(k) && below.get(k)?.every(d => named.has(nfc(d.path))) && await this.isEmptied(r)) whole.push(r); }
    for (const i of sel.items) {
      this.assertGoing(actor);
      if (i.done && STEP_UNDO[i.step]) {
        try { await STEP_UNDO[i.step](api, i, isOwn(i)); items.push({ ...i, choice: "restore", done: true }); }
        catch (e) { items.push({ ...i, choice: "restore", done: false }); errs.push({ target: ik(i), error: err(e) }); }
      } else if (ks && (i.choice === "archive" || i.choice === "delete" || i.step === "promote")) items.push({ ...i, choice: "restore", done: true });
    }
    const marks = sel.atts.length ? marksOf(op) : null;
    for (const a of sel.atts) {
      this.assertGoing(actor);
      try {
        const mark = marks.get(nfc(a.path))?.mark;
        await this.undoAttachment(a, actor, mark?.startsWith("file:") ? "" : mark);
        atts.push({ ...a, choice: "archive", done: true });
      } catch (e) { atts.push({ ...a, done: false }); errs.push({ target: a.path, error: err(e) }); }
    }
    this.assertGoing(actor);
    const completed = rows => fresh.length ? rows : rows.filter(r => r.done);
    const written = completed(items), moved = completed(atts);
    if (!fresh.length && !written.length && !moved.length) throw new Error(errs[0]?.error || t("Only an unfinished archive, deletion or restore can be tried again."));
    const w = withState(createOperation({
      id: newId(), action: "restore", actor, device: this.device(), at: new Date().toISOString(),
      documents: [...given, ...whole].map(d => ({ path: d.path, to: "", documentId: d.documentId || "" })), items: written, attachments: moved, restores: [op.id],
    }), fresh.length && errs.length ? "partial" : "applied", fresh.length ? errs : []);
    await this.writeOp(w);
    const store = op.action === "delete" ? taskStoreOf(this.app) : null;
    if (store) for (const d of fresh) void Promise.resolve(store.documentReturned?.(d.path)).catch(() => {});
    if (fresh.length || moved.length) await this.monitor()?.finalize(w, { parse: parse || w.documents.map(d => d.path) });
    if (!fresh.length && errs.length) throw new Error(errs[0].error);
    return w;
  }

  nowAt(d) { return d.to ? (this.exists(d.to) ? d.to : this.follow(d.to)) : ""; }
  picked(op, p) {
    const at0 = new Map(), nowOf = d => { if (!at0.has(d)) at0.set(d, this.nowAt(d)); return at0.get(d); };
    const own = op.documents.filter(d => [d.path, d.to].some(x => x && sWithin(x, p)) || (d.to && !this.exists(d.to) && sWithin(nowOf(d), p)));
    if (own.length) return own;
    for (const d of shapeOf(op).roots) for (const x of [d.path, d.to, nowOf(d)]) if (x && sWithin(p, x)) {
      const rest = p.slice(x.length);
      return [{ path: d.path + rest, to: d.to ? d.to + rest : "", documentId: "" }];
    }
    return [];
  }
  async listedBelow(p) {
    const f = this.fileAt(p), disk = isDir(f) ? await filesBelow(this.app, p) : [];
    this.assertIndexed(disk, isDir(f) ? walk(f, hiddenPath) : []);
    return disk;
  }
  async assertRestorable({ from, to }) { this.assertMay("restore", [from, ...await this.listedBelow(from)], p => to + p.slice(from.length)); }
  async isCopy(op, d, p) {
    if (!d.documentId || isFolderEntry(d)) return true;
    const here = await identifyFile(this.app, p), since = Date.parse(op.at), { moves, lifecycle } = this.plugin;
    if (isNamed(here, d.documentId)) return true;
    return Boolean(here.mark) && !here.own && isContentId(d.documentId)
      && !this.emptied.has(nfc(p)) && !moves?.departures?.(p, { since }).length && !lifecycle?.wasDeleted?.(p, since - CLOCK_SLACK_MS);
  }
  async assertCopy(op, path, from) {
    const k = nfc(path), { entries } = shapeOf(op), inside = isDir(this.fileAt(from)) ? [...entries.values()].filter(d => sWithin(nfc(d.path), k)) : [entries.get(k)].filter(Boolean);
    for (const d of inside) {
      const p = from + nfc(d.path).slice(k.length);
      chk(!this.exists(p) || await this.isCopy(op, d, p), t("{path} is another document than the one that was archived there. Move it somewhere else first, then restore.", { path: p }));
    }
  }
  restorable(p) {
    if (typeof p !== "string" || !p || !archivedPath(p, this.app)) return false;
    const f = this.facts();
    return this.operations().some(o => {
      if (o.action !== "archive" || f.reverted.has(o.id) || o.state === "rolled-back") return false;
      const rec = f.recorded.get(o.id);
      return this.picked(o, p).some(d => !rec?.has(nfc(d.path)));
    });
  }
  async restore({ path = "", operation = "", dryRun = false } = {}) {
    await this.ensureLoaded();
    chk(Boolean(this.actor()), t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    const tgtOf = p => {
      const d = dir(p);
      if (!d || this.exists(d)) return p;
      const parts = d.split("/");
      for (let i = parts.length; i >= 1; i--) {
        const pre = parts.slice(0, i).join("/"), mv = this.follow(pre);
        if (mv && mv !== pre && this.exists(mv) && !archivedPath(mv, this.app)) return [mv, ...parts.slice(i), base(p)].join("/");
      }
      return p;
    };
    const buildPlan = async () => {
      const f = this.facts(), want = [], moves = [], plans = [], emptied = [];
      for (const op of this.operations()) {
        if (op.action === "restore" || f.reverted.has(op.id) || op.state === "rolled-back" || (operation && op.id !== operation)) continue;
        const rec = f.recorded?.get(op.id) || new Set(), docs = (operation ? op.documents : this.picked(op, path)).filter(d => !rec.has(nfc(d.path)));
        if (docs.length) want.push({ op, rec, docs });
      }
      chk(want.length > 0, t("No archive or deletion of {path} can be restored.", { path: operation || path }));
      for (const { op, rec, docs } of want) {
        const ms = [], chosen = new Set(docs.map(d => nfc(d.path))), { folders } = shapeOf(op);
        const taken = p => t("{path} is taken by another document. Rename or move that one first, then restore.", { path: p });
        const back = async (d, from, to) => {
          const there = [...new Set([d.path, to])].find(p => this.exists(p));
          await this.assertCopy(op, d.path, from);
          if (!there) { ms.push({ from, to, op: op.id, path: d.path, pages: isDir(this.fileAt(from)) ? walk(this.fileAt(from), hiddenPath).filter(isPage).length : 1 }); return; }
          chk(isNamed(await identifyFile(this.app, there), d.documentId), taken(there));
        };
        for (const d of docs) {
          const at0 = op.action === "archive" ? this.nowAt(d) : "", from = at0 && nfc(at0) !== nfc(d.path) && this.exists(at0) ? this.fileAt(at0)?.path || at0 : "";
          if (!from) {
            if (folders.has(nfc(d.path)) && docs.length > 1) continue;
            if (this.exists(d.path)) chk(!d.documentId || await this.isDocument(d, op), taken(d.path)); else ms.push({ from: "", to: d.path, op: op.id, missing: true });
            continue;
          }
          if (parentIn(chosen, d.path)) continue;
          const to = tgtOf(d.path), dirs = [from, to].every(p => isDir(this.fileAt(p)));
          if (!dirs) { await back(d, from, to); continue; }
          for (const p of await this.listedBelow(from)) {
            const rest = p.slice(from.length);
            await back(shapeOf(op).entries.get(nfc(d.path + rest)) || { path: d.path + rest, documentId: "" }, p, to + rest);
          }
          emptied.push(from);
        }
        moves.push(...ms.filter(x => !moves.some(m => m.from === x.from && m.to === x.to)));
        const full = op.documents.every(d => rec.has(nfc(d.path)) || chosen.has(nfc(d.path))), places = [...docs.map(d => d.path), ...ms.flatMap(x => [x.from, x.to])];
        const ks = full ? null : this.itemsOf(op, places, await this.undoGraph(op));
        const linked = full ? null : this.linkedFrom([...ms.map(x => x.from), ...docs.map(d => d.path)], op);
        const actual = new Map(ms.map(x => [nfc(x.path || x.to), x.to]));
        const parse = docs.map(d => actual.get(nfc(d.path)) || d.path);
        plans.push({ op, docs, keys: ks, linked, parse, sel: this.undoPick(op, ks, linked) });
      }
      const miss = moves.filter(x => x.missing);
      for (const x of moves) if (x.from) await this.assertRestorable(x);
      for (const { sel } of plans) for (const a of sel.atts) if (this.exists(a.to) && !this.exists(a.path)) this.assertMay("restore", [a.to], () => a.path);
      return { want, moves, plans, miss, emptied };
    };
    if (dryRun) {
      const { want, moves, plans, miss } = await buildPlan(), seen = new Set(), items = [], attachments = [];
      for (const { sel } of plans) {
        for (const i of sel.items) if ((i.choice === "archive" || i.choice === "delete") && !seen.has(ik(i))) { seen.add(ik(i)); items.push(i); }
        attachments.push(...sel.atts);
      }
      return { dryRun: true, operations: want.map(({ op }) => op.id), moves, missing: miss.map(x => x.to), items, attachments };
    }
    const actor = this.actor(), operations = await this.withLock(() => this.withSync(async () => {
      this.assertGoing(actor);
      await this.current();
      const { want, moves, plans, miss, emptied } = await buildPlan();
      chk(!miss.length, t("Restore {paths} from the trash or from Git first; Orbit then brings back what was archived with it.", { paths: miss.slice(0, 3).map(x => x.to).join(", ") }));
      this.plugin.workspaceService.assertWrite();
      const blk = plans.reduce((n, p) => n + p.sel.blocked.length, 0);
      requireReadable(blk);
      const out = [], moved = [];
      try {
        for (const x of moves) {
          const { op } = want.find(w => w.op.id === x.op);
          await this.actFile(x.from, x.to, async () => { await this.assertCopy(op, x.path, x.from); await this.assertRestorable(x); this.assertGoing(actor); });
          moved.push(x);
        }
        for (const p of plans) out.push(await this.undo(p.op, p));
      } catch (e) {
        if (!out.length && !(e instanceof Halted)) for (const x of moved.reverse()) try { await this.actFile(x.to, x.from); } catch {}
        throw e;
      }
      for (const d of emptied) await this.dropEmpty(d);
      try {
        const back = [...new Set([...moves.flatMap(x => [x.to, x.path]), ...plans.flatMap(p => p.docs.map(d => d.path))])];
        out.push(...await this.reviveMore(back, new Set(want.map(({ op }) => op.id)), await this.graph()));
      } catch {}
      return out;
    }, { operationId: newId() }));
    await this.reconcile().catch(() => {});
    return { dryRun: false, operations };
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
    iGraphs.set(out, { g, found, mode: "settle" });
    return out;
  }
  async settleImpact(ch = {}) {
    await this.ensureLoaded();
    const g = await this.graph(), f = this.facts();
    return this._settleFrom(g, ch, scan(g, { facts: { kept: f.kept, archived: f.archived } }));
  }
  async settle({ choices = {}, dryRun = true, agent = null } = {}) {
    chk(typeof dryRun === "boolean", t("dryRun is true or false."));
    const impact = await this.settleImpact(choices);
    if (dryRun || (!impact.items.length && !impact.documents.length)) return { dryRun, impact, operation: null };
    return this.commitOp({
      action: "archive", agent, dryRun: false, still: true, first: { impact },
      again: async () => {
        const now = await this.settleImpact(choices);
        this.assertShown({ impact }, { impact: now });
        return { docs: now.documents.slice(0, MAX_DOCUMENTS).map(d => ({ path: d.path, to: d.to || "" })), items: now.items.map(i => this.opItem(i)) };
      },
    });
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
        if (this.exists(d.path) || reads >= 200) continue;
        const cp = this.archCopy(d);
        if (!cp) continue;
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
      if (await ad.exists(r)) for (const folder of (await ad.list(r)).folders) for (const p of (await ad.list(folder)).files) {
        if (/\.tmp$/.test(p) && Date.now() - ((await ad.stat(p))?.mtime || 0) > DAY) tmp.push(p);
      }
    } catch {}
    const pl = { positions: disp.map(f => f.id), temporary: tmp, kept: rep.findings.length - disp.length, ...(hold && disp.length ? { positionsKept: "Held records block position cleanup." } : {}) };
    if (dryRun) return { dryRun: true, ...pl, findings: rep.counts };
    let positions = 0, removed = 0;
    if (pl.positions.length && !hold && typeof ws?.setBoardLayout === "function") try {
      const r = await ws.setBoardLayout({ nodes: [] }), want = new Set(pl.positions);
      positions = Number.isInteger(r?.removed) ? r.removed
        : typeof ws.boardLayout === "function" ? Math.max(0, pl.positions.length - ((await ws.boardLayout())?.nodes || []).filter(n => n?.id && want.has(n.id)).length)
        : r?.changed ? pl.positions.length : 0;
    } catch {}
    for (const f of tmp) try { await this.app.vault.adapter.remove(f); removed++; } catch {}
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
    return { summary: { at: rep.at, counts: rep.counts }, collected: await this.collect({ dryRun: false, report: rep }) };
  }

  async everyFile(p) {
    const f = this.fileAt(p);
    return isDir(f) ? [...new Set([p, ...walk(f, hiddenPath), ...await filesBelow(this.app, p).catch(() => [])])] : [p];
  }
  async intercept(action, files, { to = "", quiet = false } = {}) {
    if (this.disposed || !this.actor()) return "native";
    const ps = files.map(f => f?.path).filter(p => typeof p === "string" && p && !hiddenPath(p) && !inStore(p));
    if (!ps.length) return "native";
    try { for (const p of ps) this.assertMay(action, await this.everyFile(p), to ? x => to + x.slice(p.length) : null); }
    catch (error) { if (quiet) return { failed: error }; this.tell(err(error)); return "cancelled"; }
    if (this.plugin.storeMoving || this.applying || (typeof this.plugin.startup?.reached === "function" && !this.plugin.startup.reached("identity:workspace"))) return "native";
    let impact;
    try { impact = await this.impact({ action, paths: ps }); } catch { return "native"; }
    if (!impact.affected) return "native";
    if (quiet) {
      try {
        const { operation } = await this.apply({ action, paths: ps, choices: Object.fromEntries(impact.attachments.collected.map(e => ["attachment:" + e.key, "keep"])), to, shown: impact });
        chk(!ps.some(p => this.exists(p)), operation.errors.map(e => `${e.target}: ${e.error}`).join("; "));
      } catch (error) { return { failed: error }; }
      return "applied";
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
    } catch (e) { this.tell(err(e)); return "cancelled"; }
  }
  dispose() {
    this.disposed = true;
    clearTimeout(this.tm);
    clearTimeout(this.aTm);
    clearTimeout(this.undoTimer);
    this.monitorValue?.dispose();
    this.refs.splice(0).forEach(r => this.app?.workspace?.offref?.(r));
    if (this.lRef) this.app?.workspace?.offref?.(this.lRef);
    for (const m of [this.records, this.files, this.problems, this.stamps, this.lC, this.known, this.strange, this.emptied]) m.clear();
  }
}

module.exports = {
  LifecycleService, LifecycleMonitor, KEYS, UNDO_TAKEOVER_MS, AWAY_MS,
  validOperation, operationText, parseOperation, createOperation, withState, resolveFacts, pendingOn, undoDue,
  createAction, actionLine, actionFile, electDevice, buildRank, compareRank, digestOf, lastStamp,
  parseDeclarations, serialize, planRegistry, countedNote, noteTargets, codePointCompare, compareParts,
  movesOfOperations, removalsOfOperations, forwarder, expiredBatches, resolveFrom, maskBackticks,
  _: { ..._, load, statK },
};
