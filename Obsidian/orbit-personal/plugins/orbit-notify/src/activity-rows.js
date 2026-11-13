"use strict";
// Orbit Notify: the rows of the activity view, as pure functions. activity-view.js reads the change log (change-log.js)
// and hands its entries here ({ id, at, source, changes }, oldest first); these functions turn them into the rows the view
// draws, newest first:
//   (a) one row per source and page for all its edits in the range ("edited 3 times");
//   (b) five or more pages that one source created or edited under one folder within ten minutes, or in one batch, are
//       one row that unfolds to the pages;
//   (c) a generic title (answer, readme, index, untitled, 未命名, notes) or one that two pages of the range share carries
//       its parent folder;
//   (d) a page shows where it lives now; a deleted page is listed once, as its deletion, and one source's deletions are
//       one row;
//   (e) attachments are one row per source and folder;
//   (f) tasks created and completed, and the review steps of pages, one row each.
// Nothing here touches the vault or the DOM.

// Every kind of row the type filter offers: [id, section, Lucide icon]. Moves and renames are hidden by default (a moved
// folder would otherwise fill the view).
const TYPES = Object.freeze([
  ["created", "pages", "file-plus"], ["edited", "pages", "file-pen-line"], ["moved", "pages", "file-symlink"], ["deleted", "pages", "file-x"], ["attachment", "pages", "paperclip"],
  ["task", "tasks", "list-plus"], ["completed", "tasks", "circle-check"],
  ["review", "reviews", "eye"], ["approved", "reviews", "badge-check"], ["changes", "reviews", "file-warning"],
]);
const TYPE_IDS = Object.freeze(TYPES.map(([id]) => id)), HIDDEN_TYPES = Object.freeze(["moved"]), SECTIONS = Object.freeze(["pages", "tasks", "reviews"]);
// (b): at least this many pages, within this span of time (or one batch).
const BULK_MIN = 5, BULK_MS = 10 * 60000;
// (c): names that say nothing about the page, also numbered ("Untitled 2", "未命名 3").
const GENERIC = /^(?:answers?|readme|index|untitled|notes?|未命名|无标题)(?:[\s_-]*\d+)?$/iu;
const PAGE_TYPES = new Set(["created", "edited", "moved", "deleted"]);
// The area of the folder grouping for task rows, which have no page.
const TASKS = "\u0001tasks";

const isMarkdown = path => /\.md$/i.test(String(path || ""));
const basename = path => String(path || "").split("/").at(-1).replace(/\.md$/i, "");
const parentOf = path => { const value = String(path || ""), at = value.lastIndexOf("/"); return at < 0 ? "" : value.slice(0, at); };
const areaOf = path => { const value = String(path || ""), at = value.indexOf("/"); return at < 0 ? "" : value.slice(0, at); };
const isGeneric = name => GENERIC.test(String(name || "").trim());
// A rough display width: wide (CJK, full-width) characters count two units, others one, so a label can be cut to fit a
// fixed column without measuring the DOM.
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;
const units = text => [...String(text || "")].reduce((sum, char) => sum + (WIDE.test(char) ? 2 : 1), 0);
// The end of a text within `max` units, after an ellipsis: the end of a folder name is the part that tells it apart.
function tail(text, max) {
  const value = String(text || "");
  if (units(value) <= max) return value;
  const chars = [...value];
  let width = 1, start = chars.length;
  while (start > 0 && width + units(chars[start - 1]) <= max) { width += units(chars[start - 1]); start--; }
  return `…${chars.slice(start).join("")}`;
}
// The deepest folder that holds all of `folders` ("" for the vault root).
function commonFolder(folders) {
  const lists = (folders || []).map(folder => String(folder || "").split("/").filter(Boolean));
  if (!lists.length) return "";
  const shared = [];
  for (let index = 0; lists.every(parts => index < parts.length && parts[index] === lists[0][index]); index++) shared.push(lists[0][index]);
  return shared.join("/");
}
// The folder column: the folder's last two segments when they fit, else its last one.
function folderLabel(folder, max = 22) {
  const parts = String(folder || "").split("/").filter(Boolean);
  if (!parts.length) return "";
  const two = parts.slice(-2).join(" / ");
  return parts.length > 1 && units(two) <= max ? two : tail(parts.at(-1), max);
}

