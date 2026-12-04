"use strict";

const DECLARATION_VERSION = 1;
const DECLARATION_FILE = "registries.json";
const FORMATS = Object.freeze({
  "teamhub-attachments": Object.freeze({ rows: "assets", path: "path", names: "original_names", notes: "related_notes", bytes: "bytes" }),
});
const DEFAULT_EXCLUDED = Object.freeze(["Archive", "私有", "系统/私有"]);
const RETENTION_DAYS = 30;
const MAX_REGISTRIES = 8;
const MAX_ROWS = 100000;
const MAX_TEXT = 33554432;
const MAX_STEPS = 32;
const FINDING_SAMPLE = 5;
const ID = /^[a-z][a-z0-9-]{0,31}$/;
const CONTROL = /[\x00-\x1f\x7f]/;
const PY_SPACE = "\t\n\x0b\x0c\r\x1c\x1d\x1e\x1f \x85\xa0\u{1680}\u{2000}\u{2001}\u{2002}\u{2003}\u{2004}\u{2005}\u{2006}\u{2007}\u{2008}\u{2009}\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}";
const DESTINATION_START = new RegExp("\\]\\([" + PY_SPACE + "]*", "g");
const ANGLE_DESTINATION = /<([^>\n]+)>/y;
const ASCII_PUNCTUATION = "!\"#$%&'()*+,-./:;<=>?@[\\]^_\x60{|}~";
const SCHEME_CHARS = /^[A-Za-z0-9+\-.]+$/;
const URL_STRIP = /^[\x00-\x20]+/;

const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isSpace = character => PY_SPACE.includes(character);
const lower = value => String(value).toLowerCase();
const nameOf = path => String(path).split("/").at(-1) || "";
const parentOf = path => { const at = String(path).lastIndexOf("/"); return at < 0 ? "" : String(path).slice(0, at); };

function safeRelative(path) {
  return typeof path === "string" && path.length > 0 && path.length <= 1024 && !CONTROL.test(path) && !path.startsWith("/")
    && !path.includes("\\") && path.split("/").every(part => part && part !== "." && part !== ".." && !part.startsWith("."));
}

function within(path, folder) {
  if (typeof path !== "string" || typeof folder !== "string" || !folder) return false;
  const a = lower(path), b = lower(folder);
  return a === b || a.startsWith(b + "/");
}

function codePointCompare(a, b) {
  const left = String(a), right = String(b);
  let i = 0, j = 0;
  while (i < left.length && j < right.length) {
    const x = left.codePointAt(i), y = right.codePointAt(j);
    if (x !== y) return x < y ? -1 : 1;
    i += x > 0xffff ? 2 : 1;
    j += y > 0xffff ? 2 : 1;
  }
  const restLeft = left.length - i, restRight = right.length - j;
  return restLeft === restRight ? 0 : restLeft < restRight ? -1 : 1;
}

function compareParts(a, b) {
  const left = String(a).split("/"), right = String(b).split("/");
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const order = codePointCompare(left[index], right[index]);
    if (order) return order;
  }
  return left.length - right.length;
}

function parseDeclarations(text) {
  const out = { version: DECLARATION_VERSION, registries: [], retentionDays: RETENTION_DAYS, errors: [] };
  if (typeof text !== "string" || !text.trim()) return out;
  let data = null;
  try { data = JSON.parse(text); } catch { out.errors.push("not JSON"); return out; }
  if (!plain(data) || data.version !== DECLARATION_VERSION) { out.errors.push("version is not 1"); return out; }
  if (data.archive !== undefined) {
    const days = plain(data.archive) ? data.archive.retentionDays : undefined;
    if (Number.isInteger(days) && days >= 1 && days <= 3650) out.retentionDays = days;
    else out.errors.push("archive.retentionDays is a whole number of days from 1 to 3650");
  }
  const list = Array.isArray(data.registries) ? data.registries : [];
  if (!Array.isArray(data.registries)) out.errors.push("registries is a list");
  const ids = new Set();
  for (const entry of list.slice(0, MAX_REGISTRIES)) {
    const problem = registryProblem(entry, ids);
    if (problem) { out.errors.push(problem); continue; }
    ids.add(entry.id);
    out.registries.push(Object.freeze({
      id: entry.id, path: entry.path, format: entry.format, files: entry.files || parentOf(entry.path),
      excluded: Object.freeze([...(entry.excluded || DEFAULT_EXCLUDED)]),
    }));
  }
  if (list.length > MAX_REGISTRIES) out.errors.push("at most " + MAX_REGISTRIES + " registries");
  return out;
}

