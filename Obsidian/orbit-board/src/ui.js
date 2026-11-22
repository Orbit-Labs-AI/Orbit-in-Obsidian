"use strict";

const { MarkdownRenderer, Menu, setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { normalize, blocks, displayLines } = require("../../orbit-collab-core/excerpt");
const { canEdit } = require("../../orbit-collab-core/permissions");
const { t, language } = require("../../orbit-core/runtime/i18n");
const relevance = require("../../orbit-collab-core/relevance");
const { sanitizeRenderedDom } = require("../../orbit-core/markdown/safe-markdown");
const { PRIORITIES } = require("../../orbit-core/collab/core-constants");
const { safeNotePath } = require("../../orbit-core/storage/vault-paths");

const VIEW_TYPE = "orbit-board";
const DRAG_TYPE = "application/x-orbit-board-task";
const OTHER_ASSIGNEES = "@unregistered";
const TASK_FIELDS = [
  "title", "description", "status", "assignee", "priority", "labels", "project",
  "cycle", "due", "note", "decisionId", "blockedBy", "rank", "archived", "parentId", "permission",
];
const { MENTION_KINDS, assigneesOf } = relevance;
const PERMISSION_LABELS = { team: "Team", participants: "Participants", owner: "Owner only" };
const FILTER_FIELDS = ["assignee", "status", "priority", "label", "project", "cycle", "query"];
const STATUS_LABELS = {
  backlog: "Backlog", todo: "Todo", "in-progress": "In progress", "in-review": "In review",
  done: "Done", canceled: "Canceled", archived: "Archived",
};
const DEFAULT_TASK = {
  title: "", description: "", status: "todo", assignee: "", priority: "none",
  labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [],
  rank: 1024, archived: false, parentId: "", permission: "team",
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

function options(select, entries, value, preserveFocus = false) {
  const choices = entries.map((entry) => typeof entry === "string" ? [entry, entry] : entry);
  if (value && !choices.some(([id]) => id === value)) choices.push([value, t("Unavailable selection")]);
  const signature = JSON.stringify(choices);
  if (preserveFocus && select.ownerDocument.activeElement === select) return;
  if (select.dataset.options !== signature) {
    select.replaceChildren();
    for (const [id, text, disabled] of choices) {
      const option = element(select, "option", "", text);
      option.value = id;
      option.disabled = Boolean(disabled);
    }
    select.dataset.options = signature;
  }
  select.value = value;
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

function titleCase(value) {
  return STATUS_LABELS[value] || (value ? value[0].toUpperCase() + value.slice(1) : "None");
}

function conflicted(record) {
  const c = record?.conflicts;
  if (!c) return false;
  for (const key in c) if (Object.prototype.hasOwnProperty.call(c, key)) return true;
  return false;
}

function same(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => same(value, b[index]));
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && same(a[key], b[key]));
}

function copy(value) {
  return JSON.parse(JSON.stringify(value));
}

function display(value) {
  if (value === undefined) return "Not set";
  if (typeof value === "string") return value || "—";
  return JSON.stringify(value, null, 2);
}

function short(value, length = 140) {
  const text = display(value);
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

function dateTime(value) {
  if (!value) return t("Time unavailable");
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : String(value);
}

function taskTitle(record) {
  return friendly(record?.values?.title) || t(conflicted(record) ? "Task needs resolution" : "Untitled task");
}

const FRIENDLY_ID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b[0-9a-f]{40,64}\b/gi;
function friendly(value) {
  const str = String(value ?? "");
  if (str.length < 36) return str;
  return str.replace(FRIENDLY_ID_RE, t("Reference"));
}
function sourceLabel(record) {
  return record?.source?.managed ? taskTitle(record) : friendly(record?.source?.path || record?.values?.note || "");
}
function richText(record, full = false) {
  const text = full ? record.source?.text || record.values.description || record.values.title : record.values.title;
  return String(text || "").replace(/<!--\s*orbit-[\s\S]*?-->/g, "").replace(/\s+\^orbit-[\w-]+(?=\s|$)/g, "");
}
function sourceMarkdown(record) {
  const text = record?.source?.text;
  if (typeof text !== "string" || !text.trim()) return richText(record, true);
  const source = normalize(text);
  return displayLines(source.split("\n"), [...new Set(blocks(source).map(block => block.type))]) || richText(record, true);
}
const HTML_START_CHAR = /[A-Za-z!/\?%]/;
const BOARD_MEDIA_TAGS = new Set(["IMG", "VIDEO", "AUDIO", "SOURCE", "TRACK", "IMAGE", "FEIMAGE"]);
const BOARD_URL_ATTRS = new Set(["href", "xlink:href", "action", "formaction", "data-href"]);
const BOARD_MEDIA_ATTRS = new Set(["src", "poster", "data"]);
const BOARD_SAFE_LINK_SCHEMES = new Set(["http:", "https:", "mailto:"]);
const BOARD_LOCAL_OBSIDIAN_ASSET = /^app:\/\/obsidian\.md\//i;
const BOARD_URL_SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;

function escapeHtmlOutsideCode(input) {
  const source = String(input ?? "").replace(/\0/g, "\uFFFD");
  if (!source.includes("<")) return source;
  const out = [];
  let i = 0, atLineStart = true, fenceChar = "", fenceLen = 0;
  while (i < source.length) {
    if (atLineStart) {
      let j = i, spaces = 0;
      while (j < source.length && source[j] === " " && spaces < 4) { spaces++; j++; }
      const ch = source[j];
      if (spaces <= 3 && (ch === "`" || ch === "~")) {
        let run = 0;
        while (source[j + run] === ch) run++;
        if (run >= 3) {
          const lineEnd = source.indexOf("\n", j + run);
          const endIdx = lineEnd < 0 ? source.length : lineEnd + 1;
          const tail = source.slice(j + run, lineEnd < 0 ? source.length : lineEnd);
          if (!fenceChar) {
            if (ch !== "`" || !tail.includes("`")) {
              fenceChar = ch; fenceLen = run;
              out.push(source.slice(i, endIdx));
              i = endIdx; atLineStart = true;
              continue;
            }
          } else if (ch === fenceChar && run >= fenceLen && /^[ \t]*\r?$/.test(tail)) {
            fenceChar = ""; fenceLen = 0;
            out.push(source.slice(i, endIdx));
            i = endIdx; atLineStart = true;
            continue;
          }
        }
      }
      if (fenceChar) {
        const lineEnd = source.indexOf("\n", i);
        const endIdx = lineEnd < 0 ? source.length : lineEnd + 1;
        out.push(source.slice(i, endIdx));
        i = endIdx; atLineStart = true;
        continue;
      }
    }
    const ch = source[i];
    if (ch === "\n") {
      out.push(ch); i++; atLineStart = true; continue;
    }
    atLineStart = false;
    if (ch === "\\" && i + 1 < source.length) {
      out.push(ch, source[i + 1]); i += 2; continue;
    }
    if (ch === "`") {
      let run = 0;
      while (source[i + run] === "`") run++;
      let scan = i + run, closeIdx = -1;
      while (scan < source.length) {
        if (source[scan] === "`") {
          let closeRun = 0;
          while (source[scan + closeRun] === "`") closeRun++;
          if (closeRun === run) { closeIdx = scan + closeRun; break; }
          scan += closeRun;
        } else scan++;
      }
      if (closeIdx > 0) {
        out.push(source.slice(i, closeIdx));
        i = closeIdx;
        atLineStart = source[i - 1] === "\n";
      } else {
        out.push(source.slice(i, i + run));
        i += run;
      }
      continue;
    }
    if (ch === "<" && i + 1 < source.length && HTML_START_CHAR.test(source[i + 1])) {
      out.push("&lt;");
      i++;
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join("");
}

function normalizedScheme(value) {
  const cleaned = String(value ?? "").replace(/[\u0000-\u0020\u007f]+/g, "");
  if (!cleaned) return { cleaned, scheme: "", protocolRelative: false };
  if (cleaned.startsWith("//")) return { cleaned, scheme: "", protocolRelative: true };
  const match = BOARD_URL_SCHEME.exec(cleaned);
  return { cleaned, scheme: match ? match[1].toLowerCase() + ":" : "", protocolRelative: false };
}

function isSafeLinkUrl(value) {
  const { cleaned, scheme, protocolRelative } = normalizedScheme(value);
  if (!cleaned) return true;
  if (protocolRelative) return false;
  if (!scheme) return true;
  return BOARD_SAFE_LINK_SCHEMES.has(scheme);
}

function isSafeMediaUrl(value) {
  const { cleaned, scheme, protocolRelative } = normalizedScheme(value);
  if (!cleaned) return false;
  if (protocolRelative) return false;
  if (!scheme) return true;
  return BOARD_LOCAL_OBSIDIAN_ASSET.test(cleaned);
}

function neutralizeMediaNode(node) {
  const doc = node.ownerDocument;
  if (String(node.tagName || "").toUpperCase() === "IMG" && doc?.createTextNode) {
    const alt = String(node.getAttribute?.("alt") || "").trim();
    node.replaceWith(doc.createTextNode(alt ? `[${alt}]` : ""));
  } else {
    node.remove();
  }
}

const BOARD_UNSAFE_MEDIA_TAGS = ["VIDEO", "AUDIO", "SOURCE", "TRACK", "IMAGE", "FEIMAGE"];

function sanitizeBoardMarkdown(root) {
  if (!root || typeof root.querySelectorAll !== "function") return root;
  const savedLocalImgs = new WeakMap();
  for (const node of Array.from(root.querySelectorAll("*"))) {
    if (!node || !node.parentNode) continue;
    const tag = String(node.tagName || "").toUpperCase();
    if (!BOARD_MEDIA_TAGS.has(tag)) continue;
    if (tag !== "IMG") {
      node.remove();
      continue;
    }
    const src = node.getAttribute?.("src") || "";
    const { cleaned } = normalizedScheme(src);
    if (cleaned && BOARD_LOCAL_OBSIDIAN_ASSET.test(cleaned)) savedLocalImgs.set(node, cleaned);
    for (const attr of Array.from(node.attributes || [])) {
      const name = String(attr.name || "").toLowerCase(), val = String(attr.value || "");
      if (BOARD_URL_ATTRS.has(name) || BOARD_MEDIA_ATTRS.has(name)) {
        if (!isSafeMediaUrl(val)) { neutralizeMediaNode(node); break; }
      } else if (name === "srcset") {
        const urls = val.split(",").map(part => part.trim().split(/\s+/)[0]).filter(Boolean);
        if (urls.some(url => !isSafeMediaUrl(url))) { neutralizeMediaNode(node); break; }
      }
    }
  }
  sanitizeRenderedDom(root, { extraBlockedTags: BOARD_UNSAFE_MEDIA_TAGS });
  const nodes = Array.from(root.querySelectorAll("*"));
  for (const node of nodes) {
    if (!node || !node.parentNode) continue;
    const tag = String(node.tagName || "").toUpperCase();
    if (tag === "IMG") {
      const restored = savedLocalImgs.get(node);
      if (restored && !node.getAttribute?.("src")) node.setAttribute?.("src", restored);
      const currentSrc = node.getAttribute?.("src") || "";
      if (!currentSrc || !isSafeMediaUrl(currentSrc)) {
        neutralizeMediaNode(node);
        continue;
      }
    }
    for (const attr of Array.from(node.attributes || [])) {
      const name = String(attr.name || "").toLowerCase();
      const val = String(attr.value || "");
      if (name === "background") {
        node.removeAttribute(attr.name);
        continue;
      }
      if (BOARD_URL_ATTRS.has(name)) {
        if (!isSafeLinkUrl(val)) node.removeAttribute(attr.name);
        continue;
      }
      if (BOARD_MEDIA_ATTRS.has(name) && !isSafeMediaUrl(val)) {
        node.removeAttribute(attr.name);
        continue;
      }
      if (name === "srcset") {
        const urls = val.split(",").map(part => part.trim().split(/\s+/)[0]).filter(Boolean);
        if (urls.some(url => !isSafeMediaUrl(url))) node.removeAttribute(attr.name);
      }
    }
    if (tag === "A") {
      const href = node.getAttribute?.("href") || "";
      if (/^https?:/i.test(href)) node.setAttribute?.("rel", "noopener noreferrer");
    }
  }
  return root;
}

function renderMarkdown(app, parent, text, sourcePath, owner) {
  const target = element(parent, "div", "orbit-board-rich markdown-rendered");
  const safeText = escapeHtmlOutsideCode(text || "");
  void Promise.resolve(MarkdownRenderer.render(app, safeText, target, sourcePath || "", owner)).then(() => {
    sanitizeBoardMarkdown(target);
    tidyMentions(target);
  }, () => {
    target.textContent = t("Preview unavailable. Open the source to read this content.");
  });
  return target;
}
const FULL_WIDTH_AFTER = /^\s+(?=[：，。；、！？）】」』])/u, FULL_WIDTH_BEFORE = /(?<=[（【「『])\s+$/u;
function tidyMentions(root) {
  for (const mention of root?.querySelectorAll?.(".orbit-mention") || []) {
    const next = mention.nextSibling, previous = mention.previousSibling;
    if (next?.nodeType === 3 && FULL_WIDTH_AFTER.test(next.textContent)) next.textContent = next.textContent.replace(FULL_WIDTH_AFTER, "");
    if (previous?.nodeType === 3 && FULL_WIDTH_BEFORE.test(previous.textContent)) previous.textContent = previous.textContent.replace(FULL_WIDTH_BEFORE, "");
  }
}
const entryCache = new WeakMap();
function entryLabels(records, fallback) {
  let byKind = entryCache.get(records);
  if (!byKind) entryCache.set(records, byKind = new Map());
  const key = `${fallback}:${language()}`;
  if (!byKind.has(key)) byKind.set(key, new Map(recordEntries(records, fallback)));
  return byKind.get(key);
}
function recordEntries(records, fallback) {
  const entries = [...records].sort((a, b) => a.id.localeCompare(b.id));
  const counts = new Map(), used = new Set();
  return entries.map(record => {
    const title = friendly(record.values.title) || t(fallback);
    const context = record.source?.managed ? record.values.project : sourceLabel(record) && `${sourceLabel(record)}:${(record.source?.line || 0) + 1}`;
    const label = context ? `${title} — ${context}` : title;
    let count = (counts.get(label) || 0) + 1, unique = count > 1 ? `${label} (${count})` : label;
    while (used.has(unique)) { count++; unique = `${label} (${count})`; }
    counts.set(label, count); used.add(unique);
    return [record.id, `${unique}${conflicted(record) ? ` · ${t("Conflict")}` : ""}`];
  });
}
function fieldLabel(field) {
  return t({ parentId: "Parent task", decisionId: "Linked decision", taskId: "Linked task", blockedBy: "Blocked by", permission: "Permissions", assignee: "Assigned to", due: "Due date" }[field] || titleCase(field));
}
function fieldValue(field, value, snapshot = {}, record) {
  const lookup = (records, id, fallback) => (records ? entryLabels(records, fallback).get(id) : null) || t(fallback);
  if (["parentId", "taskId"].includes(field)) return value ? lookup(snapshot.tasks, value, "Unavailable task") : t("None");
  if (field === "blockedBy") return (value || []).map(id => lookup(snapshot.tasks, id, "Unavailable task")).join(", ") || t("None");
  if (field === "decisionId") return value ? lookup(snapshot.decisions, value, "Unavailable decision") : t("None");
  if (field === "permission") return t(PERMISSION_LABELS[value] || "Team");
  if (field === "outcome") return value ? friendly(record?.values.options?.find(option => option.id === value)?.label) || t("Unavailable option") : t("Not finalized");
  if (field === "options") return (value || []).map(option => friendly(option.label)).join("\n");
  if (typeof value === "boolean") return t(value ? "Yes" : "No");
  return friendly(t(display(value)));
}
const MEMBER_ROOT = "团队/成员与分工";
function docPolicyOf(record) {
  if (!record?.values) return null;
  return {
    permission: record.values.permission,
    owner: record.values.owner,
    editors: record.values.editors,
    assignees: record.assignees || (record.values.assignee ? [record.values.assignee] : []),
  };
}
function isAccessBlocked(verdict) {
  if (!verdict || verdict.ok) return false;
  if (verdict.enforced === true || verdict.enforced === undefined) return true;
  return ["loading", "protected", "manage", "unknown"].includes(verdict.reason);
}
function accessRefusalMessage(api, verdict, action = "edit", path = "") {
  if (typeof api?.access?.refusalText === "function") {
    try { return api.access.refusalText(verdict, action, path); } catch {}
  }
  if (verdict?.reason === "loading") return t("Access rules are still loading. Wait a moment and try again.");
  if (verdict?.reason === "unknown") return t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing.");
  if (verdict?.reason === "document") return t("You do not have permission to edit this item.");
  const owners = (verdict?.owners || []).map(login => `@${login}`).join(language() === "en" ? ", " : "、");
  return owners ? t("{owners} in charge · you cannot edit this note", { owners }) : t("You cannot edit this note");
}
function noteAccessRefusal(app, api, path, { action = "edit", actor, to, doc } = {}) {
  if (!api?.access || typeof api.access.can !== "function" || !path) return null;
  const resolvedActor = actor !== undefined ? actor : (typeof api.getActor === "function" ? api.getActor() : undefined);
  const options = { ...(resolvedActor !== undefined ? { actor: resolvedActor } : {}), ...(to ? { to } : {}), ...(doc ? { doc } : {}) };
  let verdict = null;
  try { verdict = api.access.can(action, path, options); }
  catch {
    return { text: t("Access rules are still loading. Wait a moment and try again."), verdict: { ok: false, reason: "loading", enforced: true }, owners: [] };
  }
  if (!isAccessBlocked(verdict)) return null;
  return { text: accessRefusalMessage(api, verdict, action, path), verdict, owners: verdict.owners || [] };
}
async function assertNoteAccess(app, api, path, options = {}) {
  if (!api?.access || typeof api.access.can !== "function" || !path) return null;
  let refusal = noteAccessRefusal(app, api, path, options);
  if (refusal?.verdict?.reason === "loading" && typeof api.access.ready === "function") {
    try { await api.access.ready(); } catch {}
    refusal = noteAccessRefusal(app, api, path, options);
  }
  if (refusal) throw new Error(refusal.text);
  return null;
}
function memberTaskNotePath(app, snapshot, login) {
  const normalized = String(login || "").trim().toLowerCase();
  if (!normalized) return "";
  const suffix = ` (@${normalized})/任务与待办.md`.toLowerCase();
  const known = snapshot?.tasks?.find(task => task.source?.personal && String(task.source.path || "").toLowerCase().endsWith(suffix));
  if (known) return friendly(known.source.path);
  const member = snapshot?.members?.find(entry => entry.id === login);
  const label = member?.values?.label || login;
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
  const parent = !assignees.length && values?.parentId ? snapshot?.tasks?.find(task => task.id === values.parentId) : null;
  if (parent?.source?.personal && parent.source.path) return parent.source.path;
  const login = assignees[0] || actor;
  return login ? memberTaskNotePath(app, snapshot, login) : "";
}
function canWriteTask(record, actor, resolve = false, api = null, app = null) {
  if (!record) return false;
  const allowed = resolve && !record.conflicts?.permission && !record.conflicts?.owner ? canEdit({ ...record, conflicts: {} }, actor) : canEdit(record, actor);
  if (!allowed) return false;
  if (api && record.source?.path && noteAccessRefusal(app, api, record.source.path, { action: "edit", actor, doc: docPolicyOf(record) })) return false;
  return true;
}

function hierarchy(records) {
  const byId = new Map(records.map(record => [record.id, record])), children = new Map(), seen = new Set(), result = [];
  for (const record of records) {
    const parentId = record.values.parentId;
    const parent = parentId !== record.id && byId.has(parentId) ? parentId : "";
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(record);
  }
  const walk = roots => {
    const pending = roots.map(record => [record, 0]).reverse();
    while (pending.length) {
      const [record, depth] = pending.pop();
      if (seen.has(record.id)) continue; seen.add(record.id); result.push({ record, depth });
      pending.push(...(children.get(record.id) || []).map(child => [child, depth + 1]).reverse());
    }
  };
  walk(children.get("") || []);
  for (const record of records) if (!seen.has(record.id)) walk([record]);
  return result;
}

function emptyFilters() {
  return Object.fromEntries(FILTER_FIELDS.map((field) => [field, ""]));
}

function mixTaskStr(h, s) {
  if (typeof s !== "string" || !s.length) return (Math.imul(h ^ 23, 16777619)) >>> 0;
  const n = s.length;
  h = Math.imul(h ^ n, 16777619);
  h = Math.imul(h ^ s.charCodeAt(0), 16777619);
  h = Math.imul(h ^ s.charCodeAt(n - 1), 16777619);
  return (Math.imul(h ^ s.charCodeAt(n >> 1), 16777619)) >>> 0;
}

function membersStamp(members) {
  let h = 2166136261;
  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    h = mixTaskStr(h, m?.id);
    h = mixTaskStr(h, m?.values?.label);
    if (conflicted(m)) h = Math.imul(h ^ 7, 16777619) >>> 0;
  }
  return h >>> 0;
}

const memberCache = new WeakMap();
const memberArrayCache = new WeakMap();
const memberRawLabelMaps = new WeakMap();

function computeMemberData(snapshot) {
  const members = new Map();
  for (const member of snapshot.members || []) {
    if (!conflicted(member)) members.set(member.id, member.values?.label || member.id);
  }
  if (snapshot.actor && !members.has(snapshot.actor)) members.set(snapshot.actor, snapshot.actor);
  const entries = [...members].sort(([a], [b]) => a.localeCompare(b)).map(([id, label]) => [id, label === id ? `@${id}` : `${label} · @${id}`]);
  const index = new Map(entries);
  return { entries, index, rawLabels: members };
}

function memberData(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return { entries: [], index: new Map(), rawLabels: new Map() };
  const hit = memberCache.get(snapshot);
  if (hit) return hit;
  const list = snapshot.members;
  if (Array.isArray(list)) {
    const actor = snapshot.actor || "";
    const stamp = membersStamp(list);
    let byActor = memberArrayCache.get(list);
    const arrHit = byActor?.get(actor);
    if (arrHit && arrHit.len === list.length && arrHit.stamp === stamp) {
      memberCache.set(snapshot, arrHit.data);
      return arrHit.data;
    }
    const data = computeMemberData(snapshot);
    if (!byActor) { byActor = new Map(); memberArrayCache.set(list, byActor); }
    byActor.set(actor, { len: list.length, stamp, data });
    memberCache.set(snapshot, data);
    return data;
  }
  const data = computeMemberData(snapshot);
  memberCache.set(snapshot, data);
  return data;
}

function memberEntries(snapshot) {
  return memberData(snapshot).entries;
}
function memberIndex(snapshot) {
  return memberData(snapshot).index;
}
function memberLabelMap(snapshot) {
  const hit = memberRawLabelMaps.get(snapshot);
  if (hit) return hit;
  const raw = memberData(snapshot).rawLabels;
  if (snapshot && typeof snapshot === "object") memberRawLabelMaps.set(snapshot, raw);
  return raw;
}

function hasOnlyUnregisteredAssignees(task, members) {
  const assigned = assigneesOf(task);
  return assigned.length > 0 && !assigned.some(id => members.has(id));
}

function tasksStamp(tasks) {
  let h = 2166136261;
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    if (!t) { h = Math.imul(h ^ 11, 16777619) >>> 0; continue; }
    const v = t.values || {};
    h = mixTaskStr(h, t.id);
    h = mixTaskStr(h, t.heads?.[0]);
    h = mixTaskStr(h, t.nativeKind);
    h = mixTaskStr(h, v.status);
    h = mixTaskStr(h, v.priority);
    h = mixTaskStr(h, v.parentId);
    h = mixTaskStr(h, v.due);
    h = mixTaskStr(h, v.project);
    h = mixTaskStr(h, v.title);
    h = mixTaskStr(h, v.sourceId);
    const flags = (v.archived ? 1 : 0) | (conflicted(t) ? 2 : 0) | ((t.assignees?.length || (v.assignee ? 1 : 0)) << 2)
      | ((v.blockedBy?.length || 0) << 6) | ((v.related?.length || 0) << 10) | ((v.mentions?.length || 0) << 14) | ((v.labels?.length || 0) << 18);
    h = Math.imul(h ^ flags, 16777619) >>> 0;
  }
  return h >>> 0;
}

const taskIndexCache = new WeakMap();

function taskIndexOf(tasks) {
  if (!Array.isArray(tasks)) return null;
  const stamp = tasksStamp(tasks);
  const hit = taskIndexCache.get(tasks);
  if (hit && hit.len === tasks.length && hit.stamp === stamp) return hit;
  const byId = new Map();
  const progressById = new Map();
  const reverseRelatedById = new Map();
  for (let i = 0; i < tasks.length; i++) {
    const record = tasks[i];
    if (!record?.id) continue;
    byId.set(record.id, record);
    const v = record.values;
    if (!v) continue;
    const isMent = record.nativeKind === "mention" || record.nativeKind === "request";
    const parentId = v.parentId;
    if (parentId && parentId !== record.id && !isMent && v.status !== "canceled" && !v.archived) {
      let prog = progressById.get(parentId);
      if (!prog) { prog = { done: 0, total: 0 }; progressById.set(parentId, prog); }
      prog.total++;
      if (v.status === "done") prog.done++;
    }
    const rel = v.related;
    if (Array.isArray(rel) && rel.length) {
      for (let j = 0; j < rel.length; j++) {
        const target = rel[j];
        if (!target || target === record.id) continue;
        let arr = reverseRelatedById.get(target);
        if (!arr) { arr = []; reverseRelatedById.set(target, arr); }
        arr.push(record.id);
      }
    }
  }
  const assigned = new Map();
  const converted = relevance.convertedMentions(tasks);
  const relationCtx = {
    converted,
    assigned: login => {
      let set = assigned.get(login);
      if (!set) { set = relevance.assignedDocuments(tasks, login); assigned.set(login, set); }
      return set;
    },
  };
  const entry = {
    len: tasks.length,
    stamp,
    byId,
    progressById,
    reverseRelatedById,
    relationCtx,
    visibleCache: new Map(),
  };
  taskIndexCache.set(tasks, entry);
  return entry;
}

const relationCache = new WeakMap();
function relations(snapshot) {
  let context = relationCache.get(snapshot);
  if (!context) {
    const tasks = snapshot.tasks || [];
    const idx = taskIndexOf(tasks);
    if (idx) {
      context = idx.relationCtx;
    } else {
      const assigned = new Map();
      context = { converted: relevance.convertedMentions(tasks), assigned: login => {
        if (!assigned.has(login)) assigned.set(login, relevance.assignedDocuments(tasks, login));
        return assigned.get(login);
      } };
    }
    relationCache.set(snapshot, context);
  }
  return context;
}

function memberMatch(task, member, actor, context) {
  if (!member) return true;
  if (member === "@unassigned") return !assigneesOf(task).length;
  if (member.startsWith("@") && member !== "@me") return true;
  const login = member === "@me" ? actor : member;
  if (!login) return false;
  if (task.nativeKind === "mention" || task.nativeKind === "request") {
    return relevance.mentionRelated(task, login, { converted: context.converted, assignedDocuments: context.assigned(login), broadcast: context.broadcast === true });
  }
  if (member === "@me") {
    if (task.values.archived) return relevance.taskRelated({ ...task, values: { ...task.values, archived: false } }, login);
    return relevance.taskRelated(task, login);
  }
  return assigneesOf(task).includes(login);
}

const filterList = value => Array.isArray(value) ? value : value ? String(value).split("\n").filter(Boolean) : [];
function dueBounds() {
  const now = new Date();
  const today = localDay(now);
  const soon = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
  return { today, week: localDay(soon) };
}
function dueMatchWithBounds(value, kinds, today, week) {
  const due = value.due || "";
  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i];
    if (kind === "none" ? !due
      : kind === "overdue" ? (Boolean(due) && due < today && value.status !== "done" && value.status !== "canceled")
      : kind === "today" ? due === today
      : kind === "week" ? (Boolean(due) && due >= today && due <= week)
      : false) return true;
  }
  return false;
}
function dueMatch(value, kinds) {
  const { today, week } = dueBounds();
  return dueMatchWithBounds(value, kinds, today, week);
}

