"use strict";

function armTimer(owner, field, ms, run) {
  clearTimeout(owner[field]);
  owner[field] = setTimeout(() => { owner[field] = null; run(); }, Math.max(0, ms));
  owner[field]?.unref?.();
}

function clearTimers(owner, ...fields) {
  for (const field of fields) { clearTimeout(owner[field]); owner[field] = null; }
}

module.exports = { armTimer, clearTimers };
