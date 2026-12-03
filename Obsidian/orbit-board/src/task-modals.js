"use strict";

const { Component, Notice } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { canEdit, PERMISSIONS } = require("../../orbit-collab-core/permissions");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { dateField } = require("../../orbit-collab-core/date-picker");
const { createLiveEditor } = require("../../orbit-collab-core/live-editor");
const { flashElement } = require("../../orbit-core/collab/flash");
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
  holdsRelated, draftTasks, relationRefuser, addRelation, removeRelation, plainTitleOf, taskIndexOf, memberTaskNotePath,
} = require("./ui");
const {
  docPolicyOf, noteAccessRefusal, assertNoteAccess, taskCreateTargetPath, relatedLinkState, isQuarantinedTask,
} = require("./ui");
const { BoardModal, kitButton, kitField } = require("./modals");
const { breadcrumb, fileName } = require("./mentions-panel");
const { deletedDocument } = require("../../orbit-core/collab/notification-links");
const documentState = () => require("../../orbit-core/collab/document-state");
const { coldRecord, retryCold, linkedDecisions, decisionState } = require("./decisions-panel");
const { renderActivity } = require("./task-activity");

const ACTIVITY_DEADLINE_MS = 15000;
const relationsBySnapshot = new WeakMap();
const conversionsByPlugin = new WeakMap();

function addTo(map, key, task) {
  const list = map.get(key);
  if (list) list.push(task); else map.set(key, [task]);
}

function taskRelations(snapshot) {
  const known = relationsBySnapshot.get(snapshot);
  if (known) return known;
  const tasks = Array.isArray(snapshot?.tasks) ? snapshot.tasks : [];
  const children = new Map(), blocking = new Map(), converted = new Map(), holders = new Map();
  for (const task of tasks) {
    const values = task?.values;
    if (!values) continue;
    if (values.parentId && values.parentId !== task.id) addTo(children, values.parentId, task);
    if (Array.isArray(values.blockedBy)) for (const id of new Set(values.blockedBy)) if (id && id !== task.id) addTo(blocking, id, task);
    if (!task.source?.managed) continue;
    if (values.sourceId && !converted.has(values.sourceId)) converted.set(values.sourceId, task);
    if (Array.isArray(values.mentions)) for (const id of values.mentions) if (!holders.has(id)) holders.set(id, task);
  }
  const index = taskIndexOf(tasks);
  const relations = { index, byId: index?.byId || new Map(tasks.map(task => [task.id, task])), children, blocking, converted, holders, decisions: null };
  if (snapshot && typeof snapshot === "object") relationsBySnapshot.set(snapshot, relations);
  return relations;
}

function decisionOf(snapshot, relations, id) {
  relations.decisions ||= new Map((snapshot?.decisions || []).map(record => [record.id, record]));
  return relations.decisions.get(id) || null;
}

function conversionsOf(plugin) {
  let open = conversionsByPlugin.get(plugin);
  if (!open) { open = new Map(); conversionsByPlugin.set(plugin, open); }
  return open;
}

function conversionPending(plugin, id) {
  return Boolean(id) && conversionsOf(plugin).has(id);
}

const PRIORITY_ORDER = ["none", "urgent", "high", "medium", "low"];
const CONVERT_FIELDS = new Set(["title", "description", "status", "assignee", "priority", "due", "labels", "project", "cycle"]);
const INLINE_FIELDS = new Set(["title", "status", "assignee"]);
const MAX_LINKS = 20;
let panelSerial = 0;

function inWeek() { const date = new Date(); date.setDate(date.getDate() + 7); return localDay(date); }

function statusChoices({ inline = false, archivable = true, current = "" } = {}) {
  const ids = inline ? ["todo", "done"] : [...STATUSES, ...(archivable ? ["archived"] : [])];
  if (current && !ids.includes(current)) ids.push(current);
  return ids.map(id => [id, titleCase(id)]);
}
const realTasks = snapshot => snapshot.tasks.filter(task => !MENTION_KINDS.includes(task.nativeKind));
function usedLabels(snapshot) { return [...new Set(snapshot.tasks.filter(task => !conflicted(task)).flatMap(task => task.values.labels || []))].sort(); }
function usedProjects(plugin, snapshot) {
  const folders = (plugin.app.vault?.getAbstractFileByPath?.(plugin.prefs?.projectRoot || require("./view-options").projectRootOf())?.children || []).filter(child => Array.isArray(child.children)).map(child => child.name);
  return [...new Set([...snapshot.tasks.filter(task => !conflicted(task)).map(task => task.values.project), ...folders].filter(Boolean))].sort(collator().compare);
}
function kitBlock(parent, label, build, { wide = false, className = "", field = "" } = {}) {
  const wrap = element(parent, "div", `orbit-ui-field${wide ? " is-wide" : ""}${className ? ` ${className}` : ""}`);
  if (field) wrap.dataset.field = field;
  const name = element(wrap, "span", "orbit-ui-field-label", label);
  name.id = `orbit-board-field-${++panelSerial}`;
  wrap.setAttribute("role", "group"); wrap.setAttribute("aria-labelledby", name.id);
  build(wrap);
  return wrap;
}
async function openNoteTab(plugin, path) {
  const file = plugin.app.vault.getAbstractFileByPath(path);
  if (!file || typeof file.extension !== "string") throw new Error("The linked Markdown note does not exist. No file was created.");
  await plugin.app.workspace.getLeaf("tab").openFile(file, { active: false });
}
function taskRow(record, id) {
  if (!record) return { id, title: t("Unavailable task"), chip: { text: t("Unavailable"), tone: "gray" } };
  return { ...taskItem(record), chip: statusChip(record) };
}
function taskListRow(record, id, open) {
  const row = taskRow(record, id);
  return { id, icon: "circle-dot", title: row.title, meta: row.meta, chip: row.chip, people: record ? assigneesOf(record) : [], status: record?.values.status || "",
    unavailable: !record, onOpen: open, hint: open ? t("Open details") : "" };
}

