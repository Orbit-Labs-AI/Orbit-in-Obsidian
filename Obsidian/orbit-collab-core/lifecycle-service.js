"use strict";

const { archivedPath, hiddenPath } = require("./markdown");
const { place, recordAt, monthFolder, inStore, within: storeWithin } = require("./store-layout");
const { isPersonalTaskPath } = require("./personal-tasks");
const { resolveTop, rootNames } = require("./vault-paths");
const { newId } = require("../orbit-core/runtime/ids");
const { t } = require("../orbit-core/runtime/i18n");
const { pathKey, plan, scan, pointersOf } = require("./reference-graph");
const { createRegistry, builtInProviders, graphOf } = require("./reference-providers");
const ops = require("./lifecycle-ops");
const { LifecycleMonitor } = require("./lifecycle-monitor");

const READ_BATCH = 32;
const SYNC_PAUSE_TIMEOUT_MS = 30000;
const RECONCILE_DELAY_MS = 2000;
const CANVAS_READ_MAX = 500;
const CANVAS_MAX_BYTES = 2097152;
const TOPIC_MAX_CHARS = 40;
const LINK_CACHE_MAX = 5000;
const STALE_PLANNED_MS = 7 * 86400000;
const BACKGROUND_SCAN_MS = 86400000;
const TMP_STALE_MS = 86400000;
const ACTIONS = Object.freeze(["archive", "delete"]);
const UNDO_STEPS = Object.freeze(["flag", "field", "purge"]);
const TRASH_SETTLE_MS = 5000;
const FORK_READ_MAX = 200;
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ILLEGAL_NAME = /[\\/:*?"<>|#^[\]\x00-\x1f\x7f]+/g;

const text = value => typeof value === "string" ? value : "";
const nameOf = path => text(path).split("/").at(-1) || "";
const titleOf = path => nameOf(path).replace(/\.md$/i, "");
const parentOf = path => { const at = text(path).lastIndexOf("/"); return at < 0 ? "" : path.slice(0, at); };
const isFolder = file => Array.isArray(file?.children);
const messageOf = error => String(error?.message || error || "Error");

function localDay(at = Date.now()) {
  const date = new Date(at);
  return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
}

function topicOf(paths) {
  const first = text(paths[0]);
  const name = titleOf(first).replace(ILLEGAL_NAME, " ").replace(/\s+/g, " ").trim().slice(0, TOPIC_MAX_CHARS).trim();
  return name || "archive";
}

async function withTimeout(promise, ms, what) {
  let timer = null;
  try {
    return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(what + " timed out.")), ms); })]);
  } finally { clearTimeout(timer); }
}

