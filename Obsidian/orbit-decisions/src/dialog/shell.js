"use strict";

const { Modal, Component, MarkdownRenderChild, Scope, setIcon } = require("obsidian");
const { t, language } = require("../../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../../orbit-core/runtime/schedule");
const { adminAccess } = require("../admin");
const { place } = require("../../../orbit-core/collab/store-layout");
const { deleteButton } = require("../../../orbit-collab-core/delete-button");
const { openTrajectory, openDecisionHistory, reviewsByDecision, reviewSteps, stateChip, roundChip, VERDICT_STEPS, journalListing } = require("../../../orbit-core/collab/trajectory");
const { outcomeRationale, repairable, GRACE_MS } = require("../results");
const { linksTo } = require("../editing");
const { element, kitButton, setLabel, chip, advancedSection, option, liveField, lazyField, uniqueId, feedbackLine, report, personName, person, membersKey, busy, clearMarkdown, renderMarkdown } = require("../ui");
const { errorMessage } = require("../errors");
const { PRIORITY_ORDER, PRIORITY_LABELS, PRIORITY_TONES, PERMISSION_LABELS, priorityOf, hasConflicts, revision, teamOf, dateLabel, stateLabel, stateNote, shownValues, purgedDecision, coldDecision, resultCounts, archivedText, effective, showConflicts, localTime } = require("../vote-view");
const { provider, boardProvider, canOpenTask, openLinkedTask, COMMENTS_MISSING, commentsApi } = require("../providers");
const { taskChooser } = require("../tasks");
const { decisionBlock } = require("../blocks");
const { decisionDocuments } = require("../decision-documents");
const { documentStateChip, documentStateKey } = require("../../../orbit-core/collab/document-state");

class DecisionRenderChild extends MarkdownRenderChild {
  constructor(containerEl, plugin, id, sourcePath = "", { close = null } = {}) {
    super(containerEl);
    this.plugin = plugin;
    this.id = id;
    this.sourcePath = sourcePath;
    this.closeDialog = close;
    this.drafts = new Map();
    this.discussionDrafts = new Map();
    this.busy = false;
    this.alive = false;
    this.choosing = false;
    this.editingContext = false;
    this.editing = null;
  }

  onload() {
    this.alive = true;
    this.plugin.renderers.add(this);
    this.register(() => {
      if (this.ballotTimer || this.ballotQueued) { this.closing = true; this.flushBallot(); }
      this.alive = false;
      this.plugin.renderers.delete(this);
      clearTimeout(this.deadlineTimer);
      this.endColdDeadline();
      this.releaseKeys();
      this.closeDiscussion();
      clearMarkdown(this, this.root);
      this.root?.remove();
    });
    this.buildShell();
    const soon = this.refreshSoon = frameBatched(() => this.refresh(), () => this.root?.ownerDocument?.defaultView);
    this.register(() => soon.cancel());
    for (const event of ["orbit-collab:changed", "orbit-identity:changed", "orbit-language:changed", "orbit-reviews:changed", "orbit-identity:lifecycle", "orbit-references:changed"]) {
      this.registerEvent(this.plugin.app.workspace.on(event, soon));
    }
    this.registerEvent(this.plugin.app.workspace.on("orbit-workspace:changed", detail => { if (workspaceRecordsMoved(detail)) soon(); }));
    const cache = this.plugin.app.metadataCache;
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", file => { if (this.review && file?.path === this.review.path) soon(); }));
    this.refresh();
    void Promise.resolve(this.plugin.locate?.(this.id)).then(found => {
      this.documentPath = found || null;
      if (this.alive && this.documentButton) this.documentButton.hidden = !found;
    }).catch(() => {});
  }

