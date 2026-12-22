"use strict";

const listings = new WeakMap();
const journalRevision = api => { try { return typeof api?.journalRevision === "function" ? api.journalRevision() : null; } catch { return null; } };

function cachedListing(api, kind) {
  const rev = journalRevision(api), cache = api && typeof api === "object" ? listings.get(api) : null;
  if (rev !== null && cache?.[kind]?.revision === rev) return cache[kind];
  let records = [];
  try { records = api?.list?.(kind) || []; } catch {}
  const entry = { revision: rev, records, byDecision: null };
  if (rev !== null) listings.set(api, { ...cache, [kind]: entry });
  return entry;
}

const journalListing = (api, kind) => cachedListing(api, kind).records;

function recordsByDecision(api, kind) {
  const entry = cachedListing(api, kind);
  if (entry.byDecision) return entry.byDecision;
  const map = new Map();
  for (const r of entry.records) {
    for (const id of new Set([r?.values?.decisionId, kind === "ballot" ? String(r?.id || "").split("--")[0] : ""].filter(Boolean))) {
      if (!map.has(id)) map.set(id, []);
      map.get(id).push(r);
    }
  }
  return (entry.byDecision = map);
}

const decisionRecords = (api, kind, id) => recordsByDecision(api, kind).get(id) || [];

module.exports = { journalRevision, journalListing, decisionRecords };
