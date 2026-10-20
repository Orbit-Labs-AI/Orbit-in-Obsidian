"use strict";
const { FuzzySuggestModal, Modal, EditorSuggest, Notice, setIcon } = require("obsidian");
const { lineContext, archivedPath, protectedPath, BROADCAST_TOKENS, isBroadcastToken } = require("./markdown");
const { validLogin } = require("./core");
const { t } = require("./i18n");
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
  const node = parent.ownerDocument.createElement(onClick ? "button" : "span");
  const initials = login ? personInitials(label, login) : "+";
  node.className = `orbit-person${mention ? " orbit-person-mention" : ""}${!mention && CJK.test(initials) ? " orbit-person-cjk" : ""} ${size}`; if (onClick) node.type = "button";
  node.textContent = mention ? `@${label || login}` : initials;
  node.style.setProperty("--orbit-person-hue", String(personColor(login, members)));
  node.title = login ? personTitle(login, label) : emptyLabel;
  node.setAttribute("aria-label", node.title);
  if (onClick) node.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); onClick(login); });
  parent.appendChild(node); return node;
}
class MemberPicker extends FuzzySuggestModal {
  constructor(app, choose, allowEmpty = false) { super(app); this.choose = choose; this.allowEmpty = allowEmpty; this.setPlaceholder(t("Find a member…")); }
  getItems() { return [...(this.allowEmpty ? [{ id: "", label: t("Unassigned") }] : []), ...membersOf(this.app)]; }
  getItemText(item) { return memberTokens(item).join(" "); }
  renderSuggestion(result, el) {
    const member = result.item; el.addClass("orbit-member-option"); renderPerson(el, member.id, { label: member.label });
    const text = el.createDiv(); text.createDiv({ text: member.label }); text.createEl("small", { text: member.id ? t("@{login}{source}", { login: member.id, source: member.joined === false ? t(" · roster") : "" }) : t("No assignee") });
  }
  onChooseItem(item) { Promise.resolve(this.choose(item.id)).catch(error => new Notice(t(error.message))); }
}
function pickMember(app, choose, allowEmpty = false) { new MemberPicker(app, choose, allowEmpty).open(); }
class MultiMemberPicker extends Modal {
  constructor(app, initial, choose) { super(app); this.selected = new Set(initial); this.choose = choose; }
  onOpen() {
    this.titleEl.setText(t("Select members")); const search = this.contentEl.createEl("input", { type: "search", placeholder: t("Find a member…") });
    search.setAttribute("aria-label", t("Find members")); const list = this.contentEl.createDiv({ cls: "orbit-member-list" });
    const render = () => {
      list.empty();
      const all = membersOf(this.app); const known = new Set(all.map(m => m.id));
      for (const id of this.selected) if (!known.has(id)) all.push({ id, label: t("{login} (not joined yet)", { login: id }) });
      for (const member of all.filter(m => memberTokens(m).some(token => aliasKey(token).includes(aliasKey(search.value))))) {
        const label = list.createEl("label", { cls: "orbit-member-option" }); const box = label.createEl("input", { type: "checkbox" }); box.checked = this.selected.has(member.id);
        box.addEventListener("change", () => box.checked ? this.selected.add(member.id) : this.selected.delete(member.id));
        renderPerson(label, member.id, { label: member.label }); label.createSpan({ text: `${personTitle(member.id, member.label)}${member.joined === false ? t(" · roster") : ""}` });
      }
    };
    search.addEventListener("input", render); render();
    const error = this.contentEl.createDiv({ cls: "orbit-identity-inline-error", attr: { role: "alert" } });
    const save = this.contentEl.createEl("button", { text: t("Apply members"), cls: "mod-cta" });
    save.addEventListener("click", async () => { save.disabled = true; error.setText(""); try { await this.choose([...this.selected]); this.close(); } catch (e) { error.setText(t(e.message)); save.disabled = false; } });
    search.focus();
  }
  onClose() { this.contentEl.empty(); }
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
