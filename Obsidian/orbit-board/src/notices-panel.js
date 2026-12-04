"use strict";

const { Component } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { flashElement } = require("../../orbit-core/collab/flash");
const { element, input, openMenu, renderMarkdown } = require("./ui");
const { itemRow, kindIcon, timeCell, syncPanelGroups } = require("./rows");
const { plainLine } = require("./posts-panel");
const { BoardModal, kitButton, kitField } = require("./modals");
const { byDay, dayTitle, noticeTime, placeNotices, settleVisit } = require("./notice-groups");

const agentTags = () => require("../../orbit-core/collab/agent-tags");
const noticeModel = () => require("../../orbit-core/collab/notices");
const inlineMark = (parent, options) => require("../../orbit-core/ui/controls").inlineMark(parent, options);
const NOTICE_GROUPS = Object.freeze([
  ["everyone", "megaphone", "accent", "Announcements"],
  ["direct", "message-circle", "blue", "Messages to me"],
  ["orbit", "triangle-alert", "gray", "From Orbit"],
  ["sent", "send", "gray", "Sent"],
]);
const AUDIENCE = Object.freeze(Object.fromEntries(NOTICE_GROUPS.map(([key, icon, tone, title]) => [key, Object.freeze({ icon, tone, title })])));
const ROW_KINDS = Object.freeze({ release: ["package", "Release"], orbit: ["triangle-alert", "Orbit notice"], report: ["bot", "Report"] });
const NOTIFY_MISSING = "Enable Orbit Notify to read and post notices.";
const FULL = ".orbit-board-notice-full";
const TARGETS_MAX = 20;

function notifyApi(app) {
  const api = app?.plugins?.plugins?.["orbit-notify"]?.api;
  return api?.version === 1 && typeof api.notices === "function" && typeof api.postNotice === "function" ? api : null;
}
function followPath(app, plugin, path) {
  if (typeof path !== "string" || !path || app?.vault?.getAbstractFileByPath?.(path)) return path;
  try {
    const moves = plugin?.provider?.()?.moves, found = moves?.version === 1 && typeof moves.resolve === "function" ? moves.resolve(path) : null;
    return typeof found === "string" && found && app.vault.getAbstractFileByPath(found) ? found : path;
  } catch { return path; }
}
function groupOf(item, actor) {
  if (item.kind === "release") return "everyone";
  if (item.kind === "orbit") return "orbit";
  if (!item.record) return "direct";
  if (item.mine && !(item.agent && item.record.to.includes(actor))) return "sent";
  return item.everyone ? "everyone" : "direct";
}
function noticeTitle(item) {
  return item.record ? item.record.title || plainLine(item.record.body) : item.title || plainLine(item.body || "");
}
function noticeBody(item) {
  return item.record ? item.record.body : item.body || "";
}
function recipientsText(record, actor, label) {
  if (noticeModel().forEveryone(record)) return t("To everyone");
  const others = record.to.filter(login => login !== actor);
  if (others.length < record.to.length) return others.length ? t("To you and {count} others", { count: others.length }) : t("To you");
  return t("To {names}", { names: others.map(label).join(", ") });
}
function audienceOf(item, actor) {
  const record = item.record;
  const toMe = typeof item.toMe === "boolean" ? item.toMe : record ? noticeModel().addressedTo(record, actor) : !item.mine || item.kind === "report";
  return { me: toMe, agents: item.toMyAgents === true, sent: item.mine === true };
}
function recipientNames(item, actor, label) {
  const tags = agentTags();
  if (Array.isArray(item.recipients) && item.recipients.length && typeof tags.identityLabel === "function") return item.recipients.map(identity => tags.identityLabel(identity, actor));
  const record = item.record;
  if (!record) return [t(item.kind === "release" ? "Everyone" : "To you")];
  if (noticeModel().forEveryone(record)) return [t("Everyone")];
  return record.to.map(login => (login === actor ? t("Me") : label(login)));
}
function senderName(item, label) {
  const by = item.record ? item.record.by : item.by;
  return by ? label(by) : t("Orbit");
}
function jumpTargets(app, plugin, item, api) {
  if (!item.record) return item.open && item.row && typeof api?.openActivity === "function" ? [{ icon: "arrow-up-right", label: t("Open"), run: () => api.openActivity(item.row) }] : [];
  const record = item.record, name = path => path.split("/").at(-1).replace(/\.md$/i, "");
  return [
    ...(record.paths || []).map(path => followPath(app, plugin, path)).map(path => ({ icon: "file-text", label: t("Open {name}", { name: name(path) }), run: () => plugin.openNote(path) })),
    ...(record.tasks || []).map(id => ({ icon: "list-checks", label: t("Open task"), detail: id, run: () => plugin.openTask(id) })),
    ...(record.decisions || []).map(id => ({ icon: "vote", label: t("Open decision"), detail: id, run: () => plugin.openDecision(id) })),
  ].slice(0, TARGETS_MAX);
}

