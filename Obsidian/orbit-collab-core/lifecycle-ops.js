"use strict";

const { validLogin } = require("../orbit-core/runtime/login");
const { isUuid } = require("../orbit-core/runtime/ids");

const SCHEMA = 1, UNDO_TAKEOVER_MS = 86400000, MAX_BYTES = 4194304, MAX_E = 200;
const F = Object.freeze, ACTIONS = F(["archive", "delete", "restore"]), STATES = F(["planned", "partial", "applied", "rolled-back"]);
const STATE_RANK = F({ planned: 0, partial: 1, applied: 2, "rolled-back": 3 });
const ITEM_CHOICES = F(["keep", "archive", "delete", "left", "restore"]), STEPS = F(["fact", "flag", "field", "purge", "promote", "none"]);
const ATTACHMENT_CHOICES = F(["keep", "archive", "delete"]);
const KEYS = F(["schema", "id", "action", "actor", "device", "at", "state", "documents", "items", "attachments", "supersedes", "restores", "errors"]);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/, ISO0 = /^\d{4}-\d{2}-\d{2}T/, KIND = /^[a-z][a-z-]{0,31}$/;
const DEV = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/, CTL = /[\x00-\x1f\x7f]/, CTLS = /[\x00-\x1f\x7f]+/g;

const T = v => (typeof v === "string" ? v : ""), O = v => Boolean(v) && typeof v === "object" && !Array.isArray(v), A = v => (Array.isArray(v) ? v : []);
const nfc = p => (typeof p === "string" ? p.normalize("NFC") : ""), low = v => String(v).toLowerCase(), norm = p => nfc(String(p)).toLowerCase();
const base = p => T(p).split("/").at(-1) || "", dir = p => { const i = T(p).lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); }, stem = p => base(p).replace(/\.md$/i, "");
const sub = (p, f) => p === f || p.startsWith(f + "/"), err = e => String(e?.message || e || "Error"), isMd = p => /\.md$/i.test(p), isDir = f => Array.isArray(f?.children);
const live = o => o?.state === "applied" || o?.state === "partial", st = (v, m) => typeof v === "string" && v.length <= m && !CTL.test(v);
const pt = v => st(v, 1024) && v.length > 0 && v[0] !== "/" && !v.split("/").includes(".."), itemKey = i => i.kind + ":" + i.id;
const chk = (ok, r = "invalid") => { if (!ok) throw new Error(r); };
const keys = (v, ks) => chk(O(v) && Object.keys(v).sort().join() === [...ks].sort().join(), "unexpected keys");
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const iso = (a, b) => {
  const x = String(a || ""), y = String(b || "");
  if (ISO0.test(x) && ISO0.test(y)) { const d = Date.parse(x) - Date.parse(y); if (Number.isFinite(d) && d) return d; }
  return cmp(x, y);
};
const byIso = (a, b) => iso(a.at, b.at) || cmp(a.id, b.id), safe = (fn, d) => { try { return fn() ?? d; } catch { return d; } };
const push = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
const add = (m, k, v) => { const s = m.get(k); if (s) s.add(v); else m.set(k, new Set([v])); };
const statK = s => (s && s.size !== undefined && s.mtime !== undefined ? s.size + ":" + s.mtime : "");
const lsG = (app, k, d = null) => safe(() => app.loadLocalStorage?.(k), d), lsS = (app, k, v) => { try { app.saveLocalStorage?.(k, v); } catch {} };
const day = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const cut = (v, m = 80) => {
  const s = T(v).replace(/!?\[\[([^\]|]*)\|?([^\]]*)\]\]/g, (_, a, b) => b || a).replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_~>#]+/g, "").replace(/\s+/g, " ").trim();
  return s.length > m ? s.slice(0, m - 1) + "…" : s;
};
const at = (app, p) => {
  const v = app?.vault;
  return typeof p === "string" && p && v?.getAbstractFileByPath
    ? safe(() => v.getAbstractFileByPath(p) || v.getAbstractFileByPath(p.normalize("NFC")) || v.getAbstractFileByPath(p.normalize("NFD")), null)
    : null;
};
const has = (app, p) => Boolean(at(app, p));
const walk = (r, skip) => {
  const o = [], q = isDir(r) ? [r] : [];
  while (q.length) for (const c of q.pop().children || []) if (isDir(c)) q.push(c); else if (!skip?.(c.path)) o.push(c.path);
  return o;
};

