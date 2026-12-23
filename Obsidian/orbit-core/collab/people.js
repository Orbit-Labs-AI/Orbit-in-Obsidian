"use strict";

const { Modal, EditorSuggest, Notice, setIcon } = require("obsidian");
const { lineContext, archivedPath, protectedPath, BROADCAST_TOKENS, isBroadcastToken } = require("./markdown");
const { validLogin } = require("../runtime/login");
const { t } = require("../runtime/i18n");
const { composingKey, typingModal } = require("../ui/composition");
const kit = require("./ui-kit");
const { personHue, personColor } = require("./person-style");
function ensureKitStyles(target, layer) {
  const rt = require("../ui/kit-styles-runtime");
  if (!rt.KIT_LAYER_SOURCES.people.length) {
    rt.registerKitLayer("people", [() => require("../styles/collab-people.css")]);
  }
  return rt.ensureKitStyles(target, layer);
}

const MAX_ALIAS_LENGTH = 60;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const MENTION_TRIGGER = /(^|[^A-Za-z0-9_@/\\.+-])@(\{[^{}@\n]{0,60}|[\p{L}\p{M}\p{N}_.-]{0,60})$/u;
const BROADCAST = Object.freeze({ id: "", all: true });
let pickerTitles = 0;

const aliasKey = v => String(v || "").normalize("NFKC").toLowerCase();
const memberTokens = m => [m.id, m.label, ...(m.aliases || [])].filter(v => typeof v === "string" && v);
const personTitle = (login, label) => (login ? t("{name} · @{login}", { name: label || login, login }) : t("Choose member"));
const membersOf = app => app.plugins?.plugins?.["orbit-identity"]?.api?.getMembers?.() || [];

function validateAlias(label, login, members = []) {
  const validShape = s => /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.-]*$/u.test(s);
  if (typeof label !== "string" || label !== label.trim() || [...label].length < 1 || [...label].length > MAX_ALIAS_LENGTH
    || !validShape(label) || /[. ]$/.test(label) || !validShape(label.normalize("NFKC"))) {
    throw new Error(t("Use an alias of 1–60 letters, numbers, spaces, underscores, hyphens or dots; start with a letter or number and do not end with a space or dot."));
  }
  if (isBroadcastToken(label) && aliasKey(label) !== aliasKey(login)) throw new Error(t("This alias is reserved for mentioning everyone."));
  if (Buffer.byteLength(`${label} (@${login})`, "utf8") > 240) throw new Error(t("Alias is too long for a safe personal folder name."));
  if (members.some(m => m.id !== login && memberTokens(m).some(tok => aliasKey(tok) === aliasKey(label)))) {
    throw new Error(t("This alias belongs to another member or matches their login or a historical alias. Choose a unique alias."));
  }
  return label.normalize("NFC");
}

function mentionToken(member, members = []) {
  let label;
  try { label = validateAlias(member.label, member.id, members); } catch { return `@${member.id}`; }
  return /^[\p{L}\p{N}_-]+$/u.test(label) ? `@${label}` : `@{${label}}`;
}

function personInitials(label, login) {
  const name = String(label || login || "").normalize("NFC"), first = [...name].find(c => /[\p{L}\p{N}]/u.test(c));
  if (!first) return "?";
  if (CJK.test(first)) return first;
  const words = name.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  return (words.length > 1 ? words.slice(0, 2).map(w => [...w][0]) : [...words[0]].filter(c => /[\p{L}\p{N}]/u.test(c)).slice(0, 2)).join("").toUpperCase();
}

function namePerson(node, name, { mention, hidden }) {
  if (mention) node.title = name;
  if (hidden) node.setAttribute("aria-hidden", "true");
  else node.setAttribute("aria-label", name);
}

