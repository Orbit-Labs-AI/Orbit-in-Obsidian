"use strict";

const { normalize } = require("./excerpt");
const { lineDiff, diffKeys, trimTrailingSpace, MAX_EDITS } = require("../ui/diff");
const { GitHistory, gitBinary } = require("../node/git-history");
const { parseTrailers } = require("./editing");
const { revealInNote, flashChanges, flashSections, CHANGE_MS } = require("./reveal");
const { getCapability } = require("../runtime/capabilities");
const { t, registerCatalogs } = require("../runtime/i18n");
const { LOGIN_RE: LOGIN } = require("../runtime/login");

registerCatalogs([require("../locales/shared/loading")]);

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const VIEW_GAP = 1800000, LIMIT = 100, HISTORY = 300, CONTEXT = 3, MIN_FOLD = 4, SEEN_KEY = "orbit-changes-seen", SEEN_MAX = 1000;
const VIEW = "orbit-changes", HUB = "orbitChangesView", HOSTS = Object.freeze(["orbit-identity", "orbit-comments", "orbit-notify", "orbit-personal"]);
const SEEN_REG = Symbol.for("orbit.changesSeen.v1"), GIT_POOL_KEY = Symbol.for("orbit.changesGitPool.v1");
const SEEN_SAVE_DELAY_MS = 1000, MAX_GIT_CONCURRENCY = 2, GIT_IDLE_MS = 15000;
const gitPool = (globalThis[GIT_POOL_KEY] ||= new Map()), givenStates = new WeakMap();
const headMarksCache = new WeakMap(), diffModelCache = new WeakMap();

const range = (from, to) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
const validChange = c => Boolean(c) && typeof c === "object" && typeof c.path === "string" && c.path.length > 0
  && (c.base === "" || SHA.test(c.base || "")) && SHA.test(c.head || "");
const blobText = (blobs, spec) => { const b = spec ? blobs.get(spec) : null; return typeof b?.text === "string" ? normalize(b.text) : null; };
const titleOf = p => String(p || "").split("/").at(-1).replace(/\.md$/i, "");
const keyOf = c => `${c.base}:${c.head}:${c.path}`;
const timeOf = v => Date.parse(v || "") || 0;
const identityApi = app => { const api = app?.plugins?.plugins?.["orbit-identity"]?.api; return api?.version === 1 ? api : null; };
const actorOf = app => { try { const l = identityApi(app)?.getActor?.(); return typeof l === "string" && LOGIN.test(l) ? l : ""; } catch { return ""; } };
const report = (app, level, event, fields = {}) => {
  try { app?.orbitDiagnostics?.push?.({ plugin: app?.[HUB]?.active?.plugin?.manifest?.id || "orbit", level, event, ...fields }); } catch {}
};

async function startupTurn(app, work) {
  const slots = app && typeof app === "object" ? app[require("../runtime/startup").STARTUP_REGISTRY_KEY] : null;
  if (!slots || typeof slots.gitSlot !== "function") return work();
  let release = null;
  try { release = await slots.gitSlot(); } catch {}
  try { return await work(); } finally { release?.(); }
}

function enqueueRun(state, app, task) {
  if (state.timer) { clearTimeout(state.timer); state.timer = null; }
  state.leases++;
  let held = true;
  const release = () => { if (!held) return; held = false; state.leases--; state.onIdle?.(); };
  return new Promise((resolve, reject) => {
    const start = () => {
      state.active++;
      Promise.resolve().then(() => startupTurn(app, task)).then(resolve, reject).finally(() => {
        state.active--;
        const next = state.queue.shift();
        if (next) next();
        release();
      });
    };
    if (state.active < MAX_GIT_CONCURRENCY) start();
    else state.queue.push(start);
  });
}

function poolFor(root, gitPath) {
  const key = `${root}\0${gitPath || ""}`;
  let entry = gitPool.get(key);
  if (!entry || entry.git?.closed || entry.git?.disposed) {
    entry = {
      key, git: new GitHistory({ root, gitPath }), active: 0, leases: 0, queue: [], timer: null,
      onIdle() {
        if (this.active > 0 || this.queue.length > 0 || this.leases > 0) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.timer = null;
          if (!this.active && !this.queue.length && !this.leases && gitPool.get(key) === this) {
            gitPool.delete(key);
            try { this.git?.dispose(); } catch {}
          }
        }, GIT_IDLE_MS);
        this.timer.unref?.();
      },
    };
    gitPool.set(key, entry);
  }
  return entry;
}

