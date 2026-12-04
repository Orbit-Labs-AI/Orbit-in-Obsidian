"use strict";

const { t, language } = require("../../../orbit-core/runtime/i18n");
const { dateField } = require("../../../orbit-core/ui/date-picker");
const { endPlan, tieBreakerOf, tiebreakReady, distinctOtherAnswers, REPAIRABLE, repairable, repairView, repairPlan, GRACE_MS } = require("../results");
const { el, element, button, kitButton, setLabel, setButtonIcon, memoRender, uniqueId, report, personName, clearMarkdown, renderMarkdown } = require("../ui");
const { END_REASONS, endRefusal } = require("../errors");
const { revision, REPAIR_LABELS, deadlineIso, localTime, localDate, dateLabel, voteState, optionLabel, plainLabel, cascadeCounts, armedText } = require("../vote-view");
const { queued, provider, withMovedLinks } = require("../providers");
const { checkTask } = require("../tasks");

class DecisionOwner {
  async setArchived(archive) {
    await this.runMutation({ guard: this.canArchive, checkConflicts: false }, async (api, decision) => {
      if (archive) await api.archive("decision", this.id, { expectedHeads: decision.heads }); else await api.unarchive("decision", this.id);
      report(this.ownerStatus, t(archive ? "Archived. Votes, results and the discussion stay readable." : "Unarchived. Voting and comments are available again."));
    });
  }

  updateOwner(values, api, unavailable, vote) {
    const owner = Boolean(this.manages);
    if (!this.ownerDraft || (!this.ownerDraft.dirty && this.ownerDraft.revision !== this.decisionRevision)) {
      this.ownerDraft = { rationale: values.rationale || "", dirty: false, revision: this.decisionRevision };
    }
    if (!this.ownerDraft.dirty) this.ownerDraft.rationale = values.rationale || "";
    if (this.rationaleInput.value !== this.ownerDraft.rationale) this.rationaleInput.value = this.ownerDraft.rationale;
    this.contextSave.disabled = !this.canManage || unavailable;
    this.rationaleInput.disabled = this.contextSave.disabled || this.busy;
    const status = values.status, phase = vote?.phase || "", frozen = this.archived || Boolean(this.review);
    const otherWaits = phase === "ended" && vote?.waiting === "owner" && Boolean(vote.result?.other);
    const plan = owner && (phase === "voting" || otherWaits) && !unavailable && !frozen
      ? endPlan(this.lastDecision, vote, { actor: this.actor, tieBreaker: tieBreakerOf(api), review: Boolean(this.review), stopTie: Boolean(this.format2), admin: Boolean(this.asAdmin) }) : null;
    if (this.choosing && plan?.code !== "choose") this.choosing = false;
    if (this.reopening && phase !== "ended" && phase !== "closed") this.reopening = false;
    const definable = owner && Boolean(this.format2) && (status === "draft" || status === "open") && !frozen && !unavailable;
    this.canEditDefinition = definable && this.canManage;
    this.editButton.hidden = !definable || this.choosing || Boolean(this.editing);
    this.editButton.disabled = !this.canManage;
    this.editHint.hidden = !(owner && !this.format2 && this.teamKnown && (status === "draft" || status === "open") && !frozen && !unavailable);
    this.editHint.textContent = this.editHint.hidden ? "" : t("Editing the question, options and voting rules turns on with decision format 2 (Orbit Identity settings → Team decisions).");
    this.renderTieChoice(values, plan);
    if (owner && api && !this.archived) {
      const cKey = typeof api.journalRevision === "function" ? `${api.journalRevision()}:${language()}` : null;
      if ((cKey === null || cKey !== this.cascadeKey) && !this.deleteButton?.classList.contains("is-armed")) {
        this.cascadeKey = cKey;
        this.renderDeleteButton(armedText(cascadeCounts(api, this.id)));
      }
    }
    this.deleteButton.hidden = !owner || this.archived;
    this.deleteButton.disabled = !this.canManage;
    this.archiveButton.hidden = !owner || typeof api?.archive !== "function" || this.choosing || Boolean(this.archivedDerived);
    setLabel(this.archiveButton, t(this.archived ? "Unarchive" : "Archive"));
    setButtonIcon(this.archiveButton, this.archived ? "archive-restore" : "archive");
    this.archiveButton.disabled = !this.canArchive || unavailable;
    const reopenable = phase === "closed" || (phase === "ended" && Boolean(this.format2)), activePhase = phase === "draft" || phase === "voting";
    this.closeButton.hidden = !owner || frozen || this.choosing || this.reopening || (!activePhase && !otherWaits && !reopenable);
    setLabel(this.closeButton, t(phase === "draft" ? "Start voting" : phase === "voting" ? "End voting" : otherWaits ? "Choose the result" : "Reopen voting"));
    this.closeButton.classList.toggle("mod-primary", activePhase || otherWaits);
    this.closeButton.classList.toggle("mod-quiet", !activePhase && !otherWaits);
    const refused = Boolean(plan) && !plan.ok && plan.code !== "choose";
    this.closeButton.disabled = !this.canManage || unavailable || refused;
    const reason = refused ? END_REASONS[plan.code] || "" : plan?.stop ? END_REASONS.tie : "";
    this.endReason.textContent = reason ? t(reason, { name: personName(api, plan?.decider) }) : "";
    this.endReason.hidden = !reason || this.closeButton.hidden;
    this.applyButton.hidden = !owner || (phase !== "ended" && phase !== "closed") || !vote?.outcome || !values.taskId || frozen;
    this.applyButton.classList.toggle("mod-primary", !this.applyButton.hidden);
    this.applyButton.disabled = !this.canManage || unavailable;
    this.updateOwnerDraftLabel();
  }

