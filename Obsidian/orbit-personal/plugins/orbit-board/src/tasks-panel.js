"use strict";

const { setIcon } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { t, language } = require("../../../../orbit-core/runtime/i18n");
const { openDatePicker } = require("../../../../orbit-core/ui/date-picker");
const { PAGE, nextCount, sentinel } = require("../../../../orbit-core/ui/windowed-list");
const { STATUSES } = require("../../../core/constants");
const { NATURAL } = require("./view-options");
const u = require("./ui");

const PRIOS = ["urgent", "high", "medium", "low", "none"];
const CW = {
  status: ["24px", "Status", "mod-icon"], priority: ["24px", "Priority", "mod-icon"], title: ["minmax(0,1fr)", "Title", "mod-title"],
    labels: ["120px", "Labels", "mod-chips"], project: ["104px", "Project", "mod-meta"], created: ["72px", "Created", "mod-num"], updated: ["72px",
    "Updated", "mod-num"], due: ["76px", "Due date", "mod-num"], actions: ["28px", "", "mod-actions"] };
const gKey = (r, f) => (f === "status" ? (r.values.archived ? "archived" : r.values.status || "") : f === "priority" ? r.values.priority || "none" : r.values[f] || "");
const inGrp = (r, f, k) => f === "none" || gKey(r, f) === k;
const gPatch = (r, f, to) => (f === "none" ? {} : f === "status" ? (to === "archived" ? { archived: true } : { status: to, ...(r.values.archived
  ? { archived: false } : {}) }) : { [f]: to });
const dPar = (r, ids) => (r.values.parentId && r.values.parentId !== r.id && ids.has(r.values.parentId) ? r.values.parentId : "");
const stIcon = (tg, st) => (st === "archived" ? setIcon(kit.el(tg, "span", "orbit-ui-status"), "archive") : kit.statusIcon(tg, st));
const dueTxt = v => (v === u.day(0) ? t("Today") : v === u.day(1) ? t("Tomorrow") : v === u.day(-1) ? t("Yesterday") : u.dueLabel(v));

function syncMap(host, map, groups, { head = null, make, update }) {
  const keep = new Set(groups.map(g => g.key));
  for (const [k, e] of map) if (!keep.has(k)) { e.end?.disconnect(); e.el.remove(); map.delete(k); }
  let anc = head ? head.nextSibling : host.firstChild;
  for (const g of groups) {
    let e = map.get(g.key);
    if (!e) { e = make(g); map.set(g.key, e); } else update(e, g);
    if (e.el !== anc) host.insertBefore(e.el, anc || null);
    anc = e.el.nextSibling;
  }
}

