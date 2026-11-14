"use strict";

// Who wrote a file of the team configuration (the author guard of config-sync.js), from Git alone: no Obsidian imports,
// so a Node script can check the rule against scratch repositories.
//
// Merge commits are inspected across the full commit DAG without truncation cutoffs. A merge commit carries its author's
// name over text that came from its parents: a non-maintainer merge touching the path always counts as untrusted, while a
// maintainer merge counts as authoring the file only when its blob differs from every parent (not an auto-merge inheriting
// a member's version). When Tools/obsidian/allowed_signers exists and is non-empty, maintainer commits must pass SSH
// signature verification (`git verify-commit`). Plugin build artifacts are additionally verified against trusted maintainer
// manifests (collaboration-plugins.json and team-plugins.json at each manifest's trusted maintainer commit) and compared
// between HEAD:<path> and the working tree.
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const nodePath = require("node:path");
const { loginOf } = require("./login");

const FORMAT = "--format=%H%x00%P%x00%ae%x00%an";
const BATCH_LOG_FORMAT = "--format=%x1e%H%x1f%P%x1f%ae%x1f%an";
const DEFAULT_MANIFEST_PATHS = Object.freeze(["Tools/obsidian/collaboration-plugins.json", "Tools/obsidian/team-plugins.json"]);
const DEFAULT_SIGNERS_PATHS = Object.freeze(["Tools/obsidian/allowed_signers"]);
const PLUGIN_BUILD_EXT = /\.(?:[cm]?js|css)$/i;
const PLUGIN_BUILD_NAMES = new Set(["main.js", "manifest.json", "styles.css"]);
const OID_RE = /^[0-9a-f]{40}$/i;

const SIGNATURE_LRU_MAX = 2048;
const HEAD_STATE_LRU_MAX = 16;
const SIGNATURE_LRU = new Map();
const HEAD_STATE_LRU = new Map();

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
    const parents = parentsStr ? parentsStr.split(" ").filter(Boolean) : [];
    return { sha, parents, login: loginOf(email, name, members, { strict: true }) };
  });
}

// Full DAG commit history for `path` (includes merges, no `-n` cap).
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
  const mKey = Array.isArray(maintainers) ? maintainers.join(",") : "";
  const memKey = Array.isArray(members) && members.length ? JSON.stringify(members) : "";
  return `${mKey}\0${memKey}`;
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

// Prefetches full-history DAG commits (including `-m` split merges for `-s ours` rollback detection) across config/authority
// prefixes in a single `git log` subprocess per HEAD OID.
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
      return rawList.map(item => ({
        sha: item.sha,
        parents: item.parents,
        login: loginOf(item.email, item.name, members, { strict: true }),
      }));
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
  // Fast path: single non-merge commit on a path currently present as a blob in HEAD.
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

// True when at least one commit in differingShas is not an ancestor of any commit in matchingShas.
async function hasUnsupersededBlob(git, differingShas, matchingShas) {
  if (!differingShas.length) return false;
  if (!matchingShas.length) return true;
  const spec = `${[...differingShas, ...matchingShas.map(sha => `^${sha}`)].join("\n")}\n`;
  const out = await git.text(["rev-list", "--max-count=1", "--stdin"], { input: spec, ok: [0] });
  return Boolean(out.trim());
}

async function mergeCommitsAuthored(git, path, mergeShas) {
  if (!mergeShas.length) return new Set();
  const queries = [];
  for (const item of mergeShas) {
    queries.push(`${item.sha}:${path}`);
    for (const parent of item.parents) queries.push(`${parent}:${path}`);
  }
  let ids;
  try { ids = await resolveBlobIds(git, queries); } catch { return new Set(); }
  const authored = new Set();
  for (const item of mergeShas) {
    const ownId = ids.get(`${item.sha}:${path}`);
    if (!ownId) continue;
    if (item.parents.every(parent => ids.get(`${parent}:${path}`) !== ownId)) authored.add(item.sha);
  }
  return authored;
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

async function verifyCommitSignature(git, sha, signers, context = null, signersFile = null) {
  if (!signers?.active) return true;
  if (signers.compromised || !signers.text) return false;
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
      return res.code === 0 && /Good "git" signature/i.test(`${res.stderr || ""}\n${res.stdout || ""}`);
    } catch { return false; }
  };
  const ok = signersFile ? await verifyWith(signersFile) : await withSignersFile(signers, verifyWith);
  if (lruKey) lruSet(SIGNATURE_LRU, lruKey, ok, SIGNATURE_LRU_MAX);
  context?.signatures?.set(sha, ok);
  return ok;
}

