"use strict";
const { plainText } = require("../../orbit-collab-core/notifications");
const { splitFrontmatter } = require("../../orbit-collab-core/markdown");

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
const BULK_MIN = 5, BULK_MS = 10 * 60000, PAGE_TYPES = new Set(["created", "edited", "moved", "deleted"]);
const GENERIC = /^(?:answers?|readme|index|untitled|notes?|未命名|无标题)(?:[\s_-]*\d+)?$/iu;
const RECORDS = "\u0001records", RELEASES = "\u0001releases";

const basename = p => String(p || "").split("/").at(-1).replace(/\.md$/i, "");
const parentOf = p => { const s = String(p || ""), at = s.lastIndexOf("/"); return at < 0 ? "" : s.slice(0, at); };
const areaOf = p => { const s = String(p || ""), at = s.indexOf("/"); return at < 0 ? "" : s.slice(0, at); };
const isGeneric = name => GENERIC.test(String(name || "").trim());
const isWide = cp => cp >= 0x1100 && (cp <= 0x115f || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe6f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6));
const units = text => { let sum = 0; for (const ch of String(text || "")) sum += isWide(ch.codePointAt(0)) ? 2 : 1; return sum; };
function tail(text, max) {
  const s = String(text || "");
  if (units(s) <= max) return s;
  const chars = [...s];
  let w = 1, i = chars.length;
  while (i > 0) { const step = isWide(chars[i - 1].codePointAt(0)) ? 2 : 1; if (w + step > max) break; w += step; i--; }
  return `…${chars.slice(i).join("")}`;
}
function commonFolder(folders) {
  const lists = (folders || []).map(f => String(f || "").split("/").filter(Boolean));
  if (!lists.length) return "";
  const out = [];
  for (let i = 0; lists.every(p => i < p.length && p[i] === lists[0][i]); i++) out.push(lists[0][i]);
  return out.join("/");
}
function folderLabel(folder, max = 22) {
  const parts = String(folder || "").split("/").filter(Boolean);
  if (!parts.length) return "";
  const two = parts.slice(-2).join(" / ");
  return parts.length > 1 && units(two) <= max ? two : tail(parts.at(-1), max);
}

function pageRows(commits) {
  const rows = new Map(), byPath = new Map(), order = new WeakMap(), key = (l, p) => `${l}\u0000${p}`;
  let placed = 0;
  const place = (id, row) => {
    const old = rows.get(id);
    if (old && old !== row) { byPath.get(old.path)?.delete(id); order.set(row, order.get(old)); }
    else if (!old) order.set(row, placed++);
    rows.set(id, row);
    (byPath.get(row.path) || byPath.set(row.path, new Set()).get(row.path)).add(id);
  };
  for (const c of commits || []) {
    const login = c.login || "";
    for (const { status, path, oldPath } of c.paths || []) {
      const renamed = status === "R" && Boolean(oldPath) && oldPath !== path;
      if (renamed) {
        const moving = [...(byPath.get(oldPath) || [])].map(id => rows.get(id)).filter(Boolean).sort((a, b) => order.get(a) - order.get(b));
        byPath.delete(oldPath);
        for (const r of moving) { rows.delete(key(r.login, r.path)); r.path = path; place(key(r.login, r.path), r); }
      }
      const id = key(login, path);
      let row = rows.get(id);
      if (!row) {
        row = { login, path, start: renamed ? oldPath : path, created: status === "A", deleted: false, renamed: false, count: 0, first: c.at || 0, at: 0, base: c.parents?.[0] || "", last: "", lastPath: "", commits: [] };
        place(id, row);
      }
      row.count++;
      row.at = Math.max(row.at, c.at || 0);
      row.last = c.sha;
      row.lastPath = path;
      row.deleted = status === "D";
      row.commits.push(c.sha);
      if (renamed) row.renamed = true;
    }
  }
  return [...rows.values()].filter(r => !(r.created && r.deleted)).map(r => ({ ...r, action: r.deleted ? "deleted" : r.created ? "created" : "edited" }));
}

