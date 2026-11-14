"use strict";

// The decision dialog's ballot: options, your vote, Other answers and the votes to check after an edit. Methods of
// DecisionRenderChild (shell.js).
const { Component } = require("obsidian");
const { t, language } = require("../../../orbit-core/runtime/i18n");
const { VERDICT_STEPS, decisionRecords } = require("../../../orbit-core/collab/trajectory");
const { voteResult } = require("../results");
const { historicLabel } = require("../editing");
const { element, button, kitButton, setLabel, chip, checkbox, liveField, fieldBlock, uniqueId, feedbackLine, report, personName, person, clearMarkdown, renderMarkdown } = require("../ui");
const { hasConflicts, revision, VOID_REASONS, plainLabel, showConflicts } = require("../vote-view");
const { provider, freshIdentity } = require("../providers");

const BALLOT_FIELDS = new Set(["decisionId", "choices", "otherText", "withdrawn"]);
// A multiple-choice ballot saves this long after the last click (or when focus leaves the ballot), so ticking three
// options writes one ballot event instead of three.
const BALLOT_PAUSE_MS = 1500;

class DecisionBallot {
  // Quorum progress: counted voters against the quorum and the eligible total.
  renderTally(values, tally, unavailable, api) {
    this.tallyEl.replaceChildren();
    // A draft has no votes yet; its progress line would only be noise.
    this.tallyEl.hidden = values.status === "draft";
    if (unavailable) { element(this.tallyEl, "span", t("Tally unavailable"), "orbit-decisions-tally-text"); return; }
    const total = values.eligible?.length || 0;
    const line = element(this.tallyEl, "div", undefined, "orbit-decisions-tally-line");
    element(line, "span", total ? t("{count} of {total} voted", { count: tally.voters, total }) : t("{count} voted", { count: tally.voters }), "orbit-decisions-tally-text");
    if (values.quorum) {
      element(line, "span", t("Quorum: {count}", { count: values.quorum }), "orbit-decisions-tally-text");
      chip(line, t(tally.quorumMet ? "Met" : "Not met"), tally.quorumMet ? "green" : "gray");
    }
    const withdrawn = decisionRecords(api, "ballot", this.id).filter(ballot => ballot.values.withdrawn && !hasConflicts(ballot)).length;
    // Void ballots (after an edit of the vote) are listed with their reason under Votes to check, not in More.
    const excluded = Math.max(0, tally.excluded - withdrawn - (tally.void?.length || 0));
    if (excluded) element(line, "span", t("{count} not counted; review More", { count: excluded }), "orbit-decisions-tally-text is-warning");
    // A single-choice tie, while voting is open: ending it needs the tie-breaker.
    if (values.status === "open" && voteResult(values, tally).tied?.length) chip(line, t("Tied"), "orange");
    const bar = element(this.tallyEl, "div", undefined, "orbit-decisions-progress");
    bar.setAttribute("aria-hidden", "true");
    const goal = Math.max(values.quorum || 0, total, 1);
    element(bar, "span", undefined, "orbit-decisions-progress-fill").style.width = `${Math.min(100, Math.round(tally.voters / goal * 100))}%`;
  }

  updateDraft(own, values = null, isVoid = false) {
    if (!this.actor) { this.draft = null; return; }
    let draft = this.drafts.get(this.actor);
    if (!draft || (!draft.dirty && draft.revision !== this.ownRevision)) {
      draft = {
        choices: new Set(own?.values.withdrawn ? [] : own?.values.choices || []),
        otherText: own?.values.otherText || "",
        dirty: false,
        resolve: false,
        revision: this.ownRevision,
        seenRevision: this.ownRevision,
      };
      this.drafts.set(this.actor, draft);
    }
    if (draft.seenRevision !== this.ownRevision) {
      draft.resolve = false;
      draft.seenRevision = this.ownRevision;
    }
    // Until its voter changes it, the draft shows the saved ballot as the current definition reads it (decision format
    // 2): a void ballot selects nothing, and a removed option is never selected.
    if (!draft.dirty && values) {
      const allowed = new Set([...(values.options || []).map(item => item.id), ...(values.allowOther ? ["other"] : [])]);
      draft.choices = new Set(isVoid || own?.values.withdrawn ? [] : (own?.values.choices || []).filter(id => allowed.has(id)));
    }
    this.draft = draft;
  }