async function resolveGitState(app, given) {
  if (given) {
    let state = givenStates.get(given);
    if (!state) givenStates.set(given, (state = { active: 0, leases: 0, queue: [], timer: null, onIdle: null }));
    return { state, git: given, pooled: null };
  }
  const root = app?.vault?.adapter?.getBasePath?.();
  if (typeof root !== "string" || !root) throw new Error(t("Changes need a desktop vault that is a Git repository."));
  const entry = poolFor(root, await gitBinary(app));
  return { state: entry, git: entry.git, pooled: entry };
}

function runPooled(app, state, git, pooled, work) {
  return enqueueRun(state, app, async () => {
    try { return await work(git); }
    catch (err) {
      if (pooled && (err?.code === "ORBIT_GIT_DISPOSED" || git?.disposed) && gitPool.get(pooled.key) === pooled) gitPool.delete(pooled.key);
      throw err;
    }
  });
}

async function withGit(app, work, given = null) {
  if (given) return work(given);
  const { state, git, pooled } = await resolveGitState(app, null);
  return runPooled(app, state, git, pooled, work);
}

function movedPaths(app, from) {
  return withGit(app, async git => {
    const head = await git.head();
    if (!head || !SHA.test(from || "") || from === head) return { head, paths: from === head ? new Set() : null };
    if (!(await git.exists(from))) return { head, paths: null };
    const paths = new Set();
    for (const e of await git.diff(from, head)) { paths.add(e.path); if (e.oldPath) paths.add(e.oldPath); }
    return { head, paths };
  });
}

function computeChanges(commits, path, arrived = null) {
  const changes = [];
  let open = null;
  for (const c of commits) {
    const entry = c.paths[0] || { status: "M", path, oldPath: path }, editor = c.login || "";
    const session = parseTrailers(c.message).find(i => i.path === entry.path)?.session || "";
    const joins = open && open.editor === editor && editor && c.parents[0] === open.head
      && (!arrived || arrived.has(open.head) === arrived.has(c.sha))
      && (c.at - open.last < VIEW_GAP || (session && session === open.session));
    if (!joins) {
      open = {
        path: entry.path, oldPath: entry.status === "A" ? "" : entry.oldPath || entry.path,
        base: entry.status === "A" ? "" : c.parents[0] || "", head: c.sha, editor,
        at: c.at, firstAt: c.at, last: c.at, session, commits: 0,
      };
      changes.push(open);
    }
    open.path = entry.path;
    open.head = c.sha;
    open.last = open.at = c.at;
    open.session ||= session;
    open.commits++;
    if (entry.status === "D") open = null;
  }
  return changes.reverse().map(({ last: _l, session: _s, at, firstAt, ...ch }) => ({
    ...ch, at: new Date(at).toISOString(), firstAt: new Date(firstAt).toISOString(), ...(arrived && { afterLook: arrived.has(ch.head) }),
  }));
}

async function readHistory(app, path, { limit = LIMIT, git: given = null, look = null } = {}) {
  const count = Number.isSafeInteger(limit) && limit > 0 ? limit : LIMIT;
  const { state, git, pooled } = await resolveGitState(app, given);
  return runPooled(app, state, git, pooled, async r => {
    const head = await r.head();
    const commits = await r.noteLog(path, count, { rev: head || "HEAD" });
    if (look && !look.path) {
      for (const c of [...commits].reverse()) {
        const rename = c.paths.find(p => p.status === "R" && p.oldPath);
        if (!rename) continue;
        const prior = lastLook(app, look.actor, rename.oldPath);
        if (prior.path) { look = prior; break; }
      }
    }
    let arrived = null;
    if (head && SHA.test(look?.head || "")) {
      try { arrived = look.head === head ? new Set() : await r.reachable(look.head, head); }
      catch { report(app, "info", "changes.previous-head-unavailable"); }
    }
    return { changes: computeChanges(commits, path, arrived), full: commits.length >= count, head, look, base: arrived ? look.head : "" };
  });
}
const listChanges = async (app, path, options = {}) => (await readHistory(app, path, options)).changes;

