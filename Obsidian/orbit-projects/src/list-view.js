"use strict";

const { t, language } = require("../../orbit-core/runtime/i18n");
const kit = require("../../orbit-core/collab/ui-kit");
const controls = require("../../orbit-core/ui/controls");
const { keyedList } = require("../../orbit-core/ui/keyed-list");
const { rowNav } = require("../../orbit-core/ui/row-nav");
const { isBusyPhase } = require("../../orbit-core/ui/load-state");
const { loadSurface, runBusy } = require("../../orbit-core/ui/loading");
const { diffBarWidget } = require("../../orbit-core/projects/widgets");
const parts = require("./view-parts");

const LIST_PAGE_ROWS = 30, LIST_FIRST_PAINT_ROWS = 24, LIST_SKELETON_ROWS = 8, PULL_STATE_ROWS = 100, REVALIDATE_AFTER_MS = 30000;

function actionButton(parent, icon, label, action, onClick) {
  const c = kit.iconButton(parent, { icon, label, size: "small", onClick });
  c.dataset.action = action;
  return c;
}

class ListPanel {
  constructor(view, kind, parent) {
    this.view = view; this.kind = kind; this.requestedKey = ""; this.loadKey = ""; this.memo = null; this.disposed = false; this.clocks = new WeakMap();
    this.el = kit.el(parent, "div", "orbit-projects-list");
    this.el.dataset.list = kind;
    const doc = this.el.ownerDocument;
    this.holder = doc.createElement("div");
    this.load = parts.makeLoader(view, doc.defaultView);
    this.surface = loadSurface(this.el, {
      skeleton: { shape: "rows", count: LIST_SKELETON_ROWS },
      render: (_, models) => { void this.rows.set(models); },
      renderEmpty: h => this.renderEmpty(h),
      renderError: (h, e, o) => this.renderError(h, e, o),
      label: t("Loading…"),
      retry: () => this.loadNow({ force: true }),
    });
    this.rowsEl = kit.rows(this.surface.content);
    this.rowsEl.classList.add("orbit-projects-rows");
    this.rows = keyedList(this.rowsEl, {
      key: m => m.key, sig: m => m.sig,
      create: m => (this.kind === "published" ? this.publishedRow(m.row) : this.itemRow(m.entity)),
      discard: n => this.clocks.get(n)?.stop(),
      keep: 0, firstPaint: LIST_FIRST_PAINT_ROWS, more: { root: view.bodyEl, page: LIST_PAGE_ROWS },
    });
    this.nav = rowNav(this.rowsEl, { rowSelector: ".orbit-projects-row" });
  }

  query() { const p = this.view.current(); return p && this.kind !== "published" ? { repo: p.repo, kind: this.kind, state: this.view.view.state } : null; }
  key() { const p = this.view.current(); return !p ? "" : this.kind === "published" ? `${p.id}|published` : `${p.repo.toLowerCase()}|${this.kind}|${this.view.view.state}`; }
  stored() {
    if (this.kind === "published") {
      const p = this.view.current(), pub = this.view.published;
      return { items: p && pub?.project === p.id ? pub.rows : null, loading: false, complete: true, fetchedAt: pub?.at || 0 };
    }
    const q = this.query();
    return q ? this.view.data().list(q) : null;
  }
  filters() { return { scope: this.kind === "published" ? "everyone" : this.view.view.scope, words: parts.filterWords(this.view.view.filter), viewer: this.view.viewer() }; }

  models(items) {
    if (!Array.isArray(items)) return null;
    const { scope, words, viewer } = this.filters();
    const drawing = `${this.kind}|${parts.webBase(this.view.plugin.settings.apiBase)}|${viewer.toLowerCase()}|${this.view.plugin.canCreateTask() ? 1 : 0}|${language()}`;
    const ctx = `${drawing}|${scope}|${words.join(" ")}`;
    if (this.memo && this.memo.items === items && this.memo.context === ctx) return this.memo.models;
    const models = [];
    for (const item of items) {
      if (this.kind === "published") {
        if (words.length && !parts.matchesWords(`${item.file.basename} ${item.info.repo}:${item.info.path}`.toLowerCase(), words)) continue;
        models.push({ key: item.file.path, sig: `${drawing}\u0000${item.info.hash}|${item.info.pr}|${item.changed ? 1 : 0}|${item.open ? 1 : 0}|${item.file.basename}`, row: item });
      } else {
        if (scope === "mine" && !parts.involves(item, viewer)) continue;
        if (words.length && !parts.matchesWords(parts.searchTextOf(item), words)) continue;
        models.push({ key: String(item.number), sig: `${drawing}\u0000${parts.rowSignature(item)}`, entity: item });
      }
    }
    this.memo = { items, context: ctx, models };
    return models;
  }

