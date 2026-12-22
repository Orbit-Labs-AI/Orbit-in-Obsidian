"use strict";
const { parseYaml, stringifyYaml, TFile } = require("obsidian");
const { newId } = require("../orbit-core/runtime/ids");
const { validLogin } = require("../orbit-core/runtime/login");
const { atomicWriteFile, safeNotePath } = require("../orbit-core/storage/vault-paths");
const { STATUSES, PRIORITIES, LEGACY_ROOT, eventPath } = require("../orbit-core/collab/core-constants");
const { place, storeRoot, currentLayout, recordAt, inStore } = require("./store-layout");
const { agentFolderOf } = require("./vault-paths");
const {
  DEFAULT_SCOPE, digest, stableId, safePath, archivedPath, hiddenPath,
  assertPhysicalPath, within, inScope, validateScope, loginList,
  splitFrontmatter, scanMarkdown, patchBlock, linkChildren, hasConflictMarkers,
} = require("./markdown");
const { NOT_LOADED, assertCanEdit, canEdit } = require("./permissions");
const { t } = require("../orbit-core/runtime/i18n");
const { canonicalAuthors, documentAuthors, documentOwner } = require("./document-metadata");
const { DOCUMENTS_CHANGED, assertPolicyRevision, readDocument, taskStoreOf } = require("../orbit-core/collab/document-store");
const { ordered, ORDER, KINDS, LEGACY_KEYS, AGENT_ID, kindOf, serialize, plan, pageProperties } = require("./properties");
const { todayIso } = require("../orbit-core/runtime/dates");

const processNote = (...args) => require("../orbit-core/storage/note-text").processNote(...args);
const openEditorMod = () => require("../orbit-core/storage/open-editor");
const storePagesMod = () => require("./store-pages");
const canvasMod = () => require("./canvas");
const personalMod = () => require("./personal-tasks");
const historyMod = () => require("./history-store");
const boardLayoutMod = () => require("./board-layout");
const accountStateMod = () => require("./account-state");
const relevanceMod = () => require("./relevance");
const compactMod = () => require("./history-compact");
const holdMod = () => require("./sync-hold");
const taskGraphMod = () => require("./task-graph");
const taskTreeMod = () => require("../orbit-core/tasks/task-tree");
const unsettledMod = () => require("./unsettled-tasks");
const stable = v => historyMod().stable(v);

const ORDER_RANK = new Map(ORDER.map((k, i) => [k, i]));
const propertyRank = k => ORDER_RANK.get(k) ?? ORDER.length;
const fail = (msg, code) => { throw Object.assign(new Error(msg), code && { code }); };
const clone = v => JSON.parse(JSON.stringify(v));
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isClosed = s => s === "done" || s === "canceled";
const isCand = r => r?.nativeKind === "mention" || r?.nativeKind === "request";
const editorHashOf = (raw, h) => (raw.includes("\r\n") || raw.charCodeAt(0) === 0xFEFF ? digest(openEditorMod().plain(raw)) : h);
const dirOf = p => p.slice(0, p.lastIndexOf("/") + 1);
const errMsg = e => (e instanceof Error ? e.message : String(e));
const errName = e => e?.name || "Error";
const toTime = v => { const at = Date.parse(v || ""); return Number.isFinite(at) ? at : 0; };
const pushMap = (map, k, v) => { let a = map.get(k); if (!a) map.set(k, (a = [])); a.push(v); };
const storedLinks = (shown, moved) => [...new Set(shown.flatMap(p => (moved && has(moved, p) ? moved[p] : [p])))];
const mtimeMsOf = s => (
  typeof s?.mtimeMs === "number" && Number.isFinite(s.mtimeMs) ? s.mtimeMs
    : typeof s?.mtime === "number" && Number.isFinite(s.mtime) ? s.mtime
      : s?.mtime instanceof Date ? s.mtime.getTime() : NaN
);
const stampOf = (s, withCtime) => {
  const ms = mtimeMsOf(s);
  if (!Number.isFinite(ms) || ms <= 0) return withCtime ? null : "";
  return withCtime ? `${s.size}:${ms}:${s.ctime ?? 0}` : `${s.size}:${ms}`;
};

