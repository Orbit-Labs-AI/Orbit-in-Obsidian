"use strict";

// Task editor and detail dialogs.
const { Component, setIcon } = require("obsidian");
const { canEdit, PERMISSIONS } = require("../../orbit-collab-core/permissions");
const { t } = require("../../orbit-collab-core/i18n");
const { STATUSES, PRIORITIES, newId, safeNotePath } = require("./core");
const {
  VIEW_TYPE, TASK_FIELDS, PERMISSION_LABELS, DEFAULT_TASK, element, button, input, select, property, titleCase, conflicted, same, copy,
  short, taskTitle, friendly, richText, renderMarkdown, recordEntries, fieldLabel, fieldValue, canWriteTask, nextRank,
  changedFields, assertUnchanged, renderConflicts, assigneesOf, errorText, isOverdue, dueLabel, subtaskProgress, taskLocation, openTaskLocation,
  pickAssignees, iconLabel, commentsApi, commentsPlaceholder,
} = require("./ui");
const { BoardModal } = require("./modals");

// Data-format default from Identity's member folders; shown only as the save destination hint.
const MEMBER_ROOT = "团队/成员与分工";

class TaskEditorModal extends BoardModal {
  constructor(plugin, record = null, defaults = {}, options = {}) {
    super(plugin);
    this.record = record ? copy(record) : null;
    this.id = record?.id || newId();
    this.defaults = defaults;
    this.options = options;
    this.saving = false;
    this.error = "";
  }

  onOpen() {
    this.render();
    this.watch(() => this.updateLive());
  }

  manualRank() {
    if (typeof this.options.manualRank === "boolean") return this.options.manualRank;
    return this.app.workspace?.getLeavesOfType?.(VIEW_TYPE)?.[0]?.view?.state?.sortBy === "rank";
  }

