"use strict";

const { Plugin, ItemView, Notice } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { t, configureI18n, registerCatalogs, language } = require("../../../../orbit-core/runtime/i18n");
const { createLogger } = require("../../../../orbit-core/runtime/diagnostics");
const { frameBatched, wakeDelay } = require("../../../../orbit-core/runtime/schedule");
const { getCapability } = require("../../../../orbit-core/runtime/capabilities");
const { releaseKitStyles } = require("../../../../orbit-core/ui/kit-styles");
const { reviewsApi } = require("../../../../orbit-core/ui/trajectory");
const { rebuildWhenMoved } = require("../../../../orbit-core/runtime/visibility");
const { onQuit } = require("../../../../orbit-core/runtime/quit");
const { reviewState } = require("../../../core/review-state");
const { stateFileOf, inStore } = require("../../../core/store-layout");
const u = require("./ui");
const { tasksPanel } = require("./tasks-panel");
const { whiteboardPanel } = require("./whiteboard-panel");
const { viewOptions, TABS } = require("./view-options");
const { detailPane } = require("./detail-pane");

registerCatalogs([
  () => require("./catalog"),
  () => require("../../../../orbit-core/locales/personal/common"),
  () => require("../../../../orbit-core/locales/personal/board"),
  () => require("../../../../orbit-core/locales/personal/tasks"),
  () => require("../../../../orbit-core/locales/personal/reviews"),
  () => require("../../../../orbit-core/locales/personal/comments"),
  () => require("../../../../orbit-core/locales/personal/ui-dialogs"),
  () => require("../../../../orbit-core/locales/shared/loading"),
]);

const EVTS = [["orbit-personal:changed", "service"], ["orbit-personal:loaded", "service"], ["orbit-workspace:changed", "workspace"],
  ["orbit-reviews:changed", "reviews"], ["orbit-choices:changed", "choices"], ["orbit-personal:comments", "comments"], ["orbit-board-layout:changed",
  "boardLayout"]];
const UNREAD = "Orbit in Obsidian Personal could not read your tasks. Refresh the board and try again.";
let vSeq = 0, pSeq = 0;
const provs = new WeakMap();
const langOf = a => {
  try {
    return getCapability(a, "store")?.preferences?.()?.language || a?.plugins?.plugins?.["orbit-personal"]?.api?.preferences?.().language || "";
  } catch {
    return "";
  } };

