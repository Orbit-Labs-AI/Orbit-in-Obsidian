"use strict";

const { MarkdownRenderChild } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../orbit-core/runtime/schedule");
const { createLoadState, isSettledPhase } = require("../../orbit-core/ui/load-state");
const { loadSurface } = require("../../orbit-core/ui/loading");
const { journalListing, decisionRecords } = require("../../orbit-core/collab/trajectory");
const { boundDecision } = require("../../orbit-core/collab/notification-links");
const { HELD_VOTE_TEXT } = require("../../orbit-core/collab/decisions-tally");
const { voteResult, nextDeadlineDelay, linksTo } = require("./results");
const { el, element, kitButton, setLabel, chip, uniqueId, mountDiscussion, clearMarkdown, renderMarkdown } = require("./ui");
const { PRIORITY_LABELS, PRIORITY_TONES, priorityOf, hasConflicts, teamOf, dateLabel, voteState, stateLabel, stateNote, shownValues, coldDecision, countsLine, plainLabel, archivedText, effective } = require("./vote-view");
const { provider } = require("./providers");

function decisionChip(record, api) {
  const s = record?.archived ? { label: "Archived", tone: "gray" } : stateLabel(voteState(api, record));
  return { text: t(s.label), tone: s.tone };
}

class DecisionCardChild extends MarkdownRenderChild {
  constructor(containerEl, plugin, id, sourcePath = "") {
    super(containerEl);
    Object.assign(this, { plugin, id, sourcePath, discussionDrafts: new Map(), alive: false, linkedFrom: new Set(), cold: null });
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
      for (const n of [this.root, this.missingEl, this.coldEl, this.discussionEl]) n?.remove();
    });
    this.buildShell();
    const soon = this.refreshSoon = frameBatched(() => this.update(), () => this.root?.ownerDocument?.defaultView);
    this.register(() => soon.cancel());
    this.refresh();
  }

  recordsChanged(keys) { if (this.alive && (!Array.isArray(keys) || keys.some(k => this.concerns(k)))) this.refreshSoon(); }

  concerns(key) {
    if (typeof key !== "string") return true;
    if (key === `decision/${this.id}` || key.startsWith(`ballot/${this.id}--`)) return true;
    if (!key.startsWith("decision/")) return false;
    const other = key.slice(9), api = provider(this.plugin.app);
    if (this.linkedFrom.has(other)) return true;
    if (!api || coldDecision(api, other)) return false;
    try { return Boolean(api.get("decision", other)?.values?.links?.some(l => l?.kind === "decision" && l.target === this.id)); } catch { return true; }
  }

  incoming(api) {
    const entries = linksTo(journalListing(api, "decision"), this.id);
    this.linkedFrom = new Set(entries.map(e => e.record.id));
    return entries;
  }

  cardKey() {
    const app = this.plugin.app, api = provider(app);
    if (!api) return null;
    try {
      const raw = api.get("decision", this.id), rec = effective(app, raw) || raw, team = teamOf(api), vote = rec ? voteState(api, rec) : null;
      const sup = this.incoming(api).filter(e => e.relation === "supersedes").map(e => [e.record.id, e.record.values?.title]);
      const names = rec?.archived ? archivedText(api, rec.archived) : rec ? stateNote(vote, api, rec)?.text || "" : "";
      return JSON.stringify([language(), api.getActor(), api.errors().length, team.decisionFormat, team.tieBreaker, raw?.heads || null, rec?.archived || null, names,
        Object.keys(rec?.conflicts || {}), rec?.tiebreak || null, raw ? boundDecision(app, raw) : null,
        vote ? [vote.phase, Boolean(vote.counting), vote.waiting || "", vote.deadline || "", vote.extensions || 0, vote.outcome || ""] : null,
        decisionRecords(api, "ballot", this.id).map(b => [b.id, b.heads]), sup, coldDecision(api, this.id), this.coldPhase()]);
    } catch { return null; }
  }

  update() { if (this.alive) { const key = this.cardKey(); if (key === null || key !== this.cardKeyShown) this.refresh(key); } }

  buildShell() {
    this.shellLanguage = language();
    this.titleId ||= uniqueId("orbit-decision-title");
    this.root = el(this.containerEl, "section", "orbit-ui-card orbit-decisions-card", undefined, { "aria-labelledby": this.titleId });
    const header = el(this.root, "div", "orbit-ui-card-header");
    this.statusEl = chip(header, "", "gray");
    const heading = el(header, "div", "orbit-ui-card-heading");
    this.titleEl = el(heading, "div", "orbit-ui-card-title od-title", t("Loading decision"), { id: this.titleId, role: "heading", "aria-level": "3" });
    this.metaEl = el(heading, "div", "orbit-ui-meta");
    this.headerActions = el(header, "div", "orbit-ui-card-actions");
    const footer = el(this.root, "div", "orbit-decisions-card-footer od-flex");
    this.voteButton = kitButton(footer, "Vote", () => this.open({ ballot: true }), { icon: "vote", mods: ["primary", "small"], actionName: "vote" });
    this.detailsButton = kitButton(footer, "Open details", () => this.open(), { icon: "panel-right-open", mods: ["quiet", "small"], actionName: "details" });
    this.missingEl = el(this.containerEl, "p", "orbit-decisions-missing", "", { hidden: true });
    this.coldEl = el(this.containerEl, "div", "", undefined, { hidden: true });
    this.discussionEl = el(this.containerEl, "section", "orbit-decisions-discussion");
    this.mountDiscussion(true);
  }

  open(options = {}) { return this.plugin.guard(() => this.plugin.openDecision(this.id, options)); }
  mountDiscussion(force = false) { mountDiscussion(this, { force }); }
  closeDiscussion() { this.discussionCleanup?.(); this.discussionCleanup = null; }
  coldPhase() { return this.cold ? this.cold.state.snapshot.phase : ""; }

  loadCold({ retry = false } = {}) {
    this.cold?.state.request(async () => {
      if (await this.plugin.warmDecision(this.id, { retry }) !== true) throw new Error("This decision's older history could not be loaded.");
      return true;
    });
  }

  endColdLoad() {
    if (!this.cold) return;
    const { state, surface } = this.cold;
    this.cold = null;
    state.destroy();
    surface.destroy();
    this.coldEl?.replaceChildren();
    if (this.coldEl) this.coldEl.hidden = true;
  }

  showMissing(api) {
    if (api && !api.errors().length && coldDecision(api, this.id)) {
      this.missingEl.hidden = true;
      this.coldEl.hidden = false;
      if (!this.cold) {
        const surface = loadSurface(this.coldEl, { skeleton: { shape: "text", count: 2 }, label: t("Loading decision"), retry: () => this.loadCold({ retry: true }) });
        const state = createLoadState({ onChange: snap => { if (!this.cold) return; this.cold.surface.update(snap); if (isSettledPhase(snap.phase)) this.refreshSoon?.(); } });
        this.cold = { surface, state };
        this.loadCold();
      }
      return;
    }
    this.endColdLoad();
    this.missingEl.hidden = false;
    const held = api?.held?.("decision", this.id) || null;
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
      for (const n of [this.root, this.missingEl, this.coldEl, this.discussionEl]) n.remove();
      this.buildShell();
    }
    const app = this.plugin.app, api = provider(app);
    let decision = null;
    try { decision = effective(app, api?.get("decision", this.id)) || null; } catch {}
    this.root.hidden = this.discussionEl.hidden = !decision;
    if (!decision) { this.showMissing(api); return; }
    this.endColdLoad();
    this.missingEl.hidden = true;
    const values = decision.values, archived = Boolean(decision.archived), vote = voteState(api, decision);
    const shown = shownValues(values, vote), tally = !hasConflicts(decision) ? vote?.tally || null : null;
    const state = archived ? { state: "archived", label: "Archived", tone: "gray" } : stateLabel(vote);
    renderMarkdown(this, this.titleEl, values.title || t("Decision"), app, this.sourcePath);
    this.statusEl.textContent = t(state.label);
    this.statusEl.dataset.tone = state.tone;
    this.statusEl.dataset.state = this.root.dataset.state = state.state;
    this.root.dataset.archived = this.discussionEl.dataset.archived = String(archived);
    this.root.classList.toggle("is-muted", shown.status === "closed" || archived);
    this.metaEl.replaceChildren();
    if (archived) element(this.metaEl, "span", archivedText(api, decision.archived));
    const note = archived ? null : stateNote(vote, api, decision);
    if (note) chip(this.metaEl, note.text, note.tone);
    else if (vote?.deadline && ["draft", "voting", "ended"].includes(vote.phase)) {
      element(this.metaEl, "span", t(vote.phase === "ended" ? "Ended {date}" : "Closes {date}", { date: dateLabel(vote.deadline) }));
    }
    if (tally && shown.status !== "draft") {
      const total = values.eligible?.length || 0;
      element(this.metaEl, "span", total ? t("{count} of {total} voted", { count: tally.voters, total }) : t("{count} voted", { count: tally.voters }));
      if (tally.held > 0) element(this.metaEl, "span", t(HELD_VOTE_TEXT));
    }
    if (shown.status === "closed" && shown.outcome) {
      chip(this.metaEl, t("Outcome: {label}", { label: values.options?.find(o => o.id === shown.outcome)?.label || t(shown.outcome === "other" ? "Other" : "Unavailable outcome") }), "green");
    } else if (shown.status === "closed" && values.mode === "multiple" && tally) chip(this.metaEl, t("Result: {counts}", { counts: countsLine(values, tally) }), "green");
    else if (vote?.phase === "voting" && tally && voteResult(values, tally).tied?.length) chip(this.metaEl, t("Tied"), "orange");
    const sup = this.incoming(api).find(e => e.relation === "supersedes");
    if (sup) element(this.metaEl, "span", t("Superseded by {title}", { title: plainLabel(sup.record.values?.title || t("Untitled decision"), 60) }));
    const prio = priorityOf(values);
    if (prio !== "none" && shown.status !== "closed") chip(this.metaEl, t(PRIORITY_LABELS[prio]), PRIORITY_TONES[prio]);
    const actor = api.getActor(), own = actor ? api.get("ballot", `${this.id}--${actor}`) : null, voted = Boolean(own) && !own.values.withdrawn;
    this.voteButton.hidden = !(!archived && tally && vote?.phase === "voting" && !vote.counting && actor && !api.errors().length && (!values.eligible?.length || values.eligible.includes(actor)));
    const recheck = Boolean(actor && tally && ((tally.void || []).some(e => e.actor === actor) || (tally.ballots || []).some(b => b.actor === actor && b.preEdit)));
    setLabel(this.voteButton, t(recheck ? "Check your vote" : voted ? "Change vote" : "Vote"));
    this.voteButton.classList.toggle("mod-primary", !voted || recheck);
    this.mountDiscussion();
    if (this.threadArchived !== undefined && this.threadArchived !== archived) this.discussionCleanup?.refresh?.();
    this.threadArchived = archived;
    clearTimeout(this.deadlineTimer);
    const delay = nextDeadlineDelay(vote);
    if (Number.isFinite(delay)) this.deadlineTimer = setTimeout(() => this.refresh(), delay);
  }
}

module.exports = { decisionChip, DecisionCardChild };
