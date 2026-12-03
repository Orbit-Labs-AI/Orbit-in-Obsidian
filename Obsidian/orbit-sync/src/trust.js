"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const nodePath = require("node:path");
const { loginOf, NOREPLY } = require("./login");

const FORMAT = "--format=%H%x00%P%x00%ae%x00%an";
const BATCH_LOG_FORMAT = "--format=%x1e%H%x1f%P%x1f%ae%x1f%an";
const DEFAULT_MANIFEST_PATHS = Object.freeze(["Tools/obsidian/collaboration-plugins.json", "Tools/obsidian/team-plugins.json"]);
const DEFAULT_SIGNERS_PATHS = Object.freeze(["Tools/obsidian/allowed_signers"]);
const PLUGIN_BUILD_EXT = /\.(?:[cm]?js|css)$/i;
const PLUGIN_BUILD_NAMES = new Set(["main.js", "manifest.json", "styles.css"]);
const OID_RE = /^[0-9a-f]{40}$/i;
const SYNC_LIST_MAX_BYTES = 1048576;
const SYNC_LISTS_MAX_BYTES = 64 * 1048576;

const SIGNATURE_LRU_MAX = 2048;
const HEAD_STATE_LRU_MAX = 2;
const SIGNATURE_LRU = new Map();
const HEAD_STATE_LRU = new Map();
const MISSING_BLOB = "missing";
const SIGNERS_VERSION_MAX_BYTES = 65536;
const SIGNERS_VERSIONS_MAX_BYTES = 16 * 1048576;
const SIGNERS_CANDIDATES_MAX = 12;
const FINGERPRINT_RE = /^SHA256:[A-Za-z0-9+/]{43}$/;
const SIGNER_KEY_RE = /(?:^|\s)((?:sk-)?(?:ssh-[a-z0-9]+|ecdsa-sha2-[a-z0-9]+)(?:@openssh\.com)?)\s+(AAAA[A-Za-z0-9+/]+={0,3})(?=\s|$)/;

function listAuthority(maintainers) {
  const list = (Array.isArray(maintainers) ? maintainers : []).filter(login => typeof login === "string" && login).map(login => login.toLowerCase());
  return Object.freeze({
    kind: "list",
    key: `list:${list.join(",")}`,
    maintainers: Object.freeze(list),
    roster: false,
    allows: commit => Boolean(commit?.login) && list.includes(commit.login),
  });
}

function authorityOf(maintainers) {
  if (maintainers && typeof maintainers === "object" && !Array.isArray(maintainers) && typeof maintainers.allows === "function") return maintainers;
  return listAuthority(maintainers);
}

function commitOf(sha, parentsText, email, name, members) {
  const parents = parentsText ? parentsText.split(" ").filter(Boolean) : [];
  return { sha, parents, email: String(email || "").trim(), login: loginOf(email, name, members, { strict: true }), mapped: !NOREPLY.test(String(email || "").trim()) };
}

const GOOD_SIGNATURE = /^Good "git" signature for (.+) with \S+ key \S+$/;

function signaturePrincipals(output) {
  return String(output || "").split(/\r?\n/).map(line => GOOD_SIGNATURE.exec(line.trim())?.[1] ?? null).filter(principal => principal !== null);
}

function principalBinds(principal, author) {
  if (typeof principal !== "string" || !principal || !author) return false;
  const email = String(author.email || "").trim().toLowerCase();
  const login = String(author.login || "").trim().toLowerCase();
  return principal.split(",").map(item => item.trim().toLowerCase()).filter(Boolean)
    .some(item => Boolean(email && item === email) || Boolean(login && (item === login || loginOf(item, "", [], { strict: true }) === login)));
}

function rosterUsed(...lists) {
  return lists.some(list => Array.isArray(list) && list.some(item => item?.mapped === true));
}

const sha256 = buffer => crypto.createHash("sha256").update(buffer).digest("hex");
const gitBlobOid = buffer => crypto.createHash("sha1").update(`blob ${buffer.length}\0`).update(buffer).digest("hex");

function lruGet(map, key) {
  if (!map.has(key)) return undefined;
  const val = map.get(key);
  map.delete(key);
  map.set(key, val);
  return val;
}

function lruSet(map, key, val, max) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

function clearTrustCaches() {
  SIGNATURE_LRU.clear();
  HEAD_STATE_LRU.clear();
}

function parse(text, members) {
  return String(text || "").split("\n").filter(Boolean).map(line => {
    const [sha, parentsStr, email, name] = line.split("\0");
    return commitOf(sha, parentsStr, email, name, members);
  });
}

async function history(git, path, members = []) {
  return parse(await git.text(["log", "--full-history", FORMAT, "--", path], { ok: [0] }), members);
}

function dedupeCasePaths(paths) {
  const seen = new Set(), out = [];
  for (const item of paths) {
    if (typeof item !== "string" || !item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key); out.push(item);
  }
  return out;
}

function activeSignersText(text) {
  const lines = String(text || "").split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith("#"));
  return lines.length ? `${lines.join("\n")}\n` : "";
}

function signersHashOf(signers) {
  if (!signers?.text) return "";
  if (!signers._hash) signers._hash = sha256(Buffer.from(signers.text, "utf8"));
  return signers._hash;
}

function authorityKeyOf(maintainers, members) {
  const memKey = Array.isArray(members) && members.length ? JSON.stringify(members) : "";
  return `${authorityOf(maintainers).key}\0${memKey}`;
}

function readHeadOidSync(cwd) {
  if (typeof cwd !== "string" || !cwd) return "";
  try {
    const dotGit = nodePath.join(cwd, ".git");
    const stat = fs.statSync(dotGit);
    if (!stat.isDirectory()) return "";
    const headRaw = fs.readFileSync(nodePath.join(dotGit, "HEAD"), "utf8").trim();
    if (OID_RE.test(headRaw)) return headRaw.toLowerCase();
    if (headRaw.startsWith("ref:")) {
      const refName = headRaw.slice(4).trim();
      if (!refName || refName.includes("..")) return "";
      const refFile = nodePath.join(dotGit, ...refName.split("/"));
      if (fs.existsSync(refFile)) {
        const refVal = fs.readFileSync(refFile, "utf8").trim();
        if (OID_RE.test(refVal)) return refVal.toLowerCase();
      }
      const packedFile = nodePath.join(dotGit, "packed-refs");
      if (fs.existsSync(packedFile)) {
        const packed = fs.readFileSync(packedFile, "utf8");
        for (const line of packed.split(/\r?\n/)) {
          if (!line || line.startsWith("#") || line.startsWith("^")) continue;
          const sp = line.indexOf(" ");
          if (sp === 40 && line.slice(41).trim() === refName && OID_RE.test(line.slice(0, 40))) {
            return line.slice(0, 40).toLowerCase();
          }
        }
      }
    }
  } catch {
    return "";
  }
  return "";
}

async function resolveHeadState(git, context = null) {
  if (!git || typeof git.text !== "function" || typeof git.run !== "function") return null;
  if (context && context.headState !== undefined) return context.headState;
  let headOid = context?.headOid || readHeadOidSync(git.cwd);
  if (!headOid) {
    try {
      const out = (await git.text(["rev-parse", "--verify", "HEAD"], { ok: [0, 128] })).trim();
      if (OID_RE.test(out)) headOid = out.toLowerCase();
    } catch { headOid = ""; }
  }
  if (!headOid) {
    if (context) context.headState = null;
    return null;
  }
  if (context) context.headOid = headOid;
  const repoId = typeof git.cwd === "string" && git.cwd ? git.cwd : "mem";
  const key = `${repoId}\0${headOid}`;
  let state = lruGet(HEAD_STATE_LRU, key);
  if (!state) {
    state = {
      headOid,
      treePromise: null,
      blobSha256: new Map(),
      blobBytes: new Map(),
      prefixLogs: new Map(),
      graphs: new Map(),
      chains: new Map(),
      signersCache: new Map(),
      manifestsCache: new Map(),
      authorshipCache: new Map(),
    };
    lruSet(HEAD_STATE_LRU, key, state, HEAD_STATE_LRU_MAX);
  }
  if (context) context.headState = state;
  return state;
}

