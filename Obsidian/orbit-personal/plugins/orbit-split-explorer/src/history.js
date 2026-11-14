'use strict';

const { HISTORY_DIR, HISTORY_PLACE, HISTORY_KEEP_MONTHS, HISTORY_VERSION, UNDOABLE, VAULT_RULES_FILE } = require('./constants');
const { safeVaultPath, safePropertyKey, sameLines } = require('./settings');
const { T } = require('./strings');
const { splitText, joinText, renameInRuleText, renameInRules } = require('./rules');
const { traceOps, checkOp, kindAfter } = require('./paths');

// The file an entry goes to: Orbit/data/explorer/<YYYY-MM>/<device>.jsonl when Orbit's folder exists (`store` is its
// path), else .split-explorer-history/<YYYY-MM>-<device>.jsonl.
function historyFile(entry, store = null) {
  const month = entry.time.slice(0, 7);
  return store ? `${store}/${HISTORY_PLACE}/${month}/${entry.device}.jsonl` : `${HISTORY_DIR}/${month}-${entry.device}.jsonl`;
}

// The month and device a history file is for, in either place, or null for another file.
function historyFileInfo(path) {
  const match = /(?:^|\/)(?:(\d{4}-\d{2})-([0-9a-f]{6,16})|(\d{4}-\d{2})\/([0-9a-f]{6,16}))\.jsonl$/.exec(String(path));
  return match ? { month: match[1] ?? match[3], device: match[2] ?? match[4] } : null;
}

// The first month (UTC, as entries are timed) that pruning keeps: HISTORY_KEEP_MONTHS before the month of `date`.
function keptSince(date = new Date()) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - HISTORY_KEEP_MONTHS, 1)).toISOString().slice(0, 7);
}

// The vault paths that entries name, in lower case: items moved or created, changed properties and folders, renames and
// the notes a snapshot recorded a property for (its nulls name nothing). A rename is recorded only when one of them, or
// something inside a renamed folder, is named, because only then does a kept entry need to follow it.
function namedPaths(entries, names = new Set()) {
  const add = (path) => { if (typeof path === 'string' && path) names.add(path.toLowerCase()); };
  for (const entry of entries) {
    add(entry?.from);
    add(entry?.to);
    for (const item of Array.isArray(entry?.items) ? entry.items : []) { add(item?.path); add(item?.to); }
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      add(change?.path); add(change?.from); add(change?.to); add(change?.into);
    }
    const properties = entry?.state?.properties;
    if (properties && typeof properties === 'object') {
      for (const [path, value] of Object.entries(properties)) if (value !== null) add(path);
    }
  }
  return names;
}

// Whether `names` holds `path` or a path inside it.
function namesPath(names, path) {
  const lower = String(path).toLowerCase();
  if (names.has(lower)) return true;
  for (const name of names) if (name.startsWith(`${lower}/`)) return true;
  return false;
}

// An entry as this device writes it: strip any unexpected creator attribution field left in legacy files.
function storedEntry(entry) {
  const copy = { ...entry };
  delete copy.author;
  return copy;
}

function isEntry(entry) {
  return Boolean(entry) && typeof entry === 'object' && Number.isInteger(entry.v) && entry.v >= 1
    && typeof entry.id === 'string' && Boolean(entry.id) && typeof entry.time === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.time)
    && Number.isFinite(Date.parse(entry.time)) && typeof entry.type === 'string'
    && typeof entry.device === 'string' && /^[0-9a-f]{6,16}$/.test(entry.device);
}

const stringLines = (value) => Array.isArray(value) && value.every((line) => typeof line === 'string');
const ruleText = (value) => value === null || typeof value === 'string';
const propertyRecord = (value) => value === null || (value && !Array.isArray(value)
  && safePropertyKey(value.key) && Object.hasOwn(value, 'value'));

// Synced JSON is untrusted data. An incomplete record is display-only, never an empty
// snapshot or an instruction to overwrite a note. Unknown versions form a restore barrier.
function actionableEntry(entry) {
  if (!isEntry(entry) || entry.v !== HISTORY_VERSION) return false;
  if (entry.type === 'rename') return safeVaultPath(entry.from) && safeVaultPath(entry.to);
  if (entry.type === 'snapshot') {
    const state = entry.state;
    return Boolean(state && ruleText(state.vault) && stringLines(state.device)
      && state.properties && typeof state.properties === 'object' && !Array.isArray(state.properties)
      && (state.property === undefined || safePropertyKey(state.property))
      && Object.entries(state.properties).every(([path, value]) => safeVaultPath(path) && propertyRecord(value)));
  }
  if (!UNDOABLE.has(entry.type) && entry.type !== 'undo') return false;
  if (entry.type === 'undo' && (typeof entry.undoes !== 'string' || entry.undoes === entry.id)) return false;
  return Array.isArray(entry.changes) && entry.changes.length > 0 && entry.changes.every((change) => {
    if (!change || typeof change !== 'object') return false;
    if (change.kind === 'vault') return ruleText(change.before) && ruleText(change.after);
    if (change.kind === 'device') return stringLines(change.before) && stringLines(change.after);
    if (change.kind === 'path') return safeVaultPath(change.from) && safeVaultPath(change.to) && typeof change.folder === 'boolean';
    if (change.kind === 'mkdir' || change.kind === 'rmdir') return safeVaultPath(change.path);
    return change.kind === 'property' && safeVaultPath(change.path)
      && propertyRecord(change.before) && propertyRecord(change.after);
  });
}