async function readChange(app, change, { git: given = null } = {}) {
  if (!validChange(change)) throw new Error(t("This change is unavailable."));
  return withGit(app, async git => {
    let oldPath = typeof change.oldPath === "string" ? change.oldPath : change.path;
    const headSpec = `${change.head}:${change.path}`;
    const specs = [change.base && oldPath ? `${change.base}:${oldPath}` : "", headSpec].filter(Boolean);
    let blobs = await git.blobs(specs);
    if (change.base && oldPath && blobs.get(`${change.base}:${oldPath}`)?.missing) {
      let resolved = "";
      if (typeof git.noteLog === "function") {
        try {
          for (const c of await git.noteLog(change.path, 50)) {
            const p = c.paths?.[0];
            if (p?.status === "R" && p.oldPath) { resolved = p.oldPath; break; }
            if (c.sha === change.base) break;
          }
        } catch {}
      }
      if (!resolved && typeof git.diff === "function") {
        resolved = (await git.diff(change.base, change.head)).find(e => e.path === change.path && e.status === "R")?.oldPath || "";
      }
      oldPath = resolved;
      if (oldPath) blobs = new Map([...blobs, ...await git.blobs([`${change.base}:${oldPath}`])]);
    }
    const baseSpec = change.base && oldPath ? `${change.base}:${oldPath}` : "";
    if (blobs.get(baseSpec)?.tooLarge || blobs.get(headSpec)?.tooLarge) throw new Error(t("This note is over 1 MiB, so its changes are not shown."));
    const before = baseSpec ? blobText(blobs, baseSpec) : "", after = blobText(blobs, headSpec);
    return { before: before ?? "", after, oldPath };
  }, given);
}

async function readTexts(git, changes) {
  const sides = c => [c.base && c.oldPath ? `${c.base}:${c.oldPath}` : "", `${c.head}:${c.path}`];
  const blobs = await git.blobs(changes.flatMap(c => sides(c).filter(Boolean))), result = new Map();
  for (const c of changes) {
    const [a, b] = sides(c), before = a ? blobText(blobs, a) : "", after = blobText(blobs, b);
    if (before !== null && after !== null) { result.set(c, { before, after }); continue; }
    try { const r = await readChange(null, c, { git }); if (r.after !== null) result.set(c, { before: r.before, after: r.after }); } catch {}
  }
  return result;
}

function sizes(diff) {
  let added = 0, removed = 0;
  for (const h of diff.hunks) {
    for (let i = h.a0; i < h.a1; i++) if (diff.a[i].trim()) removed++;
    for (let j = h.b0; j < h.b1; j++) if (diff.b[j].trim()) added++;
  }
  return { added, removed };
}
function frontmatterEnd(lines) {
  if (lines[0] !== "---") return -1;
  for (let i = 1; i < lines.length; i++) if (lines[i] === "---" || lines[i] === "...") return i;
  return -1;
}
function headMarks(diff) {
  const cached = diff?.hunks ? headMarksCache.get(diff.hunks) : null, ready = diff.hunks.length === 0 || diff.hunks[0].words !== null;
  if (cached && cached.aLen === diff.a.length && cached.bLen === diff.b.length && cached.hunksLen === diff.hunks.length && cached.wordsReady === ready) {
    return cached.value;
  }
  const lines = new Set(), marks = [], gaps = [], skip = frontmatterEnd(diff.b);
  for (const h of diff.hunks) {
    if (h.b1 === h.b0) { gaps.push(h.b0); continue; }
    const paired = new Map((h.words || []).map(p => [p.b, p]));
    for (let j = h.b0; j < h.b1; j++) {
      if (j <= skip || !diff.b[j].trim()) continue;
      const pair = paired.get(j);
      if (pair && pair.added.length && pair.added.every(([f, to]) => to - f < diff.b[j].length)) {
        for (const [f, to] of pair.added) marks.push({ line: j, from: f, to });
      } else if (!pair || pair.added.length || pair.removed.length) lines.add(j);
    }
  }
  const value = { lines: [...lines], marks, gaps: gaps.filter(l => l > skip) };
  if (diff?.hunks) headMarksCache.set(diff.hunks, { aLen: diff.a.length, bLen: diff.b.length, hunksLen: diff.hunks.length, wordsReady: ready, value });
  return value;
}

function lineMap(head, current) {
  const map = new Map();
  let prefix = 0;
  while (prefix < head.length && prefix < current.length && head[prefix] === current[prefix]) { map.set(prefix, prefix); prefix++; }
  if (prefix === head.length && prefix === current.length) return map;
  let a = prefix, b = prefix;
  for (const h of diffKeys(head, current, MAX_EDITS, trimTrailingSpace)) {
    while (a < h.a0 && b < h.b0) map.set(a++, b++);
    a = h.a1;
    b = h.b1;
  }
  while (a < head.length && b < current.length) map.set(a++, b++);
  return map;
}