  buildShell() {
    this.shellLanguage = language();
    this.titleId ||= uniqueId("orbit-decision-title");
    const root = this.root = element(this.containerEl, "section", undefined, "orbit-decisions-view");
    root.setAttribute("aria-labelledby", this.titleId);
    const hero = element(root, "header", undefined, "orbit-ui-modal-hero orbit-decisions-hero");
    this.titleEl = element(hero, "div", t("Loading decision"), "orbit-decisions-question");
    this.titleEl.id = this.titleId;
    this.titleEl.setAttribute("role", "heading");
    this.titleEl.setAttribute("aria-level", "2");
    this.titleInput = element(hero, "input", undefined, "orbit-decisions-title-input orbit-decisions-edit-title");
    this.titleInput.type = "text";
    this.titleInput.setAttribute("aria-label", t("Question"));
    this.titleInput.placeholder = t("What needs to be decided?");
    this.titleInput.hidden = true;
    this.titleInput.dataset.field = "title";
    this.titleInput.addEventListener("input", () => this.renderEditEffects());
    const chips = this.chipsEl = element(hero, "div", undefined, "orbit-decisions-chips");
    this.statusEl = chip(chips, "", "gray", "orbit-decisions-status");
    this.archivedChip = chip(chips, t("Archived"), "gray", "orbit-decisions-archived-chip");
    this.reviewChip = chip(chips, t("Page review"), "cyan", "orbit-decisions-review-chip");
    this.noteChip = chip(chips, "", "orange", "orbit-decisions-state-note");
    this.deadlineEl = chip(chips, "", "gray", "orbit-decisions-deadline");
    this.priorityEl = chip(chips, "", "gray", "orbit-decisions-priority");
    this.noteChip.hidden = this.deadlineEl.hidden = this.priorityEl.hidden = this.archivedChip.hidden = this.reviewChip.hidden = true;
    const line = element(hero, "div", undefined, "orbit-decisions-hero-line");
    this.metaEl = element(line, "div", undefined, "orbit-ui-meta orbit-decisions-meta");
    this.historyButton = kitButton(line, "Change history", () => this.plugin.guard(async () => this.plugin.track?.(await openDecisionHistory(this.plugin.app, this.id, { fromDialog: true })), this.ownerStatus),
      { icon: "git-graph", mods: ["quiet", "small"] });
    this.historyButton.dataset.action = "history";
    this.archivedEl = element(root, "div", "", "orbit-ui-banner orbit-decisions-archived-banner");
    this.archivedEl.setAttribute("role", "status"); this.archivedEl.hidden = true;
    this.bannerEl = element(root, "div", "", "orbit-ui-banner orbit-decisions-banner");
    this.bannerEl.dataset.tone = "warning";
    this.bannerEl.setAttribute("role", "status");
    this.supersededEl = element(root, "div", undefined, "orbit-ui-banner orbit-decisions-superseded");
    this.supersededEl.dataset.tone = "info";
    this.supersededEl.hidden = true;
    const layout = element(root, "div", undefined, "orbit-decisions-layout");
    this.content = element(layout, "div", undefined, "orbit-decisions-main");
    this.sideEl = element(layout, "aside", undefined, "orbit-decisions-side");
    this.repairEl = element(this.content, "section", undefined, "orbit-decisions-owner orbit-decisions-repair");
    this.repairEl.hidden = true;
    this.reviewEl = element(this.content, "section", undefined, "orbit-decisions-review");
    this.reviewEl.hidden = true;
    this.reviewBody = element(this.reviewEl, "div", undefined, "orbit-decisions-review-body");
    this.reviewStatus = feedbackLine(this.reviewEl);
    this.editEl = element(this.content, "section", undefined, "orbit-decisions-edit");
    this.editEl.hidden = true;
    this.outcomeEl = element(this.content, "div", undefined, "orbit-decisions-outcome");
    this.buildContext();
    this.ballotEl = element(this.content, "section", undefined, "orbit-decisions-ballot");
    const ballotEl = this.ballotEl;
    ballotEl.addEventListener("focusout", event => { if (!ballotEl.contains(event.relatedTarget)) this.flushBallot(); });
    this.tallyEl = element(this.content, "div", undefined, "orbit-decisions-tally");
    this.votesEl = element(this.content, "section", undefined, "orbit-decisions-votes");
    this.votesEl.hidden = true;
    this.otherResults = element(this.content, "section", undefined, "orbit-decisions-other-results");
    this.ownerEl = element(this.content, "section", undefined, "orbit-decisions-owner");
    this.ownerEl.hidden = true;
    this.tieBreakEl = element(this.content, "section", undefined, "orbit-decisions-owner orbit-decisions-tiebreak");
    this.tieBreakEl.hidden = true;
    this.reopenEl = element(this.content, "section", undefined, "orbit-decisions-owner orbit-decisions-reopen");
    this.reopenEl.hidden = true;
    this.ownerStatus = feedbackLine(this.content);
    this.adminHint = element(this.sideEl, "p", "", "orbit-decisions-admin-hint");
    this.adminHint.hidden = true;
    this.linksEl = element(this.content, "section", undefined, "orbit-decisions-links");
    this.linksEl.hidden = true;
    this.linksBody = element(this.linksEl, "div");
    this.linksStatus = feedbackLine(this.linksEl);
    const thread = element(this.content, "section", undefined, "orbit-decisions-thread");
    const head = element(thread, "div", undefined, "orbit-decisions-section-header");
    element(head, "h3", t("Discussion"), "orbit-ui-modal-section-title");
    this.headerActions = element(head, "div", undefined, "orbit-decisions-section-actions");
    this.discussionEl = element(thread, "div", undefined, "orbit-decisions-discussion");
    this.advanced = advancedSection(this.content);
    const tools = element(this.advanced, "div", undefined, "orbit-decisions-toolbar");
    this.referenceButton = kitButton(tools, "Copy reference", () => this.plugin.guard(async () => {
      await this.plugin.copy(decisionBlock(this.id));
      report(this.toolStatus, t("Copied decision reference."));
    }, this.toolStatus), { icon: "copy", mods: ["small"] });
    this.referenceButton.title = t("Copy the Markdown decision reference");
    this.referenceButton.dataset.action = "copy-reference";
    this.refreshButton = kitButton(tools, "Refresh", () => this.plugin.guard(() => busy(this.refreshButton, async () => {
      const api = provider(this.plugin.app);
      if (!api) throw new Error("Enable Orbit Identity with API v1, then refresh again.");
      try { await api.refresh(); } finally { this.refresh(); }
    }), this.toolStatus), { icon: "refresh-cw", mods: ["small"] });
    this.refreshButton.dataset.action = "refresh";
    this.taskButton = kitButton(tools, "Open linked task", () => this.plugin.guard(async () => {
      const api = provider(this.plugin.app);
      const taskId = api?.get("decision", this.id)?.values.taskId;
      await openLinkedTask(this.plugin.app, api, taskId);
    }, this.toolStatus), { icon: "list-checks", mods: ["small"] });
    this.taskButton.dataset.action = "open-task";
    this.toolStatus = feedbackLine(this.advanced);
    this.definitionConflicts = element(this.advanced, "div");
    this.ballotDetails = element(this.advanced, "div");
    this.factsEl = element(this.sideEl, "dl", undefined, "orbit-ui-props orbit-decisions-facts");
    this.editHint = element(this.sideEl, "p", "", "orbit-decisions-edit-hint");
    this.editHint.hidden = true;
    this.buildFooter(root);
    this.mountDiscussion(true);
  }

