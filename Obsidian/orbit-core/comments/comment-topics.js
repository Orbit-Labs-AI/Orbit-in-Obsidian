"use strict";

const { validLogin } = require("../runtime/login");
const { mentions } = require("../collab/mentions");
const { commentTopic } = require("../collab/comment-anchor");
const { assigneesOf, waitingOf, isAssigned } = require("../collab/assignees");

const UNDO_MS = 8000;
const conflict = r => Object.keys(r?.conflicts || {}).length > 0;
const createdAt = r => r?.history?.[0]?.at || "";
const touchedAt = r => r?.history?.at(-1)?.at || "";

function recentDeletion(record, hidden, actor, now = Date.now()) {
  if (!actor) return null;
  if (record) {
    if (!record.values?.deleted) return null;
    const ev = [...(record.history || [])].reverse().find(e => Object.hasOwn(e?.patch || {}, "deleted"));
    const at = Date.parse(ev?.at || "");
    return ev?.patch.deleted === true && (ev.by || ev.actor) === actor && at + UNDO_MS > now && at <= now + UNDO_MS ? { mode: "soft", until: at + UNDO_MS } : null;
  }
  const at = Date.parse(hidden?.at || "");
  return hidden?.receipt && hidden.actor === actor && at + UNDO_MS > now && at <= now + UNDO_MS ? { mode: "receipt", until: at + UNDO_MS, receipt: hidden.receipt } : null;
}

const headingsOf = src => (Array.isArray(src?.headings) ? src.headings : []).map(h => String(typeof h === "string" ? h : h?.text ?? h?.heading ?? h?.title ?? "").trim()).filter(Boolean);

function topicState(kind, record, comments, { admins = [] } = {}) {
  const toRoot = r => ({ id: r.id, owner: r.values.owner || "", resolved: Boolean(r.values.resolved), heads: [...(r.heads || [])], at: createdAt(r) });
  if (kind === "document") return { resolved: Boolean(record?.values.resolved), roots: record && !conflict(record) ? [toRoot(record)] : [], responsible: [], closedBy: "" };
  const live = comments.filter(r => !r.values.deleted && !conflict(r)), roots = live.filter(r => !r.values.parentId).map(toRoot);
  const responsible = [...new Set([record?.values?.owner, ...(kind === "task" ? assigneesOf(record) : []), ...(Array.isArray(admins) ? admins.filter(validLogin) : [])].filter(Boolean))];
  const newest = [...roots].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)).at(-1);
  const latest = live.reduce((at, r) => (createdAt(r) > at ? createdAt(r) : at), "");
  const closedBy = newest?.resolved && responsible.includes(newest.owner) && newest.at >= latest && roots.some(r => !r.resolved) ? newest.owner : "";
  return { resolved: roots.length > 0 && (roots.every(r => r.resolved) || Boolean(closedBy)), roots, responsible, closedBy };
}

