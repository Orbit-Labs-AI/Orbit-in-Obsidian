"use strict";
const { Platform } = require("obsidian");
const { t, registerCatalogs } = require("../runtime/i18n");
const kit = require("./ui-kit");
const { uiState } = require("./state");

const CONTROLS_CATALOG = () => require("../locales/shared/controls");
registerCatalogs?.([CONTROLS_CATALOG]);

const LIVE_TIME_INTERVAL_MS = 60000;
const LIVE_TIME_REGISTRY_KEY = Symbol.for("orbit.liveTime.v1");
const MENU_SEARCH_MIN_OPTIONS = 9;
const MENU_TYPEAHEAD_RESET_MS = 700;
const CONTROL_TONES = Object.freeze(["gray", "accent", "blue", "cyan", "green", "yellow", "orange", "red", "purple", "pink"]);
const BANNER_TONES = Object.freeze(["info", "warning", "error", "success"]);
const FRESHNESS_STATES = Object.freeze(["fresh", "stale", "loading", "offline", "limited", "error", "waiting"]);
const MARK_TONES = new Set(["muted", "accent", "success", "warning", "error"]);
const BANNER_ICONS = { info: "info", warning: "triangle-alert", error: "circle-alert", success: "circle-check" };
const MAC_KEYS = { Mod: "⌘", Meta: "⌘", Cmd: "⌘", Ctrl: "⌃", Shift: "⇧", Alt: "⌥", Enter: "↵", Escape: "Esc", Backspace: "⌫", Delete: "⌦", Tab: "⇥", Space: "Space", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" };
const OTHER_KEYS = { Mod: "Ctrl", Meta: "Win", Cmd: "Ctrl", Ctrl: "Ctrl", Shift: "Shift", Alt: "Alt", Enter: "Enter", Escape: "Esc", Backspace: "Backspace", Delete: "Del", Tab: "Tab", Space: "Space", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" };

const ensureStyles = doc => require("./kit-styles").ensureKitStyles(doc, "controls");
const drawIcon = (holder, icon) => (typeof icon === "string" && icon ? kit.fillIcon(holder, icon) : icon?.nodeType === 1 ? (holder.appendChild(icon), true) : false);
const iconSlot = (parent, icon, cls) => { const s = kit.el(parent, "span", cls); s.setAttribute("aria-hidden", "true"); drawIcon(s, icon); return s; };
const copyIcon = icon => (icon?.nodeType === 1 ? icon.cloneNode(true) : icon);
const toneOf = (tone, fb) => (CONTROL_TONES.includes(tone) ? tone : fb);
const sameId = (a, b) => a !== undefined && a !== null && b !== undefined && b !== null && String(a) === String(b);
const nextId = (doc, p) => `${p}-${++uiState(doc).pickerSerial}`;
const norm = s => String(s ?? "").normalize("NFKC").toLocaleLowerCase();

function toneTriple(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex ?? "").trim());
  if (!m) return "";
  const d = m[1].length === 3 ? [...m[1]].map(c => c + c).join("") : m[1];
  return [0, 2, 4].map(i => parseInt(d.slice(i, i + 2), 16)).join(", ");
}

function chip(parent, { text = "", tone = "gray", icon, size = "m", outline = false, title = "", hex } = {}) {
  ensureStyles(parent.ownerDocument);
  const el = kit.el(parent, "span", `orbit-ui-chip${size === "s" ? " mod-small" : ""}${outline ? " mod-outline" : ""}`);
  const triple = toneTriple(hex);
  if (triple) { el.dataset.tone = "hex"; el.style.setProperty("--orbit-ui-tone", triple); }
  else el.dataset.tone = toneOf(tone, "gray");
  if (icon) iconSlot(el, icon, "orbit-ui-chip-icon");
  kit.el(el, "span", "orbit-ui-chip-label", text);
  if (title) el.title = String(title);
  return el;
}

function count(parent, value, { accent = false } = {}) {
  ensureStyles(parent.ownerDocument);
  return kit.el(parent, "span", accent ? "orbit-ui-count mod-accent" : "orbit-ui-count", value === undefined || value === null || value === false ? "" : String(value));
}

