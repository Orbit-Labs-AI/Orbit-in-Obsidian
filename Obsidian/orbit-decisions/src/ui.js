"use strict";

// The small DOM builders of the Decisions views: elements, kit buttons and fields, the inline status line, people, and
// display-only Markdown that each view owns and unloads.
const { Component, MarkdownRenderer, setIcon } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { createLiveEditor } = require("../../orbit-core/ui/live-editor");
const kit = require("../../orbit-core/collab/ui-kit");
const { sanitizeRenderedDom: coreSanitizeDom } = require("../../orbit-core/markdown/safe-markdown");
const { fenceOpener, fenceCloses, fenceLeft } = require("./fences");

function element(parent, tag, text, className) {
  const node = parent.ownerDocument.createElement(tag);
  if (text !== undefined) node.textContent = String(text);
  if (className) node.className = className;
  parent.appendChild(node);
  return node;
}

// A plain button for the controls that a container styles: the ballot's option cards and the buttons of an
// .orbit-ui-segmented group.
function button(parent, text, action, className) {
  const node = element(parent, "button", t(text), className);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

// A kit button (ui-kit.js) with an optional Lucide icon; mods: the variants primary, soft, quiet, danger, link, the sizes
// small and large, and flush (a quiet button that starts a line hangs its padding). `labelEl` is its label, which
// setLabel changes and which a caller may fill (an option's rendered label), so a button always has one.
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

// Swaps a kit button's icon (Archive ↔ Unarchive).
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
  const editor = createLiveEditor(app, parent, { owner, component: owner, maxHeight: "320px", minHeight: "4.5em", ...options });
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

// Icon-only controls are the kit's small icon buttons and carry the accessible name, which Obsidian also shows as the
// tooltip. Containers never get aria-label, because Obsidian shows aria-label as a hover tooltip.
function iconButton(parent, icon, label, action, className = "") {
  const node = kit.iconButton(parent, { icon, label: t(label), size: "small", onClick: (event) => { event?.stopPropagation?.(); action(event); } });
  node.classList.add("orbit-decisions-icon", ...className.split(/\s+/).filter(Boolean));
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
  if (!owner?.markdownViews) return;
  for (const [target, entry] of owner.markdownViews) {
    if (target === parent || parent.contains(target)) {
      owner.removeChild(entry.component);
      owner.markdownViews.delete(target);
    }
  }
}

const BLOCKED_TAGS = new Set(["script", "style", "iframe", "object", "embed", "svg", "math", "form", "input", "button", "textarea", "select", "option", "link", "meta", "base", "template", "noscript", "audio", "video", "source", "track"]);
const ALLOWED_LINK_SCHEMES = new Set(["http", "https", "mailto"]);

// Escapes raw `<` and external media beacons outside fenced code blocks and inline code spans so MarkdownRenderer never
// evaluates raw HTML or preloads remote tracking images before sanitization.
function escapeUnsafeMarkdownHtml(markdown) {
  const lines = String(markdown || "").split(/\r?\n/), out = [];
  let fence = null;
  for (const line of lines) {
    if (fence && fenceLeft(fence, line)) fence = null;
    if (!fence) {
      const open = fenceOpener(line);
      if (open) { fence = open; out.push(line); continue; }
    } else if (fenceCloses(fence, line)) {
      fence = null;
      out.push(line);
      continue;
    } else {
      out.push(line);
      continue;
    }
    let result = "", i = 0;
    while (i < line.length) {
      if (line[i] === "`") {
        let end = i;
        while (end < line.length && line[end] === "`") end++;
        const close = line.indexOf(line.slice(i, end), end);
        if (close >= 0) { result += line.slice(i, close + end - i); i = close + end - i; continue; }
      }
      if (line[i] === "!" && line[i + 1] === "[") {
        const mid = line.indexOf("](", i + 2);
        const close = mid >= 0 ? line.indexOf(")", mid + 2) : -1;
        if (mid >= 0 && close > mid + 2) {
          const alt = line.slice(i + 2, mid), target = line.slice(mid + 2, close).trim().replace(/[\u0000-\u0020]+/g, "");
          if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) {
            result += alt;
            i = close + 1;
            continue;
          }
        }
      }
      result += line[i] === "<" ? "&lt;" : line[i];
      i++;
    }
    out.push(result);
  }
  return out.join("\n");
}