async function loadHeadTree(git, headState) {
  if (!headState) return null;
  if (!headState.treePromise) {
    headState.treePromise = (async () => {
      try {
        const res = await git.run(["ls-tree", "-r", "-z", headState.headOid], { ok: [0] });
        const raw = res.stdout.toString("utf8");
        const map = new Map();
        for (const entry of raw.split("\0")) {
          if (!entry) continue;
          const tab = entry.indexOf("\t");
          if (tab <= 0) continue;
          const meta = entry.slice(0, tab).trim().split(/\s+/);
          const filePath = entry.slice(tab + 1);
          if (meta.length >= 3 && filePath) {
            map.set(filePath, { mode: meta[0], type: meta[1], oid: meta[2].toLowerCase() });
          }
        }
        return map;
      } catch {
        return null;
      }
    })();
  }
  return headState.treePromise;
}

function prefixDirsForOptions(options = {}) {
  const dirs = new Set([".obsidian", "Tools/obsidian", "tools/obsidian"]);
  if (typeof options.configDir === "string" && options.configDir) dirs.add(options.configDir.replace(/\/+$/, ""));
  for (const list of [options.signersPaths, options.manifestPaths]) {
    if (!Array.isArray(list)) continue;
    for (const p of list) {
      if (typeof p !== "string" || !p) continue;
      const slash = p.lastIndexOf("/");
      if (slash > 0) dirs.add(p.slice(0, slash));
    }
  }
  return [...dirs].filter(Boolean).sort();
}

function pathInPrefixes(path, prefixes) {
  for (const dir of prefixes) {
    if (path === dir || path.startsWith(`${dir}/`)) return true;
  }
  return false;
}

async function loadPrefixHistoryMap(git, headState, prefixes) {
  if (!headState || !prefixes.length) return null;
  const key = prefixes.join("\0");
  if (!headState.prefixLogs.has(key)) {
    headState.prefixLogs.set(key, (async () => {
      try {
        const raw = await git.text(
          ["log", "--full-history", "-m", "--root", "--no-renames", "-z", BATCH_LOG_FORMAT, "--name-only", headState.headOid, "--", ...prefixes],
          { ok: [0] }
        );
        const byPath = new Map();
        const seenByPath = new Map();
        for (const block of String(raw || "").split("\x1e")) {
          if (!block) continue;
          const nul = block.indexOf("\0");
          const header = nul >= 0 ? block.slice(0, nul) : block.trimEnd();
          const [sha, parentsStr, email, name] = header.split("\x1f");
          if (!sha) continue;
          const parents = parentsStr ? parentsStr.split(" ").filter(Boolean) : [];
          const rawCommit = { sha, parents, email: email || "", name: name || "" };
          if (nul < 0) continue;
          const rest = block.slice(nul + 1);
          for (const token of rest.split("\0")) {
            const p = token.replace(/^\r?\n/, "");
            if (!p) continue;
            let seen = seenByPath.get(p);
            if (!seen) { seen = new Set(); seenByPath.set(p, seen); }
            if (seen.has(sha)) continue;
            seen.add(sha);
            let list = byPath.get(p);
            if (!list) { list = []; byPath.set(p, list); }
            list.push(rawCommit);
          }
        }
        return byPath;
      } catch {
        return null;
      }
    })());
  }
  return headState.prefixLogs.get(key);
}

async function historyForPath(git, path, members, headState, options = {}) {
  const prefixes = prefixDirsForOptions(options);
  if (headState && pathInPrefixes(path, prefixes)) {
    const byPath = await loadPrefixHistoryMap(git, headState, prefixes);
    if (byPath) {
      const rawList = byPath.get(path) || [];
      return rawList.map(item => commitOf(item.sha, item.parents.join(" "), item.email, item.name, members));
    }
  }
  return history(git, path, members);
}

async function resolveBlobIds(git, specs) {
  if (!specs.length) return new Map();
  const res = await git.run(["cat-file", "--batch-check=%(objecttype) %(objectname)"], { input: `${specs.join("\n")}\n`, ok: [0] });
  const lines = res.stdout.toString("utf8").split("\n"), map = new Map();
  for (let index = 0; index < specs.length; index++) {
    const line = (lines[index] || "").trim();
    if (!line || line.endsWith(" missing")) { map.set(specs[index], "missing"); continue; }
    const [type, oid] = line.split(" ");
    map.set(specs[index], type && oid ? `${type}:${oid}` : "missing");
  }
  return map;
}

async function classifyMergesAndBlobs(git, path, commits, headTreeEntry = null) {
  const passThrough = new Set(), mergeAuthored = new Set();
  if (commits.length === 1 && (commits[0].parents?.length || 0) <= 1 && headTreeEntry?.type === "blob" && OID_RE.test(headTreeEntry.oid)) {
    const blobTag = `blob:${headTreeEntry.oid}`;
    const ids = new Map([[`HEAD:${path}`, blobTag], [`${commits[0].sha}:${path}`, blobTag]]);
    return { ids, passThrough, mergeAuthored };
  }
  const querySet = new Set([`HEAD:${path}`]);
  const merges = [];
  for (const item of commits) {
    querySet.add(`${item.sha}:${path}`);
    if ((item.parents?.length || 0) > 1) {
      merges.push(item);
      for (const parent of item.parents) querySet.add(`${parent}:${path}`);
    }
  }
  let ids;
  try { ids = await resolveBlobIds(git, [...querySet]); } catch { return { ids: new Map(), passThrough, mergeAuthored }; }
  for (const item of merges) {
    const ownId = ids.get(`${item.sha}:${path}`);
    if (!ownId) continue;
    if (item.parents.some(parent => ids.get(`${parent}:${path}`) === ownId)) passThrough.add(item.sha);
    else mergeAuthored.add(item.sha);
  }
  return { ids, passThrough, mergeAuthored };
}

async function hasUnsupersededBlob(git, differingShas, matchingShas) {
  if (!differingShas.length) return false;
  if (!matchingShas.length) return true;
  const spec = `${[...differingShas, ...matchingShas.map(sha => `^${sha}`)].join("\n")}\n`;
  const out = await git.text(["rev-list", "--max-count=1", "--stdin"], { input: spec, ok: [0] });
  return Boolean(out.trim());
}

async function mergeCommitsAuthored(git, path, mergeShas) {
  if (!mergeShas.length) return new Set();
  return (await classifyMergesAndBlobs(git, path, mergeShas)).mergeAuthored;
}

async function loadHistoryGraph(git, headState, prefixes) {
  if (!headState || !prefixes.length) return null;
  const key = prefixes.join("\0");
  if (!headState.graphs.has(key)) {
    const pending = (async () => {
      const text = await git.text(["rev-list", "--full-history", "--topo-order", "--parents", headState.headOid, "--", ...prefixes], { ok: [0] });
      const parents = new Map(), newestFirst = [];
      for (const line of text.split("\n")) {
        const ids = line.trim().split(" ").filter(id => OID_RE.test(id)).map(id => id.toLowerCase());
        if (!ids.length || parents.has(ids[0])) continue;
        parents.set(ids[0], ids.slice(1));
        newestFirst.push(ids[0]);
      }
      return { parents, order: newestFirst.slice().reverse(), tip: newestFirst[0] || null };
    })();
    headState.graphs.set(key, pending);
    pending.catch(() => { if (headState.graphs.get(key) === pending) headState.graphs.delete(key); });
  }
  return headState.graphs.get(key);
}

