"use strict";

// The Tasks tab: OrbitBoardView methods applied by plugin.js. Four layouts:
// - List (default): flat rows in folding groups. Status and priority icons, the title with its marks (subtasks, parent,
//   prerequisites, related tasks, documents), then fixed columns for labels, project, dates and due date, so a property
//   sits at the same x in every row. Status, priority and due date change in place through popovers, without opening
//   the task.
// - Table: the same rows under a sticky header whose columns sort, with the fields and their order from Display.
// - Board: columns by the grouping with compact cards, dragged between columns.
// - Whiteboard: whiteboard-panel.js.
// The list and the table keep their rows across redraws of one frame (layout, grouping, fields, density): rows are keyed
// by task and drawn again only when what they show changed, so an edit in place, a scan or a new filter touches only
// the rows it concerns. An edit shows at once and stays until the task's revision changes.
const { setIcon } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { t, language } = require("../../../../orbit-core/runtime/i18n");
const { openDatePicker } = require("../../../../orbit-core/ui/date-picker");
const { PAGE, nextCount, sentinel } = require("../../../../orbit-core/ui/windowed-list");
const { STATUSES } = require("../../../core/constants");
const {
  DRAG_TYPE, element, titleCase, same, copy, plainTitleOf, isTodo, between, isOverdue, dueLabel, hierarchy, subtaskProgress, taskLocation,
  openTaskLocation, openMenu, selectionWithin, rank, nextRank, descendantsOf, documentLinks, noteName, missingNote, relationRefusal, relatedTasks, friendly,
} = require("./ui");
const { TaskEditorModal } = require("./task-modals");
const { pickTasks, taskItem } = require("../../../../orbit-core/ui/pickers");
const { NATURAL } = require("./view-options");

// Clicks on these keep their own behavior and never open the task.
const INTERACTIVE = "a, button, input, select, textarea, label, summary, .internal-link, .external-link, .tag";
// A drop on the middle of a row or card (this share of its height, centred) makes the dragged task its subtask; nearer
// the edges it reorders.
const INTO = 0.5;
const MAX_DEPTH = 3;
const PRIORITY_ORDER = ["urgent", "high", "medium", "low", "none"];
// Column widths: fixed, so the same property is at the same x in every row. Each is a variable, so a narrow Board can
// fold a column to nothing (styles.css) while every row keeps the same tracks.
const WIDTHS = { status: "24px", priority: "24px", title: "minmax(0, 1fr)", labels: "132px", project: "112px", created: "76px", updated: "76px", due: "76px", actions: "28px" };
const TABLE_WIDTHS = { status: "112px", priority: "96px", title: "minmax(160px, 1fr)", labels: "132px", project: "120px", created: "88px", updated: "88px", due: "92px", actions: "28px" };
// The list puts the dates at the right edge.
const LIST_ORDER = ["labels", "project", "created", "updated", "due"];
const SORT_OF = { title: "title", priority: "priority", due: "due", created: "created", updated: "updated" };
const COLUMN_LABELS = { status: "Status", title: "Title", priority: "Priority", labels: "Labels", project: "Project", due: "Due date", created: "Created", updated: "Updated" };
const holder = doc => doc.createElement("span");

function groupKeyOf(task, field) {
  if (field === "status") return task.values.archived ? "archived" : (task.values.status || "");
  if (field === "priority") return task.values.priority || "none";
  return task.values[field] || "";
}
// Whether a task belongs to the group `key` of the grouping `field`.
function inGroup(task, field, key) {
  return field === "none" ? true : groupKeyOf(task, field) === key;
}
// The patch that moves a card into the group `to`. Into Archived a task is archived; out of it, it takes that column's
// status.
function groupPatch(task, field, to) {
  if (field === "none") return {};
  if (field === "status") return to === "archived" ? { archived: true } : { status: to, ...(task.values.archived ? { archived: false } : {}) };
  return { [field]: to };
}
// The parent a row is drawn under in its group ("" at the top level): only a parent in the same group nests it.
function drawnParent(record, ids) {
  const parentId = record.values.parentId;
  return parentId && parentId !== record.id && ids.has(parentId) ? parentId : "";
}
// "Due" text for a row: today, tomorrow and yesterday in words, else a short date.
function dueText(value) {
  const today = new Date(), day = offset => { const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };
  if (value === day(0)) return t("Today");
  if (value === day(1)) return t("Tomorrow");
  if (value === day(-1)) return t("Yesterday");
  return dueLabel(value);
}