function registryProblem(entry, ids) {
  if (!plain(entry)) return "a registry is an object";
  const unknown = Object.keys(entry).filter(key => !["id", "path", "format", "files", "excluded"].includes(key));
  if (unknown.length) return "unknown keys in a registry: " + unknown.join(", ");
  if (typeof entry.id !== "string" || !ID.test(entry.id) || ids.has(entry.id)) return "a registry needs a unique id of lowercase letters, digits and dashes";
  if (!safeRelative(entry.path) || !/\.json$/i.test(entry.path)) return entry.id + ": path is a vault path of a .json file outside hidden folders";
  if (!Object.hasOwn(FORMATS, entry.format)) return entry.id + ": unknown format";
  if (entry.files !== undefined && !safeRelative(entry.files)) return entry.id + ": files is a vault folder";
  if (!parentOf(entry.path) || !within(entry.path, entry.files === undefined ? parentOf(entry.path) : entry.files)) return entry.id + ": the registry file lies inside the folder it covers";
  if (entry.excluded !== undefined && (!Array.isArray(entry.excluded) || entry.excluded.length > 16 || entry.excluded.some(folder => !safeRelative(folder)))) return entry.id + ": excluded is a list of vault folders";
  return "";
}

function serialize(manifest) {
  return JSON.stringify(manifest, null, 2) + "\n";
}

function parseManifest(text, spec) {
  if (typeof text !== "string" || text.length > MAX_TEXT) throw new Error("the registry file is missing or too large");
  const data = JSON.parse(text);
  const format = FORMATS[spec?.format];
  if (!format) throw new Error("unknown registry format");
  if (!plain(data) || !Array.isArray(data[format.rows])) throw new Error("the registry has no " + format.rows + " list");
  if (data[format.rows].length > MAX_ROWS) throw new Error("the registry has too many rows");
  return data;
}

function excludedPath(path, spec) {
  return (spec?.excluded || DEFAULT_EXCLUDED).some(folder => within(path, folder));
}

function countedNote(path, spec, { exists = () => true, configDir = ".obsidian" } = {}) {
  return typeof path === "string" && path.endsWith(".md") && !within(path, configDir) && !excludedPath(path, spec) && !within(path, spec.files) && exists(path);
}

function bareDestination(text, start) {
  const characters = [];
  let depth = 0, index = start;
  while (index < text.length) {
    const character = text[index];
    if (isSpace(character)) break;
    if (character === "\\" && index + 1 < text.length && ASCII_PUNCTUATION.includes(text[index + 1])) { characters.push(text[index + 1]); index += 2; continue; }
    if (character === "(") depth++;
    else if (character === ")") { if (!depth) break; depth--; }
    characters.push(character);
    index++;
  }
  const closed = index < text.length && ") \t".includes(text[index]);
  if (depth || (text.slice(start, index).includes("(") && !closed)) {
    let end = start;
    while (end < text.length && !isSpace(text[end]) && text[end] !== ")") end++;
    return [text.slice(start, end), end];
  }
  return [characters.join(""), index];
}

function markdownTargets(text) {
  const out = [];
  const source = typeof text === "string" ? text : "";
  const starts = new RegExp(DESTINATION_START.source, "g");
  const angle = new RegExp(ANGLE_DESTINATION.source, "y");
  let position = 0;
  for (;;) {
    starts.lastIndex = position;
    const match = starts.exec(source);
    if (!match) return out;
    const after = match.index + match[0].length;
    angle.lastIndex = after;
    const found = angle.exec(source);
    const [target, end] = found ? [found[1], angle.lastIndex] : bareDestination(source, after);
    if (target) { out.push(target); position = end; }
    else position = match.index + 1;
  }
}

function unquote(text) {
  if (!text.includes("%")) return text;
  return text.replace(/(?:%[0-9A-Fa-f]{2})+/g, run => {
    const bytes = new Uint8Array(run.length / 3);
    for (let index = 0; index < bytes.length; index++) bytes[index] = parseInt(run.slice(index * 3 + 1, index * 3 + 3), 16);
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  });
}

function localPath(target) {
  if (typeof target !== "string" || target.includes("{{") || target.includes("<%")) return "";
  let url = target.replace(URL_STRIP, "").replace(/[\t\r\n]/g, "");
  const colon = url.indexOf(":");
  if (colon > 0 && /^[A-Za-z]$/.test(url[0]) && SCHEME_CHARS.test(url.slice(0, colon))) return "";
  if (url.startsWith("//")) return "";
  const hash = url.indexOf("#");
  if (hash >= 0) url = url.slice(0, hash);
  const query = url.indexOf("?");
  if (query >= 0) url = url.slice(0, query);
  return url ? unquote(url) : "";
}

