"use strict";

const { Component, Notice } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { PERMISSIONS } = require("../../orbit-collab-core/permissions");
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
  pickAssignees, commentsApi, commentsPlaceholder, localDay, options, collator, followTasks, chip, memberLabelMap,
  sortableList, compareTasks, between, rank, adminState, MENTION_KINDS, documentLinks, noteName, relatedTasks,
  holdsRelated, draftTasks, relationRefuser, addRelation, removeRelation, plainTitleOf, taskIndexOf, memberTaskNotePath,
  docPolicyOf, noteAccessRefusal, assertNoteAccess, taskCreateTargetPath, relatedLinkState, isQuarantinedTask,
} = require("./ui");
const { BoardModal, kitButton, kitField } = require("./modals");
const { breadcrumb, fileName } = require("./mentions-panel");
const { deletedDocument } = require("../../orbit-core/collab/notification-links");
const documentState = () => require("../../orbit-core/collab/document-state");
const { coldRecord, retryCold, linkedDecisions, decisionState } = require("./decisions-panel");
const { renderActivity } = require("./task-activity");

const ACTIVITY_DEADLINE_MS = 15000;
const PRIORITY_ORDER = ["none", "urgent", "high", "medium", "low"];
const CONVERT_FIELDS = new Set(["title", "description", "status", "assignee", "priority", "due", "labels", "project", "cycle"]);
const INLINE_FIELDS = new Set(["title", "status", "assignee"]);
const MAX_LINKS = 20;
const SAVE_LABELS = {
  status: "Change status", priority: "Change priority", due: "Change due date", links: "Link document", note: "Link document",
  labels: "Change labels", project: "Change project", cycle: "Change cycle", parentId: "Change parent task",
  decisionId: "Change linked decision", blockedBy: "Change prerequisites", permission: "Change permissions", archived: "Change status",
};
const relationsBySnapshot = new WeakMap();
const conversionsByPlugin = new WeakMap();
let panelSerial = 0;

function taskRelations(snapshot) {
  const known = relationsBySnapshot.get(snapshot);
  if (known) return known;
  const tasks = Array.isArray(snapshot?.tasks) ? snapshot.tasks : [];
  const children = new Map();
  const blocking = new Map();
  const converted = new Map();
  const holders = new Map();
  const push = (map, k, v) => (map.get(k) || map.set(k, []).get(k)).push(v);
  for (const task of tasks) {
    const v = task?.values;
    if (!v) continue;
    if (v.parentId && v.parentId !== task.id) push(children, v.parentId, task);
    if (Array.isArray(v.blockedBy)) {
      for (const id of new Set(v.blockedBy)) if (id && id !== task.id) push(blocking, id, task);
    }
    if (!task.source?.managed) continue;
    if (v.sourceId && !converted.has(v.sourceId)) converted.set(v.sourceId, task);
    if (Array.isArray(v.mentions)) {
      for (const id of v.mentions) if (!holders.has(id)) holders.set(id, task);
    }
  }
  const index = taskIndexOf(tasks);
  const rel = { index, byId: index?.byId || new Map(tasks.map(task => [task.id, task])), children, blocking, converted, holders, decisions: null };
  if (snapshot && typeof snapshot === "object") relationsBySnapshot.set(snapshot, rel);
  return rel;
}

function decisionOf(snapshot, rel, id) {
  rel.decisions ||= new Map((snapshot?.decisions || []).map(r => [r.id, r]));
  return rel.decisions.get(id) || null;
}

const conversionsOf = plugin => conversionsByPlugin.get(plugin) || conversionsByPlugin.set(plugin, new Map()).get(plugin);
const conversionPending = (plugin, id) => Boolean(id) && conversionsOf(plugin).has(id);
const inWeek = () => {
  const d = new Date();
  d.setDate(d.getDate() + 7);
  return localDay(d);
};
const realTasks = snapshot => snapshot.tasks.filter(task => !MENTION_KINDS.includes(task.nativeKind));
const usedLabels = snapshot => [...new Set(snapshot.tasks.filter(task => !conflicted(task)).flatMap(task => task.values.labels || []))].sort();
const isInlineTask = record => Boolean(record?.source && !record.source.managed && !record.source.documentTask);
const mergeOrder = (cur, picked, limit = Infinity) => [...cur.filter(id => picked.includes(id)), ...picked.filter(id => !cur.includes(id))].slice(0, limit);
const priorityEntries = () => PRIORITY_ORDER.map(id => [id, titleCase(id)]);

function usedProjects(plugin, snapshot) {
  const root = plugin.prefs?.projectRoot || require("./view-options").projectRootOf();
  const folders = (plugin.app.vault?.getAbstractFileByPath?.(root)?.children || []).filter(c => Array.isArray(c.children)).map(c => c.name);
  return [...new Set([...snapshot.tasks.filter(task => !conflicted(task)).map(task => task.values.project), ...folders].filter(Boolean))].sort(collator().compare);
}

function statusChoices({ inline = false, archivable = true, current = "" } = {}) {
  const ids = inline ? ["todo", "done"] : [...STATUSES, ...(archivable ? ["archived"] : [])];
  if (current && !ids.includes(current)) ids.push(current);
  return ids.map(id => [id, titleCase(id)]);
}

function kitBlock(parent, label, build, { wide = false, className = "", field = "" } = {}) {
  const wrap = element(parent, "div", `orbit-ui-field${wide ? " is-wide" : ""}${className ? ` ${className}` : ""}`);
  if (field) wrap.dataset.field = field;
  const name = element(wrap, "span", "orbit-ui-field-label", label);
  name.id = `orbit-board-field-${++panelSerial}`;
  wrap.setAttribute("role", "group");
  wrap.setAttribute("aria-labelledby", name.id);
  build(wrap);
  return wrap;
}

async function openNoteTab(plugin, path) {
  const file = plugin.app.vault.getAbstractFileByPath(path);
  if (!file || typeof file.extension !== "string") throw new Error("The linked Markdown note does not exist. No file was created.");
  await plugin.app.workspace.getLeaf("tab").openFile(file, { active: false });
}

const taskRow = (record, id) => record ? { ...taskItem(record), chip: statusChip(record) } : { id, title: t("Unavailable task"), chip: { text: t("Unavailable"), tone: "gray" } };
function taskListRow(record, id, open) {
  const row = taskRow(record, id);
  return {
    id, icon: "circle-dot", title: row.title, meta: row.meta, chip: row.chip,
    people: record ? assigneesOf(record) : [], status: record?.values.status || "",
    unavailable: !record, onOpen: open, hint: open ? t("Open details") : "",
  };
}

function documentRow(path, open, info = null) {
  const folder = String(path).split("/").slice(0, -1).join("/");
  const { DOCUMENT_STATE_LOOKS, documentStateLabel } = documentState();
  const look = DOCUMENT_STATE_LOOKS[info?.state];
  if (info?.state === "deleted") {
    return { id: path, icon: look.icon, title: noteName(path), meta: folder ? friendly(folder) : "", chip: { text: t(look.text), tone: look.tone }, unavailable: true, hint: documentStateLabel(info) };
  }
  const row = { id: path, icon: look ? look.icon : "file-text", title: noteName(path), meta: folder ? friendly(folder) : "", hint: friendly(String(path).replace(/\.md$/i, "")), onOpen: open, openLabel: "Open linked note" };
  return look ? { ...row, chip: { text: t(look.text), tone: look.tone }, hint: documentStateLabel(info) } : row;
}

function makeDescriber(snapshot, kind, ends, tasks = snapshot.tasks) {
  const refusal = relationRefuser(snapshot, tasks);
  return task => {
    const [from, to] = ends(task);
    const r = refusal(kind, from, to);
    return r ? { ...taskRow(task), disabled: true, hint: r } : taskRow(task);
  };
}

function pickRelatedTasks(app, plugin, { kind, ends, exclude, selected = [], multiple = false, title, tasks = null, onApply }) {
  const snap = plugin.snapshot();
  pickTasks(app, {
    tasks: realTasks(snap),
    exclude,
    selected,
    multiple,
    title: t(title),
    ...(multiple ? { applyLabel: t("Apply") } : {}),
    describe: makeDescriber(snap, kind, ends, tasks || snap.tasks),
    onApply,
  });
}

function clampMarkdown(app, parent, text, sourcePath, owner, state, className) {
  const clamp = element(parent, "div", `orbit-ui-markdown orbit-ui-clamp ${className}`);
  renderMarkdown(app, clamp, text, sourcePath, owner);
  const longText = String(text || "").length > 360 || String(text || "").split("\n").length > 7;
  let more = null;
  const sync = () => {
    clamp.classList.toggle("is-expanded", !longText || Boolean(state.expanded));
    if (more) {
      more.textContent = t(state.expanded ? "Show less" : "Show more");
      more.setAttribute("aria-expanded", String(Boolean(state.expanded)));
    }
  };
  if (longText) {
    more = kitButton(parent, state.expanded ? "Show less" : "Show more", () => { state.expanded = !state.expanded; sync(); }, { mods: ["quiet", "small"] });
    more.classList.add("orbit-ui-more");
  }
  sync();
  return clamp;
}

function personChip(plugin, parent, login, onClick) {
  const name = login ? memberLabelMap(plugin.snapshot()).get(login) || login : t("Unassigned");
  const node = onClick ? kit.button(parent, { label: name, variant: "quiet", onClick }) : kit.el(parent, "span", "orbit-board-person-chip");
  node.classList.add("orbit-board-person");
  const avatar = plugin.provider()?.renderPerson?.(node, login);
  if (avatar) node.prepend(avatar);
  if (!onClick) kit.el(node, "span", "orbit-board-person-name", name);
  return node;
}

async function guardTaskWrite(plugin, app, id, { resolve = false, check = null } = {}) {
  const api = await plugin.readyProvider(true);
  const current = api.get("task", id);
  if (!current || (!resolve && conflicted(current)) || current.lifecycle) throw new Error("The task changed since it was displayed. Review it and try again.");
  if (isQuarantinedTask(plugin.snapshot(), current)) throw new Error(t("Stored in a quarantined note: {title}", { title: plainTitleOf(current) }));
  if (!canWriteTask(current, api.getActor(), resolve)) throw new Error("You do not have permission to edit this item.");
  if (current.source?.path) await assertNoteAccess(app, api, current.source.path, { action: "edit", doc: docPolicyOf(current) });
  if (check && !check(current)) throw new Error("The task changed since it was displayed. Review it and try again.");
  return { api, current };
}

class TaskEditorModal extends BoardModal {
  constructor(plugin, record = null, defaults = {}, opts = {}) {
    super(plugin);
    this.record = record ? copy(record) : null;
    this.id = record?.id || newId();
    this.defaults = defaults;
    this.options = opts;
    this.candidate = opts.convert ? copy(opts.convert) : null;
    this.done = opts.done || null;
    this.saving = false;
    this.error = "";
  }

