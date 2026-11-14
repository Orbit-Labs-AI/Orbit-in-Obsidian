"use strict";

// The decision block inside a note: a compact card, and a linked decision's state as a chip.
const { MarkdownRenderChild } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../orbit-core/runtime/schedule");
const { journalListing, decisionRecords } = require("../../orbit-core/collab/trajectory");
const { voteResult, GRACE_MS } = require("./results");
const { linksTo } = require("./editing");
const { boundDecision } = require("../../orbit-core/collab/notification-links");
const { element, kitButton, setLabel, chip, uniqueId, clearMarkdown, renderMarkdown } = require("./ui");
const { PRIORITY_LABELS, PRIORITY_TONES, priorityOf, hasConflicts, teamOf, dateLabel, voteState, stateLabel, stateNote, shownValues, coldDecision, countsLine, plainLabel, archivedText, effective } = require("./vote-view");
const { provider, commentsApi } = require("./providers");

// A linked decision's state as a chip, from its computed state: Draft, Voting, Closed (also ended at its deadline),
// Conflict or Archived.
function decisionChip(record, api) {
  const state = record?.archived ? { label: "Archived", tone: "gray" } : stateLabel(voteState(api, record));
  return { text: t(state.label), tone: state.tone };
}

// The decision block inside a note: a compact card (status, question, counts, Vote and Open details). A decision that
// no longer exists leaves one muted line.
class DecisionCardChild extends MarkdownRenderChild {
  constructor(containerEl, plugin, id, sourcePath = "") {
    super(containerEl);
    this.plugin = plugin;
    this.id = id;
    this.sourcePath = sourcePath;
    this.discussionDrafts = new Map();
    this.alive = false;
  }

  onload() {
    this.alive = true;
    this.plugin.renderers.add(this);
    this.register(() => {
      this.alive = false;
      this.plugin.renderers.delete(this);
      clearTimeout(this.deadlineTimer);
      this.closeDiscussion();
      clearMarkdown(this, this.root);
      for (const node of [this.root, this.missingEl, this.discussionEl]) node?.remove();
    });
    this.buildShell();
    // One change fires several events: the card checks once per frame whether anything it shows changed (cardKey), so a
    // save of any note no longer redraws every card. Names and the language redraw it whatever the key says.
    const soon = this.refreshSoon = frameBatched(() => this.update(), () => this.root?.ownerDocument?.defaultView);
    this.register(() => soon.cancel());
    for (const event of ["orbit-collab:changed", "orbit-workspace:changed", "orbit-identity:lifecycle"]) this.registerEvent(this.plugin.app.workspace.on(event, soon));
    for (const event of ["orbit-identity:changed", "orbit-language:changed"]) this.registerEvent(this.plugin.app.workspace.on(event, () => { this.cardKeyShown = null; soon(); }));
    this.refresh();
  }

  // What the card shows, as one string: the decision's and its ballots' heads, the derived archive, the decisions that
  // supersede it, the reader, the team's vote settings and the language (null when it cannot tell: always redraw).
  cardKey() {
    const app = this.plugin.app, api = provider(app);
    if (!api) return null;
    try {
      const raw = api.get("decision", this.id), record = effective(app, raw) || raw, team = teamOf(api);
      const vote = record ? voteState(api, record) : null;
      const superseded = linksTo(journalListing(api, "decision"), this.id).filter(entry => entry.relation === "supersedes").map(entry => [entry.record.id, entry.record.values?.title]);
      return JSON.stringify([language(), api.getActor(), api.errors().length, team.decisionFormat, team.tieBreaker, raw?.heads || null, record?.archived || null,
        Object.keys(record?.conflicts || {}), record?.tiebreak || null, raw ? boundDecision(app, raw) : null,
        vote ? [vote.phase, Boolean(vote.counting), vote.waiting || "", vote.deadline || "", vote.extensions || 0, vote.outcome || ""] : null,
        decisionRecords(api, "ballot", this.id).map(ballot => [ballot.id, ballot.heads]), superseded, coldDecision(api, this.id), this.plugin.warmErrors?.get?.(this.id) || ""]);
    } catch (_) { return null; }
  }

  update() {
    if (!this.alive) return;
    const key = this.cardKey();
    if (key !== null && key === this.cardKeyShown) return;
    this.refresh(key);
  }

