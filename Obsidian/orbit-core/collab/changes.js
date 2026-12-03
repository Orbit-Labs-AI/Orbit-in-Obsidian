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
const VIEW_GAP = 30 * 60000, LIMIT = 100, HISTORY = 300, CONTEXT = 3, MIN_FOLD = 4, SEEN_KEY = "orbit-changes-seen", SEEN_MAX = 1000;
const VIEW = "orbit-changes", HUB = "orbitChangesView", HOSTS = Object.freeze(["orbit-identity", "orbit-comments", "orbit-notify", "orbit-personal"]);
const SEEN_REGISTRY_KEY = Symbol.for("orbit.changesSeen.v1");
const SEEN_SAVE_DELAY_MS = 1000;

function validChange(change) {
  return Boolean(change) && typeof change === "object" && typeof change.path === "string" && change.path.length > 0
    && (change.base === "" || SHA.test(change.base || "")) && SHA.test(change.head || "");
}
const MAX_GIT_CONCURRENCY = 2, GIT_IDLE_MS = 15000;
const gitPool = new Map(), givenStates = new WeakMap();

function startupSlots(app) {
  if (!app || typeof app !== "object") return null;
  const scheduler = app[require("../runtime/startup").STARTUP_REGISTRY_KEY];
  return scheduler && typeof scheduler.gitSlot === "function" ? scheduler : null;
}

async function startupTurn(app, work) {
  const slots = startupSlots(app);
  if (!slots) return work();
  let release = null;
  try { release = await slots.gitSlot(); } catch { release = null; }
  try { return await work(); } finally { release?.(); }
}

function holdEntry(state) {
  if (state.timer) { clearTimeout(state.timer); state.timer = null; }
  state.leases++;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    state.leases--;
    state.onIdle?.();
  };
}

function enqueueRun(state, app, task) {
  const release = holdEntry(state);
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
      key,
      git: new GitHistory({ root, gitPath }),
      active: 0,
      leases: 0,
      queue: [],
      timer: null,
      onIdle() {
        if (this.active > 0 || this.queue.length > 0 || this.leases > 0) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.timer = null;
          if (this.active === 0 && this.queue.length === 0 && this.leases === 0 && gitPool.get(key) === this) {
            gitPool.delete(key);
            try { this.git?.dispose(); } catch { return; }
          }
        }, GIT_IDLE_MS);
        this.timer.unref?.();
      },
    };
    gitPool.set(key, entry);
  }
  return entry;
}

function stateForGiven(git) {
  let state = givenStates.get(git);
  if (!state) {
    state = { active: 0, leases: 0, queue: [], timer: null, onIdle: null };
    givenStates.set(git, state);
  }
  return state;
}

async function resolveGitState(app, given) {
  if (given) return { state: stateForGiven(given), git: given, pooled: null };
  const root = app?.vault?.adapter?.getBasePath?.();
  if (typeof root !== "string" || !root) throw new Error(t("Changes need a desktop vault that is a Git repository."));
  const entry = poolFor(root, await gitBinary(app));
  return { state: entry, git: entry.git, pooled: entry };
}

async function runPooled(app, state, git, pooled, work) {
  return enqueueRun(state, app, async () => {
    try {
      return await work(git);
    } catch (error) {
      if (pooled && (error?.code === "ORBIT_GIT_DISPOSED" || git?.disposed) && gitPool.get(pooled.key) === pooled) {
        gitPool.delete(pooled.key);
      }
      throw error;
    }
  });
}

async function withGit(app, work, given = null) {
  if (given) return work(given);
  const { state, git, pooled } = await resolveGitState(app, null);
  return runPooled(app, state, git, pooled, work);
}
const blobText = (blobs, spec) => { const blob = spec ? blobs.get(spec) : null; return typeof blob?.text === "string" ? normalize(blob.text) : null; };
const titleOf = path => String(path || "").split("/").at(-1).replace(/\.md$/i, "");
const keyOf = change => `${change.base}:${change.head}:${change.path}`;
const timeOf = value => Date.parse(value || "") || 0;