function placeRows(rows, { exists, resolve, fate, arrived = () => false, shown = () => true }) {
  const out = [];
  for (const row of rows || []) {
    const gitPath = row.lastPath || row.path;
    if (row.action === "deleted") {
      if (exists(row.path)) continue;
      const st = fate(row.path) || {};
      if (st.state === "archived") continue;
      if (st.state === "moved" && st.path && st.path !== row.path) { if (exists(st.path) && shown(st.path)) out.push({ ...row, gitPath, from: row.path, path: st.path, type: "moved" }); continue; }
      if (shown(row.path, true)) out.push({ ...row, gitPath, type: "deleted" });
      continue;
    }
    const path = exists(row.path) ? row.path : resolve(row.path);
    if (!path || !exists(path) || !shown(path) || (row.action === "created" && arrived(path, row.start))) continue;
    out.push({ ...row, gitPath, path, type: row.action === "created" ? "created" : "edited", ...(row.renamed ? { from: row.start } : {}) });
  }
  return out;
}

function attachmentRows(commits, { exists, resolve, shown = () => true, since = 0 }) {
  const rows = new Map();
  for (const c of commits || []) {
    if (since && (c.at || 0) < since) continue;
    for (const ch of c.changes || []) if (ch.status === "A" && !/\.md$/i.test(ch.path || "")) rows.set(`${c.login || ""}\u0000${ch.path}`, { login: c.login || "", path: ch.path, at: c.at || 0, commits: [c.sha] });
  }
  const out = [];
  for (const r of rows.values()) { const p = exists(r.path) ? r.path : resolve(r.path); if (p && exists(p) && shown(p)) out.push({ ...r, path: p, type: "attachment" }); }
  return out;
}

