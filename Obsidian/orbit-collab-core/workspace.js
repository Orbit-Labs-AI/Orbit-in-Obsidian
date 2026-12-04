"use strict";
const { parseYaml, stringifyYaml, TFile } = require("obsidian");
const { newId } = require("../orbit-core/runtime/ids");
const { validLogin } = require("../orbit-core/runtime/login");
const { safeNotePath } = require("../orbit-core/storage/vault-paths");
const { STATUSES, PRIORITIES, LEGACY_ROOT, eventPath } = require("../orbit-core/collab/core-constants");
const { place, storeRoot, currentLayout, recordAt, inStore } = require("./store-layout");
const { agentFolderOf } = require("./vault-paths");
const { storeReadme, readmeFolders } = require("./store-pages");
const { DEFAULT_SCOPE, digest, stableId, safePath, archivedPath, hiddenPath, assertPhysicalPath, within, inScope, validateScope, loginList, splitFrontmatter, scanMarkdown, patchBlock, linkChildren, hasConflictMarkers } = require("./markdown");
const { canvasData, MAX_CANVAS_ITEMS } = require("./canvas");
const { assertCanEdit, canEdit } = require("./permissions");
const { appendTask, updatePersonalTask, parsePersonalTasks, staleParentLabel, syncComments, emptyRegion, MANAGED_NOTICE, isPersonalTaskPath, isLiveTaskPath, isRolledTaskPath, rolledTaskPath, rolledTitle, removeBlocks, insertBlocks } = require("./personal-tasks");
const { t } = require("../orbit-core/runtime/i18n");
const { canonicalAuthors, documentAuthors, documentOwner } = require("./document-metadata");
const { HistoryStore, observedItem, involved, stable, changedPair, sameChange } = require("./history-store");
const { ordered, ORDER, KINDS, LEGACY_KEYS, AGENT_ID, kindOf, serialize, plan, pageProperties } = require("./properties");
const { parse: parseLayout, serialize: serializeLayout, fold: foldLayout, merge: mergeLayout, node: layoutNode, fileName, fileOwner, MAX_NODES } = require("./board-layout");
const { deviceIdOf } = require("./account-state");
const { relatedTo, convertedMentions, assignedDocuments } = require("./relevance");
const { compactHistory } = require("./history-compact");
const { refusal, REASONS } = require("./task-graph");
const { todayIso } = require("../orbit-core/runtime/dates");

let _unified = null;
const unifiedStore = () => (_unified ||= require("../orbit-core/storage/unified-store"));
const ORDER_RANK = new Map(ORDER.map((k, i) => [k, i]));
const propertyRank = k => ORDER_RANK.get(k) ?? ORDER.length;
const clone = v => JSON.parse(JSON.stringify(v));
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const lfOf = s => s.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
const editorHashOf = (raw, rawHash) => (raw.includes("\r\n") || raw.charCodeAt(0) === 0xFEFF ? digest(lfOf(raw)) : rawHash);
const mtimeMsOf = s => (typeof s?.mtimeMs === "number" && Number.isFinite(s.mtimeMs) ? s.mtimeMs : typeof s?.mtime === "number" && Number.isFinite(s.mtime) ? s.mtime : s?.mtime instanceof Date ? s.mtime.getTime() : NaN);
const fileStampOf = s => { const ms = mtimeMsOf(s); return Number.isFinite(ms) && ms > 0 ? `${s.size}:${ms}:${s.ctime ?? 0}` : null; };
const boardStampOf = s => { const ms = mtimeMsOf(s); return Number.isFinite(ms) && ms > 0 ? `${s.size}:${ms}` : ""; };