async function movedPaths(app, from) {
  return withGit(app, async git => {
    const head = await git.head();
    if (!head || !SHA.test(from || "") || from === head) return { head, paths: from === head ? new Set() : null };
    if (!(await git.exists(from))) return { head, paths: null };
    const paths = new Set();
    for (const entry of await git.diff(from, head)) { paths.add(entry.path); if (entry.oldPath) paths.add(entry.oldPath); }
    return { head, paths };
  });
}
function computeChanges(commits, path) {
  const changes = [];
  let open = null;
  for (const commit of commits) {
    const entry = commit.paths[0] || { status: "M", path, oldPath: path }, editor = commit.login || "";
    const session = parseTrailers(commit.message).find(item => item.path === entry.path)?.session || "";
    const joins = open && open.editor === editor && editor && commit.parents[0] === open.head && (commit.at - open.last < VIEW_GAP || (session && session === open.session));
    if (!joins) {
      open = { path: entry.path, oldPath: entry.status === "A" ? "" : entry.oldPath || entry.path, base: entry.status === "A" ? "" : commit.parents[0] || "",
        head: commit.sha, editor, at: commit.at, firstAt: commit.at, last: commit.at, session, commits: 0 };
      changes.push(open);
    }
    open.path = entry.path; open.head = commit.sha; open.last = commit.at; open.at = commit.at; open.session = session || open.session; open.commits++;
    if (entry.status === "D") open = null;
  }
  return changes.reverse().map(({ last: _last, session: _session, at, firstAt, ...change }) => ({ ...change, at: new Date(at).toISOString(), firstAt: new Date(firstAt).toISOString() }));
}
async function readHistory(app, path, { limit = LIMIT, git: given = null } = {}) {
  const count = Number.isSafeInteger(limit) && limit > 0 ? limit : LIMIT;
  const { state, git, pooled } = await resolveGitState(app, given);
  return runPooled(app, state, git, pooled, async reader => {
    const commits = await reader.noteLog(path, count);
    return { changes: computeChanges(commits, path), full: commits.length >= count };
  });
}

async function listChanges(app, path, options = {}) {
  return (await readHistory(app, path, options)).changes;
}

