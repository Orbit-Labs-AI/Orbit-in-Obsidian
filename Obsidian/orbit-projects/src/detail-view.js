"use strict";

const { t, language } = require("../../orbit-core/runtime/i18n");
const kit = require("../../orbit-core/collab/ui-kit");
const controls = require("../../orbit-core/ui/controls");
const { props, disclosure, meta } = require("../../orbit-core/ui/structures");
const { timeline, composer } = require("../../orbit-core/ui/timeline");
const { diffView, parsePatch } = require("../../orbit-core/ui/diff-view");
const { skeleton, runBusy } = require("../../orbit-core/ui/loading");
const { createLoadState, isBusyPhase } = require("../../orbit-core/ui/load-state");
const { pollWhileVisible } = require("../../orbit-core/runtime/visibility");
const { renderBody } = require("./safe-html");
const parts = require("./view-parts");
const { actionButton } = require("./list-view");

const CHECKS_POLL_INTERVAL_MS = 30 * 1000;
const BODY_SKELETON_LINES = 3;
const THREAD_SKELETON_ROWS = 3;
const FILES_SKELETON_ROWS = 3;
const ACTION_LABELS = Object.freeze({ comment: "Comment", approve: "Approve", changes: "Request changes" });
const ACTION_ICONS = Object.freeze({ "assign-me": "user-round-plus", ready: "eye", close: "circle-x", reopen: "rotate-ccw" });
const REVIEW_CHIPS = Object.freeze({
  APPROVED: Object.freeze({ text: "Approved", tone: "green", icon: "circle-check" }),
  CHANGES_REQUESTED: Object.freeze({ text: "Changes requested", tone: "red", icon: "circle-x" }),
  COMMENTED: Object.freeze({ text: "Commented", tone: "gray", icon: "message-square" }),
});

const lower = value => String(value || "").toLowerCase();
const actionOfFailed = entry => (entry.kind === "review" ? (entry.event === "REQUEST_CHANGES" || entry.state === "CHANGES_REQUESTED" ? "changes" : "approve") : "comment");

class ItemPanel {
  constructor(view, parent, project, number) {
    this.view = view;
    this.project = project;
    this.repo = project.repo;
    this.number = number;
    this.disposed = false;
    this.drawn = {};
    this.threadKeys = new Set();
    this.authorNodes = new Map();
    this.checksPoll = null;
    this.checksOpened = false;
    this.checks = null;
    this.files = null;
    this.diff = null;
    this.composer = null;
    this.links = null;
    this.linksRequested = false;
    const win = parent.ownerDocument.defaultView;
    this.el = kit.el(parent, "section", "orbit-projects-item orbit-projects-detail");
    this.el.dataset.item = String(number);
    this.buildToolbar();
    this.deniedEl = kit.el(this.el, "div", "orbit-projects-denied");
    this.deniedEl.hidden = true;
    this.grid = kit.el(this.el, "div", "orbit-projects-item-grid");
    this.main = kit.el(this.grid, "div", "orbit-projects-main");
    this.side = kit.el(this.grid, "aside", "orbit-projects-side");
    this.headerEl = kit.el(this.main, "div", "orbit-projects-detail-header");
    this.metaLine = meta(this.headerEl, []);
    this.bodyEl = kit.el(this.headerEl, "div", "orbit-ui-markdown orbit-projects-html");
    this.conversation = kit.el(this.main, "section", "orbit-projects-conversation");
    kit.el(this.conversation, "h3", "orbit-projects-heading", t("Conversation"));
    this.thread = timeline(this.conversation, { label: t("Conversation") });
    this.threadNote = kit.el(this.conversation, "div", "orbit-projects-thread-note");
    this.sectionsEl = kit.el(this.main, "div", "orbit-projects-sections");
    this.replyEl = kit.el(this.main, "div", "orbit-projects-reply");
    this.facts = props(this.side, []);
    this.linkFacts = props(this.side, [], { className: "orbit-projects-links" });
    this.loader = createLoadState({
      onChange: () => view.invalidate(),
      setTimer: (run, ms) => win.setTimeout(run, ms),
      clearTimer: handle => win.clearTimeout(handle),
    });
  }

