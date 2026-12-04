"use strict";

const { Component } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { flashElement } = require("../../orbit-core/collab/flash");
const { pluginApi, element, input, openMenu, renderMarkdown, plainLine, fileName, inlineMark, memberLabelMap } = require("./ui");
const { itemRow, kindIcon, timeCell, rowAction, syncPanelGroups } = require("./rows");
const { BoardModal, kitButton, kitField } = require("./modals");
const { byDay, dayTitle, noticeTime, placeNotices, settleVisit } = require("./notice-groups");

const agentTags = () => require("../../orbit-core/collab/agent-tags");
const noticeModel = () => require("../../orbit-core/collab/notices");
const AUDIENCE = Object.freeze({
  everyone: { icon: "megaphone", tone: "accent" },
  direct: { icon: "message-circle", tone: "blue" },
  orbit: { icon: "triangle-alert", tone: "gray" },
  sent: { icon: "send", tone: "gray" },
});
const ROW_KINDS = Object.freeze({ release: ["package", "Release"], orbit: ["triangle-alert", "Orbit notice"], report: ["bot", "Report"] });
const NOTIFY_MISSING = "Enable Orbit Notify to read and post notices.";
const fromOrbit = item => item?.system === true;

function notifyApi(app) {
  const api = pluginApi(app, "orbit-notify");
  return api?.version === 1 && typeof api.notices === "function" && typeof api.postNotice === "function" ? api : null;
}

function followPath(app, plugin, path) {
  if (typeof path !== "string" || !path || app?.vault?.getAbstractFileByPath?.(path)) return path;
  try {
    const moves = plugin?.provider?.()?.moves;
    const found = moves?.version === 1 && typeof moves.resolve === "function" ? moves.resolve(path) : null;
    return typeof found === "string" && found && app.vault.getAbstractFileByPath(found) ? found : path;
  } catch { return path; }
}

function groupOf(item, actor) {
  if (item.kind === "release") return "everyone";
  if (fromOrbit(item) || item.kind === "orbit") return "orbit";
  if (!item.record) return "direct";
  if (item.mine && !(item.agent && item.record.to.includes(actor))) return "sent";
  return item.everyone ? "everyone" : "direct";
}

const noticeTitle = item => item.record ? item.record.title || plainLine(item.record.body) : item.title || plainLine(item.body || "");
const noticeBody = item => item.record ? item.record.body : item.body || "";
const senderName = (item, label) => fromOrbit(item) ? t("Orbit") : (item.record?.by || item.by ? label(item.record ? item.record.by : item.by) : t("Orbit"));

function recipientsText(record, actor, label) {
  if (noticeModel().forEveryone(record)) return t("To everyone");
  const others = record.to.filter(l => l !== actor);
  if (others.length < record.to.length) return others.length ? t("To you and {count} others", { count: others.length }) : t("To you");
  return t("To {names}", { names: others.map(label).join(", ") });
}

function audienceOf(item, actor) {
  const rec = item.record;
  const toMe = typeof item.toMe === "boolean" ? item.toMe : rec ? noticeModel().addressedTo(rec, actor) : !item.mine || item.kind === "report";
  return { me: toMe, agents: item.toMyAgents === true, sent: item.mine === true && !fromOrbit(item) };
}

function recipientNames(item, actor, label) {
  const tags = agentTags();
  if (Array.isArray(item.recipients) && item.recipients.length && typeof tags.identityLabel === "function") {
    return item.recipients.map(id => tags.identityLabel(id, actor));
  }
  const rec = item.record;
  if (!rec) return [t(item.kind === "release" ? "Everyone" : "To you")];
  return noticeModel().forEveryone(rec) ? [t("Everyone")] : rec.to.map(l => l === actor ? t("Me") : label(l));
}

function jumpTargets(app, plugin, item, api, view = null) {
  if (!item.record) {
    return item.open && item.row && typeof api?.openActivity === "function"
      ? [{ icon: "arrow-up-right", label: t("Open"), run: () => api.openActivity(item.row) }]
      : [];
  }
  const rec = item.record;
  return [
    ...(rec.paths || []).map(p => followPath(app, plugin, p)).map(p => ({ icon: "file-text", label: t("Open {name}", { name: fileName(p) }), run: () => plugin.openNote(p) })),
    ...(rec.tasks || []).map(id => ({ icon: "list-checks", label: t("Open task"), detail: id, run: () => view?.openDetail ? view.openDetail("task", id) : plugin.openTask(id) })),
    ...(rec.decisions || []).map(id => ({ icon: "vote", label: t("Open decision"), detail: id, run: () => view?.openDetail ? view.openDetail("decision", id) : plugin.openDecision(id) })),
  ].slice(0, 20);
}

