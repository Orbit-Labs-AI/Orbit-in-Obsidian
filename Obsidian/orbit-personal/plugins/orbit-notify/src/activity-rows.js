"use strict";

const TYPES = Object.freeze([
  ["created", "pages", "file-plus"], ["edited", "pages", "file-pen-line"], ["moved", "pages", "file-symlink"], ["deleted", "pages", "file-x"], ["attachment", "pages", "paperclip"],
  ["task", "tasks", "list-plus"], ["completed", "tasks", "circle-check"],
  ["review", "reviews", "eye"], ["approved", "reviews", "badge-check"], ["changes", "reviews", "file-warning"],
]);
const TYPE_IDS = Object.freeze(TYPES.map(([id]) => id)), HIDDEN_TYPES = Object.freeze(["moved"]), SECTIONS = Object.freeze(["pages", "tasks", "reviews"]);
const BULK_MIN = 5, BULK_MS = 10 * 60000;
const GENERIC = /^(?:answers?|readme|index|untitled|notes?|未命名|无标题)(?:[\s_-]*\d+)?$/iu;
const PAGE_TYPES = new Set(["created", "edited", "moved", "deleted"]);
const TASKS = "\u0001tasks";

const isMarkdown = path => /\.md$/i.test(String(path || ""));
const basename = path => String(path || "").split("/").at(-1).replace(/\.md$/i, "");
const parentOf = path => { const value = String(path || ""), at = value.lastIndexOf("/"); return at < 0 ? "" : value.slice(0, at); };
const areaOf = path => { const value = String(path || ""), at = value.indexOf("/"); return at < 0 ? "" : value.slice(0, at); };
const isGeneric = name => GENERIC.test(String(name || "").trim());
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;
const units = text => [...String(text || "")].reduce((sum, char) => sum + (WIDE.test(char) ? 2 : 1), 0);
function tail(text, max) {
  const value = String(text || "");
  if (units(value) <= max) return value;
  const chars = [...value];
  let width = 1, start = chars.length;
  while (start > 0 && width + units(chars[start - 1]) <= max) { width += units(chars[start - 1]); start--; }
  return `…${chars.slice(start).join("")}`;
}
function commonFolder(folders) {
  const lists = (folders || []).map(folder => String(folder || "").split("/").filter(Boolean));
  if (!lists.length) return "";
  const shared = [];
  for (let index = 0; lists.every(parts => index < parts.length && parts[index] === lists[0][index]); index++) shared.push(lists[0][index]);
  return shared.join("/");
}
function folderLabel(folder, max = 22) {
  const parts = String(folder || "").split("/").filter(Boolean);
  if (!parts.length) return "";
  const two = parts.slice(-2).join(" / ");
  return parts.length > 1 && units(two) <= max ? two : tail(parts.at(-1), max);
}

