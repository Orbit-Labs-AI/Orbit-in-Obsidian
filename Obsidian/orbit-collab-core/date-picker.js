"use strict";
// Date picker for due dates and deadlines: a Linear/Notion-style popover with a typed entry, quick choices and a
// Monday-first month calendar. Contract (stable for Board, Notify and Decisions):
// - openDatePicker(anchor, { value, onPick, onClear }) opens the popover next to anchor and returns a close function;
//   onPick(YYYY-MM-DD) and onClear() run only on an explicit choice, never on a keystroke.
// - dateField(parent, { value, onChange, placeholder, disabled, label, overdue, className }) renders a field button that
//   shows the date (or the placeholder) and opens the picker. onChange(YYYY-MM-DD or "") runs once per explicit choice
//   that changes the value, then the button fires "change". Its `value` property reads and sets the date like a form
//   control. `label` names the field for assistive technology; `overdue(date)` decides the red tone (default: past).
// Explicit choices: a calendar day, a quick choice, Enter in the typed entry, or leaving the popover with a complete
// typed date (year, month and day). Only dates from 2000-01-01 to 2100-12-31 commit.
const { Platform, Scope, setIcon } = require("obsidian");
const { t, language } = require("./i18n");

const MIN = "2000-01-01", MAX = "2100-12-31", DAY = 86400000;
const pad = number => String(number).padStart(2, "0");
const iso = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
function today() { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), now.getDate()); }
function fromIso(value) {
  const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value || "");
  const date = match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
  return date && iso(date) === value ? date : null;
}
const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
const monthStart = (date, offset = 0) => new Date(date.getFullYear(), date.getMonth() + offset, 1);
const daysIn = date => new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
// The same day in another month, clamped to that month's length (Jan 31 + 1 month = Feb 28).
function addMonths(date, months) { const first = monthStart(date, months); return new Date(first.getFullYear(), first.getMonth(), Math.min(date.getDate(), daysIn(first))); }
const weekday = date => (date.getDay() + 6) % 7; // Monday 0 … Sunday 6
const inRange = value => value >= MIN && value <= MAX;
const daysFrom = value => Math.round((fromIso(value) - today()) / DAY);
const locale = () => language() === "en" ? "en-US" : "zh-CN";

// "10月28日 周三" this year, "2027年1月5日 周二" otherwise, "Wed, Oct 28" in English; yesterday, today and tomorrow as words.
function formatDate(value, { relative = true } = {}) {
  const date = fromIso(value);
  if (!date) return String(value || "");
  const offset = daysFrom(value), other = date.getFullYear() !== today().getFullYear();
  if (relative && Math.abs(offset) <= 1) return t(["Yesterday", "Today", "Tomorrow"][offset + 1]);
  if (language() === "en") return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", ...(other ? { year: "numeric" } : {}) });
  return `${other ? `${date.getFullYear()}年` : ""}${date.getMonth() + 1}月${date.getDate()}日 ${date.toLocaleDateString("zh-CN", { weekday: "short" })}`;
}
function longDate(date) { return date.toLocaleDateString(locale(), { year: "numeric", month: "long", day: "numeric", weekday: "long" }); }
function relativeDays(value) {
  try { return new Intl.RelativeTimeFormat(language(), { numeric: "auto" }).format(daysFrom(value), "day"); } catch { return ""; }
}

// Small counts in digits or Chinese numerals: 3, 三, 两, 十, 十二, 二十.
const NUMERALS = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function amount(text) {
  if (/^\d{1,3}$/.test(text)) return Number(text);
  const match = /^([一二两三四五六七八九])?(十)?([一二三四五六七八九])?$/.exec(text);
  if (!text || !match || (!match[2] && match[3])) return NaN;
  return match[2] ? (match[1] ? NUMERALS[match[1]] : 1) * 10 + (match[3] ? NUMERALS[match[3]] : 0) : NUMERALS[match[1]];
}
const ENGLISH_DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
// 日 and 天 both name Sunday (周日, 周天).
const dayIndex = word => word.length === 1 ? "一二三四五六日天".indexOf(word) === 7 ? 6 : "一二三四五六日天".indexOf(word) : word.length >= 3 ? ENGLISH_DAYS.findIndex(name => name.startsWith(word)) : -1;
const WORDS = { 今天: 0, 今日: 0, today: 0, 明天: 1, 明日: 1, tomorrow: 1, tmr: 1, 后天: 2, 大后天: 3, 昨天: -1, 昨日: -1, yesterday: -1, 前天: -2 };