async function readChange(app, change, { git: given = null } = {}) {
  if (!validChange(change)) throw new Error(t("This change is unavailable."));
  return withGit(app, async git => {
    let oldPath = typeof change.oldPath === "string" ? change.oldPath : change.path;
    const specs = [change.base && oldPath ? `${change.base}:${oldPath}` : "", `${change.head}:${change.path}`].filter(Boolean);
    let blobs = await git.blobs(specs);
    if (change.base && oldPath && blobs.get(`${change.base}:${oldPath}`)?.missing) {
      const moved = (await git.diff(change.base, change.head)).find(entry => entry.path === change.path && entry.status === "R");
      oldPath = moved?.oldPath || "";
      if (oldPath) blobs = new Map([...blobs, ...await git.blobs([`${change.base}:${oldPath}`])]);
    }
    const before = change.base && oldPath ? blobText(blobs, `${change.base}:${oldPath}`) : "", after = blobText(blobs, `${change.head}:${change.path}`);
    if (before === null && blobs.get(`${change.base}:${oldPath}`)?.tooLarge) throw new Error(t("This note is over 1 MiB, so its changes are not shown."));
    return { before: before ?? "", after, oldPath };
  }, given);
}
async function readTexts(git, changes) {
  const sides = change => [change.base && change.oldPath ? `${change.base}:${change.oldPath}` : "", `${change.head}:${change.path}`];
  const blobs = await git.blobs(changes.flatMap(change => sides(change).filter(Boolean))), result = new Map();
  for (const change of changes) {
    const [a, b] = sides(change), before = a ? blobText(blobs, a) : "", after = blobText(blobs, b);
    if (before !== null && after !== null) { result.set(change, { before, after }); continue; }
    try { const read = await readChange(null, change, { git }); if (read.after !== null) result.set(change, { before: read.before, after: read.after }); }
    catch {}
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
const headMarksCache = new WeakMap();
function headMarks(diff) {
  const cached = diff?.hunks ? headMarksCache.get(diff.hunks) : null;
  if (cached && cached.aLen === diff.a.length && cached.bLen === diff.b.length && cached.hunksLen === diff.hunks.length
    && cached.wordsReady === (diff.hunks.length === 0 || diff.hunks[0].words !== null)) {
    return cached.value;
  }
  const lines = new Set(), marks = [], gaps = [], skip = frontmatterEnd(diff.b);
  for (const h of diff.hunks) {
    if (h.b1 === h.b0) { gaps.push(h.b0); continue; }
    const paired = new Map((h.words || []).map(pair => [pair.b, pair]));
    for (let j = h.b0; j < h.b1; j++) {
      if (j <= skip || !diff.b[j].trim()) continue;
      const pair = paired.get(j);
      if (pair && pair.added.length && pair.added.every(([from, to]) => to - from < diff.b[j].length)) for (const [from, to] of pair.added) marks.push({ line: j, from, to });
      else if (!pair || pair.added.length || pair.removed.length) lines.add(j);
    }
  }
  const value = { lines: [...lines], marks, gaps: gaps.filter(line => line > skip) };
  if (diff?.hunks) {
    headMarksCache.set(diff.hunks, {
      aLen: diff.a.length,
      bLen: diff.b.length,
      hunksLen: diff.hunks.length,
      wordsReady: diff.hunks.length === 0 || diff.hunks[0].words !== null,
      value,
    });
  }
  return value;
}
function lineMap(head, current) {
  const map = new Map();
  const hLen = head.length, cLen = current.length;
  let prefix = 0;
  while (prefix < hLen && prefix < cLen && head[prefix] === current[prefix]) {
    map.set(prefix, prefix);
    prefix++;
  }
  if (prefix === hLen && prefix === cLen) return map;
  const hunks = diffKeys(head, current, MAX_EDITS, trimTrailingSpace);
  let a = prefix, b = prefix;
  for (let idx = 0; idx < hunks.length; idx++) {
    const h = hunks[idx];
    while (a < h.a0 && b < h.b0) map.set(a++, b++);
    a = h.a1; b = h.b1;
  }
  while (a < hLen && b < cLen) map.set(a++, b++);
  return map;
}

function laneLayout(changes, gap = VIEW_GAP) {
  const lane = changes.map(() => 0), edges = [], spans = [], last = new Map();
  for (let index = changes.length - 1; index >= 0; index--) {
    const change = changes[index], editor = change.editor || "", start = timeOf(change.firstAt || change.at), end = Math.max(start, timeOf(change.at));
    let span = last.get(editor);
    if (!span || start - span.end >= gap) { span = { start, end, members: [] }; spans.push(span); last.set(editor, span); }
    span.end = Math.max(span.end, end); span.members.push(index);
  }
  const ends = [];
  for (const span of spans.sort((a, b) => a.start - b.start || b.members[0] - a.members[0])) {
    let free = ends.findIndex(end => end < span.start);
    if (free < 0) free = ends.push(0) - 1;
    ends[free] = span.end; span.lane = free;
    for (const index of span.members) lane[index] = free;
  }
  const trunk = changes.map((_, index) => index).filter(index => lane[index] === 0);
  for (let k = 0; k < trunk.length; k++) edges.push({ from: trunk[k], to: k ? trunk[k - 1] : -1, branch: -1 });
  for (const span of spans.filter(item => item.lane > 0)) {
    const members = span.members, oldest = members[0], newest = members.at(-1);
    const before = trunk.find(index => index > oldest), after = trunk.findLast(index => index < newest);
    if (before !== undefined) edges.push({ from: before, to: oldest, branch: oldest });
    for (let k = 1; k < members.length; k++) edges.push({ from: members[k - 1], to: members[k], branch: oldest });
    edges.push({ from: newest, to: after ?? -1, branch: oldest });
  }
  return { lanes: Math.max(1, ends.length), lane, edges };
}
function rangeKeys(keys, anchor, target, extend = false) {
  const from = keys.indexOf(anchor), to = keys.indexOf(target);
  if (to < 0) return [];
  if (!extend || from < 0) return [keys[to]];
  return keys.slice(Math.min(from, to), Math.max(from, to) + 1);
}
function netChange(changes) {
  const sorted = [...changes].sort((a, b) => timeOf(a.at) - timeOf(b.at)), oldest = sorted[0], newest = sorted.at(-1);
  return { path: newest.path, oldPath: oldest.oldPath ?? oldest.path, base: oldest.base, head: newest.head, editor: newest.editor, at: newest.at, firstAt: oldest.firstAt || oldest.at };
}
function plainLine(text) {
  return String(text || "").replace(/^\s*(?:>\s*)*(?:[-*+]\s+(?:\[.\]\s+)?|\d{1,9}[.)]\s+|#{1,6}\s+)?/, "")
    .replace(/!?\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2").replace(/!?\[\[([^\]]*)\]\]/g, "$1").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/==|\*\*|__|~~|`/g, "").replace(/\s+/g, " ").trim();
}
const clip = (text, limit = 40) => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text);
const fragment = text => plainLine(text).replace(/^[\s\p{Ps}\p{Pd}\p{Po}]+|[\s\p{Pe}]+$/gu, "");
function frontmatterKeys(lines, end, indices, into) {
  for (const index of indices) {
    if (index <= 0 || index >= end) continue;
    for (let i = index; i > 0; i--) { const key = /^([^\s#:-][^:]*):/.exec(lines[i])?.[1]?.trim(); if (key) { into.add(key); break; } }
  }
}
function changeSummary(diff, change = {}) {
  if (!change.base) return { kind: "created", text: "", keys: [] };
  const endA = frontmatterEnd(diff.a), endB = frontmatterEnd(diff.b), keys = new Set();
  let removed = "";
  for (const h of diff.hunks) {
    const pairs = new Map((h.words || []).map(pair => [pair.b, pair])), gone = new Map((h.words || []).map(pair => [pair.a, pair]));
    const body = [];
    for (let j = h.b0; j < h.b1; j++) if (j > endB) body.push(j);
    frontmatterKeys(diff.b, endB, Array.from({ length: h.b1 - h.b0 }, (_, k) => h.b0 + k).filter(j => j <= endB), keys);
    frontmatterKeys(diff.a, endA, Array.from({ length: h.a1 - h.a0 }, (_, k) => h.a0 + k).filter(i => i <= endA), keys);
    for (const j of body) {
      const pair = pairs.get(j), line = diff.b[j];
      const text = pair ? fragment(pair.added.map(([from, to]) => line.slice(from, to)).join(" … ")) : plainLine(line);
      if (text) return { kind: pair && pair.removed.length ? "changed" : "added", text: clip(text), keys: [] };
    }
    for (let i = Math.max(h.a0, endA + 1); i < h.a1 && !removed; i++) {
      const pair = gone.get(i), line = diff.a[i];
      removed = pair ? fragment(pair.removed.map(([from, to]) => line.slice(from, to)).join(" … ")) : plainLine(line);
    }
  }
  if (removed) return { kind: "removed", text: clip(removed), keys: [] };
  if (keys.size) return { kind: "properties", text: "", keys: [...keys] };
  if (change.oldPath && change.oldPath !== change.path) return { kind: "renamed", text: titleOf(change.path), keys: [] };
  return { kind: "none", text: "", keys: [] };
}
function propertyChanges(before, after) {
  const a = before && typeof before === "object" ? before : {}, b = after && typeof after === "object" ? after : {}, list = [];
  const text = value => clip(value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value), 28);
  const items = value => (Array.isArray(value) ? value : value === null || value === undefined || value === "" ? [] : [value]).map(text);
  for (const key of [...new Set([...Object.keys(b), ...Object.keys(a)])]) {
    const had = Object.hasOwn(a, key), has = Object.hasOwn(b, key);
    if (had && has && JSON.stringify(a[key]) === JSON.stringify(b[key])) continue;
    if (Array.isArray(a[key]) || Array.isArray(b[key])) {
      const from = items(a[key]), to = items(b[key]), added = to.filter(item => !from.includes(item)), removed = from.filter(item => !to.includes(item));
      list.push(added.length || removed.length ? { key, kind: "list", added, removed } : { key, kind: "changed", from: from.join(", "), to: to.join(", ") });
    } else if (!had) list.push({ key, kind: "added", to: text(b[key]) });
    else if (!has) list.push({ key, kind: "removed", from: text(a[key]) });
    else {
      let from = text(a[key]), to = text(b[key]);
      const year = /^(\d{4})-\d{2}-\d{2}/;
      if (year.exec(from)?.[1] && year.exec(from)?.[1] === year.exec(to)?.[1]) { from = from.slice(5); to = to.slice(5); }
      list.push({ key, kind: "changed", from, to });
    }
  }
  return list;
}
function headingsOf(lines, after = -1) {
  const list = [];
  let fence = null;
  for (let i = after + 1; i < lines.length; i++) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(lines[i]);
    if (marker) { if (!fence) fence = marker[1]; else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null; continue; }
    const heading = fence ? null : /^\s{0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(lines[i]);
    if (heading) list.push({ line: i, level: heading[1].length, text: plainLine(heading[2]) });
  }
  return list;
}
function trailAt(headings, line) {
  const trail = [];
  let level = 7;
  for (let i = headings.length - 1; i >= 0 && level > 1; i--) {
    const heading = headings[i];
    if (heading.line < line && heading.level < level) { trail.unshift(heading.text); level = heading.level; }
  }
  return trail;
}
function lineOwners(steps, { added = new Map(), removed = new Map() } = {}) {
  for (const step of steps) {
    const a = String(step.before ?? "").split("\n"), b = String(step.after ?? "").split("\n");
    for (const h of diffKeys(a, b, MAX_EDITS, trimTrailingSpace)) {
      for (let i = h.a0; i < h.a1; i++) if (a[i].trim()) removed.set(trimTrailingSpace(a[i]), step.editor || "");
      for (let j = h.b0; j < h.b1; j++) if (b[j].trim()) added.set(trimTrailingSpace(b[j]), step.editor || "");
    }
  }
  return { added, removed };
}
function hunkOwners(diff, h, owners) {
  const found = new Set();
  for (let i = h.a0; i < h.a1; i++) {
    if (!diff.a[i].trim()) continue;
    const k = trimTrailingSpace(diff.a[i]);
    if (owners.removed.has(k)) found.add(owners.removed.get(k));
  }
  for (let j = h.b0; j < h.b1; j++) {
    if (!diff.b[j].trim()) continue;
    const k = trimTrailingSpace(diff.b[j]);
    if (owners.added.has(k)) found.add(owners.added.get(k));
  }
  return [...found];
}

const diffModelWeakCache = new WeakMap();

function diffModel(diff, { hunks = diff.hunks, props = false, context = CONTEXT, minFold = MIN_FOLD } = {}) {
  const fullHunks = hunks === diff.hunks;
  const optKey = `${props ? 1 : 0}:${context}:${minFold}`;
  if (fullHunks && diff?.hunks) {
    const bucket = diffModelWeakCache.get(diff.hunks);
    const entry = bucket?.get(optKey);
    if (entry && entry.aLen === diff.a.length && entry.bLen === diff.b.length && entry.hunksLen === diff.hunks.length
      && entry.firstB === diff.b[0] && entry.lastB === diff.b[diff.b.length - 1]) {
      return entry.result;
    }
  }

  const skipA = props ? -1 : frontmatterEnd(diff.a), skipB = props ? -1 : frontmatterEnd(diff.b);
  const endB = diff.b.length - (diff.b.length > 1 && diff.b[diff.b.length - 1] === "" ? 1 : 0), start = skipB + 1;
  const old = new Int32Array(diff.b.length).fill(-1);
  let a = 0, b = 0;
  for (let i = 0; i < diff.hunks.length; i++) {
    const h = diff.hunks[i];
    while (a < h.a0 && b < h.b0) old[b++] = a++;
    a = h.a1; b = h.b1;
  }
  while (a < diff.a.length && b < diff.b.length) old[b++] = a++;

  const shown = [];
  for (const h of hunks) {
    const a0 = Math.max(h.a0, skipA + 1), b0 = Math.max(h.b0, start), a1 = Math.max(a0, h.a1), b1 = Math.max(b0, Math.min(h.b1, endB));
    if (a1 > a0 || b1 > b0) shown.push({ h, a0, a1, b0, b1 });
  }
  const segments = [], headings = headingsOf(diff.b, skipB);
  const result = { segments, headings, old };
  if (shown.length) {
    let block = null;
    const open = line => { block = { type: "block", trail: trailAt(headings, line), hunks: [], rows: [] }; segments.push(block); };
    const same = (from, to) => { for (let j = from; j < to; j++) block.rows.push({ kind: "context", a: old[j], b: j }); };
    for (let k = 0; k <= shown.length; k++) {
      const prev = shown[k - 1], next = shown[k], g0 = prev ? prev.b1 : start, g1 = Math.max(g0, next ? next.b0 : endB);
      const head = prev ? Math.min(g1, g0 + context) : g0, tail = next ? Math.max(head, g1 - context) : g1;
      if (prev) same(g0, head);
      if (tail - head >= minFold) { segments.push({ type: "fold", from: head, to: tail, leading: !prev, trailing: !next }); block = null; }
      else if (tail > head) { if (!block) open(next ? next.b0 : head); same(head, tail); }
      if (!next) break;
      if (!block) open(next.b0);
      same(tail, g1);
      block.rows.push({ kind: "change", removed: Array.from({ length: next.a1 - next.a0 }, (_, i) => next.a0 + i), added: Array.from({ length: next.b1 - next.b0 }, (_, j) => next.b0 + j) });
      block.hunks.push(next.h);
    }
  }

  if (fullHunks && diff?.hunks) {
    let bucket = diffModelWeakCache.get(diff.hunks);
    if (!bucket) { bucket = new Map(); diffModelWeakCache.set(diff.hunks, bucket); }
    bucket.set(optKey, { aLen: diff.a.length, bLen: diff.b.length, hunksLen: diff.hunks.length, firstB: diff.b[0], lastB: diff.b[diff.b.length - 1], result });
  }
  return result;
}

function seenEntries(value) {
  const notes = new Map();
  if (value && typeof value === "object" && value.notes && typeof value.notes === "object") {
    for (const [key, at] of Object.entries(value.notes)) if (Number.isSafeInteger(at)) notes.set(key, at);
  }
  return notes;
}

function storedSeen(app) {
  let value = null;
  try { value = typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(SEEN_KEY) : null; } catch { value = null; }
  return value && typeof value === "object" && Number.isSafeInteger(value.since) ? { since: value.since, notes: seenEntries(value) } : null;
}

function seenRegistry(app) {
  if (!app || typeof app !== "object") return null;
  const existing = app[SEEN_REGISTRY_KEY];
  if (existing) return existing;
  const registry = { since: null, marks: new Map(), timer: null };
  try { Object.defineProperty(app, SEEN_REGISTRY_KEY, { value: registry, configurable: true, enumerable: false, writable: false }); }
  catch { return registry; }
  return registry;
}

function flushSeen(app, registry = app?.[SEEN_REGISTRY_KEY]) {
  if (!registry) return;
  if (registry.timer) { clearTimeout(registry.timer); registry.timer = null; }
  if (!registry.marks.size && registry.since === null) return;
  const stored = storedSeen(app), notes = stored?.notes || new Map();
  for (const [key, at] of registry.marks) if (!(notes.get(key) >= at)) notes.set(key, at);
  const since = stored?.since ?? registry.since ?? Date.now();
  const kept = [...notes].sort((a, b) => b[1] - a[1]).slice(0, SEEN_MAX);
  try {
    app.saveLocalStorage?.(SEEN_KEY, { since, notes: Object.fromEntries(kept) });
    registry.marks.clear(); registry.since = null;
  } catch { scheduleSeenSave(app, registry); }
}

function scheduleSeenSave(app, registry) {
  if (registry.timer) return;
  registry.timer = setTimeout(() => { registry.timer = null; flushSeen(app, registry); }, SEEN_SAVE_DELAY_MS);
  registry.timer.unref?.();
}

function seenBaseline(app, registry) {
  const stored = storedSeen(app);
  if (stored) return stored;
  if (registry && registry.since === null) { registry.since = Date.now(); scheduleSeenSave(app, registry); }
  return { since: registry?.since ?? Date.now(), notes: new Map() };
}

function lastSeen(app, actor, path) {
  const registry = seenRegistry(app), baseline = seenBaseline(app, registry);
  const keys = [...new Set([`${actor || ""}\0${path}`, `\0${path}`])];
  const marks = keys.flatMap(key => [baseline.notes.get(key), registry?.marks.get(key)]).filter(Number.isSafeInteger);
  return marks.length ? Math.max(...marks) : baseline.since;
}

function markSeen(app, actor, path, at = Date.now()) {
  const registry = seenRegistry(app);
  if (!registry || typeof path !== "string" || !path || !Number.isSafeInteger(at)) return;
  const key = `${actor || ""}\0${path}`;
  if (!(registry.marks.get(key) >= at)) registry.marks.set(key, at);
  scheduleSeenSave(app, registry);
}

async function revealChange(app, change, options = {}) {
  const line = Number.isSafeInteger(options?.line) && options.line >= 0 ? options.line : undefined;
  const path = typeof options?.path === "string" && options.path ? options.path : change?.path;
  const open = { focus: options?.focus !== false, ...(options?.newLeaf ? { newLeaf: options.newLeaf } : {}) };
  const file = () => (path ? app?.vault?.getAbstractFileByPath?.(path) : null);
  const fallback = async () => {
    try { if (file()) await revealInNote(app, { path, line, flash: line !== undefined }, open); }
    catch {}
    return false;
  };
  const valid = typeof options?.valid === "function" ? options.valid : validChange;
  if (!valid(change) || !file()) return fallback();
  let texts;
  try { texts = typeof options?.read === "function" ? await options.read(change) : await readChange(app, change, { git: options?.git || null }); } catch { return fallback(); }
  if (texts.after === null) return fallback();
  const diff = lineDiff(texts.before, texts.after), found = headMarks(diff);
  if (!found.lines.length && !found.marks.length && !found.gaps.length) return fallback();
  const place = current => {
    const map = lineMap(diff.b, current.split("\n")), lines = found.lines.map(item => map.get(item)).filter(Number.isInteger);
    for (const gap of found.gaps) { const at = map.get(Math.min(gap, diff.b.length - 1)) ?? map.get(gap - 1); if (Number.isInteger(at) && !found.lines.length && !found.marks.length) lines.push(at); }
    const marks = found.marks.map(mark => ({ ...mark, line: map.get(mark.line) })).filter(mark => Number.isInteger(mark.line));
    return { lines, marks, first: Math.min(...lines, ...marks.map(mark => mark.line)) };
  };
  let saved;
  try { saved = normalize(await app.vault.cachedRead(file())); } catch { saved = texts.after; }
  let spot = place(saved);
  if (!Number.isFinite(spot.first)) return fallback();
  let opened;
  try { opened = await revealInNote(app, { path, line: spot.first, flash: false }, open); } catch { return fallback(); }
  if (!opened?.ok) return fallback();
  const view = opened.leaf?.view || app.workspace.getLeavesOfType?.("markdown").find(item => item.view?.file?.path === path)?.view, mode = view?.getMode?.();
  if (mode === "source" && view.editor?.cm) { const live = normalize(view.editor.cm.state.doc.toString()); if (live !== saved) spot = place(live); }
  const ms = Number.isSafeInteger(options?.flashMs) ? options.flashMs : CHANGE_MS;
  try {
    if (mode === "source" && view.editor?.cm) return flashChanges(view.editor.cm, { lines: spot.lines, marks: spot.marks }, ms) > 0;
    if (mode === "preview") return (await flashSections(view, [...spot.lines, ...spot.marks.map(mark => mark.line)], ms)) > 0;
  } catch {}
  return false;
}

function parseVersionParts(version) {
  if (typeof version === "number" && Number.isFinite(version)) return [version];
  const m = String(version || "0.0.0").match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return [0, 0, 0, ""];
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] || "~"];
}
function compareStamps(a, b) {
  const pa = parseVersionParts(a), pb = parseVersionParts(b);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  if (pa[3] === pb[3]) return 0;
  return String(pa[3]).localeCompare(String(pb[3]), "en", { numeric: true });
}
function hubOf(app) {
  const hub = app[HUB];
  if (hub === undefined || hub === null) return (app[HUB] = { version: 1, owners: [], active: null });
  if (hub?.version === 1 && Array.isArray(hub.owners)) return hub;
  return null;
}
function registerChangesView(plugin, options = {}) {
  const app = plugin?.app, hub = typeof app?.viewRegistry?.registerView === "function" && typeof plugin.register === "function" ? hubOf(app) : null;
  if (!hub) return false;
  const stamp = options.stamp || plugin?.manifest?.version || "0.0.0";
  let owner = hub.owners.find(item => item.plugin === plugin);
  if (!owner) {
    owner = { plugin, stamp, create: leaf => new (viewClass())(leaf) };
    plugin.register(() => flushSeen(app));
    hub.owners.push(owner);
    plugin.register(() => release(app, owner));
  } else {
    owner.stamp = stamp;
  }
  if (!hub.active || compareStamps(owner.stamp, hub.active.stamp) > 0) activate(app, hub, owner);
  return true;
}
function activate(app, hub, owner) {
  const saved = [];
  for (const leaf of app.workspace?.getLeavesOfType?.(VIEW) || []) {
    try { saved.push({ leaf, state: leaf.getViewState?.() }); } catch {}
  }
  if (hub.active && hub.active !== owner) {
    try { app.viewRegistry.unregisterView?.(VIEW); } catch {}
  }
  hub.active = owner;
  if (!app.viewRegistry.getViewCreatorByType?.(VIEW)) app.viewRegistry.registerView(VIEW, owner.create);
  for (const entry of saved) {
    if (!entry.state) continue;
    try {
      const current = entry.leaf.getViewState?.();
      if (!current?.state?.path && entry.state?.state?.path) void entry.leaf.setViewState?.(entry.state);
    } catch {}
  }
}
function release(app, owner) {
  const hub = app[HUB];
  if (hub?.version !== 1 || !Array.isArray(hub.owners)) return;
  hub.owners = hub.owners.filter(item => item !== owner);
  if (hub.active !== owner) return;
  hub.active = null;
  try { app.viewRegistry.unregisterView(VIEW); } catch {}
  const next = [...hub.owners]
    .filter(item => item.plugin?._loaded !== false)
    .sort((a, b) => compareStamps(b.stamp, a.stamp))[0];
  if (next) { activate(app, hub, next); return; }
  if (owner.plugin?._userDisabled) { try { app.workspace.detachLeavesOfType(VIEW); } catch {} }
  delete app[HUB];
}
function ensureView(app) {
  if (app?.[HUB]?.active || app?.viewRegistry?.getViewCreatorByType?.(VIEW)) return;
  const host = HOSTS.map(id => app?.plugins?.plugins?.[id]).find(plugin => plugin && plugin._loaded !== false);
  if (!host || !registerChangesView(host)) throw new Error(t("Enable Orbit Identity to see the changes of a note."));
}
function report(app, level, event, fields = {}) {
  try { app?.orbitDiagnostics?.push?.({ plugin: app?.[HUB]?.active?.plugin?.manifest?.id || "orbit", level, event, ...fields }); } catch {}
}
function identityApi(app) { const api = app?.plugins?.plugins?.["orbit-identity"]?.api; return api?.version === 1 ? api : null; }
function actorOf(app) { try { const login = identityApi(app)?.getActor?.(); return typeof login === "string" && LOGIN.test(login) ? login : ""; } catch { return ""; } }
function followPath(app, path) {
  if (app?.vault?.getAbstractFileByPath?.(path)) return path;
  try {
    const cap = getCapability(app, "moves");
    if (typeof cap?.resolve === "function") {
      const moved = cap.resolve(path);
      if (typeof moved === "string" && moved) return moved;
    }
    const next = identityApi(app)?.moves?.resolve?.(path);
    return typeof next === "string" && next ? next : path;
  } catch { return path; }
}

function leafPath(app, leaf) {
  let stored = "";
  try { stored = leaf?.getViewState?.()?.state?.path; } catch { return ""; }
  return typeof stored === "string" && stored ? followPath(app, stored) : "";
}

async function openChanges(app, path, options = {}) {
  if (typeof path !== "string" || !path) throw new Error(t("This change is unavailable."));
  const where = followPath(app, path), actor = actorOf(app);
  const since = Number.isSafeInteger(options?.since) ? options.since : lastSeen(app, actor, where);
  const workspace = app.workspace;
  const find = () => workspace.getLeavesOfType(VIEW).find(leaf => leafPath(app, leaf) === where);
  const existing = find();
  ensureView(app);
  const leaf = existing || find() || workspace.getLeaf("tab");
  await leaf.setViewState({ type: VIEW, active: true, state: { path: where, since, ...(validChange(options?.change) ? { change: options.change } : {}) } });
  try { await workspace.revealLeaf?.(leaf); } catch { report(app, "info", "changes.reveal-failed"); }
  markSeen(app, actor, where);
  try { options?.onSeen?.(); } catch (error) { report(app, "warn", "changes.on-seen-failed", { data: { error: error?.name || "Error" } }); }
  return leaf;
}

let ChangesView = null;
function viewClass() {
  return (ChangesView ||= require("./changes-view").ChangesView);
}

module.exports = {
  revealChange, openChanges, registerChangesView, listChanges, movedPaths, readChange, lastSeen, markSeen, flushSeen, headMarks, lineMap, sizes, validChange,
  laneLayout, rangeKeys, netChange, changeSummary, propertyChanges, headingsOf, trailAt, lineOwners, hunkOwners, diffModel, VIEW_TYPE: VIEW,
  readHistory, readTexts, computeChanges, startupTurn, followPath, report, actorOf, identityApi, frontmatterEnd, keyOf, timeOf, titleOf,
  NOTE_CHANGES_LIMIT: LIMIT, VIEW_HISTORY_LIMIT: HISTORY, SEEN_SAVE_DELAY_MS, SEEN_REGISTRY_KEY,
};
