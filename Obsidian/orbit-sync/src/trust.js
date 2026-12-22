"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const nodePath = require("node:path");
const { loginOf, NOREPLY, OID_RE, isObj, readHeadOidSync, revParseHead, isAncestor, catCheck, catBatch, blobOid: gitBlobOid } = require("./git");
const { AGENT_FOLDERS, TEAM_CONFIG, teamConfigPath } = require("../../orbit-collab-core/vault-paths");
const { readRules } = require("../../orbit-core/storage/rule-file");

const FMT = "--format=%H%x00%P%x00%ae%x00%an";
const BATCH_FMT = "--format=%x1e%H%x1f%P%x1f%ae%x1f%an";
const MANIFEST_FILES = Object.freeze(["collaboration-plugins.json", "team-plugins.json"]);
const DEFAULT_MANIFESTS = Object.freeze(MANIFEST_FILES.map(name => teamConfigPath([], name)));
const DEFAULT_SIGNERS = Object.freeze([teamConfigPath([], "allowed_signers")]);
const BUILD_EXT = /\.(?:[cm]?js|css)$/i, BUILD_NAMES = new Set(["main.js", "manifest.json", "styles.css"]);
const SYNC_LIST_MAX_BYTES = 1048576, SYNC_LISTS_MAX_BYTES = 64 * 1048576;
const SIG_LRU = new Map(), HEAD_LRU = new Map(), MISSING = "missing";
const GOOD_SIG = /^Good "git" signature for (.+) with \S+ key \S+$/, FP_RE = /^SHA256:[A-Za-z0-9+/]{43}$/;
const SSH_SIGNATURE = "\ngpgsig -----BEGIN SSH SIGNATURE-----", SIGNATURE_BATCH = 20;
const FAILED_BEFORE_VERDICT = /^(?:(?!Good "git" signature|Could not verify signature)[^\n]*\n)*?(?:fatal|error):/;
const KEY_RE = /(?:^|\s)((?:sk-)?(?:ssh-[a-z0-9]+|ecdsa-sha2-[a-z0-9]+)(?:@openssh\.com)?)\s+(AAAA[A-Za-z0-9+/]+={0,3})(?=\s|$)/;
const TRUST_MEMO_FILE = "orbit-sync/trust-cache.json", TRUST_MEMO_SCHEMA = 1, TRUST_RULES_VERSION = 2;
const VERSIONS_MAX = 40, SLOW_READ_MS = 1000, REREAD_FACTOR = 4, REREAD_MAX_MS = 15 * 60000, MANIFEST_UNREAD = "manifest-read-failed";
const TRUST_MEMO_SAVE_DELAY_MS = 2000, TRUST_MEMO_TEXT_MAX_BYTES = 131072, TRUST_MEMO_TEXTS_MAX_BYTES = 1048576, TRUST_MEMO_ENTRIES_MAX = 4096;

const UNVERIFIABLE_REASONS = new Set(["no-git", "unreadable", "unnamed", MANIFEST_UNREAD, "manifest-invalid"]), OFF_LIST = new Set(["manifest-mismatch", "unlisted-asset"]);

const sha256 = b => crypto.createHash("sha256").update(b).digest("hex");
const low = s => String(s || "").trim().toLowerCase();
const oidOfTag = id => (id?.startsWith("blob:") ? id.slice(5).toLowerCase() : "");
const uniqOids = oids => [...new Set(oids.filter(x => OID_RE.test(x)).map(x => x.toLowerCase()))];
const lruGet = (m, k) => { if (!m.has(k)) return undefined; const v = m.get(k); m.delete(k); m.set(k, v); return v; };
const lruSet = (m, k, v, max) => { m.delete(k); m.set(k, v); while (m.size > max) m.delete(m.keys().next().value); };
const clearTrustCaches = () => { SIG_LRU.clear(); HEAD_LRU.clear(); };
function readOnce(map, key, read) {
  const known = map.get(key), since = known?.failedAt ? Date.now() - known.failedAt : -1;
  if (known && !(known.failedAt && (since < 0 || since >= known.waitMs))) return known.promise;
  const startedAt = Date.now(), entry = { promise: null, failedAt: 0, waitMs: 0 };
  entry.promise = read();
  entry.promise.catch(() => {
    entry.failedAt = Date.now();
    const tookMs = entry.failedAt - startedAt;
    entry.waitMs = tookMs < SLOW_READ_MS ? 0 : Math.min(REREAD_MAX_MS, tookMs * REREAD_FACTOR);
  });
  map.set(key, entry);
  return entry.promise;
}
const dedupePaths = l => { const s = new Set(); return l.filter(x => typeof x === "string" && x && !s.has(x.toLowerCase()) && s.add(x.toLowerCase())); };
const activeSigners = t => { const l = String(t || "").split(/\r?\n/).map(x => x.trim()).filter(x => x && !x.startsWith("#")); return l.length ? `${l.join("\n")}\n` : ""; };
const signersHash = s => (!s?.text ? "" : (s._hash ||= sha256(Buffer.from(s.text, "utf8"))));
const authKey = (m, members) => `${authorityOf(m).key}\0${Array.isArray(members) && members.length ? JSON.stringify(members) : ""}`;
const rosterUsed = (...ls) => ls.some(l => Array.isArray(l) && l.some(x => x?.mapped === true));
const signaturePrincipals = out => String(out || "").split(/\r?\n/).map(l => GOOD_SIG.exec(l.trim())?.[1] ?? null).filter(p => p !== null);
const isPath = v => typeof v === "string" && v.length > 0 && v.length <= 1024;
const rosterDigest = m => (Array.isArray(m) && m.length ? crypto.createHash("sha1").update(JSON.stringify(m)).digest("hex") : "");
const emptyMemo = () => ({
  head: "", checked: "", roster: "", maintainers: null, headTops: null,
  who: new Map(), facts: new Map(), tracked: new Map(), manifests: null, texts: new Map(), disk: new Map(),
});

function manifestsFromJson(v) {
  if (!isObj(v) || !Array.isArray(v.byPlugin)) return null;
  const byPlugin = new Map();
  for (const e of v.byPlugin) {
    if (!Array.isArray(e) || typeof e[0] !== "string" || !Array.isArray(e[1])) return null;
    byPlugin.set(e[0], e[1].filter(isObj));
  }
  return { ...v, byPlugin, loaded: Array.isArray(v.loaded) ? v.loaded : [], skipped: Array.isArray(v.skipped) ? v.skipped : [], error: v.error || null };
}

function serializeMemo(memo, scope) {
  const take = m => [...m].slice(0, TRUST_MEMO_ENTRIES_MAX), texts = [];
  let total = 0;
  for (const [k, text] of memo.texts) {
    if (text !== null && typeof text !== "string") continue;
    const b = text === null ? 0 : Buffer.byteLength(text, "utf8");
    if (b <= TRUST_MEMO_TEXT_MAX_BYTES && total + b <= TRUST_MEMO_TEXTS_MAX_BYTES) { total += b; texts.push([k, text]); }
  }
  return {
    schema: TRUST_MEMO_SCHEMA, rules: TRUST_RULES_VERSION, scope, head: memo.head, checked: memo.checked, roster: memo.roster,
    maintainers: Array.isArray(memo.maintainers) ? memo.maintainers : null,
    headTops: Array.isArray(memo.headTops) ? memo.headTops : null,
    who: take(memo.who), facts: take(memo.facts), tracked: take(memo.tracked),
    manifests: isObj(memo.manifests) ? { ...memo.manifests, byPlugin: memo.manifests.byPlugin instanceof Map ? [...memo.manifests.byPlugin] : [] } : null,
    texts, disk: take(memo.disk),
  };
}

