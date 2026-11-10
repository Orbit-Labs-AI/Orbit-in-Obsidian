"use strict";
// Document changes (Orbit Collab 0.0.6): what other members changed in a note, the net diff of a change, and the
// temporary highlight of changed passages. The contract between Orbit Notify (edit rows), Orbit Comments (the changes
// button beside the comment chip, and the diff view) and Orbit Identity.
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
// openChanges(app, path, options?) → Promise<void>
//   Opens the diff view of a note: its changes by editor and time, newest first, and the net diff of the selected one.
//   `options.change` selects a change first.
//
// Further helpers: listChanges(app, path) reads a note's changes from Git (read-only), lastSeen/markSeen keep when the
// member last looked at a note's changes (device-local, per account), and readChange(app, change) reads both versions.
// Git is only read: rev-parse, log, diff and cat-file.
const { normalize } = require("./excerpt");
const { lineDiff, diffKeys } = require("./diff");
const { GitHistory, gitBinary } = require("./git-history");
const { parseTrailers } = require("./editing");
const { revealInNote, flashChanges, flashSections, CHANGE_MS } = require("./reveal");
const { t, language } = require("./i18n");

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
// The diff view groups one editor's consecutive commits to the note less than VIEW_GAP apart into one change, so a
// morning's editing reads as one entry even when it spanned several sessions.
const VIEW_GAP = 30 * 60000, LIMIT = 100, SHOWN = 40, CONTEXT = 3, SEEN_KEY = "orbit-changes-seen", SEEN_MAX = 1000;
const STYLE_ID = "orbit-changes-style";

