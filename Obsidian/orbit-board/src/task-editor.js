"use strict";

const { Component, Notice } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t } = require("../../orbit-core/runtime/i18n");
const { dateField } = require("../../orbit-collab-core/date-picker");
const { createLiveEditor } = require("../../orbit-collab-core/live-editor");
const { pickDecision, chipList } = require("../../orbit-collab-core/pickers");
const { newId } = require("../../orbit-core/runtime/ids");
const { safeNotePath } = require("../../orbit-core/storage/vault-paths");
const {
  VIEW_TYPE, TASK_FIELDS, DEFAULT_TASK, element, input, select, titleCase, conflicted, same, copy, short,
  taskTitle, friendly, fileName, sourceMarkdown, fieldLabel, fieldValue, canWriteTask, firstRank,
  changedFields, assertUnchanged, renderConflicts, canShowStatus, errorText, localDay, options, kitControls,
  adminState, documentLinks, taskFields, holdsRelated, plainTitleOf, memberTaskNotePath, docPolicyOf,
  noteAccessRefusal, assertNoteAccess, taskCreateTargetPath, isQuarantinedTask,
} = require("./ui");
const {
  BoardModal, kitButton, kitField, sortableList, draftTasks, relatedLinkState, removeRelation, relatedTasks,
} = require("./modals");
const { breadcrumb, coldRecord, retryCold } = require("./rows");
const {
  clampMarkdown, decisionOf, guardTaskWrite, isInlineTask, makeRichField, nextPanelSerial, openSourceById,
  permEntries, personChip, pickRelatedTasks, priorityEntries, qBtn, renderDocList, statusChoices,
  taskListRow, taskRelations, taskRow,
} = require("./task-parts");

const CONVERT_FIELDS = new Set(["title", "description", "status", "assignee", "priority", "due", "labels", "project", "cycle"]);
const INLINE_FIELDS = new Set(["title", "status", "assignee"]);
const RICH_FIELDS = ["labels", "project", "cycle"];

const conversionsByPlugin = new WeakMap();

const conversionsOf = p => conversionsByPlugin.get(p) || conversionsByPlugin.set(p, new Map()).get(p);
const conversionPending = (p, id) => Boolean(id) && conversionsOf(p).has(id);
const inWeek = () => { const d = new Date(); d.setDate(d.getDate() + 7); return localDay(d); };

const mergeOrder = (cur, picked, lim = Infinity) => [...cur.filter(id => picked.includes(id)), ...picked.filter(id => !cur.includes(id))].slice(0, lim);

