"use strict";

const { cardSummary, cardKey, parseCardUrl } = require("../github");
const { slimItem } = require("./entities");

const LEGACY_CACHE_FILE = "cache.json";
const LEGACY_IMPORT_STORAGE_KEY = "orbit-projects-legacy-cache-imported";
const LEGACY_CACHE_MAX_BYTES = 16 * 1024 * 1024;
const LIST_PAGE_KEY = /^(?:full |part )?https?:\/\/[^/\s]+(?:\/api\/v3)?\/repos\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})\/(pulls|issues)\?([^\s]*)$/;

function listPageOf(key) {
  const match = LIST_PAGE_KEY.exec(key);
  if (!match) return null;
  const params = new URLSearchParams(match[4]);
  if ((params.get("page") || "1") !== "1" || params.has("head") || params.has("since")) return null;
  const state = params.get("state") || "open";
  if (!["open", "closed", "all"].includes(state)) return null;
  return { repo: `${match[1]}/${match[2]}`, kind: match[3], state };
}

function legacyCacheModel(text) {
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { return null; }
  const entries = parsed?.entries;
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) return null;
  const cards = new Map(), lists = [];
  const addCard = card => {
    if (!card) return;
    const key = cardKey(card), old = cards.get(key);
    if (!old || String(card.updated || "") >= String(old.updated || "")) cards.set(key, card);
  };
  for (const [key, entry] of Object.entries(entries)) {
    if (!entry || typeof entry !== "object") continue;
    const page = listPageOf(key);
    if (page && Array.isArray(entry.body)) {
      const entities = entry.body.map(item => slimItem(item, page.repo)).filter(Boolean);
      const ids = entities.filter(entity => page.kind === "pulls" || entity.kind === "issue").map(entity => entity.number);
      lists.push({ ...page, entities, ids, at: Number(entry.at) || 0 });
      for (const item of entry.body) addCard(cardSummary(item, parseCardUrl(item?.html_url)));
      continue;
    }
    if (Array.isArray(entry.body)) continue;
    addCard(cardSummary(entry.body));
  }
  return { cards, lists };
}

async function readLegacyCache(app, pluginDir) {
  const adapter = app?.vault?.adapter;
  const path = `${pluginDir}/${LEGACY_CACHE_FILE}`;
  if (!adapter || typeof adapter.read !== "function") return null;
  try {
    if (typeof adapter.exists === "function" && !(await adapter.exists(path))) return null;
    if (typeof adapter.stat === "function") {
      const stat = await adapter.stat(path);
      if (stat && Number(stat.size) > LEGACY_CACHE_MAX_BYTES) return null;
    }
    const text = await adapter.read(path);
    if (typeof text !== "string" || text.length > LEGACY_CACHE_MAX_BYTES) return null;
    return legacyCacheModel(text);
  } catch { return null; }
}

module.exports = { LEGACY_CACHE_FILE, LEGACY_IMPORT_STORAGE_KEY, LEGACY_CACHE_MAX_BYTES, legacyCacheModel, readLegacyCache };
