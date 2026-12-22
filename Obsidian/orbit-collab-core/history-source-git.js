"use strict";

const fs = require("node:fs");
const nodePath = require("node:path");
const { digest } = require("../orbit-core/markdown/markdown");

const MAX_BYTES = 2097152, MISSES_MAX = 128, NO_MATCH = Symbol();
const TEXTS_MAX_BYTES = 16 * 1024 * 1024;
const OID_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;
const COMMIT_HDR = /^C([0-9a-f]{40}|[0-9a-f]{64})$/;
const RAW = /^:\d{6} \d{6} ([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{40}|[0-9a-f]{64}) ([ACDMRT])\d*$/;
const LOG = Object.freeze(["-z", "--topo-order", "--parents", "-m", "--raw", "--no-abbrev", "--no-renames", "--format=%x00C%H%x00%at %P"]), COPIED = "-C75%", NAMES_MAX = 24, NEAR_HASHES = 24, NEAR_VERSIONS = 6, LOGS_MAX = 128, FIXED_MAX = 1024;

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
  const gone = m[3] === "D" || /^0+$/.test(m[2]);
  if (gone && cur.blob) return;
  cur.deleted = gone;
  cur.blob = gone ? null : m[2];
  if (m[3] !== "A") cur.isNew = false;
}

function parseFileLog(text) {
  const out = new Map(), tokens = String(text || "").split("\0");
  let cur = null;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i], hdr = COMMIT_HDR.exec(tok);
    if (hdr && i + 1 < tokens.length) {
      const [first, ...rest] = tokens[++i].split("\n"), [at, ...parents] = first.trim().split(" ");
      cur = out.get(hdr[1]) || { sha: hdr[1], at: Number(at) * 1000, parents, blob: null, deleted: false, isNew: true };
      out.set(cur.sha, cur);
      for (const line of rest) if (line) applyRaw(cur, line);
    } else if (cur && tok) {
      for (const line of tok.split("\n")) if (line) applyRaw(cur, line);
    }
  }
  return [...out.values()].reverse();
}

