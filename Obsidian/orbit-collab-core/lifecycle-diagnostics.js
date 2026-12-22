"use strict";

const { t } = require("../orbit-core/runtime/i18n");

const info = (plugin, event, data) => plugin.logger?.info?.("lifecycle." + event, data, { keep: true });
const warn = (plugin, event, error, data = {}) => {
  const tag = error?.code || error?.name;
  plugin.logger?.warn?.("lifecycle." + event, { ...data, error: /^[a-zA-Z_0-9]{1,48}$/.test(tag || "") ? tag : "Error" });
};

class RecoveryFailures {
  constructor(plugin) {
    this.plugin = plugin;
    this.attempts = new Map();
  }
  failed(id) { this.attempts.set(id, (this.attempts.get(id) || 0) + 1); }
  report(pending, waits) {
    const open = new Set([...pending.map(op => op.id), ...waits.keys()]);
    for (const id of this.attempts.keys()) if (!open.has(id)) this.attempts.delete(id);
    const count = [...this.attempts.values()].filter(n => n >= 3).length;
    this.plugin.setIssue?.("lifecycle-recovery", count ? new Error(t("Orbit still cannot finish {count} document operation(s). The records are safe and Orbit will try again.", { count })) : null);
  }
}

module.exports = { info, warn, RecoveryFailures };
