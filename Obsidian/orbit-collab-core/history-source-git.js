"use strict";

const { digest } = require("../orbit-core/markdown/markdown");

const MAX_BYTES = 2097152, LOG_MS = 60000, TEXTS_MAX = 512, NEAR_HASH = 24, NEAR_TIME = 5, WALK_BATCH = 16;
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
    const local = new Map();
    for (const blob of blobs) if (blob && !local.has(blob)) { const value = known.get(blob); local.set(blob, value); known.delete(blob); known.set(blob, value); }
    while (known.size > TEXTS_MAX) known.delete(known.keys().next().value);
    return blob => local.get(blob);
  };
  const commitsOf = async path => {
    let head = "";
    try { head = String(await git.head() || ""); } catch { head = ""; }
    const cached = logs.get(path);
    if (cached && cached.head === head && (head || Date.now() - cached.at < LOG_MS)) return cached.promise;
    const promise = git.run(["log", "--follow", "-M", "--no-merges", "--raw", "--no-abbrev", "--format=%x00C%H%x00%at", "HEAD", "--", path], { maxBuffer: 64 * 1024 * 1024 })
      .then(({ stdout }) => parseFileLog(Buffer.isBuffer(stdout) ? stdout.toString("utf8") : stdout).filter((item, index, list) => item.blob || (item.deleted && index === list.length - 1)));
    logs.set(path, { at: Date.now(), head, promise });
    while (logs.size > 64) logs.delete(logs.keys().next().value);
    promise.catch(() => logs.delete(path));
    return promise;
  };
  const bind = async (commits, { blob, hash, at, quote, locate }, baseId) => {
    if (baseId) { const index = commits.findIndex(item => item.sha === baseId && item.blob); if (index !== -1) return { index, nearest: false }; }
    const byBlob = blob ? commits.findIndex(item => item.blob === blob) : -1;
    if (byBlob !== -1) return { index: byBlob, nearest: false };
    const timed = Number.isFinite(at), order = commits.map((item, index) => index).filter(index => commits[index].blob);
    if (timed) order.sort((a, b) => Math.abs(commits[a].at - at) - Math.abs(commits[b].at - at));
    if (hash) {
      const near = order.slice(0, timed ? NEAR_HASH : order.length), read = await texts(near.map(index => commits[index].blob));
      const found = near.find(index => typeof read(commits[index].blob) === "string" && digest(read(commits[index].blob)) === hash);
      if (found !== undefined) return { index: found, nearest: false };
    }
    if (timed && quote) {
      let before = -1;
      for (let index = commits.length - 1; index >= 0; index--) if (commits[index].blob && commits[index].at <= at) { before = index; break; }
      const near = Array.from({ length: NEAR_TIME + 1 }, (_, step) => before + step).filter(index => index >= 0 && index < commits.length && commits[index].blob);
      const read = await texts(near.map(index => commits[index].blob));
      for (const index of near) {
        const body = read(commits[index].blob), found = typeof body === "string" ? body.indexOf(quote) : -1;
        if (found !== -1 && body.indexOf(quote, found + 1) === -1) return { index, nearest: true };
      }
    }
    if (typeof locate !== "function") return null;
    for (let end = commits.length; end > 0; end -= WALK_BATCH) {
      const batch = [];
      for (let index = end - 1; index >= Math.max(0, end - WALK_BATCH); index--) if (commits[index].blob) batch.push(index);
      const read = await texts(batch.map(index => commits[index].blob));
      for (const index of batch) {
        const body = read(commits[index].blob);
        if (typeof body !== "string") continue;
        let place = null;
        try { place = locate(body); } catch { place = null; }
        if (place && Number.isInteger(place.from) && Number.isInteger(place.to) && place.to > place.from) return { index, nearest: false, place };
      }
    }
    return null;
  };
  return Object.freeze({
    kind: "git",
    git,
    async versions(path, { blob = "", hash = "", at = null, quote = "", locate = null } = {}, { base: baseId = "", after = "", limit = Infinity } = {}) {
      if (typeof path !== "string" || !path || (!blob && !hash && typeof locate !== "function")) return null;
      const commits = await commitsOf(path);
      if (!commits.length) return null;
      const bound = await bind(commits, { blob, hash, at, quote, locate }, baseId);
      if (!bound) return null;
      const first = commits[bound.index], later = [];
      for (const item of commits.slice(bound.index + 1)) { const previous = later.at(-1); if (previous && previous.blob === item.blob) continue; later.push(item); }
      let next = 0, start = null;
      if (after && after !== first.sha) { const found = later.findIndex(item => item.sha === after); if (found !== -1) { next = found + 1; start = later[found]; } }
      else if (after) start = first;
      const slice = later.slice(next, next + Math.max(0, limit));
      const read = await texts([...(start ? [start] : [first]), ...slice].map(item => item.blob));
      const text = item => item.deleted ? null : read(item.blob);
      if (!start && typeof text(first) !== "string") return null;
      const versions = [];
      for (const item of slice) {
        const body = text(item);
        if (body === undefined) return null;
        versions.push({ id: item.sha, at: item.at, blob: item.blob, text: body });
      }
      const base = { id: first.sha, at: first.at, blob: first.blob, nearest: bound.nearest, ...(start ? {} : { text: text(first) }), ...(bound.place ? { from: bound.place.from, to: bound.place.to } : {}) };
      return { base, start: start ? { id: start.sha, at: start.at, text: start === first ? read(first.blob) : text(start) } : null, versions, more: next + slice.length < later.length, total: later.length };
    },
  });
}

module.exports = { createGitHistorySource, parseFileLog };