const haystackCache = new WeakMap();
function taskSearchHaystack(task) {
  const value = task.values;
  const path = task.source?.path || "";
  const labelsKey = Array.isArray(value.labels) && value.labels.length ? value.labels.join("\u0001") : "";
  const hit = value && typeof value === "object" ? haystackCache.get(value) : null;
  if (hit && hit.id === task.id && hit.path === path && hit.title === value.title && hit.desc === value.description
    && hit.assignee === value.assignee && hit.project === value.project && hit.cycle === value.cycle && hit.note === value.note && hit.labelsKey === labelsKey) {
    return hit.text;
  }
  const text = [task.id, value.title, value.description, value.assignee, value.project, value.cycle, path, value.note, ...(value.labels || [])]
    .filter(Boolean)
    .join("\n")
    .toLocaleLowerCase();
  if (value && typeof value === "object") {
    haystackCache.set(value, { id: task.id, path, title: value.title, desc: value.description, assignee: value.assignee, project: value.project, cycle: value.cycle, note: value.note, labelsKey, text });
  }
  return text;
}

function compileTaskFilter(state, actor, context = {}) {
  const f = state.filters;
  const statuses = filterList(f.status);
  const statusSet = statuses.length ? new Set(statuses) : null;
  const showArchived = statusSet ? statusSet.has("archived") : false;
  const priorities = filterList(f.priority);
  const prioritySet = priorities.length ? new Set(priorities) : null;
  const projects = filterList(f.project);
  const projectSet = projects.length ? new Set(projects) : null;
  const cycles = filterList(f.cycle);
  const cycleSet = cycles.length ? new Set(cycles) : null;
  const labels = filterList(f.label);
  const labelSet = labels.length ? new Set(labels) : null;
  const people = filterList(f.assignees);
  const peopleUnassigned = people.includes("@unassigned");
  const peopleSet = people.length ? new Set(people.filter(p => p !== "@unassigned")) : null;
  const dueKinds = filterList(f.due);
  const bounds = dueKinds.length ? dueBounds() : null;
  const query = String(f.query || "").trim().toLocaleLowerCase();
  const member = f.assignee;

  return task => {
    if (conflicted(task)) return false;
    const value = task.values;
    if (value.archived ? !showArchived : statusSet && !statusSet.has(value.status)) return false;
    if (!memberMatch(task, member, actor, context)) return false;
    if (prioritySet && !prioritySet.has(value.priority || "none")) return false;
    if (projectSet && !projectSet.has(value.project || "")) return false;
    if (cycleSet && !cycleSet.has(value.cycle || "")) return false;
    if (labelSet) {
      const taskLabels = value.labels;
      if (!Array.isArray(taskLabels) || !taskLabels.length) return false;
      let hit = false;
      for (let i = 0; i < taskLabels.length; i++) if (labelSet.has(taskLabels[i])) { hit = true; break; }
      if (!hit) return false;
    }
    if (people.length) {
      const assigned = assigneesOf(task);
      let ok = peopleUnassigned && assigned.length === 0;
      if (!ok && peopleSet && peopleSet.size) {
        for (let i = 0; i < assigned.length; i++) if (peopleSet.has(assigned[i])) { ok = true; break; }
      }
      if (!ok) return false;
    }
    if (bounds && !dueMatchWithBounds(value, dueKinds, bounds.today, bounds.week)) return false;
    if (query && !taskSearchHaystack(task).includes(query)) return false;
    return true;
  };
}