  buildToolbar() {
    const view = this.view;
    this.bar = kit.toolbar(this.el);
    this.bar.el.classList.add("orbit-projects-item-bar");
    const back = kit.iconButton(this.bar.start, { icon: "arrow-left", label: t("Back to the list"), onClick: () => view.closeDetail() });
    back.dataset.action = "back";
    this.mark = controls.kind(this.bar.start, { icon: "circle-dashed", tone: "gray" });
    this.titleEl = kit.el(this.bar.start, "h2", "orbit-projects-item-title");
    this.titleText = kit.el(this.titleEl, "span", "orbit-projects-title-text");
    kit.el(this.titleEl, "span", "orbit-projects-number", `#${this.number}`);
    this.freshness = controls.freshness(this.bar.end, { label: t("Refresh the item"), onRefresh: () => { void this.load({ force: true }); } });
    this.freshness.el.dataset.fold = "2";
    if (view.plugin.canCreateTask()) {
      const task = kit.iconButton(this.bar.end, { icon: "list-plus", label: t("Create a task"), expand: true, onClick: () => { const entity = this.entity(); if (entity) view.createTask(entity); } });
      task.dataset.action = "task";
      task.dataset.fold = "1";
    }
    const copy = kit.iconButton(this.bar.end, { icon: "link", label: t("Copy link"), onClick: () => view.copyLink(this.url()) });
    copy.dataset.action = "copy";
    copy.dataset.fold = "0";
    const github = kit.iconButton(this.bar.end, { icon: "external-link", label: t("Open on GitHub"), expand: true, onClick: () => view.openExternal(this.url()) });
    github.dataset.action = "github";
    const more = kit.iconButton(this.bar.end, { icon: "more-horizontal", label: t("More actions"), onClick: event => this.openActions(event) });
    more.dataset.action = "item-actions";
  }

  oneStepActions(entity) {
    if (!entity || !this.view.data().connected()) return [];
    const open = entity.state === "open";
    const actions = [];
    if (open && !(entity.assignees || []).some(login => lower(login) === lower(this.view.viewer()))) actions.push("assign-me");
    if (entity.kind === "pull" && open && entity.draft) actions.push("ready");
    if (entity.state !== "merged") actions.push(open ? "close" : "reopen");
    return actions;
  }

  openActions(event) {
    const { Menu } = require("obsidian");
    const { actionLabel } = require("./actions");
    const entity = this.entity(), anchor = event?.currentTarget || event?.target || null;
    const menu = new Menu();
    for (const action of this.oneStepActions(entity)) {
      menu.addItem(item => item.setTitle(actionLabel(action, entity.kind)).setIcon(ACTION_ICONS[action] || "circle").onClick(() => { void this.runAction(action, anchor); }));
    }
    menu.addItem(item => item.setTitle(t("Copy link")).setIcon("link").onClick(() => { void this.view.copyLink(this.url()); }));
    const box = anchor?.getBoundingClientRect?.();
    if (box && typeof menu.showAtPosition === "function") menu.showAtPosition({ x: box.left, y: box.bottom });
    else menu.showAtMouseEvent?.(event);
  }

  runAction(action, anchor) {
    const plugin = this.view.plugin;
    return plugin.run(() => plugin.runAction(this.project, this.number, action, { anchor: anchor?.isConnected ? anchor : null }));
  }

  detail() {
    return this.view.data().detail({ repo: this.repo, number: this.number });
  }

  entity() {
    return this.detail()?.entity || this.view.data().item({ repo: this.repo, number: this.number });
  }

  url() {
    return parts.itemUrl(this.entity() || { repo: this.repo, number: this.number, kind: "issue" }, this.view.plugin.settings.apiBase);
  }

