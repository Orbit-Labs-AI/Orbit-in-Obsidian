"use strict";

// The two-step delete button on its own, so that Orbit Decisions can use it without bundling the comment service that
// discussion.js brings along. discussion.js re-exports it for older callers.
const { setIcon } = require("obsidian");
const { t } = require("./i18n");

// An armed button waits ARM_MS for the second click.
const ARM_MS = 4000;

// Two-step delete: the first click arms the button (solid red, it says what goes with it); a second click within
// ARM_MS deletes. Blur, Escape or the timeout disarms it. Icon-only, so aria-label names it (Obsidian shows it as the
// tooltip).
function deleteButton(parent, armedLabel, onConfirm) {
  const doc = parent.ownerDocument;
  const el = doc.createElement("button");
  el.className = "orbit-ui-icon-btn mod-small orbit-discussion-action mod-delete";
  el.type = "button"; el.setAttribute("aria-label", t("Delete")); setIcon(el, "trash-2");
  parent.appendChild(el);
  const text = doc.createElement("span");
  text.className = "orbit-discussion-armed"; text.hidden = true;
  el.appendChild(text);
  let timer = null;
  const disarm = () => {
    if (timer === null) return;
    clearTimeout(timer); timer = null;
    el.classList.remove("is-armed"); text.hidden = true; el.setAttribute("aria-label", t("Delete"));
  };
  el.addEventListener("click", event => {
    event.stopPropagation?.();
    if (timer !== null) { disarm(); onConfirm(); return; }
    el.classList.add("is-armed"); text.hidden = false; text.textContent = armedLabel; el.setAttribute("aria-label", armedLabel);
    timer = setTimeout(disarm, ARM_MS);
  });
  el.addEventListener("blur", disarm);
  el.addEventListener("keydown", event => { if (event.key === "Escape" && timer !== null) { event.preventDefault(); event.stopPropagation?.(); disarm(); } });
  return el;
}

module.exports = { deleteButton, ARM_MS };
