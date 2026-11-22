"use strict";

function todayIso(now = Date.now()) {
  const d = now instanceof Date ? now : new Date(now);
  const year = String(d.getFullYear()).padStart(4, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

module.exports = {
  todayIso,
};
