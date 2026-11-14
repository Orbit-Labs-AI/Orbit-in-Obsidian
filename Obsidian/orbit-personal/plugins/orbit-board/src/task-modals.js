"use strict";

// The task dialogs on the kit skeleton: a compact editor for a new or an existing task, and a two-column details view.
const { Component, Notice } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { dateField } = require("../../../../orbit-core/ui/date-picker");
const { createLiveEditor } = require("../../../../orbit-core/ui/live-editor");
const { pickTasks, pickNotes, taskItem, statusChip, chipList, tokenField, comboField, frequencyField, formatFrequency, PRIORITY_TONES } = require("../../../../orbit-core/ui/pickers");
const { STATUSES, newId } = require("../../../core/constants");
const { place } = require("../../../core/store-layout");
const {
  VIEW_TYPE, TASK_FIELDS, DEFAULT_TASK, element, input, select, titleCase, same, copy, taskTitle, friendly, richText, sourceMarkdown, renderMarkdown,
  fieldLabel, fieldValue, firstRank, changedFields, assertUnchanged, errorText, isOverdue, dueLabel, subtaskProgress, taskLocation, openTaskLocation, localDay,
  options, collator, chip, sortableList, compareTasks, between, rank, isTodo, documentLinks, noteName, missingNote, relatedTasks, holdsRelated, draftTasks,
  relationRefusal, addRelation, removeRelation, plainTitleOf,
} = require("./ui");
const { BoardModal, kitButton, kitField } = require("./modals");
const { renderActivity } = require("./task-activity");

// Pickers list "no priority" first, then the most urgent.
const PRIORITY_ORDER = ["none", "urgent", "high", "medium", "low"];
// What the Board changes on a checkbox of a note: its title and its completion; the rest is its note's Markdown.
const TODO_FIELDS = new Set(["title", "status"]);
const MAX_LINKS = 20;
let panelSerial = 0;

// New tasks are due one week from today unless the caller sets a date.
function inWeek() { const date = new Date(); date.setDate(date.getDate() + 7); return localDay(date); }

