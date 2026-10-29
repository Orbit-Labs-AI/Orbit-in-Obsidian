"use strict";
// Field controls shared by Board, Decisions and Notify: each field gets the control its function needs instead of
// free text. Contract (stable; feature-detect new exports):
// - openListPicker(app, { title, items, multiple, selected, max, placeholder, empty, note, applyLabel, onApply })
//   A searchable dialog. items: [{ id, title, meta, chip: { text, tone }, icon, disabled, search }]. Single: a click or
//   Enter applies one id. Multiple: click rows to check several, then Add/Apply. onApply(id | ids) may be async; a
//   thrown error shows inline and the dialog stays open.
// - pickTasks(app, { tasks, selected, exclude, multiple, title, applyLabel, describe, onApply }) and
//   pickDecision(app, { decisions, selected, onApply }) build items from records (taskItem / decisionItem).
// - pickNotes(app, { exclude, max, note, onApply }) multi-selects Markdown notes (never Archive, private, hidden or
//   Orbit data); onApply(paths).
// - chipList(parent, { items: [{ id, label, title, icon, tone, onOpen }], onRemove(id), empty, disabled }) removable chips.
// - relationList(parent, { rows: [{ id, title, chip, meta, onOpen }], onRemove(id), addLabel, onAdd, empty, disabled })
//   a module of rows like Subtasks: status chip, title, open, × remove, and one add button.
// - tokenField(parent, { value, suggestions, placeholder, label, onChange, disabled, maxLength }) multi-select labels:
//   chips, typing creates, Enter/comma adds, Backspace on empty removes the last, × removes one. `.value` is an array.
// - comboField(parent, { value, options, placeholder, label, createLabel, onChange, disabled }) single select with
//   search, "New …" from the typed text and a clear button. `.value` is a string.
// - frequencyField(parent, { value, onChange, disabled, label }) recurrence: canonical strings (daily, weekdays, weekly,
//   biweekly, monthly, every N days|weeks|months); an unrecognized stored text shows as it is until replaced.
// - dateTimeField(parent, { value (ISO), onChange, placeholder, label, disabled, defaultTime }) date picker plus time.
// Every field element dispatches "change" after an explicit change and exposes `value` and `disabled` like a control.
const obsidian = require("obsidian");
const { Modal, setIcon } = obsidian;
const { t } = require("./i18n");
const { dateField } = require("./date-picker");
const { archivedPath, within } = require("./markdown");
const { inStore } = require("./store-layout");
const { safeNotePath } = require("./core");

