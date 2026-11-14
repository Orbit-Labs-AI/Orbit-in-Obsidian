"use strict";

// The decision dialog (DecisionRenderChild in a DecisionModal): its shell, context, properties, results and refresh. Its
// ballot, owner steps, editing and links are methods of the same class, kept in the files beside this one.
const { Modal, Component, MarkdownRenderChild, Scope, setIcon } = require("obsidian");
const { t, language } = require("../../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../../orbit-core/runtime/schedule");
const { adminAccess } = require("../admin");
const { place } = require("../../../orbit-core/collab/store-layout");
const { deleteButton } = require("../../../orbit-collab-core/delete-button");
const { openTrajectory, openDecisionHistory, reviewsByDecision, reviewSteps, stateChip, roundChip, VERDICT_STEPS, journalListing } = require("../../../orbit-core/collab/trajectory");
const { flashElement } = require("../../../orbit-core/collab/reveal");
const { outcomeRationale, repairable, GRACE_MS } = require("../results");
const { linksTo } = require("../editing");
const { element, kitButton, setLabel, chip, advancedSection, option, liveField, uniqueId, feedbackLine, report, personName, person, clearMarkdown, renderMarkdown } = require("../ui");
const { errorMessage } = require("../errors");
const { PRIORITY_ORDER, PRIORITY_LABELS, PRIORITY_TONES, PERMISSION_LABELS, priorityOf, hasConflicts, revision, teamOf, dateLabel, voteState, stateLabel, stateNote, shownValues, purgedDecision, coldDecision, resultCounts, archivedText, effective, showConflicts, localTime } = require("../vote-view");
const { provider, boardProvider, canOpenTask, openLinkedTask, COMMENTS_MISSING, commentsApi } = require("../providers");
const { taskChooser, tasksFor } = require("../tasks");
const { decisionBlock } = require("../blocks");
const { ApplyOutcomeModal } = require("../modals");

// The decision view used by the dialog: hero, a main column (outcome, context, ballot, results, discussion, More) and a
// properties panel, with owner actions in a sticky footer. Note blocks use the compact DecisionCardChild instead.
class DecisionRenderChild extends MarkdownRenderChild {
  // `dialog` marks the instance a decision dialog hosts; `close` closes that dialog (after deletion, or to open the note).
  constructor(containerEl, plugin, id, sourcePath = "", { dialog = false, close = null } = {}) {
    super(containerEl);
    this.plugin = plugin;
    this.id = id;
    this.sourcePath = sourcePath;
    this.dialog = dialog;
    this.closeDialog = close;
    this.drafts = new Map();
    this.discussionDrafts = new Map();
    this.busy = false;
    this.alive = false;
    // The owner's tie-break choice (End voting on a tie the owner breaks) and the inline context editor.
    this.choosing = false;
    this.editingContext = false;
    // Decision format 2: the owner's edit of the definition (null when not editing).
    this.editing = null;
  }

  onload() {
    this.alive = true;
    this.plugin.renderers.add(this);
    this.register(() => {
      // Closing the dialog saves a multiple-choice ballot that waits for its pause, or one queued behind a running save.
      if (this.ballotTimer || this.ballotQueued) { this.closing = true; this.flushBallot(); }
      this.alive = false;
      this.plugin.renderers.delete(this);
      clearTimeout(this.deadlineTimer);
      this.releaseKeys();
      this.closeDiscussion();
      clearMarkdown(this, this.root);
      this.root?.remove();
    });
    this.buildShell();
    // One change fires several of these events: the card redraws once per animation frame for all of them (0.1.0).
    const soon = this.refreshSoon = frameBatched(() => this.refresh(), () => this.root?.ownerDocument?.defaultView);
    this.register(() => soon.cancel());
    for (const event of ["orbit-collab:changed", "orbit-identity:changed", "orbit-workspace:changed", "orbit-language:changed", "orbit-reviews:changed", "orbit-identity:lifecycle", "layout-change"]) {
      this.registerEvent(this.plugin.app.workspace.on(event, soon));
    }
    // A review decision shows its page's state, which changes with the page's front matter.
    const cache = this.plugin.app.metadataCache;
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", file => { if (this.review && file?.path === this.review.path) soon(); }));
    this.refresh();
    // The document button appears once the decision's note is known.
    void Promise.resolve(this.plugin.locate?.(this.id)).then(found => {
      this.documentPath = found || null;
      if (this.alive && this.documentButton) this.documentButton.hidden = !found;
    }).catch(() => {});
  }

