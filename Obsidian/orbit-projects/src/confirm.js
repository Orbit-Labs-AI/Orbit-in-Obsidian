"use strict";

const { t } = require("../../orbit-core/runtime/i18n");

const canFloat = anchor => Boolean(anchor && anchor.isConnected && typeof anchor.getBoundingClientRect === "function" && anchor.ownerDocument?.defaultView);

function askConfirm(app, { anchor = null, owner = null, title = "", text = "", confirmLabel = "", danger = false, className = "" } = {}) {
  if (canFloat(anchor)) {
    const { confirm } = require("../../orbit-core/ui/overlay");
    return confirm(anchor, { title, text, confirmLabel, tone: danger ? "danger" : "", ...(owner ? { owner } : {}) });
  }
  const { dialog } = require("../../orbit-core/ui/structures");
  return new Promise(resolve => {
    let answered = false;
    dialog(app, {
      title,
      hero: text || undefined,
      size: "narrow",
      className: ["orbit-projects-confirm", className].filter(Boolean).join(" "),
      status: false,
      cancel: true,
      primary: { label: confirmLabel || t("Confirm"), action: "confirm", danger, run: () => { answered = true; } },
      onClose: () => resolve(answered),
    }).open();
  });
}

module.exports = { askConfirm };