const STATUS_TONES = { backlog: "gray", todo: "gray", "in-progress": "yellow", "in-review": "purple", done: "green", canceled: "gray", archived: "gray" };
const STATUS_LABELS = { backlog: "Backlog", todo: "Todo", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled", archived: "Archived" };
const DECISION_STATES = { draft: ["Draft", "gray"], open: ["Voting", "accent"], closed: ["Closed", "green"] };
const MAX_ROWS = 150;
const ORBIT_KINDS = ["personal-tasks", "personal-board"];

let styled = new WeakSet(), serial = 0;
// One stylesheet per document, so every plugin that bundles this module gets the same look without Identity changes.
function ensureStyles(doc) {
  if (!doc?.head || styled.has(doc)) return;
  styled.add(doc);
  if (doc.getElementById("orbit-pickers-style")) return;
  const style = doc.createElement("style");
  style.id = "orbit-pickers-style";
  style.textContent = CSS;
  doc.head.appendChild(style);
}
function node(parent, tag, className = "", text) {
  const el = parent.ownerDocument.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  parent.appendChild(el);
  return el;
}
function icon(parent, name, className = "orbit-picker-glyph") {
  const el = node(parent, "span", className);
  el.setAttribute("aria-hidden", "true");
  try { setIcon?.(el, name); } catch { /* Icons are decoration. */ }
  return el;
}
function chipEl(parent, text, tone = "gray") {
  const el = node(parent, "span", "orbit-ui-chip", text);
  el.dataset.tone = tone;
  return el;
}
// Markdown titles shown as one plain line: no emphasis markers, link syntax, IDs or Orbit markers.
function plainText(text) {
  return String(text ?? "").replace(/<!--[\s\S]*?-->/g, "").replace(/\s+\^[\w-]+\s*$/, "")
    .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (match, target, alias) => alias || target)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|==|`/g, "").replace(/\$([^$]+)\$/g, "$1")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "").replace(/\s+/g, " ").trim();
}
const fold = text => String(text ?? "").normalize("NFKC").toLocaleLowerCase();
// Substring match on every word, so "周会 记录" finds "团队/会议记录/周会".
function matcher(query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return text => { const haystack = fold(text); return words.every(word => haystack.includes(word)); };
}
function fire(el) {
  const Change = el.ownerDocument.defaultView?.Event;
  if (Change) el.dispatchEvent(new Change("change", { bubbles: true }));
}
// Exposes `value` and `disabled` on a field element like a form control.
function controlProps(el, get, set, onDisabled) {
  let disabled = false;
  Object.defineProperty(el, "value", { configurable: true, get, set });
  Object.defineProperty(el, "disabled", { configurable: true, get: () => disabled, set: next => { disabled = Boolean(next); el.classList.toggle("is-disabled", disabled); el.setAttribute("aria-disabled", String(disabled)); onDisabled?.(disabled); } });
}

// ---- Searchable list dialog --------------------------------------------------------------------------------------

class ListPicker extends Modal {
  constructor(app, options) {
    super(app);
    this.options = options;
    this.multiple = Boolean(options.multiple);
    this.max = Number.isInteger(options.max) && options.max > 0 ? options.max : Infinity;
    this.selected = new Set(options.selected || []);
    this.initial = new Set(this.selected);
    this.busy = false;
  }
  onOpen() {
    ensureStyles(this.contentEl.ownerDocument);
    this.modalEl.classList.add("orbit-ui-modal", "mod-narrow", "orbit-picker");
    this.titleEl?.setText?.(this.options.title || t("Choose"));
    const contentEl = this.contentEl;
    this.search = node(contentEl, "input", "orbit-picker-search");
    this.search.type = "search"; this.search.autocomplete = "off"; this.search.spellcheck = false;
    this.search.placeholder = this.options.placeholder || t("Search…");
    this.search.setAttribute("aria-label", this.options.placeholder || t("Search…"));
    if (this.options.note) node(contentEl, "p", "orbit-picker-note", this.options.note);
    this.list = node(contentEl, "div", "orbit-picker-list");
    this.list.setAttribute("role", this.multiple ? "group" : "listbox");
    this.error = node(contentEl, "div", "orbit-ui-banner orbit-picker-error");
    this.error.dataset.tone = "error"; this.error.setAttribute("role", "alert"); this.error.hidden = true;
    if (this.multiple) {
      const footer = node(contentEl, "div", "orbit-ui-modal-footer orbit-picker-footer");
      this.count = node(footer, "span", "orbit-picker-count");
      this.count.setAttribute("aria-live", "polite");
      node(footer, "span", "orbit-ui-spacer");
      const cancel = node(footer, "button", "orbit-ui-btn mod-quiet", t("Cancel")); cancel.type = "button";
      cancel.addEventListener("click", () => this.close());
      this.applyButton = node(footer, "button", "orbit-ui-btn mod-primary", this.options.applyLabel || t("Apply")); this.applyButton.type = "button";
      this.applyButton.addEventListener("click", () => this.apply());
    }
    this.search.addEventListener("input", () => this.render());
    this.search.addEventListener("keydown", event => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "ArrowDown") { event.preventDefault(); this.rows()[0]?.focus(); }
      else if (event.key === "Enter") {
        event.preventDefault();
        // Single: Enter picks the highlighted first row. Multiple: Enter applies the checked rows.
        if (this.multiple) this.apply(); else this.rows()[0]?.click();
      }
    });
    this.list.addEventListener("keydown", event => this.listKey(event));
    this.render();
    this.search.focus();
  }
  rows() { return [...this.list.querySelectorAll(".orbit-picker-row:not([aria-disabled='true'])")]; }
  listKey(event) {
    const rows = this.rows(), index = rows.indexOf(event.target);
    if (index < 0 || event.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = index + (event.key === "ArrowDown" ? 1 : -1);
      if (next < 0) this.search.focus(); else rows[Math.min(next, rows.length - 1)].focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault(); rows[event.key === "Home" ? 0 : rows.length - 1].focus();
    } else if (event.key === " " && this.multiple) {
      event.preventDefault(); event.target.click();
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (this.multiple) this.apply(); else event.target.click();
    } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      // Typing on a row continues the search.
      event.preventDefault(); this.search.value += event.key; this.search.focus(); this.render();
    }
  }
  render() {
    const focused = this.list.contains(this.contentEl.ownerDocument.activeElement) ? this.contentEl.ownerDocument.activeElement?.dataset?.id : null;
    this.list.replaceChildren();
    const test = matcher(this.search.value);
    const items = (this.options.items || []).filter(item => test([item.title, item.meta, item.search].filter(Boolean).join(" ")));
    // Selected rows first while the search is empty, so a long list shows what is already chosen.
    if (!this.search.value.trim() && this.multiple) items.sort((a, b) => Number(this.initial.has(b.id)) - Number(this.initial.has(a.id)));
    for (const item of items.slice(0, MAX_ROWS)) this.row(item);
    if (items.length > MAX_ROWS) node(this.list, "p", "orbit-picker-more", t("Showing {count} of {total}. Type to narrow the list.", { count: MAX_ROWS, total: items.length }));
    if (!items.length) node(this.list, "p", "orbit-picker-empty", this.search.value.trim() ? t("Nothing matches “{query}”.", { query: this.search.value.trim() }) : this.options.empty || t("Nothing to choose yet."));
    this.rows()[0]?.setAttribute("data-active", "true");
    if (focused) this.rows().find(row => row.dataset.id === focused)?.focus();
    this.counted();
  }
  row(item) {
    const checked = this.selected.has(item.id);
    const row = node(this.list, "div", `orbit-picker-row${checked ? " is-checked" : ""}`);
    row.tabIndex = 0; row.dataset.id = item.id;
    row.setAttribute("role", this.multiple ? "checkbox" : "option");
    row.setAttribute(this.multiple ? "aria-checked" : "aria-selected", String(checked));
    const blocked = item.disabled || (this.multiple && !checked && this.selected.size >= this.max);
    if (blocked) { row.setAttribute("aria-disabled", "true"); row.tabIndex = -1; }
    if (this.multiple) { const box = node(row, "span", "orbit-picker-check"); box.setAttribute("aria-hidden", "true"); if (checked) icon(box, "check"); }
    else if (checked) icon(row, "check", "orbit-picker-glyph orbit-picker-current");
    if (item.icon) icon(row, item.icon);
    const text = node(row, "span", "orbit-picker-text");
    node(text, "span", "orbit-picker-title", item.title || t("Untitled"));
    if (item.meta) node(text, "span", "orbit-picker-meta", item.meta);
    if (item.chip?.text) chipEl(row, item.chip.text, item.chip.tone || "gray");
    if (item.disabled && item.hint) row.title = item.hint;
    row.addEventListener("click", () => {
      if (blocked || this.busy) return;
      if (!this.multiple) { void this.run(item.id); return; }
      if (this.selected.has(item.id)) this.selected.delete(item.id);
      else { if (this.max === 1) this.selected.clear(); this.selected.add(item.id); }
      this.render();
    });
  }
  counted() {
    if (!this.count) return;
    this.count.textContent = t("{count} chosen", { count: this.selected.size });
    const same = this.selected.size === this.initial.size && [...this.selected].every(id => this.initial.has(id));
    this.applyButton.disabled = this.busy || (same && !this.options.allowUnchanged);
  }
  apply() { if (this.multiple && !this.applyButton.disabled) void this.run([...this.selected]); }
  // The dialog stays open while the choice is written, so a refusal shows here instead of in a toast.
  async run(value) {
    if (this.busy) return;
    this.busy = true; this.error.hidden = true; this.list.setAttribute("aria-busy", "true"); this.counted();
    try { await this.options.onApply?.(value); this.close(); }
    catch (error) { this.error.textContent = t(error?.message || String(error)); this.error.hidden = false; }
    finally { this.busy = false; this.list.removeAttribute("aria-busy"); if (this.count) this.counted(); }
  }
  onClose() { this.contentEl.replaceChildren(); }
}
function openListPicker(app, options) { const picker = new ListPicker(app, options); picker.open(); return picker; }

// ---- Record items ------------------------------------------------------------------------------------------------

const conflicted = record => Object.keys(record?.conflicts || {}).length > 0;
// A task's status as shown everywhere: Archived wins over the stored status (old builds keep both fields).
function taskStatus(record) { return record?.values?.archived ? "archived" : record?.values?.status || "todo"; }
function statusChip(record) {
  if (conflicted(record)) return { text: t("Conflict"), tone: "red" };
  const status = taskStatus(record);
  return { text: t(STATUS_LABELS[status] || status), tone: STATUS_TONES[status] || "gray" };
}
// Where a task lives, as a short breadcrumb: its note (or project) and heading.
function taskPlace(record) {
  const path = record?.source?.path || record?.values?.note || "";
  const file = path ? path.split("/").at(-1).replace(/\.md$/i, "") : "";
  const headings = (record?.source?.headings || []).map(item => plainText(typeof item === "string" ? item : item?.text ?? "")).filter(Boolean);
  if (headings[0] && fold(headings[0]) === fold(file)) headings.shift();
  // Member task notes all share one file name; the project says more there.
  if (record?.source?.personal) return [plainText(record.values?.project || ""), ...headings.slice(-1)].filter(Boolean).join(" › ");
  return [record?.values?.project ? plainText(record.values.project) : "", plainText(file), ...headings.slice(-1)].filter(Boolean).join(" › ");
}
function taskItem(record) {
  return { id: record.id, title: plainText(record.values?.title) || t("Untitled task"), meta: taskPlace(record), chip: statusChip(record),
    search: [record.values?.project, ...(record.values?.labels || [])].join(" ") };
}
function decisionItem(record) {
  const [text, tone] = conflicted(record) ? ["Conflict", "red"] : record.archived ? ["Archived", "gray"] : DECISION_STATES[record.values?.status] || DECISION_STATES.open;
  return { id: record.id, title: plainText(record.values?.title) || t("Untitled decision"), chip: { text: t(text), tone }, icon: "vote" };
}
function pickTasks(app, { tasks = [], selected = [], exclude = [], multiple = false, title, applyLabel, describe = taskItem, onApply, max, empty, note } = {}) {
  const skip = new Set(exclude);
  return openListPicker(app, { title: title || t(multiple ? "Choose tasks" : "Choose a task"), multiple, max, note, selected, applyLabel: applyLabel || t("Add"),
    placeholder: t("Find a task…"), empty: empty || t("No other tasks yet."), items: tasks.filter(task => !skip.has(task.id)).map(describe), onApply });
}
function pickDecision(app, { decisions = [], selected = "", onApply, title } = {}) {
  return openListPicker(app, { title: title || t("Choose a decision"), selected: selected ? [selected] : [], placeholder: t("Find a decision…"),
    empty: t("No decisions yet."), items: decisions.map(decisionItem), onApply });
}
// Markdown notes a task or decision may link: never Archive, private, hidden or ignored notes, nor Orbit's own data.
function linkableNotes(app) {
  const orbitData = file => inStore(file.path) || ORBIT_KINDS.includes(app.metadataCache?.getFileCache?.(file)?.frontmatter?.orbit_kind);
  return (app.vault?.getMarkdownFiles?.() || []).filter(file => safeNotePath(file.path) && !archivedPath(file.path, app) && !orbitData(file));
}
function pickNotes(app, { exclude = [], selected = [], max, note, title, onApply } = {}) {
  const skip = new Set(exclude);
  const files = linkableNotes(app).filter(file => !skip.has(file.path)).sort((a, b) => (b.stat?.mtime || 0) - (a.stat?.mtime || 0));
  return openListPicker(app, { title: title || t("Link documents"), multiple: true, max, note, selected, applyLabel: t("Link"),
    placeholder: t("Find a note to link…"), empty: t("No notes to link."),
    items: files.map(file => ({ id: file.path, title: file.basename || file.path.split("/").at(-1).replace(/\.md$/i, ""), meta: file.parent?.path && file.parent.path !== "/" ? file.parent.path : "", icon: "file-text", search: file.path })),
    onApply });
}

// ---- Chips and relation modules ----------------------------------------------------------------------------------

function chipList(parent, { items = [], onRemove, empty = "", disabled = false, className = "" } = {}) {
  ensureStyles(parent.ownerDocument);
  const list = node(parent, "div", `orbit-picker-chips${className ? ` ${className}` : ""}`);
  for (const item of items) {
    const chip = node(list, "span", "orbit-picker-chip");
    if (item.tone) chip.dataset.tone = item.tone;
    const body = item.onOpen ? node(chip, "button", "orbit-picker-chip-open") : node(chip, "span", "orbit-picker-chip-open");
    if (item.onOpen) { body.type = "button"; body.addEventListener("click", () => item.onOpen(item.id)); }
    if (item.icon) icon(body, item.icon);
    node(body, "span", "orbit-picker-chip-label", item.label);
    if (item.title) body.title = item.title;
    if (item.focusKey) body.dataset.focusKey = `${item.focusKey}-open`;
    if (!disabled && onRemove) {
      const remove = node(chip, "button", "orbit-picker-chip-remove"); remove.type = "button";
      icon(remove, "x", "orbit-picker-glyph");
      remove.setAttribute("aria-label", t("Remove {name}", { name: item.label }));
      if (item.focusKey) remove.dataset.focusKey = `${item.focusKey}-remove`;
      remove.addEventListener("click", event => { event.stopPropagation(); onRemove(item.id); });
    }
  }
  if (!items.length && empty) node(list, "span", "orbit-picker-empty-inline", empty);
  return list;
}
function relationList(parent, { rows = [], onRemove, addLabel = "", onAdd, empty = "", disabled = false, focusKey = "relation" } = {}) {
  ensureStyles(parent.ownerDocument);
  const box = node(parent, "div", "orbit-picker-relations");
  for (const row of rows) {
    const line = node(box, "div", "orbit-picker-relation");
    if (row.chip?.text) chipEl(line, row.chip.text, row.chip.tone || "gray");
    const open = node(line, row.onOpen ? "button" : "span", "orbit-picker-relation-title");
    if (row.onOpen) { open.type = "button"; open.addEventListener("click", () => row.onOpen(row.id)); open.title = t("Open details"); }
    open.textContent = row.title;
    open.dataset.focusKey = `${focusKey}-${row.id}-open`;
    if (row.meta) node(line, "span", "orbit-picker-relation-meta", row.meta);
    if (!disabled && onRemove) {
      const remove = node(line, "button", "orbit-ui-icon-btn mod-small orbit-picker-relation-remove"); remove.type = "button";
      icon(remove, "x", "orbit-picker-glyph");
      remove.setAttribute("aria-label", t("Remove {name}", { name: row.title }));
      remove.dataset.focusKey = `${focusKey}-${row.id}-remove`;
      remove.addEventListener("click", () => onRemove(row.id));
    }
  }
  if (!rows.length && empty) node(box, "p", "orbit-picker-empty-inline", empty);
  if (!disabled && onAdd && addLabel) {
    const add = node(box, "button", "orbit-ui-btn mod-quiet mod-small mod-flush orbit-picker-add"); add.type = "button";
    icon(add, "plus", "orbit-picker-glyph");
    node(add, "span", "", addLabel);
    add.dataset.focusKey = `${focusKey}-add`;
    add.addEventListener("click", () => onAdd(add));
  }
  return box;
}

// ---- Suggestion popover ------------------------------------------------------------------------------------------

// A listbox under an anchor, outside any scrolling dialog body (it joins the modal container, like the date picker).
class Suggestions {
  constructor(anchor, { onPick, label }) {
    this.anchor = anchor; this.onPick = onPick; this.doc = anchor.ownerDocument; this.win = this.doc.defaultView || globalThis;
    this.items = []; this.active = -1; this.id = `orbit-picker-suggest-${++serial}`; this.label = label || "";
  }
  get open() { return Boolean(this.root?.isConnected); }
  show(items) {
    this.items = items; this.active = items.length ? 0 : -1;
    if (!items.length) { this.hide(); return; }
    if (!this.open) {
      this.root = this.doc.createElement("div");
      this.root.className = "orbit-picker-suggest"; this.root.id = this.id;
      this.root.setAttribute("role", "listbox"); if (this.label) this.root.setAttribute("aria-label", this.label);
      // pointerdown keeps focus in the input; the click picks.
      this.root.addEventListener("pointerdown", event => event.preventDefault());
      (this.anchor.closest?.(".modal-container") || this.doc.body).appendChild(this.root);
      this.onMove = () => this.place();
      this.doc.addEventListener("scroll", this.onMove, true);
      this.win.addEventListener("resize", this.onMove);
    }
    this.render(); this.place();
  }
  render() {
    this.root.replaceChildren();
    this.items.forEach((item, index) => {
      const row = node(this.root, "div", `orbit-picker-suggest-row${index === this.active ? " is-active" : ""}`);
      row.id = `${this.id}-${index}`; row.setAttribute("role", "option"); row.setAttribute("aria-selected", String(index === this.active));
      if (item.icon) icon(row, item.icon);
      node(row, "span", "orbit-picker-suggest-text", item.label);
      if (item.hint) node(row, "span", "orbit-picker-meta", item.hint);
      row.addEventListener("click", () => this.onPick(item));
    });
    this.anchor.setAttribute?.("aria-activedescendant", this.active >= 0 ? `${this.id}-${this.active}` : "");
  }
  move(step) {
    if (!this.open || !this.items.length) return false;
    this.active = (this.active + step + this.items.length) % this.items.length;
    this.render(); return true;
  }
  current() { return this.open && this.active >= 0 ? this.items[this.active] : null; }
  place() {
    if (!this.open) return;
    if (!this.anchor.isConnected) { this.hide(); return; }
    const box = this.anchor.getBoundingClientRect(), height = this.root.offsetHeight, margin = 8;
    const below = box.bottom + 4, top = below + height <= this.win.innerHeight - margin ? below : Math.max(margin, box.top - 4 - height);
    this.root.style.left = `${Math.round(Math.max(margin, Math.min(box.left, this.win.innerWidth - margin - this.root.offsetWidth)))}px`;
    this.root.style.top = `${Math.round(top)}px`;
    this.root.style.minWidth = `${Math.round(Math.min(Math.max(box.width, 200), 360))}px`;
  }
  hide() {
    if (!this.root) return;
    this.doc.removeEventListener("scroll", this.onMove, true);
    this.win.removeEventListener("resize", this.onMove);
    this.root.remove(); this.root = null; this.active = -1;
    this.anchor.removeAttribute?.("aria-activedescendant");
  }
}

// ---- Labels ------------------------------------------------------------------------------------------------------

function tokenField(parent, { value = [], suggestions = () => [], placeholder = "", label = "", onChange, disabled = false, maxLength = 100, max = 100 } = {}) {
  ensureStyles(parent.ownerDocument);
  const el = node(parent, "div", "orbit-picker-tokens");
  let values = [...new Set((value || []).map(String))];
  const chips = node(el, "span", "orbit-picker-token-list");
  const input = node(el, "input", "orbit-picker-token-input");
  input.type = "text"; input.autocomplete = "off"; input.spellcheck = false; input.placeholder = placeholder;
  input.setAttribute("role", "combobox"); input.setAttribute("aria-autocomplete", "list"); input.setAttribute("aria-expanded", "false");
  if (label) input.setAttribute("aria-label", label);
  const list = new Suggestions(input, { label, onPick: item => add(item.value) });
  input.setAttribute("aria-controls", list.id);
  const commit = () => { onChange?.([...values]); fire(el); };
  const render = () => {
    chips.replaceChildren();
    for (const item of values) {
      const chip = node(chips, "span", "orbit-picker-chip is-token");
      node(chip, "span", "orbit-picker-chip-label", item);
      if (!el.disabled) {
        const remove = node(chip, "button", "orbit-picker-chip-remove"); remove.type = "button"; remove.tabIndex = -1;
        icon(remove, "x"); remove.setAttribute("aria-label", t("Remove {name}", { name: item }));
        remove.addEventListener("click", () => { values = values.filter(entry => entry !== item); render(); commit(); input.focus(); });
      }
    }
    input.placeholder = values.length ? "" : placeholder;
  };
  function add(text) {
    const next = String(text ?? "").replace(/[,，]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength);
    input.value = ""; list.hide(); input.setAttribute("aria-expanded", "false");
    if (!next || values.includes(next) || values.length >= max) { suggest(); return; }
    values.push(next); render(); commit();
  }
  function suggest() {
    if (el.disabled || el.ownerDocument.activeElement !== input) { list.hide(); return; }
    const typed = input.value.trim(), test = matcher(typed), known = [...new Set((suggestions() || []).map(String))];
    const items = known.filter(item => !values.includes(item) && test(item)).slice(0, 8).map(item => ({ label: item, value: item, icon: "tag" }));
    // Enter adds what was typed: a new label leads the list; an existing one is matched exactly.
    const exact = known.find(item => fold(item) === fold(typed));
    if (typed && !exact && !values.includes(typed)) items.unshift({ label: t("Create “{name}”", { name: typed }), value: typed, icon: "plus" });
    else if (exact) items.sort((a, b) => Number(b.value === exact) - Number(a.value === exact));
    list.show(items); input.setAttribute("aria-expanded", String(list.open));
  }
  input.addEventListener("focus", suggest);
  input.addEventListener("input", () => { if (/[,，]/.test(input.value)) { add(input.value); return; } suggest(); });
  input.addEventListener("blur", () => { list.hide(); input.setAttribute("aria-expanded", "false"); if (input.value.trim()) add(input.value); });
  input.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { if (list.move(event.key === "ArrowDown" ? 1 : -1)) event.preventDefault(); else if (event.key === "ArrowDown") { suggest(); event.preventDefault(); } }
    else if (event.key === "Enter") {
      // The highlighted suggestion wins (it completes the typed text); otherwise the typed text becomes a new label.
      const current = list.current(), typed = input.value.trim();
      if (current || typed) { event.preventDefault(); event.stopPropagation(); add(current ? current.value : typed); }
    } else if (event.key === "Backspace" && !input.value && values.length) { values = values.slice(0, -1); render(); commit(); }
    else if (event.key === "Escape" && list.open) { event.preventDefault(); event.stopPropagation(); list.hide(); }
  });
  el.addEventListener("click", event => { if (event.target === el || event.target === chips) input.focus(); });
  controlProps(el, () => [...values], next => { values = [...new Set((next || []).map(String))]; render(); }, off => { input.disabled = off; render(); });
  el.disabled = disabled;
  el.focus = options => input.focus(options);
  render();
  return el;
}

// ---- Single select with search and creation -----------------------------------------------------------------------

function comboField(parent, { value = "", options = () => [], placeholder = "", label = "", createLabel = "New “{name}”", onChange, disabled = false, maxLength = 120, format = text => text } = {}) {
  ensureStyles(parent.ownerDocument);
  const el = node(parent, "div", "orbit-picker-combo");
  let current = String(value || "");
  const input = node(el, "input", "orbit-picker-combo-input");
  input.type = "text"; input.autocomplete = "off"; input.spellcheck = false; input.placeholder = placeholder;
  input.setAttribute("role", "combobox"); input.setAttribute("aria-autocomplete", "list"); input.setAttribute("aria-expanded", "false");
  if (label) input.setAttribute("aria-label", label);
  const clear = node(el, "button", "orbit-ui-icon-btn mod-small orbit-picker-combo-clear"); clear.type = "button";
  icon(clear, "x"); clear.setAttribute("aria-label", t("Clear"));
  const list = new Suggestions(input, { label, onPick: item => choose(item.value) });
  input.setAttribute("aria-controls", list.id);
  const show = () => { input.value = current ? format(current) : ""; clear.hidden = !current || el.disabled; };
  function choose(next) {
    next = String(next ?? "").replace(/\s+/g, " ").trim().slice(0, maxLength);
    list.hide(); input.setAttribute("aria-expanded", "false");
    const changed = next !== current; current = next; show();
    if (changed) { onChange?.(current); fire(el); }
  }
  function suggest(all = false) {
    if (el.disabled) return;
    const typed = all ? "" : input.value.trim(), test = matcher(typed), known = [...new Set((options() || []).map(String).filter(Boolean))];
    const items = known.filter(item => test(item) || test(format(item))).slice(0, 12).map(item => ({ label: format(item), value: item, icon: item === current ? "check" : "folder" }));
    const exact = known.find(item => fold(item) === fold(typed));
    if (typed && !exact) items.unshift({ label: t(createLabel, { name: typed }), value: typed, icon: "plus" });
    else if (exact) items.sort((a, b) => Number(b.value === exact) - Number(a.value === exact));
    list.show(items); input.setAttribute("aria-expanded", String(list.open));
  }
  input.addEventListener("focus", () => { input.select?.(); suggest(true); });
  input.addEventListener("input", () => suggest());
  // Leaving the field never keeps half-typed text: an explicit choice or Enter commits, anything else reverts.
  input.addEventListener("blur", () => { list.hide(); input.setAttribute("aria-expanded", "false"); show(); });
  input.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); if (!list.move(event.key === "ArrowDown" ? 1 : -1)) suggest(true); }
    else if (event.key === "Enter") {
      event.preventDefault(); event.stopPropagation();
      const item = list.current();
      if (item) choose(item.value); else if (!input.value.trim()) choose("");
    } else if (event.key === "Escape" && list.open) { event.preventDefault(); event.stopPropagation(); list.hide(); show(); }
  });
  clear.addEventListener("click", () => { choose(""); input.focus(); });
  controlProps(el, () => current, next => { current = String(next ?? ""); show(); }, off => { input.disabled = off; show(); });
  el.disabled = disabled;
  el.focus = focusOptions => input.focus(focusOptions);
  show();
  return el;
}

// ---- Recurrence --------------------------------------------------------------------------------------------------

const UNITS = ["days", "weeks", "months"];
const PRESETS = [["daily", "Every day"], ["weekdays", "Every weekday"], ["weekly", "Every week"], ["biweekly", "Every two weeks"], ["monthly", "Every month"]];
// Canonical stored form → { kind, n, unit }; null for empty or unrecognized text (shown as typed).
function parseFrequency(text) {
  const value = String(text ?? "").trim().toLowerCase();
  if (!value) return null;
  if (PRESETS.some(([id]) => id === value)) return { kind: value };
  const match = /^every (\d{1,3}) (day|week|month)s?$/.exec(value);
  if (!match || Number(match[1]) < 1) return null;
  return { kind: "every", n: Number(match[1]), unit: `${match[2]}s` };
}
function frequencyValue({ kind, n, unit }) {
  if (kind !== "every") return kind || "";
  const count = Math.max(1, Math.min(365, Math.round(Number(n) || 1))), base = UNITS.includes(unit) ? unit : "weeks";
  return `every ${count} ${count === 1 ? base.slice(0, -1) : base}`;
}
// Localized label: 每天, 每个工作日, 每周, 每两周, 每月, 每 N 天/周/月; other text as it is.
function formatFrequency(text) {
  const parsed = parseFrequency(text);
  if (!parsed) return String(text ?? "").trim();
  if (parsed.kind !== "every") return t(PRESETS.find(([id]) => id === parsed.kind)[1]);
  return t({ days: "Every {count} days", weeks: "Every {count} weeks", months: "Every {count} months" }[parsed.unit], { count: parsed.n });
}
function frequencyField(parent, { value = "", onChange, disabled = false, label = "" } = {}) {
  ensureStyles(parent.ownerDocument);
  const el = node(parent, "div", "orbit-picker-frequency");
  let current = String(value ?? "");
  const kind = node(el, "select", "dropdown orbit-picker-frequency-kind");
  if (label) kind.setAttribute("aria-label", label);
  const count = node(el, "input", "orbit-picker-frequency-count");
  count.type = "number"; count.min = "1"; count.max = "365"; count.step = "1"; count.setAttribute("aria-label", t("Interval"));
  const unit = node(el, "select", "dropdown orbit-picker-frequency-unit");
  unit.setAttribute("aria-label", t("Unit"));
  for (const [id, text] of [["days", "days"], ["weeks", "weeks"], ["months", "months"]]) { const option = node(unit, "option", "", t(text)); option.value = id; }
  const options = () => {
    kind.replaceChildren();
    const parsed = parseFrequency(current), legacy = current.trim() && !parsed;
    for (const [id, text] of [["", t("Does not repeat")], ...PRESETS.map(([id, text]) => [id, t(text)]), ["every", t("Custom interval…")], ...(legacy ? [["legacy", `“${current.trim()}”`]] : [])]) {
      const option = node(kind, "option", "", text); option.value = id;
    }
    kind.value = legacy ? "legacy" : parsed?.kind || "";
    const custom = parsed?.kind === "every";
    count.hidden = unit.hidden = !custom;
    if (custom) { count.value = String(parsed.n); unit.value = parsed.unit; }
  };
  const commit = next => { if (next === current) return; current = next; options(); onChange?.(current); fire(el); };
  kind.addEventListener("change", event => {
    event.stopPropagation();
    if (kind.value === "legacy") return;
    if (kind.value === "every") { const parsed = parseFrequency(current); commit(frequencyValue({ kind: "every", n: parsed?.kind === "every" ? parsed.n : 2, unit: parsed?.unit || "weeks" })); count.focus(); return; }
    commit(kind.value);
  });
  const custom = event => { event?.stopPropagation?.(); if (kind.value === "every" && count.value) commit(frequencyValue({ kind: "every", n: count.value, unit: unit.value })); };
  count.addEventListener("change", custom);
  count.addEventListener("input", event => event.stopPropagation());
  unit.addEventListener("change", custom);
  controlProps(el, () => current, next => { current = String(next ?? ""); options(); }, off => { kind.disabled = count.disabled = unit.disabled = off; });
  el.disabled = disabled;
  el.focus = focusOptions => kind.focus(focusOptions);
  options();
  return el;
}

// ---- Date and time -----------------------------------------------------------------------------------------------

const pad = number => String(number).padStart(2, "0");
function localParts(iso) {
  const date = new Date(iso || "");
  if (!iso || !Number.isFinite(date.getTime())) return { day: "", time: "" };
  return { day: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`, time: `${pad(date.getHours())}:${pad(date.getMinutes())}` };
}
function toIso(day, time) {
  const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(day || ""), clock = /^(\d\d):(\d\d)$/.exec(time || "") || [null, "23", "59"];
  if (!match) return "";
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(clock[1]), Number(clock[2]));
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
}
function dateTimeField(parent, { value = "", onChange, placeholder = t("No deadline"), label = "", disabled = false, defaultTime = "23:59", className = "" } = {}) {
  ensureStyles(parent.ownerDocument);
  const el = node(parent, "div", `orbit-picker-datetime${className ? ` ${className}` : ""}`);
  let { day, time } = localParts(value);
  const commit = () => { onChange?.(el.value); fire(el); };
  const date = dateField(el, { value: day, label, placeholder, onChange: next => { day = next; if (day && !time) time = defaultTime; clock.value = time; clock.hidden = !day; commit(); } });
  // The date field dispatches its own change; this field reports one combined change instead.
  date.addEventListener("change", event => { if (event.target === date) event.stopPropagation(); });
  const clock = node(el, "input", "orbit-picker-time");
  clock.type = "time"; clock.value = time; clock.hidden = !day;
  clock.setAttribute("aria-label", t("Time"));
  clock.addEventListener("change", event => { event.stopPropagation(); if (!clock.value) return; time = clock.value; commit(); });
  controlProps(el, () => toIso(day, time || defaultTime), next => { ({ day, time } = localParts(next)); date.value = day; clock.value = time; clock.hidden = !day; },
    off => { date.disabled = off; clock.disabled = off; });
  el.disabled = disabled;
  el.focus = focusOptions => date.focus(focusOptions);
  return el;
}

