"use strict";
const { Platform } = require("obsidian");
const { t, language } = require("../runtime/i18n");
const kit = require("./ui-kit");
const { composingKey } = require("./composition");
const { uiState } = require("./state");
const { DAY_MS, dayKey: iso, today, exactDate, parseDay: fromIso, addDays, monthStart, daysInMonth: daysIn, addMonths, mondayIndex: weekday, cachedDtf, cachedRtf } = require("./dates");
let dateStyles = false;
function ensureKitStyles(target, layer) {
  const rt = require("./kit-styles-runtime");
  if (!dateStyles) {
    dateStyles = true;
    rt.registerKitLayer("dates", [() => require("../styles/date-picker.css")]);
  }
  return rt.ensureKitStyles(target, layer);
}

const MIN = "2000-01-01", MAX = "2100-12-31", LAST_MONTH = "2100-12-01";
const inRange = v => v >= MIN && v <= MAX;
const daysFrom = (v, base = today()) => Math.round((fromIso(v) - base) / DAY_MS);

const FMT_OPTS = {
  day: { weekday: "short", month: "short", day: "numeric" },
  "day-year": { weekday: "short", month: "short", day: "numeric", year: "numeric" },
  weekday: { weekday: "short" },
  long: { year: "numeric", month: "long", day: "numeric", weekday: "long" },
  month: { year: "numeric", month: "long" },
};
const fmt = (kind, lang = language() === "en" ? "en" : "zh") => cachedDtf(
  `${kind}-${lang}`,
  lang === "en" ? "en-US" : "zh-CN",
  kind === "weekday-name" ? { weekday: lang === "en" ? "short" : "narrow" } : FMT_OPTS[kind],
);

function formatDate(value, { relative = true, base = today() } = {}) {
  const date = fromIso(value);
  if (!date) return String(value || "");
  const offset = daysFrom(value, base), other = date.getFullYear() !== base.getFullYear();
  if (relative && Math.abs(offset) <= 1) return t(["Yesterday", "Today", "Tomorrow"][offset + 1]);
  if (language() === "en") return fmt(other ? "day-year" : "day", "en").format(date);
  return `${other ? `${date.getFullYear()}年` : ""}${date.getMonth() + 1}月${date.getDate()}日 ${fmt("weekday", "zh").format(date)}`;
}

const NUMERALS = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const EN_DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const WORDS = { 今天: 0, 今日: 0, today: 0, 明天: 1, 明日: 1, tomorrow: 1, tmr: 1, 后天: 2, 大后天: 3, 昨天: -1, 昨日: -1, yesterday: -1, 前天: -2 };

function amount(text) {
  if (/^\d{1,3}$/.test(text)) return Number(text);
  const m = /^([一二两三四五六七八九])?(十)?([一二三四五六七八九])?$/.exec(text);
  if (!text || !m || (!m[2] && m[3])) return NaN;
  return m[2] ? (m[1] ? NUMERALS[m[1]] : 1) * 10 + (m[3] ? NUMERALS[m[3]] : 0) : NUMERALS[m[1]];
}

function dayIndex(word) {
  if (word.length === 1) { const i = "一二三四五六日天".indexOf(word); return i === 7 ? 6 : i; }
  return word.length >= 3 ? EN_DAYS.findIndex(name => name.startsWith(word)) : -1;
}

