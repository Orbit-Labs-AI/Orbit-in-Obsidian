"use strict";

const { createHash } = require("node:crypto");
const TRUST_MEMO_FILE = "orbit-sync/trust-cache.json", TRUST_MEMO_SCHEMA = 1, TRUST_RULES_VERSION = 1;
const TRUST_MEMO_SAVE_DELAY_MS = 2000, TRUST_MEMO_TEXT_MAX_BYTES = 131072, TRUST_MEMO_TEXTS_MAX_BYTES = 1048576, TRUST_MEMO_ENTRIES_MAX = 4096;
const OID = /^[0-9a-f]{40}$/i;
const isObj = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isPath = v => typeof v === "string" && v.length > 0 && v.length <= 1024;
const emptyMemo = () => ({ head: "", roster: "", maintainers: null, headTops: null, who: new Map(), facts: new Map(), tracked: new Map(), manifests: null, texts: new Map(), disk: new Map() });
const rosterDigest = members => (Array.isArray(members) && members.length ? createHash("sha1").update(JSON.stringify(members)).digest("hex") : "");

function manifestsFromJson(v) {
  if (!isObj(v) || !Array.isArray(v.byPlugin)) return null;
  const byPlugin = new Map();
  for (const e of v.byPlugin) {
    if (!Array.isArray(e) || typeof e[0] !== "string" || !Array.isArray(e[1])) return null;
    byPlugin.set(e[0], e[1].filter(isObj));
  }
  return { ...v, byPlugin, loaded: Array.isArray(v.loaded) ? v.loaded : [], skipped: Array.isArray(v.skipped) ? v.skipped : [], error: v.error || null };
}

function boundedTexts(texts) {
  const kept = [];
  let total = 0;
  for (const [k, text] of texts) {
    if (text !== null && typeof text !== "string") continue;
    const bytes = text === null ? 0 : Buffer.byteLength(text, "utf8");
    if (bytes > TRUST_MEMO_TEXT_MAX_BYTES || total + bytes > TRUST_MEMO_TEXTS_MAX_BYTES) continue;
    total += bytes; kept.push([k, text]);
  }
  return kept;
}

function serializeMemo(memo, scope) {
  const take = m => [...m].slice(0, TRUST_MEMO_ENTRIES_MAX);
  return {
    schema: TRUST_MEMO_SCHEMA, rules: TRUST_RULES_VERSION, scope, head: memo.head, roster: memo.roster,
    maintainers: Array.isArray(memo.maintainers) ? memo.maintainers : null, headTops: Array.isArray(memo.headTops) ? memo.headTops : null,
    who: take(memo.who), facts: take(memo.facts), tracked: take(memo.tracked),
    manifests: isObj(memo.manifests) ? { ...memo.manifests, byPlugin: memo.manifests.byPlugin instanceof Map ? [...memo.manifests.byPlugin] : [] } : null,
    texts: boundedTexts(memo.texts), disk: take(memo.disk),
  };
}

function entriesOf(list, valid) {
  const map = new Map();
  if (Array.isArray(list)) for (const e of list.slice(0, TRUST_MEMO_ENTRIES_MAX)) if (Array.isArray(e) && e.length === 2 && isPath(e[0]) && valid(e[1])) map.set(e[0], e[1]);
  return map;
}

function restoreMemo(v, scope) {
  if (!isObj(v) || v.schema !== TRUST_MEMO_SCHEMA || v.rules !== TRUST_RULES_VERSION || v.scope !== scope || !OID.test(v.head || "")) return null;
  const strs = l => (Array.isArray(l) && l.every(x => typeof x === "string") ? l : null);
  return {
    head: v.head.toLowerCase(), roster: typeof v.roster === "string" ? v.roster : "",
    maintainers: strs(v.maintainers), headTops: strs(v.headTops),
    who: entriesOf(v.who, x => isObj(x) && typeof x.trusted === "boolean"),
    facts: entriesOf(v.facts, x => isObj(x) && isObj(x.head) && typeof x.head.missing === "boolean" && typeof x.head.hash === "string"),
    tracked: entriesOf(v.tracked, x => Array.isArray(x) && x.every(isPath)),
    manifests: manifestsFromJson(v.manifests),
    texts: entriesOf(v.texts, x => x === null || typeof x === "string"),
    disk: entriesOf(v.disk, x => isObj(x) && typeof x.stamp === "string" && OID.test(x.blob || "") && /^[0-9a-f]{64}$/.test(x.sha256 || "")),
  };
}

async function changedPaths(git, fromHead, toHead, prefixes) {
  if (!OID.test(fromHead || "") || !OID.test(toHead || "")) return null;
  if (fromHead.toLowerCase() === toHead.toLowerCase()) return new Set();
  let text;
  try { text = await git.text(["log", "--left-right", "--full-history", "-m", "--no-renames", "--name-only", "-z", "--format=%x1e%m", `${toHead}...${fromHead}`, "--", ...prefixes], { ok: [0] }); }
  catch { return null; }
  const changed = new Set();
  for (const block of text.split("\x1e")) {
    if (!block) continue;
    if (block[0] === ">") return null;
    for (const tok of block.slice(1).split("\0")) { const p = tok.replace(/^\r?\n/, ""); if (p) changed.add(p); }
  }
  return changed;
}

function evictPaths(memo, paths) {
  const lowered = new Set([...paths].map(p => String(p).toLowerCase()));
  if (!lowered.size) return false;
  let evicted = false;
  for (const map of [memo.who, memo.facts]) for (const k of [...map.keys()]) if (lowered.has(k.toLowerCase())) { map.delete(k); evicted = true; }
  for (const dir of [...memo.tracked.keys()]) { const pre = `${dir.toLowerCase()}/`; if ([...lowered].some(p => p.startsWith(pre))) { memo.tracked.delete(dir); evicted = true; } }
  return evicted;
}

const evictAuthority = memo => { memo.who.clear(); memo.manifests = null; memo.maintainers = null; };
function evictRoster(memo) {
  let evicted = false;
  for (const [k, v] of [...memo.who]) if (v?.roster === true) { memo.who.delete(k); evicted = true; }
  if (memo.manifests?.roster === true) { memo.manifests = null; evicted = true; }
  return evicted;
}

module.exports = { TRUST_MEMO_FILE, TRUST_MEMO_SCHEMA, TRUST_RULES_VERSION, TRUST_MEMO_SAVE_DELAY_MS, TRUST_MEMO_TEXT_MAX_BYTES, TRUST_MEMO_TEXTS_MAX_BYTES, TRUST_MEMO_ENTRIES_MAX, emptyMemo, rosterDigest, serializeMemo, restoreMemo, changedPaths, evictPaths, evictAuthority, evictRoster };
