"use strict";

const fs = require("node:fs");
const paths = require("node:path");
const { randomUUID } = require("node:crypto");
const { parseYaml } = require("obsidian");
const { rewriteNote, saveOpenNote, OPEN_NOTE_CHANGED, plain } = require("../orbit-core/storage/open-editor");
const { validLogin } = require("../orbit-core/runtime/login");
const { todayIso } = require("../orbit-core/runtime/dates");
const { assertPhysicalPath, splitFrontmatter, hiddenPath } = require("./markdown");
const { place, inStore } = require("./store-layout");
const { MANAGED_NOTICE } = require("./personal-tasks");
const { readDocument } = require("../orbit-core/collab/document-store");
const { serialize, pageProperties } = require("./properties");
const { validateAlias } = require("./people");
const { assertCanEdit } = require("./permissions");
const { t } = require("../orbit-core/runtime/i18n");
const { isIndexCompleteSoon } = require("../orbit-core/runtime/metadata-index");

const DEFAULT_LAYOUT = Object.freeze({ memberRoot: "团队/成员与分工", weeklyFolder: "团队/进展汇报/周报/{name}" });
const KINDS = ["member", "weekly"];
const MAP_ROOT_OF = () => place("memberFolders");
const MARKER = "orbit-member-folder.json";
const TASK = "任务与待办.md", BOARD = "个人看板.md", LINK = `./${TASK}`;
const LEG_LINK = /^(- \[[^\]\r\n]*\]\()任务与待办\.md(\)\r?)$/m;
const dirOf = p => { const i = p.lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); };
const isDir = f => Array.isArray(f?.children);
const safeDir = p => typeof p === "string" && p.length > 0 && p.length <= 512 && !/[\\:*?"<>|\u0000-\u001f]/.test(p)
  && p.split("/").every(s => s && s === s.trim() && s !== "." && s !== ".." && s[0] !== ".");
const kOf = v => String(v).normalize("NFKC").toLowerCase();
const under = (p, f) => { const a = kOf(String(f).replace(/\/+$/, "")), b = kOf(String(p).replace(/\/+$/, "")); return Boolean(a) && (b === a || b.startsWith(`${a}/`)); };
const die = (m, code) => { throw Object.assign(new Error(m), code && { code }); };
const isBoard = (s, tok, l) => {
  const fm = splitFrontmatter(s, parseYaml).properties;
  return Object.hasOwn(fm || {}, "orbit_folder_token") || Object.hasOwn(fm || {}, "orbit_member")
    ? fm.orbit_folder_token === tok && fm.orbit_member === l : typeof s === "string" && s.includes(MANAGED_NOTICE);
};
const E = {
  map: () => t("Invalid member-folder ownership map. Preserve it and review before retrying."),
  chg: () => t("Member-folder ownership changed. Refresh before retrying."),
  own: p => t("Folder ownership cannot be proved. Existing handwritten folders are never adopted: {path}", { path: p }),
  links: () => t("Enable Automatically update internal links in Obsidian before renaming member folders."),
  unsaved: () => t("Save unsaved Markdown editors before renaming member folders."),
  exists: p => t("The destination already exists; no folder was renamed: {path}", { path: p }),
};

function layoutOf(s) {
  const memberRoot = safeDir(s?.memberRoot) ? s.memberRoot : DEFAULT_LAYOUT.memberRoot;
  const pat = typeof s?.weeklyFolder === "string" ? s.weeklyFolder : "";
  const ex = pat.replaceAll("{member}", `${memberRoot}/a (@a)`).replaceAll("{name}", "a (@a)");
  return { memberRoot, weeklyFolder: /\{(?:member|name)\}/.test(pat) && safeDir(ex) && ex !== `${memberRoot}/a (@a)` ? pat : DEFAULT_LAYOUT.weeklyFolder };
}
function folderPaths(l, lbl, lay = DEFAULT_LAYOUT) {
  const n = `${lbl} (@${l})`, { memberRoot, weeklyFolder: pat } = layoutOf(lay), mf = `${memberRoot}/${n}`;
  return { memberFolder: mf, weeklyFolder: pat.replaceAll("{member}", mf).replaceAll("{name}", n), tasksPath: `${mf}/${TASK}`, boardPath: `${mf}/${BOARD}` };
}

class MemberFolders {
  constructor(plugin) {
    Object.assign(this, { plugin, app: plugin.app, q: Promise.resolve(), ep: 0, refs: [] });
    const mc = this.app?.metadataCache;
    if (typeof mc?.on === "function") for (const ev of ["resolved", "changed"]) this.refs.push(mc.on(ev, () => { this.ep++; }));
  }
  dispose() { this.refs.splice(0).forEach(r => this.app?.metadataCache?.offref?.(r)); }
  paths(l, lbl) { return folderPaths(l, lbl, layoutOf(this.plugin.settings)); }
  ensure(l) { const p = this.q.then(() => this.ensureNow(l)); this.q = p.catch(() => {}); return p; }
  actor() {
    this.plugin.assertActive();
    this.plugin.workspaceService.assertWrite();
    const a = this.plugin.getActor();
    if (!validLogin(a)) die(t("Refresh your own Git identity before managing member folders."));
    return a;
  }
  excl() { return [...(this.plugin.workspaceService.scope?.excludedFolders || []), ...(this.plugin.settings?.excludedFolders || [])]; }
  assertActor(a) { if (this.actor() !== a) die(t("Identity changed before the member-folder operation.")); }
  guard(a, p, file = false) {
    this.assertActor(a);
    this.checkPath(p, file);
  }
  checkPath(p, file = false) {
    this.plugin.validateNotePath(file ? (/\.md$/i.test(p) ? p : `${p}.md`) : `${p}/orbit-check.md`);
    if (!inStore(p) && (this.app.metadataCache?.isUserIgnored?.(p) || this.excl().some(f => under(p, f)))) {
      die(t("A member-folder path is excluded by the shared scope: {path}", { path: p }));
    }
    const b = this.app.vault.adapter.getBasePath?.();
    assertPhysicalPath(b, p);
    if (b && fs.existsSync(b)) {
      let c = b;
      for (const s of p.split("/")) {
        c = paths.join(c, s);
        try { if (fs.lstatSync(c).isSymbolicLink()) die(t("Member-folder operations refuse symbolic links: {path}", { path: p })); }
        catch (e) { if (e.code !== "ENOENT") throw e; }
      }
    }
  }
  checkFile(a, p) { this.guard(a, p, true); }
  exclusion(l, lbl) {
    const ps = this.paths(l, lbl), rs = this.excl();
    for (const p of [ps.memberFolder, ps.tasksPath, ps.boardPath]) {
      const r = rs.find(f => under(p, f));
      if (r) return r;
      if (this.app.metadataCache?.isUserIgnored?.(p)) return p;
    }
    return "";
  }
  member(l, lbl) {
    const r = this.plugin.journal.get("member", l);
    if (r && Object.keys(r.conflicts || {}).length) die(t("Resolve member-card conflicts before managing folders."));
    const ms = this.plugin.getMembers(), m = ms.find(i => i.id === l);
    if (!validLogin(l) || !m) die(t("Select a registered member."), "INVALID_ARGUMENT");
    return validateAlias(lbl ?? m.label ?? l, l, ms);
  }
  async lookup(p) {
    const v = this.app.vault, f = v.getAbstractFileByPath(p), pp = dirOf(p), par = pp ? v.getAbstractFileByPath(pp) : v.getRoot?.();
    const h = par?.children?.find(c => kOf(c.path) === kOf(p) && c.path !== p);
    if (h) die(t("A case-insensitive or Unicode-equivalent path already exists: {path}", { path: h.path }));
    if (!f && await v.adapter.exists(p)) die(t("A path exists on disk but is not safely indexed by Obsidian: {path}", { path: p }));
    return f;
  }
  async ensureParents(a, p) {
    let c = "";
    for (const s of p.split("/")) {
      c = c ? `${c}/${s}` : s;
      this.guard(a, c);
      const f = await this.lookup(c);
      if (f && !isDir(f)) die(t("A file blocks the member-folder path: {path}", { path: c }));
      if (!f) { this.guard(a, c); await this.app.vault.createFolder(c); }
    }
  }
  async readMap(a, l) {
    this.assertActor(a);
    return this.bindingMap(l);
  }
  async bindingMap(l) {
    const p = `${MAP_ROOT_OF()}/${l}.json`;
    this.checkPath(p, true);
    const f = await this.lookup(p);
    if (!f) return { path: p, file: null, raw: "", map: null };
    if (isDir(f)) die(E.map());
    const raw = await this.app.vault.read(f);
    let m;
    try { m = JSON.parse(raw); } catch { die(E.map()); }
    const ok = x => safeDir(x) && x.split("/").some(s => s.endsWith(` (@${l})`));
    const badK = k => { const e = m.folders[k]; return !e || (e.path !== "" && !ok(e.path)) || (e.pending && (e.pending.from !== e.path || !ok(e.pending.to))); };
    if (m?.schema !== 1 || m.login !== l || !/^[a-f0-9-]{36}$/.test(m.token || "") || !m.folders || KINDS.some(badK)) die(E.map());
    return { path: p, file: f, raw, map: m };
  }
  sameMap(st, prev) { return st.file && st.file.path === st.path && this.app.vault.getAbstractFileByPath(st.path) === st.file && prev === st.raw; }
  async save(a, st) {
    const raw = `${JSON.stringify(st.map, null, 2)}\n`, v = this.app.vault;
    this.guard(a, st.path, true);
    if (!st.file) {
      await this.ensureParents(a, MAP_ROOT_OF());
      if (await this.lookup(st.path)) die(E.chg());
      this.guard(a, st.path, true);
      st.file = await v.create(st.path, raw);
    } else await v.process(st.file, prev => { this.guard(a, st.path, true); if (!this.sameMap(st, prev)) die(E.chg()); return raw; });
    st.raw = raw;
  }
  async assertMap(a, st) {
    this.guard(a, st.path, true);
    if (!st.file || !this.sameMap(st, await this.app.vault.read(st.file))) die(E.chg());
    this.guard(a, st.path, true);
  }
  async mkOk(mk, m, k) {
    if (!mk || isDir(mk)) return false;
    try { const d = JSON.parse(await this.app.vault.read(mk)); return d?.schema === 1 && d.login === m.login && d.token === m.token && d.kind === k; } catch { return false; }
  }
  async owned(a, p, m, k) {
    this.guard(a, p);
    const f = await this.lookup(p);
    if (!isDir(f)) die(t("Managed member folder is missing or was replaced: {path}", { path: p }));
    const mp = `${p}/${MARKER}`;
    this.guard(a, mp, true);
    if (!await this.mkOk(await this.lookup(mp), m, k)) die(E.own(p));
    return f;
  }
  async bound(p, m, k) {
    if (hiddenPath(p) || inStore(p)) return false;
    try {
      const v = this.app.vault, marker = `${p}/${MARKER}`;
      this.checkPath(p);
      this.checkPath(marker, true);
      return Boolean(isDir(v.getAbstractFileByPath(p)) && await this.mkOk(v.getAbstractFileByPath(marker), m, k));
    } catch { return false; }
  }
  syncT(fr, to) {
    const ws = this.plugin.workspaceService;
    if (fr) ws.personalPaths?.delete(`${fr}/${TASK}`);
    ws.personalPaths?.add(`${to}/${TASK}`);
    if (fr) ws.schedule?.();
  }
  async boundPath(st, k) {
    const e = st.map?.folders?.[k];
    if (!e?.path || e.pending) return "";
    if (await this.bound(e.path, st.map, k)) return e.path;
    const fd = [];
    for (const f of this.app.vault.getFiles?.() || []) {
      if (f.name !== MARKER || hiddenPath(f.path)) continue;
      const d = dirOf(f.path);
      if (d && await this.bound(d, st.map, k)) fd.push(d);
    }
    if (fd.length > 1) die(t("Two folders carry the same member-folder binding. Preserve both and resolve ownership before retrying."));
    return fd[0] || "";
  }
  async taskFile(login) {
    if (!validLogin(login)) return null;
    const st = await this.bindingMap(login), folder = await this.boundPath(st, "member");
    if (!folder) return null;
    const p = `${folder}/${TASK}`;
    try { this.checkPath(p, true); } catch { return null; }
    const file = this.app.vault.getAbstractFileByPath(p);
    return file?.extension === "md" ? file : null;
  }
  async locate(a, st, k) {
    const folder = await this.boundPath(st, k), e = st.map?.folders?.[k];
    if (!folder || folder === e.path) return;
    await this.owned(a, folder, st.map, k);
    const bef = e.path;
    e.path = folder;
    await this.save(a, st);
    if (k === "member") this.syncT(bef, folder);
  }
  tOf(k, e, des, lbl, l, actor) {
    if (!e?.path) return des[`${k}Folder`];
    if (actor !== l) return e.path;
    const pp = dirOf(e.path), n = e.path.slice(pp ? pp.length + 1 : 0);
    const next = `${lbl} (@${l})`;
    if (!n.endsWith(` (@${l})`) || kOf(next) === kOf(n)) return e.path;
    return pp ? `${pp}/${next}` : next;
  }
  async settleEds(a) {
    const ws = this.app.workspace, v = this.app.vault;
    const eds = () => {
      const r = [];
      if (typeof ws.iterateAllLeaves === "function") ws.iterateAllLeaves(l => { r.push(l); });
      else if (v.adapter.getBasePath?.()) die(t("Obsidian's open-file state is unavailable. Close files and reload before renaming folders."));
      else r.push(...(ws.getLeavesOfType?.("markdown") || []));
      return r.map(l => l.view).filter(x => x?.file?.extension === "md" && (x.getViewData || x.editor?.getValue));
    };
    const text = view => plain(typeof view.getViewData === "function" ? view.getViewData() : view.editor.getValue());
    const sn = new Map();
    let saved = false;
    for (const view of eds()) {
      const file = view.file;
      try { this.guard(a, file.path, true); } catch (e) { if (this.plugin.getActor() !== a) throw e; continue; }
      let raw = plain(await v.read(file));
      if (view.saving || text(view) !== raw) {
        if (!ws.getLeavesOfType) die(E.unsaved());
        const result = await saveOpenNote(this.app, file);
        if (result === "changed") die(t(OPEN_NOTE_CHANGED));
        if (result === "saved") saved = true;
        raw = plain(await v.read(file));
      }
      if (text(view) !== raw) die(E.unsaved());
      sn.set(file, raw);
    }
    if (saved) throw Object.assign(new Error(t("Open notes were saved first; the folder rename continues automatically.")), { retryAfter: 2000 });
    return () => { for (const view of eds()) if (sn.has(view.file) && text(view) !== sn.get(view.file)) die(E.unsaved()); };
  }
  async renameStatic(a, fr, to, m, k) {
    if (a !== m.login) die(t("Only the member can rename their managed folders after an alias change."));
    this.guard(a, to);
    const f = await this.owned(a, fr, m, k);
    if (await this.lookup(to)) die(E.exists(to));
    return f;
  }
  async renamePreflight(a, fr, to, m, k) {
    const v = this.app.vault, mc = this.app.metadataCache;
    const folder = await this.renameStatic(a, fr, to, m, k);
    if (v.getConfig?.("alwaysUpdateLinks") !== true || typeof this.app.fileManager?.renameFile !== "function") die(E.links());
    let cnt = 0;
    const vis = n => {
      if (++cnt > 5000) die(t("The managed folder is too large for a safe automatic rename. Review it manually."));
      this.guard(a, n.path, !isDir(n));
      for (const c of n.children || []) if (!hiddenPath(c.path)) vis(c);
    };
    vis(folder);
    const chkE = await this.settleEds(a);
    if (!await isIndexCompleteSoon(this.app)) die(t("Obsidian's link index is unavailable. Wait for indexing before renaming folders."));
    const links = mc.resolvedLinks, ep = this.ep;
    for (const [p, ts] of Object.entries(links)) if (!hiddenPath(p) && Object.keys(ts || {}).some(x => under(x, fr))) {
      this.guard(a, p, true);
      const f = await this.lookup(p);
      if (!f) die(t("A linking note is unavailable: {path}", { path: p }));
      assertCanEdit(readDocument(this.app, f.path, mc?.getFileCache?.(f)?.frontmatter || splitFrontmatter(await v.read(f), parseYaml).properties), a);
    }
    const assertCurrent = () => {
      this.guard(a, fr);
      this.guard(a, to);
      chkE();
      if (v.getConfig?.("alwaysUpdateLinks") !== true) die(E.links());
      if (this.ep !== ep || mc.resolvedLinks !== links || folder.path !== fr || v.getAbstractFileByPath(fr) !== folder || v.getAbstractFileByPath(to)) die(E.chg());
      cnt = 0;
      vis(folder);
    };
    assertCurrent();
    return { folder, assertCurrent, from: fr, to };
  }
  async preflightAlias(l, lbl, { live = true } = {}) {
    const a = this.actor();
    if (a !== l) die(t("You can edit only your own member card."));
    const al = validateAlias(lbl, l, this.plugin.getMembers()), des = this.paths(l, al), st = await this.readMap(a, l);
    for (const k of KINDS) {
      if (live) await this.locate(a, st, k);
      const e = st.map?.folders[k], tgt = this.tOf(k, e, des, al, l, a);
      this.guard(a, tgt);
      if (e?.pending) die(t("A member-folder operation is unfinished. Retry folder setup before changing the alias again."));
      if (e?.path && e.path !== tgt) await (live ? this.renamePreflight : this.renameStatic).call(this, a, e.path, tgt, st.map, k);
      else if (e?.path) await this.owned(a, e.path, st.map, k);
      else if (await this.lookup(tgt)) die(E.own(tgt));
    }
  }
  async recover(a, st, k, pre = null) {
    const e = st.map.folders[k], p = e.pending, v = this.app.vault;
    if (!p) return;
    this.guard(a, p.to);
    const tgt = await this.lookup(p.to);
    if (!p.from) {
      if (!tgt) {
        await this.ensureParents(a, dirOf(p.to));
        await this.assertMap(a, st);
        this.guard(a, p.to);
        await v.createFolder(p.to);
        const mp = `${p.to}/${MARKER}`;
        this.guard(a, mp, true);
        await v.create(mp, `${JSON.stringify({ schema: 1, login: st.map.login, token: st.map.token, kind: k }, null, 2)}\n`);
      }
    } else {
      this.guard(a, p.from);
      const src = await this.lookup(p.from);
      if (src && tgt) die(t("Both old and new member folders exist. Preserve both and resolve ownership before retrying."));
      if (src) {
        const { folder, assertCurrent } = pre?.from === p.from && pre?.to === p.to ? pre : await this.renamePreflight(a, p.from, p.to, st.map, k);
        await this.assertMap(a, st);
        if (await this.lookup(p.to)) die(E.exists(p.to));
        assertCurrent();
        await this.app.fileManager.renameFile(folder, p.to);
      } else if (!tgt) die(t("Both managed folder locations are missing. Preserve the ownership map and review manually."));
    }
    await this.owned(a, p.to, st.map, k);
    e.path = p.to;
    e.pending = null;
    await this.save(a, st);
    if (k === "member") this.syncT(p.from, p.to);
  }
  async ensureNow(l) {
    this.renaming = false;
    const a = this.actor(), lbl = this.member(l), des = this.paths(l, lbl), st = await this.readMap(a, l), pre = new Map();
    if (a !== l && KINDS.some(k => st.map?.folders[k].pending?.from)) die(t("Only the member can rename their managed folders after an alias change."));
    for (const k of KINDS) await this.locate(a, st, k);
    const tgtOf = k => this.tOf(k, st.map?.folders[k], des, lbl, l, a);
    this.renaming = KINDS.some(k => { const e = st.map?.folders[k]; return Boolean(e?.pending?.from || (e?.path && e.path !== tgtOf(k))); });
    for (const k of KINDS) {
      const tgt = tgtOf(k), e = st.map?.folders[k];
      this.guard(a, tgt);
      if (!e?.path && !e?.pending && await this.lookup(tgt)) die(E.own(tgt));
      if (e?.path && !e.pending && e.path !== tgt) pre.set(k, await this.renamePreflight(a, e.path, tgt, st.map, k));
    }
    if (!st.map) {
      st.map = { schema: 1, login: l, token: randomUUID(), folders: { member: { path: "", pending: null }, weekly: { path: "", pending: null } } };
      await this.save(a, st);
    }
    for (const k of KINDS) {
      if (st.map.folders[k].pending) await this.recover(a, st, k);
      await this.locate(a, st, k);
      const e = st.map.folders[k], tgt = tgtOf(k);
      if (e.path !== tgt) { e.pending = { from: e.path, to: tgt }; await this.save(a, st); await this.recover(a, st, k, pre.get(k)); }
      else await this.owned(a, tgt, st.map, k);
    }
    await this.assertMap(a, st);
    const mf = st.map.folders.member.path, act = { memberFolder: mf, weeklyFolder: st.map.folders.weekly.path, tasksPath: `${mf}/${TASK}`, boardPath: `${mf}/${BOARD}` };
    const bp = act.boardPath, v = this.app.vault;
    this.guard(a, act.tasksPath, true);
    this.guard(a, bp, true);
    const b = await this.lookup(bp);
    if (b) {
      const s = await v.read(b);
      if (!isBoard(s, st.map.token, l)) die(t("The personal board path contains an unmanaged document. Nothing was overwritten: {path}", { path: bp }));
      await this.upBoard(a, b, s);
    } else {
      const url = `obsidian://orbit-board?vault=${encodeURIComponent(v.getName())}&member=${encodeURIComponent(l)}&panel=tasks`, d = todayIso();
      const props = serialize({ added: d, updated: d, ...pageProperties(l), Types: ["Board"] });
      this.guard(a, bp, true);
      await v.create(bp, `${props}\n${MANAGED_NOTICE}\n\n# ${t("Personal board")}\n\n- [${t("Open personal tasks")}](${url})\n- [${t("Tasks and todos")}](${LINK})\n`);
    }
    this.plugin.workspaceService.personalPaths?.add(act.tasksPath);
    return act;
  }
  async upBoard(a, b, s) {
    if (!LEG_LINK.test(s)) return false;
    const v = this.plugin.access?.can?.("edit", b.path, { actor: a });
    if (v && v.ok === false && v.enforced) return false;
    this.guard(a, b.path, true);
    await rewriteNote(this.app, b, c => c.replace(LEG_LINK, `$1${LINK}$2`));
    return true;
  }
  async relocateMembers(a) {
    const res = { relocated: 0, upgraded: 0, failed: 0 }, v = this.app.vault;
    if (this.actor() !== a || !this.plugin.isAdmin?.(a)) return res;
    const ls = (v.getAbstractFileByPath(MAP_ROOT_OF())?.children || []).map(f => f.name)
      .filter(n => /\.json$/i.test(n)).map(n => n.slice(0, -5)).filter(l => validLogin(l) && l !== a);
    for (const l of ls) try {
      const st = await this.readMap(a, l);
      if (!st.map) continue;
      const sn = () => KINDS.map(k => st.map.folders[k].path).join("\n"), bef = sn();
      for (const k of KINDS) await this.locate(a, st, k);
      if (sn() !== bef) res.relocated++;
      const f = st.map.folders.member, b = f.path && !f.pending ? v.getAbstractFileByPath(`${f.path}/${BOARD}`) : null;
      if (b && !isDir(b)) {
        const s = await v.read(b);
        if (isBoard(s, st.map.token, l) && await this.upBoard(a, b, s)) res.upgraded++;
      }
    } catch { res.failed++; }
    return res;
  }
}

module.exports = { MemberFolders, folderPaths, layoutOf, DEFAULT_LAYOUT, MARKER };
Object.defineProperty(module.exports, "MAP_ROOT", { get: MAP_ROOT_OF, enumerable: true });
