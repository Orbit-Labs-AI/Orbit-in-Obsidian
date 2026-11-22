"use strict";
const { normalize } = require("./excerpt");
const { lineDiff, diffKeys, hunkWords, trimTrailingSpace, MAX_EDITS } = require("../ui/diff");
const { GitHistory, gitBinary, watchHead } = require("../node/git-history");
const { parseTrailers } = require("./editing");
const { revealInNote, flashChanges, flashSections, CHANGE_MS } = require("./reveal");
const { personColor } = require("./person-style");
const { sentinel, nextCount } = require("../ui/windowed-list");
const { getCapability } = require("../runtime/capabilities");
const { yieldTurn } = require("../runtime/schedule");
const { ensureKitStyles } = require("../ui/kit-styles");
const { t, language } = require("../runtime/i18n");

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const VIEW_GAP = 30 * 60000, LIMIT = 100, HISTORY = 300, CONTEXT = 3, UNFOLD = 20, MIN_FOLD = 4, SEEN_KEY = "orbit-changes-seen", SEEN_MAX = 1000;
const VIEW = "orbit-changes", HUB = "orbitChangesView", HOSTS = Object.freeze(["orbit-identity", "orbit-comments", "orbit-notify"]);
const DISPLAY_KEY = "orbit-changes-display", DAY = 86400000;
const ROW = 44, LANE = 14, PAD = 11, WIDE = 900, LINE = 22, FIRST_ROWS = 160;

function validChange(change) {
  return Boolean(change) && typeof change === "object" && typeof change.path === "string" && change.path.length > 0
    && (change.base === "" || SHA.test(change.base || "")) && SHA.test(change.head || "");
}
const MAX_GIT_CONCURRENCY = 2, GIT_IDLE_MS = 15000, LIST_CACHE_MS = 3000, LIST_CACHE_MAX = 200;
const gitPool = new Map(), givenStates = new WeakMap();