function dot(parent, { tone = "accent", label = "" } = {}) {
  ensureStyles(parent.ownerDocument);
  const el = kit.el(parent, "span", "orbit-ui-dot");
  el.dataset.tone = toneOf(tone, "accent");
  kit.setAttrs(el, label ? { role: "img", "aria-label": label } : { "aria-hidden": "true" });
  return el;
}

function keyText(keys, mac = Boolean(Platform?.isMacOS)) {
  if (!Array.isArray(keys)) return String(keys ?? "");
  const names = mac ? MAC_KEYS : OTHER_KEYS;
  return keys.map(k => names[k] ?? (String(k).length === 1 ? String(k).toUpperCase() : String(k))).join(mac ? "" : "+");
}

function kbd(parent, keys) {
  ensureStyles(parent.ownerDocument);
  return kit.el(parent, "kbd", "orbit-ui-kbd", keyText(keys));
}

function kind(parent, { icon, label = "", tone = "gray" } = {}) {
  ensureStyles(parent.ownerDocument);
  const el = kit.el(parent, "span", "orbit-ui-kind");
  let shownIcon;
  function set(next = {}) {
    if (Object.hasOwn(next, "icon") && next.icon !== shownIcon) { el.replaceChildren(); drawIcon(el, next.icon); shownIcon = next.icon; }
    if (Object.hasOwn(next, "tone")) el.dataset.tone = toneOf(next.tone, "gray");
    if (Object.hasOwn(next, "label")) {
      const name = String(next.label ?? "");
      if (name) { el.setAttribute("role", "img"); el.setAttribute("aria-label", name); el.removeAttribute("aria-hidden"); }
      else { el.removeAttribute("role"); el.removeAttribute("aria-label"); el.setAttribute("aria-hidden", "true"); }
    }
  }
  set({ icon, label, tone });
  return { el, set };
}

function liveTime(el, at, { format, now = Date.now } = {}) {
  const doc = el.ownerDocument, win = doc.defaultView;
  const reg = typeof doc[LIVE_TIME_REGISTRY_KEY]?.entries?.set === "function"
    ? doc[LIVE_TIME_REGISTRY_KEY]
    : (doc[LIVE_TIME_REGISTRY_KEY] = { entries: new Map(), timer: 0 });
  let time = at;
  const stopTimer = () => { if (reg.timer) win?.clearInterval?.(reg.timer); reg.timer = 0; };
  const refresh = () => {
    const rel = kit.relativeTime(time, now());
    const text = rel && typeof format === "function" ? format(rel) : rel;
    if (el.textContent !== text) el.textContent = text;
  };
  const stamp = () => {
    if (el.tagName !== "TIME") return;
    const ms = typeof time === "string" ? Date.parse(time) : Number(time);
    Number.isFinite(ms) && ms > 0 ? el.setAttribute("datetime", new Date(ms).toISOString()) : el.removeAttribute("datetime");
  };
  const start = () => {
    reg.entries.set(el, refresh);
    if (!reg.timer && typeof win?.setInterval === "function") {
      reg.timer = win.setInterval(() => {
        for (const [node, fn] of reg.entries) {
          if (!node.isConnected) { reg.entries.delete(node); continue; }
          try { fn(); } catch { reg.entries.delete(node); }
        }
        if (!reg.entries.size) stopTimer();
      }, LIVE_TIME_INTERVAL_MS);
    }
  };
  const stop = () => {
    if (reg.entries.get(el) === refresh) reg.entries.delete(el);
    if (!reg.entries.size) stopTimer();
  };
  stamp(); refresh(); start();
  return { el, stop, set(next) { time = next; stamp(); refresh(); if (reg.entries.get(el) !== refresh) start(); } };
}

