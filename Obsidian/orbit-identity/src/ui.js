"use strict";

const { Modal, Notice } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { composingKey, typingModal } = require("../../orbit-core/ui/composition");

const kitMod = () => require("../../orbit-core/ui/ui-kit");
const controlsMod = () => require("../../orbit-core/ui/controls");
const peopleMod = () => require("../../orbit-collab-core/people");
const listMod = () => require("../../orbit-collab-core/windowed-list");

const PRIORITY_LABELS = Object.freeze({ none: "None", low: "Low", medium: "Medium", high: "High", urgent: "Urgent" });
const PERMISSION_LABELS = Object.freeze({ team: "Team can edit", participants: "Participants only", owner: "Only the owner" });

const refuse = (msg, code) => require("../../orbit-core/runtime/request-errors").requestRefusal(msg, code);
const fail = (msg, vars) => { throw new Error(t(msg, vars)); };
const hasConflicts = r => Boolean(r && Object.keys(r.conflicts || {}).length);
const memberLabel = (members, login) => members?.find(m => m.id === login)?.label || login;
const setLabel = (el, text) => {
  if (!el) return;
  if (el.labelEl) { el.labelEl.textContent = text; el.labelEl.setText?.(text); }
  else { el.textContent = text; el.setText?.(text); }
};
const nodeOpts = (cls, text, attr) => ({ ...(cls ? { cls } : {}), ...(text !== undefined ? { text } : {}), ...(attr ? { attr } : {}) });
const div = (parent, cls, text, attr) => parent.createDiv(nodeOpts(cls, text, attr));
const span = (parent, cls, text, attr) => parent.createSpan(nodeOpts(cls, text, attr));
const pluginApi = (app, id) => app?.plugins?.plugins?.[id]?.api || null;
const runBusy = (btn, work) => require("../../orbit-core/ui/loading").runBusy(btn, work, { onSlow: () => new Notice(t("Still working…")) });
const openNote = (plugin, file) => void plugin.app.workspace.getLeaf(false).openFile(file).catch(e => plugin.notifyError(e));

function fmtTime(val, lang, opts, fallback = "") {
  const d = val instanceof Date ? val : new Date(val || "");
  if (!Number.isFinite(d.getTime())) return fallback;
  return d.toLocaleString(lang === "en" ? "en-US" : "zh-CN", opts);
}

function teamSettings(app, id) {
  try {
    const v = pluginApi(app, "orbit-sync")?.teamSettings?.(id);
    return v && typeof v === "object" ? v : null;
  } catch { return null; }
}

function messageOf(error) {
  if (typeof error === "string") return t(error);
  const msg = typeof error?.message === "string" ? error.message : "An unexpected error occurred.";
  return t(msg, error?.values && typeof error.values === "object" ? error.values : {});
}

function button(parent, text, action, { primary, quiet, danger, small, icon = "", hook = "" } = {}) {
  const variant = [primary && "primary", quiet && "quiet", danger && "danger"].filter(Boolean).join(" ");
  const el = kitMod().button(parent, {
    label: text, icon: icon || undefined, variant, size: small ? "small" : undefined, onClick: action,
  });
  if (hook) el.dataset.action = hook;
  el.labelEl = [...(el.children || [])].find(c => String(c.className || "").includes("btn-label")) || null;
  return el;
}

const iconBtn = (parent, icon, label, action) => kitMod().iconButton(parent, { icon, label, size: "small", onClick: action });
const chip = (parent, text, tone = "gray", icon = "") => controlsMod().chip(parent, { text, tone, icon: icon || undefined });

function bannerBox(parent, tone, cls = "", attr = {}) {
  const b = controlsMod().banner(parent, { tone, live: attr.role === "alert" || Boolean(attr["aria-live"]) });
  if (cls) b.el.classList?.add(...cls.split(/\s+/).filter(Boolean));
  for (const [k, v] of Object.entries(attr)) b.el.setAttribute(k, v);
  b.el.hidden = true;
  const mock = typeof globalThis.Element !== "function" || !(b.el instanceof globalThis.Element);
  b.el.setText = text => {
    const val = text || "";
    b.set({ text: val });
    if (mock) b.el.textContent = b.el.text = val;
    b.el.hidden = !val;
  };
  b.el.empty = () => b.el.setText("");
  return b.el;
}

const banner = (parent, tone, message, fix = "") => controlsMod().banner(parent, { tone, text: message, fix }).body;

function personTag(parent, login, members, { note = "", remove = null, nameCls = "orbit-identity-person-name" } = {}) {
  const label = memberLabel(members, login);
  const tag = span(parent, "orbit-identity-person");
  peopleMod().renderPerson(tag, login, { label, members });
  span(tag, nameCls, label);
  if (note) span(tag, "orbit-identity-person-note", note);
  if (remove) iconBtn(tag, "x", t("Remove {name}", { name: label }), remove);
  return tag;
}

function checkRow(parent, text, checked, onChange, { cls = "orbit-identity-check", disabled = false } = {}) {
  const opt = parent.createEl("label", { cls });
  const box = opt.createEl("input", { type: "checkbox" });
  box.checked = Boolean(checked);
  box.disabled = Boolean(disabled);
  span(opt, "", text);
  box.addEventListener("change", () => onChange(box.checked));
  return box;
}

function listRow(list, title, meta = "", cls = "") {
  const el = div(list, cls ? `orbit-ui-list-row ${cls}` : "orbit-ui-list-row");
  const body = span(el, "orbit-ui-list-title");
  if (title !== null) span(body, "orbit-ui-list-text", title);
  if (meta) span(body, "orbit-ui-list-meta", meta);
  return { el, body };
}