function restoreMemo(v, scope) {
  if (!isObj(v) || v.schema !== TRUST_MEMO_SCHEMA || v.rules !== TRUST_RULES_VERSION || v.scope !== scope || !OID_RE.test(v.head || "")) return null;
  const strs = l => (Array.isArray(l) && l.every(x => typeof x === "string") ? l : null);
  const mapOf = (list, ok) => new Map(
    (Array.isArray(list) ? list.slice(0, TRUST_MEMO_ENTRIES_MAX) : [])
      .filter(e => Array.isArray(e) && e.length === 2 && isPath(e[0]) && ok(e[1])),
  );
  return {
    checked: typeof v.checked === "string" && OID_RE.test(v.checked) ? v.checked.toLowerCase() : "",
    head: v.head.toLowerCase(), roster: typeof v.roster === "string" ? v.roster : "",
    maintainers: strs(v.maintainers), headTops: strs(v.headTops),
    who: mapOf(v.who, x => isObj(x) && typeof x.trusted === "boolean" && (x.trusted || typeof x.sha === "string")),
    facts: mapOf(v.facts, x => isObj(x) && isObj(x.head) && typeof x.head.missing === "boolean" && typeof x.head.hash === "string"),
    tracked: mapOf(v.tracked, x => Array.isArray(x) && x.every(isPath)),
    manifests: manifestsFromJson(v.manifests),
    texts: mapOf(v.texts, x => x === null || typeof x === "string"),
    disk: mapOf(v.disk, x => isObj(x) && typeof x.stamp === "string" && OID_RE.test(x.blob || "") && /^[0-9a-f]{64}$/.test(x.sha256 || "")),
  };
}

async function changedPaths(git, fromHead, toHead, prefixes) {
  if (!OID_RE.test(fromHead || "") || !OID_RE.test(toHead || "")) return null;
  if (fromHead.toLowerCase() === toHead.toLowerCase()) return new Set();
  let text;
  try {
    text = await git.text(
      ["log", "--left-right", "--full-history", "-m", "--no-renames", "--name-only", "-z", "--format=%x1e%m", `${toHead}...${fromHead}`, "--", ...prefixes],
      { ok: [0] },
    );
  } catch { return null; }
  const changed = new Set();
  for (const blk of text.split("\x1e")) {
    if (!blk) continue;
    if (blk[0] === ">") return null;
    for (const tok of blk.slice(1).split("\0")) { const p = tok.replace(/^\r?\n/, ""); if (p) changed.add(p); }
  }
  return changed;
}

function evictPaths(memo, paths) {
  const lowered = new Set([...paths].map(p => String(p).toLowerCase()));
  if (!lowered.size) return false;
  let evicted = false;
  for (const map of [memo.who, memo.facts]) for (const k of [...map.keys()]) if (lowered.has(k.toLowerCase())) { map.delete(k); evicted = true; }
  for (const dir of [...memo.tracked.keys()]) {
    const pre = `${dir.toLowerCase()}/`;
    if ([...lowered].some(p => p.startsWith(pre))) { memo.tracked.delete(dir); evicted = true; }
  }
  return evicted;
}

const evictAuthority = memo => { memo.who.clear(); memo.manifests = null; memo.maintainers = null; };
function evictRoster(memo) {
  let evicted = false;
  for (const [k, v] of [...memo.who]) if (v?.roster === true) { memo.who.delete(k); evicted = true; }
  if (memo.manifests?.roster === true) { memo.manifests = null; evicted = true; }
  return evicted;
}

function authorityOf(m) {
  if (isObj(m) && typeof m.allows === "function") return m;
  const list = (Array.isArray(m) ? m : []).filter(x => typeof x === "string" && x).map(x => x.toLowerCase());
  return Object.freeze({
    kind: "list", key: `list:${list.join(",")}`, maintainers: Object.freeze(list), roster: false,
    allows: c => Boolean(c?.login) && list.includes(c.login),
  });
}

function commitOf(sha, pStr, email, name, members) {
  const e = String(email || "").trim();
  return { sha, parents: pStr ? pStr.split(" ").filter(Boolean) : [], email: e, login: loginOf(email, name, members, { strict: true }), mapped: !NOREPLY.test(e) };
}

function principalBinds(principal, author) {
  if (typeof principal !== "string" || !principal || !author) return false;
  const email = low(author.email), login = low(author.login);
  return principal.split(",").map(low).filter(Boolean).some(x => (email && x === email) || (login && (x === login || loginOf(x, "", [], { strict: true }) === login)));
}

const parseLog = (text, members) => String(text || "").split("\n").filter(Boolean).map(l => commitOf(...l.split("\0"), members));

async function resolveHeadState(git, ctx = null) {
  if (!git || typeof git.text !== "function" || typeof git.run !== "function") return null;
  if (ctx && ctx.headState !== undefined) return ctx.headState;
  const headOid = ctx?.headOid || await revParseHead(git);
  if (!headOid) { if (ctx) ctx.headState = null; return null; }
  if (ctx) ctx.headOid = headOid;
  const key = `${typeof git.cwd === "string" && git.cwd ? git.cwd : "mem"}\0${headOid}`;
  let st = lruGet(HEAD_LRU, key);
  if (!st) {
    st = {
      headOid, trees: new Map(), blobSha256: new Map(), prefixLogs: new Map(), graphs: new Map(),
      chains: new Map(), signersCache: new Map(), manifestsCache: new Map(), authorshipCache: new Map(),
    };
    lruSet(HEAD_LRU, key, st, 2);
  }
  return ctx ? (ctx.headState = st) : st;
}

function loadHeadTree(git, hs) {
  if (!hs) return null;
  return readOnce(hs.trees, "head", async () => {
    const map = new Map();
    for (const e of (await git.run(["ls-tree", "-r", "-z", hs.headOid], { ok: [0] })).stdout.toString("utf8").split("\0")) {
      const tab = e.indexOf("\t");
      if (tab <= 0) continue;
      const m = e.slice(0, tab).trim().split(/\s+/), p = e.slice(tab + 1);
      if (m.length >= 3 && p) map.set(p, { mode: m[0], type: m[1], oid: m[2].toLowerCase() });
    }
    return map;
  }).catch(() => null);
}

function trustPrefixes(opts = {}) {
  const dirs = new Set([".obsidian", ...AGENT_FOLDERS.tools.map(t => `${t}/${TEAM_CONFIG}`)]);
  if (typeof opts.configDir === "string" && opts.configDir) dirs.add(opts.configDir.replace(/\/+$/, ""));
  for (const list of [opts.signersPaths, opts.manifestPaths]) {
    for (const p of Array.isArray(list) ? list : []) {
      const s = typeof p === "string" ? p.lastIndexOf("/") : -1;
      if (s > 0) dirs.add(p.slice(0, s));
    }
  }
  return [...dirs].filter(Boolean).sort();
}

function loadPrefixHistory(git, hs, prefixes) {
  if (!hs || !prefixes.length) return null;
  return readOnce(hs.prefixLogs, prefixes.join("\0"), async () => {
    const raw = await git.text(["log", "--full-history", "-m", "--root", "--no-renames", "-z", BATCH_FMT, "--name-only", hs.headOid, "--", ...prefixes], { ok: [0] });
    const byPath = new Map(), seenBy = new Map();
    for (const blk of String(raw || "").split("\x1e")) {
      const nul = blk.indexOf("\0");
      if (nul < 0) continue;
      const [sha, pStr, email, name] = blk.slice(0, nul).split("\x1f");
      if (!sha) continue;
      const rc = { sha, parents: pStr ? pStr.split(" ").filter(Boolean) : [], email: email || "", name: name || "" };
      for (const tok of blk.slice(nul + 1).split("\0")) {
        const p = tok.replace(/^\r?\n/, "");
        if (!p) continue;
        let seen = seenBy.get(p);
        if (!seen) seenBy.set(p, (seen = new Set()));
        if (seen.has(sha)) continue;
        seen.add(sha);
        let list = byPath.get(p);
        if (!list) byPath.set(p, (list = []));
        list.push(rc);
      }
    }
    return byPath;
  });
}

const headName = hs => hs?.headOid || "HEAD";

async function configHistory(git, context, opts) {
  const hs = await resolveHeadState(git, context);
  const paths = await loadPrefixHistory(git, hs, trustPrefixes(opts));
  return paths.keys();
}

