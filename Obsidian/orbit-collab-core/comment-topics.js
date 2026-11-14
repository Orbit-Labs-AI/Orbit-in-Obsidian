"use strict";

// Pure helpers about comment topics, shared by the comment service (comments.js), the discussion view (discussion.js)
// and Board's Posts. Nothing here touches the vault, so the discussion view no longer bundles the comment service.
const { validLogin } = require("../orbit-core/runtime/login");
const { mentions } = require("./markdown");
const { commentTopic } = require("./comment-anchor");

const conflict = record => Object.keys(record?.conflicts || {}).length > 0;
const createdAt = record => record?.history?.[0]?.at || "";
const touchedAt = record => record?.history?.at(-1)?.at || "";
// How long a deletion stays undoable in place ("Deleted · Undo") before the row settles.
const UNDO_MS = 8000;

// The actor's own deletion of one comment that is still undoable in place: a soft delete the actor wrote (the record
// keeps `deleted: true`; its text stays in the journal; an admin's soft delete of another member's comment is written in
// the owner's name and names the admin as `by`) or a deletion receipt hiding it (`hidden` from journal.hidden). Times
// come from the actor's own events or receipt. Returns { mode, until, receipt? } or null.
function recentDeletion(record, hidden, actor, now = Date.now()) {
  if (!actor) return null;
  if (record) {
    if (!record.values?.deleted) return null;
    const event = [...(record.history || [])].reverse().find(item => Object.hasOwn(item?.patch || {}, "deleted"));
    const at = Date.parse(event?.at || ""), author = event?.by || event?.actor;
    return event?.patch.deleted === true && author === actor && at + UNDO_MS > now && at <= now + UNDO_MS ? { mode: "soft", until: at + UNDO_MS } : null;
  }
  const at = Date.parse(hidden?.at || "");
  return hidden?.receipt && hidden.actor === actor && at + UNDO_MS > now && at <= now + UNDO_MS ? { mode: "receipt", until: at + UNDO_MS, receipt: hidden.receipt } : null;
}

// Heading breadcrumb from the store's source record; accepts strings or {text|heading|title}.
const headingsOf = source => (Array.isArray(source?.headings) ? source.headings : [])
  .map(item => typeof item === "string" ? item : item?.text ?? item?.heading ?? item?.title ?? "").map(item => String(item).trim()).filter(Boolean);

// A topic's state for every kind: resolved when it has live root comments and every one of them is resolved. A
// document thread has one root (its record, also when soft-deleted with live replies); task and decision topics have
// one root per conversation started there. `roots` lists the live roots ({ id, owner, resolved, heads, at }) so a view
// can offer Resolve or Reopen to the owners of the roots that would change (only a comment's owner writes it).
// The person in charge of a task or decision topic (`responsible`: a task's owner and assignees, a decision's owner) may
// also close the whole discussion (the maintainer's choice, 2026-10-29): the topic is resolved when its newest comment is
// a resolved root that person wrote (`closedBy`), even while older conversations stay open; any newer comment, a reply
// included, reopens it. Every write stays the comment owner's, so builds before 0.0.7 read the same records without errors.
// Admins (Identity 0.0.9, `admins`) are in charge of every task and decision topic: their closing note is their own
// record (older builds just keep the topic open).
function topicState(kind, record, comments, { admins = [] } = {}) {
  if (kind === "document") {
    const root = record && !conflict(record) ? [{ id: record.id, owner: record.values.owner || "", resolved: Boolean(record.values.resolved), heads: [...(record.heads || [])], at: createdAt(record) }] : [];
    return { resolved: Boolean(record?.values.resolved), roots: root, responsible: [], closedBy: "" };
  }
  const live = comments.filter(r => !r.values.deleted && !conflict(r));
  const roots = live.filter(r => !r.values.parentId)
    .map(r => ({ id: r.id, owner: r.values.owner || "", resolved: Boolean(r.values.resolved), heads: [...(r.heads || [])], at: createdAt(r) }));
  const responsible = [...new Set([record?.values?.owner, ...(kind === "task" ? record?.assignees || (record?.values?.assignee ? [record.values.assignee] : []) : []),
    ...(Array.isArray(admins) ? admins.filter(validLogin) : [])].filter(Boolean))];
  const newest = [...roots].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)).at(-1);
  const latest = live.reduce((at, r) => createdAt(r) > at ? createdAt(r) : at, "");
  const closedBy = newest?.resolved && responsible.includes(newest.owner) && newest.at >= latest && roots.some(root => !root.resolved) ? newest.owner : "";
  return { resolved: roots.length > 0 && (roots.every(root => root.resolved) || Boolean(closedBy)), roots, responsible, closedBy };
}