  snapshot() {
    const stored = this.stored(), models = this.models(stored?.items ?? null), own = this.loadKey && this.loadKey === this.key() ? this.load.snapshot : null;
    const busy = Boolean(own && isBusyPhase(own.phase)) || Boolean(stored?.loading), error = own?.phase === "error" && !own.quiet ? own.error : null, inc = busy && !stored?.complete;
    const phase = !models ? (busy ? "loading" : error ? "error" : "idle") : !models.length ? (inc ? "loading" : error ? "error" : "empty") : busy ? (inc ? "loading" : "refreshing") : error ? "error" : "ready";
    return { phase, value: models && (models.length || phase === "empty") ? models : null, error, progress: own?.progress ?? null, requestId: own?.requestId ?? 0, quiet: Boolean(own?.quiet), at: Date.now() };
  }

  status() {
    const stored = this.stored(), own = this.loadKey && this.loadKey === this.key() ? this.load.snapshot : null;
    return { busy: Boolean(own && isBusyPhase(own.phase) && !own.quiet) || Boolean(stored?.loading && !stored?.items), error: own?.phase === "error" && !own.quiet ? own.error : null, fetchedAt: stored?.fetchedAt || 0 };
  }

  update() {
    if (this.disposed) return;
    const key = this.key();
    if (key && this.requestedKey !== key && this.view.shownNow()) {
      const known = this.view.loadedKeys.has(key);
      this.requestedKey = key;
      const at = this.stored()?.fetchedAt || 0;
      if (!known || !at || Date.now() - at >= REVALIDATE_AFTER_MS) void this.loadNow();
    }
    this.surface.update(this.snapshot());
  }

  loadNow({ quiet = false, force = false } = {}) {
    const project = this.disposed ? null : this.view.current();
    if (!project || (quiet && !Array.isArray(this.stored()?.items))) return Promise.resolve(null);
    const key = this.key(), data = this.view.data();
    this.loadKey = this.requestedKey = key;
    this.view.loadedKeys.add(key);
    if (this.kind === "published") {
      return this.load.request(async () => {
        await this.view.loadPublished(project);
        void data.loadList({ repo: project.repo, kind: "pulls", state: "open" }, { background: true }).catch(() => null);
        return this.view.published;
      }, { quiet, coalesce: quiet });
    }
    const q = this.query();
    return this.load.request(async ({ signal, progress }) => {
      if (force) await data.client({ force: true });
      const shown = await data.loadList(q, { signal, background: quiet, onChunk: (_, step) => progress({ done: step.done, total: step.total }) });
      if (q.kind === "pulls") {
        const nums = (shown?.items || []).filter(e => e.kind === "pull" && e.state === "open").slice(0, PULL_STATE_ROWS).map(e => e.number);
        if (nums.length) void data.pullStates({ repo: q.repo, numbers: nums }, { background: quiet }).catch(e => { this.view.plugin.logger?.warn?.("projects.states-failed", { code: e?.code || e?.name || "error" }); });
      }
      return shown;
    }, { quiet, coalesce: quiet });
  }

  show(shown) { this.el.hidden = !shown; }

  renderEmpty(host) {
    const view = this.view, { scope, words } = this.filters();
    if (words.length) parts.markAction(kit.empty(host, { icon: "search-x", text: t("Nothing matches the filter."), action: { label: t("Clear the filter"), onClick: () => view.setFilter("", { input: true }) } }), "clear-filter");
    else if (this.kind === "published") kit.empty(host, { icon: "upload", text: t("No page of this project is published yet.") });
    else if (scope === "mine") parts.markAction(kit.empty(host, { icon: "user-round-check", text: this.kind === "pulls" ? t("No pull request here involves you.") : t("No issue here involves you."), action: { label: t("See everyone's"), onClick: () => view.pick({ scope: "everyone" }) } }), "everyone");
    else kit.empty(host, { icon: this.kind === "pulls" ? "git-pull-request" : "circle-dot", text: t("Nothing here.") });
  }

  renderError(host, error, { kept }) {
    const view = this.view, problem = view.plugin.connection?.problem?.();
    const text = error?.code === "not-connected" && problem?.message ? problem.message : parts.errorText(error);
    const reconnect = ["not-connected", "auth", "identity-required", "actor-mismatch", "no-credential"].includes(error?.code);
    if (kept) {
      const actions = [{ label: t("Retry"), icon: "rotate-cw", action: "retry", onClick: e => { void runBusy(e.currentTarget || null, () => this.loadNow({ force: true })); } }];
      if (reconnect) actions.push({ label: t("Connect GitHub…"), action: "connect", onClick: () => view.plugin.openConnect() });
      controls.banner(host, { tone: "warning", text, actions, live: true });
      return;
    }
    const state = controls.errorState(host, { title: text, retry: () => { void runBusy(state.el.querySelector('[data-action="retry"]'), () => this.loadNow({ force: true })); }, announce: true });
    if (reconnect) kit.button(state.el, { label: t("Connect GitHub…"), size: "small", onClick: () => view.plugin.openConnect() }).dataset.action = "connect";
  }

