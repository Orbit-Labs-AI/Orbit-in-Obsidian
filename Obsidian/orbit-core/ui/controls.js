"use strict";
const { setIcon, Platform } = require("obsidian");
const { t } = require("../runtime/i18n");
const kit = require("./ui-kit");
const { uiState } = require("./state");

const CONTROLS_LAYER = "controls";
const LIVE_TIME_INTERVAL_MS = 60000;
const LIVE_TIME_REGISTRY_KEY = Symbol.for("orbit.liveTime.v1");
const MENU_SEARCH_MIN_OPTIONS = 9;
const MENU_TYPEAHEAD_RESET_MS = 700;
const MENU_PAGE_OPTIONS = 10;
const CONTROL_TONES = Object.freeze(["gray", "accent", "blue", "cyan", "green", "yellow", "orange", "red", "purple", "pink"]);
const BANNER_TONES = Object.freeze(["info", "warning", "error", "success"]);
const MARK_TONES = Object.freeze(["muted", "accent", "success", "warning", "error"]);
const FRESHNESS_STATES = Object.freeze(["fresh", "stale", "loading", "offline", "limited", "error", "waiting"]);
const BANNER_ICONS = Object.freeze({ info: "info", warning: "triangle-alert", error: "circle-alert", success: "circle-check" });
const MAC_KEYS = Object.freeze({
  Mod: "⌘", Meta: "⌘", Cmd: "⌘", Ctrl: "⌃", Shift: "⇧", Alt: "⌥", Enter: "↵", Escape: "Esc", Backspace: "⌫", Delete: "⌦",
  Tab: "⇥", Space: "Space", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→",
});
const OTHER_KEYS = Object.freeze({
  Mod: "Ctrl", Meta: "Win", Cmd: "Ctrl", Ctrl: "Ctrl", Shift: "Shift", Alt: "Alt", Enter: "Enter", Escape: "Esc", Backspace: "Backspace",
  Delete: "Del", Tab: "Tab", Space: "Space", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→",
});

function ensureControlStyles(doc) {
  require("./kit-styles").ensureKitStyles(doc, CONTROLS_LAYER);
}

function make(parent, tag, className, text) {
  const element = parent.ownerDocument.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = String(text);
  parent.appendChild(element);
  return element;
}

function drawIcon(holder, icon) {
  if (typeof icon === "string" && icon) {
    try { setIcon?.(holder, icon); } catch { return false; }
    return true;
  }
  if (icon?.nodeType === 1) { holder.appendChild(icon); return true; }
  return false;
}

function iconSlot(parent, icon, className) {
  const slot = make(parent, "span", className);
  slot.setAttribute("aria-hidden", "true");
  drawIcon(slot, icon);
  return slot;
}

const copyOfIcon = icon => (icon?.nodeType === 1 ? icon.cloneNode(true) : icon);
const toneOf = (tone, fallback) => (CONTROL_TONES.includes(tone) ? tone : fallback);
const countText = value => (value === undefined || value === null || value === false ? "" : String(value));
const sameId = (a, b) => a !== undefined && a !== null && b !== undefined && b !== null && String(a) === String(b);
const childWithClass = (parent, className) => [...parent.children].find(child => child.classList?.contains(className)) || null;
const nextId = (doc, prefix) => `${prefix}-${++uiState(doc).pickerSerial}`;

function toneTriple(hex) {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex ?? "").trim());
  if (!match) return "";
  const digits = match[1].length === 3 ? [...match[1]].map(digit => digit + digit).join("") : match[1];
  return [0, 2, 4].map(start => parseInt(digits.slice(start, start + 2), 16)).join(", ");
}

function chip(parent, { text = "", tone = "gray", icon, size = "m", outline = false, title = "", hex } = {}) {
  ensureControlStyles(parent.ownerDocument);
  const element = make(parent, "span", "orbit-ui-chip");
  const triple = toneTriple(hex);
  if (triple) {
    element.dataset.tone = "hex";
    element.style.setProperty("--orbit-ui-tone", triple);
  } else element.dataset.tone = toneOf(tone, "gray");
  if (size === "s") element.classList.add("mod-small");
  if (outline) element.classList.add("mod-outline");
  if (icon) iconSlot(element, icon, "orbit-ui-chip-icon");
  make(element, "span", "orbit-ui-chip-label", text);
  if (title) element.title = String(title);
  return element;
}