function laneLayout(changes, gap = VIEW_GAP) {
  const lane = changes.map(() => 0), edges = [], spans = [], last = new Map();
  for (let i = changes.length - 1; i >= 0; i--) {
    const c = changes[i], ed = c.editor || "", start = timeOf(c.firstAt || c.at), end = Math.max(start, timeOf(c.at));
    let sp = last.get(ed);
    if (!sp || start - sp.end >= gap) { sp = { start, end, members: [] }; spans.push(sp); last.set(ed, sp); }
    sp.end = Math.max(sp.end, end);
    sp.members.push(i);
  }
  const ends = [];
  for (const sp of spans.sort((a, b) => a.start - b.start || b.members[0] - a.members[0])) {
    let free = ends.findIndex(e => e < sp.start);
    if (free < 0) free = ends.push(0) - 1;
    ends[free] = sp.end;
    sp.lane = free;
    for (const i of sp.members) lane[i] = free;
  }
  const trunk = changes.map((_, i) => i).filter(i => lane[i] === 0);
  for (let k = 0; k < trunk.length; k++) edges.push({ from: trunk[k], to: k ? trunk[k - 1] : -1, branch: -1 });
  for (const sp of spans.filter(s => s.lane > 0)) {
    const m = sp.members, oldest = m[0], newest = m.at(-1);
    const before = trunk.find(i => i > oldest), after = trunk.findLast(i => i < newest);
    if (before !== undefined) edges.push({ from: before, to: oldest, branch: oldest });
    for (let k = 1; k < m.length; k++) edges.push({ from: m[k - 1], to: m[k], branch: oldest });
    edges.push({ from: newest, to: after ?? -1, branch: oldest });
  }
  return { lanes: Math.max(1, ends.length), lane, edges };
}