function freshness(parent, { state = "fresh", at, text = "", onRefresh, label = "", size, now = Date.now } = {}) {
  registerCatalogs?.([CONTROLS_CATALOG]);
  ensureStyles(parent.ownerDocument);
  const cur = { state: "fresh", at: undefined, text: "" };
  const btn = kit.iconButton(parent, { icon: "refresh-cw", label: label || t("Refresh"), expand: true, size, onClick: e => { if (cur.state !== "loading") onRefresh?.(e); } });
  btn.classList.add("orbit-ui-freshness");
  btn.dataset.action = "refresh";
  const labelEl = [...btn.children].find(c => c.classList?.contains("orbit-ui-btn-label")) || kit.el(btn, "span", "orbit-ui-btn-label");
  kit.el(btn, "span", "orbit-ui-freshness-dot").setAttribute("aria-hidden", "true");
  let clock = null;
  const labels = { loading: () => t("Updating…"), offline: () => t("Offline"), limited: () => t("Request limit reached"), error: () => t("Couldn't update"), waiting: () => t("Waiting…") };
  function set(next = {}) {
    if (Object.hasOwn(next, "state")) cur.state = FRESHNESS_STATES.includes(next.state) ? next.state : "fresh";
    if (Object.hasOwn(next, "at")) cur.at = next.at;
    if (Object.hasOwn(next, "text")) cur.text = String(next.text ?? "");
    else if (Object.hasOwn(next, "state")) cur.text = "";
    btn.dataset.state = cur.state;
    btn.classList.toggle("is-open", cur.state === "offline" || cur.state === "limited" || cur.state === "error");
    cur.state === "loading" ? btn.setAttribute("aria-busy", "true") : btn.removeAttribute("aria-busy");
    const ms = typeof cur.at === "string" ? Date.parse(cur.at) : Number(cur.at);
    if ((cur.state === "fresh" || cur.state === "stale") && Number.isFinite(ms) && ms > 0) {
      clock ? clock.set(cur.at) : (clock = liveTime(labelEl, cur.at, { format: s => t("Updated {time}", { time: s }), now }));
      return;
    }
    clock?.stop(); clock = null;
    labelEl.textContent = cur.text || labels[cur.state]?.() || label || t("Refresh");
  }
  set({ state, at, text });
  return { el: btn, set, destroy: () => { clock?.stop(); clock = null; } };
}

function newItemsPill(parent, { count: initial = 0, onClick, text, icon = "arrow-up" } = {}) {
  registerCatalogs?.([CONTROLS_CATALOG]);
  ensureStyles(parent.ownerDocument);
  const el = kit.el(parent, "button", "orbit-ui-new-items");
  el.type = "button"; el.dataset.action = "new-items";
  if (icon) iconSlot(el, icon, "orbit-ui-new-items-icon");
  const labelEl = kit.el(el, "span", "orbit-ui-new-items-label");
  el.addEventListener("click", e => { e.stopPropagation(); onClick?.(e); });
  const set = next => {
    const v = Math.max(0, Math.floor(Number(next) || 0));
    el.hidden = v === 0; el.dataset.count = String(v);
    labelEl.textContent = v ? (typeof text === "function" ? text(v) : t("{count} new", { count: v })) : "";
  };
  set(initial);
  return { el, set };
}

function personChip(parent, id, { label = "", note = "", avatar, onClick, onRemove, removeLabel = "" } = {}) {
  registerCatalogs?.([CONTROLS_CATALOG]);
  ensureStyles(parent.ownerDocument);
  const name = String(label || id || "");
  const el = kit.el(parent, "span", "orbit-ui-person-chip");
  el.dataset.id = String(id ?? "");
  let body = el;
  if (typeof onClick === "function") {
    body = kit.button(el, { variant: "quiet", onClick: e => onClick(e, id) });
    body.classList.remove("mod-icon"); body.classList.add("orbit-ui-person-chip-open"); body.dataset.action = "open";
    el.classList.add("mod-action");
  }
  const face = kit.el(body, "span", "orbit-ui-person-chip-avatar");
  face.setAttribute("aria-hidden", "true");
  if (typeof avatar === "function") avatar(face, id);
  if (!face.childElementCount) face.remove();
  kit.el(body, "span", "orbit-ui-person-chip-name", name);
  if (note) kit.el(body, "span", "orbit-ui-person-chip-note", note);
  if (typeof onRemove === "function") {
    el.classList.add("mod-removable");
    const rm = kit.iconButton(el, { icon: "x", label: removeLabel || t("Remove {name}", { name }), size: "small", onClick: e => { e.stopPropagation(); onRemove(e, id); } });
    rm.classList.add("orbit-ui-person-chip-remove"); rm.dataset.action = "remove";
  }
  return el;
}