// Task titles are Markdown; plain-text messages show them without emphasis markers or link syntax.
const plainTitle = task => taskTitle(task).replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (match, target, alias) => alias || target)
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|==|`/g, "").trim();

// Status choices: the six statuses and Archived. Archived is stored as `archived: true` beside the status; choosing
// another status clears it. A checkbox only toggles between to do and done.
function statusChoices({ todo = false, current = "" } = {}) {
  const ids = todo ? ["todo", "done"] : [...STATUSES, "archived"];
  if (current && !ids.includes(current)) ids.push(current);
  return ids.map(id => [id, titleCase(id)]);
}
// Labels and projects already in use, so pickers suggest them. Projects also list the subfolders of the project folder
// (Board's setting projectRoot), or every top-level folder of the vault but Orbit's own while that setting is empty.
function usedLabels(snapshot) { return [...new Set(snapshot.tasks.flatMap(task => task.values.labels || []))].sort(); }
function usedProjects(plugin, snapshot) {
  const vault = plugin.app.vault, root = plugin.defaults?.projectRoot || "";
  const folder = root ? vault?.getAbstractFileByPath?.(root) : vault?.getRoot?.();
  const folders = (folder?.children || []).filter(child => Array.isArray(child.children) && !child.name.startsWith(".") && (root || child.path !== place("root"))).map(child => child.name);
  return [...new Set([...snapshot.tasks.map(task => task.values.project), ...folders].filter(Boolean))].sort(collator().compare);
}
// A field whose control is not one form element (chips, pickers): a muted label above it, named for assistive technology.
function kitBlock(parent, label, build, { wide = false, className = "", field = "" } = {}) {
  const wrap = element(parent, "div", `orbit-ui-field${wide ? " is-wide" : ""}${className ? ` ${className}` : ""}`);
  if (field) wrap.dataset.field = field;
  const name = element(wrap, "span", "orbit-ui-field-label", label);
  name.id = `orbit-board-field-${++panelSerial}`;
  wrap.setAttribute("role", "group"); wrap.setAttribute("aria-labelledby", name.id);
  build(wrap);
  return wrap;
}
// Opens a note in a new tab, so a dialog and its unsaved inputs stay.
async function openNoteTab(plugin, path) {
  const file = plugin.app.vault.getAbstractFileByPath(path);
  if (!file || typeof file.extension !== "string") throw new Error("The linked Markdown note does not exist. No file was created.");
  await plugin.app.workspace.getLeaf("tab").openFile(file, { active: false });
}
// A task as one picker row or relation row: status chip, plain title and where it lives.
function taskRow(record, id) {
  if (!record) return { id, title: t("Unavailable task"), chip: { text: t("Unavailable"), tone: "gray" } };
  return { ...taskItem(record), chip: statusChip(record) };
}
// A related task as a list row (prerequisites, blocking, related tasks): an icon, title, where it lives and status chip.
function taskListRow(record, id, open) {
  const row = taskRow(record, id);
  return { id, icon: "circle-dot", title: row.title, meta: row.meta, chip: row.chip, status: record?.values.status || "",
    unavailable: !record, onOpen: open, hint: open ? t("Open details") : "" };
}

// A related document as a list row: file icon, name, its folder as the meta line; the name opens it. A document that is
// gone keeps its row, muted with a Deleted chip and nothing to open.
function documentRow(path, open, gone = false) {
  const folder = String(path).split("/").slice(0, -1).join("/");
  if (gone) return { id: path, icon: "file-x", title: noteName(path), meta: folder ? friendly(folder) : "", chip: { text: t("Deleted"), tone: "gray" }, unavailable: true,
    hint: t("{path} was deleted", { path: friendly(String(path).replace(/\.md$/i, "")) }) };
  return { id: path, icon: "file-text", title: noteName(path), meta: folder ? friendly(folder) : "", hint: friendly(String(path).replace(/\.md$/i, "")), onOpen: open, openLabel: "Open linked note" };
}

// Long Markdown clamps with a soft fade; the toggle appears only when the rendered height overflows. `state.expanded`
// keeps the reader's choice across re-renders.
function clampMarkdown(app, parent, text, sourcePath, owner, state, className) {
  const clamp = element(parent, "div", `orbit-ui-markdown orbit-ui-clamp ${className}`);
  const body = renderMarkdown(app, clamp, text, sourcePath, owner);
  const more = kit.el(parent, "button", "orbit-ui-more", t("Show more"));
  more.type = "button";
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

// The task editor. Every field is the control its function needs: a Live Preview description, status with Archived, a
// date picker, related documents as rows, label chips, a project combobox, a recurrence control, a parent task picker
// and lists of subtasks, related tasks and prerequisites. A checkbox of a note shows only its title and status.
class TaskEditorModal extends BoardModal {
  constructor(plugin, record = null, defaults = {}) {
    super(plugin);
    this.record = record ? copy(record) : null;
    this.id = record?.id || newId();
    this.defaults = defaults;
    this.saving = false;
    this.error = "";
  }

  onOpen() {
    this.render();
    this.watch(() => this.updateLive());
  }

  // Which fields the task holds: a checkbox only TODO_FIELDS; subtasks are chosen when a task is created (its details
  // adopt more later).
  supports(field) {
    if (this.todo) return TODO_FIELDS.has(field);
    if (field === "children") return !this.record;
    return true;
  }

  render() {
    this.contentEl.replaceChildren();
    if (this.editorOwner) this.renderOwner.removeChild(this.editorOwner);
    this.editorOwner = new Component(); this.renderOwner.addChild(this.editorOwner);
    const record = this.record;
    this.todo = isTodo(record);
    this.mount(record ? "Edit task" : this.defaults.parentId ? "New subtask" : "New task");
    this.contentEl.classList.add("orbit-board-task-editor");
    const snapshot = this.plugin.snapshot();
    this.base = copy(record?.values || {});
    // A new task starts due one week out; a reminder stays next to the field until the person changes or confirms it.
    this.dueSuggested = !record && !Object.hasOwn(this.defaults, "due");
    const initial = { ...copy(DEFAULT_TASK), ...(record ? this.base : { rank: firstRank(snapshot.tasks), ...(this.dueSuggested ? { due: inWeek() } : {}), ...this.defaults }) };
    const parentTask = !record && this.defaults.parentId ? snapshot.tasks.find(task => task.id === this.defaults.parentId) : null;
    if (parentTask) element(this.hero, "p", "orbit-ui-meta").textContent = t("Subtask of {title}", { title: taskTitle(parentTask) });
    this.fields = {};
    this.wraps = {};
    // Values held outside a visible control: status and Archived share one control; rank and the related documents have
    // no field of their own.
    this.statusValue = initial.status || "todo";
    this.archivedValue = Boolean(initial.archived);
    this.rankValue = initial.rank;
    this.links = record ? documentLinks(record) : [];
    this.initialLinks = [...this.links];
    // Related tasks this task stores, and those stored on the other task (shown, removed from that task's details).
    this.related = [...(record?.values.related || [])]; this.initialRelated = [...this.related];
    this.incoming = record ? relatedTasks(snapshot, record).filter(id => !this.related.includes(id)) : [];
    // Subtasks of a new task: existing tasks to adopt ({ id }) and new titles ({ title }).
    this.children = [];
    this.blockedBy = [...(initial.blockedBy || [])];
    this.live = this.statusLine();
    this.latest = element(this.contentEl, "details", "orbit-board-latest");
    element(this.latest, "summary", "", "Latest saved values (your inputs below are not replaced)");
    this.latestBody = element(this.latest, "dl", "orbit-ui-props");
    const reload = this.reload = kitButton(this.contentEl, "Replace inputs with latest", () => { void this.attempt("Replace inputs with latest", async () => {
      const api = await this.plugin.readyProvider();
      const latest = api.get("task", this.id);
      if (!latest) throw new Error("This task is no longer available.");
      if (this.disposed) return;
      this.record = copy(latest);
      this.render();
    }, reload); }, { icon: "refresh-cw", mods: ["small"] });
    reload.classList.add("orbit-board-reload");
    reload.title = t("Explicitly discard this editor's unsaved inputs and load the latest saved task");
    const form = this.form = element(this.contentEl, "form", "orbit-board-form");
    const editable = this.editable = snapshot.canWrite;
    // Title and description read like the top of a document; the property grid follows.
    const main = element(form, "div", "orbit-board-editor-main");
    const titleWrap = element(main, "label", "orbit-board-editor-title");
    titleWrap.dataset.field = "title";
    element(titleWrap, "span", "orbit-board-sr-only", "Title");
    const title = input(titleWrap, "text", initial.title);
    title.required = true; title.placeholder = t("Task title"); title.setAttribute("aria-label", t("Task title"));
    this.field("title", () => title.value, value => { title.value = value ?? ""; }, title);
    if (this.supports("description")) {
      const wrap = this.wraps.description = element(main, "div", "orbit-board-editor-description");
      wrap.dataset.field = "description";
      element(wrap, "span", "orbit-board-sr-only", "Description");
      // Live Preview while typing (Markdown, LaTeX and embeds render in place); Mod+Enter saves, Escape closes.
      const editor = createLiveEditor(this.app, wrap, { owner: this.editorOwner, value: initial.description || "", placeholder: t("Add a description… Markdown and LaTeX are supported."),
        sourcePath: () => record?.source?.path || "", className: "orbit-board-description-editor", maxHeight: "360px", minHeight: "5.5em",
        onSubmit: () => this.primary?.click(), onEscape: () => this.close() });
      this.field("description", () => editor.getValue(), value => editor.setValue(value ?? ""), editor.el);
      this.descriptionEditor = editor;
    } else this.field("description", () => initial.description || "", () => {});
    // Core properties: status, priority, due date and related documents.
    let grid = element(form, "div", "orbit-ui-form-grid orbit-board-editor-grid");
    const status = this.statusControl = kitField(grid, "Status", wrap => select(wrap, statusChoices({ todo: this.todo, current: this.archivedValue ? "archived" : this.statusValue }), this.archivedValue ? "archived" : this.statusValue), { field: "status" });
    status.classList.add("dropdown");
    status.addEventListener("change", () => {
      if (status.value === "archived") this.archivedValue = true;
      else { this.archivedValue = false; this.statusValue = status.value; }
      this.updateDestination();
      // Re-render the due date: a done or canceled task is never shown as overdue.
      if (this.dueField) this.dueField.value = this.dueField.value;
    });
    this.wraps.status = status.parentNode;
    const showStatus = () => { status.value = this.archivedValue && !this.todo ? "archived" : this.statusValue; };
    this.field("status", () => this.statusValue, value => { this.statusValue = value || "todo"; showStatus(); }, status);
    this.field("archived", () => this.archivedValue, value => { this.archivedValue = Boolean(value); showStatus(); });
    if (this.supports("priority")) {
      const priority = kitField(grid, "Priority", wrap => select(wrap, PRIORITY_ORDER.map(id => [id, titleCase(id)]), initial.priority || "none"), { field: "priority" });
      priority.classList.add("dropdown");
      this.field("priority", () => priority.value, value => options(priority, PRIORITY_ORDER.map(id => [id, titleCase(id)]), value || "none"), priority);
    } else this.field("priority", () => initial.priority || "none", () => {});
    if (this.supports("due")) {
      kitBlock(grid, "Due date", wrap => {
        // Commits only on an explicit choice in the picker; its `value` reads like the other controls.
        this.dueField = dateField(wrap, { value: initial.due, label: t("Due date"), placeholder: t("Set due date"), onChange: () => this.confirmDue(),
          overdue: date => date < localDay() && !["done", "canceled"].includes(this.statusValue) });
      }, { field: "due" });
      const due = this.dueField;
      this.field("due", () => due.value, value => { due.value = value ?? ""; }, due);
      if (this.dueSuggested) {
        due.dataset.suggested = "true";
        const hint = this.dueHint = element(due.parentNode, "span", "orbit-board-due-hint");
        element(hint, "span", "orbit-ui-dot");
        element(hint, "span", "", "Due in one week by default; change it if needed.");
        // Opening the picker confirms the default as much as changing it does.
        due.addEventListener("click", () => this.confirmDue());
      }
    } else this.field("due", () => initial.due || "", () => {});
    // Related documents: rows that open the note (in a new tab, so this dialog stays) and × to remove; "Link document"
    // adds several at once.
    if (this.supports("links")) {
      this.wraps.links = kitBlock(grid, "Related documents", wrap => { this.docsBox = element(wrap, "div", "orbit-board-editor-docs"); }, { wide: true, field: "links" });
      this.renderDocs();
    }
    this.destination = element(form, "p", "orbit-board-destination");
    // Relations: parent, subtasks, related tasks and prerequisites, in their own section.
    const relations = element(form, "section", "orbit-ui-section orbit-board-relations");
    relations.dataset.field = "relations";
    element(element(relations, "div", "orbit-ui-section-header"), "span", "orbit-ui-section-title", "Relations");
    const relationGrid = element(relations, "div", "orbit-ui-form-grid orbit-board-editor-relations");
    if (this.supports("parentId")) {
      this.parentValue = initial.parentId || "";
      this.wraps.parentId = kitBlock(relationGrid, "Parent task", wrap => { this.parentBox = wrap; }, { field: "parentId" });
      this.renderParent();
    }
    this.field("parentId", () => this.supports("parentId") ? this.parentValue : initial.parentId || "", value => { this.parentValue = value || ""; this.renderParent(); });
    if (this.supports("children")) { kitBlock(relationGrid, "Subtasks", wrap => { this.childrenBox = wrap; }, { wide: true, field: "children" }); this.renderChildren(); }
    if (this.supports("related")) { kitBlock(relationGrid, "Related tasks", wrap => { this.relatedBox = wrap; }, { wide: true, field: "related" }); this.renderRelated(); }
    if (this.supports("blockedBy")) {
      this.wraps.blockedBy = kitBlock(relationGrid, "Blocked by", wrap => { this.blockedBox = wrap; }, { wide: true, field: "blockedBy" });
      this.renderBlocked();
    }
    this.field("blockedBy", () => [...this.blockedBy], value => { this.blockedBy = [...(value || [])]; this.renderBlocked(); });
    relations.hidden = !relationGrid.children.length;
    // Rarely used fields stay behind one disclosure; its summary names the ones already filled.
    const more = element(form, "details", "orbit-ui-section orbit-board-more");
    more.dataset.field = "more";
    const moreSummary = element(more, "summary", "orbit-ui-section-header");
    element(moreSummary, "span", "orbit-ui-section-title", "More fields");
    const moreHint = element(moreSummary, "span", "orbit-board-more-hint");
    grid = element(more, "div", "orbit-ui-form-grid orbit-board-editor-more");
    if (this.supports("labels")) {
      kitBlock(grid, "Labels", wrap => {
        const labels = tokenField(wrap, { value: initial.labels || [], suggestions: () => usedLabels(this.plugin.snapshot()), placeholder: t("Add a label…"), label: t("Labels") });
        this.field("labels", () => labels.value, value => { labels.value = value || []; }, labels);
      }, { wide: true, field: "labels" });
    } else this.field("labels", () => initial.labels || [], () => {});
    if (this.supports("project")) {
      kitBlock(grid, "Project", wrap => {
        const project = comboField(wrap, { value: initial.project || "", options: () => usedProjects(this.plugin, this.plugin.snapshot()), placeholder: t("Choose a project"), label: t("Project"),
          createLabel: "New project “{name}”" });
        this.field("project", () => project.value, value => { project.value = value ?? ""; }, project);
      }, { field: "project" });
    } else this.field("project", () => initial.project || "", () => {});
    if (this.supports("cycle")) {
      kitBlock(grid, "Cycle", wrap => {
        const cycle = frequencyField(wrap, { value: initial.cycle || "", label: t("Cycle") });
        this.field("cycle", () => cycle.value, value => { cycle.value = value ?? ""; }, cycle);
      }, { field: "cycle" });
    } else this.field("cycle", () => initial.cycle || "", () => {});
    this.field("rank", () => this.rankValue, value => { this.rankValue = value; });
    more.hidden = !grid.children.length;
    const filled = ["labels", "project", "cycle"].filter(field => this.supports(field) && [].concat(initial[field] || []).length);
    moreHint.textContent = filled.map(fieldLabel).join(t(", "));
    if (this.todo) element(form, "p", "orbit-ui-field-help orbit-board-editor-note", "A checkbox of a note keeps its Markdown: its title and completion change here; open its note for the rest.");
    if (!editable) this.lock();
    this.initialControls = Object.fromEntries(TASK_FIELDS.map(field => [field, copy(this.rawField(field) ?? null)]));
    this.updateDestination();
    const { end } = this.footer(form);
    kitButton(end, "Cancel", () => this.close(), { mods: ["quiet"] });
    this.save = this.primary = kitButton(end, record ? "Save" : "Create task", null, { mods: ["primary"] });
    this.save.type = "submit";
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (!this.saving) void this.attempt("Save task", () => this.submit(), this.save);
    });
    this.updateLive();
    title.focus();
  }

  // One entry per task field: read and write the control's value, so drafts and reloads treat every control alike
  // whatever it looks like.
  field(name, get, set, el = null) { this.fields[name] = { get, set, el }; }
  rawField(field) { return this.fields[field]?.get(); }
  setField(field, value) { this.fields[field]?.set(value); }
  // Read-only: every control is disabled and the pickers show plain values.
  lock() {
    for (const { el } of Object.values(this.fields)) if (el && "disabled" in el) el.disabled = true;
    this.locked = true;
    for (const render of [this.renderDocs, this.renderParent, this.renderBlocked, this.renderRelated, this.renderChildren]) render.call(this);
  }

  renderDocs() {
    const box = this.docsBox;
    if (!box) return;
    box.replaceChildren();
    // The same list rows as the details, sortable by drag; the order saves with the task.
    sortableList(this.plugin, box, { rows: this.links.map(path => documentRow(path, () => openNoteTab(this.plugin, path), missingNote(this.app, path))), focusKey: "editor-doc", removeLabel: "Unlink document",
      run: (label, action, control) => this.attempt(label, action, control),
      onMove: this.locked ? null : order => { this.links = order; this.renderDocs(); },
      onRemove: this.locked ? null : path => { this.links = this.links.filter(link => link !== path); this.renderDocs(); } });
    if (this.locked || this.links.length >= MAX_LINKS) return;
    kitButton(box, "Link document", () => {
      pickNotes(this.app, { exclude: [...this.links, this.record?.source?.path].filter(Boolean), max: MAX_LINKS - this.links.length,
        onApply: paths => { this.links = [...this.links, ...paths].slice(0, MAX_LINKS); this.renderDocs(); } });
    }, { icon: "plus", mods: ["quiet", "small"] });
  }

  renderParent() {
    const box = this.parentBox;
    if (!box) return;
    for (const child of [...box.children]) if (!child.classList.contains("orbit-ui-field-label")) child.remove();
    const snapshot = this.plugin.snapshot(), value = this.parentValue;
    if (value) {
      const parent = snapshot.tasks.find(task => task.id === value), row = taskRow(parent, value);
      chipList(box, { items: [{ id: value, label: row.title, title: row.meta, icon: "list-tree" }], disabled: this.locked,
        onRemove: () => { this.parentValue = ""; this.renderParent(); this.updateDestination(); } });
    }
    if (this.locked) { if (!value) element(box, "span", "orbit-board-prop-empty", "None"); return; }
    kitButton(box, value ? "Change" : "Choose parent task", () => {
      pickTasks(this.app, { tasks: this.plugin.snapshot().tasks, exclude: [this.id], selected: value ? [value] : [], title: t("Choose parent task"),
        describe: this.reasons("parent", task => [task.id, this.id]),
        onApply: id => { this.parentValue = id; this.renderParent(); this.updateDestination(); } });
    }, { icon: value ? "" : "plus", mods: ["quiet", "small"] });
  }

  // The task as the dialog would save it, for the relation checks: its parent, prerequisites, related tasks and the
  // subtasks it would adopt.
  draftRelations() {
    const values = { parentId: this.parentValue ?? this.base.parentId ?? "", blockedBy: [...(this.blockedBy || [])], related: [...(this.related || [])] };
    return draftTasks(this.plugin.snapshot().tasks, { id: this.id, values }, (this.children || []).filter(child => child.id).map(child => child.id));
  }

  // A picker's `describe`: a task it cannot take is listed, disabled, with the reason. `ends(task)` gives the edge's
  // [from, to] for that task.
  reasons(kind, ends) {
    const snapshot = this.plugin.snapshot(), tasks = this.draftRelations();
    return task => {
      const [from, to] = ends(task), reason = relationRefusal(snapshot, kind, from, to, tasks);
      return reason ? { ...taskRow(task), disabled: true, hint: reason } : taskRow(task);
    };
  }

  // Subtasks of a new task: existing tasks it adopts and new titles, each a row with ×; a picker adds several existing
  // tasks, the field below adds a new title with Enter.
  renderChildren() {
    const box = this.childrenBox;
    if (!box) return;
    for (const child of [...box.children]) if (!child.classList.contains("orbit-ui-field-label")) child.remove();
    const snapshot = this.plugin.snapshot(), find = id => snapshot.tasks.find(task => task.id === id);
    const rows = this.children.map((child, index) => child.id ? taskListRow(find(child.id), child.id, null)
      : { id: `new:${index}`, icon: "plus-circle", title: child.title, meta: t("New subtask") });
    sortableList(this.plugin, box, { rows, focusKey: "editor-child", removeLabel: "Remove subtask", empty: this.locked ? t("None") : "", run: (label, action, control) => this.attempt(label, action, control),
      onRemove: this.locked ? null : id => { this.children = this.children.filter((child, index) => (child.id || `new:${index}`) !== id); this.renderChildren(); } });
    if (this.locked) return;
    const line = element(box, "div", "orbit-board-new-child");
    const title = input(line, "text", ""); title.placeholder = t("New subtask title"); title.setAttribute("aria-label", t("New subtask title"));
    const add = () => {
      const text = title.value.trim();
      if (!text) return;
      this.children = [...this.children, { title: text.slice(0, 300) }]; this.renderChildren();
      this.childrenBox.querySelector?.(".orbit-board-new-child input")?.focus?.();
    };
    title.addEventListener("keydown", event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); event.stopPropagation(); add(); } });
    // Add sits in the title field's row; every relation control is the same quiet small button with its icon.
    kitButton(line, "Add", add, { icon: "plus", mods: ["quiet", "small"] });
    kitButton(box, "Choose subtasks", () => {
      const chosen = this.children.filter(child => child.id).map(child => child.id);
      pickTasks(this.app, { tasks: this.plugin.snapshot().tasks, exclude: [this.id], multiple: true, selected: chosen, title: t("Choose subtasks"), applyLabel: t("Apply"),
        describe: this.reasons("parent", task => [this.id, task.id]),
        onApply: ids => { this.children = [...this.children.filter(child => !child.id || ids.includes(child.id)), ...ids.filter(id => !chosen.includes(id)).map(id => ({ id }))]; this.renderChildren(); } });
    }, { icon: "plus", mods: ["quiet", "small"] }).dataset.focusKey = "editor-children-add";
  }

  // Related tasks: the ones this task stores (removable here) and the ones stored on the other task (removed from that
  // task's details).
  renderRelated() {
    const box = this.relatedBox;
    if (!box) return;
    for (const child of [...box.children]) if (!child.classList.contains("orbit-ui-field-label")) child.remove();
    const snapshot = this.plugin.snapshot(), find = id => snapshot.tasks.find(task => task.id === id);
    const rows = [...this.related.map(id => taskListRow(find(id), id, null)),
      ...this.incoming.filter(id => !this.related.includes(id)).map(id => ({ ...taskListRow(find(id), id, null), removable: false, hint: t("Stored on the other task: remove it there.") }))];
    sortableList(this.plugin, box, { rows, focusKey: "editor-related", removeLabel: "Remove related task", empty: this.locked ? t("None") : "", run: (label, action, control) => this.attempt(label, action, control),
      onRemove: this.locked ? null : id => { this.related = this.related.filter(item => item !== id); this.renderRelated(); } });
    if (this.locked) return;
    kitButton(box, "Add related tasks", () => {
      pickTasks(this.app, { tasks: this.plugin.snapshot().tasks, exclude: [this.id, ...this.incoming], multiple: true, selected: this.related, title: t("Related tasks"), applyLabel: t("Apply"),
        describe: this.reasons("related", task => [this.id, task.id]),
        onApply: ids => { this.related = [...this.related.filter(id => ids.includes(id)), ...ids.filter(id => !this.related.includes(id))].slice(0, 100); this.renderRelated(); } });
    }, { icon: "plus", mods: ["quiet", "small"] }).dataset.focusKey = "editor-related-add";
  }

  // Prerequisites work like subtasks: one row each (status, title, ×) and one button that adds several at once.
  renderBlocked() {
    const box = this.blockedBox;
    if (!box) return;
    for (const child of [...box.children]) if (!child.classList.contains("orbit-ui-field-label")) child.remove();
    const snapshot = this.plugin.snapshot(), find = id => snapshot.tasks.find(task => task.id === id);
    sortableList(this.plugin, box, { rows: this.blockedBy.map(id => taskListRow(find(id), id, null)), empty: this.locked ? t("None") : "", focusKey: "editor-blocked",
      removeLabel: "Remove prerequisite", run: (label, action, control) => this.attempt(label, action, control),
      onMove: this.locked ? null : order => { this.blockedBy = order; this.renderBlocked(); },
      onRemove: this.locked ? null : id => { this.blockedBy = this.blockedBy.filter(item => item !== id); this.renderBlocked(); } });
    if (!this.locked) kitButton(box, "Add prerequisites", () => this.addPrerequisites(), { icon: "plus", mods: ["quiet", "small"] }).dataset.focusKey = "editor-blocked-add";
  }

  addPrerequisites() {
    pickTasks(this.app, { tasks: this.plugin.snapshot().tasks, exclude: [this.id], multiple: true, selected: this.blockedBy, title: t("Blocked by"), applyLabel: t("Apply"),
      describe: this.reasons("blocks", task => [task.id, this.id]),
      onApply: ids => { this.blockedBy = [...this.blockedBy.filter(id => ids.includes(id)), ...ids.filter(id => !this.blockedBy.includes(id))]; this.renderBlocked(); } });
  }

  // The default due date counts as confirmed once the person opens the picker or picks a date.
  confirmDue() {
    if (!this.dueSuggested) return;
    this.dueSuggested = false;
    this.dueHint?.remove(); this.dueHint = null;
    if (this.dueField) delete this.dueField.dataset.suggested;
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

  // Where the task is kept: an existing one where it is; a new one in the task list, under the heading of its status.
  updateDestination() {
    if (!this.destination) return;
    let text = "";
    if (this.record) text = this.record.source?.path ? t("Saved in {path}", { path: friendly(this.record.source.path) }) : "";
    else {
      let path = "";
      try { path = this.plugin.provider()?.workspace?.taskListPath?.() || ""; } catch { path = ""; }
      if (path) text = t("Saved to {path} under “{status}”.", { path: friendly(path), status: t(titleCase(this.statusValue || "todo")) });
    }
    this.destination.textContent = text;
    this.destination.hidden = !text;
  }

  // The values to save. A stored field the person did not edit keeps its stored value and form.
  draft() {
    const values = {};
    for (const field of TASK_FIELDS) {
      const raw = this.rawField(field);
      if (this.record && Object.prototype.hasOwnProperty.call(this.base, field) && same(raw, this.initialControls[field])) {
        values[field] = copy(this.base[field]);
        continue;
      }
      if (field === "archived") values[field] = Boolean(raw);
      else if (field === "rank") values[field] = Number(raw);
      else if (field === "labels" || field === "blockedBy") values[field] = [...new Set(raw || [])];
      else values[field] = field === "description" ? String(raw ?? "") : String(raw ?? "").trim();
    }
    if (this.supports("links") && !same(this.links, this.initialLinks)) values.links = [...this.links];
    if (this.supports("related") && !same(this.related, this.initialRelated)) values.related = [...this.related];
    if (this.supports("children") && this.children.length) values.children = this.children.map(child => child.id ? { id: child.id } : { title: child.title });
    if (!values.title) throw new Error("Enter a title.");
    if (!Number.isFinite(values.rank)) values.rank = this.record ? this.base.rank : firstRank(this.plugin.snapshot().tasks);
    return values;
  }

  updateLive() {
    const snapshot = this.plugin.snapshot();
    const current = snapshot.tasks.find(task => task.id === this.id);
    // Every task of the task list carries the revision of the whole list, so only the task's own values tell whether it
    // changed while the dialog was open.
    const changed = Boolean(this.record) && (!current || !same(this.base, current.values));
    // The status line appears only when it has something to say.
    const message = this.error || (!snapshot.canWrite ? snapshot.reason : changed ? "This task changed elsewhere. Your inputs are kept. Review the latest values before saving." : "");
    this.setStatus(this.live, message, this.error ? "error" : "warning");
    this.latest.hidden = !changed;
    // The latest saved values are listed only while they differ from the inputs' base, and rebuilt only when they change.
    const latestKey = changed ? JSON.stringify(current?.values || null) : "";
    if (latestKey !== this.latestKey) {
      this.latestKey = latestKey;
      this.latestBody.replaceChildren();
      if (changed && current) for (const field of TASK_FIELDS.filter(field => this.supports(field) && field !== "rank")) {
        element(this.latestBody, "dt", "", fieldLabel(field));
        element(this.latestBody, "dd", "").textContent = fieldValue(field, current.values[field], snapshot);
      }
      else if (changed) element(this.latestBody, "dd", "", "Task unavailable");
    }
    this.reload.hidden = !changed;
    this.reload.disabled = !snapshot.available || this.saving;
    this.save.disabled = !snapshot.canWrite || this.saving;
  }

  async submit() {
    this.saving = true;
    try {
      const draft = this.draft();
      const api = await this.plugin.readyProvider(true);
      if (!this.record) {
        const result = await api.workspace.createTask(draft, this.id);
        this.plugin.notify();
        // The task exists; subtasks that could not be attached are reported where the person looks next.
        const failed = Array.isArray(result?.children) ? result.children.filter(item => item && (item.error || item.ok === false)) : [];
        if (failed.length) announce(this.plugin, t("Created the task. These subtasks could not be attached: {items}", {
          items: failed.map(item => `${item.title || plainTitleOf(this.plugin.snapshot().tasks.find(task => task.id === item.id) || { values: {} })}${item.error ? ` (${errorText(new Error(item.error))})` : ""}`).join(t(", ")) }), "error");
        this.close();
        return;
      }
      const current = api.get("task", this.id);
      if (!current) throw new Error("Task unavailable. Your inputs are kept.");
      const patch = changedFields(this.base, draft);
      assertUnchanged(this.base, current.values, Object.keys(patch).filter(key => key !== "links"));
      // A checkbox of a note takes its title and its status only.
      if (this.todo) for (const key of Object.keys(patch)) if (!TODO_FIELDS.has(key)) delete patch[key];
      // Fields that an older task does not hold are not added by merely opening it.
      for (const field of ["parentId", "archived"]) {
        if (!Object.hasOwn(this.base, field) && same(this.rawField(field), this.initialControls[field])) delete patch[field];
      }
      if (Object.keys(patch).length) await api.workspace.updateTask(this.id, patch, { expectedHeads: current.heads });
      this.plugin.notify();
      this.close();
    } finally {
      this.saving = false;
      if (!this.disposed) this.updateLive();
    }
  }
}

// Details: the hero (title, chips, the note the task lives in), a main column (description, documents, subtasks,
// prerequisites, related tasks, history) and a properties panel with inline pickers. One column on narrow dialogs.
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
    this.prerequisites = element(this.main, "section", "orbit-ui-modal-section orbit-board-detail-prerequisites");
    this.relatedSection = element(this.main, "section", "orbit-ui-modal-section orbit-board-detail-related");
    this.history = element(this.main, "details", "orbit-ui-section orbit-board-detail-history");
    const summary = element(this.history, "summary", "orbit-ui-section-header");
    element(summary, "span", "orbit-ui-section-title", "History");
    this.activityEl = element(this.history, "div", "orbit-board-activity");
    this.history.addEventListener("toggle", () => { if (this.history.open) void this.loadActivity(); });
    const { start, end } = this.footer();
    this.footerStart = start; this.footerEnd = end;
    // Results of explicit actions (this.error) show at once; the dialog does not wait for a refresh.
    this.showError = () => this.update();
    this.watch(() => this.update());
    this.update();
  }

  update() {
    const snapshot = this.plugin.snapshot();
    const record = snapshot.tasks.find((task) => task.id === this.id);
    const message = this.error || (!snapshot.available ? snapshot.reason : !record ? "Task unavailable" : !snapshot.canWrite ? snapshot.reason : "");
    this.setStatus(this.banner, message, this.error ? "error" : "warning");
    // Rebuilt only when what it shows changed, so a refresh never closes an open select or replaces focus. Every task
    // of the task list carries the revision of the whole list, so values tell what changed.
    const signature = JSON.stringify([record?.values, record?.progress, record?.relatedIds, record?.source?.path, record?.source?.text, snapshot.canWrite, this.error,
      snapshot.tasks.filter(task => task.values.parentId === this.id || task.id === record?.values.parentId || (task.values.blockedBy || []).includes(this.id) || (record?.values.blockedBy || []).includes(task.id)
        || (record && relatedTasks(snapshot, record).includes(task.id)))
        .map(task => [task.id, task.values.title, task.values.status, task.values.archived, task.values.rank, task.values.parentId])]);
    if (signature === this.signature) return;
    this.signature = signature;
    // A saving control is disabled and loses focus; pendingFocus brings focus back to its replacement.
    const active = this.contentEl.ownerDocument?.activeElement, focusKey = this.contentEl.contains(active) ? active?.dataset?.focusKey : this.pendingFocus || null;
    this.pendingFocus = null;
    for (const part of [this.chips, this.meta, this.summary, this.documents, this.subtasks, this.prerequisites, this.relatedSection, this.side, this.footerStart, this.footerEnd]) part.replaceChildren();
    if (this.summaryOwner) this.renderOwner.removeChild(this.summaryOwner);
    this.summaryOwner = new Component(); this.renderOwner.addChild(this.summaryOwner);
    this.activityLoaded = false;
    if (this.history.open) void this.loadActivity();
    if (!record) { this.documents.hidden = this.subtasks.hidden = this.prerequisites.hidden = this.relatedSection.hidden = this.history.hidden = true; return; }
    const writable = snapshot.canWrite;
    this.heading.replaceChildren();
    renderMarkdown(this.app, this.heading, richText(record), record.source?.path || "", this.summaryOwner);
    this.renderHero(record, snapshot);
    this.renderBody(record, snapshot, writable);
    this.renderDocuments(record, snapshot, writable);
    this.renderSubtasks(record, snapshot, writable);
    this.renderPrerequisites(record, snapshot, writable);
    this.renderRelated(record, snapshot, writable);
    this.renderProperties(record, snapshot, writable);
    this.renderFooter(record, snapshot, writable);
    this.history.hidden = false;
    if (focusKey) [...this.contentEl.querySelectorAll("[data-focus-key]")].find(node => node.dataset.focusKey === focusKey)?.focus?.({ preventScroll: true });
  }

  // Chips repeat the key properties for narrow dialogs, where the properties panel moves below the content.
  renderHero(record, snapshot) {
    const value = record.values;
    const status = statusChip(record);
    chip(this.chips, status.text, status.tone, true);
    if (PRIORITY_TONES[value.priority]) chip(this.chips, titleCase(value.priority), PRIORITY_TONES[value.priority]);
    if (value.due) chip(this.chips, t("Due {date}", { date: dueLabel(value.due) }), isOverdue(value) ? "red" : "gray", true);
    const progress = subtaskProgress(record, snapshot.tasks);
    if (progress.total) chip(this.chips, t("{done} of {total} subtasks done", progress), "gray", true);
    const path = record.source?.path;
    if (path) kit.button(this.meta, { label: friendly(path.replace(/\.md$/i, "")), variant: "link", onClick: () => { void this.attempt("Open source", async () => { await openTaskLocation(this.plugin, record); this.close(); }); } });
  }

  // The description (clamped with Show more when long); a checkbox shows its block as it reads in its note.
  renderBody(record, snapshot, writable) {
    const value = record.values, todo = isTodo(record);
    const body = todo ? sourceMarkdown(record) : value.description;
    if (String(body || "").trim()) this.clamped(this.summary, body, record.source?.path || "");
    else if (writable && !todo) {
      kitButton(this.summary, "Add a description", () => new TaskEditorModal(this.plugin, record).open(), { icon: "pencil", mods: ["quiet", "small", "flush"] });
    }
    this.summary.hidden = !this.summary.children.length;
  }

  // The description clamps like any long Markdown; this.expanded keeps the reader's choice across refreshes.
  clamped(parent, text, sourcePath) {
    return clampMarkdown(this.app, parent, text, sourcePath, this.summaryOwner, this, "orbit-board-detail-description");
  }

  // Related documents as list rows in their stored order (`links`, sortable by drag): the name opens the note, × unlinks
  // it, "Link document" picks several notes at once. A checkbox links none: its note is its source.
  renderDocuments(record, snapshot, writable) {
    const section = this.documents, links = documentLinks(record), linkable = !isTodo(record);
    section.hidden = !linkable || (!links.length && !writable);
    if (section.hidden) return;
    const header = element(section, "div", "orbit-board-section-header");
    element(header, "h3", "orbit-ui-modal-section-title", "Related documents");
    if (links.length) element(header, "span", "orbit-ui-count", links.length);
    element(header, "span", "orbit-ui-spacer");
    if (writable && links.length < MAX_LINKS) {
      const add = kitButton(header, "Link document", () => this.linkDocument(record, add), { icon: "plus", mods: ["quiet", "small"] });
      add.dataset.focusKey = "documents-add";
    }
    sortableList(this.plugin, section, { focusKey: "doc", empty: t("No related documents yet."), removeLabel: "Unlink document",
      run: (label, action, control) => this.attempt(label, action, control),
      rows: links.map(path => documentRow(path, async () => { await this.plugin.openNote(path); this.close(); }, missingNote(this.app, path))),
      onMove: writable ? order => this.saveField("links", order, null, record, "Change order") : null,
      onRemove: writable ? path => { this.pendingFocus = "documents-add"; this.saveField("links", links.filter(link => link !== path), null, record); } : null });
  }

  linkDocument(record, control) {
    const links = documentLinks(record);
    pickNotes(this.app, { exclude: [...links, record.source?.path].filter(Boolean), max: MAX_LINKS - links.length,
      onApply: paths => {
        this.pendingFocus = "documents-add";
        this.saveField("links", [...links, ...paths].slice(0, MAX_LINKS), control, record);
      } });
  }

  // Subtasks as list rows in their order among siblings (rank; Manual order on the Board shows the same): checkbox,
  // title (opens its details), status, × (no longer a subtask). Dragging a row, or Move up / Move down, stores its new
  // rank between its new neighbours. Checkboxes follow their note and do not move.
  renderSubtasks(record, snapshot, writable) {
    const children = snapshot.tasks.filter(task => task.id !== record.id && task.values.parentId === record.id).sort(compareTasks("rank"));
    this.subtasks.hidden = !children.length && !writable;
    if (this.subtasks.hidden) return;
    const header = element(this.subtasks, "div", "orbit-board-section-header");
    element(header, "h3", "orbit-ui-modal-section-title", "Subtasks");
    const progress = subtaskProgress(record, snapshot.tasks);
    if (progress.total) element(header, "span", "orbit-ui-count", `${progress.done}/${progress.total}`);
    element(header, "span", "orbit-ui-spacer");
    if (writable) {
      kitButton(header, "Add subtask", () => new TaskEditorModal(this.plugin, null, { parentId: record.id }).open(), { icon: "plus", mods: ["quiet", "small"] });
      // Existing tasks become subtasks too; each is written on its own, and one that cannot is named.
      const adopt = kitButton(header, "Add existing tasks", () => pickTasks(this.app, { tasks: this.plugin.snapshot().tasks, exclude: [record.id, ...children.map(task => task.id)], multiple: true,
        title: t("Choose subtasks"), applyLabel: t("Apply"), describe: this.reasons("parent", task => [record.id, task.id]),
        onApply: ids => { this.pendingFocus = "subtasks-adopt"; void this.attempt("Add existing tasks", () => this.adopt(record.id, ids), adopt); } }), { icon: "list-tree", mods: ["quiet", "small"] });
      adopt.dataset.focusKey = "subtasks-adopt";
    }
    const rows = children.map(task => ({
      id: task.id, title: plainTitle(task), status: task.values.status,
      render: node => renderMarkdown(this.app, node, richText(task), task.source?.path || "", this.summaryOwner),
      check: { checked: task.values.status === "done", disabled: !writable, label: t("Toggle {title}", { title: taskTitle(task) }), onChange: () => this.toggle(task) },
      onOpen: async () => { await this.plugin.openTask(task.id); this.close(); }, hint: t("Open details"),
      chip: statusChip(task), sortable: writable && !isTodo(task), removable: writable && !isTodo(task),
    }));
    sortableList(this.plugin, this.subtasks, { rows, focusKey: "subtask", empty: t("No subtasks yet."), removeLabel: "Remove from parent",
      run: (label, action, control) => this.attempt(label, action, control),
      onMove: writable ? (order, id) => this.rankSubtask(children, order, id) : null,
      onRemove: id => this.detachSubtask(children.find(task => task.id === id)) });
  }

  // Ticks or unticks a subtask, if it is still as it was displayed.
  async toggle(task) {
    const api = await this.plugin.readyProvider(true), current = api.get("task", task.id);
    if (!current || current.values.status !== task.values.status) throw new Error("The task changed since it was displayed. Review it and try again.");
    await api.workspace.toggleTask(task.id, current.heads);
  }

  // A picker's `describe` for this task's relations: a task that cannot take the edge is disabled with the reason.
  reasons(kind, ends) {
    const snapshot = this.plugin.snapshot();
    return task => { const [from, to] = ends(task), reason = relationRefusal(snapshot, kind, from, to); return reason ? { ...taskRow(task), disabled: true, hint: reason } : taskRow(task); };
  }

  // Adopts existing tasks as subtasks, one write each; the ones that failed are named together.
  async adopt(parentId, ids) {
    const failed = [];
    for (const id of ids) {
      try { await addRelation(this.plugin, "parent", parentId, id); }
      catch (error) { failed.push(`${plainTitleOf(this.plugin.snapshot().tasks.find(task => task.id === id) || { values: {} })}: ${errorText(error)}`); }
    }
    if (failed.length) throw new Error(t("These tasks could not become subtasks: {items}", { items: failed.join(t(", ")) }));
  }

  // Related tasks, both directions, as list rows; × removes the edge from the task that stores it. One button adds
  // several.
  renderRelated(record, snapshot, writable) {
    const section = this.relatedSection, ids = relatedTasks(snapshot, record);
    section.hidden = !ids.length && !(writable && holdsRelated(record));
    if (section.hidden) return;
    const header = element(section, "div", "orbit-board-section-header");
    element(header, "h3", "orbit-ui-modal-section-title", "Related tasks");
    if (ids.length) element(header, "span", "orbit-ui-count", ids.length);
    element(header, "span", "orbit-ui-spacer");
    if (writable) {
      const add = kitButton(header, "Add related tasks", () => pickTasks(this.app, { tasks: this.plugin.snapshot().tasks, exclude: [record.id, ...ids], multiple: true, title: t("Related tasks"), applyLabel: t("Apply"),
        describe: this.reasons("related", task => [record.id, task.id]),
        onApply: chosen => { this.pendingFocus = "related-add"; void this.attempt("Add related tasks", async () => { for (const id of chosen) await addRelation(this.plugin, "related", record.id, id); }, add); } }), { icon: "plus", mods: ["quiet", "small"] });
      add.dataset.focusKey = "related-add";
    }
    const find = id => snapshot.tasks.find(task => task.id === id);
    const open = id => async () => { await this.plugin.openTask(id); this.close(); };
    sortableList(this.plugin, section, { rows: ids.map(id => taskListRow(find(id), id, find(id) ? open(id) : null)), focusKey: "related", empty: t("None"), removeLabel: "Remove related task",
      run: (label, action, control) => this.attempt(label, action, control),
      onRemove: writable ? id => { this.pendingFocus = "related-add"; return removeRelation(this.plugin, "related", record.id, id); } : null });
  }

  // Stores a subtask's place among its siblings: a rank between its new neighbours. When they have no room between them
  // (equal ranks), every sibling is renumbered in the new order.
  async rankSubtask(children, order, id) {
    const api = await this.plugin.readyProvider(true), byId = new Map(children.map(task => [task.id, task])), index = order.indexOf(id);
    // Each write reads the task again: every write changes the revision of the whole task list.
    const write = async (task, value) => {
      const current = api.get("task", task.id);
      if (!current || rank(current) !== rank(task)) throw new Error("The task changed since it was displayed. Review it and try again.");
      if (rank(current) !== value) await api.workspace.updateTask(task.id, { rank: value }, { expectedHeads: current.heads });
    };
    let value = null;
    try { value = between(byId.get(order[index - 1]), byId.get(order[index + 1])); } catch { value = null; }
    if (value !== null) { await write(byId.get(id), value); return; }
    const tasks = order.map(item => byId.get(item));
    if (tasks.some(isTodo)) throw new Error("These ranks have no space between them. Edit a task's Rank to separate them, then retry.");
    for (const [position, task] of tasks.entries()) await write(task, (position + 1) * 1024);
  }

  async detachSubtask(task) {
    if (!task) return;
    const api = await this.plugin.readyProvider(true), current = api.get("task", task.id);
    if (!current || current.values.parentId !== task.values.parentId) throw new Error("The task changed since it was displayed. Review it and try again.");
    await api.workspace.updateTask(task.id, { parentId: "" }, { expectedHeads: current.heads });
  }

  // Prerequisites (Blocked by) work like subtasks: one list row per task in the stored order of `blockedBy` (sortable by
  // drag) with its status, open and × remove; one add button picks several at once. A second list names the tasks that
  // wait for this one (Blocking).
  renderPrerequisites(record, snapshot, writable) {
    const section = this.prerequisites, todo = isTodo(record);
    const blockedBy = record.values.blockedBy || [], blocking = snapshot.tasks.filter(task => task.id !== record.id && (task.values.blockedBy || []).includes(record.id));
    const editable = writable && !todo;
    section.hidden = !blockedBy.length && !blocking.length && !editable;
    if (section.hidden) return;
    const header = element(section, "div", "orbit-board-section-header");
    element(header, "h3", "orbit-ui-modal-section-title", "Blocked by");
    if (blockedBy.length) element(header, "span", "orbit-ui-count", blockedBy.length);
    element(header, "span", "orbit-ui-spacer");
    if (editable) {
      const add = kitButton(header, "Add prerequisites", () => this.addPrerequisites(record, snapshot), { icon: "plus", mods: ["quiet", "small"] });
      add.dataset.focusKey = "blocked-add";
    }
    const find = id => snapshot.tasks.find(task => task.id === id);
    const open = id => async () => { await this.plugin.openTask(id); this.close(); };
    const run = (label, action, control) => this.attempt(label, action, control);
    sortableList(this.plugin, section, { rows: blockedBy.map(id => taskListRow(find(id), id, find(id) ? open(id) : null)), focusKey: "blocked", run,
      empty: editable ? "" : t("None"), removeLabel: "Remove prerequisite", onMove: editable ? order => this.saveField("blockedBy", order, null, record, "Change order") : null,
      onRemove: editable ? id => { this.pendingFocus = "blocked-add"; this.saveField("blockedBy", blockedBy.filter(item => item !== id), null, record); } : null });
    if (!blocking.length) return;
    element(section, "h4", "orbit-board-subheading", "Blocking");
    sortableList(this.plugin, section, { rows: blocking.map(task => taskListRow(task, task.id, open(task.id))), focusKey: "blocking", run });
  }

  addPrerequisites(record, snapshot) {
    const current = record.values.blockedBy || [];
    pickTasks(this.app, { tasks: snapshot.tasks, exclude: [record.id], multiple: true, selected: current, title: t("Blocked by"), applyLabel: t("Apply"),
      describe: this.reasons("blocks", task => [task.id, record.id]),
      onApply: ids => { this.pendingFocus = "blocked-add"; this.saveField("blockedBy", [...current.filter(id => ids.includes(id)), ...ids.filter(id => !current.includes(id))], null, record); } });
  }

  // The properties panel: every value is its own control where the task holds it (status with Archived, priority, due
  // date, label chips, project, cycle, parent); plain values otherwise. Each change saves at once.
  renderProperties(record, snapshot, writable) {
    const value = record.values, todo = isTodo(record);
    const editable = writable && !todo;
    const list = element(this.side, "dl", "orbit-ui-props orbit-board-props");
    const row = (field, label, fill) => {
      element(list, "dt", "", label).dataset.field = field;
      const cell = element(list, "dd");
      cell.dataset.field = field;
      fill(cell);
      return cell;
    };
    const picker = (field, entries, current, patch = next => ({ [field]: next })) => cell => {
      const control = select(cell, entries, current);
      control.className = "dropdown orbit-board-prop-select";
      control.dataset.focusKey = `prop-${field}`;
      control.dataset.value = current;
      control.setAttribute("aria-label", fieldLabel(field));
      control.addEventListener("change", () => this.saveField(patch(control.value), null, control, record, { status: "Change status", priority: "Change priority" }[field]));
    };
    // Plain values sit in a text span sized like one control line, so labels align with their first line.
    const text = (cell, content, empty = false) => { element(cell, "span", `orbit-board-prop-text${empty ? " orbit-board-prop-empty" : ""}`).textContent = content; };
    const focusInner = (control, key) => { const target = control.querySelector?.("input, select"); if (target) target.dataset.focusKey = key; };
    const statusNow = value.archived && !todo ? "archived" : value.status;
    row("status", "Status", writable
      ? picker("status", statusChoices({ todo, current: statusNow }), statusNow, next => next === "archived" ? { archived: true } : { status: next, ...(value.archived ? { archived: false } : {}) })
      : cell => { const status = statusChip(record); chip(cell, status.text, status.tone, true); });
    // A checkbox keeps its priority and due date in its note's Markdown.
    row("priority", "Priority", editable ? picker("priority", PRIORITY_ORDER.map(id => [id, titleCase(id)]), value.priority || "none")
      : cell => text(cell, t(titleCase(value.priority || "none")), !PRIORITY_TONES[value.priority]));
    // The date saves once per explicit choice in the picker, never per keystroke.
    row("due", "Due date", cell => {
      const field = dateField(cell, { value: value.due || "", label: t("Due date"), placeholder: t(editable ? "Set due date" : "None"), disabled: !editable,
        className: "mod-quiet orbit-board-prop-date", overdue: date => isOverdue({ ...value, due: date }),
        onChange: next => { this.pendingFocus = "prop-due"; this.saveField("due", next, field, record); } });
      field.dataset.focusKey = "prop-due";
    });
    if (editable || (value.labels || []).length) row("labels", "Labels", cell => {
      if (!editable) { for (const label of value.labels) chip(cell, friendly(label), "gray", true).title = friendly(label); return; }
      const labels = tokenField(cell, { value: value.labels || [], suggestions: () => usedLabels(this.plugin.snapshot()), placeholder: t("Add a label…"), label: t("Labels"),
        onChange: next => this.saveField("labels", next, null, record) });
      labels.classList.add("orbit-board-prop-tokens"); focusInner(labels, "prop-labels");
    });
    if (editable || value.project) row("project", "Project", cell => {
      if (!editable) { text(cell, friendly(value.project)); return; }
      const project = comboField(cell, { value: value.project || "", options: () => usedProjects(this.plugin, this.plugin.snapshot()), placeholder: t("Choose a project"), label: t("Project"),
        createLabel: "New project “{name}”", onChange: next => this.saveField("project", next, null, record) });
      project.classList.add("orbit-board-prop-combo"); focusInner(project, "prop-project");
    });
    if (editable || value.cycle) row("cycle", "Cycle", cell => {
      if (!editable) { text(cell, formatFrequency(value.cycle)); return; }
      const cycle = frequencyField(cell, { value: value.cycle || "", label: t("Cycle"), onChange: next => this.saveField("cycle", next, null, record) });
      cycle.classList.add("orbit-board-prop-frequency"); focusInner(cycle, "prop-cycle");
    });
    const find = id => snapshot.tasks.find(task => task.id === id) || { id };
    if (value.parentId || editable) row("parentId", "Parent task", cell => {
      if (value.parentId) {
        const parent = find(value.parentId);
        const link = kit.button(cell, { label: parent.values ? plainTitle(parent) : t("Unavailable task"), variant: "quiet", disabled: !parent.values,
          onClick: () => { void this.attempt("Task details", async () => { await this.plugin.openTask(parent.id); this.close(); }); } });
        link.classList.add("orbit-board-relation");
        if (parent.values) { const status = statusChip(parent); chip(link, status.text, status.tone, true); }
        if (editable) {
          const remove = kit.iconButton(cell, { icon: "x", label: t("Remove {name}", { name: t("Parent task") }), size: "small", onClick: () => { this.pendingFocus = "prop-parent"; this.saveField("parentId", "", null, record); } });
          remove.classList.add("orbit-board-prop-remove"); remove.dataset.focusKey = "prop-parent-remove";
        }
      }
      if (!editable) return;
      const choose = kitButton(cell, value.parentId ? "Change" : "Choose parent task", () => {
        pickTasks(this.app, { tasks: this.plugin.snapshot().tasks, exclude: [record.id], selected: value.parentId ? [value.parentId] : [], title: t("Choose parent task"),
          describe: this.reasons("parent", task => [task.id, record.id]),
          onApply: id => { this.pendingFocus = "prop-parent"; this.saveField("parentId", id, null, record); } });
      }, { icon: value.parentId ? "" : "list-tree", mods: ["quiet", "small", ...(value.parentId ? [] : ["flush"])] });
      choose.dataset.focusKey = "prop-parent";
    });
  }

  // Property edits save at once; errors land in the dialog's status line. `field` is a field name (with `next`) or a
  // whole patch object. A field that changed since it was displayed is never overwritten.
  saveField(field, next, control, record, label = "") {
    const patch = typeof field === "string" ? { [field]: next } : field, name = typeof field === "string" ? field : Object.keys(field)[0];
    label ||= { status: "Change status", priority: "Change priority", due: "Change due date", links: "Link document", labels: "Change labels",
      project: "Change project", cycle: "Change cycle", parentId: "Change parent task", blockedBy: "Change prerequisites", archived: "Change status" }[name] || "Save task";
    void this.attempt(label, async () => {
      const api = await this.plugin.readyProvider(true), current = api.get("task", this.id);
      if (!current) throw new Error("This task is no longer available.");
      // Linked documents are compared as shown, at their current paths.
      if (Object.keys(patch).some(key => !same(current.values[key] ?? null, record.values[key] ?? null))) throw new Error("The task changed since it was displayed. Review it and try again.");
      await api.workspace.updateTask(this.id, patch, { expectedHeads: current.heads });
    }, control);
  }

  renderFooter(record, snapshot, writable) {
    if (taskLocation(record)) kitButton(this.footerStart, "Open source", () => { void this.attempt("Open source", async () => { await openTaskLocation(this.plugin, record); this.close(); }); }, { icon: "file-text" });
    if (record.source?.path) {
      const link = kitButton(this.footerStart, "Copy link", () => { void this.attempt("Copy link", () => this.copyLink(record, link), link); }, { icon: "link", mods: ["quiet"] });
    }
    const edit = this.primary = kitButton(this.footerEnd, "Edit", () => new TaskEditorModal(this.plugin, record).open(), { icon: "pencil", mods: ["primary"] });
    edit.disabled = !writable;
  }

  // A Markdown link to the task's block, in the person's own link format.
  async copyLink(record, control) {
    const path = record.source.path;
    const file = this.app.vault?.getAbstractFileByPath?.(path), subpath = record.source?.blockId ? `#^${record.source.blockId}` : "";
    const alias = taskTitle(record).replace(/[[\]|#^]/g, " ").replace(/\s+/g, " ").trim();
    const link = file && typeof this.app.fileManager?.generateMarkdownLink === "function" ? this.app.fileManager.generateMarkdownLink(file, "", subpath, alias)
      : `[[${path.replace(/\.md$/i, "")}${subpath}|${alias}]]`;
    if (!globalThis.navigator?.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
    await globalThis.navigator.clipboard.writeText(link);
    const label = control.querySelector?.(".orbit-ui-btn-label");
    if (label) { label.textContent = t("Copied"); setTimeout(() => { label.textContent = t("Copy link"); }, 1600); }
  }

  // Read lazily when History opens. Each load has a generation: only the newest one of an open dialog draws.
  async loadActivity() {
    if (this.activityLoaded) return;
    this.activityLoaded = true;
    const generation = this.activityGeneration = (this.activityGeneration || 0) + 1, list = this.activityEl;
    await renderActivity(this.plugin, this.id, list, () => !this.disposed && generation === this.activityGeneration && list === this.activityEl);
  }
}

// A message for after a dialog closed: the status line of the visible Board, else a notice.
function announce(plugin, text, tone = "success", action = null) {
  const shown = view => { const root = view?.contentEl; return Boolean(root?.isConnected && (typeof root.isShown === "function" ? root.isShown() : root.offsetParent !== null)); };
  const view = (plugin.app.workspace?.getLeavesOfType?.(VIEW_TYPE) || []).map(leaf => leaf.view).find(item => typeof item?.showStatus === "function" && shown(item));
  if (!view) { new Notice(text); return; }
  view.showStatus(text, tone, action);
}

module.exports = { TaskEditorModal, TaskDetailModal };
