"use strict";

const { MarkdownRenderChild } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../orbit-core/runtime/schedule");
const { createLoadState, isSettledPhase } = require("../../orbit-core/ui/load-state");
const { loadSurface } = require("../../orbit-core/ui/loading");
const { journalListing, decisionRecords } = require("../../orbit-core/collab/trajectory");
const { boundDecision } = require("../../orbit-core/collab/notification-links");
const { HELD_VOTE_TEXT } = require("../../orbit-core/collab/decisions-tally");
const { voteResult, GRACE_MS } = require("./results");
const { linksTo } = require("./editing");
const { element, kitButton, setLabel, chip, uniqueId, clearMarkdown, renderMarkdown } = require("./ui");
const { PRIORITY_LABELS, PRIORITY_TONES, priorityOf, hasConflicts, teamOf, dateLabel, voteState, stateLabel, stateNote, shownValues, coldDecision, countsLine, plainLabel, archivedText, effective } = require("./vote-view");
const { provider, commentsApi } = require("./providers");

const OLDER_HISTORY_FAILED = "This decision's older history could not be loaded.";
const DEADLINE_REFRESH_DELAY_MS = 25;
const MAX_TIMER_MS = 2147483647;
const DECISION_KEY_PREFIX = "decision/";

function decisionChip(record, api) {
  const state = record?.archived ? { label: "Archived", tone: "gray" } : stateLabel(voteState(api, record));
  return { text: t(state.label), tone: state.tone };
}

class DecisionCardChild extends MarkdownRenderChild {
  constructor(containerEl, plugin, id, sourcePath = "") {
    super(containerEl);
    this.plugin = plugin;
    this.id = id;
    this.sourcePath = sourcePath;
    this.discussionDrafts = new Map();
    this.alive = false;
    this.linkedFrom = new Set();
    this.cold = null;
  }

  onload() {
    this.alive = true;
    this.plugin.renderers.add(this);
    this.register(() => {
      this.alive = false;
      this.plugin.renderers.delete(this);
      clearTimeout(this.deadlineTimer);
      this.endColdLoad();
      this.closeDiscussion();
      clearMarkdown(this, this.root);
      for (const node of [this.root, this.missingEl, this.coldEl, this.discussionEl]) node?.remove();
    });
    this.buildShell();
    const soon = this.refreshSoon = frameBatched(() => this.update(), () => this.root?.ownerDocument?.defaultView);
    this.register(() => soon.cancel());
    this.refresh();
  }

  recordsChanged(keys) {
    if (!this.alive) return;
    if (!Array.isArray(keys) || keys.some(key => this.concerns(key))) this.refreshSoon();
  }

  concerns(key) {
    if (typeof key !== "string") return true;
    if (key === `${DECISION_KEY_PREFIX}${this.id}` || key.startsWith(`ballot/${this.id}--`)) return true;
    if (!key.startsWith(DECISION_KEY_PREFIX)) return false;
    const other = key.slice(DECISION_KEY_PREFIX.length);
    if (this.linkedFrom.has(other)) return true;
    const api = provider(this.plugin.app);
    if (!api || coldDecision(api, other)) return false;
    let record = null;
    try { record = api.get("decision", other) || null; } catch { return true; }
    return Array.isArray(record?.values?.links) && record.values.links.some(link => link?.kind === "decision" && link.target === this.id);
  }

  incoming(api) {
    const entries = linksTo(journalListing(api, "decision"), this.id);
    this.linkedFrom = new Set(entries.map(entry => entry.record.id));
    return entries;
  }

