"use strict";

const { Modal } = require("obsidian");
const { t } = require("../orbit-core/runtime/i18n");
const kit = require("./ui-kit");
const { chip } = require("../orbit-core/ui/controls");
const { composingKey } = require("../orbit-core/ui/composition");
const { sentinel, nextCount } = require("./windowed-list");
const { CATEGORIES, _ } = require("./reference-providers");

const COLS = "auto minmax(0, 1fr) var(--orbit-lifecycle-people, auto) var(--orbit-lifecycle-choice, auto)";
const CAT = {
  tasks: ["Tasks", "square-check"], chain: ["Follows the items below it", "git-branch"], decisions: ["Decisions", "vote"], reviews: ["Reviews", "eye"],
  comments: ["Comment threads", "message-square"], mentions: ["Mentions", "at-sign"], notifications: ["Notifications and to-dos", "bell"],
  reminders: ["Reminders", "alarm-clock"], attachments: ["Attachments", "paperclip"], background: ["History and background records", "history"],
  shared: ["Still linked to other documents", "link"], links: ["Links from other notes", "link-2"], pages: ["Pages", "file-text"],
};
const CH = { keep: ["Keep", "shield-check", "green"], archive: ["Archive", "archive", "blue"], delete: ["Delete", "trash-2", "red"] };
const ALL_C = Object.keys(CH), ARC_C = ["keep", "archive"];
const TST = { backlog: "Backlog", todo: "To do", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled" };
const RST = {
  decision: { draft: ["Draft", "gray"], open: ["Voting", "yellow"], closed: ["Closed", "gray"] },
  review: {
    requested: ["Waiting for review", "yellow"], "changes-requested": ["Changes requested", "orange"],
    approved: ["Approved", "green"], revised: ["Revised", "blue"], pending: ["Waiting for review", "yellow"],
  },
  comment: { open: ["Open thread", "teal"], resolved: ["Resolved", "gray"] },
  mention: { "": ["Mention", "pink"] },
};
const KCAT = { task: "tasks", decision: "decisions", comment: "comments", mention: "mentions", review: "reviews" };
const esc = v => (globalThis.CSS?.escape ? CSS.escape(String(v)) : String(v).replace(/["\\]/g, "\\$&"));
const tag = (p, text, tone, icon, ex) => chip(p, { text, tone, icon, size: "s", ...ex });
const btn = (p, o, act) => { const b = kit.button(p, o); b.dataset.action = act; return b; };
const ppl = i => (i.people?.length ? i.people : i.owner ? [i.owner] : []);

function reasonText(i) {
  if (i.locked) return t("Kept: only {person} may change it", { person: "@" + (i.incharge || "?") });
  if (i.reason === "home") {
    return t(i.kind === "mention" ? "Written in this document; Keep turns it into a task first" : "Lives in this document and goes with it");
  }
  if (i.reason === "chain") {
    return i.via.length
      ? t("Follows {titles}", { titles: i.via.slice(0, 3).map(e => e.title || e.key).join(t(", ")) })
      : t("Follows the items it leads to");
  }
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
  if (i.kind === "task") {
    const s = TST[i.status] ? i.status : "todo";
    return kit.statusIcon(p, s, { label: t(TST[s]) });
  }
  const st = RST[i.kind], [tx, tn] = st?.[i.status] || st?.[""] || [CAT[i.category]?.[0] || i.kind, "gray"];
  return tag(p, t(tx), tn);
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

function makeGroup(p, key, count, open = true) {
  const [lbl, icon] = CAT[key] || [key, "circle"];
  const g = kit.group(p, { key, title: t(lbl), icon, count, open });
  g.el.classList.add("mod-sticky", "orbit-identity-lifecycle-group");
  return { g, lbl };
}

function drawGroup(m, p, key, ls, draw, { cols = COLS, open = true, more = null, header = null } = {}) {
  if (!ls.length) return;
  const { g, lbl } = makeGroup(p, key, ls.length, open);
  header?.(g.header, lbl);
  const el = kit.rows(g.body, { cols, long: ls.length > 30 });
  let n = 0;
  const step = () => {
    const nx = nextCount(n, ls.length);
    for (; n < nx; n++) draw(el, ls[n]);
    end.update(ls.length - n);
  };
  const end = sentinel(g.body, { root: m.contentEl, more: () => { step(); more?.(); }, label: left => t("Show {count} more", { count: left }) });
  step();
  m.ends.push(end);
}

function openShell(app, title, fb, { dialog, okOpts, onConfirm, leftBtns, render }) {
  return new Promise(res => {
    let done = false;
    const fin = v => { if (!done) { done = true; res(v); } };
    const m = new Modal(app);
    m.ends = [];
    m.onOpen = () => {
      m.modalEl.addClass("orbit-ui-modal", "orbit-identity-dialog", "orbit-lifecycle-dialog", "mod-wide");
      if (dialog) m.modalEl.dataset.dialog = dialog;
      m.titleEl.setText(title);
      m.titleEl.id ||= "orbit-lifecycle-" + Math.random().toString(36).slice(2, 10);
      for (const [k, v] of [["role", "dialog"], ["aria-modal", "true"], ["aria-labelledby", m.titleEl.id]]) m.modalEl.setAttribute(k, v);
      const c = m.contentEl, head = c.createDiv({ cls: "orbit-lifecycle-head" });
      const body = c.createDiv({ cls: "orbit-lifecycle-body" }), ft = c.createDiv({ cls: "orbit-ui-modal-footer" });
      leftBtns?.(ft);
      ft.createDiv({ cls: "orbit-ui-spacer" });
      btn(ft, { label: t("Cancel"), variant: "quiet", onClick: () => m.close() }, "cancel");
      const ok = btn(ft, okOpts, "apply"), go = () => { void onConfirm(m, fin); };
      ok.addEventListener("click", go);
      c.addEventListener("keydown", e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !composingKey(e)) { e.preventDefault(); go(); } });
      void Promise.resolve().then(() => ok.focus());
      render(m, head, body);
    };
    m.onClose = () => { m.ends.splice(0).forEach(e => e.disconnect()); m.contentEl.empty(); fin(fb); };
    m.open();
  });
}

const mkHero = (p, live = false) => {
  const b = p.createDiv({ cls: "orbit-ui-modal-hero" });
  b.dataset.section = "summary";
  if (live) b.setAttribute("aria-live", "polite");
  return [b, kit.el(b, "div", "orbit-ui-meta")];
};

function openImpactDialog(svc, { action, paths, impact, mode = "impact", to = "" }) {
  const setl = mode === "settle", ch = new Map(), del = action === "delete", attC = del ? ALL_C : ARC_C;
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
  const setOne = (k, v) => { ch.set(k, v); replan(); };
  const setAll = (ls, v, att) => {
    for (const e of ls) {
      if (att ? !e.locked && (v !== "delete" || del) : (!e.fixed && choicesFor(action, e).includes(v))) ch.set(att ? "attachment:" + e.key : e.key, v);
    }
    draw();
    replan();
  };
  return openShell(svc.app, title, null, {
    okOpts: { label: setl ? t("Apply") : t(del ? "Delete" : "Archive"), icon: del ? "trash-2" : "archive", variant: del ? "primary danger" : "primary" },
    leftBtns: ft => {
      for (const [v, l, ic] of [["keep", "Keep all", "shield-check"], ["archive", "Archive all", "archive"], ...(del ? [["delete", "Delete all", "trash-2"]] : [])]) {
        btn(ft, { label: t(l), icon: ic, variant: "quiet" }, "all-" + v).addEventListener("click", () => {
          setAll(cur.items, v, false);
          setAll(cur.attachments.collected, v, true);
        });
      }
    },
    onConfirm: async (m, fin) => {
      if (tm) { clearTimeout(tm); tm = null; await runPlan(); } else if (pend) await pend;
      fin(Object.fromEntries(ch));
      m.close();
    },
    render: (m, head, body) => {
      const seg = (el, opts, value, label, key, onChange, quiet = false) => {
        const c = kit.segmented(el, { options: opts.map(id => ({ id, label: t(CH[id][0]) })), value, label, onChange, ...(quiet ? { quiet: true } : {}) });
        c.el.dataset.field = quiet ? "group-choice" : "choice";
        c.el.dataset[quiet ? "group" : "key"] = key;
      };
      const fit = () => {
        const r = m.contentEl;
        for (const [k, s] of [["--orbit-lifecycle-people", '[data-cell="people"]'], ["--orbit-lifecycle-choice", '[data-cell="choice"]']]) {
          r.style.removeProperty(k);
          const w = Math.ceil(Math.max(0, ...[...r.querySelectorAll(s)].map(n => n.getBoundingClientRect().width)));
          if (w) r.style.setProperty(k, w + "px");
        }
      };
      const grpHead = (key, ls, att) => (h, lbl) => {
        const pk = att ? ls.filter(a => !a.locked) : ls.filter(i => !i.fixed && choicesFor(action, i).length > 1);
        if (!pk.length) return;
        const off = att ? attC : ALL_C.filter(v => pk.some(i => choicesFor(action, i).includes(v)));
        const vs = new Set(pk.map(i => (att ? attV(i) : pick(i))));
        kit.el(h, "span", "orbit-identity-lifecycle-scope", t("Whole group")).setAttribute("aria-hidden", "true");
        seg(h, off, vs.size === 1 ? [...vs][0] : undefined, t("Choice for every item in {group}", { group: t(lbl) }), key, v => setAll(pk, v, att), true);
      };
      draw = () => {
        const act = m.contentEl.ownerDocument.activeElement;
        const fk = m.contentEl.contains(act) ? act.closest?.("[data-key], [data-group]")?.dataset : null;
        const fid = act?.dataset?.id || "";
        const open = head.querySelector("details")?.open === true;
        m.ends.splice(0).forEach(e => e.disconnect());
        head.empty();
        body.empty();
        const ic = { keep: 0, archive: 0, delete: 0 }, ac = { keep: 0, archive: 0, delete: 0 };
        cur.items.forEach(i => ic[pick(i)]++);
        cur.attachments.collected.forEach(a => ac[attV(a)]++);
        const [box, ln] = mkHero(head, true);
        const restHint = del
          ? t("To restore, bring the page back from Obsidian's trash (.trash) or the system trash, or with Git; Orbit then brings back what went with it.")
          : t("To restore, choose Restore with what went with it… in the archived page's menu, or run the command Restore this archived document; Orbit brings back what went with it.");
        const docPill = setl
          ? [t("Nothing moves"), "gray", "info", "documents"]
          : [t(del ? "Delete {count} document(s)" : "Archive {count} document(s)", { count: cur.documents.length }), del ? "red" : "blue", del ? "trash-2" : "archive", "documents"];
        const pills = [
          docPill,
          ...[["keep", "Keep {count}"], ["archive", "Archive {count}"], ["delete", "Delete {count}"]]
            .filter(([v]) => ic[v]).map(([v, l]) => [t(l, { count: ic[v] }), CH[v][2], CH[v][1], v]),
          cur.shared.length && [t("{count} stay linked elsewhere, each one document fewer", { count: cur.shared.length }), "gray", "link", "shared"],
          cur.links.length && [t(del ? "{count} link(s) show Deleted" : "{count} link(s) show Archive", { count: cur.links.length }), del ? "red" : "gray", "link-2", "links"],
          cur.attachments.collected.length && [t("Attachments: keep {keep} · archive {archive} · delete {delete}", ac), "gray", "paperclip", "attachments"],
          [t("Restorable"), "green", "rotate-ccw", "restore", restHint],
        ];
        for (const p of pills) if (p) tag(ln, p[0], p[1], p[2], p[4] ? { title: p[4] } : undefined).dataset.summary = p[3];
        if (cur.attachments.unchecked?.length) box.createDiv({ cls: "orbit-ui-field-help", text: t("Orbit could not check {files}, so it will keep the attachments that those canvases might use.", { files: cur.attachments.unchecked.slice(0, 3).join(", ") }) });
        if (cur.attachments.linksUnread) box.createDiv({ cls: "orbit-ui-field-help", text: t("Obsidian is still reading the links of your notes, so Orbit cannot tell yet which attachments other notes use. All of them stay.") });
        const det = box.createEl("details", { cls: "orbit-lifecycle-details" });
        det.createEl("summary", { cls: "orbit-ui-field-help", text: t("What will happen, in detail") });
        const detail = text => det.createDiv({ cls: "orbit-ui-field-help", text });
        if (setl) detail(t("Nothing moves: these documents were already archived or deleted elsewhere."));
        else if (del) detail(t("{count} document(s) go to the trash.", { count: cur.documents.length }));
        else if (to) detail(t("{count} document(s) move to {path}.", { count: cur.documents.length, path: to }));
        else detail(t("{count} document(s) move into the archive.", { count: cur.documents.length }));
        detail(t("Items: keep {keep}, archive {archive}, delete {delete}.", ic));
        if (cur.shared.length) {
          const msg = del
            ? "{count} item(s) stay linked to other documents; their link to this one shows Deleted."
            : "{count} item(s) stay linked to other documents; their link to this one shows Archive.";
          detail(t(msg, { count: cur.shared.length }));
        }
        if (cur.attachments.collected.length) detail(t("Attachments: keep {keep}, archive {archive}, delete {delete}.", ac));
        if (cur.links.length) {
          const msg = del
            ? "{count} note(s) link here; their links show a Deleted chip."
            : "{count} note(s) link here; their links show an Archive chip.";
          detail(t(msg, { count: cur.links.length }));
        }
        detail(restHint);
        detail(t("History, logs and diagnostics keep their retention; nothing in them is deleted."));
        if (open) det.open = true;
        const byC = new Map();
        cur.items.forEach(i => _.push(byC, i.category, i));
        const noteGrp = (key, n, tx) => {
          if (n) makeGroup(body, key, n, false).g.body.createEl("p", { cls: "orbit-ui-meta", text: t(tx) });
        };
        for (const cat of CATEGORIES) {
          if (cat === "attachments") {
            drawGroup(m, body, cat, cur.attachments.collected, (el, a) => drawRow(el, {
              key: "attachment:" + a.key, title: _.base(a.path), people: [], svc,
              mark: c => tag(c, t("Attachment"), "gray", "paperclip"),
              meta: [a.locked ? reasonText(a) : "", a.path, t("Used only by {names}", { names: a.users.map(_.stem).join(t(", ")) })],
              end: c => (a.locked ? tag(c, t("Kept"), "gray", undefined, { title: reasonText(a) }) : seg(c, attC, attV(a), _.base(a.path), "attachment:" + a.key, v => setOne("attachment:" + a.key, v))),
            }), { more: fit, header: grpHead(cat, cur.attachments.collected, true) });
            continue;
          }
          if (cat === "notifications") {
            noteGrp(cat, cur.followers.filter(e => e.kind === "todo" || e.kind === "reminder").length, "To-dos and reminders end with their items; a kept item keeps them.");
          }
          const ls = byC.get(cat) || [];
          drawGroup(m, body, cat, ls, (el, i) => drawRow(el, {
            key: i.key, title: i.title || i.id, people: ppl(i), svc, mark: c => markOf(c, i),
            meta: [reasonText(i), i.source && i.reason !== "home" ? _.stem(i.source) : "", Object.entries(i.dependents || {}).map(([k, n]) => `${n} ${k}`).join(" · ")],
            end: c => {
              const opts = choicesFor(action, i);
              if (i.fixed || opts.length < 2) {
                const lbl = i.locked ? t("Kept") : i.reason === "home" ? t("Goes with the document") : t(CH[i.choice]?.[0] || "Archive");
                tag(c, lbl, i.locked ? "gray" : "blue", undefined, { title: reasonText(i) });
              } else seg(c, opts, i.kept && !ch.has(i.key) ? "keep" : pick(i), i.title || i.id, i.key, v => setOne(i.key, v));
            },
          }), { more: fit, header: grpHead(cat, ls, false) });
        }
        drawGroup(m, body, "shared", cur.shared, (el, i) => drawRow(el, {
          key: i.key, title: i.title || i.id, people: ppl(i), svc, mark: c => markOf(c, { ...i, status: i.status || "" }),
          end: c => tag(c, t("{before} → {after} documents", { before: i.before, after: i.after }), "gray", "link"),
          meta: [t(del ? "Its link to this document shows Deleted" : "Its link to this document shows Archive")],
        }), { more: fit });
        drawGroup(m, body, "links", cur.links, (el, l) => drawRow(el, {
          title: _.stem(l.from), people: [], svc, mark: c => tag(c, t("Note"), "gray", "file-text"),
          end: c => tag(c, t(del ? "Deleted" : "Archive"), del ? "red" : "gray"),
          meta: [t("links {name}", { name: _.stem(l.to) })],
        }), { open: false, more: fit });
        noteGrp("background", cur.followers.filter(e => e.category === "background").length, "History, logs and diagnostics keep their retention; nothing in them is deleted.");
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
  const byK = new Map(), seen = new Set(), moved = moves.reduce((n, x) => n + (x.pages ?? 1), 0), [here, missing, settings] = [plan?.here, plan?.missing, plan?.settings].map(_.A);
  for (const i of raw) {
    const k = i.kind + ":" + i.id;
    if (seen.has(k)) continue;
    seen.add(k);
    const r = _.safe(() => (["task", "decision", "comment"].includes(i.kind) ? svc.plugin.api?.get?.(i.kind, i.id) : svc.plugin.workspaceService?.get?.(i.id)), null);
    const v = r?.values || {};
    _.push(byK, i.kind, {
      kind: i.kind, id: i.id, title: _.cut(i.kind === "comment" ? v.text : v.title) || t(CAT[KCAT[i.kind]]?.[0] || "Item"),
      status: i.kind === "task" ? v.status || "todo" : v.status || (i.kind === "comment" ? (v.resolved ? "resolved" : "open") : ""), owner: v.owner || "",
    });
  }
  const backMeta = (to, fr) => [t("Back to {path}", { path: to }), t("now in {path}", { path: fr })];
  return openShell(svc.app, t("Restore {name}", { name: _.stem(path) || _.base(path) || path }), false, {
    dialog: "restore",
    okOpts: { label: t("Restore {count} page(s) with what went with them", { count: moved + here.length }), icon: "archive-restore", variant: "primary" },
    onConfirm: (m, fin) => { fin(true); m.close(); },
    render: (m, head, body) => {
      const [, ln] = mkHero(head), ro = { cols: "auto minmax(0, 1fr)" };
      if (moved) tag(ln, t("{count} page(s) come back", { count: moved }), "green", "archive-restore");
      if (here.length) tag(ln, t("{count} page(s) already in place", { count: here.length }), "green", "file-text");
      for (const [k, l] of byK) {
        const [tx, ic] = CAT[KCAT[k]] || [k, "circle"];
        tag(ln, `${l.length} ${t(tx)}`, "gray", ic);
      }
      if (atts.length) tag(ln, t("{count} attachment(s)", { count: atts.length }), "gray", "paperclip");
      if (settings.length) kit.el(head, "p", "orbit-ui-field-help", t("After this, the earlier permission and priority of {files} apply again.", { files: settings.slice(0, 3).join(", ") + (settings.length > 3 ? " …" : "") }));
      if (missing.length) kit.el(head, "p", "orbit-ui-field-help", svc.notHere(missing));
      for (const { path: at, why } of _.A(plan?.unsure)) {
        if (why === "other" || why === "added") continue;
        kit.el(head, "p", "orbit-ui-field-help", t({
          changed: "{path} is not word for word what went. Restore it only if it is the same page.",
          several: "{path} holds the words of more than one page that went from there. This brings back what went with the last of them.",
        }[why] || "An earlier Orbit did not record what {path} held. Restore it only if it is the same page.", { path: at }));
      }
      drawGroup(m, body, "pages", moves, (el, x) => drawRow(el, {
        title: _.stem(x.to) || _.base(x.to), mark: n => tag(n, t("Page"), "green", "file-text"), meta: backMeta(x.to, x.from),
      }), ro);
      for (const cat of CATEGORIES) {
        const k = Object.keys(KCAT).find(x => KCAT[x] === cat), l = k ? byK.get(k) : null;
        if (l) drawGroup(m, body, cat, l, (el, i) => drawRow(el, {
          title: i.title, mark: n => markOf(n, { ...i, category: cat }),
          meta: [i.owner ? "@" + i.owner : "", t("Comes back with its page")],
        }), ro);
      }
      drawGroup(m, body, "attachments", atts, (el, a) => drawRow(el, {
        title: _.base(a.path), mark: n => tag(n, t("Attachment"), "gray", "paperclip"), meta: backMeta(a.path, a.to),
      }), ro);
    },
  });
}

module.exports = { openImpactDialog, openRestoreDialog };
