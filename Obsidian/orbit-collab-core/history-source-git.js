"use strict";

const fs = require("node:fs");
const nodePath = require("node:path");
const { digest } = require("../orbit-core/markdown/markdown");

const MAX_BYTES = 2097152;
const TEXTS_MAX_BYTES = 16 * 1024 * 1024;
const OID_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;
const COMMIT_HDR = /^C([0-9a-f]{40}|[0-9a-f]{64})$/;
const RAW = /^:\d{6} \d{6} ([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{40}|[0-9a-f]{64}) ([ACDMRT])\d*$/;

function readRootHeadSync(root) {
  if (typeof root !== "string" || !root) return "";
  const rd = p => fs.readFileSync(p, "utf8").trim();
  try {
    let dir = nodePath.join(root, ".git");
    const st = fs.statSync(dir);
    if (st.isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(rd(dir));
      if (!m) return "";
      dir = nodePath.resolve(root, m[1].trim());
    } else if (!st.isDirectory()) return "";
    const raw = rd(nodePath.join(dir, "HEAD"));
    if (OID_RE.test(raw)) return raw.toLowerCase();
    const ref = raw.startsWith("ref:") ? raw.slice(4).trim() : "";
    if (!ref || ref.includes("..")) return "";
    let common = dir;
    try { const c = rd(nodePath.join(dir, "commondir")); if (c) common = nodePath.resolve(dir, c); } catch {}
    for (const base of [dir, common]) {
      try { const v = rd(nodePath.join(base, ...ref.split("/"))); if (OID_RE.test(v)) return v.toLowerCase(); } catch {}
    }
    for (const l of rd(nodePath.join(common, "packed-refs")).split(/\r?\n/)) {
      if (l.length > 41 && l[40] === " " && l.slice(41).trim() === ref && OID_RE.test(l.slice(0, 40))) return l.slice(0, 40).toLowerCase();
    }
  } catch {}
  return "";
}

function applyRaw(cur, raw) {
  const m = cur && RAW.exec(raw.split("\t")[0]);
  if (!m) return;
  const del = m[3] === "D" || /^0+$/.test(m[2]);
  cur.deleted = del;
  cur.blob = del ? null : m[2];
}

function parseFileLog(text) {
  const out = [], tokens = String(text || "").split("\0");
  let cur = null;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i], hdr = COMMIT_HDR.exec(tok);
    if (hdr && i + 1 < tokens.length) {
      const rest = tokens[++i].split("\n");
      cur = { sha: hdr[1], at: Number(rest[0]) * 1000, blob: null, deleted: false };
      out.push(cur);
      for (let j = 1; j < rest.length; j++) if (rest[j]) applyRaw(cur, rest[j]);
    } else if (cur && tok) {
      for (const line of tok.split("\n")) if (line) applyRaw(cur, line);
    }
  }
  return out.reverse();
}