async function historyForPath(git, p, members, hs, opts = {}) {
  const pre = trustPrefixes(opts);
  if (hs && pre.some(d => p === d || p.startsWith(`${d}/`))) {
    const by = await loadPrefixHistory(git, hs, pre).catch(() => null);
    if (by) return (by.get(p) || []).map(x => commitOf(x.sha, x.parents.join(" "), x.email, x.name, members));
  }
  return parseLog(await git.text(["log", "--full-history", FMT, headName(hs), "--", p], { ok: [0] }), members);
}

async function resolveBlobIds(git, specs) {
  const map = new Map();
  if (!specs.length) return map;
  const lines = await catCheck(git, specs, "%(objecttype) %(objectname)");
  specs.forEach((s, i) => {
    const l = (lines[i] || "").trim(), [type, oid] = !l || l.endsWith(" missing") ? [] : l.split(" ");
    map.set(s, type && oid ? `${type}:${oid}` : MISSING);
  });
  return map;
}

async function classifyMergesAndBlobs(git, p, commits, headEntry = null, head = "HEAD") {
  const passThrough = new Set(), mergeAuthored = new Set();
  if (commits.length === 1 && (commits[0].parents?.length || 0) <= 1 && headEntry?.type === "blob" && OID_RE.test(headEntry.oid)) {
    const tag = `blob:${headEntry.oid}`;
    return { ids: new Map([[`HEAD:${p}`, tag], [`${commits[0].sha}:${p}`, tag]]), passThrough, mergeAuthored };
  }
  const q = new Set([`${head}:${p}`]), merges = [];
  for (const c of commits) {
    q.add(`${c.sha}:${p}`);
    if ((c.parents?.length || 0) > 1) { merges.push(c); for (const par of c.parents) q.add(`${par}:${p}`); }
  }
  const ids = await resolveBlobIds(git, [...q]);
  ids.set(`HEAD:${p}`, ids.get(`${head}:${p}`));
  for (const c of merges) {
    const own = ids.get(`${c.sha}:${p}`);
    if (own) (c.parents.some(par => ids.get(`${par}:${p}`) === own) ? passThrough : mergeAuthored).add(c.sha);
  }
  return { ids, passThrough, mergeAuthored };
}

async function hasUnsupersededBlob(git, diffShas, matchShas) {
  if (!diffShas.length) return false;
  if (!matchShas.length) return true;
  const input = `${[...diffShas, ...matchShas.map(s => `^${s}`)].join("\n")}\n`;
  return Boolean((await git.text(["rev-list", "--max-count=1", "--stdin"], { input, ok: [0] })).trim());
}

const mergeCommitsAuthored = async (git, p, shas) => (shas.length ? (await classifyMergesAndBlobs(git, p, shas)).mergeAuthored : new Set());

function loadHistoryGraph(git, hs, prefixes) {
  if (!hs || !prefixes.length) return null;
  return readOnce(hs.graphs, prefixes.join("\0"), async () => {
    const parents = new Map(), newest = [];
    for (const l of (await git.text(["rev-list", "--full-history", "--topo-order", "--parents", hs.headOid, "--", ...prefixes], { ok: [0] })).split("\n")) {
      const ids = l.trim().split(" ").filter(x => OID_RE.test(x)).map(x => x.toLowerCase());
      if (!ids.length || parents.has(ids[0])) continue;
      parents.set(ids[0], ids.slice(1));
      newest.push(ids[0]);
    }
    return { parents, order: newest.slice().reverse(), tip: newest[0] || null };
  });
}

async function blobSizes(git, oids) {
  const sizes = new Map(), wanted = uniqOids(oids);
  if (!wanted.length) return sizes;
  (await catCheck(git, wanted)).forEach((l, i) => {
    const [, type, sz] = (l || "").trim().split(" ");
    if (type === "blob" && /^\d+$/.test(sz || "")) sizes.set(wanted[i], Number(sz));
  });
  return sizes;
}

async function readBlobTexts(git, oids) {
  const out = new Map(), wanted = uniqOids(oids);
  if (wanted.length) for (const [k, v] of await catBatch(git, wanted)) out.set(k, v.toString("utf8"));
  return out;
}

async function readNamedLists(git, commits, { decisive, oidOf, loginAt, parse }) {
  const sizes = await blobSizes(git, commits.map(oidOf)), lists = new Map(), named = new Set();
  let waiting = commits.filter(r => sizes.get(oidOf(r)) <= SYNC_LIST_MAX_BYTES);
  let wanted = waiting.filter(r => decisive.has(r.sha.toLowerCase())), total = 0;
  while (wanted.length) {
    const oids = [...new Set(wanted.map(oidOf))].filter(o => !lists.has(o));
    total += oids.reduce((s, o) => s + sizes.get(o), 0);
    if (total > SYNC_LISTS_MAX_BYTES) throw new Error(`The versions of sync.json to read exceed ${SYNC_LISTS_MAX_BYTES} bytes.`);
    for (const [oid, text] of await readBlobTexts(git, oids)) {
      const list = parse(text);
      lists.set(oid, list);
      for (const l of list || []) named.add(l);
    }
    const read = new Set(wanted);
    waiting = waiting.filter(r => !read.has(r));
    wanted = waiting.filter(r => named.has(loginAt(r)));
  }
  return lists;
}

function lenientMaintainers(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!isObj(raw)) return null;
  if (raw.maintainers === undefined) return [];
  return Array.isArray(raw.maintainers) && raw.maintainers.every(x => typeof x === "string") ? raw.maintainers.map(x => x.toLowerCase()) : null;
}

function ancestorsOf(graph, start) {
  const found = new Set(), stack = start && graph.parents.has(start) ? [start] : [];
  while (stack.length) {
    const s = stack.pop();
    if (!found.has(s)) { found.add(s); for (const p of graph.parents.get(s) || []) if (!found.has(p)) stack.push(p); }
  }
  return found;
}

const intersectLists = ls => (ls.length ? ls.slice(1).reduce((k, l) => k.filter(x => l.includes(x)), [...ls[0]]) : null);
const samePeople = (a, b) => a.length === b.length && a.every(x => b.includes(x));
const everyone = lists => [...new Set(lists.flat())];
const settledByMerge = (list, sides) => everyone(sides).filter(x => list.includes(x) || sides.every(l => l.includes(x)));
function onMainLine(graph, candidates) {
  let at = candidates.length > 1 ? graph.tip : "";
  while (at && !candidates.includes(at)) at = graph.parents.get(at)?.[0];
  return at || candidates[0];
}
const emptyChain = (error, cause = null) => Object.freeze({
  kind: "chain", key: `chain-error:${error}`, error, cause: cause ? String(cause?.message || cause) : "",
  maintainers: Object.freeze([]), versions: Object.freeze([]), headTrusted: false, roster: false, ambiguous: false, allows: () => false,
});

async function maintainerChain(git, opts = {}) {
  const ctx = opts.context || { signatures: new Map() }, hs = await resolveHeadState(git, ctx);
  const syncPaths = [...new Set((opts.syncPaths || []).filter(p => typeof p === "string" && p))];
  const members = Array.isArray(opts.members) ? opts.members : [];
  const anchor = Array.isArray(opts.anchor) && opts.anchor.length ? opts.anchor.map(x => String(x).toLowerCase()) : null;
  const signers = opts.signers?.active ? opts.signers : null;
  if (!hs) return emptyChain("no-head");
  if (!syncPaths.length) return emptyChain("no-path");
  const sigPart = signers ? `${signers.compromised ? 1 : 0}:${(signers.roots || []).join(",")}:${signersHash(signers)}` : "";
  const key = [syncPaths.join("\0"), members.length ? JSON.stringify(members) : "", anchor ? anchor.join(",") : "-", opts.root || "", sigPart].join("\x1f");
  if (!hs.chains.has(key)) {
    const p = buildMaintainerChain(git, hs, { ...opts, syncPaths, members, anchor, signers, context: ctx }).catch(e => emptyChain("unreadable", e));
    hs.chains.set(key, p);
    p.then(ch => { if (ch.error && hs.chains.get(key) === p) hs.chains.delete(key); });
  }
  return hs.chains.get(key);
}

