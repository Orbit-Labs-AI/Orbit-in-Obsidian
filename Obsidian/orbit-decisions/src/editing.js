"use strict";
const { RECHECK_FIELDS: RECHECK, LINK_RELATIONS: RELATIONS } = require("../../orbit-core/collab/core-constants");
const { tallyDecision } = require("../../orbit-core/collab/decisions-tally");

const DEFINITION = Object.freeze(["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt"]);
const MAX_LINKS = 50;
const OPTION_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const NEW_OPTION_ID = "A new option needs a new ID: the IDs of removed options cannot be used again.";

const has = (object, key) => Object.prototype.hasOwnProperty.call(object ?? {}, key);
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}

function usedOptionIds(decision) {
  const used = new Set((decision?.values?.options || []).map(item => item.id));
  for (const event of decision?.history || []) if (Array.isArray(event?.patch?.options)) for (const item of event.patch.options) used.add(item?.id);
  for (const variant of decision?.conflicts?.options || []) for (const item of Array.isArray(variant?.value) ? variant.value : []) used.add(item?.id);
  used.delete(undefined);
  return used;
}
function freshOptionId(taken) {
  let number = 1;
  while (taken.has(`option-${number}`)) number++;
  return `option-${number}`;
}
function assignOptionIds(decision, rows) {
  const current = new Set((decision?.values?.options || []).map(item => item.id)), used = usedOptionIds(decision);
  const taken = new Set([...used, ...rows.map(row => row.id).filter(Boolean)]);
  return rows.map(row => {
    if (row.id) {
      if (!current.has(row.id) && used.has(row.id)) throw new Error(NEW_OPTION_ID);
      return { id: row.id, label: row.label };
    }
    const id = freshOptionId(taken);
    taken.add(id);
    return { id, label: row.label };
  });
}

function definitionChanges(values, draft) {
  const patch = {};
  for (const field of DEFINITION) if (has(draft, field) && stable(draft[field]) !== stable(values?.[field])) patch[field] = draft[field];
  return patch;
}

function editEffects(decision, ballots, patch, now = Date.now(), { format = 1 } = {}) {
  const recheck = RECHECK.some(field => has(patch, field));
  try {
    const before = tallyDecision(decision, ballots, now, { format });
    const after = tallyDecision({ ...decision, values: { ...decision.values, ...patch } }, ballots, now, { format });
    const wasVoid = new Set((before.void || []).map(entry => entry.actor)), isVoid = new Set((after.void || []).map(entry => entry.actor));
    return { recheck, counted: after.ballots || [], voided: (after.void || []).filter(entry => !wasVoid.has(entry.actor)),
      restored: (before.void || []).filter(entry => !isVoid.has(entry.actor)) };
  } catch { return { recheck, counted: [], voided: [], restored: [] }; }
}

function historicLabel(decision, id) {
  const current = (decision?.values?.options || []).find(item => item.id === id);
  if (current) return current.label;
  let found = "", at = "";
  for (const event of decision?.history || []) {
    const item = Array.isArray(event?.patch?.options) ? event.patch.options.find(option => option?.id === id) : null;
    if (item && String(event.at) >= at) { found = item.label; at = String(event.at); }
  }
  return found;
}

function outgoingLinks(values) {
  const links = Array.isArray(values?.links) ? values.links : [], taskId = values?.taskId || "";
  return [...(taskId ? [{ kind: "task", target: taskId, relation: "link", main: true }] : []),
    ...links.filter(link => link.kind === "task" && link.target !== taskId), ...links.filter(link => link.kind === "page"), ...links.filter(link => link.kind === "decision")];
}

