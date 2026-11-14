"use strict";

// The decision dialog's edit of a vote (decision format 2): question, options, rules, voters and what saving does to the
// ballots cast. Methods of DecisionRenderChild (shell.js).
const { setIcon } = require("obsidian");
const { t } = require("../../../orbit-core/runtime/i18n");
const { manages } = require("../admin");
const { validLogin } = require("../core");
const { decisionRecords } = require("../../../orbit-core/collab/trajectory");
const { dateField } = require("../../../orbit-core/ui/date-picker");
const { checkVote } = require("../lists");
const { localDate } = require("../quick");
const { RECHECK, assignOptionIds, definitionChanges, editEffects } = require("../editing");
const { element, kitButton, field, option, checkbox, iconButton, feedbackLine, report, person, namesOf } = require("../ui");
const { hasConflicts, teamOf, EDITING_OFF, checkQuorum, VOID_EFFECTS, deadlineIso, localTime, pageDeleted, sameHeads } = require("../vote-view");
const { queued, provider, canPickMembers, withMovedLinks, freshIdentity } = require("../providers");

class DecisionEdit {
  // ----- Editing the vote -----
  // The owner's edit of a draft or open vote: the question in the header, then the options (a kept row keeps its option's
  // ID; drag a row by its handle, or press Alt+↑/↓ in it, to reorder), the rules and the voters, and what saving does to
  // the ballots cast. Saved as one patch of the changed fields against the revision shown when the edit began.
  startEdit() {
    if (!this.canEditDefinition || this.busy || this.editing || !this.lastDecision) return;
    if (this.editingContext) this.editContext(false);
    this.choosing = false;
    const decision = this.lastDecision;
    this.editing = { heads: [...decision.heads], revision: this.decisionRevision, rows: [] };
    this.buildEditForm(decision);
    this.holdKeys();
    this.refresh();
    this.titleInput.focus?.();
  }

  buildEditForm(decision) {
    const values = decision.values, editing = this.editing, app = this.plugin.app, form = this.editEl;
    this.titleInput.value = values.title || "";
    form.replaceChildren();
    const options = element(form, "div", undefined, "orbit-ui-field orbit-decisions-option-editor");
    const head = element(options, "div", undefined, "orbit-decisions-section-header");
    element(head, "span", t("Options"), "orbit-ui-field-label");
    element(head, "span", t("Drag to reorder, or press Alt+↑/↓"), "orbit-decisions-ballot-help");
    editing.list = element(options, "div", undefined, "orbit-decisions-option-rows is-sortable");
    for (const item of values.options || []) this.addEditRow(item.label, item.id);
    editing.addButton = kitButton(options, "Add option", () => this.addEditRow("", "")?.input.focus(), { icon: "plus", mods: ["quiet", "small", "flush"] });
    const grid = element(form, "div", undefined, "orbit-ui-form-grid orbit-decisions-create-grid");
    editing.mode = field(grid, "Voting mode", undefined, "select");
    option(editing.mode, "single", t("Single choice"));
    option(editing.mode, "multiple", t("Multiple choices"));
    editing.mode.value = values.mode === "multiple" ? "multiple" : "single";
    editing.mode.addEventListener("change", () => this.syncEditRows());
    // Deadline: a day from the date picker and, optionally, a time (the end of that day by default).
    const deadline = element(grid, "div", undefined, "orbit-ui-field orbit-decisions-field orbit-decisions-deadline-field");
    element(deadline, "span", t("Deadline"), "orbit-ui-field-label");
    const when = element(deadline, "div", undefined, "orbit-decisions-deadline-row");
    editing.deadline = dateField(when, { value: localDate(values.closesAt), placeholder: t("No deadline"), label: t("Deadline"),
      onChange: () => { editing.time.disabled = !editing.deadline.value; this.renderEditEffects(); } });
    editing.time = element(when, "input", undefined, "orbit-decisions-time-input");
    editing.time.type = "time";
    editing.time.value = localTime(values.closesAt) || "23:59";
    editing.time.setAttribute("aria-label", t("Time"));
    editing.time.disabled = !editing.deadline.value;
    editing.time.addEventListener("change", () => this.renderEditEffects());
    editing.quorum = field(grid, "Quorum", "Minimum counted voters before the vote can end. Zero means no minimum.");
    editing.quorum.type = "number";
    editing.quorum.min = "0";
    editing.quorum.step = "1";
    editing.quorum.value = String(values.quorum ?? 1);
    editing.quorum.addEventListener("input", () => this.renderEditEffects());
    editing.eligible = [...(values.eligible || [])];
    const voters = element(grid, "div", undefined, "orbit-ui-field is-wide orbit-decisions-participants");
    element(voters, "span", t("Eligible voters"), "orbit-ui-field-label");
    const people = element(voters, "div", undefined, "orbit-decisions-voter-picker");
    const renderVoters = () => {
      people.replaceChildren();
      const api = provider(app);
      for (const login of editing.eligible) person(people, api, login);
      if (!editing.eligible.length) element(people, "span", t("All identified members can vote"), "orbit-decisions-voter-hint");
      const button = kitButton(people, editing.eligible.length ? "Change" : "Choose voters", () => api?.pickMembers?.(editing.eligible, selected => {
        editing.eligible = [...new Set(selected)];
        renderVoters();
        this.renderEditEffects();
      }), { icon: "users", mods: ["small"] });
      if (!canPickMembers(api)) {
        button.disabled = true;
        button.title = t("Enable Orbit Identity with API v1, then refresh this decision.");
      }
    };
    renderVoters();
    editing.other = checkbox(form, "Allow Other with a written answer", values.allowOther !== false);
    editing.other.addEventListener("change", () => this.renderEditEffects());
    // Stable hooks for tests and the guide's screenshots: data-field names each field of the edit.
    for (const [name, control] of [["options", editing.list], ["mode", editing.mode], ["deadline", editing.deadline], ["time", editing.time], ["quorum", editing.quorum], ["voters", people], ["other", editing.other]]) control.dataset.field = name;
    // What saving does to the ballots already cast, kept current while editing.
    editing.effects = element(form, "div", undefined, "orbit-decisions-edit-effects");
    editing.effects.setAttribute("role", "status");
    editing.status = feedbackLine(form);
    this.syncEditRows();
  }