  // Option cards: radio or checkbox semantics, a large hit area, live counts and a thin result bar.
  ensureBallot(values) {
    const key = JSON.stringify([values.options, values.allowOther, values.mode, language()]);
    if (this.definitionKey === key) return;
    this.definitionKey = key;
    clearMarkdown(this, this.ballotEl);
    this.ballotEl.replaceChildren();
    this.ballotDetails.replaceChildren();
    const header = element(this.ballotEl, "div", undefined, "orbit-decisions-section-header");
    this.ballotHeading = element(header, "h3", t("Options"), "orbit-ui-modal-section-title");
    this.ballotHeading.id = uniqueId("orbit-decision-ballot");
    this.ballotHelp = element(header, "span", "", "orbit-decisions-ballot-help");
    const single = values.mode !== "multiple";
    const grid = element(this.ballotEl, "div", undefined, "orbit-decisions-options");
    grid.setAttribute("role", single ? "radiogroup" : "group");
    grid.setAttribute("aria-labelledby", this.ballotHeading.id);
    // Arrow keys move between options, like a native radio group.
    grid.addEventListener("keydown", (event) => {
      if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
      const controls = [...this.optionElements.values()].map(view => view.control);
      const index = controls.indexOf(event.target);
      if (index < 0) return;
      event.preventDefault();
      controls[(index + (event.key === "ArrowDown" ? 1 : controls.length - 1)) % controls.length].focus();
    });
    this.optionElements = new Map();
    const options = [...values.options, ...(values.allowOther ? [{ id: "other", label: t("Other") }] : [])];
    for (const item of options) {
      // An option card (radio or checkbox) lays out the option's own content: its mark, label, voters, count and bar.
      const control = button(grid, "", () => this.choose(item.id, values), "orbit-decisions-option");
      control.dataset.option = item.id;
      control.setAttribute("role", single ? "radio" : "checkbox");
      element(control, "span", undefined, "orbit-decisions-option-mark");
      const label = element(control, "div", undefined, "orbit-decisions-option-label");
      // The option button owns interaction; rendered links must not nest active controls.
      // Its name comes from the visible label, so no duplicate hover tooltip appears.
      label.id = uniqueId("orbit-decision-option");
      label.setAttribute("inert", "");
      control.setAttribute("aria-labelledby", label.id);
      renderMarkdown(this, label, item.label, this.plugin.app, this.sourcePath);
      const stats = element(control, "span", undefined, "orbit-decisions-option-stats");
      const voters = element(stats, "span", "", "orbit-decisions-voters");
      const count = element(stats, "span", "0", "orbit-decisions-count");
      const share = element(stats, "span", "", "orbit-decisions-share");
      const bar = element(control, "span", undefined, "orbit-decisions-bar");
      const fill = element(bar, "span", undefined, "orbit-decisions-bar-fill");
      this.optionElements.set(item.id, { control, count, share, fill, voters, label });
    }
    this.otherField = element(this.ballotEl, "div", undefined, "orbit-decisions-other");
    // The written Other answer is a Live Preview editor too; Mod+Enter saves it.
    if (this.otherOwner) this.removeChild(this.otherOwner);
    this.otherOwner = this.addChild(new Component());
    this.otherInput = fieldBlock(this.otherField, "Your answer", wrap => liveField(this.plugin.app, this.otherOwner, wrap, { className: "orbit-decisions-other-input",
      sourcePath: () => this.sourcePath, placeholder: t("Shared with your ballot."), minHeight: "3.5em",
      onChange: text => {
        if (!this.draft) return;
        this.draft.otherText = text;
        this.draft.dirty = true;
        this.updateDirtyLabel();
      },
      onSubmit: () => { if (!this.saveButton.disabled) this.saveButton.click(); }, onEscape: () => this.closeDialog?.() }), "Shared with your ballot.");
    this.otherInput.el.dataset.field = "other";
    this.ballotActions = element(this.otherField, "div", undefined, "orbit-decisions-actions");
    this.saveButton = kitButton(this.ballotActions, "Save answer", () => this.plugin.guard(() => this.saveBallot(false), this.ballotStatus), { mods: ["primary", "small"] });
    this.dirtyLabel = element(this.ballotActions, "span", "", "orbit-decisions-draft-status");
    this.dirtyLabel.setAttribute("role", "status");
    const yours = element(this.ballotEl, "div", undefined, "orbit-decisions-your-vote");
    this.ballotSaved = element(yours, "span", "", "orbit-decisions-your-vote-text");
    // After an edit of the vote, a ballot cast before it is confirmed with one click: the same choices, cast again.
    this.confirmButton = kitButton(yours, "Keep my choice", () => this.plugin.guard(() => this.recastBallot(), this.ballotStatus), { icon: "check", mods: ["primary", "small"] });
    this.confirmButton.hidden = true;
    this.withdrawButton = kitButton(yours, "Withdraw", () => this.plugin.guard(() => this.saveBallot(true), this.ballotStatus), { mods: ["quiet", "small"] });
    this.ballotStatus = feedbackLine(this.ballotEl);
    this.ownConflictEl = element(this.ballotDetails, "div");
    this.ownConflictRevision = undefined;
    this.resolveField = element(this.ballotDetails, "div");
    this.resolveCheck = checkbox(this.resolveField, "I reviewed the conflicts. Explicitly replace every conflicting field with this complete ballot and keep the history.");
    this.resolveCheck.addEventListener("change", () => {
      if (!this.draft) return;
      this.draft.resolve = this.resolveCheck.checked;
      this.refresh();
    });
  }

