"use strict";

const { digest } = require("../orbit-core/markdown/markdown");

const MAX_COMMITS = 400, MAX_VERSIONS = 120, MAX_BYTES = 2097152, LOG_MS = 60000, TEXTS_MAX = 512;
const NUL = String.fromCharCode(0);
const RAW = /^:\d{6} \d{6} ([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{40}|[0-9a-f]{64}) ([ACDMRT])\d*$/;
const zero = sha => /^0+$/.test(sha);

function parseFileLog(text) {
  const out = [];
  let current = null;
  for (const line of String(text || "").split("\n")) {
    if (line.startsWith(NUL + "C")) { const parts = line.split(NUL); current = { sha: parts[1].slice(1), at: Number(parts[2]) * 1000, blob: null, deleted: false }; out.push(current); continue; }
    const match = RAW.exec(line.split("\t")[0]);
    if (!match || !current) continue;
    const after = match[2], status = match[3];
    if (status === "D" || zero(after)) { current.deleted = true; current.blob = null; } else { current.blob = after; current.deleted = false; }
  }
  return out.reverse();
}

function createGitHistorySource({ git }) {
  if (!git || typeof git.run !== "function" || typeof git.blobs !== "function") throw new TypeError("A Git history source needs a GitHistory.");
  const logs = new Map(), known = new Map();
  const texts = async blobs => {
    const wanted = [...new Set(blobs.filter(blob => blob && !known.has(blob)))];
    const results = wanted.length ? await git.blobs(wanted, { maxBytes: MAX_BYTES }) : new Map();
    for (const blob of wanted) { const entry = results.get(blob); known.set(blob, entry && typeof entry.text === "string" && !entry.truncated ? entry.text : undefined); }
    while (known.size > TEXTS_MAX) known.delete(known.keys().next().value);
    return blob => known.get(blob);
  };
  const commitsOf = async path => {
    let head = "";
    try { head = String(await git.head() || ""); } catch { head = ""; }
    const cached = logs.get(path);
    if (cached && cached.head === head && (head || Date.now() - cached.at < LOG_MS)) return cached.promise;
    const promise = git.run(["log", "--follow", "-M", `-n${MAX_COMMITS}`, "--no-merges", "--raw", "--no-abbrev", "--format=%x00C%H%x00%at", "HEAD", "--", path], { maxBuffer: 16 * 1024 * 1024 })
      .then(({ stdout }) => parseFileLog(Buffer.isBuffer(stdout) ? stdout.toString("utf8") : stdout).filter((item, index, list) => item.blob || (item.deleted && index === list.length - 1)));
    logs.set(path, { at: Date.now(), head, promise });
    while (logs.size > 64) logs.delete(logs.keys().next().value);
    promise.catch(() => logs.delete(path));
    return promise;
  };
  return Object.freeze({
    kind: "git",
    git,
    async versions(path, { blob = "", hash = "", at = null, quote = "" } = {}) {
      if (typeof path !== "string" || !path || (!blob && !hash)) return null;
      const commits = await commitsOf(path);
      if (!commits.length) return null;
      let baseAt = blob ? commits.findIndex(item => item.blob === blob) : -1, nearest = false;
      let read = null;
      if (baseAt === -1 && hash) {
        read = await texts(commits.map(item => item.blob));
        baseAt = commits.findIndex(item => item.blob && read(item.blob) !== undefined && digest(read(item.blob)) === hash);
      }
      if (baseAt === -1 && Number.isFinite(at) && quote) {
        let before = -1;
        for (let index = commits.length - 1; index >= 0; index--) if (commits[index].blob && commits[index].at <= at) { before = index; break; }
        const near = [before, before + 1, before + 2, before + 3, before + 4, before + 5].filter(index => index >= 0 && index < commits.length && commits[index].blob);
        const read = await texts(near.map(index => commits[index].blob));
        for (const index of near) {
          const body = read(commits[index].blob), first = typeof body === "string" ? body.indexOf(quote) : -1;
          if (first !== -1 && body.indexOf(quote, first + 1) === -1) { baseAt = index; nearest = true; break; }
        }
      }
      if (baseAt === -1) return null;
      const later = [];
      for (const item of commits.slice(baseAt + 1)) { const previous = later.at(-1); if (previous && previous.blob === item.blob) continue; later.push(item); }
      if (later.length > MAX_VERSIONS) return null;
      read ||= await texts([commits[baseAt].blob, ...later.map(item => item.blob)]);
      const baseText = read(commits[baseAt].blob);
      if (typeof baseText !== "string") return null;
      const versions = [];
      for (const item of later) {
        const text = item.deleted ? null : read(item.blob);
        if (text === undefined) return null;
        versions.push({ id: item.sha, at: item.at, blob: item.blob, text });
      }
      return { base: { id: commits[baseAt].sha, at: commits[baseAt].at, blob: commits[baseAt].blob, text: baseText, nearest }, versions };
    },
  });
}

module.exports = { createGitHistorySource, parseFileLog };