function urlSchemeOf(value) {
  const cleaned = String(value || "").replace(/[\u0000-\u0020]+/g, "");
  if (!cleaned) return "";
  if (cleaned.startsWith("//")) return "network";
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(cleaned);
  return match ? match[1].toLowerCase() : "";
}

function isSafeLinkUrl(value) {
  const scheme = urlSchemeOf(value);
  return !scheme || ALLOWED_LINK_SCHEMES.has(scheme);
}

// Strips unsafe elements, event handlers, inline CSS beacons, remote media, and dangerous protocols (`obsidian:`,
// `javascript:`, `vbscript:`, `data:`, etc.) from rendered DOM before insertion into live containers.
function sanitizeRenderedDom(root) {
  if (!root || typeof root.querySelectorAll !== "function") return;
  const nodes = [...root.querySelectorAll("*")];
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i], tag = node.tagName?.toLowerCase?.() || "";
    if (BLOCKED_TAGS.has(tag)) { node.remove(); continue; }
    if (tag === "img") {
      const src = node.getAttribute?.("src") || "";
      if (urlSchemeOf(src)) {
        const alt = node.getAttribute?.("alt") || "";
        node.replaceWith?.(alt ? node.ownerDocument.createTextNode(alt) : "");
        if (node.parentNode) node.remove();
        continue;
      }
    }
    for (const attr of [...(node.attributes || [])]) {
      const name = String(attr.name || "").toLowerCase(), value = attr.value || "";
      if (name.startsWith("on") || ["srcdoc", "formaction", "xlink:href", "action", "ping", "background", "poster", "srcset", "style"].includes(name)) {
        node.removeAttribute(attr.name);
        continue;
      }
      if ((name === "href" || name === "data-href") && !isSafeLinkUrl(value)) {
        node.removeAttribute(attr.name);
        if (tag === "a") {
          node.removeAttribute("href");
          node.removeAttribute("data-href");
          node.removeAttribute("target");
          node.classList?.remove?.("external-link", "internal-link");
        }
        continue;
      }
      if ((name === "src" || name === "data") && urlSchemeOf(value)) {
        node.removeAttribute(attr.name);
      }
    }
  }
  coreSanitizeDom(root, { extraBlockedTags: ["SVG", "MATH", "AUDIO", "VIDEO", "SOURCE", "PICTURE", "CANVAS"] });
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
    const escaped = escapeUnsafeMarkdownHtml(source);
    const scratch = parent.ownerDocument?.createElement ? parent.ownerDocument.createElement("div") : null;
    if (!scratch) {
      Promise.resolve(MarkdownRenderer.render(app, escaped, target, sourcePath, component)).then(() => {
        if (owner.markdownViews.get(parent) === entry) sanitizeRenderedDom(target);
      }).catch(fail);
      return;
    }
    Promise.resolve(MarkdownRenderer.render(app, escaped, scratch, sourcePath, component)).then(() => {
      if (owner.markdownViews.get(parent) !== entry) return;
      sanitizeRenderedDom(scratch);
      while (scratch.firstChild) target.appendChild(scratch.firstChild);
      if (!target.firstChild && scratch.textContent) target.textContent = scratch.textContent;
    }).catch(fail);
  } catch (_) { fail(); }
}

module.exports = { element, button, kitButton, setLabel, setButtonIcon, chip, field, advancedSection, option, checkbox, liveField, fieldBlock, uniqueId, iconButton, feedbackLine, report, personName, person, namesOf, sentence, clearMarkdown, escapeUnsafeMarkdownHtml, isSafeLinkUrl, sanitizeRenderedDom, renderMarkdown };