async function buildMaintainerChain(git, hs, opts) {
  const { syncPaths, members, anchor, root, signers, context } = opts;
  const parseList = typeof opts.parseMaintainers === "function" ? opts.parseMaintainers : lenientMaintainers;
  const prefixes = trustPrefixes(opts);
  const [graph, byPath] = await Promise.all([loadHistoryGraph(git, hs, prefixes), loadPrefixHistory(git, hs, prefixes)]);
  if (!graph || !byPath) return emptyChain("unreadable");
  const touching = new Map();
  for (const p of syncPaths) for (const r of byPath.get(p) || []) if (!touching.has(r.sha.toLowerCase())) touching.set(r.sha.toLowerCase(), r);
  const specs = new Set();
  for (const r of touching.values()) for (const s of [r.sha, ...r.parents]) for (const p of syncPaths) specs.add(`${s}:${p}`);
  const ids = specs.size ? await resolveBlobIds(git, [...specs]) : new Map();
  const blobAt = sha => { for (const p of syncPaths) { const id = ids.get(`${sha}:${p}`); if (id && id !== MISSING) return id; } return MISSING; };
  const loginAt = r => loginOf(r.email, r.name, members, { strict: true });
  const syncBefore = new Map();
  for (const sha of graph.order) syncBefore.set(sha, (graph.parents.get(sha) || []).some(p => syncBefore.get(p) || touching.has(p)));
  const beforeAct = signers ? exemptOf(graph, signers.roots) : new Set(), needSig = sha => Boolean(signers) && !beforeAct.has(sha);
  const sigShas = [...touching.keys()].filter(needSig);
  const sigs = sigShas.length && signers && !signers.compromised && signers.text
    ? await verifySignaturesBatch(git, sigShas, signers, context, s => { const r = touching.get(s); return r ? { email: r.email, login: loginAt(r) } : null; })
    : new Map();
  const signed = sha => !needSig(sha) || sigs.get(sha) === true;
  const geneses = graph.order.filter(sha => {
    const r = touching.get(sha);
    return r && (r.parents?.length || 0) <= 1 && !syncBefore.get(sha) && blobAt(sha).startsWith("blob:") && signed(sha);
  });
  const writer = sha => loginAt(touching.get(sha)), remembered = geneses.includes(root);
  let firstUse = false;
  const counts = sha => (remembered ? sha === root : firstUse || Boolean(anchor?.includes(writer(sha))));
  const traceable = Boolean(anchor) && !remembered && (!root || await isAncestor(git, root, hs.headOid));
  const decisive = new Set(geneses.filter(sha => traceable || !anchor || counts(sha)));
  const lists = await readNamedLists(git, [...touching.values()].filter(r => signed(r.sha.toLowerCase())), {
    decisive, oidOf: r => oidOfTag(blobAt(r.sha)), loginAt,
    parse: t => { const l = parseList(t); return Array.isArray(l) ? l.map(x => String(x).toLowerCase()) : null; },
  });
  const listOfBlob = id => lists.get(oidOfTag(id)) || null;
  const roster = rosterUsed([...touching.values()].map(r => commitOf(r.sha, r.parents.join(" "), r.email, r.name, members)));
  const history = { graph, touching, blobAt, listOfBlob, loginAt, signed, roster, syncPaths };
  const firstList = sha => listOfBlob(blobAt(sha)), named = [...decisive].filter(sha => firstList(sha)?.includes(writer(sha)));
  firstUse = !anchor && !root && new Set(named.map(writer)).size === 1;
  const leading = traceable ? named.filter(sha => chainFrom(history, sha).leadsTo(anchor)) : [];
  const genesis = onMainLine(graph, leading.length ? leading : named.filter(counts));
  if (genesis) return chainFrom(history, genesis);
  const known = authorityOf(anchor), ambiguous = geneses.length > 0 && !geneses.some(counts), unsettled = geneses.some(sha => !decisive.has(sha) || firstList(sha)?.length > 0);
  return Object.freeze({ ...known, key: `${known.key}:${ambiguous}:${unsettled}`, error: null, versions: Object.freeze([]), headTrusted: false, roster, ambiguous, unsettled });
}

function chainFrom({ graph, touching, blobAt, listOfBlob, loginAt, signed, roster, syncPaths }, genesis) {
  const adopted = ancestorsOf(graph, genesis), adoptedList = listOfBlob(blobAt(genesis));
  const versions = [], seenOf = new Map(), beforeOf = new Map(), blobOf = new Map(), allowed = new Set(), empty = new Set(), maxCache = new WeakMap();
  const undecided = new Set(), restated = new Set(), ruleCache = new WeakMap(), listOf = i => versions[i].maintainers;
  const maximal = seen => {
    if (!maxCache.has(seen)) { const l = [...seen]; maxCache.set(seen, l.filter(i => !l.some(o => o !== i && versions[o].ancestors.has(i)))); }
    return maxCache.get(seen);
  };
  const tookOff = (i, author, ancestors) => versions[i].author !== author && !listOf(i).includes(author)
    && maximal(new Set([...versions[i].ancestors].filter(a => ancestors.has(a)))).some(a => listOf(a).includes(author));
  const ruleOf = tips => {
    if (!ruleCache.has(tips)) {
      const agreed = intersectLists(tips.map(listOf)) || [], left = tips.filter(i => !tips.some(o => tookOff(o, versions[i].author, versions[i].ancestors)));
      const standing = left.length ? left : tips, counted = new Set(standing.flatMap(i => [i, ...versions[i].counted]));
      ruleCache.set(tips, { standing, counted, list: agreed.length ? agreed : everyone(standing.map(listOf)).sort(), contested: !agreed.length && standing.length > 1 });
    }
    return ruleCache.get(tips);
  };
  const unionOf = parents => {
    const sets = parents.map(p => seenOf.get(p) || empty).filter(s => s.size);
    if (sets.length <= 1) return sets[0] || empty;
    const u = new Set();
    for (const s of sets) for (const i of s) u.add(i);
    return u;
  };
  for (const sha of graph.order) {
    const parents = graph.parents.get(sha) || [], parentSeen = unionOf(parents), inForce = maximal(parentSeen), r = touching.get(sha);
    const blob = r ? blobAt(sha) : (parents.length ? blobOf.get(parents[0]) ?? MISSING : MISSING);
    const beforeList = inForce.length ? ruleOf(inForce).list : (adopted.has(sha) && sha !== genesis ? adoptedList : null);
    beforeOf.set(sha, beforeList || []);
    if (inForce.length) for (const p of parents) if (!seenOf.get(p)?.size) for (const s of ancestorsOf(graph, p)) if (!beforeOf.get(s).length) beforeOf.set(s, beforeList);
    blobOf.set(sha, blob);
    let seen = parentSeen;
    if (sha === genesis || (r && !(inForce.length && inForce.every(i => versions[i].blob === blob)) && beforeList?.includes(loginAt(r)) && signed(sha))) {
      const written = listOfBlob(blob) || [], merge = r.parents.length > 1, { contested, counted } = ruleOf(inForce);
      const named = merge ? settledByMerge(written, parents.flatMap(p => ruleOf(maximal(seenOf.get(p) || empty)).standing).map(listOf)) : [...written];
      const steppedDown = x => inForce.some(i => versions[i].author === x && !listOf(i).includes(x));
      if (merge && contested && !beforeList.every(x => named.includes(x) || steppedDown(x))) undecided.add(sha);
      else {
        if (merge && samePeople(written, named) && [...counted].some(i => versions[i].blob === blob)) restated.add(sha);
        versions.push({ sha, blob, author: loginAt(r), maintainers: Object.freeze(named.length ? named : beforeList), ancestors: new Set(parentSeen), counted, before: Object.freeze(inForce.map(listOf)) });
        seen = new Set([...parentSeen, versions.length - 1]);
        allowed.add(sha);
      }
    }
    seenOf.set(sha, seen);
  }
  const tipForce = graph.tip ? maximal(seenOf.get(graph.tip) || empty) : [], { counted, list: headList, contested } = ruleOf(tipForce);
  const headBlob = graph.tip ? blobOf.get(graph.tip) : MISSING;
  const listFile = Object.freeze({ contested, restated, overruled: new Set([...undecided, ...versions.filter((_, i) => !counted.has(i)).map(v => v.sha)]) });
  return Object.freeze({
    kind: "chain", key: `chain:${sha256(Buffer.from(JSON.stringify(versions.map(v => [v.sha, v.maintainers])), "utf8"))}`, error: null,
    maintainers: Object.freeze(headList), versions: Object.freeze(versions.map(v => Object.freeze({ sha: v.sha, maintainers: v.maintainers, before: v.before }))),
    headTrusted: tipForce.length > 0 && tipForce.every(i => versions[i].blob === headBlob),
    roster, ambiguous: false, leadsTo: list => [headList, ...beforeOf.values()].some(l => samePeople(l, list)),
    listFileAt: p => (syncPaths.includes(p) ? listFile : null),
    allows: c => {
      const s = typeof c?.sha === "string" ? c.sha.toLowerCase() : "";
      if (allowed.has(s)) return true;
      if (!c?.login) return false;
      const l = beforeOf.get(s);
      return (l === undefined ? headList : l).includes(c.login);
    },
  });
}

