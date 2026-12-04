"use strict";

const { GitHistory, gitBinary, watchHead } = require("../../../../orbit-core/node/git-history");
const { computeChanges } = require("../../../../orbit-core/collab/changes");
const { normalize } = require("../../../../orbit-core/collab/excerpt");

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const GIT = "git", WORKING = "working";
const STATES = Object.freeze(["ok", "no-desktop", "no-git", "no-repository", "no-commits", "ignored", "untracked", "failed"]);

const gitId = sha => `git:${sha}`;
const shaOf = id => (typeof id === "string" && id.startsWith("git:") && SHA.test(id.slice(4)) ? id.slice(4) : "");
const isWorking = id => typeof id === "string" && id.startsWith("working:");

function insidePrefix(prefix, repoPath) {
  if (!prefix) return repoPath;
  return typeof repoPath === "string" && repoPath.startsWith(prefix) && repoPath.length > prefix.length ? repoPath.slice(prefix.length) : null;
}

function locateOutput(text) {
  const [top = "", prefix = "", shallow = ""] = String(text || "").split("\n");
  return { top: top.trim(), prefix: prefix.trim(), shallow: shallow.trim() === "true" };
}

function vaultChange(change, prefix) {
  const path = insidePrefix(prefix, change.path);
  if (path === null) return null;
  const old = change.oldPath ? insidePrefix(prefix, change.oldPath) : "";
  const entered = Boolean(change.oldPath) && old === null;
  return { ...change, path, oldPath: entered ? "" : old, base: entered || !change.base ? "" : gitId(change.base), head: gitId(change.head), editor: GIT };
}

class GitSource {
  constructor(app, { createReader = options => new GitHistory(options), findGit = gitBinary, watch = watchHead } = {}) {
    this.app = app; this.createReader = createReader; this.findGit = findGit; this.watch = watch;
    this.located = null; this.reader = null; this.stopHead = null; this.disposed = false;
  }
  locate() { return (this.located ||= this.find()); }
  async find() {
    const root = this.app?.vault?.adapter?.getBasePath?.();
    if (typeof root !== "string" || !root) return { state: "no-desktop" };
    let gitPath = "git";
    try { gitPath = await this.findGit(this.app); } catch { gitPath = "git"; }
    const probe = this.createReader({ root, gitPath });
    let found;
    try {
      const { code, stdout } = await probe.run(["rev-parse", "--show-toplevel", "--show-prefix", "--is-shallow-repository"], { codes: [128] });
      if (code) return { state: "no-repository" };
      found = locateOutput(stdout.toString("utf8"));
    } catch (error) {
      return { state: error?.code === "ENOENT" ? "no-git" : "failed" };
    } finally { try { probe.dispose(); } catch {} }
    if (!found.top) return { state: "no-repository" };
    if (this.disposed) return { state: "failed" };
    this.reader = this.createReader({ root: found.top, gitPath });
    return { state: "ok", top: found.top, prefix: found.prefix, shallow: found.shallow };
  }
  follow(onChange) {
    if (this.stopHead || this.disposed || !this.located) return;
    void this.located.then(found => {
      if (this.disposed || this.stopHead || found.state !== "ok") return;
      try { this.stopHead = this.watch({ root: found.top, onChange }); } catch { this.stopHead = null; }
    });
  }
  async history(path, limit, { file = null, read = null } = {}) {
    const found = await this.locate();
    if (found.state !== "ok") return { changes: [], full: false, revision: "", state: found.state, shallow: false };
    const reader = this.reader, repoPath = found.prefix + path;
    try {
      if (await reader.ignored(repoPath)) return { changes: [], full: false, revision: "", state: "ignored", shallow: found.shallow };
      const head = await reader.head();
      const commits = head ? (await reader.noteLog(repoPath, limit)).map(commit => ({ ...commit, login: GIT })) : [];
      const changes = computeChanges(commits, repoPath).map(change => vaultChange(change, found.prefix)).filter(Boolean);
      const working = await this.working({ path, repoPath, head, file, read });
      const all = working ? [working, ...changes] : changes;
      const state = all.length ? "ok" : head ? "untracked" : "no-commits";
      return { changes: all, full: commits.length >= limit, revision: `${head || ""}:${working?.head || ""}`, state, shallow: found.shallow };
    } catch (error) {
      if (this.disposed) throw error;
      return { changes: [], full: false, revision: "", state: "failed", shallow: found.shallow };
    }
  }
  async working({ path, repoPath, head, file, read }) {
    if (!file || typeof read !== "function") return null;
    const saved = normalize(await read(file));
    let before = null;
    if (head) {
      const blobs = await this.reader.blobs([`${head}:${repoPath}`]);
      const blob = blobs.get(`${head}:${repoPath}`);
      if (blob?.tooLarge) return null;
      before = typeof blob?.text === "string" ? normalize(blob.text) : null;
    }
    if (before === saved || (before === null && !saved)) return null;
    const mtime = Number(file.stat?.mtime) || Date.now(), at = new Date(mtime).toISOString();
    return { path, oldPath: before === null ? "" : path, base: before === null ? "" : gitId(head), head: `working:${mtime}`, editor: WORKING, at, firstAt: at, commits: 0 };
  }
  async texts(requests) {
    const found = await this.locate(), out = new Map();
    if (found.state !== "ok") return out;
    const specs = [];
    for (const request of requests) { const sha = shaOf(request.id); if (sha) specs.push(`${sha}:${found.prefix}${request.path}`); }
    const blobs = specs.length ? await this.reader.blobs(specs) : new Map();
    for (const request of requests) {
      const sha = shaOf(request.id);
      if (!sha) continue;
      const blob = blobs.get(`${sha}:${found.prefix}${request.path}`);
      out.set(request.key, blob?.tooLarge ? { tooLarge: true } : typeof blob?.text === "string" ? { text: normalize(blob.text) } : { missing: true });
    }
    return out;
  }
  dispose() {
    this.disposed = true;
    try { this.stopHead?.(); } catch {}
    this.stopHead = null;
    try { this.reader?.dispose(); } catch {}
    this.reader = null;
  }
}

module.exports = { GitSource, GIT, WORKING, STATES, gitId, shaOf, isWorking, insidePrefix, locateOutput, vaultChange };