function inlineMark(parent, { icon, text = "", label = "", tone = "", onClick, action = "" } = {}) {
  ensureStyles(parent.ownerDocument);
  const act = typeof onClick === "function";
  const el = kit.el(parent, act ? "button" : "span", "orbit-ui-mark");
  if (act) { el.type = "button"; el.addEventListener("click", e => { e.stopPropagation(); onClick(e, el); }); }
  if (icon) iconSlot(el, icon, "orbit-ui-mark-icon");
  if (text !== "" && text !== null && text !== undefined) kit.el(el, "span", "orbit-ui-mark-text", text);
  if (MARK_TONES.has(tone)) el.dataset.tone = tone;
  if (action) el.dataset.action = action;
  if (label) { el.setAttribute("aria-label", label); if (!act) el.setAttribute("role", "img"); }
  return el;
}

function actionBar(parent, { actions = [], reveal = "hover", label = "", float = false } = {}) {
  ensureStyles(parent.ownerDocument);
  const el = kit.el(parent, "div", `orbit-ui-action-bar${float ? " mod-float" : ""}`);
  kit.setAttrs(el, { role: "group", "aria-label": label || null });
  el.dataset.reveal = reveal === "always" ? "always" : "hover";
  if (float) parent.classList.add("orbit-ui-action-host");
  const buttons = new Map();
  const add = ({ icon, label: name = "", action = "", onClick, disabled = false, pressed } = {}) => {
    const btn = kit.iconButton(el, { icon, label: name, size: "small", pressed, onClick: e => { e.stopPropagation(); onClick?.(e, btn); } });
    if (action) { btn.dataset.action = action; buttons.set(action, btn); }
    btn.disabled = Boolean(disabled);
    return btn;
  };
  for (const a of actions) add(a);
  return { el, add, buttons };
}

function choiceCards(parent, { options = [], multiple = false, value, onChange, label = "", labelledBy = "", field = "", disabled = false, followFocus = !multiple } = {}) {
  const doc = parent.ownerDocument;
  ensureStyles(doc);
  const group = kit.el(parent, "div", multiple ? "orbit-ui-choices mod-multiple" : "orbit-ui-choices");
  kit.setAttrs(group, { role: multiple ? "group" : "radiogroup", "aria-labelledby": labelledBy || null, "aria-label": labelledBy ? null : label || null });
  if (field) group.dataset.field = field;
  const cards = new Map(), ids = new Map();
  let chosen = new Set(), locked = Boolean(disabled);
  const enabled = () => [...cards.values()].map(e => e.card).filter(c => !c.disabled);
  const result = () => (multiple ? [...chosen] : [...chosen][0]);
  const paint = () => {
    const stops = enabled(), anchor = stops.find(c => chosen.has(ids.get(c))) || stops[0] || null;
    for (const [id, { card }] of cards) {
      const on = chosen.has(id);
      card.setAttribute("aria-checked", String(on));
      card.classList.toggle("is-selected", on);
      card.tabIndex = multiple ? (card.disabled ? -1 : 0) : card === anchor ? 0 : -1;
    }
  };
  const toggle = id => {
    const e = cards.get(id);
    if (!e || e.card.disabled) return;
    if (multiple) { if (!chosen.delete(id)) chosen.add(id); }
    else { if (chosen.has(id)) return; chosen = new Set([id]); }
    paint(); onChange?.(result());
  };
  for (const opt of options) {
    const card = kit.el(group, "button", "orbit-ui-choice");
    card.type = "button"; card.setAttribute("role", multiple ? "checkbox" : "radio"); card.dataset.id = String(opt.id);
    kit.el(card, "span", "orbit-ui-choice-mark").setAttribute("aria-hidden", "true");
    const copy = kit.el(card, "span", "orbit-ui-choice-copy");
    const title = kit.el(copy, "span", "orbit-ui-choice-title");
    title.id = nextId(doc, "orbit-ui-choice"); card.setAttribute("aria-labelledby", title.id);
    typeof opt.render === "function" ? opt.render(title, card) : (title.textContent = String(opt.title ?? opt.label ?? opt.id));
    if (opt.help) { const h = kit.el(copy, "span", "orbit-ui-choice-help", opt.help); h.id = nextId(doc, "orbit-ui-choice-help"); card.setAttribute("aria-describedby", h.id); }
    const extra = kit.el(card, "span", "orbit-ui-choice-extra");
    card.disabled = locked || Boolean(opt.disabled);
    card.addEventListener("click", () => toggle(opt.id));
    cards.set(opt.id, { card, title, extra, opt }); ids.set(card, opt.id);
  }
  group.addEventListener("keydown", e => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step && e.key !== "Home" && e.key !== "End") return;
    const stops = enabled(), i = stops.indexOf(e.target);
    if (i < 0) return;
    e.preventDefault();
    const target = e.key === "Home" ? stops[0] : e.key === "End" ? stops.at(-1) : stops[(i + step + stops.length) % stops.length];
    if (!multiple) for (const c of stops) c.tabIndex = c === target ? 0 : -1;
    target.focus();
    if (!multiple && followFocus) toggle(ids.get(target));
  });
  const set = next => {
    const list = next === undefined || next === null ? [] : multiple && Array.isArray(next) ? next : [next];
    const known = new Set();
    for (const item of list) for (const id of cards.keys()) if (sameId(id, item)) known.add(id);
    chosen = multiple ? known : new Set([...known].slice(0, 1));
    paint();
  };
  set(value);
  return {
    el: group, set, get: result,
    setDisabled(on) { locked = Boolean(on); for (const { card, opt } of cards.values()) card.disabled = locked || Boolean(opt.disabled); paint(); },
    cardOf(id) { for (const [k, e] of cards) if (sameId(k, id)) return { card: e.card, title: e.title, extra: e.extra }; return null; },
  };
}