const tasksPanel = {
  // The groups of the current grouping: [key, name, icon] (icon a Lucide name or an element). Status groups follow
  // Show done and Show canceled (an explicit status filter shows its statuses too); Archived appears when filtered for.
  groupEntries(tasks = []) {
    const field = this.state.groupBy, doc = this.contentEl?.ownerDocument;
    const statuses = this.filtersOf("tasks").status || [];
    if (field === "status") {
      const shown = id => !["done", "canceled"].includes(id) || statuses.includes(id) || this.opt(id === "done" ? "showDone" : "showCanceled", "tasks");
      return [...STATUSES.filter(shown).map(id => [id, titleCase(id), doc ? kit.statusIcon(holder(doc), id) : null]),
        ...(statuses.includes("archived") ? [["archived", "Archived", "archive"]] : [])];
    }
    if (field === "priority") return PRIORITY_ORDER.map(id => [id, titleCase(id), doc ? kit.priorityIcon(holder(doc), id) : null]);
    if (field === "project") {
      const projects = [...new Set(tasks.map(task => task.values.project || "").filter(Boolean))].sort((a, b) => a.localeCompare(b, language() === "en" ? "en" : "zh-CN"));
      return [...projects.map(id => [id, id, "folder"]), ["", "No project", "folder-x"]];
    }
    return [["", "", null]];
  },

  // Group names are catalog words except projects, which are the person's own text.
  groupName(key, label) {
    return this.state.groupBy === "project" && key ? friendly(label) : t(label);
  },

  renderTasks(tasks, snapshot, revisions = null) {
    const layout = this.layout;
    if (layout === "whiteboard") { this.renderWhiteboard(tasks, snapshot, revisions); return; }
    const groups = this.taskGroups(tasks, snapshot, layout === "table");
    if (layout === "board") this.renderLanes(groups, snapshot);
    else this.renderTaskRows(groups, snapshot, layout);
  },

  // The groups and their rows: [{ key, name, icon, items: [{ record, depth, children, folded, sig }] }]. Children follow
  // a parent in the same group; a folded parent hides its subtree.
  taskGroups(tasks, snapshot, flat = false) {
    const field = flat ? "none" : this.state.groupBy;
    const all = new Map(snapshot.tasks.map(record => [record.id, record])), now = Date.now();
    // Edits not written yet show on their rows until the task's revision changes (or after 15 seconds).
    for (const [id, edit] of this.optimistic) if (!all.has(id) || !same(all.get(id).heads, edit.heads) || now - edit.at > 15000) this.optimistic.delete(id);
    const shown = tasks.map(record => {
      const edit = this.optimistic.get(record.id);
      return edit ? { ...record, values: { ...record.values, ...edit.values } } : record;
    });
    const entries = flat ? [["", "", null]] : this.groupEntries(shown);
    let buckets = null;
    if (field !== "none") {
      buckets = new Map();
      for (const task of shown) {
        const gKey = groupKeyOf(task, field);
        let list = buckets.get(gKey);
        if (!list) { list = []; buckets.set(gKey, list); }
        list.push(task);
      }
    }
    return entries.map(([key, label, icon]) => {
      const records = field === "none" ? shown : (buckets.get(key) || []);
      const ids = new Set(records.map(record => record.id)), childCount = new Map(), siblings = new Map();
      for (const record of records) {
        const parentId = drawnParent(record, ids);
        if (parentId) childCount.set(parentId, (childCount.get(parentId) || 0) + 1);
        if (!siblings.has(parentId)) siblings.set(parentId, []);
        siblings.get(parentId).push(record);
      }
      const items = [];
      let hiddenBelow = Infinity;
      for (const { record, depth } of hierarchy(records)) {
        if (depth > hiddenBelow) continue;
        hiddenBelow = Infinity;
        const children = childCount.get(record.id) || 0, folded = Boolean(children && this.folded.get(`children:${record.id}`));
        items.push({ record, depth: Math.min(depth, MAX_DEPTH), children, folded, groupKey: key, siblings: siblings.get(drawnParent(record, ids)) || [],
          parent: !depth && record.values.parentId && record.values.parentId !== record.id ? all.get(record.values.parentId) || null : null });
        if (folded) hiddenBelow = depth;
      }
      return { key, name: flat ? "" : this.groupName(key, label), icon, items, count: records.length };
    });
  },

  // ---- List and table ----
  columns(layout) {
    const fields = this.opt("fields", "tasks");
    if (layout === "table") return ["status", "title", ...fields, "actions"];
    return ["status", ...(fields.includes("priority") ? ["priority"] : []), "title", ...LIST_ORDER.filter(id => fields.includes(id)), "actions"];
  },

  renderTaskRows(groups, snapshot, layout) {
    const table = layout === "table", columns = this.columns(layout), widths = table ? TABLE_WIDTHS : WIDTHS;
    let list = this.taskList;
    if (!list) {
      const root = kit.rows(this.board, { cols: columns.map(id => `var(--orbit-board-w-${id}, ${widths[id]})`).join(" ") });
      root.classList.add("orbit-board-rows", `is-${layout}`);
      root.classList.toggle("mod-compact", this.opt("density", "tasks") === "compact");
      if (table) root.classList.add("orbit-ui-table");
      list = this.taskList = { root, head: null, groups: new Map(), columns, layout, empty: null,
        dispose() { for (const entry of this.groups.values()) entry.end.disconnect(); this.groups.clear(); } };
    }
    if (table) this.tableHead(list, columns);
    const ctx = { list, columns, layout, snapshot, writable: snapshot.canWrite };
    const shown = groups.filter(group => group.items.length);
    // Groups in order; each keeps its section and its rows.
    const wanted = new Set(shown.map(group => group.key));
    for (const [key, entry] of list.groups) if (!wanted.has(key)) { entry.end.disconnect(); entry.el.remove(); list.groups.delete(key); }
    let anchor = list.head ? list.head.nextSibling : list.root.firstChild;
    for (const group of shown) {
      const entry = list.groups.get(group.key) || this.taskGroup(list, group, ctx);
      entry.group = group;
      if (entry.header) {
        entry.handle.setCount(group.count);
        const title = entry.header.querySelector(".orbit-ui-group-title");
        if (title && title.textContent !== group.name) title.textContent = group.name;
      }
      if (entry.el !== anchor) list.root.insertBefore(entry.el, anchor || null);
      anchor = entry.el.nextSibling;
      if (!entry.folded) this.fillGroup(entry, ctx);
    }
    // Empty groups of the status grouping: one quiet line whose names take drops.
    this.emptyGroups(list, groups, ctx);
    const emptyText = this.noTasksText(snapshot);
    if (list.empty && (shown.length || list.empty.dataset.text !== emptyText)) { list.empty.remove(); list.empty = null; }
    if (!shown.length && !list.empty) { list.empty = kit.empty(list.root, { icon: "list-checks", text: t(emptyText) }); list.empty.dataset.text = emptyText; }
  },

  // Why the list is empty: nothing matches the search or the filters, or there is no task yet.
  noTasksText(snapshot) {
    const searched = Boolean(String(this.state.filters.query || "").trim()) || this.activeFilters("tasks") > 0;
    return searched || snapshot.tasks.some(task => !isTodo(task) || this.opt("todos", "tasks") === true)
      ? "No tasks match these filters. Clear the search or the filters." : "No tasks yet. Choose New task to add one.";
  },

  // The table's sticky header: each sortable column sorts by it, a second click reverses the order.
  tableHead(list, columns) {
    let head = list.head;
    if (!head) { head = list.head = kit.el(list.root, "div", "orbit-ui-thead"); list.root.prepend(head); head.setAttribute("role", "row"); }
    const sort = this.state.sortBy, direction = this.direction(), key = JSON.stringify([columns, sort, direction, language()]);
    if (head.dataset.key === key) return;
    head.dataset.key = key; head.replaceChildren();
    for (const id of columns) {
      const label = id === "actions" ? "" : t(COLUMN_LABELS[id]), sortable = SORT_OF[id];
      const className = `orbit-ui-th is-${id}${["due", "created", "updated"].includes(id) ? " mod-num" : ""}`;
      const th = sortable ? kit.el(head, "button", className, label) : kit.el(head, "span", className, label);
      th.setAttribute("role", "columnheader");
      if (!sortable) continue;
      th.type = "button"; th.dataset.focusKey = `th-${id}`;
      if (sort === sortable) th.setAttribute("aria-sort", direction === "asc" ? "ascending" : "descending");
      th.addEventListener("click", () => {
        if (this.state.sortBy === sortable) this.setOpt("dir", this.direction() === "asc" ? "desc" : "asc", "tasks");
        else { this.setOpt("sort", sortable, "tasks"); this.setOpt("dir", NATURAL[sortable], "tasks"); }
        this.renderData();
      });
    }
  },

  // A group's section: a folding header (status or priority icon, name, count, + to add a task to it) over its rows.
  // The table and No grouping have one group without a header.
  taskGroup(list, group, ctx) {
    const field = this.state.groupBy, plainGroup = ctx.layout === "table" || field === "none";
    const foldKey = `${field}:${group.key}`, entry = { key: group.key, rows: new Map(), drawn: Math.max(PAGE, this.pages.get(`tasks:${foldKey}`) || 0), folded: false };
    if (plainGroup) {
      entry.el = entry.body = kit.el(list.root, "div", "orbit-board-group-rows");
      entry.body.setAttribute("role", "rowgroup");
    } else {
      const label = t("Add task to {label}", { label: group.name });
      entry.folded = this.isFolded(foldKey, "tasks");
      entry.handle = kit.group(list.root, { key: group.key, title: group.name, icon: group.icon, count: group.count, open: !entry.folded,
        actions: group.key === "archived" || !ctx.writable ? [] : [{ icon: "plus", label, onClick: () => this.openEditor(null, this.groupDefaults(group.key)) }],
        onToggle: open => { entry.folded = !open; this.setFolded(foldKey, !open, "tasks"); if (open) this.fillGroup(entry, { ...ctx, snapshot: this.plugin.snapshot() }); } });
      entry.el = entry.handle.el; entry.header = entry.handle.header; entry.body = entry.handle.body;
      entry.el.dataset.group = group.key;
      entry.header.querySelector(".orbit-ui-group-toggle").dataset.focusKey = `group:${foldKey}`;
      entry.body.setAttribute("role", "list");
    }
    entry.end = sentinel(entry.body, { root: this.board, more: () => { entry.drawn = nextCount(entry.drawn, entry.group.items.length); this.fillGroup(entry, { ...ctx, snapshot: this.plugin.snapshot() }); },
      label: left => t("Show {count} more", { count: left }) });
    entry.pageKey = `tasks:${foldKey}`;
    this.acceptDrops(entry.el, entry.body, group.key);
    list.groups.set(group.key, entry);
    return entry;
  },

  // The rows of one group, a page at a time, reusing every row whose task is still listed; a row is drawn again only
  // when its signature (what it shows) changed.
  fillGroup(entry, ctx) {
    const items = entry.group.items, targets = this.focusTargets || [];
    const wanted = targets.length ? items.findIndex(item => targets.some(target => target.includes(item.record.id))) : -1;
    const count = Math.min(items.length, Math.max(PAGE, entry.drawn, wanted + 1));
    entry.drawn = count;
    if (count > PAGE) this.pages.set(entry.pageKey, count); else this.pages.delete(entry.pageKey);
    const shown = items.slice(0, count), keep = new Set(shown.map(item => item.record.id));
    for (const [id, node] of entry.rows) if (!keep.has(id)) { node.remove(); entry.rows.delete(id); }
    let index = 0;
    for (const item of shown) {
      item.sig = this.rowSignature(item, ctx);
      let node = entry.rows.get(item.record.id);
      if (!node) { node = this.makeTaskRow(entry.body, item, ctx); entry.rows.set(item.record.id, node); }
      if (node.dataset.sig !== item.sig) this.fillTaskRow(node, item, ctx);
      node.orbitItem = item;
      const at = entry.body.children[index];
      if (at !== node) entry.body.insertBefore(node, at || entry.end.el);
      index++;
    }
    entry.end.update(items.length - count);
  },

  // Everything a row shows, so an unchanged row is left alone.
  rowSignature(item, ctx) {
    const record = item.record, value = record.values, lock = this.taskLock(record, ctx.snapshot);
    return JSON.stringify([record.heads, value.title, value.status, value.archived, value.priority, value.labels, value.project, value.due, isOverdue(value),
      subtaskProgress(record, ctx.snapshot.tasks), this.blockers(record, ctx.snapshot).length, relatedTasks(ctx.snapshot, record).length,
      documentLinks(record).length, item.parent?.values?.title || "", item.depth, item.children, item.folded, lock?.text || "", ctx.columns, language(),
      ctx.columns.includes("created") ? value.createdAt : "", ctx.columns.includes("updated") ? this.updatedAt(record) : 0]);
  },

  // The open prerequisites of a task (a done or canceled one no longer blocks).
  blockers(record, snapshot) {
    const ids = record.values.blockedBy || [];
    return ids.length ? snapshot.tasks.filter(task => ids.includes(task.id) && !["done", "canceled"].includes(task.values.status)) : [];
  },

  // A row's frame: its cells and edit controls are made once, so a popover anchored to one stays open while the row
  // takes new values. Handlers read the row's current item.
  makeTaskRow(body, item, ctx) {
    const row = kit.el(body, "div", "orbit-ui-row is-action orbit-board-row orbit-board-task-row");
    row.setAttribute("role", ctx.layout === "table" ? "row" : "listitem"); row.tabIndex = 0;
    row.cells = new Map();
    for (const id of ctx.columns) {
      const className = { status: "mod-icon", priority: "mod-icon", title: "mod-title", labels: "mod-chips", project: "mod-meta", created: "mod-num", updated: "mod-num", due: "mod-num", actions: "mod-actions" }[id];
      const cell = kit.cell(row, `${className} orbit-board-cell is-${id}`);
      if (ctx.layout === "table" && ["status", "priority"].includes(id)) cell.classList.replace("mod-icon", "mod-meta");
      if (ctx.writable && ["status", "priority", "due"].includes(id)) {
        const control = kit.el(cell, "button", `orbit-ui-btn mod-quiet mod-small orbit-board-cell-edit${ctx.layout !== "table" && ["status", "priority"].includes(id) ? " mod-icon" : ""}`);
        control.type = "button"; control.setAttribute("aria-haspopup", "dialog");
        control.addEventListener("click", event => { event.stopPropagation(); this.editCell(id, control, row); });
        cell.control = control;
      }
      if (id === "actions") {
        const more = kit.iconButton(cell, { icon: "more-horizontal", label: t("More actions"), size: "small", onClick: event => { event.stopPropagation(); openMenu(this.plugin, this.taskMenu(row.orbitItem.record, this.plugin.snapshot()), event, more, this); } });
        more.setAttribute("aria-haspopup", "menu"); cell.control = more;
      }
      row.cells.set(id, cell);
    }
    row.addEventListener("click", event => {
      const task = row.orbitItem?.record;
      if (!task || event.target.closest?.(INTERACTIVE) || selectionWithin(row)) return;
      void this.runTask("Open source", () => this.openCard(task));
    });
    row.addEventListener("keydown", event => this.rowKey(event, row));
    row.addEventListener("contextmenu", event => {
      const task = row.orbitItem?.record;
      if (!task || event.target.closest?.("input, textarea")) return;
      event.preventDefault(); openMenu(this.plugin, this.taskMenu(task, this.plugin.snapshot()), event, row, this);
    });
    this.dragSource(row, () => row.orbitItem);
    return row;
  },

  fillTaskRow(row, item, ctx) {
    const record = item.record, value = record.values, snapshot = ctx.snapshot, lock = this.taskLock(record, snapshot), table = ctx.layout === "table";
    // Focus keys name the task, not its group, so focus follows a task that a status change moved to another group.
    const key = record.id, status = value.archived ? "archived" : value.status || "todo", priority = value.priority || "none";
    row.dataset.sig = item.sig; row.dataset.taskId = record.id; row.dataset.status = status; row.dataset.priority = priority; row.dataset.focusKey = `${key}-row`;
    row.classList.toggle("is-closed", ["done", "canceled"].includes(value.status) || Boolean(value.archived));
    row.style.setProperty("--orbit-board-depth", String(item.depth));
    // A checkbox keeps its note's order, parent and statuses, so no drop could change it: it is not draggable (its
    // completion changes in place). It can still hold subtasks dropped onto it.
    row.draggable = ctx.writable && !lock && !isTodo(record);
    // A checkbox keeps its priority and due date: those belong to its note.
    const todo = isTodo(record) ? { text: t("A checkbox of a note keeps its Markdown: its title and completion change here; open its note for the rest.") } : null;
    for (const [id, cell] of row.cells) {
      const control = cell.control;
      if (id === "actions") { control.dataset.focusKey = `${key}-more`; continue; }
      const target = control || cell;
      if (control) control.dataset.focusKey = `${key}-${id}`;
      // A refused edit stays visible: the control is disabled and its tooltip says why.
      const refused = ["priority", "due"].includes(id) ? lock || todo : lock;
      target.replaceChildren();
      if (id === "status") {
        if (status === "archived") { const box = kit.el(target, "span", "orbit-ui-status"); setIcon(box, "archive"); } else kit.statusIcon(target, status);
        if (table) kit.el(target, "span", "orbit-board-cell-text", t(titleCase(status)));
        this.cellLabel(target, t("{field}: {value}", { field: t("Status"), value: t(titleCase(status)) }), refused);
      } else if (id === "priority") {
        kit.priorityIcon(target, priority);
        if (table) kit.el(target, "span", "orbit-board-cell-text", t(titleCase(priority)));
        this.cellLabel(target, t("{field}: {value}", { field: t("Priority"), value: t(titleCase(priority)) }), refused);
      } else if (id === "title") this.titleCell(cell, item, ctx);
      else if (id === "labels") {
        const labels = value.labels || [];
        for (const label of labels.slice(0, 2)) kit.el(cell, "span", "orbit-ui-chip", friendly(label)).title = friendly(label);
        if (labels.length > 2) kit.el(cell, "span", "orbit-board-more", `+${labels.length - 2}`).title = labels.slice(2).map(friendly).join(", ");
      } else if (id === "project") { cell.textContent = friendly(value.project || ""); cell.title = friendly(value.project || ""); }
      else if (id === "created" || id === "updated") {
        const at = id === "created" ? Date.parse(value.createdAt || "") : this.updatedAt(record);
        cell.textContent = Number.isFinite(at) && at > 0 ? kit.relativeTime(at) : "";
        if (Number.isFinite(at) && at > 0) cell.title = new Date(at).toLocaleString();
      } else if (id === "due") {
        const late = isOverdue(value);
        target.classList.toggle("is-overdue", late);
        if (value.due) kit.el(target, "span", "orbit-board-cell-text", dueText(value.due));
        else if (control && !refused) { const icon = kit.el(target, "span", "orbit-board-cell-empty"); setIcon(icon, "calendar"); }
        this.cellLabel(target, value.due ? t("Due {date}", { date: value.due }) : t("Set due date"), refused);
      }
    }
  },

  // The accessible name and tooltip of an edit control (or of a plain cell when the Board is read-only). A refused
  // control stays focusable (aria-disabled), so its tooltip still says why.
  cellLabel(node, text, refused) {
    const button = node.tagName === "BUTTON";
    node.setAttribute("aria-label", refused && button ? `${text} · ${refused.text}` : text);
    if (!button) return;
    if (refused) node.setAttribute("aria-disabled", "true"); else node.removeAttribute("aria-disabled");
  },

  // Title, then its marks: subtasks (folds them), parent, prerequisites, related tasks and documents.
  titleCell(cell, item, ctx) {
    const record = item.record, snapshot = ctx.snapshot;
    if (item.children) {
      const fold = kit.iconButton(cell, { icon: item.folded ? "chevron-right" : "chevron-down", size: "small", label: t(item.folded ? "Show {count} subtasks" : "Hide {count} subtasks", { count: item.children }),
        onClick: event => { event.stopPropagation(); this.folded.set(`children:${record.id}`, !item.folded); this.renderData(); } });
      fold.classList.add("orbit-board-fold"); fold.setAttribute("aria-expanded", String(!item.folded)); fold.dataset.focusKey = `${record.id}-fold`;
    }
    const title = kit.el(cell, "span", "orbit-board-title", plainTitleOf(record));
    title.title = plainTitleOf(record);
    const marks = kit.el(cell, "span", "orbit-board-marks");
    const mark = (icon, text, tip, onClick) => {
      const node = onClick ? kit.el(marks, "button", "orbit-board-mark") : kit.el(marks, "span", "orbit-board-mark");
      if (onClick) { node.type = "button"; node.addEventListener("click", event => { event.stopPropagation(); onClick(event, node); }); }
      setIcon(kit.el(node, "span", "orbit-board-mark-icon"), icon);
      if (text) kit.el(node, "span", "", text);
      node.setAttribute("aria-label", tip);
      return node;
    };
    const progress = subtaskProgress(record, snapshot.tasks);
    if (progress.total) mark("list-tree", `${progress.done}/${progress.total}`, t("{done} of {total} subtasks done", progress)).classList.toggle("is-done", progress.done === progress.total);
    if (item.parent) mark("corner-left-up", "", t("Subtask of {title}", { title: plainTitleOf(item.parent) }), () => { void this.runTask("Open source", () => this.openCard(item.parent)); });
    const blockers = this.blockers(record, snapshot);
    if (blockers.length) mark("ban", String(blockers.length), t("Blocked by {count}: {titles}", { count: blockers.length, titles: blockers.map(plainTitleOf).join(language() === "en" ? ", " : "、") })).classList.add("is-blocked");
    const related = relatedTasks(snapshot, record);
    if (related.length) mark("link-2", String(related.length), t("{count} related tasks", { count: related.length }));
    const documents = documentLinks(record);
    if (documents.length) {
      mark("paperclip", String(documents.length), documents.map(noteName).join(language() === "en" ? ", " : "、"), (event, node) => openMenu(this.plugin, documents.map(path => {
        const gone = missingNote(this.app || this.plugin.app, path);
        return { title: "Open linked note", label: noteName(path) + (gone ? ` · ${t("Deleted")}` : ""), icon: gone ? "file-x" : "file-text", disabled: gone, action: () => this.plugin.openNote(path) };
      }), event, node, this));
    }
  },

  // Opens the editor of one property of the row's task.
  editCell(id, control, row) {
    const item = row.orbitItem, task = item?.record;
    if (!task || control.getAttribute("aria-disabled") === "true") return;
    if (id === "status") this.pickStatus(control, task);
    else if (id === "priority") this.pickPriority(control, task);
    else if (id === "due") openDatePicker(control, { value: task.values.due || "", onPick: date => this.editTask(task, { due: date }, control, "Change due date"),
      onClear: () => this.editTask(task, { due: "" }, control, "Change due date") });
  },

  pickStatus(anchor, task) {
    const doc = anchor.ownerDocument, current = task.values.archived ? "archived" : task.values.status;
    const ids = isTodo(task) ? ["todo", "done"] : [...STATUSES, "archived"];
    kit.popover(anchor, (panel, close) => {
      const section = kit.popSection(panel);
      for (const id of ids) {
        kit.popRow(section, { label: t(titleCase(id)), icon: id === "archived" ? "archive" : kit.statusIcon(holder(doc), id), checked: id === current, onClick: () => {
          close();
          if (id === current) return;
          this.editTask(task, id === "archived" ? { archived: true } : { status: id, ...(task.values.archived ? { archived: false } : {}) }, anchor, "Change status");
        } });
      }
    }, { width: 200 });
  },

  pickPriority(anchor, task) {
    const doc = anchor.ownerDocument, current = task.values.priority || "none";
    kit.popover(anchor, (panel, close) => {
      const section = kit.popSection(panel);
      for (const id of PRIORITY_ORDER) {
        kit.popRow(section, { label: t(titleCase(id)), icon: kit.priorityIcon(holder(doc), id), checked: id === current, onClick: () => {
          close();
          if (id !== current) this.editTask(task, { priority: id }, anchor, "Change priority");
        } });
      }
    }, { width: 200 });
  },

  // An edit in place: the row shows the new values at once; the write checks the task as displayed (a field that
  // changed since is not overwritten), and a refusal puts the row back.
  editTask(task, values, control, label) {
    this.optimistic.set(task.id, { heads: task.heads, values: { ...(this.optimistic.get(task.id)?.values || {}), ...values }, at: Date.now() });
    this.refreshSafely(true);
    const shown = Object.fromEntries(Object.keys(values).map(field => [field, field === "archived" ? Boolean(task.values.archived) : task.values[field] ?? ""]));
    this.queueEdit(label, async () => {
      const { api, current } = await this.editable(task.id);
      for (const [field, value] of Object.entries(shown)) {
        const now = field === "archived" ? Boolean(current.values.archived) : current.values[field] ?? "";
        if (!same(now, value) && !(field === "priority" && (now || "none") === (value || "none"))) throw new Error("The task changed since it was displayed. Review it and try again.");
      }
      // A checkbox that changes between done and not done is ticked in its note (the record service toggles it).
      await api.workspace.updateTask(current.id, values, { expectedHeads: current.heads });
    }, task.id);
  },
  // Edits run one after another, so quick clicks land in order; each reads the task again first.
  queueEdit(label, action, id) {
    this.editQueue = (this.editQueue || Promise.resolve()).then(() => this.plugin.run(label, action, null, this)).then(ok => {
      if (!ok) { this.optimistic.delete(id); this.refreshSafely(true); }
    });
    return this.editQueue;
  },
  async editable(id) {
    const api = await this.plugin.readyProvider(true), current = api.get("task", id);
    if (!current) throw new Error("This task is no longer available.");
    const lock = this.taskLock(current, this.plugin.snapshot());
    if (lock) throw new Error(lock.text);
    return { api, current };
  },

  // Why this task cannot change from the Board now, or null: the record service is not ready to write.
  taskLock(task, snapshot) {
    return snapshot.canWrite ? null : { text: t(snapshot.reason || "Read-only") };
  },

  // Rows: Enter opens like a click, ↑ and ↓ move between rows, Alt+↑ and Alt+↓ reorder in Manual order.
  rowKey(event, row) {
    if (event.target !== row) return;
    const item = row.orbitItem, task = item?.record;
    if (!task) return;
    if (event.key === 'Enter') { event.preventDefault(); void this.runTask("Open source", () => this.openCard(task)); return; }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const step = event.key === 'ArrowUp' ? -1 : 1;
    if (!event.altKey) {
      const rows = [...this.board.querySelectorAll(".orbit-board-row, .orbit-board-card")].filter(node => node.getClientRects?.().length !== 0);
      rows[rows.indexOf(row) + step]?.focus();
      return;
    }
    this.keyMove(item, step, row.dataset.focusKey);
  },
  keyMove(item, step, focusKey) {
    const task = item.record, lock = this.taskLock(task, this.plugin.snapshot());
    const blocked = lock ? lock.text : isTodo(task) ? "Inline tasks follow their source order." : "";
    if (blocked) { this.showStatus?.(t("{field}: {value}", { field: t("Move task"), value: t(blocked) })); return; }
    if (this.sortFor("tasks") !== "rank") { this.useManualOrder("Switched to Manual order. Press again to move.", true); return; }
    const siblings = item.siblings, index = siblings.findIndex(record => record.id === task.id);
    if (index + step < 0 || index + step >= siblings.length) return;
    this.pendingFocusKey = focusKey;
    void this.runTask("Move task", () => this.move(task.id, item.groupKey, step < 0 ? siblings[index - 1]?.id || null : siblings[index + 2]?.id || null, task.heads, true));
  },

  // The defaults a group's + gives a new task.
  groupDefaults(key) {
    const field = this.state.groupBy;
    if (field === "none") return {};
    return { [field]: key };
  },

  // Empty groups of the list: one muted line naming them; each name is also a drop target for its group.
  emptyGroups(list, groups, ctx) {
    list.emptyLine?.remove(); list.emptyLine = null;
    if (ctx.layout === "table" || this.state.groupBy !== "status") return;
    const empty = groups.filter(group => !group.items.length && group.key !== "archived");
    if (!empty.length || !groups.some(group => group.items.length)) return;
    const line = list.emptyLine = element(list.root, "p", "orbit-board-empty-groups");
    element(line, "span", "orbit-board-empty-groups-label").textContent = t("No tasks: {groups}").split("{groups}")[0];
    empty.forEach((group, index) => {
      const target = element(line, "span", "orbit-board-empty-group");
      target.textContent = `${group.name}${index < empty.length - 1 ? (language() === "en" ? ", " : "、") : ""}`;
      target.dataset.group = group.key;
      this.acceptDrops(target, null, group.key);
    });
  },

  // ---- Board (kanban) ----
  // One column per group, each scrolling on its own; compact cards a page at a time; drag between columns.
  cardSignature(item, snapshot) {
    const task = item.record, value = task.values, field = this.state.groupBy, fields = this.opt("fields", "tasks");
    const lock = this.taskLock(task, snapshot), progress = subtaskProgress(task, snapshot.tasks);
    return JSON.stringify([task.heads, value.title, value.status, value.archived, value.priority, value.labels, value.project,
      value.due, isOverdue(value), progress.done, progress.total, lock?.text || "", snapshot.canWrite, field, fields, item.depth, language()]);
  },

  renderLanes(groups, snapshot) {
    this.board.classList.remove("is-scroll"); this.board.classList.add("is-lanes");
    const field = this.state.groupBy;
    let list = this.laneList;
    if (!list || list.root !== this.board) {
      list = this.laneList = { root: this.board, lanes: new Map(),
        dispose() { for (const entry of this.lanes.values()) entry.end?.disconnect(); this.lanes.clear(); } };
    }
    const wanted = new Set(groups.map(group => group.key));
    for (const [key, entry] of list.lanes) {
      if (!wanted.has(key)) { entry.end?.disconnect(); entry.el.remove(); list.lanes.delete(key); }
    }
    let anchor = this.board.firstChild;
    for (const group of groups) {
      let entry = list.lanes.get(group.key);
      if (!entry) {
        const lane = element(this.board, "section", "orbit-board-lane");
        lane.dataset.group = group.key;
        const header = element(lane, "header", "orbit-board-lane-header");
        const box = kit.el(header, "span", "orbit-board-lane-icon");
        if (typeof group.icon === "string") setIcon(box, group.icon); else if (group.icon) box.appendChild(group.icon);
        const title = kit.el(header, "h3", "orbit-board-lane-title", group.name || t("Tasks"));
        this.laneSerial = (this.laneSerial || 0) + 1;
        title.id = `${this.uid}-lane-${this.laneSerial}`;
        lane.setAttribute("aria-labelledby", title.id);
        const countEl = kit.el(header, "span", "orbit-ui-count", String(group.count));
        kit.el(header, "span", "orbit-ui-spacer");
        let addBtn = null;
        if (group.key !== "archived" && snapshot.canWrite) {
          addBtn = kit.iconButton(header, { icon: "plus", label: t("Add task to {label}", { label: group.name || t("Tasks") }), size: "small",
            onClick: () => this.openEditor(null, this.groupDefaults(entry.key)) });
          addBtn.dataset.focusKey = `add:${field}:${group.key}`;
        }
        const body = element(lane, "div", "orbit-board-lane-body"); body.setAttribute("role", "list");
        const pageKey = `tasks:${field}:${group.key}`;
        entry = {
          key: group.key, el: lane, titleEl: title, countEl, addBtn, body, pageKey,
          cards: new Map(), emptyEl: null, group, drawn: Math.max(PAGE, this.pages.get(pageKey) || 0),
        };
        entry.end = sentinel(body, {
          root: this.board,
          more: () => { entry.drawn = nextCount(entry.drawn, entry.group.items.length); this.fillLane(entry, this.plugin.snapshot()); },
          label: left => t("Show {count} more", { count: left }),
        });
        body.nextHidden = () => entry.nextItem?.record.id || null;
        this.acceptDrops(lane, body, group.key);
        list.lanes.set(group.key, entry);
      } else {
        entry.group = group;
        const nextTitle = group.name || t("Tasks");
        if (entry.titleEl.textContent !== nextTitle) entry.titleEl.textContent = nextTitle;
        const nextCountText = String(group.count);
        if (entry.countEl.textContent !== nextCountText) entry.countEl.textContent = nextCountText;
        if (entry.addBtn) entry.addBtn.setAttribute("aria-label", t("Add task to {label}", { label: nextTitle }));
      }
      if (entry.el !== anchor) this.board.insertBefore(entry.el, anchor || null);
      anchor = entry.el.nextSibling;
      this.fillLane(entry, snapshot);
    }
  },

  fillLane(entry, snapshot) {
    const items = entry.group.items, targets = this.focusTargets || [];
    const wantedIdx = targets.length ? items.findIndex(item => targets.some(target => target.startsWith(item.record.id))) : -1;
    const count = Math.min(items.length, Math.max(PAGE, entry.drawn, wantedIdx + 1));
    entry.drawn = count;
    entry.nextItem = items[count] || null;
    if (count > PAGE) this.pages.set(entry.pageKey, count); else this.pages.delete(entry.pageKey);
    const shown = items.slice(0, count), keep = new Set(shown.map(item => item.record.id));
    for (const [id, node] of entry.cards) if (!keep.has(id)) { node.remove(); entry.cards.delete(id); }
    let index = 0;
    for (const item of shown) {
      const sig = this.cardSignature(item, snapshot);
      let card = entry.cards.get(item.record.id);
      if (!card) {
        card = this.makeCard(entry.body);
        entry.cards.set(item.record.id, card);
      }
      if (card.dataset.sig !== sig) this.fillCard(card, item, snapshot, sig);
      else card.orbitItem = item;
      const at = entry.body.children[index];
      if (at !== card) entry.body.insertBefore(card, at || entry.end.el);
      index++;
    }
    entry.end.update(items.length - count);
    if (!items.length) {
      if (!entry.emptyEl || !entry.emptyEl.isConnected) entry.emptyEl = element(entry.body, "div", "orbit-board-drop-zone", "Drop here");
      entry.body.appendChild(entry.emptyEl);
    } else if (entry.emptyEl) {
      entry.emptyEl.remove();
      entry.emptyEl = null;
    }
  },

  // A compact card: the title (two lines at most) and one line of marks. A click opens the task's details (a checkbox
  // opens its note); ⋯ and right-click open its menu; it drags between columns.
  makeCard(parent) {
    const card = element(parent, "article", "orbit-board-card orbit-ui-card");
    card.tabIndex = 0; card.setAttribute("role", "listitem");
    this.dragSource(card, () => card.orbitItem);
    card.addEventListener("keydown", event => this.rowKey(event, card));
    card.addEventListener("click", event => {
      const task = card.orbitItem?.record;
      if (!task || event.target.closest?.(INTERACTIVE) || selectionWithin(card)) return;
      void this.runTask("Open source", () => this.openCard(task));
    });
    card.addEventListener("contextmenu", event => {
      const task = card.orbitItem?.record;
      if (!task) return;
      event.preventDefault();
      openMenu(this.plugin, this.taskMenu(task, this.plugin.snapshot()), event, card, this);
    });
    return card;
  },

  fillCard(card, item, snapshot, sig = "") {
    const task = item.record, value = task.values, field = this.state.groupBy, fields = this.opt("fields", "tasks");
    card.dataset.sig = sig || this.cardSignature(item, snapshot);
    card.dataset.taskId = task.id; card.dataset.priority = value.priority || "none"; card.dataset.status = value.status || ""; card.dataset.focusKey = `${task.id}-card`;
    card.orbitItem = item;
    card.classList.toggle("is-closed", ["done", "canceled"].includes(value.status) || Boolean(value.archived));
    card.style.setProperty("--orbit-board-depth", String(item.depth));
    const lock = this.taskLock(task, snapshot);
    card.draggable = snapshot.canWrite && !lock && !isTodo(task);
    card.replaceChildren();
    const head = kit.el(card, "div", "orbit-board-card-head");
    if (field !== "status") { const status = value.archived ? null : kit.statusIcon(head, value.status); if (!status) setIcon(kit.el(head, "span", "orbit-ui-status"), "archive"); }
    kit.el(head, "span", "orbit-board-card-title", plainTitleOf(task)).title = plainTitleOf(task);
    const more = kit.iconButton(head, { icon: "more-horizontal", label: t("More actions"), size: "small",
      onClick: event => { event.stopPropagation(); openMenu(this.plugin, this.taskMenu(task, this.plugin.snapshot()), event, more, this); } });
    more.classList.add("orbit-board-card-more"); more.dataset.focusKey = `${task.id}-more`; more.setAttribute("aria-haspopup", "menu");
    const meta = kit.el(card, "div", "orbit-board-card-meta");
    if (fields.includes("priority") && field !== "priority" && (value.priority || "none") !== "none") kit.priorityIcon(meta, value.priority).setAttribute("aria-label", t("Priority: {priority}", { priority: t(titleCase(value.priority)) }));
    if (fields.includes("due") && value.due) {
      const due = kit.el(meta, "span", "orbit-board-card-due", dueText(value.due));
      due.classList.toggle("is-overdue", isOverdue(value)); due.title = t("Due {date}", { date: value.due });
    }
    const progress = subtaskProgress(task, snapshot.tasks);
    if (progress.total) { const node = kit.el(meta, "span", "orbit-board-mark"); setIcon(kit.el(node, "span", "orbit-board-mark-icon"), "list-tree"); kit.el(node, "span", "", `${progress.done}/${progress.total}`); node.title = t("{done} of {total} subtasks done", progress); }
    if (fields.includes("labels")) for (const label of (value.labels || []).slice(0, 1)) kit.el(meta, "span", "orbit-ui-chip", friendly(label));
    if (fields.includes("project") && field !== "project" && value.project) kit.el(meta, "span", "orbit-board-card-project", friendly(value.project)).title = friendly(value.project);
    return card;
  },

  renderCard(parent, item, snapshot) {
    return this.fillCard(this.makeCard(parent), item, snapshot);
  },

  // ---- Menus and actions ----
  // The task's menu (⋯ and right-click). Entries stay listed when disabled.
  taskMenu(task, snapshot) {
    const value = task.values, writable = !this.taskLock(task, snapshot), todo = isTodo(task);
    return [
      { title: "Open details", icon: "panel-right-open", action: () => this.plugin.openTask(task.id) },
      taskLocation(task) && { title: "Open source", icon: "file-text", action: () => openTaskLocation(this.plugin, task) },
      "separator",
      { title: "Edit task", icon: "pencil", disabled: !writable, action: () => this.openEditor(task) },
      { title: "Add subtask", icon: "list-plus", disabled: !writable, action: () => this.openEditor(null, { parentId: task.id }) },
      // The keyboard way to what dropping a row on another row (or on a group's free space) does.
      { title: "Make subtask of…", icon: "list-tree", disabled: !writable || todo, action: () => this.chooseParent(task) },
      value.parentId && { title: "Make top-level task", icon: "corner-left-up", disabled: !writable || todo, action: () => this.unnestTask(task.id, task.heads) },
      { title: "Copy link", icon: "link", action: () => this.copyTaskLink(task) },
      // A checkbox lives in its note's line, which has no archive flag.
      !todo && "separator",
      !todo && { title: value.archived ? "Unarchive" : "Archive", icon: value.archived ? "archive-restore" : "archive", disabled: !writable, action: () => this.archiveTask(task, !value.archived) },
    ].filter(Boolean);
  },

  async copyTaskLink(task) {
    const clipboard = this.contentEl?.ownerDocument?.defaultView?.navigator?.clipboard;
    if (!clipboard) throw new Error("Copying is unavailable here.");
    await clipboard.writeText(this.plugin.taskLink(task.id));
    this.showStatus?.(t("Link copied"), "success");
  },

  async archiveTask(task, archived) {
    const api = await this.plugin.readyProvider(true), current = api.get("task", task.id);
    if (!current) throw new Error("This task is no longer available.");
    await api.workspace.updateTask(task.id, { archived }, { expectedHeads: task.heads });
  },

  // A row of a task of the task list opens its details: the task list is Orbit's data, not reading material ("Open
  // source" stays in the details and the ⋯ menu). A checkbox opens its note at its line.
  openCard(task) {
    return isTodo(task) && taskLocation(task) ? openTaskLocation(this.plugin, task) : this.plugin.openTask(task.id);
  },

  // Reordering needs Manual order; switching is kept on this device and announced inline.
  useManualOrder(message, render = false) {
    this.setOpt("sort", "rank", "tasks");
    this.showStatus?.(t(message), "info");
    if (render) this.renderData();
  },

  // ---- Drag and drop ----
  dragSource(node, itemOf) {
    node.addEventListener("dragstart", event => {
      const item = itemOf(), task = item?.record;
      if (!task || !node.draggable || !event.dataTransfer || event.target !== node) { event.preventDefault(); return; }
      this.plugin.dragged = task.id; this.plugin.dragHeads = [...task.heads];
      event.dataTransfer.setData(DRAG_TYPE, task.id);
      event.dataTransfer.effectAllowed = "move";
      node.classList.add("is-dragging");
    });
    node.addEventListener("dragend", () => {
      this.plugin.dragged = null; this.plugin.dragHeads = null;
      node.classList.remove("is-dragging");
      this.dropLine?.remove();
      this.clearDropInto();
      for (const target of this.board.querySelectorAll(".is-drop-target")) target.classList.remove("is-drop-target");
      this.plugin.notify();
    });
  },

  // The row or card that a drop would make the dragged task's parent: an accent outline and a short hint.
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

  // Groups and columns accept dragged rows and cards; a line shows where one lands. On the middle of a row or card the
  // drop makes the task its subtask; below the last one (the group's free space) a subtask becomes a top-level task.
  // Caches item geometry across dragover events and invalidates on scroll/leave/dragend (`PERF-12`).
  acceptDrops(container, body, key) {
    if (this.board && !this.boardDragScrollBound) {
      this.boardDragScrollBound = true;
      this.board.addEventListener("scroll", () => { this.dragScrollGen = (this.dragScrollGen || 0) + 1; }, { passive: true });
    }
    const itemsOf = () => body ? [...body.children].filter(node => node.dataset?.taskId && node.dataset.taskId !== this.plugin.dragged) : [];
    let cache = null;
    const invalidate = () => { cache = null; };
    body?.addEventListener("scroll", invalidate, { passive: true });
    const measure = () => {
      if (!body || !body.offsetParent) return null;
      const items = itemsOf();
      const boxes = items.map(node => {
        const box = node.getBoundingClientRect();
        return {
          node,
          top: box.top,
          bottom: box.bottom,
          midY: box.top + box.height / 2,
          left: box.left,
          right: box.right,
          edge: box.height * (1 - INTO) / 2,
          offsetTop: node.offsetTop,
          offsetHeight: node.offsetHeight,
        };
      });
      const gap = parseFloat(body.ownerDocument?.defaultView?.getComputedStyle?.(body).rowGap) || 0;
      const lastBottom = boxes.length ? boxes.at(-1).bottom : null;
      return { items, boxes, gap, lastBottom, dragged: this.plugin.dragged, scrollGen: this.dragScrollGen || 0 };
    };
    const slot = (event, data = null) => {
      const geom = data || (cache && cache.dragged === this.plugin.dragged && cache.scrollGen === (this.dragScrollGen || 0)
        ? cache : (cache = measure()));
      if (!geom) return { items: [], boxes: [], gap: 0, index: 0, into: null, free: true };
      const { items, boxes, gap, lastBottom } = geom;
      const index = boxes.findIndex(box => event.clientY < box.midY);
      const intoBox = boxes.find(box =>
        event.clientX >= box.left && event.clientX <= box.right &&
        event.clientY > box.top + box.edge && event.clientY < box.bottom - box.edge) || null;
      const free = !body || !boxes.length || (lastBottom !== null && event.clientY > lastBottom);
      return { items, boxes, gap, index: index < 0 ? items.length : index, into: intoBox?.node || null, free };
    };
    container.addEventListener("dragenter", () => { invalidate(); });
    container.addEventListener("dragover", event => {
      if (!this.plugin.dragged || !this.plugin.snapshot().canWrite) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      container.classList.add("is-drop-target");
      if (!body || !body.offsetParent) return;
      const { items, boxes, gap, index, into } = slot(event), doc = body.ownerDocument;
      this.markDropInto(into);
      if (into) { this.dropLine?.remove(); return; }
      const line = this.dropLine ||= Object.assign(doc.createElement("div"), { className: "orbit-board-drop-line" });
      if (line.parentNode !== body) body.appendChild(line);
      const below = boxes[index], above = boxes[index - 1];
      // Kept inside the scroll box: above the first row the line would otherwise be clipped.
      line.style.top = `${Math.max(2, below ? below.offsetTop - gap / 2 - 1 : above ? above.offsetTop + above.offsetHeight + gap / 2 - 1 : 6)}px`;
    });
    container.addEventListener("dragleave", event => {
      if (container.contains(event.relatedTarget)) return;
      invalidate();
      container.classList.remove("is-drop-target");
      if (body && this.dropInto && body.contains(this.dropInto)) this.clearDropInto();
      if (body && this.dropLine?.parentNode === body) this.dropLine.remove();
    });
    container.addEventListener("drop", event => {
      event.preventDefault();
      invalidate();
      container.classList.remove("is-drop-target");
      this.dropLine?.remove();
      this.clearDropInto();
      const id = this.plugin.dragged, expectedHeads = this.plugin.dragHeads;
      this.plugin.dragged = null; this.plugin.dragHeads = null;
      if (!id || event.dataTransfer?.getData(DRAG_TYPE) !== id) return;
      const { items, index, into, free } = slot(event, measure());
      if (into) { void this.runTask("Make subtask", () => this.nestTask(id, into.dataset.taskId, expectedHeads, key)); return; }
      void this.runTask("Move task", () => this.dropTask(id, key, items[index]?.dataset.taskId || body?.nextHidden?.() || null, expectedHeads, free));
    });
  },

  // The field that drops and moves may change: the grouping in the list and the board; none in the table, which is one
  // flat list (a drop there reorders, nests or lifts a subtask, and never changes status, priority or project).
  dropField() {
    return this.layout === "table" ? "none" : this.state.groupBy;
  },

  // Within its own group a drop reorders (switching to Manual order first); into another group it changes the field.
  // `free`: the drop landed in the group's free space, where a subtask becomes a top-level task again.
  dropTask(id, groupKey, beforeId, expectedHeads, free = false, field = this.dropField()) {
    const task = this.plugin.snapshot().tasks.find(record => record.id === id);
    const unparent = free && Boolean(task?.values.parentId) && !isTodo(task);
    if (task && inGroup(task, field, groupKey)) {
      if (unparent) return this.move(id, groupKey, null, expectedHeads, true, { parentId: "" }, field);
      if (isTodo(task)) throw new Error("Inline tasks follow their source order.");
      if (this.sortFor("tasks") !== "rank") this.useManualOrder("Switched to Manual order so cards can be dragged into place.");
      return this.move(id, groupKey, beforeId, expectedHeads, true, {}, field);
    }
    return this.move(id, groupKey, beforeId, expectedHeads, false, unparent ? { parentId: "" } : {}, field);
  },

  // A drop on another task: the dragged task becomes its subtask, last among its subtasks, and follows its parent into
  // the group it was dropped in: the field the view groups by takes the group's value, as a move between groups does (in
  // the table, which has no groups, no field follows). `laneKey` is the group of the drop; from the menu it is the
  // parent's own value. Never onto itself or one of its own subtasks, and never for a checkbox (its parent is its
  // indentation in the note).
  async nestTask(id, parentId, expectedHeads, laneKey = null, field = this.dropField()) {
    const api = await this.plugin.readyProvider(true), snapshot = this.plugin.snapshot();
    if (!snapshot.canWrite) throw new Error(snapshot.reason);
    const task = api.get("task", id), parent = api.get("task", parentId);
    if (!task) throw new Error("The task is missing. Refresh the board and try again.");
    if (!expectedHeads || !same(expectedHeads, task.heads)) throw new Error("The task changed since it was displayed. Review its current column and retry the move.");
    if (isTodo(task)) throw new Error("This checkbox takes its parent from its indentation in its note. Indent it there.");
    if (!parent) throw new Error("This task is no longer available.");
    if (parentId === id || descendantsOf(id, snapshot.tasks).has(parentId)) throw new Error("A task cannot become a subtask of itself or of one of its own subtasks.");
    const lane = laneKey ?? (field === "status" ? parent.values.status : field === "priority" ? parent.values.priority || "none" : parent.values[field] || "");
    const follow = field !== "none" && !inGroup(task, field, lane) && (field !== "status" || STATUSES.includes(lane));
    if (task.values.parentId === parentId && !follow) return;
    const patch = { parentId, ...(follow ? groupPatch(task, field, lane) : {}) };
    const siblings = snapshot.tasks.filter(record => record.id !== id && record.values.parentId === parentId);
    if (siblings.length && Math.max(...siblings.map(rank)) >= rank(task)) patch.rank = nextRank(siblings);
    await api.workspace.updateTask(id, patch, { expectedHeads });
    this.plugin.notify();
  },

  // Errors of explicit row actions go to the view's inline status line, never to a corner toast.
  runTask(label, action, control) {
    return this.plugin.run(label, action, control, this);
  },

  openEditor(record, defaults = {}) {
    new TaskEditorModal(this.plugin, record, defaults).open();
  },

  chooseParent(task) {
    const snapshot = this.plugin.snapshot();
    pickTasks(this.app, { tasks: snapshot.tasks, exclude: [task.id], selected: task.values.parentId ? [task.values.parentId] : [], title: t("Make subtask of…"),
      describe: record => { const reason = relationRefusal(snapshot, "parent", record.id, task.id); return reason ? { ...taskItem(record), disabled: true, hint: reason } : taskItem(record); },
      onApply: id => { if (id) void this.runTask("Make subtask", () => this.nestTask(task.id, id, task.heads)); } });
  },

  async unnestTask(id, expectedHeads) {
    const api = await this.plugin.readyProvider(true), task = api.get("task", id);
    if (!task) throw new Error("The task is missing. Refresh the board and try again.");
    if (!same(expectedHeads, task.heads)) throw new Error("The task changed since it was displayed. Review its current column and retry the move.");
    if (isTodo(task)) throw new Error("This checkbox takes its parent from its indentation in its note. Indent it there.");
    if (task.values.parentId) await api.workspace.updateTask(id, { parentId: "" }, { expectedHeads });
    this.plugin.notify();
  },

  // `extra`: fields the drop also changes (parentId "" when a subtask lands in a group's free space). The new rank sits
  // between the task's drawn siblings around the drop position (the tasks drawn under the same parent), so a drop
  // between nested rows never ranks it among unrelated tasks.
  async move(id, groupKey, beforeId, expectedHeads, rankOnly = false, extra = {}, field = this.dropField()) {
    const state = copy(this.state);
    const api = await this.plugin.readyProvider(true);
    if (!same(state, copy(this.state))) throw new Error("The board filters, grouping or sort changed during the move. Retry in the current view.");
    const task = api.get("task", id);
    if (!task) throw new Error("The task is missing. Refresh the board and try again.");
    if (!expectedHeads || !same(expectedHeads, task.heads)) throw new Error("The task changed since it was displayed. Review its current column and retry the move.");
    const snapshot = this.plugin.snapshot();
    if (!snapshot.canWrite) throw new Error(snapshot.reason);
    if (field === "status" && !STATUSES.includes(groupKey) && groupKey !== "archived") throw new Error("Unknown status column.");
    if (rankOnly && !inGroup(task, field, groupKey)) throw new Error("The task changed columns. Reordering will not change its status.");
    // A checkbox is never dragged: its note decides its order and its parent.
    if (isTodo(task)) throw new Error("Inline tasks follow their source order.");
    const patch = { ...(rankOnly || inGroup(task, field, groupKey) ? {} : groupPatch(task, field, groupKey)), ...(task.values.parentId ? extra : {}) };
    if (this.state.sortBy === "rank") {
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
    if (Object.keys(patch).length) await api.workspace.updateTask(id, patch, { expectedHeads });
    this.plugin.notify();
  },
};

module.exports = { tasksPanel, inGroup, groupPatch };