function matches(task, state, actor, context = {}) {
  return compileTaskFilter(state, actor, context)(task);
}

function reachable(id, tasks, linked) {
  const found = new Set(), pending = [id];
  while (pending.length) {
    const from = pending.pop();
    for (const task of tasks) if (task.id !== id && !found.has(task.id) && linked(task).includes(from)) { found.add(task.id); pending.push(task.id); }
  }
  return found;
}
const descendantsOf = (id, tasks) => reachable(id, tasks, task => [task.values.parentId]);

function documentLinks(record) {
  if (record?.source?.personal) return [...(record.values.links || [])];
  const note = record?.values?.note;
  return note && note !== record.source?.path ? [note] : [];
}
const noteName = path => friendly(String(path).split("/").at(-1).replace(/\.md$/i, ""));

function rank(record) {
  return Number.isFinite(record.values.rank) ? record.values.rank : 0;
}

const createdKeyCache = new WeakMap();
const PRIORITY_RANK = Object.freeze(Object.fromEntries(PRIORITIES.map((id, idx) => [id, idx])));

function createdKey(record) {
  const values = record.values;
  if (values && typeof values === "object") {
    const rawAt = values.createdAt || "";
    const r = rank(record);
    const hit = createdKeyCache.get(values);
    if (hit && hit.rawAt === rawAt && hit.rank === r) return hit;
    const at = rawAt ? Date.parse(rawAt) : NaN;
    const entry = Number.isFinite(at) ? { rawAt, rank: r, known: 0, val: at }
      : Math.abs(r) >= 1e11 ? { rawAt, rank: r, known: 0, val: Math.abs(r) }
      : { rawAt, rank: r, known: 1, val: r };
    createdKeyCache.set(values, entry);
    return entry;
  }
  const at = Date.parse(values?.createdAt || "");
  if (Number.isFinite(at)) return { known: 0, val: at };
  const value = rank(record);
  return Math.abs(value) >= 1e11 ? { known: 0, val: Math.abs(value) } : { known: 1, val: value };
}
function newerFirst(a, b) {
  const ca = createdKey(a), cb = createdKey(b);
  return ca.known - cb.known || cb.val - ca.val;
}

