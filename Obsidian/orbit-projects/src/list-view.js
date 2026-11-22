"use strict";

const { t, language } = require("../../orbit-core/runtime/i18n");
const kit = require("../../orbit-core/collab/ui-kit");
const controls = require("../../orbit-core/ui/controls");
const { keyedList } = require("../../orbit-core/ui/keyed-list");
const { rowNav } = require("../../orbit-core/ui/row-nav");
const { createLoadState, isBusyPhase } = require("../../orbit-core/ui/load-state");
const { loadSurface, runBusy } = require("../../orbit-core/ui/loading");
const parts = require("./view-parts");

const LIST_PAGE_ROWS = 30;
const LIST_FIRST_PAINT_ROWS = 24;
const LIST_SKELETON_ROWS = 8;
const PULL_STATE_ROWS = 100;
const REVALIDATE_AFTER_MS = 30 * 1000;

class ListPanel {
  constructor(view, kind, parent) {
    this.view = view;
    this.kind = kind;
    this.requestedKey = "";
    this.loadKey = "";
    this.memo = null;
    this.disposed = false;
    this.clocks = new WeakMap();
    this.el = kit.el(parent, "div", "orbit-projects-list");
    this.el.dataset.list = kind;
    const doc = this.el.ownerDocument, win = doc.defaultView;
    this.holder = doc.createElement("div");
    this.load = createLoadState({
      onChange: () => view.invalidate(),
      setTimer: (run, ms) => win.setTimeout(run, ms),
      clearTimer: handle => win.clearTimeout(handle),
    });
    this.surface = loadSurface(this.el, {
      skeleton: { shape: "rows", count: LIST_SKELETON_ROWS },
      render: (host, models) => { void this.rows.set(models); },
      renderEmpty: host => this.renderEmpty(host),
      renderError: (host, error, options) => this.renderError(host, error, options),
      label: t("Loading…"),
      retry: () => this.loadNow({ force: true }),
    });
    this.rowsEl = kit.rows(this.surface.content);
    this.rowsEl.classList.add("orbit-projects-rows");
    this.rows = keyedList(this.rowsEl, {
      key: model => model.key,
      sig: model => model.sig,
      create: model => (this.kind === "published" ? this.publishedRow(model.row) : this.itemRow(model.entity)),
      discard: node => this.clocks.get(node)?.stop(),
      keep: 0,
      firstPaint: LIST_FIRST_PAINT_ROWS,
      more: { root: view.bodyEl, page: LIST_PAGE_ROWS },
    });
    this.nav = rowNav(this.rowsEl, { rowSelector: ".orbit-projects-row" });
  }

  query() {
    const project = this.view.current();
    if (!project || this.kind === "published") return null;
    return { repo: project.repo, kind: this.kind, state: this.view.view.state };
  }

  key() {
    const project = this.view.current();
    if (!project) return "";
    return this.kind === "published" ? `${project.id}|published` : `${project.repo.toLowerCase()}|${this.kind}|${this.view.view.state}`;
  }

  stored() {
    if (this.kind === "published") {
      const project = this.view.current(), published = this.view.published;
      return { items: project && published?.project === project.id ? published.rows : null, loading: false, complete: true, fetchedAt: published?.at || 0 };
    }
    const query = this.query();
    return query ? this.view.data().list(query) : null;
  }

  filters() {
    const viewer = this.view.viewer();
    return { scope: this.kind === "published" ? "everyone" : this.view.view.scope, words: parts.filterWords(this.view.view.filter), viewer };
  }

  models(items) {
    if (!Array.isArray(items)) return null;
    const { scope, words, viewer } = this.filters();
    const drawing = `${this.kind}|${parts.webBase(this.view.plugin.settings.apiBase)}|${viewer.toLowerCase()}|${this.view.plugin.canCreateTask() ? 1 : 0}|${language()}`;
    const context = `${drawing}|${scope}|${words.join(" ")}`;
    if (this.memo && this.memo.items === items && this.memo.context === context) return this.memo.models;
    const models = [];
    for (const item of items) {
      if (this.kind === "published") {
        if (words.length && !parts.matchesWords(`${item.file.basename} ${item.info.repo}:${item.info.path}`.toLowerCase(), words)) continue;
        models.push({ key: item.file.path, sig: `${drawing}\u0000${item.info.hash}|${item.info.pr}|${item.changed ? 1 : 0}|${item.open ? 1 : 0}|${item.file.basename}`, row: item });
        continue;
      }
      if (scope === "mine" && !parts.involves(item, viewer)) continue;
      if (words.length && !parts.matchesWords(parts.searchTextOf(item), words)) continue;
      models.push({ key: String(item.number), sig: `${drawing}\u0000${parts.rowSignature(item)}`, entity: item });
    }
    this.memo = { items, context, models };
    return models;
  }