function count(parent, value, { accent = false } = {}) {
  ensureControlStyles(parent.ownerDocument);
  return make(parent, "span", accent ? "orbit-ui-count mod-accent" : "orbit-ui-count", countText(value));
}

function dot(parent, { tone = "accent", label = "" } = {}) {
  ensureControlStyles(parent.ownerDocument);
  const element = make(parent, "span", "orbit-ui-dot");
  element.dataset.tone = toneOf(tone, "accent");
  if (label) {
    element.setAttribute("role", "img");
    element.setAttribute("aria-label", label);
  } else element.setAttribute("aria-hidden", "true");
  return element;
}

function keyText(keys, mac = Boolean(Platform?.isMacOS)) {
  if (!Array.isArray(keys)) return String(keys ?? "");
  const names = mac ? MAC_KEYS : OTHER_KEYS;
  return keys.map(key => names[key] ?? (String(key).length === 1 ? String(key).toUpperCase() : String(key))).join(mac ? "" : "+");
}

function kbd(parent, keys) {
  ensureControlStyles(parent.ownerDocument);
  return make(parent, "kbd", "orbit-ui-kbd", keyText(keys));
}

function kind(parent, { icon, label = "", tone = "gray" } = {}) {
  ensureControlStyles(parent.ownerDocument);
  const element = make(parent, "span", "orbit-ui-kind");
  const shown = { icon: undefined };
  function set(next = {}) {
    if (Object.hasOwn(next, "icon") && next.icon !== shown.icon) {
      element.replaceChildren();
      drawIcon(element, next.icon);
      shown.icon = next.icon;
    }
    if (Object.hasOwn(next, "tone")) element.dataset.tone = toneOf(next.tone, "gray");
    if (Object.hasOwn(next, "label")) {
      const name = String(next.label ?? "");
      if (name) {
        element.setAttribute("role", "img");
        element.setAttribute("aria-label", name);
        element.removeAttribute("aria-hidden");
      } else {
        element.removeAttribute("role");
        element.removeAttribute("aria-label");
        element.setAttribute("aria-hidden", "true");
      }
    }
  }
  set({ icon, label, tone });
  return { el: element, set };
}

function liveTimeRegistry(doc) {
  const known = doc[LIVE_TIME_REGISTRY_KEY];
  if (known && typeof known.entries?.set === "function") return known;
  const registry = { entries: new Map(), timer: 0 };
  doc[LIVE_TIME_REGISTRY_KEY] = registry;
  return registry;
}

function stopLiveTimer(win, registry) {
  if (registry.timer) win?.clearInterval?.(registry.timer);
  registry.timer = 0;
}

function tickLiveTimes(win, registry) {
  for (const [element, refresh] of registry.entries) {
    if (!element.isConnected) { registry.entries.delete(element); continue; }
    try { refresh(); } catch { registry.entries.delete(element); }
  }
  if (!registry.entries.size) stopLiveTimer(win, registry);
}

function liveTime(element, at, { format, now = Date.now } = {}) {
  const doc = element.ownerDocument, win = doc.defaultView, registry = liveTimeRegistry(doc);
  let time = at;
  const refresh = () => {
    const relative = kit.relativeTime(time, now());
    const text = relative && typeof format === "function" ? format(relative) : relative;
    if (element.textContent !== text) element.textContent = text;
  };
  const stampTime = () => {
    if (element.tagName !== "TIME") return;
    const stamp = typeof time === "string" ? Date.parse(time) : Number(time);
    if (Number.isFinite(stamp) && stamp > 0) element.setAttribute("datetime", new Date(stamp).toISOString());
    else element.removeAttribute("datetime");
  };
  const start = () => {
    registry.entries.set(element, refresh);
    if (!registry.timer && typeof win?.setInterval === "function") {
      registry.timer = win.setInterval(() => tickLiveTimes(win, registry), LIVE_TIME_INTERVAL_MS);
    }
  };
  const stop = () => {
    if (registry.entries.get(element) === refresh) registry.entries.delete(element);
    if (!registry.entries.size) stopLiveTimer(win, registry);
  };
  const set = next => {
    time = next;
    stampTime();
    refresh();
    if (registry.entries.get(element) !== refresh) start();
  };
  stampTime();
  refresh();
  start();
  return { el: element, set, stop };
}