function banner(parent, { tone = "info", icon, text = "", fix = "", actions = [], onClose, closeLabel = "", live = false } = {}) {
  registerCatalogs?.([CONTROLS_CATALOG]);
  ensureStyles(parent.ownerDocument);
  const el = kit.el(parent, "div", "orbit-ui-banner");
  const lead = kit.el(el, "span", "orbit-ui-banner-icon"); lead.setAttribute("aria-hidden", "true");
  const body = kit.el(el, "div", "orbit-ui-banner-body");
  const textEl = kit.el(body, "div", "orbit-ui-banner-text");
  const fixEl = kit.el(body, "div", "orbit-ui-banner-fix");
  const bar = kit.el(body, "div", "orbit-ui-banner-actions");
  for (const a of actions) {
    const btn = kit.button(bar, { label: a.label, icon: a.icon, variant: a.variant || "", size: "small", disabled: a.disabled, onClick: e => a.onClick?.(e) });
    if (a.action) btn.dataset.action = a.action;
  }
  bar.hidden = !bar.childElementCount;
  if (typeof onClose === "function") {
    const close = kit.iconButton(el, { icon: "x", label: closeLabel || t("Dismiss"), size: "small", onClick: e => onClose(e) });
    close.classList.add("orbit-ui-banner-close"); close.dataset.action = "dismiss";
  }
  let shownTone = "", chosenIcon, drawnIcon;
  function set(next = {}) {
    if (Object.hasOwn(next, "tone")) {
      shownTone = BANNER_TONES.includes(next.tone) ? next.tone : "info";
      el.dataset.tone = shownTone;
      if (live) el.setAttribute("role", shownTone === "error" ? "alert" : "status");
    }
    if (Object.hasOwn(next, "icon")) chosenIcon = next.icon;
    const wanted = chosenIcon || BANNER_ICONS[shownTone];
    if (wanted !== drawnIcon) { lead.replaceChildren(); drawIcon(lead, copyIcon(wanted)); drawnIcon = wanted; }
    if (Object.hasOwn(next, "text")) {
      textEl.replaceChildren();
      for (const line of (Array.isArray(next.text) ? next.text : [next.text]).filter(l => l !== undefined && l !== null && l !== "")) kit.el(textEl, "div", "orbit-ui-banner-line", line);
    }
    if (Object.hasOwn(next, "fix")) { fixEl.textContent = String(next.fix ?? ""); fixEl.hidden = !fixEl.textContent; }
  }
  set({ tone, icon, text, fix });
  return { el, body, set, remove: () => el.remove() };
}

