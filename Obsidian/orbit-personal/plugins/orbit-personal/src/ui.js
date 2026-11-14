"use strict";
// The record service's interface helpers: an error's message in the interface language, and the kit's button and banner
// (the markup of ui-kit.js).
const { setIcon } = require("obsidian");
const { t } = require("../../../../orbit-core/runtime/i18n");

function messageOf(error) {
  if (typeof error === "string") return t(error);
  // A message key may come with its placeholder values (error.values).
  return t(error && typeof error.message === "string" ? error.message : "An unexpected error occurred.", error?.values && typeof error.values === "object" ? error.values : {});
}

// A kit button. Callers pass translated text; a dialog footer holds at most one primary action (quiet actions on the
// left of it). `hook` becomes data-action.
function button(parent, text, action, { primary = false, quiet = false, danger = false, small = false, icon = "", hook = "" } = {}) {
  const cls = ["orbit-ui-btn", primary && "mod-primary", quiet && "mod-quiet", danger && "mod-danger", small && "mod-small", !text && "mod-icon"].filter(Boolean).join(" ");
  const element = parent.createEl("button", { cls });
  element.type = "button";
  if (icon) setIcon(element, icon);
  if (text) element.createSpan({ cls: "orbit-ui-btn-label", text });
  if (hook) element.dataset.action = hook;
  element.addEventListener("click", action);
  return element;
}

const BANNER_ICONS = Object.freeze({ info: "info", warning: "alert-triangle", error: "alert-circle", success: "check-circle" });
// A kit status banner: what is wrong, then the fix in one muted sentence. Returns the body for extra lines.
function banner(parent, tone, message, fix = "") {
  const element = parent.createDiv({ cls: "orbit-ui-banner", attr: { "data-tone": tone } });
  setIcon(element, BANNER_ICONS[tone]);
  const body = element.createDiv({ cls: "orbit-personal-banner-body" });
  body.createDiv({ text: message });
  if (fix) body.createDiv({ cls: "orbit-personal-banner-fix", text: fix });
  return body;
}

module.exports = { messageOf, button, banner };