function renderPerson(parent, login, { label, onClick, size = "", emptyLabel = t("Choose member"), emptyInitials = "+", mention = false, members, decorative = false } = {}) {
  ensureKitStyles(parent, "people");
  const node = parent.ownerDocument.createElement(onClick ? "button" : "span");
  const initials = login ? personInitials(label, login) : emptyInitials;
  node.className = `orbit-person${mention ? " orbit-person-mention" : ""}${!mention && CJK.test(initials) ? " orbit-person-cjk" : ""}${!login && onClick ? " orbit-person-add" : ""} ${size}`;
  if (onClick) node.type = "button";
  node.textContent = mention ? `@${label || login}` : initials;
  node.dataset.initials = initials;
  node.style.setProperty("--orbit-person-hue", String(personColor(login, members)));
  namePerson(node, login ? personTitle(login, label) : emptyLabel, { mention, hidden: decorative && !onClick });
  if (onClick) node.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); onClick(login); });
  parent.appendChild(node);
  return node;
}

function insideInlineCode(text) {
  let open = 0;
  for (let i = 0; i < text.length;) {
    if (text[i] !== "`") { i++; continue; }
    let run = 1;
    while (i + run < text.length && text[i + run] === "`") run++;
    if (!open) open = run;
    else if (open === run) open = 0;
    i += run;
  }
  return open > 0;
}

class PickerModal extends typingModal(Modal) {
  constructor(app, choose, heading, { onClosed = null } = {}) { super(app); this.choose = choose; this.heading = heading; this.busy = false; this.onClosed = onClosed; }
  onOpen() {
    ensureKitStyles(this.contentEl, "people");
    this.modalEl.addClass("orbit-ui-modal", "mod-narrow", "orbit-member-picker");
    this.titleEl.setText(this.heading);
    if (!this.titleEl.id) this.titleEl.id = `orbit-member-picker-title-${++pickerTitles}`;
    this.modalEl.setAttribute("role", "dialog");
    this.modalEl.setAttribute("aria-modal", "true");
    this.modalEl.setAttribute("aria-labelledby", this.titleEl.id);
    this.search = this.contentEl.createEl("input", {
      type: "search", cls: "orbit-member-search",
      attr: { placeholder: t("Find a member…"), "aria-labelledby": this.titleEl.id, autocomplete: "off", spellcheck: "false", "data-field": "search" },
    });
    this.list = this.contentEl.createDiv({ cls: "orbit-member-list", attr: { "aria-labelledby": this.titleEl.id } });
    this.error = this.contentEl.createDiv({ cls: "orbit-ui-banner orbit-member-error", attr: { "data-tone": "error", role: "alert" } });
    this.search.addEventListener("input", () => this.render());
    this.search.addEventListener("keydown", e => {
      if (composingKey(e)) return;
      if (e.key === "ArrowDown" && this.controls().length) { e.preventDefault(); this.controls()[0].focus(); }
      else if (e.key === "Enter") { e.preventDefault(); this.enter(); }
    });
    this.list.addEventListener("keydown", e => this.listKey(e));
    this.build(); this.render(); this.search.focus();
  }
  build() {}
  members() { return membersOf(this.app); }
  visible(entries) { const q = aliasKey(this.search.value.trim()); return entries.filter(m => !q || memberTokens(m).some(tok => aliasKey(tok).includes(q))); }
  controls() { return [...this.list.querySelectorAll(".orbit-member-control")]; }
  listKey(e) {
    const controls = this.controls(), idx = controls.indexOf(e.target);
    if (idx < 0 || composingKey(e)) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = idx + (e.key === "ArrowDown" ? 1 : -1);
      if (next < 0) this.search.focus(); else controls[Math.min(next, controls.length - 1)].focus();
    } else if (e.key === "Home" || e.key === "End") { e.preventDefault(); controls[e.key === "Home" ? 0 : controls.length - 1].focus(); }
    else if (e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); this.search.value += e.key; this.search.focus(); this.render(); }
  }
  row(row, member) {
    renderPerson(row, member.id, { label: member.label, decorative: true });
    const text = row.createSpan({ cls: "orbit-member-row-text" });
    text.createSpan({ cls: "orbit-member-row-name", text: member.label || member.id });
    text.createSpan({ cls: "orbit-member-row-login", text: `@${member.id}` });
    if (member.joined === false) row.createSpan({ cls: "orbit-ui-chip", text: t("Not joined"), attr: { "data-tone": "gray" } });
  }
  empty(count) {
    const text = count
      ? t("No member matches “{query}”.", { query: this.search.value.trim() })
      : t("No members yet. Teammates appear here after they join and sync.");
    this.list.createDiv({ cls: "orbit-member-empty", text });
  }
  async run(value, control = null) {
    if (this.busy) return;
    this.busy = true; this.error.setText("");
    const { runBusy, saveErrText } = require("../ui/loading");
    try { await runBusy(control, () => this.choose(value), { onSlow: () => new Notice(t("Still working…")) }); this.close(); }
    catch (error) { this.error.setText(saveErrText(error, this.contentEl.ownerDocument.defaultView)); }
    finally { this.busy = false; }
  }
  onClose() { this.contentEl.empty(); if (typeof this.onClosed === "function") Promise.resolve().then(() => this.onClosed()); }
}