  renderChoiceSection(box, { title, help, otherAnswers = [], ids, values, onPick, disabled = false, onCancel = null }) {
    el(box, "h3", "orbit-ui-modal-section-title", title);
    el(box, "p", "orbit-ui-field-help", help);
    if (otherAnswers.length >= 2) {
      const list = el(box, "ul", "od-efl");
      for (const ans of otherAnswers) element(list, "li", ans);
    }
    const row = el(box, "div", "orbit-decisions-tie-options od-flex");
    const buttons = ids.map(id => {
      const ctrl = kitButton(row, "", () => this.act(ctrl, () => onPick(id), this.ownerStatus), { mods: ["small"] });
      ctrl.dataset.option = id;
      ctrl.labelEl.setAttribute("inert", "");
      renderMarkdown(this, ctrl.labelEl, optionLabel(values, id), this.plugin.app, this.sourcePath);
      ctrl.disabled = disabled;
      return ctrl;
    });
    if (onCancel) { el(row, "span", "orbit-ui-spacer"); kitButton(row, "Cancel", onCancel, { mods: ["quiet", "small"] }); }
    return buttons;
  }

  renderTieChoice(values, plan) {
    const show = this.choosing && plan?.code === "choose", otherAnswers = show ? (plan.otherAnswers || distinctOtherAnswers(this.vote?.tally)) : [];
    this.ownerEl.hidden = !show;
    memoRender(this, "tieKey", this.ownerEl, show ? JSON.stringify([plan.tied, Boolean(plan.other), Boolean(plan.otherConflict), otherAnswers, values.options, this.canManage, language()]) : "", box => {
      if (!show) return;
      this.tieButtons = this.renderChoiceSection(box, {
        title: t(plan.other ? "Other leads: choose the result" : "Tied: choose the result"),
        help: t(plan.other || plan.otherConflict ? "Other has the most votes, but its answers differ (see Other answers). The option you choose becomes the result." : "These options have the most votes. You break the tie: the option you choose becomes the result."),
        otherAnswers: plan.other || plan.otherConflict ? otherAnswers : [], ids: plan.tied, values, disabled: !this.canManage,
        onPick: id => this.endVoting(id), onCancel: () => { this.choosing = false; this.refresh(); this.closeButton?.focus?.(); },
      });
    }, { markdown: true });
  }

