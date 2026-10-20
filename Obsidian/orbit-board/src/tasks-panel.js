"use strict";

// Tasks tab: OrbitBoardView methods applied by plugin.js.
const { setIcon } = require("obsidian");
const { canEdit } = require("../../orbit-collab-core/permissions");
const { t } = require("../../orbit-collab-core/i18n");
const { STATUSES } = require("./core");
const {
  DRAG_TYPE, OTHER_ASSIGNEES, CORE_STATUSES, element, button, iconButton, input, titleCase, conflicted, same, copy, taskTitle, richText,
  renderMarkdown, hierarchy, memberEntries, assigneesOf, hasOnlyUnregisteredAssignees, between, isOverdue, dueLabel,
  subtaskProgress, taskLocation, openTaskLocation, pickAssignees, iconLabel,
} = require("./ui");
const { TaskEditorModal } = require("./task-modals");

// Status columns sit side by side from about 880px of leaf width; the lower bound avoids flipping at the scrollbar edge.
const WIDE = 880, NARROW = 840, MAX_DEPTH = 3;

const tasksPanel = {
  groupEntries(snapshot, includeOther = false) {
    if (this.state.groupBy === "status") return [...CORE_STATUSES, "backlog", "canceled"].map((id) => [id, titleCase(id)]);
    const members = memberEntries(snapshot);
    const entries = [["", "Unassigned"], ...members];
    const known = new Set(members.map(([id]) => id));
    if (includeOther && snapshot.tasks.some(task => hasOnlyUnregisteredAssignees(task, known))) {
      entries.push([OTHER_ASSIGNEES, "Other assignments"]);
    }
    return entries;
  },

  // Columns on wide leaves, stacked lists on narrow ones, until the header list/board toggle picks a layout.
  syncTaskLayout() {
    const layout = this.taskLayout ||= { auto: true, applied: this.layout, wide: false };
    if (this.layout !== layout.applied) layout.auto = false;
    const width = this.contentEl?.clientWidth || 0;
    if (layout.auto && width) {
      layout.wide = width >= (layout.wide ? NARROW : WIDE);
      this.layout = layout.wide ? "board" : "list";
    }
    layout.applied = this.layout;
    this.board.classList.toggle("is-list", this.layout === "list");
    const Observer = this.contentEl?.ownerDocument?.defaultView?.ResizeObserver;
    if (this.taskResize || typeof Observer !== "function") return;
    let frame = 0;
    this.taskResize = new Observer(() => {
      const view = this.contentEl.ownerDocument.defaultView;
      if (frame || !this.taskLayout.auto || this.mode !== "tasks") return;
      frame = view.requestAnimationFrame(() => {
        frame = 0;
        const size = this.contentEl.clientWidth;
        if (size && (size >= (this.taskLayout.wide ? NARROW : WIDE)) !== this.taskLayout.wide && this.mode === "tasks" && !this.plugin.dragged) {
          if (typeof this.refreshSafely === "function") this.refreshSafely(); else this.renderData();
        }
      });
    });
    this.taskResize.observe(this.contentEl);
    this.register(() => { this.taskResize?.disconnect(); this.taskResize = null; });
  },

  renderTasks(tasks, snapshot) {
    this.syncTaskLayout();
    const members = new Set(memberEntries(snapshot).map(([id]) => id)), byStatus = this.state.groupBy === "status";
    const all = new Map(snapshot.tasks.map(record => [record.id, record]));
    for (const [key, label] of this.groupEntries(snapshot, true)) {
      const other = key === OTHER_ASSIGNEES, fold = `${this.state.groupBy}:${key}`;
      const groupTasks = tasks.filter(task => other ? hasOnlyUnregisteredAssignees(task, members) : this.state.groupBy === "assignee" && task.assignees?.length ? task.assignees.includes(key) : (task.values[this.state.groupBy] || "") === key);
      const column = element(this.board, "details", "orbit-board-column");
      column.dataset.group = key;
      column.open = this.folded.has(fold) ? !this.folded.get(fold) : byStatus ? CORE_STATUSES.includes(key) : groupTasks.length > 0;
      column.classList.toggle("is-secondary", byStatus && !CORE_STATUSES.includes(key));
      column.addEventListener("toggle", () => this.folded.set(fold, !column.open));
      // A collapsed strip opens from anywhere on it, not only from its rotated header.
      column.addEventListener("click", (event) => { if (!column.open && !event.target.closest?.("summary")) column.open = true; });
      const header = element(column, "summary", "orbit-board-column-header");
      const dot = element(header, "span", "orbit-board-status-dot");
      dot.dataset.status = byStatus ? key : "assignee";
      // Member aliases are user content and are never passed through the catalog.
      const name = byStatus || !key || other ? t(label) : label;
      element(header, "h3").textContent = name;
      element(header, "span", "orbit-board-count", groupTasks.length);
      const add = iconButton(this.plugin, header, "plus", t("Add task to {label}", { label: name }), () => this.openEditor(null, { [this.state.groupBy]: key }));
      add.addEventListener("click", event => event.preventDefault());
      add.disabled = !snapshot.canWrite || other;
      add.hidden = other;
      const list = element(column, "div", "orbit-board-card-list");
      // Children render under a parent in the same list; a collapsed parent hides its subtree.
      const ids = new Set(groupTasks.map(record => record.id)), childCount = new Map();
      for (const record of groupTasks) {
        const parentId = record.values.parentId;
        if (parentId && parentId !== record.id && ids.has(parentId)) childCount.set(parentId, (childCount.get(parentId) || 0) + 1);
      }
      let hiddenBelow = Infinity;
      for (const { record, depth } of hierarchy(groupTasks)) {
        if (depth > hiddenBelow) continue;
        hiddenBelow = Infinity;
        const parentId = record.values.parentId;
        const parentTask = depth === 0 && parentId && parentId !== record.id ? all.get(parentId) || null : null;
        this.renderCard(list, record, groupTasks, groupTasks.indexOf(record), key, snapshot, depth, { children: childCount.get(record.id) || 0, parentTask });
        if (childCount.get(record.id) && this.folded.get(`children:${record.id}`)) hiddenBelow = depth;
      }
      if (!groupTasks.length) element(list, "p", "orbit-board-empty", "No matching tasks");
      column.addEventListener("dragover", (event) => {
        if (!other && this.plugin.dragged && snapshot.canWrite) { event.preventDefault(); column.classList.add("is-drop-target"); if (event.dataTransfer) event.dataTransfer.dropEffect = "move"; }
      });
      column.addEventListener("dragleave", (event) => { if (!column.contains(event.relatedTarget)) column.classList.remove("is-drop-target"); });
      column.addEventListener("drop", (event) => {
        if (other) return;
        event.preventDefault();
        column.classList.remove("is-drop-target");
        const id = this.plugin.dragged;
        const expectedHeads = this.plugin.dragHeads;
        this.plugin.dragged = null;
        this.plugin.dragHeads = null;
        if (!id || event.dataTransfer?.getData(DRAG_TYPE) !== id) return;
        const card = event.target.closest?.(".orbit-board-card");
        const over = card ? groupTasks.findIndex((task) => task.id === card.dataset.taskId) : -1;
        const below = card && event.clientY > card.getBoundingClientRect().top + card.getBoundingClientRect().height / 2;
        const beforeId = over < 0 ? null : below ? groupTasks.slice(over + 1).find((task) => task.id !== id)?.id || null : groupTasks[over].id;
        if (beforeId === id) return;
        void this.runTask("Move task", () => this.move(id, key, beforeId, expectedHeads));
      });
    }
  },

  renderCard(parent, task, siblings, index, groupKey, snapshot, depth = 0, { children = 0, parentTask = null } = {}) {
    const value = task.values, level = Math.min(depth, MAX_DEPTH);
    const card = element(parent, "article", "orbit-board-card");
    card.dataset.taskId = task.id;
    card.dataset.priority = value.priority || "none";
    card.dataset.depth = String(level);
    card.style.setProperty("--orbit-depth", level);
    card.tabIndex = 0;
    card.dataset.focusKey = `${task.id}-card`;
    const writable = snapshot.canWrite && canEdit(task, snapshot.actor);
    card.draggable = writable;
    card.addEventListener("dragstart", (event) => {
      if (!writable || !event.dataTransfer || event.target.closest?.("button, input, select, textarea, a, .orbit-discussion")) { event.preventDefault(); return; }
      this.plugin.dragged = task.id;
      this.plugin.dragHeads = [...task.heads];
      event.dataTransfer.setData(DRAG_TYPE, task.id);
      event.dataTransfer.effectAllowed = "move";
      card.classList.add("is-dragging");
    });
    card.addEventListener("dragend", () => {
      this.plugin.dragged = null;
      this.plugin.dragHeads = null;
      card.classList.remove("is-dragging");
      for (const column of this.board.querySelectorAll(".is-drop-target")) column.classList.remove("is-drop-target");
      this.plugin.notify();
    });
    // Keyboard on the focused card: Enter opens details; Alt+ArrowUp/Down reorders in Manual rank order.
    card.addEventListener("keydown", (event) => {
      if (event.target !== card) return;
      if (/^Enter$/.test(event.key)) { event.preventDefault(); void this.runTask("Task details", () => this.plugin.openTask(task.id)); return; }
      if (!event.altKey || !/^Arrow(Up|Down)$/.test(event.key)) return;
      event.preventDefault();
      const step = /Up$/.test(event.key) ? -1 : 1;
      const blocked = !writable ? "You do not have permission to edit this item." : groupKey === OTHER_ASSIGNEES ? "Other assignments is a display group, not a member. Choose a member or Unassigned."
        : task.source && !task.source.managed ? "Inline tasks follow their source order." : this.state.sortBy !== "rank" ? "Choose Manual rank to reorder" : "";
      if (blocked) { this.showStatus?.(`${t("Move task")}: ${t(blocked)}`); return; }
      if (index + step < 0 || index + step >= siblings.length) return;
      void this.runTask("Move task", () => this.move(task.id, groupKey, step < 0 ? siblings[index - 1]?.id || null : siblings[index + 2]?.id || null, task.heads, true));
    });
    if (!["mention", "request"].includes(task.nativeKind)) {
      const check = input(card, "checkbox", value.status === "done"); check.className = "orbit-board-check"; check.setAttribute("aria-label", t("Toggle {title}", { title: taskTitle(task) })); check.disabled = !writable;
      check.dataset.focusKey = `${task.id}-toggle`;
      check.addEventListener("change", () => {
        if (check.ownerDocument.activeElement === check) this.pendingFocusKey = check.dataset.focusKey;
        void this.runTask("Toggle task", async () => {
          const api = await this.plugin.readyProvider(true);
          if (!canEdit(api.get("task", task.id), api.getActor())) throw new Error("You do not have permission to edit this item.");
          if (task.source) await api.workspace.toggleTask(task.id, task.heads);
          else await api.mutate("task", task.id, { status: check.checked ? "done" : "todo" }, { expectedHeads: task.heads });
        }, check);
      });
    }
    const main = element(card, "div", "orbit-board-card-main");
    if (parentTask) {
      const crumb = button(main, "", () => { void this.runTask("Task details", () => this.plugin.openTask(parentTask.id)); }, "orbit-board-card-parent");
      crumb.textContent = `↳ ${taskTitle(parentTask)}`;
      crumb.title = t("Open parent task");
      crumb.dataset.focusKey = `${task.id}-parent`;
    }
    const title = element(main, "div", "orbit-board-row-title");
    renderMarkdown(this.app, title, richText(task), task.source?.path || value.note, this.cardsOwner);
    title.addEventListener("click", (event) => {
      if (event.target.closest?.("a, button, input, .internal-link, .external-link, .tag, .orbit-board-card-actions")) return;
      void this.runTask("Task details", () => this.plugin.openTask(task.id));
    });
    // Hover and focus toolbar over the end of the title: one jump to the source, edit, subtask, decision.
    const actions = element(title, "div", "orbit-board-card-actions");
    if (taskLocation(task)) this.taskButton(actions, task, "arrow-up-right", "Open in document", "jump", () => openTaskLocation(this.plugin, task));
    this.taskButton(actions, task, "pencil", "Edit task", "edit", () => this.openEditor(task)).disabled = !writable;
    const subtask = this.taskButton(actions, task, "list-plus", "Add subtask", "subtask", () => this.openEditor(null, { parentId: task.id, assignee: assigneesOf(task)[0] || "", assignees: assigneesOf(task) }));
    subtask.disabled = !writable;
    const decision = this.taskButton(actions, task, "vote", value.decisionId ? "View linked decision" : "Propose decision", "decision", () => value.decisionId ? this.plugin.openDecision(value.decisionId) : this.plugin.propose(task.id));
    decision.disabled = !value.decisionId && !writable;
    // One compact meta row. Project, cycle, labels, rank, permissions, dependencies and archive state stay in the details view.
    // The empty-assignee "+" is offered only to people who can assign; it stays subdued until the card is hovered or focused.
    const meta = element(main, "div", "orbit-board-card-meta");
    const people = this.renderPeople(meta, assigneesOf(task), snapshot, writable ? () => pickAssignees(this.plugin, task, action => this.runTask("Assign members", action)) : null, { limit: 3, placeholder: writable });
    if (this.state.groupBy !== "status") {
      const status = element(meta, "span", "orbit-board-card-status");
      element(status, "span", "orbit-board-status-dot").dataset.status = value.status;
      element(status, "span", "", titleCase(value.status));
    }
    if (["high", "urgent"].includes(value.priority)) {
      const label = t("Priority: {priority}", { priority: t(titleCase(value.priority)) });
      iconLabel(meta, "orbit-board-flag", "flag", label).title = label;
    }
    if (value.due) {
      const due = iconLabel(meta, "orbit-board-due", "calendar", dueLabel(value.due), false);
      due.title = t("Due {date}", { date: value.due });
      due.classList.toggle("is-overdue", isOverdue(value));
    }
    const progress = subtaskProgress(task, snapshot.tasks), count = progress.total ? `${progress.done}/${progress.total}` : "";
    if (children) {
      const folded = Boolean(this.folded.get(`children:${task.id}`));
      const toggle = button(meta, "", () => { this.folded.set(`children:${task.id}`, !folded); this.renderData(); }, "orbit-board-subtasks");
      setIcon(element(toggle, "span", "orbit-board-glyph"), folded ? "chevron-right" : "chevron-down");
      if (count) element(toggle, "span", "", count);
      const text = t(folded ? "Show {count} subtasks" : "Hide {count} subtasks", { count: children });
      toggle.title = text; toggle.setAttribute("aria-label", text); toggle.setAttribute("aria-expanded", String(!folded));
      toggle.dataset.focusKey = `${task.id}-subtasks`;
    } else if (count) {
      iconLabel(meta, "orbit-board-subtasks", "list-checks", count, false).title = t("{done} of {total} subtasks done", progress);
    }
    // The comment toggle carries the comment count, so it ends the meta row and stays visible once a task has comments.
    const comment = element(meta, "span", "orbit-board-card-comment");
    this.discussion(card, task, "task", groupKey, comment);
    // An unassigned card with nothing else to show reserves no meta row: the "+" and the comment toggle
    // join the hover/focus toolbar, still reachable by mouse and keyboard. Without Orbit Comments there is no toggle.
    const toggle = comment.children[0], quiet = !toggle || (toggle.getAttribute?.("aria-expanded") !== "true"
      && !toggle.classList?.contains("has-draft") && toggle.querySelector?.(".orbit-discussion-count")?.hidden !== false);
    if (!toggle) comment.remove();
    if (!assigneesOf(task).length && meta.children.length === (toggle ? 2 : 1) && quiet) { actions.appendChild(people); if (toggle) actions.appendChild(comment); meta.remove(); }
  },

  // Icon control whose failures appear in this view's status line under the action's own label.
  taskButton(parent, task, icon, label, key, action) {
    const control = button(parent, "", () => { void this.runTask(label, action, control); }, "orbit-board-icon-button clickable-icon");
    setIcon(control, icon); control.title = t(label); control.setAttribute("aria-label", t(label));
    control.dataset.focusKey = `${task.id}-${key}`;
    return control;
  },

  // Errors of explicit card actions go to the view's inline status line, never to a corner toast.
  runTask(label, action, control) {
    return this.plugin.run(label, action, control, this);
  },

  openEditor(record, defaults = {}) {
    new TaskEditorModal(this.plugin, record, defaults, { manualRank: this.state.sortBy === "rank" }).open();
  },

  async move(id, groupKey, beforeId, expectedHeads, rankOnly = false) {
    if (groupKey === OTHER_ASSIGNEES) throw new Error("Other assignments is a display group, not a member. Choose a member or Unassigned.");
    const state = copy(this.state);
    const api = await this.plugin.readyProvider(true);
    if (!same(state, this.state)) throw new Error("The board filters, grouping or sort changed during the move. Retry in the current view.");
    const task = api.get("task", id);
    if (!task || conflicted(task)) throw new Error("The task is missing or has unresolved conflicts. Refresh and resolve it before moving.");
    if (!canEdit(task, api.getActor())) throw new Error("You do not have permission to edit this item.");
    if (!expectedHeads || !same(expectedHeads, task.heads)) throw new Error("The task changed since it was displayed. Review its current column and retry the move.");
    const snapshot = this.plugin.snapshot();
    if (!snapshot.canWrite) throw new Error(snapshot.reason);
    const field = this.state.groupBy;
    if (field === "status" && !STATUSES.includes(groupKey)) throw new Error("Unknown status column.");
    if (rankOnly && task.values[field] !== groupKey) throw new Error("The task changed columns. Reordering will not change its status or assignee.");
    const patch = rankOnly || task.values[field] === groupKey ? {} : { [field]: groupKey };
    if (this.state.sortBy === "rank" && (!task.source || task.source.managed)) {
      const tasks = this.visibleTasks(snapshot).filter((record) => record.id !== id && (record.values[field] || "") === groupKey);
      const index = beforeId ? tasks.findIndex((record) => record.id === beforeId) : tasks.length;
      if (index < 0) throw new Error("The target position changed or is filtered out. Retry the move.");
      const value = between(tasks[index - 1], tasks[index]);
      if (value !== task.values.rank) patch.rank = value;
    }
    if (Object.keys(patch).length) await api.mutate("task", id, patch, { expectedHeads });
    this.plugin.notify();
  },
};

module.exports = { tasksPanel };