  buildContext() {
    this.contextEl = element(this.content, "section", undefined, "orbit-decisions-context");
    const head = element(this.contextEl, "div", undefined, "orbit-decisions-section-header");
    element(head, "h3", t("Context"), "orbit-ui-modal-section-title");
    this.contextButton = kitButton(head, "Edit context", () => this.editContext(true), { icon: "pencil", mods: ["quiet", "small"] });
    this.contextButton.dataset.action = "edit-context";
    this.contextBody = element(this.contextEl, "div", undefined, "orbit-ui-markdown orbit-decisions-context-body");
    this.contextEditor = element(this.contextEl, "div", undefined, "orbit-decisions-context-editor");
    this.contextEditor.hidden = true;
    if (this.contextOwner) this.removeChild(this.contextOwner);
    this.contextOwner = this.addChild(new Component());
    const slot = element(this.contextEditor, "div", undefined, "orbit-decisions-editor-slot");
    this.rationaleInput = lazyField(value => {
      const field = liveField(this.plugin.app, this.contextOwner, slot, { value, className: "orbit-decisions-context-input", sourcePath: () => this.sourcePath,
        placeholder: t("Why this decision, and what each option means"), minHeight: "6em",
        onChange: text => {
          if (!this.ownerDraft) return;
          this.ownerDraft.rationale = text;
          this.ownerDraft.dirty = true;
          this.updateOwnerDraftLabel();
        },
        onSubmit: () => { if (!this.contextSave.disabled) this.contextSave.click(); }, onEscape: () => this.editContext(false) });
      field.el.dataset.field = "context";
      return field;
    });
    const actions = element(this.contextEditor, "div", undefined, "orbit-decisions-actions");
    this.ownerDraftLabel = element(actions, "span", "", "orbit-decisions-draft-status");
    element(actions, "span", undefined, "orbit-ui-spacer");
    kitButton(actions, "Cancel", () => this.editContext(false), { mods: ["quiet", "small"] }).dataset.action = "cancel-context";
    this.contextSave = kitButton(actions, "Save", () => this.act(this.contextSave, () => this.saveContext(), this.contextStatus), { mods: ["primary", "small"] });
    this.contextSave.dataset.action = "save-context";
    this.contextStatus = feedbackLine(this.contextEl);
  }

  editContext(open) {
    if (open && !this.canManage) return;
    this.editingContext = open;
    if (!open) this.ownerDraft = null;
    if (open) this.holdKeys(); else this.releaseKeys();
    this.refresh();
    if (open) { this.rationaleInput.focus?.(); this.contextEl?.scrollIntoView?.({ block: "nearest" }); }
    else this.contextButton?.focus?.();
  }

  holdKeys() {
    const app = this.plugin.app;
    if (this.keyScope || typeof Scope !== "function" || !app?.keymap) return;
    this.keyScope = new Scope(app.scope);
    this.keyScope.register([], "Escape", () => { if (this.editing) this.cancelEdit(); else this.editContext(false); return false; });
    this.keyScope.register(["Mod"], "Enter", () => { (this.editing ? this.editSaveButton : this.contextSave)?.click(); return false; });
    app.keymap.pushScope(this.keyScope);
  }
  releaseKeys() {
    if (!this.keyScope) return;
    this.plugin.app?.keymap?.popScope?.(this.keyScope);
    this.keyScope = null;
  }

  buildFooter(root) {
    this.footerEl = element(root, "footer", undefined, "orbit-ui-modal-footer orbit-decisions-footer");
    const start = element(this.footerEl, "div", undefined, "orbit-decisions-footer-group");
    element(this.footerEl, "span", undefined, "orbit-ui-spacer");
    const end = element(this.footerEl, "div", undefined, "orbit-decisions-footer-group");
    this.deleteSlot = element(start, "span", undefined, "orbit-decisions-delete");
    this.renderDeleteButton(t("Click again to delete"));
    this.editButton = kitButton(start, "Edit", () => this.startEdit(), { icon: "pencil", mods: ["quiet"] });
    this.editButton.dataset.action = "edit";
    this.editButton.hidden = true;
    this.archiveButton = kitButton(start, "Archive", () => this.act(this.archiveButton, () => this.setArchived(!this.lastDecision?.archived), this.ownerStatus), { icon: "archive", mods: ["quiet"] });
    this.archiveButton.dataset.action = "archive";
    this.archiveButton.hidden = true;
    this.documentButton = kitButton(start, "Open source", () => this.plugin.guard(() => busy(this.documentButton, async () => {
      if (!await this.plugin.openDocument(this.id)) throw new Error("This decision is not in any note yet.");
      this.closeDialog?.();
    }), this.ownerStatus), { icon: "file-text", mods: ["quiet"] });
    this.documentButton.dataset.action = "open-source";
    this.documentButton.hidden = !this.documentPath;
    this.endReason = element(end, "span", "", "orbit-decisions-end-reason");
    this.endReason.setAttribute("role", "status");
    this.endReason.hidden = true;
    this.applyButton = kitButton(end, "Apply to task", () => new (require("../modals").ApplyOutcomeModal)(this.plugin, this.id).open(), { icon: "list-checks" });
    this.applyButton.dataset.action = "apply";
    this.closeButton = kitButton(end, "Start voting", () => {
      const phase = this.vote?.phase, otherWaits = phase === "ended" && this.vote.waiting === "owner" && Boolean(this.vote.result?.other);
      if (phase === "voting" || otherWaits) { void this.act(this.closeButton, () => this.endVoting(), this.ownerStatus); return; }
      if (phase === "draft") { void this.act(this.closeButton, () => this.saveOwner("open"), this.ownerStatus); return; }
      this.startReopen();
    }, { mods: ["primary"] });
    this.closeButton.dataset.action = "owner-step";
    this.editActions = element(this.footerEl, "div", undefined, "orbit-decisions-footer-group orbit-decisions-edit-actions");
    this.editActions.hidden = true;
    kitButton(this.editActions, "Cancel", () => this.cancelEdit(), { mods: ["quiet"] }).dataset.action = "cancel-edit";
    this.editSaveButton = kitButton(this.editActions, "Save changes", () => this.act(this.editSaveButton, () => this.saveEdit(), this.editing?.status || this.ownerStatus), { mods: ["primary"] });
    this.editSaveButton.dataset.action = "save-edit";
  }