class PathIndex {
  constructor() { this.byPath = new Map(); }
  add(path, item) {
    const items = this.byPath.get(path);
    if (items) items.add(item); else this.byPath.set(path, new Set([item]));
  }
  remove(path, item) {
    const items = this.byPath.get(path);
    if (!items?.delete(item) || items.size) return;
    this.byPath.delete(path);
  }
  take(path) {
    const items = this.byPath.get(path);
    this.byPath.delete(path);
    return items ? [...items] : [];
  }
}
function pageRows(entries) {
  const rows = new Map(), keysAt = new PathIndex(), key = (source, path) => `${source}\u0000${path}`;
  for (const entry of entries || []) {
    for (const [code, path, from] of entry.changes || []) {
      if (!["A", "M", "D", "R"].includes(code) || !(isMarkdown(path) || (code === "R" && isMarkdown(from)))) continue;
      const renamed = code === "R" && from !== path;
      if (renamed) {
        for (const id of keysAt.take(from)) {
          const row = rows.get(id), next = key(row.source, path);
          rows.delete(id); row.path = path; rows.set(next, row); keysAt.add(path, next);
        }
      }
      let row = rows.get(key(entry.source, path));
      if (!row) {
        row = { source: entry.source, path, start: renamed ? from : path, created: code === "A", deleted: false, renamed: false, edits: 0, first: entry.at, at: 0, entries: [] };
        rows.set(key(entry.source, path), row); keysAt.add(path, key(entry.source, path));
      } else if (code === "A") { row.deleted = false; row.edits++; }
      row.at = Math.max(row.at, entry.at); row.entries.push(entry.id);
      if (code === "M") row.edits++;
      if (code === "D") row.deleted = true;
      if (renamed) row.renamed = true;
    }
  }
  return [...rows.values()].filter(row => !(row.created && row.deleted))
    .map(row => ({ ...row, action: row.deleted ? "deleted" : row.created ? "created" : row.edits ? "edited" : "moved" }));
}
function placeRows(rows, { exists, shown = () => true }) {
  const out = [];
  for (const row of rows || []) {
    if (row.action === "deleted") { if (!exists(row.path) && shown(row.path)) out.push({ ...row, type: "deleted" }); continue; }
    if (!exists(row.path) || !shown(row.path)) continue;
    out.push({ ...row, type: row.action, ...(row.renamed && row.start !== row.path ? { from: row.start } : {}) });
  }
  return out;
}
function movedRows(at, from, path) {
  for (const row of at.take(from)) { row.path = path; at.add(path, row); }
}
function keepRow(rows, at, key, row) {
  const replaced = rows.get(key);
  if (replaced) at.remove(replaced.path, replaced);
  rows.set(key, row); at.add(row.path, row);
}
function attachmentRows(entries, { exists, shown = () => true }) {
  const rows = new Map(), at = new PathIndex();
  for (const entry of entries || []) {
    for (const [code, path, from] of entry.changes || []) {
      if (code === "A" && !isMarkdown(path)) keepRow(rows, at, `${entry.source}\u0000${path}`, { source: entry.source, path, at: entry.at });
      else if (code === "R" && !isMarkdown(path) && from !== path) movedRows(at, from, path);
    }
  }
  return [...rows.values()].filter(row => exists(row.path) && shown(row.path)).map(row => ({ ...row, type: "attachment" }));
}
function taskRows(entries) {
  const rows = new Map();
  for (const entry of entries || []) {
    for (const [code, id, step] of entry.changes || []) {
      if (code === "T") rows.set(`${entry.source}\u0000${id}\u0000${step}`, { type: step === "completed" ? "completed" : "task", source: entry.source, at: entry.at, id });
    }
  }
  return [...rows.values()];
}
function reviewRows(entries) {
  const rows = new Map(), at = new PathIndex();
  for (const entry of entries || []) {
    for (const [code, path, extra] of entry.changes || []) {
      if (code === "V") keepRow(rows, at, `${entry.source}\u0000${path}\u0000${extra}`, { type: extra === "requested" ? "review" : extra, source: entry.source, at: entry.at, path });
      else if (code === "R" && isMarkdown(path) && extra !== path) movedRows(at, extra, path);
    }
  }
  return [...rows.values()];
}

function passes(event, { sources = [], hidden = HIDDEN_TYPES, query = "", text = () => "" } = {}) {
  if (sources.length && !sources.includes(event.source)) return false;
  const types = event.type === "edited" && event.renamed ? ["edited", "moved"] : [event.type];
  if (types.every(type => hidden.includes(type))) return false;
  const needle = String(query || "").trim().toLocaleLowerCase();
  return !needle || String(text(event) || "").toLocaleLowerCase().includes(needle);
}

function bulkGroups(rows, action) {
  const time = row => (action === "created" ? row.first || row.at : row.at), clusters = [];
  for (const row of [...rows].sort((a, b) => time(a) - time(b))) {
    const shared = clusters.find(cluster => row.entries?.some(id => cluster.entries.has(id))), last = clusters.at(-1);
    const cluster = shared || (last && time(row) - last.start <= BULK_MS ? last : null);
    if (cluster) { cluster.rows.push(row); for (const id of row.entries || []) cluster.entries.add(id); }
    else clusters.push({ start: time(row), rows: [row], entries: new Set(row.entries || []) });
  }
  const groups = [], singles = [];
  for (const cluster of clusters) {
    if (cluster.rows.length < BULK_MIN) { singles.push(...cluster.rows); continue; }
    const left = new Set(cluster.rows), folders = new Map();
    for (const row of cluster.rows) {
      const parts = parentOf(row.path).split("/").filter(Boolean);
      for (let depth = parts.length; depth >= 1; depth--) { const folder = parts.slice(0, depth).join("/"); if (!folders.has(folder)) folders.set(folder, []); folders.get(folder).push(row); }
    }
    const deepest = [...folders].sort((a, b) => b[0].split("/").length - a[0].split("/").length || a[0].localeCompare(b[0]));
    for (const [folder, inside] of deepest) {
      const free = inside.filter(row => left.has(row));
      if (free.length < BULK_MIN) continue;
      for (const row of free) left.delete(row);
      groups.push({ folder, rows: free });
    }
    singles.push(...left);
  }
  return { groups, singles };
}

