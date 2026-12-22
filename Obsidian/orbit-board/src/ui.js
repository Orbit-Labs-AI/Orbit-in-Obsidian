"use strict";

const { MarkdownRenderer, Menu } = require("obsidian");
const { normalize, blocks, displayLines } = require("../../orbit-collab-core/excerpt");
const { canEdit } = require("../../orbit-collab-core/permissions");
const { t, language } = require("../../orbit-core/runtime/i18n");
const relevance = require("../../orbit-collab-core/relevance");
const { sanitizeRenderedDom, escapeHtmlOutsideCode: coreEscapeHtml } = require("../../orbit-core/markdown/safe-markdown");
const { PRIORITIES } = require("../../orbit-core/collab/core-constants");
const { safeNotePath } = require("../../orbit-core/storage/vault-paths");

const VIEW_TYPE = "orbit-board";
const DRAG_TYPE = "application/x-orbit-board-task";
const OTHER_ASSIGNEES = "@unregistered";
const MEMBER_ROOT = "团队/成员与分工";
const COMMENTS_MISSING = "Enable Orbit Comments to read and write comments.";
const TASK_FIELDS = ["title", "description", "status", "assignee", "priority", "labels", "project", "cycle", "due", "note", "decisionId", "blockedBy", "rank", "archived", "parentId", "permission"];
const { MENTION_KINDS, assigneesOf } = relevance;
const PERMISSION_LABELS = { team: "Team", participants: "Participants", owner: "Owner only" };
const STATUS_LABELS = { backlog: "Backlog", todo: "Todo", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled", archived: "Archived" };
const DEFAULT_TASK = {
  title: "", description: "", status: "todo", assignee: "", priority: "none", labels: [],
  project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1024, archived: false, parentId: "", permission: "team",
};
const FIELD_LABELS = {
  parentId: "Parent task", decisionId: "Linked decision", taskId: "Linked task", blockedBy: "Blocked by", permission: "Permissions",
  assignee: "Assigned to", assignees: "Assigned to", due: "Due date", links: "Related documents", related: "Related tasks",
};
const PRIORITY_RANK = Object.freeze(Object.fromEntries(PRIORITIES.map((id, i) => [id, i])));
const NATURAL_ORDER = { priority: "desc", due: "asc", updated: "desc", title: "asc", created: "desc" };
const ZERO_PROGRESS = Object.freeze({ done: 0, total: 0 });
const FRIENDLY_ID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b[0-9a-f]{40,64}\b/gi;
const LOCAL_ASSET = /^app:\/\/obsidian\.md\//i;
const SAFE_LINKS = new Set(["http:", "https:", "mailto:"]);
const UNSAFE_MEDIA = ["VIDEO", "AUDIO", "SOURCE", "TRACK", "IMAGE", "FEIMAGE"];

const pluginApi = (app, id) => { try { return app?.plugins?.plugins?.[id]?.api || null; } catch { return null; } };
const kitLoading = () => require("../../orbit-core/ui/loading");
const kitControls = () => require("../../orbit-core/ui/controls");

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
      opt.value = id; opt.disabled = Boolean(disabled);
    }
    sel.dataset.options = sig;
  }
  sel.value = value;
}

