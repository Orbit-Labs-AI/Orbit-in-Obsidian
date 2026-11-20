"use strict";
// Document changes (Orbit Collab 0.0.6; the view redesigned in 0.1.0-dev.6): what members changed in a note, the net
// diff of one change or of several, and the temporary highlight of changed passages. The contract between Orbit Notify
// (edit rows, team activity), Orbit Comments (the changes button in the margin) and Orbit Identity (a folder's history).
//
// A change, as Notify's edit rows carry it (`row.change`) and as the functions below take it:
//   { path, base, head, editor, at }
//   path    the note's vault path at `head`
//   base    the commit before the editor's first change of this editing episode ("" when the editor created the note)
//   head    the newest commit of the episode
//   editor  the editor's GitHub login
//   at      the ISO time of `head`
//
// revealChange(app, change, options?) → Promise<boolean>
//   Opens `change.path` (reusing a leaf that shows it) and flashes the passages that base → head added or changed for a
//   few seconds, the first one scrolled into view. The note opens at the first passage as it reads now (head's lines
//   mapped to the current text). Resolves false, after opening the note at `options.line` (0-based, as reveal.js counts
//   lines; else its top), when the commits are unavailable, nothing changed or no changed line is still there; the note
//   is opened in every case where it exists, so callers never open it again. Options (0.1.0, all optional): `path`, where
//   the note lives now when it moved after head (Git still reads change.path); `newLeaf`, where it opens (reveal.js
//   leafFor); `focus`; `flashMs`; `git`, a caller's long-lived GitHistory, used and left open.
// openChanges(app, path, options?) → Promise<WorkspaceLeaf>
//   Opens the changes view of a note (view type `orbit-changes`, 0.1.0-dev.6; a dialog before) in a tab of the main area,
//   or shows the tab that already holds this note's changes. `options.since` (ms) takes the place of the member's last
//   look, `options.change` selects that change first, and `options.onSeen()` runs once the look is recorded. A note that
//   moved since `path` was stored is followed (Identity's moves).
// registerChangesView(plugin) (0.1.0-dev.6)
//   Each plugin that bundles this module calls it from onload. Every bundle carries its own copy of this module, so the
//   copies meet in one record on the app (`app.orbitChangesView`): the first plugin registers the view type and the
//   others wait; when it unloads, the next one still loaded registers it again, and Obsidian rebuilds the open tabs with
//   that plugin's code; after the last one the type is unregistered, and its tabs close when the member turned the
//   plugin off. openChanges registers through the first loaded of Identity, Comments and Notify when no plugin did.
//
// The view: one toolbar row (title, the editors' avatars as a filter, the range, 正文 or 含属性, 单栏 or 并排, and
// 在笔记中高亮), the history rail drawn like a Git graph (laneLayout) and the net diff of the selected change or range
// (diffModel). Git is only read, and only while the view is open: rev-parse, log, diff and cat-file.
//
// Further helpers: listChanges(app, path) reads a note's changes from Git (read-only), lastSeen/markSeen keep when the
// member last looked at a note's changes (device-local, per account), and readChange(app, change) reads both versions.
const { normalize } = require("./excerpt");
const { lineDiff, diffKeys, hunkWords, trimTrailingSpace, MAX_EDITS } = require("../ui/diff");
const { GitHistory, gitBinary, watchHead } = require("../node/git-history");
const { parseTrailers } = require("./editing");
const { revealInNote, flashChanges, flashSections, CHANGE_MS } = require("./reveal");
const { personColor } = require("./person-style");
const { sentinel, nextCount } = require("../ui/windowed-list");
const { getCapability } = require("../runtime/capabilities");
const { yieldTurn } = require("../runtime/schedule");
const { uiState } = require("../ui/state");
const { t, language } = require("../runtime/i18n");

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
// The diff view groups one editor's consecutive commits to the note less than VIEW_GAP apart into one change, so a
// morning's editing reads as one entry even when it spanned several sessions.
const VIEW_GAP = 30 * 60000, LIMIT = 100, HISTORY = 300, CONTEXT = 3, UNFOLD = 20, MIN_FOLD = 4, SEEN_KEY = "orbit-changes-seen", SEEN_MAX = 1000;
const VIEW = "orbit-changes", HUB = "orbitChangesView", HOSTS = Object.freeze(["orbit-identity", "orbit-comments", "orbit-notify"]);
const STYLE_ID = "orbit-changes-style", DISPLAY_KEY = "orbit-changes-display", DAY = 86400000;
// The rail's geometry (px): a node's row, the space between lanes and the graph's side padding. The diff shows old and
// new side by side from WIDE px of view width; blocks of the diff render as they come near the viewport.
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
            try { this.git?.dispose(); } catch { /* Already closed. */ }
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