function enqueueRun(state, task) {
  return new Promise((resolve, reject) => {
    const start = () => {
      if (state.timer) { clearTimeout(state.timer); state.timer = null; }
      state.active++;
      Promise.resolve().then(task).then(resolve, reject).finally(() => {
        state.active--;
        const next = state.queue.shift();
        if (next) next();
        else state.onIdle?.();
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
      queue: [],
      cache: new Map(),
      inFlight: new Map(),
      timer: null,
      onIdle() {
        if (this.active > 0 || this.queue.length > 0) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.timer = null;
          if (this.active === 0 && this.queue.length === 0 && gitPool.get(key) === this) {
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

function stateForGiven(git) {
  let state = givenStates.get(git);
  if (!state) {
    state = { active: 0, queue: [], cache: new Map(), inFlight: new Map(), timer: null, onIdle: null };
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

function pruneListCache(cache) {
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at >= LIST_CACHE_MS) cache.delete(k);
  while (cache.size > LIST_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

async function runPooled(state, git, pooled, work) {
  return enqueueRun(state, async () => {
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
  return runPooled(state, git, pooled, work);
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
async function computeChanges(git, path, limit) {
  const commits = await git.noteLog(path, limit), changes = [];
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
  return changes.reverse().map(({ last, session, at, firstAt, ...change }) => ({ ...change, at: new Date(at).toISOString(), firstAt: new Date(firstAt).toISOString() }));
}
async function listChanges(app, path, { limit = LIMIT, git: given = null } = {}) {
  const { state, git, pooled } = await resolveGitState(app, given);
  const cloneList = list => list.map(item => ({ ...item }));
  const cacheKey = `${path}\0${limit}`;
  const cached = state.cache.get(cacheKey);
  if (cached && Date.now() - cached.at < LIST_CACHE_MS) {
    if (typeof git.head !== "function") return cloneList(cached.value);
    const currentHead = await git.head().catch(() => null);
    if (currentHead && currentHead === cached.head) return cloneList(cached.value);
  }
  if (state.inFlight.has(cacheKey)) return cloneList(await state.inFlight.get(cacheKey));
  const pending = runPooled(state, git, pooled, async reader => {
    const head = typeof reader.head === "function" ? await reader.head().catch(() => null) : null;
    const value = await computeChanges(reader, path, limit);
    pruneListCache(state.cache);
    state.cache.set(cacheKey, { at: Date.now(), head, value });
    return value;
  });
  state.inFlight.set(cacheKey, pending);
  try { return cloneList(await pending); } finally { state.inFlight.delete(cacheKey); }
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
async function changeSizes(app, changes) {
  const valid = changes.filter(validChange), result = new Map();
  if (!valid.length) return result;
  return withGit(app, async git => {
    const specs = valid.flatMap(change => [change.base && change.oldPath ? `${change.base}:${change.oldPath}` : "", `${change.head}:${change.path}`]).filter(Boolean);
    const blobs = await git.blobs(specs);
    for (const change of valid) {
      const specA = change.base && change.oldPath ? `${change.base}:${change.oldPath}` : "";
      const specB = `${change.head}:${change.path}`;
      const before = specA ? blobText(blobs, specA) : "", after = blobText(blobs, specB);
      if (before !== null && after !== null) result.set(change, sizes(lineDiff(before, after, { words: false, oidA: specA || "EMPTY", oidB: specB })));
    }
    return result;
  });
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
function lineOwners(steps) {
  const added = new Map(), removed = new Map();
  for (const step of steps) {
    const a = String(step.before ?? "").split("\n"), b = String(step.after ?? "").split("\n");
    for (const h of diffKeys(a, b, MAX_EDITS, trimTrailingSpace)) {
      for (let i = h.a0; i < h.a1; i++) if (a[i].trim()) removed.set(trimTrailingSpace(a[i]), step.editor || "");
      for (let j = h.b0; j < h.b1; j++) if (b[j].trim()) added.set(trimTrailingSpace(b[j]), step.editor || "");
    }
  }
  return { added, removed };
}
async function lineOwnersAsync(steps, { budgetMs = 14, shouldStop = () => false } = {}) {
  const added = new Map(), removed = new Map();
  let sliceStart = Date.now();
  for (const step of steps) {
    if (shouldStop()) return null;
    const a = String(step.before ?? "").split("\n"), b = String(step.after ?? "").split("\n");
    for (const h of diffKeys(a, b, MAX_EDITS, trimTrailingSpace)) {
      for (let i = h.a0; i < h.a1; i++) if (a[i].trim()) removed.set(trimTrailingSpace(a[i]), step.editor || "");
      for (let j = h.b0; j < h.b1; j++) if (b[j].trim()) added.set(trimTrailingSpace(b[j]), step.editor || "");
    }
    if (Date.now() - sliceStart >= budgetMs) {
      await yieldTurn();
      if (shouldStop()) return null;
      sliceStart = Date.now();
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
const diffModelOidCache = new Map();
const DIFF_MODEL_CACHE_MAX = 128;

function diffModel(diff, { hunks = diff.hunks, props = false, context = CONTEXT, minFold = MIN_FOLD, oidA = "", oidB = "" } = {}) {
  const fullHunks = hunks === diff.hunks;
  const optKey = `${props ? 1 : 0}:${context}:${minFold}`;
  const oidKey = fullHunks && oidA && oidB ? `${oidA}\0${oidB}\0${optKey}` : "";
  if (oidKey) {
    const byOid = diffModelOidCache.get(oidKey);
    if (byOid && byOid.aLen === diff.a.length && byOid.bLen === diff.b.length && byOid.hunksLen === diff.hunks.length) {
      diffModelOidCache.delete(oidKey);
      diffModelOidCache.set(oidKey, byOid);
      return byOid.result;
    }
  }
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
    const meta = { aLen: diff.a.length, bLen: diff.b.length, hunksLen: diff.hunks.length, firstB: diff.b[0], lastB: diff.b[diff.b.length - 1], result };
    bucket.set(optKey, meta);
    if (oidKey) {
      diffModelOidCache.set(oidKey, meta);
      if (diffModelOidCache.size > DIFF_MODEL_CACHE_MAX) {
        const oldest = diffModelOidCache.keys().next().value;
        if (oldest !== undefined) diffModelOidCache.delete(oldest);
      }
    }
  }
  return result;
}

function seenStore(app) {
  let value = null;
  try { value = typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(SEEN_KEY) : null; } catch { value = null; }
  if (value && typeof value === "object" && value.notes && typeof value.notes === "object" && Number.isSafeInteger(value.since)) return value;
  const fresh = { since: Date.now(), notes: {} }; saveSeen(app, fresh);
  return fresh;
}
function saveSeen(app, value) {
  const entries = Object.entries(value.notes).filter(([, at]) => Number.isSafeInteger(at)).sort((a, b) => b[1] - a[1]).slice(0, SEEN_MAX);
  try { app?.saveLocalStorage?.(SEEN_KEY, { since: value.since, notes: Object.fromEntries(entries) }); } catch {}
}
function lastSeen(app, actor, path) {
  const store = seenStore(app), at = store.notes[`${actor || ""}\0${path}`];
  return Number.isSafeInteger(at) ? at : store.since;
}
function markSeen(app, actor, path, at = Date.now()) {
  const store = seenStore(app); store.notes[`${actor || ""}\0${path}`] = at; saveSeen(app, store);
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
  if (!validChange(change) || !file()) return fallback();
  let texts;
  try { texts = await readChange(app, change, { git: options?.git || null }); } catch { return fallback(); }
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

async function openChanges(app, path, options = {}) {
  if (typeof path !== "string" || !path) throw new Error(t("This change is unavailable."));
  const where = followPath(app, path), actor = actorOf(app);
  const since = Number.isSafeInteger(options?.since) ? options.since : lastSeen(app, actor, where);
  const workspace = app.workspace;
  const find = () => workspace.getLeavesOfType(VIEW).find(item => { try { return item.getViewState()?.state?.path === where; } catch { return false; } });
  const existing = find();
  ensureView(app);
  const leaf = existing || find() || workspace.getLeaf("tab");
  await leaf.setViewState({ type: VIEW, active: true, state: { path: where, since, ...(validChange(options?.change) ? { change: options.change } : {}) } });
  try { await workspace.revealLeaf?.(leaf); } catch {}
  markSeen(app, actor, where);
  try { options?.onSeen?.(); } catch {}
  return leaf;
}

let kitModule = null;
const ui = () => (kitModule ||= require("./ui-kit"));
const separator = () => (language() === "en" ? ", " : "、");
function person(app, parent, login, options = {}) {
  if (login) { try { const node = identityApi(app)?.renderPerson?.(parent, login, options); if (node) return node; } catch {} }
  const node = parent.ownerDocument.createElement(options.onClick ? "button" : "span");
  node.className = "orbit-person orbit-changes-unknown"; node.textContent = login ? login.slice(0, 2).toUpperCase() : "?";
  if (login) node.style.setProperty("--orbit-person-hue", String(personColor(login)));
  if (options.onClick) { node.type = "button"; node.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); options.onClick(login); }); }
  parent.appendChild(node);
  return node;
}
const membersOf = app => { try { return identityApi(app)?.getMembers?.() || []; } catch { return []; } };
const nameOf = (members, login) => (login ? members.find(member => member?.id === login)?.label || login : t("Unknown"));
const UNKNOWN_EDITOR = "\u0000unknown";
function exactTime(at) {
  const time = timeOf(at);
  if (!time) return "";
  try { return new Date(time).toLocaleString(language() === "en" ? "en-US" : "zh-CN", { dateStyle: "medium", timeStyle: "short" }); } catch { return new Date(time).toLocaleString(); }
}
function stats(parent, size) {
  const { el } = ui(), box = el(parent, "span", "orbit-changes-stats");
  if (size) { el(box, "span", "is-added", `+${size.added}`); el(box, "span", "is-removed", `−${size.removed}`); }
  return box;
}
function summaryText(summary) {
  if (!summary) return "";
  const { text } = summary;
  return { created: t("Created the note"), added: t("Added: {text}", { text }), changed: t("Changed to: {text}", { text }), removed: t("Removed: {text}", { text }),
    properties: t("Changed properties: {keys}", { keys: summary.keys.join(separator()) }), renamed: t("Renamed to: {name}", { name: text }) }[summary.kind] || t("No difference");
}
function lineText(parent, text, ranges, tag) {
  const doc = parent.ownerDocument, span = doc.createElement("span");
  span.className = "orbit-changes-text"; parent.appendChild(span);
  const marked = (ranges || []).reduce((sum, [from, to]) => sum + to - from, 0);
  let at = 0;
  if (marked && marked < text.trim().length) {
    for (const [from, to] of ranges) {
      if (from > at) span.append(text.slice(at, from));
      const mark = doc.createElement(tag); mark.textContent = text.slice(from, to); span.appendChild(mark); at = to;
    }
  }
  if (at < text.length) span.append(text.slice(at));
  if (!text) span.append("​");
  return span;
}
function matterOf(lines, end, parse) {
  if (end < 0) return {};
  try { const value = parse(lines.slice(1, end).join("\n")); return value === null || value === undefined ? {} : typeof value === "object" && !Array.isArray(value) ? value : null; } catch { return null; }
}
const displayOf = app => { try { const value = app.loadLocalStorage?.(DISPLAY_KEY); return { props: value?.props === true, split: value?.split === true }; } catch { return { props: false, split: false }; } };
function edgePath(x1, y1, x2, y2, fork) {
  if (x1 === x2) return `M${x1} ${y1}V${y2}`;
  const bend = Math.min(y1 - y2, ROW), middle = fork ? y1 - bend / 2 : y2 + bend / 2;
  return fork ? `M${x1} ${y1}C${x1} ${middle} ${x2} ${middle} ${x2} ${y1 - bend}V${y2}` : `M${x1} ${y1}V${y2 + bend}C${x1} ${middle} ${x2} ${middle} ${x2} ${y2}`;
}
const SVG = "http://www.w3.org/2000/svg";
function svg(parent, tag, attributes = {}, className = "") {
  const node = parent.ownerDocument.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (className) node.setAttribute("class", className);
  parent.appendChild(node);
  return node;
}

let ChangesView = null;
function viewClass() {
  if (ChangesView) return ChangesView;
  const { ItemView, Notice, parseYaml, setIcon } = require("obsidian");
  ChangesView = class extends ItemView {
    constructor(leaf) {
      super(leaf);
      this.path = ""; this.since = 0; this.wanted = null; this.all = null; this.head = ""; this.unseen = []; this.sinceChange = null; this.sinceSteps = [];
      this.range = "all"; this.filter = new Set(); this.selected = []; this.anchor = "";
      this.display = displayOf(this.app); this.wide = null; this.serial = 0; this.diffSerial = 0;
      this.texts = new Map(); this.facts = new Map(); this.model = null; this.closed = false;
    }
    getViewType() { return VIEW; }
    getIcon() { return "git-compare"; }
    getDisplayText() { return this.path ? t("Changes to {name}", { name: titleOf(this.path) }) : t("Changes"); }
    getState() { return { path: this.path, since: this.since }; }
    async setState(state, result) {
      const rawPath = typeof state?.path === "string" ? state.path : "";
      const path = rawPath ? followPath(this.app, rawPath) : "";
      const fresh = path !== this.path, since = Number.isSafeInteger(state?.since);
      this.path = path;
      if (since) this.since = state.since;
      this.wanted = validChange(state?.change) ? state.change : null;
      await super.setState(state, result);
      this.retitle();
      if (path && (fresh || since || this.wanted)) void this.read({ fresh });
    }
    async onOpen() {
      const kit = ui(), root = this.contentEl, doc = root.ownerDocument, win = doc.defaultView;
      this.closed = false;
      root.replaceChildren(); root.classList.add("orbit-changes-view");
      ensureKitStyles(doc, "diff");
      ensureKitStyles(doc, "people");
      root.style.setProperty("--orbit-changes-row", `${ROW}px`);
      root.style.setProperty("--orbit-changes-line", `${LINE}px`);
      this.bar = kit.toolbar(kit.el(root, "div", "orbit-changes-head"));
      this.heading = kit.el(this.bar.start, "div", "orbit-ui-toolbar-title orbit-changes-title");
      const editorOf = key => (key === UNKNOWN_EDITOR ? "" : key), keyOf = editor => (editor ? editor : UNKNOWN_EDITOR);
      this.peopleIds = keyOf;
      this.peopleFilter = kit.avatarFilter(this.bar.end, { title: t("Members"), max: 6,
        renderPerson: (parent, key, options) => person(this.app, parent, editorOf(key), { members: membersOf(this.app), ...options }),
        name: key => nameOf(membersOf(this.app), editorOf(key)), label: key => t("Only changes by {name}", { name: nameOf(membersOf(this.app), editorOf(key)) }),
        onChange: chosen => { this.filter = new Set(chosen.map(editorOf)); this.applyFilter(); this.bar.fit(); } });
      this.people = this.peopleFilter.el; this.people.classList.add("orbit-changes-people");
      this.rangeControl = kit.segmented(this.bar.end, { label: t("Range"), value: this.range, onChange: id => this.setRange(id),
        options: [{ id: "since", label: t("Since last look") }, { id: "week", label: t("Last 7 days") }, { id: "all", label: t("All") }] });
      this.contentControl = kit.segmented(this.bar.end, { label: t("Content"), value: this.display.props ? "props" : "text", onChange: id => this.setDisplay({ props: id === "props" }),
        options: [{ id: "text", label: t("Body text") }, { id: "props", label: t("With properties") }] });
      this.layoutControl = kit.segmented(this.bar.end, { label: t("Diff layout"), iconsOnly: true, value: this.display.split ? "split" : "unified", onChange: id => this.setDisplay({ split: id === "split" }),
        options: [{ id: "unified", icon: "rows-2", label: t("Unified") }, { id: "split", icon: "columns-2", label: t("Side by side") }] });
      this.layoutControl.el.dataset.fold = "1"; this.contentControl.el.dataset.fold = "2"; this.rangeControl.el.dataset.fold = "3";
      this.highlightButton = kit.button(this.bar.end, { label: t("Highlight in the note"), icon: "highlighter", variant: "primary", onClick: () => { void this.highlight(); } });
      this.highlightButton.dataset.action = "highlight";
      const body = kit.el(root, "div", "orbit-changes-body");
      this.rail = kit.el(body, "nav", "orbit-changes-rail");
      this.rail.setAttribute("aria-label", t("History of changes"));
      this.rail.addEventListener("keydown", event => this.railKey(event));
      this.pane = kit.el(body, "section", "orbit-changes-diff");
      this.pane.setAttribute("aria-label", t("Changes"));
      this.observer = new win.IntersectionObserver(entries => this.reveal(entries), { root: this.pane, rootMargin: "600px 0px" });
      this.resizer = new win.ResizeObserver(() => this.onResize());
      this.resizer.observe(root);
      this.registerEvent(this.app.vault.on("rename", (file, old) => {
        if (old !== this.path) return;
        this.path = file.path; this.retitle(); this.app.workspace.requestSaveLayout?.();
      }));
      const followMoved = () => {
        if (this.closed || !this.path) return;
        const moved = followPath(this.app, this.path);
        if (moved && moved !== this.path) {
          this.path = moved; this.retitle(); this.app.workspace.requestSaveLayout?.();
          void this.read({ keep: true });
        }
      };
      this.registerEvent(this.app.workspace.on("orbit-moves:changed", followMoved));
      this.registerEvent(this.app.workspace.on("orbit-identity:loaded", followMoved));
      this.renderTitle();
      this.loading();
    }
    async onClose() {
      this.closed = true; this.serial++; this.diffSerial++;
      clearTimeout(this.headTimer);
      try { this.stopHead?.(); } catch {}
      this.stopHead = null;
      this.observer?.disconnect(); this.resizer?.disconnect(); this.more?.disconnect(); this.more = null;
      try { this.git?.dispose(); } catch {}
      this.git = null; this.model = null; this.contentEl.replaceChildren();
    }
    onResize() {
      if (this.closed || !this.layoutControl) return;
      const width = this.contentEl.clientWidth;
      if (!width || width >= WIDE === this.wide) return;
      this.wide = width >= WIDE; this.layoutControl.el.hidden = !this.wide; this.bar.fit();
      if (this.model && this.display.split) this.renderDiff();
    }
    get split() { return this.display.split && this.wide === true; }
    glyph(name) {
      const holder = this.contentEl.ownerDocument.createElement("span");
      try { setIcon(holder, name); } catch {}
      const glyph = holder.querySelector("svg") || holder;
      glyph.setAttribute("aria-hidden", "true");
      return glyph;
    }
    async reader() {
      if (this.git) return this.git;
      const root = this.app.vault.adapter?.getBasePath?.();
      if (typeof root !== "string" || !root) throw new Error(t("Changes need a desktop vault that is a Git repository."));
      const git = new GitHistory({ root, gitPath: await gitBinary(this.app) });
      if (this.closed || this.git) { git.dispose(); if (this.git) return this.git; throw new Error(t("This change is unavailable.")); }
      this.git = git;
      try { this.stopHead = watchHead({ root, onChange: () => { clearTimeout(this.headTimer); this.headTimer = setTimeout(() => { void this.headMoved(); }, 1500); } }); } catch { this.stopHead = null; }
      return git;
    }
    async headMoved() {
      if (this.closed || !this.git || !SHA.test(this.head)) return;
      try {
        const head = await this.git.head();
        if (!head || head === this.head || this.closed) return;
        const names = new Set([this.path, ...(this.all || []).map(change => change.path)]);
        if ((await this.git.diff(this.head, head)).some(entry => names.has(entry.path) || names.has(entry.oldPath))) await this.read({ keep: true });
        else this.head = head;
      } catch {}
    }
    async read({ fresh = false, keep = false } = {}) {
      const serial = ++this.serial, started = Date.now();
      const resolved = this.path ? followPath(this.app, this.path) : "";
      if (resolved && resolved !== this.path) {
        this.path = resolved;
        this.retitle();
        this.app.workspace?.requestSaveLayout?.();
      }
      if (fresh) { this.filter.clear(); this.selected = []; this.anchor = ""; this.texts.clear(); this.facts.clear(); this.all = null; this.model = null; }
      let all, head;
      try {
        const git = await this.reader();
        [all, head] = await Promise.all([listChanges(this.app, this.path, { limit: HISTORY, git }), git.head()]);
      } catch (error) {
        if (serial !== this.serial || this.closed) return;
        report(this.app, "warn", "changes.read-failed", { data: { error: error?.name || "Error" } });
        this.fail(error);
        return;
      }
      if (serial !== this.serial || this.closed) return;
      const wanted = this.wanted, same = change => change.head === wanted?.head;
      this.wanted = null;
      let pick = wanted ? all.find(change => same(change) && change.base === wanted.base) || all.find(same) : null;
      if (wanted && !pick) { pick = { ...wanted, oldPath: wanted.oldPath ?? wanted.path, firstAt: wanted.firstAt || wanted.at, extra: true }; all = [...all, pick].sort((a, b) => timeOf(b.at) - timeOf(a.at)); }
      if (keep && !pick && this.all && head === this.head && all.map(keyOf).join("\n") === this.all.map(keyOf).join("\n")) return;
      this.all = all; this.head = head || "";
      report(this.app, "perf", "changes.read", { ms: Date.now() - started, data: { changes: all.length } });
      const actor = actorOf(this.app);
      this.unseen = all.filter(change => this.isUnseen(change, actor));
      const oldest = this.unseen.at(-1), newest = all.find(change => !change.extra);
      this.sinceChange = oldest && newest ? { path: newest.path, oldPath: oldest.oldPath ?? oldest.path, base: oldest.base, head: SHA.test(this.head) ? this.head : newest.head, editor: "", at: newest.at, firstAt: oldest.firstAt || oldest.at } : null;
      this.sinceSteps = oldest ? all.filter(change => !change.extra && timeOf(change.at) >= timeOf(oldest.at)) : [];
      const keys = new Set(all.map(keyOf)), valid = key => (key === "since" ? Boolean(this.sinceChange) : keys.has(key));
      if (pick) { this.range = "all"; this.selected = [keyOf(pick)]; this.anchor = this.selected[0]; }
      else if (!keep || !this.selected.length || !this.selected.every(valid)) {
        const other = all.find(change => change.editor !== actor) || all[0];
        this.range = this.sinceChange ? "since" : "all";
        this.selected = this.sinceChange ? ["since"] : other ? [keyOf(other)] : [];
        this.anchor = this.selected[0] || "";
      }
      this.renderTitle(); this.renderPeople(); this.renderRail(); void this.renderSelection();
    }
    isUnseen(change, actor = actorOf(this.app)) { return !change.extra && (change.editor || "") !== actor && timeOf(change.at) > this.since; }
    fail(error) {
      const kit = ui();
      this.rail.replaceChildren(); this.pane.replaceChildren();
      kit.el(this.pane, "div", "orbit-ui-banner orbit-changes-error", error?.message || t("Git could not read this note's history.")).dataset.tone = "error";
    }
    loading() {
      const kit = ui(), box = kit.el(this.pane, "div", "orbit-changes-loading");
      kit.spinner(box); kit.el(box, "span", "", t("Loading changes…"));
    }
    renderTitle() {
      if (!this.heading) return;
      this.heading.textContent = t("Changes to {name}", { name: titleOf(this.path) }); this.heading.title = this.path;
    }
    retitle() { this.leaf.updateHeader?.(); this.titleEl?.setText?.(this.getDisplayText()); this.renderTitle(); }
    nodesOf() {
      const cut = this.range === "since" ? this.since : this.range === "week" ? Date.now() - 7 * DAY : -Infinity;
      return (this.all || []).filter(change => timeOf(change.at) > cut);
    }
    setRange(id) {
      if (id === this.range || !this.all) return;
      this.range = id;
      const nodes = this.nodesOf(), keys = new Set(nodes.map(keyOf)), kept = this.selected.every(key => (key === "since" ? Boolean(this.sinceChange) : keys.has(key)));
      if (!kept) { this.selected = this.sinceChange ? ["since"] : nodes[0] ? [keyOf(nodes[0])] : []; this.anchor = this.selected[0] || ""; }
      this.renderRail();
      if (!kept) void this.renderSelection();
    }
    setDisplay(patch) {
      this.display = { ...this.display, ...patch };
      try { this.app.saveLocalStorage?.(DISPLAY_KEY, this.display); } catch {}
      if (this.model) this.renderDiff();
    }
    renderPeople() {
      const editors = [...new Set((this.all || []).map(change => change.editor || ""))];
      for (const login of [...this.filter]) if (!editors.includes(login)) this.filter.delete(login);
      this.peopleFilter.update(editors.map(this.peopleIds));
      this.peopleFilter.set([...this.filter].map(this.peopleIds));
      this.people.hidden = editors.length < 2;
      this.bar.fit();
    }
    dimmed(key, editor) { return this.filter.size > 0 && key !== "since" && !this.filter.has(editor); }
    applyFilter() {
      for (const row of this.rail.querySelectorAll(".orbit-changes-node-row")) row.classList.toggle("is-dimmed", this.dimmed(row.dataset.key, row.dataset.editor));
      for (const node of this.graph?.querySelectorAll(".orbit-changes-node") || []) node.classList.toggle("is-dimmed", this.dimmed(node.dataset.key, node.dataset.editor));
      if (this.model) this.renderDiff();
    }

    renderRail() {
      const kit = ui(), all = this.all || [], now = Date.now();
      this.more?.disconnect(); this.more = null; this.graph = null; this.nodesEl = null;
      this.rail.replaceChildren();
      this.rangeControl.setCount("since", all.filter(change => timeOf(change.at) > this.since).length);
      this.rangeControl.setCount("week", all.filter(change => timeOf(change.at) > now - 7 * DAY).length);
      this.rangeControl.setCount("all", all.length);
      this.rangeControl.set(this.range);
      this.bar.fit();
      this.changes = this.nodesOf(); this.offset = this.sinceChange ? 1 : 0; this.drawn = 0;
      if (!this.changes.length && !this.offset) {
        const text = !all.length ? t("No changes to this note yet.") : t(this.range === "since" ? "Nothing changed since you last looked." : "Nothing changed in the last 7 days.");
        kit.empty(this.rail, { icon: "git-compare", text, ...(all.length ? { action: { label: t("Show all changes"), variant: "quiet", size: "small", onClick: () => this.setRange("all") } } : {}) });
        return;
      }
      this.layout = laneLayout(this.changes);
      const width = PAD * 2 + (this.layout.lanes - 1) * LANE;
      this.nodesEl = kit.rows(this.rail, { cols: "20px minmax(0, 1fr) auto auto" });
      this.nodesEl.classList.add("orbit-changes-nodes");
      this.nodesEl.setAttribute("role", "listbox"); this.nodesEl.setAttribute("aria-multiselectable", "true"); this.nodesEl.setAttribute("aria-label", t("History of changes"));
      this.nodesEl.style.setProperty("--orbit-changes-graph", `${width}px`);
      this.graph = svg(this.nodesEl, "svg", { width, height: ROW, "aria-hidden": "true" }, "orbit-changes-graph");
      if (this.offset) this.renderNode(-1);
      this.more = sentinel(this.rail, { root: this.rail, more: () => this.drawMore(), label: left => t("Show {count} older changes", { count: left }) });
      this.drawMore();
    }
    drawMore() {
      if (!this.nodesEl) return;
      const total = this.changes.length, next = nextCount(this.drawn, total), page = this.changes.slice(this.drawn, next);
      for (let index = this.drawn; index < next; index++) this.renderNode(index);
      this.drawn = next;
      this.drawGraph();
      this.more?.update(total - next);
      const missing = page.filter(change => !this.facts.has(keyOf(change)));
      if (this.offset && !this.facts.has(keyOf(this.sinceChange))) missing.push(this.sinceChange);
      void this.loadFacts(missing);
    }
    renderNode(index) {
      const kit = ui(), members = membersOf(this.app), since = index < 0, change = since ? this.sinceChange : this.changes[index];
      const key = since ? "since" : keyOf(change), editor = since ? "" : change.editor || "", facts = this.facts.get(keyOf(change));
      const row = kit.row(this.nodesEl, { selected: this.selected.includes(key), onOpen: event => this.pick(key, Boolean(event?.shiftKey)) });
      row.classList.add("orbit-changes-node-row"); row.removeAttribute("aria-current");
      Object.assign(row.dataset, { key, change: since ? "since" : change.head, editor, lane: String(since ? 0 : this.layout.lane[index]) });
      row.setAttribute("role", "option"); row.setAttribute("aria-selected", String(this.selected.includes(key)));
      row.tabIndex = key === (this.anchor || this.selected[0]) ? 0 : -1;
      const lead = kit.cell(row, "mod-icon");
      if (since) {
        kit.el(lead, "span", "orbit-changes-since-icon").appendChild(this.glyph("history"));
        kit.cell(row, "mod-title", t("Since you last looked"));
        kit.cell(row, "mod-meta");
        stats(kit.cell(row, "mod-num"), facts);
        const detail = kit.cell(row, "mod-detail"), editors = [...new Set(this.unseen.map(item => item.editor || ""))];
        kit.avatarStack(detail, editors, { renderPerson: (parent, login) => person(this.app, parent, login, { members }) });
        kit.el(detail, "span", "orbit-changes-detail-text", `${t("{count} changes", { count: this.unseen.length })} · ${editors.map(login => nameOf(members, login)).join(separator())}`);
        return row;
      }
      person(this.app, lead, editor, { members });
      kit.cell(row, "mod-title", nameOf(members, editor));
      kit.cell(row, "mod-meta", kit.relativeTime(timeOf(change.at))).title = exactTime(change.at);
      stats(kit.cell(row, "mod-num"), facts);
      const detail = kit.cell(row, "mod-detail", facts ? summaryText(facts.summary) : "");
      detail.title = detail.textContent;
      row.classList.toggle("is-unseen", this.isUnseen(change));
      row.classList.toggle("is-dimmed", this.dimmed(key, editor));
      return row;
    }
    drawGraph() {
      const { lane, edges } = this.layout, offset = this.offset, graph = this.graph, width = Number(graph.getAttribute("width")), height = (this.drawn + offset) * ROW;
      const x = index => PAD + (index < 0 ? 0 : lane[index]) * LANE, y = index => (index < 0 ? 0 : index + offset) * ROW + ROW / 2;
      const tint = (node, login) => { if (login) node.style.setProperty("--orbit-person-hue", String(personColor(login))); else node.classList.add("is-unknown"); return node; };
      graph.replaceChildren(); graph.setAttribute("height", String(height)); graph.setAttribute("viewBox", `0 0 ${width} ${height}`);
      for (const edge of edges) {
        if (edge.to >= this.drawn || (edge.to < 0 && !offset)) continue;
        const y1 = edge.from < this.drawn ? y(edge.from) : height + ROW, branch = edge.branch >= 0;
        const path = svg(graph, "path", { d: edgePath(x(edge.from), y1, x(edge.to), y(edge.to), branch && edge.to === edge.branch) }, `orbit-changes-edge${branch ? " is-branch" : ""}`);
        if (branch) tint(path, this.changes[edge.branch].editor || "");
      }
      const node = (index, key, editor, state) => {
        const group = svg(graph, "g", { transform: `translate(${x(index)} ${y(index)})` }, `orbit-changes-node ${state}`);
        if (index >= 0) tint(group, editor);
        Object.assign(group.dataset, { key, editor });
        group.classList.toggle("is-selected", this.selected.includes(key)); group.classList.toggle("is-dimmed", this.dimmed(key, editor));
        svg(group, "circle", { r: 8.5 }, "orbit-changes-halo");
        if (index < 0) svg(group, "rect", { x: -4.5, y: -4.5, width: 9, height: 9, rx: 1.5, transform: "rotate(45)" }, "orbit-changes-mark");
        else svg(group, "circle", { r: 4.5 }, "orbit-changes-mark");
      };
      if (offset) node(-1, "since", "", "is-since");
      for (let index = 0; index < this.drawn; index++) { const change = this.changes[index]; node(index, keyOf(change), change.editor || "", this.isUnseen(change) ? "is-unseen" : "is-seen"); }
    }
    rowOf(key) { return [...this.rail.querySelectorAll(".orbit-changes-node-row")].find(row => row.dataset.key === key) || null; }
    async loadFacts(changes) {
      if (!changes.length || this.closed) return;
      const serial = this.serial, nodesEl = this.nodesEl;
      const stale = () => this.closed || this.serial !== serial || this.nodesEl !== nodesEl;
      let texts;
      try { texts = await readTexts(await this.reader(), changes); } catch { return; }
      if (stale()) return;
      let count = 0;
      for (const [change, pair] of texts) {
        if (stale()) return;
        const specA = change.base && (change.oldPath ?? change.path) ? `${change.base}:${change.oldPath ?? change.path}` : "EMPTY";
        const specB = `${change.head}:${change.path}`;
        const key = keyOf(change), diff = lineDiff(pair.before, pair.after, { words: false, oidA: specA, oidB: specB }), facts = { ...sizes(diff), summary: changeSummary(diff, change) };
        this.facts.set(key, facts);
        const row = this.rowOf(change === this.sinceChange ? "since" : key), num = row?.querySelector(".mod-num"), detail = row?.querySelector(".mod-detail");
        if (num) { num.replaceChildren(); stats(num, facts); }
        if (detail && change !== this.sinceChange) { detail.textContent = summaryText(facts.summary); detail.title = detail.textContent; }
        count++;
        if (count < texts.size) await yieldTurn();
      }
    }
    pick(key, extend = false) {
      const order = [...this.rail.querySelectorAll(".orbit-changes-node-row")].map(row => row.dataset.key).filter(item => item !== "since");
      if (extend && key !== "since" && this.anchor) this.selected = rangeKeys(order, this.anchor === "since" ? order[0] : this.anchor, key, true);
      else { this.selected = [key]; this.anchor = key; }
      this.markSelection(key);
      void this.renderSelection();
    }
    markSelection(focus = this.anchor) {
      for (const row of this.rail.querySelectorAll(".orbit-changes-node-row")) {
        const on = this.selected.includes(row.dataset.key);
        row.classList.toggle("is-selected", on); row.setAttribute("aria-selected", String(on)); row.tabIndex = row.dataset.key === focus ? 0 : -1;
      }
      for (const node of this.graph?.querySelectorAll(".orbit-changes-node") || []) node.classList.toggle("is-selected", this.selected.includes(node.dataset.key));
    }
    railKey(event) {
      const rows = [...this.rail.querySelectorAll(".orbit-changes-node-row")], at = rows.indexOf(event.target.closest?.(".orbit-changes-node-row"));
      if (at < 0 || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = rows[event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))];
      next.focus();
      this.pick(next.dataset.key, event.shiftKey);
    }

    selection() {
      if (this.selected[0] === "since") return this.sinceChange ? { since: true, steps: this.sinceSteps, change: this.sinceChange } : null;
      const steps = (this.all || []).filter(change => this.selected.includes(keyOf(change)));
      return steps.length ? { since: false, steps, change: steps.length === 1 ? steps[0] : netChange(steps) } : null;
    }
    async renderSelection() {
      const kit = ui(), serial = ++this.diffSerial, chosen = this.selection(), started = Date.now();
      this.model = null; this.observer.disconnect();
      if (!chosen) { this.pane.replaceChildren(); if (this.all && !this.all.length) kit.empty(this.pane, { icon: "git-compare", text: t("No changes to this note yet.") }); return; }
      if (!this.pane.querySelector(".orbit-changes-caption")) { this.pane.replaceChildren(); this.loading(); } else this.pane.classList.add("is-busy");
      let texts, owners;
      try {
        const git = await this.reader(), editors = new Set(chosen.steps.map(step => step.editor || ""));
        const needed = [chosen.change, ...(editors.size > 1 ? chosen.steps : [])];
        const wanted = needed.filter(change => !this.texts.has(keyOf(change)));
        const cacheSet = (key, pair) => {
          this.texts.delete(key);
          this.texts.set(key, pair);
          while (this.texts.size > 64) {
            const oldest = this.texts.keys().next().value;
            if (oldest === undefined) break;
            this.texts.delete(oldest);
          }
        };
        for (let i = 0; i < wanted.length; i += 16) {
          if (serial !== this.diffSerial || this.closed) return;
          const batch = wanted.slice(i, i + 16);
          for (const [change, pair] of await readTexts(git, batch)) cacheSet(keyOf(change), pair);
          if (i + 16 < wanted.length) await yieldTurn();
        }
        if (serial !== this.diffSerial || this.closed) return;
        texts = this.texts.get(keyOf(chosen.change));
        if (!texts) {
          const single = await readChange(this.app, chosen.change, { git });
          texts = { before: single.before, after: single.after ?? "" };
          cacheSet(keyOf(chosen.change), texts);
        }
        if (serial !== this.diffSerial || this.closed) return;
        owners = editors.size > 1
          ? await lineOwnersAsync(
            [...chosen.steps].reverse().map(step => ({ ...this.texts.get(keyOf(step)), editor: step.editor || "" })).filter(step => typeof step.after === "string"),
            { shouldStop: () => serial !== this.diffSerial || this.closed }
          )
          : { only: [...editors][0] ?? "" };
        if (!owners || serial !== this.diffSerial || this.closed) return;
      } catch (error) {
        if (serial !== this.diffSerial || this.closed) return;
        this.pane.replaceChildren(); this.pane.classList.remove("is-busy");
        kit.el(this.pane, "div", "orbit-ui-banner orbit-changes-error", error?.message || t("Git could not read this note's history.")).dataset.tone = "error";
        return;
      }
      if (serial !== this.diffSerial || this.closed) return;
      const specA = chosen.change.base && (chosen.change.oldPath ?? chosen.change.path) ? `${chosen.change.base}:${chosen.change.oldPath ?? chosen.change.path}` : "EMPTY";
      const specB = `${chosen.change.head}:${chosen.change.path}`;
      const diff = lineDiff(texts.before, texts.after, { words: false, oidA: specA, oidB: specB });
      this.model = { chosen, diff, owners, size: sizes(diff), oidA: specA, oidB: specB, hunkOwnersCache: new WeakMap() };
      report(this.app, "perf", "changes.diff", { ms: Date.now() - started, data: { lines: diff.b.length, hunks: diff.hunks.length, changes: chosen.steps.length } });
      this.renderDiff({ top: true });
    }
    ownersOf(h) {
      const { owners, diff, hunkOwnersCache } = this.model;
      if (owners.only !== undefined) return [owners.only];
      let cached = hunkOwnersCache?.get(h);
      if (!cached) { cached = hunkOwners(diff, h, owners); hunkOwnersCache?.set(h, cached); }
      return cached;
    }
    renderDiff({ top = false } = {}) {
      const kit = ui(), { diff } = this.model, scroll = top ? 0 : this.pane.scrollTop;
      this.observer.disconnect(); this.lazy = new Map();
      this.pane.replaceChildren(); this.pane.classList.remove("is-busy"); this.pane.classList.toggle("is-split", this.split);
      this.caption();
      const hunks = this.filter.size ? diff.hunks.filter(h => this.ownersOf(h).some(login => this.filter.has(login))) : diff.hunks;
      let props = this.display.props;
      if (!props) {
        const endA = frontmatterEnd(diff.a), endB = frontmatterEnd(diff.b);
        if (hunks.some(h => h.a0 <= endA || h.b0 <= endB)) {
          const before = matterOf(diff.a, endA, parseYaml), after = matterOf(diff.b, endB, parseYaml);
          if (before && after) this.properties(propertyChanges(before, after)); else props = true;
        }
      }
      const model = diffModel(diff, { hunks, props, oidA: this.model.oidA || "", oidB: this.model.oidB || "" });
      this.old = model.old;
      if (!diff.hunks.length) kit.empty(this.pane, { icon: "git-compare", text: t("No difference: the text is as it was before this change.") });
      else if (!model.segments.length) kit.empty(this.pane, this.filter.size && !hunks.length ? { icon: "users", text: t("No changes by the chosen members here.") } : { icon: "file-text", text: t("Only properties changed; the text is the same.") });
      let rows = 0;
      for (const segment of model.segments) {
        if (segment.type === "fold") { this.fold(segment); continue; }
        const box = kit.el(this.pane, "div", "orbit-changes-block"), count = this.rowCount(segment);
        box.dataset.owners = [...new Set(segment.hunks.flatMap(h => this.ownersOf(h)))].join(" ");
        if (rows < FIRST_ROWS) this.fillBlock(box, segment);
        else { box.classList.add("is-pending"); box.style.minHeight = `${count * LINE + 34}px`; this.lazy.set(box, segment); this.observer.observe(box); }
        rows += count;
      }
      this.pane.scrollTop = scroll;
    }
    rowCount(segment) {
      return segment.rows.reduce((sum, row) => sum + (row.kind === "change" ? (this.split ? Math.max(row.removed.length, row.added.length) : row.removed.length + row.added.length) : 1), 0);
    }
    reveal(entries) {
      for (const entry of entries) {
        const segment = entry.isIntersecting ? this.lazy?.get(entry.target) : null;
        if (!segment) continue;
        this.lazy.delete(entry.target); this.observer.unobserve(entry.target);
        entry.target.classList.remove("is-pending"); entry.target.style.minHeight = "";
        this.fillBlock(entry.target, segment);
      }
    }
    caption() {
      const kit = ui(), { chosen, size } = this.model, members = membersOf(this.app), line = kit.el(this.pane, "div", "orbit-ui-meta orbit-changes-caption");
      if (chosen.since) kit.el(line, "span", "orbit-changes-caption-title", t("Changes since you last looked"));
      else if (chosen.steps.length === 1) {
        const who = kit.el(line, "span", "orbit-ui-meta-plain orbit-changes-caption-who");
        person(this.app, who, chosen.change.editor || "", { members });
        kit.el(who, "span", "orbit-changes-caption-title", nameOf(members, chosen.change.editor || ""));
      } else kit.el(line, "span", "orbit-changes-caption-title", [...new Set(chosen.steps.map(step => nameOf(members, step.editor || "")))].join(separator()));
      const count = chosen.since ? this.unseen.length : chosen.steps.length, first = chosen.steps.at(-1), last = chosen.steps[0];
      if (count > 1) kit.el(line, "span", "", t("{count} changes", { count }));
      const time = kit.el(line, "time", "", count > 1 && first !== last ? `${kit.relativeTime(timeOf(first.firstAt || first.at))} – ${kit.relativeTime(timeOf(last.at))}` : kit.relativeTime(timeOf(chosen.change.at)));
      time.title = count > 1 && first !== last ? `${exactTime(first.firstAt || first.at)} – ${exactTime(last.at)}` : exactTime(chosen.change.at);
      stats(line, size);
    }
    properties(list) {
      if (!list.length) return;
      const kit = ui(), row = kit.el(this.pane, "div", "orbit-changes-props");
      kit.el(row, "span", "orbit-changes-props-label", t("Properties"));
      for (const item of list) {
        const chip = kit.el(row, "span", "orbit-ui-chip orbit-changes-prop"), value = item.kind === "list" ? [...item.added.map(text => `+ ${text}`), ...item.removed.map(text => `− ${text}`)].join(" ")
          : item.kind === "added" ? `+ ${item.to}` : item.kind === "removed" ? `− ${item.from}` : `${item.from} → ${item.to}`;
        chip.dataset.tone = "gray"; chip.dataset.key = item.key; chip.title = `${item.key}: ${value}`;
        kit.el(chip, "span", "orbit-changes-prop-key", item.key);
        kit.el(chip, "span", "orbit-changes-prop-value", value);
      }
    }
    fillBlock(box, segment) {
      const kit = ui(), { diff } = this.model, members = membersOf(this.app), head = kit.el(box, "div", "orbit-changes-context"), trail = segment.trail;
      head.appendChild(this.glyph("hash"));
      kit.el(head, "span", "orbit-changes-trail", trail.length ? `${trail.length > 2 ? "… › " : ""}${trail.slice(-2).join(" › ")}` : titleOf(this.path));
      const owners = [...new Set(segment.hunks.flatMap(h => this.ownersOf(h)))];
      if (this.model.owners.only === undefined && owners.length) kit.avatarStack(head, owners, { renderPerson: (parent, login) => person(this.app, parent, login, { members }) });
      const added = new Map(), removed = new Map();
      for (const h of segment.hunks) for (const pair of hunkWords(diff, h) || []) { added.set(pair.b, pair.added); removed.set(pair.a, pair.removed); }
      for (const row of segment.rows) {
        if (row.kind === "context") { this.line(box, "context", row.a, row.b, diff.b[row.b]); continue; }
        if (!this.split) {
          for (const a of row.removed) this.line(box, "removed", a, -1, diff.a[a], removed.get(a));
          for (const b of row.added) this.line(box, "added", -1, b, diff.b[b], added.get(b));
          continue;
        }
        for (let k = 0; k < Math.max(row.removed.length, row.added.length); k++) {
          const a = row.removed[k], b = row.added[k], pair = kit.el(box, "div", "orbit-changes-pair");
          this.half(pair, a === undefined ? "empty" : "removed", a, diff.a[a], removed.get(a));
          this.half(pair, b === undefined ? "empty" : "added", b, diff.b[b], added.get(b));
        }
      }
    }
    line(parent, kind, a, b, text, ranges) {
      const kit = ui();
      if (this.split) { const pair = kit.el(parent, "div", "orbit-changes-pair"); this.half(pair, "context", a, text); this.half(pair, "context", b, text); return; }
      const row = kit.el(parent, "div", `orbit-changes-line is-${kind}`);
      kit.el(row, "span", "orbit-changes-sign", kind === "added" ? "+" : kind === "removed" ? "−" : "");
      kit.el(row, "span", "orbit-changes-num", kind === "removed" ? "" : String(b + 1));
      lineText(row, text ?? "", ranges, kind === "added" ? "ins" : "del");
    }
    half(parent, kind, index, text = "", ranges = null) {
      const kit = ui(), half = kit.el(parent, "div", `orbit-changes-half is-${kind}`);
      kit.el(half, "span", "orbit-changes-sign", kind === "added" ? "+" : kind === "removed" ? "−" : "");
      kit.el(half, "span", "orbit-changes-num", kind !== "empty" && Number.isInteger(index) && index >= 0 ? String(index + 1) : "");
      if (kind === "empty") kit.el(half, "span", "orbit-changes-text"); else lineText(half, text ?? "", ranges, kind === "added" ? "ins" : "del");
    }
    fold(segment) {
      const kit = ui(), { diff } = this.model, holder = kit.el(this.pane, "div", "orbit-changes-fold-run");
      const upper = kit.el(holder, "div", "orbit-changes-unfolded"), button = kit.el(holder, "button", "orbit-changes-fold"), lower = kit.el(holder, "div", "orbit-changes-unfolded");
      button.type = "button"; button.dataset.action = "unfold";
      button.appendChild(this.glyph("unfold-vertical"));
      const label = kit.el(button, "span", "orbit-changes-fold-label");
      let from = segment.from, to = segment.to;
      const show = (parent, start, end, before = null) => {
        const rows = parent.ownerDocument.createDocumentFragment();
        for (let j = start; j < end; j++) this.line(rows, "context", this.old[j], j, diff.b[j]);
        parent.insertBefore(rows, before);
      };
      const update = () => {
        label.textContent = t("{count} unchanged lines", { count: to - from }); button.dataset.hidden = String(to - from);
        button.setAttribute("aria-label", t("{count} unchanged lines. Show {more} more.", { count: to - from, more: Math.min(UNFOLD, to - from) }));
      };
      button.addEventListener("click", () => {
        if (to - from <= UNFOLD) { show(upper, from, to); holder.replaceChildren(...upper.childNodes, ...lower.childNodes); return; }
        if (segment.leading) { show(lower, to - UNFOLD, to, lower.firstChild); to -= UNFOLD; }
        else if (segment.trailing) { show(upper, from, from + UNFOLD); from += UNFOLD; }
        else { show(upper, from, from + UNFOLD / 2); show(lower, to - UNFOLD / 2, to, lower.firstChild); from += UNFOLD / 2; to -= UNFOLD / 2; }
        update();
      });
      update();
    }
    async highlight() {
      const chosen = this.selection(), button = this.highlightButton;
      if (!chosen) return;
      button.classList.add("is-loading"); button.setAttribute("aria-busy", "true");
      let ok = false;
      try { ok = await revealChange(this.app, chosen.change, { path: this.path, git: this.git || null }); } catch { ok = false; }
      finally { button.classList.remove("is-loading"); button.removeAttribute("aria-busy"); }
      if (!ok) new Notice(t("Nothing to highlight: these changes are no longer in the note, or only properties changed."));
    }
  };
  return ChangesView;
}

module.exports = {
  revealChange, openChanges, registerChangesView, listChanges, movedPaths, readChange, changeSizes, lastSeen, markSeen, headMarks, lineMap, sizes, validChange,
  laneLayout, rangeKeys, netChange, changeSummary, propertyChanges, headingsOf, trailAt, lineOwners, hunkOwners, diffModel, VIEW_TYPE: VIEW,
};
