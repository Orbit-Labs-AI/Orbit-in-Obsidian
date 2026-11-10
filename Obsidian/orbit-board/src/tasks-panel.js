"use strict";

// Tasks tab: OrbitBoardView methods applied by plugin.js. The board layout shows one lane per status (or member), each
// scrolling on its own; the list layout is one scroll region with sticky group headers. A card body opens its source
// (details for Orbit-managed tasks); details, the comment toggle and the ⋯ menu are quiet hover actions. Moving and
// reordering are drag and drop.
const { setIcon } = require("obsidian");
const { canEdit } = require("../../orbit-collab-core/permissions");
const { t, language } = require("../../orbit-collab-core/i18n");
const { STATUSES } = require("./core");
const {
  DRAG_TYPE, OTHER_ASSIGNEES, CORE_STATUSES, element, button, input, titleCase, conflicted, same, copy, taskTitle, richText,
  renderMarkdown, memberEntries, assigneesOf, hasOnlyUnregisteredAssignees, between, isOverdue, dueLabel, hierarchy,
  subtaskProgress, taskLocation, openTaskLocation, pickAssignees, iconLabel, chip, openMenu, selectionWithin, fieldValue, rank, nextRank,
  MENTION_KINDS, descendantsOf, documentLinks, noteName, relationRefusal,
} = require("./ui");
const { TaskEditorModal } = require("./task-modals");
const { pickTasks, taskItem, STATUS_TONES, PRIORITY_TONES } = require("../../orbit-collab-core/pickers");
const { warmRecord, linkedDecisions } = require("./decisions-panel");
const { deletedDocument } = require("../../orbit-collab-core/notifications");

// Status lanes sit side by side from about 880px of leaf width; the lower bound avoids flipping at the scrollbar edge.
const WIDE = 880, NARROW = 840, MAX_DEPTH = 3;
// Clicks on these keep their own behavior and never open the source.
const INTERACTIVE = "a, button, input, select, textarea, label, summary, .orbit-board-discussion-slot, .internal-link, .external-link, .tag, .orbit-person";

// A drop on the middle of a card (this share of its height, centred) makes the dragged task its subtask; nearer the
// edges it reorders.
const INTO = 0.5;
// Inline todo lines take their parent from their list indentation in the note; a task patch cannot set it.
const inlineTask = task => Boolean(task?.source && !task.source.managed && !task.source.documentTask);

// Group membership as rendered: a member group lists every task that names the member; other groups compare one field.
function inGroup(task, field, key) {
  return field === "assignee" && assigneesOf(task).length ? assigneesOf(task).includes(key) : (task.values[field] || "") === key;
}
// The patch that moves a card into the group `to`. Between member lanes only the two lanes' members change: the card
// leaves the lane it came from (`from`; null when unknown) and joins `to`, and everyone else stays assigned. Unassigned
// removes only `from`. A journal task holds one assignee.
function groupPatch(task, field, from, to) {
  if (field !== "assignee") return { [field]: to };
  if (!task.source) return { assignee: to };
  return { assignees: [...new Set([...assigneesOf(task).filter(login => from === null || login !== from), ...(to ? [to] : [])])] };
}
// The parent a card is drawn under in its group ("" at the top level): only a parent in the same group nests it.
function drawnParent(record, ids) {
  const parentId = record.values.parentId;
  return parentId && parentId !== record.id && ids.has(parentId) ? parentId : "";
}