const noticesPanel = {
  noticeItems(snapshot) {
    const api = notifyApi(this.app || this.plugin.app);
    if (!api) return null;
    let board = null;
    try { board = api.notices(); } catch { board = null; }
    if (!board || board.actor !== snapshot.actor) return [];
    const member = this.state.filters.assignee, query = this.state.filters.query.trim().toLocaleLowerCase(), audience = this.noticeAudience?.() || [];
    return board.items.filter(item => {
      const by = item.record ? item.record.by : item.by || "", to = item.record ? item.record.to : [];
      if (member && member !== "@me" && !(by === member || to.includes(member))) return false;
      if (audience.length) { const of = audienceOf(item, board.actor); if (!audience.some(id => of[id])) return false; }
      return !query || [noticeTitle(item), noticeBody(item)].some(text => text.toLocaleLowerCase().includes(query));
    });
  },

  noticeCount(snapshot) {
    const items = this.noticeItems(snapshot) || [];
    return this.tabMember("notices") === "@me" ? items.filter(item => item.row && !item.read).length : items.length;
  },

  noticeVisit() {
    return (this.noticeState ||= { open: new Set(), kept: new Set(), archived: new Set(), owners: new Map() });
  },

  endNoticeVisit() {
    const state = this.noticeVisit();
    state.kept.clear(); state.archived.clear();
  },

  renderNotices(snapshot) {
    const compact = this.opt("density", "notices") === "compact", lang = language(), actor = snapshot.actor;
    const list = { mode: "notices", cols: "20px minmax(0, 1fr) 76px", compact, className: "is-notices", detailCol: "2 / -1" };
    const items = this.noticeItems(snapshot);
    if (!items) { this.showArchiveRead(0); syncPanelGroups(this, { ...list, groups: [], empty: { icon: "messages-square", text: t(NOTIFY_MISSING) } }); this.pruneNoticeOwners(); return; }
    const state = this.noticeVisit(), all = this.noticeAll(snapshot) || items;
    settleVisit(all, state);
    const labels = new Map((snapshot.members || []).map(member => [member.id, member.values?.label || ""]));
    const label = login => labels.get(login) || `@${login}`;
    const doc = this.board.ownerDocument, focus = this.focusNotice || "";
    const place = placeNotices(items, { sent: item => groupOf(item, actor) === "sent", kept: state.kept, archived: state.archived });
    const where = id => (place.fresh.some(item => item.id === id) ? "fresh" : place.sent.some(item => item.id === id) ? "sent" : "archive");
    if (focus && items.some(item => item.id === focus)) {
      state.open.add(focus);
      const at = where(focus);
      if (at !== "fresh") this.unfoldForVisit(`notices:${at}`, "notices");
      else this.unfoldForVisit(`notices:day:${byDay(place.fresh).find(day => day.items.some(item => item.id === focus))?.key}`, "notices");
    }
    const context = { actor, label, members: snapshot.members, compact, lang };
    const spec = (key, title, shown, { icon = null, tone = "", folded = false, area, dividers = false, tail = null } = {}) => ({
      key, pageKey: key, datasetGroup: key.slice("notices:".length), title, count: shown.filter(entry => !entry.divider).length, folded,
      ...(icon ? { get icon() { return kindIcon(doc.createElement("span"), icon, "", tone); }, iconKey: `notice:${icon}:${tone}` } : {}),
      items: () => (dividers ? this.withDayDividers(shown, lang) : shown),
      rowKey: entry => (entry.divider ? `day:${entry.divider}` : `notice:${entry.id}`),
      rowSig: entry => (entry.divider ? JSON.stringify(["day", entry.divider, entry.title]) : this.noticeSig(entry, area, context)),
      renderRow: (body, entry) => (entry.divider ? this.renderNoticeDay(body, entry) : this.renderNoticeRow(body, entry, { ...context, area })),
      ...(tail ? { tail, tailSig: key } : {}),
    });
    const groups = place.fresh.length
      ? byDay(place.fresh).map(day => spec(`notices:day:${day.key}`, dayTitle(day.key, { t, lang }), day.items, { area: "fresh" }))
      : (place.archive.length || place.sent.length ? [spec("notices:fresh", t("Unread"), [], { icon: "inbox", tone: "accent", area: "fresh",
        tail: body => kit.el(body, "p", "orbit-board-group-note", t("No unread notices. Notices you read move to Archived.")) })] : []);
    if (place.sent.length) groups.push(spec("notices:sent", t("Sent"), place.sent, { icon: "send", tone: "gray", folded: true, area: "sent" }));
    if (place.archive.length) groups.push(spec("notices:archive", t("Archived"), place.archive, { icon: "archive", tone: "gray", folded: true, area: "archive", dividers: true }));
    syncPanelGroups(this, { ...list, groups, empty: { icon: "messages-square", text: t(this.state.filters.query.trim() || (this.state.filters.assignee && this.state.filters.assignee !== "@me") || this.noticeAudience?.().length
      ? "No notices match these filters." : "No notices yet. Announcements to everyone, messages to you and what you or your agents sent appear here.") } });
    this.showArchiveRead(place.fresh.filter(item => item.read === true && item.row).length);
    this.pruneNoticeOwners();
    this.revealNotice();
  },

  noticeAll(snapshot) {
    const api = notifyApi(this.app || this.plugin.app);
    try { const board = api?.notices(); return board && board.actor === snapshot.actor ? board.items : null; } catch { return null; }
  },

  withDayDividers(items, lang) {
    return byDay(items).flatMap(day => [{ divider: day.key, title: dayTitle(day.key, { t, lang }) }, ...day.items]);
  },

  renderNoticeDay(body, entry) {
    const node = kit.el(body, "div", "orbit-board-notice-day", entry.title);
    node.setAttribute("aria-hidden", "true");
    node.dataset.day = entry.divider;
    return node;
  },

  noticeSig(item, area, { actor, label, compact, lang }) {
    const record = item.record, open = this.noticeVisit().open.has(item.id);
    return JSON.stringify([item.id, item.kind || "", item.read, area, open, noticeTitle(item), open ? noticeBody(item) : plainLine(noticeBody(item)), record?.to || [], record?.authors || [], record?.agent || null,
      (record?.to || []).map(label), label(record?.by || item.by || ""), record ? "" : item.at, item.open === true, item.mine === true, Boolean(item.row),
      record?.paths || item.paths || [], record?.tasks || [], record?.decisions || [], (item.recipients || []).map(identity => JSON.stringify(identity)),
      (item.senders || []).map(identity => JSON.stringify(identity)), actor, compact, lang]);
  },

  renderNoticeRow(body, item, { actor, label, members, area }) {
    const app = this.app || this.plugin.app, api = notifyApi(app), record = item.record, key = `notice:${item.id}`, open = this.noticeVisit().open.has(item.id);
    const audience = groupOf(item, actor), { icon, tone } = AUDIENCE[audience];
    const node = itemRow(body, { focusKey: key, className: `orbit-board-notice${item.read ? " is-read" : " is-unread"}${open ? " is-open" : ""}`,
      onOpen: event => { if (!event?.target?.closest?.(FULL)) this.toggleNotice(item); } });
    node.dataset.notice = item.id; node.dataset.audience = audience; node.dataset.place = area;
    node.setAttribute("aria-expanded", String(open));
    node.addEventListener("keydown", event => {
      if (event.target !== node || event.altKey || event.ctrlKey || event.metaKey || event.key !== " ") return;
      event.preventDefault();
      this.toggleNotice(item);
    });
    const [glyph, kindLabel] = ROW_KINDS[item.kind] || [icon, item.everyone ? "Announcement" : "Message"];
    kindIcon(kit.cell(node, "mod-icon orbit-board-cell is-kind"), glyph, t(kindLabel), tone);
    const title = kit.cell(node, "mod-title orbit-board-cell is-title");
    kit.el(title, "span", "orbit-board-title", noticeTitle(item).slice(0, 120));
    const marks = kit.el(title, "span", "orbit-board-marks");
    if (!item.read) inlineMark(marks, { text: t("Unread"), tone: "accent" });
    timeCell(node, record ? record.at : item.at);
    const actions = kit.cell(node, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
    const button = (action, iconName, name, run, extra = {}) => {
      const control = kit.iconButton(actions, { icon: iconName, label: name, size: "small", onClick: run, ...extra });
      control.dataset.focusKey = `${key}-${action}`; control.dataset.action = action;
      return control;
    };
    const targets = jumpTargets(app, this.plugin, item, api);
    if (targets.length === 1) {
      const jump = button("open", targets[0].icon === "file-text" ? "arrow-up-right" : targets[0].icon, targets[0].label, () => { void this.plugin.run("Open", () => this.jumpNotice(item, targets[0]), jump, this); });
    } else if (targets.length > 1) {
      const jump = button("open", "arrow-up-right", t("Open linked items"), event => openMenu(this.plugin, targets.map(target => ({ title: target.label, icon: target.icon, action: () => this.jumpNotice(item, target) })), event, jump, this));
      jump.setAttribute("aria-haspopup", "menu");
    }
    if (item.row && area === "fresh") {
      const archive = button("archive", "archive", t("Archive"), () => { void this.plugin.run("Archive", () => this.archiveNotice(item), archive, this); });
    } else if (item.row && area === "archive") {
      const back = button("unread", "circle-dot", t("Mark as unread"), () => { void this.plugin.run("Mark as unread", () => this.restoreNotice(item), back, this); });
    }
    if (item.mine && record) {
      const withdraw = button("withdraw", "trash-2", t("Withdraw"), () => { void this.plugin.run("Withdraw", () => api.withdrawNotice(item.id), withdraw, this); });
    }
    const more = button("more", "more-horizontal", t("More actions"), event => openMenu(this.plugin, this.noticeMenu(item, area), event, more, this));
    more.setAttribute("aria-haspopup", "menu");
    node.addEventListener("contextmenu", event => { event.preventDefault(); openMenu(this.plugin, this.noticeMenu(item, area), event, node, this); });
    const meta = kit.el(kit.cell(node, "mod-detail orbit-board-cell is-meta"), "span", "orbit-ui-meta");
    this.renderNoticeSender(meta, item, { actor, label, members });
    this.renderNoticeRecipients(meta, item, { actor, label, members });
    if (open) this.renderNoticeFull(node, item, { actor, label });
    else {
      const line = kit.cell(node, "mod-detail orbit-board-cell is-latest");
      line.textContent = plainLine(noticeBody(item));
    }
    return node;
  },

  renderNoticeSender(meta, item, { actor, label, members }) {
    const record = item.record, tags = agentTags();
    if (Array.isArray(item.senders) && item.senders.length > 1 && typeof tags.renderSenders === "function"
      && tags.renderSenders(meta, item.senders, { actor, members, shown: 3, size: "s", className: "orbit-board-notice-from" })) return;
    if (agentTags().renderAgentTags(meta, record ? { agent: record.agent, authors: record.authors, members } : { agent: null, authors: item.kind === "report" ? ["agent", actor] : [], members })) return;
    const name = senderName(item, label), from = kit.el(meta, "span", "orbit-board-notice-from", name);
    from.setAttribute("aria-label", t("{field}: {value}", { field: t("From"), value: name }));
  },

  renderNoticeRecipients(meta, item, { actor, label, members }) {
    const tags = agentTags();
    if (Array.isArray(item.recipients) && item.recipients.length && typeof tags.renderRecipients === "function") {
      const shown = tags.renderRecipients(meta, item.recipients, { actor, members, shown: 3, size: "s", className: "orbit-board-notice-to" });
      if (shown) return;
    }
    if (item.record || item.kind === "release") kit.el(meta, "span", "orbit-board-notice-to", item.record ? recipientsText(item.record, actor, label) : t("To everyone"));
  },

  renderNoticeFull(node, item, { actor, label }) {
    const app = this.app || this.plugin.app, record = item.record, state = this.noticeVisit();
    const full = kit.el(node, "div", "orbit-board-notice-full");
    full.id = `${this.uid}-notice-${String(item.id).replace(/[^A-Za-z0-9_-]/g, "-")}`;
    node.setAttribute("aria-controls", full.id);
    const people = kit.el(full, "div", "orbit-board-notice-people");
    const line = (field, value) => {
      const row = kit.el(people, "span", "orbit-board-notice-person");
      kit.el(row, "span", "orbit-board-notice-field", `${t(field)}${language() === "en" ? ":" : "："}`);
      kit.el(row, "span", "orbit-board-notice-value", value);
    };
    const tags = agentTags(), agent = record?.agent, separator = language() === "en" ? ", " : "、";
    const senders = Array.isArray(item.senders) && item.senders.length ? item.senders : item.from ? [item.from] : [];
    line("From", senders.length && typeof tags.identityLabel === "function" ? senders.map(identity => tags.identityLabel(identity, actor)).join(separator)
      : agent ? `${agent.harness}/${agent.model} · ${senderName(item, label)}` : senderName(item, label));
    line("To", recipientNames(item, actor, label).join(separator));
    const ms = noticeTime(item);
    if (ms) line("Sent at", new Date(ms).toLocaleString(language()));
    const previous = state.owners.get(item.id);
    if (previous) { this.removeChild?.(previous.owner); state.owners.delete(item.id); }
    const owner = new Component();
    this.addChild?.(owner);
    const text = noticeBody(item) || noticeTitle(item);
    const sourcePath = record?.paths?.[0] || item.paths?.[0] || "";
    const target = renderMarkdown(app, full, text, sourcePath, owner);
    target.classList.add("orbit-board-notice-text");
    full.addEventListener("click", event => {
      const link = event.target?.closest?.("a.internal-link");
      if (!link || !full.contains(link)) return;
      event.preventDefault();
      const href = link.dataset?.href || link.getAttribute?.("href") || "";
      if (href) void this.plugin.run("Open", () => app.workspace.openLinkText(href, sourcePath, false), null, this);
    });
    state.owners.set(item.id, { owner, target });
    return full;
  },

  pruneNoticeOwners() {
    const owners = this.noticeVisit().owners;
    for (const [id, entry] of owners) if (!entry.target.isConnected) { this.removeChild?.(entry.owner); owners.delete(id); }
  },

  toggleNotice(item, open = !this.noticeVisit().open.has(item.id)) {
    const state = this.noticeVisit();
    if (open) state.open.add(item.id); else state.open.delete(item.id);
    if (open && item.row && !item.read) {
      state.kept.add(item.id);
      const api = notifyApi(this.app || this.plugin.app);
      if (api) void this.plugin.run("Mark as read", () => api.markRead([item.row], true), null, this);
    }
    this.pendingFocusKey = `notice:${item.id}`;
    this.renderData();
  },

  async jumpNotice(item, target) {
    const api = notifyApi(this.app || this.plugin.app);
    if (item.row && !item.read && item.record && api) { this.noticeVisit().kept.add(item.id); await api.markRead([item.row], true); }
    return target.run();
  },

  async archiveNotice(item) {
    const state = this.noticeVisit(), api = notifyApi(this.app || this.plugin.app);
    if (!api || !item.row) return;
    state.kept.delete(item.id); state.archived.add(item.id);
    this.renderData();
    try { if (!item.read) await api.markRead([item.row], true); }
    catch (error) { state.archived.delete(item.id); this.renderData(); throw error; }
  },

  async restoreNotice(item) {
    const state = this.noticeVisit(), api = notifyApi(this.app || this.plugin.app);
    if (!api || !item.row) return;
    state.archived.delete(item.id);
    await api.markRead([item.row], false);
  },

  archiveReadNotices() {
    const state = this.noticeVisit(), items = this.noticeAll(this.plugin.snapshot()) || [];
    const read = new Set(items.filter(item => item.read === true).map(item => item.id));
    for (const id of [...state.kept]) if (read.has(id)) state.kept.delete(id);
    this.renderData();
  },

  showArchiveRead(count) {
    const control = this.archiveReadButton;
    if (!control) return;
    control.hidden = this.mode !== "notices" || count < 1;
    const text = t("Archive {count} read", { count });
    const labelEl = control.querySelector(".orbit-ui-btn-label");
    if (labelEl && labelEl.textContent !== text) labelEl.textContent = text;
    control.setAttribute("aria-label", text);
  },

  noticeMenu(item, area = "fresh") {
    const app = this.app || this.plugin.app, api = notifyApi(app), record = item.record, open = this.noticeVisit().open.has(item.id);
    return [
      { title: open ? "Show less" : "Show more", icon: open ? "chevron-up" : "chevron-down", action: () => this.toggleNotice(item, !open) },
      ...(item.row ? [{ title: item.read ? "Mark as unread" : "Mark as read", icon: item.read ? "circle-dot" : "check", action: () => (item.read ? this.restoreNotice(item) : api.markRead([item.row], true)) }] : []),
      ...(item.row && area === "fresh" ? [{ title: "Archive", icon: "archive", action: () => this.archiveNotice(item) }] : []),
      ...jumpTargets(app, this.plugin, item, api).map(target => ({ title: target.label, icon: target.icon, action: () => this.jumpNotice(item, target) })),
      ...(item.mine && record ? ["separator", { title: "Withdraw", icon: "trash-2", action: () => api.withdrawNotice(item.id) }] : []),
    ];
  },

  revealNotice() {
    const id = this.focusNotice;
    if (!id) return;
    const row = [...this.board.querySelectorAll(".orbit-board-notice")].find(node => node.dataset.notice === id);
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
  constructor(plugin, api) { super(plugin); this.api = api; }

  onOpen() {
    this.mount("New notice", "narrow");
    element(this.hero, "p", "orbit-board-dialog-lead", "A notice reaches every member you choose in Orbit Notify, with a system banner, and stays on the message board for 30 days.");
    const snapshot = this.plugin.snapshot(), actor = snapshot.actor, model = noticeModel();
    const members = (snapshot.members || []).filter(member => member.id && member.id !== actor);
    const form = element(this.contentEl, "form", "orbit-board-dialog-form");
    form.addEventListener("submit", event => { event.preventDefault(); this.primary?.click(); });
    this.to = "everyone";
    const toField = element(form, "div", "orbit-ui-field");
    toField.dataset.field = "to";
    element(toField, "span", "orbit-ui-field-label", "To");
    kit.segmented(toField, { label: t("To"), value: "everyone", onChange: id => { this.to = id; this.chosenBox.hidden = id !== "members"; this.check(); },
      options: [{ id: "everyone", label: t("Everyone") }, { id: "members", label: t("Chosen members") }] });
    this.chosenBox = element(form, "fieldset", "orbit-board-check-list");
    this.chosenBox.hidden = true;
    element(this.chosenBox, "legend", "orbit-ui-field-label", "Members");
    this.chosen = new Map();
    for (const member of members) {
      const row = element(this.chosenBox, "label", "orbit-board-check-row");
      const box = input(row, "checkbox", false);
      box.dataset.login = member.id;
      box.addEventListener("change", () => this.check());
      element(row, "span").textContent = member.values?.label ? `${member.values.label} (@${member.id})` : `@${member.id}`;
      this.chosen.set(member.id, box);
    }
    this.title = kitField(form, "Title (optional)", wrap => input(wrap, "text", ""), { field: "title" });
    this.title.maxLength = model.NOTICE_TITLE_MAX;
    this.body = kitField(form, "Text", wrap => element(wrap, "textarea", "orbit-board-notice-body"), { field: "body", wide: true });
    this.body.rows = 6; this.body.maxLength = model.NOTICE_BODY_MAX; this.body.required = true;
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
    if (this.to === "everyone") return ["*"];
    return [...this.chosen].filter(([, box]) => box.checked).map(([login]) => login);
  }

  check() {
    const length = this.body.value.trim().length, model = noticeModel();
    this.counter.textContent = t("{count}/{max} characters", { count: length, max: model.NOTICE_BODY_MAX });
    const ready = length > 0 && length <= model.NOTICE_BODY_MAX && this.recipients().length > 0;
    this.primary.disabled = !ready;
    this.setStatus(this.status, this.to === "members" && !this.recipients().length ? "Choose at least one member." : "", "info");
    return ready;
  }

  async send() {
    if (!this.check()) return;
    await this.attempt("Send", async () => {
      await this.api.postNotice({ to: this.recipients(), title: this.title.value, body: this.body.value });
      this.close();
    }, this.primary);
  }

  showError(message) { this.setStatus(this.status, message, "error"); }
}

module.exports = { noticesPanel, NoticeModal, notifyApi, groupOf, followPath };
