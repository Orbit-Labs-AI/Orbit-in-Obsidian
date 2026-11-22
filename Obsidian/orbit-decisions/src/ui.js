"use strict";

const { Component, setIcon } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { createLiveEditor } = require("../../orbit-core/ui/live-editor");
const kit = require("../../orbit-core/collab/ui-kit");
const { renderSafeMarkdown } = require("../../orbit-core/markdown/safe-markdown");

const LONG_TOAST_MS = 10000;
const PLAIN_TEXT_SYNTAX = /[*_~`[\]!<>#|\\$&^=%]|https?:|mailto:|obsidian:|www\./i;
const PLAIN_TEXT_BLOCK_START = /^ {4,}|\t|^ {0,3}(?:[-+](?:[ \t]|$)|-(?:[ \t]*-){2,}[ \t]*$|\d+[.)](?:[ \t]|$))/;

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

function kitButton(parent, label, action, { icon = "", mods = [] } = {}) {
  const size = mods.find(mod => mod === "small" || mod === "large");
  const node = kit.button(parent, { label: t(label), icon: icon || undefined, size, variant: mods.filter(mod => mod !== size && mod !== "flush").join(" "), onClick: action || undefined });
  if (mods.includes("flush")) node.classList.add("mod-flush");
  node.labelEl = node.querySelector(".orbit-ui-btn-label");
  if (!node.labelEl) { node.classList.remove("mod-icon"); node.labelEl = element(node, "span", undefined, "orbit-ui-btn-label"); }
  if (icon) node.dataset.icon = icon;
  return node;
}

function setLabel(node, text) {
  if (node.labelEl) node.labelEl.textContent = text; else node.textContent = text;
}

function setButtonIcon(node, icon) {
  if (node.dataset.icon === icon || typeof setIcon !== "function") return;
  const holder = node.ownerDocument.createElement("span");
  setIcon(holder, icon);
  const svg = holder.querySelector("svg");
  if (!svg) return;
  svg.setAttribute("aria-hidden", "true");
  const old = [...node.children].find(child => child.tagName?.toLowerCase() === "svg");
  if (old) old.replaceWith(svg); else node.insertBefore(svg, node.firstChild);
  node.dataset.icon = icon;
}

function chip(parent, text, tone = "gray", className = "") {
  const node = element(parent, "span", text, `orbit-ui-chip${className ? ` ${className}` : ""}`);
  node.dataset.tone = tone;
  return node;
}

function field(parent, title, description, tag = "input") {
  const label = element(parent, "label", undefined, "orbit-ui-field orbit-decisions-field");
  element(label, "span", t(title), "orbit-ui-field-label");
  const control = element(label, tag, undefined, tag === "select" ? "dropdown" : undefined);
  if (description) element(label, "span", t(description), "orbit-ui-field-help");
  return control;
}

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

function liveField(app, owner, parent, options = {}) {
  const editor = createLiveEditor(app, parent, { owner, component: owner, maxHeight: "320px", minHeight: "4.5em", ...options });
  return { editor, el: editor.el,
    get value() { return editor.getValue(); }, set value(text) { if (editor.getValue() !== String(text ?? "")) editor.setValue(String(text ?? "")); },
    get disabled() { return editor.disabled; }, set disabled(value) { editor.disabled = value; },
    focus() { editor.focus(); }, contains: node => Boolean(node && editor.el.contains(node)) };
}
function lazyField(create) {
  let field = null, value = "", disabled = false;
  const lazy = {
    get created() { return field !== null; },
    get editor() { return field?.editor || null; },
    get el() { return field?.el || null; },
    get value() { return field ? field.value : value; },
    set value(text) { if (field) field.value = text; else value = String(text ?? ""); },
    get disabled() { return field ? field.disabled : disabled; },
    set disabled(next) { if (field) field.disabled = next; else disabled = Boolean(next); },
    materialize() {
      if (!field) {
        field = create(value);
        field.disabled = disabled;
      }
      return field;
    },
    focus() { lazy.materialize().focus(); },
    contains: node => Boolean(field?.contains(node)),
  };
  return lazy;
}

function busy(control, task, { onSlow = null } = {}) {
  const { runBusy } = require("../../orbit-core/ui/loading"), { LOAD_TIMEOUT_CODE } = require("../../orbit-core/ui/load-state");
  let running = null;
  return runBusy(control, () => (running = task())).catch(error => {
    if (error?.code !== LOAD_TIMEOUT_CODE) throw error;
    if (!onSlow) throw new Error("Loading took too long.");
    onSlow();
    return running;
  });
}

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

function iconButton(parent, icon, label, action, className = "") {
  const node = kit.iconButton(parent, { icon, label: t(label), size: "small", onClick: (event) => { event?.stopPropagation?.(); action(event); } });
  node.classList.add("orbit-decisions-icon", ...className.split(/\s+/).filter(Boolean));
  return node;
}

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

function membersKey(api) {
  try { return (api?.getMembers?.() || []).map(member => `${member.id}:${member.label || ""}`).join("|"); } catch { return ""; }
}

function person(parent, api, login) {
  const node = element(parent, "span", undefined, "orbit-decisions-person");
  api?.renderPerson?.(node, login);
  element(node, "span", personName(api, login), "orbit-decisions-person-name");
  return node;
}
function namesOf(api, logins, limit = 3) {
  const names = logins.slice(0, limit).map(login => personName(api, login)).join(t(", "));
  return logins.length > limit ? t("{names} and {count} more", { names, count: logins.length - limit }) : names;
}
function sentence(parent, template, key, node, values = {}) {
  const [before, after = ""] = t(template, { ...values, [key]: "\u0000" }).split("\u0000");
  if (before) element(parent, "span", before);
  parent.appendChild(node);
  if (after) element(parent, "span", after);
}

function undoToast(target, { text, onUndo, undoName = "", owner = null } = {}) {
  const { toast } = require("../../orbit-core/ui/overlay");
  const entry = toast(target, { text, owner, timeoutMs: LONG_TOAST_MS, action: { label: t("Undo"), onClick: onUndo } });
  const undo = entry.el.querySelector("[data-action=\"toast-action\"]");
  if (undo) {
    undo.classList.add("orbit-decisions-undo");
    if (undoName) undo.setAttribute("aria-label", undoName);
  }
  return entry;
}

function clearMarkdown(owner, parent) {
  if (!owner?.markdownViews) return;
  for (const [target, entry] of owner.markdownViews) {
    if (target === parent || parent.contains(target)) {
      if (entry.component) owner.removeChild(entry.component);
      owner.markdownViews.delete(target);
    }
  }
}

function plainParagraphs(source) {
  if (!source.trim()) return [];
  if (PLAIN_TEXT_SYNTAX.test(source)) return null;
  const lines = source.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "").replace(/(?:\n[ \t]*)+$/, "");
  const paragraphs = lines.split(/\n(?:[ \t]*\n)+/);
  if (paragraphs.some(paragraph => paragraph.includes("\n") || PLAIN_TEXT_BLOCK_START.test(paragraph))) return null;
  return paragraphs.map(paragraph => paragraph.trim());
}

function renderMarkdown(owner, parent, text, app, sourcePath = "") {
  const source = String(text || "");
  owner.markdownViews ||= new Map();
  const previous = owner.markdownViews.get(parent);
  if (previous?.source === source && previous.sourcePath === sourcePath) return;
  clearMarkdown(owner, parent);
  parent.replaceChildren();
  const paragraphs = plainParagraphs(source);
  if (paragraphs) {
    const plain = element(parent, "div", undefined, "orbit-decisions-markdown");
    for (const paragraph of paragraphs) element(plain, "p", paragraph);
    owner.markdownViews.set(parent, { component: null, source, sourcePath });
    return;
  }
  const component = new Component();
  owner.addChild(component);
  const entry = { component, source, sourcePath };
  owner.markdownViews.set(parent, entry);
  const target = element(parent, "div", undefined, "orbit-decisions-markdown");
  const current = () => owner.markdownViews.get(parent) === entry;
  const scratch = parent.ownerDocument.createElement("div");
  renderSafeMarkdown(app, source, scratch, sourcePath, component, { policy: "strict" }).then(() => {
    if (!current()) return;
    while (scratch.firstChild) target.appendChild(scratch.firstChild);
    if (!target.firstChild && scratch.textContent) target.textContent = scratch.textContent;
  }).catch(() => {
    if (current()) target.textContent = source;
  });
}

module.exports = { LONG_TOAST_MS, element, button, kitButton, setLabel, setButtonIcon, chip, field, advancedSection, option, checkbox, liveField, lazyField, busy, fieldBlock, uniqueId, iconButton, feedbackLine, report, personName, person, membersKey, namesOf, sentence, undoToast, clearMarkdown, renderMarkdown };