  cardKey() {
    const app = this.plugin.app, api = provider(app);
    if (!api) return null;
    try {
      const raw = api.get("decision", this.id), record = effective(app, raw) || raw, team = teamOf(api);
      const vote = record ? voteState(api, record) : null;
      const superseded = this.incoming(api).filter(entry => entry.relation === "supersedes").map(entry => [entry.record.id, entry.record.values?.title]);
      const names = record?.archived ? archivedText(api, record.archived) : record ? stateNote(vote, api, record)?.text || "" : "";
      return JSON.stringify([language(), api.getActor(), api.errors().length, team.decisionFormat, team.tieBreaker, raw?.heads || null, record?.archived || null, names,
        Object.keys(record?.conflicts || {}), record?.tiebreak || null, raw ? boundDecision(app, raw) : null,
        vote ? [vote.phase, Boolean(vote.counting), vote.waiting || "", vote.deadline || "", vote.extensions || 0, vote.outcome || ""] : null,
        decisionRecords(api, "ballot", this.id).map(ballot => [ballot.id, ballot.heads]), superseded, coldDecision(api, this.id), this.coldPhase()]);
    } catch { return null; }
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
    this.voteButton.dataset.action = "vote";
    this.detailsButton.dataset.action = "details";
    this.missingEl = element(this.containerEl, "p", "", "orbit-decisions-missing");
    this.missingEl.hidden = true;
    this.coldEl = element(this.containerEl, "div", undefined, "orbit-decisions-card-loading");
    this.coldEl.hidden = true;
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

  followThread(archived) {
    if (this.threadArchived !== undefined && this.threadArchived !== archived) this.discussionCleanup?.refresh?.();
    this.threadArchived = archived;
  }

  coldPhase() {
    return this.cold ? this.cold.state.snapshot.phase : "";
  }

  showColdLoad() {
    this.missingEl.hidden = true;
    this.coldEl.hidden = false;
    if (this.cold) return;
    const surface = loadSurface(this.coldEl, { skeleton: { shape: "text", count: 2 }, label: t("Loading decision"), retry: () => this.loadCold({ retry: true }) });
    const state = createLoadState({ onChange: snapshot => this.coldChanged(snapshot) });
    this.cold = { surface, state };
    this.loadCold();
  }

  loadCold({ retry = false } = {}) {
    const cold = this.cold;
    if (!cold) return;
    void cold.state.request(async () => {
      const warm = await this.plugin.warmDecision(this.id, { retry });
      if (warm !== true) throw new Error(OLDER_HISTORY_FAILED);
      return warm;
    });
  }

  coldChanged(snapshot) {
    if (!this.cold) return;
    this.cold.surface.update(snapshot);
    if (isSettledPhase(snapshot.phase)) this.refreshSoon?.();
  }

  endColdLoad() {
    const cold = this.cold;
    if (!cold) return;
    this.cold = null;
    cold.state.destroy();
    cold.surface.destroy();
    this.coldEl?.replaceChildren();
    if (this.coldEl) this.coldEl.hidden = true;
  }

  showMissing(api) {
    if (Boolean(api) && !api.errors().length && coldDecision(api, this.id)) {
      this.showColdLoad();
      return;
    }
    this.endColdLoad();
    this.missingEl.hidden = false;
    const held = api && typeof api.held === "function" ? api.held("decision", this.id) : null;
    this.missingEl.textContent = t(!api ? "Enable Orbit Identity to show this decision." : api.errors().length ? "Decision unavailable"
      : held ? (held.hold === "newer" ? "A newer Orbit build changed this decision. Update Orbit to show it." : "This decision cannot be read on this device. A maintainer can find it in Rebuild caches and clean up.")
        : "This decision was deleted.");
  }

  refresh(key = this.cardKey()) {
    if (!this.alive) return;
    this.cardKeyShown = key;
    if (this.shellLanguage !== language()) {
      this.endColdLoad();
      this.closeDiscussion();
      clearMarkdown(this, this.root);
      for (const node of [this.root, this.missingEl, this.coldEl, this.discussionEl]) node.remove();
      this.buildShell();
    }
    const app = this.plugin.app, api = provider(app);
    let decision = null;
    try { decision = effective(app, api?.get("decision", this.id)) || null; } catch { decision = null; }
    this.root.hidden = this.discussionEl.hidden = !decision;
    if (!decision) {
      this.showMissing(api);
      return;
    }
    this.endColdLoad();
    this.missingEl.hidden = true;
    const values = decision.values, conflict = hasConflicts(decision), archived = Boolean(decision.archived);
    const vote = voteState(api, decision), shown = shownValues(values, vote), tally = !conflict ? vote?.tally || null : null;
    const state = archived ? { state: "archived", label: "Archived", tone: "gray" } : stateLabel(vote);
    renderMarkdown(this, this.titleEl, values.title || t("Decision"), app, this.sourcePath);
    this.statusEl.textContent = t(state.label);
    this.statusEl.dataset.tone = state.tone;
    this.statusEl.dataset.state = state.state;
    this.root.dataset.state = state.state;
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
      if (tally.held > 0) element(this.metaEl, "span", t(HELD_VOTE_TEXT), "orbit-decisions-held-note");
    }
    if (shown.status === "closed" && shown.outcome) {
      const label = values.options?.find(item => item.id === shown.outcome)?.label || t(shown.outcome === "other" ? "Other" : "Unavailable outcome");
      chip(this.metaEl, t("Outcome: {label}", { label }), "green");
    } else if (shown.status === "closed" && values.mode === "multiple" && tally) {
      chip(this.metaEl, t("Result: {counts}", { counts: countsLine(values, tally) }), "green");
    } else if (vote?.phase === "voting" && tally && voteResult(values, tally).tied?.length) chip(this.metaEl, t("Tied"), "orange");
    const superseded = this.incoming(api).find(entry => entry.relation === "supersedes");
    if (superseded) element(this.metaEl, "span", t("Superseded by {title}", { title: plainLabel(superseded.record.values?.title || t("Untitled decision"), 60) }), "orbit-decisions-superseded-note");
    const priority = priorityOf(values);
    if (priority !== "none" && shown.status !== "closed") chip(this.metaEl, t(PRIORITY_LABELS[priority]), PRIORITY_TONES[priority]);
    const actor = api.getActor(), own = actor ? api.get("ballot", `${this.id}--${actor}`) : null;
    const canVote = !archived && Boolean(tally) && vote?.phase === "voting" && !vote.counting && Boolean(actor) && !api.errors().length && (!values.eligible?.length || values.eligible.includes(actor));
    this.voteButton.hidden = !canVote;
    const voted = Boolean(own) && !own.values.withdrawn;
    const recheck = Boolean(actor) && Boolean(tally) && ((tally.void || []).some(entry => entry.actor === actor) || (tally.ballots || []).some(ballot => ballot.actor === actor && ballot.preEdit));
    setLabel(this.voteButton, t(recheck ? "Check your vote" : voted ? "Change vote" : "Vote"));
    this.voteButton.classList.toggle("mod-primary", !voted || recheck);
    this.mountDiscussion();
    this.followThread(archived);
    clearTimeout(this.deadlineTimer);
    const remaining = Date.parse(vote?.deadline || "") + (vote?.counting ? GRACE_MS : 0) - Date.now();
    if (vote?.phase === "voting" && remaining > 0) this.deadlineTimer = setTimeout(() => this.refresh(), Math.min(remaining + DEADLINE_REFRESH_DELAY_MS, MAX_TIMER_MS));
  }
}

module.exports = { decisionChip, DecisionCardChild, OLDER_HISTORY_FAILED };