async function readBlobTexts(git, oids) {
  const texts = new Map();
  const wanted = [...new Set(oids.filter(oid => OID_RE.test(oid)).map(oid => oid.toLowerCase()))];
  if (!wanted.length) return texts;
  const out = (await git.run(["cat-file", "--batch"], { input: `${wanted.join("\n")}\n`, ok: [0] })).stdout;
  let offset = 0;
  for (let index = 0; index < wanted.length; index++) {
    const newline = out.indexOf(0x0a, offset);
    if (newline < 0) break;
    const header = out.toString("utf8", offset, newline).trim().split(" ");
    offset = newline + 1;
    if (header[1] === "missing" || header.length < 3) continue;
    const size = Number(header[2]);
    if (!Number.isInteger(size) || size < 0 || offset + size > out.length) break;
    if (header[1] === "blob") texts.set(wanted[index], out.toString("utf8", offset, offset + size));
    offset += size + 1;
  }
  return texts;
}

async function blobSizes(git, oids) {
  const sizes = new Map();
  const wanted = [...new Set(oids.filter(oid => OID_RE.test(oid)).map(oid => oid.toLowerCase()))];
  if (!wanted.length) return sizes;
  const lines = (await git.text(["cat-file", "--batch-check"], { input: `${wanted.join("\n")}\n`, ok: [0] })).split("\n");
  for (let index = 0; index < wanted.length; index++) {
    const [, type, size] = (lines[index] || "").trim().split(" ");
    if (type === "blob" && /^\d+$/.test(size || "")) sizes.set(wanted[index], Number(size));
  }
  return sizes;
}

async function readNamedLists(git, commits, { decisive, oidOf, loginAt, parse }) {
  const sizes = await blobSizes(git, commits.map(oidOf));
  const lists = new Map(), named = new Set();
  let waiting = commits.filter(raw => sizes.get(oidOf(raw)) <= SYNC_LIST_MAX_BYTES);
  let wanted = waiting.filter(raw => decisive.has(raw.sha.toLowerCase())), total = 0;
  while (wanted.length) {
    const oids = [...new Set(wanted.map(oidOf))].filter(oid => !lists.has(oid));
    total += oids.reduce((sum, oid) => sum + sizes.get(oid), 0);
    if (total > SYNC_LISTS_MAX_BYTES) throw new Error(`The versions of sync.json to read exceed ${SYNC_LISTS_MAX_BYTES} bytes.`);
    for (const [oid, text] of await readBlobTexts(git, oids)) {
      const list = parse(text);
      lists.set(oid, list);
      for (const login of list || []) named.add(login);
    }
    const read = new Set(wanted);
    waiting = waiting.filter(raw => !read.has(raw));
    wanted = waiting.filter(raw => named.has(loginAt(raw)));
  }
  return lists;
}

function lenientMaintainers(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (raw.maintainers === undefined) return [];
  return Array.isArray(raw.maintainers) && raw.maintainers.every(login => typeof login === "string") ? raw.maintainers.map(login => login.toLowerCase()) : null;
}

function ancestorsOf(graph, start) {
  const found = new Set();
  const stack = start && graph.parents.has(start) ? [start] : [];
  while (stack.length) {
    const sha = stack.pop();
    if (found.has(sha)) continue;
    found.add(sha);
    for (const parent of graph.parents.get(sha) || []) if (!found.has(parent)) stack.push(parent);
  }
  return found;
}

function intersectLists(lists) {
  if (!lists.length) return null;
  return lists.slice(1).reduce((kept, list) => kept.filter(login => list.includes(login)), [...lists[0]]);
}

function emptyChain(error, cause = null) {
  return Object.freeze({
    kind: "chain", key: `chain-error:${error}`, error, cause: cause ? String(cause?.message || cause) : "", maintainers: Object.freeze([]),
    versions: Object.freeze([]), headTrusted: false, roster: false, ambiguous: false, allows: () => false,
  });
}

async function maintainerChain(git, options = {}) {
  const context = options.context || { signatures: new Map() };
  const headState = await resolveHeadState(git, context);
  const syncPaths = [...new Set((options.syncPaths || []).filter(path => typeof path === "string" && path))];
  const members = Array.isArray(options.members) ? options.members : [];
  const anchor = Array.isArray(options.anchor) ? options.anchor.map(login => String(login).toLowerCase()) : null;
  const signers = options.signers?.active ? options.signers : null;
  if (!headState) return emptyChain("no-head");
  if (!syncPaths.length) return emptyChain("no-path");
  const key = [syncPaths.join("\0"), members.length ? JSON.stringify(members) : "", anchor ? anchor.join(",") : "-",
    signers ? `${signers.compromised ? 1 : 0}:${(signers.roots || []).join(",")}:${signersHashOf(signers)}` : ""].join("\x1f");
  if (!headState.chains.has(key)) {
    const pending = buildMaintainerChain(git, headState, { ...options, syncPaths, members, anchor, signers, context })
      .catch(error => emptyChain("unreadable", error));
    headState.chains.set(key, pending);
    pending.then(chain => { if (chain.error && headState.chains.get(key) === pending) headState.chains.delete(key); });
  }
  return headState.chains.get(key);
}