  buildShell() {
    this.shellLanguage = language();
    this.titleId ||= uniqueId("orbit-decision-title");
    const root = this.root = element(this.containerEl, "section", undefined, "orbit-decisions-view");
    // Named by the visible question; a container aria-label would become a hover tooltip.
    root.setAttribute("aria-labelledby", this.titleId);
    const hero = element(root, "header", undefined, "orbit-ui-modal-hero orbit-decisions-hero");
    this.titleEl = element(hero, "div", t("Loading decision"), "orbit-decisions-question");
    this.titleEl.id = this.titleId;
    this.titleEl.setAttribute("role", "heading");
    this.titleEl.setAttribute("aria-level", "2");
    // Decision format 2: while its owner edits the vote, the question is this field.
    this.titleInput = element(hero, "input", undefined, "orbit-decisions-title-input orbit-decisions-edit-title");
    this.titleInput.type = "text";
    this.titleInput.setAttribute("aria-label", t("Question"));
    this.titleInput.placeholder = t("What needs to be decided?");
    this.titleInput.hidden = true;
    this.titleInput.dataset.field = "title";
    this.titleInput.addEventListener("input", () => this.renderEditEffects());
    const chips = element(hero, "div", undefined, "orbit-decisions-chips");
    this.statusEl = chip(chips, "", "gray", "orbit-decisions-status");
    this.archivedChip = chip(chips, t("Archived"), "gray", "orbit-decisions-archived-chip");
    this.reviewChip = chip(chips, t("Page review"), "cyan", "orbit-decisions-review-chip");
    // What the vote still waits for: a tie-break, or (decision format 2) the deadline it moved to.
    this.noteChip = chip(chips, "", "orange", "orbit-decisions-state-note");
    this.deadlineEl = chip(chips, "", "gray", "orbit-decisions-deadline");
    this.priorityEl = chip(chips, "", "gray", "orbit-decisions-priority");
    this.noteChip.hidden = this.deadlineEl.hidden = this.priorityEl.hidden = this.archivedChip.hidden = this.reviewChip.hidden = true;
    const line = element(hero, "div", undefined, "orbit-decisions-hero-line");
    this.metaEl = element(line, "div", undefined, "orbit-ui-meta orbit-decisions-meta");
    // The decision's Git-style history. A review decision's history is its page's trajectory, in the review section.
    this.historyButton = kitButton(line, "Change history", () => this.plugin.guard(async () => this.plugin.track?.(await openDecisionHistory(this.plugin.app, this.id, { fromDialog: this.dialog })), this.ownerStatus),
      { icon: "git-graph", mods: ["quiet", "small"] });
    // Archived: one muted line naming who archived it and when; the dialog below is read-only.
    this.archivedEl = element(root, "div", "", "orbit-ui-banner orbit-decisions-archived-banner");
    this.archivedEl.setAttribute("role", "status"); this.archivedEl.hidden = true;
    this.bannerEl = element(root, "div", "", "orbit-ui-banner orbit-decisions-banner");
    this.bannerEl.dataset.tone = "warning";
    this.bannerEl.setAttribute("role", "status");
    // A decision that another one supersedes says so at the top, with a link to the newer one (decision format 2).
    this.supersededEl = element(root, "div", undefined, "orbit-ui-banner orbit-decisions-superseded");
    this.supersededEl.dataset.tone = "info";
    this.supersededEl.hidden = true;
    const layout = element(root, "div", undefined, "orbit-decisions-layout");
    this.content = element(layout, "div", undefined, "orbit-decisions-main");
    this.sideEl = element(layout, "aside", undefined, "orbit-decisions-side");
    // Two of the owner's devices changed the vote's status, result or deadline at once: its owner picks what stays, or
    // recomputes it from the votes, before anything else can change.
    this.repairEl = element(this.content, "section", undefined, "orbit-decisions-owner orbit-decisions-repair");
    this.repairEl.hidden = true;
    // A review decision: the reviewed page with its state, the steps its options do not cover, and its trajectory.
    this.reviewEl = element(this.content, "section", undefined, "orbit-decisions-review");
    this.reviewEl.hidden = true;
    this.reviewBody = element(this.reviewEl, "div", undefined, "orbit-decisions-review-body");
    this.reviewStatus = feedbackLine(this.reviewEl);
    // The owner's edit of the vote (decision format 2): options, rules and what saving does; it replaces the other
    // sections while open.
    this.editEl = element(this.content, "section", undefined, "orbit-decisions-edit");
    this.editEl.hidden = true;
    this.outcomeEl = element(this.content, "div", undefined, "orbit-decisions-outcome");
    this.buildContext();
    this.ballotEl = element(this.content, "section", undefined, "orbit-decisions-ballot");
    // A multiple-choice ballot waiting for its pause saves once focus leaves the ballot.
    const ballotEl = this.ballotEl;
    ballotEl.addEventListener("focusout", event => { if (!ballotEl.contains(event.relatedTarget)) this.flushBallot(); });
    this.tallyEl = element(this.content, "div", undefined, "orbit-decisions-tally");
    // Ballots after an edit: cast before it (still counted; their voters check again) or void, with the reason.
    this.votesEl = element(this.content, "section", undefined, "orbit-decisions-votes");
    this.votesEl.hidden = true;
    this.otherResults = element(this.content, "section", undefined, "orbit-decisions-other-results");
    // The owner's tie-break: a small choice among the tied options, shown when End voting meets a tie the owner breaks.
    this.ownerEl = element(this.content, "section", undefined, "orbit-decisions-owner");
    this.ownerEl.hidden = true;
    // The team's tie-breaker for another member's vote (decision format 2): the tied options, or the choice recorded.
    this.tieBreakEl = element(this.content, "section", undefined, "orbit-decisions-owner orbit-decisions-tiebreak");
    this.tieBreakEl.hidden = true;
    // Reopening a vote whose deadline passed (decision format 2): the new deadline, since ballots count only until then.
    this.reopenEl = element(this.content, "section", undefined, "orbit-decisions-owner orbit-decisions-reopen");
    this.reopenEl.hidden = true;
    this.ownerStatus = feedbackLine(this.content);
    // An admin on another member's decision reads, quietly, whose decision their changes go to.
    this.adminHint = element(this.sideEl, "p", "", "orbit-decisions-admin-hint");
    this.adminHint.hidden = true;
    // Links to tasks, pages and other decisions, and the decisions that link here (decision format 2).
    this.linksEl = element(this.content, "section", undefined, "orbit-decisions-links");
    this.linksEl.hidden = true;
    this.linksBody = element(this.linksEl, "div");
    this.linksStatus = feedbackLine(this.linksEl);
    const thread = element(this.content, "section", undefined, "orbit-decisions-thread");
    const head = element(thread, "div", undefined, "orbit-decisions-section-header");
    element(head, "h3", t("Discussion"), "orbit-ui-modal-section-title");
    this.headerActions = element(head, "div", undefined, "orbit-decisions-section-actions");
    // The thread and composer open inline in the decision view; never a floating or modal card.
    this.discussionEl = element(thread, "div", undefined, "orbit-decisions-discussion");
    this.advanced = advancedSection(this.content);
    const tools = element(this.advanced, "div", undefined, "orbit-decisions-toolbar");
    this.referenceButton = kitButton(tools, "Copy reference", () => this.plugin.guard(async () => {
      await this.plugin.copy(decisionBlock(this.id));
      report(this.toolStatus, t("Copied decision reference."));
    }, this.toolStatus), { icon: "copy", mods: ["small"] });
    this.referenceButton.title = t("Copy the Markdown decision reference");
    this.refreshButton = kitButton(tools, "Refresh", () => this.plugin.guard(async () => {
      const api = provider(this.plugin.app);
      if (!api) throw new Error("Enable Orbit Identity with API v1, then refresh again.");
      try { await api.refresh(); } finally { this.refresh(); }
    }, this.toolStatus), { icon: "refresh-cw", mods: ["small"] });
    this.taskButton = kitButton(tools, "Open linked task", () => this.plugin.guard(async () => {
      const api = provider(this.plugin.app);
      const taskId = api?.get("decision", this.id)?.values.taskId;
      await openLinkedTask(this.plugin.app, api, taskId);
    }, this.toolStatus), { icon: "list-checks", mods: ["small"] });
    this.toolStatus = feedbackLine(this.advanced);
    this.definitionConflicts = element(this.advanced, "div");
    this.ballotDetails = element(this.advanced, "div");
    this.factsEl = element(this.sideEl, "dl", undefined, "orbit-ui-props orbit-decisions-facts");
    // Before decision format 2 the owner reads once, quietly, that editing the vote comes with it.
    this.editHint = element(this.sideEl, "p", "", "orbit-decisions-edit-hint");
    this.editHint.hidden = true;
    this.buildFooter(root);
    this.mountDiscussion(true);
  }

