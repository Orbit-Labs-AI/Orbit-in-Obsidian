"use strict";

const { t } = require("../../orbit-core/runtime/i18n");

const WINDOW_MS = 600000;

class UndoAttempts {
  constructor(limit, problems) {
    this.limit = limit;
    this.problems = problems;
    this.entries = new Map();
  }
  forget(path) {
    this.entries.delete(path);
    this.problems.delete(`loop-${path}`);
  }
  plan(path, disk, target) {
    const previous = this.entries.get(path), now = Date.now();
    const times = previous && previous.disk === disk && previous.target === target
      ? previous.times.filter(at => now - at < WINDOW_MS) : [];
    if (times.length >= this.limit) {
      this.problems.set(`loop-${path}`, t("{path} keeps changing back; this change stays on this device while Orbit Sync pauses undoing it for up to ten minutes.", { path }));
      return null;
    }
    this.problems.delete(`loop-${path}`);
    return () => this.entries.set(path, { disk, target, times: [...times, Date.now()] });
  }
}

module.exports = { UndoAttempts };