async function verifyCommitSignaturesBatch(git, shas, signers, context = null) {
  const results = new Map();
  if (!signers?.active) {
    for (const sha of shas) results.set(sha, true);
    return results;
  }
  if (signers.compromised || !signers.text || !shas.length) {
    for (const sha of shas) results.set(sha, false);
    return results;
  }
  const sHash = signersHashOf(signers);
  const uncached = [];
  const seen = new Set();
  for (const sha of shas) {
    if (seen.has(sha)) continue;
    seen.add(sha);
    const lruKey = sHash && OID_RE.test(sha) ? `${sHash}\0${sha.toLowerCase()}` : "";
    if (lruKey) {
      const hit = lruGet(SIGNATURE_LRU, lruKey);
      if (hit !== undefined) {
        results.set(sha, hit);
        context?.signatures?.set(sha, hit);
        continue;
      }
    }
    if (context?.signatures?.has(sha)) {
      results.set(sha, context.signatures.get(sha));
      continue;
    }
    uncached.push(sha);
  }
  if (!uncached.length) return results;

  await withSignersFile(signers, async file => {
    if (uncached.length > 1) {
      try {
        const res = await git.run(["-c", "gpg.format=ssh", "-c", `gpg.ssh.allowedSignersFile=${file}`, "verify-commit", ...uncached], { ok: [0, 1] });
        const combined = `${res.stderr || ""}\n${res.stdout || ""}`;
        const goodCount = (combined.match(/Good "git" signature/gi) || []).length;
        if (res.code === 0 && goodCount >= uncached.length) {
          for (const sha of uncached) {
            const lruKey = sHash && OID_RE.test(sha) ? `${sHash}\0${sha.toLowerCase()}` : "";
            if (lruKey) lruSet(SIGNATURE_LRU, lruKey, true, SIGNATURE_LRU_MAX);
            context?.signatures?.set(sha, true);
            results.set(sha, true);
          }
          return;
        }
      } catch {
        // Fall through to individual commit verification below.
      }
    }
    for (const sha of uncached) {
      const ok = await verifyCommitSignature(git, sha, signers, context, file);
      results.set(sha, ok);
    }
  });
  return results;
}