async function buildMaintainerChain(git, headState, options) {
  const { syncPaths, members, anchor, signers, context } = options;
  const parseList = typeof options.parseMaintainers === "function" ? options.parseMaintainers : lenientMaintainers;
  const prefixes = prefixDirsForOptions(options);
  const graph = await loadHistoryGraph(git, headState, prefixes);
  const byPath = await loadPrefixHistoryMap(git, headState, prefixes);
  if (!graph || !byPath) return emptyChain("unreadable");
  const touching = new Map();
  for (const path of syncPaths) for (const raw of byPath.get(path) || []) if (!touching.has(raw.sha.toLowerCase())) touching.set(raw.sha.toLowerCase(), raw);
  const specs = new Set();
  for (const raw of touching.values()) for (const sha of [raw.sha, ...raw.parents]) for (const path of syncPaths) specs.add(`${sha}:${path}`);
  const ids = specs.size ? await resolveBlobIds(git, [...specs]) : new Map();
  const blobAt = sha => {
    for (const path of syncPaths) { const id = ids.get(`${sha}:${path}`); if (id && id !== MISSING_BLOB) return id; }
    return MISSING_BLOB;
  };
  const loginAt = raw => loginOf(raw.email, raw.name, members, { strict: true });
  const isMerge = raw => (raw.parents?.length || 0) > 1;

  const syncBefore = new Map();
  for (const sha of graph.order) {
    const parents = graph.parents.get(sha) || [];
    syncBefore.set(sha, parents.some(parent => syncBefore.get(parent) || touching.has(parent)));
  }
  const beforeActivation = signers ? exemptOf(graph, signers.roots) : new Set();
  const needsSignature = sha => Boolean(signers) && !beforeActivation.has(sha);
  const signatureShas = [...touching.keys()].filter(needsSignature);
  const signatures = signatureShas.length && signers && !signers.compromised && signers.text
    ? await verifyCommitSignaturesBatch(git, signatureShas, signers, context, sha => { const raw = touching.get(sha); return raw ? { email: raw.email, login: loginAt(raw) } : null; })
    : new Map();
  const signed = sha => !needsSignature(sha) || signatures.get(sha) === true;
  const geneses = graph.order.filter(sha => {
    const raw = touching.get(sha);
    return raw && !isMerge(raw) && !syncBefore.get(sha) && blobAt(sha).startsWith("blob:") && signed(sha);
  });
  const decisive = new Set(geneses.length === 1 ? geneses : geneses.filter(sha => anchor?.includes(loginAt(touching.get(sha)))));
  const oidOf = raw => { const id = blobAt(raw.sha); return id.startsWith("blob:") ? id.slice(5).toLowerCase() : ""; };
  const parse = text => { const list = parseList(text); return Array.isArray(list) ? list.map(login => String(login).toLowerCase()) : null; };
  const lists = await readNamedLists(git, [...touching.values()].filter(raw => signed(raw.sha.toLowerCase())), { decisive, oidOf, loginAt, parse });
  const listOfBlob = id => (id.startsWith("blob:") ? lists.get(id.slice(5).toLowerCase()) || null : null);
  const selfNamed = sha => {
    const raw = touching.get(sha), login = loginAt(raw), list = listOfBlob(blobAt(sha));
    return Boolean(login) && Array.isArray(list) && list.includes(login) && signed(sha);
  };
  const named = geneses.filter(selfNamed);
  const accepted = geneses.length === 1 ? named : named.filter(sha => anchor?.includes(loginAt(touching.get(sha))));
  const genesis = accepted.length === 1 ? accepted[0] : null;
  const adopted = genesis ? ancestorsOf(graph, genesis) : new Set();
  const adoptedList = genesis ? listOfBlob(blobAt(genesis)) || [] : null;

  const versions = [], seenOf = new Map(), beforeOf = new Map(), blobOf = new Map(), allowed = new Set();
  const noVersions = new Set(), maximalOf = new WeakMap();
  const maximal = seen => {
    if (!maximalOf.has(seen)) {
      const list = [...seen];
      maximalOf.set(seen, list.filter(index => !list.some(other => other !== index && versions[other].ancestors.has(index))));
    }
    return maximalOf.get(seen);
  };
  const listOfSet = indices => intersectLists(indices.map(index => versions[index].maintainers));
  const addVersion = (sha, blob, maintainers, ancestors) => {
    versions.push({ index: versions.length, sha, blob, maintainers: Object.freeze([...maintainers]), ancestors });
    return versions.length - 1;
  };
  const unionOf = parents => {
    const sets = parents.map(parent => seenOf.get(parent) || noVersions).filter(set => set.size);
    if (sets.length <= 1) return sets[0] || noVersions;
    const union = new Set();
    for (const set of sets) for (const index of set) union.add(index);
    return union;
  };
  for (const sha of graph.order) {
    const parents = graph.parents.get(sha) || [];
    const parentSeen = unionOf(parents);
    const inForce = maximal(parentSeen);
    const raw = touching.get(sha);
    const blob = raw ? blobAt(sha) : (parents.length ? blobOf.get(parents[0]) ?? MISSING_BLOB : MISSING_BLOB);
    const beforeList = inForce.length ? listOfSet(inForce) : (adopted.has(sha) && sha !== genesis ? adoptedList : null);
    beforeOf.set(sha, beforeList || []);
    blobOf.set(sha, blob);
    let seen = parentSeen;
    if (sha === genesis) {
      seen = new Set([...parentSeen, addVersion(sha, blob, adoptedList, new Set(parentSeen))]);
      allowed.add(sha);
    } else if (raw && !(inForce.length && inForce.every(index => versions[index].blob === blob))) {
      const login = loginAt(raw);
      if (beforeList && login && beforeList.includes(login) && signed(sha)) {
        seen = new Set([...parentSeen, addVersion(sha, blob, listOfBlob(blob) || beforeList, new Set(parentSeen))]);
        allowed.add(sha);
      }
    }
    seenOf.set(sha, seen);
  }
  const tipForce = graph.tip ? maximal(seenOf.get(graph.tip) || new Set()) : [];
  const headList = tipForce.length ? listOfSet(tipForce) : [];
  const headBlob = graph.tip ? blobOf.get(graph.tip) : MISSING_BLOB;
  const digest = sha256(Buffer.from(JSON.stringify([genesis, versions.map(version => [version.sha, version.maintainers])]), "utf8"));
  return Object.freeze({
    kind: "chain",
    key: `chain:${digest}`,
    error: null,
    maintainers: Object.freeze(headList),
    versions: Object.freeze(versions.map(version => Object.freeze({ sha: version.sha, maintainers: version.maintainers }))),
    headTrusted: tipForce.length > 0 && tipForce.every(index => versions[index].blob === headBlob),
    roster: rosterUsed([...touching.values()].map(raw => commitOf(raw.sha, raw.parents.join(" "), raw.email, raw.name, members))),
    ambiguous: geneses.length > 1 && !genesis,
    allows: commit => {
      const sha = typeof commit?.sha === "string" ? commit.sha.toLowerCase() : "";
      if (allowed.has(sha)) return true;
      if (!commit?.login) return false;
      const list = beforeOf.get(sha);
      return (list === undefined ? headList : list).includes(commit.login);
    },
  });
}

async function maintainerAuthority(git, options = {}) {
  const context = options.context || { signatures: new Map() };
  const first = await maintainerChain(git, { ...options, context, signers: null });
  if (first.error) return first;
  const signers = await loadSigners(git, first, options.members || [], { ...options, context });
  if (!signers.active) return first;
  return maintainerChain(git, { ...options, context, signers });
}

