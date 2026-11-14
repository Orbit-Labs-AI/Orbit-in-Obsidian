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
const { serialize } = require("./properties");
const { validateAlias } = require("./people");
const { assertCanEdit } = require("./permissions");
const { t } = require("../orbit-core/runtime/i18n");

// These paths are data-format defaults, independent of the UI language.
// The default layout (0.0.x and other vaults): member folders under 团队/成员与分工, weekly folders under 团队/进展汇报/周报.
const ROOTS = Object.freeze({ member: "团队/成员与分工", weekly: "团队/进展汇报/周报" });
// Where new member folders are created, from Identity's team settings `memberRoot` and `weeklyFolder` (0.1.0). The weekly
// pattern places a member's weekly folder: `{member}` is the member folder's path, `{name}` its name "<alias> (@<login>)".
// Existing folders are found by their bindings wherever they sit; the layout only decides where a missing one is created.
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
const keyOf = value => String(value).normalize("NFKC").toLowerCase();
const trimSlash = value => String(value).replace(/\/+$/, "");
const under = (path, folder) => {
  const f = keyOf(trimSlash(folder)), p = keyOf(trimSlash(path));
  return Boolean(f) && (p === f || p.startsWith(`${f}/`));
};
const normalizeText = text => text.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
// Contributor (Author) edits follow the document policy like other edits: anyone who may edit the note (team by default)
// may add and remove contributors. Ownership and permission stay owner-only (DocumentPolicyModal).
function documentPermission(fm) { return documentPolicy(fm); }
function folderPaths(login, label, layout = DEFAULT_LAYOUT) {
  const name = `${label} (@${login})`, { memberRoot, weeklyFolder: pattern } = layoutOf(layout);
  const memberFolder = `${memberRoot}/${name}`, weeklyFolder = pattern.replaceAll("{member}", memberFolder).replaceAll("{name}", name);
  return { memberFolder, weeklyFolder, tasksPath: `${memberFolder}/${TASK_NAME}`, boardPath: `${memberFolder}/${BOARD_NAME}` };
}
class MemberFolders {
  constructor(plugin) { this.plugin = plugin; this.app = plugin.app; this.queue = Promise.resolve(); }
  layout() { return layoutOf(this.plugin.settings); }
  // Where a member's folders are created, with the configured layout.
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
    // The ownership maps live in the store, whose root the default scope excludes (collaboration/): exclusions keep
    // member folders out of reach, never Orbit's own records.
    if (!inStore(path) && (this.app.metadataCache?.isUserIgnored?.(path) || [...(this.plugin.settings.excludedFolders || []), ...(this.plugin.workspaceService.scope?.excludedFolders || [])].some(folder => under(path, folder)))) {
      throw new Error(t("A member-folder path is excluded by the shared scope: {path}", { path }));
    }
    const base = this.app.vault.adapter.getBasePath?.();
    assertPhysicalPath(base, path);
    // Reject even in-vault links: a mapping must name a physical owned directory.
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
  // The rule that hides this member's own managed files, if any: a shared or local excluded folder, or Excluded files.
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
    // A managed folder sits wherever the member keeps it (0.1.0): a safe path with a folder named "… (@<login>)" on it.
    // Builds before 0.1.0 accepted only <root>/<alias> (@<login>) under the default roots.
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
    try { data = marker && JSON.parse(await this.app.vault.read(marker)); } catch { /* Invalid markers never authorize adoption. */ }
    if (data?.schema !== 1 || data.login !== map.login || data.token !== map.token || data.kind !== kind) {
      throw new Error(t("Folder ownership cannot be proved. Existing handwritten folders are never adopted: {path}", { path }));
    }
    return folder;
  }
  // Whether `path` is the member's managed folder of `kind`, by its binding; never throws.
  async bound(path, map, kind) {
    try {
      const folder = this.app.vault.getAbstractFileByPath(path);
      const marker = folder && Array.isArray(folder.children) ? this.app.vault.getAbstractFileByPath(`${path}/${MARKER}`) : null;
      if (!marker || Array.isArray(marker.children)) return false;
      const data = JSON.parse(await this.app.vault.read(marker));
      return data?.schema === 1 && data.login === map.login && data.token === map.token && data.kind === kind;
    } catch { return false; }
  }
  // Finds a managed folder that was moved (an Obsidian folder move, or a new layout) by its binding file
  // (orbit-member-folder.json with the member's login, token and kind) and points the ownership map at it. A folder that
  // is still in place, a pending operation or a missing binding change nothing; two bindings for one folder stop.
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
  // Where an existing folder goes after an alias change: a folder named "<alias> (@<login>)" takes the new alias in its own
  // parent folder; any other name (a weekly folder 周报 inside the member folder) stays. Without a folder, the layout's place.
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
  // Open files may stay open: renameFile moves them and rewrites links on disk. Unsaved Markdown buffers
  // could hold links the index has not seen, so save them first and retry once the index has caught up.
  async settleEditors(actor) {
    const snapshots = new Map(), editors = () => this.leaves().map(leaf => leaf.view).filter(view => view?.file?.extension === "md" && view.editor?.getValue);
    let saved = false;
    for (const view of editors()) {
      const file = view.file;
      try { this.checkFile(actor, file.path); } catch (error) { if (this.plugin.getActor() !== actor) throw error; continue; } // Private or excluded notes are never read.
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
  // Lasting blockers only: ownership proof, destination collisions, exclusions and identity.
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
      // Hidden (dot) items are tool data that Split Explorer may list; they move with the folder, unchecked.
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
      // Link rewrites honor explicit document protection; absent orbit_permission is team-editable.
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
  // live:false (alias publishing) checks lasting blockers only; transient ones (editors, link index,
  // linking notes, link-update setting) leave the rename pending for automatic retries.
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
      // A crash between mkdir and marker creation is blocked, not guessed safe.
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
        // Use Obsidian's link-updating API, never an OS or adapter rename.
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
    // Folders moved since (in Obsidian, or into a new layout) are found by their bindings first; nothing is recreated.
    for (const kind of KINDS) await this.locate(actor, state, kind);
    const targetOf = kind => this.targetOf(kind, state.map?.folders[kind], desired, label, login);
    // Lets callers report a blocked alias rename as pending rather than as a setup failure.
    this.renaming = KINDS.some(kind => { const entry = state.map?.folders[kind]; return !!entry?.pending?.from || (!!entry?.path && entry.path !== targetOf(kind)); });
    // Preflight both destinations before any first-time creation or new rename.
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
      // A weekly folder inside the member folder moved with it when the member folder was renamed.
      await this.locate(actor, state, kind);
      const entry = state.map.folders[kind], target = this.targetOf(kind, entry, desired, label, login);
      if (entry.path !== target) {
        entry.pending = { from: entry.path, to: target }; await this.save(actor, state);
        await this.recover(actor, state, kind);
      } else await this.owned(actor, target, state.map, kind);
    }
    await this.assertMapCurrent(actor, state);
    // The member's actual folders, wherever they sit.
    const memberFolder = state.map.folders.member.path, actual = { memberFolder, weeklyFolder: state.map.folders.weekly.path,
      tasksPath: `${memberFolder}/${TASK_NAME}`, boardPath: `${memberFolder}/${BOARD_NAME}` };
    const path = actual.boardPath; this.checkFile(actor, path);
    const board = await this.lookup(path);
    if (board) {
      const fm = splitFrontmatter(await this.app.vault.read(board), parseYaml).properties;
      if (fm.orbit_folder_token !== state.map.token || fm.orbit_member !== login) throw new Error(t("The personal board path contains an unmanaged document. Nothing was overwritten: {path}", { path }));
    } else {
      const vault = this.app.vault.getName();
      const url = `obsidian://orbit-board?vault=${encodeURIComponent(vault)}&member=${encodeURIComponent(login)}&panel=tasks`;
      const now = new Date(), added = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      // Orbit-managed Board data, not Agent prose: no origin or Agent provenance.
      const body = `${serialize({ added, updated: added, Author: [], orbit_kind: "personal-board", orbit_owner: login, orbit_member: login, orbit_folder_token: state.map.token })}\n${MANAGED_NOTICE}\n\n# ${t("Personal board")}\n\n- [${t("Open personal tasks")}](${url})\n- [${t("Tasks and todos")}](${TASK_NAME})\n`;
      this.checkFile(actor, path); await this.app.vault.create(path, body);
    }
    // Register only the verified managed destination, not a guessed alias path.
    this.plugin.workspaceService.personalPaths?.add(actual.tasksPath);
    // Workspace owns the task document format; do not create tasksPath here.
    return actual;
  }
}
module.exports = { MemberFolders, folderPaths, layoutOf, documentPermission, ROOTS, DEFAULT_LAYOUT, MARKER };
// Read at access time: the place follows the vault's store layout.
Object.defineProperty(module.exports, "MAP_ROOT", { get: MAP_ROOT_OF, enumerable: true });
