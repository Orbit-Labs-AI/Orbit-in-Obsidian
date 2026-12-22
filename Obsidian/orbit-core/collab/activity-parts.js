"use strict";
const { digest } = require("../markdown/markdown");

const MAX_PARTS = 300;
const rowId = (actor, ...parts) => digest(JSON.stringify([actor, ...parts]));
const partsOf = row => row.parts || [row.id];
const combined = (prior, next) => ({
  ...next, id: prior.id, parts: [...new Set([...partsOf(prior), ...partsOf(next)])],
  ...(prior.editHeads || next.editHeads ? { editHeads: { ...prior.editHeads, ...next.editHeads } } : {}),
});
const headKey = id => `r:heads:${id}`;
function readHeads(store, id) {
  const heads = store?.get(headKey(id));
  return Array.isArray(heads) ? heads.filter(h => typeof h === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(h)).slice(-MAX_PARTS) : [];
}
function markHeads(store, values, row, read) {
  const entries = row.mentionChange && row.head ? [[row.mentionChange, row.head]] : Object.entries(row.editHeads || {});
  for (const [id, head] of entries) {
    const key = headKey(id), heads = values[key] || readHeads(store, id);
    if (read !== heads.includes(head)) values[key] = read ? [...heads, head].slice(-MAX_PARTS) : heads.filter(h => h !== head);
  }
}

module.exports = { MAX_PARTS, rowId, partsOf, combined, readHeads, markHeads };