function freshnessText(state, label) {
  if (state === "loading") return t("Updating…");
  if (state === "offline") return t("Offline");
  if (state === "limited") return t("Request limit reached");
  if (state === "error") return t("Couldn't update");
  if (state === "waiting") return t("Waiting…");
  return label || t("Refresh");
}

function freshness(parent, { state = "fresh", at, text = "", onRefresh, label = "", size, now = Date.now } = {}) {
  ensureControlStyles(parent.ownerDocument);
  const current = { state: "fresh", at: undefined, text: "" };
  const button = kit.iconButton(parent, {
    icon: "refresh-cw", label: label || t("Refresh"), expand: true, size,
    onClick: event => { if (current.state !== "loading") onRefresh?.(event); },
  });
  button.classList.add("orbit-ui-freshness");
  button.dataset.action = "refresh";
  const labelEl = childWithClass(button, "orbit-ui-btn-label") || make(button, "span", "orbit-ui-btn-label");
  make(button, "span", "orbit-ui-freshness-dot").setAttribute("aria-hidden", "true");
  let clock = null;
  function set(next = {}) {
    if (Object.hasOwn(next, "state")) current.state = FRESHNESS_STATES.includes(next.state) ? next.state : "fresh";
    if (Object.hasOwn(next, "at")) current.at = next.at;
    if (Object.hasOwn(next, "text")) current.text = String(next.text ?? "");
    else if (Object.hasOwn(next, "state")) current.text = "";
    button.dataset.state = current.state;
    button.classList.toggle("is-open", current.state === "offline" || current.state === "limited" || current.state === "error");
    if (current.state === "loading") button.setAttribute("aria-busy", "true");
    else button.removeAttribute("aria-busy");
    const stamp = typeof current.at === "string" ? Date.parse(current.at) : Number(current.at);
    const timed = (current.state === "fresh" || current.state === "stale") && Number.isFinite(stamp) && stamp > 0;
    if (timed) {
      if (clock) clock.set(current.at);
      else clock = liveTime(labelEl, current.at, { format: time => t("Updated {time}", { time }), now });
      return;
    }
    clock?.stop();
    clock = null;
    labelEl.textContent = current.text || freshnessText(current.state, label);
  }
  set({ state, at, text });
  return { el: button, set, destroy: () => { clock?.stop(); clock = null; } };
}

function newItemsPill(parent, { count: initial = 0, onClick, text, icon = "arrow-up" } = {}) {
  ensureControlStyles(parent.ownerDocument);
  const element = make(parent, "button", "orbit-ui-new-items");
  element.type = "button";
  element.dataset.action = "new-items";
  if (icon) iconSlot(element, icon, "orbit-ui-new-items-icon");
  const labelEl = make(element, "span", "orbit-ui-new-items-label");
  element.addEventListener("click", event => { event.stopPropagation(); onClick?.(event); });
  function set(next) {
    const value = Math.max(0, Math.floor(Number(next) || 0));
    element.hidden = value === 0;
    element.dataset.count = String(value);
    labelEl.textContent = value ? (typeof text === "function" ? text(value) : t("{count} new", { count: value })) : "";
  }
  set(initial);
  return { el: element, set };
}

function personChip(parent, id, { label = "", note = "", avatar, onClick, onRemove, removeLabel = "" } = {}) {
  ensureControlStyles(parent.ownerDocument);
  const name = String(label || id || "");
  const element = make(parent, "span", "orbit-ui-person-chip");
  element.dataset.id = String(id ?? "");
  let body = element;
  if (typeof onClick === "function") {
    body = kit.button(element, { variant: "quiet", onClick: event => onClick(event, id) });
    body.classList.remove("mod-icon");
    body.classList.add("orbit-ui-person-chip-open");
    body.dataset.action = "open";
    element.classList.add("mod-action");
  }
  const face = make(body, "span", "orbit-ui-person-chip-avatar");
  face.setAttribute("aria-hidden", "true");
  if (typeof avatar === "function") avatar(face, id);
  if (!face.childElementCount) face.remove();
  make(body, "span", "orbit-ui-person-chip-name", name);
  if (note) make(body, "span", "orbit-ui-person-chip-note", note);
  if (typeof onRemove === "function") {
    element.classList.add("mod-removable");
    const remove = kit.iconButton(element, {
      icon: "x", label: removeLabel || t("Remove {name}", { name }), size: "small",
      onClick: event => { event.stopPropagation(); onRemove(event, id); },
    });
    remove.classList.add("orbit-ui-person-chip-remove");
    remove.dataset.action = "remove";
  }
  return element;
}