  load({ quiet = false, force = false } = {}) {
    if (this.disposed) return Promise.resolve(null);
    if (quiet && !this.detail()) return Promise.resolve(null);
    const data = this.view.data();
    const kind = this.entity()?.kind || null;
    return this.loader.request(async () => {
      if (force) await data.client({ force: true });
      return data.loadDetail({ repo: this.repo, number: this.number, kind }, { background: quiet });
    }, { quiet, coalesce: quiet });
  }

  failed() {
    const state = this.loader.snapshot;
    return state.phase === "error" && !state.quiet;
  }

  status() {
    const state = this.loader.snapshot;
    return {
      busy: isBusyPhase(state.phase) && !state.quiet,
      error: state.phase === "error" && !state.quiet ? state.error : null,
      fetchedAt: this.detail()?.at || 0,
    };
  }

  update() {
    if (this.disposed) return;
    const detail = this.detail();
    const entity = detail?.entity || this.view.data().item({ repo: this.repo, number: this.number });
    const state = this.loader.snapshot;
    if (this.el.dataset.loadPhase !== state.phase) this.el.dataset.loadPhase = state.phase;
    this.drawToolbar(entity);
    const denied = !entity && !detail?.body && state.phase === "error" && !state.quiet && state.error?.code === "access";
    this.drawDenied(denied);
    if (denied) return;
    this.drawHeader(entity, detail);
    this.drawFacts(entity);
    this.drawLinks(entity);
    this.drawThread(detail);
    this.drawSections(entity, detail);
    this.drawComposer(entity);
    this.syncChecksPoll(entity, detail);
  }

  drawToolbar(entity) {
    this.mark.set(entity ? parts.stateKindOf(entity) : { icon: "circle-dashed", tone: "gray", label: "" });
    const title = entity?.title || "";
    if (this.titleText.textContent !== title) this.titleText.textContent = title;
    this.titleEl.title = title;
  }

  drawDenied(denied) {
    if (Boolean(this.drawn.denied) === denied) return;
    this.drawn.denied = denied;
    this.grid.hidden = denied;
    this.deniedEl.hidden = !denied;
    this.deniedEl.replaceChildren();
    if (!denied) return;
    const box = kit.empty(this.deniedEl, { icon: "lock", text: t("The repository is private or does not exist for this account."), action: { label: t("Open on GitHub"), icon: "external-link", onClick: () => this.view.openExternal(this.url()) } });
    const open = box.querySelector("button");
    if (open) open.dataset.action = "github";
  }

  authorNode(login) {
    let node = this.authorNodes.get(login);
    if (!node) {
      node = this.el.ownerDocument.createElement("span");
      node.className = "orbit-projects-author";
      parts.person(this.view.plugin, node, login);
      this.authorNodes.set(login, node);
    }
    return node;
  }

  drawHeader(entity, detail) {
    if (entity !== this.drawn.metaOf) {
      this.drawn.metaOf = entity;
      const items = [];
      if (entity?.author) items.push({ node: this.authorNode(entity.author) });
      if (entity?.createdAt) items.push(t("opened {time}", { time: kit.relativeTime(Date.parse(entity.createdAt)) }));
      if (entity?.kind === "pull" && (entity.head?.ref || entity.base?.ref)) items.push({ text: `${entity.head?.ref || "?"} → ${entity.base?.ref || "?"}`, className: "orbit-projects-branch" });
      if (Number.isInteger(entity?.additions)) items.push(`+${entity.additions} −${entity.deletions || 0}`);
      this.metaLine.update(items);
    }
    const body = detail?.body ?? null;
    const section = detail?.sections?.item;
    const shown = body || (section === "error" || (this.failed() && section !== "loading") ? "error" : section === "loading" || this.loader.busy || !detail ? "loading" : "none");
    if (shown === this.drawn.body) return;
    this.drawn.body = shown;
    this.bodyEl.replaceChildren();
    if (body && (body.html || (body.text && body.text.trim()))) renderBody(this.bodyEl, { body_html: body.html ?? undefined, body: body.text });
    else if (body || shown === "none") kit.el(this.bodyEl, "p", "orbit-projects-muted", t("No description."));
    else if (shown === "error") this.sectionError(this.bodyEl);
    else skeleton(this.bodyEl, { shape: "text", count: BODY_SKELETON_LINES });
  }