  render() {
    this.contentEl.replaceChildren();
    this.mount(this.record ? (conflicted(this.record) ? "Resolve task conflicts" : "Edit task") : this.defaults.parentId ? "New subtask" : "New task");
    this.contentEl.classList.add("orbit-board-task-editor");
    const snapshot = this.plugin.snapshot();
    this.base = copy(this.record?.values || {});
    const initial = { ...copy(DEFAULT_TASK), ...(this.record ? this.base : { assignee: snapshot.actor || "", rank: nextRank(snapshot.tasks), ...this.defaults }) };
    this.selectedAssignees = [...(this.record?.assignees || (!this.record && initial.assignees) || (initial.assignee ? [initial.assignee] : []))];
    this.conflictBase = copy(this.record?.conflicts || {});
    this.blockedOrder = [...(initial.blockedBy || [])];
    this.controls = {};
    this.wraps = {};
    this.resolutions = {};
    this.live = element(this.contentEl, "div", "orbit-board-banner");
    this.live.setAttribute("role", "status");
    this.latest = element(this.contentEl, "details", "orbit-board-latest");
    element(this.latest, "summary", "", "Latest saved values (your inputs below are not replaced)");
    this.latestBody = element(this.latest, "dl", "orbit-board-detail-properties");
    const reload = this.reload = button(this.contentEl, "Replace inputs with latest", () => { void this.attempt("Replace inputs with latest", async () => {
      const api = await this.plugin.readyProvider();
      const record = api.get("task", this.id);
      if (!record) throw new Error("This task is no longer available.");
      if (this.disposed) return;
      this.record = copy(record);
      this.render();
    }, reload); }, "orbit-board-reload");
    this.reload.title = t("Explicitly discard this editor's unsaved inputs and load the latest saved task");
    const form = element(this.contentEl, "form", "orbit-board-form");
    let grid = element(form, "div", "orbit-board-properties");
    // Hints live in placeholders and title tooltips, not as help text under every field.
    const add = (name, label, type = "text", { wide = false, hint = "", placeholder = "" } = {}) => {
      const wrap = property(grid, label, "", wide);
      let control;
      if (type === "textarea") {
        control = element(wrap, "textarea");
        control.rows = name === "description" ? 5 : 3;
        control.value = initial[name];
      } else if (name === "status" || name === "priority") {
        control = select(wrap, (name === "status" ? STATUSES : PRIORITIES).map((id) => [id, titleCase(id)]), initial[name]);
      } else if (name === "decisionId" || name === "parentId") {
        control = select(wrap, [["", name === "parentId" ? "No parent task" : "No linked decision"], ...recordEntries(name === "parentId" ? snapshot.tasks.filter(task => task.id !== this.id && !["mention", "request"].includes(task.nativeKind)) : snapshot.decisions, name === "parentId" ? "Unavailable task" : "Unavailable decision")], initial[name]);
      } else if (name === "permission") {
        control = select(wrap, PERMISSIONS.map(id => [id, PERMISSION_LABELS[id]]), initial[name]);
      } else if (name === "blockedBy") {
        control = element(wrap, "select");
        control.multiple = true;
        control.size = 4;
        const tasks = snapshot.tasks.filter((record) => record.id !== this.id);
        const ids = new Set(tasks.map((record) => record.id));
        for (const id of initial.blockedBy || []) if (!ids.has(id)) tasks.push({ id, values: { title: t("Unavailable task") } });
        for (const [id, text] of recordEntries(tasks, "Unavailable task")) {
          const option = element(control, "option", "", text);
          option.value = id;
          option.selected = (initial.blockedBy || []).includes(id);
        }
      } else {
        control = input(wrap, type, name === "labels" ? (initial.labels || []).join(", ") : initial[name]);
      }
      if (hint) control.title = t(hint);
      if (placeholder) control.placeholder = t(placeholder);
      this.controls[name] = control;
      this.wraps[name] = wrap;
      return control;
    };
    // Core fields: title, status, assignees, priority and due date.
    const title = add("title", "Title", "text", { wide: true });
    title.required = true;
    add("status", "Status", "select").addEventListener("change", () => this.updateDestination());
    const people = property(grid, "Assigned to", "");
    const assignee = input(people, "hidden", initial.assignee); this.controls.assignee = assignee;
    const avatars = element(people, "span", "orbit-board-people");
    const editable = snapshot.canWrite && (!this.record || canWriteTask(this.record, snapshot.actor, true));
    const renderPeople = () => {
      avatars.replaceChildren(); const api = this.plugin.provider();
      const choose = () => {
        const current = this.plugin.provider();
        const chosen = selected => {
          this.selectedAssignees = selected; assignee.value = selected[0] || ""; renderPeople(); this.updateDestination();
          if (this.resolutions.assignee?.value) this.resolutions.assignee.value = "edited";
        };
        if (this.record && !this.record.source) current?.pickMember(login => chosen(login ? [login] : []), true);
        else current?.pickMembers(this.selectedAssignees, chosen);
      };
      for (const id of this.selectedAssignees.length ? this.selectedAssignees : [""]) api?.renderPerson?.(avatars, id, editable ? { onClick: choose } : {});
    };
    renderPeople();
    this.renderAssignees = renderPeople;
    add("priority", "Priority", "select");
    add("due", "Due date", "date");
    const advanced = element(form, "details", "orbit-board-advanced");
    element(advanced, "summary", "", "Advanced fields");
    const section = (label, columns) => {
      const region = element(advanced, "section", "orbit-board-field-section");
      if (label) element(region, "h3", "", label);
      grid = element(region, "div", `orbit-board-properties${columns === 3 ? " is-triple" : ""}`);
    };
    section("", 1);
    add("description", "Description", "textarea", { wide: true, placeholder: "Markdown and LaTeX are supported." });
    section("Context and planning", 3);
    add("project", "Project");
    add("cycle", "Cycle");
    add("labels", "Labels", "text", { placeholder: "Separate labels with commas." });
    section("Relationships", 3);
    add("parentId", "Parent task", "select", { hint: "Subtasks keep their own status and remain visible when their parent is elsewhere." }).addEventListener("change", () => this.updateDestination());
    add("blockedBy", "Blocked by", "select", { hint: "Select task dependencies. Use Ctrl/Cmd to select or clear individual items; keyboard navigation is supported." });
    add("decisionId", "Linked decision", "select", { hint: "Link an existing shared decision. This does not set its outcome." });
    add("note", "Linked note", "text", { wide: true, placeholder: "Folder/Note.md", hint: "Existing vault-relative Markdown path, for example Projects/Launch.md. Opening never creates a note." });
    section("Access and organization", 3);
    add("permission", "Permissions", "select", { hint: "Local collaboration rules, not a repository access control." });
    this.controls.permission.disabled = Boolean(this.record && this.record.values.owner !== snapshot.actor);
    add("archived", "Archived", "checkbox", { hint: "Hidden from the board unless Include archived is enabled." });
    const rankInput = add("rank", "Rank", "number", { hint: "Finite number; lower ranks appear first in Manual rank order." });
    rankInput.step = "any";
    rankInput.required = true;
    // Rank matters only for Manual rank order; a rank conflict still shows it.
    this.wraps.rank.hidden = !this.manualRank() && !this.conflictBase.rank;
    if (this.record?.source?.documentTask) {
      this.controls.note.disabled = true;
      element(advanced, "p", "orbit-board-help", "Document tasks edit frontmatter only. Review status and original prose are preserved.");
    } else if (this.record?.source && !this.record.source.managed) {
      for (const field of TASK_FIELDS.filter(key => !["title", "status", "assignee"].includes(key))) this.controls[field].disabled = true;
      element(advanced, "p", "orbit-board-help", "Inline tasks keep their original Markdown. Advanced fields belong to task notes; editing never silently converts a note.");
    }
    if (!editable) for (const control of Object.values(this.controls)) control.disabled = true;
    this.initialControls = Object.fromEntries(TASK_FIELDS.map((field) => [field, this.rawField(field)]));
    const conflictKeys = Object.keys(this.conflictBase);
    this.unsupported = conflictKeys.filter((key) => !TASK_FIELDS.includes(key));
    advanced.open = conflictKeys.some(key => !["title", "status", "assignee", "priority", "due"].includes(key));
    if (conflictKeys.length) {
      const region = element(form, "section", "orbit-board-resolution");
      element(region, "h3", "", "Choose every conflicting field explicitly");
      element(region, "p", "orbit-board-help", "Pick a recorded version or confirm your edited value. All versions remain in history.");
      renderConflicts(region, this.record, snapshot);
      for (const field of conflictKeys.filter((key) => TASK_FIELDS.includes(key))) {
        const candidates = this.conflictBase[field];
        const pick = select(property(region, fieldLabel(field)), [
          ["", "Choose a resolution…"],
          ...candidates.map((candidate, index) => [String(index), `@${candidate.actor} · ${short(fieldValue(field, candidate.value, snapshot), 80)}`]),
          ["edited", "Use my edited value above"],
        ], "");
        pick.required = true;
        pick.addEventListener("change", () => {
          if (pick.value !== "" && pick.value !== "edited") this.setField(field, candidates[Number(pick.value)].value);
        });
        this.controls[field].addEventListener("input", () => { if (pick.value !== "") pick.value = "edited"; });
        this.controls[field].addEventListener("change", () => { if (pick.value !== "") pick.value = "edited"; });
        this.resolutions[field] = pick;
      }
    }
    this.destination = element(form, "p", "orbit-board-help orbit-board-task-destination");
    this.updateDestination();
    const footer = element(form, "div", "orbit-board-modal-actions");
    button(footer, "Cancel", () => this.close());
    this.save = element(footer, "button", "mod-cta", conflictKeys.length ? "Resolve and save" : "Save task");
    this.save.type = "submit";
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!this.saving) void this.attempt("Save task", () => this.submit(), this.save);
    });
    this.updateLive();
    title.focus();
  }

  // Explicit actions report errors in this dialog's status line, never as a toast.
  attempt(label, action, control) {
    return this.plugin.run(label, async () => {
      this.error = "";
      try { await action(); }
      catch (error) { this.error = `${t(label)}: ${errorText(error)}`; }
      if (!this.disposed) this.updateLive();
    }, control);
  }

  // New tasks go to the first assignee's member task document, under the heading of the chosen status.
  updateDestination() {
    if (!this.destination) return;
    let text = "";
    // Earlier per-task notes have generated file names, so only readable source paths are shown.
    if (this.record) text = this.record.source?.path && !(this.record.source.managed && !this.record.source.personal) ? t("Saved in {path}", { path: friendly(this.record.source.path) }) : "";
    else {
      const snapshot = this.plugin.snapshot(), login = this.selectedAssignees[0] || snapshot.actor || "";
      const label = snapshot.members.find(member => member.id === login)?.values.label || login, status = t(titleCase(this.controls.status?.value || "todo"));
      // Identity keeps an unassigned subtask in its parent's member document.
      const parentId = this.controls.parentId?.value, parent = !this.selectedAssignees.length && parentId ? snapshot.tasks.find(task => task.id === parentId) : null;
      if (parent?.source?.personal && parent.source.path) text = t("Saved to {path} under “{status}”.", { path: friendly(parent.source.path), status });
      else if (login) text = t("Saved to {path} under “{status}”.", { path: `${MEMBER_ROOT}/${label} (@${login})/任务与待办.md`, status });
    }
    this.destination.textContent = text;
    this.destination.hidden = !text;
  }

  setField(field, value) {
    const control = this.controls[field];
    if (field === "archived") control.checked = Boolean(value);
    else if (field === "assignee") { control.value = value ?? ""; this.selectedAssignees = value ? [value] : []; this.renderAssignees?.(); this.updateDestination(); }
    else if (field === "labels") control.value = (value || []).join(", ");
    else if (field === "blockedBy") {
      this.blockedOrder = [...(value || [])];
      for (const id of value || []) {
        if (![...control.options].some((option) => option.value === id)) {
          const option = element(control, "option", "", t("Unavailable task"));
          option.value = id;
        }
      }
      for (const option of control.options) option.selected = (value || []).includes(option.value);
    } else if (control.tagName === "SELECT") {
      if (![...control.options].some((option) => option.value === String(value))) {
        const option = element(control, "option", "", fieldValue(field, value, this.plugin.snapshot()));
        option.value = String(value);
      }
      control.value = value ?? "";
    } else control.value = value ?? "";
  }

  rawField(field) {
    const control = this.controls[field];
    if (field === "archived") return control.checked;
    if (field === "blockedBy") return [...control.selectedOptions].map((option) => option.value);
    return control.value;
  }

  draft() {
    const values = {};
    for (const field of TASK_FIELDS) {
      const control = this.controls[field];
      const resolution = this.resolutions[field]?.value;
      if (resolution && resolution !== "edited") {
        values[field] = copy(this.conflictBase[field][Number(resolution)].value);
        continue;
      }
      // Do not normalize or reorder stored fields that the user did not edit.
      if (this.record && Object.prototype.hasOwnProperty.call(this.base, field) && same(this.rawField(field), this.initialControls[field])) {
        values[field] = copy(this.base[field]);
        continue;
      }
      if (field === "archived") values[field] = control.checked;
      else if (field === "rank") values[field] = control.value.trim() ? Number(control.value) : NaN;
      else if (field === "labels") values[field] = [...new Set(control.value.split(",").map((label) => label.trim()).filter(Boolean))];
      else if (field === "blockedBy") {
        const selected = [...control.selectedOptions].map((option) => option.value);
        values[field] = [...this.blockedOrder.filter((id) => selected.includes(id)), ...selected.filter((id) => !this.blockedOrder.includes(id))];
      } else values[field] = field === "description" ? control.value : control.value.trim();
    }
    if ((!this.record || this.record.source) && !same(this.selectedAssignees, this.record?.assignees || [])) values.assignees = [...this.selectedAssignees];
    if (!values.title) throw new Error("Enter a title.");
    if (!Number.isFinite(values.rank)) throw new Error("Rank must be a finite number.");
    if (values.note && !safeNotePath(values.note)) throw new Error("Use a safe vault-relative Markdown path.");
    return values;
  }

  updateLive() {
    const snapshot = this.plugin.snapshot();
    const current = snapshot.tasks.find((task) => task.id === this.id);
    const changed = this.record && (!current || !same(this.record.heads, current.heads) || !same(this.base, current.values) || !same(this.conflictBase, current.conflicts || {}));
    // The status line appears only when it has something to say.
    const message = this.error || (this.unsupported.length ? t("Cannot resolve these fields in this version: {fields}. Update the plugin; no write is allowed.", { fields: this.unsupported.map(fieldLabel).join(", ") })
      : !snapshot.canWrite ? snapshot.reason : changed ? "This task changed elsewhere. Your inputs are kept. Review the latest values before saving."
        : conflicted(this.record) ? "Normal edits are blocked until all conflicts are explicitly resolved." : "");
    this.live.textContent = t(message);
    this.live.hidden = !message;
    this.live.classList.toggle("is-error", Boolean(this.error));
    this.latest.hidden = !changed;
    this.latestBody.replaceChildren();
    if (current) for (const field of TASK_FIELDS) {
      element(this.latestBody, "dt", "", fieldLabel(field));
      element(this.latestBody, "dd", "", fieldValue(field, current.values[field], snapshot));
    }
    else element(this.latestBody, "dd", "", "Task unavailable");
    this.reload.hidden = !changed;
    this.reload.disabled = !snapshot.available || this.saving;
    this.save.disabled = !snapshot.canWrite || (current && !canWriteTask(current, snapshot.actor, true)) || this.unsupported.length > 0 || this.saving;
  }

  async submit() {
    this.saving = true;
    try {
      const draft = this.draft();
      const api = await this.plugin.readyProvider(true);
      let patch = draft;
      let resolve = false;
      if (this.record) {
        const current = api.get("task", this.id);
        if (!current) throw new Error("Task unavailable. Your inputs are kept.");
        if (!canWriteTask(current, api.getActor(), true)) throw new Error("You do not have permission to edit this item.");
        if (!same(this.conflictBase, current.conflicts || {})) throw new Error("The conflict state changed. Review and explicitly reload the latest task; your inputs are kept.");
        const conflictKeys = Object.keys(this.conflictBase);
        if (this.unsupported.length) throw new Error("This version cannot resolve all conflicting fields.");
        for (const key of conflictKeys) if (!this.resolutions[key]?.value) throw new Error(t("Choose a resolution for {field}.", { field: fieldLabel(key) }));
        patch = changedFields(this.base, draft);
        for (const key of conflictKeys) patch[key] = draft[key];
        assertUnchanged(this.base, current.values, Object.keys(patch).filter((key) => !conflictKeys.includes(key)));
        resolve = conflictKeys.length > 0;
      }
      // Optional fields must not be added by simply opening an older record.
      if (this.record) for (const field of ["parentId", "permission"]) {
        if (!Object.hasOwn(this.base, field) && same(this.rawField(field), this.initialControls[field])) delete patch[field];
      }
      if (Object.keys(patch).length) await api.mutate("task", this.id, patch, { resolve, ...(this.record ? { expectedHeads: this.record.heads } : {}) });
      this.plugin.notify();
      this.close();
    } finally {
      this.saving = false;
      if (!this.disposed) this.updateLive();
    }
  }
}