async function loadSigners(git, maintainers, members = [], options = {}) {
  const context = options.context;
  if (context?.signers !== undefined) return context.signers;
  const candidates = dedupeCasePaths([...(options.signersPaths || []), ...DEFAULT_SIGNERS_PATHS]);
  const headState = await resolveHeadState(git, context);
  const cacheKey = `${authorityKeyOf(maintainers, members)}\0${candidates.join("\0")}`;
  if (headState?.signersCache.has(cacheKey)) {
    const cached = headState.signersCache.get(cacheKey);
    if (context) context.signers = cached;
    return cached;
  }
  const headTree = headState ? await loadHeadTree(git, headState) : null;
  let result = { active: false, compromised: false, text: "", path: null };
  for (const path of candidates) {
    let commits;
    try { commits = await historyForPath(git, path, members, headState, options); } catch { commits = []; }
    if (!commits.length) continue;
    // Verify chain oldest -> newest: once non-empty allowed_signers exists, subsequent updates must be maintainer-authored
    // AND signed by a key already present in the preceding trusted allowed_signers. Pass-through merges inherit a
    // parent blob verbatim and are skipped; anti-rollback verifies HEAD has not reverted over a newer trusted edit.
    const { ids, passThrough, mergeAuthored } = await classifyMergesAndBlobs(git, path, commits, headTree?.get(path));
    const oldestFirst = commits.filter(item => !passThrough.has(item.sha)).reverse();
    let trustedText = "", compromised = false, everActive = false, tailUntrusted = false;
    const trustedCommits = [];
    for (const commit of oldestFirst) {
      const trustedAuthor = maintainers.includes(commit.login) && ((commit.parents?.length || 0) <= 1 || mergeAuthored.has(commit.sha));
      if (!trustedAuthor) {
        if (everActive) { compromised = true; break; }
        tailUntrusted = true;
        continue;
      }
      if (trustedText) {
        const sigOk = await verifyCommitSignature(git, commit.sha, { active: true, compromised: false, text: trustedText }, null);
        if (!sigOk) { compromised = true; break; }
      }
      let nextText = "";
      try {
        const shown = await git.run(["show", `${commit.sha}:${path}`], { ok: [0, 128] });
        if (shown.code === 0) nextText = activeSignersText(shown.stdout.toString("utf8"));
      } catch { compromised = true; break; }
      trustedCommits.push({ sha: commit.sha, blobId: ids.get(`${commit.sha}:${path}`), text: nextText });
      trustedText = nextText;
      tailUntrusted = false;
      if (nextText) everActive = true;
    }
    if (everActive && !compromised && !tailUntrusted) {
      const headId = ids.get(`HEAD:${path}`);
      const matchingTrusted = headId ? trustedCommits.filter(item => item.blobId === headId) : [];
      const differingTrusted = headId ? trustedCommits.filter(item => item.blobId !== headId) : trustedCommits;
      let rollback = !matchingTrusted.length;
      if (!rollback) {
        try { rollback = await hasUnsupersededBlob(git, differingTrusted.map(item => item.sha), matchingTrusted.map(item => item.sha)); }
        catch { rollback = true; }
      }
      if (rollback) compromised = true;
      else trustedText = matchingTrusted[matchingTrusted.length - 1]?.text || "";
    }
    if (compromised || tailUntrusted) { result = { active: true, compromised: true, text: "", path }; break; }
    if (trustedText) { result = { active: true, compromised: false, text: trustedText, path }; break; }
  }
  signersHashOf(result);
  headState?.signersCache.set(cacheKey, result);
  if (context) context.signers = result;
  return result;
}

async function checkCommitsTrust(git, path, maintainers, members, commits, signers, context = null, headTreeEntry = null) {
  if (!commits.length) return { trusted: true, login: "", sha: null, untracked: true };
  const { ids, passThrough, mergeAuthored } = await classifyMergesAndBlobs(git, path, commits, headTreeEntry);
  const candidates = commits.filter(item => maintainers.includes(item.login) && ((item.parents?.length || 0) <= 1 || mergeAuthored.has(item.sha)));
  let own = candidates;
  if (signers?.active && candidates.length) {
    if (signers.compromised || !signers.text) {
      own = [];
    } else {
      const verifiedMap = await verifyCommitSignaturesBatch(git, candidates.map(item => item.sha), signers, context);
      own = candidates.filter(item => verifiedMap.get(item.sha) === true);
    }
  }
  const ownSet = new Set(own.map(item => item.sha));
  if (!own.length) {
    const other = commits.find(item => !ownSet.has(item.sha));
    return { trusted: false, login: (other || commits[0])?.login || "", sha: null };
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
      const nonMaintainer = loose.find(item => !maintainers.includes(item.login));
      return { trusted: false, login: (nonMaintainer || loose[0]).login, sha: own[0].sha };
    }
  }
  const headId = ids.get(`HEAD:${path}`);
  const matchingOwn = headId ? own.filter(item => ids.get(`${item.sha}:${path}`) === headId) : [];
  const differingOwn = headId ? own.filter(item => ids.get(`${item.sha}:${path}`) !== headId) : own;
  if (!matchingOwn.length || await hasUnsupersededBlob(git, differingOwn.map(item => item.sha), matchingOwn.map(item => item.sha))) {
    const blame = looseRaw.find(item => !maintainers.includes(item.login))
      || looseRaw[0]
      || commits.find(item => !maintainers.includes(item.login))
      || commits[0];
    return { trusted: false, login: blame?.login || "", sha: own[0].sha };
  }
  return { trusted: true, login: matchingOwn[0].login, sha: matchingOwn[0].sha };
}

