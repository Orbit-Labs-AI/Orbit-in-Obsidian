"use strict";

// Task editor and detail dialogs on the kit skeleton: a compact create/edit form (also the "Convert to task" dialog for
// mentions and requests) and a Linear-style two-column details view.
const obsidian = require("obsidian");
const { Component, Notice, setIcon } = obsidian;
const { canEdit, PERMISSIONS } = require("../../orbit-collab-core/permissions");
const { t } = require("../../orbit-collab-core/i18n");
const { dateField } = require("../../orbit-collab-core/date-picker");
const { STORE, archivedPath, within } = require("../../orbit-collab-core/markdown");
const { observedItem, stable } = require("../../orbit-collab-core/history-store");
const { STATUSES, newId, safeNotePath } = require("./core");
const {
  VIEW_TYPE, TASK_FIELDS, PERMISSION_LABELS, DEFAULT_TASK, element, button, input, select, titleCase, conflicted, same, copy,
  short, taskTitle, friendly, richText, renderMarkdown, recordEntries, fieldLabel, fieldValue, canWriteTask, nextRank,
  changedFields, assertUnchanged, renderConflicts, assigneesOf, errorText, isOverdue, dueLabel, subtaskProgress, taskLocation, openTaskLocation,
  pickAssignees, commentsApi, commentsPlaceholder, relativeTime, dateTime, localDay, options,
} = require("./ui");
const { BoardModal, kitButton, kitField, chip } = require("./modals");
const { breadcrumb, fileName } = require("./mentions-panel");
const { coldRecord, retryCold } = require("./decisions-panel");

// Data-format default from Identity's member folders; shown only as the save destination hint.
const MEMBER_ROOT = "团队/成员与分工";
// Pickers list "no priority" first, then the most urgent.
const PRIORITY_ORDER = ["none", "urgent", "high", "medium", "low"];
const STATUS_TONES = { backlog: "gray", todo: "gray", "in-progress": "yellow", "in-review": "purple", done: "green", canceled: "gray" };
const PRIORITY_TONES = { urgent: "red", high: "orange", medium: "yellow", low: "blue" };
// Audit actions worth showing in a task's history; intents and internal bookkeeping stay hidden. A reconcile is listed
// because the device that wrote it leaves the task out of its next observation.
const ACTIVITY = {
  "create-task-completed": "Created the task", "accept-candidate-completed": "Accepted it as a task", "task-update-completed": "Updated the task",
  "tasks-api-toggle-completed": "Changed completion", "source-edit-completed": "Edited the source text", "native-bases-reconcile-completed": "Changed completion",
  "apply-decision-completed": "Applied a decision outcome", "pin-source-completed": "Pinned the source block",
};
// Observations are described from what changed for this task (observedChange); old records carry whole documents.
const OBSERVATIONS = new Set(["source-observation", "initial-index"]);

// Keys that both projections hold and that differ. A key only one side has is no change: builds before 2026-10-20
// did not write every field yet.
const differing = (a = {}, b = {}) => Object.keys(a).filter(key => key !== "values" && key !== "source" && a[key] !== undefined && b[key] !== undefined && stable(a[key]) !== stable(b[key]));
// What one observation says about the task, or null when nothing worth recording changed for it: older builds
// recorded every item of a document whenever line numbers or hashes moved. Rows are worded passively, because the
// observer only saw the change. An item without a stable identity gets a new ID when edited, so its appearance or
// removal is not shown (newer builds no longer record it).
function observedChange(entry, id) {
  const find = list => Array.isArray(list) ? list.find(item => item?.id === id) : undefined;
  const full = [find(entry.before), find(entry.after)], [before, after] = full.map(observedItem);
  if (!before && !after) return null;
  const key = stable([before, after]);
  if ((!before || !after) && full.find(Boolean)?.source?.stable === false) return null;
  if (!before) return { key, text: entry.action === "initial-index" ? "First recorded" : "Appeared in the source" };
  if (!after) return { key, text: "Removed from the source" };
  const item = differing(before, after), source = differing(before.source, after.source), changed = new Set(differing(before.values, after.values));
  if (!item.length && !source.length && !changed.size) return null;
  if (item.includes("assignees")) changed.add("assignee");
  if (item.includes("parentId")) changed.add("parentId");
  // A scanned item's note is its own path, so a move is not a new linked note.
  const moved = source.includes("path");
  if (moved && before.values?.note === before.source.path && after.values?.note === after.source.path) changed.delete("note");
  const fields = TASK_FIELDS.filter(field => changed.has(field));
  if (fields.length) return { key, fields };
  if (moved) return { key, text: "Source moved to {name}", name: noteName(after.source.path) };
  return { key, text: source.includes("text") ? "The source text changed" : "The source document changed" };
}
// Observed rows show an eye, not the observer's avatar: the observer's device only recorded the change.
function observerMark(row, login, api) {
  const mark = element(row, "span", "orbit-board-activity-icon"), label = api?.getMembers?.().find(member => member.id === login)?.label;
  setIcon(mark, "eye"); mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", t("Recorded by {name}'s device; who made the change is unknown", { name: label && label !== login ? `${label} (@${login})` : `@${login}` }));
}
// Observation rows, newest first. One change seen by several members (equal projections, one after the other) shows
// once, at the earliest time, with that observer; a member's first index only when nothing earlier is known.
function observedRows(audit, id) {
  const rows = [];
  for (const entry of audit.filter(item => OBSERVATIONS.has(item.action)).sort((a, b) => a.at.localeCompare(b.at))) {
    const change = observedChange(entry, id);
    if (!change || rows.at(-1)?.key === change.key || (entry.action === "initial-index" && rows.length)) continue;
    rows.push({ ...change, at: entry.at, actor: entry.observedBy || "", observed: true });
  }
  return rows.reverse();
}

// Fields a conversion leaves out: the new task starts without relations, a linked note, custom permissions or a rank.
const CONVERT_HIDDEN = ["parentId", "decisionId", "blockedBy", "note", "permission", "rank", "archived"];
const MAX_LINKS = 20;
let panelSerial = 0;

// New tasks are due one week from today unless the caller sets a date.
function inWeek() { const date = new Date(); date.setDate(date.getDate() + 7); return localDay(date); }