function inlineMark(parent, { icon, text = "", label = "", tone = "", onClick, action = "" } = {}) {
  ensureControlStyles(parent.ownerDocument);
  const element = make(parent, typeof onClick === "function" ? "button" : "span", "orbit-ui-mark");
  if (typeof onClick === "function") {
    element.type = "button";
    element.addEventListener("click", event => { event.stopPropagation(); onClick(event, element); });
  }
  if (icon) iconSlot(element, icon, "orbit-ui-mark-icon");
  if (text !== "" && text !== null && text !== undefined) make(element, "span", "orbit-ui-mark-text", text);
  if (MARK_TONES.includes(tone)) element.dataset.tone = tone;
  if (action) element.dataset.action = action;
  if (label) {
    element.setAttribute("aria-label", label);
    if (typeof onClick !== "function") element.setAttribute("role", "img");
  }
  return element;
}

function actionBar(parent, { actions = [], reveal = "hover", label = "", float = false } = {}) {
  ensureControlStyles(parent.ownerDocument);
  const element = make(parent, "div", "orbit-ui-action-bar");
  element.setAttribute("role", "group");
  if (label) element.setAttribute("aria-label", label);
  element.dataset.reveal = reveal === "always" ? "always" : "hover";
  if (float) {
    element.classList.add("mod-float");
    parent.classList.add("orbit-ui-action-host");
  }
  const buttons = new Map();
  function add({ icon, label: name = "", action = "", onClick, disabled = false, pressed } = {}) {
    const control = kit.iconButton(element, {
      icon, label: name, size: "small", pressed,
      onClick: event => { event.stopPropagation(); onClick?.(event, control); },
    });
    if (action) {
      control.dataset.action = action;
      buttons.set(action, control);
    }
    control.disabled = Boolean(disabled);
    return control;
  }
  for (const action of actions) add(action);
  return { el: element, add, buttons };
}

function choiceCards(parent, { options = [], multiple = false, value, onChange, label = "", labelledBy = "", field = "", disabled = false, followFocus = !multiple } = {}) {
  const doc = parent.ownerDocument;
  ensureControlStyles(doc);
  const group = make(parent, "div", multiple ? "orbit-ui-choices mod-multiple" : "orbit-ui-choices");
  group.setAttribute("role", multiple ? "group" : "radiogroup");
  if (labelledBy) group.setAttribute("aria-labelledby", labelledBy);
  else if (label) group.setAttribute("aria-label", label);
  if (field) group.dataset.field = field;
  const cards = new Map();
  const ids = new Map();
  let chosen = new Set();
  let locked = Boolean(disabled);
  const enabledCards = () => [...cards.values()].map(entry => entry.card).filter(card => !card.disabled);
  function normalize(next) {
    const list = multiple ? (Array.isArray(next) ? next : next === undefined || next === null ? [] : [next]) : next === undefined || next === null ? [] : [next];
    const known = new Set();
    for (const item of list) for (const id of cards.keys()) if (sameId(id, item)) known.add(id);
    return multiple ? known : new Set([...known].slice(0, 1));
  }
  function paint() {
    const stops = enabledCards();
    const anchor = stops.find(card => chosen.has(ids.get(card))) || stops[0] || null;
    for (const [id, { card }] of cards) {
      const on = chosen.has(id);
      card.setAttribute("aria-checked", String(on));
      card.classList.toggle("is-selected", on);
      card.tabIndex = multiple ? (card.disabled ? -1 : 0) : card === anchor ? 0 : -1;
    }
  }
  const result = () => (multiple ? [...chosen] : [...chosen][0]);
  function toggle(id) {
    const entry = cards.get(id);
    if (!entry || entry.card.disabled) return;
    if (multiple) {
      if (!chosen.delete(id)) chosen.add(id);
    } else {
      if (chosen.has(id)) return;
      chosen = new Set([id]);
    }
    paint();
    onChange?.(result());
  }
  for (const option of options) {
    const card = make(group, "button", "orbit-ui-choice");
    card.type = "button";
    card.setAttribute("role", multiple ? "checkbox" : "radio");
    card.dataset.id = String(option.id);
    make(card, "span", "orbit-ui-choice-mark").setAttribute("aria-hidden", "true");
    const copy = make(card, "span", "orbit-ui-choice-copy");
    const title = make(copy, "span", "orbit-ui-choice-title");
    title.id = nextId(doc, "orbit-ui-choice");
    card.setAttribute("aria-labelledby", title.id);
    if (typeof option.render === "function") option.render(title, card);
    else title.textContent = String(option.title ?? option.label ?? option.id);
    if (option.help) {
      const help = make(copy, "span", "orbit-ui-choice-help", option.help);
      help.id = nextId(doc, "orbit-ui-choice-help");
      card.setAttribute("aria-describedby", help.id);
    }
    const extra = make(card, "span", "orbit-ui-choice-extra");
    card.disabled = locked || Boolean(option.disabled);
    card.addEventListener("click", () => toggle(option.id));
    cards.set(option.id, { card, title, extra, option });
    ids.set(card, option.id);
  }
  group.addEventListener("keydown", event => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (!step && event.key !== "Home" && event.key !== "End") return;
    const stops = enabledCards();
    const index = stops.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    const target = event.key === "Home" ? stops[0] : event.key === "End" ? stops.at(-1) : stops[(index + step + stops.length) % stops.length];
    if (!multiple) {
      for (const card of stops) card.tabIndex = card === target ? 0 : -1;
    }
    target.focus();
    if (!multiple && followFocus) toggle(ids.get(target));
  });
  function set(next) {
    chosen = normalize(next);
    paint();
  }
  function setDisabled(on) {
    locked = Boolean(on);
    for (const { card, option } of cards.values()) card.disabled = locked || Boolean(option.disabled);
    paint();
  }
  const cardOf = id => {
    for (const [key, entry] of cards) if (sameId(key, id)) return { card: entry.card, title: entry.title, extra: entry.extra };
    return null;
  };
  set(value);
  return { el: group, set, get: result, setDisabled, cardOf };
}