// { trusted, login, sha, untracked? } for `path`: whether its committed content is the maintainers', the login whose
// change makes it untrusted ("" when trusted), and the newest maintainer commit that changed it (null without one).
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
  const res = await checkCommitsTrust(git, path, maintainers, members, commits, signers, context, headTree?.get(path));
  if (cacheKey) headState.authorshipCache.set(cacheKey, res);
  return res;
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

// Loads trusted plugin build manifests from `${trustedCommit}:${path}` (never working tree or untrusted HEAD).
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
  const byPlugin = new Map(), loaded = [];
  let error = null;
  for (const manifestPath of candidates) {
    const who = await authorship(git, manifestPath, maintainers, members, null, { ...options, context });
    if (who.untracked) continue;
    if (!who.sha) { error = { error: "untrusted-manifest", path: manifestPath, login: who.login }; break; }
    let text;
    try { text = (await git.run(["show", `${who.sha}:${manifestPath}`], { ok: [0] })).stdout.toString("utf8"); }
    catch { error = { error: "manifest-read-failed", path: manifestPath, login: who.login }; break; }
    let parsed;
    try { parsed = JSON.parse(text); } catch { error = { error: "manifest-invalid", path: manifestPath, login: who.login }; break; }
    collectManifestAssets(parsed, manifestPath, who.sha, byPlugin);
    loaded.push({ path: manifestPath, sha: who.sha, trusted: who.trusted });
  }
  const result = error ? { byPlugin, loaded, ...error } : { byPlugin, loaded, error: null };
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