  drawFacts(entity) {
    if (entity === this.drawn.factsOf) return;
    this.drawn.factsOf = entity;
    if (!entity) {
      this.facts.set([]);
      return;
    }
    const rows = [{ key: "state", label: t("State"), value: this.stateText(entity) }];
    if (entity.kind === "pull") {
      const reviewers = [...new Set([...(entity.requested || []), ...Object.keys(entity.review?.latest || {})])];
      rows.push({ key: "reviewers", label: t("Reviewers"), value: reviewers.length ? reviewers.map(login => `@${login}`).join(", ") : t("None") });
    }
    rows.push({ key: "assignees", label: t("Assignees"), value: (entity.assignees || []).length ? entity.assignees.map(login => `@${login}`).join(", ") : t("None") });
    const labels = entity.labels || [];
    rows.push({
      key: "labels", label: t("Labels"), sig: labels.map(label => `${label.name}#${label.color}`).join(","),
      value: labels.length ? dd => { for (const label of labels) controls.chip(dd, { text: label.name, hex: label.color, size: "s" }); } : t("None"),
    });
    if (entity.kind === "pull" && entity.head?.ref) {
      rows.push({
        key: "branch", label: t("Branch"), value: `${entity.head.ref} → ${entity.base?.ref || "?"}`,
        action: { icon: "copy", label: t("Copy the branch name"), action: "copy-branch", onClick: () => this.view.copyText(entity.head.ref, t("Branch name copied.")) },
      });
    }
    if (Number.isInteger(entity.additions)) {
      const files = Number.isInteger(entity.changedFiles) ? ` · ${t("{count} files", { count: entity.changedFiles })}` : "";
      rows.push({ key: "changes", label: t("Changes"), value: `+${entity.additions} −${entity.deletions || 0}${files}` });
    }
    if (entity.createdAt) rows.push({ key: "created", label: t("Created"), value: kit.relativeTime(Date.parse(entity.createdAt)) });
    if (entity.updatedAt) rows.push({ key: "updated", label: t("Updated"), value: kit.relativeTime(Date.parse(entity.updatedAt)) });
    this.facts.set(rows);
  }

  forgetLinks() {
    this.links = null;
    this.linksRequested = false;
  }

  drawLinks(entity) {
    const plugin = this.view.plugin;
    if (entity && !this.linksRequested) {
      this.linksRequested = true;
      Promise.all([plugin.tasksFor(this.project, this.number), plugin.notesFor(this.project, entity)]).then(([tasks, notes]) => {
        if (this.disposed) return;
        this.links = { tasks: Array.isArray(tasks) ? tasks : [], notes: Array.isArray(notes) ? notes : [] };
        this.view.invalidate();
      }, error => {
        plugin.logger?.warn?.("projects.links-failed", { code: error?.code || error?.name || "error" });
      });
    }
    if (this.links === this.drawn.links) return;
    this.drawn.links = this.links;
    const rows = [];
    const { tasks = [], notes = [] } = this.links || {};
    if (tasks.length) {
      rows.push({ key: "tasks", label: t("Tasks"), sig: tasks.map(task => `${task.id}|${task.title}|${task.status}`).join("\n"),
        value: dd => { for (const task of tasks) kit.el(dd, "div", "orbit-projects-linked-task", task.status ? `${task.title} · ${task.status}` : task.title); } });
    }
    if (notes.length) {
      rows.push({ key: "notes", label: t("Notes"), sig: notes.map(note => note.path).join("\n"),
        value: dd => {
          for (const note of notes) {
            const line = kit.el(dd, "div", "orbit-projects-linked-note");
            kit.inlineLink(line, { label: note.title, onClick: () => this.view.openNote(this.view.app.vault.getAbstractFileByPath(note.path)) }).dataset.path = note.path;
          }
        } });
    }
    this.linkFacts.set(rows);
    this.linkFacts.el.hidden = !rows.length;
  }

