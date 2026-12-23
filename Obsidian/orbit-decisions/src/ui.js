"use strict";

const { Component } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { createLiveEditor } = require("../../orbit-core/ui/live-editor");
const { dateField } = require("../../orbit-core/ui/date-picker");
const { composingKey } = require("../../orbit-core/ui/composition");
const { chip: kitChip, banner: kitBanner } = require("../../orbit-core/ui/controls");
const { pickTasks, chipList, taskItem } = require("../../orbit-core/collab/pickers");
const kit = require("../../orbit-core/collab/ui-kit");
const { renderSafeMarkdown, splitPlainTextParagraphs } = require("../../orbit-core/markdown/safe-markdown");
const { provider, canPickMembers, commentsApi, personName, NO_IDENTITY } = require("./providers");

const LONG_TOAST_MS = 10000;
const MOD_MAP = { p: "primary", q: "quiet", l: "link", d: "danger" };
let uid = 0;

function element(parent, tag, text, cls, attrs) {
  const node = parent.ownerDocument.createElement(tag);
  if (text !== undefined) node.textContent = String(text);
  if (cls) node.className = cls;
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

const el = (p, tag, cls, text, attrs) => element(p, tag, text, cls, attrs);
const button = (p, text, fn, cls) => element(p, "button", t(text), cls, { type: "button", on: { click: fn } });
const ico = (p, name, cls = "od-ico", attrs) => { const s = el(p, "span", cls, undefined, attrs); kit.fillIcon(s, name); return s; };
const spacer = p => el(p, "span", "orbit-ui-spacer");
const heading = (p, key) => el(p, "h3", "orbit-ui-modal-section-title", t(key));
const help = (p, key, cls = "orbit-ui-field-help") => el(p, "p", cls, t(key));
const option = (sel, value, label) => el(sel, "option", undefined, label, { value });
const setLabel = (node, text) => { (node.labelEl || node).textContent = text; };
const uniqueId = prefix => `${prefix}-${++uid}`;
const feedbackLine = p => el(p, "p", "orbit-decisions-feedback od-sub", "", { role: "status", hidden: true });
const chip = (p, text, tone = "gray", cls = "") => {
  const n = kitChip(p, { text, tone });
  if (cls) n.classList.add(...cls.split(/\s+/));
  return n;
};
const setChip = (n, text, tone, hide = false) => {
  n.hidden = hide;
  if (!hide) { (n.querySelector(".orbit-ui-chip-label") || n).textContent = text; n.dataset.tone = tone; }
};
const banner = (p, { cls = "", hidden = false, ...opts } = {}) => {
  const b = kitBanner(p, opts);
  if (cls) b.el.classList.add(...cls.split(/\s+/));
  if (hidden) b.el.hidden = true;
  return b;
};

function kb(p, label, fn, mods = "", icon = "", actionName = "", { hidden = false, title = "", cls = "" } = {}) {
  const variant = [...mods].map(c => MOD_MAP[c]).filter(Boolean).join(" ");
  const node = kit.button(p, {
    label: t(label), icon: icon || undefined, size: mods.includes("s") ? "small" : undefined,
    variant, onClick: fn || undefined,
  });
  if (mods.includes("f")) node.classList.add("mod-flush");
  if (cls) node.classList.add(...cls.split(/\s+/));
  node.labelEl = node.querySelector(".orbit-ui-btn-label");
  if (!node.labelEl) { node.classList.remove("mod-icon"); node.labelEl = el(node, "span", "orbit-ui-btn-label"); }
  if (icon) node.dataset.icon = icon;
  if (actionName) node.dataset.action = actionName;
  if (hidden) node.hidden = true;
  if (title) node.title = t(title);
  return node;
}

function setButtonIcon(node, icon) {
  if (node.dataset.icon === icon) return;
  const h = node.ownerDocument.createElement("span");
  if (!kit.fillIcon(h, icon)) return;
  const svg = h.querySelector("svg");
  if (!svg) return;
  svg.setAttribute("aria-hidden", "true");
  const old = [...node.children].find(c => c.tagName?.toLowerCase() === "svg");
  if (old) old.replaceWith(svg); else node.insertBefore(svg, node.firstChild);
  node.dataset.icon = icon;
}

function fieldWrap(p, tag, title, build, desc = "") {
  const w = el(p, tag, "orbit-ui-field");
  el(w, "span", "orbit-ui-field-label", t(title));
  const c = build(w);
  if (desc) el(w, "span", "orbit-ui-field-help", t(desc));
  return c;
}

const field = (p, title, desc, tag = "input", attrs) => fieldWrap(p, "label", title, w => el(w, tag, tag === "select" ? "dropdown" : "", undefined, attrs), desc);
const fieldBlock = (p, title, build, desc = "") => fieldWrap(p, "div", title, build, desc);

function selectField(p, title, items, value, attrs) {
  const sel = field(p, title, undefined, "select", attrs);
  for (const [k, s] of items) option(sel, k, t(s));
  if (value !== undefined) sel.value = value;
  return sel;
}

function advancedSection(p, title = "More") {
  const sec = el(p, "details", "orbit-ui-section orbit-decisions-advanced");
  el(el(sec, "summary", "orbit-ui-section-header"), "span", "orbit-ui-section-title", t(title));
  return sec;
}

function checkbox(p, text, checked = false, attrs) {
  const label = el(p, "label", "od-chk");
  const input = el(label, "input", "", undefined, { type: "checkbox", checked, ...attrs });
  el(label, "span", "", t(text));
  return input;
}

const titleField = (p, opts) => el(p, "input", "od-tin", undefined, {
  type: "text", placeholder: t("What needs to be decided?"), "aria-label": t("Question"), data: { field: "title" }, ...opts,
});
const otherCheckbox = (p, checked, onChange) => checkbox(p, "Allow Other with a written answer", checked, {
  data: { field: "other" }, on: { change: onChange },
});

function sectionHeader(p, title) {
  const head = el(p, "div", "orbit-decisions-section-header od-flex");
  heading(head, title);
  return head;
}

function memo(host, name, box, show, deps, fn, md = false) {
  box.hidden = !show;
  const key = show ? JSON.stringify([deps, language()]) : "", store = host._m ||= {};
  if (store[name] === key) return;
  store[name] = key;
  if (md) clearMarkdown(host, box);
  box.replaceChildren();
  if (show) fn(box);
}

function mountMarkdownEditor(app, owner, p, { field: name, placeholder, minHeight, sourcePath, onChange, onSubmit, onEscape } = {}) {
  const slot = el(p, "div");
  let ed = null, value = "", disabled = false;
  const api = {
    get created() { return ed !== null; },
    get editor() { return ed; },
    get el() { return ed?.el || null; },
    get value() { return ed ? ed.getValue() : value; },
    set value(v) { const s = String(v ?? ""); if (ed) { if (ed.getValue() !== s) ed.setValue(s); } else value = s; },
    get disabled() { return ed ? ed.disabled : disabled; },
    set disabled(v) { disabled = !!v; if (ed) ed.disabled = disabled; },
    materialize() {
      if (!ed) {
        ed = createLiveEditor(app, slot, {
          owner, component: owner, maxHeight: "320px", minHeight: minHeight || "4.5em",
          value, sourcePath, placeholder: t(placeholder), onChange, onSubmit, onEscape,
        });
        if (name) ed.el.dataset.field = name;
        ed.disabled = disabled;
      }
      return api;
    },
    focus() { api.materialize(); ed.focus(); },
    contains: n => !!n && !!ed?.el.contains(n),
  };
  return api;
}

function mountDiscussion(host, { force = false, missingText = "", extra = {} } = {}) {
  if (!host.discussionEl) return;
  const api = commentsApi(host.plugin.app);
  if (!force && api === host.discussionApi) return;
  host.discussionCleanup?.();
  host.discussionCleanup = null;
  host.discussionEl.replaceChildren();
  host.discussionApi = api;
  if (!api) { if (missingText) el(host.discussionEl, "p", "od-note", t(missingText)); return; }
  host.discussionCleanup = api.renderDiscussion(host.discussionEl, {
    app: host.plugin.app, owner: host, topicKind: "decision", topicId: host.id,
    sourcePath: host.sourcePath, drafts: host.plugin.commentDrafts, notify: () => host.refreshSoon?.(), ...extra,
  });
  if (host.discussionCleanup?.toggle && host.headerActions) host.headerActions.appendChild(host.discussionCleanup.toggle);
}

function renderOutcomeCard(owner, target, d, { app, sourcePath = "", selected = "", explained = false, counts = [], breaker = "", api = null } = {}) {
  const head = el(target, "div", "od-head od-flex");
  ico(head, "check-circle-2");
  el(head, "strong", "", t("Outcome"));
  if (breaker) el(head, "span", "od-sub", t("{name} broke the tie", { name: personName(api, breaker) }));
  if (selected) {
    renderMarkdown(owner, el(target, "div", "od-olbl"), selected, app, sourcePath);
    if (explained) renderMarkdown(owner, el(target, "div", "od-orat"), d.values.rationale, app, sourcePath);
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
  let run = null;
  return runBusy(control, () => (run = task())).catch(err => {
    if (err?.code !== LOAD_TIMEOUT_CODE || !onSlow) throw err;
    onSlow();
    return run;
  });
}

function iconButton(p, icon, label, fn, cls = "") {
  const n = kit.iconButton(p, { icon, label: t(label), size: "small", onClick: e => { e?.stopPropagation?.(); fn(e); } });
  if (cls) n.classList.add(...cls.split(/\s+/));
  return n;
}

function report(node, message, kind = "success") {
  if (!node) return;
  clearTimeout(node.orbitTimer);
  node.orbitTimer = null;
  Object.assign(node, { textContent: message || "", hidden: !message });
  node.dataset.kind = kind;
  if (!message || kind === "error" || node.isConnected === false) return;
  node.orbitTimer = setTimeout(() => { node.orbitTimer = null; node.textContent = ""; node.hidden = true; }, 6000);
  node.orbitTimer?.unref?.();
}

function clearReports(root) {
  for (const n of root?.querySelectorAll?.(".orbit-decisions-feedback") || []) { clearTimeout(n.orbitTimer); n.orbitTimer = null; }
}

const membersKey = api => { try { return (api?.getMembers?.() || []).map(m => `${m.id}:${m.label || ""}`).join("|"); } catch { return ""; } };
function person(p, api, login) { const n = el(p, "span", "od-psn"); api?.renderPerson?.(n, login); el(n, "span", "od-trim", personName(api, login)); return n; }
const namesOf = (api, logins, limit = 3) => {
  const names = logins.slice(0, limit).map(l => personName(api, l)).join(t(", "));
  return logins.length > limit ? t("{names} and {count} more", { names, count: logins.length - limit }) : names;
};

function sentence(p, template, key, node, values = {}) {
  const [before, after = ""] = t(template, { ...values, [key]: "\u0000" }).split("\u0000");
  if (before) el(p, "span", "", before);
  p.appendChild(node);
  if (after) el(p, "span", "", after);
}

const showToast = (opts, target) => require("../../orbit-core/ui/overlay").toast(target || globalThis.activeDocument || globalThis.document, opts);

function undoToast(target, { text, onUndo, undoName = "", owner = null } = {}) {
  const entry = showToast({ text, owner, timeoutMs: LONG_TOAST_MS, action: { label: t("Undo"), onClick: onUndo } }, target);
  const undo = entry.el.querySelector("[data-action=\"toast-action\"]");
  if (undo) { undo.classList.add("orbit-decisions-undo"); if (undoName) undo.setAttribute("aria-label", undoName); }
  return entry;
}

function clearMarkdown(owner, p) {
  if (!owner?.markdownViews) return;
  for (const [target, entry] of owner.markdownViews) {
    if (target === p || p.contains(target)) { if (entry.component) owner.removeChild(entry.component); owner.markdownViews.delete(target); }
  }
}

function renderMarkdown(owner, p, text, app, sourcePath = "") {
  const source = String(text || "");
  owner.markdownViews ||= new Map();
  const prev = owner.markdownViews.get(p);
  if (prev?.source === source && prev.sourcePath === sourcePath) return;
  clearMarkdown(owner, p);
  p.replaceChildren();
  const paras = !source.trim() ? [] : splitPlainTextParagraphs(source);
  if (paras) {
    const plain = el(p, "div", "orbit-ui-markdown od-md");
    for (const s of paras) el(plain, "p", "", s);
    owner.markdownViews.set(p, { component: null, source, sourcePath });
    return;
  }
  const component = new Component(), entry = { component, source, sourcePath };
  owner.addChild(component);
  owner.markdownViews.set(p, entry);
  const target = el(p, "div", "orbit-ui-markdown od-md"), scratch = p.ownerDocument.createElement("div");
  const cur = () => owner.markdownViews.get(p) === entry;
  renderSafeMarkdown(app, source, scratch, sourcePath, component, { policy: "strict", ensureStyles: require("../../orbit-core/ui/kit-styles-runtime").ensureKitStyles }).then(() => {
    if (!cur()) return;
    while (scratch.firstChild) target.appendChild(scratch.firstChild);
    if (!target.firstChild && scratch.textContent) target.textContent = scratch.textContent;
  }).catch(() => { if (cur()) target.textContent = source; });
}

function taskChooser(app, box, { taskId = "", locked = false, choose, open = null }) {
  box.replaceChildren();
  const api = provider(app), linked = taskId ? api?.get("task", taskId) : null;
  if (taskId) {
    chipList(box, {
      items: [{ id: taskId, label: linked ? taskItem(linked).title : t("Linked task unavailable"), icon: "list-checks", onOpen: linked && open ? () => open(taskId) : null }],
      disabled: locked, onRemove: () => choose(""),
    });
  }
  if (locked) { if (!taskId) el(box, "span", "od-fact", t("None")); return; }
  const btn = kb(box, taskId ? "Change" : "Link task", () => pickTasks(app, {
    tasks: (api?.list("task") || []).filter(item => !Object.keys(item?.conflicts || {}).length),
    selected: taskId ? [taskId] : [], title: t("Linked task"), onApply: choose,
  }), "qs", taskId ? "" : "list-checks");
  if (!api) { btn.disabled = true; btn.title = t(NO_IDENTITY); }
}

function buildOptionEditor(p, { sortable = false, presets = null, onPreset = null, onInput = null, onSync = null } = {}) {
  const sec = el(p, "div", "orbit-ui-field orbit-decisions-option-editor od-col");
  const head = el(sec, "div", "orbit-decisions-section-header od-flex");
  el(head, "span", "orbit-ui-field-label", t("Options"));
  if (sortable) el(head, "span", "od-sub od-auto", t("Drag to reorder, or press Alt+↑/↓"));
  else if (presets) { spacer(head); const box = el(head, "div", "od-flex"); for (const [k, l] of presets) kb(box, l, () => onPreset?.(k), "qs"); }
  const list = el(sec, "div", `od-orows od-col${sortable ? " is-sortable" : ""}`, undefined, { data: { field: "options" } });
  const rows = [];
  let dragging = null, addButton = null;
  const sync = (multiple = list.classList.contains("is-multiple")) => {
    const shown = [...list.children];
    if (shown.length !== rows.length || rows.some((e, i) => shown[i] !== e.row)) for (const e of rows) list.appendChild(e.row);
    list.classList.toggle("is-multiple", !!multiple);
    rows.forEach((e, i) => {
      e.input.placeholder = t("Option {number}", { number: i + 1 });
      e.input.setAttribute("aria-label", e.input.placeholder);
      e.remove.disabled = rows.length <= 2;
    });
    if (addButton) addButton.disabled = rows.length >= 20;
    onSync?.();
  };
  const reorder = (entry, to) => {
    const i = rows.indexOf(entry);
    if (i < 0 || to < 0 || to >= rows.length) return;
    rows.splice(i, 1);
    rows.splice(to, 0, entry);
    sync();
    entry.input.focus();
  };
  const removeRow = entry => {
    if (rows.length <= 2) return;
    onInput?.();
    const i = rows.indexOf(entry);
    rows.splice(i, 1);
    entry.row.remove();
    sync();
    rows[Math.max(0, i - 1)]?.input.focus();
  };
  const addRow = (label = "", id = "", after = null) => {
    if (rows.length >= 20) return null;
    const row = el(list, "div", "orbit-decisions-option-row");
    if (sortable) {
      ico(row, "grip-vertical", "od-drag", { "aria-hidden": "true", title: t("Drag to reorder"), on: { pointerdown: () => {
        row.draggable = true;
        const win = row.ownerDocument?.defaultView || globalThis;
        const off = () => { row.draggable = false; for (const ev of ["pointerup", "pointercancel"]) win.removeEventListener?.(ev, off); };
        for (const ev of ["pointerup", "pointercancel"]) win.addEventListener?.(ev, off, { once: true });
      } } });
    }
    el(row, "span", "od-mark");
    const input = el(row, "input", "", undefined, { type: "text", value: label, on: {
      input: () => onInput?.(),
      keydown: e => {
        if (composingKey(e)) return;
        if (sortable && e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
          e.preventDefault();
          reorder(entry, rows.indexOf(entry) + (e.key === "ArrowUp" ? -1 : 1));
        } else if (e.key === "Enter" && !(e.metaKey || e.ctrlKey)) { e.preventDefault(); addRow("", "", entry)?.input.focus(); }
        else if (e.key === "Backspace" && !input.value && rows.length > 2) { e.preventDefault(); removeRow(entry); }
      },
    } });
    const entry = { id, row, input, remove: iconButton(row, "x", "Remove option", () => removeRow(entry)) };
    entry.remove.tabIndex = -1;
    if (sortable) {
      const on = {
        dragstart: e => {
          dragging = entry;
          row.classList.add("is-dragging");
          if (e.dataTransfer) { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", input.value); }
        },
        dragend: () => { row.draggable = false; row.classList.remove("is-dragging"); dragging = null; rows.forEach(r => delete r.row.dataset.drop); },
        dragover: e => {
          if (!dragging || dragging === entry) return;
          e.preventDefault();
          const b = row.getBoundingClientRect?.();
          row.dataset.drop = b && e.clientY > b.top + b.height / 2 ? "after" : "before";
        },
        dragleave: () => { delete row.dataset.drop; },
        drop: e => {
          e.preventDefault();
          const m = dragging, pos = row.dataset.drop;
          delete row.dataset.drop;
          if (!m || m === entry) return;
          rows.splice(rows.indexOf(m), 1);
          rows.splice(rows.indexOf(entry) + (pos === "after" ? 1 : 0), 0, m);
          sync();
          m.input.focus();
        },
      };
      for (const [ev, fn] of Object.entries(on)) row.addEventListener(ev, fn);
    }
    rows.splice(after ? rows.indexOf(after) + 1 : rows.length, 0, entry);
    sync();
    return entry;
  };
  addButton = kb(sec, "Add option", () => { onInput?.(); addRow("", "")?.input.focus(); }, "qsf", "plus");
  const setRows = items => {
    list.replaceChildren();
    rows.length = 0;
    for (const x of items.length ? items : ["", ""]) addRow(typeof x === "string" ? x : x.label, typeof x === "string" ? "" : x.id || "");
  };
  return { section: sec, list, rows, addButton, addRow, setRows, sync };
}

function buildRuleFields(grid, { app, mode = "single", closesAt = "", deadlineHelp = "", quorum = 1, eligible = [], onChange = null, onMode = null } = {}) {
  const { localDate, localTime } = require("./vote-view");
  const modeInput = selectField(grid, "Voting mode", [["single", "Single choice"], ["multiple", "Multiple choices"]], mode === "multiple" ? "multiple" : "single", {
    data: { field: "mode" }, on: { change: () => { onMode?.(); onChange?.(); } },
  });
  let timeInput, deadlineInput;
  fieldBlock(grid, "Deadline", w => {
    const when = el(w, "div", "orbit-decisions-deadline-row");
    deadlineInput = dateField(when, {
      value: localDate(closesAt), placeholder: t("No deadline"), label: t("Deadline"),
      onChange: () => { timeInput.disabled = !deadlineInput.value; onChange?.(); },
    });
    deadlineInput.dataset.field = "deadline";
    timeInput = el(when, "input", "od-time", undefined, {
      type: "time", value: localTime(closesAt) || "23:59", disabled: !deadlineInput.value,
      "aria-label": t("Time"), data: { field: "time" }, on: { change: () => onChange?.() },
    });
    return when;
  }, deadlineHelp);
  const quorumInput = field(grid, "Quorum", "Minimum counted voters before the vote can end. Zero means no minimum.", "input", {
    type: "number", min: "0", step: "1", value: String(Number.isSafeInteger(quorum) ? quorum : 1),
    data: { field: "quorum" }, on: { input: () => onChange?.() },
  });
  const state = { eligible: [...eligible] }, voters = el(grid, "div", "orbit-ui-field is-wide");
  el(voters, "span", "orbit-ui-field-label", t("Eligible voters"));
  const people = el(voters, "div", "orbit-decisions-voter-picker od-flex", undefined, { data: { field: "voters" } });
  const renderVoters = () => {
    people.replaceChildren();
    const api = provider(app);
    for (const login of state.eligible) person(people, api, login);
    if (!state.eligible.length) el(people, "span", "od-note", t("All identified members can vote"));
    const btn = kb(people, state.eligible.length ? "Change" : "Choose voters", () => {
      api?.pickMembers?.(state.eligible, sel => { state.eligible = [...new Set(sel)]; renderVoters(); onChange?.(); });
    }, "s", "users");
    if (!canPickMembers(api)) { btn.disabled = true; btn.title = t(NO_IDENTITY); }
  };
  renderVoters();
  const setVoters = logins => { state.eligible = [...logins]; renderVoters(); };
  return { modeInput, deadlineInput, timeInput, quorumInput, people, state, setVoters };
}

module.exports = {
  LONG_TOAST_MS, el, button, kb, ico, spacer, heading, help, setLabel, setButtonIcon, chip, setChip, banner,
  field, fieldBlock, selectField, advancedSection, option, checkbox, titleField, otherCheckbox, sectionHeader,
  memo, mountMarkdownEditor, mountDiscussion, renderOutcomeCard, busy, uniqueId, iconButton, feedbackLine,
  report, clearReports, person, membersKey, namesOf, sentence, showToast, undoToast, clearMarkdown,
  renderMarkdown, taskChooser, buildOptionEditor, buildRuleFields,
};