  // Context (the decision's rationale field): background for voters as Markdown. Its owner edits it in place; rationale
  // is not a definition field, so this works with every installed build. A draft survives refreshes.
  buildContext() {
    this.contextEl = element(this.content, "section", undefined, "orbit-decisions-context");
    const head = element(this.contextEl, "div", undefined, "orbit-decisions-section-header");
    element(head, "h3", t("Context"), "orbit-ui-modal-section-title");
    this.contextButton = kitButton(head, "Edit context", () => this.editContext(true), { icon: "pencil", mods: ["quiet", "small"] });
    this.contextBody = element(this.contextEl, "div", undefined, "orbit-ui-markdown orbit-decisions-context-body");
    this.contextEditor = element(this.contextEl, "div", undefined, "orbit-decisions-context-editor");
    this.contextEditor.hidden = true;
    // Live Preview while typing: Mod+Enter saves, Escape cancels (a link or @ suggestion takes Escape first).
    if (this.contextOwner) this.removeChild(this.contextOwner);
    this.contextOwner = this.addChild(new Component());
    this.rationaleInput = liveField(this.plugin.app, this.contextOwner, this.contextEditor, { className: "orbit-decisions-context-input", sourcePath: () => this.sourcePath,
      placeholder: t("Why this decision, and what each option means"), minHeight: "6em",
      onChange: text => {
        if (!this.ownerDraft) return;
        this.ownerDraft.rationale = text;
        this.ownerDraft.dirty = true;
        this.updateOwnerDraftLabel();
      },
      onSubmit: () => { if (!this.contextSave.disabled) this.contextSave.click(); }, onEscape: () => this.editContext(false) });
    this.rationaleInput.el.dataset.field = "context";
    const actions = element(this.contextEditor, "div", undefined, "orbit-decisions-actions");
    this.ownerDraftLabel = element(actions, "span", "", "orbit-decisions-draft-status");
    element(actions, "span", undefined, "orbit-ui-spacer");
    kitButton(actions, "Cancel", () => this.editContext(false), { mods: ["quiet", "small"] });
    this.contextSave = kitButton(actions, "Save", () => this.plugin.guard(() => this.saveContext(), this.contextStatus), { mods: ["primary", "small"] });
    this.contextStatus = feedbackLine(this.contextEl);
  }

