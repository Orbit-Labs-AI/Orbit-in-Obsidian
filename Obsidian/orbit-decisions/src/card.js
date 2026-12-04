"use strict";

const { MarkdownRenderChild } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../orbit-core/runtime/schedule");
const { createLoadState, isSettledPhase } = require("../../orbit-core/ui/load-state");
const { loadSurface } = require("../../orbit-core/ui/loading");
const { journalListing, decisionRecords } = require("../../orbit-core/collab/trajectory");
const { boundDecision } = require("../../orbit-core/collab/notification-links");
const { HELD_VOTE_TEXT } = require("../../orbit-core/collab/decisions-tally");
const U = require("./ui");
const V = require("./vote-view");
const { provider } = require("./providers");

const { el, kb, chip, setChip, clearMarkdown, renderMarkdown } = U;

function decisionChip(record, api) {
  const s = record?.archived ? { label: "Archived", tone: "gray" } : V.stateLabel(V.voteState(api, record));
  return { text: t(s.label), tone: s.tone };
}

class DecisionCardChild extends MarkdownRenderChild {
  constructor(containerEl, plugin, id, sourcePath = "") {
    super(containerEl);
    Object.assign(this, { plugin, id, sourcePath, discussionDrafts: new Map(), alive: false, linkedFrom: new Set(), cold: null });
  }

