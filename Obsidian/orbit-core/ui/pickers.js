"use strict";
const obsidian = require("obsidian");
const { Modal, Notice } = obsidian;
const { t } = require("../runtime/i18n");
const { getCapability } = require("../runtime/capabilities");
const { frameBatched } = require("../runtime/schedule");
const kit = require("./ui-kit");
const { uiState } = require("./state");
const { ensureKitStyles } = require("./kit-styles");
const { archivedPath, within, safeNotePath } = require("../storage/vault-paths");

const { STATUS_TONES, PRIORITY_TONES } = kit;
const SUGGESTION_OFFSET_PX = 4;
const SUGGESTION_MIN_WIDTH_PX = 200;
const SUGGESTION_MAX_WIDTH_PX = 360;
const STATUS_LABELS = { backlog: "Backlog", todo: "Todo", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled", archived: "Archived" };
const MAX_ROWS = 150;
const ORBIT_KINDS = ["personal-tasks", "personal-board"];
const BOARD_PAGE = /^(?:[^/]+\/)*[^/]+ \(@[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\)\/(?:任务与待办|个人看板|已完成任务 \d{4} Q[1-4])\.md$/i;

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
  kit.fillIcon(el, name);
  return el;
}
function chipEl(parent, text, tone = "gray") {
  const el = node(parent, "span", "orbit-ui-chip", text);
  el.dataset.tone = tone;
  return el;
}
function plainText(text) {
  return String(text ?? "").replace(/<!--[\s\S]*?-->/g, "").replace(/\s+\^[\w-]+\s*$/, "")
    .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (match, target, alias) => alias || target)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|==|`/g, "").replace(/\$([^$]+)\$/g, "$1")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "").replace(/\s+/g, " ").trim();
}
const fold = text => String(text ?? "").normalize("NFKC").toLocaleLowerCase();
function foldedMatcher(query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return folded => words.every(word => folded.includes(word));
}
function matcher(query) {
  const test = foldedMatcher(query);
  return text => test(fold(text));
}
function fire(el) {
  const Change = el.ownerDocument.defaultView?.Event;
  if (Change) el.dispatchEvent(new Change("change", { bubbles: true }));
}
function controlProps(el, get, set, onDisabled) {
  let disabled = false;
  Object.defineProperty(el, "value", { configurable: true, get, set });
  Object.defineProperty(el, "disabled", { configurable: true, get: () => disabled, set: next => { disabled = Boolean(next); el.classList.toggle("is-disabled", disabled); el.setAttribute("aria-disabled", String(disabled)); onDisabled?.(disabled); } });
}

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
    ensureKitStyles(this.contentEl, "pickers");
    this.modalEl.classList.add("orbit-ui-modal", "mod-narrow", "orbit-picker");
    this.titleEl?.setText?.(this.options.title || t("Choose"));
    const contentEl = this.contentEl;
    this.search = node(contentEl, "input", "orbit-picker-search");
    this.search.type = "search"; this.search.autocomplete = "off"; this.search.spellcheck = false; this.search.dataset.field = "search";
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
      kit.button(footer, { label: t("Cancel"), variant: "quiet", onClick: () => this.close() });
      this.applyButton = kit.button(footer, { label: this.options.applyLabel || t("Apply"), variant: "primary", onClick: () => this.apply() });
    }
    this.entries = (this.options.items || []).map(item => ({ item, folded: fold([item.title, item.meta, item.search].filter(Boolean).join(" ")) }));
    this.renderSoon = frameBatched(() => this.render(), () => contentEl.ownerDocument?.defaultView || globalThis);
    this.search.addEventListener("input", () => this.renderSoon());
    this.search.addEventListener("keydown", event => {
      if (event.isComposing || event.keyCode === 229) return;
      this.renderSoon.flush();
      if (event.key === "ArrowDown") { event.preventDefault(); this.rows()[0]?.focus(); }
      else if (event.key === "Enter") {
        event.preventDefault();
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
      event.preventDefault(); this.search.value += event.key; this.search.focus(); this.renderSoon();
    }
  }
  render() {
    this.renderSoon?.cancel();
    const focused = this.list.contains(this.contentEl.ownerDocument.activeElement) ? this.contentEl.ownerDocument.activeElement?.dataset?.id : null;
    this.list.replaceChildren();
    const test = foldedMatcher(this.search.value);
    const items = this.entries.filter(entry => test(entry.folded)).map(entry => entry.item);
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
  async run(value) {
    if (this.busy) return;
    this.busy = true; this.error.hidden = true; this.list.setAttribute("aria-busy", "true"); this.counted();
    try { await this.options.onApply?.(value); this.close(); }
    catch (error) {
      const message = t(error?.message || String(error));
      if (this.dismissed) new Notice(message);
      else { this.error.textContent = message; this.error.hidden = false; }
    }
    finally { this.busy = false; this.list.removeAttribute("aria-busy"); if (this.count) this.counted(); }
  }
  onClose() { this.dismissed = true; this.renderSoon?.cancel(); this.contentEl.replaceChildren(); }
}
function openListPicker(app, options) { const picker = new ListPicker(app, options); picker.open(); return picker; }

const conflicted = record => Object.keys(record?.conflicts || {}).length > 0;
function taskStatus(record) { return record?.values?.archived ? "archived" : record?.values?.status || "todo"; }
function statusChip(record) {
  if (conflicted(record)) return { text: t("Conflict"), tone: "red" };
  const status = taskStatus(record);
  return { text: t(STATUS_LABELS[status] || status), tone: STATUS_TONES[status] || "gray" };
}
function taskPlace(record) {
  const path = record?.source?.path || record?.values?.note || "";
  const file = path ? path.split("/").at(-1).replace(/\.md$/i, "") : "";
  const headings = (record?.source?.headings || []).map(item => plainText(typeof item === "string" ? item : item?.text ?? "")).filter(Boolean);
  if (headings[0] && fold(headings[0]) === fold(file)) headings.shift();
  if (record?.source?.personal) return [plainText(record.values?.project || ""), ...headings.slice(-1)].filter(Boolean).join(" › ");
  return [record?.values?.project ? plainText(record.values.project) : "", plainText(file), ...headings.slice(-1)].filter(Boolean).join(" › ");
}
function taskItem(record) {
  return { id: record.id, title: plainText(record.values?.title) || t("Untitled task"), meta: taskPlace(record), chip: statusChip(record),
    search: [record.values?.project, ...(record.values?.labels || [])].join(" ") };
}
function pickTasks(app, { tasks = [], selected = [], exclude = [], multiple = false, title, applyLabel, describe = taskItem, onApply, max, empty, note } = {}) {
  const skip = new Set(exclude);
  return openListPicker(app, { title: title || t(multiple ? "Choose tasks" : "Choose a task"), multiple, max, note, selected, applyLabel: applyLabel || t("Add"),
    placeholder: t("Find a task…"), empty: empty || t("No other tasks yet."), items: tasks.filter(task => !skip.has(task.id)).map(describe), onApply });
}
function isStorePath(app, path) {
  const store = getCapability(app, "store");
  if (typeof store?.inStore === "function") return Boolean(store.inStore(path));
  return within(path, "Orbit") || within(path, ".orbit");
}
function linkableNotes(app) {
  const orbitData = file => isStorePath(app, file.path) || BOARD_PAGE.test(file.path) || ORBIT_KINDS.includes(app.metadataCache?.getFileCache?.(file)?.frontmatter?.orbit_kind);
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

function valueChip(parent, { label, icon: glyph, title, onOpen, onRemove, focusKey, removable = true }) {
  const chip = kit.valueChip(parent, { icon: glyph, value: label, onOpen: onOpen || undefined, onRemove: removable ? onRemove : undefined });
  chip.classList.add("orbit-picker-chip");
  const body = chip.querySelector(".orbit-ui-filter-chip-open"), remove = chip.querySelector(".orbit-ui-filter-chip-remove");
  if (title) body.title = title;
  if (focusKey) { body.dataset.focusKey = `${focusKey}-open`; if (remove) remove.dataset.focusKey = `${focusKey}-remove`; }
  return chip;
}
function chipList(parent, { items = [], onRemove, empty = "", disabled = false, className = "" } = {}) {
  ensureKitStyles(parent, "pickers");
  const list = node(parent, "div", `orbit-picker-chips${className ? ` ${className}` : ""}`);
  for (const item of items) {
    const chip = valueChip(list, { label: item.label, icon: item.icon, title: item.title, focusKey: item.focusKey, onOpen: item.onOpen ? () => item.onOpen(item.id) : null,
      removable: !disabled && Boolean(onRemove), onRemove: () => onRemove(item.id) });
    if (item.tone) chip.dataset.tone = item.tone;
  }
  if (!items.length && empty) node(list, "span", "orbit-picker-empty-inline", empty);
  return list;
}

class Suggestions {
  constructor(anchor, { onPick, label, owner, onDismiss }) {
    this.anchor = anchor; this.onPick = onPick; this.onDismiss = onDismiss; this.owner = owner; this.doc = anchor.ownerDocument;
    this.items = []; this.active = -1; this.id = `orbit-picker-suggest-${++uiState(this.doc).pickerSerial}`; this.label = label || "";
    this.handle = null; this.root = null;
  }
  get open() { return Boolean(this.root?.isConnected); }
  show(items) {
    this.items = items; this.active = items.length ? 0 : -1;
    if (!items.length || !this.anchor.isConnected) { this.hide(); return; }
    if (!this.open) {
      const { floating } = require("./floating");
      this.handle = floating(this.anchor, panel => {
        this.root = panel;
        panel.id = this.id;
        panel.addEventListener("pointerdown", event => event.preventDefault());
      }, {
        kind: "listbox",
        label: this.label,
        trapFocus: false,
        className: "orbit-picker-suggest",
        offset: SUGGESTION_OFFSET_PX,
        anchorWidth: { min: SUGGESTION_MIN_WIDTH_PX, max: SUGGESTION_MAX_WIDTH_PX },
        owner: this.owner,
        onClose: reason => this.closed(reason),
      });
      if (!this.open) return;
    }
    this.render();
    this.handle.update();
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
  hide() {
    this.handle?.close("quiet");
  }
  closed(reason) {
    this.handle = null; this.root = null; this.active = -1;
    this.anchor.removeAttribute?.("aria-activedescendant");
    if (reason === "escape") this.onDismiss?.();
  }
}

function tokenField(parent, { value = [], suggestions = () => [], placeholder = "", label = "", onChange, disabled = false, maxLength = 100, max = 100, owner } = {}) {
  ensureKitStyles(parent, "pickers");
  const el = node(parent, "div", "orbit-picker-tokens");
  let values = [...new Set((value || []).map(String))];
  const chips = node(el, "span", "orbit-picker-token-list");
  const input = node(el, "input", "orbit-picker-token-input");
  input.type = "text"; input.autocomplete = "off"; input.spellcheck = false; input.placeholder = placeholder;
  input.setAttribute("role", "combobox"); input.setAttribute("aria-autocomplete", "list"); input.setAttribute("aria-expanded", "false");
  if (label) input.setAttribute("aria-label", label);
  const list = new Suggestions(input, { label, owner, onPick: item => add(item.value), onDismiss: () => input.setAttribute("aria-expanded", "false") });
  input.setAttribute("aria-controls", list.id);
  const commit = () => { onChange?.([...values]); fire(el); };
  const render = () => {
    chips.replaceChildren();
    for (const item of values) {
      const chip = valueChip(chips, { label: item, removable: !el.disabled, onRemove: () => { values = values.filter(entry => entry !== item); render(); commit(); input.focus(); } });
      chip.classList.add("is-token");
      const remove = chip.querySelector(".orbit-ui-filter-chip-remove");
      if (remove) remove.tabIndex = -1;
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

function comboField(parent, { value = "", options = () => [], placeholder = "", label = "", createLabel = "New “{name}”", onChange, disabled = false, maxLength = 120, format = text => text, owner } = {}) {
  ensureKitStyles(parent, "pickers");
  const el = node(parent, "div", "orbit-picker-combo");
  let current = String(value || "");
  const input = node(el, "input", "orbit-picker-combo-input");
  input.type = "text"; input.autocomplete = "off"; input.spellcheck = false; input.placeholder = placeholder;
  input.setAttribute("role", "combobox"); input.setAttribute("aria-autocomplete", "list"); input.setAttribute("aria-expanded", "false");
  if (label) input.setAttribute("aria-label", label);
  const clear = kit.iconButton(el, { icon: "x", label: t("Clear"), size: "small" });
  clear.classList.add("orbit-picker-combo-clear");
  const list = new Suggestions(input, { label, owner, onPick: item => choose(item.value), onDismiss: () => { input.setAttribute("aria-expanded", "false"); show(); } });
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

const UNITS = ["days", "weeks", "months"];
const PRESETS = [["daily", "Every day"], ["weekdays", "Every weekday"], ["weekly", "Every week"], ["biweekly", "Every two weeks"], ["monthly", "Every month"]];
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
function formatFrequency(text) {
  const parsed = parseFrequency(text);
  if (!parsed) return String(text ?? "").trim();
  if (parsed.kind !== "every") return t(PRESETS.find(([id]) => id === parsed.kind)[1]);
  return t({ days: "Every {count} days", weeks: "Every {count} weeks", months: "Every {count} months" }[parsed.unit], { count: parsed.n });
}
function frequencyField(parent, { value = "", onChange, disabled = false, label = "" } = {}) {
  ensureKitStyles(parent, "pickers");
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

module.exports = {
  openListPicker, pickTasks, pickNotes, linkableNotes, taskItem, statusChip, plainText, conflicted,
  chipList, tokenField, comboField, frequencyField, formatFrequency,
  STATUS_TONES, PRIORITY_TONES, STATUS_LABELS,
};
