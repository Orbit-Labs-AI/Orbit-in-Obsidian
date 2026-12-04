"use strict";

const { setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { canEdit } = require("../../orbit-collab-core/permissions");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { PAGE, nextCount, sentinel } = require("../../orbit-collab-core/windowed-list");
const { STATUSES } = require("../../orbit-core/collab/core-constants");
const { docPolicyOf, noteAccessRefusal, assertNoteAccess, isQuarantinedTask } = require("./ui");
const {
  DRAG_TYPE, OTHER_ASSIGNEES, element, titleCase, conflicted, same, copy, plainTitleOf, memberEntries, assigneesOf, hasOnlyUnregisteredAssignees,
  between, isOverdue, dueLabel, hierarchy, subtaskProgress, taskLocation, openTaskLocation, openMenu, selectionWithin, fieldValue, rank, nextRank,
  MENTION_KINDS, descendantsOf, documentLinks, noteName, relationRefuser, relatedTasks, friendly, taskIndexOf, localDay, memberIndex, commentsApi,
} = require("./ui");
const { warmRecord, linkedDecisions } = require("./decisions-panel");
const { deletedDocument } = require("../../orbit-core/collab/notification-links");
const documentState = () => require("../../orbit-core/collab/document-state");
const { taskPlace } = require("../../orbit-collab-core/relevance");
const { NATURAL } = require("./view-options");

const sectionInfo = () => require("../../orbit-collab-core/notify-sections").SECTION_INFO;
const waitingModule = () => require("./waiting");
const WAITING_TASK_GROUPS = Object.freeze([["@waiting", "Waiting for me", "inbox"], ["@others", "In progress or waiting for others", "loader"], ["@done", "Done", "circle-check"], ["@archived", "Archived", "archive"]]);
const INTERACTIVE = "a, button, input, select, textarea, label, summary, .orbit-board-discussion-slot, .internal-link, .external-link, .tag, .orbit-person";
const INTO = 0.5;
const INLINE_PARENT = "This todo line takes its parent from its list indentation in the note. Indent it there, or convert it to a task first.";
const MAX_DEPTH = 3;
const PRIORITY_ORDER = ["urgent", "high", "medium", "low", "none"];
const WIDTHS = { status: "24px", priority: "24px", title: "minmax(0, 1fr)", labels: "132px", project: "112px", created: "76px", updated: "76px", due: "76px", assignees: "64px", actions: "28px" };
const TABLE_WIDTHS = { status: "112px", priority: "96px", title: "minmax(160px, 1fr)", labels: "132px", project: "120px", created: "88px", updated: "88px", due: "92px", assignees: "112px", actions: "28px" };
const LIST_ORDER = ["labels", "project", "created", "updated", "due", "assignees"];
const SORT_OF = { title: "title", priority: "priority", due: "due", created: "created", updated: "updated" };
const COLUMN_LABELS = { status: "Status", title: "Title", priority: "Priority", labels: "Labels", project: "Project", due: "Due date", assignees: "Assigned to", created: "Created", updated: "Updated" };
const CELL_CLASSES = { status: "mod-icon", priority: "mod-icon", title: "mod-title", labels: "mod-chips", project: "mod-meta", created: "mod-num", updated: "mod-num", due: "mod-num", assignees: "mod-icon", actions: "mod-actions" };
const EDIT_ACTIONS = { status: "edit-status", priority: "edit-priority", due: "edit-due", assignees: "edit-assignees" };
const TASK_VIEW_FIRST_PAINT_ROWS = 24;
const TASK_LIST_CACHE_LIMIT = 3;
const TASK_EDIT_TIMEOUT_MS = 60000;
const TASK_DETACHED_ROWS_PER_GROUP = 60;
const EDIT_NOT_SAVED = Symbol("edit not saved");
const inlineTask = task => Boolean(task?.source && !task.source.managed && !task.source.documentTask);
const holder = doc => doc.createElement("span");
const boardDropEpochs = new WeakMap();
const commentCountsBySnapshot = new WeakMap();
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

function inGroup(task, field, key) {
  if (field === "none") return true;
  if (field === "status") return task.values.archived ? key === "archived" : (task.values.status || "") === key;
  if (field === "assignee") return assigneesOf(task).length ? assigneesOf(task).includes(key) : key === "";
  if (field === "priority") return (task.values.priority || "none") === key;
  return (task.values[field] || "") === key;
}
function groupPatch(task, field, from, to) {
  if (field === "none") return {};
  if (field === "status") return to === "archived" ? { archived: true } : { status: to, ...(task.values.archived ? { archived: false } : {}) };
  if (field !== "assignee") return { [field]: to };
  if (!task.source) return { assignee: to };
  return { assignees: [...new Set([...assigneesOf(task).filter(login => from === null || login !== from), ...(to ? [to] : [])])] };
}
function drawnParent(record, ids) {
  const parentId = record.values.parentId;
  return parentId && parentId !== record.id && ids.has(parentId) ? parentId : "";
}

function dueDays(now = new Date()) {
  const day = offset => localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
  return { today: day(0), tomorrow: day(1), yesterday: day(-1) };
}

function dueText(value, days = dueDays()) {
  if (value === days.today) return t("Today");
  if (value === days.tomorrow) return t("Tomorrow");
  if (value === days.yesterday) return t("Yesterday");
  return dueLabel(value);
}

function groupIcon(spec, doc) {
  if (!spec || typeof spec === "string" || spec.nodeType === 1) return spec || null;
  if (spec.status) return kit.statusIcon(holder(doc), spec.status);
  if (spec.priority) return kit.priorityIcon(holder(doc), spec.priority);
  return null;
}

function iconKey(spec) {
  return !spec ? "" : typeof spec === "string" ? spec : spec.nodeType === 1 ? "el" : JSON.stringify(spec);
}

function commentCounts(snapshot) {
  const known = commentCountsBySnapshot.get(snapshot);
  if (known) return known;
  const counts = new Map();
  for (const record of Array.isArray(snapshot?.comments) ? snapshot.comments : []) {
    const values = record?.values;
    if (!values?.taskId || values.documentId || values.decisionId || values.deleted) continue;
    counts.set(values.taskId, (counts.get(values.taskId) || 0) + 1);
  }
  if (snapshot && typeof snapshot === "object") commentCountsBySnapshot.set(snapshot, counts);
  return counts;
}

function shownValue(record, field) {
  return field === "archived" ? Boolean(record?.values?.archived) : record?.values?.[field] ?? "";
}

function showsEdit(record, { values = {}, assignees = null } = {}) {
  if (!record?.values) return false;
  for (const [field, value] of Object.entries(values)) {
    const now = shownValue(record, field);
    if (!same(now, value) && !(field === "priority" && (now || "none") === (value || "none"))) return false;
  }
  return !assignees || same(assigneesOf(record), assignees);
}

function overlaid(record, { values = {}, assignees = null } = {}) {
  if (!record?.values) return record;
  return { ...record, values: { ...record.values, ...values }, ...(assignees ? { assignees: [...assignees] } : {}) };
}

function projectEdit(overlay, record) {
  if (!record?.values) return false;
  overlay.values = Object.fromEntries(Object.keys(overlay.values || {}).map(field => [field, shownValue(record, field)]));
  if (overlay.assignees) overlay.assignees = assigneesOf(record);
  return true;
}

function editLayerOf(view) {
  if (view.editLayer) return view.editLayer;
  const { optimisticLayer } = require("../../orbit-core/ui/optimistic");
  const layer = view.editLayer = optimisticLayer({ app: view.app || view.plugin?.app || null });
  layer.onChange(({ key }) => {
    syncEditMirror(view, key);
    view.plugin?.notify?.();
  });
  view.register?.(() => layer.dispose());
  return layer;
}

function syncEditMirror(view, key) {
  if (!(view.optimistic instanceof Map) || !view.editLayer) return;
  const ids = view.editLayer.patches().filter(entry => entry.key === key).map(entry => entry.id);
  if (ids.length) view.optimistic.set(key, ids.join(",")); else view.optimistic.delete(key);
}

function pruneEditMirror(view) {
  if (!(view.optimistic instanceof Map) || !view.optimistic.size) return;
  if (!view.editLayer) { view.optimistic.clear(); return; }
  const live = new Set(view.editLayer.patches().map(entry => entry.key));
  for (const key of [...view.optimistic.keys()]) if (!live.has(key)) view.optimistic.delete(key);
}

function keepFocus(row, fill) {
  const doc = row.ownerDocument, active = doc?.activeElement;
  const focusKey = active && active !== row && row.contains(active) ? active.dataset?.focusKey || "" : "";
  fill();
  if (!focusKey || (active.isConnected !== false && row.contains(active))) return;
  [...row.querySelectorAll("[data-focus-key]")].find(node => node.dataset.focusKey === focusKey)?.focus?.({ preventScroll: true });
}

const tasksPanel = {
  groupEntries(snapshot, includeOther = false, tasks = null) {
    const field = this.state.groupBy;
    const statuses = this.filtersOf("tasks").status || [];
    if (field === "status") {
      const shown = id => !["done", "canceled"].includes(id) || statuses.includes(id) || this.opt(id === "done" ? "showDone" : "showCanceled", "tasks");
      return [...STATUSES.filter(shown).map(id => [id, titleCase(id), { status: id }]),
        ...(statuses.includes("archived") ? [["archived", "Archived", { status: "archived" }]] : [])];
    }
    if (field === "priority") return PRIORITY_ORDER.map(id => [id, titleCase(id), { priority: id }]);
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

  groupName(key, label) {
    const field = this.state.groupBy;
    return field === "assignee" && key && key !== OTHER_ASSIGNEES || field === "project" && key ? friendly(label) : t(label);
  },

  renderTasks(tasks, snapshot) {
    const layout = this.layout;
    if (layout === "whiteboard") { this.renderWhiteboard(tasks, snapshot); return; }
    const groups = this.taskGroups(tasks, snapshot, layout === "table", layout === "list");
    if (layout === "board") this.renderLanes(groups, snapshot, this.state.filters.assignee === "@me" ? this.notifyKeys?.("tasks", snapshot) || null : null);
    else this.renderTaskRows(groups, snapshot, layout);
  },

  taskGroups(tasks, snapshot, flat = false, related = true) {
    const field = flat ? "none" : this.state.groupBy, members = new Set(memberEntries(snapshot).map(([id]) => id));
    const idx = taskIndexOf(snapshot.tasks);
    const all = idx ? idx.byId : new Map(snapshot.tasks.map(record => [record.id, record]));
    const layer = this.editLayer;
    const shown = layer ? tasks.map(record => layer.apply(record.id, record)) : tasks;
    pruneEditMirror(this);
    const waiting = related && !flat && this.state.filters.assignee === "@me" ? this.notifyKeys?.("tasks", snapshot) || null : null;
    const entries = waiting ? waitingModule().notifyEntries(this, "tasks", snapshot) : null;
    const groupEntries = waiting ? WAITING_TASK_GROUPS : flat ? [["", "", null]] : this.groupEntries(snapshot, true, shown);
    const buckets = new Map();
    for (let i = 0; i < groupEntries.length; i++) buckets.set(groupEntries[i][0], []);
    for (let i = 0; i < shown.length; i++) {
      const task = shown[i];
      if (waiting) {
        buckets.get(waiting.has(`task:${task.id}`) ? "@waiting" : task.values.archived ? "@archived" : ["done", "canceled"].includes(task.values.status) ? "@done" : "@others").push(task);
      } else if (flat || field === "none") {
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
    let extra = [];
    if (entries) {
      const joined = waitingModule().joinWaiting(entries, buckets.get("@waiting"), task => [`task:${task.id}`]);
      buckets.get("@others").push(...buckets.get("@waiting").filter(task => !joined.items.includes(task)));
      buckets.set("@waiting", joined.items);
      extra = joined.entries;
    }
    return groupEntries.map(([key, label, icon]) => {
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
      if (waiting) {
        const notes = key === "@waiting" ? extra.map(entry => ({ record: { id: waitingModule().entryKey(entry), values: {}, heads: [] }, entry, depth: 0, children: 0, folded: false, groupKey: key, siblings: [], parent: null })) : [];
        return { key, name: t(label), icon, other: true, fixed: true, history: key === "@done" || key === "@archived", items: [...items, ...notes], count: records.length + notes.length,
          note: key === "@waiting" && !records.length && !notes.length ? t("Nothing waits for you here.") : "", tip: key === "@waiting" ? t(sectionInfo().tasks.describe) : "" };
      }
      return { key, name: flat ? "" : this.groupName(key, label), icon, other, items, count: records.length };
    });
  },

  columns(layout) {
    const fields = this.opt("fields", "tasks");
    if (layout === "table") return ["status", "title", ...fields, "actions"];
    return ["status", ...(fields.includes("priority") ? ["priority"] : []), "title", ...LIST_ORDER.filter(id => fields.includes(id)), "actions"];
  },

  renderContext(snapshot, extra) {
    return { snapshot, writable: snapshot.canWrite, taskIndex: taskIndexOf(snapshot.tasks), days: dueDays(), language: language(),
      counts: commentsApi(this.app || this.plugin.app) ? commentCounts(snapshot) : null, members: memberIndex(snapshot), locks: new Map(), ...extra };
  },

  taskListOf(listKey, columns, layout) {
    const lists = this.taskLists;
    let list = lists?.get(listKey) || (this.taskList?.key === listKey ? this.taskList : null);
    if (list) {
      lists?.delete(listKey);
      lists?.set(listKey, list);
      if (list.root.parentNode !== this.board) this.board.appendChild(list.root);
      list.root.classList.toggle("mod-compact", this.opt("density", "tasks") === "compact");
      return list;
    }
    const table = layout === "table", widths = table ? TABLE_WIDTHS : WIDTHS;
    const root = kit.rows(this.board, { cols: columns.map(id => `var(--orbit-board-w-${id}, ${widths[id]})`).join(" ") });
    root.classList.add("orbit-board-rows", `is-${layout}`);
    root.classList.toggle("mod-compact", this.opt("density", "tasks") === "compact");
    if (table) root.classList.add("orbit-ui-table");
    list = { key: listKey, root, head: null, groups: new Map(), columns, layout, empty: null, emptyLine: null, disposed: false,
      dispose() {
        if (this.disposed) return;
        this.disposed = true;
        for (const entry of this.groups.values()) { entry.end.disconnect(); entry.list.dispose(); }
        this.groups.clear(); this.emptyLine?.remove(); this.empty?.remove(); this.root?.remove();
      } };
    if (lists) {
      lists.set(listKey, list);
      for (const [key, old] of lists) {
        if (lists.size <= TASK_LIST_CACHE_LIMIT) break;
        if (old === list || old === this.taskList) continue;
        lists.delete(key);
        old.dispose();
      }
    }
    return list;
  },

  renderTaskRows(groups, snapshot, layout) {
    const table = layout === "table", columns = this.columns(layout);
    const listKey = `${layout}:${this.state.groupBy}:${columns.join(",")}:${Boolean(snapshot.canWrite)}:${language()}`;
    const list = this.taskList = this.taskListOf(listKey, columns, layout);
    if (table) this.tableHead(list, columns);
    const ctx = this.renderContext(snapshot, { list, columns, layout });
    const shown = groups.filter(group => group.items.length || group.note);
    const wanted = new Set(shown.map(group => group.key));
    for (const [key, entry] of list.groups) if (!wanted.has(key)) { entry.end.disconnect(); entry.list.dispose(); entry.el.remove(); list.groups.delete(key); }
    let anchor = list.head ? list.head.nextSibling : list.root.firstChild, budget = TASK_VIEW_FIRST_PAINT_ROWS;
    for (const group of shown) {
      const entry = list.groups.get(group.key) || this.taskGroup(list, group, ctx);
      entry.group = group;
      entry.ctx = ctx;
      if (entry.header) {
        const folded = this.isFolded(`${this.state.groupBy}:${group.key}`, "tasks", Boolean(group.history));
        if (entry.folded !== folded) { entry.folded = folded; entry.handle.setOpen(!folded); }
        entry.handle.setCount(group.count);
        const title = entry.header.querySelector(".orbit-ui-group-title");
        if (title && title.textContent !== group.name) title.textContent = group.name;
        if (group.tip) entry.header.title = group.tip; else entry.header.removeAttribute("title");
      }
      if (entry.el !== anchor) list.root.insertBefore(entry.el, anchor || null);
      anchor = entry.el.nextSibling;
      if (!entry.folded) budget -= this.fillGroup(entry, ctx, Math.max(0, budget));
      if (group.note || entry.note) {
        entry.note ||= kit.el(entry.body, "p", "orbit-board-group-note");
        entry.note.textContent = group.note || "";
        entry.note.hidden = !group.note;
      }
    }
    this.emptyGroups(list, groups, ctx);
    if (!shown.length && !list.empty) list.empty = kit.empty(list.root, { icon: "list-checks", text: t("No tasks match these filters. Clear the search or choose All.") });
    else if (shown.length && list.empty) { list.empty.remove(); list.empty = null; }
  },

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
      th.type = "button"; th.dataset.focusKey = `th-${id}`; th.dataset.action = `sort-${id}`;
      if (sort === sortable) th.setAttribute("aria-sort", direction === "asc" ? "ascending" : "descending");
      th.addEventListener("click", () => {
        if (this.state.sortBy === sortable) this.setOpt("dir", this.direction() === "asc" ? "desc" : "asc", "tasks");
        else { this.setOpt("sort", sortable, "tasks"); this.setOpt("dir", NATURAL[sortable], "tasks"); }
        this.renderData();
      });
    }
  },

  taskGroup(list, group, ctx) {
    const doc = this.contentEl.ownerDocument, field = this.state.groupBy, plainGroup = ctx.layout === "table" || (field === "none" && !group.fixed);
    const foldKey = `${field}:${group.key}`, entry = { key: group.key, drawn: Math.max(PAGE, this.pages.get(`tasks:${foldKey}`) || 0), folded: false, ctx };
    if (plainGroup) {
      entry.el = entry.body = kit.el(list.root, "div", "orbit-board-group-rows");
      entry.body.setAttribute("role", "rowgroup");
    } else {
      let icon = groupIcon(group.icon, doc);
      if (!icon && field === "assignee" && group.key) icon = this.plugin.provider()?.renderPerson?.(holder(doc), group.key) || "user";
      const label = t("Add task to {label}", { label: group.name });
      entry.folded = this.isFolded(foldKey, "tasks", Boolean(group.history));
      entry.handle = kit.group(list.root, { key: group.key, title: group.name, icon, count: group.count, open: !entry.folded,
        actions: group.other || group.key === "archived" || !ctx.writable ? [] : [{ icon: "plus", label, onClick: () => this.openEditor(null, this.groupDefaults(group.key)) }],
        onToggle: open => { entry.folded = !open; this.setFolded(foldKey, !open, "tasks"); if (open) this.fillGroup(entry, entry.ctx); } });
      entry.el = entry.handle.el; entry.header = entry.handle.header; entry.body = entry.handle.body;
      entry.el.dataset.group = group.key;
      const toggle = entry.header.querySelector(".orbit-ui-group-toggle");
      toggle.dataset.focusKey = `group:${foldKey}`; toggle.dataset.action = "fold-group";
      entry.body.setAttribute("role", "list");
    }
    entry.end = sentinel(entry.body, { root: this.board, more: () => { entry.drawn = nextCount(entry.drawn, entry.group.items.length); this.fillGroup(entry, entry.ctx); },
      label: left => t("Show {count} more", { count: left }) });
    const { keyedList } = require("../../orbit-core/ui/keyed-list");
    entry.list = keyedList(entry.body, { key: item => item.record.id, sig: item => item.sig, anchor: entry.end.el, keep: TASK_DETACHED_ROWS_PER_GROUP,
      create: (item, { context }) => this.makeTaskRow(entry.body, item, context),
      update: (node, item, { context }) => { this.fillTaskRow(node, item, context); } });
    entry.pageKey = `tasks:${foldKey}`;
    this.acceptDrops(entry.el, entry.body, group.key, group.other);
    list.groups.set(group.key, entry);
    return entry;
  },

  fillGroup(entry, ctx, firstPaint = TASK_VIEW_FIRST_PAINT_ROWS) {
    const items = entry.group.items, targets = this.focusTargets || [];
    const wanted = targets.length ? items.findIndex(item => targets.some(target => target.includes(item.record.id))) : -1;
    const count = Math.min(items.length, Math.max(PAGE, entry.drawn, wanted + 1));
    entry.drawn = count;
    if (count > PAGE) this.pages.set(entry.pageKey, count); else this.pages.delete(entry.pageKey);
    const shown = items.slice(0, count);
    const share = this.paintShare(entry, shown, item => this.rowSignature(item, ctx), Math.max(firstPaint, wanted + 1));
    const drawing = entry.list.set(shown, { context: ctx, firstPaint: share });
    this.followItems(entry, shown);
    entry.end.update(items.length - count, { after: drawing });
    return shown.length;
  },

  followItems(entry, shown) {
    for (const item of shown) {
      const node = entry.list.nodeOf(item.record.id);
      if (node) node.orbitItem = item;
    }
  },

  paintShare(entry, shown, signature, positions) {
    let share = 0;
    shown.forEach((item, index) => {
      item.sig = signature(item);
      const node = entry.list.nodeOf(item.record.id);
      if (index < positions && (!node || node.dataset.sig !== item.sig)) share += 1;
    });
    return share;
  },

  rowSignature(item, ctx) {
    if (item.entry) { item.model = null; return waitingModule().entrySig(item.entry); }
    item.model = this.rowModel(item, ctx);
    return JSON.stringify(item.model);
  },

  rowModel(item, ctx) {
    const record = item.record, value = record.values, columns = ctx.columns, show = id => columns.includes(id);
    const lock = this.lockFor(record, ctx), inline = inlineTask(record);
    const time = at => (Number.isFinite(at) && at > 0 ? [kit.relativeTime(at), new Date(at).toLocaleString()] : ["", ""]);
    return {
      id: record.id, status: value.archived ? "archived" : value.status || "todo", priority: value.priority || "none",
      closed: ["done", "canceled"].includes(value.status) || Boolean(value.archived), depth: item.depth, children: item.children, folded: item.folded,
      draggable: Boolean(ctx.writable && !lock && !inline), lock: lock?.text || "", inline,
      title: plainTitleOf(record),
      progress: subtaskProgress(record, ctx.snapshot.tasks, ctx.taskIndex),
      parent: item.parent ? [item.parent.id, plainTitleOf(item.parent)] : null,
      blockers: this.blockers(record, ctx.snapshot, ctx.taskIndex).map(plainTitleOf),
      related: relatedTasks(ctx.snapshot, record, ctx.taskIndex).length,
      documents: documentLinks(record).map(noteName),
      thread: this.threadState(record, `${ctx.layout}:${item.groupKey}`, ctx),
      labels: show("labels") ? (value.labels || []).map(friendly) : [],
      project: show("project") ? friendly(value.project || "") : "",
      created: show("created") ? time(Date.parse(value.createdAt || "")) : null,
      updated: show("updated") ? time(this.updatedAt(record)) : null,
      due: show("due") ? [value.due || "", value.due ? dueText(value.due, ctx.days) : "", isOverdue(value)] : null,
      people: show("assignees") ? assigneesOf(record).map(login => [login, this.memberLabel(login), ctx.members.has(login)]) : [],
      columns, layout: ctx.layout, writable: Boolean(ctx.writable), language: ctx.language,
    };
  },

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

  lockFor(record, ctx) {
    if (ctx.locks.has(record)) return ctx.locks.get(record);
    const lock = this.taskLock(record, ctx.snapshot);
    ctx.locks.set(record, lock);
    return lock;
  },

  threadState(record, slot, ctx) {
    if (!ctx.counts) return null;
    if (this.discussions?.has(`task:${record.id}:${slot}`)) return "open";
    const draft = this.plugin.drafts?.get?.(`task:${record.id}`);
    if (draft?.open || String(draft?.text || "").trim()) return "open";
    return ctx.counts.get(record.id) || 0;
  },

  makeTaskRow(body, item, ctx) {
    if (item.entry) { const node = waitingModule().renderEntryRow(this, body, item.entry); node.orbitItem = item; return node; }
    const row = kit.el(body, "div", "orbit-ui-row is-action orbit-board-row orbit-board-task-row");
    row.setAttribute("role", ctx.layout === "table" ? "row" : "listitem"); row.tabIndex = 0;
    row.dataset.action = "open-task";
    row.cells = new Map();
    for (const id of ctx.columns) {
      const cell = kit.cell(row, `${CELL_CLASSES[id]} orbit-board-cell is-${id}`);
      cell.dataset.field = id;
      if (ctx.layout === "table" && ["status", "priority"].includes(id)) cell.classList.replace("mod-icon", "mod-meta");
      if (ctx.writable && ["status", "priority", "due", "assignees"].includes(id)) {
        const control = kit.el(cell, "button", `orbit-ui-btn mod-quiet mod-small orbit-board-cell-edit${ctx.layout !== "table" && ["status", "priority"].includes(id) ? " mod-icon" : ""}`);
        control.type = "button"; control.setAttribute("aria-haspopup", "dialog"); control.dataset.action = EDIT_ACTIONS[id];
        control.addEventListener("click", event => { event.stopPropagation(); this.editCell(id, control, row); });
        cell.control = control;
      }
      if (id === "actions") {
        const more = kit.iconButton(cell, { icon: "more-horizontal", label: t("More actions"), size: "small", onClick: event => { event.stopPropagation(); openMenu(this.plugin, this.taskMenu(row.orbitItem.record, this.plugin.snapshot()), event, more, this); } });
        more.setAttribute("aria-haspopup", "menu"); more.dataset.action = "task-menu"; cell.control = more;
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
    this.fillTaskRow(row, item, ctx);
    return row;
  },

  fillTaskRow(row, item, ctx) {
    if (item.entry) { waitingModule().fillEntryRow(this, row, item.entry); row.orbitItem = item; return; }
    keepFocus(row, () => this.drawTaskRow(row, item, ctx));
  },

  drawTaskRow(row, item, ctx) {
    const record = item.record, model = item.model || this.rowModel(item, ctx), table = ctx.layout === "table";
    const key = record.id, status = model.status, priority = model.priority;
    row.orbitItem = item;
    row.dataset.sig = item.sig || JSON.stringify(model); row.dataset.taskId = record.id; row.dataset.status = status; row.dataset.priority = priority; row.dataset.focusKey = `${key}-row`;
    row.dataset.orbitTopicId = record.id; row.dataset.orbitTopicKind = "task";
    row.classList.toggle("is-closed", model.closed);
    row.style.setProperty("--orbit-board-depth", String(item.depth));
    row.draggable = model.draggable;
    const lock = model.lock ? { text: model.lock } : null;
    const inline = model.inline ? { text: t("Inline tasks keep their original Markdown: title, completion and people change here; open the source for the rest.") } : null;
    for (const [id, cell] of row.cells) {
      const control = cell.control;
      if (id === "actions") { control.dataset.focusKey = `${key}-more`; continue; }
      const target = control || cell;
      if (control) control.dataset.focusKey = `${key}-${id}`;
      const refused = ["priority", "due"].includes(id) ? lock || inline : lock;
      target.replaceChildren();
      if (id === "status") {
        kit.statusIcon(target, status);
        if (table) kit.el(target, "span", "orbit-board-cell-text", t(titleCase(status)));
        this.cellLabel(target, t("{field}: {value}", { field: t("Status"), value: t(titleCase(status)) }), refused);
      } else if (id === "priority") {
        kit.priorityIcon(target, priority);
        if (table) kit.el(target, "span", "orbit-board-cell-text", t(titleCase(priority)));
        this.cellLabel(target, t("{field}: {value}", { field: t("Priority"), value: t(titleCase(priority)) }), refused);
      } else if (id === "title") this.titleCell(cell, item, ctx);
      else if (id === "labels") {
        const labels = model.labels;
        for (const label of labels.slice(0, 2)) kit.el(cell, "span", "orbit-ui-chip", label).title = label;
        if (labels.length > 2) kit.el(cell, "span", "orbit-board-more", `+${labels.length - 2}`).title = labels.slice(2).join(", ");
      } else if (id === "project") { cell.textContent = model.project; cell.title = model.project; }
      else if (id === "created" || id === "updated") {
        const [text, full] = model[id] || ["", ""];
        cell.textContent = text;
        if (full) cell.title = full; else cell.removeAttribute("title");
      } else if (id === "due") {
        const [due, text, late] = model.due || ["", "", false];
        target.classList.toggle("is-overdue", late);
        if (due) kit.el(target, "span", "orbit-board-cell-text", text);
        else if (control && !refused) { const icon = kit.el(target, "span", "orbit-board-cell-empty"); setIcon(icon, "calendar"); }
        this.cellLabel(target, due ? t("Due {date}", { date: due }) : t("Set due date"), refused);
      } else if (id === "assignees") {
        const people = model.people.map(([login]) => login);
        if (people.length) this.renderPeople(target, people, ctx.snapshot, { max: table ? 2 : 3 });
        else if (control && !refused) { const icon = kit.el(target, "span", "orbit-board-cell-empty"); setIcon(icon, "user-plus"); }
        if (table && people.length === 1) kit.el(target, "span", "orbit-board-cell-text", model.people[0][1]);
        this.cellLabel(target, people.length ? t("{field}: {value}", { field: t("Assigned to"), value: model.people.map(([, label]) => label).join(language() === "en" ? ", " : "、") }) : t("Assign members"), refused);
      }
    }
  },

  cellLabel(node, text, refused) {
    const button = node.tagName === "BUTTON";
    node.setAttribute("aria-label", refused && button ? `${text} · ${refused.text}` : text);
    if (!button) return;
    if (refused) node.setAttribute("aria-disabled", "true"); else node.removeAttribute("aria-disabled");
  },

  titleCell(cell, item, ctx) {
    const record = item.record, model = item.model || this.rowModel(item, ctx), separator = language() === "en" ? ", " : "、";
    const current = () => cell.parentNode?.orbitItem || item;
    if (item.children) {
      const fold = kit.iconButton(cell, { icon: item.folded ? "chevron-right" : "chevron-down", size: "small", label: t(item.folded ? "Show {count} subtasks" : "Hide {count} subtasks", { count: item.children }),
        onClick: event => { event.stopPropagation(); this.folded.set(`children:${record.id}`, !item.folded); this.renderData(); } });
      fold.classList.add("orbit-board-fold"); fold.setAttribute("aria-expanded", String(!item.folded)); fold.dataset.focusKey = `${record.id}-fold`; fold.dataset.action = "fold-subtasks";
    }
    const title = kit.el(cell, "span", "orbit-board-title", model.title);
    title.title = model.title;
    const marks = kit.el(cell, "span", "orbit-board-marks");
    const mark = (icon, text, tip, onClick) => {
      const node = onClick ? kit.el(marks, "button", "orbit-board-mark") : kit.el(marks, "span", "orbit-board-mark");
      if (onClick) { node.type = "button"; node.addEventListener("click", event => { event.stopPropagation(); onClick(event, node); }); }
      setIcon(kit.el(node, "span", "orbit-board-mark-icon"), icon);
      if (text) kit.el(node, "span", "", text);
      node.setAttribute("aria-label", tip);
      return node;
    };
    const progress = model.progress;
    if (progress.total) mark("list-tree", `${progress.done}/${progress.total}`, t("{done} of {total} subtasks done", progress)).classList.toggle("is-done", progress.done === progress.total);
    if (item.parent) mark("corner-left-up", "", t("Subtask of {title}", { title: model.parent?.[1] || plainTitleOf(item.parent) }), () => { const parent = current().parent; if (parent) void this.runTask("Open source", () => this.openCard(parent)); }).dataset.action = "open-parent";
    if (model.blockers.length) mark("ban", String(model.blockers.length), t("Blocked by {count}: {titles}", { count: model.blockers.length, titles: model.blockers.join(separator) })).classList.add("is-blocked");
    if (model.related) mark("link-2", String(model.related), t("{count} related tasks", { count: model.related }));
    if (model.documents.length) {
      mark("paperclip", String(model.documents.length), model.documents.join(separator), (event, node) => {
        const { documentStates, DOCUMENT_STATE_LOOKS } = documentState(), states = documentStates(this.app || this.plugin.app);
        openMenu(this.plugin, documentLinks(current().record).map(path => {
          const info = states.stateOf(path), look = DOCUMENT_STATE_LOOKS[info.state], at = info.state === "archived" && info.path ? info.path : path;
          const gone = info.state === "deleted" || Boolean(deletedDocument(this.app || this.plugin.app, path));
          return { title: "Open linked note", label: noteName(path) + (look ? ` · ${t(look.text)}` : ""), icon: look ? look.icon : "file-text", disabled: gone, action: () => this.plugin.openNote(at) };
        }), event, node, this);
      }).dataset.action = "open-documents";
    }
    if (record.lifecycle) documentState().documentStateChip(marks, { state: record.lifecycle.state, path: record.source?.path || documentLinks(record)[0] || "" });
    this.threadMark(cell.parentNode, () => current().record, `${ctx.layout}:${item.groupKey}`, marks, model.thread);
  },

  threadMark(host, recordOf, slot, marks, state) {
    if (state === null || state === undefined) return;
    const record = recordOf();
    if (state === "open") { this.mountThread(host, record, slot, marks); return; }
    const count = Number(state) || 0;
    const toggle = kit.button(marks, { icon: "message-square", variant: "quiet", size: "small", label: count ? String(count) : "", tooltip: t("Discussion ({count})", { count }) });
    toggle.classList.add("orbit-discussion-toggle", "orbit-board-thread-toggle");
    toggle.querySelector(".orbit-ui-btn-label")?.classList.add("orbit-discussion-count");
    toggle.setAttribute("aria-expanded", "false");
    toggle.dataset.action = "open-discussion";
    toggle.dataset.focusKey = `task:${record.id}:${slot}-comment`;
    toggle.addEventListener("click", event => {
      event.stopPropagation();
      toggle.remove();
      const mounted = this.mountThread(host, recordOf(), slot, marks);
      mounted?.focus?.();
      const thread = host.querySelector(".orbit-discussion")?.orbitDiscussion;
      if (typeof thread?.open === "function") thread.open({ focus: true }); else mounted?.click?.();
    });
  },

  mountThread(host, record, slot, marks) {
    this.discussion(host, record, "task", slot, marks);
    const toggle = marks.querySelector(".orbit-discussion-toggle");
    if (toggle) marks.appendChild(toggle);
    return toggle;
  },

  editCell(id, control, row) {
    const item = row.orbitItem, task = item?.record;
    if (!task || control.getAttribute("aria-disabled") === "true") return;
    if (id === "status") this.pickStatus(control, task);
    else if (id === "priority") this.pickPriority(control, task);
    else if (id === "due") {
      const { openDatePicker } = require("../../orbit-collab-core/date-picker");
      openDatePicker(control, { value: task.values.due || "", onPick: date => this.editTask(task, { due: date }, control, "Change due date"),
        onClear: () => this.editTask(task, { due: "" }, control, "Change due date") });
    } else if (id === "assignees") this.pickAssignees(control, task);
  },

  pickStatus(anchor, task) {
    const doc = anchor.ownerDocument, current = task.values.archived ? "archived" : task.values.status;
    const ids = inlineTask(task) ? ["todo", "done"] : [...STATUSES, ...(!task.source || task.source.managed ? ["archived"] : [])];
    kit.popover(anchor, (panel, close) => {
      const section = kit.popSection(panel);
      for (const id of ids) {
        kit.popRow(section, { label: t(titleCase(id)), icon: kit.statusIcon(holder(doc), id), checked: id === current, onClick: () => {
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

  serializeEdit(action) {
    const run = (this.editQueue || Promise.resolve()).then(action);
    this.editQueue = run.catch(() => {});
    return run;
  },

  optimisticEdit(task, overlay, write) {
    const { optimistic } = require("../../orbit-core/ui/optimistic");
    const layer = editLayerOf(this), guard = { before: null, noop: false };
    const edit = optimistic(layer, {
      key: task.id,
      patch: record => overlaid(record, overlay),
      write: () => Promise.resolve(write(guard, overlay)).then(after => {
        if (after?.id === task.id) layer.apply(task.id, after);
        return after;
      }),
      settled: live => guard.noop || showsEdit(live, overlay) || Boolean(guard.before && live?.heads && !same(live.heads, guard.before)),
      timeoutMs: TASK_EDIT_TIMEOUT_MS,
    });
    this.paintEdit(task.id);
    return edit;
  },

  paintEdit(id) {
    const layer = this.editLayer, live = layer ? this.shownTask(id) : null;
    if (!live) return;
    const record = layer.apply(id, live);
    for (const entry of [...(this.taskList?.groups?.values() || []), ...(this.boardLanes?.lanes?.values() || [])]) {
      const node = entry.list?.nodeOf(id);
      if (!node?.orbitItem || !entry.ctx) continue;
      const item = { ...node.orbitItem, record, model: null };
      if (entry.lane) { item.sig = this.cardSignature(item, entry.ctx); this.fillCard(node, item, entry.ctx); }
      else { item.sig = this.rowSignature(item, entry.ctx); this.fillTaskRow(node, item, entry.ctx); }
    }
  },

  queueEdit(label, task, overlay, change) {
    const edit = this.optimisticEdit(task, overlay, (guard, shownOverlay) => this.serializeEdit(async () => {
      let after = null;
      const ok = await this.plugin.run(label, async () => {
        const { api, current } = await this.editable(task.id);
        guard.before = current.heads;
        const onPending = record => { if (projectEdit(shownOverlay, record)) this.plugin.notify?.(); };
        await change(api, current, guard, onPending);
        after = api.get("task", current.id) || null;
      }, null, this);
      if (!ok) throw EDIT_NOT_SAVED;
      return after;
    }));
    return edit.then(() => true, error => { if (error === EDIT_NOT_SAVED) return false; throw error; });
  },

  editTask(task, values, control, label) {
    const shown = Object.fromEntries(Object.keys(values).map(field => [field, shownValue(task, field)]));
    const toggle = inlineTask(task) && "status" in values;
    return this.queueEdit(label, task, { values: { ...values } }, async (api, current, guard, onPending) => {
      for (const [field, value] of Object.entries(shown)) {
        const now = shownValue(current, field);
        if (!same(now, value) && !(field === "priority" && (now || "none") === (value || "none"))) throw new Error("The task changed since it was displayed. Review it and try again.");
      }
      if (toggle) {
        if ((current.values.status === "done") !== (values.status === "done")) await api.workspace.toggleTask(current.id, current.heads);
        else guard.noop = true;
        return;
      }
      await api.mutate("task", current.id, values, { expectedHeads: current.heads, onPending });
    });
  },
  editAssignees(task, people, control, { login, add } = {}) {
    return this.queueEdit("Assign members", task, { values: task.source ? {} : { assignee: people[0] || "" }, assignees: [...people] }, async (api, current, guard, onPending) => {
      const now = assigneesOf(current);
      const next = login ? (add ? [...new Set([...now, login])] : now.filter(id => id !== login)) : people;
      if (same(next, now)) { guard.noop = true; return; }
      await api.mutate("task", current.id, current.source ? { assignees: next } : { assignee: next[0] || "" }, { expectedHeads: current.heads, onPending });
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

  rowKey(event, row) {
    if (event.target !== row) return;
    const item = row.orbitItem, task = item?.record;
    if (!task) return;
    if (event.key === 'Enter') { event.preventDefault(); void this.runTask("Open source", () => this.openCard(task)); return; }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const step = event.key === 'ArrowUp' ? -1 : 1;
    if (!event.altKey) { this.adjacentRow(row, step)?.focus(); return; }
    this.keyMove(item, step, row.dataset.focusKey);
  },

  adjacentRow(row, step) {
    const scope = this.board || row.parentNode;
    const rows = [...scope.querySelectorAll(".orbit-board-row, .orbit-board-card")].filter(node => {
      const group = node.closest?.(".orbit-ui-group");
      return !group || group.classList.contains("is-open");
    });
    return rows[rows.indexOf(row) + step] || null;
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

  groupDefaults(key) {
    const field = this.state.groupBy;
    if (field === "none") return {};
    if (field === "assignee") return { assignee: key, assignees: key ? [key] : [] };
    return { [field]: key };
  },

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

  laneWaitingOf(groups, snapshot, waiting) {
    const placed = new Map();
    for (const group of groups) for (const item of group.items) if (item.record && waiting.has(`task:${item.record.id}`)) placed.set(item.record.id, item.record);
    const entries = waitingModule().notifyEntries(this, "tasks", snapshot);
    if (!entries) return { marked: new Set(placed.keys()), more: [...waiting].filter(key => !placed.has(key.slice(5))).length };
    const joined = waitingModule().joinWaiting(entries, [...placed.values()], task => [`task:${task.id}`]);
    return { marked: new Set(joined.items.map(task => task.id)), more: joined.entries.length };
  },

  renderLanes(groups, snapshot, waiting = null) {
    this.board.classList.remove("is-scroll", "is-whiteboard"); this.board.classList.add("is-lanes");
    const field = this.state.groupBy, doc = this.contentEl.ownerDocument;
    const ctx = this.renderContext(snapshot, { layout: "board", field, fields: this.opt("fields", "tasks") });
    this.laneWaiting = waiting ? this.laneWaitingOf(groups, snapshot, waiting) : null;
    ctx.waiting = this.laneWaiting?.marked || null;
    this.showWaitingLine?.(this.laneWaiting?.more || 0);
    let board = this.boardLanesByField?.get(field) || (this.boardLanes?.field === field ? this.boardLanes : null);
    if (!board || board.el !== this.board || board.field !== field) {
      if (board && board.field === field) board.dispose?.();
      board = {
        el: this.board,
        field,
        lanes: new Map(),
        dispose() {
          for (const entry of this.lanes.values()) { entry.end?.disconnect(); entry.list?.dispose(); entry.el?.remove(); }
          this.lanes.clear();
        },
      };
      this.boardLanesByField?.set(field, board);
    }
    this.boardLanes = board;
    const shown = groups.filter(group => !(group.other && !group.items.length));
    const wanted = new Set(shown.map(group => group.key));
    for (const [key, entry] of board.lanes) {
      if (!wanted.has(key)) { entry.end?.disconnect(); entry.list?.dispose(); entry.el.remove(); board.lanes.delete(key); }
    }
    let anchor = this.board.firstChild, laneIndex = 0;
    for (const group of shown) {
      laneIndex++;
      const iconId = field === "assignee" && group.key ? `person:${group.key}:${this.memberLabel(group.key)}` : iconKey(group.icon) || "el";
      const staticKey = JSON.stringify([group.other, group.key === "archived", snapshot.canWrite, iconId]);
      let entry = board.lanes.get(group.key);
      if (entry && entry.staticKey !== staticKey) {
        entry.end?.disconnect(); entry.list?.dispose(); entry.el.remove(); board.lanes.delete(group.key); entry = null;
      }
      if (!entry) entry = this.makeLane(board, group, ctx, staticKey, doc);
      entry.group = group; entry.ctx = ctx;
      entry.title.id = `${this.uid}-lane-${laneIndex}`;
      entry.lane.setAttribute("aria-labelledby", entry.title.id);
      const laneName = group.name || t("Tasks");
      if (entry.title.textContent !== laneName) entry.title.textContent = laneName;
      const countText = String(group.count);
      if (entry.countEl.textContent !== countText) entry.countEl.textContent = countText;
      if (entry.el.parentNode !== this.board || entry.el !== anchor) this.board.insertBefore(entry.el, anchor || null);
      anchor = entry.el.nextSibling;
      this.fillLane(entry, ctx, Math.ceil(TASK_VIEW_FIRST_PAINT_ROWS / shown.length));
    }
  },

  makeLane(board, group, ctx, staticKey, doc) {
    const field = ctx.field, lane = element(this.board, "section", "orbit-board-lane");
    lane.dataset.group = group.key;
    const header = element(lane, "header", "orbit-board-lane-header");
    let icon = groupIcon(group.icon, doc);
    if (!icon && field === "assignee" && group.key) icon = this.plugin.provider()?.renderPerson?.(holder(doc), group.key) || "user";
    const box = kit.el(header, "span", "orbit-board-lane-icon");
    if (typeof icon === "string") setIcon(box, icon); else if (icon) box.appendChild(icon);
    const title = kit.el(header, "h3", "orbit-board-lane-title", group.name || t("Tasks"));
    const countEl = kit.el(header, "span", "orbit-ui-count", String(group.count));
    kit.el(header, "span", "orbit-ui-spacer");
    const entry = {
      key: group.key, staticKey, group, ctx, lane, el: lane, title, countEl,
      drawn: Math.max(PAGE, this.pages.get(`tasks:${field}:${group.key}`) || 0),
      pageKey: `tasks:${field}:${group.key}`,
    };
    if (!group.other && group.key !== "archived" && ctx.writable) {
      const add = kit.iconButton(header, { icon: "plus", label: t("Add task to {label}", { label: group.name || t("Tasks") }), size: "small",
        onClick: () => this.openEditor(null, this.groupDefaults(entry.group.key)) });
      add.dataset.focusKey = `add:${field}:${group.key}`; add.dataset.action = "add-task";
    }
    const body = entry.body = element(lane, "div", "orbit-board-lane-body"); body.setAttribute("role", "list");
    entry.emptyEl = element(body, "div", "orbit-board-drop-zone", "Drop here");
    entry.end = sentinel(body, {
      root: body,
      more: () => { entry.drawn = nextCount(entry.drawn, entry.group.items.length); this.fillLane(entry, entry.ctx); },
      label: left => t("Show {count} more", { count: left }),
    });
    const { keyedList } = require("../../orbit-core/ui/keyed-list");
    entry.list = keyedList(body, { key: item => item.record.id, sig: item => item.sig, anchor: entry.emptyEl, keep: TASK_DETACHED_ROWS_PER_GROUP,
      create: (item, { context }) => this.makeCard(body, item, context),
      update: (node, item, { context }) => { this.fillCard(node, item, context); } });
    body.nextHidden = () => entry.group.items[entry.drawn]?.record.id || null;
    this.acceptDrops(lane, body, group.key, group.other);
    board.lanes.set(group.key, entry);
    return entry;
  },

  fillLane(entry, ctx, firstPaint = TASK_VIEW_FIRST_PAINT_ROWS) {
    const items = entry.group.items, targets = this.focusTargets || [];
    const wanted = targets.length ? items.findIndex(item => targets.some(target => target.includes(item.record.id))) : -1;
    const count = Math.min(items.length, Math.max(PAGE, entry.drawn, wanted + 1));
    entry.drawn = count;
    if (count > PAGE) this.pages.set(entry.pageKey, count); else this.pages.delete(entry.pageKey);
    entry.emptyEl.hidden = items.length > 0;
    const shown = items.slice(0, count);
    const share = this.paintShare(entry, shown, item => this.cardSignature(item, ctx), Math.max(firstPaint, wanted + 1));
    if (entry.emptyEl.parentNode !== entry.body) entry.body.appendChild(entry.emptyEl);
    if (entry.end.el.parentNode !== entry.body || entry.body.lastChild !== entry.end.el) entry.body.appendChild(entry.end.el);
    if (entry.emptyEl.nextSibling !== entry.end.el) entry.body.insertBefore(entry.emptyEl, entry.end.el);
    const drawing = entry.list.set(shown, { context: ctx, firstPaint: share });
    this.followItems(entry, shown);
    entry.end.update(items.length - count, { after: drawing });
    return shown.length;
  },

  cardSignature(item, ctx) {
    item.model = this.cardModel(item, ctx);
    return JSON.stringify(item.model);
  },

  cardModel(item, ctx) {
    const task = item.record, value = task.values, fields = ctx.fields, field = ctx.field, lock = this.lockFor(task, ctx), priority = value.priority || "none";
    return {
      id: task.id, status: value.status || "", archived: Boolean(value.archived), priority, depth: item.depth, group: item.groupKey,
      closed: ["done", "canceled"].includes(value.status) || Boolean(value.archived),
      draggable: Boolean(ctx.writable && !lock && !inlineTask(task)), lock: lock?.text || "",
      title: plainTitleOf(task), showStatus: field !== "status", waiting: Boolean(ctx.waiting?.has(task.id)),
      priorityMark: fields.includes("priority") && field !== "priority" && priority !== "none" ? priority : "",
      due: fields.includes("due") && value.due ? [value.due, dueText(value.due, ctx.days), isOverdue(value)] : null,
      progress: subtaskProgress(task, ctx.snapshot.tasks, ctx.taskIndex),
      labels: fields.includes("labels") ? (value.labels || []).slice(0, 1).map(friendly) : [],
      project: fields.includes("project") && field !== "project" && value.project ? friendly(value.project) : "",
      people: fields.includes("assignees") ? assigneesOf(task).map(login => [login, this.memberLabel(login), ctx.members.has(login)]) : [],
      thread: this.threadState(task, `board:${item.groupKey}`, ctx),
      writable: Boolean(ctx.writable), language: ctx.language,
    };
  },

  makeCard(parent, item, ctx) {
    const task = item.record;
    const card = element(parent, "article", "orbit-board-card orbit-ui-card");
    card.dataset.taskId = task.id; card.dataset.focusKey = `${task.id}-card`; card.dataset.action = "open-task";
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
    this.fillCard(card, item, ctx);
    return card;
  },

  fillCard(card, item, ctx) {
    keepFocus(card, () => this.drawCard(card, item, ctx));
  },

  drawCard(card, item, ctx) {
    const task = item.record, model = item.model || this.cardModel(item, ctx);
    card.dataset.sig = item.sig || JSON.stringify(model);
    card.dataset.priority = model.priority; card.dataset.status = model.status;
    card.dataset.orbitTopicId = task.id; card.dataset.orbitTopicKind = "task";
    card.classList.toggle("is-closed", model.closed);
    card.style.setProperty("--orbit-board-depth", String(item.depth));
    card.draggable = model.draggable;
    card.orbitItem = item;
    card.head.replaceChildren();
    card.meta.replaceChildren();
    if (model.showStatus) kit.statusIcon(card.head, model.archived ? "archived" : model.status);
    if (model.waiting) {
      const mark = require("./rows").kindIcon(card.head, "inbox", t("Waiting for me"), "accent");
      mark.classList.add("orbit-board-card-waiting"); mark.title = t("Waiting for me");
    }
    kit.el(card.head, "span", "orbit-board-card-title", model.title).title = model.title;
    const more = kit.iconButton(card.head, { icon: "more-horizontal", label: t("More actions"), size: "small", onClick: event => {
      event.stopPropagation();
      const current = card.orbitItem?.record;
      if (current) openMenu(this.plugin, this.taskMenu(current, this.plugin.snapshot()), event, more, this);
    } });
    more.classList.add("orbit-board-card-more"); more.dataset.focusKey = `${task.id}-more`; more.dataset.action = "task-menu"; more.setAttribute("aria-haspopup", "menu");
    if (model.priorityMark) kit.priorityIcon(card.meta, model.priorityMark, { label: t("Priority: {priority}", { priority: t(titleCase(model.priorityMark)) }) });
    if (model.due) {
      const [date, text, late] = model.due;
      const due = kit.el(card.meta, "span", "orbit-board-card-due", text);
      due.classList.toggle("is-overdue", late); due.title = t("Due {date}", { date });
    }
    const progress = model.progress;
    if (progress.total) { const node = kit.el(card.meta, "span", "orbit-board-mark"); setIcon(kit.el(node, "span", "orbit-board-mark-icon"), "list-tree"); kit.el(node, "span", "", `${progress.done}/${progress.total}`); node.title = t("{done} of {total} subtasks done", progress); }
    for (const label of model.labels) kit.el(card.meta, "span", "orbit-ui-chip", label);
    if (model.project) kit.el(card.meta, "span", "orbit-board-card-project", model.project).title = model.project;
    const end = kit.el(card.meta, "span", "orbit-board-card-end");
    const comment = kit.el(end, "span", "orbit-board-marks");
    this.threadMark(card, () => card.orbitItem?.record || task, `board:${item.groupKey}`, comment, model.thread);
    if (model.people.length) this.renderPeople(end, model.people.map(([login]) => login), ctx.snapshot, { max: 3 });
    return card;
  },

  taskMenu(task, snapshot) {
    const value = task.values, lock = this.taskLock(task, snapshot), writable = !lock;
    const linked = linkedDecisions(snapshot, task);
    const decisions = linked.length === 1 ? [{ title: "View linked decision", icon: "vote", action: () => this.openLinkedDecision(linked[0].id) }]
      : linked.map(entry => ({ title: "View linked decision", label: t("Decision: {title}", { title: fieldValue("decisionId", entry.id, snapshot) }), icon: "vote", action: () => this.openLinkedDecision(entry.id) }));
    return [
      { title: "Open details", icon: "panel-right-open", action: () => this.plugin.openTask(task.id) },
      taskLocation(task) && { title: "Open source", icon: "file-text", action: () => openTaskLocation(this.plugin, task) },
      "separator",
      { title: "Edit task", icon: "pencil", disabled: !writable, action: () => this.openEditor(task) },
      { title: "Add subtask", icon: "list-plus", disabled: !snapshot.canWrite || !canEdit(task, snapshot.actor), action: () => this.openEditor(null, { parentId: task.id, assignee: assigneesOf(task)[0] || "", assignees: assigneesOf(task) }) },
      !MENTION_KINDS.includes(task.nativeKind) && { title: "Make subtask of…", icon: "list-tree", disabled: !writable || inlineTask(task), action: () => this.chooseParent(task) },
      value.parentId && { title: "Make top-level task", icon: "corner-left-up", disabled: !writable || inlineTask(task), action: () => this.unnestTask(task.id, task.heads) },
      ...decisions,
      !value.decisionId && { title: "Propose decision", icon: "vote", disabled: !writable, action: () => this.plugin.propose(task.id) },
      { title: "Copy link", icon: "link", action: () => this.copyTaskLink(task) },
      (!task.source || task.source.managed) && !task.lifecycle && "separator",
      (!task.source || task.source.managed) && !task.lifecycle && { title: value.archived ? "Unarchive" : "Archive", icon: value.archived ? "archive-restore" : "archive",
        disabled: !writable, action: () => this.archiveTask(task, !value.archived) },
    ].filter(Boolean);
  },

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
    const overlay = { values: { archived } };
    return this.optimisticEdit(task, overlay, guard => this.serializeEdit(async () => {
      const { api, current } = await this.editable(task.id);
      if (Boolean(current.values.archived) !== Boolean(task.values.archived)) throw new Error("The task changed since it was displayed. Review it and try again.");
      guard.before = current.heads;
      await api.mutate("task", current.id, { archived }, { expectedHeads: current.heads, onPending: record => { if (projectEdit(overlay, record)) this.plugin.notify?.(); } });
      return api.get("task", current.id) || null;
    })).then(() => undefined);
  },

  openCard(task) {
    return taskPlace(task) !== "details" ? openTaskLocation(this.plugin, task) : this.plugin.openTask(task.id);
  },

  useManualOrder(message, render = false) {
    this.setOpt("sort", "rank", "tasks");
    this.showStatus?.(t(message), "info");
    if (render) this.renderData();
  },

  dragSource(node, itemOf) {
    node.addEventListener("dragstart", event => {
      const item = itemOf(), task = item?.record;
      if (!task || !node.draggable || !event.dataTransfer || event.target !== node) { event.preventDefault(); return; }
      this.plugin.holdDrag(this, task.id, { heads: [...task.heads], lane: item.groupKey });
      event.dataTransfer.setData(DRAG_TYPE, task.id);
      event.dataTransfer.effectAllowed = "move";
      node.classList.add("is-dragging");
      this.watchDragEnd(node, task.id);
    });
    node.addEventListener("dragend", () => this.endDrag(node));
  },

  watchDragEnd(node, id) {
    const doc = node.ownerDocument;
    this.releaseDragWatch?.();
    const finish = () => { this.releaseDragWatch?.(); if (this.plugin.dragged === id) this.endDrag(node); };
    doc?.addEventListener?.("dragend", finish, true);
    doc?.addEventListener?.("pointerdown", finish, true);
    this.releaseDragWatch = () => {
      this.releaseDragWatch = null;
      doc?.removeEventListener?.("dragend", finish, true);
      doc?.removeEventListener?.("pointerdown", finish, true);
    };
  },

  endDrag(node) {
    this.releaseDragWatch?.();
    this.plugin.releaseDrag();
    node?.classList.remove("is-dragging");
    this.dropLine?.remove();
    this.clearDropInto();
    if (this.board) for (const target of this.board.querySelectorAll(".is-drop-target")) target.classList.remove("is-drop-target");
    this.plugin.notify();
  },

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
      const visible = Boolean(body?.offsetParent);
      const nodes = visible ? itemsOf() : [];
      const rects = nodes.map(node => {
        const box = node.getBoundingClientRect(), edge = box.height * (1 - INTO) / 2;
        return {
          node, left: box.left, right: box.right, top: box.top, bottom: box.bottom,
          mid: box.top + box.height / 2, edgeTop: box.top + edge, edgeBottom: box.bottom - edge,
          offsetTop: node.offsetTop || 0, offsetHeight: node.offsetHeight || 0,
        };
      });
      const gap = visible ? parseFloat(doc?.defaultView?.getComputedStyle?.(body).rowGap) || 0 : 0;
      const lastBottom = rects.at(-1)?.bottom;
      cache = { epoch: boardEpoch, dragId, bodyTop, boardTop, boardLeft, visible, nodes, rects, gap, lastBottom };
      return cache;
    };
    const slot = event => {
      const measured = measure(), { rects, nodes } = measured;
      const index = rects.findIndex(entry => event.clientY < entry.mid);
      const into = rects.find(entry =>
        event.clientX >= entry.left && event.clientX <= entry.right && event.clientY > entry.edgeTop && event.clientY < entry.edgeBottom)?.node || null;
      const free = !body || !nodes.length || (measured.lastBottom !== undefined && event.clientY > measured.lastBottom);
      return { items: nodes, rects, gap: measured.gap, index: index < 0 ? nodes.length : index, into, free, visible: measured.visible };
    };
    container.addEventListener("dragover", event => {
      if (!this.plugin.dragged || !this.plugin.snapshot().canWrite) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      container.classList.add("is-drop-target");
      if (!body) return;
      const { rects, gap, index, into, visible } = slot(event), doc = body.ownerDocument;
      if (!visible) return;
      this.markDropInto(into);
      if (into) { this.dropLine?.remove(); return; }
      const line = this.dropLine ||= Object.assign(doc.createElement("div"), { className: "orbit-board-drop-line" });
      if (line.parentNode !== body) body.appendChild(line);
      const below = rects[index], above = rects[index - 1];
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
      this.plugin.releaseDrag();
      if (!matchesDrag || !result) return;
      const { items, index, into, free } = result;
      if (into) { void this.runTask("Make subtask", () => this.nestTask(id, into.dataset.taskId, expectedHeads, key, from)); return; }
      void this.runTask("Move task", () => this.dropTask(id, key, items[index]?.dataset.taskId || body?.nextHidden?.() || null, expectedHeads, free, from));
    });
  },

  dropField() {
    return this.layout === "table" ? "none" : this.state.groupBy;
  },

  shownTask(id) {
    return this.plugin.snapshot?.()?.tasks?.find(record => record.id === id) || null;
  },

  dropTask(id, groupKey, beforeId, expectedHeads, free = false, from = null, field = this.dropField()) {
    const task = this.shownTask(id);
    const unparent = free && Boolean(task?.values.parentId) && !inlineTask(task);
    if (task && inGroup(task, field, groupKey)) {
      if (unparent) return this.move(id, groupKey, null, expectedHeads, true, { parentId: "" }, null, field);
      if (task.source && !task.source.managed) throw new Error("Inline tasks follow their source order.");
      if (this.sortFor("tasks") !== "rank") this.useManualOrder("Switched to Manual order so cards can be dragged into place.");
      return this.move(id, groupKey, beforeId, expectedHeads, true, {}, null, field);
    }
    return this.move(id, groupKey, beforeId, expectedHeads, false, unparent ? { parentId: "" } : {}, from, field);
  },

  nestTask(id, parentId, expectedHeads, laneKey = null, from = null, field = this.dropField()) {
    const write = guard => this.serializeEdit(async () => {
      const api = await this.plugin.readyProvider(true), snapshot = this.plugin.snapshot();
      if (!snapshot.canWrite) throw new Error(snapshot.reason);
      const task = api.get("task", id), parent = api.get("task", parentId);
      if (!task || conflicted(task)) throw new Error("The task is missing or has unresolved conflicts. Refresh and resolve it before moving.");
      if (!canEdit(task, api.getActor())) throw new Error("You do not have permission to edit this item.");
      if (task.source?.path) await assertNoteAccess(this.plugin.app, api, task.source.path, { action: "edit", doc: docPolicyOf(task) });
      if (!expectedHeads || !same(expectedHeads, task.heads)) throw new Error("The task changed since it was displayed. Review its current column and retry the move.");
      if (inlineTask(task)) throw new Error(INLINE_PARENT);
      if (!parent || conflicted(parent) || MENTION_KINDS.includes(parent.nativeKind)) throw new Error("Only a formal task can hold subtasks.");
      if (parentId === id || descendantsOf(id, snapshot.tasks).has(parentId)) throw new Error("A task cannot become a subtask of itself or of one of its own subtasks.");
      if (guard) guard.before = task.heads;
      const patch = this.nestPatch(task, parent, snapshot, { laneKey, from, field });
      if (!patch) { if (guard) guard.noop = true; return api.get("task", id) || null; }
      await api.mutate("task", id, patch, { expectedHeads });
      this.plugin.notify();
      return api.get("task", id) || null;
    });
    const snapshot = this.plugin.snapshot?.(), shown = this.shownTask(id), parent = this.shownTask(parentId);
    const nestable = shown && parent && !inlineTask(shown) && !conflicted(shown) && !conflicted(parent) && !MENTION_KINDS.includes(parent.nativeKind)
      && parentId !== id && same(expectedHeads, shown.heads) && !descendantsOf(id, snapshot.tasks).has(parentId);
    let values = null;
    try { values = nestable ? this.nestPatch(shown, parent, snapshot, { laneKey, from, field }) : null; } catch { values = null; }
    if (!values) return write(null);
    return this.optimisticEdit(shown, { values, ...(values.assignees ? { assignees: values.assignees } : {}) }, guard => write(guard));
  },

  nestPatch(task, parent, snapshot, { laneKey = null, from = null, field = this.dropField() } = {}) {
    const lane = laneKey ?? (field === "assignee" ? assigneesOf(parent)[0] || "" : field === "status" ? parent.values.status : parent.values[field] || "");
    const follow = !["none"].includes(field) && !inGroup(task, field, lane) && (field === "status" ? STATUSES.includes(lane) : field !== "assignee" || (Boolean(lane) && lane !== OTHER_ASSIGNEES));
    if (task.values.parentId === parent.id && !follow) return null;
    const patch = { parentId: parent.id, ...(follow ? groupPatch(task, field, from, lane) : {}) };
    if (!task.source || task.source.managed) {
      const siblings = snapshot.tasks.filter(record => record.id !== task.id && record.values.parentId === parent.id && !conflicted(record));
      if (siblings.length && Math.max(...siblings.map(rank)) >= rank(task)) patch.rank = nextRank(siblings);
    }
    return patch;
  },

  runTask(label, action, control) {
    return this.plugin.run(label, action, control, this);
  },

  openEditor(record, defaults = {}) {
    const { TaskEditorModal } = require("./task-modals");
    new TaskEditorModal(this.plugin, record, defaults, { manualRank: this.state.sortBy === "rank" }).open();
  },

  chooseParent(task) {
    const { pickTasks, taskItem } = require("../../orbit-collab-core/pickers");
    const snapshot = this.plugin.snapshot(), refusal = relationRefuser(snapshot);
    const tasks = snapshot.tasks.filter(record => !MENTION_KINDS.includes(record.nativeKind) && !conflicted(record));
    pickTasks(this.app, { tasks, exclude: [task.id], selected: task.values.parentId ? [task.values.parentId] : [], title: t("Make subtask of…"),
      describe: record => { const reason = refusal("parent", record.id, task.id); return reason ? { ...taskItem(record), disabled: true, hint: reason } : taskItem(record); },
      onApply: id => { if (id) void this.runTask("Make subtask", () => this.nestTask(task.id, id, task.heads)); } });
  },

  unnestTask(id, expectedHeads) {
    const write = guard => this.serializeEdit(async () => {
      const api = await this.plugin.readyProvider(true), task = api.get("task", id);
      if (!task || conflicted(task)) throw new Error("The task is missing or has unresolved conflicts. Refresh and resolve it before moving.");
      if (!canEdit(task, api.getActor())) throw new Error("You do not have permission to edit this item.");
      if (task.source?.path) await assertNoteAccess(this.plugin.app, api, task.source.path, { action: "edit", doc: docPolicyOf(task) });
      if (!same(expectedHeads, task.heads)) throw new Error("The task changed since it was displayed. Review its current column and retry the move.");
      if (inlineTask(task)) throw new Error(INLINE_PARENT);
      if (guard) guard.before = task.heads;
      if (task.values.parentId) await api.mutate("task", id, { parentId: "" }, { expectedHeads });
      else if (guard) guard.noop = true;
      this.plugin.notify();
      return api.get("task", id) || null;
    });
    const shown = this.shownTask(id);
    if (!shown?.values.parentId || inlineTask(shown) || !same(expectedHeads, shown.heads)) return write(null);
    return this.optimisticEdit(shown, { values: { parentId: "" } }, guard => write(guard));
  },

  move(id, groupKey, beforeId, expectedHeads, rankOnly = false, extra = {}, from = null, field = this.dropField()) {
    if (groupKey === OTHER_ASSIGNEES) return Promise.reject(new Error("Other assignments is a display group, not a member. Choose a member or Unassigned."));
    const state = copy(this.state), options = { groupKey, beforeId, rankOnly, extra, from, field };
    const write = guard => this.serializeEdit(async () => {
      const api = await this.plugin.readyProvider(true);
      if (!same(state, copy(this.state))) throw new Error("The board filters, grouping or sort changed during the move. Retry in the current view.");
      const task = api.get("task", id);
      if (!task || conflicted(task)) throw new Error("The task is missing or has unresolved conflicts. Refresh and resolve it before moving.");
      if (!canEdit(task, api.getActor())) throw new Error("You do not have permission to edit this item.");
      if (task.source?.path) await assertNoteAccess(this.plugin.app, api, task.source.path, { action: "edit", doc: docPolicyOf(task) });
      if (!expectedHeads || !same(expectedHeads, task.heads)) throw new Error("The task changed since it was displayed. Review its current column and retry the move.");
      const snapshot = this.plugin.snapshot();
      if (!snapshot.canWrite) throw new Error(snapshot.reason);
      if (guard) guard.before = task.heads;
      const patch = this.movePatch(task, snapshot, options);
      if (Object.keys(patch).length) await api.mutate("task", id, patch, { expectedHeads });
      else if (guard) guard.noop = true;
      this.plugin.notify();
      return api.get("task", id) || null;
    });
    const shown = this.shownTask(id);
    let values = null;
    try { values = shown && same(expectedHeads, shown.heads) ? this.movePatch(shown, this.plugin.snapshot(), options) : null; } catch { values = null; }
    if (!values || !Object.keys(values).length) return write(null);
    return this.optimisticEdit(shown, { values, ...(values.assignees ? { assignees: values.assignees } : {}) }, guard => write(guard));
  },

  movePatch(task, snapshot, { groupKey, beforeId, rankOnly = false, extra = {}, from = null, field = this.dropField() }) {
    if (field === "status" && !STATUSES.includes(groupKey) && groupKey !== "archived") throw new Error("Unknown status column.");
    if (rankOnly && !inGroup(task, field, groupKey)) throw new Error("The task changed columns. Reordering will not change its status or assignee.");
    const patch = { ...(rankOnly || inGroup(task, field, groupKey) ? {} : groupPatch(task, field, from, groupKey)), ...(task.values.parentId ? extra : {}) };
    if (this.state.sortBy === "rank" && (!task.source || task.source.managed)) {
      const group = this.visibleTasks(snapshot).filter(record => inGroup(record, field, groupKey));
      const ids = new Set(group.map(record => record.id));
      const order = hierarchy(group).map(item => item.record).filter(record => record.id !== task.id);
      const index = beforeId ? order.findIndex(record => record.id === beforeId) : order.length;
      if (index < 0) throw new Error("The target position changed or is filtered out. Retry the move.");
      const level = patch.parentId === "" ? "" : drawnParent(task, ids);
      const before = order.slice(0, index).filter(record => drawnParent(record, ids) === level).at(-1);
      const after = order.slice(index).find(record => drawnParent(record, ids) === level);
      const value = between(before, after);
      if (value !== task.values.rank) patch.rank = value;
    }
    return patch;
  },
};

module.exports = { tasksPanel, TASK_VIEW_FIRST_PAINT_ROWS, TASK_LIST_CACHE_LIMIT, TASK_EDIT_TIMEOUT_MS, TASK_DETACHED_ROWS_PER_GROUP };