  leaveDescription(wrap) {
    const focusable = [...this.modalEl.querySelectorAll("input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex='-1'])")]
      .filter(n => !wrap.contains(n) && n.getClientRects().length > 0);
    const following = wrap.ownerDocument.defaultView?.Node?.DOCUMENT_POSITION_FOLLOWING ?? 4;
    (focusable.find(n => wrap.compareDocumentPosition(n) & following) || this.primary || this.modalEl).focus();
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
    this.editorOwner = new Component();
    this.renderOwner.addChild(this.editorOwner);
    const convert = Boolean(this.candidate);
    const record = this.record;
    this.inline = isInlineTask(record);
    this.mount(convert ? "Convert to task" : record ? (conflicted(record) ? "Resolve task conflicts" : "Edit task") : this.defaults.parentId ? "New subtask" : "New task");
    this.contentEl.classList.add("orbit-board-task-editor");
    const snapshot = this.plugin.snapshot();
    const known = taskRelations(snapshot);
    this.base = copy(record?.values || {});
    this.dueSuggested = !record && !Object.hasOwn(this.defaults, "due");
    const initial = {
      ...copy(DEFAULT_TASK),
      ...(record ? this.base : { assignee: snapshot.actor || "", rank: firstRank(snapshot.tasks), ...(this.dueSuggested ? { due: inWeek() } : {}), ...this.defaults }),
    };
    const parentTask = !record && this.defaults.parentId ? known.byId.get(this.defaults.parentId) : null;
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
    this.initialLinks = [...this.links];
    this.related = [...(record?.values.related || [])];
    this.initialRelated = [...this.related];
    this.incoming = record ? relatedTasks(snapshot, record, known.index).filter(id => !this.related.includes(id)) : [];
    this.children = [];
    this.blockedBy = [...(initial.blockedBy || [])];
    this.live = this.statusLine();
    this.latest = element(this.contentEl, "details", "orbit-board-latest");
    element(this.latest, "summary", "", "Latest saved values (your inputs below are not replaced)");
    this.latestBody = element(this.latest, "dl", "orbit-ui-props");
    const reload = this.reload = kitButton(this.contentEl, "Replace inputs with latest", () => {
      void this.attempt("Replace inputs with latest", async () => {
        const latest = taskRelations(this.plugin.snapshot()).byId.get(this.id);
        if (!latest) throw new Error("This task is no longer available.");
        if (!this.disposed) {
          this.record = copy(latest);
          this.render();
        }
      }, reload);
    }, { icon: "refresh-cw", mods: ["small"], title: "Explicitly discard this editor's unsaved inputs and load the latest saved task" });
    reload.classList.add("orbit-board-reload");
    if (convert) {
      this.quote = element(this.contentEl, "section", "orbit-board-convert-quote");
      this.renderQuote();
    }
    const form = this.form = element(this.contentEl, "form", "orbit-board-form");
    const editable = this.editable = snapshot.canWrite && (!record || canWriteTask(record, snapshot.actor, true));
    const main = element(form, "div", "orbit-board-editor-main");
    const titleWrap = element(main, "label", "orbit-board-editor-title");
    titleWrap.dataset.field = "title";
    element(titleWrap, "span", "orbit-ui-sr", "Title");
    const title = input(titleWrap, "text", initial.title);
    title.required = true;
    title.placeholder = t("Task title");
    title.setAttribute("aria-label", t("Task title"));
    title.addEventListener("input", () => this.touch("title"));
    this.field("title", () => title.value, v => { title.value = v ?? ""; }, title);
    if (this.supports("description")) {
      const wrap = this.wraps.description = element(main, "div", "orbit-board-editor-description");
      wrap.dataset.field = "description";
      element(wrap, "span", "orbit-ui-sr", "Description");
      const editor = createLiveEditor(this.app, wrap, {
        owner: this.editorOwner, value: initial.description || "", placeholder: t("Add a description… Markdown and LaTeX are supported."),
        sourcePath: () => record?.source?.path || this.candidate?.source?.path || "", className: "orbit-board-description-editor", maxHeight: "360px", minHeight: "5.5em",
        onChange: () => this.touch("description"), onSubmit: () => this.primary?.click(), onEscape: () => this.leaveDescription(wrap),
      });
      this.field("description", () => editor.getValue(), v => editor.setValue(v ?? ""), editor.el);
      this.descriptionEditor = editor;
    } else {
      this.field("description", () => initial.description || "", () => {});
    }
    let grid = element(form, "div", "orbit-ui-form-grid orbit-board-editor-grid");
    const status = this.statusControl = kitField(grid, "Status", wrap => select(wrap, statusChoices({ inline: this.inline, archivable: !convert && !this.inline }), this.archivedValue ? "archived" : this.statusValue), { field: "status" });
    status.classList.add("dropdown");
    status.addEventListener("change", () => {
      if (status.value === "archived") {
        this.archivedValue = true;
        this.touch("archived");
      } else {
        this.archivedValue = false;
        this.statusValue = status.value;
        this.touch("status");
        this.touch("archived");
      }
      this.updateDestination();
      this.dueField?.refresh?.();
    });
    this.wraps.status = status.parentNode;
    const showStatus = () => { status.value = this.archivedValue && this.supports("archived") ? "archived" : this.statusValue; };
    this.field("status", () => this.statusValue, v => { this.statusValue = v || "todo"; showStatus(); }, status);
    this.field("archived", () => this.archivedValue, v => { this.archivedValue = Boolean(v); showStatus(); });
    this.wraps.assignee = kitBlock(grid, "Assigned to", wrap => {
      const avatars = element(element(wrap, "div", "orbit-board-editor-people"), "span", "orbit-board-people");
      const renderPeople = () => {
        avatars.replaceChildren();
        const choose = () => {
          const cur = this.plugin.provider();
          const pick = record && !record.source ? cur?.pickMember : cur?.pickMembers;
          if (typeof pick !== "function") {
            void this.attempt("Assigned to", () => this.plugin.readyProvider(true));
            return;
          }
          const chosen = sel => {
            this.selectedAssignees = sel;
            renderPeople();
            this.updateDestination();
            this.touch("assignee");
          };
          if (record && !record.source) pick.call(cur, login => chosen(login ? [login] : []), true);
          else pick.call(cur, this.selectedAssignees, chosen);
        };
        for (const id of this.selectedAssignees.length ? this.selectedAssignees : [""]) personChip(this.plugin, avatars, id, editable ? choose : null);
      };
      renderPeople();
      this.renderAssignees = renderPeople;
    }, { field: "assignee" });
    this.field("assignee", () => this.selectedAssignees[0] || "", v => { this.selectedAssignees = v ? [v] : []; this.renderAssignees?.(); this.updateDestination(); });
    if (this.supports("priority")) {
      const priority = kitField(grid, "Priority", wrap => select(wrap, priorityEntries(), initial.priority || "none"), { field: "priority" });
      priority.classList.add("dropdown");
      priority.addEventListener("change", () => this.touch("priority"));
      this.field("priority", () => priority.value, v => options(priority, priorityEntries(), v || "none"), priority);
    } else {
      this.field("priority", () => initial.priority || "none", () => {});
    }
    if (this.supports("due")) {
      kitBlock(grid, "Due date", wrap => {
        this.dueField = dateField(wrap, {
          value: initial.due, label: t("Due date"), placeholder: t("Set due date"),
          onChange: () => { this.confirmDue(); this.touch("due"); },
          overdue: d => d < localDay() && this.statusValue !== "done" && this.statusValue !== "canceled",
        });
      }, { field: "due" });
      this.field("due", () => this.dueField.value, v => { this.dueField.value = v ?? ""; }, this.dueField);
      if (this.dueSuggested) {
        this.dueField.dataset.suggested = "true";
        const hint = this.dueHint = element(this.dueField.parentNode, "span", "orbit-board-due-hint");
        element(hint, "span", "orbit-ui-dot");
        element(hint, "span", "", "Due in one week by default; change it if needed.");
        this.dueField.addEventListener("click", () => this.confirmDue());
      }
    } else {
      this.field("due", () => initial.due || "", () => {});
    }
    this.singleDoc = Boolean(record && !record.source?.personal);
    if (this.supports("links")) {
      this.wraps.links = kitBlock(grid, "Related documents", wrap => { this.docsBox = element(wrap, "div", "orbit-board-editor-docs"); }, { wide: true, field: "links" });
      this.renderDocs();
    }
    this.field("note", () => this.singleDoc && this.supports("links") ? this.links[0] || "" : initial.note || "", v => {
      if (this.singleDoc) { this.links = v ? [v] : []; this.renderDocs(); }
    });
    this.destination = element(form, "p", "orbit-board-destination");
    const relations = element(form, "section", "orbit-ui-section orbit-board-relations");
    relations.dataset.field = "relations";
    element(element(relations, "div", "orbit-ui-section-header"), "span", "orbit-ui-section-title", "Relations");
    const relGrid = element(relations, "div", "orbit-ui-form-grid orbit-board-editor-relations");
    if (this.supports("parentId")) {
      this.parentValue = initial.parentId || "";
      this.wraps.parentId = kitBlock(relGrid, "Parent task", wrap => { this.parentBox = wrap; }, { field: "parentId" });
      this.renderParent();
    }
    this.field("parentId", () => this.supports("parentId") ? this.parentValue : initial.parentId || "", v => { this.parentValue = v || ""; this.renderParent(); });
    if (this.supports("children")) {
      kitBlock(relGrid, "Subtasks", wrap => { this.childrenBox = wrap; }, { wide: true, field: "children" });
      this.renderChildren();
    }
    if (this.supports("related")) {
      kitBlock(relGrid, "Related tasks", wrap => { this.relatedBox = wrap; }, { wide: true, field: "related" });
      this.renderRelated();
    }
    if (this.supports("blockedBy")) {
      this.wraps.blockedBy = kitBlock(relGrid, "Blocked by", wrap => { this.blockedBox = wrap; }, { wide: true, field: "blockedBy" });
      this.renderBlocked();
    }
    this.field("blockedBy", () => [...this.blockedBy], v => { this.blockedBy = [...(v || [])]; this.renderBlocked(); });
    relations.hidden = !relGrid.children.length;
    const more = element(form, "details", "orbit-ui-section orbit-board-more");
    more.dataset.field = "more";
    const moreSummary = element(more, "summary", "orbit-ui-section-header");
    element(moreSummary, "span", "orbit-ui-section-title", "More fields");
    const moreHint = element(moreSummary, "span", "orbit-board-more-hint");
    grid = element(more, "div", "orbit-ui-form-grid orbit-board-editor-more");
    const showPerm = this.supports("permission") && (!record || record.values.owner === snapshot.actor || adminState(this.app || this.plugin.app).admin);
    const hasMore = ["labels", "project", "cycle", "decisionId"].some(f => this.supports(f)) || showPerm;
    more.hidden = !hasMore;
    const moreValues = { labels: [...(initial.labels || [])], project: initial.project || "", cycle: initial.cycle || "" };
    this.decisionValue = initial.decisionId || "";
    this.field("labels", () => moreValues.labels, v => { moreValues.labels = [...(v || [])]; });
    this.field("project", () => moreValues.project, v => { moreValues.project = v ?? ""; });
    this.field("cycle", () => moreValues.cycle, v => { moreValues.cycle = v ?? ""; });
    this.field("decisionId", () => this.supports("decisionId") ? this.decisionValue : initial.decisionId || "", v => { this.decisionValue = v || ""; this.renderDecision(); });
    let permWrap = null;
    if (showPerm) {
      const perm = kitField(grid, "Permissions", wrap => { permWrap = wrap; return select(wrap, PERMISSIONS.map(id => [id, PERMISSION_LABELS[id]]), initial.permission || "team"); }, { field: "permission" });
      perm.classList.add("dropdown");
      perm.title = t("Local collaboration rules, not a repository access control.");
      perm.addEventListener("change", () => this.touch("permission"));
      this.field("permission", () => perm.value, v => options(perm, PERMISSIONS.map(id => [id, PERMISSION_LABELS[id]]), v || "team"), perm);
    } else {
      this.field("permission", () => initial.permission || "team");
    }
    this.field("rank", () => this.rankValue, v => { this.rankValue = v; });
    let moreBuilt = false;
    const buildMore = () => {
      if (moreBuilt || !hasMore) return;
      moreBuilt = true;
      const mountCtrl = (field, label, wide, make, setVal) => {
        if (!this.supports(field)) return;
        kitBlock(grid, label, wrap => {
          const el = make(wrap);
          if (this.locked && "disabled" in el) el.disabled = true;
          this.field(field, () => el.value, v => setVal(el, v), el);
        }, { wide, field });
      };
      mountCtrl("labels", "Labels", true,
        wrap => tokenField(wrap, { value: moreValues.labels, suggestions: () => usedLabels(this.plugin.snapshot()), placeholder: t("Add a label…"), label: t("Labels"), onChange: () => this.touch("labels") }),
        (el, v) => { moreValues.labels = [...(v || [])]; el.value = v || []; });
      mountCtrl("project", "Project", false,
        wrap => comboField(wrap, { value: moreValues.project, options: () => usedProjects(this.plugin, this.plugin.snapshot()), placeholder: t("Choose a project"), label: t("Project"), createLabel: "New project “{name}”", onChange: () => this.touch("project") }),
        (el, v) => { moreValues.project = v ?? ""; el.value = v ?? ""; });
      mountCtrl("cycle", "Cycle", false,
        wrap => frequencyField(wrap, { value: moreValues.cycle, label: t("Cycle"), onChange: () => this.touch("cycle") }),
        (el, v) => { moreValues.cycle = v ?? ""; el.value = v ?? ""; });
      if (this.supports("decisionId")) {
        this.wraps.decisionId = kitBlock(grid, "Linked decision", wrap => { this.decisionBox = wrap; }, { field: "decisionId" });
        this.renderDecision();
      }
      if (permWrap) grid.appendChild(permWrap);
    };
    more.addEventListener("toggle", () => { if (more.open) buildMore(); });
    moreHint.textContent = ["labels", "project", "cycle", "decisionId"]
      .filter(f => this.supports(f) && [].concat(initial[f] || []).length)
      .map(fieldLabel)
      .join(t(", "));
    if (record?.source?.documentTask) element(form, "p", "orbit-ui-field-help orbit-board-editor-note", "Document tasks edit frontmatter only. Review status and original prose are preserved.");
    else if (this.inline) element(form, "p", "orbit-ui-field-help orbit-board-editor-note", "Inline tasks keep their original Markdown: title, completion and people change here; open the source for the rest.");
    if (!editable) this.lock();
    this.initialControls = Object.fromEntries(TASK_FIELDS.map(f => [f, copy(this.rawField(f) ?? null)]));
    const conflictKeys = Object.keys(this.conflictBase);
    this.unsupported = conflictKeys.filter(k => !TASK_FIELDS.includes(k));
    more.open = conflictKeys.some(k => !["title", "description", "status", "assignee", "priority", "due", "archived", "note"].includes(k));
    if (more.open) buildMore();
    if (conflictKeys.length) {
      const region = element(form, "section", "orbit-ui-modal-section orbit-board-resolution");
      element(region, "h3", "orbit-ui-modal-section-title", "Choose every conflicting field explicitly");
      element(region, "p", "orbit-ui-field-help", "Pick a recorded version or confirm your edited value. All versions remain in history.");
      renderConflicts(region, record, snapshot);
      const choices = element(region, "div", "orbit-ui-form-grid");
      for (const f of conflictKeys.filter(k => TASK_FIELDS.includes(k))) {
        const cands = this.conflictBase[f];
        const pick = kitField(choices, fieldLabel(f), wrap => select(wrap, [
          ["", "Choose a resolution…"],
          ...cands.map((c, i) => [String(i), `@${c.actor} · ${short(fieldValue(f, c.value, snapshot), 80)}`]),
          ["edited", "Use my edited value above"],
        ], ""), { field: `resolve-${f}` });
        pick.required = true;
        pick.addEventListener("change", () => {
          if (pick.value && pick.value !== "edited") {
            this.resolving = true;
            try { this.setField(f, cands[Number(pick.value)].value); } finally { this.resolving = false; }
          }
        });
        this.resolutions[f] = pick;
      }
    }
    this.updateDestination();
    const { end } = this.footer(form);
    kitButton(end, "Cancel", () => this.close(), { mods: ["quiet"] });
    this.save = this.primary = kitButton(end, conflictKeys.length ? "Resolve and save" : record ? "Save" : "Create task", null, { mods: ["primary"] });
    this.save.type = "submit";
    form.addEventListener("submit", e => {
      e.preventDefault();
      if (!this.saving) void this.attempt(convert ? "Convert to task" : "Save task", () => convert ? this.convert() : this.submit(), this.save);
    });
    this.updateLive();
    title.focus();
  }