function createGitHistorySource({ git }) {
  if (!git || typeof git.run !== "function" || typeof git.blobs !== "function") {
    throw new TypeError("A Git history source needs a GitHistory.");
  }
  const logs = new Map(), known = new Map();
  let lastHead = "", headSync = null, knownBytes = 0;
  const sizeOf = v => (typeof v === "string" ? v.length * 2 : 0);

  const texts = async blobs => {
    const wanted = [...new Set(blobs.filter(b => b && !known.has(b)))];
    const results = wanted.length ? await git.blobs(wanted, { maxBytes: MAX_BYTES }) : new Map();
    for (const b of wanted) {
      const e = results.get(b), val = e && typeof e.text === "string" && !e.truncated ? e.text : undefined;
      known.set(b, val);
      knownBytes += sizeOf(val);
    }
    const local = new Map();
    for (const b of blobs) {
      if (!b || local.has(b)) continue;
      const v = known.get(b);
      local.set(b, v);
      known.delete(b);
      known.set(b, v);
    }
    while (known.size > 512 || (knownBytes > TEXTS_MAX_BYTES && known.size > 1)) {
      const old = known.keys().next().value;
      knownBytes -= sizeOf(known.get(old));
      known.delete(old);
    }
    return b => local.get(b);
  };

  const syncHead = async head => {
    if (!head || head === lastHead) return;
    if (headSync?.head === head) { await headSync.work; return; }
    const from = lastHead;
    const work = (async () => {
      let touched = null;
      if (from && typeof git.diff === "function" && logs.size) {
        try {
          touched = new Set();
          for (const e of await git.diff(from, head)) {
            if (e.path) touched.add(e.path);
            if (e.oldPath) touched.add(e.oldPath);
          }
        } catch { touched = null; }
      }
      if (touched) {
        for (const [k, e] of [...logs]) {
          if (touched.has(e.path)) logs.delete(k);
          else e.head = head;
        }
      }
      lastHead = head;
    })();
    headSync = { head, work };
    try { await work; } finally { if (headSync?.work === work) headSync = null; }
  };

  const currentHead = async () => {
    let head = "";
    try { head = String(await git.head() || ""); } catch {}
    if (head && head !== lastHead) await syncHead(head);
    return head;
  };

  const logOf = async (path, key, extra, rev) => {
    const head = await currentHead(), cacheKey = `${key}\0${path}`, cached = logs.get(cacheKey);
    if (cached && cached.head === head && (head || Date.now() - cached.at < 60000)) return cached.promise;
    const args = ["log", "-z", "--follow", "-M", ...extra, "-m", "--raw", "--no-abbrev", "--format=%x00C%H%x00%at", rev(head || "HEAD"), "--", path];
    const promise = git.run(args, { maxBuffer: 64 * 1024 * 1024 })
      .then(({ stdout }) => parseFileLog(Buffer.isBuffer(stdout) ? stdout.toString("utf8") : stdout).filter(x => x.blob || x.deleted));
    logs.set(cacheKey, { at: Date.now(), head, path, promise });
    while (logs.size > 128) logs.delete(logs.keys().next().value);
    promise.catch(() => logs.delete(cacheKey));
    return promise;
  };

  const bind = async (commits, { blob, hash, at, quote, locate }, baseId) => {
    if (baseId) {
      const index = commits.findIndex(x => x.sha === baseId && x.blob);
      if (index !== -1) return { index, nearest: false };
    }
    const byBlob = blob ? commits.findIndex(x => x.blob === blob) : -1;
    if (byBlob !== -1) return { index: byBlob, nearest: false };
    const timed = Number.isFinite(at);
    const order = commits.map((_, i) => i).filter(i => commits[i].blob);
    if (timed) order.sort((a, b) => Math.abs(commits[a].at - at) - Math.abs(commits[b].at - at));
    if (hash) {
      const near = order.slice(0, timed ? 24 : order.length), read = await texts(near.map(i => commits[i].blob));
      const found = near.find(i => typeof read(commits[i].blob) === "string" && digest(read(commits[i].blob)) === hash);
      if (found !== undefined) return { index: found, nearest: false };
    }
    if (timed && quote) {
      let before = -1;
      for (let i = commits.length - 1; i >= 0; i--) if (commits[i].blob && commits[i].at <= at) { before = i; break; }
      const near = Array.from({ length: 6 }, (_, s) => before + s).filter(i => i >= 0 && i < commits.length && commits[i].blob);
      const read = await texts(near.map(i => commits[i].blob));
      for (const i of near) {
        const body = read(commits[i].blob), f = typeof body === "string" ? body.indexOf(quote) : -1;
        if (f !== -1 && body.indexOf(quote, f + 1) === -1) return { index: i, nearest: true };
      }
    }
    if (typeof locate !== "function") return null;
    for (let end = commits.length; end > 0; end -= 16) {
      const batch = [];
      for (let i = end - 1; i >= Math.max(0, end - 16); i--) if (commits[i].blob) batch.push(i);
      const read = await texts(batch.map(i => commits[i].blob));
      for (const i of batch) {
        const body = read(commits[i].blob);
        if (typeof body !== "string") continue;
        let place = null;
        try { place = locate(body); } catch {}
        if (place && Number.isInteger(place.from) && Number.isInteger(place.to) && place.to > place.from) {
          return { index: i, nearest: false, place };
        }
      }
    }
    return null;
  };

  return Object.freeze({
    kind: "git",
    git,
    revision: () => readRootHeadSync(git.root) || lastHead,
    async versions(path, { blob = "", hash = "", at = null, quote = "", locate = null } = {}, { base: baseId = "", after = "", limit = Infinity } = {}) {
      if (typeof path !== "string" || !path || (!blob && !hash && typeof locate !== "function")) return null;
      const probe = { blob, hash, at, quote, locate };
      const fp = await logOf(path, "fp", ["--first-parent"], h => h);
      let bound = fp.length ? await bind(fp, probe, baseId) : null;
      let first = bound ? fp[bound.index] : null, chain = bound ? fp.slice(bound.index + 1) : null;
      if (!bound || (after && after !== first.sha && !chain.some(x => x.sha === after))) {
        const dag = await logOf(path, "dag", [], h => h);
        bound = dag.length ? await bind(dag, probe, baseId) : null;
        if (!bound) return null;
        first = dag[bound.index];
        chain = await logOf(path, `anc\0${first.sha}`, ["--ancestry-path"], h => `${first.sha}..${h}`);
      }
      const later = [];
      for (const item of chain) {
        const prev = later.at(-1);
        if (!prev || prev.blob !== item.blob || prev.deleted !== item.deleted) later.push(item);
      }
      let next = 0, start = null;
      if (after && after !== first.sha) {
        const found = later.findIndex(x => x.sha === after);
        if (found !== -1) { next = found + 1; start = later[found]; }
      } else if (after) start = first;
      const slice = later.slice(next, next + Math.max(0, limit));
      const read = await texts([...(start ? [start] : [first]), ...slice].map(x => x.blob));
      const text = x => (x.deleted ? null : read(x.blob));
      if (!start && typeof text(first) !== "string") return null;
      if (start && !start.deleted && typeof text(start) !== "string") return null;
      const versions = [];
      for (const x of slice) {
        const body = text(x);
        if (body === undefined) return null;
        versions.push({ id: x.sha, at: x.at, blob: x.blob, text: body });
      }
      const base = {
        id: first.sha, at: first.at, blob: first.blob, nearest: bound.nearest,
        ...(start ? {} : { text: text(first) }),
        ...(bound.place ? { from: bound.place.from, to: bound.place.to } : {}),
      };
      return {
        base,
        start: start ? { id: start.sha, at: start.at, blob: start.blob, text: text(start) } : null,
        versions,
        more: next + slice.length < later.length,
        total: later.length,
      };
    },
  });
}

module.exports = { createGitHistorySource, parseFileLog };