class MemberPicker extends PickerModal {
  constructor(app, choose, allowEmpty = false, options = {}) { super(app, choose, t("Choose member"), options); this.allowEmpty = allowEmpty; }
  render() {
    this.list.empty(); this.list.setAttribute("role", "listbox");
    const members = this.members(), q = aliasKey(this.search.value.trim());
    const rows = [...(this.allowEmpty && (!q || aliasKey(t("Unassigned")).includes(q)) ? [{ id: "", label: t("Unassigned") }] : []), ...this.visible(members)];
    for (const m of rows) {
      const row = this.list.createEl("button", { cls: "orbit-member-row orbit-member-control", attr: { type: "button", role: "option", "aria-selected": "false" } });
      if (m.id) this.row(row, m);
      else {
        const none = row.createSpan({ cls: "orbit-person orbit-member-none", attr: { "aria-hidden": "true" } });
        if (typeof setIcon === "function") setIcon(none, "user-x");
        row.createSpan({ cls: "orbit-member-row-text" }).createSpan({ cls: "orbit-member-row-name", text: m.label });
      }
      row.addEventListener("click", () => { void this.run(m.id, row); });
    }
    this.controls()[0]?.setAttribute("data-active", "true");
    if (!rows.length) this.empty(members.length);
  }
  enter() { this.controls()[0]?.click(); }
}

class MultiMemberPicker extends PickerModal {
  constructor(app, initial, choose, { extra = [], onClosed = null } = {}) { super(app, choose, t("Select members"), { onClosed }); this.selected = new Set(initial); this.extra = extra; }
  build() {
    const footer = this.contentEl.createDiv({ cls: "orbit-ui-modal-footer" });
    this.count = footer.createSpan({ cls: "orbit-member-count", attr: { "aria-live": "polite" } });
    footer.createDiv({ cls: "orbit-ui-spacer" });
    kit.button(footer, { label: t("Cancel"), variant: "quiet", onClick: () => this.close() });
    this.applyButton = kit.button(footer, { label: t("Apply"), variant: "primary", onClick: () => this.enter() });
  }
  members() {
    const members = [...(this.extra || []), ...membersOf(this.app)], known = new Set(members.map(m => m.id));
    return [...members, ...[...this.selected].filter(id => !known.has(id)).map(id => ({ id, label: id, joined: false }))];
  }
  render() {
    this.list.empty(); this.list.setAttribute("role", "group");
    const members = this.members(), rows = this.visible(members);
    for (const m of rows) {
      const row = this.list.createEl("label", { cls: "orbit-member-row" });
      const box = row.createEl("input", { type: "checkbox", cls: "orbit-member-control" });
      box.checked = this.selected.has(m.id);
      box.addEventListener("change", () => { if (box.checked) this.selected.add(m.id); else this.selected.delete(m.id); this.counted(); });
      this.row(row, m);
    }
    if (!rows.length) this.empty(members.length);
    this.counted();
  }
  counted() { this.count.setText(t("{count} selected", { count: this.selected.size })); }
  listKey(e) { if (e.key === "Enter" && !composingKey(e) && e.target.matches?.(".orbit-member-control")) { e.preventDefault(); this.enter(); return; } super.listKey(e); }
  enter() { void this.run([...this.selected], this.applyButton); }
}