function banner(parent, { tone = "info", icon, text = "", fix = "", actions = [], onClose, closeLabel = "", live = false } = {}) {
  ensureControlStyles(parent.ownerDocument);
  const element = make(parent, "div", "orbit-ui-banner");
  const lead = make(element, "span", "orbit-ui-banner-icon");
  lead.setAttribute("aria-hidden", "true");
  const body = make(element, "div", "orbit-ui-banner-body");
  const textEl = make(body, "div", "orbit-ui-banner-text");
  const fixEl = make(body, "div", "orbit-ui-banner-fix");
  const bar = make(body, "div", "orbit-ui-banner-actions");
  for (const action of actions) {
    const control = kit.button(bar, {
      label: action.label, icon: action.icon, variant: action.variant || "", size: "small", disabled: action.disabled,
      onClick: event => action.onClick?.(event),
    });
    if (action.action) control.dataset.action = action.action;
  }
  bar.hidden = !bar.childElementCount;
  if (typeof onClose === "function") {
    const close = kit.iconButton(element, { icon: "x", label: closeLabel || t("Dismiss"), size: "small", onClick: event => onClose(event) });
    close.classList.add("orbit-ui-banner-close");
    close.dataset.action = "dismiss";
  }
  let shownTone = "", chosenIcon, drawnIcon;
  function set(next = {}) {
    if (Object.hasOwn(next, "tone")) {
      shownTone = BANNER_TONES.includes(next.tone) ? next.tone : "info";
      element.dataset.tone = shownTone;
      if (live) element.setAttribute("role", shownTone === "error" ? "alert" : "status");
    }
    if (Object.hasOwn(next, "icon")) chosenIcon = next.icon;
    const wanted = chosenIcon || BANNER_ICONS[shownTone];
    if (wanted !== drawnIcon) {
      lead.replaceChildren();
      drawIcon(lead, copyOfIcon(wanted));
      drawnIcon = wanted;
    }
    if (Object.hasOwn(next, "text")) {
      textEl.replaceChildren();
      const lines = (Array.isArray(next.text) ? next.text : [next.text]).filter(line => line !== undefined && line !== null && line !== "");
      for (const line of lines) make(textEl, "div", "orbit-ui-banner-line", line);
    }
    if (Object.hasOwn(next, "fix")) {
      fixEl.textContent = String(next.fix ?? "");
      fixEl.hidden = !fixEl.textContent;
    }
  }
  set({ tone, icon, text, fix });
  return { el: element, body, set, remove: () => element.remove() };
}

