"use strict";

const SET_BACK = new Set(["done", "in-review"]), ENDED = new Set(["done", "in-review", "canceled"]);
const OBSERVED = new Set(["source-observation", "initial-index"]);
const SINCE_EDIT = new Set(["decision-edited", "decision-close"]);
const FIELDS = ["status", "assignees", "due"];
const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const has = (object, key) => plain(object) && Object.prototype.hasOwnProperty.call(object, key);
const timeOf = value => { const time = typeof value === "string" ? Date.parse(value) : NaN; return Number.isFinite(time) ? time : NaN; };
const latest = (...times) => times.reduce((best, time) => (Number.isFinite(time) && !(time <= best) ? time : best), NaN);
const people = value => (Array.isArray(value) ? value.filter(item => typeof item === "string" && item) : []);
const ordered = list => (Array.isArray(list) ? list : []).filter(plain)
  .sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")) || String(a.id || "").localeCompare(String(b.id || "")));
const itemIn = (list, id) => (Array.isArray(list) ? list.find(item => plain(item) && item.id === id) : undefined);

function decisionStart(record) {
  let status = null, closesAt = "", start = NaN;
  for (const event of ordered(record?.history)) {
    const patch = plain(event.patch) ? event.patch : {}, at = timeOf(event.at), first = status === null;
    const next = has(patch, "status") ? patch.status : first ? "open" : status;
    const deadline = has(patch, "closesAt") ? patch.closesAt : closesAt;
    const resumed = status === "open" && has(patch, "closesAt") && timeOf(closesAt) <= at && timeOf(deadline) > at;
    if (!first && Number.isFinite(at) && next === "open" && (status !== "open" || resumed)) start = at;
    status = next;
    closesAt = typeof deadline === "string" ? deadline : "";
  }
  return start;
}

function patchStep(patch, at) {
  const step = { at };
  if (has(patch, "status")) step.status = patch.status;
  if (has(patch, "assignees")) step.assignees = people(patch.assignees);
  else if (has(patch, "assignee")) step.assignees = people([patch.assignee]);
  if (has(patch, "due")) step.due = typeof patch.due === "string" ? patch.due : "";
  return step;
}

function itemState(item, full) {
  const state = {}, values = plain(item?.values) ? item.values : {};
  if (has(values, "status")) state.status = values.status;
  if (has(item, "assignees")) state.assignees = people(item.assignees);
  else if (has(values, "assignee")) state.assignees = people([values.assignee]);
  else if (full) state.assignees = [];
  if (has(values, "due")) state.due = typeof values.due === "string" ? values.due : "";
  else if (full) state.due = "";
  return state;
}

function journalSteps(record) {
  return ordered(record?.history).map(event => patchStep(plain(event.patch) ? event.patch : {}, timeOf(event.at)));
}

function historySteps(records, id) {
  const list = ordered(records), steps = [];
  const completed = new Set(list.filter(record => /-completed$/.test(record.action || "") && typeof record.intent === "string").map(record => record.intent));
  for (const record of list) {
    const at = timeOf(record.at);
    if (OBSERVED.has(record.action)) {
      const after = itemIn(record.after, id);
      if (!after) continue;
      const before = itemIn(record.before, id), full = record.changes !== "fields", next = itemState(after, full);
      if (before) {
        const prior = itemState(before, full);
        if (!full) for (const key of ["assignees", "due"]) if (prior[key] !== undefined && next[key] === undefined) next[key] = key === "due" ? "" : [];
        steps.push({ ...prior, at, prior: true });
      }
      steps.push({ ...next, at });
    } else if (/-intent$/.test(record.action || "") && record.taskId === id && completed.has(record.id)) {
      const patch = plain(record.patch) ? record.patch : plain(record.after) ? record.after : null;
      if (patch) steps.push(patchStep(patch, at));
    }
  }
  return steps;
}

function taskStarts(steps, actor) {
  const state = {};
  let reopened = NaN, assigned = NaN, moved = NaN;
  for (const step of steps) {
    for (const key of FIELDS) {
      if (step[key] === undefined) continue;
      const value = step[key], known = state[key] !== undefined;
      if (step.prior) { if (!known) state[key] = value; continue; }
      if (known && Number.isFinite(step.at)) {
        if (key === "status" && SET_BACK.has(state.status) && !ENDED.has(value)) reopened = step.at;
        if (key === "assignees" && !state.assignees.includes(actor) && value.includes(actor)) assigned = step.at;
        if (key === "due" && value !== state.due) moved = step.at;
      }
      state[key] = value;
    }
  }
  return { reopened, assigned, moved };
}

function taskStartsOf(record, actor, records) {
  return taskStarts(Array.isArray(record?.history) && record.history.length ? journalSteps(record) : historySteps(records, record?.id), actor);
}

function taskSince(starts, category) {
  if (!starts) return NaN;
  return category === "deadline" ? latest(starts.reopened, starts.assigned, starts.moved) : latest(starts.reopened, starts.assigned);
}

function decisionSince(start, category, editedAt) {
  return SINCE_EDIT.has(category) ? latest(start, timeOf(editedAt)) : start;
}

const sinceField = time => (Number.isFinite(time) ? { since: new Date(time).toISOString() } : {});

module.exports = { decisionStart, journalSteps, historySteps, taskStarts, taskStartsOf, taskSince, decisionSince, sinceField };
