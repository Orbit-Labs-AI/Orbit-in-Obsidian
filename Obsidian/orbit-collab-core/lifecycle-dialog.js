"use strict";

const { Modal } = require("obsidian");
const { t } = require("../orbit-core/runtime/i18n");
const kit = require("./ui-kit");
const { chip } = require("../orbit-core/ui/controls");
const { sentinel, nextCount } = require("./windowed-list");
const { _ } = require("./lifecycle-ops");

const COLS = "auto minmax(0, 1fr) var(--orbit-lifecycle-people, auto) var(--orbit-lifecycle-choice, auto)";
const CATEGORY_ORDER = Object.freeze(["tasks", "chain", "decisions", "reviews", "comments", "mentions", "notifications", "reminders", "attachments", "background"]);
const CAT = {
  tasks: ["Tasks", "square-check"], chain: ["Follows the items below it", "git-branch"], decisions: ["Decisions", "vote"], reviews: ["Reviews", "eye"],
  comments: ["Comment threads", "message-square"], mentions: ["Mentions", "at-sign"], notifications: ["Notifications and to-dos", "bell"],
  reminders: ["Reminders", "alarm-clock"], attachments: ["Attachments", "paperclip"], background: ["History and background records", "history"],
  shared: ["Still linked to other documents", "link"], links: ["Links from other notes", "link-2"], pages: ["Pages", "file-text"],
};
const CH = { keep: ["Keep", "shield-check", "green"], archive: ["Archive", "archive", "blue"], delete: ["Delete", "trash-2", "red"] };
const TST = { backlog: "Backlog", todo: "To do", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled" };
const RST = {
  decision: { draft: ["Draft", "gray"], open: ["Voting", "yellow"], closed: ["Closed", "gray"] },
  review: {
    requested: ["Waiting for review", "yellow"], "changes-requested": ["Changes requested", "orange"],
    approved: ["Approved", "green"], revised: ["Revised", "blue"], pending: ["Waiting for review", "yellow"],
  },
  comment: { open: ["Open thread", "teal"], resolved: ["Resolved", "gray"] }, mention: { "": ["Mention", "pink"] },
};
const KCAT = { task: "tasks", decision: "decisions", comment: "comments", mention: "mentions", review: "reviews" };
const esc = v => (globalThis.CSS?.escape ? CSS.escape(String(v)) : String(v).replace(/["\\]/g, "\\$&"));
const tag = (p, text, tone, icon, ex) => chip(p, { text, tone, icon, size: "s", ...ex });
const btn = (p, o, act) => { const b = kit.button(p, o); b.dataset.action = act; return b; };

function reasonText(i) {
  if (i.locked) return t("Kept: only {person} may change it", { person: "@" + (i.incharge || "?") });
  if (i.reason === "home") return t(i.kind === "mention" ? "Written in this document; Keep turns it into a task first" : "Lives in this document and goes with it");
  if (i.reason === "chain") return i.via.length ? t("Follows {titles}", { titles: i.via.slice(0, 3).map(e => e.title || e.key).join(t(", ")) }) : t("Follows the items it leads to");
  return i.before > 1 ? t("Linked to {count} documents; none stays", { count: i.before }) : t("Linked only to this document");
}

function choicesFor(a, i) {
  const o = [];
  if (i.may.keep || i.may.rescue) o.push("keep");
  if (i.may.archive !== false) o.push("archive");
  if (a === "delete" && i.may.delete) o.push("delete");
  return o;
}

function markOf(p, i) {
  if (i.kind === "task") { const s = TST[i.status] ? i.status : "todo"; return kit.statusIcon(p, s, { label: t(TST[s]) }); }
  const st = RST[i.kind], [tx, tn] = st?.[i.status] || st?.[""] || [CAT[i.category]?.[0] || i.kind, "gray"];
  return tag(p, t(tx), tn);
}

class DModal extends Modal {
  constructor(app, title, onO, onC) { super(app); Object.assign(this, { title, onO, onC, ends: [] }); }
  onOpen() {
    this.modalEl.addClass("orbit-ui-modal", "orbit-identity-dialog", "orbit-lifecycle-dialog", "mod-wide");
    this.titleEl.setText(this.title);
    this.titleEl.id ||= "orbit-lifecycle-" + Math.random().toString(36).slice(2, 10);
    this.modalEl.setAttribute("role", "dialog"); this.modalEl.setAttribute("aria-modal", "true"); this.modalEl.setAttribute("aria-labelledby", this.titleEl.id);
    this.onO(this);
  }
  onClose() { this.ends.splice(0).forEach(e => e.disconnect()); this.contentEl.empty(); this.onC(); }
}

function addRows(m, p, ls, draw, cols = COLS, more = null) {
  const el = kit.rows(p, { cols, long: ls.length > 30 });
  let n = 0;
  const end = sentinel(p, {
    root: m.contentEl,
    more: () => { const nx = nextCount(n, ls.length); for (; n < nx; n++) draw(el, ls[n]); end.update(ls.length - n); more?.(); },
    label: left => t("Show {count} more", { count: left }),
  });
  for (const f = nextCount(0, ls.length); n < f; n++) draw(el, ls[n]);
  end.update(ls.length - n);
  m.ends.push(end);
}

function drawRow(el, { key, mark, title, people, end, meta, svc }) {
  const row = kit.row(el);
  if (key) row.dataset.key = key;
  mark(kit.cell(row, "mod-icon"));
  kit.cell(row, "mod-title", title).setAttribute("title", title);
  if (people !== undefined) {
    const p = kit.cell(row, "mod-chips");
    p.dataset.cell = "people";
    for (const l of people.slice(0, 3)) {
      try { svc.plugin.api?.renderPerson?.(p, l, { size: "s" }); } catch { kit.el(p, "span", "", "@" + l); }
    }
    if (people.length > 3) kit.el(p, "span", "orbit-ui-meta", "+" + (people.length - 3));
  }
  if (end) { const c = kit.cell(row, "mod-chips mod-end"); c.dataset.cell = "choice"; end(c); }
  const d = kit.cell(row, "mod-detail"), ln = kit.el(d, "div", "orbit-ui-meta"), ps = (meta || []).filter(Boolean);
  ps.forEach(x => kit.el(ln, "span", "", x));
  if (ps.length) d.setAttribute("title", ps.join(" · "));
}

function openShell(app, title, fb, { dialog, okOpts, onConfirm, leftBtns, render }) {
  return new Promise(res => {
    let done = false;
    const fin = v => { if (!done) { done = true; res(v); } };
    new DModal(app, title, m => {
      if (dialog) m.modalEl.dataset.dialog = dialog;
      const c = m.contentEl, head = c.createDiv({ cls: "orbit-lifecycle-head" });
      const body = c.createDiv({ cls: "orbit-lifecycle-body" }), ft = c.createDiv({ cls: "orbit-ui-modal-footer" });
      leftBtns?.(ft);
      ft.createDiv({ cls: "orbit-ui-spacer" });
      btn(ft, { label: t("Cancel"), variant: "quiet", onClick: () => m.close() }, "cancel");
      const ok = btn(ft, okOpts, "apply"), go = () => { void onConfirm(m, fin); };
      ok.addEventListener("click", go);
      c.addEventListener("keydown", e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); go(); } });
      void Promise.resolve().then(() => ok.focus());
      render(m, head, body);
    }, () => fin(fb)).open();
  });
}

const mkHero = (p, live = false) => {
  const b = p.createDiv({ cls: "orbit-ui-modal-hero" });
  b.dataset.section = "summary";
  if (live) b.setAttribute("aria-live", "polite");
  return kit.el(b, "div", "orbit-ui-meta");
};

const mkGrp = (p, key, count, open = true) => {
  const [lbl, icon] = CAT[key] || [key, "circle"], g = kit.group(p, { key, title: t(lbl), icon, count, open });
  g.el.classList.add("mod-sticky", "orbit-identity-lifecycle-group");
  return { g, lbl };
};

function openImpactDialog(svc, { action, paths, impact, mode = "impact" }) {
  const setl = mode === "settle", ch = new Map(), del = action === "delete";
  impact.items.forEach(i => { if (!i.fixed) ch.set(i.key, i.choice); });
  impact.attachments.collected.forEach(a => ch.set("attachment:" + a.key, a.choice));
  if (setl && !impact.items.length && !impact.documents.length) return Promise.resolve(null);
  let cur = impact, tm = null, pend = null, seq = 0, draw = () => {};
  const subj = paths.length === 1 ? _.stem(paths[0]) : t("{count} documents", { count: cur.documents.length });
  const title = setl ? t("Items whose documents are gone") : t(del ? "Delete {name}" : "Archive {name}", { name: subj });
  const pick = i => (i.fixed ? (i.locked ? "keep" : "archive") : ch.get(i.key) || i.choice);
  const attV = a => ch.get("attachment:" + a.key) || a.choice;
  const runPlan = () => {
    const id = ++seq, c = new Map(ch);
    const fn = typeof svc.replanImpact === "function"
      ? svc.replanImpact(impact, { action, paths, choices: c, mode })
      : setl ? svc.settleImpact(c) : svc.impact({ action, paths, choices: c });
    const p = Promise.resolve(fn).then(v => { if (id === seq) { cur = v; draw(); } }).catch(() => {}).finally(() => { if (pend === p) pend = null; });
    return (pend = p);
  };
  const replan = () => { clearTimeout(tm); tm = setTimeout(() => { tm = null; void runPlan(); }, 120); };
  const setAll = (ls, v, att) => {
    for (const e of ls) if (att ? (v !== "delete" || del) : (!e.fixed && choicesFor(action, e).includes(v))) ch.set(att ? "attachment:" + e.key : e.key, v);
    draw(); replan();
  };
  return openShell(svc.app, title, null, {
    okOpts: { label: setl ? t("Apply") : t(del ? "Delete" : "Archive"), icon: del ? "trash-2" : "archive", variant: del ? "primary danger" : "primary" },
    leftBtns: ft => {
      const bulk = [["keep", "Keep all", "shield-check"], ["archive", "Archive all", "archive"], ...(del ? [["delete", "Delete all", "trash-2"]] : [])];
      for (const [v, l, ic] of bulk) {
        btn(ft, { label: t(l), icon: ic, variant: "quiet" }, "all-" + v).addEventListener("click", () => { setAll(cur.items, v, false); setAll(cur.attachments.collected, v, true); });
      }
    },
    onConfirm: async (m, fin) => {
      if (tm) { clearTimeout(tm); tm = null; await runPlan(); } else if (pend) await pend;
      fin(Object.fromEntries(ch)); m.close();
    },
    render: (m, head, body) => {
      const seg = (el, opts, value, label, key, onChange, ex = {}) => {
        const c = kit.segmented(el, { options: opts.map(id => ({ id, label: t(CH[id][0]) })), value, label, onChange, ...ex });
        c.el.dataset.field = ex.quiet ? "group-choice" : "choice";
        c.el.dataset[ex.quiet ? "group" : "key"] = key;
      };
      const fit = () => {
        const r = m.contentEl;
        for (const [k, s] of [["--orbit-lifecycle-people", '[data-cell="people"]'], ["--orbit-lifecycle-choice", '[data-cell="choice"]']]) {
          r.style.removeProperty(k);
          const w = Math.ceil(Math.max(0, ...[...r.querySelectorAll(s)].map(n => n.getBoundingClientRect().width)));
          if (w) r.style.setProperty(k, w + "px");
        }
      };
      const grp = (key, ls, { att = false, open = true, count = ls.length } = {}) => {
        const { g, lbl } = mkGrp(body, key, count, open), pk = att ? ls : ls.filter(i => !i.fixed && choicesFor(action, i).length > 1);
        if (pk.length) {
          const off = att ? (del ? ["keep", "archive", "delete"] : ["keep", "archive"]) : ["keep", "archive", "delete"].filter(v => pk.some(i => choicesFor(action, i).includes(v)));
          const vs = new Set(pk.map(i => (att ? attV(i) : pick(i))));
          kit.el(g.header, "span", "orbit-identity-lifecycle-scope", t("Whole group")).setAttribute("aria-hidden", "true");
          seg(g.header, off, vs.size === 1 ? [...vs][0] : undefined, t("Choice for every item in {group}", { group: t(lbl) }), key, v => setAll(pk, v, att), { quiet: true });
        }
        return g;
      };
      draw = () => {
        const act = m.contentEl.ownerDocument.activeElement;
        const fk = m.contentEl.contains(act) ? act.closest?.("[data-key], [data-group]")?.dataset : null, fid = act?.dataset?.id || "";
        m.ends.splice(0).forEach(e => e.disconnect()); head.empty(); body.empty();
        const ic = { keep: 0, archive: 0, delete: 0 }, ac = { keep: 0, archive: 0, delete: 0 };
        cur.items.forEach(i => ic[pick(i)]++); cur.attachments.collected.forEach(a => ac[attV(a)]++);
        const ln = mkHero(head, true), sum = (tx, tn, icn, f) => { tag(ln, tx, tn, icn).dataset.summary = f; };
        if (setl) sum(t("Nothing moves"), "gray", "info", "documents");
        else sum(t(del ? "Delete {count} document(s)" : "Archive {count} document(s)", { count: cur.documents.length }), del ? "red" : "blue", del ? "trash-2" : "archive", "documents");
        for (const v of ["keep", "archive", "delete"]) if (ic[v]) sum(t(v === "keep" ? "Keep {count}" : v === "archive" ? "Archive {count}" : "Delete {count}", { count: ic[v] }), CH[v][2], CH[v][1], v);
        if (cur.shared.length) sum(t("{count} stay linked elsewhere, each one document fewer", { count: cur.shared.length }), "gray", "link", "shared");
        if (cur.links.length) sum(t(del ? "{count} link(s) show Deleted" : "{count} link(s) show Archive", { count: cur.links.length }), del ? "red" : "gray", "link-2", "links");
        if (cur.attachments.collected.length) sum(t("Attachments: keep {keep} · archive {archive} · delete {delete}", ac), "gray", "paperclip", "attachments");
        sum(t("Restorable"), "green", "rotate-ccw", "restore");
        const byC = new Map();
        cur.items.forEach(i => _.push(byC, i.category, i));
        const rows = (key, ls, fn, o) => { if (ls.length) addRows(m, grp(key, o?.att || o?.pick ? ls : [], { ...o, count: ls.length }).body, ls, fn, COLS, fit); };
        for (const cat of CATEGORY_ORDER) {
          if (cat === "attachments") {
            rows(cat, cur.attachments.collected, (el, a) => drawRow(el, {
              key: "attachment:" + a.key, title: _.base(a.path), people: [], svc, mark: c => tag(c, t("Attachment"), "gray", "paperclip"),
              meta: [a.path, t("Used only by {names}", { names: a.users.map(_.stem).join(t(", ")) })],
              end: c => seg(c, del ? ["keep", "archive", "delete"] : ["keep", "archive"], attV(a), _.base(a.path), "attachment:" + a.key, v => { ch.set("attachment:" + a.key, v); replan(); }),
            }), { att: true });
            continue;
          }
          if (cat === "notifications") {
            const n = cur.followers.filter(e => e.kind === "todo" || e.kind === "reminder").length;
            if (n) grp(cat, [], { count: n, open: false }).body.createEl("p", { cls: "orbit-ui-meta", text: t("To-dos and reminders end with their items; a kept item keeps them.") });
          }
          rows(cat, byC.get(cat) || [], (el, i) => drawRow(el, {
            key: i.key, title: i.title || i.id, people: i.people?.length ? i.people : i.owner ? [i.owner] : [], svc, mark: c => markOf(c, i),
            meta: [reasonText(i), i.source && i.reason !== "home" ? _.stem(i.source) : "", Object.entries(i.dependents || {}).map(([k, n]) => `${n} ${k}`).join(" · ")],
            end: c => {
              const opts = choicesFor(action, i);
              if (i.fixed || opts.length < 2) {
                const tx = i.locked ? t("Kept") : i.reason === "home" ? t("Goes with the document") : t(CH[i.choice]?.[0] || "Archive");
                tag(c, tx, i.locked ? "gray" : "blue", undefined, { title: reasonText(i) });
              } else seg(c, opts, i.kept && !ch.has(i.key) ? "keep" : pick(i), i.title || i.id, i.key, v => { ch.set(i.key, v); replan(); });
            },
          }), { pick: true });
        }
        rows("shared", cur.shared, (el, i) => drawRow(el, {
          key: i.key, title: i.title || i.id, people: i.people?.length ? i.people : i.owner ? [i.owner] : [], svc, mark: c => markOf(c, { ...i, status: i.status || "" }),
          end: c => tag(c, t("{before} → {after} documents", { before: i.before, after: i.after }), "gray", "link"),
          meta: [t(del ? "Its link to this document shows Deleted" : "Its link to this document shows Archive")],
        }));
        rows("links", cur.links, (el, l) => drawRow(el, {
          title: _.stem(l.from), people: [], svc, mark: c => tag(c, t("Note"), "gray", "file-text"),
          end: c => tag(c, t(del ? "Deleted" : "Archive"), del ? "red" : "gray"), meta: [t("links {name}", { name: _.stem(l.to) })],
        }), { open: false });
        const bg = cur.followers.filter(e => e.category === "background").length;
        if (bg) grp("background", [], { count: bg, open: false }).body.createEl("p", { cls: "orbit-ui-meta", text: t("History, logs and diagnostics keep their retention; nothing in them is deleted.") });
        fit();
        if (fk) {
          const h = m.contentEl.querySelector(fk.group ? `[data-group="${esc(fk.group)}"]` : `[data-key="${esc(fk.key)}"]`);
          (h?.querySelector?.(fid ? `[data-id="${esc(fid)}"]` : "button") || h?.querySelector?.("button"))?.focus?.({ preventScroll: true });
        }
      };
      draw();
    },
  });
}

function openRestoreDialog(svc, { path, plan }) {
  const ops = svc.operations().filter(o => (plan?.operations || []).includes(o.id)), moves = _.A(plan?.moves);
  const raw = Array.isArray(plan?.items) ? plan.items : ops.flatMap(o => o.items.filter(i => i.choice === "archive" || i.choice === "delete"));
  const atts = Array.isArray(plan?.attachments) ? plan.attachments : ops.flatMap(o => o.attachments.filter(a => a.done && a.choice === "archive" && a.to));
  const byK = new Map(), seen = new Set();
  for (const i of raw) {
    const k = i.kind + ":" + i.id;
    if (seen.has(k)) continue;
    seen.add(k);
    const r = _.safe(() => (["task", "decision", "comment"].includes(i.kind) ? svc.plugin.api?.get?.(i.kind, i.id) : svc.plugin.workspaceService?.get?.(i.id)), null), v = r?.values || {};
    _.push(byK, i.kind, {
      kind: i.kind, id: i.id, title: _.cut(i.kind === "comment" ? v.text : v.title) || t(CAT[KCAT[i.kind]]?.[0] || "Item"),
      status: i.kind === "task" ? v.status || "todo" : v.status || (i.kind === "comment" ? (v.resolved ? "resolved" : "open") : ""), owner: v.owner || "",
    });
  }
  return openShell(svc.app, t("Restore {name}", { name: _.stem(path) || _.base(path) || path }), false, {
    dialog: "restore",
    okOpts: { label: t("Restore {count} page(s) with what went with them", { count: moves.length }), icon: "archive-restore", variant: "primary" },
    onConfirm: (m, fin) => { fin(true); m.close(); },
    render: (m, head, body) => {
      const ln = mkHero(head);
      tag(ln, t("{count} page(s) come back", { count: moves.length }), "green", "archive-restore");
      for (const [k, l] of byK) tag(ln, `${l.length} ${t(CAT[KCAT[k]]?.[0] || k)}`, "gray", CAT[KCAT[k]]?.[1] || "circle");
      if (atts.length) tag(ln, t("{count} attachment(s)", { count: atts.length }), "gray", "paperclip");
      const addG = (k, ls, draw) => { if (ls.length) addRows(m, mkGrp(body, k, ls.length).g.body, ls, draw, "auto minmax(0, 1fr)"); };
      addG("pages", moves, (el, x) => drawRow(el, {
        title: _.stem(x.to) || _.base(x.to), mark: n => tag(n, t("Page"), "green", "file-text"),
        meta: [t("Back to {path}", { path: x.to }), t("now in {path}", { path: x.from })],
      }));
      for (const cat of CATEGORY_ORDER) {
        const k = Object.keys(KCAT).find(x => KCAT[x] === cat), l = k ? byK.get(k) : null;
        if (l?.length) addG(cat, l, (el, i) => drawRow(el, { title: i.title, mark: n => markOf(n, { ...i, category: cat }), meta: [i.owner ? "@" + i.owner : "", t("Comes back with its page")] }));
      }
      addG("attachments", atts, (el, a) => drawRow(el, {
        title: _.base(a.path), mark: n => tag(n, t("Attachment"), "gray", "paperclip"),
        meta: [t("Back to {path}", { path: a.path }), t("now in {path}", { path: a.to })],
      }));
    },
  });
}

module.exports = { openImpactDialog, openRestoreDialog, reasonText, choicesFor, CATEGORY_ORDER };