const NATURAL_ORDER = { priority: "desc", due: "asc", updated: "desc", title: "asc", created: "desc" };
function compareTasks(sortBy, updatedAt, direction) {
  const titles = sortBy === "title" ? collator() : null, sign = direction && NATURAL_ORDER[sortBy] && direction !== NATURAL_ORDER[sortBy] ? -1 : 1;
  return (a, b) => {
    let order = 0;
    if (sortBy === "priority") {
      const pa = PRIORITY_RANK[a.values.priority] ?? -1, pb = PRIORITY_RANK[b.values.priority] ?? -1;
      order = Number(pa <= 0) - Number(pb <= 0) || sign * (pb - pa);
    } else if (sortBy === "due") {
      const da = a.values.due || "", db = b.values.due || "";
      order = Number(!da) - Number(!db) || (da === db ? 0 : sign * (da < db ? -1 : 1));
    } else if (sortBy === "updated" && updatedAt) {
      order = sign * (updatedAt(b) - updatedAt(a));
    } else if (sortBy === "rank") {
      order = rank(a) - rank(b);
    } else if (titles) {
      order = sign * titles.compare(friendly(a.values.title), friendly(b.values.title));
    } else if (sortBy === "created") {
      order = sign * newerFirst(a, b);
    }
    return order || newerFirst(a, b) || rank(a) - rank(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  };
}
function collator() {
  try { return new Intl.Collator(language() === "en" ? "en" : "zh-CN", { numeric: true, sensitivity: "base" }); }
  catch { return { compare: (a, b) => String(a).localeCompare(String(b)) }; }
}

function between(before, after) {
  const low = before ? rank(before) : null;
  const high = after ? rank(after) : null;
  const value = low === null ? (high === null ? 1024 : high - 1024) : high === null ? low + 1024 : low / 2 + high / 2;
  if (!Number.isFinite(value) || (low !== null && value <= low) || (high !== null && value >= high)) {
    throw new Error("These ranks have no space between them. Edit a task's Rank to separate them, then retry.");
  }
  return value;
}

function nextRank(tasks) {
  const maximum = tasks.filter((task) => !conflicted(task)).reduce((value, task) => Math.max(value, rank(task)), 0);
  return between({ values: { rank: maximum } }, null);
}

function firstRank(tasks) {
  const minimum = tasks.filter((task) => !conflicted(task)).reduce((value, task) => Math.min(value, rank(task)), 0);
  return between(null, { values: { rank: minimum } });
}

function changedFields(base, draft) {
  return Object.fromEntries(Object.entries(draft).filter(([key, value]) => !same(base[key], value)));
}

function assertUnchanged(base, current, fields) {
  const changed = fields.filter((field) => !same(base[field], current[field]));
  if (changed.length) {
    throw new Error(t("Changed elsewhere: {fields}. Your inputs are kept. Review the latest values and explicitly reload before saving.", { fields: changed.map(fieldLabel).join(", ") }));
  }
}

function renderConflicts(parent, record, snapshot) {
  for (const [field, candidates] of Object.entries(record.conflicts || {})) {
    const detail = element(parent, "details", "orbit-board-conflict");
    element(detail, "summary", "", t("{field} · conflicting versions", { field: fieldLabel(field) }));
    let built = false;
    const fill = () => {
      if (built) return;
      built = true;
      for (const candidate of candidates) {
        element(detail, "p", "orbit-board-help", `${candidate.by || candidate.actor ? `@${candidate.by || candidate.actor}` : t("Unknown")} · ${dateTime(candidate.at)}`);
        element(detail, "pre", "orbit-board-plain", fieldValue(field, candidate.value, snapshot, record));
      }
    };
    detail.addEventListener("toggle", () => { if (detail.open) fill(); });
  }
}

module.exports = {
  VIEW_TYPE, DRAG_TYPE, OTHER_ASSIGNEES, TASK_FIELDS, MENTION_KINDS, relations, memberMatch, memberIndex,
  reachable, descendantsOf, documentLinks, noteName, PERMISSION_LABELS, FILTER_FIELDS, STATUS_LABELS, DEFAULT_TASK,
  element, input, options, select, property, titleCase, conflicted, same, copy, display, short, dateTime,
  taskTitle, friendly, sourceLabel, richText, sourceMarkdown, renderMarkdown, recordEntries, fieldLabel, fieldValue, canWriteTask, hierarchy, emptyFilters,
  memberEntries, assigneesOf, hasOnlyUnregisteredAssignees, matches, rank, compareTasks, between, nextRank, firstRank, changedFields, assertUnchanged,
  renderConflicts, escapeHtmlOutsideCode, sanitizeBoardMarkdown,
};

function errorText(error) {
  const source = error instanceof Error ? error.message : "The action could not be completed.";
  const message = t(source, error instanceof Error && error.values && typeof error.values === "object" ? error.values : {});
  const localized = message !== source || language() === "en" || /[㐀-鿿]/u.test(message);
  return friendly(localized ? message : t("The action could not be completed. Review the current item and diagnostics before retrying; your input is kept."));
}
function localDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function isOverdue(values) {
  return Boolean(values?.due) && values.due < localDay() && !["done", "canceled"].includes(values.status);
}
const dueFormats = new Map();
function dueFormat(locale, withYear) {
  const key = `${locale}|${withYear}`;
  if (!dueFormats.has(key)) dueFormats.set(key, new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}) }));
  return dueFormats.get(key);
}
function dueLabel(value) {
  const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value || "");
  if (!match) return friendly(value);
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  try { return dueFormat(language() === "en" ? "en-US" : "zh-CN", date.getFullYear() !== new Date().getFullYear()).format(date); }
  catch { return value; }
}
const ZERO_PROGRESS = Object.freeze({ done: 0, total: 0 });
function subtaskProgress(task, tasks = [], idx) {
  if (Number.isFinite(task.progress?.total) && Number.isFinite(task.progress?.done)) return { done: task.progress.done, total: task.progress.total };
  const resolved = idx !== undefined ? idx : taskIndexOf(tasks);
  if (resolved) {
    const found = resolved.progressById.get(task.id);
    return found ? { done: found.done, total: found.total } : ZERO_PROGRESS;
  }
  const children = tasks.filter(record => record.id !== task.id && record.values.parentId === task.id && !MENTION_KINDS.includes(record.nativeKind)
    && record.values.status !== "canceled" && !record.values.archived);
  return { done: children.filter(record => record.values.status === "done").length, total: children.length };
}
function taskLocation(record) {
  return record?.source?.path ? "source" : record?.values?.note ? "note" : "";
}
async function openTaskLocation(plugin, record) {
  if (record.source?.path) {
    const api = plugin.provider();
    if (typeof api?.workspace?.openSource === "function") return api.workspace.openSource(record.id);
    return plugin.openNote(record.source.path);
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
    const current = await plugin.readyProvider(true), live = current.get("task", task.id);
    if (!live || conflicted(live)) throw new Error("This task is no longer available.");
    if (!canEdit(live, current.getActor())) throw new Error("You do not have permission to edit this item.");
    if (live.source?.path) await assertNoteAccess(plugin.app, current, live.source.path, { action: "edit", doc: docPolicyOf(live) });
    if (!same(assigneesOf(live), assigneesOf(task))) throw new Error("The task changed since it was displayed. Review it and try again.");
    await current.mutate("task", live.id, live.source ? { assignees: selected } : { assignee: selected[0] || "" }, { expectedHeads: live.heads });
  });
  if (task.source) api.pickMembers(assigneesOf(task), save);
  else api.pickMember(selected => save(selected ? [selected] : []), true);
}
Object.assign(module.exports, { errorText, localDay, isOverdue, dueLabel, subtaskProgress, taskLocation, openTaskLocation, pickAssignees });