  buildShell() {
    this.shellLanguage = language();
    this.titleId ||= uniqueId("orbit-decision-title");
    this.root = element(this.containerEl, "section", undefined, "orbit-ui-card orbit-decisions-card");
    this.root.setAttribute("aria-labelledby", this.titleId);
    const header = element(this.root, "div", undefined, "orbit-ui-card-header");
    this.statusEl = chip(header, "", "gray", "orbit-decisions-status");
    const heading = element(header, "div", undefined, "orbit-ui-card-heading");
    this.titleEl = element(heading, "div", t("Loading decision"), "orbit-ui-card-title orbit-decisions-question");
    this.titleEl.id = this.titleId;
    this.titleEl.setAttribute("role", "heading");
    this.titleEl.setAttribute("aria-level", "3");
    this.metaEl = element(heading, "div", undefined, "orbit-ui-meta orbit-decisions-card-meta");
    this.headerActions = element(header, "div", undefined, "orbit-ui-card-actions");
    const footer = element(this.root, "div", undefined, "orbit-decisions-card-footer");
    this.voteButton = kitButton(footer, "Vote", () => this.open({ ballot: true }), { icon: "vote", mods: ["primary", "small"] });
    this.detailsButton = kitButton(footer, "Open details", () => this.open(), { icon: "panel-right-open", mods: ["quiet", "small"] });
    // Stable hooks for tests and the guide's screenshots, independent of the visible text.
    this.voteButton.dataset.action = "vote"; this.detailsButton.dataset.action = "details";
    this.missingEl = element(this.containerEl, "p", "", "orbit-decisions-missing");
    this.missingEl.hidden = true;
    // The thread and composer open inline, directly under the card.
    this.discussionEl = element(this.containerEl, "section", undefined, "orbit-decisions-discussion");
    this.mountDiscussion(true);
  }

  open(options = {}) {
    return this.plugin.guard(() => this.plugin.openDecision(this.id, options));
  }

  mountDiscussion(force = false) {
    if (!this.discussionEl) return;
    const api = commentsApi(this.plugin.app);
    if (!force && api === this.discussionApi) return;
    this.closeDiscussion();
    this.discussionEl.replaceChildren();
    this.discussionApi = api;
    if (!api) return;
    this.discussionCleanup = api.renderDiscussion(this.discussionEl, {
      app: this.plugin.app, owner: this, topicKind: "decision", topicId: this.id,
      sourcePath: this.sourcePath, drafts: this.discussionDrafts, notify: () => this.refreshSoon?.(),
    });
    if (this.discussionCleanup?.toggle) this.headerActions.appendChild(this.discussionCleanup.toggle);
  }

  closeDiscussion() {
    this.discussionCleanup?.();
    this.discussionCleanup = null;
  }

  // As in the dialog: the thread hears of an archive by derivation only from here.
  followThread(archived) {
    if (this.threadArchived !== undefined && this.threadArchived !== archived) this.discussionCleanup?.refresh?.();
    this.threadArchived = archived;
  }

