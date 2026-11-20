"use strict";
// Orbit Notify: the daily numbers of the statistics dashboard, collected on this device beside the change log
// (change-log.js), which records what changed but never text. Per local day and per source ("local": the person in
// Obsidian on this device; "outside": everything else, as the change log tells them apart) it counts the note changes,
// the pages created and deleted, the attachments added, the hour of each note change, the tasks created and completed and
// the review steps; per page the words added and removed; and the day's keywords, by the notes they were written in.
//
// A note's words: the body below the properties block, without hidden blocks (`%% … %%` and `<!-- … -->`, also across
// lines: core/stats.js hiddenLines runs over the lines in order), counted line by line on the visible text as lineDelta
// counts it. A drawing (a note named `*.excalidraw.md`, or whose properties hold `excalidraw-plugin`) has no words at all:
// its saves count as note changes, without words, terms or a page row.
//
// Counting the words of a change. The change log's snapshot keeps each watched note's word count ([modification time,
// size, words]), so a note that changed while Obsidian was closed gives its net change at the next start and the vault's
// totals need no second reading. When the change log writes a batch (one source, one time), each note the batch added,
// edited or moved is read and compared with the version counted before, in the first of these ways that applies:
//   1. Text. For the notes open in an editor and the 64 notes changed or opened last, the collector keeps the body's lines
//      in memory, never on disk: at most 512 KiB per note and 16 MiB in all, measured as UTF-16, the open notes included
//      (over the total the notes not open go first; a note that does not fit is counted the second way). They are kept
//      from when a note opens or is first typed in (the file still holds the version counted last then: its size and
//      modification time are the ones the change log knows) and after each comparison. Each removed line pairs with the
//      added line that shares the longest start and end, and a pair counts by lineDelta: one changed word counts one word,
//      a line typed over several batches adds up, a word cut by a save counts once. A pair whose visible words are the same
//      (a word made bold or linked, a box ticked, a list renumbered, a link rewritten after a rename) counts nothing.
//   2. Fingerprint. Every other note is read once after the start (notes up to 1 MiB, one at a time in idle slices of
//      about 8 ms) into a fingerprint: the multiset of its lines as 32-bit FNV-1a hashes, with the words of each and two
//      keys of its visible words (links as their text; links without an alias as one placeholder, as visibleKey has it).
//      A removed and an added line with one key count the difference of their words; other lines count whole.
//   3. Net change. A note with neither counts the difference of its words against the snapshot's count, once (nothing
//      when that is unknown); its text is kept for the next comparison.
// A moved paragraph counts nothing; properties count nothing. A new note counts all its words; a deleted note removes its
// words; a rename moves the fingerprint and the text and counts only what its text changed.
//
// Files, in the change log's device folder: stats/<YYYY-MM>.json, one per local month, written whole through a temporary
// file: { version: 2, days: { "<YYYY-MM-DD>": record } } with the record
//   { day, estimated?: true, local: { changes, created, deleted, steps }, outside: { changes, created, deleted, steps },
//     pages: { "<path>": [localAdded, localRemoved, outsideAdded, outsideRemoved, flags] },
//     terms: [[term, pages, named, keys], …], hours: [24 note changes by local hour], files, tasks: { created, completed },
//     reviews: { requested, approved, changes } }
// steps: the tasks created or completed and the review steps of that source. flags: 1 created, 2 deleted, 4 changed by
// the local source, 8 changed by an outside source (a change may count no words, so the words alone cannot say). A page
// is listed when its words changed, or when it was created or deleted; a change of properties or formatting alone counts
// in `changes` only. stats/backfill.json notes the first run and the last entry counted: { version, at, from, wordsFrom,
// estimated, last: { id, at } }. A device removes its own months older than the 13 months before the newest month it
// holds, never by the clock alone: a clock more than a month past the newest month removes nothing in that session.
//
// Keywords count notes, not occurrences (the shape of core/stats.js dayTerms, which rankTerms reads): from the added text
// of both sources, a term counts once for a note and day, however often the text repeats it, and the terms of the note's
// name (its file name without `.md`) count for the note too. In `terms`, pages: on how many notes the term was written
// that day; named: 1 when such a note's name holds it; keys: the pathKey of each of those notes, joined by spaces, so that
// a note counts once a day and a period tells one note seen on several days from several notes. A term counts on at most
// PAGE_KEYS notes a day, which also keeps a mass import from outweighing the days of writing. A day keeps DAY_TERMS
// terms, by pages, then named, the newest first among equals; over that, the terms on one note that no note's name holds
// give way, the note that holds the most of them first (cutTerms), so neither one long or imported text nor a word's
// place in the alphabet decides what the day keeps. A note renamed keeps its keys of the rename's day under the new path.
// The dashboard (stats-data.js) shows a term only when a note's name holds it or the text of MIN_PAGES (3) different
// notes holds it within the day or period.
//
// Versions. 2: keywords count notes. A file of version 1, whose terms ([[term, n]]) counted how often a word was written,
// is read without its keywords and written as version 2 when it is written next; the marker, whose fields are the same,
// is written again as version 2 with the session's first write, so that a build of version 1 then leaves the files as
// they are. A file of a later version is left as it is: such a month is neither read nor written, and a later marker
// stops the counting for the session.
//
// History. At every start the change log's entries after the last one counted (a session of another build, up to the
// log's 120 days) get their counts, pages without words. Once, when the first reading of the notes has finished, the days
// before the log's first entry and before the first run, at most 365 days back, are estimated from file times: a note
// created that day (ctime) is a created page, a note last changed that day (mtime) a changed page, both without words
// (what was in the vault before counting began is nobody's writing of that day). Such days carry `estimated: true`; a
// day that has a record is never overwritten.
//
// A failed read or write becomes a diagnostics record, never a popup. Obsidian quits without unloading its plugins: on
// quit, and before the plugin unloads, the open batches are written, the words of what is left are counted
// synchronously (at most 1.5 s of reading) and the files are written.
const fs = require("node:fs");
const paths = require("node:path");
const { countWords, visibleText, visibleKey, hiddenLines, lineDelta, termCounts, nameTermsOf, pathKey, dayKey, addDays } = require("../../../../orbit-core/stats/stats");
const { archivedPath, protectedPath, safePath } = require("../../../../orbit-core/markdown/markdown");
const { yieldTurn } = require("../../../../orbit-core/runtime/schedule");
const { LOCAL } = require("./change-log");

