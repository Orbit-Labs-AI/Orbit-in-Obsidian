"use strict";

const { Modal, Component, MarkdownRenderChild, Scope, TFile, Menu } = require("obsidian");
const { t, language } = require("../../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../../orbit-core/runtime/schedule");
const { place } = require("../../../orbit-core/collab/store-layout");
const { dateField } = require("../../../orbit-core/ui/date-picker");
const { deleteButton } = require("../../../orbit-collab-core/delete-button");
const {
  openTrajectory, openDecisionHistory, reviewsByDecision, reviewSteps,
  stateChip, roundChip, VERDICT_STEPS,
} = require("../../../orbit-core/collab/trajectory");
const { journalListing, decisionRecords } = require("../../../orbit-core/collab/journal-listing");
const { documentStateChip, documentStateKey, documentStates, DOCUMENT_STATE_LOOKS } = require("../../../orbit-core/collab/document-state");
const { isReviewDecision } = require("../../../orbit-core/collab/core-constants");
const { pickTasks, pickDecision, pickNotes, taskItem, statusChip } = require("../../../orbit-core/collab/pickers");
const kit = require("../../../orbit-core/collab/ui-kit");
const U = require("../ui");
const V = require("../vote-view");
const P = require("../providers");
const { needLive, ballotGate, ownerGate, writeTiebreak, writeOwner } = require("../owner-gate");
const { repairOf } = require("../conflict-repair");
const { decisionBlock } = require("../blocks");
const { decisionChip } = require("../card");
const { VoteDraft, answered } = require("../vote-draft");

const { el, kb, spacer, heading, help, setLabel, chip, setChip, feedbackLine, report, memo, renderMarkdown, clearMarkdown } = U;
const { has, hasConflicts, voteState, dateLabel, optionLabel, plainLabel, outgoingLinks } = V;
const { queued, provider, personName, withMovedLinks } = P;

const SHELL_EVENTS = [
  "orbit-collab:changed", "orbit-identity:changed", "orbit-language:changed",
  "orbit-reviews:changed", "orbit-identity:lifecycle", "orbit-references:changed",
];
const FACT_ROWS = [
  ["owner", "Owner"], ["mode", "Voting mode"], ["eligible", "Eligible voters"], ["quorum", "Quorum"],
  ["deadline", "Deadline"], ["priority", "Priority"], ["taskId", "Linked task"], ["permission", "Permission"],
];
const BALLOT_FIELDS = new Set(["decisionId", "choices", "otherText", "withdrawn"]);
const REVIEW_FIELDS = new Set(["priority", "permission", "taskId"]);
const BALLOT_PAUSE_MS = 1500;
const NEWER_VERSION = "This vote changed elsewhere since you started editing. Choose which version stays, then save.";
const EDIT_PAUSED = "This vote cannot be edited right now. Your changes are kept in this view.";
const TIE_OWNER_HELP = "These options have the most votes. You break the tie: the option you choose becomes the result.";
const BALLOT_STALE = "Your saved ballot changed during this action. Review the refreshed ballot, then save again.";

class DecisionRenderChild extends MarkdownRenderChild {
  constructor(containerEl, plugin, id, sourcePath = "", { close = null, embedded = false } = {}) {
    super(containerEl);
    Object.assign(this, {
      plugin, id, sourcePath, closeDialog: close, embedded: !!embedded,
      drafts: new Map(), busy: false, alive: false,
      choosing: false, mine: null, editing: null,
    });
  }

  get app() { return this.plugin.app; }
  get editingContext() { return !!this.mine?.context; }
  api() { return provider(this.app); }
  g(fn, st = this.ownerStatus) { return this.plugin.guard(fn, st); }
  say(key, vals, st = this.ownerStatus, kind) { report(st, t(key, vals), kind); }

  act(control, action, st = this.ownerStatus) {
    return this.g(() => U.busy(control, () => this.afterWrites(action), { onSlow: () => this.say("Still saving…", null, st, "info") }), st);
  }

  mutate(api, d, patch) {
    const gate = ownerGate(this.plugin, api, this.id, this.actor, { reviewed: Object.keys(patch).every(f => REVIEW_FIELDS.has(f)), notOwner: P.OWNER_ONLY });
    return queued(this.plugin, async () => writeOwner(api, d, await withMovedLinks(api, d.values, patch), gate));
  }

  async withBusy(fn, fin) {
    this.busy = true;
    this.refresh();
    try { return await fn(); }
    finally { this.busy = false; if (fin) fin(); else if (this.alive) this.refresh(); }
  }

  clearBallot(dropQueue = false) {
    clearTimeout(this.ballotTimer);
    this.ballotTimer = null;
    if (dropQueue) this.ballotQueued = false;
  }

  onload() {
    this.alive = true;
    this.plugin.renderers.add(this);
    this.register(() => {
      const unloadingPlugin = !this.plugin.active;
      if (!unloadingPlugin && (this.ballotTimer || this.ballotQueued)) { this.closing = true; this.flushBallot(); }
      else if (!unloadingPlugin && this.unsavedVote() && !this.wordingChanged) { this.closing = true; void this.saveDraft(); }
      else this.clearBallot(true);
      this.alive = false;
      this.plugin.renderers.delete(this);
      clearTimeout(this.deadlineTimer);
      clearTimeout(this.flashTimer);
      U.clearReports(this.root);
      this.endColdDeadline();
      this.releaseKeys();
      this.closeDiscussion();
      clearMarkdown(this, this.root);
      this.root?.remove();
      if (unloadingPlugin && this.embedded) this.closeDialog?.();
    });
    this.buildShell();
    const soon = this.refreshSoon = frameBatched(() => this.refresh(), () => this.root?.ownerDocument?.defaultView);
    this.register(() => soon.cancel());
    for (const ev of SHELL_EVENTS) this.registerEvent(this.app.workspace.on(ev, soon));
    this.registerEvent(this.app.workspace.on("orbit-workspace:changed", d => {
      const r = d?.records;
      if (!r || typeof r !== "object" || d.archived || d.restored || r.changed?.length || r.removed?.length || r.headsOnly?.length) soon();
    }));
    const cache = this.app.metadataCache;
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", f => { if (this.review && f?.path === this.review.path) soon(); }));
    this.refresh();
    void Promise.resolve(this.plugin.locate?.(this.id)).then(found => {
      this.documentPath = found || null;
      if (this.alive && this.documentButton) this.documentButton.hidden = !found;
    }).catch(() => {});
  }

  buildShell() {
    this.shellLanguage = language();
    this.titleId ||= U.uniqueId("orbit-decision-title");
    const root = this.root = el(this.containerEl, "section", `orbit-decisions-view${this.embedded ? " is-embedded" : ""}`, undefined, {
      "aria-labelledby": this.titleId, on: { focusin: e => this.syncKeys(e.target), focusout: e => this.syncKeys(e.relatedTarget) },
    });
    const hero = el(root, "header", "orbit-ui-modal-hero od-hero");
    this.titleEl = el(hero, "div", "od-title", t("Loading decision"), { id: this.titleId, role: "heading", "aria-level": "2" });
    this.titleInput = U.titleField(hero, { hidden: true, on: { input: () => this.renderEditEffects() } });
    const chips = this.chipsEl = el(hero, "div", "orbit-decisions-chips od-flex");
    this.statusEl = chip(chips, "", "gray");
    for (const [k, label, tone, cls] of [
      ["archivedChip", t("Archived"), "gray", ""],
      ["reviewChip", t("Page review"), "cyan", "orbit-decisions-review-chip"],
      ["noteChip", "", "orange", ""],
      ["deadlineEl", "", "gray", ""],
      ["priorityEl", "", "gray", "orbit-decisions-priority"],
    ]) { this[k] = chip(chips, label, tone, cls); this[k].hidden = true; }
    const line = el(hero, "div", "orbit-decisions-hero-line od-flex");
    this.metaEl = el(line, "div", "orbit-ui-meta od-meta");
    this.historyButton = kb(line, "Change history", () => this.g(async () => {
      this.plugin.track?.(await openDecisionHistory(this.app, this.id, { fromDialog: true }));
    }), "qs", "git-graph", "history", { cls: "od-edhide" });
    const ban = (k, opts) => { const b = U.banner(root, { cls: "od-ban", ...opts }); this[`${k}El`] = b.el; return b; };
    this.archivedBanner = ban("archived", { cls: "od-ban od-arch", hidden: true, live: true });
    this.banner = ban("banner", { tone: "warning", live: true });
    this.superseded = ban("superseded", { tone: "info", icon: "replace", hidden: true });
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
    for (const k of ["ownerEl", "tieBreakEl", "reopenEl"]) this[k] = sec("od-own od-box od-col");
    this.ownerStatus = feedbackLine(this.content);
    this.adminHint = el(this.sideEl, "p", "od-sub od-faint od-mt", "", { hidden: true });
    this.linksEl = sec("od-sep");
    this.linksBody = el(this.linksEl, "div");
    this.linksStatus = feedbackLine(this.linksEl);
    const thread = sec("orbit-decisions-thread", false);
    this.headerActions = el(U.sectionHeader(thread, "Discussion"), "div", "od-flex od-auto");
    this.discussionEl = el(thread, "div", "orbit-decisions-discussion");
    this.advanced = U.advancedSection(this.content);
    const tools = el(this.advanced, "div", "od-flex");
    this.referenceButton = kb(tools, "Copy reference", () => this.g(async () => {
      await this.plugin.copy(decisionBlock(this.id));
      this.say("Copied decision reference.", null, this.toolStatus);
    }, this.toolStatus), "s", "copy", "copy-reference", { title: "Copy the Markdown decision reference" });
    this.refreshButton = kb(tools, "Refresh", () => this.g(() => U.busy(this.refreshButton, async () => {
      const api = this.api();
      P.must(api, "Enable Orbit Identity with API v1, then refresh again.");
      try { await api.refresh(); } finally { this.refresh(); }
    }), this.toolStatus), "s", "refresh-cw", "refresh");
    this.taskButton = kb(tools, "Open linked task", () => this.g(() => this.openTask(this.api()?.get("decision", this.id)?.values.taskId), this.toolStatus), "s", "list-checks", "open-task");
    this.toolStatus = feedbackLine(this.advanced);
    this.definitionConflicts = el(this.advanced, "div");
    this.ballotDetails = el(this.advanced, "div");
    this.factsEl = el(this.sideEl, "dl", "orbit-ui-props");
    this.editHint = el(this.sideEl, "p", "od-sub od-mt", "", { hidden: true });
    this.buildFooter(root);
    this.mountDiscussion(true);
  }

  buildContext() {
    this.contextEl = el(this.content, "section", "orbit-decisions-context");
    this.contextButton = kb(U.sectionHeader(this.contextEl, "Context"), "Edit context", () => this.editContext(true), "qs", "pencil", "edit-context");
    this.contextBody = el(this.contextEl, "div", "orbit-ui-markdown");
    this.contextEditor = el(this.contextEl, "div", "od-col", undefined, { hidden: true });
    if (this.contextOwner) this.removeChild(this.contextOwner);
    this.contextOwner = this.addChild(new Component());
    this.rationaleInput = U.mountMarkdownEditor(this.app, this.contextOwner, this.contextEditor, {
      field: "context", placeholder: "Why this decision, and what each option means", minHeight: "6em", sourcePath: () => this.sourcePath,
      onChange: text => { if (this.mine?.context) this.mine.context.typed.rationale = text; },
      onSubmit: () => { if (!this.contextSave.disabled) this.contextSave.click(); },
      onEscape: () => this.editContext(false),
    });
    this.contextNewer = el(this.contextEditor, "div", "od-box od-col", undefined, { role: "status", hidden: true });
    const actions = el(this.contextEditor, "div", "od-flex");
    this.contextPaused = el(actions, "span", "od-sub", t(EDIT_PAUSED), { hidden: true });
    spacer(actions);
    kb(actions, "Cancel", () => this.editContext(false), "qs", "", "cancel-context");
    this.contextSave = kb(actions, "Save", () => this.act(this.contextSave, () => this.saveContext(), this.contextStatus), "ps", "", "save-context");
    this.contextStatus = feedbackLine(this.contextEl);
  }

  editContext(open) {
    if (!this.mine || (open && (!this.canEditContext || !this.lastDecision))) return;
    if (open) this.mine.begin("context", this.lastDecision.values); else this.mine.context = null;
    this.refresh();
    if (open) { this.rationaleInput.focus?.(); this.contextEl?.scrollIntoView?.({ block: "nearest" }); }
    else this.contextButton?.focus?.();
  }

  syncKeys(focused = this.root.ownerDocument?.activeElement) {
    const writing = this.editing || (this.lastDecision && this.editingContext);
    if (writing && (!this.embedded || (focused && this.root.contains(focused)))) this.holdKeys(); else this.releaseKeys();
  }

  holdKeys() {
    if (this.keyScope || typeof Scope !== "function" || !this.app?.keymap) return;
    this.keyScope = new Scope(this.app.scope);
    this.keyScope.register([], "Escape", () => { if (this.editing) this.cancelEdit(); else this.editContext(false); return false; });
    this.keyScope.register(["Mod"], "Enter", () => { (this.editing ? this.editSaveButton : this.contextSave)?.click(); return false; });
    this.app.keymap.pushScope(this.keyScope);
  }

