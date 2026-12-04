"use strict";

const { Component, setIcon } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { createLiveEditor } = require("../../orbit-core/ui/live-editor");
const { dateField } = require("../../orbit-core/ui/date-picker");
const kit = require("../../orbit-core/collab/ui-kit");
const { renderSafeMarkdown } = require("../../orbit-core/markdown/safe-markdown");

const LONG_TOAST_MS = 10000;
const PLAIN_SYNTAX = /[*_~`[\]!<>#|\\$&^=%]|https?:|mailto:|obsidian:|www\./i;
const PLAIN_BLOCK = /^ {4,}|\t|^ {0,3}(?:[-+](?:[ \t]|$)|-(?:[ \t]*-){2,}[ \t]*$|\d+[.)](?:[ \t]|$))/;
let uid = 0;

function element(parent, tag, text, className, attrs) {
  const node = parent.ownerDocument.createElement(tag);
  if (text !== undefined) node.textContent = String(text);
  if (className) node.className = className;
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined) continue;
      if (k === "data") Object.assign(node.dataset, v);
      else if (k === "on") for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
      else if (k === "role" || k === "inert" || k.startsWith("aria-")) node.setAttribute(k, String(v));
      else node[k] = v;
    }
  }
  parent.appendChild(node);
  return node;
}

const el = (parent, tag, cls, text, attrs) => element(parent, tag, text, cls, attrs);

function button(parent, text, action, className) {
  return element(parent, "button", t(text), className, { type: "button", on: { click: action } });
}

function kitButton(parent, label, action, { icon = "", mods = [], actionName = "", hidden = false, title = "", cls = "" } = {}) {
  const size = mods.find(m => m === "small" || m === "large");
  const node = kit.button(parent, { label: t(label), icon: icon || undefined, size, variant: mods.filter(m => m !== size && m !== "flush").join(" "), onClick: action || undefined });
  if (mods.includes("flush")) node.classList.add("mod-flush");
  if (cls) node.classList.add(...cls.split(/\s+/));
  node.labelEl = node.querySelector(".orbit-ui-btn-label");
  if (!node.labelEl) { node.classList.remove("mod-icon"); node.labelEl = element(node, "span", undefined, "orbit-ui-btn-label"); }
  if (icon) node.dataset.icon = icon;
  if (actionName) node.dataset.action = actionName;
  if (hidden) node.hidden = true;
  if (title) node.title = t(title);
  return node;
}

const setLabel = (node, text) => { (node.labelEl || node).textContent = text; };

function setButtonIcon(node, icon) {
  if (node.dataset.icon === icon || typeof setIcon !== "function") return;
  const holder = node.ownerDocument.createElement("span");
  setIcon(holder, icon);
  const svg = holder.querySelector("svg");
  if (!svg) return;
  svg.setAttribute("aria-hidden", "true");
  const old = [...node.children].find(c => c.tagName?.toLowerCase() === "svg");
  if (old) old.replaceWith(svg); else node.insertBefore(svg, node.firstChild);
  node.dataset.icon = icon;
}

function chip(parent, text, tone = "gray", className = "") {
  return element(parent, "span", text, `orbit-ui-chip${className ? ` ${className}` : ""}`, { data: { tone } });
}

function field(parent, title, description, tag = "input", attrs) {
  const label = el(parent, "label", "orbit-ui-field");
  el(label, "span", "orbit-ui-field-label", t(title));
  const control = element(label, tag, undefined, tag === "select" ? "dropdown" : undefined, attrs);
  if (description) el(label, "span", "orbit-ui-field-help", t(description));
  return control;
}

function fieldBlock(parent, title, build, description = "") {
  const wrap = el(parent, "div", "orbit-ui-field");
  el(wrap, "span", "orbit-ui-field-label", t(title));
  const control = build(wrap);
  if (description) el(wrap, "span", "orbit-ui-field-help", t(description));
  return control;
}

function advancedSection(parent, title = "More") {
  const section = el(parent, "details", "orbit-ui-section orbit-decisions-advanced");
  el(el(section, "summary", "orbit-ui-section-header"), "span", "orbit-ui-section-title", t(title));
  return section;
}

const option = (select, value, label) => element(select, "option", label, undefined, { value });
const checkbox = (parent, text, checked = false, attrs) => {
  const label = el(parent, "label", "od-chk");
  const input = element(label, "input", undefined, undefined, { type: "checkbox", checked, ...attrs });
  element(label, "span", t(text));
  return input;
};
const sectionHeader = (parent, title) => {
  const head = el(parent, "div", "orbit-decisions-section-header od-flex");
  el(head, "h3", "orbit-ui-modal-section-title", t(title));
  return head;
};

function memoRender(host, prop, target, key, fn, { markdown = false } = {}) {
  if (host[prop] === key) return false;
  host[prop] = key;
  if (markdown) clearMarkdown(host, target);
  target.replaceChildren();
  fn(target);
  return true;
}

function liveField(app, owner, parent, options = {}) {
  const editor = createLiveEditor(app, parent, { owner, component: owner, maxHeight: "320px", minHeight: "4.5em", ...options });
  return {
    editor, el: editor.el, focus: () => editor.focus(), contains: n => Boolean(n && editor.el.contains(n)),
    get value() { return editor.getValue(); }, set value(v) { if (editor.getValue() !== String(v ?? "")) editor.setValue(String(v ?? "")); },
    get disabled() { return editor.disabled; }, set disabled(v) { editor.disabled = v; },
  };
}

function lazyField(create) {
  let inner = null;
  let value = "";
  let disabled = false;
  const lazy = {
    get created() { return inner !== null; },
    get editor() { return inner?.editor || null; },
    get el() { return inner?.el || null; },
    get value() { return inner ? inner.value : value; },
    set value(v) {
      if (inner) inner.value = v;
      else value = String(v ?? "");
    },
    get disabled() { return inner ? inner.disabled : disabled; },
    set disabled(v) {
      if (inner) inner.disabled = v;
      else disabled = Boolean(v);
    },
    materialize() {
      if (!inner) {
        inner = create(value);
        inner.disabled = disabled;
      }
      return inner;
    },
    focus() { lazy.materialize().focus(); },
    contains: n => Boolean(inner?.contains(n)),
  };
  return lazy;
}

function mountMarkdownEditor(app, owner, parent, { field: fieldName, placeholder, minHeight, sourcePath, onChange, onSubmit, onEscape } = {}) {
  const slot = element(parent, "div");
  return lazyField(value => {
    const f = liveField(app, owner, slot, { value, sourcePath, placeholder: t(placeholder), ...(minHeight ? { minHeight } : {}), onChange, onSubmit, onEscape });
    if (fieldName) f.el.dataset.field = fieldName;
    return f;
  });
}

function mountDiscussion(host, { force = false, missingText = "", extra = {} } = {}) {
  if (!host.discussionEl) return;
  const api = require("./providers").commentsApi(host.plugin.app);
  if (!force && api === host.discussionApi) return;
  host.discussionCleanup?.();
  host.discussionCleanup = null;
  host.discussionEl.replaceChildren();
  host.discussionApi = api;
  if (!api) { if (missingText) el(host.discussionEl, "p", "od-note", t(missingText)); return; }
  host.discussionCleanup = api.renderDiscussion(host.discussionEl, {
    app: host.plugin.app, owner: host, topicKind: "decision", topicId: host.id,
    sourcePath: host.sourcePath, drafts: host.discussionDrafts, notify: () => host.refreshSoon?.(), ...extra,
  });
  if (host.discussionCleanup?.toggle && host.headerActions) host.headerActions.appendChild(host.discussionCleanup.toggle);
}

function renderOutcomeCard(owner, target, decision, { app, sourcePath = "", selected = "", explained = false, counts = [], breaker = "", api = null } = {}) {
  const head = el(target, "div", "od-head od-flex");
  if (typeof setIcon === "function") setIcon(el(head, "span", "od-ico"), "check-circle-2");
  element(head, "strong", t("Outcome"));
  if (breaker) el(head, "span", "od-sub", t("{name} broke the tie", { name: personName(api, breaker) }));
  if (selected) {
    renderMarkdown(owner, el(target, "div", "od-olbl"), selected, app, sourcePath);
    if (explained) renderMarkdown(owner, el(target, "div", "od-orat"), decision.values.rationale, app, sourcePath);
  } else if (counts.length) {
    el(head, "span", "od-sub", t("Multiple choices · final counts"));
    const list = el(target, "ol", "od-rc od-col");
    for (const [label, count] of counts) {
      const row = el(list, "li", "od-flex");
      renderMarkdown(owner, el(row, "div", "od-rl"), label, app, sourcePath);
      el(row, "span", "od-note", t(count === 1 ? "1 vote" : "{count} votes", { count }));
    }
  }
}

function busy(control, task, { onSlow = null } = {}) {
  const { runBusy } = require("../../orbit-core/ui/loading"), { LOAD_TIMEOUT_CODE } = require("../../orbit-core/ui/load-state");
  let running = null;
  return runBusy(control, () => (running = task())).catch(err => {
    if (err?.code !== LOAD_TIMEOUT_CODE) throw err;
    if (!onSlow) throw new Error("Loading took too long.");
    onSlow();
    return running;
  });
}

const uniqueId = prefix => `${prefix}-${++uid}`;

function iconButton(parent, icon, label, action, className = "") {
  const node = kit.iconButton(parent, { icon, label: t(label), size: "small", onClick: e => { e?.stopPropagation?.(); action(e); } });
  if (className) node.classList.add(...className.split(/\s+/));
  return node;
}

const feedbackLine = parent => el(parent, "p", "orbit-decisions-feedback od-sub", "", { role: "status", hidden: true });

function report(node, message, kind = "success") {
  if (!node) return;
  clearTimeout(node.orbitTimer);
  node.orbitTimer = null;
  node.textContent = message || "";
  node.hidden = !message;
  node.dataset.kind = kind;
  if (!message || kind === "error" || node.isConnected === false) return;
  node.orbitTimer = setTimeout(() => { node.orbitTimer = null; node.textContent = ""; node.hidden = true; }, 6000);
  node.orbitTimer?.unref?.();
}

function clearReports(root) {
  for (const n of root?.querySelectorAll?.(".orbit-decisions-feedback") || []) {
    clearTimeout(n.orbitTimer);
    n.orbitTimer = null;
  }
}
const personName = (api, login) => { if (!login) return t("Unknown"); try { return api?.getMembers?.().find(m => m.id === login)?.label || login; } catch { return login; } };
const membersKey = api => { try { return (api?.getMembers?.() || []).map(m => `${m.id}:${m.label || ""}`).join("|"); } catch { return ""; } };
function person(parent, api, login) {
  const n = el(parent, "span", "od-psn");
  api?.renderPerson?.(n, login);
  el(n, "span", "od-trim", personName(api, login));
  return n;
}
const namesOf = (api, logins, limit = 3) => { const names = logins.slice(0, limit).map(l => personName(api, l)).join(t(", ")); return logins.length > limit ? t("{names} and {count} more", { names, count: logins.length - limit }) : names; };

function sentence(parent, template, key, node, values = {}) {
  const [before, after = ""] = t(template, { ...values, [key]: "\u0000" }).split("\u0000");
  if (before) element(parent, "span", before);
  parent.appendChild(node);
  if (after) element(parent, "span", after);
}

function undoToast(target, { text, onUndo, undoName = "", owner = null } = {}) {
  const entry = require("../../orbit-core/ui/overlay").toast(target, { text, owner, timeoutMs: LONG_TOAST_MS, action: { label: t("Undo"), onClick: onUndo } });
  const undo = entry.el.querySelector("[data-action=\"toast-action\"]");
  if (undo) { undo.classList.add("orbit-decisions-undo"); if (undoName) undo.setAttribute("aria-label", undoName); }
  return entry;
}

function clearMarkdown(owner, parent) {
  if (!owner?.markdownViews) return;
  for (const [target, entry] of owner.markdownViews) {
    if (target === parent || parent.contains(target)) { if (entry.component) owner.removeChild(entry.component); owner.markdownViews.delete(target); }
  }
}

function plainParagraphs(source) {
  if (!source.trim()) return [];
  if (PLAIN_SYNTAX.test(source)) return null;
  const parts = source.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, "").split(/\n(?:[ \t]*\n)+/);
  return parts.some(p => p.includes("\n") || PLAIN_BLOCK.test(p)) ? null : parts.map(p => p.trim());
}

function renderMarkdown(owner, parent, text, app, sourcePath = "") {
  const source = String(text || "");
  owner.markdownViews ||= new Map();
  const prev = owner.markdownViews.get(parent);
  if (prev?.source === source && prev.sourcePath === sourcePath) return;
  clearMarkdown(owner, parent);
  parent.replaceChildren();
  const paragraphs = plainParagraphs(source);
  if (paragraphs) {
    const plain = el(parent, "div", "orbit-ui-markdown od-md");
    for (const p of paragraphs) element(plain, "p", p);
    owner.markdownViews.set(parent, { component: null, source, sourcePath });
    return;
  }
  const component = new Component(), entry = { component, source, sourcePath };
  owner.addChild(component);
  owner.markdownViews.set(parent, entry);
  const target = el(parent, "div", "orbit-ui-markdown od-md"), scratch = parent.ownerDocument.createElement("div");
  const current = () => owner.markdownViews.get(parent) === entry;
  renderSafeMarkdown(app, source, scratch, sourcePath, component, { policy: "strict" }).then(() => {
    if (!current()) return;
    while (scratch.firstChild) target.appendChild(scratch.firstChild);
    if (!target.firstChild && scratch.textContent) target.textContent = scratch.textContent;
  }).catch(() => { if (current()) target.textContent = source; });
}

function buildOptionEditor(parent, { sortable = false, presets = null, onPreset = null, onInput = null, onSync = null } = {}) {
  const section = el(parent, "div", "orbit-ui-field orbit-decisions-option-editor od-col");
  const head = el(section, "div", "orbit-decisions-section-header od-flex");
  el(head, "span", "orbit-ui-field-label", t("Options"));
  if (sortable) el(head, "span", "od-sub od-auto", t("Drag to reorder, or press Alt+↑/↓"));
  else if (presets) {
    el(head, "span", "orbit-ui-spacer");
    const box = el(head, "div", "od-flex");
    for (const [name, label] of presets) kitButton(box, label, () => onPreset?.(name), { mods: ["quiet", "small"] });
  }
  const list = el(section, "div", `od-orows od-col${sortable ? " is-sortable" : ""}`, undefined, { data: { field: "options" } });
  const rows = [];
  let dragging = null, addButton = null;
  const sync = (multiple = false) => {
    const shown = [...list.children];
    if (shown.length !== rows.length || rows.some((e, i) => shown[i] !== e.row)) for (const e of rows) list.appendChild(e.row);
    list.classList.toggle("is-multiple", Boolean(multiple));
    rows.forEach((e, i) => {
      e.input.placeholder = t("Option {number}", { number: i + 1 });
      e.input.setAttribute("aria-label", e.input.placeholder);
      e.remove.disabled = rows.length <= 2;
    });
    if (addButton) addButton.disabled = rows.length >= 20;
    onSync?.();
  };
  const removeRow = entry => {
    if (rows.length <= 2) return;
    onInput?.();
    const idx = rows.indexOf(entry);
    rows.splice(idx, 1);
    entry.row.remove();
    sync(list.classList.contains("is-multiple"));
    rows[Math.max(0, idx - 1)]?.input.focus();
  };
  const moveRow = (entry, step) => {
    const idx = rows.indexOf(entry), next = idx + step;
    if (idx < 0 || next < 0 || next >= rows.length) return;
    rows.splice(idx, 1);
    rows.splice(next, 0, entry);
    sync(list.classList.contains("is-multiple"));
    entry.input.focus();
  };
  const addRow = (label = "", id = "", after = null) => {
    if (rows.length >= 20) return null;
    const row = el(list, "div", "orbit-decisions-option-row");
    if (sortable) {
      const grip = el(row, "span", "od-drag", undefined, { "aria-hidden": "true", title: t("Drag to reorder"), on: {
        pointerdown: () => {
          row.draggable = true;
          const win = row.ownerDocument?.defaultView || globalThis;
          const reset = () => { row.draggable = false; win.removeEventListener?.("pointerup", reset); win.removeEventListener?.("pointercancel", reset); };
          win.addEventListener?.("pointerup", reset, { once: true });
          win.addEventListener?.("pointercancel", reset, { once: true });
        },
      } });
      if (typeof setIcon === "function") setIcon(grip, "grip-vertical");
    }
    el(row, "span", "od-mark");
    const input = element(row, "input", undefined, undefined, { type: "text", value: label, on: {
      input: () => onInput?.(),
      keydown: e => {
        if (e.isComposing) return;
        if (sortable && e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); moveRow(entry, e.key === "ArrowUp" ? -1 : 1); }
        else if (e.key === "Enter" && !(e.metaKey || e.ctrlKey)) { e.preventDefault(); addRow("", "", entry)?.input.focus(); }
        else if (e.key === "Backspace" && !input.value && rows.length > 2) { e.preventDefault(); removeRow(entry); }
      },
    } });
    const entry = { id, row, input, remove: iconButton(row, "x", "Remove option", () => removeRow(entry)) };
    entry.remove.tabIndex = -1;
    if (sortable) {
      row.addEventListener("dragstart", e => {
        dragging = entry;
        row.classList.add("is-dragging");
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", input.value);
        }
      });
      row.addEventListener("dragend", () => {
        row.draggable = false;
        row.classList.remove("is-dragging");
        dragging = null;
        for (const r of rows) delete r.row.dataset.drop;
      });
      row.addEventListener("dragover", e => {
        if (!dragging || dragging === entry) return;
        e.preventDefault();
        const b = row.getBoundingClientRect?.();
        row.dataset.drop = b && e.clientY > b.top + b.height / 2 ? "after" : "before";
      });
      row.addEventListener("dragleave", () => { delete row.dataset.drop; });
      row.addEventListener("drop", e => {
        e.preventDefault();
        const moving = dragging;
        const place = row.dataset.drop;
        delete row.dataset.drop;
        if (!moving || moving === entry) return;
        rows.splice(rows.indexOf(moving), 1);
        rows.splice(rows.indexOf(entry) + (place === "after" ? 1 : 0), 0, moving);
        sync(list.classList.contains("is-multiple"));
        moving.input.focus();
      });
    }
    rows.splice(after ? rows.indexOf(after) + 1 : rows.length, 0, entry);
    sync(list.classList.contains("is-multiple"));
    return entry;
  };
  addButton = kitButton(section, "Add option", () => { onInput?.(); addRow("", "")?.input.focus(); }, { icon: "plus", mods: ["quiet", "small", "flush"] });
  const setRows = items => { list.replaceChildren(); rows.length = 0; for (const item of items.length ? items : ["", ""]) addRow(typeof item === "string" ? item : item.label, typeof item === "string" ? "" : item.id || ""); };
  return { section, list, rows, addButton, addRow, setRows, sync };
}

function buildRuleFields(grid, { app, mode = "single", closesAt = "", deadlineHelp = "", quorum = 1, eligible = [], onChange = null, onMode = null } = {}) {
  const { localDate, localTime } = require("./vote-view"), { provider, canPickMembers } = require("./providers");
  const modeInput = field(grid, "Voting mode", undefined, "select", { data: { field: "mode" }, on: { change: () => { onMode?.(); onChange?.(); } } });
  option(modeInput, "single", t("Single choice"));
  option(modeInput, "multiple", t("Multiple choices"));
  modeInput.value = mode === "multiple" ? "multiple" : "single";
  let timeInput, deadlineInput;
  fieldBlock(grid, "Deadline", w => {
    const when = el(w, "div", "orbit-decisions-deadline-row");
    deadlineInput = dateField(when, { value: localDate(closesAt), placeholder: t("No deadline"), label: t("Deadline"), onChange: () => { timeInput.disabled = !deadlineInput.value; onChange?.(); } });
    deadlineInput.dataset.field = "deadline";
    timeInput = el(when, "input", "od-time", undefined, { type: "time", value: localTime(closesAt) || "23:59", disabled: !deadlineInput.value, "aria-label": t("Time"), data: { field: "time" }, on: { change: () => onChange?.() } });
    return when;
  }, deadlineHelp);
  const quorumInput = field(grid, "Quorum", "Minimum counted voters before the vote can end. Zero means no minimum.", "input", { type: "number", min: "0", step: "1", value: String(Number.isSafeInteger(quorum) ? quorum : 1), data: { field: "quorum" }, on: { input: () => onChange?.() } });
  const state = { eligible: [...eligible] }, voters = el(grid, "div", "orbit-ui-field is-wide");
  el(voters, "span", "orbit-ui-field-label", t("Eligible voters"));
  const people = el(voters, "div", "orbit-decisions-voter-picker od-flex", undefined, { data: { field: "voters" } });
  const renderVoters = () => {
    people.replaceChildren();
    const api = provider(app);
    for (const login of state.eligible) person(people, api, login);
    if (!state.eligible.length) el(people, "span", "od-note", t("All identified members can vote"));
    const btn = kitButton(people, state.eligible.length ? "Change" : "Choose voters", () => api?.pickMembers?.(state.eligible, sel => { state.eligible = [...new Set(sel)]; renderVoters(); onChange?.(); }), { icon: "users", mods: ["small"] });
    if (!canPickMembers(api)) { btn.disabled = true; btn.title = t("Enable Orbit Identity with API v1, then refresh this decision."); }
  };
  renderVoters();
  return { modeInput, deadlineInput, timeInput, quorumInput, people, state };
}

module.exports = {
  LONG_TOAST_MS, el, element, button, kitButton, setLabel, setButtonIcon, chip, field, fieldBlock, advancedSection, option, checkbox,
  sectionHeader, memoRender, liveField, lazyField, mountMarkdownEditor, mountDiscussion, renderOutcomeCard, busy, uniqueId, iconButton,
  feedbackLine, report, clearReports, personName, person, membersKey, namesOf, sentence, undoToast, clearMarkdown, renderMarkdown,
  buildOptionEditor, buildRuleFields,
};