// Posts data. `kind` is task | mention | request | decision | document; `topicKind` is the
// comment topic (task | decision | document) that renderDiscussion and drafts use.
// `archived(topicKind, id)` hides threads whose source moved into an archive. `admins` (Identity's admins()) join the people
// in charge of task and decision topics, and an admin may resolve or reopen another member's document thread
// (`adminResolve: { allowed: true, waiting: [] }`, else null; the shape of 0.0.9, when it could wait for members'
// builds). `adminReadiness` is accepted and ignored.
// Records are looked up by ID once and a `path` filter applies before people and mentions are computed, so a margin
// that asks for one note pays for that note's threads only.
function discussionTopics({ tasks = [], decisions = [], comments = [], actor, members = [], location = () => ({ status: "detached" }), archived = () => false, hidden = () => null, admins = [] }, { member = "", text = "", path = "" } = {}) {
  const groups = new Map(), who = member === "@me" ? actor : member, admin = Array.isArray(admins) && admins.includes(actor);
  const roots = new Map(), byId = { task: new Map(tasks.map(record => [record.id, record])), decision: new Map(decisions.map(record => [record.id, record])) };
  for (const comment of comments) {
    const topic = commentTopic(comment.values); if (!topic.id) continue;
    const key = `${topic.kind}:${topic.id}`;
    if (!groups.has(key)) groups.set(key, { ...topic, comments: [] });
    groups.get(key).comments.push(comment);
    if (topic.kind === "document" && comment.id === topic.id && !comment.values.parentId && !roots.has(comment.id)) roots.set(comment.id, comment);
  }
  const query = text.trim().toLocaleLowerCase(), result = [];
  for (const group of groups.values()) {
    const record = group.kind === "document" ? roots.get(group.id) : byId[group.kind].get(group.id);
    if (!record && hidden(group.kind, group.id)) continue;
    const source = group.kind === "document" ? { ...location(group.id) } : record?.source || { path: record?.values.note || "" };
    const originalPath = group.kind === "document" ? record?.values.anchor?.path || "" : source.path || "";
    if (path && (source.path || originalPath) !== path) continue;
    if (archived(group.kind, group.id)) continue;
    // A document thread is titled by its passage as it reads now (it follows edits and re-selections).
    const title = group.kind === "document" ? (source.status === "attached" && !source.deleted && source.quote) || record?.values.anchor?.quote || originalPath : record?.values.title;
    const participants = group.kind === "decision" ? [...(record?.values.eligible || []), ...(record?.values.editors || [])]
      : record?.assignees || (record?.values.assignee ? [record.values.assignee] : []);
    // Legacy tombstones (`deleted`) are not comments: they add no author, activity or count.
    const live = group.comments.filter(r => !conflict(r) && !r.values.deleted);
    if (query && ![title, source.path, originalPath, ...live.map(r => r.values.text)].some(value => (value || "").toLocaleLowerCase().includes(query))) continue;
    const authors = [...new Set(live.map(r => r.values.owner).filter(Boolean))], mentioned = new Set();
    for (const comment of live) for (const login of mentions(comment.values.text || "", members)) mentioned.add(login);
    if (group.kind !== "document") for (const login of mentions([record?.values.title, record?.source?.text].filter(value => typeof value === "string").join("\n"), members)) mentioned.add(login);
    const people = new Set([record?.values.owner, ...participants, ...authors, ...mentioned].filter(Boolean));
    if (member && !(who && (member === "@unassigned" ? !participants.length : people.has(who)))) continue;
    const ordered = [...live].sort((a, b) => createdAt(a).localeCompare(createdAt(b)));
    const lastActivity = live.map(touchedAt).reduce((latest, at) => at > latest ? at : latest, "");
    const target = who && who !== "@unassigned" ? who : actor;
    const relevance = !target ? [] : [
      authors.includes(target) && "author", record?.values.owner === target && "owner",
      group.kind !== "decision" && participants.includes(target) && "assignee", group.kind === "decision" && participants.includes(target) && "eligible",
      mentioned.has(target) && "mentioned",
    ].filter(Boolean);
    const kind = group.kind === "task" && ["mention", "request"].includes(record?.nativeKind) ? record.nativeKind : group.kind;
    const adminResolve = group.kind === "document" && actor && admin && record && record.values.owner !== actor
      ? { allowed: true, waiting: [] } : null;
    result.push({ ...group, kind, topicKind: group.kind, record, source, originalPath, path: source.path || originalPath || "", headings: headingsOf(group.kind === "document" ? null : record?.source),
      title: title || "Unavailable topic", people: [...people], participants, authors, mentioned: [...mentioned],
      commentCount: live.length, lastActivity, latest: ordered.at(-1) || null, relevance, relevantTo: target || "", adminResolve, ...topicState(group.kind, record, group.comments, { admins }) });
  }
  return result;
}
// The admin role (Identity API 0.0.9, the team's maintainers; older Identity builds name none). An admin closes any task
// or decision discussion with a closing note and changes another member's comment in everything but its words: the
// journal writes such a change in the owner's name with an admin receipt, a form every build reads, so nothing waits
// for members' builds (`ready` is true for every admin, `waiting` stays empty). Never throws.
function adminsOf(api) {
  try { const list = typeof api?.admins === "function" ? api.admins() : []; return Array.isArray(list) ? list.filter(validLogin) : []; } catch { return []; }
}
function adminAccess(api, actor) {
  let admin = false;
  try { actor = actor === undefined ? api?.getActor?.() : actor; admin = Boolean(actor) && typeof api?.isAdmin === "function" && api.isAdmin(actor) === true; } catch { admin = false; }
  return { admin, ready: admin, waiting: [], readiness: admin ? { ready: true, waiting: [] } : null };
}
module.exports = { discussionTopics, topicState, recentDeletion, adminAccess, adminsOf, UNDO_MS };