function recordEvents({ comments = [], decisions = [], ballots = [], tasks = [] } = {}, { since = 0, until = Infinity, topicPath = () => "", reviewPath = () => "", review = () => null, ended = () => 0 } = {}) {
  const events = [], replies = new Map();
  const when = v => { const at = typeof v === "number" ? v : Date.parse(v || ""); return Number.isFinite(at) && at > 0 && at >= since && at <= until ? at : 0; };
  const latest = (h, test) => (h || []).reduce((f, e) => (test(e.patch || {}) && (!f || String(e.at) > String(f.at)) ? e : f), null);
  const who = e => e?.by || e?.actor || "", clean = r => Boolean(r) && !r.archived && !Object.keys(r.conflicts || {}).length;
  for (const r of comments) {
    const v = r?.values || {};
    if (!clean(r) || v.deleted) continue;
    const topic = v.documentId ? { kind: "document", id: v.documentId } : v.taskId ? { kind: "task", id: v.taskId } : v.decisionId ? { kind: "decision", id: v.decisionId } : null;
    const path = topic?.kind === "document" ? topicPath(topic.id) : "";
    if (!topic || (topic.kind === "document" && !path)) continue;
    const created = r.history?.[0], at = when(created?.at), login = who(created), reply = Boolean(v.parentId) || (topic.kind === "document" && r.id !== v.documentId);
    const base = { id: r.id, topic, path, text: typeof v.text === "string" ? v.text : "" };
    if (at && reply) {
      const k = `${login}\u0000${topic.kind}:${topic.id}`, e = replies.get(k);
      if (!e) replies.set(k, { ...base, type: "reply", login, at, count: 1 });
      else { e.count++; if (at > e.at) Object.assign(e, base, { at }); }
    } else if (at) events.push({ ...base, type: "thread", login, at });
    const res = !reply && v.resolved ? latest(r.history, p => p.resolved === true) : null, done = when(res?.at);
    if (done) events.push({ ...base, type: "resolved", login: who(res), at: done, text: "" });
  }
  events.push(...replies.values());
  const byId = new Map(decisions.filter(Boolean).map(r => [r.id, r])), ballotById = new Map();
  for (const b of ballots || []) if (b && !ballotById.has(b.id)) ballotById.set(b.id, b);
  for (const d of decisions) {
    if (!clean(d)) continue;
    const v = d.values || {}, page = reviewPath(v), created = d.history?.[0], at = when(created?.at);
    if (page) {
      const owner = v.owner || who(created), info = review(page), own = ballotById.get(`${d.id}--${owner}`);
      const voted = Date.parse(own?.history?.[0]?.at || ""), opened = Date.parse(created?.at || "");
      if (at && info && (!(info.reviewers || []).includes(owner) || !Number.isFinite(voted) || voted - opened > 60000)) events.push({ type: "review", login: owner, at, id: d.id, path: page, title: v.title || "" });
      continue;
    }
    if (at) events.push({ type: "decision", login: who(created), at, id: d.id, title: v.title || "" });
    const close = v.status === "closed" ? latest(d.history, p => p.status === "closed") : null, closedAt = close ? when(close.at) : when(ended(d));
    const opt = v.outcome ? (v.options || []).find(i => i?.id === v.outcome) : null;
    if (closedAt) events.push({ type: "closed", login: close ? who(close) : v.owner || "", at: closedAt, id: d.id, title: v.title || "", outcome: { id: v.outcome || "", label: opt?.label || "" } });
  }
  for (const b of ballots || []) {
    const v = b?.values || {}, d = byId.get(v.decisionId);
    if (!clean(b) || !clean(d) || v.withdrawn || !v.choices?.length) continue;
    const ev = latest(b.history, p => Array.isArray(p.choices) || p.withdrawn === false), at = when(ev?.at);
    if (!at) continue;
    const login = who(ev) || String(b.id || "").slice(String(d.id).length + 2), page = reviewPath(d.values || {});
    if (page) { const ch = v.choices[0]; if (ch === "approve" || ch === "revise") events.push({ type: ch === "approve" ? "approved" : "changes", login, at, id: d.id, path: page, title: d.values?.title || "" }); continue; }
    events.push({ type: "vote", login, at, id: d.id, title: d.values?.title || "", options: v.choices.map(id => (id === "other" ? { id, label: v.otherText || "" } : { id, label: (d.values?.options || []).find(o => o?.id === id)?.label || "" })) });
  }
  for (const tk of tasks || []) {
    const v = tk?.values || {};
    if (!tk || v.archived || Object.keys(tk.conflicts || {}).length) continue;
    const title = v.title || "", hist = Array.isArray(tk.history) ? tk.history : [];
    if (hist.length) {
      const created = hist[0], at = when(created?.at);
      if (at) events.push({ type: "task", login: who(created), at, id: tk.id, title, assignee: created.patch?.assignee || "" });
      const asg = latest(hist.slice(1), p => typeof p.assignee === "string" && Boolean(p.assignee)), asgAt = when(asg?.at);
      if (asgAt && v.assignee === asg.patch.assignee) events.push({ type: "assigned", login: who(asg), at: asgAt, id: tk.id, title, assignee: asg.patch.assignee });
      const done = v.status === "done" ? latest(hist, p => p.status === "done") : null, doneAt = when(done?.at);
      if (doneAt) events.push({ type: "completed", login: who(done), at: doneAt, id: tk.id, title });
    } else {
      const at = when(v.createdAt), doneAt = v.status === "done" ? when(v.updatedAt) : 0;
      if (at && v.createdBy) events.push({ type: "task", login: v.createdBy, at, id: tk.id, title, assignee: v.assignee || "" });
      if (doneAt && v.updatedBy) events.push({ type: "completed", login: v.updatedBy, at: doneAt, id: tk.id, title });
    }
  }
  return events;
}

function passes(ev, { actor = "", own = false, members = [], memberSet = null, hidden = HIDDEN_TYPES, hiddenSet = null, query = "", needle: pre = null, text = () => "", lowerText = null } = {}) {
  if (actor && ev.login === actor) { if (!own) return false; }
  else if (memberSet ? (memberSet.size && !memberSet.has(ev.login)) : (members.length && !members.includes(ev.login))) return false;
  const isHidden = k => (hiddenSet ? hiddenSet.has(k) : hidden.includes(k));
  if (ev.type === "edited" && ev.renamed ? (isHidden("edited") && isHidden("moved")) : isHidden(ev.type)) return false;
  const needle = pre !== null ? pre : String(query || "").trim().toLocaleLowerCase();
  return !needle || (lowerText ? lowerText(ev) : String(text(ev) || "").toLocaleLowerCase()).includes(needle);
}