class LifecycleService {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.registry = createRegistry(builtInProviders());
    this.records = new Map();
    this.files = new Map();
    this.problems = new Map();
    this.revision = 0;
    this.vaultTick = 0;
    this.factsCache = null;
    this.linkCache = new Map();
    this.tombIndex = null;
    this.disposed = false;
    this.started = false;
    this.applying = null;
    this.refs = [];
    this.timer = null;
    this.summaryValue = null;
    this.monitorValue = null;
  }

  monitor() {
    if (!this.monitorValue && !this.disposed) this.monitorValue = new LifecycleMonitor(this);
    return this.monitorValue;
  }

  logger() { return this.plugin.logger || null; }
  actor() { return this.plugin.getActor?.() || null; }
  device() { try { return this.plugin.deviceId?.() || ""; } catch { return ""; } }
  bump() { this.revision++; this.factsCache = null; this.linkCache.clear(); this.tombIndex = null; }

  async start() {
    if (this.started || this.disposed) return;
    this.started = true;
    const vault = this.app?.vault;
    if (typeof vault?.on === "function") {
      const touched = (name, file, old) => {
        if (this.disposed) return;
        const paths = [file?.path, old].filter(path => typeof path === "string");
        if (paths.some(path => storeWithin(path, place("lifecycle")))) { this.schedule(); return; }
        if (paths.some(path => inStore(path) || hiddenPath(path))) return;
        this.vaultTick++; this.factsCache = null; this.linkCache.clear(); this.tombIndex = null;
        this.monitorValue?.touched(paths);
        if (name !== "modify") this.schedule();
        if (name === "rename" || name === "create" || name === "delete") this.announce();
      };
      this.refs = ["create", "delete", "rename", "modify"].map(name => vault.on(name, (file, old) => touched(name, file, name === "rename" ? old : null)));
    }
    if (typeof this.app?.workspace?.on === "function") this.lifecycleRef = this.app.workspace.on("orbit-identity:lifecycle", () => { this.linkCache.clear(); this.tombIndex = null; this.announce(); });
    await this.load();
    await this.reconcile();
    this.monitor()?.start();
  }

  schedule(delay = RECONCILE_DELAY_MS) {
    if (this.disposed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.load().then(() => this.reconcile()).catch(error => this.logger()?.warn?.("lifecycle.reconcile-failed", { error: error?.name || "Error" })); }, delay);
  }

  announce() {
    if (this.disposed) return;
    if (this.announceTimer) return;
    this.announceTimer = setTimeout(() => { this.announceTimer = null; if (!this.disposed) this.app.workspace?.trigger?.("orbit-references:changed", { revision: this.revision }); }, 200);
  }

  async folderFiles(folder) {
    const children = this.app?.vault?.getAbstractFileByPath?.(folder)?.children;
    if (Array.isArray(children)) return children.filter(child => !isFolder(child)).map(child => ({ path: child.path, size: child.stat?.size, mtime: child.stat?.mtime }));
    return (await this.app.vault.adapter.list(folder)).files.map(path => ({ path }));
  }

  async load() {
    const adapter = this.app?.vault?.adapter, root = place("lifecycle");
    if (this.disposed || typeof adapter?.list !== "function") return;
    let folders = [];
    try {
      if (!await adapter.exists(root)) {
        if (this.records.size || this.problems.size) { this.records.clear(); this.files.clear(); this.problems.clear(); this.bump(); this.notice(); }
        return;
      }
      folders = (await adapter.list(root)).folders.filter(folder => monthFolder(nameOf(folder)));
    } catch { return; }
    const seen = new Set(), fresh = [], temporary = [];
    for (const folder of folders) {
      let files = [];
      try { files = await this.folderFiles(folder); } catch { continue; }
      for (const file of files) {
        const name = nameOf(file.path);
        if (/\.json\.tmp$/.test(name)) { temporary.push(file); continue; }
        if (!/\.json$/.test(name)) continue;
        seen.add(file.path);
        const known = this.files.get(file.path);
        if (known && this.stamps?.get(file.path) === file.size + ":" + file.mtime) continue;
        fresh.push(file);
      }
    }
    this.stamps ||= new Map();
    let changed = false;
    const read = async file => {
      try {
        const body = await adapter.read(file.path);
        const op = ops.parseOperation(body, nameOf(file.path));
        if (recordAt("lifecycle", op.id, op.at) !== file.path) throw new Error("filed under another month");
        const before = this.records.get(op.id);
        if (!before || ops.operationText(before) !== body) changed = true;
        this.records.set(op.id, op); this.files.set(file.path, op.id); this.problems.delete(file.path);
        this.stamps.set(file.path, file.size + ":" + file.mtime);
      } catch (error) {
        if (!this.problems.has(file.path)) changed = true;
        this.problems.set(file.path, messageOf(error));
      }
    };
    for (let at = 0; at < fresh.length && !this.disposed; at += READ_BATCH) await Promise.all(fresh.slice(at, at + READ_BATCH).map(read));
    for (const file of temporary) await this.recoverTemporary(file);
    for (const path of [...this.files.keys()]) if (!seen.has(path)) { this.records.delete(this.files.get(path)); this.files.delete(path); this.stamps.delete(path); changed = true; }
    for (const path of [...this.problems.keys()]) if (!seen.has(path)) { this.problems.delete(path); changed = true; }
    if (changed) { this.bump(); this.notice(); this.announce(); }
    this.notePartial();
  }

  async recoverTemporary(file) {
    const adapter = this.app.vault.adapter, target = file.path.slice(0, -".tmp".length);
    try {
      const body = await adapter.read(file.path);
      const op = ops.parseOperation(body, nameOf(target));
      if (op.device !== this.device()) return;
      if (!await adapter.exists(target)) { await adapter.rename(file.path, target); this.records.set(op.id, op); this.files.set(target, op.id); this.bump(); return; }
      const current = this.records.get(op.id);
      if (current && ops.STATES.indexOf(op.state) > ops.STATES.indexOf(current.state)) { await adapter.remove(target); await adapter.rename(file.path, target); this.records.set(op.id, op); this.bump(); return; }
      if (Date.now() - (file.mtime || 0) > TMP_STALE_MS) await adapter.remove(file.path);
    } catch {}
  }

  notice() {
    const problems = [...this.problems].map(([path, reason]) => ({ path, reason }));
    try {
      this.plugin.setIssue?.("lifecycle-operations", problems.length ? new Error(t("{count} lifecycle operation record(s) could not be read and are ignored: {files}", { count: problems.length, files: problems.slice(0, 3).map(item => item.path).join(", ") })) : null);
    } catch {}
  }

  async writeOp(op) {
    const adapter = this.app.vault.adapter, path = recordAt("lifecycle", op.id, op.at), body = ops.operationText(op);
    await this.plugin.workspaceService.ensureFolder(parentOf(path));
    if (!await adapter.exists(path)) await adapter.write(path, body);
    else {
      const temporary = path + ".tmp";
      await adapter.write(temporary, body);
      await adapter.remove(path);
      await adapter.rename(temporary, path);
    }
    this.records.set(op.id, op); this.files.set(path, op.id);
    this.stamps ||= new Map(); this.stamps.delete(path);
    this.bump(); this.announce();
    return op;
  }

  exists(path) {
    if (typeof path !== "string" || !path) return false;
    const vault = this.app?.vault;
    try { return Boolean(vault?.getAbstractFileByPath?.(path) || vault?.getAbstractFileByPath?.(path.normalize("NFC"))); } catch { return false; }
  }
  fileAt(path) {
    const vault = this.app?.vault;
    try { return vault?.getAbstractFileByPath?.(path) || vault?.getAbstractFileByPath?.(path.normalize("NFC")) || null; } catch { return null; }
  }
  docLive(path) { return this.exists(path) && !archivedPath(path, this.app); }
  documentIdAt(path) {
    try {
      const file = this.fileAt(path), id = file ? this.app.metadataCache?.getFileCache?.(file)?.frontmatter?.orbit_document_id : "";
      return typeof id === "string" && UUID_TEXT.test(id) ? id.toLowerCase() : "";
    } catch { return ""; }
  }
  archivedCopy(doc) {
    if (!doc.to) return "";
    if (this.exists(doc.to)) return this.fileAt(doc.to)?.path || doc.to;
    const moved = this.follow(doc.to);
    return moved && moved !== doc.to && moved.normalize("NFC") !== doc.path.normalize("NFC") && this.exists(moved) && archivedPath(moved, this.app) ? moved : "";
  }
  docBack(doc, op) {
    if (!this.docLive(doc.path)) return false;
    if (doc.documentId && this.documentIdAt(doc.path) !== doc.documentId) return false;
    return !(op.action === "archive" && this.archivedCopy(doc));
  }
  restoreTarget(path) {
    const folder = parentOf(path);
    if (!folder || this.exists(folder)) return path;
    const moved = this.follow(folder);
    return moved && moved !== folder && this.exists(moved) && !archivedPath(moved, this.app) ? moved + "/" + nameOf(path) : path;
  }
  itemsOf(op, paths, graph) {
    const wanted = new Set(paths.filter(Boolean).map(path => pathKey(path)));
    const inside = ref => { const key = pathKey(graph.docs.get(ref)?.path || ref); if (wanted.has(key)) return true; for (const folder of wanted) if (key.startsWith(folder + "/")) return true; return false; };
    const keys = new Set(), going = op.items.filter(item => item.choice === "archive" || item.choice === "delete");
    for (const item of going) {
      const node = graph.nodes.get(ops.itemKey(item));
      if (node && pointersOf(node).some(inside)) keys.add(ops.itemKey(item));
    }
    for (let changed = true; changed;) {
      changed = false;
      for (const item of going) {
        const key = ops.itemKey(item);
        if (keys.has(key) || ![...(graph.downstream.get(key) || [])].some(next => keys.has(next))) continue;
        keys.add(key); changed = true;
      }
    }
    return keys;
  }
  async reviveElsewhere(paths, except, graph) {
    const facts = this.facts();
    for (const other of this.operations()) {
      if (other.action === "restore" || except.has(other.id) || facts.reverted.has(other.id) || !(other.state === "applied" || other.state === "partial")) continue;
      const revived = facts.revived?.get(other.id) || new Set();
      const keys = new Set([...this.itemsOf(other, paths, graph)].filter(key => !revived.has(key)));
      if (keys.size) await this.undo(other, { documents: paths.map(path => ({ path })), keys, linked: new Set() });
    }
  }
  linkedFrom(paths) {
    const out = new Set(), resolved = this.app.metadataCache?.resolvedLinks || {};
    for (const path of paths) for (const target of Object.keys(resolved[path] || {})) out.add(target);
    return out;
  }
  partialOperations() {
    const actor = this.actor(), admin = Boolean(actor && this.plugin.isAdmin?.(actor));
    return this.operations().filter(op => op.state === "partial" && op.action !== "restore" && (op.actor === actor || admin));
  }
  notePartial() {
    const count = this.partialOperations().length;
    try { this.plugin.setIssue?.("lifecycle-partial", count ? new Error(t("{count} archive or delete operation(s) ended with problems. Open Rebuild caches and clean up to see them and try again.", { count })) : null); } catch {}
    return count;
  }
  async retry(id) {
    const op = this.operations().find(entry => entry.id === id);
    if (!op || op.state !== "partial" || op.action === "restore") throw new Error(t("Only an archive or deletion that ended with problems can be tried again."));
    if (!this.partialOperations().some(entry => entry.id === id)) throw new Error(t("Only the member who ran it or a maintainer can try it again."));
    this.plugin.workspaceService.assertWrite();
    if (this.applying) throw new Error(t("Orbit is already archiving or deleting documents. Please wait."));
    this.applying = this.run(op);
    try { return await this.applying; } finally { this.applying = null; this.notePartial(); }
  }
  heldRecord(kind, id) { try { return this.plugin.journal?.heldRecord?.(kind, id) || null; } catch { return null; } }
  heldCount() { try { return this.plugin.journal?.held?.()?.records?.length || 0; } catch { return 0; } }
  heldKey(key) { const at = typeof key === "string" ? key.indexOf(":") : -1; return at > 0 && Boolean(this.heldRecord(key.slice(0, at), key.slice(at + 1))); }
  coldTopics() {
    try { const listed = this.plugin.journal?.coldTopics?.({}); return Array.isArray(listed?.topics) ? listed.topics : []; } catch { return []; }
  }
  follow(path) {
    try { const next = this.plugin.moves?.resolve?.(path); return typeof next === "string" && next ? next : path; } catch { return path; }
  }
  can(action, path, options = {}) {
    try {
      const verdict = this.plugin.access?.can?.(action, path, { actor: this.actor(), ...options });
      return verdict ? verdict.ok !== false : true;
    } catch { return false; }
  }

  facts() {
    const key = this.revision + ":" + this.vaultTick;
    if (this.factsCache?.key === key) return this.factsCache.value;
    const value = ops.resolveFacts([...this.records.values()], { docLive: path => this.docLive(path), docBack: (doc, op) => this.docBack(doc, op), device: this.device() });
    this.factsCache = { key, value };
    return value;
  }

  operations() { return [...this.records.values()].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)); }

  async canvasLinks() {
    const out = [], vault = this.app.vault;
    const canvases = (vault.getFiles?.() || []).filter(file => file.extension === "canvas" && !hiddenPath(file.path) && !inStore(file.path)).slice(0, CANVAS_READ_MAX);
    for (const file of canvases) {
      try {
        if (file.stat?.size > CANVAS_MAX_BYTES) continue;
        const data = JSON.parse(await vault.cachedRead(file));
        for (const node of Array.isArray(data?.nodes) ? data.nodes : []) {
          if (node?.type !== "file" || typeof node.file !== "string" || !node.file) continue;
          out.push({ from: file.path, to: node.file, attachment: !/\.(md|canvas)$/i.test(node.file) });
        }
      } catch {}
    }
    return out;
  }

  async anchorTopics() {
    const adapter = this.app.vault.adapter, root = place("anchors"), out = [];
    try {
      if (!await adapter.exists(root)) return out;
      for (const path of (await adapter.list(root)).files) {
        const match = /^(.+?)--[^/]+--[^/]+\.json$/.exec(nameOf(path));
        if (match) out.push({ topic: match[1], file: nameOf(path), path });
      }
    } catch {}
    return out;
  }

  placements() {
    const homes = new Map();
    try {
      const listed = this.app.plugins?.plugins?.["orbit-decisions"]?.api?.placements?.() || {};
      for (const [path, ids] of Object.entries(listed)) for (const id of Array.isArray(ids) ? ids : []) {
        const entry = homes.get(id);
        if (entry) entry.push(path); else homes.set(id, [path]);
      }
    } catch {}
    return homes;
  }

  async context() {
    const plugin = this.plugin, app = this.app, actor = this.actor(), facts = this.facts();
    const files = [];
    for (const file of app.vault.getFiles?.() || []) {
      if (hiddenPath(file.path)) continue;
      const extension = text(file.extension).toLowerCase(), store = inStore(file.path);
      if (store && extension !== "md") continue;
      files.push({ path: file.path, attachment: extension !== "md" && extension !== "canvas", managed: store });
    }
    const links = [];
    for (const [from, targets] of Object.entries(app.metadataCache?.resolvedLinks || {})) {
      if (hiddenPath(from) || inStore(from)) continue;
      for (const to of Object.keys(targets || {})) {
        if (to === from || hiddenPath(to)) continue;
        links.push({ from, to, attachment: !/\.(md|canvas)$/i.test(to) });
      }
    }
    links.push(...await this.canvasLinks());
    const journal = {};
    for (const kind of ["task", "decision", "comment", "ballot", "reaction"]) { try { journal[kind] = plugin.journal?.list?.(kind) || []; } catch { journal[kind] = []; } }
    let native = [], reviews = [], boards = [];
    try { native = plugin.workspaceService?.list?.() || []; } catch { native = []; }
    try { reviews = plugin.reviewService?.list?.() || []; } catch { reviews = []; }
    try { boards = (await plugin.workspaceService?.boardLayout?.())?.nodes || []; } catch { boards = []; }
    const homes = this.placements();
    return {
      actor, admin: Boolean(actor && plugin.isAdmin?.(actor)), files, links, native, journal, reviews, boards, anchors: await this.anchorTopics(), cold: this.coldTopics(),
      exists: path => this.exists(path), archived: path => archivedPath(path, app),
      resolve: path => this.follow(path), status: path => plugin.lifecycle?.status?.(path) || null,
      tombstone: path => facts.tombstones.get(pathKey(path)) || null,
      canEdit: path => this.can("edit", path), personalTaskPath: isPersonalTaskPath, taskNotePath: path => storeWithin(path, place("tasks")),
      decisionHomes: id => homes.get(id) || [],
      onProviderError: (kind, error) => this.logger()?.warn?.("lifecycle.provider-failed", { kind, error: error?.name || "Error" }),
    };
  }

  async graph() {
    const context = await this.context();
    return { context, graph: graphOf(context, this.registry) };
  }

  targets(paths) {
    const files = [], roots = [], missing = [];
    for (const raw of Array.isArray(paths) ? paths : []) {
      const path = text(raw).replace(/^\/+|\/+$/g, "");
      const file = this.fileAt(path);
      if (!file) { missing.push(path); continue; }
      roots.push(file);
      if (!isFolder(file)) { files.push(file.path); continue; }
      const stack = [file];
      while (stack.length) {
        const folder = stack.pop();
        for (const child of folder.children || []) {
          if (isFolder(child)) stack.push(child);
          else if (!hiddenPath(child.path)) files.push(child.path);
        }
      }
    }
    return { files: [...new Set(files)], roots, missing };
  }

  describe(result, graph) {
    const title = key => {
      const node = graph.nodes.get(key);
      return node ? node.title || node.id : key;
    };
    const following = item => Boolean(item.of) || graph.nodes.get(item.key)?.detail?.packed === true;
    const dependents = new Map();
    for (const item of result.items) if (item.of) {
      const entry = dependents.get(item.of) || {};
      entry[item.kind] = (entry[item.kind] || 0) + 1;
      dependents.set(item.of, entry);
    }
    const row = item => {
      const node = graph.nodes.get(item.key);
      const source = node?.home?.path || "";
      return {
        ...item, title: node?.title || "", owner: node?.owner || "", people: [...(node?.people || [])], status: node?.status || "",
        source, written: node?.written || "person", may: { ...(node?.may || {}) },
        via: (item.via || []).map(key => ({ key, title: title(key) })), dependents: dependents.get(item.key) || {},
        others: Math.max(0, (item.after || 0)),
      };
    };
    return {
      action: result.action, affected: result.affected, documents: result.documents, counts: result.counts,
      items: result.items.filter(item => !following(item)).map(row),
      followers: result.items.filter(following).map(item => ({ key: item.key, kind: item.kind, id: item.id, of: item.of, category: item.category })),
      shared: result.shared.map(item => ({ ...item, title: graph.nodes.get(item.key)?.title || "", owner: graph.nodes.get(item.key)?.owner || "", status: graph.nodes.get(item.key)?.status || "", people: [...(graph.nodes.get(item.key)?.people || [])] })),
      attachments: result.attachments, links: result.links,
    };
  }

  checkAction(action) {
    if (!ACTIONS.includes(action)) throw new Error(t("Choose archive or delete."));
  }

  async impact({ action = "archive", paths = [], choices = {} } = {}) {
    this.checkAction(action);
    if (!Array.isArray(paths) || !paths.length || paths.some(path => typeof path !== "string")) throw new Error(t("Name the documents or folders as a list of vault paths."));
    const targets = this.targets(paths);
    if (targets.missing.length) throw new Error(t("No file or folder at {paths}.", { paths: targets.missing.slice(0, 3).join(", ") }));
    const { graph } = await this.graph(), facts = this.facts();
    const result = plan(graph, { action, paths: targets.files, choices: this.choiceMap(choices), facts: { kept: facts.kept, archived: facts.archived } });
    const described = this.describe(result, graph);
    await this.quoteMentions(described.items, graph);
    return { ...described, roots: targets.roots.map(file => file.path) };
  }

  async quoteMentions(items, graph) {
    const byPath = new Map();
    for (const item of items) {
      const node = graph.nodes.get(item.key), line = node?.detail?.line;
      if (item.kind !== "mention" || !node?.home?.path || !Number.isInteger(line) || line < 0) continue;
      if (!byPath.has(node.home.path)) byPath.set(node.home.path, []);
      byPath.get(node.home.path).push({ item, line });
    }
    for (const [path, list] of byPath) {
      let lines = [];
      try { const file = this.fileAt(path); lines = file ? (await this.app.vault.cachedRead(file)).split(/\r?\n/) : []; } catch { lines = []; }
      for (const { item, line } of list) {
        const raw = String(lines[line] || "").replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?/, "").replace(/\s+\^[\w-]+\s*$/, "")
          .replace(/!?\[\[([^\]|]*)\|?([^\]]*)\]\]/g, (_, target, label) => label || target).replace(/[`*_~]+/g, "").replace(/\s+/g, " ").trim();
        if (raw) item.title = raw.length > 80 ? raw.slice(0, 79) + "…" : raw;
      }
    }
  }

  choiceMap(choices) {
    if (choices instanceof Map) return choices;
    if (!choices || typeof choices !== "object" || Array.isArray(choices)) throw new Error(t("Choices are an object of item keys and keep, archive or delete."));
    const map = new Map();
    for (const [key, value] of Object.entries(choices)) {
      if (!["keep", "archive", "delete"].includes(value)) throw new Error(t("Choices are an object of item keys and keep, archive or delete."));
      map.set(key, value);
    }
    return map;
  }

  besideArchived(rootPath, explicit) {
    const mirrored = explicit.endsWith("/" + rootPath), base = mirrored ? explicit.slice(0, explicit.length - rootPath.length - 1) : parentOf(explicit);
    return path => (base ? base + "/" : "") + (mirrored ? path : nameOf(path));
  }

  freePath(path, taken = new Set()) {
    const dot = path.lastIndexOf("."), slash = path.lastIndexOf("/"), stem = dot > slash ? path.slice(0, dot) : path, ext = dot > slash ? path.slice(dot) : "";
    let candidate = path;
    for (let n = 2; (this.exists(candidate) || taken.has(candidate)) && n < 100; n++) candidate = stem + " " + n + ext;
    taken.add(candidate);
    return candidate;
  }

  archiveDestination(roots, explicit = "") {
    if (explicit) return () => explicit;
    const top = resolveTop(rootNames(this.app), "archive");
    let batch = top + "/" + localDay() + "-" + topicOf(roots.map(file => file.path));
    for (let n = 2; this.exists(batch) && n < 100; n++) batch = top + "/" + localDay() + "-" + topicOf(roots.map(file => file.path)) + "-" + n;
    return path => batch + "/" + path;
  }

  stepOf(item, choice) {
    if (choice === "left") return "none";
    if (choice === "keep") return item.reason === "home" ? (item.kind === "mention" ? "promote" : "fact") : "fact";
    if (choice === "delete") return item.kind === "decision" || item.kind === "comment" ? "purge" : "fact";
    if (item.kind === "decision") return "flag";
    if (item.kind === "task") return item.detailStep === "field" ? "field" : "fact";
    if (item.reason === "home") return "none";
    return "fact";
  }

  async prepare({ action, paths, choices = {}, to = "", agent = null }) {
    const actor = this.actor();
    if (!actor) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    this.plugin.workspaceService.assertWrite();
    const impact = await this.impact({ action, paths, choices });
    const targets = this.targets(paths);
    const destination = action === "archive" ? this.archiveDestination(targets.roots, targets.roots.length === 1 ? to : "") : null;
    for (const root of targets.roots) {
      const verdict = action === "delete" ? this.can("delete", root.path) : this.can("move", root.path, { to: destination(root.path) });
      if (!verdict) throw new Error(t("You may not {action} {path}; ask its owner.", { action: action === "delete" ? t("delete") : t("archive"), path: root.path }));
    }
    const { graph } = await this.graph();
    const items = impact.items.map(item => {
      const node = graph.nodes.get(item.key);
      const choice = item.locked ? "left" : item.fixed && item.reason === "home" && !node?.may?.rescue ? "archive" : item.choice;
      return { kind: item.kind, id: item.id, choice, step: this.stepOf({ ...item, detailStep: node?.detail?.step }, choice), done: false, ref: "" };
    });
    const documents = targets.roots.map(root => ({ path: root.path, to: destination ? destination(root.path) : "", documentId: this.documentIdAt(root.path) }));
    const explicit = action === "archive" && targets.roots.length === 1 && typeof to === "string" && to ? to : "";
    const attachmentBase = explicit ? this.besideArchived(targets.roots[0].path, explicit) : destination || this.archiveDestination(targets.roots, "");
    const taken = new Set();
    const attachments = impact.attachments.collected.map(entry => ({ path: entry.path, to: entry.choice === "archive" && attachmentBase ? this.freePath(attachmentBase(entry.path), taken) : "", choice: entry.choice, done: false }));
    const named = new Set(items.map(item => item.kind + ":" + item.id));
    const supersedes = this.operations().filter(op => ops.STATES.includes(op.state) && op.state !== "rolled-back" && op.items.some(item => named.has(item.kind + ":" + item.id))).map(op => op.id);
    const op = ops.createOperation({ id: newId(), action, actor, device: this.device(), at: new Date().toISOString(), documents, items, attachments, supersedes, agent });
    return { op, impact };
  }

  async apply({ action, paths, choices = {}, to = "", dryRun = false, agent = null } = {}) {
    if (typeof dryRun !== "boolean") throw new Error(t("dryRun is true or false."));
    const prepared = await this.prepare({ action, paths, choices, to, agent });
    if (dryRun) return { dryRun: true, operation: prepared.op, impact: prepared.impact };
    if (this.applying) throw new Error(t("Orbit is already archiving or deleting documents. Please wait."));
    const span = this.logger()?.span?.("lifecycle.apply", { action, documents: prepared.op.documents.length, items: prepared.op.items.length, attachments: prepared.op.attachments.length });
    this.applying = (async () => {
      await this.writeOp(prepared.op);
      return this.run(prepared.op);
    })();
    try {
      const done = await this.applying;
      span?.end?.({ state: done.state, errors: done.errors.length });
      return { dryRun: false, operation: done, impact: prepared.impact };
    } finally { this.applying = null; }
  }

  async pauseSync() {
    const sync = this.app.plugins?.plugins?.["orbit-sync"]?.api;
    if (typeof sync?.pause !== "function" || typeof sync?.resume !== "function" || sync.status?.()?.paused) return null;
    try {
      await withTimeout(sync.pause(0), SYNC_PAUSE_TIMEOUT_MS, "Orbit Sync pause");
      const deadline = Date.now() + SYNC_PAUSE_TIMEOUT_MS;
      while (!sync.status?.()?.paused && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 250));
      return async () => { try { await withTimeout(sync.resume(), SYNC_PAUSE_TIMEOUT_MS, "Orbit Sync resume"); } catch (error) { this.plugin.setIssue?.("store", new Error(t("Resume Orbit Sync by hand: {error}", { error: messageOf(error) }))); } };
    } catch (error) {
      this.logger()?.warn?.("lifecycle.sync-pause-failed", { error: error?.name || "Error" });
      return null;
    }
  }

  original(name) {
    const fm = this.app.fileManager, inner = this.plugin.lifecycleIntercept?.originals?.[name];
    return inner ? inner.bind(fm) : typeof fm?.[name] === "function" ? fm[name].bind(fm) : null;
  }

  async folderFor(path) {
    const adapter = this.app.vault.adapter;
    let prefix = "";
    for (const part of parentOf(path).split("/").filter(Boolean)) {
      prefix = prefix ? prefix + "/" + part : part;
      if (await adapter.exists(prefix)) continue;
      try { await this.app.vault.createFolder(prefix); } catch (error) { if (!await adapter.exists(prefix)) throw error; }
    }
  }

  async move(path, to) {
    const file = this.fileAt(path);
    if (!file) return this.exists(to) ? "done" : "missing";
    if (this.exists(to)) throw new Error(t("{path} exists already.", { path: to }));
    await this.folderFor(to);
    const rename = this.original("renameFile");
    if (rename) await rename(file, to); else await this.app.vault.rename(file, to);
    return "done";
  }

  async trash(path) {
    const file = this.fileAt(path);
    if (!file) return "done";
    const trash = this.original("trashFile");
    if (trash) await trash(file); else await this.app.vault.trash(file, true);
    for (let waited = 0; this.exists(path) && waited < TRASH_SETTLE_MS; waited += 100) await new Promise(resolve => setTimeout(resolve, 100));
    return "done";
  }

  async runItem(item) {
    const api = this.plugin.api;
    if (item.step === "flag") {
      const record = api.get("decision", item.id);
      if (!record || record.archived) return { ...item, done: true };
      await api.archive("decision", item.id, { expectedHeads: record.heads });
      return { ...item, done: true, ref: text(api.get("decision", item.id)?.archived?.flag) };
    }
    if (item.step === "field") {
      const record = api.get("task", item.id);
      if (!record || record.values?.archived === true) return { ...item, done: true };
      await api.mutate("task", item.id, { archived: true }, { expectedHeads: record.heads });
      return { ...item, done: true };
    }
    if (item.step === "purge") {
      const hidden = api.hidden(item.kind, item.id);
      if (hidden) return { ...item, done: true, ref: text(hidden.receipt) };
      const record = api.get(item.kind, item.id);
      if (!record) return { ...item, done: true };
      await api.purge(item.kind, item.id, { expectedHeads: record.heads });
      return { ...item, done: true, ref: text(api.hidden(item.kind, item.id)?.receipt) };
    }
    if (item.step === "promote") {
      await this.plugin.workspaceService.promote(item.id, {});
      return { ...item, done: true };
    }
    return { ...item, done: true };
  }

  async runItems(items, errors, wanted) {
    const out = [];
    for (const item of items) {
      if (item.done || !wanted(item)) { out.push(item); continue; }
      try { out.push(await this.runItem(item)); }
      catch (error) { out.push(item); errors.push({ target: item.kind + ":" + item.id, error: messageOf(error) }); }
    }
    return out;
  }

  documentDone(op, doc) {
    if (op.action === "archive" && !doc.to) return !this.docLive(doc.path);
    return op.action === "archive" ? !this.exists(doc.path) && this.exists(doc.to) : !this.exists(doc.path);
  }

  async run(op) {
    const errors = [...op.errors];
    const resume = await this.pauseSync();
    let current = op;
    try {
      let items = await this.runItems(current.items, errors, item => item.step === "promote");
      let moved = true;
      for (const doc of current.documents) {
        if (this.documentDone(current, doc)) continue;
        try {
          if (current.action === "archive" && !doc.to) throw new Error(t("{path} is live again.", { path: doc.path }));
          if (current.action === "archive") await this.move(doc.path, doc.to);
          else await this.trash(doc.path);
        } catch (error) { moved = false; errors.push({ target: doc.path, error: messageOf(error) }); }
      }
      const attachments = [];
      if (moved) {
        items = await this.runItems(items, errors, item => item.step !== "promote");
        for (const entry of current.attachments) {
          if (entry.done || entry.choice === "keep") { attachments.push({ ...entry, done: true }); continue; }
          try {
            if (entry.choice === "archive") await this.move(entry.path, entry.to);
            else await this.trash(entry.path);
            attachments.push({ ...entry, done: true });
          } catch (error) { attachments.push(entry); errors.push({ target: entry.path, error: messageOf(error) }); }
        }
      } else attachments.push(...current.attachments);
      const pending = !moved || items.some(item => !item.done) || attachments.some(entry => !entry.done) || current.documents.some(doc => !this.documentDone(current, doc));
      current = ops.validOperation({ ...current, items, attachments });
      current = ops.withState(current, pending || errors.length > op.errors.length ? "partial" : "applied", errors);
      await this.monitor()?.finalize(current);
      await this.writeOp(current);
      if (errors.length > op.errors.length) this.logger()?.warn?.("lifecycle.apply-partial", { operation: current.id, failed: errors.length - op.errors.length, paths: errors.slice(op.errors.length, op.errors.length + 5).map(entry => entry.target) });
      return current;
    } finally {
      await resume?.();
    }
  }

  async reconcile() {
    if (this.disposed || this.applying) return;
    const actor = this.actor(), device = this.device();
    if (!actor) return;
    for (const op of ops.pendingOn(this.operations(), device)) {
      if (this.disposed) return;
      try {
        this.applying = this.run(op);
        const done = await this.applying;
        await this.monitor()?.record({ action: "operation.resume", target: op.id, cause: "start",
          summary: t("An {action} that stopped before it finished ran to its end: {state}.", { action: op.action, state: done?.state || "" }),
          undo: op.action === "archive" ? t("document.restore with operationId {id}.", { id: op.id }) : t("Bring the pages back from the trash or from Git, then document.restore with operationId {id}.", { id: op.id }),
          changes: [{ operation: op.id, state: done?.state || "", documents: op.documents.length }] });
      } catch (error) { this.logger()?.warn?.("lifecycle.resume-failed", { operation: op.id, error: error?.name || "Error" }); } finally { this.applying = null; }
    }
    const facts = this.facts();
    const admin = Boolean(this.plugin.isAdmin?.(actor)), seen = this.revertSeen(actor), now = Date.now();
    let seenChanged = false, graph = null;
    for (const op of this.operations()) {
      if (op.action === "restore") continue;
      const recorded = facts.recorded?.get(op.id) || new Set();
      const full = facts.reverted.has(op.id);
      const pending = full || facts.returned?.has(op.id) ? op.documents.filter(doc => !recorded.has(doc.path.normalize("NFC")) && this.docBack(doc, op)) : [];
      if (!pending.length) { if (seen[op.id]) { delete seen[op.id]; seenChanged = true; } continue; }
      const verdict = ops.undoDue(op, { actor, admin, now, firstSeen: seen[op.id] || 0 });
      if (verdict.firstSeen && seen[op.id] !== verdict.firstSeen && op.actor !== actor) { seen[op.id] = verdict.firstSeen; seenChanged = true; }
      if (!verdict.due) continue;
      try {
        graph ||= (await this.graph()).graph;
        const paths = pending.map(doc => doc.path);
        const undone = full ? await this.undo(op, { documents: pending }) : await this.undo(op, { documents: pending, keys: this.itemsOf(op, paths, graph), linked: this.linkedFrom(paths) });
        await this.monitor()?.record({ action: "operation.revert", target: op.id, cause: "documents-back",
          summary: t("{count} page(s) of an earlier {action} are live again, so what went with them came back.", { count: pending.length, action: op.action }),
          undo: t("document.archive the pages again: {paths}.", { paths: paths.slice(0, 3).join(", ") }),
          changes: [{ operation: op.id, restore: undone?.id || "", documents: paths.slice(0, 50) }] });
        await this.reviveElsewhere(paths, new Set([op.id]), graph);
      } catch (error) { this.logger()?.warn?.("lifecycle.restore-failed", { operation: op.id, error: error?.name || "Error" }); }
    }
    if (seenChanged) this.saveRevertSeen(actor, seen);
  }

  revertSeen(actor) {
    try { const value = this.app.loadLocalStorage?.("orbit-lifecycle-reverted:" + actor); return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {}; } catch { return {}; }
  }

  saveRevertSeen(actor, seen) {
    try { this.app.saveLocalStorage?.("orbit-lifecycle-reverted:" + actor, seen); } catch {}
  }

  async undoItem(item, op) {
    const api = this.plugin.api;
    if (item.step === "flag") {
      const record = api.get("decision", item.id);
      if (record?.archived && (record.archived.flag === item.ref || (!item.ref && record.archived.actor === op.actor))) await api.unarchive("decision", item.id);
    } else if (item.step === "field") {
      const record = api.get("task", item.id);
      if (record?.values?.archived === true) await api.mutate("task", item.id, { archived: false }, { expectedHeads: record.heads });
    } else if (item.step === "purge" && item.ref) {
      if (api.hidden(item.kind, item.id)) await api.restore(item.ref);
    }
    return { ...item, choice: "restore", step: item.step, done: true };
  }

  async undo(op, { documents = null, keys = null, linked = null } = {}) {
    const errors = [], items = [];
    const revived = this.facts().revived?.get(op.id) || new Set();
    const blocked = op.items.filter(item => item.done && UNDO_STEPS.includes(item.step) && !revived.has(ops.itemKey(item)) && (!keys || keys.has(ops.itemKey(item))) && this.heldRecord(item.kind, item.id));
    if (blocked.length) throw new Error(t("{count} record(s) to bring back cannot be read on this device; Orbit tries again once they can be read.", { count: blocked.length }));
    for (const item of op.items) {
      const key = ops.itemKey(item);
      if (revived.has(key) || (keys && !keys.has(key))) continue;
      if (item.done && UNDO_STEPS.includes(item.step)) {
        try { items.push(await this.undoItem(item, op)); } catch (error) { items.push({ ...item, choice: "restore", done: false }); errors.push({ target: key, error: messageOf(error) }); }
      } else if (keys && (item.choice === "archive" || item.choice === "delete")) items.push({ ...item, choice: "restore", done: true });
    }
    const attachments = [];
    for (const entry of op.attachments.filter(item => item.done && item.choice === "archive" && item.to && (!linked || linked.has(item.to)))) {
      try { if (this.exists(entry.to) && !this.exists(entry.path)) await this.move(entry.to, entry.path); attachments.push({ ...entry, choice: "archive", done: true }); }
      catch (error) { attachments.push({ ...entry, done: false }); errors.push({ target: entry.path, error: messageOf(error) }); }
    }
    const restore = ops.createOperation({ id: newId(), action: "restore", actor: this.actor(), device: this.device(), at: new Date().toISOString(),
      documents: (documents || op.documents).map(doc => ({ path: doc.path, to: "", documentId: doc.documentId || "" })), items, attachments, restores: [op.id] });
    const written = ops.withState(restore, errors.length ? "partial" : "applied", errors);
    await this.writeOp(written);
    await this.monitor()?.finalize(written, { parse: written.documents.map(doc => doc.path) });
    this.logger()?.info?.("lifecycle.restored", { operation: op.id, items: items.length, attachments: attachments.length, failed: errors.length });
    return written;
  }

  restoreMatcher(path) {
    return doc => doc.path === path || doc.to === path || storeWithin(path, doc.to) || storeWithin(doc.path, path) || Boolean(doc.to && storeWithin(doc.to, path)) || Boolean(doc.to && this.follow(doc.to) === path);
  }

  restorable(path) {
    if (typeof path !== "string" || !path || !archivedPath(path, this.app)) return false;
    const facts = this.facts(), matches = this.restoreMatcher(path);
    return this.operations().some(op => op.action === "archive" && !facts.reverted.has(op.id) && op.state !== "rolled-back" && op.documents.some(matches));
  }

  async restore({ path = "", operation = "", dryRun = false } = {}) {
    const actor = this.actor();
    if (!actor) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    const facts = this.facts(), list = this.operations().filter(op => op.action !== "restore" && !facts.reverted.has(op.id) && op.state !== "rolled-back");
    const matches = this.restoreMatcher(path);
    const wanted = operation ? list.filter(op => op.id === operation) : list.filter(op => op.documents.some(matches));
    if (!wanted.length) throw new Error(t("No archive or deletion of {path} can be restored.", { path: operation || path }));
    const moves = [], scope = new Map();
    for (const op of wanted) {
      const recorded = facts.recorded?.get(op.id) || new Set();
      const docs = op.documents.filter(doc => !recorded.has(doc.path.normalize("NFC")) && (operation || matches(doc)));
      scope.set(op.id, docs);
      for (const doc of docs) {
        const at = doc.to ? (this.exists(doc.to) ? doc.to : this.follow(doc.to)) : "";
        const from = op.action === "archive" && at && at.normalize("NFC") !== doc.path.normalize("NFC") && this.exists(at) ? this.fileAt(at)?.path || at : "";
        if (this.exists(doc.path)) {
          if (from && (!doc.documentId || this.documentIdAt(doc.path) !== doc.documentId)) throw new Error(t("{path} is taken by another document. Rename or move that one first, then restore.", { path: doc.path }));
          continue;
        }
        if (from) moves.push({ from, to: this.restoreTarget(doc.path), op: op.id, path: doc.path });
        else moves.push({ from: "", to: doc.path, op: op.id, missing: true });
      }
    }
    const missing = moves.filter(move => move.missing);
    if (dryRun) return { dryRun: true, operations: wanted.map(op => op.id), moves, missing: missing.map(move => move.to) };
    if (missing.length) throw new Error(t("Restore {paths} from the trash or from Git first; Orbit then brings back what was archived with it.", { paths: missing.slice(0, 3).map(move => move.to).join(", ") }));
    this.plugin.workspaceService.assertWrite();
    for (const move of moves) if (!this.can("move", move.from, { to: move.to })) throw new Error(t("You may not {action} {path}; ask its owner.", { action: t("restore"), path: move.from }));
    const { graph } = await this.graph();
    const plans = wanted.map(op => {
      const recorded = facts.recorded?.get(op.id) || new Set(), docs = scope.get(op.id) || [];
      if (recorded.size + docs.length >= op.documents.length) return { op, docs, keys: null, linked: null };
      const sources = moves.filter(move => move.op === op.id);
      const paths = docs.map(doc => doc.path).concat(sources.flatMap(move => [move.from, move.to]));
      return { op, docs, keys: this.itemsOf(op, paths, graph), linked: this.linkedFrom(sources.map(move => move.from).concat(docs.map(doc => doc.path))) };
    });
    const resume = await this.pauseSync();
    const written = [];
    try {
      for (const move of moves) await this.move(move.from, move.to);
      for (const entry of plans) written.push(await this.undo(entry.op, { documents: entry.docs, keys: entry.keys, linked: entry.linked }));
      const back = new Set(moves.flatMap(move => [move.to, move.path]).concat([...scope.values()].flat().map(doc => doc.path)));
      try { await this.reviveElsewhere([...back], new Set(wanted.map(op => op.id)), (await this.graph()).graph); }
      catch (error) { this.logger()?.warn?.("lifecycle.revive-failed", { error: error?.name || "Error" }); }
    } finally { await resume?.(); }
    return { dryRun: false, operations: written };
  }

  tombstoneIndex() {
    if (this.tombIndex) return this.tombIndex;
    const index = new Map();
    const add = (path, state) => {
      const key = titleOf(path).normalize("NFC").toLowerCase();
      if (!key) return;
      const list = index.get(key);
      const entry = { path, state };
      if (list) list.push(entry); else index.set(key, [entry]);
    };
    for (const [path, tomb] of this.facts().tombstones) add(path, tomb.action === "delete" ? "deleted" : "archived");
    try { for (const path of this.plugin.lifecycle?.deletedPaths?.() || []) if (!this.exists(path)) add(path, "deleted"); } catch {}
    this.tombIndex = index;
    return index;
  }

  linkState(linktext, sourcePath = "") {
    const target = text(linktext).split("#")[0].split("|")[0].trim();
    if (!target) return "live";
    const key = target + "\0" + sourcePath;
    if (this.linkCache.has(key)) return this.linkCache.get(key);
    let state = "live";
    try {
      const file = this.app.metadataCache?.getFirstLinkpathDest?.(target, sourcePath) || null;
      if (file) state = archivedPath(file.path, this.app) && !archivedPath(sourcePath, this.app) ? "archived" : "live";
      else {
        const candidates = this.tombstoneIndex().get(titleOf(target).normalize("NFC").toLowerCase()) || [];
        const wanted = target.includes("/") ? candidates.filter(entry => entry.path.replace(/\.md$/i, "").toLowerCase().endsWith(target.replace(/\.md$/i, "").toLowerCase())) : candidates;
        const states = new Set(wanted.map(entry => entry.state));
        state = states.size === 1 ? [...states][0] : states.has("deleted") ? "deleted" : "live";
      }
    } catch { state = "live"; }
    if (this.linkCache.size >= LINK_CACHE_MAX) this.linkCache.clear();
    this.linkCache.set(key, state);
    return state;
  }

  async settleImpact(choices = {}) {
    const explicit = this.choiceMap(choices);
    const { graph } = await this.graph(), facts = this.facts();
    const found = scan(graph, { facts: { kept: facts.kept, archived: facts.archived } });
    const leaks = found.filter(finding => finding.type === "leak");
    const gone = new Set(), items = [];
    for (const finding of found) if (finding.type === "dangling" && finding.path && graph.nodes.get(finding.key)?.detail?.packed === true) gone.add(finding.path);
    const deadOf = key => {
      const node = graph.nodes.get(key), out = [];
      if (!node) return out;
      for (const ref of [...(node.home?.subject ? [node.home.key] : []), ...node.refs]) { const doc = graph.docs.get(ref); if (doc && doc.state !== "live") out.push(doc.path); }
      return out;
    };
    for (const finding of leaks) {
      const node = graph.nodes.get(finding.key);
      if (!node) continue;
      const seen = new Set([finding.key]), queue = [finding.key], docs = [];
      while (queue.length && docs.length < 20) {
        const key = queue.shift();
        docs.push(...deadOf(key));
        for (const next of graph.downstream.get(key) || []) if (!seen.has(next)) { seen.add(next); queue.push(next); }
      }
      if (!docs.length) continue;
      for (const path of docs) gone.add(path);
      const locked = !node.may.archive, value = explicit.get(finding.key);
      const choice = locked ? "keep" : value === "keep" || value === "archive" ? value : "archive";
      items.push({ key: finding.key, kind: node.kind, id: node.id, category: finding.reason === "chain" ? "chain" : node.category, reason: finding.reason, of: "",
        before: 0, after: 0, via: [], documents: [...new Set(docs)], choice, kept: choice === "keep", fixed: locked, locked, incharge: locked ? node.incharge || node.owner : "",
        title: node.title, owner: node.owner, people: [...node.people], status: node.status, source: node.home?.path || "", written: node.written, may: { ...node.may, delete: false }, dependents: {}, detailStep: node.detail?.step || "" });
    }
    const counts = {};
    for (const item of items) { counts[item.category] ||= { items: 0, keep: 0, archive: 0, delete: 0 }; counts[item.category].items++; counts[item.category][item.choice]++; }
    const documents = [...gone].map(path => {
      if (!this.exists(path)) return { path, to: "", state: "deleted" };
      let origin = path;
      try { const steps = this.plugin.moves?.history?.(path) || []; const first = steps[0]?.from; if (first && !archivedPath(first, this.app)) origin = first; } catch {}
      return { path: origin, to: origin === path ? "" : path, state: "archived" };
    });
    return { action: "archive", mode: "settle", affected: items.length > 0 || documents.length > 0, documents, counts,
      items, followers: [], shared: [], attachments: { collected: [], shared: [] }, links: [], roots: [] };
  }

  async settle({ choices = {}, dryRun = true, agent = null } = {}) {
    if (typeof dryRun !== "boolean") throw new Error(t("dryRun is true or false."));
    const impact = await this.settleImpact(choices);
    if (dryRun || (!impact.items.length && !impact.documents.length)) return { dryRun, impact, operation: null };
    const actor = this.actor();
    if (!actor) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    this.plugin.workspaceService.assertWrite();
    const items = impact.items.map(item => {
      const choice = item.locked ? "left" : item.choice;
      return { kind: item.kind, id: item.id, choice, step: this.stepOf(item, choice), done: false, ref: "" };
    });
    const named = new Set(items.map(item => item.kind + ":" + item.id));
    const supersedes = this.operations().filter(op => op.state !== "rolled-back" && op.items.some(item => named.has(item.kind + ":" + item.id))).map(op => op.id);
    const op = ops.createOperation({ id: newId(), action: "archive", actor, device: this.device(), at: new Date().toISOString(),
      documents: impact.documents.slice(0, 5000).map(doc => ({ path: doc.path, to: doc.to || "" })), items, supersedes, agent });
    if (this.applying) throw new Error(t("Orbit is already archiving or deleting documents. Please wait."));
    this.applying = (async () => { await this.writeOp(op); return this.run(op); })();
    try { return { dryRun: false, impact, operation: await this.applying }; } finally { this.applying = null; }
  }

  recordState(kind, id) {
    return this.facts().states.get(kind + ":" + id) || null;
  }

  async scan() {
    const span = this.logger()?.span?.("lifecycle.scan");
    const { graph } = await this.graph(), facts = this.facts();
    const findings = scan(graph, { facts: { kept: facts.kept, archived: facts.archived } });
    const now = Date.now();
    for (const op of this.operations()) {
      if (op.state === "planned" && now - Date.parse(op.at) > STALE_PLANNED_MS) findings.push({ type: "stale-operation", operation: op.id, device: op.device, at: op.at, written: "derived" });
      if (op.state === "partial") findings.push({ type: "partial-operation", operation: op.id, device: op.device, at: op.at, errors: op.errors.length, written: "person" });
    }
    for (const [path, reason] of this.problems) findings.push({ type: "unreadable-operation", path, reason, written: "derived" });
    findings.push(...await this.forkedCopies());
    const held = this.heldCount();
    if (held) findings.push({ type: "held-records", count: held, written: "derived" });
    const counts = {};
    for (const finding of findings) counts[finding.type] = (counts[finding.type] || 0) + 1;
    span?.end?.({ findings: findings.length, ...counts });
    const describeKey = key => { const node = graph.nodes.get(key); return node ? { title: node.title, owner: node.owner, source: node.home?.path || "", ...(node.detail?.packed === true ? { packed: true } : {}) } : {}; };
    return { at: new Date(now).toISOString(), counts, findings: findings.map(finding => finding.key ? { ...finding, ...describeKey(finding.key) } : finding) };
  }

  async forkedCopies() {
    const out = [], facts = this.facts(), moves = this.plugin.moves;
    if (typeof moves?.departures !== "function") return out;
    const read = async path => { try { const file = this.fileAt(path); return file ? (await this.app.vault.cachedRead(file)).replace(/\r\n/g, "\n").trim() : null; } catch { return null; } };
    let reads = 0;
    for (const op of this.operations()) {
      if (op.action !== "archive" || facts.reverted.has(op.id) || !(op.state === "applied" || op.state === "partial")) continue;
      for (const doc of op.documents) {
        if (this.exists(doc.path) || reads >= FORK_READ_MAX) continue;
        const copy = this.archivedCopy(doc);
        if (!copy) continue;
        let departures = [];
        try { departures = moves.departures(doc.path) || []; } catch { departures = []; }
        for (const move of departures) {
          const live = typeof move?.target === "string" ? this.fileAt(move.target)?.path || "" : "";
          if (!live || live === copy || !this.docLive(live)) continue;
          reads += 2;
          const [a, b] = await Promise.all([read(copy), read(live)]);
          if (a !== null && a === b) out.push({ type: "forked", operation: op.id, path: doc.path, copy, live, written: "person" });
        }
      }
    }
    return out;
  }

  async collect({ dryRun = true } = {}) {
    if (typeof dryRun !== "boolean") throw new Error(t("lifecycle.collect takes dryRun (true or false)."));
    const report = await this.scan();
    const holding = this.plugin.workspaceService?.journalHolds?.() === true;
    const archivedTask = key => { const id = typeof key === "string" && key.startsWith("task:") ? key.slice(5) : ""; return Boolean(id) && (this.plugin.workspaceService?.archivedIds?.has?.(id) === true || this.recordState("task", id)?.state === "archived"); };
    const disposable = report.findings.filter(finding => finding.written === "derived" && ["orphan", "dangling", "stale-operation"].includes(finding.type) && ["position"].includes(finding.kind || "") && !this.heldKey(finding.owner) && !this.heldKey(finding.target) && !archivedTask(finding.owner));
    const temporary = [];
    try {
      const root = place("lifecycle"), adapter = this.app.vault.adapter;
      if (await adapter.exists(root)) for (const folder of (await adapter.list(root)).folders) for (const path of (await adapter.list(folder)).files) {
        if (!/\.tmp$/.test(path)) continue;
        const stat = await adapter.stat(path);
        if (Date.now() - (stat?.mtime || 0) > TMP_STALE_MS) temporary.push(path);
      }
    } catch {}
    const plan = { positions: disposable.map(finding => finding.id), temporary, kept: report.findings.filter(finding => !disposable.includes(finding)).length, ...(holding && disposable.length ? { positionsKept: t("The shared log holds records this device cannot read, so no whiteboard position is removed until it reads them all.") } : {}) };
    if (dryRun) return { dryRun: true, ...plan, findings: report.counts };
    let positions = 0, removed = 0;
    if (plan.positions.length && !holding && typeof this.plugin.workspaceService?.setBoardLayout === "function") {
      try { const result = await this.plugin.workspaceService.setBoardLayout({ nodes: [] }); positions = result?.changed ? plan.positions.length : 0; } catch {}
    }
    for (const path of temporary) { try { await this.app.vault.adapter.remove(path); removed++; } catch {} }
    this.logger()?.info?.("lifecycle.collect", { positions, temporary: removed, left: plan.kept });
    if (positions || removed) await this.monitor()?.record({ action: "collect", target: place("lifecycle"), cause: "collect",
      summary: t("Removed {positions} whiteboard position(s) of tasks that no longer exist and {temporary} unfinished temporary file(s).", { positions, temporary: removed }),
      undo: t("Nothing to undo: positions of missing tasks and stale temporary files are derived."), changes: [{ positions: plan.positions.slice(0, 50), temporary: temporary.slice(0, 50) }] });
    return { dryRun: false, positions, temporary: removed, left: plan.kept };
  }

  async backgroundScan() {
    const key = "orbit-lifecycle-scan:" + (this.actor() || "");
    let last = 0;
    try { last = Number(this.app.loadLocalStorage?.(key)) || 0; } catch { last = 0; }
    if (Date.now() - last < BACKGROUND_SCAN_MS) return null;
    try { this.app.saveLocalStorage?.(key, String(Date.now())); } catch {}
    this.summaryValue = null;
    const summary = await this.summary();
    const collected = await this.collect({ dryRun: false });
    return { summary, collected };
  }

  async summary() {
    if (this.summaryValue) return this.summaryValue;
    const report = await this.scan();
    this.summaryValue = { at: report.at, counts: report.counts };
    this.logger()?.info?.("lifecycle.summary", report.counts);
    return this.summaryValue;
  }

  async intercept(action, files, { to = "", quiet = false } = {}) {
    if (this.disposed || !this.actor() || this.plugin.storeMoving || this.applying) return "native";
    if (typeof this.plugin.startup?.reached === "function" && !this.plugin.startup.reached("identity:workspace")) return "native";
    const paths = files.map(file => file?.path).filter(path => typeof path === "string" && path && !hiddenPath(path) && !inStore(path));
    if (!paths.length) return "native";
    let impact = null;
    try { impact = await this.impact({ action, paths }); }
    catch (error) { this.logger()?.warn?.("lifecycle.impact-failed", { action, documents: paths.length, error: error?.name || "Error" }); return "native"; }
    if (!impact.affected) return "native";
    if (quiet) {
      const kept = Object.fromEntries(impact.attachments.collected.map(entry => ["attachment:" + entry.key, "keep"]));
      try { await this.apply({ action, paths, choices: kept, to }); this.logger()?.info?.("lifecycle.quiet", { action, documents: paths.length, items: impact.items.length }); return "applied"; }
      catch (error) { this.logger()?.warn?.("lifecycle.quiet-failed", { action, documents: paths.length, error: error?.name || "Error" }); return "native"; }
    }
    const { openImpactDialog } = require("./lifecycle-dialog");
    const choices = await openImpactDialog(this, { action, paths, impact, to });
    if (!choices) return "cancelled";
    try {
      const result = await this.apply({ action, paths, choices, to });
      if (result.operation?.state === "partial") {
        try { const { Notice } = require("obsidian"); new Notice(t("Done with problems: {errors}. Open Rebuild caches and clean up to try again.", { errors: result.operation.errors.slice(0, 3).map(entry => entry.target + ": " + entry.error).join("; ") }), 0); } catch {}
      }
      return "applied";
    } catch (error) {
      this.logger()?.warn?.("lifecycle.apply-failed", { action, documents: paths.length, error: error?.name || "Error" });
      try { const { Notice } = require("obsidian"); new Notice(messageOf(error)); } catch {}
      return "cancelled";
    }
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.timer); clearTimeout(this.announceTimer);
    this.monitorValue?.dispose();
    for (const ref of this.refs) this.app?.vault?.offref?.(ref);
    if (this.lifecycleRef) this.app?.workspace?.offref?.(this.lifecycleRef);
    this.refs = []; this.records.clear(); this.files.clear(); this.problems.clear(); this.linkCache.clear();
  }
}

module.exports = { LifecycleService, topicOf, localDay };
