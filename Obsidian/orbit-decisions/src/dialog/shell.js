"use strict";

const { Modal, Component, MarkdownRenderChild, Scope, TFile, Menu, setIcon } = require("obsidian");
const { t, language } = require("../../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../../orbit-core/runtime/schedule");
const { place } = require("../../../orbit-core/collab/store-layout");
const { deleteButton } = require("../../../orbit-collab-core/delete-button");
const { openTrajectory, openDecisionHistory, reviewsByDecision, reviewSteps, stateChip, roundChip, VERDICT_STEPS, journalListing, decisionRecords } = require("../../../orbit-core/collab/trajectory");
const { documentStateChip, documentStateKey, documentStates, DOCUMENT_STATE_LOOKS } = require("../../../orbit-core/collab/document-state");
const { isReviewDecision } = require("../../../orbit-core/collab/core-constants");
const { decisionState, HELD_VOTE_TEXT } = require("../../../orbit-core/collab/decisions-tally");
const { pickTasks, pickDecision, pickNotes, taskItem, statusChip } = require("../../../orbit-core/collab/pickers");
const kit = require("../../../orbit-core/collab/ui-kit");
const {
  voteResult, outcomeRationale, repairable, nextDeadlineDelay, GRACE_MS, RECHECK, MAX_LINKS,
  assignOptionIds, definitionChanges, editEffects, historicLabel, validateDecisionInput, outgoingLinks, applyLinkChanges, linkPatch, linksTo,
} = require("../results");
const {
  el, element, button, kitButton, setLabel, chip, fieldBlock, advancedSection, option, checkbox, sectionHeader, memoRender,
  mountMarkdownEditor, mountDiscussion, renderOutcomeCard, iconButton, uniqueId, feedbackLine, report, clearReports,
  personName, person, membersKey, namesOf, sentence, busy, clearMarkdown, renderMarkdown, buildOptionEditor, buildRuleFields,
} = require("../ui");
const { errorMessage } = require("../errors");
const {
  PRIORITY_ORDER, PRIORITY_LABELS, PRIORITY_TONES, PERMISSION_LABELS, VOID_REASONS, VOID_EFFECTS,
  LINK_LABELS, REVERSE_LABELS, LINK_TONES, PICK_TITLES, priorityOf, hasConflicts, revision, teamOf, EDITING_OFF,
  safeList, deadlineIso, dateLabel, voteState, heldBallotsFor, stateLabel, stateNote, shownValues, purgedDecision,
  coldDecision, resultCounts, plainLabel, archivedText, effective, pageDeleted, decisionDocuments, showConflicts, localTime, sameHeads,
} = require("../vote-view");
const { queued, provider, adminAccess, manages, boardProvider, canOpenTask, openLinkedTask, COMMENTS_MISSING, followPage, followedLinks, withMovedLinks, requireIdentity } = require("../providers");
const { taskChooser, checkTask } = require("../tasks");
const { decisionBlock } = require("../blocks");
const { decisionChip } = require("../card");

const SHELL_EVENTS = ["orbit-collab:changed", "orbit-identity:changed", "orbit-language:changed", "orbit-reviews:changed", "orbit-identity:lifecycle", "orbit-references:changed"];
const FACT_ROWS = [["owner", "Owner"], ["mode", "Voting mode"], ["eligible", "Eligible voters"], ["quorum", "Quorum"], ["deadline", "Deadline"], ["priority", "Priority"], ["taskId", "Linked task"], ["permission", "Permission"]];
const BALLOT_FIELDS = new Set(["decisionId", "choices", "otherText", "withdrawn"]);
const BALLOT_PAUSE_MS = 1500;

class DecisionRenderChild extends MarkdownRenderChild {
  constructor(containerEl, plugin, id, sourcePath = "", { close = null, embedded = false } = {}) {
    super(containerEl);
    Object.assign(this, {
      plugin, id, sourcePath, closeDialog: close, embedded: Boolean(embedded),
      drafts: new Map(), discussionDrafts: new Map(), busy: false, alive: false, choosing: false, editingContext: false, editing: null,
    });
  }

  onload() {
    this.alive = true;
    this.plugin.renderers.add(this);
    this.register(() => {
      if (this.ballotTimer || this.ballotQueued) {
        this.closing = true;
        this.flushBallot();
      }
      this.alive = false;
      this.plugin.renderers.delete(this);
      clearTimeout(this.deadlineTimer);
      clearTimeout(this.flashTimer);
      clearReports(this.root);
      this.endColdDeadline();
      this.releaseKeys();
      this.closeDiscussion();
      clearMarkdown(this, this.root);
      this.root?.remove();
    });
    this.buildShell();
    const soon = this.refreshSoon = frameBatched(() => this.refresh(), () => this.root?.ownerDocument?.defaultView);
    this.register(() => soon.cancel());
    for (const ev of SHELL_EVENTS) this.registerEvent(this.plugin.app.workspace.on(ev, soon));
    this.registerEvent(this.plugin.app.workspace.on("orbit-workspace:changed", d => {
      const r = d?.records;
      if (!r || typeof r !== "object" || d.archived || d.restored || r.changed?.length || r.removed?.length || r.headsOnly?.length) soon();
    }));
    const cache = this.plugin.app.metadataCache;
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", f => { if (this.review && f?.path === this.review.path) soon(); }));
    this.refresh();
    void Promise.resolve(this.plugin.locate?.(this.id)).then(found => {
      this.documentPath = found || null;
      if (this.alive && this.documentButton) this.documentButton.hidden = !found;
    }).catch(() => {});
  }

  buildShell() {
    this.shellLanguage = language();
    this.titleId ||= uniqueId("orbit-decision-title");
    const root = this.root = el(this.containerEl, "section", `orbit-decisions-view${this.embedded ? " is-embedded" : ""}`, undefined, { "aria-labelledby": this.titleId });
    const hero = el(root, "header", "orbit-ui-modal-hero od-hero");
    this.titleEl = el(hero, "div", "od-title", t("Loading decision"), { id: this.titleId, role: "heading", "aria-level": "2" });
    this.titleInput = el(hero, "input", "od-tin", undefined, { type: "text", placeholder: t("What needs to be decided?"), hidden: true, "aria-label": t("Question"), data: { field: "title" }, on: { input: () => this.renderEditEffects() } });
    const chips = this.chipsEl = el(hero, "div", "orbit-decisions-chips od-flex");
    this.statusEl = chip(chips, "", "gray");
    this.archivedChip = chip(chips, t("Archived"), "gray");
    this.reviewChip = chip(chips, t("Page review"), "cyan", "orbit-decisions-review-chip");
    this.noteChip = chip(chips, "", "orange");
    this.deadlineEl = chip(chips, "", "gray");
    this.priorityEl = chip(chips, "", "gray", "orbit-decisions-priority");
    for (const c of [this.noteChip, this.deadlineEl, this.priorityEl, this.archivedChip, this.reviewChip]) c.hidden = true;
    const line = el(hero, "div", "orbit-decisions-hero-line od-flex");
    this.metaEl = el(line, "div", "orbit-ui-meta od-meta");
    this.historyButton = kitButton(line, "Change history", () => this.plugin.guard(async () => this.plugin.track?.(await openDecisionHistory(this.plugin.app, this.id, { fromDialog: true })), this.ownerStatus),
      { icon: "git-graph", mods: ["quiet", "small"], actionName: "history", cls: "od-edhide" });
    this.archivedEl = element(root, "div", "", "orbit-ui-banner od-ban od-arch", { role: "status", hidden: true });
    this.bannerEl = element(root, "div", "", "orbit-ui-banner od-ban", { role: "status", data: { tone: "warning" } });
    this.supersededEl = element(root, "div", undefined, "orbit-ui-banner od-ban", { hidden: true, data: { tone: "info" } });
    const layout = el(root, "div", "od-layout");
    this.content = el(layout, "div", "od-main od-col");
    this.sideEl = el(layout, "aside", "od-side od-box od-edhide");
    const sec = (cls, hide = true) => el(this.content, "section", cls, undefined, { hidden: hide || undefined });
    this.repairEl = sec("od-own od-box od-col");
    this.reviewEl = sec("od-box od-col");
    this.reviewBody = el(this.reviewEl, "div", "od-col");
    this.reviewStatus = feedbackLine(this.reviewEl);
    this.editEl = sec("od-edit od-col od-lg");
    this.outcomeEl = el(this.content, "div", "od-out od-box");
    this.buildContext();
    this.ballotEl = sec("od-sep", false);
    this.ballotEl.addEventListener("focusout", e => { if (!this.ballotEl.contains(e.relatedTarget)) this.flushBallot(); });
    this.tallyEl = el(this.content, "div", "od-tight od-col");
    this.votesEl = sec("od-tight");
    this.otherResults = sec("od-col", false);
    this.ownerEl = sec("od-own od-box od-col");
    this.tieBreakEl = sec("od-own od-box od-col");
    this.reopenEl = sec("od-own od-box od-col");
    this.ownerStatus = feedbackLine(this.content);
    this.adminHint = el(this.sideEl, "p", "od-sub od-faint od-mt", "", { hidden: true });
    this.linksEl = sec("od-sep");
    this.linksBody = element(this.linksEl, "div");
    this.linksStatus = feedbackLine(this.linksEl);
    const thread = sec("orbit-decisions-thread", false), thead = sectionHeader(thread, "Discussion");
    this.headerActions = el(thead, "div", "od-flex od-auto");
    this.discussionEl = el(thread, "div", "orbit-decisions-discussion");
    this.advanced = advancedSection(this.content);
    const tools = el(this.advanced, "div", "od-flex");
    this.referenceButton = kitButton(tools, "Copy reference", () => this.plugin.guard(async () => { await this.plugin.copy(decisionBlock(this.id)); report(this.toolStatus, t("Copied decision reference.")); }, this.toolStatus),
      { icon: "copy", mods: ["small"], actionName: "copy-reference", title: "Copy the Markdown decision reference" });
    this.refreshButton = kitButton(tools, "Refresh", () => this.plugin.guard(() => busy(this.refreshButton, async () => {
      const api = provider(this.plugin.app);
      if (!api) throw new Error("Enable Orbit Identity with API v1, then refresh again.");
      try { await api.refresh(); } finally { this.refresh(); }
    }), this.toolStatus), { icon: "refresh-cw", mods: ["small"], actionName: "refresh" });
    this.taskButton = kitButton(tools, "Open linked task", () => this.plugin.guard(() => this.openTask(provider(this.plugin.app)?.get("decision", this.id)?.values.taskId), this.toolStatus),
      { icon: "list-checks", mods: ["small"], actionName: "open-task" });
    this.toolStatus = feedbackLine(this.advanced);
    this.definitionConflicts = element(this.advanced, "div");
    this.ballotDetails = element(this.advanced, "div");
    this.factsEl = el(this.sideEl, "dl", "orbit-ui-props");
    this.editHint = el(this.sideEl, "p", "od-sub od-mt", "", { hidden: true });
    this.buildFooter(root);
    this.mountDiscussion(true);
  }

