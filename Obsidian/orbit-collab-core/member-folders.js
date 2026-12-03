"use strict";

const fs = require("node:fs");
const paths = require("node:path");
const { randomUUID } = require("node:crypto");
const { parseYaml } = require("obsidian");
const { validLogin } = require("../orbit-core/runtime/login");
const { assertPhysicalPath, splitFrontmatter, hiddenPath } = require("./markdown");
const { place, inStore } = require("./store-layout");
const { MANAGED_NOTICE } = require("./personal-tasks");
const { documentPolicy } = require("./document-metadata");
const { serialize, pageProperties } = require("./properties");
const { validateAlias } = require("./people");
const { assertCanEdit } = require("./permissions");
const { t } = require("../orbit-core/runtime/i18n");

function managedBoard(fm, text, token, login) {
  if (Object.hasOwn(fm || {}, "orbit_folder_token") || Object.hasOwn(fm || {}, "orbit_member")) return fm.orbit_folder_token === token && fm.orbit_member === login;
  return typeof text === "string" && text.includes(MANAGED_NOTICE);
}

const ROOTS = Object.freeze({ member: "团队/成员与分工", weekly: "团队/进展汇报/周报" });
const DEFAULT_LAYOUT = Object.freeze({ memberRoot: ROOTS.member, weeklyFolder: `${ROOTS.weekly}/{name}` });
const KINDS = Object.freeze(["member", "weekly"]);
const safeFolder = path => typeof path === "string" && path.length > 0 && path.length <= 512 && !/[\\:*?"<>|\u0000-\u001f]/.test(path)
  && path.split("/").every(part => part && part === part.trim() && part !== "." && part !== ".." && !part.startsWith("."));
function layoutOf(settings) {
  const memberRoot = safeFolder(settings?.memberRoot) ? settings.memberRoot : DEFAULT_LAYOUT.memberRoot;
  const pattern = typeof settings?.weeklyFolder === "string" ? settings.weeklyFolder : "";
  const sample = pattern.replaceAll("{member}", `${memberRoot}/a (@a)`).replaceAll("{name}", "a (@a)");
  const weeklyFolder = /\{(?:member|name)\}/.test(pattern) && safeFolder(sample) && sample !== `${memberRoot}/a (@a)` ? pattern : DEFAULT_LAYOUT.weeklyFolder;
  return { memberRoot, weeklyFolder };
}
const parentOf = path => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
const MAP_ROOT_OF = () => place("memberFolders");
const MARKER = "orbit-member-folder.json";
const TASK_NAME = "任务与待办.md";
const BOARD_NAME = "个人看板.md";
const TASKS_LINK = `./${TASK_NAME}`;
const LEGACY_TASKS_LINK = /^(- \[[^\]\r\n]*\]\()任务与待办\.md(\)\r?)$/m;
const keyOf = value => String(value).normalize("NFKC").toLowerCase();
const trimSlash = value => String(value).replace(/\/+$/, "");
const under = (path, folder) => {
  const f = keyOf(trimSlash(folder)), p = keyOf(trimSlash(path));
  return Boolean(f) && (p === f || p.startsWith(`${f}/`));
};
const normalizeText = text => text.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
function documentPermission(fm) { return documentPolicy(fm); }
function folderPaths(login, label, layout = DEFAULT_LAYOUT) {
  const name = `${label} (@${login})`, { memberRoot, weeklyFolder: pattern } = layoutOf(layout);
  const memberFolder = `${memberRoot}/${name}`, weeklyFolder = pattern.replaceAll("{member}", memberFolder).replaceAll("{name}", name);
  return { memberFolder, weeklyFolder, tasksPath: `${memberFolder}/${TASK_NAME}`, boardPath: `${memberFolder}/${BOARD_NAME}` };
}
class MemberFolders {
  constructor(plugin) { this.plugin = plugin; this.app = plugin.app; this.queue = Promise.resolve(); }
  layout() { return layoutOf(this.plugin.settings); }
  paths(login, label) { return folderPaths(login, label, this.layout()); }
  ensure(login) {
    const pending = this.queue.then(() => this.ensureNow(login));
    this.queue = pending.catch(() => {});
    return pending;
  }
  actor() {
    this.plugin.assertActive(); this.plugin.workspaceService.assertWrite();
    const actor = this.plugin.getActor();
    if (!validLogin(actor)) throw new Error(t("Refresh your own Git identity before managing member folders."));
    return actor;
  }
  guard(actor, path, file = false) {
    if (this.actor() !== actor) throw new Error(t("Identity changed before the member-folder operation."));
    this.plugin.validateNotePath(file ? (/\.md$/i.test(path) ? path : `${path}.md`) : `${path}/orbit-check.md`);
    if (!inStore(path) && (this.app.metadataCache?.isUserIgnored?.(path) || [...(this.plugin.settings.excludedFolders || []), ...(this.plugin.workspaceService.scope?.excludedFolders || [])].some(folder => under(path, folder)))) {
      throw new Error(t("A member-folder path is excluded by the shared scope: {path}", { path }));
    }
    const base = this.app.vault.adapter.getBasePath?.();
    assertPhysicalPath(base, path);
    if (base && fs.existsSync(base)) {
      let current = base;
      for (const segment of path.split("/")) {
        current = paths.join(current, segment);
        try { if (fs.lstatSync(current).isSymbolicLink()) throw new Error(t("Member-folder operations refuse symbolic links: {path}", { path })); }
        catch (error) { if (error.code !== "ENOENT") throw error; }
      }
    }
  }
  checkFile(actor, path) {
    this.guard(actor, path, true);
    if (/\.md$/i.test(path)) this.plugin.validateNotePath(path);
    if (!inStore(path) && (this.plugin.workspaceService.scope?.excludedFolders || []).some(folder => under(path, folder))) throw new Error(t("A member-folder path is excluded by the shared scope: {path}", { path }));
  }
  exclusion(login, label) {
    const paths = this.paths(login, label), rules = [...(this.plugin.workspaceService.scope?.excludedFolders || []), ...(this.plugin.settings?.excludedFolders || [])];
    for (const path of [paths.memberFolder, paths.tasksPath, paths.boardPath]) {
      const rule = rules.find(folder => under(path, folder));
      if (rule) return rule;
      if (this.app.metadataCache?.isUserIgnored?.(path)) return path;
    }
    return "";
  }
  member(login, label) {
    const record = this.plugin.journal.get("member", login);
    if (record && Object.keys(record.conflicts || {}).length) throw new Error(t("Resolve member-card conflicts before managing folders."));
    const member = this.plugin.getMembers().find(item => item.id === login);
    if (!validLogin(login) || !member) throw new Error(t("Select a registered member."));
    return validateAlias(label ?? member.label ?? login, login, this.plugin.getMembers());
  }
  async lookup(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    const parentPath = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    const parent = this.app.vault.getAbstractFileByPath(parentPath);
    const collision = parent?.children?.find(child => keyOf(child.path) === keyOf(path) && child.path !== path);
    if (collision) throw new Error(t("A case-insensitive or Unicode-equivalent path already exists: {path}", { path: collision.path }));
    if (!file && await this.app.vault.adapter.exists(path)) throw new Error(t("A path exists on disk but is not safely indexed by Obsidian: {path}", { path }));
    return file;
  }
  async ensureParents(actor, path) {
    let current = "";
    for (const segment of path.split("/")) {
      current = current ? `${current}/${segment}` : segment;
      this.guard(actor, current);
      const file = await this.lookup(current);
      if (file && !Array.isArray(file.children)) throw new Error(t("A file blocks the member-folder path: {path}", { path: current }));
      if (!file) { this.guard(actor, current); await this.app.vault.createFolder(current); }
    }
  }
  validateMap(map, login) {
    const validPath = (kind, path) => safeFolder(path) && path.split("/").some(part => part.endsWith(` (@${login})`));
    if (map?.schema !== 1 || map.login !== login || !/^[a-f0-9-]{36}$/.test(map.token || "") || !map.folders) throw new Error(t("Invalid member-folder ownership map. Preserve it and review before retrying."));
    for (const kind of KINDS) {
      const entry = map.folders[kind];
      if (!entry || (entry.path !== "" && !validPath(kind, entry.path)) || (entry.pending && (entry.pending.from !== entry.path || !validPath(kind, entry.pending.to)))) {
        throw new Error(t("Invalid member-folder ownership map. Preserve it and review before retrying."));
      }
    }
    return map;
  }
  async readMap(actor, login) {
    const path = `${MAP_ROOT_OF()}/${login}.json`; this.checkFile(actor, path);
    const file = await this.lookup(path);
    if (!file) return { path, file: null, raw: "", map: null };
    if (Array.isArray(file.children)) throw new Error(t("Invalid member-folder ownership map. Preserve it and review before retrying."));
    const raw = await this.app.vault.read(file);
    try { return { path, file, raw, map: this.validateMap(JSON.parse(raw), login) }; }
    catch { throw new Error(t("Invalid member-folder ownership map. Preserve it and review before retrying.")); }
  }
  async save(actor, state) {
    const raw = `${JSON.stringify(state.map, null, 2)}\n`;
    this.checkFile(actor, state.path);
    if (!state.file) {
      await this.ensureParents(actor, MAP_ROOT_OF());
      if (await this.lookup(state.path)) throw new Error(t("Member-folder ownership changed. Refresh before retrying."));
      this.checkFile(actor, state.path); state.file = await this.app.vault.create(state.path, raw);
    } else {
      await this.app.vault.process(state.file, previous => {
        this.checkFile(actor, state.path);
        if (previous !== state.raw || state.file.path !== state.path || this.app.vault.getAbstractFileByPath(state.path) !== state.file) throw new Error(t("Member-folder ownership changed. Refresh before retrying."));
        return raw;
      });
    }
    state.raw = raw;
  }
  async assertMapCurrent(actor, state) {
    this.checkFile(actor, state.path);
    if (!state.file || state.file.path !== state.path || this.app.vault.getAbstractFileByPath(state.path) !== state.file || await this.app.vault.read(state.file) !== state.raw) throw new Error(t("Member-folder ownership changed. Refresh before retrying."));
    this.checkFile(actor, state.path);
  }
  async owned(actor, path, map, kind) {
    this.guard(actor, path); const folder = await this.lookup(path);
    if (!folder || !Array.isArray(folder.children)) throw new Error(t("Managed member folder is missing or was replaced: {path}", { path }));
    const markerPath = `${path}/${MARKER}`; this.checkFile(actor, markerPath);
    const marker = await this.lookup(markerPath);
    let data;
    try { data = marker && JSON.parse(await this.app.vault.read(marker)); } catch {}
    if (data?.schema !== 1 || data.login !== map.login || data.token !== map.token || data.kind !== kind) {
      throw new Error(t("Folder ownership cannot be proved. Existing handwritten folders are never adopted: {path}", { path }));
    }
    return folder;
  }
  async bound(path, map, kind) {
    try {
      const folder = this.app.vault.getAbstractFileByPath(path);
      const marker = folder && Array.isArray(folder.children) ? this.app.vault.getAbstractFileByPath(`${path}/${MARKER}`) : null;
      if (!marker || Array.isArray(marker.children)) return false;
      const data = JSON.parse(await this.app.vault.read(marker));
      return data?.schema === 1 && data.login === map.login && data.token === map.token && data.kind === kind;
    } catch { return false; }
  }
  async locate(actor, state, kind) {
    const entry = state.map?.folders?.[kind];
    if (!entry?.path || entry.pending || await this.bound(entry.path, state.map, kind)) return;
    const found = [];
    for (const file of this.app.vault.getFiles?.() || []) {
      if (file.name !== MARKER || hiddenPath(file.path)) continue;
      const folder = parentOf(file.path);
      if (folder && await this.bound(folder, state.map, kind)) found.push(folder);
    }
    if (found.length > 1) throw new Error(t("Two folders carry the same member-folder binding. Preserve both and resolve ownership before retrying."));
    if (!found.length) return;
    this.guard(actor, found[0]); await this.owned(actor, found[0], state.map, kind);
    const before = entry.path;
    entry.path = found[0]; await this.save(actor, state);
    if (kind === "member") {
      this.plugin.workspaceService.personalPaths?.delete(`${before}/${TASK_NAME}`);
      this.plugin.workspaceService.personalPaths?.add(`${found[0]}/${TASK_NAME}`);
      this.plugin.workspaceService.schedule?.();
    }
  }
  targetOf(kind, entry, desired, label, login) {
    if (!entry?.path) return desired[`${kind}Folder`];
    const parent = parentOf(entry.path), name = entry.path.slice(parent ? parent.length + 1 : 0);
    return name.endsWith(` (@${login})`) ? `${parent ? `${parent}/` : ""}${label} (@${login})` : entry.path;
  }
  leaves() {
    const leaves = [];
    if (typeof this.app.workspace.iterateAllLeaves === "function") { this.app.workspace.iterateAllLeaves(leaf => leaves.push(leaf)); return leaves; }
    if (this.app.vault.adapter.getBasePath?.()) throw new Error(t("Obsidian's open-file state is unavailable. Close files and reload before renaming folders."));
    return this.app.workspace.getLeavesOfType?.("markdown") || [];
  }
  async settleEditors(actor) {
    const snapshots = new Map(), editors = () => this.leaves().map(leaf => leaf.view).filter(view => view?.file?.extension === "md" && view.editor?.getValue);
    let saved = false;
    for (const view of editors()) {
      const file = view.file;
      try { this.checkFile(actor, file.path); } catch (error) { if (this.plugin.getActor() !== actor) throw error; continue; }
      let raw = normalizeText(await this.app.vault.read(file));
      if (normalizeText(view.editor.getValue()) !== raw && typeof view.save === "function") { await view.save(); saved = true; raw = normalizeText(await this.app.vault.read(file)); }
      if (normalizeText(view.editor.getValue()) !== raw) throw new Error(t("Save unsaved Markdown editors before renaming member folders."));
      snapshots.set(file, raw);
    }
    if (saved) throw Object.assign(new Error(t("Open notes were saved first; the folder rename continues automatically.")), { retryAfter: 2000 });
    return () => {
      for (const view of editors()) {
        if (snapshots.has(view.file) && normalizeText(view.editor.getValue()) !== snapshots.get(view.file)) throw new Error(t("Save unsaved Markdown editors before renaming member folders."));
      }
    };
  }
  async renameStatic(actor, from, to, map, kind) {
    if (actor !== map.login) throw new Error(t("Only the member can rename their managed folders after an alias change."));
    this.guard(actor, to);
    const folder = await this.owned(actor, from, map, kind);
    if (await this.lookup(to)) throw new Error(t("The destination already exists; no folder was renamed: {path}", { path: to }));
    return folder;
  }
  async renamePreflight(actor, from, to, map, kind) {
    if (actor !== map.login) throw new Error(t("Only the member can rename their managed folders after an alias change."));
    if (this.app.vault.getConfig?.("alwaysUpdateLinks") !== true || typeof this.app.fileManager?.renameFile !== "function") {
      throw new Error(t("Enable Automatically update internal links in Obsidian before renaming member folders."));
    }
    const folder = await this.renameStatic(actor, from, to, map, kind);
    let count = 0;
    const visit = node => {
      if (++count > 5000) throw new Error(t("The managed folder is too large for a safe automatic rename. Review it manually."));
      if (Array.isArray(node.children)) this.guard(actor, node.path); else this.checkFile(actor, node.path);
      for (const child of node.children || []) if (!hiddenPath(child.path)) visit(child);
    };
    visit(folder);
    const links = this.app.metadataCache?.resolvedLinks;
    if (!links || typeof links !== "object") throw new Error(t("Obsidian's link index is unavailable. Wait for indexing before renaming folders."));
    const checkEditors = await this.settleEditors(actor), linksRevision = JSON.stringify(links);
    for (const [path, targets] of Object.entries(links)) {
      if (hiddenPath(path) || !Object.keys(targets || {}).some(target => under(target, from))) continue;
      this.checkFile(actor, path); const file = await this.lookup(path);
      if (!file) throw new Error(t("A linking note is unavailable: {path}", { path }));
      const fm = splitFrontmatter(await this.app.vault.read(file), parseYaml).properties;
      assertCanEdit(documentPolicy(fm), actor);
    }
    const assertCurrent = () => {
      this.guard(actor, from); this.guard(actor, to); checkEditors();
      if (this.app.vault.getConfig?.("alwaysUpdateLinks") !== true) throw new Error(t("Enable Automatically update internal links in Obsidian before renaming member folders."));
      if (JSON.stringify(this.app.metadataCache.resolvedLinks) !== linksRevision || folder.path !== from || this.app.vault.getAbstractFileByPath(from) !== folder || this.app.vault.getAbstractFileByPath(to)) throw new Error(t("Member-folder ownership changed. Refresh before retrying."));
      count = 0; visit(folder);
    };
    assertCurrent(); return { folder, assertCurrent };
  }
  async preflightAlias(login, label, { live = true } = {}) {
    const actor = this.actor();
    if (actor !== login) throw new Error(t("You can edit only your own member card."));
    const alias = validateAlias(label, login, this.plugin.getMembers()), desired = this.paths(login, alias);
    const state = await this.readMap(actor, login);
    for (const kind of KINDS) {
      const entry = state.map?.folders[kind];
      if (live && entry?.path && !entry.pending && !await this.bound(entry.path, state.map, kind)) await this.locate(actor, state, kind);
      const target = this.targetOf(kind, entry, desired, alias, login); this.guard(actor, target);
      if (entry?.pending) throw new Error(t("A member-folder operation is unfinished. Retry folder setup before changing the alias again."));
      if (entry?.path && entry.path !== target) await (live ? this.renamePreflight : this.renameStatic).call(this, actor, entry.path, target, state.map, kind);
      else if (entry?.path) await this.owned(actor, entry.path, state.map, kind);
      else if (await this.lookup(target)) throw new Error(t("Folder ownership cannot be proved. Existing handwritten folders are never adopted: {path}", { path: target }));
    }
  }
  async recover(actor, state, kind) {
    const entry = state.map.folders[kind], pending = entry.pending;
    if (!pending) return;
    this.guard(actor, pending.to);
    const target = await this.lookup(pending.to);
    if (!pending.from) {
      if (!target) {
        await this.ensureParents(actor, parentOf(pending.to));
        await this.assertMapCurrent(actor, state);
        this.guard(actor, pending.to);
        await this.app.vault.createFolder(pending.to);
        const markerPath = `${pending.to}/${MARKER}`; this.checkFile(actor, markerPath);
        await this.app.vault.create(markerPath, `${JSON.stringify({ schema: 1, login: state.map.login, token: state.map.token, kind }, null, 2)}\n`);
      }
      await this.owned(actor, pending.to, state.map, kind);
    } else {
      this.guard(actor, pending.from);
      const source = await this.lookup(pending.from);
      if (source && target) throw new Error(t("Both old and new member folders exist. Preserve both and resolve ownership before retrying."));
      if (!source && target) await this.owned(actor, pending.to, state.map, kind);
      else if (source) {
        const { folder, assertCurrent } = await this.renamePreflight(actor, pending.from, pending.to, state.map, kind);
        await this.assertMapCurrent(actor, state);
        if (await this.lookup(pending.to)) throw new Error(t("The destination already exists; no folder was renamed: {path}", { path: pending.to }));
        assertCurrent();
        await this.app.fileManager.renameFile(folder, pending.to);
        await this.owned(actor, pending.to, state.map, kind);
      } else throw new Error(t("Both managed folder locations are missing. Preserve the ownership map and review manually."));
    }
    entry.path = pending.to; entry.pending = null; await this.save(actor, state);
    if (kind === "member") {
      if (pending.from) this.plugin.workspaceService.personalPaths?.delete(`${pending.from}/${TASK_NAME}`);
      this.plugin.workspaceService.personalPaths?.add(`${pending.to}/${TASK_NAME}`);
      if (pending.from) this.plugin.workspaceService.schedule?.();
    }
  }
  async ensureNow(login) {
    this.renaming = false;
    const actor = this.actor(), label = this.member(login), desired = this.paths(login, label);
    const state = await this.readMap(actor, login);
    for (const kind of KINDS) await this.locate(actor, state, kind);
    const targetOf = kind => this.targetOf(kind, state.map?.folders[kind], desired, label, login);
    this.renaming = KINDS.some(kind => { const entry = state.map?.folders[kind]; return !!entry?.pending?.from || (!!entry?.path && entry.path !== targetOf(kind)); });
    for (const kind of KINDS) {
      const target = targetOf(kind), entry = state.map?.folders[kind];
      this.guard(actor, target);
      if (!entry?.path && !entry?.pending && await this.lookup(target)) throw new Error(t("Folder ownership cannot be proved. Existing handwritten folders are never adopted: {path}", { path: target }));
      if (entry?.path && !entry.pending && entry.path !== target) await this.renamePreflight(actor, entry.path, target, state.map, kind);
    }
    if (!state.map) {
      state.map = { schema: 1, login, token: randomUUID(), folders: { member: { path: "", pending: null }, weekly: { path: "", pending: null } } };
      await this.save(actor, state);
    }
    for (const kind of KINDS) {
      await this.recover(actor, state, kind);
      await this.locate(actor, state, kind);
      const entry = state.map.folders[kind], target = this.targetOf(kind, entry, desired, label, login);
      if (entry.path !== target) {
        entry.pending = { from: entry.path, to: target }; await this.save(actor, state);
        await this.recover(actor, state, kind);
      } else await this.owned(actor, target, state.map, kind);
    }
    await this.assertMapCurrent(actor, state);
    const memberFolder = state.map.folders.member.path, actual = { memberFolder, weeklyFolder: state.map.folders.weekly.path,
      tasksPath: `${memberFolder}/${TASK_NAME}`, boardPath: `${memberFolder}/${BOARD_NAME}` };
    const path = actual.boardPath; this.checkFile(actor, path);
    const board = await this.lookup(path);
    if (board) {
      const text = await this.app.vault.read(board), fm = splitFrontmatter(text, parseYaml).properties;
      if (!managedBoard(fm, text, state.map.token, login)) throw new Error(t("The personal board path contains an unmanaged document. Nothing was overwritten: {path}", { path }));
      await this.upgradeBoardLink(actor, board, text);
    } else {
      const vault = this.app.vault.getName();
      const url = `obsidian://orbit-board?vault=${encodeURIComponent(vault)}&member=${encodeURIComponent(login)}&panel=tasks`;
      const now = new Date(), added = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      const body = `${serialize({ added, updated: added, ...pageProperties(login) })}\n${MANAGED_NOTICE}\n\n# ${t("Personal board")}\n\n- [${t("Open personal tasks")}](${url})\n- [${t("Tasks and todos")}](${TASKS_LINK})\n`;
      this.checkFile(actor, path); await this.app.vault.create(path, body);
    }
    this.plugin.workspaceService.personalPaths?.add(actual.tasksPath);
    return actual;
  }
  async upgradeBoardLink(actor, board, text) {
    if (!LEGACY_TASKS_LINK.test(text)) return false;
    const verdict = this.plugin.access?.can?.("edit", board.path, { actor });
    if (verdict && verdict.ok === false && verdict.enforced) return false;
    this.checkFile(actor, board.path);
    await this.app.vault.process(board, current => current.replace(LEGACY_TASKS_LINK, `$1${TASKS_LINK}$2`));
    return true;
  }
  otherMapLogins(actor) {
    const root = this.app.vault.getAbstractFileByPath(MAP_ROOT_OF());
    return (root?.children || []).map(file => file.name).filter(name => /\.json$/i.test(name))
      .map(name => name.slice(0, -5)).filter(login => validLogin(login) && login !== actor);
  }
  async upgradeMemberBoard(actor, map, login) {
    const folder = map.folders.member;
    const board = folder.path && !folder.pending ? this.app.vault.getAbstractFileByPath(`${folder.path}/${BOARD_NAME}`) : null;
    if (!board || Array.isArray(board.children)) return false;
    const text = await this.app.vault.read(board), fm = splitFrontmatter(text, parseYaml).properties;
    const managed = managedBoard(fm, text, map.token, login);
    return managed && this.upgradeBoardLink(actor, board, text);
  }
  async relocateMember(actor, login) {
    const state = await this.readMap(actor, login);
    if (!state.map) return { relocated: false, upgraded: false };
    const paths = () => KINDS.map(kind => state.map.folders[kind].path).join("\n"), before = paths();
    for (const kind of KINDS) await this.locate(actor, state, kind);
    return { relocated: paths() !== before, upgraded: await this.upgradeMemberBoard(actor, state.map, login) };
  }
  async relocateMembers(actor) {
    const result = { relocated: 0, upgraded: 0, failed: 0 };
    if (this.actor() !== actor || !this.plugin.isAdmin?.(actor)) return result;
    for (const login of this.otherMapLogins(actor)) {
      try {
        const done = await this.relocateMember(actor, login);
        if (done.relocated) result.relocated++;
        if (done.upgraded) result.upgraded++;
      } catch (error) {
        result.failed++;
        this.plugin.logger?.warn?.("member-folders.relocate-failed", { login, error: error?.name || "Error" });
      }
    }
    return result;
  }
}
module.exports = { MemberFolders, folderPaths, layoutOf, documentPermission, ROOTS, DEFAULT_LAYOUT, MARKER };
Object.defineProperty(module.exports, "MAP_ROOT", { get: MAP_ROOT_OF, enumerable: true });