  // Voting needs no extra confirm. A single choice saves at once; a multiple choice saves BALLOT_PAUSE_MS after the last
  // click or when focus leaves the ballot, as one ballot. A click while a save runs is saved after it. "Other" waits for
  // its written answer.
  choose(id, values) {
    if (this.review) return this.plugin.guard(() => this.reviewVerdict(id), this.ballotStatus);
    if (!this.canVote || !this.draft) return;
    // Only the current options count (an edit may have removed one, or Other).
    const allowed = new Set([...values.options.map(item => item.id), ...(values.allowOther ? ["other"] : [])]);
    const choices = new Set([...this.draft.choices].filter(choice => allowed.has(choice)));
    if (values.mode === "single") {
      if (choices.size === 1 && choices.has(id) && !(id === "other" && !this.draft.otherText.trim())) return;
      choices.clear(); choices.add(id);
    } else if (choices.has(id)) choices.delete(id);
    else choices.add(id);
    this.draft.choices = choices;
    this.draft.dirty = true;
    this.draft.version = (this.draft.version || 0) + 1;
    if (choices.has("other") && !this.draft.otherText.trim()) {
      this.refresh();
      this.otherInput?.focus();
      return;
    }
    if (values.mode === "multiple") {
      this.refresh();
      clearTimeout(this.ballotTimer);
      this.ballotTimer = setTimeout(() => { this.ballotTimer = null; void this.saveDraft(); }, BALLOT_PAUSE_MS);
      return;
    }
    return this.saveDraft();
  }

  // Saves the draft's choices (withdrawing the ballot when none is left), or queues them behind the save that runs now.
  // Nothing is written when the draft says what the saved ballot says, or Other still waits for its answer.
  saveDraft() {
    clearTimeout(this.ballotTimer);
    this.ballotTimer = null;
    if (this.busy) { this.ballotQueued = true; return; }
    const draft = this.draft, own = this.ownBallot;
    if (!draft?.dirty || (draft.choices.has("other") && !draft.otherText.trim())) return;
    const saved = own && !hasConflicts(own) && !own.values.withdrawn ? own.values : null, choices = [...draft.choices];
    const same = saved ? choices.length === saved.choices.length && choices.every(choice => saved.choices.includes(choice))
      && (saved.otherText || "") === (draft.choices.has("other") ? draft.otherText : "") : !choices.length && (!own || (!hasConflicts(own) && own.values.withdrawn === true));
    if (same && !draft.resolve) { draft.dirty = false; this.refresh(); return; }
    return this.plugin.guard(() => this.saveBallot(!choices.length), this.ballotStatus);
  }

  // Focus left the ballot, or the view closes: a multiple-choice ballot that waits for its pause saves now.
  flushBallot() {
    if (this.ballotTimer) void this.saveDraft();
  }