  // Opening the editor starts from the saved context (or a kept draft); Escape or Cancel closes it without saving.
  editContext(open) {
    if (open && !this.canManage) return;
    this.editingContext = open;
    if (!open) this.ownerDraft = null;
    if (open) this.holdKeys(); else this.releaseKeys();
    this.refresh();
    if (open) { this.rationaleInput.focus?.(); this.contextEl?.scrollIntoView?.({ block: "nearest" }); }
    else this.contextButton?.focus?.();
  }

  // While the context editor or the edit of the vote is open, Escape cancels it instead of closing the dialog, and
  // Mod+Enter saves it.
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

  // Footer: delete (owner) and navigation start; the owner's next step ends it.
  buildFooter(root) {
    this.footerEl = element(root, "footer", undefined, "orbit-ui-modal-footer orbit-decisions-footer");
    const start = element(this.footerEl, "div", undefined, "orbit-decisions-footer-group");
    element(this.footerEl, "span", undefined, "orbit-ui-spacer");
    const end = element(this.footerEl, "div", undefined, "orbit-decisions-footer-group");
    this.deleteSlot = element(start, "span", undefined, "orbit-decisions-delete");
    this.renderDeleteButton(t("Click again to delete"));
    // Decision format 2: the owner edits a draft or open vote in place (question, options, rules, voters, deadline).
    this.editButton = kitButton(start, "Edit", () => this.startEdit(), { icon: "pencil", mods: ["quiet"] });
    this.editButton.hidden = true;
    // The owner archives a decision (read-only, listed apart) or brings it back.
    this.archiveButton = kitButton(start, "Archive", () => this.plugin.guard(() => this.setArchived(!this.lastDecision?.archived), this.ownerStatus), { icon: "archive", mods: ["quiet"] });
    this.archiveButton.hidden = true;
    this.documentButton = kitButton(start, "Open source", () => this.plugin.guard(async () => {
      if (!await this.plugin.openDocument(this.id)) throw new Error("This decision is not in any note yet.");
      this.closeDialog?.();
    }, this.ownerStatus), { icon: "file-text", mods: ["quiet"] });
    this.documentButton.hidden = !this.documentPath;
    // Why End voting is refused right now (no votes, below the quorum, a tie someone else breaks), beside the button.
    this.endReason = element(end, "span", "", "orbit-decisions-end-reason");
    this.endReason.setAttribute("role", "status");
    this.endReason.hidden = true;
    this.applyButton = kitButton(end, "Apply to task", () => new ApplyOutcomeModal(this.plugin, this.id).open(), { icon: "list-checks" });
    // The owner's next step, from the vote's computed phase: Start voting (draft), End voting (voting, before its effective
    // deadline; the result follows from the votes), Reopen voting (ended or closed).
    this.closeButton = kitButton(end, "Start voting", () => {
      const phase = this.vote?.phase, otherWaits = phase === "ended" && this.vote.waiting === "owner" && Boolean(this.vote.result?.other);
      // Ending a vote, or (decision format 2) choosing the result of one that "Other" leads, goes through End voting.
      if (phase === "voting" || otherWaits) { void this.plugin.guard(() => this.endVoting(), this.ownerStatus); return; }
      if (phase === "draft") { void this.plugin.guard(() => this.saveOwner("open"), this.ownerStatus); return; }
      this.startReopen();
    }, { mods: ["primary"] });
    // While the owner edits the vote, Cancel and Save changes stand in for every other footer control.
    this.editActions = element(this.footerEl, "div", undefined, "orbit-decisions-footer-group orbit-decisions-edit-actions");
    this.editActions.hidden = true;
    kitButton(this.editActions, "Cancel", () => this.cancelEdit(), { mods: ["quiet"] });
    this.editSaveButton = kitButton(this.editActions, "Save changes", () => this.plugin.guard(() => this.saveEdit(), this.editing?.status || this.ownerStatus), { mods: ["primary"] });
  }

