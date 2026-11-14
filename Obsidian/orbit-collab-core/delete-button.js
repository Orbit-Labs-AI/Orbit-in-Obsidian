"use strict";

// The two-step delete button on its own, so that Orbit Decisions can use it without bundling the comment service that
// discussion.js brings along. discussion.js re-exports it for older callers.
const { t } = require("../orbit-core/runtime/i18n");
const { button } = require("./ui-kit");

// An armed button waits ARM_MS for the second click.
const ARM_MS = 4000;

// Two-step delete in the kit's danger variants: at rest a quiet red trash icon, named by aria-label (Obsidian shows it as
// the tooltip); the first click arms it, a red fill whose label says what goes with it, and a second click within ARM_MS
// deletes. Blur, Escape or the timeout disarms it. `is-armed` marks the armed state for hosts.
function deleteButton(parent, armedLabel, onConfirm) {
  const el = button(parent, { icon: "trash-2", variant: "quiet danger", tooltip: t("Delete") });
  el.dataset.action = "delete";
  let timer = null, text = null;
  const look = armed => {
    el.classList.toggle("is-armed", armed);
    el.classList.toggle("mod-primary", armed);
    el.classList.toggle("mod-quiet", !armed);
    el.classList.toggle("mod-icon", !armed);
  };
  const disarm = () => {
    if (timer === null) return;
    clearTimeout(timer); timer = null;
    look(false); text?.remove(); text = null; el.setAttribute("aria-label", t("Delete"));
  };
  el.addEventListener("click", event => {
    event.stopPropagation?.();
    if (timer !== null) { disarm(); onConfirm(); return; }
    look(true);
    text = el.ownerDocument.createElement("span"); text.className = "orbit-ui-btn-label"; text.textContent = armedLabel;
    el.appendChild(text); el.setAttribute("aria-label", armedLabel);
    timer = setTimeout(disarm, ARM_MS);
  });
  el.addEventListener("blur", disarm);
  el.addEventListener("keydown", event => { if (event.key === "Escape" && timer !== null) { event.preventDefault(); event.stopPropagation?.(); disarm(); } });
  return el;
}

module.exports = { deleteButton, ARM_MS };
