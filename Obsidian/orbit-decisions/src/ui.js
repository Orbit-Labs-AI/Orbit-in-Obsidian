"use strict";

// The small DOM builders of the Decisions views: elements, kit buttons and fields, the inline status line, people, and
// display-only Markdown that each view owns and unloads.
const { Component, MarkdownRenderer, setIcon } = require("obsidian");
const { t } = require("../../orbit-collab-core/i18n");
const { createLiveEditor } = require("../../orbit-collab-core/live-editor");

function element(parent, tag, text, className) {
  const node = parent.ownerDocument.createElement(tag);
  if (text !== undefined) node.textContent = String(text);
  if (className) node.className = className;
  parent.appendChild(node);
  return node;
}

function button(parent, text, action, className) {
  const node = element(parent, "button", t(text), className);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

// Kit text button with an optional lucide icon; mods: primary, quiet, danger, small. `setLabel` keeps the icon.
function kitButton(parent, label, action, { icon = "", mods = [] } = {}) {
  const node = element(parent, "button", undefined, ["orbit-ui-btn", ...mods.map(mod => `mod-${mod}`)].join(" "));
  node.type = "button";
  if (icon && typeof setIcon === "function") setIcon(element(node, "span", undefined, "orbit-decisions-glyph"), icon);
  node.labelEl = element(node, "span", t(label), "orbit-decisions-button-label");
  if (action) node.addEventListener("click", action);
  return node;
}

function setLabel(node, text) {
  if (node.labelEl) node.labelEl.textContent = text; else node.textContent = text;
}

function chip(parent, text, tone = "gray", className = "") {
  const node = element(parent, "span", text, `orbit-ui-chip${className ? ` ${className}` : ""}`);
  node.dataset.tone = tone;
  return node;
}

// Kit field: muted label, the control, then optional help.
function field(parent, title, description, tag = "input") {
  const label = element(parent, "label", undefined, "orbit-ui-field orbit-decisions-field");
  element(label, "span", t(title), "orbit-ui-field-label");
  // Obsidian's dropdown class draws the chevron on selects.
  const control = element(label, tag, undefined, tag === "select" ? "dropdown" : undefined);
  if (description) element(label, "span", t(description), "orbit-ui-field-help");
  return control;
}

// One collapsed kit section for rarely needed tools.
function advancedSection(parent, title = "More") {
  const section = element(parent, "details", undefined, "orbit-ui-section orbit-decisions-advanced");
  const summary = element(section, "summary", undefined, "orbit-ui-section-header");
  element(summary, "span", t(title), "orbit-ui-section-title");
  return section;
}

function option(select, value, label) {
  const item = element(select, "option", label);
  item.value = value;
  return item;
}

function checkbox(parent, text, checked = false) {
  const label = element(parent, "label", undefined, "orbit-decisions-check");
  const input = element(label, "input");
  input.type = "checkbox";
  input.checked = checked;
  element(label, "span", t(text));
  return input;
}

// A Live Preview editor (Obsidian's own embedded editor; a text area with a live preview as fallback) that reads and
// writes like the text area it replaced: value, disabled, focus() and contains(). `owner` disposes it.
function liveField(app, owner, parent, options = {}) {
  const editor = createLiveEditor(app, parent, { owner, maxHeight: "320px", minHeight: "4.5em", ...options });
  return { editor, el: editor.el,
    get value() { return editor.getValue(); }, set value(text) { if (editor.getValue() !== String(text ?? "")) editor.setValue(String(text ?? "")); },
    get disabled() { return editor.disabled; }, set disabled(value) { editor.disabled = value; },
    focus() { editor.focus(); }, contains: node => Boolean(node && editor.el.contains(node)) };
}
// A kit field around a control that is not one form element (an editor, a picker): label, the control, help.
function fieldBlock(parent, title, build, description = "") {
  const wrap = element(parent, "div", undefined, "orbit-ui-field orbit-decisions-field");
  element(wrap, "span", t(title), "orbit-ui-field-label");
  const control = build(wrap);
  if (description) element(wrap, "span", t(description), "orbit-ui-field-help");
  return control;
}

let uniqueCounter = 0;
function uniqueId(prefix) {
  uniqueCounter += 1;
  return `${prefix}-${uniqueCounter}`;
}

// Icon-only controls carry the accessible name, which Obsidian also shows as the tooltip. Containers never get
// aria-label, because Obsidian shows aria-label as a hover tooltip.
function iconButton(parent, icon, label, action, className = "") {
  const node = element(parent, "button", undefined, `orbit-ui-icon-btn mod-small orbit-decisions-icon ${className}`.trim());
  node.type = "button";
  node.setAttribute("aria-label", t(label));
  if (typeof setIcon === "function") setIcon(node, icon);
  node.addEventListener("click", (event) => { event?.stopPropagation?.(); action(event); });
  return node;
}

// Inline status replaces Notice toasts: successes fade, errors stay until the next action.
function feedbackLine(parent) {
  const node = element(parent, "p", "", "orbit-decisions-feedback");
  node.setAttribute("role", "status");
  node.hidden = true;
  return node;
}

function report(node, message, kind = "success") {
  if (!node) return;
  clearTimeout(node.orbitTimer);
  node.textContent = message || "";
  node.hidden = !message;
  node.dataset.kind = kind;
  if (!message || kind === "error") return;
  node.orbitTimer = setTimeout(() => { node.textContent = ""; node.hidden = true; }, 6000);
  node.orbitTimer?.unref?.();
}

function personName(api, login) {
  if (!login) return t("Unknown");
  try { return api?.getMembers?.().find((member) => member.id === login)?.label || login; } catch (_) { return login; }
}

// Avatar plus display name.
function person(parent, api, login) {
  const node = element(parent, "span", undefined, "orbit-decisions-person");
  api?.renderPerson?.(node, login);
  element(node, "span", personName(api, login), "orbit-decisions-person-name");
  return node;
}
// People as one short list: "Alice, Bob and 2 more".
function namesOf(api, logins, limit = 3) {
  const names = logins.slice(0, limit).map(login => personName(api, login)).join(t(", "));
  return logins.length > limit ? t("{names} and {count} more", { names, count: logins.length - limit }) : names;
}
// A translated sentence with `node` (a link, a name) where {key} stands, since word order differs by language.
function sentence(parent, template, key, node, values = {}) {
  const [before, after = ""] = t(template, { ...values, [key]: "\u0000" }).split("\u0000");
  if (before) element(parent, "span", before);
  parent.appendChild(node);
  if (after) element(parent, "span", after);
}

// Render display-only Markdown; raw HTML is text, never injected into the DOM.
// Each target owns a child Component so embeds/processors unload with its view.
function clearMarkdown(owner, parent) {
  for (const [target, entry] of owner.markdownViews || []) {
    if (target === parent || parent.contains(target)) {
      owner.removeChild(entry.component);
      owner.markdownViews.delete(target);
    }
  }
}

function renderMarkdown(owner, parent, text, app, sourcePath = "") {
  const source = String(text || "");
  owner.markdownViews ||= new Map();
  const previous = owner.markdownViews.get(parent);
  if (previous?.source === source && previous.sourcePath === sourcePath) return;
  clearMarkdown(owner, parent);
  parent.replaceChildren();
  const component = new Component();
  owner.addChild(component);
  const entry = { component, source, sourcePath };
  owner.markdownViews.set(parent, entry);
  const target = element(parent, "div", undefined, "orbit-decisions-markdown");
  const fail = () => {
    if (owner.markdownViews.get(parent) === entry) target.textContent = source;
  };
  try {
    const escaped = source.replace(/</g, "&lt;");
    Promise.resolve(MarkdownRenderer.render(app, escaped, target, sourcePath, component)).catch(fail);
  } catch (_) { fail(); }
}

module.exports = { element, button, kitButton, setLabel, chip, field, advancedSection, option, checkbox, liveField, fieldBlock, uniqueId, iconButton, feedbackLine, report, personName, person, namesOf, sentence, clearMarkdown, renderMarkdown };
