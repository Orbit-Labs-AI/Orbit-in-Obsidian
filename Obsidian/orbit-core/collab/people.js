"use strict";
const { Modal, EditorSuggest, setIcon } = require("obsidian");
const { lineContext, archivedPath, protectedPath, BROADCAST_TOKENS, isBroadcastToken } = require("./markdown");
const { validLogin } = require("../runtime/login");
const { t } = require("../runtime/i18n");
const kit = require("./ui-kit");
const { ensureKitStyles } = require("../ui/kit-styles");
const MAX_ALIAS_LENGTH = 60;
function aliasKey(value) { return String(value || "").normalize("NFKC").toLowerCase(); }
function memberTokens(member) { return [member.id, member.label, ...(member.aliases || [])].filter(value => typeof value === "string" && value); }
function validateAlias(label, login, members = []) {
  if (typeof label !== "string" || label !== label.trim() || [...label].length < 1 || [...label].length > MAX_ALIAS_LENGTH
    || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.-]*$/u.test(label) || /[. ]$/.test(label)
    || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.-]*$/u.test(label.normalize("NFKC"))) {
    throw new Error(t("Use an alias of 1–60 letters, numbers, spaces, underscores, hyphens or dots; start with a letter or number and do not end with a space or dot."));
  }
  // @all, @所有人 and @everyone mention every member. A login that is itself such a word keeps it, so joining never fails.
  if (isBroadcastToken(label) && aliasKey(label) !== aliasKey(login)) throw new Error(t("This alias is reserved for mentioning everyone."));
  if (Buffer.byteLength(`${label} (@${login})`, "utf8") > 240) throw new Error(t("Alias is too long for a safe personal folder name."));
  if (members.some(member => member.id !== login && memberTokens(member).some(token => aliasKey(token) === aliasKey(label)))) {
    throw new Error(t("This alias belongs to another member or matches their login or a historical alias. Choose a unique alias."));
  }
  return label.normalize("NFC");
}
function mentionToken(member, members = []) {
  let label;
  try { label = validateAlias(member.label, member.id, members); } catch { return `@${member.id}`; }
  return /^[\p{L}\p{N}_-]+$/u.test(label) ? `@${label}` : `@{${label}}`;
}
const { personHue, personColor } = require("./person-style");
function personTitle(login, label) { return login ? t("{name} · @{login}", { name: label || login, login }) : t("Choose member"); }
function membersOf(app) {
  const api = app.plugins?.plugins?.["orbit-identity"]?.api;
  return api?.getMembers?.() || [];
}
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
// Alias-first avatar text: the first CJK character; two word initials for several words ("Alice Chen" → AC);
// otherwise the first two letters of the single word ("FHGS" → FH, "alphainfix" → AL).
function personInitials(label, login) {
  const name = String(label || login || "").normalize("NFC"), first = [...name].find(c => /[\p{L}\p{N}]/u.test(c));
  if (!first) return "?";
  if (CJK.test(first)) return first;
  const words = name.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  const letters = words.length > 1 ? words.slice(0, 2).map(word => [...word][0]) : [...words[0]].filter(c => /[\p{L}\p{N}]/u.test(c)).slice(0, 2);
  return letters.join("").toUpperCase();
}
function renderPerson(parent, login, { label, onClick, size = "", emptyLabel = t("Choose member"), mention = false, members } = {}) {
  ensureKitStyles(parent, "people");
  const node = parent.ownerDocument.createElement(onClick ? "button" : "span");
  const initials = login ? personInitials(label, login) : "+";
  node.className = `orbit-person${mention ? " orbit-person-mention" : ""}${!mention && CJK.test(initials) ? " orbit-person-cjk" : ""} ${size}`; if (onClick) node.type = "button";
  node.textContent = mention ? `@${label || login}` : initials;
  // Compact mention views (Board) draw the pill as an initials circle from this attribute.
  node.dataset.initials = initials;
  node.style.setProperty("--orbit-person-hue", String(personColor(login, members)));
  node.title = login ? personTitle(login, label) : emptyLabel;
  node.setAttribute("aria-label", node.title);
  if (onClick) node.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); onClick(login); });
  parent.appendChild(node); return node;
}
// Member pickers share one dialog: a search field on top, then member rows (avatar, alias, @login, and "Not joined"
// for roster entries without a member card). One member applies on click or Enter; several members use checkbox rows
// and an Apply footer. Arrow keys move between the search field and the rows, Space toggles a row, Enter applies.
class PickerModal extends Modal {
  constructor(app, choose, heading) { super(app); this.choose = choose; this.heading = heading; this.busy = false; }
  onOpen() {
    ensureKitStyles(this.contentEl, "people");
    this.modalEl.addClass("orbit-ui-modal", "mod-narrow", "orbit-member-picker");
    this.titleEl.setText(this.heading);
    this.search = this.contentEl.createEl("input", { type: "search", cls: "orbit-member-search", attr: { placeholder: t("Find a member…"), "aria-label": t("Find members"), autocomplete: "off", spellcheck: "false", "data-field": "search" } });
    this.list = this.contentEl.createDiv({ cls: "orbit-member-list", attr: { "aria-label": t("Members") } });
    this.error = this.contentEl.createDiv({ cls: "orbit-ui-banner orbit-member-error", attr: { "data-tone": "error", role: "alert" } });
    this.search.addEventListener("input", () => this.render());
    this.search.addEventListener("keydown", event => {
      if (event.isComposing) return;
      if (event.key === "ArrowDown" && this.controls().length) { event.preventDefault(); this.controls()[0].focus(); }
      else if (event.key === "Enter") { event.preventDefault(); this.enter(); }
    });
    this.list.addEventListener("keydown", event => this.listKey(event));
    this.build();
    this.render();
    this.search.focus();
  }
  build() {}
  members() { return membersOf(this.app); }
  visible(entries) {
    const query = aliasKey(this.search.value.trim());
    return entries.filter(member => !query || memberTokens(member).some(token => aliasKey(token).includes(query)));
  }
  controls() { return [...this.list.querySelectorAll(".orbit-member-control")]; }
  listKey(event) {
    const controls = this.controls(), index = controls.indexOf(event.target);
    if (index < 0 || event.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = index + (event.key === "ArrowDown" ? 1 : -1);
      if (next < 0) this.search.focus(); else controls[Math.min(next, controls.length - 1)].focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault(); controls[event.key === "Home" ? 0 : controls.length - 1].focus();
    } else if (event.key.length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey && !event.altKey) {
      // Typing on a row continues the search.
      event.preventDefault(); this.search.value += event.key; this.search.focus(); this.render();
    }
  }
  row(row, member, members) {
    renderPerson(row, member.id, { label: member.label, members });
    const text = row.createSpan({ cls: "orbit-member-row-text" });
    text.createSpan({ cls: "orbit-member-row-name", text: member.label || member.id });
    text.createSpan({ cls: "orbit-member-row-login", text: `@${member.id}` });
    if (member.joined === false) row.createSpan({ cls: "orbit-ui-chip", text: t("Not joined"), attr: { "data-tone": "gray" } });
  }
  empty(count) {
    this.list.createDiv({ cls: "orbit-member-empty", text: count ? t("No member matches “{query}”.", { query: this.search.value.trim() }) : t("No members yet. Teammates appear here after they join and sync.") });
  }
  // The dialog stays open while the choice is written, so a refusal shows here instead of in a toast.
  async run(value) {
    if (this.busy) return;
    this.busy = true; this.error.setText(""); this.list.setAttribute("aria-busy", "true"); this.busyChanged(true);
    try { await this.choose(value); this.close(); }
    catch (error) { this.error.setText(t(error?.message || String(error))); }
    finally { this.busy = false; this.list.removeAttribute("aria-busy"); this.busyChanged(false); }
  }
  busyChanged() {}
  onClose() { this.contentEl.empty(); }
}
class MemberPicker extends PickerModal {
  constructor(app, choose, allowEmpty = false) { super(app, choose, t("Choose member")); this.allowEmpty = allowEmpty; }
  render() {
    this.list.empty(); this.list.setAttribute("role", "listbox");
    const members = this.members(), query = aliasKey(this.search.value.trim());
    const rows = [...(this.allowEmpty && (!query || aliasKey(t("Unassigned")).includes(query)) ? [{ id: "", label: t("Unassigned") }] : []), ...this.visible(members)];
    for (const member of rows) {
      const row = this.list.createEl("button", { cls: "orbit-member-row orbit-member-control", attr: { type: "button", role: "option", "aria-selected": "false" } });
      if (member.id) this.row(row, member, members);
      else {
        const none = row.createSpan({ cls: "orbit-person orbit-member-none", attr: { "aria-hidden": "true" } });
        if (typeof setIcon === "function") setIcon(none, "user-x");
        row.createSpan({ cls: "orbit-member-row-text" }).createSpan({ cls: "orbit-member-row-name", text: member.label });
      }
      row.addEventListener("click", () => { void this.run(member.id); });
    }
    this.controls()[0]?.setAttribute("data-active", "true");
    if (!rows.length) this.empty(members.length);
  }
  enter() { this.controls()[0]?.click(); }
}
function pickMember(app, choose, allowEmpty = false) { new MemberPicker(app, choose, allowEmpty).open(); }
class MultiMemberPicker extends PickerModal {
  constructor(app, initial, choose) { super(app, choose, t("Select members")); this.selected = new Set(initial); }
  build() {
    const footer = this.contentEl.createDiv({ cls: "orbit-ui-modal-footer" });
    this.count = footer.createSpan({ cls: "orbit-member-count", attr: { "aria-live": "polite" } });
    footer.createDiv({ cls: "orbit-ui-spacer" });
    kit.button(footer, { label: t("Cancel"), variant: "quiet", onClick: () => this.close() });
    this.applyButton = kit.button(footer, { label: t("Apply"), variant: "primary", onClick: () => this.enter() });
  }
  // Members first, then selected logins that are not in the roster, so a selection is never dropped silently.
  members() {
    const members = membersOf(this.app), known = new Set(members.map(member => member.id));
    return [...members, ...[...this.selected].filter(id => !known.has(id)).map(id => ({ id, label: id, joined: false }))];
  }
  render() {
    this.list.empty(); this.list.setAttribute("role", "group");
    const members = this.members(), rows = this.visible(members);
    for (const member of rows) {
      const row = this.list.createEl("label", { cls: "orbit-member-row" });
      const box = row.createEl("input", { type: "checkbox", cls: "orbit-member-control" });
      box.checked = this.selected.has(member.id);
      box.addEventListener("change", () => { if (box.checked) this.selected.add(member.id); else this.selected.delete(member.id); this.counted(); });
      this.row(row, member, members);
    }
    if (!rows.length) this.empty(members.length);
    this.counted();
  }
  counted() { this.count.setText(t("{count} selected", { count: this.selected.size })); }
  listKey(event) {
    if (event.key === "Enter" && !event.isComposing && event.target.matches?.(".orbit-member-control")) { event.preventDefault(); this.enter(); return; }
    super.listKey(event);
  }
  enter() { void this.run([...this.selected]); }
  busyChanged(busy) { this.applyButton.disabled = busy; this.applyButton.setAttribute("aria-busy", String(busy)); }
}
function pickMembers(app, initial, choose) { new MultiMemberPicker(app, initial, choose).open(); }
// The picker's broadcast row inserts @all. It leads for an empty query or a complete reserved word; for a partial
// word it follows members whose names start with it, so "@al" then Enter picks a member, never a broadcast.
const BROADCAST = Object.freeze({ id: "", all: true });
class MentionSuggest extends EditorSuggest {
  onTrigger(cursor, editor, file) {
    // No completion in hidden, private or archived notes (Archive segments and Obsidian's Excluded files).
    if (file ? !/\.md$/i.test(file.path) || protectedPath(file.path) || archivedPath(file.path, this.app) : !this.composer(editor)) return null;
    const before = editor.getLine(cursor.line).slice(0, cursor.ch);
    const match = /(^|[\s([{])@(\{[^{}@\n]{0,60}|[\p{L}\p{M}\p{N}_.-]{0,60})$/u.exec(before);
    if (!match || /`[^`]*$/.test(before)) return null;
    const prefix = editor.getRange({ line: 0, ch: 0 }, cursor);
    if (prefix.length > 1048576) return null;
    const state = lineContext(prefix); if (state.fence || state.yaml || state.comment) return null;
    return { start: { line: cursor.line, ch: cursor.ch - match[2].length - 1 }, end: cursor, query: match[2].replace(/^\{/, "") };
  }
  // A comment composer has no file. Only the Orbit live editor that is the workspace's active editor qualifies,
  // and its source note, when it names one, passes the same path checks.
  composer(editor) {
    let owner; try { owner = this.app.workspace?.activeEditor; } catch { return false; }
    if (owner?.orbitLiveEditor !== true || !editor || owner.editor !== editor) return false;
    const path = owner.path;
    return !path || (!protectedPath(path) && !archivedPath(path, this.app));
  }
  getSuggestions(context) {
    // Alias or login prefixes rank before substring matches; sort is stable for the roster order.
    const query = aliasKey(context.query), rank = member => memberTokens(member).some(token => aliasKey(token).startsWith(query)) ? 0 : 1;
    const roster = membersOf(this.app).filter(member => validLogin(member.id));
    const rows = roster.filter(member => memberTokens(member).some(token => aliasKey(token).includes(query))).sort((a, b) => rank(a) - rank(b)).slice(0, 30);
    const words = [...BROADCAST_TOKENS, t("@All").replace(/^@/, "")].map(aliasKey);
    if (!roster.length || !words.some(word => word.startsWith(query))) return rows;
    const lead = !query || words.includes(query) ? 0 : rows.filter(member => rank(member) === 0).length;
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
    renderPerson(el, member.id, { label: member.label }); el.createSpan({ text: personTitle(member.id, member.label) });
  }
  selectSuggestion(member) {
    if (!this.context) return;
    this.context.editor.replaceRange(member.all ? "@all " : `${mentionToken(member, membersOf(this.app))} `, this.context.start, this.context.end); this.close();
  }
}
module.exports = { renderPerson, membersOf, pickMember, pickMembers, MentionSuggest, aliasKey, memberTokens, validateAlias, mentionToken, personHue, personColor, personInitials, personTitle, MAX_ALIAS_LENGTH };