  act(control, action, status) {
    return this.plugin.guard(() => busy(control, () => this.afterWrites(action), { onSlow: () => report(status, t("Still saving…"), "info") }), status);
  }

  afterWrites(action) {
    const run = (this.writes || Promise.resolve()).then(() => action());
    this.writes = run.then(() => undefined, () => undefined).then(() => this.flushQueuedBallot());
    return run;
  }

  renderDeleteButton(label) {
    if (this.deleteButton && (this.deleteLabel === label || this.deleteButton.classList.contains("is-armed"))) return;
    this.deleteLabel = label;
    this.deleteSlot.replaceChildren();
    this.deleteButton = deleteButton(this.deleteSlot, label, () => this.act(this.deleteButton, () => this.deleteDecision(), this.ownerStatus));
  }

  runPrimary() {
    const active = this.root?.ownerDocument?.activeElement;
    if (active?.closest?.(".orbit-discussion")) return;
    if (this.editing) { if (!this.editSaveButton.disabled) this.editSaveButton.click(); return; }
    if (this.otherInput?.contains?.(active)) { if (!this.saveButton.disabled) this.saveButton.click(); return; }
    if (this.editingContext) { if (!this.contextSave.disabled) this.contextSave.click(); return; }
    if (this.choosing) return;
    const target = [this.applyButton, this.closeButton].find(node => node && !node.hidden && node.classList.contains("mod-primary"));
    if (target && !target.hidden && !target.disabled) target.click();
  }

  focusComment(commentId) {
    const handle = this.discussionCleanup;
    if (typeof handle?.focus === "function" && handle.focus.length >= 1) { handle.focus(commentId); return; }
    handle?.open?.({ focus: false, scroll: true });
    const section = this.discussionEl?.parentNode;
    setTimeout(() => { if (this.alive && section) require("../../../orbit-core/collab/flash").flashElement(section, { block: "start" }); }, 60);
  }

  focusBallot() {
    const first = [...(this.optionElements?.values() || [])].map(view => view.control).find(control => !control.disabled);
    first?.focus?.();
    this.ballotEl?.scrollIntoView?.({ block: "nearest" });
  }

  mountDiscussion(force = false) {
    if (!this.discussionEl) return;
    const api = commentsApi(this.plugin.app);
    if (!force && api === this.discussionApi) return;
    this.closeDiscussion();
    this.discussionEl.replaceChildren();
    this.discussionApi = api;
    if (!api) {
      element(this.discussionEl, "p", t(COMMENTS_MISSING), "orbit-decisions-comments-missing");
      return;
    }
    this.discussionCleanup = api.renderDiscussion(this.discussionEl, {
      app: this.plugin.app, owner: this, topicKind: "decision", topicId: this.id,
      sourcePath: this.sourcePath, drafts: this.discussionDrafts, notify: () => this.refreshSoon?.(), initiallyOpen: true,
      collapsed: true, peek: 1, foldStyle: "summary",
    });
    if (this.discussionCleanup?.toggle) this.headerActions.appendChild(this.discussionCleanup.toggle);
  }

  closeDiscussion() {
    this.discussionCleanup?.();
    this.discussionCleanup = null;
  }

  followThread(archived) {
    if (this.threadArchived !== undefined && this.threadArchived !== archived) this.discussionCleanup?.refresh?.();
    this.threadArchived = archived;
  }

  refresh() {
    if (!this.alive) return;
    try {
      this.unlockControls();
      if (this.shellLanguage !== language()) {
        const advancedOpen = this.advanced.open;
        this.closeDiscussion();
        clearMarkdown(this, this.root);
        this.root.remove();
        Object.assign(this, { definitionKey: null, definitionConflictRevision: null, factCells: null, outcomeKey: null, contextKey: null, metaKey: null, deleteButton: null, deleteLabel: null, reviewKey: null, tieKey: null,
          editing: null, votesKey: null, tieBreakKey: null, linksKey: null, supersededKey: null, repairKey: null, reopenKey: null });
        this.buildShell();
        this.advanced.open = advancedOpen;
      }
      this.refreshState();
    } catch (error) {
      this.canEdit = this.canVote = false;
      this.canManage = false;
      this.bannerEl.hidden = false;
      this.bannerEl.dataset.tone = "error";
      this.bannerEl.textContent = t("Read-only: {message} Use More > Refresh after repairing the journal.", { message: errorMessage(error) });
      this.statusEl.textContent = t("Unavailable");
      this.root.dataset.state = "unavailable";
      this.statusEl.dataset.state = "unavailable";
      this.statusEl.dataset.tone = "gray";
      const keep = [this.refreshButton, this.referenceButton, this.taskButton, this.documentButton, this.historyButton, this.discussionCleanup?.toggle];
      for (const editor of [this.rationaleInput, this.otherInput]) if (editor) editor.disabled = true;
      this.lockedControls = [];
      for (const control of this.root.querySelectorAll("button, input, textarea, select")) {
        if (keep.includes(control) || control.disabled || this.discussionEl?.contains(control)) continue;
        control.disabled = true;
        this.lockedControls.push(control);
      }
    }
  }

