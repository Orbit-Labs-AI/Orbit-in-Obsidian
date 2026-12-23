"use strict";

const { Component } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { dateField } = require("../../../../orbit-core/ui/date-picker");
const { parseDay } = require("../../../../orbit-core/ui/dates");
const { pickTasks, pickNotes, taskItem, statusChip, tokenField, comboField, frequencyField, PRIORITY_TONES
} = require("../../../../orbit-core/ui/pickers");
const { reviewsApi, reviewSteps, stateChip, REVIEW_STATES } = require("../../../../orbit-core/ui/trajectory");
const { composingKey } = require("../../../../orbit-core/ui/composition");
const { offerDraft } = require("../../../../orbit-core/collab/closed-draft");
const { STATUSES, newId } = require("../../../core/constants");
const { CHOICE_STATES } = require("../../../core/choice-state");
const { PaneForm } = require("./pane-form");
const u = require("./ui");

const PRIOS = ["none", "urgent", "high", "medium", "low"].map(p => [p, u.tCase(p)]);
const CTONE = { open: "accent", settled: "green", archived: "gray" };
const RGRPS = [["pending", "eye", "accent"], ["revised", "file-check-2", "blue"], ["changes-requested", "pencil-line", "orange"], ["approved", "circle-check", "green"]];
const fld = (g, l, fn) => { const f = u.el(g, "label", "orbit-ui-field"); u.el(f, "span", "orbit-ui-field-label", l); return fn(f); };
const sFld = (g, l, opts, val, dis = false) => fld(g, l, f => Object.assign(u.sel(f, opts, val), { disabled: dis }));
const NEW_CHOICE = { title: "", context: "", options: [], chosenId: "", rationale: "", priority: "none", revisitAt: "", links: { tasks: [], notes: [] } };
const put = (control, value) => { if (control && !u.same(control.value, value)) control.value = value; };
const allFields = entry => [...new Set([...Object.keys(entry.before || {}), ...Object.keys(entry.after || {})])];
const changedText = keys => t("{fields} changed", { fields: keys.map(u.fieldName).join(t(", ")) });
const lines = text => String(text || "").replace(/\r\n?/g, "\n");
const shownDay = value => (parseDay(value) ? value : "");
const taskFields = (v, inNote) => ({
  title: lines(v.title).trim(), status: v.archived && !inNote ? "archived" : v.status || "todo",
  ...(inNote ? {} : { priority: v.priority || "none", due: shownDay(v.due), labels: [...(v.labels || [])], project: lines(v.project).trim(), cycle: v.cycle || "", description: lines(v.description) }),
});
const taskPatch = ({ status, ...rest }, inNote) => ({
  ...rest, ...(status === undefined ? {} : status === "archived" ? { archived: true } : { status, ...(inNote ? {} : { archived: false }) }),
});
const choiceFields = c => ({
  title: lines(c.title).trim(), priority: c.priority || "none", revisitAt: shownDay(c.revisitAt), context: lines(c.context), options: [...(c.options || [])],
  rationale: lines(c.rationale).trim(), tasks: [...(c.links?.tasks || [])], notes: [...(c.links?.notes || [])],
});
const choicePatch = ({ tasks, notes, ...rest }) => ({ ...rest, ...(tasks || notes ? { links: { ...(tasks ? { tasks } : {}), ...(notes ? { notes } : {}) } } : {}) });

function taskEvent(entry) {
  if (entry.event === "created") return t("Created the task");
  if (entry.event === "removed") return t("Removed the task");
  return changedText(allFields(entry).filter(key => key !== "path"));
}

function choiceEvent(entry, options) {
  const summary = String(entry.summary || ""), [, action, detail] = /^(settled|note-moved):(.*)$/.exec(summary) || [];
  if (entry.type === "created") return t("Created the choice");
  if (entry.type === "deleted") return t("Deleted");
  if (entry.type === "restored") return t("Restored");
  if (action === "settled") return t("Picked “{name}”", { name: options.find(o => o.id === detail)?.label || t("Option removed") });
  if (action === "note-moved") return t("Its note moved to {path}", { path: detail });
  if (summary === "archived") return t("Archived");
  if (summary === "unarchived") return t("Unarchived");
  return changedText(summary.split(", ").filter(key => key !== "id" && key !== "status"));
}

function histSec(w, lbl, rows) {
  const d = u.el(w, "details", "ob-sec"), bx = (u.el(d, "summary", "ob-sub", lbl), u.el(d, "div", "ob-act"));
  let ld = false;
  d.addEventListener("toggle", () => {
    if (!d.open || ld) return;
    ld = true;
    void Promise.resolve(typeof rows === "function" ? rows() : rows).then(rs => {
      if (!bx.isConnected) return;
      bx.replaceChildren();
      if (!rs.length) { u.el(bx, "p", "ob-empty", "No recorded activity yet."); return; }
      for (const e of rs.slice(0, 40)) {
        const r = u.el(bx, "div", "ob-act-r");
        u.el(r, "span", "ob-act-t").textContent = e.text;
        u.el(r, "time", "ob-act-m").textContent = kit.relativeTime(Date.parse(e.at));
      }
    }).catch(() => {});
  });
}