// Where HEAD is now and which paths changed since `from` (both names of a rename): { head, paths } with paths null when
// that cannot be told (no `from`, rewritten history). Read only: rev-parse and diff --raw.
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
    // A change holds only its editor's work: it ends where another commit (a merge, another member's commit to any
    // file) came in between, so base..head never carries someone else's merged text.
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
// A note's changes, newest first: [{ path, oldPath, base, head, editor, at, firstAt, commits }]. path is the note's name
// at head, oldPath its name at base ("" when the change created it). Commits by authors without a GitHub noreply address
// count with editor "". options.git (0.1.0-dev.6): a caller's reader, left open.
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
// Both versions of a change as LF text: { before, after, oldPath } (before is "" for a created note, after null when
// head no longer has the note). The name at base comes from the change, else from Git's rename detection. options.git: a
// caller's reader, left open.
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
// Both versions of many changes in one Git read: Map(change → { before, after }); a change whose versions are not where
// the change says (a rename that Git must pair) is read on its own, and one that cannot be read is left out.
async function readTexts(git, changes) {
  const sides = change => [change.base && change.oldPath ? `${change.base}:${change.oldPath}` : "", `${change.head}:${change.path}`];
  const blobs = await git.blobs(changes.flatMap(change => sides(change).filter(Boolean))), result = new Map();
  for (const change of changes) {
    const [a, b] = sides(change), before = a ? blobText(blobs, a) : "", after = blobText(blobs, b);
    if (before !== null && after !== null) { result.set(change, { before, after }); continue; }
    try { const read = await readChange(null, change, { git }); if (read.after !== null) result.set(change, { before: read.before, after: read.after }); }
    catch { /* Left out: its node shows no size. */ }
  }
  return result;
}
// The sizes of many changes in one Git read: Map(change → { added, removed }); a change whose versions cannot be read
// (a rename not recorded in the change, a large file) is left out.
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
// Lines added and removed (blank lines do not count).
function sizes(diff) {
  let added = 0, removed = 0;
  for (const h of diff.hunks) {
    for (let i = h.a0; i < h.a1; i++) if (diff.a[i].trim()) removed++;
    for (let j = h.b0; j < h.b1; j++) if (diff.b[j].trim()) added++;
  }
  return { added, removed };
}
// The front matter's last line (0-based, -1 without one): highlights skip it (Identity keeps Author and updated there).
function frontmatterEnd(lines) {
  if (lines[0] !== "---") return -1;
  for (let i = 1; i < lines.length; i++) if (lines[i] === "---" || lines[i] === "...") return i;
  return -1;
}
const headMarksCache = new WeakMap();
// What head added or changed, in head's lines: { lines: [line], marks: [{ line, from, to }] } (words of lines that were
// replaced one for one, whole lines otherwise), and where a pure deletion happened (`gaps`).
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
// Head's lines in the current text (a second diff when the note changed since head): line → current line, for the
// lines that are still the same.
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

// ----- The view's pure parts: lanes, summaries, properties, headings and the rows of a diff -----

