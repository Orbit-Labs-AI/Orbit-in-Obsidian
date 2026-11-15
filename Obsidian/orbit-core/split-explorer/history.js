'use strict';

const { HISTORY_DIR, HISTORY_KEEP_MONTHS, HISTORY_VERSION, UNDOABLE, VAULT_RULES_FILE, PULL_SUPPRESS_MS } = require('./constants');
const { safeVaultPath, safePropertyKey, sameValue, sameLines } = require('./settings-core');
const { splitText, joinText, renameInRules, renameInRuleText } = require('./rules');
const { traceOps, kindAfter, checkOp } = require('./disk-move');
const { getT } = require('./strings-core');

// The file an entry goes to: <store>/<historyPlace>/<YYYY-MM>/<device>.jsonl with store layout 2,
// else .split-explorer-history/<YYYY-MM>-<device>.jsonl.
function historyFile(entry, store = null, historyPlace = 'log/explorer') {
  const month = entry.time.slice(0, 7);
  return store ? `${store}/${historyPlace}/${month}/${entry.device}.jsonl` : `${HISTORY_DIR}/${month}-${entry.device}.jsonl`;
}

// The month and device a history file is for, in either place, or null for another file.
function historyFileInfo(path) {
  const match = /(?:^|\/)(?:(\d{4}-\d{2})-([0-9a-f]{6,16})|(\d{4}-\d{2})\/([0-9a-f]{6,16}))\.jsonl$/.exec(String(path));
  return match ? { month: match[1] ?? match[3], device: match[2] ?? match[4] } : null;
}

// The first month (UTC, as entries are timed) that pruning keeps: HISTORY_KEEP_MONTHS before the month of `date`.
function keptSince(date = new Date(), months = HISTORY_KEEP_MONTHS) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - months, 1)).toISOString().slice(0, 7);
}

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

function namesPath(names, path) {
  const lower = String(path).toLowerCase();
  if (names.has(lower)) return true;
  for (const name of names) if (name.startsWith(`${lower}/`)) return true;
  return false;
}

function buildKey(build) {
  const match = /^(\d+)\.(\d+)\.(\d+)\+(\d{4})\.(\d{2})\.(\d{2})(?:-dev\.(\d+))?$/.exec(String(build ?? '').trim());
  if (!match) return null;
  const release = match[7] === undefined;
  return [...match.slice(1, 7).map(Number), release ? 1 : 0, release ? 0 : Number(match[7])];
}