function validChange(change) {
  return Boolean(change) && typeof change === "object" && typeof change.path === "string" && change.path.length > 0
    && (change.base === "" || SHA.test(change.base || "")) && SHA.test(change.head || "");
}
async function withGit(app, work, given = null) {
  if (given) return work(given);
  const root = app?.vault?.adapter?.getBasePath?.();
  if (typeof root !== "string" || !root) throw new Error(t("Changes need a desktop vault that is a Git repository."));
  const git = new GitHistory({ root, gitPath: await gitBinary(app) });
  try { return await work(git); } finally { try { git.dispose(); } catch { /* Already closed. */ } }
}
const blobText = (blobs, spec) => { const blob = spec ? blobs.get(spec) : null; return typeof blob?.text === "string" ? normalize(blob.text) : null; };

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
// A note's changes, newest first: [{ path, oldPath, base, head, editor, at, firstAt, commits }]. path is the note's name
// at head, oldPath its name at base ("" when the change created it). Commits by authors without a GitHub noreply address
// count with editor "".
async function listChanges(app, path, { limit = LIMIT } = {}) {
  return withGit(app, async git => {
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
  });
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
// The sizes of many changes in one Git read: Map(change → { added, removed }); a change whose versions cannot be read
// (a rename not recorded in the change, a large file) is left out.
async function changeSizes(app, changes) {
  const valid = changes.filter(validChange), result = new Map();
  if (!valid.length) return result;
  return withGit(app, async git => {
    const specs = valid.flatMap(change => [change.base && change.oldPath ? `${change.base}:${change.oldPath}` : "", `${change.head}:${change.path}`]).filter(Boolean);
    const blobs = await git.blobs(specs);
    for (const change of valid) {
      const before = change.base && change.oldPath ? blobText(blobs, `${change.base}:${change.oldPath}`) : "", after = blobText(blobs, `${change.head}:${change.path}`);
      if (before !== null && after !== null) result.set(change, sizes(lineDiff(before, after)));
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
// What head added or changed, in head's lines: { lines: [line], marks: [{ line, from, to }] } (words of lines that were
// replaced one for one, whole lines otherwise), and where a pure deletion happened (`gaps`).
function headMarks(diff) {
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
  return { lines: [...lines], marks, gaps: gaps.filter(line => line > skip) };
}
// Head's lines in the current text (a second diff when the note changed since head): line → current line, for the
// lines that are still the same.
function lineMap(head, current) {
  const map = new Map();
  if (head.length === current.length && head.every((line, index) => line === current[index])) { head.forEach((_, index) => map.set(index, index)); return map; }
  const key = line => line.replace(/\s+$/, "");
  let a = 0, b = 0;
  for (const h of [...diffKeys(head.map(key), current.map(key)), { a0: head.length, a1: head.length, b0: current.length, b1: current.length }]) {
    while (a < h.a0 && b < h.b0) map.set(a++, b++);
    a = h.a1; b = h.b1;
  }
  return map;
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

// ----- The diff view -----
function el(parent, tag, className = "", text) {
  const node = parent.ownerDocument.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  parent.appendChild(node); return node;
}
function ensureStyle(doc) {
  if (!doc || doc.getElementById?.(STYLE_ID)) return;
  const style = doc.createElement("style"); style.id = STYLE_ID;
  style.textContent = `.modal.orbit-ui-modal.orbit-changes-modal { --orbit-ui-modal-width: 960px; }
.orbit-changes { display: grid; grid-template-columns: minmax(180px, 240px) minmax(0, 1fr); gap: 12px; min-height: min(60vh, 520px); }
.orbit-changes-list { display: flex; flex-direction: column; gap: 2px; max-height: min(66vh, 620px); overflow-y: auto; padding-inline-end: 4px; }
.orbit-changes-item { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 2px 8px; width: 100%; height: auto; padding: 6px 8px; border: 1px solid transparent; border-radius: var(--radius-m, 8px); background: none; box-shadow: none; color: var(--text-normal); text-align: start; cursor: pointer; }
.orbit-changes-item:hover { background: var(--background-modifier-hover); }
.orbit-changes-item.is-selected { border-color: hsla(var(--interactive-accent-hsl), .45); background: hsla(var(--interactive-accent-hsl), .1); }
.orbit-changes-item:focus-visible { outline: none; box-shadow: var(--orbit-ui-focus, 0 0 0 2px var(--interactive-accent)); }
.orbit-changes-who { display: inline-flex; grid-row: span 2; }
.orbit-changes-who .orbit-person { width: 22px; height: 22px; min-width: 22px; font-size: 9px; }
.orbit-changes-since-icon { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 50%; background: hsla(var(--interactive-accent-hsl), .16); color: var(--text-accent); }
.orbit-changes-since-icon svg { width: 13px; height: 13px; }
.orbit-changes-name { overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.orbit-changes-meta { display: flex; gap: 6px; color: var(--text-muted); font-size: 11.5px; white-space: nowrap; }
.orbit-changes-size { font-variant-numeric: tabular-nums; }
.orbit-changes-size .is-added { color: var(--color-green); }
.orbit-changes-size .is-removed { color: var(--color-red); }
.orbit-changes-unseen { width: 7px; height: 7px; border-radius: 50%; background: var(--interactive-accent); align-self: center; }
.orbit-changes-main { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.orbit-changes-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.orbit-changes-head-title { flex: 1 1 auto; min-width: 0; font-weight: 600; }
.orbit-changes-diff { max-height: min(60vh, 560px); overflow: auto; border: 1px solid var(--background-modifier-border); border-radius: var(--radius-m, 8px); background: var(--background-primary); font: 12.5px / 1.55 var(--font-monospace); }
.orbit-changes-line { display: grid; grid-template-columns: 3.2em 3.2em 1.4em minmax(0, 1fr); min-width: max-content; }
.orbit-changes-line > span { padding-inline: 4px; white-space: pre-wrap; }
.orbit-changes-line > .orbit-changes-number { color: var(--text-faint); text-align: end; user-select: none; }
.orbit-changes-line > .orbit-changes-sign { color: var(--text-faint); text-align: center; user-select: none; }
.orbit-changes-line.is-added { background: rgba(var(--color-green-rgb), .1); }
.orbit-changes-line.is-added > .orbit-changes-sign { color: var(--color-green); }
.orbit-changes-line.is-removed { background: rgba(var(--color-red-rgb), .09); }
.orbit-changes-line.is-removed > .orbit-changes-text { color: var(--text-muted); text-decoration: line-through; text-decoration-color: rgba(var(--color-red-rgb), .6); }
.orbit-changes-line.is-removed > .orbit-changes-sign { color: var(--color-red); }
.orbit-changes-text ins { border-radius: 3px; background: rgba(var(--color-green-rgb), .3); color: inherit; text-decoration: none; }
.orbit-changes-text del { border-radius: 3px; background: rgba(var(--color-red-rgb), .26); color: inherit; }
.orbit-changes-fold { display: block; width: 100%; height: auto; padding: 2px 8px; border: 0; border-block: 1px dashed var(--background-modifier-border); border-radius: 0; background: var(--background-secondary); box-shadow: none; color: var(--text-muted); font: 11.5px / 1.6 var(--font-interface); text-align: start; cursor: pointer; }
.orbit-changes-fold:hover { color: var(--text-normal); }
.orbit-changes-note { color: var(--text-muted); font-size: 12.5px; }
@media (max-width: 720px) {
  .orbit-changes { grid-template-columns: minmax(0, 1fr); }
  .orbit-changes-list { flex-direction: row; max-height: none; overflow-x: auto; }
  .orbit-changes-item { width: auto; min-width: 180px; }
}`;
  (doc.head || doc.documentElement)?.appendChild(style);
}
const label = (members, login) => members.find(member => member?.id === login)?.label || (login ? `@${login}` : t("Unknown"));
function when(at) {
  const time = Date.parse(at || "");
  if (!Number.isFinite(time)) return "";
  const seconds = Math.round((time - Date.now()) / 1000), size = Math.abs(seconds);
  if (size < 45) return t("Just now");
  const [unit, span] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600]].find(([, step]) => size >= step) || ["minute", 60];
  try { return new Intl.RelativeTimeFormat(language(), { numeric: "auto" }).format(Math.round(seconds / span), unit); } catch { return new Date(time).toLocaleString(); }
}
function sizeText(parent, size) {
  const box = el(parent, "span", "orbit-changes-size");
  if (!size) return box;
  el(box, "span", "is-added", `+${size.added}`); box.append(" "); el(box, "span", "is-removed", `−${size.removed}`);
  return box;
}
// One line with its word highlights (ranges of changed characters) as <ins> or <del>.
function lineText(parent, text, ranges, tag) {
  const span = el(parent, "span", "orbit-changes-text");
  let at = 0;
  for (const [from, to] of ranges || []) { if (from > at) span.append(text.slice(at, from)); el(span, tag, "", text.slice(from, to)); at = to; }
  if (at < text.length) span.append(text.slice(at));
  if (!text) span.append("​");
  return span;
}
// The net diff as rows: changed lines with CONTEXT unchanged lines around them; a longer unchanged run folds into a
// button that shows it. Line numbers are those of base (left) and head (right).
function renderDiff(container, diff) {
  container.replaceChildren();
  if (!diff.hunks.length) { el(container, "p", "orbit-changes-note", t("No difference: the text is as it was before this change.")).style.padding = "8px 10px"; return; }
  const row = (target, kind, oldNo, newNo, text, ranges) => {
    const line = el(target, "div", `orbit-changes-line is-${kind}`);
    el(line, "span", "orbit-changes-number", oldNo ? String(oldNo) : ""); el(line, "span", "orbit-changes-number", newNo ? String(newNo) : "");
    el(line, "span", "orbit-changes-sign", kind === "added" ? "+" : kind === "removed" ? "−" : "");
    lineText(line, text, ranges, kind === "added" ? "ins" : "del");
  };
  // Unchanged head lines from..to; `shift` turns a head line into its base line.
  const same = (target, from, to, shift) => { for (let j = from; j < to; j++) row(target, "context", j - shift + 1, j + 1, diff.b[j]); };
  const fold = (from, to, shift) => {
    if (to <= from) return;
    const button = el(container, "button", "orbit-changes-fold", t("{count} unchanged lines", { count: to - from })); button.type = "button";
    button.addEventListener("click", () => {
      const holder = container.ownerDocument.createElement("div"); holder.className = "orbit-changes-unfolded";
      same(holder, from, to, shift); button.replaceWith(holder);
    });
  };
  // An unchanged run between two hunks (or before the first, after the last): CONTEXT lines on each side that touches
  // a hunk, the rest folded.
  const run = (from, to, shift, before, after) => {
    const head = before ? Math.min(to, from + CONTEXT) : from, tail = after ? Math.max(head, to - CONTEXT) : to;
    same(container, from, head, shift); fold(head, tail, shift); same(container, tail, to, shift);
  };
  let b = 0, shift = 0;
  diff.hunks.forEach((h, index) => {
    run(b, h.b0, shift, index > 0, true);
    const removed = new Map((h.words || []).map(pair => [pair.a, pair])), added = new Map((h.words || []).map(pair => [pair.b, pair]));
    for (let i = h.a0; i < h.a1; i++) row(container, "removed", i + 1, 0, diff.a[i], removed.get(i)?.removed);
    for (let j = h.b0; j < h.b1; j++) row(container, "added", 0, j + 1, diff.b[j], added.get(j)?.added);
    shift += (h.b1 - h.b0) - (h.a1 - h.a0); b = h.b1;
  });
  run(b, diff.b.length, shift, true, false);
}

function identityApi(app) { const api = app?.plugins?.plugins?.["orbit-identity"]?.api; return api?.version === 1 ? api : null; }
function actorOf(app) { try { const login = identityApi(app)?.getActor?.(); return typeof login === "string" && LOGIN.test(login) ? login : ""; } catch { return ""; } }

async function openChanges(app, path, options = {}) {
  const { Modal, setIcon } = require("obsidian");
  if (typeof path !== "string" || !path) throw new Error(t("This change is unavailable."));
  const actor = actorOf(app), since = Number.isSafeInteger(options?.since) ? options.since : lastSeen(app, actor, path);
  class ChangesModal extends Modal {
    onOpen() {
      this.modalEl.classList.add("orbit-ui-modal", "orbit-changes-modal");
      ensureStyle(this.modalEl.ownerDocument);
      const name = path.split("/").at(-1).replace(/\.md$/i, "");
      this.titleEl?.setText?.(t("Changes to {name}", { name }));
      this.modalEl.setAttribute("aria-label", t("Changes to {name}", { name }));
      const root = el(this.contentEl, "div", "orbit-changes");
      this.list = el(root, "div", "orbit-changes-list"); this.list.setAttribute("role", "listbox"); this.list.setAttribute("aria-label", t("Changes"));
      this.main = el(root, "section", "orbit-changes-main");
      el(this.list, "p", "orbit-changes-note", t("Loading changes…"));
      this.cache = new Map();
      this.list.addEventListener("keydown", event => {
        if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
        const items = [...this.list.querySelectorAll(".orbit-changes-item")], at = items.indexOf(this.list.ownerDocument.activeElement);
        const next = items[Math.max(0, Math.min(items.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))];
        if (next) { event.preventDefault(); next.focus(); next.click(); }
      });
      void this.load();
    }
    onClose() { this.contentEl.replaceChildren(); this.closed = true; }
    async load() {
      let all;
      try { all = await listChanges(app, path); } catch (error) { this.fail(error); return; }
      if (this.closed) return;
      markSeen(app, actor, path); options.onSeen?.();
      const others = all.filter(change => change.editor !== actor).slice(0, SHOWN), unseen = others.filter(change => Date.parse(change.at) > since);
      const latest = all[0];
      this.entries = [];
      // Every change by others since the member last looked, as one net diff up to the note's newest commit.
      if (unseen.length && latest) {
        const oldest = unseen.at(-1);
        this.entries.push({ since: true, change: { path: latest.path, oldPath: oldest.oldPath, base: oldest.base, head: latest.head, editor: "", at: latest.at }, count: unseen.length });
      }
      for (const change of others) this.entries.push({ change, unseen: unseen.includes(change) });
      const wanted = options?.change;
      if (validChange(wanted) && !this.entries.some(entry => entry.change.head === wanted.head && entry.change.base === wanted.base)) {
        const known = others.find(change => change.head === wanted.head);
        this.entries.unshift({ change: { ...wanted, oldPath: known?.oldPath ?? wanted.path } });
      }
      this.renderList();
      // Sizes for the list, in one Git read; the selected change's own diff fills its size in any case.
      void changeSizes(app, this.entries.map(entry => entry.change)).then(found => {
        if (this.closed) return;
        for (const entry of this.entries) {
          const size = found.get(entry.change);
          if (!size || entry.size) continue;
          entry.size = size; const fresh = sizeText(entry.sizeEl.parentNode, size); entry.sizeEl.replaceWith(fresh); entry.sizeEl = fresh;
        }
      }, () => {});
      const pick = validChange(wanted) ? this.entries.find(entry => entry.change.head === wanted.head && (entry.change.base === wanted.base || !wanted.base)) : null;
      if (!this.entries.length) { this.main.replaceChildren(); el(this.main, "div", "orbit-ui-empty", t("No other member has changed this note yet.")); return; }
      void this.select(pick || this.entries[0]);
    }
    fail(error) {
      if (this.closed) return;
      this.list.replaceChildren(); this.main.replaceChildren();
      el(this.main, "div", "orbit-ui-banner", error?.message || t("Git could not read this note's history.")).dataset.tone = "error";
    }
    renderList() {
      const api = identityApi(app), members = (() => { try { return api?.getMembers?.() || []; } catch { return []; } })();
      this.list.replaceChildren(); this.items = new Map();
      for (const entry of this.entries) {
        const item = el(this.list, "button", "orbit-changes-item"); item.type = "button"; item.setAttribute("role", "option");
        const who = el(item, "span", "orbit-changes-who");
        if (entry.since) setIcon(el(who, "span", "orbit-changes-since-icon"), "history");
        else { try { api?.renderPerson?.(who, entry.change.editor, { members }); } catch { /* Avatars are optional. */ } }
        const title = el(item, "span", "orbit-changes-name", entry.since ? t("Since you last looked") : label(members, entry.change.editor));
        const meta = el(item, "span", "orbit-changes-meta");
        if (entry.since) el(meta, "span", "", t("{count} changes", { count: entry.count }));
        else el(meta, "time", "", when(entry.change.at)).dateTime = entry.change.at;
        entry.sizeEl = sizeText(meta, entry.size);
        if (entry.unseen) { const dot = el(meta, "span", "orbit-changes-unseen"); dot.setAttribute("aria-label", t("New")); }
        item.setAttribute("aria-label", `${title.textContent} · ${meta.textContent}`);
        item.addEventListener("click", () => { void this.select(entry); });
        this.items.set(entry, item);
      }
    }
    async diffOf(entry) {
      const key = `${entry.change.base}:${entry.change.head}:${entry.change.path}`;
      if (!this.cache.has(key)) this.cache.set(key, readChange(app, entry.change).then(texts => lineDiff(texts.before, texts.after ?? "")));
      return this.cache.get(key);
    }
    async select(entry) {
      this.selected = entry;
      for (const [other, item] of this.items) { item.classList.toggle("is-selected", other === entry); item.setAttribute("aria-selected", String(other === entry)); }
      const api = identityApi(app), members = (() => { try { return api?.getMembers?.() || []; } catch { return []; } })();
      this.main.replaceChildren();
      const head = el(this.main, "header", "orbit-changes-head");
      el(head, "span", "orbit-changes-head-title", entry.since ? t("Changes since you last looked") : t("{name} · {time}", { name: label(members, entry.change.editor), time: when(entry.change.at) }));
      const sizeHolder = el(head, "span", "");
      const reveal = el(head, "button", "orbit-ui-btn mod-primary mod-small"); reveal.type = "button";
      setIcon(el(reveal, "span", ""), "highlighter"); el(reveal, "span", "", t("Highlight in the note"));
      reveal.addEventListener("click", () => { this.close(); void revealChange(app, entry.change).then(ok => { if (!ok) options.onUnavailable?.(); }); });
      const body = el(this.main, "div", "orbit-changes-diff"); el(body, "p", "orbit-changes-note", t("Loading changes…")).style.padding = "8px 10px";
      let diff;
      try { diff = await this.diffOf(entry); } catch (error) { if (this.selected === entry) { body.replaceChildren(); el(body, "p", "orbit-changes-note", error?.message || t("Git could not read this note's history.")).style.padding = "8px 10px"; } return; }
      if (this.closed || this.selected !== entry) return;
      entry.size = sizes(diff); sizeText(sizeHolder, entry.size);
      const listed = entry.sizeEl; if (listed && !listed.childNodes.length) { const fresh = sizeText(listed.parentNode, entry.size); listed.replaceWith(fresh); entry.sizeEl = fresh; }
      renderDiff(body, diff);
      body.querySelector(".orbit-changes-line.is-added, .orbit-changes-line.is-removed")?.scrollIntoView?.({ block: "center" });
    }
  }
  // Opened after the current event (a click on the changes button) has finished, so nothing in that event reaches it.
  await new Promise(resolve => setTimeout(resolve, 0));
  new ChangesModal(app).open();
}

module.exports = { revealChange, openChanges, listChanges, movedPaths, readChange, changeSizes, lastSeen, markSeen, headMarks, lineMap, sizes, validChange };