  releaseKeys() {
    if (!this.keyScope) return;
    this.app?.keymap?.popScope?.(this.keyScope);
    this.keyScope = null;
  }

  buildFooter(root) {
    this.footerEl = el(root, "footer", "orbit-ui-modal-footer orbit-decisions-footer");
    const start = el(this.footerEl, "div", "od-fgrp od-flex od-edhide");
    spacer(this.footerEl);
    const end = el(this.footerEl, "div", "od-fgrp od-flex od-edhide");
    this.deleteSlot = el(start, "span", "orbit-decisions-delete");
    this.renderDeleteButton(t("Click again to delete"));
    this.editButton = kb(start, "Edit", () => this.startEdit(), "q", "pencil", "edit", { hidden: true });
    this.archiveButton = kb(start, "Archive", () => this.act(this.archiveButton, () => this.setArchived(!this.lastDecision?.archived)), "q", "archive", "archive", { hidden: true });
    this.documentButton = kb(start, "Open source", () => this.g(() => U.busy(this.documentButton, async () => {
      P.must(await this.plugin.openDocument(this.id), "This decision is not in any note yet.");
      this.closeDialog?.();
    })), "q", "file-text", "open-source", { hidden: !this.documentPath });
    this.endReason = el(end, "span", "od-sub", "", { role: "status", hidden: true });
    this.applyButton = kb(end, "Apply to task", () => new (require("../modals").ApplyOutcomeModal)(this.plugin, this.id).open(), "", "list-checks", "apply");
    this.closeButton = kb(end, "Start voting", () => {
      const phase = this.vote?.phase, otherWaits = phase === "ended" && this.vote.waiting === "owner" && !!this.vote.result?.other;
      if (phase === "voting" || otherWaits) void this.act(this.closeButton, () => this.endVoting());
      else this.startReopen();
    }, "p", "", "owner-step");
    this.editActions = el(this.footerEl, "div", "od-fgrp od-flex", undefined, { hidden: true });
    kb(this.editActions, "Cancel", () => this.cancelEdit(), "q", "", "cancel-edit");
    this.editSaveButton = kb(this.editActions, "Save changes", () => this.act(this.editSaveButton, () => this.saveEdit(), this.editing?.status || this.ownerStatus), "p", "", "save-edit");
  }

  async openTask(taskId) { await P.openLinkedTask(this.app, this.api(), taskId); if (!this.embedded) this.closeDialog?.(); }

  afterWrites(action) {
    const { mine } = this;
    const run = (this.writes || Promise.resolve()).then(() => { P.must(mine === this.mine, P.IDENTITY_CHANGED); return action(); });
    this.writes = run.then(() => undefined, () => undefined).then(() => this.flushQueuedBallot());
    return run;
  }

  async runMutation({
    guard = true, allowClosing = false, checkOwner = true, checkConflicts = true, checkRevision = true,
    checkFormat2 = false, closedError = P.CLOSED_OWNER, ownerError = P.OWNER_ONLY, onFinally = null,
  }, fn) {
    if (!guard || this.busy) return;
    const actor = this.actor, expected = this.decisionRevision;
    return this.withBusy(async () => {
      const api = P.requireIdentity(this.app, actor);
      P.must((this.alive || allowClosing) && this.plugin.active, closedError);
      const d = api.get("decision", this.id);
      P.must(!checkOwner || (d && P.manages(api, d, actor) && (!checkConflicts || !hasConflicts(d))), ownerError);
      P.must(!checkRevision || V.revision(d) === expected, P.STALE_DECISION);
      P.must(!checkFormat2 || V.teamOf(api).decisionFormat >= 2, V.EDITING_OFF);
      return await fn(api, d, actor);
    }, onFinally);
  }

  manage(fn) { return this.runMutation({ guard: this.canManage }, fn); }
  editMutation(fn, extra = {}) { return this.runMutation({ checkFormat2: true, ...extra }, fn); }

  renderDeleteButton(label) {
    if (this.deleteButton && (this.deleteLabel === label || this.deleteButton.classList.contains("is-armed"))) return;
    this.deleteLabel = label;
    this.deleteSlot.replaceChildren();
    this.deleteButton = deleteButton(this.deleteSlot, label, () => this.act(this.deleteButton, () => this.deleteDecision()));
  }

  runPrimary() {
    const active = this.root?.ownerDocument?.activeElement;
    if (active?.closest?.(".orbit-discussion")) return;
    const click = b => { if (!b.disabled) b.click(); };
    if (this.editing) return click(this.editSaveButton);
    if (this.otherInput?.contains?.(active)) return click(this.saveButton);
    if (this.editingContext) return click(this.contextSave);
    if (!this.choosing) [this.applyButton, this.closeButton].find(n => n && !n.hidden && !n.disabled && n.classList.contains("mod-primary"))?.click();
  }

  focusComment(commentId) {
    const h = this.discussionCleanup;
    if (typeof h?.focus === "function" && h.focus.length >= 1) { h.focus(commentId); return; }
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
    U.mountDiscussion(this, { force, missingText: P.COMMENTS_MISSING, extra: { initiallyOpen: true, collapsed: true, peek: 1, foldStyle: "summary" } });
  }
  closeDiscussion() { this.discussionCleanup?.(); this.discussionCleanup = null; }

  refresh() {
    if (!this.alive) return;
    try {
      for (const c of this.lockedControls || []) c.disabled = false;
      this.lockedControls = null;
      if (this.shellLanguage !== language() && !this.busy) {
        const advOpen = this.advanced.open;
        this.readEdit();
        if (this.mine && !this.mine.definition?.dirty) this.mine.definition = null;
        this.editing = null;
        this.closeDiscussion();
        U.clearReports(this.root);
        clearMarkdown(this, this.root);
        this.root.remove();
        Object.assign(this, { _m: {}, definitionKey: null, definitionConflictRevision: null, factCells: null, deleteButton: null, deleteLabel: null });
        this.buildShell();
        this.advanced.open = advOpen;
      }
      this.refreshState();
    } catch (error) {
      this.canEdit = this.canVote = this.canManage = this.canEditContext = this.canEditDefinition = false;
      this.banner.set({ tone: "error", text: t("Read-only: {message} Use More > Refresh after repairing the journal.", { message: P.errorMessage(error) }) });
      this.bannerEl.hidden = false;
      setChip(this.statusEl, t("Unavailable"), "gray");
      this.root.dataset.state = this.statusEl.dataset.state = "unavailable";
      const keep = [this.refreshButton, this.referenceButton, this.taskButton, this.documentButton, this.historyButton, this.discussionCleanup?.toggle];
      for (const ed of [this.rationaleInput, this.otherInput]) if (ed) ed.disabled = true;
      this.lockedControls = [];
      for (const c of this.root.querySelectorAll("button, input, textarea, select")) {
        if (!keep.includes(c) && !c.disabled && !this.discussionEl?.contains(c)) { c.disabled = true; this.lockedControls.push(c); }
      }
    }
  }

  coldDeadline() {
    if (this.coldExpired) return t("Loading took too long.");
    if (this.coldTimer) return "";
    const win = this.coldTimerWindow = this.root?.ownerDocument?.defaultView || globalThis;
    this.coldTimer = win.setTimeout(() => { this.coldTimer = null; this.coldExpired = true; this.refresh(); }, require("../../../orbit-core/ui/load-state").LOAD_DEADLINE_MS);
    return "";
  }

  endColdDeadline() {
    if (this.coldTimer) this.coldTimerWindow.clearTimeout(this.coldTimer);
    this.coldTimer = null;
    this.coldExpired = false;
  }

  refreshState() {
    const api = this.api(), live = V.effective(this.app, api?.get("decision", this.id)), d = live || this.lastDecision, stale = !api || !live;
    const diagnostics = api?.errors() || [], missing = !live ? V.missingDecision(this.plugin, api, this.id) : null;
    const cold = missing?.state === "cold";
    const warmErr = cold ? this.plugin.warmErrors?.get?.(this.id) || this.coldDeadline() : "";
    if (cold) this.plugin.warmDecision?.(this.id); else this.endColdDeadline();
    this.actor = api ? api.getActor() || null : this.actor || null;
    if (this.actor && this.mine?.actor !== this.actor) this.mine = this.draftOf(this.actor);
    Object.assign(this, { canEdit: false, canVote: false, canManage: false, canEditContext: false, canDelete: false, manages: false, asAdmin: false, writable: false });
    const taskId = d?.values.taskId || "", canTask = P.canOpenTask(this.app, api, taskId);
    Object.assign(this.taskButton, {
      hidden: !taskId, disabled: !canTask,
      title: t(P.boardProvider(this.app) ? "Open in Orbit Board" : canTask ? "Open task source note" : "Requires Orbit Board with API v1"),
    });
    this.content.hidden = this.sideEl.hidden = !d;
    const loading = (cold && !warmErr) || missing?.state === "loading";
    const title = missing?.state === "deleted" ? missing.message : loading ? "Loading decision" : "Decision unavailable";
    renderMarkdown(this, this.titleEl, d?.values.title || t(title), this.app, this.sourcePath);
    this.mountDiscussion();
    const liveArchived = !!live?.archived;
    if (this.threadArchived !== undefined && this.threadArchived !== liveArchived) this.discussionCleanup?.refresh?.();
    this.threadArchived = liveArchived;
    const team = V.teamOf(api), now = Date.now(), vote = !stale ? this.shownVote(api, d, now) : null;
    Object.assign(this, { format2: team.decisionFormat >= 2, teamKnown: team.known, vote });
    this.setBanner(api, live, d, diagnostics, missing, warmErr, vote);
    if (!d) {
      this.root.dataset.priority = "none";
      this.root.dataset.state = this.statusEl.dataset.state = "unavailable";
      this.priorityEl.hidden = this.deadlineEl.hidden = this.noteChip.hidden = this.footerEl.hidden = true;
      if (this.adminHint) this.adminHint.hidden = true;
      setChip(this.statusEl, t("Unavailable"), "gray");
      this.renderDocumentState(null);
      return;
    }
    this.footerEl.hidden = false;
    this.lastDecision = d;
    this.decisionRevision = V.revision(d);
    const v = d.values, conflict = hasConflicts(d), unavailable = stale || conflict;
    const tally = !unavailable && vote?.tally ? vote.tally : { counts: {}, voters: 0, quorumMet: false, ballots: [], excluded: 0, closed: true, void: [] };
    const shown = V.shownValues(v, vote), st = V.stateLabel(vote, { stale });
    setChip(this.statusEl, t(st.label), st.tone);
    this.statusEl.dataset.state = this.root.dataset.state = st.state;
    const note = V.stateNote(vote, api, d);
    setChip(this.noteChip, note?.text || "", note?.tone || "orange", !note);
    const prio = V.priorityOf(v);
    this.root.dataset.priority = prio;
    setChip(this.priorityEl, prio === "none" ? "" : t(V.PRIORITY_LABELS[prio]), V.PRIORITY_TONES[prio] || "gray", prio === "none" || shown.status === "closed");
    const dl = vote?.deadline || v.closesAt || "";
    setChip(this.deadlineEl, dl ? t(vote?.phase === "ended" ? "Ended {date}" : "Closes {date}", { date: dateLabel(dl) }) : "", "gray", !dl || conflict || vote?.phase === "closed" || (!!note && vote?.phase === "voting"));
    const allowed = !v.eligible?.length || v.eligible.includes(this.actor), present = !stale && !diagnostics.length && !!this.actor, writable = present && !conflict, archived = !!d.archived;
    Object.assign(this, {
      archived, writable, archivedDerived: archived && d.archived?.derived === "document-deleted",
      canVote: writable && allowed && vote?.phase === "voting" && !vote.counting && !archived,
      manages: !!this.actor && (v.owner === this.actor || P.isAdminApi(api, this.actor)),
    });
    this.canEdit = this.canVote;
    this.asAdmin = this.manages && v.owner !== this.actor;
    this.canManage = writable && this.manages && !archived;
    this.canArchive = present && this.manages && typeof api?.archive === "function" && !this.archivedDerived;
    this.canDelete = present && this.manages && !archived;
    this.root.dataset.archived = String(archived);
    if (writable) this.meetDraft(this.mine, d.values);
    this.archivedChip.hidden = this.archivedEl.hidden = !archived;
    if (archived) this.archivedBanner.set({ tone: "info", text: V.archivedText(api, d.archived) });
    this.review = !stale ? reviewsByDecision(this.app).get(this.id) || null : null;
    this.isReview = !!this.review || isReviewDecision(v);
    this.reviewWritable = writable && !archived;
    this.historyButton.hidden = !!this.review;
    this.renderDocumentState(d);
    this.renderReview(this.review);
    this.renderMeta(v, api, d);
    this.renderFacts(v, api, unavailable, vote);
    if (this.definitionConflictRevision !== this.decisionRevision) { V.showConflicts(this.definitionConflicts, d, api); this.definitionConflictRevision = this.decisionRevision; }
    this.renderOutcome(shown, d, tally, unavailable, vote);
    this.renderTally(shown, tally, unavailable, api);
    const own = this.actor && api ? api.get("ballot", `${this.id}--${this.actor}`) : null;
    this.ownBallot = own;
    this.ownRevision = V.revision(own);
    const mine = list => (list || []).find(e => e.actor === this.actor) || null;
    this.updateDraft(own, v, mine(tally.void) ? [] : mine(tally.ballots)?.choices);
    if (Array.isArray(v.options) && v.options.length >= 2) this.ensureBallot(v);
    if (this.ballotHeading) this.updateBallot(shown, tally, own, { stale, conflict, allowed, diagnostics });
    this.renderOther(tally);
    this.updateOwner(v, api, unavailable, vote);
    this.renderVotes(shown, d, tally, api);
    this.renderTieBreak(v, vote, api, writable);
    this.renderRepair(d, api, present && !archived);
    this.renderReopen(vote);
    const incoming = stale ? [] : V.linksTo(journalListing(api, "decision"), this.id);
    this.renderSuperseded(incoming);
    this.renderLinks(v, api, incoming, writable && !conflict);
    this.renderEditMode();
    this.renderAdminHint(v, api, writable);
    clearTimeout(this.deadlineTimer);
    const delay = V.voteWakeDelay(vote, now);
    if (delay !== null) this.deadlineTimer = setTimeout(() => this.refresh(), delay);
  }

