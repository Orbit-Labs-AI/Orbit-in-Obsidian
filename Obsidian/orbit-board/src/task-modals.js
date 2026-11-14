"use strict";

// Task editor and detail dialogs on the kit skeleton: a compact create/edit form (also the "Convert to task" dialog for
// mentions and requests) and a Linear-style two-column details view.
const { Component, Notice } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { canEdit, PERMISSIONS } = require("../../orbit-collab-core/permissions");
const { t } = require("../../orbit-core/runtime/i18n");
const { dateField } = require("../../orbit-collab-core/date-picker");
const { createLiveEditor } = require("../../orbit-collab-core/live-editor");
const { flashElement } = require("../../orbit-collab-core/reveal");
const {
  pickTasks, pickDecision, pickNotes, taskItem, statusChip, chipList, tokenField, comboField, frequencyField, formatFrequency, PRIORITY_TONES,
} = require("../../orbit-collab-core/pickers");
const { STATUSES } = require("../../orbit-core/collab/core-constants");
const { newId } = require("../../orbit-core/runtime/ids");
const { safeNotePath } = require("../../orbit-core/storage/vault-paths");
const {
  VIEW_TYPE, TASK_FIELDS, PERMISSION_LABELS, DEFAULT_TASK, element, input, select, titleCase, conflicted, same, copy,
  short, taskTitle, friendly, richText, sourceMarkdown, renderMarkdown, fieldLabel, fieldValue, canWriteTask, firstRank,
  changedFields, assertUnchanged, renderConflicts, assigneesOf, errorText, isOverdue, dueLabel, subtaskProgress, taskLocation, openTaskLocation,
  pickAssignees, commentsApi, commentsPlaceholder, localDay, options, collator, followTasks, chip,
  sortableList, compareTasks, between, rank, adminState, MENTION_KINDS, documentLinks, noteName, relatedTasks,
  holdsRelated, draftTasks, relationRefusal, editRelation, addRelation, removeRelation, plainTitleOf,
} = require("./ui");
const {
  docPolicyOf, noteAccessRefusal, assertNoteAccess, taskCreateTargetPath, relatedLinkState, isQuarantinedTask,
} = require("./ui");
const { BoardModal, kitButton, kitField } = require("./modals");
const { breadcrumb, fileName } = require("./mentions-panel");
const { deletedDocument } = require("../../orbit-core/collab/notification-links");
const { coldRecord, retryCold, linkedDecisions, decisionState } = require("./decisions-panel");
const { renderActivity } = require("./task-activity");

// Data-format default from Identity's member folders; shown only as the save destination hint.
const MEMBER_ROOT = "团队/成员与分工";   // Identity's default member root (its setting memberRoot)
// Pickers list "no priority" first, then the most urgent.
const PRIORITY_ORDER = ["none", "urgent", "high", "medium", "low"];
// Fields a conversion (workspace.promote) may set; relations, permissions, related documents and rank start empty.
const CONVERT_FIELDS = new Set(["title", "description", "status", "assignee", "priority", "due", "labels", "project", "cycle"]);
// Inline todo lines keep their original Markdown: title, completion and people only.
const INLINE_FIELDS = new Set(["title", "status", "assignee"]);
const MAX_LINKS = 20;
const PROJECT_ROOT = "项目";   // the default of Board's setting projectRoot
let panelSerial = 0;

// New tasks are due one week from today unless the caller sets a date.
function inWeek() { const date = new Date(); date.setDate(date.getDate() + 7); return localDay(date); }