// The entries a history file holds; lines that cannot be read are skipped.
function parseHistory(text) {
  const entries = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      if (isEntry(entry)) entries.push(entry);
    } catch {
      // A line cut short or edited by hand: leave it out.
    }
  }
  return entries;
}

// Entries newest first, each once.
function sortEntries(entries) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return [...byId.values()].sort((a, b) => compareEntries(b, a));
}

function compareEntries(a, b) {
  if (a.time !== b.time) return a.time < b.time ? -1 : 1;
  if (a.device === b.device) {
    const sequence = (entry) => entry.sequence ?? Number.parseInt(entry.id.split('-').pop(), 36);
    const difference = sequence(a) - sequence(b);
    if (Number.isFinite(difference) && difference) return difference;
  }
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}

function isNewer(entry, than) {
  return compareEntries(entry, than) > 0;
}

// The ids of entries that an undo, not itself undone, has reverted.
function undoneIds(entries) {
  const undone = new Set();
  for (const entry of entries) {                 // newest first
    if (entry.type === 'undo' && entry.undoes && !undone.has(entry.id)) undone.add(entry.undoes);
  }
  return undone;
}

function renamedPath(path, from, to) {
  if (path === from) return to;
  if (path.startsWith(`${from}/`)) return to + path.slice(from.length);
  return path;
}

// Carries paths, rule texts and rule lines through renames, given oldest first.
function laterNames(renames) {
  return {
    path: (path) => renames.reduce((current, { from, to }) => renamedPath(current, from, to), path),
    text: (text) => renames.reduce((current, { from, to }) => renameInRuleText(current, from, to) ?? current, text ?? ''),
    lines: (lines) => renames.reduce((current, { from, to }) => renameInRules(current, from, to) ?? current, lines ?? []),
  };
}

// The lines in `a` that no line in `b` accounts for, counting repeats.
function extraLines(a, b) {
  const counts = new Map();
  for (const line of b) counts.set(line, (counts.get(line) ?? 0) + 1);
  const extra = [];
  for (const line of a) {
    const count = counts.get(line) ?? 0;
    if (count > 0) counts.set(line, count - 1);
    else extra.push(line);
  }
  return extra;
}