async function mkdir(app, d, v) {
  const ad = app.vault.adapter;
  let c = "";
  for (const s of T(d).split("/").filter(Boolean)) {
    c = c ? c + "/" + s : s;
    if (!await ad.exists(c)) {
      try { await (v ? app.vault.createFolder(c) : ad.mkdir(c)); } catch (e) { if (!await ad.exists(c)) throw e; }
    }
  }
}

async function load(app, { root, dirs, files, records, problems, stamps, read, onTmp, dead }) {
  const ad = app?.vault?.adapter;
  if (dead() || typeof ad?.list !== "function") return null;
  let list = [];
  try {
    if (!await ad.exists(root)) {
      const had = records.size || problems.size;
      [records, files, problems, stamps].forEach(m => m.clear());
      return { changed: Boolean(had) };
    }
    list = dirs((await ad.list(root)).folders);
  } catch { return null; }
  const seen = new Set(), fresh = [], tmp = [];
  for (const d of list) {
    let fs = [];
    try {
      const ch = app?.vault?.getAbstractFileByPath?.(d)?.children;
      fs = Array.isArray(ch)
        ? ch.filter(c => !isDir(c)).map(c => ({ path: c.path, size: c.stat?.size, mtime: c.stat?.mtime }))
        : (await ad.list(d)).files.map(path => ({ path }));
    } catch { continue; }
    for (const f of fs) {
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
    await Promise.all(fresh.slice(i, i + 32).map(async f => { if (await read(f, ad)) ch = true; }));
  }
  if (onTmp) for (const f of tmp) await onTmp(f);
  for (const p of [...files.keys()]) if (!seen.has(p)) { records.delete(files.get(p)); files.delete(p); stamps.delete(p); ch = true; }
  for (const p of [...problems.keys()]) if (!seen.has(p)) { problems.delete(p); stamps.delete(p); ch = true; }
  return { changed: ch };
}

function validOperation(v, name = "") {
  const hasAg = Object.hasOwn(v || {}, "agent");
  keys(v, hasAg ? [...KEYS, "agent"] : KEYS);
  if (hasAg) {
    keys(v.agent, ["harness", "model"]);
    for (const k of ["harness", "model"]) chk(st(v.agent[k], 40) && v.agent[k] && v.agent[k].trim() === v.agent[k] && !v.agent[k].includes("@"));
  }
  chk(v.schema === SCHEMA && isUuid(v.id) && ACTIONS.includes(v.action) && validLogin(v.actor)
    && st(v.device, 64) && DEV.test(v.device) && ISO.test(T(v.at)) && Number.isFinite(Date.parse(v.at)) && STATES.includes(v.state));
  chk(!name || name === v.id + ".json", "file name");
  const arr = (k, m) => { chk(Array.isArray(v[k]) && v[k].length <= m); return v[k]; }, docs = arr("documents", 5000);
  chk(docs.length > 0, "at least one document");
  for (const d of docs) { keys(d, ["path", "to", "documentId"]); chk(pt(d.path), "document path"); chk((!d.to || pt(d.to)) && (!d.documentId || isUuid(d.documentId))); }
  for (const i of arr("items", 20000)) {
    keys(i, ["kind", "id", "choice", "step", "done", "ref"]);
    chk(KIND.test(i.kind) && st(i.id, 400) && i.id && ITEM_CHOICES.includes(i.choice) && STEPS.includes(i.step) && typeof i.done === "boolean" && st(i.ref, 400));
  }
  for (const a of arr("attachments", 5000)) {
    keys(a, ["path", "to", "choice", "done"]);
    chk(pt(a.path) && (!a.to || pt(a.to)) && ATTACHMENT_CHOICES.includes(a.choice) && typeof a.done === "boolean");
  }
  for (const k of ["supersedes", "restores"]) chk(!arr(k, 1000).some(id => !isUuid(id) || id === v.id));
  chk(v.action === "restore" ? v.restores.length > 0 : !v.restores.length, "restore");
  for (const e of arr("errors", MAX_E)) { keys(e, ["target", "error"]); chk(st(e.target, 1100) && st(e.error, 300)); }
  return v;
}

const operationText = o => JSON.stringify(Object.fromEntries((Object.hasOwn(o, "agent") ? [...KEYS, "agent"] : KEYS).map(k => [k, o[k]])), null, 2) + "\n";
const parseOperation = (s, n = "") => { chk(typeof s === "string" && s.length <= MAX_BYTES, "too large"); return validOperation(JSON.parse(s), n); };

function createOperation({ id, action, actor, device, at: t, documents = [], items = [], attachments = [], supersedes = [], restores = [], agent = null }) {
  const o = {
    schema: SCHEMA, id, action, actor, device, at: t, state: "planned",
    documents: documents.map(d => ({ path: d.path, to: d.to || "", documentId: d.documentId || "" })),
    items: items.map(i => ({ kind: i.kind, id: i.id, choice: i.choice, step: i.step || "none", done: i.done === true, ref: i.ref || "" })),
    attachments: attachments.map(a => ({ path: a.path, to: a.to || "", choice: a.choice, done: a.done === true })),
    supersedes: [...new Set(supersedes)], restores: [...new Set(restores)], errors: [],
  };
  if (agent) o.agent = { harness: agent.harness, model: agent.model };
  return validOperation(o);
}

const withState = (o, state, errors = o.errors) => validOperation({
  ...o, state,
  errors: errors.slice(0, MAX_E).map(e => ({ target: String(e.target).slice(0, 1100), error: String(e.error).replace(CTLS, " ").slice(0, 300) })),
});

function resolveFacts(list, { docLive = () => false, docBack = null, device = "" } = {}) {
  const valid = A(list).filter(o => o && (live(o) || (o.state === "planned" && o.device === device)));
  const isBack = typeof docBack === "function" ? docBack : d => docLive(d.path);
  const recorded = new Map(), revived = new Map(), reverted = new Set(), returned = new Map(), byI = new Map(), tombstones = new Map();
  for (const o of valid) if (o.action === "restore") for (const id of o.restores) {
    o.documents.forEach(d => add(recorded, id, nfc(d.path)));
    o.items.forEach(i => add(revived, id, itemKey(i)));
  }
  for (const o of valid) if (o.action !== "restore") {
    const ds = recorded.get(o.id) || new Set(), hm = o.documents.filter(d => ds.has(nfc(d.path)) || isBack(d, o));
    if (hm.length === o.documents.length) { reverted.add(o.id); continue; }
    if (hm.length) returned.set(o.id, hm.map(d => d.path));
    const bk = revived.get(o.id);
    for (const i of o.items) if (i.choice !== "left" && i.choice !== "restore" && !bk?.has(itemKey(i))) push(byI, itemKey(i), { op: o, item: i });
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
  return { kept, archived, states, tombstones, reverted, returned, recorded, revived };
}

function undoDue(o, { actor = "", admin = false, now = Date.now(), firstSeen = 0, takeoverMs = UNDO_TAKEOVER_MS } = {}) {
  if (!o || o.action === "restore") return { due: false, firstSeen };
  if (o.actor === actor) return { due: true, firstSeen };
  if (!admin) return { due: false, firstSeen };
  const s = Number.isFinite(firstSeen) && firstSeen > 0 ? firstSeen : now;
  return { due: now - s >= takeoverMs, firstSeen: s };
}

const pendingOn = (l, d) => A(l).filter(o => o && o.state === "planned" && o.device === d);
const _ = {
  ISO, DEV, CTLS, T, O, A, nfc, low, norm, base, dir, stem, sub, err, isMd, isDir, live,
  st, pt, chk, keys, cmp, iso, byIso, safe, push, add, statK, lsG, lsS, day, cut, at, has, walk, mkdir, load,
};

module.exports = {
  SCHEMA, ACTIONS, STATES, STATE_RANK, ITEM_CHOICES, STEPS, ATTACHMENT_CHOICES, KEYS, MAX_BYTES,
  validOperation, operationText, parseOperation, createOperation, withState, resolveFacts, pendingOn, itemKey, undoDue, UNDO_TAKEOVER_MS, _,
};