function discussionTopics({
  tasks = [], decisions = [], comments = [], actor, members = [],
  location = () => ({ status: "detached" }), archived = () => false, hidden = () => null, admins = [],
}, { member = "", text = "", path = "" } = {}) {
  const groups = new Map(), roots = new Map(), byId = { task: new Map(tasks.map(r => [r.id, r])), decision: new Map(decisions.map(r => [r.id, r])) };
  const who = member === "@me" ? actor : member, admin = Array.isArray(admins) && admins.includes(actor), query = text.trim().toLocaleLowerCase(), result = [];
  for (const c of comments) {
    const tp = commentTopic(c.values);
    if (!tp.id) continue;
    const key = `${tp.kind}:${tp.id}`;
    (groups.get(key) || groups.set(key, { ...tp, comments: [] }).get(key)).comments.push(c);
    if (tp.kind === "document" && c.id === tp.id && !c.values.parentId && !roots.has(c.id)) roots.set(c.id, c);
  }
  for (const g of groups.values()) {
    const isDoc = g.kind === "document", record = isDoc ? roots.get(g.id) : byId[g.kind].get(g.id);
    if (!record && hidden(g.kind, g.id)) continue;
    const source = isDoc ? { ...location(g.id) } : record?.source || { path: record?.values.note || "" };
    const originalPath = isDoc ? record?.values.anchor?.path || "" : source.path || "", curPath = source.path || originalPath || "";
    if ((path && curPath !== path) || archived(g.kind, g.id)) continue;
    const title = isDoc ? (source.status === "attached" && !source.deleted && source.quote) || record?.values.anchor?.quote || originalPath : record?.values.title;
    const participants = g.kind === "decision" ? [...(record?.values.eligible || []), ...(record?.values.editors || [])] : assigneesOf(record);
    const live = g.comments.filter(r => !conflict(r) && !r.values.deleted);
    if (query && ![title, source.path, originalPath, ...live.map(r => r.values.text)].some(v => (v || "").toLocaleLowerCase().includes(query))) continue;
    const authors = [...new Set(live.map(r => r.values.owner).filter(Boolean))], mentioned = new Set();
    for (const c of live) for (const l of mentions(c.values.text || "", members)) mentioned.add(l);
    if (!isDoc) for (const l of mentions([record?.values.title, record?.source?.text].filter(v => typeof v === "string").join("\n"), members)) mentioned.add(l);
    const people = new Set([record?.values.owner, ...participants, ...(g.kind === "task" ? waitingOf(record) : []), ...authors, ...mentioned].filter(Boolean));
    if (member && !(who && (member === "@unassigned" ? !participants.length : people.has(who)))) continue;
    const ordered = [...live].sort((a, b) => createdAt(a).localeCompare(createdAt(b)));
    const lastActivity = live.reduce((max, r) => (touchedAt(r) > max ? touchedAt(r) : max), "");
    const target = who && who !== "@unassigned" ? who : actor;
    const relevance = !target ? [] : [
      authors.includes(target) && "author", record?.values.owner === target && "owner",
      g.kind !== "decision" && isAssigned(record, target) && "assignee",
      g.kind === "decision" && participants.includes(target) && "eligible", mentioned.has(target) && "mentioned",
    ].filter(Boolean);
    result.push({
      ...g, kind: g.kind === "task" && ["mention", "request"].includes(record?.nativeKind) ? record.nativeKind : g.kind,
      topicKind: g.kind, record, source, originalPath, path: curPath, headings: headingsOf(isDoc ? null : record?.source),
      title: title || "Unavailable topic", people: [...people], participants, authors, mentioned: [...mentioned],
      commentCount: live.length, lastActivity, latest: ordered.at(-1) || null, relevance, relevantTo: target || "",
      adminResolve: isDoc && actor && admin && record && record.values.owner !== actor ? { allowed: true, waiting: [] } : null,
      ...topicState(g.kind, record, g.comments, { admins }),
    });
  }
  return result;
}

function reactionSummary(records, commentId, actor) {
  const result = { like: 0, dislike: 0, own: "neutral", excluded: 0 }, groups = new Map();
  for (const r of records) {
    if (r.values?.commentId !== commentId) continue;
    const owner = r.values.owner;
    if (!validLogin(owner) || r.id !== `${commentId}--${owner}`) { result.excluded++; continue; }
    (groups.get(owner) || groups.set(owner, new Map()).get(owner)).set(JSON.stringify([r.heads, r.values, r.conflicts]), r);
  }
  for (const [owner, versions] of groups) {
    const rec = [...versions.values()][0], val = rec.values.value;
    if (versions.size !== 1 || conflict(rec) || !["like", "dislike", "neutral"].includes(val)) { result.excluded++; continue; }
    if (val !== "neutral") result[val]++;
    if (owner === actor) result.own = val;
  }
  return result;
}

const adminsOf = api => { try { const l = typeof api?.admins === "function" ? api.admins() : []; return Array.isArray(l) ? l.filter(validLogin) : []; } catch { return []; } };
const adminAccess = (api, actor) => {
  try { const who = actor === undefined ? api?.getActor?.() : actor; return { admin: Boolean(who) && typeof api?.isAdmin === "function" && api.isAdmin(who) === true }; }
  catch { return { admin: false }; }
};

module.exports = { discussionTopics, topicState, recentDeletion, reactionSummary, adminAccess, adminsOf, UNDO_MS };
