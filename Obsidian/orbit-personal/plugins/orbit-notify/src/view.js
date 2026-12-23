"use strict";
const commentCopy = () => require("../../../../orbit-core/ui/comment-copy");

const { ItemView, Menu } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { plainTitle, DAY, t, language } = require("./todos");
const { TABS, todoSection, noticeSection, commentSection } = require("./notify-sections");
const { renderAgentTags } = require("../../../../orbit-core/collab/agent-tags");
const { stateChip, performStep, reviewsApi } = require("../../../../orbit-core/ui/trajectory");
const { dateText } = require("./stats-view");

const VIEW = "orbit-notify-inbox", INT = "a, button, input, textarea, select, [contenteditable]";
const PANES = {
  tasks: "Tasks", reviews: "Reviews", choices: "Choices", provided: "Provided", unread: "Unread", archived: "Archived", read: "Read" };
const PRIO = { urgent: ["Urgent", "red"], high: ["High", "orange"], medium: ["Medium", "yellow"], low: ["Low", "gray"] };
const ORD = {
  task: 0, page: 1, choice: 2, provided: 3 }, OPEN_L = {
    page: "Open page", choice: "Open choice", provided: "Open", task: "Open task" };

const base = p => String(p || "").split("/").at(-1).replace(/\.md$/i, "");
const dirOf = p => { const s = String(p || ""), i = s.lastIndexOf("/"); return i < 0 ? "" : s.slice(0, i); };
const recOf = (api, k, id) => { try { return id ? api?.get?.(k, id) || null : null; } catch { return null; } };
const due = v => (v ? dateText(String(v).slice(0, 10)) || String(v) : "");
const ttl = (s, n = 120) => plainTitle(s, n) || t("Untitled");
const iBtn = (p, icon, label, fn, ex = {}) => kit.iconButton(p, { icon, label, ...ex, onClick: ev => { ev.stopPropagation(); fn(ev); } });
const tBtn = (p, label, fn, variant = "") => kit.button(p, { label, size: "small", variant, onClick: ev => { ev.stopPropagation(); fn(ev); } });
const chip = (p, txt, tone) => { const e = kit.el(p, "span", "orbit-ui-chip", txt); if (tone) e.dataset.tone = tone; return e; };

