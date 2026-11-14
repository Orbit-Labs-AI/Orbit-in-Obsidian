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
const DEFAULT_MANIFEST_PATHS = Object.freeze(["Tools/obsidian/collaboration-plugins.json", "Tools/obsidian/team-plugins.json"]);
const DEFAULT_SIGNERS_PATHS = Object.freeze(["Tools/obsidian/allowed_signers"]);
const PLUGIN_BUILD_EXT = /\.(?:[cm]?js|css)$/i;
const PLUGIN_BUILD_NAMES = new Set(["main.js", "manifest.json", "styles.css"]);

const sha256 = buffer => crypto.createHash("sha256").update(buffer).digest("hex");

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

async function classifyMergesAndBlobs(git, path, commits) {
  const passThrough = new Set(), mergeAuthored = new Set();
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
  if (context?.signatures?.has(sha)) return context.signatures.get(sha);
  const verifyWith = async file => {
    try {
      const res = await git.run(["-c", "gpg.format=ssh", "-c", `gpg.ssh.allowedSignersFile=${file}`, "verify-commit", sha], { ok: [0, 1] });
      return res.code === 0 && /Good "git" signature/i.test(`${res.stderr || ""}\n${res.stdout || ""}`);
    } catch { return false; }
  };
  const ok = signersFile ? await verifyWith(signersFile) : await withSignersFile(signers, verifyWith);
  context?.signatures?.set(sha, ok);
  return ok;
}

async function loadSigners(git, maintainers, members = [], options = {}) {
  const context = options.context;
  if (context?.signers !== undefined) return context.signers;
  const candidates = dedupeCasePaths([...(options.signersPaths || []), ...DEFAULT_SIGNERS_PATHS]);
  let result = { active: false, compromised: false, text: "", path: null };
  for (const path of candidates) {
    let commits;
    try { commits = await history(git, path, members); } catch { commits = []; }
    if (!commits.length) continue;
    // Verify chain oldest -> newest: once non-empty allowed_signers exists, subsequent updates must be maintainer-authored
    // AND signed by a key already present in the preceding trusted allowed_signers. Pass-through merges inherit a
    // parent blob verbatim and are skipped; anti-rollback verifies HEAD has not reverted over a newer trusted edit.
    const { ids, passThrough, mergeAuthored } = await classifyMergesAndBlobs(git, path, commits);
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
  if (context) context.signers = result;
  return result;
}

async function checkCommitsTrust(git, path, maintainers, members, commits, signers, context = null) {
  if (!commits.length) return { trusted: true, login: "", sha: null, untracked: true };
  const { ids, passThrough, mergeAuthored } = await classifyMergesAndBlobs(git, path, commits);
  const candidates = commits.filter(item => maintainers.includes(item.login) && ((item.parents?.length || 0) <= 1 || mergeAuthored.has(item.sha)));
  let own = candidates;
  if (signers?.active && candidates.length) {
    const verified = [];
    if (signers.compromised || !signers.text) {
      own = [];
    } else {
      await withSignersFile(signers, async file => {
        for (const item of candidates) {
          if (await verifyCommitSignature(git, item.sha, signers, context, file)) verified.push(item);
        }
      });
      own = verified;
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
  const commits = list || await history(git, path, members);
  if (!commits.length) return { trusted: true, login: "", sha: null, untracked: true };
  const context = options.context || { signatures: new Map() };
  const signers = await loadSigners(git, maintainers, members, { ...options, context });
  return checkCommitsTrust(git, path, maintainers, members, commits, signers, context);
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
  const byPlugin = new Map(), loaded = [];
  const candidates = dedupeCasePaths([...(options.manifestPaths || []), ...DEFAULT_MANIFEST_PATHS]);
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
  const headBytes = await readHeadBlob(git, path);
  const checkWorktree = options.checkWorktree !== false;
  const diskBytes = checkWorktree ? await readDiskBytes(git, path, options.readWorktree) : null;
  if (headBytes === null) {
    if (checkWorktree && diskBytes !== null) return { trusted: false, reason: "worktree-mismatch", login: who.login, sha: who.sha, expectedDeleted: true };
    return { trusted: true, deleted: true, login: who.login, sha: who.sha };
  }
  const headHash = sha256(headBytes);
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
            const diskHash = sha256(diskBytes);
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
    if (sha256(diskBytes) !== headHash) return { trusted: false, reason: "worktree-mismatch", login: who.login, sha: who.sha };
  }
  return { trusted: true, login: who.login, sha: who.sha, headHash };
}

module.exports = { history, authorship, loadSigners, verifyCommitSignature, mergeCommitsAuthored, loadManifests, verifyObsidianArtifact, sha256 };
