"use strict";
// Kit helpers and labels shared by Identity's plugin, dialogs and settings tab (moved out of plugin.js unchanged).
const { setIcon } = require("obsidian");
const { renderPerson } = require("../../orbit-collab-core/people");
const { t } = require("../../orbit-core/runtime/i18n");

const PRIORITY_LABELS = Object.freeze({ none: "None", low: "Low", medium: "Medium", high: "High", urgent: "Urgent" });
const PERMISSION_LABELS = Object.freeze({ team: "Team can edit", participants: "Participants only", owner: "Only the owner" });

// Orbit Sync's view of a plugin's team settings ({managed, editable, maintainers, local}), or null without Orbit Sync.
function teamSettings(app, id) {
  try { const value = app?.plugins?.plugins?.["orbit-sync"]?.api?.teamSettings?.(id); return value && typeof value === "object" ? value : null; }
  catch { return null; }
}

function messageOf(error) {
  if (typeof error === "string") return t(error);
  // A message key may come with its placeholder values (error.values).
  return t(error && typeof error.message === "string" ? error.message : "An unexpected error occurred.", error?.values && typeof error.values === "object" ? error.values : {});
}

function hasConflicts(record) {
  return !!record && Object.keys(record.conflicts || {}).length > 0;
}

// A kit button: the markup of ui-kit.js button() (variant and size classes, the icon, the label in
// .orbit-ui-btn-label), built with createEl, which Identity's offline tests provide. Callers pass translated text; a
// dialog footer holds at most one primary action (secondary and quiet actions on the left, then a spacer, Cancel and
// the primary action on the right). `hook` becomes data-action; setLabel() changes the label later.
function button(parent, text, action, { primary = false, quiet = false, danger = false, small = false, icon = "", hook = "" } = {}) {
  const cls = ["orbit-ui-btn", primary && "mod-primary", quiet && "mod-quiet", danger && "mod-danger", small && "mod-small", !text && "mod-icon"].filter(Boolean).join(" ");
  const element = parent.createEl("button", { cls });
  element.type = "button";
  if (icon) setIcon(element, icon);
  if (text) element.labelEl = element.createSpan({ cls: "orbit-ui-btn-label", text });
  if (hook) element.dataset.action = hook;
  element.addEventListener("click", action);
  return element;
}
function setLabel(element, text) { if (element?.labelEl) element.labelEl.setText(text); else element?.setText(text); }

// Tinted kit pill for states such as "Recognized", "You" or "Not joined".
function chip(parent, text, tone = "gray", icon = "") {
  const element = parent.createSpan({ cls: "orbit-ui-chip", attr: { "data-tone": tone } });
  if (icon) setIcon(element, icon);
  element.createSpan({ text });
  return element;
}

const BANNER_ICONS = Object.freeze({ info: "info", warning: "alert-triangle", error: "alert-circle", success: "check-circle" });
// Kit status banner: what is wrong, then the fix in one muted sentence. Returns the body for extra lines.
function banner(parent, tone, message, fix = "") {
  const element = parent.createDiv({ cls: "orbit-ui-banner", attr: { "data-tone": tone } });
  setIcon(element, BANNER_ICONS[tone]);
  const body = element.createDiv({ cls: "orbit-identity-banner-body" });
  body.createDiv({ text: message });
  if (fix) body.createDiv({ cls: "orbit-identity-banner-fix", text: fix });
  return body;
}

// A member as avatar and name, with an optional note ("Owner", "You") or a remove button.
function personTag(parent, login, members, { note = "", remove = null } = {}) {
  const label = members.find(member => member.id === login)?.label || login;
  const tag = parent.createSpan({ cls: "orbit-identity-person" });
  renderPerson(tag, login, { label, members });
  tag.createSpan({ cls: "orbit-identity-person-name", text: label });
  if (note) tag.createSpan({ cls: "orbit-identity-person-note", text: note });
  if (remove) {
    const control = tag.createEl("button", { cls: "orbit-ui-icon-btn mod-small", attr: { "aria-label": t("Remove {name}", { name: label }) } });
    control.type = "button";
    setIcon(control, "x");
    control.addEventListener("click", remove);
  }
  return tag;
}

// Arrow keys move focus between the items of a list; Home and End jump to its ends.
function arrowKeys(list, selector) {
  list.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = [...list.querySelectorAll(selector)], index = items.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : index + (event.key === "ArrowDown" ? 1 : -1);
    items[Math.max(0, Math.min(items.length - 1, next))].focus();
  });
}

function diagnosticText(diagnostic) {
  const message = typeof diagnostic === "string" ? diagnostic : diagnostic?.message || diagnostic?.reason || "Invalid collaboration record.";
  return `${t(message)}${typeof diagnostic?.path === "string" ? ` (${diagnostic.path})` : ""}`;
}

module.exports = { PRIORITY_LABELS, PERMISSION_LABELS, teamSettings, messageOf, hasConflicts, button, setLabel, chip, banner, personTag, arrowKeys, diagnosticText };
