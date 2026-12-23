"use strict";
const { digest } = require("../markdown/markdown");

const MAX_PARTS = 300;
const rowId = (actor, ...parts) => digest(JSON.stringify([actor, ...parts]));
const partsOf = row => row.parts || [row.id];
const combined = (prior, next) => ({
  ...next, id: prior.id, parts: [...new Set([...partsOf(prior), ...partsOf(next)])],
  ...(prior.editHeads || next.editHeads ? { editHeads: { ...prior.editHeads, ...next.editHeads } } : {}),
});
const whenNamed = row => (Number.isFinite(row?.at) ? { since: row.at, commit: row.head || "" } : null);
const headKey = (id, head = "") => `r:head:${id}:${head}`;
function legacyHeads(store, id) {
  const heads = store?.get(`r:heads:${id}`);
  return Array.isArray(heads) ? heads.filter(h => typeof h === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(h)).slice(-MAX_PARTS) : [];
}
function headMark(store, id, head) {
  const mark = store?.get(headKey(id, head));
  if (mark === 1 || mark === 0) return mark;
  if (legacyHeads(store, id).includes(head)) return 1;
}
function hasHeadMarks(store, id) {
  return legacyHeads(store, id).length > 0 || store.entries?.(headKey(id))?.size > 0;
}
function markHeads(store, values, row, read) {
  const entries = row.mentionChange && row.head ? [[row.mentionChange, row.head]] : Object.entries(row.editHeads || {});
  for (const [id, head] of entries) {
    const key = headKey(id, head), mark = read ? 1 : 0;
    if (store.get(key) !== mark) values[key] = mark;
  }
}

module.exports = { MAX_PARTS, rowId, partsOf, whenNamed, combined, headMark, hasHeadMarks, markHeads };