  updateOwnerDraftLabel() {
    if (!this.ownerDraftLabel) return;
    this.ownerDraftLabel.textContent = this.ownerDraft?.dirty && this.ownerDraft.revision !== this.decisionRevision ? t("Unsaved changes kept. The decision changed elsewhere; review it before saving.") : "";
    this.ownerDraftLabel.hidden = !this.ownerDraftLabel.textContent;
  }

  async saveOwner(mode) {
    await this.runMutation({ guard: this.canManage }, async (api, decision) => {
      const patch = withMovedLinks(api, decision.values, { status: "open", ...(mode === "reopen" && decision.values.outcome ? { outcome: "" } : {}) });
      const saved = await queued(this.plugin, () => api.mutate("decision", this.id, patch, { expectedHeads: decision.heads }));
      const dl = voteState(api, saved || decision)?.deadline || decision.values.closesAt, past = Boolean(dl) && Date.parse(dl) <= Date.now();
      report(this.ownerStatus, t(mode !== "reopen" ? "Voting started." : past ? "Voting reopened, but its deadline has passed: no new ballots can be cast, and the votes decide the result." : "Voting reopened. The original deadline still applies."));
    });
  }

  startReopen() {
    const vote = this.vote, past = Boolean(vote?.deadline) && Date.parse(vote.deadline) <= Date.now();
    if (past && this.format2) {
      this.reopening = true;
      this.refresh();
      this.reopenDate?.focus?.();
      this.reopenEl?.scrollIntoView?.({ block: "nearest" });
    } else if (vote?.phase === "closed") {
      void this.act(this.closeButton, () => this.saveOwner("reopen"), this.ownerStatus);
    }
  }

  renderReopen(values, vote) {
    const show = Boolean(this.reopening) && Boolean(this.format2) && (vote?.phase === "ended" || vote?.phase === "closed") && this.canManage;
    this.reopenEl.hidden = !show;
    memoRender(this, "reopenKey", this.reopenEl, show ? JSON.stringify([vote.phase, vote.deadline, language()]) : "", box => {
      if (!show) { this.reopenDate = null; return; }
      el(box, "h3", "orbit-ui-modal-section-title", t("Reopen voting"));
      el(box, "p", "orbit-ui-field-help", t("The deadline has passed. Choose a new one: ballots count until then, and the votes decide the result again."));
      const row = el(box, "div", "od-flex");
      this.reopenDate = dateField(row, { value: localDate(new Date(Date.now() + 3 * 86400000).toISOString()), label: t("Deadline") });
      this.reopenTime = el(row, "input", "", undefined, { type: "time", value: "23:59", "aria-label": t("Time") });
      const actions = el(box, "div", "od-flex");
      el(actions, "span", "orbit-ui-spacer");
      kitButton(actions, "Cancel", () => { this.reopening = false; this.refresh(); this.closeButton?.focus?.(); }, { mods: ["quiet", "small"] });
      const btn = kitButton(actions, "Reopen voting", () => this.act(btn, () => this.saveReopen(), this.ownerStatus), { mods: ["primary", "small"], actionName: "reopen" });
    });
  }

  async saveReopen() {
    if (!this.canManage || this.busy || !this.reopenDate) return;
    const closesAt = deadlineIso(this.reopenDate.value, this.reopenTime?.value || "23:59");
    if (!closesAt || Date.parse(closesAt) <= Date.now()) throw new Error("Choose a deadline in the future.");
    await this.runMutation({ checkFormat2: true }, async (api, decision) => {
      const patch = withMovedLinks(api, decision.values, { ...(decision.values.status !== "open" ? { status: "open" } : {}), ...(decision.values.outcome ? { outcome: "" } : {}), closesAt });
      await queued(this.plugin, () => api.mutate("decision", this.id, patch, { expectedHeads: decision.heads }));
      this.reopening = false;
      report(this.ownerStatus, t("Voting reopened until {date}.", { date: dateLabel(closesAt) }));
    });
  }