  stateText(entity) {
    const words = [parts.stateKindOf(entity).label];
    const merge = entity.kind === "pull" && entity.state === "open" ? entity.merge : null;
    if (merge?.mergeable === "CONFLICTING") words.push(t("Conflicts"));
    else if (merge?.behind) words.push(t("Behind {branch}", { branch: entity.base?.ref || "main" }));
    else if (merge?.mergeable === "MERGEABLE") words.push(t("Mergeable"));
    return words.join(" · ");
  }

  drawThread(detail) {
    const entries = detail?.timeline ?? null;
    const failed = detail?.failed || [];
    const section = detail?.sections?.comments;
    const specs = [...(entries || []).map(entry => this.entrySpec(entry)), ...failed.map(entry => this.failedSpec(entry))];
    const wanted = new Set(specs.map(spec => spec.key));
    for (const key of this.threadKeys) if (!wanted.has(key)) this.thread.remove(key);
    this.threadKeys = wanted;
    void this.thread.set(specs);
    const note = entries === null ? (section === "error" || (this.failed() && section !== "loading") ? "error" : "loading") : specs.length ? "" : "empty";
    if (note === this.drawn.threadNote) return;
    this.drawn.threadNote = note;
    this.threadNote.replaceChildren();
    if (note === "loading") skeleton(this.threadNote, { shape: "rows", count: THREAD_SKELETON_ROWS, avatar: true });
    else if (note === "error") this.sectionError(this.threadNote);
    else if (note === "empty") kit.el(this.threadNote, "p", "orbit-projects-muted", t("No comments yet."));
  }

  entrySpec(entry) {
    const review = entry.kind === "review";
    const text = entry.bodyHtml || entry.body || "";
    const hasBody = Boolean(String(text).trim());
    const chip = review ? REVIEW_CHIPS[entry.state] : null;
    const actions = entry.url ? [
      { icon: "link", label: t("Copy link"), action: "copy", onClick: () => this.view.copyLink(entry.url) },
      { icon: "external-link", label: t("Open on GitHub"), action: "github", onClick: () => this.view.openExternal(entry.url) },
    ] : [];
    return {
      key: entry.id,
      sig: `${entry.id}|${entry.updatedAt || entry.at}|${entry.state || ""}|${entry.pending ? 1 : 0}|${String(text).length}|${language()}`,
      lead: holder => controls.kind(holder, chip ? { icon: chip.icon, tone: chip.tone } : { icon: "message-square", tone: "gray" }),
      head: holder => parts.person(this.view.plugin, holder, entry.author || "?"),
      meta: [
        chip && chip !== REVIEW_CHIPS.COMMENTED ? holder => controls.chip(holder, { text: t(chip.text), tone: chip.tone, size: "s" }) : null,
        holder => controls.liveTime(holder, entry.at, { format: time => t(review ? "reviewed {time}" : "commented {time}", { time }) }),
      ],
      body: hasBody ? holder => renderBody(holder, { body_html: entry.bodyHtml, body: entry.body }) : "",
      actions,
      event: review && !hasBody,
      state: entry.pending ? "pending" : "",
    };
  }

  failedSpec(entry) {
    const action = actionOfFailed(entry);
    return {
      key: `failed:${entry.id}`,
      sig: `failed|${entry.id}|${entry.message || ""}|${language()}`,
      lead: holder => controls.kind(holder, { icon: "circle-alert", tone: "red" }),
      head: holder => parts.person(this.view.plugin, holder, this.view.viewer() || "?"),
      meta: [t(ACTION_LABELS[action])],
      body: entry.body || "",
      state: "failed",
      message: entry.message || t("Could not be sent."),
      retry: handle => this.retryPost(entry, handle),
      edit: () => this.editFailed(entry),
    };
  }