function errorState(parent, { title = "", detail = "", retry, retryLabel = "", details = "", icon = "circle-alert", announce = false } = {}) {
  ensureControlStyles(parent.ownerDocument);
  const element = make(parent, "div", "orbit-ui-error-state");
  if (announce) element.setAttribute("role", "alert");
  iconSlot(element, icon, "orbit-ui-error-state-icon");
  const titleEl = make(element, "p", "orbit-ui-error-state-title");
  const detailEl = make(element, "p", "orbit-ui-error-state-text");
  if (typeof retry === "function") {
    const control = kit.button(element, { label: retryLabel || t("Retry"), icon: "rotate-cw", size: "small", onClick: event => retry(event) });
    control.dataset.action = "retry";
  }
  const box = make(element, "details", "orbit-ui-error-state-details");
  make(box, "summary", "orbit-ui-error-state-summary", t("Details")).dataset.action = "details";
  const detailsEl = make(box, "div", "orbit-ui-error-state-trace");
  function set(next = {}) {
    if (Object.hasOwn(next, "title")) { titleEl.textContent = String(next.title ?? ""); titleEl.hidden = !titleEl.textContent; }
    if (Object.hasOwn(next, "detail")) { detailEl.textContent = String(next.detail ?? ""); detailEl.hidden = !detailEl.textContent; }
    if (Object.hasOwn(next, "details")) { detailsEl.textContent = String(next.details ?? ""); box.hidden = !detailsEl.textContent; }
  }
  set({ title, detail, details });
  return { el: element, set, remove: () => element.remove() };
}