const COMMENTS_MISSING = "Enable Orbit Comments to read and write comments.";
const retiredComments = new WeakSet();
function commentsApi(app) {
  const api = app?.plugins?.plugins?.["orbit-comments"]?.api;
  return api?.version === 1 && typeof api.renderDiscussion === "function" && !retiredComments.has(api) ? api : null;
}
function retireComments(app) {
  const api = app?.plugins?.plugins?.["orbit-comments"]?.api;
  if (api && typeof api === "object") retiredComments.add(api);
}
function commentsPlaceholder(parent) {
  return element(parent, "p", "orbit-board-comments-missing", COMMENTS_MISSING);
}
Object.assign(module.exports, { COMMENTS_MISSING, commentsApi, retireComments, commentsPlaceholder });

function chip(parent, text, tone = "gray", options = {}) {
  const { raw = false, className = "" } = typeof options === "boolean" ? { raw: options } : options || {};
  const node = element(parent, "span", `orbit-ui-chip${className ? ` ${className}` : ""}`);
  if (raw) node.textContent = String(text ?? ""); else node.textContent = t(String(text ?? ""));
  node.dataset.tone = tone; return node;
}
function openMenu(plugin, entries, event, anchor, view = null) {
  if (typeof Menu !== "function") return null;
  const menu = new Menu();
  let separated = true;
  for (const entry of entries) {
    if (entry === "separator") { if (!separated) menu.addSeparator(); separated = true; continue; }
    separated = false;
    menu.addItem(item => {
      item.setTitle(entry.label ?? t(entry.title));
      if (entry.icon) item.setIcon(entry.icon);
      if (entry.checked !== undefined) item.setChecked?.(Boolean(entry.checked));
      if (entry.disabled) item.setDisabled?.(true);
      if (entry.warning) item.setWarning?.(true);
      item.onClick(() => { if (!entry.disabled) void plugin.run(entry.title, entry.action, null, view); });
    });
  }
  const box = anchor?.getBoundingClientRect?.();
  if (event && event.detail !== 0 && (event.clientX || event.clientY)) menu.showAtMouseEvent(event);
  else if (box) menu.showAtPosition({ x: box.left, y: box.bottom + 4 }, anchor.ownerDocument);
  return menu;
}
function selectionWithin(node) {
  const selection = node?.ownerDocument?.getSelection?.();
  return Boolean(selection && !selection.isCollapsed && node.contains(selection.anchorNode));
}
Object.assign(module.exports, { chip, openMenu, selectionWithin, tidyMentions, collator });