// Task titles are Markdown; plain-text messages show them without emphasis markers or link syntax.
const plainTitle = task => taskTitle(task).replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (match, target, alias) => alias || target)
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|==|`/g, "").trim();

// Status choices: the six workflow statuses and Archived. Archived is stored as `archived: true` beside the status, so
// installed builds keep reading it; choosing another status clears it. Inline todo lines only toggle todo and done.
function statusChoices({ inline = false, archivable = true, current = "" } = {}) {
  const ids = inline ? ["todo", "done"] : [...STATUSES, ...(archivable ? ["archived"] : [])];
  if (current && !ids.includes(current)) ids.push(current);
  return ids.map(id => [id, titleCase(id)]);
}
// Tasks that pickers offer: never mentions or requests.
const realTasks = snapshot => snapshot.tasks.filter(task => !MENTION_KINDS.includes(task.nativeKind));
// Labels and projects already in use, so pickers suggest them; projects also list the subfolders of the project root
// (Board's setting projectRoot, 项目 by default).
function usedLabels(snapshot) { return [...new Set(snapshot.tasks.filter(task => !conflicted(task)).flatMap(task => task.values.labels || []))].sort(); }
function usedProjects(plugin, snapshot) {
  const folders = (plugin.app.vault?.getAbstractFileByPath?.(plugin.prefs?.projectRoot || PROJECT_ROOT)?.children || []).filter(child => Array.isArray(child.children)).map(child => child.name);
  return [...new Set([...snapshot.tasks.filter(task => !conflicted(task)).map(task => task.values.project), ...folders].filter(Boolean))].sort(collator().compare);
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
// A related task as a list row (prerequisites, blocking): a status icon, title, where it lives, status chip and people.
function taskListRow(record, id, open) {
  const row = taskRow(record, id);
  return { id, icon: "circle-dot", title: row.title, meta: row.meta, chip: row.chip, people: record ? assigneesOf(record) : [], status: record?.values.status || "",
    unavailable: !record, onOpen: open, hint: open ? t("Open details") : "" };
}

// A related document as a list row: file icon, name, its folder as the meta line; the name opens it. A deleted page
// (Identity's document lifecycle) keeps its row, muted with a Deleted chip and nothing to open, so the link is not broken.
function documentRow(path, open, gone = null) {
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

// Avatar plus display name: the kit's quiet button when it opens a picker, else plain text.
function personChip(plugin, parent, login, onClick) {
  const name = login ? plugin.snapshot().members.find(member => member.id === login)?.values.label || login : t("Unassigned");
  const node = onClick ? kit.button(parent, { label: name, variant: "quiet", onClick }) : kit.el(parent, "span", "orbit-board-person-chip");
  node.classList.add("orbit-board-person");
  const avatar = plugin.provider()?.renderPerson?.(node, login);
  if (avatar) node.prepend(avatar);
  if (!onClick) kit.el(node, "span", "orbit-board-person-name", name);
  return node;
}

// options.convert: a mention or request to convert ("Convert to task" mode; options.done receives the created task or null).
// Every field is the control its function needs: Live Preview description, status with Archived, member picker, date
// picker, related documents as chips, label chips, a project combobox, a recurrence control, single task and decision
// pickers and a prerequisites module. A field the task's storage cannot hold is not shown at all.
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

  // Which fields this task's storage holds: a conversion sets only CONVERT_FIELDS, an inline todo line only
  // INLINE_FIELDS; member task notes and new tasks link several documents, journal tasks one, other sources none.
  supports(field) {
    if (this.candidate) return CONVERT_FIELDS.has(field);
    if (this.inline) return INLINE_FIELDS.has(field);
    // Related documents: a list in member task notes and new tasks; one note in journal tasks and older task notes; none
    // for document tasks, whose document is the task.
    if (field === "links") return !this.record || !this.record.source || (this.record.source.managed && !this.record.source.documentTask);
    // Subtasks are chosen when a task is created (its details adopt more later); related tasks live in member task
    // blocks and front-matter tasks.
    if (field === "children") return !this.record;
    if (field === "related") return !this.record || holdsRelated(this.record);
    return true;
  }

  render() {
    this.contentEl.replaceChildren();
    if (this.editorOwner) this.renderOwner.removeChild(this.editorOwner);
    this.editorOwner = new Component(); this.renderOwner.addChild(this.editorOwner);
    const convert = Boolean(this.candidate), record = this.record;
    this.inline = Boolean(record?.source && !record.source.managed && !record.source.documentTask);
    this.mount(convert ? "Convert to task" : record ? (conflicted(record) ? "Resolve task conflicts" : "Edit task") : this.defaults.parentId ? "New subtask" : "New task");
    this.contentEl.classList.add("orbit-board-task-editor");
    const snapshot = this.plugin.snapshot();
    this.base = copy(record?.values || {});
    // A new task starts due one week out; a reminder stays next to the field until the person changes or confirms it.
    this.dueSuggested = !record && !Object.hasOwn(this.defaults, "due");
    const initial = { ...copy(DEFAULT_TASK), ...(record ? this.base : { assignee: snapshot.actor || "", rank: firstRank(snapshot.tasks), ...(this.dueSuggested ? { due: inWeek() } : {}), ...this.defaults }) };
    const parentTask = !record && this.defaults.parentId ? snapshot.tasks.find(task => task.id === this.defaults.parentId) : null;
    if (parentTask) element(this.hero, "p", "orbit-ui-meta").textContent = t("Subtask of {title}", { title: taskTitle(parentTask) });
    if (convert) this.renderSourceLink();
    this.selectedAssignees = [...(record?.assignees || (!record && initial.assignees) || (initial.assignee ? [initial.assignee] : []))];
    this.conflictBase = copy(record?.conflicts || {});
    this.fields = {};
    this.wraps = {};
    this.resolutions = {};
    // Values held outside a visible control: status and Archived share one control; rank, the journal note and the
    // related documents have no field of their own.
    this.statusValue = initial.status || "todo";
    this.archivedValue = Boolean(initial.archived);
    this.rankValue = initial.rank;
    this.links = record ? documentLinks(record) : [];
    // Related tasks this task stores, and those stored on the other task (shown, removed from that task's details).
    this.related = [...(record?.values.related || [])]; this.initialRelated = [...this.related];
    this.incoming = record ? relatedTasks(snapshot, record).filter(id => !this.related.includes(id)) : [];
    // Subtasks of a new task: existing tasks to adopt ({ id }) and new titles ({ title }).
    this.children = [];
    this.initialLinks = [...this.links];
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
    if (convert) { this.quote = element(this.contentEl, "section", "orbit-board-convert-quote"); this.renderQuote(); }
    const form = this.form = element(this.contentEl, "form", "orbit-board-form");
    const editable = this.editable = snapshot.canWrite && (!record || canWriteTask(record, snapshot.actor, true));
    // Title and description read like the top of a document; the property grid follows.
    const main = element(form, "div", "orbit-board-editor-main");
    const titleWrap = element(main, "label", "orbit-board-editor-title");
    titleWrap.dataset.field = "title";
    element(titleWrap, "span", "orbit-board-sr-only", "Title");
    const title = input(titleWrap, "text", initial.title);
    title.required = true; title.placeholder = t("Task title"); title.setAttribute("aria-label", t("Task title"));
    title.addEventListener("input", () => this.touch("title"));
    this.field("title", () => title.value, value => { title.value = value ?? ""; }, title);
    if (this.supports("description")) {
      const wrap = this.wraps.description = element(main, "div", "orbit-board-editor-description");
      wrap.dataset.field = "description";
      element(wrap, "span", "orbit-board-sr-only", "Description");
      // Live Preview while typing (Markdown, LaTeX and embeds render in place); Mod+Enter saves, Escape closes.
      const editor = createLiveEditor(this.app, wrap, { owner: this.editorOwner, value: initial.description || "", placeholder: t("Add a description… Markdown and LaTeX are supported."),
        sourcePath: () => record?.source?.path || this.candidate?.source?.path || "", className: "orbit-board-description-editor", maxHeight: "360px", minHeight: "5.5em",
        onChange: () => this.touch("description"), onSubmit: () => this.primary?.click(), onEscape: () => this.close() });
      this.field("description", () => editor.getValue(), value => editor.setValue(value ?? ""), editor.el);
      this.descriptionEditor = editor;
    } else this.field("description", () => initial.description || "", () => {});
    // Core properties: status, assignees, priority, due date and related documents.
    let grid = element(form, "div", "orbit-ui-form-grid orbit-board-editor-grid");
    const status = this.statusControl = kitField(grid, "Status", wrap => select(wrap, statusChoices({ inline: this.inline, archivable: !convert && !this.inline }), this.archivedValue ? "archived" : this.statusValue), { field: "status" });
    status.classList.add("dropdown");
    status.addEventListener("change", () => {
      if (status.value === "archived") { this.archivedValue = true; this.touch("archived"); }
      else { this.archivedValue = false; this.statusValue = status.value; this.touch("status"); this.touch("archived"); }
      this.updateDestination();
      // Re-render the due date: a done or canceled task is never shown as overdue.
      if (this.dueField) this.dueField.value = this.dueField.value;
    });
    this.wraps.status = status.parentNode;
    const showStatus = () => { status.value = this.archivedValue && this.supports("archived") ? "archived" : this.statusValue; };
    this.field("status", () => this.statusValue, value => { this.statusValue = value || "todo"; showStatus(); }, status);
    this.field("archived", () => this.archivedValue, value => { this.archivedValue = Boolean(value); showStatus(); });
    this.wraps.assignee = kitBlock(grid, "Assigned to", wrap => {
      const avatars = element(element(wrap, "div", "orbit-board-editor-people"), "span", "orbit-board-people");
      const renderPeople = () => {
        avatars.replaceChildren();
        const choose = () => {
          const current = this.plugin.provider();
          const pick = record && !record.source ? current?.pickMember : current?.pickMembers;
          if (typeof pick !== "function") {
            void this.attempt("Assigned to", () => this.plugin.readyProvider(true));
            return;
          }
          const chosen = selected => { this.selectedAssignees = selected; renderPeople(); this.updateDestination(); this.touch("assignee"); };
          if (record && !record.source) pick.call(current, login => chosen(login ? [login] : []), true);
          else pick.call(current, this.selectedAssignees, chosen);
        };
        for (const id of this.selectedAssignees.length ? this.selectedAssignees : [""]) personChip(this.plugin, avatars, id, editable ? choose : null);
      };
      renderPeople();
      this.renderAssignees = renderPeople;
    }, { field: "assignee" });
    this.field("assignee", () => this.selectedAssignees[0] || "", value => { this.selectedAssignees = value ? [value] : []; this.renderAssignees?.(); this.updateDestination(); });
    if (this.supports("priority")) {
      const priority = kitField(grid, "Priority", wrap => select(wrap, PRIORITY_ORDER.map(id => [id, titleCase(id)]), initial.priority || "none"), { field: "priority" });
      priority.classList.add("dropdown");
      priority.addEventListener("change", () => this.touch("priority"));
      this.field("priority", () => priority.value, value => options(priority, PRIORITY_ORDER.map(id => [id, titleCase(id)]), value || "none"), priority);
    } else this.field("priority", () => initial.priority || "none", () => {});
    if (this.supports("due")) {
      kitBlock(grid, "Due date", wrap => {
        // Commits only on an explicit choice in the picker; its `value` reads like the other controls.
        this.dueField = dateField(wrap, { value: initial.due, label: t("Due date"), placeholder: t("Set due date"), onChange: () => { this.confirmDue(); this.touch("due"); },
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
    // Related documents: chips that open the note (in a new tab, so this dialog stays) and × to remove; "Link document"
    // adds several at once. A journal task holds one document.
    this.singleDoc = Boolean(record && !record.source?.personal);
    if (this.supports("links")) {
      this.wraps.links = kitBlock(grid, "Related documents", wrap => { this.docsBox = element(wrap, "div", "orbit-board-editor-docs"); }, { wide: true, field: "links" });
      this.renderDocs();
    }
    this.field("note", () => this.singleDoc && this.supports("links") ? this.links[0] || "" : initial.note || "", value => { if (this.singleDoc) { this.links = value ? [value] : []; this.renderDocs(); } });
    this.destination = element(form, "p", "orbit-board-destination");
    // Relations: parent, subtasks, related tasks and prerequisites, in their own section (关系).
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
    // Rarely used fields stay behind one disclosure; its summary names the ones already filled and builds controls lazily.
    const more = element(form, "details", "orbit-ui-section orbit-board-more");
    more.dataset.field = "more";
    const moreSummary = element(more, "summary", "orbit-ui-section-header");
    element(moreSummary, "span", "orbit-ui-section-title", "More fields");
    const moreHint = element(moreSummary, "span", "orbit-board-more-hint");
    grid = element(more, "div", "orbit-ui-form-grid orbit-board-editor-more");
    const admin = adminState(this.app || this.plugin.app), owner = !record || record.values.owner === snapshot.actor;
    const showPermission = this.supports("permission") && (owner || admin.admin);
    const hasMore = ["labels", "project", "cycle", "decisionId"].some(field => this.supports(field)) || showPermission;
    more.hidden = !hasMore;
    const moreValues = {
      labels: [...(initial.labels || [])],
      project: initial.project || "",
      cycle: initial.cycle || "",
    };
    this.decisionValue = initial.decisionId || "";
    this.field("labels", () => moreValues.labels, value => { moreValues.labels = [...(value || [])]; });
    this.field("project", () => moreValues.project, value => { moreValues.project = value ?? ""; });
    this.field("cycle", () => moreValues.cycle, value => { moreValues.cycle = value ?? ""; });
    this.field("decisionId", () => this.supports("decisionId") ? this.decisionValue : initial.decisionId || "", value => { this.decisionValue = value || ""; this.renderDecision(); });
    let permWrap = null;
    if (showPermission) {
      const permission = kitField(grid, "Permissions", wrap => {
        permWrap = wrap;
        return select(wrap, PERMISSIONS.map(id => [id, PERMISSION_LABELS[id]]), initial.permission || "team");
      }, { field: "permission" });
      permission.classList.add("dropdown");
      permission.title = t("Local collaboration rules, not a repository access control.");
      permission.addEventListener("change", () => this.touch("permission"));
      this.field("permission", () => permission.value, value => options(permission, PERMISSIONS.map(id => [id, PERMISSION_LABELS[id]]), value || "team"), permission);
    } else this.field("permission", () => initial.permission || "team");
    this.field("rank", () => this.rankValue, value => { this.rankValue = value; });
    let moreBuilt = false;
    const buildMore = () => {
      if (moreBuilt || !hasMore) return;
      moreBuilt = true;
      if (this.supports("labels")) {
        kitBlock(grid, "Labels", wrap => {
          const labels = tokenField(wrap, { value: moreValues.labels, suggestions: () => usedLabels(this.plugin.snapshot()), placeholder: t("Add a label…"), label: t("Labels"),
            onChange: () => this.touch("labels") });
          if (this.locked && "disabled" in labels) labels.disabled = true;
          this.field("labels", () => labels.value, value => { moreValues.labels = [...(value || [])]; labels.value = value || []; }, labels);
        }, { wide: true, field: "labels" });
      }
      if (this.supports("project")) {
        kitBlock(grid, "Project", wrap => {
          const project = comboField(wrap, { value: moreValues.project, options: () => usedProjects(this.plugin, this.plugin.snapshot()), placeholder: t("Choose a project"), label: t("Project"),
            createLabel: "New project “{name}”", onChange: () => this.touch("project") });
          if (this.locked && "disabled" in project) project.disabled = true;
          this.field("project", () => project.value, value => { moreValues.project = value ?? ""; project.value = value ?? ""; }, project);
        }, { field: "project" });
      }
      if (this.supports("cycle")) {
        kitBlock(grid, "Cycle", wrap => {
          const cycle = frequencyField(wrap, { value: moreValues.cycle, label: t("Cycle"), onChange: () => this.touch("cycle") });
          if (this.locked && "disabled" in cycle) cycle.disabled = true;
          this.field("cycle", () => cycle.value, value => { moreValues.cycle = value ?? ""; cycle.value = value ?? ""; }, cycle);
        }, { field: "cycle" });
      }
      if (this.supports("decisionId")) {
        this.wraps.decisionId = kitBlock(grid, "Linked decision", wrap => { this.decisionBox = wrap; }, { field: "decisionId" });
        this.renderDecision();
      }
      if (permWrap) grid.appendChild(permWrap);
    };
    more.addEventListener("toggle", () => { if (more.open) buildMore(); });
    const filled = ["labels", "project", "cycle", "decisionId"].filter(field => this.supports(field) && [].concat(initial[field] || []).length);
    moreHint.textContent = filled.map(fieldLabel).join(t(", "));
    if (record?.source?.documentTask) element(form, "p", "orbit-ui-field-help orbit-board-editor-note", "Document tasks edit frontmatter only. Review status and original prose are preserved.");
    else if (this.inline) element(form, "p", "orbit-ui-field-help orbit-board-editor-note", "Inline tasks keep their original Markdown: title, completion and people change here; open the source for the rest.");
    if (!editable) this.lock();
    this.initialControls = Object.fromEntries(TASK_FIELDS.map(field => [field, copy(this.rawField(field) ?? null)]));
    const conflictKeys = Object.keys(this.conflictBase);
    this.unsupported = conflictKeys.filter(key => !TASK_FIELDS.includes(key));
    more.open = conflictKeys.some(key => !["title", "description", "status", "assignee", "priority", "due", "archived", "note"].includes(key));
    if (more.open) buildMore();
    if (conflictKeys.length) {
      const region = element(form, "section", "orbit-ui-modal-section orbit-board-resolution");
      element(region, "h3", "orbit-ui-modal-section-title", "Choose every conflicting field explicitly");
      element(region, "p", "orbit-ui-field-help", "Pick a recorded version or confirm your edited value. All versions remain in history.");
      renderConflicts(region, record, snapshot);
      const choices = element(region, "div", "orbit-ui-form-grid");
      for (const field of conflictKeys.filter(key => TASK_FIELDS.includes(key))) {
        const candidates = this.conflictBase[field];
        const pick = kitField(choices, fieldLabel(field), wrap => select(wrap, [
          ["", "Choose a resolution…"],
          ...candidates.map((candidate, index) => [String(index), `@${candidate.actor} · ${short(fieldValue(field, candidate.value, snapshot), 80)}`]),
          ["edited", "Use my edited value above"],
        ], ""), { field: `resolve-${field}` });
        pick.required = true;
        pick.addEventListener("change", () => {
          if (pick.value !== "" && pick.value !== "edited") { this.resolving = true; try { this.setField(field, candidates[Number(pick.value)].value); } finally { this.resolving = false; } }
        });
        this.resolutions[field] = pick;
      }
    }
    this.updateDestination();
    const { end } = this.footer(form);
    kitButton(end, "Cancel", () => this.close(), { mods: ["quiet"] });
    this.save = this.primary = kitButton(end, conflictKeys.length ? "Resolve and save" : record ? "Save" : "Create task", null, { mods: ["primary"] });
    this.save.type = "submit";
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (!this.saving) void this.attempt(convert ? "Convert to task" : "Save task", () => convert ? this.convert() : this.submit(), this.save);
    });
    this.updateLive();
    title.focus();
  }

  // One entry per task field: read and write the control's value, so drafts, conflicts and reloads treat every
  // control alike whatever it looks like.
  field(name, get, set, el = null) { this.fields[name] = { get, set, el }; }
  rawField(field) { return this.fields[field]?.get(); }
  setField(field, value) { this.fields[field]?.set(value); }
  // An edit of a conflicting field marks its resolution as "use my edited value".
  touch(field) {
    if (this.resolving) return;
    const pick = this.resolutions?.[field];
    if (pick && pick.value !== "") pick.value = "edited";
  }
  // Read-only: every control is disabled and the pickers show plain values.
  lock() {
    for (const { el } of Object.values(this.fields)) if (el && "disabled" in el) el.disabled = true;
    this.locked = true;
    for (const render of [this.renderDocs, this.renderParent, this.renderDecision, this.renderBlocked, this.renderRelated, this.renderChildren]) render.call(this);
  }

  renderDocs() {
    const box = this.docsBox;
    if (!box) return;
    box.replaceChildren();
    const single = this.singleDoc, max = single ? 1 : MAX_LINKS;
    // The same list rows as the details, sortable by drag when the task keeps a list; the order saves with the task.
    sortableList(this.plugin, box, { rows: this.links.map(path => documentRow(path, () => openNoteTab(this.plugin, path), deletedDocument(this.app, path))), focusKey: "editor-doc", removeLabel: "Unlink document",
      run: (label, action, control) => this.attempt(label, action, control),
      onMove: this.locked || single ? null : order => { this.links = order; this.touch("note"); this.renderDocs(); },
      onRemove: this.locked ? null : path => { this.links = this.links.filter(link => link !== path); this.touch("note"); this.renderDocs(); } });
    if (this.locked || this.links.length >= max) return;
    kitButton(box, "Link document", () => {
      const source = this.record?.source?.path || this.candidate?.source?.path;
      pickNotes(this.app, { exclude: [...this.links, source].filter(Boolean), max: max - this.links.length,
        note: single ? t("This task links one document; tasks in member task notes link several.") : "",
        onApply: paths => { this.links = [...this.links, ...paths].slice(0, max); this.touch("note"); this.renderDocs(); } });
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
        onRemove: () => { this.parentValue = ""; this.touch("parentId"); this.renderParent(); this.updateDestination(); } });
    }
    if (this.locked) { if (!value) element(box, "span", "orbit-board-prop-empty", "None"); return; }
    kitButton(box, value ? "Change" : "Choose parent task", () => {
      pickTasks(this.app, { tasks: realTasks(this.plugin.snapshot()), exclude: [this.id], selected: value ? [value] : [], title: t("Choose parent task"),
        describe: this.reasons("parent", task => [task.id, this.id]),
        onApply: id => { this.parentValue = id; this.touch("parentId"); this.renderParent(); this.updateDestination(); } });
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
    // Add sits in the title field's row; every relation control is the same quiet small button with its icon, starting
    // at the field's left edge (40-dialogs.css).
    kitButton(line, "Add", add, { icon: "plus", mods: ["quiet", "small"] });
    kitButton(box, "Choose subtasks", () => {
      const chosen = this.children.filter(child => child.id).map(child => child.id);
      pickTasks(this.app, { tasks: realTasks(this.plugin.snapshot()), exclude: [this.id], multiple: true, selected: chosen, title: t("Choose subtasks"), applyLabel: t("Apply"),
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
    const api = this.plugin.provider?.() || null, current = this.id ? find(this.id) : null;
    const draftRecord = { ...(current || { id: this.id }), values: { ...(current?.values || {}), related: this.related } };
    const quarantined = Boolean(current && isQuarantinedTask(snapshot, current));
    const accessRefusal = current?.source?.path ? noteAccessRefusal(this.app, api, current.source.path, { action: "edit", actor: snapshot.actor, doc: docPolicyOf(current) }) : null;
    const locked = this.locked || quarantined || Boolean(accessRefusal) || Boolean(current && !canWriteTask(current, snapshot.actor, true, api, this.app));
    const ownRows = this.related.map(id => {
      const row = taskListRow(find(id), id, null);
      if (!locked) return row;
      const reason = accessRefusal?.text || (quarantined ? t("Stored in a quarantined note: {title}", { title: plainTitleOf(current) }) : "");
      return { ...row, removeDisabled: true, ...(reason ? { removeHint: reason, hint: row.hint || reason } : {}) };
    });
    const incomingRows = this.incoming.filter(id => !this.related.includes(id)).map(id => {
      const link = relatedLinkState(snapshot, this.plugin, draftRecord, id);
      const row = taskListRow(find(id), id, null);
      if (!link.canRemove) return { ...row, removable: true, removeDisabled: true, removeHint: link.reason, hint: link.reason };
      return { ...row, removable: false, hint: t("Stored on the other task: remove it there.") };
    });
    const rows = [...ownRows, ...incomingRows];
    sortableList(this.plugin, box, { rows, focusKey: "editor-related", removeLabel: "Remove related task", empty: locked ? t("None") : "", run: (label, action, control) => this.attempt(label, action, control),
      onRemove: locked ? null : id => { this.related = this.related.filter(item => item !== id); this.touch("related"); this.renderRelated(); } });
    if (this.locked) return;
    kitButton(box, "Add related tasks", () => {
      pickTasks(this.app, { tasks: realTasks(this.plugin.snapshot()), exclude: [this.id, ...this.incoming], multiple: true, selected: this.related, title: t("Related tasks"), applyLabel: t("Apply"),
        describe: this.reasons("related", task => [this.id, task.id]),
        onApply: ids => { this.related = [...this.related.filter(id => ids.includes(id)), ...ids.filter(id => !this.related.includes(id))].slice(0, 100); this.touch("related"); this.renderRelated(); } });
    }, { icon: "plus", mods: ["quiet", "small"] }).dataset.focusKey = "editor-related-add";
  }

  renderDecision() {
    const box = this.decisionBox;
    if (!box) return;
    for (const child of [...box.children]) if (!child.classList.contains("orbit-ui-field-label")) child.remove();
    const snapshot = this.plugin.snapshot(), value = this.decisionValue;
    if (value) {
      const decision = snapshot.decisions.find(item => item.id === value), cold = decision ? null : coldRecord(this.plugin, "decision", value);
      const label = decision ? plainTitle(decision) : t(cold?.loading ? "Loading decision" : "Unavailable decision");
      chipList(box, { items: [{ id: value, label, icon: "vote" }], disabled: this.locked, onRemove: () => { this.decisionValue = ""; this.touch("decisionId"); this.renderDecision(); } });
    }
    if (this.locked) { if (!value) element(box, "span", "orbit-board-prop-empty", "None"); return; }
    kitButton(box, value ? "Change" : "Link decision", () => pickDecision(this.app, { decisions: this.plugin.snapshot().decisions, selected: value,
      onApply: id => { this.decisionValue = id; this.touch("decisionId"); this.renderDecision(); } }), { icon: value ? "" : "vote", mods: ["quiet", "small"] });
  }

  // Prerequisites work like subtasks: one row each (status, title, ×) and one button that adds several at once.
  renderBlocked() {
    const box = this.blockedBox;
    if (!box) return;
    for (const child of [...box.children]) if (!child.classList.contains("orbit-ui-field-label")) child.remove();
    const snapshot = this.plugin.snapshot(), find = id => snapshot.tasks.find(task => task.id === id);
    sortableList(this.plugin, box, { rows: this.blockedBy.map(id => taskListRow(find(id), id, null)), empty: this.locked ? t("None") : "", focusKey: "editor-blocked",
      removeLabel: "Remove prerequisite", run: (label, action, control) => this.attempt(label, action, control),
      onMove: this.locked ? null : order => { this.blockedBy = order; this.touch("blockedBy"); this.renderBlocked(); },
      onRemove: this.locked ? null : id => { this.blockedBy = this.blockedBy.filter(item => item !== id); this.touch("blockedBy"); this.renderBlocked(); } });
    if (!this.locked) kitButton(box, "Add prerequisites", () => this.addPrerequisites(), { icon: "plus", mods: ["quiet", "small"] }).dataset.focusKey = "editor-blocked-add";
  }

  addPrerequisites() {
    pickTasks(this.app, { tasks: realTasks(this.plugin.snapshot()), exclude: [this.id], multiple: true, selected: this.blockedBy, title: t("Blocked by"), applyLabel: t("Apply"),
      describe: this.reasons("blocks", task => [task.id, this.id]),
      onApply: ids => { this.blockedBy = [...this.blockedBy.filter(id => ids.includes(id)), ...ids.filter(id => !this.blockedBy.includes(id))]; this.touch("blockedBy"); this.renderBlocked(); } });
  }

  // The default due date counts as confirmed once the person opens the picker or picks a date.
  confirmDue() {
    if (!this.dueSuggested) return;
    this.dueSuggested = false;
    this.dueHint?.remove(); this.dueHint = null;
    if (this.dueField) delete this.dueField.dataset.suggested;
  }

  // Convert mode: the source link (file › heading) opens the mention in its note and leaves this dialog.
  renderSourceLink() {
    const record = this.candidate, path = record.source?.path || record.values.note || "";
    const from = element(this.hero, "p", "orbit-ui-meta orbit-board-convert-from");
    element(from, "span", "", "Source:");
    const link = kit.button(from, { label: [friendly(fileName(path)), ...breadcrumb(record)].filter(Boolean).join(" › "), variant: "link", onClick: () => { void this.attempt("Open source", async () => {
      const api = this.plugin.provider();
      if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
      await api.workspace.openSource(record.id);
      this.close();
    }); } });
    link.classList.add("orbit-ui-meta-plain");
  }

  // The source block, read-only and rendered, as a quote above the form; long blocks clamp. It follows source edits.
  renderQuote() {
    if (!this.quote) return;
    if (this.quoteOwner) this.renderOwner.removeChild(this.quoteOwner);
    this.quoteOwner = new Component(); this.renderOwner.addChild(this.quoteOwner);
    this.quoteState ||= { expanded: false };
    this.quote.replaceChildren();
    this.quote.setAttribute("aria-label", t("Source text"));
    clampMarkdown(this.app, this.quote, sourceMarkdown(this.candidate), this.candidate.source?.path, this.quoteOwner, this.quoteState, "orbit-board-convert-quote-body");
  }

  // The values a conversion may set; the workspace validates them again.
  conversion() {
    const values = { title: String(this.rawField("title")).trim(), description: this.rawField("description"), status: this.statusValue, assignees: [...this.selectedAssignees],
      priority: this.rawField("priority"), due: this.rawField("due"), project: String(this.rawField("project")).trim(), cycle: String(this.rawField("cycle")).trim(),
      labels: [...new Set(this.rawField("labels"))] };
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
      const targetPath = taskCreateTargetPath(this.app, api, this.plugin.snapshot(), values, { candidate: live });
      if (targetPath) await assertNoteAccess(this.app, api, targetPath, { action: "edit" });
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

  // Where a member's task list is: the member document Board already lists for them, wherever their folder was moved,
  // else the place Identity creates it (its setting memberRoot, 团队/成员与分工 by default).
  memberTaskPath(snapshot, login, label) {
    const suffix = ` (@${login})/任务与待办.md`.toLowerCase();
    const known = snapshot.tasks.find(task => task.source?.personal && String(task.source.path || "").toLowerCase().endsWith(suffix));
    if (known) return friendly(known.source.path);
    const root = this.plugin.app?.plugins?.plugins?.["orbit-identity"]?.settings?.memberRoot;
    return `${typeof root === "string" && root ? root : MEMBER_ROOT}/${label} (@${login})/任务与待办.md`;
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
      const label = snapshot.members.find(member => member.id === login)?.values.label || login, status = t(titleCase(this.statusValue || "todo"));
      // Identity keeps an unassigned subtask in its parent's member document.
      const parentId = this.parentValue, parent = !this.selectedAssignees.length && parentId ? snapshot.tasks.find(task => task.id === parentId) : null;
      if (parent?.source?.personal && parent.source.path) text = t("Saved to {path} under “{status}”.", { path: friendly(parent.source.path), status });
      else if (login) text = t("Saved to {path} under “{status}”.", { path: this.memberTaskPath(snapshot, login, label), status });
    }
    this.destination.textContent = text;
    this.destination.hidden = !text;
  }

  draft() {
    const values = {};
    for (const field of TASK_FIELDS) {
      const resolution = this.resolutions[field]?.value;
      if (resolution && resolution !== "edited") {
        values[field] = copy(this.conflictBase[field][Number(resolution)].value);
        continue;
      }
      const raw = this.rawField(field);
      // Do not normalize or reorder stored fields that the user did not edit.
      if (this.record && Object.prototype.hasOwnProperty.call(this.base, field) && same(raw, this.initialControls[field])) {
        values[field] = copy(this.base[field]);
        continue;
      }
      if (field === "archived") values[field] = Boolean(raw);
      else if (field === "rank") values[field] = Number(raw);
      else if (field === "labels" || field === "blockedBy") values[field] = [...new Set(raw || [])];
      else values[field] = field === "description" ? String(raw ?? "") : String(raw ?? "").trim();
    }
    if ((!this.record || this.record.source) && !same(this.selectedAssignees, this.record?.assignees || [])) values.assignees = [...this.selectedAssignees];
    // Member task notes and new tasks keep their related documents as a list.
    if (this.supports("links") && (!this.record || this.record.source?.personal) && !same(this.links, this.initialLinks)) values.links = [...this.links];
    // Relations that exist only from 0.1.0-dev.5 are sent only when set, so a new task saves on an older Identity too.
    if (this.supports("related") && !same(this.related, this.initialRelated)) values.related = [...this.related];
    if (this.supports("children") && this.children.length) values.children = this.children.map(child => child.id ? { id: child.id } : { title: child.title });
    if (!values.title) throw new Error("Enter a title.");
    if (!Number.isFinite(values.rank)) values.rank = this.record ? this.base.rank : firstRank(this.plugin.snapshot().tasks);
    if (values.note && !safeNotePath(values.note)) throw new Error("Use a safe vault-relative Markdown path.");
    return values;
  }

  updateLive() {
    const snapshot = this.plugin.snapshot();
    const api = this.plugin.provider?.() || null;
    const current = snapshot.tasks.find(task => task.id === this.id);
    const changed = this.record && (!current || !same(this.record.heads, current.heads) || !same(this.base, current.values) || !same(this.conflictBase, current.conflicts || {}));
    // A conversion follows its source: an edited mention re-renders the quote (inputs stay); a vanished one blocks saving.
    const live = this.candidate && snapshot.tasks.find(task => task.id === this.candidate.id);
    if (live && !same(live.heads, this.candidate.heads)) { this.candidate = copy(live); this.renderQuote(); }
    const missing = Boolean(this.candidate) && snapshot.available && !live;
    let draftValues = {};
    if (!current && api) {
      try { draftValues = this.candidate ? this.conversion() : this.draft(); } catch { draftValues = {}; }
    }
    const targetPath = current?.source?.path || (!this.record && api ? taskCreateTargetPath(this.app, api, snapshot, draftValues, { candidate: this.candidate }) : "");
    const accessRefusal = targetPath && api
      ? noteAccessRefusal(this.app, api, targetPath, { action: "edit", actor: snapshot.actor, ...(current ? { doc: docPolicyOf(current) } : {}) })
      : null;
    const quarantined = Boolean(current && isQuarantinedTask(snapshot, current));
    // The status line appears only when it has something to say.
    const message = this.error || (this.unsupported.length ? t("Cannot resolve these fields in this version: {fields}. Update the plugin; no write is allowed.", { fields: this.unsupported.map(fieldLabel).join(", ") })
      : !snapshot.canWrite ? snapshot.reason : missing ? "Source is unavailable."
        : quarantined ? t("Stored in a quarantined note: {title}", { title: plainTitleOf(current) })
          : accessRefusal ? accessRefusal.text
            : changed ? "This task changed elsewhere. Your inputs are kept. Review the latest values before saving."
              : conflicted(this.record) ? "Normal edits are blocked until all conflicts are explicitly resolved." : "");
    this.setStatus(this.live, message, this.error ? "error" : "warning");
    // A packed linked decision gets its title once loaded.
    const missingDecision = Boolean(this.decisionValue) && !snapshot.decisions.some(item => item.id === this.decisionValue);
    if (missingDecision !== Boolean(this.decisionMissing)) { this.decisionMissing = missingDecision; this.renderDecision(); }
    this.latest.hidden = !changed;
    // The latest saved values are listed only while they differ from the inputs' base, and rebuilt only when they change.
    const latestKey = changed ? JSON.stringify([current?.heads, current?.values]) : "";
    if (latestKey !== this.latestKey) {
      this.latestKey = latestKey;
      this.latestBody.replaceChildren();
      if (changed && current) for (const field of TASK_FIELDS) {
        element(this.latestBody, "dt", "", fieldLabel(field));
        element(this.latestBody, "dd", "").textContent = fieldValue(field, current.values[field], snapshot);
      }
      else if (changed) element(this.latestBody, "dd", "", "Task unavailable");
    }
    this.reload.hidden = !changed;
    this.reload.disabled = !snapshot.available || this.saving;
    this.save.disabled = !snapshot.canWrite || (current && !canWriteTask(current, snapshot.actor, true, api, this.app)) || quarantined || Boolean(accessRefusal) || this.unsupported.length > 0 || this.saving || missing;
  }

  async submit() {
    this.saving = true;
    try {
      const draft = this.draft();
      const api = await this.plugin.readyProvider(true);
      let patch = draft;
      let resolve = false;
      if (this.record) {
        const current = followTasks(api, [api.get("task", this.id)].filter(Boolean))[0]; // As the dialog showed it.
        if (!current) throw new Error("Task unavailable. Your inputs are kept.");
        if (isQuarantinedTask(this.plugin.snapshot(), current)) throw new Error(t("Stored in a quarantined note: {title}", { title: plainTitleOf(current) }));
        if (!canWriteTask(current, api.getActor(), true)) throw new Error("You do not have permission to edit this item.");
        if (current.source?.path) await assertNoteAccess(this.app, api, current.source.path, { action: "edit", doc: docPolicyOf(current) });
        if (!same(this.conflictBase, current.conflicts || {})) throw new Error("The conflict state changed. Review and explicitly reload the latest task; your inputs are kept.");
        const conflictKeys = Object.keys(this.conflictBase);
        if (this.unsupported.length) throw new Error("This version cannot resolve all conflicting fields.");
        for (const key of conflictKeys) if (!this.resolutions[key]?.value) throw new Error(t("Choose a resolution for {field}.", { field: fieldLabel(key) }));
        patch = changedFields(this.base, draft);
        for (const key of conflictKeys) patch[key] = draft[key];
        assertUnchanged(this.base, current.values, Object.keys(patch).filter(key => !conflictKeys.includes(key) && key !== "links" && key !== "assignees"));
        resolve = conflictKeys.length > 0;
        // Only the fields this task's storage holds are written; an inline todo line takes title, status and people.
        if (this.inline) for (const key of Object.keys(patch)) if (!INLINE_FIELDS.has(key) && key !== "assignees") delete patch[key];
      }
      // Optional fields must not be added by simply opening an older record.
      if (this.record) for (const field of ["parentId", "permission", "archived"]) {
        if (!Object.hasOwn(this.base, field) && same(this.rawField(field), this.initialControls[field])) delete patch[field];
      }
      let result = null;
      const targetPath = !this.record ? taskCreateTargetPath(this.app, api, this.plugin.snapshot(), patch) : "";
      if (targetPath) await assertNoteAccess(this.app, api, targetPath, { action: "edit" });
      try { if (Object.keys(patch).length) result = await api.mutate("task", this.id, patch, { resolve, ...(this.record ? { expectedHeads: this.record.heads } : {}) }); }
      catch (error) {
        // An Identity build before 0.1.0-dev.5 knows neither field.
        if ((patch.related || patch.children) && /Unsupported native task field/.test(String(error?.message || ""))) throw new Error(t("Update Orbit Identity to save related tasks and subtasks."));
        throw error;
      }
      this.plugin.notify();
      // The task exists; subtasks that could not be attached are reported where the reader looks next.
      const failed = Array.isArray(result?.children) ? result.children.filter(item => item && (item.error || item.ok === false)) : [];
      if (failed.length) announce(this.plugin, t("Created the task. These subtasks could not be attached: {items}", {
        items: failed.map(item => `${item.title || plainTitleOf(this.plugin.snapshot().tasks.find(task => task.id === item.id) || { values: {} })}${item.error ? ` (${errorText(new Error(item.error))})` : ""}`).join(t(", ")) }), "error");
      this.close();
    } finally {
      this.saving = false;
      if (!this.disposed) this.updateLive();
    }
  }
}
// Details: the hero (title, chips, document and people), a main column (description, subtasks, discussion, history)
// and a properties panel with inline pickers. One column on narrow dialogs.
// options.commentId: the discussion opens on that comment, scrolled into view and flashed (navigation from Notify).
class TaskDetailModal extends BoardModal {
  constructor(plugin, id, options = {}) {
    super(plugin);
    this.id = id;
    this.error = "";
    this.expanded = false;
    this.focusCommentId = typeof options.commentId === "string" ? options.commentId : "";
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
    this.mentions = element(this.main, "section", "orbit-ui-modal-section orbit-board-detail-mentions");
    // The discussion stays inline in this dialog, open by default, never routed to another panel.
    const discussion = this.discussionSection = element(this.main, "section", "orbit-ui-modal-section orbit-board-detail-thread");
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
    // Results of explicit actions (this.error) show at once; the dialog does not wait for a refresh.
    this.showError = () => this.update();
    this.watch(() => this.update());
    this.update();
    if (this.focusCommentId) this.focusComment(this.focusCommentId);
  }

  onClose() {
    clearTimeout(this.copyLinkTimer);
    clearTimeout(this.focusCommentTimer);
    this.copyLinkTimer = null;
    this.focusCommentTimer = null;
    this.discussion?.();
    this.discussion = null;
    super.onClose();
  }

  // Scrolls the discussion to one comment and flashes it. Discussion modules before 2026-10-22 have no comment focus
  // (their focus() takes no ID); the whole section flashes instead.
  focusComment(commentId) {
    const handle = this.discussion;
    if (typeof handle?.focus === "function" && handle.focus.length >= 1) { handle.focus(commentId); return; }
    handle?.open?.({ focus: false, scroll: true });
    clearTimeout(this.focusCommentTimer);
    this.focusCommentTimer = setTimeout(() => { if (!this.disposed) flashElement(this.discussionSection, { block: "start" }); }, 60);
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

  enqueueSave(action) {
    const run = (this.saveQueue || Promise.resolve()).then(action);
    this.saveQueue = run.catch(() => {});
    return run;
  }

  update() {
    const snapshot = this.plugin.snapshot();
    const api = this.plugin.provider?.() || null;
    const record = snapshot.tasks.find((task) => task.id === this.id);
    this.mountDiscussion(); this.discussion?.refresh?.();
    const quarantined = Boolean(record && isQuarantinedTask(snapshot, record));
    const accessRefusal = record?.source?.path ? noteAccessRefusal(this.app, api, record.source.path, { action: "edit", actor: snapshot.actor, doc: docPolicyOf(record) }) : null;
    const message = this.error || (!snapshot.available ? snapshot.reason : !record ? "Task unavailable. Your unsent comment is kept."
      : conflicted(record) ? "This task has concurrent conflicting fields. It is outside board counts and cannot be moved or edited normally."
        : !snapshot.canWrite ? snapshot.reason
          : quarantined ? t("Stored in a quarantined note: {title}", { title: plainTitleOf(record) })
            : accessRefusal ? accessRefusal.text : "");
    this.setStatus(this.banner, message, this.error ? "error" : "warning");
    // The linked decision, or the state of loading it when it is packed (settled): loading, failed, or here.
    const decisionId = record?.values.decisionId, linked = decisionId ? snapshot.decisions.find(item => item.id === decisionId) : null;
    const cold = decisionId && !linked ? coldRecord(this.plugin, "decision", decisionId) : null;
    // Rebuild only when the task changed, so a refresh never closes an open select or replaces focus.
    const relatedMeta = record ? relatedTasks(snapshot, record).map(id => {
      const other = snapshot.tasks.find(item => item.id === id);
      const refusal = other?.source?.path && api ? noteAccessRefusal(this.app, api, other.source.path, { action: "edit", actor: snapshot.actor, doc: docPolicyOf(other) })?.text || "" : "";
      return [id, other?.heads, other?.values?.related, other?.source?.path, isQuarantinedTask(snapshot, other), refusal];
    }) : null;
    const subtaskMeta = record ? snapshot.tasks.filter(item => item.values.parentId === record.id).map(item => {
      const refusal = item.source?.path && api ? noteAccessRefusal(this.app, api, item.source.path, { action: "edit", actor: snapshot.actor, doc: docPolicyOf(item) })?.text || "" : "";
      return [item.id, item.heads, item.source?.path, isQuarantinedTask(snapshot, item), refusal];
    }) : null;
    const signature = JSON.stringify([record?.heads, record?.values, record?.assignees, record?.conflicts, record?.progress, record?.source?.path, snapshot.canWrite, snapshot.actor,
      quarantined, accessRefusal?.text || "", relatedMeta, subtaskMeta,
      snapshot.tasks.filter(task => task.values.parentId === this.id || task.id === record?.values.parentId || (task.values.blockedBy || []).includes(this.id) || (record?.values.blockedBy || []).includes(task.id)
        || (record && relatedTasks(snapshot, record).includes(task.id)))
        .map(task => [task.id, task.heads, task.values.status, task.values.archived]), snapshot.decisions.length, this.error,
      snapshot.tasks.find(task => task.values?.sourceId === this.id)?.id, linked?.heads, cold && [cold.loading, cold.error],
      // Linked mentions (this task's list) and, for a mention, the task that links it.
      (record?.values.mentions || []).map(id => snapshot.tasks.find(task => task.id === id)?.heads || null),
      snapshot.tasks.find(task => (task.values?.mentions || []).includes(this.id))?.id,
      // Decisions that link this task themselves (decision format 2) appear and leave without a change of the task.
      record ? linkedDecisions(snapshot, record).map(entry => [entry.id, entry.record?.heads, entry.record?.values.status]) : null]);
    if (signature === this.signature) return;
    this.signature = signature;
    // A saving control is disabled and loses focus; pendingFocus brings focus back to its replacement.
    const active = this.contentEl.ownerDocument?.activeElement, focusKey = this.contentEl.contains(active) ? active?.dataset?.focusKey : this.pendingFocus || null;
    this.pendingFocus = null;
    for (const part of [this.chips, this.meta, this.summary, this.documents, this.subtasks, this.prerequisites, this.relatedSection, this.mentions, this.side, this.conflictsEl, this.footerStart, this.footerEnd]) part.replaceChildren();
    if (this.summaryOwner) this.renderOwner.removeChild(this.summaryOwner);
    this.summaryOwner = new Component(); this.renderOwner.addChild(this.summaryOwner);
    this.activityLoaded = false;
    if (this.history.open) void this.loadActivity();
    if (!record) { this.documents.hidden = this.subtasks.hidden = this.prerequisites.hidden = this.relatedSection.hidden = this.mentions.hidden = this.history.hidden = true; return; }
    const value = record.values, native = MENTION_KINDS.includes(record.nativeKind);
    const writable = snapshot.canWrite && !conflicted(record) && !quarantined && canWriteTask(record, snapshot.actor, false, api, this.app);
    this.heading.replaceChildren();
    renderMarkdown(this.app, this.heading, richText(record), record.source?.path || value.note, this.summaryOwner);
    this.renderHero(record, snapshot);
    this.renderBody(record, snapshot, writable, native);
    this.renderDocuments(record, snapshot, writable, native);
    this.renderSubtasks(record, snapshot, writable, native);
    this.renderPrerequisites(record, snapshot, writable, native);
    this.renderRelated(record, snapshot, writable, native);
    this.renderLinkedMentions(record, snapshot, writable, native);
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
    const status = statusChip(record);
    chip(this.chips, status.text, status.tone, true);
    if (PRIORITY_TONES[value.priority]) chip(this.chips, titleCase(value.priority), PRIORITY_TONES[value.priority]);
    if (value.due) chip(this.chips, t("Due {date}", { date: dueLabel(value.due) }), isOverdue(value) ? "red" : "gray", true);
    const progress = subtaskProgress(record, snapshot.tasks);
    if (progress.total) chip(this.chips, t("{done} of {total} subtasks done", progress), "gray", true);
    const path = record.source?.path || value.note;
    // A journal task's linked note, or the mention a member task was converted from, on a page that was deleted: the
    // path stays readable, struck through, with a chip instead of a broken link.
    const sourceGone = value.note && value.note !== record.source?.path ? deletedDocument(this.app, value.note) : null;
    if (sourceGone) chip(this.chips, value.sourceId ? "Source deleted" : "Document deleted", "gray");
    if (path && !(sourceGone && path === value.note)) {
      kit.button(this.meta, { label: friendly(path.replace(/\.md$/i, "")), variant: "link", onClick: () => { void this.attempt("Open source", async () => { await openTaskLocation(this.plugin, record); this.close(); }); } });
    } else if (path) {
      const gone = element(this.meta, "del", "orbit-board-deleted-path");
      gone.textContent = friendly(path.replace(/\.md$/i, ""));
      gone.title = t("{path} was deleted", { path: friendly(path.replace(/\.md$/i, "")) });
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
    const body = record.conflicts?.description ? t("Description has conflicting versions.") : record.source && !record.source.managed ? sourceMarkdown(record) : value.description;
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

  // Related documents as list rows in their stored order (`links`, sortable by drag): the name opens the note, × unlinks
  // it, "Link document" picks several notes at once. Member task notes keep a list; journal tasks and older task notes
  // link one document; document tasks and inline todo lines link none (their document is the source).
  renderDocuments(record, snapshot, writable, native) {
    const section = this.documents, links = documentLinks(record), personal = Boolean(record.source?.personal);
    const linkable = !native && (!record.source || (record.source.managed && !record.source.documentTask)), max = personal ? MAX_LINKS : 1;
    section.hidden = native || (!links.length && !(writable && linkable));
    if (section.hidden) return;
    const header = element(section, "div", "orbit-board-section-header");
    element(header, "h3", "orbit-ui-modal-section-title", "Related documents");
    if (links.length) element(header, "span", "orbit-ui-count", links.length);
    element(header, "span", "orbit-ui-spacer");
    const editable = writable && linkable;
    if (editable && links.length < max) {
      const add = kitButton(header, "Link document", () => this.linkDocument(record, add), { icon: "plus", mods: ["quiet", "small"] });
      add.dataset.focusKey = "documents-add";
    }
    sortableList(this.plugin, section, { focusKey: "doc", empty: t("No related documents yet."), removeLabel: "Unlink document",
      run: (label, action, control) => this.attempt(label, action, control),
      rows: links.map(path => documentRow(path, async () => { await this.plugin.openNote(path); this.close(); }, deletedDocument(this.app, path))),
      onMove: editable && personal ? order => this.saveField("links", order, null, record, "Change order") : null,
      onRemove: editable ? path => { this.pendingFocus = "documents-add"; this.saveField(personal ? "links" : "note", personal ? links.filter(link => link !== path) : "", null, record); } : null });
  }

  linkDocument(record, control) {
    const links = documentLinks(record), personal = Boolean(record.source?.personal), max = personal ? MAX_LINKS : 1;
    pickNotes(this.app, { exclude: [...links, record.source?.path, record.values.note].filter(Boolean), max: max - links.length,
      note: personal ? "" : t("This task links one document; tasks in member task notes link several."),
      onApply: paths => {
        this.pendingFocus = "documents-add";
        this.saveField(personal ? "links" : "note", personal ? [...links, ...paths].slice(0, MAX_LINKS) : paths[0] || "", control, record);
      } });
  }

  // Subtasks as list rows in their order among siblings (rank; Manual order on the Board shows the same): checkbox,
  // title (opens its details), status, people, × (no longer a subtask). Dragging a row, or Move up / Move down, stores
  // its new rank between its new neighbours. Inline todo lines follow their note and do not move.
  renderSubtasks(record, snapshot, writable, native) {
    const children = snapshot.tasks.filter(task => task.id !== record.id && task.values.parentId === record.id).sort(compareTasks("rank"));
    this.subtasks.hidden = native || (!children.length && !writable);
    if (this.subtasks.hidden) return;
    const header = element(this.subtasks, "div", "orbit-board-section-header");
    element(header, "h3", "orbit-ui-modal-section-title", "Subtasks");
    const progress = subtaskProgress(record, snapshot.tasks);
    if (progress.total) element(header, "span", "orbit-ui-count", `${progress.done}/${progress.total}`);
    element(header, "span", "orbit-ui-spacer");
    if (writable) kitButton(header, "Add subtask", () => new TaskEditorModal(this.plugin, null, { parentId: record.id, assignee: assigneesOf(record)[0] || "", assignees: assigneesOf(record) }).open(), { icon: "plus", mods: ["quiet", "small"] });
    // Existing tasks become subtasks too; each is written with its own revision, and one that cannot is named.
    if (snapshot.canWrite && !native && !conflicted(record)) {
      const adopt = kitButton(header, "Add existing tasks", () => pickTasks(this.app, { tasks: realTasks(this.plugin.snapshot()), exclude: [record.id, ...children.map(task => task.id)], multiple: true,
        title: t("Choose subtasks"), applyLabel: t("Apply"), describe: this.reasons("parent", task => [record.id, task.id]),
        onApply: ids => { this.pendingFocus = "subtasks-adopt"; void this.attempt("Add existing tasks", () => this.adopt(record.id, ids), adopt); } }), { icon: "list-tree", mods: ["quiet", "small"] });
      adopt.dataset.focusKey = "subtasks-adopt";
    }
    const editable = task => snapshot.canWrite && !conflicted(task) && !isQuarantinedTask(snapshot, task) && canWriteTask(task, snapshot.actor, false, this.plugin.provider?.() || null, this.app);
    const inline = task => Boolean(task.source && !task.source.managed && !task.source.documentTask);
    const rows = children.map(task => ({
      id: task.id, title: plainTitle(task), status: task.values.status,
      render: node => renderMarkdown(this.app, node, richText(task), task.source?.path || task.values.note, this.summaryOwner),
      check: { checked: task.values.status === "done", disabled: !editable(task), label: t("Toggle {title}", { title: taskTitle(task) }), onChange: () => this.enqueueSave(async () => {
        const api = await this.plugin.readyProvider(true), current = api.get("task", task.id);
        if (!current || conflicted(current) || current.values.status !== task.values.status) throw new Error("The task changed since it was displayed. Review it and try again.");
        if (isQuarantinedTask(this.plugin.snapshot(), current)) throw new Error(t("Stored in a quarantined note: {title}", { title: plainTitleOf(current) }));
        if (!canEdit(current, api.getActor())) throw new Error("You do not have permission to edit this item.");
        if (current.source?.path) await assertNoteAccess(this.app, api, current.source.path, { action: "edit", doc: docPolicyOf(current) });
        if (current.source) await api.workspace.toggleTask(task.id, current.heads);
        else await api.mutate("task", task.id, { status: current.values.status === "done" ? "todo" : "done" }, { expectedHeads: current.heads });
      }) },
      onOpen: async () => { await this.plugin.openTask(task.id); this.close(); }, hint: t("Open details"),
      chip: conflicted(task) ? { text: t("Conflict"), tone: "red" } : statusChip(task),
      people: assigneesOf(task), sortable: editable(task) && !inline(task), removable: editable(task) && !inline(task),
    }));
    sortableList(this.plugin, this.subtasks, { rows, focusKey: "subtask", empty: t("No subtasks yet."), removeLabel: "Remove from parent",
      run: (label, action, control) => this.attempt(label, action, control),
      onMove: writable || children.some(editable) ? (order, id) => this.rankSubtask(children, order, id) : null,
      onRemove: id => this.detachSubtask(children.find(task => task.id === id)) });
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

  // Related tasks, both directions, as list rows; × removes the edge from the task that stores it (refused, with that
  // task named, when the reader may not edit it). One button adds several.
  renderRelated(record, snapshot, writable, native) {
    const section = this.relatedSection, ids = relatedTasks(snapshot, record), editable = writable && !native;
    const links = ids.map(id => [id, relatedLinkState(snapshot, this.plugin, record, id)]);
    const anyRemovable = links.some(([, link]) => link.canRemove);
    section.hidden = native || (!ids.length && !(editable && holdsRelated(record)));
    if (section.hidden) return;
    const header = element(section, "div", "orbit-board-section-header");
    element(header, "h3", "orbit-ui-modal-section-title", "Related tasks");
    if (ids.length) element(header, "span", "orbit-ui-count", ids.length);
    element(header, "span", "orbit-ui-spacer");
    if (editable) {
      const add = kitButton(header, "Add related tasks", () => pickTasks(this.app, { tasks: realTasks(this.plugin.snapshot()), exclude: [record.id, ...ids], multiple: true, title: t("Related tasks"), applyLabel: t("Apply"),
        describe: this.reasons("related", task => [record.id, task.id]),
        onApply: chosen => { this.pendingFocus = "related-add"; void this.attempt("Add related tasks", () => this.enqueueSave(async () => { for (const id of chosen) await addRelation(this.plugin, "related", record.id, id); }), add); } }), { icon: "plus", mods: ["quiet", "small"] });
      add.dataset.focusKey = "related-add";
    }
    const find = id => snapshot.tasks.find(task => task.id === id);
    const open = id => async () => { await this.plugin.openTask(id); this.close(); };
    const rows = links.map(([id, link]) => {
      const row = { ...taskListRow(find(id), id, find(id) ? open(id) : null), removable: true };
      if (link.canRemove) return row;
      return { ...row, removeDisabled: true, removeHint: link.reason, hint: row.hint ? `${row.hint} · ${link.reason}` : link.reason };
    });
    sortableList(this.plugin, section, { rows, focusKey: "related", empty: t("None"), removeLabel: "Remove related task",
      run: (label, action, control) => this.attempt(label, action, control),
      onRemove: !native && anyRemovable ? id => { this.pendingFocus = editable ? "related-add" : "related"; return this.enqueueSave(() => removeRelation(this.plugin, "related", record.id, id)); } : null });
  }

  // Stores a subtask's place among its siblings: a rank between its new neighbours. When they have no room between them
  // (equal ranks of older tasks), every sibling is renumbered in the new order, if the member may edit each of them.
  async rankSubtask(children, order, id) {
    const api = await this.plugin.readyProvider(true), byId = new Map(children.map(task => [task.id, task])), index = order.indexOf(id);
    // Tasks of one member task note share its revision, so after the first write a renumbering continues from the
    // current revision of each sibling (its rank was checked against the displayed order before).
    const write = (task, value, guarded = true) => this.enqueueSave(async () => {
      const current = api.get("task", task.id);
      if (!current || conflicted(current) || (guarded && rank(current) !== rank(task))) throw new Error("The task changed since it was displayed. Review it and try again.");
      if (isQuarantinedTask(this.plugin.snapshot(), current)) throw new Error(t("Stored in a quarantined note: {title}", { title: plainTitleOf(current) }));
      if (!canEdit(current, api.getActor())) throw new Error("You do not have permission to edit this item.");
      if (current.source?.path) await assertNoteAccess(this.app, api, current.source.path, { action: "edit", doc: docPolicyOf(current) });
      if (rank(current) !== value) await api.mutate("task", task.id, { rank: value }, { expectedHeads: current.heads });
    });
    let value = null;
    try { value = between(byId.get(order[index - 1]), byId.get(order[index + 1])); } catch { value = null; }
    if (value !== null) { await write(byId.get(id), value); return; }
    const tasks = order.map(item => byId.get(item));
    if (tasks.some(task => conflicted(task) || !canWriteTask(task, api.getActor()) || (task.source && !task.source.managed))) throw new Error("These ranks have no space between them. Edit a task's Rank to separate them, then retry.");
    for (const [position, task] of tasks.entries()) await write(task, (position + 1) * 1024, position === 0);
  }

  detachSubtask(task) {
    if (!task) return;
    return this.enqueueSave(async () => {
      const api = await this.plugin.readyProvider(true), current = api.get("task", task.id);
      if (!current || conflicted(current) || (current.values.parentId || "") !== (task.values.parentId || "")) throw new Error("The task changed since it was displayed. Review it and try again.");
      if (isQuarantinedTask(this.plugin.snapshot(), current)) throw new Error(t("Stored in a quarantined note: {title}", { title: plainTitleOf(current) }));
      if (!canEdit(current, api.getActor())) throw new Error("You do not have permission to edit this item.");
      if (current.source?.path) await assertNoteAccess(this.app, api, current.source.path, { action: "edit", doc: docPolicyOf(current) });
      await api.mutate("task", task.id, { parentId: "" }, { expectedHeads: current.heads });
    });
  }

  // Prerequisites (Blocked by) work like subtasks: one list row per task in the stored order of `blockedBy` (sortable by
  // drag) with its status, open and × remove; one add button picks several at once. A second list names the tasks that
  // wait for this one (Blocking).
  renderPrerequisites(record, snapshot, writable, native) {
    const section = this.prerequisites, inline = Boolean(record.source && !record.source.managed && !record.source.documentTask);
    const blockedBy = record.values.blockedBy || [], blocking = snapshot.tasks.filter(task => task.id !== record.id && (task.values.blockedBy || []).includes(record.id));
    const editable = writable && !native && !inline && !record.conflicts?.blockedBy;
    section.hidden = native || (!blockedBy.length && !blocking.length && !editable);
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

  // Linked mentions (Orbit Collab 0.0.6): mentions linked to this member task instead of converted, as list rows in the
  // stored order of `mentions` (sortable by drag): an @ icon, the mention's text, its note › heading, the people it
  // names; the row opens the mention in its note, × unlinks it (task.unlink).
  renderLinkedMentions(record, snapshot, writable, native) {
    const section = this.mentions, ids = Array.isArray(record.values.mentions) ? record.values.mentions : [];
    section.hidden = native || !record.source?.personal || !ids.length;
    if (section.hidden) return;
    const editable = writable && !record.conflicts?.mentions;
    const header = element(section, "div", "orbit-board-section-header");
    element(header, "h3", "orbit-ui-modal-section-title", "Linked mentions");
    element(header, "span", "orbit-ui-count", ids.length);
    const rows = ids.map(id => {
      const mention = snapshot.tasks.find(task => task.id === id);
      if (!mention) return { id, icon: "at-sign", title: t("Unavailable mention"), unavailable: true, hint: t("The mention was edited away or its note is gone.") };
      const path = mention.source?.path || mention.values.note || "", trail = [fileName(path), ...breadcrumb(mention)].filter(Boolean).map(friendly).join(" › ");
      return { id, icon: "at-sign", title: plainTitle(mention), meta: trail, people: assigneesOf(mention), hint: t("Open source"), openLabel: "Open source",
        onOpen: async () => { const api = await this.plugin.readyProvider(); await api.workspace.openSource(id); this.close(); } };
    });
    sortableList(this.plugin, section, { rows, focusKey: "mention", removeLabel: "Unlink mention", run: (label, action, control) => this.attempt(label, action, control),
      onMove: editable ? order => this.saveField("mentions", order, null, record, "Change order") : null,
      onRemove: editable ? id => this.unlinkMention(record, id) : null });
  }

  unlinkMention(record, id) {
    return this.enqueueSave(async () => {
      const api = await this.plugin.readyProvider(true), current = api.get("task", record.id);
      const shownMentions = record.values.mentions || [], liveMentions = current?.values?.mentions || [];
      if (!current || conflicted(current) || !same(liveMentions, shownMentions)) throw new Error("The task changed since it was displayed. Review it and try again.");
      if (isQuarantinedTask(this.plugin.snapshot(), current)) throw new Error(t("Stored in a quarantined note: {title}", { title: plainTitleOf(current) }));
      if (!canEdit(current, api.getActor())) throw new Error("You do not have permission to edit this item.");
      if (current.source?.path) await assertNoteAccess(this.app, api, current.source.path, { action: "edit", doc: docPolicyOf(current) });
      await api.workspace.linkMention(id, record.id, current.heads, false);
      this.plugin.notify();
    });
  }

  addPrerequisites(record, snapshot) {
    const current = record.values.blockedBy || [];
    pickTasks(this.app, { tasks: realTasks(snapshot), exclude: [record.id], multiple: true, selected: current, title: t("Blocked by"), applyLabel: t("Apply"),
      describe: this.reasons("blocks", task => [task.id, record.id]),
      onApply: ids => { this.pendingFocus = "blocked-add"; this.saveField("blockedBy", [...current.filter(id => ids.includes(id)), ...ids.filter(id => !current.includes(id))], null, record); } });
  }

  // Properties panel: every value is its own control where the task's storage and the member's permission allow a
  // change (status with Archived, people, priority, due date, label chips, project, cycle, parent, decision, permission);
  // plain values otherwise. Each change saves at once against the displayed revision.
  renderProperties(record, snapshot, writable, native) {
    const value = record.values, inline = Boolean(record.source && !record.source.managed && !record.source.documentTask);
    const editable = writable && !native && !inline;
    const list = element(this.side, "dl", "orbit-ui-props orbit-board-props");
    const row = (field, label, fill) => {
      element(list, "dt", "", label).dataset.field = field;
      const cell = element(list, "dd");
      cell.dataset.field = field;
      if (record.conflicts?.[field]) chip(cell, "Unresolved", "red"); else fill(cell);
      return cell;
    };
    const picker = (field, entries, current, disabled, patch = next => ({ [field]: next })) => cell => {
      const control = select(cell, entries, current);
      control.className = "dropdown orbit-board-prop-select";
      control.dataset.focusKey = `prop-${field}`;
      control.dataset.value = current;
      control.setAttribute("aria-label", fieldLabel(field));
      control.disabled = disabled;
      control.addEventListener("change", () => this.saveField(patch(control.value), null, control, record, { status: "Change status", priority: "Change priority", permission: "Change permissions" }[field]));
    };
    // Plain values sit in a text span sized like one control line, so labels align with their first line.
    const text = (cell, content, empty = false) => { element(cell, "span", `orbit-board-prop-text${empty ? " orbit-board-prop-empty" : ""}`).textContent = content; };
    const focusInner = (control, key) => { const target = control.querySelector?.("input, select"); if (target) target.dataset.focusKey = key; };
    const statusNow = value.archived && !inline ? "archived" : value.status;
    row("status", "Status", writable && !native && !record.conflicts?.archived
      ? picker("status", statusChoices({ inline, archivable: !inline, current: statusNow }), statusNow, false,
        next => next === "archived" ? { archived: true } : { status: next, ...(value.archived ? { archived: false } : {}) })
      : cell => { const status = statusChip(record); chip(cell, status.text, status.tone, true); });
    row("assignee", "Assigned to", cell => {
      const choose = writable && !native ? () => pickAssignees(this.plugin, record, action => this.attempt("Assign members", action)) : null;
      const people = assigneesOf(record);
      for (const id of people.length ? people : [""]) personChip(this.plugin, cell, id, choose).dataset.focusKey = `prop-assignee-${id}`;
    });
    // Inline todo lines keep their original Markdown: their priority belongs to the document and they have no due field.
    row("priority", "Priority", editable ? picker("priority", PRIORITY_ORDER.map(id => [id, titleCase(id)]), value.priority || "none", false)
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
    const links = (cell, records) => {
      for (const item of records) {
        const link = kit.button(cell, { label: item.values ? plainTitle(item) : t("Unavailable task"), variant: "quiet", disabled: !item.values,
          onClick: () => { void this.attempt("Task details", async () => { await this.plugin.openTask(item.id); this.close(); }); } });
        link.classList.add("orbit-board-relation");
        if (item.values) { const status = statusChip(item); chip(link, status.text, status.tone, true); }
      }
    };
    // Removing a single relation and choosing one: a quiet × and a quiet button after the value.
    const removeButton = (cell, label, action, key) => {
      const remove = kit.iconButton(cell, { icon: "x", label: t("Remove {name}", { name: label }), size: "small", onClick: action });
      remove.classList.add("orbit-board-prop-remove"); remove.dataset.focusKey = key;
    };
    if (value.parentId || editable) row("parentId", "Parent task", cell => {
      if (value.parentId) {
        links(cell, [find(value.parentId)]);
        if (editable) removeButton(cell, t("Parent task"), () => { this.pendingFocus = "prop-parent"; this.saveField("parentId", "", null, record); }, "prop-parent-remove");
      }
      if (!editable) return;
      const choose = kitButton(cell, value.parentId ? "Change" : "Choose parent task", () => {
        pickTasks(this.app, { tasks: realTasks(this.plugin.snapshot()), exclude: [record.id], selected: value.parentId ? [value.parentId] : [], title: t("Choose parent task"),
          describe: this.reasons("parent", task => [task.id, record.id]),
          onApply: id => { this.pendingFocus = "prop-parent"; this.saveField("parentId", id, null, record); } });
      }, { icon: value.parentId ? "" : "list-tree", mods: ["quiet", "small", ...(value.parentId ? [] : ["flush"])] });
      choose.dataset.focusKey = "prop-parent";
    });
    // Every decision linked to the task: its own linked decision (decisionId, linked and unlinked here) first, then the
    // decisions that link the task themselves (their taskId or, with decision format 2, their links; changed there).
    const linked = linkedDecisions(snapshot, record);
    row("decisionId", linked.length > 1 ? "Linked decisions" : "Linked decision", cell => {
      const box = linked.length > 1 ? element(cell, "div", "orbit-board-prop-stack") : cell;
      // Each decision's state as every device computes it (a vote past its effective deadline reads Closed).
      let api = null, ballots = [];
      try { api = this.plugin.provider?.() || null; ballots = api?.list?.("ballot") || []; } catch { ballots = []; }
      let team = null;
      try { team = api?.team?.() || null; } catch { team = null; }
      const open = (parent, id, decision) => {
        const link = kit.button(parent, { label: fieldValue("decisionId", id, snapshot), variant: "quiet", onClick: () => { void this.attempt("Open decision", () => this.plugin.openDecision(id)); } });
        link.classList.add("orbit-board-relation");
        link.dataset.focusKey = `prop-decision-${id}`;
        if (decision) { const state = decisionState(decision, ballots, { team }); chip(link, state.label, state.tone); }
        return link;
      };
      for (const entry of linked) {
        const line = linked.length > 1 ? element(box, "div", "orbit-board-prop-line") : box;
        if (!entry.own) { open(line, entry.id, entry.record); continue; }
        // A packed (settled) decision loads in the background: the row says so, then shows the decision. If its pack
        // cannot be read yet (Git sync unfinished), the reason is the tooltip and Retry loads it again.
        const cold = entry.record ? null : coldRecord(this.plugin, "decision", entry.id);
        if (cold?.loading || cold?.error) {
          const note = element(line, "span", "orbit-board-prop-text orbit-board-prop-empty", cold.error ? "Could not load this decision" : "Loading decision");
          note.setAttribute("role", "status");
          if (cold.error) {
            note.title = cold.error;
            kitButton(line, "Retry", () => retryCold(this.plugin, "decision", entry.id), { mods: ["quiet", "small"] }).dataset.focusKey = "decision-retry";
          }
        } else open(line, entry.id, entry.record);
        if (editable) removeButton(line, t("Linked decision"), () => { this.pendingFocus = "prop-decision"; this.saveField("decisionId", "", null, record); }, "prop-decision-remove");
      }
      if (value.decisionId) return;
      if (!editable) { if (!linked.length) element(cell, "span", "orbit-board-prop-empty", "None"); return; }
      kitButton(cell, "Link decision", () => pickDecision(this.app, { decisions: this.plugin.snapshot().decisions,
        onApply: id => { this.pendingFocus = "prop-decision"; this.saveField("decisionId", id, null, record); } }), { icon: "vote", mods: ["quiet", "small", "flush"] }).dataset.focusKey = "prop-decision";
      kitButton(cell, "Propose decision", () => { void this.attempt("Propose decision", () => this.plugin.propose(record.id)); }, { icon: "plus", mods: ["quiet", "small"] });
    });
    // Permissions are the owner's choice: the owner (and an admin) gets the control, others see a value other than the
    // default.
    const admin = adminState(this.app || this.plugin.app), ownTask = value.owner === snapshot.actor, ownerEdits = editable && (ownTask || admin.admin);
    if (ownerEdits) row("permission", "Permissions", picker("permission", PERMISSIONS.map(id => [id, PERMISSION_LABELS[id]]), value.permission || "team", false));
    else if (value.permission && value.permission !== "team") row("permission", "Permissions", cell => text(cell, fieldValue("permission", value.permission)));
    if (value.owner) row("owner", "Owner", cell => { personChip(this.plugin, cell, value.owner, null); });
  }

  // Inline property edits save at once against the displayed revision; errors land in the dialog's status line.
  // `field` is a field name (with `next`) or a whole patch object.
  saveField(field, next, control, record, label = "") {
    const patch = typeof field === "string" ? { [field]: next } : field, name = typeof field === "string" ? field : Object.keys(field)[0];
    label ||= { status: "Change status", priority: "Change priority", due: "Change due date", links: "Link document", note: "Link document", labels: "Change labels",
      project: "Change project", cycle: "Change cycle", parentId: "Change parent task", decisionId: "Change linked decision", blockedBy: "Change prerequisites",
      permission: "Change permissions", archived: "Change status" }[name] || "Save task";
    const fieldShown = (task, key) => {
      const val = task?.values?.[key];
      if (key === "archived") return Boolean(val);
      if (Array.isArray(val) || ["labels", "blockedBy", "related", "links", "assignees"].includes(key)) return val || [];
      return val ?? "";
    };
    void this.attempt(label, () => this.enqueueSave(async () => {
      const api = await this.plugin.readyProvider(true), current = api.get("task", this.id);
      if (!current || conflicted(current)) throw new Error("The task changed since it was displayed. Review it and try again.");
      if (isQuarantinedTask(this.plugin.snapshot(), current)) throw new Error(t("Stored in a quarantined note: {title}", { title: plainTitleOf(current) }));
      if (!canEdit(current, api.getActor())) throw new Error("You do not have permission to edit this item.");
      if (current.source?.path) await assertNoteAccess(this.app, api, current.source.path, { action: "edit", doc: docPolicyOf(current) });
      if (Object.keys(patch).some(key => !same(fieldShown(current, key), fieldShown(record, key)))) throw new Error("The task changed since it was displayed. Review it and try again.");
      await api.mutate("task", this.id, patch, { expectedHeads: current.heads });
    }), control);
  }

  renderFooter(record, snapshot, writable, native) {
    // A journal task whose linked note was deleted has nothing to open.
    if (taskLocation(record) && !(taskLocation(record) === "note" && deletedDocument(this.app, record.values.note))) kitButton(this.footerStart, "Open source", () => { void this.attempt("Open source", async () => { await openTaskLocation(this.plugin, record); this.close(); }); }, { icon: "file-text" });
    if (record.source?.path || record.values.note) {
      const link = kitButton(this.footerStart, "Copy link", () => { void this.attempt("Copy link", () => this.copyLink(record, link), link); }, { icon: "link", mods: ["quiet"] });
    }
    if (native) {
      // Once converted, the mention's next step is its task.
      const created = snapshot.tasks.find(task => task.source?.managed && task.values?.sourceId === record.id);
      const linked = !created && snapshot.tasks.find(task => task.source?.managed && (task.values?.mentions || []).includes(record.id));
      if (created || linked) {
        this.primary = kitButton(this.footerEnd, created ? "Open the created task" : "Open the linked task", () => { void this.attempt("Open task", async () => { await this.plugin.openTask((created || linked).id); this.close(); }); }, { icon: "circle-check", mods: ["primary"] });
        return;
      }
      const link = kitButton(this.footerEnd, "Link to task", () => { void this.attempt("Link to task", () => this.plugin.linkMention(record), link); }, { icon: "link" });
      link.disabled = !snapshot.canWrite;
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
    const label = control.querySelector?.(".orbit-ui-btn-label");
    if (label) {
      label.textContent = t("Copied");
      clearTimeout(this.copyLinkTimer);
      this.copyLinkTimer = setTimeout(() => {
        this.copyLinkTimer = null;
        if (!this.disposed && label.isConnected !== false) label.textContent = t("Copy link");
      }, 1600);
    }
  }

  // Read lazily when History opens. Each load has a generation: only the newest one of an open dialog draws.
  async loadActivity() {
    if (this.activityLoaded) return;
    this.activityLoaded = true;
    const generation = this.activityGeneration = (this.activityGeneration || 0) + 1, list = this.activityEl;
    await renderActivity(this.plugin, this.app, this.id, list, () => !this.disposed && generation === this.activityGeneration && list === this.activityEl);
  }
}

// A message for after a dialog closed: the status line of the visible Board, else a notice.
function announce(plugin, text, tone = "success", action = null) {
  const shown = view => { const root = view?.contentEl; return Boolean(root?.isConnected && (typeof root.isShown === "function" ? root.isShown() : root.offsetParent !== null)); };
  const view = (plugin.app.workspace?.getLeavesOfType?.(VIEW_TYPE) || []).map(leaf => leaf.view).find(item => typeof item?.showStatus === "function" && shown(item));
  if (!view) { new Notice(text); return; }
  view.showStatus(text, tone, action);
}
// After a conversion: a short success line with an "Open details" action on the visible Board; a notice otherwise.
function announceCreated(plugin, task) {
  const title = plainTitle(task);
  announce(plugin, t("Created task “{title}”", { title: title.length > 40 ? `${title.slice(0, 39)}…` : title }), "success", { label: t("Open details"), run: () => plugin.openTask(task.id) });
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