  // A review decision's options approve the page or request changes through the review service, so the page's state,
  // its banner and this decision stay in step (a bare ballot would leave the page behind).
  async reviewVerdict(option) {
    const review = this.review, to = VERDICT_STEPS[option];
    if (!review || !to || !this.reviewWritable || !review.next.includes(to)) return;
    const reviews = provider(this.plugin.app)?.reviews;
    if (reviews?.version !== 1) throw new Error("Update and enable Orbit Identity first.");
    this.busy = true;
    this.refresh();
    try {
      await reviews.transition(review.path, to, { expected: review.state });
      report(this.ballotStatus, t("Now {state}. The page banner is updated.", { state: t(to === "approved" ? "Approved" : "Changes requested") }));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  updateDirtyLabel() {
    if (!this.dirtyLabel) return;
    this.dirtyLabel.textContent = this.draft?.dirty ?
      t(this.draft.revision !== this.ownRevision ? "Unsaved answer kept. Your saved ballot changed elsewhere; review it before replacing it." : "Not saved yet") : "";
    this.dirtyLabel.hidden = !this.draft?.dirty || !this.draft?.choices.has("other");
  }

  updateBallot(values, tally, own, state) {
    const multiple = values.mode === "multiple", review = this.review;
    this.ballotHelp.textContent = t(state.stale ? "Provider unavailable. Any local draft is kept in this view." :
      state.conflict || state.diagnostics.length ? "Voting is read-only until the journal is repaired." :
      this.archived ? "This decision is archived. Unarchive it to vote again." :
      review ? review.state === "approved" ? "The page passed review. Reopen the review to change it."
        : !review.canReview ? "Only the page's reviewers give a verdict here." : "Choose Approve or Request changes; the page's review state and banner update too." :
      values.status === "draft" ? values.owner === this.actor ? "Voting has not started. Start it when the options are ready." : "Voting has not started yet." :
      values.status === "closed" ? "Voting has ended." :
      !this.actor ? "Refresh your Git identity in Orbit Identity to cast your own ballot." :
      !state.allowed ? "You are not in this decision's eligible logins. Results remain visible." :
      hasConflicts(own) ? "Your ballot has conflicts. Review More before saving." :
      multiple ? "Multiple choice · saves a moment after your last click" : "Single choice · a click saves your vote");
    const leading = Math.max(0, ...Object.values(tally.counts || {}));
    for (const [id, view] of this.optionElements) {
      const selected = Boolean(this.draft?.choices.has(id));
      const count = tally.counts[id] || 0;
      view.control.disabled = review ? !this.reviewWritable || !review.next.includes(VERDICT_STEPS[id]) : !this.canVote;
      view.control.setAttribute("aria-checked", String(selected));
      view.control.classList.toggle("is-selected", selected);
      view.control.classList.toggle("is-leading", count > 0 && count === leading);
      view.control.classList.toggle("is-outcome", values.status === "closed" && values.outcome === id);
      view.count.textContent = state.stale || state.conflict ? "—" : String(count);
      const share = tally.voters ? Math.round(count / tally.voters * 100) : 0;
      view.share.textContent = state.stale || state.conflict || !tally.voters ? "" : `${share}%`;
      view.fill.style.width = `${share}%`;
      view.voters.replaceChildren();
      const voters = tally.ballots.filter(ballot => ballot.choices.includes(id));
      view.voters.hidden = voters.length === 0;
      for (const ballot of voters) {
        const avatar = provider(this.plugin.app)?.renderPerson?.(view.voters, ballot.actor);
        // A ballot cast before the latest edit of the vote still counts; its avatar is marked until its voter confirms it.
        if (ballot.preEdit && avatar?.classList) {
          avatar.classList.add("is-pre-edit");
          avatar.title = t("{name} · cast before the edit", { name: personName(provider(this.plugin.app), ballot.actor) });
          avatar.setAttribute?.("aria-label", avatar.title);
        }
      }
    }
    this.otherField.hidden = !values.allowOther || !this.draft?.choices.has("other") || !this.canVote;
    if (this.otherInput.value !== (this.draft?.otherText || "")) this.otherInput.value = this.draft?.otherText || "";
    this.otherInput.disabled = !this.canEdit;
    if (this.ownConflictRevision !== `${this.actor}:${this.ownRevision}`) {
      showConflicts(this.ownConflictEl, own, provider(this.plugin.app));
      this.ownConflictRevision = `${this.actor}:${this.ownRevision}`;
    }
    const conflict = hasConflicts(own);
    const resolvable = Object.keys(own?.conflicts || {}).every((name) => BALLOT_FIELDS.has(name));
    this.resolveField.hidden = !conflict;
    this.resolveCheck.checked = Boolean(this.draft?.resolve);
    this.resolveCheck.disabled = !this.canEdit || !resolvable;
    setLabel(this.saveButton, t(conflict ? "Resolve & save ballot" : "Save answer"));
    setLabel(this.withdrawButton, t(conflict ? "Resolve & withdraw" : "Withdraw"));
    const resolutionReady = !conflict || (resolvable && this.draft?.resolve);
    this.saveButton.disabled = !this.canEdit || !resolutionReady;
    this.withdrawButton.disabled = !this.canEdit || !own || (!conflict && own.values.withdrawn === true) || !resolutionReady;
    // A review verdict changes with the page's state, never by withdrawing it here.
    this.withdrawButton.hidden = !own || (!conflict && own.values.withdrawn === true) || values.status === "closed" || Boolean(review) || this.archived;
    const label = id => id === "other" ? t("Other") : values.options?.find((item) => item.id === id)?.label || historicLabel(this.lastDecision, id) || t("Unavailable option");
    // After an edit of the vote (decision format 2): a ballot the definition no longer counts says why and asks for a
    // new vote; one cast before the edit can be confirmed as it is with one click.
    const mine = !conflict && this.actor ? (tally.ballots || []).find(ballot => ballot.actor === this.actor) : null;
    const myVoid = !conflict && this.actor ? (tally.void || []).find(entry => entry.actor === this.actor) : null;
    const choiceText = own ? (own.values.choices || []).map(label).join(t(", ")) || t("None") : "";
    this.ballotSaved.textContent = conflict ? t(resolvable ?
      "Your conflicted ballot is excluded. Choose a complete replacement or explicitly withdraw it, then confirm resolution in More." :
      "This ballot has unsupported conflicting fields. It is read-only; repair the journal before saving.") :
      own?.values.withdrawn ? t("Your ballot was withdrawn. History is preserved.") :
      myVoid ? t(this.canEdit ? "Your vote is void: {reason}. Please vote again." : "Your vote is void: {reason}.", { reason: t(VOID_REASONS[myVoid.reason] || "it no longer fits the vote") }) :
      mine?.preEdit ? t("You voted before the edit: {choices}", { choices: choiceText }) :
      own ? t("You voted: {choices}", { choices: choiceText }) :
      this.canEdit ? t("You have not voted yet.") : "";
    this.ballotSaved.classList.toggle("is-warning", Boolean(myVoid));
    this.confirmButton.hidden = !mine?.preEdit || !this.canEdit || Boolean(review);
    this.confirmButton.disabled = !this.canEdit;
    this.ballotSaved.parentNode.hidden = !this.ballotSaved.textContent;
    this.updateDirtyLabel();
  }

  renderOther(tally) {
    this.otherResults.replaceChildren();
    const responses = tally.ballots.filter((ballot) => ballot.choices.includes("other"));
    this.otherResults.hidden = responses.length === 0;
    if (!responses.length) return;
    element(this.otherResults, "h3", t("Other answers"), "orbit-ui-modal-section-title");
    for (const response of responses) {
      const card = element(this.otherResults, "article", undefined, "orbit-decisions-response");
      person(card, provider(this.plugin.app), response.actor);
      element(card, "p", response.otherText, "orbit-decisions-prose");
    }
  }

  // A save that the view's closing flushes (`closing`) runs after the view is gone; canVote stands in for canEdit there,
  // which is false while a save runs.
  async saveBallot(withdrawn) {
    if (!(this.canEdit || this.canVote) || !this.actor || !this.draft || this.busy) return;
    clearTimeout(this.ballotTimer);
    this.ballotTimer = null;
    const actor = this.actor;
    const draft = this.draft, version = draft.version || 0;
    const expected = this.ownRevision;
    const resolve = draft.resolve;
    const choices = withdrawn ? [] : [...draft.choices];
    const patch = {
      decisionId: this.id,
      choices,
      otherText: !withdrawn && choices.includes("other") ? draft.otherText : "",
      withdrawn,
    };
    if (!withdrawn && !choices.length) throw new Error("Choose at least one option before saving your ballot.");
    if (!withdrawn && choices.includes("other") && !patch.otherText.trim()) throw new Error("Type your Other response before saving.");
    this.busy = true;
    this.refresh();
    let saved = false;
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if ((!this.alive && !this.closing) || !this.plugin.active) throw new Error("The decision view closed before saving. No new ballot was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || hasConflicts(decision)) throw new Error("The decision is missing or conflicted. Refresh before voting.");
      const key = `${this.id}--${actor}`, own = api.get("ballot", key);
      if (revision(own) !== expected) throw new Error("Your saved ballot changed during this action. Review the refreshed ballot, then save again.");
      const conflicted = hasConflicts(own);
      if (conflicted && (!resolve || Object.keys(own.conflicts).some((name) => !BALLOT_FIELDS.has(name)))) {
        throw new Error("Review and explicitly confirm resolution of every conflicting ballot field first.");
      }
      // Against the ballot just checked, so a ballot saved meanwhile from another device or view is never overwritten.
      await api.mutate("ballot", key, patch, { resolve: conflicted && resolve, expectedHeads: own?.heads || [] });
      // Choices changed while it saved stay as the draft, on top of the ballot now saved, and save next.
      if ((draft.version || 0) === version) this.drafts.delete(actor);
      else Object.assign(draft, { revision: revision(api.get("ballot", key)), seenRevision: revision(api.get("ballot", key)), resolve: false });
      saved = true;
      report(this.ballotStatus, t(withdrawn ? "Your ballot was withdrawn. History is preserved." : "Your vote was saved."));
    } finally {
      this.busy = false;
      this.refresh();
      const queued = this.ballotQueued;
      this.ballotQueued = false;
      if (saved && queued) void this.saveDraft();
    }
  }

  // After an edit of the vote: the same choices cast again, so the ballot no longer predates the edit.
  async recastBallot() {
    if (!this.canEdit || !this.actor || this.busy) return;
    const actor = this.actor, expected = this.ownRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No new ballot was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || hasConflicts(decision)) throw new Error("The decision is missing or conflicted. Refresh before voting.");
      const own = api.get("ballot", `${this.id}--${actor}`);
      if (!own || hasConflicts(own) || own.values.withdrawn || revision(own) !== expected) throw new Error("Your saved ballot changed during this action. Review the refreshed ballot, then save again.");
      const { choices, otherText } = own.values;
      await api.mutate("ballot", own.id, { decisionId: this.id, choices: [...choices], otherText, withdrawn: false }, { expectedHeads: own.heads });
      this.drafts.delete(actor);
      report(this.ballotStatus, t("Your vote was saved."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // ----- Decision format 2: ballots after an edit, the tie-breaker's choice, links, and editing the vote -----

  // Ballots after an edit of an open vote: cast before the latest change of what it asks (still counted; their voters
  // are asked to check them) or void under the current definition (not counted), one row each with its mark.
  renderVotes(values, decision, tally, api) {
    const pre = (tally.ballots || []).filter(ballot => ballot.preEdit), voided = tally.void || [];
    const show = values.status === "open" && !this.review && (pre.length > 0 || voided.length > 0);
    this.votesEl.hidden = !show;
    const key = show ? JSON.stringify([pre.map(ballot => [ballot.actor, ballot.choices]), voided.map(entry => [entry.actor, entry.choices, entry.reason]), values.options, language()]) : "";
    if (this.votesKey === key) return;
    this.votesKey = key;
    this.votesEl.replaceChildren();
    if (!show) return;
    const head = element(this.votesEl, "div", undefined, "orbit-decisions-section-header");
    element(head, "h3", t("Votes to check"), "orbit-ui-modal-section-title");
    element(head, "span", t("The vote changed after these were cast."), "orbit-decisions-ballot-help");
    const list = element(this.votesEl, "div", undefined, "orbit-decisions-vote-rows");
    const label = id => id === "other" ? t("Other") : plainLabel(historicLabel(decision, id) || t("Unavailable option"), 48);
    const row = (entry, mark, tone, note = "") => {
      const line = element(list, "div", undefined, "orbit-decisions-vote-row");
      line.dataset.state = tone === "red" ? "void" : "pre-edit";
      person(line, api, entry.actor);
      element(line, "span", entry.choices.map(label).join(t(", ")), "orbit-decisions-vote-choices");
      chip(line, t(mark), tone);
      if (note) element(line, "span", note, "orbit-decisions-vote-note");
    };
    for (const entry of pre) row(entry, "Cast before the edit", "yellow");
    for (const entry of voided) row(entry, "Void", "red", t(VOID_REASONS[entry.reason] || "it no longer fits the vote"));
  }
}

module.exports = DecisionBallot;