  // The shared two-step delete (discussion.js). Its armed text names what goes with the decision, so it is
  // rebuilt when those counts change, never while armed.
  renderDeleteButton(label) {
    if (this.deleteButton && (this.deleteLabel === label || this.deleteButton.classList.contains("is-armed"))) return;
    this.deleteLabel = label;
    this.deleteSlot.replaceChildren();
    this.deleteButton = deleteButton(this.deleteSlot, label, () => this.plugin.guard(() => this.deleteDecision(), this.ownerStatus));
  }

  // Cmd/Ctrl+Enter in the dialog: save an Other answer or the context being edited, else the footer's primary step. A
  // tie waiting for the owner's choice needs a click on one of the tied options.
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

  // Scrolls the discussion to one comment and flashes it. Discussion modules before 2026-10-22 have no comment focus
  // (their focus() takes no ID); the whole discussion flashes instead.
  focusComment(commentId) {
    const handle = this.discussionCleanup;
    if (typeof handle?.focus === "function" && handle.focus.length >= 1) { handle.focus(commentId); return; }
    handle?.open?.({ focus: false, scroll: true });
    const section = this.discussionEl?.parentNode;
    setTimeout(() => { if (this.alive && section) flashElement(section, { block: "start" }); }, 60);
  }

  focusBallot() {
    const first = [...(this.optionElements?.values() || [])].map(view => view.control).find(control => !control.disabled);
    first?.focus?.();
    this.ballotEl?.scrollIntoView?.({ block: "nearest" });
  }