function resolveFrom(note, path) {
  if (typeof path !== "string" || !path || path.startsWith("/")) return "";
  const parts = String(note).split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { if (!parts.length) return ""; parts.pop(); continue; }
    parts.push(part);
  }
  return parts.join("/");
}

function noteTargets(note, text) {
  const out = new Set();
  for (const target of markdownTargets(text)) {
    const path = localPath(target);
    const resolved = path ? resolveFrom(note, path) : "";
    if (resolved) out.add(lower(resolved));
  }
  return out;
}

function sortedNotes(list) {
  return [...new Set(list)].sort(codePointCompare);
}

function sameList(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => value === b[index]);
}

function planRegistry(manifest, spec, facts = {}) {
  const format = FORMATS[spec.format];
  const exists = typeof facts.exists === "function" ? facts.exists : () => false;
  const size = typeof facts.size === "function" ? facts.size : () => null;
  const forward = typeof facts.forward === "function" ? facts.forward : () => "";
  const removed = typeof facts.removed === "function" ? facts.removed : () => false;
  const counted = typeof facts.counted === "function" ? facts.counted : () => false;
  const noteForward = typeof facts.noteForward === "function" ? facts.noteForward : () => "";
  const parsed = facts.parsed instanceof Map ? facts.parsed : new Map();
  const rows = manifest[format.rows];
  const registered = new Set(rows.filter(row => plain(row) && typeof row[format.path] === "string").map(row => lower(row[format.path])));
  const changes = [], dropped = [], findings = [], next = [];
  const missing = [], history = [], sized = [];
  for (const row of rows) {
    if (!plain(row) || typeof row[format.path] !== "string") { next.push(row); continue; }
    const before = row[format.path];
    let path = before;
    if (!exists(before)) {
      const target = forward(before);
      const free = Boolean(target) && !registered.has(lower(target));
      const fits = free && exists(target) && (size(target) === null || !Number.isInteger(row[format.bytes]) || size(target) === row[format.bytes]);
      if (fits) { path = target; registered.add(lower(target)); }
      else if (removed(before)) { dropped.push(row); continue; }
      else (excludedPath(before, spec) ? history : missing).push(before);
    } else {
      const bytes = size(before);
      if (bytes !== null && Number.isInteger(row[format.bytes]) && bytes !== row[format.bytes]) sized.push(before);
    }
    const out = { ...row, [format.path]: path };
    if (path !== before && Array.isArray(row[format.names])) {
      const names = [...row[format.names]];
      for (const name of [nameOf(before), nameOf(path)]) if (!names.includes(name)) names.push(name);
      out[format.names] = names;
    }
    if (Array.isArray(row[format.notes])) {
      const keep = [];
      for (const note of row[format.notes]) {
        if (typeof note !== "string" || parsed.has(note)) continue;
        if (counted(note)) { keep.push(note); continue; }
        const moved = noteForward(note);
        if (moved && moved !== note && counted(moved) && !parsed.has(moved)) keep.push(moved);
      }
      const key = lower(path);
      for (const [note, targets] of parsed) if (counted(note) && targets.has(key)) keep.push(note);
      out[format.notes] = sortedNotes(keep);
    }
    const change = {};
    if (path !== before) change.path = [before, path];
    if (Array.isArray(row[format.names]) && !sameList(out[format.names], row[format.names])) change.names = [row[format.names], out[format.names]];
    if (Array.isArray(row[format.notes]) && !sameList(out[format.notes], row[format.notes])) change.notes = [row[format.notes], out[format.notes]];
    if (Object.keys(change).length) changes.push({ row: before, ...change });
    next.push(out);
  }
  next.sort((a, b) => plain(a) && plain(b) && typeof a[format.path] === "string" && typeof b[format.path] === "string" ? compareParts(a[format.path], b[format.path]) : 0);
  const kept = rows.filter(row => !dropped.includes(row));
  const reordered = kept.length === next.length && !kept.every((row, index) => !plain(row) || !plain(next[index]) || row[format.path] === next[index][format.path] || changes.some(change => change.row === row[format.path]));
  const unregistered = (Array.isArray(facts.files) ? facts.files : []).filter(path => !registered.has(lower(path)) && lower(path) !== lower(spec.path) && !path.endsWith(".md") && !path.split("/").some(part => part.startsWith(".")));
  const sample = list => list.slice(0, FINDING_SAMPLE);
  if (missing.length) findings.push({ type: "registry-missing", registry: spec.id, count: missing.length, paths: sample(missing), written: "person" });
  if (sized.length) findings.push({ type: "registry-changed", registry: spec.id, count: sized.length, paths: sample(sized), written: "person" });
  if (unregistered.length) findings.push({ type: "registry-unregistered", registry: spec.id, count: unregistered.length, paths: sample(unregistered), written: "person" });
  if (history.length) findings.push({ type: "registry-history", registry: spec.id, count: history.length, paths: sample(history), written: "derived" });
  const result = { ...manifest, [format.rows]: next };
  return { manifest: result, changed: changes.length > 0 || dropped.length > 0 || reordered, changes, dropped, findings };
}

