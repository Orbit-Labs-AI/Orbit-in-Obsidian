"use strict";

const { isUuid } = require("../orbit-core/runtime/ids");
const { validLogin } = require("../orbit-core/runtime/login");
const { canonicalPath, placeOf, recordPath } = require("./store-layout");

const KIND = /^[a-z][a-z-]{0,31}$/;
const T = v => (typeof v === "string" ? v : "");
const O = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const A = v => (Array.isArray(v) ? v : []);
const F = Object.freeze, S = s => s.split(" ");
const MAX_E = 200;
const DAY = 864e5, UNDO_TAKEOVER_MS = DAY;
const ACTIONS = S("archive delete restore"), STATES = S("planned partial applied rolled-back");
const IC = S("keep archive delete left restore"), STEPS = S("fact flag field purge promote none"), AC = S("keep archive delete");
const KEYS = F(S("schema id action actor device at state documents items attachments supersedes restores errors"));
const AK = S("registry.update operation.resume operation.revert collect");
const AKEYS = S("schema id at device actor action target cause summary undo changes");
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const DEV = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/, ALOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const CTL = /[\x00-\x1f\x7f]/, CTLS = /[\x00-\x1f\x7f]+/g;

const live = o => o?.state === "applied" || o?.state === "partial";
const isLater = (a, b) => !b.restores.includes(a.id) && (a.restores.includes(b.id) || (Date.parse(a.at) - Date.parse(b.at) || (a.id > b.id ? 1 : -1)) > 0);
const st = (v, m) => typeof v === "string" && v.length <= m && !CTL.test(v);
const pt = v => st(v, 1024) && v.length > 0 && v[0] !== "/" && !v.split("/").includes("..");
const chk = (ok, r = "invalid", code) => { if (!ok) throw Object.assign(new Error(r), code && { code }); };
const keys = (v, ks) => chk(O(v) && Object.keys(v).sort().join() === [...ks].sort().join(), "unexpected keys");
const pick = (o, ks) => Object.fromEntries(ks.map(k => [k, o[k]]));
const isoOk = v => ISO.test(T(v)) && Number.isFinite(Date.parse(v));
const hdrOk = v => v.schema === 1 && st(v.device, 64) && DEV.test(v.device) && isoOk(v.at);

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

function operationAt(file, source) {
  const op = parseOperation(source, file.slice(file.lastIndexOf("/") + 1));
  const layout = placeOf(file)?.layout;
  chk(layout && canonicalPath(recordPath(layout, "lifecycle", op.id, op.at)) === canonicalPath(file));
  return op;
}

function restoredRecords(file, source) {
  const op = operationAt(file, source);
  if (op.action !== "restore" || !live(op)) return [];
  const { layout } = placeOf(file), paths = [];
  for (const i of op.items) {
    if (i.choice !== "restore" || !i.done || !isUuid(i.ref)) continue;
    if (i.step === "purge" && (i.kind === "comment" || i.kind === "decision")) paths.push(recordPath(layout, "purged", i.ref));
    if (i.step === "flag" && i.kind === "decision") paths.push(recordPath(layout, "flags", i.ref));
  }
  return paths;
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

module.exports = {
  AC, KEYS, STATES, live, isLater, validOperation, operationText, parseOperation, operationAt, createOperation, withState, restoredRecords,
  DAY, UNDO_TAKEOVER_MS, undoDue, pendingOn, validAction, createAction, actionLine, actionFile, KIND, T, O, A, S, st, chk, pick,
};