function windowed(parent, rows, draw, root) {
  const { sentinel, nextCount } = listMod();
  const list = div(parent, "orbit-ui-list");
  let drawn = 0;
  const fill = to => { for (; drawn < to; drawn++) draw(list, rows[drawn]); };
  const end = sentinel(list, {
    root,
    more: () => { fill(nextCount(drawn, rows.length)); end.update(rows.length - drawn); },
    label: left => t("Show {count} more", { count: left }),
  });
  fill(nextCount(0, rows.length));
  end.update(rows.length - drawn);
  return end;
}

function arrowKeys(list, selector) {
  list.addEventListener("keydown", e => {
    const step = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[e.key];
    if (!step) return;
    const items = [...list.querySelectorAll(selector)];
    const i = items.indexOf(e.target);
    if (i < 0) return;
    e.preventDefault();
    items[Math.max(0, Math.min(items.length - 1, i + step))].focus();
  });
}

function diagnosticText(d) {
  const msg = typeof d === "string" ? d : d?.message || d?.reason || "Invalid collaboration record.";
  return `${t(msg)}${typeof d?.path === "string" ? ` (${d.path})` : ""}`;
}

class OrbitModal extends typingModal(Modal || class {}) {
  constructor(plugin) { super(plugin.app); Object.assign(this, { plugin, busy: false, closed: false, revisions: {}, ends: [], refs: [] }); }
  onOpen() { this.closed = false; this.plugin.dialogs?.add(this); }
  frame(title, { narrow = false, cls = "" } = {}) {
    this.modalEl.addClass("orbit-ui-modal", "orbit-identity-dialog");
    if (narrow) this.modalEl.addClass("mod-narrow");
    if (cls) this.modalEl.addClass(cls);
    this.titleEl.setText(title);
    if (typeof this.submit === "function") {
      this.contentEl.addEventListener("keydown", e => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !composingKey(e)) { e.preventDefault(); if (!this.problem && !this.authorOnly?.away) void this.submit(); }
      });
    }
  }
  section(title = "", cls = "") {
    const el = div(this.contentEl, `orbit-ui-modal-section${cls ? ` ${cls}` : ""}`);
    if (title) el.createEl("h3", { cls: "orbit-ui-modal-section-title", text: title });
    return el;
  }
  footer() { return div(this.contentEl, "orbit-ui-modal-footer"); }
  closeFooter(extra = null, label = "Close") {
    const f = this.footer();
    extra?.(f);
    div(f, "orbit-ui-spacer");
    button(f, t(label), () => this.close(), { quiet: true });
    return f;
  }
  cancelSave(primaryText, onLeft = null) { return button(this.closeFooter(onLeft, "Cancel"), primaryText, () => void this.submit(), { primary: true }); }
  textField(parent, { id, label, placeholder = "", value = "", field, onInput, help = "", cls = "orbit-ui-field", attr = {}, enterSubmit = false } = {}) {
    const box = div(parent, cls);
    box.createEl("label", { cls: "orbit-ui-field-label", text: label, attr: { for: id } });
    const inp = box.createEl("input", { type: "text", attr: { id, autocomplete: "off", placeholder, "data-field": field, ...attr } });
    inp.value = value;
    inp.addEventListener("input", () => { onInput(inp.value); this.render(); });
    if (enterSubmit) inp.addEventListener("keydown", e => { if (e.key === "Enter" && !composingKey(e)) { e.preventDefault(); if (!this.problem) void this.submit(); } });
    if (help) this.help(box, help);
    return { box, inp };
  }
  empty(parent, text) { return div(parent, "orbit-ui-empty", text); }
  help(parent, text, attr) { return div(parent, "orbit-ui-field-help", text, attr); }
  errorArea() { return bannerBox(this.contentEl, "error", "orbit-identity-error", { role: "alert", "aria-live": "polite" }); }
  showError(err) { if (!this.closed && this.errorEl) this.errorEl.setText(messageOf(err)); else this.plugin.notifyError(err); }
  changedSince(key, val) {
    const rev = JSON.stringify(val);
    if (this.revisions[key] === rev) return false;
    this.revisions[key] = rev;
    return true;
  }
  watch(cb) { this.unsubscribe = this.plugin.subscribe(() => { if (!this.closed) cb(); }); cb(); }
  showToAuthor() { this.authorOnly = require("../../orbit-core/collab/open-draft").showToAuthor(this, { actor: () => this.plugin.getActor() }); }
  focusAfterOpen(el) { void Promise.resolve().then(() => { if (!this.closed) el?.focus?.(); }); }
  async runBusy(btn, work, onUpdate = () => this.render()) {
    if (this.busy) return undefined;
    this.busy = true;
    this.errorEl?.empty?.();
    onUpdate();
    try { return await runBusy(btn, work); }
    catch (err) { this.showError(err); return undefined; }
    finally { this.busy = false; if (!this.closed) onUpdate(); }
  }
  clear() { for (const end of this.ends.splice(0)) end.disconnect(); this.contentEl.empty(); }
  onClose() {
    this.closed = true;
    this.authorOnly?.end();
    this.unsubscribe?.();
    for (const ref of this.refs.splice(0)) this.app.workspace.offref(ref);
    this.clear();
    this.plugin.dialogs?.delete(this);
  }
}

module.exports = {
  PRIORITY_LABELS, PERMISSION_LABELS, OrbitModal,
  refuse, fail, div, span, pluginApi, openNote, runBusy, fmtTime, teamSettings, messageOf, hasConflicts, memberLabel,
  button, iconBtn, setLabel, chip, bannerBox, banner, personTag, checkRow, listRow, windowed, arrowKeys, diagnosticText,
};
