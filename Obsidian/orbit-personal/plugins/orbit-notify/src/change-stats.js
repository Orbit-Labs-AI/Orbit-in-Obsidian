"use strict";
const fs = require("node:fs");
const paths = require("node:path");
const { countWords, visibleText, visibleKey, hiddenLines, lineDelta, termCounts, nameTermsOf, pathKey, dayKey, addDays } = require("../../../../orbit-core/stats/stats");
const { archivedPath, protectedPath, safePath } = require("../../../../orbit-core/markdown/markdown");
const { yieldTurn } = require("../../../../orbit-core/runtime/schedule");
const { LOCAL } = require("./change-log");

const VERSION = 2, KEEP_MONTHS = 13, BACKFILL_DAYS = 365, DAY_TERMS = 400, PAGE_KEYS = 12;
const readable = version => version === 1 || version === VERSION;
const MAX_BYTES = 1048576, TERM_CHARS = 65536;
const SLICE_MS = 8, DRAIN_MS = 1500, WRITE_MS = 2000, NOTIFY_MS = 10000, NOW_NOTES = 32, NOW_BYTES = 524288;
const RECENT_NOTES = 64, TEXT_NOTE = 524288, TEXT_ALL = 16777216, PAIR_LINES = 256;
const FILL_LINES = 500;
const CREATED = 1, DELETED = 2, BY_LOCAL = 4, BY_OUTSIDE = 8;
const MONTH_FILE = /^(\d{4}-(?:0[1-9]|1[0-2]))\.json$/, DAY_KEY = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/, ENTRY_ID = /^[0-9a-f]{40}$/;
const PAGE_KEY = /^[0-9a-z]{1,7}$/;
const SIDES = Object.freeze(["local", "outside"]), REVIEW_STEPS = Object.freeze(["requested", "approved", "changes"]);
const READING = "Orbit is still reading your notes: the vault's word count and the days before the statistics began fill in when it is done.";
const LATER = "These statistics were written by a later version of Orbit in Obsidian Personal; this version leaves them as they are.";
const DRAWING = /\.excalidraw\.md$/i, DRAWING_PROPERTY = /^excalidraw-plugin[ \t]*:/m;
const isMarkdown = path => /\.md$/i.test(String(path || ""));
const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const count$ = value => (Number.isSafeInteger(value) && value > 0 ? value : 0);
const clock$ = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
function shiftMonth(month, count) {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}
const utf8Length = text => (typeof Buffer !== "undefined" ? Buffer.byteLength(text, "utf8") : new TextEncoder().encode(text).length);
function idle() {
  return new Promise(resolve => {
    const request = typeof window !== "undefined" ? window.requestIdleCallback : undefined;
    if (typeof request === "function") request.call(window, () => resolve(), { timeout: 1000 });
    else void yieldTurn().then(resolve);
  });
}