  snapshot() {
    const stored = this.stored();
    const models = this.models(stored?.items ?? null);
    const own = this.loadKey && this.loadKey === this.key() ? this.load.snapshot : null;
    const busy = Boolean(own && isBusyPhase(own.phase)) || Boolean(stored?.loading);
    const error = own?.phase === "error" && !own.quiet ? own.error : null;
    const incomplete = busy && !stored?.complete;
    let phase;
    if (!models) phase = busy ? "loading" : error ? "error" : "idle";
    else if (!models.length) phase = incomplete ? "loading" : error ? "error" : "empty";
    else phase = busy ? (incomplete ? "loading" : "refreshing") : error ? "error" : "ready";
    const value = models && (models.length || phase === "empty") ? models : null;
    return { phase, value, error, progress: own?.progress ?? null, requestId: own?.requestId ?? 0, quiet: Boolean(own?.quiet), at: Date.now() };
  }

  status() {
    const stored = this.stored();
    const own = this.loadKey && this.loadKey === this.key() ? this.load.snapshot : null;
    return {
      busy: Boolean(own && isBusyPhase(own.phase) && !own.quiet) || Boolean(stored?.loading && !stored?.items),
      error: own?.phase === "error" && !own.quiet ? own.error : null,
      fetchedAt: stored?.fetchedAt || 0,
    };
  }

  update() {
    if (this.disposed) return;
    this.ensureLoaded();
    this.surface.update(this.snapshot());
  }

  ensureLoaded() {
    const key = this.key();
    if (!key || this.requestedKey === key || !this.view.shownNow()) return;
    const known = this.view.loadedKeys.has(key);
    this.requestedKey = key;
    const fetchedAt = this.stored()?.fetchedAt || 0;
    if (known && fetchedAt && Date.now() - fetchedAt < REVALIDATE_AFTER_MS) return;
    void this.loadNow();
  }

  loadNow({ quiet = false, force = false } = {}) {
    if (this.disposed) return Promise.resolve(null);
    const project = this.view.current();
    if (!project) return Promise.resolve(null);
    if (quiet && !Array.isArray(this.stored()?.items)) return Promise.resolve(null);
    const key = this.key();
    this.loadKey = key;
    this.requestedKey = key;
    this.view.loadedKeys.add(key);
    const data = this.view.data();
    if (this.kind === "published") {
      return this.load.request(async () => {
        await this.view.loadPublished(project);
        void data.loadList({ repo: project.repo, kind: "pulls", state: "open" }, { background: true }).catch(() => null);
        return this.view.published;
      }, { quiet, coalesce: quiet });
    }
    const query = this.query();
    return this.load.request(async ({ signal, progress }) => {
      if (force) await data.client({ force: true });
      const shown = await data.loadList(query, { signal, background: quiet, onChunk: (items, step) => progress({ done: step.done, total: step.total }) });
      if (query.kind === "pulls") void this.loadStates(query, shown, quiet);
      return shown;
    }, { quiet, coalesce: quiet });
  }

  loadStates(query, shown, background) {
    const numbers = [];
    for (const entity of shown?.items || []) {
      if (entity.kind === "pull" && entity.state === "open") numbers.push(entity.number);
      if (numbers.length >= PULL_STATE_ROWS) break;
    }
    if (!numbers.length) return Promise.resolve(null);
    return this.view.data().pullStates({ repo: query.repo, numbers }, { background }).catch(error => {
      this.view.plugin.logger?.warn?.("projects.states-failed", { code: error?.code || error?.name || "error" });
      return null;
    });
  }

  show(shown) {
    this.el.hidden = !shown;
  }

  renderEmpty(host) {
    const view = this.view, { scope, words } = this.filters();
    let box;
    if (words.length) {
      box = kit.empty(host, { icon: "search-x", text: t("Nothing matches the filter."), action: { label: t("Clear the filter"), onClick: () => view.setFilter("", { input: true }) } });
      actionOf(box, "clear-filter");
    } else if (this.kind === "published") {
      kit.empty(host, { icon: "upload", text: t("No page of this project is published yet.") });
    } else if (scope === "mine") {
      box = kit.empty(host, { icon: "user-round-check", text: this.kind === "pulls" ? t("No pull request here involves you.") : t("No issue here involves you."), action: { label: t("See everyone's"), onClick: () => view.pick({ scope: "everyone" }) } });
      actionOf(box, "everyone");
    } else {
      kit.empty(host, { icon: this.kind === "pulls" ? "git-pull-request" : "circle-dot", text: t("Nothing here.") });
    }
  }

  renderError(host, error, { kept }) {
    const view = this.view;
    const problem = view.plugin.connection?.problem?.();
    const text = error?.code === "not-connected" && problem?.message ? problem.message : parts.errorText(error);
    const reconnect = ["not-connected", "auth", "identity-required", "actor-mismatch", "no-credential"].includes(error?.code);
    if (kept) {
      const actions = [{ label: t("Retry"), icon: "rotate-cw", action: "retry", onClick: event => { void runBusy(event.currentTarget || null, () => this.loadNow({ force: true })); } }];
      if (reconnect) actions.push({ label: t("Connect GitHub…"), action: "connect", onClick: () => view.plugin.openConnect() });
      controls.banner(host, { tone: "warning", text, actions, live: true });
      return;
    }
    const state = controls.errorState(host, { title: text, retry: () => { void runBusy(state.el.querySelector("[data-action=\"retry\"]"), () => this.loadNow({ force: true })); }, announce: true });
    if (reconnect) {
      const connect = kit.button(state.el, { label: t("Connect GitHub…"), size: "small", onClick: () => view.plugin.openConnect() });
      connect.dataset.action = "connect";
    }
  }