  coldDeadline() {
    if (this.coldExpired) return t("Loading took too long.");
    if (this.coldTimer) return "";
    const win = this.root?.ownerDocument?.defaultView || globalThis;
    this.coldTimer = win.setTimeout(() => {
      this.coldTimer = null;
      this.coldExpired = true;
      this.refresh();
    }, require("../../../orbit-core/ui/load-state").LOAD_DEADLINE_MS);
    this.coldTimerWindow = win;
    return "";
  }

  endColdDeadline() {
    if (this.coldTimer) this.coldTimerWindow.clearTimeout(this.coldTimer);
    this.coldTimer = null;
    this.coldExpired = false;
  }

  unlockControls() {
    for (const control of this.lockedControls || []) control.disabled = false;
    this.lockedControls = null;
  }

  refreshState() {
    const app = this.plugin.app, api = provider(app);
    const liveDecision = effective(app, api?.get("decision", this.id));
    const decision = liveDecision || this.lastDecision;
    const stale = !api || !liveDecision;
    const diagnostics = api?.errors() || [];
    const deleted = Boolean(api) && !liveDecision && purgedDecision(app, this.id);
    const cold = Boolean(api) && !liveDecision && !deleted && coldDecision(api, this.id), warmError = cold ? this.plugin.warmErrors?.get?.(this.id) || this.coldDeadline() : "";
    if (cold) this.plugin.warmDecision?.(this.id);
    else this.endColdDeadline();
    this.actor = api ? api.getActor() || null : this.actor || null;
    this.canEdit = this.canVote = false;
    this.canManage = false;
    Object.assign(this, { manages: false, asAdmin: false });
    if (this.adminHint) this.adminHint.hidden = true;
    const linkedTaskId = decision?.values.taskId || "", canTask = canOpenTask(app, api, linkedTaskId);
    this.taskButton.hidden = !linkedTaskId;
    this.taskButton.disabled = !canTask;
    this.taskButton.title = t(boardProvider(app) ? "Open in Orbit Board" : canTask ? "Open task source note" : "Requires Orbit Board with API v1");
    this.content.hidden = this.sideEl.hidden = !decision;
    renderMarkdown(this, this.titleEl, decision?.values.title || t(deleted ? "This decision was deleted." : cold && !warmError ? "Loading decision" : "Decision unavailable"), app, this.sourcePath);
    this.mountDiscussion();
    this.followThread(Boolean(liveDecision?.archived));
    this.root.dataset.priority = "none";
    this.root.dataset.state = "unavailable";
    this.priorityEl.hidden = this.deadlineEl.hidden = this.noteChip.hidden = true;
    this.bannerEl.hidden = false;
    this.bannerEl.dataset.tone = "warning";
    const team = teamOf(api);
    this.format2 = team.decisionFormat >= 2;
    this.teamKnown = team.known;
    const vote = !stale ? this.shownVote(api, decision) : null;
    this.vote = vote;
    if (!api) {
      this.bannerEl.textContent = t("Read-only: enable Orbit Identity with API v1 and refresh its Git identity, then use Refresh here. Any displayed results are a previous snapshot.");
    } else if (!liveDecision) {
      if (cold && !warmError) this.bannerEl.dataset.tone = "info";
      this.bannerEl.textContent = deleted ? t("This decision was deleted.") : warmError ? t("This decision's older history could not be loaded: {message}", { message: warmError })
        : cold ? t("Loading this decision from older history…") : t("Decision not found. Sync the shared {path} files with your usual Git workflow, then use Refresh. No replacement is created automatically.", { path: `${place("events")}/` });
    } else if (diagnostics.length) {
      this.bannerEl.textContent = t("Read-only: the identity journal reports {count} diagnostic(s). Repair the original event files and refresh Orbit Identity. Do not delete history to silence errors.", { count: diagnostics.length });
    } else if (hasConflicts(decision) && repairable(decision)) {
      const mine = Boolean(this.actor) && decision.values.owner === this.actor;
      this.bannerEl.textContent = mine ? t("Two of your devices changed this vote at the same time. Choose what stays below; until then nobody can vote on it or change it.")
        : t("Two of {name}'s devices changed this vote at the same time. {name} resolves it; until then nobody can vote on it or change it.", { name: personName(api, decision.values.owner) });
    } else if (hasConflicts(decision)) {
      this.bannerEl.textContent = t("Read-only: this decision has unresolved conflicts. Resolve them in the journal before voting; definitions cannot be edited here.");
    } else if (vote?.phase === "ended" && vote.waiting === "owner") {
      this.bannerEl.dataset.tone = "info";
      this.bannerEl.textContent = vote.result?.other ? t("Other leads, and its answers differ, so the votes give no result. {name} chooses the result.", { name: personName(api, decision.values.owner) })
        : this.format2 ? t("Voting ended without enough votes after three extensions, so it has no result. Its owner can reopen it with a new deadline.")
          : t("Voting ended without enough votes, so it has no result. Once the team uses decision format 2, such a vote runs 3 more days.");
    } else if (vote?.counting) {
      this.bannerEl.dataset.tone = "info";
      this.bannerEl.textContent = t("The deadline has passed. The votes are being counted; the result follows at {time}.", { time: localTime(new Date(Date.parse(vote.deadline) + GRACE_MS).toISOString()) });
    } else {
      this.bannerEl.hidden = true;
    }
    if (!decision) {
      this.statusEl.textContent = t("Unavailable");
      this.statusEl.dataset.state = "unavailable";
      this.footerEl.hidden = true;
      this.renderDocumentState(null);
      return;
    }
    this.footerEl.hidden = false;
    this.lastDecision = decision;
    this.decisionRevision = revision(decision);
    const values = decision.values;
    const conflict = hasConflicts(decision);
    const tally = !stale && !conflict && vote?.tally ? vote.tally :
      { counts: {}, voters: 0, quorumMet: false, ballots: [], excluded: 0, closed: true, void: [] };
    const shown = shownValues(values, vote);
    const state = stateLabel(vote, { stale });
    this.statusEl.textContent = t(state.label);
    this.statusEl.dataset.state = state.state;
    this.statusEl.dataset.tone = state.tone;
    this.root.dataset.state = state.state;
    const note = stateNote(vote, api, decision);
    this.noteChip.hidden = !note;
    if (note) { this.noteChip.textContent = note.text; this.noteChip.dataset.tone = note.tone; }
    const priority = priorityOf(values);
    this.root.dataset.priority = priority;
    this.priorityEl.textContent = priority === "none" ? "" : t(PRIORITY_LABELS[priority]);
    this.priorityEl.dataset.tone = PRIORITY_TONES[priority] || "gray";
    this.priorityEl.hidden = priority === "none" || shown.status === "closed";
    const deadline = vote?.deadline || values.closesAt || "";
    if (deadline && !conflict) {
      this.deadlineEl.textContent = t(vote?.phase === "ended" ? "Ended {date}" : "Closes {date}", { date: dateLabel(deadline) });
      this.deadlineEl.dataset.tone = "gray";
      this.deadlineEl.hidden = vote?.phase === "closed" || (Boolean(note) && vote?.phase === "voting");
    }
    const allowed = !values.eligible?.length || values.eligible.includes(this.actor);
    const writable = !stale && !conflict && !diagnostics.length && Boolean(this.actor);
    const archived = Boolean(decision.archived);
    this.archived = archived;
    this.archivedDerived = archived && decision.archived?.derived === "document-deleted";
    this.root.dataset.archived = String(archived);
    this.archivedChip.hidden = !archived;
    this.archivedEl.hidden = !archived;
    if (archived) this.archivedEl.textContent = archivedText(api, decision.archived);
    this.canVote = writable && allowed && vote?.phase === "voting" && !vote.counting && !archived;
    this.canEdit = this.canVote;
    const access = adminAccess(api, this.actor);
    this.manages = Boolean(this.actor) && (values.owner === this.actor || access.admin);
    this.asAdmin = this.manages && values.owner !== this.actor;
    this.canManage = writable && this.manages && !archived;
    this.canArchive = writable && this.manages && typeof api?.archive === "function" && !this.archivedDerived;
    this.review = !stale ? reviewsByDecision(app).get(this.id) || null : null;
    this.renderDocumentState(decision);
    this.reviewWritable = writable && !archived;
    this.renderReview(this.review);
    this.historyButton.hidden = Boolean(this.review);
    this.renderMeta(values, api, decision);
    this.renderFacts(values, api, stale || conflict, vote);
    if (this.definitionConflictRevision !== this.decisionRevision) {
      showConflicts(this.definitionConflicts, decision, api);
      this.definitionConflictRevision = this.decisionRevision;
    }
    this.renderOutcome(shown, decision, tally, stale || conflict, vote);
    this.renderTally(shown, tally, stale || conflict, api);
    const own = this.actor && api ? api.get("ballot", `${this.id}--${this.actor}`) : null;
    this.ownBallot = own;
    this.ownRevision = revision(own);
    this.updateDraft(own, values, (tally.void || []).some(entry => entry.actor === this.actor));
    if (Array.isArray(values.options) && values.options.length >= 2) this.ensureBallot(values);
    if (this.ballotHeading) this.updateBallot(shown, tally, own, { stale, conflict, allowed, diagnostics });
    this.renderOther(tally);
    this.updateOwner(values, api, stale || conflict, vote);
    this.renderVotes(shown, decision, tally, api);
    this.renderTieBreak(values, decision, vote, api, writable);
    this.renderRepair(decision, api, !stale && !diagnostics.length && Boolean(this.actor) && !archived);
    this.renderReopen(values, vote, api);
    const incoming = stale ? [] : linksTo(journalListing(api, "decision"), this.id);
    this.renderSuperseded(incoming);
    this.renderLinks(values, decision, api, incoming, writable && !conflict);
    this.renderEditMode(values, decision, stale || conflict);
    this.renderAdminHint(values, api, writable);
    this.scheduleDeadline(vote?.deadline || "", vote?.phase || "");
  }