// Concise details: header facts, one jump to the source, the linked note as a plain link, and the inline discussion.
class TaskDetailModal extends BoardModal {
  constructor(plugin, id) {
    super(plugin);
    this.id = id;
    this.error = "";
  }

  onOpen() {
    this.mount("Task details");
    this.contentEl.classList.add("orbit-board-task-detail");
    this.facts = element(this.contentEl, "div", "orbit-board-task-facts");
    this.toolbar = element(this.contentEl, "div", "orbit-board-task-toolbar");
    this.banner = element(this.contentEl, "p", "orbit-board-banner");
    this.banner.setAttribute("role", "status");
    this.summary = element(this.contentEl, "section", "orbit-board-task-summary");
    // The discussion stays inline in this dialog, open by default, never routed to another panel.
    this.thread = element(this.contentEl, "section", "orbit-board-task-thread");
    this.discussion = null; this.threadApi = undefined;
    this.mountDiscussion();
    this.watch(() => this.update());
    this.update();
  }

  // Orbit Comments renders the thread; without it the dialog shows one muted line. Another instance remounts it.
  mountDiscussion() {
    const api = commentsApi(this.app);
    if (api === this.threadApi) return;
    this.discussion?.(); this.discussion = null; this.threadApi = api;
    this.thread.replaceChildren();
    if (!api) { commentsPlaceholder(this.thread); return; }
    const record = this.plugin.snapshot().tasks.find(task => task.id === this.id);
    this.discussion = api.renderDiscussion(this.thread, { app: this.app, owner: this.renderOwner, topicKind: "task", topicId: this.id, sourcePath: record?.source?.path || record?.values.note || "", drafts: this.plugin.drafts, notify: () => this.plugin.notify(), initiallyOpen: true });
  }

