"use strict";
const { setIcon } = require("obsidian");
const { t } = require("../../../../orbit-core/runtime/i18n");

function messageOf(error) {
  if (typeof error === "string") return t(error);
  return t(error && typeof error.message === "string" ? error.message : "An unexpected error occurred.", error?.values && typeof error.values === "object" ? error.values : {});
}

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
function banner(parent, tone, message, fix = "") {
  const element = parent.createDiv({ cls: "orbit-ui-banner", attr: { "data-tone": tone } });
  setIcon(element, BANNER_ICONS[tone]);
  const body = element.createDiv({ cls: "orbit-personal-banner-body" });
  body.createDiv({ text: message });
  if (fix) body.createDiv({ cls: "orbit-personal-banner-fix", text: fix });
  return body;
}

module.exports = { messageOf, button, banner };