  renderDocumentState(decision) {
    const info = decision ? decisionDocuments(this.plugin).of(decision, this.review) : null;
    const key = `${documentStateKey(info)}|${language()}`;
    if (this.documentStateKey === key) return;
    this.documentStateKey = key;
    this.documentChip?.remove();
    this.documentChip = documentStateChip(this.chipsEl, info, { size: "m" });
    if (this.documentChip) this.chipsEl.insertBefore(this.documentChip, this.reviewChip);
  }

  renderReview(review) {
    this.reviewChip.hidden = !review;
    this.reviewEl.hidden = !review;
    const key = JSON.stringify([review, this.reviewWritable, language()]);
    if (this.reviewKey === key) return;
    this.reviewKey = key;
    this.reviewBody.replaceChildren();
    if (!review) return;
    const app = this.plugin.app;
    element(this.reviewBody, "h3", t("Reviewed page"), "orbit-ui-modal-section-title");
    const row = element(this.reviewBody, "div", undefined, "orbit-decisions-review-row");
    const page = kitButton(row, "", () => this.plugin.guard(async () => { await this.plugin.openPage(review.path); this.closeDialog?.(); }, this.reviewStatus), { icon: "file-text", mods: ["link"] });
    setLabel(page, review.title);
    page.classList.add("orbit-decisions-review-page");
    page.title = review.path;
    stateChip(row, review.state); roundChip(row, review.round);
    element(row, "span", undefined, "orbit-ui-spacer");
    const steps = this.reviewWritable ? review.next.filter(to => !Object.values(VERDICT_STEPS).includes(to)) : [];
    reviewSteps(row, review, { app, steps, report: (text, tone) => report(this.reviewStatus, text, tone === "error" ? "error" : "success"), onDone: () => this.refresh() });
    kitButton(row, "Review trajectory", () => this.plugin.guard(() => openTrajectory(app, review.path), this.reviewStatus), { icon: "git-graph", mods: ["quiet", "small"] });
  }