// Typed text → { value, complete } (complete: year, month and day were typed) or { error: "unrecognized" | "range" };
// null when empty. Without a year, a date means its next occurrence: "1/5" typed in October is next January.
function parseDate(input, base = today()) {
  const text = String(input ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  if (!text) return null;
  const done = (date, complete = false) => date ? inRange(iso(date)) ? { value: iso(date), complete } : { error: "range" } : { error: "unrecognized" };
  const exact = (year, month, day) => { const date = new Date(year, month - 1, day); return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null; };
  let match = /^(\d{4}) ?[-/.年] ?(\d{1,2}) ?[-/.月] ?(\d{1,2}) ?[日号]?$/.exec(text);
  if (match) return done(exact(+match[1], +match[2], +match[3]), true);
  if ((match = /^(\d{1,2}) ?[-/.月] ?(\d{1,2}) ?[日号]?$/.exec(text))) {
    const date = exact(base.getFullYear(), +match[1], +match[2]);
    return done(date && date < base ? exact(base.getFullYear() + 1, +match[1], +match[2]) : date);
  }
  if ((match = /^(\d{1,2}) ?[日号]$/.exec(text))) {
    // This month's day, or a later month's when it has passed or does not exist (31 号 in November).
    for (let offset = 0; offset < 3; offset++) {
      const month = monthStart(base, offset), date = exact(month.getFullYear(), month.getMonth() + 1, +match[1]);
      if (date && date >= base) return done(date);
    }
    return done(null);
  }
  if (Object.hasOwn(WORDS, text)) return done(addDays(base, WORDS[text]));
  match = /^(本|这|下)?个?(?:周|星期|礼拜)([一二三四五六日天])$/.exec(text) || /^(this |next )?([a-z]{3,9})$/.exec(text);
  const day = match ? dayIndex(match[2]) : -1;
  if (day >= 0) {
    const which = (match[1] || "").trim(), monday = addDays(base, -weekday(base));
    if (which === "下" || which === "next") return done(addDays(monday, 7 + day));
    // 本周五 is this week's Friday even when it has passed; a bare 周五 is the next one, today included.
    return done(which ? addDays(monday, day) : addDays(base, (day - weekday(base) + 7) % 7));
  }
  if (/^下个?(?:周|星期|礼拜)$|^next week$/.test(text)) return done(addDays(base, 7 - weekday(base)));
  if (/^(?:本|这个?)?周末$|^(?:this )?weekend$/.test(text)) return done(weekday(base) === 6 ? base : addDays(base, 5 - weekday(base)));
  // "3 天后", "两周", "1 个月后"; a bare "3 月" is a month name, not an offset.
  if ((match = /^(\d{1,3}|[一二两三四五六七八九十]{1,3}) ?个?(天|日|周|星期|礼拜|月)(后|以后|之后)?$/.exec(text)) && (match[3] || !/^[日月]$/.test(match[2]))) {
    const count = amount(match[1]);
    if (Number.isFinite(count)) return done(match[2] === "月" ? addMonths(base, count) : addDays(base, /天|日/.test(match[2]) ? count : count * 7));
  }
  // "in 3 days", "2w", "+5" (days).
  if ((match = /^(?:in |\+)?(\d{1,3}) ?(d|days?|w|wks?|weeks?|mos?|months?)$/.exec(text) || /^\+(\d{1,3})()$/.exec(text))) {
    const count = Number(match[1]), unit = match[2][0] || "d";
    return done(unit === "m" ? addMonths(base, count) : addDays(base, unit === "w" ? count * 7 : count));
  }
  if (/^下个?月$|^next month$/.test(text)) return done(addMonths(base, 1));
  if ((match = /^(本|这个?|下个?)?月(?:底|末)$/.exec(text) || /^end of (?:the |this |(next) )?month$/.exec(text))) {
    const month = monthStart(base, /^下|^next/.test(match[1] || "") ? 1 : 0);
    return done(new Date(month.getFullYear(), month.getMonth(), daysIn(month)));
  }
  return { error: "unrecognized" };
}

function create(doc, tag, className = "", text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
const append = (parent, tag, className, text) => parent.appendChild(create(parent.ownerDocument, tag, className, text));
function iconButton(parent, icon, label, action) {
  const control = append(parent, "button", "orbit-ui-icon-btn mod-small");
  control.type = "button"; setIcon?.(control, icon); control.setAttribute("aria-label", label);
  control.addEventListener("click", action);
  return control;
}

let current = null; // At most one picker is open at a time.
let fieldSerial = 0;

class DatePicker {
  constructor(anchor, { value, onPick, onClear }) {
    this.anchor = anchor; this.value = value; this.onPick = onPick; this.onClear = onClear;
    this.doc = anchor.ownerDocument; this.win = this.doc.defaultView || globalThis;
    this.active = fromIso(value) || today(); this.view = monthStart(this.active); this.typed = null;
  }

  open() {
    const root = this.root = create(this.doc, "div", "orbit-ui-date-picker");
    root.setAttribute("role", "dialog"); root.setAttribute("aria-label", t("Choose a date"));
    const entry = append(root, "div", "orbit-ui-date-picker-entry");
    const input = this.input = append(entry, "input", "orbit-ui-date-picker-input");
    input.type = "text"; input.spellcheck = false; input.autocomplete = "off";
    input.placeholder = t("Type a date: 10-28, tomorrow, next Monday"); input.setAttribute("aria-label", t("Type a date"));
    this.preview = append(entry, "div", "orbit-ui-date-picker-preview");
    this.preview.hidden = true; this.preview.setAttribute("aria-live", "polite");
    const body = append(root, "div", "orbit-ui-date-picker-body");
    this.quick = append(body, "div", "orbit-ui-date-picker-quick");
    this.quick.setAttribute("role", "group"); this.quick.setAttribute("aria-label", t("Quick choices"));
    this.renderQuick();
    const calendar = append(body, "div", "orbit-ui-date-picker-calendar"), head = append(calendar, "div", "orbit-ui-date-picker-month");
    this.prev = iconButton(head, "chevron-left", t("Previous month"), () => this.shift(-1));
    this.title = append(head, "div", "orbit-ui-date-picker-month-title");
    this.next = iconButton(head, "chevron-right", t("Next month"), () => this.shift(1));
    this.grid = append(calendar, "div", "orbit-ui-date-picker-grid");
    this.grid.setAttribute("role", "grid");
    this.renderMonth();
    input.addEventListener("compositionstart", () => { this.composing = true; });
    input.addEventListener("compositionend", () => { this.composing = false; });
    input.addEventListener("input", () => this.onType());
    input.addEventListener("keydown", event => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter") { event.preventDefault(); this.commitTyped(); }
      else if (event.key === "ArrowDown") { event.preventDefault(); this.focusDay(); }
    });
    this.grid.addEventListener("click", event => { const day = event.target.closest?.("[data-date]"); if (day && !day.disabled) this.pick(day.dataset.date); });
    this.grid.addEventListener("keydown", event => this.gridKey(event));
    root.addEventListener("keydown", event => this.trapTab(event));
    // Inside a dialog the popover joins its modal container, so the dialog's scrolling body never clips it.
    (this.anchor.closest?.(".modal-container") || this.doc.body).appendChild(root);
    // Obsidian's keymap would close the dialog on Escape before the popover sees the key; a pushed scope takes it first.
    const app = this.win.app || globalThis.app;
    if (typeof Scope === "function" && app?.keymap) {
      this.keymap = app.keymap; this.scope = new Scope(app.scope);
      this.scope.register([], "Escape", () => { if (!this.composing) this.close({ focus: true }); return false; });
      this.keymap.pushScope(this.scope);
    }
    this.onPointer = event => { if (!root.contains(event.target) && !this.anchor.contains(event.target)) this.close({ commit: true }); };
    this.onMove = () => this.place();
    this.doc.addEventListener("pointerdown", this.onPointer, true);
    this.doc.addEventListener("scroll", this.onMove, true);
    this.win.addEventListener("resize", this.onMove);
    // A refresh can replace or disable the field while the popover is open; the popover then goes with it.
    this.timer = this.win.setInterval(() => { if (!this.anchor.isConnected || this.anchor.disabled) this.close(); }, 400);
    this.anchor.setAttribute("aria-expanded", "true");
    this.place();
    // Touch devices start on the calendar, so the on-screen keyboard does not cover it.
    if (Platform?.isMobile) this.focusDay(); else input.focus({ preventScroll: true });
  }

  // Below the field, or above it when there is no room; always inside the window.
  place() {
    if (!this.root?.isConnected) return;
    if (!this.anchor.isConnected) { this.close(); return; }
    const box = this.anchor.getBoundingClientRect(), width = this.root.offsetWidth, height = this.root.offsetHeight;
    const margin = 8, gap = 6, right = this.win.innerWidth - margin, bottom = this.win.innerHeight - margin;
    const below = box.bottom + gap, above = box.top - gap - height;
    const top = below + height <= bottom || above < margin ? Math.max(margin, Math.min(below, bottom - height)) : above;
    this.root.style.left = `${Math.round(Math.max(margin, Math.min(box.left, right - width)))}px`;
    this.root.style.top = `${Math.round(top)}px`;
  }

  renderQuick() {
    this.quick.replaceChildren();
    const base = today(), weekend = weekday(base) > 4;
    const choices = [["Today", base], ["Tomorrow", addDays(base, 1)],
      // On a weekend this week's Friday has passed, so the choice offers next Friday instead.
      weekend ? ["Next Friday", addDays(base, 11 - weekday(base))] : ["This Friday", addDays(base, 4 - weekday(base))],
      ["Next Monday", addDays(base, 7 - weekday(base))], ["In one week", addDays(base, 7)], ["In two weeks", addDays(base, 14)]];
    for (const [label, date] of choices) {
      const value = iso(date), option = append(this.quick, "button", "orbit-ui-date-picker-option");
      option.type = "button";
      append(option, "span", "orbit-ui-date-picker-option-label", t(label));
      append(option, "span", "orbit-ui-date-picker-option-date", formatDate(value, { relative: false }));
      option.classList.toggle("is-selected", value === this.value);
      if (value === this.value) option.setAttribute("aria-current", "true");
      option.addEventListener("click", () => this.pick(value));
    }
    if (!this.value) return;
    append(this.quick, "div", "orbit-ui-date-picker-divider");
    const clear = append(this.quick, "button", "orbit-ui-date-picker-option mod-clear");
    clear.type = "button";
    setIcon?.(append(clear, "span", "orbit-ui-date-picker-option-icon"), "x");
    append(clear, "span", "orbit-ui-date-picker-option-label", t("Clear"));
    clear.addEventListener("click", () => { this.close({ focus: true }); this.onClear?.(); });
  }

  // Six Monday-first weeks, so the popover keeps its height; one roving tab stop on the active day.
  renderMonth() {
    const view = this.view, grid = this.grid, base = iso(today()), active = iso(this.active), candidate = this.typed?.value;
    this.title.textContent = view.toLocaleDateString(locale(), { year: "numeric", month: "long" });
    grid.setAttribute("aria-label", this.title.textContent);
    this.prev.disabled = iso(view) <= MIN; this.next.disabled = iso(view) >= "2100-12-01";
    grid.replaceChildren();
    const head = append(grid, "div", "orbit-ui-date-picker-row");
    head.setAttribute("role", "row");
    for (let index = 0; index < 7; index++) {
      const monday = new Date(2024, 0, 1 + index), name = language() === "en" ? monday.toLocaleDateString("en-US", { weekday: "short" }).slice(0, 2) : monday.toLocaleDateString("zh-CN", { weekday: "narrow" });
      append(head, "span", "orbit-ui-date-picker-weekday", name).setAttribute("role", "columnheader");
    }
    const start = addDays(view, -weekday(view));
    for (let week = 0; week < 6; week++) {
      const row = append(grid, "div", "orbit-ui-date-picker-row");
      row.setAttribute("role", "row");
      for (let index = 0; index < 7; index++) {
        const date = addDays(start, week * 7 + index), value = iso(date), day = append(row, "button", "orbit-ui-date-picker-day", String(date.getDate()));
        day.type = "button"; day.dataset.date = value; day.tabIndex = value === active ? 0 : -1; day.disabled = !inRange(value);
        day.setAttribute("role", "gridcell"); day.setAttribute("aria-label", longDate(date)); day.setAttribute("aria-selected", String(value === this.value));
        if (value === base) day.setAttribute("aria-current", "date");
        day.classList.toggle("is-outside", date.getMonth() !== view.getMonth());
        day.classList.toggle("is-past", value < base);
        day.classList.toggle("is-today", value === base);
        day.classList.toggle("is-selected", value === this.value);
        day.classList.toggle("is-candidate", value === candidate && value !== this.value);
      }
    }
  }

  shift(months) {
    const view = monthStart(this.view, months);
    if (iso(view) < MIN || iso(view) > "2100-12-01") return;
    this.view = view;
    this.active = new Date(view.getFullYear(), view.getMonth(), Math.min(this.active.getDate(), daysIn(view)));
    this.renderMonth();
  }

  focusDay() {
    const value = iso(this.active);
    [...this.grid.querySelectorAll("[data-date]")].find(day => day.dataset.date === value)?.focus();
  }

  // Arrows move by day and week, Home/End to the week's ends, PageUp/PageDown by month (with Shift by year).
  gridKey(event) {
    const day = event.target.closest?.("[data-date]");
    if (!day) return;
    const date = fromIso(day.dataset.date), steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let next = null;
    if (Object.hasOwn(steps, event.key)) next = addDays(date, steps[event.key]);
    else if (event.key === "Home") next = addDays(date, -weekday(date));
    else if (event.key === "End") next = addDays(date, 6 - weekday(date));
    else if (event.key === "PageUp" || event.key === "PageDown") next = addMonths(date, (event.key === "PageUp" ? -1 : 1) * (event.shiftKey ? 12 : 1));
    else if (event.key === "Enter") { event.preventDefault(); if (!day.disabled) this.pick(day.dataset.date); return; }
    else return;
    event.preventDefault();
    if (!inRange(iso(next))) return;
    this.active = next;
    if (next.getMonth() !== this.view.getMonth() || next.getFullYear() !== this.view.getFullYear()) { this.view = monthStart(next); this.renderMonth(); }
    else for (const cell of this.grid.querySelectorAll("[data-date]")) cell.tabIndex = cell.dataset.date === iso(next) ? 0 : -1;
    this.focusDay();
  }

  // The preview names the parsed date; the calendar moves to it. Nothing commits until Enter.
  onType() {
    const parsed = this.typed = parseDate(this.input.value), preview = this.preview;
    preview.replaceChildren(); preview.hidden = !parsed;
    if (parsed?.value) {
      preview.dataset.state = "ok";
      append(preview, "span", "orbit-ui-date-picker-preview-date", formatDate(parsed.value, { relative: false }));
      append(preview, "span", "orbit-ui-date-picker-preview-relative", relativeDays(parsed.value));
      append(preview, "span", "orbit-ui-date-picker-preview-hint", t("Press Enter to set"));
      this.active = fromIso(parsed.value); this.view = monthStart(this.active);
    } else if (parsed) {
      preview.dataset.state = "error";
      preview.textContent = t(parsed.error === "range" ? "Choose a date between 2000 and 2100" : "Unrecognized date");
    }
    this.renderMonth();
    this.place();
  }

  commitTyped() {
    const parsed = parseDate(this.input.value);
    if (parsed?.value) this.pick(parsed.value);
    else if (!parsed) this.close({ focus: true });
  }

  trapTab(event) {
    if (event.key !== "Tab") return;
    const items = [...this.root.querySelectorAll("input, button")].filter(item => !item.disabled && item.tabIndex >= 0);
    const first = items[0], last = items.at(-1), active = this.doc.activeElement;
    if (event.shiftKey ? active === first : active === last) { event.preventDefault(); (event.shiftKey ? last : first)?.focus(); }
  }

  pick(value) {
    if (!fromIso(value) || !inRange(value)) return;
    this.close({ focus: true });
    this.onPick?.(value);
  }

  // commit: leaving by an outside click keeps a complete typed date (year, month and day), as a native field would.
  close({ commit = false, focus = false } = {}) {
    if (this.closed) return;
    this.closed = true;
    if (current === this) current = null;
    const typed = commit ? parseDate(this.input?.value) : null;
    this.root?.remove();
    if (this.scope) this.keymap.popScope(this.scope);
    this.doc.removeEventListener("pointerdown", this.onPointer, true);
    this.doc.removeEventListener("scroll", this.onMove, true);
    this.win.removeEventListener("resize", this.onMove);
    this.win.clearInterval(this.timer);
    this.anchor.setAttribute?.("aria-expanded", "false");
    if (focus && this.anchor.isConnected && !this.anchor.disabled) this.anchor.focus({ preventScroll: true });
    if (typed?.complete && typed.value !== this.value) this.onPick?.(typed.value);
  }
}

function openDatePicker(anchor, { value = "", onPick, onClear } = {}) {
  current?.close();
  const picker = current = new DatePicker(anchor, { value: fromIso(value) ? value : "", onPick, onClear });
  picker.open();
  return () => picker.close();
}

function dateField(parent, { value = "", onChange, placeholder = t("Choose a date"), disabled = false, label = "", overdue, className = "" } = {}) {
  const doc = parent.ownerDocument, field = create(doc, "button", `orbit-ui-date-field${className ? ` ${className}` : ""}`);
  field.type = "button";
  field.setAttribute("aria-haspopup", "dialog"); field.setAttribute("aria-expanded", "false");
  setIcon?.(append(field, "span", "orbit-ui-date-field-icon"), "calendar");
  const text = append(field, "span", "orbit-ui-date-field-text");
  // The accessible name ("Due date: Oct 28") comes from a hidden span, not aria-label: Obsidian turns aria-label into
  // a hover tooltip that would cover the open picker.
  const name = label ? append(field, "span", "orbit-ui-date-field-name") : null;
  if (name) { name.id = `orbit-ui-date-field-${++fieldSerial}`; field.setAttribute("aria-labelledby", name.id); }
  let date = "";
  const render = () => {
    const late = Boolean(date) && (typeof overdue === "function" ? overdue(date) : date < iso(today()));
    const shown = date ? formatDate(date) : placeholder, full = date ? formatDate(date, { relative: false }) : placeholder;
    text.textContent = shown;
    field.dataset.state = !date ? "empty" : late ? "overdue" : "set";
    // "Today" or "Tomorrow" shows the full date on hover.
    if (shown !== full) field.title = full; else field.removeAttribute?.("title");
    if (name) name.textContent = t("{field}: {value}", { field: label, value: date ? full : t("Not set") });
  };
  // Stored dates outside the commit range still display; new choices are checked by the picker.
  Object.defineProperty(field, "value", { configurable: true, get: () => date, set: next => { date = fromIso(next) ? next : ""; render(); } });
  field.value = value;
  field.disabled = Boolean(disabled);
  const choose = next => {
    if (next === date) return;
    field.value = next;
    onChange?.(next);
    const Change = doc.defaultView?.Event;
    if (Change) field.dispatchEvent(new Change("change", { bubbles: true }));
  };
  field.addEventListener("click", () => {
    if (field.disabled) return;
    if (current?.anchor === field) current.close({ focus: true });
    else openDatePicker(field, { value: date, onPick: choose, onClear: () => choose("") });
  });
  parent.appendChild(field);
  return field;
}

module.exports = { openDatePicker, dateField, formatDate, parseDate };