function errorState(parent, { title = "", detail = "", retry, retryLabel = "", details = "", icon = "circle-alert", announce = false } = {}) {
  registerCatalogs?.([CONTROLS_CATALOG]);
  ensureStyles(parent.ownerDocument);
  const el = kit.el(parent, "div", "orbit-ui-error-state");
  if (announce) el.setAttribute("role", "alert");
  iconSlot(el, icon, "orbit-ui-error-state-icon");
  const titleEl = kit.el(el, "p", "orbit-ui-error-state-title");
  const detailEl = kit.el(el, "p", "orbit-ui-error-state-text");
  if (typeof retry === "function") kit.button(el, { label: retryLabel || t("Retry"), icon: "rotate-cw", size: "small", onClick: e => retry(e) }).dataset.action = "retry";
  const box = kit.el(el, "details", "orbit-ui-error-state-details");
  kit.el(box, "summary", "orbit-ui-error-state-summary", t("Details")).dataset.action = "details";
  const detailsEl = kit.el(box, "div", "orbit-ui-error-state-trace");
  const set = (next = {}) => {
    if (Object.hasOwn(next, "title")) { titleEl.textContent = String(next.title ?? ""); titleEl.hidden = !titleEl.textContent; }
    if (Object.hasOwn(next, "detail")) { detailEl.textContent = String(next.detail ?? ""); detailEl.hidden = !detailEl.textContent; }
    if (Object.hasOwn(next, "details")) { detailsEl.textContent = String(next.details ?? ""); box.hidden = !detailsEl.textContent; }
  };
  set({ title, detail, details });
  return { el, set, remove: () => el.remove() };
}

