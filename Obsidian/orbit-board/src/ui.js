"use strict";

const { MarkdownRenderer, Menu, setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { normalize, blocks, displayLines } = require("../../orbit-collab-core/excerpt");
const { canEdit } = require("../../orbit-collab-core/permissions");
const { t, language } = require("../../orbit-core/runtime/i18n");
const relevance = require("../../orbit-collab-core/relevance");
const { sanitizeRenderedDom, escapeHtmlOutsideCode: coreEscapeHtml } = require("../../orbit-core/markdown/safe-markdown");
const { PRIORITIES } = require("../../orbit-core/collab/core-constants");
const { safeNotePath } = require("../../orbit-core/storage/vault-paths");
const graph = require("../../orbit-collab-core/task-graph");

const VIEW_TYPE = "orbit-board";
const DRAG_TYPE = "application/x-orbit-board-task";
const OTHER_ASSIGNEES = "@unregistered";
const MEMBER_ROOT = "团队/成员与分工";
const COMMENTS_MISSING = "Enable Orbit Comments to read and write comments.";
const TASK_FIELDS = [
  "title", "description", "status", "assignee", "priority", "labels", "project",
  "cycle", "due", "note", "decisionId", "blockedBy", "rank", "archived", "parentId", "permission",
];
const { MENTION_KINDS, assigneesOf } = relevance;
const PERMISSION_LABELS = { team: "Team", participants: "Participants", owner: "Owner only" };
const STATUS_LABELS = {
  backlog: "Backlog", todo: "Todo", "in-progress": "In progress", "in-review": "In review",
  done: "Done", canceled: "Canceled", archived: "Archived",
};
const DEFAULT_TASK = {
  title: "", description: "", status: "todo", assignee: "", priority: "none",
  labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [],
  rank: 1024, archived: false, parentId: "", permission: "team",
};
const FIELD_LABELS = {
  parentId: "Parent task", decisionId: "Linked decision", taskId: "Linked task",
  blockedBy: "Blocked by", permission: "Permissions", assignee: "Assigned to", due: "Due date",
};
const PRIORITY_RANK = Object.freeze(Object.fromEntries(PRIORITIES.map((id, i) => [id, i])));
const NATURAL_ORDER = { priority: "desc", due: "asc", updated: "desc", title: "asc", created: "desc" };
const ZERO_PROGRESS = Object.freeze({ done: 0, total: 0 });
const FRIENDLY_ID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b[0-9a-f]{40,64}\b/gi;
const LOCAL_ASSET = /^app:\/\/obsidian\.md\//i;
const SAFE_LINKS = new Set(["http:", "https:", "mailto:"]);
const UNSAFE_MEDIA = ["VIDEO", "AUDIO", "SOURCE", "TRACK", "IMAGE", "FEIMAGE"];

const pluginApi = (app, id) => {
  try { return app?.plugins?.plugins?.[id]?.api || null; } catch { return null; }
};

function element(parent, tag, className, text) {
  const node = parent.ownerDocument.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = t(String(text));
  parent.appendChild(node);
  return node;
}

function input(parent, type = "text", value = "") {
  const node = element(parent, "input");
  node.type = type;
  if (type === "checkbox") node.checked = Boolean(value);
  else node.value = String(value ?? "");
  return node;
}

function options(sel, entries, value, preserveFocus = false) {
  const choices = entries.map(e => typeof e === "string" ? [e, e] : e);
  if (value && !choices.some(([id]) => id === value)) choices.push([value, t("Unavailable selection")]);
  if (preserveFocus && sel.ownerDocument.activeElement === sel) return;
  const sig = JSON.stringify(choices);
  if (sel.dataset.options !== sig) {
    sel.replaceChildren();
    for (const [id, text, disabled] of choices) {
      const opt = element(sel, "option", "", text);
      opt.value = id;
      opt.disabled = Boolean(disabled);
    }
    sel.dataset.options = sig;
  }
  sel.value = value;
}

function select(parent, entries, value) {
  const node = element(parent, "select");
  options(node, entries, value);
  return node;
}

function property(parent, name, help, wide = false) {
  const wrap = element(parent, "label", `orbit-board-property${wide ? " is-wide" : ""}`);
  element(wrap, "span", "orbit-board-property-name", name);
  if (help) element(wrap, "span", "orbit-board-help", help);
  return wrap;
}

const titleCase = v => STATUS_LABELS[v] || (v ? v[0].toUpperCase() + v.slice(1) : "None");
const conflicted = r => Boolean(r?.conflicts && Object.keys(r.conflicts).length);
const copy = v => JSON.parse(JSON.stringify(v));
const display = v => v === undefined ? "Not set" : typeof v === "string" ? (v || "—") : JSON.stringify(v, null, 2);
const short = (v, n = 140) => { const s = display(v); return s.length > n ? `${s.slice(0, n)}…` : s; };
const dateTime = v => { if (!v) return t("Time unavailable"); const d = new Date(v); return Number.isFinite(d.getTime()) ? d.toLocaleString() : String(v); };
const friendly = v => { const s = String(v ?? ""); return s.length < 36 ? s : s.replace(FRIENDLY_ID_RE, t("Reference")); };
const taskTitle = r => friendly(r?.values?.title) || t(conflicted(r) ? "Task needs resolution" : "Untitled task");
const fileName = p => String(p || "").split("/").at(-1).replace(/\.md$/i, "");
const noteName = p => friendly(fileName(p));
const stripMd = s => friendly(String(s ?? "")
  .replace(/<!--[\s\S]*?-->/g, "")
  .replace(/\s+\^[\w-]+\s*$/, "")
  .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, target, alias) => alias || target)
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
  .replace(/\*\*|__|~~|==|`/g, ""));
const plainTitleOf = r => stripMd(taskTitle(r)).trim();
const plainLine = s => stripMd(s).replace(/^#+\s*|^\s*(?:[-*+>]|\d+[.)])\s+/gm, "").split("\n").map(l => l.trim()).filter(Boolean).join(" ");
const inlineMark = (parent, opts) => kitControls().inlineMark(parent, opts);
const richText = (r, full = false) => String((full ? r.source?.text || r.values.description || r.values.title : r.values.title) || "").replace(/<!--\s*orbit-[\s\S]*?-->/g, "").replace(/\s+\^orbit-[\w-]+(?=\s|$)/g, "");
const fieldLabel = f => t(FIELD_LABELS[f] || titleCase(f));
const emptyFilters = () => ({ assignee: "", status: "", priority: "", label: "", project: "", cycle: "", query: "" });
const documentLinks = r => r?.source?.personal ? [...(r.values.links || [])] : (r?.values?.note && r.values.note !== r.source?.path ? [r.values.note] : []);
const rank = r => Number.isFinite(r.values.rank) ? r.values.rank : 0;
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const isOverdue = v => Boolean(v?.due) && v.due < localDay() && v.status !== "done" && v.status !== "canceled";
const taskLocation = r => r?.source?.path ? "source" : r?.values?.note ? "note" : "";
const holdsRelated = r => Boolean(r?.source && (r.source.managed || r.source.documentTask));
const isQuarantinedTask = (snap, tsk) => Boolean(tsk?.source?.path && (snap?.quarantined || []).includes(tsk.source.path));
const commentsPlaceholder = p => element(p, "p", "orbit-board-comments-missing", COMMENTS_MISSING);
const adminState = app => ({ admin: pluginApi(app, "orbit-identity")?.isAdmin?.() === true });
const kitLoading = () => require("../../orbit-core/ui/loading");
const kitControls = () => require("../../orbit-core/ui/controls");
const escapeHtmlOutsideCode = s => coreEscapeHtml(String(s ?? "").replace(/\0/g, "\uFFFD"));

function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every(k => Object.hasOwn(b, k) && same(a[k], b[k]));
}

function sourceMarkdown(record) {
  const text = record?.source?.text;
  if (typeof text !== "string" || !text.trim()) return richText(record, true);
  const src = normalize(text);
  return displayLines(src.split("\n"), [...new Set(blocks(src).map(b => b.type))]) || richText(record, true);
}

function urlParts(v) {
  const c = String(v ?? "").replace(/[\u0000-\u0020\u007f]+/g, "");
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(c);
  return { c, s: m ? `${m[1].toLowerCase()}:` : "", rel: c.startsWith("//") };
}
const safeLink = v => { const u = urlParts(v); return !u.c || (!u.rel && (!u.s || SAFE_LINKS.has(u.s))); };
const safeMedia = v => { const u = urlParts(v); return Boolean(u.c) && !u.rel && (!u.s || LOCAL_ASSET.test(u.c)); };
const badSrcset = v => v.split(",").map(p => p.trim().split(/\s+/)[0]).filter(Boolean).some(u => !safeMedia(u));

function sanitizeBoardMarkdown(root) {
  if (typeof root?.querySelectorAll !== "function") return root;
  const saved = new WeakMap();
  for (const img of Array.from(root.querySelectorAll("img"))) {
    const { c } = urlParts(img.getAttribute?.("src") || "");
    if (c && LOCAL_ASSET.test(c)) saved.set(img, c);
  }
  sanitizeRenderedDom(root, { extraBlockedTags: UNSAFE_MEDIA });
  for (const node of Array.from(root.querySelectorAll("*"))) {
    if (!node?.parentNode) continue;
    const tag = String(node.tagName || "").toUpperCase();
    if (tag === "IMG") {
      const prev = saved.get(node);
      if (prev && !node.getAttribute?.("src")) node.setAttribute?.("src", prev);
      if (!safeMedia(node.getAttribute?.("src") || "") || badSrcset(node.getAttribute?.("srcset") || "")) {
        const alt = String(node.getAttribute?.("alt") || "").trim();
        node.ownerDocument?.createTextNode ? node.replaceWith(node.ownerDocument.createTextNode(alt ? `[${alt}]` : "")) : node.remove();
        continue;
      }
    }
    for (const a of Array.from(node.attributes || [])) {
      const n = String(a.name || "").toLowerCase(), val = String(a.value || "");
      if (n === "background"
        || (["href", "xlink:href", "action", "formaction", "data-href"].includes(n) && !safeLink(val))
        || (["src", "poster", "data"].includes(n) && !safeMedia(val))
        || (n === "srcset" && badSrcset(val))) node.removeAttribute(a.name);
    }
    if (tag === "A" && /^https?:/i.test(node.getAttribute?.("href") || "")) node.setAttribute?.("rel", "noopener noreferrer");
  }
  return root;
}

function renderMarkdown(app, parent, text, sourcePath, owner) {
  const target = element(parent, "div", "orbit-board-rich markdown-rendered");
  void Promise.resolve(MarkdownRenderer.render(app, escapeHtmlOutsideCode(text || ""), target, sourcePath || "", owner)).then(() => {
    sanitizeBoardMarkdown(target);
    for (const m of target.querySelectorAll?.(".orbit-mention") || []) {
      if (m.nextSibling?.nodeType === 3) m.nextSibling.textContent = m.nextSibling.textContent.replace(/^\s+(?=[：，。；、！？）】」』])/u, "");
      if (m.previousSibling?.nodeType === 3) m.previousSibling.textContent = m.previousSibling.textContent.replace(/(?<=[（【「『])\s+$/u, "");
    }
  }, () => { target.textContent = t("Preview unavailable. Open the source to read this content."); });
  return target;
}

const entryCache = new WeakMap();
function entryLabels(records, fallback) {
  const byKind = entryCache.get(records) || entryCache.set(records, new Map()).get(records);
  const key = `${fallback}:${language()}`;
  if (byKind.has(key)) return byKind.get(key);
  const counts = new Map(), used = new Set();
  const map = new Map([...records].sort((a, b) => a.id.localeCompare(b.id)).map(r => {
    const title = friendly(r.values.title) || t(fallback);
    const src = r.source?.managed ? r.values.project : (friendly(r.source?.path || r.values.note || "") && `${friendly(r.source?.path || r.values.note || "")}:${(r.source?.line || 0) + 1}`);
    const base = src ? `${title} — ${src}` : title;
    let c = (counts.get(base) || 0) + 1, uniq = c > 1 ? `${base} (${c})` : base;
    while (used.has(uniq)) uniq = `${base} (${++c})`;
    counts.set(base, c);
    used.add(uniq);
    return [r.id, `${uniq}${conflicted(r) ? ` · ${t("Conflict")}` : ""}`];
  }));
  byKind.set(key, map);
  return map;
}

function fieldValue(field, value, snapshot = {}, record) {
  const lookup = (list, id, fb) => (list ? entryLabels(list, fb).get(id) : null) || t(fb);
  if (field === "parentId" || field === "taskId") return value ? lookup(snapshot.tasks, value, "Unavailable task") : t("None");
  if (field === "blockedBy") return (value || []).map(id => lookup(snapshot.tasks, id, "Unavailable task")).join(", ") || t("None");
  if (field === "decisionId") return value ? lookup(snapshot.decisions, value, "Unavailable decision") : t("None");
  if (field === "permission") return t(PERMISSION_LABELS[value] || "Team");
  if (field === "outcome") return value ? friendly(record?.values.options?.find(o => o.id === value)?.label) || t("Unavailable option") : t("Not finalized");
  if (field === "options") return (value || []).map(o => friendly(o.label)).join("\n");
  if (typeof value === "boolean") return t(value ? "Yes" : "No");
  return friendly(t(display(value)));
}

function docPolicyOf(r) {
  if (!r?.values) return null;
  return { permission: r.values.permission, owner: r.values.owner, editors: r.values.editors, assignees: r.assignees || (r.values.assignee ? [r.values.assignee] : []) };
}

function noteAccessRefusal(app, api, path, { action = "edit", actor, to, doc } = {}) {
  if (typeof api?.access?.can !== "function" || !path) return null;
  const resolved = actor !== undefined ? actor : api.getActor?.();
  const opts = { ...(resolved !== undefined ? { actor: resolved } : {}), ...(to ? { to } : {}), ...(doc ? { doc } : {}) };
  let v = null;
  try { v = api.access.can(action, path, opts); }
  catch { return { text: t("Access rules are still loading. Wait a moment and try again."), verdict: { ok: false, reason: "loading", enforced: true }, owners: [] }; }
  if (!v || v.ok || (v.enforced === false && !["loading", "protected", "manage", "unknown"].includes(v.reason))) return null;
  let text = "";
  if (typeof api.access.refusalText === "function") { try { text = api.access.refusalText(v, action, path); } catch {} }
  if (!text) {
    const preset = { loading: "Access rules are still loading. Wait a moment and try again.", unknown: "Configure a GitHub noreply Git email, then refresh Orbit Identity before writing.", document: "You do not have permission to edit this item." }[v.reason];
    const owners = (v.owners || []).map(l => `@${l}`).join(language() === "en" ? ", " : "、");
    text = preset ? t(preset) : owners ? t("{owners} in charge · you cannot edit this note", { owners }) : t("You cannot edit this note");
  }
  return { text, verdict: v, owners: v.owners || [] };
}

async function assertNoteAccess(app, api, path, opts = {}) {
  if (typeof api?.access?.can !== "function" || !path) return null;
  let refusal = noteAccessRefusal(app, api, path, opts);
  if (refusal?.verdict?.reason === "loading" && typeof api.access.ready === "function") {
    try { await api.access.ready(); } catch {}
    refusal = noteAccessRefusal(app, api, path, opts);
  }
  if (refusal) throw new Error(refusal.text);
  return null;
}

function memberTaskNotePath(app, snapshot, login) {
  const norm = String(login || "").trim().toLowerCase();
  if (!norm) return "";
  const suffix = ` (@${norm})/任务与待办.md`.toLowerCase();
  const known = snapshot?.tasks?.find(r => r.source?.personal && String(r.source.path || "").toLowerCase().endsWith(suffix));
  if (known) return friendly(known.source.path);
  const label = memberLabelMap(snapshot).get(login) || login;
  const root = app?.plugins?.plugins?.["orbit-identity"]?.settings?.memberRoot;
  return `${typeof root === "string" && root ? root : MEMBER_ROOT}/${label} (@${login})/任务与待办.md`;
}

function taskCreateTargetPath(app, api, snapshot, values = {}, { candidate = null } = {}) {
  const actor = snapshot?.actor || api?.getActor?.() || "";
  const assignees = Array.isArray(values?.assignees) ? values.assignees : (values?.assignee ? [values.assignee] : []);
  if (candidate) {
    const login = assignees.includes(actor) ? actor : assignees[0] || actor;
    return login ? memberTaskNotePath(app, snapshot, login) : "";
  }
  const parent = !assignees.length && values?.parentId ? taskIndexOf(snapshot?.tasks)?.byId.get(values.parentId) : null;
  if (parent?.source?.personal && parent.source.path) return parent.source.path;
  const login = assignees[0] || actor;
  return login ? memberTaskNotePath(app, snapshot, login) : "";
}

function canWriteTask(record, actor, resolve = false, api = null, app = null) {
  if (!record || record.lifecycle) return false;
  const allowed = resolve && !record.conflicts?.permission && !record.conflicts?.owner ? canEdit({ ...record, conflicts: {} }, actor) : canEdit(record, actor);
  return allowed && !(api && record.source?.path && noteAccessRefusal(app, api, record.source.path, { action: "edit", actor, doc: docPolicyOf(record) }));
}

function hierarchy(records) {
  const byId = new Map(records.map(r => [r.id, r])), children = new Map(), seen = new Set(), out = [];
  for (const r of records) {
    const p = r.values.parentId !== r.id && byId.has(r.values.parentId) ? r.values.parentId : "";
    (children.get(p) || children.set(p, []).get(p)).push(r);
  }
  const walk = roots => {
    const stack = roots.map(r => [r, 0]).reverse();
    while (stack.length) {
      const [r, depth] = stack.pop();
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      out.push({ record: r, depth });
      stack.push(...(children.get(r.id) || []).map(c => [c, depth + 1]).reverse());
    }
  };
  walk(children.get("") || []);
  for (const r of records) if (!seen.has(r.id)) walk([r]);
  return out;
}

const mix = (h, s) => {
  if (typeof s !== "string" || !s.length) return Math.imul(h ^ 23, 16777619) >>> 0;
  const n = s.length;
  return Math.imul(Math.imul(Math.imul(Math.imul(h ^ n, 16777619) ^ s.charCodeAt(0), 16777619) ^ s.charCodeAt(n - 1), 16777619) ^ s.charCodeAt(n >> 1), 16777619) >>> 0;
};

const memberCache = new WeakMap(), memberArrayCache = new WeakMap();
function memberData(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return { entries: [], index: new Map(), rawLabels: new Map() };
  const hit = memberCache.get(snapshot);
  if (hit) return hit;
  const list = snapshot.members, actor = snapshot.actor || "";
  let stamp = 2166136261;
  if (Array.isArray(list)) {
    for (const m of list) {
      stamp = mix(mix(stamp, m?.id), m?.values?.label);
      if (conflicted(m)) stamp = Math.imul(stamp ^ 7, 16777619) >>> 0;
    }
    const arrHit = memberArrayCache.get(list)?.get(actor);
    if (arrHit && arrHit.len === list.length && arrHit.stamp === stamp) { memberCache.set(snapshot, arrHit.data); return arrHit.data; }
  }
  const rawLabels = new Map();
  for (const m of list || []) if (!conflicted(m)) rawLabels.set(m.id, m.values?.label || m.id);
  if (actor && !rawLabels.has(actor)) rawLabels.set(actor, actor);
  const entries = [...rawLabels].sort(([a], [b]) => a.localeCompare(b)).map(([id, l]) => [id, l === id ? `@${id}` : `${l} · @${id}`]);
  const data = { entries, index: new Map(entries), rawLabels };
  if (Array.isArray(list)) (memberArrayCache.get(list) || memberArrayCache.set(list, new Map()).get(list)).set(actor, { len: list.length, stamp, data });
  memberCache.set(snapshot, data);
  return data;
}
const memberEntries = s => memberData(s).entries;
const memberIndex = s => memberData(s).index;
const memberLabelMap = s => memberData(s).rawLabels;
const hasOnlyUnregisteredAssignees = (task, members) => { const a = assigneesOf(task); return a.length > 0 && !a.some(id => members.has(id)); };

const taskIndexCache = new WeakMap();
function taskIndexOf(tasks) {
  if (!Array.isArray(tasks)) return null;
  let stamp = 2166136261;
  for (const rec of tasks) {
    if (!rec) { stamp = Math.imul(stamp ^ 11, 16777619) >>> 0; continue; }
    const v = rec.values || {};
    for (const s of [rec.id, rec.heads?.[0], rec.nativeKind, v.status, v.priority, v.parentId, v.due, v.project, v.title, v.sourceId]) stamp = mix(stamp, s);
    const flags = (v.archived ? 1 : 0) | (conflicted(rec) ? 2 : 0) | ((rec.assignees?.length || (v.assignee ? 1 : 0)) << 2)
      | ((v.blockedBy?.length || 0) << 6) | ((v.related?.length || 0) << 10) | ((v.mentions?.length || 0) << 14) | ((v.labels?.length || 0) << 18);
    stamp = Math.imul(stamp ^ flags, 16777619) >>> 0;
  }
  const hit = taskIndexCache.get(tasks);
  if (hit && hit.len === tasks.length && hit.stamp === stamp) return hit;
  const byId = new Map(), progressById = new Map(), reverseRelatedById = new Map(), assigned = new Map();
  for (const r of tasks) {
    if (!r?.id) continue;
    byId.set(r.id, r);
    const v = r.values;
    if (!v) continue;
    const isMent = r.nativeKind === "mention" || r.nativeKind === "request";
    if (v.parentId && v.parentId !== r.id && !isMent && v.status !== "canceled" && !v.archived) {
      const p = progressById.get(v.parentId) || progressById.set(v.parentId, { done: 0, total: 0 }).get(v.parentId);
      p.total++;
      if (v.status === "done") p.done++;
    }
    for (const target of Array.isArray(v.related) ? v.related : []) {
      if (target && target !== r.id) (reverseRelatedById.get(target) || reverseRelatedById.set(target, []).get(target)).push(r.id);
    }
  }
  const relationCtx = { converted: relevance.convertedMentions(tasks), assigned: l => assigned.get(l) || assigned.set(l, relevance.assignedDocuments(tasks, l)).get(l) };
  const entry = { len: tasks.length, stamp, byId, progressById, reverseRelatedById, relationCtx, visibleCache: new Map() };
  taskIndexCache.set(tasks, entry);
  return entry;
}

const relationCache = new WeakMap();
function relations(snapshot) {
  let ctx = relationCache.get(snapshot);
  if (!ctx) {
    const tasks = snapshot.tasks || [];
    ctx = taskIndexOf(tasks)?.relationCtx || { converted: relevance.convertedMentions(tasks), assigned: l => relevance.assignedDocuments(tasks, l) };
    relationCache.set(snapshot, ctx);
  }
  return ctx;
}

const filterList = v => Array.isArray(v) ? v : v ? String(v).split("\n").filter(Boolean) : [];
const haystackCache = new WeakMap();
function searchHaystack(task) {
  const v = task.values, path = task.source?.path || "", labels = Array.isArray(v.labels) ? v.labels.join("\u0001") : "";
  const hit = v && typeof v === "object" ? haystackCache.get(v) : null;
  if (hit && hit.id === task.id && hit.path === path && hit.title === v.title && hit.desc === v.description && hit.assignee === v.assignee && hit.project === v.project && hit.cycle === v.cycle && hit.note === v.note && hit.labels === labels) return hit.text;
  const text = [task.id, v.title, v.description, v.assignee, v.project, v.cycle, path, v.note, ...(v.labels || [])].filter(Boolean).join("\n").toLocaleLowerCase();
  if (v && typeof v === "object") haystackCache.set(v, { id: task.id, path, title: v.title, desc: v.description, assignee: v.assignee, project: v.project, cycle: v.cycle, note: v.note, labels, text });
  return text;
}

function compileTaskFilter(state, actor, context = {}) {
  const f = state.filters, toSet = l => l.length ? new Set(l) : null;
  const statusSet = toSet(filterList(f.status)), showArchived = Boolean(statusSet?.has("archived"));
  const prioritySet = toSet(filterList(f.priority)), projectSet = toSet(filterList(f.project));
  const cycleSet = toSet(filterList(f.cycle)), labelSet = toSet(filterList(f.label));
  const people = filterList(f.assignees), peopleUnassigned = people.includes("@unassigned"), peopleSet = toSet(people.filter(p => p !== "@unassigned"));
  const dueKinds = filterList(f.due), now = dueKinds.length ? new Date() : null;
  const today = now ? localDay(now) : "", week = now ? localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7)) : "";
  const query = String(f.query || "").trim().toLocaleLowerCase();
  return task => {
    if (conflicted(task)) return false;
    const v = task.values;
    if (v.archived ? !showArchived : statusSet && !statusSet.has(v.status)) return false;
    const member = f.assignee;
    if (member) {
      if (member === "@unassigned") { if (assigneesOf(task).length) return false; }
      else if (!member.startsWith("@") || member === "@me") {
        const login = member === "@me" ? actor : member;
        if (!login) return false;
        const ok = (task.nativeKind === "mention" || task.nativeKind === "request")
          ? relevance.mentionRelated(task, login, { converted: context.converted, assignedDocuments: context.assigned(login), broadcast: context.broadcast === true })
          : member === "@me" ? relevance.taskRelated(v.archived ? { ...task, values: { ...v, archived: false } } : task, login) : assigneesOf(task).includes(login);
        if (!ok) return false;
      }
    }
    if (prioritySet && !prioritySet.has(v.priority || "none")) return false;
    if (projectSet && !projectSet.has(v.project || "")) return false;
    if (cycleSet && !cycleSet.has(v.cycle || "")) return false;
    if (labelSet && !(Array.isArray(v.labels) && v.labels.some(l => labelSet.has(l)))) return false;
    if (people.length) {
      const a = assigneesOf(task);
      if (!(peopleUnassigned && !a.length) && !a.some(p => peopleSet?.has(p))) return false;
    }
    if (dueKinds.length && !dueKinds.some(k => k === "none" ? !v.due : k === "overdue" ? (Boolean(v.due) && v.due < today && v.status !== "done" && v.status !== "canceled") : k === "today" ? v.due === today : k === "week" ? (Boolean(v.due) && v.due >= today && v.due <= week) : false)) return false;
    return !query || searchHaystack(task).includes(query);
  };
}
const matches = (task, state, actor, context = {}) => compileTaskFilter(state, actor, context)(task);

function descendantsOf(id, tasks) {
  const found = new Set(), pending = [id];
  while (pending.length) {
    const from = pending.pop();
    for (const task of tasks) if (task.id !== id && !found.has(task.id) && task.values.parentId === from) { found.add(task.id); pending.push(task.id); }
  }
  return found;
}

const createdKeyCache = new WeakMap();
function createdKey(r) {
  const v = r.values, rawAt = v?.createdAt || "", rk = rank(r), hit = v && typeof v === "object" ? createdKeyCache.get(v) : null;
  if (hit && hit.rawAt === rawAt && hit.rk === rk) return hit;
  const at = rawAt ? Date.parse(rawAt) : NaN;
  const entry = Number.isFinite(at) ? { rawAt, rk, known: 0, val: at } : Math.abs(rk) >= 1e11 ? { rawAt, rk, known: 0, val: Math.abs(rk) } : { rawAt, rk, known: 1, val: rk };
  if (v && typeof v === "object") createdKeyCache.set(v, entry);
  return entry;
}
const newerFirst = (a, b) => { const ca = createdKey(a), cb = createdKey(b); return ca.known - cb.known || cb.val - ca.val; };
const collator = () => { try { return new Intl.Collator(language() === "en" ? "en" : "zh-CN", { numeric: true, sensitivity: "base" }); } catch { return { compare: (a, b) => String(a).localeCompare(String(b)) }; } };

function compareTasks(sortBy, updatedAt, direction) {
  const titles = sortBy === "title" ? collator() : null;
  const sign = direction && NATURAL_ORDER[sortBy] && direction !== NATURAL_ORDER[sortBy] ? -1 : 1;
  return (a, b) => {
    let order = 0;
    if (sortBy === "priority") {
      const pa = PRIORITY_RANK[a.values.priority] ?? -1, pb = PRIORITY_RANK[b.values.priority] ?? -1;
      order = Number(pa <= 0) - Number(pb <= 0) || sign * (pb - pa);
    } else if (sortBy === "due") {
      const da = a.values.due || "", db = b.values.due || "";
      order = Number(!da) - Number(!db) || (da === db ? 0 : sign * (da < db ? -1 : 1));
    } else if (sortBy === "updated" && updatedAt) order = sign * (updatedAt(b) - updatedAt(a));
    else if (sortBy === "rank") order = rank(a) - rank(b);
    else if (titles) order = sign * titles.compare(friendly(a.values.title), friendly(b.values.title));
    else if (sortBy === "created") order = sign * newerFirst(a, b);
    return order || newerFirst(a, b) || rank(a) - rank(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  };
}

function between(before, after) {
  const lo = before ? rank(before) : null, hi = after ? rank(after) : null;
  const val = lo === null ? (hi === null ? 1024 : hi - 1024) : hi === null ? lo + 1024 : lo / 2 + hi / 2;
  if (!Number.isFinite(val) || (lo !== null && val <= lo) || (hi !== null && val >= hi)) {
    throw new Error("These ranks have no space between them. Edit a task's Rank to separate them, then retry.");
  }
  return val;
}
const nextRank = tasks => between({ values: { rank: tasks.reduce((m, r) => conflicted(r) ? m : Math.max(m, rank(r)), 0) } }, null);
const firstRank = tasks => between(null, { values: { rank: tasks.reduce((m, r) => conflicted(r) ? m : Math.min(m, rank(r)), 0) } });
const changedFields = (base, draft) => Object.fromEntries(Object.entries(draft).filter(([k, v]) => !same(base[k], v)));

function assertUnchanged(base, current, fields) {
  const changed = fields.filter(f => !same(base[f], current[f]));
  if (changed.length) throw new Error(t("Changed elsewhere: {fields}. Your inputs are kept. Review the latest values and explicitly reload before saving.", { fields: changed.map(fieldLabel).join(", ") }));
}

function renderConflicts(parent, record, snapshot) {
  for (const [field, cands] of Object.entries(record.conflicts || {})) {
    const detail = element(parent, "details", "orbit-board-conflict");
    element(detail, "summary", "", t("{field} · conflicting versions", { field: fieldLabel(field) }));
    let built = false;
    detail.addEventListener("toggle", () => {
      if (!detail.open || built) return;
      built = true;
      for (const c of cands) {
        element(detail, "p", "orbit-board-help", `${c.by || c.actor ? `@${c.by || c.actor}` : t("Unknown")} · ${dateTime(c.at)}`);
        element(detail, "pre", "orbit-board-plain", fieldValue(field, c.value, snapshot, record));
      }
    });
  }
}

function errorText(error) {
  const src = error instanceof Error ? error.message : "The action could not be completed.";
  const msg = t(src, error instanceof Error && error.values && typeof error.values === "object" ? error.values : {});
  return friendly((msg !== src || language() === "en" || /[㐀-鿿]/u.test(msg)) ? msg : t("The action could not be completed. Review the current item and diagnostics before retrying; your input is kept."));
}

const dueFormats = new Map();
function dueLabel(value) {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value || "");
  if (!m) return friendly(value);
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])), loc = language() === "en" ? "en-US" : "zh-CN", yr = d.getFullYear() !== new Date().getFullYear();
  const key = `${loc}|${yr}`;
  try {
    if (!dueFormats.has(key)) dueFormats.set(key, new Intl.DateTimeFormat(loc, { month: "short", day: "numeric", ...(yr ? { year: "numeric" } : {}) }));
    return dueFormats.get(key).format(d);
  } catch { return value; }
}

function subtaskProgress(task, tasks = [], idx) {
  if (Number.isFinite(task.progress?.total) && Number.isFinite(task.progress?.done)) return { done: task.progress.done, total: task.progress.total };
  const found = (idx !== undefined ? idx : taskIndexOf(tasks))?.progressById.get(task.id);
  return found ? { done: found.done, total: found.total } : ZERO_PROGRESS;
}

async function openTaskLocation(plugin, record) {
  if (record.source?.path) {
    const api = plugin.provider();
    return typeof api?.workspace?.openSource === "function" ? api.workspace.openSource(record.id) : plugin.openNote(record.source.path);
  }
  if (record.values.note) return plugin.openNote(record.values.note);
  throw new Error("This task has no source document.");
}

function pickAssignees(plugin, task, run) {
  const api = plugin.provider();
  if (!api || (task.source ? typeof api.pickMembers !== "function" : typeof api.pickMember !== "function")) {
    void run(async () => { await plugin.readyProvider(true); });
    return;
  }
  const save = selected => run(async () => {
    const cur = await plugin.readyProvider(true), live = cur.get("task", task.id);
    if (!live || conflicted(live) || live.lifecycle) throw new Error("This task is no longer available.");
    if (!canEdit(live, cur.getActor())) throw new Error("You do not have permission to edit this item.");
    if (live.source?.path) await assertNoteAccess(plugin.app, cur, live.source.path, { action: "edit", doc: docPolicyOf(live) });
    if (!same(assigneesOf(live), assigneesOf(task))) throw new Error("The task changed since it was displayed. Review it and try again.");
    await cur.mutate("task", live.id, live.source ? { assignees: selected } : { assignee: selected[0] || "" }, { expectedHeads: live.heads });
  });
  task.source ? api.pickMembers(assigneesOf(task), save) : api.pickMember(sel => save(sel ? [sel] : []), true);
}

const retiredComments = new WeakSet();
function commentsApi(app) {
  const api = pluginApi(app, "orbit-comments");
  return api?.version === 1 && typeof api.renderDiscussion === "function" && !retiredComments.has(api) ? api : null;
}
function retireComments(app) { const api = pluginApi(app, "orbit-comments"); if (api) retiredComments.add(api); }

function chip(parent, text, tone = "gray", opts = {}) {
  const { raw = false, className = "" } = typeof opts === "boolean" ? { raw: opts } : opts || {};
  const node = element(parent, "span", `orbit-ui-chip${className ? ` ${className}` : ""}`);
  node.textContent = raw ? String(text ?? "") : t(String(text ?? ""));
  node.dataset.tone = tone;
  return node;
}

function openMenu(plugin, entries, event, anchor, view = null) {
  if (typeof Menu !== "function") return null;
  const menu = new Menu();
  let sep = true;
  for (const e of entries) {
    if (e === "separator") { if (!sep) menu.addSeparator(); sep = true; continue; }
    sep = false;
    menu.addItem(i => {
      i.setTitle(e.label ?? t(e.title));
      if (e.icon) i.setIcon(e.icon);
      if (e.checked !== undefined) i.setChecked?.(Boolean(e.checked));
      if (e.disabled) i.setDisabled?.(true);
      if (e.warning) i.setWarning?.(true);
      i.onClick(() => { if (!e.disabled) void plugin.run(e.title, e.action, null, view); });
    });
  }
  const box = anchor?.getBoundingClientRect?.();
  if (event && event.detail !== 0 && (event.clientX || event.clientY)) menu.showAtMouseEvent(event);
  else if (box) menu.showAtPosition({ x: box.left, y: box.bottom + 4 }, anchor.ownerDocument);
  return menu;
}

const selectionWithin = node => { const s = node?.ownerDocument?.getSelection?.(); return Boolean(s && !s.isCollapsed && node.contains(s.anchorNode)); };
function followPath(api, path) {
  try { const next = typeof api?.moves?.resolve === "function" ? api.moves.resolve(path) : null; return next && safeNotePath(next) ? next : path; }
  catch { return path; }
}
function followTasks(api, tasks) {
  let changed = false;
  const out = tasks.map(r => {
    const note = r?.values?.note;
    if (r?.source || typeof note !== "string" || !note) return r;
    const next = followPath(api, note);
    if (next === note) return r;
    changed = true;
    return { ...r, values: { ...r.values, note: next } };
  });
  return changed ? out : tasks;
}

let listSerial = 0;
function sortableList(plugin, parent, { rows = [], run, onMove, onRemove, removeLabel = "Remove", focusKey = "list", empty = "", className = "" } = {}) {
  const doc = parent.ownerDocument, list = element(parent, "div", `orbit-ui-list${className ? ` ${className}` : ""}`);
  list.setAttribute("role", "list");
  const type = `application/x-orbit-list-${++listSerial}`, ids = rows.map(r => r.id);
  const act = (l, fn, c) => run ? run(l, fn, c) : plugin.run(l, fn, c);
  const moveTo = (id, idx) => {
    const from = ids.indexOf(id), order = ids.filter(x => x !== id);
    order.splice(Math.max(0, Math.min(order.length, idx)), 0, id);
    if (from !== order.indexOf(id)) act("Change order", () => onMove(order, id));
  };
  let dragged = null, line = null, rects = null;
  const forget = () => { rects = null; };
  const clear = () => {
    line?.remove();
    for (const n of list.querySelectorAll(".is-dragging")) n.classList.remove("is-dragging");
    dragged = rects = null;
    doc.removeEventListener("scroll", forget, true);
  };
  rows.forEach((row, index) => {
    const item = element(list, "div", "orbit-ui-list-row"), movable = Boolean(onMove) && rows.length > 1 && row.sortable !== false;
    item.setAttribute("role", "listitem");
    item.dataset.id = row.id;
    if (row.status) item.dataset.status = row.status;
    item.classList.toggle("is-unavailable", Boolean(row.unavailable));
    if (movable) {
      const grip = element(item, "span", "orbit-ui-list-grip");
      setIcon(grip, "grip-vertical");
      grip.setAttribute("aria-hidden", "true");
      grip.title = t("Drag to reorder");
      item.addEventListener("pointerdown", e => { item.draggable = Boolean(e.target.closest?.(".orbit-ui-list-grip")); });
      item.addEventListener("dragstart", e => {
        if (!item.draggable || !e.dataTransfer) { e.preventDefault(); return; }
        dragged = row.id; rects = null;
        e.dataTransfer.setData(type, row.id);
        e.dataTransfer.effectAllowed = "move";
        doc.addEventListener("scroll", forget, { capture: true, passive: true });
        item.classList.add("is-dragging");
      });
      item.addEventListener("dragend", () => { item.draggable = false; clear(); });
    } else if (onMove && rows.length > 1) element(item, "span", "orbit-ui-list-grip is-placeholder").setAttribute("aria-hidden", "true");
    if (row.check) {
      const ck = input(item, "checkbox", row.check.checked);
      ck.className = "orbit-ui-list-check";
      ck.disabled = Boolean(row.check.disabled);
      ck.setAttribute("aria-label", row.check.label || row.hint || "");
      ck.dataset.focusKey = `${focusKey}-${row.id}-check`;
      ck.addEventListener("change", () => act("Toggle task", () => row.check.onChange(ck.checked), ck));
    } else if (row.icon) setIcon(element(item, "span", "orbit-ui-list-icon"), row.icon);
    const title = element(item, row.onOpen ? "button" : "span", "orbit-ui-list-title");
    if (row.onOpen) { title.type = "button"; title.addEventListener("click", () => act(row.openLabel || "Open details", () => row.onOpen(row.id))); }
    title.dataset.focusKey = `${focusKey}-${row.id}-open`;
    if (row.hint) title.title = row.hint;
    const text = element(title, "span", "orbit-ui-list-text");
    if (typeof row.render === "function") row.render(text)?.setAttribute?.("inert", "");
    else text.textContent = String(row.title ?? "");
    if (row.meta) element(title, "span", "orbit-ui-list-meta").textContent = row.meta;
    if (row.chip?.text) chip(item, row.chip.text, row.chip.tone || "gray", { raw: true, className: "orbit-ui-list-chip" });
    if (row.people?.length) {
      const people = element(item, "span", "orbit-ui-list-people");
      for (const l of row.people.slice(0, 3)) plugin.provider?.()?.renderPerson?.(people, l);
      if (row.people.length > 3) element(people, "span", "orbit-ui-list-more", `+${row.people.length - 3}`);
    }
    const actions = element(item, "span", "orbit-ui-list-actions");
    if (movable) {
      const entries = [
        { title: "Move up", icon: "arrow-up", disabled: index === 0, action: () => moveTo(row.id, index - 1) },
        { title: "Move down", icon: "arrow-down", disabled: index === rows.length - 1, action: () => moveTo(row.id, index + 1) },
        ...(onRemove && row.removable !== false ? ["separator", { title: removeLabel, icon: "x", action: () => act(removeLabel, () => onRemove(row.id)) }] : []),
      ];
      const more = kit.iconButton(actions, { icon: "more-horizontal", label: t("More actions"), size: "small", onClick: e => openMenu(plugin, entries, e, more) });
      more.classList.add("orbit-ui-list-more-btn");
      more.setAttribute("aria-haspopup", "menu");
      more.dataset.focusKey = `${focusKey}-${row.id}-more`;
      item.addEventListener("contextmenu", e => { if (!e.target.closest?.("a, input")) { e.preventDefault(); openMenu(plugin, entries, e, more); } });
      item.addEventListener("keydown", e => { if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); moveTo(row.id, index + (e.key === "ArrowUp" ? -1 : 1)); } });
    }
    if ((onRemove || row.removeDisabled) && row.removable !== false) {
      const rem = kit.iconButton(actions, { icon: "x", label: row.removeHint || t("Remove {name}", { name: row.title || "" }), size: "small", onClick: () => act(removeLabel, () => onRemove(row.id), rem) });
      rem.classList.add("orbit-ui-list-remove");
      rem.dataset.focusKey = `${focusKey}-${row.id}-remove`;
      if (row.removeDisabled || !onRemove) { rem.disabled = true; rem.setAttribute("aria-disabled", "true"); if (row.removeHint) rem.title = row.removeHint; }
    }
  });
  if (!rows.length && empty) element(list, "p", "orbit-ui-list-empty", empty);
  if (!onMove || rows.length < 2) return list;
  const slot = e => {
    if (!rects) rects = [...list.children].filter(n => n.classList?.contains("orbit-ui-list-row") && n.dataset.id !== dragged).map(n => {
      const b = n.getBoundingClientRect();
      return { mid: b.top + b.height / 2, top: n.offsetTop, bottom: n.offsetTop + n.offsetHeight };
    });
    const idx = rects.findIndex(r => e.clientY < r.mid);
    return { measured: rects, index: idx < 0 ? rects.length : idx };
  };
  list.addEventListener("dragover", e => {
    if (!dragged || !e.dataTransfer?.types?.includes?.(type)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const { measured, index } = slot(e), below = measured[index], above = measured[index - 1];
    if (!line) { line = doc.createElement("div"); line.className = "orbit-ui-drop-line"; line.style.top = "0px"; }
    if (line.parentNode !== list) list.appendChild(line);
    line.style.transform = `translateY(${Math.max(0, below ? below.top - 1 : above ? above.bottom - 1 : 0)}px)`;
  });
  list.addEventListener("dragleave", e => { if (!list.contains(e.relatedTarget)) line?.remove(); });
  list.addEventListener("drop", e => {
    if (!dragged || !e.dataTransfer?.types?.includes?.(type)) return;
    e.preventDefault();
    const id = dragged, { index } = slot(e);
    clear();
    moveTo(id, index);
  });
  return list;
}

function draftTasks(tasks, draft, adopted = []) {
  if (!draft) return tasks;
  const ids = new Set(adopted), found = tasks.some(r => r.id === draft.id);
  const merged = tasks.map(r => r.id === draft.id ? { ...r, values: { ...r.values, ...draft.values } } : ids.has(r.id) ? { ...r, values: { ...r.values, parentId: draft.id } } : r);
  return found ? merged : [...merged, { id: draft.id, conflicts: {}, values: { parentId: "", blockedBy: [], related: [], ...draft.values } }];
}

function sideState(snapshot, plugin, task) {
  if (!task) return { writable: false, reason: t("Unavailable task") };
  if (conflicted(task)) return { writable: false, reason: t("Task has unresolved conflicts: {title}", { title: plainTitleOf(task) }) };
  if (isQuarantinedTask(snapshot, task)) return { writable: false, reason: t("Stored in a quarantined note: {title}", { title: plainTitleOf(task) }) };
  if (snapshot && !snapshot.canWrite) return { writable: false, reason: t(snapshot.reason || "Read-only") };
  if (!canEdit(task, snapshot?.actor)) return { writable: false, reason: t("You may not edit “{title}”.", { title: plainTitleOf(task) }) };
  const api = plugin?.provider?.() || null;
  const ref = task.source?.path && api ? noteAccessRefusal(plugin.app, api, task.source.path, { action: "edit", actor: snapshot?.actor, doc: docPolicyOf(task) }) : null;
  return ref ? { writable: false, reason: ref.text } : { writable: true, reason: "" };
}

function relatedLinkState(snapshot, plugin, record, otherId) {
  const other = taskIndexOf(snapshot?.tasks)?.byId.get(otherId) || null;
  const fromHas = Boolean((record?.values?.related || []).includes(otherId)), toHas = Boolean((other?.values?.related || []).includes(record?.id));
  const fromSt = sideState(snapshot, plugin, record), toSt = sideState(snapshot, plugin, other);
  if ((fromHas && fromSt.writable) || (toHas && toSt.writable)) return { canRemove: true, reason: "", other, fromHas, toHas };
  const reason = (!other || (!fromHas && !toHas)) ? t("Stored on an unavailable task and cannot be removed here.")
    : isQuarantinedTask(snapshot, other) ? t("Stored in quarantined note “{title}” and cannot be removed until repaired.", { title: plainTitleOf(other) })
    : !toSt.writable ? t("Stored on “{title}” and cannot be removed: {reason}", { title: plainTitleOf(other), reason: toSt.reason }) : fromSt.reason;
  return { canRemove: false, reason, other, fromHas, toHas };
}

function relationRefuser(snapshot, tasks = snapshot.tasks) {
  const prepared = graph.prepare(tasks);
  const mapOf = list => { const m = new Map(); for (const r of list) if (r?.id && !m.has(r.id)) m.set(r.id, r); return m; };
  const byId = mapOf(tasks), storedById = tasks === snapshot.tasks ? byId : mapOf(snapshot.tasks);
  const editable = r => { const s = storedById.get(r.id); return !s || (!conflicted(s) && !isQuarantinedTask(snapshot, s) && canEdit(s, snapshot.actor)); };
  return (kind, from, to) => {
    const reason = from === to ? graph.REASONS.self : prepared.refusal(kind, from, to);
    if (reason) return t(reason);
    const src = byId.get(from), tgt = byId.get(to);
    if (kind === "related") {
      if (graph.relatedOf(src).includes(to) || graph.relatedOf(tgt).includes(from)) return "";
      return [src, tgt].some(r => (!storedById.get(r.id) || holdsRelated(storedById.get(r.id))) && editable(r)) ? "" : t("Neither task can hold this relation for you: you may not edit them, or they are inline to-dos or older tasks.");
    }
    if (!editable(tgt)) return t("You may not edit “{title}”.", { title: plainTitleOf(tgt) });
    if (kind === "parent" && (src.values.permission === "owner" || src.values.permission === "participants") && !editable(src)) return t("You may not add subtasks to “{title}”.", { title: plainTitleOf(src) });
    return "";
  };
}

async function editRelation(plugin, id, field, change, shown) {
  for (let i = 0; ; i++) {
    const api = await plugin.readyProvider(true), task = api.get("task", id);
    if (!task || conflicted(task)) throw new Error(t("The task is missing or has unresolved conflicts. Refresh and resolve it before moving."));
    if (isQuarantinedTask(plugin.snapshot(), task)) throw new Error(t("Stored in a quarantined note: {title}", { title: plainTitleOf(task) }));
    if (!canEdit(task, api.getActor())) throw new Error(t("You may not edit “{title}”.", { title: plainTitleOf(task) }));
    if (task.source?.path) await assertNoteAccess(plugin.app, api, task.source.path, { action: "edit", doc: docPolicyOf(task) });
    const cur = field === "parentId" ? task.values.parentId || "" : [...(task.values[field] || [])];
    if (shown !== undefined && !same(cur, shown)) throw new Error(t("“{title}” changed since it was displayed. Review it and try again.", { title: plainTitleOf(task) }));
    const next = change(cur);
    if (same(next, cur)) return false;
    try { await api.mutate("task", id, { [field]: next }, { expectedHeads: task.heads }); return true; }
    catch (err) { if (i >= 2 || !/changed/i.test(String(err?.message || ""))) throw err; }
  }
}

async function addRelation(plugin, kind, from, to) {
  const snap = plugin.snapshot(), refused = relationRefuser(snap)(kind, from, to);
  if (refused) throw new Error(refused);
  const byId = taskIndexOf(snap.tasks)?.byId, find = id => byId?.get(id);
  if (kind === "parent") return editRelation(plugin, to, "parentId", () => from, find(to)?.values.parentId || "");
  if (kind === "blocks") return editRelation(plugin, to, "blockedBy", l => l.includes(from) ? l : [...l, from]);
  const [store, other] = [[from, to], [to, from]].find(([id]) => holdsRelated(find(id)) && sideState(snap, plugin, find(id)).writable) || [];
  if (!store) throw new Error(t("Neither task can hold this relation for you: you may not edit them, or they are inline to-dos or older tasks."));
  return editRelation(plugin, store, "related", l => l.includes(other) ? l : [...l, other]);
}

async function removeRelation(plugin, kind, from, to) {
  if (kind === "parent") return editRelation(plugin, to, "parentId", v => v === from ? "" : v);
  if (kind === "blocks") return editRelation(plugin, to, "blockedBy", l => l.filter(id => id !== from));
  const snap = plugin.snapshot(), byId = taskIndexOf(snap.tasks)?.byId, find = id => byId?.get(id);
  const storing = [[from, to], [to, from]].filter(([id, peer]) => (find(id)?.values?.related || []).includes(peer));
  if (!storing.length) {
    const ref = [find(to), find(from)].filter(Boolean).map(r => sideState(snap, plugin, r)).find(s => !s.writable);
    if (ref) throw new Error(ref.reason);
    return false;
  }
  const editable = [], refused = [];
  for (const [id, peer] of storing) {
    const s = sideState(snap, plugin, find(id));
    if (s.writable) editable.push([id, peer]); else refused.push(s.reason);
  }
  if (!editable.length) throw new Error(refused[0] || t("You do not have permission to edit this item."));
  let changed = false;
  for (const [id, peer] of editable) if (await editRelation(plugin, id, "related", l => l.filter(x => x !== peer))) changed = true;
  return changed;
}

function relatedTasks(snapshot, record, idx) {
  const own = graph.relatedOf(record);
  if (Array.isArray(record?.relatedIds)) return own;
  const stored = (idx !== undefined ? idx : taskIndexOf(snapshot?.tasks))?.reverseRelatedById.get(record.id) || [];
  return !stored.length ? own : [...new Set(own.length ? [...own, ...stored] : stored)];
}

module.exports = {
  VIEW_TYPE, DRAG_TYPE, OTHER_ASSIGNEES, TASK_FIELDS, MENTION_KINDS, PERMISSION_LABELS, DEFAULT_TASK,
  MEMBER_ROOT, COMMENTS_MISSING, pluginApi, element, input, options, select, property, titleCase, conflicted, same, copy,
  display, short, dateTime, taskTitle, friendly, stripMd, plainTitleOf, plainLine, fileName, inlineMark, richText, sourceMarkdown, renderMarkdown, escapeHtmlOutsideCode,
  sanitizeBoardMarkdown, fieldLabel, fieldValue, canWriteTask, hierarchy, emptyFilters, relations, memberIndex, memberEntries,
  memberLabelMap, assigneesOf, hasOnlyUnregisteredAssignees, matches, compileTaskFilter, taskIndexOf, descendantsOf,
  documentLinks, noteName, rank, compareTasks, collator, between, nextRank, firstRank, changedFields, assertUnchanged,
  renderConflicts, errorText, localDay, isOverdue, dueLabel, subtaskProgress, taskLocation, openTaskLocation, pickAssignees,
  commentsApi, retireComments, commentsPlaceholder, chip, openMenu, selectionWithin, followPath, followTasks, adminState,
  kitLoading, kitControls, sortableList, docPolicyOf, noteAccessRefusal, assertNoteAccess, memberTaskNotePath,
  taskCreateTargetPath, isQuarantinedTask, relatedLinkState, relatedTasks, holdsRelated, draftTasks, relationRefuser,
  addRelation, removeRelation,
};