function bulkGroups(rows, action) {
  const time = r => (action === "created" ? r.first || r.at : r.at), clusters = [], bySha = new Map();
  const join = (c, shas) => { for (const s of shas) { c.commits.add(s); const k = bySha.get(s); if (!k || c.index < k.index) bySha.set(s, c); } };
  for (const row of [...rows].sort((a, b) => time(a) - time(b))) {
    const shas = row.commits || [];
    const shared = shas.reduce((best, s) => { const f = bySha.get(s); return f && (!best || f.index < best.index) ? f : best; }, null);
    const last = clusters.at(-1), cluster = shared || (last && time(row) - last.start <= BULK_MS ? last : null);
    if (cluster) { cluster.rows.push(row); join(cluster, shas); }
    else { const c = { index: clusters.length, start: time(row), rows: [row], commits: new Set() }; clusters.push(c); join(c, shas); }
  }
  const groups = [], singles = [];
  for (const c of clusters) {
    if (c.rows.length < BULK_MIN) { singles.push(...c.rows); continue; }
    const left = new Set(c.rows), folders = new Map();
    for (const r of c.rows) {
      const parts = parentOf(r.path).split("/").filter(Boolean);
      for (let d = parts.length; d >= 1; d--) { const f = parts.slice(0, d).join("/"); (folders.get(f) || folders.set(f, []).get(f)).push(r); }
    }
    for (const [folder, members] of [...folders].sort((a, b) => b[0].split("/").length - a[0].split("/").length || a[0].localeCompare(b[0]))) {
      const free = members.filter(r => left.has(r));
      if (free.length < BULK_MIN) continue;
      for (const r of free) left.delete(r);
      groups.push({ folder, rows: free });
    }
    singles.push(...left);
  }
  return { groups, singles };
}

const newest = (a, b) => b.at - a.at || String(a.key || a.path || a.id || "").localeCompare(String(b.key || b.path || b.id || ""));

function aggregate(events) {
  const rows = [], deletions = new Map(), attachments = new Map(), bulk = new Map();
  const add = (m, k, e) => (m.get(k) || m.set(k, []).get(k)).push(e);
  for (const ev of events || []) {
    if (ev.type === "deleted") add(deletions, ev.login, ev);
    else if (ev.type === "attachment") add(attachments, `${ev.login}\u0000${parentOf(ev.path)}`, ev);
    else if (ev.type === "created" || (ev.type === "edited" && !ev.renamed)) add(bulk, `${ev.type}\u0000${ev.login}`, ev);
    else rows.push(ev);
  }
  for (const [k, list] of bulk) {
    const action = k.slice(0, k.indexOf("\u0000")), { groups, singles } = bulkGroups(list, action);
    rows.push(...singles, ...groups.map(g => ({ type: "files", action, login: g.rows[0].login, folder: g.folder, members: g.rows, at: Math.max(...g.rows.map(r => r.at)) })));
  }
  for (const l of deletions.values()) rows.push(l.length === 1 ? l[0] : { type: "deleted", login: l[0].login, folder: commonFolder(l.map(r => parentOf(r.path))), members: l, at: Math.max(...l.map(r => r.at)) });
  for (const l of attachments.values()) rows.push({ type: "attachment", login: l[0].login, folder: parentOf(l[0].path), members: l, at: Math.max(...l.map(r => r.at)) });
  const keyed = new Set();
  return rows.map(ev => {
    const row = { ...ev, ...(ev.members ? { members: [...ev.members].sort(newest) } : {}) };
    const base = `${row.type}:${row.action || ""}:${row.login || ""}:${row.members ? row.folder ?? "" : row.path || row.id || ""}`;
    let key = base;
    for (let n = 2; keyed.has(key); n++) key = `${base}:${n}`;
    keyed.add(key);
    row.key = key;
    row.area = ["task", "assigned", "completed", "decision", "vote", "closed"].includes(row.type) || (row.topic && row.topic.kind !== "document") ? RECORDS : row.type === "release" ? RELEASES : areaOf(row.members ? `${row.folder}/` : row.path);
    return row;
  }).sort(newest);
}

