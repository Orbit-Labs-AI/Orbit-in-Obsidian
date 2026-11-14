"use strict";
// Orbit Notify: the team activity feed's pure parts (round Feature 12, 0.1.0-dev.6). bulletin.js reads Git and Identity's
// records while its view is open and hands the facts here; these functions turn them into the rows the view draws, newest
// first, with no abstract rows:
//   (a) one row per person and page for all their edits in the range ("edited N times");
//   (b) five or more files that one person created or changed under one folder within ten minutes, or in one commit, are
//       one row that unfolds to the files;
//   (c) a generic title (answer, readme, index, untitled, 未命名, notes) or one that two pages of the feed share carries
//       its parent folder;
//   (d) a page shows where it lives now; an archived page is left out; a deleted page is listed once, as its deletion,
//       never as an edit or a creation, and one person's deletions are one row;
//   (e) attachments are one row per person and folder.
// Record events (comments, decisions and votes, tasks, reviews) come from the records as they are now. Nothing here
// touches the vault, Git or the DOM, and no text a function receives is kept.
const { plainText } = require("../../orbit-collab-core/notifications");
const { splitFrontmatter } = require("../../orbit-collab-core/markdown");

// Every kind of activity the type filter offers, by section: [id, section, Lucide icon, English label]. Moves and renames
// are off by default (a folder move would otherwise fill the feed).
const TYPES = [
  ["created", "pages", "file-plus", "New pages"], ["edited", "pages", "file-pen-line", "Page edits"], ["moved", "pages", "file-symlink", "Moves and renames"],
  ["deleted", "pages", "file-x", "Deleted pages"], ["attachment", "pages", "paperclip", "Attachments"],
  ["thread", "comments", "message-square-plus", "New comments"], ["reply", "comments", "reply", "Replies"], ["resolved", "comments", "check-check", "Resolved comments"],
  ["decision", "decisions", "vote", "New decisions"], ["vote", "decisions", "hand", "Votes"], ["closed", "decisions", "gavel", "Closed decisions"],
  ["task", "tasks", "list-plus", "New tasks"], ["assigned", "tasks", "user-plus", "Assignments"], ["completed", "tasks", "circle-check", "Completed tasks"],
  ["review", "reviews", "eye", "Review requests"], ["approved", "reviews", "badge-check", "Approvals"], ["changes", "reviews", "file-warning", "Requests for changes"],
  ["release", "other", "package", "Releases"],
];
const TYPE_IDS = TYPES.map(([id]) => id), HIDDEN_TYPES = Object.freeze(["moved"]);
// (b): at least this many files, within this span of time (or one commit).
const BULK_MIN = 5, BULK_MS = 10 * 60000;
// (c): names that say nothing about the page, also numbered ("Untitled 2", "未命名 3").
const GENERIC = /^(?:answers?|readme|index|untitled|notes?|未命名|无标题)(?:[\s_-]*\d+)?$/iu;
const PAGE_TYPES = new Set(["created", "edited", "moved", "deleted"]);
// Areas of the folder grouping for rows without a page.
const RECORDS = "\u0001records", RELEASES = "\u0001releases";

