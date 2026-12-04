"use strict";

const { t } = require("../orbit-core/runtime/i18n");
const { button } = require("./ui-kit");

const ARM_MS = 4000;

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
    clearTimeout(timer);
    timer = null;
    if (el.isConnected === false) { text?.remove(); text = null; return; }
    look(false);
    text?.remove();
    text = null;
    el.setAttribute("aria-label", t("Delete"));
  };
  el.addEventListener("click", ev => {
    ev.stopPropagation?.();
    if (timer !== null) { disarm(); onConfirm(); return; }
    look(true);
    text = el.ownerDocument.createElement("span");
    text.className = "orbit-ui-btn-label";
    text.textContent = armedLabel;
    el.appendChild(text);
    el.setAttribute("aria-label", armedLabel);
    timer = setTimeout(disarm, ARM_MS);
    timer.unref?.();
  });
  el.addEventListener("blur", disarm);
  el.addEventListener("keydown", ev => { if (ev.key === "Escape" && timer !== null) { ev.preventDefault(); ev.stopPropagation?.(); disarm(); } });
  el.orbitDispose = disarm;
  return el;
}

module.exports = { deleteButton, ARM_MS };