  refresh(key = this.cardKey()) {
    if (!this.alive) return;
    this.cardKeyShown = key;
    if (this.shellLanguage !== language()) {
      this.closeDiscussion();
      clearMarkdown(this, this.root);
      for (const node of [this.root, this.missingEl, this.discussionEl]) node.remove();
      this.buildShell();
    }
    const app = this.plugin.app, api = provider(app);
    let decision = null;
    try { decision = effective(app, api?.get("decision", this.id)) || null; } catch (_) { decision = null; }
    this.root.hidden = this.discussionEl.hidden = !decision;
    this.missingEl.hidden = Boolean(decision);
    if (!decision) {
      // A settled decision in a history pack loads in the background; the change event renders it.
      const cold = Boolean(api) && !api.errors().length && coldDecision(api, this.id), warmError = cold ? this.plugin.warmErrors?.get?.(this.id) : "";
      if (cold && !warmError) this.plugin.warmDecision?.(this.id);
      this.missingEl.classList.toggle("is-loading", cold && !warmError);
      this.missingEl.textContent = warmError ? t("This decision's older history could not be loaded: {message}", { message: warmError })
        : t(!api ? "Enable Orbit Identity to show this decision." : api.errors().length ? "Decision unavailable" : cold ? "Loading decision" : "This decision was deleted.");
      return;
    }
    const values = decision.values, conflict = hasConflicts(decision), archived = Boolean(decision.archived);
    // The vote as every device computes it now: a vote past its effective deadline reads as closed, with its result.
    const vote = voteState(api, decision), shown = shownValues(values, vote), tally = !conflict ? vote?.tally || null : null;
    const state = archived ? { state: "archived", label: "Archived", tone: "gray" } : stateLabel(vote);
    renderMarkdown(this, this.titleEl, values.title || t("Decision"), app, this.sourcePath);
    this.statusEl.textContent = t(state.label);
    this.statusEl.dataset.tone = state.tone;
    this.statusEl.dataset.state = state.state;
    this.root.dataset.state = state.state;
    // An archived decision reads like the dialog: results and the thread stay, without vote or comment controls.
    this.root.dataset.archived = this.discussionEl.dataset.archived = String(archived);
    this.root.classList.toggle("is-muted", shown.status === "closed" || archived);
    this.metaEl.replaceChildren();
    if (archived) element(this.metaEl, "span", archivedText(api, decision.archived), "orbit-decisions-archived-note");
    const note = archived ? null : stateNote(vote, api, decision);
    if (note) chip(this.metaEl, note.text, note.tone);
    else if (vote?.deadline && ["draft", "voting", "ended"].includes(vote.phase)) element(this.metaEl, "span", t(vote.phase === "ended" ? "Ended {date}" : "Closes {date}", { date: dateLabel(vote.deadline) }));
    if (tally && shown.status !== "draft") {
      const total = values.eligible?.length || 0;
      element(this.metaEl, "span", total ? t("{count} of {total} voted", { count: tally.voters, total }) : t("{count} voted", { count: tally.voters }));
    }
    if (shown.status === "closed" && shown.outcome) {
      const label = values.options?.find(item => item.id === shown.outcome)?.label || t(shown.outcome === "other" ? "Other" : "Unavailable outcome");
      chip(this.metaEl, t("Outcome: {label}", { label }), "green");
    } else if (shown.status === "closed" && values.mode === "multiple" && tally) {
      // A multiple-choice vote's result is its final counts.
      chip(this.metaEl, t("Result: {counts}", { counts: countsLine(values, tally) }), "green");
    } else if (vote?.phase === "voting" && tally && voteResult(values, tally).tied?.length) chip(this.metaEl, t("Tied"), "orange");
    // A newer decision supersedes this one (decision format 2).
    const superseded = linksTo(journalListing(api, "decision"), this.id).find(entry => entry.relation === "supersedes");
    if (superseded) element(this.metaEl, "span", t("Superseded by {title}", { title: plainLabel(superseded.record.values?.title || t("Untitled decision"), 60) }), "orbit-decisions-superseded-note");
    const priority = priorityOf(values);
    if (priority !== "none" && shown.status !== "closed") chip(this.metaEl, t(PRIORITY_LABELS[priority]), PRIORITY_TONES[priority]);
    const actor = api.getActor(), own = actor ? api.get("ballot", `${this.id}--${actor}`) : null;
    const canVote = !archived && Boolean(tally) && vote?.phase === "voting" && !vote.counting && Boolean(actor) && !api.errors().length && (!values.eligible?.length || values.eligible.includes(actor));
    this.voteButton.hidden = !canVote;
    // Only a vote still to cast is the card's primary action; after an edit of the vote, so is a ballot that it voids
    // or that predates it (decision format 2).
    const voted = Boolean(own) && !own.values.withdrawn;
    const recheck = Boolean(actor) && Boolean(tally) && ((tally.void || []).some(entry => entry.actor === actor) || (tally.ballots || []).some(ballot => ballot.actor === actor && ballot.preEdit));
    setLabel(this.voteButton, t(recheck ? "Check your vote" : voted ? "Change vote" : "Vote"));
    this.voteButton.classList.toggle("mod-primary", !voted || recheck);
    this.mountDiscussion();
    this.followThread(archived);
    // The card follows the vote at its effective deadline (a moved deadline is computed again then), and at the end of the
    // grace period while the votes are counted (decision format 2).
    clearTimeout(this.deadlineTimer);
    const remaining = Date.parse(vote?.deadline || "") + (vote?.counting ? GRACE_MS : 0) - Date.now();
    if (vote?.phase === "voting" && remaining > 0) this.deadlineTimer = setTimeout(() => this.refresh(), Math.min(remaining + 25, 2147483647));
  }
}

module.exports = { decisionChip, DecisionCardChild };