function createGitHistorySource({ git }) {
  if (!git || typeof git.run !== "function" || typeof git.blobs !== "function") {
    throw new TypeError("A Git history source needs a GitHistory.");
  }
  const logs = new Map(), known = new Map(), fixed = new Map();
  let lastHead = "", headSync = null, knownBytes = 0;
  const sizeOf = v => (typeof v === "string" ? v.length * 2 : 0);

  const reading = new Map();
  const texts = async blobs => {
    const local = new Map(), wanted = [], batches = new Set();
    for (const b of blobs) {
      if (!b || local.has(b)) continue;
      local.set(b, known.get(b));
      if (known.has(b)) continue;
      if (reading.has(b)) batches.add(reading.get(b));
      else wanted.push(b);
    }
    if (wanted.length) {
      const batch = git.blobs(wanted, { maxBytes: MAX_BYTES }).finally(() => {
        for (const b of wanted) reading.delete(b);
      });
      for (const b of wanted) reading.set(b, batch);
      batches.add(batch);
    }
    for (const results of await Promise.all(batches)) {
      for (const [b, e] of results) if (local.has(b) && typeof e?.text === "string" && !e.truncated) local.set(b, e.text);
    }
    for (const [b, v] of local) {
      if (v === undefined) continue;
      knownBytes += sizeOf(v) - sizeOf(known.get(b));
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
          if (typeof git.isAncestor === "function" && [...logs.values()].some(e => e.misses.size)) {
            if (await git.isAncestor(from, head)) {
              const names = await log(["--format=", "--name-only", "--no-renames", "-m", "-z"], `${from}..${head}`);
              touched = new Set(names.split("\0"));
            }
          } else {
            touched = new Set();
            for (const e of await git.diff(from, head)) {
              if (e.path) touched.add(e.path);
              if (e.oldPath) touched.add(e.oldPath);
            }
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

  const once = (key, read) => {
    const hit = fixed.get(key) || read();
    fixed.delete(key); fixed.set(key, hit);
    while (fixed.size > FIXED_MAX) fixed.delete(fixed.keys().next().value);
    hit.catch(() => fixed.delete(key));
    return hit;
  };

  const log = async (options, rev, spec = []) => {
    const { stdout } = await git.run(["log", ...options, rev, "--", ...spec], { maxBuffer: 64 * 1024 * 1024 });
    return Buffer.isBuffer(stdout) ? stdout.toString("utf8") : String(stdout || "");
  };
  const readLog = async (name, rev) => {
    const spec = [`:(literal)${name}`], list = parseFileLog(await log(LOG, rev, spec));
    if (typeof git.diff === "function" && list.some(x => x.blob && !x.isNew)) {
      const merges = await log(["--merges", "-m", "--no-renames", "--diff-filter=A", "--format=%H %P"], rev, spec);
      const parents = new Map(merges.trim().split("\n").map(line => { const [sha, ...ids] = line.split(" "); return [sha, ids]; }));
      for (const item of list) if (parents.has(item.sha)) item.originalParents = parents.get(item.sha);
    }
    return list;
  };

  const copyAt = async (parent, sha, name) => {
    const { stdout } = await git.run(["diff", "--raw", "--no-abbrev", "-z", COPIED, "--no-ext-diff", "--no-textconv", "--no-color", parent, sha, "--"], { maxBuffer: 64 * 1024 * 1024 }), tokens = String(stdout || "").split("\0");
    for (let i = 0; i < tokens.length; i++) {
      const [, , newBlob, status] = RAW.exec(tokens[i]) || [];
      if (status === "C" && tokens[i + 2] === name) return { oldPath: tokens[i + 1], path: name, newBlob };
    }
    return null;
  };
  const renamesAt = ({ sha, originalParents }, side, name) => once([sha, side, name].join("\0"), async () => {
    if (typeof git.diff !== "function") return [];
    const entries = [], parents = originalParents || (await log(["-1", "--format=%P"], sha)).trim().split(/\s+/).filter(Boolean);
    for (const parent of parents) {
      const found = (await git.diff(parent, sha)).find(e => e[side] === name && e.oldPath && e.path && e.oldPath !== e.path && e.newBlob) || (side === "path" && parents.length === 1 ? await copyAt(parent, sha, name) : null);
      if (found) entries.push({ oldPath: found.oldPath, newBlob: found.newBlob, parent });
    }
    return entries;
  });

  const lineage = async (path, head) => {
    const items = new Map(), work = [{ name: path, rev: head, heir: null }];
    for (let n = 0; n < work.length && n < NAMES_MAX; n++) {
      const { name, rev, heir } = work[n], list = await (heir ? once(rev + "\0" + name, () => readLog(name, rev)) : readLog(name, rev)), own = new Map();
      if (heir) { const inner = new Set(list.flatMap(x => x.parents)); heir.parents = [...heir.parents, ...list.map(x => x.sha).filter(sha => !inner.has(sha))]; }
      const stands = new Set();
      for (const found of list) {
        const stood = found.parents.filter(sha => stands.has(sha));
        if (found.blob || (!found.deleted && stood.length)) stands.add(found.sha);
        if (!found.deleted && !stands.has(found.sha)) continue;
        const item = items.get(found.sha);
        if (item) item.parents = [...new Set([...item.parents, ...found.parents])];
        else { own.set(found.sha, { ...found }); items.set(found.sha, own.get(found.sha)); }
      }
      for (const item of own.values()) {
        const parents = item.parents.filter(sha => own.has(sha)), stood = parents.filter(sha => stands.has(sha));
        if (item.deleted) {
          const [away] = stood.length === parents.length ? await renamesAt(item, "oldPath", name) : [];
          if (away) item.blob = away.newBlob;
          if (away || stood.length < parents.length) item.deleted = false;
        } else if (item.blob && (item.originalParents || (item.isNew && !stood.length))) {
          for (const origin of await renamesAt(item, "path", name)) work.push({ name: origin.oldPath, rev: origin.parent, heir: item });
        }
      }
    }
    const order = [], seen = new Set();
    for (const root of items.values()) {
      const stack = [root];
      while (stack.length) {
        const item = stack[stack.length - 1], next = seen.has(item.sha) ? null : item.parents.map(sha => items.get(sha)).find(x => x && !seen.has(x.sha) && !stack.includes(x));
        if (next) { stack.push(next); continue; }
        stack.pop();
        if (!seen.has(item.sha)) { seen.add(item.sha); order.push(item); }
      }
    }
    return order;
  };

  const lineageOf = async path => {
    const head = await currentHead(), cached = logs.get(path);
    if (cached && cached.head === head && (head || Date.now() - cached.at < 60000)) return cached.promise;
    const misses = new Set(), promise = lineage(path, head || "HEAD").then(order => ({ order, misses }));
    logs.set(path, { at: Date.now(), head, path, promise, misses });
    while (logs.size > LOGS_MAX) logs.delete(logs.keys().next().value);
    promise.catch(() => { if (logs.get(path)?.promise === promise) logs.delete(path); });
    return promise;
  };

  const after = (order, first) => {
    if (!order.some(x => x.parents.length)) return order.slice(order.indexOf(first) + 1);
    const later = new Set([first.sha]);
    for (const x of order) if (x.parents.some(parent => later.has(parent))) later.add(x.sha);
    return order.filter(x => x !== first && later.has(x.sha));
  };

  const bind = async (commits, { blob, hash, at, locate }, baseId) => {
    if (baseId) {
      const index = commits.findIndex(x => x.sha === baseId && x.blob);
      if (index !== -1) return { index, nearest: false };
    }
    const timed = Number.isFinite(at), order = commits.map((_, i) => i).filter(i => commits[i].blob);
    if (timed) order.sort((a, b) => Math.abs(commits[a].at - at) - Math.abs(commits[b].at - at));
    const byBlob = blob ? order.find(i => commits[i].blob === blob) : undefined;
    if (byBlob !== undefined) return { index: byBlob, nearest: false };
    if (hash) {
      const near = order.slice(0, timed ? NEAR_HASHES : order.length), read = await texts(near.map(i => commits[i].blob));
      const found = near.find(i => typeof read(commits[i].blob) === "string" && digest(read(commits[i].blob)) === hash);
      if (found !== undefined) return { index: found, nearest: false };
    }
    if (typeof locate !== "function") return null;
    let complete = true;
    const placed = async (list, when = () => "far") => {
      const read = await texts(list.map(i => commits[i].blob)), out = [];
      for (const index of list) {
        const body = read(commits[index].blob);
        let place = null;
        if (typeof body !== "string") { complete = false; continue; }
        try { place = locate(body, when(index)); } catch { complete = false; }
        if (place && Number.isInteger(place.from) && Number.isInteger(place.to) && place.to > place.from) out.push({ index, place });
      }
      return out;
    };
    if (timed) {
      let before = -1;
      for (let i = commits.length - 1; i >= 0; i--) if (commits[i].blob && commits[i].at <= at) { before = i; break; }
      const near = Array.from({ length: NEAR_VERSIONS }, (_, s) => before + s).filter(i => i >= 0 && i < commits.length && commits[i].blob);
      const [best] = (await placed(near, i => (i === before ? "earlier" : "later"))).sort((x, y) => (y.place.proof || 0) - (x.place.proof || 0));
      if (best) return { ...best, nearest: true };
    }
    for (let end = commits.length; end > 0; end -= 16) {
      const batch = [];
      for (let i = end - 1; i >= Math.max(0, end - 16); i--) if (commits[i].blob) batch.push(i);
      const [found] = await placed(batch);
      if (found) return { ...found, nearest: false };
    }
    return complete ? NO_MATCH : null;
  };

  return Object.freeze({
    kind: "git",
    git,
    revision: () => readRootHeadSync(git.root) || lastHead,
    async versions(path, { blob = "", hash = "", at = null, locate = null, binding = "" } = {}, { base: baseId = "", after: afterId = "", limit = Infinity } = {}) {
      if (typeof path !== "string" || !path || (!blob && !hash && typeof locate !== "function")) return null;
      const { order, misses } = await lineageOf(path);
      const key = binding && JSON.stringify([binding, blob, hash, at, baseId]);
      if (key && misses.has(key)) return null;
      const commits = order.filter(x => x.blob || x.deleted);
      const bound = commits.length ? await bind(commits, { blob, hash, at, locate }, baseId) : null;
      if (bound === NO_MATCH && key) {
        misses.add(key);
        if (misses.size > MISSES_MAX) misses.delete(misses.values().next().value);
      }
      if (!bound || bound === NO_MATCH) return null;
      const first = commits[bound.index], later = [];
      for (const item of after(order, first)) {
        if (!item.blob && !item.deleted) continue;
        const prev = later.at(-1);
        if (!prev || prev.blob !== item.blob || prev.deleted !== item.deleted) later.push(item);
      }
      let next = 0, start = null;
      if (afterId && afterId !== first.sha) {
        const found = later.findIndex(x => x.sha === afterId);
        if (found !== -1) { next = found + 1; start = later[found]; }
      } else if (afterId) start = first;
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