  setBanner(api, live, d, diagnostics, missing, warmErr, vote) {
    let text = "", tone = "warning";
    if (!api) text = t("Read-only: enable Orbit Identity with API v1 and refresh its Git identity, then use Refresh here. Any displayed results are a previous snapshot.");
    else if (!live) {
      if (!warmErr && (missing.state === "cold" || missing.state === "loading")) tone = "info";
      text = warmErr ? t("This decision's older history could not be loaded: {message}", { message: warmErr })
        : missing.state !== "missing" ? t(missing.message)
        : t("Decision not found. Sync the shared {path} files with your usual Git workflow, then use Refresh. No replacement is created automatically.", {
          path: `${place("events")}/`,
        });
    } else if (diagnostics.length) {
      text = t("Read-only: the identity journal reports {count} diagnostic(s). Repair the original event files and refresh Orbit Identity. Do not delete history to silence errors.", {
        count: diagnostics.length,
      });
    } else if (V.repairable(d)) {
      text = P.manages(api, d, this.actor)
        ? t("This vote was changed on two devices at the same time. Choose what stays below; until then nobody can vote on it or change it.")
        : t("This vote was changed on two devices at the same time. {name} or a maintainer resolves it; until then nobody can vote on it or change it.", { name: personName(api, d.values.owner) });
    } else if (hasConflicts(d) && !d.archived?.derived) text = t(d.archived ? "This decision was changed on two devices at the same time. Unarchive it to choose what stays." : "This review was decided on two devices at the same time. The next step on its page settles it.");
    else if (vote?.phase === "ended" && vote.waiting === "owner") {
      tone = "info";
      text = vote.result?.other ? t("Other leads, and its answers differ, so the votes give no result. {name} chooses the result.", { name: personName(api, d.values.owner) })
        : this.format2 ? t("Voting ended without enough votes after three extensions, so it has no result. Its owner can reopen it with a new deadline.")
        : t("Voting ended without enough votes, so it has no result. Once the team uses decision format 2, such a vote runs 3 more days.");
    } else if (vote?.counting && !vote.result?.incomplete) {
      tone = "info";
      text = t("The deadline has passed. The votes are being counted; the result follows at {time}.", { time: V.localTime(new Date(Date.parse(vote.deadline) + V.GRACE_MS).toISOString()) });
    }
    this.bannerEl.hidden = !text;
    if (text) this.banner.set({ tone, text });
  }

  renderDocumentState(d) {
    const info = d ? V.decisionDocuments(this.plugin).of(d, this.review) : null, key = `${documentStateKey(info)}|${language()}`;
    if (this.documentStateKey === key) return;
    this.documentStateKey = key;
    this.documentChip?.remove();
    this.documentChip = documentStateChip(this.chipsEl, info, { size: "m" });
    if (this.documentChip) this.chipsEl.insertBefore(this.documentChip, this.reviewChip);
  }

  renderReview(review) {
    this.reviewChip.hidden = !review;
    memo(this, "review", this.reviewBody, !!review, [review, this.reviewWritable], box => {
      heading(box, "Reviewed page");
      const row = el(box, "div", "od-flex");
      const page = kb(row, "", () => this.g(async () => { await this.plugin.openPage(review.path); this.closeDialog?.(); }, this.reviewStatus), "l", "file-text");
      setLabel(page, review.title);
      page.title = review.path;
      stateChip(row, review.state);
      roundChip(row, review.round);
      spacer(row);
      reviewSteps(row, review, {
        app: this.app, steps: this.reviewWritable ? review.next.filter(to => !Object.values(VERDICT_STEPS).includes(to)) : [],
        report: (text, tone) => report(this.reviewStatus, text, tone === "error" ? "error" : "success"), onDone: () => this.refresh(),
      });
      kb(row, "Review trajectory", () => this.g(() => openTrajectory(this.app, review.path), this.reviewStatus), "qs", "git-graph");
    });
    this.reviewEl.hidden = !review;
  }

  renderMeta(v, api, d) {
    const created = d.history?.[0]?.at;
    memo(this, "meta", this.metaEl, true, [v.owner, created], box => {
      if (v.owner) { api?.renderPerson?.(box, v.owner); el(box, "span", "orbit-ui-meta-plain", t("Proposed by {name}", { name: personName(api, v.owner) })); }
      if (created) el(box, "span", "", dateLabel(created, false));
    });
  }

  renderFacts(v, api, unavailable, vote = null) {
    if (!this.factCells) {
      this.factCells = {};
      for (const [k, label] of FACT_ROWS) {
        const term = el(this.factsEl, "dt", "", t(label)), cell = el(this.factsEl, "dd");
        this.factCells[k] = { cell, term, text: el(cell, "span", "od-fact", "") };
      }
      const pick = (k, label, items) => {
        const sel = el(this.factCells[k].cell, "select", "dropdown od-psel", undefined, {
          "aria-label": t(label), data: { field: k }, on: { change: () => { const val = sel.value; void this.act(null, () => this.saveOwnerField(k, val)); } },
        });
        for (const [val, text] of items) U.option(sel, val, t(text));
        return sel;
      };
      this.priorityInput = pick("priority", "Priority", V.PRIORITY_ORDER.map(p => [p, V.PRIORITY_LABELS[p]]));
      this.taskInput = el(this.factCells.taskId.cell, "div", "orbit-decisions-task-picker od-flex", undefined, { data: { field: "taskId" } });
      this.permissionInput = pick("permission", "Permission", Object.entries(V.PERMISSION_LABELS));
      this.peopleKey = null;
    }
    const cells = this.factCells, owner = !!this.manages && !this.archived;
    const peopleKey = JSON.stringify([v.owner || "", v.eligible || [], U.membersKey(api), language()]);
    if (this.peopleKey !== peopleKey) {
      this.peopleKey = peopleKey;
      cells.owner.text.replaceChildren();
      if (v.owner) U.person(cells.owner.text, api, v.owner); else cells.owner.text.textContent = t("Unknown");
      cells.eligible.text.replaceChildren();
      if (v.eligible?.length) for (const l of v.eligible) api?.renderPerson?.(cells.eligible.text, l);
      else cells.eligible.text.textContent = t("All identified members");
    }
    const dl = vote?.deadline || v.closesAt;
    for (const [k, text] of [
      ["mode", t(v.mode === "multiple" ? "Multiple choices" : "Single choice") + (v.allowOther ? t(" · Other allowed") : "")],
      ["quorum", v.quorum ? t("{count} voters", { count: v.quorum }) : t("No minimum")],
      ["deadline", dl ? dateLabel(dl) : t("No deadline")],
      ["priority", t(V.PRIORITY_LABELS[V.priorityOf(v)])],
      ["taskId", !this.format2 && v.taskId ? (api?.get?.("task", v.taskId)?.values?.title || t("Linked task unavailable")) : t("None")],
      ["permission", t(V.PERMISSION_LABELS[v.permission || "team"] || "Unavailable")],
    ]) cells[k].text.textContent = text;
    const locked = !this.canManage || unavailable;
    for (const [k, c] of [["priority", this.priorityInput], ["taskId", this.taskInput], ["permission", this.permissionInput]]) {
      cells[k].text.hidden = owner;
      c.hidden = !owner;
      c.disabled = locked;
    }
    cells.taskId.term.hidden = cells.taskId.cell.hidden = !!this.format2;
    if (!owner) return;
    const canOpen = P.canOpenTask(this.app, api, v.taskId || "");
    const key = JSON.stringify([v.taskId || "", locked, canOpen, api?.get?.("task", v.taskId)?.heads || null, language()]);
    if (this.taskInput.dataset.key !== key) {
      this.taskInput.dataset.key = key;
      U.taskChooser(this.app, this.taskInput, {
        taskId: v.taskId || "", locked,
        open: canOpen ? id => this.g(() => this.openTask(id)) : null,
        choose: id => this.act(null, () => this.saveOwnerField("taskId", id)),
      });
    }
    const active = this.root.ownerDocument?.activeElement;
    if (active !== this.priorityInput) this.priorityInput.value = V.priorityOf(v);
    if (active !== this.permissionInput) this.permissionInput.value = v.permission || "team";
  }

  renderOutcome(v, d, tally, unavailable = false, vote = null) {
    const explained = V.outcomeRationale(d), multiple = v.status === "closed" && !v.outcome && v.mode === "multiple" && !unavailable && !!tally && !vote?.result?.incomplete;
    const counts = multiple ? V.resultCounts(v, tally).map(x => [x.label, x.count]) : [];
    const selected = V.outcomeLabel(v, v.outcome), breaker = vote?.decidedBy === "tiebreak" ? d.tiebreak?.actor || "" : "";
    memo(this, "outcome", this.outcomeEl, !!(selected || multiple), [selected, explained ? v.rationale : "", counts, breaker], box => {
      U.renderOutcomeCard(this, box, d, { app: this.app, sourcePath: this.sourcePath, selected, explained, counts, breaker, api: this.api() });
    }, true);
    const context = explained ? "" : v.rationale || "";
    memo(this, "context", this.contextBody, !!context, context, box => renderMarkdown(this, box, context, this.app, this.sourcePath), true);
    const editable = this.canEditContext = this.canManage && !explained && !this.isReview;
    this.contextBody.hidden = !context || this.editingContext;
    this.contextEditor.hidden = !this.editingContext;
    if (this.editingContext) this.rationaleInput.materialize();
    this.contextButton.hidden = !editable || this.editingContext;
    this.contextButton.disabled = !editable;
    setLabel(this.contextButton, t(context ? "Edit context" : "Add context"));
    this.contextEl.hidden = !context && !this.editingContext && this.contextButton.hidden;
  }

  shownVote(api, d, now) {
    const p = this.pendingBallot;
    return (p && p.decisionId === d?.id && p.wording === V.ballotWording(d.values) && voteState(api, d, now, { ballot: p.record })) || voteState(api, d, now);
  }

  renderTally(v, tally, unavailable, api) {
    const counts = b => tally.ballots.some(e => e.actor === b.values.owner);
    const unread = unavailable ? null : V.heldNote(this.vote), withdrawn = unavailable ? 0 : decisionRecords(api, "ballot", this.id).filter(b => b.values.withdrawn && !hasConflicts(b) && !counts(b)).length;
    const deps = unavailable ? "unavailable" : [
      v.status, v.eligible?.length || 0, v.quorum || 0, tally.voters, tally.quorumMet, tally.excluded,
      withdrawn, tally.void?.length || 0, v.status === "open" && !!V.voteResult(v, tally).tied?.length, unread,
    ];
    memo(this, "tally", this.tallyEl, v.status !== "draft", deps, box => {
      if (unavailable) { el(box, "span", "orbit-decisions-tally-text od-sub", t("Tally unavailable")); return; }
      const total = v.eligible?.length || 0, line = el(box, "div", "od-flex od-sub");
      el(line, "span", "orbit-decisions-tally-text", V.voteCountText(v, tally));
      if (v.quorum) {
        el(line, "span", "orbit-decisions-tally-text", t("Quorum: {count}", { count: v.quorum }));
        chip(line, t(tally.quorumMet ? "Met" : "Not met"), tally.quorumMet ? "green" : "gray");
      }
      const excluded = Math.max(0, tally.excluded - withdrawn - (tally.void?.length || 0));
      if (excluded) el(line, "span", "orbit-decisions-tally-text is-warning", t("{count} not counted; review More", { count: excluded }));
      if (v.status === "open" && V.voteResult(v, tally).tied?.length) chip(line, t("Tied"), "orange");
      if (unread) el(line, "span", "orbit-decisions-tally-text is-warning", unread.text);
      const bar = el(box, "div", "od-prog", undefined, { "aria-hidden": "true" });
      el(bar, "span", "od-fill").style.transform = `scaleX(${Math.min(1, tally.voters / Math.max(v.quorum || 0, total, 1)).toFixed(4)})`;
    });
  }