function rangeKeys(keys, anchor, target, extend = false) {
  const from = keys.indexOf(anchor), to = keys.indexOf(target);
  return to < 0 ? [] : !extend || from < 0 ? [keys[to]] : keys.slice(Math.min(from, to), Math.max(from, to) + 1);
}
function netChange(changes) {
  const s = [...changes].sort((a, b) => timeOf(a.at) - timeOf(b.at)), o = s[0], n = s.at(-1);
  return { path: n.path, oldPath: o.oldPath ?? o.path, base: o.base, head: n.head, editor: n.editor, at: n.at, firstAt: o.firstAt || o.at };
}
const plainLine = text => String(text || "")
  .replace(/^\s*(?:>\s*)*(?:[-*+]\s+(?:\[.\]\s+)?|\d{1,9}[.)]\s+|#{1,6}\s+)?/, "")
  .replace(/!?\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2").replace(/!?\[\[([^\]]*)\]\]/g, "$1")
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/==|\*\*|__|~~|`/g, "").replace(/\s+/g, " ").trim();
const clip = (text, limit = 40) => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text);
const fragment = text => plainLine(text).replace(/^[\s\p{Ps}\p{Pd}\p{Po}]+|[\s\p{Pe}]+$/gu, "");

function frontmatterKeys(lines, end, from, to, into) {
  for (let idx = Math.max(from, 1), hi = Math.min(to, end); idx < hi; idx++) {
    for (let i = idx; i > 0; i--) {
      const k = /^([^\s#:-][^:]*):/.exec(lines[i])?.[1]?.trim();
      if (k) { into.add(k); break; }
    }
  }
}
function changeSummary(diff, change = {}) {
  if (!change.base) return { kind: "created", text: "", keys: [] };
  const endA = frontmatterEnd(diff.a), endB = frontmatterEnd(diff.b), keys = new Set();
  let removed = "";
  for (const h of diff.hunks) {
    const pairs = new Map((h.words || []).map(p => [p.b, p])), gone = new Map((h.words || []).map(p => [p.a, p]));
    frontmatterKeys(diff.b, endB, h.b0, h.b1, keys);
    frontmatterKeys(diff.a, endA, h.a0, h.a1, keys);
    for (let j = Math.max(h.b0, endB + 1); j < h.b1; j++) {
      const pair = pairs.get(j), line = diff.b[j];
      const text = pair ? fragment(pair.added.map(([f, to]) => line.slice(f, to)).join(" … ")) : plainLine(line);
      if (text) return { kind: pair && pair.removed.length ? "changed" : "added", text: clip(text), keys: [] };
    }
    for (let i = Math.max(h.a0, endA + 1); i < h.a1 && !removed; i++) {
      const pair = gone.get(i), line = diff.a[i];
      removed = pair ? fragment(pair.removed.map(([f, to]) => line.slice(f, to)).join(" … ")) : plainLine(line);
    }
  }
  if (removed) return { kind: "removed", text: clip(removed), keys: [] };
  if (keys.size) return { kind: "properties", text: "", keys: [...keys] };
  if (change.oldPath && change.oldPath !== change.path) return { kind: "renamed", text: titleOf(change.path), keys: [] };
  return { kind: "none", text: "", keys: [] };
}

function propertyChanges(before, after) {
  const a = before && typeof before === "object" ? before : {}, b = after && typeof after === "object" ? after : {}, list = [];
  const text = v => clip(v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v), 28);
  const items = v => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]).map(text);
  for (const key of [...new Set([...Object.keys(b), ...Object.keys(a)])]) {
    const had = Object.hasOwn(a, key), has = Object.hasOwn(b, key);
    if (had && has && JSON.stringify(a[key]) === JSON.stringify(b[key])) continue;
    if (Array.isArray(a[key]) || Array.isArray(b[key])) {
      const from = items(a[key]), to = items(b[key]);
      const added = to.filter(i => !from.includes(i)), removed = from.filter(i => !to.includes(i));
      list.push(added.length || removed.length ? { key, kind: "list", added, removed } : { key, kind: "changed", from: from.join(", "), to: to.join(", ") });
    } else if (!had) list.push({ key, kind: "added", to: text(b[key]) });
    else if (!has) list.push({ key, kind: "removed", from: text(a[key]) });
    else {
      let from = text(a[key]), to = text(b[key]);
      const yr = /^(\d{4})-\d{2}-\d{2}/, yf = yr.exec(from)?.[1];
      if (yf && yf === yr.exec(to)?.[1]) { from = from.slice(5); to = to.slice(5); }
      list.push({ key, kind: "changed", from, to });
    }
  }
  return list;
}

function headingsOf(lines, after = -1) {
  const list = [];
  let fence = null;
  for (let i = after + 1; i < lines.length; i++) {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(lines[i]);
    if (m) {
      if (!fence) fence = m[1];
      else if (m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      continue;
    }
    const h = fence ? null : /^\s{0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(lines[i]);
    if (h) list.push({ line: i, level: h[1].length, text: plainLine(h[2]) });
  }
  return list;
}
function trailAt(headings, line) {
  const trail = [];
  let level = 7;
  for (let i = headings.length - 1; i >= 0 && level > 1; i--) {
    if (headings[i].line < line && headings[i].level < level) { trail.unshift(headings[i].text); level = headings[i].level; }
  }
  return trail;
}
function lineOwners(steps, { added = new Map(), removed = new Map() } = {}) {
  for (const s of steps) {
    const a = String(s.before ?? "").split("\n"), b = String(s.after ?? "").split("\n");
    for (const h of diffKeys(a, b, MAX_EDITS, trimTrailingSpace)) {
      for (let i = h.a0; i < h.a1; i++) if (a[i].trim()) removed.set(trimTrailingSpace(a[i]), s.editor || "");
      for (let j = h.b0; j < h.b1; j++) if (b[j].trim()) added.set(trimTrailingSpace(b[j]), s.editor || "");
    }
  }
  return { added, removed };
}
function hunkOwners(diff, h, owners) {
  const found = new Set();
  const scan = (lines, from, to, map) => {
    for (let i = from; i < to; i++) {
      if (!lines[i].trim()) continue;
      const k = trimTrailingSpace(lines[i]);
      if (map.has(k)) found.add(map.get(k));
    }
  };
  scan(diff.a, h.a0, h.a1, owners.removed);
  scan(diff.b, h.b0, h.b1, owners.added);
  return [...found];
}

function diffModel(diff, { hunks = diff.hunks, props = false, context = CONTEXT, minFold = MIN_FOLD } = {}) {
  const fullHunks = hunks === diff.hunks, optKey = `${props ? 1 : 0}:${context}:${minFold}`;
  if (fullHunks && diff?.hunks) {
    const e = diffModelCache.get(diff.hunks)?.get(optKey);
    if (e && e.aLen === diff.a.length && e.bLen === diff.b.length && e.hunksLen === diff.hunks.length && e.firstB === diff.b[0] && e.lastB === diff.b.at(-1)) {
      return e.result;
    }
  }
  const skipA = props ? -1 : frontmatterEnd(diff.a), skipB = props ? -1 : frontmatterEnd(diff.b);
  const endB = diff.b.length - (diff.b.length > 1 && diff.b.at(-1) === "" ? 1 : 0), start = skipB + 1;
  const old = new Int32Array(diff.b.length).fill(-1);
  let a = 0, b = 0;
  for (const h of diff.hunks) { while (a < h.a0 && b < h.b0) old[b++] = a++; a = h.a1; b = h.b1; }
  while (a < diff.a.length && b < diff.b.length) old[b++] = a++;
  const shown = hunks.map(h => {
    const a0 = Math.max(h.a0, skipA + 1), b0 = Math.max(h.b0, start);
    return { h, a0, b0, a1: Math.max(a0, h.a1), b1: Math.max(b0, Math.min(h.b1, endB)) };
  }).filter(s => s.a1 > s.a0 || s.b1 > s.b0);
  const segments = [], headings = headingsOf(diff.b, skipB), result = { segments, headings, old };
  if (shown.length) {
    let block = null;
    const open = line => segments.push((block = { type: "block", trail: trailAt(headings, line), hunks: [], rows: [] }));
    const same = (f, to) => { for (let j = f; j < to; j++) block.rows.push({ kind: "context", a: old[j], b: j }); };
    for (let k = 0; k <= shown.length; k++) {
      const prev = shown[k - 1], next = shown[k], g0 = prev ? prev.b1 : start, g1 = Math.max(g0, next ? next.b0 : endB);
      const head = prev ? Math.min(g1, g0 + context) : g0, tail = next ? Math.max(head, g1 - context) : g1;
      if (prev) same(g0, head);
      if (tail - head >= minFold) { segments.push({ type: "fold", from: head, to: tail, leading: !prev, trailing: !next }); block = null; }
      else if (tail > head) { if (!block) open(next ? next.b0 : head); same(head, tail); }
      if (!next) break;
      if (!block) open(next.b0);
      same(tail, g1);
      block.rows.push({ kind: "change", removed: range(next.a0, next.a1), added: range(next.b0, next.b1) });
      block.hunks.push(next.h);
    }
  }
  if (fullHunks && diff?.hunks) {
    let bucket = diffModelCache.get(diff.hunks);
    if (!bucket) diffModelCache.set(diff.hunks, (bucket = new Map()));
    bucket.set(optKey, { aLen: diff.a.length, bLen: diff.b.length, hunksLen: diff.hunks.length, firstB: diff.b[0], lastB: diff.b.at(-1), result });
  }
  return result;
}

function storedSeen(app) {
  let v = null;
  try { v = typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(SEEN_KEY) : null; } catch {}
  if (!v || typeof v !== "object" || !Number.isSafeInteger(v.since)) return null;
  const notes = new Map();
  if (v.notes && typeof v.notes === "object") {
    for (const [k, at] of Object.entries(v.notes)) if (Number.isSafeInteger(at)) notes.set(k, at);
  }
  return { since: v.since, notes, heads: v.heads || {} };
}
function seenRegistry(app) {
  if (!app || typeof app !== "object") return null;
  if (app[SEEN_REG]) return app[SEEN_REG];
  const reg = { since: null, marks: new Map(), timer: null };
  try { Object.defineProperty(app, SEEN_REG, { value: reg, configurable: true, enumerable: false, writable: false }); } catch {}
  return reg;
}
function scheduleSeenSave(app, reg) {
  if (reg.timer) return;
  reg.timer = setTimeout(() => { reg.timer = null; flushSeen(app, reg); }, SEEN_SAVE_DELAY_MS);
  reg.timer.unref?.();
}
function flushSeen(app, reg = app?.[SEEN_REG]) {
  if (!reg) return;
  if (reg.timer) { clearTimeout(reg.timer); reg.timer = null; }
  if (!reg.marks.size && reg.since === null) return;
  const stored = storedSeen(app), notes = stored?.notes || new Map();
  const heads = new Map(Object.entries(stored?.heads || {}));
  for (const [k, at] of reg.marks) {
    if (notes.get(k) > at) continue;
    notes.set(k, at);
    heads.set(k, reg.heads?.get(k));
  }
  const since = stored?.since ?? reg.since ?? Date.now(), kept = [...notes].sort((a, b) => b[1] - a[1]).slice(0, SEEN_MAX);
  const revisions = kept.filter(([k]) => SHA.test(heads.get(k) || "")).map(([k]) => [k, heads.get(k)]);
  try {
    app.saveLocalStorage?.(SEEN_KEY, { since, notes: Object.fromEntries(kept), ...(revisions.length && { heads: Object.fromEntries(revisions) }) });
    reg.marks.clear(); reg.heads?.clear(); reg.since = null;
  }
  catch { scheduleSeenSave(app, reg); }
}
function lastLook(app, actor, path) {
  const reg = seenRegistry(app), stored = storedSeen(app);
  if (!stored && reg && reg.since === null) { reg.since = Date.now(); scheduleSeenSave(app, reg); }
  const base = stored || { since: reg?.since ?? Date.now(), notes: new Map() };
  let found;
  for (const k of [`${actor || ""}\0${path}`, `\0${path}`]) {
    for (const [at, head] of [[reg?.marks.get(k), reg?.heads?.get(k)], [base.notes.get(k), base.heads?.[k]]]) {
      if (Number.isSafeInteger(at) && (!found || at > found.at)) found = { actor, at, path, head: SHA.test(head || "") ? head : "" };
    }
  }
  return found || { actor, at: base.since };
}
const lastSeen = (app, actor, path) => lastLook(app, actor, path).at;
const afterLook = (c, since) => c.afterLook ?? timeOf(c.at) > since;
function markSeen(app, actor, path, at = Date.now(), head = "") {
  const reg = seenRegistry(app);
  if (!reg || typeof path !== "string" || !path || !Number.isSafeInteger(at)) return;
  const k = `${actor || ""}\0${path}`;
  if (reg.marks.get(k) > at) return;
  reg.marks.set(k, at);
  (reg.heads ||= new Map()).set(k, head);
  scheduleSeenSave(app, reg);
}

async function revealChange(app, change, options = {}) {
  const line = Number.isSafeInteger(options?.line) && options.line >= 0 ? options.line : undefined;
  const path = typeof options?.path === "string" && options.path ? options.path : change?.path;
  const open = { focus: options?.focus !== false, ...(options?.newLeaf ? { newLeaf: options.newLeaf } : {}) };
  const file = () => (path ? app?.vault?.getAbstractFileByPath?.(path) : null);
  const fallback = async () => { try { if (file()) await revealInNote(app, { path, line, flash: line !== undefined }, open); } catch {} return false; };
  if (!(typeof options?.valid === "function" ? options.valid : validChange)(change) || !file()) return fallback();
  let texts;
  try { texts = typeof options?.read === "function" ? await options.read(change) : await readChange(app, change, { git: options?.git || null }); }
  catch { return fallback(); }
  if (texts.after === null) return fallback();
  const diff = lineDiff(texts.before, texts.after), found = headMarks(diff);
  if (!found.lines.length && !found.marks.length && !found.gaps.length) return fallback();
  const place = current => {
    const map = lineMap(diff.b, current.split("\n")), lines = found.lines.map(i => map.get(i)).filter(Number.isInteger);
    for (const g of found.gaps) {
      const at = map.get(Math.min(g, diff.b.length - 1)) ?? map.get(g - 1);
      if (Number.isInteger(at) && !found.lines.length && !found.marks.length) lines.push(at);
    }
    const marks = found.marks.map(m => ({ ...m, line: map.get(m.line) })).filter(m => Number.isInteger(m.line));
    return { lines, marks, first: Math.min(...lines, ...marks.map(m => m.line)) };
  };
  let saved;
  try { saved = normalize(await app.vault.cachedRead(file())); } catch { saved = texts.after; }
  let spot = place(saved);
  if (!Number.isFinite(spot.first)) return fallback();
  let opened;
  try { opened = await revealInNote(app, { path, line: spot.first, flash: false }, open); } catch { return fallback(); }
  if (!opened?.ok) return fallback();
  const view = opened.leaf?.view || app.workspace.getLeavesOfType?.("markdown").find(i => i.view?.file?.path === path)?.view;
  const mode = view?.getMode?.();
  if (mode === "source" && view.editor?.cm) {
    const live = normalize(view.editor.cm.state.doc.toString());
    if (live !== saved) spot = place(live);
  }
  const ms = Number.isSafeInteger(options?.flashMs) ? options.flashMs : CHANGE_MS;
  try {
    if (mode === "source" && view.editor?.cm) return flashChanges(view.editor.cm, { lines: spot.lines, marks: spot.marks }, ms) > 0;
    if (mode === "preview") return (await flashSections(view, [...spot.lines, ...spot.marks.map(m => m.line)], ms)) > 0;
  } catch {}
  return false;
}

function compareStamps(a, b) {
  const parts = v => {
    if (typeof v === "number" && Number.isFinite(v)) return [v, 0, 0, ""];
    const m = String(v || "0.0.0").match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
    return m ? [+m[1], +m[2], +m[3], m[4] || "~"] : [0, 0, 0, ""];
  };
  const pa = parts(a), pb = parts(b);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return pa[3] === pb[3] ? 0 : String(pa[3]).localeCompare(String(pb[3]), "en", { numeric: true });
}
const hubOf = app => (app[HUB] == null ? (app[HUB] = { version: 1, owners: [], active: null }) : app[HUB]?.version === 1 && Array.isArray(app[HUB].owners) ? app[HUB] : null);
let ChangesView = null;
const viewClass = () => (ChangesView ||= require("./changes-view").changesViewClass(module.exports));

function activate(app, hub, owner) {
  const saved = [];
  for (const leaf of app.workspace?.getLeavesOfType?.(VIEW) || []) try { saved.push({ leaf, state: leaf.getViewState?.() }); } catch {}
  if (hub.active && hub.active !== owner) try { app.viewRegistry.unregisterView?.(VIEW); } catch {}
  hub.active = owner;
  if (!app.viewRegistry.getViewCreatorByType?.(VIEW)) app.viewRegistry.registerView(VIEW, owner.create);
  for (const e of saved) if (e.state) try { if (!e.leaf.getViewState?.()?.state?.path && e.state?.state?.path) void e.leaf.setViewState?.(e.state); } catch {}
}
function release(app, owner) {
  const hub = app[HUB];
  if (hub?.version !== 1 || !Array.isArray(hub.owners)) return;
  hub.owners = hub.owners.filter(i => i !== owner);
  if (hub.active !== owner) return;
  hub.active = null;
  try { app.viewRegistry.unregisterView(VIEW); } catch {}
  const next = [...hub.owners].filter(i => i.plugin?._loaded !== false).sort((a, b) => compareStamps(b.stamp, a.stamp))[0];
  if (next) { activate(app, hub, next); return; }
  if (owner.plugin?._userDisabled) try { app.workspace.detachLeavesOfType(VIEW); } catch {}
  delete app[HUB];
}
function registerChangesView(plugin, options = {}) {
  const app = plugin?.app, hub = typeof app?.viewRegistry?.registerView === "function" && typeof plugin.register === "function" ? hubOf(app) : null;
  if (!hub) return false;
  const stamp = options.stamp || plugin?.manifest?.version || "0.0.0";
  let owner = hub.owners.find(i => i.plugin === plugin);
  if (!owner) {
    owner = { plugin, stamp, create: leaf => new (viewClass())(leaf) };
    plugin.register(() => flushSeen(app));
    hub.owners.push(owner);
    plugin.register(() => release(app, owner));
  } else owner.stamp = stamp;
  if (!hub.active || compareStamps(owner.stamp, hub.active.stamp) > 0) activate(app, hub, owner);
  return true;
}
function followPath(app, path) {
  if (app?.vault?.getAbstractFileByPath?.(path)) return path;
  try {
    const cap = getCapability(app, "moves")?.resolve?.(path);
    if (typeof cap === "string" && cap) return cap;
    const next = identityApi(app)?.moves?.resolve?.(path);
    return typeof next === "string" && next ? next : path;
  } catch { return path; }
}
const leafPath = (app, leaf) => { try { const s = leaf?.getViewState?.()?.state?.path; return typeof s === "string" && s ? followPath(app, s) : ""; } catch { return ""; } };
async function openChanges(app, path, options = {}) {
  if (typeof path !== "string" || !path) throw new Error(t("This change is unavailable."));
  const where = followPath(app, path), actor = actorOf(app), ws = app.workspace;
  const look = Number.isSafeInteger(options?.since) ? null : options.look || lastLook(app, actor, where);
  const since = look ? look.at : options.since;
  const find = () => ws.getLeavesOfType(VIEW).find(l => leafPath(app, l) === where), existing = find();
  if (!app?.[HUB]?.active && !app?.viewRegistry?.getViewCreatorByType?.(VIEW)) {
    const host = HOSTS.map(id => app?.plugins?.plugins?.[id]).find(p => p && p._loaded !== false);
    if (!host || !registerChangesView(host)) throw new Error(t("Enable Orbit Identity to see the changes of a note."));
  }
  const leaf = existing || find() || ws.getLeaf("tab");
  await leaf.setViewState({ type: VIEW, active: true, state: { path: where, since, ...(look && { look }), ...(validChange(options?.change) ? { change: options.change } : {}) } });
  try { await ws.revealLeaf?.(leaf); } catch { report(app, "info", "changes.reveal-failed"); }
  if (typeof getCapability(app, "changes")?.open === "function" && actor === actorOf(app)) {
    markSeen(app, actor, where, Date.now(), lastLook(app, actor, where).head);
  }
  try { options?.onSeen?.(); } catch (err) { report(app, "warn", "changes.on-seen-failed", { data: { error: err?.name || "Error" } }); }
  return leaf;
}

module.exports = {
  revealChange, openChanges, registerChangesView, listChanges, movedPaths, readChange, lastSeen, lastLook, afterLook, markSeen, flushSeen,
  headMarks, lineMap, sizes, validChange, laneLayout, rangeKeys, netChange, changeSummary, propertyChanges, headingsOf,
  trailAt, lineOwners, hunkOwners, diffModel, VIEW_TYPE: VIEW, readHistory, readTexts, computeChanges, startupTurn,
  followPath, report, actorOf, identityApi, frontmatterEnd, keyOf, timeOf, titleOf, NOTE_CHANGES_LIMIT: LIMIT,
  VIEW_HISTORY_LIMIT: HISTORY, SEEN_SAVE_DELAY_MS,
};