function mdBox(app, p, val, ph, sp, own, dis = false) {
  const w = u.el(p, "div", "ob-md"), bar = u.el(w, "div", "ob-md-bar");
  const ta = Object.assign(u.el(w, "textarea", "ob-md-in"), { value: val, rows: 4, placeholder: t(ph), disabled: dis });
  const pv = Object.assign(u.el(w, "div", "ob-md-pv"), { hidden: true });
  const preview = () => { pv.replaceChildren(); u.renderMarkdown(app, pv, ta.value, sp, own); };
  kit.segmented(bar, {
    label: t("Preview"), value: "write", options: [{ id: "write", label: t("Write") }, { id: "preview", label: t("Preview") }],
    onChange: m => {
      ta.hidden = m === "preview";
      pv.hidden = !ta.hidden;
      if (ta.hidden) preview();
    },
  });
  return {
    el: ta,
    get value() { return ta.value; },
    set value(next) { ta.value = next; if (!pv.hidden) preview(); },
  };
}

function relBlock(p, title, items, { onAdd, onOpen, onRemove, check, w = true } = {}) {
  if (!items.length && !onAdd) return;
  const sec = u.el(p, "section", "ob-sec"), h = u.el(sec, "div", "ob-hd");
  u.el(h, "h4", "ob-sub", title);
  if (items.length) u.el(h, "span", "orbit-ui-count", String(items.length));
  kit.el(h, "span", "orbit-ui-spacer");
  if (onAdd) kit.iconButton(h, { icon: "plus", label: t(title), size: "small", onClick: onAdd });
  for (const it of items) {
    const r = u.el(sec, "div", "ob-rel");
    if (check) {
      const cb = Object.assign(u.inp(r, "checkbox", it.checked), { disabled: !w });
      cb.addEventListener("change", () => check(it));
      }
    u.btn(r, it.label, () => onOpen?.(it.id)).classList.add("ob-rel-b");
    if (it.chip) u.chip(r, it.chip.text, it.chip.tone, true);
    if (onRemove) kit.iconButton(r, { icon: "x", label: t("Remove"), size: "small", onClick: () => onRemove(it.id) });
  }
}