  updateDraft(own, v = null, counted = undefined) {
    let draft = this.mine?.ballot;
    if (!this.actor) { this.draft = draft?.dirty ? draft : null; return; }
    if (draft?.dirty && draft.revision !== this.ownRevision && this.canVote && !this.pendingBallot) {
      this.clearBallot(true);
      const landed = answered(draft, own);
      if (landed || !draft.choices.has("other") || !draft.otherText.trim()) draft.dirty = false;
      if (!landed && draft.seenRevision !== this.ownRevision) this.say(BALLOT_STALE, null, this.ballotStatus, "error");
    }
    if (!draft || (!draft.dirty && draft.revision !== this.ownRevision)) {
      draft = {
        choices: new Set(own?.values.withdrawn ? [] : own?.values.choices || []), otherText: own?.values.otherText || "",
        actor: this.actor, dirty: false, resolve: false, revision: this.ownRevision, seenRevision: this.ownRevision,
      };
      this.mine.ballot = draft;
    }
    if (draft.seenRevision !== this.ownRevision) { draft.resolve = false; draft.seenRevision = this.ownRevision; }
    if (v && (!draft.dirty || ["ended", "closed"].includes(this.vote?.phase))) {
      const allowed = new Set(V.optionIds(v));
      draft.choices = new Set((counted || (own?.values.withdrawn ? [] : own?.values.choices || [])).filter(id => allowed.has(id)));
    }
    this.draft = draft;
    this.wordingChanged = !!draft.dirty && !!draft.wording && draft.wording !== V.ballotWording(v);
    if (this.wordingChanged) this.clearBallot(true);
  }

  ensureBallot(v) {
    const key = JSON.stringify([v.options, v.allowOther, v.mode, language()]);
    if (this.definitionKey === key) return;
    this.definitionKey = key;
    clearMarkdown(this, this.ballotEl);
    this.ballotEl.replaceChildren();
    this.ballotDetails.replaceChildren();
    const head = U.sectionHeader(this.ballotEl, "Options");
    this.ballotHeading = head.firstChild;
    this.ballotHeading.id = U.uniqueId("orbit-decision-ballot");
    this.ballotHelp = el(head, "span", "od-sub od-auto", "");
    const single = v.mode !== "multiple", grid = el(this.ballotEl, "div", "od-opts od-col", undefined, {
      role: single ? "radiogroup" : "group", "aria-labelledby": this.ballotHeading.id,
      on: { keydown: e => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        const list = [...this.optionElements.values()].map(x => x.control), idx = list.indexOf(e.target);
        if (idx >= 0) { e.preventDefault(); list[(idx + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length].focus(); }
      } },
    });
    this.optionElements = new Map();
    for (const item of [...v.options, ...(v.allowOther ? [{ id: "other", label: t("Other") }] : [])]) {
      const control = U.button(grid, "", () => this.choose(item.id, v), "orbit-decisions-option");
      control.dataset.option = item.id;
      control.setAttribute("role", single ? "radio" : "checkbox");
      el(control, "span", "od-mark");
      const label = el(control, "div", "", undefined, { id: U.uniqueId("orbit-decision-option"), inert: "" });
      control.setAttribute("aria-labelledby", label.id);
      renderMarkdown(this, label, item.label, this.app, this.sourcePath);
      const stats = el(control, "span", "od-ost");
      const voters = el(stats, "span", "od-vtr", ""), count = el(stats, "span", "od-cnt", "0"), share = el(stats, "span", "od-shr", "");
      const fill = el(el(control, "span", "od-bar"), "span", "od-fill");
      this.optionElements.set(item.id, { control, count, share, fill, voters, label });
    }
    this.otherField = el(this.ballotEl, "div", "od-col od-mt");
    if (this.otherOwner) this.removeChild(this.otherOwner);
    this.otherOwner = this.addChild(new Component());
    this.otherInput = U.fieldBlock(this.otherField, "Your answer", w => U.mountMarkdownEditor(this.app, this.otherOwner, w, {
      field: "other", placeholder: "Shared with your ballot.", minHeight: "3.5em", sourcePath: () => this.sourcePath,
      onChange: text => {
        if (!this.draft) return;
        this.clearBallot(true);
        Object.assign(this.draft, { otherText: text, dirty: true, version: (this.draft.version || 0) + 1 });
        this.updateDirtyLabel();
      },
      onSubmit: () => { if (!this.saveButton.disabled) this.saveButton.click(); },
      onEscape: () => this.closeDialog?.(),
    }), "Shared with your ballot.");
    this.ballotActions = el(this.otherField, "div", "od-flex");
    this.saveButton = kb(this.ballotActions, "Save answer", () => this.submitBallot(this.saveButton), "ps", "", "save-answer");
    this.dirtyLabel = el(this.ballotActions, "span", "od-sub", "", { role: "status" });
    const yours = el(this.ballotEl, "div", "od-flex od-note od-mt");
    this.ballotSaved = el(yours, "span", "");
    this.saveAgainButton = kb(yours, "Save again", () => this.saveAgain(), "ps", "", "save-again", { hidden: true });
    this.confirmButton = kb(yours, "Keep my choice", () => this.submitBallot(this.confirmButton, { recast: true }), "ps", "check", "keep-choice", { hidden: true });
    this.withdrawButton = kb(yours, "Withdraw", () => this.submitBallot(this.withdrawButton, { withdrawn: true }), "qs", "", "withdraw");
    this.ballotStatus = feedbackLine(this.ballotEl);
    this.ownConflictEl = el(this.ballotDetails, "div");
    this.ownConflictRevision = undefined;
    this.resolveField = el(this.ballotDetails, "div");
    this.resolveCheck = U.checkbox(this.resolveField, "I reviewed the conflicts. Explicitly replace every conflicting field with this complete ballot and keep the history.", false, {
      on: { change: () => {
        if (!this.draft) return;
        this.draft.resolve = this.resolveCheck.checked;
        if (this.draft.resolve) this.ballotAtPress();
        this.refresh();
        if (this.draft.resolve) void this.saveDraft();
      } },
    });
  }

  ballotAtPress() {
    if (this.draft) {
      if (!this.busy) this.draft.revision = this.ownRevision;
      this.draft.wording = V.ballotWording(this.lastDecision.values);
    }
    return this.draft;
  }

  saveAgain() {
    this.ballotAtPress();
    return this.saveDraft();
  }

  submitBallot(button, { withdrawn = false, recast = false } = {}) {
    const draft = this.ballotAtPress(), wording = draft?.wording;
    return this.act(button, () => this.saveBallot(withdrawn, { draft, recast, wording }), this.ballotStatus);
  }

  choose(id, v) {
    if (this.review) return this.act(null, () => this.reviewVerdict(id), this.ballotStatus);
    if (isReviewDecision(v)) return this.g(() => { throw new Error("Answer a review on its page: approve it or request changes."); }, this.ballotStatus);
    if (!this.canVote || !this.draft) return;
    const allowed = new Set(V.optionIds(v)), choices = new Set([...this.draft.choices].filter(c => allowed.has(c)));
    if (v.mode === "single") {
      const settled = !this.draft.dirty || this.draft.saving === (this.draft.version || 0);
      if (settled && choices.size === 1 && choices.has(id) && !(id === "other" && !this.draft.otherText.trim())) return;
      choices.clear();
      choices.add(id);
    } else if (!choices.delete(id)) choices.add(id);
    const needsReview = v.mode === "multiple" && this.wordingChanged;
    Object.assign(needsReview ? this.draft : this.ballotAtPress(), { choices, dirty: true, version: (this.draft.version || 0) + 1 });
    if (choices.has("other") && !this.draft.otherText.trim()) {
      this.clearBallot(true);
      this.refresh();
      this.otherInput?.focus();
      return;
    }
    if (v.mode === "multiple") {
      this.clearBallot();
      if (!needsReview) this.ballotTimer = setTimeout(() => { this.ballotTimer = null; void this.saveDraft(); }, BALLOT_PAUSE_MS);
      this.refresh();
      return;
    }
    return this.saveDraft();
  }

  saveDraft() {
    this.clearBallot();
    if (this.busy) { this.ballotQueued = true; return; }
    const draft = this.draft, own = this.ownBallot;
    if (!draft?.dirty || (draft.choices.has("other") && !draft.otherText.trim())) return;
    if (answered(draft, own) && !draft.resolve) { draft.dirty = false; this.refresh(); return; }
    if (hasConflicts(own) && !draft.resolve) { this.refresh(); this.say(P.CONFIRM_CONFLICTS, null, this.ballotStatus, "error"); return; }
    const wording = draft.wording, version = draft.saving = draft.version || 0, withdrawn = !draft.choices.size;
    const retry = this.returnsToSaved(draft) ? "Your vote was not saved: {message} Choose the option again to retry." : "Your vote was not saved: {message}";
    return this.act(null, () => this.saveBallot(withdrawn, { draft, wording }).catch(e => {
      if (e.code === "wording") throw e;
      throw P.coded(e.code, retry, { message: P.errorMessage(e) }, { cause: e });
    }), this.ballotStatus)
      .finally(() => { if (draft.saving === version) { draft.saving = null; if (this.alive) this.refresh(); } });
  }

  returnsToSaved(draft) { return this.lastDecision?.values.mode !== "multiple" && !draft.choices.has("other"); }
  unsavedVote() {
    const draft = this.draft;
    return !!draft?.dirty && draft.saving == null && !this.ballotTimer && !this.ballotQueued && this.canVote && !draft.choices.has("other") && (!hasConflicts(this.ownBallot) || draft.resolve);
  }

  flushQueuedBallot() { if (this.ballotQueued && !this.busy) { this.ballotQueued = false; void this.saveDraft(); } }
  flushBallot() { if (this.ballotTimer) { this.clearBallot(); void this.saveDraft(); } else this.flushQueuedBallot(); }

  async reviewVerdict(optionId) {
    const review = this.review, to = VERDICT_STEPS[optionId];
    if (!review || !to || !this.reviewWritable || !review.next.includes(to)) return;
    const reviews = this.api()?.reviews;
    P.must(reviews?.version === 1, "Update and enable Orbit Identity first.");
    await this.runMutation({ checkOwner: false, checkRevision: false }, async () => {
      await reviews.transition(review.path, to, { expected: review.state });
      this.say("Now {state}.", { state: t(to === "approved" ? "Approved" : "Changes requested") }, this.ballotStatus);
    });
  }

  updateDirtyLabel() {
    if (!this.dirtyLabel) return;
    this.dirtyLabel.textContent = this.draft?.dirty
      ? t(this.canVote && this.draft.revision !== this.ownRevision ? "Unsaved answer kept. Your saved ballot changed elsewhere; review it before replacing it." : "Not saved yet") : "";
    this.dirtyLabel.hidden = !this.draft?.dirty || !this.draft?.choices.has("other");
  }