  field(name, get, set, el = null) { this.fields[name] = { get, set, el }; }
  rawField(f) { return this.fields[f]?.get(); }
  setField(f, v) { this.fields[f]?.set(v); }
  touch(f) { if (!this.resolving && this.resolutions?.[f]?.value) this.resolutions[f].value = "edited"; }

  lock() {
    for (const { el } of Object.values(this.fields)) if (el && "disabled" in el) el.disabled = true;
    this.locked = true;
    for (const fn of [this.renderDocs, this.renderParent, this.renderDecision, this.renderBlocked, this.renderRelated, this.renderChildren]) fn.call(this);
  }

  clearBox(box) {
    for (const c of [...box.children]) if (!c.classList.contains("orbit-ui-field-label")) c.remove();
  }

  draftRelations() {
    const values = { parentId: this.parentValue ?? this.base.parentId ?? "", blockedBy: [...(this.blockedBy || [])], related: [...(this.related || [])] };
    return draftTasks(this.plugin.snapshot().tasks, { id: this.id, values }, (this.children || []).filter(c => c.id).map(c => c.id));
  }

  renderDocs() {
    if (!this.docsBox) return;
    this.docsBox.replaceChildren();
    const single = this.singleDoc;
    const max = single ? 1 : MAX_LINKS;
    const states = documentState().documentStates(this.app);
    sortableList(this.plugin, this.docsBox, {
      rows: this.links.map(p => {
        const info = states.stateOf(p);
        return documentRow(p, () => openNoteTab(this.plugin, info.state === "archived" && info.path ? info.path : p), info);
      }),
      focusKey: "editor-doc", removeLabel: "Unlink document", run: (l, a, c) => this.attempt(l, a, c),
      onMove: this.locked || single ? null : order => { this.links = order; this.touch("note"); this.renderDocs(); },
      onRemove: this.locked ? null : p => { this.links = this.links.filter(l => l !== p); this.touch("note"); this.renderDocs(); },
    });
    if (this.locked || this.links.length >= max) return;
    kitButton(this.docsBox, "Link document", () => {
      pickNotes(this.app, {
        exclude: [...this.links, this.record?.source?.path || this.candidate?.source?.path].filter(Boolean),
        max: max - this.links.length,
        note: single ? t("This task links one document; tasks in member task notes link several.") : "",
        onApply: paths => { this.links = [...this.links, ...paths].slice(0, max); this.touch("note"); this.renderDocs(); },
      });
    }, { icon: "plus", mods: ["quiet", "small"] });
  }

  renderParent() {
    if (!this.parentBox) return;
    this.clearBox(this.parentBox);
    const snap = this.plugin.snapshot();
    const val = this.parentValue;
    if (val) {
      const row = taskRow(taskRelations(snap).byId.get(val), val);
      chipList(this.parentBox, {
        items: [{ id: val, label: row.title, title: row.meta, icon: "list-tree" }],
        disabled: this.locked,
        onRemove: () => { this.parentValue = ""; this.touch("parentId"); this.renderParent(); this.updateDestination(); },
      });
    }
    if (this.locked) {
      if (!val) element(this.parentBox, "span", "orbit-board-prop-empty", "None");
      return;
    }
    kitButton(this.parentBox, val ? "Change" : "Choose parent task", () => {
      pickRelatedTasks(this.app, this.plugin, {
        kind: "parent", ends: task => [task.id, this.id], exclude: [this.id], selected: val ? [val] : [],
        title: "Choose parent task", tasks: this.draftRelations(),
        onApply: id => { this.parentValue = id; this.touch("parentId"); this.renderParent(); this.updateDestination(); },
      });
    }, { icon: val ? "" : "plus", mods: ["quiet", "small"] });
  }