const tasksPanel = {
  renderTasks(ts, snap, revs) {
    if (this.layout === "whiteboard") { this.renderWhiteboard(ts, snap, revs); return; }
    const gs = this.taskGroups(ts, snap, this.layout === "table");
    this.layout === "board" ? this.renderLanes(gs, snap) : this.renderTaskRows(gs, snap, this.layout);
  },
  taskGroups(ts, _snap, flat = false) {
    const f = flat ? "none" : this.state.groupBy, doc = this.contentEl?.ownerDocument, st = this.filtersOf("tasks").status || [];
    const ic = (fn, id) => (doc ? fn(doc.createElement("span"), id) : null);
    const ents = flat || f === "none" ? [["", "", null]]
      : f === "status" ? [...STATUSES.filter(id => !u.CLOSED.has(id) || st.includes(id) || this.opt(id === "done" ? "showDone" : "showCanceled",
        "tasks")).map(id => [id, u.tCase(id), ic(kit.statusIcon, id)]), ...(st.includes("archived") ? [["archived", "Archived", "archive"]] : [])]
      : f === "priority" ? PRIOS.map(id => [id, u.tCase(id), ic(kit.priorityIcon, id)])
      : [...[...new Set(ts.map(r => r.values.project || "").filter(Boolean))].sort().map(id => [id, id, "folder"]), ["", "No project", "folder-x"]];
    const bk = f === "none" ? null : new Map();
    if (bk) for (const r of ts) { const k = gKey(r, f); (bk.get(k) || bk.set(k, []).get(k)).push(r); }
    return ents.map(([key, lbl, icon]) => {
      const rs = bk ? bk.get(key) || [] : ts, ids = new Set(rs.map(r => r.id)), cc = new Map(), items = [];
      for (const r of rs) { const p = dPar(r, ids); if (p) cc.set(p, (cc.get(p) || 0) + 1); }
      let hide = Infinity;
      for (const { record, depth } of u.hierarchy(rs)) {
        if (depth > hide) continue;
        hide = Infinity;
        const ch = cc.get(record.id) || 0, folded = Boolean(ch && this.folded.get(`c:${record.id}`));
        items.push({ record, depth: Math.min(depth, 3), children: ch, folded, groupKey: key });
        if (folded) hide = depth;
      }
      return { key, name: flat ? "" : (f === "project" && key ? u.fr(lbl) : t(lbl)), icon, items, count: rs.length };
    });
  },
  renderTaskRows(groups, snap, ly) {
    const tbl = ly === "table", f = this.opt("fields", "tasks");
    const cols = ["status", ...(!tbl && f.includes("priority") ? ["priority"] : []), "title", ...(tbl ? f : ["labels", "project", "created",
      "updated", "due"].filter(id => f.includes(id))), "actions"];
    const list = (this.taskList ||= { root: u.mkList(this.board, cols.map(id => CW[id][0]).join(" "), this.opt("density", "tasks") === "compact", tbl
      ? "orbit-ui-table" : ""), head: null, groups: new Map(), empty: null,
      dispose() { for (const e of this.groups.values()) e.end.disconnect(); this.groups.clear(); } });
    if (tbl) {
      const h = (list.head ||= (n => (list.root.prepend(n), n))(kit.el(list.root, "div", "orbit-ui-thead"))), s0 = this.state.sortBy,
        d0 = this.direction(), k = JSON.stringify([cols, s0, d0, language()]);
      if (h.dataset.k !== k) {
        h.dataset.k = k;
        h.replaceChildren();
        for (const id of cols) {
          const s = ["title", "priority", "due", "created", "updated"].includes(id) ? id : "", th = kit.el(h, s ? "button" : "span", "orbit-ui-th", CW[id][1] ? t(CW[id][1]) : "");
          if (s) { th.type = "button";
          th.addEventListener("click", () => { this.setOpt("sort", s, "tasks"); this.setOpt("dir", s0 === s ? (d0 === "asc"
            ? "desc" : "asc") : NATURAL[s], "tasks"); this.renderData(); });
          }
        }
      }
    }
    const ctx = { cols, snap, w: snap.canWrite }, sh = groups.filter(g => g.items.length);
    syncMap(list.root, list.groups, sh, {
      head: list.head,
      make: g => {
        const gf = this.state.groupBy, fk = `${gf}:${g.key}`, pk = `t:${fk}`;
        const e = { key: g.key, rows: new Map(), drawn: Math.max(PAGE, this.pages.get(pk) || 0), folded: false, pk, group: g };
        if (tbl || gf === "none") e.el = e.body = kit.el(list.root, "div", "");
        else { e.folded = this.isFolded(fk, "tasks");
        e.h = kit.group(list.root, { key: g.key, title: g.name, icon: g.icon, count: g.count, open: !e.folded, actions: g.key === "archived"
          || !ctx.w ? [] : [{ icon: "plus", label: t("New task"), onClick: () => this.openEditor(null, this.groupDefaults(g.key)) }],
          onToggle: open => { e.folded = !open; this.setFolded(fk, !open, "tasks"); if (open) this.renderData(true); } });
        e.el = e.h.el;
        e.body = e.h.body;
        }
        e.end = sentinel(e.body, { root: this.board, more: () => { e.drawn = nextCount(e.drawn, e.group.items.length); this.renderData(true); },
          label: n => t("Show {count} more", { count: n }) });
        this.acceptDrops(e, g.key);
        return e;
      },
      update: (e, g) => { e.group = g; e.h?.setCount(g.count); },
    });
    for (const g of sh) {
      const e = list.groups.get(g.key);
      if (!e.folded) this.fillPage(e, e.rows, it => this.cardSignature(it, snap, cols), (it, s) => this.fillRow(this.mkRow(e.body, ctx), it, ctx, s),
        (n, it, s) => this.fillRow(n, it, ctx, s));
      }
    if (list.empty && sh.length) { list.empty.remove(); list.empty = null; }
    if (!sh.length && !list.empty) list.empty = kit.empty(list.root, { icon: "list-checks", text: t(snap.tasks.length ? "No tasks match these filters." : "No tasks yet.") });
  },
  fillPage(e, map, sigOf, make, fill) {
    const its = e.group.items, cnt = Math.min(its.length, Math.max(PAGE, e.drawn));
    e.drawn = cnt;
    cnt > PAGE ? this.pages.set(e.pk, cnt) : this.pages.delete(e.pk);
    u.reconcile(e.body, map, its.slice(0, cnt), { idOf: it => it.record.id, sigOf, make, fill, before: e.end.el });
    e.end.update(its.length - cnt);
  },
  bindItem(n) {
    n.tabIndex = 0;
    this.dragSource(n, () => n.orbitItem);
    n.addEventListener("keydown", e => {
      if (e.target !== n || !n.orbitItem?.record) return;
      if (e.key === "Enter") { e.preventDefault(); void this.runTask("Open details", () => this.openCard(n.orbitItem.record)); }
      else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const rs = [...this.board.querySelectorAll(".ob-row,.ob-card")];
        rs[rs.indexOf(n) + (e.key === "ArrowUp" ? -1 : 1)]?.focus();
        }
    });
    n.addEventListener("click", e => {
      const ed = e.target.closest?.("[data-ed]");
      if (ed) { e.stopPropagation(); this.editCell(ed.dataset.ed, ed, n, e); return; }
      const r = n.orbitItem?.record;
      if (r && !e.target.closest?.("a,button,input,select,textarea,[data-ed]") && !u.selIn(n)) void this.runTask("Open details", () => this.openCard(r));
    });
    n.addEventListener("contextmenu", e => { const r = n.orbitItem?.record; if (r) { e.preventDefault(); u.openMenu(this.plugin, this.taskMenu(r,
      this.plugin.snapshot()), e, n, this); } });
  },
  initNode(n, it, sig, w) {
    const r = it.record, v = r.values;
    Object.assign(n.dataset, { sig, taskId: r.id, status: v.archived ? "archived" : v.status || "todo", priority: v.priority || "none" });
    n.orbitItem = it;
    n.draggable = w && !u.isTodo(r);
    n.classList.toggle("is-closed", u.CLOSED.has(v.status) || Boolean(v.archived));
    return r;
  },
  mkRow(body, ctx) {
    const row = kit.el(body, "div", "orbit-ui-row is-action ob-row");
    row.cells = new Map();
    for (const id of ctx.cols) {
      const c = kit.cell(row, `${CW[id][2]} is-${id}`);
      if (ctx.w && ["status", "priority", "due"].includes(id)) c.dataset.ed = id;
      if (id === "actions") kit.iconButton(c, { icon: "more-horizontal", label: t("More actions"), size: "small",
        onClick: e => { e.stopPropagation(); u.openMenu(this.plugin, this.taskMenu(row.orbitItem.record, this.plugin.snapshot()), e, c, this); } });
      row.cells.set(id, c);
    }
    this.bindItem(row);
    return row;
  },
  fillRow(row, it, ctx, sig) {
    const r = this.initNode(row, it, sig, ctx.w), v = r.values;
    row.style.setProperty("--ob-d", String(it.depth));
    row.classList.toggle("is-selected", this.detail?.kind === "task" && this.detail.id === r.id);
    for (const [id, cell] of row.cells) {
      if (id === "actions") continue;
      cell.replaceChildren();
      if (id === "status") stIcon(cell, row.dataset.status);
      else if (id === "priority") kit.priorityIcon(cell, row.dataset.priority);
      else if (id === "title") {
        const p = u.subProg(r, ctx.snap.tasks), blk = u.blockersOf(r, ctx.snap.tasks), rel = u.relTasks(ctx.snap, r), docs = u.docLinks(r);
        if (it.children) kit.iconButton(cell, { icon: it.folded ? "chevron-right" : "chevron-down", size: "small", label: t("Subtasks"),
          onClick: e => { e.stopPropagation(); this.folded.set(`c:${r.id}`, !it.folded); this.renderData(); } });
        kit.el(cell, "span", "ob-title", u.plainTitle(r));
        const ms = kit.el(cell, "span", "ob-marks");
        for (const [on, ic, tx, cls] of [[p.total, "list-tree",
          `${p.done}/${p.total}`], [blk.length, "ban", String(blk.length), "is-blocked"], [rel.length, "link-2", String(rel.length)], [docs.length, "paperclip", String(docs.length)]]) {
          if (!on) continue;
          const n = kit.el(ms, "span", `ob-mark${cls ? ` ${cls}` : ""}`);
          setIcon(kit.el(n, "span", ""), ic);
          kit.el(n, "span", "", tx);
        }
      } else if (id === "labels") { for (const l of (v.labels || []).slice(0, 2)) kit.el(cell, "span", "orbit-ui-chip", u.fr(l)); }
      else if (id === "project") cell.textContent = u.fr(v.project || "");
      else if (id === "created" || id === "updated") {
        const at = id === "created" ? Date.parse(v.createdAt || "") : this.updatedAt(r);
        cell.textContent = at > 0 ? kit.relativeTime(at) : "";
        }
      else if (id === "due") {
        cell.classList.toggle("is-overdue", u.isOverdue(v));
        if (v.due) kit.el(cell, "span", "", dueTxt(v.due));
        else if (ctx.w && !u.isTodo(r)) setIcon(kit.el(cell, "span", ""), "calendar");
        }
    }
    return row;
  },
  editCell(id, ctrl, row, ev) {
    const r = row.orbitItem?.record;
    if (!r || (id !== "status" && u.isTodo(r))) return;
    if (id === "due") {
      openDatePicker(ctrl, { value: r.values.due || "", onPick: d => this.editTask(r, { due: d }, "Change due date"), onClear: () => this.editTask(r,
        { due: "" }, "Change due date") });
      return;
      }
    const isS = id === "status", opts = isS ? (u.isTodo(r) ? ["todo", "done"] : [...STATUSES, "archived"]) : PRIOS, lbl = isS ? "Change status" : "Change priority";
    u.openMenu(this.plugin, opts.map(o => ({ title: lbl, label: t(u.tCase(o)), action: () => this.editTask(r, isS ? (o === "archived"
      ? { archived: true } : { status: o, ...(r.values.archived ? { archived: false } : {}) }) : { priority: o }, lbl) })), ev, ctrl, this);
  },
  editTask(r, vals, lbl) {
    return this.runTask(lbl, async () => {
      const api = await this.plugin.readyProvider(true);
      await u.writeLatest(async () => {
        const cur = api.get("task", r.id);
        if (!cur) throw new Error(u.NO_TASK);
        await api.workspace.updateTask(cur.id, typeof vals === "function" ? vals(cur.values) : vals, { expectedHeads: cur.heads });
      });
    });
  },
  groupDefaults(k) { return this.state.groupBy === "none" ? {} : { [this.state.groupBy]: k }; },

  cardSignature(it, snap, extra = "") {
    const r = it.record, v = r.values, p = u.subProg(r, snap.tasks);
    return JSON.stringify([r.heads, v.title, v.status, v.archived, v.priority, v.labels, v.project, v.due, u.isOverdue(v), p.done, p.total,
      u.blockersOf(r, snap.tasks).length, u.relTasks(snap, r).length, u.docLinks(r).length, it.depth, it.children, it.folded, this.detail?.id === r.id,
      snap.canWrite, u.day(), this.state.groupBy, extra || this.opt("fields", "tasks"), language()]);
  },
  renderLanes(groups, snap) {
    this.board.classList.remove("is-scroll");
    this.board.classList.add("is-lanes");
    let list = this.laneList;
    if (!list || list.root !== this.board) list = this.laneList = {
      root: this.board, lanes: new Map(), dispose() {
        for (const e of this.lanes.values()) e.end?.disconnect();
        this.lanes.clear();
      } };
    syncMap(this.board, list.lanes, groups, {
      make: g => {
        const lane = u.el(this.board, "section", "ob-lane"), hd = u.el(lane, "header", "ob-lane-hd"), bx = kit.el(hd, "span", "");
        lane.dataset.group = g.key;
        if (typeof g.icon === "string") setIcon(bx, g.icon); else if (g.icon) bx.appendChild(g.icon);
        const tt = kit.el(hd, "h3", "ob-lane-t", g.name || t("Tasks")), cnt = kit.el(hd, "span", "orbit-ui-count", String(g.count));
        kit.el(hd, "span", "orbit-ui-spacer");
        if (g.key !== "archived" && snap.canWrite) kit.iconButton(hd, { icon: "plus", label: t("New task"), size: "small",
          onClick: () => this.openEditor(null, this.groupDefaults(e.key)) });
        const body = u.el(lane, "div", "ob-lane-body"), pk = `t:${this.state.groupBy}:${g.key}`;
        const e = { key: g.key, el: lane, tt, cnt, body, pk, cards: new Map(), emptyEl: null, group: g, drawn: Math.max(PAGE, this.pages.get(pk) || 0) };
        e.end = sentinel(body, { root: this.board, more: () => { e.drawn = nextCount(e.drawn, e.group.items.length); this.fillLane(e,
          this.plugin.snapshot()); }, label: n => t("Show {count} more", { count: n }) });
        this.acceptDrops(e, g.key);
        return e;
      },
      update: (e, g) => { e.group = g; e.tt.textContent = g.name || t("Tasks"); e.cnt.textContent = String(g.count); },
    });
    for (const g of groups) this.fillLane(list.lanes.get(g.key), snap);
  },
  fillLane(e, snap) {
    this.fillPage(e, e.cards, it => this.cardSignature(it, snap), (it, s) => { const c = u.el(e.body, "article",
      "ob-card orbit-ui-card"); this.bindItem(c); this.fillCard(c, it, snap, s); return c; }, (c, it, s) => this.fillCard(c, it, snap, s));
    if (!e.group.items.length) {
      if (!e.emptyEl?.isConnected) e.emptyEl = u.el(e.body, "div", "ob-drop-zone", "Drop here");
      e.body.appendChild(e.emptyEl);
      }
    else if (e.emptyEl) { e.emptyEl.remove(); e.emptyEl = null; }
  },
  fillCard(c, it, snap, sig = "") {
    const r = this.initNode(c, it, sig || this.cardSignature(it, snap), snap.canWrite), v = r.values, f = this.state.groupBy, fs = this.opt("fields", "tasks");
    c.replaceChildren();
    const hd = kit.el(c, "div", "ob-card-hd");
    if (f !== "status") stIcon(hd, c.dataset.status);
    kit.el(hd, "span", "ob-card-t", u.plainTitle(r));
    const mr = kit.iconButton(hd, { icon: "more-horizontal", label: t("More actions"), size: "small",
      onClick: e => { e.stopPropagation(); u.openMenu(this.plugin, this.taskMenu(r, this.plugin.snapshot()), e, mr, this); } });
    const meta = kit.el(c, "div", "ob-card-m");
    if (fs.includes("priority") && f !== "priority" && (v.priority || "none") !== "none") kit.priorityIcon(meta, v.priority);
    if (fs.includes("due") && v.due) kit.el(meta, "span", `ob-due${u.isOverdue(v) ? " is-overdue" : ""}`, dueTxt(v.due));
    const p = u.subProg(r, snap.tasks);
    if (p.total) kit.el(meta, "span", "ob-mark", `${p.done}/${p.total}`);
    if (fs.includes("labels") && v.labels?.length) kit.el(meta, "span", "orbit-ui-chip", u.fr(v.labels[0]));
    if (fs.includes("project") && f !== "project" && v.project) kit.el(meta, "span", "", u.fr(v.project));
    return c;
  },
  taskMenu(r, snap) {
    const v = r.values, w = snap.canWrite, td = u.isTodo(r), m = (title, icon, action, disabled = false) => ({ title, icon, action, disabled });
    return [
      m("Open details", "panel-right-open", () => this.openTaskPane(r.id)),
      u.hasSourceNote(r) && m("Open source", "file-text", () => u.openSrc(this.plugin, r)), "separator",
      m("Add subtask", "list-plus", () => this.openEditor(null, { parentId: r.id }), !w),
      v.parentId && m("Make top-level task", "corner-left-up", () => this.editTask(r, { parentId: "" }, "Make top-level task"), !w || td),
      m("Copy link", "link", () => this.copyTaskLink(r)),
      !td && m(v.archived ? "Unarchive" : "Archive", v.archived ? "archive-restore" : "archive", () => this.editTask(r, { archived: !v.archived }, "Change status"), !w),
    ].filter(Boolean);
  },
  async copyTaskLink(r) {
    const c = this.contentEl?.ownerDocument?.defaultView?.navigator?.clipboard;
    if (!c) throw new Error("Copying is unavailable here.");
    await c.writeText(this.plugin.taskLink(r.id));
    this.showStatus?.(t("Link copied"), "success");
  },
  openCard(r) { return u.isTodo(r) && u.hasSourceNote(r) ? u.openSrc(this.plugin, r) : this.openTaskPane(r.id); },
  runTask(l, fn, c) { return this.plugin.run(l, fn, c, this); },
  openEditor(r, defs = {}) { this.openTaskPane(r?.id || null, defs); },
  dragSource(n, of) {
    n.addEventListener("dragstart", e => { const r = of()?.record; if (!r || !n.draggable || !e.dataTransfer
      || e.target !== n) { e.preventDefault(); return; } this.plugin.dragged = r.id; this.plugin.dragHeads = [...r.heads]; e.dataTransfer.setData(u.DRAG_TYPE,
      r.id); e.dataTransfer.effectAllowed = "move"; });
    n.addEventListener("dragend", () => { this.plugin.dragged = this.plugin.dragHeads = null; this.plugin.notify(); });
  },
  acceptDrops(entry, key) {
    const { el: box, body } = entry;
    box.addEventListener("dragover", e => { if (this.plugin.dragged && this.plugin.snapshot().canWrite) e.preventDefault(); });
    box.addEventListener("drop", e => {
      e.preventDefault();
      const id = this.plugin.dragged, heads = this.plugin.dragHeads;
      this.plugin.dragged = this.plugin.dragHeads = null;
      if (!id || e.dataTransfer?.getData(u.DRAG_TYPE) !== id) return;
      const its = [...body.children].filter(n => n.dataset?.taskId && n.dataset.taskId !== id);
      const hit = its.find(n => { const b = n.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
      const into = its.find(n => { const b = n.getBoundingClientRect(); return e.clientY > b.top + b.height * 0.25 && e.clientY < b.bottom - b.height * 0.25; });
      void this.runTask(into ? "Make subtask" : "Move task", () => this.reorder(id, { key, before: hit?.dataset.taskId || entry.group.items[entry.drawn]?.record.id || null, parentId: into?.dataset.taskId || "", heads }));
    });
  },
  async reorder(id, { key, before = null, parentId = "", heads }) {
    const f = this.layout === "table" ? "none" : this.state.groupBy, api = await this.plugin.readyProvider(true), snap = this.plugin.snapshot(), r = api.get("task", id);
    if (!snap.canWrite) throw new Error(snap.reason);
    if (!r) throw new Error(u.NO_TASK);
    if (!heads || !u.same(heads, r.heads)) throw new Error("The task changed since it was displayed. Review it and try again.");
    if (u.isTodo(r)) throw new Error("Inline tasks follow their source order.");
    let patch, others = [];
    if (parentId) {
      if (!api.get("task", parentId)) throw new Error(u.NO_TASK);
      if (parentId === id || u.descOf(id, snap.tasks).has(parentId)) throw new Error("A task cannot become a subtask of itself or of one of its own subtasks.");
      patch = { parentId, ...(f !== "none" && !inGrp(r, f, key) && (f !== "status" || STATUSES.includes(key)) ? gPatch(r, f, key) : {}) };
      const sibs = (u.relIdx(snap.tasks).childrenByParent.get(parentId) || []).filter(x => x.id !== id);
      if (sibs.length && Math.max(...sibs.map(u.rank)) >= u.rank(r)) patch.rank = u.nextRank(sibs);
    } else {
      if (inGrp(r, f, key) && this.sortFor("tasks") !== "rank") this.setOpt("sort", "rank", "tasks");
      patch = inGrp(r, f, key) ? {} : gPatch(r, f, key);
      if (this.state.sortBy === "rank") {
        const grp = this.visibleTasks(snap).filter(x => inGrp(x, f, key)), ids = new Set(grp.map(x => x.id)), ord = u.hierarchy(grp).map(it => it.record).filter(x => x.id !== id);
        const idx = before ? ord.findIndex(x => x.id === before) : ord.length;
        if (idx < 0) throw new Error("The target position changed or is filtered out. Retry the move.");
        const lvl = dPar(r, ids), level = xs => xs.filter(x => dPar(x, ids) === lvl), above = level(ord.slice(0, idx));
        const plan = u.rankPlan([...above, r, ...level(ord.slice(idx))], above.length);
        patch.rank = plan.find(p => p.task === r).rank;
        others = plan.filter(p => p.task !== r && !u.isTodo(p.task));
      }
    }
    if (Object.keys(patch).length) await api.workspace.updateTask(id, patch, { expectedHeads: heads });
    try { for (const p of others) await api.workspace.updateTask(p.task.id, { rank: p.rank }, { expectedHeads: p.task.heads }); }
    catch (error) { throw new Error(t("Only part of the order was saved. Review the list before retrying: {reason}", { reason: u.errorText(error) }), { cause: error }); }
    this.plugin.notify();
  },
};

module.exports = { tasksPanel };