  updateBallot(v, tally, own, st) {
    const review = this.review, api = this.api(), members = U.membersKey(api);
    this.ballotHelp.textContent = t(
      st.stale ? "Provider unavailable. Any local draft is kept in this view."
        : st.conflict || st.diagnostics.length ? "Voting is read-only until the journal is repaired."
        : this.archived ? (this.archivedDerived ? P.PAGE_DELETED : P.ARCHIVED_VOTE)
        : review ? (review.state === "approved" ? "The page passed review. Reopen the review to change it."
          : !review.canReview ? "Only the page's reviewers give a verdict here."
          : "Choose Approve or Request changes; the page's review state and banner update too.")
        : v.status === "draft" ? (v.owner === this.actor ? "Voting has not started. Start it when the options are ready." : "Voting has not started yet.")
        : v.status === "closed" ? "Voting has ended."
        : !this.actor ? "Refresh your Git identity in Orbit Identity to cast your own ballot."
        : !st.allowed ? "You are not in this decision's eligible logins. Results remain visible."
        : this.wordingChanged ? P.BALLOT_CHANGED
        : hasConflicts(own) ? "Your ballot has conflicts. Review More before saving."
        : v.mode === "multiple" ? "Multiple choice · saves a moment after your last click" : "Single choice · a click saves your vote",
    );
    const leading = Math.max(0, ...Object.values(tally.counts || {}));
    for (const [id, view] of this.optionElements) {
      const { control, count, share, fill, voters: vBox } = view;
      const selected = !!this.draft?.choices.has(id), n = tally.counts[id] || 0, pct = tally.voters ? Math.round(n / tally.voters * 100) : 0;
      control.disabled = review ? !this.reviewWritable || !review.next.includes(VERDICT_STEPS[id]) : !this.canVote;
      control.setAttribute("aria-checked", String(selected));
      for (const [cls, on] of [["is-selected", selected], ["is-leading", n > 0 && n === leading], ["is-outcome", v.status === "closed" && v.outcome === id]]) {
        control.classList.toggle(cls, on);
      }
      count.textContent = st.stale || st.conflict ? "—" : String(n);
      share.textContent = st.stale || st.conflict || !tally.voters ? "" : `${pct}%`;
      fill.style.transform = `scaleX(${(pct / 100).toFixed(4)})`;
      const voters = tally.ballots.filter(b => b.choices.includes(id));
      vBox.hidden = !voters.length;
      const vKey = JSON.stringify([voters.map(b => [b.actor, b.preEdit]), members, language()]);
      if (view.votersKey === vKey) continue;
      view.votersKey = vKey;
      vBox.replaceChildren();
      for (const b of voters) {
        const av = api?.renderPerson?.(vBox, b.actor);
        if (b.preEdit && av?.classList) {
          av.classList.add("is-pre-edit");
          av.title = t("{name} · cast before the edit", { name: personName(api, b.actor) });
          av.setAttribute?.("aria-label", av.title);
        }
      }
    }
    this.otherField.hidden = !v.allowOther || !this.draft?.choices.has("other") || !(this.canVote || (this.draft.dirty && !this.writable));
    if (!this.otherField.hidden) this.otherInput.materialize();
    if (this.otherInput.value !== (this.draft?.otherText || "")) this.otherInput.value = this.draft?.otherText || "";
    this.otherInput.disabled = this.otherField.hidden;
    if (this.ownConflictRevision !== `${this.actor}:${this.ownRevision}`) {
      V.showConflicts(this.ownConflictEl, own, api);
      this.ownConflictRevision = `${this.actor}:${this.ownRevision}`;
    }
    const conflict = hasConflicts(own), resolvable = Object.keys(own?.conflicts || {}).every(k => BALLOT_FIELDS.has(k));
    const ready = !conflict || (resolvable && this.draft?.resolve);
    this.resolveField.hidden = !conflict;
    this.resolveCheck.checked = !!this.draft?.resolve;
    this.resolveCheck.disabled = !this.canEdit || this.busy || !resolvable;
    setLabel(this.saveButton, t(conflict ? "Resolve & save ballot" : "Save answer"));
    setLabel(this.withdrawButton, t(conflict ? "Resolve & withdraw" : "Withdraw"));
    this.saveButton.disabled = !this.canEdit || !ready;
    this.withdrawButton.disabled = !this.canEdit || !own || (!conflict && own.values.withdrawn === true) || !ready;
    this.withdrawButton.hidden = !own || (!conflict && own.values.withdrawn === true) || v.status === "closed" || !!review || this.archived;
    const label = id => (id === "other" ? t("Other") : v.options?.find(o => o.id === id)?.label || V.historicLabel(this.lastDecision, id) || t("Unavailable option"));
    const mine = this.actor ? (tally.ballots || []).find(b => b.actor === this.actor && (b.late || !conflict)) : null, unsaved = this.unsavedVote();
    const myVoid = !conflict && this.actor ? (tally.void || []).find(e => e.actor === this.actor) : null;
    const chosen = own ? (own.values.choices || []).map(label).join(t(", ")) || t("None") : "";
    this.ballotSaved.textContent = unsaved ? t("Not saved yet: {choices}", { choices: [...this.draft.choices].map(label).join(t(", ")) || t("None") })
      : mine?.late ? t("You changed your ballot after voting ended, so your earlier vote counts: {choices}", { choices: mine.choices.map(label).join(t(", ")) })
      : conflict ? t(resolvable ? "Your conflicted ballot is excluded. Choose a complete replacement or explicitly withdraw it, then confirm resolution in More."
        : "This ballot has unsupported conflicting fields. It is read-only; repair the journal before saving.")
      : own?.values.withdrawn ? t("Your ballot was withdrawn. History is preserved.")
      : myVoid ? t(this.canEdit ? "Your vote is void: {reason}. Please vote again." : "Your vote is void: {reason}.", { reason: t(V.VOID_REASONS[myVoid.reason] || "it no longer fits the vote") })
      : mine?.preEdit ? t("You voted before the edit: {choices}", { choices: chosen })
      : own ? t("You voted: {choices}", { choices: chosen }) : this.canEdit ? t("You have not voted yet.") : "";
    this.ballotSaved.classList.toggle("is-warning", !!myVoid || unsaved);
    this.saveAgainButton.hidden = !unsaved;
    this.confirmButton.hidden = !mine?.preEdit || !this.canEdit || !!review || unsaved;
    this.confirmButton.disabled = !this.canEdit;
    this.ballotSaved.parentNode.hidden = !this.ballotSaved.textContent;
    this.updateDirtyLabel();
  }

  renderOther(tally) {
    const responses = tally.ballots.filter(b => b.choices.includes("other")), api = this.api();
    memo(this, "other", this.otherResults, responses.length > 0, [responses.map(r => [r.actor, r.otherText]), U.membersKey(api)], box => {
      heading(box, "Other answers");
      for (const r of responses) { const card = el(box, "article", "od-box od-col"); U.person(card, api, r.actor); el(card, "p", "od-prose", r.otherText); }
    });
  }

  async saveBallot(withdrawn, { recast = false, draft = this.ballotAtPress(), wording = draft?.wording } = {}) {
    if (!(this.canEdit || this.canVote) || !this.actor || !draft || this.busy) return;
    P.must(!draft.actor || draft.actor === this.actor, BALLOT_STALE);
    clearTimeout(this.ballotTimer);
    this.ballotTimer = null;
    const expected = draft.revision, version = draft.version || 0, resolve = !recast && draft.resolve;
    const choices = recast || withdrawn ? [] : [...draft.choices];
    const patch = recast ? null : { decisionId: this.id, choices, otherText: !withdrawn && choices.includes("other") ? draft.otherText : "", withdrawn };
    if (!recast) {
      P.must(withdrawn || choices.length, "Choose at least one option before saving your ballot.");
      P.must(withdrawn || !choices.includes("other") || patch.otherText.trim(), "Type your Other response before saving.");
    }
    let saved = false;
    await this.runMutation({
      allowClosing: !recast && !!this.closing, checkOwner: false, checkRevision: false, closedError: P.CLOSED_BALLOT,
      onFinally: recast ? null : () => {
        this.pendingBallot = null;
        this.refresh();
        const next = this.ballotQueued && (saved || this.ownRevision === expected);
        this.ballotQueued = false;
        if (next) void this.saveDraft();
        else if (!saved && this.returnsToSaved(draft)) { draft.dirty = false; this.refresh(); }
      },
    }, async (api, d, actor) => {
      P.must(d && !hasConflicts(d), P.MISSING_CONFLICT);
      const beforeWrite = ballotGate(this.plugin, api, this.id, actor, wording);
      beforeWrite();
      const key = `${this.id}--${actor}`, own = api.get("ballot", key), conflicted = hasConflicts(own);
      P.must(V.revision(own) === expected && (!recast || (own && !conflicted && !own.values.withdrawn)), BALLOT_STALE);
      P.must(!conflicted || (resolve && !Object.keys(own.conflicts).some(k => !BALLOT_FIELDS.has(k))), P.CONFIRM_CONFLICTS);
      const body = recast ? { decisionId: this.id, choices: [...own.values.choices], otherText: own.values.otherText, withdrawn: false } : patch;
      if (!recast) {
        this.pendingBallot = {
          decisionId: this.id, wording,
          record: {
            kind: "ballot", id: key, heads: [], conflicts: {},
            history: [...(own?.history || []), { id: "pending", at: new Date().toISOString(), actor, parents: own?.heads || [], patch: body }],
            values: { ...own?.values, ...body, owner: actor },
          },
        };
        this.refresh();
      }
      let written;
      const onPending = record => { written = record; };
      const result = await queued(this.plugin, () => api.mutate("ballot", key, body, { ...(recast ? {} : { resolve: conflicted && resolve }), expectedHeads: own?.heads || [], beforeWrite, onPending }));
      if (!recast) {
        const latest = api.get("ballot", key);
        P.must(V.sameHeads(latest?.heads, (written || result)?.heads), BALLOT_STALE);
        this.ownBallot = latest;
        this.ownRevision = V.revision(latest);
        Object.assign(draft, { revision: this.ownRevision, seenRevision: this.ownRevision, resolve: false });
      }
      if (recast || (draft.version || 0) === version) this.draftOf(actor).ballot = null;
      saved = true;
      this.say(!recast && withdrawn ? "Your ballot was withdrawn. History is preserved." : "Your vote was saved.", null, this.ballotStatus);
    });
  }

  renderVotes(v, d, tally, api) {
    const pre = (tally.ballots || []).filter(b => b.preEdit), voided = tally.void || [];
    const show = v.status === "open" && !this.review && (pre.length > 0 || voided.length > 0);
    memo(this, "votes", this.votesEl, show, [pre.map(b => [b.actor, b.choices]), voided.map(e => [e.actor, e.choices, e.reason]), v.options], box => {
      el(U.sectionHeader(box, "Votes to check"), "span", "od-sub od-auto", t("The vote changed after these were cast."));
      const list = el(box, "div", "od-col"), label = id => (id === "other" ? t("Other") : plainLabel(V.historicLabel(d, id) || t("Unavailable option"), 48));
      const addRow = (entry, mark, tone, note = "") => {
        const line = el(list, "div", "orbit-decisions-vote-row", undefined, { data: { state: tone === "red" ? "void" : "pre-edit" } });
        U.person(line, api, entry.actor);
        el(line, "span", "od-vch", entry.choices.map(label).join(t(", ")));
        chip(line, t(mark), tone);
        if (note) el(line, "span", "od-sub", note);
      };
      for (const e of pre) addRow(e, "Cast before the edit", "yellow");
      for (const e of voided) addRow(e, "Void", "red", t(V.VOID_REASONS[e.reason] || "it no longer fits the vote"));
    });
  }

  draftOf(actor) {
    if (!this.drafts.has(actor)) this.drafts.set(actor, new VoteDraft(this.id, actor));
    return this.drafts.get(actor);
  }

  unsavedDrafts() {
    this.readEdit();
    return VoteDraft.unsavedOf(this.drafts.values());
  }

  async written() { for (let seen = null; seen !== this.writes;) await (seen = this.writes); }

  takeDrafts(drafts) { for (const draft of Array.isArray(drafts) ? drafts : []) if (draft.id === this.id) this.drafts.set(draft.actor, draft.copy()); }

  meetDraft(draft, values) {
    const form = this.editing;
    this.readEdit();
    const settled = draft.meet(values);
    if (form && [draft, draft.definition].includes(form.section)) this.fillEdit();
    return settled;
  }

  settle(draft, name, section, api) {
    const now = api.get("decision", this.id);
    if (now) this.meetDraft(section, now.values);
    if (draft[name] === section && !section.dirty) draft[name] = null;
  }

  startEdit() {
    if (!this.canEditDefinition || this.busy || this.editing || !this.lastDecision) return;
    this.choosing = false;
    this.mine.begin("definition", this.lastDecision.values);
    this.refresh();
    this.titleInput.focus?.();
  }

  readEdit() {
    const ed = this.editing;
    if (!ed) return;
    Object.assign(ed.section.typed, {
      title: this.titleInput.value, options: ed.rows.map(e => ({ id: e.id, label: e.input.value })),
      mode: ed.mode.value, allowOther: ed.other.checked, eligible: [...ed.voterState.eligible],
      closesAt: { date: ed.deadline.value, time: ed.time.value }, quorum: ed.quorum.value,
    });
  }

  openEdit(section) {
    const form = this.editEl, edited = () => { if (this.editing?.filled) this.renderEditEffects(); };
    form.replaceChildren();
    const editor = U.buildOptionEditor(form, { sortable: true, onInput: edited, onSync: edited });
    const rules = U.buildRuleFields(el(form, "div", "orbit-ui-form-grid"), {
      app: this.app, onChange: edited, onMode: () => editor.sync(rules.modeInput.value === "multiple"),
    });
    const other = U.otherCheckbox(form, true, edited);
    const effects = el(form, "div", "od-box od-col", undefined, { role: "status" });
    this.editing = {
      section, editor, rows: editor.rows, mode: rules.modeInput, deadline: rules.deadlineInput, time: rules.timeInput,
      quorum: rules.quorumInput, voterState: rules.state, setVoters: rules.setVoters, other, effects, status: feedbackLine(form),
    };
    this.fillEdit();
  }

  fillEdit() {
    const ed = this.editing, { typed } = ed.section, { date, time } = typed.closesAt, newMode = ed.filled === undefined || ed.mode.value !== typed.mode;
    const put = (input, value, key = "value") => { if (input[key] !== value) input[key] = value; };
    ed.filled = false;
    put(this.titleInput, typed.title);
    put(ed.mode, typed.mode);
    put(ed.deadline, date);
    put(ed.time, time);
    ed.time.disabled = !date;
    put(ed.quorum, typed.quorum);
    put(ed.other, typed.allowOther, "checked");
    if (V.stable(ed.voterState.eligible) !== V.stable(typed.eligible)) ed.setVoters(typed.eligible);
    if (typed.options.length === ed.rows.length && typed.options.every((o, i) => o.label === ed.rows[i].input.value)) typed.options.forEach((o, i) => { ed.rows[i].id = o.id; });
    else ed.editor.setRows(typed.options);
    if (newMode) ed.editor.sync(typed.mode === "multiple");
    ed.filled = true;
    this.readEdit();
  }