  renderChildren() {
    if (!this.childrenBox) return;
    this.clearBox(this.childrenBox);
    const byId = taskRelations(this.plugin.snapshot()).byId;
    const rows = this.children.map((c, i) => c.id ? taskListRow(byId.get(c.id), c.id, null) : { id: `new:${i}`, icon: "plus-circle", title: c.title, meta: t("New subtask") });
    sortableList(this.plugin, this.childrenBox, {
      rows, focusKey: "editor-child", removeLabel: "Remove subtask", empty: this.locked ? t("None") : "",
      run: (l, a, c) => this.attempt(l, a, c),
      onRemove: this.locked ? null : id => { this.children = this.children.filter((c, i) => (c.id || `new:${i}`) !== id); this.renderChildren(); },
    });
    if (this.locked) return;
    const line = element(this.childrenBox, "div", "orbit-board-new-child");
    const title = input(line, "text", "");
    title.placeholder = t("New subtask title");
    title.setAttribute("aria-label", t("New subtask title"));
    const add = () => {
      const text = title.value.trim();
      if (!text) return;
      this.children = [...this.children, { title: text.slice(0, 300) }];
      this.renderChildren();
      this.childrenBox.querySelector?.(".orbit-board-new-child input")?.focus?.();
    };
    title.addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        add();
      }
    });
    const adder = kitButton(line, "Add", add, { icon: "plus", mods: ["quiet", "small"] });
    const ready = () => { adder.disabled = !title.value.trim(); };
    title.addEventListener("input", ready);
    ready();
    kitButton(this.childrenBox, "Choose subtasks", () => {
      const chosen = this.children.filter(c => c.id).map(c => c.id);
      pickRelatedTasks(this.app, this.plugin, {
        kind: "parent", ends: task => [this.id, task.id], exclude: [this.id], selected: chosen, multiple: true,
        title: "Choose subtasks", tasks: this.draftRelations(),
        onApply: ids => {
          this.children = [...this.children.filter(c => !c.id || ids.includes(c.id)), ...ids.filter(id => !chosen.includes(id)).map(id => ({ id }))];
          this.renderChildren();
        },
      });
    }, { icon: "plus", mods: ["quiet", "small"] }).dataset.focusKey = "editor-children-add";
  }

  renderRelated() {
    if (!this.relatedBox) return;
    this.clearBox(this.relatedBox);
    const snap = this.plugin.snapshot();
    const byId = taskRelations(snap).byId;
    const api = this.plugin.provider?.() || null;
    const cur = this.id ? byId.get(this.id) : null;
    const draftRec = { ...(cur || { id: this.id }), values: { ...cur?.values, related: this.related } };
    const quarantined = Boolean(cur && isQuarantinedTask(snap, cur));
    const accessRefusal = cur?.source?.path ? noteAccessRefusal(this.app, api, cur.source.path, { action: "edit", actor: snap.actor, doc: docPolicyOf(cur) }) : null;
    const locked = this.locked || quarantined || Boolean(accessRefusal) || Boolean(cur && !canWriteTask(cur, snap.actor, true, api, this.app));
    const reason = accessRefusal?.text || (quarantined ? t("Stored in a quarantined note: {title}", { title: plainTitleOf(cur) }) : "");
    const ownRows = this.related.map(id => {
      const row = taskListRow(byId.get(id), id, null);
      return locked ? { ...row, removeDisabled: true, ...(reason ? { removeHint: reason, hint: row.hint || reason } : {}) } : row;
    });
    const inRows = this.incoming.filter(id => !this.related.includes(id)).map(id => {
      const link = relatedLinkState(snap, this.plugin, draftRec, id);
      const row = taskListRow(byId.get(id), id, null);
      return !link.canRemove
        ? { ...row, removable: true, removeDisabled: true, removeHint: link.reason, hint: link.reason }
        : { ...row, removable: false, hint: t("Stored on the other task: remove it there.") };
    });
    sortableList(this.plugin, this.relatedBox, {
      rows: [...ownRows, ...inRows], focusKey: "editor-related", removeLabel: "Remove related task",
      empty: locked ? t("None") : "", run: (l, a, c) => this.attempt(l, a, c),
      onRemove: locked ? null : id => { this.related = this.related.filter(item => item !== id); this.touch("related"); this.renderRelated(); },
    });
    if (this.locked) return;
    kitButton(this.relatedBox, "Add related tasks", () => {
      pickRelatedTasks(this.app, this.plugin, {
        kind: "related", ends: task => [this.id, task.id], exclude: [this.id, ...this.incoming], selected: this.related, multiple: true,
        title: "Related tasks", tasks: this.draftRelations(),
        onApply: ids => { this.related = mergeOrder(this.related, ids, 100); this.touch("related"); this.renderRelated(); },
      });
    }, { icon: "plus", mods: ["quiet", "small"] }).dataset.focusKey = "editor-related-add";
  }

  renderDecision() {
    if (!this.decisionBox) return;
    this.clearBox(this.decisionBox);
    const snap = this.plugin.snapshot();
    const val = this.decisionValue;
    const state = this.decisionShown = this.decisionLoadState(snap);
    if (val) {
      const dec = state === "here" ? decisionOf(snap, taskRelations(snap), val) : null;
      const label = dec ? plainTitleOf(dec) : t(state === "error" ? "Could not load this decision" : state === "loading" ? "Loading decision" : "Unavailable decision");
      chipList(this.decisionBox, {
        items: [{ id: val, label, icon: "vote" }], disabled: this.locked,
        onRemove: () => { this.decisionValue = ""; this.touch("decisionId"); this.renderDecision(); },
      });
      if (state === "error" && !this.locked) {
        kitButton(this.decisionBox, "Retry", () => retryCold(this.plugin, "decision", val), { mods: ["quiet", "small"] }).dataset.focusKey = "editor-decision-retry";
      }
    }
    if (this.locked) {
      if (!val) element(this.decisionBox, "span", "orbit-board-prop-empty", "None");
      return;
    }
    kitButton(this.decisionBox, val ? "Change" : "Link decision", () => pickDecision(this.app, {
      decisions: this.plugin.snapshot().decisions, selected: val,
      onApply: id => { this.decisionValue = id; this.touch("decisionId"); this.renderDecision(); },
    }), { icon: val ? "" : "vote", mods: ["quiet", "small"] });
  }

  decisionLoadState(snapshot) {
    if (!this.decisionValue) return "";
    if (decisionOf(snapshot, taskRelations(snapshot), this.decisionValue)) return "here";
    const cold = coldRecord(this.plugin, "decision", this.decisionValue);
    return cold?.error ? "error" : cold?.loading ? "loading" : "missing";
  }

  renderBlocked() {
    if (!this.blockedBox) return;
    this.clearBox(this.blockedBox);
    const byId = taskRelations(this.plugin.snapshot()).byId;
    sortableList(this.plugin, this.blockedBox, {
      rows: this.blockedBy.map(id => taskListRow(byId.get(id), id, null)), empty: this.locked ? t("None") : "",
      focusKey: "editor-blocked", removeLabel: "Remove prerequisite", run: (l, a, c) => this.attempt(l, a, c),
      onMove: this.locked ? null : order => { this.blockedBy = order; this.touch("blockedBy"); this.renderBlocked(); },
      onRemove: this.locked ? null : id => { this.blockedBy = this.blockedBy.filter(i => i !== id); this.touch("blockedBy"); this.renderBlocked(); },
    });
    if (this.locked) return;
    kitButton(this.blockedBox, "Add prerequisites", () => {
      pickRelatedTasks(this.app, this.plugin, {
        kind: "blocks", ends: task => [task.id, this.id], exclude: [this.id], selected: this.blockedBy, multiple: true,
        title: "Blocked by", tasks: this.draftRelations(),
        onApply: ids => { this.blockedBy = mergeOrder(this.blockedBy, ids); this.touch("blockedBy"); this.renderBlocked(); },
      });
    }, { icon: "plus", mods: ["quiet", "small"] }).dataset.focusKey = "editor-blocked-add";
  }

  confirmDue() {
    if (!this.dueSuggested) return;
    this.dueSuggested = false;
    this.dueHint?.remove();
    this.dueHint = null;
    if (this.dueField) delete this.dueField.dataset.suggested;
  }

  renderSourceLink() {
    const rec = this.candidate;
    const path = rec.source?.path || rec.values.note || "";
    const from = element(this.hero, "p", "orbit-ui-meta orbit-board-convert-from");
    element(from, "span", "", "Source:");
    const link = kit.button(from, {
      label: [friendly(fileName(path)), ...breadcrumb(rec)].filter(Boolean).join(" › "),
      variant: "link",
      onClick: () => {
        void this.attempt("Open source", async () => {
          const api = this.plugin.provider();
          if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
          await api.workspace.openSource(rec.id);
          this.close();
        });
      },
    });
    link.classList.add("orbit-ui-meta-plain");
  }

  renderQuote() {
    if (!this.quote) return;
    if (this.quoteOwner) this.renderOwner.removeChild(this.quoteOwner);
    this.quoteOwner = new Component();
    this.renderOwner.addChild(this.quoteOwner);
    this.quoteState ||= { expanded: false };
    this.quote.replaceChildren();
    this.quote.setAttribute("aria-label", t("Source text"));
    clampMarkdown(this.app, this.quote, sourceMarkdown(this.candidate), this.candidate.source?.path, this.quoteOwner, this.quoteState, "orbit-board-convert-quote-body");
  }

  async convert() {
    this.saving = true;
    try {
      const values = {
        title: String(this.rawField("title")).trim(),
        description: this.rawField("description"),
        status: this.statusValue,
        assignees: [...this.selectedAssignees],
        priority: this.rawField("priority"),
        due: this.rawField("due"),
        project: String(this.rawField("project")).trim(),
        cycle: String(this.rawField("cycle")).trim(),
        labels: [...new Set(this.rawField("labels"))],
      };
      if (!values.title) throw new Error("Enter a title.");
      if (!values.description.trim()) delete values.description;
      const notes = [];
      const api = await this.plugin.readyProvider(true);
      const live = api.get("task", this.candidate.id);
      if (!live || conflicted(live)) throw new Error("Source is unavailable.");
      if (typeof api.workspace?.promote !== "function") throw new Error("Update and enable Orbit Identity first.");
      const targetPath = taskCreateTargetPath(this.app, api, this.plugin.snapshot(), values, { candidate: live });
      if (targetPath) await assertNoteAccess(this.app, api, targetPath, { action: "edit" });
      this.created = await api.workspace.promote(this.candidate.id, values, { notes });
      this.plugin.notify();
      if (notes.length && !this.disposed) this.showCreated(notes[0]);
      else this.close();
    } finally {
      this.saving = false;
      if (!this.disposed) this.updateLive();
    }
  }

  showCreated(reason) {
    for (const node of [...this.contentEl.children]) if (node !== this.hero) node.remove();
    const done = element(this.contentEl, "div", "orbit-ui-banner orbit-board-dialog-status");
    done.dataset.tone = "success";
    done.setAttribute("role", "status");
    done.textContent = t("Created task “{title}”", { title: plainTitleOf(this.created) });
    element(this.contentEl, "p", "orbit-board-convert-note").textContent = t(
      "The source was not pinned ({reason}). If its text changes, the task may lose its link to it.",
      { reason: errorText(new Error(reason)).replace(/[。.]+$/u, "") },
    );
    const { end } = this.footer();
    const id = this.created.id;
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
    if (this.record) {
      text = this.record.source?.path && !(this.record.source.managed && !this.record.source.personal) ? t("Saved in {path}", { path: friendly(this.record.source.path) }) : "";
    } else {
      const snap = this.plugin.snapshot();
      const actor = snap.actor || "";
      const status = t(titleCase(this.statusValue || "todo"));
      const login = this.candidate && this.selectedAssignees.includes(actor) ? actor : this.selectedAssignees[0] || actor;
      const parent = !this.selectedAssignees.length && this.parentValue ? taskRelations(snap).byId.get(this.parentValue) : null;
      if (parent?.source?.personal && parent.source.path) text = t("Saved to {path} under “{status}”.", { path: friendly(parent.source.path), status });
      else if (login) text = t("Saved to {path} under “{status}”.", { path: memberTaskNotePath(this.plugin.app, snap, login), status });
    }
    this.destination.textContent = text;
    this.destination.hidden = !text;
    if (this.save) this.updateLive();
  }

  draft() {
    const values = {};
    for (const f of TASK_FIELDS) {
      const res = this.resolutions[f]?.value;
      if (res && res !== "edited") {
        values[f] = copy(this.conflictBase[f][Number(res)].value);
        continue;
      }
      const raw = this.rawField(f);
      if (this.record && Object.prototype.hasOwnProperty.call(this.base, f) && same(raw, this.initialControls[f])) {
        values[f] = copy(this.base[f]);
        continue;
      }
      values[f] = f === "archived" ? Boolean(raw)
        : f === "rank" ? Number(raw)
        : (f === "labels" || f === "blockedBy") ? [...new Set(raw || [])]
        : f === "description" ? String(raw ?? "")
        : String(raw ?? "").trim();
    }
    if ((!this.record || this.record.source) && !same(this.selectedAssignees, this.record?.assignees || [])) values.assignees = [...this.selectedAssignees];
    if (this.supports("links") && (!this.record || this.record.source?.personal) && !same(this.links, this.initialLinks)) values.links = [...this.links];
    if (this.supports("related") && !same(this.related, this.initialRelated)) values.related = [...this.related];
    if (this.supports("children") && this.children.length) values.children = this.children.map(c => c.id ? { id: c.id } : { title: c.title });
    if (!values.title) throw new Error("Enter a title.");
    if (!Number.isFinite(values.rank)) values.rank = this.record ? this.base.rank : firstRank(this.plugin.snapshot().tasks);
    if (values.note && !safeNotePath(values.note)) throw new Error("Use a safe vault-relative Markdown path.");
    return values;
  }

  updateLive() {
    const snap = this.plugin.snapshot();
    const byId = taskRelations(snap).byId;
    const api = this.plugin.provider?.() || null;
    const cur = byId.get(this.id);
    const changed = this.record && (!cur || !same(this.record.heads, cur.heads) || !same(this.base, cur.values) || !same(this.conflictBase, cur.conflicts || {}));
    const live = this.candidate && byId.get(this.candidate.id);
    if (live && !same(live.heads, this.candidate.heads)) {
      this.candidate = copy(live);
      this.renderQuote();
    }
    const missing = Boolean(this.candidate) && snap.available && !live;
    const assignees = [...(this.selectedAssignees || [])];
    const targetPath = cur?.source?.path || (!this.record && api ? taskCreateTargetPath(this.app, api, snap, { assignees, assignee: assignees[0] || "", parentId: String(this.rawField("parentId") || "") }, { candidate: this.candidate }) : "");
    const accessRefusal = targetPath && api ? noteAccessRefusal(this.app, api, targetPath, { action: "edit", actor: snap.actor, ...(cur ? { doc: docPolicyOf(cur) } : {}) }) : null;
    const quarantined = Boolean(cur && isQuarantinedTask(snap, cur));
    const message = this.error
      || (this.unsupported.length ? t("Cannot resolve these fields in this version: {fields}. Update the plugin; no write is allowed.", { fields: this.unsupported.map(fieldLabel).join(", ") })
      : !snap.canWrite ? snap.reason
      : missing ? "Source is unavailable."
      : quarantined ? t("Stored in a quarantined note: {title}", { title: plainTitleOf(cur) })
      : accessRefusal ? accessRefusal.text
      : changed ? "This task changed elsewhere. Your inputs are kept. Review the latest values before saving."
      : conflicted(this.record) ? "Normal edits are blocked until all conflicts are explicitly resolved." : "");
    this.setStatus(this.live, message, this.error ? "error" : "warning");
    if (this.decisionBox && this.decisionLoadState(snap) !== this.decisionShown) this.renderDecision();
    this.latest.hidden = !changed;
    const latestKey = changed ? JSON.stringify([cur?.heads, cur?.values]) : "";
    if (latestKey !== this.latestKey) {
      this.latestKey = latestKey;
      this.latestBody.replaceChildren();
      if (changed && cur) {
        for (const f of TASK_FIELDS) {
          element(this.latestBody, "dt", "", fieldLabel(f));
          element(this.latestBody, "dd", "").textContent = fieldValue(f, cur.values[f], snap);
        }
      } else if (changed) {
        element(this.latestBody, "dd", "", "Task unavailable");
      }
    }
    this.reload.hidden = !changed;
    this.reload.disabled = !snap.available || this.saving;
    this.save.disabled = !snap.canWrite || (cur && !canWriteTask(cur, snap.actor, true, api, this.app)) || quarantined || Boolean(accessRefusal) || this.unsupported.length > 0 || this.saving || missing;
  }

  async submit() {
    this.saving = true;
    try {
      const draft = this.draft();
      const api = await this.plugin.readyProvider(true);
      let patch = draft;
      let resolve = false;
      if (this.record) {
        const cur = followTasks(api, [api.get("task", this.id)].filter(Boolean))[0];
        if (!cur) throw new Error("Task unavailable. Your inputs are kept.");
        if (isQuarantinedTask(this.plugin.snapshot(), cur)) throw new Error(t("Stored in a quarantined note: {title}", { title: plainTitleOf(cur) }));
        if (!canWriteTask(cur, api.getActor(), true)) throw new Error("You do not have permission to edit this item.");
        if (cur.source?.path) await assertNoteAccess(this.app, api, cur.source.path, { action: "edit", doc: docPolicyOf(cur) });
        if (!same(this.conflictBase, cur.conflicts || {})) throw new Error("The conflict state changed. Review and explicitly reload the latest task; your inputs are kept.");
        const conflictKeys = Object.keys(this.conflictBase);
        if (this.unsupported.length) throw new Error("This version cannot resolve all conflicting fields.");
        for (const k of conflictKeys) {
          if (!this.resolutions[k]?.value) throw new Error(t("Choose a resolution for {field}.", { field: fieldLabel(k) }));
        }
        patch = changedFields(this.base, draft);
        for (const k of conflictKeys) patch[k] = draft[k];
        assertUnchanged(this.base, cur.values, Object.keys(patch).filter(k => !conflictKeys.includes(k) && k !== "links" && k !== "assignees"));
        resolve = conflictKeys.length > 0;
        if (this.inline) {
          for (const k of Object.keys(patch)) if (!INLINE_FIELDS.has(k) && k !== "assignees") delete patch[k];
        }
        for (const f of ["parentId", "permission", "archived"]) {
          if (!Object.hasOwn(this.base, f) && same(this.rawField(f), this.initialControls[f])) delete patch[f];
        }
      }
      const targetPath = !this.record ? taskCreateTargetPath(this.app, api, this.plugin.snapshot(), patch) : "";
      if (targetPath) await assertNoteAccess(this.app, api, targetPath, { action: "edit" });
      let result = null;
      try {
        if (Object.keys(patch).length) result = await api.mutate("task", this.id, patch, { resolve, ...(this.record ? { expectedHeads: this.record.heads } : {}) });
      } catch (err) {
        if ((patch.related || patch.children) && /Unsupported native task field/.test(String(err?.message || ""))) {
          throw new Error(t("Update Orbit Identity to save related tasks and subtasks."));
        }
        throw err;
      }
      this.plugin.notify();
      const failed = Array.isArray(result?.children) ? result.children.filter(i => i && (i.error || i.ok === false)) : [];
      if (failed.length) {
        const byId = taskRelations(this.plugin.snapshot()).byId;
        announce(this.plugin, t("Created the task. These subtasks could not be attached: {items}", {
          items: failed.map(i => `${i.title || plainTitleOf(byId.get(i.id) || { values: {} })}${i.error ? ` (${errorText(new Error(i.error))})` : ""}`).join(t(", ")),
        }), "error");
      }
      this.close();
    } finally {
      this.saving = false;
      if (!this.disposed) this.updateLive();
    }
  }
}

