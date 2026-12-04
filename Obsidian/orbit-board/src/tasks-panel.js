"use strict";

const { setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { canEdit } = require("../../orbit-collab-core/permissions");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { PAGE, nextCount, sentinel } = require("../../orbit-collab-core/windowed-list");
const { STATUSES } = require("../../orbit-core/collab/core-constants");
const {
  DRAG_TYPE, OTHER_ASSIGNEES, element, titleCase, conflicted, same, copy, plainTitleOf, memberEntries, assigneesOf, hasOnlyUnregisteredAssignees,
  between, isOverdue, dueLabel, hierarchy, subtaskProgress, taskLocation, openTaskLocation, openMenu, selectionWithin, fieldValue, rank, nextRank,
  MENTION_KINDS, descendantsOf, documentLinks, noteName, relationRefuser, relatedTasks, friendly, taskIndexOf, localDay, memberIndex, commentsApi,
  docPolicyOf, noteAccessRefusal, assertNoteAccess, isQuarantinedTask,
} = require("./ui");
const { warmRecord, linkedDecisions } = require("./decisions-panel");
const { deletedDocument } = require("../../orbit-core/collab/notification-links");
const documentState = () => require("../../orbit-core/collab/document-state");
const { NATURAL } = require("./view-options");

const sectionInfo = () => require("../../orbit-collab-core/notify-sections").SECTION_INFO;
const waitingModule = () => require("./waiting");
const WAITING_GROUPS = Object.freeze([
  ["@waiting", "Waiting for me", "inbox"],
  ["@others", "In progress or waiting for others", "loader"],
  ["@done", "Done", "circle-check"],
  ["@archived", "Archived", "archive"],
]);
const INTERACTIVE = "a, button, input, select, textarea, label, summary, .orbit-board-discussion-slot, .internal-link, .external-link, .tag, .orbit-person";
const INLINE_PARENT = "This todo line takes its parent from its list indentation in the note. Indent it there, or convert it to a task first.";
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
  return { assignees: [...new Set([...assigneesOf(task).filter(l => from === null || l !== from), ...(to ? [to] : [])])] };
}

const drawnParent = (rec, ids) => rec.values.parentId && rec.values.parentId !== rec.id && ids.has(rec.values.parentId) ? rec.values.parentId : "";
const dueDays = (now = new Date()) => {
  const day = off => localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + off));
  return { today: day(0), tomorrow: day(1), yesterday: day(-1) };
};
const dueText = (v, days = dueDays()) => v === days.today ? t("Today") : v === days.tomorrow ? t("Tomorrow") : v === days.yesterday ? t("Yesterday") : dueLabel(v);
const groupIcon = (spec, doc) => !spec || typeof spec === "string" || spec.nodeType === 1
  ? (spec || null)
  : spec.status ? kit.statusIcon(holder(doc), spec.status) : spec.priority ? kit.priorityIcon(holder(doc), spec.priority) : null;
const iconKey = spec => !spec ? "" : typeof spec === "string" ? spec : spec.nodeType === 1 ? "el" : JSON.stringify(spec);
const shownValue = (rec, field) => field === "archived" ? Boolean(rec?.values?.archived) : rec?.values?.[field] ?? "";

function commentCounts(snapshot) {
  const known = commentCountsBySnapshot.get(snapshot);
  if (known) return known;
  const counts = new Map();
  for (const r of Array.isArray(snapshot?.comments) ? snapshot.comments : []) {
    const v = r?.values;
    if (v?.taskId && !v.documentId && !v.decisionId && !v.deleted) counts.set(v.taskId, (counts.get(v.taskId) || 0) + 1);
  }
  if (snapshot && typeof snapshot === "object") commentCountsBySnapshot.set(snapshot, counts);
  return counts;
}

function showsEdit(rec, { values = {}, assignees = null } = {}) {
  if (!rec?.values) return false;
  for (const [f, v] of Object.entries(values)) {
    const now = shownValue(rec, f);
    if (!same(now, v) && !(f === "priority" && (now || "none") === (v || "none"))) return false;
  }
  return !assignees || same(assigneesOf(rec), assignees);
}

const overlaid = (rec, { values = {}, assignees = null } = {}) => rec?.values
  ? { ...rec, values: { ...rec.values, ...values }, ...(assignees ? { assignees: [...assignees] } : {}) }
  : rec;

function projectEdit(overlay, rec) {
  if (!rec?.values) return false;
  overlay.values = Object.fromEntries(Object.keys(overlay.values || {}).map(f => [f, shownValue(rec, f)]));
  if (overlay.assignees) overlay.assignees = assigneesOf(rec);
  return true;
}

function editLayerOf(view) {
  if (view.editLayer) return view.editLayer;
  const { optimisticLayer } = require("../../orbit-core/ui/optimistic");
  const layer = view.editLayer = optimisticLayer({ app: view.app || view.plugin?.app || null });
  layer.onChange(({ key }) => {
    if (view.optimistic instanceof Map) {
      const ids = layer.patches().filter(e => e.key === key).map(e => e.id);
      if (ids.length) view.optimistic.set(key, ids.join(","));
      else view.optimistic.delete(key);
    }
    view.plugin?.notify?.();
  });
  view.register?.(() => layer.dispose());
  return layer;
}

function pruneEditMirror(view) {
  if (!(view.optimistic instanceof Map) || !view.optimistic.size) return;
  if (!view.editLayer) {
    view.optimistic.clear();
    return;
  }
  const live = new Set(view.editLayer.patches().map(e => e.key));
  for (const key of [...view.optimistic.keys()]) if (!live.has(key)) view.optimistic.delete(key);
}

function keepFocus(row, fill) {
  const active = row.ownerDocument?.activeElement;
  const focusKey = active && active !== row && row.contains(active) ? active.dataset?.focusKey || "" : "";
  fill();
  if (focusKey && (active.isConnected === false || !row.contains(active))) {
    [...row.querySelectorAll("[data-focus-key]")].find(n => n.dataset.focusKey === focusKey)?.focus?.({ preventScroll: true });
  }
}