  drawSections(entity, detail) {
    if (entity?.kind !== "pull") return;
    if (!this.checks) {
      this.checks = disclosure(this.sectionsEl, { title: t("Checks"), className: "orbit-projects-section orbit-projects-checks-section", build: body => this.drawChecks(body) });
      this.files = disclosure(this.sectionsEl, { title: t("Files"), className: "orbit-projects-section orbit-projects-files-section", build: body => this.drawFiles(body) });
    }
    const summary = detail?.checks?.summary || entity.checks || null;
    this.checks.setNote(parts.checksNote(summary));
    if (!this.checksOpened && summary && (summary.state === "failure" || summary.state === "pending")) {
      this.checksOpened = true;
      this.checks.setOpen(true);
    }
    if (this.checks.built) this.drawChecks(this.checks.body);
    this.files.setNote(Number.isInteger(entity.changedFiles) ? String(entity.changedFiles) : detail?.files ? String(detail.files.length) : "");
    if (this.files.built) this.drawFiles(this.files.body);
  }

  drawChecks(body) {
    const detail = this.detail();
    const checks = detail?.checks ?? null;
    const section = detail?.sections?.checks;
    const shown = checks || (section === "error" ? "error" : section === "loading" || this.loader.busy ? "loading" : "none");
    if (shown === this.drawn.checks) return;
    this.drawn.checks = shown;
    body.replaceChildren();
    if (shown === "error") {
      this.sectionError(body);
      return;
    }
    if (shown === "loading") {
      skeleton(body, { shape: "rows", count: 2 });
      return;
    }
    if (!checks || !checks.runs.length) {
      kit.el(body, "p", "orbit-projects-muted", t("Nothing to show."));
      return;
    }
    const list = kit.rows(body);
    list.classList.add("orbit-projects-check-list");
    for (const run of checks.runs) {
      const row = kit.row(list, {});
      row.classList.add("orbit-projects-check");
      row.dataset.check = parts.runStateOf(run);
      controls.kind(kit.cell(row, "mod-icon"), parts.runKindOf(run));
      kit.cell(row, "mod-title", run.name || "");
      kit.cell(row, "mod-meta", run.app || "");
      const actions = kit.cell(row, "mod-actions");
      if (run.url) actionButton(actions, "external-link", t("View on GitHub"), "github", () => this.view.openExternal(run.url));
    }
  }

  drawFiles(body) {
    const files = this.detail()?.files ?? null;
    if (files) {
      if (files === this.drawn.files) return;
      this.drawn.files = files;
      this.drawn.filesState = "ready";
      this.diff?.dispose();
      body.replaceChildren();
      const parsed = files.map(file => parsePatch(file.patch || "", { path: file.path, oldPath: file.previous || "", status: file.status }).files[0]).filter(Boolean);
      this.diff = diffView(body, {
        files: parsed, open: false, mode: "auto",
        noteAction: { label: t("View on GitHub"), icon: "external-link", action: "github", onClick: () => this.view.openExternal(`${this.url()}/files`) },
      });
      return;
    }
    if (this.drawn.filesState === "loading" || this.drawn.filesState === "error") return;
    this.drawn.filesState = "loading";
    body.replaceChildren();
    skeleton(body, { shape: "rows", count: FILES_SKELETON_ROWS });
    this.view.data().loadFiles({ repo: this.repo, number: this.number }).then(() => {
      if (this.disposed) return;
      this.drawn.filesState = "";
      this.view.invalidate();
    }, () => {
      if (this.disposed) return;
      this.drawn.filesState = "error";
      body.replaceChildren();
      this.sectionError(body, () => {
        this.drawn.filesState = "";
        this.drawFiles(body);
      });
    });
  }