async function maintainerAuthority(git, opts = {}) {
  const ctx = opts.context || { signatures: new Map() }, first = await maintainerChain(git, { ...opts, context: ctx, signers: null });
  if (first.error) return first;
  const signers = await loadSigners(git, first, opts.members || [], { ...opts, context: ctx });
  return signers.active ? maintainerChain(git, { ...opts, context: ctx, signers }) : first;
}

async function withSignersFile(signers, fn) {
  const dir = await fs.promises.mkdtemp(nodePath.join(os.tmpdir(), "orbit-sync-sig-")), file = nodePath.join(dir, "allowed_signers");
  try { await fs.promises.writeFile(file, signers.text, { mode: 0o600 }); return await fn(file); }
  finally { await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

async function sshSigned(git, shas) {
  const commits = await catBatch(git, shas, "commit");
  return new Set(shas.filter(sha => {
    const raw = commits.get(sha);
    if (!raw) throw new Error("Git could not read a commit to check its signature");
    const first = raw.indexOf("\ngpgsig ");
    return first >= 0 && first === raw.indexOf(SSH_SIGNATURE);
  }));
}

async function principalsBatch(git, shas, signers, ctx = null, file = null) {
  const out = new Map(), sHash = signersHash(signers), todo = [];
  const keyFor = s => (sHash && OID_RE.test(s) ? `${sHash}\0${s.toLowerCase()}` : "");
  const remember = (s, p) => { const k = keyFor(s); if (k) lruSet(SIG_LRU, k, p, 2048); ctx?.signatures?.set(s, p); out.set(s, p); };
  for (const s of new Set(shas)) {
    const k = keyFor(s), hit = k ? lruGet(SIG_LRU, k) : undefined;
    if (hit !== undefined) { out.set(s, hit); ctx?.signatures?.set(s, hit); }
    else if (ctx?.signatures?.has(s)) out.set(s, ctx.signatures.get(s));
    else todo.push(s);
  }
  if (!todo.length) return out;
  const ssh = await sshSigned(git, todo), due = todo.filter(s => ssh.has(s));
  for (const s of todo) if (!ssh.has(s)) remember(s, null);
  if (!due.length) return out;
  const verify = async (f, list) => {
    const r = await git.run(["-c", "gpg.format=ssh", "-c", `gpg.ssh.allowedSignersFile=${f}`, "verify-commit", ...list], { ok: [0, 1] });
    if (FAILED_BEFORE_VERDICT.test(r.stderr || "")) throw new Error("Git could not run the SSH signature check");
    return r.code === 0 ? signaturePrincipals(`${r.stderr || ""}\n${r.stdout || ""}`) : [];
  };
  const run = async f => {
    for (let i = 0; i < due.length; i += SIGNATURE_BATCH) {
      const batch = due.slice(i, i + SIGNATURE_BATCH), found = batch.length > 1 ? await verify(f, batch) : [];
      if (found.length === batch.length) batch.forEach((s, n) => remember(s, found[n]));
      else for (const s of batch) remember(s, (await verify(f, [s]))[0] ?? null);
    }
  };
  if (file) await run(file);
  else await withSignersFile(signers, run);
  return out;
}

async function verifySignaturesBatch(git, shas, signers, ctx = null, authorOf = () => null) {
  const res = new Map();
  if (!signers?.active) { for (const s of shas) res.set(s, true); return res; }
  if (!signersSettled(signers) || !shas.length) { for (const s of shas) res.set(s, false); return res; }
  const principals = await principalsBatch(git, shas, signers, ctx);
  for (const s of shas) res.set(s, principalBinds(principals.get(s) ?? null, authorOf(s)));
  return res;
}

async function verifyCommitSignature(git, sha, signers, ctx = null, file = null, author = null) {
  if (!signers?.active) return true;
  if (!signersSettled(signers)) return false;
  return principalBinds((await principalsBatch(git, [sha], signers, ctx, file)).get(sha) ?? null, author);
}

const keyFp = b => `SHA256:${crypto.createHash("sha256").update(Buffer.from(b, "base64")).digest("base64").replace(/=+$/, "")}`;
const signerKeys = t => activeSigners(t).split("\n").map(l => { const m = KEY_RE.exec(l); return m ? { line: `${l}\n`, fingerprint: keyFp(m[2]) } : null; }).filter(Boolean);
const signerFingerprints = t => [...new Set(signerKeys(t).map(k => k.fingerprint))].sort();
const normalizeFingerprint = v => { const b = String(v || "").trim().replace(/^sha256:/i, ""); return FP_RE.test(`SHA256:${b}`) ? `SHA256:${b}` : ""; };

function normalizePin(pin) {
  if (!isObj(pin)) return null;
  if (pin.unreadable === true) return Object.freeze({ root: "", commit: "", fingerprints: Object.freeze([]), unreadable: true });
  const commit = OID_RE.test(String(pin.commit || "")) ? String(pin.commit).toLowerCase() : "";
  const root = commit && OID_RE.test(String(pin.root || "")) ? String(pin.root).toLowerCase() : commit;
  const fingerprints = [...new Set((Array.isArray(pin.fingerprints) ? pin.fingerprints : []).map(normalizeFingerprint).filter(Boolean))].sort();
  return !commit && !fingerprints.length ? null : Object.freeze({ root, commit, fingerprints: Object.freeze(fingerprints), unreadable: false });
}

const pinKeyOf = pin => (pin ? `${pin.unreadable ? "!" : ""}${pin.root}:${pin.commit}:${pin.fingerprints.join(",")}` : "-");

function exemptOf(graph, roots) {
  const present = (Array.isArray(roots) ? roots : []).map(r => String(r).toLowerCase()).filter(r => graph?.parents.has(r));
  if (!present.length) return new Set();
  const [first, ...rest] = present.map(r => ancestorsOf(graph, r));
  return new Set([...first].filter(s => rest.every(set => set.has(s))));
}

const signersResult = (f = {}) => ({
  active: false, compromised: false, ambiguous: false, state: "inactive", text: "",
  path: null, since: null, roots: [], ignored: [], pin: null, how: "", fingerprints: [], candidates: [], basis: "-", ...f,
});
const signersSettled = s => !s?.active || Boolean(s.text && !s.compromised);

async function signerVersionTexts(git, p, ordered) {
  const ids = await resolveBlobIds(git, ordered.map(c => `${c.sha}:${p}`)), oidOf = c => oidOfTag(ids.get(`${c.sha}:${p}`));
  const sizes = await blobSizes(git, ordered.map(oidOf).filter(Boolean)), wanted = new Set();
  let total = 0;
  for (const c of ordered) {
    const oid = oidOf(c), sz = sizes.get(oid);
    if (oid && !wanted.has(oid) && sz !== undefined && sz <= 65536 && total + sz <= 16 * 1048576) { total += sz; wanted.add(oid); }
  }
  const blobs = await readBlobTexts(git, [...wanted]), texts = new Map();
  for (const c of ordered) {
    const id = ids.get(`${c.sha}:${p}`) || MISSING, oid = oidOf(c);
    if (id === MISSING) texts.set(c.sha, "");
    else if (oid && blobs.has(oid)) texts.set(c.sha, activeSigners(blobs.get(oid)));
  }
  return texts;
}

async function judgeSigners(git, graph, p, commits, headEntry, { authority, pin, undecided, head }) {
  const { passThrough, mergeAuthored } = await classifyMergesAndBlobs(git, p, commits, headEntry, head);
  const rank = new Map(graph.order.map((s, i) => [s, i]));
  const ordered = commits.filter(c => !passThrough.has(c.sha)).map(c => ({ ...c, sha: c.sha.toLowerCase() }))
    .filter(c => rank.has(c.sha)).sort((a, b) => rank.get(a.sha) - rank.get(b.sha));
  const texts = await signerVersionTexts(git, p, ordered), textOf = c => (texts.has(c.sha) ? texts.get(c.sha) : null);
  const anc = new Map(), below = (a, b) => a !== b && (anc.get(a) || (anc.set(a, ancestorsOf(graph, a)), anc.get(a))).has(b);
  const mergeOk = c => (c.parents?.length || 0) <= 1 || mergeAuthored.has(c.sha);
  const signedWith = (c, text) => Boolean(text) && verifyCommitSignature(git, c.sha, { active: true, compromised: false, text }, null, null, c);
  const minimal = list => list.filter(c => !list.some(o => below(c.sha, o.sha)));
  const keyed = ordered.filter(c => textOf(c)), trustedRoots = minimal(keyed.filter(c => mergeOk(c) && authority.allows(c)));
  let start = null, how = "", state = "", choices = [];
  if (pin?.unreadable) state = "missing";
  else if (pin?.commit) {
    start = ordered.find(c => c.sha === pin.commit && textOf(c) !== null) || null;
    if (start) how = "pinned"; else state = "missing";
  } else if (pin?.fingerprints.length) {
    const listing = keyed.filter(c => { const l = signerFingerprints(textOf(c)); return pin.fingerprints.every(f => l.includes(f)); }), proven = [];
    for (const c of listing) {
      const kText = signerKeys(textOf(c)).filter(k => pin.fingerprints.includes(k.fingerprint)).map(k => k.line).join("");
      if (mergeOk(c) && await signedWith(c, kText)) proven.push(c);
    }
    const picked = minimal(proven.length ? proven : listing);
    if (picked.length === 1) { start = picked[0]; how = "advance"; }
    else if (keyed.length) { state = picked.length ? "ambiguous" : "unmatched"; choices = picked.length ? picked : minimal(keyed); }
  } else if (trustedRoots.length === 1 && !undecided) { start = trustedRoots[0]; how = "first-use"; }
  else if (trustedRoots.length > 1 || (undecided && keyed.length)) { state = "ambiguous"; choices = trustedRoots.length ? trustedRoots : minimal(keyed); }
  if (!start) return { found: Boolean(state), state: state || "inactive", textOf, choices, ignored: state ? [] : keyed.map(c => c.sha), roots: choices.map(c => c.sha) };
  const steps = [start];
  let tip = start, keys = textOf(start);
  for (const c of ordered.slice(ordered.indexOf(start) + 1)) {
    if (below(c.sha, tip.sha) && textOf(c) !== null && mergeOk(c) && await signedWith(c, keys)) {
      steps.push(c); tip = c; if (textOf(c)) keys = textOf(c);
    }
  }
  const chained = new Set(steps.map(c => c.sha)), ignored = ordered.filter(c => !chained.has(c.sha) && !below(start.sha, c.sha));
  const root = how === "pinned" && pin.root && (pin.root === start.sha || below(start.sha, pin.root)) ? pin.root : start.sha;
  return { found: true, state: "pinned", how, textOf, tip, root, roots: [root], ignored: ignored.map(c => c.sha), offer: ignored.filter(c => textOf(c)) };
}

async function describeSignerCommits(git, commits, textOf) {
  const list = commits.slice(0, 12);
  if (!list.length) return [];
  const det = new Map();
  try {
    for (const l of (await git.text(["log", "--no-walk=unsorted", "--format=%H%x00%an%x00%aI", ...list.map(c => c.sha)], { ok: [0] })).split("\n")) {
      const [s, name, date] = l.split("\0");
      if (s && OID_RE.test(s.trim())) det.set(s.trim().toLowerCase(), { name: name || "", date: date || "" });
    }
  } catch {}
  return list.map(c => ({
    commit: c.sha, author: det.get(c.sha)?.name || c.login || "", login: c.login || "",
    date: det.get(c.sha)?.date || "", fingerprints: signerFingerprints(textOf(c) || ""),
  }));
}

async function loadSigners(git, maintainers, members = [], opts = {}) {
  const ctx = opts.context;
  if (ctx?.signers !== undefined) return ctx.signers;
  const authority = authorityOf(maintainers), pin = normalizePin(opts.pin), undecided = Boolean(maintainers?.ambiguous);
  const candidates = dedupePaths([...(opts.signersPaths || []), ...DEFAULT_SIGNERS]), hs = await resolveHeadState(git, ctx);
  const ck = `${authKey(authority, members)}\0${undecided ? 1 : 0}\0${pinKeyOf(pin)}\0${candidates.join("\0")}`;
  if (hs?.signersCache.has(ck)) { const c = hs.signersCache.get(ck); if (ctx) ctx.signers = c; return c; }
  const headTree = hs ? await loadHeadTree(git, hs) : null;
  const graph = hs ? await loadHistoryGraph(git, hs, trustPrefixes(opts)) : null;
  const basis = pinKeyOf(pin);
  let res = signersResult({ basis, pin: pin && !pin.unreadable && !pin.commit ? { root: "", commit: "", fingerprints: [...pin.fingerprints] } : null });
  for (const p of candidates) {
    const commits = await historyForPath(git, p, members, hs, opts);
    if (!commits.length) continue;
    if (!graph) throw new Error("Git could not read the signers history");
    const j = await judgeSigners(git, graph, p, commits, headTree?.get(p), { authority, pin, undecided, head: headName(hs) });
    if (j.state === "pinned") {
      const text = j.textOf(j.tip) || "", fps = signerFingerprints(text);
      res = signersResult({
        basis, active: Boolean(text), state: "pinned", how: j.how, text, path: p, since: j.root,
        roots: j.roots, ignored: j.ignored, pin: { root: j.root, commit: j.tip.sha, fingerprints: fps },
        fingerprints: fps, candidates: await describeSignerCommits(git, j.offer, j.textOf),
      });
      break;
    }
    if (j.found) {
      res = signersResult({
        basis, active: true, ambiguous: true, state: j.state, path: p, roots: j.roots,
        pin: res.pin, candidates: await describeSignerCommits(git, j.choices, j.textOf),
      });
      break;
    }
    if (j.ignored.length && !res.ignored.length) res = { ...res, ignored: j.ignored, path: p };
  }
  signersHash(res);
  hs?.signersCache.set(ck, res);
  if (ctx) ctx.signers = res;
  return res;
}

async function joinsTwoSides(git, p, { parents = [] }) {
  if (parents.length !== 2) return parents.length > 2;
  const sides = await git.text(["log", "--left-right", "--full-history", "--format=%m", parents.join("..."), "--", p], { ok: [0] });
  return sides.includes("<") && sides.includes(">");
}

async function withoutMixedMerges(git, p, own, foreign) {
  const merges = foreign.size ? own.filter(c => (c.parents?.length || 0) > 1).reverse() : [], approved = own.filter(c => !merges.includes(c)).map(c => `^${c.sha}`), mixed = new Set();
  for (const c of merges) {
    const brought = await git.text(["log", "--full-history", "--format=%H", "--stdin", "--", p], { input: `${[c.sha, ...approved].join("\n")}\n`, ok: [0] });
    if (brought.split("\n").some(x => foreign.has(x)) && await joinsTwoSides(git, p, c)) mixed.add(c.sha);
    else approved.push(`^${c.sha}`);
  }
  return own.filter(c => !mixed.has(c.sha));
}

async function checkCommitsTrust(git, p, maintainers, members, commits, signers, ctx, headEntry, exempt, head = "HEAD") {
  if (!commits.length) return { trusted: true, login: "", sha: null, untracked: true };
  const authority = authorityOf(maintainers), unnamed = commits.some(c => !c.login);
  const settle = (r, ...ls) => (rosterUsed(commits, ...ls) ? { ...r, roster: true, ...(unnamed && !r.trusted ? { unnamed } : {}) } : r);
  const { ids, passThrough, mergeAuthored } = await classifyMergesAndBlobs(git, p, commits, headEntry, head);
  const listFile = authority.listFileAt?.(p), writes = c => (c.parents?.length || 0) <= 1 || mergeAuthored.has(c.sha) || listFile?.restated.has(c.sha);
  const cand = commits.filter(c => authority.allows(c) && writes(c) && !listFile?.overruled.has(c.sha));
  const unsettled = cand.length > 0 && !signersSettled(signers);
  let own = unsettled ? [] : cand;
  if (signers?.active && own.length) {
    const before = c => Boolean(exempt?.has(c.sha.toLowerCase())), due = cand.filter(c => !before(c)), by = new Map(due.map(c => [c.sha, c]));
    const ok = due.length ? await verifySignaturesBatch(git, due.map(c => c.sha), signers, ctx, s => by.get(s) || null) : new Map();
    own = cand.filter(c => before(c) || ok.get(c.sha) === true);
  }
  own = await withoutMixedMerges(git, p, own, new Set(commits.filter(c => !own.includes(c) && !passThrough.has(c.sha)).map(c => c.sha)));
  const ownSet = new Set(own.map(c => c.sha));
  if (!own.length) return settle({ trusted: false, login: (commits.find(c => !ownSet.has(c.sha)) || commits[0])?.login || "", sha: null, ...(unsettled ? { unsettled } : {}) });
  let looseRaw = [];
  if (commits.some(c => !ownSet.has(c.sha))) {
    const ownShas = own.map(c => c.sha);
    const lt = ownShas.length > 200
      ? await git.text(["log", "--full-history", FMT, "--stdin", "--", p], { input: `${[head, ...ownShas.map(s => `^${s}`)].join("\n")}\n`, ok: [0] })
      : await git.text(["log", "--full-history", FMT, head, "--not", ...ownShas, "--", p], { ok: [0] });
    looseRaw = parseLog(lt, members).filter(c => !ownSet.has(c.sha));
    const seen = new Set(commits.map(c => c.sha)), extraM = looseRaw.filter(c => (c.parents?.length || 0) > 1 && !seen.has(c.sha));
    if (extraM.length) {
      const ex = await classifyMergesAndBlobs(git, p, extraM, null, head);
      for (const s of ex.passThrough) passThrough.add(s);
      for (const [k, v] of ex.ids) if (!ids.has(k)) ids.set(k, v);
    }
    const loose = looseRaw.filter(c => !passThrough.has(c.sha));
    if (loose.length) return settle({ trusted: false, login: (loose.find(c => !authority.allows(c)) || loose[0]).login, sha: own[0].sha }, looseRaw);
  }
  const headId = ids.get(`HEAD:${p}`), match = headId ? own.filter(c => ids.get(`${c.sha}:${p}`) === headId) : [];
  const diff = headId ? own.filter(c => ids.get(`${c.sha}:${p}`) !== headId) : own;
  if (!match.length || await hasUnsupersededBlob(git, diff.map(c => c.sha), match.map(c => c.sha))) {
    const blame = looseRaw.find(c => !authority.allows(c)) || looseRaw[0] || commits.find(c => !authority.allows(c)) || commits[0];
    return settle({ trusted: false, login: blame?.login || "", sha: own[0].sha }, looseRaw);
  }
  return settle({ trusted: true, login: match[0].login, sha: match[0].sha }, looseRaw);
}

async function signedSinceExempt(git, signers, ctx, opts = {}) {
  if (!signers?.active || signers.compromised || !signers.roots?.length) return null;
  const hs = await resolveHeadState(git, ctx), g = hs ? await loadHistoryGraph(git, hs, trustPrefixes(opts)) : null;
  return g ? exemptOf(g, signers.roots) : null;
}

async function authorship(git, p, maintainers, members = [], list = null, opts = {}) {
  if (!git) return { trusted: false, login: "", sha: null, noGit: true };
  const ctx = opts.context || { signatures: new Map() }, hs = !list ? await resolveHeadState(git, ctx) : null;
  const signers = await loadSigners(git, maintainers, members, { ...opts, context: ctx });
  const ck = !list && hs ? `${authKey(maintainers, members)}\0${signers.active ? 1 : 0}:${signers.compromised ? 1 : 0}:${signersHash(signers)}\0${p}` : "";
  if (ck && hs.authorshipCache.has(ck)) return hs.authorshipCache.get(ck);
  const [headTree, commits] = await Promise.all([!list && hs ? loadHeadTree(git, hs) : null, list || historyForPath(git, p, members, hs, opts)]);
  const found = !commits.length
    ? { trusted: true, login: "", sha: null, untracked: true }
    : await checkCommitsTrust(git, p, maintainers, members, commits, signers, ctx, headTree?.get(p), await signedSinceExempt(git, signers, ctx, opts), headName(hs));
  const contested = !found.trusted && maintainers?.listFileAt?.(p)?.contested;
  const res = maintainers?.unsettled && !found.sha ? { ...found, unsettled: true } : contested ? { ...found, reason: "contested" } : found;
  if (ck) hs.authorshipCache.set(ck, res);
  return res;
}

async function textAtCommit(git, sha, p) {
  try { return (await git.run(["show", `${sha}:${p}`], { ok: [0] })).stdout.toString("utf8"); }
  catch (err) {
    let listed = null;
    try { listed = await git.text(["ls-tree", "-z", "--name-only", sha, "--", p], { ok: [0] }); } catch {}
    if (listed === "") return null;
    throw err;
  }
}

async function newestUsable(git, p, maintainers, members, opts, use) {
  const ctx = opts.context || { signatures: new Map() };
  let left = await historyForPath(git, p, members, await resolveHeadState(git, ctx), opts);
  while (left.length) {
    const { sha, unsettled } = await authorship(git, p, maintainers, members, left, { ...opts, context: ctx }), at = left.findIndex(c => c.sha === sha);
    if (unsettled) throw new Error("This device cannot tell yet whose versions count.");
    if (at < 0) return undefined;
    const read = await readRules(() => textAtCommit(git, sha, p), use);
    if (read.state !== "unusable") return read.value;
    if (read.text === null) throw read.error;
    left = left.slice(at + 1);
  }
  return undefined;
}

function addManifest(byPlugin, mp, sha, parsed) {
  if (!isObj(parsed)) return;
  const addAsset = (id, e) => {
    if (typeof id !== "string" || !id || !isObj(e)) return;
    const assets = isObj(e.assets) ? e.assets : isObj(e.files) ? e.files : null;
    if (assets) { if (!byPlugin.has(id)) byPlugin.set(id, []); byPlugin.get(id).push({ manifest: mp, trustedCommit: sha, assets }); }
  };
  if (Array.isArray(parsed.plugins)) for (const e of parsed.plugins) addAsset(e?.id, e);
  else if (isObj(parsed.plugins)) for (const [id, e] of Object.entries(parsed.plugins)) addAsset(id, e);
  if (Array.isArray(parsed.optional_plugins)) for (const e of parsed.optional_plugins) addAsset(e?.id, e);
}

async function loadManifests(git, maintainers, members = [], opts = {}) {
  if (!git) return { byPlugin: new Map(), error: "no-git" };
  const ctx = opts.context || { signatures: new Map() };
  if (ctx.manifests) return ctx.manifests;
  const cands = dedupePaths([...(opts.manifestPaths || []), ...DEFAULT_MANIFESTS]), hs = await resolveHeadState(git, ctx);
  const signers = await loadSigners(git, maintainers, members, { ...opts, context: ctx });
  const ck = `${authKey(maintainers, members)}\0${signersHash(signers)}\0${signers.compromised ? 1 : 0}\0${cands.join("\0")}`;
  const read = () => readManifests(git, cands, maintainers, members, { ...opts, context: ctx });
  try { return (ctx.manifests = await (hs ? readOnce(hs.manifestsCache, ck, read) : read())); }
  catch (e) { if (e?.manifests) return e.manifests; throw e; }
}

async function readManifests(git, cands, maintainers, members, opts) {
  const byPlugin = new Map(), loaded = [], skipped = [];
  let error = null, roster = false;
  for (const mp of cands) {
    const who = await authorship(git, mp, maintainers, members, null, opts);
    if (who.roster === true) roster = true;
    if (who.untracked) continue;
    if (!who.sha) { skipped.push({ path: mp, reason: "untrusted-manifest", login: who.login }); continue; }
    let text, parsed;
    try { text = await textAtCommit(git, who.sha, mp); } catch { error = { error: MANIFEST_UNREAD, path: mp, login: who.login }; break; }
    if (text === null) continue;
    try { parsed = JSON.parse(text); } catch { error = { error: "manifest-invalid", path: mp, login: who.login }; break; }
    addManifest(byPlugin, mp, who.sha, parsed);
    loaded.push({ path: mp, sha: who.sha, trusted: who.trusted });
  }
  const res = { byPlugin, loaded, skipped, ...(error || { error: null }), ...(roster ? { roster } : {}) };
  if (error?.error === MANIFEST_UNREAD) throw Object.assign(new Error(MANIFEST_UNREAD), { manifests: res });
  return res;
}

function assetOf(p, configDir = ".obsidian") {
  const pre = `${configDir}/plugins/`;
  if (typeof p !== "string" || !p.startsWith(pre)) return null;
  const rest = p.slice(pre.length), s = rest.indexOf("/");
  if (s <= 0 || s === rest.length - 1) return null;
  const asset = rest.slice(s + 1);
  return asset !== "data.json" ? { id: rest.slice(0, s), asset } : null;
}

const digestOf = b => (b == null ? null : { blob: gitBlobOid(b), sha256: sha256(b) });

function manifestFactsOf(manifests, part) {
  if (manifests.error) return { error: manifests.error, login: manifests.login || "" };
  const recs = manifests.byPlugin.get(part.id);
  if (!recs?.length) return { listed: false, expected: [], unlisted: false };
  const expected = recs.map(r => r.assets?.[part.asset]).filter(v => typeof v === "string" && v).map(h => h.toLowerCase());
  const unlisted = !expected.length && part.asset !== "agent.mjs" && recs.some(r => Object.keys(r.assets || {}).length > 0) && (BUILD_NAMES.has(part.asset) || BUILD_EXT.test(part.asset));
  return { listed: true, expected, unlisted };
}

async function versionsOf(git, p, opts = {}) {
  const hs = await resolveHeadState(git, opts.context || null), out = new Set();
  const raw = await git.text(["log", "--full-history", "-m", "--no-renames", "--raw", "--no-abbrev", "--format=", "-n", String(VERSIONS_MAX), headName(hs), "--", p], { ok: [0] });
  for (const l of raw.split("\n")) { const oid = /^:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [AM]\t/.exec(l)?.[1]; if (oid) out.add(oid.toLowerCase()); }
  return [...out];
}

async function headFactsOf(git, hs, p, hint) {
  const tree = hs ? await loadHeadTree(git, hs) : null;
  const viaBlob = async () => {
    const r = await git.run(["cat-file", "blob", `${headName(hs)}:${p}`], { ok: [0, 128] });
    return r.code === 0 ? { missing: false, hash: sha256(r.stdout) } : { missing: true, hash: "" };
  };
  if (!tree) return viaBlob();
  const e = tree.get(p);
  if (!e || e.type !== "blob") return { missing: true, hash: "" };
  if (e.mode === "120000" || !OID_RE.test(e.oid)) return viaBlob();
  if (hint?.blob === e.oid) { hs.blobSha256.set(e.oid, hint.sha256); return { missing: false, hash: hint.sha256 }; }
  if (hs.blobSha256.has(e.oid)) return { missing: false, hash: hs.blobSha256.get(e.oid) };
  const f = await viaBlob();
  if (f.missing) throw new Error(`git cat-file blob ${headName(hs)}:${p} failed`);
  hs.blobSha256.set(e.oid, f.hash);
  return f;
}

const headFacts = async (git, p, opts = {}) => headFactsOf(git, await resolveHeadState(git, opts.context || null), p, opts.diskHint || null);

function assetMismatch(manifest, hash) {
  if (!manifest?.listed) return "";
  if (manifest.expected.some(h => h !== hash)) return "manifest-mismatch";
  return manifest.unlisted && hash ? "unlisted-asset" : "";
}

function judgeArtifact(facts, disk, opts = {}) {
  if (!facts || facts.noGit) return { trusted: false, reason: "no-git", login: "", sha: null, untracked: false };
  const { who, head, manifest } = facts, checkWt = opts.checkWorktree !== false && !opts.allowWorktreeOverride;
  const res = (trusted, extra = {}) => ({ trusted, login: who.login, sha: who.sha, ...extra });
  const unt = (trusted, extra = {}) => ({ trusted, login: "", sha: null, untracked: true, ...extra });
  if (who.untracked) {
    if (manifest?.error) return unt(false, { reason: manifest.error, login: manifest.login || "" });
    if (manifest?.listed) {
      if (!disk) return unt(true, { deleted: true });
      const reason = assetMismatch(manifest, disk.sha256);
      if (reason) return unt(false, { reason });
      if (manifest.expected.length) return unt(true);
    }
    return opts.requireTracked ? unt(false, { reason: "untracked" }) : unt(true);
  }
  if (!who.trusted) return res(false, { reason: who.reason || "untrusted-commit", untracked: false });
  if (head.missing) return opts.checkWorktree !== false && disk ? res(false, { reason: "worktree-mismatch", expectedDeleted: true }) : res(true, { deleted: true });
  if (manifest?.error) return res(false, { reason: manifest.error, login: manifest.login || who.login });
  const dh = disk ? disk.sha256 : "";
  const reason = assetMismatch(manifest, head.hash);
  if (reason) return res(false, { reason });
  if (checkWt) return !disk ? res(false, { reason: "worktree-missing" }) : dh !== head.hash ? res(false, { reason: "worktree-mismatch" }) : res(true, { headHash: head.hash });
  return res(true, { headHash: head.hash });
}

async function listHeadPathsUnder(git, prefix, ctx = null) {
  if (!git || typeof prefix !== "string" || !prefix) return new Set();
  const clean = prefix.replace(/\/+$/, ""), hs = await resolveHeadState(git, ctx), tree = hs ? await loadHeadTree(git, hs) : null;
  if (tree) { const out = new Set(), slash = `${clean}/`; for (const f of tree.keys()) if (f === clean || f.startsWith(slash)) out.add(f); return out; }
  try { return new Set(await git.fields(["ls-tree", "-r", "-z", "--name-only", headName(hs), "--", clean], { ok: [0, 128] })); } catch { return new Set(); }
}

module.exports = {
  authorship, authorityOf, loadSigners, verifyCommitSignature, signedSinceExempt, normalizePin, pinKeyOf,
  normalizeFingerprint, signerFingerprints, principalBinds, signaturePrincipals, mergeCommitsAuthored, parseLog,
  maintainerChain, maintainerAuthority, loadManifests, headFacts, textAtCommit, newestUsable,
  MANIFEST_FILES, addManifest, assetMismatch, manifestFactsOf, assetOf, judgeArtifact, digestOf, listHeadPathsUnder, trustPrefixes, sha256,
  gitBlobOid, clearTrustCaches, readHeadOidSync, SYNC_LIST_MAX_BYTES, SYNC_LISTS_MAX_BYTES,
  TRUST_MEMO_FILE, TRUST_MEMO_SCHEMA, TRUST_RULES_VERSION, TRUST_MEMO_SAVE_DELAY_MS, TRUST_MEMO_TEXT_MAX_BYTES,
  TRUST_MEMO_TEXTS_MAX_BYTES, TRUST_MEMO_ENTRIES_MAX, emptyMemo, rosterDigest, serializeMemo, restoreMemo,
  changedPaths, configHistory, evictPaths, evictAuthority, evictRoster, versionsOf, UNVERIFIABLE_REASONS, OFF_LIST,
};