  // Explicit actions report errors in this dialog's status line.
  attempt(label, action, control) {
    return this.plugin.run(label, async () => {
      try { await action(); this.error = ""; }
      catch (error) { this.error = `${t(label)}: ${errorText(error)}`; }
    }, control);
  }

  update() {
    const snapshot = this.plugin.snapshot();
    const record = snapshot.tasks.find((task) => task.id === this.id);
    this.mountDiscussion(); this.discussion?.refresh?.();
    const message = this.error || (!snapshot.available ? snapshot.reason : !record ? "Task unavailable. Your unsent comment is kept."
      : conflicted(record) ? "This task has concurrent conflicting fields. It is outside board counts and cannot be moved or edited normally." : !snapshot.canWrite ? snapshot.reason : "");
    this.banner.textContent = t(message);
    this.banner.hidden = !message;
    // Rebuild only when the task changed, so a refresh never closes an open select or replaces focus.
    const signature = JSON.stringify([record?.heads, record?.values, record?.assignees, record?.conflicts, record?.progress, snapshot.canWrite, snapshot.actor, snapshot.tasks.length, snapshot.decisions.length, this.error]);
    if (signature === this.signature) return;
    this.signature = signature;
    for (const part of [this.facts, this.toolbar, this.summary]) part.replaceChildren();
    if (this.summaryOwner) this.renderOwner.removeChild(this.summaryOwner);
    this.summaryOwner = new Component(); this.renderOwner.addChild(this.summaryOwner);
    if (!record) return;
    const value = record.values, native = ["mention", "request"].includes(record.nativeKind);
    const writable = snapshot.canWrite && !conflicted(record) && canWriteTask(record, snapshot.actor);
    this.heading.replaceChildren();
    renderMarkdown(this.app, this.heading, richText(record), record.source?.path || value.note, this.summaryOwner);
    this.renderFacts(record, snapshot, writable, native);
    this.renderToolbar(record, snapshot, writable, native);
    if (value.documentReview) element(this.summary, "p", "orbit-board-help", "Document review is pending; task completion does not clear it.");
    const body = record.conflicts?.description ? t("Description has conflicting versions.") : record.source && !record.source.managed ? richText(record, true) : value.description;
    if (String(body || "").trim()) renderMarkdown(this.app, this.summary, body, record.source?.path || value.note, this.summaryOwner);
    this.renderDetails(record, snapshot);
    renderConflicts(this.summary, record, snapshot);
    if (record.source && !record.source.managed) this.plugin.documentControls(this.summary, record);
  }