function followPath(api, path) {
  let next = null;
  try { next = typeof api?.moves?.resolve === "function" ? api.moves.resolve(path) : null; } catch { next = null; }
  return next && safeNotePath(next) ? next : path;
}
function followTasks(api, tasks) {
  let changed = false;
  const mapped = tasks.map(task => {
    const note = task?.values?.note;
    if (task?.source || typeof note !== "string" || !note) return task;
    const next = followPath(api, note);
    if (next === note) return task;
    changed = true;
    return { ...task, values: { ...task.values, note: next } };
  });
  return changed ? mapped : tasks;
}
Object.assign(module.exports, { followPath, followTasks });

function adminState(app) {
  let api = null;
  try { api = app?.plugins?.plugins?.["orbit-identity"]?.api || null; } catch { api = null; }
  let admin = false;
  try { admin = api?.isAdmin?.() === true; } catch { admin = false; }
  return { admin };
}
Object.assign(module.exports, { adminState });

const kitLoading = () => require("../../orbit-core/ui/loading");
const kitControls = () => require("../../orbit-core/ui/controls");
Object.assign(module.exports, { kitLoading, kitControls });

let listSerial = 0;
function sortableList(plugin, parent, { rows = [], run, onMove, onRemove, removeLabel = "Remove", focusKey = "list", empty = "", className = "" } = {}) {
  const doc = parent.ownerDocument, list = element(parent, "div", `orbit-ui-list${className ? ` ${className}` : ""}`);
  list.setAttribute("role", "list");
  const type = `application/x-orbit-list-${++listSerial}`, ids = rows.map(row => row.id);
  const act = (label, action, control) => run ? run(label, action, control) : plugin.run(label, action, control);
  const sortable = row => Boolean(onMove) && rows.length > 1 && row.sortable !== false;
  const moveTo = (id, index) => {
    const from = ids.indexOf(id), order = ids.filter(item => item !== id);
    const to = Math.max(0, Math.min(order.length, index));
    order.splice(to, 0, id);
    if (from === order.indexOf(id)) return;
    act("Change order", () => onMove(order, id));
  };
  let dragged = null, line = null, rects = null;
  const forget = () => { rects = null; };
  const clear = () => {
    line?.remove(); for (const node of list.querySelectorAll(".is-dragging")) node.classList.remove("is-dragging");
    dragged = null; rects = null; doc.removeEventListener("scroll", forget, true);
  };
  for (const [index, row] of rows.entries()) {
    const item = element(list, "div", "orbit-ui-list-row");
    item.setAttribute("role", "listitem"); item.dataset.id = row.id;
    if (row.status) item.dataset.status = row.status;
    item.classList.toggle("is-unavailable", Boolean(row.unavailable));
    const movable = sortable(row);
    if (movable) {
      const grip = element(item, "span", "orbit-ui-list-grip");
      setIcon(grip, "grip-vertical"); grip.setAttribute("aria-hidden", "true"); grip.title = t("Drag to reorder");
      item.addEventListener("pointerdown", event => { item.draggable = Boolean(event.target.closest?.(".orbit-ui-list-grip")); });
      item.addEventListener("dragstart", event => {
        if (!item.draggable || !event.dataTransfer) { event.preventDefault(); return; }
        dragged = row.id; rects = null; event.dataTransfer.setData(type, row.id); event.dataTransfer.effectAllowed = "move";
        doc.addEventListener("scroll", forget, { capture: true, passive: true });
        item.classList.add("is-dragging");
      });
      item.addEventListener("dragend", () => { item.draggable = false; clear(); });
    } else if (onMove && rows.length > 1) element(item, "span", "orbit-ui-list-grip is-placeholder").setAttribute("aria-hidden", "true");
    if (row.check) {
      const check = input(item, "checkbox", row.check.checked); check.className = "orbit-ui-list-check";
      check.disabled = Boolean(row.check.disabled); check.setAttribute("aria-label", row.check.label || row.hint || "");
      check.dataset.focusKey = `${focusKey}-${row.id}-check`;
      check.addEventListener("change", () => act("Toggle task", () => row.check.onChange(check.checked), check));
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
      for (const login of row.people.slice(0, 3)) plugin.provider?.()?.renderPerson?.(people, login);
      if (row.people.length > 3) element(people, "span", "orbit-ui-list-more", `+${row.people.length - 3}`);
    }
    const actions = element(item, "span", "orbit-ui-list-actions");
    const entries = [
      movable && { title: "Move up", icon: "arrow-up", disabled: index === 0, action: () => moveTo(row.id, index - 1) },
      movable && { title: "Move down", icon: "arrow-down", disabled: index === rows.length - 1, action: () => moveTo(row.id, index + 1) },
      movable && onRemove && row.removable !== false && "separator",
      onRemove && row.removable !== false && { title: removeLabel, icon: "x", action: () => act(removeLabel, () => onRemove(row.id)) },
    ].filter(Boolean);
    if (movable) {
      const more = kit.iconButton(actions, { icon: "more-horizontal", label: t("More actions"), size: "small", onClick: event => openMenu(plugin, entries, event, more) });
      more.classList.add("orbit-ui-list-more-btn"); more.setAttribute("aria-haspopup", "menu");
      more.dataset.focusKey = `${focusKey}-${row.id}-more`;
      item.addEventListener("contextmenu", event => { if (event.target.closest?.("a, input")) return; event.preventDefault(); openMenu(plugin, entries, event, more); });
      item.addEventListener("keydown", event => {
        const arrow = event.altKey && /^Arrow(Up|Down)$/.exec(event.key);
        if (!arrow) return;
        event.preventDefault(); moveTo(row.id, index + (/Up$/.test(event.key) ? -1 : 1));
      });
    }
    if ((onRemove || row.removeDisabled) && row.removable !== false) {
      const label = row.removeHint || t("Remove {name}", { name: row.title || "" });
      const remove = kit.iconButton(actions, { icon: "x", label, size: "small", onClick: () => act(removeLabel, () => onRemove(row.id), remove) });
      remove.classList.add("orbit-ui-list-remove");
      remove.dataset.focusKey = `${focusKey}-${row.id}-remove`;
      if (row.removeDisabled || !onRemove) {
        remove.disabled = true;
        remove.setAttribute("aria-disabled", "true");
        if (row.removeHint) remove.title = row.removeHint;
      }
    }
  }
  if (!rows.length && empty) element(list, "p", "orbit-ui-list-empty", empty);
  if (!onMove || rows.length < 2) return list;
  const measureRows = () => {
    if (rects) return rects;
    const items = [...list.children].filter(node => node.classList?.contains("orbit-ui-list-row") && node.dataset.id !== dragged);
    rects = items.map(node => {
      const box = node.getBoundingClientRect();
      return { node, mid: box.top + box.height / 2, top: node.offsetTop, bottom: node.offsetTop + node.offsetHeight };
    });
    return rects;
  };
  const slot = event => {
    const measured = measureRows();
    const index = measured.findIndex(entry => event.clientY < entry.mid);
    return { measured, index: index < 0 ? measured.length : index };
  };
  list.addEventListener("dragover", event => {
    if (!dragged || !event.dataTransfer?.types?.includes?.(type)) return;
    event.preventDefault(); event.dataTransfer.dropEffect = "move";
    const { measured, index } = slot(event), below = measured[index], above = measured[index - 1];
    if (!line) { line = doc.createElement("div"); line.className = "orbit-ui-drop-line"; line.style.top = "0px"; }
    if (line.parentNode !== list) list.appendChild(line);
    line.style.transform = `translateY(${Math.max(0, below ? below.top - 1 : above ? above.bottom - 1 : 0)}px)`;
  });
  list.addEventListener("dragleave", event => { if (!list.contains(event.relatedTarget)) line?.remove(); });
  list.addEventListener("drop", event => {
    if (!dragged || !event.dataTransfer?.types?.includes?.(type)) return;
    event.preventDefault();
    const id = dragged, { index } = slot(event);
    clear();
    moveTo(id, index);
  });
  return list;
}
Object.assign(module.exports, { sortableList });