  editValues(d = this.lastDecision, { typed: fields } = this.editing.section) {
    const orig = d.values.closesAt || "", { options = [] } = d.values, known = new Set(options.map(o => o.id));
    const rows = fields.options.map(e => V.optionRow(options, known.has(e.id) ? e.id : undefined, e.label)).filter(r => r.label);
    let closesAt = V.deadlineIso(fields.closesAt.date, fields.closesAt.time);
    if (orig && closesAt && Math.floor(Date.parse(orig) / 60000) === Math.floor(Date.parse(closesAt) / 60000)) closesAt = orig;
    const valid = V.validateDecisionInput({
      ...fields, labels: rows.map(r => r.label), closesAt,
      api: this.api(), now: closesAt && closesAt !== orig ? Date.now() : null,
    });
    return { ...valid, options: V.assignOptionIds(d, rows) };
  }

  renderEditEffects() {
    const ed = this.editing, d = this.lastDecision;
    if (!ed || !d) return;
    const api = this.api(), box = ed.effects;
    if (!this.canEditDefinition) {
      this.editSaveButton.disabled = true;
      box.hidden = false;
      box.textContent = t(EDIT_PAUSED);
      return;
    }
    this.meetDraft(ed.section, d.values);
    let patch = null;
    try { patch = V.definitionChanges(d.values, this.editValues(d)); } catch {}
    const changed = !!patch && Object.keys(patch).length > 0, { newer } = ed.section, lines = [];
    this.editSaveButton.disabled = newer.length > 0 || (!!patch && !changed);
    if (changed) {
      const eff = V.editEffects(api, d, patch);
      for (const reason of Object.keys(V.VOID_EFFECTS)) {
        const actors = eff.voided.filter(e => e.reason === reason).map(e => e.actor);
        if (actors.length) lines.push([t(V.VOID_EFFECTS[reason], { names: U.namesOf(api, actors) }), "warning"]);
      }
      if (eff.recheck && eff.counted.length) lines.push([t("The question, options, voting mode or Other change: everyone who voted ({count}) is asked to check their vote again.", { count: eff.counted.length }), ""]);
      if (eff.restored.length) lines.push([t("{names}: their votes count again.", { names: U.namesOf(api, eff.restored.map(e => e.actor)) }), ""]);
      if (!lines.length) lines.push([t("Votes already cast stay as they are."), ""]);
    } else if (patch) lines.push([t("Nothing has changed yet."), "muted"]);
    box.replaceChildren();
    box.hidden = !lines.length && !newer.length;
    if (lines.length) {
      el(box, "div", "orbit-ui-modal-section-title", t("When you save"));
      const list = el(box, "ul", "od-efl");
      for (const [text, tone] of lines) el(list, "li", undefined, text, tone ? { data: { tone } } : undefined);
    }
    if (newer.length) this.renderNewer(box, ed.section, () => this.editSaveButton);
  }

  renderNewer(box, section, next) {
    const { values } = this.lastDecision, api = this.api();
    el(box, "p", "od-sub is-warning", t(NEWER_VERSION));
    for (const field of section.newer) {
      const { short, full } = this.versionText(field, values[field], api), line = el(box, "div", "od-flex");
      el(line, "span", "od-note", t(V.CONFLICT_LABELS[field]));
      spacer(line);
      for (const [label, name, choose] of [["Use the newer version", "use-newer", "takeNewer"], ["Keep mine", "keep-mine", "keepTyped"]]) {
        kb(line, label, () => { section[choose](field, values); if (section === this.editing?.section) this.fillEdit(); this.refresh(); next().focus?.(); }, "qs", "", name);
      }
      el(el(box, "div", "od-cfl"), "pre", "", full || short);
    }
  }

  renderEditMode() {
    const section = (this.lastDecision && this.mine?.definition) || null, editing = !!section;
    this.readEdit();
    if ((this.editing?.section || null) !== section) {
      this.editing = null;
      this.titleInput.value = "";
      if (section) this.openEdit(section);
    }
    this.root.classList.toggle("is-editing", editing);
    this.editEl.hidden = this.titleInput.hidden = this.editActions.hidden = !editing;
    this.titleEl.hidden = editing;
    if (editing) this.renderEditEffects(); else if (this.editEl.children.length) this.editEl.replaceChildren();
    this.syncKeys();
  }

  cancelEdit() {
    if (!this.editing || this.busy) return;
    this.mine.definition = null;
    this.refresh();
    this.editButton?.focus?.();
  }

  async saveEdit() {
    const { mine } = this, section = mine?.definition;
    if (!section || this.busy) return;
    P.must(this.canEditDefinition, P.OWNER_ONLY);
    this.readEdit();
    this.editValues();
    let saved = null;
    await this.runMutation({ checkRevision: false, checkFormat2: true }, async (api, d) => {
      needLive(this.app, d, "This decision is archived. Restore it before changing it, voting or commenting.");
      P.must(d.values.status === "draft" || d.values.status === "open", "Only a draft or an open vote can change. Reopen voting first.");
      P.must(this.meetDraft(section, d.values), NEWER_VERSION);
      const values = this.editValues(d, section), patch = V.definitionChanges(d.values, values);
      section.typed.options.filter(row => V.optionText(row.label)).forEach((row, i) => { row.id = values.options[i].id; });
      if (this.editing?.section === section) this.fillEdit();
      section.send();
      if (Object.keys(patch).length) await this.mutate(api, d, patch);
      saved = patch;
      this.settle(mine, "definition", section, api);
    });
    this.say(
      !Object.keys(saved).length ? "Nothing changed." : V.RECHECK.some(k => has(saved, k)) ? "Saved. Everyone who voted is asked to check their vote again." : "Saved.",
      null, this.editing?.status || this.ownerStatus,
    );
    if (!this.editing) this.editButton?.focus?.();
  }

  renderSuperseded(incoming) {
    const by = incoming.filter(e => e.relation === "supersedes"), first = by[0]?.record || null;
    memo(this, "sup", this.superseded.body, !!first, first && [first.id, first.values?.title, by.length], box => {
      const text = el(box, "div");
      const link = kit.inlineLink(text, { label: plainLabel(first.values?.title || t("Untitled decision"), 80), onClick: () => this.g(() => this.openOtherDecision(first.id)) });
      link.classList.add("orbit-decisions-inline-link");
      U.sentence(text, by.length > 1 ? "Superseded by {title} and {count} more" : "Superseded by {title}", "title", link, { count: by.length - 1 });
    });
    this.supersededEl.hidden = !first;
  }

  openOtherDecision(id) { this.closeDialog?.(); return this.plugin.openDecision(id); }

  linkRow(link, api, incoming = false, record = null, states = null) {
    const row = { kind: link.kind, target: link.target, relation: link.relation, incoming };
    const meta = V.LINK_META[link.kind === "decision" ? link.relation : link.kind] || V.LINK_META.related;
    row.label = incoming ? meta[1] : meta[0];
    row.tone = meta[2];
    if (link.kind === "task") {
      const task = api?.get?.("task", link.target);
      Object.assign(row, { title: task ? taskItem(task).title : t("Unavailable task"), missing: !task, status: task ? statusChip(task) : null });
      if (task && P.canOpenTask(this.app, api, link.target)) row.open = () => this.openTask(link.target);
    } else if (link.kind === "page") {
      const target = P.followPage(api, link.target), file = this.app.vault?.getAbstractFileByPath?.(target);
      const slash = target.lastIndexOf("/"), known = states?.stateOf(target);
      Object.assign(row, {
        title: target.slice(slash + 1).replace(/\.md$/i, ""), meta: slash > 0 ? target.slice(0, slash) : "",
        missing: !(file instanceof TFile), document: DOCUMENT_STATE_LOOKS[known?.state] ? { state: known.state, path: known.path } : null,
      });
      if (file instanceof TFile) row.open = async () => { await this.plugin.openPage(target); this.closeDialog?.(); };
    } else {
      const other = record || api?.get?.("decision", link.target);
      Object.assign(row, {
        title: other ? plainLabel(other.values?.title || t("Untitled decision"), 120) : t("Unavailable decision"),
        missing: !other, status: other ? decisionChip(other, api) : null,
      });
      if (other) row.open = () => this.openOtherDecision(link.target);
    }
    return row;
  }

  renderLinks(v, api, incoming, writable) {
    const editable = writable && !!this.format2 && !!this.manages && !this.archived && !this.isReview, states = documentStates(this.app);
    const rows = [...outgoingLinks(v).map(l => this.linkRow(l, api, false, null, states)), ...incoming.map(e => this.linkRow({ kind: "decision", target: e.record.id, relation: e.relation }, api, true, e.record))];
    const show = rows.length > 0 || editable;
    memo(this, "links", this.linksBody, show, [rows, editable], box => {
      const head = U.sectionHeader(box, "Links");
      if (rows.length) el(head, "span", "orbit-ui-count", String(rows.length));
      if (editable) {
        const add = kb(head, "Add link", e => this.openLinkMenu(e, add), "qs", "plus", "add-link", { cls: "od-auto" });
        add.setAttribute("aria-haspopup", "menu");
      }
      const list = el(box, "div", "od-col");
      if (!rows.length) el(list, "p", "od-note", t("No links yet. Link the tasks, pages and decisions this vote belongs with."));
      for (const row of rows) {
        const line = el(list, "div", "orbit-decisions-link-row", undefined, { data: { kind: row.kind } });
        chip(line, t(row.label), row.tone);
        const title = el(line, "span", `orbit-decisions-link-title od-trim${row.missing ? " is-missing" : ""}`, row.open ? undefined : row.title);
        if (row.open) setLabel(kb(title, "", () => this.g(row.open, this.linksStatus), "l"), row.title);
        if (row.meta) el(line, "span", "od-lmeta od-sub od-trim", row.meta);
        if (row.document) documentStateChip(line, row.document, { size: "m" });
        if (row.status) chip(line, row.status.text, row.status.tone);
        if (editable && !row.incoming) {
          const rm = U.iconButton(line, "x", t("Remove {name}", { name: row.title }),
            () => this.act(rm, () => this.changeLinks({ remove: [{ kind: row.kind, target: row.target }] }), this.linksStatus)
              .then(res => { if (res !== false && !rm.isConnected) this.linksBody.querySelector("[data-action=\"add-link\"]")?.focus?.(); }), "od-lrm");
          rm.dataset.action = "remove-link";
        }
      }
    });
    this.linksEl.hidden = !show;
  }

  openLinkMenu(event, anchor) {
    if (typeof Menu !== "function") return;
    const menu = new Menu(), api = this.api(), vals = this.lastDecision?.values;
    const add = (title, icon, fn) => menu.addItem(i => { i.setTitle(t(title)); i.setIcon?.(icon); i.onClick(() => { void this.g(fn, this.linksStatus); }); });
    const apply = list => this.afterWrites(() => this.changeLinks({ add: list }));
    add("Task…", "list-checks", () => pickTasks(this.app, {
      tasks: V.safeList(api, "task").filter(x => !hasConflicts(x)),
      exclude: outgoingLinks(vals).filter(l => l.kind === "task").map(l => l.target),
      multiple: true, title: t("Link tasks"), applyLabel: t("Link"),
      onApply: ids => apply(ids.map(target => ({ kind: "task", target, relation: "link" }))),
    }));
    add("Page…", "file-text", () => pickNotes(this.app, {
      exclude: outgoingLinks(P.followedLinks(api, vals)).filter(l => l.kind === "page").map(l => l.target),
      title: t("Link pages"), onApply: paths => apply(paths.map(target => ({ kind: "page", target, relation: "link" }))),
    }));
    menu.addSeparator();
    for (const [title, icon, rel] of [["Supersedes a decision…", "replace", "supersedes"], ["Follows a decision…", "corner-down-right", "follows"], ["Related decision…", "link-2", "related"]]) {
      add(title, icon, () => {
        const same = new Set(outgoingLinks(vals).filter(l => l.kind === "decision" && l.relation === rel).map(l => l.target));
        pickDecision(this.app, {
          title: t(V.LINK_META[rel][3]),
          decisions: V.safeList(api, "decision").filter(r => r.id !== this.id && !same.has(r.id)),
          onApply: id => apply([{ kind: "decision", target: id, relation: rel }]),
        });
      });
    }
    const box = anchor?.getBoundingClientRect?.();
    if (event && event.detail !== 0 && (event.clientX || event.clientY)) menu.showAtMouseEvent(event);
    else if (box) menu.showAtPosition({ x: box.left, y: box.bottom + 4 }, anchor.ownerDocument);
  }

  async changeLinks(change) {
    P.must(this.canManage && !this.busy, P.OWNER_ONLY);
    await this.editMutation(async (api, d) => {
      const patch = await V.linkPatch(api, d.values, change);
      if (patch.taskId) V.checkTask(api, patch.taskId);
      if (Object.keys(patch).length) await this.mutate(api, d, patch);
      this.say(change.remove?.length ? "Link removed." : "Linked.", null, this.linksStatus);
    });
  }

  async setArchived(archive) {
    await this.runMutation({ guard: this.canArchive, checkConflicts: false }, async (api, d) => {
      if (archive) await api.archive("decision", this.id, { expectedHeads: d.heads }); else await api.unarchive("decision", this.id);
      this.say(archive ? "Archived. Votes, results and the discussion stay readable." : "Unarchived. Voting and comments are available again.");
    });
  }