  // Status, assignees, priority, due date and subtask progress.
  renderFacts(record, snapshot, writable, native) {
    const value = record.values;
    const status = select(this.facts, STATUSES.map(id => [id, titleCase(id)]), value.status);
    status.classList.add("dropdown", "orbit-board-task-status");
    status.setAttribute("aria-label", t("Status"));
    status.disabled = !writable || native;
    status.addEventListener("change", () => {
      const next = status.value;
      void this.attempt("Change status", async () => {
        const api = await this.plugin.readyProvider(true), current = api.get("task", this.id);
        if (!current || conflicted(current) || !same(current.heads, record.heads)) throw new Error("The task changed since it was displayed. Review its current column and retry the move.");
        if (!canEdit(current, api.getActor())) throw new Error("You do not have permission to edit this item.");
        await api.mutate("task", this.id, { status: next }, { expectedHeads: record.heads });
      }, status);
    });
    const people = element(this.facts, "span", "orbit-board-people"), api = this.plugin.provider();
    const choose = writable && !native ? () => pickAssignees(this.plugin, record, action => this.attempt("Assign members", action)) : null;
    for (const id of assigneesOf(record).length ? assigneesOf(record) : [""]) api?.renderPerson?.(people, id, choose ? { onClick: choose } : {});
    if (value.priority && value.priority !== "none") {
      const priority = iconLabel(this.facts, "orbit-board-task-priority", "flag", t("Priority: {priority}", { priority: t(titleCase(value.priority)) }), false);
      priority.dataset.priority = value.priority;
    }
    if (value.due) iconLabel(this.facts, "orbit-board-due", "calendar", t("Due {date}", { date: dueLabel(value.due) }), false).classList.toggle("is-overdue", isOverdue(value));
    const progress = subtaskProgress(record, snapshot.tasks);
    if (progress.total) iconLabel(this.facts, "orbit-board-subtasks", "list-checks", t("{done} of {total} subtasks done", progress), false);
  }

