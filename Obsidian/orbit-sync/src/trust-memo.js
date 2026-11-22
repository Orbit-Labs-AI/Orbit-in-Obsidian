"use strict";

const { createHash } = require("node:crypto");

const TRUST_MEMO_FILE = "orbit-sync/trust-cache.json";
const TRUST_MEMO_SCHEMA = 1;
const TRUST_RULES_VERSION = 1;
const TRUST_MEMO_SAVE_DELAY_MS = 2000;
const TRUST_MEMO_TEXT_MAX_BYTES = 131072;
const TRUST_MEMO_TEXTS_MAX_BYTES = 1048576;
const TRUST_MEMO_ENTRIES_MAX = 4096;
const OID = /^[0-9a-f]{40}$/i;

const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isPath = value => typeof value === "string" && value.length > 0 && value.length <= 1024;

function emptyMemo() {
  return { head: "", roster: "", maintainers: null, headTops: null, who: new Map(), facts: new Map(), tracked: new Map(), manifests: null, texts: new Map(), disk: new Map() };
}

function rosterDigest(members) {
  const list = Array.isArray(members) ? members : [];
  return list.length ? createHash("sha1").update(JSON.stringify(list)).digest("hex") : "";
}

function manifestsToJson(manifests) {
  if (!isObject(manifests)) return null;
  const byPlugin = manifests.byPlugin instanceof Map ? [...manifests.byPlugin] : [];
  return { ...manifests, byPlugin };
}

function manifestsFromJson(value) {
  if (!isObject(value) || !Array.isArray(value.byPlugin)) return null;
  const byPlugin = new Map();
  for (const entry of value.byPlugin) {
    if (!Array.isArray(entry) || typeof entry[0] !== "string" || !Array.isArray(entry[1])) return null;
    byPlugin.set(entry[0], entry[1].filter(isObject));
  }
  return { ...value, byPlugin, loaded: Array.isArray(value.loaded) ? value.loaded : [], skipped: Array.isArray(value.skipped) ? value.skipped : [], error: value.error || null };
}

function boundedTexts(texts) {
  const kept = [];
  let total = 0;
  for (const [key, text] of texts) {
    if (text !== null && typeof text !== "string") continue;
    const bytes = text === null ? 0 : Buffer.byteLength(text, "utf8");
    if (bytes > TRUST_MEMO_TEXT_MAX_BYTES || total + bytes > TRUST_MEMO_TEXTS_MAX_BYTES) continue;
    total += bytes;
    kept.push([key, text]);
  }
  return kept;
}

function serializeMemo(memo, scope) {
  const take = map => [...map].slice(0, TRUST_MEMO_ENTRIES_MAX);
  return {
    schema: TRUST_MEMO_SCHEMA,
    rules: TRUST_RULES_VERSION,
    scope,
    head: memo.head,
    roster: memo.roster,
    maintainers: Array.isArray(memo.maintainers) ? memo.maintainers : null,
    headTops: Array.isArray(memo.headTops) ? memo.headTops : null,
    who: take(memo.who),
    facts: take(memo.facts),
    tracked: take(memo.tracked),
    manifests: manifestsToJson(memo.manifests),
    texts: boundedTexts(memo.texts),
    disk: take(memo.disk),
  };
}

function entriesOf(list, valid) {
  const map = new Map();
  if (!Array.isArray(list)) return map;
  for (const entry of list.slice(0, TRUST_MEMO_ENTRIES_MAX)) {
    if (Array.isArray(entry) && entry.length === 2 && isPath(entry[0]) && valid(entry[1])) map.set(entry[0], entry[1]);
  }
  return map;
}

const validWho = value => isObject(value) && typeof value.trusted === "boolean";
const validFacts = value => isObject(value) && isObject(value.head) && typeof value.head.missing === "boolean" && typeof value.head.hash === "string";
const validTracked = value => Array.isArray(value) && value.every(isPath);
const validText = value => value === null || typeof value === "string";
const validDisk = value => isObject(value) && typeof value.stamp === "string" && OID.test(value.blob || "") && /^[0-9a-f]{64}$/.test(value.sha256 || "");

function restoreMemo(value, scope) {
  if (!isObject(value) || value.schema !== TRUST_MEMO_SCHEMA || value.rules !== TRUST_RULES_VERSION || value.scope !== scope) return null;
  if (!OID.test(value.head || "")) return null;
  const strings = list => Array.isArray(list) && list.every(item => typeof item === "string") ? list : null;
  return {
    head: value.head.toLowerCase(),
    roster: typeof value.roster === "string" ? value.roster : "",
    maintainers: strings(value.maintainers),
    headTops: strings(value.headTops),
    who: entriesOf(value.who, validWho),
    facts: entriesOf(value.facts, validFacts),
    tracked: entriesOf(value.tracked, validTracked),
    manifests: manifestsFromJson(value.manifests),
    texts: entriesOf(value.texts, validText),
    disk: entriesOf(value.disk, validDisk),
  };
}

async function changedPaths(git, fromHead, toHead, prefixes) {
  if (!OID.test(fromHead || "") || !OID.test(toHead || "")) return null;
  if (fromHead.toLowerCase() === toHead.toLowerCase()) return new Set();
  let text;
  try {
    text = await git.text(["log", "--left-right", "--full-history", "-m", "--no-renames", "--name-only", "-z", "--format=%x1e%m",
      `${toHead}...${fromHead}`, "--", ...prefixes], { ok: [0] });
  } catch { return null; }
  const changed = new Set();
  for (const block of text.split("\x1e")) {
    if (!block) continue;
    if (block[0] === ">") return null;
    for (const token of block.slice(1).split("\0")) {
      const path = token.replace(/^\r?\n/, "");
      if (path) changed.add(path);
    }
  }
  return changed;
}

function evictPaths(memo, paths) {
  const lowered = new Set([...paths].map(path => String(path).toLowerCase()));
  if (!lowered.size) return false;
  let evicted = false;
  for (const map of [memo.who, memo.facts]) {
    for (const key of [...map.keys()]) if (lowered.has(key.toLowerCase())) { map.delete(key); evicted = true; }
  }
  for (const dir of [...memo.tracked.keys()]) {
    const prefix = `${dir.toLowerCase()}/`;
    if ([...lowered].some(path => path.startsWith(prefix))) { memo.tracked.delete(dir); evicted = true; }
  }
  return evicted;
}

function evictAuthority(memo) {
  memo.who.clear();
  memo.manifests = null;
  memo.maintainers = null;
}

function evictRoster(memo) {
  let evicted = false;
  for (const [key, value] of [...memo.who]) if (value?.roster === true) { memo.who.delete(key); evicted = true; }
  if (memo.manifests?.roster === true) { memo.manifests = null; evicted = true; }
  return evicted;
}

module.exports = {
  TRUST_MEMO_FILE,
  TRUST_MEMO_SCHEMA,
  TRUST_RULES_VERSION,
  TRUST_MEMO_SAVE_DELAY_MS,
  TRUST_MEMO_TEXT_MAX_BYTES,
  TRUST_MEMO_TEXTS_MAX_BYTES,
  TRUST_MEMO_ENTRIES_MAX,
  emptyMemo,
  rosterDigest,
  serializeMemo,
  restoreMemo,
  changedPaths,
  evictPaths,
  evictAuthority,
  evictRoster,
};