  sectionError(host, retry = () => this.load({ force: true })) {
    controls.banner(host, {
      tone: "warning",
      text: t("Could not load."),
      actions: [{ label: t("Retry"), icon: "rotate-cw", action: "retry", onClick: event => { void runBusy(event?.currentTarget || null, async () => { await retry(); }); } }],
    });
  }

  canReview(entity) {
    const viewer = lower(this.view.viewer());
    return entity?.kind === "pull" && entity.state === "open" && Boolean(viewer) && lower(entity.author) !== viewer;
  }

  drawComposer(entity) {
    const viewer = this.view.viewer();
    const review = this.canReview(entity);
    const key = `${review ? 1 : 0}|${viewer}|${language()}`;
    if (key === this.drawn.composer) return;
    this.drawn.composer = key;
    this.composer?.dispose();
    this.replyEl.replaceChildren();
    const account = this.view.data().account() || "";
    this.composer = composer(this.replyEl, {
      app: this.view.app,
      component: this.view,
      placeholder: t("Reply on GitHub…"),
      field: "body",
      submit: { label: t("Comment"), action: "comment" },
      more: review ? [
        { label: t("Approve"), icon: "check", action: "approve", needsText: false },
        { label: t("Request changes"), icon: "file-diff", action: "changes", needsText: true },
      ] : [],
      moreLabel: t("Review"),
      note: viewer ? t("Posting to GitHub as @{login}", { login: viewer }) : "",
      draftKey: `orbit-projects:${account}:${this.repo.toLowerCase()}#${this.number}`,
      confirm: (action, text, anchor) => this.confirmPost(action, anchor),
      onSubmit: (action, text) => { void this.post(action, text); },
    });
  }

  confirmPost(action, anchor) {
    return this.view.plugin.confirmGitHub({ anchor: anchor?.isConnected ? anchor : this.replyEl, label: t(ACTION_LABELS[action] || "Comment") });
  }

  post(action, text) {
    return this.view.plugin.postToGitHub(this.project, this.number, { action, body: String(text || "") }).then(() => true, error => {
      this.view.plugin.logger?.warn?.("projects.post-failed", { code: error?.code || error?.name || "error" });
      return false;
    });
  }

  async retryPost(entry, handle) {
    const action = actionOfFailed(entry);
    const anchor = handle?.el?.querySelector?.("[data-action=\"retry\"]") || this.replyEl;
    if (!(await this.confirmPost(action, anchor))) return;
    this.view.data().discardFailed({ repo: this.repo, number: this.number, id: entry.id });
    await this.post(action, entry.body || "");
  }

  editFailed(entry) {
    this.view.data().discardFailed({ repo: this.repo, number: this.number, id: entry.id });
    if (!this.composer) return;
    const current = this.composer.value;
    this.composer.set(current.trim() ? `${entry.body || ""}\n\n${current}` : entry.body || "");
    this.composer.focus();
  }

  syncChecksPoll(entity, detail) {
    const state = detail?.checks?.summary?.state || entity?.checks?.state;
    const pending = entity?.kind === "pull" && entity.state === "open" && state === "pending";
    if (pending && !this.checksPoll) {
      this.checksPoll = pollWhileVisible(() => this.load({ quiet: true }), { intervalMs: CHECKS_POLL_INTERVAL_MS, view: this.view });
    } else if (!pending && this.checksPoll) {
      this.checksPoll();
      this.checksPoll = null;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.checksPoll?.();
    this.checksPoll = null;
    this.loader.destroy();
    this.freshness.destroy();
    this.bar.destroy?.();
    this.composer?.dispose();
    this.diff?.dispose();
    this.checks?.dispose();
    this.files?.dispose();
    this.thread.dispose();
    this.el.remove();
  }
}

module.exports = { CHECKS_POLL_INTERVAL_MS, ItemPanel };