  updateOwner(v, api, unavailable, vote) {
    const owner = !!this.manages;
    this.renderContextDraft();
    const status = v.status, phase = vote?.phase || "", frozen = this.archived || this.isReview;
    const otherWaits = phase === "ended" && vote?.waiting === "owner" && !!vote.result?.other;
    const plan = owner && (phase === "voting" || otherWaits) && !unavailable && !frozen
      ? V.endPlan(this.lastDecision, vote, { actor: this.actor, tieBreaker: V.tieBreakerOf(api), review: !!this.review, stopTie: !!this.format2, admin: !!this.asAdmin }) : null;
    if (this.choosing && plan?.code !== "choose") this.choosing = false;
    if (this.mine?.reopening && vote && phase !== "ended" && phase !== "closed" && phase !== "draft") this.mine.reopening = null;
    const definable = owner && !!this.format2 && (status === "draft" || status === "open") && !frozen && !unavailable;
    this.canEditDefinition = definable && this.canManage;
    const eb = this.editButton, db = this.deleteButton, ab = this.archiveButton, cb = this.closeButton, ap = this.applyButton;
    eb.hidden = !definable || this.choosing || !!this.mine.definition;
    eb.disabled = !this.canManage;
    this.editHint.hidden = !(owner && !this.format2 && this.teamKnown && (status === "draft" || status === "open") && !frozen && !unavailable);
    this.editHint.textContent = this.editHint.hidden ? "" : t("Editing the question, options and voting rules turns on with decision format 2 (Orbit Identity settings → Team decisions).");
    this.renderTieChoice(v, plan);
    if (owner && api && !this.archived) {
      const cKey = typeof api.journalRevision === "function" ? `${api.journalRevision()}:${language()}` : null;
      if ((cKey === null || cKey !== this.cascadeKey) && !db?.classList.contains("is-armed")) {
        this.cascadeKey = cKey;
        this.renderDeleteButton(V.armedText(V.cascadeCounts(api, this.id)));
      }
    }
    this.deleteButton.hidden = !owner || this.archived;
    this.deleteButton.disabled = !this.canDelete;
    ab.hidden = !owner || typeof api?.archive !== "function" || this.choosing || !!this.archivedDerived;
    setLabel(ab, t(this.archived ? "Unarchive" : "Archive"));
    U.setButtonIcon(ab, this.archived ? "archive-restore" : "archive");
    ab.disabled = !this.canArchive;
    const reopenable = phase === "closed" || (phase === "ended" && !!this.format2), activePhase = phase === "draft" || phase === "voting";
    cb.hidden = !owner || frozen || this.choosing || !!this.mine.reopening || (!activePhase && !otherWaits && !reopenable);
    setLabel(cb, t(phase === "draft" ? "Start voting" : phase === "voting" ? "End voting" : otherWaits ? "Choose the result" : "Reopen voting"));
    cb.classList.toggle("mod-primary", activePhase || otherWaits);
    cb.classList.toggle("mod-quiet", !activePhase && !otherWaits);
    const refused = !!plan && !plan.ok && plan.code !== "choose";
    cb.disabled = !this.canManage || unavailable || refused;
    const reason = refused ? P.END_REASONS[plan.code] || "" : plan?.stop ? P.END_REASONS.tie : "";
    this.endReason.textContent = reason ? t(reason, { name: personName(api, plan?.decider) }) : "";
    this.endReason.hidden = !reason || cb.hidden;
    ap.hidden = !owner || (phase !== "ended" && phase !== "closed") || !vote?.outcome || !v.taskId || frozen;
    ap.classList.toggle("mod-primary", !ap.hidden);
    ap.disabled = !this.canManage || unavailable;
  }

  renderChoiceSection(box, { title, helpText, otherAnswers = [], ids, values, onPick, disabled = false, onCancel = null }) {
    heading(box, title);
    help(box, helpText);
    if (otherAnswers.length >= 2) {
      const list = el(box, "ul", "od-efl");
      for (const ans of otherAnswers) el(list, "li", "", ans);
    }
    const row = el(box, "div", "orbit-decisions-tie-options od-flex");
    const buttons = ids.map(id => {
      const ctrl = kb(row, "", () => this.act(ctrl, () => onPick(id)), "s");
      ctrl.dataset.option = id;
      ctrl.labelEl.setAttribute("inert", "");
      renderMarkdown(this, ctrl.labelEl, optionLabel(values, id), this.app, this.sourcePath);
      ctrl.disabled = disabled;
      return ctrl;
    });
    if (onCancel) { spacer(row); kb(row, "Cancel", onCancel, "qs"); }
    return buttons;
  }

  focusClose() { this.closeButton?.focus?.(); }

  renderTieChoice(v, plan) {
    const show = this.choosing && plan?.code === "choose";
    const otherAnswers = show ? (plan.otherAnswers || V.distinctOtherAnswers(this.vote?.tally)) : [];
    memo(this, "tie", this.ownerEl, show, show && [plan.tied, !!plan.other, !!plan.otherConflict, otherAnswers, v.options, this.canManage], box => {
      this.tieButtons = this.renderChoiceSection(box, {
        title: plan.other ? "Other leads: choose the result" : "Tied: choose the result",
        helpText: plan.other || plan.otherConflict ? "Other has the most votes, but its answers differ (see Other answers). The option you choose becomes the result." : TIE_OWNER_HELP,
        otherAnswers: plan.other || plan.otherConflict ? otherAnswers : [], ids: plan.tied, values: v, disabled: !this.canManage,
        onPick: id => this.endVoting(id), onCancel: () => { this.choosing = false; this.refresh(); this.focusClose(); },
      });
    }, true);
  }

  renderContextDraft() {
    const section = this.mine?.context, text = section?.typed.rationale || "", newer = !!section?.newer.length;
    if (this.rationaleInput.value !== text) this.rationaleInput.value = text;
    this.rationaleInput.disabled = false;
    this.contextSave.disabled = !this.canEditContext || newer;
    this.contextPaused.hidden = !section || this.canEditContext;
    memo(this, "contextNewer", this.contextNewer, newer, newer && [this.actor, this.lastDecision.values.rationale], box => this.renderNewer(box, section, () => this.contextSave));
  }

  async saveOwner(mode) {
    await this.manage(async (api, d) => {
      const saved = await this.mutate(api, d, { status: "open", ...(mode === "reopen" && d.values.outcome ? { outcome: "" } : {}) });
      const dl = voteState(api, saved || d)?.deadline || d.values.closesAt, past = !!dl && Date.parse(dl) <= Date.now();
      this.say(mode !== "reopen" ? "Voting started."
        : past ? "Voting reopened, but its deadline has passed: no new ballots can be cast, and the votes decide the result."
        : "Voting reopened. The original deadline still applies.");
    });
  }

  startReopen() {
    const vote = this.vote, past = !!vote?.deadline && Date.parse(vote.deadline) <= Date.now();
    if (past && this.format2) {
      this.mine.reopening = { date: V.localDate(new Date(Date.now() + 3 * 86400000).toISOString()), time: "23:59" };
      this.refresh();
      this.reopenDate?.focus?.();
      this.reopenEl?.scrollIntoView?.({ block: "nearest" });
    }
    else if (vote?.phase === "draft" || vote?.phase === "closed") void this.act(this.closeButton, () => this.saveOwner(vote.phase === "draft" ? "open" : "reopen"));
  }

  renderReopen(vote) {
    const when = this.mine?.reopening, draft = vote?.phase === "draft", label = draft ? "Start voting" : "Reopen voting";
    const show = !!when && !!this.format2 && (draft || vote?.phase === "ended" || vote?.phase === "closed") && this.canManage;
    if (!show) this.reopenDate = null;
    memo(this, "reopen", this.reopenEl, show, show && [this.actor, vote.phase, vote.deadline], box => {
      heading(box, label);
      help(box, draft ? "Choose a deadline in the future." : "The deadline has passed. Choose a new one: ballots count until then, and the votes decide the result again.");
      const row = el(box, "div", "od-flex", undefined, { on: { change: () => Object.assign(when, { date: this.reopenDate.value, time: this.reopenTime.value, chosen: true }) } });
      this.reopenDate = dateField(row, { value: when.date, label: t("Deadline") });
      this.reopenTime = el(row, "input", "", undefined, { type: "time", value: when.time, "aria-label": t("Time") });
      const actions = el(box, "div", "od-flex");
      spacer(actions);
      kb(actions, "Cancel", () => { this.mine.reopening = null; this.refresh(); this.focusClose(); }, "qs");
      const btn = kb(actions, label, () => this.act(btn, () => this.saveReopen()), "ps", "", "reopen");
    });
  }

  async saveReopen() {
    if (!this.canManage || this.busy || !this.reopenDate) return;
    const { mine } = this, closesAt = V.deadlineIso(this.reopenDate.value, this.reopenTime?.value || "23:59");
    P.must(closesAt && Date.parse(closesAt) > Date.now(), "Choose a deadline in the future.");
    await this.editMutation(async (api, d) => {
      await this.mutate(api, d, { ...(d.values.status !== "open" ? { status: "open" } : {}), ...(d.values.outcome ? { outcome: "" } : {}), closesAt });
      mine.reopening = null;
      this.say(d.values.status === "draft" ? "Voting started." : "Voting reopened until {date}.", { date: dateLabel(closesAt) });
    });
  }

  async endVoting(choice = "") {
    if (!this.canManage || this.busy || !this.lastDecision) return;
    const actor = this.actor, d = this.lastDecision, api = this.api();
    if (!choice) {
      const plan = V.endPlan(d, voteState(api, d), { actor, tieBreaker: V.tieBreakerOf(api), review: !!this.review, stopTie: !!this.format2, admin: !!this.asAdmin });
      if (plan.code === "choose") { this.chooseTie(); return; }
      if (!plan.ok) throw P.endRefusal(plan, api);
    }
    await this.withBusy(async () => {
      P.must(this.alive && this.plugin.active, P.CLOSED_OWNER);
      try {
        const ended = await this.plugin.endVote(this.id, { expectedHeads: d.heads, choice, actor }), v = ended?.values || {};
        this.choosing = false;
        this.say(
          v.status === "open" ? "Voting stopped. {name} breaks the tie, and the vote ends with that choice."
            : v.outcome ? "Voting ended. Result: {label}" : "Voting ended. The final counts are the result.",
          { name: personName(api, V.tieBreakerOf(api) || v.owner), label: plainLabel(optionLabel(v, v.outcome)) },
        );
      } catch (error) {
        if (error?.code === "choose") { this.busy = false; this.chooseTie(); return; }
        throw error;
      }
    });
  }

  chooseTie() { this.choosing = true; this.refresh(); this.tieButtons?.find(c => !c.disabled)?.focus?.(); this.ownerEl?.scrollIntoView?.({ block: "nearest" }); }

  async saveContext() {
    const { mine } = this, section = mine?.context;
    if (!section) return;
    await this.runMutation({ guard: this.canEditContext, checkRevision: false }, async (api, d) => {
      P.must(section.meet(d.values), NEWER_VERSION);
      section.send();
      const text = section.typed.rationale.trim();
      if (text !== (d.values.rationale || "")) await this.mutate(api, d, { rationale: text });
      this.settle(mine, "context", section, api);
      this.say(text ? "Context saved." : "Context removed.", null, this.contextStatus);
    });
  }

  async saveOwnerField(name, value) {
    await this.manage(async (api, d) => {
      if (name === "taskId" && value) V.checkTask(api, value);
      if ((d.values[name] || { priority: "none", permission: "team" }[name] || "") === value) return;
      await this.mutate(api, d, { [name]: value });
      this.say("Saved.");
    });
  }

  async deleteDecision() {
    await this.runMutation({
      guard: this.canDelete, checkConflicts: false,
      closedError: "The decision view closed before deleting. Nothing was deleted.",
      ownerError: "Only the owner can delete this decision.",
    }, async (api, d, actor) => {
      await this.plugin.deleteDecision(this.id, d.heads, { api, actor });
      this.closeDialog?.();
    });
  }

  endsTieAsOwner(v) { return this.manages && (this.actor === v.owner || !this.format2); }

  renderTieBreak(v, vote, api, writable) {
    const waits = vote?.phase === "ended" && vote.waiting === "tiebreak" && !this.archived && !this.isReview;
    const tied = waits ? vote.result?.tied || [] : [], decider = V.tieBreakerOf(api) || v.owner, mine = !!this.actor && this.actor === decider;
    const records = this.endsTieAsOwner(v) || (!!this.format2 && typeof api?.tiebreak === "function");
    const ready = waits && V.tiebreakReady(vote), otherAnswers = waits && tied.includes("other") ? V.distinctOtherAnswers(vote.tally) : [];
    const deps = waits && [mine && records && writable && ready && tied.length > 0, mine, records, ready, tied, otherAnswers, decider, v.options];
    memo(this, "tieBreak", this.tieBreakEl, waits, deps, box => {
      this.tieBreakButtons = undefined;
      if (!mine || !records || !ready) {
        heading(box, mine ? "Tied: break the tie" : "Tied at the deadline");
        el(box, "p", mine ? "orbit-ui-field-help" : "od-note", !mine
          ? t("These options have the most votes. {name} breaks the tie, and the vote's result is their choice.", { name: personName(api, decider) })
          : !records ? t("You break this tie once the team uses decision format 2 (Orbit Identity settings → Team decisions).")
          : t("Voting just stopped, and a vote cast on another device may still arrive. You can break the tie from {time}.", { time: V.localTime(new Date(Date.parse(vote.deadline) + V.GRACE_MS).toISOString()) }));
        return;
      }
      this.tieBreakButtons = this.renderChoiceSection(box, {
        title: "Tied: break the tie",
        helpText: this.actor === v.owner ? TIE_OWNER_HELP : "These options have the most votes. As the team's tie-breaker you choose the result.",
        otherAnswers, ids: tied, values: v, disabled: !writable, onPick: id => this.breakTie(id),
      });
    }, true);
  }