function documentRow(path, open, info = null) {
  const folder = String(path).split("/").slice(0, -1).join("/"), { DOCUMENT_STATE_LOOKS, documentStateLabel } = documentState(), look = DOCUMENT_STATE_LOOKS[info?.state];
  if (info?.state === "deleted") return { id: path, icon: look.icon, title: noteName(path), meta: folder ? friendly(folder) : "", chip: { text: t(look.text), tone: look.tone }, unavailable: true,
    hint: documentStateLabel(info) };
  const row = { id: path, icon: look ? look.icon : "file-text", title: noteName(path), meta: folder ? friendly(folder) : "", hint: friendly(String(path).replace(/\.md$/i, "")), onOpen: open, openLabel: "Open linked note" };
  return look ? { ...row, chip: { text: t(look.text), tone: look.tone }, hint: documentStateLabel(info) } : row;
}

function clampMarkdown(app, parent, text, sourcePath, owner, state, className) {
  const clamp = element(parent, "div", `orbit-ui-markdown orbit-ui-clamp ${className}`);
  const body = renderMarkdown(app, clamp, text, sourcePath, owner);
  const more = kit.el(parent, "button", "orbit-ui-more", t("Show more"));
  more.type = "button";
  more.hidden = true;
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

function personChip(plugin, parent, login, onClick) {
  const name = login ? plugin.snapshot().members.find(member => member.id === login)?.values.label || login : t("Unassigned");
  const node = onClick ? kit.button(parent, { label: name, variant: "quiet", onClick }) : kit.el(parent, "span", "orbit-board-person-chip");
  node.classList.add("orbit-board-person");
  const avatar = plugin.provider()?.renderPerson?.(node, login);
  if (avatar) node.prepend(avatar);
  if (!onClick) kit.el(node, "span", "orbit-board-person-name", name);
  return node;
}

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
  leaveDescription(wrap) {
    const focusable = [...this.modalEl.querySelectorAll("input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex='-1'])")]
      .filter(node => !wrap.contains(node) && node.getClientRects().length > 0);
    const following = wrap.ownerDocument.defaultView?.Node?.DOCUMENT_POSITION_FOLLOWING ?? 4;
    const after = focusable.find(node => wrap.compareDocumentPosition(node) & following);
    (after || this.primary || this.modalEl).focus();
  }


  onOpen() {
    this.showError = () => this.updateLive();
    this.render();
    this.watch(() => this.updateLive());
  }

  supports(field) {
    if (this.candidate) return CONVERT_FIELDS.has(field);
    if (this.inline) return INLINE_FIELDS.has(field);
    if (field === "links") return !this.record || !this.record.source || (this.record.source.managed && !this.record.source.documentTask);
    if (field === "children") return !this.record;
    if (field === "related") return !this.record || holdsRelated(this.record);
    return true;
  }

  render() {
    this.contentEl.replaceChildren();
    this.save = this.primary = null;
    if (this.editorOwner) this.renderOwner.removeChild(this.editorOwner);
    this.editorOwner = new Component(); this.renderOwner.addChild(this.editorOwner);
    const convert = Boolean(this.candidate), record = this.record;
    this.inline = Boolean(record?.source && !record.source.managed && !record.source.documentTask);
    this.mount(convert ? "Convert to task" : record ? (conflicted(record) ? "Resolve task conflicts" : "Edit task") : this.defaults.parentId ? "New subtask" : "New task");
    this.contentEl.classList.add("orbit-board-task-editor");
    const snapshot = this.plugin.snapshot(), known = taskRelations(snapshot);
    this.base = copy(record?.values || {});
    this.dueSuggested = !record && !Object.hasOwn(this.defaults, "due");
    const initial = { ...copy(DEFAULT_TASK), ...(record ? this.base : { assignee: snapshot.actor || "", rank: firstRank(snapshot.tasks), ...(this.dueSuggested ? { due: inWeek() } : {}), ...this.defaults }) };
    const parentTask = !record && this.defaults.parentId ? known.byId.get(this.defaults.parentId) || null : null;
    if (parentTask) element(this.hero, "p", "orbit-ui-meta").textContent = t("Subtask of {title}", { title: taskTitle(parentTask) });
    if (convert) this.renderSourceLink();
    this.selectedAssignees = [...(record?.assignees || (!record && initial.assignees) || (initial.assignee ? [initial.assignee] : []))];
    this.conflictBase = copy(record?.conflicts || {});
    this.fields = {};
    this.wraps = {};
    this.resolutions = {};
    this.statusValue = initial.status || "todo";
    this.archivedValue = Boolean(initial.archived);
    this.rankValue = initial.rank;
    this.links = record ? documentLinks(record) : [];
    this.related = [...(record?.values.related || [])]; this.initialRelated = [...this.related];
    this.incoming = record ? relatedTasks(snapshot, record, known.index).filter(id => !this.related.includes(id)) : [];
    this.children = [];
    this.initialLinks = [...this.links];
    this.blockedBy = [...(initial.blockedBy || [])];
    this.live = this.statusLine();
    this.latest = element(this.contentEl, "details", "orbit-board-latest");
    element(this.latest, "summary", "", "Latest saved values (your inputs below are not replaced)");
    this.latestBody = element(this.latest, "dl", "orbit-ui-props");
    const reload = this.reload = kitButton(this.contentEl, "Replace inputs with latest", () => { void this.attempt("Replace inputs with latest", async () => {
      const latest = taskRelations(this.plugin.snapshot()).byId.get(this.id);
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
    const main = element(form, "div", "orbit-board-editor-main");
    const titleWrap = element(main, "label", "orbit-board-editor-title");
    titleWrap.dataset.field = "title";
    element(titleWrap, "span", "orbit-ui-sr", "Title");
    const title = input(titleWrap, "text", initial.title);
    title.required = true; title.placeholder = t("Task title"); title.setAttribute("aria-label", t("Task title"));
    title.addEventListener("input", () => this.touch("title"));
    this.field("title", () => title.value, value => { title.value = value ?? ""; }, title);
    if (this.supports("description")) {
      const wrap = this.wraps.description = element(main, "div", "orbit-board-editor-description");
      wrap.dataset.field = "description";
      element(wrap, "span", "orbit-ui-sr", "Description");
      const editor = createLiveEditor(this.app, wrap, { owner: this.editorOwner, value: initial.description || "", placeholder: t("Add a description… Markdown and LaTeX are supported."),
        sourcePath: () => record?.source?.path || this.candidate?.source?.path || "", className: "orbit-board-description-editor", maxHeight: "360px", minHeight: "5.5em",
        onChange: () => this.touch("description"), onSubmit: () => this.primary?.click(), onEscape: () => this.leaveDescription(wrap) });
      this.field("description", () => editor.getValue(), value => editor.setValue(value ?? ""), editor.el);
      this.descriptionEditor = editor;
    } else this.field("description", () => initial.description || "", () => {});
    let grid = element(form, "div", "orbit-ui-form-grid orbit-board-editor-grid");
    const status = this.statusControl = kitField(grid, "Status", wrap => select(wrap, statusChoices({ inline: this.inline, archivable: !convert && !this.inline }), this.archivedValue ? "archived" : this.statusValue), { field: "status" });
    status.classList.add("dropdown");
    status.addEventListener("change", () => {
      if (status.value === "archived") { this.archivedValue = true; this.touch("archived"); }
      else { this.archivedValue = false; this.statusValue = status.value; this.touch("status"); this.touch("archived"); }
      this.updateDestination();
      this.dueField?.refresh?.();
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
        due.addEventListener("click", () => this.confirmDue());
      }
    } else this.field("due", () => initial.due || "", () => {});
    this.singleDoc = Boolean(record && !record.source?.personal);
    if (this.supports("links")) {
      this.wraps.links = kitBlock(grid, "Related documents", wrap => { this.docsBox = element(wrap, "div", "orbit-board-editor-docs"); }, { wide: true, field: "links" });
      this.renderDocs();
    }
    this.field("note", () => this.singleDoc && this.supports("links") ? this.links[0] || "" : initial.note || "", value => { if (this.singleDoc) { this.links = value ? [value] : []; this.renderDocs(); } });
    this.destination = element(form, "p", "orbit-board-destination");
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

  field(name, get, set, el = null) { this.fields[name] = { get, set, el }; }
  rawField(field) { return this.fields[field]?.get(); }
  setField(field, value) { this.fields[field]?.set(value); }
  touch(field) {
    if (this.resolving) return;
    const pick = this.resolutions?.[field];
    if (pick && pick.value !== "") pick.value = "edited";
  }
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
    const states = documentState().documentStates(this.app);
    sortableList(this.plugin, box, { rows: this.links.map(path => { const info = states.stateOf(path); return documentRow(path, () => openNoteTab(this.plugin, info.state === "archived" && info.path ? info.path : path), info); }), focusKey: "editor-doc", removeLabel: "Unlink document",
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
      const parent = taskRelations(snapshot).byId.get(value), row = taskRow(parent, value);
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

  draftRelations() {
    const values = { parentId: this.parentValue ?? this.base.parentId ?? "", blockedBy: [...(this.blockedBy || [])], related: [...(this.related || [])] };
    return draftTasks(this.plugin.snapshot().tasks, { id: this.id, values }, (this.children || []).filter(child => child.id).map(child => child.id));
  }

  reasons(kind, ends) {
    const snapshot = this.plugin.snapshot(), refusal = relationRefuser(snapshot, this.draftRelations());
    return task => {
      const [from, to] = ends(task), reason = refusal(kind, from, to);
      return reason ? { ...taskRow(task), disabled: true, hint: reason } : taskRow(task);
    };
  }

  renderChildren() {
    const box = this.childrenBox;
    if (!box) return;
    for (const child of [...box.children]) if (!child.classList.contains("orbit-ui-field-label")) child.remove();
    const snapshot = this.plugin.snapshot(), byId = taskRelations(snapshot).byId, find = id => byId.get(id);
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
    const adder = kitButton(line, "Add", add, { icon: "plus", mods: ["quiet", "small"] });
    const ready = () => { adder.disabled = !title.value.trim(); };
    title.addEventListener("input", ready);
    ready();
    kitButton(box, "Choose subtasks", () => {
      const chosen = this.children.filter(child => child.id).map(child => child.id);
      pickTasks(this.app, { tasks: realTasks(this.plugin.snapshot()), exclude: [this.id], multiple: true, selected: chosen, title: t("Choose subtasks"), applyLabel: t("Apply"),
        describe: this.reasons("parent", task => [this.id, task.id]),
        onApply: ids => { this.children = [...this.children.filter(child => !child.id || ids.includes(child.id)), ...ids.filter(id => !chosen.includes(id)).map(id => ({ id }))]; this.renderChildren(); } });
    }, { icon: "plus", mods: ["quiet", "small"] }).dataset.focusKey = "editor-children-add";
  }

  renderRelated() {
    const box = this.relatedBox;
    if (!box) return;
    for (const child of [...box.children]) if (!child.classList.contains("orbit-ui-field-label")) child.remove();
    const snapshot = this.plugin.snapshot(), byId = taskRelations(snapshot).byId, find = id => byId.get(id);
    const api = this.plugin.provider?.() || null, current = this.id ? find(this.id) : null;
    const draftRecord = { ...(current || { id: this.id }), values: { ...current?.values, related: this.related } };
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
    const snapshot = this.plugin.snapshot(), value = this.decisionValue, state = this.decisionShown = this.decisionLoadState(snapshot);
    if (value) {
      const decision = state === "here" ? decisionOf(snapshot, taskRelations(snapshot), value) : null;
      const label = decision ? plainTitleOf(decision) : t(state === "error" ? "Could not load this decision" : state === "loading" ? "Loading decision" : "Unavailable decision");
      chipList(box, { items: [{ id: value, label, icon: "vote" }], disabled: this.locked, onRemove: () => { this.decisionValue = ""; this.touch("decisionId"); this.renderDecision(); } });
      if (state === "error" && !this.locked) kitButton(box, "Retry", () => retryCold(this.plugin, "decision", value), { mods: ["quiet", "small"] }).dataset.focusKey = "editor-decision-retry";
    }
    if (this.locked) { if (!value) element(box, "span", "orbit-board-prop-empty", "None"); return; }
    kitButton(box, value ? "Change" : "Link decision", () => pickDecision(this.app, { decisions: this.plugin.snapshot().decisions, selected: value,
      onApply: id => { this.decisionValue = id; this.touch("decisionId"); this.renderDecision(); } }), { icon: value ? "" : "vote", mods: ["quiet", "small"] });
  }

  decisionLoadState(snapshot) {
    const id = this.decisionValue;
    if (!id) return "";
    if (decisionOf(snapshot, taskRelations(snapshot), id)) return "here";
    const cold = coldRecord(this.plugin, "decision", id);
    return cold?.error ? "error" : cold?.loading ? "loading" : "missing";
  }

  renderBlocked() {
    const box = this.blockedBox;
    if (!box) return;
    for (const child of [...box.children]) if (!child.classList.contains("orbit-ui-field-label")) child.remove();
    const snapshot = this.plugin.snapshot(), byId = taskRelations(snapshot).byId, find = id => byId.get(id);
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

  confirmDue() {
    if (!this.dueSuggested) return;
    this.dueSuggested = false;
    this.dueHint?.remove(); this.dueHint = null;
    if (this.dueField) delete this.dueField.dataset.suggested;
  }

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

  renderQuote() {
    if (!this.quote) return;
    if (this.quoteOwner) this.renderOwner.removeChild(this.quoteOwner);
    this.quoteOwner = new Component(); this.renderOwner.addChild(this.quoteOwner);
    this.quoteState ||= { expanded: false };
    this.quote.replaceChildren();
    this.quote.setAttribute("aria-label", t("Source text"));
    clampMarkdown(this.app, this.quote, sourceMarkdown(this.candidate), this.candidate.source?.path, this.quoteOwner, this.quoteState, "orbit-board-convert-quote-body");
  }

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
    done.textContent = t("Created task “{title}”", { title: plainTitleOf(this.created) });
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

  updateDestination() {
    if (!this.destination) return;
    let text = "";
    if (this.record) text = this.record.source?.path && !(this.record.source.managed && !this.record.source.personal) ? t("Saved in {path}", { path: friendly(this.record.source.path) }) : "";
    else {
      const snapshot = this.plugin.snapshot(), actor = snapshot.actor || "";
      const login = this.candidate && this.selectedAssignees.includes(actor) ? actor : this.selectedAssignees[0] || actor;
      const status = t(titleCase(this.statusValue || "todo"));
      const parentId = this.parentValue, parent = !this.selectedAssignees.length && parentId ? taskRelations(snapshot).byId.get(parentId) : null;
      if (parent?.source?.personal && parent.source.path) text = t("Saved to {path} under “{status}”.", { path: friendly(parent.source.path), status });
      else if (login) text = t("Saved to {path} under “{status}”.", { path: memberTaskNotePath(this.plugin.app, snapshot, login), status });
    }
    this.destination.textContent = text;
    this.destination.hidden = !text;
    if (this.save) this.updateLive();
  }

  targetValues() {
    const assignees = [...(this.selectedAssignees || [])];
    return { assignees, assignee: assignees[0] || "", parentId: String(this.rawField("parentId") || "") };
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
    if (this.supports("links") && (!this.record || this.record.source?.personal) && !same(this.links, this.initialLinks)) values.links = [...this.links];
    if (this.supports("related") && !same(this.related, this.initialRelated)) values.related = [...this.related];
    if (this.supports("children") && this.children.length) values.children = this.children.map(child => child.id ? { id: child.id } : { title: child.title });
    if (!values.title) throw new Error("Enter a title.");
    if (!Number.isFinite(values.rank)) values.rank = this.record ? this.base.rank : firstRank(this.plugin.snapshot().tasks);
    if (values.note && !safeNotePath(values.note)) throw new Error("Use a safe vault-relative Markdown path.");
    return values;
  }

  updateLive() {
    const snapshot = this.plugin.snapshot(), byId = taskRelations(snapshot).byId;
    const api = this.plugin.provider?.() || null;
    const current = byId.get(this.id);
    const changed = this.record && (!current || !same(this.record.heads, current.heads) || !same(this.base, current.values) || !same(this.conflictBase, current.conflicts || {}));
    const live = this.candidate && byId.get(this.candidate.id);
    if (live && !same(live.heads, this.candidate.heads)) { this.candidate = copy(live); this.renderQuote(); }
    const missing = Boolean(this.candidate) && snapshot.available && !live;
    const targetPath = current?.source?.path || (!this.record && api ? taskCreateTargetPath(this.app, api, snapshot, this.targetValues(), { candidate: this.candidate }) : "");
    const accessRefusal = targetPath && api
      ? noteAccessRefusal(this.app, api, targetPath, { action: "edit", actor: snapshot.actor, ...(current ? { doc: docPolicyOf(current) } : {}) })
      : null;
    const quarantined = Boolean(current && isQuarantinedTask(snapshot, current));
    const message = this.error || (this.unsupported.length ? t("Cannot resolve these fields in this version: {fields}. Update the plugin; no write is allowed.", { fields: this.unsupported.map(fieldLabel).join(", ") })
      : !snapshot.canWrite ? snapshot.reason : missing ? "Source is unavailable."
        : quarantined ? t("Stored in a quarantined note: {title}", { title: plainTitleOf(current) })
          : accessRefusal ? accessRefusal.text
            : changed ? "This task changed elsewhere. Your inputs are kept. Review the latest values before saving."
              : conflicted(this.record) ? "Normal edits are blocked until all conflicts are explicitly resolved." : "");
    this.setStatus(this.live, message, this.error ? "error" : "warning");
    if (this.decisionBox && this.decisionLoadState(snapshot) !== this.decisionShown) this.renderDecision();
    this.latest.hidden = !changed;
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
        const current = followTasks(api, [api.get("task", this.id)].filter(Boolean))[0];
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
        if (this.inline) for (const key of Object.keys(patch)) if (!INLINE_FIELDS.has(key) && key !== "assignees") delete patch[key];
      }
      if (this.record) for (const field of ["parentId", "permission", "archived"]) {
        if (!Object.hasOwn(this.base, field) && same(this.rawField(field), this.initialControls[field])) delete patch[field];
      }
      let result = null;
      const targetPath = !this.record ? taskCreateTargetPath(this.app, api, this.plugin.snapshot(), patch) : "";
      if (targetPath) await assertNoteAccess(this.app, api, targetPath, { action: "edit" });
      try { if (Object.keys(patch).length) result = await api.mutate("task", this.id, patch, { resolve, ...(this.record ? { expectedHeads: this.record.heads } : {}) }); }
      catch (error) {
        if ((patch.related || patch.children) && /Unsupported native task field/.test(String(error?.message || ""))) throw new Error(t("Update Orbit Identity to save related tasks and subtasks."));
        throw error;
      }
      this.plugin.notify();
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
class TaskDetailModal extends BoardModal {
  constructor(plugin, id, options = {}) {
    super(plugin);
    this.id = id;
    this.error = "";
    this.expanded = false;
    this.focusCommentId = typeof options.commentId === "string" ? options.commentId : "";
    this.drawnSections = new Map();
    this.sectionOwners = new Map();
    this.inputs = null;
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
    const sideTitle = element(layout, "h3", "orbit-ui-sr", "Properties");
    sideTitle.id = `orbit-board-properties-${++panelSerial}`;
    this.side.setAttribute("aria-labelledby", sideTitle.id);
    this.summary = element(this.main, "section", "orbit-board-detail-body");
    this.documents = element(this.main, "section", "orbit-ui-modal-section orbit-board-detail-documents");
    this.subtasks = element(this.main, "section", "orbit-ui-modal-section orbit-board-detail-subtasks");
    this.prerequisites = element(this.main, "section", "orbit-ui-modal-section orbit-board-detail-prerequisites");
    this.relatedSection = element(this.main, "section", "orbit-ui-modal-section orbit-board-detail-related");
    this.mentions = element(this.main, "section", "orbit-ui-modal-section orbit-board-detail-mentions");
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

  focusComment(commentId) {
    const handle = this.discussion;
    if (typeof handle?.focus === "function" && handle.focus.length >= 1) { handle.focus(commentId); return; }
    handle?.open?.({ focus: false, scroll: true });
    clearTimeout(this.focusCommentTimer);
    this.focusCommentTimer = setTimeout(() => { if (!this.disposed) flashElement(this.discussionSection, { block: "start" }); }, 60);
  }

  mountDiscussion() {
    const api = commentsApi(this.app);
    if (api === this.threadApi) return;
    this.discussion?.(); this.discussion = null; this.threadApi = api;
    this.thread.replaceChildren(); this.threadActions.replaceChildren();
    if (!api) { commentsPlaceholder(this.thread); return; }
    const record = taskRelations(this.plugin.snapshot()).byId.get(this.id);
    this.discussion = api.renderDiscussion(this.thread, { app: this.app, owner: this.renderOwner, topicKind: "task", topicId: this.id, sourcePath: record?.source?.path || record?.values.note || "", drafts: this.plugin.drafts, notify: () => this.plugin.notify(), initiallyOpen: true,
      collapsed: true, peek: 1, foldStyle: "summary" });
    if (this.discussion?.toggle) this.threadActions.appendChild(this.discussion.toggle);
  }

  enqueueSave(action) {
    const run = (this.saveQueue || Promise.resolve()).then(action);
    this.saveQueue = run.catch(() => {});
    return run;
  }

  update() {
    const snapshot = this.plugin.snapshot(), api = this.plugin.provider?.() || null;
    const relations = taskRelations(snapshot), record = relations.byId.get(this.id) || null;
    this.mountDiscussion();
    const quarantined = Boolean(record && isQuarantinedTask(snapshot, record));
    const accessRefusal = record?.source?.path ? noteAccessRefusal(this.app, api, record.source.path, { action: "edit", actor: snapshot.actor, doc: docPolicyOf(record) }) : null;
    const message = this.error || (!snapshot.available ? snapshot.reason : !record ? "Task unavailable. Your unsent comment is kept."
      : conflicted(record) ? "This task has concurrent conflicting fields. It is outside board counts and cannot be moved or edited normally."
        : !snapshot.canWrite ? snapshot.reason
          : quarantined ? t("Stored in a quarantined note: {title}", { title: plainTitleOf(record) })
            : accessRefusal ? accessRefusal.text : "");
    this.setStatus(this.banner, message, this.error ? "error" : "warning");
    const decisionId = record?.values.decisionId, linked = decisionId ? decisionOf(snapshot, relations, decisionId) : null;
    const cold = decisionId && !linked ? coldRecord(this.plugin, "decision", decisionId) : null;
    const inputs = [snapshot, record, cold?.loading, cold?.error, conversionPending(this.plugin, this.id), language()];
    if (this.inputs && inputs.every((value, index) => value === this.inputs[index])) return;
    this.inputs = inputs;
    this.discussion?.refresh?.();
    this.drawSections({ snapshot, api, relations, record, quarantined, accessRefusal, cold });
  }

  sectionOwner(name) {
    const previous = this.sectionOwners.get(name);
    if (previous) this.renderOwner.removeChild(previous);
    const owner = new Component();
    this.renderOwner.addChild(owner);
    this.sectionOwners.set(name, owner);
    return owner;
  }

  drawSections(context) {
    const record = context.record, doc = this.contentEl.ownerDocument, active = doc?.activeElement;
    const focusKey = this.contentEl.contains(active) ? active?.dataset?.focusKey : this.pendingFocus || null;
    if (!record) {
      this.drawnSections.clear();
      for (const part of [this.chips, this.meta, this.summary, this.documents, this.subtasks, this.prerequisites, this.relatedSection, this.mentions, this.side, this.conflictsEl, this.footerStart, this.footerEnd]) part.replaceChildren();
      for (const name of [...this.sectionOwners.keys()]) this.sectionOwner(name);
      this.activityLoaded = false;
      this.documents.hidden = this.subtasks.hidden = this.prerequisites.hidden = this.relatedSection.hidden = this.mentions.hidden = this.history.hidden = true;
      return;
    }
    let drew = false;
    for (const [name, signature, draw] of this.sections(context)) {
      if (this.drawnSections.get(name) === signature) continue;
      this.drawnSections.set(name, signature);
      draw();
      drew = true;
    }
    if (!drew) return;
    this.pendingFocus = null;
    if (focusKey) [...this.contentEl.querySelectorAll("[data-focus-key]")].find(node => node.dataset.focusKey === focusKey)?.focus?.({ preventScroll: true });
  }

  sections({ snapshot, api, relations, record, quarantined, accessRefusal, cold }) {
    const value = record.values, native = MENTION_KINDS.includes(record.nativeKind), app = this.app || this.plugin.app;
    const writable = snapshot.canWrite && !conflicted(record) && !quarantined && canWriteTask(record, snapshot.actor, false, api, this.app);
    const base = JSON.stringify([record.heads, value, record.assignees, record.conflicts, record.progress, record.source, record.relatedIds, record.nativeKind,
      writable, native, snapshot.canWrite, snapshot.actor, snapshot.reason, quarantined, accessRefusal?.text || ""]);
    const signature = extra => `${base}\u0000${JSON.stringify(extra)}`;
    const refusalOf = task => task?.source?.path && api ? noteAccessRefusal(this.app, api, task.source.path, { action: "edit", actor: snapshot.actor, doc: docPolicyOf(task) })?.text || "" : "";
    const stateOf = task => task ? [task.id, task.heads, task.values?.title, task.values?.status, task.values?.archived, assigneesOf(task), Object.keys(task.conflicts || {}),
      task.source?.path || "", Boolean(task.source?.managed), Boolean(task.source?.documentTask), isQuarantinedTask(snapshot, task), refusalOf(task)] : null;
    const labelOf = login => snapshot.members?.find(member => member.id === login)?.values?.label || login;
    const gone = path => (path ? Boolean(deletedDocument(this.app, path)) : false), states = documentState().documentStates(this.app);
    const stateKey = path => (path ? documentState().documentStateKey(states.stateOf(path)) : "");
    const progress = subtaskProgress(record, snapshot.tasks, relations.index);
    const children = relations.children.get(record.id) || [], blocking = relations.blocking.get(record.id) || [];
    const related = relatedTasks(snapshot, record, relations.index);
    const decisions = linkedDecisions(snapshot, record).map(entry => [entry.id, entry.own, entry.record?.heads, entry.record?.values?.status, entry.record?.values?.title, Boolean(entry.record?.archived)]);
    const args = [record, snapshot, writable, native, relations];
    return [
      ["hero", signature([progress, value.note !== record.source?.path && gone(value.note), localDay(), language()]), () => {
        this.heading.replaceChildren(); this.chips.replaceChildren(); this.meta.replaceChildren();
        renderMarkdown(this.app, this.heading, richText(record), record.source?.path || value.note, this.sectionOwner("hero"));
        this.renderHero(...args);
      }],
      ["summary", signature([]), () => { this.summary.replaceChildren(); this.sectionOwner("summary"); this.renderBody(...args); }],
      ["documents", signature(documentLinks(record).map(path => [path, gone(path), stateKey(path)])), () => { this.documents.replaceChildren(); this.renderDocuments(...args); }],
      ["subtasks", signature([progress, children.map(stateOf), children.map(task => [rank(task), task.values?.parentId])]), () => {
        this.subtasks.replaceChildren(); this.sectionOwner("subtasks"); this.renderSubtasks(...args);
      }],
      ["prerequisites", signature([(Array.isArray(value.blockedBy) ? value.blockedBy : []).map(id => stateOf(relations.byId.get(id)) || id), blocking.map(stateOf)]), () => {
        this.prerequisites.replaceChildren(); this.renderPrerequisites(...args);
      }],
      ["related", signature(related.map(id => { const other = relations.byId.get(id); return [id, stateOf(other), other?.values?.related || []]; })), () => {
        this.relatedSection.replaceChildren(); this.renderRelated(...args);
      }],
      ["mentions", signature((Array.isArray(value.mentions) ? value.mentions : []).map(id => stateOf(relations.byId.get(id)) || id)), () => {
        this.mentions.replaceChildren(); this.renderLinkedMentions(...args);
      }],
      ["properties", signature([stateOf(value.parentId ? relations.byId.get(value.parentId) : null), decisions, cold?.loading || false, cold?.error || "",
        adminState(app).admin, [value.owner, ...assigneesOf(record)].filter(Boolean).map(labelOf), localDay(), language()]), () => {
        this.side.replaceChildren(); this.renderProperties(...args);
      }],
      ["footer", signature([relations.converted.get(record.id)?.id || "", relations.holders.get(record.id)?.id || "", conversionPending(this.plugin, record.id), gone(value.note)]), () => {
        this.footerStart.replaceChildren(); this.footerEnd.replaceChildren(); this.renderFooter(...args);
      }],
      ["history", signature([]), () => {
        this.history.hidden = false;
        const conflictCount = Object.keys(record.conflicts || {}).length;
        this.historyBadge.replaceChildren(); this.conflictsEl.replaceChildren();
        if (conflictCount) { chip(this.historyBadge, t("{count} conflicts", { count: conflictCount }), "red", true); this.history.open = true; }
        renderConflicts(this.conflictsEl, record, snapshot);
        this.activityLoaded = false;
        if (this.history.open) void this.loadActivity();
      }],
    ];
  }

  renderHero(record, snapshot, writable, native, relations = taskRelations(snapshot)) {
    const value = record.values;
    const status = statusChip(record);
    chip(this.chips, status.text, status.tone, true);
    if (PRIORITY_TONES[value.priority]) chip(this.chips, titleCase(value.priority), PRIORITY_TONES[value.priority]);
    if (value.due) chip(this.chips, t("Due {date}", { date: dueLabel(value.due) }), isOverdue(value) ? "red" : "gray", true);
    const progress = subtaskProgress(record, snapshot.tasks, relations.index);
    if (progress.total) chip(this.chips, t("{done} of {total} subtasks done", progress), "gray", true);
    const path = record.source?.path || value.note;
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

  clamped(parent, text, sourcePath) {
    return clampMarkdown(this.app, parent, text, sourcePath, this.sectionOwners.get("summary") || this.sectionOwner("summary"), this, "orbit-board-detail-description");
  }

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
      rows: links.map(path => { const info = documentState().documentStates(this.app).stateOf(path); return documentRow(path, async () => { await this.plugin.openNote(info.state === "archived" && info.path ? info.path : path); this.close(); }, info); }),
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

  renderSubtasks(record, snapshot, writable, native, relations = taskRelations(snapshot)) {
    const children = (relations.children.get(record.id) || []).filter(task => task.id !== record.id).sort(compareTasks("rank"));
    this.subtasks.hidden = native || (!children.length && !writable);
    if (this.subtasks.hidden) return;
    const header = element(this.subtasks, "div", "orbit-board-section-header");
    element(header, "h3", "orbit-ui-modal-section-title", "Subtasks");
    const progress = subtaskProgress(record, snapshot.tasks, relations.index);
    if (progress.total) element(header, "span", "orbit-ui-count", `${progress.done}/${progress.total}`);
    element(header, "span", "orbit-ui-spacer");
    if (writable) kitButton(header, "Add subtask", () => new TaskEditorModal(this.plugin, null, { parentId: record.id, assignee: assigneesOf(record)[0] || "", assignees: assigneesOf(record) }).open(), { icon: "plus", mods: ["quiet", "small"] });
    if (snapshot.canWrite && !native && !conflicted(record)) {
      const adopt = kitButton(header, "Add existing tasks", () => pickTasks(this.app, { tasks: realTasks(this.plugin.snapshot()), exclude: [record.id, ...children.map(task => task.id)], multiple: true,
        title: t("Choose subtasks"), applyLabel: t("Apply"), describe: this.reasons("parent", task => [record.id, task.id]),
        onApply: ids => { this.pendingFocus = "subtasks-adopt"; void this.attempt("Add existing tasks", () => this.adopt(record.id, ids), adopt); } }), { icon: "list-tree", mods: ["quiet", "small"] });
      adopt.dataset.focusKey = "subtasks-adopt";
    }
    const api = this.plugin.provider?.() || null, owner = this.sectionOwners.get("subtasks") || this.sectionOwner("subtasks");
    const editable = task => snapshot.canWrite && !conflicted(task) && !isQuarantinedTask(snapshot, task) && canWriteTask(task, snapshot.actor, false, api, this.app);
    const inline = task => Boolean(task.source && !task.source.managed && !task.source.documentTask);
    const rows = children.map(task => ({
      id: task.id, title: plainTitleOf(task), status: task.values.status,
      render: node => renderMarkdown(this.app, node, richText(task), task.source?.path || task.values.note, owner),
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

  reasons(kind, ends) {
    const refusal = relationRefuser(this.plugin.snapshot());
    return task => { const [from, to] = ends(task), reason = refusal(kind, from, to); return reason ? { ...taskRow(task), disabled: true, hint: reason } : taskRow(task); };
  }

  async adopt(parentId, ids) {
    const failed = [];
    for (const id of ids) {
      try { await addRelation(this.plugin, "parent", parentId, id); }
      catch (error) { failed.push(`${plainTitleOf(this.plugin.snapshot().tasks.find(task => task.id === id) || { values: {} })}: ${errorText(error)}`); }
    }
    if (failed.length) throw new Error(t("These tasks could not become subtasks: {items}", { items: failed.join(t(", ")) }));
  }

  renderRelated(record, snapshot, writable, native, relations = taskRelations(snapshot)) {
    const section = this.relatedSection, ids = relatedTasks(snapshot, record, relations.index), editable = writable && !native;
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
    const find = id => relations.byId.get(id);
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

  async rankSubtask(children, order, id) {
    const api = await this.plugin.readyProvider(true), byId = new Map(children.map(task => [task.id, task])), index = order.indexOf(id);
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

  renderPrerequisites(record, snapshot, writable, native, relations = taskRelations(snapshot)) {
    const section = this.prerequisites, inline = Boolean(record.source && !record.source.managed && !record.source.documentTask);
    const blockedBy = record.values.blockedBy || [], blocking = relations.blocking.get(record.id) || [];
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
    const find = id => relations.byId.get(id);
    const open = id => async () => { await this.plugin.openTask(id); this.close(); };
    const run = (label, action, control) => this.attempt(label, action, control);
    sortableList(this.plugin, section, { rows: blockedBy.map(id => taskListRow(find(id), id, find(id) ? open(id) : null)), focusKey: "blocked", run,
      empty: editable ? "" : t("None"), removeLabel: "Remove prerequisite", onMove: editable ? order => this.saveField("blockedBy", order, null, record, "Change order") : null,
      onRemove: editable ? id => { this.pendingFocus = "blocked-add"; this.saveField("blockedBy", blockedBy.filter(item => item !== id), null, record); } : null });
    if (!blocking.length) return;
    element(section, "h4", "orbit-board-subheading", "Blocking");
    sortableList(this.plugin, section, { rows: blocking.map(task => taskListRow(task, task.id, open(task.id))), focusKey: "blocking", run });
  }

  renderLinkedMentions(record, snapshot, writable, native, relations = taskRelations(snapshot)) {
    const section = this.mentions, ids = Array.isArray(record.values.mentions) ? record.values.mentions : [];
    section.hidden = native || !record.source?.personal || !ids.length;
    if (section.hidden) return;
    const editable = writable && !record.conflicts?.mentions;
    const header = element(section, "div", "orbit-board-section-header");
    element(header, "h3", "orbit-ui-modal-section-title", "Linked mentions");
    element(header, "span", "orbit-ui-count", ids.length);
    const rows = ids.map(id => {
      const mention = relations.byId.get(id);
      if (!mention) return { id, icon: "at-sign", title: t("Unavailable mention"), unavailable: true, hint: t("The mention was edited away or its note is gone.") };
      const path = mention.source?.path || mention.values.note || "", trail = [fileName(path), ...breadcrumb(mention)].filter(Boolean).map(friendly).join(" › ");
      return { id, icon: "at-sign", title: plainTitleOf(mention), meta: trail, people: assigneesOf(mention), hint: t("Open source"), openLabel: "Open source",
        onOpen: async () => {
          const api = this.plugin.provider();
          if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
          await api.workspace.openSource(id);
          this.close();
        } };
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

  renderProperties(record, snapshot, writable, native, relations = taskRelations(snapshot)) {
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
    row("priority", "Priority", editable ? picker("priority", PRIORITY_ORDER.map(id => [id, titleCase(id)]), value.priority || "none", false)
      : cell => text(cell, t(titleCase(value.priority || "none")), !PRIORITY_TONES[value.priority]));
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
    const find = id => relations.byId.get(id) || { id };
    const links = (cell, records) => {
      for (const item of records) {
        const link = kit.button(cell, { label: item.values ? plainTitleOf(item) : t("Unavailable task"), variant: "quiet", disabled: !item.values,
          onClick: () => { void this.attempt("Task details", async () => { await this.plugin.openTask(item.id); this.close(); }); } });
        link.classList.add("orbit-board-relation");
        if (item.values) { const status = statusChip(item); chip(link, status.text, status.tone, true); }
      }
    };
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
    const linked = linkedDecisions(snapshot, record);
    row("decisionId", linked.length > 1 ? "Linked decisions" : "Linked decision", cell => {
      const box = linked.length > 1 ? element(cell, "div", "orbit-board-prop-stack") : cell;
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
    const admin = adminState(this.app || this.plugin.app), ownTask = value.owner === snapshot.actor, ownerEdits = editable && (ownTask || admin.admin);
    if (ownerEdits) row("permission", "Permissions", picker("permission", PERMISSIONS.map(id => [id, PERMISSION_LABELS[id]]), value.permission || "team", false));
    else if (value.permission && value.permission !== "team") row("permission", "Permissions", cell => text(cell, fieldValue("permission", value.permission)));
    if (value.owner) row("owner", "Owner", cell => { personChip(this.plugin, cell, value.owner, null); });
  }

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

  renderFooter(record, snapshot, writable, native, relations = taskRelations(snapshot)) {
    if (taskLocation(record) && !(taskLocation(record) === "note" && deletedDocument(this.app, record.values.note))) kitButton(this.footerStart, "Open source", () => { void this.attempt("Open source", async () => { await openTaskLocation(this.plugin, record); this.close(); }); }, { icon: "file-text" });
    if (record.source?.path || record.values.note) {
      const link = kitButton(this.footerStart, "Copy link", () => { void this.attempt("Copy link", () => this.copyLink(record, link), link); }, { icon: "link", mods: ["quiet"] });
    }
    if (native) {
      const created = relations.converted.get(record.id);
      const linked = !created && relations.holders.get(record.id);
      if (created || linked) {
        this.primary = kitButton(this.footerEnd, created ? "Open the created task" : "Open the linked task", () => { void this.attempt("Open task", async () => { await this.plugin.openTask((created || linked).id); this.close(); }); }, { icon: "circle-check", mods: ["primary"] });
        return;
      }
      const link = kitButton(this.footerEnd, "Link to task", () => { void this.attempt("Link to task", () => this.plugin.linkMention(record), link); }, { icon: "link" });
      link.disabled = !snapshot.canWrite;
      const promote = this.primary = kitButton(this.footerEnd, "Create personal task", () => { void this.attempt("Create personal task", () => this.plugin.promote(record), promote); }, { icon: "list-plus", mods: ["primary"] });
      promote.disabled = !snapshot.canWrite || conversionPending(this.plugin, record.id);
      return;
    }
    const edit = this.primary = kitButton(this.footerEnd, conflicted(record) ? "Resolve conflicts" : "Edit", () => new TaskEditorModal(this.plugin, record).open(), { icon: "pencil", mods: ["primary"] });
    edit.disabled = !snapshot.canWrite || !canWriteTask(record, snapshot.actor, true);
  }

  async copyLink(record, control) {
    const path = record.source?.path || record.values.note;
    const file = this.app.vault?.getAbstractFileByPath?.(path), subpath = record.source?.blockId ? `#^${record.source.blockId}` : "";
    const alias = taskTitle(record).replace(/[[\]|#^]/g, " ").replace(/\s+/g, " ").trim();
    const link = file && typeof this.app.fileManager?.generateMarkdownLink === "function" ? this.app.fileManager.generateMarkdownLink(file, "", subpath, alias)
      : `[[${path.replace(/\.md$/i, "")}${subpath}|${alias}]]`;
    const clipboard = [this.contentEl?.ownerDocument?.defaultView?.navigator, globalThis.navigator].map(navigator => navigator?.clipboard).find(item => typeof item?.writeText === "function");
    if (!clipboard) throw new Error("Clipboard access is unavailable.");
    await clipboard.writeText(link);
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

  async loadActivity() {
    if (this.activityLoaded) return;
    this.activityLoaded = true;
    const { skeleton, runBusy } = require("../../orbit-core/ui/loading");
    const generation = this.activityGeneration = (this.activityGeneration || 0) + 1, list = this.activityEl;
    const current = () => !this.disposed && generation === this.activityGeneration && list === this.activityEl;
    list.replaceChildren();
    skeleton(list, { shape: "text", count: 2 });
    try {
      await runBusy(null, () => renderActivity(this.plugin, this.app, this.id, list, current), { deadlineMs: ACTIVITY_DEADLINE_MS });
    } catch {
      if (!current()) return;
      this.activityGeneration += 1;
      this.activityLoaded = false;
      list.replaceChildren();
      element(list, "p", "orbit-ui-field-help", "The history took too long to load.");
      kitButton(list, "Retry", () => { void this.loadActivity(); }, { icon: "rotate-cw", mods: ["quiet", "small"] }).dataset.action = "retry-history";
    }
  }
}

function announce(plugin, text, tone = "success", action = null) {
  const shown = view => { const root = view?.contentEl; return Boolean(root?.isConnected && (typeof root.isShown === "function" ? root.isShown() : root.offsetParent !== null)); };
  const view = (plugin.app.workspace?.getLeavesOfType?.(VIEW_TYPE) || []).map(leaf => leaf.view).find(item => typeof item?.showStatus === "function" && shown(item));
  if (!view) { new Notice(text); return; }
  view.showStatus(text, tone, action);
}
function announceCreated(plugin, task) {
  const title = plainTitleOf(task);
  announce(plugin, t("Created task “{title}”", { title: title.length > 40 ? `${title.slice(0, 39)}…` : title }), "success", { label: t("Open details"), run: () => plugin.openTask(task.id) });
}

function openConvertTask(plugin, record) {
  const tracked = taskRelations(plugin.snapshot()).converted.get(record.id);
  if (tracked) return Promise.resolve(tracked);
  const open = conversionsOf(plugin), pending = open.get(record.id);
  if (pending) return pending;
  const conversion = {};
  conversion.promise = new Promise((resolve, reject) => { conversion.resolve = resolve; conversion.reject = reject; });
  open.set(record.id, conversion.promise);
  const finish = () => { if (open.get(record.id) === conversion.promise) open.delete(record.id); };
  const defaults = { title: record.values.title || "", assignees: [...(record.assignees || [])], assignee: record.assignees?.[0] || "", priority: record.values.priority || "none", status: "todo" };
  const done = task => {
    finish();
    if (task) announceCreated(plugin, task);
    conversion.resolve(task);
    plugin.notify?.();
  };
  try { new TaskEditorModal(plugin, null, defaults, { convert: record, done }).open(); }
  catch (error) { finish(); conversion.reject(error); }
  return conversion.promise;
}
module.exports = { TaskEditorModal, TaskDetailModal, openConvertTask, taskRelations, ACTIVITY_DEADLINE_MS };