  renderMeta(values, api, decision) {
    const key = JSON.stringify([values.owner, decision.history?.[0]?.at, language()]);
    if (this.metaKey === key) return;
    this.metaKey = key;
    this.metaEl.replaceChildren();
    if (values.owner) {
      api?.renderPerson?.(this.metaEl, values.owner);
      element(this.metaEl, "span", t("Proposed by {name}", { name: personName(api, values.owner) }), "orbit-ui-meta-plain");
    }
    const created = decision.history?.[0]?.at;
    if (created) element(this.metaEl, "span", dateLabel(created, false));
  }

  renderFacts(values, api, unavailable, vote = null) {
    if (!this.factCells) {
      this.factCells = {};
      for (const [key, label] of [["owner", "Owner"], ["mode", "Voting mode"], ["eligible", "Eligible voters"], ["quorum", "Quorum"], ["deadline", "Deadline"],
        ["priority", "Priority"], ["taskId", "Linked task"], ["permission", "Permission"]]) {
        const term = element(this.factsEl, "dt", t(label));
        const cell = element(this.factsEl, "dd");
        this.factCells[key] = { cell, term, text: element(cell, "span", "", "orbit-decisions-fact") };
      }
      const pick = (key, build) => {
        const control = element(this.factCells[key].cell, "select", undefined, "dropdown orbit-decisions-prop-select");
        control.dataset.field = key;
        control.setAttribute("aria-label", t({ priority: "Priority", taskId: "Linked task", permission: "Permission" }[key]));
        build(control);
        control.addEventListener("change", () => {
          const value = control.value;
          void this.act(null, () => this.saveOwnerField(key, value), this.ownerStatus);
        });
        return control;
      };
      this.priorityInput = pick("priority", control => { for (const value of PRIORITY_ORDER) option(control, value, t(PRIORITY_LABELS[value])); });
      this.taskInput = element(this.factCells.taskId.cell, "div", undefined, "orbit-decisions-task-picker");
      this.taskInput.dataset.field = "taskId";
      this.permissionInput = pick("permission", control => { for (const [value, label] of Object.entries(PERMISSION_LABELS)) option(control, value, t(label)); });
      this.peopleKey = null;
    }
    const cells = this.factCells, owner = Boolean(this.manages) && !this.archived;
    const setText = (key, text) => { cells[key].text.textContent = text; };
    const peopleKey = JSON.stringify([values.owner || "", values.eligible || [], membersKey(api), language()]);
    if (this.peopleKey !== peopleKey) {
      this.peopleKey = peopleKey;
      cells.owner.text.replaceChildren();
      if (values.owner) person(cells.owner.text, api, values.owner); else setText("owner", t("Unknown"));
      cells.eligible.text.replaceChildren();
      if (values.eligible?.length) for (const login of values.eligible) api?.renderPerson?.(cells.eligible.text, login);
      else setText("eligible", t("All identified members"));
    }
    setText("mode", t(values.mode === "multiple" ? "Multiple choices" : "Single choice") + (values.allowOther ? t(" · Other allowed") : ""));
    setText("quorum", values.quorum ? t("{count} voters", { count: values.quorum }) : t("No minimum"));
    const effectiveDeadline = vote?.deadline || values.closesAt;
    setText("deadline", effectiveDeadline ? dateLabel(effectiveDeadline) : t("No deadline"));
    const linked = !this.format2 && values.taskId
      ? (api?.get?.("task", values.taskId)?.values?.title || t("Linked task unavailable"))
      : t("None");
    setText("priority", t(PRIORITY_LABELS[priorityOf(values)]));
    setText("taskId", linked);
    setText("permission", t(PERMISSION_LABELS[values.permission || "team"] || "Unavailable"));
    for (const [key, control] of [["priority", this.priorityInput], ["taskId", this.taskInput], ["permission", this.permissionInput]]) {
      cells[key].text.hidden = owner;
      control.hidden = !owner;
      control.disabled = !this.canManage || unavailable;
    }
    cells.taskId.term.hidden = cells.taskId.cell.hidden = Boolean(this.format2);
    if (owner) {
      const locked = !this.canManage || unavailable, canOpen = canOpenTask(this.plugin.app, api, values.taskId || "");
      const key = JSON.stringify([values.taskId || "", locked, canOpen, api?.get?.("task", values.taskId)?.heads || null, language()]);
      if (this.taskInput.dataset.key !== key) {
        this.taskInput.dataset.key = key;
        taskChooser(this.plugin.app, this.taskInput, {
          taskId: values.taskId || "", locked,
          open: canOpen ? id => this.plugin.guard(() => openLinkedTask(this.plugin.app, provider(this.plugin.app), id), this.ownerStatus) : null,
          choose: id => this.act(null, () => this.saveOwnerField("taskId", id), this.ownerStatus),
        });
      }
      const active = this.root.ownerDocument?.activeElement;
      if (active !== this.priorityInput) this.priorityInput.value = priorityOf(values);
      if (active !== this.permissionInput) this.permissionInput.value = values.permission || "team";
    }
  }