function lineHash(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) { hash ^= text.charCodeAt(index); hash = Math.imul(hash, 0x01000193); }
  return hash >>> 0;
}
function bodyStart(lines) {
  if (!/^﻿?---\s*$/.test(lines[0] || "")) return 0;
  for (let index = 1; index < lines.length; index++) if (/^---\s*$/.test(lines[index])) return index + 1;
  return 0;
}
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
function drawingText(text) {
  const match = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(String(text).slice(0, 65536));
  return Boolean(match && DRAWING_PROPERTY.test(match[1]));
}
const lineWords = line => countWords(visibleText(line));
const LIST_MARK = /^(?:>[ \t]?)*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]\n]\](?:[ \t]+|$))?/u;
function markLength(text) {
  const first = text.charCodeAt(0);
  if (first !== 45 && first !== 42 && first !== 43 && first !== 62 && !(first >= 48 && first <= 57)) return 0;
  const match = LIST_MARK.exec(text);
  return match ? match[0].length : 0;
}
function keyHash(text, start = 0) {
  let hash = 0x811c9dc5;
  for (let index = start; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code <= 32 || code === 42 || code === 95 || code === 126 || code === 61 || code === 96 || code === 0xa0 || code === 0x3000 || code === 0xfeff || (code >= 0x2000 && code <= 0x200b)) continue;
    hash ^= code; hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
const PLAIN_LINK = /\[\[[^\]|\n]*\]\]/;
function lineFacts(line, key = -1) {
  if (key >= 0) return { words: countWords(line), shown: key, skeleton: key };
  const visible = visibleText(line), shown = keyHash(visible, markLength(visible));
  return { words: countWords(visible), shown, skeleton: PLAIN_LINK.test(line) ? keyHash(visibleKey(line.slice(markLength(line)))) : shown };
}
function sameWords(a, b) { const one = lineFacts(a), two = lineFacts(b); return one.shown === two.shown || one.skeleton === two.skeleton; }
function shared(a, b) {
  const most = Math.min(a.length, b.length);
  let start = 0, end = 0;
  while (start < most && a[start] === b[start]) start++;
  while (end < most - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return start + end;
}

function find(print, hash) {
  let low = 0, high = print.hashes.length - 1;
  while (low <= high) { const middle = (low + high) >> 1, value = print.hashes[middle]; if (value === hash) return middle; if (value < hash) low = middle + 1; else high = middle - 1; }
  return -1;
}
const countOf = (print, hash) => { const index = find(print, hash); return index < 0 ? 0 : print.counts[index]; };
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

function emptyDay(day) {
  return { day, local: { changes: 0, created: 0, deleted: 0, steps: 0 }, outside: { changes: 0, created: 0, deleted: 0, steps: 0 }, pages: {}, terms: [], hours: new Array(24).fill(0),
    files: 0, tasks: { created: 0, completed: 0 }, reviews: { requested: 0, approved: 0, changes: 0 } };
}
function termEntry(item) {
  if (!Array.isArray(item) || item.length !== 4 || typeof item[0] !== "string" || !item[0] || !count$(item[1]) || (item[2] !== 0 && item[2] !== 1) || typeof item[3] !== "string") return null;
  return [item[0], Math.min(item[1], PAGE_KEYS), item[2], item[3].split(" ").filter(key => PAGE_KEY.test(key)).slice(0, PAGE_KEYS).join(" ")];
}
const termOrder = (a, b) => b[1] - a[1] || b[2] - a[2];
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
function touch(day, path, flags) {
  const row = day.pages[path] || (day.pages[path] = [0, 0, 0, 0, 0]);
  row[4] |= flags;
  return row;
}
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
  constructor({ app, log, folder, root = "", clock = Date.now, logger = null, pause = idle }) {
    Object.assign(this, { app, log, folder, root, clock, logger, pause });
    this.months = new Map(); this.unsaved = new Set(); this.changedDays = new Set();
    this.prints = new Map(); this.recent = new Map(); this.drawings = new Set(); this.refused = new Map(); this.queue = []; this.busy = new Map();
    this.terms = []; this.counting = false;
    this.cursor = -1; this.generation = 0; this.running = null; this.stepping = false; this.sliceAt = 0;
    this.idleList = []; this.idleIndex = 0; this.retried = new Set(); this.idleDone = false;
    this.listeners = new Set(); this.notifyTimer = null; this.notifiedAt = -Infinity; this.writeTimer = null;
    this.marker = null; this.markerDirty = false; this.halted = false; this.prunedOn = ""; this.noPrune = false;
    this.starting = null; this.disposed = false; this.unlisten = null; this.refs = []; this.revision = 0;
    this._wordsStamp = 0; this._totalsMemo = null;
    this.closing = false;
  }
  get markerFile() { return paths.join(this.folder, "backfill.json"); }
  monthFile(month) { return paths.join(this.folder, `${month}.json`); }
  warn(error) { this.logger?.warn?.("notify.change-stats", { error: error?.code || error?.name || "Error" }); }
  guard(work) { try { if (!this.disposed) work(); } catch (error) { this.warn(error); } }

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
  counted(path) { return isMarkdown(path) && this.countedFile(path); }
  countedFile(path) { return safePath(path, "") && !protectedPath(path) && !archivedPath(path, this.app); }
  isDrawing(path, properties = false) {
    if (DRAWING.test(path) || this.drawings.has(path)) return true;
    if (!properties) return false;
    try {
      const file = this.app.vault.getAbstractFileByPath(path), front = file ? this.app.metadataCache?.getFileCache?.(file)?.frontmatter : null;
      return Boolean(front && Object.hasOwn(front, "excalidraw-plugin"));
    } catch { return false; }
  }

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
  count(entry, history = false) {
    const local = entry.source === LOCAL, key = dayKey(entry.at), hour = new Date(entry.at).getHours(), bit = local ? BY_LOCAL : BY_OUTSIDE, steps = [];
    let day = null;
    const record = () => (day ||= this.day(key)), side = () => record()[local ? "local" : "outside"];
    for (const [code, path, extra] of entry.changes || []) {
      if (code === "T") { if (extra === "created" || extra === "completed") { record().tasks[extra]++; side().steps++; } continue; }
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
  backfillFiles() {
    const first = this.log.entries.length ? dayKey(this.log.entries[0].at) : this.marker.wordsFrom;
    const last = addDays(first < this.marker.wordsFrom ? first : this.marker.wordsFrom, -1), from = this.marker.from, days = new Map();
    if (last < from) return;
    const target = key => {
      if (!key || key < from || key > last) return null;
      if (!days.has(key)) days.set(key, this.record(key) ? null : emptyDay(key));
      return days.get(key);
    };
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

  pump() {
    if (this.running || this.disposed || this.cursor < 0) return;
    const run = this.running = this.work(this.generation).catch(error => this.warn(error)).finally(() => {
      if (this.running === run) this.running = null;
      this.scheduleWrite();
      if (!this.disposed && (this.queue.length || this.terms.length || (!this.idleDone && this.idleIndex < this.idleList.length))) this.pump();
    });
  }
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
  nextTerms() {
    const { day, path, text } = this.terms.shift();
    try { const record = this.day(day); this.addTerms(record, path, text); this.dirty(record); } catch (error) { this.warn(error); }
  }
  async breathe() { if (clock$() - this.sliceAt > SLICE_MS) { await this.pause(); this.sliceAt = clock$(); } }
  needsText(step) { return step.code !== "D" && this.counted(step.path); }
  async nextStep(generation) {
    const batch = this.queue[0], step = batch.steps[batch.next];
    if (!step) { this.queue.shift(); return; }
    let read = null;
    if (this.needsText(step)) { this.stepping = true; try { read = await this.readNote(step.path); } finally { this.stepping = false; this.sliceAt = clock$(); } }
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
    if (read.big) { if (code === "M") { const day = this.day(batch.day); touch(day, path, bit); this.dirty(day); } this.forget(path); return; }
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
      const before = code === "A" ? 0 : this.log.wordsOf(path), net = before === undefined ? 0 : next.total - before;
      result = { added: Math.max(0, net), removed: Math.max(0, -net), text: code === "A" ? body.map(item => item.line).join("\n") : "",
        lines: before === undefined ? Number(code === "M") : Number(net !== 0) };
    }
    if (result.lines) {
      const day = this.day(batch.day), row = touch(day, path, bit);
      row[column] += result.added; row[column + 1] += result.removed;
      if (code === "R") { day[local ? "local" : "outside"].changes++; day.hours[new Date(batch.at).getHours()]++; }
      if (result.text.trim()) { if (this.counting) this.terms.push({ day: batch.day, path, text: result.text.slice(0, TERM_CHARS) }); else this.addTerms(day, path, result.text); }
      this.dirty(day);
    }
    this.prints.set(path, next);
    this.keep(path, body, next.total, read.stamp || undefined);
    if (read.stamp) { this.log.setWords(path, read.stamp, next.total); this._wordsStamp++; }
  }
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
  noteShown(path) {
    if (typeof path !== "string" || this.cursor < 0) return;
    const kept = this.recent.get(path);
    if (kept) { this.recent.delete(path); this.recent.set(path, kept); return; }
    const stamp = this.log.files.get(path), version = stamp ? `${stamp[0]}:${stamp[1]}` : "";
    if (!stamp || this.refused.get(path) === version || !this.counted(path) || this.busy.has(path) || this.log.pendingPath(path) || this.isDrawing(path)) return;
    const refuse = () => { this.refused.set(path, version); };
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
  async readNext(generation) {
    const path = this.idleList[this.idleIndex++], waits = () => this.prints.has(path) || this.drawings.has(path) || this.busy.has(path) || this.log.pendingPath(path) || !this.counted(path);
    try {
      const stamp = this.log.files.get(path);
      if (!stamp || waits()) return;
      const read = await this.readNote(path);
      this.sliceAt = clock$();
      if (generation !== this.generation || this.disposed || !read || read.big) return;
      const now = this.log.files.get(path);
      if (waits() || !now || now[0] !== stamp[0] || now[1] !== stamp[1]) return;
      if (utf8Length(read.text) !== stamp[1] && !this.retried.has(path)) { this.retried.add(path); this.idleList.push(path); return; }
      if (this.isDrawing(path) || drawingText(read.text)) { this.drawings.add(path); this.log.setWords(path, stamp, 0); this._wordsStamp++; return; }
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
    this.log.saveWords();
    this.notify();
  }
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
    while (this.terms.length && clock$() < end) this.nextTerms();
    this.terms = [];
    this.log.saveWords();
    this.writeMonths();
  }

  month(key) {
    let month = this.months.get(key);
    if (!month) { month = this.readMonth(key); this.months.set(key, month); }
    return month;
  }
  record(key) { return this.month(key.slice(0, 7)).days[key] || null; }
  day(key) { const days = this.month(key.slice(0, 7)).days; return days[key] || (days[key] = emptyDay(key)); }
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
  scheduleWrite() {
    if (this.writeTimer || this.disposed || (!this.unsaved.size && !this.markerDirty && !this.log.wordsChanged)) return;
    this.writeTimer = setTimeout(() => { this.writeTimer = null; this.guard(() => { this.writeMonths(); this.log.saveWords(); }); }, WRITE_MS);
  }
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
  writeMarker() {
    if (this.halted || !this.marker) return false;
    try { this.log.writeWhole(this.markerFile, JSON.stringify(this.marker)); this.markerDirty = false; return true; } catch (error) { this.warn(error); return false; }
  }

  readView({ from, to } = {}) {
    const last = DAY_KEY.test(to || "") ? to : dayKey(this.clock()), first = DAY_KEY.test(from || "") ? from : addDays(last, -400), out = [];
    if (first > last) return out;
    for (let month = first.slice(0, 7); month <= last.slice(0, 7); month = shiftMonth(month, 1)) {
      const days = this.month(month).days;
      for (const key of Object.keys(days).sort()) if (key >= first && key <= last) out.push(days[key]);
    }
    return out;
  }
  read(range) {
    return this.readView(range).map(day => JSON.parse(JSON.stringify(day)));
  }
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
  ready() { return this.halted || this.idleDone; }
  coverage() {
    const today = dayKey(this.clock()), kept = `${shiftMonth(today.slice(0, 7), -KEEP_MONTHS)}-01`;
    if (this.halted) return { from: today, wordsFrom: today, ready: true, note: LATER };
    const wordsFrom = this.marker?.wordsFrom || today, first = this.log.entries.length ? dayKey(this.log.entries[0].at) : today;
    let from = this.marker?.estimated ? this.marker.from : first < wordsFrom ? first : wordsFrom;
    if (from < kept) from = kept;
    const reading = !this.idleDone && (!this.marker?.estimated || [...this.log.files.keys()].some(path => this.counted(path) && this.log.wordsOf(path) === undefined));
    return { from, wordsFrom, ready: this.ready(), note: reading ? READING : "" };
  }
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
      for (const ref of this.refs) { try { this.app.workspace.offref(ref); } catch {} }
      this.refs = []; this.listeners.clear(); this.prints.clear(); this.recent.clear(); this.drawings.clear(); this.queue = []; this.busy.clear(); this.terms = [];
    }
  }
}

function open(plugin, log) {
  const stats = new ChangeStats({ app: plugin.app, log, folder: paths.join(log.folder, "stats"), root: plugin.app.vault.adapter?.getBasePath?.() || "", logger: plugin.logger });
  plugin.registerEvent(plugin.app.workspace.on("quit", () => stats.guard(() => stats.finish())));
  plugin.registerDomEvent(window, "pagehide", () => stats.guard(() => { stats.closing = true; stats.finish(); }));
  plugin.register(() => stats.dispose());
  void stats.start();
  return stats;
}

module.exports = { ChangeStats, open, compareFingerprint, compareLines, fingerprint, bodyLines, lineHash, lineFacts, emptyDay, CREATED, DELETED, BY_LOCAL, BY_OUTSIDE, READING, LATER };