class NotifyView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    Object.assign(this, { plugin, alive: false, gen: 0, shell: null, viewError: "", panes: new Map() });
    }
  getViewType() { return VIEW; }
  getDisplayText() { return t("Orbit notifications"); }
  getIcon() { return "bell"; }

  async onOpen() {
    this.alive = true; this.contentEl.classList.add("orbit-notify-inbox");
    this.registerEvent(this.app.workspace.on("orbit-notify:changed", () => this.queue()));
    this.registerEvent(this.app.workspace.on("orbit-language:changed", () => {
      this.contentEl.replaceChildren(); this.shell = null; this.panes.clear(); this.queue();
      this.titleEl?.setText?.(this.getDisplayText()); this.leaf.updateHeader?.();
    }));
    this.shell = this.build();
    void this.render().catch(() => {});
  }

  queue(ms = 60) {
    if (this.alive && this.contentEl.isShown?.() !== false) {
      clearTimeout(this.tm);
      this.tm = setTimeout(() => void this.render(), ms);
    } }

  async render() {
    const gen = ++this.gen, p = this.plugin, tab = p.tab();
    let rows = [], todoError = "", comments = [], commentError = "";
    await p.ensureStore().catch(() => {});
    try { ({ rows } = await p.snapshot()); } catch (e) { if (tab === "todo") todoError = e?.message || t("Your to-dos are unavailable."); }
    if (!this.alive || gen !== this.gen) return;
    const sh = this.shell?.list.isConnected ? this.shell : (this.shell = this.build());
    if (tab === "comments") { comments = await p.commentList().catch(e => { commentError = e?.message || t("Orbit notifications are unavailable."); return []; }); if (!this.alive || gen !== this.gen) return; }
    const lists = p.todoList(rows), notices = p.noticeList(), mt = id => this.app.vault.getAbstractFileByPath(id)?.stat?.mtime || 0;
    const todo = [...lists.open].sort((a, b) => (ORD[a.kind] ?? 4) - (ORD[b.kind] ?? 4) || (a.kind === "task" ? String(a.due
      || "9").localeCompare(String(b.due || "9")) : a.kind === "page" ? mt(b.targetId) - mt(a.targetId) : (b.at || 0) - (a.at || 0)));
    const cnt = {
      todo: todo.filter(r => !p.todoRead(r.id)).length, notices: notices.filter(n => !n.read).length, comments: tab === "comments"
        ? comments.filter(r => !r.read).length : (p._commentUnread || 0) };
    p.updateCount?.(todo.length, cnt.todo);
    if (!sh.readAll.classList.contains("is-loading")) sh.readAll.disabled = !cnt[tab];
    sh.tabs.set(tab);
    for (const k in cnt) sh.tabs.setCount(k, cnt[k] || "");
    sh.bar.fit();
    const d = { tab, todoError, todo, archived: lists.archived, notices, comments, commentError, failed: p.failures(rows) };
    this.renderStatus(sh.att, d); this.renderList(sh.list, d);
  }

  build() {
    this.contentEl.replaceChildren();
    const hd = kit.el(this.contentEl, "div", "orbit-notify-header"), bar = kit.toolbar(hd), p = this.plugin;
    const tabs = kit.segmented(bar.start, {
      label: t("Notifications"), value: p.tab(),
      onChange: id => { if (p.tab() !== id) { p.setTab(id); void this.render(); } },
      options: [["todo", "To-do"], ["notices", "Notices"], ["comments", "Comments"]].map(([id, l]) => ({ id, label: t(l), count: "" })),
    });
    const act = (ic, l, fn) => iBtn(bar.end, ic, t(l), ev => this.run(ev.currentTarget, fn, true));
    const readAll = act("check-check", "Mark all as read", () => p.markAll(p.tab()));
    for (const [ic, l, fn] of [["refresh-cw", "Refresh", () => p.refresh()], ["activity", "My activity", () => p.openActivity({ focus: true })],
      ["settings", "Notification settings", () => p.openSettings()]]) act(ic, l, fn);
    const att = kit.el(hd, "div", "on-att"), list = kit.el(this.contentEl, "div", "orbit-notify-list");
    list.setAttribute("role", "region"); bar.fit();
    return { bar, readAll, tabs, att, list };
  }

  renderStatus(host, d) {
    const p = this.plugin, items = []; host.replaceChildren();
    if (this.viewError || p.lastError) items.push(["error", t(this.viewError || p.lastError), null, () => { this.viewError = p.lastError = ""; this.queue(); }]);
    if (p.delivery?.config.enabled && globalThis.Notification?.permission === "default") items.push(["info",
      t("System notifications are not on yet."), [t("Enable system notifications"), () => p.requestPermission()]]);
    if (d.failed) items.push(["warning", t("{count} banners could not be sent. The to-dos and notices are still here.", { count: d.failed }),
      [t("Retry"), async () => { await p.delivery?.retry(); await p.refresh(); }]]);
    for (const [tone, txt, act, dis] of items) {
      const bx = kit.el(host, "div", "orbit-ui-banner"), bd = kit.el(bx, "div", "on-bb"); bx.dataset.tone = tone; kit.el(bd, "p", "", txt);
      if (act) tBtn(kit.el(bd, "div", "on-acts"), act[0], ev => this.run(ev.currentTarget, act[1], true), "primary");
      if (dis) iBtn(bx, "x", t("Dismiss"), dis, { size: "small" });
    }
  }

  run(ctrl, fn, global = false, err = null) {
    const busy = on => {
      if (!ctrl) return;
      on ? ctrl.setAttribute("aria-busy", "true") : ctrl.removeAttribute("aria-busy");
      if ("disabled" in ctrl) ctrl.disabled = on;
      if (global) ctrl.classList.toggle("is-loading", on);
      };
    busy(true);
    if (global) this.viewError = ""; else if (err) err.textContent = "";
    void Promise.resolve().then(fn).then(() => { if (!global) this.plugin.changed(); }).catch(e => {
      if (!this.alive) return;
      const m = t(e?.message || "Orbit notifications are unavailable.");
      if (global) this.viewError = m; else if (err) err.textContent = m;
    }).finally(() => { busy(false); if (global) this.queue(); });
  }

  sigOf(r, tab) {
    const p = this.plugin, lg = language();
    if (tab !== "todo") return JSON.stringify(tab === "comments" ? [r.id, r.read, r.state, r.gone, r.text, r.quote, r.path, r.startLine, r.at,
      lg] : [r.id, r.read, r.delivery, r.summary, r.at, r.paths, r.tasks, lg]);
    const tk = r.kind === "task" ? recOf(p.provider(), "task", r.targetId)?.values : null, rev = r.kind === "page" ? reviewsApi(this.app)?.get?.(r.targetId) : null;
    return JSON.stringify([r.id, r.kind, r.title, r.reason, r.due, r.archivedAt, p.todoRead(r.id), p.snoozedUntil(r) > Date.now(), tk?.title,
      tk?.priority, rev?.state || r.review, rev?.next, lg]);
  }

  renderList(list, d) {
    const { sections, last } = TABS[d.tab], order = [...sections, last], groups = new Map(order.map(id => [id, []]));
    if (d.tab === "todo") { for (const r of d.todo) groups.get(todoSection(r)).push(r); groups.get(last).push(...d.archived); }
    else for (const r of d[d.tab]) groups.get((d.tab === "comments" ? commentSection : noticeSection)(r)).push(r);
    if (list.dataset.tab !== d.tab) { this.panes.clear(); list.replaceChildren(); list.dataset.tab = d.tab; }
    let shown = 0;
    for (const id of order) {
      const rows = groups.get(id) || [];
      let pn = this.panes.get(id);
      if (!rows.length) { pn?.ui.el.remove(); this.panes.delete(id); continue; }
      const open = this.plugin.paneOpen(d.tab, id, id === last);
      if (!pn) {
        const ui = kit.group(list, { key: id, title: t(PANES[id] || id), count: rows.length, open, onToggle: on => { this.plugin.setPaneOpen(d.tab,
          id, on); void this.render(); } });
        pn = { ui, rowsEl: kit.el(ui.body, "div", "on-rows"), drawn: new Map() };
        pn.rowsEl.setAttribute("role", "list"); this.panes.set(id, pn);
      } else { pn.ui.setCount(rows.length); pn.ui.setOpen(open); }
      list.appendChild(pn.ui.el);
      if (!open) { pn.rowsEl.replaceChildren(); pn.drawn.clear(); continue; }
      shown++;
      const next = new Map();
      for (const r of rows.slice(0, 100)) {
        const sig = this.sigOf(r, d.tab), old = pn.drawn.get(r.id);
        if (old?.sig === sig) { next.set(r.id, old); continue; }
        const el = this.renderCard(r, d.tab);
        old?.node.isConnected && old.node.replaceWith(el);
        next.set(r.id, { sig, node: el });
      }
      for (const [k, it] of pn.drawn) next.get(k) !== it && it.node.remove();
      for (const it of next.values()) pn.rowsEl.appendChild(it.node);
      pn.drawn = next;
    }
    this.emptyEl?.remove();
    if (!shown) {
      const [icon, tx] = d.commentError ? ["info", d.commentError] : d.tab === "comments" ? ["message-square", "No unread comments."] : d.tab === "notices" ? ["bell",
        "No unread notices."] : d.todoError ? ["info", d.todoError] : ["circle-check", "Nothing to do. Archived to-dos stay below while they apply."];
      this.emptyEl = kit.empty(list, { icon, text: t(tx) });
    }
  }

  renderCard(r, tab) {
    const p = this.plugin, doc = this.contentEl.ownerDocument, el = kit.el, item = doc.createElement("div");
    const main = el(item, "div", "on-main"), top = el(main, "div", "on-top"), err = el(main, "p", "on-err");
    err.setAttribute("role", "alert");
    const put = (tag, c, tx) => {
      const e = doc.createElement(tag);
      if (c) e.className = c;
      if (tx !== undefined) e.textContent = tx;
      main.insertBefore(e, err);
      return e;
      };
    const act = fn => ev => this.run(ev?.currentTarget, () => fn(ev?.type ? ev : null), false, err);
    const meta = [], acts = [], menu = [], MR = t("Mark as read");
    let cls = "", sec = "", kind = tab, rd = false, readFn = null, open = null, itemLabel = "";

    if (tab === "todo") {
      const arc = r.archivedAt !== undefined, k = r.kind, pg = k === "page", late = k === "task" && r.reason === "Overdue";
      const tk = k === "task" ? recOf(p.provider(), "task", r.targetId) : null, rev = pg ? reviewsApi(this.app)?.get?.(r.targetId) : null, st = rev?.state || r.review || "pending";
      cls = arc || p.snoozedUntil(r) > Date.now() ? "is-ended" : ""; sec = arc ? "archived" : todoSection(r); kind = k;
      rd = arc || p.todoRead(r.id); readFn = arc ? null : v => p.markTodos([r.id], v);
      if (pg) stateChip(top, st);
      else chip(top, k === "provided" ? (r.category || t("Provided")) : r.due ? t(k === "choice" ? "Revisit {date}" : "Due {date}",
        { date: due(r.due) }) : t(k === "choice" ? "Choice" : "Task"), k === "provided" ? "green" : late ? "red" : "orange");
      itemLabel = pg ? r.title || t("Untitled") : ttl(tk?.values?.title || r.title);
      el(top, "span", "on-title", itemLabel);
      const phr = k === "provided" ? r.reason : t(k === "choice" ? "This choice is due for revisit" : pg ? (st === "revised"
        ? "This page was revised: please review it again" : "This page waits for your review") : late ? "This task is overdue" : "This task is due soon");
      if (phr) meta.push(["on-sub", phr]);
      if (PRIO[tk?.values?.priority]) meta.push({ chip: PRIO[tk.values.priority] });
      if (pg && dirOf(r.targetId)) meta.push(["", dirOf(r.targetId)]);
      if (arc) { meta.push(["on-time", kit.relativeTime(r.archivedAt)]); acts.push([t("Restore"), () => p.restoreTodo(r), "quiet"]); }
      else if (pg) {
        for (const to of ["approved", "changes-requested"]) if (rev?.next?.includes(to)) {
          acts.push([t(to === "approved" ? "Approve" : "Request changes"), act(async () => { await performStep(this.app, rev, to); p.markTodos([r.id],
            true, true); }), to === "approved" ? "primary" : ""]);
        }
      } else if (k === "task") acts.push([t("Complete"), act(() => p.completeTask(r.targetId)), "primary"]);
      open = act(ev => p.openTodo(r, ev));
      menu.push([t(OPEN_L[k] || "Open"), pg ? "file-text" : "arrow-up-right", () => open({})]);
      if (!arc) {
        if (pg || k === "task") menu.push([t("Remind tomorrow"), "alarm-clock", () => p.snooze(r, DAY)]);
        menu.push([t("Archive"), "archive", () => p.archiveTodos([r])]);
      }
    } else if (tab === "notices") {
      sec = noticeSection(r); kind = "notice"; rd = r.read; readFn = v => p.markNotices([r.id], v);
      chip(top, t("Agent"), "accent");
      el(top, "span", "on-title", ttl(r.summary, 160)).title = r.summary;
      itemLabel = ttl(r.summary, 120);
      meta.push(["on-time", kit.relativeTime(r.at)]);
      const api = p.provider(), go = tg => act(ev => p.openNotice(r, tg, ev)), tgs = [];
      for (const pt of r.paths) if (this.app.vault.getAbstractFileByPath(pt)) tgs.push({ kind: "page", id: pt, title: base(pt) });
      for (const id of r.tasks) {
        const tk = recOf(api, "task", id);
        if (tk) tgs.push({ kind: "task", id, title: tk.values?.title || "" });
        }
      if (tgs.length) {
        const ls = put("div", "on-acts");
        for (const tg of tgs.slice(0, 3)) tBtn(ls, ttl(tg.title, 80), go(tg), "quiet");
        menu.push([t("Open"), "arrow-up-right", () => go(null)({})]); open = go(null);
      }
      if (!rd) acts.push([MR, () => readFn(true), "quiet"]);
    } else {
      sec = commentSection(r); kind = "comment"; rd = r.read; readFn = v => p.markComments([r.id], v); item.dataset.thread = r.threadId;
      renderAgentTags(top, { agent: r.agent });
      chip(top, t(r.state === "resolved" ? "Resolved" : r.first ? "Comment" : "Reply"), r.state === "resolved" ? "green" : "accent");
      const commentText = ttl(r.text, 600);
      const placeText = r.startLine ? t("{place}, line {line}", { place: base(r.path), line: r.startLine }) : base(r.path);
      itemLabel = `${ttl(r.text, 120)} · ${placeText}`;
      put("p", "orbit-notify-comment-text on-ctext", commentText);
      if (r.quote) put("blockquote", "orbit-notify-comment-quote on-cquote", plainTitle(r.quote, 300));
      meta.push(["on-time", kit.relativeTime(r.at)], ["orbit-notify-comment-place", placeText, r.path]);
      if (r.state !== "resolved" && !r.gone) acts.push([t("Reply"), () => {
        const cur = main.querySelector(".on-reply textarea");
        if (cur) return cur.focus();
        const bx = put("div", "orbit-notify-reply on-reply"), inp = Object.assign(el(bx, "textarea"), { rows: 3, placeholder: t("Your reply") }), ab = el(bx, "div", "on-acts");
        const sendBtn = tBtn(ab, t("Send"), act(async () => { const tx = inp.value.trim(); if (!tx) return; await p.needComments().reply({ threadId: r.threadId,
          parentId: r.id, text: tx, expectedHeads: r.heads }); readFn(true); bx.remove(); }), "primary");
        sendBtn.dataset.action = "send";
        sendBtn.disabled = true;
        inp.addEventListener("input", () => { sendBtn.disabled = !inp.value.trim(); });
        tBtn(ab, t("Cancel"), () => bx.remove(), "quiet"); inp.focus();
      }, "quiet", "reply"]);
      if (!r.gone) acts.push([t(r.state === "resolved" ? "Reopen" : "Resolve"), act(() => p.needComments().setState({ id: r.threadId,
        resolved: r.state !== "resolved", expectedHeads: r.threadHeads })), "quiet", r.state === "resolved" ? "reopen" : "resolve"]);
      if (!rd) acts.push([MR, () => readFn(true), "quiet", "read"]);
      open = r.gone ? null : act(() => p.openComment(r));
    }

    item.className = `orbit-notify-row on-row ${cls} ${rd ? "is-read" : "is-unread"}`.trim();
    Object.assign(item.dataset, { id: r.id, section: sec, kind }); item.tabIndex = 0; item.setAttribute("role", "listitem");
    if (itemLabel) item.setAttribute("aria-label", itemLabel);
    if (!rd) el(item, "span", "orbit-ui-dot on-dot");
    if (meta.length) {
      const m = put("div", "orbit-ui-meta");
      for (const x of meta) x.chip ? chip(m, t(x.chip[0]), x.chip[1]) : Object.assign(el(m, "span", x[0], x[1]), x[2] ? { title: x[2] } : {});
      }
    const copyable = kind === "comment" && Boolean(r.text);
    if (acts.length || copyable) {
      const bar = put("div", "on-acts");
      if (copyable) commentCopy().copyCommentButton(bar, () => r.text);
      for (const [l, fn, v, actionKey] of acts) {
        const b = tBtn(bar, l, fn, v || "");
        if (actionKey) b.dataset.action = actionKey;
      }
    }
    if (readFn) menu.push([rd ? t("Mark as unread") : MR, rd ? "circle-dot" : "check", () => readFn(!rd)]);
    if (menu.length) {
      iBtn(main, "more-horizontal", t("More actions"), ev => {
        const m = new Menu(), rc = ev.currentTarget.getBoundingClientRect();
        for (const [l,
          ic, fn] of menu) m.addItem(i => i.setTitle(l).setIcon(ic).onClick(() => { try { fn(); } catch (e) { err.textContent = t(e?.message
          || "Orbit notifications are unavailable."); } }));
        m.showAtPosition({ x: rc.right, y: rc.bottom + 4 });
      }, { size: "small" }).classList.add("on-more");
    }
    if (open) {
      item.addEventListener("click", ev => !ev.button && !ev.target.closest?.(INT) && !(kind === "comment" && commentCopy().hasSelectedText(item)) && open(ev));
      item.addEventListener("keydown", ev => { if (ev.key === "Enter" && ev.target === item) { ev.preventDefault(); open(ev); } });
    }
    return item;
  }

  async onClose() {
    this.alive = false;
    this.gen++;
    clearTimeout(this.tm);
    this.panes.clear();
    this.shell = null;
    this.contentEl.replaceChildren();
    }
}

module.exports = { NotifyView, VIEW, recOf };