// (a) One row per source and page, renames followed within the range: the time of its first and its newest change, the
// path the page had at its first change (`start`), how many times it was edited, and whether that source created,
// renamed or deleted it. A page created and deleted within the range is left out.
function pageRows(entries) {
  const rows = new Map(), key = (source, path) => `${source}\u0000${path}`;
  for (const entry of entries || []) {
    for (const [code, path, from] of entry.changes || []) {
      if (!["A", "M", "D", "R"].includes(code) || !(isMarkdown(path) || (code === "R" && isMarkdown(from)))) continue;
      const renamed = code === "R" && from !== path;
      // A rename carries every source's row of the old name to the new one.
      if (renamed) for (const [id, row] of [...rows]) if (row.path === from) { rows.delete(id); row.path = path; rows.set(key(row.source, path), row); }
      let row = rows.get(key(entry.source, path));
      if (!row) {
        row = { source: entry.source, path, start: renamed ? from : path, created: code === "A", deleted: false, renamed: false, edits: 0, first: entry.at, at: 0, entries: [] };
        rows.set(key(entry.source, path), row);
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
// (d) Each page row where its page is now. `exists(path)` says whether the vault holds the path, `shown(path)` whether the
// view may show it (not hidden, not excluded, not Orbit's own). A deletion stays only while its page is gone.
function placeRows(rows, { exists, shown = () => true }) {
  const out = [];
  for (const row of rows || []) {
    if (row.action === "deleted") { if (!exists(row.path) && shown(row.path)) out.push({ ...row, type: "deleted" }); continue; }
    if (!exists(row.path) || !shown(row.path)) continue;
    out.push({ ...row, type: row.action, ...(row.renamed && row.start !== row.path ? { from: row.start } : {}) });
  }
  return out;
}
// (e) Files other than notes added in the range, one entry per source and file, where the file is now.
function attachmentRows(entries, { exists, shown = () => true }) {
  const rows = new Map();
  for (const entry of entries || []) {
    for (const [code, path, from] of entry.changes || []) {
      if (code === "A" && !isMarkdown(path)) rows.set(`${entry.source}\u0000${path}`, { source: entry.source, path, at: entry.at });
      else if (code === "R" && !isMarkdown(path)) for (const row of rows.values()) if (row.path === from) row.path = path;
    }
  }
  return [...rows.values()].filter(row => exists(row.path) && shown(row.path)).map(row => ({ ...row, type: "attachment" }));
}
// (f) Tasks created and completed: the newest of each task, step and source.
function taskRows(entries) {
  const rows = new Map();
  for (const entry of entries || []) {
    for (const [code, id, step] of entry.changes || []) {
      if (code === "T") rows.set(`${entry.source}\u0000${id}\u0000${step}`, { type: step === "completed" ? "completed" : "task", source: entry.source, at: entry.at, id });
    }
  }
  return [...rows.values()];
}
// (f) Review steps: the newest of each page, step and source, following the page when it was renamed later in the range.
function reviewRows(entries) {
  const rows = new Map();
  for (const entry of entries || []) {
    for (const [code, path, extra] of entry.changes || []) {
      if (code === "V") rows.set(`${entry.source}\u0000${path}\u0000${extra}`, { type: extra === "requested" ? "review" : extra, source: entry.source, at: entry.at, path });
      else if (code === "R" && isMarkdown(path)) for (const row of rows.values()) if (row.path === extra) row.path = path;
    }
  }
  return [...rows.values()];
}

// Whether an event passes the view's filters: the chosen sources (none chosen: both), the shown types (an edit with a
// rename counts as either) and the search text (`text(event)`).
function passes(event, { sources = [], hidden = HIDDEN_TYPES, query = "", text = () => "" } = {}) {
  if (sources.length && !sources.includes(event.source)) return false;
  const types = event.type === "edited" && event.renamed ? ["edited", "moved"] : [event.type];
  if (types.every(type => hidden.includes(type))) return false;
  const needle = String(query || "").trim().toLocaleLowerCase();
  return !needle || String(text(event) || "").toLocaleLowerCase().includes(needle);
}

// (b) The page rows of one source and action that form bulk rows: rows join a cluster when they share a batch with it or
// fall within BULK_MS of its first row (a creation counts from when the page was created); in each cluster of BULK_MIN
// or more, the deepest folder (never the vault root) that holds BULK_MIN rows not yet taken makes one group. The rest
// stay single rows.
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
// The rows of the view, newest first, from placed page rows, attachments, tasks and reviews: (b) bulk rows of created and
// of edited pages (an edit with a rename stays single), (d) one deletion row per source, (e) one attachment row per source
// and folder. Each row has a `key` unique in the view and the `area` that the folder grouping uses; aggregate rows hold
// their `items`, newest first.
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
  // Copies, so the events stay as they were read and the view can aggregate them again under other filters.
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

// (c) Names that need their folder: those that two different pages (or attachments) of the view share.
function repeatedNames(rows) {
  const paths = new Map();
  const add = path => { if (!path) return; const name = basename(path).toLocaleLowerCase(); if (!paths.has(name)) paths.set(name, new Set()); paths.get(name).add(path); };
  for (const row of rows || []) { if (PAGE_TYPES.has(row.type) && !row.items) add(row.path); for (const item of row.items || []) add(item.path); }
  return new Set([...paths].filter(([, set]) => set.size > 1).map(([name]) => name));
}
// (c) A page's title in the view: its name, with its parent folder (cut from the start) when the name is generic or repeated.
function pageTitle(path, repeated = new Set()) {
  const name = basename(path);
  if (!isGeneric(name) && !repeated.has(name.toLocaleLowerCase())) return name;
  const parent = parentOf(path).split("/").at(-1);
  return parent ? `${tail(parent, 16)} / ${name}` : name;
}

// Groups of rows in view order: by day (default), source or folder area; each group newest first, groups by their newest row.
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