  itemRow(e) {
    const view = this.view, plugin = view.plugin, row = kit.row(this.holder, { onOpen: () => view.openItem(e.number) });
    row.classList.add("orbit-projects-row");
    Object.assign(row.dataset, { number: String(e.number), kind: e.kind, state: parts.stateOf(e) });
    controls.kind(kit.cell(row, "mod-icon orbit-projects-state"), parts.stateKindOf(e));
    const title = kit.cell(row, "mod-title orbit-projects-title op-row-t");
    title.title = e.title;
    kit.el(title, "span", "orbit-projects-title-text op-trunc op-fw", e.title);
    kit.el(title, "span", "orbit-projects-number op-num", `#${e.number}`);
    for (const l of (e.labels || []).slice(0, parts.MAX_ROW_LABELS)) controls.chip(title, { text: l.name, hex: l.color, size: "s" });
    if (this.kind === "pulls") {
      const chip = parts.reviewChipOf(e, view.viewer()), revCell = kit.cell(row, "mod-chips orbit-projects-review");
      if (chip) controls.chip(revCell, chip);
      const diffCell = kit.cell(row, "mod-meta op-hm");
      if (Number(e.additions) || Number(e.deletions)) diffBarWidget(diffCell, e, () => view.openItem(e.number));
      const checks = kit.cell(row, "mod-icon orbit-projects-checks op-meta-i op-num"), mark = parts.checksKindOf(e.checks);
      if (mark) {
        controls.kind(checks, mark);
        checks.dataset.checks = e.checks.state;
        checks.title = parts.checksNote(e.checks);
        if (e.checks.total) kit.el(checks, "span", "op-rev", `${e.checks.passed || 0}/${e.checks.total}`);
      }
    }
    const comments = kit.cell(row, "mod-num orbit-projects-comments op-hm", e.comments ? String(e.comments) : "");
    if (e.comments) comments.title = t("{count} comments", { count: e.comments });
    const people = kit.cell(row, "mod-icon orbit-projects-people op-hm");
    for (const login of parts.peopleOf(e)) parts.person(plugin, people, login);
    const updated = kit.cell(row, "mod-num orbit-projects-updated op-hs");
    if (e.updatedAt) updated.title = new Date(e.updatedAt).toLocaleString();
    this.clocks.set(row, controls.liveTime(updated, e.updatedAt));
    const actions = kit.cell(row, "mod-actions"), url = parts.itemUrl(e, plugin.settings.apiBase);
    if (plugin.canCreateTask()) actionButton(actions, "list-plus", t("Create a task"), "task", () => view.createTask(e));
    actionButton(actions, "link", t("Copy link"), "copy", () => view.copyLink(url));
    actionButton(actions, "external-link", t("Open on GitHub"), "github", () => view.openExternal(url));
    return row;
  }

  publishedRow({ file, info, changed, open }) {
    const view = this.view, row = kit.row(this.holder, { onOpen: () => view.openNote(file) });
    row.classList.add("orbit-projects-row");
    Object.assign(row.dataset, { kind: "published", pull: String(info.pr), path: file.path });
    controls.kind(kit.cell(row, "mod-icon orbit-projects-state"), { icon: "file-up", tone: "gray" });
    kit.cell(row, "mod-title orbit-projects-title op-trunc", file.basename).title = file.path;
    kit.cell(row, "mod-meta orbit-projects-path op-hm", `${info.repo}:${info.path}`);
    kit.cell(row, "mod-num orbit-projects-pull op-hs", `#${info.pr}`);
    const sync = kit.cell(row, "mod-chips orbit-projects-sync");
    controls.chip(sync, { text: changed ? t("Changed since publishing") : t("In step"), tone: changed ? "orange" : "green" });
    if (open) controls.chip(sync, { text: t("Pull request open"), tone: "blue" });
    const actions = kit.cell(row, "mod-actions");
    if (changed) actionButton(actions, "upload", t("Publish to the repository…"), "publish", () => { void view.plugin.run(() => view.plugin.openPublish(file)); });
    actionButton(actions, "file-text", t("Open the note"), "open-note", () => view.openNote(file));
    actionButton(actions, "external-link", t("Open on GitHub"), "github", () => view.openExternal(`${parts.webBase(view.plugin.settings.apiBase)}/${info.repo}/pull/${info.pr}`));
    return row;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    parts.destroyAll(this, ["load", "rows", "nav", "surface"]);
    this.el.remove();
  }
}

module.exports = { LIST_PAGE_ROWS, LIST_FIRST_PAINT_ROWS, LIST_SKELETON_ROWS, PULL_STATE_ROWS, REVALIDATE_AFTER_MS, ListPanel, actionButton };