  renderToolbar(record, snapshot, writable, native) {
    const value = record.values;
    const action = (glyph, label, run, cta = false) => {
      const control = button(this.toolbar, "", () => { void this.attempt(label, run, control); }, cta ? "mod-cta" : "");
      setIcon(element(control, "span", "orbit-board-glyph"), glyph);
      element(control, "span", "", label);
      return control;
    };
    if (taskLocation(record)) action("arrow-up-right", "Open in document", async () => { await openTaskLocation(this.plugin, record); this.close(); });
    if (native) {
      action("list-plus", "Create personal task", () => this.plugin.promote(record), true).disabled = !snapshot.canWrite;
    } else {
      const edit = action("pencil", conflicted(record) ? "Resolve conflicts" : "Edit task", () => new TaskEditorModal(this.plugin, record).open());
      edit.disabled = !snapshot.canWrite || !canWriteTask(record, snapshot.actor, true);
      action("list-plus", "Add subtask", () => new TaskEditorModal(this.plugin, null, { parentId: record.id, assignee: assigneesOf(record)[0] || "", assignees: assigneesOf(record) }).open()).disabled = !writable;
    }
    if (value.decisionId) action("vote", "View linked decision", () => this.plugin.openDecision(value.decisionId));
    else action("vote", "Propose decision", () => this.plugin.propose(record.id)).disabled = !writable;
    // A linked note that differs from the source is a plain link, not a separate labeled item.
    if (record.source?.path && value.note && value.note !== record.source.path) {
      const link = element(this.toolbar, "a", "orbit-board-task-note internal-link");
      link.textContent = friendly(value.note.replace(/\.md$/i, ""));
      link.href = "#";
      link.title = friendly(value.note);
      link.addEventListener("click", (event) => { event.preventDefault(); void this.attempt("Open linked note", async () => { await this.plugin.openNote(value.note); this.close(); }); });
    }
  }