  // Orbit Comments renders the thread. Without it the dialog shows one muted line; `force` remounts after a new or
  // unloading Comments instance, whose predecessor's threads are gone.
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
    // Open, but folded to the latest comment behind a one-line summary.
    this.discussionCleanup = api.renderDiscussion(this.discussionEl, {
      app: this.plugin.app, owner: this, topicKind: "decision", topicId: this.id,
      sourcePath: this.sourcePath, drafts: this.discussionDrafts, notify: () => this.refreshSoon?.(), initiallyOpen: true,
      collapsed: true, peek: 1, foldStyle: "summary",
    });
    // The count toggle joins the section header; the component keeps its handler and cleanup.
    if (this.discussionCleanup?.toggle) this.headerActions.appendChild(this.discussionCleanup.toggle);
  }

  closeDiscussion() {
    this.discussionCleanup?.();
    this.discussionCleanup = null;
  }

  // The thread refreshes itself on journal and workspace events; only an archive by derivation (a page deleted or
  // restored) reaches it from here, so the host refreshes it just when that changes.
  followThread(archived) {
    if (this.threadArchived !== undefined && this.threadArchived !== archived) this.discussionCleanup?.refresh?.();
    this.threadArchived = archived;
  }

  refresh() {
    if (!this.alive) return;
    try {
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
      this.canManageUngated = false;
      this.bannerEl.hidden = false;
      this.bannerEl.dataset.tone = "error";
      this.bannerEl.textContent = t("Read-only: {message} Use More > Refresh after repairing the journal.", { message: errorMessage(error) });
      this.statusEl.textContent = t("Unavailable");
      this.root.dataset.state = "unavailable";
      this.statusEl.dataset.state = "unavailable";
      this.statusEl.dataset.tone = "gray";
      // Reading the thread and the history and navigating stay possible; their own components guard writes.
      const keep = [this.refreshButton, this.referenceButton, this.taskButton, this.documentButton, this.historyButton, this.discussionCleanup?.toggle];
      // The Live Preview editors take no input either.
      for (const editor of [this.rationaleInput, this.otherInput]) if (editor) editor.disabled = true;
      for (const control of this.root.querySelectorAll("button, input, textarea, select")) {
        if (!keep.includes(control)) control.disabled = true;
      }
    }
  }

  refreshState() {
    const app = this.plugin.app, api = provider(app);
    const liveDecision = effective(app, api?.get("decision", this.id));
    const decision = liveDecision || this.lastDecision;
    const stale = !api || !liveDecision;
    const diagnostics = api?.errors() || [];
    const deleted = Boolean(api) && !liveDecision && purgedDecision(app, this.id);
    // A settled decision may wait in a history pack: it loads in the background and this view follows the change event.
    const cold = Boolean(api) && !liveDecision && !deleted && coldDecision(api, this.id), warmError = cold ? this.plugin.warmErrors?.get?.(this.id) : "";
    if (cold) this.plugin.warmDecision?.(this.id);
    // Keep the last actor's draft visible (but disabled) through provider reloads.
    this.actor = api ? api.getActor() || null : this.actor || null;
    this.canEdit = this.canVote = false;
    this.canManage = false;
    this.canManageUngated = false;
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
    // Decision format 2 (team settings in Identity): editing the vote, links, 3 more days for an unanswered vote and the
    // tie-breaker's record.
    const team = teamOf(api);
    this.format2 = team.decisionFormat >= 2;
    this.teamKnown = team.known;
    // The vote as every device computes it now: phase, effective deadline, counts and result.
    const vote = !stale ? voteState(api, decision) : null;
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
      // Two of the owner's devices changed the vote apart: its owner resolves it here (Resolve conflicts).
      const mine = Boolean(this.actor) && decision.values.owner === this.actor;
      this.bannerEl.textContent = mine ? t("Two of your devices changed this vote at the same time. Choose what stays below; until then nobody can vote on it or change it.")
        : t("Two of {name}'s devices changed this vote at the same time. {name} resolves it; until then nobody can vote on it or change it.", { name: personName(api, decision.values.owner) });
    } else if (hasConflicts(decision)) {
      this.bannerEl.textContent = t("Read-only: this decision has unresolved conflicts. Resolve them in the journal before voting; definitions cannot be edited here.");
    } else if (vote?.phase === "ended" && vote.waiting === "owner") {
      // Decision format 1 never moves a deadline: a vote nobody, or too few, answered ends without a result. Under
      // format 2 the owner decides when "Other" leads (its answers differ), or after the last of three extensions.
      this.bannerEl.dataset.tone = "info";
      this.bannerEl.textContent = vote.result?.other ? t("Other leads, and its answers differ, so the votes give no result. {name} chooses the result.", { name: personName(api, decision.values.owner) })
        : this.format2 ? t("Voting ended without enough votes after three extensions, so it has no result. Its owner can reopen it with a new deadline.")
          : t("Voting ended without enough votes, so it has no result. Once the team uses decision format 2, such a vote runs 3 more days.");
    } else if (vote?.counting) {
      // Decision format 2: the grace period after the deadline, so a ballot cast in time on another device can arrive.
      this.bannerEl.dataset.tone = "info";
      this.bannerEl.textContent = t("The deadline has passed. The votes are being counted; the result follows at {time}.", { time: localTime(new Date(Date.parse(vote.deadline) + GRACE_MS).toISOString()) });
    } else {
      this.bannerEl.hidden = true;
    }
    if (!decision) {
      this.statusEl.textContent = t("Unavailable");
      this.statusEl.dataset.state = "unavailable";
      this.footerEl.hidden = true;
      return;
    }
    this.footerEl.hidden = false;
    this.lastDecision = decision;
    this.decisionRevision = revision(decision);
    const values = decision.values;
    const conflict = hasConflicts(decision);
    // The counts up to the effective deadline (every ballot so far while voting runs); a vote that ended reads as closed.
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
    // When voting ends: the effective deadline (a moved one is named by the note chip instead).
    const deadline = vote?.deadline || values.closesAt || "";
    if (deadline && !conflict) {
      this.deadlineEl.textContent = t(vote?.phase === "ended" ? "Ended {date}" : "Closes {date}", { date: dateLabel(deadline) });
      this.deadlineEl.dataset.tone = "gray";
      this.deadlineEl.hidden = vote?.phase === "closed" || (Boolean(note) && vote?.phase === "voting");
    }
    const allowed = !values.eligible?.length || values.eligible.includes(this.actor);
    const writable = !stale && !conflict && !diagnostics.length && Boolean(this.actor);
    // An archived decision is read-only: results, votes and the discussion stay; only its owner may unarchive it.
    const archived = Boolean(decision.archived);
    this.archived = archived;
    // Archived because its page was deleted: frozen while the page stays deleted; nobody unarchives it here.
    this.archivedDerived = archived && decision.archived?.derived === "document-deleted";
    this.root.dataset.archived = String(archived);
    this.archivedChip.hidden = !archived;
    this.archivedEl.hidden = !archived;
    if (archived) this.archivedEl.textContent = archivedText(api, decision.archived);
    // canVote: options take clicks also while a save runs (they wait for it); canEdit adds that nothing is saving.
    // No ballot while the votes are counted after the deadline (decision format 2).
    this.canVote = writable && allowed && vote?.phase === "voting" && !vote.counting && !archived;
    this.canEdit = this.canVote && !this.busy;
    // The owner's steps, also for an admin (Identity 0.0.9) on another member's decision: the journal writes them in the
    // owner's name with an admin receipt, which every build reads, so nothing waits for members' builds.
    const access = adminAccess(api, this.actor);
    this.manages = Boolean(this.actor) && (values.owner === this.actor || access.admin);
    this.asAdmin = this.manages && values.owner !== this.actor;
    this.canManage = writable && this.manages && !this.busy && !archived;
    this.canManageUngated = writable && this.manages && !this.busy && !archived;
    this.canArchive = writable && this.manages && !this.busy && typeof api?.archive === "function" && !this.archivedDerived;
    // A review decision follows its page: options perform review steps, owner steps move to the page.
    this.review = !stale ? reviewsByDecision(app).get(this.id) || null : null;
    this.reviewWritable = writable && !archived && !this.busy;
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
    // A ballot the current definition no longer counts starts no selection: its voter chooses again.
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

  // The reviewed page: name (opens it), review state and round, the steps the options do not cover (a revision report,
  // reopening), and the trajectory. Rebuilt only when the page's review changes, so its status line survives refreshes.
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
    // The page's name is a kit link that opens it; its path is the tooltip.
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

  // Who proposed it and when.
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

  // Properties panel: plain values for everyone; the owner edits priority, linked task and permission in place.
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
        control.addEventListener("change", () => this.plugin.guard(() => this.saveOwnerField(key, control.value), this.ownerStatus));
        return control;
      };
      this.priorityInput = pick("priority", control => { for (const value of PRIORITY_ORDER) option(control, value, t(PRIORITY_LABELS[value])); });
      // The linked task uses the shared task picker (search, status), not a select of every task.
      this.taskInput = element(this.factCells.taskId.cell, "div", undefined, "orbit-decisions-task-picker");
      this.taskInput.dataset.field = "taskId";
      this.permissionInput = pick("permission", control => { for (const [value, label] of Object.entries(PERMISSION_LABELS)) option(control, value, t(label)); });
    }
    // An archived decision shows plain values, even to its owner.
    const cells = this.factCells, owner = Boolean(this.manages) && !this.archived;
    const setText = (key, text) => { cells[key].text.textContent = text; };
    cells.owner.text.replaceChildren();
    if (values.owner) person(cells.owner.text, api, values.owner); else setText("owner", t("Unknown"));
    setText("mode", t(values.mode === "multiple" ? "Multiple choices" : "Single choice") + (values.allowOther ? t(" · Other allowed") : ""));
    cells.eligible.text.replaceChildren();
    if (values.eligible?.length) for (const login of values.eligible) api?.renderPerson?.(cells.eligible.text, login);
    else setText("eligible", t("All identified members"));
    setText("quorum", values.quorum ? t("{count} voters", { count: values.quorum }) : t("No minimum"));
    const effectiveDeadline = vote?.deadline || values.closesAt;
    setText("deadline", effectiveDeadline ? dateLabel(effectiveDeadline) : t("No deadline"));
    const linked = !this.format2 && values.taskId
      ? (api?.get?.("task", values.taskId)?.values?.title || tasksFor(api).find(task => task.id === values.taskId)?.title || t("Linked task unavailable"))
      : t("None");
    setText("priority", t(PRIORITY_LABELS[priorityOf(values)]));
    setText("taskId", linked);
    setText("permission", t(PERMISSION_LABELS[values.permission || "team"] || "Unavailable"));
    for (const [key, control] of [["priority", this.priorityInput], ["taskId", this.taskInput], ["permission", this.permissionInput]]) {
      cells[key].text.hidden = owner;
      control.hidden = !owner;
      control.disabled = !this.canManage || unavailable;
    }
    // Decision format 2 lists the linked task with the other links (its first task link), not as a property.
    cells.taskId.term.hidden = cells.taskId.cell.hidden = Boolean(this.format2);
    if (owner) {
      const locked = !this.canManage || unavailable, canOpen = canOpenTask(this.plugin.app, api, values.taskId || "");
      const key = JSON.stringify([values.taskId || "", locked, canOpen, api?.get?.("task", values.taskId)?.heads || null, language()]);
      if (this.taskInput.dataset.key !== key) {
        this.taskInput.dataset.key = key;
        taskChooser(this.plugin.app, this.taskInput, {
          taskId: values.taskId || "", locked,
          open: canOpen ? id => this.plugin.guard(() => openLinkedTask(this.plugin.app, provider(this.plugin.app), id), this.ownerStatus) : null,
          choose: id => this.plugin.guard(() => this.saveOwnerField("taskId", id), this.ownerStatus),
        });
      }
      const active = this.root.ownerDocument?.activeElement;
      if (active !== this.priorityInput) this.priorityInput.value = priorityOf(values);
      if (active !== this.permissionInput) this.permissionInput.value = values.permission || "team";
    }
  }

  // Once voting ended (at its effective deadline, or by its owner), the result is a green card: a single choice's outcome
  // (with the rationale its closing step wrote, for decisions ended that way earlier, and who broke a tie), or a multiple
  // choice's final counts, most votes first. `values` are the shown values (shownValues). The context sits above the
  // ballot, and its owner edits it in place (not on review decisions, whose context links the page).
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
    this.contextButton.hidden = !editable || this.editingContext;
    this.contextButton.disabled = !editable;
    setLabel(this.contextButton, t(context ? "Edit context" : "Add context"));
    this.contextEl.hidden = !context && !this.editingContext && this.contextButton.hidden;
  }

  // At the effective deadline (the vote's state is computed again then, also a moved deadline), and again when its grace
  // ends (the tie-breaker waits for it).
  scheduleDeadline(deadline, phase) {
    clearTimeout(this.deadlineTimer);
    const remaining = Date.parse(deadline) - Date.now(), next = remaining > 0 ? remaining : remaining + GRACE_MS > 0 ? remaining + GRACE_MS : NaN;
    if ((phase === "voting" || phase === "ended") && Number.isFinite(next)) {
      this.deadlineTimer = setTimeout(() => this.refresh(), Math.min(next + 25, 2147483647));
    }
  }
}