function cloneVal(v) {
  if (!v || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.some(x => x && typeof x === "object") ? clone(v) : v.slice();
  return clone(v);
}

function cloneObj(o) {
  const out = {};
  for (const k of Object.keys(o)) if (o[k] !== undefined) out[k] = cloneVal(o[k]);
  return out;
}

function cloneRecord(rec) {
  if (!rec || typeof rec !== "object") return clone(rec);
  const out = {};
  for (const k of Object.keys(rec)) {
    const v = rec[k];
    if (v === undefined) continue;
    if (!v || typeof v !== "object") out[k] = v;
    else if (k === "values" || k === "source") out[k] = cloneObj(v);
    else if (k === "progress") out[k] = { done: v.done, total: v.total };
    else if (k === "conflicts") out[k] = Object.keys(v).length ? clone(v) : {};
    else out[k] = cloneVal(v);
  }
  return out;
}

const SCAN_BATCH = 24, BASELINE_DELAY_MS = 1000, SCAN_DEBOUNCE_MS = 900, SCAN_MAX_WAIT_MS = 2000;
const RECORDS_DELTA_LOG_LIMIT = 64, CHANGE_BUS_KEY = Symbol.for("orbit.changes.v1");
const PERSIST_RETRY_MS = 30000, PERSIST_RETRY_MAX_MS = 600000;
const SOURCE_CACHE_SCHEMA = 1, SOURCE_CACHE_WRITE_MS = 30000, SOURCE_CACHE_MAX_WAIT_MS = 600000, SOURCE_CACHE_MAX_BYTES = 16777216;
const VOLATILE_SOURCE_KEYS = ["documentHash", "editorHash", "line", "endLine", "primaryLine"];
const EMPTY_RECORDS_DELTA = Object.freeze({ changed: Object.freeze([]), removed: Object.freeze([]), headsOnly: Object.freeze([]) });
const EMPTY_DOCUMENTS_DELTA = Object.freeze({ changed: Object.freeze([]), removed: Object.freeze([]) });
const FLUSH_DELAY_MS = 60000, FLUSH_MAX_MS = 600000, PACK_DELAY_MS = 180000, REPAIR_DELAY_MS = 2500;
const BOARD_FILE_BYTES = 4194304, BOARD_EVENT_MS = 300;
const DAY_MS = 86400000, ROLL_EVERY_MS = DAY_MS, ROLL_BYTES = 262144, ROLL_STALE_MS = 90 * DAY_MS, ROLL_AGE_MS = 30 * DAY_MS, ROLL_PAUSE_MS = 120000, ROLL_RETRY_MS = 600000;
const OBSERVED = "Observed source state, not proof that the observing member authored external changes.";
const MAP = { note: "orbit_related_note", title: "orbit_title", description: "orbit_description", status: "orbit_status", priority: "orbit_priority", labels: "orbit_labels", project: "orbit_project", cycle: "orbit_cycle", due: "orbit_due", decisionId: "orbit_decision", blockedBy: "orbit_blocked_by", rank: "orbit_rank", archived: "orbit_archived", parentId: "orbit_parent_id", permission: "orbit_permission", editors: "orbit_editors", related: "orbit_related" };
const PATCH_KEYS = new Set([...Object.keys(MAP), "assignee", "assignees", "note", "links", "mentions"]);
const DOC_PATCH_KEYS = new Set([...Object.keys(MAP).filter(k => k !== "note"), "assignee", "assignees"]);
const DOC_META_KEYS = new Set(["priority", "permission", "editors", "assignee", "assignees", "decisionId"]);
const PROMOTE_FIELDS = ["title", "description", "assignees", "priority", "due", "labels", "project", "cycle", "status"];
const TASK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const INVALID_FIELD_TEXT = Object.freeze({ title: "Invalid title.", description: "Invalid description.", project: "Invalid project.", cycle: "Invalid cycle.", due: "Invalid due.", decisionId: "Invalid decisionId.", note: "Invalid note.", labels: "Invalid labels.", blockedBy: "Invalid blockedBy." });
const PEOPLE_KEY_RE = /(?:^|[\r\n,{]\s*)(?:["']?(?:Author|Owner|Reviewer|orbit_(?:assignees|author|owner|reviewers))["']?\s*:)/;

const derivedKey = r => `${r.depth ?? ""}\0${r.parentId ?? ""}\0${(r.childIds || []).join(",")}\0${r.progress?.done ?? ""}/${r.progress?.total ?? ""}\0${(r.relatedIds || []).join(",")}`;
const steadyForm = r => {
  const source = { ...r.source };
  for (const k of VOLATILE_SOURCE_KEYS) delete source[k];
  return stable({ ...r, heads: undefined, source });
};
const volatileForm = r => stable([r.heads, VOLATILE_SOURCE_KEYS.map(k => r.source?.[k] ?? null)]);
const recordChange = (a, b) => (steadyForm(a) !== steadyForm(b) ? "changed" : volatileForm(a) === volatileForm(b) ? "" : "heads");
const sameDocument = (a, b) => a.file === b.file && a.documentKey === b.documentKey && stable([a.values, a.assignees, a.source]) === stable([b.values, b.assignees, b.source]);
const primaryText = r => r.source.text.split("\n")[(r.source.primaryLine ?? r.source.line) - r.source.line] || "";
const stripMarkers = s => String(s).replace(/[ \t]*<!--\s*orbit-[\s\S]*?-->/g, "").replace(/[ \t]+\^orbit-[\w-]+(?=\s|$)/g, "");
const historyPath = p => typeof p === "string" && (within(p, place("history")) || within(p, place("historyPacks")));
const deltaSize = d => d.changed.length + d.removed.length + (d.headsOnly?.length || 0);
const frozenDelta = d => Object.freeze(Object.fromEntries(Object.entries(d).map(([k, list]) => [k, Object.freeze([...list])])));
const invalidPatch = msg => Object.assign(new Error(msg), { code: "INVALID_ARGUMENT" });
const hasLegacyOrbit = fm => Boolean(fm && typeof fm === "object" && Object.keys(fm).some(k => k.startsWith("orbit_")));

function namesPeople(raw, aliases = []) {
  if (raw.includes("@") || PEOPLE_KEY_RE.test(raw)) return true;
  for (let i = 0; i < aliases.length; i++) if (raw.includes(aliases[i])) return true;
  return false;
}

function memberAliasesOf(members) {
  const out = [];
  for (const m of members || []) {
    if (Array.isArray(m?.aliases)) for (const a of m.aliases) if (typeof a === "string" && a.trim()) out.push(a.trim());
  }
  return out;
}

function deepFreeze(v) {
  if (!v || typeof v !== "object" || Object.isFrozen(v)) return v;
  Object.freeze(v);
  for (const k of Object.keys(v)) deepFreeze(v[k]);
  return v;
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
  const at = Date.parse(r?.values?.createdAt || ""), rank = Number(r?.values?.rank);
  if (Number.isFinite(at)) return [0, at];
  if (Number.isFinite(rank) && Math.abs(rank) >= 1e11) return [0, Math.abs(rank)];
  return [1, Number.isFinite(rank) ? rank : 0];
}

function validateTaskPatch(patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch) || Object.keys(patch).some(k => !PATCH_KEYS.has(k))) throw invalidPatch("Unsupported native task field.");
  const distinctUuidList = (v, msg) => { if (!Array.isArray(v) || v.length > 100 || v.some(id => typeof id !== "string" || !TASK_ID.test(id)) || new Set(v).size !== v.length) throw invalidPatch(msg); };
  if (patch.mentions !== undefined) distinctUuidList(patch.mentions, "Link up to 100 distinct mentions.");
  if (patch.related !== undefined) distinctUuidList(patch.related, "Relate up to 100 distinct tasks.");
  if (patch.links !== undefined && (!Array.isArray(patch.links) || patch.links.length > 20 || patch.links.some(p => !safeNotePath(p)) || new Set(patch.links).size !== patch.links.length)) throw invalidPatch("Link up to 20 distinct Markdown notes outside private and archive folders.");
  for (const k of ["title", "description", "project", "cycle", "due", "decisionId", "note"]) {
    if (patch[k] !== undefined && (typeof patch[k] !== "string" || patch[k].length > (k === "description" ? 10000 : 1024) || patch[k].includes("\0"))) throw invalidPatch(INVALID_FIELD_TEXT[k]);
  }
  if (patch.title !== undefined && (!patch.title.trim() || patch.title.length > 300 || /[\r\n]/.test(patch.title))) throw invalidPatch("Enter a title of 1–300 characters on one line.");
  if (patch.status !== undefined && !STATUSES.includes(patch.status)) throw invalidPatch("Unknown status.");
  if (patch.priority !== undefined && !PRIORITIES.includes(patch.priority)) throw invalidPatch("Unknown priority.");
  if (patch.permission !== undefined && !["team", "participants", "owner"].includes(patch.permission)) throw invalidPatch("Unknown permission.");
  if (patch.editors !== undefined && (!Array.isArray(patch.editors) || patch.editors.length > 100 || patch.editors.some(l => !validLogin(l)))) throw invalidPatch("Invalid editors.");
  if (patch.parentId !== undefined && patch.parentId !== "" && !TASK_ID.test(patch.parentId)) throw invalidPatch("Invalid parentId.");
  if (patch.assignees !== undefined && (!Array.isArray(patch.assignees) || patch.assignees.length > 100 || patch.assignees.some(v => !validLogin(v)))) throw invalidPatch("Invalid assignees.");
  if (patch.assignee !== undefined && patch.assignee !== "" && !validLogin(patch.assignee)) throw invalidPatch("Invalid assignee.");
  if (patch.rank !== undefined && !Number.isFinite(patch.rank)) throw invalidPatch("Invalid rank.");
  if (patch.archived !== undefined && typeof patch.archived !== "boolean") throw invalidPatch("Invalid archived value.");
  for (const k of ["labels", "blockedBy"]) if (patch[k] !== undefined && (!Array.isArray(patch[k]) || patch[k].length > 100 || patch[k].some(v => typeof v !== "string" || v.length > 100))) throw invalidPatch(INVALID_FIELD_TEXT[k]);
  if (patch.note && !safePath(patch.note)) throw invalidPatch("Use a safe Markdown related-note path.");
  if (patch.due && (!/^\d{4}-\d\d-\d\d$/.test(patch.due) || Number.isNaN(Date.parse(patch.due)) || new Date(patch.due).toISOString().slice(0, 10) !== patch.due)) throw invalidPatch("Use a valid YYYY-MM-DD due date.");
}

function propertyLines(key, value) {
  try { return serialize({ [key]: value }).split("\n").slice(1, -2); }
  catch { return stringifyYaml({ [key]: value }).trimEnd().split(/\r?\n/); }
}

function matchTopYamlKey(line, key) {
  const m = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|([^\s#'":][^:]*))\s*:/.exec(line);
  if (!m) return false;
  if (m[1] !== undefined) { try { return JSON.parse(`"${m[1]}"`) === key; } catch { return m[1] === key; } }
  if (m[2] !== undefined) return m[2].replace(/''/g, "'") === key;
  return m[3].trim() === key;
}

function yamlValueEnd(lines, start) {
  const header = lines[start];
  const colon = header.indexOf(":");
  const rest = colon >= 0 ? header.slice(colon + 1).trim() : "";
  const isBlockScalar = /^[|>][+-]?\d*(?:\s+#.*)?$/.test(rest);
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end];
    if (/^\s+\S/.test(line) || (!isBlockScalar && /^-\s/.test(line))) { end++; continue; }
    if (/^\s*$/.test(line)) {
      let look = end + 1;
      while (look < lines.length && /^\s*$/.test(lines[look])) look++;
      if (look < lines.length && (/^\s+\S/.test(lines[look]) || (!isBlockScalar && /^-\s/.test(lines[look])))) { end = look + 1; continue; }
      if (isBlockScalar && look >= lines.length) { end = look; continue; }
    }
    break;
  }
  return end;
}

function frontmatterBlock(parsed) {
  const open = /^(?:\uFEFF)?---\r?\n/.exec(parsed.prefix)[0], yaml = parsed.frontmatter || "", tail = parsed.prefix.slice(open.length + yaml.length);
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
    const standard = {}, other = {};
    for (const [k, v] of Object.entries(changes)) (ORDER.includes(k) ? standard : other)[k] = v;
    const text = Object.keys(other).length ? editProperties(parsed, block, other, eol) : raw;
    const res = plan(text, { path, section, location, patch: standard });
    if (res.refused) return null;
    const after = splitFrontmatter(res.text, parseYaml).properties;
    const touched = new Set(res.changes.filter(c => c.key && !["format", "patch"].includes(c.what)).map(c => c.key));
    for (const k of new Set([...Object.keys(parsed.properties), ...Object.keys(after), ...Object.keys(changes)])) {
      const wanted = has(changes, k) ? changes[k] : parsed.properties[k];
      if (JSON.stringify(after[k]) !== JSON.stringify(wanted) && (has(changes, k) || !touched.has(k))) return null;
    }
    return res.text;
  } catch { return null; }
}

function editProperties(parsed, block, changes, eol) {
  let yaml = block.yaml;
  if (yaml.trim().startsWith("{")) {
    const fields = new Map();
    let i = yaml.indexOf("{") + 1;
    while (i < yaml.length) {
      while (/[\s,]/.test(yaml[i] || "") && i < yaml.length) i++;
      if (yaml[i] === "}") break;
      const key = /^"(?:[^"\\]|\\.)*"\s*:/.exec(yaml.slice(i));
      if (!key) throw new Error("Unsupported flow frontmatter; edit it in the source.");
      const name = JSON.parse(key[0].slice(0, key[0].lastIndexOf(":")).trim());
      i += key[0].length;
      while (/\s/.test(yaml[i] || "") && i < yaml.length) i++;
      const start = i;
      let depth = 0, quoted = false, escaped = false;
      for (; i < yaml.length; i++) {
        const ch = yaml[i];
        if (quoted) { if (escaped) escaped = false; else if (ch === "\\") escaped = true; else if (ch === '"') quoted = false; continue; }
        if (ch === '"') quoted = true;
        else if (ch === "{" || ch === "[") depth++;
        else if (ch === "}" || ch === "]") { if (!depth) break; depth--; }
        else if (ch === "," && !depth) break;
      }
      if (fields.has(name)) throw new Error("Duplicate frontmatter key; preserve it for review.");
      let end = i;
      while (/\s/.test(yaml[end - 1] || "") && end > start) end--;
      fields.set(name, { start, end });
    }
    const edits = Object.entries(changes).filter(([k]) => fields.has(k)).map(([k, v]) => ({ ...fields.get(k), value: JSON.stringify(v) })).sort((a, b) => b.start - a.start);
    for (const e of edits) yaml = yaml.slice(0, e.start) + e.value + yaml.slice(e.end);
    const add = Object.entries(changes).filter(([k]) => !fields.has(k));
    if (add.length) {
      const end = yaml.lastIndexOf("}");
      yaml = yaml.slice(0, end) + `${fields.size ? "," : ""}${add.map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(",")}` + yaml.slice(end);
    }
  } else {
    for (const [k, v] of Object.entries(changes)) {
      const lines = yaml ? yaml.split(/\r?\n/) : [];
      const hits = lines.map((line, idx) => (matchTopYamlKey(line, k) ? idx : -1)).filter(idx => idx >= 0);
      if (hits.length > 1) throw new Error("Duplicate frontmatter key; preserve it for review.");
      const replacement = propertyLines(k, v);
      if (!hits.length) {
        const after = lines.findIndex(line => { const name = /^([^\s#-][^:]*):/.exec(line)?.[1]?.trim(); return name !== undefined && propertyRank(name) > propertyRank(k); });
        lines.splice(after === -1 ? lines.length : after, 0, ...replacement);
      } else {
        const start = hits[0], end = yamlValueEnd(lines, start);
        const comment = /\s+#.*$/.exec(lines[start]);
        if (comment && replacement.length === 1 && !/^[|>][+-]?\d*/.test(lines[start].slice(lines[start].indexOf(":") + 1).trim())) replacement[0] += comment[0];
        lines.splice(start, end - start, ...replacement);
      }
      yaml = lines.join(eol);
    }
  }
  const wanted = { ...parsed.properties, ...changes }, checked = parseYaml(yaml);
  for (const k of new Set([...Object.keys(wanted), ...Object.keys(checked || {})])) {
    if (JSON.stringify(wanted[k]) !== JSON.stringify(checked?.[k])) throw new Error("Cannot safely patch this frontmatter; edit the source instead.");
  }
  return `${block.open}${yaml}${block.yaml || !yaml || /^\r?\n/.test(block.tail) ? "" : eol}${block.tail}${parsed.body}`;
}

function createdProperties(input, actor, authorship) {
  const fm = { ...input };
  const owner = documentOwner(fm), named = has(fm, "Author") || has(fm, "orbit_author");
  if (has(fm, "origin") || has(fm, "orbit_reviewers")) {
    fm.Author = named ? canonicalAuthors(fm) : [];
    if (owner && !has(fm, "Owner")) fm.Owner = owner;
    delete fm.orbit_author; delete fm.orbit_owner;
    if (!fm.origin) fm.origin = "agent";
    return fm;
  }
  fm.Author = named ? canonicalAuthors(fm) : [authorship === "operator" ? actor : AGENT_ID];
  if (!has(fm, "Owner")) fm.Owner = owner || actor;
  delete fm.orbit_author; delete fm.orbit_owner;
  for (const [k, v] of Object.entries(pageProperties(fm.Owner))) if (!has(fm, k)) fm[k] = v;
  return fm;
}

class WorkspaceService {
  constructor(plugin) {
    this.plugin = plugin; this.app = plugin.app;
    Object.assign(this, {
      version: 1, scope: clone(DEFAULT_SCOPE),
      records: new Map(), files: new Map(), documents: new Map(), roster: [],
      scopeError: "", scopeLoaded: false, diagnostics: [], running: null, pending: false, disposed: false,
      persisted: null, queue: Promise.resolve(), editQueue: new Map(), personalPaths: new Set(),
      queryCache: null, lastCleanScan: null, rosterMemo: null,
      archivedIds: new Set(), archivedMoves: new Set(), movedPaths: null, deletedIds: new Set(),
      historyStore: new HistoryStore(plugin.app.vault.adapter, { cache: this.localFile("history-entries.json"), logger: plugin.logger }),
      flushPlan: null, flushing: null, flushes: 0, explained: new Map(),
      baselineTimer: null, pendingBaseline: null, baselineFlush: null,
      revision: 0, recordsRevision: 0, documentsRevision: 0, stateKey: "", shown: "", shownQuarantine: "[]", journalSeen: undefined, settled: false,
      recordsLog: [], snapshotCache: null, frozenViews: new WeakMap(), relationRowsShown: new Map(), publishedLayout: null, publishedGeneration: null,
      scanWaitStarted: 0, forcedPaths: new Set(), goneOnDisk: new Set(), restored: false, scopeLoading: null, starting: null, listening: false,
      persisting: null, persistQueued: false, persistRetryTimer: null, persistFailures: 0, persistenceIssue: "",
      storeReadyFor: "", writtenParses: new Map(), sourceCacheTimer: null, sourceCacheDirty: false, sourceCacheWrite: null,
      quarantine: new Map(), vaultGeneration: 0, relationMemo: new WeakMap(), projections: new WeakMap(),
      recorded: { archived: new Set(), deleted: new Set() },
      packTimer: null, packStarted: false, packResult: null,
      repairTimer: null, movesSeen: 0, parentTitles: null,
      _taskStore: null, _docMetaCache: new Map(),
    });
    this.firstPublication = new Promise(resolve => { this.firstPublished = resolve; });
  }
  get actor() { return this.plugin.getActor(); }
  localFile(name) { return `${this.plugin.manifest?.dir || `${this.app.vault.configDir || ".obsidian"}/plugins/orbit-identity`}/${name}`; }
  localIndexPath(actor) { return this.localFile(`index/${actor}.json`); }
  taskStore() {
    if (!this._taskStore) {
      const { createUnifiedStore } = unifiedStore();
      this._taskStore = createUnifiedStore({
        adapter: this.app.vault.adapter,
        folderOf: col => place(col),
        actor: () => this.actor || "",
        device: () => deviceIdOf(this.app) || "local",
        cacheFile: this.localFile("tasks-db.cache.json"),
      });
    }
    return this._taskStore;
  }
  docMetaOf(path) { return this._taskStore?.getDocMeta?.(path) || this._docMetaCache.get(path) || null; }
  members() { return this.plugin.getMembers?.() || this.plugin.api?.getMembers?.() || [...this.roster, ...this.plugin.journal.list("member").map(r => ({ id: r.id, ...r.values }))]; }
  enqueue(op) { const res = this.queue.then(op); this.queue = res.catch(() => {}); return res; }
  queueEdit(path, op) {
    const prev = this.editQueue.get(path) || Promise.resolve(), res = prev.then(op), tail = res.catch(() => {});
    this.editQueue.set(path, tail);
    tail.finally(() => { if (this.editQueue.get(path) === tail) this.editQueue.delete(path); });
    return res;
  }
  queueEdits(paths, op) {
    const ordered = [...new Set(paths.filter(Boolean))].sort();
    const next = i => (i >= ordered.length ? op() : this.queueEdit(ordered[i], () => next(i + 1)));
    return next(0);
  }
  async readyAccess() { await this.plugin.access?.ready?.(); }
  accessDoc(source) {
    if (!source?.values) return undefined;
    return {
      owner: source.values.owner || "",
      permission: source.values.permission || "team",
      editors: Array.isArray(source.values.editors) ? source.values.editors : [],
      assignees: Array.isArray(source.assignees) ? source.assignees : (Array.isArray(source.values.assignees) ? source.values.assignees : []),
    };
  }
  accessVerdict(action, path, { doc, to, actor = this.actor } = {}) {
    const host = this.plugin.access;
    return typeof host?.can === "function" ? host.can(action, path, { actor, ...(to !== undefined ? { to } : {}), ...(doc !== undefined ? { doc } : {}) }) : null;
  }
  accessDenied(v) { return Boolean(v && !v.ok && (v.enforced || ["loading", "protected", "manage", "unknown"].includes(v.reason))); }
  assertAccess(action, path, opts = {}) {
    const v = this.accessVerdict(action, path, opts);
    if (!this.accessDenied(v)) return;
    const host = this.plugin.access;
    const owners = Array.isArray(v.owners) && v.owners.length ? ` (${v.owners.map(id => `@${id}`).join(", ")})` : "";
    throw new Error(typeof host?.refusalText === "function" ? host.refusalText(v, action, path) : t("Access rules restrict {action} on {path}{owners}.", { action, path, owners }));
  }
  allowedSource(path) {
    if (!inScope(path, this.scope) && !(safePath(path) && this.personalPaths.has(path) && !this.scope.excludedFolders.some(f => within(path, f)))) return false;
    try { this.plugin.validateNotePath(path); return true; } catch { return false; }
  }
  get(id) { const r = this.records.get(id); return r ? this.view(r) : null; }
  list() { const out = []; for (const r of this.records.values()) out.push(this.view(r)); return out; }
  has(id) { return this.records.has(id); }
  get size() { return this.records.size; }
  quarantined() { return [...this.quarantine].map(([path, e]) => ({ path, message: e.message, since: e.since })); }
  snapshot() {
    const rev = this.recordsRevision;
    if (this.snapshotCache?.revision === rev && this.snapshotCache.records === this.records) return this.snapshotCache.snapshot;
    const views = [], byId = new Map();
    for (const r of this.records.values()) { const v = this.frozenView(r); views.push(v); byId.set(r.id, v); }
    const snapshot = Object.freeze({ revision: rev, size: views.length, restored: this.restored, records: Object.freeze(views), get: id => byId.get(id) || null, has: id => byId.has(id), changes: since => this.recordsChanges(since, rev) });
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
    const quarantine = this.quarantined(), quarantineKey = stable(quarantine.map(e => [e.path, e.message]));
    const shown = stable([quarantineKey, this.diagnostics, this.persistenceIssue]);
    const recordsMoved = records === null || Boolean(records && deltaSize(records)), documentsMoved = documents === null || Boolean(documents && deltaSize(documents));
    const quarantineMoved = quarantineKey !== this.shownQuarantine;
    if (!recordsMoved && !documentsMoved && !archived && !restored && !verified && shown === this.shown) return false;
    this.shown = shown; this.shownQuarantine = quarantineKey;
    if (recordsMoved || quarantineMoved) {
      this.recordsRevision++;
      this.recordsLog.push({ revision: this.recordsRevision, delta: records === null ? null : records || EMPTY_RECORDS_DELTA });
      if (this.recordsLog.length > RECORDS_DELTA_LOG_LIMIT) this.recordsLog.splice(0, this.recordsLog.length - RECORDS_DELTA_LOG_LIMIT);
    }
    if (documentsMoved) this.documentsRevision++;
    this.revision++;
    const payload = Object.freeze({
      revision: this.revision, recordsRevision: this.recordsRevision, documentsRevision: this.documentsRevision,
      records: records === null ? null : frozenDelta(records || EMPTY_RECORDS_DELTA),
      documents: documents === null ? null : frozenDelta(documents || EMPTY_DOCUMENTS_DELTA),
      quarantine: Object.freeze(quarantine.map(e => Object.freeze(e))),
      diagnostics: Object.freeze([...this.diagnostics]),
      persistence: this.persistenceIssue, archived, restored,
    });
    this.firstPublished();
    this.app.workspace.trigger("orbit-workspace:changed", payload);
    this.announce(records === null ? null : recordsMoved ? paths || [] : [], documents === null ? null : documentsMoved ? [...documents.changed, ...documents.removed] : []);
    return true;
  }
  announce(contentChanged, metadataChanged) {
    const bus = this.app[CHANGE_BUS_KEY];
    if (typeof bus?.publish !== "function" || (contentChanged !== null && !contentChanged.length && metadataChanged !== null && !metadataChanged.length)) return;
    try {
      if (contentChanged === null || contentChanged.length) bus.publish("vault.content", { paths: contentChanged });
      if (metadataChanged === null || metadataChanged.length) bus.publish("vault.metadata", { paths: metadataChanged });
    } catch (e) { this.plugin.logger?.warn?.("workspace.announce-failed", { error: e?.name || "Error" }); }
  }
  follow(path, hint = null) {
    if (typeof path !== "string" || !path) return path;
    let next = null;
    try { next = this.plugin.moves?.resolve?.(path) ?? null; } catch { next = null; }
    if (next && next !== path && safeNotePath(next) && !archivedPath(next, this.app)) return next;
    const vault = this.app.vault, base = v => v.split("/").at(-1), to = hint?.path;
    return to && to !== path && hint.target !== path && base(to) === base(path) && !next && !vault.getAbstractFileByPath(path) && safeNotePath(to) && !archivedPath(to, this.app) && vault.getAbstractFileByPath(to) ? to : path;
  }
  metaHints(text, sourcePath) {
    const line = String(text || "").split(/\r?\n/).find(row => /<!-- orbit-meta -->\s*$/.test(row)), start = line ? line.indexOf("文档：") : -1;
    if (start < 0 || typeof this.app.metadataCache?.getFirstLinkpathDest !== "function") return [];
    const paths = [], pat = /\s*(?:·\s*)?\[(?:\\.|[^\]\\])*\]\((<[^>\r\n]*>|[^)\s]*)\)/y;
    pat.lastIndex = start + "文档：".length;
    for (let m; (m = pat.exec(line));) {
      let target = (m[1].startsWith("<") ? m[1].slice(1, -1) : m[1]).split("#")[0];
      try { target = decodeURIComponent(target); } catch {}
      let file = null;
      try { file = target ? this.app.metadataCache.getFirstLinkpathDest(target, sourcePath) : null; } catch { file = null; }
      paths.push({ target, path: typeof file?.path === "string" ? file.path : "" });
    }
    return paths;
  }
  followLinks(links, hints = []) { return [...new Set(links.map((p, i) => this.follow(p, hints.length === links.length ? hints[i] : null)))]; }
  relations(rec) {
    const v = rec?.values, links = Array.isArray(v?.links) && v.links.length > 0;
    const note = typeof v?.note === "string" && v.note !== "" && v.note !== rec.source?.path;
    if (!links && !note) return null;
    const key = `${this.movesSeen}:${this.vaultGeneration}`, cached = this.relationMemo.get(rec);
    if (cached?.key === key) return cached;
    const found = { key, links: links ? this.followLinks(v.links, rec.source?.personal ? this.metaHints(rec.source.text, rec.source.path) : []) : null, note: note ? this.follow(v.note) : null };
    this.relationMemo.set(rec, found);
    return found;
  }
  view(rec) {
    const copy = cloneRecord(rec), moved = this.relations(rec);
    if (moved?.links) copy.values.links = [...moved.links];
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
    const key = moving ? `${this.movesSeen}:${this.vaultGeneration}` : "", cached = this.projections.get(rec);
    if (cached?.key === key) return cached;
    const item = clone(observedItem(rec));
    if (moving && item.values) item.values.note = this.follow(note);
    const found = { key, item, text: stable(item) };
    this.projections.set(rec, found);
    return found;
  }
  quarantinedPersistedIds() {
    const ids = new Set();
    if (!this.quarantine.size || !Array.isArray(this.persisted?.items)) return ids;
    for (const item of this.persisted.items) if (typeof item?.id === "string" && item?.source?.path && this.quarantine.has(item.source.path)) ids.add(item.id);
    return ids;
  }
  hasQuarantinedTaskSource() {
    for (const p of this.quarantine.keys()) if (isPersonalTaskPath(p) || within(p, place("tasks"))) return true;
    return false;
  }
  isStaleRelated(refId, ownerId = "") {
    if (typeof refId !== "string" || !refId || refId === ownerId) return true;
    return this.deletedIds.has(refId) || this.archivedIds.has(refId) || Boolean(this.records.get(refId)?.values?.archived);
  }
  staleRelations(data, hints = []) {
    const patch = {};
    if (Array.isArray(data?.links) && data.links.length) { const links = this.followLinks(data.links, hints); if (stable(links) !== stable(data.links)) patch.links = links; }
    if (typeof data?.note === "string" && data.note) { const note = this.follow(data.note); if (note !== data.note && safePath(note)) patch.note = note; }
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
    for (const entry of sorted) {
      const st = entry.record.values.status, kd = entry.record.nativeKind;
      if (!byStatus.has(st)) byStatus.set(st, []);
      byStatus.get(st).push(entry);
      if (!byKind.has(kd)) byKind.set(kd, []);
      byKind.get(kd).push(entry);
    }
    return (this.queryCache = { recordsRef: this.records, recordsSize: this.records.size, recordsRevision: this.recordsRevision, rawAll, sorted, byStatus, byKind, converted: null, assignedByWho: new Map() });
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
      idx.converted ||= convertedMentions(idx.rawAll);
      let assigned = idx.assignedByWho.get(who);
      if (!assigned) { assigned = assignedDocuments(idx.rawAll, who); idx.assignedByWho.set(who, assigned); }
      ctx = { converted: idx.converted, assignedDocuments: assigned, broadcast: false };
    }
    const needle = text ? text.toLowerCase() : "", out = [];
    for (const entry of candidates) {
      const r = entry.record;
      if ((status && r.values.status !== status) || (kind && r.nativeKind !== kind) || (!includeArchived && r.values.archived)) continue;
      if ((needle && !entry.searchLower.includes(needle)) || (member && !relatedTo(r, who, ctx))) continue;
      out.push(this.view(r));
    }
    return out;
  }
  start() {
    if (!this.starting) { const run = this.startOnce(); this.starting = run; run.catch(() => { if (this.starting === run) this.starting = null; }); }
    return this.starting;
  }
  restore() {
    if (!this.restoring) { const run = this.restoreOnce(); this.restoring = run; run.catch(() => { if (this.restoring === run) this.restoring = null; }); }
    return this.restoring;
  }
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
      catch (e) { this.plugin.logger?.warn?.("workspace.store-check-failed", { error: e?.message || "Error" }); }
    }
    void this.loadArchived();
    await this.scan();
    this.schedulePacking();
  }
  listen() {
    if (this.listening) return;
    this.listening = true;
    const onScope = () => { void this.loadScope().then(() => this.schedule()).catch(e => this.fail(e)); };
    this.plugin.registerEvent(this.app.vault.on("create", f => {
      this.vaultChanged(f.path, f);
      if (f.path === place("scope")) return onScope();
      if (this.allowedSource(f.path)) this.schedule();
    }));
    this.plugin.registerEvent(this.app.vault.on("modify", f => {
      this.boardFileChanged(f.path);
      if (f.path === place("scope")) return onScope();
      if (this.allowedSource(f.path) || f.path === this.scope.rosterSource) this.schedule();
    }));
    this.plugin.registerEvent(this.app.vault.on("delete", f => {
      this.vaultChanged(f.path, f, { removed: true }); this.storeEntryRemoved(f.path, f);
      if (f.path === place("scope")) { this.scopeLoaded = false; this.scopeError = "Shared scope settings were removed. Restore and review them before scanning."; this.fail(new Error(this.scopeError)); return; }
      if (this.dropSource(f.path, "", f) || this.allowedSource(f.path)) this.schedule();
    }));
    this.plugin.registerEvent(this.app.vault.on("rename", (f, oldPath) => {
      this.vaultChanged(f.path, f); this.vaultChanged(oldPath, f); this.storeEntryRemoved(oldPath, f);
      if (oldPath === place("scope") || f.path === place("scope")) return onScope();
      if (hiddenPath(oldPath) && hiddenPath(f.path)) return;
      if ((!this.couldHoldSources(f.path, f) && !this.couldHoldSources(oldPath, f)) || (inStore(oldPath) && inStore(f.path))) return;
      if (validLogin(this.actor)) this.scheduleRepair();
      if (this.allowedSource(Array.isArray(f.children) ? `${f.path}/orbit-scope-probe.md` : f.path)) { this.schedule(); return; }
      if (this.dropSource(oldPath, f.path, f)) this.schedule();
    }));
    this.plugin.registerEvent(this.app.workspace.on("orbit-sync:pulled", d => this.pulled(d)));
    this.plugin.registerEvent(this.app.workspace.on("orbit-identity:lifecycle", () => { if (!this.disposed) this.schedule(); }));
    this.plugin.registerEvent(this.app.workspace.on("orbit-moves:changed", () => {
      if (this.disposed) return;
      this.movesSeen++;
      const changed = this.relationChanges();
      if (changed.length) this.publish({ records: { changed, removed: [], headsOnly: [] }, paths: [...new Set(changed.map(id => this.records.get(id)?.source?.path).filter(Boolean))] });
      if (validLogin(this.actor)) this.scheduleRepair();
    }));
  }
  pulled(detail) {
    if (this.disposed || !detail || typeof detail !== "object") return;
    if (["added", "modified", "deleted", "changed"].some(k => Array.isArray(detail[k]) && detail[k].some(historyPath))) this.historyStore.invalidate?.();
    const dbPaths = ["added", "modified", "deleted", "changed"].flatMap(k => Array.isArray(detail[k]) ? detail[k] : []).filter(p => typeof p === "string" && within(p, place("tasksDb")));
    if (dbPaths.length && this._taskStore) void this._taskStore.invalidate(dbPaths).catch(() => {});
    const named = ["added", "modified", "deleted"].flatMap(k => Array.isArray(detail[k]) ? detail[k] : []).filter(p => typeof p === "string" && /\.md$/i.test(p));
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
    if (typeof p === "string" && this._taskStore && within(p, place("tasksDb"))) void this._taskStore.invalidate([p]).catch(() => {});
    this.boardFileChanged(p);
  }
  storeEntryRemoved(p, f = null) {
    if (typeof p === "string" && inStore(p) && (Array.isArray(f?.children) || /(^|\/)README\.md$/i.test(p) || !p.slice(p.lastIndexOf("/") + 1).includes("."))) this.storeReadyFor = "";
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
      r.relatedIds = r.relatedIds.filter(ref => !this.archivedIds.has(ref) && !this.deletedIds.has(ref) && !this.records.get(ref)?.values?.archived);
    }
    this.stateKey = ""; this.lastCleanScan = null; this.queryCache = null;
    const delta = { changed: [...derivedBefore].filter(([r, k]) => derivedKey(r) !== k).map(([r]) => r.id), removed: ids, headsOnly: [] };
    this.publish({ records: delta, documents: { changed: [], removed: paths }, paths: contentPaths(delta, dropped, this.records) });
    return true;
  }
  movedToArchive(path) {
    const vault = this.app.vault;
    if (typeof path !== "string" || !path || vault.getAbstractFileByPath(path)) return false;
    if (this.archivedMoves.has(path)) return true;
    for (const root of vault.getRoot?.()?.children || []) {
      if (!Array.isArray(root.children) || !archivedPath(root.path, this.app)) continue;
      if (vault.getAbstractFileByPath(`${root.path}/${path}`) || root.children.some(b => Array.isArray(b.children) && vault.getAbstractFileByPath(`${b.path}/${path}`))) return true;
    }
    return false;
  }
  sourceDeleted(path) {
    if (typeof path !== "string" || !path || this.app.vault.getAbstractFileByPath(path)) return false;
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
          known.add(id); live?.add(id);
          if (!this.archivedIds.has(id)) { this.archivedIds.add(id); added = true; }
        }
      }
      if (added && this.stateKey) this.publish({ archived: true });
    } catch (e) { this.plugin.logger?.warn?.("history.removed-items-failed", { error: e?.name || "Error" }); }
  }
  fail(err) { this.diagnostics = [err.message]; this.publish(); }
  schedule() {
    if (this.disposed) return;
    const now = Date.now();
    if (!this.timer) this.scanWaitStarted = now;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; this.scanWaitStarted = 0; void this.scan().catch(e => this.fail(e)); }, Math.max(0, Math.min(SCAN_DEBOUNCE_MS, this.scanWaitStarted + SCAN_MAX_WAIT_MS - now)));
    this.timer?.unref?.();
  }
  scanNow() {
    if (this.disposed) return;
    clearTimeout(this.timer); this.timer = null; this.scanWaitStarted = 0;
    void this.scan().catch(e => this.fail(e));
  }
  loadScope() {
    const load = (this.scopeLoading || Promise.resolve()).catch(() => {}).then(() => this.readScope());
    const settle = () => { if (this.scopeLoading === load) this.scopeLoading = null; };
    this.scopeLoading = load; load.then(settle, settle);
    return load;
  }
  async readScope() {
    if (!this.scopeLoaded) this.scopeError = "Shared scope is being validated; wait before scanning or writing.";
    try {
      const p = place("scope"), adapter = this.app.vault.adapter;
      assertPhysicalPath(adapter.getBasePath?.(), p);
      const exists = await adapter.exists(p);
      if (!exists && this.scopeConfigured) throw new Error("Settings disappeared. Restore the reviewed scope.");
      const next = exists ? validateScope(JSON.parse(await adapter.read(p))) : clone(DEFAULT_SCOPE);
      const moved = JSON.stringify(this.scope) !== JSON.stringify(next), recovered = !this.scopeLoaded;
      this.scope = next; this.scopeConfigured = exists; this.scopeLoaded = true; this.scopeError = "";
      if (moved || recovered) this.scopeLoad = (this.scopeLoad || 0) + 1;
      if (moved) this.app.workspace.trigger("orbit-reviews:changed");
    } catch (e) {
      this.scopeLoaded = false; this.scopeLoad = (this.scopeLoad || 0) + 1;
      this.scopeError = `Shared scope is invalid: ${e.message}`; this.fail(new Error(this.scopeError)); throw new Error(this.scopeError);
    }
  }
  async configure(scope) {
    const next = validateScope({ ...this.scope, ...scope });
    await this.ensureStore();
    const p = place("scope"), adapter = this.app.vault.adapter;
    assertPhysicalPath(adapter.getBasePath?.(), p);
    if (await adapter.exists(p)) JSON.parse(await adapter.read(p));
    await adapter.write(p, `${JSON.stringify(next, null, 2)}\n`);
    await this.loadScope(); await this.scan();
    return clone(this.scope);
  }
  async ensureFolder(path) {
    assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), `${path}/probe.md`);
    let prefix = "";
    for (const part of path.split("/")) {
      prefix = prefix ? `${prefix}/${part}` : part;
      if (!await this.app.vault.adapter.exists(prefix)) {
        try { await this.app.vault.createFolder(prefix); } catch (e) { if (!await this.app.vault.adapter.exists(prefix)) throw e; }
      }
    }
  }
  async ensureStore() {
    this.assertWrite();
    const layout = currentLayout(), root = storeRoot(), ready = `${layout}\0${root}`;
    if (this.storeReadyFor === ready) return;
    for (const folder of readmeFolders(layout)) {
      await this.ensureFolder(folder);
      const p = `${folder}/README.md`;
      if (folder === root && !await this.app.vault.adapter.exists(p)) {
        await this.app.vault.create(p, `${serialize({ added: todayIso(), updated: todayIso() })}\n${storeReadme(layout, root, folder)}`);
      }
    }
    this.storeReadyFor = ready;
  }
  async mirrorLegacy() {
    this.assertWrite();
    const adapter = this.app.vault.adapter;
    if (!await adapter.exists(LEGACY_ROOT)) return;
    await this.plugin.journal.load(); this.assertWrite();
    for (const oldPath of (await adapter.list(LEGACY_ROOT)).files.filter(p => /\/[0-9a-f-]{36}\.json$/.test(p))) {
      assertPhysicalPath(adapter.getBasePath?.(), oldPath, { allowHiddenRoots: [".orbit-collab"] });
      const raw = await adapter.read(oldPath); let at = ""; try { at = JSON.parse(raw).at; } catch {}
      const name = oldPath.split("/").at(-1), target = currentLayout() === 2 ? eventPath({ id: name.slice(0, -5), at }) : `${place("events")}/${name}`;
      if (await adapter.exists(target)) {
        if (await adapter.read(target) !== raw) throw new Error("Agent and legacy event copies differ; keep both and review.");
      } else { await this.ensureFolder(target.slice(0, target.lastIndexOf("/"))); await adapter.write(target, raw); }
    }
    await this.plugin.journal.load();
  }
  assertWrite() {
    if (this.plugin.storeMoving) throw new Error("Orbit is moving its shared records to the new store layout. Try again in a moment.");
    if (this.plugin.settingsTrusted === false) throw new Error("Local exclusions are unavailable; repair settings before writing.");
    if (this.scopeError) throw new Error(this.scopeError);
    if (this.disposed || this.plugin.disposed || !validLogin(this.actor)) throw new Error("Refresh your Git identity before writing collaboration data.");
    if (this.plugin.journal.errors().length) throw new Error("Resolve journal diagnostics before writing.");
  }
  scan() {
    if (this.disposed || this.plugin.storeMoving) return Promise.resolve();
    if (this.running) { this.pending = true; return this.running; }
    this.running = (async () => {
      do { this.pending = false; await this.scanOnce(); } while (this.pending && !this.disposed);
    })().catch(e => { this.fail(e); throw e; }).finally(() => { this.running = null; });
    return this.running;
  }
  async syncRoster() {
    if (!this.scope.rosterSource) { this.roster = []; this.rosterMemo = null; return; }
    const p = this.scope.rosterSource;
    if (!safePath(p)) throw new Error("Unsafe roster source.");
    this.plugin.validateNotePath(p);
    const file = this.app.vault.getAbstractFileByPath(p);
    if (!(file instanceof TFile) || file.stat.size > 1048576) throw new Error("Roster source is missing or too large.");
    const fStamp = fileStampOf(file.stat), rosterStamp = fStamp ? `${p}\0${fStamp}\0${this.actor || ""}\0${currentLayout()}` : null;
    if (rosterStamp && this.rosterMemo?.stamp === rosterStamp) {
      const mp = this.actor ? place("members") : "";
      if (!mp || await this.app.vault.adapter.exists(mp)) { this.roster = this.rosterMemo.roster; return; }
    }
    const raw = await this.app.vault.read(file);
    if (hasConflictMarkers(raw)) throw new Error("Resolve roster source conflicts before refreshing members.");
    const members = new Map();
    for (const m of raw.matchAll(/^\|\s*`([A-Za-z0-9-]+)`\s*\|/gm)) {
      const id = m[1].toLowerCase(); if (validLogin(id)) members.set(id, { id, label: m[1], source: "roster" });
    }
    if (!members.size) throw new Error("Roster contains no table rows with a backtick-quoted GitHub login in the first column.");
    this.roster = [...members.values()].sort((a, b) => a.id.localeCompare(b.id));
    if (this.actor) {
      await this.ensureStore();
      const target = place("members"), adapter = this.app.vault.adapter;
      assertPhysicalPath(adapter.getBasePath?.(), target);
      const next = `${JSON.stringify({ schema: 1, source: p, sourceHash: digest(raw), members: this.roster }, null, 2)}\n`;
      const prev = await adapter.exists(target) ? await adapter.read(target) : null;
      if (prev) JSON.parse(prev);
      if (prev !== next) await adapter.write(target, next);
    }
    if (rosterStamp) this.rosterMemo = { stamp: rosterStamp, roster: this.roster };
  }
  async scanOnce() {
    const span = this.plugin.logger?.span?.("workspace.scan");
    try { return await this.scanSources(); }
    catch (e) { this.plugin.logger?.warn?.("workspace.scan-failed", { error: e?.message }); throw e; }
    finally { span?.end({ files: this.files.size, items: this.records.size, quarantined: this.quarantine.size }); }
  }
  async scanSources() {
    if (this.scopeLoading) await this.scopeLoading.catch(() => {});
    if (this.scopeError) throw new Error(this.scopeError);
    if (this.plugin.settingsTrusted === false) throw new Error("Local exclusions are unavailable; scanning is stopped.");
    const generation = this.scopeLoad || 0;
    const scopeChanged = () => Boolean(this.scopeError) || generation !== (this.scopeLoad || 0);
    const checkScope = () => { if (scopeChanged()) throw new Error(this.scopeError || "Watched scope changed during scanning. Refresh before continuing."); };
    const moved = this.movedPaths = new Set(), left = p => [...moved].some(pre => within(p, pre));
    await this.syncRoster(); checkScope();
    const sourceFiles = this.app.vault.getMarkdownFiles().filter(f => this.allowedSource(f.path));
    if (sourceFiles.length > this.scope.maxFiles) throw new Error("Watched scope exceeds 5000 notes. Narrow the folders before scanning.");
    this.orderSources(sourceFiles, p => (isLiveTaskPath(p) ? 0 : isRolledTaskPath(p) ? 2 : 1));
    const members = this.members(), aliases = memberAliasesOf(members), context = this.parseContext(members), layout = this.layoutContext(), parsed = this.parsed ||= new Map();
    const fits = p => p?.context === context || p?.context === layout;
    const listedPaths = new Set(sourceFiles.map(f => f.path)), forced = new Set(this.forcedPaths), goneBefore = this.goneOnDisk;
    this.goneOnDisk = new Set();
    let parseChanged = false, rescan = false;
    const leftOnDisk = p => { moved.add(p); this.goneOnDisk.add(p); if (!goneBefore.has(p)) rescan = true; };
    for (const p of [...parsed.keys()]) if (!listedPaths.has(p)) { parsed.delete(p); parseChanged = true; }
    for (const p of [...this.writtenParses.keys()]) if (!listedPaths.has(p)) this.writtenParses.delete(p);
    const results = new Array(sourceFiles.length), failed = new Map(), misses = [];
    for (let index = 0; index < sourceFiles.length; index++) {
      if (this.disposed) return;
      checkScope();
      const file = sourceFiles[index], listed = file.path;
      try {
        if (file.stat.size > this.scope.maxFileBytes) throw new Error("Source exceeds 1 MiB; narrow or split it.");
        const p = file.path, stamp = fileStampOf(file.stat), earlier = parsed.get(p) || null, metaAt = this.docMetaOf(p)?.updatedAt || "";
        const parse = stamp && earlier?.stamp === stamp && (earlier.metaAt || "") === metaAt && fits(earlier) && !forced.has(p) ? earlier : null;
        if (!parse) { parsed.delete(p); misses.push({ index, file, path: p, listed, stamp, earlier }); }
        else {
          if (this.app.vault.getAbstractFileByPath(p) !== file) throw new Error("Source moved or was replaced during scanning; refresh the scope.");
          if (parse.document.file !== file) parse.document = { ...parse.document, file };
          if (isPersonalTaskPath(p)) this.personalPaths.add(p);
          results[index] = { path: p, parse };
        }
      } catch (e) {
        if (scopeChanged()) throw e;
        parsed.delete(listed);
        if (!this.app.vault.getAbstractFileByPath(listed)) leftOnDisk(listed);
        else if (!left(listed)) failed.set(listed, { stage: "parse", message: e.message });
      }
    }
    for (let at = 0; at < misses.length; at += SCAN_BATCH) {
      if (this.disposed) return;
      checkScope();
      let scopeError = null;
      await Promise.all(misses.slice(at, at + SCAN_BATCH).map(async ({ index, file, path: p, listed, stamp, earlier }) => {
        try {
          const raw = await this.app.vault.read(file); checkScope();
          if (file.path !== p || this.app.vault.getAbstractFileByPath(p) !== file || !this.allowedSource(p)) throw new Error("Source moved or was replaced during scanning; refresh the scope.");
          if (Buffer.byteLength(raw, "utf8") > this.scope.maxFileBytes) throw new Error("Source exceeds 1 MiB; narrow or split it.");
          const rawHash = digest(raw), metaAt = this.docMetaOf(p)?.updatedAt || "";
          const parse = earlier?.signature === rawHash && (earlier.metaAt || "") === metaAt && fits(earlier) ? this.reusedParse(earlier, stamp, file) : this.parseSource(p, raw, rawHash, { stamp, file, context, layout, members, aliases, metaAt });
          if (stamp && fileStampOf(file.stat) === stamp) { parsed.set(p, parse); parseChanged = true; }
          if (isPersonalTaskPath(p)) this.personalPaths.add(p);
          results[index] = { path: p, parse };
        } catch (e) {
          if (scopeChanged()) scopeError ||= e;
          else {
            parsed.delete(listed);
            if (await this.goneFromDisk(listed, e)) leftOnDisk(listed);
            else if (!left(listed)) failed.set(listed, { stage: "parse", message: e.message });
          }
        }
      }));
      if (scopeError) throw scopeError;
      checkScope();
    }
    const entries = results.filter(Boolean);
    const keyOf = () => digest(`${context}\0${entries.filter(e => !failed.has(e.path) && !left(e.path)).map(e => `${e.path}\0${e.parse.signature}${e.parse.metaAt ? `\0${e.parse.metaAt}` : ""}`).join("\0")}\0\0${[...failed].filter(([p]) => !left(p)).map(([p, prob]) => `${p}\0${prob.message}\0${this.files.get(p) || ""}`).join("\0")}`);
    let journalRevision; try { journalRevision = this.plugin.journal.revision?.(); } catch { journalRevision = undefined; }
    const listingHeld = !failed.size && !this.quarantine.size && !moved.size && journalRevision !== undefined && journalRevision === this.journalSeen && Boolean(this.stateKey) && this.lastCleanScan?.context === context && this.lastCleanScan.entries.length === entries.length;
    const proseOnly = listingHeld ? this.proseOnlyEntries(entries) : null;
    const same = proseOnly?.length === 0 || (!failed.size && !this.quarantine.size && journalRevision !== undefined && journalRevision === this.journalSeen && keyOf() === this.stateKey);
    let change = {};
    const reconciledPaths = new Set();
    if (!same && proseOnly?.length) change = this.applyProseOnly(proseOnly, entries, context, keyOf);
    else if (!same) {
      const next = new Map(), signatures = new Map(), documents = new Map();
      const keepPrior = p => {
        for (const [id, r] of next) if (r.source.path === p) next.delete(id);
        for (const r of this.records.values()) if (r.source.path === p && !next.has(r.id)) next.set(r.id, r);
        if (this.files.has(p)) signatures.set(p, this.files.get(p)); else signatures.delete(p);
        if (this.documents.has(p)) documents.set(p, this.documents.get(p)); else documents.delete(p);
      };
      const quarantine = (p, stage, message) => { failed.set(p, { stage, message }); keepPrior(p); };
      for (const { path: p, parse } of entries) {
        const clash = parse.records.find(r => next.has(r.id));
        if (clash) { failed.set(p, { stage: "duplicate-id", message: `Duplicate task/block ID ${clash.id}. Keep both sources and resolve the ID before editing.` }); continue; }
        for (const r of parse.records) next.set(r.id, r);
        if (next.size > 10000) throw new Error("More than 10000 indexed items; narrow the watched folders.");
        signatures.set(p, parse.signature); documents.set(p, parse.document);
      }
      for (const [p, prob] of [...failed]) quarantine(p, prob.stage, prob.message);
      const depths = new Map();
      for (let again = true; again;) {
        again = false; depths.clear();
        for (const r of next.values()) {
          if (!r.source.managed || failed.has(r.source.path)) continue;
          const seen = new Set([r.id]); let pid = r.values.parentId || "", depth = 0, problem = "";
          while (pid) {
            if (seen.has(pid)) { problem = "task parents form a cycle."; break; }
            seen.add(pid);
            const parent = next.get(pid) || this.plugin.journal.get("task", pid);
            if (!parent || Object.keys(parent.conflicts || {}).length) { problem = "task parent is missing or conflicted."; break; }
            depth++; pid = parent.values.parentId || "";
          }
          if (problem) { quarantine(r.source.path, "parent", problem); again = true; break; }
          depths.set(r, depth);
        }
      }
      const disagreements = new Map();
      for (const r of [...next.values()]) {
        const before = this.records.get(r.id);
        if (!r.source.managed || !before || before === r || failed.has(r.source.path) || disagreements.has(r.source.path) || reconciledPaths.has(r.source.path) || before.source.documentHash === r.source.documentHash || left(r.source.path)) continue;
        const checkboxChanged = r.source.checkbox !== before.source.checkbox, propertyChanged = r.values.status !== before.values.status;
        if (checkboxChanged && propertyChanged && (r.values.status === "done") !== (r.source.checkStatus === "done")) {
          disagreements.set(r.source.path, "checkbox and status changed incompatibly; review both values."); continue;
        }
        const completionMismatch = (r.values.status === "done") !== (r.source.checkStatus === "done");
        const reposition = r.source.personal && propertyChanged && r.source.section !== r.values.status;
        if ((checkboxChanged !== propertyChanged && completionMismatch) || reposition) {
          if (!canEdit(r, this.actor, { admin: false }) || this.accessDenied(this.accessVerdict("edit", r.source.path, { doc: this.accessDoc(documents.get(r.source.path)), actor: this.actor }))) continue;
          try {
            const desired = checkboxChanged && !propertyChanged && completionMismatch ? r.source.checkStatus : r.values.status;
            await this.writeManaged(r, { status: desired }, "native-bases-reconcile", null);
            reconciledPaths.add(r.source.path);
            keepPrior(r.source.path);
            this.forcedPaths.add(r.source.path);
            this.pending = true;
          } catch (e) { disagreements.set(r.source.path, e.message); }
        }
      }
      for (const [p, msg] of disagreements) quarantine(p, "reconcile", msg);
      for (const [id, r] of next) if (left(r.source.path)) next.delete(id);
      for (const p of [...signatures.keys()]) if (left(p)) { signatures.delete(p); documents.delete(p); }
      for (const p of [...failed.keys()]) if (left(p)) failed.delete(p);
      checkScope();
      const key = reconciledPaths.size ? "" : keyOf(), since = new Date().toISOString();
      const previous = this.records, previousDocuments = this.documents, derivedBefore = new Map();
      for (const r of next.values()) if (previous.get(r.id) === r) derivedBefore.set(r, derivedKey(r));
      for (const [r, depth] of depths) if (next.get(r.id) === r) { r.depth = depth; r.parentId = r.values.parentId || ""; }
      linkChildren([...next.values()]);
      const hasQuarantinedTask = [...failed.keys()].some(p => isPersonalTaskPath(p) || within(p, place("tasks")));
      const preservedIds = !failed.size || !Array.isArray(this.persisted?.items) ? null : new Set(this.persisted.items.filter(i => typeof i?.id === "string" && i?.source?.path && failed.has(i.source.path)).map(i => i.id));
      for (const r of next.values()) if (Array.isArray(r.relatedIds) && r.relatedIds.length) {
        r.relatedIds = r.relatedIds.filter(ref => !this.archivedIds.has(ref) && !this.deletedIds.has(ref) && !next.get(ref)?.values?.archived && (next.has(ref) || hasQuarantinedTask || preservedIds?.has(ref) || Boolean(this.plugin.journal.get("task", ref)) || Boolean(this.plugin.journal.isCold?.("task", ref))));
      }
      for (const [p, prob] of failed) if (!this.quarantine.has(p)) this.plugin.logger?.warn?.("workspace.quarantined", { path: p, stage: prob.stage });
      this.records = next; this.files = signatures; this.documents = documents; this.stateKey = key; this.journalSeen = journalRevision;
      this.queryCache = null;
      this.lastCleanScan = !failed.size && !moved.size && !reconciledPaths.size ? { context, entries } : null;
      const named = this.publishedLayout === layout && this.publishedGeneration === generation, delta = named ? recordsDelta(previous, next, derivedBefore) : null;
      change = { records: delta, documents: named ? documentsDelta(previousDocuments, documents) : null, paths: delta ? contentPaths(delta, previous, next) : null, verified: this.restored };
      this.publishedLayout = layout; this.publishedGeneration = generation; this.restored = false;
      this.quarantine = new Map([...failed].map(([p, prob]) => [p, { stage: prob.stage, message: prob.message, since: this.quarantine.get(p)?.since || since }]));
      for (const id of [...this.archivedIds]) if (next.has(id)) { this.archivedIds.delete(id); this.deletedIds.delete(id); this.recorded.archived.delete(id); this.recorded.deleted.delete(id); }
      this.relationRowsShown = this.relationRows();
      this.maybeScheduleRepair(next, documents, failed, key);
    }
    this.diagnostics = [];
    this.publish(change);
    for (const p of forced) if (!reconciledPaths.has(p)) this.forcedPaths.delete(p);
    if (parseChanged) this.sourceCacheChanged();
    const recordsHeld = same || change.records === EMPTY_RECORDS_DELTA;
    if (this.actor && (!recordsHeld || !this.settled || this.flushPlan)) this.schedulePersist();
    if (rescan) this.schedule();
  }
  maybeScheduleRepair(next, documents, failed, key) {
    const titles = stable([...new Set([...next.values()].filter(r => r.source.personal && r.values.parentId).map(r => r.values.parentId))].sort().map(id => [id, next.get(id)?.values.title ?? null]));
    const canAct = validLogin(this.actor);
    const ownLive = canAct ? [...documents.keys()].find(p => isLiveTaskPath(p) && documents.get(p)?.values.owner === this.actor && !failed.has(p)) : "";
    const needsOwnRepair = canAct && [...next.values()].some(r => r.source.personal && documents.get(r.source.path)?.values.owner === this.actor && canEdit(r, this.actor, { admin: false }) && this.needsRepair(r.values, r.source.text, r.source.path, next.get(r.values.parentId)?.values.title));
    const needsStartupRepair = this.parentTitles === null && canAct && (
      needsOwnRepair
      || [...failed.entries()].some(([p, prob]) => prob.stage === "duplicate-id" && isRolledTaskPath(p))
      || Boolean(ownLive && ((documents.get(ownLive)?.file?.stat?.size || 0) > ROLL_BYTES || [...next.values()].some(r => r.source.path === ownLive && ["done", "canceled"].includes(r.values.status))))
    );
    if ((this.parentTitles !== null && titles !== this.parentTitles && canAct) || needsStartupRepair || (needsOwnRepair && this.repairScheduledFor !== key)) {
      this.repairScheduledFor = key; this.scheduleRepair();
    }
    this.parentTitles = titles;
    if (canAct && [...next.values()].some(r => r.source.personal && isRolledTaskPath(r.source.path) && !["done", "canceled"].includes(r.values.status) && documents.get(r.source.path)?.values.owner === this.actor)) this.scheduleRepair();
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
  parseSource(path, raw, rawHash, { stamp, file, context, layout, members, aliases = memberAliasesOf(members), metaAt = this.docMetaOf(path)?.updatedAt || "" }) {
    const lfHash = editorHashOf(raw, rawHash);
    let cachedYaml, yamlParsed = false;
    const onceYaml = text => (yamlParsed ? cachedYaml : (yamlParsed = true, cachedYaml = parseYaml(text)));
    const fm = splitFrontmatter(raw, onceYaml).properties;
    const documentKey = fm.orbit_document_id || this.docMetaOf(path)?.documentId || "";
    if (documentKey && !TASK_ID.test(documentKey)) throw new Error("Invalid orbit_document_id; review the source identity.");
    const records = this.takeWrittenParse(path, rawHash, context) || scanMarkdown(path, raw, onceYaml, members, { documentHash: rawHash, editorHash: lfHash });
    return { stamp, metaAt, records, document: { ...this.documentSnapshot(path, raw, { fm, documentHash: rawHash, editorHash: lfHash }), documentKey, file }, signature: rawHash, context: namesPeople(raw, aliases) ? context : layout };
  }
  takeWrittenParse(path, hash, context) {
    const w = this.writtenParses.get(path);
    if (!w) return null;
    this.writtenParses.delete(path);
    return w.hash === hash && w.context === context ? w.records : null;
  }
  rememberWrittenParse(path, text, records, members) {
    this.writtenParses.set(path, { hash: digest(text), context: this.parseContext(members), records });
    return records;
  }
  prepareWritten(path, next, members = this.members(), maxError = "Member task note exceeds 1 MiB.") {
    if (Buffer.byteLength(next, "utf8") > this.scope.maxFileBytes) throw new Error(maxError);
    this.rememberWrittenParse(path, next, scanMarkdown(path, next, parseYaml, members), members);
    return next;
  }
  parsedRecords(path, raw, rawHash = digest(raw), members = this.members()) {
    const c = this.parsed?.get(path);
    if (c && c.signature === rawHash && (c.context === this.parseContext(members) || c.context === this.layoutContext())) return c.records;
    return scanMarkdown(path, raw, parseYaml, members);
  }
  async goneFromDisk(path, error) {
    if (error?.code === "ENOENT" || !this.app.vault.getAbstractFileByPath(path)) return true;
    try { return !(await this.app.vault.adapter.exists(path)); } catch { return false; }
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
      this.files.set(p, parse.signature); this.documents.set(p, parse.document);
    }
    this.stateKey = keyOf(); this.lastCleanScan = { context, entries };
    return { records: EMPTY_RECORDS_DELTA, documents: { changed: documents, removed: [] }, paths: [] };
  }
  async persistIndex() {
    const actor = this.actor, generation = this.scopeLoad || 0;
    if (this.flushing) await this.flushing.catch(() => {});
    this.assertActor(actor); if (generation !== (this.scopeLoad || 0)) throw new Error("Scope changed before index persistence.");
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
    const adapter = this.app.vault.adapter, p = this.localIndexPath(actor);
    try {
      if (!await adapter.exists(p)) return null;
      const stored = JSON.parse(await adapter.read(p));
      return stored?.schema === 1 && Array.isArray(stored.items) && stored.observer === actor ? stored : null;
    } catch { return null; }
  }
  baselineItem(rec) {
    const item = observedItem(rec);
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
    const adapter = this.app.vault.adapter, p = this.localIndexPath(snapshot.observer);
    return unifiedStore().atomicWriteFile(adapter, p, `${JSON.stringify(snapshot)}\n`, { queueKey: `baseline:${p}` });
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
    const p = this.localIndexPath(actor);
    if (immediate || this.disposed || !await this.app.vault.adapter.exists(p)) {
      clearTimeout(this.baselineTimer); this.baselineTimer = null; this.pendingBaseline = null;
      return this.queueBaselineWrite(snapshot);
    }
    this.pendingBaseline = snapshot;
    clearTimeout(this.baselineTimer);
    this.baselineTimer = setTimeout(() => { this.baselineTimer = null; void this.flushBaseline().catch(() => {}); }, BASELINE_DELAY_MS);
    this.baselineTimer?.unref?.();
  }
  carryProjections(items, records) {
    let i = 0;
    for (const r of records.values()) {
      const known = this.projections.get(r), item = items[i++];
      if (known && item?.id === r.id) this.projections.set(item, known);
    }
  }
  async flushBaseline() {
    clearTimeout(this.baselineTimer); this.baselineTimer = null;
    const snapshot = this.pendingBaseline;
    if (!snapshot) return this.baselineFlush || null;
    this.pendingBaseline = null;
    return this.queueBaselineWrite(snapshot);
  }
  observation(baseline, records) {
    if (this.baselineView?.snapshot !== baseline) this.baselineView = { snapshot: baseline, items: new Map(baseline.items.filter(i => typeof i?.id === "string").map(i => [i.id, i])) };
    const oldItems = this.baselineView.items, newItems = records;
    const before = id => (oldItems.has(id) ? this.projection(oldItems.get(id)) : null), after = id => (newItems.has(id) ? this.projection(newItems.get(id)) : null);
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
      else if (this.plugin.settingsTrusted === false || this.scopeError || !validLogin(actor) || this.plugin.journal.errors().length) throw new Error("Collaboration data is not writable; the history flush stopped.");
      if (generation !== (this.scopeLoad || 0)) throw new Error("Scope changed before index persistence.");
    };
    check();
    const stored = await this.storedIndex(actor); check();
    const memory = this.persisted?.observer === actor ? this.persisted : null;
    const baseline = !memory || (stored && Date.parse(stored.observedAt || "") > Date.parse(memory.observedAt || "")) ? stored : memory;
    const records = new Map(this.records);
    if (!baseline) { await this.writeBaseline(actor, records, { immediate: true }); return; }
    const p = this.observation(baseline, records);
    if (!p.changed.length && !p.archived.length && !p.deleted.length) { this.persisted = baseline; return; }
    if (!unloading()) { await this.ensureStore(); check(); }
    const sameId = id => p.oldItems.has(id) && p.newItems.has(id), stableItem = id => (p.oldItems.get(id) || p.newItems.get(id))?.source?.stable !== false;
    let kept = p.changed.filter(id => (sameId(id) || stableItem(id)) && !this.explained.has(id) && involved(p.oldItems.get(id), p.newItems.get(id), actor));
    const writes = [], pairs = new Map(kept.filter(sameId).map(id => [id, changedPair(p.before(id).item, p.after(id).item)]));
    for (const [id, pair] of pairs) if (this.movedBetweenTaskFiles(pair)) pairs.delete(id);
    kept = kept.filter(id => !sameId(id) || pairs.has(id));
    if (pairs.size) {
      let latest = new Map();
      try { latest = await this.historyStore.latest([...pairs.keys()], actor); } catch (e) { this.plugin.logger?.warn?.("history.latest-failed", { error: e.message }); }
      kept = kept.filter(id => !pairs.has(id) || !latest.has(id) || !sameChange(latest.get(id), id, pairs.get(id)));
      check();
    }
    if (kept.length) writes.push({ action: "source-observation", actor: null, before: kept.filter(id => p.oldItems.has(id)).map(id => pairs.get(id)?.[0] || p.before(id).item), after: kept.filter(id => p.newItems.has(id)).map(id => pairs.get(id)?.[1] || p.after(id).item), ...(pairs.size ? { changes: "fields" } : {}), note: OBSERVED });
    const archived = p.archived.filter(id => !this.recorded.archived.has(id)), deleted = p.deleted.filter(id => !this.recorded.deleted.has(id));
    if (archived.length) writes.push({ action: "moved-to-archive", actor: null, ids: archived, note: "Observed sources moving into an archive; their records left the live index." });
    if (deleted.length) writes.push({ action: "source-deleted", actor: null, ids: deleted, note: "Observed sources deleted on the shared branch; their records left the live index and count as archived." });
    for (const rec of writes) { check(); await this.appendHistory(actor, rec, check); }
    for (const id of archived) this.recorded.archived.add(id);
    for (const id of deleted) this.recorded.deleted.add(id);
    check(); await this.writeBaseline(actor, records, { immediate: unloading() });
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
    p.timer = setTimeout(() => { void this.flushHistory({ plan: p }).catch(e => this.historyFailed(e)); }, Math.max(0, Math.min(FLUSH_DELAY_MS, first + FLUSH_MAX_MS - now)));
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
    this.persisting = run; run.then(settle, settle);
    return run;
  }
  persistenceFailed(e) {
    if (this.disposed) return;
    const issue = e?.message || String(e);
    this.plugin.logger?.warn?.("workspace.persist-failed", { error: issue });
    this.persistFailures++;
    clearTimeout(this.persistRetryTimer);
    this.persistRetryTimer = setTimeout(() => { this.persistRetryTimer = null; void this.schedulePersist(); }, Math.min(PERSIST_RETRY_MAX_MS, PERSIST_RETRY_MS * 2 ** Math.min(this.persistFailures - 1, 8)));
    this.persistRetryTimer?.unref?.();
    if (issue !== this.persistenceIssue) { this.persistenceIssue = issue; this.publish(); }
  }
  persistenceRecovered() {
    this.persistFailures = 0; clearTimeout(this.persistRetryTimer); this.persistRetryTimer = null;
    if (this.persistenceIssue) { this.persistenceIssue = ""; this.publish(); }
  }
  announceRemovals() { if (this.removalsLearned && !this.disposed) { this.removalsLearned = false; this.publish({ archived: true }); } }
  findRecord(test) { for (const r of this.records.values()) if (test(r)) return this.view(r); return null; }
  async quiet() { while (this.running || this.persisting || this.flushing) await (this.running || this.persisting || this.flushing).catch(() => {}); }
  async indexReady() {
    if (!this.restored || this.disposed) return;
    if (!this.startRequested) throw new Error("Orbit Identity has not finished reading the workspace. Retry, or check Orbit Identity's status in the status bar.");
    await this.scan();
    if (this.restored) this.assertWrite();
  }
  sourceCachePath() { return this.localFile("index/sources.cache.json"); }
  sourceCacheIdentity(layout) {
    const build = typeof this.plugin.suiteBuild === "function" ? this.plugin.suiteBuild() : this.plugin.manifest?.version || "";
    return digest(`${SOURCE_CACHE_SCHEMA}\0${build}\0${layout}`);
  }
  async restoreSources() {
    if (this.records.size || this.stateKey || this.disposed) return false;
    const adapter = this.app.vault.adapter, p = this.sourceCachePath(), layout = this.layoutContext();
    let stored = null;
    try { if (await adapter.exists(p)) stored = JSON.parse(await adapter.read(p)); } catch { stored = null; }
    if (stored?.schema !== SOURCE_CACHE_SCHEMA || stored.identity !== this.sourceCacheIdentity(layout) || typeof stored.context !== "string" || !Array.isArray(stored.entries)) return false;
    if (this.records.size || this.stateKey || this.disposed) return false;
    const parsed = this.parsed ||= new Map(), next = new Map(), documents = new Map(), files = new Map();
    const restorable = (r, filePath) => Boolean(r) && typeof r === "object" && typeof r.id === "string" && r.id && r.source?.path === filePath && Boolean(r.values) && typeof r.values === "object";
    for (const entry of stored.entries) {
      if (!Array.isArray(entry) || entry.length !== 6) continue;
      const [filePath, stamp, signature, records, document, namesMembers] = entry;
      if (typeof filePath !== "string" || typeof stamp !== "string" || typeof signature !== "string" || !Array.isArray(records) || !document || typeof document !== "object" || parsed.has(filePath)) continue;
      const file = this.app.vault.getAbstractFileByPath(filePath);
      if (!(file instanceof TFile) || !this.allowedSource(filePath) || records.some(r => !restorable(r, filePath) || next.has(r.id))) continue;
      const parse = { stamp, records, document: { ...document, file }, signature, context: namesMembers ? stored.context : layout };
      parsed.set(filePath, parse);
      for (const r of records) next.set(r.id, r);
      files.set(filePath, signature); documents.set(filePath, parse.document);
      if (isPersonalTaskPath(filePath)) this.personalPaths.add(filePath);
    }
    if (!documents.size) return false;
    linkChildren([...next.values()]);
    this.records = next; this.files = files; this.documents = documents; this.queryCache = null; this.restored = true;
    this.publishedLayout = layout; this.publishedGeneration = this.scopeLoad || 0;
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
    clearTimeout(this.sourceCacheTimer);
    this.sourceCacheTimer = setTimeout(() => { this.sourceCacheTimer = null; void this.writeSourceCache(); }, Math.max(0, Math.min(SOURCE_CACHE_WRITE_MS, this.sourceCacheSince + SOURCE_CACHE_MAX_WAIT_MS - now)));
    this.sourceCacheTimer?.unref?.();
  }
  async forgetSourceCache() {
    clearTimeout(this.sourceCacheTimer); this.sourceCacheTimer = null; this.sourceCacheDirty = false; this.parsed = new Map();
    await this.sourceCacheWrite;
    const adapter = this.app.vault.adapter, p = this.sourceCachePath();
    try { if (await adapter.exists(p)) await adapter.remove(p); }
    catch (e) { this.plugin.logger?.warn?.("workspace.source-cache-forget-failed", { error: e?.name || "Error" }); }
  }
  writeSourceCache() {
    if (!this.sourceCacheDirty || !this.parsed || !this.publishedLayout) return this.sourceCacheWrite || Promise.resolve();
    this.sourceCacheDirty = false;
    const adapter = this.app.vault.adapter, p = this.sourceCachePath();
    const run = (this.sourceCacheWrite || Promise.resolve()).then(async () => {
      await Promise.resolve();
      const layout = this.layoutContext(), context = this.parseContext(), entries = [];
      for (const [filePath, parse] of this.parsed || []) {
        if ((parse.context !== context && parse.context !== layout) || this.quarantine.has(filePath) || typeof parse.stamp !== "string") continue;
        const records = parse.records.map(r => ({ ...r, childIds: undefined, progress: undefined, relatedIds: undefined }));
        const { values, assignees, source, documentKey } = parse.document;
        entries.push([filePath, parse.stamp, parse.signature, records, { values, assignees, source, documentKey }, parse.context === layout ? 0 : 1]);
      }
      const text = `${JSON.stringify({ schema: SOURCE_CACHE_SCHEMA, identity: this.sourceCacheIdentity(layout), context, entries })}\n`;
      if (Buffer.byteLength(text, "utf8") > SOURCE_CACHE_MAX_BYTES) { this.plugin.logger?.warn?.("workspace.source-cache-too-large", { notes: entries.length }); return; }
      await unifiedStore().atomicWriteFile(adapter, p, text, { queueKey: `source-cache:${p}` });
    }).catch(e => { this.sourceCacheDirty = true; this.plugin.logger?.warn?.("workspace.source-cache-failed", { error: e?.name || "Error" }); });
    const settle = () => { if (this.sourceCacheWrite === run) this.sourceCacheWrite = null; };
    this.sourceCacheWrite = run; run.then(settle, settle);
    return run;
  }
  async audit(data) {
    this.assertWrite();
    const observer = this.actor, id = await this.appendHistory(observer, data, () => this.assertActor(observer));
    if (typeof data.taskId === "string" && /-completed$/.test(data.action || "")) this.explained.set(data.taskId, this.flushes);
    return id;
  }
  async appendHistory(observer, data, check) {
    const adapter = this.app.vault.adapter, id = newId(), rec = { schema: 1, id, observedBy: observer, at: new Date().toISOString(), ...data };
    const p = recordAt("history", id, rec.at), tmp = `${p}.tmp`, text = `${JSON.stringify(rec)}\n`;
    if (await adapter.exists(p) || await adapter.exists(tmp)) throw new Error("History UUID collision; nothing was overwritten.");
    await this.ensureFolder(p.slice(0, p.lastIndexOf("/")));
    check();
    await adapter.write(tmp, text); await adapter.rename(tmp, p);
    this.historyStore.added?.(p, rec);
    return id;
  }
  async history(id, limit = 50) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("History limit must be 1–500.");
    return this.historyStore.query(id, limit);
  }
  schedulePacking() {
    if (this.packTimer || this.packStarted || this.disposed) return;
    this.packTimer = setTimeout(() => {
      this.packTimer = null;
      const layout = currentLayout();
      void this.packHistory().catch(e => {
        if (this.plugin.storeMoving || currentLayout() !== layout) {
          this.packStarted = false; this.packResult = null;
          if (!this.plugin.storeMoving) this.schedulePacking();
          return;
        }
        this.packResult = { error: e.message };
      });
    }, PACK_DELAY_MS);
    this.packTimer?.unref?.();
  }
  async packHistory({ now = Date.now() } = {}) {
    if (this.packStarted || this.disposed) return null;
    this.packStarted = true;
    const actor = this.actor;
    await this.idle(actor);
    this.packResult = await this.historyStore.pack(actor, { now, check: async () => this.assertActor(actor), prepare: () => this.ensureFolder(place("historyPacks")) });
    return this.packResult;
  }
  async idle(actor) { await this.quiet(); this.assertActor(actor); }
  syncApi() {
    const api = this.app.plugins?.plugins?.["orbit-sync"]?.api;
    return typeof api?.pause === "function" && typeof api?.resume === "function" && typeof api?.status === "function" ? api : null;
  }
  async compactHistory({ dryRun = false } = {}) {
    this.assertWrite(); const actor = this.actor;
    await this.idle(actor);
    const run = () => compactHistory(this.historyStore, { dryRun, check: async () => this.assertActor(actor), prepare: () => this.ensureFolder(place("historyPacks")) });
    if (dryRun) return run();
    const sync = this.syncApi(); let state = "none";
    if (sync) {
      let held = null; try { held = sync.status()?.paused || null; } catch { held = null; }
      if (held) state = "held";
      else { try { await sync.pause(0); if (sync.status()?.paused) state = "paused"; } catch { state = "none"; } }
    }
    let res;
    try { res = await run(); }
    catch (e) {
      this.plugin.logger?.warn?.("history.compact-failed", { error: e?.name || "Error" });
      throw new Error(state === "paused" ? t("History compaction stopped before it finished: {error} Orbit Sync stays paused so that nothing half-done is shared. Run the compaction again, then resume the sync.", { error: e?.message || String(e) }) : e?.message || String(e));
    }
    if (res.removed || res.packs.length) {
      try { await this.audit({ action: "history-compacted", actor, packs: res.packs, records: res.records, bytes: res.bytes }); }
      catch (e) { this.plugin.logger?.warn?.("history.compact-record-failed", { error: e?.name || "Error" }); }
    }
    if (state === "paused") await sync.resume();
    return { ...res, sync: state };
  }
  validateRelations(id, values, previous = null) {
    const before = previous || {}, ids = v => (Array.isArray(v) ? v.filter(x => typeof x === "string" && x) : []);
    const parent = values.parentId && values.parentId !== (before.parentId || "") ? values.parentId : "";
    const blockers = ids(values.blockedBy).filter(o => !ids(before.blockedBy).includes(o));
    const related = ids(values.related).filter(o => !ids(before.related).includes(o));
    if (parent || blockers.length || related.length) {
      const draft = { ...(this.records.get(id) || { conflicts: {} }), id, values: { ...values, parentId: parent ? "" : values.parentId || "", blockedBy: ids(values.blockedBy).filter(o => !blockers.includes(o)), related: ids(values.related).filter(o => !related.includes(o)) } };
      const records = [...this.records.values()].filter(r => r.id !== id);
      for (const task of this.plugin.journal.list("task")) if (task.id !== id && !this.records.has(task.id)) records.push(task);
      records.push(draft);
      const refuse = reason => { if (reason) throw new Error(reason); };
      if (parent) {
        refuse(refusal(records, "parent", parent, id));
        const target = records.find(r => r.id === parent);
        if (["owner", "participants"].includes(target?.values?.permission) && !canEdit(target, this.actor)) throw Object.assign(new Error("Only the people who may edit “{title}” can give it subtasks."), { values: { title: String(target.values.title || "") } });
        draft.values.parentId = parent;
      }
      for (const o of blockers) { refuse(refusal(records, "blocks", o, id)); draft.values.blockedBy.push(o); }
      for (const o of related) refuse(refusal(records, "related", id, o));
    }
    if (values.decisionId && values.decisionId !== (before.decisionId || "") && !this.plugin.journal.purged?.has(`decision/${values.decisionId}`) && !this.plugin.journal.isCold?.("decision", values.decisionId)) {
      const dec = this.plugin.journal.get("decision", values.decisionId);
      if (!dec || Object.keys(dec.conflicts).length) throw new Error("The linked decision is missing or conflicted.");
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
          if (!cur) throw new Error(REASONS.missing);
          if (cur.values.parentId !== rec.id) await this.updateTask(child.id, { parentId: rec.id }, { expectedHeads: cur.heads });
        } else entry.id = (await this.createTask({ title: child.title, parentId: rec.id, assignees: rec.assignees || [] })).id;
        results.push({ ...entry, ok: true });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        results.push({ ...entry, ok: false, error: e?.values && typeof e.values === "object" ? t(msg, e.values) : msg });
      }
    }
    return { ...(this.get(rec.id) || rec), children: results };
  }
  async memberTaskPath(login) {
    if (typeof this.plugin.extension?.ensureMemberFolders !== "function") throw new Error("Identity member folders are unavailable; reload Identity before creating tasks.");
    const folders = await this.plugin.extension.ensureMemberFolders(login), p = folders?.tasksPath;
    if (!safePath(p) || !folders.memberFolder || !within(p, folders.memberFolder)) throw new Error("Identity returned an unsafe member task path.");
    this.plugin.validateNotePath(p); this.personalPaths.add(p);
    if (!this.allowedSource(p)) throw new Error("The member task note is explicitly excluded.");
    return p;
  }
  siblingTaskPath(p) {
    this.plugin.validateNotePath(p);
    if (!safePath(p) || !this.allowedSource(p)) throw new Error("The member task note is explicitly excluded.");
    return p;
  }
  parentLink(id) {
    const parent = id ? this.records.get(id) : null, legacy = !parent && id ? this.plugin.journal.get("task", id) : null;
    return parent ? { title: parent.values.title, path: parent.source.path, blockId: parent.source.blockId || "" } : legacy ? { title: legacy.values.title, path: "", blockId: "" } : undefined;
  }
  taskContext(p, values) { return { path: p, parent: values.parentId ? this.parentLink(values.parentId) : null }; }
  personalDocument(member) { return `${serialize({ added: todayIso(), updated: todayIso(), ...pageProperties(member) })}\n${MANAGED_NOTICE}\n\n# ${t("Tasks and todos")}\n`; }
  async ensurePersonalTasks(member) {
    const actor = this.actor; this.assertActor(actor); await this.readyAccess();
    const p = await this.memberTaskPath(member);
    if (await this.app.vault.adapter.exists(p)) return p;
    this.assertActor(actor); this.plugin.validateNotePath(p);
    if (!this.allowedSource(p)) throw new Error("The member task note is explicitly excluded.");
    this.assertAccess("create", p, { actor });
    await this.app.vault.create(p, `${this.personalDocument(member)}\n${emptyRegion()}`);
    return p;
  }
  documentSnapshot(path, raw, pre = null) {
    const fm = pre?.fm ?? splitFrontmatter(raw, parseYaml).properties;
    const documentHash = pre?.documentHash ?? digest(raw), editorHash = pre?.editorHash ?? editorHashOf(raw, documentHash);
    const meta = this.docMetaOf(path);
    const permission = meta?.permission || fm.orbit_permission || "team";
    const editors = meta?.editors ? loginList(meta.editors) : loginList(fm.orbit_editors);
    const assignees = meta?.assignees ? loginList(meta.assignees) : loginList(fm.orbit_assignees);
    const priority = meta?.priority || fm.orbit_priority || undefined;
    return { values: { owner: documentOwner(fm), authors: documentAuthors(fm), permission, editors, ...(priority !== undefined ? { priority } : {}) }, assignees, source: { path, documentHash, editorHash } };
  }
  async verifyCandidate(rec, actor) {
    const file = this.app.vault.getAbstractFileByPath(rec.source.path);
    this.assertSourceEditor(rec, file, actor);
    const raw = await this.app.vault.read(file);
    this.assertSourceEditor(rec, file, actor);
    if (digest(raw) !== rec.source.documentHash) throw new Error("Source document changed. Refresh before accepting it.");
  }
  async refreshPersonal(rec, missingMsg) {
    if (!rec.source?.personal) return rec;
    const file = this.app.vault.getAbstractFileByPath(rec.source.path);
    if (file instanceof TFile && this.allowedSource(file.path) && digest(await this.app.vault.read(file)) !== rec.source.documentHash) {
      await this.scan();
      const fresh = this.get(rec.id);
      if (!fresh) throw new Error(missingMsg);
      return fresh;
    }
    return rec;
  }
  createTask(values, id = newId(), options = {}) {
    const actor = this.actor;
    let children;
    if (values && typeof values === "object" && !Array.isArray(values) && values.children !== undefined) {
      ({ children, ...values } = values);
      const validChild = c => c && typeof c === "object" && !Array.isArray(c) && Object.keys(c).length === 1 && (typeof c.id === "string" ? TASK_ID.test(c.id) && c.id !== id : typeof c.title === "string" && c.title.trim() && c.title.length <= 300 && !/[\r\n\0]/.test(c.title));
      const idCount = Array.isArray(children) ? children.filter(c => c?.id).length : 0;
      if (!Array.isArray(children) || children.length > 100 || children.some(c => !validChild(c)) || new Set(children.filter(c => c.id).map(c => c.id)).size !== idCount) {
        return Promise.reject(new Error("Name up to 100 subtasks, each by the id of an existing task or by a one-line title."));
      }
    }
    const created = this.createOne(values, id, options, actor);
    return children ? created.then(r => this.attachChildren(r, children, actor)) : created;
  }
  createOne(values, id, options, actor) {
    return this.enqueue(async () => {
      this.assertActor(actor); await this.readyAccess(); await this.indexReady();
      validateTaskPatch(values); values = clone(values); this.validateRelations(id, values);
      if (!values.title?.trim()) throw new Error("Task title is required.");
      if (!TASK_ID.test(id)) throw new Error("Invalid task ID.");
      if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before creating tasks.");
      const source = options.sourceRecord;
      if (source) await this.verifyCandidate(source, actor);
      const tracked = source && this.findRecord(r => r.source.managed && r.values.sourceId === source.id);
      if (tracked) return tracked;
      if (this.get(id) || this.plugin.journal.get("task", id)) throw new Error("Task already exists; nothing was overwritten.");
      const assignees = loginList(values.assignees ?? values.assignee), member = source && assignees.includes(actor) ? actor : assignees[0] || actor;
      const parent = !source && !assignees.length && values.parentId ? this.get(values.parentId) : null, beside = Boolean(parent?.source.personal);
      const p = beside ? this.siblingTaskPath(parent.source.path) : await this.memberTaskPath(member);
      this.assertActor(actor); await this.ensureStore(); this.assertActor(actor);
      const file = this.app.vault.getAbstractFileByPath(p);
      if (file && !(file instanceof TFile)) throw new Error("The member task path is not a Markdown file.");
      if (beside && !file) throw new Error("The parent task note disappeared; refresh before adding a subtask.");
      this.assertAccess(file ? "edit" : "create", p, { ...(file ? { doc: this.accessDoc(this.documents.get(p)) } : {}), actor });
      const raw = file ? await this.app.vault.read(file) : "", snapshot = this.documentSnapshot(p, raw);
      if (file) { this.assertSourceEditor(snapshot, file, actor); assertCanEdit(snapshot, actor); this.assertAccess("edit", p, { doc: this.accessDoc(snapshot), actor }); }
      const now = new Date().toISOString();
      const data = { version: 1, id, owner: actor, title: values.title.trim(), status: "todo", assignees, priority: "none", permission: "team", editors: [], parentId: "", labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: values.rank ?? -Date.now(), archived: false, ...values, createdAt: now, createdBy: actor, updatedAt: now, updatedBy: actor };
      delete data.assignee; delete data.description; data.assignees = assignees; data.title = values.title.trim();
      if (source) {
        data.sourceId = source.id; data.sourceBlock = source.source.blockId || ""; data.note = source.source.path;
        if (source.source.headingLink && source.source.headingLink.length <= 1024) data.sourceHeading = source.source.headingLink;
      }
      const content = source ? [values.description, stripMarkers(source.source.text)].filter(s => s?.trim()).join("\n\n") : values.description || "";
      const intent = await this.audit({ action: source ? "accept-candidate-intent" : "create-task-intent", actor, taskId: id, path: p, after: data });
      if (source) await this.verifyCandidate(source, actor);
      const check = () => {
        this.assertActor(actor); this.plugin.validateNotePath(p);
        if (!this.allowedSource(p)) throw new Error("The member task note left the allowed scope.");
        if (this.get(id) || this.plugin.journal.get("task", id)) throw new Error("Task already exists; nothing was overwritten.");
        if (source) this.assertSourceEditor(source, this.app.vault.getAbstractFileByPath(source.source.path), actor);
        this.validateRelations(id, data); assertCanEdit({ values: data, assignees }, actor, values); options.beforeWrite?.();
      };
      const prepare = cur => this.prepareWritten(p, appendTask(cur, data, content, this.taskContext(p, data)), this.members(), "Member task note exceeds 1 MiB; no text was written.");
      await this.queueEdit(p, async () => {
        if (file) await this.app.vault.process(file, cur => {
          this.assertSourceEditor(snapshot, file, actor); check();
          if (digest(cur) !== snapshot.source.documentHash) throw new Error("Member task document changed; refresh before creating a task.");
          const liveDoc = this.documentSnapshot(p, cur);
          assertCanEdit(liveDoc, actor); this.assertAccess("edit", p, { doc: this.accessDoc(liveDoc), actor });
          return prepare(cur);
        });
        else {
          check(); this.assertAccess("create", p, { actor });
          if (this.app.vault.getAbstractFileByPath(p)) throw new Error("Member task note appeared; retry without replacing it.");
          await this.app.vault.create(p, prepare(this.personalDocument(member)));
        }
      });
      await this.audit({ action: source ? "accept-candidate-completed" : "create-task-completed", actor, taskId: id, intent, path: p });
      await this.scan();
      if (Array.isArray(data.related) && data.related.length) await this.syncSymmetricRelated(id, actor, data.related, []);
      return this.get(id);
    });
  }
  propertyOptions(p) {
    const ext = this.plugin.extension; let section = null, location = null;
    try { section = ext?.sectionOf?.(p) ?? null; location = ext?.locationOf?.(p) ?? null; } catch { section = null; location = null; }
    return { path: p, section, location };
  }
  assertActor(actor) { this.assertWrite(); if (this.actor !== actor) throw new Error("Identity changed before the workspace write."); }
  assertEditorClean(p, expectedHash) {
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
      const view = leaf.view;
      if (view.file?.path === p && view.editor?.getValue && digest(lfOf(view.editor.getValue())) !== expectedHash) {
        throw new Error("The source editor has unsaved or newer text. Save it and refresh before a board/API edit.");
      }
    }
  }
  assertSourceEditor(rec, file = this.app.vault.getAbstractFileByPath(rec.source.path), actor = this.actor) {
    this.assertActor(actor);
    if (!(file instanceof TFile) || file.path !== rec.source.path || this.app.vault.getAbstractFileByPath(rec.source.path) !== file || !this.allowedSource(file.path)) throw new Error("Source moved, was replaced, or left the watched scope. Refresh before writing.");
    this.plugin.validateNotePath(file.path);
    const q = this.quarantine.get(file.path);
    if (q) throw new Error(t("Orbit cannot index {path}, so it is not edited from here until the note is repaired: {error}", { path: file.path, error: q.message }));
    this.assertEditorClean(rec.source.path, rec.source.editorHash || rec.source.documentHash);
  }
  async writeManaged(rec, patch, action = "task-update", actor = this.actor, beforeWrite = () => {}) {
    this.assertWrite(); await this.readyAccess(); validateTaskPatch(patch); patch = clone(patch); this.assertSourceEditor(rec);
    const writer = this.actor; assertCanEdit(rec, writer, patch);
    if (patch.status === "done" && rec.source.checkStatus !== "done" && primaryText(rec).includes("🔁")) throw new Error("Recurring task notes cannot be completed through Board or Bases. Use an inline Tasks task for recurrence; Orbit does not clone task-note identities.");
    const file = this.app.vault.getAbstractFileByPath(rec.source.path);
    if (!(file instanceof TFile) || !this.allowedSource(file.path)) throw new Error("Task source is missing or excluded.");
    this.assertAccess("edit", file.path, { doc: this.accessDoc(this.documents.get(file.path)), actor: writer });
    const intent = await this.audit({ action: `${action}-intent`, actor, taskId: rec.id, patch, path: file.path });
    const runProcess = () => this.app.vault.process(file, raw => {
      this.assertSourceEditor(rec, file, writer); beforeWrite();
      const rawHash = digest(raw);
      if (rawHash !== rec.source.documentHash) throw new Error("Task note changed; refresh before writing.");
      const liveDoc = this.documentSnapshot(file.path, raw, { documentHash: rawHash });
      this.assertAccess("edit", file.path, { doc: this.accessDoc(liveDoc), actor: writer });
      const members = this.members(), live = this.parsedRecords(file.path, raw, rawHash, members).find(i => i.id === rec.id);
      if (!live?.source.managed) throw new Error("Task identity changed.");
      assertCanEdit(live, writer, patch); this.validateRelations(rec.id, { ...live.values, ...patch }, live.values);
      if (live.source.personal) {
        assertCanEdit(liveDoc, writer);
        const base = { ...this.staleRelations(live.values, this.metaHints(live.source.text, file.path)), ...patch };
        let next = updatePersonalTask(raw, rec.id, base, this.taskContext(file.path, { ...live.values, ...base }));
        if (next !== raw) {
          const write = { ...base, updatedAt: new Date().toISOString(), updatedBy: writer };
          next = updatePersonalTask(raw, rec.id, write, this.taskContext(file.path, { ...live.values, ...write }));
        }
        return this.prepareWritten(file.path, next, members);
      }
      const changes = {};
      for (const [k, field] of Object.entries(MAP)) if (patch[k] !== undefined) changes[field] = patch[k];
      if (patch.note === undefined && this.staleRelations({ note: live.values.note })?.note) changes.orbit_related_note = this.follow(live.values.note);
      if (patch.assignees !== undefined || patch.assignee !== undefined) changes.orbit_assignees = loginList(patch.assignees ?? patch.assignee);
      const blockPatch = { ...(patch.status !== undefined ? { status: patch.status } : {}), ...(patch.title !== undefined ? { title: patch.title } : {}) };
      const updated = Object.keys(blockPatch).length ? patchBlock(raw, rec, blockPatch, false, this.members()) : raw;
      return patchProperties(updated, changes, this.propertyOptions(file.path));
    });
    await (rec.source?.personal ? this.queueEdit(file.path, runProcess) : runProcess());
    await this.audit({ action: `${action}-completed`, actor, taskId: rec.id, intent, path: file.path });
  }
  async syncSymmetricRelated(id, actor, added = [], removed = []) {
    const work = [...removed.map(otherId => [otherId, false]), ...added.map(otherId => [otherId, true])];
    let updated = 0;
    for (const [otherId, add] of work) {
      if (!otherId || otherId === id) continue;
      const other = this.get(otherId);
      const list = Array.isArray(other?.values?.related) ? other.values.related : [];
      if (!(other?.source?.managed || other?.source?.documentTask) || list.includes(id) === add || this.quarantine.has(other.source.path)) continue;
      const nextList = add ? [...list, id] : list.filter(item => item !== id);
      if (!canEdit(other, actor, { related: nextList })) continue;
      if (this.accessDenied(this.accessVerdict("edit", other.source.path, { doc: this.accessDoc(this.documents.get(other.source.path)), actor }))) continue;
      try {
        this.assertSourceEditor(other);
        await this._updateTask(otherId, { related: nextList }, { expectedHeads: other.heads, skipSymmetricRelated: true, skipScan: true });
        updated++;
      } catch (e) {
        this.plugin.logger?.warn?.("workspace.symmetric-related-failed", { id, otherId, add, error: e?.message || String(e) });
      }
    }
    if (updated) await this.scan();
  }
  updateTask(id, patch, options = {}) { return this.enqueue(() => this._updateTask(id, patch, options)); }
  async _updateTask(id, patch, options = {}) {
    this.assertWrite(); await this.readyAccess(); await this.indexReady(); validateTaskPatch(patch); patch = clone(patch);
    const actor = this.actor; options.beforeWrite?.();
    let rec = this.get(id); if (!rec) throw new Error("Native task not found; refresh the watched folders.");
    rec = await this.refreshPersonal(rec, "Native task not found; refresh the watched folders.");
    if (patch.links !== undefined && !rec.source.personal) throw new Error("Only tasks in member task notes can link several documents.");
    if (patch.mentions !== undefined && !rec.source.personal) throw new Error("Only tasks in member task notes can link mentions.");
    if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before source edits.");
    this.assertSourceEditor(rec); assertCanEdit(rec, actor, patch);
    this.assertAccess("edit", rec.source.path, { doc: this.accessDoc(this.documents.get(rec.source.path)), actor });
    if (options.expectedHeads && JSON.stringify(options.expectedHeads) !== JSON.stringify(rec.heads)) throw new Error("Task changed after display; review before saving.");
    this.validateRelations(id, { ...rec.values, ...patch }, rec.values);
    const prevStored = Array.isArray(rec.values.related) ? rec.values.related : [], prevUnion = Array.isArray(rec.relatedIds) ? rec.relatedIds : [];
    const hasRelated = has(patch, "related"), nextRelated = hasRelated && Array.isArray(patch.related) ? patch.related : [];
    const relatedOnlyNoop = hasRelated && !options.beforeWrite && Object.keys(patch).length === 1 && stable(prevStored) === stable(nextRelated);
    if (!relatedOnlyNoop) {
      if (rec.source.documentTask) {
        if (patch.note !== undefined && patch.note !== rec.source.path) throw new Error("Document task source paths cannot be changed by a task patch.");
        const props = { ...patch }; delete props.note;
        await this.updateDocument(rec.source.path, props, rec.source.documentHash, options);
      } else if (rec.source.managed) await this.writeManaged(rec, patch, "task-update", actor, options.beforeWrite);
      else {
        if (!options.nativeToggle && patch.status && (patch.status === "done") !== (rec.values.status === "done")) {
          if (!["todo", "done"].includes(patch.status)) throw new Error("Reopen this inline task with its checkbox before selecting another workflow status.");
          if (Object.keys(patch).filter(k => JSON.stringify(patch[k]) !== JSON.stringify(rec.values[k])).length > 1) throw new Error("Save the other edits first, then complete this inline task separately so Tasks recurrence stays intact.");
          return this._toggleTask(id, options.expectedHeads || rec.heads, options);
        }
        if (patch.note !== undefined && patch.note !== rec.source.path) throw new Error("Inline task source paths cannot be changed by a task patch.");
        if (Object.keys(patch).filter(k => JSON.stringify(patch[k]) !== JSON.stringify(rec.values[k])).some(k => !["title", "status", "assignee", "assignees", "note"].includes(k))) throw new Error("Inline tasks support title, status and people. Use a task note for advanced properties.");
        const file = this.app.vault.getAbstractFileByPath(rec.source.path);
        if (!(file instanceof TFile) || !this.allowedSource(file.path)) throw new Error("Source is outside the watched scope or missing.");
        const intent = await this.audit({ action: "source-edit-intent", actor, taskId: id, patch, path: file.path });
        await this.app.vault.process(file, raw => {
          this.assertSourceEditor(rec, file, actor); options.beforeWrite?.();
          if (digest(raw) !== rec.source.documentHash) throw new Error("Source document changed. Refresh before editing.");
          this.assertAccess("edit", file.path, { doc: this.accessDoc(this.documentSnapshot(file.path, raw)), actor });
          const live = this.parsedRecords(file.path, raw).find(i => i.id === id);
          assertCanEdit(live, actor, patch); this.validateRelations(id, { ...live.values, ...patch }, live.values);
          return patchBlock(raw, rec, patch, false, this.members());
        });
        await this.audit({ action: "source-edit-completed", actor, taskId: id, intent, path: file.path });
      }
      if (!options.skipScan) await this.scan();
    }
    if (hasRelated && !options.skipSymmetricRelated) {
      const added = nextRelated.filter(o => !prevStored.includes(o));
      const removed = [...new Set([...prevStored, ...prevUnion])].filter(o => !nextRelated.includes(o));
      await this.syncSymmetricRelated(id, actor, added, removed);
    }
    return this.get(id);
  }
  computeTasksApiToggle(rec, raw, tasks, status) {
    const members = this.members(), lines = raw.split(/\r?\n/);
    if (digest(raw) !== rec.source.documentHash || lines.slice(rec.source.line, rec.source.endLine + 1).join("\n") !== rec.source.text) throw new Error("Source changed before Tasks API toggle.");
    assertCanEdit(this.parsedRecords(rec.source.path, raw, undefined, members).find(i => i.id === rec.id), this.actor, { status });
    const stableLines = patchBlock(raw, rec, {}, false, members).split(/\r?\n/), targetLine = stableLines[rec.source.line] || "";
    const quotePrefix = /^((?:[ \t]*>[ \t]?)+)/.exec(targetLine)?.[1] || "", plainLine = targetLine.slice(quotePrefix.length);
    const result = tasks.executeToggleTaskDoneCommand(plainLine, rec.source.path);
    if (typeof result !== "string" || !result.trim()) throw new Error("Tasks returned no editable Markdown.");
    if (result.trimEnd() === plainLine.trimEnd()) throw new Error("Tasks could not toggle this task.");
    const stripQuote = l => (quotePrefix && l.startsWith(quotePrefix) ? l.slice(quotePrefix.length) : l.replace(/^(?:[ \t]*>[ \t]?)+/, ""));
    const output = result.split(/\r?\n/).map(l => (quotePrefix ? stripQuote(l) : l));
    const rows = output.map((l, idx) => (/^\s*(?:[-*+]|\d+[.)])\s+\[[^\]]\]/.test(l) ? idx : -1)).filter(idx => idx >= 0);
    const completed = rows.filter(idx => /^\s*(?:[-*+]|\d+[.)])\s+\[[xX]\]/.test(output[idx]));
    const original = rows.length === 1 ? rows[0] : status === "done" && completed.length === 1 ? completed[0] : -1;
    if (original < 0) throw new Error("Tasks returned ambiguous recurring identities; review the task in its source.");
    if (rows.length > 1 && rec.source.endLine !== rec.source.line) throw new Error("Complete recurring tasks with continuation text in Tasks directly; Orbit will not guess which occurrence owns those lines.");
    const anchorOf = l => /\s+\^([\w-]+)\s*$/.exec(l)?.[1], origAnchor = anchorOf(plainLine);
    for (const idx of rows) {
      const nextId = idx === original ? rec.id : newId(), retAnchor = anchorOf(output[idx]);
      const anchor = idx === original ? origAnchor || retAnchor : retAnchor && retAnchor !== origAnchor ? retAnchor : `orbit-${nextId}`;
      const text = output[idx].replace(/\s*<!--\s*orbit-(?:id:[0-9a-f-]{36}|status:[a-z-]+)\s*-->/g, "").replace(/\s+\^[\w-]+\s*$/, "").trimEnd();
      output[idx] = `${text}${anchor === `orbit-${nextId}` ? "" : ` <!-- orbit-id:${nextId} -->`}${anchor ? ` ^${anchor}` : ""}`;
    }
    const prefixed = quotePrefix ? output.map(l => (l ? `${quotePrefix}${l}` : quotePrefix.trimEnd())) : output;
    stableLines.splice(rec.source.line, 1, ...prefixed);
    return stableLines.join(raw.includes("\r\n") ? "\r\n" : "\n");
  }
  toggleTask(id, expectedHeads, options = {}) { return this.enqueue(() => this._toggleTask(id, expectedHeads, options)); }
  async _toggleTask(id, expectedHeads, options = {}) {
    await this.readyAccess(); await this.indexReady();
    const actor = this.actor; options.beforeWrite?.();
    let rec = this.get(id); if (!rec) throw new Error("Refresh the source task first.");
    rec = await this.refreshPersonal(rec, "Refresh the source task first.");
    if (!Array.isArray(expectedHeads) || JSON.stringify(rec.heads) !== JSON.stringify(expectedHeads)) throw new Error("Query the task, then provide current expectedHeads before toggling.");
    if (rec.source.checkbox === null && !rec.source.documentTask) throw new Error("Accept this candidate as a task first.");
    const status = rec.values.status === "done" ? "todo" : "done";
    if (rec.source.managed || rec.source.documentTask) return this._updateTask(id, { status }, { ...options, expectedHeads });
    this.assertWrite(); this.assertSourceEditor(rec); assertCanEdit(rec, actor, { status });
    this.assertAccess("edit", rec.source.path, { doc: this.accessDoc(this.documents.get(rec.source.path)), actor });
    if (this.diagnostics.length || JSON.stringify(rec.heads) !== JSON.stringify(expectedHeads)) throw new Error("Source changed or has diagnostics; refresh before toggling.");
    const tasks = this.app.plugins?.plugins?.["obsidian-tasks-plugin"]?.apiV1;
    if (typeof tasks?.executeToggleTaskDoneCommand !== "function") {
      if (primaryText(rec).includes("🔁")) throw new Error("Enable Tasks 7.2+ or toggle this recurring task in its source; Orbit will not approximate recurrence.");
      return this._updateTask(id, { status }, { ...options, expectedHeads, nativeToggle: true });
    }
    const file = this.app.vault.getAbstractFileByPath(rec.source.path);
    if (!(file instanceof TFile) || !this.allowedSource(file.path)) throw new Error("Source left the watched scope.");
    const initialRaw = await this.app.vault.read(file);
    this.assertSourceEditor(rec, file, actor);
    this.assertAccess("edit", file.path, { doc: this.accessDoc(this.documentSnapshot(file.path, initialRaw)), actor });
    const prepared = this.computeTasksApiToggle(rec, initialRaw, tasks, status);
    const intent = await this.audit({ action: "tasks-api-toggle-intent", actor, taskId: id, patch: { status }, path: file.path });
    await this.app.vault.process(file, raw => {
      this.assertSourceEditor(rec, file, actor); options.beforeWrite?.();
      if (this.app.plugins?.plugins?.["obsidian-tasks-plugin"]?.apiV1 !== tasks) throw new Error("Tasks provider changed; retry after refreshing.");
      if (digest(raw) !== rec.source.documentHash) throw new Error("Source changed before Tasks API toggle.");
      this.assertAccess("edit", file.path, { doc: this.accessDoc(this.documentSnapshot(file.path, raw)), actor });
      return prepared;
    });
    await this.audit({ action: "tasks-api-toggle-completed", actor, taskId: id, intent, path: file.path });
    await this.scan(); return this.get(id);
  }
  pinTask(id, options = {}) {
    return this.enqueue(async () => {
      const { expectedHeads } = options, actor = this.actor;
      this.assertWrite(); await this.readyAccess(); await this.indexReady();
      if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before linking source tasks.");
      const rec = this.get(id); if (!rec) throw new Error("Task is no longer indexed.");
      if (expectedHeads && JSON.stringify(rec.heads) !== JSON.stringify(expectedHeads)) throw new Error("Source changed before pinning. Review the current revision.");
      if (rec.source.stable) return rec;
      this.assertWrite(); this.assertSourceEditor(rec); assertCanEdit(rec, actor);
      const file = this.app.vault.getAbstractFileByPath(rec.source.path);
      if (!(file instanceof TFile) || !this.allowedSource(file.path) || this.diagnostics.length) throw new Error("Source cannot be pinned safely.");
      this.assertAccess("edit", file.path, { doc: this.accessDoc(this.documents.get(file.path)), actor });
      const intent = await this.audit({ action: "pin-source-intent", actor, taskId: id, path: file.path });
      let pinnedHash, storedInDb = false;
      await this.app.vault.process(file, raw => {
        this.assertSourceEditor(rec, file, actor);
        if (digest(raw) !== rec.source.documentHash) throw new Error("Source document changed. Refresh before linking.");
        this.assertAccess("edit", file.path, { doc: this.accessDoc(this.documentSnapshot(file.path, raw)), actor });
        assertCanEdit(this.parsedRecords(file.path, raw).find(i => i.id === id), actor);
        if (rec.source.structure === "document") {
          const fm = splitFrontmatter(raw, parseYaml).properties;
          if (!hasLegacyOrbit(fm)) { storedInDb = true; pinnedHash = digest(raw); return raw; }
          const next = patchProperties(raw, { orbit_document_id: rec.id }, this.propertyOptions(file.path));
          pinnedHash = digest(next); return next;
        }
        const next = patchBlock(raw, rec, {}, false, this.members());
        pinnedHash = digest(next); return next;
      });
      if (storedInDb) {
        const meta = await this.taskStore().setDocMeta(file.path, { documentId: rec.id });
        this._docMetaCache.set(file.path, meta);
      }
      await this.audit({ action: "pin-source-completed", actor, taskId: id, intent, path: file.path });
      await this.scan();
      const pinned = this.get(id);
      if (!pinned || pinned.source.documentHash !== pinnedHash) throw new Error("Source changed after pinning. Review it before linking.");
      return pinned;
    });
  }
  async linkMention(id, taskId, expectedHeads, link = true) {
    this.assertWrite();
    if (typeof id !== "string" || !id || typeof taskId !== "string" || !taskId) throw new Error("Provide the mention id and the taskId.");
    if (!Array.isArray(expectedHeads)) throw new Error("Query the task, then provide expectedHeads for a guarded update.");
    const task = this.get(taskId);
    if (!task || ["mention", "request"].includes(task.nativeKind)) throw new Error("Native task not found; refresh the watched folders.");
    if (!task.source.personal) throw new Error("Only tasks in member task notes can link mentions.");
    const cur = Array.isArray(task.values.mentions) ? task.values.mentions : [];
    if (!link) return cur.includes(id) ? this.updateTask(taskId, { mentions: cur.filter(x => x !== id) }, { expectedHeads }) : task;
    const mention = this.get(id);
    if (!mention || !["mention", "request"].includes(mention.nativeKind)) throw new Error("Select a mention or decision-request candidate.");
    if (cur.includes(id)) return task;
    const holder = this.findRecord(i => i.source.managed && i.id !== taskId && (i.values.sourceId === id || (i.values.mentions || []).includes(id)));
    if (holder) throw new Error(holder.values.sourceId === id ? "This mention was converted to a task already." : "This mention is linked to another task already. Unlink it there first.");
    return this.updateTask(taskId, { mentions: [...cur, id] }, { expectedHeads });
  }
  async promote(id, values, { notes } = {}) {
    values ??= {};
    if (typeof values !== "object" || Array.isArray(values) || Object.keys(values).some(k => !PROMOTE_FIELDS.includes(k))) throw new Error("Unsupported conversion field.");
    this.assertWrite();
    let rec = this.get(id);
    const tracked = () => this.findRecord(i => i.source.managed && i.values.sourceId === id);
    if (tracked()) return tracked();
    if (!rec || !["mention", "request"].includes(rec.nativeKind)) throw new Error("Select a mention or decision-request candidate.");
    if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before accepting a candidate.");
    if (!rec.source.stable) {
      try { rec = await this.pinTask(id, { expectedHeads: rec.heads }); }
      catch (e) { notes?.push?.(e instanceof Error ? e.message : String(e)); rec = this.get(id) || rec; }
      if (tracked()) return tracked();
    }
    return this.createTask({ title: rec.values.title, assignees: rec.assignees, priority: rec.values.priority, status: "todo", note: rec.source.path, ...clone(values) }, stableId(`accepted\0${rec.source.path}\0${rec.id}`), { sourceRecord: rec });
  }
  async syncDiscussionProjections() {
    if (this.syncingDiscussions) return this.syncingDiscussions;
    let jRev; try { jRev = this.plugin.journal.revision?.(); } catch { jRev = undefined; }
    const gate = jRev === undefined ? null : `${this.actor}\0${jRev}\0${this.recordsRevision}`;
    if (gate !== null && gate === this.discussionGate && typeof this.discussionSignature === "string") return;
    const textDigest = r => r.source.hash || digest(r.source.text);
    this.syncingDiscussions = (async () => {
      const actor = this.actor, byTask = new Map();
      for (const r of this.plugin.journal.list("comment")) if (r.values.taskId) {
        if (!byTask.has(r.values.taskId)) byTask.set(r.values.taskId, []);
        byTask.get(r.values.taskId).push([r.id, r.heads]);
      }
      const notes = [...this.records.values()].filter(r => r.source?.personal).map(r => [r.id, textDigest(r)]);
      const sig = JSON.stringify([actor, [...byTask], notes]);
      if (sig === this.discussionSignature) { this.discussionGate = gate; return; }
      this.projectedComments ||= new Map(); let complete = true;
      for (const [id, heads] of byTask) {
        const task = this.records.get(id);
        if (!task?.source.personal || !canEdit(task, actor, { admin: false })) continue;
        if (this.projectedComments.get(id) === JSON.stringify([actor, heads, textDigest(task)])) continue;
        try { const after = await this.syncTaskComments(id); this.projectedComments.set(id, JSON.stringify([actor, heads, after?.source?.text ? textDigest(after) : ""])); }
        catch { complete = false; }
      }
      if (complete) { this.discussionSignature = sig; this.discussionGate = gate; }
    })().finally(() => { this.syncingDiscussions = null; });
    return this.syncingDiscussions;
  }
  syncTaskComments(taskId) {
    const actor = this.actor;
    return this.enqueue(async () => {
      await this.readyAccess(); await this.indexReady();
      for (let attempt = 0; ; attempt++) {
        this.assertActor(actor);
        const rec = this.get(taskId) || this.plugin.journal.get("task", taskId);
        if (!rec) throw new Error("Task is no longer indexed.");
        if (!rec.source?.personal) return rec;
        if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before projecting comments.");
        const file = this.app.vault.getAbstractFileByPath(rec.source.path);
        if (!attempt && file instanceof TFile && this.allowedSource(file.path) && digest(await this.app.vault.read(file)) !== rec.source.documentHash) { await this.scan(); continue; }
        this.assertSourceEditor(rec, file, actor); assertCanEdit(rec, actor);
        this.assertAccess("edit", file.path, { doc: this.accessDoc(this.documents.get(file.path)), actor });
        const changed = await this.queueEdit(file.path, async () => {
          const raw = await this.app.vault.read(file);
          if (digest(raw) !== rec.source.documentHash) throw new Error("Task document changed; refresh before projecting comments.");
          if (syncComments(raw, taskId, this.plugin.journal.list("comment")) === raw) return false;
          await this.app.vault.process(file, cur => {
            this.assertSourceEditor(rec, file, actor);
            if (digest(cur) !== rec.source.documentHash) throw new Error("Task document changed; refresh before projecting comments.");
            const liveDoc = this.documentSnapshot(file.path, cur);
            this.assertAccess("edit", file.path, { doc: this.accessDoc(liveDoc), actor });
            const members = this.members(), live = this.parsedRecords(file.path, cur, undefined, members).find(i => i.id === taskId);
            assertCanEdit(live, actor); assertCanEdit(liveDoc, actor);
            return this.prepareWritten(file.path, syncComments(cur, taskId, this.plugin.journal.list("comment")), members);
          });
          return true;
        });
        if (!changed) return rec;
        await this.scan(); return this.get(taskId);
      }
    });
  }
  scheduleRepair() {
    if (this.disposed) return;
    clearTimeout(this.repairTimer);
    this.repairTimer = setTimeout(() => { this.repairTimer = null; void this.repairRelations().catch(() => {}); }, REPAIR_DELAY_MS);
    this.repairTimer?.unref?.();
  }
  needsRepair(data, text, p, title) { return Boolean(this.staleRelations(data, this.metaHints(text, p))) || staleParentLabel(text, title); }
  async repairRelations() {
    const actor = this.actor;
    if (this.disposed || !validLogin(actor)) return;
    await this.scan();
    return this.enqueue(async () => {
      try { this.assertActor(actor); } catch { return; }
      await this.readyAccess();
      if (this.diagnostics.length) return;
      const files = new Map(), title = id => this.records.get(id)?.values.title;
      for (const r of this.records.values()) {
        if (!r.source?.personal || this.documents.get(r.source.path)?.values.owner !== actor || !canEdit(r, actor, { admin: false })) continue;
        if (!this.needsRepair(r.values, r.source.text, r.source.path, title(r.values.parentId))) continue;
        if (!files.has(r.source.path)) files.set(r.source.path, []);
        files.get(r.source.path).push(r.id);
      }
      let wrote = false;
      for (const [p, ids] of files) {
        const rec = this.records.get(ids[0]);
        try {
          const file = this.app.vault.getAbstractFileByPath(p);
          this.assertSourceEditor(rec, file, actor);
          this.assertAccess("edit", p, { doc: this.accessDoc(this.documents.get(p)), actor });
          await this.queueEdit(p, () => this.app.vault.process(file, raw => {
            this.assertSourceEditor(rec, file, actor);
            if (digest(raw) !== rec.source.documentHash) throw new Error("Member task note changed; the next run repairs it.");
            const liveDoc = this.documentSnapshot(p, raw);
            assertCanEdit(liveDoc, actor); this.assertAccess("edit", p, { doc: this.accessDoc(liveDoc), actor });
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
  quarantinedDuplicatePages(live) {
    const folder = live.slice(0, live.lastIndexOf("/") + 1);
    return [...this.quarantine.entries()].filter(([p, q]) => q.stage === "duplicate-id" && isRolledTaskPath(p) && p.startsWith(folder) && !p.slice(folder.length).includes("/")).map(([p]) => p);
  }
  async healRolledDuplicates(actor, live) {
    const pages = this.quarantinedDuplicatePages(live);
    if (!pages.length) return 0;
    await this.readyAccess();
    const vault = this.app.vault, liveFile = vault.getAbstractFileByPath(live);
    if (!(liveFile instanceof TFile) || !this.allowedSource(live)) return 0;
    const liveRec = [...this.records.values()].find(r => r.source.path === live);
    if (liveRec) this.assertSourceEditor(liveRec, liveFile, actor);
    const rawLive = await vault.read(liveFile), liveParsed = parsePersonalTasks(rawLive);
    if (!liveParsed || this.documentSnapshot(live, rawLive).values.owner !== actor) return 0;
    const liveData = new Map(liveParsed.tasks.map(task => [task.data.id, task.data]));
    let healed = 0;
    for (const page of pages) {
      const pageFile = vault.getAbstractFileByPath(page);
      if (!(pageFile instanceof TFile) || !this.allowedSource(page)) continue;
      try {
        this.assertActor(actor);
        if (pageFile.path !== page || vault.getAbstractFileByPath(page) !== pageFile || !this.allowedSource(page)) continue;
        this.plugin.validateNotePath(page);
        const rawPage = await vault.read(pageFile), snap = this.documentSnapshot(page, rawPage);
        if (snap.values.owner !== actor) continue;
        assertCanEdit(snap, actor); this.assertAccess("edit", page, { doc: this.accessDoc(snap), actor });
        this.assertEditorClean(page, snap.source.editorHash || snap.source.documentHash);
        const parsed = parsePersonalTasks(rawPage);
        if (!parsed) continue;
        const dupIds = parsed.tasks.filter(t => liveData.has(t.data.id) && stable(liveData.get(t.data.id)) === stable(t.data)).map(t => t.data.id);
        if (!dupIds.length) continue;
        const nextPage = removeBlocks(rawPage, dupIds).raw;
        if (Buffer.byteLength(nextPage, "utf8") > this.scope.maxFileBytes) continue;
        scanMarkdown(page, nextPage, parseYaml, this.members());
        await this.queueEdit(page, () => vault.process(pageFile, cur => {
          this.assertActor(actor);
          this.assertAccess("edit", page, { doc: this.accessDoc(this.documentSnapshot(page, cur)), actor });
          if (digest(cur) !== digest(rawPage)) throw new Error("Rolled task note changed during duplicate cleanup.");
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
        const back = this.returnPlan(actor, live), dupPages = this.quarantinedDuplicatePages(live), due = !back.size ? await this.rollDue(actor, live, now) : false;
        if (!back.size && !due && !dupPages.length) { result.skipped = "nothing-due"; return result; }
        if (!back.size && !dupPages.length && !(await this.rollPlan(actor, live, now)).size) { await this.markRolled(actor, now); result.skipped = "nothing-eligible"; return result; }
        const sync = await this.quietSync();
        if (!sync.ok) { result.skipped = sync.reason; this.tidyAfter = Date.now() + ROLL_RETRY_MS; return result; }
        try {
          await this.scan();
          await this.enqueue(async () => {
            this.assertActor(actor);
            if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before moving tasks.");
            deduplicated += await this.healRolledDuplicates(actor, live);
            const move = async (from, to, ids, action) => {
              try { await this.moveTaskBlocks(actor, from, to, ids, action); await this.scan(); return true; }
              catch (e) { result.failed++; this.plugin.logger?.warn?.("tasks.rollover-failed", { path: to, error: e?.name || "Error" }); await this.scan(); return false; }
            };
            for (const [page, ids] of this.returnPlan(actor, live)) if (await move(page, live, ids, "tasks-returned")) result.returned += ids.length;
            if (!await this.rollDue(actor, live, now)) return;
            const p = await this.rollPlan(actor, live, now);
            await this.markRolled(actor, now);
            for (const [page, ids] of p) if (await move(live, page, ids, "tasks-rolled")) { result.rolled += ids.length; result.pages.push(page); }
          });
          if (result.failed) this.tidyAfter = Date.now() + ROLL_RETRY_MS;
          await this.scan();
        } finally { await sync.release(); }
        return result;
      } catch (e) {
        result.skipped = "failed"; this.tidyAfter = Date.now() + ROLL_RETRY_MS;
        this.plugin.logger?.warn?.("tasks.rollover-failed", { error: e?.name || "Error" });
        return result;
      } finally { span?.end({ returned: result.returned, rolled: result.rolled, deduplicated, pages: result.pages.length, failed: result.failed, skipped: result.skipped }); }
    })().finally(() => { this.tidying = null; });
    return this.tidying;
  }
  ownTaskFile(actor) {
    const paths = [...this.documents].filter(([p, doc]) => isLiveTaskPath(p) && doc.values.owner === actor && !this.quarantine.has(p)).map(([p]) => p);
    return paths.length === 1 ? paths[0] : "";
  }
  returnPlan(actor, live) {
    const folder = live.slice(0, live.lastIndexOf("/") + 1), p = new Map();
    const rolled = [...this.records.values()].filter(r => { const rp = r.source?.path; return Boolean(r.source?.personal && isRolledTaskPath(rp) && rp.startsWith(folder) && !rp.slice(folder.length).includes("/") && this.documents.get(rp)?.values.owner === actor && !this.quarantine.has(rp)); });
    if (!rolled.length) return p;
    const byId = new Map(rolled.map(r => [r.id, r])), children = new Map(), roots = new Set(), added = new Set();
    for (const r of rolled) if (r.values.parentId && byId.has(r.values.parentId)) { if (!children.has(r.values.parentId)) children.set(r.values.parentId, []); children.get(r.values.parentId).push(r); }
    for (const r of rolled) {
      if (["done", "canceled"].includes(r.values.status)) continue;
      let root = r; const seen = new Set([root.id]);
      while (root.values.parentId && byId.has(root.values.parentId) && !seen.has(root.values.parentId)) { seen.add(root.values.parentId); root = byId.get(root.values.parentId); }
      roots.add(root.id);
    }
    for (const rootId of roots) {
      const stack = [byId.get(rootId)];
      while (stack.length) {
        const cur = stack.pop();
        if (!cur || added.has(cur.id)) continue;
        added.add(cur.id);
        if (!p.has(cur.source.path)) p.set(cur.source.path, []);
        p.get(cur.source.path).push(cur.id);
        for (const child of [...(children.get(cur.id) || [])].reverse()) stack.push(child);
      }
    }
    return p;
  }
  async changeTimes(records) {
    let touched = new Map();
    try { touched = await this.historyStore.touched(records.map(r => r.id)); } catch { touched = new Map(); }
    const time = v => { const at = Date.parse(v || ""); return Number.isFinite(at) ? at : 0; };
    return new Map(records.map(r => {
      const rank = Number(r.values.rank), ranked = Number.isFinite(rank) && Math.abs(rank) >= 1e11 ? Math.abs(rank) : 0;
      return [r.id, Math.max(time(r.values.updatedAt), time(r.values.createdAt), ranked, time(touched.get(r.id)))];
    }));
  }
  async rollDue(actor, live, now) {
    if (now - (await this.rolledAt(actor)) < ROLL_EVERY_MS) return false;
    if ((this.app.vault.getAbstractFileByPath(live)?.stat?.size || 0) > ROLL_BYTES) return true;
    const closed = [...this.records.values()].filter(r => r.source.path === live && r.source.personal && ["done", "canceled"].includes(r.values.status));
    if (!closed.length) return false;
    const times = await this.changeTimes(closed);
    return closed.some(r => times.get(r.id) > 0 && times.get(r.id) < now - ROLL_STALE_MS);
  }
  async rolledAt(actor) {
    if (!this.rollTimes) {
      this.rollTimes = {};
      try { const a = this.app.vault.adapter, p = this.localFile("rollover.json"); if (await a.exists(p)) { const s = JSON.parse(await a.read(p)); if (s?.schema === 1 && s.last && typeof s.last === "object") this.rollTimes = s.last; } }
      catch { this.rollTimes = {}; }
    }
    return Number(this.rollTimes[actor]) || 0;
  }
  async markRolled(actor, now) {
    await this.rolledAt(actor); this.rollTimes[actor] = now;
    try { await unifiedStore().atomicWriteFile(this.app.vault.adapter, this.localFile("rollover.json"), `${JSON.stringify({ schema: 1, last: this.rollTimes })}\n`); } catch {}
  }
  async linkedBlocks(path) {
    const cache = this.app.metadataCache, resolved = cache?.resolvedLinks, adapter = this.app.vault.adapter;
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
      try { refs = typeof cache.getCache === "function" ? cache.getCache(source) : cache.getFileCache?.(this.app.vault.getAbstractFileByPath(source)); } catch { refs = null; }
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
    const times = await this.changeTimes(own), children = new Map(), byId = new Map(all.map(r => [r.id, r]));
    for (const r of all) if (r.values?.parentId) { if (!children.has(r.values.parentId)) children.set(r.values.parentId, []); children.get(r.values.parentId).push(r); }
    const settled = r => r.source.path === live && r.source.personal === true && ["done", "canceled"].includes(r.values.status) && times.get(r.id) > 0 && times.get(r.id) < now - ROLL_AGE_MS && !linked.has(r.source.blockId) && canEdit(r, actor, { admin: false });
    const whole = new Map(), visiting = new Set();
    const movable = r => {
      if (whole.has(r.id)) return whole.get(r.id);
      if (visiting.has(r.id)) return false;
      visiting.add(r.id);
      const res = settled(r) && (children.get(r.id) || []).every(movable);
      visiting.delete(r.id); whole.set(r.id, res);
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
      const ids = [], stack = [root]; let newest = 0;
      while (stack.length) { const r = stack.pop(); ids.push(r.id); newest = Math.max(newest, times.get(r.id)); stack.push(...(children.get(r.id) || []).filter(c => moving.has(c.id)).reverse()); }
      const page = rolledTaskPath(live, newest);
      if (!p.has(page)) p.set(page, []);
      p.get(page).push(...ids);
    }
    return p;
  }
  async quietSync() {
    const sync = this.syncApi(), none = { ok: true, reason: "", release: async () => {} };
    if (!sync) return none;
    const status = () => { try { return sync.status() || {}; } catch { return {}; } };
    if (status().paused) return { ok: false, reason: "sync-paused", release: async () => {} };
    if (["off", "unsupported"].includes(status().state)) return none;
    try { if (typeof sync.syncNow === "function") await sync.syncNow(); } catch { return { ok: false, reason: "sync-failed", release: async () => {} }; }
    const after = status();
    if (after.state !== "synced" || after.behind || after.paused) return { ok: false, reason: "sync-not-settled", release: async () => {} };
    try { await sync.pause(ROLL_PAUSE_MS); } catch { return { ok: false, reason: "sync-failed", release: async () => {} }; }
    if (!status().paused) return { ok: false, reason: "sync-failed", release: async () => {} };
    return { ok: true, reason: "", release: async () => { try { await sync.resume(); } catch (e) { this.plugin.logger?.warn?.("tasks.rollover-resume-failed", { error: e?.name || "Error" }); } } };
  }
  rolledDocument(member, p, eol) { return `${serialize({ added: todayIso(), updated: todayIso(), ...pageProperties(member) })}\n${MANAGED_NOTICE}\n\n# ${rolledTitle(p)}\n\n${emptyRegion("\n")}`.replace(/\r?\n/g, eol); }
  async moveTaskBlocks(actor, from, to, ids, action) {
    this.assertActor(actor); await this.readyAccess();
    if (!ids.length) return;
    const vault = this.app.vault, fromFile = vault.getAbstractFileByPath(from), toFile = vault.getAbstractFileByPath(to), first = this.records.get(ids[0]), members = this.members();
    if (!first || ids.some(id => this.records.get(id)?.source.path !== from)) throw new Error("A task to move is no longer in its note.");
    this.assertSourceEditor(first, fromFile, actor);
    if (toFile && !(toFile instanceof TFile)) throw new Error("The member task path is not a Markdown file.");
    if (!toFile && !isRolledTaskPath(to)) throw new Error("The member task note is missing.");
    this.plugin.validateNotePath(to); this.personalPaths.add(to);
    if (!this.allowedSource(to)) throw new Error("The member task note is explicitly excluded.");
    this.assertAccess("edit", from, { doc: this.accessDoc(this.documents.get(from)), actor });
    this.assertAccess(toFile ? "edit" : "create", to, { ...(toFile ? { doc: this.accessDoc(this.documents.get(to)) } : {}), actor });
    await this.queueEdits([from, to], async () => {
      const rawFrom = await vault.read(fromFile), rawTo = toFile ? await vault.read(toFile) : null;
      if (digest(rawFrom) !== this.files.get(from) || (toFile && digest(rawTo) !== this.files.get(to))) throw new Error("A member task note changed; the next run moves the tasks.");
      const fromDoc = this.documentSnapshot(from, rawFrom), toDoc = toFile ? this.documentSnapshot(to, rawTo) : null;
      assertCanEdit(fromDoc, actor); this.assertAccess("edit", from, { doc: this.accessDoc(fromDoc), actor });
      if (toFile) { this.assertSourceEditor(toDoc, toFile, actor); assertCanEdit(toDoc, actor); this.assertAccess("edit", to, { doc: this.accessDoc(toDoc), actor }); }
      else this.assertAccess("create", to, { actor });
      const base = rawTo ?? this.rolledDocument(fromDoc.values.owner || actor, to, rawFrom.includes("\r\n") ? "\r\n" : "\n");
      const there = new Map((parsePersonalTasks(base)?.tasks || []).map(t => [t.data.id, t.data])), taken = removeBlocks(rawFrom, ids);
      for (const b of taken.blocks) if (there.has(b.data.id) && stable(there.get(b.data.id)) !== stable(b.data)) throw new Error("A task is in both member task notes with different data; both are kept for review.");
      const fresh = taken.blocks.filter(b => !there.has(b.data.id)), moved = new Set(ids), title = id => this.records.get(id)?.values.title;
      const ctx = (p, data, inside) => ({ path: p, parent: !data.parentId ? null : inside(data.parentId) ? { title: title(data.parentId), path: p, blockId: `orbit-${data.parentId}` } : moved.has(data.parentId) ? { title: title(data.parentId), path: to, blockId: `orbit-${data.parentId}` } : this.parentLink(data.parentId) || null });
      let nextTo = insertBlocks(base, fresh);
      for (const b of fresh) nextTo = updatePersonalTask(nextTo, b.data.id, {}, ctx(to, b.data, id => moved.has(id) || there.has(id)));
      let nextFrom = taken.raw;
      for (const t of parsePersonalTasks(nextFrom)?.tasks || []) if (moved.has(t.data.parentId)) nextFrom = updatePersonalTask(nextFrom, t.data.id, {}, ctx(from, t.data, () => false));
      for (const [p, text] of [[to, nextTo], [from, nextFrom]]) this.prepareWritten(p, text, members, "Member task note exceeds 1 MiB; no text was written.");
      const check = () => { this.assertActor(actor); if (!this.allowedSource(to) || !this.allowedSource(from)) throw new Error("The member task note left the allowed scope."); };
      check();
      let created = null;
      if (toFile) await vault.process(toFile, cur => { check(); if (digest(cur) !== digest(rawTo)) throw new Error("A member task note changed; the next run moves the tasks."); return nextTo; });
      else { if (vault.getAbstractFileByPath(to)) throw new Error("Member task note appeared; retry without replacing it."); created = await vault.create(to, nextTo); }
      try {
        await vault.process(fromFile, cur => {
          this.assertSourceEditor(first, fromFile, actor); check();
          if (digest(cur) !== digest(rawFrom)) throw new Error("A member task note changed; the next run moves the tasks.");
          return nextFrom;
        });
      } catch (err) {
        try {
          const f = created || toFile;
          if (digest(await vault.read(f)) === digest(nextTo)) {
            if (created) { if (typeof vault.delete === "function") await vault.delete(f); else await vault.adapter.remove(to); }
            else await vault.process(f, cur => (digest(cur) === digest(nextTo) ? rawTo : cur));
          }
        } catch (undo) { this.plugin.logger?.warn?.("tasks.rollover-undo-failed", { path: to, error: undo?.name || "Error" }); }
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
    return isPersonalTaskPath(a) && isPersonalTaskPath(b) && a.slice(0, a.lastIndexOf("/")) === b.slice(0, b.lastIndexOf("/"));
  }
  boardFolder() { return `${place("boards")}/default`; }
  async boardLayout() { const nodes = await this.foldBoardFiles(); this.noteBoardFold(nodes); return { nodes, revision: this.boardRevision || 0 }; }
  noteBoardFold(nodes) {
    const key = stable(nodes);
    if (key === this.boardKey) return false;
    this.boardKey = key; this.boardRevision = (this.boardRevision || 0) + 1;
    return true;
  }
  async foldBoardFiles() {
    const adapter = this.app.vault.adapter, folder = this.boardFolder(), lists = [], cache = this.boardLists ||= new Map();
    if (!this.boardListing) this.boardListing = await adapter.exists(folder) ? (await adapter.list(folder)).files : [];
    const listed = new Set(this.boardListing);
    for (const file of this.boardListing) {
      const stat = this.app.vault.getAbstractFileByPath?.(file)?.stat;
      const rel = file.startsWith(`${folder}/`) ? file.slice(folder.length + 1) : file.slice(file.lastIndexOf("/") + 1);
      if (!fileOwner(rel) || (stat?.size || 0) > BOARD_FILE_BYTES) continue;
      const stamp = boardStampOf(stat), cached = cache.get(file);
      if (cached && (cached.written || (stamp && cached.stamp === stamp))) { lists.push(cached.list); continue; }
      assertPhysicalPath(adapter.getBasePath?.(), file);
      try { const list = parseLayout(await adapter.read(file)); cache.set(file, { stamp, list }); lists.push(list); }
      catch { cache.delete(file); }
    }
    for (const f of [...cache.keys()]) if (!listed.has(f)) cache.delete(f);
    return foldLayout(lists, { now: Date.now() });
  }
  journalHolds() {
    try { const j = this.plugin.journal, s = j?.held?.(); return Boolean(s && (s.records?.length || s.files?.length)) || Boolean(j?.errors?.()?.length); } catch { return true; }
  }
  setBoardLayout({ nodes } = {}) {
    const run = (this.boardQueue || Promise.resolve()).then(async () => {
      this.assertWrite(); await this.indexReady(); const actor = this.actor;
      if (!Array.isArray(nodes) || nodes.length > MAX_NODES || nodes.some(i => !layoutNode(i))) throw new Error("Provide nodes as a list of { id, x, y, at }: a task id, two finite numbers and an ISO time.");
      const device = deviceIdOf(this.app);
      if (!device) throw new Error("This device has no Orbit device ID yet. Reload Orbit Identity, then move the card again.");
      const adapter = this.app.vault.adapter, folder = this.boardFolder(), p = `${folder}/${fileName(actor, device)}`;
      assertPhysicalPath(adapter.getBasePath?.(), p);
      const before = await adapter.exists(p) ? await adapter.read(p) : "", peers = await this.foldBoardFiles(), preserved = this.quarantinedPersistedIds();
      const complete = Boolean(this.stateKey) && !this.diagnostics.length && !this.hasQuarantinedTaskSource() && !this.journalHolds();
      const exists = id => !complete || this.records.has(id) || preserved.has(id) || this.archivedIds?.has(id) || Boolean(this.plugin.journal.get("task", id)) || Boolean(this.plugin.journal.heldRecord?.("task", id));
      const text = serializeLayout(mergeLayout(parseLayout(before), nodes, exists, { peers }));
      this.assertActor(actor);
      if (text !== before) {
        await this.ensureFolder(folder); await adapter.write(p, text);
        (this.boardLists ||= new Map()).set(p, { stamp: "", list: parseLayout(text), written: true });
        if (!this.boardListing?.includes(p)) this.boardListing = null;
      }
      await this.boardLayoutChanged();
      return { path: p, changed: text !== before };
    });
    this.boardQueue = run.catch(() => {});
    return run;
  }
  async boardLayoutChanged() {
    if (!this.disposed && this.noteBoardFold(await this.foldBoardFiles())) this.app.workspace.trigger("orbit-board-layout:changed");
  }
  boardFileChanged(p) {
    if (this.disposed || typeof p !== "string" || !within(p, place("boards"))) return;
    this.boardListing = null; this.boardLists?.delete(p);
    clearTimeout(this.boardTimer);
    this.boardTimer = setTimeout(() => { this.boardTimer = null; void this.boardLayoutChanged().catch(() => {}); }, BOARD_EVENT_MS);
    this.boardTimer?.unref?.();
  }
  async openSource(id) {
    const rec = this.get(id); if (!rec) throw new Error("Source is unavailable.");
    const file = this.app.vault.getAbstractFileByPath(rec.source.path);
    if (!(file instanceof TFile) || !this.allowedSource(file.path)) throw new Error("Source is outside the watched scope.");
    await this.app.workspace.getLeaf(false).openFile(file, { eState: { line: rec.source.line } });
  }
  async createDocument(path, content = "", { authorship = "agent" } = {}) {
    if (!["agent", "operator"].includes(authorship)) throw new Error("authorship is agent or operator.");
    this.assertWrite(); const actor = this.actor; await this.readyAccess();
    this.plugin.validateNotePath(path); this.assertAccess("create", path, { actor });
    if (typeof content !== "string" || content.length > 1048576) throw new Error("Document content is too large.");
    if (await this.app.vault.adapter.exists(path)) throw new Error("Document exists; nothing was overwritten.");
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (parent && !await this.app.vault.adapter.exists(parent)) throw new Error("Create the approved destination folder first.");
    const parsed = splitFrontmatter(content, parseYaml); let fm = parsed.properties, section = null;
    if (inStore(path) || agentFolderOf(path) !== null || fm.workspace === "agent") section = "agent";
    else { try { section = this.plugin.extension?.sectionOf?.(path) ?? null; } catch { section = null; } }
    const kind = kindOf(fm, { section, path });
    if (kind === "agent-file") {
      const own = new Set([...KINDS["agent-file"].required, ...KINDS["agent-file"].optional]), model = new Set([...ORDER, ...LEGACY_KEYS]);
      fm = Object.fromEntries(Object.entries(fm).filter(([k]) => own.has(k) || !model.has(k)));
    } else if (kind !== "member-board") fm = createdProperties(fm, actor, authorship);
    if (!fm.added) fm.added = todayIso();
    if (!fm.updated) fm.updated = fm.added;
    this.assertActor(actor); this.plugin.validateNotePath(path); this.assertAccess("create", path, { actor });
    let text;
    try {
      text = `${serialize(fm)}${parsed.body}`;
      const planned = plan(text, { path, section });
      if (!planned.refused && planned.changed) text = planned.text;
    } catch { text = `---\n${stringifyYaml(ordered(fm)).trimEnd()}\n---\n${parsed.body}`; }
    const file = await this.app.vault.create(path, text);
    await this.audit({ action: "create-document", actor, path });
    return { path: file.path, authors: Array.isArray(fm.Author) ? fm.Author : [] };
  }
  async updateDocument(path, patch, expectedHash, options = {}) {
    this.assertWrite(); const actor = this.actor; await this.readyAccess(); await this.indexReady();
    if (!patch || typeof patch !== "object" || Array.isArray(patch) || !Object.keys(patch).length || Object.keys(patch).some(k => !DOC_PATCH_KEYS.has(k))) throw new Error("Unsupported document task field.");
    validateTaskPatch(patch); patch = clone(patch);
    if (typeof expectedHash !== "string" || !/^[0-9a-f]{64}$/.test(expectedHash)) throw new Error("Provide the current full document hash before editing properties.");
    this.plugin.validateNotePath(path);
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || !this.allowedSource(path)) throw new Error("Document is missing or outside the allowed scope.");
    if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before editing document properties.");
    const raw = await this.app.vault.read(file), snapshot = this.documentSnapshot(path, raw);
    if (snapshot.source.documentHash !== expectedHash) throw new Error("Document changed; refresh before editing properties.");
    const checkAuthor = cur => {
      const fm = splitFrontmatter(cur, parseYaml).properties, rec = this.documentSnapshot(path, cur);
      assertCanEdit(rec, actor, patch);
      this.assertAccess("edit", path, { doc: this.accessDoc(rec), actor });
      if (fm.orbit_kind !== "document-task" && Object.keys(patch).some(k => !DOC_META_KEYS.has(k))) throw new Error("Mark the source as orbit_kind: document-task before editing its execution properties.");
      const task = this.parsedRecords(path, cur).find(i => i.source.structure === "document");
      if (task) this.validateRelations(task.id, { ...task.values, ...patch }, task.values);
      else if (patch.decisionId) this.validateRelations(stableId(path), patch);
      return fm;
    };
    this.assertSourceEditor(snapshot, file, actor);
    const initialFm = checkAuthor(raw);
    const intent = await this.audit({ action: "document-properties-intent", actor, path, patch });
    const metaPatch = {};
    for (const k of ["priority", "permission", "editors", "decisionId"]) if (patch[k] !== undefined) metaPatch[k] = patch[k];
    if (patch.assignees !== undefined || patch.assignee !== undefined) metaPatch.assignees = loginList(patch.assignees ?? patch.assignee);
    let resultHash = expectedHash;
    if (!hasLegacyOrbit(initialFm)) {
      this.assertSourceEditor(snapshot, file, actor); options.beforeWrite?.();
      const cur = await this.app.vault.read(file);
      if (digest(cur) !== expectedHash) throw new Error("Document changed; refresh before editing properties.");
      checkAuthor(cur);
      const saved = await this.taskStore().setDocMeta(path, metaPatch);
      this._docMetaCache.set(path, saved);
      this.forcedPaths.add(path);
    } else {
      await this.app.vault.process(file, cur => {
        this.assertSourceEditor(snapshot, file, actor); options.beforeWrite?.();
        if (digest(cur) !== expectedHash) throw new Error("Document changed; refresh before editing properties.");
        checkAuthor(cur);
        const changes = Object.fromEntries(Object.entries(patch).filter(([k]) => MAP[k]).map(([k, v]) => [MAP[k], v]));
        if (patch.assignees !== undefined || patch.assignee !== undefined) changes.orbit_assignees = loginList(patch.assignees ?? patch.assignee);
        const task = this.parsedRecords(path, cur).find(i => i.source.structure === "document");
        if (task && !task.source.stable) changes.orbit_document_id = task.id;
        changes.updated = todayIso();
        const next = patchProperties(cur, changes, this.propertyOptions(path));
        const members = this.members();
        this.rememberWrittenParse(path, next, scanMarkdown(path, next, parseYaml, members), members);
        resultHash = digest(next); return next;
      });
      if (this._taskStore && Object.keys(metaPatch).length) {
        const saved = await this._taskStore.setDocMeta(path, metaPatch).catch(() => null);
        if (saved) this._docMetaCache.set(path, saved);
      }
    }
    await this.audit({ action: "document-properties-completed", actor, path, intent });
    await this.scan();
    return { path, documentHash: resultHash };
  }
  async exportCanvas(ids, { title = "Orbit tasks" } = {}) {
    this.assertWrite(); const actor = this.actor;
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_CANVAS_ITEMS || new Set(ids).size !== ids.length || ids.some(id => typeof id !== "string")) throw new Error("Provide 1–200 unique task/candidate IDs for Canvas export.");
    await this.indexReady(); await this.scan(); this.assertWrite();
    if (this.diagnostics.length) throw new Error("Resolve workspace diagnostics before Canvas export.");
    const records = ids.map(id => this.get(id) || this.plugin.journal.get("task", id));
    const check = () => {
      this.assertWrite(); if (this.actor !== actor) throw new Error("Identity changed before Canvas export.");
      for (const r of records) {
        if (!r || Object.keys(r.conflicts || {}).length) throw new Error("An exported task disappeared or needs conflict resolution.");
        if (r.source) this.assertSourceEditor(r);
      }
    };
    check(); const data = canvasData(records, { title, actor });
    await this.ensureStore();
    const p = `${place("canvases")}/${newId()}.canvas`;
    this.plugin.validateNotePath(`${place("canvases")}/probe.md`);
    assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), p); check();
    const file = await this.app.vault.create(p, `${JSON.stringify(data, null, 2)}\n`);
    try { await this.audit({ action: "canvas-created", actor, path: p, taskIds: ids }); }
    catch (e) {
      this.plugin.logger?.warn?.("workspace.canvas-history-failed", { path: p, error: e?.message || "Error" });
      throw Object.assign(new Error("Canvas {path} was created, but its history record could not be written. Check that file before you export again."), { values: { path: p } });
    }
    return { path: file.path, count: records.length, snapshot: true };
  }
  dispose() {
    this.disposed = true;
    for (const tm of [this.timer, this.packTimer, this.repairTimer, this.boardTimer, this.baselineTimer, this.persistRetryTimer, this.sourceCacheTimer]) clearTimeout(tm);
    this.baselineTimer = this.persistRetryTimer = this.sourceCacheTimer = null;
    void this.writeSourceCache();
    void this.flushHistory({ final: true }).catch(() => {}).finally(() => this.flushBaseline());
    void this.historyStore.dispose?.().catch?.(() => {});
    this._taskStore?.dispose?.();
  }
}

module.exports = { WorkspaceService, patchProperties };