class MentionSuggest extends EditorSuggest {
  onTrigger(cursor, editor, file) {
    if (file ? !/\.md$/i.test(file.path) || protectedPath(file.path) || archivedPath(file.path, this.app) : !this.composer(editor)) return null;
    const before = editor.getLine(cursor.line).slice(0, cursor.ch);
    const match = MENTION_TRIGGER.exec(before);
    if (!match || insideInlineCode(before)) return null;
    const prefix = editor.getRange({ line: 0, ch: 0 }, cursor);
    if (prefix.length > 1048576) return null;
    const state = lineContext(prefix);
    if (state.fence || state.yaml || state.comment) return null;
    return { start: { line: cursor.line, ch: cursor.ch - match[2].length - 1 }, end: cursor, query: match[2].replace(/^\{/, "") };
  }
  composer(editor) {
    let owner;
    try { owner = this.app.workspace?.activeEditor; } catch { return false; }
    if (owner?.orbitLiveEditor !== true || !editor || owner.editor !== editor) return false;
    return !owner.path || (!protectedPath(owner.path) && !archivedPath(owner.path, this.app));
  }
  getSuggestions(context) {
    const q = aliasKey(context.query), rank = m => (memberTokens(m).some(tok => aliasKey(tok).startsWith(q)) ? 0 : 1);
    const roster = membersOf(this.app).filter(m => validLogin(m.id));
    const rows = roster.filter(m => memberTokens(m).some(tok => aliasKey(tok).includes(q))).sort((a, b) => rank(a) - rank(b)).slice(0, 30);
    const words = [...BROADCAST_TOKENS, t("@All").replace(/^@/, "")].map(aliasKey);
    if (!roster.length || !words.some(w => w.startsWith(q))) return rows;
    const lead = !q || words.includes(q) ? 0 : rows.filter(m => rank(m) === 0).length;
    return [...rows.slice(0, lead), BROADCAST, ...rows.slice(lead)];
  }
  renderSuggestion(member, el) {
    ensureKitStyles(el, "people");
    el.addClass("orbit-member-option");
    if (member.all) {
      const icon = el.createSpan({ cls: "orbit-person orbit-mention-all-avatar", attr: { "aria-hidden": "true" } });
      if (typeof setIcon === "function") setIcon(icon, "users");
      const text = el.createDiv(); text.createDiv({ text: t("@All") }); text.createEl("small", { text: t("Notify every member") });
      return;
    }
    renderPerson(el, member.id, { label: member.label, decorative: true }); el.createSpan({ text: personTitle(member.id, member.label) });
  }
  selectSuggestion(member) {
    if (!this.context) return;
    this.context.editor.replaceRange(member.all ? "@all " : `${mentionToken(member, membersOf(this.app))} `, this.context.start, this.context.end);
    this.close();
  }
}

const pickMember = (app, choose, allowEmpty = false, options = {}) => new MemberPicker(app, choose, allowEmpty, options).open();
const pickMembers = (app, initial, choose, options = {}) => new MultiMemberPicker(app, initial, choose, options).open();

module.exports = { renderPerson, membersOf, pickMember, pickMembers, MentionSuggest, aliasKey, memberTokens, validateAlias, mentionToken, personHue, personColor, personInitials, personTitle, MAX_ALIAS_LENGTH };