function menuButton(parent, {
  label = "", showLabel = false, icon, value, options = [], onChange, quiet = false, flush = false, size, placement = "bottom-start",
  width, search, placeholder = "", field = "", disabled = false,
} = {}) {
  const doc = parent.ownerDocument;
  ensureControlStyles(doc);
  let choices = [...options];
  let current = value;
  let menu = null;
  const trigger = kit.button(parent, { trailingIcon: "chevron-down", variant: quiet ? "quiet" : "", size, disabled });
  trigger.classList.remove("mod-icon");
  trigger.classList.add("orbit-ui-menu-button");
  if (quiet && flush) trigger.classList.add("mod-flush");
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");
  if (field) trigger.dataset.field = field;
  const chevron = trigger.firstChild;
  const name = label && !showLabel ? make(trigger, "span", "orbit-ui-sr", t("{field}:", { field: label })) : null;
  const lead = make(trigger, "span", "orbit-ui-menu-button-icon");
  lead.setAttribute("aria-hidden", "true");
  const text = make(trigger, "span", "orbit-ui-btn-label");
  for (const part of [name, lead, text]) if (part) trigger.insertBefore(part, chevron);
  const selected = () => choices.find(option => sameId(option.id, current)) || null;
  function render() {
    const option = selected();
    trigger.dataset.value = option ? String(option.id) : "";
    lead.replaceChildren();
    const leadIcon = option ? option.icon ?? icon : icon;
    if (leadIcon) drawIcon(lead, copyOfIcon(leadIcon));
    else if (option?.tone) make(lead, "span", "orbit-ui-dot").dataset.tone = toneOf(option.tone, "gray");
    if (option?.tone) lead.dataset.tone = toneOf(option.tone, "gray");
    else delete lead.dataset.tone;
    lead.hidden = !lead.childElementCount;
    const valueText = option ? String(option.label ?? option.id) : placeholder || t("Choose…");
    text.textContent = showLabel && label ? t("{field}: {value}", { field: label, value: valueText }) : valueText;
    trigger.classList.toggle("is-placeholder", !option);
  }
  const isOpen = () => Boolean(menu?.handle?.el?.isConnected);
  function close({ focus = true } = {}) {
    const open = menu;
    menu = null;
    if (open?.handle?.el?.isConnected) open.handle.close("close");
    trigger.setAttribute("aria-expanded", "false");
    if (focus && trigger.isConnected) trigger.focus?.({ preventScroll: true });
  }
  function choose(option) {
    if (!option || option.disabled) return;
    const changed = !sameId(option.id, current);
    current = option.id;
    render();
    close();
    if (changed) onChange?.(option.id);
  }
  function open({ from = "selected" } = {}) {
    if (isOpen() || trigger.disabled || !trigger.isConnected) return;
    const searchable = search === true || (search !== false && choices.length >= MENU_SEARCH_MIN_OPTIONS);
    const { floating } = require("./floating");
    const state = { handle: null, fill: null, focusTarget: null };
    menu = state;
    state.handle = floating(trigger, panel => Object.assign(state, buildMenu(panel, { searchable, from })), {
      kind: searchable ? "dialog" : "listbox",
      label: label || t("Choose…"),
      placement,
      className: "orbit-ui-menu",
      ...(width ? { width } : {}),
      initialFocus: () => state.focusTarget?.() || null,
      onClose: () => { if (menu === state) menu = null; },
    });
  }
  function buildMenu(panel, { searchable, from }) {
    if (!width && trigger.offsetWidth) panel.style.setProperty("--orbit-ui-menu-anchor-width", `${trigger.offsetWidth}px`);
    let input = null, list = panel, empty = null, composing = false, typed = "", typedAt = -Infinity, active = null, rows = [];
    const listId = nextId(doc, "orbit-ui-menu");
    if (searchable) {
      input = make(panel, "input", "orbit-ui-menu-search");
      input.type = "search";
      input.placeholder = t("Search…");
      input.spellcheck = false;
      input.autocomplete = "off";
      input.setAttribute("aria-label", t("Search…"));
      input.setAttribute("role", "combobox");
      input.setAttribute("aria-expanded", "true");
      input.setAttribute("aria-autocomplete", "list");
      input.setAttribute("aria-controls", listId);
      input.dataset.field = "search";
      list = make(panel, "div", "orbit-ui-menu-list");
      list.id = listId;
      list.setAttribute("role", "listbox");
      if (label) list.setAttribute("aria-label", label);
      empty = make(panel, "div", "orbit-ui-menu-empty", t("No matches"));
      empty.hidden = true;
    }
    const pool = () => rows.filter(row => !row.el.hidden && !row.option.disabled);
    function activate(row, { scroll = true, focus = true } = {}) {
      if (active) active.el.classList.remove("is-active");
      active = row || null;
      if (!input) for (const entry of rows) entry.el.tabIndex = entry === active ? 0 : -1;
      if (!active) { input?.removeAttribute("aria-activedescendant"); return; }
      active.el.classList.add("is-active");
      if (input) input.setAttribute("aria-activedescendant", active.el.id);
      if (scroll) active.el.scrollIntoView?.({ block: "nearest" });
      if (focus && !input) active.el.focus?.({ preventScroll: true });
    }
    function move(step) {
      const enabled = pool();
      if (!enabled.length) return;
      const index = enabled.indexOf(active);
      activate(index < 0 ? (step > 0 ? enabled[0] : enabled.at(-1)) : enabled[Math.max(0, Math.min(enabled.length - 1, index + step))]);
    }
    function filter() {
      const needle = (input?.value || "").trim().toLocaleLowerCase();
      for (const row of rows) row.el.hidden = Boolean(needle) && !row.haystack.includes(needle);
      const visible = rows.filter(row => !row.el.hidden);
      if (empty) empty.hidden = visible.length > 0;
      if (!active || active.el.hidden) activate(visible.find(row => !row.option.disabled) || null, { focus: false });
    }
    function fill() {
      const hadFocus = !input && rows.some(row => row.el === doc.activeElement);
      for (const row of rows) row.el.remove();
      active = null;
      const withIcons = choices.some(option => option.icon || option.tone);
      rows = choices.map((option, index) => {
        const el = make(list, "div", "orbit-ui-menu-option");
        el.id = `${listId}-${index}`;
        el.setAttribute("role", "option");
        el.dataset.id = String(option.id);
        el.tabIndex = -1;
        el.setAttribute("aria-selected", String(sameId(option.id, current)));
        if (option.disabled) el.setAttribute("aria-disabled", "true");
        if (withIcons) {
          const slot = iconSlot(el, copyOfIcon(option.icon), "orbit-ui-menu-option-icon");
          if (option.tone) {
            slot.dataset.tone = toneOf(option.tone, "gray");
            if (!option.icon) make(slot, "span", "orbit-ui-dot").dataset.tone = toneOf(option.tone, "gray");
          }
        }
        const words = String(option.label ?? option.id);
        make(el, "span", "orbit-ui-menu-option-label", words);
        if (option.hint) make(el, "span", "orbit-ui-menu-option-hint", option.hint);
        iconSlot(el, "check", "orbit-ui-menu-option-check");
        return { el, option, words: words.toLocaleLowerCase(), haystack: [words, option.hint || "", String(option.id)].join("\n").toLocaleLowerCase() };
      });
      filter();
      const enabled = pool();
      const start = enabled.find(row => sameId(row.option.id, current));
      activate(from === "last" ? enabled.at(-1) : from === "first" ? enabled[0] : start || enabled[0] || null, { focus: false });
      if (hadFocus) (active?.el || panel).focus?.({ preventScroll: true });
    }
    function typeahead(char, stamp) {
      typed = stamp - typedAt > MENU_TYPEAHEAD_RESET_MS ? char : typed + char;
      typedAt = stamp;
      const enabled = pool();
      const index = Math.max(0, enabled.indexOf(active));
      const needle = typed.toLocaleLowerCase();
      const order = typed.length === 1 ? [...enabled.slice(index + 1), ...enabled.slice(0, index + 1)] : [...enabled.slice(index), ...enabled.slice(0, index)];
      const match = order.find(row => row.words.startsWith(needle));
      if (match) activate(match);
    }
    const rowOf = target => {
      for (let node = target; node && node !== list; node = node.parentNode) {
        const row = rows.find(entry => entry.el === node);
        if (row) return row;
      }
      return null;
    };
    const onKey = event => {
      if (event.isComposing || composing) return;
      const key = event.key;
      if (key === "ArrowDown" || key === "ArrowUp") { event.preventDefault(); move(key === "ArrowDown" ? 1 : -1); return; }
      if (key === "PageDown" || key === "PageUp") { event.preventDefault(); move(key === "PageDown" ? MENU_PAGE_OPTIONS : -MENU_PAGE_OPTIONS); return; }
      if ((key === "Home" || key === "End") && !input) {
        event.preventDefault();
        const enabled = pool();
        activate(key === "Home" ? enabled[0] : enabled.at(-1));
        return;
      }
      const stamp = Number.isFinite(event.timeStamp) ? event.timeStamp : 0;
      if (key === " " && !input && typed && stamp - typedAt <= MENU_TYPEAHEAD_RESET_MS) {
        event.preventDefault();
        typeahead(key, stamp);
        return;
      }
      if (key === "Enter" || (key === " " && !input)) {
        event.preventDefault();
        if (active) choose(active.option);
        return;
      }
      if (key === "Tab") {
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
        return;
      }
      if (!input && key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) typeahead(key, stamp);
    };
    list.addEventListener("keydown", onKey);
    list.addEventListener("mousedown", event => event.preventDefault());
    list.addEventListener("pointermove", event => {
      const row = rowOf(event.target);
      if (row && row !== active && !row.option.disabled) activate(row, { scroll: false, focus: false });
    });
    list.addEventListener("click", event => {
      const row = rowOf(event.target);
      if (row) choose(row.option);
    });
    if (input) {
      input.addEventListener("keydown", onKey);
      input.addEventListener("compositionstart", () => { composing = true; });
      input.addEventListener("compositionend", () => { composing = false; filter(); });
      input.addEventListener("input", () => { if (!composing) filter(); });
    }
    fill();
    return { fill, focusTarget: () => input || active?.el || null };
  }
  trigger.addEventListener("click", () => (isOpen() ? close() : open()));
  trigger.addEventListener("keydown", event => {
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !isOpen()) {
      event.preventDefault();
      open({ from: event.key === "ArrowUp" ? "last" : "selected" });
    }
  });
  function set(next) {
    current = next;
    render();
    if (isOpen()) menu.fill?.();
  }
  function setOptions(next) {
    choices = [...(next || [])];
    render();
    if (isOpen()) menu.fill?.();
  }
  function setDisabled(on) {
    trigger.disabled = Boolean(on);
    if (on && menu) close({ focus: false });
  }
  render();
  return {
    el: trigger, set, setOptions, setDisabled, open, get value() { return current; },
    close: () => { if (menu) close(); },
    destroy: () => { if (menu) close({ focus: false }); },
  };
}

module.exports = {
  CONTROLS_LAYER, LIVE_TIME_INTERVAL_MS, LIVE_TIME_REGISTRY_KEY, MENU_SEARCH_MIN_OPTIONS, MENU_TYPEAHEAD_RESET_MS, MENU_PAGE_OPTIONS,
  CONTROL_TONES, BANNER_TONES, MARK_TONES, FRESHNESS_STATES,
  chip, count, dot, kbd, keyText, kind, menuButton, banner, errorState, freshness, liveTime, newItemsPill, personChip, inlineMark,
  actionBar, choiceCards,
};