  renderOutcome(values, decision, tally, unavailable = false, vote = null) {
    const explained = outcomeRationale(decision);
    const multiple = values.status === "closed" && !values.outcome && values.mode === "multiple" && !unavailable && Boolean(tally);
    const counts = multiple ? resultCounts(values, tally).map(item => [item.label, item.count]) : [];
    const selected = values.outcome ? values.options?.find(item => item.id === values.outcome)?.label || t(values.outcome === "other" ? "Other" : "Unavailable outcome") : "";
    const breaker = vote?.decidedBy === "tiebreak" ? decision.tiebreak?.actor || "" : "";
    const outcomeKey = JSON.stringify([selected, explained ? values.rationale : "", counts, breaker, language()]);
    if (this.outcomeKey !== outcomeKey) {
      this.outcomeKey = outcomeKey;
      clearMarkdown(this, this.outcomeEl);
      this.outcomeEl.replaceChildren();
      if (selected || multiple) {
        const head = element(this.outcomeEl, "div", undefined, "orbit-decisions-outcome-head");
        if (typeof setIcon === "function") setIcon(element(head, "span", undefined, "orbit-decisions-glyph"), "check-circle-2");
        element(head, "strong", t("Outcome"));
        if (breaker) element(head, "span", t("{name} broke the tie", { name: personName(provider(this.plugin.app), breaker) }), "orbit-decisions-outcome-note");
        if (selected) {
          renderMarkdown(this, element(this.outcomeEl, "div", undefined, "orbit-decisions-outcome-label"), selected, this.plugin.app, this.sourcePath);
          if (explained) renderMarkdown(this, element(this.outcomeEl, "div", undefined, "orbit-decisions-outcome-rationale"), values.rationale, this.plugin.app, this.sourcePath);
        } else {
          element(head, "span", t("Multiple choices · final counts"), "orbit-decisions-outcome-note");
          const list = element(this.outcomeEl, "ol", undefined, "orbit-decisions-result-counts");
          for (const [label, count] of counts) {
            const row = element(list, "li", undefined, "orbit-decisions-result-row");
            renderMarkdown(this, element(row, "div", undefined, "orbit-decisions-result-label"), label, this.plugin.app, this.sourcePath);
            element(row, "span", t(count === 1 ? "1 vote" : "{count} votes", { count }), "orbit-decisions-result-count");
          }
        }
      }
    }
    this.outcomeEl.hidden = !selected && !multiple;
    const context = explained ? "" : values.rationale || "";
    const contextKey = JSON.stringify([context, language()]);
    if (this.contextKey !== contextKey) {
      this.contextKey = contextKey;
      clearMarkdown(this, this.contextBody);
      this.contextBody.replaceChildren();
      if (context) renderMarkdown(this, this.contextBody, context, this.plugin.app, this.sourcePath);
    }
    const editable = this.canManage && !explained && !this.review;
    if (this.editingContext && !editable && !this.busy) { this.editingContext = false; this.releaseKeys(); }
    this.contextBody.hidden = !context || this.editingContext;
    this.contextEditor.hidden = !this.editingContext;
    if (this.editingContext) this.rationaleInput.materialize();
    this.contextButton.hidden = !editable || this.editingContext;
    this.contextButton.disabled = !editable;
    setLabel(this.contextButton, t(context ? "Edit context" : "Add context"));
    this.contextEl.hidden = !context && !this.editingContext && this.contextButton.hidden;
  }

  scheduleDeadline(deadline, phase) {
    clearTimeout(this.deadlineTimer);
    const remaining = Date.parse(deadline) - Date.now(), next = remaining > 0 ? remaining : remaining + GRACE_MS > 0 ? remaining + GRACE_MS : NaN;
    if ((phase === "voting" || phase === "ended") && Number.isFinite(next)) {
      this.deadlineTimer = setTimeout(() => this.refresh(), Math.min(next + 25, 2147483647));
    }
  }
}

class DecisionModal extends Modal {
  constructor(plugin, id, { discussion = false, ballot = false, commentId = "" } = {}) {
    super(plugin.app);
    this.plugin = plugin;
    this.id = id;
    this.discussion = discussion;
    this.ballot = ballot;
    this.commentId = typeof commentId === "string" ? commentId : "";
  }

  onOpen() {
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "mod-wide", "orbit-decisions-modal", "orbit-decisions-reader-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    this.contentEl.classList.add("orbit-decisions-dialog");
    this.child = new DecisionRenderChild(this.contentEl, this.plugin, this.id, "", { close: () => this.close() });
    this.child.load();
    if (this.child.titleId) this.modalEl.setAttribute("aria-labelledby", this.child.titleId);
    if (this.commentId) this.child.focusComment?.(this.commentId);
    else if (this.discussion) this.child.discussionCleanup?.open?.({ scroll: true });
    if (this.ballot && !this.commentId) this.child.focusBallot?.();
    if (typeof this.scope?.register === "function") this.scope.register(["Mod"], "Enter", () => { this.child?.runPrimary?.(); return false; });
  }

  onClose() {
    this.child?.unload();
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
  }
}

function workspaceRecordsMoved(detail) {
  const records = detail?.records;
  if (!records || typeof records !== "object") return true;
  return Boolean(detail.archived || detail.restored || records.changed?.length || records.removed?.length || records.headsOnly?.length);
}

function mix(target, ...parts) {
  for (const part of parts) for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(part.prototype))) if (name !== "constructor") Object.defineProperty(target.prototype, name, descriptor);
}
mix(DecisionRenderChild, require("./ballot"), require("./owner"), require("./edit"), require("./links"));

module.exports = { DecisionRenderChild, DecisionModal };