class OrbitBoardView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.app = plugin.app || this.app;
    const v = this;
    this.state = {
      filters: {
        query: "" }, get groupBy() {
          return v.opt("groupBy", "tasks");
          }, set groupBy(x) {
            v.setOpt("groupBy", x, "tasks");
            }, get sortBy() {
              return v.opt("sort", "tasks");
              }, set sortBy(x) {
                v.setOpt("sort", x, "tasks");
              } };
    Object.assign(this, { mode: "tasks", folded: new Map(), uid: `ob-${++vSeq}`, pages: new Map(), detail: null, detailSig: "" });
  }
  get layout() { return this.opt("layout", "tasks"); }
  set layout(v) { this.setOpt("layout", v, "tasks"); }
  getViewType() { return u.VIEW_TYPE; }
  getDisplayText() { return t("Orbit Board"); }
  getIcon() { return "kanban-square"; }
  getEphemeralState() {
    const { detail, wb } = this;
    return { ...super.getEphemeralState?.(), orbitBoard: {
      mode: this.mode, query: this.search?.value ?? this.state.filters.query, camera: wb ? { x: wb.x, y: wb.y, zoom: wb.zoom } : null,
      detail: detail && { kind: detail.kind, id: detail.id, d: detail.d, draft: this.form?.draft(Boolean(this.moved)) || null },
    } };
  }
  setEphemeralState(state) {
    super.setEphemeralState?.(state);
    const saved = state?.orbitBoard;
    if (!saved || !this.board || !TABS.some(([id]) => id === saved.mode)) return;
    if (saved.camera) Object.assign(this.wbState(), saved.camera);
    this.setSearch(saved.query);
    this.selectTab(saved.mode);
    if (saved.detail) this.openDet(saved.detail.kind === "task" ? "tasks" : "choices", saved.detail);
  }
  async onOpen() {
    this.containerEl?.onWindowMigrated?.(() => { this.moved = true; });
    rebuildWhenMoved(this);
    const r = this.contentEl;
    r.replaceChildren();
    r.classList.add("orbit-board");
    this.buildHeader(r);
    this.banner = Object.assign(u.el(r, "div", "orbit-ui-banner"), { hidden: true });
    const ws = u.el(r, "div", "ob-ws");
    this.board = u.el(ws, "div", "ob-cols is-scroll");
    this.detailEl = Object.assign(u.el(ws, "aside", "ob-det"), { hidden: true });
    this.unsubscribe = this.plugin.subscribe(() => this.refreshSafely());
    this.watchDay();
    this.renderData();
  }
  watchDay() {
    const doc = this.contentEl.ownerDocument, win = doc.defaultView;
    let shown = u.day(), timer = null;
    const check = () => {
      clearTimeout(timer);
      const now = new Date();
      timer = setTimeout(check, wakeDelay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime(), now.getTime()));
      timer.unref?.();
      if (u.day() !== shown) { shown = u.day(); this.refreshSafely(); }
    };
    doc.addEventListener("visibilitychange", check);
    win?.addEventListener("focus", check);
    this.stopDayWatch = () => {
      clearTimeout(timer);
      doc.removeEventListener("visibilitychange", check);
      win?.removeEventListener("focus", check);
    };
    check();
  }
  async relabel() {
    const kept = this.detail && { ...this.detail, draft: this.form?.draft() || null };
    this.form = this.detail = null;
    this.onClose();
    this.clearChips = null;
    await this.onOpen();
    this.setSearch(this.state.filters.query);
    if (kept) { this.detail = kept; this.renderDetail(true); }
    this.titleEl?.setText?.(this.getDisplayText());
    this.leaf.updateHeader?.();
    }
  applySearch() {
    if (this.search && this.state.filters.query !== this.search.value) {
      this.state.filters.query = this.search.value;
      this.renderData();
    } }
  setSearch(s) { this.state.filters.query = String(s ?? ""); this.searchControl?.set(this.state.filters.query); }
  async exportCanvas() {
    if (this.mode !== "tasks") throw new Error("Choose the Tasks tab to export to Canvas.");
    const ids = this.visibleTasks(this.plugin.snapshot()).map(r => r.id);
    if (!ids.length) throw new Error("No tasks match these filters. Clear the search or the filters.");
    const a = await this.plugin.readyProvider(true), res = await a.workspace.exportCanvas(ids, { title: t("Orbit tasks") });
    const f = this.app.vault.getAbstractFileByPath(res.path);
    if (f) await this.app.workspace.getLeaf("tab").openFile(f);
  }
  refreshSafely(f = false) {
    try {
      this.renderData(f);
      if (this.renderFailed) { this.renderFailed = false; this.showStatus(""); }
    } catch (e) {
      this.renderFailed = true;
      this.rKey = this.frame = "";
      this.plugin.logger?.error?.("board.render-failed", e);
      this.showStatus(t("The board could not be drawn. Refresh it and review the diagnostics."));
    } }
  showStatus(msg, tone = "error") {
    if (!this.banner) return;
    clearTimeout(this.statusTimer);
    this.statusMsg = msg || "";
    this.banner.textContent = this.statusMsg;
    this.banner.hidden = !this.statusMsg;
    this.banner.dataset.tone = tone;
    if (msg && tone !== "error") this.statusTimer = setTimeout(() => { if (this.statusMsg === msg) this.showStatus(""); }, 4000);
  }
  selectTab(m, { reset = false } = {}) {
    if (!TABS.some(([id]) => id === m)) return;
    if (m !== this.mode) {
      this.endVisit(this.mode);
      if (this.detail && this.detail.kind !== (m === "tasks" ? "task" : m === "choices" ? "choice" : "")) this.closeDetail();
    }
    this.mode = m;
    if (reset) this.setSearch("");
    this.renderData();
  }
  onClose() {
    this.leaveDetail();
    clearTimeout(this.statusTimer);
    this.stopDayWatch?.();
    this.wbCleanup();
    this.cleanupReviews?.();
    this.taskList?.dispose();
    this.laneList?.dispose();
    this.taskList = this.laneList = null;
    this.unsubscribe?.();
    if (this.detailOwner) { this.removeChild(this.detailOwner); this.detailOwner = null; }
    this.contentEl.replaceChildren();
  }
  visibleTasks(snap, { display = true } = {}) {
    const f = { ...this.filtersOf("tasks"), query: this.state.filters.query }, td = this.opt("todos", "tasks") === true;
    const sd = Boolean(this.opt("showDone", "tasks")), sc = Boolean(this.opt("showCanceled", "tasks")), slot = display ? "s" : "a";
    const k = JSON.stringify([u.day(), td, sd, sc, this.state.sortBy, this.direction(), f]);
    if (this._vm?.ref !== snap.tasks || this._vm?.k !== k) this._vm = { ref: snap.tasks, k };
    if (this._vm[slot]) return this._vm[slot].slice();
    const hid = new Set(display ? [...(!sd && !(f.status || []).includes("done") ? ["done"] : []), ...(!sc && !(f.status || []).includes("canceled") ? ["canceled"] : [])] : []);
    return (this._vm[slot] = snap.tasks.filter(r => (r.nativeKind === "task" || (td && u.isTodo(r))) && u.matches(r, f) && (r.values.archived
      || !hid.has(r.values.status))).sort(u.compareTasks(this.state.sortBy, r => this.updatedAt(r), this.direction()))).slice();
  }
  updatedAt(r) {
    const v = Date.parse(r.values?.updatedAt || "");
    return Number.isFinite(v) ? v : Number(r.source?.path ? this.app?.vault?.getAbstractFileByPath?.(r.source.path)?.stat?.mtime : 0) || 0;
    }
  renderCounts(snap) {
    const cnt = {
      tasks: () => this.visibleTasks(snap).filter(r => !u.CLOSED.has(r.values.status) && !r.values.archived).length,
        choices: () => this.choiceCount(), reviews: () => this.reviewCount(), comments: () => 0 };
    for (const [tab] of TABS) {
      let n = 0;
      try {
        n = snap.available ? cnt[tab]() : 0;
      } catch {
    } this.tabsControl.setCount(tab, n ? String(n) : "");
    }
  }
  renderData(force = true) {
    const snap = this.plugin.snapshot(), revs = this.plugin.revisions(), m = this.mode;
    const rk = JSON.stringify([m, u.day(), this.state, this.device().tabs[m], this.visits?.get(m), this.detail?.kind, this.detail?.id, snap.canWrite, snap.available, language(), revs]);
    if (!force && rk === this.rKey) return;
    this.rKey = rk;
    const ts = m === "tasks" ? this.visibleTasks(snap) : [];
    this.renderHeader(snap, ts, revs);
    if (!this.plugin.dragged) {
      const ly = this.layout, fr = JSON.stringify([m, ly, this.state.groupBy, this.opt("fields", "tasks"), this.opt("density", m), snap.canWrite, snap.available, language()]);
      const keep = fr === this.frame && snap.available && m === "tasks" && ((["list",
        "table"].includes(ly) && Boolean(this.taskList?.root?.isConnected))
        || (ly === "board" && Boolean(this.laneList?.root === this.board && this.board.classList.contains("is-lanes")))
        || (ly === "whiteboard" && Boolean(this.wb?.viewport?.isConnected)));
      if (!keep) {
        this.wbCleanup?.();
        this.taskList?.dispose();
        this.laneList?.dispose();
        this.taskList = this.laneList = null;
        const stays = !snap.available || m !== this.board.dataset.mode ? [] : m === "comments" ? [...this.board.children] : m === "choices" ? [this.quick] : [];
        for (const n of [...this.board.children]) if (!stays.includes(n)) n.remove();
        this.board.className = "ob-cols is-scroll";
        }
      this.frame = fr;
      this.board.dataset.mode = m;
      if (!snap.available) kit.empty(this.board, { icon: "plug-zap", text: t(snap.reason) });
      else if (m === "reviews") this.renderReviews();
      else if (m === "choices") this.renderChoices();
      else if (m === "comments") this.renderComments();
      else this.renderTasks(ts, snap, revs);
    }
    if (this.detail) this.renderDetail(false);
  }
}