function buildAtLeast(build, minimum) {
  const a = buildKey(build), b = buildKey(minimum);
  if (!a || !b) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return a[index] > b[index];
  return true;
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

// Direct parent entry IDs referenced by `entry` (Lamport `refs` plus implicit causal targets `undoes`, `before`, `snapshot`).
function parentIdsOf(entry) {
  const refs = [];
  if (Array.isArray(entry?.refs)) {
    for (const id of entry.refs) if (typeof id === 'string' && id && id !== entry.id) refs.push(id);
  }
  for (const field of ['undoes', 'before', 'snapshot']) {
    const id = entry?.[field];
    if (typeof id === 'string' && id && id !== entry.id) refs.push(id);
  }
  return refs;
}

function compareEntries(a, b) {
  if (a.device === b.device && Number.isInteger(a.clock) && Number.isInteger(b.clock) && a.clock !== b.clock) {
    return a.clock < b.clock ? -1 : 1;
  }
  if (a.time !== b.time) return a.time < b.time ? -1 : 1;
  if (a.device === b.device) {
    const sequence = (entry) => entry.sequence ?? Number.parseInt(entry.id.split('-').pop(), 36);
    const difference = sequence(a) - sequence(b);
    if (Number.isFinite(difference) && difference) return difference;
  }
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}

// Causal + timestamp ordering newest first, each once (`SLICE7-03`).
// Honors `refs` / `undoes` / `before` / `snapshot` causal edges first (immune to skewed offline wall clocks) via Kahn's
// topological emission of tips (children before parents), breaking concurrent ties with `compareEntries`.
function sortEntries(entries) {
  const byId = new Map();
  for (const entry of entries) if (entry?.id) byId.set(entry.id, entry);
  if (byId.size <= 1) return [...byId.values()];
  let hasEdges = false;
  const parents = new Map();
  const childCount = new Map();
  for (const id of byId.keys()) childCount.set(id, 0);
  for (const entry of byId.values()) {
    const p = [];
    const seen = new Set();
    for (const ref of parentIdsOf(entry)) {
      if (byId.has(ref) && !seen.has(ref)) {
        seen.add(ref);
        p.push(ref);
        childCount.set(ref, childCount.get(ref) + 1);
        hasEdges = true;
      }
    }
    parents.set(entry.id, p);
  }
  if (!hasEdges) return [...byId.values()].sort((a, b) => compareEntries(b, a));
  const tips = [];
  for (const [id, count] of childCount) if (count === 0) tips.push(byId.get(id));
  const out = [];
  const emitted = new Set();
  const pushSortedTip = () => tips.sort((a, b) => compareEntries(a, b));
  pushSortedTip();
  while (tips.length) {
    const top = tips.pop();
    if (emitted.has(top.id)) continue;
    emitted.add(top.id);
    out.push(top);
    let added = false;
    for (const pid of parents.get(top.id) ?? []) {
      const next = childCount.get(pid) - 1;
      childCount.set(pid, next);
      if (next === 0 && !emitted.has(pid)) {
        tips.push(byId.get(pid));
        added = true;
      }
    }
    if (added) pushSortedTip();
  }
  if (out.length < byId.size) {
    // Graceful fallback if corrupt/crafted refs ever form a cycle: emit remaining entries by compareEntries.
    const rest = [...byId.values()].filter((e) => !emitted.has(e.id)).sort((a, b) => compareEntries(b, a));
    out.push(...rest);
  }
  return out;
}

// Incrementally updates an already-sorted newest-first history cache when a new local entry arrives (`SLICE7-05`).
// Avoids rescanning every JSONL file on disk per edit.
function insertSortedEntry(entries, entry) {
  if (!Array.isArray(entries) || !entry?.id) return sortEntries(entry ? [entry] : []);
  const withoutDup = entries.filter((e) => e.id !== entry.id);
  // Fast path: when the new entry references the current head(s) or is newer than the first item, prepend directly.
  const parents = new Set(parentIdsOf(entry));
  if (withoutDup.length === 0 || (parents.has(withoutDup[0].id) || (!parentIdsOf(withoutDup[0]).includes(entry.id) && compareEntries(entry, withoutDup[0]) > 0))) {
    return [entry, ...withoutDup];
  }
  return sortEntries([entry, ...withoutDup]);
}

// Causal reachability: whether `candidate` causally descends from `target.id` via `refs`/targets.
function isDescendant(candidate, targetId, byId, memo = new Map(), visiting = new Set()) {
  if (!candidate || candidate.id === targetId) return false;
  if (memo.has(candidate.id)) return memo.get(candidate.id);
  if (visiting.has(candidate.id)) return false;
  visiting.add(candidate.id);
  let hit = false;
  for (const pid of parentIdsOf(candidate)) {
    if (pid === targetId) { hit = true; break; }
    const parent = byId?.get(pid);
    if (parent && isDescendant(parent, targetId, byId, memo, visiting)) { hit = true; break; }
  }
  visiting.delete(candidate.id);
  memo.set(candidate.id, hit);
  return hit;
}

function isNewer(entry, than, entries = null) {
  if (!entry || !than || entry.id === than.id) return false;
  const directEntryParents = parentIdsOf(entry);
  if (directEntryParents.includes(than.id)) return true;
  const directThanParents = parentIdsOf(than);
  if (directThanParents.includes(entry.id)) return false;
  if (Array.isArray(entries)) {
    const byId = new Map(entries.map((e) => [e.id, e]));
    if (isDescendant(entry, than.id, byId)) return true;
    if (isDescendant(than, entry.id, byId)) return false;
  }
  return compareEntries(entry, than) > 0;
}

// Returns entries causally or chronologically newer than `than` in newest-first order (`SLICE7-03`).
function entriesNewerThan(entries, than) {
  if (!than) return [];
  const sorted = sortEntries(entries);
  const index = sorted.findIndex((e) => e.id === than.id);
  if (index >= 0) return sorted.slice(0, index);
  const byId = new Map(sorted.map((e) => [e.id, e]));
  const memo = new Map();
  return sorted.filter((entry) => isDescendant(entry, than.id, byId, memo) || (!isDescendant(than, entry.id, byId) && compareEntries(entry, than) > 0));
}

// Whether an incoming synced `rename` event should NOT append another redundant JSONL record (`SLICE7-03`).
function shouldSuppressPulledRename(entries, from, to, nowMs = Date.now(), windowMs = Math.max(PULL_SUPPRESS_MS * 10, 60e3)) {
  if (!Array.isArray(entries) || !from || !to) return false;
  const f = String(from).toLowerCase(), t = String(to).toLowerCase();
  for (const entry of entries) {
    if (!entry) continue;
    const ms = Date.parse(entry.time);
    if (Number.isFinite(ms) && nowMs - ms > windowMs) break;
    if (entry.type === 'rename' && String(entry.from).toLowerCase() === f && String(entry.to).toLowerCase() === t) return true;
    if (Array.isArray(entry.changes) && entry.changes.some((c) => c?.kind === 'path' && String(c.from).toLowerCase() === f && String(c.to).toLowerCase() === t)) return true;
  }
  return false;
}

function undoneIds(entries) {
  const undone = new Set();
  for (const entry of entries) {
    if (entry.type === 'undo' && entry.undoes && !undone.has(entry.id)) undone.add(entry.undoes);
  }
  return undone;
}

function renamedPath(path, from, to) {
  if (path === from) return to;
  if (path.startsWith(`${from}/`)) return to + path.slice(from.length);
  return path;
}

function laterNames(renames) {
  return {
    path: (path) => renames.reduce((current, { from, to }) => renamedPath(current, from, to), path),
    text: (text) => renames.reduce((current, { from, to }) => renameInRuleText(current, from, to) ?? current, text ?? ''),
    lines: (lines) => renames.reduce((current, { from, to }) => renameInRules(current, from, to) ?? current, lines ?? []),
  };
}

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

function compatibleProperty(change, key) {
  return !key || [change.before, change.after].every((value) => value === null
    || value.key.toLowerCase() === key.toLowerCase());
}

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
  const real = (path) => traceOps(ops, path).path ?? null;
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
    const notes = [];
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

function lineCounts(change) {
  const lines = (value) => (Array.isArray(value) ? value : splitText(value)).filter((line) => typeof line === 'string' && line.trim());
  if (!change) return [0, 0];
  const before = lines(change.before), after = lines(change.after);
  return [extraLines(after, before).length, extraLines(before, after).length];
}

function formatList(paths, limit = 3) {
  const shown = paths.slice(0, limit);
  return getT().list(shown, paths.length - shown.length);
}

function formatTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function describeEntry(entry, byId = new Map(), device = null, seen = new Set()) {
  const T = getT();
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
  buildKey,
  buildAtLeast,
  isEntry,
  actionableEntry,
  parseHistory,
  parentIdsOf,
  compareEntries,
  sortEntries,
  insertSortedEntry,
  isNewer,
  entriesNewerThan,
  shouldSuppressPulledRename,
  undoneIds,
  laterNames,
  revertLines,
  revertText,
  planRevert,
  planSnapshot,
  lineCounts,
  formatTime,
  describeEntry,
  renamedPath,
  compatibleProperty,
  formatList,
};