  buildContext() {
    this.contextEl = el(this.content, "section", "orbit-decisions-context");
    this.contextButton = kitButton(sectionHeader(this.contextEl, "Context"), "Edit context", () => this.editContext(true), { icon: "pencil", mods: ["quiet", "small"], actionName: "edit-context" });
    this.contextBody = el(this.contextEl, "div", "orbit-ui-markdown");
    this.contextEditor = el(this.contextEl, "div", "od-col", undefined, { hidden: true });
    if (this.contextOwner) this.removeChild(this.contextOwner);
    this.contextOwner = this.addChild(new Component());
    this.rationaleInput = mountMarkdownEditor(this.plugin.app, this.contextOwner, this.contextEditor, {
      field: "context", placeholder: "Why this decision, and what each option means", minHeight: "6em", sourcePath: () => this.sourcePath,
      onChange: text => { if (this.ownerDraft) { this.ownerDraft.rationale = text; this.ownerDraft.dirty = true; this.updateOwnerDraftLabel(); } },
      onSubmit: () => { if (!this.contextSave.disabled) this.contextSave.click(); }, onEscape: () => this.editContext(false),
    });
    const actions = el(this.contextEditor, "div", "od-flex");
    this.ownerDraftLabel = el(actions, "span", "od-sub", "");
    el(actions, "span", "orbit-ui-spacer");
    kitButton(actions, "Cancel", () => this.editContext(false), { mods: ["quiet", "small"], actionName: "cancel-context" });
    this.contextSave = kitButton(actions, "Save", () => this.act(this.contextSave, () => this.saveContext(), this.contextStatus), { mods: ["primary", "small"], actionName: "save-context" });
    this.contextStatus = feedbackLine(this.contextEl);
  }

  editContext(open) {
    if (open && !this.canManage) return;
    this.editingContext = open;
    if (!open) this.ownerDraft = null;
    if (open) this.holdKeys(); else this.releaseKeys();
    this.refresh();
    if (open) {
      this.rationaleInput.focus?.();
      this.contextEl?.scrollIntoView?.({ block: "nearest" });
    } else {
      this.contextButton?.focus?.();
    }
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
    this.footerEl = el(root, "footer", "orbit-ui-modal-footer orbit-decisions-footer");
    const start = el(this.footerEl, "div", "od-fgrp od-flex od-edhide");
    el(this.footerEl, "span", "orbit-ui-spacer");
    const end = el(this.footerEl, "div", "od-fgrp od-flex od-edhide");
    this.deleteSlot = el(start, "span", "orbit-decisions-delete");
    this.renderDeleteButton(t("Click again to delete"));
    this.editButton = kitButton(start, "Edit", () => this.startEdit(), { icon: "pencil", mods: ["quiet"], actionName: "edit", hidden: true });
    this.archiveButton = kitButton(start, "Archive", () => this.act(this.archiveButton, () => this.setArchived(!this.lastDecision?.archived), this.ownerStatus), { icon: "archive", mods: ["quiet"], actionName: "archive", hidden: true });
    this.documentButton = kitButton(start, "Open source", () => this.plugin.guard(() => busy(this.documentButton, async () => {
      if (!await this.plugin.openDocument(this.id)) throw new Error("This decision is not in any note yet.");
      this.closeDialog?.();
    }), this.ownerStatus), { icon: "file-text", mods: ["quiet"], actionName: "open-source", hidden: !this.documentPath });
    this.endReason = el(end, "span", "od-sub", "", { role: "status", hidden: true });
    this.applyButton = kitButton(end, "Apply to task", () => new (require("../modals").ApplyOutcomeModal)(this.plugin, this.id).open(), { icon: "list-checks", actionName: "apply" });
    this.closeButton = kitButton(end, "Start voting", () => {
      const phase = this.vote?.phase, otherWaits = phase === "ended" && this.vote.waiting === "owner" && Boolean(this.vote.result?.other);
      if (phase === "voting" || otherWaits) void this.act(this.closeButton, () => this.endVoting(), this.ownerStatus);
      else if (phase === "draft") void this.act(this.closeButton, () => this.saveOwner("open"), this.ownerStatus);
      else this.startReopen();
    }, { mods: ["primary"], actionName: "owner-step" });
    this.editActions = el(this.footerEl, "div", "od-fgrp od-flex", undefined, { hidden: true });
    kitButton(this.editActions, "Cancel", () => this.cancelEdit(), { mods: ["quiet"], actionName: "cancel-edit" });
    this.editSaveButton = kitButton(this.editActions, "Save changes", () => this.act(this.editSaveButton, () => this.saveEdit(), this.editing?.status || this.ownerStatus), { mods: ["primary"], actionName: "save-edit" });
  }

  async openTask(taskId) {
    await openLinkedTask(this.plugin.app, provider(this.plugin.app), taskId);
    this.closeDialog?.();
  }

  act(control, action, status) {
    return this.plugin.guard(() => busy(control, () => this.afterWrites(action), { onSlow: () => report(status, t("Still saving…"), "info") }), status);
  }

  afterWrites(action) {
    const run = (this.writes || Promise.resolve()).then(action);
    this.writes = run.then(() => undefined, () => undefined).then(() => this.flushQueuedBallot());
    return run;
  }

  async runMutation({
    guard = true, allowClosing = false, checkOwner = true, checkConflicts = true, checkRevision = true, checkFormat2 = false,
    closedError = "The decision view closed before saving. No owner change was submitted.", ownerError = "Only the owner can update a conflict-free decision.", onFinally = null,
  }, fn) {
    if (!guard || this.busy) return;
    const actor = this.actor;
    const expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = requireIdentity(this.plugin.app, actor);
      if ((!this.alive && !allowClosing) || !this.plugin.active) throw new Error(closedError);
      const decision = api.get("decision", this.id);
      if (checkOwner && (!decision || !manages(api, decision, actor) || (checkConflicts && hasConflicts(decision)))) throw new Error(ownerError);
      if (checkRevision && revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      if (checkFormat2 && teamOf(api).decisionFormat < 2) throw new Error(EDITING_OFF);
      return await fn(api, decision, actor);
    } finally {
      this.busy = false;
      if (onFinally) onFinally();
      else if (this.alive) this.refresh();
    }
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
    if (this.editing) {
      if (!this.editSaveButton.disabled) this.editSaveButton.click();
      return;
    }
    if (this.otherInput?.contains?.(active)) {
      if (!this.saveButton.disabled) this.saveButton.click();
      return;
    }
    if (this.editingContext) {
      if (!this.contextSave.disabled) this.contextSave.click();
      return;
    }
    if (!this.choosing) {
      [this.applyButton, this.closeButton].find(n => n && !n.hidden && !n.disabled && n.classList.contains("mod-primary"))?.click();
    }
  }

