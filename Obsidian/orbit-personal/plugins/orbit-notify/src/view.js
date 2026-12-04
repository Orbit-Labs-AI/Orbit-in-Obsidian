"use strict";
const { ItemView, Menu } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { plainTitle } = require("./notifications");
const { TABS, todoSection, noticeSection, commentSection } = require("./notify-sections");
const { renderAgentTags } = require("../../../../orbit-core/collab/agent-tags");
const { field } = require("../../../../orbit-core/ui/structures");
const { stateChip, performStep, reviewsApi } = require("../../../../orbit-core/ui/trajectory");
const { t, language } = require("../../../../orbit-core/runtime/i18n");
const { relativeTime } = kit;
const { PAGE, nextCount, sentinel } = require("../../../../orbit-core/ui/windowed-list");
const { VIEW, HOUR, DAY, SHARE_MIN, PANE_MIN, PANE_STEP, SETTINGS_URL, node, glyph, basename, folderOf, platform, record, dueText, priorityChip, bannerNeeds, bannerSteps } = require("./common");
const LEAVE_MS = 200, SETTLE_MS = 400;
function paneLabel(id) {
  switch (id) {
    case "tasks": return [t("Tasks"), "blue"];
    case "reviews": return [t("Reviews"), "accent"];
    case "unread": return [t("Unread"), "accent"];
    case "archived": return [t("Archived"), ""];
    case "read": return [t("Read"), ""];
    default: return [id, ""];
  }
}
function bannerStatus(state) {
  switch (state) {
    case "untested": return ["bell", t("Banners not tested yet")];
    case "pending": return ["bell", t("Banner test sent")];
    case "missed": return ["bell-off", t("Banners not appearing")];
    case "default": return ["bell-off", t("System notifications off")];
    case "denied": return ["bell-off", t("System notifications blocked")];
    case "unavailable": return ["bell-off", t("Banners unavailable")];
    default: return null;
  }
}
const quietHours = os => (os === "mac" ? t("Focus modes hide banners while they are on.") : os === "windows" ? t("Do not disturb hides banners while it is on.") : "");
const INTERACTIVE = "a, button, input, textarea, select, [contenteditable]";
function selectedIn(element) {
  try {
    const selection = element.ownerDocument.getSelection?.();
    if (!selection || selection.isCollapsed || !String(selection).trim()) return false;
    return element.contains(selection.anchorNode) || element.contains(selection.focusNode);
  } catch { return false; }
}
function selectionText(element) { try { return String(element.ownerDocument.getSelection?.() || ""); } catch { return ""; } }
const VARIANTS = ["primary", "quiet"];
function iconButton(parent, name, label, onClick, className = "") {
  const classes = className.split(/\s+/).filter(Boolean);
  const element = kit.iconButton(parent, { icon: name, label, size: classes.includes("mod-small") ? "small" : undefined, onClick: event => { event.stopPropagation(); onClick(event); } });
  element.classList.add(...classes.filter(item => item !== "mod-small"));
  return element;
}
function textButton(parent, label, onClick, className = "") {
  const classes = className.split(/\s+/).filter(Boolean), variant = VARIANTS.filter(name => classes.includes(`mod-${name}`)).join(" ");
  const element = kit.button(parent, { label, size: "small", variant, onClick: event => { event.stopPropagation(); onClick(event); } });
  element.classList.add(...classes.filter(item => !VARIANTS.some(name => item === `mod-${name}`)));
  return element;
}
const reduced = element => Boolean(element.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
function banner(parent, tone, lines, actions = [], dismiss = null) {
  const box = node(parent, "div", undefined, "orbit-ui-banner orbit-notify-banner"); box.dataset.tone = tone; box.setAttribute("role", tone === "error" ? "alert" : "status");
  glyph(box, tone === "error" ? "circle-alert" : tone === "warning" ? "triangle-alert" : "info", "");
  const body = node(box, "div", undefined, "orbit-notify-banner-body");
  for (const line of lines.filter(Boolean)) node(body, "p", line);
  if (actions.length) { const row = node(body, "div", undefined, "orbit-notify-banner-actions"); for (const [label, run, primary] of actions) textButton(row, label, event => run(event), primary ? "mod-primary" : ""); }
  if (dismiss) iconButton(box, "x", t("Dismiss"), dismiss, "mod-small orbit-notify-dismiss");
  return box;
}
function sortTodos(rows, app) {
  const mtime = path => { try { return app.vault.getAbstractFileByPath(path)?.stat?.mtime || 0; } catch { return 0; } };
  return [...rows].sort((a, b) => (a.kind !== b.kind ? (a.kind === "task" ? -1 : 1)
    : a.kind === "task" ? String(a.due || "9").localeCompare(String(b.due || "9")) || String(a.title).localeCompare(String(b.title))
      : mtime(b.targetId) - mtime(a.targetId) || String(a.title).localeCompare(String(b.title))));
}

class NotifyView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf); this.plugin = plugin; this.alive = false; this.generation = 0; this.shell = null; this.viewError = "";
    this.uid = `orbit-notify-${Math.random().toString(36).slice(2, 8)}`;
    this.panes = new Map();
    this.shown = null; this.leaving = Promise.resolve();
    this.scrolled = 0; this.gripping = false; this.pressing = false;
  }
  getViewType() { return VIEW; }
  getDisplayText() { return t("Orbit notifications"); }
  getIcon() { return "bell"; }
  async onOpen() {
    this.alive = true; this.contentEl.classList.add("orbit-notify-inbox");
    for (const name of ["orbit-notify:changed", "orbit-personal:changed", "orbit-workspace:changed", "orbit-reviews:changed"]) this.registerEvent(this.app.workspace.on(name, () => this.queue()));
    this.registerEvent(this.app.workspace.on("orbit-language:changed", () => { this.wipe(); this.queue(); this.titleEl?.setText?.(this.getDisplayText()); this.leaf.updateHeader?.(); }));
    const shown = () => { if (this.redrawWhenShown && this.visible()) this.queue(); };
    for (const name of ["layout-change", "active-leaf-change", "resize"]) this.registerEvent(this.app.workspace.on(name, shown));
    const doc = this.contentEl.ownerDocument;
    if (doc) this.registerDomEvent(doc, "visibilitychange", shown);
    this.shell = this.build();
    void this.render().catch(error => this.plugin.logger?.warn?.("notify.panel-render", { error: error?.name || "Error" }));
  }
  visible() {
    const element = this.contentEl;
    try { return element.isConnected !== false && (typeof element.isShown !== "function" || element.isShown()) && element.ownerDocument?.hidden !== true; } catch { return true; }
  }
  queue(delay = 60) {
    if (!this.alive) return;
    if (!this.visible()) { this.redrawWhenShown = true; clearTimeout(this.timer); this.sleep(); return; }
    this.redrawWhenShown = false;
    clearTimeout(this.timer); this.timer = setTimeout(() => { const wait = this.busy(); if (wait > 0) this.queue(wait); else void this.render(); }, delay);
  }
  busy() { const idle = Date.now() - this.scrolled; return (this.gripping || this.pressing) && idle < 10000 ? SETTLE_MS : Math.max(0, SETTLE_MS - idle); }
  async render(immediate = false) {
    const generation = ++this.generation, plugin = this.plugin;
    let rows = [], todoError = "";
    await plugin.ensureStore().catch(() => {});
    try { ({ rows } = await plugin.snapshot()); }
    catch (error) { todoError = error?.message || t("Your to-dos are unavailable."); }
    if (!this.alive || generation !== this.generation) return;
    const shell = this.shell?.list.isConnected ? this.shell : (this.shell = this.build());
    const comments = await plugin.commentList();
    if (!this.alive || generation !== this.generation) return;
    const lists = plugin.todoList(rows), notices = plugin.noticeList(), todo = sortTodos(lists.open, this.app);
    const data = { tab: plugin.tab(), todoError, todo, archived: lists.archived, notices, comments, epoch: plugin.epoch, generation,
      todoUnread: todo.filter(row => !plugin.todoRead(row.id)).length, noticeUnread: notices.filter(notice => !notice.read).length,
      commentUnread: comments.filter(row => !row.read).length, failed: plugin.failures(rows) };
    this.renderHeader(shell, data); this.renderStatus(shell, data);
    if (!immediate && this.busy() > 0) { this.queue(this.busy()); return; }
    await this.depart(shell.list, data);
    if (!this.alive || generation !== this.generation) return;
    if (!immediate && this.busy() > 0) { this.queue(this.busy()); return; }
    this.renderList(shell, data);
  }
  wipe() { this.contentEl.replaceChildren(); this.shell = null; this.forget(); }
  sleep() { clearInterval(this.clock); this.clock = null; }
  build() {
    const root = this.contentEl; root.replaceChildren();
    const header = node(root, "div", undefined, "orbit-notify-header"), bar = kit.toolbar(header);
    const tabs = kit.segmented(bar.start, { label: t("Notifications"), value: this.plugin.tab(), onChange: id => this.select(id),
      options: [{ id: "todo", label: t("To-do"), count: "" }, { id: "notices", label: t("Notices"), count: "" }, { id: "comments", label: t("Comments"), count: "" }] });
    tabs.el.classList.add("orbit-notify-tabs");
    for (const element of tabs.el.querySelectorAll(":scope > button")) {
      element.dataset.tab = element.dataset.id; element.id = `${this.uid}-tab-${element.dataset.id}`; element.setAttribute("aria-controls", `${this.uid}-list`);
    }
    const action = (icon, label, run, fold, className = "") => { const element = iconButton(bar.end, icon, label, event => this.act(event.currentTarget, run), className); element.dataset.fold = fold; return element; };
    const readAll = action("check-check", t("Mark all as read"), () => {
      const tab = this.plugin.tab();
      return tab === "todo" ? this.plugin.markAllTodosRead() : tab === "comments" ? this.plugin.markAllCommentsRead() : this.plugin.markAllNoticesRead();
    }, "4");
    const refresh = action("refresh-cw", t("Refresh"), () => this.plugin.refresh(), "3", "orbit-notify-refresh");
    action("activity", t("My activity"), () => this.plugin.openActivity({ focus: true }), "2", "orbit-notify-activity-button");
    action("settings", t("Notification settings"), () => this.plugin.openSettings(), "1");
    const status = node(header, "div", undefined, "orbit-notify-status"), attention = node(header, "div", undefined, "orbit-notify-attention");
    const list = node(root, "div", undefined, "orbit-notify-list"); list.id = `${this.uid}-list`; list.setAttribute("role", "region");
    this.wire(list);
    bar.fit();
    return { bar, readAll, refresh, tabs, status, attention, list };
  }
  wire(list) {
    const moved = () => { this.scrolled = Date.now(); };
    for (const name of ["wheel", "scroll", "touchmove"]) list.addEventListener(name, moved, { capture: true, passive: true });
    const release = () => { if (this.gripping) { this.gripping = false; moved(); } };
    list.addEventListener("touchstart", () => { this.gripping = true; moved(); }, { passive: true });
    for (const name of ["touchend", "touchcancel"]) list.addEventListener(name, release, { passive: true });
    list.addEventListener("mousedown", event => { if (event.button === 1 && event.target.closest?.(".orbit-notify-row")) event.preventDefault(); });
    list.addEventListener("pointerdown", () => {
      try { this.pressSelection = String(list.ownerDocument.getSelection?.() || ""); } catch { this.pressSelection = ""; }
      this.pressing = true; moved();
      const doc = list.ownerDocument, up = () => { doc.removeEventListener("pointerup", up, true); doc.removeEventListener("pointercancel", up, true); setTimeout(() => { this.pressing = false; }, 0); };
      doc.addEventListener("pointerup", up, true); doc.addEventListener("pointercancel", up, true);
    }, { capture: true });
    list.addEventListener("pointerdown", event => {
      const box = event.target;
      if (typeof box?.matches !== "function" || !box.matches(".orbit-ui-pane-body, .orbit-notify-list") || event.offsetX < box.clientWidth) return;
      this.gripping = true; moved();
      const doc = list.ownerDocument, up = () => { doc.removeEventListener("pointerup", up, true); doc.removeEventListener("pointercancel", up, true); release(); };
      doc.addEventListener("pointerup", up, true); doc.addEventListener("pointercancel", up, true);
    });
    list.addEventListener("keydown", event => {
      const row = event.target.closest?.(".orbit-notify-row");
      if (!row || event.target !== row || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      const rows = [...list.querySelectorAll(".orbit-notify-row")].filter(item => item.getClientRects().length), index = rows.indexOf(row);
      const next = event.key === "Home" ? rows[0] : event.key === "End" ? rows.at(-1) : rows[index + (event.key === "ArrowDown" ? 1 : -1)];
      if (next) { event.preventDefault(); next.focus(); }
    });
  }
  select(id) {
    if (this.plugin.tab() === id) return;
    this.plugin.setTab(id); void this.render(true);
  }
  renderHeader(shell, data) {
    if (!shell.readAll.classList.contains("is-loading")) shell.readAll.disabled = !(data.tab === "todo" ? data.todoUnread : data.tab === "comments" ? data.commentUnread : data.noticeUnread);
    shell.tabs.set(data.tab);
    shell.tabs.setCount("todo", data.todoUnread || ""); shell.tabs.setCount("notices", data.noticeUnread || ""); shell.tabs.setCount("comments", data.commentUnread || "");
    shell.list.setAttribute("aria-labelledby", `${this.uid}-tab-${data.tab}`);
    shell.bar.fit();
  }
  renderStatus(shell, data) {
    const { status, attention } = shell, plugin = this.plugin; status.replaceChildren(); attention.replaceChildren();
    const item = (icon, text, title = "") => {
      const element = node(status, "span", undefined, "orbit-notify-status-item is-warning"); glyph(element, icon, "");
      node(element, "span", text); if (title) element.title = title;
    };
    const state = plugin.bannerState(), shown = bannerStatus(state);
    if (shown) item(...shown);
    const stateError = plugin.stateStore?.store?.lastError;
    if (stateError) item("cloud-off", t("Your read marks could not be saved for your other devices"), String(stateError?.message || stateError));
    status.hidden = !status.childElementCount;
    for (const notice of this.notices(data, state)) banner(attention, notice.tone, notice.lines, notice.actions || [], notice.dismiss || null);
  }
  notices(data, state) {
    const plugin = this.plugin, os = platform(), list = [];
    const action = (label, task, primary = false) => [label, event => this.act(event.currentTarget, task), primary];
    const settings = (primary = false) => (SETTINGS_URL[os] ? [action(t("Open System Settings"), () => plugin.openSystemSettings(), primary)] : []);
    if (this.viewError) list.push({ tone: "error", lines: [t(this.viewError)], dismiss: () => { this.viewError = ""; this.queue(); } });
    if (plugin.lastError && plugin.lastError !== this.viewError) list.push({ tone: "error", lines: [t(plugin.lastError)], dismiss: () => { plugin.lastError = ""; this.queue(); } });
    if (state === "default") {
      list.push({ tone: "info", lines: [t("System notifications are not on yet. Turn them on to get a banner when a task is due or a page waits for your review.")],
        actions: [action(t("Enable system notifications"), () => plugin.requestPermission(), true)] });
    } else if (state === "denied") list.push({ tone: "warning", lines: [t("Obsidian is not allowed to send notifications."), bannerSteps(os)], actions: settings(true) });
    else if (state === "pending") list.push({ tone: "info", lines: [t("Test banner sent. Did you see it?")], actions: [action(t("I saw it"), () => plugin.confirmBanner(true), true), action(t("I did not"), () => plugin.confirmBanner(false))] });
    else if (state === "missed") list.push({ tone: "warning", lines: [bannerSteps(os), quietHours(os)], actions: [...settings(true), action(t("Test again"), () => plugin.sendTest())] });
    else if (state === "untested") list.push({ tone: "info", lines: [bannerNeeds(os), t("Send a test banner once to check this device.")], actions: [action(t("Send test banner"), () => plugin.sendTest(), true), ...settings()] });
    if (data.failed) list.push({ tone: "warning", lines: [t("{count} banners could not be sent. The to-dos and notices are still here.", { count: data.failed })], actions: [action(t("Retry"), () => plugin.retry(), true)] });
    return list;
  }
  act(control, task) {
    if (control) { control.disabled = true; control.setAttribute("aria-busy", "true"); control.classList.add("is-loading"); }
    this.viewError = "";
    void (async () => {
      try { await task(); }
      catch (error) { if (this.alive) this.viewError = error?.message || t("Orbit notifications are unavailable."); }
      finally {
        if (control) { control.disabled = false; control.removeAttribute("aria-busy"); control.classList.remove("is-loading"); }
        this.queue();
      }
    })();
  }
  rowAction(error, callback) {
    return event => {
      const control = event?.currentTarget; if (control) { control.setAttribute("aria-busy", "true"); if ("disabled" in control) control.disabled = true; }
      error.textContent = "";
      void (async () => {
        try { await callback(control, event?.type ? event : null); this.plugin.changed(); }
        catch (failure) { if (this.alive) this.live(error, ".orbit-notify-row-error").textContent = failure?.message ? t(failure.message) : t("Orbit notifications are unavailable."); }
        finally { if (control) { control.removeAttribute("aria-busy"); if ("disabled" in control) control.disabled = false; } }
      })();
    };
  }
  live(element, selector) {
    if (element.isConnected) return element;
    const id = element.closest?.(".orbit-notify-row")?.dataset.id;
    const row = id && [...(this.shell?.list.querySelectorAll(".orbit-notify-row") || [])].find(item => item.dataset.id === id);
    return row?.querySelector(selector) || element;
  }
  async depart(list, data) {
    if (list.dataset.tab !== data.tab || reduced(list)) return this.leaving;
    const sections = this.sections(data), rows = [...list.querySelectorAll(".orbit-notify-row[data-section]")]
      .filter(row => !row.classList.contains("is-leaving") && row.getClientRects().length && sections.get(row.dataset.id) !== row.dataset.section);
    if (rows.length) {
      for (const row of rows) row.style.height = `${row.offsetHeight}px`;
      void list.offsetHeight;
      for (const row of rows) row.classList.add("is-leaving");
      this.leaving = new Promise(resolve => setTimeout(resolve, LEAVE_MS));
    }
    return this.leaving;
  }
  sections(data) {
    const map = new Map();
    if (data.tab === "todo") { for (const row of data.todo) map.set(row.id, todoSection(row)); for (const row of data.archived) map.set(row.id, "archived"); }
    else if (data.tab === "comments") for (const row of data.comments) map.set(row.id, commentSection(row));
    else for (const notice of data.notices) map.set(notice.id, noticeSection(notice));
    return map;
  }
  renderList(shell, data) {
    const list = shell.list, doc = list.ownerDocument;
    this.data = data;
    if (list.dataset.tab !== data.tab || !this.box?.isConnected) {
      this.resetPanes(); list.replaceChildren(); this.box = this.buildPanes(list, data.tab);
      list.dataset.tab = data.tab;
    }
    const active = doc.activeElement, focus = list.contains(active) ? this.focusPoint(list, active) : null;
    const places = this.places(list), top = list.scrollTop, groups = this.groups(data), { last } = TABS[data.tab];
    let opened = 0;
    for (const [id, rows] of groups) {
      const pane = this.panes.get(id), open = rows.length > 0 && this.plugin.paneOpen(data.tab, id, id === last);
      this.paneState(pane, rows.length, open);
      if (open) { opened++; this.reconcile(pane, rows, data, places.get(id)); } else this.clearPane(pane);
    }
    this.box.classList.toggle("is-collapsed", !opened);
    list.querySelector(":scope > .orbit-notify-panes-empty")?.remove();
    if (!opened) {
      const box = node(list, "div", undefined, "orbit-notify-panes-empty"), any = [...groups.values()].some(rows => rows.length);
      if (data.tab === "comments") this.empty(box, "message-square", any ? t("No unread comments.") : t("No comments from agents yet: when an agent comments on one of your notes or answers you, it appears here."));
      else if (data.tab !== "todo") this.empty(box, "bell", any ? t("No unread notices.") : t("No notices yet: when an agent finishes a task and asks you to look at it, it appears here."));
      else if (data.todoError) this.empty(box, "info", t(data.todoError));
      else this.empty(box, "circle-check", any ? t("Nothing to do. Archived to-dos stay below while they apply.") : t("Nothing to do: tasks due within three days and pages that wait for your review appear here."));
    }
    this.inert(this.box);
    if (top) list.scrollTop = top;
    this.restore(list, places);
    this.arrive(list, data.tab);
    if (focus) this.refocus(list, focus);
    this.times(list); this.tick();
  }
  groups(data) {
    const { sections, last } = TABS[data.tab], groups = new Map([...sections, last].map(id => [id, []]));
    if (data.tab === "todo") { for (const row of data.todo) groups.get(todoSection(row)).push(row); groups.get(last).push(...data.archived); }
    else if (data.tab === "comments") for (const row of data.comments) groups.get(commentSection(row)).push(row);
    else for (const notice of data.notices) groups.get(noticeSection(notice)).push(notice);
    return groups;
  }
  buildPanes(list, tab) {
    const { sections, last } = TABS[tab], box = node(list, "div", undefined, "orbit-ui-panes orbit-notify-panes");
    for (const id of [...sections, last]) {
      if (box.childElementCount) this.divider(box, id);
      const el = node(box, "section", undefined, "orbit-ui-pane orbit-notify-pane"); el.dataset.pane = id;
      const header = this.paneHeader(el, tab, id), body = node(el, "div", undefined, "orbit-ui-pane-body orbit-notify-pane-body");
      body.id = `${this.uid}-pane-${id}`; header.element.setAttribute("aria-controls", body.id);
      const rows = node(body, "div", undefined, "orbit-notify-rows"); rows.setAttribute("role", "list"); rows.setAttribute("aria-labelledby", `${this.uid}-pane-title-${id}`);
      const pane = { id, tab, el, header, body, list: rows, count: PAGE, drawn: new Map(), rows: [], fresh: 0, end: null };
      body.addEventListener("scroll", () => { if (!body.scrollTop && pane.fresh) { pane.fresh = 0; this.chip(pane); } }, { passive: true });
      this.panes.set(id, pane);
    }
    this.resizable(box, tab);
    return box;
  }
  paneState(pane, count, open) {
    const { el, header } = pane, tab = pane.tab;
    el.classList.toggle("is-folded", !open); el.classList.toggle("is-empty", !count);
    el.style.flexGrow = open ? String(this.plugin.paneShare(tab, pane.id)) : "";
    header.count.textContent = String(count); header.element.setAttribute("aria-expanded", String(open));
    if (count) { header.element.removeAttribute("aria-disabled"); header.element.tabIndex = 0; } else { header.element.setAttribute("aria-disabled", "true"); header.element.tabIndex = -1; }
    pane.open = open;
  }
  clearPane(pane) {
    for (const item of pane.drawn.values()) item.node.remove();
    pane.drawn.clear(); pane.rows = []; pane.count = PAGE; pane.fresh = 0; this.chip(pane);
    pane.end?.disconnect(); pane.end = null;
  }
  resetPanes() {
    for (const pane of this.panes.values()) pane.end?.disconnect();
    this.panes = new Map(); this.box = null;
  }
  dataKey(row, data) {
    const plugin = this.plugin, receipt = plugin.delivery?.receipt(row.id), now = new Date();
    return JSON.stringify([data.epoch, data.tab, row, data.tab === "todo" ? plugin.todoRead(row.id) : row.read, receipt?.status || "", receipt?.until > Date.now(),
      `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`]);
  }
  reconcile(pane, rows, data, place = null) {
    const total = rows.length, before = new Set(pane.rows.map(row => row.id));
    if (place?.id && before.size) {
      const index = rows.findIndex(row => row.id === place.id), added = index > 0 ? rows.slice(0, index).filter(row => !before.has(row.id)).length : 0;
      if (added) { pane.count += added; pane.fresh += added; }
    } else if (!pane.body.scrollTop) pane.fresh = 0;
    pane.rows = rows; pane.count = Math.min(Math.max(pane.count, Math.min(PAGE, total)), total);
    const next = new Map();
    for (const row of rows.slice(0, pane.count)) next.set(row.id, this.rowFor(pane, row, data));
    for (const [id, item] of pane.drawn) if (next.get(id) !== item) item.node.remove();
    let at = pane.list.firstElementChild;
    for (const item of next.values()) { if (item.node === at) at = at.nextElementSibling; else pane.list.insertBefore(item.node, at); }
    pane.drawn = next;
    this.chip(pane);
    if (!pane.end) pane.end = sentinel(pane.body, { root: pane.body, more: () => this.grow(pane), label: left => t("Show {count} older", { count: left }) });
    pane.end.update(total - pane.count);
  }
  rowFor(pane, row, data) {
    const key = this.dataKey(row, data), old = pane.drawn.get(row.id);
    if (old && old.key === key) { this.settleRow(old); return old; }
    const built = data.tab === "todo" ? this.todoRow(row) : data.tab === "comments" ? this.commentRow(row) : this.noticeRow(row);
    const signature = built.outerHTML;
    if (old && old.signature === signature) { old.key = key; this.settleRow(old); return old; }
    if (old?.node.isConnected) old.node.replaceWith(built);
    return { id: row.id, key, signature, node: built };
  }
  settleRow(item) { if (item.node.classList.contains("is-leaving")) { item.node.classList.remove("is-leaving"); item.node.style.height = ""; } }
  grow(pane) {
    if (!this.data || !pane.open || this.panes.get(pane.id) !== pane) return;
    pane.count = nextCount(pane.count, pane.rows.length);
    this.reconcile(pane, pane.rows, this.data);
    this.times(pane.list);
  }
  chip(pane) {
    const button = pane.header.fresh;
    button.hidden = !pane.fresh; button.textContent = pane.fresh ? t("{count} new", { count: pane.fresh }) : "";
  }
  times(root) {
    for (const element of root.querySelectorAll(".orbit-notify-time[data-at]")) {
      const at = Number(element.dataset.at), text = element.dataset.archived ? t("Archived {time}", { time: relativeTime(at) }) : relativeTime(at);
      if (element.textContent !== text) element.textContent = text;
    }
  }
  tick() {
    if (this.clock) return;
    this.clock = setInterval(() => { if (!this.alive || !this.visible()) { this.sleep(); this.redrawWhenShown = true; return; } if (this.shell) this.times(this.shell.list); }, 60000);
  }
  places(list) {
    const map = new Map();
    for (const pane of list.querySelectorAll(".orbit-ui-pane[data-pane]")) {
      const body = pane.querySelector(".orbit-ui-pane-body");
      if (!body?.scrollTop) continue;
      const edge = body.getBoundingClientRect().top;
      const row = [...body.querySelectorAll(".orbit-notify-row")].find(item => !item.classList.contains("is-leaving") && item.getBoundingClientRect().bottom > edge + 1);
      map.set(pane.dataset.pane, { top: body.scrollTop, id: row?.dataset.id || "", offset: row ? row.getBoundingClientRect().top - edge : 0 });
    }
    return map;
  }
  restore(list, places) {
    for (const pane of list.querySelectorAll(".orbit-ui-pane[data-pane]")) {
      const place = places.get(pane.dataset.pane), body = pane.querySelector(".orbit-ui-pane-body");
      if (!place || !body) continue;
      const row = place.id && [...body.querySelectorAll(".orbit-notify-row")].find(item => item.dataset.id === place.id);
      body.scrollTop = row ? row.getBoundingClientRect().top - body.getBoundingClientRect().top - place.offset : place.top;
    }
  }
  arrive(list, tab) {
    const previous = this.shown?.tab === tab ? this.shown.sections : null, sections = new Map();
    for (const row of list.querySelectorAll(".orbit-notify-row[data-section]")) {
      sections.set(row.dataset.id, row.dataset.section);
      if (previous && previous.get(row.dataset.id) !== row.dataset.section && !reduced(list)) row.classList.add("is-arriving");
    }
    this.shown = { tab, sections };
  }
  focusPoint(list, active) {
    const row = active.closest?.(".orbit-notify-row");
    if (!row) return ["pane", "divider"].includes(active.dataset?.action) ? { pane: active.dataset.pane || "", action: active.dataset.action } : null;
    const rows = [...list.querySelectorAll(".orbit-notify-row")].filter(item => item.getClientRects().length), index = rows.indexOf(row);
    return { id: row.dataset.id, section: row.dataset.section, action: active === row ? "" : active.dataset?.action || "", near: [rows[index + 1], rows[index - 1]].filter(Boolean).map(item => item.dataset.id) };
  }
  refocus(list, focus) {
    const header = pane => [...list.querySelectorAll('[data-action="pane"]')].find(item => item.dataset.pane === pane && item.tabIndex >= 0);
    if (focus.pane !== undefined) {
      const same = [...list.querySelectorAll(`[data-action="${focus.action}"]`)].find(item => item.dataset.pane === focus.pane && item.tabIndex >= 0);
      (same || header(focus.pane) || list.querySelector('[data-action="pane"][tabindex="0"]'))?.focus({ preventScroll: true }); return;
    }
    const visible = id => [...list.querySelectorAll(".orbit-notify-row")].find(item => item.dataset.id === id && item.getClientRects().length);
    const row = visible(focus.id);
    if (row) { ((focus.action && row.querySelector(`[data-action="${focus.action}"]`)) || row).focus({ preventScroll: true }); return; }
    (focus.near.map(visible).find(Boolean) || header(focus.section) || list.querySelector('[data-action="pane"][tabindex="0"]'))?.focus({ preventScroll: true });
  }
  empty(parent, icon, text) { const box = node(parent, "div", undefined, "orbit-ui-empty orbit-notify-empty"); glyph(box, icon, ""); node(box, "p", text); }
  paneHeader(pane, tab, id) {
    const [label, tone] = paneLabel(id), element = node(pane, "div", undefined, "orbit-ui-pane-header orbit-notify-pane-header");
    element.dataset.action = "pane"; element.dataset.pane = id; element.setAttribute("role", "button");
    const title = node(element, "span", label, tone ? "orbit-ui-chip orbit-notify-pane-chip" : "orbit-ui-pane-title"); title.id = `${this.uid}-pane-title-${id}`;
    if (tone) title.dataset.tone = tone;
    const count = node(element, "span", "", "orbit-ui-count");
    const fresh = node(element, "button", "", "orbit-ui-chip orbit-notify-new"); fresh.type = "button"; fresh.hidden = true; fresh.dataset.tone = "accent";
    fresh.addEventListener("click", event => {
      event.stopPropagation();
      const state = this.panes.get(id); if (!state) return;
      state.fresh = 0; this.chip(state); state.body.scrollTo?.({ top: 0, behavior: reduced(state.body) ? "auto" : "smooth" });
    });
    const toggle = () => {
      if (element.getAttribute("aria-disabled") === "true") return;
      this.plugin.setPaneOpen(tab, id, element.getAttribute("aria-expanded") !== "true"); void this.render(true);
    };
    element.addEventListener("click", toggle);
    element.addEventListener("keydown", event => { if ((event.key === "Enter" || event.key === " ") && event.target === element) { event.preventDefault(); toggle(); } });
    return { element, count, fresh };
  }
  divider(box, id) {
    const line = node(box, "div", undefined, "orbit-ui-pane-divider"); line.dataset.action = "divider"; line.dataset.pane = id;
    line.setAttribute("role", "separator"); line.setAttribute("aria-orientation", "horizontal"); line.setAttribute("aria-label", t("Drag to resize the sections"));
    return line;
  }
  pair(box, line) {
    const panes = [...box.querySelectorAll(":scope > .orbit-ui-pane")], open = pane => !pane.classList.contains("is-folded"), index = panes.indexOf(line.nextElementSibling);
    return { above: panes.slice(0, index).reverse().find(open), below: panes.slice(index).find(open) };
  }
  inert(box) {
    for (const line of box.querySelectorAll(":scope > .orbit-ui-pane-divider")) {
      const { above, below } = this.pair(box, line), live = Boolean(above && below);
      line.classList.toggle("is-inert", !live); line.tabIndex = live ? 0 : -1;
      if (live) { line.removeAttribute("aria-hidden"); line.setAttribute("aria-valuenow", String(Math.round((100 * (Number(above.style.flexGrow) || 1)) / ((Number(above.style.flexGrow) || 1) + (Number(below.style.flexGrow) || 1))))); }
      else line.setAttribute("aria-hidden", "true");
    }
  }
  resizable(box, tab) {
    for (const line of box.querySelectorAll(":scope > .orbit-ui-pane-divider")) {
      line.setAttribute("aria-valuemin", "0"); line.setAttribute("aria-valuemax", "100");
      const share = pane => Number(pane.style.flexGrow) || 1;
      const value = (above, below) => line.setAttribute("aria-valuenow", String(Math.round((100 * share(above)) / (share(above) + share(below)))));
      const resize = (start, delta) => {
        const { above, below } = start, total = start.a + start.b, sum = start.sa + start.sb, height = Math.min(Math.max(start.a + delta, PANE_MIN), Math.max(PANE_MIN, total - PANE_MIN));
        const next = Math.min(Math.max((sum * height) / total, SHARE_MIN), sum - SHARE_MIN);
        above.style.flexGrow = String(next); below.style.flexGrow = String(sum - next); value(above, below);
      };
      const measure = () => { const { above, below } = this.pair(box, line); return above && below ? { above, below, a: above.getBoundingClientRect().height, b: below.getBoundingClientRect().height, sa: share(above), sb: share(below) } : null; };
      const save = ({ above, below }) => this.plugin.setPaneShares(tab, { [above.dataset.pane]: share(above), [below.dataset.pane]: share(below) });
      line.addEventListener("pointerdown", event => {
        const start = event.button === 0 ? measure() : null;
        if (!start) return;
        event.preventDefault(); const y = event.clientY;
        try { line.setPointerCapture(event.pointerId); } catch {}
        line.classList.add("is-dragging"); box.classList.add("is-resizing");
        const move = next => resize(start, next.clientY - y);
        const stop = keep => {
          line.removeEventListener("pointermove", move); line.removeEventListener("pointerup", up); line.removeEventListener("pointercancel", cancel); line.ownerDocument.removeEventListener("keydown", escape, true);
          line.classList.remove("is-dragging"); box.classList.remove("is-resizing");
          if (keep) save(start); else { start.above.style.flexGrow = String(start.sa); start.below.style.flexGrow = String(start.sb); value(start.above, start.below); }
        };
        const up = () => stop(true), cancel = () => stop(false);
        const escape = key => { if (key.key === "Escape") { key.preventDefault(); key.stopPropagation(); stop(false); } };
        line.addEventListener("pointermove", move); line.addEventListener("pointerup", up); line.addEventListener("pointercancel", cancel); line.ownerDocument.addEventListener("keydown", escape, true);
      });
      line.addEventListener("keydown", event => {
        if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
        const start = measure(); if (!start) return;
        event.preventDefault(); resize(start, event.key === "ArrowUp" ? -PANE_STEP : PANE_STEP); save(start);
      });
      line.addEventListener("dblclick", () => {
        const pair = measure(); if (!pair) return;
        const sum = pair.sa + pair.sb; pair.above.style.flexGrow = pair.below.style.flexGrow = String(sum / 2); value(pair.above, pair.below); save(pair);
      });
    }
  }
  row(id, className, section) {
    const item = node(this.contentEl.ownerDocument.createElement("div"), "div", undefined, `orbit-notify-row ${className}`.trim()); item.remove();
    item.dataset.id = id; item.dataset.section = section; item.tabIndex = 0; item.setAttribute("role", "listitem");
    return { item, lead: node(item, "div", undefined, "orbit-notify-lead is-slim"), main: node(item, "div", undefined, "orbit-notify-main") };
  }
  dot(lead) { const dot = node(lead, "span", undefined, "orbit-ui-dot orbit-notify-dot"); dot.setAttribute("aria-label", t("Unread")); dot.setAttribute("role", "img"); }
  label(item, line) { line.id = `${this.uid}-${item.dataset.id.slice(0, 16)}`; item.setAttribute("aria-labelledby", line.id); }
  time(parent, at, archived = false) {
    const element = node(parent, "span", "", archived ? "orbit-notify-time is-wrapped" : "orbit-notify-time"); element.dataset.at = String(at);
    if (archived) element.dataset.archived = "true";
    element.title = new Date(at).toLocaleString(language());
    return element;
  }
  clickable(item, open) {
    const go = event => {
      const hit = event.target.closest?.(INTERACTIVE);
      if ((hit && hit !== item && item.contains(hit)) || (selectedIn(item) && selectionText(item) !== (this.pressSelection || ""))) return;
      open(event);
    };
    item.addEventListener("click", event => { if (event.button === 0) go(event); });
    item.addEventListener("auxclick", event => { if (event.button === 1) { event.preventDefault(); go(event); } });
    item.addEventListener("keydown", event => { if (event.key === "Enter" && event.target === item) { event.preventDefault(); open(event); } });
  }
  review(path) { try { return reviewsApi(this.app)?.get?.(path) || null; } catch { return null; } }
  todoRow(row) {
    const plugin = this.plugin, archived = row.archivedAt !== undefined, read = archived || plugin.todoRead(row.id), page = row.kind === "page";
    const receipt = plugin.delivery?.receipt(row.id), snoozed = !archived && receipt?.status === "snoozed" && receipt.until > Date.now(), late = !page && row.reason === "Overdue";
    const { item, lead, main } = this.row(row.id, `is-card is-todo ${read ? "is-read" : "is-unread"}${snoozed ? " is-snoozed" : ""}${archived ? " is-ended" : ""}`, archived ? "archived" : todoSection(row));
    item.dataset.kind = row.kind;
    if (!read) this.dot(lead);
    const error = node(main, "p", undefined, "orbit-notify-row-error"); error.setAttribute("role", "alert");
    const task = page ? null : record(plugin.provider(), "task", row.targetId), review = page ? this.review(row.targetId) : null, state = review?.state || row.review || "pending";
    const top = node(main, "div", undefined, "orbit-notify-card-top"); main.insertBefore(top, error);
    if (page) stateChip(top, state);
    else { const chip = node(top, "span", row.due ? t("Due {date}", { date: dueText(row.due) }) : t("Task"), "orbit-ui-chip orbit-notify-kind"); chip.dataset.tone = late ? "red" : "orange"; }
    const title = node(top, "span", plainTitle(task?.values?.title || row.title, 120) || t("Untitled"), "orbit-notify-card-title");
    this.label(item, title);
    if (page) title.title = row.targetId;
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta"); main.insertBefore(meta, error);
    const phrase = page ? (state === "revised" ? t("This page was revised: please review it again") : t("This page waits for your review"))
      : late ? t("This task is overdue") : t("This task is due soon");
    node(meta, "span", phrase, "orbit-notify-phrase");
    const priority = priorityChip(task?.values?.priority);
    if (priority) { const chip = node(meta, "span", priority.text, "orbit-ui-chip"); chip.dataset.tone = priority.tone; }
    if (page && folderOf(row.targetId)) node(meta, "span", folderOf(row.targetId), "orbit-notify-fluid");
    if (snoozed) node(meta, "span", t("Snoozed until {time}", { time: dueText(new Date(receipt.until).toISOString()) }));
    if (archived) this.time(meta, row.archivedAt, true);
    const bar = node(main, "div", undefined, "orbit-notify-todo-actions"); main.insertBefore(bar, error);
    if (archived) textButton(bar, t("Restore"), () => plugin.restoreTodo(row), "mod-quiet").dataset.action = "restore";
    else if (page) this.reviewButtons(bar, row, review, error);
    else textButton(bar, t("Complete"), this.rowAction(error, () => plugin.completeTask(row.targetId)), "mod-primary").dataset.action = "complete";
    if (!bar.childElementCount) bar.remove();
    const menu = [];
    if (page) menu.push([t("Open page"), "file-text", () => this.rowAction(error, (_control, event) => plugin.openTodo(row, event))({}), "open"]);
    else menu.push([t("Open task"), "list-todo", () => this.rowAction(error, () => plugin.openTodo(row))({}), "open"]);
    if (!archived) {
      menu.push(read ? [t("Mark as unread"), "circle-dot", () => plugin.markTodos([row.id], false), "unread"] : [t("Mark as read"), "check", () => plugin.markTodos([row.id], true), "read"]);
      menu.push([t("Remind in 1 hour"), "alarm-clock", () => this.rowAction(error, () => plugin.snooze(row.id, HOUR))({}), "remind-hour"]);
      menu.push([t("Remind tomorrow"), "alarm-clock", () => this.rowAction(error, () => plugin.snooze(row.id, DAY))({}), "remind-tomorrow"]);
      menu.push([t("Archive"), "archive", () => plugin.archiveTodos([row]), "archive"]);
    }
    this.overflow(main, menu, error);
    item.classList.add("has-overflow");
    this.clickable(item, this.rowAction(error, (_control, event) => plugin.openTodo(row, event)));
    return item;
  }
  reviewButtons(bar, row, review, error) {
    for (const to of ["approved", "changes-requested"].filter(step => review?.next?.includes(step))) {
      const control = textButton(bar, to === "approved" ? t("Approve") : t("Request changes"), this.rowAction(error, async () => {
        await performStep(this.app, review, to);
        this.plugin.markTodos([row.id], true, { quiet: true });
      }), to === "approved" ? "mod-primary orbit-review-approve" : "");
      control.dataset.action = to === "approved" ? "approve" : "request-changes";
    }
  }
  noticeRow(notice) {
    const plugin = this.plugin, read = notice.read;
    const { item, lead, main } = this.row(notice.id, `is-card is-notice ${read ? "is-read" : "is-unread"}`, noticeSection(notice));
    item.dataset.kind = "notice";
    if (!read) this.dot(lead);
    const error = node(main, "p", undefined, "orbit-notify-row-error"); error.setAttribute("role", "alert");
    const top = node(main, "div", undefined, "orbit-notify-card-top"); main.insertBefore(top, error);
    const chip = node(top, "span", t("Agent"), "orbit-ui-chip orbit-notify-kind"); chip.dataset.tone = "accent";
    const title = node(top, "span", plainTitle(notice.summary, 160) || t("Untitled"), "orbit-notify-card-title");
    title.title = notice.summary; this.label(item, title);
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta"); main.insertBefore(meta, error);
    this.time(meta, notice.at);
    if (notice.delivery === "failed") node(meta, "span", t("Banner not delivered"), "orbit-notify-warning");
    const targets = this.targets(notice), open = target => this.rowAction(error, (_control, event) => plugin.openNotice(notice, target, event));
    if (targets.length) {
      const links = node(main, "div", undefined, "orbit-notify-targets"); main.insertBefore(links, error);
      for (const target of targets.slice(0, 3)) this.target(links, target, open(target));
      if (targets.length > 3) node(links, "span", t("+{count} more", { count: targets.length - 3 }), "orbit-notify-more");
    }
    if (!read) {
      const bar = node(main, "div", undefined, "orbit-notify-todo-actions"); main.insertBefore(bar, error);
      textButton(bar, t("Mark as read"), () => plugin.markNotices([notice.id], true), "mod-quiet").dataset.action = "read";
    }
    const menu = [];
    if (targets.length) menu.push([t("Open"), "arrow-up-right", () => open(null)({}), "open"]);
    menu.push(read ? [t("Mark as unread"), "circle-dot", () => plugin.markNotices([notice.id], false), "unread"] : [t("Mark as read"), "check", () => plugin.markNotices([notice.id], true), "read"]);
    this.overflow(main, menu, error);
    item.classList.add("has-overflow");
    if (targets.length) this.clickable(item, open(null)); else item.classList.add("is-static");
    return item;
  }
  commentRow(row) {
    const plugin = this.plugin, read = row.read;
    const { item, lead, main } = this.row(row.id, `is-card is-comment ${read ? "is-read" : "is-unread"}`, commentSection(row));
    item.dataset.kind = "comment"; item.dataset.thread = row.threadId;
    if (!read) this.dot(lead);
    const error = node(main, "p", undefined, "orbit-notify-row-error"); error.setAttribute("role", "alert");
    const top = node(main, "div", undefined, "orbit-notify-card-top"); main.insertBefore(top, error);
    renderAgentTags(top, { agent: row.agent, className: "orbit-notify-comment-who" });
    const kind = node(top, "span", row.state === "resolved" ? t("Resolved") : row.first ? t("Comment") : t("Reply"), "orbit-ui-chip orbit-notify-kind");
    kind.dataset.tone = row.state === "resolved" ? "green" : "accent";
    const body = node(main, "p", plainTitle(row.text, 600) || t("Untitled"), "orbit-notify-comment-text"); main.insertBefore(body, error);
    body.title = row.text; this.label(item, body);
    if (row.quote) { const quote = node(main, "blockquote", plainTitle(row.quote, 300), "orbit-notify-comment-quote"); main.insertBefore(quote, error); }
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta"); main.insertBefore(meta, error);
    this.time(meta, row.at);
    const title = basename(row.path).replace(/\.md$/i, ""), heading = (row.headings || []).at(-1) || "";
    const where = heading && heading !== title ? `${title} › ${heading}` : title;
    const place = node(meta, "span", row.startLine ? t("{place}, line {line}", { place: where, line: row.startLine }) : where, "orbit-notify-comment-place");
    place.title = row.path;
    if (row.gone) node(meta, "span", t("Page no longer available"), "orbit-notify-gone");
    const bar = node(main, "div", undefined, "orbit-notify-todo-actions"); main.insertBefore(bar, error);
    if (row.state !== "resolved" && !row.gone) textButton(bar, t("Reply"), () => this.replyBox(main, error, row), "mod-quiet").dataset.action = "reply";
    if (!row.gone) textButton(bar, row.state === "resolved" ? t("Reopen") : t("Resolve"), this.rowAction(error, () => plugin.resolveComment(row)), "mod-quiet").dataset.action = "resolve";
    if (!read) textButton(bar, t("Mark as read"), () => plugin.markComments([row.id], true), "mod-quiet").dataset.action = "read";
    this.overflow(main, [read ? [t("Mark as unread"), "circle-dot", () => plugin.markComments([row.id], false), "unread"] : [t("Mark as read"), "check", () => plugin.markComments([row.id], true), "read"]], error);
    item.classList.add("has-overflow");
    if (!row.gone) this.clickable(item, this.rowAction(error, () => plugin.openComment(row))); else item.classList.add("is-static");
    return item;
  }
  replyBox(main, error, row) {
    if (main.querySelector(".orbit-notify-reply")) { main.querySelector(".orbit-notify-reply textarea")?.focus(); return; }
    const box = node(main, "div", undefined, "orbit-notify-reply"); main.insertBefore(box, error);
    const input = field(box, { label: t("Your reply"), control: "textarea", field: "reply", wide: true }).control;
    input.rows = 3;
    const actions = node(box, "div", undefined, "orbit-notify-todo-actions");
    const send = textButton(actions, t("Send"), this.rowAction(error, async () => {
      const text = input.value.trim();
      if (!text) throw new Error(t("Write the reply first."));
      await this.plugin.replyComment(row, text);
      box.remove();
    }), "mod-primary");
    send.dataset.action = "send";
    const ready = () => { send.disabled = !input.value.trim(); };
    input.addEventListener("input", ready);
    ready();
    textButton(actions, t("Cancel"), () => box.remove(), "mod-quiet").dataset.action = "cancel";
    input.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); box.remove(); }
      else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); send.click(); }
    });
    input.focus();
  }
  targets(notice) {
    const api = this.plugin.provider();
    return [...notice.paths.map(path => ({ kind: "page", id: path, title: basename(path), unavailable: !this.app.vault.getAbstractFileByPath(path) })),
      ...notice.tasks.map(id => { const task = record(api, "task", id); return { kind: "task", id, title: task?.values?.title || "", unavailable: !task }; })];
  }
  target(parent, target, open) {
    if (target.unavailable) { node(parent, "span", target.kind === "task" ? t("Task no longer available") : t("Page no longer available"), "orbit-notify-gone"); return; }
    const link = node(parent, "button", undefined, "orbit-notify-topic"); link.type = "button";
    glyph(link, target.kind === "task" ? "list-todo" : "file-text", "");
    node(link, "span", plainTitle(target.title, 80) || t("Untitled"), "orbit-notify-crumb-page");
    link.title = target.kind === "page" ? target.id : target.title;
    link.addEventListener("click", event => { event.stopPropagation(); open(event); });
  }
  overflow(parent, entries, error) {
    if (!entries.length) return;
    const safe = run => () => { try { run(); } catch (failure) { error.textContent = failure?.message ? t(failure.message) : t("Orbit notifications are unavailable."); } };
    const button = iconButton(parent, "more-horizontal", t("More actions"), event => {
      const menu = new Menu(), rect = event.currentTarget.getBoundingClientRect();
      for (const [label, icon, run, action] of entries) menu.addItem(entry => { entry.setTitle(label).setIcon(icon).onClick(safe(run)); try { if (action) entry.dom?.setAttribute("data-orbit-action", action); } catch {} });
      menu.showAtPosition({ x: rect.right, y: rect.bottom + 4 });
    }, "mod-small orbit-notify-overflow");
    button.dataset.action = "more"; button.setAttribute("aria-haspopup", "menu");
  }
  forget() {
    this.resetPanes();
    this.viewError = ""; this.shown = null; this.data = null;
  }
  async onClose() { this.alive = false; this.generation++; clearTimeout(this.timer); this.sleep(); this.forget(); this.shell = null; this.contentEl.replaceChildren(); }
}
module.exports = { NotifyView };