function menuButton(parent, {
  label = "", showLabel = false, icon, value, options = [], onChange, quiet = false, flush = false, size,
  placement = "bottom-start", width, search, placeholder = "", field = "", disabled = false,
} = {}) {
  registerCatalogs?.([CONTROLS_CATALOG]);
  const doc = parent.ownerDocument;
  ensureStyles(doc);
  let choices = [...options], current = value, menu = null;
  const trigger = kit.button(parent, { trailingIcon: "chevron-down", variant: quiet ? "quiet" : "", size, disabled });
  trigger.classList.remove("mod-icon"); trigger.classList.add("orbit-ui-menu-button");
  if (quiet && flush) trigger.classList.add("mod-flush");
  kit.setAttrs(trigger, { "aria-haspopup": "listbox", "aria-expanded": "false" });
  if (field) trigger.dataset.field = field;
  const chevron = trigger.firstChild;
  const name = label && !showLabel ? kit.el(trigger, "span", "orbit-ui-sr", t("{field}:", { field: label })) : null;
  const lead = kit.el(trigger, "span", "orbit-ui-menu-button-icon"); lead.setAttribute("aria-hidden", "true");
  const text = kit.el(trigger, "span", "orbit-ui-btn-label");
  for (const part of [name, lead, text]) if (part) trigger.insertBefore(part, chevron);

  const selected = () => choices.find(o => sameId(o.id, current)) || null;
  function render() {
    const opt = selected();
    trigger.dataset.value = opt ? String(opt.id) : "";
    lead.replaceChildren();
    const leadIcon = opt ? opt.icon ?? icon : icon;
    if (leadIcon) drawIcon(lead, copyIcon(leadIcon));
    else if (opt?.tone) kit.el(lead, "span", "orbit-ui-dot").dataset.tone = toneOf(opt.tone, "gray");
    opt?.tone ? (lead.dataset.tone = toneOf(opt.tone, "gray")) : delete lead.dataset.tone;
    lead.hidden = !lead.childElementCount;
    const valText = opt ? String(opt.label ?? opt.id) : placeholder || t("Choose…");
    text.textContent = showLabel && label ? t("{field}: {value}", { field: label, value: valText }) : valText;
    trigger.classList.toggle("is-placeholder", !opt);
  }
  const isOpen = () => Boolean(menu?.handle?.el?.isConnected);
  function close({ focus = true } = {}) {
    const cur = menu; menu = null;
    if (cur?.handle?.el?.isConnected) cur.handle.close(focus ? "close" : "quiet");
    trigger.setAttribute("aria-expanded", "false");
    if (focus && trigger.isConnected) trigger.focus?.({ preventScroll: true });
  }
  function choose(opt) {
    if (!opt || opt.disabled) return;
    const changed = !sameId(opt.id, current);
    current = opt.id; render(); close();
    if (changed) onChange?.(opt.id);
  }
  function open({ from = "selected" } = {}) {
    if (isOpen() || trigger.disabled || !trigger.isConnected) return;
    const searchable = search === true || (search !== false && choices.length >= MENU_SEARCH_MIN_OPTIONS);
    const state = { handle: null, fill: null, focusTarget: null };
    menu = state;
    state.handle = require("./floating").floating(trigger, panel => {
      if (!width && trigger.offsetWidth) panel.style.setProperty("--orbit-ui-menu-anchor-width", `${trigger.offsetWidth}px`);
      let input = null, list = panel, empty = null, composing = false, typed = "", typedAt = -Infinity, active = null, rows = [];
      const byEl = new Map(), listId = nextId(doc, "orbit-ui-menu");
      if (searchable) {
        input = kit.el(panel, "input", "orbit-ui-menu-search");
        Object.assign(input, { type: "search", placeholder: t("Search…"), spellcheck: false, autocomplete: "off" });
        kit.setAttrs(input, { "aria-label": t("Search…"), role: "combobox", "aria-expanded": "true", "aria-autocomplete": "list", "aria-controls": listId });
        input.dataset.field = "search";
        list = kit.el(panel, "div", "orbit-ui-menu-list");
        list.id = listId; kit.setAttrs(list, { role: "listbox", "aria-label": label || null });
        empty = kit.el(panel, "div", "orbit-ui-menu-empty", t("No matches")); empty.hidden = true;
      }
      const pool = () => rows.filter(r => !r.el.hidden && !r.option.disabled);
      const activate = (row, { scroll = true, focus = true } = {}) => {
        if (active) active.el.classList.remove("is-active");
        active = row || null;
        if (!input) for (const r of rows) r.el.tabIndex = r === active ? 0 : -1;
        if (!active) { input?.removeAttribute("aria-activedescendant"); return; }
        active.el.classList.add("is-active");
        if (input) input.setAttribute("aria-activedescendant", active.el.id);
        if (scroll) active.el.scrollIntoView?.({ block: "nearest" });
        if (focus && !input) active.el.focus?.({ preventScroll: true });
      };
      const move = step => {
        const enabled = pool();
        if (!enabled.length) return;
        const i = enabled.indexOf(active);
        activate(i < 0 ? (step > 0 ? enabled[0] : enabled.at(-1)) : enabled[Math.max(0, Math.min(enabled.length - 1, i + step))]);
      };
      const filter = () => {
        const needle = norm(input?.value).trim();
        for (const r of rows) r.el.hidden = Boolean(needle) && !r.haystack.includes(needle);
        const vis = rows.filter(r => !r.el.hidden);
        if (empty) empty.hidden = vis.length > 0;
        if (!active || active.el.hidden) activate(vis.find(r => !r.option.disabled) || null, { focus: false });
      };
      const fill = () => {
        const hadFocus = !input && rows.some(r => r.el === doc.activeElement);
        for (const r of rows) r.el.remove();
        byEl.clear(); active = null;
        const withIcons = choices.some(o => o.icon || o.tone);
        rows = choices.map((option, i) => {
          const el = kit.el(list, "div", "orbit-ui-menu-option");
          el.id = `${listId}-${i}`; el.dataset.id = String(option.id); el.tabIndex = -1;
          kit.setAttrs(el, { role: "option", "aria-selected": String(sameId(option.id, current)), "aria-disabled": option.disabled || null });
          if (withIcons) {
            const slot = iconSlot(el, copyIcon(option.icon), "orbit-ui-menu-option-icon");
            if (option.tone) {
              slot.dataset.tone = toneOf(option.tone, "gray");
              if (!option.icon) kit.el(slot, "span", "orbit-ui-dot").dataset.tone = toneOf(option.tone, "gray");
            }
          }
          const words = String(option.label ?? option.id);
          kit.el(el, "span", "orbit-ui-menu-option-label", words);
          if (option.hint) kit.el(el, "span", "orbit-ui-menu-option-hint", option.hint);
          iconSlot(el, "check", "orbit-ui-menu-option-check");
          const rec = { el, option, words: norm(words), haystack: norm([words, option.hint || "", String(option.id)].join("\n")) };
          byEl.set(el, rec);
          return rec;
        });
        filter();
        const enabled = pool(), start = enabled.find(r => sameId(r.option.id, current));
        activate(from === "last" ? enabled.at(-1) : from === "first" ? enabled[0] : start || enabled[0] || null, { focus: false });
        if (hadFocus) (active?.el || panel).focus?.({ preventScroll: true });
      };
      const typeahead = (ch, stamp) => {
        typed = stamp - typedAt > MENU_TYPEAHEAD_RESET_MS ? ch : typed + ch;
        typedAt = stamp;
        const enabled = pool(), i = Math.max(0, enabled.indexOf(active)), needle = norm(typed);
        const order = typed.length === 1 ? [...enabled.slice(i + 1), ...enabled.slice(0, i + 1)] : [...enabled.slice(i), ...enabled.slice(0, i)];
        const hit = order.find(r => r.words.startsWith(needle));
        if (hit) activate(hit);
      };
      const rowOf = target => {
        const optEl = target?.closest?.("[role='option']");
        return optEl ? byEl.get(optEl) || null : null;
      };
      const onKey = e => {
        if (e.isComposing || composing) return;
        const k = e.key;
        if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); move(k === "ArrowDown" ? 1 : -1); return; }
        if (k === "PageDown" || k === "PageUp") { e.preventDefault(); move(k === "PageDown" ? 10 : -10); return; }
        if ((k === "Home" || k === "End") && !input) { e.preventDefault(); const en = pool(); activate(k === "Home" ? en[0] : en.at(-1)); return; }
        const stamp = Number.isFinite(e.timeStamp) ? e.timeStamp : 0;
        if (k === " " && !input && typed && stamp - typedAt <= MENU_TYPEAHEAD_RESET_MS) { e.preventDefault(); typeahead(k, stamp); return; }
        if (k === "Enter" || (k === " " && !input)) { e.preventDefault(); if (active) choose(active.option); return; }
        if (k === "Tab") { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
        if (!input && k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) typeahead(k, stamp);
      };
      list.addEventListener("keydown", onKey);
      list.addEventListener("mousedown", e => e.preventDefault());
      list.addEventListener("pointermove", e => { const r = rowOf(e.target); if (r && r !== active && !r.option.disabled) activate(r, { scroll: false, focus: false }); });
      list.addEventListener("click", e => { const r = rowOf(e.target); if (r) choose(r.option); });
      if (input) {
        input.addEventListener("keydown", onKey);
        input.addEventListener("compositionstart", () => { composing = true; });
        input.addEventListener("compositionend", () => { composing = false; filter(); });
        input.addEventListener("input", () => { if (!composing) filter(); });
      }
      fill();
      Object.assign(state, { fill, focusTarget: () => input || active?.el || null });
    }, {
      kind: searchable ? "dialog" : "listbox", label: label || t("Choose…"), placement, className: "orbit-ui-menu",
      ...(width ? { width } : {}), initialFocus: () => state.focusTarget?.() || null,
      onClose: () => { if (menu === state) menu = null; },
    });
  }
  trigger.addEventListener("click", () => (isOpen() ? close() : open()));
  trigger.addEventListener("keydown", e => { if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !isOpen()) { e.preventDefault(); open({ from: e.key === "ArrowUp" ? "last" : "selected" }); } });
  render();
  return {
    el: trigger, open,
    get value() { return current; },
    set(next) { current = next; render(); if (isOpen()) menu.fill?.(); },
    setOptions(next) { choices = [...(next || [])]; render(); if (isOpen()) menu.fill?.(); },
    setDisabled(on) { trigger.disabled = Boolean(on); if (on && menu) close({ focus: false }); },
    close: () => { if (menu) close(); },
    destroy: () => { if (menu) close({ focus: false }); },
  };
}

module.exports = {
  LIVE_TIME_INTERVAL_MS, LIVE_TIME_REGISTRY_KEY, MENU_SEARCH_MIN_OPTIONS, MENU_TYPEAHEAD_RESET_MS,
  CONTROL_TONES, BANNER_TONES, FRESHNESS_STATES,
  chip, count, dot, kbd, keyText, kind, menuButton, banner, errorState, freshness, liveTime, newItemsPill, personChip, inlineMark, actionBar, choiceCards,
};