// VERSION: the files this build writes; it reads version 1 as well (see the top). A day keeps DAY_TERMS keywords, and a
// term counts on at most PAGE_KEYS notes a day.
const VERSION = 2, KEEP_MONTHS = 13, BACKFILL_DAYS = 365, DAY_TERMS = 400, PAGE_KEYS = 12;
const readable = version => version === 1 || version === VERSION;
// Notes up to MAX_BYTES are read; keywords read at most TERM_CHARS of the text one note added in one batch.
const MAX_BYTES = 1048576, TERM_CHARS = 65536;
// Work runs in slices of SLICE_MS between idle moments; on quit, notes are read for DRAIN_MS at most. Files are written
// WRITE_MS after a change (with the counts the worker set, for the snapshot); listeners hear of changed days at most once
// per NOTIFY_MS. A batch of at most NOW_NOTES notes and NOW_BYTES is counted as soon as the change log writes it, words
// only (its keywords follow through the worker), so the snapshot that the log writes right after carries its counts:
// one snapshot write per batch, and a flush that blocks only briefly. A larger batch waits for the worker.
const SLICE_MS = 8, DRAIN_MS = 1500, WRITE_MS = 2000, NOTIFY_MS = 10000, NOW_NOTES = 32, NOW_BYTES = 524288;
// The text kept: the notes open in an editor and the RECENT_NOTES notes changed or opened last, at most TEXT_NOTE bytes
// (UTF-16) per note and TEXT_ALL in all. Pairing looks at no more than PAIR_LINES lines on each side.
const RECENT_NOTES = 64, TEXT_NOTE = 524288, TEXT_ALL = 16777216, PAIR_LINES = 256;
// The first reading measures a long note's distinct lines in parts of FILL_LINES, with idle moments between them.
const FILL_LINES = 500;
const CREATED = 1, DELETED = 2, BY_LOCAL = 4, BY_OUTSIDE = 8;
const MONTH_FILE = /^(\d{4}-(?:0[1-9]|1[0-2]))\.json$/, DAY_KEY = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/, ENTRY_ID = /^[0-9a-f]{40}$/;
// A note's key in a keyword entry: core/stats.js pathKey, a 32-bit hash in base 36.
const PAGE_KEY = /^[0-9a-z]{1,7}$/;
const SIDES = Object.freeze(["local", "outside"]), REVIEW_STEPS = Object.freeze(["requested", "approved", "changes"]);
// What the board shows under its grid (English; the interface's catalog translates each sentence): while the first
// reading of the notes runs, and while statistics of a later version stop the counting.
const READING = "Orbit is still reading your notes: the vault's word count and the days before the statistics began fill in when it is done.";
const LATER = "These statistics were written by a later version of Orbit Personal; this version leaves them as they are.";
const DRAWING = /\.excalidraw\.md$/i, DRAWING_PROPERTY = /^excalidraw-plugin[ \t]*:/m;
const isMarkdown = path => /\.md$/i.test(String(path || ""));
const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const count$ = value => (Number.isSafeInteger(value) && value > 0 ? value : 0);
const clock$ = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
// A month (YYYY-MM) moved by `count` months.
function shiftMonth(month, count) {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}
const utf8Length = text => (typeof Buffer !== "undefined" ? Buffer.byteLength(text, "utf8") : new TextEncoder().encode(text).length);
// Waits for an idle moment of the window (at most a second), or yields via MessageChannel (`PERF-01`).
function idle() {
  return new Promise(resolve => {
    const request = typeof window !== "undefined" ? window.requestIdleCallback : undefined;
    if (typeof request === "function") request.call(window, () => resolve(), { timeout: 1000 });
    else void yieldTurn().then(resolve);
  });
}