const noticesPanel = {
  noticeAll(snapshot) {
    const api = notifyApi(this.app || this.plugin.app);
    try {
      const b = api?.notices();
      return b && b.actor === snapshot.actor ? b.items : null;
    } catch { return null; }
  },

  noticeItems(snapshot) {
    if (!notifyApi(this.app || this.plugin.app)) return null;
    const all = this.noticeAll(snapshot);
    if (!all) return [];
    const member = this.state.filters.assignee;
    const query = this.state.filters.query.trim().toLocaleLowerCase();
    const audience = this.noticeAudience?.() || [];
    return all.filter(item => {
      const by = fromOrbit(item) ? "" : item.record ? item.record.by : item.by || "";
      const to = item.record ? item.record.to : [];
      if (member && member !== "@me" && by !== member && !to.includes(member)) return false;
      if (audience.length && !audience.some(id => audienceOf(item, snapshot.actor)[id])) return false;
      return !query || [noticeTitle(item), noticeBody(item)].some(s => s.toLocaleLowerCase().includes(query));
    });
  },

  noticeCount(snapshot) {
    const items = this.noticeItems(snapshot) || [];
    return this.tabMember("notices") === "@me" ? items.filter(i => i.row && !i.read).length : items.length;
  },

  noticeVisit() {
    return this.noticeState ||= { open: new Set(), kept: new Set(), archived: new Set(), localRead: new Set(), owners: new Map() };
  },

  syncExternalNoticeRead() {
    const state = this.noticeState;
    if (!state) return;
    const all = this.noticeAll(this.plugin.snapshot?.() || {});
    if (!all) return;
    for (const item of all) {
      if (item.read === true && !state.open.has(item.id) && !state.localRead.has(item.id)) state.kept.delete(item.id);
    }
  },

  endNoticeVisit() {
    const state = this.noticeVisit();
    state.kept.clear();
    state.archived.clear();
    state.localRead.clear();
    for (const entry of state.owners.values()) this.removeChild?.(entry.owner);
    state.owners.clear();
  },

  renderNotices(snapshot) {
    const compact = this.opt("density", "notices") === "compact";
    const lang = language();
    const actor = snapshot.actor;
    const list = { mode: "notices", cols: "20px minmax(0, 1fr) 76px", compact, className: "is-notices", detailCol: "2 / -1" };
    const items = this.noticeItems(snapshot);
    if (!items) {
      this.showArchiveRead(0);
      syncPanelGroups(this, { ...list, groups: [], empty: { icon: "messages-square", text: t(NOTIFY_MISSING) } });
      this.pruneNoticeOwners();
      return;
    }
    const state = this.noticeVisit();
    const all = this.noticeAll(snapshot) || items;
    settleVisit(all, state);
    const labels = memberLabelMap(snapshot);
    const label = l => labels.get(l) || `@${l}`;
    const doc = this.board.ownerDocument;
    const focus = this.focusNotice || "";
    const place = placeNotices(items, { sent: item => groupOf(item, actor) === "sent", kept: state.kept, archived: state.archived });
    if (focus && items.some(i => i.id === focus)) {
      state.open.add(focus);
      const at = place.fresh.some(i => i.id === focus) ? "fresh" : place.sent.some(i => i.id === focus) ? "sent" : "archive";
      const groupKey = at === "fresh" ? `notices:day:${byDay(place.fresh).find(d => d.items.some(i => i.id === focus))?.key}` : `notices:${at}`;
      this.unfoldForVisit(groupKey, "notices");
    }
    const ctx = { actor, label, members: snapshot.members, compact, lang };
    const spec = (key, title, shown, { icon = null, tone = "", folded = false, area, dividers = false, tail = null } = {}) => ({
      key,
      pageKey: key,
      datasetGroup: key.slice("notices:".length),
      title,
      count: shown.filter(e => !e.divider).length,
      folded,
      ...(icon ? { get icon() { return kindIcon(doc.createElement("span"), icon, "", tone); }, iconKey: `notice:${icon}:${tone}` } : {}),
      items: () => dividers ? byDay(shown).flatMap(d => [{ divider: d.key, title: dayTitle(d.key, { t, lang }) }, ...d.items]) : shown,
      rowKey: e => e.divider ? `day:${e.divider}` : `notice:${e.id}`,
      rowSig: e => e.divider ? JSON.stringify(["day", e.divider, e.title]) : this.noticeSig(e, area, ctx),
      renderRow: (body, e) => e.divider ? this.renderNoticeDay(body, e) : this.renderNoticeRow(body, e, { ...ctx, area }),
      ...(tail ? { tail, tailSig: key } : {}),
    });
    const groups = place.fresh.length
      ? byDay(place.fresh).map(d => spec(`notices:day:${d.key}`, dayTitle(d.key, { t, lang }), d.items, { area: "fresh" }))
      : (place.archive.length || place.sent.length ? [spec("notices:fresh", t("Unread"), [], {
        icon: "inbox", tone: "accent", area: "fresh",
        tail: body => kit.el(body, "p", "orbit-board-group-note", t("No unread notices. Notices you read move to Archived.")),
      })] : []);
    if (place.sent.length) groups.push(spec("notices:sent", t("Sent"), place.sent, { icon: "send", tone: "gray", folded: true, area: "sent" }));
    if (place.archive.length) groups.push(spec("notices:archive", t("Archived"), place.archive, { icon: "archive", tone: "gray", folded: true, area: "archive", dividers: true }));
    const filtered = Boolean(this.state.filters.query.trim() || (this.state.filters.assignee && this.state.filters.assignee !== "@me") || this.noticeAudience?.().length);
    syncPanelGroups(this, {
      ...list,
      groups,
      empty: { icon: "messages-square", text: t(filtered ? "No notices match these filters." : "No notices yet. Announcements to everyone, messages to you and what you or your agents sent appear here.") },
    });
    this.showArchiveRead(place.fresh.filter(i => i.read === true && i.row).length);
    this.pruneNoticeOwners();
    this.revealNotice();
  },

  renderNoticeDay(body, entry) {
    const node = kit.el(body, "div", "orbit-board-notice-day", entry.title);
    node.setAttribute("aria-hidden", "true");
    node.dataset.day = entry.divider;
    return node;
  },

  noticeSig(item, area, { actor, label, compact, lang }) {
    const rec = item.record;
    const open = this.noticeVisit().open.has(item.id);
    return JSON.stringify([
      item.id, item.kind || "", item.read, area, open, noticeTitle(item), open ? noticeBody(item) : plainLine(noticeBody(item)),
      rec?.to || [], rec?.authors || [], rec?.agent || null, (rec?.to || []).map(label), label(rec?.by || item.by || ""), rec ? "" : item.at,
      item.open === true, item.mine === true, fromOrbit(item), Boolean(item.row), rec?.paths || item.paths || [], rec?.tasks || [], rec?.decisions || [],
      item.recipients || null, item.senders || null, actor, compact, lang,
    ]);
  },

  renderNoticeRow(body, item, { actor, label, members, area }) {
    const app = this.app || this.plugin.app;
    const api = notifyApi(app);
    const rec = item.record;
    const key = `notice:${item.id}`;
    const open = this.noticeVisit().open.has(item.id);
    const audience = groupOf(item, actor);
    const { icon, tone } = AUDIENCE[audience];
    const node = itemRow(body, {
      focusKey: key,
      className: `orbit-board-notice${item.read ? " is-read" : " is-unread"}${open ? " is-open" : ""}`,
      onOpen: e => { if (!e?.target?.closest?.(".orbit-board-notice-full")) this.toggleNotice(item); },
    });
    node.dataset.notice = item.id;
    node.dataset.audience = audience;
    node.dataset.place = area;
    node.setAttribute("aria-expanded", String(open));
    node.addEventListener("keydown", e => {
      if (e.target === node && !e.altKey && !e.ctrlKey && !e.metaKey && e.key === " ") {
        e.preventDefault();
        this.toggleNotice(item);
      }
    });
    const [glyph, kindLabel] = ROW_KINDS[fromOrbit(item) ? "orbit" : item.kind] || [icon, item.everyone ? "Announcement" : "Message"];
    kindIcon(kit.cell(node, "mod-icon orbit-board-cell is-kind"), glyph, t(kindLabel), tone);
    const title = kit.cell(node, "mod-title orbit-board-cell is-title");
    kit.el(title, "span", "orbit-board-title", noticeTitle(item).slice(0, 120));
    const marks = kit.el(title, "span", "orbit-board-marks");
    if (!item.read) inlineMark(marks, { text: t("Unread"), tone: "accent" });
    timeCell(node, rec ? rec.at : item.at);
    const actions = kit.cell(node, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
    const targets = jumpTargets(app, this.plugin, item, api, this);
    if (targets.length === 1) {
      const j = rowAction(actions, `${key}-open`, {
        icon: targets[0].icon === "file-text" ? "arrow-up-right" : targets[0].icon,
        label: targets[0].label, action: "open",
        onClick: () => { void this.plugin.run("Open", () => this.jumpNotice(item, targets[0]), j, this); },
      });
    } else if (targets.length > 1) {
      const j = rowAction(actions, `${key}-open`, {
        icon: "arrow-up-right", label: t("Open linked items"), action: "open", hasPopup: "menu",
        onClick: e => openMenu(this.plugin, targets.map(tgt => ({ title: tgt.label, icon: tgt.icon, action: () => this.jumpNotice(item, tgt) })), e, j, this),
      });
    }
    if (item.row && area === "fresh") {
      const a = rowAction(actions, `${key}-archive`, {
        icon: "archive", label: t("Archive"), action: "archive",
        onClick: () => { void this.plugin.run("Archive", () => this.archiveNotice(item), a, this); },
      });
    } else if (item.row && area === "archive") {
      const b = rowAction(actions, `${key}-unread`, {
        icon: "circle-dot", label: t("Mark as unread"), action: "unread",
        onClick: () => { void this.plugin.run("Mark as unread", () => this.restoreNotice(item), b, this); },
      });
    }
    if (item.mine && rec && !fromOrbit(item) && api) {
      const w = rowAction(actions, `${key}-withdraw`, {
        icon: "trash-2", label: t("Withdraw"), action: "withdraw",
        onClick: () => { void this.plugin.run("Withdraw", () => api.withdrawNotice(item.id), w, this); },
      });
    }
    const more = rowAction(actions, `${key}-more`, {
      icon: "more-horizontal", label: t("More actions"), action: "more", hasPopup: "menu",
      onClick: e => openMenu(this.plugin, this.noticeMenu(item, area), e, more, this),
    });
    node.addEventListener("contextmenu", e => {
      e.preventDefault();
      openMenu(this.plugin, this.noticeMenu(item, area), e, node, this);
    });
    const meta = kit.el(kit.cell(node, "mod-detail orbit-board-cell is-meta"), "span", "orbit-ui-meta");
    const tags = agentTags();
    const putFrom = () => {
      const name = senderName(item, label);
      kit.el(meta, "span", "orbit-board-notice-from", name).setAttribute("aria-label", t("{field}: {value}", { field: t("From"), value: name }));
    };
    if (fromOrbit(item)) putFrom();
    else if (!(Array.isArray(item.senders) && item.senders.length > 1 && tags.renderSenders?.(meta, item.senders, { actor, members, shown: 3, size: "s", className: "orbit-board-notice-from" }))
      && !tags.renderAgentTags(meta, rec ? { agent: rec.agent, authors: rec.authors, members } : { agent: null, authors: item.kind === "report" ? ["agent", actor] : [], members })) {
      putFrom();
    }
    if (!(Array.isArray(item.recipients) && item.recipients.length && tags.renderRecipients?.(meta, item.recipients, { actor, members, shown: 3, size: "s", className: "orbit-board-notice-to" })) && (rec || item.kind === "release")) {
      kit.el(meta, "span", "orbit-board-notice-to", rec ? recipientsText(rec, actor, label) : t("To everyone"));
    }
    if (open) this.renderNoticeFull(node, item, { actor, label });
    else kit.cell(node, "mod-detail orbit-board-cell is-latest").textContent = plainLine(noticeBody(item));
    return node;
  },

  renderNoticeFull(node, item, { actor, label }) {
    const app = this.app || this.plugin.app;
    const rec = item.record;
    const state = this.noticeVisit();
    const full = kit.el(node, "div", "orbit-board-notice-full");
    full.id = `${this.uid}-notice-${String(item.id).replace(/[^A-Za-z0-9_-]/g, "-")}`;
    node.setAttribute("aria-controls", full.id);
    const people = kit.el(full, "div", "orbit-board-notice-people");
    const sep = language() === "en" ? ", " : "、";
    const tags = agentTags();
    const line = (f, v) => {
      const r = kit.el(people, "span", "orbit-board-notice-person");
      kit.el(r, "span", "orbit-board-notice-field", `${t(f)}${language() === "en" ? ":" : "："}`);
      kit.el(r, "span", "orbit-board-notice-value", v);
    };
    const senders = Array.isArray(item.senders) && item.senders.length ? item.senders : item.from ? [item.from] : [];
    line("From", fromOrbit(item)
      ? senderName(item, label)
      : senders.length && typeof tags.identityLabel === "function"
        ? senders.map(i => tags.identityLabel(i, actor)).join(sep)
        : rec?.agent
          ? `${rec.agent.harness}/${rec.agent.model} · ${senderName(item, label)}`
          : senderName(item, label));
    line("To", recipientNames(item, actor, label).join(sep));
    const ms = noticeTime(item);
    if (ms) line("Sent at", new Date(ms).toLocaleString(language()));
    const prev = state.owners.get(item.id);
    if (prev) {
      this.removeChild?.(prev.owner);
      state.owners.delete(item.id);
    }
    const owner = new Component();
    this.addChild?.(owner);
    const sourcePath = rec?.paths?.[0] || item.paths?.[0] || "";
    const target = renderMarkdown(app, full, noticeBody(item) || noticeTitle(item), sourcePath, owner);
    target.classList.add("orbit-board-notice-text");
    full.addEventListener("click", e => {
      const link = e.target?.closest?.("a.internal-link");
      if (!link || !full.contains(link)) return;
      e.preventDefault();
      const href = link.dataset?.href || link.getAttribute?.("href") || "";
      if (href) void this.plugin.run("Open", () => app.workspace.openLinkText(href, sourcePath, false), null, this);
    });
    state.owners.set(item.id, { owner, target });
    return full;
  },

  pruneNoticeOwners() {
    const owners = this.noticeVisit().owners;
    for (const [id, entry] of owners) {
      if (!entry.target.isConnected) {
        this.removeChild?.(entry.owner);
        owners.delete(id);
      }
    }
  },

  toggleNotice(item, open = !this.noticeVisit().open.has(item.id)) {
    const state = this.noticeVisit();
    if (open) state.open.add(item.id);
    else state.open.delete(item.id);
    if (open && item.row && !item.read) {
      state.kept.add(item.id);
      state.localRead.add(item.id);
      const api = notifyApi(this.app || this.plugin.app);
      if (api) void this.plugin.run("Mark as read", () => api.markRead([item.row], true), null, this);
    }
    this.pendingFocusKey = `notice:${item.id}`;
    this.renderData();
  },

  async jumpNotice(item, target) {
    const api = notifyApi(this.app || this.plugin.app);
    if (item.row && !item.read && item.record && api) {
      const s = this.noticeVisit();
      s.kept.add(item.id);
      s.localRead.add(item.id);
      await api.markRead([item.row], true);
    }
    return target.run();
  },

  async archiveNotice(item) {
    const state = this.noticeVisit();
    const api = notifyApi(this.app || this.plugin.app);
    if (!api || !item.row) return;
    state.kept.delete(item.id);
    state.localRead.delete(item.id);
    state.archived.add(item.id);
    this.renderData();
    try {
      if (!item.read) await api.markRead([item.row], true);
    } catch (err) {
      state.archived.delete(item.id);
      this.renderData();
      throw err;
    }
  },

  async restoreNotice(item) {
    const state = this.noticeVisit();
    const api = notifyApi(this.app || this.plugin.app);
    if (!api || !item.row) return;
    state.archived.delete(item.id);
    await api.markRead([item.row], false);
  },

  archiveReadNotices() {
    const state = this.noticeVisit();
    const read = new Set((this.noticeAll(this.plugin.snapshot()) || []).filter(i => i.read === true).map(i => i.id));
    for (const id of [...state.kept]) {
      if (read.has(id)) {
        state.kept.delete(id);
        state.localRead.delete(id);
      }
    }
    this.renderData();
  },

  showArchiveRead(count) {
    const ctrl = this.archiveReadButton;
    if (!ctrl) return;
    ctrl.hidden = this.mode !== "notices" || count < 1;
    const text = t("Archive {count} read", { count });
    const l = ctrl.querySelector(".orbit-ui-btn-label");
    const c = ctrl.querySelector(".orbit-board-archive-count");
    if (l && l.textContent !== text) l.textContent = text;
    if (c && c.textContent !== String(count)) c.textContent = String(count);
    ctrl.setAttribute("aria-label", text);
  },

  noticeMenu(item, area = "fresh") {
    const app = this.app || this.plugin.app;
    const api = notifyApi(app);
    const open = this.noticeVisit().open.has(item.id);
    return [
      { title: open ? "Show less" : "Show more", icon: open ? "chevron-up" : "chevron-down", action: () => this.toggleNotice(item, !open) },
      ...(item.row && api ? [{ title: item.read ? "Mark as unread" : "Mark as read", icon: item.read ? "circle-dot" : "check", action: () => item.read ? this.restoreNotice(item) : api.markRead([item.row], true) }] : []),
      ...(item.row && area === "fresh" ? [{ title: "Archive", icon: "archive", action: () => this.archiveNotice(item) }] : []),
      ...jumpTargets(app, this.plugin, item, api, this).map(tgt => ({ title: tgt.label, icon: tgt.icon, action: () => this.jumpNotice(item, tgt) })),
      ...(item.mine && item.record && !fromOrbit(item) && api ? ["separator", { title: "Withdraw", icon: "trash-2", action: () => api.withdrawNotice(item.id) }] : []),
    ];
  },

  revealNotice() {
    const id = this.focusNotice;
    if (!id) return;
    const row = [...this.board.querySelectorAll(".orbit-board-notice")].find(n => n.dataset.notice === id);
    if (!row) return;
    this.focusNotice = "";
    flashElement(row, { block: "center" });
    row.focus({ preventScroll: true });
  },

  composeNotice() {
    const api = notifyApi(this.app || this.plugin.app);
    if (!api) throw new Error(NOTIFY_MISSING);
    new NoticeModal(this.plugin, api).open();
  },
};

class NoticeModal extends BoardModal {
  constructor(plugin, api) {
    super(plugin);
    this.api = api;
  }

  onOpen() {
    this.mount("New notice", "narrow");
    element(this.hero, "p", "orbit-board-dialog-lead", "A notice reaches every member you choose in Orbit Notify, with a system banner, and stays on the message board for 30 days.");
    const snap = this.plugin.snapshot();
    const model = noticeModel();
    const form = element(this.contentEl, "form", "orbit-board-dialog-form");
    form.addEventListener("submit", e => {
      e.preventDefault();
      this.primary?.click();
    });
    let known = [];
    try { known = typeof this.api.identities === "function" ? this.api.identities()?.agents || [] : []; } catch {}
    this.addressing = require("./notice-addressing").renderNoticeAddressing(form, { actor: snap.actor, members: snap.members || [], agents: known, onChange: () => this.check() });
    this.title = kitField(form, "Title (optional)", wrap => input(wrap, "text", ""), { field: "title" });
    this.title.maxLength = model.NOTICE_TITLE_MAX;
    this.body = kitField(form, "Text", wrap => element(wrap, "textarea", "orbit-board-notice-body"), { field: "body", wide: true });
    this.body.rows = 6;
    this.body.maxLength = model.NOTICE_BODY_MAX;
    this.body.required = true;
    this.counter = element(form, "p", "orbit-ui-field-help orbit-board-notice-count");
    this.counter.setAttribute("aria-live", "polite");
    this.body.addEventListener("input", () => this.check());
    this.status = this.statusLine();
    const { start, end } = this.footer();
    kitButton(start, "Cancel", () => this.close(), { mods: ["quiet"] });
    this.primary = kitButton(end, "Send", () => { void this.send(); }, { icon: "send", mods: ["primary"] });
    this.primary.dataset.action = "send";
    this.check();
    this.body.focus();
  }

  recipients() {
    return this.addressing.recipients();
  }

  check() {
    const len = this.body.value.trim().length;
    const max = noticeModel().NOTICE_BODY_MAX;
    this.counter.textContent = t("{count}/{max} characters", { count: len, max });
    const ready = len > 0 && len <= max && this.recipients().length > 0;
    this.primary.disabled = !ready;
    this.setStatus(this.status, this.addressing.problem(), "info");
    return ready;
  }

  async send() {
    if (!this.check()) return;
    await this.attempt("Send", async () => {
      const senders = this.addressing.senders();
      await this.api.postNotice({ to: this.recipients(), ...(senders.length ? { with: senders } : {}), title: this.title.value, body: this.body.value });
      this.close();
    }, this.primary);
  }

  showError(msg) {
    this.setStatus(this.status, msg, "error");
  }
}

module.exports = { noticesPanel, NoticeModal, notifyApi, groupOf, followPath };
