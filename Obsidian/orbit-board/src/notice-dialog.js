"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { pluginApi, element, input } = require("./ui");
const { BoardModal, kitButton, kitField } = require("./modals");

const agentTags = () => require("../../orbit-core/collab/agent-tags");
const noticeModel = () => require("../../orbit-core/collab/notices");
const identities = () => require("../../orbit-core/collab/identities");

const EVERYONE = "*";
const NOTIFY_MISSING = "Enable Orbit Notify to read and post notices.";

let addrSerial = 0;

const notifyApi = app => {
  const api = pluginApi(app, "orbit-notify");
  return api?.version === 1 && typeof api.notices === "function" && typeof api.postNotice === "function" ? api : null;
};

function addressingOptions({ actor = "", members = [], agents = [] } = {}) {
  const ids = identities(), tags = agentTags(), roster = members.filter(m => m?.id), logins = new Set(roster.map(m => m.id));
  const mName = m => { const l = m?.values?.label || m?.name || ""; return l ? `${l} (@${m.id})` : `@${m.id}`; };
  const known = (Array.isArray(agents) ? agents : []).map(v => ids.parseIdentity(v)).filter(i => i && i.agent !== null && i.agent !== EVERYONE && logins.has(i.login));
  const unique = [...new Map(known.map(i => [ids.identityId(i), i])).values()].sort((a, b) => ids.identityKey(a).localeCompare(ids.identityKey(b)));
  const agentOpt = i => ({ key: ids.identityKey(i), label: tags.identityLabel(i, actor) }), others = roster.filter(m => m.id !== actor);
  return {
    recipients: [
      { group: "everyone", legend: "Everyone", options: [{ key: EVERYONE, label: t("Every member") }] },
      { group: "members", legend: "Members", options: others.map(m => ({ key: m.id, label: mName(m) })) },
      { group: "agents", legend: "Agents", options: [...unique.map(agentOpt), ...roster.map(m => ({ key: `${m.id}@${EVERYONE}`, label: tags.identityLabel(ids.parseIdentity(`${m.id}@${EVERYONE}`), actor) }))] },
    ].filter(g => g.options.length),
    senders: [
      { group: "members", legend: "Members", options: others.map(m => ({ key: m.id, label: mName(m) })) },
      { group: "agents", legend: "Agents", options: unique.map(agentOpt) },
    ].filter(g => g.options.length),
  };
}

function renderNoticeAddressing(form, { actor = "", members = [], agents = [], onChange } = {}) {
  const opts = addressingOptions({ actor, members, agents });
  const checkGroups = (parent, groups, checked = []) => {
    const boxes = new Map();
    for (const { group, legend, options } of groups) {
      const set = element(parent, "div", "orbit-ui-field orbit-board-check-group");
      set.dataset.group = group;
      set.setAttribute("role", "group");
      const label = element(set, "span", "orbit-ui-field-label", legend);
      label.id = `orbit-board-addressing-${++addrSerial}`;
      set.setAttribute("aria-labelledby", label.id);
      for (const opt of options) {
        const row = element(set, "label", "orbit-board-check-row"), box = input(row, "checkbox", checked.includes(opt.key));
        box.dataset.identity = opt.key;
        box.addEventListener("change", () => onChange?.());
        element(row, "span", "orbit-board-check-text").textContent = opt.label;
        boxes.set(opt.key, box);
      }
    }
    return boxes;
  };
  const to = element(form, "div", "orbit-ui-field orbit-board-addressing");
  to.dataset.field = "to";
  element(to, "span", "orbit-ui-field-label", "To");
  const recipients = checkGroups(to, opts.recipients, [EVERYONE]);
  const more = element(form, "details", "orbit-ui-section orbit-board-cosenders");
  more.dataset.field = "with";
  element(element(more, "summary", "orbit-ui-section-header"), "span", "orbit-ui-section-title", "Also from (optional)");
  element(more, "p", "orbit-ui-field-help", "Name the members or agents who send this notice with you. You stay its first sender.");
  const senders = checkGroups(element(more, "div", "orbit-ui-field"), opts.senders);
  const chosen = boxes => [...boxes].filter(([, b]) => b.checked).map(([k]) => k);
  return {
    recipients: () => chosen(recipients), senders: () => chosen(senders),
    problem: () => chosen(recipients).length ? "" : "Choose at least one recipient.", boxes: { recipients, senders },
  };
}

