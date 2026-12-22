"use strict";

const SET_BACK = new Set(["done", "in-review"]), ENDED = new Set(["done", "in-review", "canceled"]);
const OBSERVED = new Set(["source-observation", "initial-index"]), SINCE_EDIT = new Set(["decision-edited", "decision-close"]);
const FIELDS = ["status", "assignees", "due"];
const plain = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const has = (o, k) => plain(o) && Object.prototype.hasOwnProperty.call(o, k);
const timeOf = v => { const t = typeof v === "string" ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : NaN; };
const latest = (...ts) => ts.reduce((best, t) => (Number.isFinite(t) && !(t <= best) ? t : best), NaN);
const people = v => (Array.isArray(v) ? v.filter(x => typeof x === "string" && x) : []);
let _docAst = null;
const cmpTime = (a, b) => (_docAst ||= require("../orbit-core/markdown/doc-ast")).compareIsoTime(a, b);
const ordered = list => (Array.isArray(list) ? list : []).filter(plain)
  .sort((a, b) => cmpTime(a.at, b.at) || String(a.id || "").localeCompare(String(b.id || "")));
const itemIn = (list, id) => (Array.isArray(list) ? list.find(i => plain(i) && i.id === id) : undefined);

const EMPTY_STARTS = Object.freeze({ reopened: NaN, assigned: NaN, moved: NaN });
const decStartCache = new WeakMap(), journalStepCache = new WeakMap();

function journalEvents(history) {
  const { causalOrder, byId } = require("../orbit-core/collab/core-constants");
  const events = history.filter(plain).map((ev, i) => ({
    id: ev.id ?? i, parents: Array.isArray(ev.parents) ? ev.parents : [],
    at: timeOf(ev.at), patch: plain(ev.patch) ? ev.patch : {},
  }));
  const times = new Map();
  for (const ev of causalOrder(events)) {
    for (const parent of ev.parents) {
      const at = times.get(parent);
      if (ev.at <= at) ev.at = at + 1;
    }
    times.set(ev.id, ev.at);
  }
  return events.sort((a, b) => a.at - b.at || byId(a, b));
}

function decisionStart(record) {
  const hist = record?.history;
  if (!Array.isArray(hist) || hist.length < 2) return NaN;
  const last = hist[hist.length - 1], cached = decStartCache.get(hist);
  if (cached && cached.len === hist.length && cached.lastId === last?.id && cached.lastAt === last?.at) return cached.start;
  let status = null, closesAt = "", start = NaN;
  for (const { patch: p, at } of journalEvents(hist)) {
    const first = status === null;
    const next = has(p, "status") ? p.status : first ? "open" : status;
    const dl = has(p, "closesAt") ? p.closesAt : closesAt;
    const resumed = status === "open" && has(p, "closesAt") && timeOf(closesAt) <= at && timeOf(dl) > at;
    if (!first && Number.isFinite(at) && next === "open" && (status !== "open" || resumed)) start = at;
    status = next;
    closesAt = typeof dl === "string" ? dl : "";
  }
  decStartCache.set(hist, { len: hist.length, lastId: last?.id, lastAt: last?.at, start });
  return start;
}

function patchStep(p, at) {
  const s = { at };
  if (has(p, "status")) s.status = p.status;
  if (has(p, "assignees")) s.assignees = people(p.assignees);
  else if (has(p, "assignee")) s.assignees = people([p.assignee]);
  if (has(p, "due")) s.due = typeof p.due === "string" ? p.due : "";
  return s;
}

function itemState(item, full) {
  const s = {}, v = plain(item?.values) ? item.values : {};
  if (has(v, "status")) s.status = v.status;
  if (has(item, "assignees")) s.assignees = people(item.assignees);
  else if (has(v, "assignee")) s.assignees = people([v.assignee]);
  else if (full) s.assignees = [];
  if (has(v, "due")) s.due = typeof v.due === "string" ? v.due : "";
  else if (full) s.due = "";
  return s;
}

function journalSteps(rec) {
  const hist = rec?.history;
  if (!Array.isArray(hist) || !hist.length) return [];
  const last = hist[hist.length - 1], cached = journalStepCache.get(hist);
  if (cached && cached.len === hist.length && cached.lastId === last?.id && cached.lastAt === last?.at) return cached.steps;
  const steps = journalEvents(hist).map(e => patchStep(e.patch, e.at));
  journalStepCache.set(hist, { len: hist.length, lastId: last?.id, lastAt: last?.at, steps });
  return steps;
}

function historySteps(records, id) {
  const list = ordered(records), steps = [];
  const completed = new Set(list.filter(r => /-completed$/.test(r.action || "") && typeof r.intent === "string").map(r => r.intent));
  for (const r of list) {
    const at = timeOf(r.at);
    if (OBSERVED.has(r.action)) {
      const after = itemIn(r.after, id);
      if (!after) continue;
      const before = itemIn(r.before, id), full = r.changes !== "fields", next = itemState(after, full);
      if (before) {
        const prior = itemState(before, full);
        if (!full) for (const k of ["assignees", "due"]) if (prior[k] !== undefined && next[k] === undefined) next[k] = k === "due" ? "" : [];
        steps.push({ ...prior, at, prior: true });
      }
      steps.push({ ...next, at });
    } else if (/-intent$/.test(r.action || "") && r.taskId === id && completed.has(r.id)) {
      const p = plain(r.patch) ? r.patch : plain(r.after) ? r.after : null;
      if (p) steps.push(patchStep(p, at));
    }
  }
  return steps;
}

function taskStarts(steps, actor) {
  const st = {};
  let reopened = NaN, assigned = NaN, moved = NaN;
  for (const step of steps) {
    for (const k of FIELDS) {
      if (step[k] === undefined) continue;
      const val = step[k], known = st[k] !== undefined;
      if (step.prior) { if (!known) st[k] = val; continue; }
      if (known && Number.isFinite(step.at)) {
        if (k === "status" && SET_BACK.has(st.status) && !ENDED.has(val)) reopened = step.at;
        if (k === "assignees" && !st.assignees.includes(actor) && val.includes(actor)) assigned = step.at;
        if (k === "due" && val !== st.due) moved = step.at;
      }
      st[k] = val;
    }
  }
  return { reopened, assigned, moved };
}

function taskStartsOf(rec, actor, records) {
  const hist = rec?.history;
  if (Array.isArray(hist) && hist.length) {
    if (hist.length < 2) return EMPTY_STARTS;
    return taskStarts(journalSteps(rec), actor);
  }
  if (!Array.isArray(records) || !records.length) return EMPTY_STARTS;
  return taskStarts(historySteps(records, rec?.id), actor);
}
const taskSince = (starts, cat) => (!starts ? NaN : cat === "deadline" ? latest(starts.reopened, starts.assigned, starts.moved) : latest(starts.reopened, starts.assigned));
const decisionSince = (start, cat, editedAt) => (SINCE_EDIT.has(cat) ? latest(start, timeOf(editedAt)) : start);
const sinceField = time => (Number.isFinite(time) ? { since: new Date(time).toISOString() } : {});

module.exports = { decisionStart, journalSteps, historySteps, taskStarts, taskStartsOf, taskSince, decisionSince, sinceField };
