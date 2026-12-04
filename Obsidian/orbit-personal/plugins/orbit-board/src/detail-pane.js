"use strict";

const { Component } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { dateField } = require("../../../../orbit-core/ui/date-picker");
const { pickTasks, pickNotes, taskItem, statusChip, tokenField, frequencyField, PRIORITY_TONES
} = require("../../../../orbit-core/ui/pickers");
const { reviewsApi, reviewSteps, stateChip, REVIEW_STATES } = require("../../../../orbit-core/ui/trajectory");
const { STATUSES, newId } = require("../../../core/constants");
const u = require("./ui");

const PRIOS = ["none", "urgent", "high", "medium", "low"].map(p => [p, u.tCase(p)]);
const CTONE = { open: "accent", settled: "green", archived: "gray" };
const RGRPS = [["pending", "eye", "accent"], ["revised", "file-check-2", "blue"], ["changes-requested", "pencil-line", "orange"], ["approved", "circle-check", "green"]];
const fld = (g, l, fn) => { const f = u.el(g, "label", "orbit-ui-field"); u.el(f, "span", "orbit-ui-field-label", l); return fn(f); };
const sFld = (g, l, opts, val, dis = false) => fld(g, l, f => Object.assign(u.sel(f, opts, val), { disabled: dis }));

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
  kit.segmented(bar, {
    label: t("Preview"), value: "write", options: [{ id: "write", label: t("Write") }, { id: "preview", label: t("Preview") }],
    onChange: m => {
      ta.hidden = m === "preview";
      pv.hidden = !ta.hidden;
      if (ta.hidden) {
        pv.replaceChildren();
        u.renderMarkdown(app, pv, ta.value, sp, own);
      } },
  });
  return () => ta.value;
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
  openScopeModal(anc = this.moreBtn) {
    const p = this.plugin;
    kit.popover(anc || this.contentEl, box => {
      const ws = p.provider()?.workspace;
      if (!ws) { u.el(box, "p", "orbit-ui-banner", u.NO_API); return; }
      const fm = u.el(box, "form", "ob-form"), lns = n => n.value.split("\n").map(x => x.trim().replace(/^\/+|\/+$/g, "")).filter(Boolean);
      const bx = (l, vs) => fld(fm, l, f => Object.assign(u.el(f, "textarea"), { rows: 3, value: vs.join("\n") }));
      const inc = bx("Include folders", ws.scope.watchedFolders.includes("") ? [] : ws.scope.watchedFolders), exc = bx("Exclude folders", ws.scope.excludedFolders);
      const sv = Object.assign(u.btn(fm, "Save and scan", null, "primary"), { type: "submit" });
      fm.addEventListener("submit", e => {
        e.preventDefault();
        void p.run("Save and scan", async () => { const a = p.provider(),
          f = lns(inc); if (!a) throw new Error(u.NO_API); await a.request({ operation: "scope.set", watchedFolders: f.length ? f : [""],
          excludedFolders: lns(exc) }); }, sv);
      });
    }, { placement: "bottom-end", width: 280 });
  },

  openDet(tab, kind, id = null, d = {}) {
    if (this.mode !== tab) this.selectTab(tab);
    this.detail = {
      kind, id, d };
      this.renderDetail(true);
      this.renderData(true);
      },
  openTaskPane(id = null, d = {}) { this.openDet("tasks", "task", id, d); },
  openChoicePane(id = null, d = {}) { this.openDet("choices", "choice", id, d); },
  closeDetail() {
    if (!this.detail) return;
    this.detail = null; this.detailSig = "";
    if (this.detailOwner) { this.removeChild(this.detailOwner); this.detailOwner = null; }
    if (this.detailEl) { this.detailEl.replaceChildren(); this.detailEl.hidden = true; }
    this.renderData(true);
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
    w.addEventListener("keydown", e => { if (e.key === "Escape") { e.stopPropagation(); this.closeDetail(); } });
    const h = u.el(w, "div", "ob-hd");
    u.el(h, "span", "ob-sub", lbl);
    kit.el(h, "span", "orbit-ui-spacer");
    for (const [ic, l, fn] of [...ex, ["x", "Close", () => this.closeDetail()]]) kit.iconButton(h, { icon: ic, label: t(l), size: "small", onClick: fn });
    if (val === null) return { w };
    const fm = u.el(w, "div", "ob-form");
    return { w, fm, tIn: Object.assign(u.inp(fm, "text", val), { className: "ob-t-in", placeholder: t(ph), disabled: dis }), g: u.el(fm, "div", "ob-props") };
  },
  act(p, l, fn, v = "quiet") { return u.btn(p, l, () => void this.runTask(l, fn), v); },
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
  },

  renderTaskDetail(force = false) {
    const snap = this.plugin.snapshot(), { id, d = {} } = this.detail, idx = u.relIdx(snap.tasks), r = id ? idx.byId.get(id) || null : null;
    const sig = id ? JSON.stringify(["t", id, r?.heads, r?.values, snap.canWrite, (idx.childrenByParent.get(id) || []).map(c => c.values.status)]) : `n:${JSON.stringify(d)}`;
    if (!force && sig === this.detailSig) return;
    this.detailSig = sig;
    if (id && !r) { kit.empty(this.detShell("Task details", null).w, { icon: "circle-alert", text: t("Task unavailable") }); return; }
    const td = u.isTodo(r), wr = snap.canWrite, ed = wr && !td, v = r ? r.values : { ...u.DEF_TASK, rank: u.firstRank(snap.tasks), ...d };
    const ex = [...(u.hasSourceNote(r) ? [["file-text", "Open source", () => void this.runTask("Open source", () => u.openSrc(this.plugin, r))]] : []),
      ...(r ? [["link", "Copy link", () => void this.runTask("Copy link", () => this.copyTaskLink(r))]] : [])];
    const { w, fm, tIn, g } = this.detShell(r ? "Task details" : d.parentId ? "New subtask" : "New task", v.title, "Task title", !wr, ex);
    const stS = sFld(g, "Status", (td ? ["todo", "done"] : [...STATUSES, "archived"]).map(s => [s, u.tCase(s)]), v.archived && !td ? "archived" : v.status || "todo", !wr);
    const prS = sFld(g, "Priority", PRIOS, v.priority || "none", !ed);
    let due = v.due || "", lbs = [...(v.labels || [])], cyc = v.cycle || "";
    fld(g, "Due date", f => dateField(f, { value: due, label: t("Due date"), disabled: !ed, overdue: x => u.isOverdue({ ...v, due: x }), onChange: x => { due = x; } }));
    const pj = fld(g, "Project", f => Object.assign(u.inp(f, "text", v.project || ""), { disabled: !ed }));
    fld(g, "Labels", f => tokenField(f, { value: lbs, suggestions: () => [...new Set(snap.tasks.flatMap(x => x.values.labels || []))],
      label: t("Labels"), disabled: !ed, onChange: x => { lbs = x; } }));
    if (ed || cyc) fld(g, "Cycle", f => frequencyField(f, { value: cyc, label: t("Cycle"), disabled: !ed, onChange: x => { cyc = x; } }));
    const getDesc = mdBox(this.app, fm, td ? u.srcMd(r) : v.description || "", "Description", r?.source?.path || "", this.detailOwner, !ed);
    this.formActs(fm, {
      saveLbl: r ? "Save" : "Create task", dis: !wr, extra: Boolean(r && ed), arc: v.archived, titleInput: tIn,
      onSave: async () => {
        const title = tIn.value.trim();
        if (!title) throw new Error("Enter a title.");
        const api = await this.plugin.readyProvider(true), arc = stS.value === "archived";
        const patch = td ? {
          title, status: stS.value } : {
            title, description: getDesc(), status: arc ? v.status || "todo" : stS.value, archived: arc, priority: prS.value, due, labels: lbs,
              project: pj.value.trim(), cycle: cyc };
        if (!r) { const c = await api.workspace.createTask({ ...v, ...patch }, newId());
        this.detail = {
          kind: "task", id: c?.id || null, d: {
        } };
        }
        else { const cur = api.get("task", r.id);
        if (!cur) throw new Error(u.NO_TASK);
        await api.workspace.updateTask(r.id, patch, { expectedHeads: cur.heads });
        }
        this.showStatus(t("Saved"), "success");
        this.plugin.notify();
        this.renderDetail(true);
      },
      onArch: () => this.editTask(r, { archived: !v.archived }, "Change status"),
      onDel: typeof this.plugin.provider()?.workspace?.removeTask === "function" ? async () => {
        await (await this.plugin.readyProvider(true)).workspace.removeTask(r.id);
        this.closeDetail();
        this.plugin.notify();
      } : null,
    });
    if (!r) { tIn.focus(); return; }
    relBlock(w, "Subtasks", (idx.childrenByParent.get(r.id) || []).map(c => ({ id: c.id, label: u.plainTitle(c), chip: statusChip(c), checked: c.values.status === "done" })), {
      w: wr, onAdd: wr ? () => this.openEditor(null, { parentId: r.id }) : null, onOpen: tid => this.openTaskPane(tid),
      onRemove: ed ? tid => void this.runTask("Subtasks", () => u.modRel(this.plugin, false, "parent", r.id, tid)) : null,
      check: it => void this.runTask("Toggle task", async () => { const api = await this.plugin.readyProvider(true), cur = api.get("task",
        it.id); if (cur) await api.workspace.toggleTask(it.id, cur.heads); }),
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
      onApply: ps => this.editTask(r, { links: [...docs, ...ps].slice(0, 20) }, "Link document"), onRemove: p => this.editTask(r,
      { links: docs.filter(x => x !== p) }, "Unlink document") });
    histSec(w, "History", async () => (await (this.plugin.provider()?.workspace?.history?.(r.id, 60) || [])).map(l => ({ at: l.at,
      text: l.event === "created" ? t("Created the task") : l.event === "removed" ? t("Removed the task") : t("{fields} changed",
      { fields: Object.keys(l.after || {}).join(", ") || l.event }) })));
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
    const qf = u.el(this.board, "form", "ob-quick"), qi = Object.assign(u.inp(qf), { placeholder: t("Quick add choice…") });
    u.btn(qf, "New choice", null, "soft").type = "submit";
    qf.addEventListener("submit", e => { e.preventDefault(); const title = qi.value.trim(); if (title) void this.runTask("New choice",
      async () => { const c = await api.create({ title }); qi.value = ""; c?.id ? this.openChoicePane(c.id) : this.renderData(true); }); });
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
        chips: [[u.tCase(c.status || "open"), CTONE[c.status] || "gray"], ...(PRIORITY_TONES[c.priority] ? [[u.tCase(c.priority), PRIORITY_TONES[c.priority]]] : [])],
        meta: c.revisitAt ? t("Revisit {date}", { date: u.dueLabel(c.revisitAt) }) : "", at: c.updatedAt || c.createdAt,
      }).dataset.choiceId = c.id;
    }
  },

  renderChoiceDetail(force = false) {
    const api = this.plugin.provider()?.choices, {
      id } = this.detail, c = id && api ? api.get?.(id) || this.choiceRows().find(x => x.id === id) || null : null;
    const sig = id ? JSON.stringify(["c", id, c]) : "c:n";
    if (!force && sig === this.detailSig) return;
    this.detailSig = sig;
    if (!api || (id && !c)) return kit.empty(this.detShell(c ? "Choices" : "New choice", null).w, { icon: api ? "circle-alert" : "scale", text: t(api
      ? "Choice unavailable" : "No choices yet.") });
    const d = c || {
      title: "", context: "", options: [], chosenId: "", rationale: "", status: "open", priority: "none", revisitAt: "", links: {
        tasks: [], notes: [], choices: []
      } };
    const { w, fm, tIn, g } = this.detShell(c ? "Choices" : "New choice", d.title, "Title", false), prS = sFld(g, "Priority", PRIOS, d.priority || "none");
    let rev = d.revisitAt || "", opts = [...(d.options || [])], lTs = [...(d.links?.tasks || [])], lNs = [...(d.links?.notes || [])];
    fld(g, "Revisit date", f => dateField(f, { value: rev, label: t("Revisit date"), onChange: v => { rev = v; } }));
    const getCtx = mdBox(this.app, fm, d.context || "", "Context", "", this.detailOwner);
    const os = u.el(fm, "div", "ob-sec"), ol = (u.el(os, "h4", "ob-sub", "Options"), u.el(os, "div", "ob-opts"));
    const refresh = () => { this.renderDetail(true); this.renderData(true); };
    const drawOpts = () => {
      ol.replaceChildren();
      if (!opts.length) u.el(ol, "p", "ob-empty", "No options yet.");
      for (const o of opts) {
        const ch = d.chosenId === o.id, cd = u.el(ol, "div", `ob-opt${ch ? " is-chosen" : ""}`), hd = u.el(cd, "div", "ob-hd");
        u.el(hd, "strong", "").textContent = o.label; kit.el(hd, "span", "orbit-ui-spacer");
        if (c) this.act(hd, ch ? "Chosen" : "Pick option", async () => {
          await api.update(c.id, {
            title: tIn.value.trim() || c.title,
            context: getCtx(),
            options: opts,
            chosenId: o.id,
            status: "settled",
            rationale: rat.value.trim(),
            priority: prS.value,
            revisitAt: rev,
            links: { tasks: lTs, notes: lNs, choices: d.links?.choices || [] },
            summary: `settled:${o.id}`,
          });
          refresh();
        }, ch ? "primary" : "quiet");
        kit.iconButton(hd, { icon: "x", label: t("Remove"), size: "small", onClick: () => { opts = opts.filter(x => x.id !== o.id); drawOpts(); } });
        for (const [k, l] of [["pros", "Pros"], ["cons", "Cons"]]) if (o[k]) u.el(cd, "div", "ob-empty").textContent = `${t(l)}: ${o[k]}`;
      }
    };
    drawOpts();
    const ar = u.el(os, "div", "ob-opt-add"), [oL, oP, oC] = ["Option label", "Pros", "Cons"].map(p => Object.assign(u.inp(ar), { placeholder: t(p) }));
    u.btn(ar, "Add option", () => { if (!oL.value.trim()) return; opts.push({ id: newId(), label: oL.value.trim(), pros: oP.value.trim(),
      cons: oC.value.trim() }); oL.value = oP.value = oC.value = ""; drawOpts(); }, "soft");
    const rat = fld(fm, "Rationale", f => Object.assign(u.el(f, "textarea", "ob-md-in"), { rows: 2, value: d.rationale || "" }));
    const lb = u.el(fm, "div", ""), drawLinks = () => {
      lb.replaceChildren();
      this.pickLink(lb, true, "Linked tasks", lTs, { exclude: lTs, onApply: ids => { lTs = [...new Set([...lTs, ...ids])]; drawLinks(); },
        onRemove: tid => { lTs = lTs.filter(x => x !== tid); drawLinks(); } });
      this.pickLink(lb, false, "Linked notes", lNs, { exclude: lNs, onApply: ps => { lNs = [...new Set([...lNs, ...ps])]; drawLinks(); },
        onRemove: p => { lNs = lNs.filter(x => x !== p); drawLinks(); } });
    };
    drawLinks();
    this.formActs(fm, {
      saveLbl: c ? "Save" : "New choice", extra: Boolean(c), arc: c?.status === "archived", titleInput: tIn,
      onSave: async () => {
        const title = tIn.value.trim(); if (!title) throw new Error("Enter a title.");
        const patch = {
          title, context: getCtx(), options: opts, rationale: rat.value.trim(), priority: prS.value, revisitAt: rev, links: {
            tasks: lTs, notes: lNs, choices: d.links?.choices || []
          } };
        if (!c) { const cr = await api.create(patch);
        this.detail = {
          kind: "choice", id: cr?.id || null, d: {
        } };
        } else await api.update(c.id, patch);
        this.showStatus(t("Saved"), "success"); refresh();
      },
      onArch: async () => { await api.archive(c.id, c.status !== "archived"); refresh(); },
      onDel: async () => { await api.remove(c.id); this.closeDetail(); },
    });
    if (c?.history?.length) histSec(w, "Timeline", [...c.history].reverse().map(h => ({ at: h.at, text: h.summary || h.type || "" })));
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
    if (!api?.threads) return kit.empty(this.board, { icon: "message-square", text: t("No comments yet.") });
    void Promise.resolve(api.threads({ limit: 80 })).then(pg => {
      if (gen !== this.cGen || this.mode !== "comments" || !this.board?.isConnected) return;
      const q = u.qText(this.state.filters.query), ths = (pg?.threads || []).filter(th => !q || `${th.path} ${th.anchor?.quote || ""} ${(th.comments
        || []).map(c => c.body).join(" ")}`.toLocaleLowerCase().includes(q));
      this.board.replaceChildren();
      if (!ths.length) return kit.empty(this.board, { icon: "message-square", text: t("No comments yet.") });
      const list = u.mkList(this.board, "20px minmax(0,1fr) 144px 76px", this.opt("density", "comments") === "compact");
      for (const th of ths) {
        const lst = (th.comments || []).at(-1);
        this.simpleRow(list, { onOpen: () => void this.runTask("Open document", () => api.reveal({ topicId: th.id, commentId: lst?.id })),
          ic: "message-square", tone: th.state === "resolved" ? "green" : "accent", title: u.fr(lst?.body || th.anchor?.quote || th.path),
          meta: u.fr(String(th.path || "").replace(/\.md$/i, "")), at: lst?.createdAt || "" });
      }
    }).catch(() => {});
  },
};

module.exports = { detailPane };