  async endVoting(choice = "") {
    if (!this.canManage || this.busy || !this.lastDecision) return;
    const actor = this.actor, decision = this.lastDecision, api = provider(this.plugin.app);
    if (!choice) {
      const plan = endPlan(decision, voteState(api, decision), { actor, tieBreaker: tieBreakerOf(api), review: Boolean(this.review), stopTie: Boolean(this.format2), admin: Boolean(this.asAdmin) });
      if (plan.code === "choose") { this.chooseTie(); return; }
      if (!plan.ok) throw endRefusal(plan, api);
    }
    this.busy = true;
    this.refresh();
    try {
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const ended = await this.plugin.endVote(this.id, { expectedHeads: decision.heads, choice, actor });
      this.choosing = false;
      const v = ended?.values || {};
      report(this.ownerStatus, v.status === "open" ? t("Voting stopped. {name} breaks the tie, and the vote ends with that choice.", { name: personName(api, tieBreakerOf(api) || v.owner) })
        : v.outcome ? t("Voting ended. Result: {label}", { label: plainLabel(optionLabel(v, v.outcome)) }) : t("Voting ended. The final counts are the result."));
    } catch (error) {
      if (error?.code === "choose") { this.busy = false; this.chooseTie(); return; }
      throw error;
    } finally { this.busy = false; this.refresh(); }
  }

  chooseTie() {
    this.choosing = true;
    this.refresh();
    this.tieButtons?.find(c => !c.disabled)?.focus?.();
    this.ownerEl?.scrollIntoView?.({ block: "nearest" });
  }

  async saveContext() {
    const text = String(this.ownerDraft?.rationale ?? this.rationaleInput.value).trim();
    await this.runMutation({ guard: this.canManage }, async (api, decision) => {
      if (text !== (decision.values.rationale || "")) {
        await queued(this.plugin, () => api.mutate("decision", this.id, withMovedLinks(api, decision.values, { rationale: text }), { expectedHeads: decision.heads }));
      }
      this.ownerDraft = null;
      this.editingContext = false;
      this.releaseKeys();
      report(this.contextStatus, t(text ? "Context saved." : "Context removed."));
    });
  }

  async saveOwnerField(name, value) {
    await this.runMutation({ guard: this.canManage }, async (api, decision) => {
      if (name === "taskId" && value) checkTask(api, value);
      if ((decision.values[name] || { priority: "none", permission: "team" }[name] || "") === value) return;
      await queued(this.plugin, () => api.mutate("decision", this.id, withMovedLinks(api, decision.values, { [name]: value }), { expectedHeads: decision.heads }));
      report(this.ownerStatus, t("Saved."));
    });
  }

  async deleteDecision() {
    await this.runMutation({ guard: this.canManage, checkConflicts: false, closedError: "The decision view closed before deleting. Nothing was deleted.", ownerError: "Only the owner can delete this decision." }, async (_api, decision) => {
      await this.plugin.deleteDecision(this.id, decision.heads);
      this.closeDialog?.();
    });
  }

