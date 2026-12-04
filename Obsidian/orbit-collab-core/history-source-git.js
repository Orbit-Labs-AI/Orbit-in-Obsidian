"use strict";

const { digest } = require("../orbit-core/markdown/markdown");

const MAX_BYTES = 2097152, LOG_MS = 60000, TEXTS_MAX = 512, TEXTS_MAX_BYTES = 16 * 1024 * 1024, NEAR_HASH = 24, NEAR_TIME = 5, WALK_BATCH = 16;
const NUL = String.fromCharCode(0);
const COMMIT_HDR = /^C([0-9a-f]{40}|[0-9a-f]{64})$/;
const RAW = /^:\d{6} \d{6} ([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{40}|[0-9a-f]{64}) ([ACDMRT])\d*$/;
const zero = sha => /^0+$/.test(sha);

function applyRawLine(current, raw) {
  const match = RAW.exec(raw.split("\t")[0]);
  if (!match || !current) return;
  if (match[3] === "D" || zero(match[2])) { current.deleted = true; current.blob = null; }
  else { current.blob = match[2]; current.deleted = false; }
}

function parseFileLog(text) {
  const out = [], tokens = String(text || "").split(NUL);
  let current = null;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i], hdr = COMMIT_HDR.exec(tok);
    if (hdr && i + 1 < tokens.length) {
      const rest = tokens[++i].split("\n");
      current = { sha: hdr[1], at: Number(rest[0]) * 1000, blob: null, deleted: false };
      out.push(current);
      for (let j = 1; j < rest.length; j++) if (rest[j]) applyRawLine(current, rest[j]);
      continue;
    }
    if (!current || !tok) continue;
    for (const line of tok.split("\n")) if (line) applyRawLine(current, line);
  }
  return out.reverse();
}

function createGitHistorySource({ git }) {
  if (!git || typeof git.run !== "function" || typeof git.blobs !== "function") throw new TypeError("A Git history source needs a GitHistory.");
  const logs = new Map(), known = new Map();
  let lastHead = "", headSync = null, knownBytes = 0;
  const sizeOf = v => typeof v === "string" ? v.length * 2 : 0;

  const texts = async blobs => {
    const wanted = [...new Set(blobs.filter(blob => blob && !known.has(blob)))];
    const results = wanted.length ? await git.blobs(wanted, { maxBytes: MAX_BYTES }) : new Map();
    for (const blob of wanted) {
      const entry = results.get(blob), val = entry && typeof entry.text === "string" && !entry.truncated ? entry.text : undefined;
      known.set(blob, val); knownBytes += sizeOf(val);
    }
    const local = new Map();
    for (const blob of blobs) if (blob && !local.has(blob)) { const value = known.get(blob); local.set(blob, value); known.delete(blob); known.set(blob, value); }
    while (known.size > TEXTS_MAX || (knownBytes > TEXTS_MAX_BYTES && known.size > 1)) {
      const oldest = known.keys().next().value;
      knownBytes -= sizeOf(known.get(oldest));
      known.delete(oldest);
    }
    return blob => local.get(blob);
  };

  const syncHead = async head => {
    if (!head || head === lastHead) return;
    if (headSync && headSync.head === head) { await headSync.work; return; }
    const from = lastHead;
    const work = (async () => {
      let touched = null;
      if (from && typeof git.diff === "function" && logs.size) {
        try {
          touched = new Set();
          for (const entry of await git.diff(from, head)) { if (entry.path) touched.add(entry.path); if (entry.oldPath) touched.add(entry.oldPath); }
        } catch { touched = null; }
      }
      if (touched) {
        for (const [path, entry] of [...logs]) { if (touched.has(path)) logs.delete(path); else entry.head = head; }
      }
      lastHead = head;
    })();
    headSync = { head, work };
    try { await work; } finally { if (headSync?.work === work) headSync = null; }
  };

  const commitsOf = async path => {
    let head = "";
    try { head = String(await git.head() || ""); } catch { head = ""; }
    if (head && head !== lastHead) await syncHead(head);
    const cached = logs.get(path);
    if (cached && cached.head === head && (head || Date.now() - cached.at < LOG_MS)) return cached.promise;
    const promise = git.run(["log", "-z", "--follow", "-M", "--first-parent", "-m", "--raw", "--no-abbrev", "--format=%x00C%H%x00%at", head || "HEAD", "--", path], { maxBuffer: 64 * 1024 * 1024 })
      .then(({ stdout }) => parseFileLog(Buffer.isBuffer(stdout) ? stdout.toString("utf8") : stdout).filter(item => item.blob || item.deleted));
    logs.set(path, { at: Date.now(), head, promise });
    while (logs.size > 64) logs.delete(logs.keys().next().value);
    promise.catch(() => logs.delete(path));
    return promise;
  };

  const bind = async (commits, { blob, hash, at, quote, locate }, baseId) => {
    if (baseId) { const index = commits.findIndex(item => item.sha === baseId && item.blob); if (index !== -1) return { index, nearest: false }; }
    const byBlob = blob ? commits.findIndex(item => item.blob === blob) : -1;
    if (byBlob !== -1) return { index: byBlob, nearest: false };
    const timed = Number.isFinite(at), order = commits.map((_, index) => index).filter(index => commits[index].blob);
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
    revision: () => lastHead,
    async versions(path, { blob = "", hash = "", at = null, quote = "", locate = null } = {}, { base: baseId = "", after = "", limit = Infinity } = {}) {
      if (typeof path !== "string" || !path || (!blob && !hash && typeof locate !== "function")) return null;
      const commits = await commitsOf(path);
      if (!commits.length) return null;
      const bound = await bind(commits, { blob, hash, at, quote, locate }, baseId);
      if (!bound) return null;
      const first = commits[bound.index], later = [];
      for (const item of commits.slice(bound.index + 1)) { const prev = later.at(-1); if (prev && prev.blob === item.blob && prev.deleted === item.deleted) continue; later.push(item); }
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
      return { base, start: start ? { id: start.sha, at: start.at, blob: start.blob, text: start === first ? read(first.blob) : text(start) } : null, versions, more: next + slice.length < later.length, total: later.length };
    },
  });
}

module.exports = { createGitHistorySource, parseFileLog };