const graph = require("../../orbit-collab-core/task-graph");
const holdsRelated = record => Boolean(record?.source && (record.source.managed || record.source.documentTask));
const plainTitleOf = record => taskTitle(record).replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (match, target, alias) => alias || target)
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|==|`/g, "").trim();
function draftTasks(tasks, draft, adopted = []) {
  if (!draft) return tasks;
  const ids = new Set(adopted), found = tasks.some(task => task.id === draft.id);
  const merged = tasks.map(task => task.id === draft.id ? { ...task, values: { ...task.values, ...draft.values } }
    : ids.has(task.id) ? { ...task, values: { ...task.values, parentId: draft.id } } : task);
  return found ? merged : [...merged, { id: draft.id, conflicts: {}, values: { parentId: "", blockedBy: [], related: [], ...draft.values } }];
}
const isQuarantinedTask = (snapshot, task) => Boolean(task?.source?.path && (snapshot?.quarantined || []).includes(task.source.path));
function relationSideState(snapshot, plugin, task, { action = "edit" } = {}) {
  if (!task) return { exists: false, writable: false, reason: t("Unavailable task") };
  if (conflicted(task)) return { exists: true, writable: false, reason: t("Task has unresolved conflicts: {title}", { title: plainTitleOf(task) }) };
  if (isQuarantinedTask(snapshot, task)) return { exists: true, writable: false, reason: t("Stored in a quarantined note: {title}", { title: plainTitleOf(task) }) };
  if (snapshot && !snapshot.canWrite) return { exists: true, writable: false, reason: t(snapshot.reason || "Read-only") };
  if (!canEdit(task, snapshot?.actor)) return { exists: true, writable: false, reason: t("You may not edit “{title}”.", { title: plainTitleOf(task) }) };
  const api = plugin?.provider?.() || null;
  const refusal = task.source?.path && api ? noteAccessRefusal(plugin.app, api, task.source.path, { action, actor: snapshot?.actor, doc: docPolicyOf(task) }) : null;
  if (refusal) return { exists: true, writable: false, reason: refusal.text };
  return { exists: true, writable: true, reason: "" };
}
function relatedLinkState(snapshot, plugin, record, otherId) {
  const other = snapshot?.tasks?.find(task => task.id === otherId) || null;
  const fromHas = Boolean((record?.values?.related || []).includes(otherId));
  const toHas = Boolean((other?.values?.related || []).includes(record?.id));
  const fromState = relationSideState(snapshot, plugin, record);
  const toState = relationSideState(snapshot, plugin, other);
  const canClearFrom = fromHas && fromState.writable;
  const canClearTo = toHas && toState.writable;
  if (canClearFrom || canClearTo) return { canRemove: true, reason: "", other, fromHas, toHas };
  let reason = "";
  if (!other || (!fromHas && !toHas)) reason = t("Stored on an unavailable task and cannot be removed here.");
  else if (isQuarantinedTask(snapshot, other)) reason = t("Stored in quarantined note “{title}” and cannot be removed until repaired.", { title: plainTitleOf(other) });
  else if (!toState.writable) reason = t("Stored on “{title}” and cannot be removed: {reason}", { title: plainTitleOf(other), reason: toState.reason });
  else reason = fromState.reason;
  return { canRemove: false, reason, other, fromHas, toHas };
}
function firstById(tasks) {
  const byId = new Map();
  for (const task of tasks) if (task?.id && !byId.has(task.id)) byId.set(task.id, task);
  return byId;
}
function relationRefuser(snapshot, tasks = snapshot.tasks) {
  const prepared = graph.prepare(tasks), byId = firstById(tasks), storedById = tasks === snapshot.tasks ? byId : firstById(snapshot.tasks);
  return (kind, from, to) => {
    const reason = from === to ? graph.REASONS.self : prepared.refusal(kind, from, to);
    if (reason) return t(reason);
    const source = byId.get(from), target = byId.get(to);
    const stored = record => storedById.get(record.id);
    const editable = record => !stored(record) || (!conflicted(stored(record)) && !isQuarantinedTask(snapshot, stored(record)) && canEdit(stored(record), snapshot.actor));
    if (kind === "related") {
      if (graph.relatedOf(source).includes(to) || graph.relatedOf(target).includes(from)) return "";
      return [source, target].some(record => (!stored(record) || holdsRelated(stored(record))) && editable(record)) ? ""
        : t("Neither task can hold this relation for you: you may not edit them, or they are inline to-dos or older tasks.");
    }
    if (!editable(target)) return t("You may not edit “{title}”.", { title: plainTitleOf(target) });
    if (kind === "parent" && ["owner", "participants"].includes(source.values.permission) && !editable(source)) return t("You may not add subtasks to “{title}”.", { title: plainTitleOf(source) });
    return "";
  };
}
function relationRefusal(snapshot, kind, from, to, tasks = snapshot.tasks) {
  return relationRefuser(snapshot, tasks)(kind, from, to);
}
async function editRelation(plugin, id, field, change, shown) {
  for (let attempt = 0; ; attempt++) {
    const api = await plugin.readyProvider(true), task = api.get("task", id);
    if (!task || conflicted(task)) throw new Error(t("The task is missing or has unresolved conflicts. Refresh and resolve it before moving."));
    if (isQuarantinedTask(plugin.snapshot(), task)) throw new Error(t("Stored in a quarantined note: {title}", { title: plainTitleOf(task) }));
    if (!canEdit(task, api.getActor())) throw new Error(t("You may not edit “{title}”.", { title: plainTitleOf(task) }));
    if (task.source?.path) await assertNoteAccess(plugin.app, api, task.source.path, { action: "edit", doc: docPolicyOf(task) });
    const current = field === "parentId" ? task.values.parentId || "" : [...(task.values[field] || [])];
    if (shown !== undefined && !same(current, shown)) throw new Error(t("“{title}” changed since it was displayed. Review it and try again.", { title: plainTitleOf(task) }));
    const next = change(current);
    if (same(next, current)) return false;
    try { await api.mutate("task", id, { [field]: next }, { expectedHeads: task.heads }); return true; }
    catch (error) { if (attempt >= 2 || !/changed/i.test(String(error?.message || ""))) throw error; }
  }
}
async function addRelation(plugin, kind, from, to) {
  const snapshot = plugin.snapshot(), refused = relationRefusal(snapshot, kind, from, to);
  if (refused) throw new Error(refused);
  const find = id => snapshot.tasks.find(task => task.id === id);
  if (kind === "parent") return editRelation(plugin, to, "parentId", () => from, find(to).values.parentId || "");
  if (kind === "blocks") return editRelation(plugin, to, "blockedBy", list => list.includes(from) ? list : [...list, from]);
  const [store, other] = [[from, to], [to, from]].find(([id]) => holdsRelated(find(id)) && relationSideState(snapshot, plugin, find(id)).writable) || [];
  if (!store) throw new Error(t("Neither task can hold this relation for you: you may not edit them, or they are inline to-dos or older tasks."));
  return editRelation(plugin, store, "related", list => list.includes(other) ? list : [...list, other]);
}
async function removeRelation(plugin, kind, from, to) {
  if (kind === "parent") return editRelation(plugin, to, "parentId", value => value === from ? "" : value);
  if (kind === "blocks") return editRelation(plugin, to, "blockedBy", list => list.filter(id => id !== from));
  const snapshot = plugin.snapshot(), find = id => snapshot.tasks.find(task => task.id === id);
  const storing = [[from, to], [to, from]].filter(([id, peer]) => (find(id)?.values?.related || []).includes(peer));
  if (!storing.length) {
    const refused = [find(to), find(from)].filter(Boolean).map(task => relationSideState(snapshot, plugin, task)).find(state => !state.writable);
    if (refused) throw new Error(refused.reason);
    return false;
  }
  const editable = [], refused = [];
  for (const [id, peer] of storing) {
    const state = relationSideState(snapshot, plugin, find(id));
    if (state.writable) editable.push([id, peer]);
    else refused.push(state.reason);
  }
  if (!editable.length) throw new Error(refused[0] || t("You do not have permission to edit this item."));
  let changed = false;
  for (const [id, peer] of editable) {
    if (await editRelation(plugin, id, "related", list => list.filter(item => item !== peer))) changed = true;
  }
  return changed;
}
function relatedTasks(snapshot, record, idx) {
  const own = graph.relatedOf(record);
  if (Array.isArray(record?.relatedIds)) return own;
  const resolved = idx !== undefined ? idx : taskIndexOf(snapshot?.tasks);
  const stored = resolved ? (resolved.reverseRelatedById.get(record.id) || [])
    : (snapshot?.tasks || []).filter(task => task.id !== record.id && (task.values?.related || []).includes(record.id)).map(task => task.id);
  if (!stored.length) return own;
  if (!own.length) return [...new Set(stored)];
  return [...new Set([...own, ...stored])];
}
Object.assign(module.exports, {
  MEMBER_ROOT, docPolicyOf, isAccessBlocked, noteAccessRefusal, assertNoteAccess, memberTaskNotePath, taskCreateTargetPath,
  isQuarantinedTask, relationSideState, relatedLinkState, relatedTasks, holdsRelated, draftTasks, relationRefusal, relationRefuser, editRelation, addRelation, removeRelation, plainTitleOf,
  taskIndexOf, compileTaskFilter, memberLabelMap,
});