// The rail's lanes, like a Git graph. `changes` newest first in; { lanes, lane: [lane of each change], edges: [{ from, to,
// branch }] } out, where an edge joins an older change (`from`, an index) to a newer one (`to`; -1 is the top of the
// graph). One editor's changes less than `gap` apart are one stretch of work, whoever else changed the note meanwhile;
// stretches that overlap in time take separate lanes, each the lowest lane free when it starts, so a history without
// overlap is one straight line. Lane 0 is the trunk, whose changes join one after another; a stretch in another lane
// forks from the trunk change before it and joins the trunk change after it (`branch`: the stretch's first change).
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
// The rail's selection after a click: the clicked node, or with Shift the nodes from the anchor to it (rail order).
function rangeKeys(keys, anchor, target, extend = false) {
  const from = keys.indexOf(anchor), to = keys.indexOf(target);
  if (to < 0) return [];
  if (!extend || from < 0) return [keys[to]];
  return keys.slice(Math.min(from, to), Math.max(from, to) + 1);
}
// One net change for several: from the oldest one's base to the newest one's head.
function netChange(changes) {
  const sorted = [...changes].sort((a, b) => timeOf(a.at) - timeOf(b.at)), oldest = sorted[0], newest = sorted.at(-1);
  return { path: newest.path, oldPath: oldest.oldPath ?? oldest.path, base: oldest.base, head: newest.head, editor: newest.editor, at: newest.at, firstAt: oldest.firstAt || oldest.at };
}
// Markdown made plain for one short line: list, heading and quote markers, links, highlights and emphasis go.
function plainLine(text) {
  return String(text || "").replace(/^\s*(?:>\s*)*(?:[-*+]\s+(?:\[.\]\s+)?|\d{1,9}[.)]\s+|#{1,6}\s+)?/, "")
    .replace(/!?\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2").replace(/!?\[\[([^\]]*)\]\]/g, "$1").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/==|\*\*|__|~~|`/g, "").replace(/\s+/g, " ").trim();
}
const clip = (text, limit = 40) => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text);
// Words cut out of a line keep no punctuation at their edges: "：先完成核心流程" reads 先完成核心流程, "（补充）" 补充.
const fragment = text => plainLine(text).replace(/^[\s\p{Ps}\p{Pd}\p{Po}]+|[\s\p{Pe}]+$/gu, "");
// The front matter keys that changed lines of a note's front matter belong to (a list item belongs to the key above).
function frontmatterKeys(lines, end, indices, into) {
  for (const index of indices) {
    if (index <= 0 || index >= end) continue;
    for (let i = index; i > 0; i--) { const key = /^([^\s#:-][^:]*):/.exec(lines[i])?.[1]?.trim(); if (key) { into.add(key); break; } }
  }
}
// What a change did, for its line in the rail: { kind, text, keys }. kind is "created" (no base), "added" or "changed" (the
// first words the change wrote: added on their own, or replacing others), "removed" (the first words it deleted),
// "properties" (only front matter: `keys`), "renamed" (only the name: `text` is the new one) or "none".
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
// Property changes between two parsed front matters, in the order of the newer one: [{ key, kind, from, to, added,
// removed }]. kind "list" (a list gained `added` and lost `removed`), "changed" (`from` → `to`), "added" (`to`) or
// "removed" (`from`). Values are short text; ISO dates of one year drop the year.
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
// Markdown headings outside the front matter (lines up to `after`) and code fences: [{ line, level, text }].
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
// The heading a line sits under and the headings around it, outermost first (the hunk's context line).
function trailAt(headings, line) {
  const trail = [];
  let level = 7;
  for (let i = headings.length - 1; i >= 0 && level > 1; i--) {
    const heading = headings[i];
    if (heading.line < line && heading.level < level) { trail.unshift(heading.text); level = heading.level; }
  }
  return trail;
}
// Who wrote what, by content: the lines each step ({ before, after, editor }, oldest first) added and removed, blank
// lines aside, as Maps from the line (trailing white space removed) to the login; a later step wins. Content, not
// positions, so steps on parallel branches that a merge joined still count.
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
// The members whose steps made a hunk of the net diff (none for a hunk nobody's steps explain, such as blank lines).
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

// The rows of a net diff, as the view shows them: segments in order, each a block ({ type: "block", trail, hunks, rows })
// or a fold of unchanged new lines ({ type: "fold", from, to, leading, trailing }). A block's rows are context rows
// ({ kind: "context", a, b }) and changes ({ kind: "change", removed: [a], added: [b] }); `a` is -1 for a line whose old
// number is unknown (the member filter left out the hunk it belongs to). `hunks` are the hunks to show (all by default);
// unchanged runs keep `context` lines beside a change and fold the rest when at least `minFold` lines would hide. Without
// `props`, front matter lines are left out (the view shows them as property chips); the empty last line of a text that
// ends with a line break is never shown. `trail` names the headings above the block's first change; `old` maps each new line
// to its old line (-1 for a changed one).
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

// ----- Seen marks: when the member last looked at a note's changes, on this device, per account. -----
function seenStore(app) {
  let value = null;
  try { value = typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(SEEN_KEY) : null; } catch { value = null; }
  if (value && typeof value === "object" && value.notes && typeof value.notes === "object" && Number.isSafeInteger(value.since)) return value;
  // The first run here: changes before now count as seen, so an update does not mark every old change as new.
  const fresh = { since: Date.now(), notes: {} }; saveSeen(app, fresh);
  return fresh;
}
function saveSeen(app, value) {
  const entries = Object.entries(value.notes).filter(([, at]) => Number.isSafeInteger(at)).sort((a, b) => b[1] - a[1]).slice(0, SEEN_MAX);
  try { app?.saveLocalStorage?.(SEEN_KEY, { since: value.since, notes: Object.fromEntries(entries) }); } catch { /* Seen marks are a convenience. */ }
}
// When `actor` last looked at `path`'s changes (ms): when they opened the diff view or (Orbit Comments) the note.
function lastSeen(app, actor, path) {
  const store = seenStore(app), at = store.notes[`${actor || ""}\0${path}`];
  return Number.isSafeInteger(at) ? at : store.since;
}
function markSeen(app, actor, path, at = Date.now()) {
  const store = seenStore(app); store.notes[`${actor || ""}\0${path}`] = at; saveSeen(app, store);
}

// ----- Highlight in the note -----
async function revealChange(app, change, options = {}) {
  const line = Number.isSafeInteger(options?.line) && options.line >= 0 ? options.line : undefined;
  const path = typeof options?.path === "string" && options.path ? options.path : change?.path;
  const open = { focus: options?.focus !== false, ...(options?.newLeaf ? { newLeaf: options.newLeaf } : {}) };
  const file = () => (path ? app?.vault?.getAbstractFileByPath?.(path) : null);
  const fallback = async () => {
    try { if (file()) await revealInNote(app, { path, line, flash: line !== undefined }, open); }
    catch { /* The note is gone; the caller says so. */ }
    return false;
  };
  if (!validChange(change) || !file()) return fallback();
  let texts;
  try { texts = await readChange(app, change, { git: options?.git || null }); } catch { return fallback(); }
  if (texts.after === null) return fallback();
  const diff = lineDiff(texts.before, texts.after), found = headMarks(diff);
  if (!found.lines.length && !found.marks.length && !found.gaps.length) return fallback();
  // Head's changed lines in a text as it reads now; a deletion shows where the text was (the line after it, or before it
  // at the end), only when nothing was added.
  const place = current => {
    const map = lineMap(diff.b, current.split("\n")), lines = found.lines.map(item => map.get(item)).filter(Number.isInteger);
    for (const gap of found.gaps) { const at = map.get(Math.min(gap, diff.b.length - 1)) ?? map.get(gap - 1); if (Number.isInteger(at) && !found.lines.length && !found.marks.length) lines.push(at); }
    const marks = found.marks.map(mark => ({ ...mark, line: map.get(mark.line) })).filter(mark => Number.isInteger(mark.line));
    return { lines, marks, first: Math.min(...lines, ...marks.map(mark => mark.line)) };
  };
  // The saved text decides where the note opens (before 0.1.0 it opened at head's line, which is off when the note
  // changed above the passage); an open editor's text, which may hold unsaved edits, decides the highlight.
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
  } catch { /* The note is open; nothing to flash. */ }
  return false;
}

// ----- The view's registration, shared by the copies of this module in several bundles -----
// The copies meet in one record on the app. A record of another version belongs to a later build, which manages it.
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
  if (hub === undefined || hub === null) return (app[HUB] = { version: 1, owners: [], active: null, docs: new Set() });
  if (hub?.version === 1 && Array.isArray(hub.owners)) {
    hub.docs ||= new Set();
    return hub;
  }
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
    try { saved.push({ leaf, state: leaf.getViewState?.() }); } catch { /* Ignore closed leaf. */ }
  }
  if (hub.active && hub.active !== owner) {
    try { app.viewRegistry.unregisterView?.(VIEW); } catch { /* Already gone. */ }
  }
  hub.active = owner;
  if (!app.viewRegistry.getViewCreatorByType?.(VIEW)) app.viewRegistry.registerView(VIEW, owner.create);
  for (const entry of saved) {
    if (!entry.state) continue;
    try {
      const current = entry.leaf.getViewState?.();
      if (!current?.state?.path && entry.state?.state?.path) void entry.leaf.setViewState?.(entry.state);
    } catch { /* Replay best effort. */ }
  }
}
// An owner's plugin unloads. The next owner still loaded takes the view over: unregistering turns the open tabs into
// placeholders that keep their state, and registering again rebuilds them with that plugin's code. The last owner leaves
// the type unregistered and closes the tabs only when the member turned its plugin off, as Obsidian does for a view of
// one plugin.
function release(app, owner) {
  const hub = app[HUB];
  if (hub?.version !== 1 || !Array.isArray(hub.owners)) return;
  hub.owners = hub.owners.filter(item => item !== owner);
  if (hub.active !== owner) return;
  hub.active = null;
  try { app.viewRegistry.unregisterView(VIEW); } catch { /* Already gone. */ }
  const next = [...hub.owners]
    .filter(item => item.plugin?._loaded !== false)
    .sort((a, b) => compareStamps(b.stamp, a.stamp))[0];
  if (next) { activate(app, hub, next); return; }
  if (owner.plugin?._userDisabled) { try { app.workspace.detachLeavesOfType(VIEW); } catch { /* Nothing open. */ } }
  for (const doc of hub.docs || []) {
    try { doc?.getElementById?.(STYLE_ID)?.remove(); } catch { /* Detached doc. */ }
    const state = uiState(doc);
    state.changesStyleRefs = 0;
  }
  try { globalThis.document?.getElementById(STYLE_ID)?.remove(); } catch { /* No page. */ }
  delete app[HUB];
}
// No plugin registered the view (a caller from before registerChangesView): the first loaded plugin of the suite that
// bundles this module carries the registration.
function ensureView(app) {
  if (app?.[HUB]?.active || app?.viewRegistry?.getViewCreatorByType?.(VIEW)) return;
  const host = HOSTS.map(id => app?.plugins?.plugins?.[id]).find(plugin => plugin && plugin._loaded !== false);
  if (!host || !registerChangesView(host)) throw new Error(t("Enable Orbit Identity to see the changes of a note."));
}
// The view's records in the suite's diagnostics (counts, timings and error names only), under the registering plugin.
function report(app, level, event, fields = {}) {
  try { app?.orbitDiagnostics?.push?.({ plugin: app?.[HUB]?.active?.plugin?.manifest?.id || "orbit", level, event, ...fields }); } catch { /* Diagnostics are optional. */ }
}
function identityApi(app) { const api = app?.plugins?.plugins?.["orbit-identity"]?.api; return api?.version === 1 ? api : null; }
function actorOf(app) { try { const login = identityApi(app)?.getActor?.(); return typeof login === "string" && LOGIN.test(login) ? login : ""; } catch { return ""; } }
// Where a stored path lives now: the path itself while the note exists or when Identity knows no move.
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
  // The tab is looked up before registering: a registration rebuilds the type's tabs, which leaves them out of the list
  // for a moment (a placeholder tab after a plugin reload would otherwise get a twin).
  const existing = find();
  ensureView(app);
  const leaf = existing || find() || workspace.getLeaf("tab");
  await leaf.setViewState({ type: VIEW, active: true, state: { path: where, since, ...(validChange(options?.change) ? { change: options.change } : {}) } });
  try { await workspace.revealLeaf?.(leaf); } catch { /* Revealing is cosmetic. */ }
  markSeen(app, actor, where);
  try { options?.onSeen?.(); } catch { /* The caller's own refresh. */ }
  return leaf;
}