  itemRow(entity) {
    const view = this.view, plugin = view.plugin;
    const row = kit.row(this.holder, { onOpen: () => view.openItem(entity.number) });
    row.classList.add("orbit-projects-row");
    row.dataset.number = String(entity.number);
    row.dataset.kind = entity.kind;
    row.dataset.state = parts.stateOf(entity);
    controls.kind(kit.cell(row, "mod-icon orbit-projects-state"), parts.stateKindOf(entity));
    const title = kit.cell(row, "mod-title orbit-projects-title");
    title.title = entity.title;
    kit.el(title, "span", "orbit-projects-title-text", entity.title);
    kit.el(title, "span", "orbit-projects-number", `#${entity.number}`);
    for (const label of (entity.labels || []).slice(0, parts.MAX_ROW_LABELS)) controls.chip(title, { text: label.name, hex: label.color, size: "s" });
    if (this.kind === "pulls") {
      const review = kit.cell(row, "mod-chips orbit-projects-review");
      const chip = parts.reviewChipOf(entity, view.viewer());
      if (chip) controls.chip(review, chip);
      const checks = kit.cell(row, "mod-icon orbit-projects-checks");
      const mark = parts.checksKindOf(entity.checks);
      if (mark) {
        controls.kind(checks, mark);
        checks.dataset.checks = entity.checks.state;
        checks.title = parts.checksNote(entity.checks);
      }
    }
    const comments = kit.cell(row, "mod-num orbit-projects-comments", entity.comments ? String(entity.comments) : "");
    if (entity.comments) comments.title = t("{count} comments", { count: entity.comments });
    const people = kit.cell(row, "mod-icon orbit-projects-people");
    for (const login of parts.peopleOf(entity)) parts.person(plugin, people, login);
    const updated = kit.cell(row, "mod-num orbit-projects-updated");
    if (entity.updatedAt) updated.title = new Date(entity.updatedAt).toLocaleString();
    this.clocks.set(row, controls.liveTime(updated, entity.updatedAt));
    const actions = kit.cell(row, "mod-actions");
    if (plugin.canCreateTask()) actionButton(actions, "list-plus", t("Create a task"), "task", () => view.createTask(entity));
    actionButton(actions, "link", t("Copy link"), "copy", () => view.copyLink(parts.itemUrl(entity, plugin.settings.apiBase)));
    actionButton(actions, "external-link", t("Open on GitHub"), "github", () => view.openExternal(parts.itemUrl(entity, plugin.settings.apiBase)));
    return row;
  }

  publishedRow({ file, info, changed, open }) {
    const view = this.view;
    const row = kit.row(this.holder, { onOpen: () => view.openNote(file) });
    row.classList.add("orbit-projects-row");
    row.dataset.kind = "published";
    row.dataset.pull = String(info.pr);
    row.dataset.path = file.path;
    controls.kind(kit.cell(row, "mod-icon orbit-projects-state"), { icon: "file-up", tone: "gray" });
    kit.cell(row, "mod-title orbit-projects-title", file.basename).title = file.path;
    kit.cell(row, "mod-meta orbit-projects-path", `${info.repo}:${info.path}`);
    kit.cell(row, "mod-num orbit-projects-pull", `#${info.pr}`);
    const sync = kit.cell(row, "mod-chips orbit-projects-sync");
    controls.chip(sync, { text: changed ? t("Changed since publishing") : t("In step"), tone: changed ? "orange" : "green" });
    if (open) controls.chip(sync, { text: t("Pull request open"), tone: "blue" });
    const actions = kit.cell(row, "mod-actions");
    if (changed) actionButton(actions, "upload", t("Publish to the repository…"), "publish", () => { void view.plugin.run(() => view.plugin.openPublish(file)); });
    actionButton(actions, "file-text", t("Open the note"), "open-note", () => view.openNote(file));
    const pullUrl = `${parts.webBase(view.plugin.settings.apiBase)}/${info.repo}/pull/${info.pr}`;
    actionButton(actions, "external-link", t("Open on GitHub"), "github", () => view.openExternal(pullUrl));
    return row;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.load.destroy();
    this.rows.dispose();
    this.nav.dispose();
    this.surface.destroy();
    this.el.remove();
  }
}

function actionButton(parent, icon, label, action, onClick) {
  const control = kit.iconButton(parent, { icon, label, size: "small", onClick });
  control.dataset.action = action;
  return control;
}

function actionOf(box, action) {
  const control = box?.querySelector("button");
  if (control) control.dataset.action = action;
}

module.exports = { LIST_PAGE_ROWS, LIST_FIRST_PAINT_ROWS, LIST_SKELETON_ROWS, PULL_STATE_ROWS, REVALIDATE_AFTER_MS, ListPanel, actionButton };
