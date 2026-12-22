"use strict";

class ChangeRuns {
  constructor(within = Infinity) { this.within = within; this.last = new Map(); }
  repeats(id, change, at) {
    const first = this.last.get(id);
    if (first?.change === change && at - first.at <= this.within) return true;
    this.last.set(id, { change, at });
    return false;
  }
  end({ taskId = "", items = [] }) {
    if (taskId) this.last.delete(taskId);
    for (const id of items) this.last.delete(id);
  }
}

module.exports = { ChangeRuns };