  get app() { return this.plugin.app; }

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
    const other = key.slice(9), api = provider(this.app);
    if (this.linkedFrom.has(other)) return true;
    if (!api || V.coldDecision(api, other)) return false;
    try { return !!api.get("decision", other)?.values?.links?.some(l => l?.kind === "decision" && l.target === this.id); }
    catch { return true; }
  }

  incoming(api) {
    const entries = V.linksTo(journalListing(api, "decision"), this.id);
    this.linkedFrom = new Set(entries.map(e => e.record.id));
    return entries;
  }

  coldPhase() { return this.cold ? this.cold.state.snapshot.phase : ""; }

  cardKey() {
    const api = provider(this.app);
    if (!api) return null;
    try {
      const raw = api.get("decision", this.id), rec = V.effective(this.app, raw) || raw, team = V.teamOf(api), vote = rec ? V.voteState(api, rec) : null;
      const sup = this.incoming(api).filter(e => e.relation === "supersedes").map(e => [e.record.id, e.record.values?.title]);
      const names = rec?.archived ? V.archivedText(api, rec.archived) : rec ? V.stateNote(vote, api, rec)?.text || "" : "";
      return JSON.stringify([
        language(), api.getActor(), api.errors().length, team.decisionFormat, team.tieBreaker,
        raw?.heads || null, rec?.archived || null, names, Object.keys(rec?.conflicts || {}),
        rec?.tiebreak || null, raw ? boundDecision(this.app, raw) : null,
        vote ? [vote.phase, !!vote.counting, vote.waiting || "", vote.deadline || "", vote.extensions || 0, vote.outcome || ""] : null,
        decisionRecords(api, "ballot", this.id).map(b => [b.id, b.heads]), sup, V.coldDecision(api, this.id), this.coldPhase(),
      ]);
    } catch { return null; }
  }

  update() {
    if (!this.alive) return;
    const key = this.cardKey();
    if (key === null || key !== this.cardKeyShown) this.refresh(key);
  }

  buildShell() {
    this.shellLanguage = language();
    this.titleId ||= U.uniqueId("orbit-decision-title");
    this.root = el(this.containerEl, "section", "orbit-ui-card orbit-decisions-card", undefined, { "aria-labelledby": this.titleId });
    const header = el(this.root, "div", "orbit-ui-card-header");
    this.statusEl = chip(header, "", "gray");
    const head = el(header, "div", "orbit-ui-card-heading");
    this.titleEl = el(head, "div", "orbit-ui-card-title od-title", t("Loading decision"), { id: this.titleId, role: "heading", "aria-level": "3" });
    this.metaEl = el(head, "div", "orbit-ui-meta");
    this.headerActions = el(header, "div", "orbit-ui-card-actions");
    const footer = el(this.root, "div", "orbit-decisions-card-footer od-flex");
    this.voteButton = kb(footer, "Vote", () => this.open({ ballot: true }), "ps", "vote", "vote");
    this.detailsButton = kb(footer, "Open details", () => this.open(), "qs", "panel-right-open", "details");
    this.missingEl = el(this.containerEl, "p", "orbit-decisions-missing", "", { hidden: true });
    this.coldEl = el(this.containerEl, "div", "", undefined, { hidden: true });
    this.discussionEl = el(this.containerEl, "section", "orbit-decisions-discussion");
    this.mountDiscussion(true);
  }

  open(opts = {}) { return this.plugin.guard(() => this.plugin.openDecision(this.id, opts)); }
  mountDiscussion(force = false) { U.mountDiscussion(this, { force }); }
  closeDiscussion() { this.discussionCleanup?.(); this.discussionCleanup = null; }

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
    if (api && !api.errors().length && V.coldDecision(api, this.id)) {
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
    this.missingEl.textContent = t(
      !api ? "Enable Orbit Identity to show this decision."
        : api.errors().length ? "Decision unavailable"
        : held ? (held.hold === "newer" ? "A newer Orbit build changed this decision. Update Orbit to show it." : "This decision cannot be read on this device. A maintainer can find it in Rebuild caches and clean up.")
        : "This decision was deleted.",
    );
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
    const api = provider(this.app);
    let d = null;
    try { d = V.effective(this.app, api?.get("decision", this.id)) || null; } catch {}
    this.root.hidden = this.discussionEl.hidden = !d;
    if (!d) { this.showMissing(api); return; }
    this.endColdLoad();
    this.missingEl.hidden = true;
    const v = d.values, archived = !!d.archived, vote = V.voteState(api, d);
    const shown = V.shownValues(v, vote), tally = !V.hasConflicts(d) ? vote?.tally || null : null;
    const st = archived ? { state: "archived", label: "Archived", tone: "gray" } : V.stateLabel(vote);
    renderMarkdown(this, this.titleEl, v.title || t("Decision"), this.app, this.sourcePath);
    setChip(this.statusEl, t(st.label), st.tone);
    this.statusEl.dataset.state = this.root.dataset.state = st.state;
    this.root.dataset.archived = this.discussionEl.dataset.archived = String(archived);
    this.root.classList.toggle("is-muted", shown.status === "closed" || archived);
    this.metaEl.replaceChildren();
    if (archived) el(this.metaEl, "span", "", V.archivedText(api, d.archived));
    const note = archived ? null : V.stateNote(vote, api, d);
    if (note) chip(this.metaEl, note.text, note.tone);
    else if (vote?.deadline && ["draft", "voting", "ended"].includes(vote.phase)) {
      el(this.metaEl, "span", "", t(vote.phase === "ended" ? "Ended {date}" : "Closes {date}", { date: V.dateLabel(vote.deadline) }));
    }
    if (tally && shown.status !== "draft") {
      el(this.metaEl, "span", "", V.voteCountText(v, tally));
      if (tally.held > 0) el(this.metaEl, "span", "", t(HELD_VOTE_TEXT));
    }
    if (shown.status === "closed" && shown.outcome) chip(this.metaEl, t("Outcome: {label}", { label: V.outcomeLabel(v, shown.outcome) }), "green");
    else if (shown.status === "closed" && v.mode === "multiple" && tally) chip(this.metaEl, t("Result: {counts}", { counts: V.countsLine(v, tally) }), "green");
    else if (vote?.phase === "voting" && tally && V.voteResult(v, tally).tied?.length) chip(this.metaEl, t("Tied"), "orange");
    const sup = this.incoming(api).find(e => e.relation === "supersedes");
    if (sup) el(this.metaEl, "span", "", t("Superseded by {title}", { title: V.plainLabel(sup.record.values?.title || t("Untitled decision"), 60) }));
    const prio = V.priorityOf(v);
    if (prio !== "none" && shown.status !== "closed") chip(this.metaEl, t(V.PRIORITY_LABELS[prio]), V.PRIORITY_TONES[prio]);
    const actor = api.getActor(), own = actor ? api.get("ballot", `${this.id}--${actor}`) : null, voted = !!own && !own.values.withdrawn;
    this.voteButton.hidden = !(!archived && tally && vote?.phase === "voting" && !vote.counting && actor && !api.errors().length && (!v.eligible?.length || v.eligible.includes(actor)));
    const recheck = !!(actor && tally && ((tally.void || []).some(e => e.actor === actor) || (tally.ballots || []).some(b => b.actor === actor && b.preEdit)));
    U.setLabel(this.voteButton, t(recheck ? "Check your vote" : voted ? "Change vote" : "Vote"));
    this.voteButton.classList.toggle("mod-primary", !voted || recheck);
    this.mountDiscussion();
    if (this.threadArchived !== undefined && this.threadArchived !== archived) this.discussionCleanup?.refresh?.();
    this.threadArchived = archived;
    clearTimeout(this.deadlineTimer);
    const delay = V.nextDeadlineDelay(vote);
    if (Number.isFinite(delay)) this.deadlineTimer = setTimeout(() => this.refresh(), delay);
  }
}

module.exports = { decisionChip, DecisionCardChild };