// Verifies commit authorship (plus allowed_signers), HEAD:<path> + working-tree SHA-256 against trusted plugin manifests
// at `${trustedCommit}:${manifestPath}`, and working-tree equality with HEAD:<path> for `.obsidian/` artifacts.
async function verifyObsidianArtifact(git, path, maintainers, members = [], options = {}) {
  if (!git) return { trusted: false, reason: "no-git", login: "", sha: null, untracked: false };
  const context = options.context || { signatures: new Map() };
  const headState = await resolveHeadState(git, context);
  const who = await authorship(git, path, maintainers, members, null, { ...options, context });
  if (who.untracked) {
    const checkWorktree = options.checkWorktree !== false;
    const diskBytes = checkWorktree ? await readDiskBytes(git, path, options.readWorktree) : null;
    if (options.checkManifest !== false) {
      const part = pluginAssetParts(path, options.configDir || ".obsidian");
      if (part && part.asset !== "data.json") {
        const manifests = await loadManifests(git, maintainers, members, { ...options, context });
        if (manifests.error) return { trusted: false, reason: manifests.error, login: manifests.login || "", sha: null, untracked: true };
        const records = manifests.byPlugin.get(part.id);
        if (records?.length) {
          if (diskBytes === null) return { trusted: true, deleted: true, login: "", sha: null, untracked: true };
          const expected = records.map(item => item.assets?.[part.asset]).filter(v => typeof v === "string" && v);
          if (expected.length) {
            const diskHash = sha256(diskBytes);
            if (expected.some(hex => hex.toLowerCase() !== diskHash)) {
              return { trusted: false, reason: "manifest-mismatch", login: "", sha: null, untracked: true };
            }
            return { trusted: true, login: "", sha: null, untracked: true };
          }
          if (part.asset !== "agent.mjs" && records.some(item => Object.keys(item.assets || {}).length > 0) && (PLUGIN_BUILD_NAMES.has(part.asset) || PLUGIN_BUILD_EXT.test(part.asset))) {
            return { trusted: false, reason: "unlisted-asset", login: "", sha: null, untracked: true };
          }
        }
      }
    }
    if (options.requireTracked) return { trusted: false, reason: "untracked", login: "", sha: null, untracked: true };
    return { trusted: true, login: "", sha: null, untracked: true };
  }
  if (!who.trusted) return { trusted: false, reason: who.reason || "untrusted-commit", login: who.login, sha: who.sha, untracked: false };

  const checkWorktree = options.checkWorktree !== false;
  const diskBytes = checkWorktree ? await readDiskBytes(git, path, options.readWorktree) : null;
  const headTree = headState ? await loadHeadTree(git, headState) : null;
  const headEntry = headTree ? headTree.get(path) : undefined;

  let headMissing = false;
  let headHash = "";
  let diskHash = diskBytes !== null ? sha256(diskBytes) : "";

  if (headTree) {
    if (!headEntry || headEntry.type !== "blob") {
      headMissing = true;
    } else if (headEntry.mode !== "120000" && OID_RE.test(headEntry.oid)) {
      if (diskBytes !== null && gitBlobOid(diskBytes) === headEntry.oid) {
        headHash = diskHash;
        headState.blobSha256.set(headEntry.oid, headHash);
      } else if (headState.blobSha256.has(headEntry.oid)) {
        headHash = headState.blobSha256.get(headEntry.oid);
      } else {
        const headBytes = await readHeadBlob(git, path);
        if (headBytes === null) headMissing = true;
        else {
          headHash = sha256(headBytes);
          headState.blobSha256.set(headEntry.oid, headHash);
        }
      }
    } else {
      const headBytes = await readHeadBlob(git, path);
      if (headBytes === null) headMissing = true;
      else headHash = sha256(headBytes);
    }
  } else {
    const headBytes = await readHeadBlob(git, path);
    if (headBytes === null) headMissing = true;
    else headHash = sha256(headBytes);
  }

  if (headMissing) {
    if (checkWorktree && diskBytes !== null) return { trusted: false, reason: "worktree-mismatch", login: who.login, sha: who.sha, expectedDeleted: true };
    return { trusted: true, deleted: true, login: who.login, sha: who.sha };
  }

  if (options.checkManifest !== false) {
    const part = pluginAssetParts(path, options.configDir || ".obsidian");
    if (part && part.asset !== "data.json") {
      const manifests = await loadManifests(git, maintainers, members, { ...options, context });
      if (manifests.error) return { trusted: false, reason: manifests.error, login: manifests.login || who.login, sha: who.sha };
      const records = manifests.byPlugin.get(part.id);
      if (records?.length) {
        const expected = records.map(item => item.assets?.[part.asset]).filter(v => typeof v === "string" && v);
        if (expected.length) {
          if (expected.some(hex => hex.toLowerCase() !== headHash)) {
            return { trusted: false, reason: "manifest-mismatch", login: who.login, sha: who.sha };
          }
          if (checkWorktree && !options.allowWorktreeOverride) {
            if (diskBytes === null) return { trusted: false, reason: "worktree-missing", login: who.login, sha: who.sha };
            if (expected.some(hex => hex.toLowerCase() !== diskHash)) {
              return { trusted: false, reason: "manifest-mismatch", login: who.login, sha: who.sha };
            }
          }
        } else if (part.asset !== "agent.mjs" && records.some(item => Object.keys(item.assets || {}).length > 0) && (PLUGIN_BUILD_NAMES.has(part.asset) || PLUGIN_BUILD_EXT.test(part.asset))) {
          return { trusted: false, reason: "unlisted-asset", login: who.login, sha: who.sha };
        }
      }
    }
  }
  if (checkWorktree && !options.allowWorktreeOverride) {
    if (diskBytes === null) return { trusted: false, reason: "worktree-missing", login: who.login, sha: who.sha };
    if (diskHash !== headHash) return { trusted: false, reason: "worktree-mismatch", login: who.login, sha: who.sha };
  }
  return { trusted: true, login: who.login, sha: who.sha, headHash };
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
  history,
  authorship,
  loadSigners,
  verifyCommitSignature,
  verifyCommitSignaturesBatch,
  mergeCommitsAuthored,
  loadManifests,
  verifyObsidianArtifact,
  listHeadPathsUnder,
  sha256,
  clearTrustCaches,
  readHeadOidSync,
};