const DAY_MS = 86400000;
const CHANGE_BUS_KEY = Symbol.for("orbit.changes.v1");
const VOLATILE_KEYS = ["documentHash", "editorHash", "line", "endLine", "primaryLine"];
const EMPTY_RECORDS = Object.freeze({ changed: Object.freeze([]), removed: Object.freeze([]), headsOnly: Object.freeze([]) });
const EMPTY_DOCS = Object.freeze({ changed: Object.freeze([]), removed: Object.freeze([]) });
const OBSERVED = "Observed source state, not proof that the observing member authored external changes.";
const MAP = {
  note: "orbit_related_note", title: "orbit_title", description: "orbit_description",
  status: "orbit_status", priority: "orbit_priority", labels: "orbit_labels",
  project: "orbit_project", cycle: "orbit_cycle", due: "orbit_due",
  decisionId: "orbit_decision", blockedBy: "orbit_blocked_by", rank: "orbit_rank",
  archived: "orbit_archived", parentId: "orbit_parent_id", permission: "orbit_permission",
  editors: "orbit_editors", related: "orbit_related",
};
const PATCH_KEYS = new Set([...Object.keys(MAP), "assignee", "assignees", "note", "links", "mentions"]);
const DOC_PATCH_KEYS = new Set([...Object.keys(MAP).filter(k => k !== "note"), "assignee", "assignees"]);
const DOC_META_KEYS = new Set(["priority", "permission", "editors", "assignee", "assignees", "decisionId"]);
const PROMOTE_FIELDS = ["title", "description", "assignees", "priority", "due", "labels", "project", "cycle", "status"];
const TASK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const INVALID_TEXT = Object.freeze({
  title: "Invalid title.", description: "Invalid description.", project: "Invalid project.",
  cycle: "Invalid cycle.", due: "Invalid due.", decisionId: "Invalid decisionId.",
  note: "Invalid note.", labels: "Invalid labels.", blockedBy: "Invalid blockedBy.",
});
const PEOPLE_KEY_RE = /(?:^|[\r\n,{]\s*)(?:["']?(?:Author|Owner|Reviewer|orbit_(?:assignees|author|owner|reviewers))["']?\s*:)/;

const derivedKey = r => `${r.depth ?? ""}\0${r.parentId ?? ""}\0${(r.childIds || []).join(",")}\0${r.progress?.done ?? ""}/${r.progress?.total ?? ""}\0${(r.relatedIds || []).join(",")}`;
const steadyForm = r => {
  const source = { ...r.source };
  for (const k of VOLATILE_KEYS) delete source[k];
  return stable({ ...r, heads: undefined, source });
};
const volatileForm = r => stable([r.heads, VOLATILE_KEYS.map(k => r.source?.[k] ?? null)]);
const recordChange = (a, b) => (steadyForm(a) !== steadyForm(b) ? "changed" : volatileForm(a) === volatileForm(b) ? "" : "heads");
const sameDocument = (a, b) => a.file === b.file && a.documentKey === b.documentKey && a.policyRevision === b.policyRevision && stable([a.values, a.assignees, a.source]) === stable([b.values, b.assignees, b.source]);
const primaryText = r => r.source.text.split("\n")[(r.source.primaryLine ?? r.source.line) - r.source.line] || "";
const stripMarkers = s => String(s).replace(/[ \t]*<!--\s*orbit-[\s\S]*?-->/g, "").replace(/[ \t]+\^orbit-[\w-]+(?=\s|$)/g, "");
const historyPath = p => typeof p === "string" && (within(p, place("history")) || within(p, place("historyPacks")));
const deltaSize = d => d.changed.length + d.removed.length + (d.headsOnly?.length || 0);
const frozenDelta = d => Object.freeze(Object.fromEntries(Object.entries(d).map(([k, list]) => [k, Object.freeze([...list])])));
const pulledNotes = d => ([d?.added, d?.modified].every(Array.isArray) ? [...d.added, ...d.modified].filter(p => typeof p === "string" && /\.md$/i.test(p)) : null);
const invalidPatch = msg => Object.assign(new Error(msg), { code: "INVALID_ARGUMENT" });
const namesPeople = (raw, aliases = []) => raw.includes("@") || PEOPLE_KEY_RE.test(raw) || aliases.some(a => raw.includes(a));
const memberAliasesOf = members => (members || []).flatMap(m => (Array.isArray(m?.aliases) ? m.aliases : [])).filter(a => typeof a === "string" && a.trim()).map(a => a.trim());

function deepFreeze(v) {
  if (!v || typeof v !== "object" || Object.isFrozen(v)) return v;
  Object.freeze(v);
  for (const k of Object.keys(v)) deepFreeze(v[k]);
  return v;
}

function buildChildMap(records, filter = null) {
  const map = new Map();
  for (const r of records) {
    const pid = r.values?.parentId;
    if (pid && (!filter || filter(pid))) pushMap(map, pid, r);
  }
  return map;
}

function recordsDelta(prev, next, derivedBefore) {
  const changed = [], removed = [], headsOnly = [];
  for (const [id, rec] of next) {
    const before = prev.get(id);
    if (!before) changed.push(id);
    else if (before === rec) { if (derivedBefore.get(rec) !== derivedKey(rec)) changed.push(id); }
    else {
      const ch = recordChange(before, rec);
      if (ch === "changed") changed.push(id);
      else if (ch === "heads") headsOnly.push(id);
    }
  }
  for (const id of prev.keys()) if (!next.has(id)) removed.push(id);
  return { changed, removed, headsOnly };
}

function documentsDelta(prev, next) {
  const changed = [], removed = [];
  for (const [p, doc] of next) {
    const before = prev.get(p);
    if (before !== doc && (!before || !sameDocument(before, doc))) changed.push(p);
  }
  for (const p of prev.keys()) if (!next.has(p)) removed.push(p);
  return { changed, removed };
}

function contentPaths(delta, prev, next) {
  const paths = new Set();
  for (const id of [...delta.changed, ...delta.headsOnly, ...delta.removed]) {
    for (const r of [prev.get(id), next.get(id)]) if (typeof r?.source?.path === "string") paths.add(r.source.path);
  }
  return [...paths];
}

function mergeRecordDeltas(deltas) {
  const changed = new Set(), removed = new Set(), headsOnly = new Set();
  for (const d of deltas) {
    for (const id of d.removed) { changed.delete(id); headsOnly.delete(id); removed.add(id); }
    for (const id of d.changed) { removed.delete(id); headsOnly.delete(id); changed.add(id); }
    for (const id of d.headsOnly) if (!changed.has(id) && !removed.has(id)) headsOnly.add(id);
  }
  return { changed: [...changed], removed: [...removed], headsOnly: [...headsOnly] };
}

function createdKey(r) {
  const at = Date.parse(r?.values?.createdAt || "");
  if (Number.isFinite(at)) return [0, at];
  const rank = Number(r?.values?.rank);
  return Number.isFinite(rank) && Math.abs(rank) >= 1e11 ? [0, Math.abs(rank)] : [1, Number.isFinite(rank) ? rank : 0];
}

function validateTaskPatch(patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch) || Object.keys(patch).some(k => !PATCH_KEYS.has(k))) {
    throw invalidPatch("Unsupported native task field.");
  }
  const checkList = (v, max, fn, msg, uniq = false) => {
    if (v !== undefined && (!Array.isArray(v) || v.length > max || v.some(x => !fn(x)) || (uniq && new Set(v).size !== v.length))) {
      throw invalidPatch(msg);
    }
  };
  const isUuid = id => typeof id === "string" && TASK_ID.test(id);
  checkList(patch.mentions, 100, isUuid, "Link up to 100 distinct mentions.", true);
  checkList(patch.related, 100, isUuid, "Relate up to 100 distinct tasks.", true);
  checkList(patch.links, 20, safeNotePath, "Link up to 20 distinct Markdown notes outside private and archive folders.", true);
  checkList(patch.editors, 100, validLogin, "Invalid editors.");
  checkList(patch.assignees, 100, validLogin, "Invalid assignees.");
  for (const k of ["labels", "blockedBy"]) checkList(patch[k], 100, v => typeof v === "string" && v.length <= 100, INVALID_TEXT[k]);
  for (const k of ["title", "description", "project", "cycle", "due", "decisionId", "note"]) {
    const v = patch[k];
    if (v !== undefined && (typeof v !== "string" || v.length > (k === "description" ? 10000 : 1024) || v.includes("\0"))) {
      throw invalidPatch(INVALID_TEXT[k]);
    }
  }
  if (patch.title !== undefined && (!patch.title.trim() || patch.title.length > 300 || /[\r\n]/.test(patch.title))) {
    throw invalidPatch("Enter a title of 1–300 characters on one line.");
  }
  if (patch.status !== undefined && !STATUSES.includes(patch.status)) throw invalidPatch("Unknown status.");
  if (patch.priority !== undefined && !PRIORITIES.includes(patch.priority)) throw invalidPatch("Unknown priority.");
  if (patch.permission !== undefined && !["team", "participants", "owner"].includes(patch.permission)) throw invalidPatch("Unknown permission.");
  if (patch.parentId !== undefined && patch.parentId !== "" && !TASK_ID.test(patch.parentId)) throw invalidPatch("Invalid parentId.");
  if (patch.assignee !== undefined && patch.assignee !== "" && !validLogin(patch.assignee)) throw invalidPatch("Invalid assignee.");
  if (patch.rank !== undefined && !Number.isFinite(patch.rank)) throw invalidPatch("Invalid rank.");
  if (patch.archived !== undefined && typeof patch.archived !== "boolean") throw invalidPatch("Invalid archived value.");
  if (patch.note && !safePath(patch.note)) throw invalidPatch("Use a safe Markdown related-note path.");
  if (patch.due && (!/^\d{4}-\d\d-\d\d$/.test(patch.due) || Number.isNaN(Date.parse(patch.due)) || new Date(patch.due).toISOString().slice(0, 10) !== patch.due)) {
    throw invalidPatch("Use a valid YYYY-MM-DD due date.");
  }
}

function propertyLines(key, value) {
  try { return serialize({ [key]: value }).split("\n").slice(1, -2); }
  catch { return stringifyYaml({ [key]: value }).trimEnd().split(/\r?\n/); }
}

function matchTopYamlKey(line, key) {
  const m = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|([^\s#'":][^:]*))\s*:/.exec(line);
  if (!m) return false;
  if (m[1] !== undefined) { try { return JSON.parse(`"${m[1]}"`) === key; } catch { return m[1] === key; } }
  return m[2] !== undefined ? m[2].replace(/''/g, "'") === key : m[3].trim() === key;
}

function yamlValueEnd(lines, start) {
  const h = lines[start], rest = h.includes(":") ? h.slice(h.indexOf(":") + 1).trim() : "";
  const block = /^[|>][+-]?\d*(?:\s+#.*)?$/.test(rest);
  const cont = l => /^\s+\S/.test(l) || (!block && /^-\s/.test(l));
  let end = start + 1;
  while (end < lines.length) {
    if (cont(lines[end])) { end++; continue; }
    if (/^\s*$/.test(lines[end])) {
      let look = end + 1;
      while (look < lines.length && /^\s*$/.test(lines[look])) look++;
      if ((look < lines.length && cont(lines[look])) || (block && look >= lines.length)) { end = Math.min(look + 1, lines.length); continue; }
    }
    break;
  }
  return end;
}

function frontmatterBlock(parsed) {
  const open = /^(?:\uFEFF)?---\r?\n/.exec(parsed.prefix)[0], yaml = parsed.frontmatter || "";
  const tail = parsed.prefix.slice(open.length + yaml.length);
  return { open, yaml, tail, dotted: /^(?:\r?\n)?\.\.\./.test(tail) };
}

function patchProperties(raw, changes, options = {}) {
  const parsed = splitFrontmatter(raw, parseYaml), eol = raw.includes("\r\n") ? "\r\n" : "\n";
  if (!parsed.prefix) {
    try { return `${serialize(changes).replace(/\n/g, eol)}${raw}`; }
    catch { return `---${eol}${stringifyYaml(changes).trimEnd().replace(/\r?\n/g, eol)}${eol}---${eol}${raw}`; }
  }
  const block = frontmatterBlock(parsed);
  if (!block.yaml.trim().startsWith("{") && !block.dotted) {
    const planned = planProperties(raw, parsed, block, changes, eol, options);
    if (planned !== null) return planned;
  }
  return editProperties(parsed, block, changes, eol);
}

function planProperties(raw, parsed, block, changes, eol, { path = "", section = null, location = null } = {}) {
  try {
    const std = {}, other = {};
    for (const [k, v] of Object.entries(changes)) (ORDER.includes(k) ? std : other)[k] = v;
    const text = Object.keys(other).length ? editProperties(parsed, block, other, eol) : raw;
    const res = plan(text, { path, section, location, patch: std });
    if (res.refused) return null;
    const after = splitFrontmatter(res.text, parseYaml).properties;
    const touched = new Set(res.changes.filter(c => c.key && !["format", "patch"].includes(c.what)).map(c => c.key));
    for (const k of new Set([...Object.keys(parsed.properties), ...Object.keys(after), ...Object.keys(changes)])) {
      const wanted = has(changes, k) ? changes[k] : parsed.properties[k];
      if (!sameJson(after[k], wanted) && (has(changes, k) || !touched.has(k))) return null;
    }
    return res.text;
  } catch { return null; }
}

function editFlowYaml(yaml, changes) {
  const fields = new Map();
  let i = yaml.indexOf("{") + 1;
  while (i < yaml.length) {
    while (/[\s,]/.test(yaml[i] || "") && i < yaml.length) i++;
    if (yaml[i] === "}") break;
    const key = /^"(?:[^"\\]|\\.)*"\s*:/.exec(yaml.slice(i));
    if (!key) fail("Unsupported flow frontmatter; edit it in the source.");
    const name = JSON.parse(key[0].slice(0, key[0].lastIndexOf(":")).trim());
    i += key[0].length;
    while (/\s/.test(yaml[i] || "") && i < yaml.length) i++;
    const start = i;
    let depth = 0, quoted = false, escaped = false;
    for (; i < yaml.length; i++) {
      const ch = yaml[i];
      if (quoted) { escaped ? (escaped = false) : ch === "\\" ? (escaped = true) : ch === '"' && (quoted = false); continue; }
      if (ch === '"') quoted = true;
      else if (ch === "{" || ch === "[") depth++;
      else if (ch === "}" || ch === "]") { if (!depth) break; depth--; }
      else if (ch === "," && !depth) break;
    }
    if (fields.has(name)) fail("Duplicate frontmatter key; preserve it for review.");
    let end = i;
    while (/\s/.test(yaml[end - 1] || "") && end > start) end--;
    fields.set(name, { start, end });
  }
  const edits = Object.entries(changes).filter(([k]) => fields.has(k))
    .map(([k, v]) => ({ ...fields.get(k), value: JSON.stringify(v) })).sort((a, b) => b.start - a.start);
  for (const e of edits) yaml = yaml.slice(0, e.start) + e.value + yaml.slice(e.end);
  const add = Object.entries(changes).filter(([k]) => !fields.has(k));
  if (add.length) {
    const end = yaml.lastIndexOf("}");
    yaml = `${yaml.slice(0, end)}${fields.size ? "," : ""}${add.map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(",")}${yaml.slice(end)}`;
  }
  return yaml;
}

function editProperties(parsed, block, changes, eol) {
  let yaml = block.yaml;
  if (yaml.trim().startsWith("{")) {
    yaml = editFlowYaml(yaml, changes);
  } else {
    for (const [k, v] of Object.entries(changes)) {
      const lines = yaml ? yaml.split(/\r?\n/) : [];
      const hits = lines.map((line, idx) => (matchTopYamlKey(line, k) ? idx : -1)).filter(idx => idx >= 0);
      if (hits.length > 1) fail("Duplicate frontmatter key; preserve it for review.");
      const replacement = propertyLines(k, v);
      if (!hits.length) {
        const after = lines.findIndex(line => {
          const name = /^([^\s#-][^:]*):/.exec(line)?.[1]?.trim();
          return name !== undefined && propertyRank(name) > propertyRank(k);
        });
        lines.splice(after === -1 ? lines.length : after, 0, ...replacement);
      } else {
        const start = hits[0], end = yamlValueEnd(lines, start);
        const comment = /\s+#.*$/.exec(lines[start]);
        const rhs = lines[start].slice(lines[start].indexOf(":") + 1).trim();
        if (comment && replacement.length === 1 && !/^[|>][+-]?\d*/.test(rhs)) replacement[0] += comment[0];
        lines.splice(start, end - start, ...replacement);
      }
      yaml = lines.join(eol);
    }
  }
  const wanted = { ...parsed.properties, ...changes }, checked = parseYaml(yaml);
  for (const k of new Set([...Object.keys(wanted), ...Object.keys(checked || {})])) {
    if (!sameJson(wanted[k], checked?.[k])) fail("Cannot safely patch this frontmatter; edit the source instead.");
  }
  return `${block.open}${yaml}${block.yaml || !yaml || /^\r?\n/.test(block.tail) ? "" : eol}${block.tail}${parsed.body}`;
}

function createdProperties(input, actor, authorship) {
  const fm = { ...input }, owner = documentOwner(fm), named = has(fm, "Author") || has(fm, "orbit_author");
  delete fm.orbit_author;
  delete fm.orbit_owner;
  if (has(fm, "origin") || has(fm, "orbit_reviewers")) {
    fm.Author = named ? canonicalAuthors(fm) : [];
    if (owner && !has(fm, "Owner")) fm.Owner = owner;
    if (!fm.origin) fm.origin = "agent";
    return fm;
  }
  fm.Author = named ? canonicalAuthors(fm) : [authorship === "operator" ? actor : AGENT_ID];
  if (!has(fm, "Owner")) fm.Owner = owner || actor;
  for (const [k, v] of Object.entries(pageProperties(fm.Owner))) if (!has(fm, k)) fm[k] = v;
  return fm;
}

class WorkspaceService {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    Object.assign(this, {
      version: 1, scope: clone(DEFAULT_SCOPE), records: new Map(), files: new Map(), documents: new Map(), roster: [],
      scopeError: "", scopeLoaded: false, diagnostics: [], running: null, pending: false, disposed: false,
      persisted: null, queue: Promise.resolve(), editQueue: new Map(), personalPaths: new Set(),
      queryCache: null, lastCleanScan: null, rosterMemo: null,
      archivedIds: new Set(), archivedMoves: new Set(), movedPaths: null, deletedIds: new Set(),
      _historyStore: null,
      flushPlan: null, flushing: null, flushes: 0, explained: new Map(),
      baselineTimer: null, pendingBaseline: null, baselineFlush: null,
      revision: 0, recordsRevision: 0, documentsRevision: 0, stateKey: "",
      shown: "", shownQuarantine: "[]", journalSeen: undefined, settled: false,
      recordsLog: [], snapshotCache: null, frozenViews: new WeakMap(), relationRowsShown: new Map(),
      publishedLayout: null, publishedGeneration: null, scanWaitStarted: 0, forcedPaths: new Set(), goneOnDisk: new Set(),
      restored: false, scopeLoading: null, starting: null, listening: false,
      persisting: null, persistQueued: false, persistRetryTimer: null, persistFailures: 0, persistenceIssue: "",
      storeReadyFor: "", writtenParses: new Map(), sourceCacheTimer: null, sourceCacheDirty: false, sourceCacheWrite: null,
      quarantine: new Map(), vaultGeneration: 0, relationMemo: new WeakMap(), projections: new WeakMap(),
      recorded: { archived: new Set(), deleted: new Set() }, packTimer: null, packStarted: false, packResult: null,
      repairTimer: null, movesSeen: 0, parentTitles: null, outdated: new Set(),
    });
    this.firstPublication = new Promise(resolve => { this.firstPublished = resolve; });
  }

  get actor() { return this.plugin.getActor(); }
  get vault() { return this.app.vault; }
  get adapter() { return this.app.vault.adapter; }
  get journal() { return this.plugin.journal; }
  get historyStore() {
    return (this._historyStore ||= new (historyMod().HistoryStore)(this.adapter, {
      cache: this.localFile("history-entries.json"), logger: this.plugin.logger,
    }));
  }
  set historyStore(v) { this._historyStore = v; }
  get unsettled() { return (this._unsettled ||= new (unsettledMod().UnsettledTasks)()); }
  fileAt(p) { return this.vault.getAbstractFileByPath(p); }
  warn(ev, d) { this.plugin.logger?.warn?.(ev, d); }
  localFile(name) { return `${this.plugin.manifest?.dir || `${this.vault.configDir || ".obsidian"}/plugins/orbit-identity`}/${name}`; }
  localHiddenRoots() {
    const roots = [this.vault.configDir || ".obsidian"], dir = String(this.plugin.manifest?.dir || "");
    const first = dir.split("/")[0];
    if (first && first.startsWith(".") && !roots.includes(first)) roots.push(first);
    return roots;
  }
  localIndexPath(actor) { return this.localFile(`index/${actor}.json`); }
  armTimer(field, ms, fn) {
    clearTimeout(this[field]);
    this[field] = setTimeout(() => { this[field] = null; fn(); }, Math.max(0, ms));
    this[field]?.unref?.();
  }
  singleFlight(field, fn) {
    if (!this[field]) {
      const run = fn();
      this[field] = run;
      run.catch(() => { if (this[field] === run) this[field] = null; });
    }
    return this[field];
  }
  recordedOf(path, fm, earlier = null) {
    const doc = readDocument(this.app, path, fm);
    return doc.state === "loading" ? earlier : doc.revision ? doc : null;
  }
  documentPolicyCurrent(path) {
    const indexed = this.documents.get(path), doc = readDocument(this.app, path);
    return Boolean(indexed) && doc.state !== "loading" && doc.revision === indexed.policyRevision;
  }
  documentsChanged(paths = null) {
    if (this.disposed || taskStoreOf(this.app)?.state === "loading") return;
    for (const p of paths || [...this.parsed?.keys() || []].filter(p => !this.documentPolicyCurrent(p))) {
      const namesake = this.records.get(readDocument(this.app, p).documentId)?.source.path;
      for (const page of [p, namesake]) if (page) this.outdated.add(page);
    }
    if (this.outdated.size) this.schedule();
  }
  scanPage(path, raw, members, { yaml = parseYaml, recorded = this.recordedOf(path, splitFrontmatter(raw, yaml).properties), ...hashes } = {}) {
    return scanMarkdown(path, raw, yaml, members, { ...hashes, recorded, taken: id => taskStoreOf(this.app)?.documentIdTaken(id, path) === true });
  }
  members() {
    return this.plugin.getMembers?.() || this.plugin.api?.getMembers?.()
      || [...this.roster, ...this.journal.list("member").map(r => ({ id: r.id, ...r.values }))];
  }
  get openWork() { return (this._openWork ||= new (require("../orbit-core/runtime/open-work").OpenWork)()); }
  busy() { return Boolean(this._openWork?.busy); }
  enqueue(op) { const res = this.queue.then(op); this.queue = res.catch(() => {}); return this.openWork.track(res); }
  queueEdit(path, op) {
    const res = (this.editQueue.get(path) || Promise.resolve()).then(op), tail = res.catch(() => {});
    this.editQueue.set(path, tail);
    tail.finally(() => { if (this.editQueue.get(path) === tail) this.editQueue.delete(path); });
    return this.openWork.track(res);
  }
  queueEdits(paths, op) {
    const ordered = [...new Set(paths.filter(Boolean))].sort();
    const next = i => (i >= ordered.length ? op() : this.queueEdit(ordered[i], () => next(i + 1)));
    return next(0);
  }
  async readyAccess() { await this.plugin.access?.ready?.(); }
  accessDoc(source) {
    if (!source?.values) return undefined;
    const v = source.values;
    return {
      boardKind: source.source?.boardKind || "",
      owner: v.owner || "", permission: v.permission || "team",
      editors: Array.isArray(v.editors) ? v.editors : [],
      assignees: Array.isArray(source.assignees) ? source.assignees : (Array.isArray(v.assignees) ? v.assignees : []),
      ...(source.state ? { state: source.state } : {}),
    };
  }
  accessVerdict(action, path, { doc, to, actor = this.actor } = {}) {
    const host = this.plugin.access;
    return typeof host?.can === "function" ? host.can(action, path, { actor, ...(to !== undefined ? { to } : {}), ...(doc !== undefined ? { doc } : {}) }) : null;
  }
  accessDenied(v) { return Boolean(v && !v.ok && (v.enforced || ["loading", "protected", "manage", "unknown"].includes(v.reason))); }
  assertAccess(action, path, opts = {}) {
    if (typeof this.plugin.access?.assert === "function") return this.plugin.access.assert(action, path, opts);
    const v = this.accessVerdict(action, path, opts);
    if (!this.accessDenied(v)) return;
    const host = this.plugin.access, owners = Array.isArray(v.owners) && v.owners.length ? ` (${v.owners.map(id => `@${id}`).join(", ")})` : "";
    fail(typeof host?.refusalText === "function" ? host.refusalText(v, action, path) : t("Access rules restrict {action} on {path}{owners}.", { action, path, owners }));
  }
  assertEditDoc(path, doc, actor = this.actor) { this.assertAccess("edit", path, { doc: this.accessDoc(doc), actor }); }
  allowedSource(path) {
    if (!inScope(path, this.scope) && !(safePath(path) && this.personalPaths.has(path) && !this.scope.excludedFolders.some(f => within(path, f)))) return false;
    try { this.plugin.validateNotePath(path); return true; } catch { return false; }
  }
  get(id) { const r = this.records.get(id); return r ? this.view(r) : null; }
  list() { return [...this.records.values()].map(r => this.view(r)); }
  has(id) { return this.records.has(id); }
  get size() { return this.records.size; }
  quarantined() { return [...this.quarantine].map(([path, e]) => ({ path, message: e.message, since: e.since })); }
  setAside() { return [...this.quarantine].map(([path, e]) => ({ path, stage: e.stage, message: e.message, line: e.line ?? null, since: e.since })); }
  recheck(paths = [...this.quarantine.keys()]) {
    for (const p of paths) if (typeof p === "string") this.forcedPaths.add(p);
    return this.scan();
  }

  snapshot() {
    const rev = this.recordsRevision;
    if (this.snapshotCache?.revision === rev && this.snapshotCache.records === this.records) return this.snapshotCache.snapshot;
    const views = [], byId = new Map();
    for (const r of this.records.values()) { const v = this.frozenView(r); views.push(v); byId.set(r.id, v); }
    const snapshot = Object.freeze({
      revision: rev, size: views.length, restored: this.restored, records: Object.freeze(views),
      get: id => byId.get(id) || null, has: id => byId.has(id), changes: since => this.recordsChanges(since, rev),
    });
    this.snapshotCache = { revision: rev, records: this.records, snapshot };
    return snapshot;
  }
  frozenView(rec) {
    const moved = this.relations(rec), relationKey = moved ? stable([moved.links, moved.note]) : "", derived = derivedKey(rec);
    const cached = this.frozenViews.get(rec);
    if (cached && cached.relationKey === relationKey && cached.derived === derived) return cached.view;
    const view = deepFreeze(this.view(rec));
    this.frozenViews.set(rec, { relationKey, derived, view });
    return view;
  }
  recordsChanges(since, upTo = this.recordsRevision) {
    if (!Number.isInteger(since) || since > upTo) return null;
    if (since === upTo) return { changed: [], removed: [], headsOnly: [] };
    const entries = this.recordsLog.filter(e => e.revision > since && e.revision <= upTo);
    return entries.length === upTo - since && !entries.some(e => e.delta === null) ? mergeRecordDeltas(entries.map(e => e.delta)) : null;
  }
  whenPublished() { return this.firstPublication; }

  publish({ records, documents, paths, archived = false, restored = false, verified = false } = {}) {
    const quarantine = this.quarantined(), qKey = stable(quarantine.map(e => [e.path, e.message]));
    const shown = stable([qKey, this.diagnostics, this.persistenceIssue]);
    const recMoved = records === null || Boolean(records && deltaSize(records));
    const docMoved = documents === null || Boolean(documents && deltaSize(documents));
    const qMoved = qKey !== this.shownQuarantine;
    if (!recMoved && !docMoved && !archived && !restored && !verified && shown === this.shown) return false;
    this.shown = shown;
    this.shownQuarantine = qKey;
    if (recMoved || qMoved) {
      this.recordsRevision++;
      this.recordsLog.push({ revision: this.recordsRevision, delta: records === null ? null : records || EMPTY_RECORDS });
      if (this.recordsLog.length > 64) this.recordsLog.splice(0, this.recordsLog.length - 64);
    }
    if (docMoved) this.documentsRevision++;
    this.revision++;
    const payload = Object.freeze({
      revision: this.revision, recordsRevision: this.recordsRevision, documentsRevision: this.documentsRevision,
      records: records === null ? null : frozenDelta(records || EMPTY_RECORDS),
      documents: documents === null ? null : frozenDelta(documents || EMPTY_DOCS),
      quarantine: Object.freeze(quarantine.map(e => Object.freeze(e))),
      diagnostics: Object.freeze([...this.diagnostics]),
      persistence: this.persistenceIssue, archived, restored,
    });
    this.firstPublished();
    this.app.workspace.trigger("orbit-workspace:changed", payload);
    this.announce(
      records === null ? null : recMoved ? paths || [] : [],
      documents === null ? null : docMoved ? [...documents.changed, ...documents.removed] : [],
    );
    return true;
  }
  announce(contentChanged, metadataChanged) {
    const bus = this.app[CHANGE_BUS_KEY];
    if (typeof bus?.publish !== "function") return;
    if (contentChanged !== null && !contentChanged.length && metadataChanged !== null && !metadataChanged.length) return;
    try {
      if (contentChanged === null || contentChanged.length) bus.publish("vault.content", { paths: contentChanged });
      if (metadataChanged === null || metadataChanged.length) bus.publish("vault.metadata", { paths: metadataChanged });
    } catch (e) { this.warn("workspace.announce-failed", { error: errName(e) }); }
  }

  follow(path, hint = null) {
    if (typeof path !== "string" || !path) return path;
    const { moves } = this.plugin;
    let found = { state: "unread" };
    try { found = moves?.whereabouts?.(path) || { state: "unseen" }; } catch {}
    const base = v => v.split("/").at(-1), isRewritten = hint?.path && hint.target !== path && base(hint.path) === base(path) && !this.fileAt(path) && this.fileAt(hint.path);
    const next = found.state === "unseen" ? isRewritten && !moves?.isReused?.(hint.path) && hint.path : found.state !== "split" && found.at;
    return next && next !== path && safeNotePath(next) && !archivedPath(next, this.app) ? next : path;
  }
  metaHints(text, sourcePath) {
    const line = String(text || "").split(/\r?\n/).find(row => /<!-- orbit-meta -->\s*$/.test(row));
    const start = line ? line.indexOf("文档：") : -1;
    if (start < 0 || typeof this.app.metadataCache?.getFirstLinkpathDest !== "function") return [];
    const paths = [], pat = /\s*(?:·\s*)?\[(?:\\.|[^\]\\])*\]\((<[^>\r\n]*>|[^)\s]*)\)/y;
    pat.lastIndex = start + "文档：".length;
    for (let m; (m = pat.exec(line));) {
      let target = (m[1].startsWith("<") ? m[1].slice(1, -1) : m[1]).split("#")[0];
      try { target = decodeURIComponent(target); } catch {}
      const named = personalMod().linkedNotePath(target, sourcePath);
      let file = null;
      try { file = target ? this.app.metadataCache.getFirstLinkpathDest(target, sourcePath) : null; } catch { file = null; }
      paths.push({ target: named, path: typeof file?.path === "string" && (named === target || file.path === named) ? file.path : "" });
    }
    return paths;
  }
  async movesRead() {
    try { return await this.plugin.moves?.current?.() !== false; } catch { return false; }
  }
  followedLinks(links, hints = []) {
    const stored = new Map();
    links.forEach((p, i) => pushMap(stored, this.follow(p, hints.length === links.length ? hints[i] : null), p));
    return stored;
  }
  followLinks(links, hints = []) { return [...this.followedLinks(links, hints).keys()]; }
  placesKey() { return `${this.movesSeen}:${this.plugin.moves?.turn}:${this.vaultGeneration}`; }
  relations(rec) {
    const v = rec?.values, hasLinks = Array.isArray(v?.links) && v.links.length > 0;
    const hasNote = typeof v?.note === "string" && v.note !== "" && v.note !== rec.source?.path;
    if (!hasLinks && !hasNote) return null;
    const key = this.placesKey(), cached = this.relationMemo.get(rec);
    if (cached?.key === key) return cached;
    const hints = hasLinks && rec.source?.personal ? this.metaHints(rec.source.text, rec.source.path) : [], stored = hasLinks ? this.followedLinks(v.links, hints) : new Map();
    const moved = [...stored].filter(([shown, paths]) => paths.length > 1 || paths[0] !== shown);
    const found = { key, links: hasLinks ? [...stored.keys()] : null, movedLinks: moved.length ? Object.fromEntries(moved) : null, note: hasNote ? this.follow(v.note) : null };
    this.relationMemo.set(rec, found);
    return found;
  }
  view(rec) {
    const copy = clone(rec), moved = this.relations(rec);
    if (moved?.links) copy.values.links = [...moved.links];
    if (moved?.movedLinks) copy.movedLinks = clone(moved.movedLinks);
    if (moved?.note) copy.values.note = moved.note;
    return copy;
  }
  relationRows() {
    const rows = new Map();
    for (const r of this.records.values()) { const m = this.relations(r); if (m) rows.set(r.id, stable([m.links, m.note])); }
    return rows;
  }
  relationChanges() {
    const rows = this.relationRows(), changed = [];
    for (const [id, row] of rows) if (this.relationRowsShown.get(id) !== row) changed.push(id);
    for (const id of this.relationRowsShown.keys()) if (!rows.has(id) && this.records.has(id)) changed.push(id);
    this.relationRowsShown = rows;
    return changed;
  }
  projection(rec) {
    const note = rec?.values?.note, moving = typeof note === "string" && note !== "" && note !== rec.source?.path;
    const key = moving ? this.placesKey() : "", cached = this.projections.get(rec);
    if (cached?.key === key) return cached;
    const item = clone(historyMod().observedItem(rec));
    if (moving && item.values) item.values.note = this.follow(note);
    const found = { key, item, text: stable(item) };
    this.projections.set(rec, found);
    return found;
  }
  quarantinedPersistedIds() {
    const ids = new Set();
    if (!this.quarantine.size || !Array.isArray(this.persisted?.items)) return ids;
    for (const item of this.persisted.items) {
      if (typeof item?.id === "string" && item?.source?.path && this.quarantine.has(item.source.path)) ids.add(item.id);
    }
    return ids;
  }
  hasQuarantinedTaskSource() {
    const { isPersonalTaskPath } = personalMod();
    for (const p of this.quarantine.keys()) if (isPersonalTaskPath(p) || within(p, place("tasks"))) return true;
    return false;
  }
  isStaleRelated(refId, ownerId = "") {
    if (typeof refId !== "string" || !refId || refId === ownerId) return true;
    return this.deletedIds.has(refId) || this.archivedIds.has(refId) || Boolean(this.records.get(refId)?.values?.archived);
  }
  staleRelations(data, hints = []) {
    const patch = {};
    if (Array.isArray(data?.links) && data.links.length) {
      const links = this.followLinks(data.links, hints);
      if (stable(links) !== stable(data.links)) patch.links = links;
    }
    if (typeof data?.note === "string" && data.note) {
      const note = this.follow(data.note);
      if (note !== data.note && safePath(note)) patch.note = note;
    }
    if (Array.isArray(data?.related) && data.related.length) {
      const seen = new Set(), kept = [];
      for (const refId of data.related) if (!seen.has(refId) && !this.isStaleRelated(refId, data.id || "")) { seen.add(refId); kept.push(refId); }
      if (stable(kept) !== stable(data.related)) patch.related = kept;
    }
    return Object.keys(patch).length ? patch : null;
  }

  ensureQueryIndex() {
    const c = this.queryCache;
    if (c && c.recordsRef === this.records && c.recordsSize === this.records.size && c.recordsRevision === this.recordsRevision) return c;
    const rawAll = [...this.records.values()];
    const sorted = rawAll.map((record, index) => ({ record, index, key: createdKey(record), searchLower: `${record.values.title} ${record.source.path}`.toLowerCase() }))
      .sort((a, b) => a.key[0] - b.key[0] || b.key[1] - a.key[1] || a.index - b.index);
    const byStatus = new Map(), byKind = new Map();
    for (const entry of sorted) { pushMap(byStatus, entry.record.values.status, entry); pushMap(byKind, entry.record.nativeKind, entry); }
    return (this.queryCache = {
      recordsRef: this.records, recordsSize: this.records.size, recordsRevision: this.recordsRevision,
      rawAll, sorted, byStatus, byKind, converted: null, assignedByWho: new Map(),
    });
  }
  query({ member = "", status = "", kind = "", text = "", includeArchived = false } = {}) {
    const who = member === "@me" ? this.actor : member;
    if (member && !who) return [];
    const idx = this.ensureQueryIndex();
    const sList = status ? idx.byStatus.get(status) || [] : null, kList = kind ? idx.byKind.get(kind) || [] : null;
    const candidates = sList && kList ? (sList.length <= kList.length ? sList : kList) : sList || kList || idx.sorted;
    if (!candidates.length) return [];
    let ctx = null;
    if (member) {
      const rel = relevanceMod();
      idx.converted ||= rel.convertedMentions(idx.rawAll);
      let assigned = idx.assignedByWho.get(who);
      if (!assigned) idx.assignedByWho.set(who, (assigned = rel.assignedDocuments(idx.rawAll, who)));
      ctx = { converted: idx.converted, assignedDocuments: assigned, broadcast: false };
    }
    const needle = text ? text.toLowerCase() : "", out = [];
    const relFn = member ? relevanceMod().relatedTo : null;
    for (const entry of candidates) {
      const r = entry.record;
      if ((status && r.values.status !== status) || (kind && r.nativeKind !== kind) || (!includeArchived && r.values.archived)) continue;
      if ((needle && !entry.searchLower.includes(needle)) || (relFn && !relFn(r, who, ctx))) continue;
      const item = this.view(r);
      if (item.source?.documentHash) item.source.policyRevision = this.parsed?.get(item.source.path)?.recorded?.revision || "";
      out.push(item);
    }
    return out;
  }

  start() { return this.singleFlight("starting", () => this.startOnce()); }
  restore() { return this.singleFlight("restoring", () => this.restoreOnce()); }
  async restoreOnce() {
    if (this.scopeLoading) await this.scopeLoading.catch(() => {});
    if (!this.scopeLoaded) await this.loadScope();
    return this.restoreSources();
  }
  async startOnce() {
    this.startRequested = true;
    this.listen();
    await this.restore();
    if (this.actor) {
      try { await this.ensureStore(); await this.mirrorLegacy(); }
      catch (e) { this.warn("workspace.store-check-failed", { error: e?.message || "Error" }); }
    }
    void this.loadArchived();
    this.documentsChanged();
    await this.scan();
    this.schedulePacking();
  }
  listen() {
    if (this.listening) return;
    this.listening = true;
    const onScope = () => { void this.loadScope().then(() => this.schedule()).catch(e => this.fail(e)); };
    const reg = ev => this.plugin.registerEvent(ev);
    reg(this.vault.on("create", f => {
      this.vaultChanged(f.path, f);
      if (f.path === place("scope")) return onScope();
      if (this.allowedSource(f.path)) this.schedule();
    }));
    reg(this.vault.on("modify", f => {
      if (historyPath(f.path)) this.historyStore.invalidate?.(f.path);
      this.boardFileChanged(f.path);
      if (f.path === place("scope")) return onScope();
      if (this.allowedSource(f.path) || f.path === this.scope.rosterSource) this.schedule();
    }));
    reg(this.vault.on("delete", f => {
      this.vaultChanged(f.path, f, { removed: true });
      this.storeEntryRemoved(f.path, f);
      if (f.path === place("scope")) {
        this.scopeLoaded = false;
        this.scopeError = "Shared scope settings were removed. Restore and review them before scanning.";
        this.fail(new Error(this.scopeError));
        return;
      }
      if (this.dropSource(f.path, "", f) || this.allowedSource(f.path)) this.schedule();
    }));
    reg(this.vault.on("rename", (f, oldPath) => {
      this.vaultChanged(f.path, f);
      this.vaultChanged(oldPath, f);
      this.storeEntryRemoved(oldPath, f);
      if (oldPath === place("scope") || f.path === place("scope")) return onScope();
      if (hiddenPath(oldPath) && hiddenPath(f.path)) return;
      if ((!this.couldHoldSources(f.path, f) && !this.couldHoldSources(oldPath, f)) || (inStore(oldPath) && inStore(f.path))) return;
      if (validLogin(this.actor)) this.scheduleRepair();
      if (this.allowedSource(Array.isArray(f.children) ? `${f.path}/orbit-scope-probe.md` : f.path)) { this.schedule(); return; }
      if (this.dropSource(oldPath, f.path, f)) this.schedule();
    }));
    reg(this.app.workspace.on("orbit-sync:pulling", d => { if (!this.disposed) this.unsettled.pullBegins(pulledNotes(d)); }));
    reg(this.app.workspace.on("orbit-sync:pulled", d => this.pulled(d)));
    reg(this.app.workspace.on(DOCUMENTS_CHANGED, d => this.documentsChanged(d?.paths)));
    reg(this.app.workspace.on("orbit-identity:lifecycle", () => { if (!this.disposed) this.schedule(); }));
    reg(this.app.workspace.on("orbit-moves:changed", () => {
      if (this.disposed) return;
      this.movesSeen++;
      const changed = this.relationChanges();
      if (changed.length) {
        this.publish({
          records: { changed, removed: [], headsOnly: [] },
          paths: [...new Set(changed.map(id => this.records.get(id)?.source?.path).filter(Boolean))],
        });
      }
      if (validLogin(this.actor)) this.scheduleRepair();
    }));
  }
  pulled(detail) {
    if (this.disposed || !detail || typeof detail !== "object") return;
    const notes = pulledNotes(detail);
    this.unsettled.pullEnds(notes, { failed: notes?.length === 0 && Boolean(detail.after) && detail.after === detail.before });
    const pick = keys => keys.flatMap(k => (Array.isArray(detail[k]) ? detail[k] : []));
    const allPaths = pick(["added", "modified", "deleted", "changed"]);
    if (allPaths.some(historyPath)) this.historyStore.invalidate?.();
    const named = pick(["added", "modified", "deleted"]).filter(p => typeof p === "string" && /\.md$/i.test(p));
    if (!named.length) return;
    for (const p of named) this.forcedPaths.add(p);
    this.scanNow();
  }
  couldHoldSources(p, f = null) {
    const name = String(p).slice(String(p).lastIndexOf("/") + 1);
    return Array.isArray(f?.children) || /\.md$/i.test(name) || (typeof f?.extension !== "string" && !name.includes("."));
  }
  vaultChanged(p, f = null, { removed = false } = {}) {
    if (typeof p === "string" && !inStore(p) && !hiddenPath(p) && this.couldHoldSources(p, f)) this.vaultGeneration++;
    if (historyPath(p)) { if (removed) this.historyStore.invalidate?.(); else this.historyStore.invalidate?.(p); }
    this.boardFileChanged(p);
  }
  storeEntryRemoved(p, f = null) {
    if (typeof p !== "string" || !inStore(p)) return;
    if (Array.isArray(f?.children) || /(^|\/)README\.md$/i.test(p) || !p.slice(p.lastIndexOf("/") + 1).includes(".")) this.storeReadyFor = "";
  }
  dropSource(oldPath, newPath = "", file = null) {
    if (typeof oldPath !== "string" || !oldPath || hiddenPath(oldPath) || !this.couldHoldSources(oldPath, file)) return false;
    const gone = p => within(p, oldPath);
    this.movedPaths?.add(oldPath);
    const paths = [...new Set([...this.files.keys(), ...this.documents.keys()])].filter(gone);
    const ids = [...this.records.values()].filter(r => gone(r.source.path)).map(r => r.id);
    if (!paths.length && !ids.length) return false;
    if (newPath && archivedPath(newPath, this.app)) {
      for (const p of paths) this.archivedMoves.add(p);
      for (const id of ids) this.archivedIds.add(id);
    }
    const dropped = new Map(ids.map(id => [id, this.records.get(id)])), derivedBefore = new Map();
    for (const r of this.records.values()) if (!dropped.has(r.id)) derivedBefore.set(r, derivedKey(r));
    for (const id of ids) this.records.delete(id);
    for (const p of paths) { this.files.delete(p); this.documents.delete(p); }
    for (const p of [...this.quarantine.keys()]) if (gone(p)) this.quarantine.delete(p);
    linkChildren([...this.records.values()]);
    for (const r of this.records.values()) if (Array.isArray(r.relatedIds) && r.relatedIds.length) {
      r.relatedIds = r.relatedIds.filter(ref => !this.isStaleRelated(ref));
    }
    this.stateKey = "";
    this.lastCleanScan = null;
    this.queryCache = null;
    const delta = { changed: [...derivedBefore].filter(([r, k]) => derivedKey(r) !== k).map(([r]) => r.id), removed: ids, headsOnly: [] };
    this.publish({ records: delta, documents: { changed: [], removed: paths }, paths: contentPaths(delta, dropped, this.records) });
    return true;
  }
  movedToArchive(path) {
    if (typeof path !== "string" || !path || this.fileAt(path)) return false;
    if (this.archivedMoves.has(path)) return true;
    for (const root of this.vault.getRoot?.()?.children || []) {
      if (!Array.isArray(root.children) || !archivedPath(root.path, this.app)) continue;
      if (this.fileAt(`${root.path}/${path}`) || root.children.some(b => Array.isArray(b.children) && this.fileAt(`${b.path}/${path}`))) return true;
    }
    return false;
  }
  sourceDeleted(path) {
    if (typeof path !== "string" || !path || this.fileAt(path)) return false;
    try { return (this.plugin.lifecycle || this.plugin.api?.documentLifecycle)?.status?.(path)?.state === "deleted"; } catch { return false; }
  }
  async loadArchived() {
    try {
      const { archived, deleted } = await this.historyStore.removedItems();
      if (this.disposed) return;
      let added = false;
      for (const [ids, known, live] of [[archived, this.recorded.archived, null], [deleted, this.recorded.deleted, this.deletedIds]]) {
        for (const id of ids) {
          if (this.records.has(id)) continue;
          known.add(id);
          live?.add(id);
          if (!this.archivedIds.has(id)) { this.archivedIds.add(id); added = true; }
        }
      }
      if (added && this.stateKey) this.publish({ archived: true });
    } catch (e) { this.warn("history.removed-items-failed", { error: errName(e) }); }
  }
  fail(err) { this.diagnostics = [err.message]; this.publish(); }
  schedule() {
    if (this.disposed) return;
    const now = Date.now();
    if (!this.timer) this.scanWaitStarted = now;
    this.armTimer("timer", Math.min(900, this.scanWaitStarted + 2000 - now), () => {
      this.scanWaitStarted = 0;
      void this.scan().catch(e => this.fail(e));
    });
  }
  scanNow() {
    if (this.disposed) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.scanWaitStarted = 0;
    void this.scan().catch(e => this.fail(e));
  }
  loadScope() {
    const load = (this.scopeLoading || Promise.resolve()).catch(() => {}).then(() => this.readScope());
    const settle = () => { if (this.scopeLoading === load) this.scopeLoading = null; };
    this.scopeLoading = load;
    load.then(settle, settle);
    return load;
  }
  async readScope() {
    if (!this.scopeLoaded) this.scopeError = "Shared scope is being validated; wait before scanning or writing.";
    try {
      const p = place("scope"), adapter = this.adapter;
      assertPhysicalPath(adapter.getBasePath?.(), p);
      const exists = await adapter.exists(p);
      if (!exists && this.scopeConfigured) fail("Settings disappeared. Restore the reviewed scope.");
      const next = exists ? validateScope(JSON.parse(await adapter.read(p))) : clone(DEFAULT_SCOPE);
      const moved = !sameJson(this.scope, next), recovered = !this.scopeLoaded;
      Object.assign(this, { scope: next, scopeConfigured: exists, scopeLoaded: true, scopeError: "" });
      if (moved || recovered) this.scopeLoad = (this.scopeLoad || 0) + 1;
      if (moved) this.app.workspace.trigger("orbit-reviews:changed");
    } catch (e) {
      this.scopeLoaded = false;
      this.scopeLoad = (this.scopeLoad || 0) + 1;
      this.scopeError = `Shared scope is invalid: ${e.message}`;
      this.fail(new Error(this.scopeError));
      fail(this.scopeError);
    }
  }
  async configure(scope, { expected } = {}) {
    const actor = this.actor;
    await this.enqueue(async () => {
      await this.ensureStore();
      const p = place("scope"), adapter = this.adapter, file = this.fileAt(p);
      assertPhysicalPath(adapter.getBasePath?.(), p);
      const update = text => {
        this.assertActor(actor);
        const raw = text === undefined ? this.scope : JSON.parse(text);
        const current = validateScope(raw);
        if (expected && Object.keys(scope).some(key => !sameJson(current[key], expected[key]))) {
          fail("The scan scope changed elsewhere. Your input is still here; reopen the dialog to review the new settings.");
        }
        const next = validateScope({ ...current, ...scope });
        if (text !== undefined && sameJson(current, next)) return text;
        const result = text === undefined ? next : { ...raw };
        for (const key of Object.keys(next)) if (Object.hasOwn(scope, key)) result[key] = next[key];
        return `${JSON.stringify(result, null, 2)}\n`;
      };
      if (file instanceof TFile) await this.vault.process(file, update);
      else {
        if (this.scopeConfigured || await adapter.exists(p)) fail("Settings disappeared. Restore the reviewed scope.");
        await this.vault.create(p, update());
      }
    });
    await this.loadScope();
    await this.scan();
    return clone(this.scope);
  }
  async ensureFolder(path) {
    const adapter = this.adapter;
    assertPhysicalPath(adapter.getBasePath?.(), `${path}/probe.md`);
    let prefix = "";
    for (const part of path.split("/")) {
      prefix = prefix ? `${prefix}/${part}` : part;
      if (!await adapter.exists(prefix)) {
        try { await this.vault.createFolder(prefix); } catch (e) { if (!await adapter.exists(prefix)) throw e; }
      }
    }
  }
  async ensureStore() {
    this.assertWrite();
    const layout = currentLayout(), root = storeRoot(), ready = `${layout}\0${root}`;
    if (this.storeReadyFor === ready) return;
    const { storeReadme, readmeFolders } = storePagesMod();
    for (const folder of readmeFolders(layout)) {
      await this.ensureFolder(folder);
      const p = `${folder}/README.md`;
      if (folder === root && !await this.adapter.exists(p)) {
        await this.vault.create(p, `${serialize({ added: todayIso(), updated: todayIso() })}\n${storeReadme(layout, root, folder)}`);
      }
    }
    this.storeReadyFor = ready;
  }
  async mirrorLegacy() {
    this.assertWrite();
    const adapter = this.adapter;
    if (!await adapter.exists(LEGACY_ROOT)) return;
    await this.journal.load();
    this.assertWrite();
    for (const oldPath of (await adapter.list(LEGACY_ROOT)).files.filter(p => /\/[0-9a-f-]{36}\.json$/.test(p))) {
      assertPhysicalPath(adapter.getBasePath?.(), oldPath, { allowHiddenRoots: [".orbit-collab"] });
      const raw = await adapter.read(oldPath);
      let at = "";
      try { at = JSON.parse(raw).at; } catch {}
      const name = oldPath.split("/").at(-1);
      const target = currentLayout() === 2 ? eventPath({ id: name.slice(0, -5), at }) : `${place("events")}/${name}`;
      if (await adapter.exists(target)) {
        if (await adapter.read(target) !== raw) fail("Agent and legacy event copies differ; keep both and review.");
      } else {
        await this.ensureFolder(target.slice(0, target.lastIndexOf("/")));
        await adapter.write(target, raw);
      }
    }
    await this.journal.load();
  }
  assertWrite() {
    if (this.plugin.storeMoving) fail("Orbit is moving its shared records to the new store layout. Try again in a moment.", "NOT_READY");
    if (this.plugin.settingsTrusted === false) fail("Local exclusions are unavailable; repair settings before writing.", "NOT_READY");
    if (this.scopeError) fail(this.scopeError, "NOT_READY");
    if (this.disposed || this.plugin.disposed || !validLogin(this.actor)) fail("Refresh your Git identity before writing collaboration data.", "NOT_READY");
    if (this.journal.errors().length) fail("Resolve journal diagnostics before writing.", "NOT_READY");
  }
  scan() {
    if (this.disposed || this.plugin.storeMoving) return Promise.resolve();
    if (this.running) { this.pending = true; return this.running; }
    this.running = (async () => {
      do { this.pending = false; await this.scanOnce(); if (!this.pending) await this.settleTasks(); } while (this.pending && !this.disposed);
    })().catch(e => { this.fail(e); throw e; }).finally(() => { this.running = null; });
    return this.running;
  }
  async syncRoster() {
    if (!this.scope.rosterSource) { this.roster = []; this.rosterMemo = null; return; }
    const p = this.scope.rosterSource;
    if (!safePath(p)) fail("Unsafe roster source.");
    this.plugin.validateNotePath(p);
    const file = this.fileAt(p);
    if (!(file instanceof TFile) || file.stat.size > 1048576) fail("Roster source is missing or too large.");
    const fStamp = stampOf(file.stat, true), rStamp = fStamp ? `${p}\0${fStamp}\0${this.actor || ""}\0${currentLayout()}` : null;
    if (rStamp && this.rosterMemo?.stamp === rStamp) {
      const mp = this.actor ? place("members") : "";
      if (!mp || await this.adapter.exists(mp)) { this.roster = this.rosterMemo.roster; return; }
    }
    const raw = await this.vault.read(file);
    if (hasConflictMarkers(raw)) fail("Resolve roster source conflicts before refreshing members.");
    const members = new Map();
    for (const m of raw.matchAll(/^\|\s*`([A-Za-z0-9-]+)`\s*\|/gm)) {
      const id = m[1].toLowerCase();
      if (validLogin(id)) members.set(id, { id, label: m[1], source: "roster" });
    }
    if (!members.size) fail("Roster contains no table rows with a backtick-quoted GitHub login in the first column.");
    this.roster = [...members.values()].sort((a, b) => a.id.localeCompare(b.id));
    if (this.actor) {
      await this.ensureStore();
      const target = place("members"), adapter = this.adapter;
      assertPhysicalPath(adapter.getBasePath?.(), target);
      const next = `${JSON.stringify({ schema: 1, source: p, sourceHash: digest(raw), members: this.roster }, null, 2)}\n`;
      const prev = await adapter.exists(target) ? await adapter.read(target) : null;
      if (prev) JSON.parse(prev);
      if (prev !== next) await adapter.write(target, next);
    }
    if (rStamp) this.rosterMemo = { stamp: rStamp, roster: this.roster };
  }
  async scanOnce() {
    const span = this.plugin.logger?.span?.("workspace.scan");
    try { return await this.scanSources(); }
    catch (e) { this.warn("workspace.scan-failed", { error: e?.message }); throw e; }
    finally { span?.end({ files: this.files.size, items: this.records.size, quarantined: this.quarantine.size }); }
  }

  async scanSources() {
    if (this.scopeLoading) await this.scopeLoading.catch(() => {});
    if (this.scopeError) fail(this.scopeError);
    if (this.plugin.settingsTrusted === false) fail("Local exclusions are unavailable; scanning is stopped.");
    const generation = this.scopeLoad || 0;
    const scopeChanged = () => Boolean(this.scopeError) || generation !== (this.scopeLoad || 0);
    const checkScope = () => { if (scopeChanged()) fail(this.scopeError || "Watched scope changed during scanning. Refresh before continuing."); };
    const moved = this.movedPaths = new Set(), left = p => [...moved].some(pre => within(p, pre)), landed = this.unsettled.landed();
    await this.syncRoster();
    checkScope();
    const sourceFiles = this.vault.getMarkdownFiles().filter(f => this.allowedSource(f.path));
    if (sourceFiles.length > this.scope.maxFiles) fail("Watched scope exceeds 5000 notes. Narrow the folders before scanning.");
    const { isPersonalTaskPath, isLiveTaskPath, isRolledTaskPath } = personalMod();
    this.orderSources(sourceFiles, p => (isLiveTaskPath(p) ? 0 : isRolledTaskPath(p) ? 2 : 1));
    const members = this.members(), aliases = memberAliasesOf(members), context = this.parseContext(members), layout = this.layoutContext();
    const parsed = this.parsed ||= new Map(), fits = p => p?.context === context || p?.context === layout;
    const listedPaths = new Set(sourceFiles.map(f => f.path)), forced = new Set(this.forcedPaths), goneBefore = this.goneOnDisk;
    this.goneOnDisk = new Set();
    let parseChanged = false, rescan = false;
    const leftOnDisk = p => { moved.add(p); this.goneOnDisk.add(p); if (!goneBefore.has(p)) rescan = true; };
    for (const p of [...parsed.keys()]) if (!listedPaths.has(p)) { parsed.delete(p); parseChanged = true; }
    for (const paths of [this.writtenParses, this.outdated]) for (const p of [...paths.keys()]) if (!listedPaths.has(p)) paths.delete(p);
    const results = new Array(sourceFiles.length), failed = new Map(), misses = [];
    for (let index = 0; index < sourceFiles.length; index++) {
      if (this.disposed) return;
      checkScope();
      const file = sourceFiles[index], listed = file.path;
      try {
        if (file.stat.size > this.scope.maxFileBytes) fail("Source exceeds 1 MiB; narrow or split it.");
        const p = file.path, stamp = stampOf(file.stat, true), earlier = parsed.get(p) || null;
        const hit = stamp && earlier?.stamp === stamp && earlier.document.file === file && fits(earlier) && !forced.has(p) && !this.outdated.has(p);
        if (!hit) { parsed.delete(p); misses.push({ index, file, path: p, listed, stamp, earlier }); }
        else {
          if (this.fileAt(p) !== file) fail("Source moved or was replaced during scanning; refresh the scope.");
          if (isPersonalTaskPath(p)) this.personalPaths.add(p);
          results[index] = { path: p, parse: earlier };
        }
      } catch (e) {
        if (scopeChanged()) throw e;
        parsed.delete(listed);
        if (!this.fileAt(listed)) leftOnDisk(listed);
        else if (!left(listed)) failed.set(listed, { stage: "parse", message: e.message, line: e.line ?? null });
      }
    }
    for (let at = 0; at < misses.length; at += 24) {
      if (this.disposed) return;
      checkScope();
      let scopeErr = null;
      await Promise.all(misses.slice(at, at + 24).map(async ({ index, file, path: p, listed, stamp, earlier }) => {
        try {
          const raw = await this.vault.read(file);
          checkScope();
          if (file.path !== p || this.fileAt(p) !== file || !this.allowedSource(p)) fail("Source moved or was replaced during scanning; refresh the scope.");
          if (Buffer.byteLength(raw, "utf8") > this.scope.maxFileBytes) fail("Source exceeds 1 MiB; narrow or split it.");
          const rawHash = digest(raw), outdated = this.outdated.delete(p), reuse = !outdated && earlier?.signature === rawHash && fits(earlier);
          const parse = reuse
            ? this.reusedParse(earlier, stamp, file)
            : this.parseSource(p, raw, rawHash, { stamp, file, context, layout, members, aliases, earlier });
          if (stamp && stampOf(file.stat, true) === stamp) { parsed.set(p, parse); parseChanged = true; }
          if (isPersonalTaskPath(p)) this.personalPaths.add(p);
          results[index] = { path: p, parse };
        } catch (e) {
          if (scopeChanged()) scopeErr ||= e;
          else {
            parsed.delete(listed);
            if (await this.goneFromDisk(listed, e)) leftOnDisk(listed);
            else if (!left(listed)) failed.set(listed, { stage: "parse", message: e.message, line: e.line ?? null });
          }
        }
      }));
      if (scopeErr) throw scopeErr;
      checkScope();
    }
    const entries = results.filter(Boolean);
    const keyOf = () => digest(
      `${context}\0${entries.filter(e => !failed.has(e.path) && !left(e.path)).map(e => `${e.path}\0${e.parse.signature}${e.parse.recorded ? `\0${e.parse.recorded.revision}` : ""}`).join("\0")}\0\0`
      + `${[...failed].filter(([p]) => !left(p)).map(([p, prob]) => `${p}\0${prob.message}\0${this.files.get(p) || ""}`).join("\0")}`,
    );
    let journalRevision;
    try { journalRevision = this.journal.revision?.(); } catch { journalRevision = undefined; }
    const listingHeld = !failed.size && !this.quarantine.size && !moved.size && journalRevision !== undefined
      && journalRevision === this.journalSeen && Boolean(this.stateKey)
      && this.lastCleanScan?.context === context && this.lastCleanScan.entries.length === entries.length;
    const proseOnly = listingHeld ? this.proseOnlyEntries(entries) : null;
    const unchanged = proseOnly?.length === 0 || (!failed.size && !this.quarantine.size && journalRevision !== undefined && journalRevision === this.journalSeen && keyOf() === this.stateKey);
    const same = unchanged && entries.every(({ path, parse }) => this.documents.get(path)?.file === parse.document.file);
    let change = {};
    if (!same && proseOnly?.length) change = this.applyProseOnly(proseOnly, entries, context, keyOf);
    else if (!same) {
      change = await this.commitScanEntries({
        entries, failed, moved, left, context, layout, generation, journalRevision, keyOf, checkScope,
      });
    }
    this.diagnostics = [];
    this.publish(change);
    for (const p of forced) this.forcedPaths.delete(p);
    this.unsettled.indexed(landed.filter(([p]) => !this.quarantine.has(p)));
    if (parseChanged) this.sourceCacheChanged();
    if (this.actor && (!(same || change.records === EMPTY_RECORDS) || !this.settled || this.flushPlan)) this.schedulePersist();
    if (rescan) this.schedule();
  }

  async settleTasks() {
    const { unsettled } = this, open = unsettled.open(this.records), written = new Set(), told = open.length > 0 && require("./sync-hold").syncRuns(this.app);
    let next = Infinity;
    for (const { record, status, task } of open) {
      const p = record.source.path, doc = this.documents.get(p), actor = this.actor;
      if (this.disposed || written.has(p) || this.quarantine.has(p) || (!(told && task.madeHere) && doc?.values.owner !== actor)) continue;
      let wait = unsettled.waits(task);
      if (!wait) {
        await this.readyAccess();
        if (!canEdit(record, actor, { admin: false }) || !canEdit(doc, actor) || this.accessDenied(this.accessVerdict("edit", p, { doc: this.accessDoc(doc), actor }))) continue;
        try {
          this.assertSourceEditor(record);
          unsettled.tried(task);
          await this.writeManaged(record, { status }, "native-bases-reconcile", null);
          written.add(p);
          this.forcedPaths.add(p);
          this.pending = true;
        } catch (e) {
          wait = unsettled.waits(task) || unsettledMod().BLOCKED_WAIT_MS;
          if (wait === Infinity) this.warn("workspace.settle-failed", { path: p, error: errMsg(e) });
        }
      }
      if (wait) next = Math.min(next, wait);
    }
    if (next < Infinity) this.armTimer("settleTimer", next, () => { void this.scan().catch(() => {}); });
  }

  async commitScanEntries({ entries, failed, moved, left, context, layout, generation, journalRevision, keyOf, checkScope }) {
    const next = new Map(), signatures = new Map(), documents = new Map();
    const keepPrior = p => {
      for (const [id, r] of next) if (r.source.path === p) next.delete(id);
      for (const r of this.records.values()) if (r.source.path === p && !next.has(r.id)) next.set(r.id, r);
      if (this.files.has(p)) signatures.set(p, this.files.get(p)); else signatures.delete(p);
      if (this.documents.has(p)) documents.set(p, this.documents.get(p)); else documents.delete(p);
    };
    const quarantine = (p, stage, message, line = null) => { failed.set(p, { stage, message, line }); keepPrior(p); };
    for (const { path: p, parse } of entries) {
      const clash = parse.records.find(r => next.has(r.id));
      if (clash) {
        failed.set(p, { stage: "duplicate-id", message: `Duplicate task/block ID ${clash.id}. Keep both sources and resolve the ID before editing.` });
        continue;
      }
      for (const r of parse.records) next.set(r.id, r);
      if (next.size > 10000) fail("More than 10000 indexed items; narrow the watched folders.");
      signatures.set(p, parse.signature);
      documents.set(p, parse.document);
    }
    for (const [p, prob] of [...failed]) quarantine(p, prob.stage, prob.message, prob.line);
    const { unsettled } = this, first = this.restored || this.publishedLayout === null;
    for (const r of [...next.values()]) {
      const before = this.records.get(r.id), p = r.source.path;
      if (!r.source.managed || failed.has(p) || left(p)) continue;
      const madeHere = !first && Boolean(before) && !unsettled.arrived(p);
      if (!unsettled.read(r, before, { madeHere })) quarantine(p, "reconcile", "checkbox and status changed incompatibly; review both values.");
    }
    for (const [id, r] of next) if (left(r.source.path)) next.delete(id);
    for (const p of [...signatures.keys()]) if (left(p)) { signatures.delete(p); documents.delete(p); }
    for (const p of [...failed.keys()]) if (left(p)) failed.delete(p);
    checkScope();
    unsettled.keep(next);
    const key = keyOf(), since = new Date().toISOString();
    const prevRecs = this.records, prevDocs = this.documents, derivedBefore = new Map();
    for (const r of next.values()) if (prevRecs.get(r.id) === r) derivedBefore.set(r, derivedKey(r));
    const { parentsOf, depthIn } = taskTreeMod(), parents = parentsOf([...next.values()], id => this.journal.get("task", id));
    for (const r of next.values()) { r.depth = depthIn(parents, r.id); r.parentId = r.values.parentId || ""; }
    linkChildren([...next.values()]);
    const hasQTask = [...failed.keys()].some(p => personalMod().isPersonalTaskPath(p) || within(p, place("tasks")));
    const preserved = !failed.size || !Array.isArray(this.persisted?.items) ? null
      : new Set(this.persisted.items.filter(i => typeof i?.id === "string" && i?.source?.path && failed.has(i.source.path)).map(i => i.id));
    for (const r of next.values()) {
      if (!Array.isArray(r.relatedIds) || !r.relatedIds.length) continue;
      r.relatedIds = r.relatedIds.filter(ref => (
        !this.archivedIds.has(ref) && !this.deletedIds.has(ref) && !next.get(ref)?.values?.archived
        && (next.has(ref) || hasQTask || preserved?.has(ref) || Boolean(this.journal.get("task", ref)) || Boolean(this.journal.isCold?.("task", ref)))
      ));
    }
    for (const [p, prob] of failed) if (!this.quarantine.has(p)) this.warn("workspace.quarantined", { path: p, stage: prob.stage });
    Object.assign(this, {
      records: next, files: signatures, documents, stateKey: key, journalSeen: journalRevision, queryCache: null,
      lastCleanScan: !failed.size && !moved.size ? { context, entries } : null,
    });
    const named = this.publishedLayout === layout && this.publishedGeneration === generation;
    const delta = named ? recordsDelta(prevRecs, next, derivedBefore) : null;
    const change = { records: delta, documents: named ? documentsDelta(prevDocs, documents) : null, paths: delta ? contentPaths(delta, prevRecs, next) : null, verified: this.restored };
    Object.assign(this, {
      publishedLayout: layout, publishedGeneration: generation, restored: false,
      quarantine: new Map([...failed].map(([p, prob]) => [p, { stage: prob.stage, message: prob.message, line: prob.line ?? null, since: this.quarantine.get(p)?.since || since }])),
    });
    for (const id of [...this.archivedIds]) if (next.has(id)) {
      this.archivedIds.delete(id);
      this.deletedIds.delete(id);
      this.recorded.archived.delete(id);
      this.recorded.deleted.delete(id);
    }
    this.relationRowsShown = this.relationRows();
    this.maybeScheduleRepair(next, documents, failed, key);
    return change;
  }

  maybeScheduleRepair(next, documents, failed, key) {
    const { isLiveTaskPath, isRolledTaskPath } = personalMod();
    const vals = [...next.values()];
    const pIds = [...new Set(vals.filter(r => r.source.personal && r.values.parentId).map(r => r.values.parentId))].sort();
    const titles = stable(pIds.map(id => [id, next.get(id)?.values.title ?? null]));
    const canAct = validLogin(this.actor);
    const ownLive = canAct ? [...documents.keys()].find(p => isLiveTaskPath(p) && documents.get(p)?.values.owner === this.actor && !failed.has(p)) : "";
    const needsOwn = canAct && vals.some(r => (
      r.source.personal && documents.get(r.source.path)?.values.owner === this.actor
      && canEdit(r, this.actor, { admin: false }) && this.needsRepair(r.values, r.source.text, r.source.path, next.get(r.values.parentId)?.values.title)
    ));
    const hasDup = [...failed.entries()].some(([p, prob]) => prob.stage === "duplicate-id" && isRolledTaskPath(p));
    const liveHeavy = Boolean(ownLive && ((documents.get(ownLive)?.file?.stat?.size || 0) > 262144 || vals.some(r => r.source.path === ownLive && isClosed(r.values.status))));
    const needsStartup = this.parentTitles === null && canAct && (needsOwn || hasDup || liveHeavy);
    if ((this.parentTitles !== null && titles !== this.parentTitles && canAct) || needsStartup || (needsOwn && this.repairScheduledFor !== key)) {
      this.repairScheduledFor = key;
      this.scheduleRepair();
    }
    this.parentTitles = titles;
    if (canAct && vals.some(r => r.source.personal && isRolledTaskPath(r.source.path) && !isClosed(r.values.status) && documents.get(r.source.path)?.values.owner === this.actor)) {
      this.scheduleRepair();
    }
  }

  orderSources(files, rank) {
    const prev = this.sourceOrder;
    if (prev?.length === files.length) {
      const byPath = new Map(files.map(f => [f.path, f]));
      if (byPath.size === prev.length && prev.every(p => byPath.has(p))) {
        for (let i = 0; i < prev.length; i++) files[i] = byPath.get(prev[i]);
        return files;
      }
    }
    files.sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
    this.sourceOrder = files.map(f => f.path);
    return files;
  }
  parseContext(members = this.members()) { return `${currentLayout()}\0${JSON.stringify(members)}`; }
  layoutContext() { return `${currentLayout()}`; }
  reusedParse(earlier, stamp, file) {
    earlier.stamp = stamp;
    if (earlier.document.file !== file) earlier.document = { ...earlier.document, file };
    return earlier;
  }
  parseSource(path, raw, rawHash, { stamp, file, context, layout, members, aliases = memberAliasesOf(members), earlier = null }) {
    const lfHash = editorHashOf(raw, rawHash);
    let cachedYaml, yamlParsed = false;
    const onceYaml = text => (yamlParsed ? cachedYaml : (yamlParsed = true, cachedYaml = parseYaml(text)));
    const fm = splitFrontmatter(raw, onceYaml).properties;
    const recorded = this.recordedOf(path, fm, earlier?.recorded), documentKey = (recorded ? recorded.documentId : fm.orbit_document_id) || "";
    if (documentKey && !TASK_ID.test(documentKey)) fail("Invalid orbit_document_id; review the source identity.");
    const written = this.takeWrittenParse(path, rawHash, context, recorded?.revision || "");
    const records = written || this.scanPage(path, raw, members, { yaml: onceYaml, recorded, documentHash: rawHash, editorHash: lfHash });
    return {
      stamp, recorded, records,
      document: { ...this.documentSnapshot(path, raw, { fm, recorded, documentHash: rawHash, editorHash: lfHash }), documentKey, file, policyRevision: recorded?.revision || "" },
      signature: rawHash, context: namesPeople(raw, aliases) ? context : layout,
    };
  }
  takeWrittenParse(path, hash, context, revision) {
    const w = this.writtenParses.get(path);
    if (!w) return null;
    this.writtenParses.delete(path);
    return w.hash === hash && w.context === context && w.revision === revision ? w.records : null;
  }
  parseWritten(path, text, members) {
    const recorded = this.recordedOf(path, splitFrontmatter(text, parseYaml).properties);
    this.writtenParses.set(path, { hash: digest(text), context: this.parseContext(members), revision: recorded?.revision || "", records: this.scanPage(path, text, members, { recorded }) });
  }
  prepareWritten(path, next, members = this.members(), maxError = "Member task note exceeds 1 MiB.") {
    if (Buffer.byteLength(next, "utf8") > this.scope.maxFileBytes) fail(maxError);
    this.parseWritten(path, next, members);
    return next;
  }
  parsedRecords(path, raw, rawHash = digest(raw), members = this.members()) {
    const c = this.parsed?.get(path);
    if (c && c.signature === rawHash && (c.context === this.parseContext(members) || c.context === this.layoutContext()) && !this.outdated.has(path)) return c.records;
    return this.scanPage(path, raw, members);
  }
  async goneFromDisk(path, error) {
    if (error?.code === "ENOENT" || !this.fileAt(path)) return true;
    try { return !(await this.adapter.exists(path)); } catch { return false; }
  }
  proseOnlyEntries(entries) {
    const before = this.lastCleanScan.entries, changed = [];
    for (let i = 0; i < entries.length; i++) {
      const now = entries[i], was = before[i];
      if (now.path !== was.path) return null;
      if (now.parse === was.parse) continue;
      if (now.parse.records.length || was.parse.records.length) return null;
      changed.push(now);
    }
    return changed;
  }
  applyProseOnly(changedEntries, entries, context, keyOf) {
    const documents = [];
    for (const { path: p, parse } of changedEntries) {
      const before = this.documents.get(p);
      if (!before || !sameDocument(before, parse.document)) documents.push(p);
      this.files.set(p, parse.signature);
      this.documents.set(p, parse.document);
    }
    this.stateKey = keyOf();
    this.lastCleanScan = { context, entries };
    return { records: EMPTY_RECORDS, documents: { changed: documents, removed: [] }, paths: [] };
  }

  async persistIndex() {
    const actor = this.actor, generation = this.scopeLoad || 0;
    if (this.flushing) await this.flushing.catch(() => {});
    this.assertActor(actor);
    if (generation !== (this.scopeLoad || 0)) fail("Scope changed before index persistence.");
    const baseline = this.persisted?.observer === actor ? this.persisted : (this.persisted = await this.storedIndex(actor));
    if (!baseline) { this.cancelFlush(); return this.commitHistory({ actor, generation }); }
    const p = this.observation(baseline, this.records);
    if (p.archived.length || p.deleted.length) { this.cancelFlush(); return this.commitHistory({ actor, generation }); }
    if (!p.changed.length) {
      this.cancelFlush();
      if (baseline.items.some(i => Array.isArray(i?.heads))) await this.writeBaseline(actor, new Map(this.records));
      return;
    }
    this.scheduleFlush(actor, generation, p.signature);
  }
  async storedIndex(actor) {
    const p = this.localIndexPath(actor);
    try {
      if (!await this.adapter.exists(p)) return null;
      const stored = JSON.parse(await this.adapter.read(p));
      return stored?.schema === 1 && Array.isArray(stored.items) && stored.observer === actor ? stored : null;
    } catch { return null; }
  }
  baselineItem(rec) {
    const item = historyMod().observedItem(rec);
    if (Array.isArray(rec.values?.authors) && item.values) item.values.authors = rec.values.authors;
    if (rec.source?.stable !== undefined && item.source) item.source.stable = rec.source.stable;
    return item;
  }
  buildBaseline(actor, records) {
    const prevMs = this.persisted?.observer === actor ? Date.parse(this.persisted.observedAt || "") : NaN;
    const nowMs = Number.isFinite(prevMs) ? Math.max(Date.now(), prevMs + 1) : Date.now();
    return { schema: 1, observer: actor, observedAt: new Date(nowMs).toISOString(), items: [...records.values()].map(r => this.baselineItem(r)) };
  }
  writeBaselineDisk(snapshot) {
    const p = this.localIndexPath(snapshot.observer);
    return atomicWriteFile(this.adapter, p, `${JSON.stringify(snapshot)}\n`, {
      queueKey: `baseline:${p}`, allowHiddenRoots: this.localHiddenRoots(),
    });
  }
  queueBaselineWrite(snapshot) {
    const prev = this.baselineFlush;
    const run = prev ? prev.catch(() => {}).then(() => this.writeBaselineDisk(snapshot)) : this.writeBaselineDisk(snapshot);
    const tail = run.catch(() => {});
    this.baselineFlush = tail;
    tail.finally(() => { if (this.baselineFlush === tail) this.baselineFlush = null; });
    return run;
  }
  async writeBaseline(actor, records, { immediate = false } = {}) {
    const snapshot = this.buildBaseline(actor, records);
    this.persisted = clone(snapshot);
    this.carryProjections(this.persisted.items, records);
    if (immediate || this.disposed || !await this.adapter.exists(this.localIndexPath(actor))) {
      clearTimeout(this.baselineTimer);
      this.baselineTimer = null;
      this.pendingBaseline = null;
      return this.queueBaselineWrite(snapshot);
    }
    this.pendingBaseline = snapshot;
    this.armTimer("baselineTimer", 1000, () => { void this.flushBaseline().catch(() => {}); });
  }
  carryProjections(items, records) {
    let i = 0;
    for (const r of records.values()) {
      const known = this.projections.get(r), item = items[i++];
      if (known && item?.id === r.id) this.projections.set(item, known);
    }
  }
  async flushBaseline() {
    clearTimeout(this.baselineTimer);
    this.baselineTimer = null;
    const snapshot = this.pendingBaseline;
    if (!snapshot) return this.baselineFlush || null;
    this.pendingBaseline = null;
    return this.queueBaselineWrite(snapshot);
  }
  observation(baseline, records) {
    if (this.baselineView?.snapshot !== baseline) {
      this.baselineView = { snapshot: baseline, items: new Map(baseline.items.filter(i => typeof i?.id === "string").map(i => [i.id, i])) };
    }
    const oldItems = this.baselineView.items, newItems = records;
    const before = id => (oldItems.has(id) ? this.projection(oldItems.get(id)) : null);
    const after = id => (newItems.has(id) ? this.projection(newItems.get(id)) : null);
    const changed = [];
    for (const id of oldItems.keys()) if (!newItems.has(id) || before(id).text !== after(id).text) changed.push(id);
    for (const id of newItems.keys()) if (!oldItems.has(id)) changed.push(id);
    const archived = changed.filter(id => !newItems.has(id) && ((this.archivedIds.has(id) && !this.deletedIds.has(id)) || this.movedToArchive(oldItems.get(id)?.source?.path)));
    const archivedSet = new Set(archived);
    const deleted = changed.filter(id => !newItems.has(id) && !archivedSet.has(id) && (this.deletedIds.has(id) || this.sourceDeleted(oldItems.get(id)?.source?.path)));
    const removed = new Set([...archived, ...deleted]);
    for (const id of removed) if (!this.archivedIds.has(id)) { this.archivedIds.add(id); this.removalsLearned = true; }
    for (const id of deleted) if (!this.deletedIds.has(id)) { this.deletedIds.add(id); this.removalsLearned = true; }
    const rest = changed.filter(id => !removed.has(id));
    return { oldItems, newItems, archived, deleted, changed: rest, before, after, signature: stable(rest.map(id => [id, after(id)?.text ?? null])) };
  }
  async commitHistory({ actor, generation, final = false }) {
    const unloading = () => final || this.disposed || this.plugin.disposed;
    const check = () => {
      if (!unloading()) this.assertActor(actor);
      else if (this.plugin.settingsTrusted === false || this.scopeError || !validLogin(actor) || this.journal.errors().length) {
        fail("Collaboration data is not writable; the history flush stopped.");
      }
      if (generation !== (this.scopeLoad || 0)) fail("Scope changed before index persistence.");
    };
    check();
    const stored = await this.storedIndex(actor);
    check();
    const memory = this.persisted?.observer === actor ? this.persisted : null;
    const baseline = !memory || (stored && Date.parse(stored.observedAt || "") > Date.parse(memory.observedAt || "")) ? stored : memory;
    const records = new Map(this.records);
    if (!baseline) { await this.writeBaseline(actor, records, { immediate: true }); return; }
    const p = this.observation(baseline, records);
    if (!p.changed.length && !p.archived.length && !p.deleted.length) { this.persisted = baseline; return; }
    if (!unloading()) { await this.ensureStore(); check(); }
    const sameId = id => p.oldItems.has(id) && p.newItems.has(id);
    const stableItem = id => (p.oldItems.get(id) || p.newItems.get(id))?.source?.stable !== false;
    const { involved, changedPair, stable } = historyMod();
    let kept = p.changed.filter(id => (sameId(id) || stableItem(id)) && !this.explained.has(id) && involved(p.oldItems.get(id), p.newItems.get(id), actor));
    const writes = [], pairs = new Map(kept.filter(sameId).map(id => [id, changedPair(p.before(id).item, p.after(id).item)]));
    for (const [id, pair] of pairs) if (this.movedBetweenTaskFiles(pair)) pairs.delete(id);
    kept = kept.filter(id => !sameId(id) || pairs.has(id));
    if (pairs.size) {
      const repeated = await this.historyStore.repeated(new Map([...pairs].map(([id, pair]) => [id, stable(pair)])), actor);
      kept = kept.filter(id => !repeated.has(id));
      check();
    }
    if (kept.length) {
      writes.push({
        action: "source-observation", actor: null,
        before: kept.filter(id => p.oldItems.has(id)).map(id => pairs.get(id)?.[0] || p.before(id).item),
        after: kept.filter(id => p.newItems.has(id)).map(id => pairs.get(id)?.[1] || p.after(id).item),
        ...(pairs.size ? { changes: "fields" } : {}), note: OBSERVED,
      });
    }
    const archived = p.archived.filter(id => !this.recorded.archived.has(id));
    const deleted = p.deleted.filter(id => !this.recorded.deleted.has(id));
    if (archived.length) writes.push({ action: "moved-to-archive", actor: null, ids: archived, note: "Observed sources moving into an archive; their records left the live index." });
    if (deleted.length) writes.push({ action: "source-deleted", actor: null, ids: deleted, note: "Observed sources deleted on the shared branch; their records left the live index and count as archived." });
    for (const rec of writes) { check(); await this.appendHistory(actor, rec, check); }
    for (const id of archived) this.recorded.archived.add(id);
    for (const id of deleted) this.recorded.deleted.add(id);
    check();
    await this.writeBaseline(actor, records, { immediate: unloading() });
    const changed = new Set(p.changed);
    for (const [id, flush] of this.explained) if (changed.has(id) || flush < this.flushes) this.explained.delete(id);
    this.flushes++;
  }
  scheduleFlush(actor, generation, signature) {
    const pending = this.flushPlan, same = pending?.actor === actor && pending.generation === generation;
    if (same && pending.signature === signature) return;
    const now = Date.now(), first = same ? pending.first : now;
    clearTimeout(pending?.timer);
    const p = { actor, generation, signature, first, timer: null };
    p.timer = setTimeout(() => { void this.flushHistory({ plan: p }).catch(e => this.historyFailed(e)); }, Math.max(0, Math.min(60000, first + 600000 - now)));
    p.timer?.unref?.();
    this.flushPlan = p;
  }
  cancelFlush() { clearTimeout(this.flushPlan?.timer); this.flushPlan = null; }
  async flushHistory({ final = false, plan: expected = null } = {}) {
    if (expected && this.flushPlan !== expected) return;
    await this.quiet();
    const p = this.flushPlan;
    if (!p || (expected && p !== expected)) return;
    this.cancelFlush();
    if (p.generation !== (this.scopeLoad || 0) || (!final && !this.disposed && this.actor !== p.actor)) return;
    this.flushing = this.commitHistory({ actor: p.actor, generation: p.generation, final }).then(() => this.announceRemovals()).finally(() => { this.flushing = null; });
    return this.flushing;
  }
  historyFailed(e) { this.settled = false; this.persistenceFailed(e); }
  schedulePersist() {
    if (this.persistQueued || this.disposed) return this.persisting;
    this.persistQueued = true;
    const run = (this.persisting || Promise.resolve()).then(async () => {
      this.persistQueued = false;
      if (this.disposed || !this.actor) return;
      try { await this.persistIndex(); this.settled = true; this.persistenceRecovered(); }
      catch (e) { this.settled = false; this.persistenceFailed(e); }
      this.announceRemovals();
    });
    const settle = () => { if (this.persisting === run) this.persisting = null; };
    this.persisting = run;
    run.then(settle, settle);
    return run;
  }
  persistenceFailed(e) {
    if (this.disposed) return;
    const issue = errMsg(e), changed = issue !== this.persistenceIssue;
    if (!changed && this.persistRetryTimer !== null) return;
    this.warn("workspace.persist-failed", { error: issue });
    if (this.persistRetryTimer === null) {
      this.persistFailures++;
      this.armTimer("persistRetryTimer", Math.min(600000, 30000 * 2 ** Math.min(this.persistFailures - 1, 8)), () => { void this.schedulePersist(); });
    }
    if (changed) { this.persistenceIssue = issue; this.publish(); }
  }
  persistenceRecovered() {
    this.persistFailures = 0;
    clearTimeout(this.persistRetryTimer);
    this.persistRetryTimer = null;
    if (this.persistenceIssue) { this.persistenceIssue = ""; this.publish(); }
  }
  announceRemovals() { if (this.removalsLearned && !this.disposed) { this.removalsLearned = false; this.publish({ archived: true }); } }
  findRecord(test) { for (const r of this.records.values()) if (test(r)) return this.view(r); return null; }
  async quiet() { while (this.running || this.persisting || this.flushing) await (this.running || this.persisting || this.flushing).catch(() => {}); }
  async indexReady() {
    if (!this.restored || this.disposed) return;
    if (!this.startRequested) fail("Orbit Identity has not finished reading the workspace. Retry, or check Orbit Identity's status in the status bar.");
    await this.scan();
    if (this.restored) this.assertWrite();
  }

  sourceCachePath() { return this.localFile("index/sources.cache.json"); }
  sourceCacheIdentity(layout) {
    const build = typeof this.plugin.suiteBuild === "function" ? this.plugin.suiteBuild() : this.plugin.manifest?.version || "";
    return digest(`1\0${build}\0${layout}`);
  }
  async restoreSources() {
    if (this.records.size || this.stateKey || this.disposed) return false;
    const p = this.sourceCachePath(), layout = this.layoutContext();
    let stored = null;
    try { if (await this.adapter.exists(p)) stored = JSON.parse(await this.adapter.read(p)); } catch { stored = null; }
    if (stored?.schema !== 1 || stored.identity !== this.sourceCacheIdentity(layout) || typeof stored.context !== "string" || !Array.isArray(stored.entries)) return false;
    if (this.records.size || this.stateKey || this.disposed) return false;
    const parsed = this.parsed ||= new Map(), next = new Map(), documents = new Map(), files = new Map();
    const okRec = (r, fp) => Boolean(r) && typeof r === "object" && typeof r.id === "string" && r.id && r.source?.path === fp && Boolean(r.values) && typeof r.values === "object";
    for (const entry of stored.entries) {
      if (!Array.isArray(entry) || entry.length !== 6) continue;
      const [fp, stamp, signature, records, document, namesMembers] = entry;
      if (typeof fp !== "string" || typeof stamp !== "string" || typeof signature !== "string" || !Array.isArray(records) || !document || typeof document !== "object" || parsed.has(fp)) continue;
      const file = this.fileAt(fp);
      if (!(file instanceof TFile) || !this.allowedSource(fp) || records.some(r => !okRec(r, fp) || next.has(r.id))) continue;
      const { recorded = null, ...known } = document, parse = { stamp, recorded, records, document: { ...known, file, policyRevision: recorded?.revision || "" }, signature, context: namesMembers ? stored.context : layout };
      parsed.set(fp, parse);
      for (const r of records) next.set(r.id, r);
      files.set(fp, signature);
      documents.set(fp, parse.document);
      if (personalMod().isPersonalTaskPath(fp)) this.personalPaths.add(fp);
    }
    if (!documents.size) return false;
    linkChildren([...next.values()]);
    Object.assign(this, { records: next, files, documents, queryCache: null, restored: true, publishedLayout: layout, publishedGeneration: this.scopeLoad || 0 });
    this.relationRowsShown = this.relationRows();
    this.plugin.logger?.info?.("workspace.restored", { notes: documents.size, items: next.size });
    this.publish({ records: null, documents: null, restored: true });
    return true;
  }
  sourceCacheChanged() {
    this.sourceCacheDirty = true;
    if (this.disposed) return;
    const now = Date.now();
    if (!this.sourceCacheTimer) this.sourceCacheSince = now;
    this.armTimer("sourceCacheTimer", Math.min(30000, this.sourceCacheSince + 600000 - now), () => { void this.writeSourceCache(); });
  }
  async forgetSourceCache() {
    clearTimeout(this.sourceCacheTimer);
    this.sourceCacheTimer = null;
    this.sourceCacheDirty = false;
    this.parsed = new Map();
    await this.sourceCacheWrite;
    const p = this.sourceCachePath();
    try { if (await this.adapter.exists(p)) await this.adapter.remove(p); }
    catch (e) { this.warn("workspace.source-cache-forget-failed", { error: errName(e) }); }
  }
  writeSourceCache() {
    if (!this.sourceCacheDirty || !this.parsed || !this.publishedLayout) return this.sourceCacheWrite || Promise.resolve();
    this.sourceCacheDirty = false;
    const p = this.sourceCachePath();
    const run = (this.sourceCacheWrite || Promise.resolve()).then(async () => {
      await Promise.resolve();
      const layout = this.layoutContext(), context = this.parseContext(), entries = [];
      for (const [fp, parse] of this.parsed || []) {
        if ((parse.context !== context && parse.context !== layout) || this.quarantine.has(fp) || typeof parse.stamp !== "string") continue;
        const records = parse.records.map(r => ({ ...r, childIds: undefined, progress: undefined, relatedIds: undefined }));
        const { values, assignees, source, documentKey } = parse.document;
        entries.push([fp, parse.stamp, parse.signature, records, { values, assignees, source, documentKey, recorded: parse.recorded || undefined }, parse.context === layout ? 0 : 1]);
      }
      const text = `${JSON.stringify({ schema: 1, identity: this.sourceCacheIdentity(layout), context, entries })}\n`;
      if (Buffer.byteLength(text, "utf8") > 16777216) { this.warn("workspace.source-cache-too-large", { notes: entries.length }); return; }
      await atomicWriteFile(this.adapter, p, text, {
        queueKey: `source-cache:${p}`, allowHiddenRoots: this.localHiddenRoots(),
      });
    }).catch(e => { this.sourceCacheDirty = true; this.warn("workspace.source-cache-failed", { error: errName(e) }); });
    const settle = () => { if (this.sourceCacheWrite === run) this.sourceCacheWrite = null; };
    this.sourceCacheWrite = run;
    run.then(settle, settle);
    return run;
  }

  async audit(data) {
    this.assertWrite();
    const observer = this.actor, id = await this.appendHistory(observer, data, () => this.assertActor(observer));
    if (typeof data.taskId === "string" && /-completed$/.test(data.action || "")) this.explained.set(data.taskId, this.flushes);
    return id;
  }
  async appendHistory(observer, data, check) {
    const adapter = this.adapter, id = newId(), rec = { schema: 1, id, observedBy: observer, at: new Date().toISOString(), ...data };
    const p = recordAt("history", id, rec.at), tmp = `${p}.tmp`, text = `${JSON.stringify(rec)}\n`;
    if (await adapter.exists(p) || await adapter.exists(tmp)) fail("History UUID collision; nothing was overwritten.");
    await this.ensureFolder(p.slice(0, p.lastIndexOf("/")));
    check();
    await adapter.write(tmp, text);
    await adapter.rename(tmp, p);
    this.historyStore.added?.(p, rec);
    return id;
  }
  async history(id, limit = 50) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) fail("History limit must be 1–500.");
    return this.historyStore.query(id, limit);
  }
  schedulePacking() {
    if (this.packTimer || this.packStarted || this.disposed) return;
    this.armTimer("packTimer", 180000, () => {
      const layout = currentLayout();
      void this.packHistory().catch(e => {
        if (this.plugin.storeMoving || currentLayout() !== layout) {
          this.packStarted = false;
          this.packResult = null;
          if (!this.plugin.storeMoving) this.schedulePacking();
          return;
        }
        this.packResult = { error: e.message };
      });
    });
  }
  async packHistory({ now = Date.now() } = {}) {
    if (this.packStarted || this.disposed) return null;
    this.packStarted = true;
    const actor = this.actor;
    await this.idle(actor);
    return (this.packResult = await this.historyStore.pack(actor, {
      now, check: async () => this.assertActor(actor), prepare: () => this.ensureFolder(place("historyPacks")),
    }));
  }
  async idle(actor) { await this.quiet(); this.assertActor(actor); }
  async compactHistory({ dryRun = false } = {}) {
    this.assertWrite();
    const actor = this.actor;
    await this.idle(actor);
    const installed = this.app.plugins?.plugins?.["orbit-sync"], id = "history-compaction";
    let isWhole = !installed?.api?.status?.()?.holds?.some(h => h.operationId === id);
    const run = () => compactMod().compactHistory(this.historyStore, {
      dryRun, check: async () => this.assertActor(actor), prepare: () => this.ensureFolder(place("historyPacks")), beforeRemoval: () => { isWhole = false; },
    });
    if (dryRun) return run();
    return holdMod().withSyncHold(this.app, { reason: "compacting the task history", operation: { id, isOver: () => isWhole } }, async () => {
      let res;
      try { res = await run(); isWhole = true; }
      catch (e) {
        this.warn("history.compact-failed", { error: errName(e) });
        fail(isWhole ? errMsg(e) : t("History compaction stopped before it finished: {error}. Run the compaction again to finish it.", { error: errMsg(e).replace(/[.。]$/, "") }));
      }
      if (res.removed || res.packs.length) {
        try { await this.audit({ action: "history-compacted", actor, packs: res.packs, records: res.records, bytes: res.bytes }); }
        catch (e) { this.warn("history.compact-record-failed", { error: errName(e) }); }
      }
      return { ...res, sync: installed ? "paused" : "none" };
    });
  }

  validateRelations(id, values, previous = null) {
    require("./task-relations").assertRelations({ ...(this.records.get(id) || { conflicts: {} }), id }, values, previous, {
      actor: this.actor, tasks: () => [...this.records.values(), ...this.journal.list("task").filter(task => !this.records.has(task.id))],
    });
    const decId = values.decisionId;
    if (decId && decId !== (previous?.decisionId || "") && !this.journal.purged?.has(`decision/${decId}`) && !this.journal.isCold?.("decision", decId)) {
      const dec = this.journal.get("decision", decId);
      if (!dec || Object.keys(dec.conflicts).length) fail("The linked decision is missing or conflicted.");
    }
  }
  async attachChildren(rec, children, actor) {
    const results = [];
    for (const child of children) {
      const entry = child.id ? { id: child.id } : { title: child.title };
      try {
        this.assertActor(actor);
        if (child.id) {
          const cur = this.get(child.id);
          if (!cur) fail(taskGraphMod().REASONS.missing);
          if (cur.values.parentId !== rec.id) await this.updateTask(child.id, { parentId: rec.id }, { expectedHeads: cur.heads });
        } else entry.id = (await this.createTask({ title: child.title, parentId: rec.id, assignees: rec.assignees || [] })).id;
        results.push({ ...entry, ok: true });
      } catch (e) {
        const msg = errMsg(e);
        results.push({ ...entry, ok: false, error: e?.values && typeof e.values === "object" ? t(msg, e.values) : msg });
      }
    }
    return { ...(this.get(rec.id) || rec), children: results };
  }
  async memberTaskPath(login) {
    if (typeof this.plugin.extension?.ensureMemberFolders !== "function") fail("Identity member folders are unavailable; reload Identity before creating tasks.");
    const folders = await this.plugin.extension.ensureMemberFolders(login), p = folders?.tasksPath;
    if (!safePath(p) || !folders.memberFolder || !within(p, folders.memberFolder)) fail("Identity returned an unsafe member task path.");
    this.plugin.validateNotePath(p);
    this.personalPaths.add(p);
    if (!this.allowedSource(p)) fail("The member task note is explicitly excluded.");
    return p;
  }
  siblingTaskPath(p) {
    this.plugin.validateNotePath(p);
    if (!safePath(p) || !this.allowedSource(p)) fail("The member task note is explicitly excluded.");
    return p;
  }
  parentLink(id) {
    const parent = id ? this.records.get(id) : null;
    if (parent) return { title: parent.values.title, path: parent.source.path, blockId: parent.source.linkId || "" };
    const legacy = id ? this.journal.get("task", id) : null;
    return legacy ? { title: legacy.values.title, path: "", blockId: "" } : undefined;
  }
  taskContext(p, values) { return { path: p, parent: values.parentId ? this.parentLink(values.parentId) : null }; }
  personalDocument(member) { return `${serialize({ added: todayIso(), updated: todayIso(), ...pageProperties(member) })}\n${personalMod().MANAGED_NOTICE}\n\n# ${t("Tasks and todos")}\n`; }
  async ensurePersonalTasks(member) {
    const actor = this.actor;
    this.assertActor(actor);
    await this.readyAccess();
    const p = await this.memberTaskPath(member);
    if (await this.adapter.exists(p)) return p;
    this.assertActor(actor);
    this.plugin.validateNotePath(p);
    if (!this.allowedSource(p)) fail("The member task note is explicitly excluded.");
    this.assertAccess("create", p, { actor });
    await this.vault.create(p, `${this.personalDocument(member)}\n${personalMod().emptyRegion()}`);
    return p;
  }
  indexedBoardPage(path) {
    const parsed = this.parsed?.get(path), file = this.fileAt(path);
    if (!parsed?.stamp || !file || this.restored || this.quarantine.has(path) || parsed.document.file !== file) return null;
    const kind = parsed.document.source.boardKind;
    return kind ? { kind, current: parsed.stamp === stampOf(file.stat, true) } : null;
  }
  documentSnapshot(path, raw, pre = null) {
    const fm = pre?.fm ?? splitFrontmatter(raw, parseYaml).properties;
    const boardKind = (personalMod().isPersonalTaskPath(path) || path.endsWith("/个人看板.md"))
      && require("../orbit-core/collab/board-page").boardNoteKind(raw, path.slice(path.lastIndexOf("/") + 1));
    const documentHash = pre?.documentHash ?? digest(raw), editorHash = pre?.editorHash ?? editorHashOf(raw, documentHash);
    const recorded = pre?.recorded !== undefined ? pre.recorded : readDocument(this.app, path, fm), priority = recorded ? recorded.priority : fm.orbit_priority || undefined;
    return {
      ...(recorded?.state === "loading" ? { state: recorded.state } : {}),
      values: {
        owner: documentOwner(fm), authors: documentAuthors(fm), permission: recorded ? recorded.permission : fm.orbit_permission || "team",
        editors: loginList(recorded ? [...recorded.editors] : fm.orbit_editors), ...(priority !== undefined ? { priority } : {}),
      },
      assignees: loginList(recorded ? [...recorded.assignees] : fm.orbit_assignees),
      source: { path, documentHash, editorHash, ...(boardKind ? { boardKind } : {}) },
    };
  }
  async verifyCandidate(rec, actor) {
    const file = this.fileAt(rec.source.path);
    this.assertSourceEditor(rec, file, actor);
    const raw = await this.vault.read(file);
    this.assertSourceEditor(rec, file, actor);
    if (digest(raw) !== rec.source.documentHash) fail("Source document changed. Refresh before accepting it.");
  }
  async refreshSource(rec, missingMsg) {
    const file = this.fileAt(rec.source.path);
    if (file instanceof TFile && this.allowedSource(file.path) && digest(await this.vault.read(file)) !== rec.source.documentHash) {
      await this.scan();
      return this.get(rec.id) || fail(missingMsg, "NOT_FOUND");
    }
    return rec;
  }

  createTask(values, id = newId(), options = {}) {
    const actor = this.actor;
    let children;
    if (values && typeof values === "object" && !Array.isArray(values) && values.children !== undefined) {
      ({ children, ...values } = values);
      const ok = c => c && typeof c === "object" && !Array.isArray(c) && Object.keys(c).length === 1 && (
        typeof c.id === "string" ? TASK_ID.test(c.id) && c.id !== id
          : typeof c.title === "string" && c.title.trim() && c.title.length <= 300 && !/[\r\n\0]/.test(c.title)
      );
      const idCount = Array.isArray(children) ? children.filter(c => c?.id).length : 0;
      const uniq = Array.isArray(children) ? new Set(children.filter(c => c.id).map(c => c.id)).size : -1;
      if (!Array.isArray(children) || children.length > 100 || children.some(c => !ok(c)) || uniq !== idCount) {
        return Promise.reject(new Error("Name up to 100 subtasks, each by the id of an existing task or by a one-line title."));
      }
    }
    const created = this.createOne(values, id, options, actor);
    return children ? created.then(r => this.attachChildren(r, children, actor)) : created;
  }
  createOne(values, id, options, actor) {
    return this.enqueue(async () => {
      this.assertActor(actor);
      await this.readyAccess();
      await this.indexReady();
      validateTaskPatch(values);
      values = clone(values);
      this.validateRelations(id, values);
      if (!values.title?.trim()) fail("Task title is required.", "INVALID_ARGUMENT");
      if (!TASK_ID.test(id)) fail("Invalid task ID.", "INVALID_ARGUMENT");
      if (this.diagnostics.length) fail("Resolve workspace diagnostics before creating tasks.", "NOT_READY");
      const source = options.sourceRecord;
      if (source) await this.verifyCandidate(source, actor);
      const tracked = source && this.promotedTask(source.id);
      if (tracked) { options.onReuse?.(tracked); return tracked; }
      if (this.get(id) || this.journal.get("task", id)) fail("Task already exists; nothing was overwritten.");
      const assignees = loginList(values.assignees ?? values.assignee);
      const member = source && assignees.includes(actor) ? actor : assignees[0] || actor;
      const parent = !source && !assignees.length && values.parentId ? this.get(values.parentId) : null;
      const beside = Boolean(parent?.source.personal);
      const p = beside ? this.siblingTaskPath(parent.source.path) : await this.memberTaskPath(member);
      this.assertActor(actor);
      await this.ensureStore();
      this.assertActor(actor);
      const file = this.fileAt(p);
      if (file && !(file instanceof TFile)) fail("The member task path is not a Markdown file.");
      if (beside && !file) fail("The parent task note disappeared; refresh before adding a subtask.");
      this.assertAccess(file ? "edit" : "create", p, { ...(file ? { doc: this.accessDoc(this.documents.get(p)) } : {}), actor });
      const raw = file ? await this.vault.read(file) : "", snapshot = this.documentSnapshot(p, raw);
      if (file) { this.assertSourceEditor(snapshot, file, actor); assertCanEdit(snapshot, actor); this.assertEditDoc(p, snapshot, actor); }
      const now = new Date().toISOString();
      const data = {
        version: 1, id, owner: actor, title: values.title.trim(), status: "todo", assignees,
        priority: "none", permission: "team", editors: [], parentId: "", labels: [], project: "", cycle: "",
        due: "", note: "", decisionId: "", blockedBy: [], rank: values.rank ?? -Date.now(), archived: false,
        ...values, createdAt: now, createdBy: actor, updatedAt: now, updatedBy: actor,
      };
      delete data.assignee;
      delete data.description;
      data.assignees = assignees;
      data.title = values.title.trim();
      if (source) {
        Object.assign(data, { sourceId: source.id, sourceBlock: source.source.linkId || "", note: source.source.path });
        if (source.source.headingLink && source.source.headingLink.length <= 1024) data.sourceHeading = source.source.headingLink;
      }
      const content = source ? [values.description, stripMarkers(source.source.text)].filter(s => s?.trim()).join("\n\n") : values.description || "";
      const kind = source ? "accept-candidate" : "create-task";
      const intent = await this.audit({ action: `${kind}-intent`, actor, taskId: id, path: p, after: data });
      if (source) await this.verifyCandidate(source, actor);
      const check = () => {
        this.assertActor(actor);
        this.plugin.validateNotePath(p);
        if (!this.allowedSource(p)) fail("The member task note left the allowed scope.");
        if (this.get(id) || this.journal.get("task", id)) fail("Task already exists; nothing was overwritten.");
        if (source) this.assertSourceEditor(source, this.fileAt(source.source.path), actor);
        this.validateRelations(id, data);
        assertCanEdit({ values: data, assignees }, actor, values);
        options.beforeWrite?.();
      };
      const prepare = cur => this.prepareWritten(p, personalMod().appendTask(cur, data, content, this.taskContext(p, data)), this.members(), "Member task note exceeds 1 MiB; no text was written.");
      await this.queueEdit(p, async () => {
        if (file) {
          await processNote(this.vault, file, cur => {
            this.assertSourceEditor(snapshot, file, actor);
            check();
            if (digest(cur) !== snapshot.source.documentHash) fail("Member task document changed; refresh before creating a task.");
            const liveDoc = this.documentSnapshot(p, cur);
            assertCanEdit(liveDoc, actor);
            this.assertEditDoc(p, liveDoc, actor);
            return prepare(cur);
          });
        } else {
          check();
          this.assertAccess("create", p, { actor });
          if (this.fileAt(p)) fail("Member task note appeared; retry without replacing it.");
          await this.vault.create(p, prepare(this.personalDocument(member)));
        }
      });
      await this.audit({ action: `${kind}-completed`, actor, taskId: id, intent, path: p });
      await this.scan();
      return this.get(id);
    });
  }

  propertyOptions(p) {
    const ext = this.plugin.extension;
    let section = null, location = null;
    try { section = ext?.sectionOf?.(p) ?? null; location = ext?.locationOf?.(p) ?? null; } catch { section = null; location = null; }
    return { path: p, section, location };
  }
  assertActor(actor) { this.assertWrite(); if (this.actor !== actor) fail("Identity changed before the workspace write.", "CONFLICT"); }
  assertEditorClean(p, expectedHash) {
    const { shownText, plain } = openEditorMod();
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
      const { view } = leaf, shown = view.file?.path === p ? shownText(view) : undefined;
      if (typeof shown === "string" && digest(plain(shown)) !== expectedHash) {
        fail("The source editor has unsaved or newer text. Save it and refresh before a board/API edit.", "CONFLICT");
      }
    }
  }
  assertSourceEditor(rec, file = this.fileAt(rec.source.path), actor = this.actor) {
    this.assertActor(actor);
    if (!(file instanceof TFile) || file.path !== rec.source.path || this.fileAt(rec.source.path) !== file || !this.allowedSource(file.path)) {
      fail("Source moved, was replaced, or left the watched scope. Refresh before writing.", "CONFLICT");
    }
    this.plugin.validateNotePath(file.path);
    const q = this.quarantine.get(file.path);
    if (q) fail(t("Orbit cannot index {path}, so it is not edited from here until the note is repaired: {error}", { path: file.path, error: q.message }));
    this.assertEditorClean(rec.source.path, rec.source.editorHash || rec.source.documentHash);
  }
  requireFile(p, msg) {
    const file = this.fileAt(p);
    if (!(file instanceof TFile) || !this.allowedSource(file.path)) fail(msg, "NOT_FOUND");
    return file;
  }
  async auditedProcess(file, { action, actor, writer = actor, taskId, patch, rec, expectedHash, changedMsg, beforeWrite, queued = false }, transform) {
    const intent = await this.audit({ action: `${action}-intent`, actor, taskId, ...(patch !== undefined ? { patch } : {}), path: file.path });
    const run = () => processNote(this.vault, file, raw => {
      this.assertSourceEditor(rec, file, writer);
      beforeWrite?.();
      const rawHash = digest(raw);
      if (rawHash !== expectedHash) fail(changedMsg, "CONFLICT");
      const liveDoc = this.documentSnapshot(file.path, raw, { documentHash: rawHash });
      this.assertEditDoc(file.path, liveDoc, writer);
      return transform(raw, rawHash, liveDoc);
    });
    await (queued ? this.queueEdit(file.path, run) : run());
    return intent;
  }

  async writeManaged(rec, patch, action = "task-update", actor = this.actor, beforeWrite = () => {}) {
    this.assertWrite();
    await this.readyAccess();
    validateTaskPatch(patch);
    patch = clone(patch);
    this.assertSourceEditor(rec);
    const writer = this.actor;
    assertCanEdit(rec, writer, patch);
    if (patch.status === "done" && rec.source.checkStatus !== "done" && primaryText(rec).includes("🔁")) {
      fail("Recurring task notes cannot be completed through Board or Bases. Use an inline Tasks task for recurrence; Orbit does not clone task-note identities.");
    }
    const file = this.requireFile(rec.source.path, "Task source is missing or excluded."), repairs = await this.movesRead();
    this.assertEditDoc(file.path, this.documents.get(file.path), writer);
    const intent = await this.auditedProcess(file, {
      action, actor, writer, taskId: rec.id, patch, rec, expectedHash: rec.source.documentHash,
      changedMsg: "Task note changed; refresh before writing.", beforeWrite, queued: Boolean(rec.source?.personal),
    }, (raw, rawHash, liveDoc) => {
      const members = this.members(), live = this.parsedRecords(file.path, raw, rawHash, members).find(i => i.id === rec.id);
      if (!live?.source.managed) fail("Task identity changed.");
      assertCanEdit(live, writer, patch);
      this.validateRelations(rec.id, { ...live.values, ...patch }, live.values);
      if (live.source.personal) {
        assertCanEdit(liveDoc, writer);
        const { updatePersonalTask } = personalMod();
        const known = live.values.links || [], hints = repairs ? this.metaHints(live.source.text, file.path) : [];
        const base = { ...(repairs ? this.staleRelations(live.values, hints) : null), ...patch };
        if (repairs && patch.links) base.links = this.followLinks(patch.links, patch.links.map(p => (hints.length === known.length && hints[known.indexOf(p)]) || null));
        let next = updatePersonalTask(raw, rec.id, base, this.taskContext(file.path, { ...live.values, ...base }));
        if (next !== raw) {
          const write = { ...base, updatedAt: new Date().toISOString(), updatedBy: writer };
          next = updatePersonalTask(raw, rec.id, write, this.taskContext(file.path, { ...live.values, ...write }));
        }
        return this.prepareWritten(file.path, next, members);
      }
      const changes = {};
      for (const [k, field] of Object.entries(MAP)) if (patch[k] !== undefined) changes[field] = patch[k];
      if (repairs && patch.note === undefined && this.staleRelations({ note: live.values.note })?.note) changes.orbit_related_note = this.follow(live.values.note);
      if (patch.assignees !== undefined || patch.assignee !== undefined) changes.orbit_assignees = loginList(patch.assignees ?? patch.assignee);
      const bp = { ...(patch.status !== undefined ? { status: patch.status } : {}), ...(patch.title !== undefined ? { title: patch.title } : {}) };
      return patchProperties(Object.keys(bp).length ? patchBlock(raw, rec, bp, false, members) : raw, changes, this.propertyOptions(file.path));
    });
    await this.audit({ action: `${action}-completed`, actor, taskId: rec.id, intent, path: file.path });
  }
  async dropSecondCopies(id, removed, actor) {
    let written = false;
    for (const otherId of removed) {
      const other = this.get(otherId), list = other?.values.related;
      if (!Array.isArray(list) || !list.includes(id) || this.quarantine.has(other.source.path)) continue;
      const related = list.filter(o => o !== id);
      if (!canEdit(other, actor, { related }) || this.accessDenied(this.accessVerdict("edit", other.source.path, { doc: this.accessDoc(this.documents.get(other.source.path)), actor }))) continue;
      try {
        await this._updateTask(otherId, { related }, { expectedHeads: other.heads, skipScan: true });
        written = true;
      } catch (e) { this.warn("workspace.second-relation-kept", { id, otherId, error: errMsg(e) }); }
    }
    if (written) await this.scan();
  }
  patchedItem(path, raw, rec, patch) {
    const next = patchBlock(raw, rec, patch, false, this.members());
    if (rec.source.stable) return next;
    let found = null;
    try { found = this.parsedRecords(path, next).find(item => item.id === rec.id); } catch {}
    if (!found?.source.stable || found.source.line !== rec.source.line) fail("Orbit cannot give this item an ID of its own where it stands, so nothing was changed. Edit the item in its note, then try again.");
    return next;
  }
  updateTask(id, patch, options = {}) { return this.enqueue(() => this._updateTask(id, patch, options)); }
  async _updateTask(id, patch, options = {}) {
    this.assertWrite();
    await this.readyAccess();
    await this.indexReady();
    validateTaskPatch(patch);
    patch = clone(patch);
    const actor = this.actor;
    options.beforeWrite?.();
    let rec = this.get(id) || fail("Native task not found; refresh the watched folders.", "NOT_FOUND");
    rec = await this.refreshSource(rec, "Native task not found; refresh the watched folders.");
    if (patch.links !== undefined && !rec.source.personal) fail("Only tasks in member task notes can link several documents.");
    if (patch.mentions !== undefined && !rec.source.personal) fail("Only tasks in member task notes can link mentions.");
    if (this.diagnostics.length) fail("Resolve workspace diagnostics before source edits.", "NOT_READY");
    this.assertSourceEditor(rec);
    assertCanEdit(rec, actor, patch);
    this.assertEditDoc(rec.source.path, this.documents.get(rec.source.path), actor);
    if (options.expectedHeads && !sameJson(options.expectedHeads, rec.heads)) fail("Task changed after display; review before saving.", "CONFLICT");
    if (patch.links) patch.links = storedLinks(patch.links, options.movedLinks || rec.movedLinks);
    this.validateRelations(id, { ...rec.values, ...patch }, rec.values);
    const stored = Array.isArray(rec.values.related) ? rec.values.related : [], related = patch.related || stored;
    const relatedNoop = has(patch, "related") && !options.beforeWrite && Object.keys(patch).length === 1 && stable(stored) === stable(related);
    if (!relatedNoop) {
      if (rec.source.documentTask) {
        if (patch.note !== undefined && patch.note !== rec.source.path) fail("Document task source paths cannot be changed by a task patch.");
        const { note: _, ...props } = patch;
        await this.updateDocument(rec.source.path, props, rec.source.documentHash, options);
      } else if (rec.source.managed) {
        await this.writeManaged(rec, patch, "task-update", actor, options.beforeWrite);
      } else {
        const diffKeys = Object.keys(patch).filter(k => !sameJson(patch[k], rec.values[k]));
        if (!options.nativeToggle && patch.status && (patch.status === "done") !== (rec.values.status === "done")) {
          if (!["todo", "done"].includes(patch.status)) fail("Reopen this inline task with its checkbox before selecting another workflow status.");
          if (diffKeys.length > 1) fail("Save the other edits first, then complete this inline task separately so Tasks recurrence stays intact.");
          return this._toggleTask(id, options.expectedHeads || rec.heads, options);
        }
        if (patch.note !== undefined && patch.note !== rec.source.path) fail("Inline task source paths cannot be changed by a task patch.");
        if (diffKeys.some(k => !["title", "status", "assignee", "assignees", "note"].includes(k))) fail("Inline tasks support title, status and people. Use a task note for advanced properties.");
        const file = this.requireFile(rec.source.path, "Source is outside the watched scope or missing.");
        const intent = await this.auditedProcess(file, {
          action: "source-edit", actor, taskId: id, patch, rec, expectedHash: rec.source.documentHash,
          changedMsg: "Source document changed. Refresh before editing.", beforeWrite: options.beforeWrite,
        }, raw => {
          const live = this.parsedRecords(file.path, raw).find(i => i.id === id);
          assertCanEdit(live, actor, patch);
          this.validateRelations(id, { ...live.values, ...patch }, live.values);
          return this.patchedItem(file.path, raw, rec, patch);
        });
        await this.audit({ action: "source-edit-completed", actor, taskId: id, intent, path: file.path });
      }
      if (!options.skipScan) await this.scan();
    }
    await this.dropSecondCopies(id, stored.filter(o => !related.includes(o)), actor);
    return this.get(id);
  }
  computeTasksApiToggle(rec, raw, tasks, status) {
    const { editableLines } = require("../orbit-core/markdown/source-lines");
    const members = this.members(), { line, endLine } = rec.source;
    if (digest(raw) !== rec.source.documentHash || editableLines(raw, line, endLine).lines.join("\n") !== rec.source.text) fail("Source changed before Tasks API toggle.");
    assertCanEdit(this.parsedRecords(rec.source.path, raw, undefined, members).find(i => i.id === rec.id), this.actor, { status });
    const edit = editableLines(patchBlock(raw, rec, {}, false, members), line), targetLine = edit.lines[0];
    const quotePrefix = /^((?:[ \t]*>[ \t]?)+)/.exec(targetLine)?.[1] || "", plainLine = targetLine.slice(quotePrefix.length);
    const result = tasks.executeToggleTaskDoneCommand(plainLine, rec.source.path);
    if (typeof result !== "string" || !result.trim()) fail("Tasks returned no editable Markdown.");
    if (result.trimEnd() === plainLine.trimEnd()) fail("Tasks could not toggle this task.");
    const stripQ = l => (quotePrefix && l.startsWith(quotePrefix) ? l.slice(quotePrefix.length) : l.replace(/^(?:[ \t]*>[ \t]?)+/, ""));
    const output = result.split(/\r?\n/).map(l => (quotePrefix ? stripQ(l) : l));
    const rows = output.map((l, idx) => (/^\s*(?:[-*+]|\d+[.)])\s+\[[^\]]\]/.test(l) ? idx : -1)).filter(idx => idx >= 0);
    const completed = rows.filter(idx => /^\s*(?:[-*+]|\d+[.)])\s+\[[xX]\]/.test(output[idx]));
    const original = rows.length === 1 ? rows[0] : status === "done" && completed.length === 1 ? completed[0] : -1;
    if (original < 0) fail("Tasks returned ambiguous recurring identities; review the task in its source.");
    if (rows.length > 1 && rec.source.endLine !== rec.source.line) fail("Complete recurring tasks with continuation text in Tasks directly; Orbit will not guess which occurrence owns those lines.");
    const anchorOf = l => /\s+\^([\w-]+)\s*$/.exec(l)?.[1], origAnchor = anchorOf(plainLine);
    for (const idx of rows) {
      const nextId = idx === original ? rec.id : newId(), retAnchor = anchorOf(output[idx]);
      const anchor = idx === original ? origAnchor || retAnchor : retAnchor && retAnchor !== origAnchor ? retAnchor : quotePrefix ? "" : `orbit-${nextId}`;
      const text = output[idx].replace(/\s*<!--\s*orbit-(?:id:[0-9a-f-]{36}|status:[a-z-]+)\s*-->/g, "").replace(/\s+\^[\w-]+\s*$/, "").trimEnd();
      output[idx] = `${text}${anchor === `orbit-${nextId}` ? "" : ` <!-- orbit-id:${nextId} -->`}${anchor ? ` ^${anchor}` : ""}`;
    }
    edit.replaceLine(0, quotePrefix ? output.map(l => (l ? `${quotePrefix}${l}` : quotePrefix.trimEnd())) : output);
    return edit.render();
  }
  toggleTask(id, expectedHeads, options = {}) { return this.enqueue(() => this._toggleTask(id, expectedHeads, options)); }
  async _toggleTask(id, expectedHeads, options = {}) {
    await this.readyAccess();
    await this.indexReady();
    const actor = this.actor;
    options.beforeWrite?.();
    let rec = this.get(id) || fail("Refresh the source task first.", "NOT_FOUND");
    rec = await this.refreshSource(rec, "Refresh the source task first.");
    if (!Array.isArray(expectedHeads) || !sameJson(rec.heads, expectedHeads)) fail("Query the task, then provide current expectedHeads before toggling.", Array.isArray(expectedHeads) ? "CONFLICT" : "INVALID_ARGUMENT");
    if (rec.source.checkbox === null && !rec.source.documentTask) fail("Accept this candidate as a task first.", "CONFLICT");
    const status = rec.values.status === "done" ? "todo" : "done";
    if (rec.source.managed || rec.source.documentTask) return this._updateTask(id, { status }, { ...options, expectedHeads });
    this.assertWrite();
    this.assertSourceEditor(rec);
    assertCanEdit(rec, actor, { status });
    this.assertEditDoc(rec.source.path, this.documents.get(rec.source.path), actor);
    if (this.diagnostics.length || !sameJson(rec.heads, expectedHeads)) fail("Source changed or has diagnostics; refresh before toggling.", "CONFLICT");
    const tasks = this.app.plugins?.plugins?.["obsidian-tasks-plugin"]?.apiV1;
    if (typeof tasks?.executeToggleTaskDoneCommand !== "function") {
      if (primaryText(rec).includes("🔁")) fail("Enable Tasks 7.2+ or toggle this recurring task in its source; Orbit will not approximate recurrence.");
      return this._updateTask(id, { status }, { ...options, expectedHeads, nativeToggle: true });
    }
    const file = this.requireFile(rec.source.path, "Source left the watched scope.");
    const initialRaw = await this.vault.read(file);
    this.assertSourceEditor(rec, file, actor);
    this.assertEditDoc(file.path, this.documentSnapshot(file.path, initialRaw), actor);
    const prepared = this.computeTasksApiToggle(rec, initialRaw, tasks, status);
    const intent = await this.auditedProcess(file, {
      action: "tasks-api-toggle", actor, taskId: id, patch: { status }, rec,
      expectedHash: rec.source.documentHash, changedMsg: "Source changed before Tasks API toggle.",
      beforeWrite: () => {
        options.beforeWrite?.();
        if (this.app.plugins?.plugins?.["obsidian-tasks-plugin"]?.apiV1 !== tasks) fail("Tasks provider changed; retry after refreshing.");
      },
    }, () => prepared);
    await this.audit({ action: "tasks-api-toggle-completed", actor, taskId: id, intent, path: file.path });
    await this.scan();
    return this.get(id);
  }
  pinTask(id, options = {}) {
    return this.enqueue(async () => {
      const { expectedHeads, beforeWrite } = options, actor = this.actor;
      this.assertWrite();
      await this.readyAccess();
      await this.indexReady();
      if (this.diagnostics.length) fail("Resolve workspace diagnostics before linking source tasks.");
      const rec = this.get(id) || fail("Task is no longer indexed.");
      if (expectedHeads && !sameJson(rec.heads, expectedHeads)) fail("Source changed before pinning. Review the current revision.");
      if (rec.source.stable) return rec;
      this.assertWrite();
      this.assertSourceEditor(rec);
      assertCanEdit(rec, actor);
      const file = this.fileAt(rec.source.path);
      if (!(file instanceof TFile) || !this.allowedSource(file.path) || this.diagnostics.length) fail("Source cannot be pinned safely.");
      this.assertEditDoc(file.path, this.documents.get(file.path), actor);
      let pinnedHash, frontmatter = null;
      const intent = await this.auditedProcess(file, {
        action: "pin-source", actor, taskId: id, rec, expectedHash: rec.source.documentHash,
        changedMsg: "Source document changed. Refresh before linking.", beforeWrite,
      }, raw => {
        assertCanEdit(this.parsedRecords(file.path, raw).find(i => i.id === id), actor);
        if (rec.source.structure === "document") frontmatter = splitFrontmatter(raw, parseYaml).properties;
        const next = frontmatter ? raw : this.patchedItem(file.path, raw, rec, {});
        pinnedHash = digest(next);
        return next;
      });
      if (frontmatter) await this.saveRecorded(file.path, { documentId: rec.id }, { frontmatter });
      await this.audit({ action: "pin-source-completed", actor, taskId: id, intent, path: file.path });
      await this.scan();
      const pinned = this.get(id);
      if (!pinned || pinned.source.documentHash !== pinnedHash) fail("Source changed after pinning. Review it before linking.");
      return pinned;
    });
  }
  async linkMention(id, taskId, expectedHeads, link = true, { beforeWrite } = {}) {
    this.assertWrite();
    if (typeof id !== "string" || !id || typeof taskId !== "string" || !taskId) fail("Provide the mention id and the taskId.");
    if (!Array.isArray(expectedHeads)) fail("Query the task, then provide expectedHeads for a guarded update.");
    const task = this.get(taskId);
    if (!task || isCand(task)) fail("Native task not found; refresh the watched folders.");
    if (!task.source.personal) fail("Only tasks in member task notes can link mentions.");
    const cur = Array.isArray(task.values.mentions) ? task.values.mentions : [];
    if (!link) return cur.includes(id) ? this.updateTask(taskId, { mentions: cur.filter(x => x !== id) }, { expectedHeads, beforeWrite }) : task;
    const mention = this.get(id);
    if (!mention || !isCand(mention)) fail("Select a mention or decision-request candidate.");
    if (cur.includes(id)) return task;
    const holder = this.findRecord(i => i.source.managed && i.id !== taskId && (i.values.sourceId === id || (i.values.mentions || []).includes(id)));
    if (holder) fail(holder.values.sourceId === id ? "This mention was converted to a task already." : "This mention is linked to another task already. Unlink it there first.");
    return this.updateTask(taskId, { mentions: [...cur, id] }, { expectedHeads, beforeWrite });
  }
  promotedTask(id) { return this.findRecord(i => i.source.managed && i.values.sourceId === id); }
  async promote(id, values, { notes, onReuse, beforeWrite } = {}) {
    values ??= {};
    if (typeof values !== "object" || Array.isArray(values) || Object.keys(values).some(k => !PROMOTE_FIELDS.includes(k))) fail("Unsupported conversion field.", "INVALID_ARGUMENT");
    this.assertWrite();
    let rec = this.get(id);
    const tracked = () => {
      const existing = this.promotedTask(id);
      if (existing) onReuse?.(existing);
      return existing;
    };
    let existing = tracked();
    if (existing) return existing;
    if (!rec || !isCand(rec)) fail("Select a mention or decision-request candidate.", "NOT_FOUND");
    if (this.diagnostics.length) fail("Resolve workspace diagnostics before accepting a candidate.", "NOT_READY");
    if (!rec.source.stable) {
      try { rec = await this.pinTask(id, { expectedHeads: rec.heads, beforeWrite }); }
      catch (e) { notes?.push?.(errMsg(e)); rec = this.get(id) || rec; }
      existing = tracked();
      if (existing) return existing;
    }
    return this.createTask(
      { title: rec.values.title, assignees: rec.assignees, priority: rec.values.priority, status: "todo", note: rec.source.path, ...clone(values) },
      stableId(`accepted\0${rec.source.path}\0${rec.id}`), { sourceRecord: rec, onReuse, beforeWrite },
    );
  }

  async syncDiscussionProjections() {
    if (this.syncingDiscussions) return this.syncingDiscussions;
    let jRev;
    try { jRev = this.journal.revision?.(); } catch { jRev = undefined; }
    const gate = jRev === undefined ? null : `${this.actor}\0${jRev}\0${this.recordsRevision}`;
    if (gate !== null && gate === this.discussionGate && typeof this.discussionSignature === "string") return;
    const textDigest = r => r.source.hash || digest(r.source.text);
    this.syncingDiscussions = (async () => {
      const actor = this.actor, byTask = new Map();
      for (const r of this.journal.list("comment")) if (r.values.taskId) pushMap(byTask, r.values.taskId, [r.id, r.heads]);
      const notes = [...this.records.values()].filter(r => r.source?.personal).map(r => [r.id, textDigest(r)]);
      const sig = JSON.stringify([actor, [...byTask], notes]);
      if (sig === this.discussionSignature) { this.discussionGate = gate; return; }
      this.projectedComments ||= new Map();
      let complete = true;
      for (const [id, heads] of byTask) {
        const task = this.records.get(id);
        if (!task?.source.personal || !canEdit(task, actor, { admin: false })) continue;
        if (this.projectedComments.get(id) === JSON.stringify([actor, heads, textDigest(task)])) continue;
        try {
          const after = await this.syncTaskComments(id);
          this.projectedComments.set(id, JSON.stringify([actor, heads, after?.source?.text ? textDigest(after) : ""]));
        } catch { complete = false; }
      }
      if (complete) { this.discussionSignature = sig; this.discussionGate = gate; }
    })().finally(() => { this.syncingDiscussions = null; });
    return this.syncingDiscussions;
  }
  syncTaskComments(taskId) {
    const actor = this.actor;
    return this.enqueue(async () => {
      await this.readyAccess();
      await this.indexReady();
      for (let attempt = 0; ; attempt++) {
        this.assertActor(actor);
        const rec = this.get(taskId) || this.journal.get("task", taskId) || fail("Task is no longer indexed.");
        if (!rec.source?.personal) return rec;
        if (this.diagnostics.length) fail("Resolve workspace diagnostics before projecting comments.");
        const file = this.fileAt(rec.source.path);
        if (!attempt && file instanceof TFile && this.allowedSource(file.path) && digest(await this.vault.read(file)) !== rec.source.documentHash) { await this.scan(); continue; }
        this.assertSourceEditor(rec, file, actor);
        assertCanEdit(rec, actor);
        this.assertEditDoc(file.path, this.documents.get(file.path), actor);
        const changed = await this.queueEdit(file.path, async () => {
          const raw = await this.vault.read(file), { syncComments } = personalMod();
          if (digest(raw) !== rec.source.documentHash) fail("Task document changed; refresh before projecting comments.");
          if (syncComments(raw, taskId, this.journal.list("comment")) === raw) return false;
          await processNote(this.vault, file, cur => {
            this.assertSourceEditor(rec, file, actor);
            if (digest(cur) !== rec.source.documentHash) fail("Task document changed; refresh before projecting comments.");
            const liveDoc = this.documentSnapshot(file.path, cur), members = this.members();
            this.assertEditDoc(file.path, liveDoc, actor);
            assertCanEdit(this.parsedRecords(file.path, cur, undefined, members).find(i => i.id === taskId), actor);
            assertCanEdit(liveDoc, actor);
            return this.prepareWritten(file.path, syncComments(cur, taskId, this.journal.list("comment")), members);
          });
          return true;
        });
        if (!changed) return rec;
        await this.scan();
        return this.get(taskId);
      }
    });
  }

  scheduleRepair() { if (!this.disposed) this.armTimer("repairTimer", 2500, () => { void this.repairRelations().catch(() => {}); }); }
  needsRepair(data, text, p, title) { return Boolean(this.staleRelations(data, this.metaHints(text, p))) || personalMod().staleParentLabel(text, title); }
  async repairRelations() {
    const actor = this.actor;
    if (this.disposed || !validLogin(actor)) return;
    await this.scan();
    return this.enqueue(async () => {
      try { this.assertActor(actor); } catch { return; }
      await this.readyAccess();
      if (this.diagnostics.length) return;
      if (!(await this.movesRead())) { this.repairScheduledFor = null; return; }
      const files = new Map(), title = id => this.records.get(id)?.values.title;
      for (const r of this.records.values()) {
        if (!r.source?.personal || this.documents.get(r.source.path)?.values.owner !== actor || !canEdit(r, actor, { admin: false })) continue;
        if (this.needsRepair(r.values, r.source.text, r.source.path, title(r.values.parentId))) pushMap(files, r.source.path, r.id);
      }
      let wrote = false;
      for (const [p, ids] of files) {
        const rec = this.records.get(ids[0]);
        try {
          const file = this.fileAt(p);
          this.assertSourceEditor(rec, file, actor);
          this.assertEditDoc(p, this.documents.get(p), actor);
          await this.queueEdit(p, () => processNote(this.vault, file, raw => {
            this.assertSourceEditor(rec, file, actor);
            if (digest(raw) !== rec.source.documentHash) fail("Member task note changed; the next run repairs it.");
            const liveDoc = this.documentSnapshot(p, raw);
            assertCanEdit(liveDoc, actor);
            this.assertEditDoc(p, liveDoc, actor);
            const { parsePersonalTasks, updatePersonalTask } = personalMod();
            let next = raw;
            for (const id of ids) {
              const task = parsePersonalTasks(next)?.tasks.find(i => i.data.id === id);
              if (!task || !this.needsRepair(task.data, task.text, p, title(task.data.parentId))) continue;
              const patch = this.staleRelations(task.data, this.metaHints(task.text, p)) || {};
              next = updatePersonalTask(next, id, patch, this.taskContext(p, { ...task.data, ...patch }));
            }
            this.prepareWritten(p, next);
            wrote ||= next !== raw;
            return next;
          }));
        } catch {}
      }
      if (wrote) await this.scan();
    }).then(() => this.tidyTaskFiles());
  }
  isFolderRolled(p, folder) { return personalMod().isRolledTaskPath(p) && p.startsWith(folder) && !p.slice(folder.length).includes("/"); }
  quarantinedDuplicatePages(live) {
    const folder = dirOf(live);
    return [...this.quarantine.entries()].filter(([p, q]) => q.stage === "duplicate-id" && this.isFolderRolled(p, folder)).map(([p]) => p);
  }
  async healRolledDuplicates(actor, live) {
    const pages = this.quarantinedDuplicatePages(live);
    if (!pages.length) return 0;
    await this.readyAccess();
    const liveFile = this.fileAt(live);
    if (!(liveFile instanceof TFile) || !this.allowedSource(live)) return 0;
    const liveRec = [...this.records.values()].find(r => r.source.path === live);
    if (liveRec) this.assertSourceEditor(liveRec, liveFile, actor);
    const { parsePersonalTasks, removeBlocks, sameTaskBlock } = personalMod();
    const rawLive = await this.vault.read(liveFile), liveParsed = parsePersonalTasks(rawLive);
    if (!liveParsed || this.documentSnapshot(live, rawLive).values.owner !== actor) return 0;
    const liveTasks = new Map(liveParsed.tasks.map(task => [task.data.id, task]));
    let healed = 0;
    for (const page of pages) {
      const pageFile = this.fileAt(page);
      if (!(pageFile instanceof TFile) || !this.allowedSource(page)) continue;
      try {
        this.assertActor(actor);
        if (pageFile.path !== page || this.fileAt(page) !== pageFile || !this.allowedSource(page)) continue;
        this.plugin.validateNotePath(page);
        const rawPage = await this.vault.read(pageFile), snap = this.documentSnapshot(page, rawPage);
        if (snap.values.owner !== actor) continue;
        assertCanEdit(snap, actor);
        this.assertEditDoc(page, snap, actor);
        this.assertEditorClean(page, snap.source.editorHash || snap.source.documentHash);
        const parsed = parsePersonalTasks(rawPage);
        if (!parsed) continue;
        const dupIds = parsed.tasks.filter(t => liveTasks.has(t.data.id) && sameTaskBlock(liveTasks.get(t.data.id), t)).map(t => t.data.id);
        if (!dupIds.length) continue;
        const nextPage = removeBlocks(rawPage, dupIds).raw;
        if (Buffer.byteLength(nextPage, "utf8") > this.scope.maxFileBytes) continue;
        scanMarkdown(page, nextPage, parseYaml, this.members());
        await this.queueEdit(page, () => processNote(this.vault, pageFile, cur => {
          this.assertActor(actor);
          this.assertEditDoc(page, this.documentSnapshot(page, cur), actor);
          if (digest(cur) !== digest(rawPage)) fail("Rolled task note changed during duplicate cleanup.");
          return nextPage;
        }));
        await this.audit({ action: "tasks-deduplicated", actor, ids: dupIds, path: page, live });
        healed += dupIds.length;
        await this.scan();
      } catch {}
    }
    return healed;
  }
  async tidyTaskFiles({ now = Date.now() } = {}) {
    if (this.tidying) return this.tidying;
    this.tidying = (async () => {
      const actor = this.actor;
      if (this.disposed || !validLogin(actor) || this.diagnostics.length || Date.now() < (this.tidyAfter || 0)) return null;
      const span = this.plugin.logger?.span?.("tasks.rollover"), result = { returned: 0, rolled: 0, pages: [], failed: 0, skipped: "" };
      let deduplicated = 0;
      try {
        const live = this.ownTaskFile(actor);
        if (!live) { result.skipped = "no-task-file"; return result; }
        const back = this.returnPlan(actor, live), dupPages = this.quarantinedDuplicatePages(live);
        const due = !back.size ? await this.rollDue(actor, live, now) : false;
        if (!back.size && !due && !dupPages.length) { result.skipped = "nothing-due"; return result; }
        if (!back.size && !dupPages.length && !(await this.rollPlan(actor, live, now)).size) {
          await this.markRolled(actor, now);
          result.skipped = "nothing-eligible";
          return result;
        }
        const { withSyncHold, whyNotSettled } = holdMod(), unsettled = await whyNotSettled(this.app);
        if (unsettled) { result.skipped = unsettled; this.tidyAfter = Date.now() + 600000; return result; }
        await withSyncHold(this.app, { reason: "moving finished tasks" }, async () => {
          await this.scan();
          await this.enqueue(async () => {
            this.assertActor(actor);
            if (this.diagnostics.length) fail("Resolve workspace diagnostics before moving tasks.");
            deduplicated += await this.healRolledDuplicates(actor, live);
            const move = async (from, to, ids, action) => {
              try { await this.moveTaskBlocks(actor, from, to, ids, action); await this.scan(); return true; }
              catch (e) { result.failed++; this.warn("tasks.rollover-failed", { path: to, error: errName(e) }); await this.scan(); return false; }
            };
            for (const [page, ids] of this.returnPlan(actor, live)) if (await move(page, live, ids, "tasks-returned")) result.returned += ids.length;
            if (!await this.rollDue(actor, live, now)) return;
            const p = await this.rollPlan(actor, live, now);
            await this.markRolled(actor, now);
            for (const [page, ids] of p) if (await move(live, page, ids, "tasks-rolled")) { result.rolled += ids.length; result.pages.push(page); }
          });
          if (result.failed) this.tidyAfter = Date.now() + 600000;
          await this.scan();
        });
        return result;
      } catch (e) {
        result.skipped = e?.beforeWork ? "sync-busy" : "failed";
        this.tidyAfter = Date.now() + 600000;
        if (!e?.beforeWork) this.warn("tasks.rollover-failed", { error: errName(e) });
        return result;
      } finally {
        span?.end({ returned: result.returned, rolled: result.rolled, deduplicated, pages: result.pages.length, failed: result.failed, skipped: result.skipped });
      }
    })().finally(() => { this.tidying = null; });
    return this.tidying;
  }
  ownTaskFile(actor) {
    const { isLiveTaskPath } = personalMod();
    const paths = [...this.documents].filter(([p, doc]) => isLiveTaskPath(p) && doc.values.owner === actor && !this.quarantine.has(p)).map(([p]) => p);
    return paths.length === 1 ? paths[0] : "";
  }
  returnPlan(actor, live) {
    const folder = dirOf(live), p = new Map();
    const rolled = [...this.records.values()].filter(r => {
      const rp = r.source?.path;
      return Boolean(r.source?.personal && this.isFolderRolled(rp, folder) && this.documents.get(rp)?.values.owner === actor && !this.quarantine.has(rp));
    });
    if (!rolled.length) return p;
    const byId = new Map(rolled.map(r => [r.id, r])), children = buildChildMap(rolled, pid => byId.has(pid));
    const roots = new Set(), added = new Set();
    for (const r of rolled) {
      if (isClosed(r.values.status)) continue;
      let root = r;
      const seen = new Set([root.id]);
      while (root.values.parentId && byId.has(root.values.parentId) && !seen.has(root.values.parentId)) {
        seen.add(root.values.parentId);
        root = byId.get(root.values.parentId);
      }
      roots.add(root.id);
    }
    for (const rootId of roots) {
      const stack = [byId.get(rootId)];
      while (stack.length) {
        const cur = stack.pop();
        if (!cur || added.has(cur.id)) continue;
        added.add(cur.id);
        pushMap(p, cur.source.path, cur.id);
        for (const child of [...(children.get(cur.id) || [])].reverse()) stack.push(child);
      }
    }
    return p;
  }
  async changeTimes(records) {
    let touched = new Map();
    try { touched = await this.historyStore.touched(records.map(r => r.id)); } catch { touched = new Map(); }
    return new Map(records.map(r => {
      const rank = Number(r.values.rank), ranked = Number.isFinite(rank) && Math.abs(rank) >= 1e11 ? Math.abs(rank) : 0;
      return [r.id, Math.max(toTime(r.values.updatedAt), toTime(r.values.createdAt), ranked, toTime(touched.get(r.id)))];
    }));
  }
  async rollDue(actor, live, now) {
    if (now - (await this.rolledAt(actor)) < DAY_MS) return false;
    if ((this.fileAt(live)?.stat?.size || 0) > 262144) return true;
    const closed = [...this.records.values()].filter(r => r.source.path === live && r.source.personal && isClosed(r.values.status));
    if (!closed.length) return false;
    const times = await this.changeTimes(closed);
    return closed.some(r => times.get(r.id) > 0 && times.get(r.id) < now - 90 * DAY_MS);
  }
  async rolledAt(actor) {
    if (!this.rollTimes) {
      this.rollTimes = {};
      try {
        const p = this.localFile("rollover.json");
        if (await this.adapter.exists(p)) {
          const s = JSON.parse(await this.adapter.read(p));
          if (s?.schema === 1 && s.last && typeof s.last === "object") this.rollTimes = s.last;
        }
      } catch { this.rollTimes = {}; }
    }
    return Number(this.rollTimes[actor]) || 0;
  }
  async markRolled(actor, now) {
    await this.rolledAt(actor);
    this.rollTimes[actor] = now;
    try {
      await atomicWriteFile(this.adapter, this.localFile("rollover.json"), `${JSON.stringify({ schema: 1, last: this.rollTimes })}\n`, {
        allowHiddenRoots: this.localHiddenRoots(),
      });
    } catch {}
  }
  async linkedBlocks(path) {
    const cache = this.app.metadataCache, resolved = cache?.resolvedLinks, adapter = this.adapter;
    if (!resolved || typeof resolved !== "object") return null;
    const linked = new Set();
    try {
      const folder = place("canvases");
      for (const f of await adapter.exists(folder) ? (await adapter.list(folder)).files.filter(n => /\.canvas$/i.test(n)) : []) {
        const nodes = JSON.parse(await adapter.read(f))?.nodes;
        for (const node of Array.isArray(nodes) ? nodes : []) {
          const b = /^#\^(orbit-[0-9a-f-]{36})$/.exec(String(node?.subpath || ""));
          if (node?.type === "file" && node.file === path && b) linked.add(b[1]);
        }
      }
    } catch { return null; }
    for (const [source, targets] of Object.entries(resolved)) {
      if (source === path || !/\.md$/i.test(source) || !targets || !has(targets, path)) continue;
      let refs = null;
      try { refs = typeof cache.getCache === "function" ? cache.getCache(source) : cache.getFileCache?.(this.fileAt(source)); } catch { refs = null; }
      if (!refs) return null;
      for (const ref of [...(refs.links || []), ...(refs.embeds || []), ...(refs.frontmatterLinks || [])]) {
        const b = /#\^(orbit-[0-9a-f-]{36})\s*$/.exec(String(ref?.link || ""));
        if (b) linked.add(b[1]);
      }
    }
    return linked;
  }
  async rollPlan(actor, live, now) {
    const p = new Map(), linked = await this.linkedBlocks(live);
    if (!linked) return p;
    const all = [...this.records.values()], own = all.filter(r => r.source.path === live && r.source.personal);
    const times = await this.changeTimes(own), children = buildChildMap(all), byId = new Map(all.map(r => [r.id, r]));
    const settled = r => r.source.path === live && r.source.personal === true && isClosed(r.values.status)
      && times.get(r.id) > 0 && times.get(r.id) < now - 30 * DAY_MS && !linked.has(r.source.blockId) && canEdit(r, actor, { admin: false });
    const whole = new Map(), visiting = new Set();
    const movable = r => {
      if (whole.has(r.id)) return whole.get(r.id);
      if (visiting.has(r.id)) return false;
      visiting.add(r.id);
      const res = settled(r) && (children.get(r.id) || []).every(movable);
      visiting.delete(r.id);
      whole.set(r.id, res);
      return res;
    };
    const moving = new Set(own.filter(movable).map(r => r.id));
    for (let again = true; again;) {
      again = false;
      for (const r of all) if (!moving.has(r.id)) {
        for (const id of Array.isArray(r.values?.blockedBy) ? r.values.blockedBy : []) {
          for (let up = byId.get(id); up && moving.has(up.id); up = byId.get(up.values.parentId)) { moving.delete(up.id); again = true; }
        }
      }
    }
    for (const root of own.filter(r => moving.has(r.id) && !moving.has(r.values.parentId))) {
      const ids = [], stack = [root];
      let newest = 0;
      while (stack.length) {
        const r = stack.pop();
        ids.push(r.id);
        newest = Math.max(newest, times.get(r.id));
        stack.push(...(children.get(r.id) || []).filter(c => moving.has(c.id)).reverse());
      }
      const page = personalMod().rolledTaskPath(live, newest);
      if (!p.has(page)) p.set(page, []);
      p.get(page).push(...ids);
    }
    return p;
  }
  rolledDocument(member, p, eol) {
    const { MANAGED_NOTICE, rolledTitle, emptyRegion } = personalMod();
    return `${serialize({ added: todayIso(), updated: todayIso(), ...pageProperties(member) })}\n${MANAGED_NOTICE}\n\n# ${rolledTitle(p)}\n\n${emptyRegion("\n")}`.replace(/\r?\n/g, eol);
  }
  async moveTaskBlocks(actor, from, to, ids, action) {
    this.assertActor(actor);
    await this.readyAccess();
    if (!ids.length) return;
    const { isRolledTaskPath, parsePersonalTasks, removeBlocks, insertBlocks, sameTaskBlock, updatePersonalTask } = personalMod();
    const fromFile = this.fileAt(from), toFile = this.fileAt(to), first = this.records.get(ids[0]), members = this.members();
    if (!first || ids.some(id => this.records.get(id)?.source.path !== from)) fail("A task to move is no longer in its note.");
    this.assertSourceEditor(first, fromFile, actor);
    if (toFile && !(toFile instanceof TFile)) fail("The member task path is not a Markdown file.");
    if (!toFile && !isRolledTaskPath(to)) fail("The member task note is missing.");
    this.plugin.validateNotePath(to);
    this.personalPaths.add(to);
    if (!this.allowedSource(to)) fail("The member task note is explicitly excluded.");
    this.assertEditDoc(from, this.documents.get(from), actor);
    this.assertAccess(toFile ? "edit" : "create", to, { ...(toFile ? { doc: this.accessDoc(this.documents.get(to)) } : {}), actor });
    await this.queueEdits([from, to], async () => {
      const rawFrom = await this.vault.read(fromFile), rawTo = toFile ? await this.vault.read(toFile) : null;
      if (digest(rawFrom) !== this.files.get(from) || (toFile && digest(rawTo) !== this.files.get(to))) fail("A member task note changed; the next run moves the tasks.");
      const fromDoc = this.documentSnapshot(from, rawFrom), toDoc = toFile ? this.documentSnapshot(to, rawTo) : null;
      assertCanEdit(fromDoc, actor);
      this.assertEditDoc(from, fromDoc, actor);
      if (toFile) { this.assertSourceEditor(toDoc, toFile, actor); assertCanEdit(toDoc, actor); this.assertEditDoc(to, toDoc, actor); }
      else this.assertAccess("create", to, { actor });
      const base = rawTo ?? this.rolledDocument(fromDoc.values.owner || actor, to, rawFrom.includes("\r\n") ? "\r\n" : "\n");
      const there = new Map((parsePersonalTasks(base)?.tasks || []).map(t => [t.data.id, t])), taken = removeBlocks(rawFrom, ids);
      for (const b of taken.blocks) if (there.has(b.data.id) && !sameTaskBlock(there.get(b.data.id), b)) {
        fail("A task is in both member task notes with different data; both are kept for review.");
      }
      const fresh = taken.blocks.filter(b => !there.has(b.data.id)), moved = new Set(ids), title = id => this.records.get(id)?.values.title;
      const ctx = (p, data, inside) => ({
        path: p,
        parent: !data.parentId ? null
          : inside(data.parentId) ? { title: title(data.parentId), path: p, blockId: `orbit-${data.parentId}` }
            : moved.has(data.parentId) ? { title: title(data.parentId), path: to, blockId: `orbit-${data.parentId}` }
              : this.parentLink(data.parentId) || null,
      });
      let nextTo = insertBlocks(base, fresh);
      for (const b of fresh) nextTo = updatePersonalTask(nextTo, b.data.id, {}, ctx(to, b.data, id => moved.has(id) || there.has(id)));
      let nextFrom = taken.raw;
      for (const t of parsePersonalTasks(nextFrom)?.tasks || []) if (moved.has(t.data.parentId)) nextFrom = updatePersonalTask(nextFrom, t.data.id, {}, ctx(from, t.data, () => false));
      for (const [p, text] of [[to, nextTo], [from, nextFrom]]) this.prepareWritten(p, text, members, "Member task note exceeds 1 MiB; no text was written.");
      const check = () => { this.assertActor(actor); if (!this.allowedSource(to) || !this.allowedSource(from)) fail("The member task note left the allowed scope."); };
      check();
      let created = null;
      if (toFile) {
        await processNote(this.vault, toFile, cur => { check(); if (digest(cur) !== digest(rawTo)) fail("A member task note changed; the next run moves the tasks."); return nextTo; });
      } else {
        if (this.fileAt(to)) fail("Member task note appeared; retry without replacing it.");
        created = await this.vault.create(to, nextTo);
      }
      try {
        await processNote(this.vault, fromFile, cur => {
          this.assertSourceEditor(first, fromFile, actor);
          check();
          if (digest(cur) !== digest(rawFrom)) fail("A member task note changed; the next run moves the tasks.");
          return nextFrom;
        });
      } catch (err) {
        try {
          const f = created || toFile;
          if (digest(await this.vault.read(f)) === digest(nextTo)) {
            if (created) { if (typeof this.vault.delete === "function") await this.vault.delete(f); else await this.adapter.remove(to); }
            else await processNote(this.vault, f, cur => (digest(cur) === digest(nextTo) ? rawTo : cur));
          }
        } catch (undo) { this.warn("tasks.rollover-undo-failed", { path: to, error: errName(undo) }); }
        throw err;
      }
    });
    for (const id of ids) this.explained.set(id, this.flushes);
    await this.audit({ action, actor, ids, path: from, to });
  }
  movedBetweenTaskFiles([before, after]) {
    const only = s => Object.keys(s).every(k => k === "id" || k === "source") && s.source && Object.keys(s.source).length === 1 && typeof s.source.path === "string";
    if (!only(before) || !only(after)) return false;
    const a = before.source.path, b = after.source.path;
    const { isPersonalTaskPath } = personalMod();
    return isPersonalTaskPath(a) && isPersonalTaskPath(b) && dirOf(a) === dirOf(b);
  }

  boardFolder() { return `${place("boards")}/default`; }
  async boardLayout() { const nodes = await this.foldBoardFiles(); this.noteBoardFold(nodes); return { nodes, revision: this.boardRevision || 0 }; }
  noteBoardFold(nodes) {
    const key = stable(nodes);
    if (key === this.boardKey) return false;
    this.boardKey = key;
    this.boardRevision = (this.boardRevision || 0) + 1;
    return true;
  }
  async foldBoardFiles(onUnreadable) {
    const { parse: parseLayout, fold: foldLayout, fileOwner } = boardLayoutMod();
    const adapter = this.adapter, folder = this.boardFolder(), lists = [], cache = this.boardLists ||= new Map();
    const generation = this.boardGeneration;
    const files = this.boardListing || (await adapter.exists(folder) ? (await adapter.list(folder)).files : []);
    if (generation === this.boardGeneration) this.boardListing = files;
    const listed = new Set(files);
    for (const file of files) {
      const stat = this.fileAt?.(file)?.stat;
      const rel = file.startsWith(`${folder}/`) ? file.slice(folder.length + 1) : file.slice(file.lastIndexOf("/") + 1);
      if (!fileOwner(rel) || (stat?.size || 0) > 4194304) continue;
      const stamp = stampOf(stat, false), cached = cache.get(file);
      if (cached && (cached.written || (stamp && cached.stamp === stamp))) { lists.push(cached.list); continue; }
      assertPhysicalPath(adapter.getBasePath?.(), file);
      try {
        const list = parseLayout(await adapter.read(file));
        if (generation === this.boardGeneration) cache.set(file, { stamp, list });
        lists.push(list);
      } catch (err) {
        cache.delete(file);
        this.boardListing = null;
        onUnreadable?.(err);
      }
    }
    for (const f of [...cache.keys()]) if (!listed.has(f)) cache.delete(f);
    return foldLayout(lists, { now: Date.now() });
  }
  journalHolds() {
    try { const s = this.journal?.held?.(); return Boolean(s && (s.records?.length || s.files?.length)) || Boolean(this.journal?.errors?.()?.length); }
    catch { return true; }
  }
  setBoardLayout({ nodes } = {}) {
    const actor = this.actor;
    const run = (this.boardQueue || Promise.resolve()).then(async () => {
      this.assertActor(actor);
      await this.indexReady();
      this.assertActor(actor);
      const { parse: parseLayout, serialize: serializeLayout, merge: mergeLayout, node: layoutNode, fileName, MAX_NODES } = boardLayoutMod();
      if (!Array.isArray(nodes) || nodes.length > MAX_NODES || nodes.some(i => !layoutNode(i))) {
        fail("Provide nodes as a list of { id, x, y, at }: a task id, two finite numbers and an ISO time.");
      }
      const device = accountStateMod().deviceIdOf(this.app) || fail("This device has no Orbit device ID yet. Reload Orbit Identity, then move the card again.");
      const adapter = this.adapter, folder = this.boardFolder(), p = `${folder}/${fileName(actor, device)}`;
      assertPhysicalPath(adapter.getBasePath?.(), p);
      if (nodes.length) await this.ensureFolder(folder);
      this.assertActor(actor);
      const before = await adapter.exists(p) ? await adapter.read(p) : "";
      const generation = this.boardGeneration, conflicts = [];
      const guarded = nodes.some(n => n.base !== undefined);
      if (guarded) this.boardListing = null;
      const peers = await this.foldBoardFiles(guarded ? err => { throw err; } : undefined), preserved = this.quarantinedPersistedIds();
      if (guarded && generation !== this.boardGeneration) fail("The whiteboard changed while Orbit was reading it.");
      const complete = Boolean(this.stateKey) && !this.diagnostics.length && !this.hasQuarantinedTaskSource() && !this.journalHolds();
      const exists = id => !complete || this.records.has(id) || preserved.has(id) || this.archivedIds?.has(id) || Boolean(this.journal.get("task", id)) || Boolean(this.journal.heldRecord?.("task", id));
      const text = serializeLayout(mergeLayout(parseLayout(before), nodes, exists, {
        peers, now: Date.now(), onConflict: (id, current) => conflicts.push({ id, current }),
      }));
      this.assertActor(actor);
      if (text !== before) {
        await adapter.write(p, text);
        (this.boardLists ||= new Map()).set(p, { stamp: "", list: parseLayout(text), written: true });
        if (!this.boardListing?.includes(p)) this.boardListing = null;
      }
      await this.boardLayoutChanged();
      return { path: p, changed: text !== before, ...(conflicts.length ? { conflicts } : {}) };
    });
    this.boardQueue = run.catch(() => {});
    return run;
  }
  async boardLayoutChanged() { if (!this.disposed && this.noteBoardFold(await this.foldBoardFiles())) this.app.workspace.trigger("orbit-board-layout:changed"); }
  boardFileChanged(p) {
    if (this.disposed || typeof p !== "string" || !within(p, place("boards"))) return;
    this.boardGeneration = (this.boardGeneration || 0) + 1;
    this.boardListing = null;
    this.boardLists?.delete(p);
    this.armTimer("boardTimer", 300, () => { void this.boardLayoutChanged().catch(() => {}); });
  }
  async openSource(id) {
    const rec = this.get(id) || fail("Source is unavailable.");
    const file = this.requireFile(rec.source.path, "Source is outside the watched scope.");
    await this.app.workspace.getLeaf(false).openFile(file, { eState: { line: rec.source.line } });
  }
  async createDocument(path, content = "", { authorship = "agent" } = {}) {
    if (!["agent", "operator"].includes(authorship)) fail("authorship is agent or operator.", "INVALID_ARGUMENT");
    this.assertWrite();
    const actor = this.actor;
    await this.readyAccess();
    this.plugin.validateNotePath(path);
    this.assertAccess("create", path, { actor });
    if (typeof content !== "string" || content.length > 1048576) fail("Document content is too large.", "INVALID_ARGUMENT");
    if (await this.adapter.exists(path)) fail("Document exists; nothing was overwritten.", "CONFLICT");
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (parent && !await this.adapter.exists(parent)) fail("Create the approved destination folder first.", "NOT_FOUND");
    const parsed = splitFrontmatter(content, parseYaml);
    let fm = parsed.properties, section = null;
    if (inStore(path) || agentFolderOf(path) !== null || fm.workspace === "agent") section = "agent";
    else { try { section = this.plugin.extension?.sectionOf?.(path) ?? null; } catch { section = null; } }
    const kind = kindOf(fm, { section, path });
    if (kind === "agent-file") {
      const own = new Set([...KINDS["agent-file"].required, ...KINDS["agent-file"].optional]), model = new Set([...ORDER, ...LEGACY_KEYS]);
      fm = Object.fromEntries(Object.entries(fm).filter(([k]) => own.has(k) || !model.has(k)));
    } else if (kind !== "member-board") fm = createdProperties(fm, actor, authorship);
    if (!fm.added) fm.added = todayIso();
    if (!fm.updated) fm.updated = fm.added;
    this.assertActor(actor);
    this.plugin.validateNotePath(path);
    this.assertAccess("create", path, { actor });
    let text;
    try {
      text = `${serialize(fm)}${parsed.body}`;
      const planned = plan(text, { path, section });
      if (!planned.refused && planned.changed) text = planned.text;
    } catch { text = `---\n${stringifyYaml(ordered(fm)).trimEnd()}\n---\n${parsed.body}`; }
    const file = await this.vault.create(path, text);
    await this.audit({ action: "create-document", actor, path });
    return { path: file.path, authors: Array.isArray(fm.Author) ? fm.Author : [] };
  }
  async updateDocument(path, patch, expectedHash, options = {}) {
    this.assertWrite();
    const actor = this.actor;
    await this.readyAccess();
    await this.indexReady();
    if (!patch || typeof patch !== "object" || Array.isArray(patch) || !Object.keys(patch).length || Object.keys(patch).some(k => !DOC_PATCH_KEYS.has(k))) fail("Unsupported document task field.", "INVALID_ARGUMENT");
    validateTaskPatch(patch);
    patch = clone(patch);
    if (typeof expectedHash !== "string" || !/^[0-9a-f]{64}$/.test(expectedHash)) fail("Provide the current full document hash before editing properties.", "INVALID_ARGUMENT");
    this.plugin.validateNotePath(path);
    const file = this.requireFile(path, "Document is missing or outside the allowed scope.");
    if (this.diagnostics.length) fail("Resolve workspace diagnostics before editing document properties.", "NOT_READY");
    const raw = await this.vault.read(file), snapshot = this.documentSnapshot(path, raw);
    if (snapshot.source.documentHash !== expectedHash) fail("Document changed; refresh before editing properties.", "CONFLICT");
    const checkAuthor = cur => {
      const fm = splitFrontmatter(cur, parseYaml).properties, policy = readDocument(this.app, path, fm);
      const rec = this.documentSnapshot(path, cur, { fm, recorded: policy });
      assertCanEdit(rec, actor, patch);
      assertPolicyRevision(options.policyRevision, policy);
      this.assertEditDoc(path, rec, actor);
      if (fm.orbit_kind !== "document-task" && Object.keys(patch).some(k => !DOC_META_KEYS.has(k))) fail("Mark the source as orbit_kind: document-task before editing its execution properties.", "INVALID_ARGUMENT");
      const task = this.parsedRecords(path, cur).find(i => i.source.structure === "document");
      if (task) this.validateRelations(task.id, { ...task.values, ...patch }, task.values);
      else if (patch.decisionId) this.validateRelations(stableId(path), patch);
      return fm;
    };
    this.assertSourceEditor(snapshot, file, actor);
    checkAuthor(raw);
    const intent = await this.audit({ action: "document-properties-intent", actor, path, patch });
    const recorded = {}, changes = {};
    for (const [k, v] of Object.entries(patch)) if (["priority", "permission", "editors", "decisionId"].includes(k)) recorded[k] = v; else if (MAP[k]) changes[MAP[k]] = v;
    if (patch.assignees !== undefined || patch.assignee !== undefined) recorded.assignees = loginList(patch.assignees ?? patch.assignee);
    const check = (cur, shown) => {
      this.assertSourceEditor(shown, file, actor);
      options.beforeWrite?.();
      if (digest(cur) !== shown.source.documentHash) fail("Document changed; refresh before editing properties.", "CONFLICT");
      return checkAuthor(cur);
    };
    const whole = this.parsedRecords(path, raw).find(i => i.source.structure === "document");
    if (whole && !whole.source.stable) recorded.documentId = whole.id;
    const needsRecord = Object.keys(recorded).length > 0;
    let written, saved;
    if (Object.keys(changes).length) {
      if (needsRecord && taskStoreOf(this.app)?.state !== "ready") throw Object.assign(new Error(NOT_LOADED), { code: "NOT_READY" });
      await processNote(this.vault, file, cur => {
        check(cur, snapshot);
        const next = patchProperties(cur, { ...changes, updated: todayIso() }, this.propertyOptions(path));
        this.parseWritten(path, next, this.members());
        written = this.documentSnapshot(path, next);
        return next;
      });
    }
    try {
      if (needsRecord) {
        const frontmatter = check(await this.vault.read(file), written || snapshot);
        saved = await this.saveRecorded(path, recorded, { revision: options.policyRevision, frontmatter });
      } else saved = readDocument(this.app, path);
    } catch (error) {
      if (!written) throw error;
      throw Object.assign(new Error(t("The note was saved, but Orbit could not confirm the shared settings; review both before trying again."), { cause: error }), { code: error?.code || "FAILED" });
    }
    await this.audit({ action: "document-properties-completed", actor, path, intent });
    await this.scan();
    return { path, documentHash: (written || snapshot).source.documentHash, policyRevision: saved.revision };
  }
  async saveRecorded(path, patch, options) {
    const store = taskStoreOf(this.app);
    if (!store) throw Object.assign(new Error(NOT_LOADED), { code: "NOT_READY" });
    const saved = await store.saveDocument(path, patch, options);
    this.outdated.add(path);
    return saved;
  }
  async exportCanvas(ids, { title = "Orbit tasks" } = {}) {
    this.assertWrite();
    const actor = this.actor, { canvasData, MAX_CANVAS_ITEMS } = canvasMod();
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_CANVAS_ITEMS || new Set(ids).size !== ids.length || ids.some(id => typeof id !== "string")) {
      fail("Provide 1–200 unique task/candidate IDs for Canvas export.", "INVALID_ARGUMENT");
    }
    await this.indexReady();
    await this.scan();
    this.assertWrite();
    if (this.diagnostics.length) fail("Resolve workspace diagnostics before Canvas export.", "NOT_READY");
    const records = ids.map(id => this.get(id) || this.journal.get("task", id));
    const check = () => {
      this.assertWrite();
      if (this.actor !== actor) fail("Identity changed before Canvas export.", "CONFLICT");
      for (const r of records) {
        if (!r || Object.keys(r.conflicts || {}).length) fail("An exported task disappeared or needs conflict resolution.", r ? "CONFLICT" : "NOT_FOUND");
        if (r.source) this.assertSourceEditor(r);
      }
    };
    check();
    const data = canvasData(records, { title, actor });
    await this.ensureStore();
    const p = `${place("canvases")}/${newId()}.canvas`;
    this.plugin.validateNotePath(`${place("canvases")}/probe.md`);
    assertPhysicalPath(this.adapter.getBasePath?.(), p);
    check();
    const file = await this.vault.create(p, `${JSON.stringify(data, null, 2)}\n`);
    try { await this.audit({ action: "canvas-created", actor, path: p, taskIds: ids }); }
    catch (e) {
      this.warn("workspace.canvas-history-failed", { path: p, error: e?.message || "Error" });
      throw Object.assign(new Error("Canvas {path} was created, but its history record could not be written. Check that file before you export again."), { values: { path: p } });
    }
    return { path: file.path, count: records.length, snapshot: true };
  }
  dispose() {
    this.disposed = true;
    for (const k of ["timer", "settleTimer", "packTimer", "repairTimer", "boardTimer", "baselineTimer", "persistRetryTimer", "sourceCacheTimer"]) {
      clearTimeout(this[k]);
      this[k] = null;
    }
    void this.writeSourceCache();
    void this.flushHistory({ final: true }).catch(() => {}).finally(() => this.flushBaseline());
    void this._historyStore?.dispose?.()?.catch?.(() => {});
  }
}

module.exports = { WorkspaceService, patchProperties };