  async breakTie(choice) {
    if (this.busy) return;
    const v = this.lastDecision?.values || {};
    if (this.endsTieAsOwner(v)) return this.endVoting(choice);
    await this.runMutation({ checkOwner: false, checkRevision: false, closedError: "The decision view closed before saving. Nothing was recorded." }, async (api, d, actor) => {
      P.must(typeof api.tiebreak === "function", "Update Orbit Identity to break ties.");
      await writeTiebreak(this.plugin, api, d, actor, choice);
      this.say("Recorded: {label}. It is the vote's result.", { label: plainLabel(optionLabel(v, choice)) });
    });
  }

  versionText(f, x, api) {
    const none = t("None"), named = l => ({ title: this.linkRow(l, api).title, target: l.kind === "page" ? P.followPage(api, l.target) : l.target });
    switch (f) {
      case "options": return { short: x.map(o => plainLabel(o.label, 24)).join(" / "), full: x.map(o => o.label).join("\n"), cut: x.some(o => plainLabel(o.label, 24).endsWith("…")) };
      case "mode": return { short: t(x === "multiple" ? "Multiple choices" : "Single choice") };
      case "allowOther": return { short: t(x ? "Allow Other" : "No Other") };
      case "eligible": case "editors": return x.length ? { short: U.namesOf(api, x), full: x.map(l => `${personName(api, l)} @${l}`).join("\n"), cut: x.length > 3 } : { short: t(f === "eligible" ? "All identified members" : "None") };
      case "quorum": return { short: x ? t("{count} voters", { count: x }) : t("No minimum") };
      case "closesAt": return { short: x ? dateLabel(x) : t("No deadline") };
      case "priority": return { short: t(V.PRIORITY_LABELS[x]) };
      case "permission": return { short: t(V.PERMISSION_LABELS[x]) };
      case "taskId": case "links": {
        const list = (f === "links" ? x : x ? [{ kind: "task", target: x }] : []).map(named);
        return list.length ? { short: list.map(l => l.title).join(t(", ")), full: list.map(l => `${l.title} · ${l.target}`).join("\n") } : { short: none };
      }
      default: return { short: plainLabel(x, 60) || none, full: x, cut: plainLabel(x, 60).endsWith("…") };
    }
  }

  versionChoices(f, saved, api) {
    const texts = saved.map(e => this.versionText(f, e.value, api)), shorts = texts.map(x => x.short), alike = texts.some(x => x.cut) || new Set(shorts).size < shorts.length;
    return saved.map((e, i) => {
      const { short, full = short } = texts[i], who = `${personName(api, e.by || e.actor)} · ${dateLabel(e.at)}`;
      return { value: e.value, text: alike ? `${short} · ${t("version {number}", { number: e.number })}` : short, hint: alike ? `${who}\n${full}` : who, full: alike ? full : "" };
    });
  }

  renderRepair(d, api, writable) {
    const show = !!(api && this.actor && this.manages && V.repairable(d));
    if (!show) {
      if (this.mine && !V.repairable(d)) this.mine.repair = null;
      memo(this, "repair", this.repairEl, false, "", () => {}, true);
      return;
    }
    const recorded = V.revision(d);
    if (this.mine.repair?.revision !== recorded) this.mine.repair = { revision: recorded, picks: {}, chosen: {} };
    const draft = this.mine.repair, plan = draft.plan = repairOf(api, d, draft), { versions, picks, quorum, values: v, kept, proposal, after } = plan, multiple = v.mode === "multiple";
    const waits = kept.status === "open" && after?.phase === "ended" ? (V.stateNote(after, api, d) || V.heldNote(after))?.text || (after.outcome ? optionLabel(v, after.outcome) : t("final counts")) : "";
    memo(this, "repair", this.repairEl, true, [this.actor, recorded, plan.patch, kept, proposal, quorum, plan.outcomes, plan.lost, plan.missingTasks, plan.ready, waits, writable], box => {
      heading(box, "Resolve conflicts");
      el(box, "p", "orbit-ui-field-help", t("Two devices saved different versions of: {fields}. Choose what stays.", {
        fields: Object.keys(d.conflicts).map(f => t(V.CONFLICT_LABELS[f])).join(t(", ")),
      }));
      const warn = (key, vals) => el(box, "p", "od-sub is-warning", t(key, vals)), quoted = list => list.map(x => `“${plainLabel(x)}”`).join(t(", "));
      for (const labels of plan.shared) warn("Two devices added different options under one ID: {labels}. A vote for one cannot be told from a vote for the other, so these votes no longer count and their voters can vote again.", { labels: quoted(labels) });
      if (plan.lost.length) warn("The recorded result “{label}” is no longer among the options.", { label: plan.lost.map(x => (x ? plainLabel(x) : t("Other"))).join(t(", ")) });
      for (const { value, reached } of quorum.choices) if (!reached) { warn("The quorum ({quorum}) is more than the {count} people who can vote.", { quorum: value, count: quorum.most }); break; }
      const row = (f, choices) => {
        const line = el(box, "div", "od-flex"), title = el(line, "span", "od-rlbl od-note", t(V.CONFLICT_LABELS[f]), { id: U.uniqueId("orbit-decisions-repair") });
        const group = el(line, "div", "od-flex orbit-decisions-repair-choices", undefined, { role: "group", "aria-labelledby": title.id });
        for (const { text, pressed, hint = "", disabled = false, pick } of choices) {
          const node = kit.button(group, { label: text, size: "small", pressed, disabled: disabled || !writable, onClick: () => { pick(); this.refresh(); } });
          if (hint) node.title = hint;
        }
        const full = choices.find(c => c.pressed)?.full;
        if (full) el(el(box, "div", "od-cfl"), "pre", "", full);
      };
      const optionIds = V.optionIds(v), labels = optionIds.map(id => plainLabel(optionLabel(v, id)));
      const label = (f, x) => {
        if (f === "status") return { text: t(x === "closed" ? "Closed" : "Voting") };
        if (f === "closesAt") return { text: x ? dateLabel(x) : t("No deadline") };
        if (!x) return { text: t(multiple ? "final counts" : "No result") };
        const full = optionLabel(v, x), text = plainLabel(full), number = optionIds.indexOf(x) + 1;
        if (text && !text.endsWith("…") && labels.indexOf(text) === labels.lastIndexOf(text)) return { text };
        return { text: `${text} · ${t("Option {number}", { number })}`, hint: full, full };
      };
      const choose = (f, list, disabled = false) => row(f, list.map(x => ({ ...label(f, x), pressed: kept[f] === x, disabled, pick: () => { draft.chosen[f] = x; if (f === "status") delete draft.chosen.outcome; } })));
      const quorums = () => row("quorum", quorum.choices.map(({ value, reached }) => ({
        text: this.versionText("quorum", value, api).short, pressed: quorum.value === value, disabled: !reached, pick: () => { draft.picks.quorum = value; },
        hint: (versions.quorum || []).filter(e => e.value === value).map(e => `${personName(api, e.by || e.actor)} · ${dateLabel(e.at)}`)[0] || "",
      })));
      for (const f of Object.keys(versions)) {
        if (f === "quorum") quorums();
        else {
          const choices = this.versionChoices(f, versions[f], api);
          if (f === "taskId" && plan.unlink) choices.push({ value: "", text: t("Remove task link") });
          row(f, choices.map(({ value, ...c }) => ({
            ...c, disabled: f === "taskId" && plan.missingTasks.includes(value), pressed: V.stable(picks[f]) === V.stable(value), pick: () => { draft.picks[f] = value; },
          })));
        }
      }
      if (!versions.quorum && quorum.choices.length) quorums();
      if (plan.asked) { choose("status", ["open", "closed"]); if (plan.outcomes.length > 1 || !multiple) choose("outcome", plan.outcomes, kept.status !== "closed"); }
      if (has(d.conflicts, "closesAt")) choose("closesAt", plan.deadlines);
      if (waits) warn("Its deadline has passed, so the votes decide: {result}", { result: waits });
      if (plan.fromVotes) {
        const state = proposal.status !== "closed" ? [t("Voting"), ...(proposal.closesAt ? [t("Closes {date}", { date: dateLabel(proposal.closesAt) })] : [])]
          : multiple || proposal.outcome ? [t("Closed"), label("outcome", proposal.outcome).text] : [t("No result")];
        el(box, "p", "od-note", t("From the votes: {state}", { state: state.join(" · ") }));
      }
      const actions = el(box, "div", "od-flex");
      if (plan.fromVotes) {
        const recompute = kb(actions, "Recompute from the votes", () => { draft.chosen = {}; this.refresh(); }, "qs", "refresh-cw");
        recompute.disabled = !writable || Object.keys(proposal).every(f => kept[f] === proposal[f]);
      }
      spacer(actions);
      const resolve = kb(actions, "Resolve conflicts", () => this.act(resolve, () => this.resolveConflict()), "ps", "", "resolve-conflicts");
      resolve.disabled = !writable || !plan.ready;
    }, true);
  }

  async resolveConflict() {
    const d = this.lastDecision, { mine } = this, plan = mine?.repair?.plan;
    if (!d || !plan || this.busy || !V.repairable(d)) return;
    P.must(plan.ready, "Choose a result for a closed vote.");
    await this.withBusy(async () => {
      await this.plugin.repairVote(this.id, { expectedHeads: d.heads, actor: this.actor, patch: plan.patch, proposal: plan.proposal });
      mine.repair = null;
      this.say("Conflict resolved.");
    });
  }

  renderAdminHint(v, api, writable) {
    const show = !!this.asAdmin && writable && !this.review;
    this.adminHint.hidden = !show;
    if (!show) return;
    const text = t(this.editing || this.editingContext ? "You are changing {name}'s decision as an admin." : "As an admin, you can change {name}'s decision.", { name: personName(api, v.owner) });
    if (this.adminHint.textContent !== text) this.adminHint.textContent = text;
  }
}

function mountDecisionDetail(containerEl, plugin, id, { sourcePath = "", close = null, discussion = false, ballot = false, commentId = "", embedded = true, editDraft = null } = {}) {
  containerEl.classList.add("orbit-decisions-dialog");
  if (embedded) containerEl.classList.add("orbit-decisions-modal", "is-embedded");
  const child = new DecisionRenderChild(containerEl, plugin, id, sourcePath, { close, embedded });
  child.takeDrafts(editDraft);
  child.load();
  const cid = typeof commentId === "string" ? commentId : "";
  if (cid) child.focusComment?.(cid);
  else if (discussion) child.discussionCleanup?.open?.({ scroll: true });
  if (ballot && !cid) child.focusBallot?.();
  const destroy = () => { child.unload(); containerEl.replaceChildren(); };
  return {
    child,
    editDraft: () => child.unsavedDrafts(),
    focusComment: target => child.focusComment?.(target),
    focusBallot: () => child.focusBallot?.(),
    runPrimary: () => child.runPrimary?.(),
    refresh: () => child.refresh?.(),
    destroy,
    leave: async () => {
      const drafts = child.unsavedDrafts();
      destroy();
      await child.written();
      const api = provider(plugin.app);
      return !api || api.get("decision", id) ? VoteDraft.unsavedOf(drafts) : null;
    },
  };
}

class DecisionModal extends Modal {
  constructor(plugin, id, { discussion = false, ballot = false, commentId = "", editDraft = null } = {}) {
    super(plugin.app);
    Object.assign(this, { plugin, id, discussion, ballot, editDraft, commentId: typeof commentId === "string" ? commentId : "" });
  }

  onOpen() {
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "mod-wide", "orbit-decisions-modal", "orbit-decisions-reader-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    const handle = this.pane = mountDecisionDetail(this.contentEl, this.plugin, this.id, {
      close: () => this.close(), discussion: this.discussion, ballot: this.ballot, commentId: this.commentId, editDraft: this.editDraft, embedded: false,
    });
    this.child = handle.child;
    if (this.child.titleId) this.modalEl.setAttribute("aria-labelledby", this.child.titleId);
    this.scope?.register?.(["Mod"], "Enter", () => { this.child?.runPrimary?.(); return false; });
  }

  onClose() {
    const { plugin, id } = this, author = this.child?.actor;
    plugin.modals.delete(this);
    void this.pane?.leave().then(editDraft => { if (editDraft) plugin.offerDraft(this.contentEl, [author], () => plugin.openDecision(id, { editDraft })); });
  }
}

module.exports = { DecisionRenderChild, DecisionModal, mountDecisionDetail };