function parseDate(input, base = today()) {
  const text = String(input ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  if (!text) return null;
  const done = (d, complete = false) => (d ? (inRange(iso(d)) ? { value: iso(d), complete } : { error: "range" }) : { error: "unrecognized" });
  let m = /^(\d{4}) ?[-/.年] ?(\d{1,2}) ?[-/.月] ?(\d{1,2}) ?[日号]?$/.exec(text);
  if (m) return done(exactDate(+m[1], +m[2], +m[3]), true);
  if ((m = /^(\d{1,2}) ?[-/.月] ?(\d{1,2}) ?[日号]?$/.exec(text))) {
    for (let y = base.getFullYear(); y <= base.getFullYear() + 8; y++) {
      const d = exactDate(y, +m[1], +m[2]);
      if (d && d >= base) return done(d);
    }
    return done(null);
  }
  if ((m = /^(\d{1,2}) ?[日号]$/.exec(text))) {
    for (let o = 0; o < 3; o++) {
      const mo = monthStart(base, o), d = exactDate(mo.getFullYear(), mo.getMonth() + 1, +m[1]);
      if (d && d >= base) return done(d);
    }
    return done(null);
  }
  if (Object.hasOwn(WORDS, text)) return done(addDays(base, WORDS[text]));
  m = /^(本|这|下)?个?(?:周|星期|礼拜)([一二三四五六日天])$/.exec(text) || /^(this |next )?([a-z]{3,9})$/.exec(text);
  const day = m ? dayIndex(m[2]) : -1;
  if (day >= 0) {
    const which = (m[1] || "").trim(), monday = addDays(base, -weekday(base));
    if (which === "下" || which === "next") return done(addDays(monday, 7 + day));
    return done(which ? addDays(monday, day) : addDays(base, (day - weekday(base) + 7) % 7));
  }
  if (/^下个?(?:周|星期|礼拜)$|^next week$/.test(text)) return done(addDays(base, 7 - weekday(base)));
  if (/^(?:本|这个?)?周末$|^(?:this )?weekend$/.test(text)) return done(weekday(base) === 6 ? base : addDays(base, 5 - weekday(base)));
  if ((m = /^(\d{1,3}|[一二两三四五六七八九十]{1,3}) ?个?(天|日|周|星期|礼拜|月)(后|以后|之后)?$/.exec(text)) && (m[3] || !/^[日月]$/.test(m[2]))) {
    const n = amount(m[1]);
    if (Number.isFinite(n)) return done(m[2] === "月" ? addMonths(base, n) : addDays(base, /天|日/.test(m[2]) ? n : n * 7));
  }
  if ((m = /^(?:in |\+)?(\d{1,3}) ?(d|days?|w|wks?|weeks?|mos?|months?)$/.exec(text) || /^\+(\d{1,3})()$/.exec(text))) {
    const n = Number(m[1]), u = m[2][0] || "d";
    return done(u === "m" ? addMonths(base, n) : addDays(base, u === "w" ? n * 7 : n));
  }
  if (/^下个?月$|^next month$/.test(text)) return done(addMonths(base, 1));
  if ((m = /^(本|这个?|下个?)?月(?:底|末)$/.exec(text) || /^end of (?:the |this |(next) )?month$/.exec(text))) {
    const mo = monthStart(base, /^下|^next/.test(m[1] || "") ? 1 : 0);
    return done(new Date(mo.getFullYear(), mo.getMonth(), daysIn(mo)));
  }
  return { error: "unrecognized" };
}

class DatePicker {
  constructor(anchor, { value, onPick, onClear, owner, reference }) {
    Object.assign(this, { anchor, value, onPick, onClear, owner, reference, doc: anchor.ownerDocument, typed: null, handle: null, days: new Map(), shownMonth: "" });
    this.active = fromIso(value) || today();
    this.view = monthStart(this.active);
  }

  open() {
    const { floating } = require("./floating");
    this.handle = floating(this.anchor, panel => this.build(panel), {
      kind: "dialog", label: t("Choose a date"), className: "orbit-ui-date-picker", offset: 6, owner: this.owner, reference: this.reference,
      initialFocus: () => (Platform?.isMobile ? this.days.get(iso(this.active)) || null : this.input),
      onClose: reason => {
        if (reason !== "outside" || !this.input || !this.usable()) return;
        const typed = parseDate(this.input.value);
        if (typed?.complete && typed.value !== this.value) this.onPick?.(typed.value);
      },
    });
    return this.handle;
  }

  build(root) {
    const entry = kit.el(root, "div", "orbit-ui-date-picker-entry");
    const input = this.input = kit.el(entry, "input", "orbit-ui-date-picker-input");
    input.type = "text"; input.spellcheck = false; input.autocomplete = "off";
    input.placeholder = t("Type a date: 10-28, tomorrow, next Monday");
    input.setAttribute("aria-label", t("Type a date"));
    this.preview = kit.el(entry, "div", "orbit-ui-date-picker-preview");
    this.preview.hidden = true; this.preview.setAttribute("aria-live", "polite");
    const body = kit.el(root, "div", "orbit-ui-date-picker-body");
    this.quick = kit.el(body, "div", "orbit-ui-date-picker-quick");
    kit.setAttrs(this.quick, { role: "group", "aria-label": t("Quick choices") });
    this.renderQuick();
    const cal = kit.el(body, "div", "orbit-ui-date-picker-calendar"), head = kit.el(cal, "div", "orbit-ui-date-picker-month");
    this.prev = kit.iconButton(head, { icon: "chevron-left", label: t("Previous month"), size: "small", onClick: () => this.shift(-1) });
    this.title = kit.el(head, "div", "orbit-ui-date-picker-month-title");
    this.next = kit.iconButton(head, { icon: "chevron-right", label: t("Next month"), size: "small", onClick: () => this.shift(1) });
    this.grid = kit.el(cal, "div", "orbit-ui-date-picker-grid");
    this.grid.setAttribute("role", "grid");
    this.renderMonth();
    input.addEventListener("input", () => this.onType());
    input.addEventListener("keydown", e => {
      if (composingKey(e)) return;
      if (e.key === "Enter") { e.preventDefault(); const p = parseDate(input.value); if (p?.value) this.pick(p.value); else if (!p) this.close(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); this.days.get(iso(this.active))?.focus(); }
    });
    this.grid.addEventListener("click", e => { const d = e.target.closest?.("[data-date]"); if (d && !d.disabled) this.pick(d.dataset.date); });
    this.grid.addEventListener("keydown", e => this.gridKey(e));
  }

  renderQuick() {
    this.quick.replaceChildren();
    const base = today(), wd = weekday(base), section = kit.popSection(this.quick), seen = new Set();
    const choices = [
      ["Today", base], ["Tomorrow", addDays(base, 1)],
      wd > 4 ? ["Next Friday", addDays(base, 11 - wd)] : ["This Friday", addDays(base, 4 - wd)],
      ["Next Monday", addDays(base, 7 - wd)], ["In one week", addDays(base, 7)], ["In two weeks", addDays(base, 14)],
    ];
    for (const [label, date] of choices) {
      const value = iso(date);
      if (seen.has(value)) continue;
      seen.add(value);
      const opt = kit.popRow(section, { label: t(label), hint: formatDate(value, { relative: false, base }), checked: value === this.value, onClick: () => this.pick(value) });
      if (value === this.value) opt.setAttribute("aria-current", "true");
    }
    if (this.value) kit.popRow(kit.popSection(this.quick), { label: t("Clear"), icon: "x", onClick: () => { if (!this.usable()) { this.close("anchor"); return; } this.close("clear"); this.onClear?.(); } });
  }

  renderMonth() {
    const view = this.view, base = iso(today()), active = iso(this.active), candidate = this.typed?.value;
    if (this.shownMonth !== iso(view)) {
      this.title.textContent = fmt("month").format(view);
      this.grid.setAttribute("aria-label", this.title.textContent);
      this.prev.disabled = iso(view) <= MIN; this.next.disabled = iso(view) >= LAST_MONTH;
      this.grid.replaceChildren();
      this.days = new Map();
      const head = kit.el(this.grid, "div", "orbit-ui-date-picker-row");
      head.setAttribute("role", "row");
      for (let i = 0; i < 7; i++) {
        const mon = new Date(2024, 0, 1 + i);
        const name = language() === "en" ? fmt("weekday-name", "en").format(mon).slice(0, 2) : fmt("weekday-name", "zh").format(mon);
        kit.el(head, "span", "orbit-ui-date-picker-weekday", name).setAttribute("role", "columnheader");
      }
      const start = addDays(view, -weekday(view));
      for (let w = 0; w < 6; w++) {
        const row = kit.el(this.grid, "div", "orbit-ui-date-picker-row");
        row.setAttribute("role", "row");
        for (let i = 0; i < 7; i++) {
          const d = addDays(start, w * 7 + i), val = iso(d);
          const btn = kit.el(row, "button", "orbit-ui-date-picker-day", String(d.getDate()));
          btn.type = "button"; btn.dataset.date = val; btn.disabled = !inRange(val);
          kit.setAttrs(btn, { role: "gridcell", "aria-label": fmt("long").format(d) });
          btn.classList.toggle("is-outside", d.getMonth() !== view.getMonth());
          this.days.set(val, btn);
        }
      }
      this.shownMonth = iso(view);
    }
    for (const [val, day] of this.days) {
      day.tabIndex = val === active ? 0 : -1;
      day.setAttribute("aria-selected", String(val === this.value));
      val === base ? day.setAttribute("aria-current", "date") : day.removeAttribute("aria-current");
      day.classList.toggle("is-past", val < base);
      day.classList.toggle("is-today", val === base);
      day.classList.toggle("is-selected", val === this.value);
      day.classList.toggle("is-candidate", val === candidate && val !== this.value);
    }
  }

  shift(months) {
    const view = monthStart(this.view, months);
    if (iso(view) < MIN || iso(view) > LAST_MONTH) return;
    this.view = view;
    this.active = new Date(view.getFullYear(), view.getMonth(), Math.min(this.active.getDate(), daysIn(view)));
    this.renderMonth();
  }

  gridKey(e) {
    const day = e.target.closest?.("[data-date]");
    if (!day) return;
    const d = fromIso(day.dataset.date), steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let next = null;
    if (Object.hasOwn(steps, e.key)) next = addDays(d, steps[e.key]);
    else if (e.key === "Home") next = addDays(d, -weekday(d));
    else if (e.key === "End") next = addDays(d, 6 - weekday(d));
    else if (e.key === "PageUp" || e.key === "PageDown") next = addMonths(d, (e.key === "PageUp" ? -1 : 1) * (e.shiftKey ? 12 : 1));
    else if (e.key === "Enter") { e.preventDefault(); if (!day.disabled) this.pick(day.dataset.date); return; }
    else return;
    e.preventDefault();
    if (!inRange(iso(next))) return;
    this.active = next;
    if (next.getMonth() !== this.view.getMonth() || next.getFullYear() !== this.view.getFullYear()) this.view = monthStart(next);
    this.renderMonth();
    this.days.get(iso(this.active))?.focus();
  }

  onType() {
    const parsed = this.typed = parseDate(this.input.value), preview = this.preview;
    preview.replaceChildren(); preview.hidden = !parsed;
    if (parsed?.value) {
      const base = today();
      preview.dataset.state = "ok";
      kit.el(preview, "span", "orbit-ui-date-picker-preview-date", formatDate(parsed.value, { relative: false, base }));
      let rel = "";
      try { rel = cachedRtf(language()).format(daysFrom(parsed.value, base), "day"); } catch {}
      kit.el(preview, "span", "orbit-ui-date-picker-preview-relative", rel);
      kit.el(preview, "span", "orbit-ui-date-picker-preview-hint", t("Press Enter to set"));
      this.active = fromIso(parsed.value); this.view = monthStart(this.active);
    } else if (parsed) {
      preview.dataset.state = "error";
      preview.textContent = t(parsed.error === "range" ? "Choose a date between 2000 and 2100" : "Unrecognized date");
    }
    this.renderMonth();
  }

  usable() { return this.anchor.isConnected && !this.anchor.disabled; }
  close(reason = "close") { this.handle?.close(reason); }
  pick(value) {
    if (!fromIso(value) || !inRange(value)) return;
    if (!this.usable()) { this.close("anchor"); return; }
    this.close("pick");
    this.onPick?.(value);
  }
}

function openDatePicker(anchor, { value = "", onPick, onClear, owner, reference = null } = {}) {
  ensureKitStyles(anchor, "dates");
  const picker = new DatePicker(anchor, { value: fromIso(value) ? value : "", onPick, onClear, owner, reference });
  picker.open();
  return () => picker.close();
}

function dateField(parent, { value = "", onChange, placeholder = t("Choose a date"), disabled = false, label = "", overdue, className = "", owner } = {}) {
  const doc = parent.ownerDocument;
  ensureKitStyles(doc, "dates");
  const field = kit.el(parent, "button", `orbit-ui-date-field${className ? ` ${className}` : ""}`);
  field.type = "button";
  kit.setAttrs(field, { "aria-haspopup": "dialog", "aria-expanded": "false" });
  kit.iconBox(field, "calendar", "orbit-ui-date-field-icon");
  const text = kit.el(field, "span", "orbit-ui-date-field-text");
  const name = label ? kit.el(field, "span", "orbit-ui-date-field-name") : null;
  if (name) { name.id = `orbit-ui-date-field-${++uiState(doc).pickerSerial}`; field.setAttribute("aria-labelledby", name.id); }
  let date = "";
  const render = () => {
    const base = today();
    const late = Boolean(date) && (typeof overdue === "function" ? overdue(date) : date < iso(base));
    const shown = date ? formatDate(date, { base }) : placeholder, full = date ? formatDate(date, { relative: false, base }) : placeholder;
    text.textContent = shown;
    field.dataset.state = !date ? "empty" : late ? "overdue" : "set";
    shown !== full ? (field.title = full) : field.removeAttribute?.("title");
    if (name) name.textContent = t("{field}: {value}", { field: label, value: date ? full : t("Not set") });
  };
  Object.defineProperty(field, "value", { configurable: true, get: () => date, set: next => { date = fromIso(next) ? next : ""; render(); } });
  field.refresh = render; field.value = value; field.disabled = Boolean(disabled);
  const choose = next => {
    if (next === date) return;
    field.value = next;
    onChange?.(next);
    const Change = doc.defaultView?.Event;
    if (Change) field.dispatchEvent(new Change("change", { bubbles: true }));
  };
  field.addEventListener("click", () => { if (!field.disabled) openDatePicker(field, { value: date, onPick: choose, onClear: () => choose(""), owner }); });
  return field;
}

module.exports = { openDatePicker, dateField, formatDate, parseDate };
