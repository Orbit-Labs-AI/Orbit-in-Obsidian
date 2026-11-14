"use strict";

// Tasks tab (round Feature 12, 0.1.0-dev.6): OrbitBoardView methods applied by plugin.js. Four layouts:
// - List (default): flat rows in folding groups. Status and priority icons, the title with its marks (subtasks, parent,
//   prerequisites, related tasks, documents, comments), then fixed columns for labels, project, dates, due and people,
//   so a property sits at the same x in every row. Status, priority, due date and assignees change in place through
//   popovers, without opening the task.
// - Table: the same rows under a sticky header whose columns sort, with the fields and their order from Display.
// - Board: columns by the grouping with compact cards, dragged between columns.
// - Whiteboard: whiteboard-panel.js.
// The list and the table keep their rows across redraws of one frame (layout, grouping, fields, density): rows are keyed
// by task and drawn again only when what they show changed, so an edit in place, a sync or a new filter touches only
// the rows it concerns. An edit shows at once and stays until the task's revision changes.
const { setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { canEdit } = require("../../orbit-collab-core/permissions");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { openDatePicker } = require("../../orbit-collab-core/date-picker");
const { PAGE, nextCount, sentinel } = require("../../orbit-collab-core/windowed-list");
const { STATUSES } = require("../../orbit-core/collab/core-constants");
const { docPolicyOf, noteAccessRefusal, assertNoteAccess, isQuarantinedTask } = require("./ui");
const {
  DRAG_TYPE, OTHER_ASSIGNEES, element, titleCase, conflicted, same, copy, plainTitleOf, memberEntries, assigneesOf, hasOnlyUnregisteredAssignees,
  between, isOverdue, dueLabel, hierarchy, subtaskProgress, taskLocation, openTaskLocation, openMenu, selectionWithin, fieldValue, rank, nextRank,
  MENTION_KINDS, descendantsOf, documentLinks, noteName, relationRefusal, relatedTasks, friendly, taskIndexOf,
} = require("./ui");
const { TaskEditorModal } = require("./task-modals");
const { pickTasks, taskItem } = require("../../orbit-collab-core/pickers");
const { warmRecord, linkedDecisions } = require("./decisions-panel");
const { deletedDocument } = require("../../orbit-core/collab/notification-links");
const { NATURAL } = require("./view-options");

// Clicks on these keep their own behavior and never open the task.
const INTERACTIVE = "a, button, input, select, textarea, label, summary, .orbit-board-discussion-slot, .internal-link, .external-link, .tag, .orbit-person";
// A drop on the middle of a row or card (this share of its height, centred) makes the dragged task its subtask; nearer
// the edges it reorders.
const INTO = 0.5;
const MAX_DEPTH = 3;
const PRIORITY_ORDER = ["urgent", "high", "medium", "low", "none"];
// Column widths: fixed, so the same property is at the same x in every row. Each is a variable, so a narrow Board can
// fold a column to nothing (styles/10-board.css) while every row keeps the same tracks.
const WIDTHS = { status: "24px", priority: "24px", title: "minmax(0, 1fr)", labels: "132px", project: "112px", created: "76px", updated: "76px", due: "76px", assignees: "64px", actions: "28px" };
const TABLE_WIDTHS = { status: "112px", priority: "96px", title: "minmax(160px, 1fr)", labels: "132px", project: "120px", created: "88px", updated: "88px", due: "92px", assignees: "112px", actions: "28px" };
// The list puts the dates and people at the right edge.
const LIST_ORDER = ["labels", "project", "created", "updated", "due", "assignees"];
const SORT_OF = { title: "title", priority: "priority", due: "due", created: "created", updated: "updated" };
const COLUMN_LABELS = { status: "Status", title: "Title", priority: "Priority", labels: "Labels", project: "Project", due: "Due date", assignees: "Assigned to", created: "Created", updated: "Updated" };
// Inline todo lines take their parent from their list indentation in the note; a task patch cannot set it.
const inlineTask = task => Boolean(task?.source && !task.source.managed && !task.source.documentTask);
// Tasks kept in a member task document live in their member's folder: the member's own are theirs by design.
const ownTaskFile = (path, actor) => Boolean(actor) && String(path || "").toLowerCase().includes(`(@${String(actor).toLowerCase()})/`);
const holder = doc => doc.createElement("span");
const boardDropEpochs = new WeakMap();
function getBoardDropState(board) {
  if (!board) return null;
  let state = boardDropEpochs.get(board);
  if (!state) {
    state = { epoch: 0 };
    const bump = () => { state.epoch++; };
    board.addEventListener("scroll", bump, { passive: true });
    board.addEventListener("dragend", bump);
    boardDropEpochs.set(board, state);
  }
  return state;
}

// Group membership as rendered: a member group lists every task that names the member; other groups compare one field.
function inGroup(task, field, key) {
  if (field === "none") return true;
  if (field === "status") return task.values.archived ? key === "archived" : (task.values.status || "") === key;
  if (field === "assignee") return assigneesOf(task).length ? assigneesOf(task).includes(key) : key === "";
  if (field === "priority") return (task.values.priority || "none") === key;
  return (task.values[field] || "") === key;
}
// The patch that moves a card into the group `to`. Between member groups only the two groups' members change: the task
// leaves the group it came from (`from`; null when unknown) and joins `to`, and everyone else stays assigned. A journal
// task holds one assignee. Into Archived a task is archived; out of it, it takes that column's status.
function groupPatch(task, field, from, to) {
  if (field === "none") return {};
  if (field === "status") return to === "archived" ? { archived: true } : { status: to, ...(task.values.archived ? { archived: false } : {}) };
  if (field !== "assignee") return { [field]: to };
  if (!task.source) return { assignee: to };
  return { assignees: [...new Set([...assigneesOf(task).filter(login => from === null || login !== from), ...(to ? [to] : [])])] };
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
  groupEntries(snapshot, includeOther = false, tasks = null) {
    const field = this.state.groupBy, doc = this.contentEl?.ownerDocument;
    const statuses = this.filtersOf("tasks").status || [];
    if (field === "status") {
      const shown = id => !["done", "canceled"].includes(id) || statuses.includes(id) || this.opt(id === "done" ? "showDone" : "showCanceled", "tasks");
      return [...STATUSES.filter(shown).map(id => [id, titleCase(id), doc ? kit.statusIcon(holder(doc), id) : null]),
        ...(statuses.includes("archived") ? [["archived", "Archived", "archive"]] : [])];
    }
    if (field === "priority") return PRIORITY_ORDER.map(id => [id, titleCase(id), doc ? kit.priorityIcon(holder(doc), id) : null]);
    if (field === "project") {
      const projects = [...new Set((tasks || []).map(task => task.values.project || "").filter(Boolean))].sort((a, b) => a.localeCompare(b, language() === "en" ? "en" : "zh-CN"));
      return [...projects.map(id => [id, id, "folder"]), ["", "No project", "folder-x"]];
    }
    if (field === "none") return [["", "", null]];
    const members = memberEntries(snapshot), entries = [["", "Unassigned", "user-x"], ...members.map(([id, label]) => [id, label, null])];
    const known = new Set(members.map(([id]) => id));
    if (includeOther && snapshot.tasks.some(task => hasOnlyUnregisteredAssignees(task, known))) entries.push([OTHER_ASSIGNEES, "Other assignments", "users"]);
    return entries;
  },

  // Group names are catalog words except member labels and projects, which are user content.
  groupName(key, label) {
    const field = this.state.groupBy;
    return field === "assignee" && key && key !== OTHER_ASSIGNEES || field === "project" && key ? friendly(label) : t(label);
  },

  renderTasks(tasks, snapshot) {
    const layout = this.layout;
    if (layout === "whiteboard") { this.renderWhiteboard(tasks, snapshot); return; }
    // Done and canceled tasks fold their subtrees out of the status groups only as the grouping says.
    const groups = this.taskGroups(tasks, snapshot, layout === "table");
    if (layout === "board") this.renderLanes(groups, snapshot);
    else this.renderTaskRows(groups, snapshot, layout);
  },

  // The groups and their rows: [{ key, name, icon, other, items: [{ record, depth, children, folded, sig }] }]. Children
  // follow a parent in the same group; a folded parent hides its subtree.
  taskGroups(tasks, snapshot, flat = false) {
    const field = flat ? "none" : this.state.groupBy, members = new Set(memberEntries(snapshot).map(([id]) => id));
    const idx = taskIndexOf(snapshot.tasks);
    const all = idx ? idx.byId : new Map(snapshot.tasks.map(record => [record.id, record])), now = Date.now();
    // Edits not settled yet stay across sibling revision bumps while queued/in-flight tokens remain (`S4-02`).
    for (const [id, edit] of this.optimistic) {
      const live = all.get(id);
      if (!live) { this.optimistic.delete(id); continue; }
      if (edit.tokens?.length) {
        if (now - edit.at > 60000) this.optimistic.delete(id);
        continue;
      }
      if (this.optimisticMatches(live, edit)) { this.optimistic.delete(id); continue; }
      const baseline = edit.postHeads || edit.heads;
      if (!same(live.heads, baseline) || now - (edit.settledAt || edit.at) > 5000 || now - edit.at > 15000) this.optimistic.delete(id);
    }
    const shown = this.optimistic.size
      ? tasks.map(record => {
          const edit = this.optimistic.get(record.id);
          return edit ? { ...record, values: { ...record.values, ...edit.values }, ...(edit.assignees ? { assignees: edit.assignees } : {}) } : record;
        })
      : tasks;
    const entries = flat ? [["", "", null]] : this.groupEntries(snapshot, true, shown);
    const buckets = new Map();
    for (let i = 0; i < entries.length; i++) buckets.set(entries[i][0], []);
    for (let i = 0; i < shown.length; i++) {
      const task = shown[i];
      if (flat || field === "none") {
        buckets.get("")?.push(task);
      } else if (field === "status") {
        const k = task.values.archived ? "archived" : (task.values.status || "");
        buckets.get(k)?.push(task);
      } else if (field === "priority") {
        buckets.get(task.values.priority || "none")?.push(task);
      } else if (field === "assignee") {
        const assigned = assigneesOf(task);
        if (!assigned.length) {
          buckets.get("")?.push(task);
        } else {
          let anyKnown = false;
          for (let j = 0; j < assigned.length; j++) {
            const login = assigned[j];
            if (members.has(login)) anyKnown = true;
            buckets.get(login)?.push(task);
          }
          if (!anyKnown) buckets.get(OTHER_ASSIGNEES)?.push(task);
        }
      } else {
        buckets.get(task.values[field] || "")?.push(task);
      }
    }
    return entries.map(([key, label, icon]) => {
      const other = !flat && field === "assignee" && key === OTHER_ASSIGNEES;
      const records = buckets.get(key) || [];
      const ids = new Set(), childCount = new Map(), siblings = new Map();
      for (let i = 0; i < records.length; i++) ids.add(records[i].id);
      for (let i = 0; i < records.length; i++) {
        const record = records[i];
        const parentId = drawnParent(record, ids);
        if (parentId) childCount.set(parentId, (childCount.get(parentId) || 0) + 1);
        let sibs = siblings.get(parentId);
        if (!sibs) { sibs = []; siblings.set(parentId, sibs); }
        sibs.push(record);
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
      return { key, name: flat ? "" : this.groupName(key, label), icon, other, items, count: records.length };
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
    const listKey = `${layout}:${this.state.groupBy}:${columns.join(",")}:${Boolean(snapshot.canWrite)}:${language()}`;
    let list = this.taskLists?.get(listKey) || (this.taskList?.key === listKey ? this.taskList : null);
    if (!list) {
      const root = kit.rows(this.board, { cols: columns.map(id => `var(--orbit-board-w-${id}, ${widths[id]})`).join(" ") });
      root.classList.add("orbit-board-rows", `is-${layout}`);
      root.classList.toggle("mod-compact", this.opt("density", "tasks") === "compact");
      if (table) root.classList.add("orbit-ui-table");
      list = { key: listKey, root, head: null, groups: new Map(), columns, layout, empty: null, emptyLine: null,
        dispose() { for (const entry of this.groups.values()) entry.end.disconnect(); this.groups.clear(); this.emptyLine?.remove(); this.empty?.remove(); this.root?.remove(); } };
      this.taskLists?.set(listKey, list);
    } else {
      if (list.root.parentNode !== this.board) this.board.appendChild(list.root);
      list.root.classList.toggle("mod-compact", this.opt("density", "tasks") === "compact");
    }
    this.taskList = list;
    if (table) this.tableHead(list, columns);
    const taskIndex = taskIndexOf(snapshot.tasks);
    const ctx = { list, columns, layout, snapshot, writable: snapshot.canWrite, taskIndex };
    const shown = groups.filter(group => group.items.length);
    // Groups in order; each keeps its section and its rows.
    const wanted = new Set(shown.map(group => group.key));
    for (const [key, entry] of list.groups) if (!wanted.has(key)) { entry.end.disconnect(); entry.el.remove(); list.groups.delete(key); }
    let anchor = list.head ? list.head.nextSibling : list.root.firstChild;
    for (const group of shown) {
      const entry = list.groups.get(group.key) || this.taskGroup(list, group, ctx);
      entry.group = group;
      if (entry.header) {
        const folded = this.isFolded(`${this.state.groupBy}:${group.key}`, "tasks");
        if (entry.folded !== folded) { entry.folded = folded; entry.handle.setOpen(!folded); }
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
    if (!shown.length && !list.empty) list.empty = kit.empty(list.root, { icon: "list-checks", text: t("No tasks match these filters. Clear the search or choose All.") });
    else if (shown.length && list.empty) { list.empty.remove(); list.empty = null; }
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

  // A group's section: a folding header (status icon or avatar, name, count, + to add a task to it) over its rows. The
  // table and No grouping have one group without a header.
  taskGroup(list, group, ctx) {
    const doc = this.contentEl.ownerDocument, field = this.state.groupBy, plainGroup = ctx.layout === "table" || field === "none";
    const foldKey = `${field}:${group.key}`, entry = { key: group.key, rows: new Map(), drawn: Math.max(PAGE, this.pages.get(`tasks:${foldKey}`) || 0), folded: false };
    if (plainGroup) {
      entry.el = entry.body = kit.el(list.root, "div", "orbit-board-group-rows");
      entry.body.setAttribute("role", "rowgroup");
    } else {
      let icon = group.icon;
      if (!icon && field === "assignee" && group.key) icon = this.plugin.provider()?.renderPerson?.(holder(doc), group.key) || "user";
      const label = t("Add task to {label}", { label: group.name });
      entry.folded = this.isFolded(foldKey, "tasks");
      entry.handle = kit.group(list.root, { key: group.key, title: group.name, icon, count: group.count, open: !entry.folded,
        actions: group.other || group.key === "archived" || !ctx.writable ? [] : [{ icon: "plus", label, onClick: () => this.openEditor(null, this.groupDefaults(group.key)) }],
        onToggle: open => { entry.folded = !open; this.setFolded(foldKey, !open, "tasks"); if (open) { const snap = this.plugin.snapshot(); this.fillGroup(entry, { ...ctx, snapshot: snap, taskIndex: taskIndexOf(snap.tasks) }); } } });
      entry.el = entry.handle.el; entry.header = entry.handle.header; entry.body = entry.handle.body;
      entry.el.dataset.group = group.key;
      entry.header.querySelector(".orbit-ui-group-toggle").dataset.focusKey = `group:${foldKey}`;
      entry.body.setAttribute("role", "list");
    }
    entry.end = sentinel(entry.body, { root: this.board, more: () => { entry.drawn = nextCount(entry.drawn, entry.group.items.length); const snap = this.plugin.snapshot(); this.fillGroup(entry, { ...ctx, snapshot: snap, taskIndex: taskIndexOf(snap.tasks) }); },
      label: left => t("Show {count} more", { count: left }) });
    entry.pageKey = `tasks:${foldKey}`;
    this.acceptDrops(entry.el, entry.body, group.key, group.other);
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
    const record = item.record, value = record.values, lock = this.taskLock(record, ctx.snapshot), idx = ctx.taskIndex;
    return JSON.stringify([record.heads, value.title, value.status, value.archived, value.priority, value.labels, value.project, value.due, isOverdue(value),
      assigneesOf(record), subtaskProgress(record, ctx.snapshot.tasks, idx), this.blockers(record, ctx.snapshot, idx).length, relatedTasks(ctx.snapshot, record, idx).length,
      documentLinks(record).length, item.parent?.values?.title || "", item.depth, item.children, item.folded, lock?.text || "", ctx.columns, language(),
      ctx.columns.includes("created") ? value.createdAt : "", ctx.columns.includes("updated") ? this.updatedAt(record) : 0]);
  },

  // The open prerequisites of a task (a done or canceled one no longer blocks).
  blockers(record, snapshot, idx) {
    const ids = record.values.blockedBy;
    if (!Array.isArray(ids) || !ids.length) return [];
    const resolved = idx !== undefined ? idx : taskIndexOf(snapshot.tasks);
    if (resolved) {
      const out = [];
      for (let i = 0; i < ids.length; i++) {
        const task = resolved.byId.get(ids[i]);
        if (task && task.values.status !== "done" && task.values.status !== "canceled") out.push(task);
      }
      return out;
    }
    return snapshot.tasks.filter(task => ids.includes(task.id) && !["done", "canceled"].includes(task.values.status));
  },

  // A row's frame: its cells and edit controls are made once, so a popover anchored to one stays open while the row
  // takes new values. Handlers read the row's current item.
  makeTaskRow(body, item, ctx) {
    const row = kit.el(body, "div", "orbit-ui-row is-action orbit-board-row orbit-board-task-row");
    row.setAttribute("role", ctx.layout === "table" ? "row" : "listitem"); row.tabIndex = 0;
    row.cells = new Map();
    for (const id of ctx.columns) {
      const className = { status: "mod-icon", priority: "mod-icon", title: "mod-title", labels: "mod-chips", project: "mod-meta", created: "mod-num", updated: "mod-num", due: "mod-num", assignees: "mod-icon", actions: "mod-actions" }[id];
      const cell = kit.cell(row, `${className} orbit-board-cell is-${id}`);
      if (ctx.layout === "table" && ["status", "priority"].includes(id)) cell.classList.replace("mod-icon", "mod-meta");
      if (ctx.writable && ["status", "priority", "due", "assignees"].includes(id)) {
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
    // An inline to-do keeps its note's order, parent and statuses, so no drop could change it: it is not draggable (its
    // status and people change in place). It can still hold subtasks dropped onto it.
    row.draggable = ctx.writable && !lock && !inlineTask(record);
    // An inline todo line keeps its priority and has no due date: those belong to its note.
    const inline = inlineTask(record) ? { text: t("Inline tasks keep their original Markdown: title, completion and people change here; open the source for the rest.") } : null;
    for (const [id, cell] of row.cells) {
      const control = cell.control;
      if (id === "actions") { control.dataset.focusKey = `${key}-more`; continue; }
      const target = control || cell;
      if (control) control.dataset.focusKey = `${key}-${id}`;
      // A refused edit stays visible: the control is disabled and its tooltip says why, naming the note's owners.
      const refused = ["priority", "due"].includes(id) ? lock || inline : lock;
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
      } else if (id === "assignees") {
        const people = assigneesOf(record);
        if (people.length) this.renderPeople(target, people, snapshot, { max: table ? 2 : 3 });
        else if (control && !refused) { const icon = kit.el(target, "span", "orbit-board-cell-empty"); setIcon(icon, "user-plus"); }
        if (table && people.length === 1) kit.el(target, "span", "orbit-board-cell-text", this.memberLabel(people[0]));
        this.cellLabel(target, people.length ? t("{field}: {value}", { field: t("Assigned to"), value: people.map(login => this.memberLabel(login)).join(language() === "en" ? ", " : "、") }) : t("Assign members"), refused);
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

  // Title, then its marks: subtasks (folds them), parent, prerequisites, related tasks, documents and the comment toggle.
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
    const idx = ctx.taskIndex;
    const progress = subtaskProgress(record, snapshot.tasks, idx);
    if (progress.total) mark("list-tree", `${progress.done}/${progress.total}`, t("{done} of {total} subtasks done", progress)).classList.toggle("is-done", progress.done === progress.total);
    if (item.parent) mark("corner-left-up", "", t("Subtask of {title}", { title: plainTitleOf(item.parent) }), () => { void this.runTask("Open source", () => this.openCard(item.parent)); });
    const blockers = this.blockers(record, snapshot, idx);
    if (blockers.length) mark("ban", String(blockers.length), t("Blocked by {count}: {titles}", { count: blockers.length, titles: blockers.map(plainTitleOf).join(language() === "en" ? ", " : "、") })).classList.add("is-blocked");
    const related = relatedTasks(snapshot, record, idx);
    if (related.length) mark("link-2", String(related.length), t("{count} related tasks", { count: related.length }));
    const documents = documentLinks(record);
    if (documents.length) {
      mark("paperclip", String(documents.length), documents.map(noteName).join(language() === "en" ? ", " : "、"), (event, node) => openMenu(this.plugin, documents.map(path => {
        const gone = deletedDocument(this.app || this.plugin.app, path);
        return { title: "Open linked note", label: noteName(path) + (gone ? ` · ${t("Deleted")}` : ""), icon: gone ? "file-x" : "file-text", disabled: Boolean(gone), action: () => this.plugin.openNote(path) };
      }), event, node, this));
    }
    this.discussion(cell.parentNode, record, "task", `${ctx.layout}:${item.groupKey}`, marks);
    const toggle = marks.querySelector(".orbit-discussion-toggle");
    if (toggle) marks.appendChild(toggle);
  },

  // Opens the editor of one property of the row's task.
  editCell(id, control, row) {
    const item = row.orbitItem, task = item?.record;
    if (!task || control.getAttribute("aria-disabled") === "true") return;
    if (id === "status") this.pickStatus(control, task);
    else if (id === "priority") this.pickPriority(control, task);
    else if (id === "due") openDatePicker(control, { value: task.values.due || "", onPick: date => this.editTask(task, { due: date }, control, "Change due date"),
      onClear: () => this.editTask(task, { due: "" }, control, "Change due date") });
    else if (id === "assignees") this.pickAssignees(control, task);
  },

  pickStatus(anchor, task) {
    const doc = anchor.ownerDocument, current = task.values.archived ? "archived" : task.values.status;
    const ids = inlineTask(task) ? ["todo", "done"] : [...STATUSES, ...(!task.source || task.source.managed ? ["archived"] : [])];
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

  // Members as a searchable list of choices. A task kept in a note takes several (each click adds or removes one and
  // the popover stays); a journal task takes one.
  pickAssignees(anchor, task) {
    const snapshot = this.plugin.snapshot(), doc = anchor.ownerDocument, several = Boolean(task.source), chosen = new Set(assigneesOf(task));
    const ids = [...new Set([...memberEntries(snapshot).map(([id]) => id), ...chosen])];
    kit.popover(anchor, (panel, close) => {
      const field = kit.search(panel, { placeholder: t("Find a member…"), onInput: text => { const query = text.trim().toLocaleLowerCase(); for (const row of rows) row.hidden = Boolean(query) && !row.dataset.search.includes(query); } });
      field.el.classList.remove("mod-expand"); field.el.classList.add("orbit-board-pop-search");
      const list = kit.popSection(panel), rows = [];
      for (const id of ids) {
        const label = this.memberLabel(id), avatar = this.plugin.provider()?.renderPerson?.(holder(doc), id) || "user";
        const row = kit.popRow(list, { label, icon: avatar, hint: label === id ? "" : `@${id}`, checked: chosen.has(id), onClick: () => {
          const add = !chosen.has(id);
          if (!several) { close(); this.editAssignees(task, add ? [id] : [], anchor); return; }
          if (add) chosen.add(id); else chosen.delete(id);
          row.setAttribute("aria-pressed", String(add));
          this.editAssignees(task, [...chosen], anchor, { login: id, add });
        } });
        row.dataset.search = `${label} ${id}`.toLocaleLowerCase();
        rows.push(row);
      }
    }, { width: 248 });
  },

  optimisticMatches(record, edit) {
    for (const [field, value] of Object.entries(edit.values || {})) {
      const now = field === "archived" ? Boolean(record.values.archived) : record.values[field] ?? "";
      if (!same(now, value) && !(field === "priority" && (now || "none") === (value || "none"))) return false;
    }
    if (edit.assignees && !same(assigneesOf(record), edit.assignees)) return false;
    return true;
  },

  pushOptimistic(task, values = {}, assignees = null) {
    this.optimisticSeq = (this.optimisticSeq || 0) + 1;
    const token = `opt-${this.optimisticSeq}`;
    const prev = this.optimistic.get(task.id);
    const layers = [...(prev?.layers || []), { token, values: { ...values }, assignees: assignees ? [...assignees] : null }];
    this.optimistic.set(task.id, this.buildOptimisticEntry(task.heads, [...(prev?.tokens || []), token], layers));
    return token;
  },

  buildOptimisticEntry(heads, tokens, layers, postHeads = null, settledAt = 0) {
    const mergedValues = {};
    let mergedAssignees;
    for (const layer of layers) {
      Object.assign(mergedValues, layer.values);
      if (layer.assignees) mergedAssignees = [...layer.assignees];
    }
    return {
      heads: [...(heads || [])],
      at: Date.now(),
      settledAt,
      postHeads: postHeads ? [...postHeads] : null,
      tokens: [...tokens],
      layers,
      values: mergedValues,
      ...(mergedAssignees ? { assignees: mergedAssignees } : {}),
    };
  },

  finishOptimistic(id, token, ok, postHeads = null) {
    const entry = this.optimistic.get(id);
    if (!entry) return;
    const tokens = (entry.tokens || []).filter(item => item !== token);
    const layers = ok ? entry.layers : (entry.layers || []).filter(layer => layer.token !== token);
    if (!tokens.length) {
      const next = this.buildOptimisticEntry(entry.heads, tokens, layers, ok ? postHeads : entry.postHeads, Date.now());
      const live = layers.length ? this.plugin.snapshot().tasks.find(record => record.id === id) : null;
      if (!layers.length || (live && this.optimisticMatches(live, next))) this.optimistic.delete(id);
      else this.optimistic.set(id, next);
      return;
    }
    this.optimistic.set(id, this.buildOptimisticEntry(entry.heads, tokens, layers, ok ? (postHeads || entry.postHeads) : entry.postHeads, entry.settledAt));
  },

  serializeEdit(action) {
    const run = (this.editQueue || Promise.resolve()).then(action);
    this.editQueue = run.catch(() => {});
    return run;
  },

  // An edit in place: the row shows the new values at once; the write checks the task as displayed (a field that
  // changed since is not overwritten), the member's permission and the folder rules, and a refusal puts the row back.
  editTask(task, values, control, label) {
    const token = this.pushOptimistic(task, values);
    this.refreshSafely(true);
    const shown = Object.fromEntries(Object.keys(values).map(field => [field, field === "archived" ? Boolean(task.values.archived) : task.values[field] ?? ""]));
    const toggle = inlineTask(task) && "status" in values;
    this.queueEdit(label, async () => {
      const { api, current } = await this.editable(task.id);
      for (const [field, value] of Object.entries(shown)) {
        const now = field === "archived" ? Boolean(current.values.archived) : current.values[field] ?? "";
        if (!same(now, value) && !(field === "priority" && (now || "none") === (value || "none"))) throw new Error("The task changed since it was displayed. Review it and try again.");
      }
      if (toggle) {
        if ((current.values.status === "done") !== (values.status === "done")) await api.workspace.toggleTask(current.id, current.heads);
        return api.get("task", current.id)?.heads;
      }
      await api.mutate("task", current.id, values, { expectedHeads: current.heads });
      return api.get("task", current.id)?.heads;
    }, task.id, token);
  },
  // Assignees as a set operation on the task as it is now: one member joins or leaves; the others stay.
  editAssignees(task, people, control, { login, add } = {}) {
    const token = this.pushOptimistic(task, task.source ? {} : { assignee: people[0] || "" }, people);
    this.refreshSafely(true);
    this.queueEdit("Assign members", async () => {
      const { api, current } = await this.editable(task.id), now = assigneesOf(current);
      const next = login ? (add ? [...new Set([...now, login])] : now.filter(id => id !== login)) : people;
      if (same(next, now)) return current.heads;
      await api.mutate("task", current.id, current.source ? { assignees: next } : { assignee: next[0] || "" }, { expectedHeads: current.heads });
      return api.get("task", current.id)?.heads;
    }, task.id, token);
  },
  // Edits run one after another, so quick clicks land in order; each reads the task again first.
  queueEdit(label, action, id, token = "") {
    return this.serializeEdit(async () => {
      let postHeads = null;
      const ok = await this.plugin.run(label, async () => { postHeads = await action(); }, null, this);
      if (token) this.finishOptimistic(id, token, ok, postHeads);
      else if (!ok) this.optimistic.delete(id);
      if (!ok || token) this.refreshSafely(true);
    });
  },
  async editable(id) {
    const api = await this.plugin.readyProvider(true), current = api.get("task", id);
    if (!current || conflicted(current)) throw new Error("This task is no longer available.");
    if (!canEdit(current, api.getActor())) throw new Error("You do not have permission to edit this item.");
    if (isQuarantinedTask(this.plugin.snapshot(), current)) throw new Error(t("Stored in a quarantined note: {title}", { title: plainTitleOf(current) }));
    if (current.source?.path) await assertNoteAccess(this.plugin.app, api, current.source.path, { action: "edit", doc: docPolicyOf(current) });
    const lock = this.taskLock(current, this.plugin.snapshot());
    if (lock) throw new Error(lock.text);
    return { api, current };
  },

  // Why the member may not change this task here, or null: a read-only Board, conflicts, the task's permission, or a
  // note the folder rules refuse (`api.access`).
  taskLock(task, snapshot) {
    if (!snapshot.canWrite) return { text: t(snapshot.reason || "Read-only") };
    if (conflicted(task)) return { text: t("Normal edits are blocked until all conflicts are explicitly resolved.") };
    if (isQuarantinedTask(snapshot, task)) return { text: t("Stored in a quarantined note: {title}", { title: plainTitleOf(task) }) };
    if (!canEdit(task, snapshot.actor)) return { text: t("You do not have permission to edit this item.") };
    const path = task.source?.path;
    if (!path) return null;
    const api = this.plugin.provider?.() || null;
    const refusal = noteAccessRefusal(this.plugin.app, api, path, { action: "edit", actor: snapshot.actor, doc: docPolicyOf(task) });
    if (!refusal) return null;
    if (refusal.owners?.length && refusal.verdict?.reason === "folder" && typeof api?.access?.refusalText !== "function") {
      const names = refusal.owners.map(login => `@${this.memberLabel(login)}`).join(language() === "en" ? ", " : "、");
      return { text: t("{owners} in charge · you cannot edit this note", { owners: names }), owners: refusal.owners };
    }
    return { text: refusal.text, owners: refusal.owners || [] };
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
    const blocked = lock ? lock.text : item.groupKey === OTHER_ASSIGNEES ? "Other assignments is a display group, not a member. Choose a member or Unassigned."
      : task.source && !task.source.managed ? "Inline tasks follow their source order." : "";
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
    if (field === "assignee") return { assignee: key, assignees: key ? [key] : [] };
    return { [field]: key };
  },

  // Empty groups of the list: one muted line naming them; each name is also a drop target for its group.
  emptyGroups(list, groups, ctx) {
    list.emptyLine?.remove(); list.emptyLine = null;
    if (ctx.layout === "table" || this.state.groupBy !== "status") return;
    const empty = groups.filter(group => !group.items.length && !group.other && group.key !== "archived");
    if (!empty.length || !groups.some(group => group.items.length)) return;
    const line = list.emptyLine = element(list.root, "p", "orbit-board-empty-groups");
    element(line, "span", "orbit-board-empty-groups-label").textContent = t("No tasks: {groups}").split("{groups}")[0];
    empty.forEach((group, index) => {
      const target = element(line, "span", "orbit-board-empty-group");
      target.textContent = `${group.name}${index < empty.length - 1 ? (language() === "en" ? ", " : "、") : ""}`;
      target.dataset.group = group.key;
      this.acceptDrops(target, null, group.key, false);
    });
  },

  // ---- Board (kanban) ----
  // One column per group, each scrolling on its own; compact cards a page at a time; drag between columns.
  // Reconciles lanes and cards incrementally by signature (`PERF-10`) so scroll offsets, focus and threads stay put.
  renderLanes(groups, snapshot) {
    this.board.classList.remove("is-scroll", "is-whiteboard"); this.board.classList.add("is-lanes");
    const field = this.state.groupBy, doc = this.contentEl.ownerDocument, lang = language();
    const taskIndex = taskIndexOf(snapshot.tasks);
    let board = this.boardLanesByField?.get(field) || (this.boardLanes?.field === field ? this.boardLanes : null);
    if (!board || board.el !== this.board || board.field !== field) {
      if (board && board.field === field) board.dispose?.();
      board = {
        el: this.board,
        field,
        lanes: new Map(),
        dispose() {
          for (const entry of this.lanes.values()) { entry.end?.disconnect(); entry.el?.remove(); }
          this.lanes.clear();
        },
      };
      this.boardLanesByField?.set(field, board);
    }
    this.boardLanes = board;
    const shown = groups.filter(group => !(group.other && !group.items.length));
    const wanted = new Set(shown.map(group => group.key));
    for (const [key, entry] of board.lanes) {
      if (!wanted.has(key)) { entry.end?.disconnect(); entry.el.remove(); board.lanes.delete(key); }
    }
    let anchor = this.board.firstChild, laneIndex = 0;
    for (const group of shown) {
      laneIndex++;
      const iconKey = field === "assignee" && group.key ? `person:${group.key}:${this.memberLabel(group.key)}`
        : typeof group.icon === "string" ? group.icon : "el";
      const staticKey = JSON.stringify([group.other, group.key === "archived", snapshot.canWrite, iconKey]);
      let entry = board.lanes.get(group.key);
      if (entry && entry.staticKey !== staticKey) {
        entry.end?.disconnect(); entry.el.remove(); board.lanes.delete(group.key); entry = null;
      }
      if (!entry) {
        const lane = element(this.board, "section", "orbit-board-lane");
        lane.dataset.group = group.key;
        const header = element(lane, "header", "orbit-board-lane-header");
        let icon = group.icon;
        if (!icon && field === "assignee" && group.key) icon = this.plugin.provider()?.renderPerson?.(holder(doc), group.key) || "user";
        const box = kit.el(header, "span", "orbit-board-lane-icon");
        if (typeof icon === "string") setIcon(box, icon); else if (icon) box.appendChild(icon);
        const title = kit.el(header, "h3", "orbit-board-lane-title", group.name || t("Tasks"));
        const countEl = kit.el(header, "span", "orbit-ui-count", String(group.count));
        kit.el(header, "span", "orbit-ui-spacer");
        entry = {
          key: group.key, staticKey, group, snapshot, lane, el: lane, title, countEl,
          cards: new Map(), drawn: Math.max(PAGE, this.pages.get(`tasks:${field}:${group.key}`) || 0),
          pageKey: `tasks:${field}:${group.key}`,
        };
        if (!group.other && group.key !== "archived" && snapshot.canWrite) {
          const add = kit.iconButton(header, { icon: "plus", label: t("Add task to {label}", { label: group.name || t("Tasks") }), size: "small",
            onClick: () => this.openEditor(null, this.groupDefaults(entry.group.key)) });
          add.dataset.focusKey = `add:${field}:${group.key}`;
        }
        const body = entry.body = element(lane, "div", "orbit-board-lane-body"); body.setAttribute("role", "list");
        entry.emptyEl = element(body, "div", "orbit-board-drop-zone", "Drop here");
        entry.end = sentinel(body, {
          root: this.board,
          more: () => { entry.drawn = nextCount(entry.drawn, entry.group.items.length); this.fillLane(entry, entry.snapshot, language(), taskIndexOf(entry.snapshot.tasks)); },
          label: left => t("Show {count} more", { count: left }),
        });
        body.nextHidden = () => entry.group.items[entry.drawn]?.record.id || null;
        this.acceptDrops(lane, body, group.key, group.other);
        board.lanes.set(group.key, entry);
      }
      entry.group = group; entry.snapshot = snapshot;
      entry.title.id = `${this.uid}-lane-${laneIndex}`;
      entry.lane.setAttribute("aria-labelledby", entry.title.id);
      const laneName = group.name || t("Tasks");
      if (entry.title.textContent !== laneName) entry.title.textContent = laneName;
      const countText = String(group.count);
      if (entry.countEl.textContent !== countText) entry.countEl.textContent = countText;
      if (entry.el.parentNode !== this.board || entry.el !== anchor) this.board.insertBefore(entry.el, anchor || null);
      anchor = entry.el.nextSibling;
      this.fillLane(entry, snapshot, lang, taskIndex);
    }
  },

  fillLane(entry, snapshot, lang = language(), taskIndex) {
    const idx = taskIndex !== undefined ? taskIndex : taskIndexOf(snapshot.tasks);
    const items = entry.group.items, targets = this.focusTargets || [];
    const wanted = targets.length ? items.findIndex(item => targets.some(target => target.includes(item.record.id))) : -1;
    const count = Math.min(items.length, Math.max(PAGE, entry.drawn, wanted + 1));
    entry.drawn = count;
    if (count > PAGE) this.pages.set(entry.pageKey, count); else this.pages.delete(entry.pageKey);
    entry.emptyEl.hidden = items.length > 0;
    const shown = items.slice(0, count), keep = new Set(shown.map(item => item.record.id));
    for (const [id, card] of entry.cards) {
      if (!keep.has(id)) { card.remove(); entry.cards.delete(id); }
    }
    let index = 0;
    for (const item of shown) {
      const sig = this.cardSignature(item, snapshot, lang, idx);
      let card = entry.cards.get(item.record.id);
      if (!card) { card = this.makeCard(entry.body, item); entry.cards.set(item.record.id, card); }
      if (card.dataset.sig !== sig) this.fillCard(card, item, snapshot, sig, idx);
      card.orbitItem = item;
      const at = entry.body.children[index];
      if (at !== card) entry.body.insertBefore(card, at || entry.emptyEl || entry.end.el);
      index++;
    }
    if (entry.emptyEl.parentNode !== entry.body) entry.body.appendChild(entry.emptyEl);
    if (entry.end.el.parentNode !== entry.body || entry.body.lastChild !== entry.end.el) entry.body.appendChild(entry.end.el);
    if (entry.emptyEl.nextSibling !== entry.end.el) entry.body.insertBefore(entry.emptyEl, entry.end.el);
    entry.end.update(items.length - count);
  },

  cardSignature(item, snapshot, lang = language(), idx) {
    const task = item.record, value = task.values, fields = this.opt("fields", "tasks");
    const lock = this.taskLock(task, snapshot), assignees = assigneesOf(task);
    return JSON.stringify([
      task.heads, value.title, value.status, value.archived, value.priority, value.due, isOverdue(value),
      value.labels, value.project, assignees, assignees.map(id => this.memberLabel(id)),
      subtaskProgress(task, snapshot.tasks, idx), item.depth, item.groupKey,
      lock?.text || "", inlineTask(task), fields, this.state.groupBy, snapshot.canWrite, lang,
    ]);
  },

  makeCard(parent, item) {
    const task = item.record;
    const card = element(parent, "article", "orbit-board-card orbit-ui-card");
    card.dataset.taskId = task.id; card.dataset.focusKey = `${task.id}-card`;
    card.tabIndex = 0; card.setAttribute("role", "listitem"); card.orbitItem = item;
    this.dragSource(card, () => card.orbitItem);
    card.addEventListener("keydown", event => this.rowKey(event, card));
    card.addEventListener("click", event => {
      const current = card.orbitItem?.record;
      if (!current || event.target.closest?.(INTERACTIVE) || selectionWithin(card)) return;
      void this.runTask("Open source", () => this.openCard(current));
    });
    card.addEventListener("contextmenu", event => {
      const current = card.orbitItem?.record;
      if (!current) return;
      event.preventDefault();
      openMenu(this.plugin, this.taskMenu(current, this.plugin.snapshot()), event, card, this);
    });
    card.head = kit.el(card, "div", "orbit-board-card-head");
    card.meta = kit.el(card, "div", "orbit-board-card-meta");
    return card;
  },

  fillCard(card, item, snapshot, sig = "", idx) {
    const task = item.record, value = task.values, field = this.state.groupBy, fields = this.opt("fields", "tasks");
    card.dataset.sig = sig;
    card.dataset.priority = value.priority || "none"; card.dataset.status = value.status || "";
    card.classList.toggle("is-closed", ["done", "canceled"].includes(value.status) || Boolean(value.archived));
    card.style.setProperty("--orbit-board-depth", String(item.depth));
    const lock = this.taskLock(task, snapshot);
    card.draggable = snapshot.canWrite && !lock && !inlineTask(task);
    card.orbitItem = item;
    card.head.replaceChildren();
    card.meta.replaceChildren();
    if (field !== "status") { const status = value.archived ? null : kit.statusIcon(card.head, value.status); if (!status) setIcon(kit.el(card.head, "span", "orbit-ui-status"), "archive"); }
    kit.el(card.head, "span", "orbit-board-card-title", plainTitleOf(task)).title = plainTitleOf(task);
    const more = kit.iconButton(card.head, { icon: "more-horizontal", label: t("More actions"), size: "small", onClick: event => {
      event.stopPropagation();
      const current = card.orbitItem?.record;
      if (current) openMenu(this.plugin, this.taskMenu(current, this.plugin.snapshot()), event, more, this);
    } });
    more.classList.add("orbit-board-card-more"); more.dataset.focusKey = `${task.id}-more`; more.setAttribute("aria-haspopup", "menu");
    if (fields.includes("priority") && field !== "priority" && (value.priority || "none") !== "none") kit.priorityIcon(card.meta, value.priority).setAttribute("aria-label", t("Priority: {priority}", { priority: t(titleCase(value.priority)) }));
    if (fields.includes("due") && value.due) {
      const due = kit.el(card.meta, "span", "orbit-board-card-due", dueText(value.due));
      due.classList.toggle("is-overdue", isOverdue(value)); due.title = t("Due {date}", { date: value.due });
    }
    const progress = subtaskProgress(task, snapshot.tasks, idx);
    if (progress.total) { const node = kit.el(card.meta, "span", "orbit-board-mark"); setIcon(kit.el(node, "span", "orbit-board-mark-icon"), "list-tree"); kit.el(node, "span", "", `${progress.done}/${progress.total}`); node.title = t("{done} of {total} subtasks done", progress); }
    if (fields.includes("labels")) for (const label of (value.labels || []).slice(0, 1)) kit.el(card.meta, "span", "orbit-ui-chip", friendly(label));
    if (fields.includes("project") && field !== "project" && value.project) kit.el(card.meta, "span", "orbit-board-card-project", friendly(value.project)).title = friendly(value.project);
    // The discussion mark and the people end the line together, also when a narrow card wraps them to a second line.
    const end = kit.el(card.meta, "span", "orbit-board-card-end");
    const comment = kit.el(end, "span", "orbit-board-marks");
    this.discussion(card, task, "task", `board:${item.groupKey}`, comment);
    if (fields.includes("assignees") && assigneesOf(task).length) this.renderPeople(end, assigneesOf(task), snapshot, { max: 3 });
    return card;
  },

  // A compact card: kept for direct callers.
  renderCard(parent, item, snapshot) {
    const card = this.makeCard(parent, item);
    return this.fillCard(card, item, snapshot, this.cardSignature(item, snapshot));
  },

  // ---- Menus and actions ----
  // The task's menu (⋯ and right-click). Entries stay listed when disabled, so permissions are visible.
  taskMenu(task, snapshot) {
    const value = task.values, lock = this.taskLock(task, snapshot), writable = !lock;
    // Every decision linked to the task (its own, and those that link it): one entry, or one per decision by name.
    const linked = linkedDecisions(snapshot, task);
    const decisions = linked.length === 1 ? [{ title: "View linked decision", icon: "vote", action: () => this.openLinkedDecision(linked[0].id) }]
      : linked.map(entry => ({ title: "View linked decision", label: t("Decision: {title}", { title: fieldValue("decisionId", entry.id, snapshot) }), icon: "vote", action: () => this.openLinkedDecision(entry.id) }));
    return [
      { title: "Open details", icon: "panel-right-open", action: () => this.plugin.openTask(task.id) },
      taskLocation(task) && { title: "Open source", icon: "file-text", action: () => openTaskLocation(this.plugin, task) },
      "separator",
      { title: "Edit task", icon: "pencil", disabled: !writable, action: () => this.openEditor(task) },
      { title: "Add subtask", icon: "list-plus", disabled: !snapshot.canWrite || !canEdit(task, snapshot.actor), action: () => this.openEditor(null, { parentId: task.id, assignee: assigneesOf(task)[0] || "", assignees: assigneesOf(task) }) },
      // The keyboard way to what dropping a row on another row (or on a group's free space) does.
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

  archiveTask(task, archived) {
    const token = this.pushOptimistic(task, { archived });
    this.refreshSafely(true);
    return this.serializeEdit(async () => {
      try {
        const api = await this.plugin.readyProvider(true), current = api.get("task", task.id);
        if (!current || conflicted(current)) throw new Error("This task is no longer available.");
        if (!canEdit(current, api.getActor())) throw new Error("You do not have permission to edit this item.");
        if (current.source?.path) await assertNoteAccess(this.plugin.app, api, current.source.path, { action: "edit", doc: docPolicyOf(current) });
        if (Boolean(current.values.archived) !== Boolean(task.values.archived)) throw new Error("The task changed since it was displayed. Review it and try again.");
        await api.mutate("task", current.id, { archived }, { expectedHeads: current.heads });
        this.finishOptimistic(task.id, token, true, api.get("task", current.id)?.heads);
      } catch (error) {
        this.finishOptimistic(task.id, token, false);
        throw error;
      } finally {
        this.refreshSafely(true);
      }
    });
  },

  // A row opens its source document at the task line. Member task files and task notes are Orbit's data format, not
  // reading material, so those rows open details instead ("Open source" stays in details and the ⋯ menu); a journal
  // task without a source or note opens its details too.
  openCard(task) {
    return taskLocation(task) && !task.source?.managed ? openTaskLocation(this.plugin, task) : this.plugin.openTask(task.id);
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
      this.plugin.dragged = task.id; this.plugin.dragHeads = [...task.heads]; this.plugin.dragLane = item.groupKey;
      event.dataTransfer.setData(DRAG_TYPE, task.id);
      event.dataTransfer.effectAllowed = "move";
      node.classList.add("is-dragging");
    });
    node.addEventListener("dragend", () => {
      this.plugin.dragged = null; this.plugin.dragHeads = null; this.plugin.dragLane = null;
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
  acceptDrops(container, body, key, other) {
    if (other) return;
    let cache = null;
    const clearCache = () => { cache = null; };
    body?.addEventListener("scroll", clearCache, { passive: true });
    const boardState = getBoardDropState(this.board);
    const itemsOf = () => body ? [...body.children].filter(node => node.dataset?.taskId && node.dataset.taskId !== this.plugin.dragged) : [];
    const measure = () => {
      const dragId = this.plugin.dragged, boardEpoch = boardState ? boardState.epoch : 0;
      const bodyTop = body?.scrollTop || 0, boardTop = this.board?.scrollTop || 0, boardLeft = this.board?.scrollLeft || 0;
      if (cache && cache.epoch === boardEpoch && cache.dragId === dragId && cache.bodyTop === bodyTop && cache.boardTop === boardTop && cache.boardLeft === boardLeft) return cache;
      const doc = body?.ownerDocument;
      const nodes = itemsOf();
      const rects = nodes.map(node => {
        const box = node.getBoundingClientRect(), edge = box.height * (1 - INTO) / 2;
        return {
          node, left: box.left, right: box.right, top: box.top, bottom: box.bottom,
          mid: box.top + box.height / 2, edgeTop: box.top + edge, edgeBottom: box.bottom - edge,
          offsetTop: node.offsetTop || 0, offsetHeight: node.offsetHeight || 0,
        };
      });
      const gap = body ? parseFloat(doc?.defaultView?.getComputedStyle?.(body).rowGap) || 0 : 0;
      const lastBottom = rects.at(-1)?.bottom;
      cache = { epoch: boardEpoch, dragId, bodyTop, boardTop, boardLeft, nodes, rects, gap, lastBottom };
      return cache;
    };
    const slot = event => {
      const measured = measure(), { rects, nodes } = measured;
      const index = rects.findIndex(entry => event.clientY < entry.mid);
      const into = rects.find(entry =>
        event.clientX >= entry.left && event.clientX <= entry.right && event.clientY > entry.edgeTop && event.clientY < entry.edgeBottom)?.node || null;
      const free = !body || !nodes.length || (measured.lastBottom !== undefined && event.clientY > measured.lastBottom);
      return { items: nodes, rects, gap: measured.gap, index: index < 0 ? nodes.length : index, into, free };
    };
    container.addEventListener("dragover", event => {
      if (!this.plugin.dragged || !this.plugin.snapshot().canWrite) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      container.classList.add("is-drop-target");
      if (!body || !body.offsetParent) return;
      const { rects, gap, index, into } = slot(event), doc = body.ownerDocument;
      this.markDropInto(into);
      if (into) { this.dropLine?.remove(); return; }
      const line = this.dropLine ||= Object.assign(doc.createElement("div"), { className: "orbit-board-drop-line" });
      if (line.parentNode !== body) body.appendChild(line);
      const below = rects[index], above = rects[index - 1];
      // Kept inside the scroll box: above the first row the line would otherwise be clipped.
      line.style.top = `${Math.max(2, below ? below.offsetTop - gap / 2 - 1 : above ? above.offsetTop + above.offsetHeight + gap / 2 - 1 : 6)}px`;
    });
    container.addEventListener("dragleave", event => {
      if (container.contains(event.relatedTarget)) return;
      clearCache();
      container.classList.remove("is-drop-target");
      if (body && this.dropInto && body.contains(this.dropInto)) this.clearDropInto();
      if (body && this.dropLine?.parentNode === body) this.dropLine.remove();
    });
    container.addEventListener("drop", event => {
      event.preventDefault();
      container.classList.remove("is-drop-target");
      this.dropLine?.remove();
      this.clearDropInto();
      const id = this.plugin.dragged, expectedHeads = this.plugin.dragHeads, from = this.plugin.dragLane ?? null;
      const matchesDrag = Boolean(id && event.dataTransfer?.getData(DRAG_TYPE) === id);
      const result = matchesDrag ? slot(event) : null;
      clearCache();
      this.plugin.dragged = null; this.plugin.dragHeads = null; this.plugin.dragLane = null;
      if (!matchesDrag || !result) return;
      const { items, index, into, free } = result;
      if (into) { void this.runTask("Make subtask", () => this.nestTask(id, into.dataset.taskId, expectedHeads, key, from)); return; }
      void this.runTask("Move task", () => this.dropTask(id, key, items[index]?.dataset.taskId || body?.nextHidden?.() || null, expectedHeads, free, from));
    });
  },

  // The field that drops and moves may change: the grouping in the list and the board; none in the table, which is one
  // flat list (a drop there reorders, nests or lifts a subtask, and never changes status, people, priority or project).
  dropField() {
    return this.layout === "table" ? "none" : this.state.groupBy;
  },

  // Within its own group a drop reorders (switching to Manual order first); into another group it changes the field.
  // `free`: the drop landed in the group's free space, where a subtask becomes a top-level task again.
  dropTask(id, groupKey, beforeId, expectedHeads, free = false, from = null, field = this.dropField()) {
    const task = this.plugin.snapshot().tasks.find(record => record.id === id);
    const unparent = free && Boolean(task?.values.parentId) && !inlineTask(task);
    if (task && inGroup(task, field, groupKey)) {
      if (unparent) return this.move(id, groupKey, null, expectedHeads, true, { parentId: "" }, null, field);
      if (task.source && !task.source.managed) throw new Error("Inline tasks follow their source order.");
      if (this.sortFor("tasks") !== "rank") this.useManualOrder("Switched to Manual order so cards can be dragged into place.");
      return this.move(id, groupKey, beforeId, expectedHeads, true, {}, null, field);
    }
    return this.move(id, groupKey, beforeId, expectedHeads, false, unparent ? { parentId: "" } : {}, from, field);
  },

  // A drop on another task: the dragged task becomes its subtask, last among its subtasks (where ranks apply), and
  // follows its parent into the group it was dropped in (the maintainer's choice, 2026-10-29): the field the view groups
  // by takes the group's value, as a move between groups does (in the table, which has no groups, no field follows).
  // `laneKey` is the group of the drop; from the menu it is the parent's own value. An empty assignee group and the
  // Other assignments group never change the assignees. Never
  // onto itself or one of its own subtasks, never onto a mention, and never for an inline todo line (its parent is its
  // list indentation).
  nestTask(id, parentId, expectedHeads, laneKey = null, from = null, field = this.dropField()) {
    return this.serializeEdit(async () => {
      const api = await this.plugin.readyProvider(true), snapshot = this.plugin.snapshot();
      if (!snapshot.canWrite) throw new Error(snapshot.reason);
      const task = api.get("task", id), parent = api.get("task", parentId);
      if (!task || conflicted(task)) throw new Error("The task is missing or has unresolved conflicts. Refresh and resolve it before moving.");
      if (!canEdit(task, api.getActor())) throw new Error("You do not have permission to edit this item.");
      if (task.source?.path) await assertNoteAccess(this.plugin.app, api, task.source.path, { action: "edit", doc: docPolicyOf(task) });
      if (!expectedHeads || !same(expectedHeads, task.heads)) throw new Error("The task changed since it was displayed. Review its current column and retry the move.");
      if (inlineTask(task)) throw new Error("This todo line takes its parent from its list indentation in the note. Indent it there, or convert it to a task first.");
      if (!parent || conflicted(parent) || MENTION_KINDS.includes(parent.nativeKind)) throw new Error("Only a formal task can hold subtasks.");
      if (parentId === id || descendantsOf(id, snapshot.tasks).has(parentId)) throw new Error("A task cannot become a subtask of itself or of one of its own subtasks.");
      const lane = laneKey ?? (field === "assignee" ? assigneesOf(parent)[0] || "" : field === "status" ? parent.values.status : parent.values[field] || "");
      const follow = !["none"].includes(field) && !inGroup(task, field, lane) && (field === "status" ? STATUSES.includes(lane) : field !== "assignee" || (Boolean(lane) && lane !== OTHER_ASSIGNEES));
      if (task.values.parentId === parentId && !follow) return;
      const patch = { parentId, ...(follow ? groupPatch(task, field, from, lane) : {}) };
      if (!task.source || task.source.managed) {
        const siblings = snapshot.tasks.filter(record => record.id !== id && record.values.parentId === parentId && !conflicted(record));
        if (siblings.length && Math.max(...siblings.map(rank)) >= rank(task)) patch.rank = nextRank(siblings);
      }
      await api.mutate("task", id, patch, { expectedHeads });
      this.plugin.notify();
    });
  },

  // Errors of explicit row actions go to the view's inline status line, never to a corner toast.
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

  unnestTask(id, expectedHeads) {
    return this.serializeEdit(async () => {
      const api = await this.plugin.readyProvider(true), task = api.get("task", id);
      if (!task || conflicted(task)) throw new Error("The task is missing or has unresolved conflicts. Refresh and resolve it before moving.");
      if (!canEdit(task, api.getActor())) throw new Error("You do not have permission to edit this item.");
      if (task.source?.path) await assertNoteAccess(this.plugin.app, api, task.source.path, { action: "edit", doc: docPolicyOf(task) });
      if (!same(expectedHeads, task.heads)) throw new Error("The task changed since it was displayed. Review its current column and retry the move.");
      if (inlineTask(task)) throw new Error("This todo line takes its parent from its list indentation in the note. Indent it there, or convert it to a task first.");
      if (task.values.parentId) await api.mutate("task", id, { parentId: "" }, { expectedHeads });
      this.plugin.notify();
    });
  },

  // `extra`: fields the drop also changes (parentId "" when a subtask lands in a group's free space). `from`: the member
  // group the task was dragged from. The new rank sits between the task's drawn siblings around the drop position (the
  // tasks drawn under the same parent), so a drop between nested rows never ranks it among unrelated tasks.
  move(id, groupKey, beforeId, expectedHeads, rankOnly = false, extra = {}, from = null, field = this.dropField()) {
    return this.serializeEdit(async () => {
      if (groupKey === OTHER_ASSIGNEES) throw new Error("Other assignments is a display group, not a member. Choose a member or Unassigned.");
      const state = copy(this.state);
      const api = await this.plugin.readyProvider(true);
      if (!same(state, copy(this.state))) throw new Error("The board filters, grouping or sort changed during the move. Retry in the current view.");
      const task = api.get("task", id);
      if (!task || conflicted(task)) throw new Error("The task is missing or has unresolved conflicts. Refresh and resolve it before moving.");
      if (!canEdit(task, api.getActor())) throw new Error("You do not have permission to edit this item.");
      if (task.source?.path) await assertNoteAccess(this.plugin.app, api, task.source.path, { action: "edit", doc: docPolicyOf(task) });
      if (!expectedHeads || !same(expectedHeads, task.heads)) throw new Error("The task changed since it was displayed. Review its current column and retry the move.");
      const snapshot = this.plugin.snapshot();
      if (!snapshot.canWrite) throw new Error(snapshot.reason);
      if (field === "status" && !STATUSES.includes(groupKey) && groupKey !== "archived") throw new Error("Unknown status column.");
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
    });
  },
};

module.exports = { tasksPanel, inGroup, groupPatch, inlineTask };