const newest = (a, b) => b.at - a.at || String(a.key || a.path || a.id || "").localeCompare(String(b.key || b.path || b.id || ""));
function aggregate(events) {
  const rows = [], deletions = new Map(), attachments = new Map(), bulk = new Map();
  const add = (map, key, event) => { if (!map.has(key)) map.set(key, []); map.get(key).push(event); };
  for (const event of events || []) {
    if (event.type === "deleted") add(deletions, event.source, event);
    else if (event.type === "attachment") add(attachments, `${event.source}\u0000${parentOf(event.path)}`, event);
    else if (event.type === "created" || (event.type === "edited" && !event.renamed)) add(bulk, `${event.type}\u0000${event.source}`, event);
    else rows.push(event);
  }
  for (const [key, list] of bulk) {
    const action = key.slice(0, key.indexOf("\u0000")), { groups, singles } = bulkGroups(list, action);
    rows.push(...singles);
    for (const group of groups) rows.push({ type: "files", action, source: group.rows[0].source, folder: group.folder, items: group.rows, at: Math.max(...group.rows.map(row => row.at)) });
  }
  for (const list of deletions.values()) {
    rows.push(list.length === 1 ? list[0] : { type: "deleted", source: list[0].source, folder: commonFolder(list.map(row => parentOf(row.path))), items: list, at: Math.max(...list.map(row => row.at)) });
  }
  for (const list of attachments.values()) rows.push({ type: "attachment", source: list[0].source, folder: parentOf(list[0].path), items: list, at: Math.max(...list.map(row => row.at)) });
  const keyed = new Set();
  return rows.map(event => {
    const row = { ...event, ...(event.items ? { items: [...event.items].sort(newest) } : {}) };
    const target = row.items ? row.folder ?? "" : row.path || row.id || "", base = `${row.type}:${row.action || ""}:${row.source || ""}:${target}`;
    let key = base;
    for (let n = 2; keyed.has(key); n++) key = `${base}:${n}`;
    keyed.add(key);
    row.key = key;
    row.area = row.type === "task" || row.type === "completed" ? TASKS : areaOf(row.items ? `${row.folder}/` : row.path);
    return row;
  }).sort(newest);
}

function repeatedNames(rows) {
  const paths = new Map();
  const add = path => { if (!path) return; const name = basename(path).toLocaleLowerCase(); if (!paths.has(name)) paths.set(name, new Set()); paths.get(name).add(path); };
  for (const row of rows || []) { if (PAGE_TYPES.has(row.type) && !row.items) add(row.path); for (const item of row.items || []) add(item.path); }
  return new Set([...paths].filter(([, set]) => set.size > 1).map(([name]) => name));
}
function pageTitle(path, repeated = new Set()) {
  const name = basename(path);
  if (!isGeneric(name) && !repeated.has(name.toLocaleLowerCase())) return name;
  const parent = parentOf(path).split("/").at(-1);
  return parent ? `${tail(parent, 16)} / ${name}` : name;
}

function dayKey(at) {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function groupKey(row, grouping) {
  if (grouping === "source") return `source:${row.source || ""}`;
  if (grouping === "folder") return `folder:${row.area ?? ""}`;
  return `day:${dayKey(row.at)}`;
}
function groupRows(rows, grouping = "day") {
  const groups = new Map();
  for (const row of rows || []) {
    const key = groupKey(row, grouping);
    if (!groups.has(key)) groups.set(key, { key, rows: [] });
    groups.get(key).rows.push(row);
  }
  for (const group of groups.values()) group.rows.sort(newest);
  return [...groups.values()].sort((a, b) => b.rows[0].at - a.rows[0].at || a.key.localeCompare(b.key));
}

module.exports = { TYPES, TYPE_IDS, HIDDEN_TYPES, SECTIONS, BULK_MIN, BULK_MS, TASKS, basename, parentOf, areaOf, isGeneric, units, tail, commonFolder, folderLabel, pageRows,
  placeRows, attachmentRows, taskRows, reviewRows, passes, bulkGroups, aggregate, repeatedNames, pageTitle, dayKey, groupKey, groupRows };