async function withSignersFile(signers, fn) {
  const dir = await fs.promises.mkdtemp(nodePath.join(os.tmpdir(), "orbit-sync-sig-"));
  const file = nodePath.join(dir, "allowed_signers");
  try {
    await fs.promises.writeFile(file, signers.text, { mode: 0o600 });
    return await fn(file);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function signaturePrincipal(git, sha, signers, context = null, signersFile = null) {
  const sHash = signersHashOf(signers);
  const lruKey = sHash && OID_RE.test(sha) ? `${sHash}\0${sha.toLowerCase()}` : "";
  if (lruKey) {
    const cached = lruGet(SIGNATURE_LRU, lruKey);
    if (cached !== undefined) {
      context?.signatures?.set(sha, cached);
      return cached;
    }
  }
  if (context?.signatures?.has(sha)) return context.signatures.get(sha);
  const verifyWith = async file => {
    try {
      const res = await git.run(["-c", "gpg.format=ssh", "-c", `gpg.ssh.allowedSignersFile=${file}`, "verify-commit", sha], { ok: [0, 1] });
      return res.code === 0 ? signaturePrincipals(`${res.stderr || ""}\n${res.stdout || ""}`)[0] ?? null : null;
    } catch { return null; }
  };
  const principal = signersFile ? await verifyWith(signersFile) : await withSignersFile(signers, verifyWith);
  if (lruKey) lruSet(SIGNATURE_LRU, lruKey, principal, SIGNATURE_LRU_MAX);
  context?.signatures?.set(sha, principal);
  return principal;
}

async function verifyCommitSignature(git, sha, signers, context = null, signersFile = null, author = null) {
  if (!signers?.active) return true;
  if (signers.compromised || !signers.text) return false;
  return principalBinds(await signaturePrincipal(git, sha, signers, context, signersFile), author);
}

async function signaturePrincipalsBatch(git, shas, signers, context = null) {
  const principals = new Map();
  const sHash = signersHashOf(signers);
  const uncached = [];
  for (const sha of new Set(shas)) {
    const lruKey = sHash && OID_RE.test(sha) ? `${sHash}\0${sha.toLowerCase()}` : "";
    const hit = lruKey ? lruGet(SIGNATURE_LRU, lruKey) : undefined;
    if (hit !== undefined) {
      principals.set(sha, hit);
      context?.signatures?.set(sha, hit);
    } else if (context?.signatures?.has(sha)) {
      principals.set(sha, context.signatures.get(sha));
    } else {
      uncached.push(sha);
    }
  }
  if (!uncached.length) return principals;
  await withSignersFile(signers, async file => {
    if (uncached.length > 1) {
      try {
        const res = await git.run(["-c", "gpg.format=ssh", "-c", `gpg.ssh.allowedSignersFile=${file}`, "verify-commit", ...uncached], { ok: [0, 1] });
        const found = res.code === 0 ? signaturePrincipals(`${res.stderr || ""}\n${res.stdout || ""}`) : [];
        if (found.length === uncached.length) {
          uncached.forEach((sha, index) => {
            const lruKey = sHash && OID_RE.test(sha) ? `${sHash}\0${sha.toLowerCase()}` : "";
            if (lruKey) lruSet(SIGNATURE_LRU, lruKey, found[index], SIGNATURE_LRU_MAX);
            context?.signatures?.set(sha, found[index]);
            principals.set(sha, found[index]);
          });
          return;
        }
      } catch {
      }
    }
    for (const sha of uncached) principals.set(sha, await signaturePrincipal(git, sha, signers, context, file));
  });
  return principals;
}

async function verifyCommitSignaturesBatch(git, shas, signers, context = null, authorOf = () => null) {
  const results = new Map();
  if (!signers?.active) {
    for (const sha of shas) results.set(sha, true);
    return results;
  }
  if (signers.compromised || !signers.text || !shas.length) {
    for (const sha of shas) results.set(sha, false);
    return results;
  }
  const principals = await signaturePrincipalsBatch(git, shas, signers, context);
  for (const sha of shas) results.set(sha, principalBinds(principals.get(sha) ?? null, authorOf(sha)));
  return results;
}

function keyFingerprint(blob) {
  return `SHA256:${crypto.createHash("sha256").update(Buffer.from(blob, "base64")).digest("base64").replace(/=+$/, "")}`;
}

function signerKeys(text) {
  const keys = [];
  for (const line of activeSignersText(text).split("\n")) {
    const match = SIGNER_KEY_RE.exec(line);
    if (match) keys.push({ line: `${line}\n`, fingerprint: keyFingerprint(match[2]) });
  }
  return keys;
}

function signerFingerprints(text) {
  return [...new Set(signerKeys(text).map(key => key.fingerprint))].sort();
}

function normalizeFingerprint(value) {
  const bare = String(value || "").trim().replace(/^sha256:/i, "");
  return FINGERPRINT_RE.test(`SHA256:${bare}`) ? `SHA256:${bare}` : "";
}

function normalizePin(pin) {
  if (!pin || typeof pin !== "object" || Array.isArray(pin)) return null;
  if (pin.unreadable === true) return Object.freeze({ root: "", commit: "", fingerprints: Object.freeze([]), unreadable: true });
  const commit = OID_RE.test(String(pin.commit || "")) ? String(pin.commit).toLowerCase() : "";
  const root = commit && OID_RE.test(String(pin.root || "")) ? String(pin.root).toLowerCase() : commit;
  const fingerprints = [...new Set((Array.isArray(pin.fingerprints) ? pin.fingerprints : []).map(normalizeFingerprint).filter(Boolean))].sort();
  if (!commit && !fingerprints.length) return null;
  return Object.freeze({ root, commit, fingerprints: Object.freeze(fingerprints), unreadable: false });
}

function pinKeyOf(pin) {
  return pin ? `${pin.unreadable ? "!" : ""}${pin.root}:${pin.commit}:${pin.fingerprints.join(",")}` : "-";
}

function exemptOf(graph, roots) {
  const present = (Array.isArray(roots) ? roots : []).map(root => String(root).toLowerCase()).filter(root => graph?.parents.has(root));
  if (!present.length) return new Set();
  const [first, ...rest] = present.map(root => ancestorsOf(graph, root));
  return new Set([...first].filter(sha => rest.every(set => set.has(sha))));
}

function signersResult(fields = {}) {
  return { active: false, compromised: false, ambiguous: false, state: "inactive", text: "", path: null, since: null, roots: [], ignored: [], pin: null, how: "", fingerprints: [], candidates: [], basis: "-", ...fields };
}

async function signerVersionTexts(git, path, ordered) {
  const specs = ordered.map(commit => `${commit.sha}:${path}`);
  const ids = await resolveBlobIds(git, specs);
  const oidOf = commit => { const id = ids.get(`${commit.sha}:${path}`) || MISSING_BLOB; return id.startsWith("blob:") ? id.slice(5).toLowerCase() : ""; };
  const sizes = await blobSizes(git, ordered.map(oidOf).filter(Boolean));
  const wanted = new Set();
  let total = 0;
  for (const commit of ordered) {
    const oid = oidOf(commit), size = sizes.get(oid);
    if (!oid || wanted.has(oid) || size === undefined || size > SIGNERS_VERSION_MAX_BYTES || total + size > SIGNERS_VERSIONS_MAX_BYTES) continue;
    total += size;
    wanted.add(oid);
  }
  const blobs = await readBlobTexts(git, [...wanted]);
  const texts = new Map();
  for (const commit of ordered) {
    const id = ids.get(`${commit.sha}:${path}`) || MISSING_BLOB, oid = oidOf(commit);
    if (id === MISSING_BLOB) texts.set(commit.sha, "");
    else if (oid && blobs.has(oid)) texts.set(commit.sha, activeSignersText(blobs.get(oid)));
  }
  return texts;
}

async function judgeSigners(git, graph, path, commits, headTreeEntry, { authority, pin, undecided }) {
  const { passThrough, mergeAuthored } = await classifyMergesAndBlobs(git, path, commits, headTreeEntry);
  const rank = new Map(graph.order.map((sha, index) => [sha, index]));
  const ordered = commits.filter(commit => !passThrough.has(commit.sha)).map(commit => ({ ...commit, sha: commit.sha.toLowerCase() }))
    .filter(commit => rank.has(commit.sha)).sort((a, b) => rank.get(a.sha) - rank.get(b.sha));
  const texts = await signerVersionTexts(git, path, ordered);
  const textOf = commit => (texts.has(commit.sha) ? texts.get(commit.sha) : null);
  const ancestry = new Map();
  const below = (sha, other) => {
    if (sha === other) return false;
    if (!ancestry.has(sha)) ancestry.set(sha, ancestorsOf(graph, sha));
    return ancestry.get(sha).has(other);
  };
  const mergeOk = commit => (commit.parents?.length || 0) <= 1 || mergeAuthored.has(commit.sha);
  const signedWith = async (commit, text) => Boolean(text) && verifyCommitSignature(git, commit.sha, { active: true, compromised: false, text }, null, null, commit);
  const minimal = list => list.filter(commit => !list.some(other => below(commit.sha, other.sha)));
  const keyed = ordered.filter(commit => textOf(commit));
  const trustedRoots = minimal(keyed.filter(commit => mergeOk(commit) && authority.allows(commit)));
  let start = null, how = "", state = "", choices = [];
  if (pin?.unreadable) {
    state = "missing";
  } else if (pin?.commit) {
    start = ordered.find(commit => commit.sha === pin.commit && textOf(commit) !== null) || null;
    if (start) how = "pinned"; else state = "missing";
  } else if (pin?.fingerprints.length) {
    const listing = keyed.filter(commit => { const listed = signerFingerprints(textOf(commit)); return pin.fingerprints.every(fingerprint => listed.includes(fingerprint)); });
    const proven = [];
    for (const commit of listing) {
      const own = signerKeys(textOf(commit)).filter(key => pin.fingerprints.includes(key.fingerprint)).map(key => key.line).join("");
      if (mergeOk(commit) && await signedWith(commit, own)) proven.push(commit);
    }
    const picked = minimal(proven.length ? proven : listing);
    if (picked.length === 1) { start = picked[0]; how = "advance"; }
    else if (keyed.length) { state = picked.length ? "ambiguous" : "unmatched"; choices = picked.length ? picked : minimal(keyed); }
  } else if (trustedRoots.length === 1 && !undecided) {
    start = trustedRoots[0];
    how = "first-use";
  } else if (trustedRoots.length > 1 || (undecided && keyed.length)) {
    state = "ambiguous";
    choices = trustedRoots.length ? trustedRoots : minimal(keyed);
  }
  if (!start) {
    const found = Boolean(state);
    return { found, state: state || "inactive", ordered, keyed, textOf, choices, steps: [], ignored: found ? [] : ordered.filter(commit => textOf(commit)).map(commit => commit.sha), roots: choices.map(commit => commit.sha) };
  }
  const steps = [start];
  let tip = start, keys = textOf(start);
  for (const commit of ordered.slice(ordered.indexOf(start) + 1)) {
    if (!below(commit.sha, tip.sha) || textOf(commit) === null || !mergeOk(commit) || !await signedWith(commit, keys)) continue;
    steps.push(commit);
    tip = commit;
    if (textOf(commit)) keys = textOf(commit);
  }
  const chained = new Set(steps.map(commit => commit.sha));
  const ignored = ordered.filter(commit => !chained.has(commit.sha) && !below(start.sha, commit.sha));
  const root = how === "pinned" && pin.root && (pin.root === start.sha || below(start.sha, pin.root)) ? pin.root : start.sha;
  return { found: true, state: "pinned", how, ordered, keyed, textOf, start, tip, steps, root, roots: [root], ignored: ignored.map(commit => commit.sha), offer: ignored.filter(commit => textOf(commit)) };
}

async function describeSignerCommits(git, commits, textOf) {
  const list = commits.slice(0, SIGNERS_CANDIDATES_MAX);
  if (!list.length) return [];
  const details = new Map();
  try {
    const out = await git.text(["log", "--no-walk=unsorted", "--format=%H%x00%an%x00%aI", ...list.map(commit => commit.sha)], { ok: [0] });
    for (const line of out.split("\n")) {
      const [sha, name, date] = line.split("\0");
      if (sha && OID_RE.test(sha.trim())) details.set(sha.trim().toLowerCase(), { name: name || "", date: date || "" });
    }
  } catch {}
  return list.map(commit => ({ commit: commit.sha, author: details.get(commit.sha)?.name || commit.login || "", login: commit.login || "", date: details.get(commit.sha)?.date || "", fingerprints: signerFingerprints(textOf(commit) || "") }));
}

async function loadSigners(git, maintainers, members = [], options = {}) {
  const context = options.context;
  if (context?.signers !== undefined) return context.signers;
  const authority = authorityOf(maintainers);
  const pin = normalizePin(options.pin);
  const undecided = Boolean(maintainers?.ambiguous);
  const candidates = dedupeCasePaths([...(options.signersPaths || []), ...DEFAULT_SIGNERS_PATHS]);
  const headState = await resolveHeadState(git, context);
  const cacheKey = `${authorityKeyOf(authority, members)}\0${undecided ? 1 : 0}\0${pinKeyOf(pin)}\0${candidates.join("\0")}`;
  if (headState?.signersCache.has(cacheKey)) {
    const cached = headState.signersCache.get(cacheKey);
    if (context) context.signers = cached;
    return cached;
  }
  const headTree = headState ? await loadHeadTree(git, headState) : null;
  let graph = null;
  try { graph = headState ? await loadHistoryGraph(git, headState, prefixDirsForOptions(options)) : null; } catch { graph = null; }
  const basis = pinKeyOf(pin);
  let result = signersResult({ basis, pin: pin && !pin.unreadable && !pin.commit ? { root: "", commit: "", fingerprints: [...pin.fingerprints] } : null });
  for (const path of candidates) {
    let commits;
    try { commits = await historyForPath(git, path, members, headState, options); } catch { commits = []; }
    if (!commits.length) continue;
    if (!graph) { result = signersResult({ basis, active: true, compromised: true, state: "unreadable", path }); break; }
    let judged;
    try { judged = await judgeSigners(git, graph, path, commits, headTree?.get(path), { authority, pin, undecided }); }
    catch { result = signersResult({ basis, active: true, compromised: true, state: "unreadable", path }); break; }
    if (judged.state === "pinned") {
      const text = judged.textOf(judged.tip) || "";
      result = signersResult({
        basis, active: Boolean(text), state: "pinned", how: judged.how, text, path, since: judged.root, roots: judged.roots, ignored: judged.ignored,
        pin: { root: judged.root, commit: judged.tip.sha, fingerprints: signerFingerprints(text) }, fingerprints: signerFingerprints(text),
        candidates: await describeSignerCommits(git, judged.offer, judged.textOf),
      });
      break;
    }
    if (judged.found) {
      result = signersResult({
        basis, active: true, ambiguous: true, state: judged.state, path, roots: judged.roots, pin: result.pin,
        candidates: await describeSignerCommits(git, judged.choices, judged.textOf),
      });
      break;
    }
    if (judged.ignored.length && !result.ignored.length) result = { ...result, ignored: judged.ignored, path };
  }
  signersHashOf(result);
  headState?.signersCache.set(cacheKey, result);
  if (context) context.signers = result;
  return result;
}

async function checkCommitsTrust(git, path, maintainers, members, commits, signers, context = null, headTreeEntry = null, exempt = null) {
  if (!commits.length) return { trusted: true, login: "", sha: null, untracked: true };
  const authority = authorityOf(maintainers);
  const settle = (result, ...lists) => (rosterUsed(commits, ...lists) ? { ...result, roster: true } : result);
  const { ids, passThrough, mergeAuthored } = await classifyMergesAndBlobs(git, path, commits, headTreeEntry);
  const candidates = commits.filter(item => authority.allows(item) && ((item.parents?.length || 0) <= 1 || mergeAuthored.has(item.sha)));
  let own = candidates;
  if (signers?.active && candidates.length) {
    if (signers.compromised || !signers.text) {
      own = [];
    } else {
      const before = item => Boolean(exempt?.has(item.sha.toLowerCase()));
      const due = candidates.filter(item => !before(item));
      const bySha = new Map(due.map(item => [item.sha, item]));
      const verifiedMap = due.length ? await verifyCommitSignaturesBatch(git, due.map(item => item.sha), signers, context, sha => bySha.get(sha) || null) : new Map();
      own = candidates.filter(item => before(item) || verifiedMap.get(item.sha) === true);
    }
  }
  const ownSet = new Set(own.map(item => item.sha));
  if (!own.length) {
    const other = commits.find(item => !ownSet.has(item.sha));
    return settle({ trusted: false, login: (other || commits[0])?.login || "", sha: null });
  }
  let looseRaw = [];
  if (commits.some(item => !ownSet.has(item.sha))) {
    const ownShas = own.map(item => item.sha);
    const looseText = ownShas.length > 200
      ? await git.text(["log", "--full-history", FORMAT, "--stdin", "--", path], { input: `${["HEAD", ...ownShas.map(sha => `^${sha}`)].join("\n")}\n`, ok: [0] })
      : await git.text(["log", "--full-history", FORMAT, "HEAD", "--not", ...ownShas, "--", path], { ok: [0] });
    looseRaw = parse(looseText, members).filter(item => !ownSet.has(item.sha));
    const seen = new Set(commits.map(item => item.sha));
    const extraMerges = looseRaw.filter(item => (item.parents?.length || 0) > 1 && !seen.has(item.sha));
    if (extraMerges.length) {
      const extra = await classifyMergesAndBlobs(git, path, extraMerges);
      for (const sha of extra.passThrough) passThrough.add(sha);
      for (const [k, v] of extra.ids) if (!ids.has(k)) ids.set(k, v);
    }
    const loose = looseRaw.filter(item => !passThrough.has(item.sha));
    if (loose.length) {
      const nonMaintainer = loose.find(item => !authority.allows(item));
      return settle({ trusted: false, login: (nonMaintainer || loose[0]).login, sha: own[0].sha }, looseRaw);
    }
  }
  const headId = ids.get(`HEAD:${path}`);
  const matchingOwn = headId ? own.filter(item => ids.get(`${item.sha}:${path}`) === headId) : [];
  const differingOwn = headId ? own.filter(item => ids.get(`${item.sha}:${path}`) !== headId) : own;
  if (!matchingOwn.length || await hasUnsupersededBlob(git, differingOwn.map(item => item.sha), matchingOwn.map(item => item.sha))) {
    const blame = looseRaw.find(item => !authority.allows(item))
      || looseRaw[0]
      || commits.find(item => !authority.allows(item))
      || commits[0];
    return settle({ trusted: false, login: blame?.login || "", sha: own[0].sha }, looseRaw);
  }
  return settle({ trusted: true, login: matchingOwn[0].login, sha: matchingOwn[0].sha }, looseRaw);
}

async function signedSinceExempt(git, signers, context, options = {}) {
  if (!signers?.active || signers.compromised || !signers.roots?.length) return null;
  try {
    const headState = await resolveHeadState(git, context);
    const graph = headState ? await loadHistoryGraph(git, headState, prefixDirsForOptions(options)) : null;
    return graph ? exemptOf(graph, signers.roots) : null;
  } catch { return null; }
}

async function authorship(git, path, maintainers, members = [], list = null, options = {}) {
  if (!git) return { trusted: false, login: "", sha: null, noGit: true };
  const context = options.context || { signatures: new Map() };
  const headState = !list ? await resolveHeadState(git, context) : null;
  const signers = await loadSigners(git, maintainers, members, { ...options, context });
  const signersKey = `${signers.active ? 1 : 0}:${signers.compromised ? 1 : 0}:${signersHashOf(signers)}`;
  const cacheKey = !list && headState ? `${authorityKeyOf(maintainers, members)}\0${signersKey}\0${path}` : "";
  if (cacheKey && headState.authorshipCache.has(cacheKey)) {
    return headState.authorshipCache.get(cacheKey);
  }
  const headTree = !list && headState ? await loadHeadTree(git, headState) : null;
  const commits = list || await historyForPath(git, path, members, headState, options);
  if (!commits.length) {
    const untrackedRes = { trusted: true, login: "", sha: null, untracked: true };
    if (cacheKey) headState.authorshipCache.set(cacheKey, untrackedRes);
    return untrackedRes;
  }
  const res = await checkCommitsTrust(git, path, maintainers, members, commits, signers, context, headTree?.get(path), await signedSinceExempt(git, signers, context, options));
  if (cacheKey) headState.authorshipCache.set(cacheKey, res);
  return res;
}

async function textAtCommit(git, sha, path) {
  try { return (await git.run(["show", `${sha}:${path}`], { ok: [0] })).stdout.toString("utf8"); }
  catch (error) {
    let listed = null;
    try { listed = await git.text(["ls-tree", "-z", "--name-only", sha, "--", path], { ok: [0] }); } catch { listed = null; }
    if (listed === "") return null;
    throw error;
  }
}

function collectManifestAssets(parsed, manifestPath, trustedCommit, byPlugin) {
  if (!parsed || typeof parsed !== "object") return;
  const add = (id, entry) => {
    if (typeof id !== "string" || !id || !entry || typeof entry !== "object") return;
    const assets = (entry.assets && typeof entry.assets === "object" && !Array.isArray(entry.assets))
      ? entry.assets
      : (entry.files && typeof entry.files === "object" && !Array.isArray(entry.files))
        ? entry.files
        : null;
    if (!assets) return;
    if (!byPlugin.has(id)) byPlugin.set(id, []);
    byPlugin.get(id).push({ manifest: manifestPath, trustedCommit, assets });
  };
  if (Array.isArray(parsed.plugins)) for (const entry of parsed.plugins) add(entry?.id, entry);
  else if (parsed.plugins && typeof parsed.plugins === "object") for (const [id, entry] of Object.entries(parsed.plugins)) add(id, entry);
  if (Array.isArray(parsed.optional_plugins)) for (const entry of parsed.optional_plugins) add(entry?.id, entry);
}

async function loadManifests(git, maintainers, members = [], options = {}) {
  if (!git) return { byPlugin: new Map(), error: "no-git" };
  const context = options.context || { signatures: new Map() };
  if (context.manifests) return context.manifests;
  const candidates = dedupeCasePaths([...(options.manifestPaths || []), ...DEFAULT_MANIFEST_PATHS]);
  const headState = await resolveHeadState(git, context);
  const signers = await loadSigners(git, maintainers, members, { ...options, context });
  const cacheKey = `${authorityKeyOf(maintainers, members)}\0${signersHashOf(signers)}\0${signers.compromised ? 1 : 0}\0${candidates.join("\0")}`;
  if (headState?.manifestsCache.has(cacheKey)) {
    const cached = headState.manifestsCache.get(cacheKey);
    context.manifests = cached;
    return cached;
  }
  const byPlugin = new Map(), loaded = [], skipped = [];
  let error = null, roster = false;
  for (const manifestPath of candidates) {
    const who = await authorship(git, manifestPath, maintainers, members, null, { ...options, context });
    if (who.roster === true) roster = true;
    if (who.untracked) continue;
    if (!who.sha) { skipped.push({ path: manifestPath, reason: "untrusted-manifest", login: who.login }); continue; }
    let text;
    try { text = await textAtCommit(git, who.sha, manifestPath); }
    catch { error = { error: "manifest-read-failed", path: manifestPath, login: who.login }; break; }
    if (text === null) continue;
    let parsed;
    try { parsed = JSON.parse(text); } catch { error = { error: "manifest-invalid", path: manifestPath, login: who.login }; break; }
    collectManifestAssets(parsed, manifestPath, who.sha, byPlugin);
    loaded.push({ path: manifestPath, sha: who.sha, trusted: who.trusted });
  }
  const result = { byPlugin, loaded, skipped, ...(error || { error: null }), ...(roster ? { roster } : {}) };
  headState?.manifestsCache.set(cacheKey, result);
  context.manifests = result;
  return result;
}

function pluginAssetParts(path, configDir = ".obsidian") {
  const prefix = `${configDir}/plugins/`;
  if (typeof path !== "string" || !path.startsWith(prefix)) return null;
  const rest = path.slice(prefix.length), slash = rest.indexOf("/");
  if (slash <= 0 || slash === rest.length - 1) return null;
  return { id: rest.slice(0, slash), asset: rest.slice(slash + 1) };
}

async function readHeadBlob(git, path) {
  const res = await git.run(["cat-file", "blob", `HEAD:${path}`], { ok: [0, 128] });
  return res.code === 0 ? res.stdout : null;
}

async function readDiskBytes(git, path, readWorktree) {
  if (typeof readWorktree === "function") return readWorktree(path);
  if (!git?.cwd) return null;
  try { return await fs.promises.readFile(nodePath.join(git.cwd, ...path.split("/"))); }
  catch (error) { if (error?.code === "ENOENT") return null; throw error; }
}

async function verifyObsidianArtifact(git, path, maintainers, members = [], options = {}) {
  if (!git) return { trusted: false, reason: "no-git", login: "", sha: null, untracked: false };
  const checkWorktree = options.checkWorktree !== false;
  let disk;
  if (checkWorktree && typeof options.worktreeDigest === "function") disk = await options.worktreeDigest(path);
  else if (checkWorktree) disk = digestOf(await readDiskBytes(git, path, options.readWorktree));
  const facts = await artifactFacts(git, path, maintainers, members, { ...options, diskHint: disk || null });
  return judgeArtifact(facts, disk, options);
}

function digestOf(bytes) {
  return bytes === null || bytes === undefined ? null : { blob: gitBlobOid(bytes), sha256: sha256(bytes) };
}

function manifestFactsOf(manifests, part) {
  if (manifests.error) return { error: manifests.error, login: manifests.login || "" };
  const records = manifests.byPlugin.get(part.id);
  if (!records?.length) return { listed: false, expected: [], unlisted: false };
  const expected = records.map(item => item.assets?.[part.asset]).filter(v => typeof v === "string" && v).map(hex => hex.toLowerCase());
  const unlisted = !expected.length && part.asset !== "agent.mjs" && records.some(item => Object.keys(item.assets || {}).length > 0)
    && (PLUGIN_BUILD_NAMES.has(part.asset) || PLUGIN_BUILD_EXT.test(part.asset));
  return { listed: true, expected, unlisted };
}

async function headFactsOf(git, headState, path, hint) {
  const headTree = headState ? await loadHeadTree(git, headState) : null;
  const viaBlob = async () => {
    const bytes = await readHeadBlob(git, path);
    return bytes === null ? { missing: true, hash: "" } : { missing: false, hash: sha256(bytes) };
  };
  if (!headTree) return viaBlob();
  const entry = headTree.get(path);
  if (!entry || entry.type !== "blob") return { missing: true, hash: "" };
  if (entry.mode === "120000" || !OID_RE.test(entry.oid)) return viaBlob();
  if (hint && hint.blob === entry.oid) {
    headState.blobSha256.set(entry.oid, hint.sha256);
    return { missing: false, hash: hint.sha256 };
  }
  if (headState.blobSha256.has(entry.oid)) return { missing: false, hash: headState.blobSha256.get(entry.oid) };
  const facts = await viaBlob();
  if (!facts.missing) headState.blobSha256.set(entry.oid, facts.hash);
  return facts;
}

async function headFacts(git, path, options = {}) {
  const headState = await resolveHeadState(git, options.context || null);
  return headFactsOf(git, headState, path, options.diskHint || null);
}

function assetOf(path, configDir = ".obsidian") {
  const part = pluginAssetParts(path, configDir);
  return part && part.asset !== "data.json" ? part : null;
}

async function artifactFacts(git, path, maintainers, members = [], options = {}) {
  if (!git) return { noGit: true };
  const context = options.context || { signatures: new Map() };
  const headState = await resolveHeadState(git, context);
  const who = await authorship(git, path, maintainers, members, null, { ...options, context });
  const part = options.checkManifest !== false ? pluginAssetParts(path, options.configDir || ".obsidian") : null;
  const asset = part && part.asset !== "data.json" ? part : null;
  const manifestOf = async () => manifestFactsOf(await loadManifests(git, maintainers, members, { ...options, context }), asset);
  if (who.untracked) return { who, head: null, manifest: asset ? await manifestOf() : null };
  if (!who.trusted) return { who, head: null, manifest: null };
  const head = await headFactsOf(git, headState, path, options.diskHint || null);
  return { who, head, manifest: asset && !head.missing ? await manifestOf() : null };
}

function judgeArtifact(facts, disk, options = {}) {
  if (!facts || facts.noGit) return { trusted: false, reason: "no-git", login: "", sha: null, untracked: false };
  const { who, head, manifest } = facts;
  const checkWorktree = options.checkWorktree !== false;
  const override = Boolean(options.allowWorktreeOverride);
  if (who.untracked) {
    if (manifest) {
      if (manifest.error) return { trusted: false, reason: manifest.error, login: manifest.login || "", sha: null, untracked: true };
      if (manifest.listed) {
        if (!disk) return { trusted: true, deleted: true, login: "", sha: null, untracked: true };
        if (manifest.expected.length) {
          if (manifest.expected.some(hex => hex !== disk.sha256)) return { trusted: false, reason: "manifest-mismatch", login: "", sha: null, untracked: true };
          return { trusted: true, login: "", sha: null, untracked: true };
        }
        if (manifest.unlisted) return { trusted: false, reason: "unlisted-asset", login: "", sha: null, untracked: true };
      }
    }
    if (options.requireTracked) return { trusted: false, reason: "untracked", login: "", sha: null, untracked: true };
    return { trusted: true, login: "", sha: null, untracked: true };
  }
  if (!who.trusted) return { trusted: false, reason: who.reason || "untrusted-commit", login: who.login, sha: who.sha, untracked: false };
  if (head.missing) {
    if (checkWorktree && disk) return { trusted: false, reason: "worktree-mismatch", login: who.login, sha: who.sha, expectedDeleted: true };
    return { trusted: true, deleted: true, login: who.login, sha: who.sha };
  }
  const diskHash = disk ? disk.sha256 : "";
  if (manifest) {
    if (manifest.error) return { trusted: false, reason: manifest.error, login: manifest.login || who.login, sha: who.sha };
    if (manifest.listed && manifest.expected.length) {
      if (manifest.expected.some(hex => hex !== head.hash)) return { trusted: false, reason: "manifest-mismatch", login: who.login, sha: who.sha };
      if (checkWorktree && !override) {
        if (!disk) return { trusted: false, reason: "worktree-missing", login: who.login, sha: who.sha };
        if (manifest.expected.some(hex => hex !== diskHash)) return { trusted: false, reason: "manifest-mismatch", login: who.login, sha: who.sha };
      }
    } else if (manifest.listed && manifest.unlisted) {
      return { trusted: false, reason: "unlisted-asset", login: who.login, sha: who.sha };
    }
  }
  if (checkWorktree && !override) {
    if (!disk) return { trusted: false, reason: "worktree-missing", login: who.login, sha: who.sha };
    if (diskHash !== head.hash) return { trusted: false, reason: "worktree-mismatch", login: who.login, sha: who.sha };
  }
  return { trusted: true, login: who.login, sha: who.sha, headHash: head.hash };
}

async function listHeadPathsUnder(git, prefix, context = null) {
  if (!git || typeof prefix !== "string" || !prefix) return new Set();
  const cleanPrefix = prefix.replace(/\/+$/, "");
  const headState = await resolveHeadState(git, context);
  const tree = headState ? await loadHeadTree(git, headState) : null;
  if (tree) {
    const out = new Set();
    const slashPrefix = `${cleanPrefix}/`;
    for (const filePath of tree.keys()) {
      if (filePath === cleanPrefix || filePath.startsWith(slashPrefix)) out.add(filePath);
    }
    return out;
  }
  try {
    return new Set(await git.fields(["ls-tree", "-r", "-z", "--name-only", "HEAD", "--", cleanPrefix], { ok: [0, 128] }));
  } catch {
    return new Set();
  }
}

module.exports = {
  authorship,
  authorityOf,
  loadSigners,
  verifyCommitSignature,
  signedSinceExempt,
  normalizePin,
  pinKeyOf,
  normalizeFingerprint,
  signerFingerprints,
  principalBinds,
  signaturePrincipals,
  mergeCommitsAuthored,
  maintainerChain,
  maintainerAuthority,
  loadManifests,
  verifyObsidianArtifact,
  artifactFacts,
  headFacts,
  manifestFactsOf,
  assetOf,
  judgeArtifact,
  digestOf,
  listHeadPathsUnder,
  trustPrefixes: prefixDirsForOptions,
  sha256,
  gitBlobOid,
  clearTrustCaches,
  readHeadOidSync,
  SYNC_LIST_MAX_BYTES,
  SYNC_LISTS_MAX_BYTES,
};