  focusComment(commentId) {
    const h = this.discussionCleanup;
    if (typeof h?.focus === "function" && h.focus.length >= 1) {
      h.focus(commentId);
      return;
    }
    h?.open?.({ focus: false, scroll: true });
    const section = this.discussionEl?.parentNode;
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => {
      this.flashTimer = null;
      if (this.alive && section) require("../../../orbit-core/collab/flash").flashElement(section, { block: "start" });
    }, 60);
  }

  focusBallot() {
    [...(this.optionElements?.values() || [])].map(v => v.control).find(c => !c.disabled)?.focus?.();
    this.ballotEl?.scrollIntoView?.({ block: "nearest" });
  }

  mountDiscussion(force = false) {
    mountDiscussion(this, { force, missingText: COMMENTS_MISSING, extra: { initiallyOpen: true, collapsed: true, peek: 1, foldStyle: "summary" } });
  }

  closeDiscussion() {
    this.discussionCleanup?.();
    this.discussionCleanup = null;
  }

  refresh() {
    if (!this.alive) return;
    try {
      for (const c of this.lockedControls || []) c.disabled = false;
      this.lockedControls = null;
      if (this.shellLanguage !== language()) {
        const advOpen = this.advanced.open;
        this.closeDiscussion();
        clearReports(this.root);
        clearMarkdown(this, this.root);
        this.root.remove();
        Object.assign(this, {
          definitionKey: null, definitionConflictRevision: null, factCells: null, outcomeKey: null, contextKey: null,
          metaKey: null, deleteButton: null, deleteLabel: null, reviewKey: null, tieKey: null, editing: null,
          votesKey: null, tieBreakKey: null, linksKey: null, supersededKey: null, repairKey: null, reopenKey: null,
        });
        this.buildShell();
        this.advanced.open = advOpen;
      }
      this.refreshState();
    } catch (error) {
      this.canEdit = this.canVote = this.canManage = false;
      Object.assign(this.bannerEl, { hidden: false, textContent: t("Read-only: {message} Use More > Refresh after repairing the journal.", { message: errorMessage(error) }) });
      this.bannerEl.dataset.tone = "error";
      this.statusEl.textContent = t("Unavailable");
      this.root.dataset.state = this.statusEl.dataset.state = "unavailable";
      this.statusEl.dataset.tone = "gray";
      const keep = [this.refreshButton, this.referenceButton, this.taskButton, this.documentButton, this.historyButton, this.discussionCleanup?.toggle];
      for (const ed of [this.rationaleInput, this.otherInput]) if (ed) ed.disabled = true;
      this.lockedControls = [];
      for (const c of this.root.querySelectorAll("button, input, textarea, select")) {
        if (!keep.includes(c) && !c.disabled && !this.discussionEl?.contains(c)) {
          c.disabled = true;
          this.lockedControls.push(c);
        }
      }
    }
  }

  coldDeadline() {
    if (this.coldExpired) return t("Loading took too long.");
    if (this.coldTimer) return "";
    const win = this.coldTimerWindow = this.root?.ownerDocument?.defaultView || globalThis;
    this.coldTimer = win.setTimeout(() => {
      this.coldTimer = null;
      this.coldExpired = true;
      this.refresh();
    }, require("../../../orbit-core/ui/load-state").LOAD_DEADLINE_MS);
    return "";
  }

  endColdDeadline() {
    if (this.coldTimer) this.coldTimerWindow.clearTimeout(this.coldTimer);
    this.coldTimer = null;
    this.coldExpired = false;
  }

  refreshState() {
    const app = this.plugin.app, api = provider(app), live = effective(app, api?.get("decision", this.id)), decision = live || this.lastDecision, stale = !api || !live;
    const diagnostics = api?.errors() || [], deleted = Boolean(api && !live && purgedDecision(app, this.id));
    const cold = Boolean(api && !live && !deleted && coldDecision(api, this.id)), warmErr = cold ? this.plugin.warmErrors?.get?.(this.id) || this.coldDeadline() : "";
    if (cold) this.plugin.warmDecision?.(this.id); else this.endColdDeadline();
    this.actor = api ? api.getActor() || null : this.actor || null;
    Object.assign(this, { canEdit: false, canVote: false, canManage: false, manages: false, asAdmin: false });
    if (this.adminHint) this.adminHint.hidden = true;
    const taskId = decision?.values.taskId || "", canTask = canOpenTask(app, api, taskId);
    Object.assign(this.taskButton, { hidden: !taskId, disabled: !canTask, title: t(boardProvider(app) ? "Open in Orbit Board" : canTask ? "Open task source note" : "Requires Orbit Board with API v1") });
    this.content.hidden = this.sideEl.hidden = !decision;
    renderMarkdown(this, this.titleEl, decision?.values.title || t(deleted ? "This decision was deleted." : cold && !warmErr ? "Loading decision" : "Decision unavailable"), app, this.sourcePath);
    this.mountDiscussion();
    const liveArchived = Boolean(live?.archived);
    if (this.threadArchived !== undefined && this.threadArchived !== liveArchived) this.discussionCleanup?.refresh?.();
    this.threadArchived = liveArchived;
    this.root.dataset.priority = "none";
    this.root.dataset.state = "unavailable";
    this.priorityEl.hidden = this.deadlineEl.hidden = this.noteChip.hidden = true;
    const team = teamOf(api);
    const vote = !stale ? this.shownVote(api, decision) : null;
    Object.assign(this, { format2: team.decisionFormat >= 2, teamKnown: team.known, vote });
    this.setBanner(api, live, decision, diagnostics, deleted, cold, warmErr, vote);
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
    const values = decision.values, conflict = hasConflicts(decision);
    const tally = !stale && !conflict && vote?.tally ? vote.tally : { counts: {}, voters: 0, quorumMet: false, ballots: [], excluded: 0, closed: true, void: [] };
    const shown = shownValues(values, vote), state = stateLabel(vote, { stale });
    this.statusEl.textContent = t(state.label);
    this.statusEl.dataset.state = this.root.dataset.state = state.state;
    this.statusEl.dataset.tone = state.tone;
    const note = stateNote(vote, api, decision);
    this.noteChip.hidden = !note;
    if (note) { this.noteChip.textContent = note.text; this.noteChip.dataset.tone = note.tone; }
    const prio = priorityOf(values);
    this.root.dataset.priority = prio;
    this.priorityEl.textContent = prio === "none" ? "" : t(PRIORITY_LABELS[prio]);
    this.priorityEl.dataset.tone = PRIORITY_TONES[prio] || "gray";
    this.priorityEl.hidden = prio === "none" || shown.status === "closed";
    const deadline = vote?.deadline || values.closesAt || "";
    if (deadline && !conflict) {
      this.deadlineEl.textContent = t(vote?.phase === "ended" ? "Ended {date}" : "Closes {date}", { date: dateLabel(deadline) });
      this.deadlineEl.dataset.tone = "gray";
      this.deadlineEl.hidden = vote?.phase === "closed" || (Boolean(note) && vote?.phase === "voting");
    }
    const allowed = !values.eligible?.length || values.eligible.includes(this.actor);
    const writable = !stale && !conflict && !diagnostics.length && Boolean(this.actor), archived = Boolean(decision.archived);
    Object.assign(this, {
      archived, archivedDerived: archived && decision.archived?.derived === "document-deleted",
      canVote: writable && allowed && vote?.phase === "voting" && !vote.counting && !archived,
      canEdit: writable && allowed && vote?.phase === "voting" && !vote.counting && !archived,
      manages: Boolean(this.actor) && (values.owner === this.actor || adminAccess(api, this.actor).admin),
    });
    this.asAdmin = this.manages && values.owner !== this.actor;
    this.canManage = writable && this.manages && !archived;
    this.canArchive = writable && this.manages && typeof api?.archive === "function" && !this.archivedDerived;
    this.root.dataset.archived = String(archived);
    this.archivedChip.hidden = this.archivedEl.hidden = !archived;
    if (archived) this.archivedEl.textContent = archivedText(api, decision.archived);
    this.review = !stale ? reviewsByDecision(app).get(this.id) || null : null;
    this.reviewWritable = writable && !archived;
    this.historyButton.hidden = Boolean(this.review);
    this.renderDocumentState(decision);
    this.renderReview(this.review);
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
    this.updateDraft(own, values, (tally.void || []).some(e => e.actor === this.actor));
    if (Array.isArray(values.options) && values.options.length >= 2) this.ensureBallot(values);
    if (this.ballotHeading) this.updateBallot(shown, tally, own, { stale, conflict, allowed, diagnostics });
    this.renderOther(tally);
    this.updateOwner(values, api, stale || conflict, vote);
    this.renderVotes(shown, decision, tally, api);
    this.renderTieBreak(values, decision, vote, api, writable);
    this.renderRepair(decision, api, !stale && !diagnostics.length && Boolean(this.actor) && !archived);
    this.renderReopen(values, vote);
    const incoming = stale ? [] : linksTo(journalListing(api, "decision"), this.id);
    this.renderSuperseded(incoming);
    this.renderLinks(values, decision, api, incoming, writable && !conflict);
    this.renderEditMode(values, decision, stale || conflict);
    this.renderAdminHint(values, api, writable);
    clearTimeout(this.deadlineTimer);
    const delay = nextDeadlineDelay(vote);
    if (Number.isFinite(delay)) this.deadlineTimer = setTimeout(() => this.refresh(), delay);
  }

  setBanner(api, live, decision, diagnostics, deleted, cold, warmErr, vote) {
    let text = "", tone = "warning";
    if (!api) text = t("Read-only: enable Orbit Identity with API v1 and refresh its Git identity, then use Refresh here. Any displayed results are a previous snapshot.");
    else if (!live) {
      if (cold && !warmErr) tone = "info";
      text = deleted ? t("This decision was deleted.") : warmErr ? t("This decision's older history could not be loaded: {message}", { message: warmErr })
        : cold ? t("Loading this decision from older history…") : t("Decision not found. Sync the shared {path} files with your usual Git workflow, then use Refresh. No replacement is created automatically.", { path: `${place("events")}/` });
    } else if (diagnostics.length) text = t("Read-only: the identity journal reports {count} diagnostic(s). Repair the original event files and refresh Orbit Identity. Do not delete history to silence errors.", { count: diagnostics.length });
    else if (hasConflicts(decision) && repairable(decision)) {
      text = this.actor && decision.values.owner === this.actor
        ? t("Two of your devices changed this vote at the same time. Choose what stays below; until then nobody can vote on it or change it.")
        : t("Two of {name}'s devices changed this vote at the same time. {name} resolves it; until then nobody can vote on it or change it.", { name: personName(api, decision.values.owner) });
    } else if (hasConflicts(decision)) text = t("Read-only: this decision has unresolved conflicts. Resolve them in the journal before voting; definitions cannot be edited here.");
    else if (vote?.phase === "ended" && vote.waiting === "owner") {
      tone = "info";
      text = vote.result?.other ? t("Other leads, and its answers differ, so the votes give no result. {name} chooses the result.", { name: personName(api, decision.values.owner) })
        : this.format2 ? t("Voting ended without enough votes after three extensions, so it has no result. Its owner can reopen it with a new deadline.")
          : t("Voting ended without enough votes, so it has no result. Once the team uses decision format 2, such a vote runs 3 more days.");
    } else if (vote?.counting) {
      tone = "info";
      text = t("The deadline has passed. The votes are being counted; the result follows at {time}.", { time: localTime(new Date(Date.parse(vote.deadline) + GRACE_MS).toISOString()) });
    }
    this.bannerEl.hidden = !text;
    this.bannerEl.dataset.tone = tone;
    this.bannerEl.textContent = text;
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
    this.reviewChip.hidden = this.reviewEl.hidden = !review;
    memoRender(this, "reviewKey", this.reviewBody, JSON.stringify([review, this.reviewWritable, language()]), body => {
      if (!review) return;
      const app = this.plugin.app;
      el(body, "h3", "orbit-ui-modal-section-title", t("Reviewed page"));
      const row = el(body, "div", "od-flex");
      const page = kitButton(row, "", () => this.plugin.guard(async () => { await this.plugin.openPage(review.path); this.closeDialog?.(); }, this.reviewStatus), { icon: "file-text", mods: ["link"] });
      setLabel(page, review.title); page.title = review.path;
      stateChip(row, review.state); roundChip(row, review.round); el(row, "span", "orbit-ui-spacer");
      reviewSteps(row, review, { app, steps: this.reviewWritable ? review.next.filter(to => !Object.values(VERDICT_STEPS).includes(to)) : [],
        report: (text, tone) => report(this.reviewStatus, text, tone === "error" ? "error" : "success"), onDone: () => this.refresh() });
      kitButton(row, "Review trajectory", () => this.plugin.guard(() => openTrajectory(app, review.path), this.reviewStatus), { icon: "git-graph", mods: ["quiet", "small"] });
    });
  }

  renderMeta(values, api, decision) {
    const created = decision.history?.[0]?.at;
    memoRender(this, "metaKey", this.metaEl, JSON.stringify([values.owner, created, language()]), box => {
      if (values.owner) { api?.renderPerson?.(box, values.owner); el(box, "span", "orbit-ui-meta-plain", t("Proposed by {name}", { name: personName(api, values.owner) })); }
      if (created) element(box, "span", dateLabel(created, false));
    });
  }

  renderFacts(values, api, unavailable, vote = null) {
    if (!this.factCells) {
      this.factCells = {};
      for (const [k, label] of FACT_ROWS) {
        const term = element(this.factsEl, "dt", t(label)), cell = element(this.factsEl, "dd");
        this.factCells[k] = { cell, term, text: el(cell, "span", "od-fact", "") };
      }
      const pick = (k, label, items) => {
        const sel = el(this.factCells[k].cell, "select", "dropdown od-psel", undefined, { "aria-label": t(label), data: { field: k }, on: { change: () => { const val = sel.value; void this.act(null, () => this.saveOwnerField(k, val), this.ownerStatus); } } });
        for (const [v, text] of items) option(sel, v, t(text));
        return sel;
      };
      this.priorityInput = pick("priority", "Priority", PRIORITY_ORDER.map(p => [p, PRIORITY_LABELS[p]]));
      this.taskInput = el(this.factCells.taskId.cell, "div", "orbit-decisions-task-picker od-flex", undefined, { data: { field: "taskId" } });
      this.permissionInput = pick("permission", "Permission", Object.entries(PERMISSION_LABELS));
      this.peopleKey = null;
    }
    const cells = this.factCells, owner = Boolean(this.manages) && !this.archived;
    const peopleKey = JSON.stringify([values.owner || "", values.eligible || [], membersKey(api), language()]);
    if (this.peopleKey !== peopleKey) {
      this.peopleKey = peopleKey;
      cells.owner.text.replaceChildren();
      if (values.owner) person(cells.owner.text, api, values.owner); else cells.owner.text.textContent = t("Unknown");
      cells.eligible.text.replaceChildren();
      if (values.eligible?.length) for (const l of values.eligible) api?.renderPerson?.(cells.eligible.text, l);
      else cells.eligible.text.textContent = t("All identified members");
    }
    const dl = vote?.deadline || values.closesAt;
    cells.mode.text.textContent = t(values.mode === "multiple" ? "Multiple choices" : "Single choice") + (values.allowOther ? t(" · Other allowed") : "");
    cells.quorum.text.textContent = values.quorum ? t("{count} voters", { count: values.quorum }) : t("No minimum");
    cells.deadline.text.textContent = dl ? dateLabel(dl) : t("No deadline");
    cells.priority.text.textContent = t(PRIORITY_LABELS[priorityOf(values)]);
    cells.taskId.text.textContent = !this.format2 && values.taskId ? (api?.get?.("task", values.taskId)?.values?.title || t("Linked task unavailable")) : t("None");
    cells.permission.text.textContent = t(PERMISSION_LABELS[values.permission || "team"] || "Unavailable");
    for (const [k, c] of [["priority", this.priorityInput], ["taskId", this.taskInput], ["permission", this.permissionInput]]) {
      cells[k].text.hidden = owner;
      c.hidden = !owner;
      c.disabled = !this.canManage || unavailable;
    }
    cells.taskId.term.hidden = cells.taskId.cell.hidden = Boolean(this.format2);
    if (owner) {
      const locked = !this.canManage || unavailable, canOpen = canOpenTask(this.plugin.app, api, values.taskId || "");
      const key = JSON.stringify([values.taskId || "", locked, canOpen, api?.get?.("task", values.taskId)?.heads || null, language()]);
      if (this.taskInput.dataset.key !== key) {
        this.taskInput.dataset.key = key;
        taskChooser(this.plugin.app, this.taskInput, { taskId: values.taskId || "", locked, open: canOpen ? id => this.plugin.guard(() => this.openTask(id), this.ownerStatus) : null, choose: id => this.act(null, () => this.saveOwnerField("taskId", id), this.ownerStatus) });
      }
      const active = this.root.ownerDocument?.activeElement;
      if (active !== this.priorityInput) this.priorityInput.value = priorityOf(values);
      if (active !== this.permissionInput) this.permissionInput.value = values.permission || "team";
    }
  }

  renderOutcome(values, decision, tally, unavailable = false, vote = null) {
    const explained = outcomeRationale(decision), multiple = values.status === "closed" && !values.outcome && values.mode === "multiple" && !unavailable && Boolean(tally);
    const counts = multiple ? resultCounts(values, tally).map(x => [x.label, x.count]) : [];
    const selected = values.outcome ? values.options?.find(o => o.id === values.outcome)?.label || t(values.outcome === "other" ? "Other" : "Unavailable outcome") : "";
    const breaker = vote?.decidedBy === "tiebreak" ? decision.tiebreak?.actor || "" : "";
    memoRender(this, "outcomeKey", this.outcomeEl, JSON.stringify([selected, explained ? values.rationale : "", counts, breaker, language()]), box => {
      if (selected || multiple) renderOutcomeCard(this, box, decision, { app: this.plugin.app, sourcePath: this.sourcePath, selected, explained, counts, breaker, api: provider(this.plugin.app) });
    }, { markdown: true });
    this.outcomeEl.hidden = !selected && !multiple;
    const context = explained ? "" : values.rationale || "";
    memoRender(this, "contextKey", this.contextBody, JSON.stringify([context, language()]), box => { if (context) renderMarkdown(this, box, context, this.plugin.app, this.sourcePath); }, { markdown: true });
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

  shownVote(api, decision) {
    const p = this.pendingBallot;
    if (!p || p.decisionId !== decision?.id) return voteState(api, decision);
    try { return decisionState(decision, [...decisionRecords(api, "ballot", decision.id).filter(b => b.id !== p.record.id), p.record], { team: teamOf(api), now: Date.now(), heldBallots: heldBallotsFor(api) }); } catch { return voteState(api, decision); }
  }

  renderTally(values, tally, unavailable, api) {
    this.tallyEl.hidden = values.status === "draft";
    const withdrawn = unavailable ? 0 : decisionRecords(api, "ballot", this.id).filter(b => b.values.withdrawn && !hasConflicts(b)).length;
    const key = JSON.stringify(unavailable ? ["unavailable", language()] : [values.status, values.eligible?.length || 0, values.quorum || 0, tally.voters, tally.quorumMet, tally.excluded, withdrawn, tally.void?.length || 0, values.status === "open" && Boolean(voteResult(values, tally).tied?.length), tally.held || 0, language()]);
    memoRender(this, "tallyKey", this.tallyEl, key, box => {
      if (unavailable) { el(box, "span", "orbit-decisions-tally-text od-sub", t("Tally unavailable")); return; }
      const total = values.eligible?.length || 0, line = el(box, "div", "od-flex od-sub");
      el(line, "span", "orbit-decisions-tally-text", total ? t("{count} of {total} voted", { count: tally.voters, total }) : t("{count} voted", { count: tally.voters }));
      if (values.quorum) { el(line, "span", "orbit-decisions-tally-text", t("Quorum: {count}", { count: values.quorum })); chip(line, t(tally.quorumMet ? "Met" : "Not met"), tally.quorumMet ? "green" : "gray"); }
      const excluded = Math.max(0, tally.excluded - withdrawn - (tally.void?.length || 0));
      if (excluded) el(line, "span", "orbit-decisions-tally-text is-warning", t("{count} not counted; review More", { count: excluded }));
      if (values.status === "open" && voteResult(values, tally).tied?.length) chip(line, t("Tied"), "orange");
      if (tally.held > 0) el(line, "span", "orbit-decisions-tally-text is-warning", t(HELD_VOTE_TEXT));
      const bar = el(box, "div", "od-prog", undefined, { "aria-hidden": "true" });
      el(bar, "span", "od-fill").style.transform = `scaleX(${Math.min(1, tally.voters / Math.max(values.quorum || 0, total, 1)).toFixed(4)})`;
    });
  }

  updateDraft(own, values = null, isVoid = false) {
    if (!this.actor) { this.draft = null; return; }
    let draft = this.drafts.get(this.actor);
    if (!draft || (!draft.dirty && draft.revision !== this.ownRevision)) {
      draft = { choices: new Set(own?.values.withdrawn ? [] : own?.values.choices || []), otherText: own?.values.otherText || "", dirty: false, resolve: false, revision: this.ownRevision, seenRevision: this.ownRevision };
      this.drafts.set(this.actor, draft);
    }
    if (draft.seenRevision !== this.ownRevision) { draft.resolve = false; draft.seenRevision = this.ownRevision; }
    if (!draft.dirty && values) {
      const allowed = new Set([...(values.options || []).map(o => o.id), ...(values.allowOther ? ["other"] : [])]);
      draft.choices = new Set(isVoid || own?.values.withdrawn ? [] : (own?.values.choices || []).filter(id => allowed.has(id)));
    }
    this.draft = draft;
  }

  ensureBallot(values) {
    const key = JSON.stringify([values.options, values.allowOther, values.mode, language()]);
    if (this.definitionKey === key) return;
    this.definitionKey = key;
    clearMarkdown(this, this.ballotEl);
    this.ballotEl.replaceChildren();
    this.ballotDetails.replaceChildren();
    const head = sectionHeader(this.ballotEl, "Options");
    this.ballotHeading = head.firstChild;
    this.ballotHeading.id = uniqueId("orbit-decision-ballot");
    this.ballotHelp = el(head, "span", "od-sub od-auto", "");
    const single = values.mode !== "multiple", grid = el(this.ballotEl, "div", "od-opts od-col", undefined, { role: single ? "radiogroup" : "group", "aria-labelledby": this.ballotHeading.id, on: {
      keydown: e => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        const list = [...this.optionElements.values()].map(v => v.control), idx = list.indexOf(e.target);
        if (idx >= 0) { e.preventDefault(); list[(idx + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length].focus(); }
      },
    } });
    this.optionElements = new Map();
    for (const item of [...values.options, ...(values.allowOther ? [{ id: "other", label: t("Other") }] : [])]) {
      const control = button(grid, "", () => this.choose(item.id, values), "orbit-decisions-option");
      control.dataset.option = item.id; control.setAttribute("role", single ? "radio" : "checkbox");
      el(control, "span", "od-mark");
      const label = el(control, "div", "", undefined, { id: uniqueId("orbit-decision-option"), inert: "" });
      control.setAttribute("aria-labelledby", label.id);
      renderMarkdown(this, label, item.label, this.plugin.app, this.sourcePath);
      const stats = el(control, "span", "od-ost");
      const voters = el(stats, "span", "od-vtr", ""), count = el(stats, "span", "od-cnt", "0"), share = el(stats, "span", "od-shr", "");
      const fill = el(el(control, "span", "od-bar"), "span", "od-fill");
      this.optionElements.set(item.id, { control, count, share, fill, voters, label });
    }
    this.otherField = el(this.ballotEl, "div", "od-col od-mt");
    if (this.otherOwner) this.removeChild(this.otherOwner);
    this.otherOwner = this.addChild(new Component());
    this.otherInput = fieldBlock(this.otherField, "Your answer", w => mountMarkdownEditor(this.plugin.app, this.otherOwner, w, {
      field: "other", placeholder: "Shared with your ballot.", minHeight: "3.5em", sourcePath: () => this.sourcePath,
      onChange: text => { if (this.draft) { this.draft.otherText = text; this.draft.dirty = true; this.updateDirtyLabel(); } },
      onSubmit: () => { if (!this.saveButton.disabled) this.saveButton.click(); }, onEscape: () => this.closeDialog?.(),
    }), "Shared with your ballot.");
    this.ballotActions = el(this.otherField, "div", "od-flex");
    this.saveButton = kitButton(this.ballotActions, "Save answer", () => this.act(this.saveButton, () => this.saveBallot(false), this.ballotStatus), { mods: ["primary", "small"], actionName: "save-answer" });
    this.dirtyLabel = el(this.ballotActions, "span", "od-sub", "", { role: "status" });
    const yours = el(this.ballotEl, "div", "od-flex od-note od-mt");
    this.ballotSaved = element(yours, "span", "");
    this.confirmButton = kitButton(yours, "Keep my choice", () => this.act(this.confirmButton, () => this.recastBallot(), this.ballotStatus), { icon: "check", mods: ["primary", "small"], actionName: "keep-choice", hidden: true });
    this.withdrawButton = kitButton(yours, "Withdraw", () => this.act(this.withdrawButton, () => this.saveBallot(true), this.ballotStatus), { mods: ["quiet", "small"], actionName: "withdraw" });
    this.ballotStatus = feedbackLine(this.ballotEl);
    this.ownConflictEl = element(this.ballotDetails, "div");
    this.ownConflictRevision = undefined;
    this.resolveField = element(this.ballotDetails, "div");
    this.resolveCheck = checkbox(this.resolveField, "I reviewed the conflicts. Explicitly replace every conflicting field with this complete ballot and keep the history.", false, { on: { change: () => { if (this.draft) { this.draft.resolve = this.resolveCheck.checked; this.refresh(); } } } });
  }

  choose(id, values) {
    if (this.review) return this.act(null, () => this.reviewVerdict(id), this.ballotStatus);
    if (isReviewDecision(values)) return this.plugin.guard(() => { throw new Error("Answer a review on its page: approve it or request changes."); }, this.ballotStatus);
    if (!this.canVote || !this.draft) return;
    const allowed = new Set([...values.options.map(o => o.id), ...(values.allowOther ? ["other"] : [])]);
    const choices = new Set([...this.draft.choices].filter(c => allowed.has(c)));
    if (values.mode === "single") {
      if (choices.size === 1 && choices.has(id) && !(id === "other" && !this.draft.otherText.trim())) return;
      choices.clear();
      choices.add(id);
    } else if (!choices.delete(id)) {
      choices.add(id);
    }
    Object.assign(this.draft, { choices, dirty: true, version: (this.draft.version || 0) + 1 });
    if (choices.has("other") && !this.draft.otherText.trim()) {
      this.refresh();
      this.otherInput?.focus();
      return;
    }
    if (values.mode === "multiple") {
      this.refresh();
      clearTimeout(this.ballotTimer);
      this.ballotTimer = setTimeout(() => {
        this.ballotTimer = null;
        void this.saveDraft();
      }, BALLOT_PAUSE_MS);
      return;
    }
    return this.saveDraft();
  }

  saveDraft() {
    clearTimeout(this.ballotTimer);
    this.ballotTimer = null;
    if (this.busy) {
      this.ballotQueued = true;
      return;
    }
    const draft = this.draft;
    const own = this.ownBallot;
    if (!draft?.dirty || (draft.choices.has("other") && !draft.otherText.trim())) return;
    const saved = own && !hasConflicts(own) && !own.values.withdrawn ? own.values : null;
    const choices = [...draft.choices];
    const same = saved
      ? choices.length === saved.choices.length && choices.every(c => saved.choices.includes(c)) && (saved.otherText || "") === (draft.choices.has("other") ? draft.otherText : "")
      : !choices.length && (!own || (!hasConflicts(own) && own.values.withdrawn === true));
    if (same && !draft.resolve) {
      draft.dirty = false;
      this.refresh();
      return;
    }
    return this.act(null, () => this.saveBallot(!choices.length), this.ballotStatus);
  }

  flushQueuedBallot() {
    if (!this.ballotQueued || this.busy) return;
    this.ballotQueued = false;
    void this.saveDraft();
  }

  flushBallot() {
    if (this.ballotTimer) {
      clearTimeout(this.ballotTimer);
      this.ballotTimer = null;
      void this.saveDraft();
    } else if (this.ballotQueued) {
      this.flushQueuedBallot();
    }
  }

  async reviewVerdict(optionId) {
    const review = this.review, to = VERDICT_STEPS[optionId];
    if (!review || !to || !this.reviewWritable || !review.next.includes(to)) return;
    const reviews = provider(this.plugin.app)?.reviews;
    if (reviews?.version !== 1) throw new Error("Update and enable Orbit Identity first.");
    await this.runMutation({ checkOwner: false, checkRevision: false }, async () => {
      await reviews.transition(review.path, to, { expected: review.state });
      report(this.ballotStatus, t("Now {state}. The page banner is updated.", { state: t(to === "approved" ? "Approved" : "Changes requested") }));
    });
  }

  updateDirtyLabel() {
    if (!this.dirtyLabel) return;
    this.dirtyLabel.textContent = this.draft?.dirty ? t(this.draft.revision !== this.ownRevision ? "Unsaved answer kept. Your saved ballot changed elsewhere; review it before replacing it." : "Not saved yet") : "";
    this.dirtyLabel.hidden = !this.draft?.dirty || !this.draft?.choices.has("other");
  }

  updateBallot(values, tally, own, state) {
    const review = this.review, api = provider(this.plugin.app), members = membersKey(api);
    this.ballotHelp.textContent = t(
      state.stale ? "Provider unavailable. Any local draft is kept in this view."
        : state.conflict || state.diagnostics.length ? "Voting is read-only until the journal is repaired."
        : this.archived ? "This decision is archived. Unarchive it to vote again."
        : review ? (review.state === "approved" ? "The page passed review. Reopen the review to change it." : !review.canReview ? "Only the page's reviewers give a verdict here." : "Choose Approve or Request changes; the page's review state and banner update too.")
        : values.status === "draft" ? (values.owner === this.actor ? "Voting has not started. Start it when the options are ready." : "Voting has not started yet.")
        : values.status === "closed" ? "Voting has ended."
        : !this.actor ? "Refresh your Git identity in Orbit Identity to cast your own ballot."
        : !state.allowed ? "You are not in this decision's eligible logins. Results remain visible."
        : hasConflicts(own) ? "Your ballot has conflicts. Review More before saving."
        : values.mode === "multiple" ? "Multiple choice · saves a moment after your last click" : "Single choice · a click saves your vote"
    );
    const leading = Math.max(0, ...Object.values(tally.counts || {}));
    for (const [id, view] of this.optionElements) {
      const selected = Boolean(this.draft?.choices.has(id)), count = tally.counts[id] || 0, share = tally.voters ? Math.round(count / tally.voters * 100) : 0;
      view.control.disabled = review ? !this.reviewWritable || !review.next.includes(VERDICT_STEPS[id]) : !this.canVote;
      view.control.setAttribute("aria-checked", String(selected));
      view.control.classList.toggle("is-selected", selected);
      view.control.classList.toggle("is-leading", count > 0 && count === leading);
      view.control.classList.toggle("is-outcome", values.status === "closed" && values.outcome === id);
      view.count.textContent = state.stale || state.conflict ? "—" : String(count);
      view.share.textContent = state.stale || state.conflict || !tally.voters ? "" : `${share}%`;
      view.fill.style.transform = `scaleX(${(share / 100).toFixed(4)})`;
      const voters = tally.ballots.filter(b => b.choices.includes(id));
      view.voters.hidden = !voters.length;
      const vKey = JSON.stringify([voters.map(b => [b.actor, b.preEdit]), members, language()]);
      if (view.votersKey === vKey) continue;
      view.votersKey = vKey; view.voters.replaceChildren();
      for (const b of voters) {
        const av = api?.renderPerson?.(view.voters, b.actor);
        if (b.preEdit && av?.classList) { av.classList.add("is-pre-edit"); av.title = t("{name} · cast before the edit", { name: personName(api, b.actor) }); av.setAttribute?.("aria-label", av.title); }
      }
    }
    this.otherField.hidden = !values.allowOther || !this.draft?.choices.has("other") || !this.canVote;
    if (!this.otherField.hidden) this.otherInput.materialize();
    if (this.otherInput.value !== (this.draft?.otherText || "")) this.otherInput.value = this.draft?.otherText || "";
    this.otherInput.disabled = !this.canEdit || this.busy;
    if (this.ownConflictRevision !== `${this.actor}:${this.ownRevision}`) { showConflicts(this.ownConflictEl, own, api); this.ownConflictRevision = `${this.actor}:${this.ownRevision}`; }
    const conflict = hasConflicts(own), resolvable = Object.keys(own?.conflicts || {}).every(k => BALLOT_FIELDS.has(k));
    this.resolveField.hidden = !conflict;
    this.resolveCheck.checked = Boolean(this.draft?.resolve);
    this.resolveCheck.disabled = !this.canEdit || this.busy || !resolvable;
    setLabel(this.saveButton, t(conflict ? "Resolve & save ballot" : "Save answer"));
    setLabel(this.withdrawButton, t(conflict ? "Resolve & withdraw" : "Withdraw"));
    const ready = !conflict || (resolvable && this.draft?.resolve);
    this.saveButton.disabled = !this.canEdit || !ready;
    this.withdrawButton.disabled = !this.canEdit || !own || (!conflict && own.values.withdrawn === true) || !ready;
    this.withdrawButton.hidden = !own || (!conflict && own.values.withdrawn === true) || values.status === "closed" || Boolean(review) || this.archived;
    const label = id => (id === "other" ? t("Other") : values.options?.find(o => o.id === id)?.label || historicLabel(this.lastDecision, id) || t("Unavailable option"));
    const mine = !conflict && this.actor ? (tally.ballots || []).find(b => b.actor === this.actor) : null;
    const myVoid = !conflict && this.actor ? (tally.void || []).find(e => e.actor === this.actor) : null;
    const chosen = own ? (own.values.choices || []).map(label).join(t(", ")) || t("None") : "";
    this.ballotSaved.textContent = conflict
      ? t(resolvable ? "Your conflicted ballot is excluded. Choose a complete replacement or explicitly withdraw it, then confirm resolution in More." : "This ballot has unsupported conflicting fields. It is read-only; repair the journal before saving.")
      : own?.values.withdrawn ? t("Your ballot was withdrawn. History is preserved.")
      : myVoid ? t(this.canEdit ? "Your vote is void: {reason}. Please vote again." : "Your vote is void: {reason}.", { reason: t(VOID_REASONS[myVoid.reason] || "it no longer fits the vote") })
      : mine?.preEdit ? t("You voted before the edit: {choices}", { choices: chosen })
      : own ? t("You voted: {choices}", { choices: chosen }) : this.canEdit ? t("You have not voted yet.") : "";
    this.ballotSaved.classList.toggle("is-warning", Boolean(myVoid));
    this.confirmButton.hidden = !mine?.preEdit || !this.canEdit || Boolean(review);
    this.confirmButton.disabled = !this.canEdit;
    this.ballotSaved.parentNode.hidden = !this.ballotSaved.textContent;
    this.updateDirtyLabel();
  }

  renderOther(tally) {
    const responses = tally.ballots.filter(b => b.choices.includes("other")), api = provider(this.plugin.app);
    this.otherResults.hidden = !responses.length;
    memoRender(this, "otherResultsKey", this.otherResults, JSON.stringify([responses.map(r => [r.actor, r.otherText]), membersKey(api), language()]), box => {
      if (!responses.length) return;
      el(box, "h3", "orbit-ui-modal-section-title", t("Other answers"));
      for (const r of responses) { const card = el(box, "article", "od-box od-col"); person(card, api, r.actor); el(card, "p", "od-prose", r.otherText); }
    });
  }

  async saveBallot(withdrawn) {
    if (!(this.canEdit || this.canVote) || !this.actor || !this.draft || this.busy) return;
    clearTimeout(this.ballotTimer);
    this.ballotTimer = null;
    const actor = this.actor;
    const draft = this.draft;
    const version = draft.version || 0;
    const expected = this.ownRevision;
    const resolve = draft.resolve;
    const choices = withdrawn ? [] : [...draft.choices];
    const patch = { decisionId: this.id, choices, otherText: !withdrawn && choices.includes("other") ? draft.otherText : "", withdrawn };
    if (!withdrawn && !choices.length) throw new Error("Choose at least one option before saving your ballot.");
    if (!withdrawn && choices.includes("other") && !patch.otherText.trim()) throw new Error("Type your Other response before saving.");
    this.busy = true;
    this.refresh();
    let saved = false;
    try {
      const api = requireIdentity(this.plugin.app, actor);
      if ((!this.alive && !this.closing) || !this.plugin.active) throw new Error("The decision view closed before saving. No new ballot was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || hasConflicts(decision)) throw new Error("The decision is missing or conflicted. Refresh before voting.");
      const key = `${this.id}--${actor}`;
      const own = api.get("ballot", key);
      const conflicted = hasConflicts(own);
      if (revision(own) !== expected) throw new Error("Your saved ballot changed during this action. Review the refreshed ballot, then save again.");
      if (conflicted && (!resolve || Object.keys(own.conflicts).some(k => !BALLOT_FIELDS.has(k)))) throw new Error("Review and explicitly confirm resolution of every conflicting ballot field first.");
      this.pendingBallot = { decisionId: this.id, record: { kind: "ballot", id: key, heads: [], conflicts: {}, history: [...(own?.history || []), { at: new Date().toISOString(), actor }], values: { ...own?.values, ...patch, owner: actor } } };
      this.refresh();
      await queued(this.plugin, () => api.mutate("ballot", key, patch, { resolve: conflicted && resolve, expectedHeads: own?.heads || [] }));
      const latest = api.get("ballot", key);
      const rev = revision(latest);
      this.ownBallot = latest;
      this.ownRevision = rev;
      if ((draft.version || 0) === version) this.drafts.delete(actor);
      else Object.assign(draft, { revision: rev, seenRevision: rev, resolve: false });
      saved = true;
      report(this.ballotStatus, t(withdrawn ? "Your ballot was withdrawn. History is preserved." : "Your vote was saved."));
    } finally {
      this.pendingBallot = null;
      this.busy = false;
      this.refresh();
      const q = this.ballotQueued;
      this.ballotQueued = false;
      if (saved && q) void this.saveDraft();
    }
  }

  async recastBallot() {
    const expected = this.ownRevision;
    await this.runMutation({ guard: this.canEdit && Boolean(this.actor), checkOwner: false, checkRevision: false, closedError: "The decision view closed before saving. No new ballot was submitted." }, async (api, decision, actor) => {
      if (!decision || hasConflicts(decision)) throw new Error("The decision is missing or conflicted. Refresh before voting.");
      const own = api.get("ballot", `${this.id}--${actor}`);
      if (!own || hasConflicts(own) || own.values.withdrawn || revision(own) !== expected) throw new Error("Your saved ballot changed during this action. Review the refreshed ballot, then save again.");
      await queued(this.plugin, () => api.mutate("ballot", own.id, { decisionId: this.id, choices: [...own.values.choices], otherText: own.values.otherText, withdrawn: false }, { expectedHeads: own.heads }));
      this.drafts.delete(actor);
      report(this.ballotStatus, t("Your vote was saved."));
    });
  }

  renderVotes(values, decision, tally, api) {
    const pre = (tally.ballots || []).filter(b => b.preEdit), voided = tally.void || [], show = values.status === "open" && !this.review && (pre.length > 0 || voided.length > 0);
    this.votesEl.hidden = !show;
    memoRender(this, "votesKey", this.votesEl, show ? JSON.stringify([pre.map(b => [b.actor, b.choices]), voided.map(e => [e.actor, e.choices, e.reason]), values.options, language()]) : "", box => {
      if (!show) return;
      el(sectionHeader(box, "Votes to check"), "span", "od-sub od-auto", t("The vote changed after these were cast."));
      const list = el(box, "div", "od-col"), label = id => (id === "other" ? t("Other") : plainLabel(historicLabel(decision, id) || t("Unavailable option"), 48));
      const addRow = (entry, mark, tone, note = "") => {
        const line = el(list, "div", "orbit-decisions-vote-row", undefined, { data: { state: tone === "red" ? "void" : "pre-edit" } });
        person(line, api, entry.actor);
        el(line, "span", "od-vch", entry.choices.map(label).join(t(", ")));
        chip(line, t(mark), tone);
        if (note) el(line, "span", "od-sub", note);
      };
      for (const e of pre) addRow(e, "Cast before the edit", "yellow");
      for (const e of voided) addRow(e, "Void", "red", t(VOID_REASONS[e.reason] || "it no longer fits the vote"));
    });
  }

  startEdit() {
    if (!this.canEditDefinition || this.busy || this.editing || !this.lastDecision) return;
    if (this.editingContext) this.editContext(false);
    this.choosing = false;
    const decision = this.lastDecision, values = decision.values, form = this.editEl;
    this.editing = { heads: [...decision.heads], revision: this.decisionRevision };
    this.titleInput.value = values.title || "";
    form.replaceChildren();
    const editor = buildOptionEditor(form, { sortable: true, onInput: () => this.renderEditEffects(), onSync: () => this.renderEditEffects() });
    const rules = buildRuleFields(el(form, "div", "orbit-ui-form-grid"), {
      app: this.plugin.app, mode: values.mode, closesAt: values.closesAt, quorum: values.quorum ?? 1, eligible: values.eligible || [],
      onChange: () => this.renderEditEffects(), onMode: () => editor.sync(rules.modeInput.value === "multiple"),
    });
    const other = checkbox(form, "Allow Other with a written answer", values.allowOther !== false, { data: { field: "other" }, on: { change: () => this.renderEditEffects() } });
    const effects = el(form, "div", "od-box od-col", undefined, { role: "status" });
    Object.assign(this.editing, { editor, rows: editor.rows, mode: rules.modeInput, deadline: rules.deadlineInput, time: rules.timeInput, quorum: rules.quorumInput, voterState: rules.state, other, effects, status: feedbackLine(form) });
    editor.setRows(values.options || []);
    editor.sync(rules.modeInput.value === "multiple");
    this.holdKeys();
    this.refresh();
    this.titleInput.focus?.();
  }

  editValues(decision = this.lastDecision) {
    const ed = this.editing, original = decision.values.closesAt || "";
    const rows = ed.rows.map(e => ({ id: e.id || undefined, label: e.input.value.replace(/\s+/g, " ").trim() })).filter(r => r.label);
    let closesAt = deadlineIso(ed.deadline.value, ed.time.value);
    if (original && closesAt && Math.floor(Date.parse(original) / 60000) === Math.floor(Date.parse(closesAt) / 60000)) closesAt = original;
    const valid = validateDecisionInput({ title: this.titleInput.value, labels: rows.map(r => r.label), mode: ed.mode.value === "multiple" ? "multiple" : "single", allowOther: ed.other.checked, eligible: ed.voterState.eligible, quorum: ed.quorum.value, closesAt, api: provider(this.plugin.app), now: closesAt && closesAt !== original ? Date.now() : null });
    return { ...valid, options: assignOptionIds(decision, rows) };
  }

  renderEditEffects() {
    const ed = this.editing, decision = this.lastDecision;
    if (!ed?.effects || !decision) return;
    const api = provider(this.plugin.app), box = ed.effects;
    let patch = null;
    try { patch = definitionChanges(decision.values, this.editValues(decision)); } catch {}
    const changed = Boolean(patch) && Object.keys(patch).length > 0, lines = [];
    this.editSaveButton.disabled = Boolean(patch) && !changed;
    if (changed) {
      const eff = editEffects(decision, decisionRecords(api, "ballot", decision.id), patch, Date.now(), { format: teamOf(api).decisionFormat, held: heldBallotsFor(api)(decision.id) });
      for (const reason of Object.keys(VOID_EFFECTS)) { const actors = eff.voided.filter(e => e.reason === reason).map(e => e.actor); if (actors.length) lines.push([t(VOID_EFFECTS[reason], { names: namesOf(api, actors) }), "warning"]); }
      if (eff.recheck && eff.counted.length) lines.push([t("The question, options, voting mode or Other change: everyone who voted ({count}) is asked to check their vote again.", { count: eff.counted.length }), ""]);
      if (eff.restored.length) lines.push([t("{names}: their votes count again.", { names: namesOf(api, eff.restored.map(e => e.actor)) }), ""]);
      if (!lines.length) lines.push([t("Votes already cast stay as they are."), ""]);
    } else if (patch) lines.push([t("Nothing has changed yet."), "muted"]);
    box.replaceChildren();
    const stale = ed.revision !== this.decisionRevision;
    box.hidden = !lines.length && !stale;
    if (lines.length) {
      el(box, "div", "orbit-ui-modal-section-title", t("When you save"));
      const list = el(box, "ul", "od-efl");
      for (const [text, tone] of lines) element(list, "li", text, undefined, tone ? { data: { tone } } : undefined);
    }
    if (stale) el(box, "p", "od-sub is-warning", t("This vote changed elsewhere since you started editing. Cancel and edit again to keep the newer version."));
  }

  renderEditMode(values, decision, unavailable) {
    if (this.editing && !this.busy && (!this.canEditDefinition || unavailable)) {
      this.editing = null; if (!this.editingContext) this.releaseKeys();
      report(this.ownerStatus, t("Editing stopped: this vote can no longer be edited."), "error");
    }
    const editing = Boolean(this.editing);
    this.root.classList.toggle("is-editing", editing);
    this.editEl.hidden = this.titleInput.hidden = this.editActions.hidden = !editing;
    this.titleEl.hidden = editing;
    if (!editing) { if (this.editEl.children.length) this.editEl.replaceChildren(); return; }
    this.renderEditEffects();
  }

  cancelEdit() {
    if (!this.editing || this.busy) return;
    this.endEdit();
    this.editButton?.focus?.();
  }

  endEdit() {
    this.editing = null;
    if (!this.editingContext) this.releaseKeys();
    this.refresh();
  }

  async saveEdit() {
    const ed = this.editing;
    if (!ed || this.busy) return;
    if (!this.canManage) throw new Error("Only the owner can update a conflict-free decision.");
    this.editValues();
    let saved = null;
    await this.runMutation({ checkRevision: false, checkFormat2: true, onFinally: () => { if (saved && this.editing === ed) this.endEdit(); else this.refresh(); } }, async (api, decision) => {
      if (decision.archived || pageDeleted(this.plugin.app, decision)) throw new Error("This decision is archived. Restore it before changing it, voting or commenting.");
      if (decision.values.status !== "draft" && decision.values.status !== "open") throw new Error("Only a draft or an open vote can change. Reopen voting first.");
      if (!sameHeads(decision.heads, ed.heads)) throw new Error("This vote changed elsewhere since you started editing. Cancel and edit again to keep the newer version.");
      const patch = definitionChanges(decision.values, this.editValues(decision));
      if (Object.keys(patch).length) await queued(this.plugin, () => api.mutate("decision", this.id, withMovedLinks(api, decision.values, patch), { expectedHeads: decision.heads }));
      saved = patch;
    });
    report(this.ownerStatus, t(!Object.keys(saved).length ? "Nothing changed." : RECHECK.some(k => Object.hasOwn(saved, k)) ? "Saved. Everyone who voted is asked to check their vote again." : "Saved."));
    this.editButton?.focus?.();
  }

  renderSuperseded(incoming) {
    const by = incoming.filter(e => e.relation === "supersedes"), first = by[0]?.record || null;
    this.supersededEl.hidden = !first;
    memoRender(this, "supersededKey", this.supersededEl, first ? JSON.stringify([first.id, first.values?.title, by.length, language()]) : "", box => {
      if (!first) return;
      if (typeof setIcon === "function") setIcon(el(box, "span", "od-ico"), "replace");
      const text = element(box, "div");
      const link = kit.inlineLink(text, { label: plainLabel(first.values?.title || t("Untitled decision"), 80), onClick: () => this.plugin.guard(() => this.openOtherDecision(first.id), this.ownerStatus) });
      link.classList.add("orbit-decisions-inline-link");
      sentence(text, by.length > 1 ? "Superseded by {title} and {count} more" : "Superseded by {title}", "title", link, { count: by.length - 1 });
    });
  }

  openOtherDecision(id) { this.closeDialog?.(); return this.plugin.openDecision(id); }

  linkRow(link, api, incoming = false, record = null, states = null) {
    const app = this.plugin.app, row = { kind: link.kind, target: link.target, relation: link.relation, incoming };
    if (link.kind === "task") {
      const task = api?.get?.("task", link.target);
      Object.assign(row, { label: "Task", tone: LINK_TONES.task, title: task ? taskItem(task).title : t("Unavailable task"), missing: !task, status: task ? statusChip(task) : null });
      if (task && canOpenTask(app, api, link.target)) row.open = () => this.openTask(link.target);
    } else if (link.kind === "page") {
      const target = row.target = followPage(api, link.target), file = app.vault?.getAbstractFileByPath?.(target), slash = target.lastIndexOf("/"), known = states?.stateOf(target);
      Object.assign(row, { label: "Page", tone: LINK_TONES.page, title: target.slice(slash + 1).replace(/\.md$/i, ""), meta: slash > 0 ? target.slice(0, slash) : "", missing: !(file instanceof TFile), document: DOCUMENT_STATE_LOOKS[known?.state] ? { state: known.state, path: known.path } : null });
      if (file instanceof TFile) row.open = async () => { await this.plugin.openPage(target); this.closeDialog?.(); };
    } else {
      const other = record || api?.get?.("decision", link.target);
      Object.assign(row, { label: (incoming ? REVERSE_LABELS : LINK_LABELS)[link.relation] || "Related", tone: LINK_TONES[link.relation] || "gray", title: other ? plainLabel(other.values?.title || t("Untitled decision"), 120) : t("Unavailable decision"), missing: !other, status: other ? decisionChip(other, api) : null });
      if (other) row.open = () => this.openOtherDecision(link.target);
    }
    return row;
  }

  renderLinks(values, decision, api, incoming, writable) {
    const editable = writable && Boolean(this.format2) && Boolean(this.manages) && !this.archived && !this.review, states = documentStates(this.plugin.app);
    const rows = [...outgoingLinks(values).map(l => this.linkRow(l, api, false, null, states)), ...incoming.map(e => this.linkRow({ kind: "decision", target: e.record.id, relation: e.relation }, api, true, e.record))];
    const show = rows.length > 0 || editable;
    this.linksEl.hidden = !show;
    memoRender(this, "linksKey", this.linksBody, show ? JSON.stringify([rows, editable, language()]) : "", box => {
      if (!show) return;
      const head = sectionHeader(box, "Links");
      if (rows.length) el(head, "span", "orbit-ui-count", String(rows.length));
      if (editable) {
        const add = kitButton(head, "Add link", e => this.openLinkMenu(e, add), { icon: "plus", mods: ["quiet", "small"], actionName: "add-link", cls: "od-auto" });
        add.setAttribute("aria-haspopup", "menu");
      }
      const list = el(box, "div", "od-col");
      if (!rows.length) el(list, "p", "od-note", t("No links yet. Link the tasks, pages and decisions this vote belongs with."));
      for (const row of rows) {
        const line = el(list, "div", "orbit-decisions-link-row", undefined, { data: { kind: row.kind } });
        chip(line, t(row.label), row.tone);
        const title = el(line, "span", `orbit-decisions-link-title od-trim${row.missing ? " is-missing" : ""}`, row.open ? undefined : row.title);
        if (row.open) setLabel(kitButton(title, "", () => this.plugin.guard(row.open, this.linksStatus), { mods: ["link"] }), row.title);
        if (row.meta) el(line, "span", "od-lmeta od-sub od-trim", row.meta);
        if (row.document) documentStateChip(line, row.document, { size: "m" });
        if (row.status) chip(line, row.status.text, row.status.tone);
        if (editable && !row.incoming) {
          const rm = iconButton(line, "x", t("Remove {name}", { name: row.title }),
            () => this.act(rm, () => this.changeLinks({ remove: [{ kind: row.kind, target: row.target }] }), this.linksStatus).then(res => { if (res !== false && !rm.isConnected) this.linksBody.querySelector("[data-action=\"add-link\"]")?.focus?.(); }), "od-lrm");
          rm.dataset.action = "remove-link";
        }
      }
    });
  }

  openLinkMenu(event, anchor) {
    if (typeof Menu !== "function") return;
    const menu = new Menu(), api = provider(this.plugin.app), vals = this.lastDecision?.values;
    const add = (title, icon, fn) => menu.addItem(i => { i.setTitle(t(title)); i.setIcon?.(icon); i.onClick(() => { void this.plugin.guard(fn, this.linksStatus); }); });
    const apply = list => this.afterWrites(() => this.changeLinks({ add: list }));
    add("Task…", "list-checks", () => pickTasks(this.plugin.app, { tasks: safeList(api, "task").filter(x => !hasConflicts(x)), exclude: outgoingLinks(vals).filter(l => l.kind === "task").map(l => l.target), multiple: true, title: t("Link tasks"), applyLabel: t("Link"), onApply: ids => apply(ids.map(target => ({ kind: "task", target, relation: "link" }))) }));
    add("Page…", "file-text", () => pickNotes(this.plugin.app, { exclude: outgoingLinks(followedLinks(api, vals)).filter(l => l.kind === "page").map(l => l.target), title: t("Link pages"), onApply: paths => apply(paths.map(target => ({ kind: "page", target, relation: "link" }))) }));
    menu.addSeparator();
    for (const [title, icon, rel] of [["Supersedes a decision…", "replace", "supersedes"], ["Follows a decision…", "corner-down-right", "follows"], ["Related decision…", "link-2", "related"]]) {
      add(title, icon, () => {
        const same = new Set(outgoingLinks(vals).filter(l => l.kind === "decision" && l.relation === rel).map(l => l.target));
        pickDecision(this.plugin.app, { title: t(PICK_TITLES[rel]), decisions: safeList(api, "decision").filter(r => r.id !== this.id && !same.has(r.id)), onApply: id => apply([{ kind: "decision", target: id, relation: rel }]) });
      });
    }
    const box = anchor?.getBoundingClientRect?.();
    if (event && event.detail !== 0 && (event.clientX || event.clientY)) menu.showAtMouseEvent(event);
    else if (box) menu.showAtPosition({ x: box.left, y: box.bottom + 4 }, anchor.ownerDocument);
  }

  async changeLinks(change) {
    if (!this.canManage || this.busy) throw new Error("Only the owner can update a conflict-free decision.");
    await this.runMutation({ checkFormat2: true }, async (api, decision) => {
      const next = applyLinkChanges(followedLinks(api, decision.values), change, { taskExists: id => { const x = api.get("task", id); return Boolean(x) && !hasConflicts(x); } });
      if (next.links.length > MAX_LINKS) throw new Error("A decision links at most 50 tasks, pages and decisions.");
      const patch = linkPatch(decision.values, next);
      if (patch.taskId) checkTask(api, patch.taskId);
      if (Object.keys(patch).length) await queued(this.plugin, () => api.mutate("decision", this.id, patch, { expectedHeads: decision.heads }));
      report(this.linksStatus, t(change.remove?.length ? "Link removed." : "Linked."));
    });
  }
}

function mountDecisionDetail(containerEl, plugin, id, { sourcePath = "", close = null, discussion = false, ballot = false, commentId = "", embedded = true } = {}) {
  containerEl.classList.add("orbit-decisions-dialog");
  if (embedded) containerEl.classList.add("orbit-decisions-modal", "is-embedded");
  const child = new DecisionRenderChild(containerEl, plugin, id, sourcePath, { close, embedded });
  child.load();
  const cid = typeof commentId === "string" ? commentId : "";
  if (cid) child.focusComment?.(cid);
  else if (discussion) child.discussionCleanup?.open?.({ scroll: true });
  if (ballot && !cid) child.focusBallot?.();
  return { child, focusComment: target => child.focusComment?.(target), focusBallot: () => child.focusBallot?.(), runPrimary: () => child.runPrimary?.(), refresh: () => child.refresh?.(), destroy: () => { child.unload(); containerEl.replaceChildren(); } };
}

class DecisionModal extends Modal {
  constructor(plugin, id, { discussion = false, ballot = false, commentId = "" } = {}) { super(plugin.app); Object.assign(this, { plugin, id, discussion, ballot, commentId: typeof commentId === "string" ? commentId : "" }); }

  onOpen() {
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "mod-wide", "orbit-decisions-modal", "orbit-decisions-reader-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    const handle = this.pane = mountDecisionDetail(this.contentEl, this.plugin, this.id, { close: () => this.close(), discussion: this.discussion, ballot: this.ballot, commentId: this.commentId, embedded: false });
    this.child = handle.child;
    if (this.child.titleId) this.modalEl.setAttribute("aria-labelledby", this.child.titleId);
    this.scope?.register?.(["Mod"], "Enter", () => { this.child?.runPrimary?.(); return false; });
  }

  onClose() { this.pane?.destroy?.(); this.plugin.modals.delete(this); }
}

const DecisionOwner = require("./owner");
for (const [name, desc] of Object.entries(Object.getOwnPropertyDescriptors(DecisionOwner.prototype))) {
  if (name !== "constructor") Object.defineProperty(DecisionRenderChild.prototype, name, desc);
}

module.exports = { DecisionRenderChild, DecisionModal, mountDecisionDetail };