class TaskDetailPane {
  constructor(plugin, id, host, opts = {}) {
    this.plugin = plugin;
    this.app = host.app || plugin.app;
    this.id = id;
    this.host = host;
    this.embedded = Boolean(opts.embedded);
    this.error = "";
    this.expanded = false;
    this.disposed = false;
    this.focusCommentId = typeof opts.commentId === "string" ? opts.commentId : "";
    this.drawnSections = new Map();
    this.sectionOwners = new Map();
    this.inputs = null;
    this.pendingFocus = null;
    this.renderOwner = host.renderOwner || new Component();
    if (!host.renderOwner) this.renderOwner.load();
  }

  mount() {
    this.contentEl = this.host.contentEl;
    this.hero = this.host.hero;
    this.heading = this.host.heading;
    this.contentEl.classList.add("orbit-board-task-detail");
    this.chips = element(this.hero, "div", "orbit-board-dialog-chips");
    this.meta = element(this.hero, "div", "orbit-ui-meta orbit-board-dialog-meta");
    this.banner = this.host.statusLine(this.contentEl);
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
    const disc = this.discussionSection = element(this.main, "section", "orbit-ui-modal-section orbit-board-detail-thread");
    const hdr = element(disc, "div", "orbit-board-section-header");
    element(hdr, "h3", "orbit-ui-modal-section-title", "Discussion");
    this.threadActions = element(hdr, "div", "orbit-board-section-actions");
    this.thread = element(disc, "div", "orbit-board-task-thread");
    this.history = element(this.main, "details", "orbit-ui-section orbit-board-detail-history");
    const sum = element(this.history, "summary", "orbit-ui-section-header");
    element(sum, "span", "orbit-ui-section-title", "History");
    this.historyBadge = element(sum, "span", "orbit-board-history-badge");
    this.conflictsEl = element(this.history, "div", "orbit-board-detail-conflicts");
    this.activityEl = element(this.history, "div", "orbit-board-activity");
    this.history.addEventListener("toggle", () => { if (this.history.open) void this.loadActivity(); });
    const { start, end } = this.host.footer(this.contentEl);
    this.footerStart = start;
    this.footerEnd = end;
    this.discussion = null;
    this.threadApi = undefined;
    this.mountDiscussion();
    this.host.watch(() => this.update());
    this.update();
    if (this.focusCommentId) this.focusComment(this.focusCommentId);
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.copyLinkTimer);
    clearTimeout(this.focusCommentTimer);
    this.copyLinkTimer = this.focusCommentTimer = null;
    this.discussion?.();
    this.discussion = null;
    if (!this.host.renderOwner) this.renderOwner.unload();
  }

  close() { this.host.close?.(); }
  openTask(id) { return this.host.openTask ? this.host.openTask(id) : this.plugin.openTask(id); }
  openDecision(id) { return this.host.openDecision ? this.host.openDecision(id) : this.plugin.openDecision(id); }
  attempt(label, action, control) { return this.host.attempt(label, action, control); }
  async openThenClose(fn) { await fn(); if (!this.embedded) this.close(); }

  focusComment(commentId) {
    const h = this.discussion;
    if (typeof h?.focus === "function" && h.focus.length >= 1) {
      h.focus(commentId);
      return;
    }
    h?.open?.({ focus: false, scroll: true });
    clearTimeout(this.focusCommentTimer);
    this.focusCommentTimer = setTimeout(() => { if (!this.disposed) flashElement(this.discussionSection, { block: "start" }); }, 60);
  }

  mountDiscussion() {
    const api = commentsApi(this.app);
    if (api === this.threadApi) return;
    this.discussion?.();
    this.discussion = null;
    this.threadApi = api;
    this.thread.replaceChildren();
    this.threadActions.replaceChildren();
    if (!api) {
      commentsPlaceholder(this.thread);
      return;
    }
    const rec = taskRelations(this.plugin.snapshot()).byId.get(this.id);
    this.discussion = api.renderDiscussion(this.thread, {
      app: this.app, owner: this.renderOwner, topicKind: "task", topicId: this.id,
      sourcePath: rec?.source?.path || rec?.values.note || "", drafts: this.plugin.drafts,
      notify: () => this.plugin.notify(), initiallyOpen: true, collapsed: true, peek: 1, foldStyle: "summary",
    });
    if (this.discussion?.toggle) this.threadActions.appendChild(this.discussion.toggle);
  }

  enqueueSave(action) {
    const run = (this.saveQueue || Promise.resolve()).then(action);
    this.saveQueue = run.catch(() => {});
    return run;
  }

  update() {
    if (this.disposed) return;
    const snap = this.plugin.snapshot();
    const api = this.plugin.provider?.() || null;
    const rel = taskRelations(snap);
    const rec = rel.byId.get(this.id) || null;
    this.mountDiscussion();
    const quarantined = Boolean(rec && isQuarantinedTask(snap, rec));
    const accessRefusal = rec?.source?.path ? noteAccessRefusal(this.app, api, rec.source.path, { action: "edit", actor: snap.actor, doc: docPolicyOf(rec) }) : null;
    const msg = this.error
      || (!snap.available ? snap.reason
      : !rec ? "Task unavailable. Your unsent comment is kept."
      : conflicted(rec) ? "This task has concurrent conflicting fields. It is outside board counts and cannot be moved or edited normally."
      : !snap.canWrite ? snap.reason
      : quarantined ? t("Stored in a quarantined note: {title}", { title: plainTitleOf(rec) })
      : accessRefusal ? accessRefusal.text : "");
    this.host.setStatus(this.banner, msg, this.error ? "error" : "warning");
    const decId = rec?.values.decisionId;
    const linked = decId ? decisionOf(snap, rel, decId) : null;
    const cold = decId && !linked ? coldRecord(this.plugin, "decision", decId) : null;
    const inputs = [snap, rec, cold?.loading, cold?.error, conversionPending(this.plugin, this.id), language()];
    if (this.inputs && inputs.every((v, i) => v === this.inputs[i])) return;
    this.inputs = inputs;
    this.discussion?.refresh?.();
    this.drawSections({ snapshot: snap, api, relations: rel, record: rec, quarantined, accessRefusal, cold });
  }

  sectionOwner(name) {
    const prev = this.sectionOwners.get(name);
    if (prev) this.renderOwner.removeChild(prev);
    const owner = new Component();
    this.renderOwner.addChild(owner);
    this.sectionOwners.set(name, owner);
    return owner;
  }

  drawSections(ctx) {
    const rec = ctx.record;
    const doc = this.contentEl.ownerDocument;
    const active = doc?.activeElement;
    const focusKey = this.contentEl.contains(active) ? active?.dataset?.focusKey : this.pendingFocus || null;
    if (!rec) {
      this.drawnSections.clear();
      for (const el of [this.chips, this.meta, this.summary, this.documents, this.subtasks, this.prerequisites, this.relatedSection, this.mentions, this.side, this.conflictsEl, this.footerStart, this.footerEnd]) {
        el.replaceChildren();
      }
      for (const name of [...this.sectionOwners.keys()]) this.sectionOwner(name);
      this.activityLoaded = false;
      for (const sec of [this.documents, this.subtasks, this.prerequisites, this.relatedSection, this.mentions, this.history]) sec.hidden = true;
      return;
    }
    let drew = false;
    for (const [name, sig, draw] of this.sections(ctx)) {
      if (this.drawnSections.get(name) === sig) continue;
      this.drawnSections.set(name, sig);
      draw();
      drew = true;
    }
    if (!drew) return;
    this.pendingFocus = null;
    if (focusKey) [...this.contentEl.querySelectorAll("[data-focus-key]")].find(n => n.dataset.focusKey === focusKey)?.focus?.({ preventScroll: true });
  }

  sections({ snapshot, api, relations, record, quarantined, accessRefusal, cold }) {
    const v = record.values;
    const native = MENTION_KINDS.includes(record.nativeKind);
    const writable = snapshot.canWrite && !conflicted(record) && !quarantined && canWriteTask(record, snapshot.actor, false, api, this.app);
    const base = JSON.stringify([
      record.heads, v, record.assignees, record.conflicts, record.progress, record.source, record.relatedIds, record.nativeKind,
      writable, native, snapshot.canWrite, snapshot.actor, snapshot.reason, quarantined, accessRefusal?.text || "",
    ]);
    const sig = extra => `${base}\u0000${JSON.stringify(extra)}`;
    const refusalOf = task => task?.source?.path && api ? noteAccessRefusal(this.app, api, task.source.path, { action: "edit", actor: snapshot.actor, doc: docPolicyOf(task) })?.text || "" : "";
    const stateOf = task => task ? [
      task.id, task.heads, task.values?.title, task.values?.status, task.values?.archived, assigneesOf(task), Object.keys(task.conflicts || {}),
      task.source?.path || "", Boolean(task.source?.managed), Boolean(task.source?.documentTask), isQuarantinedTask(snapshot, task), refusalOf(task),
    ] : null;
    const gone = p => (p ? Boolean(deletedDocument(this.app, p)) : false);
    const states = documentState().documentStates(this.app);
    const progress = subtaskProgress(record, snapshot.tasks, relations.index);
    const children = relations.children.get(record.id) || [];
    const blocking = relations.blocking.get(record.id) || [];
    const related = relatedTasks(snapshot, record, relations.index);
    const decisions = linkedDecisions(snapshot, record).map(e => [e.id, e.own, e.record?.heads, e.record?.values?.status, e.record?.values?.title, Boolean(e.record?.archived)]);
    const labels = memberLabelMap(snapshot);
    const args = [record, snapshot, writable, native, relations];
    return [
      ["hero", sig([progress, v.note !== record.source?.path && gone(v.note), localDay(), language()]), () => {
        this.heading.replaceChildren();
        this.chips.replaceChildren();
        this.meta.replaceChildren();
        renderMarkdown(this.app, this.heading, richText(record), record.source?.path || v.note, this.sectionOwner("hero"));
        this.renderHero(...args);
      }],
      ["summary", sig([]), () => { this.summary.replaceChildren(); this.sectionOwner("summary"); this.renderBody(...args); }],
      ["documents", sig(documentLinks(record).map(p => [p, gone(p), p ? documentState().documentStateKey(states.stateOf(p)) : ""])), () => { this.documents.replaceChildren(); this.renderDocuments(...args); }],
      ["subtasks", sig([progress, children.map(stateOf), children.map(task => [rank(task), task.values?.parentId])]), () => { this.subtasks.replaceChildren(); this.sectionOwner("subtasks"); this.renderSubtasks(...args); }],
      ["prerequisites", sig([(Array.isArray(v.blockedBy) ? v.blockedBy : []).map(id => stateOf(relations.byId.get(id)) || id), blocking.map(stateOf)]), () => { this.prerequisites.replaceChildren(); this.renderPrerequisites(...args); }],
      ["related", sig(related.map(id => { const o = relations.byId.get(id); return [id, stateOf(o), o?.values?.related || []]; })), () => { this.relatedSection.replaceChildren(); this.renderRelated(...args); }],
      ["mentions", sig((Array.isArray(v.mentions) ? v.mentions : []).map(id => stateOf(relations.byId.get(id)) || id)), () => { this.mentions.replaceChildren(); this.renderLinkedMentions(...args); }],
      ["properties", sig([
        stateOf(v.parentId ? relations.byId.get(v.parentId) : null), decisions, cold?.loading || false, cold?.error || "",
        adminState(this.app).admin, [v.owner, ...assigneesOf(record)].filter(Boolean).map(l => labels.get(l) || l), localDay(), language(),
      ]), () => {
        this.side.replaceChildren();
        this.renderProperties(...args);
      }],
      ["footer", sig([relations.converted.get(record.id)?.id || "", relations.holders.get(record.id)?.id || "", conversionPending(this.plugin, record.id), gone(v.note)]), () => {
        this.footerStart.replaceChildren();
        this.footerEnd.replaceChildren();
        this.renderFooter(...args);
      }],
      ["history", sig([]), () => {
        this.history.hidden = false;
        const n = Object.keys(record.conflicts || {}).length;
        this.historyBadge.replaceChildren();
        this.conflictsEl.replaceChildren();
        if (n) {
          chip(this.historyBadge, t("{count} conflicts", { count: n }), "red", true);
          this.history.open = true;
        }
        renderConflicts(this.conflictsEl, record, snapshot);
        this.activityLoaded = false;
        if (this.history.open) void this.loadActivity();
      }],
    ];
  }

  renderHero(record, snapshot, writable, native, relations) {
    const v = record.values;
    const status = statusChip(record);
    chip(this.chips, status.text, status.tone, true);
    if (PRIORITY_TONES[v.priority]) chip(this.chips, titleCase(v.priority), PRIORITY_TONES[v.priority]);
    if (v.due) chip(this.chips, t("Due {date}", { date: dueLabel(v.due) }), isOverdue(v) ? "red" : "gray", true);
    const prog = subtaskProgress(record, snapshot.tasks, relations.index);
    if (prog.total) chip(this.chips, t("{done} of {total} subtasks done", prog), "gray", true);
    const path = record.source?.path || v.note;
    const sourceGone = v.note && v.note !== record.source?.path ? deletedDocument(this.app, v.note) : null;
    if (sourceGone) chip(this.chips, v.sourceId ? "Source deleted" : "Document deleted", "gray");
    if (path && !(sourceGone && path === v.note)) {
      kit.button(this.meta, {
        label: friendly(path.replace(/\.md$/i, "")), variant: "link",
        onClick: () => { void this.attempt("Open source", () => this.openThenClose(() => openTaskLocation(this.plugin, record))); },
      });
    } else if (path) {
      const gone = element(this.meta, "del", "orbit-board-deleted-path");
      gone.textContent = friendly(path.replace(/\.md$/i, ""));
      gone.title = t("{path} was deleted", { path: gone.textContent });
    }
    const people = assigneesOf(record);
    if (people.length) {
      const span = element(this.meta, "span", "orbit-board-people orbit-ui-meta-plain");
      for (const id of people) this.plugin.provider()?.renderPerson?.(span, id);
    }
  }

  renderBody(record, snapshot, writable, native) {
    const v = record.values;
    if (v.documentReview) element(this.summary, "div", "orbit-ui-banner", "Document review is pending; task completion does not clear it.").dataset.tone = "info";
    const body = record.conflicts?.description
      ? t("Description has conflicting versions.")
      : record.source && !record.source.managed ? sourceMarkdown(record) : v.description;
    if (String(body || "").trim()) {
      clampMarkdown(this.app, this.summary, body, record.source?.path || v.note, this.sectionOwners.get("summary") || this.sectionOwner("summary"), this, "orbit-board-detail-description");
    } else if (writable && !native && !(record.source && !record.source.managed)) {
      kitButton(this.summary, "Add a description", () => new TaskEditorModal(this.plugin, record).open(), { icon: "pencil", mods: ["quiet", "small", "flush"] });
    }
    if (record.source && !record.source.managed) this.plugin.documentControls(this.summary, record);
    this.summary.hidden = !this.summary.children.length;
  }

  sectionHeader(section, title, count = "") {
    const hdr = element(section, "div", "orbit-board-section-header");
    element(hdr, "h3", "orbit-ui-modal-section-title", title);
    if (count !== "" && count !== 0) element(hdr, "span", "orbit-ui-count", count);
    element(hdr, "span", "orbit-ui-spacer");
    return hdr;
  }

  renderDocuments(record, snapshot, writable, native) {
    const links = documentLinks(record);
    const personal = Boolean(record.source?.personal);
    const linkable = !native && (!record.source || (record.source.managed && !record.source.documentTask));
    const max = personal ? MAX_LINKS : 1;
    this.documents.hidden = native || (!links.length && !(writable && linkable));
    if (this.documents.hidden) return;
    const hdr = this.sectionHeader(this.documents, "Related documents", links.length);
    const editable = writable && linkable;
    if (editable && links.length < max) {
      const add = kitButton(hdr, "Link document", () => pickNotes(this.app, {
        exclude: [...links, record.source?.path, record.values.note].filter(Boolean),
        max: max - links.length,
        note: personal ? "" : t("This task links one document; tasks in member task notes link several."),
        onApply: paths => {
          this.pendingFocus = "documents-add";
          this.saveField(personal ? "links" : "note", personal ? [...links, ...paths].slice(0, MAX_LINKS) : paths[0] || "", add, record);
        },
      }), { icon: "plus", mods: ["quiet", "small"] });
      add.dataset.focusKey = "documents-add";
    }
    const states = documentState().documentStates(this.app);
    sortableList(this.plugin, this.documents, {
      focusKey: "doc", empty: t("No related documents yet."), removeLabel: "Unlink document", run: (l, a, c) => this.attempt(l, a, c),
      rows: links.map(p => {
        const info = states.stateOf(p);
        return documentRow(p, () => this.openThenClose(() => this.plugin.openNote(info.state === "archived" && info.path ? info.path : p)), info);
      }),
      onMove: editable && personal ? order => this.saveField("links", order, null, record, "Change order") : null,
      onRemove: editable ? p => { this.pendingFocus = "documents-add"; this.saveField(personal ? "links" : "note", personal ? links.filter(l => l !== p) : "", null, record); } : null,
    });
  }

  renderSubtasks(record, snapshot, writable, native, relations) {
    const children = (relations.children.get(record.id) || []).filter(task => task.id !== record.id).sort(compareTasks("rank"));
    this.subtasks.hidden = native || (!children.length && !writable);
    if (this.subtasks.hidden) return;
    const prog = subtaskProgress(record, snapshot.tasks, relations.index);
    const hdr = this.sectionHeader(this.subtasks, "Subtasks", prog.total ? `${prog.done}/${prog.total}` : "");
    if (writable) {
      kitButton(hdr, "Add subtask", () => new TaskEditorModal(this.plugin, null, { parentId: record.id, assignee: assigneesOf(record)[0] || "", assignees: assigneesOf(record) }).open(), { icon: "plus", mods: ["quiet", "small"] });
    }
    if (snapshot.canWrite && !native && !conflicted(record)) {
      const adopt = kitButton(hdr, "Add existing tasks", () => pickRelatedTasks(this.app, this.plugin, {
        kind: "parent", ends: task => [record.id, task.id], exclude: [record.id, ...children.map(task => task.id)], multiple: true, title: "Choose subtasks",
        onApply: ids => {
          this.pendingFocus = "subtasks-adopt";
          void this.attempt("Add existing tasks", async () => {
            const failed = [];
            const byId = taskRelations(this.plugin.snapshot()).byId;
            for (const id of ids) {
              try { await addRelation(this.plugin, "parent", record.id, id); }
              catch (err) { failed.push(`${plainTitleOf(byId.get(id) || { values: {} })}: ${errorText(err)}`); }
            }
            if (failed.length) throw new Error(t("These tasks could not become subtasks: {items}", { items: failed.join(t(", ")) }));
          }, adopt);
        },
      }), { icon: "list-tree", mods: ["quiet", "small"] });
      adopt.dataset.focusKey = "subtasks-adopt";
    }
    const api = this.plugin.provider?.() || null;
    const owner = this.sectionOwners.get("subtasks") || this.sectionOwner("subtasks");
    const editable = task => snapshot.canWrite && !conflicted(task) && !isQuarantinedTask(snapshot, task) && canWriteTask(task, snapshot.actor, false, api, this.app);
    const rows = children.map(task => ({
      id: task.id, title: plainTitleOf(task), status: task.values.status,
      render: node => renderMarkdown(this.app, node, richText(task), task.source?.path || task.values.note, owner),
      check: {
        checked: task.values.status === "done", disabled: !editable(task), label: t("Toggle {title}", { title: taskTitle(task) }),
        onChange: () => this.enqueueSave(async () => {
          const { api: liveApi, current } = await guardTaskWrite(this.plugin, this.app, task.id, { check: c => c.values.status === task.values.status });
          if (current.source) await liveApi.workspace.toggleTask(task.id, current.heads);
          else await liveApi.mutate("task", task.id, { status: current.values.status === "done" ? "todo" : "done" }, { expectedHeads: current.heads });
        }),
      },
      onOpen: () => this.openThenClose(() => this.openTask(task.id)),
      hint: t("Open details"),
      chip: conflicted(task) ? { text: t("Conflict"), tone: "red" } : statusChip(task),
      people: assigneesOf(task),
      sortable: editable(task) && !isInlineTask(task),
      removable: editable(task) && !isInlineTask(task),
    }));
    sortableList(this.plugin, this.subtasks, {
      rows, focusKey: "subtask", empty: t("No subtasks yet."), removeLabel: "Remove from parent", run: (l, a, c) => this.attempt(l, a, c),
      onMove: writable || children.some(editable) ? (order, id) => this.rankSubtask(children, order, id) : null,
      onRemove: id => {
        const task = children.find(item => item.id === id);
        if (!task) return;
        return this.enqueueSave(async () => {
          const { api: liveApi, current } = await guardTaskWrite(this.plugin, this.app, task.id, { check: c => (c.values.parentId || "") === (task.values.parentId || "") });
          await liveApi.mutate("task", task.id, { parentId: "" }, { expectedHeads: current.heads });
        });
      },
    });
  }

  async rankSubtask(children, order, id) {
    const byId = new Map(children.map(task => [task.id, task]));
    const idx = order.indexOf(id);
    const write = (task, value, guarded = true) => this.enqueueSave(async () => {
      const { api, current } = await guardTaskWrite(this.plugin, this.app, task.id, { check: c => !guarded || rank(c) === rank(task) });
      if (rank(current) !== value) await api.mutate("task", task.id, { rank: value }, { expectedHeads: current.heads });
    });
    let value = null;
    try { value = between(byId.get(order[idx - 1]), byId.get(order[idx + 1])); } catch {}
    if (value !== null) return write(byId.get(id), value);
    const api = await this.plugin.readyProvider(true);
    const tasks = order.map(i => byId.get(i));
    if (tasks.some(task => conflicted(task) || !canWriteTask(task, api.getActor()) || (task.source && !task.source.managed))) {
      throw new Error("These ranks have no space between them. Edit a task's Rank to separate them, then retry.");
    }
    for (const [pos, task] of tasks.entries()) await write(task, (pos + 1) * 1024, pos === 0);
  }

  renderRelated(record, snapshot, writable, native, relations) {
    const ids = relatedTasks(snapshot, record, relations.index);
    const editable = writable && !native;
    const links = ids.map(id => [id, relatedLinkState(snapshot, this.plugin, record, id)]);
    this.relatedSection.hidden = native || (!ids.length && !(editable && holdsRelated(record)));
    if (this.relatedSection.hidden) return;
    const hdr = this.sectionHeader(this.relatedSection, "Related tasks", ids.length);
    if (editable) {
      const add = kitButton(hdr, "Add related tasks", () => pickRelatedTasks(this.app, this.plugin, {
        kind: "related", ends: task => [record.id, task.id], exclude: [record.id, ...ids], multiple: true, title: "Related tasks",
        onApply: chosen => {
          this.pendingFocus = "related-add";
          void this.attempt("Add related tasks", () => this.enqueueSave(async () => {
            for (const id of chosen) await addRelation(this.plugin, "related", record.id, id);
          }), add);
        },
      }), { icon: "plus", mods: ["quiet", "small"] });
      add.dataset.focusKey = "related-add";
    }
    const open = id => () => this.openThenClose(() => this.openTask(id));
    const rows = links.map(([id, link]) => {
      const row = { ...taskListRow(relations.byId.get(id), id, relations.byId.get(id) ? open(id) : null), removable: true };
      return link.canRemove ? row : { ...row, removeDisabled: true, removeHint: link.reason, hint: row.hint ? `${row.hint} · ${link.reason}` : link.reason };
    });
    sortableList(this.plugin, this.relatedSection, {
      rows, focusKey: "related", empty: t("None"), removeLabel: "Remove related task", run: (l, a, c) => this.attempt(l, a, c),
      onRemove: !native && links.some(([, l]) => l.canRemove) ? id => {
        this.pendingFocus = editable ? "related-add" : "related";
        return this.enqueueSave(() => removeRelation(this.plugin, "related", record.id, id));
      } : null,
    });
  }

  renderPrerequisites(record, snapshot, writable, native, relations) {
    const blockedBy = record.values.blockedBy || [];
    const blocking = relations.blocking.get(record.id) || [];
    const editable = writable && !native && !isInlineTask(record) && !record.conflicts?.blockedBy;
    this.prerequisites.hidden = native || (!blockedBy.length && !blocking.length && !editable);
    if (this.prerequisites.hidden) return;
    const hdr = this.sectionHeader(this.prerequisites, "Blocked by", blockedBy.length);
    if (editable) {
      kitButton(hdr, "Add prerequisites", () => pickRelatedTasks(this.app, this.plugin, {
        kind: "blocks", ends: task => [task.id, record.id], exclude: [record.id], selected: blockedBy, multiple: true, title: "Blocked by",
        onApply: ids => {
          this.pendingFocus = "blocked-add";
          this.saveField("blockedBy", mergeOrder(blockedBy, ids), null, record);
        },
      }), { icon: "plus", mods: ["quiet", "small"] }).dataset.focusKey = "blocked-add";
    }
    const open = id => () => this.openThenClose(() => this.openTask(id));
    const run = (l, a, c) => this.attempt(l, a, c);
    sortableList(this.plugin, this.prerequisites, {
      rows: blockedBy.map(id => taskListRow(relations.byId.get(id), id, relations.byId.get(id) ? open(id) : null)),
      focusKey: "blocked", run, empty: editable ? "" : t("None"), removeLabel: "Remove prerequisite",
      onMove: editable ? order => this.saveField("blockedBy", order, null, record, "Change order") : null,
      onRemove: editable ? id => { this.pendingFocus = "blocked-add"; this.saveField("blockedBy", blockedBy.filter(i => i !== id), null, record); } : null,
    });
    if (!blocking.length) return;
    element(this.prerequisites, "h4", "orbit-board-subheading", "Blocking");
    sortableList(this.plugin, this.prerequisites, { rows: blocking.map(task => taskListRow(task, task.id, open(task.id))), focusKey: "blocking", run });
  }

  renderLinkedMentions(record, snapshot, writable, native, relations) {
    const ids = Array.isArray(record.values.mentions) ? record.values.mentions : [];
    this.mentions.hidden = native || !record.source?.personal || !ids.length;
    if (this.mentions.hidden) return;
    const editable = writable && !record.conflicts?.mentions;
    this.sectionHeader(this.mentions, "Linked mentions", ids.length);
    const rows = ids.map(id => {
      const m = relations.byId.get(id);
      if (!m) return { id, icon: "at-sign", title: t("Unavailable mention"), unavailable: true, hint: t("The mention was edited away or its note is gone.") };
      const path = m.source?.path || m.values.note || "";
      const trail = [fileName(path), ...breadcrumb(m)].filter(Boolean).map(friendly).join(" › ");
      return {
        id, icon: "at-sign", title: plainTitleOf(m), meta: trail, people: assigneesOf(m), hint: t("Open source"), openLabel: "Open source",
        onOpen: () => this.openThenClose(async () => {
          const api = this.plugin.provider();
          if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
          await api.workspace.openSource(id);
        }),
      };
    });
    sortableList(this.plugin, this.mentions, {
      rows, focusKey: "mention", removeLabel: "Unlink mention", run: (l, a, c) => this.attempt(l, a, c),
      onMove: editable ? order => this.saveField("mentions", order, null, record, "Change order") : null,
      onRemove: editable ? id => this.unlinkMention(record, id) : null,
    });
  }

  unlinkMention(record, id) {
    return this.enqueueSave(async () => {
      const { api, current } = await guardTaskWrite(this.plugin, this.app, record.id, { check: c => same(c.values?.mentions || [], record.values.mentions || []) });
      await api.workspace.linkMention(id, record.id, current.heads, false);
      this.plugin.notify();
    });
  }

  renderProperties(record, snapshot, writable, native, relations) {
    const v = record.values;
    const inline = isInlineTask(record);
    const editable = writable && !native && !inline;
    const list = element(this.side, "dl", "orbit-ui-props orbit-board-props");
    const row = (field, label, fill) => {
      element(list, "dt", "", label).dataset.field = field;
      const cell = element(list, "dd");
      cell.dataset.field = field;
      if (record.conflicts?.[field]) chip(cell, "Unresolved", "red");
      else fill(cell);
      return cell;
    };
    const picker = (field, entries, current, patch = next => ({ [field]: next })) => cell => {
      const ctrl = select(cell, entries, current);
      ctrl.className = "dropdown orbit-board-prop-select";
      ctrl.dataset.focusKey = `prop-${field}`;
      ctrl.dataset.value = current;
      ctrl.setAttribute("aria-label", fieldLabel(field));
      ctrl.addEventListener("change", () => this.saveField(patch(ctrl.value), null, ctrl, record, SAVE_LABELS[field]));
    };
    const text = (cell, content, empty = false) => {
      element(cell, "span", `orbit-board-prop-text${empty ? " orbit-board-prop-empty" : ""}`).textContent = content;
    };
    const focusInner = (ctrl, key) => {
      const target = ctrl.querySelector?.("input, select");
      if (target) target.dataset.focusKey = key;
    };
    const removeBtn = (cell, label, action, key) => {
      const btn = kit.iconButton(cell, { icon: "x", label: t("Remove {name}", { name: label }), size: "small", onClick: action });
      btn.classList.add("orbit-board-prop-remove");
      btn.dataset.focusKey = key;
    };
    const statusNow = v.archived && !inline ? "archived" : v.status;
    row("status", "Status", writable && !native && !record.conflicts?.archived
      ? picker("status", statusChoices({ inline, archivable: !inline, current: statusNow }), statusNow, next => next === "archived" ? { archived: true } : { status: next, ...(v.archived ? { archived: false } : {}) })
      : cell => { const st = statusChip(record); chip(cell, st.text, st.tone, true); });
    row("assignee", "Assigned to", cell => {
      const choose = writable && !native ? () => pickAssignees(this.plugin, record, a => this.attempt("Assign members", a)) : null;
      const people = assigneesOf(record);
      for (const id of people.length ? people : [""]) personChip(this.plugin, cell, id, choose).dataset.focusKey = `prop-assignee-${id}`;
    });
    row("priority", "Priority", editable
      ? picker("priority", priorityEntries(), v.priority || "none")
      : cell => text(cell, t(titleCase(v.priority || "none")), !PRIORITY_TONES[v.priority]));
    row("due", "Due date", cell => {
      const field = dateField(cell, {
        value: v.due || "", label: t("Due date"), placeholder: t(editable ? "Set due date" : "None"), disabled: !editable,
        className: "mod-quiet orbit-board-prop-date", overdue: d => isOverdue({ ...v, due: d }),
        onChange: next => { this.pendingFocus = "prop-due"; this.saveField("due", next, field, record); },
      });
      field.dataset.focusKey = "prop-due";
    });
    if (editable || (v.labels || []).length) {
      row("labels", "Labels", cell => {
        if (!editable) {
          for (const l of v.labels) chip(cell, friendly(l), "gray", true).title = friendly(l);
          return;
        }
        const el = tokenField(cell, { value: v.labels || [], suggestions: () => usedLabels(this.plugin.snapshot()), placeholder: t("Add a label…"), label: t("Labels"), onChange: next => this.saveField("labels", next, null, record) });
        el.classList.add("orbit-board-prop-tokens");
        focusInner(el, "prop-labels");
      });
    }
    if (editable || v.project) {
      row("project", "Project", cell => {
        if (!editable) { text(cell, friendly(v.project)); return; }
        const el = comboField(cell, { value: v.project || "", options: () => usedProjects(this.plugin, this.plugin.snapshot()), placeholder: t("Choose a project"), label: t("Project"), createLabel: "New project “{name}”", onChange: next => this.saveField("project", next, null, record) });
        el.classList.add("orbit-board-prop-combo");
        focusInner(el, "prop-project");
      });
    }
    if (editable || v.cycle) {
      row("cycle", "Cycle", cell => {
        if (!editable) { text(cell, formatFrequency(v.cycle)); return; }
        const el = frequencyField(cell, { value: v.cycle || "", label: t("Cycle"), onChange: next => this.saveField("cycle", next, null, record) });
        el.classList.add("orbit-board-prop-frequency");
        focusInner(el, "prop-cycle");
      });
    }
    if (v.parentId || editable) {
      row("parentId", "Parent task", cell => {
        if (v.parentId) {
          const item = relations.byId.get(v.parentId) || { id: v.parentId };
          const link = kit.button(cell, {
            label: item.values ? plainTitleOf(item) : t("Unavailable task"), variant: "quiet", disabled: !item.values,
            onClick: () => { void this.attempt("Task details", () => this.openThenClose(() => this.openTask(item.id))); },
          });
          link.classList.add("orbit-board-relation");
          if (item.values) { const st = statusChip(item); chip(link, st.text, st.tone, true); }
          if (editable) removeBtn(cell, t("Parent task"), () => { this.pendingFocus = "prop-parent"; this.saveField("parentId", "", null, record); }, "prop-parent-remove");
        }
        if (!editable) return;
        kitButton(cell, v.parentId ? "Change" : "Choose parent task", () => pickRelatedTasks(this.app, this.plugin, {
          kind: "parent", ends: task => [task.id, record.id], exclude: [record.id], selected: v.parentId ? [v.parentId] : [], title: "Choose parent task",
          onApply: id => { this.pendingFocus = "prop-parent"; this.saveField("parentId", id, null, record); },
        }), { icon: v.parentId ? "" : "list-tree", mods: ["quiet", "small", ...(v.parentId ? [] : ["flush"])] }).dataset.focusKey = "prop-parent";
      });
    }
    const linked = linkedDecisions(snapshot, record);
    row("decisionId", linked.length > 1 ? "Linked decisions" : "Linked decision", cell => {
      const box = linked.length > 1 ? element(cell, "div", "orbit-board-prop-stack") : cell;
      const ballotsByDec = snapshot.ballotsByDecision;
      const fallbackBallots = snapshot.ballots || [];
      let team = null;
      try { team = this.plugin.provider?.()?.team?.() || null; } catch {}
      for (const entry of linked) {
        const line = linked.length > 1 ? element(box, "div", "orbit-board-prop-line") : box;
        const cold = entry.own && !entry.record ? coldRecord(this.plugin, "decision", entry.id) : null;
        if (cold?.loading || cold?.error) {
          const note = element(line, "span", "orbit-board-prop-text orbit-board-prop-empty", cold.error ? "Could not load this decision" : "Loading decision");
          note.setAttribute("role", "status");
          if (cold.error) {
            note.title = cold.error;
            kitButton(line, "Retry", () => retryCold(this.plugin, "decision", entry.id), { mods: ["quiet", "small"] }).dataset.focusKey = "decision-retry";
          }
        } else {
          const link = kit.button(line, { label: fieldValue("decisionId", entry.id, snapshot), variant: "quiet", onClick: () => { void this.attempt("Open decision", () => this.openDecision(entry.id)); } });
          link.classList.add("orbit-board-relation");
          link.dataset.focusKey = `prop-decision-${entry.id}`;
          if (entry.record) {
            const st = decisionState(entry.record, ballotsByDec ? (ballotsByDec.get(entry.id) || []) : fallbackBallots, { team });
            chip(link, st.label, st.tone);
          }
        }
        if (entry.own && editable) {
          removeBtn(line, t("Linked decision"), () => { this.pendingFocus = "prop-decision"; this.saveField("decisionId", "", null, record); }, "prop-decision-remove");
        }
      }
      if (v.decisionId) return;
      if (!editable) {
        if (!linked.length) element(cell, "span", "orbit-board-prop-empty", "None");
        return;
      }
      kitButton(cell, "Link decision", () => pickDecision(this.app, {
        decisions: this.plugin.snapshot().decisions,
        onApply: id => { this.pendingFocus = "prop-decision"; this.saveField("decisionId", id, null, record); },
      }), { icon: "vote", mods: ["quiet", "small", "flush"] }).dataset.focusKey = "prop-decision";
      kitButton(cell, "Propose decision", () => { void this.attempt("Propose decision", () => this.plugin.propose(record.id)); }, { icon: "plus", mods: ["quiet", "small"] });
    });
    if (editable && (v.owner === snapshot.actor || adminState(this.app).admin)) {
      row("permission", "Permissions", picker("permission", PERMISSIONS.map(id => [id, PERMISSION_LABELS[id]]), v.permission || "team"));
    } else if (v.permission && v.permission !== "team") {
      row("permission", "Permissions", cell => text(cell, fieldValue("permission", v.permission)));
    }
    if (v.owner) row("owner", "Owner", cell => { personChip(this.plugin, cell, v.owner, null); });
  }

  saveField(field, next, control, record, label = "") {
    const patch = typeof field === "string" ? { [field]: next } : field;
    const name = typeof field === "string" ? field : Object.keys(field)[0];
    const shown = (task, k) => k === "archived"
      ? Boolean(task?.values?.[k])
      : (Array.isArray(task?.values?.[k]) || ["labels", "blockedBy", "related", "links", "assignees"].includes(k))
        ? (task?.values?.[k] || [])
        : (task?.values?.[k] ?? "");
    void this.attempt(label || SAVE_LABELS[name] || "Save task", () => this.enqueueSave(async () => {
      const { api, current } = await guardTaskWrite(this.plugin, this.app, this.id, {
        check: c => !Object.keys(patch).some(k => !same(shown(c, k), shown(record, k))),
      });
      await api.mutate("task", this.id, patch, { expectedHeads: current.heads });
    }), control);
  }

  renderFooter(record, snapshot, writable, native, relations) {
    if (taskLocation(record) && !(taskLocation(record) === "note" && deletedDocument(this.app, record.values.note))) {
      kitButton(this.footerStart, "Open source", () => {
        void this.attempt("Open source", () => this.openThenClose(() => openTaskLocation(this.plugin, record)));
      }, { icon: "file-text" });
    }
    const link = kitButton(this.footerStart, "Copy link", () => { void this.attempt("Copy link", () => this.copyLink(record, link), link); }, { icon: "link", mods: ["quiet"] });
    if (native) {
      const target = relations.converted.get(record.id) || relations.holders.get(record.id);
      if (target) {
        this.setPrimary(kitButton(this.footerEnd, relations.converted.get(record.id) ? "Open the created task" : "Open the linked task", () => {
          void this.attempt("Open task", () => this.openThenClose(() => this.openTask(target.id)));
        }, { icon: "circle-check", mods: ["primary"] }));
        return;
      }
      const linkBtn = kitButton(this.footerEnd, "Link to task", () => { void this.attempt("Link to task", () => this.plugin.linkMention(record), linkBtn); }, { icon: "link" });
      linkBtn.disabled = !snapshot.canWrite;
      const promote = this.setPrimary(kitButton(this.footerEnd, "Create personal task", () => {
        void this.attempt("Create personal task", () => this.plugin.promote(record), promote);
      }, { icon: "list-plus", mods: ["primary"] }));
      promote.disabled = !snapshot.canWrite || conversionPending(this.plugin, record.id);
      return;
    }
    const edit = this.setPrimary(kitButton(this.footerEnd, conflicted(record) ? "Resolve conflicts" : "Edit", () => new TaskEditorModal(this.plugin, record).open(), { icon: "pencil", mods: ["primary"] }));
    edit.disabled = !snapshot.canWrite || !canWriteTask(record, snapshot.actor, true);
  }

  setPrimary(btn) {
    this.primary = btn;
    this.host.onPrimary?.(btn);
    return btn;
  }

  async copyLink(record, control) {
    const notePath = record.source?.managed ? "" : (record.source?.path || record.values.note || "");
    let link = `obsidian://orbit-board?task=${encodeURIComponent(record.id)}`;
    if (notePath) {
      const file = this.app.vault?.getAbstractFileByPath?.(notePath);
      const subpath = record.source?.blockId ? `#^${record.source.blockId}` : "";
      const alias = taskTitle(record).replace(/[[\]|#^]/g, " ").replace(/\s+/g, " ").trim();
      link = file && typeof this.app.fileManager?.generateMarkdownLink === "function"
        ? this.app.fileManager.generateMarkdownLink(file, "", subpath, alias)
        : `[[${notePath.replace(/\.md$/i, "")}${subpath}|${alias}]]`;
    }
    const clipboard = [this.contentEl?.ownerDocument?.defaultView?.navigator, globalThis.navigator].map(n => n?.clipboard).find(c => typeof c?.writeText === "function");
    if (!clipboard) throw new Error("Clipboard access is unavailable.");
    await clipboard.writeText(link);
    const label = control?.querySelector?.(".orbit-ui-btn-label");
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
    const gen = this.activityGeneration = (this.activityGeneration || 0) + 1;
    const list = this.activityEl;
    const current = () => !this.disposed && gen === this.activityGeneration && list === this.activityEl;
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

class TaskDetailModal extends BoardModal {
  constructor(plugin, id, opts = {}) {
    super(plugin);
    this.id = id;
    this.options = opts;
    this.pane = null;
  }

  onOpen() {
    this.mount("Task details", "wide");
    this.pane = new TaskDetailPane(this.plugin, this.id, {
      app: this.app, contentEl: this.contentEl, hero: this.hero, heading: this.heading, renderOwner: this.renderOwner,
      footer: p => this.footer(p), statusLine: p => this.statusLine(p), setStatus: (n, m, tone) => this.setStatus(n, m, tone),
      attempt: (l, a, c) => this.attempt(l, a, c), watch: cb => this.watch(cb), close: () => this.close(),
      onPrimary: btn => { this.primary = btn; },
    }, this.options);
    this.showError = msg => {
      if (this.pane) { this.pane.error = msg; this.pane.update(); }
    };
    this.pane.mount();
    for (const k of ["chips", "meta", "banner", "main", "side", "summary", "documents", "subtasks", "prerequisites", "relatedSection", "mentions", "discussionSection", "threadActions", "thread", "history", "historyBadge", "conflictsEl", "activityEl", "footerStart", "footerEnd"]) {
      this[k] = this.pane[k];
    }
  }

  get pendingFocus() { return this.pane?.pendingFocus ?? null; }
  set pendingFocus(v) { if (this.pane) this.pane.pendingFocus = v; }
  get error() { return this.pane?.error ?? ""; }
  set error(v) { if (this.pane) this.pane.error = v; }
  update() { return this.pane?.update(); }
  copyLink(record, control) { return this.pane?.copyLink(record, control); }
  focusComment(id) { return this.pane?.focusComment(id); }
  loadActivity() { return this.pane?.loadActivity(); }
  saveField(...args) { return this.pane?.saveField(...args); }
  unlinkMention(...args) { return this.pane?.unlinkMention(...args); }

  onClose() {
    this.pane?.dispose();
    this.pane = null;
    super.onClose();
  }
}

function announce(plugin, text, tone = "success", action = null) {
  const shown = v => Boolean(v?.contentEl?.isConnected && (typeof v.contentEl.isShown === "function" ? v.contentEl.isShown() : v.contentEl.offsetParent !== null));
  const view = (plugin.app.workspace?.getLeavesOfType?.(VIEW_TYPE) || []).map(l => l.view).find(v => typeof v?.showStatus === "function" && shown(v));
  if (!view) {
    new Notice(text);
    return;
  }
  view.showStatus(text, tone, action);
}

function openConvertTask(plugin, record) {
  const tracked = taskRelations(plugin.snapshot()).converted.get(record.id);
  if (tracked) return Promise.resolve(tracked);
  const open = conversionsOf(plugin);
  const pending = open.get(record.id);
  if (pending) return pending;
  const conv = {};
  conv.promise = new Promise((resolve, reject) => {
    conv.resolve = resolve;
    conv.reject = reject;
  });
  open.set(record.id, conv.promise);
  const finish = () => { if (open.get(record.id) === conv.promise) open.delete(record.id); };
  const modal = new TaskEditorModal(plugin, null, {}, {
    convert: record,
    done: created => { finish(); conv.resolve(created || null); },
  });
  try { modal.open(); } catch (err) { finish(); conv.reject(err); }
  return conv.promise;
}

module.exports = { TaskEditorModal, TaskDetailModal, TaskDetailPane, openConvertTask, ACTIVITY_DEADLINE_MS };