function repeatedNames(rows) {
  const paths = new Map();
  const add = p => { if (!p) return; const n = basename(p).toLocaleLowerCase(); (paths.get(n) || paths.set(n, new Set()).get(n)).add(p); };
  for (const r of rows || []) { if (PAGE_TYPES.has(r.type) && !r.members) add(r.path); for (const m of r.members || []) add(m.path); }
  return new Set([...paths].filter(([, s]) => s.size > 1).map(([n]) => n));
}
function pageTitle(path, repeated = new Set()) {
  const name = basename(path);
  if (!isGeneric(name) && !repeated.has(name.toLocaleLowerCase())) return name;
  const parent = parentOf(path).split("/").at(-1);
  return parent ? `${tail(parent, 16)} / ${name}` : name;
}
function dayKey(at) { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
function groupRows(rows, grouping = "day") {
  const groups = new Map();
  for (const r of rows || []) {
    const key = grouping === "member" ? `member:${r.login || ""}` : grouping === "folder" ? `folder:${r.area ?? ""}` : `day:${dayKey(r.at)}`;
    (groups.get(key) || groups.set(key, { key, rows: [] }).get(key)).rows.push(r);
  }
  for (const g of groups.values()) g.rows.sort(newest);
  return [...groups.values()].sort((a, b) => b.rows[0].at - a.rows[0].at || a.key.localeCompare(b.key));
}

function bodyLines(text) {
  const raw = splitFrontmatter(text, null).body.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), lines = [];
  let fence = "";
  for (const line of raw.split("\n")) {
    const v = line.trim(), m = /^(`{3,}|~{3,}|\$\$)/.exec(v)?.[1] || "";
    if (!v) continue;
    if (m && (!fence || (m[0] === fence[0] && m.length >= fence.length))) {
      if (!(m === "$$" && !fence && v.length > 2 && v.endsWith("$$"))) fence = fence ? "" : m;
      lines.push({ text: v, code: true });
      continue;
    }
    lines.push({ text: v, code: Boolean(fence) });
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
  const old = before == null ? [] : bodyLines(before), now = bodyLines(after), pool = new Map(), added = [], removed = [];
  for (const l of old) pool.set(l.text, (pool.get(l.text) || 0) + 1);
  for (const l of now) { const left = pool.get(l.text) || 0; if (left) pool.set(l.text, left - 1); else added.push(l); }
  for (const l of old) { const left = pool.get(l.text) || 0; if (left) { pool.set(l.text, left - 1); removed.push(l); } }
  const sentence = (lines, skipH = false) => {
    const prose = lines.filter(l => !l.code).map(l => l.text), isH = l => /^#{1,6}\s/.test(l);
    for (const l of skipH ? [...prose.filter(s => !isH(s)), ...prose.filter(isH)] : prose) { const f = firstSentence(l); if (f) return f; }
    return "";
  };
  return { added: added.length, removed: removed.length, sentence: sentence(added, before == null), removedSentence: added.length ? "" : sentence(removed) };
}
function settled(row, res) {
  if (!res || row.type !== "edited") return row;
  return res.body ? { ...row, added: res.added, removed: res.removed, sentence: res.sentence, removedSentence: res.removedSentence } : row.renamed ? { ...row, type: "moved" } : null;
}

module.exports = {
  TYPES, TYPE_IDS, HIDDEN_TYPES, BULK_MIN, RECORDS, RELEASES, basename, parentOf, isGeneric, units, tail, folderLabel,
  pageRows, placeRows, attachmentRows, recordEvents, passes, aggregate, repeatedNames, pageTitle, dayKey, groupRows, whatChanged, settled,
};