  renderTieBreak(values, decision, vote, api, writable) {
    const waits = vote?.phase === "ended" && vote.waiting === "tiebreak" && !this.archived && !this.review;
    const tied = waits ? vote.result?.tied || [] : [], decider = tieBreakerOf(api) || values.owner, mine = Boolean(this.actor) && this.actor === decider;
    const records = this.actor === values.owner || (Boolean(this.format2) && typeof api?.tiebreak === "function");
    const ready = waits && tiebreakReady(vote), otherAnswers = waits && tied.includes("other") ? distinctOtherAnswers(vote.tally) : [];
    this.tieBreakEl.hidden = !waits;
    memoRender(this, "tieBreakKey", this.tieBreakEl, waits ? JSON.stringify([waits && mine && records && writable && ready && tied.length > 0, mine, records, ready, tied, otherAnswers, decider, values.options, language()]) : "", box => {
      this.tieBreakButtons = undefined;
      if (!waits) return;
      if (!mine || !records || !ready) {
        el(box, "h3", "orbit-ui-modal-section-title", t(mine ? "Tied: break the tie" : "Tied at the deadline"));
        el(box, "p", mine ? "orbit-ui-field-help" : "od-note", !mine ? t("These options have the most votes. {name} breaks the tie, and the vote's result is their choice.", { name: personName(api, decider) })
          : !records ? t("You break this tie once the team uses decision format 2 (Orbit Identity settings → Team decisions).")
          : t("Voting just stopped, and a vote cast on another device may still arrive. You can break the tie from {time}.", { time: localTime(new Date(Date.parse(vote.deadline) + GRACE_MS).toISOString()) }));
        return;
      }
      this.tieBreakButtons = this.renderChoiceSection(box, {
        title: t("Tied: break the tie"),
        help: t(this.actor === values.owner ? "These options have the most votes. You break the tie: the option you choose becomes the result." : "These options have the most votes. As the team's tie-breaker you choose the result."),
        otherAnswers, ids: tied, values, onPick: id => this.breakTie(id),
      });
    }, { markdown: true });
  }

  async breakTie(choice) {
    if (this.busy) return;
    const values = this.lastDecision?.values || {};
    if (this.actor && this.actor === values.owner) return this.endVoting(choice);
    await this.runMutation({ checkOwner: false, checkRevision: false, closedError: "The decision view closed before saving. Nothing was recorded." }, async api => {
      if (typeof api.tiebreak !== "function") throw new Error("Update Orbit Identity to break ties.");
      await api.tiebreak(this.id, choice);
      report(this.ownerStatus, t("Recorded: {label}. It is the vote's result.", { label: plainLabel(optionLabel(values, choice)) }));
    });
  }