const detailPane = {
  openScopeModal(anc = this.moreBtn, typed = null) {
    const p = this.plugin, ws = p.provider()?.workspace, box = {};
    let saved = false;
    const listed = text => [...new Set(text.split("\n").map(x => x.trim().replace(/^\/+|\/+$/g, "")).filter(Boolean))];
    const texts = () => Object.fromEntries(Object.entries(box).map(([k, n]) => [k, n.value]));
    kit.popover(anc || this.contentEl, (root, close) => {
      if (!ws) { u.el(root, "p", "orbit-ui-banner", u.NO_API); return; }
      const fm = u.el(root, "form", "ob-scope-form"), base = { watchedFolders: [...ws.scope.watchedFolders], excludedFolders: [...ws.scope.excludedFolders] };
      for (const [k, l] of [["watchedFolders", "Include folders"], ["excludedFolders", "Exclude folders"]]) {
        box[k] = fld(fm, l, f => Object.assign(u.el(f, "textarea"), { rows: 3, value: typed?.[k] ?? base[k].join("\n") }));
      }
      const sv = Object.assign(u.btn(fm, "Save and scan", null, "primary"), { type: "submit" });
      fm.addEventListener("submit", e => {
        e.preventDefault();
        void this.runTask("Save and scan", async () => {
          const a = p.provider(), patch = {};
          if (!a) throw new Error(u.NO_API);
          for (const [k, n] of Object.entries(box)) {
            const mine = listed(n.value), now = [...a.workspace.scope[k]];
            const next = [...new Set([...now.filter(x => mine.includes(x) || !base[k].includes(x)), ...mine.filter(x => !base[k].includes(x))])];
            if (!u.same(next, now)) patch[k] = next;
          }
          if (Object.keys(patch).length) await a.request({ operation: "scope.set", ...patch });
          saved = true;
          close();
        }, sv);
      });
    }, {
      placement: "bottom-end", width: 280, onClose: reason => {
        const kept = texts();
        if (saved || !ws || reason === "unload" || !Object.entries(kept).some(([k, text]) => !u.same(listed(text), [...ws.scope[k]]))) return;
        this.offerUndo(() => this.openScopeModal(this.moreBtn, kept));
      },
    });
  },

  openDet(tab, detail) {
    const shown = this.detail, again = !detail.draft && detail.id && shown?.kind === detail.kind && shown.id === detail.id;
    if (this.mode !== tab) this.selectTab(tab);
    if (!again) { this.leaveDetail(); this.detail = detail; }
    this.renderDetail(true);
    this.renderData(true);
  },
  openTaskPane(id = null, d = {}, draft = null) { this.openDet("tasks", { kind: "task", id, d, draft }); },
  openChoicePane(id = null, d = {}, draft = null) { this.openDet("choices", { kind: "choice", id, d, draft }); },
  leaveDetail() {
    const draft = this.moved ? null : this.form?.draft();
    if (draft) this.offerUnsaved({ ...this.detail, draft });
    this.form = null;
  },
  offerUndo(reopen) {
    const { plugin } = this;
    offerDraft(this.contentEl, { owner: plugin, authors: ["me"], actor: () => "me", run: undo => plugin.run("Undo", undo), reopen });
  },
  offerUnsaved(detail) { this.offerUndo(() => this.plugin.openUnsaved(detail)); },
  closeDetail() {
    if (!this.detail) return;
    this.leaveDetail();
    this.detail = null; this.detailSig = "";
    if (this.detailOwner) { this.removeChild(this.detailOwner); this.detailOwner = null; }
    if (this.detailEl) { this.detailEl.replaceChildren(); this.detailEl.hidden = true; }
    this.renderData(true);
  },
  dropDetail() { this.form = null; this.closeDetail(); },
  async savePane(form, fieldsOf, write) {
    const { detail } = this;
    let saved = null;
    try {
      const later = await form.save(async sent => {
        if (!sent.title) throw new Error("Enter a title.");
        saved = await u.writeLatest(() => write(sent));
        return saved.id === detail.id ? fieldsOf(saved) : null;
      });
      if (this.form !== form) return;
      form.latestBox?.remove();
      const refocus = saved.id === detail.id ? null : this.focusedField();
      if (saved.id !== detail.id) {
        const keys = Object.keys(later), stored = fieldsOf(saved);
        this.form = null;
        this.detail = { kind: detail.kind, id: saved.id, d: {}, draft: keys.length ? { values: later, base: Object.fromEntries(keys.map(key => [key, stored[key]])) } : null };
      }
      this.showStatus(t("Saved"), "success");
      this.renderDetail(true);
      refocus?.();
      this.renderData(true);
    } catch (error) {
      if (this.form !== form) { const draft = form.draft(); if (draft) this.offerUnsaved({ ...detail, draft }); }
      throw error;
    }
  },
  focusedField() {
    const fields = () => [...this.detailEl.querySelectorAll(".ob-form input, .ob-form textarea, .ob-form select")], held = this.detailEl.ownerDocument.activeElement, at = fields().indexOf(held);
    if (at < 0) return () => {};
    const { selectionStart, selectionEnd } = held;
    return () => {
      const field = fields()[at];
      field?.focus({ preventScroll: true });
      if (Number.isInteger(selectionStart)) field?.setSelectionRange?.(selectionStart, selectionEnd);
    };
  },
  showLatest(form, fm, keys, latest) {
    const text = key => {
      const value = latest[key];
      if (key === "status" || key === "priority") return t(u.tCase(value));
      if (key === "options") return value.map(o => o.label).join(t(", "));
      if (key === "tasks") return value.map(id => u.plainTitle(u.relIdx(this.plugin.snapshot().tasks).byId.get(id))).join(t(", "));
      return Array.isArray(value) ? value.join(t(", ")) : value;
    };
    form.latestBox?.remove();
    const box = form.latestBox = u.el(fm, "div", "ob-late");
    fm.prepend(box);
    u.el(box, "p", "ob-empty", "Latest saved values (your inputs below are not replaced)");
    for (const key of keys) {
      const line = u.el(box, "div", "ob-late-v");
      u.el(line, "strong", "").textContent = u.fieldName(key);
      u.el(line, "span", "").textContent = text(key) || t("Not set");
    }
    u.btn(box, "Replace inputs with latest", () => { box.remove(); form.fill({ ...form.read(), ...Object.fromEntries(keys.map(key => [key, latest[key]])) }); });
  },
  keepUnsaved(text) {
    if (this.form?.sent) return true;
    if (!this.form?.draft(false)) { this.form = null; return false; }
    this.showStatus(t(text));
    return true;
  },
  renderDetail(f = false) {
    if (this.detailEl) {
      this.detailEl.hidden = !this.detail;
      if (this.detail?.kind === "task") this.renderTaskDetail(f);
      else if (this.detail?.kind === "choice") this.renderChoiceDetail(f);
    } },
  detShell(lbl, val, ph, dis, ex = []) {
    if (this.detailOwner) this.removeChild(this.detailOwner);
    this.detailOwner = new Component();
    this.addChild(this.detailOwner);
    this.detailEl.replaceChildren();
    const w = u.el(this.detailEl, "div", "ob-det-in");
    w.addEventListener("keydown", e => { if (e.key !== "Escape" || e.defaultPrevented || composingKey(e)) return; e.stopPropagation(); this.closeDetail(); });
    const h = u.el(w, "div", "ob-hd");
    u.el(h, "span", "ob-sub", lbl);
    kit.el(h, "span", "orbit-ui-spacer");
    for (const [ic, l, fn] of [...ex, ["x", "Close", () => this.closeDetail()]]) kit.iconButton(h, { icon: ic, label: t(l), size: "small", onClick: fn });
    if (val === null) return { w };
    const fm = u.el(w, "div", "ob-form");
    return { fm, rest: u.el(w, "div", "ob-det-rest"), tIn: Object.assign(u.inp(fm, "text", val), { className: "ob-t-in", placeholder: t(ph), disabled: dis }), g: u.el(fm, "div", "ob-props") };
  },
  act(p, l, fn, v = "quiet") { const b = u.btn(p, l, () => void this.runTask(l, fn, b), v); return b; },
  pickLink(w, isT, title, ids, { exclude, max = 20, onApply, onRemove, describe, can = true }) {
    const idx = isT ? u.relIdx(this.plugin.snapshot().tasks) : null;
    relBlock(w, title, ids.map(id => {
      if (!isT) return { id, label: u.noteName(id) };
      const x = idx.byId.get(id);
      return { id, label: x ? u.plainTitle(x) : t("Unavailable task"), chip: x ? statusChip(x) : null };
    }), {
      onOpen: id => (isT ? this.openTaskPane(id) : void this.runTask("Open linked note", () => this.plugin.openNote(id))),
      onRemove: can ? onRemove : null,
      onAdd: can ? () => (isT ? pickTasks(this.app, { tasks: this.plugin.snapshot().tasks, exclude, multiple: true, title: t(title), describe,
        onApply }) : pickNotes(this.app, { exclude, max, onApply })) : null,
    });
  },
  formActs(fm, { saveLbl, dis, extra, arc, onSave, onArch, onDel, titleInput = null }) {
    const a = u.el(fm, "div", "ob-acts");
    const sv = this.act(a, saveLbl, onSave, "primary");
    const syncSave = () => { sv.disabled = Boolean(dis) || Boolean(titleInput && !titleInput.value.trim()); };
    syncSave();
    titleInput?.addEventListener("input", syncSave);
    if (extra) { if (onArch) this.act(a, arc ? "Unarchive" : "Archive", onArch); if (onDel) this.act(a, "Delete", onDel, "danger"); }
    return syncSave;
  },

  renderTaskDetail(force = false) {
    const snap = this.plugin.snapshot(), { id, d = {} } = this.detail;
    if (!snap.available && this.form) return;
    const idx = u.relIdx(snap.tasks), r = id ? idx.byId.get(id) || null : null;
    const sig = id ? JSON.stringify(["t", id, r?.heads, r?.values, snap.canWrite, (idx.childrenByParent.get(id) || []).map(c => c.values.status)]) : JSON.stringify(["n", d, snap.canWrite]);
    if (!force && sig === this.detailSig) return;
    this.detailSig = sig;
    if (id && !r) {
      if (!this.keepUnsaved("Task unavailable. Your inputs are kept.")) kit.empty(this.detShell("Task details", null).w, { icon: "circle-alert", text: t("Task unavailable") });
      return;
    }
    const td = u.isTodo(r), wr = snap.canWrite, ed = wr && !td, v = r ? r.values : { ...u.DEF_TASK, ...d }, stored = taskFields(v, td);
    const shape = JSON.stringify([wr, td, Boolean(v.archived), ed || Boolean(v.cycle), u.hasSourceNote(r)]);
    if (this.form?.shape === shape) { this.form.follow(stored); if (r) this.drawTaskRest(r, snap); return; }
    const refocus = this.form && this.focusedField(), kept = this.form?.draft() || this.detail.draft;
    this.detail.draft = null;
    const ex = [...(u.hasSourceNote(r) ? [["file-text", "Open source", () => void this.runTask("Open source", () => u.openSrc(this.plugin, r))]] : []),
      ...(r ? [["link", "Copy link", () => void this.runTask("Copy link", () => this.copyTaskLink(r))]] : [])];
    const { fm, rest, tIn, g } = this.detShell(r ? "Task details" : d.parentId ? "New subtask" : "New task", v.title, "Task title", !wr, ex);
    const stS = sFld(g, "Status", (td ? u.BOX_STATES : [...STATUSES, "archived"]).map(s => [s, u.tCase(s)]), stored.status, !wr);
    const prS = sFld(g, "Priority", PRIOS, v.priority || "none", !ed);
    const dueF = fld(g, "Due date", f => dateField(f, { value: v.due || "", label: t("Due date"), disabled: !ed, overdue: x => u.isOverdue({ ...v, due: x }) }));
    const pj = fld(g, "Project", f => comboField(f, { value: v.project || "", options: () => this.plugin.projects(), placeholder: t("Choose a project"), label: t("Project"),
      createLabel: "New project “{name}”", disabled: !ed }));
    const project = () => (pj.draft || pj.value).trim();
    const lbF = fld(g, "Labels", f => tokenField(f, { value: v.labels || [], suggestions: () => [...new Set(this.plugin.snapshot().tasks.flatMap(x => x.values.labels || []))],
      label: t("Labels"), disabled: !ed }));
    const cyF = ed || v.cycle ? fld(g, "Cycle", f => frequencyField(f, { value: v.cycle || "", label: t("Cycle"), disabled: !ed })) : null;
    const desc = mdBox(this.app, fm, td ? u.srcMd(r) : v.description || "", "Description", r?.source?.path || "", this.detailOwner, !ed);
    const controls = { status: stS, ...(td ? {} : { priority: prS, due: dueF, labels: lbF, cycle: cyF, description: desc }) };
    let syncSave = () => {};
    const form = this.form = new PaneForm({
      shape, stored,
      read: () => ({ title: tIn.value.trim(), ...(td ? {} : { project: project() }), ...Object.fromEntries(Object.entries(controls).map(([k, c]) => [k, c ? c.value : ""])) }),
      fill: next => {
        if (next.title !== tIn.value.trim()) tIn.value = next.title;
        if (!td && next.project !== project()) pj.value = next.project;
        for (const [k, c] of Object.entries(controls)) put(c, next[k]);
        syncSave();
      },
      accept: () => {
        if (pj.draft) pj.value = project();
        for (const c of [lbF, cyF]) c?.acceptDraft();
      },
      showLatest: (keys, latest) => this.showLatest(form, fm, keys, latest),
    });
    syncSave = this.formActs(fm, {
      saveLbl: r ? "Save" : "Create task", dis: !wr, extra: Boolean(r && ed), arc: v.archived, titleInput: tIn,
      onSave: () => this.savePane(form, x => taskFields(x.values, td), async sent => {
        const api = await this.plugin.readyProvider(true);
        if (!r) return api.workspace.createTask({ ...v, rank: u.firstRank(api.list("task")), ...taskPatch(sent, td) }, newId());
        const cur = api.get("task", r.id);
        if (!cur) throw new Error(u.NO_TASK);
        const mine = form.changes(taskFields(cur.values, td));
        return Object.keys(mine).length ? api.workspace.updateTask(r.id, taskPatch(mine, td), { expectedHeads: cur.heads }) : cur;
      }),
      onArch: () => this.editTask(r, { archived: !v.archived }, "Change status"),
      onDel: typeof this.plugin.provider()?.workspace?.removeTask === "function" ? async () => {
        if (await (await this.plugin.readyProvider(true)).workspace.removeTask(r.id) === false) throw new Error("This task lives in its note. Delete it there.");
        this.dropDetail();
      } : null,
    });
    if (kept) form.restore(kept);
    this.detailRest = rest;
    r ? this.drawTaskRest(r, snap) : tIn.focus();
    refocus?.();
  },
  drawTaskRest(r, snap) {
    const w = this.detailRest, idx = u.relIdx(snap.tasks), td = u.isTodo(r), wr = snap.canWrite, ed = wr && !td;
    w.replaceChildren();
    relBlock(w, "Subtasks", (idx.childrenByParent.get(r.id) || []).map(c => ({ id: c.id, label: u.plainTitle(c), chip: statusChip(c), checked: c.values.status === "done" })), {
      w: wr, onAdd: wr ? () => this.openEditor(null, { parentId: r.id }) : null, onOpen: tid => this.openTaskPane(tid),
      onRemove: ed ? tid => void this.runTask("Subtasks", () => u.modRel(this.plugin, false, "parent", r.id, tid)) : null,
      check: it => void this.runTask("Toggle task", async () => {
        const api = await this.plugin.readyProvider(true);
        await u.writeLatest(async () => {
          const cur = api.get("task", it.id);
          if (!cur) throw new Error(u.NO_TASK);
          if ((cur.values.status === "done") === it.checked) await api.workspace.toggleTask(it.id, cur.heads);
        });
      }).then(done => { if (!done && this.detail?.id === r.id) this.drawTaskRest(r, this.plugin.snapshot()); }),
    });
    for (const [ttl, k, ls, can, rev] of [["Blocked by", "blocks", r.values.blockedBy || [], ed, true], ["Related tasks", "related", u.relTasks(snap,
      r), ed && u.holdsRel(r), false]]) {
      this.pickLink(w, true, ttl, ls, {
        can, exclude: [r.id, ...ls], describe: u.pickerReasons(snap.tasks, k, x => (rev ? [x.id, r.id] : [r.id, x.id]), taskItem),
        onApply: ids => void this.runTask(ttl, async () => { for (const x of ids) await u.modRel(this.plugin, true, k, rev ? x : r.id, rev ? r.id : x); }),
        onRemove: tid => void this.runTask(ttl, () => u.modRel(this.plugin, false, k, rev ? tid : r.id, rev ? r.id : tid)),
      });
    }
    const docs = u.docLinks(r);
    this.pickLink(w, false, "Related documents", docs, { can: ed, exclude: [...docs, r.source?.path].filter(Boolean), max: 20 - docs.length,
      onApply: ps => this.editTask(r, ({ links }) => ({ links: [...new Set([...links, ...ps])].slice(0, 20) }), "Link document"),
      onRemove: p => this.editTask(r, ({ links }) => ({ links: links.filter(x => x !== p) }), "Unlink document") });
    histSec(w, "History", async () => (await (this.plugin.provider()?.workspace?.history?.(r.id, 60) || [])).map(l => ({ at: l.at, text: taskEvent(l) })));
  },

  choiceRows() { try { return this.plugin.provider()?.choices?.list?.() || []; } catch { return []; } },
  choiceCount() { return this.choiceRows().filter(c => c && !c.deleted && c.status === "open").length; },
  simpleRow(list, { onOpen, cls = "", ic, tone, title, chips = [], meta = "", at = "" }) {
    const row = u.mkRow(list, onOpen, cls);
    u.ico(kit.cell(row, "mod-icon"), ic, tone);
    const tc = kit.cell(row, "mod-title is-title");
    kit.el(tc, "span", "ob-title", title);
    if (chips.length) { const ms = kit.el(tc, "span", "ob-marks"); for (const [tx, tn, raw] of chips) u.chip(ms, tx, tn, raw); }
    kit.cell(row, "mod-meta", meta);
    u.tCell(row, at);
    return row;
  },

  renderChoices() {
    const api = this.plugin.provider()?.choices;
    if (!api) return kit.empty(this.board, { icon: "scale", text: t("No choices yet.") });
    if (this.quick?.parentNode !== this.board) {
      const qf = this.quick = u.el(this.board, "form", "ob-quick"), qi = Object.assign(u.inp(qf), { placeholder: t("Quick add choice…") });
      const add = u.btn(qf, "New choice", null, "soft");
      add.type = "submit";
      qf.addEventListener("submit", e => {
        e.preventDefault();
        const title = qi.value.trim();
        if (title) void this.runTask("New choice", async () => {
          const c = await this.plugin.provider().choices.create({ title });
          if (qi.value.trim() === title) qi.value = "";
          this.openChoicePane(c.id);
        }, add);
      });
    }
    const sc = this.opt("choiceScope", "choices") || "open", q = u.qText(this.state.filters.query), all = this.choiceRows().filter(c => c && !c.deleted);
    const sh = all.filter(c => (sc === "all" || c.status === sc) && (!q || `${c.title} ${c.context} ${c.rationale}`.toLocaleLowerCase().includes(q))), nm = u.collator();
    sh.sort(this.sortFor("choices") === "title" ? (a, b) => nm.compare(a.title || "", b.title || "") : (a, b) => Date.parse(b.updatedAt
      || b.createdAt || 0) - Date.parse(a.updatedAt || a.createdAt || 0));
    if (!sh.length) return kit.empty(this.board, { icon: "scale", text: t(all.length ? "No choices match these filters." : "No choices yet.") });
    const list = u.mkList(this.board, "20px minmax(0,1fr) 112px 76px", this.opt("density", "choices") === "compact");
    for (const c of sh) {
      const tn = CTONE[c.status] || "accent";
      this.simpleRow(list, {
        onOpen: () => this.openChoicePane(c.id), cls: this.detail?.kind === "choice" && this.detail.id === c.id ? "is-selected" : "",
        ic: c.status === "settled" ? "circle-check" : c.status === "archived" ? "archive" : "scale", tone: tn, title: u.fr(c.title) || t("Untitled choice"),
        chips: [[CHOICE_STATES[c.status] || CHOICE_STATES.open, CTONE[c.status] || "gray"], ...(PRIORITY_TONES[c.priority] ? [[u.tCase(c.priority), PRIORITY_TONES[c.priority]]] : [])],
        meta: c.revisitAt ? t("Revisit {date}", { date: u.dueLabel(c.revisitAt) }) : "", at: c.updatedAt || c.createdAt,
      }).dataset.choiceId = c.id;
    }
  },

  renderChoiceDetail(force = false) {
    const api = this.plugin.provider()?.choices, { id } = this.detail, c = id && api ? api.get(id) : null;
    if (!api && this.form) return;
    const sig = id ? JSON.stringify(["c", id, c]) : "c:n";
    if (!force && sig === this.detailSig) return;
    this.detailSig = sig;
    if (!api || (id && !c)) {
      if (!this.keepUnsaved("Choice unavailable. Your inputs are kept.")) kit.empty(this.detShell(c ? "Choices" : "New choice", null).w, {
        icon: api ? "circle-alert" : "scale", text: t(api ? "Choice unavailable" : "No choices yet.") });
      return;
    }
    const stored = choiceFields(c || NEW_CHOICE), shape = JSON.stringify([Boolean(c), c?.status === "archived"]);
    if (this.form?.shape === shape) { this.form.follow(stored); if (c) this.drawChoiceRest(c); return; }
    const refocus = this.form && this.focusedField(), kept = this.form?.draft() || this.detail.draft;
    this.detail.draft = null;
    const { fm, rest, tIn, g } = this.detShell(c ? "Choices" : "New choice", stored.title, "Title", false), prS = sFld(g, "Priority", PRIOS, stored.priority);
    let { options, tasks, notes } = stored;
    const revF = fld(g, "Revisit date", f => dateField(f, { value: stored.revisitAt, label: t("Revisit date") }));
    const ctx = mdBox(this.app, fm, stored.context, "Context", "", this.detailOwner);
    const os = u.el(fm, "div", "ob-sec"), ol = (u.el(os, "h4", "ob-sub", "Options"), u.el(os, "div", "ob-opts"));
    const current = () => { const now = this.plugin.provider()?.choices?.get(id); if (!now) throw new Error("This choice is no longer available."); return now; };
    const write = async extra => {
      const cur = current(), mine = choicePatch(form.changes(choiceFields(cur))), patch = extra ? extra(cur, mine) : mine;
      return Object.keys(patch).length ? this.plugin.provider().choices.update(id, patch, { expected: cur }) : cur;
    };
    const drawOpts = () => {
      const chosenId = c ? this.plugin.provider()?.choices?.get(id)?.chosenId : "";
      ol.replaceChildren();
      if (!options.length) u.el(ol, "p", "ob-empty", "No options yet.");
      for (const o of options) {
        const ch = chosenId === o.id, cd = u.el(ol, "div", `ob-opt${ch ? " is-chosen" : ""}`), hd = u.el(cd, "div", "ob-hd");
        u.el(hd, "strong", "").textContent = o.label; kit.el(hd, "span", "orbit-ui-spacer");
        if (c) this.act(hd, ch ? "Chosen" : "Pick option", () => this.savePane(form, choiceFields, () => write((cur, mine) => {
          if (cur.chosenId !== chosenId) throw new Error("Another option was picked meanwhile. Look at it, then pick again.");
          return { ...mine, chosenId: o.id, status: "settled", summary: `settled:${o.id}` };
        })), ch ? "primary" : "quiet");
        kit.iconButton(hd, { icon: "x", label: t("Remove"), size: "small", onClick: () => { options = options.filter(x => x.id !== o.id); drawOpts(); } });
        for (const [k, l] of [["pros", "Pros"], ["cons", "Cons"]]) if (o[k]) u.el(cd, "div", "ob-empty").textContent = `${t(l)}: ${o[k]}`;
      }
    };
    const ar = u.el(os, "div", "ob-opt-add"), typed = ["Option label", "Pros", "Cons"].map(p => Object.assign(u.inp(ar), { placeholder: t(p) }));
    const addTyped = () => {
      const [label, pros, cons] = typed.map(n => n.value.trim());
      if (!label) return;
      options = [...options, { id: newId(), label, pros, cons }];
      for (const n of typed) n.value = "";
      drawOpts();
    };
    u.btn(ar, "Add option", addTyped, "soft");
    const rat = fld(fm, "Rationale", f => Object.assign(u.el(f, "textarea", "ob-md-in"), { rows: 2, value: stored.rationale }));
    const lb = u.el(fm, "div", ""), drawLinks = () => {
      lb.replaceChildren();
      this.pickLink(lb, true, "Linked tasks", tasks, { exclude: tasks, onApply: ids => { tasks = [...new Set([...tasks, ...ids])]; drawLinks(); },
        onRemove: tid => { tasks = tasks.filter(x => x !== tid); drawLinks(); } });
      this.pickLink(lb, false, "Linked notes", notes, { exclude: notes, onApply: ps => { notes = [...new Set([...notes, ...ps])]; drawLinks(); },
        onRemove: p => { notes = notes.filter(x => x !== p); drawLinks(); } });
    };
    let syncSave = () => {};
    const form = this.form = new PaneForm({
      shape, stored,
      read: () => ({ title: tIn.value.trim(), priority: prS.value, revisitAt: revF.value, context: ctx.value, options, rationale: rat.value.trim(), tasks, notes }),
      fill: next => {
        if (next.title !== tIn.value.trim()) tIn.value = next.title;
        if (next.rationale !== rat.value.trim()) rat.value = next.rationale;
        for (const [k, n] of [["priority", prS], ["revisitAt", revF], ["context", ctx]]) put(n, next[k]);
        ({ options, tasks, notes } = next);
        drawOpts();
        drawLinks();
        syncSave();
      },
      accept: addTyped,
      showLatest: (keys, latest) => this.showLatest(form, fm, keys, latest),
    });
    drawOpts();
    drawLinks();
    syncSave = this.formActs(fm, {
      saveLbl: c ? "Save" : "New choice", extra: Boolean(c), arc: c?.status === "archived", titleInput: tIn,
      onSave: () => this.savePane(form, choiceFields, sent => (c ? write() : api.create(choicePatch(sent)))),
      onArch: async () => { await api.archive(id, c.status !== "archived"); this.renderDetail(true); this.renderData(true); },
      onDel: async () => { await api.remove(id); this.dropDetail(); },
    });
    if (kept) form.restore(kept);
    this.detailRest = rest;
    if (c) this.drawChoiceRest(c);
    refocus?.();
  },
  drawChoiceRest(c) {
    this.detailRest.replaceChildren();
    if (c.history?.length) histSec(this.detailRest, "Timeline", [...c.history].reverse().map(h => ({ at: h.at, text: choiceEvent(h, c.options || []) })));
  },

  reviewRows() {
    try {
      const rs = reviewsApi(this.app)?.list() || [];
      this.plugin.seedReviewSignatures?.(rs);
      return rs;
    } catch {
      return [];
    } },
  reviewCount() { return this.reviewRows().filter(r => r.waiting).length; },
  cleanupReviews() { for (const id of this.reviewTimers || []) clearTimeout(id); this.reviewTimers?.clear(); },
  trackReviewTimer(fn, ms) {
    const s = (this.reviewTimers ||= new Set()), id = setTimeout(() => { s.delete(id); fn(); }, ms);
    s.add(id);
    return id;
    },
  renderReviews() {
    const api = reviewsApi(this.app); this.reviewCards = new Map();
    if (!api) return kit.empty(this.board, { icon: "file-check-2", text: t(u.NO_API) });
    let rows = [];
    try { rows = api.list();
    this.plugin.seedReviewSignatures?.(rows);
    } catch (e) {
      return kit.empty(this.board, { icon: "triangle-alert", text: u.errorText(e) });
      }
    const foc = this.focusReview || "", wOnly = this.opt("waiting", "reviews") !== false, q = u.qText(this.state.filters.query);
    const sh = rows.filter(r => r.path === foc || ((!wOnly || r.waiting) && (!q || `${r.title} ${r.path}`.toLocaleLowerCase().includes(q)))), nm = u.collator();
    const ord = this.sortFor?.("reviews") === "title" ? (a, b) => nm.compare(a.title, b.title) : (a, b) => b.updated - a.updated;
    if (!sh.length) return kit.empty(this.board, { icon: "file-check-2", text: t(rows.length ? "No reviews match these filters." : "No pages are under review.") });
    const list = u.mkList(this.board, "20px minmax(0,1fr) 144px 76px", this.opt("density", "reviews") === "compact", "is-reviews");
    for (const [st, ic, tone] of RGRPS) {
      const its = sh.filter(r => r.state === st && (st !== "approved" || Date.now() - r.updated <= 30 * 86400000 || r.path === foc)).sort(ord);
      if (!its.length) continue;
      const k = `r:${st}`, cl = this.isFolded(k, "reviews", st === "approved" && !its.some(r => r.path === foc));
      const h = kit.group(list, { key: k, title: t(REVIEW_STATES[st].lane), icon: u.ico(list.ownerDocument.createElement("span"), ic, tone),
        count: its.length, open: !cl, onToggle: open => this.setFolded(k, !open, "reviews") });
      for (const r of its) {
        const n = this.simpleRow(h.body, { onOpen: () => void this.runTask("Open document", () => this.plugin.openNote(r.path)), ic, tone,
          title: u.fr(r.title), meta: r.path.split("/").slice(0, -1).filter(Boolean).slice(-2).map(u.fr).join(" › "), at: r.updated });
        Object.assign(n.dataset, { path: r.path, state: r.state }); this.reviewCards.set(r.path, n);
        stateChip(kit.el(n.querySelector(".is-title"), "span", "ob-marks"), r.state);
        if (r.next?.length) reviewSteps(kit.cell(n, "mod-actions"), r, { app: this.app,
          focusKey: `r:${r.path}`, report: (tx, tn) => tx && this.showStatus?.(tx, tn === "error" ? "error" : "success"), onDone: () => { this.flashReview = { path: r.path, until: Date.now() + 5000 }; this.refreshSafely?.(true); } });
      }
    }
    const fl = this.flashReview; this.focusReview = "";
    if (fl && Date.now() > fl.until) this.flashReview = null;
    for (const n of [fl && this.reviewCards.get(fl.path), foc && this.reviewCards.get(foc)].filter(Boolean)) {
      n.classList.add("is-flash");
      this.trackReviewTimer(() => n.classList.remove("is-flash"), 1800);
      }
  },

  renderComments() {
    const api = this.plugin.provider()?.comments, gen = (this.cGen = (this.cGen || 0) + 1);
    const only = text => { this.board.replaceChildren(); kit.empty(this.board, { icon: "message-square", text: t(text) }); };
    if (!api?.threads) return only("No comments yet.");
    void Promise.resolve().then(() => api.threads({ limit: 80 })).then(pg => {
      if (gen !== this.cGen || this.mode !== "comments" || !this.board?.isConnected) return;
      const q = u.qText(this.state.filters.query), ths = (pg?.threads || []).filter(th => !q || `${th.path} ${th.anchor?.quote || ""} ${(th.comments
        || []).map(c => c.body).join(" ")}`.toLocaleLowerCase().includes(q));
      if (!ths.length) return only("No comments yet.");
      this.board.replaceChildren();
      const list = u.mkList(this.board, "20px minmax(0,1fr) 144px 76px", this.opt("density", "comments") === "compact");
      for (const th of ths) {
        const lst = (th.comments || []).at(-1);
        this.simpleRow(list, { onOpen: () => void this.runTask("Open document", () => api.reveal({ topicId: th.id, commentId: lst?.id })),
          ic: "message-square", tone: th.state === "resolved" ? "green" : "accent", title: u.fr(lst?.body || th.anchor?.quote || th.path),
          meta: u.fr(String(th.path || "").replace(/\.md$/i, "")), at: lst?.createdAt || "" });
      }
    }).catch(error => {
      this.plugin.logger?.error?.("board.comments-failed", error);
      if (gen === this.cGen && this.mode === "comments" && this.board?.isConnected) only("Could not load.");
    });
  },
};

module.exports = { detailPane };
