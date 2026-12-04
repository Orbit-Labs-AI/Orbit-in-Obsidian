"use strict";

const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { flashElement } = require("../../orbit-core/collab/flash");
const { element, input, openMenu } = require("./ui");
const { itemRow, kindIcon, timeCell, syncPanelGroups } = require("./rows");
const { plainLine } = require("./posts-panel");
const { BoardModal, kitButton, kitField } = require("./modals");

const agentTags = () => require("../../orbit-core/collab/agent-tags");
const noticeModel = () => require("../../orbit-core/collab/notices");
const inlineMark = (parent, options) => require("../../orbit-core/ui/controls").inlineMark(parent, options);
const NOTICE_GROUPS = Object.freeze([
  ["everyone", "megaphone", "accent", "Announcements"],
  ["direct", "message-circle", "blue", "Messages to me"],
  ["orbit", "triangle-alert", "gray", "From Orbit"],
  ["sent", "send", "gray", "Sent"],
]);
const ROW_KINDS = Object.freeze({ release: ["package", "Release"], orbit: ["triangle-alert", "Orbit notice"], report: ["bot", "Report"] });
const NOTIFY_MISSING = "Enable Orbit Notify to read and post notices.";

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

const noticesPanel = {
  noticeItems(snapshot) {
    const api = notifyApi(this.app || this.plugin.app);
    if (!api) return null;
    let board = null;
    try { board = api.notices(); } catch { board = null; }
    if (!board || board.actor !== snapshot.actor) return [];
    const member = this.state.filters.assignee, query = this.state.filters.query.trim().toLocaleLowerCase();
    return board.items.filter(item => {
      const by = item.record ? item.record.by : item.by || "", to = item.record ? item.record.to : [];
      if (member && member !== "@me" && !(by === member || to.includes(member))) return false;
      return !query || [noticeTitle(item), noticeBody(item)].some(text => text.toLocaleLowerCase().includes(query));
    });
  },

  noticeCount(snapshot) {
    const items = this.noticeItems(snapshot) || [];
    return this.tabMember("notices") === "@me" ? items.filter(item => item.row && !item.read).length : items.length;
  },

  renderNotices(snapshot) {
    const app = this.app || this.plugin.app, compact = this.opt("density", "notices") === "compact", lang = language(), actor = snapshot.actor;
    const list = { mode: "notices", cols: "20px minmax(0, 1fr) 76px", compact, className: "is-notices", detailCol: "2 / -1" };
    const items = this.noticeItems(snapshot);
    if (!items) { syncPanelGroups(this, { ...list, groups: [], empty: { icon: "messages-square", text: t(NOTIFY_MISSING) } }); return; }
    const labels = new Map((snapshot.members || []).map(member => [member.id, member.values?.label || ""]));
    const label = login => labels.get(login) || `@${login}`;
    const doc = this.board.ownerDocument, focus = this.focusNotice || "";
    const groups = NOTICE_GROUPS.flatMap(([key, icon, tone, title]) => {
      const shown = items.filter(item => groupOf(item, actor) === key);
      if (!shown.length) return [];
      if (focus && shown.some(item => item.id === focus)) this.unfoldForVisit(`notices:${key}`, "notices");
      return [{
        key: `notices:${key}`, pageKey: `notices:${key}`, datasetGroup: key, title: t(title),
        get icon() { return kindIcon(doc.createElement("span"), icon, "", tone); },
        iconKey: `notice:${icon}:${tone}`, count: shown.length, folded: false,
        items: () => shown,
        rowKey: item => `notice:${item.id}`,
        rowSig: item => JSON.stringify([item.id, item.kind || "", item.read, noticeTitle(item), noticeBody(item), item.record?.to || [], item.record?.authors || [], item.record?.agent || null,
          (item.record?.to || []).map(label), label(item.record?.by || item.by || ""), item.record ? "" : item.at, item.open === true, compact, lang]),
        renderRow: (body, item) => this.renderNoticeRow(body, item, { icon, tone, actor, label, members: snapshot.members }),
      }];
    });
    syncPanelGroups(this, { ...list, groups, empty: { icon: "messages-square", text: t(this.state.filters.query.trim() || (this.state.filters.assignee && this.state.filters.assignee !== "@me")
      ? "No notices match these filters." : "No notices yet. Announcements to everyone, messages to you and what you or your agents sent appear here.") } });
    this.revealNotice();
  },

  renderNoticeRow(body, item, { icon, tone, actor, label, members }) {
    const app = this.app || this.plugin.app, api = notifyApi(app), record = item.record, key = `notice:${item.id}`;
    const node = itemRow(body, { focusKey: key, className: `orbit-board-notice${item.read ? "" : " is-unread"}`, onOpen: () => this.readNotice(item, true) });
    node.dataset.notice = item.id;
    const [glyph, kindLabel] = ROW_KINDS[item.kind] || [icon, item.everyone ? "Announcement" : "Message"];
    kindIcon(kit.cell(node, "mod-icon orbit-board-cell is-kind"), glyph, t(kindLabel), tone);
    const title = kit.cell(node, "mod-title orbit-board-cell is-title");
    kit.el(title, "span", "orbit-board-title", noticeTitle(item).slice(0, 120));
    const marks = kit.el(title, "span", "orbit-board-marks");
    if (!item.read) inlineMark(marks, { text: t("Unread"), tone: "accent" });
    timeCell(node, record ? record.at : item.at);
    const actions = kit.cell(node, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
    if (item.row) {
      const toggle = kit.iconButton(actions, { icon: item.read ? "circle-dot" : "check", label: t(item.read ? "Mark as unread" : "Mark as read"), size: "small",
        onClick: () => { void this.plugin.run(item.read ? "Mark as unread" : "Mark as read", () => api.markRead([item.row], !item.read), toggle, this); } });
      toggle.dataset.focusKey = `${key}-read`; toggle.dataset.action = item.read ? "unread" : "read";
    }
    if (!record && item.open) {
      const open = kit.iconButton(actions, { icon: "arrow-up-right", label: t("Open"), size: "small", onClick: () => { void this.plugin.run("Open", () => api.openActivity(item.row), open, this); } });
      open.dataset.focusKey = `${key}-open`; open.dataset.action = "open";
    }
    if (item.mine && record) {
      const withdraw = kit.iconButton(actions, { icon: "trash-2", label: t("Withdraw"), size: "small", onClick: () => { void this.plugin.run("Withdraw", () => api.withdrawNotice(item.id), withdraw, this); } });
      withdraw.dataset.focusKey = `${key}-withdraw`; withdraw.dataset.action = "withdraw";
    }
    const more = kit.iconButton(actions, { icon: "more-horizontal", label: t("More actions"), size: "small", onClick: event => openMenu(this.plugin, this.noticeMenu(item), event, more, this) });
    more.dataset.focusKey = `${key}-more`; more.dataset.action = "more"; more.setAttribute("aria-haspopup", "menu");
    node.addEventListener("contextmenu", event => { event.preventDefault(); openMenu(this.plugin, this.noticeMenu(item), event, node, this); });
    const meta = kit.el(kit.cell(node, "mod-detail orbit-board-cell is-meta"), "span", "orbit-ui-meta");
    const sender = record ? record.by : item.by;
    if (!agentTags().renderAgentTags(meta, record ? { agent: record.agent, authors: record.authors, members } : { agent: null, authors: item.kind === "report" ? ["agent", actor] : [], members })) {
      const name = sender ? label(sender) : t("Orbit"), from = kit.el(meta, "span", "orbit-board-notice-from", name);
      from.setAttribute("aria-label", t("{field}: {value}", { field: t("From"), value: name }));
    }
    if (record || item.kind === "release") kit.el(meta, "span", "orbit-board-notice-to", record ? recipientsText(record, actor, label) : t("To everyone"));
    const line = kit.cell(node, "mod-detail orbit-board-cell is-latest");
    line.textContent = plainLine(noticeBody(item));
    line.title = noticeBody(item);
    return node;
  },

  noticeMenu(item) {
    const app = this.app || this.plugin.app, api = notifyApi(app), record = item.record;
    return [
      ...(item.row ? [{ title: item.read ? "Mark as unread" : "Mark as read", icon: item.read ? "circle-dot" : "check", action: () => api.markRead([item.row], !item.read) }] : []),
      ...(!record && item.open ? [{ title: "Open", icon: "arrow-up-right", action: () => api.openActivity(item.row) }] : []),
      ...(record?.paths || []).slice(0, 5).map(path => followPath(app, this.plugin, path)).map(path => ({ title: t("Open {name}", { name: path.split("/").at(-1).replace(/\.md$/i, "") }), icon: "file-text", action: () => this.plugin.openNote(path) })),
      ...(item.mine && record ? ["separator", { title: "Withdraw", icon: "trash-2", action: () => api.withdrawNotice(item.id) }] : []),
    ];
  },

  readNotice(item, open = false) {
    const api = notifyApi(this.app || this.plugin.app);
    if (api && open && !item.record && item.open) { void this.plugin.run("Open", () => api.openActivity(item.row), null, this); return undefined; }
    if (!api || !item.row || item.read) return open && item.record?.paths?.length === 1 ? this.plugin.openNote(followPath(this.app || this.plugin.app, this.plugin, item.record.paths[0])) : undefined;
    void this.plugin.run("Mark as read", () => api.markRead([item.row], true), null, this);
    return undefined;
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