  addEditRow(label, id, after = null) {
    const editing = this.editing;
    if (!editing || editing.rows.length >= 20) return null;
    const row = element(editing.list, "div", undefined, "orbit-decisions-option-row");
    const grip = element(row, "span", undefined, "orbit-decisions-drag");
    grip.setAttribute("aria-hidden", "true");
    grip.title = t("Drag to reorder");
    if (typeof setIcon === "function") setIcon(grip, "grip-vertical");
    element(row, "span", undefined, "orbit-decisions-option-mark");
    const input = element(row, "input");
    input.type = "text";
    input.value = label;
    const entry = { id, row, input };
    entry.remove = iconButton(row, "x", "Remove option", () => this.removeEditRow(entry));
    entry.remove.tabIndex = -1;
    input.addEventListener("input", () => this.renderEditEffects());
    input.addEventListener("keydown", event => {
      if (event.isComposing) return;
      if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) { event.preventDefault(); this.moveEditRow(entry, event.key === "ArrowUp" ? -1 : 1); }
      else if (event.key === "Enter" && !(event.metaKey || event.ctrlKey)) { event.preventDefault(); this.addEditRow("", "", entry)?.input.focus(); }
      else if (event.key === "Backspace" && !input.value && editing.rows.length > 2) { event.preventDefault(); this.removeEditRow(entry); }
    });
    // Drag and drop: a row drags only from its handle, so selecting text in its field keeps working.
    grip.addEventListener("pointerdown", () => { row.draggable = true; });
    grip.addEventListener("pointerup", () => { row.draggable = false; });
    row.addEventListener("dragstart", event => {
      editing.dragging = entry;
      row.classList.add("is-dragging");
      if (event.dataTransfer) { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", input.value); }
    });
    row.addEventListener("dragend", () => {
      row.draggable = false;
      row.classList.remove("is-dragging");
      editing.dragging = null;
      for (const item of editing.rows) delete item.row.dataset.drop;
    });
    row.addEventListener("dragover", event => {
      if (!editing.dragging || editing.dragging === entry) return;
      event.preventDefault();
      const box = row.getBoundingClientRect?.(), place = box && event.clientY > box.top + box.height / 2 ? "after" : "before";
      if (row.dataset.drop !== place) row.dataset.drop = place;
    });
    row.addEventListener("dragleave", () => { delete row.dataset.drop; });
    row.addEventListener("drop", event => {
      event.preventDefault();
      const moving = editing.dragging, place = row.dataset.drop;
      delete row.dataset.drop;
      if (!moving || moving === entry) return;
      editing.rows.splice(editing.rows.indexOf(moving), 1);
      editing.rows.splice(editing.rows.indexOf(entry) + (place === "after" ? 1 : 0), 0, moving);
      this.syncEditRows();
      moving.input.focus();
    });
    editing.rows.splice(after ? editing.rows.indexOf(after) + 1 : editing.rows.length, 0, entry);
    this.syncEditRows();
    return entry;
  }