Object.assign(OrbitBoardView.prototype, viewOptions, tasksPanel, whiteboardPanel, detailPane);

class OrbitBoardPlugin extends Plugin {
  async onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-board", build: this.manifest?.version });
    configureI18n(() => langOf(this.app) || this.labelled || "zh-CN");
    Object.assign(this, { active: true, subscribers: new Set(), unsavedLayouts: new Set(), running: new Set(), dragged: null, routeUnsubs: [], reviewSignatures: new Map(),
      serials: Object.fromEntries(EVTS.map(([, s]) => [s, 0])) });
    this.registerView(u.VIEW_TYPE, leaf => new OrbitBoardView(leaf, this));
    for (const [ev, src] of EVTS) this.registerEvent(this.app.workspace.on(ev, detail => { if (src !== "comments" || !detail?.locations) this.changed(src); }));
    for (const ev of ["orbit-language:changed", "orbit-personal:loaded"]) this.registerEvent(this.app.workspace.on(ev, () => {
      if (language() === this.labelled) return;
      this.registerCommands();
      this.changed("service");
      for (const l of this.app.workspace.getLeavesOfType(u.VIEW_TYPE)) if (l.view instanceof OrbitBoardView) void l.view.relabel().catch(() => {});
    }));
    void this.loadProjectRoot();
    try { this.seedReviewSignatures(reviewsApi(this.app)?.list?.() || []); } catch {}
    const mc = this.app.metadataCache, vt = this.app.vault;
    if (mc?.on) this.registerEvent(mc.on("changed", (f, _d, m) => this.reviewPageChanged(f?.path, m?.frontmatter)));
    if (vt?.on) {
      for (const ev of ["create", "modify"]) this.registerEvent(vt.on(ev, f => { if (stateFileOf(f?.path)?.name === "whiteboard") this.changed("boardLayout"); }));
      this.registerEvent(vt.on("delete", f => this.reviewPageChanged(f?.path, null)));
      this.registerEvent(vt.on("rename", (f, prev) => { this.reviewPageChanged(prev, null); this.reviewPageChanged(f?.path, mc?.getFileCache?.(f)?.frontmatter); }));
    }
    this.offQuit = onQuit(this.app, () => Promise.allSettled([this.saveLayouts(), ...this.running]));
    this.registerObsidianProtocolHandler("orbit-board", p => void this.run("Open board", () => {
      if (p.vault && p.vault !== this.app.vault.getName()) throw new Error("This board link belongs to a different vault.");
      return p.task ? this.openTask(p.task) : p.choice ? this.openChoice(p.choice) : p.review ? this.openReviews(p.review) : this.openSection(p.panel || "tasks");
    }));
    this.addRibbonIcon("kanban-square", t("Open Orbit Board"), () => void this.run("Open board", () => this.openBoard()));
    this.registerCommands();
    const rt = u.getRouter(this.app), op = s => this.run("Open board", () => this.openSection(s));
    if (rt) for (const [k, fn] of [["board.openTask", p => this.openTask(p?.id)], ["board.openChoice", p => this.openChoice(p?.id)],
      ["board.openSection", p => this.openSection(p?.section || "tasks")]]) this.routeUnsubs.push(rt.register(k, fn, "orbit-board"));
    this.api = {
      version: 1, open: op, openBoard: op, openSection: op,
      openTask: id => this.run("Open task", () => this.openTask(id)),
      openChoice: id => this.run("Open choice", () => this.openChoice(id)),
      openReviews: p => this.openReviews(p),
      createTask: async v => {
        const a = this.provider();
        if (!this.active || !a) throw new Error(u.NO_API);
        if (!a.ready()) throw new Error(u.STARTING);
        return a.workspace.createTask(v);
        },
    };
  }
  async loadProjectRoot() {
    let root = "";
    try { root = (await this.loadData?.())?.projectRoot; } catch {}
    this.projectRoot = typeof root === "string" ? root.trim().replace(/^\/+|\/+$/g, "") : "";
  }
  onExternalSettingsChange() { return this.loadProjectRoot(); }
  projects() {
    const { vault } = this.app, root = this.projectRoot || "", folder = root ? vault.getAbstractFileByPath(root) : vault.getRoot?.();
    const names = (folder?.children || []).filter(c => Array.isArray(c.children) && !c.name.startsWith(".") && (root || !inStore(c.path))).map(c => c.name);
    return [...new Set([...this.snapshot().tasks.map(r => r.values.project), ...names].filter(Boolean))].sort(u.collator().compare);
  }
  seedReviewSignatures(rows = []) {
    this.reviewSignatures ||= new Map();
    const act = new Set();
    for (const r of rows || []) if (r?.path) { act.add(r.path); this.reviewSignatures.set(r.path, `${r.state}|${r.reviewed || ""}`); }
    for (const p of [...this.reviewSignatures.keys()]) if (!act.has(p)) this.reviewSignatures.delete(p);
  }
  registerCommands() {
    this.labelled = language();
    for (const [id, name, fn] of [
      ["open-board", "Open board", () => this.openBoard()],
      ["new-task", "New task", async () => { await this.readyProvider(true); (await this.openBoard())?.openTaskPane(null, {}); }],
      ["new-choice", "New choice", async () => { (await this.openBoard())?.openChoicePane(null, {}); }],
      ["refresh-board", "Refresh board", async () => { await this.rescanProvider(); this.notify(); }],
    ]) this.addCommand({ id, name: t(name), callback: () => void this.run(name, fn) });
  }
  provider() {
    const a = this.app.plugins?.plugins?.["orbit-personal"]?.api;
    return a?.version === 1 && a.workspace?.version === 1 ? a : null;
    }
  changed(src) {
    if (this.serials && src in this.serials) this.serials[src]++;
    if (src === "service") void this.saveLayouts();
    this.notify();
  }
  saveLayouts() { return this.unsavedLayouts?.size ? Promise.all([...this.unsavedLayouts].map(v => v.wbSave())) : null; }
  revisions() {
    const a = this.provider(), r = { ...this.serials };
    if (a && !provs.has(a)) provs.set(a, ++pSeq);
    r.provider = a ? provs.get(a) : 0;
    try { if (Number.isFinite(a?.workspace?.revision)) r.workspace = `r${a.workspace.revision}`; } catch {}
    for (const k of ["reviews", "choices"]) try { if (a?.[k]?.revision) r[k] = `r${a[k].revision()}`; } catch {}
    return r;
  }
  snapshot() {
    const a = this.provider();
    let k = null;
    try { k = a ? JSON.stringify([this.revisions(), a.ready()]) : null; } catch {}
    if (k && this._sc?.k === k) return this._sc.v;
    const emp = { available: false, canWrite: false, tasks: [], errors: [] };
    let v;
    if (!a) v = { ...emp, reason: u.NO_API };
    else try {
      const ps = (a.errors() || []).map(e => String(e?.message || e)).filter(Boolean);
      if (!a.ready()) v = { ...emp, errors: ps, reason: ps[0] || u.STARTING };
      else { const errs = [...ps, ...(a.workspace.diagnostics || []).map(String)];
      v = {
        available: true, canWrite: !errs.length, tasks: a.list("task"), errors: errs, reason: errs[0] || "" };
        }
    } catch (e) {
      v = { ...emp, reason: UNREAD, errors: [UNREAD] };
      if (this.readFailure !== e?.message) this.logger?.error?.("board.read-failed", e);
      this.readFailure = e?.message;
    }
    if (v.available) this.readFailure = "";
    this._sc = k && v.available ? { k, v } : null;
    return v;
  }
  async readyProvider(write = false, { rescan = false } = {}) {
    if (!this.active) throw new Error("Orbit Board is no longer active. Re-enable it before retrying.");
    const a = this.provider();
    if (!a) throw new Error(u.NO_API);
    await (!rescan && a.settle ? a.settle() : a.refresh());
    if (!this.active || this.provider() !== a) throw new Error("Orbit in Obsidian Personal reloaded during this action. Try again.");
    if (write && !a.ready()) throw new Error(u.STARTING);
    const p = write ? a.errors() || [] : [];
    if (p.length) throw new Error(String(p[0]?.message || p[0]));
    return a;
  }
  rescanProvider() { return this.readyProvider(false, { rescan: true }); }
  subscribe(cb) { this.subscribers.add(cb); return () => this.subscribers.delete(cb); }
  notify() { (this.notifySoon ||= frameBatched(() => { if (this.active) for (const cb of this.subscribers
    || []) try { cb(); } catch (e) { console.error("orbit-board:", e); } }))();
  }
  async run(label, fn, ctrl, view = null) {
    if (ctrl?.dataset.busy === "true") return false;
    const dis = ctrl?.disabled, tg = view || this.app?.workspace?.getActiveViewOfType?.(OrbitBoardView);
    tg?.showStatus?.("");
    if (ctrl) { ctrl.disabled = true; ctrl.dataset.busy = "true"; }
    const work = (async () => fn())();
    this.running?.add(work);
    try { await work; return true; }
    catch (err) {
      const txt = t("{field}: {value}", { field: t(label), value: u.errorText(err, e => this.logger?.error?.("board.action-failed", e, { label })) });
      tg?.showStatus && u.canShow(tg) ? (tg.showStatus(txt), tg.refreshSafely?.(true)) : new Notice(txt);
      return false;
    } finally { this.running?.delete(work); if (ctrl) { ctrl.disabled = dis; delete ctrl.dataset.busy; } this.notify(); }
  }
  async openBoard() {
    let lf = this.app.workspace.getLeavesOfType(u.VIEW_TYPE)[0];
    if (!lf) { lf = this.app.workspace.getLeaf("tab"); await lf.setViewState({ type: u.VIEW_TYPE, active: true }); }
    await this.app.workspace.revealLeaf(lf);
    await lf.loadIfDeferred?.();
    return lf.view?.selectTab ? lf.view : null;
  }
  async openSection(sec = "tasks") {
    const v = await this.openBoard();
    if (!v) return null;
    sec === "whiteboard" ? (v.selectTab("tasks"), v.setLayout("whiteboard")) : v.selectTab(TABS.some(([id]) => id === sec) ? sec : "tasks");
    return v;
  }
  taskLink(id) { return `obsidian://orbit-board?vault=${encodeURIComponent(this.app.vault.getName())}&task=${encodeURIComponent(id)}`; }
  async openReviews(p = "") {
    if (p && (typeof p !== "string" || !/\.md$/i.test(p))) throw new Error("Unsafe note path. Use an existing vault-relative Markdown path.");
    const v = await this.openBoard();
    if (!v) return null;
    if (p) { v.focusReview = p;
    const r = v.reviewRows().find(x => x.path === p);
    if (r && !r.waiting) v.setVisit("reviews", { waiting: false });
    }
    v.selectTab("reviews", { reset: Boolean(p) });
    return v;
  }
  reviewPageChanged(p, fm) {
    if (!p) return;
    let sig = "";
    try { const st = fm ? reviewState(fm) : null; sig = st ? `${st.state}|${st.reviewed || ""}` : ""; } catch {}
    const had = this.reviewSignatures.has(p), prev = this.reviewSignatures.get(p) || "";
    if (sig === prev && (sig || !had)) {
      if (sig || had) return;
      let ls = []; try { ls = reviewsApi(this.app)?.list?.() || []; } catch {}
      if (!ls.some(r => r.path === p)) return;
    }
    sig ? this.reviewSignatures.set(p, sig) : this.reviewSignatures.delete(p);
    clearTimeout(this.reviewTimer);
    this.reviewTimer = setTimeout(() => { if (this.active) this.changed("reviews"); }, 120);
  }
  async openTask(id) {
    const a = await this.readyProvider();
    if (typeof id !== "string" || (a.workspace.has ? !a.workspace.has(id) : !a.get?.("task", id))) throw new Error(u.NO_TASK);
    const v = await this.openBoard();
    v?.openTaskPane(id);
    return v;
  }
  async openChoice(id) { const v = await this.openBoard(); v?.openChoicePane(id || null); return v; }
  async openUnsaved({ kind, id, d, draft }) {
    const v = await this.openBoard(), gone = id && !this.provider()?.get(kind, id);
    if (!v) throw new Error("Board could not be opened.");
    v[kind === "task" ? "openTaskPane" : "openChoicePane"](gone ? null : id, d, gone ? { values: draft.values, base: {} } : draft);
  }
  async openNote(p) {
    const f = typeof p === "string" && /\.md$/i.test(p) ? this.app.vault.getAbstractFileByPath(p) : null;
    if (!f || f.extension?.toLowerCase() !== "md") throw new Error("The linked Markdown note does not exist. No file was created.");
    await this.app.workspace.getLeaf(false).openFile(f);
  }
  onunload() {
    this.active = false; this.notifySoon?.cancel(); clearTimeout(this.reviewTimer);
    for (const v of this.unsavedLayouts || []) clearTimeout(v.wb.timer);
    this.offQuit?.();
    void this.logger?.dispose().catch(() => {});
    for (const off of this.routeUnsubs || []) try { off(); } catch {}
    this.routeUnsubs = []; this.api = undefined; this.dragged = null; this.subscribers?.clear();
    require("../../../../orbit-core/ui/floating").closeOverlays(this);
    releaseKitStyles(this);
  }
}

module.exports = OrbitBoardPlugin;