// ---- Lines ----------------------------------------------------------------------------------------------------------
function lineHash(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) { hash ^= text.charCodeAt(index); hash = Math.imul(hash, 0x01000193); }
  return hash >>> 0;
}
// The index of a note's first body line: after the properties block at the top ("---" … "---"), else 0.
function bodyStart(lines) {
  if (!/^﻿?---\s*$/.test(lines[0] || "")) return 0;
  for (let index = 1; index < lines.length; index++) if (/^---\s*$/.test(lines[index])) return index + 1;
  return 0;
}
// A note's body: { hash, line, key } of each trimmed, non-empty line below the properties, hidden blocks left out, in
// order. `key` is the line's key of visible words (see lineFacts) when the line has no mark that changes what it shows
// (no `[ < % ^ !`, no list marker), else -1; one pass over the line gives both hashes.
function bodyLines(text) {
  const value = String(text), lines = value.split(/\r\n|\n|\r/), body = lines.slice(bodyStart(lines)), out = [];
  for (const shown of value.includes("%%") || value.includes("<!--") ? hiddenLines(body) : body) {
    const line = shown.trim();
    if (!line) continue;
    let hash = 0x811c9dc5, key = 0x811c9dc5, plain = markLength(line) === 0;
    for (let index = 0; index < line.length; index++) {
      const code = line.charCodeAt(index);
      hash ^= code; hash = Math.imul(hash, 0x01000193);
      if (code === 91 || code === 60 || code === 37 || code === 94 || code === 33) plain = false;
      if (code <= 32 || code === 42 || code === 95 || code === 126 || code === 61 || code === 96 || code === 0xa0 || code === 0x3000 || code === 0xfeff || (code >= 0x2000 && code <= 0x200b)) continue;
      key ^= code; key = Math.imul(key, 0x01000193);
    }
    out.push({ hash: hash >>> 0, line, key: plain ? key >>> 0 : -1 });
  }
  return out;
}
// Whether a note's text says that it is a drawing: its properties hold `excalidraw-plugin`.
function drawingText(text) {
  const match = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(String(text).slice(0, 65536));
  return Boolean(match && DRAWING_PROPERTY.test(match[1]));
}
// A line's words as lineDelta counts them: on its visible text (countWords leaves a list marker out by itself).
const lineWords = line => countWords(visibleText(line));
// What fingerprints keep of a line: its words, and two keys of its visible words without list marker, task box, emphasis
// marks and white space: one with links as their text (a word linked or made bold keeps it), one with links without an
// alias as one placeholder (visibleKey: a link rewritten after a rename keeps it; the same key when the line has none).
const LIST_MARK = /^(?:>[ \t]?)*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]\n]\](?:[ \t]+|$))?/u;
// The length of a line's list marker and task box ("- [x] ", "2. ", "> * "), 0 without one.
function markLength(text) {
  const first = text.charCodeAt(0);
  if (first !== 45 && first !== 42 && first !== 43 && first !== 62 && !(first >= 48 && first <= 57)) return 0;
  const match = LIST_MARK.exec(text);
  return match ? match[0].length : 0;
}
// FNV-1a of a text from `start` without white space and emphasis marks (* _ ~ = `).
function keyHash(text, start = 0) {
  let hash = 0x811c9dc5;
  for (let index = start; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code <= 32 || code === 42 || code === 95 || code === 126 || code === 61 || code === 96 || code === 0xa0 || code === 0x3000 || code === 0xfeff || (code >= 0x2000 && code <= 0x200b)) continue;
    hash ^= code; hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
// `key`: the key bodyLines found for a line without marks (else -1). Only a link without an alias makes the two keys
// differ.
const PLAIN_LINK = /\[\[[^\]|\n]*\]\]/;
function lineFacts(line, key = -1) {
  if (key >= 0) return { words: countWords(line), shown: key, skeleton: key };
  const visible = visibleText(line), shown = keyHash(visible, markLength(visible));
  return { words: countWords(visible), shown, skeleton: PLAIN_LINK.test(line) ? keyHash(visibleKey(line.slice(markLength(line)))) : shown };
}
function sameWords(a, b) { const one = lineFacts(a), two = lineFacts(b); return one.shown === two.shown || one.skeleton === two.skeleton; }
// How alike two lines are: the length of their common start and end.
function shared(a, b) {
  const most = Math.min(a.length, b.length);
  let start = 0, end = 0;
  while (start < most && a[start] === b[start]) start++;
  while (end < most - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return start + end;
}

// ---- Fingerprints ---------------------------------------------------------------------------------------------------
function find(print, hash) {
  let low = 0, high = print.hashes.length - 1;
  while (low <= high) { const middle = (low + high) >> 1, value = print.hashes[middle]; if (value === hash) return middle; if (value < hash) low = middle + 1; else high = middle - 1; }
  return -1;
}
const countOf = (print, hash) => { const index = find(print, hash); return index < 0 ? 0 : print.counts[index]; };
// The fingerprint of a body: sorted unique hashes, how often each occurs, the words of one such line, its two keys
// (`shown`, `skeletons`), and the words in all. What `previous` knows of a line is taken from it. printOf() lays it out,
// fillPrint() measures the lines from `from` to `to`, so a long note can be measured in parts (readNext).
function printOf(body) {
  const unique = new Map();
  for (const { hash, line, key } of body) { const entry = unique.get(hash); if (entry) entry.count++; else unique.set(hash, { count: 1, line, key }); }
  const hashes = Uint32Array.from(unique.keys()).sort(), size = hashes.length;
  return { print: { hashes, counts: new Uint32Array(size), words: new Uint32Array(size), shown: new Uint32Array(size), skeletons: new Uint32Array(size), total: 0 }, unique };
}
function fillPrint({ print, unique }, previous, from, to) {
  for (let index = from; index < to; index++) {
    const hash = print.hashes[index], entry = unique.get(hash), known = previous ? find(previous, hash) : -1;
    print.counts[index] = entry.count;
    if (known >= 0) { print.words[index] = previous.words[known]; print.shown[index] = previous.shown[known]; print.skeletons[index] = previous.skeletons[known]; }
    else { const facts = lineFacts(entry.line, entry.key ?? -1); print.words[index] = facts.words; print.shown[index] = facts.shown; print.skeletons[index] = facts.skeleton; }
    print.total += entry.count * print.words[index];
  }
}
function fingerprint(body, previous = null) {
  const layout = printOf(body);
  fillPrint(layout, previous, 0, layout.print.hashes.length);
  return layout.print;
}
// Way 2: a fingerprint against the body now (`next`: the body's fingerprint). Returns { added, removed, text (the added
// text), lines (lines whose words changed) }.
function compareFingerprint(old, body, next) {
  const seen = new Map(), fresh = [], removedLines = [], byShown = new Map(), bySkeleton = new Map();
  for (const item of body) {
    const count = (seen.get(item.hash) || 0) + 1;
    seen.set(item.hash, count);
    if (count > countOf(old, item.hash)) fresh.push(item);
  }
  const add = (map, key, entry) => { if (map.has(key)) map.get(key).push(entry); else map.set(key, [entry]); };
  for (let index = 0; index < old.hashes.length; index++) {
    const left = old.counts[index] - countOf(next, old.hashes[index]);
    if (left <= 0) continue;
    const entry = { left, words: old.words[index] };
    removedLines.push(entry); add(byShown, old.shown[index], entry); add(bySkeleton, old.skeletons[index], entry);
  }
  let added = 0, removed = 0, lines = 0;
  const texts = [], wordsOf = item => next.words[find(next, item.hash)], free = list => list?.find(entry => entry.left > 0);
  for (const item of fresh) {
    const at = find(next, item.hash), entry = removedLines.length ? free(byShown.get(next.shown[at])) || free(bySkeleton.get(next.skeletons[at])) : null;
    if (!entry) { added += wordsOf(item); texts.push(item.line); lines++; continue; }
    entry.left--;
    const difference = wordsOf(item) - entry.words;
    if (difference > 0) added += difference; else removed -= difference;
    if (difference) lines++;
  }
  for (const entry of removedLines) if (entry.left > 0) { removed += entry.left * entry.words; lines += entry.left; }
  return { added, removed, text: texts.join("\n"), lines };
}
// Way 1: the lines kept (the body before, in order) against the body now. Removed and added lines are the lines of one
// version that the other lacks (as multisets of text); each removed line pairs with the free added line that shares the
// longest start and end; a pair with the same visible words counts their difference (mostly nothing), another counts by
// lineDelta; lines without a partner count whole.
function compareLines(before, body) {
  const left = new Map(), kept = new Map(), added = [], removed = [];
  for (const line of before) left.set(line, (left.get(line) || 0) + 1);
  for (const { line } of body) { const count = left.get(line) || 0; if (count) left.set(line, count - 1); else added.push(line); }
  for (const { line } of body) kept.set(line, (kept.get(line) || 0) + 1);
  for (const line of before) { const count = kept.get(line) || 0; if (count) kept.set(line, count - 1); else removed.push(line); }
  let plus = 0, minus = 0, lines = 0;
  const pairing = removed.length <= PAIR_LINES && added.length <= PAIR_LINES, used = new Set(), from = [], to = [], texts = [];
  for (const line of removed) {
    let best = -1, score = 0;
    if (pairing) added.forEach((candidate, index) => { if (!used.has(index)) { const value = shared(line, candidate); if (value > score) { score = value; best = index; } } });
    if (best < 0) { minus += lineWords(line); lines++; continue; }
    used.add(best);
    if (sameWords(line, added[best])) {
      const difference = lineWords(added[best]) - lineWords(line);
      if (difference > 0) plus += difference; else minus -= difference;
      if (difference) lines++;
      continue;
    }
    from.push(line); to.push(added[best]); lines++;
  }
  const delta = lineDelta(from, to);
  plus += delta.added; minus += delta.removed;
  if (delta.text) texts.push(delta.text);
  added.forEach((line, index) => { if (!used.has(index)) { plus += lineWords(line); texts.push(line); lines++; } });
  return { added: plus, removed: minus, text: texts.join("\n"), lines };
}

// ---- Day records ----------------------------------------------------------------------------------------------------
function emptyDay(day) {
  return { day, local: { changes: 0, created: 0, deleted: 0, steps: 0 }, outside: { changes: 0, created: 0, deleted: 0, steps: 0 }, pages: {}, terms: [], hours: new Array(24).fill(0),
    files: 0, tasks: { created: 0, completed: 0 }, reviews: { requested: 0, approved: 0, changes: 0 } };
}
// A keyword entry as read from a file: [term, pages, named, keys] (see the top) with at most PAGE_KEYS pages and keys, or
// null. An entry of version 1, [term, n], counted how often a word was written, which says nothing of notes: it is left out.
function termEntry(item) {
  if (!Array.isArray(item) || item.length !== 4 || typeof item[0] !== "string" || !item[0] || !count$(item[1]) || (item[2] !== 0 && item[2] !== 1) || typeof item[3] !== "string") return null;
  return [item[0], Math.min(item[1], PAGE_KEYS), item[2], item[3].split(" ").filter(key => PAGE_KEY.test(key)).slice(0, PAGE_KEYS).join(" ")];
}
// The order in which a day keeps its keywords: by pages, then named. The sort is stable: among equals the order of the
// list holds, which addTerms makes the newest first.
const termOrder = (a, b) => b[1] - a[1] || b[2] - a[2];
// A day's keywords cut to DAY_TERMS (`list` in termOrder). Over that, the terms on one note that no note's name holds give
// way: each note keeps as many of them as fit for every note (the newest first), and what the room leaves goes to the
// newest beyond that. So one long or imported text cannot push out the words of the other notes, and no word loses its
// place by where it falls in the alphabet (Han after Latin, z after a).
function cutTerms(list) {
  if (list.length <= DAY_TERMS) return list;
  const single = entry => entry[1] === 1 && !entry[2], counts = new Map();
  let others = 0;
  for (const entry of list) { if (single(entry)) counts.set(entry[3], (counts.get(entry[3]) || 0) + 1); else others++; }
  if (others >= DAY_TERMS) return list.filter(entry => !single(entry)).slice(0, DAY_TERMS);
  const room = DAY_TERMS - others, fill = share => { let sum = 0; for (const count of counts.values()) sum += Math.min(count, share); return sum; };
  let share = 0, high = room;
  while (share < high) { const middle = (share + high + 1) >> 1; if (fill(middle) <= room) share = middle; else high = middle - 1; }
  let spare = room - fill(share);
  const taken = new Map();
  return list.filter(entry => {
    if (!single(entry)) return true;
    const count = taken.get(entry[3]) || 0;
    if (count >= share) { if (spare <= 0) return false; spare--; }
    taken.set(entry[3], count + 1);
    return true;
  });
}
// A record as read from a file, in full shape, or null.
function dayOf(key, value) {
  if (!DAY_KEY.test(key) || !isObject(value)) return null;
  const record = emptyDay(key);
  if (value.estimated === true) record.estimated = true;
  for (const side of SIDES) for (const field of ["changes", "created", "deleted", "steps"]) record[side][field] = count$(value[side]?.[field]);
  for (const [path, row] of Object.entries(isObject(value.pages) ? value.pages : {})) if (path && Array.isArray(row) && row.length === 5) record.pages[path] = row.map(count$);
  if (Array.isArray(value.terms)) record.terms = value.terms.map(termEntry).filter(Boolean).slice(0, DAY_TERMS);
  if (Array.isArray(value.hours) && value.hours.length === 24) record.hours = value.hours.map(count$);
  record.files = count$(value.files);
  record.tasks = { created: count$(value.tasks?.created), completed: count$(value.tasks?.completed) };
  for (const step of REVIEW_STEPS) record.reviews[step] = count$(value.reviews?.[step]);
  return record;
}
// A page's row of a day, created on first use, with `flags` added.
function touch(day, path, flags) {
  const row = day.pages[path] || (day.pages[path] = [0, 0, 0, 0, 0]);
  row[4] |= flags;
  return row;
}
// A page renamed during a day: its row of that day follows it.
function movePage(day, from, to) {
  const row = day.pages[from];
  if (!row || !to || from === to) return;
  delete day.pages[from];
  const target = day.pages[to];
  if (!target) { day.pages[to] = row; return; }
  for (let index = 0; index < 4; index++) target[index] += row[index];
  target[4] |= row[4];
}

class ChangeStats {
  // app: Obsidian's app. log: the change log (change-log.js), started. folder: the absolute folder of the month files.
  // root: the vault's folder on disk (read synchronously when a note opens and on quit).
  constructor({ app, log, folder, root = "", clock = Date.now, logger = null, pause = idle }) {
    Object.assign(this, { app, log, folder, root, clock, logger, pause });
    // Months by YYYY-MM ({ days, broken? }), as read or written; the months to write; the days changed since listeners heard.
    this.months = new Map(); this.unsaved = new Set(); this.changedDays = new Set();
    // Fingerprints by path; the text kept of recent and open notes (path → { lines, size, words }, oldest first); the
    // drawings met; the paths whose text could not be kept for their version (path → version); batches waiting for their
    // words ({ day, source, at, steps, next }) and how many waiting steps name each path.
    this.prints = new Map(); this.recent = new Map(); this.drawings = new Set(); this.refused = new Map(); this.queue = []; this.busy = new Map();
    // Texts whose keywords wait for the worker ({ day, path, text }: what a flush counted), and whether a flush counts now.
    this.terms = []; this.counting = false;
    // The next entry of the change log to count (-1 before the start); a new generation makes a running step give way;
    // `stepping`: the worker is reading a note for a waiting step.
    this.cursor = -1; this.generation = 0; this.running = null; this.stepping = false; this.sliceAt = 0;
    // The first reading of the notes: their paths, the next one, those read again once, and whether it finished.
    this.idleList = []; this.idleIndex = 0; this.retried = new Set(); this.idleDone = false;
    this.listeners = new Set(); this.notifyTimer = null; this.notifiedAt = -Infinity; this.writeTimer = null;
    // The marker (backfill.json) and whether it changed; `halted`: a marker of a later version stops the counting.
    this.marker = null; this.markerDirty = false; this.halted = false; this.prunedOn = ""; this.noPrune = false;
    this.starting = null; this.disposed = false; this.unlisten = null; this.refs = []; this.revision = 0;
    this._wordsStamp = 0; this._totalsMemo = null;
    // Whether the window is going (pagehide came): what the change log writes then is counted and written at once.
    this.closing = false;
  }
  get markerFile() { return paths.join(this.folder, "backfill.json"); }
  monthFile(month) { return paths.join(this.folder, `${month}.json`); }
  warn(error) { this.logger?.warn?.("notify.change-stats", { error: error?.code || error?.name || "Error" }); }
  // A listener must never break Obsidian's own handling of an event.
  guard(work) { try { if (!this.disposed) work(); } catch (error) { this.warn(error); } }

  // Waits for the change log's start, counts its entries that no earlier session counted, follows the log and starts the
  // first reading of the notes. Resolves when the counting runs.
  start() {
    return (this.starting ||= (async () => {
      await this.log.ready;
      if (this.disposed || !this.log.started || this.log.failure) return;
      try {
        fs.mkdirSync(this.folder, { recursive: true });
        this.marker = this.readMarker();
        if (this.marker?.later) { this.halted = true; this.marker = null; return; }
        this.prune();
        if (!this.marker) {
          const today = dayKey(this.clock());
          this.marker = { version: VERSION, at: this.clock(), from: addDays(today, -BACKFILL_DAYS), wordsFrom: today, estimated: false };
          this.writeMarker();
        }
        this.backfillLog();
      } catch (error) { this.warn(error); }
      this.cursor = this.log.loaded;
      // Once the window goes (pagehide), an entry is counted and written at once: no idle moment or timer comes any more.
      this.unlisten = this.log.listen(() => this.guard(() => { this.catchUp(); if (this.closing || this.log.closing) this.finish(); }));
      const workspace = this.app.workspace;
      if (typeof workspace?.on === "function") {
        this.refs.push(workspace.on("file-open", file => this.guard(() => this.noteShown(file?.path))));
        this.refs.push(workspace.on("editor-change", (editor, info) => this.guard(() => this.noteShown(info?.file?.path))));
      }
      this.idleList = [...this.log.files.keys()].filter(path => this.counted(path));
      this.catchUp();
    })());
  }
  // Pages counted: notes the change log watches that the activity view would show (no hidden, unsafe or excluded path).
  counted(path) { return isMarkdown(path) && this.countedFile(path); }
  countedFile(path) { return safePath(path, "") && !protectedPath(path) && !archivedPath(path, this.app); }
  // Whether a note is a drawing: by its name or by what was read of it (every note is read once after the start). A change
  // of a note not read yet also asks its properties as Obsidian read them (`properties`).
  isDrawing(path, properties = false) {
    if (DRAWING.test(path) || this.drawings.has(path)) return true;
    if (!properties) return false;
    try {
      const file = this.app.vault.getAbstractFileByPath(path), front = file ? this.app.metadataCache?.getFileCache?.(file)?.frontmatter : null;
      return Boolean(front && Object.hasOwn(front, "excalidraw-plugin"));
    } catch { return false; }
  }

  // ---- Counting -------------------------------------------------------------------------------------------------------
  // Counts the entries the change log wrote since the last call and their words: now, for a small batch with nothing
  // waiting before it (see NOW_NOTES), else through the worker.
  catchUp() {
    if (this.cursor < 0 || this.disposed) return;
    const entries = this.log.entries, waiting = this.queue.length > 0 || this.stepping;
    while (this.cursor < entries.length) { const entry = entries[this.cursor++]; try { this.count(entry); } catch (error) { this.warn(error); } }
    if (!waiting && this.queue.length && this.small()) this.countNow();
    this.pump();
  }
  small() {
    let notes = 0, bytes = 0;
    if (!this.root) return false;
    for (const batch of this.queue) {
      for (const step of batch.steps.slice(batch.next)) {
        if (!this.needsText(step)) continue;
        notes++; bytes += Number(this.file(step.path)?.stat?.size) || 0;
        if (notes > NOW_NOTES || bytes > NOW_BYTES) return false;
      }
    }
    return true;
  }
  countNow() {
    this.counting = true;
    try {
      while (this.queue.length) {
        const batch = this.queue[0], step = batch.steps[batch.next];
        if (!step) { this.queue.shift(); continue; }
        this.advance(batch, step, this.needsText(step) ? this.readNoteNow(step.path) : null);
      }
    } finally { this.counting = false; }
  }
  // The counts of one entry in its day's record. Words follow in a step per note (`history`: an entry of an earlier
  // session, whose notes are not read; its edited pages are listed without words).
  count(entry, history = false) {
    const local = entry.source === LOCAL, key = dayKey(entry.at), hour = new Date(entry.at).getHours(), bit = local ? BY_LOCAL : BY_OUTSIDE, steps = [];
    let day = null;
    const record = () => (day ||= this.day(key)), side = () => record()[local ? "local" : "outside"];
    for (const [code, path, extra] of entry.changes || []) {
      if (code === "T") { if (extra === "created" || extra === "completed") { record().tasks[extra]++; side().steps++; } continue; }
      // A review step's own write of the page's properties is no change in the log; the page is read again all the same,
      // so its word count follows the version on the disk.
      if (code === "V") {
        if (REVIEW_STEPS.includes(extra)) { record().reviews[extra]++; side().steps++; }
        if (!history && this.counted(path)) steps.push({ code, path });
        continue;
      }
      if (code === "R") {
        if (!isMarkdown(path) && !isMarkdown(extra)) continue;
        if (this.record(key)?.pages[extra]) movePage(record(), extra, path);
        if (!history) steps.push({ code, path, from: extra });
        continue;
      }
      if (!isMarkdown(path)) { if (code === "A" && this.countedFile(path)) record().files++; continue; }
      if (!this.counted(path)) { if (code === "D" && !history) steps.push({ code, path }); continue; }
      side().changes++; record().hours[hour]++;
      // A drawing's save is a note change, and no page.
      if (!this.isDrawing(path, !this.prints.has(path))) {
        if (code === "A") { side().created++; touch(record(), path, bit | CREATED); }
        else if (code === "D") { side().deleted++; touch(record(), path, bit | DELETED); }
        else if (history) touch(record(), path, bit);
      }
      if (!history) steps.push({ code, path });
    }
    if (day) this.dirty(day);
    if (this.marker && ENTRY_ID.test(entry.id || "")) { this.marker.last = { id: entry.id, at: entry.at }; this.markerDirty = true; }
    if (steps.length) {
      this.queue.push({ day: key, source: entry.source, at: entry.at, steps, next: 0 });
      for (const step of steps) this.busy.set(step.path, (this.busy.get(step.path) || 0) + 1);
    }
  }
  // The change log's entries of earlier sessions that are not counted yet: those after the last entry counted (by its ID,
  // or by its time once it has left the log). Without a record of that (a first run, a marker of an earlier build), the
  // entries of days that have no record.
  backfillLog() {
    const loaded = this.log.entries.slice(0, this.log.loaded), last = this.marker?.last;
    if (last) {
      const index = loaded.findIndex(entry => entry.id === last.id);
      let from = index >= 0 ? index + 1 : loaded.findIndex(entry => entry.at > last.at);
      if (from < 0) from = loaded.length;
      for (const entry of loaded.slice(from)) this.count(entry, true);
    } else {
      const recorded = new Map();
      for (const entry of loaded) {
        const key = dayKey(entry.at);
        if (!recorded.has(key)) recorded.set(key, Boolean(this.record(key)));
        if (!recorded.get(key)) this.count(entry, true);
      }
    }
    const newest = loaded.at(-1);
    if (newest && this.marker && newest.id !== last?.id) { this.marker.last = { id: newest.id, at: newest.at }; this.markerDirty = true; }
  }
  // The days before the change log's first entry and before the first run, from file times, without words (see the top).
  backfillFiles() {
    const first = this.log.entries.length ? dayKey(this.log.entries[0].at) : this.marker.wordsFrom;
    const last = addDays(first < this.marker.wordsFrom ? first : this.marker.wordsFrom, -1), from = this.marker.from, days = new Map();
    if (last < from) return;
    const target = key => {
      if (!key || key < from || key > last) return null;
      if (!days.has(key)) days.set(key, this.record(key) ? null : emptyDay(key));
      return days.get(key);
    };
    // The pages are filed under the local source for want of another; file times cannot say who changed a note, so an
    // estimated day is never an active day (stats-data.js dayMetrics).
    for (const path of this.log.files.keys()) {
      const stat = this.counted(path) && !this.isDrawing(path) ? this.app.vault.getAbstractFileByPath(path)?.stat : null;
      if (!stat) continue;
      const created = stat.ctime > 0 ? dayKey(stat.ctime) : "", changed = stat.mtime > 0 && stat.mtime >= stat.ctime ? dayKey(stat.mtime) : "";
      const birth = target(created);
      if (birth) { touch(birth, path, CREATED | BY_LOCAL); birth.local.created++; birth.local.changes++; birth.hours[new Date(stat.ctime).getHours()]++; }
      const edit = changed !== created ? target(changed) : null;
      if (edit) { touch(edit, path, BY_LOCAL); edit.local.changes++; edit.hours[new Date(stat.mtime).getHours()]++; }
    }
    for (const day of days.values()) if (day) { day.estimated = true; this.month(day.day.slice(0, 7)).days[day.day] = day; this.dirty(day); }
  }

  // ---- Words ----------------------------------------------------------------------------------------------------------
  // One worker at a time: the batches' words first, then the first reading of the notes, in slices between idle moments.
  pump() {
    if (this.running || this.disposed || this.cursor < 0) return;
    const run = this.running = this.work(this.generation).catch(error => this.warn(error)).finally(() => {
      if (this.running === run) this.running = null;
      this.scheduleWrite();
      if (!this.disposed && (this.queue.length || this.terms.length || (!this.idleDone && this.idleIndex < this.idleList.length))) this.pump();
    });
  }
  // The worker starts in an idle moment, never inside the call that woke it (a flush of the change log among them).
  async work(generation) {
    await this.pause();
    this.sliceAt = clock$();
    while (!this.disposed && generation === this.generation) {
      if (this.queue.length) await this.nextStep(generation);
      else if (this.terms.length) this.nextTerms();
      else if (this.idleIndex < this.idleList.length) await this.readNext(generation);
      else { if (!this.idleDone) this.finishReading(); return; }
      await this.breathe();
    }
  }
  // The keywords of a text that a flush counted, into its day.
  nextTerms() {
    const { day, path, text } = this.terms.shift();
    try { const record = this.day(day); this.addTerms(record, path, text); this.dirty(record); } catch (error) { this.warn(error); }
  }
  // An idle moment once the slice's time is used.
  async breathe() { if (clock$() - this.sliceAt > SLICE_MS) { await this.pause(); this.sliceAt = clock$(); } }
  needsText(step) { return step.code !== "D" && this.counted(step.path); }
  async nextStep(generation) {
    const batch = this.queue[0], step = batch.steps[batch.next];
    if (!step) { this.queue.shift(); return; }
    let read = null;
    if (this.needsText(step)) { this.stepping = true; try { read = await this.readNote(step.path); } finally { this.stepping = false; this.sliceAt = clock$(); } }
    // On quit the remaining steps were counted synchronously (finish): this one gives way.
    if (generation !== this.generation || this.queue[0] !== batch || batch.steps[batch.next] !== step) return;
    this.advance(batch, step, read);
  }
  advance(batch, step, read) {
    try { this.apply(batch, step, read); } catch (error) { this.warn(error); }
    batch.next++;
    const left = (this.busy.get(step.path) || 1) - 1;
    if (left > 0) this.busy.set(step.path, left); else this.busy.delete(step.path);
    if (batch.next >= batch.steps.length && this.queue[0] === batch) this.queue.shift();
  }
  // A note's text now and the version the change log knows ({ text, stamp }), { big } over MAX_BYTES, or null when it
  // is gone or unreadable. Neither throws.
  file(path) { try { const file = this.app.vault.getAbstractFileByPath(path); return file?.stat && typeof file.path === "string" ? file : null; } catch { return null; } }
  async readNote(path) {
    const file = this.file(path);
    if (!file) return null;
    if (file.stat.size > MAX_BYTES) return { big: true };
    const stamp = this.log.files.get(path) || null;
    try { return { text: await this.app.vault.cachedRead(file), stamp }; } catch { return null; }
  }
  readNoteNow(path) {
    const file = this.file(path);
    if (!file) return null;
    if (file.stat.size > MAX_BYTES) return { big: true };
    if (!this.root) return { late: true };
    try { return { text: fs.readFileSync(paths.join(this.root, ...path.split("/")), "utf8"), stamp: this.log.files.get(path) || null }; } catch { return null; }
  }
  // The words of one note's change (A, M, D, R, or V: a review step). `read`: the note's text now (readNote), or
  // { late: true } on a quit whose time ran out.
  apply(batch, step, read) {
    const { code, path } = step, local = batch.source === LOCAL, bit = local ? BY_LOCAL : BY_OUTSIDE, column = local ? 0 : 2;
    if (code === "D") {
      const print = this.prints.get(path), kept = this.recent.get(path);
      const words = print ? print.total : kept ? kept.words ?? kept.lines.reduce((sum, line) => sum + lineWords(line), 0) : this.log.wordsOf(path) || 0;
      if (words && this.counted(path) && !this.isDrawing(path)) { const day = this.day(batch.day); touch(day, path, bit | DELETED)[column + 1] += words; this.dirty(day); }
      this.forget(path); this.log.setWords(path, null); this._wordsStamp++;
      return;
    }
    if (code === "R") {
      const print = this.prints.get(step.from), kept = this.recent.get(step.from), drawing = this.drawings.has(step.from);
      this.forget(step.from);
      if (this.counted(path)) { if (print) this.prints.set(path, print); if (kept) this.recent.set(path, kept); if (drawing) { this.drawings.add(path); this._wordsStamp++; } }
      try { this.moveTerms(batch.day, step.from, path); } catch (error) { this.warn(error); }
    }
    if (!this.counted(path) || !read || read.late) return;
    // A note over MAX_BYTES is not read: its edit is listed without words.
    if (read.big) { if (code === "M") { const day = this.day(batch.day); touch(day, path, bit); this.dirty(day); } this.forget(path); return; }
    // A drawing has no words.
    if (this.isDrawing(path) || drawingText(read.text)) {
      this.forget(path); this.drawings.add(path); this._wordsStamp++;
      if (read.stamp) this.log.setWords(path, read.stamp, 0);
      return;
    }
    const body = bodyLines(read.text), print = this.prints.get(path), kept = this.recent.get(path), next = fingerprint(body, print);
    let result;
    if (kept) result = compareLines(kept.lines, body);
    else if (print) result = compareFingerprint(print, body, next);
    else {
      // Way 3: the net change against the last count, once. Without one, an edit is listed without words; a move or a
      // review step, which need not have changed the text, is not.
      const before = code === "A" ? 0 : this.log.wordsOf(path), net = before === undefined ? 0 : next.total - before;
      result = { added: Math.max(0, net), removed: Math.max(0, -net), text: code === "A" ? body.map(item => item.line).join("\n") : "",
        lines: before === undefined ? Number(code === "M") : Number(net !== 0) };
    }
    if (result.lines) {
      const day = this.day(batch.day), row = touch(day, path, bit);
      row[column] += result.added; row[column + 1] += result.removed;
      // A move whose text changed is a change of the note as well.
      if (code === "R") { day[local ? "local" : "outside"].changes++; day.hours[new Date(batch.at).getHours()]++; }
      // Counting inside the change log's flush leaves the keywords to the worker (see NOW_NOTES).
      if (result.text.trim()) { if (this.counting) this.terms.push({ day: batch.day, path, text: result.text.slice(0, TERM_CHARS) }); else this.addTerms(day, path, result.text); }
      this.dirty(day);
    }
    this.prints.set(path, next);
    this.keep(path, body, next.total, read.stamp || undefined);
    if (read.stamp) { this.log.setWords(path, read.stamp, next.total); this._wordsStamp++; }
  }
  // The keywords of one note's counted text, into its day (see the top): each term of the text and of the note's name
  // counts the note once that day. A note already counted for a term, and a term already on PAGE_KEYS notes, count
  // nothing more; a term of the name marks the entry `named` all the same. The text's terms go first among equals (the
  // newest first), then cutTerms keeps the day within DAY_TERMS.
  addTerms(day, path, text) {
    const named = nameTermsOf(String(path).split("/").pop().replace(/\.md$/i, ""));
    const found = new Set([...termCounts(text.slice(0, TERM_CHARS)).keys(), ...named.keys()]);
    if (!found.size) return;
    const key = pathKey(String(path)), terms = new Map(day.terms.map(entry => [entry[0], entry])), fresh = [];
    for (const term of found) {
      let entry = terms.get(term);
      if (entry) terms.delete(term); else entry = [term, 0, 0, ""];
      fresh.push(entry);
      if (named.has(term)) entry[2] = 1;
      const keys = entry[3] ? entry[3].split(" ") : [];
      if (entry[1] >= PAGE_KEYS || keys.includes(key)) continue;
      entry[1]++; entry[3] = [...keys, key].join(" ");
    }
    day.terms = cutTerms([...fresh, ...terms.values()].sort(termOrder));
  }
  // A note renamed (`from` → `to`): in the keywords of the rename's day its key becomes the new path's, once for a term
  // that holds both, and the texts that wait for their keywords follow it, so the note counts once that day under either
  // name. Earlier days keep the key of the path they knew.
  moveTerms(key, from, to) {
    if (!from || !to || from === to) return;
    for (const item of this.terms) if (item.path === from) item.path = to;
    const day = this.record(key), old = pathKey(String(from)), now = pathKey(String(to));
    if (!day || old === now) return;
    let moved = false;
    for (const entry of day.terms) {
      const keys = entry[3] ? entry[3].split(" ") : [], at = keys.indexOf(old);
      if (at < 0) continue;
      if (keys.includes(now)) { keys.splice(at, 1); entry[1] = Math.max(1, entry[1] - 1); } else keys[at] = now;
      entry[3] = keys.join(" "); moved = true;
    }
    if (moved) { day.terms.sort(termOrder); this.dirty(day); }
  }
  forget(path) { this.prints.delete(path); this.recent.delete(path); if (this.drawings.delete(path)) this._wordsStamp++; this.refused.delete(path); }
  // Keeps a note's body lines as the version counted last (the newest kept last), with their words when known. The measure
  // is the lines' size in memory, 2 bytes per UTF-16 code unit: at most TEXT_NOTE per note and TEXT_ALL in all, the notes
  // open in an editor included. Beyond the total, and beyond RECENT_NOTES notes that are not open, the notes not open go
  // first, oldest first. A version that does not fit (alone, or beside the open notes) is not kept and not tried again
  // (`refused`); the note then counts by its fingerprint. Whether it was kept.
  keep(path, body, words = undefined, stamp = this.log.files.get(path)) {
    this.recent.delete(path);
    const refuse = () => { if (stamp) this.refused.set(path, `${stamp[0]}:${stamp[1]}`); return false; };
    let size = 0;
    for (const item of body) size += item.line.length * 2;
    if (size > TEXT_NOTE) return refuse();
    this.recent.set(path, { lines: body.map(item => item.line), size, words });
    let total = 0;
    for (const entry of this.recent.values()) total += entry.size;
    if (this.recent.size <= RECENT_NOTES && total <= TEXT_ALL) return true;
    const open = this.openNotes();
    let others = 0;
    for (const key of this.recent.keys()) if (!open.has(key)) others++;
    for (const [key, entry] of this.recent) {
      if (others <= RECENT_NOTES && total <= TEXT_ALL) break;
      if (key === path || open.has(key)) continue;
      this.recent.delete(key); total -= entry.size; others--;
    }
    if (total <= TEXT_ALL) return true;
    this.recent.delete(path);
    return refuse();
  }
  openNotes() {
    try { return new Set((this.app.workspace.getLeavesOfType?.("markdown") || []).map(leaf => leaf.view?.file?.path).filter(Boolean)); } catch { return new Set(); }
  }
  // A note opened or typed in: its body as the file holds it is kept, when that is the version counted last: no change of
  // it waits, and the file on the disk has the size and the modification time that the change log knows (another program
  // may have written it a moment before Obsidian reports that; Obsidian saves what is typed only a moment later). A
  // version that cannot be kept is not read again.
  noteShown(path) {
    if (typeof path !== "string" || this.cursor < 0) return;
    const kept = this.recent.get(path);
    if (kept) { this.recent.delete(path); this.recent.set(path, kept); return; }
    const stamp = this.log.files.get(path), version = stamp ? `${stamp[0]}:${stamp[1]}` : "";
    if (!stamp || this.refused.get(path) === version || !this.counted(path) || this.busy.has(path) || this.log.pendingPath(path) || this.isDrawing(path)) return;
    const refuse = () => { this.refused.set(path, version); };
    // A UTF-16 code unit takes at most 3 bytes on the disk: a larger file cannot fit TEXT_NOTE and is not read.
    const file = this.file(path);
    if (!file || !this.root || (file.stat.size * 2) / 3 > TEXT_NOTE) return refuse();
    if (file.stat.size !== stamp[1] || (file.stat.mtime > 0 && Math.abs(file.stat.mtime - stamp[0]) > 1)) return refuse();
    let disk;
    try { disk = fs.statSync(paths.join(this.root, ...path.split("/"))); } catch { return refuse(); }
    if (disk.size !== stamp[1] || Math.abs(disk.mtimeMs - stamp[0]) > 1) return refuse();
    const read = this.readNoteNow(path);
    if (!read?.text || utf8Length(read.text) !== stamp[1] || drawingText(read.text)) return refuse();
    this.keep(path, bodyLines(read.text), undefined, stamp);
  }
  // The first reading of one note: its fingerprint and word count. A note with a change on its way is left to that change.
  // A text whose size is not the one the change log knows may be newer than its last event: the note is read again once,
  // later, and then taken as it is.
  async readNext(generation) {
    const path = this.idleList[this.idleIndex++], waits = () => this.prints.has(path) || this.drawings.has(path) || this.busy.has(path) || this.log.pendingPath(path) || !this.counted(path);
    try {
      const stamp = this.log.files.get(path);
      if (!stamp || waits()) return;
      const read = await this.readNote(path);
      // The read gave the window its turn: the slice starts again.
      this.sliceAt = clock$();
      if (generation !== this.generation || this.disposed || !read || read.big) return;
      const now = this.log.files.get(path);
      if (waits() || !now || now[0] !== stamp[0] || now[1] !== stamp[1]) return;
      if (utf8Length(read.text) !== stamp[1] && !this.retried.has(path)) { this.retried.add(path); this.idleList.push(path); return; }
      if (this.isDrawing(path) || drawingText(read.text)) { this.drawings.add(path); this.log.setWords(path, stamp, 0); this._wordsStamp++; return; }
      // A long note is measured in parts, with idle moments between them; a change that arrives meanwhile wins.
      const layout = printOf(bodyLines(read.text)), size = layout.print.hashes.length;
      for (let from = 0; from < size; from += FILL_LINES) {
        fillPrint(layout, null, from, Math.min(size, from + FILL_LINES));
        if (from + FILL_LINES >= size) break;
        await this.breathe();
        if (generation !== this.generation || this.disposed) return;
      }
      const after = this.log.files.get(path);
      if (waits() || !after || after[0] !== stamp[0] || after[1] !== stamp[1]) return;
      this.prints.set(path, layout.print);
      this.log.setWords(path, stamp, layout.print.total); this._wordsStamp++;
    } catch (error) { this.warn(error); }
  }
  finishReading() {
    this.idleDone = true; this.retried.clear();
    if (this.marker && !this.marker.estimated) {
      try { this.backfillFiles(); this.marker.estimated = true; this.markerDirty = true; this.writeMonths(); } catch (error) { this.warn(error); }
    }
    // The counts of the first reading go into the snapshot once (later counts ride along with each batch's own write).
    this.log.saveWords();
    this.notify();
  }
  // On quit and before the plugin unloads: the open batches are written and the words of every waiting step counted now
  // (notes read synchronously for DRAIN_MS at most; later ones keep their fingerprints and count with the next
  // comparison, if there is one).
  finish() {
    if (this.disposed || this.cursor < 0) return;
    try { if (this.log.started && !this.log.disposed) this.log.flush(); } catch (error) { this.warn(error); }
    this.catchUp();
    this.generation++;
    const end = clock$() + DRAIN_MS;
    while (this.queue.length) {
      const batch = this.queue[0], step = batch.steps[batch.next];
      if (!step) { this.queue.shift(); continue; }
      this.advance(batch, step, !this.needsText(step) ? null : clock$() < end ? this.readNoteNow(step.path) : { late: true });
    }
    // Keywords that wait, while the time lasts.
    while (this.terms.length && clock$() < end) this.nextTerms();
    this.terms = [];
    this.log.saveWords();
    this.writeMonths();
  }

  // ---- Files --------------------------------------------------------------------------------------------------------
  month(key) {
    let month = this.months.get(key);
    if (!month) { month = this.readMonth(key); this.months.set(key, month); }
    return month;
  }
  // A day's record, or null.
  record(key) { return this.month(key.slice(0, 7)).days[key] || null; }
  // A day's record, created on first use.
  day(key) { const days = this.month(key.slice(0, 7)).days; return days[key] || (days[key] = emptyDay(key)); }
  // A month as its file holds it. A file that does not parse counts as empty and is written anew; a file that cannot be
  // read at all, or that a later version wrote (`broken`), is neither shown nor written over in this session. A file of
  // version 1 is read without its keywords (dayOf).
  readMonth(key) {
    const month = { days: {} };
    let data;
    try { data = JSON.parse(fs.readFileSync(this.monthFile(key), "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") return month;
      this.warn(error);
      return error instanceof SyntaxError ? month : { days: {}, broken: true };
    }
    if (typeof data?.version === "number" && data.version > VERSION) return { days: {}, broken: true };
    if (!readable(data?.version) || !isObject(data.days)) return month;
    for (const [day, value] of Object.entries(data.days)) { const record = day.startsWith(`${key}-`) ? dayOf(day, value) : null; if (record) month.days[day] = record; }
    return month;
  }
  dirty(day) {
    this.revision++;
    this.unsaved.add(day.day.slice(0, 7)); this.changedDays.add(day.day);
    this.notify(); this.scheduleWrite();
  }
  // The month files and the marker, and the counts that the worker set for the snapshot (the change log writes it now,
  // unless a batch is open, whose own write then takes them along).
  scheduleWrite() {
    if (this.writeTimer || this.disposed || (!this.unsaved.size && !this.markerDirty && !this.log.wordsChanged)) return;
    this.writeTimer = setTimeout(() => { this.writeTimer = null; this.guard(() => { this.writeMonths(); this.log.saveWords(); }); }, WRITE_MS);
  }
  // The marker first: an entry it calls counted whose month did not reach the disk is lost, never counted twice.
  writeMonths() {
    clearTimeout(this.writeTimer); this.writeTimer = null;
    if (this.halted || (this.markerDirty && !this.writeMarker())) return;
    for (const key of [...this.unsaved]) {
      const month = this.months.get(key), sorted = {};
      if (!month || month.broken) { this.unsaved.delete(key); continue; }
      for (const day of Object.keys(month.days).sort()) sorted[day] = month.days[day];
      try { this.log.writeWhole(this.monthFile(key), JSON.stringify({ version: VERSION, days: sorted })); this.unsaved.delete(key); }
      catch (error) { this.warn(error); }
    }
    this.prune();
  }
  // This device's months older than KEEP_MONTHS before the newest month it holds go, once a day; never by the clock alone:
  // the newest month counts as the reference (the clock's month when that is earlier), and a clock more than a month past
  // the newest month (a wrong date, or a long pause) removes nothing in this session.
  prune() {
    const today = dayKey(this.clock());
    if (this.noPrune || this.prunedOn === today) return;
    this.prunedOn = today;
    let names = [];
    try { names = fs.readdirSync(this.folder); } catch (error) { if (error.code !== "ENOENT") this.warn(error); return; }
    const months = names.map(name => MONTH_FILE.exec(name)?.[1]).filter(Boolean).sort();
    const newest = months.at(-1) || (this.marker?.wordsFrom ? this.marker.wordsFrom.slice(0, 7) : ""), now = today.slice(0, 7);
    if (!newest) return;
    if (now > shiftMonth(newest, 1)) { this.noPrune = true; return; }
    const oldest = shiftMonth(now < newest ? now : newest, -KEEP_MONTHS);
    for (const month of months) {
      if (month >= oldest) continue;
      try { fs.rmSync(this.monthFile(month), { force: true }); this.months.delete(month); this.unsaved.delete(month); } catch (error) { this.warn(error); }
    }
  }
  // The marker, { later: true } for one of a later version, or null. A marker of version 1 has the same fields: it is
  // taken as it is and marked to be written again as this version.
  readMarker() {
    try {
      const data = JSON.parse(fs.readFileSync(this.markerFile, "utf8"));
      if (typeof data?.version === "number" && data.version > VERSION) return { later: true };
      if (readable(data?.version) && DAY_KEY.test(data.from) && DAY_KEY.test(data.wordsFrom)) {
        const last = isObject(data.last) && ENTRY_ID.test(data.last.id || "") && Number.isSafeInteger(data.last.at) ? { id: data.last.id, at: data.last.at } : undefined;
        if (data.version !== VERSION) this.markerDirty = true;
        return { version: VERSION, at: Number.isSafeInteger(data.at) ? data.at : 0, from: data.from, wordsFrom: data.wordsFrom, estimated: data.estimated === true, ...(last ? { last } : {}) };
      }
    } catch (error) { if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) this.warn(error); }
    return null;
  }
  // Whether the marker is on the disk now.
  writeMarker() {
    if (this.halted || !this.marker) return false;
    try { this.log.writeWhole(this.markerFile, JSON.stringify(this.marker)); this.markerDirty = false; return true; } catch (error) { this.warn(error); return false; }
  }

  // ---- Readers --------------------------------------------------------------------------------------------------------
  // The day records from `from` to `to` (YYYY-MM-DD, both included), ascending, only days that have one; read-only view.
  readView({ from, to } = {}) {
    const last = DAY_KEY.test(to || "") ? to : dayKey(this.clock()), first = DAY_KEY.test(from || "") ? from : addDays(last, -400), out = [];
    if (first > last) return out;
    for (let month = first.slice(0, 7); month <= last.slice(0, 7); month = shiftMonth(month, 1)) {
      const days = this.month(month).days;
      for (const key of Object.keys(days).sort()) if (key >= first && key <= last) out.push(days[key]);
    }
    return out;
  }
  // The day records from `from` to `to` (YYYY-MM-DD, both included), ascending, only days that have one; copies.
  read(range) {
    return this.readView(range).map(day => JSON.parse(JSON.stringify(day)));
  }
  // The vault now: pages counted (drawings are none) and their words (pages whose words are not known yet, or over
  // MAX_BYTES, add none).
  totals() {
    let key = "";
    if (Number.isSafeInteger(this.log.filesVersion)) {
      let ignoreKey = "";
      try { ignoreKey = JSON.stringify(this.app?.vault?.getConfig?.("userIgnoreFilters") ?? null); } catch {}
      key = `${this.revision}:${this.log.filesVersion}:${this._wordsStamp}:${this.drawings.size}:${this.log.files.size}:${ignoreKey}`;
      if (this._totalsMemo?.key === key) return { ...this._totalsMemo.value };
    }
    let notes = 0, words = 0;
    for (const path of this.log.files.keys()) if (this.counted(path) && !this.isDrawing(path)) { notes++; words += this.log.wordsOf(path) || 0; }
    const value = { notes, words };
    if (key) this._totalsMemo = { key, value };
    return { ...value };
  }
  // Whether the first reading of the notes has finished (and with it the estimate of the days before the change log).
  ready() { return this.halted || this.idleDone; }
  // Which days the records cover: from the start of the estimate (once made) or of the change log, at most 13 months
  // back; words are counted from `wordsFrom`, the first run. `note`: a sentence for the board while something is missing.
  coverage() {
    const today = dayKey(this.clock()), kept = `${shiftMonth(today.slice(0, 7), -KEEP_MONTHS)}-01`;
    if (this.halted) return { from: today, wordsFrom: today, ready: true, note: LATER };
    const wordsFrom = this.marker?.wordsFrom || today, first = this.log.entries.length ? dayKey(this.log.entries[0].at) : today;
    let from = this.marker?.estimated ? this.marker.from : first < wordsFrom ? first : wordsFrom;
    if (from < kept) from = kept;
    const reading = !this.idleDone && (!this.marker?.estimated || [...this.log.files.keys()].some(path => this.counted(path) && this.log.wordsOf(path) === undefined));
    return { from, wordsFrom, ready: this.ready(), note: reading ? READING : "" };
  }
  // `listener(days)` hears which days changed, at most once per NOTIFY_MS; the returned function removes it.
  onChange(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  notify() {
    if (!this.listeners.size || this.notifyTimer || this.disposed) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null; this.notifiedAt = clock$();
      const days = [...this.changedDays].sort();
      this.changedDays.clear();
      for (const listener of this.listeners) { try { listener(days); } catch (error) { this.warn(error); } }
    }, Math.max(0, this.notifiedAt + NOTIFY_MS - clock$()));
  }
  // Writes the open batches and waits (at most `timeout` ms) until their words and keywords are counted: a reader that
  // wants what happened up to now. It ends the batches early, so it is for an explicit request, not for every read.
  async settle({ timeout = 5000 } = {}) {
    await this.start();
    if (this.disposed || this.cursor < 0) return;
    try { if (this.log.started && !this.log.disposed) this.log.flush(); } catch (error) { this.warn(error); }
    for (const end = clock$() + timeout; (this.queue.length || this.terms.length) && !this.disposed && clock$() < end;) await new Promise(resolve => setTimeout(resolve, 25));
  }
  dispose() {
    if (this.disposed) return;
    try { this.finish(); } finally {
      this.disposed = true; this.generation++;
      clearTimeout(this.writeTimer); clearTimeout(this.notifyTimer);
      this.unlisten?.();
      for (const ref of this.refs) { try { this.app.workspace.offref(ref); } catch { /* Already gone. */ } }
      this.refs = []; this.listeners.clear(); this.prints.clear(); this.recent.clear(); this.drawings.clear(); this.queue = []; this.busy.clear(); this.terms = [];
    }
  }
}

// The statistics of Orbit Notify in this vault, beside its change log, started. Obsidian quits without unloading its
// plugins: the counts are completed on quit and when the window goes (pagehide, never beforeunload: see change-log.js),
// as the change log's batches are; the plugin calls finish() itself before it unloads.
function open(plugin, log) {
  const stats = new ChangeStats({ app: plugin.app, log, folder: paths.join(log.folder, "stats"), root: plugin.app.vault.adapter?.getBasePath?.() || "", logger: plugin.logger });
  plugin.registerEvent(plugin.app.workspace.on("quit", () => stats.guard(() => stats.finish())));
  plugin.registerDomEvent(window, "pagehide", () => stats.guard(() => { stats.closing = true; stats.finish(); }));
  plugin.register(() => stats.dispose());
  void stats.start();
  return stats;
}

module.exports = { ChangeStats, open, compareFingerprint, compareLines, fingerprint, bodyLines, lineHash, lineFacts, emptyDay, CREATED, DELETED, BY_LOCAL, BY_OUTSIDE, READING, LATER };