const CSS = `
.modal.orbit-ui-modal.orbit-picker { --orbit-ui-modal-width: 480px; margin-top: min(14vh, 120px); }
.modal-container:has(> .modal.orbit-picker) { align-items: flex-start; }
.orbit-picker > .modal-content { display: flex; flex-direction: column; gap: 10px; overflow: hidden; }
.orbit-picker [hidden] { display: none !important; }
.orbit-picker input.orbit-picker-search { width: 100%; height: 34px; margin: 0; padding: 0 11px; border-radius: var(--orbit-ui-radius-s, 6px); font-size: 14px; }
.orbit-picker-note { margin: 0; color: var(--text-muted); font-size: 12px; }
.orbit-picker-list { display: flex; flex-direction: column; gap: 1px; min-height: 0; max-height: min(52vh, 440px); margin: 0 -2px; padding: 2px; overflow-y: auto; }
.orbit-picker-row { display: flex; align-items: center; gap: 8px; min-height: 38px; padding: 6px 12px; border-radius: var(--orbit-ui-radius-s, 6px); color: var(--text-normal); cursor: pointer; }
.orbit-picker-row:hover, .orbit-picker:has(.orbit-picker-search:focus) .orbit-picker-row[data-active="true"] { background: var(--background-modifier-hover); }
.orbit-picker-row:focus-visible { outline: none; box-shadow: 0 0 0 2px hsla(var(--interactive-accent-hsl), .45); }
.orbit-picker-row.is-checked { background: hsla(var(--interactive-accent-hsl), .08); }
.orbit-picker-row[aria-disabled="true"] { opacity: .5; cursor: not-allowed; }
.orbit-picker-check { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; width: 16px; height: 16px; border: 1px solid var(--background-modifier-border-hover); border-radius: 4px; color: var(--text-on-accent); }
.orbit-picker-row.is-checked .orbit-picker-check { border-color: var(--interactive-accent); background: var(--interactive-accent); }
.orbit-picker-check svg { width: 12px; height: 12px; }
.orbit-picker-glyph { display: inline-flex; flex: 0 0 auto; color: var(--text-muted); }
.orbit-picker-glyph svg { width: 14px; height: 14px; }
.orbit-picker-current { color: var(--text-accent); }
.orbit-picker-text { display: flex; flex: 1 1 auto; flex-direction: column; gap: 1px; min-width: 0; }
.orbit-picker-title { overflow: hidden; font-size: 14px; text-overflow: ellipsis; white-space: nowrap; }
.orbit-picker-meta { overflow: hidden; color: var(--text-muted); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.orbit-picker-empty, .orbit-picker-more { margin: 0; padding: 16px 12px; color: var(--text-muted); font-size: 13px; text-align: center; }
.orbit-picker-more { padding: 8px 12px; font-size: 12px; }
.orbit-picker-count { color: var(--text-muted); font-size: 12px; }
.orbit-picker-error:empty { display: none; }
.orbit-picker-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-height: 28px; }
.orbit-picker-chip { display: inline-flex; align-items: center; max-width: 100%; height: 26px; border: 1px solid var(--background-modifier-border); border-radius: 999px; background: var(--background-primary); font-size: 13px; }
.orbit-picker-chip.is-token { height: 22px; border-color: transparent; background: var(--background-modifier-hover); font-size: 12px; }
.orbit-picker-chip-open { display: inline-flex; align-items: center; gap: 6px; min-width: 0; height: 100%; padding: 0 10px; color: var(--text-normal); }
.orbit-picker-chip.is-token .orbit-picker-chip-open, .orbit-picker-chip.is-token > .orbit-picker-chip-label { padding: 0 4px 0 8px; }
body button.orbit-picker-chip-open { margin: 0; border: 0; border-radius: 999px; background: transparent; box-shadow: none; font: inherit; cursor: pointer; }
body button.orbit-picker-chip-open:hover { color: var(--text-accent); }
.orbit-picker-chip-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
body button.orbit-picker-chip-remove { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; min-width: 20px; margin: 0 3px 0 -4px; padding: 0; border: 0; border-radius: 999px; background: transparent; box-shadow: none; color: var(--text-muted); cursor: pointer; }
body button.orbit-picker-chip-remove:hover { background: var(--background-modifier-hover); color: var(--text-normal); }
body button.orbit-picker-chip-remove:focus-visible, body button.orbit-picker-chip-open:focus-visible { outline: none; box-shadow: 0 0 0 2px hsla(var(--interactive-accent-hsl), .45); }
.orbit-picker-chip-remove svg { width: 12px; height: 12px; }
.orbit-picker-empty-inline { margin: 0; color: var(--text-faint); font-size: 13px; }
.orbit-picker-relations { display: flex; flex-direction: column; gap: 2px; }
.orbit-picker-relation { display: flex; align-items: center; gap: 8px; min-height: 32px; padding: 2px 4px 2px 0; border-radius: var(--orbit-ui-radius-s, 6px); }
.orbit-picker-relation:hover { background: var(--background-modifier-hover); }
.orbit-picker-relation-title { flex: 1 1 auto; overflow: hidden; color: var(--text-normal); font-size: 14px; text-align: start; text-overflow: ellipsis; white-space: nowrap; }
body button.orbit-picker-relation-title { display: block; height: auto; margin: 0; padding: 0; border: 0; background: transparent; box-shadow: none; font: inherit; text-align: start; cursor: pointer; }
body button.orbit-picker-relation-title:hover { color: var(--text-accent); }
.orbit-picker-relation-meta { flex: 0 1 auto; max-width: 40%; overflow: hidden; color: var(--text-muted); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.orbit-picker-relation-remove { opacity: 0; }
.orbit-picker-relation:hover .orbit-picker-relation-remove, .orbit-picker-relation-remove:focus-visible { opacity: 1; }
@media (hover: none) { .orbit-picker-relation-remove { opacity: 1; } }
.orbit-picker-add { align-self: flex-start; }
.orbit-picker-tokens, .orbit-picker-combo { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; width: 100%; min-height: 32px; padding: 2px 6px; border: 1px solid var(--background-modifier-border); border-radius: var(--orbit-ui-radius-s, 6px); background: var(--background-primary); cursor: text; }
.orbit-picker-tokens:focus-within, .orbit-picker-combo:focus-within { border-color: var(--interactive-accent); box-shadow: 0 0 0 2px hsla(var(--interactive-accent-hsl), .25); }
.orbit-picker-tokens.is-disabled, .orbit-picker-combo.is-disabled { opacity: .6; cursor: default; }
.orbit-picker-token-list { display: contents; }
.orbit-picker-tokens input.orbit-picker-token-input, .orbit-picker-combo input.orbit-picker-combo-input { flex: 1 1 80px; min-width: 80px; height: 26px; margin: 0; padding: 0 4px; border: 0; background: transparent; box-shadow: none; font-size: 14px; }
.orbit-picker-tokens input:focus, .orbit-picker-combo input:focus { box-shadow: none; }
.orbit-picker-suggest { position: fixed; z-index: var(--layer-menu, 65); max-width: 360px; max-height: 260px; padding: 4px; overflow-y: auto; border: 1px solid var(--background-modifier-border); border-radius: var(--orbit-ui-radius-m, 10px); background: var(--background-primary); box-shadow: var(--shadow-s); }
.orbit-picker-suggest-row { display: flex; align-items: center; gap: 8px; min-height: 30px; padding: 4px 8px; border-radius: var(--orbit-ui-radius-s, 6px); font-size: 13px; cursor: pointer; }
.orbit-picker-suggest-row.is-active, .orbit-picker-suggest-row:hover { background: var(--background-modifier-hover); }
.orbit-picker-suggest-text { flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.orbit-picker-frequency, .orbit-picker-datetime { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.orbit-picker-frequency input.orbit-picker-frequency-count { width: 64px; }
.orbit-picker-datetime input.orbit-picker-time { width: auto; height: 30px; }
`;

module.exports = {
  openListPicker, pickTasks, pickDecision, pickNotes, linkableNotes, taskItem, decisionItem, taskStatus, statusChip, taskPlace, plainText,
  chipList, relationList, tokenField, comboField, frequencyField, parseFrequency, formatFrequency, frequencyValue, dateTimeField,
  STATUS_TONES, STATUS_LABELS, ensureStyles,
};
