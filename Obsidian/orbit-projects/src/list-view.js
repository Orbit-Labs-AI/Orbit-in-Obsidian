"use strict";

const { Notice } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { cacheAge } = require("../../orbit-core/runtime/cache-age");
const kit = require("../../orbit-core/collab/ui-kit");
const controls = require("../../orbit-core/ui/controls");
const { keyedList } = require("../../orbit-core/ui/keyed-list");
const { rowNav } = require("../../orbit-core/ui/row-nav");
const { isBusyPhase, LOAD_TIMEOUT_CODE } = require("../../orbit-core/ui/load-state");
const { loadSurface, runBusy } = require("../../orbit-core/ui/loading");
const { diffBarWidget } = require("../../orbit-core/projects/widgets");
const parts = require("./view-parts");

const LIST_PAGE_ROWS = 30;
const LIST_FIRST_PAINT_ROWS = 24;
const LIST_SKELETON_ROWS = 8;
const PULL_STATE_ROWS = 100;
const REVALIDATE_AFTER_MS = 30000;
const PASSING_FAILURES = new Set(["offline", "rate", "failed", "incomplete", LOAD_TIMEOUT_CODE]);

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
    this.rowsEl.classList.add("op-rows", `op-l${kind === "published" ? "u" : kind[0]}`);
    this.rows = keyedList(this.rowsEl, {
      key: m => m.key, sig: m => m.sig,
      create: m => {
        const guard = fn => () => {
          if (!this.disposed && this.rowOwner() === m.owner && (!m.row || this.view.plugin.projectOf(m.row.file.path)?.id === this.view.current()?.id)) return fn();
          new Notice(t("The project changed; choose the item again."));
        };
        return this.kind === "published" ? this.publishedRow(m.row, guard) : this.itemRow(m.entity, guard);
      },
      discard: n => this.clocks.get(n)?.stop(),
      keep: 0, firstPaint: LIST_FIRST_PAINT_ROWS, more: { root: view.bodyEl, page: LIST_PAGE_ROWS },
    });
    this.nav = rowNav(this.rowsEl, { rowSelector: ".orbit-projects-row" });
  }

  query() {
    const p = this.view.current();
    return p && this.kind !== "published" ? { repo: p.repo, kind: this.kind, state: this.view.view.state } : null;
  }

  key() {
    const p = this.view.current();
    return !p ? "" : this.kind === "published" ? `${p.id}|${p.repo}|${p.folder}|published` : `${p.repo.toLowerCase()}|${this.kind}|${this.view.view.state}`;
  }

  stored() {
    if (this.kind === "published") {
      const pub = this.view.publishedFor(this.view.current());
      return { items: pub?.rows ?? null, loading: false, complete: true, fetchedAt: pub?.at || 0 };
    }
    const q = this.query();
    return q ? this.view.data().list(q) : null;
  }

  ownSnap() { return this.loadKey && this.loadKey === this.key() ? this.load.snapshot : null; }

  filters() {
    return { scope: this.kind === "published" ? "everyone" : this.view.view.scope, words: parts.filterWords(this.view.view.filter), viewer: this.view.viewer() };
  }

  rowOwner() {
    const p = this.view.current();
    return JSON.stringify([this.view.data().account(), p?.id, p?.repo, p?.folder]);
  }

  rowKey(id, owner = this.rowOwner()) { return `${owner}:${id}`; }

  models(items) {
    if (!Array.isArray(items)) return null;
    const { scope, words, viewer } = this.filters();
    const owner = this.rowOwner();
    const drawing = `${owner}|${this.kind}|${parts.webBase(this.view.plugin.settings.apiBase)}|${viewer.toLowerCase()}|${this.view.plugin.canCreateTask() ? 1 : 0}|${language()}`;
    const session = this.view.plugin.reviewedThisSession;
    const ctx = `${drawing}|${scope}|${session?.size}|${words.join(" ")}`;
    if (this.memo?.items === items && this.memo.context === ctx) return this.memo.models;
    const models = [];
    for (const it of items) {
      if (this.kind === "published") {
        if (words.length && !parts.matchesWords(`${it.file.basename} ${it.info.repo}:${it.info.path}`.toLowerCase(), words)) continue;
        models.push({ owner, key: this.rowKey(it.file.path, owner), sig: `${drawing}\u0000${it.info.repo}|${it.info.path}|${it.info.hash}|${it.info.pr}|${it.changed ? 1 : 0}|${it.open ? 1 : 0}|${it.file.basename}`, row: it });
      } else {
        if (scope === "mine" && !parts.involves(it, viewer, session)) continue;
        if (words.length && !parts.matchesWords(parts.searchTextOf(it), words)) continue;
        models.push({ owner, key: this.rowKey(it.number, owner), sig: `${drawing}\u0000${parts.rowSignature(it)}`, entity: it });
      }
    }
    this.memo = { items, context: ctx, models };
    return models;
  }

  failure(stored, own) {
    const known = stored?.error || null;
    if (own?.phase !== "error" || own.quiet) return known;
    return known && [known.code, LOAD_TIMEOUT_CODE].includes(own.error?.code) ? known : own.error;
  }

  snapshot() {
    const stored = this.stored();
    const models = this.models(stored?.items ?? null);
    const own = this.ownSnap();
    const failure = this.failure(stored, own);
    const busy = !(own?.quiet && failure) && Boolean((own && isBusyPhase(own.phase)) || stored?.loading);
    const error = busy && own?.phase !== "error" ? null : failure;
    const inc = busy && !stored?.complete;
    const phase = !models ? (busy ? "loading" : error ? "error" : "idle")
      : !models.length ? (inc ? "loading" : error ? "error" : "empty")
      : busy ? (inc ? "loading" : "refreshing") : error ? "error" : "ready";
    return {
      phase, value: models && (models.length || phase === "empty") ? models : null,
      error, progress: own?.progress ?? null, requestId: own?.requestId ?? 0, quiet: Boolean(own?.quiet && !error), at: Date.now(),
    };
  }

  status() {
    const stored = this.stored();
    const own = this.ownSnap();
    return {
      busy: Boolean(own && isBusyPhase(own.phase) && !own.quiet) || Boolean(stored?.loading && !stored?.items),
      error: this.failure(stored, own),
      fetchedAt: stored?.fetchedAt || 0,
    };
  }

  outdated() { return cacheAge(this.stored()?.fetchedAt) >= REVALIDATE_AFTER_MS; }

  update() {
    if (this.disposed) return;
    const key = this.key();
    if (key && this.requestedKey !== key && this.view.shownNow()) {
      const known = this.view.loadedKeys.has(key);
      this.requestedKey = key;
      if (!known || this.outdated()) void this.loadNow();
    }
    this.surface.update(this.snapshot());
  }

  scanPublished(project, quiet = true) {
    this.view.publishedStale = false;
    return this.load.request(async ({ signal }) => {
      await this.view.loadPublished(project, signal);
      return this.view.published;
    }, { quiet, coalesce: quiet });
  }

  loadNow({ quiet = false, force = false } = {}) {
    const project = this.disposed ? null : this.view.current();
    if (!project) return Promise.resolve(null);
    const stored = quiet ? this.stored() : null;
    if (quiet && !Array.isArray(stored?.items)
      && (this.kind === "published" || !PASSING_FAILURES.has(this.failure(stored, this.ownSnap())?.code))) return Promise.resolve(null);
    const key = this.key();
    const data = this.view.data();
    this.loadKey = this.requestedKey = key;
    this.view.loadedKeys.add(key);
    if (this.kind === "published") {
      if (this.view.shownNow()) void data.loadList({ repo: project.repo, kind: "pulls", state: "open" }, { background: true }).catch(() => null);
      return this.scanPublished(project, quiet);
    }
    const q = this.query();
    return this.load.request(async ({ progress }) => {
      const shown = await data.loadList(q, { background: quiet, force, onChunk: (_, step) => progress({ done: step.done ?? step.page, total: step.total }) });
      if (q.kind === "pulls") {
        const nums = (shown?.items || []).filter(e => e.kind === "pull" && e.state === "open").slice(0, PULL_STATE_ROWS).map(e => e.number);
        if (nums.length) {
          void data.pullStates({ repo: q.repo, numbers: nums }, { background: quiet })
            .catch(e => this.view.plugin.logger?.warn?.("projects.states-failed", { code: e?.code || e?.name || "error" }));
        }
      }
      return shown;
    }, { quiet, coalesce: quiet });
  }

  show(shown) {
    if (shown && this.el.hidden && this.outdated()) this.requestedKey = "";
    this.el.hidden = !shown;
  }

  renderEmpty(host) {
    const view = this.view;
    const { scope, words } = this.filters();
    const spec = words.length
      ? ["search-x", t("Nothing matches the filter."), { label: t("Clear the filter"), onClick: () => view.setFilter("", { input: true }) }, "clear-filter"]
      : this.kind === "published" ? ["upload", t("No page of this project is published yet.")]
      : scope === "mine"
        ? [
          "user-round-check",
          this.kind === "pulls" ? t("No pull request here involves you.") : t("No issue here involves you."),
          { label: t("See everyone's"), onClick: () => view.pick({ scope: "everyone" }) },
          "everyone",
        ]
      : [this.kind === "pulls" ? "git-pull-request" : "circle-dot", t("Nothing here.")];
    const box = kit.empty(host, { icon: spec[0], text: spec[1], ...(spec[2] ? { action: spec[2] } : {}) });
    if (spec[3]) parts.markAction(box, spec[3]);
  }

  renderError(host, error, { kept }) {
    const view = this.view;
    const prob = view.plugin.connection?.problem?.();
    const reason = prob?.message && (error?.code === "not-connected" || error?.message === prob.message) ? prob.message : parts.errorText(error, view.plugin.app);
    const text = !kept ? reason
      : this.stored()?.partial ? t("Only part of this list was loaded. {reason}", { reason })
      : ["failed", "incomplete"].includes(error?.code) ? t("Could not refresh; what you see is from the last successful load.") : reason;
    const reconnect = ["not-connected", "auth", "identity-required", "actor-mismatch", "no-credential"].includes(error?.code);
    if (kept) {
      const actions = [{ label: t("Retry"), icon: "rotate-cw", action: "retry", onClick: e => { void runBusy(e.currentTarget || null, () => this.loadNow({ force: true })); } }];
      if (reconnect) actions.push({ label: t("Connect GitHub…"), action: "connect", onClick: () => view.plugin.openConnect() });
      controls.banner(host, { tone: "warning", text, actions, live: true });
      return;
    }
    const st = controls.errorState(host, { title: text, retry: () => { void runBusy(st.el.querySelector('[data-action="retry"]'), () => this.loadNow({ force: true })); }, announce: true });
    if (reconnect) kit.button(st.el, { label: t("Connect GitHub…"), size: "small", onClick: () => view.plugin.openConnect() }).dataset.action = "connect";
  }

  makeRow(onOpen, data, kindSpec) {
    const row = kit.row(this.holder, { onOpen });
    row.classList.add("orbit-projects-row", "op-r");
    Object.assign(row.dataset, data);
    controls.kind(kit.cell(row, "mod-icon"), kindSpec);
    return row;
  }

  itemRow(e, guard) {
    const view = this.view;
    const plugin = view.plugin;
    const row = this.makeRow(guard(() => view.openItem(e.number)), { number: String(e.number), kind: e.kind, state: parts.stateOf(e) }, parts.stateKindOf(e));
    const title = kit.cell(row, "mod-title op-row-t");
    title.title = e.title;
    kit.el(title, "span", "op-trunc", e.title);
    kit.el(title, "span", "op-no op-num", `#${e.number}`);
    const allLabels = e.labels || [];
    for (const l of allLabels.slice(0, parts.MAX_ROW_LABELS)) controls.chip(title, { text: l.name, hex: l.color, size: "s" });
    if (allLabels.length > parts.MAX_ROW_LABELS) {
      controls.chip(title, {
        text: `+${allLabels.length - parts.MAX_ROW_LABELS}`,
        tone: "gray",
        size: "s",
        title: allLabels.slice(parts.MAX_ROW_LABELS).map(l => l.name).join(", "),
      });
    }
    if (this.kind === "pulls") {
      const chip = parts.reviewChipOf(e, view.viewer());
      const revCell = kit.cell(row, "mod-chips orbit-projects-review");
      if (chip) controls.chip(revCell, chip);
      const diffCell = kit.cell(row, "mod-meta op-hm");
      if (+e.additions || +e.deletions) diffBarWidget(diffCell, e, guard(() => view.openItem(e.number)));
      const checks = kit.cell(row, "mod-icon orbit-projects-checks op-meta-i op-num");
      const mark = parts.checksKindOf(e.checks);
      if (mark) {
        controls.kind(checks, mark);
        checks.dataset.checks = e.checks.state;
        checks.title = parts.checksNote(e.checks);
        if (e.checks.total) kit.el(checks, "span", "op-rev", `${e.checks.passed || 0}/${e.checks.total}`);
      }
    }
    const comments = kit.cell(row, "mod-num op-hm", e.comments ? String(e.comments) : "");
    if (e.comments) comments.title = t("{count} comments", { count: e.comments });
    const people = kit.cell(row, "mod-icon op-hm orbit-ui-avatars op-ppl");
    const allPeople = parts.peopleOf(e, 0);
    for (const login of allPeople.slice(0, parts.MAX_ROW_PEOPLE)) parts.person(plugin, people, login);
    if (allPeople.length > parts.MAX_ROW_PEOPLE) {
      const more = kit.el(people, "span", "orbit-ui-avatars-more", `+${allPeople.length - parts.MAX_ROW_PEOPLE}`);
      more.title = allPeople.slice(parts.MAX_ROW_PEOPLE).map(l => `@${l}`).join(", ");
    }
    const updated = kit.cell(row, "mod-num op-hs");
    if (e.updatedAt) updated.title = new Date(e.updatedAt).toLocaleString();
    this.clocks.set(row, controls.liveTime(updated, e.updatedAt));
    const actions = kit.cell(row, "mod-actions");
    const url = parts.itemUrl(e, plugin.settings.apiBase);
    if (plugin.canCreateTask()) parts.actionButton(actions, "list-plus", t("Create a task"), "task", guard(() => view.createTask(e)));
    parts.actionButton(actions, "link", t("Copy link"), "copy", guard(() => view.copyLink(url)));
    parts.actionButton(actions, "external-link", t("Open on GitHub"), "github", guard(() => view.openExternal(url)));
    return row;
  }

  publishedRow({ file, info, changed, open }, guard) {
    const view = this.view;
    const row = this.makeRow(guard(() => view.openNote(file)), { kind: "published", pull: String(info.pr), path: file.path }, { icon: "file-up", tone: "gray" });
    kit.cell(row, "mod-title op-trunc", file.basename).title = file.path;
    kit.cell(row, "mod-meta op-hm", `${info.repo}:${info.path}`);
    kit.cell(row, "mod-num op-hs", `#${info.pr}`);
    const sync = kit.cell(row, "mod-chips");
    controls.chip(sync, { text: changed ? t("Changed since publishing") : t("In step"), tone: changed ? "orange" : "green" });
    if (open) controls.chip(sync, { text: t("Pull request open"), tone: "blue" });
    const actions = kit.cell(row, "mod-actions");
    if (changed) parts.actionButton(actions, "upload", t("Publish to the repository…"), "publish", guard(() => view.plugin.run(() => view.plugin.openPublish(file))));
    parts.actionButton(actions, "file-text", t("Open the note"), "open-note", guard(() => view.openNote(file)));
    parts.actionButton(actions, "external-link", t("Open on GitHub"), "github", guard(() => view.openExternal(`${parts.webBase(view.plugin.settings.apiBase)}/${info.repo}/pull/${info.pr}`)));
    return row;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    parts.destroyAll(this, ["load", "rows", "nav", "surface"]);
    this.el.remove();
  }
}

module.exports = {
  LIST_PAGE_ROWS, LIST_FIRST_PAINT_ROWS, LIST_SKELETON_ROWS, PULL_STATE_ROWS, REVALIDATE_AFTER_MS,
  ListPanel, actionButton: parts.actionButton,
};
