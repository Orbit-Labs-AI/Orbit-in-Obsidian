"use strict";
const { Modal, Notice } = require("obsidian");
const { t, registerCatalogs } = require("../runtime/i18n");
const { getCapability } = require("../runtime/capabilities");
const { frameBatched } = require("../runtime/schedule");
const kit = require("./ui-kit");
const { composingKey, typingModal } = require("./composition");
const { uiState } = require("./state");
const { archivedPath, within, safeNotePath } = require("../storage/vault-paths");
let pickerStyles = false;
function ensureKitStyles(target, layer) {
  const rt = require("./kit-styles-runtime");
  if (!pickerStyles) {
    pickerStyles = true;
    rt.registerKitLayer("pickers", [() => require("../styles/pickers.css")]);
  }
  return rt.ensureKitStyles(target, layer);
}

const PICKER_CATALOGS = [() => require("../locales/shared/ui-dialogs"), () => require("../locales/shared/common")];
registerCatalogs?.(PICKER_CATALOGS);

const { STATUS_TONES, PRIORITY_TONES } = kit;
const STATUS_LABELS = { backlog: "Backlog", todo: "Todo", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled", archived: "Archived" };
const MAX_ROWS = 150, ORBIT_KINDS = new Set(["personal-tasks", "personal-board"]), UNITS = ["days", "weeks", "months"];
const BOARD_PAGE = /^(?:[^/]+\/)*[^/]+ \(@[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\)\/(?:任务与待办|个人看板|已完成任务 \d{4} Q[1-4])\.md$/i;
const PRESETS = [["daily", "Every day"], ["weekdays", "Every weekday"], ["weekly", "Every week"], ["biweekly", "Every two weeks"], ["monthly", "Every month"]];

const icon = (p, name, cls = "orbit-picker-glyph") => kit.iconBox(p, name, cls);
const fold = s => String(s ?? "").normalize("NFKC").toLocaleLowerCase();
const foldedMatcher = q => { const w = fold(q).split(/\s+/).filter(Boolean); return s => w.every(part => s.includes(part)); };
const matcher = q => { const test = foldedMatcher(q); return s => test(fold(s)); };
const fire = el => { const Ev = el.ownerDocument.defaultView?.Event; if (Ev) el.dispatchEvent(new Ev("change", { bubbles: true })); };

function plainText(text) {
  return String(text ?? "").replace(/<!--[\s\S]*?-->/g, "").replace(/\s+\^[\w-]+\s*$/, "")
    .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, target, alias) => alias || target)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|==|`/g, "").replace(/\$([^$]+)\$/g, "$1")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "").replace(/\s+/g, " ").trim();
}
function controlProps(el, get, set, onDisabled) {
  let disabled = false;
  Object.defineProperty(el, "value", { configurable: true, get, set });
  Object.defineProperty(el, "disabled", {
    configurable: true, get: () => disabled,
    set: v => { disabled = Boolean(v); el.classList.toggle("is-disabled", disabled); el.setAttribute("aria-disabled", String(disabled)); onDisabled?.(disabled); },
  });
}
function comboInput(parent, cls, { placeholder, label, listId }) {
  const input = kit.el(parent, "input", cls);
  Object.assign(input, { type: "text", autocomplete: "off", spellcheck: false, placeholder });
  kit.setAttrs(input, { role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false", "aria-label": label || null, "aria-controls": listId });
  return input;
}
function bindSuggestionField(el, input, list, confirm, display = () => "", pending) {
  let disposed = false;
  const blur = event => {
    list.hide();
    input.setAttribute("aria-expanded", "false");
    const text = input.value, { ownerDocument } = input;
    const commit = () => { if (!disposed && input.isConnected && input.ownerDocument === ownerDocument && input.value === text) confirm(); };
    if (event.relatedTarget === null) queueMicrotask(commit);
    else commit();
  };
  input.addEventListener("blur", blur);
  el.destroy = () => { disposed = true; input.removeEventListener("blur", blur); list.hide(); };
  el.acceptDraft = () => {
    const accepted = confirm();
    list.hide();
    input.setAttribute("aria-expanded", "false");
    return accepted;
  };
  el.focus = opts => input.focus(opts);
  Object.defineProperty(el, "draft", {
    get: () => input.value === display() ? "" : input.value,
    set: text => { if (typeof text === "string" && text.trim() && text !== display()) { input.value = text; pending?.(true); } },
  });
  el.editDraft = () => ({
    text: input.value === display() ? null : input.value,
    focused: input.ownerDocument.activeElement === input,
    start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection,
  });
  el.restoreDraft = draft => {
    if (typeof draft?.text === "string") { input.value = draft.text; pending?.(input.value !== display()); }
    if (!draft?.focused) return;
    input.focus({ preventScroll: true });
    if (Number.isInteger(draft.start)) {
      input.selectionStart = draft.start;
      input.selectionEnd = draft.end;
      input.selectionDirection = draft.direction;
    }
  };
}
function rankSuggestions(items, typed, known, createItem) {
  const exact = known.find(x => fold(x) === fold(typed));
  if (typed && !exact && createItem) items.unshift(createItem);
  else if (exact) items.sort((a, b) => Number(b.value === exact) - Number(a.value === exact));
  return items;
}

class ListPicker extends typingModal(Modal) {
  constructor(app, options) {
    super(app);
    this.options = options;
    this.multiple = Boolean(options.multiple);
    this.max = Number.isInteger(options.max) && options.max > 0 ? options.max : Infinity;
    this.selected = new Set(options.selected || []);
    this.initial = new Set(this.selected);
    this.busy = false;
    this.rowMap = new Map();
  }
  onOpen() {
    registerCatalogs?.(PICKER_CATALOGS);
    ensureKitStyles(this.contentEl, "pickers");
    this.modalEl.classList.add("orbit-ui-modal", "mod-narrow", "orbit-picker");
    this.titleEl?.setText?.(this.options.title || t("Choose"));
    const body = this.contentEl, ph = this.options.placeholder || t("Search…");
    this.search = kit.el(body, "input", "orbit-picker-search");
    Object.assign(this.search, { type: "search", autocomplete: "off", spellcheck: false, placeholder: ph });
    this.search.dataset.field = "search";
    this.search.setAttribute("aria-label", ph);
    if (this.options.note) kit.el(body, "p", "orbit-picker-note", this.options.note);
    this.list = kit.el(body, "div", "orbit-picker-list");
    this.list.setAttribute("role", this.multiple ? "group" : "listbox");
    this.error = kit.el(body, "div", "orbit-ui-banner orbit-picker-error");
    this.error.dataset.tone = "error";
    this.error.setAttribute("role", "alert");
    this.error.hidden = true;
    if (this.multiple) {
      const footer = kit.el(body, "div", "orbit-ui-modal-footer orbit-picker-footer");
      this.count = kit.el(footer, "span", "orbit-picker-count");
      this.count.setAttribute("aria-live", "polite");
      kit.el(footer, "span", "orbit-ui-spacer");
      kit.button(footer, { label: t("Cancel"), variant: "quiet", onClick: () => this.close() });
      this.applyButton = kit.button(footer, { label: this.options.applyLabel || t("Apply"), variant: "primary", onClick: () => this.apply() });
    }
    this.entries = (this.options.items || []).map(item => ({ item, folded: fold([item.title, item.meta, item.search].filter(Boolean).join(" ")) }));
    this.renderSoon = frameBatched(() => this.render(), () => body.ownerDocument?.defaultView || globalThis);
    this.search.addEventListener("input", () => this.renderSoon());
    this.search.addEventListener("keydown", e => {
      if (composingKey(e)) return;
      this.renderSoon.flush();
      if (e.key === "ArrowDown") { e.preventDefault(); this.rows()[0]?.focus(); }
      else if (e.key === "Enter") { e.preventDefault(); if (this.multiple) this.apply(); else this.rows()[0]?.click(); }
    });
    this.list.addEventListener("keydown", e => this.listKey(e));
    this.render();
    this.search.focus();
  }
  rows() { return [...this.list.querySelectorAll(".orbit-picker-row:not([aria-disabled='true'])")]; }
  listKey(e) {
    const rows = this.rows(), i = rows.indexOf(e.target);
    if (i < 0 || composingKey(e)) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = i + (e.key === "ArrowDown" ? 1 : -1);
      if (next < 0) this.search.focus(); else rows[Math.min(next, rows.length - 1)].focus();
    } else if (e.key === "Home" || e.key === "End") { e.preventDefault(); rows[e.key === "Home" ? 0 : rows.length - 1].focus(); }
    else if (e.key === " " && this.multiple) { e.preventDefault(); e.target.click(); }
    else if (e.key === "Enter") { e.preventDefault(); if (this.multiple) this.apply(); else e.target.click(); }
    else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); this.search.value += e.key; this.search.focus(); this.renderSoon(); }
  }
  syncRow(rec) {
    const checked = this.selected.has(rec.item.id), blocked = Boolean(rec.item.disabled || (this.multiple && !checked && this.selected.size >= this.max));
    rec.el.classList.toggle("is-checked", checked);
    rec.el.setAttribute(this.multiple ? "aria-checked" : "aria-selected", String(checked));
    if (blocked) { rec.el.setAttribute("aria-disabled", "true"); rec.el.tabIndex = -1; }
    else { rec.el.removeAttribute("aria-disabled"); rec.el.tabIndex = 0; }
    if (rec.box) { rec.box.replaceChildren(); if (checked) icon(rec.box, "check"); }
  }
  render() {
    this.renderSoon?.cancel();
    const focused = this.list.contains(this.contentEl.ownerDocument.activeElement) ? this.contentEl.ownerDocument.activeElement?.dataset?.id : null;
    this.list.replaceChildren();
    this.rowMap.clear();
    const test = foldedMatcher(this.search.value), items = this.entries.filter(e => test(e.folded)).map(e => e.item);
    if (!this.search.value.trim() && this.multiple) items.sort((a, b) => Number(this.initial.has(b.id)) - Number(this.initial.has(a.id)));
    for (const item of items.slice(0, MAX_ROWS)) this.buildRow(item);
    if (items.length > MAX_ROWS) kit.el(this.list, "p", "orbit-picker-more", t("Showing {count} of {total}. Type to narrow the list.", { count: MAX_ROWS, total: items.length }));
    if (!items.length) {
      const q = this.search.value.trim();
      kit.el(this.list, "p", "orbit-picker-empty", q ? t("Nothing matches “{query}”.", { query: q }) : this.options.empty || t("Nothing to choose yet."));
    }
    this.rows()[0]?.setAttribute("data-active", "true");
    if (focused) this.rows().find(r => r.dataset.id === focused)?.focus();
    this.counted();
  }
  buildRow(item) {
    const checked = this.selected.has(item.id), row = kit.el(this.list, "div", "orbit-picker-row");
    row.dataset.id = item.id;
    row.setAttribute("role", this.multiple ? "checkbox" : "option");
    let box = null;
    if (this.multiple) { box = kit.el(row, "span", "orbit-picker-check"); box.setAttribute("aria-hidden", "true"); }
    else if (checked) icon(row, "check", "orbit-picker-glyph orbit-picker-current");
    if (item.icon) icon(row, item.icon);
    const text = kit.el(row, "span", "orbit-picker-text");
    kit.el(text, "span", "orbit-picker-title", item.title || t("Untitled"));
    if (item.meta) kit.el(text, "span", "orbit-picker-meta", item.meta);
    if (item.chip?.text) kit.el(row, "span", "orbit-ui-chip", item.chip.text).dataset.tone = item.chip.tone || "gray";
    if (item.disabled && item.hint) row.title = item.hint;
    const rec = { el: row, item, box };
    this.rowMap.set(item.id, rec);
    this.syncRow(rec);
    row.addEventListener("click", () => {
      if (row.getAttribute("aria-disabled") === "true" || this.busy) return;
      if (!this.multiple) { void this.run(item.id); return; }
      const wasFull = this.selected.size >= this.max;
      if (this.selected.has(item.id)) this.selected.delete(item.id);
      else {
        if (this.max === 1) {
          const prev = [...this.selected];
          this.selected.clear();
          for (const id of prev) if (this.rowMap.has(id)) this.syncRow(this.rowMap.get(id));
        }
        this.selected.add(item.id);
      }
      if (wasFull !== (this.selected.size >= this.max)) for (const r of this.rowMap.values()) this.syncRow(r);
      else this.syncRow(rec);
      this.counted();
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
    this.busy = true;
    this.error.hidden = true;
    this.list.setAttribute("aria-busy", "true");
    this.counted();
    try { await this.options.onApply?.(value); this.close(); }
    catch (err) {
      const msg = require("./loading").saveErrText(err, this.contentEl.ownerDocument.defaultView);
      if (this.dismissed) new Notice(msg);
      else { this.error.textContent = msg; this.error.hidden = false; }
    } finally { this.busy = false; this.list.removeAttribute("aria-busy"); if (this.count) this.counted(); }
  }
  onClose() { this.dismissed = true; this.renderSoon?.cancel(); this.rowMap.clear(); this.contentEl.replaceChildren(); }
}

const openListPicker = (app, options) => { const p = new ListPicker(app, options); p.open(); return p; };
const conflicted = rec => Object.keys(rec?.conflicts || {}).length > 0;
function statusChip(rec) {
  if (conflicted(rec)) return { text: t("Conflict"), tone: "red" };
  const s = rec?.values?.archived ? "archived" : rec?.values?.status || "todo";
  return { text: t(STATUS_LABELS[s] || s), tone: STATUS_TONES[s] || "gray" };
}
function taskItem(rec) {
  const path = rec?.source?.path || rec?.values?.note || "", file = path ? path.split("/").at(-1).replace(/\.md$/i, "") : "";
  const headings = (rec?.source?.headings || []).map(h => plainText(typeof h === "string" ? h : h?.text ?? "")).filter(Boolean);
  if (headings[0] && fold(headings[0]) === fold(file)) headings.shift();
  const parts = rec?.source?.personal
    ? [plainText(rec.values?.project || ""), ...headings.slice(-1)]
    : [rec?.values?.project ? plainText(rec.values.project) : "", plainText(file), ...headings.slice(-1)];
  return {
    id: rec.id, title: plainText(rec.values?.title) || t("Untitled task"),
    meta: parts.filter(Boolean).join(" › "), chip: statusChip(rec),
    search: [rec.values?.project, ...(rec.values?.labels || [])].join(" "),
  };
}
function pickTasks(app, { tasks = [], selected = [], exclude = [], multiple = false, title, applyLabel, describe = taskItem, onApply, max, empty, note } = {}) {
  registerCatalogs?.(PICKER_CATALOGS);
  const skip = new Set(exclude);
  return openListPicker(app, {
    title: title || t(multiple ? "Choose tasks" : "Choose a task"), multiple, max, note, selected,
    applyLabel: applyLabel || t("Add"), placeholder: t("Find a task…"), empty: empty || t("No other tasks yet."),
    items: tasks.filter(x => !skip.has(x.id)).map(describe), onApply,
  });
}
function linkableNotes(app) {
  const store = getCapability(app, "store");
  const inStore = typeof store?.inStore === "function" ? p => Boolean(store.inStore(p)) : p => within(p, "Orbit") || within(p, ".orbit");
  return (app.vault?.getMarkdownFiles?.() || []).filter(f =>
    safeNotePath(f.path) && !archivedPath(f.path, app) && !inStore(f.path) && !BOARD_PAGE.test(f.path) && !ORBIT_KINDS.has(app.metadataCache?.getFileCache?.(f)?.frontmatter?.orbit_kind));
}
function pickNotes(app, { exclude = [], selected = [], max, note, title, onApply } = {}) {
  registerCatalogs?.(PICKER_CATALOGS);
  const skip = new Set(exclude);
  const files = linkableNotes(app).filter(f => !skip.has(f.path)).sort((a, b) => (b.stat?.mtime || 0) - (a.stat?.mtime || 0));
  return openListPicker(app, {
    title: title || t("Link documents"), multiple: true, max, note, selected, applyLabel: t("Link"),
    placeholder: t("Find a note to link…"), empty: t("No notes to link."),
    items: files.map(f => ({ id: f.path, title: f.basename || f.path.split("/").at(-1).replace(/\.md$/i, ""), meta: f.parent?.path && f.parent.path !== "/" ? f.parent.path : "", icon: "file-text", search: f.path })),
    onApply,
  });
}

function makeChip(parent, { label, icon: g, title, onOpen, onRemove, focusKey, removable = true }) {
  const chip = kit.valueChip(parent, { icon: g, value: label, onOpen: onOpen || undefined, onRemove: removable ? onRemove : undefined });
  chip.classList.add("orbit-picker-chip");
  const body = chip.querySelector(".orbit-ui-filter-chip-open"), rm = chip.querySelector(".orbit-ui-filter-chip-remove");
  if (title) body.title = title;
  if (focusKey) { body.dataset.focusKey = `${focusKey}-open`; if (rm) rm.dataset.focusKey = `${focusKey}-remove`; }
  return chip;
}
function chipList(parent, { items = [], onRemove, empty = "", disabled = false, className = "" } = {}) {
  ensureKitStyles(parent, "pickers");
  const list = kit.el(parent, "div", `orbit-picker-chips${className ? ` ${className}` : ""}`);
  for (const item of items) {
    const chip = makeChip(list, {
      label: item.label, icon: item.icon, title: item.title, focusKey: item.focusKey,
      onOpen: item.onOpen ? () => item.onOpen(item.id) : null, removable: !disabled && Boolean(onRemove), onRemove: () => onRemove(item.id),
    });
    if (item.tone) chip.dataset.tone = item.tone;
  }
  if (!items.length && empty) kit.el(list, "span", "orbit-picker-empty-inline", empty);
  return list;
}

class Suggestions {
  constructor(anchor, { onPick, label, owner, onDismiss }) {
    Object.assign(this, { anchor, onPick, onDismiss, owner, doc: anchor.ownerDocument, items: [], rows: [], active: -1, handle: null, root: null, label: label || "" });
    this.id = `orbit-picker-suggest-${++uiState(this.doc).pickerSerial}`;
  }
  get open() { return Boolean(this.root?.isConnected); }
  show(items) {
    this.items = items;
    this.active = items.length ? 0 : -1;
    if (!items.length || !this.anchor.isConnected) { this.hide(); return; }
    if (!this.open) {
      this.handle = require("./floating").floating(this.anchor, panel => {
        this.root = panel;
        panel.id = this.id;
        panel.addEventListener("pointerdown", e => e.preventDefault());
      }, {
        kind: "listbox", label: this.label, trapFocus: false, className: "orbit-picker-suggest",
        offset: 4, anchorWidth: { min: 200, max: 360 }, owner: this.owner,
        onClose: reason => { this.handle = this.root = null; this.rows = []; this.active = -1; this.anchor.removeAttribute?.("aria-activedescendant"); if (reason === "escape") this.onDismiss?.(); },
      });
      if (!this.open) return;
    }
    this.render();
    this.handle.update(true);
  }
  render() {
    this.root.replaceChildren();
    this.rows = this.items.map((item, i) => {
      const row = kit.el(this.root, "div", `orbit-picker-suggest-row${i === this.active ? " is-active" : ""}`);
      row.id = `${this.id}-${i}`;
      kit.setAttrs(row, { role: "option", "aria-selected": String(i === this.active) });
      if (item.icon) icon(row, item.icon);
      kit.el(row, "span", "orbit-picker-suggest-text", item.label);
      if (item.hint) kit.el(row, "span", "orbit-picker-meta", item.hint);
      row.addEventListener("click", () => this.onPick(item));
      return row;
    });
    this.anchor.setAttribute?.("aria-activedescendant", this.active >= 0 ? `${this.id}-${this.active}` : "");
  }
  move(step) {
    if (!this.open || !this.items.length) return false;
    const prev = this.rows[this.active];
    if (prev) { prev.classList.remove("is-active"); prev.setAttribute("aria-selected", "false"); }
    this.active = (this.active + step + this.items.length) % this.items.length;
    const next = this.rows[this.active];
    if (next) { next.classList.add("is-active"); next.setAttribute("aria-selected", "true"); }
    this.anchor.setAttribute?.("aria-activedescendant", `${this.id}-${this.active}`);
    return true;
  }
  current() { return this.open && this.active >= 0 ? this.items[this.active] : null; }
  hide() { this.handle?.close("quiet"); }
}

function tokenField(parent, { value = [], suggestions = () => [], placeholder = "", label = "", onChange, disabled = false, maxLength = 100, max = 100, owner } = {}) {
  registerCatalogs?.(PICKER_CATALOGS);
  ensureKitStyles(parent, "pickers");
  const el = kit.el(parent, "div", "orbit-picker-tokens"), chips = kit.el(el, "span", "orbit-picker-token-list");
  let values = [...new Set((value || []).map(String))], composing = false;
  const input = comboInput(el, "orbit-picker-token-input", { placeholder, label });
  const list = new Suggestions(input, { label, owner, onPick: item => add(item.value), onDismiss: () => input.setAttribute("aria-expanded", "false") });
  input.setAttribute("aria-controls", list.id);
  const commit = () => { onChange?.([...values]); fire(el); };
  const render = () => {
    chips.replaceChildren();
    for (const item of values) {
      const chip = makeChip(chips, { label: item, removable: !el.disabled, onRemove: () => { values = values.filter(x => x !== item); render(); commit(); input.focus(); } });
      chip.classList.add("is-token");
      const rm = chip.querySelector(".orbit-ui-filter-chip-remove");
      if (rm) rm.tabIndex = -1;
    }
    input.placeholder = values.length ? "" : placeholder;
  };
  function add(text) {
    const parts = String(text ?? "").split(/[,，]+/).map(s => s.replace(/\s+/g, " ").trim().slice(0, maxLength)).filter(Boolean);
    input.value = "";
    list.hide();
    input.setAttribute("aria-expanded", "false");
    let changed = false;
    for (const next of parts) { if (!values.includes(next) && values.length < max) { values.push(next); changed = true; } }
    if (changed) { render(); commit(); } else suggest();
  }
  function suggest() {
    if (el.disabled || el.ownerDocument.activeElement !== input) { list.hide(); return; }
    const typed = input.value.trim(), test = matcher(typed), known = [...new Set((suggestions() || []).map(String))];
    const items = known.filter(x => !values.includes(x) && test(x)).slice(0, 8).map(x => ({ label: x, value: x, icon: "tag" }));
    list.show(rankSuggestions(items, typed, known, typed && !values.includes(typed) ? { label: t("Create “{name}”", { name: typed }), value: typed, icon: "plus" } : null));
    input.setAttribute("aria-expanded", String(list.open));
  }
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => { composing = false; if (/[,，]/.test(input.value)) add(input.value); else suggest(); });
  input.addEventListener("focus", suggest);
  input.addEventListener("input", e => { if (!e.isComposing && !composing) { if (/[,，]/.test(input.value)) add(input.value); else suggest(); } });
  bindSuggestionField(el, input, list, () => { if (input.value.trim()) add(input.value); return true; });
  input.addEventListener("keydown", e => {
    if (composingKey(e) || composing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (list.move(e.key === "ArrowDown" ? 1 : -1)) e.preventDefault();
      else if (e.key === "ArrowDown") { suggest(); e.preventDefault(); }
    } else if (e.key === "Enter") {
      const cur = list.current(), typed = input.value.trim();
      if (cur || typed) { e.preventDefault(); e.stopPropagation(); add(cur ? cur.value : typed); }
    } else if (e.key === "Backspace" && !input.value && values.length) { values = values.slice(0, -1); render(); commit(); }
    else if (e.key === "Escape" && list.open) { e.preventDefault(); e.stopPropagation(); list.hide(); }
  });
  el.addEventListener("click", e => { if (e.target === el || e.target === chips) input.focus(); });
  controlProps(el, () => [...values], next => { values = [...new Set((next || []).map(String))]; render(); }, off => { input.disabled = off; render(); });
  el.disabled = disabled;
  render();
  return el;
}

function comboField(parent, { value = "", options = () => [], placeholder = "", label = "", createLabel = "New “{name}”", onChange, disabled = false, maxLength = 120, format = s => s, owner } = {}) {
  registerCatalogs?.(PICKER_CATALOGS);
  ensureKitStyles(parent, "pickers");
  const el = kit.el(parent, "div", "orbit-picker-combo");
  let current = String(value || "");
  const input = comboInput(el, "orbit-picker-combo-input", { placeholder, label });
  const clear = kit.iconButton(el, { icon: "x", label: t("Clear"), size: "small" });
  clear.classList.add("orbit-picker-combo-clear");
  const list = new Suggestions(input, { label, owner, onPick: item => choose(item.value), onDismiss: () => { input.setAttribute("aria-expanded", "false"); show(); } });
  input.setAttribute("aria-controls", list.id);
  const hint = kit.el(el, "span", "orbit-ui-field-help", t("Press Enter to confirm the new name or Escape to cancel."));
  hint.id = `${list.id}-hint`;
  hint.setAttribute("role", "status");
  const display = () => current ? format(current) : "";
  const knownValues = () => [...new Set((options() || []).map(String).filter(Boolean))];
  function pending(active) {
    hint.hidden = !active;
    if (active) input.setAttribute("aria-describedby", hint.id);
    else input.removeAttribute?.("aria-describedby");
    clear.hidden = (!current && !active) || el.disabled;
  }
  const show = () => { input.value = display(); pending(false); };
  function choose(next) {
    next = String(next ?? "").replace(/\s+/g, " ").trim().slice(0, maxLength);
    list.hide();
    input.setAttribute("aria-expanded", "false");
    const changed = next !== current;
    current = next;
    show();
    if (changed) { onChange?.(current); fire(el); }
  }
  function suggest(all = false) {
    if (el.disabled) return;
    const typed = all ? "" : input.value.trim(), test = matcher(typed), known = knownValues();
    const items = known.filter(x => test(x) || test(format(x))).slice(0, 12).map(x => ({ label: format(x), value: x, icon: x === current ? "check" : "folder" }));
    list.show(rankSuggestions(items, typed, known, typed ? { label: t(createLabel, { name: typed }), value: typed, icon: "plus" } : null));
    input.setAttribute("aria-expanded", String(list.open));
  }
  const acceptKnown = () => {
    const typed = input.value.trim();
    if (!typed || typed === display()) { show(); return true; }
    const known = knownValues(), exact = known.includes(typed) ? typed : known.find(x => fold(x) === fold(typed));
    if (exact) { choose(exact); return true; }
    pending(true);
    return false;
  };
  input.addEventListener("focus", () => { input.select?.(); suggest(input.value === display()); });
  input.addEventListener("input", () => { pending(false); suggest(); });
  bindSuggestionField(el, input, list, acceptKnown, display, pending);
  input.addEventListener("keydown", e => {
    if (composingKey(e)) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (!list.move(e.key === "ArrowDown" ? 1 : -1)) suggest(true); }
    else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); const item = list.current(); if (item) choose(item.value); else if (!input.value.trim()) choose(""); else if (!acceptKnown()) choose(input.value); }
    else if (e.key === "Escape" && (list.open || input.value !== display())) { e.preventDefault(); e.stopPropagation(); list.hide(); show(); }
  });
  clear.addEventListener("click", () => { choose(""); input.focus(); });
  controlProps(el, () => current, next => { current = String(next ?? ""); show(); }, off => { input.disabled = off; show(); });
  el.disabled = disabled;
  show();
  return el;
}

function parseFrequency(text) {
  const v = String(text ?? "").trim().toLowerCase();
  if (!v) return null;
  if (PRESETS.some(([id]) => id === v)) return { kind: v };
  const m = /^every (\d{1,3}) (day|week|month)s?$/.exec(v);
  return m && Number(m[1]) >= 1 ? { kind: "every", n: Number(m[1]), unit: `${m[2]}s` } : null;
}
function frequencyValue({ kind, n, unit }) {
  if (kind !== "every") return kind || "";
  const count = kit.clampNum(Math.round(Number(n) || 1), 1, 365), base = UNITS.includes(unit) ? unit : "weeks";
  return `every ${count} ${count === 1 ? base.slice(0, -1) : base}`;
}
function formatFrequency(text) {
  registerCatalogs?.(PICKER_CATALOGS);
  const p = parseFrequency(text);
  if (!p) return String(text ?? "").trim();
  if (p.kind !== "every") return t(PRESETS.find(([id]) => id === p.kind)[1]);
  return t({ days: "Every {count} days", weeks: "Every {count} weeks", months: "Every {count} months" }[p.unit], { count: p.n });
}
function frequencyField(parent, { value = "", onChange, disabled = false, label = "" } = {}) {
  registerCatalogs?.(PICKER_CATALOGS);
  ensureKitStyles(parent, "pickers");
  const el = kit.el(parent, "div", "orbit-picker-frequency");
  let current = String(value ?? "");
  const kind = kit.el(el, "select", "dropdown orbit-picker-frequency-kind");
  if (label) kind.setAttribute("aria-label", label);
  const count = kit.el(el, "input", "orbit-picker-frequency-count");
  Object.assign(count, { type: "number", min: "1", max: "365", step: "1" });
  count.setAttribute("aria-label", t("Interval"));
  const unit = kit.el(el, "select", "dropdown orbit-picker-frequency-unit");
  unit.setAttribute("aria-label", t("Unit"));
  for (const id of UNITS) kit.el(unit, "option", "", t(id)).value = id;
  const options = () => {
    kind.replaceChildren();
    const parsed = parseFrequency(current), legacy = current.trim() && !parsed;
    const rows = [["", t("Does not repeat")], ...PRESETS.map(([id, s]) => [id, t(s)]), ["every", t("Custom interval…")], ...(legacy ? [["legacy", `“${current.trim()}”`]] : [])];
    for (const [id, text] of rows) kit.el(kind, "option", "", text).value = id;
    kind.value = legacy ? "legacy" : parsed?.kind || "";
    const custom = parsed?.kind === "every";
    count.hidden = unit.hidden = !custom;
    if (custom) { count.value = String(parsed.n); unit.value = parsed.unit; }
  };
  const commit = next => {
    if (next === current) { const parsed = parseFrequency(current); if (parsed?.kind === "every") count.value = String(parsed.n); return; }
    current = next;
    options();
    onChange?.(current);
    fire(el);
  };
  kind.addEventListener("change", e => {
    e.stopPropagation();
    if (kind.value === "legacy") return;
    if (kind.value === "every") { const p = parseFrequency(current); commit(frequencyValue({ kind: "every", n: p?.kind === "every" ? p.n : 2, unit: p?.unit || "weeks" })); count.focus(); return; }
    commit(kind.value);
  });
  const custom = e => { e?.stopPropagation?.(); if (kind.value === "every") commit(frequencyValue({ kind: "every", n: count.value, unit: unit.value })); };
  count.addEventListener("change", custom);
  count.addEventListener("input", e => e.stopPropagation());
  unit.addEventListener("change", custom);
  controlProps(el, () => current, next => { current = String(next ?? ""); options(); }, off => { kind.disabled = count.disabled = unit.disabled = off; });
  el.disabled = disabled;
  el.acceptDraft = () => { custom(); return true; };
  Object.defineProperty(el, "draft", {
    get: () => kind.value === "every" && count.value !== String(parseFrequency(current)?.n) ? count.value : "",
    set: text => { if (text && kind.value === "every") count.value = text; },
  });
  el.focus = opts => kind.focus(opts);
  options();
  return el;
}

module.exports = {
  openListPicker, pickTasks, pickNotes, linkableNotes, taskItem, statusChip, plainText, conflicted,
  chipList, tokenField, comboField, frequencyField, formatFrequency, STATUS_TONES, PRIORITY_TONES, STATUS_LABELS,
};