const tasksPanel = {
  groupEntries(snapshot, includeOther = false) {
    // Backlog and canceled are lanes only when shown (View options) or filtered for explicitly.
    if (this.state.groupBy === "status") {
      return [...STATUSES].filter(id => CORE_STATUSES.includes(id) || this.showSecondary || this.state.filters.status === id).map((id) => [id, titleCase(id)]);
    }
    const members = memberEntries(snapshot);
    const entries = [["", "Unassigned"], ...members];
    const known = new Set(members.map(([id]) => id));
    if (includeOther && snapshot.tasks.some(task => hasOnlyUnregisteredAssignees(task, known))) {
      entries.push([OTHER_ASSIGNEES, "Other assignments"]);
    }
    return entries;
  },

  // Lanes on wide leaves, one list on narrow ones, until View options picks a layout (kept per device).
  syncTaskLayout() {
    const layout = this.taskLayout ||= { auto: true, applied: this.layout, wide: false };
    if (this.layout !== layout.applied) layout.auto = false;
    const width = this.contentEl?.clientWidth || 0;
    if (layout.auto && width) {
      layout.wide = width >= (layout.wide ? NARROW : WIDE);
      this.layout = layout.wide ? "board" : "list";
    }
    layout.applied = this.layout;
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
          if (typeof this.refreshSafely === "function") this.refreshSafely(true); else this.renderData();
        }
      });
    });
    this.taskResize.observe(this.contentEl);
    this.register(() => { this.taskResize?.disconnect(); this.taskResize = null; });
  },

  renderTasks(tasks, snapshot) {
    this.syncTaskLayout();
    if (this.layout === "whiteboard") { this.renderWhiteboard(tasks, snapshot); return; }
    const lanes = this.layout === "board", field = this.state.groupBy, byStatus = field === "status";
    this.board.classList.toggle("is-lanes", lanes); this.board.classList.toggle("is-scroll", !lanes); this.board.classList.toggle("is-list", !lanes);
    if (!lanes && !tasks.length) { element(this.board, "p", "orbit-ui-empty orbit-board-empty", "No tasks match these filters. Clear the search or choose All."); return; }
    const members = new Set(memberEntries(snapshot).map(([id]) => id)), all = new Map(snapshot.tasks.map(record => [record.id, record])), empty = [];
    for (const [key, label] of this.groupEntries(snapshot, true)) {
      const other = key === OTHER_ASSIGNEES;
      const groupTasks = tasks.filter(task => other ? hasOnlyUnregisteredAssignees(task, members) : inGroup(task, field, key));
      // Member aliases are user content and are never passed through the catalog.
      const name = byStatus || !key || other ? t(label) : label;
      // The list shows only groups with tasks; empty ones collapse into one muted line that still accepts drops.
      if (!lanes && !groupTasks.length) { if (!other) empty.push([key, name]); continue; }
      if (lanes && other && !groupTasks.length) continue;
      const { container, body } = lanes ? this.renderLane(key, name, groupTasks.length, other, snapshot) : this.renderGroup(key, name, groupTasks.length, other, snapshot);
      // Children render under a parent in the same group; a folded parent hides its subtree. Siblings (one drawn parent)
      // are what Alt+Arrow reorders among.
      const ids = new Set(groupTasks.map(record => record.id)), childCount = new Map(), siblings = new Map();
      for (const record of groupTasks) {
        const parentId = drawnParent(record, ids);
        if (parentId) childCount.set(parentId, (childCount.get(parentId) || 0) + 1);
        if (!siblings.has(parentId)) siblings.set(parentId, []);
        siblings.get(parentId).push(record);
      }
      const rows = [];
      let hiddenBelow = Infinity;
      for (const { record, depth } of hierarchy(groupTasks)) {
        if (depth > hiddenBelow) continue;
        hiddenBelow = Infinity;
        rows.push({ record, depth });
        if (childCount.get(record.id) && this.folded.get(`children:${record.id}`)) hiddenBelow = depth;
      }
      // Cards draw a page at a time; a drop below the last drawn card lands before the first card not drawn yet.
      const pager = this.pageRows(body, `tasks:${field}:${key}`, rows, ({ record, depth }) => {
        const parentId = record.values.parentId;
        const parentTask = depth === 0 && parentId && parentId !== record.id ? all.get(parentId) || null : null;
        this.renderCard(body, record, siblings.get(drawnParent(record, ids)) || [], key, snapshot, depth, { children: childCount.get(record.id) || 0, parentTask });
      }, row => row.record.id);
      body.nextHidden = () => pager.next()?.record.id || null;
      if (!groupTasks.length) element(body, "div", "orbit-board-drop-zone", "Drop here");
      this.acceptDrops(container, body, key, other, snapshot);
    }
    if (empty.length) {
      // One muted line naming the empty groups; each name is also a drop target for its group.
      const line = element(this.board, "p", "orbit-board-empty-groups");
      element(line, "span", "orbit-board-empty-groups-label").textContent = t("No tasks: {groups}").split("{groups}")[0];
      empty.forEach(([key, name], index) => {
        const target = element(line, "span", "orbit-board-empty-group");
        target.textContent = `${name}${index < empty.length - 1 ? (language() === "en" ? ", " : "、") : ""}`;
        target.dataset.group = key;
        this.acceptDrops(target, null, key, false, snapshot);
      });
    }
  },

  renderLane(key, name, count, other, snapshot) {
    const lane = element(this.board, "section", "orbit-board-lane");
    lane.dataset.group = key;
    // Named by its heading: Obsidian shows aria-label as a hover tooltip, which a whole lane must not have.
    const title = this.groupHeader(element(lane, "header", "orbit-board-lane-header"), key, name, count, other, snapshot);
    title.id = `${this.uid}-lane-${this.board.children.length}`; lane.setAttribute("aria-labelledby", title.id);
    const body = element(lane, "div", "orbit-board-lane-body"); body.setAttribute("role", "list");
    return { container: lane, body };
  },

  renderGroup(key, name, count, other, snapshot) {
    const fold = `${this.state.groupBy}:${key}`;
    const group = element(this.board, "details", "orbit-board-group");
    group.dataset.group = key; group.open = !this.folded.get(fold);
    group.addEventListener("toggle", () => this.folded.set(fold, !group.open));
    const header = element(group, "summary", "orbit-board-group-header orbit-board-sticky");
    header.dataset.focusKey = `group:${fold}`;
    this.groupHeader(header, key, name, count, other, snapshot);
    const body = element(group, "div", "orbit-board-group-body"); body.setAttribute("role", "list");
    return { container: group, body };
  },

  // Status dot (or the member's avatar), name, count and a quiet "+" that creates a task in this group.
  groupHeader(header, key, name, count, other, snapshot) {
    const byStatus = this.state.groupBy === "status";
    const avatar = !byStatus && key && !other ? this.plugin.provider()?.renderPerson?.(header, key) : null;
    if (!avatar) element(header, "span", "orbit-board-status-dot").dataset.status = byStatus ? key : "assignee";
    const title = element(header, "h3", "orbit-board-group-title");
    title.textContent = name;
    element(header, "span", "orbit-ui-count", count);
    element(header, "span", "orbit-board-spacer");
    const label = t("Add task to {label}", { label: name });
    const add = button(header, "", event => { event.preventDefault(); this.openEditor(null, { [this.state.groupBy]: key }); }, "orbit-ui-icon-btn mod-small orbit-board-add");
    setIcon(add, "plus"); add.title = label; add.setAttribute("aria-label", label);
    add.dataset.focusKey = `add:${this.state.groupBy}:${key}`;
    add.disabled = !snapshot.canWrite || other;
    add.hidden = other;
    return title;
  },

  renderCard(parent, task, siblings, groupKey, snapshot, depth = 0, { children = 0, parentTask = null } = {}) {
    const value = task.values, level = Math.min(depth, MAX_DEPTH), writable = snapshot.canWrite && canEdit(task, snapshot.actor);
    const card = element(parent, "article", "orbit-board-card orbit-ui-card");
    card.dataset.taskId = task.id;
    card.dataset.priority = value.priority || "none";
    card.dataset.status = value.status || "";
    card.dataset.depth = String(level);
    card.style.setProperty("--orbit-depth", level);
    card.tabIndex = 0;
    card.dataset.focusKey = `${task.id}-card`;
    card.setAttribute("role", "listitem");
    card.classList.toggle("is-closed", ["done", "canceled"].includes(value.status) || Boolean(value.archived));
    card.classList.toggle("is-archived", Boolean(value.archived));
    card.draggable = writable;
    card.addEventListener("dragstart", (event) => {
      if (!writable || !event.dataTransfer || event.target.closest?.("button, input, select, textarea, a, .orbit-discussion")) { event.preventDefault(); return; }
      this.plugin.dragged = task.id;
      this.plugin.dragHeads = [...task.heads];
      this.plugin.dragLane = groupKey;
      event.dataTransfer.setData(DRAG_TYPE, task.id);
      event.dataTransfer.effectAllowed = "move";
      card.classList.add("is-dragging");
    });
    card.addEventListener("dragend", () => {
      this.plugin.dragged = null;
      this.plugin.dragHeads = null;
      this.plugin.dragLane = null;
      card.classList.remove("is-dragging");
      this.dropLine?.remove();
      this.clearDropInto();
      for (const target of this.board.querySelectorAll(".is-drop-target")) target.classList.remove("is-drop-target");
      this.plugin.notify();
    });
    // Enter opens like a click; Arrow keys move between cards; Alt+Arrow reorders in Manual order.
    card.addEventListener("keydown", (event) => this.cardKey(event, card, task, siblings, groupKey, writable));
    card.addEventListener("click", (event) => {
      if (event.target.closest?.(INTERACTIVE) || selectionWithin(card)) return;
      void this.runTask("Open source", () => this.openCard(task));
    });
    card.addEventListener("contextmenu", (event) => { event.preventDefault(); openMenu(this.plugin, this.taskMenu(task, snapshot), event, card, this); });
    if (!MENTION_KINDS.includes(task.nativeKind)) {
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
      const crumb = button(main, "", () => { void this.runTask("Open source", () => this.openCard(parentTask)); }, "orbit-board-card-parent");
      crumb.textContent = `↳ ${taskTitle(parentTask)}`;
      crumb.title = t("Open parent task");
      crumb.dataset.focusKey = `${task.id}-parent`;
    }
    const title = element(main, "div", "orbit-board-row-title");
    renderMarkdown(this.app, title, richText(task), task.source?.path || value.note, this.cardsOwner);
    // One meta line: people, status (member grouping), priority, due date, subtasks, then the comment toggle with its count.
    const meta = element(main, "div", "orbit-board-card-meta");
    const people = this.renderPeople(meta, assigneesOf(task), snapshot, writable ? () => pickAssignees(this.plugin, task, action => this.runTask("Assign members", action)) : null, { limit: 3, placeholder: writable });
    // Archived is a status: it shows on every archived card, in status lanes too.
    if (value.archived) {
      const status = element(meta, "span", "orbit-ui-chip orbit-board-card-status"); status.dataset.tone = "gray";
      element(status, "span", "orbit-board-status-dot").dataset.status = "archived";
      element(status, "span", "", "Archived");
    } else if (this.state.groupBy !== "status") {
      const status = element(meta, "span", "orbit-ui-chip orbit-board-card-status"); status.dataset.tone = STATUS_TONES[value.status] || "gray";
      element(status, "span", "orbit-board-status-dot").dataset.status = value.status;
      element(status, "span", "", titleCase(value.status));
    }
    if (value.priority && value.priority !== "none") {
      const priority = chip(meta, titleCase(value.priority), PRIORITY_TONES[value.priority] || "gray", { className: "orbit-board-priority" });
      priority.title = t("Priority: {priority}", { priority: t(titleCase(value.priority)) });
    }
    if (value.due) {
      const due = chip(meta, "", isOverdue(value) ? "red" : "gray", { raw: true, className: "orbit-board-due" });
      setIcon(element(due, "span", "orbit-board-glyph"), "calendar");
      element(due, "span", "").textContent = dueLabel(value.due);
      due.title = t("Due {date}", { date: value.due });
      due.classList.toggle("is-overdue", isOverdue(value));
    }
    // Up to two linked documents; each opens its note without opening the card, the rest fold into "+N".
    const documents = documentLinks(task);
    // A linked page that was deleted (Identity's document lifecycle) stays as a struck-through, muted chip with nothing to
    // open, instead of a broken link; the task itself stays where it is.
    for (const path of documents.slice(0, 2)) {
      const gone = deletedDocument(this.app || this.plugin.app, path);
      if (gone) {
        const doc = element(meta, "span", "orbit-ui-chip orbit-board-doc-chip-card is-deleted");
        setIcon(element(doc, "span", "orbit-board-glyph"), "file-x");
        element(doc, "del", "orbit-board-doc-name").textContent = noteName(path);
        element(doc, "span", "orbit-board-doc-deleted", "Deleted");
        doc.title = t("{path} was deleted", { path: path.replace(/\.md$/i, "") });
        continue;
      }
      const doc = button(meta, "", () => { void this.runTask("Open linked note", () => this.plugin.openNote(path), doc); }, "orbit-ui-chip orbit-board-doc-chip-card");
      setIcon(element(doc, "span", "orbit-board-glyph"), "file-text");
      element(doc, "span", "orbit-board-doc-name").textContent = noteName(path);
      doc.title = path.replace(/\.md$/i, ""); doc.dataset.focusKey = `${task.id}-doc-${path}`;
    }
    if (documents.length > 2) {
      const more = element(meta, "span", "orbit-ui-chip orbit-board-doc-more", `+${documents.length - 2}`);
      more.title = documents.slice(2).map(noteName).join(language() === "en" ? ", " : "、");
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
    const comment = element(meta, "span", "orbit-board-card-comment");
    // Hover and focus actions; the comment toggle stays in the meta line so its count is visible at rest.
    const actions = element(card, "div", "orbit-board-card-actions orbit-ui-card-actions");
    this.discussion(card, task, "task", groupKey, comment);
    // An unassigned card with nothing else to show reserves no meta line: its "+" and comment toggle join the actions.
    const toggle = comment.children[0], quiet = !toggle || (toggle.getAttribute?.("aria-expanded") !== "true"
      && !toggle.classList?.contains("has-draft") && toggle.querySelector?.(".orbit-discussion-count")?.hidden !== false);
    if (!toggle) comment.remove();
    if (!assigneesOf(task).length && meta.children.length === (toggle ? 2 : 1) && quiet) { actions.appendChild(people); if (toggle) actions.appendChild(comment); meta.remove(); }
    this.taskButton(actions, task, "panel-right-open", "Open details", "details", () => this.plugin.openTask(task.id));
    const more = button(actions, "", (event) => openMenu(this.plugin, this.taskMenu(task, snapshot), event, more, this), "orbit-ui-icon-btn mod-small orbit-board-card-more");
    setIcon(more, "more-horizontal"); more.title = t("More actions"); more.setAttribute("aria-label", more.title); more.setAttribute("aria-haspopup", "menu");
    more.dataset.focusKey = `${task.id}-more`;
  },

  // The card's ⋯ menu (also its context menu). Entries stay listed when disabled, so permissions are visible.
  taskMenu(task, snapshot) {
    const value = task.values, writable = snapshot.canWrite && canEdit(task, snapshot.actor);
    // Every decision linked to the task (its own, and those that link it): one entry, or one per decision by name.
    const linked = linkedDecisions(snapshot, task);
    const decisions = linked.length === 1 ? [{ title: "View linked decision", icon: "vote", action: () => this.openLinkedDecision(linked[0].id) }]
      : linked.map(entry => ({ title: "View linked decision", label: t("Decision: {title}", { title: fieldValue("decisionId", entry.id, snapshot) }), icon: "vote", action: () => this.openLinkedDecision(entry.id) }));
    return [
      { title: "Open details", icon: "panel-right-open", action: () => this.plugin.openTask(task.id) },
      taskLocation(task) && { title: "Open source", icon: "file-text", action: () => openTaskLocation(this.plugin, task) },
      "separator",
      { title: "Edit task", icon: "pencil", disabled: !writable, action: () => this.openEditor(task) },
      { title: "Add subtask", icon: "list-plus", disabled: !writable, action: () => this.openEditor(null, { parentId: task.id, assignee: assigneesOf(task)[0] || "", assignees: assigneesOf(task) }) },
      // The keyboard way to what dropping a card on another card (or on a group's free space) does.
      !MENTION_KINDS.includes(task.nativeKind) && { title: "Make subtask of…", icon: "list-tree", disabled: !writable || inlineTask(task), action: () => this.chooseParent(task) },
      value.parentId && { title: "Make top-level task", icon: "corner-left-up", disabled: !writable || inlineTask(task), action: () => this.unnestTask(task.id, task.heads) },
      ...decisions,
      !value.decisionId && { title: "Propose decision", icon: "vote", disabled: !writable, action: () => this.plugin.propose(task.id) },
      { title: "Copy link", icon: "link", action: () => this.copyTaskLink(task) },
      // Inline todos live in their source line, which has no archive flag.
      (!task.source || task.source.managed) && "separator",
      (!task.source || task.source.managed) && { title: value.archived ? "Unarchive" : "Archive", icon: value.archived ? "archive-restore" : "archive",
        disabled: !writable, action: () => this.archiveTask(task, !value.archived) },
    ].filter(Boolean);
  },

  // A packed (settled) linked decision loads before its dialog opens, so the dialog shows it at once; a pack that
  // cannot be read is reported in the status line under "View linked decision".
  async openLinkedDecision(id) {
    await warmRecord(this.plugin, "decision", id);
    return this.plugin.openDecision(id);
  },

  async copyTaskLink(task) {
    const clipboard = this.contentEl?.ownerDocument?.defaultView?.navigator?.clipboard;
    if (!clipboard) throw new Error("Copying is unavailable here.");
    await clipboard.writeText(this.plugin.taskLink(task.id));
    this.showStatus?.(t("Link copied"), "success");
  },

  async archiveTask(task, archived) {
    const api = await this.plugin.readyProvider(true), current = api.get("task", task.id);
    if (!current || conflicted(current)) throw new Error("This task is no longer available.");
    if (!canEdit(current, api.getActor())) throw new Error("You do not have permission to edit this item.");
    await api.mutate("task", task.id, { archived }, { expectedHeads: task.heads });
  },

  // A card opens its source document at the task line. Member task files and task notes are Orbit's data format, not
  // reading material, so those cards open details instead ("Open source" stays in details and the ⋯ menu); a journal
  // task without a source or note opens its details too.
  openCard(task) {
    return taskLocation(task) && !task.source?.managed ? openTaskLocation(this.plugin, task) : this.plugin.openTask(task.id);
  },

  cardKey(event, card, task, siblings, groupKey, writable) {
    if (event.target !== card) return;
    if (/^Enter$/.test(event.key)) { event.preventDefault(); void this.runTask("Open source", () => this.openCard(task)); return; }
    const arrow = /^Arrow(Up|Down)$/.exec(event.key);
    if (!arrow) return;
    event.preventDefault();
    const step = /Up$/.test(event.key) ? -1 : 1;
    if (!event.altKey) {
      const cards = [...card.parentNode.children].filter(node => node.classList?.contains("orbit-board-card"));
      cards[cards.indexOf(card) + step]?.focus();
      return;
    }
    const blocked = !writable ? "You do not have permission to edit this item." : groupKey === OTHER_ASSIGNEES ? "Other assignments is a display group, not a member. Choose a member or Unassigned."
      : task.source && !task.source.managed ? "Inline tasks follow their source order." : "";
    if (blocked) { this.showStatus?.(t("{field}: {value}", { field: t("Move task"), value: t(blocked) })); return; }
    if (this.sortFor("tasks") !== "rank") { this.useManualOrder("Switched to Manual order. Press again to move.", true); return; }
    const index = siblings.indexOf(task);
    if (index + step < 0 || index + step >= siblings.length) return;
    this.pendingFocusKey = card.dataset.focusKey;
    void this.runTask("Move task", () => this.move(task.id, groupKey, step < 0 ? siblings[index - 1]?.id || null : siblings[index + 2]?.id || null, task.heads, true));
  },

  // Reordering needs Manual order; switching is kept per device and announced inline.
  useManualOrder(message, render = false) {
    this.state.sortBy = "rank";
    this.savePrefs?.();
    this.showStatus?.(t(message), "info");
    if (render) this.renderData();
  },

  // The card that a drop would make the dragged task's parent: shown with the kit's accent outline and a short hint.
  markDropInto(card) {
    if (this.dropInto === card) return;
    this.clearDropInto();
    if (!card) return;
    this.dropInto = card; card.classList.add("is-drop-into"); card.dataset.dropHint = t("Make subtask");
  },
  clearDropInto() {
    if (this.dropInto) { this.dropInto.classList.remove("is-drop-into"); delete this.dropInto.dataset.dropHint; }
    this.dropInto = null;
  },

  // Lanes and groups accept dragged cards; a line shows where the card lands among the visible cards. On the middle of
  // a card the drop makes the task its subtask instead; below the last card (the group's free space) a subtask becomes
  // a top-level task again.
  acceptDrops(container, body, key, other, snapshot) {
    if (other) return;
    const cardsOf = () => body ? [...body.children].filter(node => node.classList?.contains("orbit-board-card") && node.dataset.taskId !== this.plugin.dragged) : [];
    const slot = (event) => {
      const cards = cardsOf(), index = cards.findIndex(card => { const box = card.getBoundingClientRect(); return event.clientY < box.top + box.height / 2; });
      const into = cards.find(card => {
        const box = card.getBoundingClientRect(), edge = box.height * (1 - INTO) / 2;
        return event.clientX >= box.left && event.clientX <= box.right && event.clientY > box.top + edge && event.clientY < box.bottom - edge;
      }) || null;
      const last = cards.at(-1)?.getBoundingClientRect(), free = !body || !cards.length || (Boolean(last) && event.clientY > last.bottom);
      return { cards, index: index < 0 ? cards.length : index, into, free };
    };
    container.addEventListener("dragover", (event) => {
      if (!this.plugin.dragged || !snapshot.canWrite) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      container.classList.add("is-drop-target");
      if (!body || !body.offsetParent) return;
      const { cards, index, into } = slot(event), doc = body.ownerDocument;
      this.markDropInto(into);
      if (into) { this.dropLine?.remove(); return; }
      const line = this.dropLine ||= Object.assign(doc.createElement("div"), { className: "orbit-board-drop-line" });
      if (line.parentNode !== body) body.appendChild(line);
      const gap = parseFloat(doc.defaultView?.getComputedStyle?.(body).rowGap) || 0, below = cards[index], above = cards[index - 1];
      // Kept inside the scroll box: above the first card the line would otherwise be clipped.
      line.style.top = `${Math.max(2, below ? below.offsetTop - gap / 2 - 1 : above ? above.offsetTop + above.offsetHeight + gap / 2 - 1 : 6)}px`;
    });
    container.addEventListener("dragleave", (event) => {
      if (container.contains(event.relatedTarget)) return;
      container.classList.remove("is-drop-target");
      if (body && this.dropInto && body.contains(this.dropInto)) this.clearDropInto();
      if (body && this.dropLine?.parentNode === body) this.dropLine.remove();
    });
    container.addEventListener("drop", (event) => {
      event.preventDefault();
      container.classList.remove("is-drop-target");
      this.dropLine?.remove();
      this.clearDropInto();
      const id = this.plugin.dragged, expectedHeads = this.plugin.dragHeads, from = this.plugin.dragLane ?? null;
      this.plugin.dragged = null;
      this.plugin.dragHeads = null;
      this.plugin.dragLane = null;
      if (!id || event.dataTransfer?.getData(DRAG_TYPE) !== id) return;
      const { cards, index, into, free } = slot(event);
      if (into) { void this.runTask("Make subtask", () => this.nestTask(id, into.dataset.taskId, expectedHeads, key, from)); return; }
      void this.runTask("Move task", () => this.dropTask(id, key, cards[index]?.dataset.taskId || body?.nextHidden?.() || null, expectedHeads, free, from));
    });
  },

  // Within its own group a drop reorders (switching to Manual order first); into another group it changes the field.
  // `free`: the drop landed in the group's free space, where a subtask becomes a top-level task again.
  dropTask(id, groupKey, beforeId, expectedHeads, free = false, from = null) {
    const task = this.plugin.snapshot().tasks.find(record => record.id === id);
    const unparent = free && Boolean(task?.values.parentId) && !inlineTask(task);
    if (task && inGroup(task, this.state.groupBy, groupKey)) {
      if (unparent) return this.move(id, groupKey, null, expectedHeads, true, { parentId: "" });
      if (task.source && !task.source.managed) throw new Error("Inline tasks follow their source order.");
      if (this.sortFor("tasks") !== "rank") this.useManualOrder("Switched to Manual order so cards can be dragged into place.");
      return this.move(id, groupKey, beforeId, expectedHeads, true);
    }
    return this.move(id, groupKey, beforeId, expectedHeads, false, unparent ? { parentId: "" } : {}, from);
  },

  // A drop on another card: the dragged task becomes its subtask, last among its subtasks (where ranks apply), and
  // follows its parent into the parent's lane (the maintainer's choice, 2026-10-29): the field the view groups by takes
  // the lane's value, as a move between lanes does. `laneKey` is the lane the card was dropped in; from the menu it is
  // the parent's own value. An empty assignee lane and the Other assignments group never change the assignees. Never
  // onto itself or one of its own subtasks, never onto a mention, and never for an inline todo line (its parent is its
  // list indentation).
  async nestTask(id, parentId, expectedHeads, laneKey = null, from = null) {
    const api = await this.plugin.readyProvider(true), snapshot = this.plugin.snapshot();
    if (!snapshot.canWrite) throw new Error(snapshot.reason);
    const task = api.get("task", id), parent = api.get("task", parentId);
    if (!task || conflicted(task)) throw new Error("The task is missing or has unresolved conflicts. Refresh and resolve it before moving.");
    if (!canEdit(task, api.getActor())) throw new Error("You do not have permission to edit this item.");
    if (!expectedHeads || !same(expectedHeads, task.heads)) throw new Error("The task changed since it was displayed. Review its current column and retry the move.");
    if (inlineTask(task)) throw new Error("This todo line takes its parent from its list indentation in the note. Indent it there, or convert it to a task first.");
    if (!parent || conflicted(parent) || MENTION_KINDS.includes(parent.nativeKind)) throw new Error("Only a formal task can hold subtasks.");
    if (parentId === id || descendantsOf(id, snapshot.tasks).has(parentId)) throw new Error("A task cannot become a subtask of itself or of one of its own subtasks.");
    const field = this.state.groupBy, lane = laneKey ?? (field === "assignee" ? assigneesOf(parent)[0] || "" : parent.values[field] || "");
    const follow = Boolean(field) && !inGroup(task, field, lane) && (field === "status" ? STATUSES.includes(lane) : field !== "assignee" || (Boolean(lane) && lane !== OTHER_ASSIGNEES));
    if (task.values.parentId === parentId && !follow) return;
    const patch = { parentId, ...(follow ? groupPatch(task, field, from, lane) : {}) };
    if (!task.source || task.source.managed) {
      const siblings = snapshot.tasks.filter(record => record.id !== id && record.values.parentId === parentId && !conflicted(record));
      if (siblings.length && Math.max(...siblings.map(rank)) >= rank(task)) patch.rank = nextRank(siblings);
    }
    await api.mutate("task", id, patch, { expectedHeads });
    this.plugin.notify();
  },

  // Icon control whose failures appear in this view's status line under the action's own label.
  taskButton(parent, task, icon, label, key, action) {
    const control = button(parent, "", () => { void this.runTask(label, action, control); }, "orbit-ui-icon-btn mod-small");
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

  chooseParent(task) {
    const snapshot = this.plugin.snapshot();
    const tasks = snapshot.tasks.filter(record => !MENTION_KINDS.includes(record.nativeKind) && !conflicted(record));
    pickTasks(this.app, { tasks, exclude: [task.id], selected: task.values.parentId ? [task.values.parentId] : [], title: t("Make subtask of…"),
      describe: record => { const reason = relationRefusal(snapshot, "parent", record.id, task.id); return reason ? { ...taskItem(record), disabled: true, hint: reason } : taskItem(record); },
      onApply: id => { if (id) void this.runTask("Make subtask", () => this.nestTask(task.id, id, task.heads)); } });
  },

  async unnestTask(id, expectedHeads) {
    const api = await this.plugin.readyProvider(true), task = api.get("task", id);
    if (!task || conflicted(task)) throw new Error("The task is missing or has unresolved conflicts. Refresh and resolve it before moving.");
    if (!canEdit(task, api.getActor())) throw new Error("You do not have permission to edit this item.");
    if (!same(expectedHeads, task.heads)) throw new Error("The task changed since it was displayed. Review its current column and retry the move.");
    if (inlineTask(task)) throw new Error("This todo line takes its parent from its list indentation in the note. Indent it there, or convert it to a task first.");
    if (task.values.parentId) await api.mutate("task", id, { parentId: "" }, { expectedHeads });
    this.plugin.notify();
  },

  // `extra`: fields the drop also changes (parentId "" when a subtask lands in a group's free space). `from`: the member
  // lane the card was dragged from. The new rank sits between the task's drawn siblings around the drop position (the
  // tasks drawn under the same parent), so a drop between nested cards never ranks it among unrelated tasks.
  async move(id, groupKey, beforeId, expectedHeads, rankOnly = false, extra = {}, from = null) {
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
    if (rankOnly && !inGroup(task, field, groupKey)) throw new Error("The task changed columns. Reordering will not change its status or assignee.");
    const patch = { ...(rankOnly || inGroup(task, field, groupKey) ? {} : groupPatch(task, field, from, groupKey)), ...(task.values.parentId ? extra : {}) };
    if (this.state.sortBy === "rank" && (!task.source || task.source.managed)) {
      const group = this.visibleTasks(snapshot).filter(record => inGroup(record, field, groupKey));
      const ids = new Set(group.map(record => record.id));
      const order = hierarchy(group).map(item => item.record).filter(record => record.id !== id);
      const index = beforeId ? order.findIndex(record => record.id === beforeId) : order.length;
      if (index < 0) throw new Error("The target position changed or is filtered out. Retry the move.");
      const level = patch.parentId === "" ? "" : drawnParent(task, ids);
      const before = order.slice(0, index).filter(record => drawnParent(record, ids) === level).at(-1);
      const after = order.slice(index).find(record => drawnParent(record, ids) === level);
      const value = between(before, after);
      if (value !== task.values.rank) patch.rank = value;
    }
    if (Object.keys(patch).length) await api.mutate("task", id, patch, { expectedHeads });
    this.plugin.notify();
  },
};

module.exports = { tasksPanel };
