"use strict";

function todayIso(now = Date.now()) {
  const d = now instanceof Date ? now : new Date(now);
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(d.getFullYear(), 4)}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

module.exports = { todayIso };