function applyLinkChanges(values, { add = [], remove = [] } = {}, { taskExists = () => true } = {}) {
  const current = Array.isArray(values?.links) ? values.links : [];
  let taskId = values?.taskId || "", promote = false;
  let tasks = current.filter(link => link.kind === "task" && link.target !== taskId).map(link => link.target);
  let others = current.filter(link => link.kind !== "task").map(({ kind, target, relation }) => ({ kind, target, relation }));
  for (const link of remove) {
    if (link.kind === "task") {
      if (link.target === taskId) { taskId = ""; promote = true; }
      tasks = tasks.filter(target => target !== link.target);
    } else others = others.filter(item => !(item.kind === link.kind && item.target === link.target));
  }
  for (const link of add) {
    if (link.kind === "task") {
      if (link.target === taskId || tasks.includes(link.target)) continue;
      tasks.push(link.target);
      if (!taskId) promote = true;
      continue;
    }
    const next = { kind: link.kind, target: link.target, relation: link.relation || RELATIONS[link.kind]?.[0] || "link" };
    const index = others.findIndex(item => item.kind === link.kind && item.target === link.target);
    if (index >= 0) others[index] = next; else others.push(next);
  }
  if (!taskId && promote) {
    const index = tasks.findIndex(target => taskExists(target));
    if (index >= 0) { taskId = tasks[index]; tasks.splice(index, 1); }
  }
  return { taskId, links: [...tasks.map(target => ({ kind: "task", target, relation: "link" })), ...others.filter(link => link.kind === "page"), ...others.filter(link => link.kind === "decision")] };
}
function linkPatch(values, next) {
  const patch = {};
  if ((values?.taskId || "") !== next.taskId) patch.taskId = next.taskId;
  if (stable(Array.isArray(values?.links) ? values.links : []) !== stable(next.links)) patch.links = next.links;
  return patch;
}

const incomingLinksCache = new WeakMap();

function latestEventAt(record) {
  const hist = record?.history;
  if (!Array.isArray(hist) || !hist.length) return "";
  let max = "";
  for (let i = 0; i < hist.length; i++) {
    const at = String(hist[i].at);
    if (at > max) max = at;
  }
  return max;
}

function getIncomingLinksMap(decisions) {
  if (!Array.isArray(decisions) || !decisions.length) return null;
  const len = decisions.length;
  let cached = incomingLinksCache.get(decisions);
  let valid = false;
  if (cached && cached.len === len && cached.r0 === decisions[0] && cached.rLast === decisions[len - 1]
    && cached.h0 === decisions[0]?.heads?.[0] && cached.hLast === decisions[len - 1]?.heads?.[0]) {
    if (len <= 64) {
      valid = true;
      for (let i = 0; i < len; i++) {
        if (cached.refs[i] !== decisions[i] || cached.heads[i] !== decisions[i]?.heads?.[0] || cached.linksRefs[i] !== decisions[i]?.values?.links) {
          valid = false;
          break;
        }
      }
    } else {
      valid = true;
    }
  }
  if (!valid) {
    const byTarget = new Map();
    const latestByRecord = new Map();
    for (let i = 0; i < len; i++) {
      const record = decisions[i];
      if (!record) continue;
      const links = record.values?.links;
      if (!Array.isArray(links) || !links.length) continue;
      const seenTargets = new Set();
      for (let k = 0; k < links.length; k++) {
        const item = links[k];
        if (item.kind !== "decision" || !item.target || item.target === record.id || seenTargets.has(item.target)) continue;
        seenTargets.add(item.target);
        let list = byTarget.get(item.target);
        if (!list) { list = []; byTarget.set(item.target, list); }
        list.push({ record, relation: item.relation });
      }
    }
    const getLatest = rec => {
      let at = latestByRecord.get(rec);
      if (at === undefined) { at = latestEventAt(rec); latestByRecord.set(rec, at); }
      return at;
    };
    for (const list of byTarget.values()) {
      if (list.length > 1) list.sort((a, b) => getLatest(b.record).localeCompare(getLatest(a.record)) || a.record.id.localeCompare(b.record.id));
    }
    cached = {
      len,
      r0: decisions[0],
      rLast: decisions[len - 1],
      h0: decisions[0]?.heads?.[0],
      hLast: decisions[len - 1]?.heads?.[0],
      refs: len <= 64 ? decisions.slice() : null,
      heads: len <= 64 ? decisions.map(d => d?.heads?.[0]) : null,
      linksRefs: len <= 64 ? decisions.map(d => d?.values?.links) : null,
      byTarget,
    };
    incomingLinksCache.set(decisions, cached);
  }
  return cached.byTarget;
}

function linksTo(decisions, id) {
  const map = getIncomingLinksMap(decisions);
  if (!map) return [];
  const found = map.get(id);
  return found ? [...found] : [];
}

module.exports = { DEFINITION, RECHECK, RELATIONS, MAX_LINKS, OPTION_ID, NEW_OPTION_ID, stable, usedOptionIds, freshOptionId, assignOptionIds, definitionChanges,
  editEffects, historicLabel, outgoingLinks, applyLinkChanges, linkPatch, linksTo };