class NoticeModal extends BoardModal {
  constructor(plugin, api) { super(plugin); this.api = api; }
  onOpen() {
    this.mount("New notice", "narrow");
    element(this.hero, "p", "orbit-board-dialog-lead", "A notice reaches every member you choose in Orbit Notify, with a system banner, and stays on the message board for 30 days.");
    const snap = this.plugin.snapshot(), model = noticeModel(), form = element(this.contentEl, "form", "orbit-board-dialog-form");
    form.addEventListener("submit", e => { e.preventDefault(); this.primary?.click(); });
    let known = [];
    try { known = typeof this.api.identities === "function" ? this.api.identities()?.agents || [] : []; } catch {}
    this.draftActor = snap.actor;
    this.addressing = renderNoticeAddressing(form, { actor: snap.actor, members: snap.members || [], agents: known, onChange: () => this.check() });
    this.title = kitField(form, "Title (optional)", w => input(w, "text", ""), { field: "title" });
    this.title.maxLength = model.NOTICE_TITLE_MAX;
    this.body = kitField(form, "Text", w => element(w, "textarea", "orbit-board-notice-body"), { field: "body", wide: true });
    Object.assign(this.body, { rows: 6, maxLength: model.NOTICE_BODY_MAX, required: true });
    this.counter = element(form, "p", "orbit-ui-field-help orbit-board-notice-count");
    this.counter.setAttribute("aria-live", "polite");
    this.body.addEventListener("input", () => this.check());
    this.status = this.statusLine();
    const { start, end } = this.footer();
    kitButton(start, "Cancel", () => this.discard(), { mods: ["quiet"] });
    this.primary = kitButton(end, "Send", () => { void this.send(); }, { icon: "send", mods: ["primary"] });
    this.primary.dataset.action = "send";
    this.check();
    this.body.focus();
  }
  recipients() { return this.addressing.recipients(); }
  check() {
    const len = this.body.value.trim().length, max = noticeModel().NOTICE_BODY_MAX;
    this.counter.textContent = t("{count}/{max} characters", { count: len, max });
    const ready = len > 0 && len <= max && this.recipients().length > 0;
    this.primary.disabled = !ready;
    this.setStatus(this.status, this.addressing.problem(), "info");
    return ready;
  }
  reopenDraft() {
    const { plugin } = this, title = this.title.value, body = this.body.value;
    if (!title && !body) return null;
    const recipients = this.recipients(), senders = this.addressing.senders();
    return () => {
      const api = notifyApi(plugin.app);
      if (!api) throw new Error(NOTIFY_MISSING);
      const modal = new NoticeModal(plugin, api);
      modal.open();
      modal.title.value = title;
      modal.body.value = body;
      for (const [key, selected] of Object.entries({ recipients, senders })) {
        for (const [id, box] of modal.addressing.boxes[key]) box.checked = selected.includes(id);
      }
      modal.check();
    };
  }
  async send() {
    if (!this.check()) return;
    await this.attempt("Send", async () => {
      const senders = this.addressing.senders();
      this.saving = true;
      try {
        await this.api.postNotice({ to: this.recipients(), ...(senders.length ? { with: senders } : {}), title: this.title.value, body: this.body.value });
        this.saved = true;
        this.close();
      } finally { this.finishSave(); }
    }, this.primary);
  }
  showError(msg) { this.setStatus(this.status, msg, "error"); }
}

module.exports = { NOTIFY_MISSING, NoticeModal, addressingOptions, agentTags, noticeModel, notifyApi };