const basename = path => String(path || "").split("/").at(-1).replace(/\.md$/i, "");
const parentOf = path => { const value = String(path || ""), at = value.lastIndexOf("/"); return at < 0 ? "" : value.slice(0, at); };
const areaOf = path => { const value = String(path || ""), at = value.indexOf("/"); return at < 0 ? "" : value.slice(0, at); };
const isGeneric = name => GENERIC.test(String(name || "").trim());
// A rough display width: wide (CJK, full-width) characters count two units, others one, so a label can be cut to fit a
// fixed column without measuring the DOM.
function isWideCode(cp) {
  if (cp < 0x1100) return false;
  return (cp <= 0x115f)
    || (cp >= 0x2e80 && cp <= 0xa4cf)
    || (cp >= 0xac00 && cp <= 0xd7a3)
    || (cp >= 0xf900 && cp <= 0xfaff)
    || (cp >= 0xfe30 && cp <= 0xfe6f)
    || (cp >= 0xff00 && cp <= 0xff60)
    || (cp >= 0xffe0 && cp <= 0xffe6);
}
function units(text) {
  const value = String(text || "");
  let sum = 0;
  for (let i = 0; i < value.length;) {
    const cp = value.codePointAt(i);
    sum += isWideCode(cp) ? 2 : 1;
    i += cp > 0xffff ? 2 : 1;
  }
  return sum;
}
// The end of a text within `max` units, after an ellipsis: the end of a folder name is the part that tells it apart.
function tail(text, max) {
  const value = String(text || "");
  if (units(value) <= max) return value;
  const chars = [...value];
  let width = 1, start = chars.length;
  while (start > 0 && width + (isWideCode(chars[start - 1].codePointAt(0)) ? 2 : 1) <= max) { width += isWideCode(chars[start - 1].codePointAt(0)) ? 2 : 1; start--; }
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

// (a) One row per person and page from markdownLog's commits (oldest first), renames followed within the range: the
// person's commits of the page, the time of the first and the newest, the parent of their first commit (`base`, where
// their edits started, at the path `start`), their newest commit (`last`, at the path `lastPath` the page had in it: a
// later rename by someone else moves the row's `path`, not that), and whether they created, renamed or deleted the page.
// A page created and deleted within the range is left out.
function pageRows(commits) {
  const rows = new Map(), key = (login, path) => `${login}\u0000${path}`;
  for (const commit of commits || []) {
    const login = commit.login || "";
    for (const entry of commit.paths || []) {
      const renamed = entry.status === "R" && Boolean(entry.oldPath) && entry.oldPath !== entry.path;
      // A rename carries every person's row of the old name to the new one.
      if (renamed) for (const [id, row] of [...rows]) if (row.path === entry.oldPath) { rows.delete(id); row.path = entry.path; rows.set(key(row.login, row.path), row); }
      const id = key(login, entry.path);
      let row = rows.get(id);
      if (!row) {
        row = { login, path: entry.path, start: renamed ? entry.oldPath : entry.path, created: entry.status === "A", deleted: false, renamed: false, count: 0,
          first: commit.at || 0, at: 0, base: commit.parents?.[0] || "", last: "", lastPath: "", commits: [] };
        rows.set(id, row);
      }
      row.count++; row.at = Math.max(row.at, commit.at || 0); row.last = commit.sha; row.lastPath = entry.path; row.deleted = entry.status === "D"; row.commits.push(commit.sha);
      if (renamed) row.renamed = true;
    }
  }
  return [...rows.values()].filter(row => !(row.created && row.deleted)).map(row => ({ ...row, action: row.deleted ? "deleted" : row.created ? "created" : "edited" }));
}

// (d) Each page row at the place its page has now. `places`: exists(path); resolve(path), where a page that is not at
// `path` lives now (or null); fate(path), the document lifecycle's { state, path }; arrived(path, start), whether the page
// at `path` came there by a move from somewhere other than `start`; shown(path, gone), whether the view may show it (in
// scope, not archived, hidden or private). A row follows its page; an archived, gone or hidden page is left out. A
// deletion stays one unless its page lives on elsewhere (a move that Git's rename detection did not pair: the row becomes
// that person's move) or went into an archive. A creation that is only the arrival of such a move is left out, since its
// deletion side tells the move. `gitPath` keeps the path of the row's newest commit for Git reads (`lastPath`).
function placeRows(rows, { exists, resolve, fate, arrived = () => false, shown = () => true }) {
  const out = [];
  for (const row of rows || []) {
    const gitPath = row.lastPath || row.path;
    if (row.action === "deleted") {
      if (exists(row.path)) continue;
      const state = fate(row.path) || {};
      if (state.state === "archived") continue;
      if (state.state === "moved" && state.path && state.path !== row.path) {
        if (exists(state.path) && shown(state.path)) out.push({ ...row, gitPath, from: row.path, path: state.path, type: "moved" });
        continue;
      }
      if (shown(row.path, true)) out.push({ ...row, gitPath, type: "deleted" });
      continue;
    }
    let path = row.path;
    if (!exists(path)) { path = resolve(path); if (!path || !exists(path)) continue; }
    if (!shown(path)) continue;
    if (row.action === "created" && arrived(path, row.start)) continue;
    out.push({ ...row, gitPath, path, type: row.action === "created" ? "created" : "edited", ...(row.renamed ? { from: row.start } : {}) });
  }
  return out;
}

// (e) Attachments added in the range, from git.changes (A/D/R of every file, oldest first): non-Markdown files, one entry
// per person and file at the place it has now; `since` drops commits of a time range's base that came before it.
function attachmentRows(commits, { exists, resolve, shown = () => true, since = 0 }) {
  const rows = new Map();
  for (const commit of commits || []) {
    if (since && (commit.at || 0) < since) continue;
    for (const change of commit.changes || []) {
      if (change.status !== "A" || /\.md$/i.test(change.path || "")) continue;
      rows.set(`${commit.login || ""}\u0000${change.path}`, { login: commit.login || "", path: change.path, at: commit.at || 0, commits: [commit.sha] });
    }
  }
  const out = [];
  for (const row of rows.values()) {
    let path = row.path;
    if (!exists(path)) { path = resolve(path); if (!path || !exists(path)) continue; }
    if (shown(path)) out.push({ ...row, path, type: "attachment" });
  }
  return out;
}

// Events from Identity's records between `since` and `until`, read as the records are now: { type, login, at, id, ... }.
// `topicPath(id)` is where a document thread lives now ("" when its page is gone, archived or out of scope);
// `reviewPath(values)` the page a review decision reviews ("" for other decisions); `review(path)` that page's review
// ({ reviewers }); `ended(decision)` when a vote ended by its deadline without being closed (ms, 0 otherwise). Deleted,
// conflicted and archived records give nothing. Replies are one entry per person and thread, votes one per person and
// decision (the newest).
function recordEvents({ comments = [], decisions = [], ballots = [], tasks = [] } = {}, { since = 0, until = Infinity, topicPath = () => "", reviewPath = () => "", review = () => null, ended = () => 0 } = {}) {
  const events = [];
  const when = value => { const at = typeof value === "number" ? value : Date.parse(value || ""); return Number.isFinite(at) && at > 0 && at >= since && at <= until ? at : 0; };
  const latest = (history, test) => { let found = null; for (const event of history || []) if (test(event.patch || {}) && (!found || String(event.at) > String(found.at))) found = event; return found; };
  // An admin's event in the owner's name names the admin (Identity's `by`).
  const who = event => event?.by || event?.actor || "";
  const clean = record => Boolean(record) && !record.archived && !Object.keys(record.conflicts || {}).length;
  const replies = new Map();
  for (const record of comments) {
    const values = record?.values || {};
    if (!clean(record) || values.deleted) continue;
    const topic = values.documentId ? { kind: "document", id: values.documentId } : values.taskId ? { kind: "task", id: values.taskId } : values.decisionId ? { kind: "decision", id: values.decisionId } : null;
    if (!topic) continue;
    const path = topic.kind === "document" ? topicPath(topic.id) : "";
    if (topic.kind === "document" && !path) continue;
    const created = record.history?.[0], at = when(created?.at), login = who(created);
    const reply = Boolean(values.parentId) || (topic.kind === "document" && record.id !== values.documentId);
    const base = { id: record.id, topic, path, text: typeof values.text === "string" ? values.text : "" };
    if (at && reply) {
      const key = `${login}\u0000${topic.kind}:${topic.id}`, entry = replies.get(key);
      if (!entry) replies.set(key, { ...base, type: "reply", login, at, count: 1 });
      else { entry.count++; if (at > entry.at) Object.assign(entry, base, { at }); }
    } else if (at) events.push({ ...base, type: "thread", login, at });
    const resolved = !reply && values.resolved ? latest(record.history, patch => patch.resolved === true) : null, done = when(resolved?.at);
    if (done) events.push({ ...base, type: "resolved", login: who(resolved), at: done, text: "" });
  }
  events.push(...replies.values());
  const byId = new Map(decisions.filter(Boolean).map(record => [record.id, record]));
  for (const decision of decisions) {
    if (!clean(decision)) continue;
    const values = decision.values || {}, page = reviewPath(values), created = decision.history?.[0], at = when(created?.at);
    if (page) {
      // A review decision that the member who asked for the review opened; a reviewer's first verdict creates one too,
      // owned by that reviewer, and that is no request (review-state.js reviewRequester).
      const owner = values.owner || who(created), info = review(page), own = (ballots || []).find(ballot => ballot?.id === `${decision.id}--${owner}`);
      const voted = Date.parse(own?.history?.[0]?.at || ""), opened = Date.parse(created?.at || "");
      if (at && info && (!(info.reviewers || []).includes(owner) || !Number.isFinite(voted) || voted - opened > 60000)) events.push({ type: "review", login: owner, at, id: decision.id, path: page, title: values.title || "" });
      continue;
    }
    if (at) events.push({ type: "decision", login: who(created), at, id: decision.id, title: values.title || "" });
    const close = values.status === "closed" ? latest(decision.history, patch => patch.status === "closed") : null;
    const closedAt = close ? when(close.at) : when(ended(decision));
    const option = values.outcome ? (values.options || []).find(item => item?.id === values.outcome) : null;
    if (closedAt) events.push({ type: "closed", login: close ? who(close) : values.owner || "", at: closedAt, id: decision.id, title: values.title || "", outcome: { id: values.outcome || "", label: option?.label || "" } });
  }
  for (const ballot of ballots || []) {
    const values = ballot?.values || {}, decision = byId.get(values.decisionId);
    if (!clean(ballot) || !clean(decision) || values.withdrawn || !Array.isArray(values.choices) || !values.choices.length) continue;
    const event = latest(ballot.history, patch => Array.isArray(patch.choices) || patch.withdrawn === false), at = when(event?.at);
    if (!at) continue;
    const login = who(event) || String(ballot.id || "").slice(String(decision.id).length + 2), page = reviewPath(decision.values || {});
    if (page) {
      const choice = values.choices[0];
      if (choice === "approve" || choice === "revise") events.push({ type: choice === "approve" ? "approved" : "changes", login, at, id: decision.id, path: page, title: decision.values?.title || "" });
      continue;
    }
    const options = values.choices.map(id => (id === "other" ? { id, label: values.otherText || "" } : { id, label: (decision.values?.options || []).find(option => option?.id === id)?.label || "" }));
    events.push({ type: "vote", login, at, id: decision.id, title: decision.values?.title || "", options });
  }
  for (const task of tasks || []) {
    const values = task?.values || {};
    if (!task || values.archived || Object.keys(task.conflicts || {}).length) continue;
    const title = values.title || "", history = Array.isArray(task.history) ? task.history : [];
    if (history.length) {
      const created = history[0], at = when(created?.at);
      if (at) events.push({ type: "task", login: who(created), at, id: task.id, title, assignee: created.patch?.assignee || "" });
      const assigned = latest(history.slice(1), patch => typeof patch.assignee === "string" && Boolean(patch.assignee)), assignedAt = when(assigned?.at);
      if (assignedAt && values.assignee === assigned.patch.assignee) events.push({ type: "assigned", login: who(assigned), at: assignedAt, id: task.id, title, assignee: assigned.patch.assignee });
      const done = values.status === "done" ? latest(history, patch => patch.status === "done") : null, doneAt = when(done?.at);
      if (doneAt) events.push({ type: "completed", login: who(done), at: doneAt, id: task.id, title });
    } else {
      // A task in a member's task page has no event history: its creation, and its completion as its last update.
      const at = when(values.createdAt);
      if (at && values.createdBy) events.push({ type: "task", login: values.createdBy, at, id: task.id, title, assignee: values.assignee || "" });
      const doneAt = values.status === "done" ? when(values.updatedAt) : 0;
      if (doneAt && values.updatedBy) events.push({ type: "completed", login: values.updatedBy, at: doneAt, id: task.id, title });
    }
  }
  return events;
}

// Whether an event passes the view's filters: the reader's own activity (`actor`) only with `own` (包括我自己的); the
// others' only when they are among the chosen members (none chosen: everyone's). The two hold together: the member filter
// chooses whose activity among the others is listed, and `own` adds the reader's own to it, also while members are
// chosen. Then the shown types (an edit by its renamer may still turn out to be a move) and the search text (`text(event)`).
function passes(event, { actor = "", own = false, members = [], memberSet = null, hidden = HIDDEN_TYPES, hiddenSet = null, query = "", needle: preNeedle = null, text = () => "", lowerText = null } = {}) {
  if (actor && event.login === actor) { if (!own) return false; }
  else if (memberSet ? (memberSet.size && !memberSet.has(event.login)) : (members.length && !members.includes(event.login))) return false;
  if (event.type === "edited" && event.renamed) {
    if (hiddenSet ? (hiddenSet.has("edited") && hiddenSet.has("moved")) : (hidden.includes("edited") && hidden.includes("moved"))) return false;
  } else if (hiddenSet ? hiddenSet.has(event.type) : hidden.includes(event.type)) return false;
  const needle = preNeedle !== null ? preNeedle : String(query || "").trim().toLocaleLowerCase();
  if (!needle) return true;
  const hay = lowerText ? lowerText(event) : String(text(event) || "").toLocaleLowerCase();
  return hay.includes(needle);
}

// (b) The page rows of one person and action that form bulk rows: rows join a cluster when they share a commit with it or
// fall within BULK_MS of its first row (a creation counts from when the page was created); in each cluster of BULK_MIN
// or more, the deepest folder (never the vault root) that holds BULK_MIN rows not yet taken makes one group. The rest
// stay single rows.
function bulkGroups(rows, action) {
  const time = row => (action === "created" ? row.first || row.at : row.at), clusters = [];
  for (const row of [...rows].sort((a, b) => time(a) - time(b))) {
    const shared = clusters.find(cluster => row.commits?.some(sha => cluster.commits.has(sha))), last = clusters.at(-1);
    const cluster = shared || (last && time(row) - last.start <= BULK_MS ? last : null);
    if (cluster) { cluster.rows.push(row); for (const sha of row.commits || []) cluster.commits.add(sha); }
    else clusters.push({ start: time(row), rows: [row], commits: new Set(row.commits || []) });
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
    for (const [folder, members] of deepest) {
      const free = members.filter(row => left.has(row));
      if (free.length < BULK_MIN) continue;
      for (const row of free) left.delete(row);
      groups.push({ folder, rows: free });
    }
    singles.push(...left);
  }
  return { groups, singles };
}

// The rows of the feed, newest first, from placed page rows, attachments, record events and releases: (a) is pageRows',
// (b) bulk rows of created and of edited pages (an edit by its renamer stays single: its check may make it a move), (d)
// one deletion row per person, (e) one attachment row per person and folder. Each row has a `key` unique in the feed and
// the `area` that the folder grouping uses; aggregate rows hold their `members`, newest first.
function aggregate(events) {
  const rows = [], deletions = new Map(), attachments = new Map(), bulk = new Map();
  const add = (map, key, event) => { if (!map.has(key)) map.set(key, []); map.get(key).push(event); };
  for (const event of events || []) {
    if (event.type === "deleted") add(deletions, event.login, event);
    else if (event.type === "attachment") add(attachments, `${event.login}\u0000${parentOf(event.path)}`, event);
    else if (event.type === "created" || (event.type === "edited" && !event.renamed)) add(bulk, `${event.type}\u0000${event.login}`, event);
    else rows.push(event);
  }
  for (const [key, list] of bulk) {
    const action = key.slice(0, key.indexOf("\u0000")), { groups, singles } = bulkGroups(list, action);
    rows.push(...singles);
    for (const group of groups) rows.push({ type: "files", action, login: group.rows[0].login, folder: group.folder, members: group.rows, at: Math.max(...group.rows.map(row => row.at)) });
  }
  for (const list of deletions.values()) rows.push(list.length === 1 ? list[0] : { type: "deleted", login: list[0].login, folder: commonFolder(list.map(row => parentOf(row.path))), members: list, at: Math.max(...list.map(row => row.at)) });
  for (const list of attachments.values()) rows.push({ type: "attachment", login: list[0].login, folder: parentOf(list[0].path), members: list, at: Math.max(...list.map(row => row.at)) });
  // Copies, so the events stay as they were read and the view can aggregate them again under other filters.
  const keyed = new Set();
  return rows.map(event => {
    const row = { ...event, ...(event.members ? { members: [...event.members].sort(newest) } : {}) };
    const target = row.members ? row.folder ?? "" : row.path || row.id || "", base = `${row.type}:${row.action || ""}:${row.login || ""}:${target}`;
    let key = base;
    for (let n = 2; keyed.has(key); n++) key = `${base}:${n}`;
    keyed.add(key);
    row.key = key;
    row.area = ["task", "assigned", "completed", "decision", "vote", "closed"].includes(row.type) || (row.topic && row.topic.kind !== "document") ? RECORDS
      : row.type === "release" ? RELEASES : areaOf(row.members ? `${row.folder}/` : row.path);
    return row;
  }).sort(newest);
}
const newest = (a, b) => b.at - a.at || String(a.key || a.path || a.id || "").localeCompare(String(b.key || b.path || b.id || ""));

// (c) Names that need their folder: those that two different pages (or attachments) of the feed share.
function repeatedNames(rows) {
  const paths = new Map();
  const add = path => { if (!path) return; const name = basename(path).toLocaleLowerCase(); if (!paths.has(name)) paths.set(name, new Set()); paths.get(name).add(path); };
  for (const row of rows || []) { if (PAGE_TYPES.has(row.type) && !row.members) add(row.path); for (const member of row.members || []) add(member.path); }
  return new Set([...paths].filter(([, set]) => set.size > 1).map(([name]) => name));
}
// (c) A page's title in the feed: its name, with its parent folder (cut from the start) when the name is generic or repeated.
function pageTitle(path, repeated = new Set()) {
  const name = basename(path);
  if (!isGeneric(name) && !repeated.has(name.toLocaleLowerCase())) return name;
  const parent = parentOf(path).split("/").at(-1);
  return parent ? `${tail(parent, 16)} / ${name}` : name;
}

// Groups of rows in feed order: by day (default), member or folder area; each group newest first, groups by their newest row.
function dayKey(at) {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function groupKey(row, grouping) {
  if (grouping === "member") return `member:${row.login || ""}`;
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

// What an edit changed below the properties, from the page's text before (null for a new page) and after: how many lines
// it added and removed, compared as a multiset of trimmed lines, and the first added sentence (or, when it only removed
// text, the first removed one) as plain text. Lines of code and math blocks count but never become the sentence (an
// inserted Orbit decision block is JSON); a new page's first sentence skips headings when there is a paragraph.
function bodyLines(text) {
  const raw = splitFrontmatter(text, null).body.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), lines = [];
  let fence = "";
  for (const line of raw.split("\n")) {
    const value = line.trim(), marker = /^(`{3,}|~{3,}|\$\$)/.exec(value)?.[1] || "";
    if (!value) continue;
    if (marker && (!fence || (marker[0] === fence[0] && marker.length >= fence.length))) {
      // A math block on one line ($$x$$) opens nothing.
      if (!(marker === "$$" && !fence && value.length > 2 && value.endsWith("$$"))) fence = fence ? "" : marker;
      lines.push({ text: value, code: true }); continue;
    }
    lines.push({ text: value, code: Boolean(fence) });
  }
  return lines;
}
function firstSentence(line, limit = 48) {
  if (/^(?:```|~~~|\$\$|\|?\s*:?-{3,}|[-*_]{3,}$)/.test(line)) return "";
  const text = plainText(line, 400);
  if (!text) return "";
  const end = /[。！？!?；;]|\.(?=\s|$)/u.exec(text), cut = end ? text.slice(0, end.index + end[0].length) : text, chars = [...cut];
  return chars.length > limit ? `${chars.slice(0, limit - 1).join("").trimEnd()}…` : cut;
}
function whatChanged(before, after) {
  const old = before == null ? [] : bodyLines(before), now = bodyLines(after), pool = new Map();
  for (const line of old) pool.set(line.text, (pool.get(line.text) || 0) + 1);
  const added = [];
  for (const line of now) { const left = pool.get(line.text) || 0; if (left) pool.set(line.text, left - 1); else added.push(line); }
  const removed = [];
  for (const line of old) { const left = pool.get(line.text) || 0; if (left) { pool.set(line.text, left - 1); removed.push(line); } }
  const sentence = (lines, skipHeadings = false) => {
    const prose = lines.filter(line => !line.code).map(line => line.text), heading = line => /^#{1,6}\s/.test(line);
    for (const line of skipHeadings ? [...prose.filter(line => !heading(line)), ...prose.filter(heading)] : prose) { const found = firstSentence(line); if (found) return found; }
    return "";
  };
  return { added: added.length, removed: removed.length, sentence: sentence(added, before == null), removedSentence: added.length ? "" : sentence(removed) };
}

// An edit row after its body check (`result`: { body, added, removed, sentence, removedSentence }, or undefined when it
// was not checked): kept with its counts while the text below the properties changed; a move when only its renamer's
// rename and properties or links changed; null when nothing visible changed (a moved folder's rewritten links, properties).
function settled(row, result) {
  if (!result || row.type !== "edited") return row;
  if (result.body) return { ...row, added: result.added, removed: result.removed, sentence: result.sentence, removedSentence: result.removedSentence };
  return row.renamed ? { ...row, type: "moved" } : null;
}

module.exports = { TYPES, TYPE_IDS, HIDDEN_TYPES, BULK_MIN, BULK_MS, RECORDS, RELEASES, basename, parentOf, areaOf, isGeneric, units, tail, commonFolder, folderLabel, pageRows, placeRows,
  attachmentRows, recordEvents, passes, bulkGroups, aggregate, repeatedNames, pageTitle, dayKey, groupKey, groupRows, whatChanged, firstSentence, settled };
