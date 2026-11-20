"use strict";

// Collab wrapper for `../ui/text-width`: uses Collab's team-default badge source and tooltips.
const { t } = require("../runtime/i18n");
const base = require("../ui/text-width");

class CollabTextWidth extends base.TextWidth {
  constructor(plugin, settings = {}) {
    super(plugin, {
      ...settings,
      storageKey: settings?.storageKey || "orbit-identity-text-width",
    });
    this.defaultSource = "team";
  }

  formatDefaultTip({ px, value, fallback }) {
    return t("Text width: {px} px ({value}). Click the number to reset it to the team default ({team}).", {
      px,
      value,
      team: fallback,
    });
  }

  formatNoteTip({ px, value, property, fallback }) {
    return t("This note sets its own width: {px} px ({value}, {property}). The slider still sets this device's width for other notes; click to reset it to the team default ({team}).", {
      px,
      value,
      property,
      team: fallback,
    });
  }
}

module.exports = {
  ...base,
  STORAGE_KEY: "orbit-identity-text-width",
  TextWidth: CollabTextWidth,
};
