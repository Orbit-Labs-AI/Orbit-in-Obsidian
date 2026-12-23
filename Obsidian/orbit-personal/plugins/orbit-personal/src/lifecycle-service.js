"use strict";
const { Notice, TFile, TFolder } = require("obsidian");
const { place, inStore, within, stateFile, stateFileOf, ensureFolder } = require("../../../core/store-layout");
const { newId } = require("../../../core/constants");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { isIndexComplete, whenIndexComplete, isIndexCompleteSoon } = require("../../../../orbit-core/runtime/metadata-index");
const { asideName } = require("../../../../orbit-core/runtime/record-file");
const { archivedPath, atomicWriteFile } = require("../../../../orbit-core/storage/vault-paths");
const { rewriteNote, saveOpenNote } = require("../../../../orbit-core/storage/open-editor");
const { parseParenTarget } = require("../../../../orbit-core/markdown/link-target");
const { linkSources, relinkMoved } = require("../../../../orbit-core/split-explorer/disk-move");
const { messageOf } = require("./ui");

const EVENT = "orbit-lifecycle:changed";
const OPS = "lifecycle-ops", OPS_KEPT = 1000, FOLLOW_MS = 100, SEEN_MS = 5000;
const NOTE = /\.md$/i, NO_ATTACHMENT = new Set(["md", "canvas", "base"]);
const WIKI_LINK = /!?\[\[([^\]|#\r\n]+)(?:#[^\]|\r\n]*)?(?:\|[^\]\r\n]*)?\]\]/g;
const hidden = p => String(p || "").split("/").some(s => s.startsWith("."));
const parentOf = p => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const monthStamp = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const changedAt = op => op.changedAt || op.at || "";
const byTime = (a, b) => (String(a.at) < String(b.at) ? -1 : 1);
const isAway = move => Boolean(move.to) && !move.back;
const covers = (move, p) => within(move.from, p) || within(move.to, p);
const pagesOf = task => [...new Set([task.values.note, ...(task.values.links || [])].filter(p => typeof p === "string" && NOTE.test(p)))];

function safeDestFolder(raw) {
  if (raw === undefined || raw === null || raw === "") return "";
  if (typeof raw !== "string") throw new Error(t("Invalid archive folder path."));
  const trimmed = raw.replace(/\\/g, "/").trim();
  if (!trimmed || trimmed.startsWith("/") || trimmed.includes("\0")) throw new Error(t("Invalid archive folder path."));
  const norm = trimmed.replace(/\/+$/, "");
  if (!norm) throw new Error(t("Invalid archive folder path."));
  const segs = norm.split("/");
  if (segs.some(s => !s || s === "." || s === ".." || s.startsWith("."))) throw new Error(t("Invalid archive folder path."));
  if (inStore(norm) || inStore(`${norm}/x`)) throw new Error(t("Invalid archive folder path."));
  return norm;
}

function extractTargets(raw) {
  const out = new Set();
  const text = String(raw || "").replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`/g, "");
  for (const m of text.matchAll(WIKI_LINK)) out.add(m[1].trim());
  for (const m of text.matchAll(/\]\(/g)) {
    const dest = parseParenTarget(text, m.index + 1)?.target.split("#")[0];
    if (!dest || /^[a-z][a-z0-9+.-]*:/i.test(dest)) continue;
    try { out.add(decodeURIComponent(dest)); } catch { out.add(dest); }
  }
  return [...out];
}

function readOp(raw) {
  if (!raw?.id || !Array.isArray(raw.moves)) return null;
  const pages = raw.moves.map(m => m.from), of = ids => (ids || []).map(id => ({ id, pages }));
  return { ...raw, roots: raw.roots || raw.moves.map(({ from, to }) => ({ from, to })), tasks: raw.tasks || of(raw.archivedTasks), choices: raw.choices || of(raw.archivedChoices) };
}

class LifecycleService {
  constructor(plugin) {
    Object.assign(this, { plugin, app: plugin.app, ops: new Map(), own: new Set(), away: null, places: null, returned: [], homeTimer: null, names: new Map(), canvases: new WeakMap(),
      manifest: { schema: 1, updatedAt: "", assets: [] }, loaded: false, started: false, timer: null, followTimer: null, queue: Promise.resolve(), disposed: false });
  }
  get vault() { return this.app.vault; }
  get adapter() { return this.vault.adapter; }
  enqueue(op) { const run = this.queue.then(op); this.queue = run.catch(() => {}); return run; }
  warn(event, error, data = {}) { this.plugin.logger?.warn?.(`lifecycle.${event}`, { ...data, error: messageOf(error) }); }
  itemAt(p) { return this.vault.getAbstractFileByPath(p); }
  isLive(p) { return this.itemAt(p) instanceof TFile && !archivedPath(p) && !inStore(p); }
  opsPath() { return stateFile(OPS, this.plugin.deviceId?.() || "local"); }
  async ensureLoaded() {
    if (this.loaded) return;
    this.loaded = true;
    await this.loadOps();
    await this.loadManifest();
  }
  async loadManifest() {
    try {
      if (!await this.adapter.exists(place("attachments"))) return;
      const raw = JSON.parse(await this.adapter.read(place("attachments")));
      if (raw && raw.schema === 1 && Array.isArray(raw.assets)) {
        this.manifest = {
          schema: 1,
          updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
          assets: raw.assets.filter(a => a && typeof a.path === "string").map(a => ({ ...a, related_notes: Array.isArray(a.related_notes) ? a.related_notes : [] })),
        };
      }
    } catch (error) { this.warn("registry-unreadable", error); }
  }
  async start() {
    await this.ensureLoaded();
    if (this.started || this.disposed) return;
    this.started = true;
    if (typeof this.vault?.on === "function") {
      const bump = (f, old) => {
        if (this.disposed) return;
        const paths = [f?.path, old].filter(p => typeof p === "string" && p && !inStore(p) && !hidden(p));
        if (paths.length) this.scheduleRegistry();
        if (old && f instanceof TFile) this.followRename(old, f.path);
        if (!old && this.isPlaceOfRecord(f?.path)) this.scheduleHome();
      };
      for (const ev of ["create", "modify", "delete", "rename"]) this.plugin.registerEvent?.(this.vault.on(ev, (f, old) => bump(f, ev === "rename" ? old : null)));
    }
    if (typeof this.app.metadataCache?.on === "function") {
      this.plugin.registerEvent?.(this.app.metadataCache.on("resolved", () => {
        if (!this.disposed) this.scheduleRegistry();
      }));
    }
    this.scheduleRegistry(2000);
    await this.enqueue(async () => { await this.settleInterrupted(); await this.giveBackHome(); });
  }
  scheduleRegistry(delay = 1500) {
    if (this.disposed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (isIndexComplete(this.app)) void this.scanAttachments().catch(error => this.warn("registry-failed", error));
      else whenIndexComplete(this.app, () => this.scheduleRegistry());
    }, delay);
  }

  async loadOps() {
    const folder = place("state"), own = this.opsPath(), read = new Map(), mine = new Set();
    const files = await this.adapter.exists(folder) ? (await this.adapter.list(folder)).files : [];
    for (const file of files.filter(p => p === `${folder}/${OPS}.json` || stateFileOf(p)?.name === OPS)) {
      const text = await this.adapter.read(file);
      let list = null;
      try { list = JSON.parse(text); } catch (error) { this.warn("records-unreadable", error, { path: file }); }
      if (!Array.isArray(list)) {
        if (file === own) await this.adapter.rename(own, asideName(own));
        continue;
      }
      for (const op of list.map(readOp)) {
        if (!op) continue;
        if (file === own) mine.add(op.id);
        if (!read.has(op.id) || changedAt(op) > changedAt(read.get(op.id))) read.set(op.id, op);
      }
    }
    Object.assign(this, { ops: read, own: mine, away: null, places: null });
  }
  async saveOps() {
    this.away = this.places = null;
    const mine = [...this.ops.values()].filter(op => this.own.has(op.id)).sort(byTime).slice(-OPS_KEPT);
    await atomicWriteFile(this.adapter, this.opsPath(), `${JSON.stringify(mine)}\n`);
  }
  keep(op) {
    op.changedAt = new Date(Math.max(Date.now(), (Date.parse(changedAt(op)) || 0) + 1)).toISOString();
    this.ops.set(op.id, op);
    this.own.add(op.id);
    return this.saveOps();
  }
  awayAt(p) {
    if (!this.away) {
      this.away = new Map();
      for (const op of [...this.ops.values()].sort(byTime)) for (const move of op.moves) if (isAway(move)) this.away.set(move.to, { op, move });
    }
    return this.away.get(p);
  }

  isPlaceOfRecord(p) {
    this.places ||= new Set([...this.ops.values()].flatMap(op => op.moves.filter(m => !m.back).flatMap(m => [m.from, m.to])));
    return Boolean(p) && this.places.has(p);
  }
  isHome(move) {
    return !move.back && move.mtime !== undefined && !(move.to && this.itemAt(move.to)) && this.itemAt(move.from)?.stat?.mtime === move.mtime;
  }
  stamp(moves, placeOf) { for (const m of moves) m.mtime = this.itemAt(placeOf(m))?.stat?.mtime; }
  scheduleHome() {
    this.homeTimer ||= setTimeout(() => {
      this.homeTimer = null;
      void this.enqueue(() => this.giveBackHome()).catch(error => this.warn("follow-failed", error));
    }, FOLLOW_MS);
  }
  async giveBackHome() {
    for (const op of [...this.ops.values()]) {
      const home = this.disposed ? [] : op.moves.filter(move => this.isHome(move));
      if (!home.length) continue;
      if (this.plugin.choiceService?.loaded === false) await this.plugin.choiceService.reload();
      await this.giveBack(op, home);
    }
  }

  rootsOf(paths, action) {
    const given = (Array.isArray(paths) ? paths : [paths]).filter(p => typeof p === "string" && p).map(p => this.itemAt(p))
      .filter(f => (f instanceof TFile || f instanceof TFolder) && f.path && f.path !== "/" && !inStore(f.path) && !hidden(f.path));
    const live = [...new Set(action === "archive" ? given.filter(f => !archivedPath(f.path)) : given)];
    return { given, roots: live.filter(f => !live.some(o => o !== f && within(f.path, o.path))) };
  }
  filesIn(item) {
    if (item instanceof TFile) return hidden(item.path) || inStore(item.path) ? [] : [item.path];
    return (item.children || []).flatMap(child => this.filesIn(child)).sort();
  }
  async links() {
    const { metadataCache } = this.app, from = new Map(), unread = [];
    const resolve = (p, target) => metadataCache?.getFirstLinkpathDest?.(target, p)?.path || "";
    if (await isIndexCompleteSoon(this.app)) for (const [p, links] of Object.entries(metadataCache.resolvedLinks || {})) from.set(p, Object.keys(links || {}));
    else for (const file of this.vault.getMarkdownFiles?.() || []) {
      try { from.set(file.path, extractTargets(await this.vault.cachedRead(file)).map(target => resolve(file.path, target)).filter(Boolean)); }
      catch { unread.push(file.path); }
    }
    for (const file of this.vault.getFiles?.() || []) if (file.extension === "canvas") {
      const targets = await this.canvasTargets(file);
      if (targets) from.set(file.path, targets.map(({ path, link }) => path || resolve(file.path, link)).filter(Boolean));
      else unread.push(file.path);
    }
    return { from, unread };
  }
  async canvasTargets(file) {
    const { mtime, size } = file.stat || {}, known = this.canvases.get(file);
    if (known && known.mtime === mtime && known.size === size) return known.targets;
    try {
      const text = await this.vault.cachedRead(file), nodes = text.trim() ? JSON.parse(text).nodes || [] : [];
      const targets = nodes.flatMap(node => (node?.type === "file" ? [{ path: node.file }] : node?.type === "group" && node.background ? [{ path: node.background }]
        : node?.type === "text" ? extractTargets(node.text).map(link => ({ link })) : []));
      this.canvases.set(file, { mtime, size, targets });
      return targets;
    } catch { return null; }
  }
  followersOf(targets) {
    const going = new Set(targets), stays = p => !going.has(p) && this.isLive(p), tasks = new Map();
    for (const p of targets) for (const task of this.plugin.workspaceService?.byNote?.(p) || []) tasks.set(task.id, task);
    const choices = (this.plugin.choiceService?.list?.() || []).filter(c => (c.links?.notes || []).some(p => going.has(p)));
    return {
      tasks: [...tasks.values()].filter(task => task.source?.kind !== "checkbox" && !task.values.archived).map(task => ({ id: task.id, pages: pagesOf(task) })).filter(f => !f.pages.some(stays)),
      choices: choices.filter(c => c.status !== "archived").map(c => ({ id: c.id, pages: [...c.links.notes] })).filter(f => !f.pages.some(stays)),
    };
  }
  isAttachment(file) { return file instanceof TFile && !NO_ATTACHMENT.has(file.extension) && !inStore(file.path) && !hidden(file.path) && !archivedPath(file.path); }
  usersOf({ from }, attachments) {
    const users = new Map(attachments.map(p => [p, new Set()]));
    for (const [p, targets] of from) if (!inStore(p) && !archivedPath(p)) for (const target of targets) users.get(target)?.add(p);
    return users;
  }
  async impact({ action = "archive", paths = [] } = {}) {
    await this.ensureLoaded();
    const targets = this.rootsOf(paths, action).roots.flatMap(root => this.filesIn(root)).sort(), targetSet = new Set(targets);
    const links = await this.links(), backlinks = [], tasks = new Map(), choices = [], comments = [];
    for (const [p, linked] of links.from) if (!targetSet.has(p) && !inStore(p)) for (const to of new Set(linked)) if (targetSet.has(to)) backlinks.push({ from: p, to });
    const ws = this.plugin.workspaceService;
    for (const p of targets) for (const task of ws?.byNote?.(p) || []) if (!tasks.has(task.id)) tasks.set(task.id, { id: task.id, title: task.values.title, path: p });
    const cs = this.plugin.choiceService;
    for (const c of cs?.list?.() || []) if ((c.links?.notes || []).some(n => targetSet.has(n))) choices.push({ id: c.id, title: c.title });
    const com = this.plugin.commentService;
    for (const r of com?.roots?.() || []) if (targetSet.has(com.pathOf(r))) comments.push({ id: r.id, path: com.pathOf(r) });
    const shown = [...new Set(targets.flatMap(p => links.from.get(p) || []))].filter(p => this.isAttachment(this.itemAt(p))), users = this.usersOf(links, shown);
    const exclusiveAttachments = links.unread.length ? [] : shown.filter(p => [...users.get(p)].every(n => targetSet.has(n))).sort();
    return { action, targets, backlinks, tasks: [...tasks.values()], choices, comments, exclusiveAttachments };
  }

  async freeArchivePath(base, name, isFolder, taken) {
    const dot = isFolder ? -1 : name.lastIndexOf("."), [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    for (let n = 1; ; n++) {
      const candidate = `${base}/${stem}${n > 1 ? `-${n}` : ""}${ext}`;
      if (taken.has(candidate.toLowerCase()) || await this.adapter.exists(candidate)) continue;
      taken.add(candidate.toLowerCase());
      return candidate;
    }
  }
  async moveItem(item, dest) {
    if (!item) throw new Error(t("It is no longer there."));
    if (parentOf(dest)) await ensureFolder(this.vault, parentOf(dest));
    await this.vault.rename(item, dest);
    await this.untilSeen(() => this.itemAt(dest));
  }
  async trashItem(item, moves) {
    if (!item) throw new Error(t("It is no longer there."));
    for (const p of this.filesIn(item)) if (NOTE.test(p)) await saveOpenNote(this.app, this.itemAt(p));
    const { path } = item;
    this.stamp(moves.filter(m => within(m.from, path)), m => m.from);
    if (typeof this.app.fileManager?.trashFile === "function") await this.app.fileManager.trashFile(item);
    else await this.vault.trash(item, true);
    await this.untilSeen(() => !this.itemAt(path));
  }
  async untilSeen(isSeen) {
    for (let waited = 0; !isSeen() && waited < SEEN_MS; waited += 100) await new Promise(resolve => setTimeout(resolve, 100));
    if (!isSeen()) throw new Error(t("Obsidian has not finished this."));
  }
  async linksOf(paths) {
    const found = new Map();
    for (const p of paths.filter(p => NOTE.test(p))) {
      try {
        await saveOpenNote(this.app, this.itemAt(p));
        const links = linkSources(await this.vault.cachedRead(this.itemAt(p)), link => this.app.metadataCache?.getFirstLinkpathDest?.(link, p));
        if (links.size) found.set(p, links);
      } catch (error) { this.warn("links-unread", error, { path: p }); }
    }
    return found;
  }
  async relink(op, moves, linked, { isBack = false } = {}) {
    const wayOf = m => (isBack ? [m.to, m.from] : [m.from, m.to]), places = new Map(op.moves.map(wayOf)), homes = new Set(isBack ? places.values() : []);
    const known = { exists: p => Boolean(this.itemAt(p)) || homes.has(p), moved: p => places.get(p) ?? p };
    for (const move of moves) {
      const [from, to] = wayOf(move);
      const file = this.itemAt(to), sources = linked?.get(from);
      if (!(file instanceof TFile) || !NOTE.test(to) || parentOf(from) === parentOf(to) || (linked && !sources)) continue;
      const opts = { ...known, resolve: link => this.app.metadataCache?.getFirstLinkpathDest?.(link, to) };
      const undo = new Map((isBack && move.links || []).map(([at, before, after]) => [at, { before, after }]));
      let changes = [];
      const fix = text => {
        changes = [];
        const undone = undo.size && sources ? relinkMoved(text, from, to, { ...opts, sources, undo }) : text, now = linkSources(undone, () => undefined);
        const rest = sources && new Map([...sources].filter(([at, { raw }]) => now.get(at)?.raw === raw && undo.get(at)?.before !== raw));
        return relinkMoved(undone, from, to, { ...opts, sources: rest, changes });
      };
      try {
        const text = await this.vault.cachedRead(file);
        if (fix(text) !== text) await rewriteNote(this.app, file, fix);
        if (!isBack && linked && changes.length) move.links = changes;
      } catch (error) { this.warn("relink-failed", error, { path: to }); }
    }
  }

  async carryOut(op) {
    const failed = [], linked = op.action === "archive" ? await this.linksOf(op.moves.map(m => m.from)) : null;
    await this.keep(op);
    for (const { from, to } of op.roots) {
      if (this.disposed) return failed;
      try { await (to ? this.moveItem(this.itemAt(from), to) : this.trashItem(this.itemAt(from), op.moves)); }
      catch (error) { failed.push({ path: from, error: messageOf(error) }); }
    }
    if (!this.disposed) await this.settle(op, linked);
    if (failed.length && !op.moves.length) throw new Error(t(op.action === "delete" ? "{path} was not deleted: {error}" : "{path} was not archived: {error}", failed[0]));
    return failed;
  }
  async settle(op, linked = null) {
    op.roots = op.roots.filter(root => (root.to ? this.itemAt(root.to) : !this.itemAt(root.from)));
    op.moves = op.moves.filter(m => op.roots.some(root => within(m.from, root.from)));
    if (op.action === "archive") { await this.relink(op, op.moves, linked); this.stamp(op.moves, m => m.to); }
    const gone = new Set(op.moves.map(m => m.from)), goes = f => !f.pages.some(p => !gone.has(p) && this.isLive(p));
    op.tasks = await this.setAll(op.tasks.filter(goes), id => this.setTask(id, true));
    op.choices = await this.setAll(op.choices.filter(goes), id => this.setChoice(id, true));
    delete op.state;
    if (op.moves.length) await this.keep(op);
    else { this.ops.delete(op.id); await this.saveOps(); }
  }
  async setAll(followers, set) {
    const done = [];
    for (const follower of followers) {
      try { await set(follower.id); done.push(follower); } catch (error) { this.warn("follower-failed", error, { id: follower.id }); }
    }
    return done;
  }
  async setTask(id, archived) {
    const task = this.plugin.workspaceService?.get?.(id);
    if (task && Boolean(task.values.archived) !== archived) await this.plugin.workspaceService.updateTask(id, { archived });
  }
  async setChoice(id, archived) {
    const choice = this.plugin.choiceService?.get?.(id);
    if (choice && (choice.status === "archived") !== archived) await this.plugin.choiceService.archive(id, archived);
  }
  async apply({ action = "archive", paths = [], to = "", dryRun = false } = {}) {
    return this.enqueue(async () => {
      if (!["archive", "delete"].includes(action)) throw new Error(t("Unsupported lifecycle action."));
      const chosen = action === "archive" ? safeDestFolder(to) : "";
      if (chosen && !archivedPath(`${chosen}/x`, this.app)) throw new Error(t("Choose a folder inside the archive, such as Archive/Projects."));
      const plan = await this.impact({ action, paths }), { given, roots: items } = this.rootsOf(paths, action);
      if (given.length && !items.length) throw new Error(t("This is already in the archive."));
      if (dryRun || !plan.targets.length) return { ...plan, applied: false, moves: [] };
      await this.loadOps();
      const base = action === "archive" ? chosen || `Archive/${monthStamp()}` : "", taken = new Set(), roots = [], moves = [];
      for (const item of items) {
        const root = { from: item.path, to: base && await this.freeArchivePath(base, item.name, item instanceof TFolder, taken) };
        roots.push(root);
        for (const from of this.filesIn(item)) moves.push({ from, to: root.to && root.to + from.slice(root.from.length) });
      }
      const op = { id: newId(), action, at: new Date().toISOString(), state: "started", roots, moves, ...this.followersOf(plan.targets) };
      const failed = await this.carryOut(op);
      await this.scanAttachmentsInternal();
      this.app.workspace?.trigger?.(EVENT, op);
      return { ...plan, applied: true, operationId: op.id, moves: op.moves.map(m => ({ from: m.from, to: m.to })), archivedTasks: op.tasks.map(f => f.id),
        archivedChoices: op.choices.map(f => f.id), ...(failed.length ? { failed } : {}) };
    });
  }

  async restore({ path = "", operationId = "", dryRun = false } = {}) {
    return this.enqueue(async () => {
      await this.loadOps();
      const isWanted = m => isAway(m) && Boolean(this.itemAt(m.to)) && (Boolean(operationId) || covers(m, path));
      const op = operationId ? this.ops.get(operationId) : [...this.ops.values()].sort(byTime).reverse().find(o => o.action === "archive" && o.moves.some(isWanted));
      if (!op || op.action !== "archive") return { restored: [], applied: false };
      const moves = op.moves.filter(isWanted), shown = list => list.map(m => ({ from: m.to, to: m.from }));
      if (dryRun || !moves.length) return { operationId: op.id, restored: shown(moves), applied: false };
      for (const m of moves) if (await this.adapter.exists(m.from)) throw new Error(t("Cannot restore because a file already exists at {path}.", { path: m.from }));
      const linked = await this.linksOf(moves.map(m => m.to)), failed = [], left = new Set(moves);
      op.returning = moves.map(m => m.to);
      await this.keep(op);
      const bring = async (from, to, part) => {
        if (this.disposed) return;
        try { await this.moveItem(this.itemAt(from), to); } catch (error) { failed.push({ path: from, error: messageOf(error) }); }
        for (const m of part) left.delete(m);
      };
      for (const root of op.roots) {
        const part = op.moves.filter(m => isAway(m) && within(m.to, root.to));
        if (this.itemAt(root.to) instanceof TFolder && part.length && part.every(m => left.has(m)) && !await this.adapter.exists(root.from)) await bring(root.to, root.from, part);
      }
      for (const m of [...left]) await bring(m.to, m.from, [m]);
      if (this.disposed) return { operationId: op.id, restored: [], applied: false };
      const came = await this.settleReturn(op, linked);
      if (failed.length && !came.length) throw new Error(t("{path} was not restored: {error}", failed[0]));
      await this.scanAttachmentsInternal();
      const restored = shown(came);
      this.app.workspace?.trigger?.(EVENT, { restored, operationId: op.id });
      return { operationId: op.id, restored, applied: restored.length > 0, ...(failed.length ? { failed } : {}) };
    });
  }
  async settleReturn(op, linked = null) {
    const due = new Set(op.returning), came = op.moves.filter(m => isAway(m) && due.has(m.to) && !this.itemAt(m.to) && this.itemAt(m.from));
    delete op.returning;
    await this.relink(op, came, linked, { isBack: true });
    await this.giveBack(op, came);
    return came;
  }
  async giveBack(op, moves) {
    const places = new Set(moves.flatMap(m => [m.from, m.to, m.at].filter(Boolean)));
    for (const m of moves) m.back = true;
    for (const other of [...this.ops.values()]) {
      if (other !== op && !other.moves.some(m => isAway(m) && this.itemAt(m.to))) continue;
      const isOver = other === op && op.moves.every(m => m.back), isDue = f => !f.back && (isOver || f.pages.some(p => places.has(p)));
      const back = [...await this.setAll(other.tasks.filter(isDue), id => this.setTask(id, false)), ...await this.setAll(other.choices.filter(isDue), id => this.setChoice(id, false))];
      for (const follower of back) follower.back = true;
      if (other === op || back.length) await this.keep(other);
    }
  }
  followRename(old, now) {
    this.names.set(now, this.names.get(old) ?? old);
    this.names.delete(old);
    if (!this.awayAt(old) && !this.returned.length) return;
    this.returned.push([old, now]);
    this.followTimer ||= setTimeout(() => {
      this.followTimer = null;
      void this.enqueue(() => this.followReturned(this.returned.splice(0))).catch(error => this.warn("follow-failed", error));
    }, FOLLOW_MS);
  }
  async followReturned(renames) {
    if (this.disposed) return;
    const back = new Map(), moved = new Set();
    for (const [old, now] of renames) {
      const hit = this.awayAt(old);
      if (!hit) continue;
      this.away.delete(old);
      if (archivedPath(now, this.app)) { hit.move.to = now; moved.add(hit.op); this.away.set(now, hit); }
      else { hit.move.at = now; back.set(hit.op, [...(back.get(hit.op) || []), hit.move]); }
    }
    for (const op of moved) if (!back.has(op)) await this.keep(op);
    for (const [op, moves] of back) await this.giveBack(op, moves);
  }
  async settleInterrupted() {
    const open = [...this.ops.values()].filter(op => this.own.has(op.id) && (op.state === "started" || op.returning));
    if (!open.length || this.disposed) return;
    await this.plugin.choiceService?.reload?.();
    const left = { archive: [], delete: [], restore: [] };
    for (const op of open) {
      if (op.returning) {
        const due = op.returning, came = new Set((await this.settleReturn(op)).map(m => m.to));
        left.restore.push(...due.filter(p => !came.has(p) && this.itemAt(p)));
      } else {
        const { roots } = op;
        await this.settle(op);
        left[op.action].push(...roots.filter(root => !op.roots.includes(root) && this.itemAt(root.from)).map(root => root.from));
      }
    }
    const tell = (text, files) => { if (files.length) new Notice(t(text, { files: files.slice(0, 5).join(", ") + (files.length > 5 ? " …" : "") }), 0); };
    tell("Archiving was interrupted, so these stayed where they are: {files}", left.archive);
    tell("Deleting was interrupted, so these stayed where they are: {files}", left.delete);
    tell("Restoring was interrupted, so these are still in the archive: {files}", left.restore);
  }

  async scanAttachmentsInternal() {
    if (this.disposed) return this.manifest;
    await this.ensureLoaded();
    const links = await this.links(), files = (this.vault.getFiles?.() || []).filter(file => this.isAttachment(file)), before = this.manifest;
    const users = this.usersOf(links, files.map(file => file.path)), known = new Map(before.assets.map(a => [a.path, a])), unread = new Set(links.unread);
    const assets = files.map(file => {
      const prev = known.get(file.path) || known.get(this.names.get(file.path));
      const related = new Set([...users.get(file.path), ...(prev?.related_notes || []).filter(p => unread.has(p))]);
      return { path: file.path, original_names: [...new Set([...(prev?.original_names || []), file.name])], related_notes: [...related].sort(), bytes: file.stat?.size || 0 };
    }).sort((a, b) => a.path.localeCompare(b.path));
    this.names.clear();
    if (before.updatedAt && JSON.stringify(assets) === JSON.stringify(before.assets)) return before;
    this.manifest = { schema: 1, updatedAt: new Date().toISOString(), assets };
    await atomicWriteFile(this.adapter, place("attachments"), `${JSON.stringify(this.manifest, null, 2)}\n`);
    return this.manifest;
  }
  scanAttachments() { return this.enqueue(() => this.scanAttachmentsInternal()); }
  async collectOrphans({ dryRun = true } = {}) {
    return this.enqueue(async () => {
      const { unread } = await this.links(), manifest = await this.scanAttachmentsInternal();
      const orphans = manifest.assets.filter(a => a.related_notes.length === 0).map(a => a.path);
      if (dryRun || !orphans.length) return { orphans, archived: [], dryRun };
      if (unread.length) throw new Error(t("{files} could not be read, so nothing was moved: an attachment shown there would count as unused.", { files: unread.slice(0, 3).join(", ") }));
      await this.loadOps();
      const taken = new Set(), roots = [];
      for (const from of orphans) roots.push({ from, to: await this.freeArchivePath(`Archive/Attachments/${monthStamp()}`, from.split("/").at(-1), false, taken) });
      const op = { id: newId(), action: "archive", at: new Date().toISOString(), state: "started", roots, moves: roots.map(root => ({ ...root })), tasks: [], choices: [] };
      const failed = await this.carryOut(op);
      await this.scanAttachmentsInternal();
      this.app.workspace?.trigger?.(EVENT, op);
      return { orphans, archived: op.moves.map(m => ({ from: m.from, to: m.to })), dryRun: false, operationId: op.id, ...(failed.length ? { failed } : {}) };
    });
  }
  async health() {
    await this.ensureLoaded();
    if (!this.manifest.updatedAt) await this.scanAttachments();
    const assets = this.manifest.assets || [];
    const orphans = assets.filter(a => a.related_notes.length === 0).length;
    return { attachments: assets.length, orphans, operations: this.ops.size, updatedAt: this.manifest.updatedAt };
  }
  async request(op, args = {}) {
    const paths = args.paths || (args.path ? [args.path] : []);
    switch (op) {
      case "lifecycle.impact": return this.impact({ ...args, paths });
      case "lifecycle.scan": case "document.attachments": return this.scanAttachments();
      case "lifecycle.collect": return this.collectOrphans({ dryRun: args.dryRun !== false });
      case "lifecycle.health": case "document.health": return this.health();
      case "lifecycle.archive": case "document.archive": return this.apply({ action: "archive", paths, to: args.to || "", dryRun: args.dryRun === true });
      case "document.delete": return this.apply({ action: "delete", paths, dryRun: args.dryRun === true });
      case "lifecycle.restore": case "document.restore": return this.restore({ path: args.path || "", operationId: args.operationId || "", dryRun: args.dryRun === true });
      default: throw new Error(t("Unknown request operation."));
    }
  }
  dispose() { this.disposed = true; for (const timer of ["timer", "followTimer", "homeTimer"]) { clearTimeout(this[timer]); this[timer] = null; } }
}
module.exports = { LifecycleService, extractTargets };