// commentId: the dialog opens with its discussion scrolled to that comment and flashed (navigation from Notify, Board
// and Comments).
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
    this.child = new DecisionRenderChild(this.contentEl, this.plugin, this.id, "", { dialog: true, close: () => this.close() });
    this.child.load();
    // Named by the visible question. Comments stay inline in this dialog.
    if (this.child.titleId) this.modalEl.setAttribute("aria-labelledby", this.child.titleId);
    if (this.commentId) this.child.focusComment?.(this.commentId);
    else if (this.discussion) this.child.discussionCleanup?.open?.({ scroll: true });
    if (this.ballot && !this.commentId) this.child.focusBallot?.();
    // Key names are identifiers, not UI text.
    if (typeof this.scope?.register === "function") this.scope.register(["Mod"], "Enter", () => { this.child?.runPrimary?.(); return false; });
  }

  onClose() {
    this.child?.unload();
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
  }
}

// Methods kept in other files join the class (same prototype, same behaviour); a part is a plain class whose methods move
// over.
function mix(target, ...parts) {
  for (const part of parts) for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(part.prototype))) if (name !== "constructor") Object.defineProperty(target.prototype, name, descriptor);
}
mix(DecisionRenderChild, require("./ballot"), require("./owner"), require("./edit"), require("./links"));

module.exports = { DecisionRenderChild, DecisionModal };