  renderRepair(decision, api, writable) {
    const values = decision.values, show = Boolean(api && this.actor && values.owner === this.actor && repairable(decision));
    this.repairEl.hidden = !show;
    if (!show) {
      if (this.repairKey) {
        this.repairKey = "";
        this.repairDraft = null;
        clearMarkdown(this, this.repairEl);
        this.repairEl.replaceChildren();
      }
      return;
    }
    const conflicts = decision.conflicts, recorded = revision(decision), multiple = values.mode === "multiple", plan = repairPlan(decision, voteState(api, repairView(decision)));
    if (!plan) return;
    if (!this.repairDraft || this.repairDraft.revision !== recorded) this.repairDraft = { revision: recorded, ...plan.target };
    const draft = this.repairDraft;
    memoRender(this, "repairKey", this.repairEl, JSON.stringify([recorded, draft, plan.target, writable, language()]), box => {
      el(box, "h3", "orbit-ui-modal-section-title", t("Resolve conflicts"));
      el(box, "p", "orbit-ui-field-help", t("Your devices saved different versions of: {fields}. Choose what stays, or recompute it from the votes.", { fields: Object.keys(conflicts).map(f => t(REPAIR_LABELS[f])).join(t(", ")) }));
      const order = [...(values.options || []).map(o => o.id), "other"], rank = v => { const i = order.indexOf(v); return i < 0 ? order.length : i; };
      const versions = f => [...new Set([...(conflicts[f] || []).map(e => e.value), plan.target[f]].filter(v => typeof v === "string"))].sort((a, b) => (f === "outcome" ? rank(a) - rank(b) : f === "closesAt" ? (Date.parse(a) || 0) - (Date.parse(b) || 0) : 0));
      const label = (f, v) => (f === "status" ? t(v === "closed" ? "Closed" : "Voting") : f === "closesAt" ? (v ? dateLabel(v) : t("No deadline")) : v ? plainLabel(optionLabel(values, v)) : t("No result"));
      const choose = (f, v) => { draft[f] = v; if (f === "status") draft.outcome = v === "closed" ? draft.outcome || plan.target.outcome || versions("outcome").find(Boolean) || "" : ""; this.refresh(); };
      const row = (f, choices, disabled = false) => {
        const line = el(box, "div", "od-flex"), title = el(line, "span", "od-rlbl od-note", t(REPAIR_LABELS[f]), { id: uniqueId("orbit-decisions-repair") });
        const group = element(line, "div", undefined, "orbit-ui-segmented orbit-decisions-repair-choices", { role: "group", "aria-labelledby": title.id });
        for (const v of choices) { const ctrl = button(group, label(f, v), () => choose(f, v)); ctrl.setAttribute("aria-pressed", String(draft[f] === v)); ctrl.disabled = disabled || !writable; }
      };
      if (Object.hasOwn(conflicts, "status") || Object.hasOwn(conflicts, "outcome")) { row("status", ["open", "closed"]); if (!multiple) row("outcome", versions("outcome").filter(Boolean), draft.status !== "closed"); }
      if (Object.hasOwn(conflicts, "closesAt")) row("closesAt", versions("closesAt"));
      const st = plan.target, summary = st.status === "closed" ? [t("Closed"), multiple ? t("final counts") : label("outcome", st.outcome)].join(" · ") : [t("Voting"), ...(st.closesAt ? [t("Closes {date}", { date: dateLabel(st.closesAt) })] : [])].join(" · ");
      el(box, "p", "od-note", t("From the votes: {state}", { state: summary }));
      const actions = el(box, "div", "od-flex");
      const recompute = kitButton(actions, "Recompute from the votes", () => { Object.assign(draft, plan.target); this.refresh(); }, { icon: "refresh-cw", mods: ["quiet", "small"] });
      recompute.disabled = !writable || REPAIRABLE.every(f => draft[f] === plan.target[f]);
      el(actions, "span", "orbit-ui-spacer");
      const resolve = kitButton(actions, "Resolve conflicts", () => this.act(resolve, () => this.resolveConflict(), this.ownerStatus), { mods: ["primary", "small"], actionName: "resolve-conflicts" });
      resolve.disabled = !writable || (draft.status === "closed" && !multiple && !draft.outcome);
    }, { markdown: true });
  }

  async resolveConflict() {
    const decision = this.lastDecision, draft = this.repairDraft;
    if (!decision || !draft || this.busy || !repairable(decision)) return;
    const values = decision.values, target = { status: draft.status, outcome: draft.status === "closed" ? draft.outcome : "", closesAt: draft.closesAt };
    if (target.status === "closed" && values.mode !== "multiple" && !target.outcome) throw new Error("Choose a result for a closed vote.");
    const patch = {};
    for (const f of REPAIRABLE) if (Object.hasOwn(decision.conflicts, f) || (Object.hasOwn(values, f) && values[f] !== target[f])) patch[f] = target[f];
    this.busy = true;
    this.refresh();
    try {
      await this.plugin.repairVote(this.id, { expectedHeads: decision.heads, actor: this.actor, patch });
      this.repairDraft = null;
      report(this.ownerStatus, t("Conflict resolved."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  renderAdminHint(values, api, writable) {
    const show = Boolean(this.asAdmin) && writable && !this.review;
    this.adminHint.hidden = !show;
    if (!show) return;
    const text = t(this.editing || this.editingContext ? "You are changing {name}'s decision as an admin." : "As an admin, you can change {name}'s decision.", { name: personName(api, values.owner) });
    if (this.adminHint.textContent !== text) this.adminHint.textContent = text;
  }
}

module.exports = DecisionOwner;