  removeEditRow(entry) {
    const editing = this.editing;
    if (!editing || editing.rows.length <= 2) return;
    const index = editing.rows.indexOf(entry);
    editing.rows.splice(index, 1);
    entry.row.remove();
    this.syncEditRows();
    editing.rows[Math.max(0, index - 1)]?.input.focus();
  }

  moveEditRow(entry, step) {
    const rows = this.editing?.rows, index = rows ? rows.indexOf(entry) : -1, next = index + step;
    if (index < 0 || next < 0 || next >= rows.length) return;
    rows.splice(index, 1);
    rows.splice(next, 0, entry);
    this.syncEditRows();
    entry.input.focus();
  }

  // The rows in their order, numbered, with the marks of the voting mode, removal down to two and adding up to twenty.
  syncEditRows() {
    const editing = this.editing;
    if (!editing?.list) return;
    const shown = [...editing.list.children];
    if (shown.length !== editing.rows.length || editing.rows.some((entry, index) => shown[index] !== entry.row)) for (const entry of editing.rows) editing.list.appendChild(entry.row);
    editing.list.classList.toggle("is-multiple", editing.mode?.value === "multiple");
    editing.rows.forEach((entry, index) => {
      entry.input.placeholder = t("Option {number}", { number: index + 1 });
      entry.input.setAttribute("aria-label", t("Option {number}", { number: index + 1 }));
      entry.remove.disabled = editing.rows.length <= 2;
    });
    if (editing.addButton) editing.addButton.disabled = editing.rows.length >= 20;
    this.renderEditEffects();
  }

  // The edited definition, checked like a new decision's; options without an ID get IDs this decision never used. A
  // deadline shown to the minute keeps its stored value.
  editValues(decision = this.lastDecision) {
    const editing = this.editing, values = decision.values;
    const title = this.titleInput.value.trim();
    const rows = editing.rows.map(entry => ({ id: entry.id || undefined, label: entry.input.value.replace(/\s+/g, " ").trim() })).filter(row => row.label);
    const problem = checkVote(title, rows.map(row => row.label));
    if (problem) throw new Error(problem);
    const eligible = [...new Set(editing.eligible)];
    if (eligible.some(login => !validLogin(login))) throw new Error("Use valid GitHub logins for eligibility, not names or email addresses.");
    const quorum = Number(editing.quorum.value);
    if (!String(editing.quorum.value).trim() || !Number.isSafeInteger(quorum) || quorum < 0 || quorum > 10000) throw new Error("Quorum must be a nonnegative whole number.");
    checkQuorum(provider(this.plugin.app), quorum, eligible);
    const original = values.closesAt || "";
    let closesAt = deadlineIso(editing.deadline.value, editing.time.value);
    if (original && closesAt && Math.floor(Date.parse(original) / 60000) === Math.floor(Date.parse(closesAt) / 60000)) closesAt = original;
    if (closesAt !== original && closesAt && Date.parse(closesAt) <= Date.now()) throw new Error("Choose a deadline in the future.");
    return { title, options: assignOptionIds(decision, rows), mode: editing.mode.value === "multiple" ? "multiple" : "single", allowOther: editing.other.checked, eligible, quorum, closesAt };
  }