const tasksPanel = {
  groupEntries(snapshot, includeOther = false, tasks = null) {
    const field = this.state.groupBy;
    const statuses = this.filtersOf("tasks").status || [];
    if (field === "status") {
      const shown = id => (id !== "done" && id !== "canceled") || statuses.includes(id) || this.opt(id === "done" ? "showDone" : "showCanceled", "tasks");
      return [...STATUSES.filter(shown).map(id => [id, titleCase(id), { status: id }]), ...(statuses.includes("archived") ? [["archived", "Archived", { status: "archived" }]] : [])];
    }
    if (field === "priority") return PRIORITY_ORDER.map(id => [id, titleCase(id), { priority: id }]);
    if (field === "project") {
      const projects = [...new Set((tasks || []).map(task => task.values.project || "").filter(Boolean))].sort((a, b) => a.localeCompare(b, language() === "en" ? "en" : "zh-CN"));
      return [...projects.map(id => [id, id, "folder"]), ["", "No project", "folder-x"]];
    }
    if (field === "none") return [["", "", null]];
    const members = memberEntries(snapshot);
    const known = new Set(members.map(([id]) => id));
    const entries = [["", "Unassigned", "user-x"], ...members.map(([id, label]) => [id, label, null])];
    if (includeOther && snapshot.tasks.some(task => hasOnlyUnregisteredAssignees(task, known))) entries.push([OTHER_ASSIGNEES, "Other assignments", "users"]);
    return entries;
  },

  groupName(key, label) {
    const field = this.state.groupBy;
    return (field === "assignee" && key && key !== OTHER_ASSIGNEES) || (field === "project" && key) ? friendly(label) : t(label);
  },

  renderTasks(tasks, snapshot) {
    const layout = this.layout;
    if (layout === "whiteboard") {
      this.renderWhiteboard(tasks, snapshot);
      return;
    }
    const groups = this.taskGroups(tasks, snapshot, layout === "table", layout === "list");
    if (layout === "board") this.renderLanes(groups, snapshot, this.state.filters.assignee === "@me" ? this.notifyKeys?.("tasks", snapshot) || null : null);
    else this.renderTaskRows(groups, snapshot, layout);
  },

  taskGroups(tasks, snapshot, flat = false, related = true) {
    const field = flat ? "none" : this.state.groupBy;
    const members = new Set(memberEntries(snapshot).map(([id]) => id));
    const all = taskIndexOf(snapshot.tasks)?.byId || new Map(snapshot.tasks.map(r => [r.id, r]));
    const shown = this.editLayer ? tasks.map(r => this.editLayer.apply(r.id, r)) : tasks;
    pruneEditMirror(this);
    const waiting = related && !flat && this.state.filters.assignee === "@me" ? this.notifyKeys?.("tasks", snapshot) || null : null;
    const entries = waiting ? waitingModule().notifyEntries(this, "tasks", snapshot) : null;
    const groupEntries = waiting ? WAITING_GROUPS : flat ? [["", "", null]] : this.groupEntries(snapshot, true, shown);
    const buckets = new Map(groupEntries.map(([k]) => [k, []]));
    for (const task of shown) {
      if (waiting) {
        const bucket = waiting.has(`task:${task.id}`) ? "@waiting" : task.values.archived ? "@archived" : (task.values.status === "done" || task.values.status === "canceled") ? "@done" : "@others";
        buckets.get(bucket).push(task);
      } else if (flat || field === "none") buckets.get("")?.push(task);
      else if (field === "status") buckets.get(task.values.archived ? "archived" : (task.values.status || ""))?.push(task);
      else if (field === "priority") buckets.get(task.values.priority || "none")?.push(task);
      else if (field === "assignee") {
        const assigned = assigneesOf(task);
        if (!assigned.length) buckets.get("")?.push(task);
        else {
          let anyKnown = false;
          for (const login of assigned) {
            if (members.has(login)) anyKnown = true;
            buckets.get(login)?.push(task);
          }
          if (!anyKnown) buckets.get(OTHER_ASSIGNEES)?.push(task);
        }
      } else buckets.get(task.values[field] || "")?.push(task);
    }
    let extra = [];
    if (entries) {
      const joined = waitingModule().joinWaiting(entries, buckets.get("@waiting"), task => [`task:${task.id}`]);
      buckets.get("@others").push(...buckets.get("@waiting").filter(task => !joined.items.includes(task)));
      buckets.set("@waiting", joined.items);
      extra = joined.entries;
    }
    return groupEntries.map(([key, label, icon]) => {
      const records = buckets.get(key) || [];
      const ids = new Set(records.map(r => r.id));
      const childCount = new Map();
      const siblings = new Map();
      for (const r of records) {
        const p = drawnParent(r, ids);
        if (p) childCount.set(p, (childCount.get(p) || 0) + 1);
        (siblings.get(p) || siblings.set(p, []).get(p)).push(r);
      }
      const items = [];
      let hiddenBelow = Infinity;
      for (const { record, depth } of hierarchy(records)) {
        if (depth > hiddenBelow) continue;
        hiddenBelow = Infinity;
        const children = childCount.get(record.id) || 0;
        const folded = Boolean(children && this.folded.get(`children:${record.id}`));
        items.push({
          record, depth: Math.min(depth, 3), children, folded, groupKey: key,
          siblings: siblings.get(drawnParent(record, ids)) || [],
          parent: !depth && record.values.parentId && record.values.parentId !== record.id ? all.get(record.values.parentId) || null : null,
        });
        if (folded) hiddenBelow = depth;
      }
      if (waiting) {
        const notes = key === "@waiting"
          ? extra.map(entry => ({ record: { id: waitingModule().entryKey(entry), values: {}, heads: [] }, entry, depth: 0, children: 0, folded: false, groupKey: key, siblings: [], parent: null }))
          : [];
        return {
          key, name: t(label), icon, other: true, fixed: true, history: key === "@done" || key === "@archived",
          items: [...items, ...notes], count: records.length + notes.length,
          note: key === "@waiting" && !records.length && !notes.length ? t("Nothing waits for you here.") : "",
          tip: key === "@waiting" ? t(sectionInfo().tasks.describe) : "",
        };
      }
      return { key, name: flat ? "" : this.groupName(key, label), icon, other: !flat && field === "assignee" && key === OTHER_ASSIGNEES, items, count: records.length };
    });
  },

  columns(layout) {
    const fields = this.opt("fields", "tasks");
    return layout === "table"
      ? ["status", "title", ...fields, "actions"]
      : ["status", ...(fields.includes("priority") ? ["priority"] : []), "title", ...LIST_ORDER.filter(id => fields.includes(id)), "actions"];
  },

  renderContext(snapshot, extra) {
    return {
      snapshot, writable: snapshot.canWrite, taskIndex: taskIndexOf(snapshot.tasks), days: dueDays(), language: language(),
      counts: commentsApi(this.app || this.plugin.app) ? commentCounts(snapshot) : null, members: memberIndex(snapshot), locks: new Map(), ...extra,
    };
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
    const table = layout === "table";
    const widths = table ? TABLE_WIDTHS : WIDTHS;
    const root = kit.rows(this.board, { cols: columns.map(id => `var(--orbit-board-w-${id}, ${widths[id]})`).join(" ") });
    root.classList.add("orbit-board-rows", `is-${layout}`, ...(table ? ["orbit-ui-table"] : []));
    root.classList.toggle("mod-compact", this.opt("density", "tasks") === "compact");
    list = {
      key: listKey, root, head: null, groups: new Map(), columns, layout, empty: null, emptyLine: null, disposed: false,
      dispose() {
        if (this.disposed) return;
        this.disposed = true;
        for (const e of this.groups.values()) {
          e.end.disconnect();
          e.list.dispose();
        }
        this.groups.clear();
        this.emptyLine?.remove();
        this.empty?.remove();
        this.root?.remove();
      },
    };
    if (lists) {
      lists.set(listKey, list);
      for (const [k, old] of lists) {
        if (lists.size <= TASK_LIST_CACHE_LIMIT) break;
        if (old !== list && old !== this.taskList) {
          lists.delete(k);
          old.dispose();
        }
      }
    }
    return list;
  },

  renderTaskRows(groups, snapshot, layout) {
    const columns = this.columns(layout);
    const list = this.taskList = this.taskListOf(`${layout}:${this.state.groupBy}:${columns.join(",")}:${Boolean(snapshot.canWrite)}:${language()}`, columns, layout);
    if (layout === "table") this.tableHead(list, columns);
    const ctx = this.renderContext(snapshot, { list, columns, layout });
    const shown = groups.filter(g => g.items.length || g.note);
    const wanted = new Set(shown.map(g => g.key));
    for (const [k, e] of list.groups) {
      if (!wanted.has(k)) {
        e.end.disconnect();
        e.list.dispose();
        e.el.remove();
        list.groups.delete(k);
      }
    }
    let anchor = list.head ? list.head.nextSibling : list.root.firstChild;
    let budget = TASK_VIEW_FIRST_PAINT_ROWS;
    for (const group of shown) {
      const entry = list.groups.get(group.key) || this.taskGroup(list, group, ctx);
      entry.group = group;
      entry.ctx = ctx;
      if (entry.header) {
        const folded = this.isFolded(`${this.state.groupBy}:${group.key}`, "tasks", Boolean(group.history));
        if (entry.folded !== folded) {
          entry.folded = folded;
          entry.handle.setOpen(!folded);
        }
        entry.handle.setCount(group.count);
        const title = entry.header.querySelector(".orbit-ui-group-title");
        if (title && title.textContent !== group.name) title.textContent = group.name;
        if (group.tip) entry.header.title = group.tip;
        else entry.header.removeAttribute("title");
      }
      if (entry.el !== anchor) list.root.insertBefore(entry.el, anchor || null);
      anchor = entry.el.nextSibling;
      if (!entry.folded) budget -= this.fillCollection(entry, ctx, item => this.rowSignature(item, ctx), Math.max(0, budget));
      if (group.note || entry.note) {
        entry.note ||= kit.el(entry.body, "p", "orbit-board-group-note");
        entry.note.textContent = group.note || "";
        entry.note.hidden = !group.note;
      }
    }
    this.emptyGroups(list, groups, ctx);
    if (!shown.length && !list.empty) list.empty = kit.empty(list.root, { icon: "list-checks", text: t("No tasks match these filters. Clear the search or choose All.") });
    else if (shown.length && list.empty) {
      list.empty.remove();
      list.empty = null;
    }
  },

  tableHead(list, columns) {
    let head = list.head;
    if (!head) {
      head = list.head = kit.el(list.root, "div", "orbit-ui-thead");
      list.root.prepend(head);
      head.setAttribute("role", "row");
    }
    const sort = this.state.sortBy;
    const dir = this.direction();
    const key = JSON.stringify([columns, sort, dir, language()]);
    if (head.dataset.key === key) return;
    head.dataset.key = key;
    head.replaceChildren();
    for (const id of columns) {
      const label = id === "actions" ? "" : t(COLUMN_LABELS[id]);
      const sortable = SORT_OF[id];
      const cls = `orbit-ui-th is-${id}${["due", "created", "updated"].includes(id) ? " mod-num" : ""}`;
      const th = sortable ? kit.el(head, "button", cls, label) : kit.el(head, "span", cls, label);
      th.setAttribute("role", "columnheader");
      if (!sortable) continue;
      th.type = "button";
      th.dataset.focusKey = `th-${id}`;
      th.dataset.action = `sort-${id}`;
      if (sort === sortable) th.setAttribute("aria-sort", dir === "asc" ? "ascending" : "descending");
      th.addEventListener("click", () => {
        if (this.state.sortBy === sortable) this.setOpt("dir", this.direction() === "asc" ? "desc" : "asc", "tasks");
        else {
          this.setOpt("sort", sortable, "tasks");
          this.setOpt("dir", NATURAL[sortable], "tasks");
        }
        this.renderData();
      });
    }
  },

  taskGroup(list, group, ctx) {
    const doc = this.contentEl.ownerDocument;
    const field = this.state.groupBy;
    const plainGroup = ctx.layout === "table" || (field === "none" && !group.fixed);
    const foldKey = `${field}:${group.key}`;
    const entry = { key: group.key, drawn: Math.max(PAGE, this.pages.get(`tasks:${foldKey}`) || 0), folded: false, ctx, pageKey: `tasks:${foldKey}` };
    if (plainGroup) {
      entry.el = entry.body = kit.el(list.root, "div", "orbit-board-group-rows");
      entry.body.setAttribute("role", "rowgroup");
    } else {
      let icon = groupIcon(group.icon, doc);
      if (!icon && field === "assignee" && group.key) icon = this.plugin.provider()?.renderPerson?.(holder(doc), group.key) || "user";
      entry.folded = this.isFolded(foldKey, "tasks", Boolean(group.history));
      entry.handle = kit.group(list.root, {
        key: group.key, title: group.name, icon, count: group.count, open: !entry.folded,
        actions: group.other || group.key === "archived" || !ctx.writable ? [] : [{ icon: "plus", label: t("Add task to {label}", { label: group.name }), onClick: () => this.openEditor(null, this.groupDefaults(group.key)) }],
        onToggle: open => {
          entry.folded = !open;
          this.setFolded(foldKey, !open, "tasks");
          if (open) this.fillCollection(entry, entry.ctx, item => this.rowSignature(item, entry.ctx));
        },
      });
      entry.el = entry.handle.el;
      entry.header = entry.handle.header;
      entry.body = entry.handle.body;
      entry.el.dataset.group = group.key;
      const toggle = entry.header.querySelector(".orbit-ui-group-toggle");
      toggle.dataset.focusKey = `group:${foldKey}`;
      toggle.dataset.action = "fold-group";
      entry.body.setAttribute("role", "list");
    }
    entry.end = sentinel(entry.body, {
      root: this.board,
      more: () => {
        entry.drawn = nextCount(entry.drawn, entry.group.items.length);
        this.fillCollection(entry, entry.ctx, item => this.rowSignature(item, entry.ctx));
      },
      label: left => t("Show {count} more", { count: left }),
    });
    const { keyedList } = require("../../orbit-core/ui/keyed-list");
    entry.list = keyedList(entry.body, {
      key: item => item.record.id, sig: item => item.sig, anchor: entry.end.el, keep: TASK_DETACHED_ROWS_PER_GROUP,
      create: (item, { context }) => this.makeTaskRow(entry.body, item, context),
      update: (node, item, { context }) => { this.fillTaskRow(node, item, context); },
    });
    this.acceptDrops(entry.el, entry.body, group.key, group.other);
    list.groups.set(group.key, entry);
    return entry;
  },

  fillCollection(entry, ctx, sigOf, firstPaint = TASK_VIEW_FIRST_PAINT_ROWS) {
    const items = entry.group.items;
    const targets = this.focusTargets || [];
    const wanted = targets.length ? items.findIndex(item => targets.some(tgt => tgt.includes(item.record.id))) : -1;
    const count = Math.min(items.length, Math.max(PAGE, entry.drawn, wanted + 1));
    entry.drawn = count;
    if (count > PAGE) this.pages.set(entry.pageKey, count);
    else this.pages.delete(entry.pageKey);
    if (entry.emptyEl) {
      entry.emptyEl.hidden = items.length > 0;
      if (entry.emptyEl.parentNode !== entry.body) entry.body.appendChild(entry.emptyEl);
      if (entry.end.el.parentNode !== entry.body || entry.body.lastChild !== entry.end.el) entry.body.appendChild(entry.end.el);
      if (entry.emptyEl.nextSibling !== entry.end.el) entry.body.insertBefore(entry.emptyEl, entry.end.el);
    }
    const shown = items.slice(0, count);
    const share = this.paintShare(entry, shown, sigOf, Math.max(firstPaint, wanted + 1));
    const drawing = entry.list.set(shown, { context: ctx, firstPaint: share });
    for (const item of shown) {
      const node = entry.list.nodeOf(item.record.id);
      if (node) node.orbitItem = item;
    }
    entry.end.update(items.length - count, { after: drawing });
    return shown.length;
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
    if (item.entry) {
      item.model = null;
      return waitingModule().entrySig(item.entry);
    }
    item.model = this.rowModel(item, ctx);
    return JSON.stringify(item.model);
  },

  rowModel(item, ctx) {
    const rec = item.record;
    const v = rec.values;
    const cols = ctx.columns;
    const show = id => cols.includes(id);
    const lock = this.lockFor(rec, ctx);
    const inline = inlineTask(rec);
    const time = at => Number.isFinite(at) && at > 0 ? [kit.relativeTime(at), new Date(at).toLocaleString()] : ["", ""];
    return {
      id: rec.id, status: v.archived ? "archived" : v.status || "todo", priority: v.priority || "none",
      closed: v.status === "done" || v.status === "canceled" || Boolean(v.archived), depth: item.depth, children: item.children, folded: item.folded,
      draggable: Boolean(ctx.writable && !lock && !inline), lock: lock?.text || "", inline, title: plainTitleOf(rec),
      progress: subtaskProgress(rec, ctx.snapshot.tasks, ctx.taskIndex),
      parent: item.parent ? [item.parent.id, plainTitleOf(item.parent)] : null,
      blockers: this.blockers(rec, ctx.snapshot, ctx.taskIndex).map(plainTitleOf),
      related: relatedTasks(ctx.snapshot, rec, ctx.taskIndex).length,
      documents: documentLinks(rec).map(noteName),
      thread: this.threadState(rec, `${ctx.layout}:${item.groupKey}`, ctx),
      labels: show("labels") ? (v.labels || []).map(friendly) : [],
      project: show("project") ? friendly(v.project || "") : "",
      created: show("created") ? time(Date.parse(v.createdAt || "")) : null,
      updated: show("updated") ? time(this.updatedAt(rec)) : null,
      due: show("due") ? [v.due || "", v.due ? dueText(v.due, ctx.days) : "", isOverdue(v)] : null,
      people: show("assignees") ? assigneesOf(rec).map(l => [l, this.memberLabel(l), ctx.members.has(l)]) : [],
      columns: cols, layout: ctx.layout, writable: Boolean(ctx.writable), language: ctx.language,
    };
  },

  blockers(record, snapshot, idx) {
    const ids = record.values.blockedBy;
    if (!Array.isArray(ids) || !ids.length) return [];
    const byId = (idx !== undefined ? idx : taskIndexOf(snapshot.tasks))?.byId;
    const out = [];
    for (const id of ids) {
      const task = byId ? byId.get(id) : snapshot.tasks.find(item => item.id === id);
      if (task && task.values.status !== "done" && task.values.status !== "canceled") out.push(task);
    }
    return out;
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
    return (draft?.open || String(draft?.text || "").trim()) ? "open" : (ctx.counts.get(record.id) || 0);
  },

  wireTaskItem(node) {
    node.tabIndex = 0;
    node.dataset.action = "open-task";
    node.addEventListener("click", e => {
      const task = node.orbitItem?.record;
      if (task && !e.target.closest?.(INTERACTIVE) && !selectionWithin(node)) void this.runTask("Open details", () => this.openCard(task));
    });
    node.addEventListener("keydown", e => this.rowKey(e, node));
    node.addEventListener("contextmenu", e => {
      const task = node.orbitItem?.record;
      if (task && !e.target.closest?.("input, textarea")) {
        e.preventDefault();
        openMenu(this.plugin, this.taskMenu(task, this.plugin.snapshot()), e, node, this);
      }
    });
    this.dragSource(node, () => node.orbitItem);
  },

  makeTaskRow(body, item, ctx) {
    if (item.entry) {
      const node = waitingModule().renderEntryRow(this, body, item.entry);
      node.orbitItem = item;
      return node;
    }
    const row = kit.el(body, "div", "orbit-ui-row is-action orbit-board-row orbit-board-task-row");
    row.setAttribute("role", ctx.layout === "table" ? "row" : "listitem");
    row.cells = new Map();
    for (const id of ctx.columns) {
      const cell = kit.cell(row, `${CELL_CLASSES[id]} orbit-board-cell is-${id}`);
      cell.dataset.field = id;
      if (ctx.layout === "table" && (id === "status" || id === "priority")) cell.classList.replace("mod-icon", "mod-meta");
      if (ctx.writable && EDIT_ACTIONS[id]) {
        const ctrl = kit.el(cell, "button", `orbit-ui-btn mod-quiet mod-small orbit-board-cell-edit${ctx.layout !== "table" && (id === "status" || id === "priority") ? " mod-icon" : ""}`);
        ctrl.type = "button";
        ctrl.setAttribute("aria-haspopup", "dialog");
        ctrl.dataset.action = EDIT_ACTIONS[id];
        ctrl.addEventListener("click", e => { e.stopPropagation(); this.editCell(id, ctrl, row); });
        cell.control = ctrl;
      }
      if (id === "actions") {
        const more = kit.iconButton(cell, {
          icon: "more-horizontal", label: t("More actions"), size: "small",
          onClick: e => { e.stopPropagation(); openMenu(this.plugin, this.taskMenu(row.orbitItem.record, this.plugin.snapshot()), e, more, this); },
        });
        more.setAttribute("aria-haspopup", "menu");
        more.dataset.action = "task-menu";
        cell.control = more;
      }
      row.cells.set(id, cell);
    }
    this.wireTaskItem(row);
    this.fillTaskRow(row, item, ctx);
    return row;
  },

  fillTaskRow(row, item, ctx) {
    if (item.entry) {
      waitingModule().fillEntryRow(this, row, item.entry);
      row.orbitItem = item;
      return;
    }
    keepFocus(row, () => this.drawTaskRow(row, item, ctx));
  },

  drawTaskRow(row, item, ctx) {
    const rec = item.record;
    const m = item.model || this.rowModel(item, ctx);
    const table = ctx.layout === "table";
    const key = rec.id;
    row.orbitItem = item;
    row.dataset.sig = item.sig || JSON.stringify(m);
    row.dataset.taskId = key;
    row.dataset.status = m.status;
    row.dataset.priority = m.priority;
    row.dataset.focusKey = `${key}-row`;
    row.dataset.orbitTopicId = key;
    row.dataset.orbitTopicKind = "task";
    row.classList.toggle("is-closed", m.closed);
    row.style.setProperty("--orbit-board-depth", String(item.depth));
    row.draggable = m.draggable;
    const lock = m.lock ? { text: m.lock } : null;
    const inline = m.inline ? { text: t("Inline tasks keep their original Markdown: title, completion and people change here; open the source for the rest.") } : null;
    for (const [id, cell] of row.cells) {
      const ctrl = cell.control;
      if (id === "actions") {
        ctrl.dataset.focusKey = `${key}-more`;
        continue;
      }
      const target = ctrl || cell;
      const refused = id === "priority" || id === "due" ? lock || inline : lock;
      if (ctrl) ctrl.dataset.focusKey = `${key}-${id}`;
      target.replaceChildren();
      if (id === "status" || id === "priority") {
        const val = m[id];
        if (id === "status") kit.statusIcon(target, val);
        else kit.priorityIcon(target, val);
        if (table) kit.el(target, "span", "orbit-board-cell-text", t(titleCase(val)));
        this.cellLabel(target, t("{field}: {value}", { field: t(id === "status" ? "Status" : "Priority"), value: t(titleCase(val)) }), refused);
      } else if (id === "title") {
        this.titleCell(cell, item, ctx);
      } else if (id === "labels") {
        for (const l of m.labels.slice(0, 2)) kit.el(cell, "span", "orbit-ui-chip", l).title = l;
        if (m.labels.length > 2) kit.el(cell, "span", "orbit-board-more", `+${m.labels.length - 2}`).title = m.labels.slice(2).join(", ");
      } else if (id === "project") {
        cell.textContent = m.project;
        cell.title = m.project;
      } else if (id === "created" || id === "updated") {
        const [text, full] = m[id] || ["", ""];
        cell.textContent = text;
        if (full) cell.title = full;
        else cell.removeAttribute("title");
      } else if (id === "due") {
        const [due, text, late] = m.due || ["", "", false];
        target.classList.toggle("is-overdue", late);
        if (due) kit.el(target, "span", "orbit-board-cell-text", text);
        else if (ctrl && !refused) setIcon(kit.el(target, "span", "orbit-board-cell-empty"), "calendar");
        this.cellLabel(target, due ? t("Due {date}", { date: due }) : t("Set due date"), refused);
      } else if (id === "assignees") {
        const people = m.people.map(([l]) => l);
        if (people.length) this.renderPeople(target, people, ctx.snapshot, { max: table ? 2 : 3 });
        else if (ctrl && !refused) setIcon(kit.el(target, "span", "orbit-board-cell-empty"), "user-plus");
        if (table && people.length === 1) kit.el(target, "span", "orbit-board-cell-text", m.people[0][1]);
        this.cellLabel(
          target,
          people.length ? t("{field}: {value}", { field: t("Assigned to"), value: m.people.map(([, l]) => l).join(language() === "en" ? ", " : "、") }) : t("Assign members"),
          refused,
        );
      }
    }
  },

  cellLabel(node, text, refused) {
    const btn = node.tagName === "BUTTON";
    node.setAttribute("aria-label", refused && btn ? `${text} · ${refused.text}` : text);
    if (btn) refused ? node.setAttribute("aria-disabled", "true") : node.removeAttribute("aria-disabled");
  },

  titleCell(cell, item, ctx) {
    const rec = item.record;
    const m = item.model || this.rowModel(item, ctx);
    const sep = language() === "en" ? ", " : "、";
    const cur = () => cell.parentNode?.orbitItem || item;
    if (item.children) {
      const fold = kit.iconButton(cell, {
        icon: item.folded ? "chevron-right" : "chevron-down", size: "small",
        label: t(item.folded ? "Show {count} subtasks" : "Hide {count} subtasks", { count: item.children }),
        onClick: e => { e.stopPropagation(); this.folded.set(`children:${rec.id}`, !item.folded); this.renderData(); },
      });
      fold.classList.add("orbit-board-fold");
      fold.setAttribute("aria-expanded", String(!item.folded));
      fold.dataset.focusKey = `${rec.id}-fold`;
      fold.dataset.action = "fold-subtasks";
    }
    kit.el(cell, "span", "orbit-board-title", m.title).title = m.title;
    const marks = kit.el(cell, "span", "orbit-board-marks");
    const mark = (icon, text, tip, onClick) => {
      const node = onClick ? kit.el(marks, "button", "orbit-board-mark") : kit.el(marks, "span", "orbit-board-mark");
      if (onClick) {
        node.type = "button";
        node.addEventListener("click", e => { e.stopPropagation(); onClick(e, node); });
      }
      setIcon(kit.el(node, "span", "orbit-board-mark-icon"), icon);
      if (text) kit.el(node, "span", "", text);
      node.setAttribute("aria-label", tip);
      return node;
    };
    if (m.progress.total) mark("list-tree", `${m.progress.done}/${m.progress.total}`, t("{done} of {total} subtasks done", m.progress)).classList.toggle("is-done", m.progress.done === m.progress.total);
    if (item.parent) {
      mark("corner-left-up", "", t("Subtask of {title}", { title: m.parent?.[1] || plainTitleOf(item.parent) }), () => {
        const p = cur().parent;
        if (p) void this.runTask("Open details", () => this.openCard(p));
      }).dataset.action = "open-parent";
    }
    if (m.blockers.length) mark("ban", String(m.blockers.length), t("Blocked by {count}: {titles}", { count: m.blockers.length, titles: m.blockers.join(sep) })).classList.add("is-blocked");
    if (m.related) mark("link-2", String(m.related), t("{count} related tasks", { count: m.related }));
    if (m.documents.length) {
      mark("paperclip", String(m.documents.length), m.documents.join(sep), (e, node) => {
        const { documentStates, DOCUMENT_STATE_LOOKS } = documentState();
        const states = documentStates(this.app || this.plugin.app);
        openMenu(this.plugin, documentLinks(cur().record).map(path => {
          const info = states.stateOf(path);
          const look = DOCUMENT_STATE_LOOKS[info.state];
          return {
            title: "Open linked note", label: noteName(path) + (look ? ` · ${t(look.text)}` : ""),
            icon: look ? look.icon : "file-text",
            disabled: info.state === "deleted" || Boolean(deletedDocument(this.app || this.plugin.app, path)),
            action: () => this.plugin.openNote(info.state === "archived" && info.path ? info.path : path),
          };
        }), e, node, this);
      }).dataset.action = "open-documents";
    }
    if (rec.lifecycle) documentState().documentStateChip(marks, { state: rec.lifecycle.state, path: rec.source?.path || documentLinks(rec)[0] || "" });
    this.threadMark(cell.parentNode, () => cur().record, `${ctx.layout}:${item.groupKey}`, marks, m.thread);
  },

  threadMark(host, recordOf, slot, marks, state) {
    if (state === null || state === undefined) return;
    const rec = recordOf();
    if (state === "open") {
      this.mountThread(host, rec, slot, marks);
      return;
    }
    const count = Number(state) || 0;
    const toggle = kit.button(marks, { icon: "message-square", variant: "quiet", size: "small", label: count ? String(count) : "", tooltip: t("Discussion ({count})", { count }) });
    toggle.classList.add("orbit-discussion-toggle", "orbit-board-thread-toggle");
    toggle.querySelector(".orbit-ui-btn-label")?.classList.add("orbit-discussion-count");
    toggle.setAttribute("aria-expanded", "false");
    toggle.dataset.action = "open-discussion";
    toggle.dataset.focusKey = `task:${rec.id}:${slot}-comment`;
    toggle.addEventListener("click", e => {
      e.stopPropagation();
      toggle.remove();
      const mounted = this.mountThread(host, recordOf(), slot, marks);
      mounted?.focus?.();
      const thread = host.querySelector(".orbit-discussion")?.orbitDiscussion;
      if (typeof thread?.open === "function") thread.open({ focus: true });
      else mounted?.click?.();
    });
  },

  mountThread(host, record, slot, marks) {
    this.discussion(host, record, "task", slot, marks);
    const toggle = marks.querySelector(".orbit-discussion-toggle");
    if (toggle) marks.appendChild(toggle);
    return toggle;
  },

  editCell(id, ctrl, row) {
    const task = row.orbitItem?.record;
    if (!task || ctrl.getAttribute("aria-disabled") === "true" || task.lifecycle) return;
    const doc = ctrl.ownerDocument;
    if (id === "status") {
      const cur = task.values.archived ? "archived" : task.values.status;
      const ids = inlineTask(task) ? ["todo", "done"] : [...STATUSES, ...(!task.source || task.source.managed ? ["archived"] : [])];
      this.pickChoice(ctrl, ids, cur, k => kit.statusIcon(holder(doc), k), next => this.editTask(task, next === "archived" ? { archived: true } : { status: next, ...(task.values.archived ? { archived: false } : {}) }, ctrl, "Change status"));
    } else if (id === "priority") {
      this.pickChoice(ctrl, PRIORITY_ORDER, task.values.priority || "none", k => kit.priorityIcon(holder(doc), k), next => this.editTask(task, { priority: next }, ctrl, "Change priority"));
    } else if (id === "due") {
      require("../../orbit-collab-core/date-picker").openDatePicker(ctrl, {
        value: task.values.due || "",
        onPick: d => this.editTask(task, { due: d }, ctrl, "Change due date"),
        onClear: () => this.editTask(task, { due: "" }, ctrl, "Change due date"),
      });
    } else if (id === "assignees") {
      this.pickAssignees(ctrl, task);
    }
  },

  pickChoice(anchor, ids, current, iconOf, onPick) {
    kit.popover(anchor, (panel, close) => {
      const sec = kit.popSection(panel);
      for (const id of ids) {
        kit.popRow(sec, { label: t(titleCase(id)), icon: iconOf(id), checked: id === current, onClick: () => { close(); if (id !== current) onPick(id); } });
      }
    }, { width: 200 });
  },

  pickAssignees(anchor, task) {
    const snap = this.plugin.snapshot();
    const doc = anchor.ownerDocument;
    const several = Boolean(task.source);
    const chosen = new Set(assigneesOf(task));
    const ids = [...new Set([...memberEntries(snap).map(([id]) => id), ...chosen])];
    kit.popover(anchor, (panel, close) => {
      const field = kit.search(panel, {
        placeholder: t("Find a member…"),
        onInput: text => {
          const q = text.trim().toLocaleLowerCase();
          for (const r of rows) r.hidden = Boolean(q) && !r.dataset.search.includes(q);
        },
      });
      field.el.classList.remove("mod-expand");
      field.el.classList.add("orbit-board-pop-search");
      const list = kit.popSection(panel);
      const rows = [];
      for (const id of ids) {
        const label = this.memberLabel(id);
        const avatar = this.plugin.provider()?.renderPerson?.(holder(doc), id) || "user";
        const row = kit.popRow(list, {
          label, icon: avatar, hint: label === id ? "" : `@${id}`, checked: chosen.has(id),
          onClick: () => {
            const add = !chosen.has(id);
            if (!several) {
              close();
              this.editAssignees(task, add ? [id] : [], anchor);
              return;
            }
            if (add) chosen.add(id);
            else chosen.delete(id);
            row.setAttribute("aria-pressed", String(add));
            this.editAssignees(task, [...chosen], anchor, { login: id, add });
          },
        });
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
    const layer = editLayerOf(this);
    const guard = { before: null, noop: false };
    const edit = optimistic(layer, {
      key: task.id,
      patch: rec => overlaid(rec, overlay),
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

  optimisticMutate(id, expectedHeads, preview, commit) {
    const write = guard => this.serializeEdit(async () => {
      const { api, current } = await this.editable(id, expectedHeads);
      if (guard) guard.before = current.heads;
      const patch = await commit(api, current, guard);
      if (patch && Object.keys(patch).length) await api.mutate("task", id, patch, { expectedHeads });
      else if (guard) guard.noop = true;
      this.plugin.notify();
      return api.get("task", id) || null;
    });
    const shown = this.shownTask(id);
    let values = null;
    try { values = shown && same(expectedHeads, shown.heads) ? preview(shown) : null; } catch {}
    return values && Object.keys(values).length
      ? this.optimisticEdit(shown, { values, ...(values.assignees ? { assignees: values.assignees } : {}) }, write)
      : write(null);
  },

  paintEdit(id) {
    const live = this.editLayer ? this.shownTask(id) : null;
    if (!live) return;
    const record = this.editLayer.apply(id, live);
    for (const entry of [...(this.taskList?.groups?.values() || []), ...(this.boardLanes?.lanes?.values() || [])]) {
      const node = entry.list?.nodeOf(id);
      if (!node?.orbitItem || !entry.ctx) continue;
      const item = { ...node.orbitItem, record, model: null };
      if (entry.lane) {
        item.sig = this.cardSignature(item, entry.ctx);
        this.fillCard(node, item, entry.ctx);
      } else {
        item.sig = this.rowSignature(item, entry.ctx);
        this.fillTaskRow(node, item, entry.ctx);
      }
    }
  },

  queueEdit(label, task, overlay, change) {
    const edit = this.optimisticEdit(task, overlay, (guard, shown) => this.serializeEdit(async () => {
      let after = null;
      const ok = await this.plugin.run(label, async () => {
        const { api, current } = await this.editable(task.id);
        guard.before = current.heads;
        await change(api, current, guard, rec => { if (projectEdit(shown, rec)) this.plugin.notify?.(); });
        after = api.get("task", current.id) || null;
      }, null, this);
      if (!ok) throw EDIT_NOT_SAVED;
      return after;
    }));
    return edit.then(() => true, err => { if (err === EDIT_NOT_SAVED) return false; throw err; });
  },

  editTask(task, values, control, label) {
    const shown = Object.fromEntries(Object.keys(values).map(f => [f, shownValue(task, f)]));
    const toggle = inlineTask(task) && "status" in values;
    return this.queueEdit(label, task, { values: { ...values } }, async (api, current, guard, onPending) => {
      for (const [f, v] of Object.entries(shown)) {
        const now = shownValue(current, f);
        if (!same(now, v) && !(f === "priority" && (now || "none") === (v || "none"))) throw new Error("The task changed since it was displayed. Review it and try again.");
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
      if (same(next, now)) {
        guard.noop = true;
        return;
      }
      await api.mutate("task", current.id, current.source ? { assignees: next } : { assignee: next[0] || "" }, { expectedHeads: current.heads, onPending });
    });
  },

  async editable(id, expectedHeads = null) {
    const api = await this.plugin.readyProvider(true);
    const current = api.get("task", id);
    if (!current || conflicted(current)) throw new Error(expectedHeads !== null ? "The task is missing or has unresolved conflicts. Refresh and resolve it before moving." : "This task is no longer available.");
    if (current.lifecycle) throw new Error("This task belongs to an archived or deleted document.");
    if (!canEdit(current, api.getActor())) throw new Error("You do not have permission to edit this item.");
    if (isQuarantinedTask(this.plugin.snapshot(), current)) throw new Error(t("Stored in a quarantined note: {title}", { title: plainTitleOf(current) }));
    if (current.source?.path) await assertNoteAccess(this.plugin.app, api, current.source.path, { action: "edit", doc: docPolicyOf(current) });
    if (expectedHeads !== null && (!expectedHeads || !same(expectedHeads, current.heads))) throw new Error("The task changed since it was displayed. Review its current column and retry the move.");
    const lock = this.taskLock(current, this.plugin.snapshot());
    if (lock) throw new Error(lock.text);
    return { api, current };
  },

  taskLock(task, snapshot) {
    if (!snapshot.canWrite) return { text: t(snapshot.reason || "Read-only") };
    if (task.lifecycle) return { text: t("This task belongs to an archived or deleted document.") };
    if (conflicted(task)) return { text: t("Normal edits are blocked until all conflicts are explicitly resolved.") };
    if (isQuarantinedTask(snapshot, task)) return { text: t("Stored in a quarantined note: {title}", { title: plainTitleOf(task) }) };
    if (!canEdit(task, snapshot.actor)) return { text: t("You do not have permission to edit this item.") };
    const path = task.source?.path;
    if (!path) return null;
    const api = this.plugin.provider?.() || null;
    const refusal = noteAccessRefusal(this.plugin.app, api, path, { action: "edit", actor: snapshot.actor, doc: docPolicyOf(task) });
    if (!refusal) return null;
    if (refusal.owners?.length && refusal.verdict?.reason === "folder" && typeof api?.access?.refusalText !== "function") {
      const names = refusal.owners.map(l => `@${this.memberLabel(l)}`).join(language() === "en" ? ", " : "、");
      return { text: t("{owners} in charge · you cannot edit this note", { owners: names }), owners: refusal.owners };
    }
    return { text: refusal.text, owners: refusal.owners || [] };
  },

  rowKey(e, row) {
    if (e.target !== row) return;
    const item = row.orbitItem;
    const task = item?.record;
    if (!task) return;
    if (e.key === "Enter") {
      e.preventDefault();
      void this.runTask("Open details", () => this.openCard(task));
      return;
    }
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const step = e.key === "ArrowUp" ? -1 : 1;
    if (!e.altKey) {
      const rows = [...(this.board || row.parentNode).querySelectorAll(".orbit-board-row, .orbit-board-card")].filter(n => {
        const g = n.closest?.(".orbit-ui-group");
        return !g || g.classList.contains("is-open");
      });
      rows[rows.indexOf(row) + step]?.focus();
      return;
    }
    const lock = this.taskLock(task, this.plugin.snapshot());
    const blocked = lock ? lock.text
      : item.groupKey === OTHER_ASSIGNEES ? "Other assignments is a display group, not a member. Choose a member or Unassigned."
      : task.source && !task.source.managed ? "Inline tasks follow their source order." : "";
    if (blocked) {
      this.showStatus?.(t("{field}: {value}", { field: t("Move task"), value: t(blocked) }));
      return;
    }
    if (this.sortFor("tasks") !== "rank") {
      this.useManualOrder("Switched to Manual order. Press again to move.", true);
      return;
    }
    const sibs = item.siblings;
    const idx = sibs.findIndex(r => r.id === task.id);
    if (idx + step < 0 || idx + step >= sibs.length) return;
    this.pendingFocusKey = row.dataset.focusKey;
    void this.runTask("Move task", () => this.move(task.id, item.groupKey, step < 0 ? sibs[idx - 1]?.id || null : sibs[idx + 2]?.id || null, task.heads, true));
  },

  groupDefaults(key) {
    const f = this.state.groupBy;
    return f === "none" ? {} : f === "assignee" ? { assignee: key, assignees: key ? [key] : [] } : { [f]: key };
  },

  emptyGroups(list, groups, ctx) {
    list.emptyLine?.remove();
    list.emptyLine = null;
    if (ctx.layout === "table" || this.state.groupBy !== "status") return;
    const empty = groups.filter(g => !g.items.length && !g.other && g.key !== "archived");
    if (!empty.length || !groups.some(g => g.items.length)) return;
    const line = list.emptyLine = element(list.root, "p", "orbit-board-empty-groups");
    element(line, "span", "orbit-board-empty-groups-label").textContent = t("No tasks: {groups}").split("{groups}")[0];
    empty.forEach((g, i) => {
      const target = element(line, "span", "orbit-board-empty-group");
      target.textContent = `${g.name}${i < empty.length - 1 ? (language() === "en" ? ", " : "、") : ""}`;
      target.dataset.group = g.key;
      this.acceptDrops(target, null, g.key, false);
    });
  },

  laneWaitingOf(groups, snapshot, waiting) {
    const placed = new Map();
    for (const g of groups) {
      for (const item of g.items) if (item.record && waiting.has(`task:${item.record.id}`)) placed.set(item.record.id, item.record);
    }
    const entries = waitingModule().notifyEntries(this, "tasks", snapshot);
    if (!entries) return { marked: new Set(placed.keys()), more: [...waiting].filter(k => !placed.has(k.slice(5))).length };
    const joined = waitingModule().joinWaiting(entries, [...placed.values()], task => [`task:${task.id}`]);
    return { marked: new Set(joined.items.map(task => task.id)), more: joined.entries.length };
  },

  renderLanes(groups, snapshot, waiting = null) {
    this.board.classList.remove("is-scroll", "is-whiteboard");
    this.board.classList.add("is-lanes");
    const field = this.state.groupBy;
    const doc = this.contentEl.ownerDocument;
    const ctx = this.renderContext(snapshot, { layout: "board", field, fields: this.opt("fields", "tasks") });
    this.laneWaiting = waiting ? this.laneWaitingOf(groups, snapshot, waiting) : null;
    ctx.waiting = this.laneWaiting?.marked || null;
    this.showWaitingLine?.(this.laneWaiting?.more || 0);
    let board = this.boardLanesByField?.get(field) || (this.boardLanes?.field === field ? this.boardLanes : null);
    if (!board || board.el !== this.board || board.field !== field) {
      if (board?.field === field) board.dispose?.();
      board = {
        el: this.board, field, lanes: new Map(),
        dispose() {
          for (const e of this.lanes.values()) {
            e.end?.disconnect();
            e.list?.dispose();
            e.el?.remove();
          }
          this.lanes.clear();
        },
      };
      this.boardLanesByField?.set(field, board);
    }
    this.boardLanes = board;
    const shown = groups.filter(g => !(g.other && !g.items.length));
    const wanted = new Set(shown.map(g => g.key));
    for (const [k, e] of board.lanes) {
      if (!wanted.has(k)) {
        e.end?.disconnect();
        e.list?.dispose();
        e.el.remove();
        board.lanes.delete(k);
      }
    }
    let anchor = this.board.firstChild;
    let laneIndex = 0;
    for (const group of shown) {
      laneIndex++;
      const iconId = field === "assignee" && group.key ? `person:${group.key}:${this.memberLabel(group.key)}` : iconKey(group.icon) || "el";
      const staticKey = JSON.stringify([group.other, group.key === "archived", snapshot.canWrite, iconId]);
      let entry = board.lanes.get(group.key);
      if (entry && entry.staticKey !== staticKey) {
        entry.end?.disconnect();
        entry.list?.dispose();
        entry.el.remove();
        board.lanes.delete(group.key);
        entry = null;
      }
      if (!entry) entry = this.makeLane(board, group, ctx, staticKey, doc);
      entry.group = group;
      entry.ctx = ctx;
      entry.title.id = `${this.uid}-lane-${laneIndex}`;
      entry.lane.setAttribute("aria-labelledby", entry.title.id);
      const laneName = group.name || t("Tasks");
      if (entry.title.textContent !== laneName) entry.title.textContent = laneName;
      if (entry.countEl.textContent !== String(group.count)) entry.countEl.textContent = String(group.count);
      if (entry.el.parentNode !== this.board || entry.el !== anchor) this.board.insertBefore(entry.el, anchor || null);
      anchor = entry.el.nextSibling;
      this.fillCollection(entry, ctx, item => this.cardSignature(item, ctx), Math.ceil(TASK_VIEW_FIRST_PAINT_ROWS / shown.length));
    }
  },

  makeLane(board, group, ctx, staticKey, doc) {
    const field = ctx.field;
    const lane = element(this.board, "section", "orbit-board-lane");
    lane.dataset.group = group.key;
    const header = element(lane, "header", "orbit-board-lane-header");
    let icon = groupIcon(group.icon, doc);
    if (!icon && field === "assignee" && group.key) icon = this.plugin.provider()?.renderPerson?.(holder(doc), group.key) || "user";
    const box = kit.el(header, "span", "orbit-board-lane-icon");
    if (typeof icon === "string") setIcon(box, icon);
    else if (icon) box.appendChild(icon);
    const title = kit.el(header, "h3", "orbit-board-lane-title", group.name || t("Tasks"));
    const countEl = kit.el(header, "span", "orbit-ui-count", String(group.count));
    kit.el(header, "span", "orbit-ui-spacer");
    const entry = {
      key: group.key, staticKey, group, ctx, lane, el: lane, title, countEl,
      drawn: Math.max(PAGE, this.pages.get(`tasks:${field}:${group.key}`) || 0),
      pageKey: `tasks:${field}:${group.key}`,
    };
    if (!group.other && group.key !== "archived" && ctx.writable) {
      const add = kit.iconButton(header, {
        icon: "plus", label: t("Add task to {label}", { label: group.name || t("Tasks") }), size: "small",
        onClick: () => this.openEditor(null, this.groupDefaults(entry.group.key)),
      });
      add.dataset.focusKey = `add:${field}:${group.key}`;
      add.dataset.action = "add-task";
    }
    const body = entry.body = element(lane, "div", "orbit-board-lane-body");
    body.setAttribute("role", "list");
    entry.emptyEl = element(body, "div", "orbit-board-drop-zone", "Drop here");
    entry.end = sentinel(body, {
      root: body,
      more: () => {
        entry.drawn = nextCount(entry.drawn, entry.group.items.length);
        this.fillCollection(entry, entry.ctx, item => this.cardSignature(item, entry.ctx));
      },
      label: left => t("Show {count} more", { count: left }),
    });
    const { keyedList } = require("../../orbit-core/ui/keyed-list");
    entry.list = keyedList(body, {
      key: item => item.record.id, sig: item => item.sig, anchor: entry.emptyEl, keep: TASK_DETACHED_ROWS_PER_GROUP,
      create: (item, { context }) => this.makeCard(body, item, context),
      update: (node, item, { context }) => { this.fillCard(node, item, context); },
    });
    body.nextHidden = () => entry.group.items[entry.drawn]?.record.id || null;
    this.acceptDrops(lane, body, group.key, group.other);
    board.lanes.set(group.key, entry);
    return entry;
  },

  cardSignature(item, ctx) {
    item.model = this.cardModel(item, ctx);
    return JSON.stringify(item.model);
  },

  cardModel(item, ctx) {
    const task = item.record;
    const v = task.values;
    const fields = ctx.fields;
    const field = ctx.field;
    const lock = this.lockFor(task, ctx);
    const priority = v.priority || "none";
    return {
      id: task.id, status: v.status || "", archived: Boolean(v.archived), priority, depth: item.depth, group: item.groupKey,
      closed: v.status === "done" || v.status === "canceled" || Boolean(v.archived),
      draggable: Boolean(ctx.writable && !lock && !inlineTask(task)), lock: lock?.text || "",
      title: plainTitleOf(task), showStatus: field !== "status", waiting: Boolean(ctx.waiting?.has(task.id)),
      priorityMark: fields.includes("priority") && field !== "priority" && priority !== "none" ? priority : "",
      due: fields.includes("due") && v.due ? [v.due, dueText(v.due, ctx.days), isOverdue(v)] : null,
      progress: subtaskProgress(task, ctx.snapshot.tasks, ctx.taskIndex),
      labels: fields.includes("labels") ? (v.labels || []).slice(0, 1).map(friendly) : [],
      project: fields.includes("project") && field !== "project" && v.project ? friendly(v.project) : "",
      people: fields.includes("assignees") ? assigneesOf(task).map(l => [l, this.memberLabel(l), ctx.members.has(l)]) : [],
      thread: this.threadState(task, `board:${item.groupKey}`, ctx), writable: Boolean(ctx.writable), language: ctx.language,
    };
  },

  makeCard(parent, item, ctx) {
    const card = element(parent, "article", "orbit-board-card orbit-ui-card");
    card.dataset.taskId = item.record.id;
    card.dataset.focusKey = `${item.record.id}-card`;
    card.setAttribute("role", "listitem");
    card.orbitItem = item;
    this.wireTaskItem(card);
    card.head = kit.el(card, "div", "orbit-board-card-head");
    card.meta = kit.el(card, "div", "orbit-board-card-meta");
    this.fillCard(card, item, ctx);
    return card;
  },

  fillCard(card, item, ctx) {
    keepFocus(card, () => this.drawCard(card, item, ctx));
  },

  drawCard(card, item, ctx) {
    const task = item.record;
    const m = item.model || this.cardModel(item, ctx);
    card.dataset.sig = item.sig || JSON.stringify(m);
    card.dataset.priority = m.priority;
    card.dataset.status = m.status;
    card.dataset.orbitTopicId = task.id;
    card.dataset.orbitTopicKind = "task";
    card.classList.toggle("is-closed", m.closed);
    card.style.setProperty("--orbit-board-depth", String(item.depth));
    card.draggable = m.draggable;
    card.orbitItem = item;
    card.head.replaceChildren();
    card.meta.replaceChildren();
    if (m.showStatus) kit.statusIcon(card.head, m.archived ? "archived" : m.status);
    if (m.waiting) {
      const mark = require("./rows").kindIcon(card.head, "inbox", t("Waiting for me"), "accent");
      mark.classList.add("orbit-board-card-waiting");
      mark.title = t("Waiting for me");
    }
    kit.el(card.head, "span", "orbit-board-card-title", m.title).title = m.title;
    const more = kit.iconButton(card.head, {
      icon: "more-horizontal", label: t("More actions"), size: "small",
      onClick: e => { e.stopPropagation(); const c = card.orbitItem?.record; if (c) openMenu(this.plugin, this.taskMenu(c, this.plugin.snapshot()), e, more, this); },
    });
    more.classList.add("orbit-board-card-more");
    more.dataset.focusKey = `${task.id}-more`;
    more.dataset.action = "task-menu";
    more.setAttribute("aria-haspopup", "menu");
    if (m.priorityMark) kit.priorityIcon(card.meta, m.priorityMark, { label: t("Priority: {priority}", { priority: t(titleCase(m.priorityMark)) }) });
    if (m.due) {
      const due = kit.el(card.meta, "span", "orbit-board-card-due", m.due[1]);
      due.classList.toggle("is-overdue", m.due[2]);
      due.title = t("Due {date}", { date: m.due[0] });
    }
    if (m.progress.total) {
      const node = kit.el(card.meta, "span", "orbit-board-mark");
      setIcon(kit.el(node, "span", "orbit-board-mark-icon"), "list-tree");
      kit.el(node, "span", "", `${m.progress.done}/${m.progress.total}`);
      node.title = t("{done} of {total} subtasks done", m.progress);
    }
    for (const label of m.labels) kit.el(card.meta, "span", "orbit-ui-chip", label);
    if (m.project) kit.el(card.meta, "span", "orbit-board-card-project", m.project).title = m.project;
    const end = kit.el(card.meta, "span", "orbit-board-card-end");
    this.threadMark(card, () => card.orbitItem?.record || task, `board:${item.groupKey}`, kit.el(end, "span", "orbit-board-marks"), m.thread);
    if (m.people.length) this.renderPeople(end, m.people.map(([l]) => l), ctx.snapshot, { max: 3 });
    return card;
  },

  taskMenu(task, snapshot) {
    const v = task.values;
    const writable = !this.taskLock(task, snapshot);
    const linked = linkedDecisions(snapshot, task);
    const decisions = linked.length === 1
      ? [{ title: "View linked decision", icon: "vote", action: () => this.openLinkedDecision(linked[0].id) }]
      : linked.map(e => ({ title: "View linked decision", label: t("Decision: {title}", { title: fieldValue("decisionId", e.id, snapshot) }), icon: "vote", action: () => this.openLinkedDecision(e.id) }));
    const archivable = (!task.source || task.source.managed) && !task.lifecycle;
    return [
      { title: "Open details", icon: "panel-right-open", action: () => this.openCard(task) },
      taskLocation(task) && { title: "Open source", icon: "file-text", action: () => openTaskLocation(this.plugin, task) },
      "separator",
      { title: "Edit task", icon: "pencil", disabled: !writable, action: () => this.openEditor(task) },
      { title: "Add subtask", icon: "list-plus", disabled: !snapshot.canWrite || !canEdit(task, snapshot.actor), action: () => this.openEditor(null, { parentId: task.id, assignee: assigneesOf(task)[0] || "", assignees: assigneesOf(task) }) },
      !MENTION_KINDS.includes(task.nativeKind) && { title: "Make subtask of…", icon: "list-tree", disabled: !writable || inlineTask(task), action: () => this.chooseParent(task) },
      v.parentId && { title: "Make top-level task", icon: "corner-left-up", disabled: !writable || inlineTask(task), action: () => this.unnestTask(task.id, task.heads) },
      ...decisions,
      !v.decisionId && { title: "Propose decision", icon: "vote", disabled: !writable, action: () => this.plugin.propose(task.id) },
      { title: "Copy link", icon: "link", action: () => this.copyTaskLink(task) },
      archivable && "separator",
      archivable && { title: v.archived ? "Unarchive" : "Archive", icon: v.archived ? "archive-restore" : "archive", disabled: !writable, action: () => this.archiveTask(task, !v.archived) },
    ].filter(Boolean);
  },

  async openLinkedDecision(id) {
    await warmRecord(this.plugin, "decision", id);
    return this.openDetail ? this.openDetail("decision", id) : this.plugin.openDecision(id);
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
      await api.mutate("task", current.id, { archived }, { expectedHeads: current.heads, onPending: rec => { if (projectEdit(overlay, rec)) this.plugin.notify?.(); } });
      return api.get("task", current.id) || null;
    })).then(() => undefined);
  },

  openCard(task) {
    if (typeof this.openDetail === "function") return this.openDetail("task", task.id);
    return this.plugin.openTask(task.id);
  },

  useManualOrder(message, render = false) {
    this.setOpt("sort", "rank", "tasks");
    this.showStatus?.(t(message), "info");
    if (render) this.renderData();
  },

  dragSource(node, itemOf) {
    node.addEventListener("dragstart", e => {
      const item = itemOf();
      const task = item?.record;
      if (!task || !node.draggable || !e.dataTransfer || e.target !== node) {
        e.preventDefault();
        return;
      }
      this.plugin.holdDrag(this, task.id, { heads: [...task.heads], lane: item.groupKey });
      e.dataTransfer.setData(DRAG_TYPE, task.id);
      e.dataTransfer.effectAllowed = "move";
      node.classList.add("is-dragging");
      const doc = node.ownerDocument;
      this.releaseDragWatch?.();
      const finish = () => {
        this.releaseDragWatch?.();
        if (this.plugin.dragged === task.id) this.endDrag(node);
      };
      doc?.addEventListener?.("dragend", finish, true);
      doc?.addEventListener?.("pointerdown", finish, true);
      this.releaseDragWatch = () => {
        this.releaseDragWatch = null;
        doc?.removeEventListener?.("dragend", finish, true);
        doc?.removeEventListener?.("pointerdown", finish, true);
      };
    });
    node.addEventListener("dragend", () => this.endDrag(node));
  },

  endDrag(node) {
    this.releaseDragWatch?.();
    this.plugin.releaseDrag();
    node?.classList.remove("is-dragging");
    this.dropLine?.remove();
    this.clearDropInto();
    for (const target of this.board?.querySelectorAll(".is-drop-target") || []) target.classList.remove("is-drop-target");
    this.plugin.notify();
  },

  markDropInto(card) {
    if (this.dropInto === card) return;
    this.clearDropInto();
    if (card) {
      this.dropInto = card;
      card.classList.add("is-drop-into");
      card.dataset.dropHint = t("Make subtask");
    }
  },

  clearDropInto() {
    if (this.dropInto) {
      this.dropInto.classList.remove("is-drop-into");
      delete this.dropInto.dataset.dropHint;
    }
    this.dropInto = null;
  },

  acceptDrops(container, body, key, other) {
    if (other) return;
    let cache = null;
    const clearCache = () => { cache = null; };
    body?.addEventListener("scroll", clearCache, { passive: true });
    const boardState = getBoardDropState(this.board);
    const measure = () => {
      const dragId = this.plugin.dragged;
      const epoch = boardState?.epoch || 0;
      const bt = body?.scrollTop || 0;
      const top = this.board?.scrollTop || 0;
      const left = this.board?.scrollLeft || 0;
      if (cache && cache.epoch === epoch && cache.dragId === dragId && cache.bt === bt && cache.top === top && cache.left === left) return cache;
      const visible = Boolean(body?.offsetParent);
      const nodes = visible ? [...body.children].filter(n => n.dataset?.taskId && n.dataset.taskId !== dragId) : [];
      const rects = nodes.map(node => {
        const box = node.getBoundingClientRect();
        const edge = box.height * 0.25;
        return {
          node, left: box.left, right: box.right, top: box.top, bottom: box.bottom, mid: box.top + box.height / 2,
          edgeTop: box.top + edge, edgeBottom: box.bottom - edge, offsetTop: node.offsetTop || 0, offsetHeight: node.offsetHeight || 0,
        };
      });
      const gap = visible ? parseFloat(body?.ownerDocument?.defaultView?.getComputedStyle?.(body).rowGap) || 0 : 0;
      return cache = { epoch, dragId, bt, top, left, visible, nodes, rects, gap, lastBottom: rects.at(-1)?.bottom };
    };
    const slot = e => {
      const m = measure();
      const idx = m.rects.findIndex(r => e.clientY < r.mid);
      const into = m.rects.find(r => e.clientX >= r.left && e.clientX <= r.right && e.clientY > r.edgeTop && e.clientY < r.edgeBottom)?.node || null;
      return {
        items: m.nodes, rects: m.rects, gap: m.gap, index: idx < 0 ? m.nodes.length : idx, into,
        free: !body || !m.nodes.length || (m.lastBottom !== undefined && e.clientY > m.lastBottom), visible: m.visible,
      };
    };
    container.addEventListener("dragover", e => {
      if (!this.plugin.dragged || !this.plugin.snapshot().canWrite) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      container.classList.add("is-drop-target");
      if (!body) return;
      const { rects, gap, index, into, visible } = slot(e);
      const doc = body.ownerDocument;
      if (!visible) return;
      this.markDropInto(into);
      if (into) {
        this.dropLine?.remove();
        return;
      }
      if (!this.dropLine || this.dropLine.ownerDocument !== doc) this.dropLine = Object.assign(doc.createElement("div"), { className: "orbit-board-drop-line" });
      if (this.dropLine.parentNode !== body) body.appendChild(this.dropLine);
      const below = rects[index];
      const above = rects[index - 1];
      this.dropLine.style.top = `${Math.max(2, below ? below.offsetTop - gap / 2 - 1 : above ? above.offsetTop + above.offsetHeight + gap / 2 - 1 : 6)}px`;
    });
    container.addEventListener("dragleave", e => {
      if (container.contains(e.relatedTarget)) return;
      clearCache();
      container.classList.remove("is-drop-target");
      if (body && this.dropInto && body.contains(this.dropInto)) this.clearDropInto();
      if (body && this.dropLine?.parentNode === body) this.dropLine.remove();
    });
    container.addEventListener("drop", e => {
      e.preventDefault();
      container.classList.remove("is-drop-target");
      this.dropLine?.remove();
      this.clearDropInto();
      const id = this.plugin.dragged;
      const expectedHeads = this.plugin.dragHeads;
      const from = this.plugin.dragLane ?? null;
      const ok = Boolean(id && e.dataTransfer?.getData(DRAG_TYPE) === id);
      const result = ok ? slot(e) : null;
      clearCache();
      this.plugin.releaseDrag();
      if (!ok || !result) return;
      if (result.into) {
        void this.runTask("Make subtask", () => this.nestTask(id, result.into.dataset.taskId, expectedHeads, key, from));
        return;
      }
      void this.runTask("Move task", () => this.dropTask(id, key, result.items[result.index]?.dataset.taskId || body?.nextHidden?.() || null, expectedHeads, result.free, from));
    });
  },

  dropField() { return this.layout === "table" ? "none" : this.state.groupBy; },
  shownTask(id) { return taskIndexOf(this.plugin.snapshot?.()?.tasks)?.byId.get(id) || null; },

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
    return this.optimisticMutate(
      id,
      expectedHeads,
      shown => {
        const snapshot = this.plugin.snapshot?.();
        const parent = this.shownTask(parentId);
        const ok = parent && !inlineTask(shown) && !conflicted(shown) && !conflicted(parent) && !MENTION_KINDS.includes(parent.nativeKind)
          && parentId !== id && !descendantsOf(id, snapshot.tasks).has(parentId);
        return ok ? this.nestPatch(shown, parent, snapshot, { laneKey, from, field }) : null;
      },
      (api, task) => {
        if (inlineTask(task)) throw new Error(INLINE_PARENT);
        const snapshot = this.plugin.snapshot();
        const parent = api.get("task", parentId);
        if (!parent || conflicted(parent) || MENTION_KINDS.includes(parent.nativeKind)) throw new Error("Only a formal task can hold subtasks.");
        if (parentId === id || descendantsOf(id, snapshot.tasks).has(parentId)) throw new Error("A task cannot become a subtask of itself or of one of its own subtasks.");
        return this.nestPatch(task, parent, snapshot, { laneKey, from, field });
      },
    );
  },

  nestPatch(task, parent, snapshot, { laneKey = null, from = null, field = this.dropField() } = {}) {
    const lane = laneKey ?? (field === "assignee" ? assigneesOf(parent)[0] || "" : field === "status" ? parent.values.status : parent.values[field] || "");
    const follow = field !== "none" && !inGroup(task, field, lane) && (field === "status" ? STATUSES.includes(lane) : field !== "assignee" || (Boolean(lane) && lane !== OTHER_ASSIGNEES));
    if (task.values.parentId === parent.id && !follow) return null;
    const patch = { parentId: parent.id, ...(follow ? groupPatch(task, field, from, lane) : {}) };
    if (!task.source || task.source.managed) {
      const sibs = snapshot.tasks.filter(r => r.id !== task.id && r.values.parentId === parent.id && !conflicted(r));
      if (sibs.length && Math.max(...sibs.map(rank)) >= rank(task)) patch.rank = nextRank(sibs);
    }
    return patch;
  },

  runTask(label, action, control) { return this.plugin.run(label, action, control, this); },
  openEditor(record, defaults = {}) { new (require("./task-modals").TaskEditorModal)(this.plugin, record, defaults, { manualRank: this.state.sortBy === "rank" }).open(); },

  chooseParent(task) {
    const { pickTasks, taskItem } = require("../../orbit-collab-core/pickers");
    const snap = this.plugin.snapshot();
    const refusal = relationRefuser(snap);
    pickTasks(this.app, {
      tasks: snap.tasks.filter(r => !MENTION_KINDS.includes(r.nativeKind) && !conflicted(r)),
      exclude: [task.id],
      selected: task.values.parentId ? [task.values.parentId] : [],
      title: t("Make subtask of…"),
      describe: r => {
        const reason = refusal("parent", r.id, task.id);
        return reason ? { ...taskItem(r), disabled: true, hint: reason } : taskItem(r);
      },
      onApply: id => { if (id) void this.runTask("Make subtask", () => this.nestTask(task.id, id, task.heads)); },
    });
  },

  unnestTask(id, expectedHeads) {
    return this.optimisticMutate(
      id,
      expectedHeads,
      shown => shown.values.parentId && !inlineTask(shown) ? { parentId: "" } : null,
      (_api, task) => {
        if (inlineTask(task)) throw new Error(INLINE_PARENT);
        return task.values.parentId ? { parentId: "" } : null;
      },
    );
  },

  move(id, groupKey, beforeId, expectedHeads, rankOnly = false, extra = {}, from = null, field = this.dropField()) {
    if (groupKey === OTHER_ASSIGNEES) return Promise.reject(new Error("Other assignments is a display group, not a member. Choose a member or Unassigned."));
    const state = copy(this.state);
    const opts = { groupKey, beforeId, rankOnly, extra, from, field };
    return this.optimisticMutate(
      id,
      expectedHeads,
      shown => this.movePatch(shown, this.plugin.snapshot(), opts),
      (_api, task) => {
        if (!same(state, copy(this.state))) throw new Error("The board filters, grouping or sort changed during the move. Retry in the current view.");
        return this.movePatch(task, this.plugin.snapshot(), opts);
      },
    );
  },

  movePatch(task, snapshot, { groupKey, beforeId, rankOnly = false, extra = {}, from = null, field = this.dropField() }) {
    if (field === "status" && !STATUSES.includes(groupKey) && groupKey !== "archived") throw new Error("Unknown status column.");
    if (rankOnly && !inGroup(task, field, groupKey)) throw new Error("The task changed columns. Reordering will not change its status or assignee.");
    const patch = { ...(rankOnly || inGroup(task, field, groupKey) ? {} : groupPatch(task, field, from, groupKey)), ...(task.values.parentId ? extra : {}) };
    if (this.state.sortBy === "rank" && (!task.source || task.source.managed)) {
      const group = this.visibleTasks(snapshot).filter(r => inGroup(r, field, groupKey));
      const ids = new Set(group.map(r => r.id));
      const order = hierarchy(group).map(i => i.record).filter(r => r.id !== task.id);
      const index = beforeId ? order.findIndex(r => r.id === beforeId) : order.length;
      if (index < 0) throw new Error("The target position changed or is filtered out. Retry the move.");
      const level = patch.parentId === "" ? "" : drawnParent(task, ids);
      const val = between(order.slice(0, index).filter(r => drawnParent(r, ids) === level).at(-1), order.slice(index).find(r => drawnParent(r, ids) === level));
      if (val !== task.values.rank) patch.rank = val;
    }
    return patch;
  },
};

module.exports = { tasksPanel, TASK_VIEW_FIRST_PAINT_ROWS, TASK_LIST_CACHE_LIMIT, TASK_EDIT_TIMEOUT_MS, TASK_DETACHED_ROWS_PER_GROUP };