// ----- The view -----
let kitModule = null;
// The kit draws with Obsidian's setIcon and Scope, so it loads with the view, not with this module (offline tests and
// bundles load this module without drawing anything).
const ui = () => (kitModule ||= require("./ui-kit"));
const separator = () => (language() === "en" ? ", " : "、");
function ensureStyle(app, doc) {
  if (!doc) return;
  const hub = app?.[HUB];
  if (hub?.docs) hub.docs.add(doc);
  const state = uiState(doc);
  state.changesStyleRefs = (state.changesStyleRefs || 0) + 1;
  let style = doc.getElementById(STYLE_ID);
  if (style?.textContent === STYLE) return;
  if (!style) { style = doc.createElement("style"); style.id = STYLE_ID; (doc.head || doc.documentElement)?.appendChild(style); }
  style.textContent = STYLE;
}
function releaseStyle(app, doc) {
  if (!doc) return;
  const state = uiState(doc);
  state.changesStyleRefs = Math.max(0, (state.changesStyleRefs || 0) - 1);
  if (state.changesStyleRefs === 0 && !app?.[HUB]?.active) {
    try { doc.getElementById(STYLE_ID)?.remove(); } catch { /* Ignore detached doc. */ }
  }
}
function person(app, parent, login, options = {}) {
  if (login) { try { const node = identityApi(app)?.renderPerson?.(parent, login, options); if (node) return node; } catch { /* Drawn below. */ } }
  const node = parent.ownerDocument.createElement(options.onClick ? "button" : "span");
  node.className = "orbit-person orbit-changes-unknown"; node.textContent = login ? login.slice(0, 2).toUpperCase() : "?";
  if (login) node.style.setProperty("--orbit-person-hue", String(personColor(login)));
  if (options.onClick) { node.type = "button"; node.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); options.onClick(login); }); }
  parent.appendChild(node);
  return node;
}
const membersOf = app => { try { return identityApi(app)?.getMembers?.() || []; } catch { return []; } };
const nameOf = (members, login) => (login ? members.find(member => member?.id === login)?.label || login : t("Unknown"));
// The avatar filter skips empty logins, so a change without a known editor takes part under this stand-in.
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
// One line with its word marks (ranges of changed characters) as <ins> or <del>; a line changed as a whole keeps only
// its tint.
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
// A note's front matter as an object: {} without one, null when it does not parse (the view then shows its lines).
function matterOf(lines, end, parse) {
  if (end < 0) return {};
  try { const value = parse(lines.slice(1, end).join("\n")); return value === null || value === undefined ? {} : typeof value === "object" && !Array.isArray(value) ? value : null; } catch { return null; }
}
const displayOf = app => { try { const value = app.loadLocalStorage?.(DISPLAY_KEY); return { props: value?.props === true, split: value?.split === true }; } catch { return { props: false, split: false }; } };
// An edge of the rail's graph from an older node (below) to a newer one: straight within a lane; a fork leaves its lane
// just above the older node, a join enters the newer node's lane just below it.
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
// The view extends Obsidian's ItemView, which only Obsidian has: the class is made when the first view opens.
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
      this.doc = doc;
      root.replaceChildren(); root.classList.add("orbit-changes-view");
      ensureStyle(this.app, doc);
      this.bar = kit.toolbar(kit.el(root, "div", "orbit-changes-head"));
      this.heading = kit.el(this.bar.start, "div", "orbit-ui-toolbar-title orbit-changes-title");
      // The editors' filter is the kit's avatar filter (avatarFilter); renderPeople() gives it the editors. A change
      // without a known editor (login "") has an avatar of its own under a stand-in login.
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
      // A narrow row folds the layout switch first, then 正文/含属性, then the range; 在笔记中高亮 always shows.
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
      // The note moved: the view follows it at once; Git reads it under its new name once the move is committed.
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
      try { this.stopHead?.(); } catch { /* Stopped. */ }
      this.stopHead = null;
      this.observer?.disconnect(); this.resizer?.disconnect(); this.more?.disconnect(); this.more = null;
      try { this.git?.dispose(); } catch { /* Already closed. */ }
      this.git = null; this.model = null; this.contentEl.replaceChildren();
      releaseStyle(this.app, this.doc);
      this.doc = null;
    }
    // The layout switch shows only from WIDE px: below that the diff has one column whatever the setting.
    onResize() {
      if (this.closed || !this.layoutControl) return;
      const width = this.contentEl.clientWidth;
      if (!width || width >= WIDE === this.wide) return;
      this.wide = width >= WIDE; this.layoutControl.el.hidden = !this.wide; this.bar.fit();
      if (this.model && this.display.split) this.renderDiff();
    }
    get split() { return this.display.split && this.wide === true; }
    // Not named `icon`: Obsidian's View keeps its tab icon in a property of that name.
    glyph(name) {
      const holder = this.contentEl.ownerDocument.createElement("span");
      try { setIcon(holder, name); } catch { /* Decoration only. */ }
      const glyph = holder.querySelector("svg") || holder;
      glyph.setAttribute("aria-hidden", "true");
      return glyph;
    }
    // The view's Git reader and the watch of HEAD: they exist while the view is open.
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
    // HEAD moved (a pull, a commit): the history is read again only when the move touched this note.
    async headMoved() {
      if (this.closed || !this.git || !SHA.test(this.head)) return;
      try {
        const head = await this.git.head();
        if (!head || head === this.head || this.closed) return;
        const names = new Set([this.path, ...(this.all || []).map(change => change.path)]);
        if ((await this.git.diff(this.head, head)).some(entry => names.has(entry.path) || names.has(entry.oldPath))) await this.read({ keep: true });
        else this.head = head;
      } catch { /* The next move tries again. */ }
    }
    // Reads the note's history. `fresh`: another note, so the filter and the selection start over; `keep`: the same note
    // read again after HEAD moved, which redraws only when its history differs and keeps the selection.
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
      // A change from a caller (Identity's history groups commits its own way) is found by its newest commit, else shown
      // as it came.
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
    // The tab, Obsidian's view header and the toolbar name the note; Obsidian sets the header's title only when a view opens.
    retitle() { this.leaf.updateHeader?.(); this.titleEl?.setText?.(this.getDisplayText()); this.renderTitle(); }
    // The changes of the range, newest first; the aggregate "since you last looked" heads the rail in every range while
    // others' changes are unseen.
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
      try { this.app.saveLocalStorage?.(DISPLAY_KEY, this.display); } catch { /* A device preference only. */ }
      if (this.model) this.renderDiff();
    }
    // The editors as avatars: a click shows only that member's changes (several may be chosen), the others' nodes dim
    // and their hunks leave the diff. Six avatars at most; the rest are choices in a popover.
    renderPeople() {
      const editors = [...new Set((this.all || []).map(change => change.editor || ""))];
      for (const login of [...this.filter]) if (!editors.includes(login)) this.filter.delete(login);
      // The kit draws the avatars (six at most, the rest behind +n), Clear and the dimming; the view keeps the choice.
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

    // ----- The rail: the history as a Git graph, 30 nodes at a time -----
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
    // One node's row: avatar, name, time and size, and on a second line what the change did. index -1: the aggregate.
    renderNode(index) {
      const kit = ui(), members = membersOf(this.app), since = index < 0, change = since ? this.sinceChange : this.changes[index];
      const key = since ? "since" : keyOf(change), editor = since ? "" : change.editor || "", facts = this.facts.get(keyOf(change));
      const row = kit.row(this.nodesEl, { selected: this.selected.includes(key), onOpen: event => this.pick(key, Boolean(event?.shiftKey)) });
      row.classList.add("orbit-changes-node-row"); row.removeAttribute("aria-current");
      // data-change: the change's newest commit ("since" for the aggregate), a stable handle for scripts and guides.
      Object.assign(row.dataset, { key, change: since ? "since" : change.head, editor, lane: String(since ? 0 : this.layout.lane[index]) });
      row.setAttribute("role", "option"); row.setAttribute("aria-selected", String(this.selected.includes(key)));
      row.tabIndex = key === (this.anchor || this.selected[0]) ? 0 : -1;
      const lead = kit.cell(row, "mod-icon");
      if (since) {
        kit.el(lead, "span", "orbit-changes-since-icon").appendChild(this.glyph("history"));
        kit.cell(row, "mod-title", t("Since you last looked"));
        kit.cell(row, "mod-meta");
        stats(kit.cell(row, "mod-num"), facts);
        // The count goes to the second line, beside who made the changes, so the title keeps its room.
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
    // The graph behind the drawn rows: lanes and their forks and joins, then a node per change in its editor's colour
    // (filled while not seen yet) and the aggregate's diamond on top.
    drawGraph() {
      const { lane, edges } = this.layout, offset = this.offset, graph = this.graph, width = Number(graph.getAttribute("width")), height = (this.drawn + offset) * ROW;
      const x = index => PAD + (index < 0 ? 0 : lane[index]) * LANE, y = index => (index < 0 ? 0 : index + offset) * ROW + ROW / 2;
      const tint = (node, login) => { if (login) node.style.setProperty("--orbit-person-hue", String(personColor(login))); else node.classList.add("is-unknown"); return node; };
      graph.replaceChildren(); graph.setAttribute("height", String(height)); graph.setAttribute("viewBox", `0 0 ${width} ${height}`);
      for (const edge of edges) {
        if (edge.to >= this.drawn || (edge.to < 0 && !offset)) continue;
        // An older end that is not drawn yet runs off the bottom; the next page draws it.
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
    // Sizes and one-line summaries of the drawn changes, one Git read per page; only these facts stay, not the texts.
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
    // A click selects one node; with Shift the nodes from the last clicked one (the anchor) to this one.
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
    // ↑ and ↓ move the selection and with Shift extend it; Home and End go to the ends.
    railKey(event) {
      const rows = [...this.rail.querySelectorAll(".orbit-changes-node-row")], at = rows.indexOf(event.target.closest?.(".orbit-changes-node-row"));
      if (at < 0 || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = rows[event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))];
      next.focus();
      this.pick(next.dataset.key, event.shiftKey);
    }

    // ----- The diff of the selection -----
    // The selection as one net change with the changes that made it: the aggregate runs from the oldest unseen change's
    // base to HEAD (the note as it is now), a range from its oldest change's base to its newest change's head.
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
        // The texts of recent selections stay, so going back to one costs no Git read; a long note's texts are large, so
        // at most 64 versions are kept.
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
        // Who made which hunk: with one editor everything is theirs; with several the changes are replayed cooperatively.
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
    // The caption, the property chips (unless 含属性 is on), then blocks of changes and folds of unchanged lines; blocks
    // after the first screen are placeholders until they come near the viewport.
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
    // Who, when and how much: one line above the diff.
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
    // 属性: one row of chips for the front matter, `updated 11-08 → 11-10`, `Author + alphainfix`.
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
    // A block: its context line (the headings above its first change, and who made it when several did), then its rows.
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
    // One row of the single column (a context row is two halves in the side-by-side layout): one gutter with the line's
    // number in the note now (none for a removed line), the + or − in the margin and the text.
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
    // A run of unchanged lines: one slim row; each click shows 20 more beside the changes around it (above the next change
    // before the first one, below the last change after it, half and half between two).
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
    // 在笔记中高亮: the note opens (or its tab comes to the front) and the selection's passages flash.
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

// The view's own layout: the rail with its graph, and the diff. Controls, rows, chips, avatars and popovers are the UI
// kit's, in Identity's stylesheet, which is loaded whenever a plugin that bundles this module runs (each needs Identity).
const STYLE = `.orbit-changes-view.view-content { --orbit-changes-rail: 264px; display: flex; flex-direction: column; padding: 0; overflow: hidden; container-type: inline-size; }
.orbit-changes-head { flex: none; padding: 6px 12px; border-bottom: var(--orbit-ui-hairline, 1px solid var(--background-modifier-border)); }
/* The title keeps its width (up to 40% of the view, then an ellipsis), so a narrow row folds controls into More before it
   cuts the note's name. */
.orbit-ui-toolbar-title.orbit-changes-title { flex: none; max-width: 40cqi; }
/* The editors' filter is the kit's avatar filter; in the toolbar it keeps a little room before the range. */
.orbit-changes-people { margin-inline-end: 6px; }
.orbit-changes-body { flex: 1 1 auto; display: grid; grid-template-columns: var(--orbit-changes-rail) minmax(0, 1fr); min-height: 0; }
.orbit-changes-rail { min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 6px 6px 24px; border-inline-end: var(--orbit-ui-hairline, 1px solid var(--background-modifier-border)); }
.orbit-changes-rail > .orbit-ui-empty { padding-top: 32px; }
.orbit-changes-nodes { position: relative; padding-inline-start: var(--orbit-changes-graph, 22px); }
.orbit-changes-graph { position: absolute; top: 0; inset-inline-start: 0; overflow: hidden; pointer-events: none; }
.orbit-changes-nodes > .orbit-ui-row { grid-template-rows: 18px 16px; row-gap: 3px; align-content: center; height: ${ROW}px; column-gap: 6px; padding-inline: 6px 8px; user-select: none; }
.orbit-changes-nodes > .orbit-ui-row > .mod-icon { grid-row: 1; }
.orbit-changes-nodes > .orbit-ui-row .orbit-person { width: 20px; height: 20px; min-width: 20px; font-size: 8px; }
.orbit-changes-nodes > .orbit-ui-row .orbit-person.orbit-person-cjk { font-size: 9.5px; }
.orbit-changes-nodes > .orbit-ui-row > .mod-title { font-weight: 500; }
.orbit-changes-nodes > .orbit-ui-row.is-unseen > .mod-title { font-weight: 600; }
.orbit-changes-nodes > .orbit-ui-row > .mod-meta { font-variant-numeric: tabular-nums; }
.orbit-changes-nodes > .orbit-ui-row > .mod-detail { grid-column: 2 / -1; display: flex; align-items: center; gap: 6px; margin: 0; padding: 0; line-height: 16px; }
.orbit-changes-nodes > .orbit-ui-row > .mod-detail:empty { display: block; }
.orbit-changes-nodes > .orbit-ui-row > .mod-detail .orbit-ui-avatars > .orbit-person { width: 16px; height: 16px; min-width: 16px; font-size: 7px; box-shadow: 0 0 0 1.5px var(--background-primary); }
.orbit-changes-detail-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.orbit-changes-nodes > .orbit-ui-row.is-dimmed > .orbit-ui-cell { opacity: .45; }
.orbit-changes-since-icon { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 50%; background: var(--orbit-ui-accent-soft, hsla(var(--interactive-accent-hsl), .12)); color: var(--text-accent); }
.orbit-changes-since-icon svg { width: 12px; height: 12px; }
.orbit-changes-stats { display: inline-flex; gap: 4px; font: 500 11.5px / 1 var(--font-interface); font-variant-numeric: tabular-nums; }
.orbit-changes-stats > .is-added { color: rgb(var(--color-green-rgb)); }
.orbit-changes-stats > .is-removed { color: rgb(var(--color-red-rgb)); }
.orbit-changes-stats:empty { display: none; }
.orbit-changes-edge { fill: none; stroke: var(--background-modifier-border-hover); stroke-width: 2; stroke-linecap: round; }
.orbit-changes-edge.is-branch { stroke: hsl(var(--orbit-person-hue, 215) 52% 58%); }
.theme-dark .orbit-changes-edge.is-branch { stroke: hsl(var(--orbit-person-hue, 215) 45% 55%); }
.orbit-changes-node { --orbit-changes-ink: hsl(var(--orbit-person-hue, 215) 58% 46%); transition: opacity var(--orbit-ui-fast, 120ms) ease; }
.theme-dark .orbit-changes-node { --orbit-changes-ink: hsl(var(--orbit-person-hue, 215) 62% 66%); }
.orbit-changes-node.is-unknown { --orbit-changes-ink: var(--text-faint); }
.orbit-changes-node.is-since { --orbit-changes-ink: var(--interactive-accent); }
.orbit-changes-mark { fill: var(--orbit-changes-ink); stroke: var(--background-primary); stroke-width: 2; }
.orbit-changes-node.is-seen .orbit-changes-mark { fill: var(--background-primary); stroke: var(--orbit-changes-ink); stroke-width: 2; }
.orbit-changes-halo { fill: none; stroke: var(--interactive-accent); stroke-width: 1.5; opacity: 0; }
.orbit-changes-node.is-selected .orbit-changes-halo { opacity: 1; }
.orbit-changes-node.is-dimmed { opacity: .3; }
.orbit-changes-diff { min-width: 0; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 4px 0 48px; color: var(--text-normal); font-family: var(--font-text); font-size: 13px; transition: opacity var(--orbit-ui-fast, 120ms) ease; }
.orbit-changes-diff.is-busy { opacity: .6; }
.orbit-changes-loading { display: flex; align-items: center; gap: 8px; padding: 16px 18px; color: var(--text-muted); font: 13px / 1.4 var(--font-interface); }
.orbit-changes-error { margin: 12px 16px; }
.orbit-changes-caption { min-height: 32px; padding: 4px 16px 4px 18px; font-family: var(--font-interface); }
.orbit-changes-caption-who { display: inline-flex; align-items: center; gap: 6px; }
.orbit-changes-caption-who .orbit-person { width: 18px; height: 18px; min-width: 18px; font-size: 7.5px; }
.orbit-changes-caption-title { color: var(--text-normal); font-weight: 500; }
.orbit-changes-props { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 4px 16px 10px 18px; border-bottom: var(--orbit-ui-hairline, 1px solid var(--background-modifier-border)); }
.orbit-changes-props-label { margin-inline-end: 4px; color: var(--text-muted); font: 500 12px / 20px var(--font-interface); }
.orbit-ui-chip.orbit-changes-prop { gap: 6px; max-width: 100%; font-weight: 500; }
.orbit-changes-prop-key { color: var(--text-muted); }
.orbit-changes-prop-value { min-width: 0; overflow: hidden; color: var(--text-normal); text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.orbit-changes-block { margin-top: 6px; }
.orbit-changes-block.is-pending { background: repeating-linear-gradient(transparent 0 ${LINE}px, var(--orbit-ui-well, var(--background-secondary)) ${LINE}px ${LINE + 1}px); }
.orbit-changes-context { display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 16px 0 22px; color: var(--text-muted); font: 500 12px / 1 var(--font-interface); }
.orbit-changes-context > svg { flex: none; width: 13px; height: 13px; color: var(--text-faint); }
.orbit-changes-trail { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.orbit-changes-context > .orbit-ui-avatars { margin-inline-start: auto; }
.orbit-changes-context > .orbit-ui-avatars > .orbit-person { width: 18px; height: 18px; min-width: 18px; font-size: 7.5px; }
.orbit-changes-line, .orbit-changes-half { display: grid; grid-template-columns: 18px 40px minmax(0, 1fr); align-items: start; min-width: 0; line-height: ${LINE}px; }
.orbit-changes-sign, .orbit-changes-num { color: var(--text-faint); font: 500 11.5px / ${LINE}px var(--font-interface); font-variant-numeric: tabular-nums; user-select: none; }
.orbit-changes-sign { padding-inline-start: 4px; text-align: center; }
.orbit-changes-num { padding-inline-end: 10px; text-align: end; }
.orbit-changes-text { min-width: 0; padding-inline-end: 16px; white-space: pre-wrap; overflow-wrap: anywhere; }
.orbit-changes-text :is(ins, del) { padding: 1px 0; border-radius: 3px; color: inherit; text-decoration: none; }
.orbit-changes-line.is-added, .orbit-changes-half.is-added { background: rgba(var(--color-green-rgb), .09); box-shadow: inset 3px 0 0 rgb(var(--color-green-rgb)); }
.orbit-changes-line.is-removed, .orbit-changes-half.is-removed { background: rgba(var(--color-red-rgb), .08); box-shadow: inset 3px 0 0 rgb(var(--color-red-rgb)); }
:is(.orbit-changes-line, .orbit-changes-half).is-added > .orbit-changes-sign { color: rgb(var(--color-green-rgb)); }
:is(.orbit-changes-line, .orbit-changes-half).is-removed > .orbit-changes-sign { color: rgb(var(--color-red-rgb)); }
.orbit-changes-text ins { background: rgba(var(--color-green-rgb), .28); }
.orbit-changes-text del { background: rgba(var(--color-red-rgb), .24); }
.theme-dark .orbit-changes-text ins { background: rgba(var(--color-green-rgb), .32); }
.theme-dark .orbit-changes-text del { background: rgba(var(--color-red-rgb), .3); }
.orbit-changes-pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.orbit-changes-half + .orbit-changes-half { border-inline-start: var(--orbit-ui-hairline, 1px solid var(--background-modifier-border)); }
.orbit-changes-half.is-empty { background: var(--orbit-ui-well, var(--background-secondary)); }
body button.orbit-changes-fold {
  display: flex; align-items: center; justify-content: flex-start; gap: 8px; width: 100%; height: 26px; margin: 6px 0; padding: 0 16px 0 22px;
  border: 0; border-radius: 0; background: var(--orbit-ui-well, var(--background-secondary)); box-shadow: none;
  color: var(--text-muted); font: 500 12px / 1 var(--font-interface); cursor: pointer; transition: background-color var(--orbit-ui-fast, 120ms) ease, color var(--orbit-ui-fast, 120ms) ease;
}
body button.orbit-changes-fold:hover { background: var(--orbit-ui-hover, var(--background-modifier-hover)); color: var(--text-normal); }
body button.orbit-changes-fold:focus-visible { outline: 2px solid var(--orbit-ui-focus-color, var(--interactive-accent)); outline-offset: -2px; }
body button.orbit-changes-fold > svg { flex: none; width: 14px; height: 14px; }
.orbit-changes-diff > .orbit-ui-empty { padding-top: 40px; }
@container (max-width: 760px) { .orbit-changes-body { --orbit-changes-rail: 232px; } }
@container (max-width: 560px) {
  .orbit-changes-body { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(132px, 38%) minmax(0, 1fr); }
  .orbit-changes-rail { border-inline-end: 0; border-bottom: var(--orbit-ui-hairline, 1px solid var(--background-modifier-border)); }
}
@media (prefers-reduced-motion: reduce) { .orbit-changes-node, .orbit-changes-diff, body button.orbit-changes-fold { transition: none; } }`;

module.exports = {
  revealChange, openChanges, registerChangesView, listChanges, movedPaths, readChange, changeSizes, lastSeen, markSeen, headMarks, lineMap, sizes, validChange,
  laneLayout, rangeKeys, netChange, changeSummary, propertyChanges, headingsOf, trailAt, lineOwners, hunkOwners, diffModel, VIEW_TYPE: VIEW,
};