  // What saving does, kept current while editing: the ballots it voids (who and why), whether the voters are asked to
  // check their vote again, or that cast votes stay as they are.
  renderEditEffects() {
    const editing = this.editing, decision = this.lastDecision;
    if (!editing?.effects || !decision) return;
    const api = provider(this.plugin.app), box = editing.effects;
    let patch = null;
    try { patch = definitionChanges(decision.values, this.editValues(decision)); } catch (_) { patch = null; }
    const changed = Boolean(patch) && Object.keys(patch).length > 0, lines = [];
    // An invalid draft keeps Save available, so saving names the problem.
    this.editSaveButton.disabled = this.busy || (Boolean(patch) && !changed);
    if (changed) {
      const effects = editEffects(decision, decisionRecords(api, "ballot", decision.id), patch, Date.now(), { format: teamOf(api).decisionFormat });
      for (const reason of Object.keys(VOID_EFFECTS)) {
        const actors = effects.voided.filter(entry => entry.reason === reason).map(entry => entry.actor);
        if (actors.length) lines.push([t(VOID_EFFECTS[reason], { names: namesOf(api, actors) }), "warning"]);
      }
      if (effects.recheck && effects.counted.length) lines.push([t("The question, options, voting mode or Other change: everyone who voted ({count}) is asked to check their vote again.", { count: effects.counted.length }), ""]);
      if (effects.restored.length) lines.push([t("{names}: their votes count again.", { names: namesOf(api, effects.restored.map(entry => entry.actor)) }), ""]);
      if (!lines.length) lines.push([t("Votes already cast stay as they are."), ""]);
    } else if (patch) lines.push([t("Nothing has changed yet."), "muted"]);
    box.replaceChildren();
    const stale = editing.revision !== this.decisionRevision;
    box.hidden = !lines.length && !stale;
    if (lines.length) {
      element(box, "div", t("When you save"), "orbit-decisions-edit-effects-title");
      const list = element(box, "ul", undefined, "orbit-decisions-edit-effects-list");
      for (const [text, tone] of lines) { const item = element(list, "li", text); if (tone) item.dataset.tone = tone; }
    }
    // Another device changed the vote meanwhile: saving is refused, and the edit stays here until cancelled.
    if (stale) element(box, "p", t("This vote changed elsewhere since you started editing. Cancel and edit again to keep the newer version."), "orbit-decisions-edit-stale");
  }

  // Edit mode replaces the dialog's sections and footer (.is-editing); a vote that can no longer be edited (closed,
  // archived, or editing switched off) ends it with a note.
  renderEditMode(values, decision, unavailable) {
    if (this.editing && !this.busy && (!this.canEditDefinition || unavailable)) {
      this.editing = null;
      if (!this.editingContext) this.releaseKeys();
      report(this.ownerStatus, t("Editing stopped: this vote can no longer be edited."), "error");
    }
    const editing = Boolean(this.editing);
    this.root.classList.toggle("is-editing", editing);
    this.editEl.hidden = !editing;
    this.titleInput.hidden = !editing;
    this.titleEl.hidden = editing;
    this.editActions.hidden = !editing;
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
    const editing = this.editing;
    if (!editing || this.busy) return;
    if (!this.canManage) throw new Error("Only the owner can update a conflict-free decision.");
    const actor = this.actor;
    // The draft is checked first, so a problem leaves the form as it is.
    this.editValues();
    this.busy = true;
    this.editSaveButton.setAttribute("aria-busy", "true");
    this.refresh();
    let saved = null;
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor) || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (decision.archived || pageDeleted(this.plugin.app, decision)) throw new Error("This decision is archived. Restore it before changing it, voting or commenting.");
      if (!["draft", "open"].includes(decision.values.status)) throw new Error("Only a draft or an open vote can change. Reopen voting first.");
      if (teamOf(api).decisionFormat < 2) throw new Error(EDITING_OFF);
      if (!sameHeads(decision.heads, editing.heads)) throw new Error("This vote changed elsewhere since you started editing. Cancel and edit again to keep the newer version.");
      const patch = definitionChanges(decision.values, this.editValues(decision));
      if (Object.keys(patch).length) Object.assign(patch, withMovedLinks(api, decision.values, patch));
      if (Object.keys(patch).length) await queued(this.plugin, () => api.mutate("decision", this.id, patch, { expectedHeads: decision.heads }));
      saved = patch;
    } finally {
      this.busy = false;
      this.editSaveButton.removeAttribute("aria-busy");
      if (saved && this.editing === editing) this.endEdit(); else this.refresh();
    }
    report(this.ownerStatus, t(RECHECK.some(name => Object.hasOwn(saved, name)) ? "Saved. Everyone who voted is asked to check their vote again." : "Saved."));
    this.editButton?.focus?.();
  }
}

module.exports = DecisionEdit;
