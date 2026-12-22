"use strict";

const { createHash } = require("node:crypto");

const ITEM_FIELDS = ["id", "kind", "nativeKind", "assignees", "parentId"];
const VALUE_FIELDS = ["title", "description", "status", "assignee", "priority", "labels", "project", "cycle", "due", "note", "decisionId", "blockedBy", "archived", "owner", "permission", "editors"];
const SOURCE_FIELDS = ["path", "text", "checkbox", "checkStatus", "blockId", "managed", "documentTask", "structure"];
const MEMBER_META = /^<!-- orbit-task:\{[^\r\n]*\} -->(?:\r?\n)?/gm, MEMBER_LINE = /^[^\r\n]*<!-- orbit-meta -->\r?(?:\n|$)/gm;
const MEMBER_COMMENTS = /^<!-- orbit-comments:begin [0-9a-f-]{36} [0-9a-f]{64} -->\r?\n[\s\S]*?^<!-- orbit-comments:end [0-9a-f-]{36} -->(?:\r?\n)?/gm;
const TEXT_LIMIT = 240, TEXT_DIGEST = /^sha256:[0-9a-f]{64}$/;
const OBSERVATIONS = new Set(["source-observation", "initial-index"]);

const recordedText = text => (typeof text === "string" && text.length > TEXT_LIMIT && !TEXT_DIGEST.test(text) ? `sha256:${createHash("sha256").update(text).digest("hex")}` : text);
const plain = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);

const pick = (obj, keys) => { const r = {}; for (const k of keys) if (obj[k] !== undefined) r[k] = obj[k]; return r; };
const stable = v => {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (!plain(v)) return JSON.stringify(v) ?? "null";
  return `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}`;
};

function observedItem(item) {
  if (!plain(item)) return null;
  const r = pick(item, ITEM_FIELDS);
  if (plain(item.values)) r.values = pick(item.values, VALUE_FIELDS);
  if (plain(item.source)) r.source = pick(item.source, SOURCE_FIELDS);
  if (item.source?.personal === true && typeof r.source.text === "string") r.source.text = r.source.text.replace(MEMBER_META, "").replace(MEMBER_LINE, "").replace(MEMBER_COMMENTS, "");
  if (typeof r.source?.text === "string") r.source.text = recordedText(r.source.text);
  return r;
}

function changedPair(before, after) {
  const left = { id: before?.id ?? after?.id }, right = { id: after?.id ?? before?.id };
  for (const k of ITEM_FIELDS) {
    if (k === "id" || stable(before?.[k]) === stable(after?.[k])) continue;
    if (before?.[k] !== undefined) left[k] = before[k];
    if (after?.[k] !== undefined) right[k] = after[k];
  }
  for (const [part, keys] of [["values", VALUE_FIELDS], ["source", SOURCE_FIELDS]]) {
    const a = plain(before?.[part]) ? before[part] : {}, b = plain(after?.[part]) ? after[part] : {}, l = {}, r = {};
    let any = false;
    for (const k of keys) {
      if (stable(a[k]) === stable(b[k])) continue;
      any = true;
      if (a[k] !== undefined) l[k] = a[k];
      if (b[k] !== undefined) r[k] = b[k];
    }
    if (any) { left[part] = l; right[part] = r; }
  }
  return [left, right];
}

function sameChange(record, id, pair) {
  const find = l => (Array.isArray(l) ? l.find(i => plain(i) && i.id === id) : undefined);
  const b = find(record?.before), a = find(record?.after);
  return Boolean(b && a) && stable(changedPair(observedItem(b), observedItem(a))) === stable(pair);
}

function entryOf(record) {
  const items = new Set();
  for (const list of [record.before, record.after]) if (Array.isArray(list)) for (const i of list) if (plain(i) && typeof i.id === "string") items.add(i.id);
  if (Array.isArray(record.ids)) for (const id of record.ids) if (typeof id === "string") items.add(id);
  return { id: record.id, at: record.at, action: record.action, items: [...items], taskId: typeof record.taskId === "string" ? record.taskId : "" };
}

function sideOf(list) {
  if (list === undefined) return new Map();
  if (!Array.isArray(list)) return null;
  const items = new Map();
  for (const item of list) {
    if (!plain(item) || typeof item.id !== "string" || !item.id || items.has(item.id)) return null;
    items.set(item.id, item);
  }
  return items;
}

function compactRecord(record) {
  if (!plain(record) || typeof record.action !== "string") return record;
  if (/-intent$/.test(record.action) && plain(record.before)) { const { before: _, ...rest } = record; return rest; }
  if (!OBSERVATIONS.has(record.action) || (record.before === undefined && record.after === undefined)) return record;
  const before = sideOf(record.before), after = sideOf(record.after);
  if (!before || !after) return record;
  const left = [], right = [];
  let pairs = false, changed = false;
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const rawOld = before.has(id) ? before.get(id) : null, rawNext = after.has(id) ? after.get(id) : null;
    const old = rawOld ? observedItem(rawOld) : null, next = rawNext ? observedItem(rawNext) : null;
    if (old && next) {
      const [l, r] = changedPair(old, next);
      if (Object.keys(l).length === 1 && Object.keys(r).length === 1) { changed = true; continue; }
      left.push(l); right.push(r); pairs = true;
      if (!changed && (Object.keys(l).length !== Object.keys(rawOld).length || Object.keys(r).length !== Object.keys(rawNext).length)) changed = true;
    } else if (old) {
      left.push(old);
      if (!changed && old !== rawOld && Object.keys(old).length !== Object.keys(rawOld).length) changed = true;
    } else {
      right.push(next);
      if (!changed && next !== rawNext && Object.keys(next).length !== Object.keys(rawNext).length) changed = true;
    }
  }
  if (pairs && record.changes !== "fields") changed = true;
  const compact = { ...record, before: left, after: right };
  if (pairs) compact.changes = "fields";
  if (changed) return compact;
  return stable(compact) === stable(record) ? record : compact;
}

function compactedFrom(copy, original) {
  if (stable(copy) === stable(original)) return true;
  try {
    const full = compactRecord(original);
    if (stable(copy) === stable(full)) return true;
    if (!plain(copy) || !OBSERVATIONS.has(full.action) || !Array.isArray(copy.before) || !Array.isArray(copy.after) || !Array.isArray(full.before) || !Array.isArray(full.after)) return false;
    const { before: fb, after: fa, ...head } = full, { before: cb, after: ca, ...ch } = copy;
    const withinSet = (items, list) => { const known = new Set(list.map(stable)); return items.every(i => known.has(stable(i))); };
    return stable(head) === stable(ch) && withinSet(cb, fb) && withinSet(ca, fa);
  } catch { return false; }
}

module.exports = { OBSERVATIONS, changedPair, compactRecord, compactedFrom, entryOf, observedItem, plain, recordedText, sameChange, sideOf, stable };