// Reverse an ordered edit at its unchanged surrounding lines. Order is semantic (last
// rule wins), so never append removed rules at an arbitrary position. Ambiguous or
// overlapping later edits return null and are left for an explicit restore.
function revertLines(current, before, after) {
  if (sameLines(current, after)) return [...before];
  if (sameLines(current, before)) return [...current];
  let start = 0, end = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  while (end < before.length - start && end < after.length - start
    && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  const removed = after.slice(start, after.length - end);
  const inserted = before.slice(start, before.length - end);
  if (!removed.length && !inserted.length) return [...current];
  const left = start ? after[start - 1] : null;
  const right = end ? after[after.length - end] : null;
  if (!removed.length && left === null && right === null) return null;
  const matches = [];
  for (let index = 0; index <= current.length - removed.length; index++) {
    if (left !== null && current[index - 1] !== left) continue;
    if (right !== null && current[index + removed.length] !== right) continue;
    if (removed.every((line, offset) => current[index + offset] === line)) matches.push(index);
  }
  if (matches.length !== 1) return null;
  const result = [...current];
  result.splice(matches[0], removed.length, ...inserted);
  return result;
}

function revertText(current, before, after) {
  const now = current ?? '';
  if (now === (after ?? '')) return before ?? '';
  const lines = revertLines(splitText(now), splitText(before), splitText(after));
  return lines === null ? null : joinText(lines, now);
}

function sameValue(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function compatibleProperty(change, key) {
  return !key || [change.before, change.after].every((value) => value === null
    || value.key.toLowerCase() === key.toLowerCase());
}

// The changes that turn the current state into `next`.
function diffState(current, next) {
  const changes = [];
  if ((next.vault ?? '') !== (current.vault ?? '')) changes.push({ kind: 'vault', before: current.vault ?? null, after: next.vault ?? '' });
  if (!sameLines(next.device, current.device)) changes.push({ kind: 'device', before: [...current.device], after: [...next.device] });
  for (const [path, value] of next.properties) {
    const now = current.property(path);
    if (now !== undefined && !sameValue(now, value)) changes.push({ kind: 'property', path, before: now, after: value });
  }
  return changes;
}

// Plans undoing the entries whose ids are in `targets`. `entries` holds every entry from
// the oldest target to now, newest first: the targets are undone in that order, and the
// renames among them, and the moves of entries that stay in effect, carry older paths forward.
// `current` describes the vault now: { vault, device, property(path), kind(path) }, where
// property returns undefined for a missing note and kind 'file', 'folder' or null.
// Another device's rules are left to that device. A note whose property changed since is
// skipped, unless `force` is set. Items that a drop moved go back, and folders it created are
// removed if empty; when an item cannot go back safely (it is gone, or something else is where it
// was), nothing is planned and `refused` lists why, with or without `force`. Each entry's changes
// are undone last first, so that paths are read where they were at that point of the change.
function planRevert(entries, targets, current, { device = null, force = false } = {}) {
  if (entries.some((entry) => !actionableEntry(entry))) {
    return { changes: [], skipped: [], blocked: true };
  }
  const renames = [];
  let vault = current.vault ?? '';
  let lines = [...current.device];
  const properties = new Map();
  const skipped = new Map();
  const ops = [], refused = [];
  const kind = typeof current.kind === 'function' ? current.kind : () => null;
  const real = (path) => traceOps(ops, path).path ?? null;   // where a planned path is now
  for (const entry of entries) {
    if (entry.type === 'rename') {
      if (typeof entry.from === 'string' && typeof entry.to === 'string') renames.unshift(entry);
      continue;
    }
    const changes = Array.isArray(entry.changes) ? entry.changes : [];
    if (!targets.has(entry.id)) {
      renames.unshift(...changes.filter((change) => change?.kind === 'path'));
      continue;
    }
    const later = laterNames(renames);
    const notes = [];   // skips and property results, applied in the entry's own order below
    for (const change of [...changes].reverse()) {
      if (change.kind === 'vault') {
        const next = force ? later.text(change.before) : revertText(vault, later.text(change.before), later.text(change.after));
        if (next === null) notes.unshift({ path: VAULT_RULES_FILE, skip: 'changed' });
        else vault = next;
      } else if (change.kind === 'device') {
        if (entry.device === device) {
          const next = force ? later.lines(change.before) : revertLines(lines, later.lines(change.before), later.lines(change.after));
          if (next === null) notes.unshift({ path: 'device rules', skip: 'changed' });
          else lines = next;
        }
      } else if (change.kind === 'property' && typeof change.path === 'string') {
        const planned = later.path(change.path);
        const path = real(planned);
        const now = path === null ? undefined : properties.has(path) ? properties.get(path) : current.property(path);
        if (now === undefined) notes.unshift({ path: path ?? planned, skip: 'missing' });
        else if (!compatibleProperty(change, current.key) || (!force && !sameValue(now, change.after))) notes.unshift({ path, skip: 'changed' });
        else notes.unshift({ path, value: change.before ?? null });
      } else if (change.kind === 'path') {
        const op = { kind: 'path', from: later.path(change.to), to: later.path(change.from), folder: change.folder };
        const reason = checkOp(ops, op, kind);
        if (reason) refused.push({ path: op.from, reason });
        else ops.push(op);
      } else if (change.kind === 'mkdir') {
        const path = later.path(change.path);
        if (kindAfter(ops, path, kind) === 'folder') ops.push({ kind: 'rmdir', path });
      } else if (change.kind === 'rmdir') {
        const op = { kind: 'mkdir', path: later.path(change.path) };
        const reason = checkOp(ops, op, kind);
        if (reason && reason !== 'present') refused.push({ path: op.path, reason });
        else if (!reason) ops.push(op);
      }
    }
    for (const note of notes) {
      if (note.skip) skipped.set(note.path, note.skip);
      else if (note.path) {
        properties.set(note.path, note.value);
        skipped.delete(note.path);
      }
    }
  }
  if (refused.length) return { changes: [], skipped: [...skipped].map(([path, reason]) => ({ path, reason })), refused };
  return {
    changes: diffState(current, { vault, device: lines, properties }),
    skipped: [...skipped].map(([path, reason]) => ({ path, reason })),
    ...(ops.length ? { ops } : {}),
  };
}

// Plans going back to a saved split: this vault's rules as they were, this device's rules
// when this device saved it, and each note's property as it was; notes that had none lose
// theirs. `renames` are the renames since, oldest first; `current.notes()` lists the notes
// that have the property now.
function planSnapshot(snapshot, renames, current, { device = null } = {}) {
  const move = (entry) => (entry?.kind === 'path' ? safeVaultPath(entry.from) && safeVaultPath(entry.to) : actionableEntry(entry));
  if (!actionableEntry(snapshot) || renames.some((entry) => !move(entry))) {
    return { changes: [], skipped: [], blocked: true };
  }
  const later = laterNames(renames);
  const state = snapshot.state;
  if (current.key && state.property && current.key.toLowerCase() !== state.property.toLowerCase()) {
    return { changes: [], skipped: [], blocked: true };
  }
  const properties = new Map();
  // Explicit nulls distinguish observed notes without a property from notes this device
  // never indexed. A sparse snapshot restores only its explicitly recorded paths.
  const wanted = new Map(Object.entries(state.properties).map(([path, value]) => [later.path(path), value]));
  const skipped = [];
  for (const [path, value] of wanted) {
    if (current.property(path) === undefined) skipped.push({ path, reason: 'missing' });
    else if (!compatibleProperty({ before: value, after: null }, current.key)) skipped.push({ path, reason: 'changed' });
    else properties.set(path, value);
  }
  const lines = snapshot.device === device && Array.isArray(state.device) ? later.lines(state.device) : [...current.device];
  return { changes: diffState(current, { vault: later.text(state.vault), device: lines, properties }), skipped };
}

// How many lines a rules change added and removed, blank lines aside.
function lineCounts(change) {
  const lines = (value) => (Array.isArray(value) ? value : splitText(value)).filter((line) => typeof line === 'string' && line.trim());
  if (!change) return [0, 0];
  const before = lines(change.before), after = lines(change.after);
  return [extraLines(after, before).length, extraLines(before, after).length];
}

function formatList(paths, limit = 3) {
  const shown = paths.slice(0, limit);
  return T.list(shown, paths.length - shown.length);
}

// A date and time in the local time zone, as 2026-10-18 14:03.
function formatTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// A one-line description of an entry, in the reader's language.
function describeEntry(entry, byId = new Map(), device = null, seen = new Set()) {
  const text = T.entry;
  if (seen.has(entry.id)) return text.unknown;
  seen.add(entry.id);
  const items = () => formatList((Array.isArray(entry.items) ? entry.items : []).filter((item) => typeof item?.path === 'string').map((item) => item.path));
  if (entry.v > HISTORY_VERSION) return text.unknown;
  switch (entry.type) {
    case 'move': return text.move(T.section[entry.section] ?? entry.section, items());
    case 'create': return text.create(T.section[entry.section] ?? entry.section, items());
    case 'fold': {
      if (entry.as === 'audit') return entry.record === false ? text.unaudit(items()) : text.audit(items());
      return entry.record === false ? text.unfold(items()) : text.fold(items());
    }
    case 'drop': return entry.archive ? text.archive(items()) : text.drop(entry.target || T.vaultRoot, items());
    case 'rules': {
      const change = (Array.isArray(entry.changes) ? entry.changes : []).find((item) => item && (item.kind === 'vault' || item.kind === 'device'));
      const [added, removed] = lineCounts(change);
      return change?.kind === 'device' ? text.deviceRules(entry.device === device, added, removed) : text.vaultRules(added, removed);
    }
    case 'share': return text.share;
    case 'resolve': return text.resolve;
    case 'undo': {
      // Undoing an undo applies the change again.
      const target = byId.get(entry.undoes);
      if (target?.type === 'undo') {
        const original = byId.get(target.undoes);
        return text.redo(original ? describeEntry(original, byId, device, seen) : null);
      }
      return text.undo(target ? describeEntry(target, byId, device, seen) : null);
    }
    case 'restore': {
      if (entry.snapshot) return text.restoreSnapshot(byId.get(entry.snapshot)?.name ?? null);
      const target = byId.get(entry.before);
      return text.restoreBefore(target ? formatTime(target.time) : null);
    }
    case 'snapshot': return entry.auto === 'first' ? text.first : text.snapshot(entry.name ?? null);
    case 'rename': return text.rename(entry.from, entry.to);
    default: return text.unknown;
  }
}

module.exports = {
  historyFile,
  historyFileInfo,
  keptSince,
  namedPaths,
  namesPath,
  storedEntry,
  isEntry,
  actionableEntry,
  parseHistory,
  sortEntries,
  compareEntries,
  isNewer,
  undoneIds,
  renamedPath,
  laterNames,
  extraLines,
  revertLines,
  revertText,
  sameValue,
  compatibleProperty,
  diffState,
  planRevert,
  planSnapshot,
  lineCounts,
  formatList,
  formatTime,
  describeEntry,
};