function kitBlock(parent, label, build, { wide = false, className = "", field = "" } = {}) {
  const wrap = element(parent, "div", `orbit-ui-field${wide ? " is-wide" : ""}${className ? ` ${className}` : ""}`);
  if (field) wrap.dataset.field = field;
  const name = element(wrap, "span", "orbit-ui-field-label", label);
  name.id = `orbit-board-field-${nextPanelSerial()}`;
  wrap.setAttribute("role", "group");
  wrap.setAttribute("aria-labelledby", name.id);
  build(wrap);
  return wrap;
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
    const sel = "input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex='-1'])";
    const focusable = [...this.modalEl.querySelectorAll(sel)].filter(n => !wrap.contains(n) && n.getClientRects().length > 0);
    const following = wrap.ownerDocument.defaultView?.Node?.DOCUMENT_POSITION_FOLLOWING ?? 4;
    (focusable.find(n => wrap.compareDocumentPosition(n) & following) || this.primary || this.modalEl).focus();
  }

  onOpen() {
    this.draftActor = this.plugin.provider()?.getActor();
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
    const convert = Boolean(this.candidate), record = this.record;
    this.inline = isInlineTask(record);
    this.mount(convert ? "Convert to task" : record ? (conflicted(record) ? "Resolve task conflicts" : "Edit task") : this.defaults.parentId ? "New subtask" : "New task");
    this.contentEl.classList.add("orbit-board-task-editor");
    const snap = this.plugin.snapshot(), known = taskRelations(snap);
    this.base = copy(record?.values || {});
    this.dueSuggested = !record && !Object.hasOwn(this.defaults, "due");
    const initial = {
      ...copy(DEFAULT_TASK),
      ...(record ? this.base : { assignee: snap.actor || "", rank: firstRank(snap.tasks, this.id), ...(this.dueSuggested ? { due: inWeek() } : {}), ...this.defaults }),
    };
    const parentTask = !record && this.defaults.parentId ? known.byId.get(this.defaults.parentId) : null;
    if (parentTask) element(this.hero, "p", "orbit-ui-meta").textContent = t("Subtask of {title}", { title: taskTitle(parentTask) });
    if (convert) this.renderSourceLink();
    Object.assign(this, {
      selectedAssignees: [...(record?.assignees || (!record && initial.assignees) || (initial.assignee ? [initial.assignee] : []))],
      conflictBase: copy(record?.conflicts || {}), fields: {}, wraps: {}, resolutions: {},
      statusValue: initial.status || "todo", archivedValue: Boolean(initial.archived), rankValue: initial.rank,
      links: record ? documentLinks(record) : [], related: [...(record?.values.related || [])],
      children: [], blockedBy: [...(initial.blockedBy || [])], parentValue: initial.parentId || "", decisionValue: initial.decisionId || "",
    });
    this.initialLinks = [...this.links];
    this.initialRelated = [...this.related];
    this.incoming = record ? relatedTasks(snap, record, known.index).filter(id => !this.related.includes(id)) : [];
    this.live = this.statusLine();
    this.latest = element(this.contentEl, "details", "orbit-board-latest");
    element(this.latest, "summary", "", "Latest saved values (your inputs below are not replaced)");
    this.latestBody = element(this.latest, "dl", "orbit-ui-props");
    const reload = this.reload = kitButton(this.contentEl, "Load the latest values", () => {
      void this.attempt("Load the latest values", async () => this.loadLatest(), reload);
    }, { icon: "refresh-cw", mods: ["small"], title: "Fields that changed elsewhere take the saved value. Everything else you entered stays." });
    reload.classList.add("orbit-board-reload");
    if (convert) { this.quote = element(this.contentEl, "section", "orbit-board-convert-quote"); this.renderQuote(); }
    const form = this.form = element(this.contentEl, "form", "orbit-board-form");
    const editable = this.editable = snap.canWrite && (!record || canWriteTask(record, snap.actor, true));
    const main = element(form, "div", "orbit-board-editor-main");
    const titleWrap = element(main, "label", "orbit-board-editor-title");
    titleWrap.dataset.field = "title";
    element(titleWrap, "span", "orbit-ui-sr", "Title");
    const title = input(titleWrap, "text", initial.title);
    title.required = true;
    title.placeholder = t("Task title");
    title.setAttribute("aria-label", title.placeholder);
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
    } else this.field("description", () => initial.description || "", () => {});
    const grid = element(form, "div", "orbit-ui-form-grid orbit-board-editor-grid");
    const status = this.statusControl = kitField(
      grid, "Status",
      w => select(w, statusChoices({ inline: this.inline, archivable: !convert && !this.inline }), this.archivedValue ? "archived" : this.statusValue),
      { field: "status" },
    );
    status.classList.add("dropdown");
    status.addEventListener("change", () => {
      this.archivedValue = status.value === "archived";
      if (!this.archivedValue) { this.statusValue = status.value; this.touch("status"); }
      this.touch("archived"); this.updateDestination(); this.dueField?.refresh?.();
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
          const cur = this.plugin.provider(), pick = record && !record.source ? cur?.pickMember : cur?.pickMembers;
          if (typeof pick !== "function") { void this.attempt("Assigned to", () => this.plugin.readyProvider(true)); return; }
          const chosen = sel => { this.selectedAssignees = sel; renderPeople(); this.updateDestination(); this.touch("assignee"); };
          if (record && !record.source) pick.call(cur, login => chosen(login ? [login] : []), true);
          else pick.call(cur, this.selectedAssignees, chosen);
        };
        for (const id of this.selectedAssignees.length ? this.selectedAssignees : [""]) personChip(this.plugin, avatars, id, editable ? choose : null);
      };
      renderPeople();
      this.renderAssignees = renderPeople;
    }, { field: "assignee" });
    const showAssignees = ids => { this.selectedAssignees = ids; this.renderAssignees?.(); this.updateDestination(); };
    this.field("assignee", () => this.selectedAssignees[0] || "", v => showAssignees(v ? [v] : []));
    this.field("assignees", () => [...this.selectedAssignees], v => showAssignees([...v]));
    if (this.supports("priority")) {
      const priority = kitField(grid, "Priority", w => select(w, priorityEntries(), initial.priority || "none"), { field: "priority" });
      priority.classList.add("dropdown");
      priority.addEventListener("change", () => this.touch("priority"));
      this.field("priority", () => priority.value, v => options(priority, priorityEntries(), v || "none"), priority);
    } else this.field("priority", () => initial.priority || "none", () => {});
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
    } else this.field("due", () => initial.due || "", () => {});
    this.singleDoc = Boolean(record && !record.source?.personal);
    if (this.supports("links")) {
      this.wraps.links = kitBlock(grid, "Related documents", w => { this.docsBox = element(w, "div", "orbit-board-editor-docs"); }, { wide: true, field: "links" });
      this.renderDocs();
    }
    this.field("links", () => [...this.links], v => { this.links = [...v]; this.renderDocs(); });
    this.field("note", () => this.singleDoc && this.supports("links") ? this.links[0] || "" : initial.note || "", v => { if (this.singleDoc) { this.links = v ? [v] : []; this.renderDocs(); } });
    this.destination = element(form, "p", "orbit-board-destination");
    const relSec = element(form, "section", "orbit-ui-section orbit-board-relations");
    relSec.dataset.field = "relations";
    element(element(relSec, "div", "orbit-ui-section-header"), "span", "orbit-ui-section-title", "Relations");
    const relGrid = element(relSec, "div", "orbit-ui-form-grid orbit-board-editor-relations");
    for (const [f, label, wide, prop, draw] of [
      ["parentId", "Parent task", false, "parentBox", "renderParent"], ["children", "Subtasks", true, "childrenBox", "renderChildren"],
      ["related", "Related tasks", true, "relatedBox", "renderRelated"], ["blockedBy", "Blocked by", true, "blockedBox", "renderBlocked"],
    ]) if (this.supports(f)) { this.wraps[f] = kitBlock(relGrid, label, w => { this[prop] = w; }, { wide, field: f }); this[draw](); }
    this.field("parentId", () => this.supports("parentId") ? this.parentValue : initial.parentId || "", v => { this.parentValue = v || ""; this.renderParent(); });
    this.field("blockedBy", () => [...this.blockedBy], v => { this.blockedBy = [...(v || [])]; this.renderBlocked(); });
    this.field("related", () => [...this.related], v => { this.related = [...v]; this.renderRelated(); });
    relSec.hidden = !relGrid.children.length;
    const more = element(form, "details", "orbit-ui-section orbit-board-more");
    more.dataset.field = "more";
    const moreSum = element(more, "summary", "orbit-ui-section-header");
    element(moreSum, "span", "orbit-ui-section-title", "More fields");
    element(moreSum, "span", "orbit-board-more-hint").textContent = ["labels", "project", "cycle", "decisionId"]
      .filter(f => this.supports(f) && [].concat(initial[f] || []).length).map(fieldLabel).join(t(", "));
    const moreGrid = element(more, "div", "orbit-ui-form-grid orbit-board-editor-more");
    const showPerm = this.supports("permission") && (!record || record.values.owner === snap.actor || adminState(this.app || this.plugin.app).admin);
    const hasMore = ["labels", "project", "cycle", "decisionId"].some(f => this.supports(f)) || showPerm;
    more.hidden = !hasMore;
    const moreValues = { labels: [...(initial.labels || [])], project: initial.project || "", cycle: initial.cycle || "" };
    for (const f of RICH_FIELDS) this.field(f, () => moreValues[f], v => { moreValues[f] = f === "labels" ? [...(v || [])] : (v ?? ""); });
    this.field("decisionId", () => this.supports("decisionId") ? this.decisionValue : initial.decisionId || "", v => { this.decisionValue = v || ""; this.renderDecision(); });
    let permWrap = null;
    if (showPerm) {
      const perm = kitField(moreGrid, "Permissions", w => { permWrap = w; return select(w, permEntries(), initial.permission || "team"); }, { field: "permission" });
      perm.classList.add("dropdown");
      perm.title = t("Local collaboration rules, not a repository access control.");
      perm.addEventListener("change", () => this.touch("permission"));
      this.field("permission", () => perm.value, v => options(perm, permEntries(), v || "team"), perm);
    } else this.field("permission", () => initial.permission || "team");
    this.field("rank", () => this.rankValue, v => { this.rankValue = v; });
    let moreBuilt = false;
    const buildMore = () => {
      if (moreBuilt || !hasMore) return;
      moreBuilt = true;
      for (const [f, label, wide] of [["labels", "Labels", true], ["project", "Project", false], ["cycle", "Cycle", false]]) {
        if (!this.supports(f)) continue;
        kitBlock(moreGrid, label, wrap => {
          const el = makeRichField(f, this.plugin, wrap, moreValues[f], () => this.touch(f));
          if (this.locked && "disabled" in el) el.disabled = true;
          this.field(f, () => el.value, v => { moreValues[f] = f === "labels" ? [...(v || [])] : (v ?? ""); el.value = f === "labels" ? (v || []) : (v ?? ""); }, el);
        }, { wide, field: f });
      }
      if (this.supports("decisionId")) { this.wraps.decisionId = kitBlock(moreGrid, "Linked decision", w => { this.decisionBox = w; }, { field: "decisionId" }); this.renderDecision(); }
      if (permWrap) moreGrid.appendChild(permWrap);
    };
    this.showMoreFields = () => { more.open = true; buildMore(); };
    more.addEventListener("toggle", () => { if (more.open) buildMore(); });
    const noteHelp = record?.source?.documentTask
      ? "Document tasks edit frontmatter only. Review status and original prose are preserved."
      : this.inline ? "Inline tasks keep their original Markdown: title, completion and people change here; open the source for the rest." : "";
    if (noteHelp) element(form, "p", "orbit-ui-field-help orbit-board-editor-note", noteHelp);
    if (!editable) this.lock();
    this.initialControls = Object.fromEntries(Object.keys(this.fields).map(f => [f, copy(this.rawField(f) ?? null)]));
    const conflictKeys = Object.keys(this.conflictBase);
    this.unsupported = conflictKeys.filter(k => !TASK_FIELDS.includes(k));
    more.open = conflictKeys.some(k => !["title", "description", "status", "assignee", "priority", "due", "archived", "note"].includes(k));
    if (more.open) buildMore();
    if (conflictKeys.length) {
      const region = element(form, "section", "orbit-ui-modal-section orbit-board-resolution");
      element(region, "h3", "orbit-ui-modal-section-title", "Choose every conflicting field explicitly");
      element(region, "p", "orbit-ui-field-help", "Pick a recorded version or confirm your edited value. All versions remain in history.");
      renderConflicts(region, record, snap);
      const choices = element(region, "div", "orbit-ui-form-grid");
      for (const f of conflictKeys.filter(k => TASK_FIELDS.includes(k))) {
        const cands = this.conflictBase[f];
        const pick = kitField(choices, fieldLabel(f), w => select(w, [
          ["", "Choose a resolution…"], ...cands.map((c, i) => [String(i), `@${c.actor} · ${short(fieldValue(f, c.value, snap), 80)}`]),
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
    kitButton(end, "Cancel", () => this.discard(), { mods: ["quiet"] });
    this.save = this.primary = kitButton(end, conflictKeys.length ? "Resolve and save" : record ? "Save" : "Create task", null, { mods: ["primary"] });
    this.save.type = "submit";
    if (convert) this.openExisting = kitButton(end, "Open the created task", () => {
      const id = this.existing.id;
      this.close();
      void this.plugin.run("Open details", () => this.plugin.openTask(id));
    });
    form.addEventListener("submit", e => {
      e.preventDefault();
      if (this.saving || !this.acceptTyped()) return;
      void this.attempt(convert ? "Convert to task" : "Save task", () => (convert ? this.convert() : this.submit()), this.save);
    });
    this.updateLive();
    title.focus();
  }

  field(name, get, set, el = null) { this.fields[name] = { get, set, el }; }
  rawField(f) { return this.fields[f]?.get(); }
  setField(f, v) { this.fields[f]?.set(v); }
  touch(f) { if (!this.resolving && this.resolutions?.[f]?.value) this.resolutions[f].value = "edited"; }
  acceptTyped() {
    this.addTypedChild();
    const open = RICH_FIELDS.map(f => this.fields[f]?.el).find(el => el && !el.acceptDraft());
    if (!open) return true;
    this.showMoreFields();
    open.focus();
    return false;
  }
  lock() {
    for (const { el } of Object.values(this.fields)) if (el && "disabled" in el) el.disabled = true;
    this.locked = true;
    for (const fn of [this.renderDocs, this.renderParent, this.renderDecision, this.renderBlocked, this.renderRelated, this.renderChildren]) fn.call(this);
  }
  clearBox(box) { for (const c of [...box.children]) if (!c.classList.contains("orbit-ui-field-label")) c.remove(); }
  runAttempt = (l, a, c) => this.attempt(l, a, c);
  draftRelations() {
    return draftTasks(this.plugin.snapshot().tasks, {
      id: this.id, values: { parentId: this.parentValue ?? this.base.parentId ?? "", blockedBy: [...(this.blockedBy || [])], related: [...(this.related || [])] },
    }, (this.children || []).filter(c => c.id).map(c => c.id));
  }

  renderDocs() {
    if (!this.docsBox) return;
    this.docsBox.replaceChildren();
    renderDocList(this.plugin, this.app, this.docsBox, {
      links: this.links, single: this.singleDoc, editable: !this.locked, focusKey: "editor-doc",
      exclude: [...this.links, this.record?.source?.path || this.candidate?.source?.path].filter(Boolean),
      run: this.runAttempt,
      openDoc: async target => {
        const file = this.app.vault.getAbstractFileByPath(target);
        if (!file || typeof file.extension !== "string") throw new Error("The linked Markdown note does not exist. No file was created.");
        await this.app.workspace.getLeaf("tab").openFile(file, { active: false });
      },
      onMove: this.locked || this.singleDoc ? null : order => { this.links = order; this.touch("note"); this.renderDocs(); },
      onRemove: this.locked ? null : p => { this.links = this.links.filter(l => l !== p); this.touch("note"); this.renderDocs(); },
      onAdd: (paths, _btn, max) => { this.links = [...this.links, ...paths].slice(0, max); this.touch("note"); this.renderDocs(); },
    });
  }

  renderParent() {
    if (!this.parentBox) return;
    this.clearBox(this.parentBox);
    const val = this.parentValue;
    if (val) {
      const row = taskRow(taskRelations(this.plugin.snapshot()).byId.get(val), val);
      chipList(this.parentBox, {
        items: [{ id: val, label: row.title, title: row.meta, icon: "list-tree" }], disabled: this.locked,
        onRemove: () => { this.parentValue = ""; this.touch("parentId"); this.renderParent(); this.updateDestination(); },
      });
    }
    if (this.locked) { if (!val) element(this.parentBox, "span", "orbit-board-prop-empty", "None"); return; }
    qBtn(this.parentBox, val ? "Change" : "Choose parent task", () => pickRelatedTasks(this.app, this.plugin, {
      kind: "parent", ends: tk => [tk.id, this.id], exclude: [this.id], selected: val ? [val] : [], title: "Choose parent task", tasks: this.draftRelations(),
      onApply: id => { this.parentValue = id; this.touch("parentId"); this.renderParent(); this.updateDestination(); },
    }), { icon: val ? "" : "plus" });
  }

  renderChildren() {
    if (!this.childrenBox) return;
    const typed = this.childInput?.value || "";
    this.clearBox(this.childrenBox);
    const byId = taskRelations(this.plugin.snapshot()).byId;
    sortableList(this.plugin, this.childrenBox, {
      rows: this.children.map((c, i) => c.id ? taskListRow(byId.get(c.id), c.id, null) : { id: `new:${i}`, icon: "plus-circle", title: c.title, meta: t("New subtask") }),
      focusKey: "editor-child", removeLabel: "Remove subtask", empty: this.locked ? t("None") : "", run: this.runAttempt,
      onRemove: this.locked ? null : id => { this.children = this.children.filter((c, i) => (c.id || `new:${i}`) !== id); this.renderChildren(); },
    });
    if (this.locked) return;
    const line = element(this.childrenBox, "div", "orbit-board-new-child"), title = this.childInput = input(line, "text", typed);
    title.placeholder = t("New subtask title");
    title.maxLength = 300;
    title.setAttribute("aria-label", title.placeholder);
    const add = () => { if (this.addTypedChild()) this.childInput.focus(); };
    title.addEventListener("keydown", e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); add(); } });
    const adder = qBtn(line, "Add", add);
    const ready = () => { adder.disabled = !title.value.trim(); };
    title.addEventListener("input", ready);
    ready();
    qBtn(this.childrenBox, "Choose subtasks", () => {
      const chosen = this.children.filter(c => c.id).map(c => c.id);
      pickRelatedTasks(this.app, this.plugin, {
        kind: "parent", ends: tk => [this.id, tk.id], exclude: [this.id], selected: chosen, multiple: true, title: "Choose subtasks", tasks: this.draftRelations(),
        onApply: ids => { this.children = [...this.children.filter(c => !c.id || ids.includes(c.id)), ...ids.filter(id => !chosen.includes(id)).map(id => ({ id }))]; this.renderChildren(); },
      });
    }, { focus: "editor-children-add" });
  }

  addTypedChild() {
    const title = this.childInput?.value.trim();
    if (!title) return false;
    this.children = [...this.children, { title }];
    this.childInput.value = "";
    this.renderChildren();
    return true;
  }

  renderRelated() {
    if (!this.relatedBox) return;
    this.clearBox(this.relatedBox);
    const snap = this.plugin.snapshot(), byId = taskRelations(snap).byId, api = this.plugin.provider?.() || null;
    const cur = this.id ? byId.get(this.id) : null;
    const draftRec = { ...(cur || { id: this.id }), values: { ...cur?.values, related: this.related } };
    const quarantined = Boolean(cur && isQuarantinedTask(snap, cur));
    const accRef = cur?.source?.path ? noteAccessRefusal(this.app, api, cur.source.path, { action: "edit", actor: snap.actor, doc: docPolicyOf(cur) }) : null;
    const locked = this.locked || quarantined || Boolean(accRef) || Boolean(cur && !canWriteTask(cur, snap.actor, true, api, this.app));
    const reason = accRef?.text || (quarantined ? t("Stored in a quarantined note: {title}", { title: plainTitleOf(cur) }) : "");
    const ownRows = this.related.map(id => {
      const row = taskListRow(byId.get(id), id, null);
      return locked ? { ...row, removeDisabled: true, ...(reason ? { removeHint: reason, hint: row.hint || reason } : {}) } : row;
    });
    const inRows = this.incoming.filter(id => !this.related.includes(id)).map(id => {
      const link = relatedLinkState(snap, this.plugin, draftRec, id), row = taskListRow(byId.get(id), id, null);
      return !link.canRemove
        ? { ...row, removable: true, removeDisabled: true, removeHint: link.reason, hint: link.reason }
        : { ...row, removable: false, hint: t("Stored on the other task: remove it there.") };
    });
    sortableList(this.plugin, this.relatedBox, {
      rows: [...ownRows, ...inRows], focusKey: "editor-related", removeLabel: "Remove related task", empty: locked ? t("None") : "",
      run: this.runAttempt,
      onRemove: locked ? null : id => { this.related = this.related.filter(i => i !== id); this.touch("related"); this.renderRelated(); },
    });
    if (this.locked) return;
    qBtn(this.relatedBox, "Add related tasks", () => pickRelatedTasks(this.app, this.plugin, {
      kind: "related", ends: tk => [this.id, tk.id], exclude: [this.id, ...this.incoming], selected: this.related, multiple: true, title: "Related tasks", tasks: this.draftRelations(),
      onApply: ids => { this.related = mergeOrder(this.related, ids, 100); this.touch("related"); this.renderRelated(); },
    }), { focus: "editor-related-add" });
  }

  renderDecision() {
    if (!this.decisionBox) return;
    this.clearBox(this.decisionBox);
    const snap = this.plugin.snapshot(), val = this.decisionValue, state = this.decisionShown = this.decisionLoadState(snap);
    if (val) {
      const dec = state === "here" ? decisionOf(snap, taskRelations(snap), val) : null;
      const label = dec ? plainTitleOf(dec) : t(state === "error" ? "Could not load this decision" : state === "loading" ? "Loading decision" : "Unavailable decision");
      chipList(this.decisionBox, { items: [{ id: val, label, icon: "vote" }], disabled: this.locked, onRemove: () => { this.decisionValue = ""; this.touch("decisionId"); this.renderDecision(); } });
      if (state === "error" && !this.locked) qBtn(this.decisionBox, "Retry", () => retryCold(this.plugin, "decision", val), { icon: "", focus: "editor-decision-retry" });
    }
    if (this.locked) { if (!val) element(this.decisionBox, "span", "orbit-board-prop-empty", "None"); return; }
    qBtn(this.decisionBox, val ? "Change" : "Link decision", () => pickDecision(this.app, {
      decisions: this.plugin.snapshot().decisions, selected: val, onApply: id => { this.decisionValue = id; this.touch("decisionId"); this.renderDecision(); },
    }), { icon: val ? "" : "vote" });
  }

  decisionLoadState(snap) {
    if (!this.decisionValue) return "";
    if (decisionOf(snap, taskRelations(snap), this.decisionValue)) return "here";
    const cold = coldRecord(this.plugin, "decision", this.decisionValue);
    return cold?.error ? "error" : cold?.loading ? "loading" : "missing";
  }

  renderBlocked() {
    if (!this.blockedBox) return;
    this.clearBox(this.blockedBox);
    const byId = taskRelations(this.plugin.snapshot()).byId;
    sortableList(this.plugin, this.blockedBox, {
      rows: this.blockedBy.map(id => taskListRow(byId.get(id), id, null)), empty: this.locked ? t("None") : "", focusKey: "editor-blocked", removeLabel: "Remove prerequisite",
      run: this.runAttempt,
      onMove: this.locked ? null : order => { this.blockedBy = order; this.touch("blockedBy"); this.renderBlocked(); },
      onRemove: this.locked ? null : id => { this.blockedBy = this.blockedBy.filter(i => i !== id); this.touch("blockedBy"); this.renderBlocked(); },
    });
    if (this.locked) return;
    qBtn(this.blockedBox, "Add prerequisites", () => pickRelatedTasks(this.app, this.plugin, {
      kind: "blocks", ends: tk => [tk.id, this.id], exclude: [this.id], selected: this.blockedBy, multiple: true, title: "Blocked by", tasks: this.draftRelations(),
      onApply: ids => { this.blockedBy = mergeOrder(this.blockedBy, ids); this.touch("blockedBy"); this.renderBlocked(); },
    }), { focus: "editor-blocked-add" });
  }

  confirmDue() {
    if (!this.dueSuggested) return;
    this.dueSuggested = false;
    this.dueHint?.remove();
    this.dueHint = null;
    if (this.dueField) delete this.dueField.dataset.suggested;
  }

  renderSourceLink() {
    const rec = this.candidate, path = rec.source?.path || rec.values.note || "";
    const from = element(this.hero, "p", "orbit-ui-meta orbit-board-convert-from");
    element(from, "span", "", "Source:");
    kit.button(from, {
      label: [friendly(fileName(path)), ...breadcrumb(rec)].filter(Boolean).join(" › "), variant: "link",
      onClick: () => { void this.attempt("Open source", async () => { await openSourceById(this.plugin, rec.id); this.close(); }); },
    }).classList.add("orbit-ui-meta-plain");
  }

  renderQuote() {
    if (!this.quote) return;
    if (this.quoteOwner) this.renderOwner.removeChild(this.quoteOwner);
    this.quoteOwner = new Component();
    this.renderOwner.addChild(this.quoteOwner);
    this.quoteState ||= { expanded: false };
    this.quote.replaceChildren();
    this.quote.setAttribute("aria-label", t("Source text"));
    clampMarkdown(this.plugin, this.quote, sourceMarkdown(this.candidate), this.candidate.source?.path, this.quoteOwner, this.quoteState, "orbit-board-convert-quote-body");
  }

  async convert() {
    if (this.existing) return;
    this.saving = true;
    try {
      const values = {
        title: String(this.rawField("title")).trim(), description: this.rawField("description"), status: this.statusValue,
        assignees: [...this.selectedAssignees], priority: this.rawField("priority"), due: this.rawField("due"),
        project: String(this.rawField("project")).trim(), cycle: String(this.rawField("cycle")).trim(), labels: [...new Set(this.rawField("labels"))],
      };
      if (!values.title) throw new Error("Enter a title.");
      if (!values.description.trim()) delete values.description;
      const notes = [], api = await this.plugin.readyProvider(true), live = api.get("task", this.candidate.id);
      if (!live || conflicted(live)) throw new Error("Source is unavailable.");
      if (typeof api.workspace?.promote !== "function") throw new Error("Update and enable Orbit Identity first.");
      const targetPath = taskCreateTargetPath(this.app, api, this.plugin.snapshot(), values, { candidate: live });
      if (targetPath) await assertNoteAccess(this.app, api, targetPath, { action: "edit" });
      let reused;
      const task = await api.workspace.promote(this.candidate.id, values, { notes, onReuse: prior => { reused = prior; } });
      if (reused) { this.reused = reused; return; }
      this.created = task;
      this.saved = true;
      this.plugin.notify();
      if (notes.length && !this.disposed) this.showCreated(notes[0]);
      else this.close();
    } finally { this.finishSave(); if (!this.disposed) this.updateLive(); }
  }

  showCreated(reason) {
    for (const n of [...this.contentEl.children]) if (n !== this.hero) n.remove();
    const done = kitControls().banner(this.contentEl, {
      tone: "success",
      live: true,
      text: t("Created task “{title}”", { title: plainTitleOf(this.created) }),
    }).el;
    done.classList.add("orbit-board-dialog-status");
    element(this.contentEl, "p", "orbit-board-convert-note").textContent = t(
      "The source was not pinned ({reason}). If its text changes, the task may lose its link to it.",
      { reason: errorText(new Error(reason)).replace(/[。.]+$/u, "") },
    );
    const { end } = this.footer(), id = this.created.id;
    kitButton(end, "Open details", () => { this.close(); void this.plugin.run("Open details", () => this.plugin.openTask(id)); }, { mods: ["quiet"] });
    this.primary = kitButton(end, "Close", () => this.close(), { mods: ["primary"] });
    this.primary.focus();
  }

  unsaved() {
    if (!this.initialControls) return null;
    const values = changedFields(this.initialControls, Object.fromEntries(Object.keys(this.fields).map(f => [f, this.rawField(f) ?? null])));
    const typed = Object.fromEntries(RICH_FIELDS.map(f => [f, this.fields[f]?.el?.draft]).filter(([, text]) => text));
    const children = copy(this.children), childTitle = this.childInput?.value || "";
    return Object.keys({ ...values, ...typed }).length || children.length || childTitle ? { values, typed, children, childTitle } : null;
  }

  restore({ values, typed, children, childTitle }) {
    for (const [field, value] of Object.entries(values)) if (this.fields[field]?.set) this.setField(field, value);
    if (this.childInput) {
      this.children = children;
      this.childInput.value = childTitle;
      this.renderChildren();
    }
    if (Object.keys(typed).length) this.showMoreFields();
    for (const [field, text] of Object.entries(typed)) if (this.fields[field]?.el) this.fields[field].el.draft = text;
    this.updateDestination();
    this.updateLive();
  }

  takeDraft(draft) {
    if (this.saving || this.unsaved()) throw new Error("This mention is open in another dialog. Finish or close that dialog, then choose Undo again.");
    this.restore(draft);
  }

  reopenDraft() {
    const { plugin, record, defaults, options: { reopen } } = this, draft = this.unsaved();
    if (!draft) return null;
    return () => {
      if (reopen) { reopen(draft); return; }
      const editor = new TaskEditorModal(plugin, record, defaults);
      editor.open();
      editor.restore(draft);
    };
  }

  report() { const done = this.done; this.done = null; done?.(this.created || this.existing || null, !this.created); }
  finishSave() { super.finishSave(); if (this.disposed) this.report(); }
  onClose() { super.onClose(); if (!this.saving) this.report(); }

  updateDestination() {
    if (!this.destination) return;
    let text = "";
    if (this.record) {
      text = this.record.source?.path && !(this.record.source.managed && !this.record.source.personal) ? t("Saved in {path}", { path: friendly(this.record.source.path) }) : "";
    } else {
      const snap = this.plugin.snapshot(), actor = snap.actor || "", status = t(titleCase(this.statusValue || "todo"));
      const login = this.candidate && this.selectedAssignees.includes(actor) ? actor : this.selectedAssignees[0] || actor;
      const parent = !this.selectedAssignees.length && this.parentValue ? taskRelations(snap).byId.get(this.parentValue) : null;
      if (parent?.source?.personal && parent.source.path) text = t("Saved to {path} under “{status}”.", { path: friendly(parent.source.path), status });
      else if (login) text = t("Saved to {path} under “{status}”.", { path: memberTaskNotePath(this.plugin.app, snap, login), status });
    }
    this.destination.textContent = text;
    this.destination.hidden = !text;
    if (this.save) this.updateLive();
  }

  loadLatest() {
    const latest = taskRelations(this.plugin.snapshot()).byId.get(this.id);
    if (!latest) throw new Error("This task is no longer available.");
    if (this.disposed) return;
    const shown = taskFields(this.record), saved = taskFields(latest);
    const own = changedFields(shown, this.inputs());
    if (this.record.source) delete own.assignee;
    this.record = copy(latest);
    this.render();
    for (const [f, v] of Object.entries(own)) if (same(shown[f], saved[f])) this.setField(f, v);
  }

  inputs() {
    const values = {};
    for (const f of TASK_FIELDS) {
      const res = this.resolutions[f]?.value;
      if (res && res !== "edited") { values[f] = copy(this.conflictBase[f][Number(res)].value); continue; }
      const raw = this.rawField(f);
      if (this.record && Object.hasOwn(this.base, f) && same(raw, this.initialControls[f])) { values[f] = copy(this.base[f]); continue; }
      values[f] = f === "archived" ? Boolean(raw) : f === "rank" ? Number(raw) : (f === "labels" || f === "blockedBy") ? [...new Set(raw || [])] : f === "description" ? String(raw ?? "") : String(raw ?? "").trim();
    }
    if ((!this.record || this.record.source) && !same(this.selectedAssignees, this.record?.assignees || [])) values.assignees = [...this.selectedAssignees];
    if (this.supports("links") && (!this.record || this.record.source?.personal) && !same(this.links, this.initialLinks)) values.links = [...this.links];
    if (this.supports("related") && !same(this.related, this.initialRelated)) values.related = [...this.related];
    if (this.supports("children") && this.children.length) values.children = this.children.map(c => c.id ? { id: c.id } : { title: c.title });
    return values;
  }

  draft() {
    const values = this.inputs();
    if (!values.title) throw new Error("Enter a title.");
    if (!Number.isFinite(values.rank)) values.rank = this.record ? this.base.rank : firstRank(this.plugin.snapshot().tasks, this.id);
    if (values.note && !safeNotePath(values.note)) throw new Error("Use a safe vault-relative Markdown path.");
    return values;
  }

  updateLive() {
    const snap = this.plugin.snapshot(), byId = taskRelations(snap).byId, api = this.plugin.provider?.() || null, cur = byId.get(this.id);
    const changed = this.record && (!cur || !same(this.record.heads, cur.heads) || !same(this.base, cur.values) || !same(this.conflictBase, cur.conflicts || {}));
    const live = this.candidate && byId.get(this.candidate.id);
    if (this.candidate) {
      this.existing = this.reused || taskRelations(snap).converted.get(this.candidate.id);
      this.save.hidden = Boolean(this.existing);
      this.openExisting.hidden = !this.existing;
      this.openExisting.disabled = this.saving;
    }
    if (live && !same(live.heads, this.candidate.heads)) { this.candidate = copy(live); this.renderQuote(); }
    const missing = Boolean(this.candidate) && snap.available && !live, assignees = [...(this.selectedAssignees || [])];
    const targetPath = cur?.source?.path || (!this.record && api
      ? taskCreateTargetPath(this.app, api, snap, { assignees, assignee: assignees[0] || "", parentId: String(this.rawField("parentId") || "") }, { candidate: this.candidate })
      : "");
    const accRef = targetPath && api ? noteAccessRefusal(this.app, api, targetPath, { action: "edit", actor: snap.actor, ...(cur ? { doc: docPolicyOf(cur) } : {}) }) : null;
    const quarantined = Boolean(cur && isQuarantinedTask(snap, cur));
    const msg = this.existing ? "This mention is already a task. Your text is still here and was not saved." : this.error
      || (this.unsupported.length ? t("Cannot resolve these fields in this version: {fields}. Update the plugin; no write is allowed.", { fields: this.unsupported.map(fieldLabel).join(", ") })
        : !snap.canWrite ? snap.reason : missing ? "Source is unavailable."
        : quarantined ? t("Stored in a quarantined note: {title}", { title: plainTitleOf(cur) }) : accRef ? accRef.text
        : changed ? "This task changed elsewhere. Your inputs are kept. Review the latest values before saving."
        : conflicted(this.record) ? "Normal edits are blocked until all conflicts are explicitly resolved." : "");
    this.setStatus(this.live, msg, this.error ? "error" : "warning");
    if (this.decisionBox && this.decisionLoadState(snap) !== this.decisionShown) this.renderDecision();
    this.latest.hidden = !changed;
    const latestKey = changed ? JSON.stringify([cur?.heads, cur?.values]) : "";
    if (latestKey !== this.latestKey) {
      this.latestKey = latestKey;
      this.latestBody.replaceChildren();
      if (changed && cur) {
        for (const f of TASK_FIELDS) { element(this.latestBody, "dt", "", fieldLabel(f)); element(this.latestBody, "dd", "").textContent = fieldValue(f, cur.values[f], snap); }
      } else if (changed) element(this.latestBody, "dd", "", "Task unavailable");
    }
    this.reload.hidden = !changed;
    this.reload.disabled = !snap.available || this.saving;
    this.save.disabled = Boolean(this.existing) || !snap.canWrite || (cur && !canWriteTask(cur, snap.actor, true, api, this.app)) || quarantined || Boolean(accRef) || this.unsupported.length > 0 || this.saving || missing;
  }

  async submit() {
    this.saving = true;
    try {
      const draft = this.draft();
      let api, patch = draft, resolve = false, heads = null;
      if (this.record) {
        const res = await guardTaskWrite(this.plugin, this.app, this.id, { resolve: true, follow: true, missingMsg: "Task unavailable. Your inputs are kept." });
        api = res.api;
        const cur = res.current;
        if (!same(this.conflictBase, cur.conflicts || {})) throw new Error("The conflict state changed. Review and explicitly reload the latest task; your inputs are kept.");
        const cKeys = Object.keys(this.conflictBase);
        if (this.unsupported.length) throw new Error("This version cannot resolve all conflicting fields.");
        for (const k of cKeys) if (!this.resolutions[k]?.value) throw new Error(t("Choose a resolution for {field}.", { field: fieldLabel(k) }));
        patch = changedFields(this.base, draft);
        for (const k of cKeys) patch[k] = draft[k];
        assertUnchanged(taskFields(this.record), taskFields(cur), Object.keys(patch).filter(k => !cKeys.includes(k)));
        heads = cur.heads;
        resolve = cKeys.length > 0;
        if (this.inline) for (const k of Object.keys(patch)) if (!INLINE_FIELDS.has(k) && k !== "assignees") delete patch[k];
        for (const f of ["parentId", "permission", "archived"]) if (!Object.hasOwn(this.base, f) && same(this.rawField(f), this.initialControls[f])) delete patch[f];
      } else {
        api = await this.plugin.readyProvider(true);
        const targetPath = taskCreateTargetPath(this.app, api, this.plugin.snapshot(), patch);
        if (targetPath) await assertNoteAccess(this.app, api, targetPath, { action: "edit" });
      }
      let result = null;
      try { if (Object.keys(patch).length) result = await api.mutate("task", this.id, patch, { resolve, ...(heads ? { expectedHeads: heads } : {}) }); }
      catch (err) {
        if ((patch.related || patch.children) && /Unsupported native task field/.test(String(err?.message || ""))) throw new Error(t("Update Orbit Identity to save related tasks and subtasks."));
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
      const kept = [];
      for (const id of this.initialRelated.filter(o => !this.related.includes(o) && result?.relatedIds?.includes(o))) {
        await removeRelation(this.plugin, "related", this.id, id).catch(err => { kept.push(errorText(err)); });
      }
      if (kept.length) announce(this.plugin, kept.join(" "), "error");
      this.saved = true;
      this.close();
    } finally { this.finishSave(); if (!this.disposed) this.updateLive(); }
  }
}

function announce(plugin, text, tone = "success", action = null) {
  const view = (plugin.app.workspace?.getLeavesOfType?.(VIEW_TYPE) || []).map(l => l.view).find(v => typeof v?.showStatus === "function" && canShowStatus(v));
  if (view) view.showStatus(text, tone, action); else new Notice(text);
}

function conversionOf(plugin, record, handled = new Set()) {
  const open = conversionsOf(plugin), running = open.get(record.id);
  if (running) {
    for (const tell of handled) running.handled.add(tell);
    return running;
  }
  const defaults = {
    title: record.values.title || "", assignees: [...(record.assignees || [])],
    assignee: record.assignees?.[0] || "", priority: record.values.priority || "none", status: "todo",
  };
  const conversion = { handled };
  conversion.result = new Promise(resolve => {
    const done = (task, reused) => {
      open.delete(record.id);
      if (task && !reused) {
        const title = plainTitleOf(task);
        announce(plugin, t("Created task “{title}”", { title: title.length > 40 ? `${title.slice(0, 39)}…` : title }), "success", {
          label: t("Open details"), run: () => plugin.openTask(task.id),
        });
      }
      if (task) for (const tell of handled) tell(task);
      resolve(task || null);
      plugin.notify?.();
    };
    const reopen = draft => conversionOf(plugin, conversion.editor.candidate, handled).editor.takeDraft(draft);
    conversion.editor = new TaskEditorModal(plugin, null, defaults, { convert: record, done, reopen });
  });
  open.set(record.id, conversion);
  try { conversion.editor.open(); } catch (err) { open.delete(record.id); throw err; }
  return conversion;
}

function openConvertTask(plugin, record, onTask = null) {
  const tracked = taskRelations(plugin.snapshot()).converted.get(record.id);
  if (tracked) { onTask?.(tracked); return Promise.resolve(tracked); }
  try { return conversionOf(plugin, record, new Set(onTask ? [onTask] : [])).result; }
  catch (err) { return Promise.reject(err); }
}

module.exports = { TaskEditorModal, conversionPending, openConvertTask };