// Documents a task links. Member task notes keep a list (`links`); other tasks have their single linked note, if it is
// not the task's own source.
function documentLinks(record) {
  if (record?.source?.personal) return [...(record.values.links || [])];
  const note = record?.values?.note;
  return note && note !== record.source?.path ? [note] : [];
}
const noteName = path => friendly(String(path).split("/").at(-1).replace(/\.md$/i, ""));
// Task titles are Markdown; plain-text messages show them without emphasis markers or link syntax.
const plainTitle = task => taskTitle(task).replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (match, target, alias) => alias || target)
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|==|`/g, "").trim();

// Fuzzy note picker for linked documents. Archive, private, hidden and ignored notes never appear, nor Orbit's own
// data: the collaboration store and the member task and board notes it maintains.
const ORBIT_KINDS = ["personal-tasks", "personal-board"];
function pickNote(app, exclude, choose) {
  const Base = obsidian.FuzzySuggestModal;
  if (typeof Base !== "function") throw new Error("Note search is unavailable in this Obsidian version.");
  const skip = new Set(exclude), orbitData = file => within(file.path, STORE) || ORBIT_KINDS.includes(app.metadataCache?.getFileCache?.(file)?.frontmatter?.orbit_kind);
  const picker = new (class extends Base {
    getItems() { return app.vault.getMarkdownFiles().filter(file => safeNotePath(file.path) && !archivedPath(file.path, app) && !orbitData(file) && !skip.has(file.path)); }
    getItemText(file) { return file.path.replace(/\.md$/i, ""); }
    onChooseItem(file) { choose(file.path); }
  })(app);
  picker.setPlaceholder?.(t("Find a note to link…"));
  picker.open();
}

// Long Markdown clamps with a soft fade; the toggle appears only when the rendered height overflows. `state.expanded`
// keeps the reader's choice across re-renders.
function clampMarkdown(app, parent, text, sourcePath, owner, state, className) {
  const clamp = element(parent, "div", `orbit-ui-markdown orbit-ui-clamp ${className}`);
  const body = renderMarkdown(app, clamp, text, sourcePath, owner);
  const more = button(parent, "Show more", null, "orbit-ui-more");
  more.hidden = true;
  // Compare with the clamp height itself: nested Markdown margins overflow a few pixels even in short text.
  const measure = () => {
    clamp.classList.remove("is-expanded");
    const limit = parseFloat(clamp.ownerDocument.defaultView?.getComputedStyle?.(clamp).maxHeight) || clamp.clientHeight || 0;
    const long = (body.scrollHeight || 0) > limit + 8;
    more.hidden = !long;
    clamp.classList.toggle("is-expanded", !long || state.expanded);
    more.textContent = t(state.expanded ? "Show less" : "Show more");
    more.setAttribute("aria-expanded", String(state.expanded));
  };
  more.addEventListener("click", () => { state.expanded = !state.expanded; measure(); });
  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(() => measure());
    observer.observe(body);
    owner.register(() => observer.disconnect());
  }
  return clamp;
}

// Avatar plus display name as one control (a button when it opens a picker).
function personChip(plugin, parent, login, onClick) {
  const node = onClick ? button(parent, "", onClick, "orbit-board-person-chip") : element(parent, "span", "orbit-board-person-chip");
  plugin.provider()?.renderPerson?.(node, login);
  const name = element(node, "span", "orbit-board-person-name");
  name.textContent = login ? plugin.snapshot().members.find(member => member.id === login)?.values.label || login : t("Unassigned");
  return node;
}

// options.convert: a mention or request to convert ("Convert to task" mode; options.done receives the created task or null).
class TaskEditorModal extends BoardModal {
  constructor(plugin, record = null, defaults = {}, options = {}) {
    super(plugin);
    this.record = record ? copy(record) : null;
    this.id = record?.id || newId();
    this.defaults = defaults;
    this.options = options;
    this.candidate = options.convert ? copy(options.convert) : null;
    this.done = options.done || null;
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
    const convert = Boolean(this.candidate);
    this.mount(convert ? "Convert to task" : this.record ? (conflicted(this.record) ? "Resolve task conflicts" : "Edit task") : this.defaults.parentId ? "New subtask" : "New task");
    this.contentEl.classList.add("orbit-board-task-editor");
    const snapshot = this.plugin.snapshot();
    this.base = copy(this.record?.values || {});
    // A new task starts due one week out; a reminder stays next to the field until the person changes or confirms it.
    this.dueSuggested = !this.record && !Object.hasOwn(this.defaults, "due");
    const initial = { ...copy(DEFAULT_TASK), ...(this.record ? this.base : { assignee: snapshot.actor || "", rank: nextRank(snapshot.tasks), ...(this.dueSuggested ? { due: inWeek() } : {}), ...this.defaults }) };
    const parentTask = !this.record && this.defaults.parentId ? snapshot.tasks.find(task => task.id === this.defaults.parentId) : null;
    if (parentTask) element(this.hero, "p", "orbit-ui-meta").textContent = t("Subtask of {title}", { title: taskTitle(parentTask) });
    if (convert) this.renderSourceLink();
    this.selectedAssignees = [...(this.record?.assignees || (!this.record && initial.assignees) || (initial.assignee ? [initial.assignee] : []))];
    this.conflictBase = copy(this.record?.conflicts || {});
    this.blockedOrder = [...(initial.blockedBy || [])];
    this.controls = {};
    this.wraps = {};
    this.resolutions = {};
    this.live = this.statusLine();
    this.latest = element(this.contentEl, "details", "orbit-board-latest");
    element(this.latest, "summary", "", "Latest saved values (your inputs below are not replaced)");
    this.latestBody = element(this.latest, "dl", "orbit-ui-props");
    const reload = this.reload = kitButton(this.contentEl, "Replace inputs with latest", () => { void this.attempt("Replace inputs with latest", async () => {
      const api = await this.plugin.readyProvider();
      const record = api.get("task", this.id);
      if (!record) throw new Error("This task is no longer available.");
      if (this.disposed) return;
      this.record = copy(record);
      this.render();
    }, reload); }, { icon: "refresh-cw", mods: ["small"] });
    reload.classList.add("orbit-board-reload");
    reload.title = t("Explicitly discard this editor's unsaved inputs and load the latest saved task");
    if (convert) { this.quote = element(this.contentEl, "section", "orbit-board-convert-quote"); this.renderQuote(); }
    const form = this.form = element(this.contentEl, "form", "orbit-board-form");
    // Title and description read like the top of a document; the property grid follows.
    let grid = element(form, "div", "orbit-board-editor-main");
    // Hints live in placeholders and title tooltips, not as help text under every field.
    const add = (name, label, type = "text", { wide = false, hint = "", placeholder = "", bare = false } = {}) => {
      let control;
      const build = wrap => {
        if (type === "textarea") {
          control = element(wrap, "textarea");
          control.rows = name === "description" ? 4 : 3;
          control.value = initial[name];
        } else if (name === "status" || name === "priority") {
          control = select(wrap, (name === "status" ? STATUSES : PRIORITY_ORDER).map((id) => [id, titleCase(id)]), initial[name]);
        } else if (name === "parentId") {
          control = select(wrap, [["", "No parent task"], ...recordEntries(snapshot.tasks.filter(task => task.id !== this.id && !["mention", "request"].includes(task.nativeKind)), "Unavailable task")], initial[name]);
        } else if (name === "decisionId") {
          control = select(wrap, this.decisionChoices(snapshot, initial[name]), initial[name]);
        } else if (name === "permission") {
          control = select(wrap, PERMISSIONS.map(id => [id, PERMISSION_LABELS[id]]), initial[name]);
        } else if (type === "date") {
          // Commits only on an explicit choice in the picker; its `value` reads like the other controls.
          control = dateField(wrap, { value: initial[name], label: t(label), placeholder: t("Set due date"), onChange: () => this.confirmDue(),
            overdue: date => date < localDay() && !["done", "canceled"].includes(this.controls.status?.value) });
        } else if (name === "blockedBy") {
          control = element(wrap, "select");
          control.multiple = true;
          control.size = 4;
          const tasks = snapshot.tasks.filter((record) => record.id !== this.id);
          const ids = new Set(tasks.map((record) => record.id));
          for (const id of initial.blockedBy || []) if (!ids.has(id)) tasks.push({ id, values: { title: t("Unavailable task") } });
          for (const [id, text] of recordEntries(tasks, "Unavailable task")) {
            const option = element(control, "option", "");
            option.textContent = text;
            option.value = id;
            option.selected = (initial.blockedBy || []).includes(id);
          }
        } else {
          control = input(wrap, type, name === "labels" ? (initial.labels || []).join(", ") : initial[name]);
        }
        // Obsidian's dropdown class draws the chevron on single selects.
        if (control.tagName === "SELECT" && !control.multiple) control.classList.add("dropdown");
        return control;
      };
      if (bare) {
        // Title and description carry no visible label; the hidden one names them for assistive technology.
        const wrap = element(grid, "label", `orbit-board-editor-${name}`);
        element(wrap, "span", "orbit-board-sr-only", label);
        build(wrap);
        this.wraps[name] = wrap;
      } else if (type === "checkbox") {
        const wrap = element(grid, "label", "orbit-board-check-row");
        build(wrap);
        element(wrap, "span", "orbit-board-check-text", label);
        this.wraps[name] = wrap;
      } else this.wraps[name] = kitField(grid, label, build, { wide }).parentNode;
      if (hint) control.title = t(hint);
      if (placeholder) control.placeholder = t(placeholder);
      this.controls[name] = control;
      return control;
    };
    const title = add("title", "Title", "text", { bare: true, placeholder: "Task title" });
    title.required = true;
    const description = add("description", "Description", "textarea", { bare: true, placeholder: "Add a description… Markdown and LaTeX are supported." });
    // The description grows with its text up to a comfortable height; the form scrolls after that.
    const grow = () => {
      description.style.height = "auto";
      const height = Math.min(description.scrollHeight || 0, 360);
      description.style.height = height ? `${height}px` : "";
    };
    description.addEventListener("input", grow);
    // Core properties: status, assignees, priority and due date.
    grid = element(form, "div", "orbit-ui-form-grid orbit-board-editor-grid");
    add("status", "Status", "select").addEventListener("change", () => {
      this.updateDestination();
      // Re-render the due date: a done or canceled task is never shown as overdue.
      if (this.controls.due) this.controls.due.value = this.controls.due.value;
    });
    const people = kitField(grid, "Assigned to", wrap => element(wrap, "div", "orbit-board-editor-people"));
    const assignee = input(people, "hidden", initial.assignee); this.controls.assignee = assignee;
    const avatars = element(people, "span", "orbit-board-people");
    const editable = snapshot.canWrite && (!this.record || canWriteTask(this.record, snapshot.actor, true));
    const renderPeople = () => {
      avatars.replaceChildren();
      const choose = () => {
        const current = this.plugin.provider();
        const chosen = selected => {
          this.selectedAssignees = selected; assignee.value = selected[0] || ""; renderPeople(); this.updateDestination();
          if (this.resolutions.assignee?.value) this.resolutions.assignee.value = "edited";
        };
        if (this.record && !this.record.source) current?.pickMember(login => chosen(login ? [login] : []), true);
        else current?.pickMembers(this.selectedAssignees, chosen);
      };
      for (const id of this.selectedAssignees.length ? this.selectedAssignees : [""]) personChip(this.plugin, avatars, id, editable ? choose : null);
    };
    renderPeople();
    this.renderAssignees = renderPeople;
    add("priority", "Priority", "select");
    const due = add("due", "Due date", "date");
    if (this.dueSuggested) {
      due.dataset.suggested = "true";
      const hint = this.dueHint = element(due.parentNode, "span", "orbit-board-due-hint");
      element(hint, "span", "orbit-ui-dot");
      element(hint, "span", "", "Due in one week by default; change it if needed.");
      // Opening the picker confirms the default as much as changing it does.
      due.addEventListener("click", () => this.confirmDue());
    }
    this.destination = element(form, "p", "orbit-board-destination");
    // Rarely used fields stay behind one disclosure; its summary names the ones already filled.
    const more = element(form, "details", "orbit-ui-section orbit-board-more");
    const moreSummary = element(more, "summary", "orbit-ui-section-header");
    element(moreSummary, "span", "orbit-ui-section-title", "More fields");
    const moreHint = element(moreSummary, "span", "orbit-board-more-hint");
    grid = element(more, "div", "orbit-ui-form-grid");
    add("labels", "Labels", "text", { placeholder: "Separate labels with commas." });
    add("project", "Project");
    add("cycle", "Cycle");
    add("parentId", "Parent task", "select", { hint: "Subtasks keep their own status and remain visible when their parent is elsewhere." }).addEventListener("change", () => this.updateDestination());
    add("decisionId", "Linked decision", "select", { hint: "Link an existing shared decision. This does not set its outcome." });
    add("blockedBy", "Blocked by", "select", { wide: true, hint: "Select task dependencies. Use Ctrl/Cmd to select or clear individual items; keyboard navigation is supported." });
    add("note", "Linked note", "text", { wide: true, placeholder: "Folder/Note.md", hint: "Existing vault-relative Markdown path, for example Projects/Launch.md. Opening never creates a note." });
    add("permission", "Permissions", "select", { hint: "Local collaboration rules, not a repository access control." });
    this.controls.permission.disabled = Boolean(this.record && this.record.values.owner !== snapshot.actor);
    const rankInput = add("rank", "Rank", "number", { hint: "Finite number; lower ranks appear first in Manual rank order." });
    rankInput.step = "any";
    rankInput.required = true;
    // Rank matters only for Manual rank order; a rank conflict still shows it.
    this.wraps.rank.hidden = !this.manualRank() && !this.conflictBase.rank;
    add("archived", "Archived", "checkbox", { hint: "Hidden from the board unless Include archived is enabled." });
    if (convert) for (const field of CONVERT_HIDDEN) this.wraps[field].hidden = true;
    const filled = ["labels", "project", "cycle", "parentId", "decisionId", "blockedBy", "note"].filter(field => [].concat(initial[field] || []).length);
    moreHint.textContent = filled.map(fieldLabel).join(t(", "));
    if (this.record?.source?.documentTask) {
      this.controls.note.disabled = true;
      element(form, "p", "orbit-ui-field-help orbit-board-editor-note", "Document tasks edit frontmatter only. Review status and original prose are preserved.");
    } else if (this.record?.source && !this.record.source.managed) {
      for (const field of TASK_FIELDS.filter(key => !["title", "status", "assignee"].includes(key))) this.controls[field].disabled = true;
      this.wraps.description.hidden = true;
      element(form, "p", "orbit-ui-field-help orbit-board-editor-note", "Inline tasks keep their original Markdown. Advanced fields belong to task notes; editing never silently converts a note.");
    }
    if (!editable) for (const control of Object.values(this.controls)) control.disabled = true;
    this.initialControls = Object.fromEntries(TASK_FIELDS.map((field) => [field, this.rawField(field)]));
    const conflictKeys = Object.keys(this.conflictBase);
    this.unsupported = conflictKeys.filter((key) => !TASK_FIELDS.includes(key));
    more.open = conflictKeys.some(key => !["title", "description", "status", "assignee", "priority", "due"].includes(key));
    if (conflictKeys.length) {
      const region = element(form, "section", "orbit-ui-modal-section orbit-board-resolution");
      element(region, "h3", "orbit-ui-modal-section-title", "Choose every conflicting field explicitly");
      element(region, "p", "orbit-ui-field-help", "Pick a recorded version or confirm your edited value. All versions remain in history.");
      renderConflicts(region, this.record, snapshot);
      const choices = element(region, "div", "orbit-ui-form-grid");
      for (const field of conflictKeys.filter((key) => TASK_FIELDS.includes(key))) {
        const candidates = this.conflictBase[field];
        const pick = kitField(choices, fieldLabel(field), wrap => select(wrap, [
          ["", "Choose a resolution…"],
          ...candidates.map((candidate, index) => [String(index), `@${candidate.actor} · ${short(fieldValue(field, candidate.value, snapshot), 80)}`]),
          ["edited", "Use my edited value above"],
        ], ""));
        pick.required = true;
        pick.addEventListener("change", () => {
          if (pick.value !== "" && pick.value !== "edited") this.setField(field, candidates[Number(pick.value)].value);
        });
        this.controls[field].addEventListener("input", () => { if (pick.value !== "") pick.value = "edited"; });
        this.controls[field].addEventListener("change", () => { if (pick.value !== "") pick.value = "edited"; });
        this.resolutions[field] = pick;
      }
    }
    this.updateDestination();
    const { end } = this.footer(form);
    kitButton(end, "Cancel", () => this.close(), { mods: ["quiet"] });
    this.save = this.primary = kitButton(end, conflictKeys.length ? "Resolve and save" : this.record ? "Save" : "Create task", null, { mods: ["primary"] });
    this.save.type = "submit";
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!this.saving) void this.attempt(convert ? "Convert to task" : "Save task", () => convert ? this.convert() : this.submit(), this.save);
    });
    this.updateLive();
    grow();
    title.focus();
  }

  // Linked-decision choices. A packed (settled) linked decision loads in the background; its option says so until
  // updateLive() relabels it with the decision's title.
  decisionChoices(snapshot, value) {
    const choices = [["", "No linked decision"], ...recordEntries(snapshot.decisions, "Unavailable decision")];
    if (value && !snapshot.decisions.some(decision => decision.id === value) && coldRecord(this.plugin, "decision", value)?.loading) choices.push([value, "Loading decision"]);
    return choices;
  }

  // The default due date counts as confirmed once the person opens the picker or picks a date.
  confirmDue() {
    if (!this.dueSuggested) return;
    this.dueSuggested = false;
    this.dueHint?.remove(); this.dueHint = null;
    if (this.controls.due) delete this.controls.due.dataset.suggested;
  }

  // Convert mode: the source link (file › heading) opens the mention in its note and leaves this dialog.
  renderSourceLink() {
    const record = this.candidate, path = record.source?.path || record.values.note || "";
    const from = element(this.hero, "p", "orbit-ui-meta orbit-board-convert-from");
    element(from, "span", "", "Source:");
    const link = button(from, "", () => { void this.attempt("Open source", async () => {
      const api = this.plugin.provider();
      if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
      await api.workspace.openSource(record.id);
      this.close();
    }); }, "orbit-board-path-link orbit-ui-meta-plain");
    link.textContent = [friendly(fileName(path)), ...breadcrumb(record)].filter(Boolean).join(" › ");
    link.title = t("Open source");
  }

  // The source block, read-only and rendered, as a quote above the form; long blocks clamp. It follows source edits.
  renderQuote() {
    if (!this.quote) return;
    if (this.quoteOwner) this.renderOwner.removeChild(this.quoteOwner);
    this.quoteOwner = new Component(); this.renderOwner.addChild(this.quoteOwner);
    this.quoteState ||= { expanded: false };
    this.quote.replaceChildren();
    this.quote.setAttribute("aria-label", t("Source text"));
    clampMarkdown(this.app, this.quote, richText(this.candidate, true), this.candidate.source?.path, this.quoteOwner, this.quoteState, "orbit-board-convert-quote-body");
  }

  // The values a conversion may set; the workspace validates them again.
  conversion() {
    const text = field => this.controls[field].value.trim();
    const values = { title: text("title"), description: this.controls.description.value, status: this.controls.status.value, assignees: [...this.selectedAssignees],
      priority: this.controls.priority.value, due: this.controls.due.value, project: text("project"), cycle: text("cycle"),
      labels: [...new Set(this.controls.labels.value.split(",").map(label => label.trim()).filter(Boolean))] };
    if (!values.title) throw new Error("Enter a title.");
    if (!values.description.trim()) delete values.description;
    return values;
  }

  async convert() {
    this.saving = true;
    try {
      const values = this.conversion(), notes = [];
      const api = await this.plugin.readyProvider(true), live = api.get("task", this.candidate.id);
      if (!live || conflicted(live)) throw new Error("Source is unavailable.");
      if (typeof api.workspace?.promote !== "function") throw new Error("Update and enable Orbit Identity first.");
      this.created = await api.workspace.promote(this.candidate.id, values, { notes });
      this.plugin.notify();
      // A source that could not be pinned still converts; the dialog says so quietly before it closes.
      if (notes.length && !this.disposed) this.showCreated(notes[0]); else this.close();
    } finally {
      this.saving = false;
      if (!this.disposed) this.updateLive();
    }
  }

  showCreated(reason) {
    for (const node of [...this.contentEl.children]) if (node !== this.hero) node.remove();
    const done = element(this.contentEl, "div", "orbit-ui-banner orbit-board-dialog-status");
    done.dataset.tone = "success"; done.setAttribute("role", "status");
    done.textContent = t("Created task “{title}”", { title: plainTitle(this.created) });
    // The reason is a sentence of its own; inside the parentheses it drops its final stop.
    element(this.contentEl, "p", "orbit-board-convert-note").textContent =
      t("The source was not pinned ({reason}). If its text changes, the task may lose its link to it.", { reason: errorText(new Error(reason)).replace(/[。.]+$/u, "") });
    const { end } = this.footer(), id = this.created.id;
    kitButton(end, "Open details", () => { this.close(); void this.plugin.run("Open details", () => this.plugin.openTask(id)); }, { mods: ["quiet"] });
    this.primary = kitButton(end, "Close", () => this.close(), { mods: ["primary"] });
    this.primary.focus();
  }

  onClose() {
    super.onClose();
    const done = this.done;
    this.done = null;
    done?.(this.created || null);
  }

  // Explicit actions report errors in this dialog's status line, never as a toast.
  attempt(label, action, control) {
    return this.plugin.run(label, async () => {
      this.error = "";
      try { await action(); }
      catch (error) { this.error = t("{field}: {value}", { field: t(label), value: errorText(error) }); }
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
      // A conversion files the task with the converting member when they are an assignee, else with the first assignee.
      const snapshot = this.plugin.snapshot(), actor = snapshot.actor || "";
      const login = this.candidate && this.selectedAssignees.includes(actor) ? actor : this.selectedAssignees[0] || actor;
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
        const option = element(control, "option", "");
        option.textContent = fieldValue(field, value, this.plugin.snapshot());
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
    // A conversion follows its source: an edited mention re-renders the quote (inputs stay); a vanished one blocks saving.
    const live = this.candidate && snapshot.tasks.find(task => task.id === this.candidate.id);
    if (live && !same(live.heads, this.candidate.heads)) { this.candidate = copy(live); this.renderQuote(); }
    const missing = Boolean(this.candidate) && snapshot.available && !live;
    // The status line appears only when it has something to say.
    const message = this.error || (this.unsupported.length ? t("Cannot resolve these fields in this version: {fields}. Update the plugin; no write is allowed.", { fields: this.unsupported.map(fieldLabel).join(", ") })
      : !snapshot.canWrite ? snapshot.reason : missing ? "Source is unavailable." : changed ? "This task changed elsewhere. Your inputs are kept. Review the latest values before saving."
        : conflicted(this.record) ? "Normal edits are blocked until all conflicts are explicitly resolved." : "");
    this.setStatus(this.live, message, this.error ? "error" : "warning");
    // The decision list follows the journal (a packed linked decision gets its title once loaded); an open select keeps its options.
    if (this.controls.decisionId) options(this.controls.decisionId, this.decisionChoices(snapshot, this.controls.decisionId.value), this.controls.decisionId.value, true);
    this.latest.hidden = !changed;
    this.latestBody.replaceChildren();
    if (current) for (const field of TASK_FIELDS) {
      element(this.latestBody, "dt", "", fieldLabel(field));
      element(this.latestBody, "dd", "").textContent = fieldValue(field, current.values[field], snapshot);
    }
    else element(this.latestBody, "dd", "", "Task unavailable");
    this.reload.hidden = !changed;
    this.reload.disabled = !snapshot.available || this.saving;
    this.save.disabled = !snapshot.canWrite || (current && !canWriteTask(current, snapshot.actor, true)) || this.unsupported.length > 0 || this.saving || missing;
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

// Details: the hero (title, chips, document and people), a main column (description, subtasks, discussion, history)
// and a properties panel with inline pickers. One column on narrow dialogs.
class TaskDetailModal extends BoardModal {
  constructor(plugin, id) {
    super(plugin);
    this.id = id;
    this.error = "";
    this.expanded = false;
  }

  onOpen() {
    this.mount("Task details", "wide");
    this.contentEl.classList.add("orbit-board-task-detail");
    this.chips = element(this.hero, "div", "orbit-board-dialog-chips");
    this.meta = element(this.hero, "div", "orbit-ui-meta orbit-board-dialog-meta");
    this.banner = this.statusLine();
    const layout = element(this.contentEl, "div", "orbit-board-detail-layout");
    this.main = element(layout, "div", "orbit-board-detail-main");
    this.side = element(layout, "aside", "orbit-board-detail-side");
    // Named by a hidden heading: Obsidian shows aria-label as a hover tooltip, which the whole panel must not have.
    const sideTitle = element(layout, "h3", "orbit-board-sr-only", "Properties");
    sideTitle.id = `orbit-board-properties-${++panelSerial}`;
    this.side.setAttribute("aria-labelledby", sideTitle.id);
    this.summary = element(this.main, "section", "orbit-board-detail-body");
    this.documents = element(this.main, "section", "orbit-ui-modal-section orbit-board-detail-documents");
    this.subtasks = element(this.main, "section", "orbit-ui-modal-section orbit-board-detail-subtasks");
    // The discussion stays inline in this dialog, open by default, never routed to another panel.
    const discussion = element(this.main, "section", "orbit-ui-modal-section orbit-board-detail-thread");
    const header = element(discussion, "div", "orbit-board-section-header");
    element(header, "h3", "orbit-ui-modal-section-title", "Discussion");
    this.threadActions = element(header, "div", "orbit-board-section-actions");
    this.thread = element(discussion, "div", "orbit-board-task-thread");
    this.history = element(this.main, "details", "orbit-ui-section orbit-board-detail-history");
    const summary = element(this.history, "summary", "orbit-ui-section-header");
    element(summary, "span", "orbit-ui-section-title", "History");
    this.historyBadge = element(summary, "span", "orbit-board-history-badge");
    this.conflictsEl = element(this.history, "div", "orbit-board-detail-conflicts");
    this.activityEl = element(this.history, "div", "orbit-board-activity");
    this.history.addEventListener("toggle", () => { if (this.history.open) void this.loadActivity(); });
    const { start, end } = this.footer();
    this.footerStart = start; this.footerEnd = end;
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
    this.thread.replaceChildren(); this.threadActions.replaceChildren();
    if (!api) { commentsPlaceholder(this.thread); return; }
    const record = this.plugin.snapshot().tasks.find(task => task.id === this.id);
    // Open, but folded to the latest comment behind a one-line summary.
    this.discussion = api.renderDiscussion(this.thread, { app: this.app, owner: this.renderOwner, topicKind: "task", topicId: this.id, sourcePath: record?.source?.path || record?.values.note || "", drafts: this.plugin.drafts, notify: () => this.plugin.notify(), initiallyOpen: true,
      collapsed: true, peek: 1, foldStyle: "summary" });
    // The count toggle sits in the section header; the component keeps its handler and body.
    if (this.discussion?.toggle) this.threadActions.appendChild(this.discussion.toggle);
  }

  update() {
    const snapshot = this.plugin.snapshot();
    const record = snapshot.tasks.find((task) => task.id === this.id);
    this.mountDiscussion(); this.discussion?.refresh?.();
    const message = this.error || (!snapshot.available ? snapshot.reason : !record ? "Task unavailable. Your unsent comment is kept."
      : conflicted(record) ? "This task has concurrent conflicting fields. It is outside board counts and cannot be moved or edited normally." : !snapshot.canWrite ? snapshot.reason : "");
    this.setStatus(this.banner, message, this.error ? "error" : "warning");
    // The linked decision, or the state of loading it when it is packed (settled): loading, failed, or here.
    const decisionId = record?.values.decisionId, linked = decisionId ? snapshot.decisions.find(item => item.id === decisionId) : null;
    const cold = decisionId && !linked ? coldRecord(this.plugin, "decision", decisionId) : null;
    // Rebuild only when the task changed, so a refresh never closes an open select or replaces focus.
    const signature = JSON.stringify([record?.heads, record?.values, record?.assignees, record?.conflicts, record?.progress, record?.source?.path, snapshot.canWrite, snapshot.actor,
      snapshot.tasks.filter(task => task.values.parentId === this.id || task.id === record?.values.parentId).map(task => [task.id, task.heads, task.values.status]), snapshot.decisions.length, this.error,
      snapshot.tasks.find(task => task.values?.sourceId === this.id)?.id, linked?.heads, cold && [cold.loading, cold.error]]);
    if (signature === this.signature) return;
    this.signature = signature;
    // A saving control is disabled and loses focus; pendingFocus brings focus back to its replacement.
    const active = this.contentEl.ownerDocument?.activeElement, focusKey = this.contentEl.contains(active) ? active?.dataset?.focusKey : this.pendingFocus || null;
    this.pendingFocus = null;
    for (const part of [this.chips, this.meta, this.summary, this.documents, this.subtasks, this.side, this.conflictsEl, this.footerStart, this.footerEnd]) part.replaceChildren();
    if (this.summaryOwner) this.renderOwner.removeChild(this.summaryOwner);
    this.summaryOwner = new Component(); this.renderOwner.addChild(this.summaryOwner);
    this.activityLoaded = false;
    if (this.history.open) void this.loadActivity();
    if (!record) { this.documents.hidden = this.subtasks.hidden = this.history.hidden = true; return; }
    const value = record.values, native = ["mention", "request"].includes(record.nativeKind);
    const writable = snapshot.canWrite && !conflicted(record) && canWriteTask(record, snapshot.actor);
    this.heading.replaceChildren();
    renderMarkdown(this.app, this.heading, richText(record), record.source?.path || value.note, this.summaryOwner);
    this.renderHero(record, snapshot);
    this.renderBody(record, snapshot, writable, native);
    this.renderDocuments(record, snapshot, writable, native);
    this.renderSubtasks(record, snapshot, writable, native);
    this.renderProperties(record, snapshot, writable, native);
    this.renderFooter(record, snapshot, writable, native);
    // History and conflicts share one collapsed section; conflicts open it.
    this.history.hidden = false;
    const conflictCount = Object.keys(record.conflicts || {}).length;
    this.historyBadge.replaceChildren();
    if (conflictCount) { chip(this.historyBadge, t("{count} conflicts", { count: conflictCount }), "red", true); this.history.open = true; }
    renderConflicts(this.conflictsEl, record, snapshot);
    if (focusKey) [...this.contentEl.querySelectorAll("[data-focus-key]")].find(node => node.dataset.focusKey === focusKey)?.focus?.({ preventScroll: true });
  }

  // Chips repeat the key properties for narrow dialogs, where the properties panel moves below the content.
  renderHero(record, snapshot) {
    const value = record.values;
    chip(this.chips, conflicted(record) ? "Conflict" : titleCase(value.status), conflicted(record) ? "red" : STATUS_TONES[value.status] || "gray");
    if (PRIORITY_TONES[value.priority]) chip(this.chips, titleCase(value.priority), PRIORITY_TONES[value.priority]);
    if (value.due) chip(this.chips, t("Due {date}", { date: dueLabel(value.due) }), isOverdue(value) ? "red" : "gray", true);
    const progress = subtaskProgress(record, snapshot.tasks);
    if (progress.total) chip(this.chips, t("{done} of {total} subtasks done", progress), "gray", true);
    const path = record.source?.path || value.note;
    if (path) {
      const link = button(this.meta, "", () => { void this.attempt("Open source", async () => { await openTaskLocation(this.plugin, record); this.close(); }); }, "orbit-board-path-link");
      link.textContent = friendly(path.replace(/\.md$/i, ""));
      link.title = t("Open source");
    }
    const people = assigneesOf(record);
    if (people.length) {
      const span = element(this.meta, "span", "orbit-board-people orbit-ui-meta-plain");
      for (const id of people) this.plugin.provider()?.renderPerson?.(span, id);
    }
  }

  // Description (clamped with Show more when long) and document notices.
  renderBody(record, snapshot, writable, native) {
    const value = record.values;
    if (value.documentReview) element(this.summary, "div", "orbit-ui-banner", "Document review is pending; task completion does not clear it.").dataset.tone = "info";
    const body = record.conflicts?.description ? t("Description has conflicting versions.") : record.source && !record.source.managed ? richText(record, true) : value.description;
    if (String(body || "").trim()) this.clamped(this.summary, body, record.source?.path || value.note);
    else if (writable && !native && !(record.source && !record.source.managed)) {
      kitButton(this.summary, "Add a description", () => new TaskEditorModal(this.plugin, record).open(), { icon: "pencil", mods: ["quiet", "small", "flush"] });
    }
    if (record.source && !record.source.managed) this.plugin.documentControls(this.summary, record);
    this.summary.hidden = !this.summary.children.length;
  }

  // The description clamps like any long Markdown; this.expanded keeps the reader's choice across refreshes.
  clamped(parent, text, sourcePath) {
    return clampMarkdown(this.app, parent, text, sourcePath, this.summaryOwner, this, "orbit-board-detail-description");
  }

  // Linked documents as chips: the name opens the note, × unlinks it, "Link document" opens a note picker. Member task
  // notes keep a list; other tasks have one linked note, so adding is unavailable there and the section says why.
  renderDocuments(record, snapshot, writable, native) {
    const section = this.documents, links = documentLinks(record), personal = Boolean(record.source?.personal);
    section.hidden = native || (!links.length && !writable);
    if (section.hidden) return;
    const header = element(section, "div", "orbit-board-section-header");
    element(header, "h3", "orbit-ui-modal-section-title", "Linked documents");
    if (links.length) element(header, "span", "orbit-ui-count", links.length);
    element(header, "span", "orbit-ui-spacer");
    if (writable) {
      const add = kitButton(header, "Link document", () => { void this.attempt("Link document", async () => this.linkDocument(record, add)); }, { icon: "plus", mods: ["quiet", "small"] });
      add.dataset.focusKey = "documents-add";
      add.disabled = !personal || links.length >= MAX_LINKS;
    }
    const list = element(section, "div", "orbit-board-doc-list");
    for (const path of links) {
      const item = element(list, "span", "orbit-board-doc-chip");
      const open = button(item, "", () => { void this.attempt("Open linked note", async () => { await this.plugin.openNote(path); this.close(); }); }, "orbit-board-doc-open");
      setIcon?.(element(open, "span", "orbit-board-glyph"), "file-text");
      element(open, "span", "orbit-board-doc-name").textContent = noteName(path);
      open.title = path.replace(/\.md$/i, ""); open.dataset.focusKey = `doc-open-${path}`;
      if (!writable) continue;
      const remove = button(item, "", () => {
        this.pendingFocus = "documents-add";
        this.saveField(personal ? "links" : "note", personal ? links.filter(link => link !== path) : "", remove, record);
      }, "orbit-board-doc-remove");
      setIcon?.(remove, "x");
      remove.setAttribute("aria-label", t("Remove {name}", { name: noteName(path) }));
      remove.dataset.focusKey = `doc-remove-${path}`;
    }
    if (!links.length) element(list, "p", "orbit-board-dialog-empty", "No linked documents yet.");
    if (writable && !personal) element(section, "p", "orbit-board-dialog-empty orbit-board-doc-reason", "Only tasks in member task notes can link several documents.");
    else if (writable && links.length >= MAX_LINKS) element(section, "p", "orbit-board-dialog-empty orbit-board-doc-reason", "A task links at most 20 documents.");
  }

  linkDocument(record, control) {
    const links = documentLinks(record);
    pickNote(this.app, [...links, record.source?.path, record.values.note].filter(Boolean), path => {
      this.pendingFocus = "documents-add";
      this.saveField("links", [...links, path], control, record);
    });
  }

  renderSubtasks(record, snapshot, writable, native) {
    const children = snapshot.tasks.filter(task => task.id !== record.id && task.values.parentId === record.id);
    this.subtasks.hidden = native || (!children.length && !writable);
    if (this.subtasks.hidden) return;
    const header = element(this.subtasks, "div", "orbit-board-section-header");
    element(header, "h3", "orbit-ui-modal-section-title", "Subtasks");
    const progress = subtaskProgress(record, snapshot.tasks);
    if (progress.total) element(header, "span", "orbit-ui-count", `${progress.done}/${progress.total}`);
    element(header, "span", "orbit-ui-spacer");
    if (writable) kitButton(header, "Add subtask", () => new TaskEditorModal(this.plugin, null, { parentId: record.id, assignee: assigneesOf(record)[0] || "", assignees: assigneesOf(record) }).open(), { icon: "plus", mods: ["quiet", "small"] });
    const list = element(this.subtasks, "div", "orbit-board-subtask-list");
    if (!children.length) element(list, "p", "orbit-board-dialog-empty", "No subtasks yet.");
    for (const task of children) {
      const row = element(list, "div", "orbit-board-subtask");
      row.dataset.status = task.values.status;
      const check = input(row, "checkbox", task.values.status === "done");
      check.setAttribute("aria-label", t("Toggle {title}", { title: taskTitle(task) }));
      check.disabled = !snapshot.canWrite || conflicted(task) || !canWriteTask(task, snapshot.actor);
      check.dataset.focusKey = `${task.id}-toggle`;
      check.addEventListener("change", () => { void this.attempt("Toggle task", async () => {
        const api = await this.plugin.readyProvider(true);
        if (!canEdit(api.get("task", task.id), api.getActor())) throw new Error("You do not have permission to edit this item.");
        if (task.source) await api.workspace.toggleTask(task.id, task.heads);
        else await api.mutate("task", task.id, { status: check.checked ? "done" : "todo" }, { expectedHeads: task.heads });
      }, check); });
      const open = button(row, "", () => { void this.attempt("Task details", async () => { await this.plugin.openTask(task.id); this.close(); }); }, "orbit-board-subtask-title");
      open.title = t("Open details");
      // The row button owns interaction; rendered links inside it must not nest active controls.
      renderMarkdown(this.app, open, richText(task), task.source?.path || task.values.note, this.summaryOwner).setAttribute("inert", "");
      chip(row, conflicted(task) ? "Conflict" : titleCase(task.values.status), conflicted(task) ? "red" : STATUS_TONES[task.values.status] || "gray");
      const people = element(row, "span", "orbit-board-people");
      for (const id of assigneesOf(task)) this.plugin.provider()?.renderPerson?.(people, id);
    }
  }

  // Properties panel: inline pickers where the shared save paths allow, plain values otherwise; empty extras are skipped.
  renderProperties(record, snapshot, writable, native) {
    const value = record.values, inline = Boolean(record.source && !record.source.managed && !record.source.documentTask);
    const list = element(this.side, "dl", "orbit-ui-props orbit-board-props");
    const row = (field, label, fill) => {
      element(list, "dt", "", label);
      const cell = element(list, "dd");
      if (record.conflicts?.[field]) chip(cell, "Unresolved", "red"); else fill(cell);
      return cell;
    };
    const picker = (field, entries, current, disabled) => cell => {
      const control = select(cell, entries, current);
      control.className = "dropdown orbit-board-prop-select";
      control.dataset.focusKey = `prop-${field}`;
      control.dataset.value = current;
      control.setAttribute("aria-label", fieldLabel(field));
      control.disabled = disabled;
      control.addEventListener("change", () => this.saveField(field, control.value, control, record));
    };
    row("status", "Status", picker("status", STATUSES.map(id => [id, titleCase(id)]), value.status, !writable || native));
    row("assignee", "Assigned to", cell => {
      const choose = writable && !native ? () => pickAssignees(this.plugin, record, action => this.attempt("Assign members", action)) : null;
      const people = assigneesOf(record);
      for (const id of people.length ? people : [""]) personChip(this.plugin, cell, id, choose).dataset.focusKey = `prop-assignee-${id}`;
    });
    // Inline todo lines keep their original Markdown: their priority belongs to the document and they have no due field.
    row("priority", "Priority", picker("priority", PRIORITY_ORDER.map(id => [id, titleCase(id)]), value.priority || "none", !writable || native || inline));
    // The date saves once per explicit choice in the picker, never per keystroke.
    row("due", "Due date", cell => {
      const locked = !writable || native || inline;
      const field = dateField(cell, { value: value.due || "", label: t("Due date"), placeholder: t(locked ? "None" : "Set due date"), disabled: locked,
        className: "mod-quiet orbit-board-prop-date", overdue: date => isOverdue({ ...value, due: date }),
        onChange: next => { this.pendingFocus = "prop-due"; this.saveField("due", next, field, record); } });
      field.dataset.focusKey = "prop-due";
    });
    const find = id => snapshot.tasks.find(task => task.id === id) || { id };
    const links = (cell, records) => {
      for (const item of records) {
        const link = button(cell, "", () => { void this.attempt("Task details", async () => { await this.plugin.openTask(item.id); this.close(); }); }, "orbit-board-relation");
        link.textContent = item.values ? taskTitle(item) : t("Unavailable task");
        if (item.values) chip(link, conflicted(item) ? "Conflict" : titleCase(item.values.status), conflicted(item) ? "red" : STATUS_TONES[item.values.status] || "gray");
        link.disabled = !item.values;
      }
    };
    // Plain values sit in a text span sized like one control line, so labels align with their first line.
    const text = (cell, content) => { element(cell, "span", "orbit-board-prop-text").textContent = content; };
    if ((value.labels || []).length) row("labels", "Labels", cell => { for (const label of value.labels) chip(cell, friendly(label), "gray", true).title = friendly(label); });
    if (value.project) row("project", "Project", cell => text(cell, friendly(value.project)));
    if (value.cycle) row("cycle", "Cycle", cell => text(cell, friendly(value.cycle)));
    if (value.parentId) row("parentId", "Parent task", cell => links(cell, [find(value.parentId)]));
    if ((value.blockedBy || []).length) row("blockedBy", "Blocked by", cell => links(cell, value.blockedBy.map(find)));
    const blocking = snapshot.tasks.filter(task => (task.values.blockedBy || []).includes(record.id));
    if (blocking.length) row("blocking", "Blocking", cell => links(cell, blocking));
    row("decisionId", "Linked decision", cell => {
      if (value.decisionId) {
        const decision = snapshot.decisions.find(item => item.id === value.decisionId);
        // A packed (settled) decision loads in the background: the row says so, then shows the decision. If its pack
        // cannot be read yet (Git sync unfinished), the reason is the tooltip and Retry loads it again.
        const cold = decision ? null : coldRecord(this.plugin, "decision", value.decisionId);
        if (cold?.loading || cold?.error) {
          const line = element(cell, "span", "orbit-board-prop-text orbit-board-prop-empty", cold.error ? "Could not load this decision" : "Loading decision");
          line.setAttribute("role", "status");
          if (!cold.error) return;
          line.title = cold.error;
          kitButton(cell, "Retry", () => retryCold(this.plugin, "decision", value.decisionId), { mods: ["quiet", "small"] }).dataset.focusKey = "decision-retry";
          return;
        }
        const link = button(cell, "", () => { void this.attempt("Open decision", () => this.plugin.openDecision(value.decisionId)); }, "orbit-board-relation");
        link.textContent = fieldValue("decisionId", value.decisionId, snapshot);
        if (decision) chip(link, conflicted(decision) ? "Conflict" : { draft: "Draft", closed: "Closed" }[decision.values.status] || "Voting", conflicted(decision) ? "red" : { draft: "gray", closed: "green" }[decision.values.status] || "accent");
      } else if (writable && !native) kitButton(cell, "Propose decision", () => { void this.attempt("Propose decision", () => this.plugin.propose(record.id)); }, { icon: "vote", mods: ["quiet", "small", "flush"] });
      else element(cell, "span", "orbit-board-prop-empty", "None");
    });
    // A member task's related note (for a converted mention, its source note) stays a property; other tasks show their
    // single linked note under Linked documents.
    if (record.source?.personal && value.note && value.note !== record.source.path) row("note", "Linked note", cell => {
      const link = button(cell, "", () => { void this.attempt("Open linked note", async () => { await this.plugin.openNote(value.note); this.close(); }); }, "orbit-board-path-link orbit-board-prop-text");
      link.textContent = friendly(value.note.replace(/\.md$/i, ""));
    });
    if (value.permission && value.permission !== "team") row("permission", "Permissions", cell => text(cell, fieldValue("permission", value.permission)));
    if (value.owner) row("owner", "Owner", cell => { personChip(this.plugin, cell, value.owner, null); });
    if (value.archived) row("archived", "Archived", cell => text(cell, t("Yes")));
  }

  // Inline property edits save at once against the displayed revision; errors land in the dialog's status line.
  saveField(field, next, control, record) {
    const label = { status: "Change status", priority: "Change priority", due: "Change due date", links: "Link document", note: "Link document" }[field];
    void this.attempt(label, async () => {
      const api = await this.plugin.readyProvider(true), current = api.get("task", this.id);
      if (!current || conflicted(current) || !same(current.heads, record.heads)) throw new Error("The task changed since it was displayed. Review it and try again.");
      if (!canEdit(current, api.getActor())) throw new Error("You do not have permission to edit this item.");
      await api.mutate("task", this.id, { [field]: next }, { expectedHeads: record.heads });
    }, control);
  }

  renderFooter(record, snapshot, writable, native) {
    if (taskLocation(record)) kitButton(this.footerStart, "Open source", () => { void this.attempt("Open source", async () => { await openTaskLocation(this.plugin, record); this.close(); }); }, { icon: "file-text" });
    if (record.source?.path || record.values.note) {
      const link = kitButton(this.footerStart, "Copy link", () => { void this.attempt("Copy link", () => this.copyLink(record, link), link); }, { icon: "link", mods: ["quiet"] });
    }
    if (native) {
      // Once converted, the mention's next step is its task.
      const created = snapshot.tasks.find(task => task.source?.managed && task.values?.sourceId === record.id);
      if (created) {
        this.primary = kitButton(this.footerEnd, "Open the created task", () => { void this.attempt("Open task", async () => { await this.plugin.openTask(created.id); this.close(); }); }, { icon: "circle-check", mods: ["primary"] });
        return;
      }
      const promote = this.primary = kitButton(this.footerEnd, "Create personal task", () => { void this.attempt("Create personal task", () => this.plugin.promote(record), promote); }, { icon: "list-plus", mods: ["primary"] });
      promote.disabled = !snapshot.canWrite;
      return;
    }
    const edit = this.primary = kitButton(this.footerEnd, conflicted(record) ? "Resolve conflicts" : "Edit", () => new TaskEditorModal(this.plugin, record).open(), { icon: "pencil", mods: ["primary"] });
    edit.disabled = !snapshot.canWrite || !canWriteTask(record, snapshot.actor, true);
  }

  // A Markdown link to the task's block (or its note), in the user's own link format.
  async copyLink(record, control) {
    const path = record.source?.path || record.values.note;
    const file = this.app.vault?.getAbstractFileByPath?.(path), subpath = record.source?.blockId ? `#^${record.source.blockId}` : "";
    const alias = taskTitle(record).replace(/[[\]|#^]/g, " ").replace(/\s+/g, " ").trim();
    const link = file && typeof this.app.fileManager?.generateMarkdownLink === "function" ? this.app.fileManager.generateMarkdownLink(file, "", subpath, alias)
      : `[[${path.replace(/\.md$/i, "")}${subpath}|${alias}]]`;
    if (!globalThis.navigator?.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
    await globalThis.navigator.clipboard.writeText(link);
    const label = control.querySelector?.(".orbit-board-button-label");
    if (label) { label.textContent = t("Copied"); setTimeout(() => { label.textContent = t("Copy link"); }, 1600); }
  }

  // Read lazily when History opens: Board audit entries for document tasks, journal events otherwise.
  async loadActivity() {
    if (this.activityLoaded) return;
    this.activityLoaded = true;
    const list = this.activityEl, api = this.plugin.provider(), record = api?.get?.("task", this.id);
    list.replaceChildren();
    let entries = [];
    try {
      // Old observations carry whole documents and mostly drop out, so read further back than the 40 rows shown.
      const audit = typeof api?.workspace?.history === "function" ? await api.workspace.history(this.id, 200) : [];
      const intents = new Map(audit.map(entry => [entry.id, entry]));
      entries = [...audit.filter(entry => ACTIVITY[entry.action]).map(entry => ({ at: entry.at, actor: entry.actor || entry.observedBy || "", text: ACTIVITY[entry.action],
        fields: Object.keys(intents.get(entry.intent)?.patch || {}) })), ...observedRows(audit, this.id)].sort((a, b) => b.at.localeCompare(a.at));
      if (!entries.length) entries = (record?.history || []).map((event, index) => ({ at: event.at, actor: event.actor, text: index ? "Updated the task" : "Created the task",
        fields: index ? Object.keys(event.patch || {}) : [] })).reverse();
    } catch (error) {
      element(list, "p", "orbit-ui-field-help").textContent = errorText(error);
      return;
    }
    if (this.disposed || list !== this.activityEl) return;
    if (!entries.length) { element(list, "p", "orbit-board-dialog-empty", "No recorded activity yet."); return; }
    for (const entry of entries.slice(0, 40)) {
      const row = element(list, "div", `orbit-board-activity-row${entry.observed ? " is-observed" : ""}`);
      if (entry.observed) observerMark(row, entry.actor, api);
      else if (entry.actor) api?.renderPerson?.(row, entry.actor);
      const text = element(row, "span", "orbit-board-activity-text");
      const known = [...new Set((entry.fields || []).filter(field => TASK_FIELDS.includes(field) || field === "assignees").map(field => field === "assignees" ? "assignee" : field))];
      text.textContent = known.length ? t(entry.observed ? "{fields} changed" : "Changed {fields}", { fields: known.map(fieldLabel).join(t(", ")) }) : t(entry.text, { name: entry.name });
      const time = element(row, "time", "orbit-board-activity-time");
      time.textContent = relativeTime(entry.at); time.title = dateTime(entry.at);
    }
  }
}

// After a conversion: a short success line with an "Open details" action on the visible Board; a notice otherwise.
function announceCreated(plugin, task) {
  const title = plainTitle(task), text = t("Created task “{title}”", { title: title.length > 40 ? `${title.slice(0, 39)}…` : title });
  const shown = view => { const root = view?.contentEl; return Boolean(root?.isConnected && (typeof root.isShown === "function" ? root.isShown() : root.offsetParent !== null)); };
  const view = (plugin.app.workspace?.getLeavesOfType?.(VIEW_TYPE) || []).map(leaf => leaf.view).find(item => typeof item?.showStatus === "function" && shown(item));
  if (!view) { new Notice(text); return; }
  view.showStatus(text, "success", { label: t("Open details"), run: () => plugin.openTask(task.id) });
}

// Converting a mention or decision request: the task editor in "Convert to task" mode, prefilled from the record (title,
// assignees, priority; due one week out). Contract: resolves with the created task, or null when the person cancels.
// A record converted elsewhere in the meantime resolves with its existing task.
function openConvertTask(plugin, record) {
  const tracked = plugin.snapshot().tasks.find(task => task.source?.managed && task.values?.sourceId === record.id);
  if (tracked) return Promise.resolve(tracked);
  return new Promise(resolve => {
    const defaults = { title: record.values.title || "", assignees: [...(record.assignees || [])], assignee: record.assignees?.[0] || "", priority: record.values.priority || "none", status: "todo" };
    new TaskEditorModal(plugin, null, defaults, { convert: record, done: task => { if (task) announceCreated(plugin, task); resolve(task); } }).open();
  });
}
module.exports = { TaskEditorModal, TaskDetailModal, openConvertTask, documentLinks, noteName };