const select = (parent, entries, value) => { const n = element(parent, "select"); options(n, entries, value); return n; };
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
const stripMd = s => friendly(String(s ?? "").replace(/<!--[\s\S]*?-->/g, "").replace(/\s+\^[\w-]+\s*$/, "")
  .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, a, b) => b || a).replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|==|`/g, ""));
const plainTitleOf = r => stripMd(taskTitle(r)).trim();
const plainLine = s => stripMd(s).replace(/^#+\s*|^\s*(?:[-*+>]|\d+[.)])\s+/gm, "").split("\n").map(l => l.trim()).filter(Boolean).join(" ");
const inlineMark = (parent, opts) => kitControls().inlineMark(parent, opts);
const richText = (r, full = false) => String((full ? r.source?.text || r.values.description || r.values.title : r.values.title) || "").replace(/<!--\s*orbit-[\s\S]*?-->/g, "").replace(/\s+\^orbit-[\w-]+(?=\s|$)/g, "");
const fieldLabel = f => t(FIELD_LABELS[f] || titleCase(f));
const emptyFilters = () => ({ assignee: "", status: "", priority: "", label: "", project: "", cycle: "", query: "" });
const documentLinks = r => r?.source?.personal ? [...(r.values.links || [])] : (r?.values?.note && r.values.note !== r.source?.path ? [r.values.note] : []);
const taskFields = r => ({ ...r.values, assignees: assigneesOf(r), links: documentLinks(r), related: r.values.related || [] });
const rank = r => Number.isFinite(r.values.rank) ? r.values.rank : 0;
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const isOverdue = v => Boolean(v?.due) && v.due < localDay() && v.status !== "done" && v.status !== "canceled";
const taskLocation = r => r?.source?.path ? "source" : r?.values?.note ? "note" : "";
const holdsRelated = r => Boolean(r?.source && (r.source.managed || r.source.documentTask));
const isQuarantinedTask = (snap, tsk) => Boolean(tsk?.source?.path && (snap?.quarantined || []).includes(tsk.source.path));
const commentsPlaceholder = p => element(p, "p", "orbit-board-comments-missing", COMMENTS_MISSING);
const adminState = app => ({ admin: pluginApi(app, "orbit-identity")?.isAdmin?.() === true });
const escapeHtmlOutsideCode = s => coreEscapeHtml(String(s ?? "").replace(/\0/g, "\uFFFD"));
const selectionWithin = n => { const s = n?.ownerDocument?.getSelection?.(); return Boolean(s && !s.isCollapsed && n.contains(s.anchorNode)); };
const changedFields = (base, draft) => Object.fromEntries(Object.entries(draft).filter(([k, v]) => !same(base[k], v)));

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

const urlParts = v => { const c = String(v ?? "").replace(/[\u0000-\u0020\u007f]+/g, ""), m = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(c); return { c, s: m ? `${m[1].toLowerCase()}:` : "", rel: c.startsWith("//") }; };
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
      if (n === "background" || (["href", "xlink:href", "action", "formaction", "data-href"].includes(n) && !safeLink(val))
        || (["src", "poster", "data"].includes(n) && !safeMedia(val)) || (n === "srcset" && badSrcset(val))) node.removeAttribute(a.name);
    }
    if (tag === "A" && /^https?:/i.test(node.getAttribute?.("href") || "")) node.setAttribute?.("rel", "noopener noreferrer");
  }
  return root;
}

function renderMarkdown(app, parent, text, sourcePath, owner) {
  const target = element(parent, "div", "orbit-board-rich markdown-rendered");
  const draw = async () => {
    await MarkdownRenderer.render(app, escapeHtmlOutsideCode(text || ""), target, sourcePath || "", owner);
    sanitizeBoardMarkdown(target);
    for (const m of target.querySelectorAll?.(".orbit-mention") || []) {
      if (m.nextSibling?.nodeType === 3) m.nextSibling.textContent = m.nextSibling.textContent.replace(/^\s+(?=[：，。；、！？）】」』])/u, "");
      if (m.previousSibling?.nodeType === 3) m.previousSibling.textContent = m.previousSibling.textContent.replace(/(?<=[（【「『])\s+$/u, "");
    }
  };
  draw().catch(error => {
    target.textContent = t("Preview unavailable. Open the source to read this content.");
    app?.plugins?.plugins?.["orbit-board"]?.reportOnce?.("board.markdown-failed", error);
  });
  return target;
}

const entryCache = new WeakMap();
function entryLabels(records, fallback) {
  const byKind = entryCache.get(records) || entryCache.set(records, new Map()).get(records), key = `${fallback}:${language()}`;
  if (byKind.has(key)) return byKind.get(key);
  const counts = new Map(), used = new Set();
  const map = new Map([...records].sort((a, b) => a.id.localeCompare(b.id)).map(r => {
    const title = friendly(r.values.title) || t(fallback), p = friendly(r.source?.path || r.values.note || "");
    const src = r.source?.managed ? r.values.project : (p && `${p}:${(r.source?.line || 0) + 1}`), base = src ? `${title} — ${src}` : title;
    let c = (counts.get(base) || 0) + 1, uniq = c > 1 ? `${base} (${c})` : base;
    while (used.has(uniq)) uniq = `${base} (${++c})`;
    counts.set(base, c); used.add(uniq);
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
  return typeof value === "boolean" ? t(value ? "Yes" : "No") : friendly(t(display(value)));
}

const docPolicyOf = r => r?.values ? { permission: r.values.permission, owner: r.values.owner, editors: r.values.editors, assignees: r.assignees || (r.values.assignee ? [r.values.assignee] : []) } : null;

function noteAccessCheck(app, api, path, { action = "edit", actor, to, doc } = {}) {
  if (typeof api?.access?.can !== "function" || !path) return null;
  const resolved = actor !== undefined ? actor : api.getActor?.();
  let v = null;
  try { v = api.access.can(action, path, { ...(resolved !== undefined ? { actor: resolved } : {}), ...(to ? { to } : {}), ...(doc ? { doc } : {}) }); }
  catch { return { text: t("Access rules are still loading. Wait a moment and try again."), verdict: { ok: false, reason: "loading", enforced: true }, owners: [] }; }
  if (!v || v.ok || (v.enforced === false && !["loading", "protected", "manage", "unknown"].includes(v.reason))) return null;
  let text = "";
  if (typeof api.access.refusalText === "function") try { text = api.access.refusalText(v, action, path); } catch {}
  if (!text) {
    const preset = {
      loading: "Access rules are still loading. Wait a moment and try again.",
      unknown: "Configure a GitHub noreply Git email, then refresh Orbit Identity before writing.",
      document: "You do not have permission to edit this item.",
    }[v.reason];
    const owners = (v.owners || []).map(l => `@${l}`).join(language() === "en" ? ", " : "、");
    text = preset ? t(preset) : owners ? t("{owners} in charge · you cannot edit this note", { owners }) : t("You cannot edit this note");
  }
  return { text, verdict: v, owners: v.owners || [] };
}

function noteAccessRefusal(app, api, path, opts) {
  const ref = noteAccessCheck(app, api, path, opts);
  return ref?.verdict?.pendingBoardPage ? null : ref;
}

async function assertNoteAccess(app, api, path, opts = {}) {
  let ref = noteAccessCheck(app, api, path, opts);
  if (ref?.verdict?.reason === "loading" && typeof api.access.ready === "function") {
    try { await api.access.ready(); } catch {}
    ref = noteAccessCheck(app, api, path, opts);
  }
  if (ref?.verdict?.pendingBoardPage) {
    await api.workspace?.recheck?.([path]);
    ref = noteAccessCheck(app, api, path, opts);
  }
  if (ref) throw new Error(ref.text);
  return null;
}

function memberTaskNotePath(app, snapshot, login) {
  const norm = String(login || "").trim().toLowerCase();
  if (!norm) return "";
  const known = snapshot?.tasks?.find(r => r.source?.personal && String(r.source.path || "").toLowerCase().endsWith(` (@${norm})/任务与待办.md`));
  if (known) return friendly(known.source.path);
  const label = memberLabelMap(snapshot).get(login) || login, root = app?.plugins?.plugins?.["orbit-identity"]?.settings?.memberRoot;
  return `${typeof root === "string" && root ? root : MEMBER_ROOT}/${label} (@${login})/任务与待办.md`;
}

function taskCreateTargetPath(app, api, snapshot, values = {}, { candidate = null } = {}) {
  const actor = snapshot?.actor || api?.getActor?.() || "", assignees = Array.isArray(values?.assignees) ? values.assignees : (values?.assignee ? [values.assignee] : []);
  if (candidate) return memberTaskNotePath(app, snapshot, assignees.includes(actor) ? actor : assignees[0] || actor);
  const parent = !assignees.length && values?.parentId ? taskIndexOf(snapshot?.tasks)?.byId.get(values.parentId) : null;
  return parent?.source?.personal && parent.source.path ? parent.source.path : memberTaskNotePath(app, snapshot, assignees[0] || actor);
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
      const [r, d] = stack.pop();
      if (seen.has(r.id)) continue;
      seen.add(r.id); out.push({ record: r, depth: d });
      stack.push(...(children.get(r.id) || []).map(c => [c, d + 1]).reverse());
    }
  };
  walk(children.get("") || []);
  for (const r of records) if (!seen.has(r.id)) walk([r]);
  return out;
}

const mix = (h, s) => typeof s === "string" && s.length
  ? Math.imul(Math.imul(Math.imul(Math.imul(h ^ s.length, 16777619) ^ s.charCodeAt(0), 16777619) ^ s.charCodeAt(s.length - 1), 16777619) ^ s.charCodeAt(s.length >> 1), 16777619) >>> 0
  : Math.imul(h ^ 23, 16777619) >>> 0;

const memberCache = new WeakMap(), memberArrCache = new WeakMap();
function memberData(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return { entries: [], index: new Map(), rawLabels: new Map() };
  const hit = memberCache.get(snapshot);
  if (hit) return hit;
  const list = snapshot.members, actor = snapshot.actor || "";
  let stamp = 2166136261;
  if (Array.isArray(list)) {
    for (const m of list) stamp = Math.imul(mix(mix(stamp, m?.id), m?.values?.label) ^ (conflicted(m) ? 7 : 0), 16777619) >>> 0;
    const arrHit = memberArrCache.get(list)?.get(actor);
    if (arrHit && arrHit.len === list.length && arrHit.stamp === stamp) { memberCache.set(snapshot, arrHit.data); return arrHit.data; }
  }
  const rawLabels = new Map();
  for (const m of list || []) if (!conflicted(m)) rawLabels.set(m.id, m.values?.label || m.id);
  if (actor && !rawLabels.has(actor)) rawLabels.set(actor, actor);
  const entries = [...rawLabels].sort(([a], [b]) => a.localeCompare(b)).map(([id, l]) => [id, l === id ? `@${id}` : `${l} · @${id}`]);
  const data = { entries, index: new Map(entries), rawLabels };
  if (Array.isArray(list)) (memberArrCache.get(list) || memberArrCache.set(list, new Map()).get(list)).set(actor, { len: list.length, stamp, data });
  memberCache.set(snapshot, data);
  return data;
}
const memberEntries = s => memberData(s).entries;
const memberIndex = s => memberData(s).index;
const memberLabelMap = s => memberData(s).rawLabels;
const hasOnlyUnregisteredAssignees = (task, members) => { const a = assigneesOf(task); return a.length > 0 && !a.some(id => members.has(id)); };

const taskIndexCache = new WeakMap(), relationCache = new WeakMap(), haystackCache = new WeakMap(), createdKeyCache = new WeakMap();
function taskIndexOf(tasks) {
  if (!Array.isArray(tasks)) return null;
  let stamp = 2166136261;
  for (const rec of tasks) {
    const v = rec?.values || {};
    for (const s of [rec?.id, rec?.heads?.[0], rec?.nativeKind, v.status, v.priority, v.parentId, v.due, v.project, v.title, v.sourceId]) stamp = mix(stamp, s);
    stamp = Math.imul(stamp ^ ((v.archived ? 1 : 0) | (conflicted(rec) ? 2 : 0) | ((rec?.assignees?.length || (v.assignee ? 1 : 0)) << 2)
      | ((v.blockedBy?.length || 0) << 6) | ((v.related?.length || 0) << 10) | ((v.mentions?.length || 0) << 14) | ((v.labels?.length || 0) << 18)), 16777619) >>> 0;
  }
  const hit = taskIndexCache.get(tasks);
  if (hit && hit.len === tasks.length && hit.stamp === stamp) return hit;
  const byId = new Map(), progressById = new Map(), reverseRelatedById = new Map(), assigned = new Map();
  for (const r of tasks) {
    if (!r?.id) continue;
    byId.set(r.id, r);
    const v = r.values;
    if (!v) continue;
    if (v.parentId && v.parentId !== r.id && !MENTION_KINDS.includes(r.nativeKind) && v.status !== "canceled" && !v.archived) {
      const p = progressById.get(v.parentId) || progressById.set(v.parentId, { done: 0, total: 0 }).get(v.parentId);
      p.total++; if (v.status === "done") p.done++;
    }
    for (const tgt of Array.isArray(v.related) ? v.related : []) {
      if (tgt && tgt !== r.id) (reverseRelatedById.get(tgt) || reverseRelatedById.set(tgt, []).get(tgt)).push(r.id);
    }
  }
  const relationCtx = { converted: relevance.convertedMentions(tasks), assigned: l => assigned.get(l) || assigned.set(l, relevance.assignedDocuments(tasks, l)).get(l) };
  const entry = { len: tasks.length, stamp, byId, progressById, reverseRelatedById, relationCtx, visibleCache: new Map() };
  taskIndexCache.set(tasks, entry);
  return entry;
}

const relations = snapshot => relationCache.get(snapshot) || relationCache.set(
  snapshot,
  taskIndexOf(snapshot.tasks || [])?.relationCtx || {
    converted: relevance.convertedMentions(snapshot.tasks || []),
    assigned: l => relevance.assignedDocuments(snapshot.tasks || [], l),
  },
).get(snapshot);
const filterList = v => Array.isArray(v) ? v : v ? String(v).split("\n").filter(Boolean) : [];

function searchHaystack(task) {
  const v = task.values;
  const path = task.source?.path || "";
  const labels = Array.isArray(v.labels) ? v.labels.join("\u0001") : "";
  const hit = v && typeof v === "object" ? haystackCache.get(v) : null;
  if (hit && hit.id === task.id && hit.path === path && hit.title === v.title && hit.desc === v.description
    && hit.assignee === v.assignee && hit.project === v.project && hit.cycle === v.cycle && hit.note === v.note && hit.labels === labels) return hit.text;
  const text = [task.id, v.title, v.description, v.assignee, v.project, v.cycle, path, v.note, ...(v.labels || [])].filter(Boolean).join("\n").toLocaleLowerCase();
  if (v && typeof v === "object") {
    haystackCache.set(v, { id: task.id, path, title: v.title, desc: v.description, assignee: v.assignee, project: v.project, cycle: v.cycle, note: v.note, labels, text });
  }
  return text;
}

function compileTaskFilter(state, actor, context = {}) {
  const f = state.filters, toSet = l => l.length ? new Set(l) : null;
  const statusSet = toSet(filterList(f.status)), showArchived = Boolean(statusSet?.has("archived"));
  const prioritySet = toSet(filterList(f.priority)), projectSet = toSet(filterList(f.project)), cycleSet = toSet(filterList(f.cycle)), labelSet = toSet(filterList(f.label));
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
        const ok = MENTION_KINDS.includes(task.nativeKind)
          ? relevance.mentionRelated(task, login, { converted: context.converted, assignedDocuments: context.assigned(login), broadcast: context.broadcast === true })
          : member === "@me" ? relevance.taskRelated(v.archived ? { ...task, values: { ...v, archived: false } } : task, login) : assigneesOf(task).includes(login);
        if (!ok) return false;
      }
    }
    if ((prioritySet && !prioritySet.has(v.priority || "none")) || (projectSet && !projectSet.has(v.project || "")) || (cycleSet && !cycleSet.has(v.cycle || ""))) return false;
    if (labelSet && !(Array.isArray(v.labels) && v.labels.some(l => labelSet.has(l)))) return false;
    if (people.length) { const a = assigneesOf(task); if (!(peopleUnassigned && !a.length) && !a.some(p => peopleSet?.has(p))) return false; }
    if (dueKinds.length && !dueKinds.some(k => (
      k === "none" ? !v.due
        : k === "overdue" ? (Boolean(v.due) && v.due < today && v.status !== "done" && v.status !== "canceled")
        : k === "today" ? v.due === today
        : k === "week" ? (Boolean(v.due) && v.due >= today && v.due <= week)
        : false
    ))) return false;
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
    if (sortBy === "priority") { const pa = PRIORITY_RANK[a.values.priority] ?? -1, pb = PRIORITY_RANK[b.values.priority] ?? -1; order = Number(pa <= 0) - Number(pb <= 0) || sign * (pb - pa); }
    else if (sortBy === "due") { const da = a.values.due || "", db = b.values.due || ""; order = Number(!da) - Number(!db) || (da === db ? 0 : sign * (da < db ? -1 : 1)); }
    else if (sortBy === "updated" && updatedAt) order = sign * (updatedAt(b) - updatedAt(a));
    else if (sortBy === "rank") order = rank(a) - rank(b);
    else if (titles) order = sign * titles.compare(friendly(a.values.title), friendly(b.values.title));
    else if (sortBy === "created") order = sign * newerFirst(a, b);
    return order || newerFirst(a, b) || rank(a) - rank(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  };
}

function between(before, after) {
  const lo = before ? rank(before) : null, hi = after ? rank(after) : null;
  const val = lo === null ? (hi === null ? 1024 : hi - 1024) : hi === null ? lo + 1024 : lo / 2 + hi / 2;
  if (!Number.isFinite(val) || (lo !== null && val <= lo) || (hi !== null && val >= hi)) throw new Error("There is no space between these positions. Refresh the list and try again.");
  return val;
}
const nextRank = tasks => between({ values: { rank: tasks.reduce((m, r) => conflicted(r) ? m : Math.max(m, rank(r)), 0) } }, null);
function firstRank(tasks, id = "") {
  const lowest = tasks.reduce((m, r) => conflicted(r) ? m : Math.min(m, rank(r)), 0);
  const offset = (parseInt(id.slice(0, 6), 16) || 0) / 0x40000;
  return between(null, { values: { rank: lowest } }) - offset;
}

function assertUnchanged(base, current, fields) {
  const changed = fields.filter(f => !same(base[f], current[f]));
  if (changed.length) throw new Error(t("Changed elsewhere: {fields}. Your inputs are kept. Review the latest values and explicitly reload before saving.", { fields: [...new Set(changed.map(fieldLabel))].join(", ") }));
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

function canShowStatus(view) {
  const el = view?.contentEl;
  return Boolean(view?.statusLine?.isConnected && el?.isConnected
    && require("../../orbit-core/runtime/visibility").leafVisible(view)
    && (typeof el.isShown === "function" ? el.isShown() : el.offsetParent !== null));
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
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])), loc = language() === "en" ? "en-US" : "zh-CN", yr = d.getFullYear() !== new Date().getFullYear(), key = `${loc}|${yr}`;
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

const retiredComments = new WeakSet();
const commentsApi = app => { const api = pluginApi(app, "orbit-comments"); return api?.version === 1 && typeof api.renderDiscussion === "function" && !retiredComments.has(api) ? api : null; };
const retireComments = app => { const api = pluginApi(app, "orbit-comments"); if (api) retiredComments.add(api); };

function chip(parent, text, tone = "gray", opts = {}) {
  const { raw = false, className = "" } = typeof opts === "boolean" ? { raw: opts } : opts || {};
  const node = kitControls().chip(parent, { text: raw ? String(text ?? "") : t(String(text ?? "")), tone });
  if (className) node.classList.add(...className.split(/\s+/).filter(Boolean));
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

module.exports = {
  VIEW_TYPE, DRAG_TYPE, OTHER_ASSIGNEES, TASK_FIELDS, MENTION_KINDS, PERMISSION_LABELS, DEFAULT_TASK,
  MEMBER_ROOT, COMMENTS_MISSING, pluginApi, element, input, options, select, property, titleCase, conflicted, same, copy,
  display, short, dateTime, taskTitle, friendly, stripMd, plainTitleOf, plainLine, fileName, inlineMark, richText, sourceMarkdown, renderMarkdown, escapeHtmlOutsideCode,
  sanitizeBoardMarkdown, fieldLabel, fieldValue, canWriteTask, hierarchy, emptyFilters, relations, memberIndex, memberEntries,
  memberLabelMap, assigneesOf, hasOnlyUnregisteredAssignees, matches, compileTaskFilter, taskIndexOf, descendantsOf,
  documentLinks, taskFields, noteName, rank, compareTasks, collator, between, nextRank, firstRank, changedFields, assertUnchanged,
  renderConflicts, canShowStatus, errorText, localDay, isOverdue, dueLabel, subtaskProgress, taskLocation, openTaskLocation,
  commentsApi, retireComments, commentsPlaceholder, chip, openMenu, selectionWithin, followPath, followTasks, adminState,
  kitLoading, kitControls, docPolicyOf, noteAccessRefusal, assertNoteAccess, memberTaskNotePath,
  taskCreateTargetPath, isQuarantinedTask, holdsRelated,
};