function movesOfOperations(operations) {
  const list = (Array.isArray(operations) ? operations : []).filter(op => op && (op.state === "applied" || op.state === "partial"))
    .slice().sort((a, b) => String(a.at).localeCompare(String(b.at)) || String(a.id).localeCompare(String(b.id)));
  const byId = new Map(list.map(op => [op.id, op]));
  const moves = [];
  for (const op of list) {
    if (op.action === "archive") {
      for (const doc of op.documents || []) if (doc.to && doc.to !== doc.path) moves.push({ from: doc.path, to: doc.to, at: op.at, op: op.id });
      for (const entry of op.attachments || []) if (entry.choice === "archive" && entry.done && entry.to) moves.push({ from: entry.path, to: entry.to, at: op.at, op: op.id });
    } else if (op.action === "restore") {
      for (const id of op.restores || []) {
        const origin = byId.get(id);
        if (!origin) continue;
        const back = new Set((op.documents || []).map(doc => doc.path));
        for (const doc of origin.documents || []) if (doc.to && back.has(doc.path)) moves.push({ from: doc.to, to: doc.path, at: op.at, op: op.id });
      }
      for (const entry of op.attachments || []) if (entry.to && entry.done) moves.push({ from: entry.to, to: entry.path, at: op.at, op: op.id });
    }
  }
  return moves;
}

function removalsOfOperations(operations) {
  const out = new Set();
  for (const op of Array.isArray(operations) ? operations : []) {
    if (!op || op.action !== "delete" || !(op.state === "applied" || op.state === "partial")) continue;
    for (const entry of op.attachments || []) if (entry.choice === "delete" && entry.done) out.add(lower(entry.path));
  }
  return out;
}

function forwarder(moves) {
  const list = (Array.isArray(moves) ? moves : []).filter(entry => entry && typeof entry.from === "string" && typeof entry.to === "string" && entry.from && entry.to && lower(entry.from) !== lower(entry.to))
    .slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return path => {
    let current = path, index = 0, steps = 0;
    while (index < list.length && steps < MAX_STEPS) {
      const at = list.findIndex((entry, position) => position >= index && (lower(entry.from) === lower(current) || within(current, entry.from)));
      if (at < 0) break;
      const move = list[at];
      current = lower(move.from) === lower(current) ? move.to : move.to + current.slice(move.from.length);
      index = at + 1;
      steps++;
    }
    return current === path ? "" : current;
  };
}

function expiredBatches(operations, { now = Date.now(), retentionDays = RETENTION_DAYS, exists = () => false, reverted = new Set() } = {}) {
  const out = [];
  for (const op of Array.isArray(operations) ? operations : []) {
    if (!op || op.action !== "archive" || reverted.has(op.id) || !(op.state === "applied" || op.state === "partial")) continue;
    const age = now - Date.parse(op.at);
    if (!(age > retentionDays * 86400000)) continue;
    const left = (op.documents || []).filter(doc => doc.to && exists(doc.to)).map(doc => doc.to);
    if (left.length) out.push({ operation: op.id, at: op.at, actor: op.actor, days: Math.floor(age / 86400000), paths: left.slice(0, FINDING_SAMPLE), count: left.length });
  }
  return out;
}

module.exports = {
  DECLARATION_VERSION, DECLARATION_FILE, FORMATS, DEFAULT_EXCLUDED, RETENTION_DAYS,
  parseDeclarations, parseManifest, serialize, planRegistry, countedNote, excludedPath, noteTargets, markdownTargets, localPath, resolveFrom,
  codePointCompare, compareParts, movesOfOperations, removalsOfOperations, forwarder, expiredBatches, within,
};