  // Secondary fields that the card omits; empty ones are skipped and no IDs are shown.
  renderDetails(record, snapshot) {
    const value = record.values, list = element(this.summary, "dl", "orbit-board-detail-properties");
    const row = (field, label, fill) => {
      element(list, "dt", "", label);
      const cell = element(list, "dd");
      if (record.conflicts?.[field]) cell.textContent = t("Unresolved"); else fill(cell);
    };
    const links = (cell, records) => {
      for (const item of records) {
        const link = button(cell, "", () => { void this.attempt("Task details", async () => { await this.plugin.openTask(item.id); this.close(); }); }, "orbit-board-relation");
        link.textContent = item.values ? `${taskTitle(item)} · ${t(conflicted(item) ? "Conflict" : titleCase(item.values.status))}` : t("Unavailable task");
        if (!item.values) link.disabled = true;
      }
    };
    const find = id => snapshot.tasks.find(task => task.id === id) || { id };
    const children = snapshot.tasks.filter(task => task.id !== record.id && task.values.parentId === record.id);
    const blocking = snapshot.tasks.filter(task => (task.values.blockedBy || []).includes(record.id));
    if (value.project) row("project", "Project", cell => { cell.textContent = friendly(value.project); });
    if (value.cycle) row("cycle", "Cycle", cell => { cell.textContent = friendly(value.cycle); });
    if ((value.labels || []).length) row("labels", "Labels", cell => { for (const label of value.labels) element(cell, "span", "orbit-board-chip").textContent = friendly(label); });
    if (value.parentId) row("parentId", "Parent task", cell => links(cell, [find(value.parentId)]));
    if (children.length) row("children", "Subtasks", cell => links(cell, children));
    if ((value.blockedBy || []).length) row("blockedBy", "Blocked by", cell => links(cell, value.blockedBy.map(find)));
    if (blocking.length) row("blocking", "Blocking", cell => links(cell, blocking));
    if (value.decisionId) row("decisionId", "Linked decision", cell => { cell.textContent = fieldValue("decisionId", value.decisionId, snapshot); });
    if (value.owner) row("owner", "Owner", cell => { this.plugin.provider()?.renderPerson?.(cell, value.owner); });
    if (value.permission && value.permission !== "team") row("permission", "Permissions", cell => { cell.textContent = fieldValue("permission", value.permission); });
    if (value.archived) row("archived", "Archived", cell => { cell.textContent = t("Yes"); });
    list.hidden = !list.children.length;
  }
}

module.exports = { TaskEditorModal, TaskDetailModal };
